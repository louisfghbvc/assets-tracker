import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import {
    CandlestickSeries,
    ColorType,
    CrosshairMode,
    HistogramSeries,
    LineSeries,
    LineStyle,
    PriceScaleMode,
    createChart,
    createSeriesMarkers,
    type IChartApi,
    type IPriceLine,
    type ISeriesApi,
    type ISeriesMarkersPluginApi,
    type SeriesMarker,
    type SeriesType,
    type Time,
} from 'lightweight-charts';
import { Check } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import {
    inferTerminalMarket,
    isIntradayTimeframe,
    type PriceScaleType,
    type TerminalCandle,
    type TerminalDividendEvent,
    type TerminalTimeframe,
} from '../services/terminalData';
import { translations, type Language } from '../translations';
import {
    computeAllTerminalIndicators,
    type TerminalIndicatorSettings,
    type TerminalOverlayFlags,
} from '../utils/terminalIndicators';

export interface TerminalChartProps {
    symbol: string;
    bars: TerminalCandle[];
    events?: TerminalDividendEvent[];
    timeframe: TerminalTimeframe;
    scaleMode: PriceScaleType;
    colorScheme: MarketColorScheme;
    avgCost?: number | null;
    showCostLine: boolean;
    hideValues: boolean;
    language: Language;
    indicators: TerminalIndicatorSettings;
    isHolding: boolean;
    onToggleOverlay: (key: keyof TerminalOverlayFlags) => void;
    onToggleCostLine: () => void;
}

const UP_COLOR_TW = '#ef4444';
const DOWN_COLOR_TW = '#10b981';
const UP_COLOR_INTL = '#10b981';
const DOWN_COLOR_INTL = '#ef4444';

const UP_FADE_TW = 'rgba(239, 68, 68, 0.42)';
const DOWN_FADE_TW = 'rgba(16, 185, 129, 0.42)';
const UP_FADE_INTL = 'rgba(16, 185, 129, 0.42)';
const DOWN_FADE_INTL = 'rgba(239, 68, 68, 0.42)';

const MA_COLORS = ['#a78bfa', '#60a5fa', '#f59e0b', '#f472b6'] as const;
const BB_LINE_COLOR = '#38bdf8';
const BB_MID_COLOR = '#94a3b8';
const VWAP_COLOR = '#facc15';
const SUB_COLORS = ['#a78bfa', '#f59e0b', '#60a5fa'] as const;

function getCandlePalette(colorScheme: MarketColorScheme) {
    if (colorScheme === 'tw') {
        return {
            upColor: UP_COLOR_TW,
            downColor: DOWN_COLOR_TW,
            wickUpColor: UP_COLOR_TW,
            wickDownColor: DOWN_COLOR_TW,
        };
    }
    return {
        upColor: UP_COLOR_INTL,
        downColor: DOWN_COLOR_INTL,
        wickUpColor: UP_COLOR_INTL,
        wickDownColor: DOWN_COLOR_INTL,
    };
}

function toLightWeightScaleMode(mode: PriceScaleType): PriceScaleMode {
    if (mode === 'percent') return PriceScaleMode.Percentage;
    if (mode === 'log') return PriceScaleMode.Logarithmic;
    return PriceScaleMode.Normal;
}

function getFallbackChartHeight(): number {
    if (typeof window === 'undefined') return 440;
    if (window.innerWidth <= 480) return 420;
    if (window.innerWidth >= 640) return 500;
    return 440;
}

function getDefaultVisibleCount(): number {
    if (typeof window !== 'undefined' && window.innerWidth <= 480) return 45;
    return 90;
}

function chartTimeKey(time: Time | undefined): string | null {
    if (typeof time === 'string') return time;
    if (typeof time === 'number') return String(Math.floor(time));
    if (time && typeof time === 'object') {
        const month = String(time.month).padStart(2, '0');
        const day = String(time.day).padStart(2, '0');
        return `${time.year}-${month}-${day}`;
    }
    return null;
}

