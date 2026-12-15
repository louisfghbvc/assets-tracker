import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as proxy from '../proxy';
import {
    BINANCE_COMBINED_WS_BASE,
    BINANCE_WS_BASE,
    YAHOO_WS_URL,
    decodeYahooPricingData,
    fetchTaiwanLiveQuotes,
    fetchTwseMisQuotes,
    parseBinanceCombinedMessage,
    parseBinanceMiniTicker,
    parseTwseMisResponse,
    parseYahooTwQuotesResponse,
    resolveLiveStreamSource,
    subscribeLiveQuotes,
    subscribeMultiLiveQuotes,
    toBinanceStreamPair,
    toTwseMisExCh,
    TWSE_MIS_POLL_INTERVAL_MS,
    type LiveStreamSource,
    type LiveStreamState,
    type LiveTick,
} from '../liveStream';

// Captured live frames from wss://streamer.finance.yahoo.com/
const REAL_NVDA_FRAME_B64 =
    'CgROVkRBFZOZAEMYsJLI0M5oKgNOTVMwCDgBRQPJVj9Ipp+5IGWA8og/sAGQJdgBBPUCgPKIP/0CA8lWPw==';
const REAL_BTC_FRAME_B64 =
    'CgdCVEMtVVNEFUifNkcYsJLI0M5oIgNVU0QqA0NDQzApOAFFslQfwEiA4LuKhAFVuTA7R10SkDZHZYAzlcR9dt45R7ABgOC7ioQB2AEE4AGA4LuKhAHoAYDgu4qEAfIBA0JUQ4ECAAAAQBcwc0GJAgAAMMACYGtC9QKAM5XE/QKyVB/A';

function encodeVarint(value: number | bigint): number[] {
    let v = BigInt.asUintN(64, BigInt(value));
    const out: number[] = [];
    while (v >= 0x80n) {
        out.push(Number((v & 0x7fn) | 0x80n));
        v >>= 7n;
    }
    out.push(Number(v));
    return out;
}

function encodeZigZag(n: number): bigint {
    const b = BigInt(n);
    return (b << 1n) ^ (b < 0n ? -1n : 0n);
}

function encodeFloat32Field(fieldNum: number, val: number): number[] {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, val, true);
    return [...encodeVarint((fieldNum << 3) | 5), ...new Uint8Array(buf)];
}

function encodeStringField(fieldNum: number, text: string): number[] {
    const encoded = new TextEncoder().encode(text);
    return [...encodeVarint((fieldNum << 3) | 2), ...encodeVarint(encoded.length), ...encoded];
}

function bytesToBase64(bytes: number[]): string {
    return btoa(String.fromCharCode(...bytes));
}

function encodeSyntheticYahooFrame(opts: {
    id: string;
    price: number;
    timeMs?: number;
    marketHours?: number;
    change?: number;
    changePercent?: number;
    dayVolume?: number;
}): string {
    const bytes: number[] = [
        ...encodeStringField(1, opts.id),
        ...encodeFloat32Field(2, opts.price),
    ];
    if (opts.timeMs !== undefined) {
        bytes.push(...encodeVarint((3 << 3) | 0), ...encodeVarint(encodeZigZag(opts.timeMs)));
    }
    if (opts.marketHours !== undefined) {
        bytes.push(...encodeVarint((7 << 3) | 0), ...encodeVarint(opts.marketHours));
    }
    if (opts.changePercent !== undefined) {
        bytes.push(...encodeFloat32Field(8, opts.changePercent));
    }
    if (opts.dayVolume !== undefined) {
        bytes.push(...encodeVarint((9 << 3) | 0), ...encodeVarint(encodeZigZag(opts.dayVolume)));
    }
    if (opts.change !== undefined) {
        bytes.push(...encodeFloat32Field(12, opts.change));
    }
    return bytesToBase64(bytes);
}

class MockWebSocket {
    static instances: MockWebSocket[] = [];

    url: string;
    sent: string[] = [];
    closed = false;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;

    constructor(url: string) {
        this.url = url;
        MockWebSocket.instances.push(this);
    }

    send(data: string) {
        this.sent.push(data);
    }

    close() {
        this.closed = true;
    }

