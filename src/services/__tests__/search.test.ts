import { describe, it, expect, vi, beforeEach } from 'vitest';
import { searchService } from '../search';

describe('searchService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.unstubAllEnvs();
        globalThis.fetch = vi.fn();
    });

    it('should return empty results if query is empty', async () => {
        const results = await searchService.search('', 'TW');
        expect(results).toEqual([]);
    });

    it('should format TWSE results correctly', async () => {
        const mockResponse = {
            suggestions: ["2330 台積電", "2331 某股票"]
        };

        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify(mockResponse),
        });

        const results = await searchService.searchTW('2330');

        expect(results).toHaveLength(2);
        expect(results[0]).toEqual({
            symbol: '2330.TW',
            name: '台積電',
            market: 'TW',
            type: 'stock'
        });
    });

    it('should format TPEx results correctly', async () => {
        const mockResponse = {
            suggestions: [
                { data: ["3293 鈊象\t3293"], type: "上櫃公司" }
            ]
        };

        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify(mockResponse),
        });

        const results = await searchService.searchTPEx('3293');

        expect(results).toHaveLength(1);
        expect(results[0]).toEqual({
            symbol: '3293.TWO',
            name: '鈊象',
            market: 'TW',
            type: 'stock'
        });
    });

    it('should deduplicate results by symbol in main search', async () => {
        // Mock searchTW and searchTPEx results
        const twSpy = vi.spyOn(searchService, 'searchTW').mockResolvedValue([
            { symbol: '2330.TW', name: 'TSMC', market: 'TW', type: 'stock' }
        ]);
        const tpexSpy = vi.spyOn(searchService, 'searchTPEx').mockResolvedValue([]);
        const yahooSpy = vi.spyOn(searchService, 'searchYahoo').mockResolvedValue([
            { symbol: '2330.TW', name: 'TSMC Yahoo', market: 'TW', type: 'stock' }
        ]);

        const results = await searchService.search('2330', 'TW');

        expect(results).toHaveLength(1);
        expect(results[0].symbol).toBe('2330.TW');

        // Restore mocks
        twSpy.mockRestore();
        tpexSpy.mockRestore();
        yahooSpy.mockRestore();
    });

    it('should search US stocks via Yahoo', async () => {
        const mockYahooResp = {
            quotes: [
                { symbol: 'AAPL', shortname: 'Apple Inc.', quoteType: 'EQUITY' },
                { symbol: 'MSFT', shortname: 'Microsoft', quoteType: 'EQUITY' }
            ]
        };

        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify(mockYahooResp),
        });

        const results = await searchService.searchYahoo('AAPL', 'US');

        expect(results.length).toBeGreaterThan(0);
        expect(results[0].symbol).toBe('AAPL');
    });

    it('should search crypto currencies', async () => {
        const mockYahooResp = {
            quotes: [
                { symbol: 'BTC-USD', shortname: 'Bitcoin USD', quoteType: 'CRYPTOCURRENCY' }
            ]
        };

        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify(mockYahooResp),
        });

        const results = await searchService.searchYahoo('BTC', 'Crypto');

        expect(results.length).toBeGreaterThan(0);
        expect(results[0].type).toBe('crypto');
    });

    it('should handle empty Yahoo response', async () => {
        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ quotes: [] }),
        });

        const results = await searchService.searchYahoo('INVALID', 'US');
        expect(results).toEqual([]);
    });

    it('routes TWSE, TPEx, and Yahoo search through Cloudflare Worker first without calling corsproxy.io', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://worker.test/proxy');
        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
                suggestions: ['2330 台積電'],
                quotes: [{ symbol: 'AAPL', shortname: 'Apple Inc.', quoteType: 'EQUITY' }],
            }),
        });

        const tw = await searchService.searchTW('2330');
        const us = await searchService.searchYahoo('AAPL', 'US');

        expect(tw[0].symbol).toBe('2330.TW');
        expect(us[0].symbol).toBe('AAPL');

        const calledUrls = (globalThis.fetch as any).mock.calls.map((c: any[]) => String(c[0]));
        expect(calledUrls.every((u: string) => u === 'https://worker.test/proxy')).toBe(true);
        expect(calledUrls.some((u: string) => u.includes('corsproxy.io'))).toBe(false);
    });

    it('should handle fetch errors gracefully', async () => {
        (globalThis.fetch as any).mockRejectedValue(new Error('Network error'));

        const results = await searchService.searchYahoo('TEST', 'US');
        expect(results).toEqual([]);
    });

    it('supports cross-market bilingual Chinese search for US stocks and Crypto', async () => {
        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ suggestions: [], quotes: [] }),
        });

        const nvdaHits = await searchService.searchAll('輝達');
        expect(nvdaHits[0]?.symbol).toBe('NVDA');
        expect(nvdaHits[0]?.market).toBe('US');
        expect(nvdaHits[0]?.name).toContain('輝達');
        expect(nvdaHits[0]?.name).toContain('NVIDIA');

        const btcHits = await searchService.searchAll('比特幣');
        expect(btcHits[0]?.symbol).toBe('BTC-USD');
        expect(btcHits[0]?.market).toBe('Crypto');
    });

    it('returns both TW stock and US ADR when searching TSMC cross-market', async () => {
        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ quotes: [] }),
        });

        const hits = await searchService.searchAll('TSMC');
        const symbols = hits.map((h) => h.symbol);
        expect(symbols).toContain('2330.TW');
        expect(symbols).toContain('TSM');
    });

    it('preserves official TWSE Chinese name when deduplicating against Yahoo English name', async () => {
        const twSpy = vi.spyOn(searchService, 'searchTW').mockResolvedValue([
            { symbol: '9999.TW', name: '官方測試股', market: 'TW', type: 'stock' },
        ]);
        const tpexSpy = vi.spyOn(searchService, 'searchTPEx').mockResolvedValue([]);
        const yahooSpy = vi.spyOn(searchService, 'searchYahoo').mockResolvedValue([
            { symbol: '9999.TW', name: 'Official Test Corp', market: 'TW', type: 'stock' },
        ]);

        const results = await searchService.search('9999', 'TW');
        expect(results).toHaveLength(1);
        expect(results[0].name).toBe('官方測試股');

        twSpy.mockRestore();
        tpexSpy.mockRestore();
        yahooSpy.mockRestore();
    });
});
