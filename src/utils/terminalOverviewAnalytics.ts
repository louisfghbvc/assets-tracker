import { findCatalogEntryBySymbol, formatBilingualName } from '../data/bilingualStockCatalog';
import {
    buildGroupSummary,
    scoreToRatingLabel,
    type TechnicalRatingLabel,
    type TechnicalSummary,
    type TechnicalTimeframe,
} from './terminalTechnicalRating';

export type PerformancePeriodKey = '1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '3Y' | '5Y' | 'ALL';

export interface PerformanceMetric {
    key: PerformancePeriodKey;
    returnPct: number | null;
}

export interface DividendPayoutPoint {
    date: string;
    timestampSec: number;
    amount: number;
}

export interface AnnualDividendPoint {
    year: string;
    totalAmount: number;
    avgYieldPct: number | null;
    payoutCount: number;
}

export type DividendFrequency = 'monthly' | 'quarterly' | 'semiannual' | 'annual' | 'irregular';

export interface DividendOverviewData {
    dividendYieldPct: number | null;
    trailing12mAmount: number | null;
    payoutRatioPct: number | null;
    frequency: DividendFrequency | null;
    exDividendDate: string | null;
    annualPayouts: AnnualDividendPoint[];
    recentPayouts: DividendPayoutPoint[];
    currency: string;
}

export interface SeasonalMonthStat {
    month: number; // 1..12
    avgReturnPct: number;
    winRatePct: number;
    sampleCount: number;
    positiveCount: number;
}

export interface SeasonalYearCurve {
    year: number;
    isCurrentYear: boolean;
    points: Array<{ month: number; cumulativePct: number }>;
}

export interface SeasonalsOverviewData {
    monthlyStats: SeasonalMonthStat[];
    yearCurves: SeasonalYearCurve[];
    sampleYears: number;
}

export interface AnalystRatingData {
    consensusScore: number | null;
    consensusLabel: TechnicalRatingLabel | null;
    targetMean: number | null;
    targetMedian: number | null;
    targetHigh: number | null;
    targetLow: number | null;
    strongBuy: number;
    buy: number;
    hold: number;
    sell: number;
    strongSell: number;
    totalAnalysts: number;
}

export interface UpcomingEarningsData {
    nextDateMs: number | null;
    epsEstimate: number | null;
    revenueEstimate: number | null;
    lastActualEps: number | null;
    lastForecastEps: number | null;
    lastReleaseDateMs: number | null;
}

export interface EpsPeriodPoint {
    asOfDate: string;
    label: string;
    actualEps: number | null;
    estimateEps: number | null;
    surprisePct: number | null;
    currency: string;
}

export interface CompanyProfileData {
    description?: string;
    sector?: string;
    industry?: string;
    country?: string;
    headquarters?: string;
    ceo?: string;
    foundedYear?: string;
    website?: string;
}

export interface EmployeesOverviewData {
    count: number;
    revenuePerEmployee: number | null;
    netIncomePerEmployee: number | null;
}

export interface EtfOverviewMetrics {
    aum: number | null;
    expenseRatioPct: number | null;
    nav: number | null;
}

export interface CryptoOverviewMetrics {
    marketCap: number | null;
    volume24h: number | null;
    circulatingSupply: number | null;
    totalSupply: number | null;
    maxSupply: number | null;
    fdv: number | null;
}

export interface ExtendedFinancialRatios {
    forwardPe: number | null;
    roePct: number | null;
    roaPct: number | null;
    totalCash: number | null;
    totalDebt: number | null;
    debtToEquity: number | null;
    currentRatio: number | null;
}

export interface RelatedSymbolItem {
    symbol: string;
    name: string;
    market: 'TW' | 'US' | 'Crypto' | 'Index';
}

export interface ParsedTradingViewScanner {
    analystRating: AnalystRatingData | null;
    upcomingEarnings: UpcomingEarningsData | null;
    tvTechnicals: Partial<Record<TechnicalTimeframe, TechnicalSummary>>;
    employees: number | null;
    extendedRatios: Partial<ExtendedFinancialRatios>;
    etfMetrics: EtfOverviewMetrics | null;
    cryptoMetrics: CryptoOverviewMetrics | null;
    perf: Partial<Record<PerformancePeriodKey, number>>;
    dividendYieldPct: number | null;
    payoutRatioPct: number | null;
    marketCap: number | null;
    profileMeta: Partial<CompanyProfileData>;
}

