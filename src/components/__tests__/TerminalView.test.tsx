import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TerminalView, type TerminalHolding } from '../TerminalView';
import * as terminalData from '../../services/terminalData';
import { loadIndicatorSettings } from '../../utils/terminalIndicators';

vi.mock('../TerminalChart', () => ({
    TerminalChart: ({
        symbol,
        bars,
        timeframe,
        scaleMode,
        colorScheme,
        avgCost,
        showCostLine,
        hideValues,
        indicators,
        onToggleOverlay,
        onToggleCostLine,
    }: {
        symbol: string;
        bars: unknown[];
        timeframe: string;
        scaleMode: string;
        colorScheme: string;
        avgCost?: number | null;
        showCostLine: boolean;
        hideValues: boolean;
        indicators: { activeSubPane: string; params: { rsiPeriod: number }; overlays: { ma5: boolean } };
        onToggleOverlay: (k: 'ma5') => void;
        onToggleCostLine: () => void;
    }) => (
        <div
            data-testid="mock-terminal-chart"
            data-symbol={symbol}
            data-bars={bars.length}
            data-timeframe={timeframe}
            data-scale={scaleMode}
            data-color={colorScheme}
            data-avg-cost={avgCost ?? ''}
            data-show-cost-line={String(showCostLine)}
            data-hide-values={String(hideValues)}
            data-sub-pane={indicators.activeSubPane}
            data-rsi-period={indicators.params.rsiPeriod}
            data-ma5={String(indicators.overlays.ma5)}
        >
            <button type="button" data-testid="overlay-toggle-ma5" onClick={() => onToggleOverlay('ma5')} />
            <button
                type="button"
                data-testid="terminal-cost-line-toggle"
                disabled={hideValues}
                onClick={onToggleCostLine}
            />
        </div>
    ),
}));

const SAMPLE_BARS: terminalData.TerminalCandle[] = [
    { time: '2026-11-20', chartTime: '2026-11-20', timestamp: 1795132800, open: 500, high: 520, low: 495, close: 515, volume: 1000 },
    { time: '2026-11-21', chartTime: '2026-11-21', timestamp: 1795219200, open: 515, high: 530, low: 510, close: 528, volume: 1400 },
];

const HOLDINGS: TerminalHolding[] = [
    { symbol: '2330.TW', name: '台積電', market: 'TW', cost: 480, quantity: 1000, currentPrice: 528 },
    { symbol: 'NVDA', name: 'NVIDIA', market: 'US', cost: 120, quantity: 10, currentPrice: 145 },
];

