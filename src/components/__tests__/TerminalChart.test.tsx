import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TerminalChart } from '../TerminalChart';
import type { TerminalCandle, TerminalDividendEvent } from '../../services/terminalData';
import { DEFAULT_INDICATOR_SETTINGS, type TerminalIndicatorSettings } from '../../utils/terminalIndicators';

const chartMocks = vi.hoisted(() => {
    const priceLines: Array<Record<string, unknown>> = [];
    const createdSeries: Array<Record<string, unknown>> = [];
    let candlestickSeries: Record<string, unknown> | null = null;
    const markersPlugin = {
        setMarkers: vi.fn(),
        markers: vi.fn(() => []),
    };
    const pane0 = { setStretchFactor: vi.fn() };
    const pane1 = { setStretchFactor: vi.fn() };
    const priceScaleObj = { applyOptions: vi.fn() };
    const timeScale = {
        fitContent: vi.fn(),
        setVisibleLogicalRange: vi.fn(),
        getVisibleLogicalRange: vi.fn(() => ({ from: 0, to: 39 })),
        logicalToCoordinate: vi.fn((idx: number) => 10 + idx * 3.5),
        width: vi.fn(() => 340),
        subscribeVisibleLogicalRangeChange: vi.fn(),
        unsubscribeVisibleLogicalRangeChange: vi.fn(),
    };
    let crosshairHandler: ((event: { time?: string | number }) => void) | null = null;
    const chart = {
        addPane: vi.fn(() => pane1),
        panes: vi.fn(() => [pane0, pane1]),
        paneSize: vi.fn(() => ({ width: 370, height: 300 })),
        priceScale: vi.fn(() => priceScaleObj),
        addSeries: vi.fn((type: string, opts: Record<string, unknown>, paneIndex?: number) => {
            const s = {
                type,
                opts,
                paneIndex: paneIndex ?? 0,
                setData: vi.fn(),
                update: vi.fn(),
                applyOptions: vi.fn(),
                priceToCoordinate: vi.fn((p: number) => 260 - (p - 90) * 3),
                createPriceLine: vi.fn((lineOpts: Record<string, unknown>) => {
                    const line = { ...lineOpts };
                    priceLines.push(line);
                    return line;
                }),
                removePriceLine: vi.fn(),
            };
            createdSeries.push(s);
            if (type === 'CandlestickSeries') candlestickSeries = s;
            return s;
        }),
        removeSeries: vi.fn(),
        applyOptions: vi.fn(),
        remove: vi.fn(),
        subscribeCrosshairMove: vi.fn((handler: (event: { time?: string | number }) => void) => {
            crosshairHandler = handler;
        }),
        unsubscribeCrosshairMove: vi.fn(),
        timeScale: vi.fn(() => timeScale),
        triggerCrosshair: (time?: string | number) => crosshairHandler?.({ time }),
    };

    return {
        chart,
        createChart: vi.fn(() => chart),
        createSeriesMarkers: vi.fn(() => markersPlugin),
        createdSeries,
        getCandlestickSeries: () => candlestickSeries,
        markersPlugin,
        pane0,
        pane1,
        priceLines,
        timeScale,
    };
});

vi.mock('lightweight-charts', () => ({
    CandlestickSeries: 'CandlestickSeries',
    LineSeries: 'LineSeries',
    HistogramSeries: 'HistogramSeries',
    ColorType: { Solid: 'solid' },
    CrosshairMode: { Normal: 0 },
    LineStyle: { Solid: 0, Dotted: 1, Dashed: 2 },
    PriceScaleMode: { Normal: 0, Logarithmic: 1, Percentage: 2 },
    createChart: chartMocks.createChart,
    createSeriesMarkers: chartMocks.createSeriesMarkers,
}));

const SAMPLE_BARS: TerminalCandle[] = Array.from({ length: 40 }, (_, i) => {
    const dateStr = `2026-10-${String((i % 28) + 1).padStart(2, '0')}`;
    const fullTime = i >= 28 ? `2026-11-${String(i - 27).padStart(2, '0')}` : dateStr;
    const base = 100 + Math.sin(i * 0.3) * 10 + i * 0.4;
    return {
        time: fullTime,
        chartTime: fullTime,
        timestamp: 1790812800 + i * 86400,
        open: Number(base.toFixed(2)),
        high: Number((base + 4).toFixed(2)),
        low: Number((base - 3).toFixed(2)),
        close: Number((base + 1.5).toFixed(2)),
        volume: 32_713_000,
    };
});