export const TV_SCANNER_FIELDS = [
    'name',
    'description',
    'close',
    'market_cap_basic',
    'dividend_yield_recent',
    'dividend_payout_ratio_ttm',
    'price_earnings_ttm',
    'price_earnings_forward_fy',
    'return_on_equity',
    'return_on_assets',
    'debt_to_equity',
    'current_ratio',
    'number_of_employees',
    'sector',
    'industry',
    'country',
    'website',
    'Perf.W',
    'Perf.1M',
    'Perf.3M',
    'Perf.6M',
    'Perf.YTD',
    'Perf.Y',
    'Perf.3Y',
    'Perf.5Y',
    'Perf.All',
    'Recommend.All',
    'Recommend.MA',
    'Recommend.Other',
    'Recommend.All|15',
    'Recommend.MA|15',
    'Recommend.Other|15',
    'Recommend.All|60',
    'Recommend.MA|60',
    'Recommend.Other|60',
    'Recommend.All|1W',
    'Recommend.MA|1W',
    'Recommend.Other|1W',
    'Recommend.All|1M',
    'Recommend.MA|1M',
    'Recommend.Other|1M',
    'recommendation_mark',
    'recommendation_buy',
    'recommendation_over',
    'recommendation_hold',
    'recommendation_under',
    'recommendation_sell',
    'recommendation_total',
    'price_target_1y',
    'price_target_average',
    'price_target_median',
    'price_target_high',
    'price_target_low',
    'earnings_release_next_date',
    'earnings_per_share_forecast_next_fq',
    'revenue_forecast_next_fq',
    'earnings_release_date',
    'earnings_per_share_fq',
    'earnings_per_share_forecast_fq',
    'aum',
    'expense_ratio',
    'nav',
    'crypto_total_rank',
    '24h_vol|5',
    'circulating_supply',
    'total_supply',
    'max_supply',
    'fully_diluted_valuation',
].join(',');

function finiteOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function nonNegativeOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function cleanString(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return trimmed || undefined;
}

function sanitizeHttpUrl(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) {
        return `https://${trimmed}`;
    }
    return undefined;
}

function unixToMs(value: unknown): number | null {
    const num = finiteOrNull(value);
    if (num === null || num <= 0) return null;
    return num < 1e12 ? num * 1000 : num;
}

function findCloseOnOrBefore(
    series: Array<{ date: string; close: number }>,
    targetDateStr: string,
): number | null {
    let candidate: number | null = null;
    for (const pt of series) {
        if (pt.date <= targetDateStr) {
            if (typeof pt.close === 'number' && Number.isFinite(pt.close) && pt.close > 0) {
                candidate = pt.close;
            }
        } else {
            break;
        }
    }
    return candidate;
}

function shiftDaysIso(dateStr: string, daysDelta: number): string {
    const ms = Date.parse(`${dateStr}T00:00:00Z`);
    if (!Number.isFinite(ms)) return dateStr;
    return new Date(ms + daysDelta * 86_400_000).toISOString().slice(0, 10);
}

const PERF_ORDER: PerformancePeriodKey[] = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'ALL'];

