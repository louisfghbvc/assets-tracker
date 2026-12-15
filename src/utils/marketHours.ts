import type { TerminalMarket, TerminalTimeframe } from '../services/terminalData';

export const AUTO_REFRESH_INTERVAL_MS = 30_000;

export type MarketSessionState = 'open' | 'extended' | 'closed' | 'always';

function getLocalMarketClock(now: Date, timeZone: string): { weekday: string; isWeekday: boolean; minutes: number } {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(now);

    let weekday = '';
    let hour = 0;
    let minute = 0;
    for (const part of parts) {
        if (part.type === 'weekday') weekday = part.value;
        else if (part.type === 'hour') hour = Number(part.value) % 24;
        else if (part.type === 'minute') minute = Number(part.value);
    }

    const isWeekday = weekday !== 'Sat' && weekday !== 'Sun';
    return { weekday, isWeekday, minutes: hour * 60 + minute };
}

export function isUsOvernightSession(now: Date = new Date()): boolean {
    const { weekday, minutes } = getLocalMarketClock(now, 'America/New_York');
    if (weekday === 'Sun') {
        return minutes >= 20 * 60;
    }
    if (weekday === 'Mon' || weekday === 'Tue' || weekday === 'Wed' || weekday === 'Thu') {
        return minutes < 4 * 60 || minutes >= 20 * 60;
    }
    if (weekday === 'Fri') {
        return minutes < 4 * 60;
    }
    return false;
}

export function getMarketSessionState(
    market: TerminalMarket | string,
    symbol?: string,
    now: Date = new Date(),
): MarketSessionState {
    const sym = (symbol || '').trim().toUpperCase();
    if (market === 'Crypto' || sym.endsWith('-USD') || sym.endsWith('-USDT')) {
        return 'always';
    }

    if (market === 'TW' || sym === '^TWII' || sym === '^TWOII' || sym.endsWith('.TW') || sym.endsWith('.TWO')) {
        const { isWeekday, minutes } = getLocalMarketClock(now, 'Asia/Taipei');
        if (!isWeekday) return 'closed';
        return minutes >= 9 * 60 && minutes <= 13 * 60 + 35 ? 'open' : 'closed';
    }

    const { isWeekday, minutes } = getLocalMarketClock(now, 'America/New_York');

    if (isWeekday && minutes >= 9 * 60 + 30 && minutes <= 16 * 60 + 5) {
        return 'open';
    }

    if (market === 'Index' || sym.startsWith('^')) {
        return 'closed';
    }

    if (isWeekday && ((minutes >= 4 * 60 && minutes < 9 * 60 + 30) || (minutes > 16 * 60 + 5 && minutes <= 20 * 60 + 5))) {
        return 'extended';
    }

    if (isUsOvernightSession(now)) {
        return 'extended';
    }

    return 'closed';
}

export function isMarketActiveForPolling(
    market: TerminalMarket | string,
    symbol?: string,
    now: Date = new Date(),
): boolean {
    return getMarketSessionState(market, symbol, now) !== 'closed';
}

export function getIntradayBucketSeconds(timeframe: TerminalTimeframe): number | null {
    switch (timeframe) {
        case '5m':
            return 300;
        case '15m':
            return 900;
        case '30m':
            return 1800;
        case '60m':
            return 3600;
        default:
            return null;
    }
}
