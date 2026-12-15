import { describe, expect, it } from 'vitest';
import {
    AUTO_REFRESH_INTERVAL_MS,
    getIntradayBucketSeconds,
    getMarketSessionState,
    isMarketActiveForPolling,
    isUsOvernightSession,
} from '../marketHours';

describe('marketHours', () => {
    it('uses 30s default auto-refresh interval and maps intraday buckets', () => {
        expect(AUTO_REFRESH_INTERVAL_MS).toBe(30_000);
        expect(getIntradayBucketSeconds('5m')).toBe(300);
        expect(getIntradayBucketSeconds('15m')).toBe(900);
        expect(getIntradayBucketSeconds('30m')).toBe(1800);
        expect(getIntradayBucketSeconds('60m')).toBe(3600);
        expect(getIntradayBucketSeconds('1d')).toBeNull();
        expect(getIntradayBucketSeconds('1wk')).toBeNull();
        expect(getIntradayBucketSeconds('1mo')).toBeNull();
    });

    it('treats Crypto as always active 24/7 even on weekends', () => {
        const satMidnight = new Date('2026-12-12T00:00:00+08:00');
        expect(getMarketSessionState('Crypto', 'BTC-USD', satMidnight)).toBe('always');
        expect(getMarketSessionState('US', 'ETH-USD', satMidnight)).toBe('always');
        expect(isMarketActiveForPolling('Crypto', 'BTC', satMidnight)).toBe(true);
    });

    it('detects TWSE open/closed hours cleanly in Asia/Taipei', () => {
        expect(getMarketSessionState('TW', '2330.TW', new Date('2026-12-14T09:00:00+08:00'))).toBe('open');
        expect(getMarketSessionState('TW', '2330.TW', new Date('2026-12-14T13:35:00+08:00'))).toBe('open');
        expect(getMarketSessionState('Index', '^TWII', new Date('2026-12-14T11:15:00+08:00'))).toBe('open');
        expect(getMarketSessionState('TW', '2330.TW', new Date('2026-12-14T13:36:00+08:00'))).toBe('closed');
        expect(getMarketSessionState('TW', '2330.TW', new Date('2026-12-14T08:45:00+08:00'))).toBe('closed');
        expect(getMarketSessionState('TW', '2330.TW', new Date('2026-12-12T10:30:00+08:00'))).toBe('closed');
        expect(isMarketActiveForPolling('TW', '2330.TW', new Date('2026-12-14T14:00:00+08:00'))).toBe(false);
    });

    it('detects US regular, extended (pre/post/overnight 24/5), and weekend closed sessions across EDT/EST', () => {
        // Summer (EDT, UTC-4)
        expect(getMarketSessionState('US', 'NVDA', new Date('2026-07-13T09:30:00-04:00'))).toBe('open');
        expect(getMarketSessionState('US', 'NVDA', new Date('2026-12-14T10:00:00-05:00'))).toBe('open');
        expect(getMarketSessionState('US', 'NVDA', new Date('2026-07-13T04:05:00-04:00'))).toBe('extended');
        expect(getMarketSessionState('US', 'NVDA', new Date('2026-07-13T19:50:00-04:00'))).toBe('extended');
        expect(getMarketSessionState('US', 'NVDA', new Date('2026-07-13T21:00:00-04:00'))).toBe('extended');
        expect(isUsOvernightSession(new Date('2026-07-13T21:00:00-04:00'))).toBe(true);

        // Winter (EST, UTC-5)
        expect(getMarketSessionState('US', 'AAPL', new Date('2026-12-14T15:55:00-05:00'))).toBe('open');
        expect(getMarketSessionState('US', 'AAPL', new Date('2026-12-14T03:50:00-05:00'))).toBe('extended');
        expect(isUsOvernightSession(new Date('2026-12-14T03:50:00-05:00'))).toBe(true);
        expect(isMarketActiveForPolling('US', 'AAPL', new Date('2026-12-14T07:00:00-05:00'))).toBe(true);

        // 24/5 boundaries: Sun 20:00 ET opens overnight -> Fri 04:00 ET closes week
        const sunOvernight = new Date('2026-12-13T20:30:00-05:00'); // Taiwan Mon 09:30
        expect(isUsOvernightSession(sunOvernight)).toBe(true);
        expect(getMarketSessionState('US', 'NVDA', sunOvernight)).toBe('extended');

        const sunClosed = new Date('2026-12-13T19:50:00-05:00');
        expect(isUsOvernightSession(sunClosed)).toBe(false);
        expect(getMarketSessionState('US', 'NVDA', sunClosed)).toBe('closed');

        const friEarlyOvernight = new Date('2026-12-18T03:30:00-05:00');
        expect(isUsOvernightSession(friEarlyOvernight)).toBe(true);
        expect(getMarketSessionState('US', 'NVDA', friEarlyOvernight)).toBe('extended');

        const friNightClosed = new Date('2026-12-18T21:00:00-05:00');
        expect(isUsOvernightSession(friNightClosed)).toBe(false);
        expect(getMarketSessionState('US', 'NVDA', friNightClosed)).toBe('closed');

        const satClosed = new Date('2026-12-12T12:00:00-05:00');
        expect(isUsOvernightSession(satClosed)).toBe(false);
        expect(getMarketSessionState('US', 'AAPL', satClosed)).toBe('closed');

        // US Index ignores pre/after-market/overnight extended session
        expect(getMarketSessionState('Index', '^GSPC', new Date('2026-12-14T10:00:00-05:00'))).toBe('open');
        expect(getMarketSessionState('Index', '^GSPC', new Date('2026-12-14T07:00:00-05:00'))).toBe('closed');
        expect(getMarketSessionState('Index', '^GSPC', new Date('2026-12-15T03:30:00-05:00'))).toBe('closed');
    });
});
