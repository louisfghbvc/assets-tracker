import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    clearTerminalCache,
    DEFAULT_TERMINAL_PREFS,
    DEFAULT_WATCHLIST,
    fetchLatestTerminalQuote,
    fetchLatestTerminalQuoteDetails,
    fetchTerminalCandles,
    fetchTerminalDividends,
    getFetchRangeForTimeframe,
    getVisibleBarCount,
    inferTerminalMarket,
    isIntradayTimeframe,
    loadTerminalPreferences,
    loadWatchlist,
    normalizeTerminalSymbol,
    patchBarsWithLivePrice,
    sanitizeCandles,
    saveTerminalPreferences,
    saveWatchlist,
    searchTerminalSymbols,
    symbolsMatch,
    TERMINAL_PREFS_KEY,
    TERMINAL_WATCHLIST_KEY,
    updateCachedTerminalPrice,
} from '../terminalData';
import { priceService } from '../price';
import * as proxyModule from '../proxy';
import { searchService } from '../search';

describe('terminalData', () => {
    beforeEach(() => {
        clearTerminalCache();
        localStorage.clear();
        vi.restoreAllMocks();
    });

    describe('normalizeTerminalSymbol', () => {
        it('folds full-width ASCII characters and normalizes index aliases', () => {
            expect(normalizeTerminalSymbol('　ｔｘｆ ')).toBe('^TWII');
            expect(normalizeTerminalSymbol('spx')).toBe('^GSPC');
            expect(normalizeTerminalSymbol('ndx')).toBe('^IXIC');
            expect(normalizeTerminalSymbol('vix')).toBe('^VIX');
        });

        it('normalizes Taiwan exchange prefixes while keeping bare numeric codes for probing', () => {
            expect(normalizeTerminalSymbol('TW:2330')).toBe('2330.TW');
            expect(normalizeTerminalSymbol('twse : 00631l')).toBe('00631L.TW');
            expect(normalizeTerminalSymbol('TWO:6488')).toBe('6488.TWO');
            expect(normalizeTerminalSymbol('otc:3293')).toBe('3293.TWO');
            expect(normalizeTerminalSymbol('2330')).toBe('2330');
            expect(normalizeTerminalSymbol('6488')).toBe('6488');
        });

        it('normalizes crypto pairs and bare tickers to -USD', () => {
            expect(normalizeTerminalSymbol('BTC-USDT')).toBe('BTC-USD');
            expect(normalizeTerminalSymbol('eth')).toBe('ETH-USD');
            expect(normalizeTerminalSymbol('SOL')).toBe('SOL-USD');
        });
    });

    describe('symbolsMatch & inferTerminalMarket', () => {
        it('matches holdings across BTC-USDT / BTC-USD and bare TW / .TW/.TWO suffixes', () => {
            expect(symbolsMatch('BTC-USDT', 'BTC-USD')).toBe(true);
            expect(symbolsMatch('btc', 'BTC-USD')).toBe(true);
            expect(symbolsMatch('2330', '2330.TW')).toBe(true);
            expect(symbolsMatch('6488', '6488.TWO')).toBe(true);
            expect(symbolsMatch('2330.TW', '2330.TWO')).toBe(false);
            expect(symbolsMatch('AAPL', 'NVDA')).toBe(false);
        });

        it('infers market types cleanly', () => {
            expect(inferTerminalMarket('^TWII')).toBe('Index');
            expect(inferTerminalMarket('2330.TW')).toBe('TW');
            expect(inferTerminalMarket('6488.TWO')).toBe('TW');
            expect(inferTerminalMarket('2330')).toBe('TW');
            expect(inferTerminalMarket('BTC-USD')).toBe('Crypto');
            expect(inferTerminalMarket('NVDA')).toBe('US');
        });
    });

    describe('sanitizeCandles & range helpers', () => {
        it('filters invalid bars, deduplicates same UTC date keeping latest, and sorts ascending', () => {
            const d1 = Math.floor(Date.UTC(2026, 0, 5) / 1000);
            const d2 = Math.floor(Date.UTC(2026, 0, 6) / 1000);

            const result = sanitizeCandles([
                { time: d2, open: 110, high: 115, low: 108, close: 112, volume: 500 },
                { time: d1, open: 100, high: 102, low: 99, close: 101, volume: 200 },
                { time: d1 + 3600, open: 100, high: 106, low: 98, close: 105, volume: 350 },
                { time: d2 + 86400, open: 0, high: 10, low: 10, close: 10, volume: 10 },
                { time: Number.NaN, open: 10, high: 12, low: 9, close: 11, volume: 10 },
            ]);

            expect(result).toHaveLength(2);
            expect(result[0].time).toBe('2026-01-05');
            expect(result[0].close).toBe(105);
            expect(result[1].time).toBe('2026-01-06');
            expect(result[1].close).toBe(112);
        });

        it('maps timeframes and ranges cleanly including intraday intervals', () => {
            expect(isIntradayTimeframe('5m')).toBe(true);
            expect(isIntradayTimeframe('60m')).toBe(true);
            expect(isIntradayTimeframe('1d')).toBe(false);

            expect(getFetchRangeForTimeframe('5m')).toBe('1mo');
            expect(getFetchRangeForTimeframe('15m')).toBe('1mo');
            expect(getFetchRangeForTimeframe('30m')).toBe('1mo');
            expect(getFetchRangeForTimeframe('60m')).toBe('6mo');
            expect(getFetchRangeForTimeframe('1d')).toBe('5y');
            expect(getFetchRangeForTimeframe('1wk')).toBe('5y');
            expect(getFetchRangeForTimeframe('1mo')).toBe('max');

            expect(getVisibleBarCount('5m', '3M')).toBeNull();
            expect(getVisibleBarCount('1d', '3M')).toBe(66);
            expect(getVisibleBarCount('1wk', '1Y')).toBe(52);
            expect(getVisibleBarCount('1mo', 'ALL')).toBeNull();
        });

        it('keeps epoch chartTime and deduplicates by timestamp for intraday timeframes', () => {
            const t1 = 1796950800;
            const t2 = 1796951100;
            const result = sanitizeCandles([
                { time: t2, open: 2010, high: 2020, low: 2005, close: 2015, volume: 400 },
                { time: t1, open: 2000, high: 2012, low: 1998, close: 2010, volume: 300 },
                { time: t1, open: 2000, high: 2014, low: 1999, close: 2011, volume: 350 },
            ], '5m');

            expect(result).toHaveLength(2);
            expect(result[0].chartTime).toBe(t1);
            expect(result[0].close).toBe(2011);
            expect(result[1].chartTime).toBe(t2);
            expect(result[0].time).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}$/);
        });
    });

    describe('fetchTerminalCandles', () => {
        it('probes .TW then falls back to .TWO for bare OTC codes like 6488', async () => {
            const sampleDay = Math.floor(Date.UTC(2026, 10, 20) / 1000);
            const spy = vi.spyOn(priceService, 'fetchHistory').mockImplementation(async (symbol: string) => {
                if (symbol === '6488.TW') return [];
                if (symbol === '6488.TWO') {
                    return [{ time: sampleDay, open: 380, high: 392, low: 378, close: 388, volume: 1200 }];
                }
                return [];
            });

            const res = await fetchTerminalCandles('6488', '1d');
            expect(res.resolvedSymbol).toBe('6488.TWO');
            expect(res.fromCache).toBe(false);
            expect(res.bars).toHaveLength(1);
            expect(spy).toHaveBeenCalledWith('6488.TW', '5y', '1d');
            expect(spy).toHaveBeenCalledWith('6488.TWO', '5y', '1d');
        });

        it('caches fetched bars within TTL and bypasses cache when forceRefresh is true', async () => {
            const sampleDay = Math.floor(Date.UTC(2026, 10, 20) / 1000);
            const spy = vi.spyOn(priceService, 'fetchHistory').mockResolvedValue([
                { time: sampleDay, open: 130, high: 138, low: 129, close: 136, volume: 9000 },
            ]);

            const first = await fetchTerminalCandles('NVDA', '1d');
            expect(first.fromCache).toBe(false);
            expect(spy).toHaveBeenCalledTimes(1);

            const second = await fetchTerminalCandles('NVDA', '1d');
            expect(second.fromCache).toBe(true);
            expect(second.bars).toHaveLength(1);
            expect(spy).toHaveBeenCalledTimes(1);

            const refreshed = await fetchTerminalCandles('NVDA', '1d', { forceRefresh: true });
            expect(refreshed.fromCache).toBe(false);
            expect(spy).toHaveBeenCalledTimes(2);
        });

        it('throws a descriptive error when no bars can be retrieved', async () => {
            vi.spyOn(priceService, 'fetchHistory').mockResolvedValue([]);
            await expect(fetchTerminalCandles('UNKNOWN_SYM', '1d')).rejects.toThrow(
                /No historical data found for UNKNOWN_SYM/,
            );
        });

        it('parses best-effort dividend events and degrades cleanly on failure', async () => {
            const divSpy = vi.spyOn(proxyModule, 'fetchViaProxy').mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    chart: {
                        result: [{
                            events: {
                                dividends: {
                                    '1760000000': { amount: 4.5, date: Math.floor(Date.UTC(2026, 8, 15) / 1000) },
                                },
                            },
                        }],
                    },
                }),
            } as unknown as Response);

            const events = await fetchTerminalDividends('2330.TW', '5y');
            expect(divSpy).toHaveBeenCalled();
            expect(events).toHaveLength(1);
            expect(events[0].time).toBe('2026-09-15');
            expect(events[0].amount).toBe(4.5);

            expect(await fetchTerminalDividends('^TWII', '5y')).toEqual([]);
        });
    });

    describe('localStorage persistence', () => {
        it('persists watchlist and preferences and handles corrupted JSON gracefully', () => {
            saveWatchlist([{ symbol: 'tsla', name: 'Tesla', market: 'US' }]);
            expect(loadWatchlist()).toEqual([{ symbol: 'TSLA', name: 'Tesla', market: 'US' }]);

            saveTerminalPreferences({
                timeframe: '1wk',
                range: '1Y',
                scaleMode: 'log',
                showCostLine: false,
                lastSymbol: 'nvda',
                autoRefresh: false,
            });
            expect(loadTerminalPreferences()).toEqual({
                timeframe: '1wk',
                range: '1Y',
                scaleMode: 'log',
                showCostLine: false,
                lastSymbol: 'NVDA',
                autoRefresh: false,
            });

            localStorage.setItem(TERMINAL_WATCHLIST_KEY, '{bad json');
            localStorage.setItem(TERMINAL_PREFS_KEY, 'not-an-object');
            expect(loadWatchlist()).toEqual(DEFAULT_WATCHLIST);
            expect(loadTerminalPreferences()).toEqual(DEFAULT_TERMINAL_PREFS);
        });
    });

    describe('silent live quote helpers', () => {
        it('patches only the last candle cleanly and preserves reference on no-op', () => {
            const bars = [
                { time: '2026-12-10', chartTime: '2026-12-10', timestamp: 1796860800, open: 100, high: 105, low: 98, close: 102, volume: 1000 },
                { time: '2026-12-11', chartTime: '2026-12-11', timestamp: 1796947200, open: 102, high: 106, low: 100, close: 104, volume: 1200 },
            ];

            expect(patchBarsWithLivePrice([], 105)).toEqual([]);
            expect(patchBarsWithLivePrice(bars, 0)).toBe(bars);
            expect(patchBarsWithLivePrice(bars, 104)).toBe(bars);

            const raised = patchBarsWithLivePrice(bars, 109);
            expect(raised[0]).toBe(bars[0]);
            expect(raised[1]).toEqual({ ...bars[1], close: 109, high: 109, low: 100 });

            const dipped = patchBarsWithLivePrice(bars, 97);
            expect(dipped[1]).toEqual({ ...bars[1], close: 97, high: 106, low: 97 });
        });

        it('fetches latest quote via priceService safely and updates cached series', async () => {
            vi.spyOn(priceService, 'fetchHistory').mockResolvedValue([
                { time: Math.floor(Date.UTC(2026, 11, 10) / 1000), open: 100, high: 105, low: 98, close: 102, volume: 1000 },
            ]);
            await fetchTerminalCandles('2330.TW', '1d');

            vi.spyOn(priceService, 'fetchPrices').mockResolvedValueOnce([{
                symbol: '2330.TW',
                price: 112,
                extendedHours: { session: 'pre', price: 113.5, change: 1.5, changePercent: 1.34 },
            }]);
            const details = await fetchLatestTerminalQuoteDetails('2330.TW');
            expect(details).toEqual({
                price: 112,
                extendedHours: { session: 'pre', price: 113.5, change: 1.5, changePercent: 1.34 },
            });

            vi.spyOn(priceService, 'fetchPrices').mockResolvedValueOnce([{ symbol: '2330.TW', price: 112 }]);
            const quote = await fetchLatestTerminalQuote('2330.TW');
            expect(quote).toBe(112);

            updateCachedTerminalPrice('2330.TW', '1d', 112);
            const cachedAfterPatch = await fetchTerminalCandles('2330.TW', '1d');
            expect(cachedAfterPatch.fromCache).toBe(true);
            expect(cachedAfterPatch.bars[0].close).toBe(112);
            expect(cachedAfterPatch.bars[0].high).toBe(112);

            vi.spyOn(priceService, 'fetchPrices').mockRejectedValueOnce(new Error('network error'));
            expect(await fetchLatestTerminalQuote('2330.TW')).toBeNull();
        });
    });

    describe('searchTerminalSymbols', () => {
        it('returns US stock NVDA when searching Chinese alias 輝達', async () => {
            vi.spyOn(proxyModule, 'fetchViaProxy').mockResolvedValue(null);
            vi.spyOn(searchService, 'searchTW').mockResolvedValue([]);
            vi.spyOn(searchService, 'searchTPEx').mockResolvedValue([]);
            vi.spyOn(searchService, 'searchYahoo').mockResolvedValue([]);

            const results = await searchTerminalSymbols('輝達');
            expect(results[0]?.symbol).toBe('NVDA');
            expect(results[0]?.market).toBe('US');
            expect(results[0]?.name).toContain('輝達');
        });

        it('still queries TWSE and TPEx for 台積電 even when Yahoo returns a hit', async () => {
            vi.spyOn(proxyModule, 'fetchViaProxy').mockResolvedValue({
                json: async () => ({
                    quotes: [{ symbol: 'TSM', shortname: 'Taiwan Semiconductor', quoteType: 'EQUITY' }],
                }),
            } as any);
            const twSpy = vi.spyOn(searchService, 'searchTW').mockResolvedValue([
                { symbol: '2330.TW', name: '台積電', market: 'TW', type: 'stock' },
            ]);
            const tpexSpy = vi.spyOn(searchService, 'searchTPEx').mockResolvedValue([]);

            const results = await searchTerminalSymbols('台積電');
            expect(twSpy).toHaveBeenCalledWith('台積電');
            expect(tpexSpy).toHaveBeenCalledWith('台積電');
            const symbols = results.map((r) => r.symbol);
            expect(symbols).toContain('2330.TW');
            expect(symbols).toContain('TSM');
        });
    });
});
