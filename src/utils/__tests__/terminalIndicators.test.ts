import { beforeEach, describe, expect, it } from 'vitest';
import type { TerminalCandle } from '../../services/terminalData';
import {
    calculateBIAS,
    calculateBollingerBands,
    calculateEMA,
    calculateKDJ,
    calculateMACD,
    calculateRSI,
    calculateRollingVWAP,
    calculateSMA,
    calculateVolumeMA,
    calculateWilliamsR,
    computeAllTerminalIndicators,
    DEFAULT_INDICATOR_SETTINGS,
    loadIndicatorSettings,
    sanitizeIndicatorSettings,
    saveIndicatorSettings,
    TERMINAL_INDICATORS_KEY,
} from '../terminalIndicators';

function makeBars(closes: number[], volumes?: number[]): TerminalCandle[] {
    return closes.map((close, i) => ({
        time: `2026-01-${String(i + 1).padStart(2, '0')}`,
        chartTime: `2026-01-${String(i + 1).padStart(2, '0')}`,
        timestamp: 1767225600 + i * 86400,
        open: close - 1,
        high: close + 2,
        low: close - 2,
        close,
        volume: volumes ? volumes[i] : 100_000 + i * 5000,
    }));
}

describe('terminalIndicators', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    describe('SMA & EMA', () => {
        it('returns nulls during warmup and accurate averages afterwards', () => {
            expect(calculateSMA([10, 20, 30, 40, 50], 3)).toEqual([null, null, 20, 30, 40]);
            expect(calculateSMA([10, 20], 5)).toEqual([null, null]);

            const ema = calculateEMA([10, 12, 14, 16, 18], 3);
            expect(ema[0]).toBeNull();
            expect(ema[1]).toBeNull();
            expect(ema[2]).toBeCloseTo(12, 6);
            expect(ema[3]).toBeCloseTo(14, 6);
            expect(ema[4]).toBeCloseTo(16, 6);
        });
    });

    describe('Bollinger Bands & Rolling VWAP', () => {
        it('computes middle/upper/lower bands and collapses bands on flat prices', () => {
            const bars = makeBars([100, 102, 104, 106, 108]);
            const bb = calculateBollingerBands(bars, 3, 2);
            expect(bb.middle.slice(0, 2)).toEqual([null, null]);
            expect(bb.middle[2]).toBeCloseTo(102, 5);
            expect(bb.upper[2]!).toBeGreaterThan(bb.middle[2]!);
            expect(bb.lower[2]!).toBeLessThan(bb.middle[2]!);

            const flatBars: TerminalCandle[] = [100, 100, 100, 100].map((p, i) => ({
                time: `2026-02-0${i + 1}`,
                chartTime: `2026-02-0${i + 1}`,
                timestamp: 1770000000 + i * 86400,
                open: p,
                high: p,
                low: p,
                close: p,
                volume: 5000,
            }));
            const flatBb = calculateBollingerBands(flatBars, 3, 2);
            expect(flatBb.upper[3]).toBe(100);
            expect(flatBb.middle[3]).toBe(100);
            expect(flatBb.lower[3]).toBe(100);
        });

        it('computes rolling VWAP and returns null when rolling volume sum is zero', () => {
            const zeroVolBars = makeBars([100, 105, 110, 115], [0, 0, 0, 0]);
            expect(calculateRollingVWAP(zeroVolBars, 3)).toEqual([null, null, null, null]);

            const weightedBars = makeBars([10, 20, 30], [100, 100, 200]);
            const vwap = calculateRollingVWAP(weightedBars, 3);
            // Typical price equals close because H=c+2, L=c-2 -> (H+L+C)/3 = c
            // (10*100 + 20*100 + 30*200) / 400 = 9000 / 400 = 22.5
            expect(vwap[2]).toBeCloseTo(22.5, 6);
        });
    });

    describe('Volume MA', () => {
        it('scales volume by divisor (e.g. TW shares -> lots) and handles short arrays', () => {
            const bars = makeBars([10, 11, 12, 13, 14], [1000, 2000, 3000, 4000, 5000]);
            const res = calculateVolumeMA(bars, 2, 4, 1000);
            expect(res.volume).toEqual([1, 2, 3, 4, 5]);
            expect(res.mvFast[1]).toBeCloseTo(1.5, 6);
            expect(res.mvSlow[3]).toBeCloseTo(2.5, 6);
        });
    });

    describe('KDJ, MACD, RSI, BIAS, Williams %R', () => {
        it('handles flat bars and bounded momentum indicators cleanly', () => {
            const flatBars: TerminalCandle[] = Array.from({ length: 15 }, (_, i) => ({
                time: `2026-03-${String(i + 1).padStart(2, '0')}`,
                chartTime: `2026-03-${String(i + 1).padStart(2, '0')}`,
                timestamp: 1772000000 + i * 86400,
                open: 50,
                high: 50,
                low: 50,
                close: 50,
                volume: 0,
            }));

            const kdj = calculateKDJ(flatBars, 9, 3, 3);
            expect(kdj.k[8]).toBeCloseTo(50, 6);
            expect(kdj.d[8]).toBeCloseTo(50, 6);
            expect(kdj.j[8]).toBeCloseTo(50, 6);

            const rsiFlat = calculateRSI(flatBars, 6);
            expect(rsiFlat[6]).toBe(50);

            const wrFlat = calculateWilliamsR(flatBars, 9);
            expect(wrFlat[8]).toBe(-50);
        });

        it('computes RSI=100 on strict gains, RSI=0 on strict losses, and valid BIAS/W%R/MACD', () => {
            const upBars = makeBars(Array.from({ length: 40 }, (_, i) => 100 + i * 2));
            const rsiUp = calculateRSI(upBars, 14);
            expect(rsiUp[13]).toBeNull();
            expect(rsiUp[14]).toBe(100);
            expect(rsiUp[39]).toBe(100);

            const downBars = makeBars(Array.from({ length: 25 }, (_, i) => 200 - i * 3));
            const rsiDown = calculateRSI(downBars, 14);
            expect(rsiDown[14]).toBe(0);

            const macdShort = calculateMACD(makeBars([10, 11, 12]), 12, 26, 9);
            expect(macdShort.dif).toEqual([null, null, null]);
            expect(macdShort.hist).toEqual([null, null, null]);

            const accelBars = makeBars(Array.from({ length: 40 }, (_, i) => 100 + i * i * 0.25));
            const macd = calculateMACD(accelBars, 12, 26, 9);
            expect(macd.dif[25]).not.toBeNull();
            expect(macd.dea[33]).not.toBeNull();
            expect(macd.dif[39]!).toBeGreaterThan(0);
            expect(macd.hist[39]!).toBeGreaterThan(0);

            const bias = calculateBIAS(upBars, [6, 12, 24]);
            expect(bias.b1[5]!).toBeGreaterThan(0);
            expect(bias.b3[23]!).toBeGreaterThan(0);

            const wr = calculateWilliamsR(upBars, 14);
            expect(wr[13]!).toBeGreaterThanOrEqual(-100);
            expect(wr[13]!).toBeLessThanOrEqual(0);
        });

        it('bundles all indicators cleanly via computeAllTerminalIndicators', () => {
            const bars = makeBars(Array.from({ length: 65 }, (_, i) => 100 + Math.sin(i * 0.4) * 5));
            const bundle = computeAllTerminalIndicators(bars, DEFAULT_INDICATOR_SETTINGS, 1000);
            expect(bundle.ma[3][59]).not.toBeNull();
            expect(bundle.bb.upper[19]).not.toBeNull();
            expect(bundle.vwap[19]).not.toBeNull();
            expect(bundle.vma.volume).toHaveLength(65);
            expect(bundle.kdj.k[8]).not.toBeNull();
            expect(bundle.macd.hist[33]).not.toBeNull();
            expect(bundle.rsi[14]).not.toBeNull();
            expect(bundle.bias.b3[23]).not.toBeNull();
            expect(bundle.wr[13]).not.toBeNull();
        });
    });

    describe('Settings sanitization & persistence', () => {
        it('defaults structure overlays to off and sanitizes/persists structure parameters', () => {
            expect(DEFAULT_INDICATOR_SETTINGS.overlays.liq).toBe(false);
            expect(DEFAULT_INDICATOR_SETTINGS.overlays.srVp).toBe(false);
            expect(DEFAULT_INDICATOR_SETTINGS.overlays.smv).toBe(false);
            expect(DEFAULT_INDICATOR_SETTINGS.params.swingLen).toBe(5);
            expect(DEFAULT_INDICATOR_SETTINGS.params.smvZThreshold).toBe(2.0);
            expect(DEFAULT_INDICATOR_SETTINGS.params.smvZLen).toBe(50);

            const sanitized = sanitizeIndicatorSettings({
                activeSubPane: 'invalid-pane',
                overlays: { ma5: false, ma60: true, liq: true, srVp: true, smv: 'bad' },
                params: {
                    maPeriods: [1, 10, 999, 'bad'],
                    bbPeriod: 0,
                    bbStdDev: 99,
                    vmaFast: 50,
                    vmaSlow: 10,
                    macdFast: 30,
                    macdSlow: 12,
                    rsiPeriod: -5,
                    swingLen: 99,
                    smvZThreshold: 9.5,
                    smvZLen: 3,
                },
            });

            expect(sanitized.activeSubPane).toBe('vol');
            expect(sanitized.overlays.ma5).toBe(false);
            expect(sanitized.overlays.ma60).toBe(true);
            expect(sanitized.overlays.liq).toBe(true);
            expect(sanitized.overlays.srVp).toBe(true);
            expect(sanitized.overlays.smv).toBe(false);
            expect(sanitized.params.maPeriods).toEqual([2, 10, 250, 60]);
            expect(sanitized.params.bbPeriod).toBe(2);
            expect(sanitized.params.bbStdDev).toBe(5);
            expect(sanitized.params.vmaFast).toBeLessThan(sanitized.params.vmaSlow);
            expect(sanitized.params.macdFast).toBeLessThan(sanitized.params.macdSlow);
            expect(sanitized.params.rsiPeriod).toBe(2);
            expect(sanitized.params.swingLen).toBe(30);
            expect(sanitized.params.smvZThreshold).toBe(5);
            expect(sanitized.params.smvZLen).toBe(10);

            saveIndicatorSettings(sanitized);
            expect(loadIndicatorSettings()).toEqual(sanitized);

            localStorage.setItem(TERMINAL_INDICATORS_KEY, '{corrupt');
            expect(loadIndicatorSettings()).toEqual(DEFAULT_INDICATOR_SETTINGS);
        });
    });
});
