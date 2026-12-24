import { describe, expect, it } from 'vitest';
import {
    buildRelatedSymbols,
    computeDividendSummary,
    computePerformanceMetrics,
    computeSeasonalsData,
    parseTradingViewProfileHtml,
    parseTradingViewScannerData,
} from '../terminalOverviewAnalytics';

describe('terminalOverviewAnalytics', () => {
    it('computes performance metrics across 1W to ALL and falls back to TradingView scanner values', () => {
        const daily = [
            { date: '2025-12-30', close: 100 },
            { date: '2026-06-15', close: 110 },
            { date: '2026-09-15', close: 120 },
            { date: '2026-11-15', close: 130 },
            { date: '2026-12-08', close: 140 },
            { date: '2026-12-09', close: 142 },
            { date: '2026-12-10', close: 144 },
            { date: '2026-12-11', close: 146 },
            { date: '2026-12-12', close: 148 },
            { date: '2026-12-15', close: 150 },
        ];
        const monthly = [
            { date: '2021-12-01', close: 50 },
            { date: '2023-12-01', close: 75 },
            { date: '2025-12-01', close: 100 },
            { date: '2026-12-01', close: 150 },
        ];

        const perf = computePerformanceMetrics(daily, monthly, 150, { '1W': 99 });
        const byKey = Object.fromEntries(perf.map((p) => [p.key, p.returnPct]));
        expect(byKey['1W']).toBeCloseTo(((150 - 140) / 140) * 100, 4);
        expect(byKey.YTD).toBeCloseTo(50, 4);
        expect(byKey['3Y']).toBeCloseTo(100, 4);
        expect(byKey['5Y']).toBeCloseTo(200, 4);
        expect(byKey.ALL).toBeCloseTo(200, 4);
    });

    it('computes annual dividend totals, yield, payout ratio, and quarterly frequency', () => {
        const payouts = [
            { date: '2025-03-15', timestampSec: Math.floor(Date.parse('2025-03-15T00:00:00Z') / 1000), amount: 4 },
            { date: '2025-06-15', timestampSec: Math.floor(Date.parse('2025-06-15T00:00:00Z') / 1000), amount: 4.5 },
            { date: '2025-09-15', timestampSec: Math.floor(Date.parse('2025-09-15T00:00:00Z') / 1000), amount: 4.5 },
            { date: '2025-12-15', timestampSec: Math.floor(Date.parse('2025-12-15T00:00:00Z') / 1000), amount: 5 },
            { date: '2026-03-15', timestampSec: Math.floor(Date.parse('2026-03-15T00:00:00Z') / 1000), amount: 5 },
            { date: '2026-06-15', timestampSec: Math.floor(Date.parse('2026-06-15T00:00:00Z') / 1000), amount: 5 },
            { date: '2026-09-15', timestampSec: Math.floor(Date.parse('2026-09-15T00:00:00Z') / 1000), amount: 6 },
            { date: '2026-12-15', timestampSec: Math.floor(Date.parse('2026-12-15T00:00:00Z') / 1000), amount: 6 },
        ];
        const prices = payouts.map((p) => ({ date: p.date, close: 1000 }));
        const nowSec = Math.floor(Date.parse('2026-12-20T00:00:00Z') / 1000);

        const summary = computeDividendSummary(payouts, prices, 1000, 44, 'TWD', { nowSec });
        expect(summary).not.toBeNull();
        expect(summary!.frequency).toBe('quarterly');
        expect(summary!.trailing12mAmount).toBe(22);
        expect(summary!.dividendYieldPct).toBeCloseTo(2.2, 4);
        expect(summary!.payoutRatioPct).toBeCloseTo(50, 4);
        expect(summary!.annualPayouts).toHaveLength(2);
        expect(summary!.annualPayouts[1].totalAmount).toBe(22);
        expect(summary!.exDividendDate).toBe('2026-12-15');
    });

    it('computes seasonals 12-month stats and multi-year cumulative curves', () => {
        const monthly: Array<{ date: string; close: number }> = [];
        let close = 100;
        for (const year of [2023, 2024, 2025, 2026]) {
            const maxM = year === 2026 ? 6 : 12;
            for (let m = 1; m <= maxM; m++) {
                close *= m === 1 ? 1.05 : 1.01;
                monthly.push({ date: `${year}-${String(m).padStart(2, '0')}-01`, close });
            }
        }
        const seasonals = computeSeasonalsData(monthly);
        expect(seasonals).not.toBeNull();
        expect(seasonals!.monthlyStats).toHaveLength(12);
        expect(seasonals!.monthlyStats[0].avgReturnPct).toBeCloseTo(5, 2);
        expect(seasonals!.monthlyStats[0].winRatePct).toBe(100);
        expect(seasonals!.yearCurves.some((c) => c.isCurrentYear && c.year === 2026)).toBe(true);
    });

    it('parses TradingView scanner data including analyst targets, upcoming earnings, ETF, crypto, and technicals', () => {
        const parsed = parseTradingViewScannerData({
            recommendation_mark: 1.5,
            recommendation_buy: 20,
            recommendation_over: 5,
            recommendation_hold: 3,
            recommendation_under: 0,
            recommendation_sell: 0,
            price_target_average: 185,
            price_target_median: 180,
            price_target_high: 220,
            price_target_low: 140,
            earnings_release_next_date: 1799000000,
            earnings_per_share_forecast_next_fq: 1.25,
            revenue_forecast_next_fq: 42_000_000_000,
            earnings_per_share_fq: 1.12,
            earnings_per_share_forecast_fq: 1.08,
            number_of_employees: 36000,
            'Recommend.All': 0.55,
            'Recommend.MA': 0.7,
            'Recommend.Other': 0.4,
            aum: 500_000_000_000,
            expense_ratio: 0.09,
            circulating_supply: 19_800_000,
            fully_diluted_valuation: 2_000_000_000_000,
            website: 'nvidia.com',
        });

        expect(parsed).not.toBeNull();
        expect(parsed!.analystRating?.totalAnalysts).toBe(28);
        expect(parsed!.analystRating?.consensusLabel).toBe('strong_buy');
        expect(parsed!.analystRating?.targetMean).toBe(185);
        expect(parsed!.upcomingEarnings?.epsEstimate).toBe(1.25);
        expect(parsed!.tvTechnicals['1d']?.summary.label).toBe('strong_buy');
        expect(parsed!.employees).toBe(36000);
        expect(parsed!.etfMetrics?.expenseRatioPct).toBe(0.09);
        expect(parsed!.cryptoMetrics?.circulatingSupply).toBe(19_800_000);
        expect(parsed!.profileMeta.website).toBe('https://nvidia.com');
    });

    it('parses TradingView profile HTML from JSON-LD and embedded fallback fields safely', () => {
        const html = `
            <html><head>
                <script type="application/ld+json">
                {
                    "@type": "Corporation",
                    "description": "Taiwan Semiconductor Manufacturing Company Limited manufactures and sells integrated circuits and semiconductors worldwide.",
                    "url": "https://www.tsmc.com",
                    "foundingDate": "1987-02-21",
                    "address": { "addressLocality": "Hsinchu", "addressCountry": "Taiwan" }
                }
                </script>
                <script>window.__DATA__ = {"ceo":"C. C. Wei"};</script>
            </head></html>
        `;
        const profile = parseTradingViewProfileHtml(html);
        expect(profile?.description).toContain('Taiwan Semiconductor');
        expect(profile?.website).toBe('https://www.tsmc.com');
        expect(profile?.foundedYear).toBe('1987');
        expect(profile?.headquarters).toBe('Hsinchu, Taiwan');
        expect(profile?.ceo).toBe('C. C. Wei');
    });

    it('builds deduplicated related peer lists with bilingual names and sector fallbacks', () => {
        const recs = buildRelatedSymbols(
            '2330.TW',
            'equity',
            { finance: { result: [{ recommendedSymbols: [{ symbol: '2330.TW' }, { symbol: '2454.TW' }] }] } },
            '半導體',
        );
        expect(recs.some((r) => r.symbol === '2330.TW')).toBe(false);
        expect(recs[0].symbol).toBe('2454.TW');
        expect(recs.length).toBeGreaterThanOrEqual(4);
    });
});
