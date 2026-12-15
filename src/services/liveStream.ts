import { fetchViaProxy } from './proxy';
import { getMarketSessionState } from '../utils/marketHours';

export type LiveStreamSource = 'yahoo-ws' | 'binance-ws' | 'twse-mis' | 'polling';
export type LiveStreamState = 'connecting' | 'live' | 'fallback' | 'paused' | 'closed';

export interface LiveTick {
    symbol: string;
    price: number;
    change?: number;
    changePercent?: number;
    timestampMs: number;
    dayVolume?: number;
    session?: 'pre' | 'regular' | 'post' | 'overnight';
    source: Exclude<LiveStreamSource, 'polling'>;
}

export interface LiveStreamCallbacks {
    onTick: (tick: LiveTick) => void;
    onStateChange: (state: LiveStreamState, source: LiveStreamSource) => void;
}

export interface LiveStreamOptions {
    WebSocketCtor?: typeof WebSocket;
    twsePollIntervalMs?: number;
    twseRecoveryIntervalMs?: number;
    binanceFirstTickTimeoutMs?: number;
    reconnectDelaysMs?: number[];
    maxReconnectAttempts?: number;
    ignoreMarketHours?: boolean;
}

export interface LiveStreamHandle {
    close: () => void;
}

export const YAHOO_WS_URL = 'wss://streamer.finance.yahoo.com/';
export const BINANCE_WS_BASE = 'wss://stream.binance.com:9443/ws';
export const BINANCE_COMBINED_WS_BASE = 'wss://stream.binance.com:9443/stream?streams=';
export const YAHOO_TW_STOCK_LIST_BASE = 'https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;autoRefresh=1;symbols=';
export const TWSE_MIS_POLL_INTERVAL_MS = 3_000;
export const TWSE_MIS_RECOVERY_INTERVAL_MS = 15_000;
export const RECONNECT_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000];

const USD_STABLECOINS = new Set(['USDT', 'USDC', 'DAI', 'FDUSD', 'BUSD', 'TUSD', 'USDP']);

function decodeBase64Bytes(base64: string): Uint8Array | null {
    const cleaned = base64.replace(/\s+/g, '');
    if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
        return null;
    }

    try {
        if (typeof atob === 'function') {
            const binary = atob(cleaned);
            const out = new Uint8Array(binary.length);
            for (let idx = 0; idx < binary.length; idx++) {
                out[idx] = binary.charCodeAt(idx);
            }
            return out;
        }

        const globalBuffer = (globalThis as { Buffer?: { from: (s: string, enc: string) => ArrayLike<number> } }).Buffer;
        if (globalBuffer) {
            return new Uint8Array(globalBuffer.from(cleaned, 'base64'));
        }
    } catch {
        return null;
    }

    return null;
}

function zigzagDecode(n: bigint): number {
    return Number((n >> 1n) ^ -(n & 1n));
}

function decodeYahooMarketHours(value: number): 'pre' | 'regular' | 'post' | 'overnight' | undefined {
    if (value === 0) return 'pre';
    if (value === 1) return 'regular';
    if (value === 2 || value === 3) return 'post';
    if (value === 4) return 'overnight';
    return undefined;
}

export function decodeYahooPricingData(base64: string): LiveTick | null {
    if (typeof base64 !== 'string') return null;
    const bytes = decodeBase64Bytes(base64);
    if (!bytes || bytes.length === 0) return null;

    let i = 0;
    const textDecoder = new TextDecoder();
    const dataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    const readVarint = (): bigint | null => {
        let val = 0n;
        let shift = 0n;
        while (i < bytes.length) {
            if (shift > 63n) return null;
            const b = bytes[i++];
            val |= BigInt(b & 0x7f) << shift;
            if ((b & 0x80) === 0) return val;
            shift += 7n;
        }
        return null;
    };

    let id = '';
    let price = NaN;
    let timestampMs: number | undefined;
    let session: 'pre' | 'regular' | 'post' | 'overnight' | undefined;
    let changePercent: number | undefined;
    let dayVolume: number | undefined;
    let change: number | undefined;

    while (i < bytes.length) {
        const tag = readVarint();
        if (tag === null) return null;
        const fieldNum = Number(tag >> 3n);
        const wireType = Number(tag & 0x7n);

        if (wireType === 0) {
            const raw = readVarint();
            if (raw === null) return null;
            if (fieldNum === 3) {
                const decodedTime = zigzagDecode(raw);
                if (Number.isFinite(decodedTime) && decodedTime > 0) {
                    timestampMs = decodedTime < 1e12 ? decodedTime * 1000 : decodedTime;
                }
            } else if (fieldNum === 7) {
                session = decodeYahooMarketHours(Number(raw));
            } else if (fieldNum === 9) {
                const vol = zigzagDecode(raw);
                if (Number.isFinite(vol) && vol >= 0) {
                    dayVolume = vol;
                }
            }
        } else if (wireType === 1) {
            if (i + 8 > bytes.length) return null;
            i += 8;
        } else if (wireType === 2) {
            const lenBig = readVarint();
            if (lenBig === null) return null;
            const len = Number(lenBig);
            if (!Number.isFinite(len) || len < 0 || i + len > bytes.length) return null;
            if (fieldNum === 1) {
                id = textDecoder.decode(bytes.subarray(i, i + len)).trim();
            }
            i += len;
        } else if (wireType === 5) {
            if (i + 4 > bytes.length) return null;
            const flt = dataView.getFloat32(i, true);
            i += 4;
            if (fieldNum === 2) {
                price = flt;
            } else if (fieldNum === 8 && Number.isFinite(flt)) {
                changePercent = flt;
            } else if (fieldNum === 12 && Number.isFinite(flt)) {
                change = flt;
            }
        } else {
            return null;
        }
    }

    if (!id || !Number.isFinite(price) || price <= 0) {
        return null;
    }

    return {
        symbol: id,
        price,
        ...(change !== undefined ? { change } : {}),
        ...(changePercent !== undefined ? { changePercent } : {}),
        timestampMs: timestampMs ?? Date.now(),
        ...(dayVolume !== undefined ? { dayVolume } : {}),
        ...(session !== undefined ? { session } : {}),
        source: 'yahoo-ws',
    };
}

