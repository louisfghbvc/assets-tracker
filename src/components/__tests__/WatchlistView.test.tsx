import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WatchlistView } from '../WatchlistView';
import type { TerminalHolding } from '../TerminalView';
import * as liveStream from '../../services/liveStream';
import * as terminalData from '../../services/terminalData';

const HOLDINGS: TerminalHolding[] = [
    { symbol: 'NVDA', name: 'NVIDIA Corporation', market: 'US', cost: 120, quantity: 15, currentPrice: 127.53 },
    { symbol: '2330.TW', name: '台積電', market: 'TW', cost: 900, quantity: 1000, currentPrice: 2010 },
];

describe('WatchlistView', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
        localStorage.setItem(
            terminalData.TERMINAL_WATCHLIST_KEY,
            JSON.stringify([
                { symbol: 'TSLA', name: 'Tesla, Inc.', market: 'US' },
                { symbol: '^TWII', name: 'TAIEX', market: 'Index' },
                { symbol: 'BTC-USD', name: 'Bitcoin', market: 'Crypto' },
            ]),
        );
        vi.spyOn(liveStream, 'subscribeMultiLiveQuotes').mockImplementation((_syms, callbacks) => {
            callbacks.onStateChange('fallback', 'polling');
            return { close: vi.fn() };
        });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('renders high-density rows without exposing share quantities, costs, or total values', async () => {
        vi.spyOn(terminalData, 'fetchWatchlistQuotes').mockResolvedValue({
            NVDA: { symbol: 'NVDA', price: 127.98, previousClose: 127.53, change: 0.45, changePercent: 0.35, updatedAt: Date.now() },
            '2330.TW': { symbol: '2330.TW', price: 2050, previousClose: 2010, change: 40, changePercent: 1.99, updatedAt: Date.now() },
            TSLA: { symbol: 'TSLA', price: 365, previousClose: 349.17, change: 15.83, changePercent: 4.53, updatedAt: Date.now() },
            '^TWII': { symbol: '^TWII', price: 23100, previousClose: 23000, change: 100, changePercent: 0.43, updatedAt: Date.now() },
            'BTC-USD': { symbol: 'BTC-USD', price: 47200, previousClose: 48000, change: -800, changePercent: -1.67, updatedAt: Date.now() },
        });

        render(<WatchlistView holdings={HOLDINGS} language="zh" onSelectSymbol={vi.fn()} />);

        await waitFor(() => expect(screen.getByTestId('watchlist-delta-TSLA')).toBeInTheDocument());

        const nvdaRow = screen.getByTestId('watchlist-row-NVDA');
        expect(nvdaRow).toHaveTextContent('NVDA');
        expect(nvdaRow).toHaveTextContent('127.98');
        expect(nvdaRow).toHaveTextContent('+0.45 +0.35%');
        expect(nvdaRow.querySelector('.watchlist-holding-dot')).not.toBeNull();
        // Zero balance, share count, or average cost leaks
        expect(nvdaRow.textContent).not.toContain('1,912');
        expect(nvdaRow.textContent).not.toContain('120.00');

        const tslaRow = screen.getByTestId('watchlist-row-TSLA');
        expect(tslaRow.querySelector('.watchlist-holding-dot')).toBeNull();
    });

    it('updates live prices and US pre-market row without altering regular prices, and calls onSelectSymbol on click', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        // Monday 22:00 Asia/Taipei = 09:00 AM America/New_York (US pre-market active)
        vi.setSystemTime(new Date('2026-12-14T22:00:00+08:00'));

        let streamCallbacks: liveStream.LiveStreamCallbacks | null = null;
        vi.spyOn(liveStream, 'subscribeMultiLiveQuotes').mockImplementation((_syms, cb) => {
            streamCallbacks = cb;
            cb.onStateChange('live', 'yahoo-ws');
            return { close: vi.fn() };
        });

        vi.spyOn(terminalData, 'fetchWatchlistQuotes').mockResolvedValue({
            NVDA: { symbol: 'NVDA', price: 127.53, previousClose: 125.57, change: 1.96, changePercent: 1.56, updatedAt: 1000 },
            TSLA: { symbol: 'TSLA', price: 349.17, previousClose: 347.87, change: 1.3, changePercent: 0.37, updatedAt: 1000 },
            'BTC-USD': { symbol: 'BTC-USD', price: 47000, previousClose: 46500, change: 500, changePercent: 1.08, updatedAt: 1000 },
        });

        const onSelect = vi.fn();
        render(<WatchlistView holdings={HOLDINGS} language="zh" onSelectSymbol={onSelect} />);

        await waitFor(() => expect(screen.getByTestId('watchlist-delta-NVDA')).toBeInTheDocument());
        expect(screen.getByTestId('watchlist-live-toggle')).toHaveTextContent('即時');

        await act(async () => {
            streamCallbacks?.onTick({
                symbol: 'NVDA',
                price: 127.38,
                change: -0.15,
                changePercent: -0.12,
                timestampMs: Date.now(),
                session: 'pre',
                source: 'yahoo-ws',
            });
            streamCallbacks?.onTick({
                symbol: 'BTC-USD',
                price: 47550,
                change: 1050,
                changePercent: 2.26,
                timestampMs: Date.now(),
                session: 'regular',
                source: 'binance-ws',
            });
            await vi.advanceTimersByTimeAsync(300);
        });

        expect(screen.getByTestId('watchlist-price-NVDA')).toHaveTextContent('127.53');
        expect(screen.getByTestId('watchlist-ext-NVDA')).toHaveTextContent('127.38');
        expect(screen.getByTestId('watchlist-price-BTC-USD')).toHaveTextContent('47,550.0');

        // Overnight tick renders purple crescent moon (.ext-session-icon.overnight) without changing regular price
        await act(async () => {
            streamCallbacks?.onTick({
                symbol: 'NVDA',
                price: 128.45,
                change: 0.92,
                changePercent: 0.72,
                timestampMs: Date.now() + 1000,
                session: 'overnight',
                source: 'yahoo-ws',
            });
            await vi.advanceTimersByTimeAsync(300);
        });

        expect(screen.getByTestId('watchlist-price-NVDA')).toHaveTextContent('127.53');
        const nvdaExt = screen.getByTestId('watchlist-ext-NVDA');
        expect(nvdaExt).toHaveTextContent('128.45');
        expect(nvdaExt.querySelector('.ext-session-icon.overnight')).not.toBeNull();

        fireEvent.click(screen.getByTestId('watchlist-row-NVDA'));
        expect(onSelect).toHaveBeenCalledWith('NVDA');
    });

    it('filters by category, cycles sort order, toggles color scheme, and adds/removes watchlist items', async () => {
        vi.spyOn(terminalData, 'fetchWatchlistQuotes').mockResolvedValue({
            NVDA: { symbol: 'NVDA', price: 128, previousClose: 125, change: 3, changePercent: 2.4, updatedAt: Date.now() },
            '2330.TW': { symbol: '2330.TW', price: 2050, previousClose: 2010, change: 40, changePercent: 1.99, updatedAt: Date.now() },
            TSLA: { symbol: 'TSLA', price: 365, previousClose: 349.17, change: 15.83, changePercent: 4.53, updatedAt: Date.now() },
            '^TWII': { symbol: '^TWII', price: 23100, previousClose: 23000, change: 100, changePercent: 0.43, updatedAt: Date.now() },
            'BTC-USD': { symbol: 'BTC-USD', price: 47000, previousClose: 48000, change: -1000, changePercent: -2.08, updatedAt: Date.now() },
        });
        vi.spyOn(terminalData, 'searchTerminalSymbols').mockResolvedValue([
            { symbol: 'AAPL', name: 'Apple Inc.', market: 'US' },
        ]);

        render(<WatchlistView holdings={HOLDINGS} language="zh" onSelectSymbol={vi.fn()} />);
        await waitFor(() => expect(screen.getByTestId('watchlist-delta-TSLA')).toBeInTheDocument());

        // Filter: holdings
        fireEvent.click(screen.getByTestId('watchlist-filter-holdings'));
        expect(screen.getByTestId('watchlist-row-NVDA')).toBeInTheDocument();
        expect(screen.queryByTestId('watchlist-row-TSLA')).toBeNull();

        // Filter: index
        fireEvent.click(screen.getByTestId('watchlist-filter-index'));
        expect(screen.getByTestId('watchlist-row-^TWII')).toBeInTheDocument();
        expect(screen.queryByTestId('watchlist-row-NVDA')).toBeNull();

        // Filter: all + sort pctDesc then pctAsc
        fireEvent.click(screen.getByTestId('watchlist-filter-all'));
        fireEvent.click(screen.getByTestId('watchlist-sort-btn'));
        let rows = Array.from(document.querySelectorAll('.watchlist-row')).map((el) => el.getAttribute('data-testid'));
        expect(rows[0]).toBe('watchlist-row-TSLA');

        fireEvent.click(screen.getByTestId('watchlist-sort-btn'));
        rows = Array.from(document.querySelectorAll('.watchlist-row')).map((el) => el.getAttribute('data-testid'));
        expect(rows[0]).toBe('watchlist-row-BTC-USD');

        // Color scheme toggle
        const schemeBtn = screen.getByTestId('watchlist-scheme-btn');
        expect(schemeBtn).toHaveTextContent('台股');
        fireEvent.click(schemeBtn);
        expect(schemeBtn).toHaveTextContent('國際');
        expect(terminalData.loadMarketColorScheme()).toBe('intl');

        // Search modal add & remove
        fireEvent.click(screen.getByTestId('watchlist-search-btn'));
        expect(screen.getByTestId('watchlist-search-modal')).toBeInTheDocument();

        fireEvent.change(screen.getByTestId('watchlist-search-input'), { target: { value: 'AAPL' } });
        await waitFor(() => expect(screen.getByTestId('watchlist-add-AAPL')).toBeInTheDocument());
        fireEvent.click(screen.getByTestId('watchlist-add-AAPL'));
        expect(terminalData.loadWatchlist().some((w) => w.symbol === 'AAPL')).toBe(true);

        // Clear query -> remove saved TSLA
        fireEvent.change(screen.getByTestId('watchlist-search-input'), { target: { value: '' } });
        fireEvent.click(screen.getByTestId('watchlist-remove-TSLA'));
        expect(terminalData.loadWatchlist().some((w) => w.symbol === 'TSLA')).toBe(false);
    });

    it('creates, renames, collapses, drags across groups, and deletes groups without losing symbols', async () => {
        vi.spyOn(terminalData, 'fetchWatchlistQuotes').mockResolvedValue({
            NVDA: { symbol: 'NVDA', price: 128, previousClose: 125, change: 3, changePercent: 2.4, updatedAt: Date.now() },
            '2330.TW': { symbol: '2330.TW', price: 2050, previousClose: 2010, change: 40, changePercent: 1.99, updatedAt: Date.now() },
            TSLA: { symbol: 'TSLA', price: 365, previousClose: 349.17, change: 15.83, changePercent: 4.53, updatedAt: Date.now() },
            '^TWII': { symbol: '^TWII', price: 23100, previousClose: 23000, change: 100, changePercent: 0.43, updatedAt: Date.now() },
            'BTC-USD': { symbol: 'BTC-USD', price: 47000, previousClose: 48000, change: -1000, changePercent: -2.08, updatedAt: Date.now() },
        });

        render(<WatchlistView holdings={HOLDINGS} language="zh" onSelectSymbol={vi.fn()} />);
        await waitFor(() => expect(screen.getByTestId('watchlist-delta-TSLA')).toBeInTheDocument());

        // Enter organize mode and create group
        fireEvent.click(screen.getByTestId('watchlist-organize-btn'));
        expect(screen.getByTestId('watchlist-organize-bar')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('watchlist-add-group-btn'));
        fireEvent.change(screen.getByTestId('watchlist-new-group-input'), { target: { value: 'AI 核心' } });
        fireEvent.click(screen.getByTestId('watchlist-confirm-group-btn'));

        const groupSection = Array.from(document.querySelectorAll('.watchlist-section')).find(
            (el) => el.getAttribute('data-drop-group-id') !== '__ungrouped__',
        ) as HTMLElement;
        expect(groupSection).toBeDefined();
        const groupId = groupSection.getAttribute('data-drop-group-id')!;
        expect(groupSection).toHaveTextContent('AI 核心');

        // Rename group
        fireEvent.click(screen.getByTestId(`watchlist-group-rename-${groupId}`));
        const renameInput = screen.getByTestId('watchlist-rename-group-input');
        fireEvent.change(renameInput, { target: { value: 'AI 主力' } });
        fireEvent.submit(renameInput.closest('form')!);
        expect(screen.getByTestId(`watchlist-section-${groupId}`)).toHaveTextContent('AI 主力');

        // Move NVDA into AI 主力 via select dropdown
        fireEvent.change(screen.getByTestId('watchlist-move-group-NVDA'), { target: { value: groupId } });
        expect(screen.getByTestId(`watchlist-section-${groupId}`).querySelector('[data-testid="watchlist-row-NVDA"]')).not.toBeNull();

        // Drag TSLA into AI 主力 above NVDA using pointer events
        const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            const dropGroupId = this.getAttribute('data-drop-group-id');
            if (dropGroupId === groupId) {
                return { top: 100, bottom: 240, left: 0, right: 360, width: 360, height: 140, x: 0, y: 100, toJSON: () => ({}) } as DOMRect;
            }
            if (dropGroupId === '__ungrouped__') {
                return { top: 260, bottom: 500, left: 0, right: 360, width: 360, height: 240, x: 0, y: 260, toJSON: () => ({}) } as DOMRect;
            }
            const sym = this.getAttribute('data-drop-row-symbol');
            if (sym === 'NVDA') {
                return { top: 140, bottom: 200, left: 0, right: 360, width: 360, height: 60, x: 0, y: 140, toJSON: () => ({}) } as DOMRect;
            }
            if (sym === 'TSLA') {
                return { top: 280, bottom: 340, left: 0, right: 360, width: 360, height: 60, x: 0, y: 280, toJSON: () => ({}) } as DOMRect;
            }
            return { top: 360, bottom: 420, left: 0, right: 360, width: 360, height: 60, x: 0, y: 360, toJSON: () => ({}) } as DOMRect;
        });

        try {
            const tslaHandle = screen.getByTestId('watchlist-drag-handle-TSLA');
            fireEvent.pointerDown(tslaHandle, { clientY: 310, pointerId: 1 });
            fireEvent.pointerMove(window, { clientY: 130, pointerId: 1 });
            fireEvent.pointerUp(window, { clientY: 130, pointerId: 1 });
        } finally {
            rectSpy.mockRestore();
        }

        const aiRows = Array.from(
            screen.getByTestId(`watchlist-section-${groupId}`).querySelectorAll('.watchlist-row'),
        ).map((el) => el.getAttribute('data-testid'));
        expect(aiRows).toEqual(['watchlist-row-TSLA', 'watchlist-row-NVDA']);

        // Collapse and expand AI 主力
        fireEvent.click(screen.getByTestId(`watchlist-section-toggle-${groupId}`));
        expect(screen.getByTestId(`watchlist-section-${groupId}`).querySelector('[data-testid="watchlist-row-NVDA"]')).toBeNull();
        fireEvent.click(screen.getByTestId(`watchlist-section-toggle-${groupId}`));
        expect(screen.getByTestId(`watchlist-section-${groupId}`).querySelector('[data-testid="watchlist-row-NVDA"]')).not.toBeNull();

        // Delete AI 主力 -> symbols return safely to ungrouped list
        fireEvent.click(screen.getByTestId(`watchlist-group-delete-${groupId}`));
        expect(screen.getByTestId('watchlist-row-NVDA')).toBeInTheDocument();
        expect(screen.getByTestId('watchlist-row-TSLA')).toBeInTheDocument();

        const savedLayout = JSON.parse(localStorage.getItem('terminal_watchlist_layout_v1') || '{}');
        expect(savedLayout.groups).toEqual([]);
        expect(savedLayout.ungroupedOrder).toEqual(['TSLA', 'NVDA']);
    });
});