describe('TerminalView', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
    });

    it('lists holdings before deduplicated watchlist items and loads chart data', async () => {
        localStorage.setItem(
            terminalData.TERMINAL_WATCHLIST_KEY,
            JSON.stringify([
                { symbol: '2330.TW', name: '台積電', market: 'TW' },
                { symbol: '^TWII', name: 'TAIEX', market: 'Index' },
            ]),
        );

        const fetchSpy = vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
            resolvedSymbol: '2330.TW',
            bars: SAMPLE_BARS,
            fetchedAt: Date.now(),
            fromCache: false,
        });

        render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} onClose={vi.fn()} />);

        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());
        expect(fetchSpy).toHaveBeenCalledWith('2330.TW', '1d', { forceRefresh: false });

        const tabs = screen.getAllByRole('tab');
        expect(tabs.map((el) => el.getAttribute('data-testid'))).toEqual([
            'ticker-chip-2330.TW',
            'ticker-chip-NVDA',
            'ticker-chip-^TWII',
        ]);
        expect(screen.getByTestId('terminal-active-symbol')).toHaveTextContent('2330.TW');
        expect(screen.getByTestId('terminal-holding-cost')).toHaveTextContent('480.00');
    });

    it('displays error state and retries fetching on click', async () => {
        const fetchSpy = vi
            .spyOn(terminalData, 'fetchTerminalCandles')
            .mockRejectedValueOnce(new Error('Network down'))
            .mockResolvedValueOnce({
                resolvedSymbol: '2330.TW',
                bars: SAMPLE_BARS,
                fetchedAt: Date.now(),
                fromCache: false,
            });

        render(<TerminalView holdings={HOLDINGS} language="en" hideValues={false} />);

        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Network down'));

        fireEvent.click(screen.getByTestId('terminal-retry-btn'));

        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());
        expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('switches intraday timeframes, sub-charts, and settings drawer params with persistence and reset', async () => {
        vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
            resolvedSymbol: '2330.TW',
            bars: SAMPLE_BARS,
            fetchedAt: Date.now(),
            fromCache: false,
        });

        const { unmount } = render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        fireEvent.click(screen.getByTestId('terminal-tf-5m'));
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        fireEvent.click(screen.getByTestId('terminal-sub-macd'));
        fireEvent.click(screen.getByTestId('overlay-toggle-ma5'));
        fireEvent.click(screen.getByTestId('terminal-cost-line-toggle'));

        // Open settings drawer to adjust scale, palette, and RSI period
        fireEvent.click(screen.getByTestId('terminal-settings-btn'));
        expect(screen.getByTestId('terminal-settings-drawer')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('terminal-scale-log'));
        fireEvent.click(screen.getByTestId('terminal-color-toggle'));

        const rsiInput = screen.getByTestId('param-rsi-period') as HTMLInputElement;
        fireEvent.change(rsiInput, { target: { value: '21' } });

        await waitFor(() => {
            const chart = screen.getByTestId('mock-terminal-chart');
            expect(chart.getAttribute('data-timeframe')).toBe('5m');
            expect(chart.getAttribute('data-sub-pane')).toBe('macd');
            expect(chart.getAttribute('data-ma5')).toBe('false');
            expect(chart.getAttribute('data-show-cost-line')).toBe('false');
            expect(chart.getAttribute('data-scale')).toBe('log');
            expect(chart.getAttribute('data-color')).toBe('intl');
            expect(chart.getAttribute('data-rsi-period')).toBe('21');
        });

        // Out-of-bounds value shows warning and clamps on blur
        fireEvent.change(rsiInput, { target: { value: '999' } });
        expect(rsiInput.getAttribute('aria-invalid')).toBe('true');
        fireEvent.blur(rsiInput);
        expect(loadIndicatorSettings().params.rsiPeriod).toBe(100);

        unmount();

        render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        const remountedChart = screen.getByTestId('mock-terminal-chart');
        expect(remountedChart.getAttribute('data-timeframe')).toBe('5m');
        expect(remountedChart.getAttribute('data-sub-pane')).toBe('macd');
        expect(remountedChart.getAttribute('data-scale')).toBe('log');
        expect(remountedChart.getAttribute('data-color')).toBe('intl');
        expect(remountedChart.getAttribute('data-rsi-period')).toBe('100');

        // Reset defaults inside drawer
        fireEvent.click(screen.getByTestId('terminal-settings-btn'));
        fireEvent.click(screen.getByTestId('terminal-reset-indicators'));
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-rsi-period')).toBe('14');
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-ma5')).toBe('true');
    });

    it('masks holding cost and disables cost line in Privacy Mode', async () => {
        vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
            resolvedSymbol: '2330.TW',
            bars: SAMPLE_BARS,
            fetchedAt: Date.now(),
            fromCache: false,
        });

        render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={true} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        expect(screen.getByTestId('terminal-holding-cost')).toHaveTextContent('••••');
        expect(screen.getByTestId('terminal-holding-cost').textContent).not.toContain('480');
        expect(screen.getByTestId('terminal-cost-line-toggle')).toBeDisabled();
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-hide-values')).toBe('true');
    });

    it('opens search modal, submits direct symbol (e.g. 6488), and toggles/persists watchlist', async () => {
        const fetchSpy = vi.spyOn(terminalData, 'fetchTerminalCandles').mockImplementation(async (sym: string) => ({
            resolvedSymbol: sym === '6488' ? '6488.TWO' : sym,
            bars: SAMPLE_BARS,
            fetchedAt: Date.now(),
            fromCache: false,
        }));

        render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        fireEvent.click(screen.getByTestId('terminal-search-btn'));
        expect(screen.getByTestId('terminal-search-modal')).toBeInTheDocument();

        const input = screen.getByTestId('terminal-search-input');
        fireEvent.change(input, { target: { value: '6488' } });
        fireEvent.click(screen.getByTestId('terminal-direct-open-btn'));

        await waitFor(() => expect(screen.getByTestId('terminal-active-symbol')).toHaveTextContent('6488.TWO'));
        expect(fetchSpy).toHaveBeenCalledWith('6488', '1d', { forceRefresh: false });

        // Add 6488.TWO to watchlist via star button
        fireEvent.click(screen.getByTestId('terminal-watchlist-toggle'));
        expect(screen.getByTestId('ticker-chip-6488.TWO')).toBeInTheDocument();
        expect(terminalData.loadWatchlist().some((w) => w.symbol === '6488.TWO')).toBe(true);

        // Remove 6488.TWO from watchlist via search modal
        fireEvent.click(screen.getByTestId('terminal-search-btn'));
        fireEvent.click(screen.getByTestId('watchlist-remove-6488.TWO'));
        expect(screen.queryByTestId('ticker-chip-6488.TWO')).toBeNull();
    });
});
