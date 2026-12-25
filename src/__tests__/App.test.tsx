import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import App from '../App';

import { useLiveQuery } from 'dexie-react-hooks';
import { exchangeService } from '../services/exchange';
import { priceService } from '../services/price';
import { historyService } from '../services/history';
import { subscribeMultiLiveQuotes } from '../services/liveStream';
import { db } from '../db/database';

// Mock DB hooks
vi.mock('dexie-react-hooks', () => ({
    useLiveQuery: vi.fn(),
}));

// Mock Google Login
vi.mock('@react-oauth/google', () => ({
    useGoogleLogin: vi.fn(() => vi.fn()),
    GoogleOAuthProvider: ({ children }: any) => <div>{children}</div>,
}));

// Mock services
vi.mock('./services/sync', () => ({
    syncService: { upload: vi.fn(), download: vi.fn() },
}));
vi.mock('./services/price', () => ({
    priceService: {
        fetchPrices: vi.fn().mockResolvedValue([]),
        fetchExchangeRate: vi.fn().mockResolvedValue(32.5),
        fetchBenchmarkPrice: vi.fn().mockResolvedValue(null),
    },
}));

vi.mock('../components/TrendChart', () => ({
    TrendChart: ({ data, mode, hideValues }: { data: { date: string }[]; mode: string; hideValues: boolean }) => (
        <div
            data-testid="trend-chart"
            data-dates={data.map((record) => record.date).join(',')}
            data-mode={mode}
            data-hidden={hideValues}
        />
    ),
}));

vi.mock('../components/TerminalChart', () => ({
    TerminalChart: ({ symbol, bars, hideValues }: { symbol: string; bars: unknown[]; hideValues: boolean }) => (
        <div
            data-testid="terminal-chart"
            data-symbol={symbol}
            data-bars={bars.length}
            data-hidden={String(hideValues)}
        />
    ),
}));

vi.mock('../services/liveStream', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../services/liveStream')>();
    return {
        ...actual,
        subscribeLiveQuotes: vi.fn((_sym, callbacks: { onStateChange: (s: 'fallback', src: 'polling') => void }) => {
            callbacks.onStateChange('fallback', 'polling');
            return { close: vi.fn() };
        }),
        subscribeMultiLiveQuotes: vi.fn((_syms, callbacks: { onStateChange: (s: 'fallback', src: 'polling') => void }) => {
            callbacks.onStateChange('fallback', 'polling');
            return { close: vi.fn() };
        }),
    };
});