export function computePerformanceMetrics(
    dailySeries: Array<{ date: string; close: number }>,
    monthlySeries: Array<{ date: string; close: number }>,
    currentPrice: number | null,
    tvPerf?: Partial<Record<PerformancePeriodKey, number>>,
): PerformanceMetric[] {
    const cleanDaily = [...dailySeries]
        .filter((p) => p?.date && Number.isFinite(p.close) && p.close > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
    const cleanMonthly = [...monthlySeries]
        .filter((p) => p?.date && Number.isFinite(p.close) && p.close > 0)
        .sort((a, b) => a.date.localeCompare(b.date));

    const latestDaily = cleanDaily[cleanDaily.length - 1];
    const latestMonthly = cleanMonthly[cleanMonthly.length - 1];
    const refDate = latestDaily?.date || latestMonthly?.date || '';
    const refPrice = positiveOrNull(currentPrice) ?? latestDaily?.close ?? latestMonthly?.close ?? null;

    const pctFrom = (baseClose: number | null): number | null => {
        if (refPrice === null || baseClose === null || baseClose <= 0) return null;
        const pct = ((refPrice - baseClose) / baseClose) * 100;
        return Number.isFinite(pct) ? pct : null;
    };

    const ytdBaseDate = refDate ? `${Number(refDate.slice(0, 4)) - 1}-12-31` : '';
    const computed: Partial<Record<PerformancePeriodKey, number | null>> = {};

    if (refDate && refPrice !== null) {
        if (cleanDaily.length >= 6) {
            computed['1W'] = pctFrom(cleanDaily[cleanDaily.length - 6].close);
        } else {
            computed['1W'] = pctFrom(findCloseOnOrBefore(cleanDaily, shiftDaysIso(refDate, -7)));
        }
        computed['1M'] = pctFrom(findCloseOnOrBefore(cleanDaily, shiftDaysIso(refDate, -30)) ?? findCloseOnOrBefore(cleanMonthly, shiftDaysIso(refDate, -30)));
        computed['3M'] = pctFrom(findCloseOnOrBefore(cleanDaily, shiftDaysIso(refDate, -90)) ?? findCloseOnOrBefore(cleanMonthly, shiftDaysIso(refDate, -90)));
        computed['6M'] = pctFrom(findCloseOnOrBefore(cleanDaily, shiftDaysIso(refDate, -180)) ?? findCloseOnOrBefore(cleanMonthly, shiftDaysIso(refDate, -180)));
        computed.YTD = pctFrom(findCloseOnOrBefore(cleanDaily, ytdBaseDate) ?? findCloseOnOrBefore(cleanMonthly, ytdBaseDate));
        computed['1Y'] = pctFrom(findCloseOnOrBefore(cleanDaily, shiftDaysIso(refDate, -365)) ?? findCloseOnOrBefore(cleanMonthly, shiftDaysIso(refDate, -365)));
        computed['3Y'] = pctFrom(findCloseOnOrBefore(cleanDaily, shiftDaysIso(refDate, -3 * 365)) ?? findCloseOnOrBefore(cleanMonthly, shiftDaysIso(refDate, -3 * 365)));
        computed['5Y'] = pctFrom(findCloseOnOrBefore(cleanDaily, shiftDaysIso(refDate, -5 * 365)) ?? findCloseOnOrBefore(cleanMonthly, shiftDaysIso(refDate, -5 * 365)));

        const earliestMonthly = cleanMonthly[0]?.close ?? null;
        const earliestDaily = cleanDaily[0]?.close ?? null;
        computed.ALL = pctFrom(earliestMonthly ?? earliestDaily);
    }

    return PERF_ORDER.map((key) => ({
        key,
        returnPct: finiteOrNull(computed[key]) ?? finiteOrNull(tvPerf?.[key]) ?? null,
    }));
}

function inferDividendFrequency(payoutsAsc: DividendPayoutPoint[]): DividendFrequency | null {
    if (payoutsAsc.length < 2) return null;
    const recent = payoutsAsc.slice(-8);
    const gaps: number[] = [];
    for (let i = 1; i < recent.length; i++) {
        const diffDays = (recent[i].timestampSec - recent[i - 1].timestampSec) / 86_400;
        if (diffDays > 5) gaps.push(diffDays);
    }
    if (gaps.length === 0) return null;
    gaps.sort((a, b) => a - b);
    const medianGap = gaps[Math.floor(gaps.length / 2)];
    if (medianGap <= 45) return 'monthly';
    if (medianGap <= 115) return 'quarterly';
    if (medianGap <= 220) return 'semiannual';
    if (medianGap <= 410) return 'annual';
    return 'irregular';
}

export function computeDividendSummary(
    rawPayouts: DividendPayoutPoint[],
    priceSeries: Array<{ date: string; close: number }>,
    currentPrice: number | null,
    trailingEps: number | null,
    currency: string,
    options?: {
        dividendYieldPct?: number | null;
        payoutRatioPct?: number | null;
        nowSec?: number;
    },
): DividendOverviewData | null {
    const deduped = new Map<string, DividendPayoutPoint>();
    for (const p of rawPayouts) {
        if (!p?.date || !Number.isFinite(p.amount) || p.amount <= 0 || !Number.isFinite(p.timestampSec)) continue;
        deduped.set(p.date, { date: p.date, timestampSec: p.timestampSec, amount: p.amount });
    }
    const sortedAsc = Array.from(deduped.values()).sort((a, b) => a.timestampSec - b.timestampSec);

    const extYield = finiteOrNull(options?.dividendYieldPct);
    if (sortedAsc.length === 0 && extYield === null) {
        return null;
    }

    const nowSec = options?.nowSec ?? (
        sortedAsc.length > 0
            ? Math.max(Math.floor(Date.now() / 1000), sortedAsc[sortedAsc.length - 1].timestampSec)
            : Math.floor(Date.now() / 1000)
    );
    const cutoff12m = nowSec - 365 * 86_400;
    const ttmSum = sortedAsc
        .filter((p) => p.timestampSec >= cutoff12m && p.timestampSec <= nowSec + 86_400)
        .reduce((sum, p) => sum + p.amount, 0);
    const trailing12mAmount = ttmSum > 0 ? ttmSum : null;

    const cleanPrices = [...priceSeries]
        .filter((p) => p?.date && Number.isFinite(p.close) && p.close > 0)
        .sort((a, b) => a.date.localeCompare(b.date));

    const yearBuckets = new Map<string, { total: number; count: number; closeSum: number; closeCount: number }>();
    for (const p of sortedAsc) {
        const year = p.date.slice(0, 4);
        const existing = yearBuckets.get(year) ?? { total: 0, count: 0, closeSum: 0, closeCount: 0 };
        existing.total += p.amount;
        existing.count += 1;
        const nearClose = findCloseOnOrBefore(cleanPrices, p.date);
        if (nearClose !== null && nearClose > 0) {
            existing.closeSum += nearClose;
            existing.closeCount += 1;
        }
        yearBuckets.set(year, existing);
    }

    const annualPayouts: AnnualDividendPoint[] = Array.from(yearBuckets.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-8)
        .map(([year, bucket]) => {
            const avgClose = bucket.closeCount > 0 ? bucket.closeSum / bucket.closeCount : null;
            const avgYieldPct = avgClose !== null && avgClose > 0
                ? (bucket.total / avgClose) * 100
                : null;
            return {
                year,
                totalAmount: bucket.total,
                avgYieldPct: finiteOrNull(avgYieldPct),
                payoutCount: bucket.count,
            };
        });

    const computedYield = trailing12mAmount !== null && currentPrice !== null && currentPrice > 0
        ? (trailing12mAmount / currentPrice) * 100
        : null;
    const dividendYieldPct = extYield ?? finiteOrNull(computedYield);

    const extPayoutRatio = finiteOrNull(options?.payoutRatioPct);
    const computedPayoutRatio =
        trailing12mAmount !== null
        && trailingEps !== null
        && trailingEps > 0
        && Number.isFinite((trailing12mAmount / trailingEps) * 100)
            ? (trailing12mAmount / trailingEps) * 100
            : null;
    const payoutRatioPct = extPayoutRatio ?? (computedPayoutRatio !== null && computedPayoutRatio <= 500 ? computedPayoutRatio : null);

    const recentPayouts = [...sortedAsc].reverse().slice(0, 8);
    const exDividendDate = recentPayouts[0]?.date ?? null;

    return {
        dividendYieldPct,
        trailing12mAmount,
        payoutRatioPct,
        frequency: inferDividendFrequency(sortedAsc),
        exDividendDate,
        annualPayouts,
        recentPayouts,
        currency,
    };
}

export function computeSeasonalsData(
    monthlySeries: Array<{ date: string; close: number }>,
): SeasonalsOverviewData | null {
    if (!Array.isArray(monthlySeries)) return null;
    const byYearMonth = new Map<string, number>();
    const clean = [...monthlySeries]
        .filter((p) => p?.date && /^\d{4}-\d{2}/.test(p.date) && Number.isFinite(p.close) && p.close > 0)
        .sort((a, b) => a.date.localeCompare(b.date));

    for (const pt of clean) {
        byYearMonth.set(pt.date.slice(0, 7), pt.close);
    }

    const sortedKeys = Array.from(byYearMonth.keys()).sort((a, b) => a.localeCompare(b));
    if (sortedKeys.length < 18) return null;

    const latestKey = sortedKeys[sortedKeys.length - 1];
    const currentYear = Number(latestKey.slice(0, 4));
    const yearsSet = new Set<number>();
    const monthReturns = new Map<number, number[]>();
    for (let m = 1; m <= 12; m++) monthReturns.set(m, []);

    const perYearByMonth = new Map<number, Map<number, number>>();
    for (const ym of sortedKeys) {
        const y = Number(ym.slice(0, 4));
        const m = Number(ym.slice(5, 7));
        const close = byYearMonth.get(ym)!;
        if (!perYearByMonth.has(y)) perYearByMonth.set(y, new Map());
        perYearByMonth.get(y)!.set(m, close);
    }

    const completedYears = Array.from(perYearByMonth.keys())
        .filter((y) => y < currentYear)
        .sort((a, b) => a - b)
        .slice(-10);

    for (const year of completedYears) {
        const ymMap = perYearByMonth.get(year)!;
        for (let m = 1; m <= 12; m++) {
            const currClose = ymMap.get(m);
            const prevClose = m === 1
                ? perYearByMonth.get(year - 1)?.get(12)
                : ymMap.get(m - 1);
            if (currClose !== undefined && prevClose !== undefined && prevClose > 0) {
                const ret = ((currClose - prevClose) / prevClose) * 100;
                if (Number.isFinite(ret)) {
                    monthReturns.get(m)!.push(ret);
                    yearsSet.add(year);
                }
            }
        }
    }

    // Fallback to all years including current year if fewer than 2 completed years exist
    if (yearsSet.size === 0) {
        const allYears = Array.from(perYearByMonth.keys()).sort((a, b) => a - b);
        for (const year of allYears) {
            const ymMap = perYearByMonth.get(year)!;
            for (let m = 1; m <= 12; m++) {
                const currClose = ymMap.get(m);
                const prevClose = m === 1
                    ? perYearByMonth.get(year - 1)?.get(12)
                    : ymMap.get(m - 1);
                if (currClose !== undefined && prevClose !== undefined && prevClose > 0) {
                    const ret = ((currClose - prevClose) / prevClose) * 100;
                    if (Number.isFinite(ret)) {
                        monthReturns.get(m)!.push(ret);
                        yearsSet.add(year);
                    }
                }
            }
        }
    }

    const monthlyStats: SeasonalMonthStat[] = [];
    let hasAnyStat = false;
    for (let m = 1; m <= 12; m++) {
        const list = monthReturns.get(m)!;
        if (list.length === 0) {
            monthlyStats.push({ month: m, avgReturnPct: 0, winRatePct: 0, sampleCount: 0, positiveCount: 0 });
            continue;
        }
        hasAnyStat = true;
        const avg = list.reduce((s, v) => s + v, 0) / list.length;
        const pos = list.filter((v) => v > 0).length;
        monthlyStats.push({
            month: m,
            avgReturnPct: Number.isFinite(avg) ? avg : 0,
            winRatePct: (pos / list.length) * 100,
            sampleCount: list.length,
            positiveCount: pos,
        });
    }
    if (!hasAnyStat) return null;

    const curveYears = [...completedYears.slice(-3), currentYear];
    const uniqueCurveYears = Array.from(new Set(curveYears)).sort((a, b) => a - b);
    const yearCurves: SeasonalYearCurve[] = [];

    for (const year of uniqueCurveYears) {
        const ymMap = perYearByMonth.get(year);
        if (!ymMap) continue;
        const base = perYearByMonth.get(year - 1)?.get(12) ?? ymMap.get(1);
        if (!base || base <= 0) continue;

        const points: Array<{ month: number; cumulativePct: number }> = [];
        for (let m = 1; m <= 12; m++) {
            const close = ymMap.get(m);
            if (close === undefined) continue;
            const cum = ((close - base) / base) * 100;
            if (Number.isFinite(cum)) {
                points.push({ month: m, cumulativePct: cum });
            }
        }
        if (points.length >= 2) {
            yearCurves.push({
                year,
                isCurrentYear: year === currentYear,
                points,
            });
        }
    }

    return {
        monthlyStats,
        yearCurves,
        sampleYears: yearsSet.size,
    };
}

function buildTvTechSummary(
    timeframe: TechnicalTimeframe,
    allScore: unknown,
    maScore: unknown,
    oscScore: unknown,
): TechnicalSummary | null {
    const sAll = finiteOrNull(allScore);
    const sMa = finiteOrNull(maScore);
    const sOsc = finiteOrNull(oscScore);
    if (sAll === null && sMa === null && sOsc === null) return null;

    const resolvedAll = sAll ?? (
        sMa !== null && sOsc !== null
            ? (sMa + sOsc) / 2
            : (sMa ?? sOsc ?? 0)
    );
    const osc = buildGroupSummary([], sOsc ?? resolvedAll);
    const ma = buildGroupSummary([], sMa ?? resolvedAll);
    const summary = buildGroupSummary([], resolvedAll);

    return {
        timeframe,
        summary,
        oscillators: osc,
        movingAverages: ma,
        source: 'tradingview',
    };
}

export function parseTradingViewScannerData(json: any): ParsedTradingViewScanner | null {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return null;

    // Analyst Rating & Price Target
    const strongBuy = nonNegativeOrNull(json.recommendation_buy) ?? 0;
    const buy = nonNegativeOrNull(json.recommendation_over) ?? 0;
    const hold = nonNegativeOrNull(json.recommendation_hold) ?? 0;
    const sell = nonNegativeOrNull(json.recommendation_under) ?? 0;
    const strongSell = nonNegativeOrNull(json.recommendation_sell) ?? 0;
    const sumCount = strongBuy + buy + hold + sell + strongSell;
    const reportedTotal = nonNegativeOrNull(json.recommendation_total) ?? 0;
    const totalAnalysts = sumCount > 0 ? sumCount : reportedTotal;

    const targetMean = positiveOrNull(json.price_target_average) ?? positiveOrNull(json.price_target_1y);
    const targetMedian = positiveOrNull(json.price_target_median);
    const targetHigh = positiveOrNull(json.price_target_high);
    const targetLow = positiveOrNull(json.price_target_low);
    const markRaw = finiteOrNull(json.recommendation_mark);
    // TradingView recommendation_mark is typically 1 (strong buy) to 5 (strong sell)
    const consensusScore = markRaw !== null
        ? Math.max(-1, Math.min(1, (3 - markRaw) / 2))
        : (totalAnalysts > 0 && sumCount > 0
            ? (strongBuy * 1 + buy * 0.5 + sell * -0.5 + strongSell * -1) / sumCount
            : null);

    const hasForecast = totalAnalysts > 0 || targetMean !== null || targetHigh !== null || targetLow !== null;
    const analystRating: AnalystRatingData | null = hasForecast
        ? {
            consensusScore,
            consensusLabel: consensusScore !== null ? scoreToRatingLabel(consensusScore) : null,
            targetMean,
            targetMedian,
            targetHigh,
            targetLow,
            strongBuy,
            buy,
            hold,
            sell,
            strongSell,
            totalAnalysts,
        }
        : null;

    // Upcoming Earnings
    const nextDateMs = unixToMs(json.earnings_release_next_date);
    const epsEstimate = finiteOrNull(json.earnings_per_share_forecast_next_fq);
    const revenueEstimate = finiteOrNull(json.revenue_forecast_next_fq);
    const lastActualEps = finiteOrNull(json.earnings_per_share_fq);
    const lastForecastEps = finiteOrNull(json.earnings_per_share_forecast_fq);
    const lastReleaseDateMs = unixToMs(json.earnings_release_date);

    const upcomingEarnings: UpcomingEarningsData | null =
        nextDateMs !== null || epsEstimate !== null || revenueEstimate !== null || lastActualEps !== null
            ? {
                nextDateMs,
                epsEstimate,
                revenueEstimate,
                lastActualEps,
                lastForecastEps,
                lastReleaseDateMs,
            }
            : null;

    // TradingView Native Technical Ratings
    const tvTechnicals: Partial<Record<TechnicalTimeframe, TechnicalSummary>> = {};
    const tfMap: Array<{ tf: TechnicalTimeframe; suffix: string }> = [
        { tf: '15m', suffix: '|15' },
        { tf: '60m', suffix: '|60' },
        { tf: '1d', suffix: '' },
        { tf: '1wk', suffix: '|1W' },
        { tf: '1mo', suffix: '|1M' },
    ];
    for (const { tf, suffix } of tfMap) {
        const parsed = buildTvTechSummary(
            tf,
            json[`Recommend.All${suffix}`],
            json[`Recommend.MA${suffix}`],
            json[`Recommend.Other${suffix}`],
        );
        if (parsed) {
            tvTechnicals[tf] = parsed;
        }
    }

    // Performance
    const perf: Partial<Record<PerformancePeriodKey, number>> = {};
    const perfKeys: Array<[PerformancePeriodKey, string]> = [
        ['1W', 'Perf.W'],
        ['1M', 'Perf.1M'],
        ['3M', 'Perf.3M'],
        ['6M', 'Perf.6M'],
        ['YTD', 'Perf.YTD'],
        ['1Y', 'Perf.Y'],
        ['3Y', 'Perf.3Y'],
        ['5Y', 'Perf.5Y'],
        ['ALL', 'Perf.All'],
    ];
    for (const [key, field] of perfKeys) {
        const val = finiteOrNull(json[field]);
        if (val !== null) perf[key] = val;
    }

    // Extended ratios
    const extendedRatios: Partial<ExtendedFinancialRatios> = {};
    const fwdPe = positiveOrNull(json.price_earnings_forward_fy);
    const roe = finiteOrNull(json.return_on_equity);
    const roa = finiteOrNull(json.return_on_assets);
    const dte = finiteOrNull(json.debt_to_equity);
    const currRatio = positiveOrNull(json.current_ratio);
    if (fwdPe !== null) extendedRatios.forwardPe = fwdPe;
    if (roe !== null) extendedRatios.roePct = roe;
    if (roa !== null) extendedRatios.roaPct = roa;
    if (dte !== null) extendedRatios.debtToEquity = dte;
    if (currRatio !== null) extendedRatios.currentRatio = currRatio;

    // ETF metrics
    const aum = positiveOrNull(json.aum);
    const expenseRatioPct = nonNegativeOrNull(json.expense_ratio);
    const nav = positiveOrNull(json.nav);
    const etfMetrics: EtfOverviewMetrics | null =
        aum !== null || expenseRatioPct !== null || nav !== null
            ? { aum, expenseRatioPct, nav }
            : null;

    // Crypto metrics
    const circulatingSupply = positiveOrNull(json.circulating_supply);
    const totalSupply = positiveOrNull(json.total_supply);
    const maxSupply = positiveOrNull(json.max_supply);
    const fdv = positiveOrNull(json.fully_diluted_valuation);
    const volume24h = positiveOrNull(json['24h_vol|5']);
    const marketCap = positiveOrNull(json.market_cap_basic);
    const cryptoMetrics: CryptoOverviewMetrics | null =
        circulatingSupply !== null || totalSupply !== null || maxSupply !== null || fdv !== null || volume24h !== null
            ? {
                marketCap,
                volume24h,
                circulatingSupply,
                totalSupply,
                maxSupply,
                fdv,
            }
            : null;

    const employees = positiveOrNull(json.number_of_employees);

    const profileMeta: Partial<CompanyProfileData> = {};
    const sector = cleanString(json.sector);
    const industry = cleanString(json.industry);
    const country = cleanString(json.country);
    const website = sanitizeHttpUrl(json.website);
    if (sector) profileMeta.sector = sector;
    if (industry) profileMeta.industry = industry;
    if (country) profileMeta.country = country;
    if (website) profileMeta.website = website;

    return {
        analystRating,
        upcomingEarnings,
        tvTechnicals,
        employees: employees !== null ? Math.round(employees) : null,
        extendedRatios,
        etfMetrics,
        cryptoMetrics,
        perf,
        dividendYieldPct: finiteOrNull(json.dividend_yield_recent),
        payoutRatioPct: finiteOrNull(json.dividend_payout_ratio_ttm),
        marketCap,
        profileMeta,
    };
}

function unescapeJsonText(raw: string): string {
    return raw
        .replace(/\\"/g, '"')
        .replace(/\\n/g, ' ')
        .replace(/\\t/g, ' ')
        .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\\\/g, '\\');
}

function extractJsonStringField(html: string, fieldName: string): string | undefined {
    const regex = new RegExp(`"${fieldName}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`);
    const match = regex.exec(html);
    if (!match?.[1]) return undefined;
    return cleanString(unescapeJsonText(match[1]));
}

export function parseTradingViewProfileHtml(html: string): Partial<CompanyProfileData> | null {
    if (!html || typeof html !== 'string') return null;

    const profile: Partial<CompanyProfileData> = {};

    // Try JSON-LD Corporation/Organization blocks first
    const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let ldMatch: RegExpExecArray | null;
    while ((ldMatch = ldRegex.exec(html)) !== null) {
        try {
            const parsed = JSON.parse(ldMatch[1]);
            const list = Array.isArray(parsed) ? parsed : [parsed];
            for (const node of list) {
                if (!node || typeof node !== 'object') continue;
                const nodeType = String(node['@type'] || '');
                if (!/Corporation|Organization/i.test(nodeType)) continue;
                if (!profile.description) {
                    const desc = cleanString(node.description);
                    if (desc && desc.length >= 20) profile.description = desc.slice(0, 800);
                }
                if (!profile.website) profile.website = sanitizeHttpUrl(node.url || node.sameAs);
                if (!profile.foundedYear && node.foundingDate) {
                    const year = String(node.foundingDate).match(/\b(18|19|20)\d{2}\b/)?.[0];
                    if (year) profile.foundedYear = year;
                }
                if (!profile.ceo && node.founder) {
                    const ceoName = typeof node.founder === 'string'
                        ? node.founder
                        : node.founder?.name;
                    profile.ceo = cleanString(ceoName);
                }
                if (!profile.headquarters && node.address) {
                    const addr = node.address;
                    const parts = typeof addr === 'string'
                        ? [addr]
                        : [addr?.addressLocality, addr?.addressRegion, addr?.addressCountry]
                            .map((s) => cleanString(s))
                            .filter(Boolean);
                    if (parts.length > 0) profile.headquarters = parts.join(', ');
                }
            }
        } catch {
            // Skip malformed JSON-LD blocks
        }
    }

    // Fallback to TradingView embedded SSR JSON strings
    if (!profile.description) {
        const desc = extractJsonStringField(html, 'business_description')
            ?? extractJsonStringField(html, 'long_description')
            ?? extractJsonStringField(html, 'company_description');
        if (desc && desc.length >= 20) {
            profile.description = desc.slice(0, 800);
        }
    }
    if (!profile.ceo) {
        profile.ceo = extractJsonStringField(html, 'ceo');
    }
    if (!profile.headquarters) {
        profile.headquarters = extractJsonStringField(html, 'headquarters');
    }
    if (!profile.foundedYear) {
        const foundedRaw = extractJsonStringField(html, 'founded')
            ?? html.match(/"founded"\s*:\s*((?:18|19|20)\d{2})\b/)?.[1];
        if (foundedRaw) {
            const year = foundedRaw.match(/\b(18|19|20)\d{2}\b/)?.[0];
            if (year) profile.foundedYear = year;
        }
    }
    if (!profile.website) {
        profile.website = sanitizeHttpUrl(extractJsonStringField(html, 'website'));
    }

    // Final meta description fallback
    if (!profile.description) {
        const metaMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']{30,})["']/i)
            ?? html.match(/<meta[^>]*content=["']([^"']{30,})["'][^>]*name=["']description["']/i);
        if (metaMatch?.[1]) {
            const cleaned = cleanString(metaMatch[1]);
            if (cleaned) profile.description = cleaned.slice(0, 800);
        }
    }

    return Object.keys(profile).length > 0 ? profile : null;
}

function inferPeerMarket(sym: string): 'TW' | 'US' | 'Crypto' | 'Index' {
    const upper = sym.toUpperCase();
    if (upper.startsWith('^')) return 'Index';
    if (upper.endsWith('.TW') || upper.endsWith('.TWO')) return 'TW';
    if (upper.endsWith('-USD') || upper.endsWith('-USDT')) return 'Crypto';
    return 'US';
}

const CURATED_FALLBACK_PEERS: Record<'tw-semi' | 'tw-finance' | 'tw-etf' | 'tw-default' | 'us-semi' | 'us-etf' | 'us-default' | 'crypto' | 'index', string[]> = {
    'tw-semi': ['2454.TW', '2303.TW', '3711.TW', '2379.TW', '3034.TW', '2317.TW'],
    'tw-finance': ['2881.TW', '2882.TW', '2891.TW', '2886.TW', '2884.TW', '2892.TW'],
    'tw-etf': ['0050.TW', '006208.TW', '0056.TW', '00878.TW', '00919.TW', '00713.TW'],
    'tw-default': ['2330.TW', '2317.TW', '2454.TW', '2308.TW', '2881.TW', '0050.TW'],
    'us-semi': ['NVDA', 'AMD', 'AVGO', 'TSM', 'INTC', 'QCOM', 'MU'],
    'us-etf': ['SPY', 'QQQ', 'VOO', 'VTI', 'SMH', 'SOXX'],
    'us-default': ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA'],
    crypto: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'BNB-USD', 'XRP-USD', 'ADA-USD'],
    index: ['^GSPC', '^IXIC', '^DJI', '^SOX', '^TWII', '^VIX'],
};

