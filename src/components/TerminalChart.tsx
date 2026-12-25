import { useCallback, useEffect, useMemo, useRef, useState, type FC, type ReactNode } from 'react';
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
    type Logical,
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
import {
    calculateLiquidityHunter,
    calculateSmartMoneyVolume,
    calculateVolumeProfileAndSR,
} from '../utils/terminalStructure';

export interface TerminalFibPriceLine {
    ratio: number;
    label: string;
    price: number;
    color: string;
}

export interface TerminalMonteCarloOverlay {
    horizonDays: number;
    fanPath: Array<{
        day: number;
        p10: number;
        p25: number;
        p50: number;
        p75: number;
        p90: number;
    }>;
}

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
    liveTickPrice?: number | null;
    fibonacciLines?: TerminalFibPriceLine[];
    monteCarloOverlay?: TerminalMonteCarloOverlay | null;
    appTheme?: 'dark' | 'light';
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
const LIQ_COLOR = '#c084fc';
const SR_VP_COLOR = '#2dd4bf';
const SMV_COLOR = '#00e5a0';
const SUB_COLORS = ['#a78bfa', '#f59e0b', '#60a5fa'] as const;

function getChartChromeColors(isLight: boolean) {
    if (isLight) {
        return {
            textColor: '#5d574f',
            separatorColor: 'rgba(42, 36, 28, 0.14)',
            separatorHoverColor: 'rgba(42, 36, 28, 0.28)',
            vertLines: 'rgba(42, 36, 28, 0.05)',
            horzLines: 'rgba(42, 36, 28, 0.09)',
            labelBg: '#3b6ea5',
            pillBg: 'rgba(250, 247, 240, 0.95)',
            pillBorder: 'rgba(42, 36, 28, 0.18)',
            subText: '#5d574f',
        };
    }
    return {
        textColor: 'rgba(255, 255, 255, 0.72)',
        separatorColor: 'rgba(255, 255, 255, 0.14)',
        separatorHoverColor: 'rgba(255, 255, 255, 0.25)',
        vertLines: 'rgba(255, 255, 255, 0.04)',
        horzLines: 'rgba(255, 255, 255, 0.08)',
        labelBg: '#3b82f6',
        pillBg: 'rgba(13, 16, 22, 0.92)',
        pillBorder: 'rgba(255, 255, 255, 0.14)',
        subText: '#94a3b8',
    };
}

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
    liveTickPrice = null,
    fibonacciLines,
    monteCarloOverlay = null,
    appTheme = 'dark',
    onToggleOverlay,
    onToggleCostLine,
}) => {
    const t = translations[language];
    const locale = language === 'zh' ? 'zh-TW' : 'en-US';
    const chrome = getChartChromeColors(appTheme === 'light');
    const isIntraday = isIntradayTimeframe(timeframe);
    const isTwStock = useMemo(() => inferTerminalMarket(symbol) === 'TW', [symbol]);
    const volumeDivisor = isTwStock ? 1000 : 1;

    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
    const overlaySeriesRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map());
    const subSeriesRef = useRef<ISeriesApi<SeriesType>[]>([]);
    const costLineRef = useRef<IPriceLine | null>(null);
    const fibLinesRef = useRef<IPriceLine[]>([]);
    const mcSeriesRef = useRef<ISeriesApi<'Line'>[]>([]);
    const hadMcOverlayRef = useRef<boolean>(false);
    const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
    const lastMarkerSigRef = useRef<string>('');
    const lastSeriesIdentityRef = useRef<string>('');
    const updateMarkersFnRef = useRef<() => void>(() => {});
    const rafSyncRef = useRef<number | null>(null);

    const [hoveredTimeKey, setHoveredTimeKey] = useState<string | null>(null);
    const [subPaneTopPx, setSubPaneTopPx] = useState<number | null>(null);
    const [pane0Dims, setPane0Dims] = useState<{ width: number; height: number } | null>(null);
    const [overlayTick, setOverlayTick] = useState<number>(0);

    const computed = useMemo(
        () => computeAllTerminalIndicators(bars, indicators, volumeDivisor),
        [bars, indicators, volumeDivisor],
    );

    const liqData = useMemo(
        () => (indicators.overlays.liq ? calculateLiquidityHunter(bars, indicators.params.swingLen) : null),
        [bars, indicators.overlays.liq, indicators.params.swingLen],
    );

    const vpSrData = useMemo(
        () => (indicators.overlays.srVp ? calculateVolumeProfileAndSR(bars, { swingLen: indicators.params.swingLen }) : null),
        [bars, indicators.overlays.srVp, indicators.params.swingLen],
    );

    const smvData = useMemo(
        () => (indicators.overlays.smv
            ? calculateSmartMoneyVolume(bars, {
                zLen: indicators.params.smvZLen,
                zThreshold: indicators.params.smvZThreshold,
            })
            : null),
        [bars, indicators.overlays.smv, indicators.params.smvZLen, indicators.params.smvZThreshold],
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
    }, [symbol, timeframe]);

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

        const initChrome = getChartChromeColors(appTheme === 'light');
        const chart = createChart(container, {
            layout: {
                background: { type: ColorType.Solid, color: 'transparent' },
                textColor: initChrome.textColor,
                fontSize: 11,
                panes: {
                    enableResize: false,
                    separatorColor: initChrome.separatorColor,
                    separatorHoverColor: initChrome.separatorHoverColor,
                },
            },
            localization: { locale },
            grid: {
                vertLines: { color: initChrome.vertLines },
                horzLines: { color: initChrome.horzLines },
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
                vertLine: { labelBackgroundColor: initChrome.labelBg },
                horzLine: { labelBackgroundColor: initChrome.labelBg },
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
        fibLinesRef.current = [];
        mcSeriesRef.current = [];
        hadMcOverlayRef.current = false;
        overlaySeriesRef.current.clear();
        subSeriesRef.current = [];
        lastMarkerSigRef.current = '';
        lastSeriesIdentityRef.current = '';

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
            const tsWidth = typeof chart.timeScale?.().width === 'function' ? chart.timeScale().width() : 0;
            const fallbackW = containerRef.current?.clientWidth || 370;
            const fallbackH = Math.round((containerRef.current?.clientHeight || getFallbackChartHeight()) * 0.68);
            const nextH = p0Height && p0Height > 0 ? Math.round(p0Height) : fallbackH;
            const nextW = tsWidth && tsWidth > 0 ? Math.round(tsWidth) : Math.max(1, fallbackW - 56);
            if (p0Height && p0Height > 0) {
                setSubPaneTopPx(Math.round(p0Height));
            }
            setPane0Dims({ width: nextW, height: nextH });
        };

        const scheduleOverlaySync = () => {
            if (rafSyncRef.current !== null) return;
            const raf = typeof requestAnimationFrame === 'function'
                ? requestAnimationFrame
                : (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0);
            rafSyncRef.current = raf(() => {
                rafSyncRef.current = null;
                if (chartRef.current !== chart) return;
                measurePane0();
                setOverlayTick((n) => n + 1);
            });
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
            scheduleOverlaySync();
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
            setOverlayTick((n) => n + 1);
        };

        let resizeObserver: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(updateSize);
            resizeObserver.observe(container);
        }
        window.addEventListener('resize', updateSize);
        container.addEventListener('wheel', scheduleOverlaySync, { passive: true });
        container.addEventListener('pointerup', scheduleOverlaySync, { passive: true });
        container.addEventListener('touchend', scheduleOverlaySync, { passive: true });
        measurePane0();

        return () => {
            if (rafSyncRef.current !== null) {
                if (typeof cancelAnimationFrame === 'function') {
                    cancelAnimationFrame(rafSyncRef.current);
                } else {
                    clearTimeout(rafSyncRef.current);
                }
                rafSyncRef.current = null;
            }
            window.removeEventListener('resize', updateSize);
            container.removeEventListener('wheel', scheduleOverlaySync);
            container.removeEventListener('pointerup', scheduleOverlaySync);
            container.removeEventListener('touchend', scheduleOverlaySync);
            resizeObserver?.disconnect();
            chart.unsubscribeCrosshairMove(handleCrosshairMove);
            chart.timeScale().unsubscribeVisibleLogicalRangeChange?.(handleVisibleRangeChange);
            overlaySeriesRef.current.clear();
            subSeriesRef.current = [];
            markersPluginRef.current = null;
            costLineRef.current = null;
            fibLinesRef.current = [];
            mcSeriesRef.current = [];
            hadMcOverlayRef.current = false;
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

    // Apply dual eye-comfort theme chrome without resetting zoom/scroll
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) return;
        const c = getChartChromeColors(appTheme === 'light');
        chart.applyOptions({
            layout: {
                textColor: c.textColor,
                panes: {
                    separatorColor: c.separatorColor,
                    separatorHoverColor: c.separatorHoverColor,
                },
            },
            grid: {
                vertLines: { color: c.vertLines },
                horzLines: { color: c.horzLines },
            },
            crosshair: {
                vertLine: { labelBackgroundColor: c.labelBg },
                horzLine: { labelBackgroundColor: c.labelBg },
            },
        });
    }, [appTheme, locale, isIntraday]);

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

    // Update candlesticks + initial zoom (preserved across silent quote updates) + markers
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

        const seriesIdentity = `${symbol}:${timeframe}:${locale}:${isIntraday}`;
        if (bars.length > 0 && lastSeriesIdentityRef.current !== seriesIdentity) {
            lastSeriesIdentityRef.current = seriesIdentity;
            const defaultVisible = getDefaultVisibleCount();
            if (bars.length > defaultVisible) {
                chart.timeScale().setVisibleLogicalRange({
                    from: bars.length - defaultVisible,
                    to: bars.length + 2,
                });
            } else {
                chart.timeScale().fitContent();
            }
        } else if (bars.length === 0) {
            lastSeriesIdentityRef.current = '';
        }

        lastMarkerSigRef.current = '';
        updateMarkersFnRef.current();
        setOverlayTick((n) => n + 1);
    }, [bars, symbol, timeframe, locale, isIntraday]);

    // O(1) incremental last-bar update when live tick price arrives
    useEffect(() => {
        const series = seriesRef.current;
        if (
            !series
            || typeof series.update !== 'function'
            || bars.length === 0
            || typeof liveTickPrice !== 'number'
            || !Number.isFinite(liveTickPrice)
            || liveTickPrice <= 0
        ) {
            return;
        }
        const lastBar = bars[bars.length - 1];
        try {
            series.update({
                time: lastBar.chartTime as Time,
                open: lastBar.open,
                high: Math.max(lastBar.high, liveTickPrice),
                low: Math.min(lastBar.low, liveTickPrice),
                close: liveTickPrice,
            });
        } catch {
            // Guard against transient chart teardown or mock incompatibility
        }
    }, [liveTickPrice, bars]);

    // Update markers when events/colorScheme change without reloading bars
    useEffect(() => {
        syncMarkers();
    }, [syncMarkers]);

    const hasBars = bars.length > 0;

    // Manage holding average cost horizontal dashed line
    useEffect(() => {
        const series = seriesRef.current;
        if (!series) return;

        if (costLineRef.current) {
            series.removePriceLine(costLineRef.current);
            costLineRef.current = null;
        }

        if (
            hasBars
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
    }, [hasBars, showCostLine, hideValues, avgCost, t.terminalCostLine, locale, isIntraday]);

    // Manage Fibonacci entry-level horizontal reference price lines
    useEffect(() => {
        const series = seriesRef.current;
        if (!series) return;

        const clearFibLines = () => {
            for (const line of fibLinesRef.current) {
                try {
                    series.removePriceLine(line);
                } catch {
                    // Ignore already-removed lines
                }
            }
            fibLinesRef.current = [];
        };

        clearFibLines();

        if (hasBars && fibonacciLines && fibonacciLines.length > 0) {
            for (const item of fibonacciLines) {
                if (typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price <= 0) {
                    continue;
                }
                const isMajor = item.ratio === 0 || item.ratio === 0.5 || item.ratio === 0.618 || item.ratio === 1;
                const isSolid = item.ratio === 0 || item.ratio === 1;
                try {
                    const line = series.createPriceLine({
                        price: item.price,
                        color: item.color,
                        lineWidth: isMajor ? 2 : 1,
                        lineStyle: isSolid ? LineStyle.Solid : LineStyle.Dashed,
                        axisLabelVisible: true,
                        title: `Fib ${item.label}`,
                    });
                    fibLinesRef.current.push(line);
                } catch {
                    // Guard against transient chart teardown or mock incompatibility
                }
            }
        }

        return clearFibLines;
    }, [hasBars, fibonacciLines, locale, isIntraday]);

    const mcProjectedSteps = useMemo(() => {
        if (!monteCarloOverlay || monteCarloOverlay.fanPath.length < 2 || bars.length === 0) {
            return [];
        }
        const { horizonDays, fanPath } = monteCarloOverlay;
        const lastBar = bars[bars.length - 1];
        const isCrypto = inferTerminalMarket(symbol) === 'Crypto';

        const steps: Array<{
            time: Time;
            p10: number;
            p25: number;
            p50: number;
            p75: number;
            p90: number;
        }> = [{
            time: lastBar.chartTime as Time,
            p10: fanPath[0].p10,
            p25: fanPath[0].p25,
            p50: fanPath[0].p50,
            p75: fanPath[0].p75,
            p90: fanPath[0].p90,
        }];

        if (isIntraday && typeof lastBar.chartTime === 'number') {
            const stepSec = timeframe === '5m' ? 300 : timeframe === '15m' ? 900 : timeframe === '30m' ? 1800 : 3600;
            const totalSteps = Math.min(24, Math.max(10, Math.round(horizonDays / 3)));
            for (let k = 1; k <= totalSteps; k++) {
                const srcIdx = Math.min(fanPath.length - 1, Math.round((k / totalSteps) * (fanPath.length - 1)));
                const pt = fanPath[srcIdx];
                steps.push({
                    time: (lastBar.chartTime + k * stepSec) as Time,
                    p10: pt.p10,
                    p25: pt.p25,
                    p50: pt.p50,
                    p75: pt.p75,
                    p90: pt.p90,
                });
            }
            return steps;
        }

        const baseDateStr = String(lastBar.time || lastBar.chartTime).slice(0, 10);
        const parsedMs = Date.parse(`${baseDateStr}T00:00:00Z`);
        if (!Number.isFinite(parsedMs)) return [];
        const cursor = new Date(parsedMs);

        if (timeframe === '1wk') {
            const totalSteps = Math.max(2, Math.round(horizonDays / 5));
            for (let k = 1; k <= totalSteps; k++) {
                cursor.setUTCDate(cursor.getUTCDate() + 7);
                const srcIdx = Math.min(fanPath.length - 1, Math.round((k / totalSteps) * (fanPath.length - 1)));
                const pt = fanPath[srcIdx];
                steps.push({
                    time: cursor.toISOString().slice(0, 10) as Time,
                    p10: pt.p10,
                    p25: pt.p25,
                    p50: pt.p50,
                    p75: pt.p75,
                    p90: pt.p90,
                });
            }
            return steps;
        }

        if (timeframe === '1mo') {
            const totalSteps = Math.max(1, Math.round(horizonDays / 21));
            const baseDay = Math.min(cursor.getUTCDate(), 28);
            for (let k = 1; k <= totalSteps; k++) {
                cursor.setUTCDate(1);
                cursor.setUTCMonth(cursor.getUTCMonth() + 1);
                cursor.setUTCDate(baseDay);
                const srcIdx = Math.min(fanPath.length - 1, Math.round((k / totalSteps) * (fanPath.length - 1)));
                const pt = fanPath[srcIdx];
                steps.push({
                    time: cursor.toISOString().slice(0, 10) as Time,
                    p10: pt.p10,
                    p25: pt.p25,
                    p50: pt.p50,
                    p75: pt.p75,
                    p90: pt.p90,
                });
            }
            return steps;
        }

        const totalSteps = fanPath.length - 1;
        for (let k = 1; k <= totalSteps; k++) {
            cursor.setUTCDate(cursor.getUTCDate() + 1);
            if (!isCrypto) {
                while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6) {
                    cursor.setUTCDate(cursor.getUTCDate() + 1);
                }
            }
            const pt = fanPath[k];
            steps.push({
                time: cursor.toISOString().slice(0, 10) as Time,
                p10: pt.p10,
                p25: pt.p25,
                p50: pt.p50,
                p75: pt.p75,
                p90: pt.p90,
            });
        }
        return steps;
    }, [bars, timeframe, symbol, monteCarloOverlay]);

    // Manage Monte Carlo GBM forecast future line series & right-side time-axis expansion
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) return;

        const clearMcSeries = () => {
            for (const s of mcSeriesRef.current) {
                try {
                    chart.removeSeries(s);
                } catch {
                    // Ignore already-removed series
                }
            }
            mcSeriesRef.current = [];
        };

        clearMcSeries();

        if (mcProjectedSteps.length >= 2) {
            const isLight = appTheme === 'light';
            const bandColor = isLight ? 'rgba(37, 99, 235, 0.58)' : 'rgba(56, 189, 248, 0.65)';
            const medianColor = isLight ? '#1d4ed8' : '#38bdf8';

            const p90Series = chart.addSeries(LineSeries, {
                color: bandColor,
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                lastValueVisible: true,
                priceLineVisible: false,
                crosshairMarkerVisible: false,
            }, 0);
            p90Series.setData(mcProjectedSteps.map((s) => ({ time: s.time, value: s.p90 })));

            const p50Series = chart.addSeries(LineSeries, {
                color: medianColor,
                lineWidth: 2,
                lineStyle: LineStyle.Solid,
                lastValueVisible: true,
                priceLineVisible: false,
                crosshairMarkerVisible: false,
            }, 0);
            p50Series.setData(mcProjectedSteps.map((s) => ({ time: s.time, value: s.p50 })));

            const p10Series = chart.addSeries(LineSeries, {
                color: bandColor,
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                lastValueVisible: true,
                priceLineVisible: false,
                crosshairMarkerVisible: false,
            }, 0);
            p10Series.setData(mcProjectedSteps.map((s) => ({ time: s.time, value: s.p10 })));

            mcSeriesRef.current = [p90Series, p50Series, p10Series];
            hadMcOverlayRef.current = true;

            try {
                chart.timeScale().setVisibleLogicalRange({
                    from: Math.max(0, bars.length - 36),
                    to: bars.length - 1 + mcProjectedSteps.length + 2,
                });
            } catch {
                // Guard mock compatibility
            }
            const raf = typeof requestAnimationFrame === 'function'
                ? requestAnimationFrame
                : (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0);
            raf(() => setOverlayTick((n) => n + 1));
        } else if (hadMcOverlayRef.current) {
            hadMcOverlayRef.current = false;
            try {
                if (bars.length > 0) {
                    const defaultVisible = getDefaultVisibleCount();
                    chart.timeScale().setVisibleLogicalRange({
                        from: Math.max(0, bars.length - defaultVisible),
                        to: bars.length + 2,
                    });
                }
            } catch {
                // Guard mock compatibility
            }
            setOverlayTick((n) => n + 1);
        }

        return clearMcSeries;
    }, [bars.length, mcProjectedSteps, appTheme, locale, isIntraday]);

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

    // Trigger SVG structure & Monte Carlo fan coordinate re-projection after data / toggle / scale changes
    useEffect(() => {
        if (
            !indicators.overlays.liq
            && !indicators.overlays.srVp
            && !indicators.overlays.smv
            && mcProjectedSteps.length < 2
        ) {
            return;
        }
        const raf = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame
            : (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0);
        const id = raf(() => {
            const chart = chartRef.current;
            if (chart) {
                const p0Height = typeof chart.paneSize === 'function' ? chart.paneSize(0)?.height : 0;
                const tsWidth = typeof chart.timeScale?.().width === 'function' ? chart.timeScale().width() : 0;
                if (p0Height && p0Height > 0) {
                    setPane0Dims({
                        width: tsWidth && tsWidth > 0 ? Math.round(tsWidth) : Math.max(1, (containerRef.current?.clientWidth || 370) - 56),
                        height: Math.round(p0Height),
                    });
                }
            }
            setOverlayTick((n) => n + 1);
        });
        return () => {
            if (typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(id);
            } else {
                clearTimeout(id);
            }
        };
    }, [bars, scaleMode, colorScheme, indicators.overlays.liq, indicators.overlays.srVp, indicators.overlays.smv, liqData, vpSrData, smvData, mcProjectedSteps, locale, isIntraday]);

    const activeIndex = hoveredTimeKey !== null
        ? (barIndexByKey.get(hoveredTimeKey) ?? bars.length - 1)
        : bars.length - 1;
    const prevIdx = activeIndex > 0 ? activeIndex - 1 : -1;
    const rawActiveBar = activeIndex >= 0 ? bars[activeIndex] : null;
    const activeBar = useMemo(() => {
        if (!rawActiveBar) return null;
        if (
            hoveredTimeKey === null
            && activeIndex === bars.length - 1
            && typeof liveTickPrice === 'number'
            && Number.isFinite(liveTickPrice)
            && liveTickPrice > 0
        ) {
            return {
                ...rawActiveBar,
                high: Math.max(rawActiveBar.high, liveTickPrice),
                low: Math.min(rawActiveBar.low, liveTickPrice),
                close: liveTickPrice,
            };
        }
        return rawActiveBar;
    }, [rawActiveBar, hoveredTimeKey, activeIndex, bars.length, liveTickPrice]);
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

                <button
                    type="button"
                    className={`terminal-overlay-check${indicators.overlays.liq ? ' checked' : ''}`}
                    data-testid="overlay-toggle-liq"
                    aria-pressed={indicators.overlays.liq}
                    onClick={() => onToggleOverlay('liq')}
                >
                    <span
                        className="overlay-checkbox-box"
                        style={indicators.overlays.liq
                            ? { backgroundColor: LIQ_COLOR, borderColor: LIQ_COLOR }
                            : { borderColor: LIQ_COLOR }}
                    >
                        {indicators.overlays.liq && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span className="overlay-check-label" style={{ color: LIQ_COLOR }}>
                        LIQ
                    </span>
                </button>

                <button
                    type="button"
                    className={`terminal-overlay-check${indicators.overlays.srVp ? ' checked' : ''}`}
                    data-testid="overlay-toggle-srVp"
                    aria-pressed={indicators.overlays.srVp}
                    onClick={() => onToggleOverlay('srVp')}
                >
                    <span
                        className="overlay-checkbox-box"
                        style={indicators.overlays.srVp
                            ? { backgroundColor: SR_VP_COLOR, borderColor: SR_VP_COLOR }
                            : { borderColor: SR_VP_COLOR }}
                    >
                        {indicators.overlays.srVp && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span className="overlay-check-label" style={{ color: SR_VP_COLOR }}>
                        SR/VP
                    </span>
                </button>

                <button
                    type="button"
                    className={`terminal-overlay-check${indicators.overlays.smv ? ' checked' : ''}`}
                    data-testid="overlay-toggle-smv"
                    aria-pressed={indicators.overlays.smv}
                    onClick={() => onToggleOverlay('smv')}
                >
                    <span
                        className="overlay-checkbox-box"
                        style={indicators.overlays.smv
                            ? { backgroundColor: SMV_COLOR, borderColor: SMV_COLOR }
                            : { borderColor: SMV_COLOR }}
                    >
                        {indicators.overlays.smv && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span className="overlay-check-label" style={{ color: SMV_COLOR }}>
                        SMV
                    </span>
                    {indicators.overlays.smv
                        && smvData
                        && activeIndex >= 0
                        && smvData.zScores[activeIndex] >= indicators.params.smvZThreshold && (
                            <span className="overlay-check-val">
                                Z+{smvData.zScores[activeIndex].toFixed(1)}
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
                {(() => {
                    const hasStructure = indicators.overlays.liq || indicators.overlays.srVp || indicators.overlays.smv;
                    const hasMcFan = mcProjectedSteps.length >= 2;
                    const chart = chartRef.current;
                    const series = seriesRef.current;
                    if ((!hasStructure && !hasMcFan) || bars.length === 0 || !chart || !series) return null;

                    void overlayTick;
                    const ts = chart.timeScale();
                    const tsW = typeof ts.width === 'function' ? ts.width() : 0;
                    const plotW = Math.round(tsW > 0 ? tsW : (pane0Dims?.width || 320));
                    const pane0H = Math.round(
                        (typeof chart.paneSize === 'function' ? chart.paneSize(0)?.height : 0)
                        || pane0Dims?.height
                        || 280,
                    );
                    if (plotW <= 0 || pane0H <= 0) return null;

                    const upCol = colorScheme === 'tw' ? UP_COLOR_TW : UP_COLOR_INTL;
                    const downCol = colorScheme === 'tw' ? DOWN_COLOR_TW : DOWN_COLOR_INTL;

                    const toY = (price: number): number | null => {
                        try {
                            const c = series.priceToCoordinate(price);
                            return typeof c === 'number' && Number.isFinite(c) ? c : null;
                        } catch {
                            return null;
                        }
                    };
                    const toX = (idx: number): number | null => {
                        try {
                            const c = ts.logicalToCoordinate?.(idx as Logical);
                            return typeof c === 'number' && Number.isFinite(c) ? c : null;
                        } catch {
                            return null;
                        }
                    };

                    let visFrom = Math.max(0, bars.length - getDefaultVisibleCount());
                    let visTo = bars.length - 1;
                    try {
                        const lr = ts.getVisibleLogicalRange?.();
                        if (lr && Number.isFinite(lr.from) && Number.isFinite(lr.to)) {
                            visFrom = Math.max(0, Math.floor(lr.from) - 2);
                            visTo = Math.min(bars.length - 1, Math.ceil(lr.to) + 2);
                        }
                    } catch {
                        // Fall back to default visible slice
                    }

                    const svgNodes: ReactNode[] = [];

                    // 1. Buyers & Sellers Volume Profile + Dynamic Support/Resistance
                    if (indicators.overlays.srVp && vpSrData) {
                        const { profile, levels } = vpSrData;
                        const profMaxW = Math.min(76, Math.max(34, plotW * 0.18));
                        const rightEdge = plotW - 3;

                        if (profile && profile.maxVol > 0) {
                            const { bot, step, rows, tot, buy, maxVol, pocRow, pocPrice } = profile;
                            for (let r = 0; r < rows; r++) {
                                const rv = tot[r];
                                if (rv <= 0) continue;
                                const yTop = toY(bot + (r + 0.92) * step);
                                const yBot = toY(bot + (r + 0.08) * step);
                                if (yTop === null || yBot === null) continue;
                                if (yBot < 0 || yTop > pane0H) continue;

                                const h = Math.max(1.5, Math.abs(yBot - yTop));
                                const y = Math.min(yTop, yBot);
                                const str = rv / maxVol;
                                const totalW = Math.max(2, profMaxW * str);
                                const bShare = Math.max(0, Math.min(1, buy[r] / rv));
                                const buyW = totalW * bShare;
                                const sellW = totalW - buyW;
                                const xStart = rightEdge - totalW;
                                const alpha = (0.24 + 0.30 * str).toFixed(2);

                                if (sellW > 0.5) {
                                    svgNodes.push(
                                        <rect
                                            key={`vp-s-${r}`}
                                            x={xStart}
                                            y={y}
                                            width={sellW}
                                            height={h}
                                            fill={`rgba(74, 88, 182, ${alpha})`}
                                        />,
                                    );
                                }
                                if (buyW > 0.5) {
                                    svgNodes.push(
                                        <rect
                                            key={`vp-b-${r}`}
                                            x={xStart + sellW}
                                            y={y}
                                            width={buyW}
                                            height={h}
                                            fill={`rgba(43, 158, 143, ${alpha})`}
                                        />,
                                    );
                                }
                                if (r === pocRow) {
                                    svgNodes.push(
                                        <rect
                                            key={`vp-poc-box-${r}`}
                                            x={xStart}
                                            y={y}
                                            width={totalW}
                                            height={h}
                                            fill="none"
                                            stroke="#f59e0b"
                                            strokeWidth={1.2}
                                        />,
                                    );
                                }
                            }

                            const pocY = toY(pocPrice);
                            if (pocY !== null && pocY >= 6 && pocY <= pane0H - 6) {
                                const pocLeft = Math.max(6, rightEdge - profMaxW - 52);
                                const pocTxt = `POC ${formatMarkerPrice(pocPrice)}`;
                                const pocBw = pocTxt.length * 5.4 + 10;
                                const bx = Math.max(4, pocLeft - pocBw - 2);
                                svgNodes.push(
                                    <g key="vp-poc" data-testid="structure-vp-poc">
                                        <line
                                            x1={pocLeft}
                                            y1={pocY}
                                            x2={rightEdge}
                                            y2={pocY}
                                            stroke="#f59e0b"
                                            strokeWidth={1.1}
                                            strokeDasharray="3,2"
                                        />
                                        <rect
                                            x={bx}
                                            y={pocY - 7}
                                            width={pocBw}
                                            height={14}
                                            rx={2}
                                            fill={chrome.pillBg}
                                            stroke="#f59e0b"
                                            strokeWidth={0.8}
                                        />
                                        <text
                                            x={bx + pocBw / 2}
                                            y={pocY + 3}
                                            textAnchor="middle"
                                            fill="#f59e0b"
                                            fontSize={8.5}
                                            fontWeight={700}
                                        >
                                            {pocTxt}
                                        </text>
                                    </g>,
                                );
                            }
                        }

                        levels.forEach((lv, idx) => {
                            const y = toY(lv.p);
                            if (y === null || y < 2 || y > pane0H - 2) return;
                            const rawX = toX(lv.bornIndex);
                            const x1 = rawX === null ? 0 : Math.max(0, Math.min(plotW - 14, rawX));
                            const x2 = plotW - 2;
                            const col = lv.supp ? upCol : downCol;
                            const sw = lv.sc >= 70 ? 1.6 : lv.sc >= 50 ? 1.2 : 1.0;
                            const op = lv.sc >= 70 ? 0.85 : lv.sc >= 50 ? 0.65 : 0.45;
                            const scTxt = `${lv.supp ? 'S' : 'R'}${Math.round(lv.sc)}`;
                            const pillW = 24;
                            const pillX = Math.max(4, plotW - pillW - 4);
                            const pillY = Math.max(2, Math.min(pane0H - 14, y - 6));

                            svgNodes.push(
                                <g key={`sr-${idx}`} data-testid="structure-sr-level">
                                    <line
                                        x1={x1}
                                        y1={y}
                                        x2={x2}
                                        y2={y}
                                        stroke={col}
                                        strokeWidth={sw}
                                        strokeOpacity={op}
                                    />
                                    {rawX !== null && rawX >= 0 && rawX <= plotW && (
                                        <circle cx={rawX} cy={y} r={2.6} fill={col} fillOpacity={0.85} />
                                    )}
                                    <rect
                                        x={pillX}
                                        y={pillY}
                                        width={pillW}
                                        height={12}
                                        rx={2}
                                        fill={chrome.pillBg}
                                        stroke={col}
                                        strokeWidth={0.75}
                                    />
                                    <text
                                        x={pillX + pillW / 2}
                                        y={pillY + 8.8}
                                        textAnchor="middle"
                                        fill={col}
                                        fontSize={8}
                                        fontWeight={700}
                                    >
                                        {scTxt}
                                    </text>
                                </g>,
                            );
                        });
                    }

                    // 2. Smart Money Volume (SMV) Levels, Z-Score Bubbles & Summary Badge
                    if (indicators.overlays.smv && smvData) {
                        const { bubbles, levels, summary } = smvData;

                        levels.forEach((lv, idx) => {
                            const y = toY(lv.price);
                            if (y === null || y < 2 || y > pane0H - 2) return;
                            const rawX = toX(lv.createdIndex);
                            const x1 = rawX === null ? 0 : Math.max(0, Math.min(plotW - 10, rawX));
                            const col = lv.cls === 'smart'
                                ? (lv.isBull ? SMV_COLOR : '#ff453a')
                                : (lv.isBull ? '#9ca3af' : '#6b7280');
                            const op = lv.cls === 'smart' ? 0.78 : 0.42;

                            svgNodes.push(
                                <line
                                    key={`smv-lvl-${idx}`}
                                    data-testid="structure-smv-level"
                                    x1={x1}
                                    y1={y}
                                    x2={plotW - 2}
                                    y2={y}
                                    stroke={col}
                                    strokeWidth={lv.cls === 'smart' ? 1.3 : 1}
                                    strokeDasharray="4,2"
                                    strokeOpacity={op}
                                />,
                            );
                        });

                        bubbles.forEach((b, idx) => {
                            if (b.index < visFrom || b.index > visTo) return;
                            const x = toX(b.index);
                            const y = toY(b.price);
                            if (x === null || y === null || y < 2 || y > pane0H - 2) return;
                            const col = b.cls === 'smart'
                                ? (b.isBull ? SMV_COLOR : '#ff453a')
                                : (b.isBull ? '#9ca3af' : '#6b7280');
                            const r = Math.max(3.5, Math.min(11, 2 + b.z * 1.4));
                            const op = Math.min(0.82, 0.25 + b.z * 0.1);

                            svgNodes.push(
                                <circle
                                    key={`smv-bub-${idx}`}
                                    data-testid="structure-smv-bubble"
                                    cx={x}
                                    cy={y}
                                    r={r}
                                    fill={col}
                                    fillOpacity={op}
                                    stroke={col}
                                    strokeWidth={1}
                                />,
                            );
                        });

                        const fmtVol = (v: number) => formatReadoutVolume(v / volumeDivisor, isTwStock, locale);
                        const line1 = `${t.terminalSmvSmartLabel} ${t.terminalSmvProfitShort}:${fmtVol(summary.smartProfit)} ${t.terminalSmvLossShort}:${fmtVol(summary.smartLoss)}`;
                        const line2 = `${t.terminalSmvRetailLabel} ${t.terminalSmvProfitShort}:${fmtVol(summary.retailProfit)} ${t.terminalSmvLossShort}:${fmtVol(summary.retailLoss)}`;
                        const boxW = Math.min(plotW - 12, Math.max(138, Math.max(line1.length, line2.length) * 6.1 + 14));

                        svgNodes.push(
                            <g key="smv-summary" data-testid="structure-smv-summary">
                                <rect
                                    x={6}
                                    y={6}
                                    width={boxW}
                                    height={32}
                                    rx={4}
                                    fill={chrome.pillBg}
                                    stroke={chrome.pillBorder}
                                    strokeWidth={0.8}
                                />
                                <text x={12} y={18} fill={SMV_COLOR} fontSize={8.5} fontWeight={700}>
                                    {line1}
                                </text>
                                <text x={12} y={31} fill={chrome.subText} fontSize={8.5} fontWeight={600}>
                                    {line2}
                                </text>
                            </g>,
                        );
                    }

                    // 3. Liquidity Hunter (LIQ) Pools & Sweep BUY/SELL Signals
                    if (indicators.overlays.liq && liqData) {
                        const pools: Array<{ key: string; price: number | null; idx: number | null; label: string; col: string }> = [
                            { key: 'high', price: liqData.latestPoolHigh, idx: liqData.poolHighIndex, label: t.terminalLiqHigh, col: downCol },
                            { key: 'low', price: liqData.latestPoolLow, idx: liqData.poolLowIndex, label: t.terminalLiqLow, col: upCol },
                        ];

                        pools.forEach((pool) => {
                            if (pool.price === null || pool.idx === null) return;
                            const y = toY(pool.price);
                            if (y === null || y < 6 || y > pane0H - 6) return;
                            const rawX = toX(pool.idx);
                            const x1 = rawX === null ? 0 : Math.max(0, Math.min(plotW - 40, rawX));
                            svgNodes.push(
                                <g key={`liq-pool-${pool.key}`} data-testid="structure-liq-pool">
                                    <line
                                        x1={x1}
                                        y1={y}
                                        x2={plotW - 2}
                                        y2={y}
                                        stroke={pool.col}
                                        strokeWidth={1}
                                        strokeDasharray="2,3"
                                        strokeOpacity={0.75}
                                    />
                                    <text
                                        x={Math.min(plotW - 36, x1 + 4)}
                                        y={Math.max(10, y - 3)}
                                        fill={pool.col}
                                        fontSize={8}
                                        fontWeight={700}
                                    >
                                        {pool.label}
                                    </text>
                                </g>,
                            );
                        });

                        liqData.signals.forEach((sig, idx) => {
                            if (sig.index < visFrom || sig.index > visTo) return;
                            const x = toX(sig.index);
                            const yRaw = toY(sig.price);
                            if (x === null || yRaw === null || x < 6 || x > plotW - 6) return;

                            const isBuy = sig.type === 'buy';
                            const pillW = 28;
                            const pillH = 13;
                            const yOff = isBuy ? yRaw + 12 : yRaw - 12 - pillH;
                            if (yOff < 2 || yOff + pillH > pane0H - 2) return;

                            const px = Math.max(2, Math.min(plotW - pillW - 2, x - pillW / 2));
                            const col = isBuy ? upCol : downCol;
                            const txt = isBuy ? 'BUY' : 'SELL';
                            const triPts = isBuy
                                ? `${x},${yRaw + 4} ${x - 3.5},${yOff + 1} ${x + 3.5},${yOff + 1}`
                                : `${x},${yRaw - 4} ${x - 3.5},${yOff + pillH - 1} ${x + 3.5},${yOff + pillH - 1}`;

                            svgNodes.push(
                                <g key={`liq-sig-${idx}`} data-testid="structure-liq-signal">
                                    <polygon points={triPts} fill={col} />
                                    <rect x={px} y={yOff} width={pillW} height={pillH} rx={2} fill={col} />
                                    <text
                                        x={px + pillW / 2}
                                        y={yOff + 9.5}
                                        textAnchor="middle"
                                        fill="#ffffff"
                                        fontSize={8}
                                        fontWeight={700}
                                    >
                                        {txt}
                                    </text>
                                </g>,
                            );
                        });
                    }

                    // 4. Monte Carlo GBM Forecast Fan (P10–P90 outer band, P25–P75 core band, P50 median)
                    if (hasMcFan) {
                        const baseIdx = bars.length - 1;
                        const upperOuter: string[] = [];
                        const lowerOuter: string[] = [];
                        const upperCore: string[] = [];
                        const lowerCore: string[] = [];
                        const medianPts: string[] = [];
                        let lastTip: { x: number; y90: number; y50: number; y10: number } | null = null;

                        for (let k = 0; k < mcProjectedSteps.length; k++) {
                            const x = toX(baseIdx + k);
                            const st = mcProjectedSteps[k];
                            const y90 = toY(st.p90);
                            const y75 = toY(st.p75);
                            const y50 = toY(st.p50);
                            const y25 = toY(st.p25);
                            const y10 = toY(st.p10);
                            if (x === null || y90 === null || y75 === null || y50 === null || y25 === null || y10 === null) {
                                continue;
                            }
                            upperOuter.push(`${x.toFixed(1)},${y90.toFixed(1)}`);
                            lowerOuter.unshift(`${x.toFixed(1)},${y10.toFixed(1)}`);
                            upperCore.push(`${x.toFixed(1)},${y75.toFixed(1)}`);
                            lowerCore.unshift(`${x.toFixed(1)},${y25.toFixed(1)}`);
                            medianPts.push(`${x.toFixed(1)},${y50.toFixed(1)}`);
                            lastTip = { x, y90, y50, y10 };
                        }

                        if (upperOuter.length >= 2) {
                            const isLight = appTheme === 'light';
                            const outerFill = isLight ? 'rgba(37, 99, 235, 0.11)' : 'rgba(56, 189, 248, 0.13)';
                            const coreFill = isLight ? 'rgba(37, 99, 235, 0.22)' : 'rgba(56, 189, 248, 0.24)';
                            const medStroke = isLight ? '#1d4ed8' : '#38bdf8';

                            svgNodes.push(
                                <g key="mc-fan-group">
                                    <polygon
                                        data-testid="mc-fan-outer"
                                        points={`${upperOuter.join(' ')} ${lowerOuter.join(' ')}`}
                                        fill={outerFill}
                                    />
                                    <polygon
                                        data-testid="mc-fan-core"
                                        points={`${upperCore.join(' ')} ${lowerCore.join(' ')}`}
                                        fill={coreFill}
                                    />
                                    <polyline
                                        data-testid="mc-fan-median"
                                        points={medianPts.join(' ')}
                                        fill="none"
                                        stroke={medStroke}
                                        strokeWidth={1.8}
                                    />
                                    {lastTip && (
                                        <>
                                            <text
                                                x={Math.min(plotW - 22, lastTip.x + 3)}
                                                y={Math.max(10, Math.min(pane0H - 4, lastTip.y90 + 3))}
                                                fill={medStroke}
                                                fontSize={8.5}
                                                fontWeight={700}
                                            >
                                                P90
                                            </text>
                                            <text
                                                x={Math.min(plotW - 22, lastTip.x + 3)}
                                                y={Math.max(10, Math.min(pane0H - 4, lastTip.y50 + 3))}
                                                fill={medStroke}
                                                fontSize={8.5}
                                                fontWeight={800}
                                            >
                                                P50
                                            </text>
                                            <text
                                                x={Math.min(plotW - 22, lastTip.x + 3)}
                                                y={Math.max(10, Math.min(pane0H - 4, lastTip.y10 + 3))}
                                                fill={medStroke}
                                                fontSize={8.5}
                                                fontWeight={700}
                                            >
                                                P10
                                            </text>
                                        </>
                                    )}
                                </g>,
                            );
                        }
                    }

                    return (
                        <svg
                            className="terminal-structure-svg"
                            data-testid="terminal-structure-svg"
                            width={plotW}
                            height={pane0H}
                            viewBox={`0 0 ${plotW} ${pane0H}`}
                            aria-hidden="true"
                        >
                            {svgNodes}
                        </svg>
                    );
                })()}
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