    emitOpen() {
        this.onopen?.({} as Event);
    }

    emitMessage(data: unknown) {
        this.onmessage?.({ data } as MessageEvent);
    }

    emitError() {
        this.onerror?.({} as Event);
    }

    emitClose() {
        this.closed = true;
        this.onclose?.({} as CloseEvent);
    }
}

describe('liveStream service', () => {
    beforeEach(() => {
        MockWebSocket.instances = [];
        vi.restoreAllMocks();
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => 'visible',
        });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    describe('decodeYahooPricingData', () => {
        it('decodes captured live NVDA protobuf tick accurately', () => {
            const tick = decodeYahooPricingData(REAL_NVDA_FRAME_B64);
            expect(tick).not.toBeNull();
            expect(tick?.symbol).toBe('NVDA');
            expect(tick?.price).toBeCloseTo(128.5999, 3);
            expect(tick?.change).toBeCloseTo(1.0699, 3);
            expect(tick?.changePercent).toBeCloseTo(0.839, 3);
            expect(tick?.timestampMs).toBe(1797259855000);
            expect(tick?.dayVolume).toBe(34023379);
            expect(tick?.session).toBe('regular');
            expect(tick?.source).toBe('yahoo-ws');
        });

        it('decodes captured live BTC-USD protobuf tick and skips fixed64 fields', () => {
            const tick = decodeYahooPricingData(REAL_BTC_FRAME_B64);
            expect(tick).not.toBeNull();
            expect(tick?.symbol).toBe('BTC-USD');
            expect(tick?.price).toBeCloseTo(46751.281, 2);
            expect(tick?.change).toBeCloseTo(-1193.609, 2);
            expect(tick?.changePercent).toBeCloseTo(-2.49, 2);
            expect(tick?.session).toBe('regular');
            expect(tick?.source).toBe('yahoo-ws');
        });

        it('decodes pre-market and post-market sessions and seconds timestamps', () => {
            const preFrame = encodeSyntheticYahooFrame({
                id: 'TSLA',
                price: 355.39,
                timeMs: 1797250000,
                marketHours: 0,
                change: 6.22,
                changePercent: 1.78,
            });
            const preTick = decodeYahooPricingData(preFrame);
            expect(preTick?.symbol).toBe('TSLA');
            expect(preTick?.session).toBe('pre');
            expect(preTick?.timestampMs).toBe(1797250000 * 1000);
            expect(preTick?.price).toBeCloseTo(355.39, 2);

            const postFrame2 = encodeSyntheticYahooFrame({
                id: 'NVDA',
                price: 129.1,
                marketHours: 2,
            });
            expect(decodeYahooPricingData(postFrame2)?.session).toBe('post');

            const postFrame3 = encodeSyntheticYahooFrame({
                id: 'NVDA',
                price: 129.2,
                marketHours: 3,
            });
            expect(decodeYahooPricingData(postFrame3)?.session).toBe('post');

            const overnightFrame = encodeSyntheticYahooFrame({
                id: 'AAPL',
                price: 332.63,
                marketHours: 4,
                change: -0.04,
                changePercent: -0.012,
            });
            const overnightTick = decodeYahooPricingData(overnightFrame);
            expect(overnightTick?.symbol).toBe('AAPL');
            expect(overnightTick?.session).toBe('overnight');
            expect(overnightTick?.price).toBeCloseTo(332.63, 2);
            expect(overnightTick?.change).toBeCloseTo(-0.04, 3);
        });

        it('returns null on empty, malformed, truncated, or invalid wire-type frames', () => {
            expect(decodeYahooPricingData('')).toBeNull();
            expect(decodeYahooPricingData('not-valid!@#')).toBeNull();
            // Unsupported wire type 3 on field 1
            expect(decodeYahooPricingData(bytesToBase64([(1 << 3) | 3]))).toBeNull();
            // Truncated fixed32
            expect(decodeYahooPricingData(bytesToBase64([(2 << 3) | 5, 0x01, 0x02]))).toBeNull();
            // Length-delimited overflow
            expect(decodeYahooPricingData(bytesToBase64([(1 << 3) | 2, 0x10, 0x41]))).toBeNull();
            // Missing id / zero price
            expect(decodeYahooPricingData(encodeSyntheticYahooFrame({ id: '', price: 10 }))).toBeNull();
            expect(decodeYahooPricingData(encodeSyntheticYahooFrame({ id: 'NVDA', price: 0 }))).toBeNull();
        });
    });

    describe('Binance & TWSE helpers', () => {
        it('maps crypto symbols to Binance pairs and excludes stablecoins', () => {
            expect(toBinanceStreamPair('BTC-USD')).toBe('btcusdt');
            expect(toBinanceStreamPair('eth-usdt')).toBe('ethusdt');
            expect(toBinanceStreamPair('ADA-USD')).toBe('adausdt');
            expect(toBinanceStreamPair('USDT-USD')).toBeNull();
            expect(toBinanceStreamPair('USDC-USD')).toBeNull();
            expect(toBinanceStreamPair('NVDA')).toBeNull();
            expect(toBinanceStreamPair('2330.TW')).toBeNull();
        });

        it('parses Binance 24hrMiniTicker payload and rejects malformed data', () => {
            const tick = parseBinanceMiniTicker(
                JSON.stringify({ e: '24hrMiniTicker', E: 1797258783017, s: 'BTCUSDT', c: '46938.44', o: '47833.26', v: '1234.5' }),
                'BTC-USD',
            );
            expect(tick).not.toBeNull();
            expect(tick?.symbol).toBe('BTC-USD');
            expect(tick?.price).toBeCloseTo(46938.44, 2);
            expect(tick?.change).toBeCloseTo(-894.82, 2);
            expect(tick?.changePercent).toBeCloseTo((-894.82 / 47833.26) * 100, 4);
            expect(tick?.timestampMs).toBe(1797258783017);
            expect(tick?.source).toBe('binance-ws');

            expect(parseBinanceMiniTicker('{bad', 'BTC-USD')).toBeNull();
            expect(parseBinanceMiniTicker(JSON.stringify({ c: '0' }), 'BTC-USD')).toBeNull();
        });

        it('formats TWSE/TPEx ex_ch query string and parses MIS response skipping z="-"', () => {
            expect(toTwseMisExCh(['2330.TW', '6488.TWO', '2330.TW', '^TWII', 'NVDA'])).toBe(
                'tse_2330.tw|otc_6488.tw',
            );

            const ticks = parseTwseMisResponse({
                msgArray: [
                    { c: '2330', ex: 'tse', z: '2050.00', y: '2010.00', v: '32852', tlong: '1797226200000' },
                    { c: '6488', ex: 'otc', z: '412.50', y: '410.00', v: '1500', tlong: '1797226200000' },
                    { c: '2454', ex: 'tse', z: '-', y: '1400.00', v: '100' },
                ],
                rtcode: '0000',
            });

            expect(ticks).toHaveLength(2);
            expect(ticks[0]).toMatchObject({
                symbol: '2330.TW',
                price: 2050,
                change: 40,
                dayVolume: 32852000,
                source: 'twse-mis',
            });
            expect(ticks[1]).toMatchObject({
                symbol: '6488.TWO',
                price: 412.5,
                change: 2.5,
                source: 'twse-mis',
            });
        });

        it('falls back to best bid b or ask a when z="-", deduplicates codes, and supports dual tse|otc fetching', async () => {
            const ticks = parseTwseMisResponse({
                msgArray: [
                    { c: '2330', ex: 'tse', z: '-', b: '1995.0000_1990.0000_', a: '2000.0000_', y: '2050.0000' },
                    { c: '2330', ex: 'otc', z: '-', b: '-', a: '-', y: '2050.0000' },
                    { c: '0050', ex: 'tse', z: '-', b: '-_-_', a: '85.2000_85.2500_', y: '87.0000' },
                    { c: '2454', ex: 'tse', z: '-', b: '-', a: '-', y: '1400.00' },
                ],
            });

            expect(ticks).toHaveLength(2);
            expect(ticks[0]).toMatchObject({ symbol: '2330.TW', price: 1995, change: -55 });
            expect(ticks[1]).toMatchObject({ symbol: '0050.TW', price: 85.2 });
            expect(ticks[1].change).toBeCloseTo(-1.8, 5);

            expect(toTwseMisExCh(['6488.TW'], true)).toBe('tse_6488.tw|otc_6488.tw');

            const proxySpy = vi.spyOn(proxy, 'fetchViaProxy').mockResolvedValue(
                new Response(
                    JSON.stringify({
                        msgArray: [
                            { c: '6488', ex: 'otc', z: '-', b: '464.0000_', y: '491.0000', tlong: '1797300840000' },
                        ],
                    }),
                ),
            );

            const fetched = await fetchTwseMisQuotes(['6488.TW']);
            expect(proxySpy).toHaveBeenCalledTimes(1);
            const calledUrl = proxySpy.mock.calls[0][0];
            expect(decodeURIComponent(calledUrl)).toContain('tse_6488.tw|otc_6488.tw');
            expect(calledUrl).toMatch(/&_=\d+/);
            expect(fetched).toHaveLength(1);
            expect(fetched[0]).toMatchObject({ symbol: '6488.TW', price: 464, source: 'twse-mis' });
        });

        it('parses Yahoo TW 0-delay stockList quotes, remaps OTC symbols, and falls back to TWSE MIS on failure', async () => {
            expect(TWSE_MIS_POLL_INTERVAL_MS).toBe(3_000);

            const parsed = parseYahooTwQuotesResponse([
                {
                    symbol: '2330.TW',
                    price: { raw: '2005' },
                    change: { raw: '-45' },
                    changePercent: '-2.20%',
                    regularMarketPreviousClose: { raw: '2050' },
                    volume: '17038000',
                    regularMarketTime: '2026-12-15T03:01:39Z',
                },
                {
                    symbol: '6488.TWO',
                    price: { raw: '474' },
                    regularMarketPreviousClose: { raw: '491' },
                    volume: '3642000',
                },
                {
                    symbol: '^TWII',
                    price: { raw: '36230.15' },
                    change: { raw: '-798.02' },
                    changePercent: '-2.16%',
                    volume: '5781702000',
                },
                { symbol: 'INVALID.TW', price: { raw: '0' } },
            ]);

            expect(parsed).toHaveLength(3);
            expect(parsed[0]).toMatchObject({
                symbol: '2330.TW',
                price: 2005,
                change: -45,
                changePercent: -2.2,
                dayVolume: 17038000,
                source: 'twse-mis',
            });
            expect(parsed[1].change).toBe(-17);
            expect(parsed[1].changePercent).toBeCloseTo((-17 / 491) * 100, 4);
            expect(parsed[2]).toMatchObject({ symbol: '^TWII', price: 36230.15, source: 'twse-mis' });

            // Primary Yahoo TW resolves in 1 proxy call & remaps 6488.TWO back to requested 6488.TW
            const proxySpy = vi.spyOn(proxy, 'fetchViaProxy').mockImplementation(async (url) => {
                if (url.includes('tw.stock.yahoo.com')) {
                    return new Response(
                        JSON.stringify([
                            { symbol: '2330.TW', price: { raw: '2005' }, change: { raw: '-45' }, changePercent: '-2.20%' },
                            { symbol: '6488.TWO', price: { raw: '474' }, change: { raw: '-17' }, changePercent: '-3.46%' },
                        ]),
                    );
                }
                return null;
            });

            const livePrimary = await fetchTaiwanLiveQuotes(['2330.TW', '6488.TW']);
            expect(proxySpy).toHaveBeenCalledTimes(1);
            expect(livePrimary.map((t) => [t.symbol, t.price])).toEqual([
                ['2330.TW', 2005],
                ['6488.TW', 474],
            ]);

            // When Yahoo TW fails, falls back transparently to TWSE MIS
            proxySpy.mockReset().mockImplementation(async (url) => {
                if (url.includes('mis.twse.com.tw')) {
                    return new Response(
                        JSON.stringify({
                            msgArray: [{ c: '2330', ex: 'tse', z: '2010', y: '2050', v: '18000' }],
                        }),
                    );
                }
                return null;
            });

            const fallbackTicks = await fetchTaiwanLiveQuotes(['2330.TW']);
            expect(proxySpy).toHaveBeenCalledTimes(2);
            expect(fallbackTicks).toHaveLength(1);
            expect(fallbackTicks[0]).toMatchObject({ symbol: '2330.TW', price: 2010, source: 'twse-mis' });
        });

        it('resolves optimal stream source per market', () => {
            expect(resolveLiveStreamSource('BTC-USD')).toBe('binance-ws');
            expect(resolveLiveStreamSource('2330.TW')).toBe('twse-mis');
            expect(resolveLiveStreamSource('6488.TWO')).toBe('twse-mis');
            expect(resolveLiveStreamSource('^TWII')).toBe('twse-mis');
            expect(resolveLiveStreamSource('^TWOII')).toBe('twse-mis');
            expect(resolveLiveStreamSource('NVDA')).toBe('yahoo-ws');
            expect(resolveLiveStreamSource('')).toBe('polling');
        });
    });

    describe('subscribeLiveQuotes controller', () => {
        it('connects Yahoo WS, delivers matching ticks, backs off on disconnect, and cleans up on close', () => {
            vi.useFakeTimers();
            const states: Array<[LiveStreamState, LiveStreamSource]> = [];
            const ticks: LiveTick[] = [];

            const handle = subscribeLiveQuotes(
                'NVDA',
                {
                    onStateChange: (s, src) => states.push([s, src]),
                    onTick: (tick) => ticks.push(tick),
                },
                {
                    WebSocketCtor: MockWebSocket as unknown as typeof WebSocket,
                    reconnectDelaysMs: [100, 200],
                    maxReconnectAttempts: 2,
                },
            );

            expect(MockWebSocket.instances).toHaveLength(1);
            const ws1 = MockWebSocket.instances[0];
            expect(ws1.url).toBe(YAHOO_WS_URL);
            expect(states[0]).toEqual(['connecting', 'yahoo-ws']);

            ws1.emitOpen();
            expect(ws1.sent).toEqual([JSON.stringify({ subscribe: ['NVDA'] })]);
            expect(states[1]).toEqual(['live', 'yahoo-ws']);

            // Matching tick delivers; mismatched symbol is ignored
            ws1.emitMessage(REAL_NVDA_FRAME_B64);
            ws1.emitMessage(encodeSyntheticYahooFrame({ id: 'TSLA', price: 350 }));
            expect(ticks).toHaveLength(1);
            expect(ticks[0].symbol).toBe('NVDA');

            // Unexpected close drops to fallback then reconnects after backoff
            ws1.emitClose();
            expect(states[2]).toEqual(['fallback', 'polling']);

            vi.advanceTimersByTime(100);
            expect(MockWebSocket.instances).toHaveLength(2);
            const ws2 = MockWebSocket.instances[1];
            ws2.emitClose();
            vi.advanceTimersByTime(200);
            expect(MockWebSocket.instances).toHaveLength(3);

            // Max attempts exhausted -> stays in fallback
            MockWebSocket.instances[2].emitClose();
            vi.advanceTimersByTime(1000);
            expect(MockWebSocket.instances).toHaveLength(3);

            handle.close();
            expect(MockWebSocket.instances[2].closed).toBe(true);
        });

        it('connects Binance WS for crypto and fails over to Yahoo WS when Binance times out before first tick', () => {
            vi.useFakeTimers();
            const states: Array<[LiveStreamState, LiveStreamSource]> = [];
            const ticks: LiveTick[] = [];

            const handle = subscribeLiveQuotes(
                'BTC-USD',
                {
                    onStateChange: (s, src) => states.push([s, src]),
                    onTick: (tick) => ticks.push(tick),
                },
                {
                    WebSocketCtor: MockWebSocket as unknown as typeof WebSocket,
                    binanceFirstTickTimeoutMs: 500,
                },
            );

            expect(MockWebSocket.instances).toHaveLength(1);
            const binanceWs = MockWebSocket.instances[0];
            expect(binanceWs.url).toBe(`${BINANCE_WS_BASE}/btcusdt@miniTicker`);

            // Advance past first-tick timeout -> failover immediately to Yahoo WS
            vi.advanceTimersByTime(500);
            expect(binanceWs.closed).toBe(true);
            expect(MockWebSocket.instances).toHaveLength(2);
            expect(MockWebSocket.instances[1].url).toBe(YAHOO_WS_URL);

            MockWebSocket.instances[1].emitOpen();
            MockWebSocket.instances[1].emitMessage(REAL_BTC_FRAME_B64);
            expect(ticks).toHaveLength(1);
            expect(ticks[0].symbol).toBe('BTC-USD');
            expect(ticks[0].source).toBe('yahoo-ws');
            expect(states[states.length - 1]).toEqual(['live', 'yahoo-ws']);

            handle.close();
        });

        it('delivers direct Binance ticks cleanly without falling back', () => {
            const states: Array<[LiveStreamState, LiveStreamSource]> = [];
            const ticks: LiveTick[] = [];

            const handle = subscribeLiveQuotes(
                'BTC-USD',
                {
                    onStateChange: (s, src) => states.push([s, src]),
                    onTick: (tick) => ticks.push(tick),
                },
                { WebSocketCtor: MockWebSocket as unknown as typeof WebSocket },
            );

            const ws = MockWebSocket.instances[0];
            ws.emitOpen();
            ws.emitMessage(JSON.stringify({ s: 'BTCUSDT', c: '47000.5', o: '46000', E: 1797258800000 }));
            expect(states).toEqual([
                ['connecting', 'binance-ws'],
                ['live', 'binance-ws'],
            ]);
            expect(ticks).toHaveLength(1);
            expect(ticks[0].price).toBeCloseTo(47000.5, 2);
            handle.close();
        });

        it('polls TW live feed for TW symbols and falls back after consecutive empty responses', async () => {
            vi.useFakeTimers();
            const proxySpy = vi
                .spyOn(proxy, 'fetchViaProxy')
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify([
                            { symbol: '2330.TW', price: { raw: '2055' }, change: { raw: '45' }, changePercent: '+2.24%' },
                        ]),
                    ),
                )
                .mockResolvedValue(null);

            const states: Array<[LiveStreamState, LiveStreamSource]> = [];
            const ticks: LiveTick[] = [];

            const handle = subscribeLiveQuotes(
                '2330.TW',
                {
                    onStateChange: (s, src) => states.push([s, src]),
                    onTick: (tick) => ticks.push(tick),
                },
                { twsePollIntervalMs: 1000 },
            );

            await vi.waitFor(() => expect(ticks).toHaveLength(1));
            expect(ticks[0].price).toBe(2055);
            expect(states).toContainEqual(['live', 'twse-mis']);

            // Next 2 consecutive failures -> fallback
            await vi.advanceTimersByTimeAsync(1000);
            await vi.advanceTimersByTimeAsync(1000);
            await vi.waitFor(() => expect(states[states.length - 1]).toEqual(['fallback', 'polling']));

            // Fast timer stopped
            const callCount = proxySpy.mock.calls.length;
            await vi.advanceTimersByTimeAsync(5000);
            expect(proxySpy).toHaveBeenCalledTimes(callCount);
            expect(fetchTwseMisQuotes).toBeTypeOf('function');

            handle.close();
        });

        it('auto-recovers TW live feed back to live after transient fallback once recovery interval elapses', async () => {
            vi.useFakeTimers();
            const recoveredResponse = new Response(
                JSON.stringify({
                    msgArray: [{ c: '2330', ex: 'tse', z: '-', b: '2005.00_', y: '2050.00', v: '1500' }],
                }),
            );
            let failPolls = true;
            const proxySpy = vi.spyOn(proxy, 'fetchViaProxy').mockImplementation(async (url) => {
                if (failPolls) return null;
                if (url.includes('mis.twse.com.tw')) return recoveredResponse.clone();
                return null;
            });

            const states: Array<[LiveStreamState, LiveStreamSource]> = [];
            const ticks: LiveTick[] = [];

            const handle = subscribeLiveQuotes(
                '2330.TW',
                {
                    onStateChange: (s, src) => states.push([s, src]),
                    onTick: (tick) => ticks.push(tick),
                },
                { twsePollIntervalMs: 1000, twseRecoveryIntervalMs: 10_000, maxReconnectAttempts: 2 },
            );

            await vi.advanceTimersByTimeAsync(1000);
            await vi.waitFor(() => expect(states[states.length - 1]).toEqual(['fallback', 'polling']));
            const callsAtFallback = proxySpy.mock.calls.length;

            // Does not poll during fast interval right after fallback
            await vi.advanceTimersByTimeAsync(5000);
            expect(proxySpy).toHaveBeenCalledTimes(callsAtFallback);

            // Recovery probe runs at twseRecoveryIntervalMs and restores live state (even via MIS fallback)
            failPolls = false;
            await vi.advanceTimersByTimeAsync(5000);
            await vi.waitFor(() => expect(ticks).toHaveLength(1));
            expect(ticks[0]).toMatchObject({ symbol: '2330.TW', price: 2005, source: 'twse-mis' });
            expect(states[states.length - 1]).toEqual(['live', 'twse-mis']);

            handle.close();
        });

        it('pauses WebSocket when tab becomes hidden and reconnects when visible again', () => {
            let visibility: DocumentVisibilityState = 'visible';
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => visibility,
            });

            const states: Array<[LiveStreamState, LiveStreamSource]> = [];
            const handle = subscribeLiveQuotes(
                'NVDA',
                {
                    onStateChange: (s, src) => states.push([s, src]),
                    onTick: vi.fn(),
                },
                { WebSocketCtor: MockWebSocket as unknown as typeof WebSocket },
            );

            MockWebSocket.instances[0].emitOpen();
            expect(states).toEqual([
                ['connecting', 'yahoo-ws'],
                ['live', 'yahoo-ws'],
            ]);

            // Tab hidden -> closes socket quietly without triggering fallback error
            visibility = 'hidden';
            document.dispatchEvent(new Event('visibilitychange'));
            expect(MockWebSocket.instances[0].closed).toBe(true);
            expect(states).toHaveLength(2);

            // Tab visible -> creates fresh connection
            visibility = 'visible';
            document.dispatchEvent(new Event('visibilitychange'));
            expect(MockWebSocket.instances).toHaveLength(2);

            handle.close();
        });
    });

    describe('subscribeMultiLiveQuotes controller', () => {
        it('parses Binance combined stream envelopes and ignores unmapped pairs', () => {
            const pairMap = new Map([
                ['btcusdt', 'BTC-USD'],
                ['ethusdt', 'ETH-USD'],
            ]);

            const tick = parseBinanceCombinedMessage(
                JSON.stringify({
                    stream: 'btcusdt@miniTicker',
                    data: { e: '24hrMiniTicker', E: 1797258800000, s: 'BTCUSDT', c: '47500', o: '46000', v: '900' },
                }),
                pairMap,
            );
            expect(tick).toMatchObject({
                symbol: 'BTC-USD',
                price: 47500,
                change: 1500,
                source: 'binance-ws',
            });

            expect(
                parseBinanceCombinedMessage(
                    JSON.stringify({ stream: 'solusdt@miniTicker', data: { c: '180' } }),
                    pairMap,
                ),
            ).toBeNull();
        });

        it('partitions multi-market watchlist across Yahoo WS, Binance combined WS, and batched TW live feed', async () => {
            vi.useFakeTimers();
            const proxySpy = vi.spyOn(proxy, 'fetchViaProxy').mockResolvedValue(
                new Response(
                    JSON.stringify([
                        { symbol: '2330.TW', price: { raw: '2055' }, change: { raw: '45' }, changePercent: '+2.24%', volume: '5000000' },
                    ]),
                ),
            );

            const states: Array<[LiveStreamState, LiveStreamSource]> = [];
            const ticks: LiveTick[] = [];

            const handle = subscribeMultiLiveQuotes(
                ['NVDA', 'TSLA', 'BTC-USD', 'ETH-USD', '2330.TW', 'NVDA'],
                {
                    onStateChange: (s, src) => states.push([s, src]),
                    onTick: (tick) => ticks.push(tick),
                },
                {
                    WebSocketCtor: MockWebSocket as unknown as typeof WebSocket,
                    twsePollIntervalMs: 5000,
                    ignoreMarketHours: true,
                },
            );

            try {
                await vi.waitFor(() => expect(proxySpy).toHaveBeenCalledTimes(1));
                expect(MockWebSocket.instances).toHaveLength(2);

                const yahooWs = MockWebSocket.instances.find((w) => w.url === YAHOO_WS_URL)!;
                const binanceWs = MockWebSocket.instances.find((w) => w.url.startsWith(BINANCE_COMBINED_WS_BASE))!;
                expect(yahooWs).toBeDefined();
                expect(binanceWs.url).toBe(`${BINANCE_COMBINED_WS_BASE}btcusdt@miniTicker/ethusdt@miniTicker`);

                yahooWs.emitOpen();
                expect(JSON.parse(yahooWs.sent[0])).toEqual({ subscribe: ['NVDA', 'TSLA'] });

                yahooWs.emitMessage(REAL_NVDA_FRAME_B64);
                binanceWs.emitOpen();
                binanceWs.emitMessage(
                    JSON.stringify({
                        stream: 'ethusdt@miniTicker',
                        data: { E: 1797258800000, s: 'ETHUSDT', c: '3200.5', o: '3100' },
                    }),
                );

                await vi.waitFor(() => expect(ticks).toHaveLength(3));
                expect(new Set(ticks.map((t) => t.symbol))).toEqual(new Set(['2330.TW', 'NVDA', 'ETH-USD']));
                expect(states[states.length - 1][0]).toBe('live');

                handle.close();
                expect(yahooWs.closed).toBe(true);
                expect(binanceWs.closed).toBe(true);
            } finally {
                handle.close();
            }
        });

        it('fails crypto over to Yahoo WS when Binance combined stream times out before first tick', () => {
            vi.useFakeTimers();
            const ticks: LiveTick[] = [];
            const handle = subscribeMultiLiveQuotes(
                ['NVDA', 'BTC-USD'],
                {
                    onStateChange: vi.fn(),
                    onTick: (tick) => ticks.push(tick),
                },
                {
                    WebSocketCtor: MockWebSocket as unknown as typeof WebSocket,
                    binanceFirstTickTimeoutMs: 400,
                },
            );

            const yahooWs = MockWebSocket.instances.find((w) => w.url === YAHOO_WS_URL)!;
            const binanceWs = MockWebSocket.instances.find((w) => w.url.startsWith(BINANCE_COMBINED_WS_BASE))!;
            yahooWs.emitOpen();
            expect(JSON.parse(yahooWs.sent[0])).toEqual({ subscribe: ['NVDA'] });

            // Timeout on Binance fails crypto over to active Yahoo WS subscription
            vi.advanceTimersByTime(400);
            expect(binanceWs.closed).toBe(true);
            expect(JSON.parse(yahooWs.sent[yahooWs.sent.length - 1]).subscribe).toContain('BTC-USD');

            yahooWs.emitMessage(REAL_BTC_FRAME_B64);
            expect(ticks).toHaveLength(1);
            expect(ticks[0].symbol).toBe('BTC-USD');
            expect(ticks[0].source).toBe('yahoo-ws');

            handle.close();
        });

        it('pauses all multi-stream sockets on tab hidden and cleans up on close', () => {
            let visibility: DocumentVisibilityState = 'visible';
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => visibility,
            });

            const handle = subscribeMultiLiveQuotes(
                ['NVDA', 'BTC-USD'],
                { onStateChange: vi.fn(), onTick: vi.fn() },
                { WebSocketCtor: MockWebSocket as unknown as typeof WebSocket },
            );

            try {
                expect(MockWebSocket.instances).toHaveLength(2);
                visibility = 'hidden';
                document.dispatchEvent(new Event('visibilitychange'));
                expect(MockWebSocket.instances.every((w) => w.closed)).toBe(true);

                visibility = 'visible';
                document.dispatchEvent(new Event('visibilitychange'));
                expect(MockWebSocket.instances).toHaveLength(4);
            } finally {
                handle.close();
            }
            expect(MockWebSocket.instances[2].closed).toBe(true);
            expect(MockWebSocket.instances[3].closed).toBe(true);
        });
    });
});
