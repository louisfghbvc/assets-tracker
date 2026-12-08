// Derived from ricky5932TW/market-terminal (MIT License):
// month-end snapshot aggregation & annual monthly matrix calculation.
import type { HistoryRecord } from '../db/database';

export interface AnnualHeatmapCell {
    month: number;
    date: string;
    totalValue: number;
    delta: number | null;
    pctChange: number | null;
}

export interface AnnualHeatmapRow {
    year: string;
    currency: string;
    months: Record<number, AnnualHeatmapCell | null>;
    startDate: string;
    startValue: number;
    endDate: string;
    endValue: number;
    netChange: number | null;
    netChangePct: number | null;
}

export type AnnualHeatmapResult =
    | { kind: 'empty'; rows: [] }
    | { kind: 'unavailable'; reason: 'mixed-currency'; rows: [] }
    | { kind: 'ready'; currency: string; snapshotCount: number; rows: AnnualHeatmapRow[] };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Compute an annual monthly asset-change matrix from saved daily snapshots.
 * Uses only saved snapshots without inventing missing months or adjusting for cash flows.
 */
export function computeAnnualHeatmap(history: HistoryRecord[]): AnnualHeatmapResult {
    const validSorted = (Array.isArray(history) ? history : [])
        .filter((record) => ISO_DATE_RE.test(record.date) && Number.isFinite(record.totalValue))
        .slice()
        .sort((left, right) => left.date.localeCompare(right.date));

    // Deduplicate same-day snapshots by retaining the latest record for each date
    const byDate = new Map<string, HistoryRecord>();
    for (const record of validSorted) {
        byDate.set(record.date, record);
    }
    const deduped = Array.from(byDate.values());

    if (deduped.length === 0) {
        return { kind: 'empty', rows: [] };
    }

    const currency = deduped[0].currency;
    if (deduped.some((record) => record.currency !== currency)) {
        return { kind: 'unavailable', reason: 'mixed-currency', rows: [] };
    }

    // Keep the last saved snapshot of each YYYY-MM month
    const byMonth = new Map<string, HistoryRecord>();
    for (const record of deduped) {
        byMonth.set(record.date.slice(0, 7), record);
    }
    const monthlyEnds = Array.from(byMonth.values());
    const monthIdxMap = new Map(monthlyEnds.map((snap, idx) => [snap.date.slice(0, 7), idx]));

    const years = Array.from(new Set(deduped.map((record) => record.date.slice(0, 4))))
        .sort((left, right) => right.localeCompare(left));

    const rows: AnnualHeatmapRow[] = years.map((year) => {
        const yearRows = deduped.filter((record) => record.date.startsWith(`${year}-`));
        const prevYear = String(Number(year) - 1);
        let prevYearEnd: HistoryRecord | undefined;
        for (let i = deduped.length - 1; i >= 0; i--) {
            if (deduped[i].date.startsWith(`${prevYear}-`)) {
                prevYearEnd = deduped[i];
                break;
            }
        }

        const baseSnap = prevYearEnd ?? yearRows[0];
        const endSnap = yearRows[yearRows.length - 1];

        let netChange: number | null = null;
        let netChangePct: number | null = null;
        if (baseSnap.date !== endSnap.date) {
            netChange = endSnap.totalValue - baseSnap.totalValue;
            netChangePct = baseSnap.totalValue > 0
                ? (netChange / baseSnap.totalValue) * 100
                : null;
        }

        const months: Record<number, AnnualHeatmapCell | null> = {};
        for (let m = 1; m <= 12; m++) {
            const ym = `${year}-${String(m).padStart(2, '0')}`;
            const mIdx = monthIdxMap.get(ym);
            if (mIdx === undefined) {
                months[m] = null;
                continue;
            }

            const cellSnap = monthlyEnds[mIdx];
            const prevSnap = mIdx > 0 ? monthlyEnds[mIdx - 1] : deduped[0];

            let delta: number | null = null;
            let pctChange: number | null = null;
            if (prevSnap.date !== cellSnap.date) {
                delta = cellSnap.totalValue - prevSnap.totalValue;
                pctChange = prevSnap.totalValue > 0
                    ? (delta / prevSnap.totalValue) * 100
                    : null;
            }

            months[m] = {
                month: m,
                date: cellSnap.date,
                totalValue: cellSnap.totalValue,
                delta,
                pctChange,
            };
        }

        return {
            year,
            currency,
            months,
            startDate: baseSnap.date,
            startValue: baseSnap.totalValue,
            endDate: endSnap.date,
            endValue: endSnap.totalValue,
            netChange,
            netChangePct,
        };
    });

    return { kind: 'ready', currency, snapshotCount: deduped.length, rows };
}

/**
 * Compute background alpha intensity (0 or 0.14..0.55) for a percentage change cell.
 */
export function getHeatmapIntensity(pctChange: number): number {
    if (!Number.isFinite(pctChange) || pctChange === 0) return 0;
    const clamped = Math.min(0.55, Math.max(0.14, Math.abs(pctChange) / 15));
    return Math.round(clamped * 100) / 100;
}
