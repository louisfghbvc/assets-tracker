// Derived from ricky5932TW/market-terminal (MIT License):
// symbol normalization, timeframe/range mapping, and candle sanitization.
import { COLOR_SCHEME_STORAGE_KEY, type MarketColorScheme } from '../components/AnnualHeatmap';
import { priceService, type CandleData, type ExtendedHoursQuote, type QuoteSnapshot } from './price';
export type { ExtendedHoursQuote } from './price';
import { fetchViaProxy } from './proxy';
import { searchService } from './search';
import {
    enrichResultName,
    formatBilingualName,
    hasCjkCharacters,
    searchLocalBilingualCatalog,
} from '../data/bilingualStockCatalog';

export type TerminalTimeframe = '5m' | '15m' | '30m' | '60m' | '1d' | '1wk' | '1mo';
export type TerminalRange = '1M' | '3M' | '6M' | '1Y' | '3Y' | 'ALL';
export type PriceScaleType = 'normal' | 'percent' | 'log';
export type TerminalMarket = 'TW' | 'US' | 'Crypto' | 'Index';

export function isIntradayTimeframe(tf: TerminalTimeframe): boolean {
    return tf === '5m' || tf === '15m' || tf === '30m' || tf === '60m';
}

export interface WatchlistItem {
    symbol: string;
    name: string;
    market: TerminalMarket;
}

export interface TerminalPreferences {
    timeframe: TerminalTimeframe;
    range: TerminalRange;
    scaleMode: PriceScaleType;
    showCostLine: boolean;
    lastSymbol: string | null;
    autoRefresh: boolean;
}

