import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TerminalView, type TerminalHolding } from '../TerminalView';
import * as liveStream from '../../services/liveStream';
import * as terminalData from '../../services/terminalData';
import * as terminalInsights from '../../services/terminalInsights';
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
        liveTickPrice,
        fibonacciLines,
        monteCarloOverlay,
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
        liveTickPrice?: number | null;
        fibonacciLines?: unknown[];
        monteCarloOverlay?: { fanPath: unknown[] } | null;
        indicators: {
            activeSubPane: string;
            params: { rsiPeriod: number; swingLen: number; smvZThreshold: number; smvZLen: number };
            overlays: { ma5: boolean; liq: boolean; srVp: boolean; smv: boolean };
        };
        onToggleOverlay: (k: 'ma5' | 'liq' | 'srVp' | 'smv') => void;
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
            data-live-tick-price={liveTickPrice ?? ''}
            data-fib-lines={String(fibonacciLines?.length ?? 0)}
            data-mc-points={String(monteCarloOverlay?.fanPath.length ?? 0)}
            data-sub-pane={indicators.activeSubPane}
            data-rsi-period={indicators.params.rsiPeriod}
            data-swing-len={indicators.params.swingLen}
            data-smv-z={indicators.params.smvZThreshold}
            data-smv-len={indicators.params.smvZLen}
            data-ma5={String(indicators.overlays.ma5)}
            data-liq={String(indicators.overlays.liq)}
            data-sr-vp={String(indicators.overlays.srVp)}
            data-smv={String(indicators.overlays.smv)}
        >
            <button type="button" data-testid="overlay-toggle-ma5" onClick={() => onToggleOverlay('ma5')} />
            <button type="button" data-testid="overlay-toggle-liq" onClick={() => onToggleOverlay('liq')} />
            <button type="button" data-testid="overlay-toggle-srVp" onClick={() => onToggleOverlay('srVp')} />
            <button type="button" data-testid="overlay-toggle-smv" onClick={() => onToggleOverlay('smv')} />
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
        vi.spyOn(liveStream, 'subscribeLiveQuotes').mockImplementation((_sym, callbacks) => {
            callbacks.onStateChange('fallback', 'polling');
            return { close: vi.fn() };
        });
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
        fireEvent.click(screen.getByTestId('overlay-toggle-liq'));
        fireEvent.click(screen.getByTestId('overlay-toggle-srVp'));
        fireEvent.click(screen.getByTestId('overlay-toggle-smv'));
        fireEvent.click(screen.getByTestId('terminal-cost-line-toggle'));

        // Open settings drawer to adjust scale, palette, RSI period, and structure params
        fireEvent.click(screen.getByTestId('terminal-settings-btn'));
        expect(screen.getByTestId('terminal-settings-drawer')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('terminal-scale-log'));
        fireEvent.click(screen.getByTestId('terminal-color-toggle'));

        const rsiInput = screen.getByTestId('param-rsi-period') as HTMLInputElement;
        fireEvent.change(rsiInput, { target: { value: '21' } });
        const swingInput = screen.getByTestId('param-swing-len') as HTMLInputElement;
        fireEvent.change(swingInput, { target: { value: '8' } });
        const smvZInput = screen.getByTestId('param-smv-z') as HTMLInputElement;
        fireEvent.change(smvZInput, { target: { value: '2.5' } });
        const smvLenInput = screen.getByTestId('param-smv-len') as HTMLInputElement;
        fireEvent.change(smvLenInput, { target: { value: '60' } });

        await waitFor(() => {
            const chart = screen.getByTestId('mock-terminal-chart');
            expect(chart.getAttribute('data-timeframe')).toBe('5m');
            expect(chart.getAttribute('data-sub-pane')).toBe('macd');
            expect(chart.getAttribute('data-ma5')).toBe('false');
            expect(chart.getAttribute('data-liq')).toBe('true');
            expect(chart.getAttribute('data-sr-vp')).toBe('true');
            expect(chart.getAttribute('data-smv')).toBe('true');
            expect(chart.getAttribute('data-show-cost-line')).toBe('false');
            expect(chart.getAttribute('data-scale')).toBe('log');
            expect(chart.getAttribute('data-color')).toBe('intl');
            expect(chart.getAttribute('data-rsi-period')).toBe('21');
            expect(chart.getAttribute('data-swing-len')).toBe('8');
            expect(chart.getAttribute('data-smv-z')).toBe('2.5');
            expect(chart.getAttribute('data-smv-len')).toBe('60');
        });

        // Out-of-bounds value shows warning and clamps on blur
        fireEvent.change(rsiInput, { target: { value: '999' } });
        expect(rsiInput.getAttribute('aria-invalid')).toBe('true');
        fireEvent.blur(rsiInput);
        expect(loadIndicatorSettings().params.rsiPeriod).toBe(100);

        fireEvent.change(swingInput, { target: { value: '99' } });
        expect(swingInput.getAttribute('aria-invalid')).toBe('true');
        fireEvent.blur(swingInput);
        expect(loadIndicatorSettings().params.swingLen).toBe(30);

        unmount();

        render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        const remountedChart = screen.getByTestId('mock-terminal-chart');
        expect(remountedChart.getAttribute('data-timeframe')).toBe('5m');
        expect(remountedChart.getAttribute('data-sub-pane')).toBe('macd');
        expect(remountedChart.getAttribute('data-scale')).toBe('log');
        expect(remountedChart.getAttribute('data-color')).toBe('intl');
        expect(remountedChart.getAttribute('data-rsi-period')).toBe('100');
        expect(remountedChart.getAttribute('data-swing-len')).toBe('30');
        expect(remountedChart.getAttribute('data-smv-z')).toBe('2.5');
        expect(remountedChart.getAttribute('data-smv-len')).toBe('60');
        expect(remountedChart.getAttribute('data-liq')).toBe('true');
        expect(remountedChart.getAttribute('data-sr-vp')).toBe('true');
        expect(remountedChart.getAttribute('data-smv')).toBe('true');

        // Reset defaults inside drawer
        fireEvent.click(screen.getByTestId('terminal-settings-btn'));
        fireEvent.click(screen.getByTestId('terminal-reset-indicators'));
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-rsi-period')).toBe('14');
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-ma5')).toBe('true');
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-liq')).toBe('false');
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-sr-vp')).toBe('false');
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-smv')).toBe('false');
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-swing-len')).toBe('5');
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-smv-z')).toBe('2');
        expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-smv-len')).toBe('50');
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

    it('runs 30s silent refresh during open market hours, updates quote silently, and pauses when toggled or closed', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            // Monday 10:00 AM Asia/Taipei -> TWSE market open
            vi.setSystemTime(new Date('2026-12-14T10:00:00+08:00'));

            vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
                resolvedSymbol: '2330.TW',
                bars: SAMPLE_BARS,
                fetchedAt: Date.now(),
                fromCache: false,
            });
            const quoteSpy = vi
                .spyOn(terminalData, 'fetchLatestTerminalQuoteDetails')
                .mockResolvedValueOnce({ price: 560 })
                .mockResolvedValueOnce(null);
            const onLivePriceUpdate = vi.fn();

            render(
                <TerminalView
                    holdings={HOLDINGS}
                    language="zh"
                    hideValues={false}
                    onLivePriceUpdate={onLivePriceUpdate}
                />,
            );

            await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());
            const liveToggle = screen.getByTestId('terminal-live-toggle');
            expect(liveToggle).toHaveTextContent('30s');
            expect(liveToggle.getAttribute('aria-pressed')).toBe('true');

            // Initial load syncs close price (528)
            expect(onLivePriceUpdate).toHaveBeenCalledWith('2330.TW', 528);

            // Advance 30s -> triggers silent tick updating quote to 560 without showing loading state
            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });

            expect(quoteSpy).toHaveBeenCalledTimes(1);
            expect(screen.getByTestId('terminal-quote-price')).toHaveTextContent('560.00');
            expect(screen.queryByRole('status')).toBeNull();
            expect(onLivePriceUpdate).toHaveBeenCalledWith('2330.TW', 560, null);

            // Advance another 30s when quote returns null -> keeps 560 untouched without alert
            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });
            expect(quoteSpy).toHaveBeenCalledTimes(2);
            expect(screen.getByTestId('terminal-quote-price')).toHaveTextContent('560.00');
            expect(screen.queryByRole('alert')).toBeNull();

            // Pause auto-refresh via pill -> persists and stops polling
            fireEvent.click(liveToggle);
            expect(liveToggle).toHaveTextContent('暫停');
            expect(liveToggle.getAttribute('aria-pressed')).toBe('false');
            expect(terminalData.loadTerminalPreferences().autoRefresh).toBe(false);

            await act(async () => {
                await vi.advanceTimersByTimeAsync(60_000);
            });
            expect(quoteSpy).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('shows Closed state and skips polling outside market hours', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            // Monday 22:00 Asia/Taipei -> TWSE market closed
            vi.setSystemTime(new Date('2026-12-14T22:00:00+08:00'));

            vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
                resolvedSymbol: '2330.TW',
                bars: SAMPLE_BARS,
                fetchedAt: Date.now(),
                fromCache: false,
            });
            const quoteSpy = vi.spyOn(terminalData, 'fetchLatestTerminalQuoteDetails').mockResolvedValue({ price: 555 });

            render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} />);
            await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

            expect(screen.getByTestId('terminal-live-toggle')).toHaveTextContent('休市');

            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });
            expect(quoteSpy).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('displays US pre-market quote row below regular price and updates via 30s silent tick', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            // Monday 22:00 Asia/Taipei = 09:00 AM America/New_York (US pre-market active)
            vi.setSystemTime(new Date('2026-12-14T22:00:00+08:00'));

            const nvdaDailyBars: terminalData.TerminalCandle[] = [
                { time: '2026-12-10', chartTime: '2026-12-10', timestamp: 1796860800, open: 124, high: 126, low: 123, close: 125.57, volume: 1000 },
                { time: '2026-12-11', chartTime: '2026-12-11', timestamp: 1796947200, open: 125.8, high: 128, low: 125.5, close: 127.53, volume: 1500 },
            ];
            vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
                resolvedSymbol: 'NVDA',
                bars: nvdaDailyBars,
                fetchedAt: Date.now(),
                fromCache: false,
            });
            const quoteSpy = vi
                .spyOn(terminalData, 'fetchLatestTerminalQuoteDetails')
                .mockResolvedValueOnce({
                    price: 127.53,
                    extendedHours: { session: 'pre', price: 127.38, change: -0.15, changePercent: -0.12 },
                })
                .mockResolvedValueOnce({
                    price: 127.53,
                    extendedHours: { session: 'pre', price: 127.95, change: 0.42, changePercent: 0.33 },
                });

            render(
                <TerminalView
                    holdings={HOLDINGS}
                    initialSymbol="NVDA"
                    language="zh"
                    hideValues={false}
                />,
            );

            await waitFor(() => expect(screen.getByTestId('terminal-extended-quote')).toBeInTheDocument());
            expect(screen.getByTestId('terminal-quote-price')).toHaveTextContent('127.53');
            expect(screen.getByTestId('terminal-extended-quote')).toHaveTextContent('盤前');
            expect(screen.getByTestId('terminal-extended-quote')).toHaveTextContent('127.38');
            expect(screen.getByTestId('terminal-extended-quote')).toHaveTextContent('-0.15 (-0.12%)');

            // 30s tick refreshes extended quote while keeping daily regular price intact
            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });

            expect(quoteSpy).toHaveBeenCalledTimes(2);
            expect(screen.getByTestId('terminal-quote-price')).toHaveTextContent('127.53');
            expect(screen.getByTestId('terminal-extended-quote')).toHaveTextContent('127.95');
            expect(screen.getByTestId('terminal-extended-quote')).toHaveTextContent('+0.42 (+0.33%)');
        } finally {
            vi.useRealTimers();
        }
    });

    it('streams live Yahoo ticks cleanly, shows 即時 pill, throttles parent sync, and skips redundant 30s polling', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            // Monday 23:00 Asia/Taipei = 10:00 AM America/New_York (US market open)
            vi.setSystemTime(new Date('2026-12-14T23:00:00+08:00'));

            const closeMock = vi.fn();
            let streamCallbacks: liveStream.LiveStreamCallbacks | null = null;
            vi.spyOn(liveStream, 'subscribeLiveQuotes').mockImplementation((_sym, cb) => {
                streamCallbacks = cb;
                cb.onStateChange('live', 'yahoo-ws');
                return { close: closeMock };
            });

            vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
                resolvedSymbol: 'NVDA',
                bars: SAMPLE_BARS,
                fetchedAt: Date.now(),
                fromCache: false,
            });
            const quoteSpy = vi.spyOn(terminalData, 'fetchLatestTerminalQuoteDetails').mockResolvedValue({
                price: 128.0,
            });
            const onLivePriceUpdate = vi.fn();

            render(
                <TerminalView
                    holdings={HOLDINGS}
                    initialSymbol="NVDA"
                    language="zh"
                    hideValues={false}
                    onLivePriceUpdate={onLivePriceUpdate}
                />,
            );

            await waitFor(() => {
                expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument();
                expect(screen.getByTestId('terminal-live-toggle')).toHaveTextContent('即時');
            });
            const livePill = screen.getByTestId('terminal-live-toggle');
            expect(livePill.getAttribute('data-stream-state')).toBe('live');

            quoteSpy.mockClear();
            onLivePriceUpdate.mockClear();

            // Emit live tick via stream
            await act(async () => {
                streamCallbacks?.onTick({
                    symbol: 'NVDA',
                    price: 129.5,
                    change: 2.0,
                    changePercent: 1.57,
                    timestampMs: Date.now(),
                    session: 'regular',
                    source: 'yahoo-ws',
                });
                await vi.advanceTimersByTimeAsync(300);
            });

            expect(screen.getByTestId('terminal-quote-price')).toHaveTextContent('129.50');
            expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-live-tick-price')).toBe('129.5');

            // Rapid burst within 3s only triggers 1 parent sync due to throttle
            await act(async () => {
                streamCallbacks?.onTick({
                    symbol: 'NVDA',
                    price: 129.75,
                    change: 2.25,
                    changePercent: 1.76,
                    timestampMs: Date.now(),
                    session: 'regular',
                    source: 'yahoo-ws',
                });
                await vi.advanceTimersByTimeAsync(300);
            });
            expect(screen.getByTestId('terminal-quote-price')).toHaveTextContent('129.75');
            expect(onLivePriceUpdate).toHaveBeenCalledTimes(1);

            // 30s tick skips redundant fetchLatestTerminalQuoteDetails while stream is live
            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });
            expect(quoteSpy).not.toHaveBeenCalled();

            // Stream disconnects -> transitions to 30s fallback and resumes polling
            await act(async () => {
                streamCallbacks?.onStateChange('fallback', 'polling');
            });
            expect(livePill).toHaveTextContent('30s');

            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });
            expect(quoteSpy).toHaveBeenCalledTimes(1);

            // Clicking pause closes active stream handle
            fireEvent.click(livePill);
            expect(livePill).toHaveTextContent('暫停');
            expect(closeMock).toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('updates US extended-hours quote row without altering daily close price, and patches intraday liveTickPrice', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            // Monday 22:00 Asia/Taipei = 09:00 AM America/New_York (pre-market)
            vi.setSystemTime(new Date('2026-12-14T22:00:00+08:00'));

            let streamCallbacks: liveStream.LiveStreamCallbacks | null = null;
            const subscribeSpy = vi.spyOn(liveStream, 'subscribeLiveQuotes').mockImplementation((_sym, cb) => {
                streamCallbacks = cb;
                cb.onStateChange('live', 'yahoo-ws');
                return { close: vi.fn() };
            });

            const dailyBars: terminalData.TerminalCandle[] = [
                { time: '2026-12-10', chartTime: '2026-12-10', timestamp: 1796860800, open: 124, high: 126, low: 123, close: 125.57, volume: 1000 },
                { time: '2026-12-11', chartTime: '2026-12-11', timestamp: 1796947200, open: 125.8, high: 128, low: 125.5, close: 127.53, volume: 1500 },
            ];
            vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
                resolvedSymbol: 'NVDA',
                bars: dailyBars,
                fetchedAt: Date.now(),
                fromCache: false,
            });
            vi.spyOn(terminalData, 'fetchLatestTerminalQuoteDetails').mockResolvedValue({
                price: 127.53,
                extendedHours: { session: 'pre', price: 127.38, change: -0.15, changePercent: -0.12 },
            });

            render(
                <TerminalView
                    holdings={HOLDINGS}
                    initialSymbol="NVDA"
                    language="zh"
                    hideValues={false}
                />,
            );

            await waitFor(() => {
                expect(screen.getByTestId('terminal-extended-quote')).toBeInTheDocument();
                expect(subscribeSpy).toHaveBeenCalledTimes(1);
            });

            // Pre-market tick on 1d daily chart updates extended row only, keeps regular close 127.53 and empty liveTickPrice
            await act(async () => {
                streamCallbacks?.onTick({
                    symbol: 'NVDA',
                    price: 129.1,
                    change: 1.57,
                    changePercent: 1.23,
                    timestampMs: Date.now(),
                    session: 'pre',
                    source: 'yahoo-ws',
                });
                await vi.advanceTimersByTimeAsync(300);
            });

            expect(screen.getByTestId('terminal-quote-price')).toHaveTextContent('127.53');
            expect(screen.getByTestId('terminal-extended-quote')).toHaveTextContent('129.10');
            expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-live-tick-price')).toBe('');

            // Switch to 5m intraday -> subsequent pre-market tick patches liveTickPrice
            fireEvent.click(screen.getByTestId('terminal-tf-5m'));
            await waitFor(() => {
                expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-timeframe')).toBe('5m');
                expect(screen.getByTestId('terminal-extended-quote')).toBeInTheDocument();
                expect(subscribeSpy).toHaveBeenCalledTimes(2);
            });

            await act(async () => {
                streamCallbacks?.onTick({
                    symbol: 'NVDA',
                    price: 129.4,
                    change: 1.87,
                    changePercent: 1.47,
                    timestampMs: Date.now(),
                    session: 'pre',
                    source: 'yahoo-ws',
                });
                await vi.advanceTimersByTimeAsync(300);
            });

            expect(screen.getByTestId('terminal-quote-price')).toHaveTextContent('127.53');
            expect(screen.getByTestId('terminal-extended-quote')).toHaveTextContent('129.40');
            expect(screen.getByTestId('mock-terminal-chart').getAttribute('data-live-tick-price')).toBe('129.4');
        } finally {
            vi.useRealTimers();
        }
    });

    it('lazily fetches Overview and News only when switching away from Chart and restores Chart cleanly', async () => {
        vi.spyOn(terminalData, 'fetchTerminalCandles').mockResolvedValue({
            resolvedSymbol: 'NVDA',
            bars: SAMPLE_BARS,
            fetchedAt: Date.now(),
            fromCache: false,
        });
        const overviewSpy = vi.spyOn(terminalInsights, 'fetchStockOverview').mockResolvedValue({
            symbol: 'NVDA',
            assetKind: 'equity',
            exchangeLabel: 'NASDAQ',
            currency: 'USD',
            volume: 200_000_000,
            avgVolume30d: 250_000_000,
            marketCap: 3_000_000_000_000,
            dividendYieldPct: 0.5,
            peTtm: 30,
            basicEpsTtm: 4.5,
            netIncomeFy: 100_000_000_000,
            revenueFy: 200_000_000_000,
            sharesOutstanding: 24_000_000_000,
            beta1y: 1.9,
            fiftyTwoWeekHigh: 160,
            fiftyTwoWeekLow: 80,
            currentPrice: 145,
            grossProfitFy: 140_000_000_000,
            grossMarginPct: 70,
            operatingIncomeFy: 110_000_000_000,
            operatingMarginPct: 55,
            freeCashFlowFy: 85_000_000_000,
            annualCashDividendsPaid: 900_000_000,
            trailingDividendPerShare: 0.4,
            pbRatio: null,
            annualEarnings: [
                { asOfDate: '2026-01-31', label: '2026', revenue: 200_000_000_000, netIncome: 100_000_000_000, netMarginPct: 50, currency: 'USD' },
            ],
            quarterlyEarnings: [],
            fetchedAt: Date.now(),
        });
        const newsSpy = vi.spyOn(terminalInsights, 'fetchStockNews').mockResolvedValue([
            {
                id: 'n-nvda-1',
                title: 'Nvidia Blackwell Demand Surges',
                link: 'https://tw.stock.yahoo.com/news/blackwell.html',
                publisher: 'Reuters',
                publishedAt: Date.now() - 600_000,
                source: 'yahoo-rss',
            },
        ]);
        vi.spyOn(terminalInsights, 'fetchNewsArticle').mockResolvedValue({
            url: 'https://tw.stock.yahoo.com/news/blackwell.html',
            paragraphs: ['Blackwell GPU demand continues to outpace supply across hyperscalers.'],
            fetchedAt: Date.now(),
        });

        render(<TerminalView holdings={HOLDINGS} initialSymbol="NVDA" language="zh" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        // Lazy: neither Overview nor News is fetched on initial Chart sub-view
        expect(overviewSpy).not.toHaveBeenCalled();
        expect(newsSpy).not.toHaveBeenCalled();

        // Switch to Overview
        fireEvent.click(screen.getByTestId('terminal-view-tab-overview'));
        await waitFor(() => expect(screen.getByTestId('terminal-key-stats')).toBeInTheDocument());
        expect(overviewSpy).toHaveBeenCalledTimes(1);
        expect(newsSpy).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('terminal-exchange-label')).toHaveTextContent('NASDAQ');
        expect(screen.getByTestId('terminal-flash-news')).toHaveTextContent('Nvidia Blackwell Demand Surges');

        // Navigate directly to News tab and click an article to open the in-app reader sheet
        fireEvent.click(screen.getByTestId('terminal-view-tab-news'));
        await waitFor(() => expect(screen.getByTestId('terminal-news-panel')).toBeInTheDocument());
        expect(screen.getByTestId('terminal-news-item')).toHaveTextContent('Nvidia Blackwell Demand Surges');

        fireEvent.click(screen.getByTestId('terminal-news-item'));
        await waitFor(() => expect(screen.getByTestId('news-reader-body')).toBeInTheDocument());
        expect(screen.getByTestId('news-reader-body')).toHaveTextContent('Blackwell GPU demand continues to outpace supply');

        fireEvent.click(screen.getByTestId('news-reader-back'));
        await waitFor(() => expect(screen.queryByTestId('news-reader-modal')).toBeNull());

        // Switch back to Chart -> Chart stage restored seamlessly
        fireEvent.click(screen.getByTestId('terminal-view-tab-chart'));
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());
    });

    it('expands Fibonacci card, toggles 9 chart overlay lines, clears overlay on symbol switch, and restores saved target', async () => {
        vi.spyOn(terminalData, 'fetchTerminalCandles').mockImplementation(async (symbol) => ({
            resolvedSymbol: symbol,
            bars: SAMPLE_BARS,
            fetchedAt: Date.now(),
            fromCache: false,
        }));

        render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());

        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-fib-lines', '0');

        // Expand Fibonacci card and apply 1Y high (530 vs base low 495)
        fireEvent.click(screen.getByTestId('fib-card-toggle'));
        fireEvent.click(screen.getByTestId('fib-apply-1y-high'));
        expect(screen.getByTestId('fib-levels-grid')).toBeInTheDocument();

        // Draw 9 horizontal reference lines on chart
        fireEvent.click(screen.getByTestId('fib-chart-toggle'));
        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-fib-lines', '9');

        // Switch symbol to NVDA -> lines cleanly removed
        fireEvent.click(screen.getByTestId('ticker-chip-NVDA'));
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-symbol', 'NVDA'));
        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-fib-lines', '0');

        // Switch back to 2330.TW -> saved target price restored, chart overlay stays off until toggled
        fireEvent.click(screen.getByTestId('ticker-chip-2330.TW'));
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-symbol', '2330.TW'));
        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-fib-lines', '0');
        expect(screen.getByTestId('fib-target-input')).toHaveValue('530');
    });

    it('expands Monte Carlo card, overlays 30D fan on chart, and clears overlay on timeframe or symbol switch', async () => {
        const longBars: terminalData.TerminalCandle[] = Array.from({ length: 40 }, (_, i) => {
            const close = 500 + i * 1.2 + Math.sin(i * 0.4) * 6;
            const date = new Date(Date.UTC(2026, 8, 1) + i * 86_400_000).toISOString().slice(0, 10);
            return {
                time: date,
                chartTime: date,
                timestamp: Math.floor((Date.UTC(2026, 8, 1) + i * 86_400_000) / 1000),
                open: close - 1,
                high: close + 3,
                low: close - 3,
                close,
                volume: 1000,
            };
        });
        vi.spyOn(terminalData, 'fetchTerminalCandles').mockImplementation(async (symbol) => ({
            resolvedSymbol: symbol,
            bars: longBars,
            fetchedAt: Date.now(),
            fromCache: false,
        }));

        render(<TerminalView holdings={HOLDINGS} language="zh" hideValues={false} />);
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toBeInTheDocument());
        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-mc-points', '0');

        fireEvent.click(screen.getByTestId('mc-card-toggle'));
        await waitFor(() => expect(screen.getByTestId('mc-quantiles-grid')).toBeInTheDocument());

        fireEvent.click(screen.getByTestId('mc-chart-toggle'));
        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-mc-points', '31');

        // Switching timeframe clears overlay
        fireEvent.click(screen.getByTestId('terminal-tf-1wk'));
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-timeframe', '1wk'));
        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-mc-points', '0');

        // Re-enable overlay and switch symbol -> cleanly cleared
        fireEvent.click(screen.getByTestId('mc-chart-toggle'));
        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-mc-points', '31');

        fireEvent.click(screen.getByTestId('ticker-chip-NVDA'));
        await waitFor(() => expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-symbol', 'NVDA'));
        expect(screen.getByTestId('mock-terminal-chart')).toHaveAttribute('data-mc-points', '0');
    });
});