export function toBinanceStreamPair(symbol: string): string | null {
    const upper = symbol.trim().toUpperCase();
    const match = /^([A-Z0-9]{2,10})-USDT?$/.exec(upper);
    if (!match) return null;
    const base = match[1];
    if (USD_STABLECOINS.has(base)) return null;
    return `${base.toLowerCase()}usdt`;
}

export function parseBinanceMiniTicker(raw: string, requestedSymbol: string): LiveTick | null {
    if (typeof raw !== 'string' || !raw.trim()) return null;

    let data: Record<string, unknown>;
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        data = parsed as Record<string, unknown>;
    } catch {
        return null;
    }

    const price = Number(data.c);
    if (!Number.isFinite(price) || price <= 0) return null;

    const open = Number(data.o);
    let change: number | undefined;
    let changePercent: number | undefined;
    if (Number.isFinite(open) && open > 0) {
        change = price - open;
        changePercent = (change / open) * 100;
    }

    const eventTime = Number(data.E);
    const timestampMs = Number.isFinite(eventTime) && eventTime > 0 ? eventTime : Date.now();
    const volume = Number(data.v);

    return {
        symbol: requestedSymbol,
        price,
        ...(change !== undefined ? { change, changePercent } : {}),
        timestampMs,
        ...(Number.isFinite(volume) && volume >= 0 ? { dayVolume: volume } : {}),
        session: 'regular',
        source: 'binance-ws',
    };
}

function parseFirstValidTwseQuote(raw: unknown): number {
    if (typeof raw === 'number') {
        return Number.isFinite(raw) && raw > 0 ? raw : 0;
    }
    if (typeof raw !== 'string') return 0;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '-') return 0;
    for (const part of trimmed.split('_')) {
        const token = part.trim();
        if (!token || token === '-') continue;
        const n = Number(token);
        if (Number.isFinite(n) && n > 0) return n;
    }
    return 0;
}

export function toTwseMisExCh(symbols: string[], includeBothExchanges = false): string {
    const out: string[] = [];
    const seen = new Set<string>();

    const pushChannel = (channel: string) => {
        if (!seen.has(channel)) {
            seen.add(channel);
            out.push(channel);
        }
    };

    for (const rawSym of symbols) {
        const upper = rawSym.trim().toUpperCase();
        if (!upper || upper.startsWith('^')) continue;
        const match = /^([A-Z0-9]+)\.(TW|TWO)$/.exec(upper);
        if (!match) continue;
        const [, code, suffix] = match;
        const primary = suffix === 'TWO' ? 'otc' : 'tse';
        pushChannel(`${primary}_${code}.tw`);
        if (includeBothExchanges) {
            const secondary = primary === 'tse' ? 'otc' : 'tse';
            pushChannel(`${secondary}_${code}.tw`);
        }
    }

    return out.join('|');
}

export function parseTwseMisResponse(data: unknown): LiveTick[] {
    if (!data || typeof data !== 'object') return [];
    const msgArray = (data as { msgArray?: unknown }).msgArray;
    if (!Array.isArray(msgArray)) return [];

    const ticks: LiveTick[] = [];
    const seenCodes = new Set<string>();
    for (const entry of msgArray) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Record<string, unknown>;

        const price =
            parseFirstValidTwseQuote(item.z)
            || parseFirstValidTwseQuote(item.b)
            || parseFirstValidTwseQuote(item.a);
        if (price <= 0) continue;

        let code = '';
        if (typeof item.c === 'string') code = item.c.trim().toUpperCase();
        else if (typeof item.c === 'number' && Number.isFinite(item.c)) code = String(item.c).trim().toUpperCase();

        let ex = typeof item.ex === 'string' ? item.ex.trim().toLowerCase() : '';
        if ((!code || !ex) && typeof item.ch === 'string') {
            const chMatch = /^(tse|otc)_([A-Z0-9]+)\.tw$/i.exec(item.ch.trim());
            if (chMatch) {
                if (!ex) ex = chMatch[1].toLowerCase();
                if (!code) code = chMatch[2].toUpperCase();
            }
        }
        if (!code || seenCodes.has(code)) continue;
        seenCodes.add(code);

        const symbol = `${code}.${ex === 'otc' ? 'TWO' : 'TW'}`;
        const prevClose = Number(item.y);
        let change: number | undefined;
        let changePercent: number | undefined;
        if (Number.isFinite(prevClose) && prevClose > 0) {
            change = price - prevClose;
            changePercent = (change / prevClose) * 100;
        }

        const lots = Number(item.v);
        const dayVolume = Number.isFinite(lots) && lots >= 0 ? lots * 1000 : undefined;

        const rawTlong = Number(item.tlong);
        const timestampMs = Number.isFinite(rawTlong) && rawTlong > 0 ? rawTlong : Date.now();

        ticks.push({
            symbol,
            price,
            ...(change !== undefined ? { change, changePercent } : {}),
            timestampMs,
            ...(dayVolume !== undefined ? { dayVolume } : {}),
            session: 'regular',
            source: 'twse-mis',
        });
    }

    return ticks;
}

