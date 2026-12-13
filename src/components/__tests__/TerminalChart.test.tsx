import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { TerminalChart } from '../TerminalChart';
import type { TerminalCandle } from '../../services/terminalData';

const chartMocks = vi.hoisted(() => {
    const priceLines: Array<Record<string, unknown>> = [];
    const series = {
        setData: vi.fn(),
        applyOptions: vi.fn(),
        createPriceLine: vi.fn((opts: Record<string, unknown>) => {
            const line = { ...opts };
            priceLines.push(line);
            return line;
        }),
        removePriceLine: vi.fn(),
    };
    const timeScale = {
        fitContent: vi.fn(),
        setVisibleLogicalRange: vi.fn(),
    };
    let crosshairHandler: ((event: { time?: string }) => void) | null = null;
    const chart = {
        addSeries: vi.fn(() => series),
        applyOptions: vi.fn(),
        remove: vi.fn(),
        subscribeCrosshairMove: vi.fn((handler: (event: { time?: string }) => void) => {
            crosshairHandler = handler;
        }),
        unsubscribeCrosshairMove: vi.fn(),
        timeScale: vi.fn(() => timeScale),
        triggerCrosshair: (time?: string) => crosshairHandler?.({ time }),
    };

    return {
        chart,
        createChart: vi.fn(() => chart),
        priceLines,
        series,
        timeScale,
    };
});

vi.mock('lightweight-charts', () => ({
    CandlestickSeries: 'CandlestickSeries',
    ColorType: { Solid: 'solid' },
    CrosshairMode: { Normal: 0 },
    LineStyle: { Solid: 0, Dotted: 1, Dashed: 2 },
    PriceScaleMode: { Normal: 0, Logarithmic: 1, Percentage: 2 },
    createChart: chartMocks.createChart,
}));

const SAMPLE_BARS: TerminalCandle[] = [
    { time: '2026-10-01', timestamp: 1790812800, open: 100, high: 105, low: 98, close: 104, volume: 1200000 },
    { time: '2026-10-02', timestamp: 1790899200, open: 104, high: 110, low: 103, close: 108, volume: 1500000 },
    { time: '2026-10-03', timestamp: 1790985600, open: 108, high: 112, low: 106, close: 107, volume: 900000 },
];

describe('TerminalChart', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        chartMocks.priceLines.length = 0;
    });

    it('creates candlestick series with TW/Intl color palettes and applies scale mode', async () => {
        const { rerender } = render(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                range="3M"
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                showCostLine={false}
                hideValues={false}
                language="zh"
            />,
        );

        await waitFor(() => expect(chartMocks.series.setData).toHaveBeenCalled());
        expect(chartMocks.chart.addSeries).toHaveBeenCalledWith(
            'CandlestickSeries',
            expect.objectContaining({
                upColor: '#ef4444',
                downColor: '#10b981',
            }),
        );

        rerender(
            <TerminalChart
                symbol="2330.TW"
                bars={SAMPLE_BARS}
                range="3M"
                timeframe="1d"
                scaleMode="log"
                colorScheme="intl"
                showCostLine={false}
                hideValues={false}
                language="zh"
            />,
        );

        expect(chartMocks.series.applyOptions).toHaveBeenCalledWith(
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

    it('creates holding average cost line only when showCostLine is true and hideValues is false', () => {
        const { rerender } = render(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                range="3M"
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                avgCost={102.5}
                showCostLine={true}
                hideValues={false}
                language="en"
            />,
        );

        expect(chartMocks.series.createPriceLine).toHaveBeenCalledWith(
            expect.objectContaining({
                price: 102.5,
                lineStyle: 2,
                title: 'Avg Cost',
            }),
        );

        // Enabling Privacy Mode removes the cost price line immediately
        rerender(
            <TerminalChart
                symbol="NVDA"
                bars={SAMPLE_BARS}
                range="3M"
                timeframe="1d"
                scaleMode="normal"
                colorScheme="tw"
                avgCost={102.5}
                showCostLine={true}
                hideValues={true}
                language="en"
            />,
        );

        expect(chartMocks.series.removePriceLine).toHaveBeenCalledTimes(1);
        expect(chartMocks.series.createPriceLine).toHaveBeenCalledTimes(1);
    });

    it('updates OHLCV readout on crosshair move and cleans up cleanly under StrictMode', async () => {
        const { unmount } = render(
            <StrictMode>
                <TerminalChart
                    symbol="AAPL"
                    bars={SAMPLE_BARS}
                    range="ALL"
                    timeframe="1d"
                    scaleMode="percent"
                    colorScheme="tw"
                    showCostLine={false}
                    hideValues={false}
                    language="en"
                />
            </StrictMode>,
        );

        const bar = screen.getByTestId('terminal-ohlcv-bar');
        expect(bar).toHaveTextContent('2026-10-03');
        expect(bar).toHaveTextContent('107.00');

        act(() => {
            chartMocks.chart.triggerCrosshair('2026-10-01');
        });
        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent('2026-10-01');
        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent('104.00');

        act(() => {
            chartMocks.chart.triggerCrosshair(undefined);
        });
        expect(screen.getByTestId('terminal-ohlcv-bar')).toHaveTextContent('2026-10-03');

        unmount();
        expect(chartMocks.chart.remove).toHaveBeenCalled();
    });
});