function selectFallbackBucket(
    sym: string,
    assetKind: 'equity' | 'etf' | 'index' | 'crypto',
    sector?: string,
): string[] {
    const market = inferPeerMarket(sym);
    if (assetKind === 'crypto' || market === 'Crypto') return CURATED_FALLBACK_PEERS.crypto;
    if (assetKind === 'index' || market === 'Index') return CURATED_FALLBACK_PEERS.index;
    const sec = (sector || '').toLowerCase();
    if (market === 'TW') {
        if (assetKind === 'etf' || /^00\d{2,4}/.test(sym)) return CURATED_FALLBACK_PEERS['tw-etf'];
        if (sec.includes('semi') || sec.includes('半導體') || sec.includes('tech') || sec.includes('科技') || ['2330.TW', '2454.TW', '2303.TW', '3711.TW'].includes(sym)) {
            return CURATED_FALLBACK_PEERS['tw-semi'];
        }
        if (sec.includes('finan') || sec.includes('金融') || /^28\d{2}/.test(sym)) {
            return CURATED_FALLBACK_PEERS['tw-finance'];
        }
        return CURATED_FALLBACK_PEERS['tw-default'];
    }
    if (assetKind === 'etf') return CURATED_FALLBACK_PEERS['us-etf'];
    if (sec.includes('semi') || sec.includes('半導體') || ['NVDA', 'AMD', 'AVGO', 'TSM', 'INTC', 'QCOM', 'MU'].includes(sym)) {
        return CURATED_FALLBACK_PEERS['us-semi'];
    }
    return CURATED_FALLBACK_PEERS['us-default'];
}

