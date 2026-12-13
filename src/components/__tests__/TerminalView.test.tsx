import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TerminalView, type TerminalHolding } from '../TerminalView';
import * as terminalData from '../../services/terminalData';

vi.mock('../TerminalChart', () => ({
    TerminalChart: ({
        symbol,
        bars,
        range,
        timeframe,
        scaleMode,
        colorScheme,
        avgCost,
        showCostLine,
        hideValues,
    }: {
        symbol: string;
        bars: unknown[];
        range: string;
        timeframe: string;
        scaleMode: string;
        colorScheme: string;
        avgCost?: number | null;
        showCostLine: boolean;
        hideValues: boolean;
    }) => (
        <div
            data-testid="mock-terminal-chart"
            data-symbol={symbol}
            data-bars={bars.length}
            data-range={range}
            data-timeframe={timeframe}
            data-scale={scaleMode}
            data-color={colorScheme}
            data-avg-cost={avgCost ?? ''}
            data-show-cost-line={String(showCostLine)}
            data-hide-values={String(hideValues)}
        />
    ),
}));

const SAMPLE_BARS: terminalData.TerminalCandle[] = [
    { time: '2026-11-20', timestamp: 1795132800, open: 500, high: 520, low: 495, close: 515, volume: 1000 },
    { time: '2026-11-21', timestamp: 1795219200, open: 515, high: 530, low: 510, close: 528, volume: 1400 },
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

        render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} />);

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

    it('persists timeframe, range, scale mode, color scheme, and cost line preferences across remounts', async () => {
        vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
            resolvedSymbol: '2330.TW',
            bars: SAMPLE_BARS,
            fetchedAt: Date.now(),
            fromCache: false,
        });

        const { unmount } = render(<TerminalView holdings={HOLDINGS} language="en" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        fireEvent.click(screen.getByTestId('terminal-tf-1wk'));
        fireEvent.click(screen.getByTestId('terminal-range-1Y'));
        fireEvent.click(screen.getByTestId('terminal-scale-log'));
        fireEvent.click(screen.getByTestId('terminal-color-toggle'));
        fireEvent.click(screen.getByTestId('terminal-cost-line-toggle'));

        await waitFor(() => {
            const chart = screen.getByTestId('mock-terminal-chart');
            expect(chart.getAttribute('data-timeframe')).toBe('1wk');
            expect(chart.getAttribute('data-range')).toBe('1Y');
            expect(chart.getAttribute('data-scale')).toBe('log');
            expect(chart.getAttribute('data-color')).toBe('intl');
            expect(chart.getAttribute('data-show-cost-line')).toBe('false');
        });

        unmount();

        render(<TerminalView holdings={HOLDINGS} language="en" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        const remountedChart = screen.getByTestId('mock-terminal-chart');
        expect(remountedChart.getAttribute('data-timeframe')).toBe('1wk');
        expect(remountedChart.getAttribute('data-range')).toBe('1Y');
        expect(remountedChart.getAttribute('data-scale')).toBe('log');
        expect(remountedChart.getAttribute('data-color')).toBe('intl');
        expect(remountedChart.getAttribute('data-show-cost-line')).toBe('false');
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
