import { beforeEach, describe, expect, it, vi } from 'vitest';
import worker, {
    ALLOWED_TARGET_HOSTS,
    isAllowedOrigin,
    isAllowedTargetUrl,
} from '../../../workers/cors-proxy/src/index.js';

describe('Cloudflare CORS Proxy Worker hardening', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('allows all required HTTPS financial target hosts and blocks disallowed hosts, HTTP, and credentialed URLs', () => {
        const validUrls = [
            'https://query1.finance.yahoo.com/v8/finance/chart/AAPL',
            'https://query2.finance.yahoo.com/v1/finance/search?q=NVDA',
            'https://feeds.finance.yahoo.com/rss/2.0/headline?s=NVDA',
            'https://finance.yahoo.com/news/nvidia-update.html',
            'https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;symbols=2330.TW',
            'https://news-mediator.tradingview.com/news-flow/v2/news?filter=symbol:NASDAQ:NVDA',
            'https://news-headlines.tradingview.com/v2/story?id=gelonghui:1&lang=zh-Hant',
            'https://scanner.tradingview.com/symbol?symbol=NASDAQ:NVDA&fields=Recommend.All',
            'https://tw.tradingview.com/news/gelonghui:1/',
            'https://www.tradingview.com/news/reuters:1/',
            'https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_2330.tw',
            'https://www.twse.com.tw/zh/api/codeQuery?query=2330',
            'https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL',
            'https://www.tpex.org.tw/www/zh-tw/api/codeQuery?type=all&query=6488',
            'https://news.google.com/rss/search?q=TSMC',
            'https://open.er-api.com/v6/latest/USD',
            'https://api.pionex.com/api/v1/account/balances',
            'https://api.bitopro.com/v3/accounts/balance',
        ];

        for (const url of validUrls) {
            expect(isAllowedTargetUrl(url)).toBe(true);
        }
        expect(ALLOWED_TARGET_HOSTS.size).toBe(18);

        expect(isAllowedTargetUrl('https://evil.example.com/steal')).toBe(false);
        expect(isAllowedTargetUrl('http://query1.finance.yahoo.com/v8/finance/chart/AAPL')).toBe(false);
        expect(isAllowedTargetUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
        expect(isAllowedTargetUrl('https://user:pass@query1.finance.yahoo.com/')).toBe(false);
        expect(isAllowedTargetUrl('not-a-url')).toBe(false);
    });

    it('restricts origins to GitHub Pages, Tauri, localhost dev, and configured ALLOWED_ORIGINS', () => {
        expect(isAllowedOrigin('https://louisfghbvc.github.io')).toBe(true);
        expect(isAllowedOrigin('http://localhost:5173')).toBe(true);
        expect(isAllowedOrigin('http://127.0.0.1:4180')).toBe(true);
        expect(isAllowedOrigin('tauri://localhost')).toBe(true);
        expect(isAllowedOrigin('')).toBe(true);
        expect(isAllowedOrigin('https://louisfghbvc.github.io.evil.com')).toBe(false);
        expect(isAllowedOrigin('https://attacker.example.com')).toBe(false);
        expect(isAllowedOrigin('https://custom.example.com', { ALLOWED_ORIGINS: 'https://custom.example.com' })).toBe(true);
    });

    it('returns 403 for disallowed origins and disallowed target hosts while proxying valid requests with scoped CORS headers', async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ chart: { result: [] } }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            }),
        );
        globalThis.fetch = fetchMock as any;

        const badOriginReq = new Request('https://worker.dev/proxy', {
            method: 'POST',
            headers: { Origin: 'https://attacker.example.com', 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://query1.finance.yahoo.com/v8/finance/chart/AAPL' }),
        });
        const badOriginRes = await worker.fetch(badOriginReq, {});
        expect(badOriginRes.status).toBe(403);
        expect(fetchMock).not.toHaveBeenCalled();

        const badTargetReq = new Request('https://worker.dev/proxy', {
            method: 'POST',
            headers: { Origin: 'https://louisfghbvc.github.io', 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://evil.example.com/secret' }),
        });
        const badTargetRes = await worker.fetch(badTargetReq, {});
        expect(badTargetRes.status).toBe(403);
        expect(badTargetRes.headers.get('Access-Control-Allow-Origin')).toBe('https://louisfghbvc.github.io');
        expect(fetchMock).not.toHaveBeenCalled();

        const validReq = new Request('https://worker.dev/proxy', {
            method: 'POST',
            headers: { Origin: 'https://louisfghbvc.github.io', 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://query2.finance.yahoo.com/v8/finance/chart/NVDA' }),
        });
        const validRes = await worker.fetch(validReq, {});
        expect(validRes.status).toBe(200);
        expect(validRes.headers.get('Access-Control-Allow-Origin')).toBe('https://louisfghbvc.github.io');
        expect(validRes.headers.get('Vary')).toBe('Origin');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
