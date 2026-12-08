import { describe, expect, it } from 'vitest';
import type { HistoryRecord } from '../../db/database';
import { computeAnnualHeatmap, getHeatmapIntensity } from '../annualHeatmap';

describe('computeAnnualHeatmap', () => {
    it('returns empty for empty history or malformed entries', () => {
        expect(computeAnnualHeatmap([])).toEqual({ kind: 'empty', rows: [] });
        expect(
            computeAnnualHeatmap([
                { date: 'bad-date', totalValue: 1000, currency: 'TWD' },
                { date: '2026-01-05', totalValue: Number.NaN, currency: 'TWD' },
                { date: '2026-01-06', totalValue: Number.POSITIVE_INFINITY, currency: 'TWD' },
            ]),
        ).toEqual({ kind: 'empty', rows: [] });
    });

    it('returns unavailable when snapshots contain mixed currencies', () => {
        const result = computeAnnualHeatmap([
            { id: 1, date: '2026-01-10', totalValue: 100000, currency: 'TWD' },
            { id: 2, date: '2026-02-10', totalValue: 3500, currency: 'USD' },
        ]);

        expect(result).toEqual({
            kind: 'unavailable',
            reason: 'mixed-currency',
            rows: [],
        });
    });

    it('returns null changes for a single snapshot instead of a fake 0%', () => {
        const result = computeAnnualHeatmap([
            { id: 1, date: '2026-03-15', totalValue: 500000, currency: 'TWD' },
        ]);

        expect(result.kind).toBe('ready');
        if (result.kind !== 'ready') return;

        expect(result.currency).toBe('TWD');
        expect(result.snapshotCount).toBe(1);
        expect(result.rows).toHaveLength(1);
        const row = result.rows[0];
        expect(row.year).toBe('2026');
        expect(row.startDate).toBe('2026-03-15');
        expect(row.startValue).toBe(500000);
        expect(row.endDate).toBe('2026-03-15');
        expect(row.endValue).toBe(500000);
        expect(row.netChange).toBeNull();
        expect(row.netChangePct).toBeNull();

        expect(row.months[3]).toEqual({
            month: 3,
            date: '2026-03-15',
            totalValue: 500000,
            delta: null,
            pctChange: null,
        });
        for (let m = 1; m <= 12; m++) {
            if (m !== 3) expect(row.months[m]).toBeNull();
        }
    });

    it('compares earliest month end against earliest snapshot when multiple exist in first month', () => {
        const result = computeAnnualHeatmap([
            { id: 1, date: '2026-01-05', totalValue: 1000, currency: 'TWD' },
            { id: 2, date: '2026-01-28', totalValue: 1120, currency: 'TWD' },
        ]);

        expect(result.kind).toBe('ready');
        if (result.kind !== 'ready') return;

        const row = result.rows[0];
        expect(row.months[1]).toEqual({
            month: 1,
            date: '2026-01-28',
            totalValue: 1120,
            delta: 120,
            pctChange: 12,
        });
        expect(row.netChange).toBe(120);
        expect(row.netChangePct).toBeCloseTo(12, 6);
    });

    it('deduplicates same-day records by keeping the latest record in array order', () => {
        const result = computeAnnualHeatmap([
            { id: 1, date: '2026-01-01', totalValue: 1000, currency: 'TWD' },
            { id: 2, date: '2026-01-31', totalValue: 1050, currency: 'TWD' },
            { id: 3, date: '2026-01-31', totalValue: 1200, currency: 'TWD' },
        ]);

        expect(result.kind).toBe('ready');
        if (result.kind !== 'ready') return;

        expect(result.rows[0].months[1]).toEqual({
            month: 1,
            date: '2026-01-31',
            totalValue: 1200,
            delta: 200,
            pctChange: 20,
        });
        expect(result.rows[0].endValue).toBe(1200);
    });

    it('handles consecutive and gap months using previous available month-end snapshot', () => {
        const history: HistoryRecord[] = [
            { id: 1, date: '2026-01-15', totalValue: 1000, currency: 'TWD' },
            { id: 2, date: '2026-02-20', totalValue: 1100, currency: 'TWD' },
            // March missing
            { id: 3, date: '2026-04-25', totalValue: 990, currency: 'TWD' },
        ];

        const result = computeAnnualHeatmap(history);
        expect(result.kind).toBe('ready');
        if (result.kind !== 'ready') return;

        const row = result.rows[0];
        expect(row.months[1]?.pctChange).toBeNull();
        expect(row.months[2]).toEqual({
            month: 2,
            date: '2026-02-20',
            totalValue: 1100,
            delta: 100,
            pctChange: 10,
        });
        expect(row.months[3]).toBeNull();
        expect(row.months[4]).toEqual({
            month: 4,
            date: '2026-04-25',
            totalValue: 990,
            delta: -110,
            pctChange: -10,
        });
        expect(row.netChange).toBe(-10);
        expect(row.netChangePct).toBeCloseTo(-1, 6);
    });

    it('orders multi-year rows descending and uses previous calendar year end as baseline when present', () => {
        const history: HistoryRecord[] = [
            // Unsorted input order on purpose
            { id: 4, date: '2026-02-27', totalValue: 1500, currency: 'TWD' },
            { id: 2, date: '2024-12-30', totalValue: 1000, currency: 'TWD' },
            { id: 3, date: '2026-01-15', totalValue: 1200, currency: 'TWD' },
            { id: 1, date: '2024-11-15', totalValue: 800, currency: 'TWD' },
        ];

        const result = computeAnnualHeatmap(history);
        expect(result.kind).toBe('ready');
        if (result.kind !== 'ready') return;

        expect(result.rows.map((r) => r.year)).toEqual(['2026', '2024']);

        const row2026 = result.rows[0];
        // No 2025 snapshots -> annual baseline for 2026 uses first snapshot in 2026 (2026-01-15)
        expect(row2026.startDate).toBe('2026-01-15');
        expect(row2026.startValue).toBe(1200);
        expect(row2026.endDate).toBe('2026-02-27');
        expect(row2026.endValue).toBe(1500);
        expect(row2026.netChange).toBe(300);
        expect(row2026.netChangePct).toBeCloseTo(25, 6);
        // Month 1 of 2026 compares against previous available month-end (2024-12-30)
        expect(row2026.months[1]?.pctChange).toBeCloseTo(20, 6);
        expect(row2026.months[2]?.pctChange).toBeCloseTo(25, 6);

        // Now include a 2025 year-end snapshot: 2026 annual baseline should use 2025's last snapshot
        const with2025 = computeAnnualHeatmap([
            ...history,
            { id: 5, date: '2025-12-31', totalValue: 1000, currency: 'TWD' },
        ]);
        expect(with2025.kind).toBe('ready');
        if (with2025.kind !== 'ready') return;

        expect(with2025.rows.map((r) => r.year)).toEqual(['2026', '2025', '2024']);
        const y2026 = with2025.rows[0];
        expect(y2026.startDate).toBe('2025-12-31');
        expect(y2026.startValue).toBe(1000);
        expect(y2026.endValue).toBe(1500);
        expect(y2026.netChangePct).toBeCloseTo(50, 6);

        const y2025 = with2025.rows[1];
        expect(y2025.startDate).toBe('2024-12-30');
        expect(y2025.endDate).toBe('2025-12-31');
        expect(y2025.netChange).toBe(0);
        expect(y2025.netChangePct).toBe(0);
    });

    it('returns null pctChange for zero or negative baselines instead of Infinity/NaN/0', () => {
        const zeroBase = computeAnnualHeatmap([
            { id: 1, date: '2026-01-31', totalValue: 0, currency: 'TWD' },
            { id: 2, date: '2026-02-28', totalValue: 1000, currency: 'TWD' },
        ]);
        expect(zeroBase.kind).toBe('ready');
        if (zeroBase.kind !== 'ready') return;

        expect(zeroBase.rows[0].months[2]).toEqual({
            month: 2,
            date: '2026-02-28',
            totalValue: 1000,
            delta: 1000,
            pctChange: null,
        });
        expect(zeroBase.rows[0].netChange).toBe(1000);
        expect(zeroBase.rows[0].netChangePct).toBeNull();

        const negBase = computeAnnualHeatmap([
            { id: 1, date: '2026-01-31', totalValue: -500, currency: 'TWD' },
            { id: 2, date: '2026-02-28', totalValue: 500, currency: 'TWD' },
        ]);
        expect(negBase.kind).toBe('ready');
        if (negBase.kind !== 'ready') return;

        expect(negBase.rows[0].months[2]?.delta).toBe(1000);
        expect(negBase.rows[0].months[2]?.pctChange).toBeNull();
        expect(negBase.rows[0].netChangePct).toBeNull();
    });
});

describe('getHeatmapIntensity', () => {
    it('returns 0 for zero or non-finite values', () => {
        expect(getHeatmapIntensity(0)).toBe(0);
        expect(getHeatmapIntensity(Number.NaN)).toBe(0);
        expect(getHeatmapIntensity(Number.POSITIVE_INFINITY)).toBe(0);
    });

    it('clamps small, medium, and large changes between 0.14 and 0.55', () => {
        expect(getHeatmapIntensity(0.5)).toBe(0.14);
        expect(getHeatmapIntensity(-0.5)).toBe(0.14);
        expect(getHeatmapIntensity(4.5)).toBe(0.3);
        expect(getHeatmapIntensity(-6)).toBe(0.4);
        expect(getHeatmapIntensity(25)).toBe(0.55);
        expect(getHeatmapIntensity(-40)).toBe(0.55);
    });
});
