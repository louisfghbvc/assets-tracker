import { consumeLastWorkerStatus, fetchTextWithFallback, fetchViaProxy } from './proxy';
import { fetchTerminalCandles, inferTerminalMarket, toChartQuerySymbol } from './terminalData';
import {
    buildRelatedSymbols,
    computeDividendSummary,
    computePerformanceMetrics,
    computeSeasonalsData,
    parseTradingViewProfileHtml,
    parseTradingViewScannerData,
    TV_SCANNER_FIELDS,
    type AnalystRatingData,
    type CompanyProfileData,
    type CryptoOverviewMetrics,
    type DividendOverviewData,
    type DividendPayoutPoint,
    type EmployeesOverviewData,
    type EpsPeriodPoint,
    type EtfOverviewMetrics,
    type ExtendedFinancialRatios,
    type PerformanceMetric,
    type RelatedSymbolItem,
    type SeasonalsOverviewData,
    type UpcomingEarningsData,
} from '../utils/terminalOverviewAnalytics';
import {
    computeTechnicalSummary,
    resampleDailyToWeekly,
    type OhlcvBar,
    type TechnicalSummary,
    type TechnicalTimeframe,
} from '../utils/terminalTechnicalRating';

export type {
    AnalystRatingData,
    CompanyProfileData,
    CryptoOverviewMetrics,
    DividendOverviewData,
    DividendPayoutPoint,
    EmployeesOverviewData,
    EpsPeriodPoint,
    EtfOverviewMetrics,
    ExtendedFinancialRatios,
    PerformanceMetric,
    RelatedSymbolItem,
    SeasonalsOverviewData,
    TechnicalSummary,
    TechnicalTimeframe,
    UpcomingEarningsData,
};

export type AssetKind = 'equity' | 'etf' | 'index' | 'crypto';

export interface StockNewsItem {
    id: string;
    uuid?: string;
    title: string;
    link: string;
    storyUrl?: string;
    publisher: string;
    publishedAt: number;
    summary?: string;
    relatedTickers?: string[];
    isFlash?: boolean;
    isPaywall?: boolean;
    tags?: string[];
    source: 'tradingview' | 'yahoo-search' | 'yahoo-rss' | 'google-rss';
}

export interface StockNewsArticle {
    url: string;
    paragraphs: string[];
    imageUrl?: string;
    tags?: string[];
    isPaywallExcerpt?: boolean;
    fetchedAt: number;
}

export interface FinancialPeriodPoint {
    asOfDate: string;
    label: string;
    revenue: number | null;
    netIncome: number | null;
    netMarginPct: number | null;
    currency: string;
}

export interface StockOverviewData {
    symbol: string;
    assetKind: AssetKind;
    exchangeLabel: string;
    currency: string;
    sector?: string;
    industry?: string;
    // 10 Key Statistics
    volume: number | null;
    avgVolume30d: number | null;
    marketCap: number | null;
    dividendYieldPct: number | null;
    peTtm: number | null;
    basicEpsTtm: number | null;
    netIncomeFy: number | null;
    revenueFy: number | null;
    sharesOutstanding: number | null;
    beta1y: number | null;
    // Extended / More Financials
    fiftyTwoWeekHigh: number | null;
    fiftyTwoWeekLow: number | null;
    currentPrice: number | null;
    grossProfitFy: number | null;
    grossMarginPct: number | null;
    operatingIncomeFy: number | null;
    operatingMarginPct: number | null;
    freeCashFlowFy: number | null;
    annualCashDividendsPaid: number | null;
    trailingDividendPerShare: number | null;
    pbRatio: number | null;
    fiscalYearEnd?: string;
    // Earnings charts
    annualEarnings: FinancialPeriodPoint[];
    quarterlyEarnings: FinancialPeriodPoint[];
    // Extended TradingView-style Overview modules (1-12)
    performance?: PerformanceMetric[];
    technicals?: Partial<Record<TechnicalTimeframe, TechnicalSummary>>;
    analystRating?: AnalystRatingData | null;
    upcomingEarnings?: UpcomingEarningsData | null;
    epsHistory?: EpsPeriodPoint[];
    dividends?: DividendOverviewData | null;
    seasonals?: SeasonalsOverviewData | null;
    companyProfile?: CompanyProfileData | null;
    employees?: EmployeesOverviewData | null;
    relatedSymbols?: RelatedSymbolItem[];
    etfMetrics?: EtfOverviewMetrics | null;
    cryptoMetrics?: CryptoOverviewMetrics | null;
    extendedRatios?: ExtendedFinancialRatios | null;
    priceHistory1Y?: Array<{ date: string; close: number }>;
    fetchedAt: number;
}

export interface FundamentalsParsedResult {
    currency: string;
    revenueFy: number | null;
    netIncomeFy: number | null;
    grossProfitFy: number | null;
    operatingIncomeFy: number | null;
    freeCashFlowFy: number | null;
    annualCashDividendsPaid: number | null;
    trailingRevenue: number | null;
    trailingNetIncome: number | null;
    trailingCashDividendsPaid: number | null;
    sharesOutstanding: number | null;
    annualPeRatio: number | null;
    fiscalYearEnd?: string;
    annualEarnings: FinancialPeriodPoint[];
    quarterlyEarnings: FinancialPeriodPoint[];
    epsHistory?: EpsPeriodPoint[];
    totalCash?: number | null;
    totalDebt?: number | null;
    stockholdersEquity?: number | null;
    totalAssets?: number | null;
    currentAssets?: number | null;
    currentLiabilities?: number | null;
}

export const OVERVIEW_CACHE_TTL_MS = 30 * 60_000;
export const NEWS_CACHE_TTL_MS = 5 * 60_000;
export const ARTICLE_CACHE_TTL_MS = 15 * 60_000;
export const BENCHMARK_CACHE_TTL_MS = 30 * 60_000;
export const TWSE_BWIBBU_CACHE_TTL_MS = 30 * 60_000;
export const MAX_NEWS_ITEMS = 120;
export const MAX_EXTENDED_NEWS_ITEMS = 200;
const REQUEST_TIMEOUT_MS = 5_000;
const FALLBACK_REQUEST_TIMEOUT_MS = 2_500;

interface CacheEntry<T> {
    value: T;
    expiresAt: number;
}

const overviewCache = new Map<string, CacheEntry<StockOverviewData>>();
const newsCache = new Map<string, CacheEntry<StockNewsItem[]>>();
const articleCache = new Map<string, CacheEntry<StockNewsArticle>>();
const benchmarkCache = new Map<string, CacheEntry<Array<{ date: string; close: number }>>>();
const symbolExchangeCache = new Map<string, string>();
const inFlightNewsRequests = new Map<
    string,
    { promise: Promise<StockNewsItem[]>; listeners: Set<(items: StockNewsItem[]) => void> }
>();
const inFlightArticleRequests = new Map<string, Promise<StockNewsArticle>>();
let twseValuationCache: CacheEntry<Map<string, { pe: number | null; dividendYield: number | null; pb: number | null }>> | null = null;

export function clearTerminalInsightsCache(): void {
    overviewCache.clear();
    newsCache.clear();
    articleCache.clear();
    benchmarkCache.clear();
    symbolExchangeCache.clear();
    inFlightNewsRequests.clear();
    inFlightArticleRequests.clear();
    twseValuationCache = null;
}

function finiteOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function parseNumericString(raw: unknown): number | null {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (typeof raw !== 'string') return null;
    const cleaned = raw.replace(/,/g, '').trim();
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
}

export function classifyAssetKind(symbol: string, quoteType?: string): AssetKind {
    const sym = (symbol || '').trim().toUpperCase();
    const qt = (quoteType || '').trim().toUpperCase();
    if (sym.endsWith('-USD') || sym.endsWith('-USDT') || qt === 'CRYPTOCURRENCY') {
        return 'crypto';
    }
    if (sym.startsWith('^') || qt === 'INDEX') {
        return 'index';
    }
    if (qt === 'ETF' || qt === 'MUTUALFUND' || /^00\d{2,4}[A-Z]?\.TWO?$/.test(sym)) {
        return 'etf';
    }
    return 'equity';
}

export function computeAvgVolume30D(volumes: Array<number | null | undefined>): number | null {
    if (!Array.isArray(volumes) || volumes.length === 0) return null;
    const valid = volumes.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    if (valid.length === 0) return null;
    const window = valid.slice(-30);
    const sum = window.reduce((acc, v) => acc + v, 0);
    const avg = sum / window.length;
    return Number.isFinite(avg) && avg > 0 ? avg : null;
}

export function computeBeta1Y(
    assetSeries: Array<{ date: string; close: number }>,
    benchmarkSeries: Array<{ date: string; close: number }>,
): number | null {
    if (!Array.isArray(assetSeries) || !Array.isArray(benchmarkSeries)) return null;
    if (assetSeries.length < 21 || benchmarkSeries.length < 21) return null;

    const benchMap = new Map<string, number>();
    for (const point of benchmarkSeries) {
        if (point?.date && typeof point.close === 'number' && Number.isFinite(point.close) && point.close > 0) {
            benchMap.set(point.date, point.close);
        }
    }

    const aligned: Array<{ assetClose: number; benchClose: number }> = [];
    const seenDates = new Set<string>();
    const sortedAsset = [...assetSeries]
        .filter((p) => p?.date && typeof p.close === 'number' && Number.isFinite(p.close) && p.close > 0)
        .sort((a, b) => a.date.localeCompare(b.date));

    for (const point of sortedAsset) {
        if (seenDates.has(point.date)) continue;
        const benchClose = benchMap.get(point.date);
        if (benchClose !== undefined) {
            seenDates.add(point.date);
            aligned.push({ assetClose: point.close, benchClose });
        }
    }

    const returnsAsset: number[] = [];
    const returnsBench: number[] = [];
    for (let i = 1; i < aligned.length; i++) {
        const prevA = aligned[i - 1].assetClose;
        const currA = aligned[i].assetClose;
        const prevB = aligned[i - 1].benchClose;
        const currB = aligned[i].benchClose;
        const rA = (currA - prevA) / prevA;
        const rB = (currB - prevB) / prevB;
        if (Number.isFinite(rA) && Number.isFinite(rB)) {
            returnsAsset.push(rA);
            returnsBench.push(rB);
        }
    }

    const n = returnsAsset.length;
    if (n < 20) return null;

    const meanA = returnsAsset.reduce((s, r) => s + r, 0) / n;
    const meanB = returnsBench.reduce((s, r) => s + r, 0) / n;

    let cov = 0;
    let varB = 0;
    for (let i = 0; i < n; i++) {
        const dA = returnsAsset[i] - meanA;
        const dB = returnsBench[i] - meanB;
        cov += dA * dB;
        varB += dB * dB;
    }

    if (!Number.isFinite(varB) || varB <= 1e-12) return null;
    const beta = cov / varB;
    return Number.isFinite(beta) ? beta : null;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    rsquo: '’',
    lsquo: '‘',
    rdquo: '”',
    ldquo: '“',
    ndash: '–',
    mdash: '—',
    hellip: '…',
};

export function decodeHtmlEntities(text: string): string {
    if (!text) return '';
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const code = parseInt(entity.slice(2), 16);
            return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
        }
        if (entity.startsWith('#')) {
            const code = parseInt(entity.slice(1), 10);
            return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
        }
        return NAMED_HTML_ENTITIES[entity] ?? full;
    });
}

function unwrapCdata(raw: string): string {
    const trimmed = raw.trim();
    const match = trimmed.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i);
    return match ? match[1].trim() : trimmed;
}

