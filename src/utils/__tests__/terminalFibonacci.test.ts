import { beforeEach, describe, expect, it } from 'vitest';
import type { TerminalCandle } from '../../services/terminalData';
import {
    FIB_RATIOS,
    TERMINAL_FIBONACCI_KEY,
    clearFibonacciConfig,
    computeFibonacciGrid,
    findFibonacciAnchor,
    loadFibonacciConfig,
    saveFibonacciConfig,
} from '../terminalFibonacci';

function makeDailyBars(count: number, fn: (i: number) => { low: number; high: number; close?: number }): TerminalCandle[] {
    const startMs = Date.UTC(2025, 0, 1);
    return Array.from({ length: count }, (_, i) => {
        const { low, high, close } = fn(i);
        const date = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
        const c = close ?? (low + high) / 2;
        return {
            time: date,
            chartTime: date,
            timestamp: Math.floor((startMs + i * 86_400_000) / 1000),
            open: c,
            high,
            low,
            close: c,
            volume: 100_000,
        };
    });
}

describe('terminalFibonacci', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    describe('findFibonacciAnchor', () => {
        it('returns null for empty or invalid bar arrays', () => {
            expect(findFibonacciAnchor([])).toBeNull();
            const invalid = makeDailyBars(5, () => ({ low: 0, high: -10, close: 0 }));
            expect(findFibonacciAnchor(invalid)).toBeNull();
        });

        it('uses trailing 120-400 daily window and breaks exact ties toward the most recent bar', () => {
            const bars = makeDailyBars(450, (i) => {
                // Very low bar outside the 400-bar window must be ignored for baseLow
                if (i === 10) return { low: 50, high: 90 };
                // Exact tie inside the 400-bar window (i=100 and i=200) -> pick i=200
                if (i === 100 || i === 200) return { low: 100, high: 120 };
                // Peak outside trailing 252 bars must be ignored for oneYearHigh
                if (i === 120) return { low: 150, high: 999 };
                // True trailing 252-bar high
                if (i === 400) return { low: 160, high: 320 };
                return { low: 150, high: 200 };
            });

            const anchor = findFibonacciAnchor(bars);
            expect(anchor).not.toBeNull();
            expect(anchor!.source).toBe('window_120_400');
            expect(anchor!.sampleBars).toBe(400);
            expect(anchor!.baseLow).toBe(100);
            expect(anchor!.baseLowDate).toBe(bars[200].time);
            expect(anchor!.oneYearHigh).toBe(320);
            expect(anchor!.oneYearHighDate).toBe(bars[400].time);
        });

        it('falls back to fallback_1y when fewer than 120 valid bars are available', () => {
            const bars = makeDailyBars(60, (i) => ({
                low: i === 15 ? 80 : 100,
                high: i === 45 ? 160 : 120,
            }));

            const anchor = findFibonacciAnchor(bars);
            expect(anchor).not.toBeNull();
            expect(anchor!.source).toBe('fallback_1y');
            expect(anchor!.sampleBars).toBe(60);
            expect(anchor!.baseLow).toBe(80);
            expect(anchor!.baseLowDate).toBe(bars[15].time);
            expect(anchor!.oneYearHigh).toBe(160);
            expect(anchor!.oneYearHighDate).toBe(bars[45].time);
        });
    });

    describe('computeFibonacciGrid', () => {
        it('validates invalid base, invalid target, and target <= base', () => {
            expect(computeFibonacciGrid(null, 200)).toMatchObject({ valid: false, error: 'invalid_base', levels: [] });
            expect(computeFibonacciGrid(-5, 200)).toMatchObject({ valid: false, error: 'invalid_base', levels: [] });
            expect(computeFibonacciGrid(100, null)).toMatchObject({ valid: false, error: 'invalid_target', levels: [] });
            expect(computeFibonacciGrid(100, NaN)).toMatchObject({ valid: false, error: 'invalid_target', levels: [] });
            expect(computeFibonacciGrid(100, 100)).toMatchObject({
                valid: false,
                error: 'target_not_above_base',
                levels: [],
            });
            expect(computeFibonacciGrid(100, 80)).toMatchObject({
                valid: false,
                error: 'target_not_above_base',
                levels: [],
            });
        });

        it('calculates all 9 Fibonacci ratios and % diff relative to currentPrice', () => {
            const grid = computeFibonacciGrid(100, 200, 150);
            expect(grid.valid).toBe(true);
            expect(grid.error).toBeNull();
            expect(grid.span).toBe(100);
            expect(grid.levels).toHaveLength(FIB_RATIOS.length);

            const byLabel = new Map(grid.levels.map((l) => [l.label, l]));
            expect(byLabel.get('0.0')?.price).toBeCloseTo(100, 6);
            expect(byLabel.get('0.0')?.diffFromCurrentPct).toBeCloseTo(-33.3333, 3);
            expect(byLabel.get('0.0')?.zone).toBe('base');

            expect(byLabel.get('0.382')?.price).toBeCloseTo(138.2, 6);
            expect(byLabel.get('0.382')?.zone).toBe('golden');
            expect(byLabel.get('0.5')?.price).toBeCloseTo(150, 6);
            expect(byLabel.get('0.5')?.diffFromCurrentPct).toBeCloseTo(0, 6);
            expect(byLabel.get('0.618')?.price).toBeCloseTo(161.8, 6);
            expect(byLabel.get('0.618')?.zone).toBe('golden');

            expect(byLabel.get('1.0')?.price).toBeCloseTo(200, 6);
            expect(byLabel.get('1.0')?.zone).toBe('target');
            expect(byLabel.get('1.618')?.price).toBeCloseTo(261.8, 6);
            expect(byLabel.get('1.618')?.zone).toBe('extension');
            expect(byLabel.get('2.618')?.price).toBeCloseTo(361.8, 6);
            expect(byLabel.get('2.618')?.diffFromCurrentPct).toBeCloseTo(141.2, 3);
        });
    });

    describe('persistence helpers', () => {
        it('saves, loads, normalizes, clears per symbol, and recovers from corrupt JSON', () => {
            expect(loadFibonacciConfig('2330.tw')).toEqual({ targetPrice: null, customBaseLow: null });

            saveFibonacciConfig('2330.tw', { targetPrice: 1200, customBaseLow: 850 });
            saveFibonacciConfig('NVDA', { targetPrice: 180, customBaseLow: null });

            expect(loadFibonacciConfig('2330.TW')).toEqual({ targetPrice: 1200, customBaseLow: 850 });
            expect(loadFibonacciConfig('nvda')).toEqual({ targetPrice: 180, customBaseLow: null });

            saveFibonacciConfig('2330.TW', { targetPrice: null, customBaseLow: null });
            expect(loadFibonacciConfig('2330.TW')).toEqual({ targetPrice: null, customBaseLow: null });

            clearFibonacciConfig('NVDA');
            expect(loadFibonacciConfig('NVDA')).toEqual({ targetPrice: null, customBaseLow: null });

            localStorage.setItem(TERMINAL_FIBONACCI_KEY, '{invalid-json');
            expect(loadFibonacciConfig('2330.TW')).toEqual({ targetPrice: null, customBaseLow: null });
        });
    });
});