const SAMPLE_EVENTS: TerminalDividendEvent[] = [
    { time: SAMPLE_BARS[15].time, timestamp: SAMPLE_BARS[15].timestamp, amount: 4.5 },
];

describe('TerminalChart', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        chartMocks.priceLines.length = 0;
        chartMocks.createdSeries.length = 0;
    });

    it('creates dual panes, TW/Intl palettes, scale mode, TW lot readout, and High/Low/Dividend markers', async () => {
        const indicators: TerminalIndicatorSettings = {
            ...DEFAULT_INDICATOR_SETTINGS,
            overlays: { ...DEFAULT_INDICATOR_SETTINGS.overlays },
        };

        const { rerender } = render(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                events={SAMPLE_EVENTS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={true}
                showCostLine={false}
                hideValues={false}
                indicators={indicators}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="zh"
            />,
        );

        await waitFor(() => expect(chartMocks.getCandlestickSeries()?.setData).toHaveBeenCalled());
        expect(chartMocks.chart.addPane).toHaveBeenCalledWith(true);
        expect(chartMocks.pane0.setStretchFactor).toHaveBeenCalledWith(0.68);
        expect(chartMocks.pane1.setStretchFactor).toHaveBeenCalledWith(0.32);

        // TW stock shares 32,713,000 divided by 1000 -> 32,713 lots in readout
        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent('32,713');
        expect(screen.getByTestId('terminal-sub-readout')).toHaveTextContent('MV5');

        // High/Low + Dividend 'D' markers passed strictly ordered
        expect(chartMocks.markersPlugin.setMarkers).toHaveBeenCalled();
        const markerCalls = chartMocks.markersPlugin.setMarkers.mock.calls;
        const latestMarkers = markerCalls[markerCalls.length - 1]?.[0] as Array<{ text?: string }>;
        expect(latestMarkers.some((m) => m.text === 'D')).toBe(true);
        expect(latestMarkers.length).toBe(3);

        rerender(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                events={SAMPLE_EVENTS}
                timeframe="1d"
                scaleMode="log"
                colorScheme="intl"
                isHolding={true}
                showCostLine={false}
                hideValues={false}
                indicators={indicators}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="zh"
            />,
        );

        expect(chartMocks.getCandlestickSeries()?.applyOptions).toHaveBeenCalledWith(
            expect.objectContaining({
                upColor: '#10b981',
                downColor: '#ef4444',
            }),
        );
        expect(chartMocks.chart.applyOptions).toHaveBeenCalledWith(
            expect.objectContaining({
                rightPriceScale: expect.objectContaining({ mode: 1 }),
            }),
        );
    });

    it('switches sub-panes cleanly via removeSeries and toggles overlays with callback', () => {
        const onToggleOverlay = vi.fn();
        const { rerender } = render(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                onToggleOverlay={onToggleOverlay}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        fireEvent.click(screen.getByTestId('overlay-toggle-ma5'));
        expect(onToggleOverlay).toHaveBeenCalledWith('ma5');

        const initialSeriesCount = chartMocks.createdSeries.length;

        rerender(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={{
                    ...DEFAULT_INDICATOR_SETTINGS,
                    activeSubPane: 'macd',
                    overlays: {
                        ...DEFAULT_INDICATOR_SETTINGS.overlays,
                        ma5: false,
                        bb: true,
                    },
                }}
                onToggleOverlay={onToggleOverlay}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        // Previous sub-pane series (Histogram + MVFast + MVSlow) + disabled MA5 were cleanly removed
        expect(chartMocks.chart.removeSeries).toHaveBeenCalled();
        expect(chartMocks.createdSeries.length).toBeGreaterThan(initialSeriesCount);
        expect(screen.getByTestId('terminal-sub-readout')).toHaveTextContent('DIF');
    });

    it('creates holding average cost line only when showCostLine is true and hideValues is false', () => {
        const { rerender } = render(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={true}
                avgCost={102.5}
                showCostLine={true}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        expect(chartMocks.getCandlestickSeries()?.createPriceLine).toHaveBeenCalledWith(
            expect.objectContaining({
                price: 102.5,
                lineStyle: 2,
                title: 'Avg Cost',
            }),
        );

        rerender(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={true}
                avgCost={102.5}
                showCostLine={true}
                hideValues={true}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        expect(chartMocks.getCandlestickSeries()?.removePriceLine).toHaveBeenCalledTimes(1);
    });

    it('updates OHLCV readout on crosshair move and cleans up under StrictMode & intraday switches', () => {
        const firstTime = SAMPLE_BARS[0].time;
        const lastTime = SAMPLE_BARS[SAMPLE_BARS.length - 1].time;

        const { unmount } = render(
            <StrictMode>
                <TerminalChart
                    symbol="AAPL"
                    bars={SAMPLE_BARS}
                    timeframe="1d"
                    scaleMode="normal"
                    colorScheme="tw"
                    isHolding={false}
                    showCostLine={false}
                    hideValues={false}
                    indicators={DEFAULT_INDICATOR_SETTINGS}
                    onToggleOverlay={vi.fn()}
                    onToggleCostLine={vi.fn()}
                    language="en"
                />
            </StrictMode>,
        );

        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent(lastTime);

        act(() => {
            chartMocks.chart.triggerCrosshair(firstTime);
        });
        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent(firstTime);

        act(() => {
            chartMocks.chart.triggerCrosshair(undefined);
        });
        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent(lastTime);

        unmount();
        expect(chartMocks.chart.remove).toHaveBeenCalled();
    });

    it('renders LIQ, SR/VP, and SMV structure overlays declaratively in SVG and leaves zero residual SVG when off', async () => {
        const structureBars: TerminalCandle[] = Array.from({ length: 88 }, (_, i) => {
            const dt = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
            const ts = Math.floor(Date.UTC(2026, 0, 1 + i) / 1000);
            let o = 104;
            let h = 108;
            let l = 100;
            let c = 105;
            let v = 10_000_000 + (i % 5) * 400_000;

            if (i === 10) {
                o = 110; h = 125; l = 108; c = 112; v = 14_000_000;
            } else if (i === 19) {
                o = 112; h = 128; l = 110; c = 114; v = 15_000_000;
            } else if (i === 25) {
                o = 100; h = 103; l = 85; c = 99; v = 14_500_000;
            } else if (i === 32) {
                o = 99; h = 103; l = 82; c = 96; v = 16_000_000;
            } else if (i < 72) {
                const phase = i % 16;
                if (phase === 4) {
                    o = 112; h = 118; l = 110; c = 113; v = 26_000_000;
                } else if (phase === 12) {
                    o = 94; h = 96; l = 89; c = 93; v = 25_000_000;
                } else {
                    const wave = Math.sin((i / 16) * Math.PI * 2) * 7;
                    o = 103 + wave;
                    c = 104 + wave;
                    h = Math.max(o, c) + 2;
                    l = Math.min(o, c) - 2;
                    v = 11_000_000 + (i % 4) * 800_000;
                }
            } else if (i === 72) {
                // Big volume Z-score spike
                o = 108; h = 116; l = 108; c = 115; v = 350_000_000;
            } else if (i > 72) {
                // Stay above bar 72 so support S/R and bullish SMV level stay intact/unmitigated
                o = 119 + (i % 3); h = 123 + (i % 3); l = 118 + (i % 3); c = 121 + (i % 3); v = 11_000_000;
            }

            return { time: dt, chartTime: dt, timestamp: ts, open: o, high: h, low: l, close: c, volume: v };
        });

        const onToggleOverlay = vi.fn();
        const baseIndicators: TerminalIndicatorSettings = {
            ...DEFAULT_INDICATOR_SETTINGS,
            overlays: {
                ...DEFAULT_INDICATOR_SETTINGS.overlays,
                liq: false,
                srVp: false,
                smv: false,
            },
        };

        const { rerender } = render(
            <TerminalChart
                symbol="2330.TW"
                bars={structureBars}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={baseIndicators}
                onToggleOverlay={onToggleOverlay}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        expect(screen.queryByTestId('terminal-structure-svg')).toBeNull();

        fireEvent.click(screen.getByTestId('overlay-toggle-liq'));
        fireEvent.click(screen.getByTestId('overlay-toggle-srVp'));
        fireEvent.click(screen.getByTestId('overlay-toggle-smv'));
        expect(onToggleOverlay).toHaveBeenNthCalledWith(1, 'liq');
        expect(onToggleOverlay).toHaveBeenNthCalledWith(2, 'srVp');
        expect(onToggleOverlay).toHaveBeenNthCalledWith(3, 'smv');

        rerender(
            <TerminalChart
                symbol="2330.TW"
                bars={structureBars}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={{
                    ...baseIndicators,
                    overlays: {
                        ...baseIndicators.overlays,
                        liq: true,
                        srVp: true,
                        smv: true,
                    },
                }}
                onToggleOverlay={onToggleOverlay}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('terminal-structure-svg')).toBeInTheDocument();
            expect(screen.getByTestId('structure-vp-poc')).toBeInTheDocument();
            expect(screen.getAllByTestId('structure-sr-level').length).toBeGreaterThan(0);
            expect(screen.getAllByTestId('structure-liq-pool').length).toBeGreaterThan(0);
            expect(screen.getAllByTestId('structure-liq-signal').length).toBeGreaterThan(0);
            expect(screen.getAllByTestId('structure-smv-level').length).toBeGreaterThan(0);
            expect(screen.getAllByTestId('structure-smv-bubble').length).toBeGreaterThan(0);
            expect(screen.getByTestId('structure-smv-summary')).toBeInTheDocument();
        });

        rerender(
            <TerminalChart
                symbol="2330.TW"
                bars={structureBars}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={baseIndicators}
                onToggleOverlay={onToggleOverlay}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        await waitFor(() => {
            expect(screen.queryByTestId('terminal-structure-svg')).toBeNull();
        });
    });

    it('preserves zoom/pan on silent live bar updates for the same symbol/timeframe and resets on switch', () => {
        const { rerender } = render(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        expect(chartMocks.timeScale.fitContent).toHaveBeenCalledTimes(1);

        // Silent tick: last bar updates without switching symbol or timeframe
        const patchedBars = [
            ...SAMPLE_BARS.slice(0, -1),
            { ...SAMPLE_BARS[SAMPLE_BARS.length - 1], close: 130, high: 130 },
        ];
        rerender(
            <TerminalChart
                symbol="2330.TW"
                bars={patchedBars}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        expect(chartMocks.timeScale.fitContent).toHaveBeenCalledTimes(1);
        expect(chartMocks.getCandlestickSeries()?.setData).toHaveBeenCalledTimes(2);

        // Switching symbol resets zoom cleanly
        rerender(
            <TerminalChart
                symbol="NVDA"
                bars={patchedBars}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        expect(chartMocks.timeScale.fitContent).toHaveBeenCalledTimes(2);
    });

    it('updates last candlestick incrementally via series.update and OHLCV readout without rebuilding bars', () => {
        const { rerender } = render(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        const candleSeries = chartMocks.getCandlestickSeries() as {
            setData: ReturnType<typeof vi.fn>;
            update: ReturnType<typeof vi.fn>;
        };
        expect(candleSeries.setData).toHaveBeenCalledTimes(1);
        const removeCountBefore = chartMocks.chart.removeSeries.mock.calls.length;

        const lastBar = SAMPLE_BARS[SAMPLE_BARS.length - 1];
        const nextPrice = lastBar.high + 5;

        // Incremental tick updates series.update & OHLCV readout without calling setData again
        rerender(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                liveTickPrice={nextPrice}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );

        expect(candleSeries.setData).toHaveBeenCalledTimes(1);
        expect(chartMocks.chart.removeSeries).toHaveBeenCalledTimes(removeCountBefore);
        expect(candleSeries.update).toHaveBeenCalledWith({
            time: lastBar.chartTime,
            open: lastBar.open,
            high: nextPrice,
            low: lastBar.low,
            close: nextPrice,
        });
        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent(nextPrice.toFixed(2));

        // While hovering an earlier bar, live ticks do not dismiss hover or overwrite hovered bar readout
        const hoveredBar = SAMPLE_BARS[10];
        act(() => {
            chartMocks.chart.triggerCrosshair(hoveredBar.chartTime);
        });
        rerender(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                liveTickPrice={nextPrice + 2}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="en"
            />,
        );
        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent(hoveredBar.close.toFixed(2));
    });

    it('creates 9 Fibonacci horizontal price lines and removes them cleanly when cleared', () => {
        const fibLines = [
            { ratio: 0, label: '0.0', price: 90, color: '#94a3b8' },
            { ratio: 0.236, label: '0.236', price: 101.8, color: '#60a5fa' },
            { ratio: 0.382, label: '0.382', price: 109.1, color: '#22d3ee' },
            { ratio: 0.5, label: '0.5', price: 115, color: '#f59e0b' },
            { ratio: 0.618, label: '0.618', price: 120.9, color: '#eab308' },
            { ratio: 0.786, label: '0.786', price: 129.3, color: '#fb923c' },
            { ratio: 1, label: '1.0', price: 140, color: '#22c55e' },
            { ratio: 1.618, label: '1.618', price: 170.9, color: '#a78bfa' },
            { ratio: 2.618, label: '2.618', price: 220.9, color: '#f472b6' },
        ];

        const { rerender } = render(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                fibonacciLines={fibLines}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="zh"
            />,
        );

        const candleSeries = chartMocks.getCandlestickSeries() as {
            createPriceLine: ReturnType<typeof vi.fn>;
            removePriceLine: ReturnType<typeof vi.fn>;
        };
        expect(chartMocks.priceLines).toHaveLength(9);
        expect(chartMocks.priceLines.map((l) => l.title)).toEqual([
            'Fib 0.0',
            'Fib 0.236',
            'Fib 0.382',
            'Fib 0.5',
            'Fib 0.618',
            'Fib 0.786',
            'Fib 1.0',
            'Fib 1.618',
            'Fib 2.618',
        ]);

        rerender(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                fibonacciLines={[]}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="zh"
            />,
        );

        expect(candleSeries.removePriceLine).toHaveBeenCalledTimes(9);
    });

    it('renders Monte Carlo GBM fan overlay (3 future line series + shaded SVG bands) and cleans up when cleared', () => {
        const mcOverlay = {
            horizonDays: 10,
            fanPath: Array.from({ length: 11 }, (_, day) => ({
                day,
                p10: 110 - day * 1.2,
                p25: 110 - day * 0.5,
                p50: 110 + day * 0.2,
                p75: 110 + day * 0.9,
                p90: 110 + day * 1.8,
            })),
        };

        const { rerender } = render(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                monteCarloOverlay={mcOverlay}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="zh"
            />,
        );

        const mcSeriesCount = chartMocks.createdSeries.filter(
            (s) => s.type === 'LineSeries' && (s.opts as { lastValueVisible?: boolean })?.lastValueVisible === true,
        ).length;
        expect(mcSeriesCount).toBe(3);
        expect(chartMocks.timeScale.setVisibleLogicalRange).toHaveBeenLastCalledWith({
            from: SAMPLE_BARS.length - 36,
            to: SAMPLE_BARS.length - 1 + 11 + 2,
        });
        expect(screen.getByTestId('mc-fan-outer')).toBeInTheDocument();
        expect(screen.getByTestId('mc-fan-core')).toBeInTheDocument();
        expect(screen.getByTestId('mc-fan-median')).toBeInTheDocument();

        const removeCountBefore = chartMocks.chart.removeSeries.mock.calls.length;
        rerender(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                isHolding={false}
                showCostLine={false}
                hideValues={false}
                indicators={DEFAULT_INDICATOR_SETTINGS}
                monteCarloOverlay={null}
                onToggleOverlay={vi.fn()}
                onToggleCostLine={vi.fn()}
                language="zh"
            />,
        );

        expect(chartMocks.chart.removeSeries.mock.calls.length).toBeGreaterThanOrEqual(removeCountBefore + 3);
        expect(screen.queryByTestId('mc-fan-outer')).not.toBeInTheDocument();
    });
});
