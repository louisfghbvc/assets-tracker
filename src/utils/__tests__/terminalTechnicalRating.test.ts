import { describe, expect, it } from 'vitest';
import {
    computeTechnicalSummary,
    resampleDailyToWeekly,
    scoreToRatingLabel,
    type OhlcvBar,
} from '../terminalTechnicalRating';

function makeBars(count: number, trend: 'up' | 'down' | 'flat'): OhlcvBar[] {
    const startSec = Math.floor(Date.parse('2025-01-01T00:00:00Z') / 1000);
    return Array.from({ length: count }, (_, i) => {
        const wave = Math.sin(i * 0.45) * 1.2;
        const base = trend === 'up'
            ? 100 + i * 1.5 + wave
            : trend === 'down'
                ? 400 - i * 1.2 + wave
                : 100 + wave;
        const close = Math.max(10, base);
        return {
            timestampSec: startSec + i * 86400,
            date: new Date((startSec + i * 86400) * 1000).toISOString().slice(0, 10),
            open: close - (trend === 'up' ? 0.6 : -0.6),
            high: close + 2,
            low: Math.max(5, close - 2),
            close,
            volume: 1000 + i * 50,
        };
    });
}

describe('terminalTechnicalRating', () => {
    it('returns null when bars are insufficient', () => {
        expect(computeTechnicalSummary(makeBars(10, 'up'))).toBeNull();
        expect(computeTechnicalSummary([])).toBeNull();
    });

    it('maps scores to TradingView rating labels cleanly', () => {
        expect(scoreToRatingLabel(-0.8)).toBe('strong_sell');
        expect(scoreToRatingLabel(-0.2)).toBe('sell');
        expect(scoreToRatingLabel(0)).toBe('neutral');
        expect(scoreToRatingLabel(0.3)).toBe('buy');
        expect(scoreToRatingLabel(0.7)).toBe('strong_buy');
    });

    it('computes bullish moving averages & summary in a strong uptrend with no NaN', () => {
        const res = computeTechnicalSummary(makeBars(220, 'up'), '1d');
        expect(res).not.toBeNull();
        expect(res!.source).toBe('computed');
        expect(res!.movingAverages.indicators.length).toBe(15);
        expect(res!.oscillators.indicators.length).toBe(11);
        expect(res!.movingAverages.label).toBe('strong_buy');
        expect(res!.summary.score).toBeGreaterThan(0);

        for (const ind of [...res!.oscillators.indicators, ...res!.movingAverages.indicators]) {
            if (ind.value !== null) {
                expect(Number.isFinite(ind.value)).toBe(true);
            }
        }
    });

    it('computes bearish moving averages & summary in a strong downtrend', () => {
        const res = computeTechnicalSummary(makeBars(220, 'down'), '1d');
        expect(res).not.toBeNull();
        expect(res!.movingAverages.label).toBe('strong_sell');
        expect(res!.summary.score).toBeLessThan(0);
    });

    it('resamples daily bars into weekly OHLCV accurately', () => {
        const daily = makeBars(15, 'up');
        const weekly = resampleDailyToWeekly(daily);
        expect(weekly.length).toBeGreaterThanOrEqual(2);
        expect(weekly.length).toBeLessThan(daily.length);
        const totalVol = daily.reduce((s, b) => s + b.volume, 0);
        const weeklyVol = weekly.reduce((s, b) => s + b.volume, 0);
        expect(weeklyVol).toBe(totalVol);
    });
});
