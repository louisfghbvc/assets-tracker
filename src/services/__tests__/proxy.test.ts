import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('fetchViaProxy', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.unstubAllEnvs();
        vi.resetModules();
        globalThis.fetch = vi.fn();
    });

    it('returns null when VITE_CORS_PROXY_URL is unset', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', '');
        const { fetchViaProxy } = await import('../proxy');
        const result = await fetchViaProxy('https://example.com');
        expect(result).toBeNull();
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('returns null when AbortController times out', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://proxy.example.com');
        (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(
            () => new Promise((_, reject) => setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), 50))
        );
        const { fetchViaProxy } = await import('../proxy');
        const result = await fetchViaProxy('https://example.com', 1);
        expect(result).toBeNull();
    });

    it('returns null when fetch throws', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://proxy.example.com');
        (globalThis.fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network error'));
        const { fetchViaProxy } = await import('../proxy');
        const result = await fetchViaProxy('https://example.com');
        expect(result).toBeNull();
    });

    it('returns null when response.ok is false', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://proxy.example.com');
        (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false });
        const { fetchViaProxy } = await import('../proxy');
        const result = await fetchViaProxy('https://example.com');
        expect(result).toBeNull();
    });

    it('returns Response on happy path', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://proxy.example.com');
        const mockResponse = { ok: true, json: async () => ({}) };
        (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(mockResponse);
        const { fetchViaProxy } = await import('../proxy');
        const result = await fetchViaProxy('https://example.com');
        expect(result).toBe(mockResponse);
        expect(globalThis.fetch).toHaveBeenCalledWith(
            'https://proxy.example.com',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({ url: 'https://example.com' }),
            })
        );
    });
});

describe('fetchTextWithFallback and fetchJsonWithFallback', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.unstubAllEnvs();
        vi.resetModules();
        globalThis.fetch = vi.fn();
    });

    it('uses Worker first and skips public fallback proxies on Worker success', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://worker.example.com/proxy');
        (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: 123 }),
        });

        const { fetchJsonWithFallback } = await import('../proxy');
        const res = await fetchJsonWithFallback<{ ok: number }>('https://query2.finance.yahoo.com/test');

        expect(res).toEqual({ data: { ok: 123 } });
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        expect((globalThis.fetch as any).mock.calls[0][0]).toBe('https://worker.example.com/proxy');
    });

    it('short-circuits on Worker HTTP 401/403 and Yahoo Unauthorized JSON without trying fallback proxies', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://worker.example.com/proxy');
        (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
            ok: false,
            status: 401,
            text: async () => 'Unauthorized',
        });

        const { fetchJsonWithFallback } = await import('../proxy');
        const res401 = await fetchJsonWithFallback('https://query1.finance.yahoo.com/v7/finance/quote');
        expect(res401).toEqual({ data: null, authError: true });
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);

        (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ finance: { error: { code: 'Unauthorized' } } }),
        });
        const resJsonAuth = await fetchJsonWithFallback('https://query1.finance.yahoo.com/v7/finance/quote');
        expect(resJsonAuth).toEqual({ data: null, authError: true });
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    });

    it('short-circuits on Worker HTTP 404 and 422 without trying public fallback proxies and exposes consumeLastWorkerStatus', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://worker.example.com/proxy');
        (globalThis.fetch as ReturnType<typeof vi.fn>)
            .mockResolvedValueOnce({
                ok: false,
                status: 404,
                text: async () => 'Not Found',
            })
            .mockResolvedValueOnce({
                ok: false,
                status: 422,
                text: async () => 'Unprocessable Entity',
            });

        const { fetchTextWithFallback, fetchViaProxy, consumeLastWorkerStatus } = await import('../proxy');
        const res404 = await fetchTextWithFallback('https://news-mediator.tradingview.com/missing');
        expect(res404).toEqual({ text: null });
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);

        // Using fetchViaProxy + consumeLastWorkerStatus preserves Worker status for callers
        const directRes = await fetchViaProxy('https://news-mediator.tradingview.com/bad-symbol');
        expect(directRes).toBeNull();
        expect(consumeLastWorkerStatus('https://news-mediator.tradingview.com/bad-symbol')).toBe(422);
        expect(consumeLastWorkerStatus('https://news-mediator.tradingview.com/bad-symbol')).toBeUndefined();
    });

    it('falls through rate-limited or corrupt proxy 1 to proxy 2 and unwraps AllOrigins contents', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', '');
        (globalThis.fetch as ReturnType<typeof vi.fn>)
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                text: async () => 'Too many requests from your IP',
            })
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ contents: JSON.stringify({ symbol: 'NVDA', price: 135 }) }),
            });

        const { fetchJsonWithFallback } = await import('../proxy');
        const res = await fetchJsonWithFallback<{ symbol: string; price: number }>('https://query2.finance.yahoo.com/v8/chart');

        expect(res).toEqual({ data: { symbol: 'NVDA', price: 135 } });
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);
        expect((globalThis.fetch as any).mock.calls[0][0]).toContain('api.codetabs.com');
        expect((globalThis.fetch as any).mock.calls[1][0]).toContain('api.allorigins.win');
    });

    it('falls back to public proxies on Worker 403 only when fallbackOnWorker403 is true', async () => {
        vi.stubEnv('VITE_CORS_PROXY_URL', 'https://worker.example.com/proxy');
        (globalThis.fetch as ReturnType<typeof vi.fn>)
            .mockResolvedValueOnce({
                ok: false,
                status: 403,
                text: async () => 'Target host is not allowed',
            });

        const { fetchJsonWithFallback } = await import('../proxy');
        const strictRes = await fetchJsonWithFallback('https://scanner.tradingview.com/symbol?symbol=NASDAQ:NVDA');
        expect(strictRes).toEqual({ data: null, authError: true });
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);

        (globalThis.fetch as ReturnType<typeof vi.fn>)
            .mockResolvedValueOnce({
                ok: false,
                status: 403,
                text: async () => 'Target host is not allowed',
            })
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ 'Recommend.All': 0.42 }),
            });

        const fallbackRes = await fetchJsonWithFallback<{ 'Recommend.All': number }>(
            'https://scanner.tradingview.com/symbol?symbol=NASDAQ:NVDA',
            { fallbackOnWorker403: true },
        );
        expect(fallbackRes).toEqual({ data: { 'Recommend.All': 0.42 } });
        expect(globalThis.fetch).toHaveBeenCalledTimes(3);
        expect((globalThis.fetch as any).mock.calls[2][0]).toContain('api.codetabs.com');
    });
});
