import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as proxy from '../proxy';
import {
    classifyAssetKind,
    clearTerminalInsightsCache,
    computeAvgVolume30D,
    computeBeta1Y,
    decodeHtmlEntities,
    dedupeAndSortNews,
    extractTradingViewStoryId,
    fetchMoreStockNews,
    fetchNewsArticle,
    fetchStockNews,
    fetchStockOverview,
    formatBannerNewsTimestamp,
    formatCompactMetric,
    parseArticleHtml,
    parseFundamentalsTimeseries,
    parseJinaReaderMarkdown,
    parseRssNewsXml,
    parseTradingViewNews,
    parseTradingViewStoryJson,
    parseYahooSearchNews,
    parseYahooTwNewsPage,
    prefetchNewsArticle,
    resolveTradingViewNewsSymbol,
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

    it('resolves TradingView symbols across US exchanges, TW, Crypto, and Indices cleanly', () => {
        expect(resolveTradingViewNewsSymbol('NVDA', 'NMS')).toBe('NASDAQ:NVDA');
        expect(resolveTradingViewNewsSymbol('NVDA', 'NASDAQ')).toBe('NASDAQ:NVDA');
        expect(resolveTradingViewNewsSymbol('TSM', 'NYQ')).toBe('NYSE:TSM');
        expect(resolveTradingViewNewsSymbol('BRK-B', 'NYSE')).toBe('NYSE:BRK.B');
        expect(resolveTradingViewNewsSymbol('SPY', 'PCX')).toBe('AMEX:SPY');
        expect(resolveTradingViewNewsSymbol('2330.TW')).toBe('TWSE:2330');
        expect(resolveTradingViewNewsSymbol('6488.TWO')).toBe('TPEX:6488');
        expect(resolveTradingViewNewsSymbol('BTC-USD')).toBe('CRYPTO:BTCUSD');
        expect(resolveTradingViewNewsSymbol('^GSPC')).toBe('SP:SPX');
        expect(resolveTradingViewNewsSymbol('^TWII')).toBe('TWSE:TAIEX');
        expect(resolveTradingViewNewsSymbol('NVDA')).toBeNull();
    });

    it('parses TradingView news items and avoids broken Yahoo /m/ links when deduplicating', async () => {
        const tvItems = parseTradingViewNews({
            items: [
                {
                    id: 'gelonghui:1',
                    title: '英偉達發表新一代晶片架構',
                    published: 1797347380,
                    urgency: 1,
                    is_flash: true,
                    paywall: false,
                    link: 'https://www.gelonghui.com/news/5378791',
                    storyPath: '/news/gelonghui:1/',
                    provider: { name: 'Gelonghui' },
                    relatedSymbols: [{ symbol: 'NASDAQ:NVDA' }, { symbol: 'TWSE:2330' }],
                },
                {
                    id: 'reuters:1',
                    title: 'Reuters AI Supply Chain Report',
                    published: 1797340000,
                    paywall: true,
                    permission: 'headline',
                    storyPath: '/news/reuters.com,2026:1/',
                    provider: { name: 'Reuters' },
                },
            ],
        }, 'zh');

        expect(tvItems).toHaveLength(1);
        expect(tvItems[0]).toMatchObject({
            source: 'tradingview',
            isFlash: true,
            storyUrl: 'https://tw.tradingview.com/news/gelonghui:1/',
            link: 'https://www.gelonghui.com/news/5378791',
            relatedTickers: ['NVDA', '2330.TW'],
        });
        expect(tvItems[0].isPaywall).toBeUndefined();

        // Deduplicating broken Yahoo /m/ search link against Yahoo RSS keeps working URL + real publisher
        const deduped = dedupeAndSortNews([
            {
                id: 'ys-broken',
                title: '輝達投資AI新創細節曝光',
                link: 'https://finance.yahoo.com/m/abc-123/nvidia-deal.html',
                publisher: '鉅亨網',
                publishedAt: 1797350000 * 1000,
                relatedTickers: ['NVDA'],
                source: 'yahoo-search',
            },
            {
                id: 'yr-working',
                title: '輝達投資AI新創細節曝光',
                link: 'https://tw.stock.yahoo.com/news/nvidia-deal-123.html',
                publisher: 'Yahoo Finance',
                publishedAt: 1797350000 * 1000,
                summary: '完整 RSS 摘要內容說明黃仁勳擴大生態圈。',
                source: 'yahoo-rss',
            },
        ]);

        expect(deduped).toHaveLength(1);
        expect(deduped[0].link).toBe('https://tw.stock.yahoo.com/news/nvidia-deal-123.html');
        expect(deduped[0].publisher).toBe('鉅亨網');
        expect(deduped[0].relatedTickers).toEqual(['NVDA']);

        // Hybrid fetchStockNews integrates TradingView feed for resolved US exchange
        vi.spyOn(proxy, 'fetchViaProxy').mockImplementation(async (url: string) => {
            if (url.includes('news-mediator.tradingview.com')) {
                return new Response(JSON.stringify({
                    items: [
                        {
                            id: 'tv-nvda-hybrid',
                            title: '格隆匯快訊：輝達擴大雲端合作',
                            published: 1797360000,
                            is_flash: true,
                            link: 'https://www.gelonghui.com/live/999',
                            storyPath: '/news/gelonghui:999/',
                            provider: { name: 'Gelonghui' },
                        },
                    ],
                }), { status: 200 });
            }
            if (url.includes('/v1/finance/search')) {
                return new Response(JSON.stringify({ quotes: [{ symbol: 'NVDA', exchange: 'NMS' }], news: [] }), { status: 200 });
            }
            return new Response('<rss><channel></channel></rss>', { status: 200 });
        });

        const hybrid = await fetchStockNews('NVDA', { language: 'zh', forceRefresh: true });
        expect(hybrid.some((n) => n.id === 'tradingview:tv-nvda-hybrid' && n.isFlash)).toBe(true);
    });

    it('extracts clean article paragraphs from TradingView, Yahoo TW, and handles paywall/404 fallbacks', async () => {
        const tvHtml = `<html><body><article>
          <div class="body-123">
            <div class="symbolsContainer-abc"><a>NVDA</a></div>
            <p><span>美股異動｜輝達早盤震盪走穩。</span></p>
            <p><span>法人指出資料中心需求仍然強勁，新一代架構出貨符合預期。</span></p>
          </div>
          <div data-qa-id="news-tags-list"><a>Gelonghui</a><a>半導體</a></div>
        </article></body></html>`;
        const tvParsed = parseArticleHtml(tvHtml, 'https://tw.tradingview.com/news/gelonghui:1/', '其他標題');
        expect(tvParsed.paragraphs).toEqual([
            '美股異動｜輝達早盤震盪走穩。',
            '法人指出資料中心需求仍然強勁，新一代架構出貨符合預期。',
        ]);
        expect(tvParsed.tags).toEqual(['Gelonghui', '半導體']);
        expect(tvParsed.isPaywallExcerpt).toBeUndefined();

        const tvPaywallHtml = `<html><head><script type="application/ld+json">{"@type":"NewsArticle","description":"路透社報導摘要：供應鏈持續觀察明年資本支出。"}</script></head><body><article></article></body></html>`;
        const tvPaywallParsed = parseArticleHtml(tvPaywallHtml, 'https://tw.tradingview.com/news/reuters:1/');
        expect(tvPaywallParsed.paragraphs).toEqual(['路透社報導摘要：供應鏈持續觀察明年資本支出。']);
        expect(tvPaywallParsed.isPaywallExcerpt).toBe(true);

        const yahooHtml = `<html><body><article>
          <div data-component="blocks"><figure><img src="https://s.yimg.com/hero.jpg" /></figure></div>
          <div data-component="blocks">
            <p>加入為 Google 偏好來源</p>
            <p>台積電亞利桑那新廠良率突破預期，帶動供應鏈受惠。</p>
            <p>相關股票 2330.TW</p>
            <p>外資最新報告預估全年資本支出將維持高檔水準。</p>
          </div>
        </article></body></html>`;
        const yhParsed = parseArticleHtml(yahooHtml, 'https://tw.stock.yahoo.com/news/tsmc.html');
        expect(yhParsed.imageUrl).toBe('https://s.yimg.com/hero.jpg');
        expect(yhParsed.paragraphs).toEqual([
            '台積電亞利桑那新廠良率突破預期，帶動供應鏈受惠。',
            '外資最新報告預估全年資本支出將維持高檔水準。',
        ]);

        // fetchNewsArticle fetches lightweight TradingView v2/story JSON first, caches, and skips HTML
        const tvStoryJsonPayload = {
            id: 'gelonghui:1',
            astDescription: {
                type: 'root',
                children: [
                    { type: 'p', children: ['美股異動｜輝達早盤震盪走穩。'] },
                    { type: 'p', children: ['法人指出資料中心需求仍然強勁，新一代架構出貨符合預期。'] },
                ],
            },
            tags: [{ title: 'Gelonghui' }, { title: '半導體' }],
        };
        const spy = vi.spyOn(proxy, 'fetchViaProxy').mockImplementation(async (url: string) => {
            if (url.includes('news-headlines.tradingview.com/v2/story')) {
                return new Response(JSON.stringify(tvStoryJsonPayload), { status: 200 });
            }
            return new Response(tvHtml, { status: 200 });
        });
        const article = await fetchNewsArticle({
            id: 'tradingview:gelonghui:1',
            title: '測試標題',
            link: 'https://www.gelonghui.com/news/5378791',
            storyUrl: 'https://tw.tradingview.com/news/gelonghui:1/',
            publisher: 'Gelonghui',
            publishedAt: Date.now(),
            source: 'tradingview',
        }, 'zh');
        expect(article.paragraphs).toHaveLength(2);
        expect(article.tags).toEqual(['Gelonghui', '半導體']);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0][0]).toContain('news-headlines.tradingview.com/v2/story?id=gelonghui%3A1&lang=zh-Hant');

        // Cache hit avoids redundant fetch
        await fetchNewsArticle({
            id: 'tradingview:gelonghui:1',
            title: '測試標題',
            link: 'https://www.gelonghui.com/news/5378791',
            storyUrl: 'https://tw.tradingview.com/news/gelonghui:1/',
            publisher: 'Gelonghui',
            publishedAt: Date.now(),
            source: 'tradingview',
        }, 'zh');
        expect(spy).toHaveBeenCalledTimes(1);

        // If v2/story JSON returns empty/null, fetchNewsArticle falls back to HTML cleanly
        vi.spyOn(proxy, 'fetchTextWithFallback').mockImplementation(async (url: string) => {
            if (url.includes('news-headlines.tradingview.com/v2/story')) {
                return { text: null };
            }
            if (url.includes('tw.tradingview.com/news/gelonghui:99/')) {
                return { text: tvHtml };
            }
            return { text: null };
        });
        const htmlFallbackArticle = await fetchNewsArticle({
            id: 'tradingview:gelonghui:99',
            title: '備援標題',
            link: 'https://www.gelonghui.com/news/99',
            storyUrl: 'https://tw.tradingview.com/news/gelonghui:99/',
            publisher: 'Gelonghui',
            publishedAt: Date.now(),
            source: 'tradingview',
        }, 'zh');
        expect(htmlFallbackArticle.paragraphs).toEqual([
            '美股異動｜輝達早盤震盪走穩。',
            '法人指出資料中心需求仍然強勁，新一代架構出貨符合預期。',
        ]);

        // Broken Yahoo /m/ skips network fetch and falls back to summary
        const brokenArticle = await fetchNewsArticle({
            id: 'ys:broken',
            title: '斷連新聞',
            link: 'https://finance.yahoo.com/m/broken-id/story.html',
            publisher: 'Reuters',
            publishedAt: Date.now(),
            summary: '這是原本抓到的摘要內容。',
            source: 'yahoo-search',
        });
        expect(spy).toHaveBeenCalledTimes(1);
        expect(brokenArticle.paragraphs).toEqual(['這是原本抓到的摘要內容。']);
        expect(brokenArticle.isPaywallExcerpt).toBe(true);

        // TradingView strips generic promo image even when og:image is present
        const tvWithPromoImg = `<html><head><meta property="og:image" content="https://s3.tradingview.com/promo-news.png" /><script type="application/ld+json">{"@type":"NewsArticle","image":"https://s3.tradingview.com/promo-news.png"}</script></head><body><article><div class="body-1"><p>輝達股價持續受關注。</p></div></article></body></html>`;
        expect(parseArticleHtml(tvWithPromoImg, 'https://tw.tradingview.com/news/gelonghui:2/').imageUrl).toBeUndefined();
    });

    it('matches Yahoo Search publisher to Yahoo RSS by UUID, drops unmatched 404 /m/ links, and falls back to Jina Reader for Yahoo articles', async () => {
        const deduped = dedupeAndSortNews([
            {
                id: 'yahoo-search:uuid-123',
                uuid: 'uuid-123',
                title: '輝達最新快訊（Search截斷標題...）',
                link: 'https://finance.yahoo.com/m/uuid-123/story.html',
                publisher: '鉅亨網',
                publishedAt: 1797360000 * 1000,
                relatedTickers: ['NVDA'],
                source: 'yahoo-search',
            },
            {
                id: 'yahoo-rss:uuid-123',
                uuid: 'uuid-123',
                title: '完全不同的 RSS 標題也不影響 UUID 配對',
                link: 'https://tw.stock.yahoo.com/news/nvda-story-123.html?.tsrc=rss',
                publisher: 'Yahoo Finance',
                publishedAt: 1797360000 * 1000,
                summary: '摘要內容',
                source: 'yahoo-rss',
            },
            {
                id: 'yahoo-search:unmatched-broken',
                uuid: 'uuid-404',
                title: '孤立的失效 /m/ 連結會被移除',
                link: 'https://finance.yahoo.com/m/uuid-404/broken.html',
                publisher: 'Moneydj',
                publishedAt: 1797365000 * 1000,
                source: 'yahoo-search',
            },
        ]);

        expect(deduped).toHaveLength(1);
        expect(deduped[0].link).toBe('https://tw.stock.yahoo.com/news/nvda-story-123.html?.tsrc=rss');
        expect(deduped[0].publisher).toBe('鉅亨網');
        expect(deduped[0].relatedTickers).toEqual(['NVDA']);

        const jinaParagraphs = parseJinaReaderMarkdown(`Title: 輝達財報深度解析

Markdown Content:
鉅亨網編譯段智恆
2026年12月15日週二 上午11:20
![hero](https://s.yimg.com/hero.jpg)
據《巴隆周刊》報導，輝達在資料中心 GPU 市佔與生態系投資持續擴張，帶動長期算力需求。

廣告

分析師指出，亞馬遜與 Meta 等雲端巨頭仍將採購新一代架構晶片，營收動能可望延續至明年。

## 延伸閱讀
* [這段延伸閱讀不該出現](https://tw.stock.yahoo.com/other)
`, '輝達財報深度解析');

        expect(jinaParagraphs).toEqual([
            '據《巴隆周刊》報導，輝達在資料中心 GPU 市佔與生態系投資持續擴張，帶動長期算力需求。',
            '分析師指出，亞馬遜與 Meta 等雲端巨頭仍將採購新一代架構晶片，營收動能可望延續至明年。',
        ]);

        // fetchNewsArticle falls back to r.jina.ai when proxy HTML fails
        vi.spyOn(proxy, 'fetchTextWithFallback').mockResolvedValue({ text: null });
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(`Markdown Content:
據外媒最新報導，台積電先進製程產能利用率維持高檔，訂單能見度延伸至明年下半年。

法人進一步分析，AI 伺服器與高效能運算需求仍是主要成長引擎。`, { status: 200 }),
        );

        const article = await fetchNewsArticle({
            id: 'yr:jina-test',
            title: '台積電先進製程動能強勁',
            link: 'https://tw.stock.yahoo.com/news/tsmc-jina-123.html?.tsrc=rss',
            publisher: '鉅亨網',
            publishedAt: Date.now(),
            summary: '短摘要',
            source: 'yahoo-rss',
        });

        expect(fetchMock).toHaveBeenCalledWith(
            'https://r.jina.ai/https://tw.stock.yahoo.com/news/tsmc-jina-123.html',
            expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
        expect(article.paragraphs).toHaveLength(2);
        expect(article.isPaywallExcerpt).toBeUndefined();
    });

    it('parses mobile and desktop Yahoo TW quote news HTML and keeps Yahoo articles when feeds.finance.yahoo.com returns 429', async () => {
        const nowMs = Date.parse('2026-12-16T10:00:00Z');
        const mobileHtml = `<html><body><ul>
          <li data-test-locator="stream-item">
            <a data-uuid="uuid-mob-1" href="https://tw.stock.yahoo.com/news/nvidia-ai-093400123.html">
              <h3>輝達資料中心出貨持續攀升</h3>
            </a>
            <p>EBC東森財經新聞</p>
            <div><span>發起對話</span><span>26 分鐘前</span></div>
          </li>
          <li data-test-locator="stream-item">
            <a data-uuid="uuid-mob-2" href="/news/relative-path-091000456.html">
              <h3>台積電擴大美國園區投資規模</h3>
            </a>
            <p>中央社財經</p>
            <div><span>1 小時前</span></div>
          </li>
        </ul></body></html>`;

        const mobItems = parseYahooTwNewsPage(mobileHtml, nowMs);
        expect(mobItems).toHaveLength(2);
        expect(mobItems[0]).toMatchObject({
            uuid: 'uuid-mob-1',
            title: '輝達資料中心出貨持續攀升',
            publisher: 'EBC東森財經新聞',
            publishedAt: nowMs - 26 * 60_000,
            source: 'yahoo-rss',
        });
        expect(mobItems[1]).toMatchObject({
            uuid: 'uuid-mob-2',
            link: 'https://tw.stock.yahoo.com/news/relative-path-091000456.html',
            publisher: '中央社財經',
            publishedAt: nowMs - 3_600_000,
        });

        const desktopHtml = `<html><body><ul>
          <li class="js-stream-content">
            <a href="https://tw.stock.yahoo.com/news/desktop-article-090000111.html">
              <h3>分析師上調晶圓代工全年營收預測</h3>
            </a>
            <p>受惠先進製程急單挹注，外資上修全年營收與資本支出預估。</p>
            <span>工商時報</span>
          </li>
        </ul></body></html>`;

        const deskItems = parseYahooTwNewsPage(desktopHtml, nowMs);
        expect(deskItems).toHaveLength(1);
        expect(deskItems[0]).toMatchObject({
            title: '分析師上調晶圓代工全年營收預測',
            publisher: '工商時報',
            summary: '受惠先進製程急單挹注，外資上修全年營收與資本支出預估。',
        });

        // Integration: feeds.finance.yahoo.com fails (simulating 429) -> Yahoo still works for both NVDA & 2330.TW
        vi.spyOn(proxy, 'fetchTextWithFallback').mockImplementation(async (url: string) => {
            if (url.includes('feeds.finance.yahoo.com')) {
                return { text: null };
            }
            if (url.includes('query2.finance.yahoo.com/v1/finance/search')) {
                return {
                    text: JSON.stringify({
                        quotes: [{ symbol: 'NVDA', exchange: 'NMS' }],
                        news: [
                            {
                                uuid: 'uuid-mob-1',
                                title: '輝達資料中心出貨持續攀升',
                                link: 'https://finance.yahoo.com/m/uuid-mob-1/broken.html',
                                publisher: '鉅亨網',
                                providerPublishTime: Math.floor(nowMs / 1000) - 1200,
                                relatedTickers: ['NVDA'],
                            },
                        ],
                    }),
                };
            }
            if (url.includes('tw.stock.yahoo.com/quote/NVDA/news')) {
                return { text: mobileHtml };
            }
            if (url.includes('tw.stock.yahoo.com/rss?s=2330.TW')) {
                return {
                    text: `<rss version="2.0"><channel><item>
                      <title><![CDATA[台積電先進製程需求旺]]></title>
                      <link>https://tw.stock.yahoo.com/news/tsmc-tw-rss-092000123.html</link>
                      <pubDate>Wed, 16 Dec 2026 09:20:00 GMT</pubDate>
                      <description><![CDATA[產能利用率續維持高檔。]]></description>
                    </item></channel></rss>`,
                };
            }
            if (url.includes('news-mediator.tradingview.com')) {
                return { text: JSON.stringify({ items: [] }) };
            }
            return { text: null };
        });

        const nvdaNews = await fetchStockNews('NVDA', { language: 'zh', forceRefresh: true });
        expect(nvdaNews.some((n) => n.link === 'https://tw.stock.yahoo.com/news/nvidia-ai-093400123.html' && n.publisher === '鉅亨網' && n.relatedTickers?.[0] === 'NVDA')).toBe(true);
        expect(nvdaNews.some((n) => n.link.includes('/m/'))).toBe(false);

        const twNews = await fetchStockNews('2330.TW', { language: 'zh', forceRefresh: true });
        expect(twNews.some((n) => n.link === 'https://tw.stock.yahoo.com/news/tsmc-tw-rss-092000123.html')).toBe(true);
    });

    it('parses TradingView v2/story AST JSON and handles shortDescription fallbacks cleanly', () => {
        expect(extractTradingViewStoryId({
            id: 'tradingview:seekingalpha:14d5e5d12094b:0',
            title: 'Sample',
            link: 'https://seekingalpha.com/article/1',
            storyUrl: 'https://tw.tradingview.com/news/seekingalpha:14d5e5d12094b:0-slug/',
            publisher: 'SeekingAlpha',
            publishedAt: 1,
            source: 'tradingview',
        })).toBe('seekingalpha:14d5e5d12094b:0');

        const parsed = parseTradingViewStoryJson({
            astDescription: {
                type: 'root',
                children: [
                    {
                        type: 'p',
                        children: [
                            "Nvidia's ",
                            { type: 'symbol', params: { symbol: 'NASDAQ:NVDA', text: 'NASDAQ:NVDA' } },
                            ' surged on AI server demand.',
                        ],
                    },
                    { type: 'p', children: ['Second paragraph with data center outlook.'] },
                ],
            },
            tags: [{ title: 'SeekingAlpha' }, { title: 'US Stocks' }],
        });
        expect(parsed.paragraphs).toEqual([
            "Nvidia's NASDAQ:NVDA surged on AI server demand.",
            'Second paragraph with data center outlook.',
        ]);
        expect(parsed.tags).toEqual(['SeekingAlpha', 'US Stocks']);
        expect(parsed.isPaywallExcerpt).toBeUndefined();

        const flashParsed = parseTradingViewStoryJson({
            shortDescription: '格隆匯快訊｜輝達公布最新AI架構藍圖。',
            permission: 'headline',
            paywall: true,
        });
        expect(flashParsed.paragraphs).toEqual(['格隆匯快訊｜輝達公布最新AI架構藍圖。']);
        expect(flashParsed.isPaywallExcerpt).toBe(true);
    });

    it('uses client=screener, skips feeds.finance in zh, probes NASDAQ/NYSE on US 429, emits onPartial, loads more sources, and deduplicates prefetch', async () => {
        const requestedUrls: string[] = [];
        vi.spyOn(proxy, 'fetchTextWithFallback').mockImplementation(async (url: string) => {
            requestedUrls.push(url);
            if (url.includes('query2.finance.yahoo.com/v1/finance/search') && url.includes('lang=zh-Hant-TW')) {
                return { text: null };
            }
            if (url.includes('symbol:NASDAQ%3ANVDA') && url.includes('lang:zh-Hant')) {
                expect(url).toContain('client=screener');
                const items = Array.from({ length: 12 }, (_, idx) => ({
                    id: `nvda-zh-${idx}`,
                    title: `輝達快訊 ${idx}`,
                    published: 1797400000 - idx * 60,
                    link: `https://www.gelonghui.com/live/${idx}`,
                    storyPath: `/news/gelonghui:zh${idx}:0/`,
                    provider: { name: 'Gelonghui' },
                }));
                return { text: JSON.stringify({ items }) };
            }
            if (url.includes('symbol:NYSE%3ANVDA')) {
                return { text: null };
            }
            if (url.includes('tw.stock.yahoo.com/quote/NVDA/news')) {
                await new Promise((r) => setTimeout(r, 25));
                return { text: '<html><body></body></html>' };
            }
            if (url.includes('news.google.com/rss/search')) {
                return {
                    text: `<rss version="2.0"><channel><item>
                      <title>Google Extra NVDA Story - Reuters</title>
                      <link>https://news.google.com/rss/articles/extra1</link>
                      <pubDate>Wed, 16 Dec 2026 11:30:00 GMT</pubDate>
                      <source url="https://reuters.com">Reuters</source>
                    </item></channel></rss>`,
                };
            }
            if (url.includes('symbol:NASDAQ%3ANVDA') && url.includes('lang:en')) {
                return {
                    text: JSON.stringify({
                        items: [
                            {
                                id: 'nvda-en-1',
                                title: 'Nvidia English Screener Story',
                                published: 1797405000,
                                link: 'https://seekingalpha.com/article/en1',
                                storyPath: '/news/seekingalpha:en1:0/',
                                provider: { name: 'Seeking Alpha' },
                            },
                        ],
                    }),
                };
            }
            if (url.includes('lang=en-US')) {
                return { text: JSON.stringify({ quotes: [], news: [] }) };
            }
            return { text: null };
        });

        const partials: number[] = [];
        const initial = await fetchStockNews('NVDA', {
            language: 'zh',
            forceRefresh: true,
            onPartial: (list) => partials.push(list.length),
        });

        expect(initial).toHaveLength(12);
        expect(partials.length).toBeGreaterThanOrEqual(1);
        expect(requestedUrls.some((u) => u.includes('feeds.finance.yahoo.com'))).toBe(false);
        expect(requestedUrls.some((u) => u.includes('symbol:NASDAQ%3ANVDA') && u.includes('client=screener'))).toBe(true);

        // Tier 2 fetchMoreStockNews merges Google News + English TV cleanly using cached NASDAQ exchange
        const expanded = await fetchMoreStockNews('NVDA', initial, { language: 'zh', displayName: 'NVIDIA' });
        expect(expanded.length).toBe(14);
        expect(expanded.some((item) => item.id === 'tradingview:nvda-en-1')).toBe(true);
        expect(expanded.some((item) => item.source === 'google-rss')).toBe(true);

        // Prefetch + fetchNewsArticle share a single in-flight request
        clearTerminalInsightsCache();
        let storyFetchCount = 0;
        vi.spyOn(proxy, 'fetchTextWithFallback').mockImplementation(async (url: string) => {
            if (url.includes('news-headlines.tradingview.com/v2/story')) {
                storyFetchCount += 1;
                await new Promise((r) => setTimeout(r, 15));
                return {
                    text: JSON.stringify({
                        astDescription: { type: 'root', children: [{ type: 'p', children: ['Prefetched body paragraph text.'] }] },
                    }),
                };
            }
            return { text: null };
        });

        const tvItem = initial[0];
        prefetchNewsArticle(tvItem, 'zh');
        const resolved = await fetchNewsArticle(tvItem, 'zh');
        expect(storyFetchCount).toBe(1);
        expect(resolved.paragraphs).toEqual(['Prefetched body paragraph text.']);
    });

    it('enriches overview with 5y/monthly performance, technicals, dividends, seasonals, TV scanner, profile, and peers while scoping 52w/dividends to trailing 1Y', async () => {
        clearTerminalInsightsCache();
        const startDailySec = Math.floor(Date.parse('2024-01-01T00:00:00Z') / 1000);
        const dailyCount = 420; // > 1Y so old high/div must be excluded from 52w & TTM div
        const dailyTs = Array.from({ length: dailyCount }, (_, i) => startDailySec + i * 86400);
        const dailyCloses = dailyTs.map((_, i) => 100 + i * 0.25);

        const monthlyTs: number[] = [];
        const monthlyCloses: number[] = [];
        let mPrice = 50;
        for (const year of [2022, 2023, 2024, 2025]) {
            const maxM = year === 2025 ? 3 : 12;
            for (let m = 1; m <= maxM; m++) {
                monthlyTs.push(Math.floor(Date.UTC(year, m - 1, 1) / 1000));
                mPrice *= 1.02;
                monthlyCloses.push(mPrice);
            }
        }

        const oldDivTs = Math.floor(Date.parse('2024-01-10T00:00:00Z') / 1000); // > 1y before end
        const recentDivTs = dailyTs[dailyTs.length - 30];

        vi.spyOn(proxy, 'fetchViaProxy').mockImplementation(async (url: string) => {
            if (url.includes('/chart/NVDA') && url.includes('interval=1d')) {
                return new Response(JSON.stringify({
                    chart: {
                        result: [{
                            meta: { symbol: 'NVDA', currency: 'USD', exchangeName: 'NMS', regularMarketPrice: dailyCloses[dailyCloses.length - 1], regularMarketVolume: 50_000_000 },
                            timestamp: dailyTs,
                            indicators: {
                                quote: [{
                                    open: dailyCloses.map((c) => c - 0.5),
                                    high: dailyCloses.map((c, idx) => (idx === 0 ? 9999 : c + 1)),
                                    low: dailyCloses.map((c, idx) => (idx === 0 ? 1 : c - 1)),
                                    close: dailyCloses,
                                    volume: dailyTs.map(() => 40_000_000),
                                }],
                            },
                            events: {
                                dividends: {
                                    old: { date: oldDivTs, amount: 50 },
                                    recent: { date: recentDivTs, amount: 2 },
                                },
                            },
                        }],
                    },
                }), { status: 200 });
            }
            if (url.includes('/chart/NVDA') && url.includes('interval=1mo')) {
                return new Response(JSON.stringify({
                    chart: {
                        result: [{
                            meta: { symbol: 'NVDA', currency: 'USD' },
                            timestamp: monthlyTs,
                            indicators: {
                                quote: [{
                                    open: monthlyCloses,
                                    high: monthlyCloses.map((c) => c + 1),
                                    low: monthlyCloses.map((c) => c - 1),
                                    close: monthlyCloses,
                                    volume: monthlyTs.map(() => 100_000_000),
                                }],
                            },
                        }],
                    },
                }), { status: 200 });
            }
            if (url.includes('/v1/finance/search')) {
                return new Response(JSON.stringify({
                    quotes: [{ symbol: 'NVDA', quoteType: 'EQUITY', exchange: 'NMS', exchDisp: 'NASDAQ', sectorDisp: 'Technology', industryDisp: 'Semiconductors' }],
                }), { status: 200 });
            }
            if (url.includes('fundamentals-timeseries')) {
                return new Response(JSON.stringify({
                    timeseries: {
                        result: [
                            { meta: { type: ['annualOperatingRevenue'] }, annualOperatingRevenue: [{ asOfDate: '2025-01-31', reportedValue: { raw: 100_000_000_000 }, currencyCode: 'USD' }] },
                            { meta: { type: ['annualNetIncome'] }, annualNetIncome: [{ asOfDate: '2025-01-31', reportedValue: { raw: 50_000_000_000 }, currencyCode: 'USD' }] },
                            { meta: { type: ['quarterlyDilutedEPS'] }, quarterlyDilutedEPS: [{ asOfDate: '2024-10-31', reportedValue: { raw: 0.81 }, currencyCode: 'USD' }] },
                        ],
                    },
                }), { status: 200 });
            }
            if (url.includes('scanner.tradingview.com/symbol')) {
                return new Response(JSON.stringify({
                    recommendation_mark: 1.4,
                    recommendation_buy: 30,
                    recommendation_over: 10,
                    recommendation_hold: 5,
                    price_target_average: 240,
                    price_target_high: 280,
                    price_target_low: 190,
                    earnings_release_next_date: 1799000000,
                    earnings_per_share_forecast_next_fq: 0.95,
                    revenue_forecast_next_fq: 44_000_000_000,
                    earnings_per_share_fq: 0.89,
                    earnings_per_share_forecast_fq: 0.84,
                    number_of_employees: 36000,
                    'Recommend.All': 0.62,
                    'Recommend.MA': 0.8,
                    'Recommend.Other': 0.44,
                    'Recommend.All|60': 0.4,
                }), { status: 200 });
            }
            if (url.includes('recommendationsbysymbol')) {
                return new Response(JSON.stringify({
                    finance: { result: [{ recommendedSymbols: [{ symbol: 'AMD' }, { symbol: 'AVGO' }, { symbol: 'NVDA' }] }] },
                }), { status: 200 });
            }
            if (url.includes('tradingview.com/symbols/NASDAQ-NVDA/')) {
                return new Response(
                    '<html><script type="application/ld+json">{"@type":"Corporation","description":"NVIDIA Corporation builds accelerated computing GPUs and AI platforms worldwide.","url":"https://www.nvidia.com"}</script></html>',
                    { status: 200 },
                );
            }
            return null;
        });

        const overview = await fetchStockOverview('NVDA', { language: 'en', forceRefresh: true });
        expect(overview.fiftyTwoWeekHigh).toBeLessThan(1000);
        expect(overview.trailingDividendPerShare).toBe(2);

        expect(overview.performance?.some((p) => p.key === '1Y' && p.returnPct !== null)).toBe(true);
        expect(overview.technicals?.['1d']?.source).toBe('tradingview');
        expect(overview.technicals?.['1d']?.movingAverages.indicators.length).toBeGreaterThan(0);
        expect(overview.technicals?.['60m']?.source).toBe('tradingview');
        expect(overview.analystRating?.totalAnalysts).toBe(45);
        expect(overview.upcomingEarnings?.epsEstimate).toBe(0.95);
        expect(overview.epsHistory?.[0].estimateEps).toBe(0.84);
        expect(overview.dividends?.annualPayouts.length).toBeGreaterThanOrEqual(1);
        expect(overview.seasonals?.monthlyStats).toHaveLength(12);
        expect(overview.employees?.count).toBe(36000);
        expect(overview.employees?.revenuePerEmployee).toBeCloseTo(100_000_000_000 / 36000, 0);
        expect(overview.companyProfile?.description).toContain('NVIDIA Corporation');
        expect(overview.relatedSymbols?.some((r) => r.symbol === 'AMD')).toBe(true);
        expect(overview.relatedSymbols?.some((r) => r.symbol === 'NVDA')).toBe(false);
    });
});