function extractXmlTag(block: string, tagName: string): { value: string; attrs: string } | null {
    const regex = new RegExp(`<${tagName}(\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
    const match = block.match(regex);
    if (!match) return null;
    return {
        attrs: match[1] || '',
        value: unwrapCdata(match[2] || ''),
    };
}

function cleanPlainText(raw: string): string {
    if (!raw) return '';
    // Decode once first in case tags are HTML-escaped (e.g. Google News RSS description)
    const unescaped = decodeHtmlEntities(raw);
    const noTags = unescaped.replace(/<[^>]+>/g, ' ');
    return decodeHtmlEntities(noTags).replace(/\s+/g, ' ').trim();
}

function isSafeHttpUrl(url: string): boolean {
    return /^https?:\/\//i.test(url.trim());
}

export function parseRssNewsXml(xml: string, source: 'yahoo-rss' | 'google-rss'): StockNewsItem[] {
    if (!xml || typeof xml !== 'string') return [];
    if (/<title>\s*Sorry\.\.\.\s*<\/title>/i.test(xml) || !/<item[\s>]/i.test(xml)) {
        return [];
    }

    const items: StockNewsItem[] = [];
    const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    let match: RegExpExecArray | null;

    while ((match = itemRegex.exec(xml)) !== null) {
        const block = match[1];
        const titleTag = extractXmlTag(block, 'title');
        const linkTag = extractXmlTag(block, 'link');
        if (!titleTag || !linkTag) continue;

        const rawLink = decodeHtmlEntities(linkTag.value).trim();
        if (!isSafeHttpUrl(rawLink)) continue;

        const sourceTag = extractXmlTag(block, 'source');
        let publisher = sourceTag ? cleanPlainText(sourceTag.value) : '';
        let title = cleanPlainText(titleTag.value);
        if (!title) continue;

        if (source === 'google-rss' && publisher && title.endsWith(` - ${publisher}`)) {
            title = title.slice(0, -(` - ${publisher}`.length)).trim();
        }
        if (!publisher) {
            publisher = source === 'yahoo-rss' ? 'Yahoo Finance' : 'Google News';
        }

        const pubDateTag = extractXmlTag(block, 'pubDate');
        const parsedTime = pubDateTag ? Date.parse(pubDateTag.value) : NaN;
        const publishedAt = Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : 0;

        const descTag = extractXmlTag(block, 'description');
        let summary: string | undefined;
        if (descTag && source !== 'google-rss') {
            const plainDesc = cleanPlainText(descTag.value);
            if (plainDesc && plainDesc !== title) {
                summary = plainDesc.length > 400 ? `${plainDesc.slice(0, 397)}...` : plainDesc;
            }
        }

        const guidTag = extractXmlTag(block, 'guid');
        const guidVal = guidTag?.value ? cleanPlainText(guidTag.value) : '';
        const id = guidVal ? `${source}:${guidVal}` : `${source}:${rawLink}`;

        items.push({
            id,
            ...(source === 'yahoo-rss' && guidVal ? { uuid: guidVal } : {}),
            title,
            link: rawLink,
            publisher,
            publishedAt,
            ...(summary ? { summary } : {}),
            source,
        });
    }

    return items;
}

export function parseYahooSearchNews(json: any): StockNewsItem[] {
    const rawList = json?.news;
    if (!Array.isArray(rawList)) return [];

    const out: StockNewsItem[] = [];
    for (const raw of rawList) {
        if (!raw || typeof raw !== 'object') continue;
        const title = cleanPlainText(typeof raw.title === 'string' ? raw.title : '');
        const link = typeof raw.link === 'string' ? raw.link.trim() : '';
        if (!title || !isSafeHttpUrl(link)) continue;

        const rawTs = typeof raw.providerPublishTime === 'number' && Number.isFinite(raw.providerPublishTime)
            ? raw.providerPublishTime
            : 0;
        const publishedAt = rawTs > 0 ? (rawTs < 1e12 ? rawTs * 1000 : rawTs) : 0;
        const publisher = cleanPlainText(typeof raw.publisher === 'string' ? raw.publisher : '') || 'Yahoo Finance';
        const relatedTickers = Array.isArray(raw.relatedTickers)
            ? raw.relatedTickers.filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 5)
            : undefined;
        const uuidVal = typeof raw.uuid === 'string' ? raw.uuid.trim() : '';

        out.push({
            id: uuidVal ? `yahoo-search:${uuidVal}` : `yahoo-search:${link}`,
            ...(uuidVal ? { uuid: uuidVal } : {}),
            title,
            link,
            publisher,
            publishedAt,
            ...(relatedTickers && relatedTickers.length > 0 ? { relatedTickers } : {}),
            source: 'yahoo-search',
        });
    }

    return out;
}

const YAHOO_TW_META_NOISE_RE = /^(發起對話|廣告|\d+\s*則留言)$/i;

function parseYahooTwTimestamp(
    li: Element,
    link: string,
    index: number,
    nowMs: number,
): number {
    const timeDt = li.querySelector('time')?.getAttribute('datetime');
    if (timeDt) {
        const parsed = Date.parse(timeDt);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }

    const leafTexts = Array.from(li.querySelectorAll('span, div, time'))
        .filter((el) => el.children.length === 0 && !el.closest('h3, p, button'))
        .map((el) => cleanPlainText(el.textContent || ''))
        .filter(Boolean);

    for (const txt of leafTexts) {
        if (/^剛剛$/.test(txt)) return nowMs;
        const minM = txt.match(/^(\d+)\s*分鐘前$/);
        if (minM) return Math.max(0, nowMs - Number(minM[1]) * 60_000);
        const hrM = txt.match(/^(\d+)\s*小時前$/);
        if (hrM) return Math.max(0, nowMs - Number(hrM[1]) * 3_600_000);
        const dayM = txt.match(/^(\d+)\s*天前$/);
        if (dayM) return Math.max(0, nowMs - Number(dayM[1]) * 86_400_000);
        const dateM = txt.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
        if (dateM) return Date.UTC(Number(dateM[1]), Number(dateM[2]) - 1, Number(dateM[3]));
    }

    // Fallback for desktop HTML cards without relative text: infer recent UTC time from HHMMSSxxx suffix
    const slugMatch = link.match(/-(\d{2})(\d{2})(\d{2})\d{3}\.html/i);
    if (slugMatch) {
        const hh = Number(slugMatch[1]);
        const mm = Number(slugMatch[2]);
        const ss = Number(slugMatch[3]);
        if (hh <= 23 && mm <= 59 && ss <= 59) {
            const d = new Date(nowMs);
            let ts = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm, ss);
            if (ts > nowMs + 5 * 60_000) ts -= 86_400_000;
            return Math.max(0, ts);
        }
    }

    return Math.max(0, nowMs - (index + 1) * 180_000);
}

function isYahooTwTimeToken(text: string): boolean {
    return /^剛剛$/.test(text)
        || /^\d+\s*(分鐘前|小時前|天前|則留言)$/.test(text)
        || /^\d{4}年\d{1,2}月\d{1,2}日$/.test(text);
}

export function parseYahooTwNewsPage(html: string, nowMs = Date.now()): StockNewsItem[] {
    if (!html || typeof html !== 'string' || typeof DOMParser === 'undefined') return [];

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const cards = Array.from(doc.querySelectorAll('li[data-test-locator="stream-item"], li.js-stream-content'));
    if (cards.length === 0) return [];

    const out: StockNewsItem[] = [];
    const seenUrls = new Set<string>();

    cards.forEach((li, idx) => {
        const anchor = Array.from(li.querySelectorAll('a[href*="/news/"]'))
            .find((el) => /\/news\/.+\.html/i.test(el.getAttribute('href') || ''));
        if (!anchor) return;

        let link = (anchor.getAttribute('href') || '').trim();
        if (link.startsWith('/')) {
            link = `https://tw.stock.yahoo.com${link}`;
        }
        if (!isSafeHttpUrl(link)) return;

        const urlKey = normalizeUrlKey(link);
        if (seenUrls.has(urlKey)) return;

        const title = cleanPlainText(li.querySelector('h3')?.textContent || anchor.textContent || '');
        if (!title || title.length < 4) return;

        seenUrls.add(urlKey);
        const uuid = anchor.getAttribute('data-uuid')?.trim() || undefined;
        const publishedAt = parseYahooTwTimestamp(li, link, idx, nowMs);

        const pText = cleanPlainText(li.querySelector('p')?.textContent || '');
        const metaCandidates = Array.from(li.querySelectorAll('span, div'))
            .filter((el) => el.children.length === 0 && !el.closest('h3, p, button'))
            .map((el) => cleanPlainText(el.textContent || ''))
            .filter((t) => (
                t.length >= 2
                && t.length <= 28
                && !YAHOO_TW_META_NOISE_RE.test(t)
                && !isYahooTwTimeToken(t)
            ));

        let publisher = 'Yahoo股市';
        let summary: string | undefined;

        if (pText && (pText.length > 20 || /[。，！？]/.test(pText))) {
            summary = pText.length > 400 ? `${pText.slice(0, 397)}...` : pText;
            if (metaCandidates[0]) publisher = metaCandidates[0];
        } else if (
            pText
            && pText.length >= 2
            && pText.length <= 24
            && !YAHOO_TW_META_NOISE_RE.test(pText)
            && !isYahooTwTimeToken(pText)
        ) {
            publisher = pText;
        } else if (metaCandidates[0]) {
            publisher = metaCandidates[0];
        }

        out.push({
            id: uuid ? `yahoo-tw:${uuid}` : `yahoo-tw:${link}`,
            ...(uuid ? { uuid } : {}),
            title,
            link,
            publisher,
            publishedAt,
            ...(summary ? { summary } : {}),
            source: 'yahoo-rss',
        });
    });

    return out;
}

const TV_INDEX_MAP: Record<string, string> = {
    '^GSPC': 'SP:SPX',
    '^IXIC': 'NASDAQ:IXIC',
    '^DJI': 'DJ:DJI',
    '^SOX': 'NASDAQ:SOX',
    '^TWII': 'TWSE:TAIEX',
    '^VIX': 'TVC:VIX',
};

const TV_REVERSE_INDEX_MAP: Record<string, string> = {
    'SP:SPX': '^GSPC',
    'NASDAQ:IXIC': '^IXIC',
    'DJ:DJI': '^DJI',
    'NASDAQ:SOX': '^SOX',
    'TWSE:TAIEX': '^TWII',
    'TVC:VIX': '^VIX',
};

export function resolveTradingViewNewsSymbol(rawSymbol: string, yahooExchange?: string): string | null {
    const sym = toChartQuerySymbol(rawSymbol);
    if (!sym) return null;

    if (TV_INDEX_MAP[sym]) return TV_INDEX_MAP[sym];
    if (sym.endsWith('.TW')) return `TWSE:${sym.slice(0, -3)}`;
    if (sym.endsWith('.TWO')) return `TPEX:${sym.slice(0, -4)}`;
    if (sym.endsWith('-USD')) return `CRYPTO:${sym.slice(0, -4)}USD`;
    if (sym.endsWith('-USDT')) return `CRYPTO:${sym.slice(0, -5)}USD`;
    if (sym.startsWith('^')) return null;

    const exch = (yahooExchange || '').trim().toUpperCase();
    const tvTicker = sym.replace(/-/g, '.');
    if (exch === 'NMS' || exch === 'NGM' || exch === 'NCM' || exch === 'NASDAQ') {
        return `NASDAQ:${tvTicker}`;
    }
    if (exch === 'NYQ' || exch === 'NYSE') {
        return `NYSE:${tvTicker}`;
    }
    if (
        exch === 'ASE'
        || exch === 'PCX'
        || exch === 'BTS'
        || exch === 'AMEX'
        || exch === 'NYSEARCA'
        || exch === 'NYSE ARCA'
        || exch === 'CBOE'
    ) {
        return `AMEX:${tvTicker}`;
    }
    return null;
}

function mapTvRelatedTicker(rawSym: string): string | null {
    const clean = (rawSym || '').trim().toUpperCase();
    if (!clean) return null;
    if (TV_REVERSE_INDEX_MAP[clean]) return TV_REVERSE_INDEX_MAP[clean];

    const colonIdx = clean.indexOf(':');
    if (colonIdx === -1) return clean;
    const prefix = clean.slice(0, colonIdx);
    const code = clean.slice(colonIdx + 1);
    if (!code) return null;

    if (prefix === 'TWSE') return `${code}.TW`;
    if (prefix === 'TPEX') return `${code}.TWO`;
    if (prefix === 'CRYPTO') {
        if (code.endsWith('USDT') && code.length > 4) return `${code.slice(0, -4)}-USDT`;
        if (code.endsWith('USD') && code.length > 3) return `${code.slice(0, -3)}-USD`;
        return code;
    }
    if (prefix === 'NASDAQ' || prefix === 'NYSE' || prefix === 'AMEX' || prefix === 'NYSEARCA') {
        return code.replace(/\./g, '-');
    }
    return code;
}

export function parseTradingViewNews(json: any, language: 'zh' | 'en'): StockNewsItem[] {
    const rawItems = Array.isArray(json?.items) ? json.items : [];
    if (rawItems.length === 0) return [];

    const tvOrigin = language === 'zh' ? 'https://tw.tradingview.com' : 'https://www.tradingview.com';
    const out: StockNewsItem[] = [];

    for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') continue;
        if (raw.paywall || raw.permission === 'headline') continue;
        const title = cleanPlainText(typeof raw.title === 'string' ? raw.title : '');
        if (!title) continue;

        const rawTs = typeof raw.published === 'number' && Number.isFinite(raw.published) ? raw.published : 0;
        const publishedAt = rawTs > 0 ? (rawTs < 1e12 ? rawTs * 1000 : rawTs) : 0;

        const rawPath = typeof raw.storyPath === 'string' ? raw.storyPath.trim() : '';
        const storyUrl = rawPath.startsWith('/') ? `${tvOrigin}${rawPath}` : undefined;
        const rawLink = typeof raw.link === 'string' ? raw.link.trim() : '';
        const link = isSafeHttpUrl(rawLink) ? rawLink : (storyUrl && isSafeHttpUrl(storyUrl) ? storyUrl : '');
        if (!link) continue;

        const publisher = cleanPlainText(typeof raw.provider?.name === 'string' ? raw.provider.name : '') || 'TradingView';

        const tickerSet = new Set<string>();
        if (Array.isArray(raw.relatedSymbols)) {
            for (const symObj of raw.relatedSymbols) {
                const mapped = typeof symObj?.symbol === 'string' ? mapTvRelatedTicker(symObj.symbol) : null;
                if (mapped) tickerSet.add(mapped);
                if (tickerSet.size >= 5) break;
            }
        }
        const relatedTickers = tickerSet.size > 0 ? Array.from(tickerSet) : undefined;
        const isFlash = Boolean(raw.is_flash || raw.urgency === 1);
        const isPaywall = Boolean(raw.paywall || raw.permission === 'headline');
        const id = typeof raw.id === 'string' && raw.id
            ? `tradingview:${raw.id}`
            : `tradingview:${rawPath || link}`;

        out.push({
            id,
            title,
            link,
            ...(storyUrl && isSafeHttpUrl(storyUrl) ? { storyUrl } : {}),
            publisher,
            publishedAt,
            ...(relatedTickers ? { relatedTickers } : {}),
            ...(isFlash ? { isFlash: true } : {}),
            ...(isPaywall ? { isPaywall: true } : {}),
            source: 'tradingview',
        });
    }

    return out;
}

export function isBrokenYahooRedirectLink(link: string): boolean {
    return /^https?:\/\/finance\.yahoo\.com\/m\//i.test((link || '').trim());
}

function normalizeUrlKey(rawLink: string): string {
    try {
        const u = new URL(rawLink);
        const searchParams = new URLSearchParams(u.search);
        for (const key of Array.from(searchParams.keys())) {
            if (key.startsWith('utm_') || key === '.tsrc' || key === 'guccounter') {
                searchParams.delete(key);
            }
        }
        const qs = searchParams.toString();
        const pathname = u.pathname.replace(/\/+$/, '');
        return `${u.hostname.toLowerCase()}${pathname}${qs ? `?${qs}` : ''}`;
    } catch {
        return rawLink.trim().toLowerCase();
    }
}

