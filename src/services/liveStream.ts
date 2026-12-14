import { fetchViaProxy } from './proxy';

export type LiveStreamSource = 'yahoo-ws' | 'binance-ws' | 'twse-mis' | 'polling';
export type LiveStreamState = 'connecting' | 'live' | 'fallback' | 'paused' | 'closed';

export interface LiveTick {
    symbol: string;
    price: number;
    change?: number;
    changePercent?: number;
    timestampMs: number;
    dayVolume?: number;
    session?: 'pre' | 'regular' | 'post';
    source: Exclude<LiveStreamSource, 'polling'>;
}

export interface LiveStreamCallbacks {
    onTick: (tick: LiveTick) => void;
    onStateChange: (state: LiveStreamState, source: LiveStreamSource) => void;
}

export interface LiveStreamOptions {
    WebSocketCtor?: typeof WebSocket;
    twsePollIntervalMs?: number;
    binanceFirstTickTimeoutMs?: number;
    reconnectDelaysMs?: number[];
    maxReconnectAttempts?: number;
}

export interface LiveStreamHandle {
    close: () => void;
}

export const YAHOO_WS_URL = 'wss://streamer.finance.yahoo.com/';
export const BINANCE_WS_BASE = 'wss://stream.binance.com:9443/ws';
export const TWSE_MIS_POLL_INTERVAL_MS = 6_000;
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

function decodeYahooMarketHours(value: number): 'pre' | 'regular' | 'post' | undefined {
    if (value === 0) return 'pre';
    if (value === 1) return 'regular';
    if (value === 2 || value === 3) return 'post';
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
    let session: 'pre' | 'regular' | 'post' | undefined;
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

export function toTwseMisExCh(symbols: string[]): string {
    const out: string[] = [];
    const seen = new Set<string>();

    for (const rawSym of symbols) {
        const upper = rawSym.trim().toUpperCase();
        if (!upper || upper.startsWith('^')) continue;
        const match = /^([A-Z0-9]+)\.(TW|TWO)$/.exec(upper);
        if (!match) continue;
        const [, code, suffix] = match;
        const prefix = suffix === 'TWO' ? 'otc' : 'tse';
        const channel = `${prefix}_${code}.tw`;
        if (!seen.has(channel)) {
            seen.add(channel);
            out.push(channel);
        }
    }

    return out.join('|');
}

export function parseTwseMisResponse(data: unknown): LiveTick[] {
    if (!data || typeof data !== 'object') return [];
    const msgArray = (data as { msgArray?: unknown }).msgArray;
    if (!Array.isArray(msgArray)) return [];

    const ticks: LiveTick[] = [];
    for (const entry of msgArray) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Record<string, unknown>;

        const rawZ = typeof item.z === 'string' ? item.z.trim() : item.z;
        if (rawZ === undefined || rawZ === null || rawZ === '' || rawZ === '-') continue;
        const price = Number(rawZ);
        if (!Number.isFinite(price) || price <= 0) continue;

        let code = typeof item.c === 'string' ? item.c.trim().toUpperCase() : '';
        let ex = typeof item.ex === 'string' ? item.ex.trim().toLowerCase() : '';
        if ((!code || !ex) && typeof item.ch === 'string') {
            const chMatch = /^(tse|otc)_([A-Z0-9]+)\.tw$/i.exec(item.ch.trim());
            if (chMatch) {
                if (!ex) ex = chMatch[1].toLowerCase();
                if (!code) code = chMatch[2].toUpperCase();
            }
        }
        if (!code) continue;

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
    const exCh = toTwseMisExCh(symbols);
    if (!exCh) return [];

    const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(exCh)}&json=1&delay=0`;
    const response = await fetchViaProxy(url, 5000);
    if (!response) return [];

    try {
        const json: unknown = await response.json();
        return parseTwseMisResponse(json);
    } catch {
        return [];
    }
}

export function resolveLiveStreamSource(symbol: string): LiveStreamSource {
    const trimmed = symbol.trim();
    if (!trimmed) return 'polling';
    if (toBinanceStreamPair(trimmed)) return 'binance-ws';
    if (/\.(TW|TWO)$/i.test(trimmed)) return 'twse-mis';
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
    const binanceFirstTickTimeoutMs = options?.binanceFirstTickTimeoutMs ?? 6_000;
    const reconnectDelaysMs = options?.reconnectDelaysMs ?? RECONNECT_DELAYS_MS;
    const maxReconnectAttempts = options?.maxReconnectAttempts ?? 4;

    let closed = false;
    let connGen = 0;
    let reconnectAttempts = 0;
    let misFailures = 0;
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
                const ticks = await fetchTwseMisQuotes([trimmedSymbol]);
                if (closed || isDocumentHidden() || connGen !== myGen) return;
                matched = ticks.find((t) => t.symbol.toUpperCase() === trimmedSymbol.toUpperCase()) ?? ticks[0];
            } catch {
                matched = undefined;
            }

            if (closed || isDocumentHidden() || connGen !== myGen) return;

            if (matched) {
                misFailures = 0;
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