export interface TerminalCandle {
    time: string;
    chartTime: string | number;
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

export interface TerminalDividendEvent {
    time: string;
    timestamp: number;
    amount: number;
}

export interface TerminalSeriesResult {
    resolvedSymbol: string;
    bars: TerminalCandle[];
    events?: TerminalDividendEvent[];
    fetchedAt: number;
    fromCache: boolean;
}

export const TERMINAL_WATCHLIST_KEY = 'terminal_watchlist_v1';
export const TERMINAL_PREFS_KEY = 'terminal_prefs_v1';
export const TERMINAL_CACHE_TTL_MS = 60_000;

export const DEFAULT_TERMINAL_PREFS: TerminalPreferences = {
    timeframe: '1d',
    range: '3M',
    scaleMode: 'normal',
    showCostLine: true,
    lastSymbol: null,
    autoRefresh: true,
};

export const DEFAULT_WATCHLIST: WatchlistItem[] = [
    { symbol: '^TWII', name: '台灣加權指數 (TAIEX)', market: 'Index' },
    { symbol: '^GSPC', name: 'S&P 500', market: 'Index' },
    { symbol: 'BTC-USD', name: 'Bitcoin', market: 'Crypto' },
];

export const QUICK_INDEX_CATALOG: WatchlistItem[] = [
    { symbol: '^TWII', name: '台灣加權指數 (TAIEX)', market: 'Index' },
    { symbol: '^GSPC', name: 'S&P 500', market: 'Index' },
    { symbol: '^IXIC', name: 'NASDAQ Composite', market: 'Index' },
    { symbol: '^SOX', name: 'PHLX Semiconductor', market: 'Index' },
    { symbol: '^DJI', name: 'Dow Jones Industrial', market: 'Index' },
    { symbol: '^VIX', name: 'CBOE Volatility Index', market: 'Index' },
    { symbol: 'BTC-USD', name: 'Bitcoin', market: 'Crypto' },
    { symbol: 'ETH-USD', name: 'Ethereum', market: 'Crypto' },
    { symbol: 'SOL-USD', name: 'Solana', market: 'Crypto' },
];

const INDEX_ALIAS_MAP: Record<string, string> = {
    TXF: '^TWII',
    TWII: '^TWII',
    TAIEX: '^TWII',
    SPX: '^GSPC',
    SP500: '^GSPC',
    NDX: '^IXIC',
    NASDAQ: '^IXIC',
    SOX: '^SOX',
    DJI: '^DJI',
    VIX: '^VIX',
};

const KNOWN_BARE_CRYPTO = new Set([
    'BTC',
    'ETH',
    'SOL',
    'BNB',
    'XRP',
    'DOGE',
    'ADA',
    'AVAX',
    'LINK',
    'DOT',
    'LTC',
    'UNI',
    'ATOM',
]);

const BARE_TW_CODE_RE = /^\d{4,6}[A-Z]?$/;

function foldHalfWidthUpper(rawInput: string): string {
    return String(rawInput || '')
        .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
        .replace(/\u3000/g, ' ')
        .trim()
        .toUpperCase();
}

export function normalizeTerminalSymbol(raw: string): string {
    let sym = foldHalfWidthUpper(raw).replace(/\s*:\s*/g, ':');
    if (!sym) return '';

    if (INDEX_ALIAS_MAP[sym]) {
        return INDEX_ALIAS_MAP[sym];
    }

    let match = sym.match(/^(?:TW|TWSE|TPE):(\d{4,6}[A-Z]?)$/);
    if (match) {
        return `${match[1]}.TW`;
    }

    match = sym.match(/^(?:TWO|TPEX|OTC):(\d{4,6}[A-Z]?)$/);
    if (match) {
        return `${match[1]}.TWO`;
    }

    if (sym.endsWith('-USDT')) {
        return `${sym.slice(0, -5)}-USD`;
    }

    if (KNOWN_BARE_CRYPTO.has(sym)) {
        return `${sym}-USD`;
    }

    return sym;
}

export function toChartQuerySymbol(holdingOrRawSymbol: string): string {
    return normalizeTerminalSymbol(holdingOrRawSymbol);
}

export function symbolsMatch(a: string, b: string): boolean {
    const na = normalizeTerminalSymbol(a);
    const nb = normalizeTerminalSymbol(b);
    if (!na || !nb) return false;
    if (na === nb) return true;

    if (BARE_TW_CODE_RE.test(na) && (nb === `${na}.TW` || nb === `${na}.TWO`)) {
        return true;
    }
    if (BARE_TW_CODE_RE.test(nb) && (na === `${nb}.TW` || na === `${nb}.TWO`)) {
        return true;
    }
    return false;
}

export function inferTerminalMarket(symbol: string): TerminalMarket {
    const norm = normalizeTerminalSymbol(symbol);
    if (norm.startsWith('^')) return 'Index';
    if (norm.endsWith('.TW') || norm.endsWith('.TWO') || BARE_TW_CODE_RE.test(norm)) return 'TW';
    if (norm.endsWith('-USD') || norm.endsWith('-USDT')) return 'Crypto';
    return 'US';
}

function formatIntradayLabel(timestampSec: number): string {
    const d = new Date(timestampSec * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function sanitizeCandles(
    raw: CandleData[],
    timeframe: TerminalTimeframe = '1d',
): TerminalCandle[] {
    if (!Array.isArray(raw) || raw.length === 0) return [];

    const intraday = isIntradayTimeframe(timeframe);
    const valid = raw
        .filter((bar) => (
            bar != null
            && Number.isFinite(bar.time)
            && Number.isFinite(bar.open)
            && Number.isFinite(bar.high)
            && Number.isFinite(bar.low)
            && Number.isFinite(bar.close)
            && bar.open > 0
            && bar.high > 0
            && bar.low > 0
            && bar.close > 0
        ))
        .slice()
        .sort((left, right) => left.time - right.time);

    if (intraday) {
        const byEpoch = new Map<number, TerminalCandle>();
        for (const bar of valid) {
            const epoch = Math.floor(bar.time);
            byEpoch.set(epoch, {
                time: formatIntradayLabel(epoch),
                chartTime: epoch,
                timestamp: epoch,
                open: bar.open,
                high: Math.max(bar.high, bar.open, bar.close),
                low: Math.min(bar.low, bar.open, bar.close),
                close: bar.close,
                volume: Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume : 0,
            });
        }
        return Array.from(byEpoch.values()).sort((left, right) => left.timestamp - right.timestamp);
    }

    const byDate = new Map<string, TerminalCandle>();
    for (const bar of valid) {
        const time = new Date(bar.time * 1000).toISOString().slice(0, 10);
        byDate.set(time, {
            time,
            chartTime: time,
            timestamp: bar.time,
            open: bar.open,
            high: Math.max(bar.high, bar.open, bar.close),
            low: Math.min(bar.low, bar.open, bar.close),
            close: bar.close,
            volume: Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume : 0,
        });
    }

    return Array.from(byDate.values()).sort((left, right) => left.time.localeCompare(right.time));
}

export function getFetchRangeForTimeframe(timeframe: TerminalTimeframe): string {
    if (timeframe === '5m' || timeframe === '15m' || timeframe === '30m') return '1mo';
    if (timeframe === '60m') return '6mo';
    if (timeframe === '1mo') return 'max';
    return '5y';
}

const VISIBLE_BAR_MAP: Record<'1d' | '1wk' | '1mo', Record<Exclude<TerminalRange, 'ALL'>, number>> = {
    '1d': { '1M': 22, '3M': 66, '6M': 140, '1Y': 260, '3Y': 750 },
    '1wk': { '1M': 5, '3M': 13, '6M': 26, '1Y': 52, '3Y': 156 },
    '1mo': { '1M': 3, '3M': 6, '6M': 12, '1Y': 12, '3Y': 36 },
};

export function getVisibleBarCount(timeframe: TerminalTimeframe, range: TerminalRange): number | null {
    if (range === 'ALL' || (timeframe !== '1d' && timeframe !== '1wk' && timeframe !== '1mo')) {
        return null;
    }
    return VISIBLE_BAR_MAP[timeframe][range] ?? null;
}

export async function fetchTerminalDividends(
    resolvedSymbol: string,
    fetchRange: string,
): Promise<TerminalDividendEvent[]> {
    if (
        !resolvedSymbol
        || resolvedSymbol.startsWith('^')
        || resolvedSymbol.endsWith('-USD')
        || resolvedSymbol.endsWith('-USDT')
    ) {
        return [];
    }

    try {
        const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(resolvedSymbol)}?interval=1d&range=${fetchRange}&events=div`;
        const workerRes = await fetchViaProxy(url, 4000);
        if (!workerRes || !workerRes.ok) return [];
        const json = await workerRes.json();
        const dividendsMap = json?.chart?.result?.[0]?.events?.dividends;
        if (!dividendsMap || typeof dividendsMap !== 'object') return [];

        const byDate = new Map<string, TerminalDividendEvent>();
        for (const rawItem of Object.values(dividendsMap) as Array<{ amount?: number; date?: number }>) {
            const amount = Number(rawItem?.amount);
            const dateSec = Number(rawItem?.date);
            if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(dateSec)) continue;
            const time = new Date(dateSec * 1000).toISOString().slice(0, 10);
            byDate.set(time, { time, timestamp: dateSec, amount });
        }

        return Array.from(byDate.values()).sort((a, b) => a.time.localeCompare(b.time));
    } catch {
        return [];
    }
}

interface CacheEntry {
    result: TerminalSeriesResult;
    expiresAt: number;
}

const candleCache = new Map<string, CacheEntry>();

export function clearTerminalCache(): void {
    candleCache.clear();
}

export function patchBarsWithLivePrice(bars: TerminalCandle[], price: number): TerminalCandle[] {
    if (bars.length === 0 || !Number.isFinite(price) || price <= 0) {
        return bars;
    }
    const last = bars[bars.length - 1];
    if (last.close === price && last.high >= price && last.low <= price) {
        return bars;
    }
    return [
        ...bars.slice(0, -1),
        {
            ...last,
            close: price,
            high: Math.max(last.high, price),
            low: Math.min(last.low, price),
        },
    ];
}

export function updateCachedTerminalPrice(
    resolvedSymbol: string,
    timeframe: TerminalTimeframe,
    price: number,
): void {
    if (!Number.isFinite(price) || price <= 0) return;
    const rawTrimmed = resolvedSymbol.trim();
    const normalized = normalizeTerminalSymbol(rawTrimmed);
    const cacheKeys = Array.from(
        new Set([`${rawTrimmed}:${timeframe}`, `${normalized}:${timeframe}`]),
    );
    const now = Date.now();
    const updatedEntries = new Set<CacheEntry>();

    for (const key of cacheKeys) {
        const entry = candleCache.get(key);
        if (!entry || updatedEntries.has(entry)) continue;
        updatedEntries.add(entry);
        const patchedBars = patchBarsWithLivePrice(entry.result.bars, price);
        entry.result = {
            ...entry.result,
            bars: patchedBars,
            fetchedAt: now,
        };
        entry.expiresAt = now + TERMINAL_CACHE_TTL_MS;
    }
}

export interface TerminalLiveQuote {
    price: number;
    extendedHours?: ExtendedHoursQuote;
}

export interface WatchlistQuote {
    symbol: string;
    price: number;
    previousClose?: number;
    change?: number;
    changePercent?: number;
    extendedHours?: ExtendedHoursQuote | null;
    updatedAt: number;
}

export async function fetchWatchlistQuotes(symbols: string[]): Promise<Record<string, WatchlistQuote>> {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of symbols) {
        const norm = normalizeTerminalSymbol(raw);
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        unique.push(norm);
    }
    if (unique.length === 0) return {};

    const snapshots: QuoteSnapshot[] = typeof priceService.fetchQuoteSnapshots === 'function'
        ? await priceService.fetchQuoteSnapshots(unique)
        : await priceService.fetchPrices(unique);

    const out: Record<string, WatchlistQuote> = {};
    const now = Date.now();
    for (const item of snapshots) {
        if (!item || !Number.isFinite(item.price) || item.price <= 0) continue;
        const norm = normalizeTerminalSymbol(item.symbol);
        if (!norm) continue;
        out[norm] = {
            symbol: norm,
            price: item.price,
            ...(item.previousClose !== undefined ? { previousClose: item.previousClose } : {}),
            ...(item.change !== undefined ? { change: item.change } : {}),
            ...(item.changePercent !== undefined ? { changePercent: item.changePercent } : {}),
            ...(item.extendedHours ? { extendedHours: item.extendedHours } : {}),
            updatedAt: now,
        };
    }
    return out;
}

export async function fetchLatestTerminalQuoteDetails(resolvedSymbol: string): Promise<TerminalLiveQuote | null> {
    const trimmed = (resolvedSymbol || '').trim();
    if (!trimmed) return null;
    try {
        const results = await priceService.fetchPrices([trimmed]);
        if (!Array.isArray(results) || results.length === 0) return null;
        const targetUpper = trimmed.toUpperCase();
        const matched = results.find(
            (item) => item && (item.symbol.trim().toUpperCase() === targetUpper || symbolsMatch(item.symbol, trimmed)),
        );
        if (matched && Number.isFinite(matched.price) && matched.price > 0) {
            return {
                price: matched.price,
                ...(matched.extendedHours ? { extendedHours: matched.extendedHours } : {}),
            };
        }
        return null;
    } catch {
        return null;
    }
}

export async function fetchLatestTerminalQuote(resolvedSymbol: string): Promise<number | null> {
    const details = await fetchLatestTerminalQuoteDetails(resolvedSymbol);
    return details?.price ?? null;
}

export async function fetchTerminalCandles(
    rawSymbol: string,
    timeframe: TerminalTimeframe,
    options?: { forceRefresh?: boolean },
): Promise<TerminalSeriesResult> {
    const normalized = normalizeTerminalSymbol(rawSymbol);
    if (!normalized) {
        throw new Error('Symbol is required');
    }

    const forceRefresh = options?.forceRefresh ?? false;
    const cacheKey = `${normalized}:${timeframe}`;
    const now = Date.now();

    if (!forceRefresh) {
        const cached = candleCache.get(cacheKey);
        if (cached && cached.expiresAt > now) {
            return { ...cached.result, fromCache: true };
        }
    }

    const fetchRange = getFetchRangeForTimeframe(timeframe);
    const candidates = BARE_TW_CODE_RE.test(normalized)
        ? [`${normalized}.TW`, `${normalized}.TWO`]
        : [normalized];

    let resolvedSymbol = candidates[0];
    let bars: TerminalCandle[] = [];
    let lastError: unknown = null;

    for (const candidate of candidates) {
        try {
            const rawBars = await priceService.fetchHistory(candidate, fetchRange, timeframe);
            const sanitized = sanitizeCandles(rawBars, timeframe);
            if (sanitized.length > 0) {
                resolvedSymbol = candidate;
                bars = sanitized;
                break;
            }
        } catch (err) {
            lastError = err;
        }
    }

    if (bars.length === 0) {
        const reason = lastError instanceof Error ? `: ${lastError.message}` : '';
        throw new Error(`No historical data found for ${normalized}${reason}`);
    }

    const events = !isIntradayTimeframe(timeframe)
        ? await fetchTerminalDividends(resolvedSymbol, fetchRange)
        : [];

    const result: TerminalSeriesResult = {
        resolvedSymbol,
        bars,
        events,
        fetchedAt: now,
        fromCache: false,
    };

    const entry: CacheEntry = {
        result,
        expiresAt: now + TERMINAL_CACHE_TTL_MS,
    };
    candleCache.set(cacheKey, entry);
    candleCache.set(`${resolvedSymbol}:${timeframe}`, entry);

    return result;
}

function mapYahooQuoteTypeToMarket(symbol: string, quoteType?: string): TerminalMarket {
    if (quoteType === 'INDEX' || symbol.startsWith('^')) return 'Index';
    if (quoteType === 'CRYPTOCURRENCY' || symbol.endsWith('-USD') || symbol.endsWith('-USDT')) return 'Crypto';
    return inferTerminalMarket(symbol);
}

export async function searchTerminalSymbols(query: string): Promise<WatchlistItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const qUpper = foldHalfWidthUpper(trimmed);
    const results: WatchlistItem[] = [];
    const seen = new Map<string, number>();

    const pushItem = (item: WatchlistItem) => {
        const norm = normalizeTerminalSymbol(item.symbol);
        if (!norm) return;
        const enrichedName = enrichResultName(norm, item.name || norm);
        const existingIdx = seen.get(norm);
        if (existingIdx !== undefined) {
            const existing = results[existingIdx];
            if (hasCjkCharacters(enrichedName) && !hasCjkCharacters(existing.name)) {
                results[existingIdx] = { ...existing, name: enrichedName };
            }
            return;
        }
        seen.set(norm, results.length);
        results.push({ ...item, symbol: norm, name: enrichedName });
    };

    // 1. Instant bilingual local catalog & quick index matches (0ms, supports CN/EN aliases)
    const localHits = searchLocalBilingualCatalog(trimmed, 'ALL', 12);
    for (const entry of localHits) {
        pushItem({
            symbol: entry.symbol,
            name: formatBilingualName(entry),
            market: entry.market,
        });
    }

    for (const item of QUICK_INDEX_CATALOG) {
        if (
            item.symbol.toUpperCase().includes(qUpper)
            || item.name.toUpperCase().includes(qUpper)
        ) {
            pushItem(item);
        }
    }

    // 2. Always query official TWSE/TPEx for CJK or numeric queries in parallel with Yahoo
    const isTaiwanOrCjk = hasCjkCharacters(trimmed) || /^\d/.test(trimmed);
    const firstNonTwLocal = localHits.find((entry) => entry.market !== 'TW' && entry.market !== 'Index');
    const yahooQuery =
        hasCjkCharacters(trimmed) && firstNonTwLocal
            ? firstNonTwLocal.symbol.replace(/-USD(T)?$/i, '')
            : trimmed;

    const fetchYahooViaWorker = async (): Promise<WatchlistItem[]> => {
        try {
            const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(yahooQuery)}&quotesCount=12&lang=zh-Hant-TW&region=TW`;
            const workerRes = await fetchViaProxy(url, 5000);
            if (!workerRes) return [];
            const data = await workerRes.json();
            const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
            const out: WatchlistItem[] = [];
            for (const q of quotes) {
                if (
                    q?.symbol
                    && (q.quoteType === 'EQUITY'
                        || q.quoteType === 'ETF'
                        || q.quoteType === 'CRYPTOCURRENCY'
                        || q.quoteType === 'INDEX')
                ) {
                    const sym = normalizeTerminalSymbol(q.symbol);
                    out.push({
                        symbol: sym,
                        name: q.shortname || q.longname || sym,
                        market: mapYahooQuoteTypeToMarket(sym, q.quoteType),
                    });
                }
            }
            return out;
        } catch {
            return [];
        }
    };

    if (isTaiwanOrCjk) {
        const [twseRes, tpexRes, yahooWorkerRes] = await Promise.all([
            searchService.searchTW(trimmed).catch(() => []),
            searchService.searchTPEx(trimmed).catch(() => []),
            fetchYahooViaWorker(),
        ]);

        for (const item of [...twseRes, ...tpexRes]) {
            const sym = normalizeTerminalSymbol(item.symbol);
            pushItem({ symbol: sym, name: item.name || sym, market: 'TW' });
        }
        if (yahooWorkerRes.length > 0) {
            for (const item of yahooWorkerRes) pushItem(item);
        } else {
            const fallbackYahoo = await searchService.searchYahoo(yahooQuery, 'US').catch(() => []);
            for (const item of fallbackYahoo) {
                const sym = normalizeTerminalSymbol(item.symbol);
                pushItem({
                    symbol: sym,
                    name: item.name || sym,
                    market: item.market === 'Crypto' ? 'Crypto' : inferTerminalMarket(sym),
                });
            }
        }
    } else {
        const yahooWorkerRes = await fetchYahooViaWorker();
        if (yahooWorkerRes.length > 0) {
            for (const item of yahooWorkerRes) pushItem(item);
        } else {
            const searchLists = await Promise.all([
                searchService.search(trimmed, 'US').catch(() => []),
                searchService.search(trimmed, 'Crypto').catch(() => []),
            ]);
            for (const list of searchLists) {
                for (const item of list) {
                    const sym = normalizeTerminalSymbol(item.symbol);
                    pushItem({
                        symbol: sym,
                        name: item.name || sym,
                        market: item.market === 'Crypto' ? 'Crypto' : inferTerminalMarket(sym),
                    });
                }
            }
        }
    }

    return results;
}

export function loadWatchlist(): WatchlistItem[] {
    try {
        const raw = localStorage.getItem(TERMINAL_WATCHLIST_KEY);
        if (!raw) return DEFAULT_WATCHLIST.map((item) => ({ ...item }));
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return DEFAULT_WATCHLIST.map((item) => ({ ...item }));

        const seen = new Set<string>();
        const cleaned: WatchlistItem[] = [];
        for (const item of parsed) {
            if (!item || typeof item.symbol !== 'string') continue;
            const sym = normalizeTerminalSymbol(item.symbol);
            if (!sym || seen.has(sym)) continue;
            seen.add(sym);
            const market: TerminalMarket =
                item.market === 'TW' || item.market === 'US' || item.market === 'Crypto' || item.market === 'Index'
                    ? item.market
                    : inferTerminalMarket(sym);
            cleaned.push({
                symbol: sym,
                name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : sym,
                market,
            });
        }
        return cleaned;
    } catch {
        return DEFAULT_WATCHLIST.map((item) => ({ ...item }));
    }
}

export function saveWatchlist(items: WatchlistItem[]): void {
    try {
        localStorage.setItem(TERMINAL_WATCHLIST_KEY, JSON.stringify(items));
    } catch {
        // Ignore storage errors
    }
}

export function loadTerminalPreferences(): TerminalPreferences {
    try {
        const raw = localStorage.getItem(TERMINAL_PREFS_KEY);
        if (!raw) return { ...DEFAULT_TERMINAL_PREFS };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_TERMINAL_PREFS };

        const timeframe: TerminalTimeframe =
            parsed.timeframe === '5m'
            || parsed.timeframe === '15m'
            || parsed.timeframe === '30m'
            || parsed.timeframe === '60m'
            || parsed.timeframe === '1d'
            || parsed.timeframe === '1wk'
            || parsed.timeframe === '1mo'
                ? parsed.timeframe
                : DEFAULT_TERMINAL_PREFS.timeframe;
        const range: TerminalRange =
            parsed.range === '1M'
            || parsed.range === '3M'
            || parsed.range === '6M'
            || parsed.range === '1Y'
            || parsed.range === '3Y'
            || parsed.range === 'ALL'
                ? parsed.range
                : DEFAULT_TERMINAL_PREFS.range;
        const scaleMode: PriceScaleType =
            parsed.scaleMode === 'normal' || parsed.scaleMode === 'percent' || parsed.scaleMode === 'log'
                ? parsed.scaleMode
                : DEFAULT_TERMINAL_PREFS.scaleMode;
        const showCostLine =
            typeof parsed.showCostLine === 'boolean'
                ? parsed.showCostLine
                : DEFAULT_TERMINAL_PREFS.showCostLine;
        const lastSymbol =
            typeof parsed.lastSymbol === 'string' && parsed.lastSymbol.trim()
                ? normalizeTerminalSymbol(parsed.lastSymbol)
                : null;
        const autoRefresh =
            typeof parsed.autoRefresh === 'boolean'
                ? parsed.autoRefresh
                : DEFAULT_TERMINAL_PREFS.autoRefresh;

        return { timeframe, range, scaleMode, showCostLine, lastSymbol, autoRefresh };
    } catch {
        return { ...DEFAULT_TERMINAL_PREFS };
    }
}

export function saveTerminalPreferences(prefs: TerminalPreferences): void {
    try {
        localStorage.setItem(TERMINAL_PREFS_KEY, JSON.stringify(prefs));
    } catch {
        // Ignore storage errors
    }
}

export function loadMarketColorScheme(): MarketColorScheme {
    try {
        return localStorage.getItem(COLOR_SCHEME_STORAGE_KEY) === 'intl' ? 'intl' : 'tw';
    } catch {
        return 'tw';
    }
}

export function saveMarketColorScheme(scheme: MarketColorScheme): void {
    try {
        localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, scheme);
    } catch {
        // Ignore storage errors
    }
}