function normalizeTitleKey(title: string): string {
    return title
        .toLowerCase()
        .replace(/[\s\-_:：,，.。!！?？'"`「」『』()（）[\]]+/g, '');
}

function richnessScore(item: StockNewsItem): number {
    let score = 0;
    if (item.source === 'tradingview') score += item.isPaywall ? 2 : 5;
    else if (item.source === 'yahoo-rss') score += 4;
    else if (item.source === 'yahoo-search') score += isBrokenYahooRedirectLink(item.link) ? 2 : 4;
    else score += 1;
    if (item.relatedTickers?.length) score += 2;
    if (item.summary) score += 1;
    if (item.publishedAt > 0) score += 1;
    return score;
}

function isGenericPublisher(publisher: string): boolean {
    return !publisher || publisher === 'Yahoo Finance' || publisher === 'Google News' || publisher === 'TradingView';
}

export function dedupeAndSortNews(items: StockNewsItem[], maxItems = 20): StockNewsItem[] {
    if (!Array.isArray(items) || items.length === 0) return [];

    const accepted: StockNewsItem[] = [];
    const seenUuid = new Map<string, number>();
    const seenUrl = new Map<string, number>();
    const seenTitle = new Map<string, number>();

    for (const item of items) {
        if (!item?.title || !item?.link || !isSafeHttpUrl(item.link)) continue;
        const uuidKey = item.uuid ? item.uuid.trim().toLowerCase() : '';
        const urlKey = normalizeUrlKey(item.link);
        const titleKey = normalizeTitleKey(item.title);
        const existingIdx = (uuidKey ? seenUuid.get(uuidKey) : undefined)
            ?? seenUrl.get(urlKey)
            ?? (titleKey ? seenTitle.get(titleKey) : undefined);

        if (existingIdx !== undefined) {
            const existing = accepted[existingIdx];
            const incomingWins = richnessScore(item) > richnessScore(existing);
            const winner = incomingWins ? item : existing;
            const loser = incomingWins ? existing : item;

            const bestLink = !isBrokenYahooRedirectLink(winner.link)
                ? winner.link
                : (!isBrokenYahooRedirectLink(loser.link) ? loser.link : winner.link);
            const bestPublisher = !isGenericPublisher(winner.publisher)
                ? winner.publisher
                : (!isGenericPublisher(loser.publisher) ? loser.publisher : winner.publisher);

            accepted[existingIdx] = {
                ...winner,
                ...(winner.uuid || loser.uuid ? { uuid: winner.uuid ?? loser.uuid } : {}),
                link: bestLink,
                publisher: bestPublisher,
                publishedAt: Math.max(winner.publishedAt, loser.publishedAt),
                ...(winner.relatedTickers || loser.relatedTickers
                    ? { relatedTickers: winner.relatedTickers ?? loser.relatedTickers }
                    : {}),
                ...(winner.summary || loser.summary
                    ? { summary: winner.summary ?? loser.summary }
                    : {}),
                ...(winner.storyUrl || loser.storyUrl
                    ? { storyUrl: winner.storyUrl ?? loser.storyUrl }
                    : {}),
                ...(winner.isFlash || loser.isFlash ? { isFlash: true } : {}),
            };
            if (uuidKey && !seenUuid.has(uuidKey)) seenUuid.set(uuidKey, existingIdx);
            seenUrl.set(normalizeUrlKey(bestLink), existingIdx);
            continue;
        }

        const idx = accepted.length;
        accepted.push(item);
        if (uuidKey) seenUuid.set(uuidKey, idx);
        seenUrl.set(urlKey, idx);
        if (titleKey) seenTitle.set(titleKey, idx);
    }

    return accepted
        .filter((item) => !isBrokenYahooRedirectLink(item.link))
        .sort((a, b) => b.publishedAt - a.publishedAt)
        .slice(0, maxItems);
}

interface RawSeriesEntry {
    asOfDate: string;
    raw: number;
    currency: string;
}

function extractSeriesEntries(resultArr: any[], fieldKey: string): RawSeriesEntry[] {
    const item = resultArr.find((r) => r?.meta?.type?.[0] === fieldKey);
    const list = item?.[fieldKey];
    if (!Array.isArray(list)) return [];

    const byDate = new Map<string, RawSeriesEntry>();
    for (const entry of list) {
        if (!entry || typeof entry.asOfDate !== 'string') continue;
        const raw = entry?.reportedValue?.raw;
        if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
        const currency = typeof entry.currencyCode === 'string' && entry.currencyCode.trim()
            ? entry.currencyCode.trim().toUpperCase()
            : '';
        byDate.set(entry.asOfDate, {
            asOfDate: entry.asOfDate,
            raw,
            currency,
        });
    }

    return Array.from(byDate.values()).sort((a, b) => a.asOfDate.localeCompare(b.asOfDate));
}

function formatQuarterlyLabel(asOfDate: string): string {
    const parts = asOfDate.split('-');
    if (parts.length < 2) return asOfDate;
    const yearShort = parts[0].slice(-2);
    const month = Number(parts[1]);
    const quarter = Number.isFinite(month) && month >= 1 && month <= 12
        ? Math.ceil(month / 3)
        : null;
    return quarter ? `'${yearShort} Q${quarter}` : asOfDate;
}

function buildEarningsSeries(
    revs: RawSeriesEntry[],
    nets: RawSeriesEntry[],
    mode: 'annual' | 'quarterly',
    maxCount: number,
    fallbackCurrency: string,
): FinancialPeriodPoint[] {
    const revMap = new Map<string, RawSeriesEntry>();
    const netMap = new Map<string, RawSeriesEntry>();
    const dates = new Set<string>();

    for (const r of revs) {
        revMap.set(r.asOfDate, r);
        dates.add(r.asOfDate);
    }
    for (const n of nets) {
        netMap.set(n.asOfDate, n);
        dates.add(n.asOfDate);
    }

    const sortedDates = Array.from(dates).sort((a, b) => a.localeCompare(b)).slice(-maxCount);
    return sortedDates.map((asOfDate) => {
        const revEntry = revMap.get(asOfDate);
        const netEntry = netMap.get(asOfDate);
        const revenue = revEntry ? revEntry.raw : null;
        const netIncome = netEntry ? netEntry.raw : null;
        const netMarginPct =
            revenue !== null && revenue > 0 && netIncome !== null && Number.isFinite((netIncome / revenue) * 100)
                ? (netIncome / revenue) * 100
                : null;
        const currency = revEntry?.currency || netEntry?.currency || fallbackCurrency;
        const label = mode === 'annual' ? asOfDate.slice(0, 4) : formatQuarterlyLabel(asOfDate);
        return {
            asOfDate,
            label,
            revenue,
            netIncome,
            netMarginPct,
            currency,
        };
    });
}

export function parseFundamentalsTimeseries(json: any, fallbackCurrency = 'USD'): FundamentalsParsedResult {
    const resultArr = Array.isArray(json?.timeseries?.result) ? json.timeseries.result : [];

    const annualRev = extractSeriesEntries(resultArr, 'annualOperatingRevenue');
    const annualRevAlt = annualRev.length > 0 ? annualRev : extractSeriesEntries(resultArr, 'annualTotalRevenue');
    const quarterlyRev = extractSeriesEntries(resultArr, 'quarterlyOperatingRevenue');
    const quarterlyRevAlt = quarterlyRev.length > 0 ? quarterlyRev : extractSeriesEntries(resultArr, 'quarterlyTotalRevenue');

    const annualNet = extractSeriesEntries(resultArr, 'annualNetIncome');
    const quarterlyNet = extractSeriesEntries(resultArr, 'quarterlyNetIncome');
    const annualGross = extractSeriesEntries(resultArr, 'annualGrossProfit');
    const annualOp = extractSeriesEntries(resultArr, 'annualOperatingIncome');
    const annualFcf = extractSeriesEntries(resultArr, 'annualFreeCashFlow');
    const annualDiv = extractSeriesEntries(resultArr, 'annualCashDividendsPaid');
    const annualPe = extractSeriesEntries(resultArr, 'annualPeRatio');

    const trailingRev = extractSeriesEntries(resultArr, 'trailingOperatingRevenue');
    const trailingNet = extractSeriesEntries(resultArr, 'trailingNetIncome');
    const trailingDiv = extractSeriesEntries(resultArr, 'trailingCashDividendsPaid');

    const qShares = extractSeriesEntries(resultArr, 'quarterlyOrdinarySharesNumber');
    const aShares = extractSeriesEntries(resultArr, 'annualOrdinarySharesNumber');

    const qDilutedEps = extractSeriesEntries(resultArr, 'quarterlyDilutedEPS');
    const qBasicEps = extractSeriesEntries(resultArr, 'quarterlyBasicEPS');
    const epsSeries = qDilutedEps.length > 0 ? qDilutedEps : qBasicEps;

    const qDebt = extractSeriesEntries(resultArr, 'quarterlyTotalDebt');
    const aDebt = extractSeriesEntries(resultArr, 'annualTotalDebt');
    const qCash = extractSeriesEntries(resultArr, 'quarterlyCashAndCashEquivalents');
    const aCash = extractSeriesEntries(resultArr, 'annualCashAndCashEquivalents');
    const qEquity = extractSeriesEntries(resultArr, 'quarterlyStockholdersEquity');
    const aEquity = extractSeriesEntries(resultArr, 'annualStockholdersEquity');
    const qAssets = extractSeriesEntries(resultArr, 'quarterlyTotalAssets');
    const aAssets = extractSeriesEntries(resultArr, 'annualTotalAssets');
    const qCurrAssets = extractSeriesEntries(resultArr, 'quarterlyCurrentAssets');
    const aCurrAssets = extractSeriesEntries(resultArr, 'annualCurrentAssets');
    const qCurrLiab = extractSeriesEntries(resultArr, 'quarterlyCurrentLiabilities');
    const aCurrLiab = extractSeriesEntries(resultArr, 'annualCurrentLiabilities');

    const latestOf = (arr: RawSeriesEntry[]): RawSeriesEntry | null => (arr.length > 0 ? arr[arr.length - 1] : null);

    const detectedCurrency =
        latestOf(annualRevAlt)?.currency
        || latestOf(quarterlyRevAlt)?.currency
        || latestOf(annualNet)?.currency
        || fallbackCurrency;

    const latestShares = positiveOrNull(latestOf(qShares)?.raw) ?? positiveOrNull(latestOf(aShares)?.raw);
    const latestAnnualDiv = latestOf(annualDiv);
    const latestTrailingDiv = latestOf(trailingDiv);
    const latestAnnualRev = latestOf(annualRevAlt);
    const latestAnnualNet = latestOf(annualNet);

    const epsHistory: EpsPeriodPoint[] = epsSeries.slice(-6).map((entry) => ({
        asOfDate: entry.asOfDate,
        label: formatQuarterlyLabel(entry.asOfDate),
        actualEps: finiteOrNull(entry.raw),
        estimateEps: null,
        surprisePct: null,
        currency: entry.currency || detectedCurrency || fallbackCurrency,
    }));

    return {
        currency: detectedCurrency || fallbackCurrency,
        revenueFy: finiteOrNull(latestAnnualRev?.raw),
        netIncomeFy: finiteOrNull(latestAnnualNet?.raw),
        grossProfitFy: finiteOrNull(latestOf(annualGross)?.raw),
        operatingIncomeFy: finiteOrNull(latestOf(annualOp)?.raw),
        freeCashFlowFy: finiteOrNull(latestOf(annualFcf)?.raw),
        annualCashDividendsPaid: latestAnnualDiv ? Math.abs(latestAnnualDiv.raw) : null,
        trailingRevenue: finiteOrNull(latestOf(trailingRev)?.raw),
        trailingNetIncome: finiteOrNull(latestOf(trailingNet)?.raw),
        trailingCashDividendsPaid: latestTrailingDiv ? Math.abs(latestTrailingDiv.raw) : null,
        sharesOutstanding: latestShares,
        annualPeRatio: positiveOrNull(latestOf(annualPe)?.raw),
        fiscalYearEnd: latestAnnualRev?.asOfDate ?? latestAnnualNet?.asOfDate,
        annualEarnings: buildEarningsSeries(annualRevAlt, annualNet, 'annual', 4, detectedCurrency || fallbackCurrency),
        quarterlyEarnings: buildEarningsSeries(quarterlyRevAlt, quarterlyNet, 'quarterly', 5, detectedCurrency || fallbackCurrency),
        epsHistory,
        totalCash: finiteOrNull(latestOf(qCash)?.raw ?? latestOf(aCash)?.raw),
        totalDebt: finiteOrNull(latestOf(qDebt)?.raw ?? latestOf(aDebt)?.raw),
        stockholdersEquity: finiteOrNull(latestOf(qEquity)?.raw ?? latestOf(aEquity)?.raw),
        totalAssets: finiteOrNull(latestOf(qAssets)?.raw ?? latestOf(aAssets)?.raw),
        currentAssets: finiteOrNull(latestOf(qCurrAssets)?.raw ?? latestOf(aCurrAssets)?.raw),
        currentLiabilities: finiteOrNull(latestOf(qCurrLiab)?.raw ?? latestOf(aCurrLiab)?.raw),
    };
}

export function formatCompactMetric(value: number | null | undefined, currency?: string): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const sign = value < 0 ? '−' : '';
    const abs = Math.abs(value);

    let formatted: string;
    if (abs >= 1e12) formatted = `${(abs / 1e12).toFixed(2)}T`;
    else if (abs >= 1e9) formatted = `${(abs / 1e9).toFixed(2)}B`;
    else if (abs >= 1e6) formatted = `${(abs / 1e6).toFixed(2)}M`;
    else if (abs >= 1e3) formatted = `${(abs / 1e3).toFixed(2)}K`;
    else formatted = abs >= 10 ? abs.toFixed(2) : abs.toFixed(2);

    const cur = currency?.trim();
    return cur ? `${sign}${formatted} ${cur}` : `${sign}${formatted}`;
}

export function formatRelativeNewsTime(timestampMs: number, language: 'zh' | 'en', nowMs = Date.now()): string {
    if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
    const diffMs = Math.max(0, nowMs - timestampMs);
    const diffMin = Math.floor(diffMs / 60_000);
    if (diffMin < 1) return language === 'zh' ? '剛剛' : 'Just now';
    if (diffMin < 60) return language === 'zh' ? `${diffMin} 分鐘前` : `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return language === 'zh' ? `${diffHr} 小時前` : `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays <= 7) return language === 'zh' ? `${diffDays} 天前` : `${diffDays}d ago`;
    const d = new Date(timestampMs);
    const month = d.getMonth() + 1;
    const day = d.getDate();
    return language === 'zh' ? `${month}月${day}日` : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatBannerNewsTimestamp(timestampMs: number, language: 'zh' | 'en'): string {
    if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
    const d = new Date(timestampMs);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (language === 'zh') {
        return `${hh}:${mm} · ${d.getMonth() + 1}月${d.getDate()}日`;
    }
    const dateStr = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${hh}:${mm} · ${dateStr}`;
}

async function fetchTextViaProxy(
    url: string,
    timeoutMs = REQUEST_TIMEOUT_MS,
    fallbackTimeoutMs = FALLBACK_REQUEST_TIMEOUT_MS,
    options?: { fallbackOnWorker403?: boolean },
): Promise<string | null> {
    const { text } = await fetchTextWithFallback(url, {
        timeoutMs,
        fallbackTimeoutMs,
        ...(options?.fallbackOnWorker403 ? { fallbackOnWorker403: true } : {}),
        workerFetch: async (targetUrl, ms) => {
            const response = await fetchViaProxy(targetUrl, ms);
            if (response) return { response, status: response.status };
            const status = consumeLastWorkerStatus(targetUrl);
            return status !== undefined ? { response: null, status } : { response: null };
        },
    });
    return text;
}

async function fetchJsonViaProxy(
    url: string,
    timeoutMs = REQUEST_TIMEOUT_MS,
    fallbackTimeoutMs = FALLBACK_REQUEST_TIMEOUT_MS,
    options?: { fallbackOnWorker403?: boolean },
): Promise<any | null> {
    const text = await fetchTextViaProxy(url, timeoutMs, fallbackTimeoutMs, options);
    if (!text) return null;
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

const EXCHANGE_DISPLAY_MAP: Record<string, string> = {
    NMS: 'NASDAQ',
    NGM: 'NASDAQ',
    NCM: 'NASDAQ',
    NYQ: 'NYSE',
    ASE: 'AMEX',
    PCX: 'NYSE Arca',
    BTS: 'CBOE',
    TAI: 'TWSE',
    TWO: 'TPEx',
    CCC: 'Crypto',
    SNP: 'S&P Index',
    DJI: 'Dow Jones',
};

function resolveExchangeLabel(symbol: string, exchDisp?: string, metaExchangeName?: string): string {
    const trimmed = exchDisp?.trim();
    if (trimmed && !EXCHANGE_DISPLAY_MAP[trimmed]) {
        return trimmed;
    }
    if (trimmed && EXCHANGE_DISPLAY_MAP[trimmed]) {
        return EXCHANGE_DISPLAY_MAP[trimmed];
    }
    if (metaExchangeName && EXCHANGE_DISPLAY_MAP[metaExchangeName]) {
        return EXCHANGE_DISPLAY_MAP[metaExchangeName];
    }
    if (metaExchangeName?.trim()) return metaExchangeName.trim();
    const market = inferTerminalMarket(symbol);
    if (market === 'TW') return symbol.endsWith('.TWO') ? 'TPEx' : 'TWSE';
    if (market === 'Crypto') return 'Crypto';
    if (market === 'Index') return 'Index';
    return 'US';
}

function extractChartSeries(chartJson: any): {
    meta: any;
    series: Array<{ date: string; close: number }>;
    ohlcv: OhlcvBar[];
    volumes: number[];
    dividends: DividendPayoutPoint[];
    high52w: number | null;
    low52w: number | null;
    trailingDividendPerShare: number | null;
} | null {
    const result = chartJson?.chart?.result?.[0];
    if (!result) return null;
    const meta = result.meta || {};
    const tsList = Array.isArray(result.timestamp) ? result.timestamp : [];
    const q = result.indicators?.quote?.[0] || {};
    const opens = Array.isArray(q.open) ? q.open : [];
    const closes = Array.isArray(q.close) ? q.close : [];
    const highs = Array.isArray(q.high) ? q.high : [];
    const lows = Array.isArray(q.low) ? q.low : [];
    const vols = Array.isArray(q.volume) ? q.volume : [];

    const validTimestamps = tsList.filter((t: unknown): t is number => typeof t === 'number' && Number.isFinite(t));
    const latestTs = validTimestamps.length > 0 ? Math.max(...validTimestamps) : Math.floor(Date.now() / 1000);
    const cutoff365 = latestTs - 365 * 86_400;

    const series: Array<{ date: string; close: number }> = [];
    const ohlcv: OhlcvBar[] = [];
    const volumes: number[] = [];
    let derivedHigh: number | null = null;
    let derivedLow: number | null = null;

    for (let i = 0; i < tsList.length; i++) {
        const ts = tsList[i];
        const o = opens[i];
        const c = closes[i];
        const h = highs[i];
        const l = lows[i];
        const v = vols[i];

        if (typeof ts === 'number' && Number.isFinite(ts) && typeof c === 'number' && Number.isFinite(c) && c > 0) {
            const date = new Date(ts * 1000).toISOString().slice(0, 10);
            series.push({ date, close: c });
            const safeOpen = typeof o === 'number' && Number.isFinite(o) && o > 0 ? o : c;
            const safeHigh = typeof h === 'number' && Number.isFinite(h) && h > 0 ? Math.max(h, safeOpen, c) : Math.max(safeOpen, c);
            const safeLow = typeof l === 'number' && Number.isFinite(l) && l > 0 ? Math.min(l, safeOpen, c) : Math.min(safeOpen, c);
            const safeVol = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
            ohlcv.push({
                timestampSec: ts,
                date,
                open: safeOpen,
                high: safeHigh,
                low: safeLow,
                close: c,
                volume: safeVol,
            });
        }
        if (typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff365) {
            if (typeof h === 'number' && Number.isFinite(h) && h > 0) {
                derivedHigh = derivedHigh === null ? h : Math.max(derivedHigh, h);
            }
            if (typeof l === 'number' && Number.isFinite(l) && l > 0) {
                derivedLow = derivedLow === null ? l : Math.min(derivedLow, l);
            }
        }
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
            volumes.push(v);
        }
    }

    const dividends: DividendPayoutPoint[] = [];
    const divByDate = new Map<string, DividendPayoutPoint>();
    const rawDivs = result.events?.dividends;
    if (rawDivs && typeof rawDivs === 'object') {
        for (const item of Object.values(rawDivs) as Array<{ amount?: number; date?: number }>) {
            const amt = item?.amount;
            const dateSec = item?.date;
            if (typeof amt === 'number' && Number.isFinite(amt) && amt > 0 && typeof dateSec === 'number' && Number.isFinite(dateSec)) {
                const dateStr = new Date(dateSec * 1000).toISOString().slice(0, 10);
                divByDate.set(dateStr, { date: dateStr, timestampSec: dateSec, amount: amt });
            }
        }
        dividends.push(...Array.from(divByDate.values()).sort((a, b) => a.timestampSec - b.timestampSec));
    }

    const trailingDivSum = dividends
        .filter((d) => d.timestampSec >= cutoff365 && d.timestampSec <= latestTs + 86_400)
        .reduce((sum, d) => sum + d.amount, 0);
    const trailingDividendPerShare = trailingDivSum > 0 ? trailingDivSum : null;

    return {
        meta,
        series,
        ohlcv,
        volumes,
        dividends,
        high52w: positiveOrNull(meta.fiftyTwoWeekHigh) ?? derivedHigh,
        low52w: positiveOrNull(meta.fiftyTwoWeekLow) ?? derivedLow,
        trailingDividendPerShare,
    };
}

async function fetchBenchmarkSeries(benchmarkSym: string, forceRefresh = false): Promise<Array<{ date: string; close: number }>> {
    const cached = benchmarkCache.get(benchmarkSym);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        return cached.value;
    }
    const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(benchmarkSym)}?interval=1d&range=1y`;
    const json = await fetchJsonViaProxy(url);
    const parsed = extractChartSeries(json);
    const series = parsed?.series ?? [];
    if (series.length >= 20) {
        benchmarkCache.set(benchmarkSym, {
            value: series,
            expiresAt: Date.now() + BENCHMARK_CACHE_TTL_MS,
        });
    }
    return series;
}

async function fetchTwseValuationMap(forceRefresh = false): Promise<Map<string, { pe: number | null; dividendYield: number | null; pb: number | null }>> {
    if (!forceRefresh && twseValuationCache && twseValuationCache.expiresAt > Date.now()) {
        return twseValuationCache.value;
    }
    const map = new Map<string, { pe: number | null; dividendYield: number | null; pb: number | null }>();
    const json = await fetchJsonViaProxy('https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL');
    if (Array.isArray(json)) {
        for (const row of json) {
            const code = typeof row?.Code === 'string' ? row.Code.trim().toUpperCase() : '';
            if (!code) continue;
            map.set(code, {
                pe: positiveOrNull(parseNumericString(row.PEratio)),
                dividendYield: finiteOrNull(parseNumericString(row.DividendYield)),
                pb: positiveOrNull(parseNumericString(row.PBratio)),
            });
        }
        if (map.size > 0) {
            twseValuationCache = {
                value: map,
                expiresAt: Date.now() + TWSE_BWIBBU_CACHE_TTL_MS,
            };
        }
    }
    return map;
}

function buildGoogleNewsRssUrl(sym: string, language: 'zh' | 'en', displayName?: string): string {
    const bareCode = sym.replace(/\.(TW|TWO)$/, '').replace(/-(USD|USDT)$/, '');
    const cleanDisplayName = displayName && displayName !== sym
        ? displayName.replace(/\([^)]*\)/g, '').trim()
        : '';
    const googleQuery = sym.endsWith('.TW') || sym.endsWith('.TWO')
        ? [cleanDisplayName, bareCode].filter(Boolean).join(' ')
        : [bareCode, cleanDisplayName].filter(Boolean).join(' ');
    const hl = language === 'zh' ? 'zh-TW' : 'en-US';
    const gl = language === 'zh' ? 'TW' : 'US';
    const ceid = language === 'zh' ? 'TW:zh-Hant' : 'US:en';
    return `https://news.google.com/rss/search?q=${encodeURIComponent(googleQuery || sym)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;
}

export async function fetchStockNews(
    rawSymbol: string,
    options?: {
        language?: 'zh' | 'en';
        displayName?: string;
        exchange?: string;
        forceRefresh?: boolean;
        onPartial?: (items: StockNewsItem[]) => void;
    },
): Promise<StockNewsItem[]> {
    const sym = toChartQuerySymbol(rawSymbol);
    if (!sym) return [];
    const language = options?.language ?? 'zh';
    const forceRefresh = options?.forceRefresh ?? false;
    const cacheKey = `${sym}:${language}`;

    const cached = newsCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        return cached.value;
    }

    if (!forceRefresh) {
        const existingInFlight = inFlightNewsRequests.get(cacheKey);
        if (existingInFlight) {
            if (options?.onPartial) {
                existingInFlight.listeners.add(options.onPartial);
            }
            return existingInFlight.promise;
        }
    }

    const listeners = new Set<(items: StockNewsItem[]) => void>();
    if (options?.onPartial) {
        listeners.add(options.onPartial);
    }

    const promise = (async (): Promise<StockNewsItem[]> => {
        const encSym = encodeURIComponent(sym);
        const langParam = language === 'zh' ? 'zh-Hant-TW' : 'en-US';
        const regionParam = language === 'zh' ? 'TW' : 'US';
        const tvLang = language === 'zh' ? 'zh-Hant' : 'en';

        const searchUrl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encSym}&newsCount=15&quotesCount=1&lang=${langParam}&region=${regionParam}&enableFuzzyQuery=false`;
        const isTwStock = sym.endsWith('.TW') || sym.endsWith('.TWO');
        // feeds.finance.yahoo.com systematically 429s under zh/TW headers; skip it in primary batch there.
        const rssUrl = language === 'en' && !isTwStock
            ? `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encSym}&region=${regionParam}&lang=${langParam}`
            : null;
        const twRssUrl = isTwStock ? `https://tw.stock.yahoo.com/rss?s=${encSym}` : null;
        const twNewsPageUrl = (language === 'zh' || isTwStock) && !sym.startsWith('^')
            ? `https://tw.stock.yahoo.com/quote/${encSym}/news`
            : null;

        let networkSucceeded = false;
        const tvCollected: StockNewsItem[] = [];
        const searchCollected: StockNewsItem[] = [];
        const rssCollected: StockNewsItem[] = [];
        const twPageCollected: StockNewsItem[] = [];
        const extraCollected: StockNewsItem[] = [];
        let lastEmittedCount = 0;
        let lastEmittedTopId = '';

        const getAllCollected = (): StockNewsItem[] => [
            ...tvCollected,
            ...searchCollected,
            ...rssCollected,
            ...twPageCollected,
            ...extraCollected,
        ];

        const emitPartial = () => {
            if (listeners.size === 0) return;
            const current = getAllCollected();
            if (current.length === 0) return;
            const partial = dedupeAndSortNews(current, MAX_NEWS_ITEMS);
            if (partial.length === 0) return;
            const topId = partial[0].id;
            if (partial.length === lastEmittedCount && topId === lastEmittedTopId) return;
            lastEmittedCount = partial.length;
            lastEmittedTopId = topId;
            for (const cb of listeners) {
                try {
                    cb(partial);
                } catch {
                    // Ignore subscriber callback errors
                }
            }
        };

        const fetchTvNewsBySymbol = async (
            tvSym: string,
            tvLangOverride: 'zh-Hant' | 'en' = tvLang,
        ): Promise<StockNewsItem[]> => {
            const tvUrl = `https://news-mediator.tradingview.com/news-flow/v2/news?filter=lang:${tvLangOverride}&filter=symbol:${encodeURIComponent(tvSym)}&client=screener&streaming=false`;
            const json = await fetchJsonViaProxy(tvUrl, REQUEST_TIMEOUT_MS, FALLBACK_REQUEST_TIMEOUT_MS);
            if (json) networkSucceeded = true;
            return json ? parseTradingViewNews(json, tvLangOverride === 'en' ? 'en' : 'zh') : [];
        };

        const knownExchange = options?.exchange || symbolExchangeCache.get(sym);
        const initialTvSym = resolveTradingViewNewsSymbol(sym, knownExchange);

        const searchAndTvPromise = fetchJsonViaProxy(
            searchUrl,
            REQUEST_TIMEOUT_MS,
            FALLBACK_REQUEST_TIMEOUT_MS,
        ).then(async (searchJson) => {
            let searchExchange = knownExchange;
            if (searchJson) {
                networkSucceeded = true;
                const searchItems = parseYahooSearchNews(searchJson);
                if (searchItems.length > 0) {
                    searchCollected.push(...searchItems);
                    emitPartial();
                }
                const q = searchJson?.quotes?.[0];
                const rawExch = typeof q?.exchange === 'string' && q.exchange
                    ? q.exchange
                    : (typeof q?.exchDisp === 'string' ? q.exchDisp : '');
                if (rawExch) {
                    searchExchange = rawExch;
                    symbolExchangeCache.set(sym, rawExch);
                }
            }

            if (initialTvSym) return;

            const derivedTvSym = resolveTradingViewNewsSymbol(sym, searchExchange);
            if (derivedTvSym) {
                try {
                    const tvItems = await fetchTvNewsBySymbol(derivedTvSym);
                    if (tvItems.length > 0) {
                        tvCollected.push(...tvItems);
                        emitPartial();
                    }
                } catch {
                    // Non-critical secondary feed
                }
                return;
            }

            // Bare US symbol when Yahoo Search failed/429 or omitted exchange: probe NASDAQ & NYSE in parallel.
            if (!sym.startsWith('^') && !isTwStock && !sym.endsWith('-USD') && !sym.endsWith('-USDT')) {
                const tvTicker = sym.replace(/-/g, '.');
                const [nasdaqRes, nyseRes] = await Promise.allSettled([
                    fetchTvNewsBySymbol(`NASDAQ:${tvTicker}`),
                    fetchTvNewsBySymbol(`NYSE:${tvTicker}`),
                ]);
                const nasdaqItems = nasdaqRes.status === 'fulfilled' ? nasdaqRes.value : [];
                const nyseItems = nyseRes.status === 'fulfilled' ? nyseRes.value : [];
                if (nasdaqItems.length > 0) {
                    symbolExchangeCache.set(sym, 'NASDAQ');
                    tvCollected.push(...nasdaqItems);
                }
                if (nyseItems.length > 0) {
                    symbolExchangeCache.set(sym, 'NYSE');
                    tvCollected.push(...nyseItems);
                }
                if (nasdaqItems.length > 0 || nyseItems.length > 0) {
                    emitPartial();
                }
            }
        });

        const rssPromise = rssUrl
            ? fetchTextViaProxy(rssUrl, REQUEST_TIMEOUT_MS, FALLBACK_REQUEST_TIMEOUT_MS).then((xml) => {
                if (xml === null) return;
                networkSucceeded = true;
                const parsed = parseRssNewsXml(xml, 'yahoo-rss');
                if (parsed.length > 0) {
                    rssCollected.push(...parsed);
                    emitPartial();
                }
            })
            : Promise.resolve();

        const twRssPromise = twRssUrl
            ? fetchTextViaProxy(twRssUrl, REQUEST_TIMEOUT_MS, FALLBACK_REQUEST_TIMEOUT_MS).then((xml) => {
                if (xml === null) return;
                networkSucceeded = true;
                const parsed = parseRssNewsXml(xml, 'yahoo-rss');
                if (parsed.length > 0) {
                    rssCollected.push(...parsed);
                    emitPartial();
                }
            })
            : Promise.resolve();

        const twPagePromise = twNewsPageUrl
            ? fetchTextViaProxy(twNewsPageUrl, 6_500, 3_000).then((html) => {
                if (!html) return;
                const parsed = parseYahooTwNewsPage(html);
                if (parsed.length > 0) {
                    networkSucceeded = true;
                    twPageCollected.push(...parsed);
                    emitPartial();
                }
            })
            : Promise.resolve();

        const tvInitialPromise = initialTvSym
            ? fetchTvNewsBySymbol(initialTvSym).then((items) => {
                if (items.length > 0) {
                    tvCollected.push(...items);
                    emitPartial();
                }
            })
            : Promise.resolve();

        await Promise.allSettled([
            searchAndTvPromise,
            rssPromise,
            twRssPromise,
            twPagePromise,
            tvInitialPromise,
        ]);

        let combined = dedupeAndSortNews(getAllCollected(), MAX_NEWS_ITEMS);

        // Supplement with Google News RSS and English Yahoo Search if local results are sparse
        if (combined.length < 5) {
            const googleUrl = buildGoogleNewsRssUrl(sym, language, options?.displayName);
            const extraPromises: Array<Promise<StockNewsItem[]>> = [
                fetchTextViaProxy(googleUrl, REQUEST_TIMEOUT_MS, FALLBACK_REQUEST_TIMEOUT_MS).then((xml) => {
                    if (xml !== null) networkSucceeded = true;
                    return xml ? parseRssNewsXml(xml, 'google-rss') : [];
                }),
            ];

            if (language === 'zh' && combined.length < 3) {
                const enSearchUrl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encSym}&newsCount=12&quotesCount=0&lang=en-US&region=US&enableFuzzyQuery=false`;
                extraPromises.push(
                    fetchJsonViaProxy(enSearchUrl, REQUEST_TIMEOUT_MS, FALLBACK_REQUEST_TIMEOUT_MS).then((json) => {
                        if (json) networkSucceeded = true;
                        return json ? parseYahooSearchNews(json) : [];
                    }),
                );
            }

            const extraResults = await Promise.allSettled(extraPromises);
            for (const r of extraResults) {
                if (r.status === 'fulfilled' && r.value.length > 0) {
                    extraCollected.push(...r.value);
                }
            }
            combined = dedupeAndSortNews(getAllCollected(), MAX_NEWS_ITEMS);
        }

        if (!networkSucceeded && combined.length === 0) {
            throw new Error('Unable to load news feeds');
        }

        newsCache.set(cacheKey, {
            value: combined,
            expiresAt: Date.now() + NEWS_CACHE_TTL_MS,
        });
        return combined;
    })().finally(() => {
        inFlightNewsRequests.delete(cacheKey);
    });

    if (!forceRefresh) {
        inFlightNewsRequests.set(cacheKey, { promise, listeners });
    }
    return promise;
}

export async function fetchMoreStockNews(
    rawSymbol: string,
    existingItems: StockNewsItem[],
    options?: {
        language?: 'zh' | 'en';
        displayName?: string;
        exchange?: string;
    },
): Promise<StockNewsItem[]> {
    const sym = toChartQuerySymbol(rawSymbol);
    if (!sym) return existingItems;
    const language = options?.language ?? 'zh';
    const cacheKey = `${sym}:${language}`;
    const knownExchange = options?.exchange || symbolExchangeCache.get(sym);
    const tvSym = resolveTradingViewNewsSymbol(sym, knownExchange);
    const altTvLang: 'zh-Hant' | 'en' = language === 'zh' ? 'en' : 'zh-Hant';
    const googleUrl = buildGoogleNewsRssUrl(sym, language, options?.displayName);

    const extraPromises: Array<Promise<StockNewsItem[]>> = [
        fetchTextViaProxy(googleUrl, REQUEST_TIMEOUT_MS, FALLBACK_REQUEST_TIMEOUT_MS)
            .then((xml) => (xml ? parseRssNewsXml(xml, 'google-rss') : [])),
    ];

    if (tvSym) {
        const tvUrl = `https://news-mediator.tradingview.com/news-flow/v2/news?filter=lang:${altTvLang}&filter=symbol:${encodeURIComponent(tvSym)}&client=screener&streaming=false`;
        extraPromises.push(
            fetchJsonViaProxy(tvUrl, REQUEST_TIMEOUT_MS, FALLBACK_REQUEST_TIMEOUT_MS)
                .then((json) => (json ? parseTradingViewNews(json, altTvLang === 'en' ? 'en' : 'zh') : [])),
        );
    }

    if (language === 'zh') {
        const enSearchUrl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(sym)}&newsCount=20&quotesCount=0&lang=en-US&region=US&enableFuzzyQuery=false`;
        extraPromises.push(
            fetchJsonViaProxy(enSearchUrl, REQUEST_TIMEOUT_MS, FALLBACK_REQUEST_TIMEOUT_MS)
                .then((json) => (json ? parseYahooSearchNews(json) : [])),
        );
    }

    const extraCollected: StockNewsItem[] = [];
    const results = await Promise.allSettled(extraPromises);
    for (const r of results) {
        if (r.status === 'fulfilled' && r.value.length > 0) {
            extraCollected.push(...r.value);
        }
    }

    const merged = dedupeAndSortNews([...existingItems, ...extraCollected], MAX_EXTENDED_NEWS_ITEMS);
    newsCache.set(cacheKey, {
        value: merged,
        expiresAt: Date.now() + NEWS_CACHE_TTL_MS,
    });
    return merged;
}

const YAHOO_BOILERPLATE_RE = /^(加入為\s*Google|將\s*Yahoo\s*加入\s*Google|將\s*Yahoo\s*設為首選|相關股票|相關新聞|更多\s*Yahoo\s*奇摩股市新聞|延伸閱讀|更多報導|看更多相關新聞|看更多|下載\s*Yahoo|點我加入|更多鉅亨報導|原始文章|廣告$)/i;

function extractJsonLdArticle(doc: Document): { articleBody?: string; description?: string; imageUrl?: string } {
    const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
    let articleBody: string | undefined;
    let description: string | undefined;
    let imageUrl: string | undefined;

    const visit = (node: any) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            node.forEach(visit);
            return;
        }
        if (Array.isArray(node['@graph'])) {
            node['@graph'].forEach(visit);
        }
        const rawType = node['@type'];
        const types = Array.isArray(rawType) ? rawType : [rawType];
        const isArticle = types.some((t) => t === 'NewsArticle' || t === 'Article' || t === 'ReportageNewsArticle');
        if (!isArticle) return;

        if (!articleBody && typeof node.articleBody === 'string' && node.articleBody.trim()) {
            articleBody = cleanPlainText(node.articleBody);
        }
        if (!description && typeof node.description === 'string' && node.description.trim()) {
            description = cleanPlainText(node.description);
        }
        if (!imageUrl) {
            const img = node.image;
            const candidate = typeof img === 'string'
                ? img
                : Array.isArray(img)
                    ? (typeof img[0] === 'string' ? img[0] : img[0]?.url)
                    : img?.url;
            if (typeof candidate === 'string' && isSafeHttpUrl(candidate)) {
                imageUrl = candidate.trim();
            }
        }
    };

    for (const el of scripts) {
        const raw = el.textContent?.trim();
        if (!raw) continue;
        try {
            visit(JSON.parse(raw));
        } catch {
            // Ignore malformed JSON-LD blocks
        }
    }

    return { articleBody, description, imageUrl };
}

function pushCleanParagraph(
    out: string[],
    seen: Set<string>,
    rawText: string,
    headlineKey: string,
    minLen: number,
): void {
    const cleaned = cleanPlainText(rawText);
    if (!cleaned || cleaned.length < minLen) return;
    if (headlineKey && normalizeTitleKey(cleaned) === headlineKey) return;
    if (seen.has(cleaned)) return;
    seen.add(cleaned);
    out.push(cleaned);
}

function stripNoiseNodes(root: Element, extraSelectors: string[] = []): Element {
    const clone = root.cloneNode(true) as Element;
    const selectors = [
        'nav',
        'aside',
        'header',
        'footer',
        'script',
        'style',
        'noscript',
        'form',
        'button',
        'svg',
        ...extraSelectors,
    ];
    for (const sel of selectors) {
        clone.querySelectorAll(sel).forEach((el) => el.remove());
    }
    return clone;
}

export function parseArticleHtml(
    html: string,
    url: string,
    headline?: string,
): Omit<StockNewsArticle, 'url' | 'fetchedAt'> {
    if (!html || typeof html !== 'string' || typeof DOMParser === 'undefined') {
        return { paragraphs: [] };
    }
    if (html.includes('err=404') && html.length < 4000) {
        return { paragraphs: [], isPaywallExcerpt: true };
    }

    let hostname = '';
    try {
        hostname = new URL(url).hostname.toLowerCase();
    } catch {
        hostname = '';
    }

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const headlineKey = headline ? normalizeTitleKey(headline) : '';
    const ld = extractJsonLdArticle(doc);
    const paragraphs: string[] = [];
    const seen = new Set<string>();
    const tags: string[] = [];
    let imageUrl = ld.imageUrl;
    let isPaywallExcerpt = false;

    if (hostname.endsWith('tradingview.com')) {
        imageUrl = undefined;
        const tagSeen = new Set<string>();
        doc.querySelectorAll('[data-qa-id="news-tags-list"] a').forEach((a) => {
            const t = cleanPlainText(a.textContent || '');
            if (t && !tagSeen.has(t) && tags.length < 5) {
                tagSeen.add(t);
                tags.push(t);
            }
        });

        const bodyRoot = doc.querySelector('article [class*="body-"]') || doc.querySelector('article');
        if (bodyRoot) {
            const cleanRoot = stripNoiseNodes(bodyRoot, [
                '[class*="breadcrumbs"]',
                '[class*="symbolsContainer"]',
                '[data-qa-id="news-tags-list"]',
            ]);
            cleanRoot.querySelectorAll('p').forEach((p) => {
                pushCleanParagraph(paragraphs, seen, p.textContent || '', headlineKey, 4);
            });
        }

        if (paragraphs.length === 0) {
            if (ld.articleBody) {
                ld.articleBody.split(/\n{2,}/).forEach((part) => {
                    pushCleanParagraph(paragraphs, seen, part, headlineKey, 4);
                });
            } else if (ld.description) {
                pushCleanParagraph(paragraphs, seen, ld.description, headlineKey, 4);
                if (paragraphs.length > 0) isPaywallExcerpt = true;
            }
        }
    } else if (hostname.endsWith('yahoo.com')) {
        const heroSrc = doc.querySelector('[data-component="blocks"] figure img, .caas-body img')?.getAttribute('src')
            || doc.querySelector('meta[property="og:image"]')?.getAttribute('content')
            || '';
        if (heroSrc && isSafeHttpUrl(heroSrc) && !heroSrc.includes('yahoo_finance')) {
            imageUrl = heroSrc.trim();
        }

        const blockContainers = Array.from(doc.querySelectorAll('[data-component="blocks"]'));
        const roots = blockContainers.length > 0
            ? blockContainers
            : Array.from(doc.querySelectorAll('.caas-body, article'));

        for (const root of roots) {
            const cleanRoot = stripNoiseNodes(root, [
                'figure',
                '[class*="related"]',
                '[data-test-locator="related-stocks"]',
                '[class*="caas-readmore"]',
            ]);
            cleanRoot.querySelectorAll('p').forEach((p) => {
                const raw = cleanPlainText(p.textContent || '');
                if (!raw || YAHOO_BOILERPLATE_RE.test(raw)) return;
                pushCleanParagraph(paragraphs, seen, raw, headlineKey, 4);
            });
        }

        if (paragraphs.length === 0 && ld.articleBody) {
            ld.articleBody.split(/\n{2,}/).forEach((part) => {
                pushCleanParagraph(paragraphs, seen, part, headlineKey, 4);
            });
        }
        if (paragraphs.length === 0 && ld.description) {
            pushCleanParagraph(paragraphs, seen, ld.description, headlineKey, 4);
            if (paragraphs.length > 0) isPaywallExcerpt = true;
        }
    } else {
        const heroSrc = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
        if (!imageUrl && heroSrc && isSafeHttpUrl(heroSrc)) {
            imageUrl = heroSrc.trim();
        }

        const container = doc.querySelector('article') || doc.querySelector('main') || doc.body;
        if (container) {
            const cleanRoot = stripNoiseNodes(container, ['figure', '[class*="related"]', '[class*="sidebar"]']);
            cleanRoot.querySelectorAll('p').forEach((p) => {
                const text = cleanPlainText(p.textContent || '');
                const hasCjk = /[\u4e00-\u9fff]/.test(text);
                pushCleanParagraph(paragraphs, seen, text, headlineKey, hasCjk ? 12 : 25);
            });
        }

        if (paragraphs.length === 0 && ld.articleBody) {
            ld.articleBody.split(/\n{2,}/).forEach((part) => {
                pushCleanParagraph(paragraphs, seen, part, headlineKey, 10);
            });
        }
        if (paragraphs.length === 0) {
            const fallbackDesc = ld.description
                || doc.querySelector('meta[property="og:description"], meta[name="description"]')?.getAttribute('content')
                || '';
            if (fallbackDesc) {
                pushCleanParagraph(paragraphs, seen, fallbackDesc, headlineKey, 10);
                if (paragraphs.length > 0) isPaywallExcerpt = true;
            }
        }
    }

    return {
        paragraphs,
        ...(imageUrl ? { imageUrl } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        ...(isPaywallExcerpt ? { isPaywallExcerpt: true } : {}),
    };
}

function cleanArticleFetchUrl(rawUrl: string): string {
    try {
        const u = new URL(rawUrl);
        const params = new URLSearchParams(u.search);
        let changed = false;
        for (const key of Array.from(params.keys())) {
            if (key === '.tsrc' || key === 'guccounter' || key.startsWith('utm_')) {
                params.delete(key);
                changed = true;
            }
        }
        if (!changed) return rawUrl;
        u.search = params.toString();
        return u.toString();
    } catch {
        return rawUrl;
    }
}

export function parseJinaReaderMarkdown(markdown: string, headline?: string): string[] {
    if (!markdown || typeof markdown !== 'string') return [];
    const markerIdx = markdown.indexOf('Markdown Content:');
    const bodySlice = markerIdx >= 0
        ? markdown.slice(markerIdx + 'Markdown Content:'.length)
        : markdown;

    const headlineKey = headline ? normalizeTitleKey(headline) : '';
    const paragraphs: string[] = [];
    const seen = new Set<string>();

    for (const rawLine of bodySlice.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        if (/^#{1,6}\s*(延伸閱讀|相關新聞|熱門新聞|推薦閱讀|看更多|Related|More\s+from)/i.test(trimmed)) {
            break;
        }
        if (
            trimmed.startsWith('![')
            || trimmed.startsWith('#')
            || /^[*\-•]\s+/.test(trimmed)
            || /^[-=*_]{3,}$/.test(trimmed)
            || /^\[[^\]]*\]\([^)]*\)$/.test(trimmed)
            || /^(Title|URL Source|Published Time|Markdown Content):/i.test(trimmed)
            || /^\d{4}年\d{1,2}月\d{1,2}日/.test(trimmed)
            || YAHOO_BOILERPLATE_RE.test(trimmed)
        ) {
            continue;
        }

        const plain = trimmed
            .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
            .replace(/\*\*([^*]+)\*\*/g, '$1');
        const cleaned = cleanPlainText(plain);
        if (!cleaned || YAHOO_BOILERPLATE_RE.test(cleaned)) continue;
        const hasCjk = /[\u4e00-\u9fff]/.test(cleaned);
        pushCleanParagraph(paragraphs, seen, cleaned, headlineKey, hasCjk ? 12 : 25);
    }

    return paragraphs;
}

export function extractTradingViewStoryId(item: StockNewsItem): string | null {
    if (item.id && item.id.startsWith('tradingview:')) {
        const raw = item.id.slice('tradingview:'.length).trim();
        if (raw && !/^https?:\/\//i.test(raw) && !raw.startsWith('/')) {
            return raw;
        }
    }
    const candidate = item.storyUrl || item.link || '';
    const match = candidate.match(/\/news\/([^/?#]+)/i);
    if (!match?.[1]) return null;
    const rawSegment = decodeURIComponent(match[1]).replace(/\/+$/, '');
    const versionedMatch = rawSegment.match(/^([^:]+:[^:]+:\d+)/);
    return versionedMatch ? versionedMatch[1] : rawSegment;
}

function extractTvAstText(node: unknown): string {
    if (typeof node === 'string') return node;
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(extractTvAstText).join('');

    const rec = node as {
        type?: unknown;
        children?: unknown;
        params?: { text?: unknown; symbol?: unknown };
    };
    if (rec.type === 'symbol') {
        const text = typeof rec.params?.text === 'string' ? rec.params.text : '';
        const sym = typeof rec.params?.symbol === 'string' ? rec.params.symbol : '';
        return text || sym;
    }
    if (Array.isArray(rec.children)) {
        const inner = rec.children.map(extractTvAstText).join('');
        if (inner) return inner;
    }
    if ((rec.type === 'url' || rec.type === 'a') && typeof rec.params?.text === 'string') {
        return rec.params.text;
    }
    return '';
}

const TV_AST_BLOCK_TYPES = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function collectTvAstParagraphs(
    node: unknown,
    paragraphs: string[],
    seen: Set<string>,
    headlineKey: string,
): void {
    if (!node) return;
    if (Array.isArray(node)) {
        for (const child of node) {
            collectTvAstParagraphs(child, paragraphs, seen, headlineKey);
        }
        return;
    }
    if (typeof node !== 'object') return;
    const rec = node as { type?: unknown; children?: unknown };
    const nodeType = typeof rec.type === 'string' ? rec.type : '';
    if (TV_AST_BLOCK_TYPES.has(nodeType)) {
        pushCleanParagraph(paragraphs, seen, extractTvAstText(rec), headlineKey, 4);
        return;
    }
    if (Array.isArray(rec.children)) {
        for (const child of rec.children) {
            collectTvAstParagraphs(child, paragraphs, seen, headlineKey);
        }
    }
}

export function parseTradingViewStoryJson(
    json: any,
    headline?: string,
): Omit<StockNewsArticle, 'url' | 'fetchedAt'> {
    if (!json || typeof json !== 'object') return { paragraphs: [] };
    const headlineKey = headline ? normalizeTitleKey(headline) : '';
    const paragraphs: string[] = [];
    const seen = new Set<string>();
    const tags: string[] = [];
    const tagSeen = new Set<string>();

    if (Array.isArray(json.tags)) {
        for (const rawTag of json.tags) {
            const title = cleanPlainText(typeof rawTag?.title === 'string' ? rawTag.title : '');
            if (title && !tagSeen.has(title) && tags.length < 5) {
                tagSeen.add(title);
                tags.push(title);
            }
        }
    }

    if (json.astDescription) {
        collectTvAstParagraphs(json.astDescription, paragraphs, seen, headlineKey);
    }

    let isPaywallExcerpt = false;
    if (paragraphs.length === 0 && typeof json.shortDescription === 'string' && json.shortDescription.trim()) {
        json.shortDescription.split(/\n{2,}/).forEach((part: string) => {
            pushCleanParagraph(paragraphs, seen, part, headlineKey, 4);
        });
        if (paragraphs.length > 0 && (json.paywall || json.permission === 'headline')) {
            isPaywallExcerpt = true;
        }
    }

    return {
        paragraphs,
        ...(tags.length > 0 ? { tags } : {}),
        ...(isPaywallExcerpt ? { isPaywallExcerpt: true } : {}),
    };
}

async function fetchViaJinaReader(url: string, timeoutMs = 7_000): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(`https://r.jina.ai/${url}`, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) return null;
        return await res.text();
    } catch {
        clearTimeout(timer);
        return null;
    }
}

