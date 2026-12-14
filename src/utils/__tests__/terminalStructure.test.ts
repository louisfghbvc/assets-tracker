import { describe, expect, it } from 'vitest';
import type { TerminalCandle } from '../../services/terminalData';
import {
    calculateATR,
    calculateLiquidityHunter,
    calculateSmartMoneyVolume,
    calculateVolumeProfileAndSR,
} from '../terminalStructure';

function makeDate(dayOffset: number): string {
    const dt = new Date(Date.UTC(2026, 0, 1 + dayOffset));
    return dt.toISOString().slice(0, 10);
}

function makeBar(
    dayOffset: number,
    open: number,
    high: number,
    low: number,
    close: number,
    volume: number
): TerminalCandle {
    const time = makeDate(dayOffset);
    return {
        time,
        chartTime: time,
        timestamp: Math.floor(Date.UTC(2026, 0, 1 + dayOffset) / 1000),
        open,
        high,
        low,
        close,
        volume,
    };
}

describe('terminalStructure', () => {
    describe('calculateATR', () => {
        it('returns empty array on empty input and progressive TR averages below period', () => {
            expect(calculateATR([], 14)).toEqual([]);

            const bars = [
                makeBar(0, 100, 105, 95, 102, 1000),
                makeBar(1, 102, 106, 98, 104, 1200),
                makeBar(2, 104, 108, 100, 103, 900),
            ];
            const atr = calculateATR(bars, 14);
            expect(atr).toHaveLength(3);
            expect(atr.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)).toBe(true);
        });

        it('handles flat OHLC prices without NaN', () => {
            const bars = Array.from({ length: 25 }, (_, i) =>
                makeBar(i, 100, 100, 100, 100, 500)
            );
            const atr = calculateATR(bars, 14);
            expect(atr).toHaveLength(25);
            const trailing = atr.slice(15);
            expect(trailing.every((v) => v === 0)).toBe(true);
        });

        it('computes positive finite ATR after warmup on volatile bars', () => {
            const bars = Array.from({ length: 30 }, (_, i) =>
                makeBar(i, 100, 106, 94, 102, 1000 + i * 10)
            );
            const atr = calculateATR(bars, 14);
            expect(atr).toHaveLength(30);
            const valid = atr.slice(15);
            expect(valid.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)).toBe(true);
        });
    });

    describe('calculateLiquidityHunter', () => {
        it('returns empty state when bars are shorter than minimum required length', () => {
            const shortBars = Array.from({ length: 10 }, (_, i) =>
                makeBar(i, 100, 102, 98, 101, 1000)
            );
            const res = calculateLiquidityHunter(shortBars, 5);
            expect(res).toEqual({
                signals: [],
                latestPoolHigh: null,
                latestPoolLow: null,
                poolHighIndex: null,
                poolLowIndex: null,
            });
        });

        it('detects swing high/low pools and sell/buy sweep signals', () => {
            const bars: TerminalCandle[] = [];
            for (let i = 0; i < 36; i++) {
                if (i === 10) {
                    // Isolated swing high at 125
                    bars.push(makeBar(i, 110, 125, 108, 112, 2000));
                } else if (i === 19) {
                    // Wick above 125, close back below -> sell sweep
                    bars.push(makeBar(i, 112, 128, 110, 114, 3200));
                } else if (i === 25) {
                    // Isolated swing low at 85
                    bars.push(makeBar(i, 100, 103, 85, 99, 2100));
                } else if (i === 32) {
                    // Wick below 85, close back above -> buy sweep
                    bars.push(makeBar(i, 99, 103, 82, 96, 3500));
                } else {
                    const base = 104 + (i % 3);
                    bars.push(makeBar(i, base, base + 4, base - 3, base + 1, 1000));
                }
            }

            const res = calculateLiquidityHunter(bars, 5);
            expect(res.latestPoolHigh).not.toBeNull();
            expect(res.latestPoolLow).not.toBeNull();
            expect(res.poolHighIndex).not.toBeNull();
            expect(res.poolLowIndex).not.toBeNull();

            const sellSignals = res.signals.filter((s) => s.type === 'sell');
            const buySignals = res.signals.filter((s) => s.type === 'buy');
            expect(sellSignals.length).toBeGreaterThan(0);
            expect(buySignals.length).toBeGreaterThan(0);
            expect(sellSignals.some((s) => s.sweptLevel === 125)).toBe(true);
            expect(buySignals.some((s) => s.sweptLevel === 85)).toBe(true);
        });
    });

    describe('calculateVolumeProfileAndSR', () => {
        it('returns null profile when all bar volumes are zero', () => {
            const bars = Array.from({ length: 80 }, (_, i) =>
                makeBar(i, 100 + (i % 5), 104 + (i % 5), 98 + (i % 5), 101 + (i % 5), 0)
            );
            const res = calculateVolumeProfileAndSR(bars);
            expect(res.profile).toBeNull();
        });

        it('handles flat prices cleanly without NaN', () => {
            const bars = Array.from({ length: 80 }, (_, i) =>
                makeBar(i, 100, 100, 100, 100, 1000)
            );
            const res = calculateVolumeProfileAndSR(bars);
            if (res.profile) {
                expect(Number.isFinite(res.profile.pocPrice)).toBe(true);
            }
            for (const level of res.levels) {
                expect(Number.isFinite(level.p)).toBe(true);
                expect(Number.isFinite(level.sc)).toBe(true);
            }
        });

        it('returns empty S/R levels below warmup length', () => {
            const bars = Array.from({ length: 30 }, (_, i) =>
                makeBar(i, 100 + i * 0.5, 103 + i * 0.5, 98 + i * 0.5, 101 + i * 0.5, 1000)
            );
            const res = calculateVolumeProfileAndSR(bars);
            expect(res.levels).toEqual([]);
        });

        it('computes 48-row volume profile, POC, and scored S/R levels on realistic multi-swing data', () => {
            const bars: TerminalCandle[] = [];
            for (let i = 0; i < 95; i++) {
                // Cyclical wave oscillating between ~90 and ~120 with concentrated volume near 105
                const phase = i % 16;
                let o = 105;
                let h = 108;
                let l = 102;
                let c = 105;
                let v = 2500;

                if (phase === 4) {
                    o = 115;
                    h = 122;
                    l = 113;
                    c = 116;
                    v = 4500;
                } else if (phase === 12) {
                    o = 95;
                    h = 97;
                    l = 88;
                    c = 94;
                    v = 4200;
                } else {
                    const offset = Math.sin((i / 16) * Math.PI * 2) * 8;
                    o = 104 + offset;
                    c = 105 + offset;
                    h = Math.max(o, c) + 2;
                    l = Math.min(o, c) - 2;
                    v = 1800 + (i % 5) * 300;
                }
                bars.push(makeBar(i, o, h, l, c, v));
            }

            const res = calculateVolumeProfileAndSR(bars);
            expect(res.profile).not.toBeNull();
            if (!res.profile) return;

            expect(res.profile.rows).toBe(48);
            expect(res.profile.tot).toHaveLength(48);
            expect(res.profile.buy).toHaveLength(48);
            expect(res.profile.maxVol).toBeGreaterThan(0);
            expect(res.profile.pocRow).toBeGreaterThanOrEqual(0);
            expect(res.profile.pocRow).toBeLessThan(48);
            expect(res.profile.pocPrice).toBeGreaterThanOrEqual(88);
            expect(res.profile.pocPrice).toBeLessThanOrEqual(122);

            expect(res.levels.length).toBeGreaterThan(0);
            for (const lvl of res.levels) {
                expect(Number.isFinite(lvl.p)).toBe(true);
                expect(Number.isFinite(lvl.sc)).toBe(true);
                expect(typeof lvl.supp).toBe('boolean');
            }
        });
    });

    describe('calculateSmartMoneyVolume', () => {
        it('returns empty bubbles/levels and zero summary below minimum window', () => {
            const bars = Array.from({ length: 6 }, (_, i) =>
                makeBar(i, 100, 104, 98, 102, 5000)
            );
            const res = calculateSmartMoneyVolume(bars, { zLen: 50, zThreshold: 2.0 });
            expect(res.bubbles).toEqual([]);
            expect(res.levels).toEqual([]);
            expect(res.summary).toEqual({
                retailProfit: 0,
                retailLoss: 0,
                smartProfit: 0,
                smartLoss: 0,
            });
        });

        it('handles zero volume without NaN or bubbles', () => {
            const bars = Array.from({ length: 65 }, (_, i) =>
                makeBar(i, 100, 103, 97, 101, 0)
            );
            const res = calculateSmartMoneyVolume(bars, { zLen: 50, zThreshold: 2.0 });
            expect(res.bubbles).toEqual([]);
            expect(res.levels).toEqual([]);
            expect(res.zScores.every((z) => Number.isFinite(z))).toBe(true);
        });

        it('detects volume Z-score spikes, tracks unmitigated levels, and invalidates mitigated levels', () => {
            const baseBars: TerminalCandle[] = [];
            for (let i = 0; i < 60; i++) {
                const wiggle = (i % 4) - 1.5;
                const vol = 1000 + (i % 5) * 80;
                baseBars.push(makeBar(i, 100 + wiggle, 102 + wiggle, 98 + wiggle, 100.5 + wiggle, vol));
            }
            // Bar 60: huge bullish smart-money volume spike at higher price band [108, 116]
            baseBars.push(makeBar(60, 108, 116, 108, 115, 25000));

            // Scenario A: price keeps moving up above bar 60 -> level stays unmitigated
            const trendUpBars = [
                ...baseBars,
                ...Array.from({ length: 8 }, (_, k) =>
                    makeBar(61 + k, 119 + k, 122 + k, 118 + k, 121 + k, 1200)
                ),
            ];
            const resUp = calculateSmartMoneyVolume(trendUpBars, { zLen: 50, zThreshold: 2.0 });
            expect(resUp.bubbles.some((b) => b.index === 60 && b.z >= 2.0 && b.isBull)).toBe(true);
            expect(resUp.levels.some((l) => l.createdIndex === 60)).toBe(true);

            // Scenario B: price drops back sharply across bar 60's zone -> invalidates/mitigates the level
            const mitigatedBars = [
                ...baseBars,
                makeBar(61, 117, 119, 116, 118, 1100),
                makeBar(62, 118, 118, 94, 95, 1300),
                makeBar(63, 95, 97, 92, 93, 1000),
            ];
            const resMitigated = calculateSmartMoneyVolume(mitigatedBars, {
                zLen: 50,
                zThreshold: 2.0,
            });
            expect(resMitigated.bubbles.some((b) => b.index === 60)).toBe(true);
            expect(resMitigated.levels.some((l) => l.createdIndex === 60)).toBe(false);
        });
    });
});