function formatPrice(price: number | null | undefined): string {
    if (price === null || price === undefined || !Number.isFinite(price)) return '—';
    const abs = Math.abs(price);
    const digits = abs >= 1000 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
    return price.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatIndicatorNum(val: number | null | undefined, digits = 2): string {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    return val.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatMarkerPrice(price: number): string {
    if (!Number.isFinite(price)) return '';
    if (price >= 100) return price.toLocaleString(undefined, { maximumFractionDigits: 1 });
    return price.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function formatReadoutVolume(volume: number, isTwStock: boolean, locale: string): string {
    if (!Number.isFinite(volume) || volume < 0) return '—';
    if (isTwStock) {
        return Math.round(volume).toLocaleString(locale);
    }
    if (volume === 0) return '0';
    return new Intl.NumberFormat(locale, {
        notation: 'compact',
        maximumFractionDigits: 1,
    }).format(volume);
}

function formatSubVolumeNum(val: number | null | undefined, isTwStock: boolean, locale: string): string {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    if (isTwStock) {
        return val.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    }
    return new Intl.NumberFormat(locale, {
        notation: 'compact',
        maximumFractionDigits: 1,
    }).format(val);
}

function getDeltaDir(current: number | null | undefined, prev: number | null | undefined): 'up' | 'down' | null {
    if (current === null || current === undefined || prev === null || prev === undefined) return null;
    if (!Number.isFinite(current) || !Number.isFinite(prev)) return null;
    if (current > prev) return 'up';
    if (current < prev) return 'down';
    return null;
}

function buildLineData(
    bars: TerminalCandle[],
    values: (number | null)[],
): Array<{ time: Time; value: number }> {
    const out: Array<{ time: Time; value: number }> = [];
    for (let i = 0; i < bars.length; i++) {
        const val = values[i];
        if (val !== null && Number.isFinite(val)) {
            out.push({ time: bars[i].chartTime as Time, value: val });
        }
    }
    return out;
}

function findDividendBarIndex(bars: TerminalCandle[], eventDate: string): number {
    let exactIdx = -1;
    for (let i = 0; i < bars.length; i++) {
        if (bars[i].time === eventDate) return i;
        if (bars[i].time > eventDate) {
            exactIdx = i;
            break;
        }
    }
    if (exactIdx === -1) return -1;
    const diffMs = Date.parse(bars[exactIdx].time) - Date.parse(eventDate);
    return diffMs <= 7 * 86_400_000 ? exactIdx : -1;
}

export const TerminalChart: FC<TerminalChartProps> = ({
    symbol,
    bars,
    events = [],
    timeframe,
    scaleMode,
    colorScheme,
    avgCost = null,
    showCostLine,
    hideValues,
    language,
    indicators,
    isHolding,
    onToggleOverlay,
    onToggleCostLine,
}) => {
    const t = translations[language];
    const locale = language === 'zh' ? 'zh-TW' : 'en-US';
    const isIntraday = isIntradayTimeframe(timeframe);
    const isTwStock = useMemo(() => inferTerminalMarket(symbol) === 'TW', [symbol]);
    const volumeDivisor = isTwStock ? 1000 : 1;

    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
    const overlaySeriesRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map());
    const subSeriesRef = useRef<ISeriesApi<SeriesType>[]>([]);
    const costLineRef = useRef<IPriceLine | null>(null);
    const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
    const lastMarkerSigRef = useRef<string>('');
    const updateMarkersFnRef = useRef<() => void>(() => {});

    const [hoveredTimeKey, setHoveredTimeKey] = useState<string | null>(null);
    const [subPaneTopPx, setSubPaneTopPx] = useState<number | null>(null);

    const computed = useMemo(
        () => computeAllTerminalIndicators(bars, indicators, volumeDivisor),
        [bars, indicators, volumeDivisor],
    );

    const barIndexByKey = useMemo(() => {
        const map = new Map<string, number>();
        bars.forEach((bar, idx) => map.set(String(bar.chartTime), idx));
        return map;
    }, [bars]);

    const barIndexRef = useRef(barIndexByKey);
    barIndexRef.current = barIndexByKey;

    useEffect(() => {
        setHoveredTimeKey(null);
    }, [symbol, bars, timeframe]);

    const syncMarkers = useCallback(() => {
        const chart = chartRef.current;
        const plugin = markersPluginRef.current;
        if (!chart || !plugin) return;

        if (bars.length === 0) {
            if (lastMarkerSigRef.current !== 'empty') {
                lastMarkerSigRef.current = 'empty';
                plugin.setMarkers([]);
            }
            return;
        }

        let fromIdx = Math.max(0, bars.length - getDefaultVisibleCount());
        let toIdx = bars.length - 1;
        try {
            const logicalRange = chart.timeScale().getVisibleLogicalRange?.();
            if (logicalRange && Number.isFinite(logicalRange.from) && Number.isFinite(logicalRange.to)) {
                fromIdx = Math.max(0, Math.floor(logicalRange.from));
                toIdx = Math.min(bars.length - 1, Math.ceil(logicalRange.to));
            }
        } catch {
            // Fall back to default visible slice
        }

        if (fromIdx > toIdx) {
            fromIdx = 0;
            toIdx = bars.length - 1;
        }

        let highIdx = fromIdx;
        let lowIdx = fromIdx;
        for (let i = fromIdx + 1; i <= toIdx; i++) {
            if (bars[i].high > bars[highIdx].high) highIdx = i;
            if (bars[i].low < bars[lowIdx].low) lowIdx = i;
        }

        const palette = getCandlePalette(colorScheme);
        const eventsSig = events.map((e) => e.time).join(',');
        const sig = `${bars.length}:${highIdx}:${lowIdx}:${colorScheme}:${isIntraday}:${eventsSig}`;
        if (lastMarkerSigRef.current === sig) return;
        lastMarkerSigRef.current = sig;

        const items: Array<{ barIdx: number; marker: SeriesMarker<Time> }> = [];
        if (bars.length >= 2) {
            items.push({
                barIdx: highIdx,
                marker: {
                    time: bars[highIdx].chartTime as Time,
                    position: 'aboveBar',
                    color: palette.upColor,
                    shape: 'arrowDown',
                    size: 0,
                    text: formatMarkerPrice(bars[highIdx].high),
                },
            });
            items.push({
                barIdx: lowIdx,
                marker: {
                    time: bars[lowIdx].chartTime as Time,
                    position: 'belowBar',
                    color: palette.downColor,
                    shape: 'arrowUp',
                    size: 0,
                    text: formatMarkerPrice(bars[lowIdx].low),
                },
            });
        }

        if (!isIntraday && events.length > 0) {
            const markedDivIdx = new Set<number>();
            for (const ev of events) {
                const idx = findDividendBarIndex(bars, ev.time);
                if (idx >= 0 && !markedDivIdx.has(idx)) {
                    markedDivIdx.add(idx);
                    items.push({
                        barIdx: idx,
                        marker: {
                            time: bars[idx].chartTime as Time,
                            position: 'belowBar',
                            color: '#f59e0b',
                            shape: 'square',
                            size: 0.9,
                            text: 'D',
                        },
                    });
                }
            }
        }

        items.sort((a, b) => a.barIdx - b.barIdx);
        plugin.setMarkers(items.map((item) => item.marker));
    }, [bars, events, colorScheme, isIntraday]);

    updateMarkersFnRef.current = syncMarkers;

    // Initialize chart once per locale or intraday/daily time-unit switch
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const initHeight = container.clientHeight > 100 ? container.clientHeight : getFallbackChartHeight();

        const chart = createChart(container, {
            layout: {
                background: { type: ColorType.Solid, color: 'transparent' },
                textColor: 'rgba(255, 255, 255, 0.72)',
                fontSize: 11,
                panes: {
                    enableResize: false,
                    separatorColor: 'rgba(255, 255, 255, 0.14)',
                    separatorHoverColor: 'rgba(255, 255, 255, 0.25)',
                },
            },
            localization: { locale },
            grid: {
                vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
                horzLines: { color: 'rgba(255, 255, 255, 0.08)' },
            },
            width: Math.max(container.clientWidth, 1),
            height: initHeight,
            timeScale: {
                borderVisible: false,
                timeVisible: isIntraday,
                secondsVisible: false,
                rightOffset: 4,
            },
            rightPriceScale: {
                borderVisible: false,
                autoScale: true,
                mode: toLightWeightScaleMode(scaleMode),
                scaleMargins: { top: 0.09, bottom: 0.08 },
            },
            handleScroll: true,
            handleScale: true,
            crosshair: {
                mode: CrosshairMode.Normal,
                vertLine: { labelBackgroundColor: '#3b82f6' },
                horzLine: { labelBackgroundColor: '#3b82f6' },
            },
        });
        chartRef.current = chart;

        const palette = getCandlePalette(colorScheme);
        const series = chart.addSeries(CandlestickSeries, {
            ...palette,
            borderVisible: false,
        });
        seriesRef.current = series;
        costLineRef.current = null;
        overlaySeriesRef.current.clear();
        subSeriesRef.current = [];
        lastMarkerSigRef.current = '';

        markersPluginRef.current = typeof createSeriesMarkers === 'function'
            ? createSeriesMarkers(series, [])
            : null;

        if (typeof chart.addPane === 'function') {
            chart.addPane(true);
            const panes = typeof chart.panes === 'function' ? chart.panes() : [];
            panes[0]?.setStretchFactor?.(0.68);
            panes[1]?.setStretchFactor?.(0.32);
        }

        const measurePane0 = () => {
            if (chartRef.current !== chart) return;
            const p0Height = typeof chart.paneSize === 'function' ? chart.paneSize(0)?.height : 0;
            if (p0Height && p0Height > 0) {
                setSubPaneTopPx(Math.round(p0Height));
            }
        };

        const handleCrosshairMove = (param: { time?: Time }) => {
            const key = chartTimeKey(param.time);
            if (key && barIndexRef.current.has(key)) {
                setHoveredTimeKey(key);
            } else {
                setHoveredTimeKey(null);
            }
        };
        chart.subscribeCrosshairMove(handleCrosshairMove);

        const handleVisibleRangeChange = () => {
            updateMarkersFnRef.current();
        };
        chart.timeScale().subscribeVisibleLogicalRangeChange?.(handleVisibleRangeChange);

        const updateSize = () => {
            if (chartRef.current !== chart || !containerRef.current) return;
            const w = Math.max(containerRef.current.clientWidth, 1);
            const h = containerRef.current.clientHeight > 100
                ? containerRef.current.clientHeight
                : getFallbackChartHeight();
            chart.applyOptions({ width: w, height: h });
            measurePane0();
        };

        let resizeObserver: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(updateSize);
            resizeObserver.observe(container);
        }
        window.addEventListener('resize', updateSize);
        measurePane0();

        return () => {
            window.removeEventListener('resize', updateSize);
            resizeObserver?.disconnect();
            chart.unsubscribeCrosshairMove(handleCrosshairMove);
            chart.timeScale().unsubscribeVisibleLogicalRangeChange?.(handleVisibleRangeChange);
            overlaySeriesRef.current.clear();
            subSeriesRef.current = [];
            markersPluginRef.current = null;
            costLineRef.current = null;
            chart.remove();
            if (chartRef.current === chart) chartRef.current = null;
            if (seriesRef.current === series) seriesRef.current = null;
        };
    }, [locale, isIntraday]);

    // Apply candlestick color palette
    useEffect(() => {
        const series = seriesRef.current;
        if (!series) return;
        series.applyOptions(getCandlePalette(colorScheme));
    }, [colorScheme, locale, isIntraday]);

    // Apply right price scale mode
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) return;
        chart.applyOptions({
            rightPriceScale: {
                borderVisible: false,
                autoScale: true,
                mode: toLightWeightScaleMode(scaleMode),
                scaleMargins: { top: 0.09, bottom: 0.08 },
            },
        });
    }, [scaleMode, locale, isIntraday]);

    // Update candlesticks + initial zoom + markers
    useEffect(() => {
        const chart = chartRef.current;
        const series = seriesRef.current;
        if (!chart || !series) return;

        series.setData(
            bars.map((bar) => ({
                time: bar.chartTime as Time,
                open: bar.open,
                high: bar.high,
                low: bar.low,
                close: bar.close,
            })),
        );

        const defaultVisible = getDefaultVisibleCount();
        if (bars.length > defaultVisible) {
            chart.timeScale().setVisibleLogicalRange({
                from: bars.length - defaultVisible,
                to: bars.length + 2,
            });
        } else {
            chart.timeScale().fitContent();
        }

        lastMarkerSigRef.current = '';
        syncMarkers();
    }, [bars, timeframe, locale, isIntraday, syncMarkers]);

    // Update markers when events/colorScheme change without reloading bars
    useEffect(() => {
        syncMarkers();
    }, [syncMarkers]);

    // Manage holding average cost horizontal dashed line
    useEffect(() => {
        const series = seriesRef.current;
        if (!series) return;

        if (costLineRef.current) {
            series.removePriceLine(costLineRef.current);
            costLineRef.current = null;
        }

        if (
            bars.length > 0
            && showCostLine
            && !hideValues
            && avgCost != null
            && Number.isFinite(avgCost)
            && avgCost > 0
        ) {
            costLineRef.current = series.createPriceLine({
                price: avgCost,
                color: '#f59e0b',
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: true,
                title: t.terminalCostLine,
            });
        }
    }, [bars, showCostLine, hideValues, avgCost, t.terminalCostLine, locale, isIntraday]);

    // Sync main-pane indicator overlays (MA5/MA10/MA20/MA60, BB, VWAP)
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) return;

        const desired: Array<{ key: string; color: string; lineStyle?: LineStyle; values: (number | null)[] }> = [];
        const { overlays } = indicators;
        if (overlays.ma5) desired.push({ key: 'ma5', color: MA_COLORS[0], values: computed.ma[0] });
        if (overlays.ma10) desired.push({ key: 'ma10', color: MA_COLORS[1], values: computed.ma[1] });
        if (overlays.ma20) desired.push({ key: 'ma20', color: MA_COLORS[2], values: computed.ma[2] });
        if (overlays.ma60) desired.push({ key: 'ma60', color: MA_COLORS[3], values: computed.ma[3] });
        if (overlays.bb) {
            desired.push({ key: 'bbUpper', color: BB_LINE_COLOR, values: computed.bb.upper });
            desired.push({ key: 'bbMiddle', color: BB_MID_COLOR, lineStyle: LineStyle.Dashed, values: computed.bb.middle });
            desired.push({ key: 'bbLower', color: BB_LINE_COLOR, values: computed.bb.lower });
        }
        if (overlays.vwap) {
            desired.push({ key: 'vwap', color: VWAP_COLOR, values: computed.vwap });
        }

        const desiredKeys = new Set(desired.map((d) => d.key));
        for (const [key, line] of overlaySeriesRef.current.entries()) {
            if (!desiredKeys.has(key)) {
                try {
                    chart.removeSeries(line);
                } catch {
                    // Ignore already-removed series
                }
                overlaySeriesRef.current.delete(key);
            }
        }

        for (const spec of desired) {
            let line = overlaySeriesRef.current.get(spec.key);
            if (!line) {
                line = chart.addSeries(LineSeries, {
                    color: spec.color,
                    lineWidth: 1,
                    lineStyle: spec.lineStyle ?? LineStyle.Solid,
                    lastValueVisible: false,
                    priceLineVisible: false,
                    crosshairMarkerVisible: false,
                }, 0);
                overlaySeriesRef.current.set(spec.key, line);
            }
            line.setData(buildLineData(bars, spec.values));
        }
    }, [bars, indicators.overlays, computed.ma, computed.bb, computed.vwap, locale, isIntraday]);

    // Sync synchronized sub-pane (pane 1: Volume/MV, KDJ, MACD, RSI, BIAS, W%R)
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) return;

        for (const s of subSeriesRef.current) {
            try {
                chart.removeSeries(s);
            } catch {
                // Ignore removed series
            }
        }
        subSeriesRef.current = [];

        if (bars.length === 0) return;

        const subPaneIndex = typeof chart.addPane === 'function' ? 1 : 0;
        const upColor = colorScheme === 'tw' ? UP_COLOR_TW : UP_COLOR_INTL;
        const downColor = colorScheme === 'tw' ? DOWN_COLOR_TW : DOWN_COLOR_INTL;
        const upFade = colorScheme === 'tw' ? UP_FADE_TW : UP_FADE_INTL;
        const downFade = colorScheme === 'tw' ? DOWN_FADE_TW : DOWN_FADE_INTL;

        try {
            chart.priceScale?.('right', subPaneIndex)?.applyOptions?.({
                borderVisible: false,
                autoScale: true,
                scaleMargins: { top: 0.26, bottom: 0.06 },
            });
        } catch {
            // Guard mock compatibility
        }

        const addSubLine = (values: (number | null)[], color: string, lineWidth: 1 | 2 = 1) => {
            const line = chart.addSeries(LineSeries, {
                color,
                lineWidth,
                lastValueVisible: false,
                priceLineVisible: false,
                crosshairMarkerVisible: false,
            }, subPaneIndex);
            line.setData(buildLineData(bars, values));
            subSeriesRef.current.push(line);
            return line;
        };

        const addRefLine = (series: ISeriesApi<SeriesType>, price: number) => {
            try {
                series.createPriceLine({
                    price,
                    color: 'rgba(148, 163, 184, 0.35)',
                    lineWidth: 1,
                    lineStyle: LineStyle.Dashed,
                    axisLabelVisible: true,
                    title: '',
                });
            } catch {
                // Guard mock compatibility
            }
        };

        const mode = indicators.activeSubPane;
        if (mode === 'vol') {
            const hist = chart.addSeries(HistogramSeries, {
                priceFormat: isTwStock
                    ? { type: 'price', precision: 0, minMove: 1 }
                    : { type: 'volume' },
                priceLineVisible: false,
                lastValueVisible: false,
            }, subPaneIndex);
            hist.setData(
                bars.map((bar, i) => {
                    const prevClose = i > 0 ? bars[i - 1].close : bar.open;
                    const isUp = bar.close >= prevClose;
                    return {
                        time: bar.chartTime as Time,
                        value: computed.vma.volume[i] ?? 0,
                        color: isUp ? upColor : downColor,
                    };
                }),
            );
            subSeriesRef.current.push(hist);
            addSubLine(computed.vma.mvFast, SUB_COLORS[0]);
            addSubLine(computed.vma.mvSlow, SUB_COLORS[1]);
        } else if (mode === 'kdj') {
            const kLine = addSubLine(computed.kdj.k, SUB_COLORS[1]);
            addSubLine(computed.kdj.d, SUB_COLORS[2]);
            addSubLine(computed.kdj.j, SUB_COLORS[0]);
            addRefLine(kLine, 80);
            addRefLine(kLine, 20);
        } else if (mode === 'macd') {
            const macdHist = chart.addSeries(HistogramSeries, {
                priceLineVisible: false,
                lastValueVisible: false,
            }, subPaneIndex);
            const histData: Array<{ time: Time; value: number; color: string }> = [];
            let prevH: number | null = null;
            for (let i = 0; i < bars.length; i++) {
                const h = computed.macd.hist[i];
                if (h === null || !Number.isFinite(h)) continue;
                let color: string;
                if (h >= 0) {
                    color = prevH !== null && h < prevH ? upFade : upColor;
                } else {
                    color = prevH !== null && h > prevH ? downFade : downColor;
                }
                histData.push({ time: bars[i].chartTime as Time, value: h, color });
                prevH = h;
            }
            macdHist.setData(histData);
            subSeriesRef.current.push(macdHist);
            const difLine = addSubLine(computed.macd.dif, SUB_COLORS[1]);
            addSubLine(computed.macd.dea, SUB_COLORS[2]);
            addRefLine(difLine, 0);
        } else if (mode === 'rsi') {
            const rsiLine = addSubLine(computed.rsi, SUB_COLORS[0]);
            addRefLine(rsiLine, 70);
            addRefLine(rsiLine, 30);
        } else if (mode === 'bias') {
            const b1Line = addSubLine(computed.bias.b1, SUB_COLORS[0]);
            addSubLine(computed.bias.b2, SUB_COLORS[2]);
            addSubLine(computed.bias.b3, SUB_COLORS[1]);
            addRefLine(b1Line, 0);
        } else if (mode === 'wr') {
            const wrLine = addSubLine(computed.wr, SUB_COLORS[2]);
            addRefLine(wrLine, -20);
            addRefLine(wrLine, -80);
        }

        const p0Height = typeof chart.paneSize === 'function' ? chart.paneSize(0)?.height : 0;
        if (p0Height && p0Height > 0) {
            setSubPaneTopPx(Math.round(p0Height));
        }
    }, [bars, indicators.activeSubPane, indicators.params, computed, colorScheme, isTwStock, locale, isIntraday]);

    const activeIndex = hoveredTimeKey !== null
        ? (barIndexByKey.get(hoveredTimeKey) ?? bars.length - 1)
        : bars.length - 1;
    const prevIdx = activeIndex > 0 ? activeIndex - 1 : -1;
    const activeBar = activeIndex >= 0 ? bars[activeIndex] : null;
    const prevBar = prevIdx >= 0 ? bars[prevIdx] : null;

    const closeVsPrevDir = activeBar
        ? prevBar && prevBar.close > 0
            ? activeBar.close > prevBar.close ? 'up' : activeBar.close < prevBar.close ? 'down' : 'neutral'
            : activeBar.close > activeBar.open ? 'up' : activeBar.close < activeBar.open ? 'down' : 'neutral'
        : 'neutral';

    const priceDir = (val: number): string => {
        if (!activeBar) return '';
        const ref = prevBar?.close ?? activeBar.open;
        if (val > ref) return 'up';
        if (val < ref) return 'down';
        return 'neutral';
    };

    const maKeys: Array<{ key: keyof TerminalOverlayFlags; label: string; color: string; series: (number | null)[] }> = [
        { key: 'ma5', label: `MA${indicators.params.maPeriods[0]}`, color: MA_COLORS[0], series: computed.ma[0] },
        { key: 'ma10', label: `MA${indicators.params.maPeriods[1]}`, color: MA_COLORS[1], series: computed.ma[1] },
        { key: 'ma20', label: `MA${indicators.params.maPeriods[2]}`, color: MA_COLORS[2], series: computed.ma[2] },
        { key: 'ma60', label: `MA${indicators.params.maPeriods[3]}`, color: MA_COLORS[3], series: computed.ma[3] },
    ];

    const renderDirTriangle = (dir: 'up' | 'down' | null) => {
        if (!dir) return null;
        return <span className={`terminal-delta-tri ${dir}`}>{dir === 'up' ? '▲' : '▼'}</span>;
    };

    const renderSubReadout = () => {
        if (activeIndex < 0) return null;
        const { activeSubPane: mode, params } = indicators;

        if (mode === 'vol') {
            const curVol = computed.vma.volume[activeIndex] ?? 0;
            const prevVol = prevIdx >= 0 ? computed.vma.volume[prevIdx] : null;
            const curFast = computed.vma.mvFast[activeIndex];
            const prevFast = prevIdx >= 0 ? computed.vma.mvFast[prevIdx] : null;
            const curSlow = computed.vma.mvSlow[activeIndex];
            const prevSlow = prevIdx >= 0 ? computed.vma.mvSlow[prevIdx] : null;
            return (
                <>
                    <span className="sub-readout-item">
                        <em>{isTwStock ? t.terminalVolumeLots : t.terminalVolume}</em>{' '}
                        {formatReadoutVolume(curVol, isTwStock, locale)}
                        {renderDirTriangle(getDeltaDir(curVol, prevVol))}
                    </span>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[0] }}>
                        MV{params.vmaFast} {formatSubVolumeNum(curFast, isTwStock, locale)}
                        {renderDirTriangle(getDeltaDir(curFast, prevFast))}
                    </span>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[1] }}>
                        MV{params.vmaSlow} {formatSubVolumeNum(curSlow, isTwStock, locale)}
                        {renderDirTriangle(getDeltaDir(curSlow, prevSlow))}
                    </span>
                </>
            );
        }

        if (mode === 'kdj') {
            const k = computed.kdj.k[activeIndex];
            const d = computed.kdj.d[activeIndex];
            const j = computed.kdj.j[activeIndex];
            return (
                <>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[1] }}>
                        K{params.kdjPeriod} {formatIndicatorNum(k)}
                        {renderDirTriangle(getDeltaDir(k, prevIdx >= 0 ? computed.kdj.k[prevIdx] : null))}
                    </span>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[2] }}>
                        D {formatIndicatorNum(d)}
                        {renderDirTriangle(getDeltaDir(d, prevIdx >= 0 ? computed.kdj.d[prevIdx] : null))}
                    </span>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[0] }}>
                        J {formatIndicatorNum(j)}
                        {renderDirTriangle(getDeltaDir(j, prevIdx >= 0 ? computed.kdj.j[prevIdx] : null))}
                    </span>
                </>
            );
        }

        if (mode === 'macd') {
            const dif = computed.macd.dif[activeIndex];
            const dea = computed.macd.dea[activeIndex];
            const hist = computed.macd.hist[activeIndex];
            return (
                <>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[1] }}>
                        DIF {formatIndicatorNum(dif)}
                    </span>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[2] }}>
                        DEA {formatIndicatorNum(dea)}
                    </span>
                    <span className="sub-readout-item">
                        MACD {formatIndicatorNum(hist)}
                    </span>
                </>
            );
        }

        if (mode === 'rsi') {
            const val = computed.rsi[activeIndex];
            return (
                <span className="sub-readout-item" style={{ color: SUB_COLORS[0] }}>
                    RSI{params.rsiPeriod} {formatIndicatorNum(val)}
                    {renderDirTriangle(getDeltaDir(val, prevIdx >= 0 ? computed.rsi[prevIdx] : null))}
                </span>
            );
        }

        if (mode === 'bias') {
            return (
                <>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[0] }}>
                        BIAS{params.biasPeriods[0]} {formatIndicatorNum(computed.bias.b1[activeIndex])}%
                    </span>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[2] }}>
                        BIAS{params.biasPeriods[1]} {formatIndicatorNum(computed.bias.b2[activeIndex])}%
                    </span>
                    <span className="sub-readout-item" style={{ color: SUB_COLORS[1] }}>
                        BIAS{params.biasPeriods[2]} {formatIndicatorNum(computed.bias.b3[activeIndex])}%
                    </span>
                </>
            );
        }

        const wrVal = computed.wr[activeIndex];
        return (
            <span className="sub-readout-item" style={{ color: SUB_COLORS[2] }}>
                W%R{params.wrPeriod} {formatIndicatorNum(wrVal)}
                {renderDirTriangle(getDeltaDir(wrVal, prevIdx >= 0 ? computed.wr[prevIdx] : null))}
            </span>
        );
    };

    const rawActiveVolume = activeBar ? activeBar.volume / volumeDivisor : 0;

    return (
        <div className={`terminal-chart-wrap color-scheme-${colorScheme}`}>
            {activeBar && (
                <div className="terminal-ohlcv-bar" data-testid="terminal-ohlcv-bar">
                    <span className="terminal-ohlcv-item">
                        <em>{t.terminalOpen}</em>{' '}
                        <span className={priceDir(activeBar.open)}>{formatPrice(activeBar.open)}</span>
                    </span>
                    <span className="terminal-ohlcv-item">
                        <em>{t.terminalHigh}</em>{' '}
                        <span className={priceDir(activeBar.high)}>{formatPrice(activeBar.high)}</span>
                    </span>
                    <span className="terminal-ohlcv-item">
                        <em>{t.terminalLow}</em>{' '}
                        <span className={priceDir(activeBar.low)}>{formatPrice(activeBar.low)}</span>
                    </span>
                    <span className="terminal-ohlcv-item">
                        <em>{t.terminalClose}</em>{' '}
                        <span className={closeVsPrevDir}>{formatPrice(activeBar.close)}</span>
                    </span>
                    <span className="terminal-ohlcv-item">
                        <em>{isTwStock ? t.terminalVolumeLots : t.terminalVolume}</em>{' '}
                        {formatReadoutVolume(rawActiveVolume, isTwStock, locale)}
                    </span>
                    <span className="terminal-ohlcv-date">{activeBar.time}</span>
                </div>
            )}

            <div className="terminal-overlay-strip" data-testid="terminal-overlay-strip">
                {maKeys.map((item) => {
                    const checked = indicators.overlays[item.key];
                    const curVal = activeIndex >= 0 ? item.series[activeIndex] : null;
                    const prevVal = prevIdx >= 0 ? item.series[prevIdx] : null;
                    const dir = getDeltaDir(curVal, prevVal);
                    return (
                        <button
                            key={item.key}
                            type="button"
                            className={`terminal-overlay-check${checked ? ' checked' : ''}`}
                            data-testid={`overlay-toggle-${item.key}`}
                            aria-pressed={checked}
                            onClick={() => onToggleOverlay(item.key)}
                        >
                            <span
                                className="overlay-checkbox-box"
                                style={checked ? { backgroundColor: item.color, borderColor: item.color } : { borderColor: item.color }}
                            >
                                {checked && <Check size={10} strokeWidth={3} />}
                            </span>
                            <span className="overlay-check-label" style={{ color: item.color }}>
                                {item.label}
                            </span>
                            {checked && curVal !== null && (
                                <span className="overlay-check-val">
                                    {formatPrice(curVal)}
                                    {renderDirTriangle(dir)}
                                </span>
                            )}
                        </button>
                    );
                })}

                <button
                    type="button"
                    className={`terminal-overlay-check${indicators.overlays.bb ? ' checked' : ''}`}
                    data-testid="overlay-toggle-bb"
                    aria-pressed={indicators.overlays.bb}
                    onClick={() => onToggleOverlay('bb')}
                >
                    <span
                        className="overlay-checkbox-box"
                        style={indicators.overlays.bb
                            ? { backgroundColor: BB_LINE_COLOR, borderColor: BB_LINE_COLOR }
                            : { borderColor: BB_LINE_COLOR }}
                    >
                        {indicators.overlays.bb && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span className="overlay-check-label" style={{ color: BB_LINE_COLOR }}>
                        BB({indicators.params.bbPeriod})
                    </span>
                </button>

                <button
                    type="button"
                    className={`terminal-overlay-check${indicators.overlays.vwap ? ' checked' : ''}`}
                    data-testid="overlay-toggle-vwap"
                    aria-pressed={indicators.overlays.vwap}
                    onClick={() => onToggleOverlay('vwap')}
                >
                    <span
                        className="overlay-checkbox-box"
                        style={indicators.overlays.vwap
                            ? { backgroundColor: VWAP_COLOR, borderColor: VWAP_COLOR }
                            : { borderColor: VWAP_COLOR }}
                    >
                        {indicators.overlays.vwap && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span className="overlay-check-label" style={{ color: VWAP_COLOR }}>
                        VWAP
                    </span>
                    {indicators.overlays.vwap && activeIndex >= 0 && computed.vwap[activeIndex] !== null && (
                        <span className="overlay-check-val">
                            {formatPrice(computed.vwap[activeIndex])}
                        </span>
                    )}
                </button>

                {isHolding && (
                    <button
                        type="button"
                        className={`terminal-overlay-check cost-chip${showCostLine && !hideValues ? ' checked' : ''}`}
                        data-testid="terminal-cost-line-toggle"
                        aria-pressed={showCostLine && !hideValues}
                        disabled={hideValues}
                        onClick={onToggleCostLine}
                    >
                        <span
                            className="overlay-checkbox-box"
                            style={showCostLine && !hideValues
                                ? { backgroundColor: '#f59e0b', borderColor: '#f59e0b' }
                                : { borderColor: '#f59e0b' }}
                        >
                            {showCostLine && !hideValues && <Check size={10} strokeWidth={3} />}
                        </span>
                        <span className="overlay-check-label" style={{ color: '#f59e0b' }}>
                            {t.terminalCostLine}
                        </span>
                    </button>
                )}
            </div>

            <div className="terminal-canvas-stage">
                <div
                    ref={containerRef}
                    className="terminal-chart-canvas"
                    data-testid="terminal-chart-canvas"
                    aria-label={`${symbol} candlestick chart`}
                />
                {bars.length > 0 && (
                    <div
                        className="terminal-sub-readout"
                        data-testid="terminal-sub-readout"
                        style={subPaneTopPx ? { top: `${subPaneTopPx + 4}px` } : undefined}
                    >
                        {renderSubReadout()}
                    </div>
                )}
            </div>
        </div>
    );
};