export async function fetchNewsArticle(
    item: StockNewsItem,
    language: 'zh' | 'en' = 'zh',
): Promise<StockNewsArticle> {
    const rawPrimary = item.storyUrl && isSafeHttpUrl(item.storyUrl) ? item.storyUrl.trim() : item.link.trim();
    const primaryUrl = cleanArticleFetchUrl(rawPrimary);
    const cached = articleCache.get(primaryUrl);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
    }

    if (!isSafeHttpUrl(primaryUrl) || isBrokenYahooRedirectLink(primaryUrl)) {
        return {
            url: item.link,
            paragraphs: item.summary ? [item.summary] : [],
            isPaywallExcerpt: true,
            fetchedAt: Date.now(),
        };
    }

    const existingPromise = inFlightArticleRequests.get(primaryUrl);
    if (existingPromise) {
        return existingPromise;
    }

    const promise = (async (): Promise<StockNewsArticle> => {
        if (item.source === 'tradingview') {
            const tvStoryId = extractTradingViewStoryId(item);
            if (tvStoryId) {
                const tvLang = language === 'zh' ? 'zh-Hant' : 'en';
                const storyApiUrl = `https://news-headlines.tradingview.com/v2/story?id=${encodeURIComponent(tvStoryId)}&lang=${tvLang}`;
                const storyJson = await fetchJsonViaProxy(storyApiUrl, REQUEST_TIMEOUT_MS, 3_000);
                if (storyJson) {
                    const parsedTv = parseTradingViewStoryJson(storyJson, item.title);
                    if (parsedTv.paragraphs.length > 0) {
                        const tvArticle: StockNewsArticle = {
                            url: item.link || primaryUrl,
                            paragraphs: parsedTv.paragraphs,
                            ...(parsedTv.tags && parsedTv.tags.length > 0 ? { tags: parsedTv.tags } : {}),
                            ...(parsedTv.isPaywallExcerpt ? { isPaywallExcerpt: true } : {}),
                            fetchedAt: Date.now(),
                        };
                        articleCache.set(primaryUrl, {
                            value: tvArticle,
                            expiresAt: Date.now() + ARTICLE_CACHE_TTL_MS,
                        });
                        return tvArticle;
                    }
                }
            }
        }

        let usedUrl = primaryUrl;
        let html = await fetchTextViaProxy(primaryUrl, 5_500, 3_500);
        const cleanedAltLink = cleanArticleFetchUrl(item.link || '');
        if (!html && item.storyUrl && cleanedAltLink !== primaryUrl && isSafeHttpUrl(cleanedAltLink) && !isBrokenYahooRedirectLink(cleanedAltLink)) {
            usedUrl = cleanedAltLink;
            html = await fetchTextViaProxy(usedUrl, 5_500, 3_500);
        }

        const parsed = html ? parseArticleHtml(html, usedUrl, item.title) : { paragraphs: [] };
        let paragraphs = parsed.paragraphs;
        let isPaywallExcerpt = Boolean(parsed.isPaywallExcerpt);

        if (paragraphs.length === 0 && !item.isPaywall) {
            const jinaMd = await fetchViaJinaReader(usedUrl, 7_000);
            if (jinaMd) {
                const jinaParagraphs = parseJinaReaderMarkdown(jinaMd, item.title);
                if (jinaParagraphs.length > 0) {
                    paragraphs = jinaParagraphs;
                    isPaywallExcerpt = false;
                }
            }
        }

        if (paragraphs.length === 0 && item.summary) {
            paragraphs = [item.summary];
            isPaywallExcerpt = true;
        } else if (item.isPaywall && paragraphs.length <= 1) {
            isPaywallExcerpt = true;
        }

        const article: StockNewsArticle = {
            url: item.link || usedUrl,
            paragraphs,
            ...(parsed.imageUrl ? { imageUrl: parsed.imageUrl } : {}),
            ...(parsed.tags && parsed.tags.length > 0 ? { tags: parsed.tags } : {}),
            ...(isPaywallExcerpt ? { isPaywallExcerpt: true } : {}),
            fetchedAt: Date.now(),
        };

        if (paragraphs.length > 0) {
            articleCache.set(primaryUrl, {
                value: article,
                expiresAt: Date.now() + ARTICLE_CACHE_TTL_MS,
            });
        }

        return article;
    })().finally(() => {
        inFlightArticleRequests.delete(primaryUrl);
    });

    inFlightArticleRequests.set(primaryUrl, promise);
    return promise;
}

