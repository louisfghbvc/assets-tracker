import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as proxy from '../proxy';
import {
    classifyAssetKind,
    clearTerminalInsightsCache,
    computeAvgVolume30D,
    computeBeta1Y,
    decodeHtmlEntities,
    dedupeAndSortNews,
    fetchStockNews,
    fetchStockOverview,
    formatBannerNewsTimestamp,
    formatCompactMetric,
    parseFundamentalsTimeseries,
    parseRssNewsXml,
    parseYahooSearchNews,
} from '../terminalInsights';

describe('terminalInsights service', () => {
    beforeEach(() => {
        clearTerminalInsightsCache();
        vi.restoreAllMocks();
    });

    it('classifies asset kinds accurately across equities, ETFs, indices, and crypto', () => {
        expect(classifyAssetKind('NVDA')).toBe('equity');
        expect(classifyAssetKind('2330.TW', 'EQUITY')).toBe('equity');
        expect(classifyAssetKind('SPY', 'ETF')).toBe('etf');
        expect(classifyAssetKind('0050.TW')).toBe('etf');
        expect(classifyAssetKind('^TWII')).toBe('index');
        expect(classifyAssetKind('SPX', 'INDEX')).toBe('index');
        expect(classifyAssetKind('BTC-USD')).toBe('crypto');
        expect(classifyAssetKind('ETH-USDT', 'CRYPTOCURRENCY')).toBe('crypto');
    });

    it('computes 30D average volume ignoring zeros/nulls and returning null on empty input', () => {
        expect(computeAvgVolume30D([])).toBeNull();
        expect(computeAvgVolume30D([0, null, undefined, -5])).toBeNull();

        const vols: Array<number | null> = Array.from({ length: 40 }, (_, idx) => (idx < 10 ? 10 : 100));
        vols.push(null);
        expect(computeAvgVolume30D(vols)).toBe(100);
        expect(computeAvgVolume30D([100, 200, 300])).toBe(200);
    });

    it('computes 1Y beta aligned by date and guards insufficient or flat series', () => {
        // Construct 30 matching days where asset daily return is strictly 2.0x benchmark daily return
        const dates: string[] = [];
        const baseTs = Date.parse('2026-01-01T00:00:00Z');
        for (let i = 0; i < 30; i++) {
            dates.push(new Date(baseTs + i * 86400_000).toISOString().slice(0, 10));
        }

        const bench: Array<{ date: string; close: number }> = [];
        const asset: Array<{ date: string; close: number }> = [];
        let bVal = 100;
        let aVal = 100;
        for (let i = 0; i < dates.length; i++) {
            if (i > 0) {
                const rBench = i % 2 === 0 ? 0.02 : -0.01;
                bVal *= 1 + rBench;
                aVal *= 1 + 2 * rBench;
            }
            bench.push({ date: dates[i], close: bVal });
            asset.push({ date: dates[i], close: aVal });
        }

        const beta = computeBeta1Y(asset, bench);
        expect(beta).not.toBeNull();
        expect(beta!).toBeCloseTo(2.0, 4);

        // Fewer than 20 return pairs -> null
        expect(computeBeta1Y(asset.slice(0, 15), bench.slice(0, 15))).toBeNull();

        // Zero variance benchmark -> null
        const flatBench = dates.map((date) => ({ date, close: 100 }));
        expect(computeBeta1Y(asset, flatBench)).toBeNull();
    });

    it('parses Yahoo & Google RSS XML, strips publisher suffixes/HTML, and rejects non-http XSS links or 429 HTML', () => {
        expect(decodeHtmlEntities('AT&amp;T&#39;s &quot;AI&quot; &#x26; Cloud')).toBe('AT&T\'s "AI" & Cloud');

        const googleRss = `<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <item>
            <title>台積電亞利桑那擴廠進度超前 - 經濟日報</title>
            <link>https://news.google.com/rss/articles/tsmc123</link>
            <pubDate>Tue, 15 Dec 2026 08:30:00 GMT</pubDate>
            <description>&lt;a href="https://example.com"&gt;台積電亞利桑那擴廠進度超前&lt;/a&gt;</description>
            <source url="https://money.udn.com">經濟日報</source>
          </item>
          <item>
            <title>Bad Script Link - BadPub</title>
            <link>javascript:alert(1)</link>
            <pubDate>Tue, 15 Dec 2026 08:00:00 GMT</pubDate>
          </item>
        </channel></rss>`;

        const gItems = parseRssNewsXml(googleRss, 'google-rss');
        expect(gItems).toHaveLength(1);
        expect(gItems[0].title).toBe('台積電亞利桑那擴廠進度超前');
        expect(gItems[0].publisher).toBe('經濟日報');
        expect(gItems[0].link).toBe('https://news.google.com/rss/articles/tsmc123');
        expect(gItems[0].summary).toBeUndefined();

        const yahooRss = `<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><item>
          <title><![CDATA[Nvidia Ships Next-Gen Rubin GPUs]]></title>
          <link>https://finance.yahoo.com/news/rubin.html?.tsrc=rss</link>
          <guid>rubin-1</guid>
          <pubDate>Tue, 15 Dec 2026 09:00:00 +0000</pubDate>
          <description><![CDATA[<p>Demand accelerates &amp; beats estimates.</p>]]></description>
        </item></channel></rss>`;
        const yItems = parseRssNewsXml(yahooRss, 'yahoo-rss');
        expect(yItems).toHaveLength(1);
        expect(yItems[0].title).toBe('Nvidia Ships Next-Gen Rubin GPUs');
        expect(yItems[0].publisher).toBe('Yahoo Finance');
        expect(yItems[0].summary).toBe('Demand accelerates & beats estimates.');

        // Google Sorry 429 HTML returns empty array
        expect(parseRssNewsXml('<html><head><title>Sorry...</title></head></html>', 'google-rss')).toEqual([]);
    });

    it('parses Yahoo search news, deduplicates by URL or title, and sorts newest first', () => {
        const searchItems = parseYahooSearchNews({
            news: [
                {
                    uuid: 'u1',
                    title: 'Nvidia Extends Lead',
                    link: 'https://finance.yahoo.com/news/nvda-lead.html?utm_source=test',
                    publisher: 'Reuters',
                    providerPublishTime: 1797330000,
                    relatedTickers: ['NVDA', 'AMD'],
                },
                {
                    uuid: 'u2',
                    title: 'Invalid item without http',
                    link: 'ftp://bad.example.com/1',
                    providerPublishTime: 1797331000,
                },
            ],
        });
        expect(searchItems).toHaveLength(1);
        expect(searchItems[0].publishedAt).toBe(1797330000 * 1000);

        const deduped = dedupeAndSortNews([
            {
                id: 'rss-dup',
                title: 'Nvidia Extends Lead!',
                link: 'https://finance.yahoo.com/news/nvda-lead.html',
                publisher: 'Yahoo Finance',
                publishedAt: 1797320000 * 1000,
                source: 'yahoo-rss',
            },
            searchItems[0],
            {
                id: 'newer',
                title: 'TSMC Record Revenue',
                link: 'https://finance.yahoo.com/news/tsmc.html',
                publisher: 'Bloomberg',
                publishedAt: 1797340000 * 1000,
                source: 'yahoo-rss',
            },
        ]);

        expect(deduped).toHaveLength(2);
        expect(deduped[0].title).toBe('TSMC Record Revenue');
        expect(deduped[1].relatedTickers).toEqual(['NVDA', 'AMD']);
    });

    it('parses Yahoo fundamentals timeseries with positive/negative net income and guards zero revenue margins', () => {
        const parsed = parseFundamentalsTimeseries({
            timeseries: {
                result: [
                    {
                        meta: { type: ['annualOperatingRevenue'] },
                        annualOperatingRevenue: [
                            { asOfDate: '2025-01-31', reportedValue: { raw: 130_497_000_000 }, currencyCode: 'USD' },
                            { asOfDate: '2026-01-31', reportedValue: { raw: 215_938_000_000 }, currencyCode: 'USD' },
                        ],
                    },
                    {
                        meta: { type: ['annualNetIncome'] },
                        annualNetIncome: [
                            { asOfDate: '2025-01-31', reportedValue: { raw: -5_000_000_000 }, currencyCode: 'USD' },
                            { asOfDate: '2026-01-31', reportedValue: { raw: 120_067_000_000 }, currencyCode: 'USD' },
                        ],
                    },
                    {
                        meta: { type: ['quarterlyOperatingRevenue'] },
                        quarterlyOperatingRevenue: [
                            { asOfDate: '2026-04-30', reportedValue: { raw: 0 }, currencyCode: 'USD' },
                            { asOfDate: '2026-07-31', reportedValue: { raw: 96_221_000_000 }, currencyCode: 'USD' },
                        ],
                    },
                    {
                        meta: { type: ['quarterlyNetIncome'] },
                        quarterlyNetIncome: [
                            { asOfDate: '2026-04-30', reportedValue: { raw: 100 }, currencyCode: 'USD' },
                            { asOfDate: '2026-07-31', reportedValue: { raw: 59_688_000_000 }, currencyCode: 'USD' },
                        ],
                    },
                    {
                        meta: { type: ['quarterlyOrdinarySharesNumber'] },
                        quarterlyOrdinarySharesNumber: [
                            { asOfDate: '2026-07-31', reportedValue: { raw: 24_147_000_000 }, currencyCode: 'USD' },
                        ],
                    },
                    {
                        meta: { type: ['trailingNetIncome'] },
                        trailingNetIncome: [
                            { asOfDate: '2026-10-31', reportedValue: { raw: 226_257_000_000 }, currencyCode: 'USD' },
                        ],
                    },
                    {
                        meta: { type: ['annualCashDividendsPaid'] },
                        annualCashDividendsPaid: [
                            { asOfDate: '2026-01-31', reportedValue: { raw: -974_000_000 }, currencyCode: 'USD' },
                        ],
                    },
                ],
            },
        });

        expect(parsed.revenueFy).toBe(215_938_000_000);
        expect(parsed.netIncomeFy).toBe(120_067_000_000);
        expect(parsed.sharesOutstanding).toBe(24_147_000_000);
        expect(parsed.annualCashDividendsPaid).toBe(974_000_000);
        expect(parsed.annualEarnings).toHaveLength(2);
        expect(parsed.annualEarnings[0].label).toBe('2025');
        expect(parsed.annualEarnings[0].netMarginPct).toBeCloseTo((-5 / 130.497) * 100, 1);
        expect(parsed.quarterlyEarnings[0].label).toBe("'26 Q2");
        expect(parsed.quarterlyEarnings[0].netMarginPct).toBeNull();
        expect(parsed.quarterlyEarnings[1].label).toBe("'26 Q3");
        expect(parsed.quarterlyEarnings[1].netMarginPct).toBeCloseTo(62.03, 1);
    });

    it('formats compact metrics and timestamps cleanly without NaN', () => {
        expect(formatCompactMetric(3_060_000_000_000, 'USD')).toBe('3.06T USD');
        expect(formatCompactMetric(215_940_000_000)).toBe('215.94B');
        expect(formatCompactMetric(-20_760_000_000, 'TWD')).toBe('−20.76B TWD');
        expect(formatCompactMetric(273_730_000)).toBe('273.73M');
        expect(formatCompactMetric(null)).toBe('—');
        expect(formatCompactMetric(Number.NaN)).toBe('—');
        expect(formatBannerNewsTimestamp(Date.parse('2026-12-14T22:18:00+08:00'), 'zh')).toContain('12月14日');
    });

    it('fetches stock overview cleanly for TW equities with TWSE BWIBBU_ALL, and degrades safely for crypto', async () => {
        const dates = Array.from({ length: 30 }, (_, i) => Math.floor(Date.parse('2026-10-01T00:00:00Z') / 1000) + i * 86400);
        const assetCloses = dates.map((_, i) => 1000 + (i % 2 === 0 ? 10 : -5));
        const benchCloses = dates.map((_, i) => 20000 + (i % 2 === 0 ? 200 : -100));

        const fetchSpy = vi.spyOn(proxy, 'fetchViaProxy').mockImplementation(async (url: string) => {
            if (url.includes('/chart/2330.TW')) {
                return new Response(JSON.stringify({
                    chart: {
                        result: [{
                            meta: {
                                symbol: '2330.TW',
                                currency: 'TWD',
                                exchangeName: 'TAI',
                                regularMarketPrice: 2000,
                                regularMarketVolume: 32_276_000,
                                fiftyTwoWeekHigh: 2100,
                                fiftyTwoWeekLow: 1400,
                            },
                            timestamp: dates,
                            indicators: {
                                quote: [{
                                    close: assetCloses,
                                    high: assetCloses.map((c) => c + 15),
                                    low: assetCloses.map((c) => c - 15),
                                    volume: dates.map(() => 30_000_000),
                                }],
                            },
                        }],
                    },
                }), { status: 200 });
            }
            if (url.includes('/chart/%5ETWII')) {
                return new Response(JSON.stringify({
                    chart: {
                        result: [{
                            meta: { symbol: '^TWII' },
                            timestamp: dates,
                            indicators: { quote: [{ close: benchCloses, high: benchCloses, low: benchCloses, volume: [] }] },
                        }],
                    },
                }), { status: 200 });
            }
            if (url.includes('/v1/finance/search')) {
                return new Response(JSON.stringify({
                    quotes: [{
                        symbol: url.includes('BTC-USD') ? 'BTC-USD' : '2330.TW',
                        quoteType: url.includes('BTC-USD') ? 'CRYPTOCURRENCY' : 'EQUITY',
                        exchDisp: url.includes('BTC-USD') ? 'CCC' : '台灣',
                        sectorDisp: '科技',
                        industryDisp: '半導體',
                    }],
                }), { status: 200 });
            }
            if (url.includes('fundamentals-timeseries')) {
                return new Response(JSON.stringify({
                    timeseries: {
                        result: [
                            { meta: { type: ['annualOperatingRevenue'] }, annualOperatingRevenue: [{ asOfDate: '2025-12-31', reportedValue: { raw: 3_809_054_300_000 }, currencyCode: 'TWD' }] },
                            { meta: { type: ['annualNetIncome'] }, annualNetIncome: [{ asOfDate: '2025-12-31', reportedValue: { raw: 1_700_000_000_000 }, currencyCode: 'TWD' }] },
                            { meta: { type: ['trailingNetIncome'] }, trailingNetIncome: [{ asOfDate: '2026-09-30', reportedValue: { raw: 2_530_000_000_000 }, currencyCode: 'TWD' }] },
                            { meta: { type: ['quarterlyOrdinarySharesNumber'] }, quarterlyOrdinarySharesNumber: [{ asOfDate: '2026-09-30', reportedValue: { raw: 25_932_370_067 }, currencyCode: 'TWD' }] },
                        ],
                    },
                }), { status: 200 });
            }
            if (url.includes('BWIBBU_ALL')) {
                return new Response(JSON.stringify([
                    { Code: '2330', PEratio: '21.45', DividendYield: '1.85', PBratio: '6.20' },
                ]), { status: 200 });
            }
            if (url.includes('/chart/BTC-USD')) {
                return new Response(JSON.stringify({
                    chart: {
                        result: [{
                            meta: {
                                symbol: 'BTC-USD',
                                currency: 'USD',
                                regularMarketPrice: 92000,
                                regularMarketVolume: 500_000_000,
                                fiftyTwoWeekHigh: 108000,
                                fiftyTwoWeekLow: 42000,
                            },
                            timestamp: dates,
                            indicators: { quote: [{ close: assetCloses, high: assetCloses, low: assetCloses, volume: dates.map(() => 400_000_000) }] },
                        }],
                    },
                }), { status: 200 });
            }
            return null;
        });

        const tsmc = await fetchStockOverview('2330.TW', { language: 'zh' });
        expect(tsmc.assetKind).toBe('equity');
        expect(tsmc.exchangeLabel).toBe('台灣');
        expect(tsmc.peTtm).toBe(21.45);
        expect(tsmc.dividendYieldPct).toBe(1.85);
        expect(tsmc.pbRatio).toBe(6.2);
        expect(tsmc.marketCap).toBeCloseTo(2000 * 25_932_370_067, -6);
        expect(tsmc.beta1y).not.toBeNull();
        expect(tsmc.annualEarnings).toHaveLength(1);

        // Cache hit on second call avoids redundant network round-trips
        const callsBeforeCache = fetchSpy.mock.calls.length;
        await fetchStockOverview('2330.TW', { language: 'zh' });
        expect(fetchSpy.mock.calls.length).toBe(callsBeforeCache);

        // Crypto hides corporate stats safely without NaN
        const btc = await fetchStockOverview('BTC-USD', { language: 'en' });
        expect(btc.assetKind).toBe('crypto');
        expect(btc.marketCap).toBeNull();
        expect(btc.peTtm).toBeNull();
        expect(btc.annualEarnings).toEqual([]);
        expect(btc.volume).toBe(500_000_000);
    });

    it('fetches and deduplicates multi-source stock news and supplements sparse results with Google RSS', async () => {
        vi.spyOn(proxy, 'fetchViaProxy').mockImplementation(async (url: string) => {
            if (url.includes('/v1/finance/search')) {
                return new Response(JSON.stringify({
                    news: [
                        {
                            uuid: 'y1',
                            title: 'TSMC Arizona Update',
                            link: 'https://finance.yahoo.com/news/tsmc-az.html',
                            publisher: 'Reuters',
                            providerPublishTime: 1797335000,
                            relatedTickers: ['TSM', '2330.TW'],
                        },
                    ],
                }), { status: 200 });
            }
            if (url.includes('feeds.finance.yahoo.com')) {
                return new Response('<rss><channel></channel></rss>', { status: 200 });
            }
            if (url.includes('news.google.com/rss')) {
                return new Response(`<rss><channel><item>
                    <title>台積電先進封裝擴產 - 工商時報</title>
                    <link>https://news.google.com/rss/articles/abc</link>
                    <pubDate>Tue, 15 Dec 2026 10:00:00 GMT</pubDate>
                    <source>工商時報</source>
                </item></channel></rss>`, { status: 200 });
            }
            return null;
        });

        const news = await fetchStockNews('2330.TW', { language: 'zh', displayName: '台積電' });
        expect(news.length).toBeGreaterThanOrEqual(2);
        expect(news.some((n) => n.publisher === '工商時報' && n.title === '台積電先進封裝擴產')).toBe(true);
        expect(news.some((n) => n.publisher === 'Reuters')).toBe(true);
    });

    it('falls back to public CORS proxy when fetchViaProxy returns null', async () => {
        vi.spyOn(proxy, 'fetchViaProxy').mockResolvedValue(null);
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: string | URL | Request) => {
            const u = typeof url === 'string' ? url : url.toString();
            const decoded = decodeURIComponent(u);
            if (decoded.includes('/v1/finance/search')) {
                return new Response(JSON.stringify({
                    news: [
                        {
                            uuid: 'fb-1',
                            title: 'Fallback Proxy Headline',
                            link: 'https://finance.yahoo.com/news/fallback.html',
                            publisher: 'Reuters',
                            providerPublishTime: 1797336000,
                        },
                    ],
                }), { status: 200 });
            }
            return new Response('<rss><channel></channel></rss>', { status: 200 });
        });

        const news = await fetchStockNews('NVDA', { language: 'en' });
        expect(fetchMock).toHaveBeenCalled();
        expect(news.some((n) => n.title === 'Fallback Proxy Headline')).toBe(true);
    });
});
