import { describe, expect, it } from 'vitest';
import type { TerminalCandle } from '../../services/terminalData';
import {
    MC_HISTOGRAM_BINS,
    MC_MIN_DAILY_VOL,
    deriveMonteCarloSeed,
    runMonteCarloSimulation,
} from '../terminalMonteCarlo';

function makeDailyBars(closes: number[]): TerminalCandle[] {
    const startMs = Date.UTC(2026, 0, 1);
    return closes.map((close, i) => {
        const date = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
        return {
            time: date,
            chartTime: date,
            timestamp: Math.floor((startMs + i * 86_400_000) / 1000),
            open: close,
            high: close * 1.01,
            low: close * 0.99,
            close,
            volume: 100_000,
        };
    });
}

describe('terminalMonteCarlo', () => {
    it('returns insufficient_data for fewer than 10 valid bars', () => {
        const res = runMonteCarloSimulation(makeDailyBars([100, 101, 102]), '2330.TW', {
            horizonDays: 30,
            volWindow: 20,
            pathCount: 500,
        });
        expect(res.valid).toBe(false);
        expect(res.error).toBe('insufficient_data');
        expect(res.quantiles).toBeNull();
        expect(res.fanPath).toEqual([]);
        expect(res.histogram).toEqual([]);
    });

    it('produces identical quantiles, fanPath, and histogram for identical inputs and seed', () => {
        const closes = Array.from({ length: 80 }, (_, i) => 100 + i * 0.35 + Math.sin(i * 0.45) * 3.5);
        const bars = makeDailyBars(closes);
        const params = { horizonDays: 30 as const, volWindow: 20 as const, pathCount: 1000 as const, seed: 42 };

        const runA = runMonteCarloSimulation(bars, '2330.TW', params);
        const runB = runMonteCarloSimulation(bars, '2330.TW', params);

        expect(runA.valid).toBe(true);
        expect(runA.quantiles).toEqual(runB.quantiles);
        expect(runA.fanPath).toEqual(runB.fanPath);
        expect(runA.histogram).toEqual(runB.histogram);
        expect(runA.fanPath).toHaveLength(31);
        expect(runA.histogram).toHaveLength(MC_HISTOGRAM_BINS);

        const totalCount = runA.histogram.reduce((sum, bin) => sum + bin.count, 0);
        expect(totalCount).toBe(1000);
        expect(deriveMonteCarloSeed('2330.tw', { horizonDays: 30, volWindow: 20, pathCount: 1000 }))
            .toBe(deriveMonteCarloSeed('2330.TW', { horizonDays: 30, volWindow: 20, pathCount: 1000 }));
    });

    it('preserves quantile monotonicity at every simulated day', () => {
        const closes = Array.from({ length: 65 }, (_, i) => 500 * Math.exp(Math.sin(i * 0.3) * 0.04 + i * 0.001));
        const res = runMonteCarloSimulation(makeDailyBars(closes), 'NVDA', {
            horizonDays: 60,
            volWindow: 60,
            pathCount: 1000,
        });

        expect(res.valid).toBe(true);
        expect(res.effectiveVolWindow).toBe(60);
        expect(res.fanPath).toHaveLength(61);
        for (const pt of res.fanPath) {
            expect(pt.p10).toBeLessThanOrEqual(pt.p25);
            expect(pt.p25).toBeLessThanOrEqual(pt.p50);
            expect(pt.p50).toBeLessThanOrEqual(pt.p75);
            expect(pt.p75).toBeLessThanOrEqual(pt.p90);
        }
    });

    it('applies volatility floor protection on flat constant-price history', () => {
        const flatBars = makeDailyBars(Array.from({ length: 30 }, () => 100));
        const res = runMonteCarloSimulation(flatBars, 'FLAT', {
            horizonDays: 20,
            volWindow: 20,
            pathCount: 500,
        });

        expect(res.valid).toBe(true);
        expect(res.volFloorApplied).toBe(true);
        expect(res.dailyVol).toBe(MC_MIN_DAILY_VOL);
        expect(res.quantiles!.p90).toBeGreaterThan(res.quantiles!.p10);
    });
});