export async function fetchTwseMisQuotes(symbols: string[]): Promise<LiveTick[]> {
    const codeToRequested = new Map<string, string>();
    const validSymbols: string[] = [];
    for (const rawSym of symbols) {
        const trimmed = rawSym.trim();
        const upper = trimmed.toUpperCase();
        if (!upper || upper.startsWith('^')) continue;
        const match = /^([A-Z0-9]+)\.(TW|TWO)$/.exec(upper);
        if (!match) continue;
        const code = match[1];
        if (!codeToRequested.has(code)) {
            codeToRequested.set(code, trimmed);
            validSymbols.push(trimmed);
        }
    }
    if (validSymbols.length === 0) return [];

    const BATCH_SIZE = 20;
    const batches: string[][] = [];
    for (let i = 0; i < validSymbols.length; i += BATCH_SIZE) {
        batches.push(validSymbols.slice(i, i + BATCH_SIZE));
    }

    const batchResults = await Promise.all(batches.map(async (batch) => {
        const exCh = toTwseMisExCh(batch, true);
        if (!exCh) return [] as LiveTick[];

        const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(exCh)}&json=1&delay=0&_=${Date.now()}`;
        const response = await fetchViaProxy(url, 5000);
        if (!response) return [] as LiveTick[];

        try {
            const json: unknown = await response.json();
            return parseTwseMisResponse(json).map((tick) => {
                const tickCode = tick.symbol.split('.')[0].toUpperCase();
                const canonical = codeToRequested.get(tickCode);
                return canonical ? { ...tick, symbol: canonical } : tick;
            });
        } catch {
            return [] as LiveTick[];
        }
    }));

    return batchResults.flat();
}

export function isTaiwanLiveSymbol(symbol: string): boolean {
    const upper = symbol.trim().toUpperCase();
    if (!upper) return false;
    return /\.(TW|TWO)$/i.test(upper) || upper === '^TWII' || upper === '^TWOII';
}

export function parseYahooTwQuotesResponse(data: unknown): LiveTick[] {
    if (!Array.isArray(data)) return [];

    const ticks: LiveTick[] = [];
    const seenKeys = new Set<string>();

    for (const entry of data) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Record<string, unknown>;

        const symbol = typeof item.symbol === 'string' ? item.symbol.trim().toUpperCase() : '';
        if (!symbol) continue;

        const rawPrice = item.price && typeof item.price === 'object'
            ? (item.price as Record<string, unknown>).raw
            : item.price;
        const price = Number(rawPrice);
        if (!Number.isFinite(price) || price <= 0) continue;

        const codeMatch = /^([A-Z0-9]+)\.(TW|TWO)$/i.exec(symbol);
        const dedupeKey = codeMatch ? codeMatch[1] : symbol;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const rawPrevClose = item.regularMarketPreviousClose && typeof item.regularMarketPreviousClose === 'object'
            ? (item.regularMarketPreviousClose as Record<string, unknown>).raw
            : item.regularMarketPreviousClose;
        const prevClose = Number(rawPrevClose);

        const rawChange = item.change && typeof item.change === 'object'
            ? (item.change as Record<string, unknown>).raw
            : item.change;
        let change: number | undefined;
        const parsedChange = Number(rawChange);
        if (Number.isFinite(parsedChange)) {
            change = parsedChange;
        } else if (Number.isFinite(prevClose) && prevClose > 0) {
            change = price - prevClose;
        }

        let changePercent: number | undefined;
        if (typeof item.changePercent === 'string') {
            const pct = Number(item.changePercent.replace(/[%\s+]/g, ''));
            if (Number.isFinite(pct)) {
                changePercent = pct;
            }
        } else if (typeof item.changePercent === 'number' && Number.isFinite(item.changePercent)) {
            changePercent = item.changePercent;
        }
        if (changePercent === undefined && change !== undefined && Number.isFinite(prevClose) && prevClose > 0) {
            changePercent = (change / prevClose) * 100;
        }

        const vol = Number(item.volume);
        const dayVolume = Number.isFinite(vol) && vol >= 0 ? vol : undefined;

        const parsedTime = typeof item.regularMarketTime === 'string'
            ? Date.parse(item.regularMarketTime)
            : typeof item.regularMarketTime === 'number'
                ? (item.regularMarketTime < 1e12 ? item.regularMarketTime * 1000 : item.regularMarketTime)
                : NaN;
        const timestampMs = Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : Date.now();

        ticks.push({
            symbol,
            price,
            ...(change !== undefined ? { change } : {}),
            ...(changePercent !== undefined ? { changePercent } : {}),
            timestampMs,
            ...(dayVolume !== undefined ? { dayVolume } : {}),
            session: 'regular',
            source: 'twse-mis',
        });
    }

    return ticks;
}

export async function fetchYahooTwQuotes(symbols: string[]): Promise<LiveTick[]> {
    const exactRequested = new Map<string, string>();
    const codeToRequested = new Map<string, string>();
    const validSymbols: string[] = [];

    for (const rawSym of symbols) {
        const trimmed = rawSym.trim();
        const upper = trimmed.toUpperCase();
        if (!upper || !isTaiwanLiveSymbol(upper) || exactRequested.has(upper)) continue;
        exactRequested.set(upper, trimmed);
        const match = /^([A-Z0-9]+)\.(TW|TWO)$/.exec(upper);
        if (match && !codeToRequested.has(match[1])) {
            codeToRequested.set(match[1], trimmed);
        }
        validSymbols.push(trimmed);
    }
    if (validSymbols.length === 0) return [];

    const BATCH_SIZE = 30;
    const batches: string[][] = [];
    for (let i = 0; i < validSymbols.length; i += BATCH_SIZE) {
        batches.push(validSymbols.slice(i, i + BATCH_SIZE));
    }

    const batchResults = await Promise.all(batches.map(async (batch) => {
        const url = `${YAHOO_TW_STOCK_LIST_BASE}${encodeURIComponent(batch.join(','))}?_=${Date.now()}`;
        const response = await fetchViaProxy(url, 5000);
        if (!response) return [] as LiveTick[];

        try {
            const json: unknown = await response.json();
            return parseYahooTwQuotesResponse(json).map((tick) => {
                const tickUpper = tick.symbol.toUpperCase();
                let canonical = exactRequested.get(tickUpper);
                if (!canonical) {
                    const match = /^([A-Z0-9]+)\.(TW|TWO)$/.exec(tickUpper);
                    if (match) {
                        canonical = codeToRequested.get(match[1]);
                    }
                }
                return canonical ? { ...tick, symbol: canonical } : tick;
            });
        } catch {
            return [] as LiveTick[];
        }
    }));

    return batchResults.flat();
}

export async function fetchTaiwanLiveQuotes(symbols: string[]): Promise<LiveTick[]> {
    const yahooTicks = await fetchYahooTwQuotes(symbols);
    if (yahooTicks.length > 0) {
        return yahooTicks;
    }
    return fetchTwseMisQuotes(symbols);
}

export function resolveLiveStreamSource(symbol: string): LiveStreamSource {
    const trimmed = symbol.trim();
    if (!trimmed) return 'polling';
    if (toBinanceStreamPair(trimmed)) return 'binance-ws';
    if (isTaiwanLiveSymbol(trimmed)) return 'twse-mis';
    return 'yahoo-ws';
}

export function subscribeLiveQuotes(
    symbol: string,
    callbacks: LiveStreamCallbacks,
    options?: LiveStreamOptions,
): LiveStreamHandle {
    const trimmedSymbol = symbol.trim();
    const initialSource = resolveLiveStreamSource(trimmedSymbol);

    if (initialSource === 'polling') {
        callbacks.onStateChange('fallback', 'polling');
        return { close: () => {} };
    }

    const WsCtor = options?.WebSocketCtor
        ?? (typeof globalThis !== 'undefined' && typeof globalThis.WebSocket === 'function'
            ? globalThis.WebSocket
            : undefined);
    const twsePollIntervalMs = options?.twsePollIntervalMs ?? TWSE_MIS_POLL_INTERVAL_MS;
    const twseRecoveryIntervalMs = options?.twseRecoveryIntervalMs ?? TWSE_MIS_RECOVERY_INTERVAL_MS;
    const binanceFirstTickTimeoutMs = options?.binanceFirstTickTimeoutMs ?? 6_000;
    const reconnectDelaysMs = options?.reconnectDelaysMs ?? RECONNECT_DELAYS_MS;
    const maxReconnectAttempts = options?.maxReconnectAttempts ?? 4;

    let closed = false;
    let connGen = 0;
    let reconnectAttempts = 0;
    let misFailures = 0;
    let misRecoveryAttempts = 0;
    let useYahooForCrypto = false;

    let activeWs: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let firstTickTimer: ReturnType<typeof setTimeout> | null = null;
    let misTimer: ReturnType<typeof setTimeout> | null = null;

    const isDocumentHidden = () =>
        typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const clearAllTimers = () => {
        if (reconnectTimer !== null) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
        if (firstTickTimer !== null) {
            clearTimeout(firstTickTimer);
            firstTickTimer = null;
        }
        if (misTimer !== null) {
            clearTimeout(misTimer);
            misTimer = null;
        }
    };

    const closeActiveWs = () => {
        if (!activeWs) return;
        const ws = activeWs;
        activeWs = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
            ws.close();
        } catch {
            // Ignore close errors
        }
    };

    const cleanupConnection = () => {
        connGen += 1;
        clearAllTimers();
        closeActiveWs();
    };

    const connectYahooWs = () => {
        if (closed || isDocumentHidden()) return;
        cleanupConnection();
        const myGen = connGen;

        if (!WsCtor) {
            callbacks.onStateChange('fallback', 'polling');
            return;
        }

        callbacks.onStateChange('connecting', 'yahoo-ws');

        let ws: WebSocket;
        try {
            ws = new WsCtor(YAHOO_WS_URL);
        } catch {
            callbacks.onStateChange('fallback', 'polling');
            return;
        }
        activeWs = ws;

        const scheduleReconnect = () => {
            if (closed || isDocumentHidden() || connGen !== myGen) return;
            cleanupConnection();
            callbacks.onStateChange('fallback', 'polling');
            if (reconnectAttempts < maxReconnectAttempts) {
                const delay = reconnectDelaysMs[Math.min(reconnectAttempts, reconnectDelaysMs.length - 1)] ?? 30_000;
                reconnectAttempts += 1;
                reconnectTimer = setTimeout(() => {
                    if (!closed && !isDocumentHidden()) {
                        connectYahooWs();
                    }
                }, delay);
            }
        };

        ws.onopen = () => {
            if (closed || connGen !== myGen) return;
            reconnectAttempts = 0;
            try {
                ws.send(JSON.stringify({ subscribe: [trimmedSymbol] }));
            } catch {
                scheduleReconnect();
                return;
            }
            callbacks.onStateChange('live', 'yahoo-ws');
        };

        ws.onmessage = (event) => {
            if (closed || connGen !== myGen) return;
            if (typeof event.data !== 'string') return;
            const tick = decodeYahooPricingData(event.data);
            if (!tick) return;
            if (tick.symbol.toUpperCase() !== trimmedSymbol.toUpperCase()) return;
            callbacks.onTick(tick);
        };

        ws.onerror = () => {
            scheduleReconnect();
        };

        ws.onclose = () => {
            scheduleReconnect();
        };
    };

    const connectBinanceWs = () => {
        if (closed || isDocumentHidden()) return;
        const pair = toBinanceStreamPair(trimmedSymbol);
        if (!pair) {
            connectYahooWs();
            return;
        }

        cleanupConnection();
        const myGen = connGen;

        if (!WsCtor) {
            callbacks.onStateChange('fallback', 'polling');
            return;
        }

        callbacks.onStateChange('connecting', 'binance-ws');

        let ws: WebSocket;
        try {
            ws = new WsCtor(`${BINANCE_WS_BASE}/${pair}@miniTicker`);
        } catch {
            useYahooForCrypto = true;
            connectYahooWs();
            return;
        }
        activeWs = ws;
        let receivedFirstTick = false;

        const failoverToYahoo = () => {
            if (closed || isDocumentHidden() || connGen !== myGen) return;
            cleanupConnection();
            useYahooForCrypto = true;
            reconnectAttempts = 0;
            connectYahooWs();
        };

        const handleDisconnect = () => {
            if (closed || isDocumentHidden() || connGen !== myGen) return;
            if (!receivedFirstTick) {
                failoverToYahoo();
                return;
            }
            cleanupConnection();
            callbacks.onStateChange('fallback', 'polling');
            if (reconnectAttempts < maxReconnectAttempts) {
                const delay = reconnectDelaysMs[Math.min(reconnectAttempts, reconnectDelaysMs.length - 1)] ?? 30_000;
                reconnectAttempts += 1;
                reconnectTimer = setTimeout(() => {
                    if (!closed && !isDocumentHidden()) {
                        connectBinanceWs();
                    }
                }, delay);
            }
        };

        firstTickTimer = setTimeout(() => {
            if (!receivedFirstTick && connGen === myGen && !closed && !isDocumentHidden()) {
                failoverToYahoo();
            }
        }, binanceFirstTickTimeoutMs);

        ws.onmessage = (event) => {
            if (closed || connGen !== myGen) return;
            if (typeof event.data !== 'string') return;
            const tick = parseBinanceMiniTicker(event.data, trimmedSymbol);
            if (!tick) return;

            if (!receivedFirstTick) {
                receivedFirstTick = true;
                reconnectAttempts = 0;
                if (firstTickTimer !== null) {
                    clearTimeout(firstTickTimer);
                    firstTickTimer = null;
                }
                callbacks.onStateChange('live', 'binance-ws');
            }
            callbacks.onTick(tick);
        };

        ws.onerror = () => {
            handleDisconnect();
        };

        ws.onclose = () => {
            handleDisconnect();
        };
    };

    const connectTwseMis = () => {
        if (closed || isDocumentHidden()) return;
        cleanupConnection();
        const myGen = connGen;

        callbacks.onStateChange('connecting', 'twse-mis');

        const pollOnce = async () => {
            if (closed || isDocumentHidden() || connGen !== myGen) return;

            let matched: LiveTick | undefined;
            try {
                const ticks = await fetchTaiwanLiveQuotes([trimmedSymbol]);
                if (closed || isDocumentHidden() || connGen !== myGen) return;
                matched = ticks.find((t) => t.symbol.toUpperCase() === trimmedSymbol.toUpperCase()) ?? ticks[0];
            } catch {
                matched = undefined;
            }

            if (closed || isDocumentHidden() || connGen !== myGen) return;

            if (matched) {
                misFailures = 0;
                misRecoveryAttempts = 0;
                callbacks.onStateChange('live', 'twse-mis');
                callbacks.onTick(matched);
                misTimer = setTimeout(() => {
                    void pollOnce();
                }, twsePollIntervalMs);
                return;
            }

            misFailures += 1;
            if (misFailures >= 2) {
                callbacks.onStateChange('fallback', 'polling');
                if (misRecoveryAttempts < maxReconnectAttempts) {
                    misRecoveryAttempts += 1;
                    misTimer = setTimeout(() => {
                        void pollOnce();
                    }, twseRecoveryIntervalMs);
                }
                return;
            }

            misTimer = setTimeout(() => {
                void pollOnce();
            }, twsePollIntervalMs);
        };

        void pollOnce();
    };

    const startActiveSource = () => {
        if (closed || isDocumentHidden()) return;
        if (initialSource === 'binance-ws') {
            if (useYahooForCrypto) {
                connectYahooWs();
            } else {
                connectBinanceWs();
            }
        } else if (initialSource === 'twse-mis') {
            connectTwseMis();
        } else {
            connectYahooWs();
        }
    };

    const handleVisibilityChange = () => {
        if (closed) return;
        if (isDocumentHidden()) {
            cleanupConnection();
        } else {
            reconnectAttempts = 0;
            misFailures = 0;
            misRecoveryAttempts = 0;
            startActiveSource();
        }
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    if (!isDocumentHidden()) {
        startActiveSource();
    }

    return {
        close: () => {
            if (closed) return;
            closed = true;
            cleanupConnection();
            if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
                document.removeEventListener('visibilitychange', handleVisibilityChange);
            }
        },
    };
}

export function parseBinanceCombinedMessage(
    raw: string,
    pairToSymbol: Map<string, string>,
): LiveTick | null {
    if (typeof raw !== 'string' || !raw.trim()) return null;

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }

    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const payload = obj.data && typeof obj.data === 'object'
        ? (obj.data as Record<string, unknown>)
        : obj;

    let pair = '';
    if (typeof obj.stream === 'string' && obj.stream.includes('@')) {
        pair = obj.stream.split('@')[0].trim().toLowerCase();
    } else if (typeof payload.s === 'string') {
        pair = payload.s.trim().toLowerCase();
    }
    if (!pair) return null;

    const requestedSymbol = pairToSymbol.get(pair);
    if (!requestedSymbol) return null;

    const price = Number(payload.c);
    if (!Number.isFinite(price) || price <= 0) return null;

    const open = Number(payload.o);
    let change: number | undefined;
    let changePercent: number | undefined;
    if (Number.isFinite(open) && open > 0) {
        change = price - open;
        changePercent = (change / open) * 100;
    }

    const eventTime = Number(payload.E);
    const timestampMs = Number.isFinite(eventTime) && eventTime > 0 ? eventTime : Date.now();
    const volume = Number(payload.v);

    return {
        symbol: requestedSymbol,
        price,
        ...(change !== undefined ? { change, changePercent } : {}),
        timestampMs,
        ...(Number.isFinite(volume) && volume >= 0 ? { dayVolume: volume } : {}),
        session: 'regular',
        source: 'binance-ws',
    };
}

function detachAndCloseWs(ws: WebSocket | null): void {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
        ws.close();
    } catch {
        // Ignore close errors
    }
}

type ChannelState = 'idle' | 'connecting' | 'live' | 'fallback';

export function subscribeMultiLiveQuotes(
    symbols: string[],
    callbacks: LiveStreamCallbacks,
    options?: LiveStreamOptions,
): LiveStreamHandle {
    const uniqueSymbols: string[] = [];
    const seenUpper = new Set<string>();
    for (const raw of symbols) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const upper = trimmed.toUpperCase();
        if (seenUpper.has(upper)) continue;
        seenUpper.add(upper);
        uniqueSymbols.push(trimmed);
    }

    if (uniqueSymbols.length === 0) {
        callbacks.onStateChange('fallback', 'polling');
        return { close: () => {} };
    }

    const WsCtor = options?.WebSocketCtor
        ?? (typeof globalThis !== 'undefined' && typeof globalThis.WebSocket === 'function'
            ? globalThis.WebSocket
            : undefined);
    const twsePollIntervalMs = options?.twsePollIntervalMs ?? TWSE_MIS_POLL_INTERVAL_MS;
    const twseRecoveryIntervalMs = options?.twseRecoveryIntervalMs ?? TWSE_MIS_RECOVERY_INTERVAL_MS;
    const binanceFirstTickTimeoutMs = options?.binanceFirstTickTimeoutMs ?? 6_000;
    const reconnectDelaysMs = options?.reconnectDelaysMs ?? RECONNECT_DELAYS_MS;
    const maxReconnectAttempts = options?.maxReconnectAttempts ?? 4;
    const ignoreMarketHours = options?.ignoreMarketHours ?? false;

    const binancePairToSymbol = new Map<string, string>();
    const twSymbols: string[] = [];
    const yahooSymbols: string[] = [];
    const yahooUpperMap = new Map<string, string>();

    for (const sym of uniqueSymbols) {
        const pair = toBinanceStreamPair(sym);
        if (pair) {
            binancePairToSymbol.set(pair, sym);
        } else if (isTaiwanLiveSymbol(sym)) {
            twSymbols.push(sym);
        } else {
            yahooSymbols.push(sym);
            yahooUpperMap.set(sym.toUpperCase(), sym);
        }
    }

    let closed = false;
    let cryptoFailedOverToYahoo = false;

    let yahooGen = 0;
    let yahooAttempts = 0;
    let yahooWs: WebSocket | null = null;
    let yahooReconnectTimer: ReturnType<typeof setTimeout> | null = null;

    let binanceGen = 0;
    let binanceAttempts = 0;
    let binanceWs: WebSocket | null = null;
    let binanceFirstTickTimer: ReturnType<typeof setTimeout> | null = null;
    let binanceReconnectTimer: ReturnType<typeof setTimeout> | null = null;

    let twseGen = 0;
    let misFailures = 0;
    let misRecoveryAttempts = 0;
    let misTimer: ReturnType<typeof setTimeout> | null = null;

    const channelStates: { yahoo: ChannelState; binance: ChannelState; twse: ChannelState } = {
        yahoo: 'idle',
        binance: 'idle',
        twse: 'idle',
    };

    let lastEmittedState: LiveStreamState | null = null;
    let lastEmittedSource: LiveStreamSource | null = null;

    const emitAggregateState = () => {
        if (closed) return;
        let nextState: LiveStreamState = 'fallback';
        let nextSource: LiveStreamSource = 'polling';

        if (channelStates.yahoo === 'live' || channelStates.binance === 'live' || channelStates.twse === 'live') {
            nextState = 'live';
            nextSource = channelStates.yahoo === 'live'
                ? 'yahoo-ws'
                : channelStates.binance === 'live'
                    ? 'binance-ws'
                    : 'twse-mis';
        } else if (
            channelStates.yahoo === 'connecting'
            || channelStates.binance === 'connecting'
            || channelStates.twse === 'connecting'
        ) {
            nextState = 'connecting';
            nextSource = channelStates.yahoo === 'connecting'
                ? 'yahoo-ws'
                : channelStates.binance === 'connecting'
                    ? 'binance-ws'
                    : 'twse-mis';
        }

        if (nextState !== lastEmittedState || nextSource !== lastEmittedSource) {
            lastEmittedState = nextState;
            lastEmittedSource = nextSource;
            callbacks.onStateChange(nextState, nextSource);
        }
    };

    const isDocumentHidden = () =>
        typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const cleanupYahoo = () => {
        yahooGen += 1;
        if (yahooReconnectTimer !== null) {
            clearTimeout(yahooReconnectTimer);
            yahooReconnectTimer = null;
        }
        detachAndCloseWs(yahooWs);
        yahooWs = null;
    };

    const cleanupBinance = () => {
        binanceGen += 1;
        if (binanceFirstTickTimer !== null) {
            clearTimeout(binanceFirstTickTimer);
            binanceFirstTickTimer = null;
        }
        if (binanceReconnectTimer !== null) {
            clearTimeout(binanceReconnectTimer);
            binanceReconnectTimer = null;
        }
        detachAndCloseWs(binanceWs);
        binanceWs = null;
    };

    const cleanupTwse = () => {
        twseGen += 1;
        if (misTimer !== null) {
            clearTimeout(misTimer);
            misTimer = null;
        }
    };

    const cleanupAllChannels = () => {
        cleanupYahoo();
        cleanupBinance();
        cleanupTwse();
        channelStates.yahoo = 'idle';
        channelStates.binance = 'idle';
        channelStates.twse = 'idle';
    };

    const startYahooChannel = () => {
        if (closed || isDocumentHidden() || yahooSymbols.length === 0) return;
        cleanupYahoo();
        const myGen = yahooGen;

        if (!WsCtor) {
            channelStates.yahoo = 'fallback';
            emitAggregateState();
            return;
        }

        channelStates.yahoo = 'connecting';
        emitAggregateState();

        let ws: WebSocket;
        try {
            ws = new WsCtor(YAHOO_WS_URL);
        } catch {
            channelStates.yahoo = 'fallback';
            emitAggregateState();
            return;
        }
        yahooWs = ws;

        const scheduleReconnect = () => {
            if (closed || isDocumentHidden() || yahooGen !== myGen) return;
            cleanupYahoo();
            channelStates.yahoo = 'fallback';
            emitAggregateState();
            if (yahooAttempts < maxReconnectAttempts) {
                const delay = reconnectDelaysMs[Math.min(yahooAttempts, reconnectDelaysMs.length - 1)] ?? 30_000;
                yahooAttempts += 1;
                yahooReconnectTimer = setTimeout(() => {
                    if (!closed && !isDocumentHidden()) {
                        startYahooChannel();
                    }
                }, delay);
            }
        };

        ws.onopen = () => {
            if (closed || yahooGen !== myGen) return;
            yahooAttempts = 0;
            try {
                ws.send(JSON.stringify({ subscribe: [...yahooSymbols] }));
            } catch {
                scheduleReconnect();
                return;
            }
            channelStates.yahoo = 'live';
            emitAggregateState();
        };

        ws.onmessage = (event) => {
            if (closed || yahooGen !== myGen || typeof event.data !== 'string') return;
            const tick = decodeYahooPricingData(event.data);
            if (!tick) return;
            const canonical = yahooUpperMap.get(tick.symbol.toUpperCase());
            if (!canonical) return;
            callbacks.onTick({ ...tick, symbol: canonical });
        };

        ws.onerror = () => {
            scheduleReconnect();
        };

        ws.onclose = () => {
            scheduleReconnect();
        };
    };

    const startBinanceChannel = () => {
        if (closed || isDocumentHidden() || binancePairToSymbol.size === 0 || cryptoFailedOverToYahoo) {
            return;
        }
        cleanupBinance();
        const myGen = binanceGen;

        if (!WsCtor) {
            channelStates.binance = 'fallback';
            emitAggregateState();
            return;
        }

        channelStates.binance = 'connecting';
        emitAggregateState();

        const streams = Array.from(binancePairToSymbol.keys())
            .map((p) => `${p}@miniTicker`)
            .join('/');
        let ws: WebSocket;
        try {
            ws = new WsCtor(`${BINANCE_COMBINED_WS_BASE}${streams}`);
        } catch {
            cryptoFailedOverToYahoo = true;
            channelStates.binance = 'idle';
            for (const sym of binancePairToSymbol.values()) {
                if (!yahooUpperMap.has(sym.toUpperCase())) {
                    yahooSymbols.push(sym);
                    yahooUpperMap.set(sym.toUpperCase(), sym);
                }
            }
            startYahooChannel();
            return;
        }
        binanceWs = ws;
        let receivedFirstTick = false;

        const failoverToYahoo = () => {
            if (closed || isDocumentHidden() || binanceGen !== myGen) return;
            cleanupBinance();
            cryptoFailedOverToYahoo = true;
            channelStates.binance = 'idle';
            const newlyAdded: string[] = [];
            for (const sym of binancePairToSymbol.values()) {
                if (!yahooUpperMap.has(sym.toUpperCase())) {
                    yahooSymbols.push(sym);
                    yahooUpperMap.set(sym.toUpperCase(), sym);
                    newlyAdded.push(sym);
                }
            }
            if (channelStates.yahoo === 'live' && yahooWs && newlyAdded.length > 0) {
                try {
                    yahooWs.send(JSON.stringify({ subscribe: [...yahooSymbols] }));
                    emitAggregateState();
                    return;
                } catch {
                    // Re-establish Yahoo socket cleanly below
                }
            }
            startYahooChannel();
            emitAggregateState();
        };

        const handleDisconnect = () => {
            if (closed || isDocumentHidden() || binanceGen !== myGen) return;
            if (!receivedFirstTick) {
                failoverToYahoo();
                return;
            }
            cleanupBinance();
            channelStates.binance = 'fallback';
            emitAggregateState();
            if (binanceAttempts < maxReconnectAttempts) {
                const delay = reconnectDelaysMs[Math.min(binanceAttempts, reconnectDelaysMs.length - 1)] ?? 30_000;
                binanceAttempts += 1;
                binanceReconnectTimer = setTimeout(() => {
                    if (!closed && !isDocumentHidden()) {
                        startBinanceChannel();
                    }
                }, delay);
            }
        };

        binanceFirstTickTimer = setTimeout(() => {
            if (!receivedFirstTick && binanceGen === myGen && !closed && !isDocumentHidden()) {
                failoverToYahoo();
            }
        }, binanceFirstTickTimeoutMs);

        ws.onmessage = (event) => {
            if (closed || binanceGen !== myGen || typeof event.data !== 'string') return;
            const tick = parseBinanceCombinedMessage(event.data, binancePairToSymbol);
            if (!tick) return;

            if (!receivedFirstTick) {
                receivedFirstTick = true;
                binanceAttempts = 0;
                if (binanceFirstTickTimer !== null) {
                    clearTimeout(binanceFirstTickTimer);
                    binanceFirstTickTimer = null;
                }
                channelStates.binance = 'live';
                emitAggregateState();
            }
            callbacks.onTick(tick);
        };

        ws.onerror = () => {
            handleDisconnect();
        };

        ws.onclose = () => {
            handleDisconnect();
        };
    };

    const startTwseChannel = () => {
        if (closed || isDocumentHidden() || twSymbols.length === 0) return;
        if (!ignoreMarketHours && getMarketSessionState('TW', twSymbols[0]) === 'closed') {
            channelStates.twse = 'idle';
            emitAggregateState();
            return;
        }
        cleanupTwse();
        const myGen = twseGen;

        channelStates.twse = 'connecting';
        emitAggregateState();

        const pollOnce = async () => {
            if (closed || isDocumentHidden() || twseGen !== myGen) return;

            let ticks: LiveTick[] = [];
            try {
                ticks = await fetchTaiwanLiveQuotes(twSymbols);
            } catch {
                ticks = [];
            }

            if (closed || isDocumentHidden() || twseGen !== myGen) return;

            if (ticks.length > 0) {
                misFailures = 0;
                misRecoveryAttempts = 0;
                channelStates.twse = 'live';
                emitAggregateState();
                for (const t of ticks) {
                    callbacks.onTick(t);
                }
                misTimer = setTimeout(() => {
                    void pollOnce();
                }, twsePollIntervalMs);
                return;
            }

            misFailures += 1;
            if (misFailures >= 2) {
                channelStates.twse = 'fallback';
                emitAggregateState();
                if (misRecoveryAttempts < maxReconnectAttempts) {
                    misRecoveryAttempts += 1;
                    misTimer = setTimeout(() => {
                        void pollOnce();
                    }, twseRecoveryIntervalMs);
                }
                return;
            }

            misTimer = setTimeout(() => {
                void pollOnce();
            }, twsePollIntervalMs);
        };

        void pollOnce();
    };

    const startAllChannels = () => {
        if (closed || isDocumentHidden()) return;
        startYahooChannel();
        startBinanceChannel();
        startTwseChannel();
    };

    const handleVisibilityChange = () => {
        if (closed) return;
        if (isDocumentHidden()) {
            cleanupAllChannels();
        } else {
            yahooAttempts = 0;
            binanceAttempts = 0;
            misFailures = 0;
            misRecoveryAttempts = 0;
            lastEmittedState = null;
            lastEmittedSource = null;
            startAllChannels();
        }
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    if (!isDocumentHidden()) {
        startAllChannels();
    }

    return {
        close: () => {
            if (closed) return;
            closed = true;
            cleanupAllChannels();
            if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
                document.removeEventListener('visibilitychange', handleVisibilityChange);
            }
        },
    };
}