export function buildRelatedSymbols(
    rawSymbol: string,
    assetKind: 'equity' | 'etf' | 'index' | 'crypto',
    yahooRecsJson: any,
    sector?: string,
): RelatedSymbolItem[] {
    const selfSym = rawSymbol.trim().toUpperCase();
    const candidates: string[] = [];
    const seen = new Set<string>([selfSym]);

    const recList = yahooRecsJson?.finance?.result?.[0]?.recommendedSymbols;
    if (Array.isArray(recList)) {
        for (const item of recList) {
            const sym = typeof item?.symbol === 'string' ? item.symbol.trim().toUpperCase() : '';
            if (!sym || seen.has(sym)) continue;
            seen.add(sym);
            candidates.push(sym);
            if (candidates.length >= 8) break;
        }
    }

    if (candidates.length < 4) {
        const fallback = selectFallbackBucket(selfSym, assetKind, sector);
        for (const sym of fallback) {
            if (seen.has(sym)) continue;
            seen.add(sym);
            candidates.push(sym);
            if (candidates.length >= 6) break;
        }
    }

    return candidates.map((symbol) => {
        const entry = findCatalogEntryBySymbol(symbol);
        return {
            symbol,
            name: entry ? formatBilingualName(entry) : symbol,
            market: inferPeerMarket(symbol),
        };
    });
}