export function prefetchNewsArticle(item: StockNewsItem, language: 'zh' | 'en' = 'zh'): void {
    if (!item) return;
    const rawPrimary = item.storyUrl && isSafeHttpUrl(item.storyUrl) ? item.storyUrl.trim() : item.link.trim();
    const primaryUrl = cleanArticleFetchUrl(rawPrimary);
    if (!isSafeHttpUrl(primaryUrl) || isBrokenYahooRedirectLink(primaryUrl)) return;
    const cached = articleCache.get(primaryUrl);
    if (cached && cached.expiresAt > Date.now()) return;
    if (inFlightArticleRequests.has(primaryUrl)) return;
    void fetchNewsArticle(item, language).catch(() => {});
}

export async function fetchOverviewTechnicalsForTimeframe(
    rawSymbol: string,
    timeframe: TechnicalTimeframe,
): Promise<TechnicalSummary | null> {
    const sym = toChartQuerySymbol(rawSymbol);
    if (!sym) return null;
    if (timeframe !== '15m' && timeframe !== '60m') return null;
    try {
        const result = await fetchTerminalCandles(sym, timeframe);
        const ohlcv: OhlcvBar[] = result.bars.map((b) => ({
            timestampSec: b.timestamp,
            date: b.time,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
        }));
        return computeTechnicalSummary(ohlcv, timeframe);
    } catch {
        return null;
    }
}