describe('App', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        document.documentElement.dataset.theme = 'dark';
        vi.spyOn(db.assets, 'count').mockResolvedValue(0);
    });

    it('should render login screen if no access token', () => {
        render(<App />);
        expect(screen.getByText('AssetTracker')).toBeInTheDocument();
        expect(screen.getByText('使用 Google 登入')).toBeInTheDocument();
    });

    it('should render assets from database', () => {
        localStorage.setItem('google_access_token', 'fake-token');
        const mockAssets = [
            { id: 1, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 150, cost: 140, type: 'stock', source: 'manual' }
        ];
        vi.mocked(useLiveQuery).mockReturnValue(mockAssets);

        render(<App />);
        expect(screen.getByText('Apple')).toBeInTheDocument();
        expect(screen.getByText('AAPL')).toBeInTheDocument();
    });

    it('keeps the history range filter, notes, and asset-change mode available', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: '', picture: '' }));
        localStorage.setItem('app_language', 'en');
        const olderDate = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const recentDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const history = [
            { id: 1, date: olderDate, totalValue: 1000, currency: 'TWD' },
            { id: 2, date: recentDate, totalValue: 1100, currency: 'USD', note: 'Cash deposit' },
        ];
        vi.mocked(useLiveQuery).mockImplementation((query) => (
            query.toString().includes('historyService.getHistory') ? history : []
        ));

        render(<App />);
        fireEvent.click(screen.getByTestId('tab-trend'));

        expect(screen.getByRole('button', { name: 'MAX' })).toHaveAttribute('aria-pressed', 'true');
        const trendChart = await screen.findByTestId('trend-chart');
        expect(trendChart.getAttribute('data-dates')).toBe(`${olderDate},${recentDate}`);
        expect(screen.getByText('USD 1,100')).toBeInTheDocument();
        expect(screen.getByText('Different currencies')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '1W' }));
        expect(screen.getByTestId('trend-chart').getAttribute('data-dates')).toBe(recentDate);
        expect(screen.getByText('Cash deposit')).toBeInTheDocument();

        const percentMode = screen.getByRole('button', { name: 'Asset change %' });
        fireEvent.click(percentMode);
        expect(screen.getByTestId('trend-chart').getAttribute('data-mode')).toBe('percent');
        expect(percentMode).toHaveAttribute('aria-pressed', 'true');
    });

    it('renders AnnualHeatmap in Trend tab and highlights/expands selected snapshot on click', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: '', picture: '' }));
        localStorage.setItem('app_language', 'en');

        const twoMonthsAgo = new Date(Date.now() - 65 * 24 * 60 * 60 * 1000);
        const oldDate = twoMonthsAgo.toISOString().slice(0, 10);
        const recentDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

        const history = [
            { id: 1, date: oldDate, totalValue: 100000, currency: 'TWD' },
            { id: 2, date: recentDate, totalValue: 115000, currency: 'TWD' },
        ];
        vi.mocked(useLiveQuery).mockImplementation((query) => (
            query.toString().includes('historyService.getHistory') ? history : []
        ));

        render(<App />);
        fireEvent.click(screen.getByTestId('tab-trend'));

        expect(await screen.findByTestId('annual-heatmap')).toBeInTheDocument();

        // Restrict range to 1W so oldDate is outside filteredHistory initially
        fireEvent.click(screen.getByRole('button', { name: '1W' }));
        expect(screen.getByRole('button', { name: '1W' })).toHaveAttribute('aria-pressed', 'true');

        // Click the older month's heatmap cell -> expands range to MAX and highlights snapshot
        const oldCell = document.querySelector(`[data-heatmap-date="${oldDate}"]`) as HTMLButtonElement;
        expect(oldCell).not.toBeNull();
        fireEvent.click(oldCell);

        expect(screen.getByRole('button', { name: 'MAX' })).toHaveAttribute('aria-pressed', 'true');
        const highlightedRow = document.querySelector(`.history-item-container[data-history-date="${oldDate}"]`);
        expect(highlightedRow).not.toBeNull();
        expect(highlightedRow?.getAttribute('data-highlighted')).toBe('true');

        // Clear selection via clear button
        fireEvent.click(screen.getByTestId('heatmap-clear-selection'));
        expect(highlightedRow?.getAttribute('data-highlighted')).toBeNull();
    });

    it('should toggle Privacy Mode and mask values', () => {
        localStorage.setItem('google_access_token', 'fake-token');
        const mockAssets = [
            { id: 1, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 150, cost: 140, type: 'stock', source: 'manual' }
        ];
        vi.mocked(useLiveQuery).mockReturnValue(mockAssets);

        render(<App />);

        const balance = screen.getByTestId('total-balance');
        expect(balance.textContent).toContain('$');
        expect(balance.textContent).not.toBe('****');

        const toggle = screen.getByTestId('privacy-toggle');
        fireEvent.click(toggle);

        expect(balance.textContent).toBe('****');
    });

    it('should toggle language between ZH and EN', () => {
        localStorage.setItem('google_access_token', 'fake-token');
        vi.mocked(useLiveQuery).mockReturnValue([]);
        render(<App />);

        // Default is ZH
        expect(screen.getByText('資產清單')).toBeInTheDocument();

        // The language button text is '中文' when in ZH mode
        const langBtn = screen.getByText('中文');
        fireEvent.click(langBtn);

        // Should switch to EN
        expect(screen.getByText('Assets')).toBeInTheDocument();
        expect(screen.getByText('EN')).toBeInTheDocument();
    });

    it('should render purchaseDate as formatted text in record-purchase-date span', () => {
        localStorage.setItem('google_access_token', 'fake-token');
        const ts = 1700000000000;
        const mockAssets = [
            { id: 1, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 150, cost: 140, type: 'stock', source: 'manual', purchaseDate: ts }
        ];
        // useLiveQuery is called for assets, history, and sellRecords — return appropriate value per call
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            return mockAssets;
        });
        render(<App />);

        // Expand the asset row to reveal individual records
        const assetItem = document.querySelector('.asset-item');
        expect(assetItem).not.toBeNull();
        fireEvent.click(assetItem!);

        const dateSpan = document.querySelector('.record-purchase-date');
        expect(dateSpan).not.toBeNull();
        expect(dateSpan?.textContent).toContain(new Date(ts).toLocaleDateString());
    });

    it('should render — in record-purchase-date span when purchaseDate is absent', () => {
        localStorage.setItem('google_access_token', 'fake-token');
        const mockAssets = [
            { id: 1, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 150, cost: 140, type: 'stock', source: 'manual' }
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            return mockAssets;
        });
        render(<App />);

        const assetItem = document.querySelector('.asset-item');
        expect(assetItem).not.toBeNull();
        fireEvent.click(assetItem!);

        const dateSpan = document.querySelector('.record-purchase-date');
        expect(dateSpan).not.toBeNull();
        expect(dateSpan?.textContent).toContain('—');
    });

    it('should switch between tabs', () => {
        localStorage.setItem('google_access_token', 'fake-token');
        vi.mocked(useLiveQuery).mockReturnValue([]);
        render(<App />);

        // Initially on Assets tab, and redundant stats pie chart tab is removed
        expect(screen.getByText('資產清單')).toBeInTheDocument();
        expect(screen.queryByTestId('tab-stats')).toBeNull();

        // Click Trend tab
        const trendTab = screen.getByTestId('tab-trend');
        fireEvent.click(trendTab);

        // Check for trend view heading and active state
        expect(trendTab.className).toContain('active');
        expect(screen.getByRole('heading', { name: '資產變化趨勢' })).toBeInTheDocument();
    });

    it('should render PerformanceView when performance tab is clicked', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        const mockAssets = [
            { id: 1, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 150, cost: 140, type: 'stock', source: 'manual', purchaseDate: Date.now() - 400 * 86400000 }
        ];
        vi.mocked(useLiveQuery).mockReturnValue(mockAssets);
        render(<App />);

        const perfTab = screen.getByText('績效');
        fireEvent.click(perfTab);

        // Assert a string unique to PerformanceView (not the tab label)
        expect(await screen.findByText('績效總覽')).toBeInTheDocument();
    });

    it('should display exchange lastError on settings tab when sync failed', () => {
        localStorage.setItem('google_access_token', 'fake-token');
        const mockExchanges = [
            { id: 1, exchangeName: 'pionex', apiKey: 'pk', apiSecret: 'ps', lastError: 'API key expired' }
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('exchangeConfigs') || key.includes('ExchangeConfig')) return mockExchanges;
            return [];
        });

        render(<App />);

        const settingsTab = screen.getByTestId('tab-settings');
        fireEvent.click(settingsTab);

        expect(screen.getByText(/API key expired/)).toBeInTheDocument();
    });

    it('disables sync and delete buttons while single exchange sync is in progress', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        const mockExchanges = [
            { id: 1, exchangeName: 'pionex', apiKey: 'pk', apiSecret: 'ps' }
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('exchangeConfigs') || key.includes('ExchangeConfig')) return mockExchanges;
            return [];
        });

        let resolveSync: any;
        const syncPromise = new Promise((resolve) => { resolveSync = resolve; });
        vi.spyOn(exchangeService, 'syncBalances').mockReturnValue(syncPromise as any);

        render(<App />);

        const settingsTab = screen.getByTestId('tab-settings');
        fireEvent.click(settingsTab);

        const syncBtn = document.querySelector('.inline-sync-btn') as HTMLButtonElement;
        const deleteBtn = document.querySelector('.inline-delete-btn') as HTMLButtonElement;

        expect(syncBtn).not.toBeNull();
        expect(deleteBtn).not.toBeNull();
        expect(syncBtn.disabled).toBe(false);
        expect(deleteBtn.disabled).toBe(false);

        await act(async () => {
            fireEvent.click(syncBtn);
        });

        // While syncing, both buttons must be disabled
        expect(syncBtn.disabled).toBe(true);
        expect(deleteBtn.disabled).toBe(true);

        // Finish sync
        await act(async () => {
            resolveSync({ success: true, count: 0 });
            await syncPromise;
        });
    });

    it('does not update state or crash when unmounted while startup check is pending', async () => {
        let resolveCount: any;
        const countPromise = new Promise<number>((resolve) => { resolveCount = resolve; });
        vi.spyOn(db.assets, 'count').mockReturnValue(countPromise as any);

        const { unmount } = render(<App />);
        unmount();

        await act(async () => {
            resolveCount(5);
            await countPromise;
        });
    });

    it('renders 5 navigation tabs and opens Terminal from asset card with compact header', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        localStorage.setItem('app_language', 'en');
        const mockAssets = [
            { id: 1, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 185, cost: 150, type: 'stock', source: 'manual' }
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            if (key.includes('exchangeConfigs')) return [];
            return mockAssets;
        });
        vi.spyOn(priceService, 'fetchHistory').mockResolvedValue([
            { time: 1795132800, open: 180, high: 188, low: 179, close: 185, volume: 10000 },
        ]);

        render(<App />);

        expect(screen.getByTestId('tab-assets')).toBeInTheDocument();
        expect(screen.getByTestId('tab-terminal')).toBeInTheDocument();
        expect(screen.queryByTestId('tab-stats')).toBeNull();
        expect(screen.getByTestId('tab-trend')).toBeInTheDocument();
        expect(screen.getByTestId('tab-performance')).toBeInTheDocument();
        expect(screen.getByTestId('tab-settings')).toBeInTheDocument();

        // Expand AAPL card and click "Open in Terminal"
        const assetItem = document.querySelector('.asset-item');
        expect(assetItem).not.toBeNull();
        fireEvent.click(assetItem!);

        const openTerminalBtn = screen.getByTestId('open-terminal-AAPL');
        fireEvent.click(openTerminalBtn);

        expect(await screen.findByTestId('terminal-view', undefined, { timeout: 5000 })).toBeInTheDocument();
        expect(screen.getByTestId('terminal-active-symbol')).toHaveTextContent('AAPL');
        expect(document.querySelector('.balance-section')).toBeNull();
        expect(screen.getByTestId('privacy-toggle')).toBeInTheDocument();
    });

    it('opens Terminal directly when clicking asset card unit price and does not open legacy chart modal', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        localStorage.setItem('app_language', 'en');
        const mockAssets = [
            { id: 1, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 185, cost: 150, type: 'stock', source: 'manual' }
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            if (key.includes('exchangeConfigs')) return [];
            return mockAssets;
        });
        vi.spyOn(priceService, 'fetchHistory').mockResolvedValue([
            { time: 1795132800, open: 180, high: 188, low: 179, close: 185, volume: 10000 },
        ]);

        render(<App />);

        fireEvent.click(screen.getByTestId('open-terminal-price-AAPL'));

        expect(await screen.findByTestId('terminal-view', undefined, { timeout: 5000 })).toBeInTheDocument();
        expect(screen.getByTestId('terminal-active-symbol')).toHaveTextContent('AAPL');
        expect(document.querySelector('.chart-modal')).toBeNull();
        expect(document.querySelector('.tab-bar')).toBeNull();
        expect(document.querySelector('header.header')).toBeNull();

        fireEvent.click(screen.getByTestId('terminal-close-btn'));
        expect(screen.queryByTestId('terminal-view')).toBeNull();
        expect(document.querySelector('.tab-bar')).not.toBeNull();
        expect(screen.getByTestId('tab-assets')).toHaveClass('active');
    });

    it('silently refreshes open-market assets every 30s on Assets tab without exchange/history side effects and pauses in Terminal', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            // Monday 15:00 Asia/Taipei (02:00 AM America/New_York) -> TW closed, US closed, Crypto open
            vi.setSystemTime(new Date('2026-12-14T15:00:00+08:00'));

            localStorage.setItem('google_access_token', 'fake-token');
            localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
            localStorage.setItem('app_language', 'zh');
            const mockAssets = [
                { id: 1, symbol: '2330.TW', name: '台積電', market: 'TW', quantity: 1000, currentPrice: 1000, cost: 900, type: 'stock', source: 'manual' },
                { id: 2, symbol: 'BTC-USDT', name: 'Bitcoin', market: 'Crypto', quantity: 0.5, currentPrice: 80000, cost: 70000, type: 'crypto', source: 'manual' },
            ];
            vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
                const key = fn.toString();
                if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
                if (key.includes('history') || key.includes('History')) return [];
                if (key.includes('exchangeConfigs')) return [];
                return mockAssets;
            });
            vi.spyOn(db.assets, 'count').mockResolvedValue(0);
            vi.spyOn(db.assets, 'toArray').mockResolvedValue(mockAssets as any);
            const bulkSpy = vi.spyOn(db.assets, 'bulkUpdate').mockResolvedValue(undefined as any);
            const fetchPricesSpy = vi
                .spyOn(priceService, 'fetchPrices')
                .mockResolvedValue([{ symbol: 'BTC-USDT', price: 82500 }]);
            const syncExchangeSpy = vi.spyOn(exchangeService, 'syncBalances').mockResolvedValue([] as any);
            const snapshotSpy = vi.spyOn(historyService, 'saveDailySnapshot').mockResolvedValue(undefined as any);
            vi.spyOn(priceService, 'fetchHistory').mockResolvedValue([
                { time: 1795132800, open: 990, high: 1010, low: 985, close: 1005, volume: 10000 },
            ]);

            render(<App />);
            await act(async () => {
                await Promise.resolve();
            });

            // 30s tick refreshes only open Crypto asset silently
            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });

            expect(fetchPricesSpy).toHaveBeenCalledWith(['BTC-USDT']);
            expect(bulkSpy).toHaveBeenCalledWith([
                expect.objectContaining({
                    key: 2,
                    changes: expect.objectContaining({ currentPrice: 82500 }),
                }),
            ]);
            expect(syncExchangeSpy).not.toHaveBeenCalled();
            expect(snapshotSpy).not.toHaveBeenCalled();
            expect(screen.queryByText('正在更新行情...')).toBeNull();

            // Switching to Watchlist tab pauses Assets-tab silent polling
            fetchPricesSpy.mockClear();
            fireEvent.click(screen.getByTestId('tab-terminal'));
            expect(await screen.findByTestId('watchlist-view')).toBeInTheDocument();

            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });
            expect(fetchPricesSpy).not.toHaveBeenCalledWith(['BTC-USDT']);
        } finally {
            vi.restoreAllMocks();
            vi.useRealTimers();
        }
    });

    it('uses two-tier navigation: Terminal tab opens Watchlist keeping tab-bar visible, row click opens fullscreen TerminalView', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        const mockAssets = [
            { id: 1, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 185, cost: 150, type: 'stock', source: 'manual' },
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            if (key.includes('exchangeConfigs')) return [];
            return mockAssets;
        });
        vi.spyOn(priceService, 'fetchHistory').mockResolvedValue([
            { time: 1795132800, open: 180, high: 188, low: 179, close: 185, volume: 10000 },
        ]);

        render(<App />);

        // Click Terminal tab -> WatchlistView (tab-bar stays visible, no balance section)
        fireEvent.click(screen.getByTestId('tab-terminal'));
        expect(await screen.findByTestId('watchlist-view')).toBeInTheDocument();
        expect(screen.queryByTestId('terminal-view')).toBeNull();
        expect(document.querySelector('.tab-bar')).not.toBeNull();
        expect(document.querySelector('.balance-section')).toBeNull();

        // Click row -> fullscreen TerminalView (tab-bar hidden)
        fireEvent.click(screen.getByTestId('watchlist-row-AAPL'));
        expect(await screen.findByTestId('terminal-view', undefined, { timeout: 5000 })).toBeInTheDocument();
        expect(screen.getByTestId('terminal-active-symbol')).toHaveTextContent('AAPL');
        expect(document.querySelector('.tab-bar')).toBeNull();

        // Click close -> returns to WatchlistView with tab-bar restored
        fireEvent.click(screen.getByTestId('terminal-close-btn'));
        expect(screen.queryByTestId('terminal-view')).toBeNull();
        expect(await screen.findByTestId('watchlist-view')).toBeInTheDocument();
        expect(document.querySelector('.tab-bar')).not.toBeNull();
    });

    it('displays US extended-hours badge on Assets list without distorting regular totalBalance', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            // Monday 22:00 Asia/Taipei = 09:00 AM America/New_York (US pre-market active)
            vi.setSystemTime(new Date('2026-12-14T22:00:00+08:00'));

            localStorage.setItem('google_access_token', 'fake-token');
            localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
            localStorage.setItem('app_language', 'zh');
            const mockAssets = [
                { id: 1, symbol: 'NVDA', name: 'NVIDIA Corp', market: 'US', quantity: 10, currentPrice: 127.53, cost: 120, type: 'stock', source: 'manual' },
            ];
            vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
                const key = fn.toString();
                if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
                if (key.includes('history') || key.includes('History')) return [];
                if (key.includes('exchangeConfigs')) return [];
                return mockAssets;
            });
            vi.spyOn(db.assets, 'count').mockResolvedValue(0);
            vi.spyOn(db.assets, 'toArray').mockResolvedValue(mockAssets as any);
            vi.spyOn(priceService, 'fetchPrices').mockResolvedValue([
                {
                    symbol: 'NVDA',
                    price: 127.53,
                    extendedHours: {
                        session: 'pre',
                        price: 127.38,
                        change: -0.15,
                        changePercent: -0.12,
                    },
                },
            ]);

            render(<App />);
            await act(async () => {
                await Promise.resolve();
            });

            // 10 * 127.53 * 32.5 = 41,447.25
            expect(screen.getByTestId('total-balance')).toHaveTextContent('41,447.25');

            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });

            const extQuote = screen.getByTestId('asset-ext-quote-NVDA');
            expect(extQuote).toHaveTextContent('盤前');
            expect(extQuote).toHaveTextContent('$127.38');
            expect(extQuote).toHaveTextContent('(-0.12%)');
            // Total balance must stay tied to regular price, not pre-market price
            expect(screen.getByTestId('total-balance')).toHaveTextContent('41,447.25');
        } finally {
            vi.restoreAllMocks();
            vi.useRealTimers();
        }
    });

    it('streams live quotes in memory on Assets tab without spamming Dexie, isolates pre-market ticks, and toggles pause/resume', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            // Monday 22:30 Asia/Taipei = 09:30 AM America/New_York (US market regular hours open)
            vi.setSystemTime(new Date('2026-12-14T22:30:00+08:00'));

            localStorage.setItem('google_access_token', 'fake-token');
            localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
            localStorage.setItem('app_language', 'zh');
            const mockAssets = [
                { id: 1, symbol: 'NVDA', name: 'NVIDIA Corp', market: 'US', quantity: 10, currentPrice: 120, cost: 100, type: 'stock', source: 'manual' },
            ];
            vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
                const key = fn.toString();
                if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
                if (key.includes('history') || key.includes('History')) return [];
                if (key.includes('exchangeConfigs')) return [];
                return mockAssets;
            });
            vi.spyOn(db.assets, 'count').mockResolvedValue(0);
            vi.spyOn(db.assets, 'toArray').mockResolvedValue(mockAssets as any);
            const bulkSpy = vi.spyOn(db.assets, 'bulkUpdate').mockResolvedValue(undefined as any);
            const updateSpy = vi.spyOn(db.assets, 'update').mockResolvedValue(1 as any);

            let streamCallbacks: any = null;
            const closeSpy = vi.fn();
            vi.mocked(subscribeMultiLiveQuotes).mockImplementation((_syms, callbacks: any) => {
                streamCallbacks = callbacks;
                callbacks.onStateChange('live', 'yahoo-ws');
                return { close: closeSpy };
            });

            render(<App />);
            await act(async () => {
                await Promise.resolve();
            });

            // Initial regular balance: 10 * 120 * 32.5 = 39,000
            expect(screen.getByTestId('total-balance')).toHaveTextContent('39,000');
            const togglePill = screen.getByTestId('assets-live-toggle');
            expect(togglePill).toHaveTextContent('即時');

            // Push regular live tick -> updates volatile state & UI without writing to Dexie
            await act(async () => {
                streamCallbacks.onTick({
                    symbol: 'NVDA',
                    price: 130,
                    timestampMs: Date.now(),
                    session: 'regular',
                    source: 'yahoo-ws',
                });
                await vi.advanceTimersByTimeAsync(600);
            });

            // 10 * 130 * 32.5 = 42,250
            expect(screen.getByTestId('total-balance')).toHaveTextContent('42,250');
            expect(bulkSpy).not.toHaveBeenCalled();
            expect(updateSpy).not.toHaveBeenCalled();

            // Push US pre-market tick -> shows pre-market badge, leaves regular totalBalance untouched
            await act(async () => {
                streamCallbacks.onTick({
                    symbol: 'NVDA',
                    price: 135,
                    change: 5,
                    changePercent: 3.85,
                    timestampMs: Date.now() + 1000,
                    session: 'pre',
                    source: 'yahoo-ws',
                });
                await vi.advanceTimersByTimeAsync(600);
            });

            const extQuote = screen.getByTestId('asset-ext-quote-NVDA');
            expect(extQuote).toHaveTextContent('盤前');
            expect(extQuote).toHaveTextContent('$135.00');
            expect(screen.getByTestId('total-balance')).toHaveTextContent('42,250');

            // Push US overnight tick -> shows 夜盤 label + purple moon icon, leaves regular totalBalance untouched
            await act(async () => {
                streamCallbacks.onTick({
                    symbol: 'NVDA',
                    price: 136.5,
                    change: 6.5,
                    changePercent: 5.0,
                    timestampMs: Date.now() + 2000,
                    session: 'overnight',
                    source: 'yahoo-ws',
                });
                await vi.advanceTimersByTimeAsync(600);
            });

            expect(extQuote).toHaveTextContent('夜盤');
            expect(extQuote).toHaveTextContent('$136.50');
            expect(extQuote.querySelector('.ext-session-icon.overnight')).not.toBeNull();
            expect(screen.getByTestId('total-balance')).toHaveTextContent('42,250');

            // Toggle pause -> closes stream and shows paused label
            const callsBeforePause = vi.mocked(subscribeMultiLiveQuotes).mock.calls.length;
            fireEvent.click(screen.getByTestId('assets-live-toggle'));
            expect(closeSpy).toHaveBeenCalled();
            expect(screen.getByTestId('assets-live-toggle')).toHaveTextContent('暫停');

            // Toggle resume -> re-subscribes cleanly
            fireEvent.click(screen.getByTestId('assets-live-toggle'));
            expect(vi.mocked(subscribeMultiLiveQuotes).mock.calls.length).toBe(callsBeforePause + 1);
            expect(screen.getByTestId('assets-live-toggle')).toHaveTextContent('即時');
        } finally {
            vi.restoreAllMocks();
            vi.useRealTimers();
        }
    });

    it('runs exchange sync, exchange rate fetch, and price fetch concurrently during manual refresh', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        const mockAssets = [
            { id: 1, symbol: 'NVDA', name: 'NVIDIA Corp', market: 'US', quantity: 2, currentPrice: 120, cost: 100, type: 'stock', source: 'manual' },
        ];
        const mockExchanges = [
            { id: 1, exchangeName: 'pionex', apiKey: 'pk', apiSecret: 'ps' },
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            if (key.includes('exchangeConfigs')) return mockExchanges;
            return mockAssets;
        });
        vi.spyOn(db.assets, 'count').mockResolvedValue(0);
        vi.spyOn(db.exchangeConfigs, 'toArray').mockResolvedValue(mockExchanges as any);
        vi.spyOn(db.assets, 'toArray').mockResolvedValue(mockAssets as any);
        const bulkSpy = vi.spyOn(db.assets, 'bulkUpdate').mockResolvedValue(undefined as any);
        vi.spyOn(historyService, 'saveDailySnapshot').mockResolvedValue(undefined as any);

        let resolveSync: any;
        let resolveRate: any;
        let resolvePrices: any;
        const syncPromise = new Promise(r => { resolveSync = r; });
        const ratePromise = new Promise<number>(r => { resolveRate = r; });
        const pricesPromise = new Promise<any[]>(r => { resolvePrices = r; });

        const syncSpy = vi.spyOn(exchangeService, 'syncBalances').mockReturnValue(syncPromise as any);
        const rateSpy = vi.spyOn(priceService, 'fetchExchangeRate').mockReturnValue(ratePromise);
        const pricesSpy = vi.spyOn(priceService, 'fetchPrices').mockReturnValue(pricesPromise);

        render(<App />);
        await act(async () => {
            await Promise.resolve();
        });

        // Clear initial mount fetchExchangeRate call
        rateSpy.mockClear();

        const refreshBtn = document.querySelector('[data-hint="更新市價"]') as HTMLButtonElement;
        expect(refreshBtn).not.toBeNull();
        fireEvent.click(refreshBtn);

        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });

        // All three network operations must be initiated concurrently before any settles
        expect(syncSpy).toHaveBeenCalledTimes(1);
        expect(rateSpy).toHaveBeenCalledTimes(1);
        expect(pricesSpy).toHaveBeenCalledWith(['NVDA']);

        await act(async () => {
            resolveSync({ success: true, count: 0 });
            resolveRate(31.8);
            resolvePrices([{ symbol: 'NVDA', price: 140 }]);
            await Promise.all([syncPromise, ratePromise, pricesPromise]);
        });

        expect(bulkSpy).toHaveBeenCalledWith([
            expect.objectContaining({
                key: 1,
                changes: expect.objectContaining({ currentPrice: 140 }),
            }),
        ]);
    });

    it('calculates TWD-unified portfolio weight percentages and filters by market chips while preserving total-portfolio weights', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        const rateSpy = vi.spyOn(priceService, 'fetchExchangeRate').mockResolvedValue(32.5);
        try {
            // Total TWD = 1,000,000 + (100 * 100 * 32.5 = 325,000) + (0.1 * 50,000 * 32.5 = 162,500) = 1,487,500
            // 2330: 67.2%, NVDA: 21.8%, BTC: 10.9%
            const mockAssets = [
                { id: 1, symbol: '2330', name: 'TSMC', market: 'TW', quantity: 1000, currentPrice: 1000, cost: 800, type: 'stock', source: 'manual' },
                { id: 2, symbol: 'NVDA', name: 'NVIDIA', market: 'US', quantity: 100, currentPrice: 100, cost: 50, type: 'stock', source: 'manual' },
                { id: 3, symbol: 'BTC', name: 'Bitcoin', market: 'Crypto', quantity: 0.1, currentPrice: 50000, cost: 40000, type: 'crypto', source: 'manual' },
            ];
            vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
                const key = fn.toString();
                if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
                if (key.includes('history') || key.includes('History')) return [];
                if (key.includes('exchangeConfigs')) return [];
                return mockAssets;
            });

            render(<App />);
            await act(async () => {
                await Promise.resolve();
            });

            expect(screen.getByTestId('asset-weight-2330')).toHaveTextContent('67.2%');
            expect(screen.getByTestId('asset-weight-NVDA')).toHaveTextContent('21.8%');
            expect(screen.getByTestId('asset-weight-BTC')).toHaveTextContent('10.9%');

            expect(screen.getByTestId('market-chip-TW')).toHaveTextContent('67.2%');
            expect(screen.getByTestId('market-chip-US')).toHaveTextContent('21.8%');
            expect(screen.getByTestId('market-chip-Crypto')).toHaveTextContent('10.9%');

            // Filter to US -> only NVDA remains, yet weight % stays based on total portfolio (21.8%)
            fireEvent.click(screen.getByTestId('market-chip-US'));
            expect(document.querySelectorAll('.asset-item').length).toBe(1);
            expect(screen.getByTestId('asset-weight-NVDA')).toHaveTextContent('21.8%');
            expect(screen.getByTestId('alloc-segment-TW').className).toContain('dimmed');
            expect(screen.getByTestId('alloc-segment-US').className).not.toContain('dimmed');

            // Filter to TW, then Crypto, then back to All
            fireEvent.click(screen.getByTestId('market-chip-TW'));
            expect(document.querySelector('.asset-item')?.getAttribute('data-symbol')).toBe('2330');

            fireEvent.click(screen.getByTestId('market-chip-Crypto'));
            expect(document.querySelector('.asset-item')?.getAttribute('data-symbol')).toBe('BTC');

            fireEvent.click(screen.getByTestId('market-chip-all'));
            expect(document.querySelectorAll('.asset-item').length).toBe(3);
        } finally {
            rateSpy.mockRestore();
        }
    });

    it('keeps holding weight %, return %, and unit price visible when Privacy Mode masks dollar values', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        const rateSpy = vi.spyOn(priceService, 'fetchExchangeRate').mockResolvedValue(32.5);
        try {
            const mockAssets = [
                { id: 1, symbol: '2330', name: 'TSMC', market: 'TW', quantity: 1000, currentPrice: 1000, cost: 800, type: 'stock', source: 'manual' },
                { id: 2, symbol: 'NVDA', name: 'NVIDIA', market: 'US', quantity: 100, currentPrice: 100, cost: 50, type: 'stock', source: 'manual' },
            ];
            vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
                const key = fn.toString();
                if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
                if (key.includes('history') || key.includes('History')) return [];
                if (key.includes('exchangeConfigs')) return [];
                return mockAssets;
            });

            render(<App />);
            await act(async () => {
                await Promise.resolve();
            });

            fireEvent.click(screen.getByTestId('privacy-toggle'));

            expect(screen.getByTestId('total-balance').textContent).toBe('****');
            const nvdaCard = document.querySelector('.asset-item[data-symbol="NVDA"]')!;
            expect(nvdaCard.querySelector('.asset-price')?.textContent).toContain('****');
            expect(nvdaCard.querySelector('.asset-profit-inline')?.textContent).toContain('****');
            expect(nvdaCard.querySelector('.asset-profit-inline')?.textContent).toContain('(+100.0%)');
            expect(screen.getByTestId('asset-weight-NVDA')).toHaveTextContent('24.5%');
            expect(screen.getByTestId('open-terminal-price-NVDA')).toHaveTextContent('$100');
        } finally {
            rateSpy.mockRestore();
        }
    });

    it('reorders holding cards when switching sort pills (weight -> return % -> P&L TWD)', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        localStorage.removeItem('assets_sort_mode');
        // 2330: value=1,000,000 TWD, profit=+200,000 TWD (+25%)
        // NVDA: value=325,000 TWD, profit=+162,500 TWD (+100%)
        // BTC:  value=487,500 TWD, profit=+292,500 TWD (+150%) -> wait make profitTwd distinct across all 3:
        //   2330: value=1,000,000 TWD, cost=900,000 -> profit=+100,000 TWD (+11.1%)
        //   NVDA: value=325,000 TWD, cost=162,500 -> profit=+162,500 TWD (+100.0%)
        //   BTC:  value=487,500 TWD, cost=260,000 -> profit=+227,500 TWD (+87.5%)
        // Weight order: 2330 (1M) > BTC (487.5k) > NVDA (325k)
        // Return % order: NVDA (100%) > BTC (87.5%) > 2330 (11.1%)
        // P&L TWD order: BTC (+227.5k) > NVDA (+162.5k) > 2330 (+100k)
        const mockAssets = [
            { id: 1, symbol: '2330', name: 'TSMC', market: 'TW', quantity: 1000, currentPrice: 1000, cost: 900, type: 'stock', source: 'manual' },
            { id: 2, symbol: 'NVDA', name: 'NVIDIA', market: 'US', quantity: 100, currentPrice: 100, cost: 50, type: 'stock', source: 'manual' },
            { id: 3, symbol: 'BTC', name: 'Bitcoin', market: 'Crypto', quantity: 0.3, currentPrice: 50000, cost: 26666.6666667, type: 'crypto', source: 'manual' },
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            if (key.includes('exchangeConfigs')) return [];
            return mockAssets;
        });

        render(<App />);
        await act(async () => {
            await Promise.resolve();
        });

        const getOrder = () => Array.from(document.querySelectorAll('.asset-item')).map(el => el.getAttribute('data-symbol'));

        expect(getOrder()).toEqual(['2330', 'BTC', 'NVDA']);

        fireEvent.click(screen.getByTestId('asset-sort-profitPct'));
        expect(getOrder()).toEqual(['NVDA', 'BTC', '2330']);

        fireEvent.click(screen.getByTestId('asset-sort-profitValue'));
        expect(getOrder()).toEqual(['BTC', 'NVDA', '2330']);
    });

    it('hides delete symbol button while collapsed and supports 2-step delete inside the expanded drawer', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Test User', email: 'test@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        const mockAssets = [
            { id: 7, symbol: 'AAPL', name: 'Apple', market: 'US', quantity: 10, currentPrice: 185, cost: 150, type: 'stock', source: 'manual' },
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            if (key.includes('exchangeConfigs')) return [];
            return mockAssets;
        });
        const equalsMock = vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue(mockAssets),
        });
        const whereSpy = vi.spyOn(db.assets, 'where').mockReturnValue({ equals: equalsMock } as any);
        const deleteSpy = vi.spyOn(db.assets, 'delete').mockResolvedValue(undefined as any);

        render(<App />);
        await act(async () => {
            await Promise.resolve();
        });

        // Collapsed -> delete button must NOT exist in the DOM
        expect(screen.queryByTestId('delete-symbol-AAPL')).toBeNull();

        // Expand card -> delete button appears inside drawer
        fireEvent.click(document.querySelector('.asset-item[data-symbol="AAPL"]')!);
        const deleteBtn = screen.getByTestId('delete-symbol-AAPL');
        expect(deleteBtn).toBeInTheDocument();

        // First click enters confirm mode without deleting
        await act(async () => {
            fireEvent.click(deleteBtn);
        });
        expect(deleteBtn.className).toContain('confirm-mode');
        expect(deleteSpy).not.toHaveBeenCalled();

        // Second click executes deletion
        fireEvent.click(deleteBtn);
        await waitFor(() => {
            expect(whereSpy).toHaveBeenCalledWith('symbol');
            expect(equalsMock).toHaveBeenCalledWith('AAPL');
            expect(deleteSpy).toHaveBeenCalledWith(7);
        });
        whereSpy.mockRestore();
        deleteSpy.mockRestore();
    });

    it('opens the header overflow menu with FX rate, backup/restore, guide, and logout and closes on Escape', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Alice', email: 'alice@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        vi.mocked(useLiveQuery).mockReturnValue([]);

        render(<App />);
        await act(async () => {
            await Promise.resolve();
        });

        expect(screen.queryByTestId('header-more-menu')).toBeNull();

        fireEvent.click(screen.getByTestId('header-more-btn'));
        const menu = screen.getByTestId('header-more-menu');
        expect(menu).toHaveTextContent('Alice');
        expect(menu).toHaveTextContent('USD/TWD');
        expect(menu).toHaveTextContent('備份資料至雲端');
        expect(menu).toHaveTextContent('從雲端還原資料');
        expect(screen.getByTestId('guide-btn')).toBeInTheDocument();
        expect(screen.getByTestId('header-logout-btn')).toBeInTheDocument();

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByTestId('header-more-menu')).toBeNull();
    });

    it('toggles between warm charcoal dark and warm paper light themes, persists to localStorage, and syncs theme-color meta', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'Theme Tester', email: 'theme@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        vi.mocked(useLiveQuery).mockReturnValue([]);

        let createdMeta = false;
        let themeColorMeta = document.querySelector('meta[name="theme-color"]');
        if (!themeColorMeta) {
            themeColorMeta = document.createElement('meta');
            themeColorMeta.setAttribute('name', 'theme-color');
            themeColorMeta.setAttribute('content', '#0c0c0e');
            document.head.appendChild(themeColorMeta);
            createdMeta = true;
        }

        try {
            render(<App />);
            await act(async () => {
                await Promise.resolve();
            });

            expect(document.documentElement.dataset.theme).toBe('dark');
            expect(themeColorMeta.getAttribute('content')).toBe('#0c0c0e');

            fireEvent.click(screen.getByTestId('header-more-btn'));
            const toggleToLight = screen.getByTestId('theme-toggle-btn');
            expect(toggleToLight).toHaveTextContent('切換至暖紙淺色');

            fireEvent.click(toggleToLight);
            expect(document.documentElement.dataset.theme).toBe('light');
            expect(localStorage.getItem('app_theme')).toBe('light');
            expect(themeColorMeta.getAttribute('content')).toBe('#f3efe6');
            expect(screen.queryByTestId('header-more-menu')).toBeNull();

            fireEvent.click(screen.getByTestId('header-more-btn'));
            const toggleToDark = screen.getByTestId('theme-toggle-btn');
            expect(toggleToDark).toHaveTextContent('切換至經典深黑');

            fireEvent.click(toggleToDark);
            expect(document.documentElement.dataset.theme).toBe('dark');
            expect(localStorage.getItem('app_theme')).toBe('dark');
            expect(themeColorMeta.getAttribute('content')).toBe('#0c0c0e');
        } finally {
            localStorage.removeItem('app_theme');
            document.documentElement.dataset.theme = 'dark';
            if (createdMeta) themeColorMeta.remove();
        }
    });

    it('computes portfolio and per-holding Today PnL, sorts by today change, and masks amounts in Privacy Mode', async () => {
        localStorage.setItem('google_access_token', 'fake-token');
        localStorage.setItem('user_profile', JSON.stringify({ name: 'PnL Tester', email: 'pnl@example.com', picture: '' }));
        localStorage.setItem('app_language', 'zh');
        const mockAssets = [
            { id: 1, symbol: '2330.TW', name: '台積電', market: 'TW', quantity: 100, currentPrice: 1000, cost: 900, type: 'stock', source: 'manual' },
            { id: 2, symbol: 'NVDA', name: 'NVIDIA', market: 'US', quantity: 10, currentPrice: 100, cost: 80, type: 'stock', source: 'manual' },
        ];
        vi.mocked(useLiveQuery).mockImplementation((fn: any) => {
            const key = fn.toString();
            if (key.includes('sellRecords') || key.includes('SellRecord')) return [];
            if (key.includes('history') || key.includes('History')) return [];
            if (key.includes('exchangeConfigs')) return [];
            return mockAssets;
        });
        const fxSpy = vi.spyOn(priceService, 'fetchExchangeRate').mockResolvedValue(30);
        const pricesSpy = vi.spyOn(priceService, 'fetchPrices').mockResolvedValue([
            { symbol: '2330.TW', price: 1000, previousClose: 1020 }, // -20 * 100 = -2,000 TWD (-1.96%)
            {
                symbol: 'NVDA',
                price: 100,
                previousClose: 95, // +5 * 10 = +50 USD = +1,500 TWD (+5.26%)
                extendedHours: { session: 'overnight', price: 102.5, change: 2.5, changePercent: 2.5 },
            },
        ]);
        const countSpy = vi.spyOn(db.assets, 'count').mockResolvedValue(mockAssets.length);
        const toArraySpy = vi.spyOn(db.assets, 'toArray').mockResolvedValue(mockAssets as any);
        const configsSpy = vi.spyOn(db.exchangeConfigs, 'toArray').mockResolvedValue([]);
        const bulkUpdateSpy = vi.spyOn(db.assets, 'bulkUpdate').mockResolvedValue(undefined as any);
        const snapshotSpy = vi.spyOn(historyService, 'saveDailySnapshot').mockResolvedValue(undefined as any);

        try {
            render(<App />);
            await waitFor(() => {
                expect(screen.getByTestId('daily-pnl-row')).toBeInTheDocument();
            });

            // Net daily PnL = -2,000 + 1,500 = -500 TWD; total = 100,000 + 30,000 = 130,000; prev = 130,500 -> -0.38%
            const dailyVal = screen.getByTestId('daily-pnl-value');
            expect(dailyVal).toHaveTextContent('-$500');
            expect(dailyVal).toHaveTextContent('-0.38%');
            expect(dailyVal.className).toContain('negative');

            expect(screen.getByTestId('asset-day-pnl-2330.TW')).toHaveTextContent('-$2,000');
            expect(screen.getByTestId('asset-day-pnl-NVDA')).toHaveTextContent('+$50');
            const nvdaExt = screen.getByTestId('asset-ext-quote-NVDA');
            expect(nvdaExt).toHaveTextContent('夜盤');
            expect(nvdaExt).toHaveTextContent('$102.50');
            expect(nvdaExt).toHaveTextContent('(+2.50%)');

            // Sort by Today ↓ -> NVDA (+5.26%) before 2330.TW (-1.96%)
            fireEvent.click(screen.getByTestId('asset-sort-dayChangePct'));
            const orderedSymbols = Array.from(document.querySelectorAll('.asset-item[data-symbol]'))
                .map((el) => el.getAttribute('data-symbol'));
            expect(orderedSymbols).toEqual(['NVDA', '2330.TW']);

            // Privacy Mode masks dollar amount while preserving %
            fireEvent.click(screen.getByTestId('privacy-toggle'));
            expect(screen.getByTestId('daily-pnl-value')).toHaveTextContent('**** (-0.38%)');
            expect(screen.getByTestId('asset-day-pnl-NVDA')).toHaveTextContent('**** (+5.26%)');
        } finally {
            localStorage.removeItem('assets_prev_close_v1');
            countSpy.mockRestore();
            fxSpy.mockRestore();
            pricesSpy.mockRestore();
            toArraySpy.mockRestore();
            configsSpy.mockRestore();
            bulkUpdateSpy.mockRestore();
            snapshotSpy.mockRestore();
        }
    });
});
