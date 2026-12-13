import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import {
    CandlestickSeries,
    ColorType,
    CrosshairMode,
    LineStyle,
    PriceScaleMode,
    createChart,
    type IChartApi,
    type IPriceLine,
    type ISeriesApi,
    type Time,
} from 'lightweight-charts';
import type { MarketColorScheme } from './AnnualHeatmap';
import {
    getVisibleBarCount,
    type PriceScaleType,
    type TerminalCandle,
    type TerminalRange,
    type TerminalTimeframe,
} from '../services/terminalData';
import { translations, type Language } from '../translations';

export interface TerminalChartProps {
    symbol: string;
    bars: TerminalCandle[];
    range: TerminalRange;
    timeframe: TerminalTimeframe;
    scaleMode: PriceScaleType;
    colorScheme: MarketColorScheme;
    avgCost?: number | null;
    showCostLine: boolean;
    hideValues: boolean;
    language: Language;
}

const UP_COLOR_TW = '#ef4444';
const DOWN_COLOR_TW = '#10b981';
const UP_COLOR_INTL = '#10b981';
const DOWN_COLOR_INTL = '#ef4444';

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

function getChartHeight(): number {
    if (typeof window === 'undefined') return 340;
    if (window.innerWidth <= 480) return 290;
    if (window.innerWidth >= 640) return 400;
    return 340;
}

function dateFromChartTime(time: Time | undefined): string | null {
    if (typeof time === 'string') return time;
    if (typeof time === 'number') return new Date(time * 1000).toISOString().slice(0, 10);
    if (time && typeof time === 'object') {
        const month = String(time.month).padStart(2, '0');
        const day = String(time.day).padStart(2, '0');
        return `${time.year}-${month}-${day}`;
    }
    return null;
}