function mergeTechnicalSummary(
    computed: TechnicalSummary | undefined,
    tvNative: TechnicalSummary | undefined,
): TechnicalSummary | undefined {
    if (!tvNative) return computed;
    if (!computed) return tvNative;
    return {
        timeframe: computed.timeframe,
        summary: {
            ...tvNative.summary,
            buy: computed.summary.buy,
            neutral: computed.summary.neutral,
            sell: computed.summary.sell,
        },
        oscillators: {
            ...computed.oscillators,
            score: tvNative.oscillators.score,
            label: tvNative.oscillators.label,
        },
        movingAverages: {
            ...computed.movingAverages,
            score: tvNative.movingAverages.score,
            label: tvNative.movingAverages.label,
        },
        source: 'tradingview',
    };
}

function mergeDividendPayouts(
    primary: DividendPayoutPoint[],
    extra: DividendPayoutPoint[],
): DividendPayoutPoint[] {
    const map = new Map<string, DividendPayoutPoint>();
    for (const p of primary) map.set(p.date, p);
    for (const p of extra) {
        if (!map.has(p.date)) map.set(p.date, p);
    }
    return Array.from(map.values()).sort((a, b) => a.timestampSec - b.timestampSec);
}

export async function fetchStockOverview(
    rawSymbol: string,
    options?: {
        language?: 'zh' | 'en';
        currentPrice?: number | null;
        forceRefresh?: boolean;
        onPartial?: (data: StockOverviewData) => void;
    },
): Promise<StockOverviewData> {
    const sym = toChartQuerySymbol(rawSymbol);
    if (!sym) throw new Error('Symbol is required');

    const language = options?.language ?? 'zh';
    const forceRefresh = options?.forceRefresh ?? false;
    const cacheKey = `${sym}:${language}`;

    const cached = overviewCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        return cached.value;
    }

    const encSym = encodeURIComponent(sym);
    const market = inferTerminalMarket(sym);
    const preliminaryKind = classifyAssetKind(sym);
    const benchmarkSym = market === 'Crypto'
        ? null
        : market === 'TW'
            ? '^TWII'
            : '^GSPC';

    const nowSec = Math.floor(Date.now() / 1000);
    const period1 = nowSec - 5 * 365 * 86400;
    const period2 = nowSec + 30 * 86400;

    const tsTypes = [
        'annualOperatingRevenue',
        'quarterlyOperatingRevenue',
        'trailingOperatingRevenue',
        'annualNetIncome',
        'quarterlyNetIncome',
        'trailingNetIncome',
        'annualGrossProfit',
        'quarterlyGrossProfit',
        'annualOperatingIncome',
        'quarterlyOperatingIncome',
        'annualFreeCashFlow',
        'annualOrdinarySharesNumber',
        'quarterlyOrdinarySharesNumber',
        'annualCashDividendsPaid',
        'trailingCashDividendsPaid',
        'annualPeRatio',
        'annualBasicEPS',
        'quarterlyBasicEPS',
        'annualDilutedEPS',
        'quarterlyDilutedEPS',
        'quarterlyTotalDebt',
        'annualTotalDebt',
        'quarterlyCashAndCashEquivalents',
        'annualCashAndCashEquivalents',
        'quarterlyStockholdersEquity',
        'annualStockholdersEquity',
        'quarterlyTotalAssets',
        'annualTotalAssets',
        'quarterlyCurrentAssets',
        'annualCurrentAssets',
        'quarterlyCurrentLiabilities',
        'annualCurrentLiabilities',
    ].join(',');

    const langParam = language === 'zh' ? 'zh-Hant-TW' : 'en-US';
    const regionParam = language === 'zh' ? 'TW' : 'US';

    const chartUrl = `https://query2.finance.yahoo.com/v8/finance/chart/${encSym}?interval=1d&range=5y&events=div,split`;
    const searchUrl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encSym}&newsCount=0&quotesCount=1&lang=${langParam}&region=${regionParam}&enableFuzzyQuery=false`;
    const timeseriesUrl = `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encSym}?symbol=${encSym}&type=${tsTypes}&period1=${period1}&period2=${period2}`;

    const shouldFetchFundamentals = preliminaryKind === 'equity' || preliminaryKind === 'etf';
    const shouldFetchBenchmark = Boolean(benchmarkSym && sym !== benchmarkSym);

    const [chartRes, searchRes, tsRes, benchRes, twseRes] = await Promise.allSettled([
        fetchJsonViaProxy(chartUrl),
        fetchJsonViaProxy(searchUrl),
        shouldFetchFundamentals ? fetchJsonViaProxy(timeseriesUrl) : Promise.resolve(null),
        shouldFetchBenchmark && benchmarkSym ? fetchBenchmarkSeries(benchmarkSym, forceRefresh) : Promise.resolve([]),
        sym.endsWith('.TW') ? fetchTwseValuationMap(forceRefresh) : Promise.resolve(new Map()),
    ]);

    const chartParsed = chartRes.status === 'fulfilled' ? extractChartSeries(chartRes.value) : null;
    const searchQuote = searchRes.status === 'fulfilled' ? searchRes.value?.quotes?.[0] : null;
    const overviewExchange = typeof searchQuote?.exchange === 'string' && searchQuote.exchange
        ? searchQuote.exchange
        : (typeof searchQuote?.exchDisp === 'string' ? searchQuote.exchDisp : '');
    if (overviewExchange) {
        symbolExchangeCache.set(sym, overviewExchange);
    }
    const tsJson = tsRes.status === 'fulfilled' ? tsRes.value : null;
    const benchSeries = benchRes.status === 'fulfilled' ? benchRes.value : [];
    const twseMap = twseRes.status === 'fulfilled' ? twseRes.value : new Map();

    if (!chartParsed && !searchQuote && !tsJson) {
        throw new Error('Unable to load stock overview');
    }

    const assetKind = classifyAssetKind(sym, searchQuote?.quoteType);
    const isEquity = assetKind === 'equity';

    const chartMeta = chartParsed?.meta || {};
    const defaultCurrency = market === 'TW' ? 'TWD' : 'USD';
    const currency = typeof chartMeta.currency === 'string' && chartMeta.currency.trim()
        ? chartMeta.currency.trim().toUpperCase()
        : defaultCurrency;

    const dailySeries = chartParsed?.series ?? [];
    const dailyOhlcv = chartParsed?.ohlcv ?? [];
    const dailySeries1Y = dailySeries.slice(-260);

    const lastSeriesClose = dailySeries.length > 0
        ? dailySeries[dailySeries.length - 1].close
        : null;
    const currentPrice = positiveOrNull(options?.currentPrice)
        ?? positiveOrNull(chartMeta.regularMarketPrice)
        ?? positiveOrNull(lastSeriesClose);

    const volume = positiveOrNull(chartMeta.regularMarketVolume)
        ?? (chartParsed && chartParsed.volumes.length > 0
            ? positiveOrNull(chartParsed.volumes[chartParsed.volumes.length - 1])
            : null);
    const avgVolume30d = chartParsed ? computeAvgVolume30D(chartParsed.volumes) : null;

    const beta1y = dailySeries1Y.length >= 21 && benchSeries.length >= 20 && sym !== benchmarkSym && assetKind !== 'crypto'
        ? computeBeta1Y(dailySeries1Y, benchSeries)
        : null;

    const fundamentals = isEquity && tsJson
        ? parseFundamentalsTimeseries(tsJson, currency)
        : null;

    const twseCode = sym.endsWith('.TW') ? sym.slice(0, -3) : '';
    const twseVal = twseCode ? twseMap.get(twseCode) : undefined;

    const sharesOutstanding = isEquity ? (fundamentals?.sharesOutstanding ?? null) : null;
    const marketCap = isEquity && currentPrice !== null && sharesOutstanding !== null
        ? currentPrice * sharesOutstanding
        : null;

    const netIncomeTtm = isEquity ? (fundamentals?.trailingNetIncome ?? fundamentals?.netIncomeFy ?? null) : null;
    const basicEpsTtm = isEquity && netIncomeTtm !== null && sharesOutstanding !== null
        ? netIncomeTtm / sharesOutstanding
        : null;

    const computedPe = isEquity && currentPrice !== null && basicEpsTtm !== null && basicEpsTtm > 0
        ? currentPrice / basicEpsTtm
        : null;
    const peTtm = isEquity
        ? (twseVal?.pe ?? computedPe ?? fundamentals?.annualPeRatio ?? null)
        : null;

    const trailingDivPerShare = chartParsed?.trailingDividendPerShare ?? null;
    const chartDivYieldPct = trailingDivPerShare !== null && currentPrice !== null && currentPrice > 0
        ? (trailingDivPerShare / currentPrice) * 100
        : null;
    const cashDivYieldPct =
        isEquity
        && fundamentals?.trailingCashDividendsPaid !== null
        && fundamentals?.trailingCashDividendsPaid !== undefined
        && fundamentals.trailingCashDividendsPaid > 0
        && marketCap !== null
        && marketCap > 0
            ? (fundamentals.trailingCashDividendsPaid / marketCap) * 100
            : null;
    const dividendYieldPct = assetKind === 'crypto' || assetKind === 'index'
        ? null
        : (twseVal?.dividendYield ?? chartDivYieldPct ?? cashDivYieldPct ?? null);

    const revenueFy = isEquity ? (fundamentals?.revenueFy ?? null) : null;
    const grossProfitFy = isEquity ? (fundamentals?.grossProfitFy ?? null) : null;
    const operatingIncomeFy = isEquity ? (fundamentals?.operatingIncomeFy ?? null) : null;

    const grossMarginPct =
        revenueFy !== null && revenueFy > 0 && grossProfitFy !== null && Number.isFinite((grossProfitFy / revenueFy) * 100)
            ? (grossProfitFy / revenueFy) * 100
            : null;
    const operatingMarginPct =
        revenueFy !== null && revenueFy > 0 && operatingIncomeFy !== null && Number.isFinite((operatingIncomeFy / revenueFy) * 100)
            ? (operatingIncomeFy / revenueFy) * 100
            : null;

    const resolvedSector = typeof searchQuote?.sectorDisp === 'string' && searchQuote.sectorDisp
        ? searchQuote.sectorDisp
        : undefined;
    const resolvedIndustry = typeof searchQuote?.industryDisp === 'string' && searchQuote.industryDisp
        ? searchQuote.industryDisp
        : undefined;

    const coreTechnicals: Partial<Record<TechnicalTimeframe, TechnicalSummary>> = {};
    const dailyTech = computeTechnicalSummary(dailyOhlcv, '1d');
    if (dailyTech) coreTechnicals['1d'] = dailyTech;
    const weeklyTech = computeTechnicalSummary(resampleDailyToWeekly(dailyOhlcv), '1wk');
    if (weeklyTech) coreTechnicals['1wk'] = weeklyTech;

    const corePerformance = computePerformanceMetrics(dailySeries, [], currentPrice);
    const coreDividends = assetKind !== 'crypto' && assetKind !== 'index'
        ? computeDividendSummary(
            chartParsed?.dividends ?? [],
            dailySeries,
            currentPrice,
            basicEpsTtm,
            fundamentals?.currency || currency,
            { dividendYieldPct },
        )
        : null;

    const equityBase = fundamentals?.stockholdersEquity ?? null;
    const assetsBase = fundamentals?.totalAssets ?? null;
    const debtVal = fundamentals?.totalDebt ?? null;
    const cashVal = fundamentals?.totalCash ?? null;
    const currAssetsVal = fundamentals?.currentAssets ?? null;
    const currLiabVal = fundamentals?.currentLiabilities ?? null;
    const baseExtendedRatios: ExtendedFinancialRatios | null = isEquity
        ? {
            forwardPe: null,
            roePct: netIncomeTtm !== null && equityBase !== null && equityBase > 0 ? (netIncomeTtm / equityBase) * 100 : null,
            roaPct: netIncomeTtm !== null && assetsBase !== null && assetsBase > 0 ? (netIncomeTtm / assetsBase) * 100 : null,
            totalCash: cashVal,
            totalDebt: debtVal,
            debtToEquity: debtVal !== null && equityBase !== null && equityBase > 0 ? debtVal / equityBase : null,
            currentRatio: currAssetsVal !== null && currLiabVal !== null && currLiabVal > 0 ? currAssetsVal / currLiabVal : null,
        }
        : null;

    const coreOverview: StockOverviewData = {
        symbol: sym,
        assetKind,
        exchangeLabel: resolveExchangeLabel(sym, searchQuote?.exchDisp, chartMeta.exchangeName),
        currency: fundamentals?.currency || currency,
        ...(resolvedSector ? { sector: resolvedSector } : {}),
        ...(resolvedIndustry ? { industry: resolvedIndustry } : {}),
        volume,
        avgVolume30d,
        marketCap: finiteOrNull(marketCap),
        dividendYieldPct: finiteOrNull(dividendYieldPct),
        peTtm: finiteOrNull(peTtm),
        basicEpsTtm: finiteOrNull(basicEpsTtm),
        netIncomeFy: isEquity ? finiteOrNull(fundamentals?.netIncomeFy) : null,
        revenueFy: finiteOrNull(revenueFy),
        sharesOutstanding: finiteOrNull(sharesOutstanding),
        beta1y: finiteOrNull(beta1y),
        fiftyTwoWeekHigh: chartParsed?.high52w ?? null,
        fiftyTwoWeekLow: chartParsed?.low52w ?? null,
        currentPrice,
        grossProfitFy: finiteOrNull(grossProfitFy),
        grossMarginPct: finiteOrNull(grossMarginPct),
        operatingIncomeFy: finiteOrNull(operatingIncomeFy),
        operatingMarginPct: finiteOrNull(operatingMarginPct),
        freeCashFlowFy: isEquity ? finiteOrNull(fundamentals?.freeCashFlowFy) : null,
        annualCashDividendsPaid: isEquity ? finiteOrNull(fundamentals?.annualCashDividendsPaid) : null,
        trailingDividendPerShare: finiteOrNull(trailingDivPerShare),
        pbRatio: isEquity ? (twseVal?.pb ?? null) : null,
        ...(fundamentals?.fiscalYearEnd ? { fiscalYearEnd: fundamentals.fiscalYearEnd } : {}),
        annualEarnings: isEquity ? (fundamentals?.annualEarnings ?? []) : [],
        quarterlyEarnings: isEquity ? (fundamentals?.quarterlyEarnings ?? []) : [],
        performance: corePerformance,
        technicals: coreTechnicals,
        epsHistory: isEquity ? (fundamentals?.epsHistory ?? []) : [],
        dividends: coreDividends,
        relatedSymbols: buildRelatedSymbols(sym, assetKind, null, resolvedSector || resolvedIndustry),
        extendedRatios: baseExtendedRatios,
        priceHistory1Y: dailySeries1Y,
        fetchedAt: Date.now(),
    };

    options?.onPartial?.(coreOverview);

    // Secondary enrichment batch (monthly max chart, TradingView scanner, Yahoo recommendations, TV profile HTML)
    const monthlyChartUrl = `https://query2.finance.yahoo.com/v8/finance/chart/${encSym}?interval=1mo&range=max&events=div`;
    const recsUrl = `https://query2.finance.yahoo.com/v6/finance/recommendationsbysymbol/${encSym}`;
    const tvSym = resolveTradingViewNewsSymbol(sym, overviewExchange || symbolExchangeCache.get(sym));
    const tvOrigin = language === 'zh' ? 'https://tw.tradingview.com' : 'https://www.tradingview.com';

    const fetchScanner = async (): Promise<any | null> => {
        const candidates = tvSym
            ? [tvSym]
            : (!sym.startsWith('^') && !sym.endsWith('.TW') && !sym.endsWith('.TWO') && !sym.endsWith('-USD') && !sym.endsWith('-USDT')
                ? [`NASDAQ:${sym.replace(/-/g, '.')}`, `NYSE:${sym.replace(/-/g, '.')}`]
                : []);
        for (const candidate of candidates) {
            const url = `https://scanner.tradingview.com/symbol?symbol=${encodeURIComponent(candidate)}&fields=${encodeURIComponent(TV_SCANNER_FIELDS)}`;
            const json = await fetchJsonViaProxy(url, 3_500, 2_000, { fallbackOnWorker403: true });
            if (json && typeof json === 'object' && !Array.isArray(json) && Object.keys(json).length > 0) {
                if (!tvSym && candidate.includes(':')) {
                    symbolExchangeCache.set(sym, candidate.split(':')[0]);
                }
                return json;
            }
        }
        return null;
    };

    const profileTvSym = tvSym || null;
    const shouldFetchProfileHtml = Boolean(profileTvSym && (assetKind === 'equity' || assetKind === 'etf'));
    const profileUrl = shouldFetchProfileHtml && profileTvSym
        ? `${tvOrigin}/symbols/${profileTvSym.replace(':', '-')}/`
        : null;

    const [monthlyRes, scannerRes, recsRes, profileRes] = await Promise.allSettled([
        fetchJsonViaProxy(monthlyChartUrl, 4_000, 2_000),
        fetchScanner(),
        fetchJsonViaProxy(recsUrl, 3_500, 2_000),
        profileUrl ? fetchTextViaProxy(profileUrl, 4_000, 2_000, { fallbackOnWorker403: true }) : Promise.resolve(null),
    ]);

    const monthlyParsed = monthlyRes.status === 'fulfilled' ? extractChartSeries(monthlyRes.value) : null;
    const scannerParsed = scannerRes.status === 'fulfilled' && scannerRes.value
        ? parseTradingViewScannerData(scannerRes.value)
        : null;
    const recsJson = recsRes.status === 'fulfilled' ? recsRes.value : null;
    const profileParsed = profileRes.status === 'fulfilled' && profileRes.value
        ? parseTradingViewProfileHtml(profileRes.value)
        : null;

    const monthlySeries = monthlyParsed?.series ?? [];
    const monthlyOhlcv = monthlyParsed?.ohlcv ?? [];

    const enrichedTechnicals: Partial<Record<TechnicalTimeframe, TechnicalSummary>> = { ...coreTechnicals };
    if (monthlyOhlcv.length >= 15) {
        const monthlyTech = computeTechnicalSummary(monthlyOhlcv, '1mo');
        if (monthlyTech) enrichedTechnicals['1mo'] = monthlyTech;
    }
    if (scannerParsed?.tvTechnicals) {
        for (const tf of ['15m', '60m', '1d', '1wk', '1mo'] as TechnicalTimeframe[]) {
            const merged = mergeTechnicalSummary(enrichedTechnicals[tf], scannerParsed.tvTechnicals[tf]);
            if (merged) enrichedTechnicals[tf] = merged;
        }
    }

    const enrichedPerformance = computePerformanceMetrics(
        dailySeries,
        monthlySeries,
        currentPrice,
        scannerParsed?.perf,
    );

    const allDividends = mergeDividendPayouts(
        chartParsed?.dividends ?? [],
        monthlyParsed?.dividends ?? [],
    );
    const enrichedDividends = assetKind !== 'crypto' && assetKind !== 'index'
        ? computeDividendSummary(
            allDividends,
            monthlySeries.length > 0 ? monthlySeries : dailySeries,
            currentPrice,
            basicEpsTtm,
            fundamentals?.currency || currency,
            {
                dividendYieldPct: dividendYieldPct ?? scannerParsed?.dividendYieldPct ?? null,
                payoutRatioPct: scannerParsed?.payoutRatioPct ?? null,
            },
        )
        : null;

    const seasonals = computeSeasonalsData(monthlySeries);

    const mergedExtendedRatios: ExtendedFinancialRatios | null = isEquity
        ? {
            forwardPe: scannerParsed?.extendedRatios.forwardPe ?? baseExtendedRatios?.forwardPe ?? null,
            roePct: baseExtendedRatios?.roePct ?? scannerParsed?.extendedRatios.roePct ?? null,
            roaPct: baseExtendedRatios?.roaPct ?? scannerParsed?.extendedRatios.roaPct ?? null,
            totalCash: baseExtendedRatios?.totalCash ?? null,
            totalDebt: baseExtendedRatios?.totalDebt ?? null,
            debtToEquity: baseExtendedRatios?.debtToEquity ?? scannerParsed?.extendedRatios.debtToEquity ?? null,
            currentRatio: baseExtendedRatios?.currentRatio ?? scannerParsed?.extendedRatios.currentRatio ?? null,
        }
        : null;

    const employees: EmployeesOverviewData | null = isEquity && scannerParsed?.employees && scannerParsed.employees > 0
        ? {
            count: scannerParsed.employees,
            revenuePerEmployee: revenueFy !== null && Number.isFinite(revenueFy / scannerParsed.employees)
                ? revenueFy / scannerParsed.employees
                : null,
            netIncomePerEmployee: fundamentals?.netIncomeFy !== null && fundamentals?.netIncomeFy !== undefined
                && Number.isFinite(fundamentals.netIncomeFy / scannerParsed.employees)
                ? fundamentals.netIncomeFy / scannerParsed.employees
                : null,
        }
        : null;

    const companyProfile: CompanyProfileData | null = (() => {
        const merged: CompanyProfileData = {
            ...(scannerParsed?.profileMeta ?? {}),
            ...(profileParsed ?? {}),
        };
        if (!merged.sector && resolvedSector) merged.sector = resolvedSector;
        if (!merged.industry && resolvedIndustry) merged.industry = resolvedIndustry;
        return Object.keys(merged).length > 0 ? merged : null;
    })();

    const epsHistory: EpsPeriodPoint[] = isEquity ? [...(fundamentals?.epsHistory ?? [])] : [];
    if (isEquity && scannerParsed?.upcomingEarnings?.lastActualEps !== null && scannerParsed?.upcomingEarnings?.lastActualEps !== undefined) {
        const ue = scannerParsed.upcomingEarnings;
        const lastDate = ue.lastReleaseDateMs ? new Date(ue.lastReleaseDateMs).toISOString().slice(0, 10) : '';
        const est = ue.lastForecastEps;
        const act = ue.lastActualEps!;
        const surprisePct = est !== null && est !== 0 && Number.isFinite(((act - est) / Math.abs(est)) * 100)
            ? ((act - est) / Math.abs(est)) * 100
            : null;
        if (epsHistory.length > 0) {
            const tail = epsHistory[epsHistory.length - 1];
            epsHistory[epsHistory.length - 1] = {
                ...tail,
                actualEps: tail.actualEps ?? act,
                estimateEps: est,
                surprisePct,
            };
        } else if (lastDate) {
            epsHistory.push({
                asOfDate: lastDate,
                label: lastDate.slice(2, 7),
                actualEps: act,
                estimateEps: est,
                surprisePct,
                currency: fundamentals?.currency || currency,
            });
        }
    }

    const enrichedMarketCap = isEquity
        ? (finiteOrNull(marketCap) ?? scannerParsed?.marketCap ?? null)
        : (assetKind === 'crypto' ? (scannerParsed?.cryptoMetrics?.marketCap ?? scannerParsed?.marketCap ?? null) : null);

    const enrichedOverview: StockOverviewData = {
        ...coreOverview,
        ...(companyProfile?.sector && !coreOverview.sector ? { sector: companyProfile.sector } : {}),
        ...(companyProfile?.industry && !coreOverview.industry ? { industry: companyProfile.industry } : {}),
        marketCap: enrichedMarketCap,
        dividendYieldPct: finiteOrNull(dividendYieldPct ?? scannerParsed?.dividendYieldPct ?? null),
        performance: enrichedPerformance,
        technicals: enrichedTechnicals,
        analystRating: isEquity ? (scannerParsed?.analystRating ?? null) : null,
        upcomingEarnings: isEquity ? (scannerParsed?.upcomingEarnings ?? null) : null,
        epsHistory,
        dividends: enrichedDividends,
        seasonals,
        companyProfile,
        employees,
        relatedSymbols: buildRelatedSymbols(
            sym,
            assetKind,
            recsJson,
            companyProfile?.sector || companyProfile?.industry || resolvedSector || resolvedIndustry,
        ),
        etfMetrics: assetKind === 'etf' ? (scannerParsed?.etfMetrics ?? null) : null,
        cryptoMetrics: assetKind === 'crypto' ? (scannerParsed?.cryptoMetrics ?? null) : null,
        extendedRatios: mergedExtendedRatios,
        fetchedAt: Date.now(),
    };

    overviewCache.set(cacheKey, {
        value: enrichedOverview,
        expiresAt: Date.now() + OVERVIEW_CACHE_TTL_MS,
    });
    options?.onPartial?.(enrichedOverview);
    return enrichedOverview;
}