function formatOhlcPrice(price: number): string {
    if (!Number.isFinite(price)) return '—';
    const abs = Math.abs(price);
    const digits = abs >= 1000 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
    return price.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatCompactVolume(volume: number, locale: string): string {
    if (!Number.isFinite(volume) || volume <= 0) return '—';
    return new Intl.NumberFormat(locale, {
        notation: 'compact',
        maximumFractionDigits: 1,
    }).format(volume);
}

export const TerminalChart: FC<TerminalChartProps> = ({
    symbol,
    bars,
    range,
    timeframe,
    scaleMode,
    colorScheme,
    avgCost = null,
    showCostLine,
    hideValues,
    language,
}) => {
    const t = translations[language];
    const locale = language === 'zh' ? 'zh-TW' : 'en-US';
    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
    const costLineRef = useRef<IPriceLine | null>(null);
    const barsRef = useRef<TerminalCandle[]>(bars);
    const [hoveredTime, setHoveredTime] = useState<string | null>(null);

    barsRef.current = bars;

    const barIndexByTime = useMemo(() => {
        const map = new Map<string, number>();
        bars.forEach((bar, idx) => map.set(bar.time, idx));
        return map;
    }, [bars]);

    const barIndexRef = useRef(barIndexByTime);
    barIndexRef.current = barIndexByTime;

    useEffect(() => {
        setHoveredTime(null);
    }, [symbol, bars]);

    // Initialize chart once per locale / container mount
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const chart = createChart(container, {
            layout: {
                background: { type: ColorType.Solid, color: 'transparent' },
                textColor: 'rgba(255, 255, 255, 0.72)',
                fontSize: 11,
            },
            localization: { locale },
            grid: {
                vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
                horzLines: { color: 'rgba(255, 255, 255, 0.08)' },
            },
            width: Math.max(container.clientWidth, 1),
            height: getChartHeight(),
            timeScale: {
                borderVisible: false,
                timeVisible: false,
                secondsVisible: false,
                rightOffset: 4,
            },
            rightPriceScale: {
                borderVisible: false,
                autoScale: true,
                mode: toLightWeightScaleMode(scaleMode),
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

        const handleCrosshairMove = (param: { time?: Time }) => {
            const date = dateFromChartTime(param.time);
            if (date && barIndexRef.current.has(date)) {
                setHoveredTime(date);
            } else {
                setHoveredTime(null);
            }
        };
        chart.subscribeCrosshairMove(handleCrosshairMove);

        const updateSize = () => {
            if (chartRef.current !== chart || !containerRef.current) return;
            chart.applyOptions({
                width: Math.max(containerRef.current.clientWidth, 1),
                height: getChartHeight(),
            });
        };

        let resizeObserver: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(updateSize);
            resizeObserver.observe(container);
        }
        window.addEventListener('resize', updateSize);

        return () => {
            window.removeEventListener('resize', updateSize);
            resizeObserver?.disconnect();
            chart.unsubscribeCrosshairMove(handleCrosshairMove);
            costLineRef.current = null;
            chart.remove();
            if (chartRef.current === chart) chartRef.current = null;
            if (seriesRef.current === series) seriesRef.current = null;
        };
    }, [locale]);

    // Apply candlestick color scheme changes
    useEffect(() => {
        const series = seriesRef.current;
        if (!series) return;
        series.applyOptions(getCandlePalette(colorScheme));
    }, [colorScheme, locale]);

    // Apply price scale mode (normal / % / log)
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) return;
        chart.applyOptions({
            rightPriceScale: {
                borderVisible: false,
                autoScale: true,
                mode: toLightWeightScaleMode(scaleMode),
            },
        });
    }, [scaleMode, locale]);

    // Update OHLCV series data & visible time window
    useEffect(() => {
        const chart = chartRef.current;
        const series = seriesRef.current;
        if (!chart || !series) return;

        series.setData(
            bars.map((bar) => ({
                time: bar.time as Time,
                open: bar.open,
                high: bar.high,
                low: bar.low,
                close: bar.close,
            })),
        );

        const visibleCount = getVisibleBarCount(timeframe, range);
        if (visibleCount !== null && bars.length > visibleCount) {
            chart.timeScale().setVisibleLogicalRange({
                from: bars.length - visibleCount,
                to: bars.length + 2,
            });
        } else {
            chart.timeScale().fitContent();
        }
    }, [bars, timeframe, range, locale]);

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
    }, [bars, showCostLine, hideValues, avgCost, t.terminalCostLine, locale]);

    const activeIndex = hoveredTime !== null
        ? (barIndexByTime.get(hoveredTime) ?? bars.length - 1)
        : bars.length - 1;
    const activeBar = activeIndex >= 0 ? bars[activeIndex] : null;
    const prevBar = activeIndex > 0 ? bars[activeIndex - 1] : null;
    const barChangePct = activeBar
        ? prevBar && prevBar.close > 0
            ? ((activeBar.close - prevBar.close) / prevBar.close) * 100
            : activeBar.open > 0
                ? ((activeBar.close - activeBar.open) / activeBar.open) * 100
                : null
        : null;
    const barDir = barChangePct === null || barChangePct === 0
        ? 'neutral'
        : barChangePct > 0
            ? 'up'
            : 'down';

    return (
        <div className={`terminal-chart-wrap color-scheme-${colorScheme}`}>
            {activeBar && (
                <div className="terminal-ohlcv-bar" data-testid="terminal-ohlcv-bar">
                    <span className="terminal-ohlcv-date">{activeBar.time}</span>
                    <span className="terminal-ohlcv-item">
                        <em>O</em> {formatOhlcPrice(activeBar.open)}
                    </span>
                    <span className="terminal-ohlcv-item">
                        <em>H</em> {formatOhlcPrice(activeBar.high)}
                    </span>
                    <span className="terminal-ohlcv-item">
                        <em>L</em> {formatOhlcPrice(activeBar.low)}
                    </span>
                    <span className="terminal-ohlcv-item">
                        <em>C</em> {formatOhlcPrice(activeBar.close)}
                    </span>
                    {barChangePct !== null && (
                        <span className={`terminal-ohlcv-chg ${barDir}`}>
                            {barChangePct > 0 ? '+' : ''}
                            {barChangePct.toFixed(2)}%
                        </span>
                    )}
                    <span className="terminal-ohlcv-item">
                        <em>{t.terminalVolume}</em> {formatCompactVolume(activeBar.volume, locale)}
                    </span>
                </div>
            )}
            <div
                ref={containerRef}
                className="terminal-chart-canvas"
                data-testid="terminal-chart-canvas"
                aria-label={`${symbol} candlestick chart`}
            />
        </div>
    );
};
