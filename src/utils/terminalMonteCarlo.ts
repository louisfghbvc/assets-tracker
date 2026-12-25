// Derived from ricky5932TW/market-terminal (MIT License):
// pure client-side deterministic Geometric Brownian Motion (GBM) Monte Carlo simulation.
import type { TerminalCandle } from '../services/terminalData';

export const MC_HORIZONS = [10, 20, 30, 60, 90] as const;
export type McHorizonDays = (typeof MC_HORIZONS)[number];

export const MC_VOL_WINDOWS = [20, 60] as const;
export type McVolWindow = (typeof MC_VOL_WINDOWS)[number];

export const MC_PATH_COUNTS = [500, 1000, 2000] as const;
export type McPathCount = (typeof MC_PATH_COUNTS)[number];

export const MC_MIN_DAILY_VOL = 0.004;
export const MC_MAX_DAILY_VOL = 0.15;
export const MC_MIN_BARS = 10;
export const MC_HISTOGRAM_BINS = 14;
const MC_DRIFT_CLAMP = 0.003;

export interface MonteCarloParams {
    horizonDays: McHorizonDays;
    volWindow: McVolWindow;
    pathCount: McPathCount;
    seed?: number;
}

export interface MonteCarloQuantiles {
    p10: number;
    p25: number;
    p50: number;
    p75: number;
    p90: number;
}

export interface MonteCarloFanPoint extends MonteCarloQuantiles {
    day: number;
}

export interface MonteCarloHistogramBin {
    fromPrice: number;
    toPrice: number;
    midPrice: number;
    count: number;
    pct: number;
}

export interface MonteCarloResult {
    valid: boolean;
    error: 'insufficient_data' | 'invalid_price' | null;
    currentPrice: number | null;
    horizonDays: McHorizonDays;
    volWindow: McVolWindow;
    effectiveVolWindow: number;
    pathCount: McPathCount;
    seed: number;
    dailyDrift: number;
    dailyVol: number;
    annualizedVolPct: number;
    volFloorApplied: boolean;
    quantiles: MonteCarloQuantiles | null;
    returnPct: MonteCarloQuantiles | null;
    probAboveCurrentPct: number | null;
    fanPath: MonteCarloFanPoint[];
    histogram: MonteCarloHistogramBin[];
}

export function deriveMonteCarloSeed(symbol: string, params: MonteCarloParams): number {
    if (typeof params.seed === 'number' && Number.isFinite(params.seed)) {
        return (Math.floor(params.seed) >>> 0) || 1;
    }
    const input = `${symbol.trim().toUpperCase()}|${params.horizonDays}|${params.volWindow}|${params.pathCount}`;
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0) || 1;
}

function createMulberry32(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function sampleStandardNormal(rand: () => number): number {
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function quantileFromSorted(sorted: Float64Array, q: number): number {
    const n = sorted.length;
    if (n === 0) return 0;
    if (n === 1) return sorted[0];
    const pos = Math.max(0, Math.min(1, q)) * (n - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(n - 1, lo + 1);
    const frac = pos - lo;
    return sorted[lo] + (sorted[hi] - sorted[lo]) * frac;
}

function buildHistogram(sortedFinal: Float64Array, binCount: number): MonteCarloHistogramBin[] {
    const n = sortedFinal.length;
    if (n === 0) return [];

    let lo = quantileFromSorted(sortedFinal, 0.02);
    let hi = quantileFromSorted(sortedFinal, 0.98);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
        lo = sortedFinal[0];
        hi = sortedFinal[n - 1];
    }
    if (hi <= lo) {
        const pad = Math.max(0.01, Math.abs(lo) * 0.02);
        lo -= pad;
        hi += pad;
    }

    const width = (hi - lo) / binCount;
    const counts = new Uint32Array(binCount);
    for (let i = 0; i < n; i++) {
        const price = sortedFinal[i];
        const rawIdx = Math.floor((price - lo) / width);
        const idx = rawIdx < 0 ? 0 : rawIdx >= binCount ? binCount - 1 : rawIdx;
        counts[idx] += 1;
    }

    const bins: MonteCarloHistogramBin[] = [];
    for (let i = 0; i < binCount; i++) {
        const fromPrice = lo + i * width;
        const toPrice = lo + (i + 1) * width;
        bins.push({
            fromPrice,
            toPrice,
            midPrice: (fromPrice + toPrice) / 2,
            count: counts[i],
            pct: (counts[i] / n) * 100,
        });
    }
    return bins;
}

function makeInvalidResult(
    error: 'insufficient_data' | 'invalid_price',
    params: MonteCarloParams,
    seed: number,
    currentPrice: number | null = null,
): MonteCarloResult {
    return {
        valid: false,
        error,
        currentPrice,
        horizonDays: params.horizonDays,
        volWindow: params.volWindow,
        effectiveVolWindow: 0,
        pathCount: params.pathCount,
        seed,
        dailyDrift: 0,
        dailyVol: 0,
        annualizedVolPct: 0,
        volFloorApplied: false,
        quantiles: null,
        returnPct: null,
        probAboveCurrentPct: null,
        fanPath: [],
        histogram: [],
    };
}

export function runMonteCarloSimulation(
    dailyBars: TerminalCandle[],
    symbol: string,
    params: MonteCarloParams,
    currentPriceOverride?: number | null,
): MonteCarloResult {
    const seed = deriveMonteCarloSeed(symbol, params);
    const closes: number[] = [];
    if (Array.isArray(dailyBars)) {
        for (const bar of dailyBars) {
            if (bar && typeof bar.close === 'number' && Number.isFinite(bar.close) && bar.close > 0) {
                closes.push(bar.close);
            }
        }
    }

    if (closes.length < MC_MIN_BARS) {
        return makeInvalidResult('insufficient_data', params, seed);
    }

    const startPrice =
        typeof currentPriceOverride === 'number' && Number.isFinite(currentPriceOverride) && currentPriceOverride > 0
            ? currentPriceOverride
            : closes[closes.length - 1];

    if (!Number.isFinite(startPrice) || startPrice <= 0) {
        return makeInvalidResult('invalid_price', params, seed);
    }

    const logReturns: number[] = [];
    for (let i = 1; i < closes.length; i++) {
        const r = Math.log(closes[i] / closes[i - 1]);
        if (Number.isFinite(r)) {
            logReturns.push(r);
        }
    }

    const effectiveVolWindow = Math.min(logReturns.length, params.volWindow);
    if (effectiveVolWindow < 2) {
        return makeInvalidResult('insufficient_data', params, seed, startPrice);
    }

    const windowReturns = logReturns.slice(-effectiveVolWindow);
    let mean = 0;
    for (let i = 0; i < windowReturns.length; i++) {
        mean += windowReturns[i];
    }
    mean /= windowReturns.length;

    let sumSq = 0;
    for (let i = 0; i < windowReturns.length; i++) {
        const d = windowReturns[i] - mean;
        sumSq += d * d;
    }
    const sigmaRaw = Math.sqrt(sumSq / Math.max(1, windowReturns.length - 1));
    const dailyDrift = Math.max(-MC_DRIFT_CLAMP, Math.min(MC_DRIFT_CLAMP, Number.isFinite(mean) ? mean : 0));

    let dailyVol = sigmaRaw;
    let volFloorApplied = false;
    if (!Number.isFinite(dailyVol) || dailyVol < MC_MIN_DAILY_VOL) {
        dailyVol = MC_MIN_DAILY_VOL;
        volFloorApplied = true;
    } else if (dailyVol > MC_MAX_DAILY_VOL) {
        dailyVol = MC_MAX_DAILY_VOL;
    }

    const annualizedVolPct = dailyVol * Math.sqrt(252) * 100;
    const driftStep = dailyDrift - 0.5 * dailyVol * dailyVol;
    const pathCount = params.pathCount;
    const horizonDays = params.horizonDays;

    const prices = new Float64Array(pathCount);
    const scratch = new Float64Array(pathCount);
    prices.fill(startPrice);

    const rand = createMulberry32(seed);
    const fanPath: MonteCarloFanPoint[] = [{
        day: 0,
        p10: startPrice,
        p25: startPrice,
        p50: startPrice,
        p75: startPrice,
        p90: startPrice,
    }];

    for (let day = 1; day <= horizonDays; day++) {
        for (let i = 0; i < pathCount; i++) {
            const z = sampleStandardNormal(rand);
            const next = prices[i] * Math.exp(driftStep + dailyVol * z);
            prices[i] = Number.isFinite(next) && next > 0 ? next : prices[i];
        }
        scratch.set(prices);
        scratch.sort();
        fanPath.push({
            day,
            p10: quantileFromSorted(scratch, 0.10),
            p25: quantileFromSorted(scratch, 0.25),
            p50: quantileFromSorted(scratch, 0.50),
            p75: quantileFromSorted(scratch, 0.75),
            p90: quantileFromSorted(scratch, 0.90),
        });
    }

    const lastPoint = fanPath[fanPath.length - 1];
    const quantiles: MonteCarloQuantiles = {
        p10: lastPoint.p10,
        p25: lastPoint.p25,
        p50: lastPoint.p50,
        p75: lastPoint.p75,
        p90: lastPoint.p90,
    };
    const returnPct: MonteCarloQuantiles = {
        p10: ((quantiles.p10 - startPrice) / startPrice) * 100,
        p25: ((quantiles.p25 - startPrice) / startPrice) * 100,
        p50: ((quantiles.p50 - startPrice) / startPrice) * 100,
        p75: ((quantiles.p75 - startPrice) / startPrice) * 100,
        p90: ((quantiles.p90 - startPrice) / startPrice) * 100,
    };

    let aboveCount = 0;
    for (let i = 0; i < pathCount; i++) {
        if (scratch[i] >= startPrice) aboveCount += 1;
    }

    const histogram = buildHistogram(scratch, MC_HISTOGRAM_BINS);

    return {
        valid: true,
        error: null,
        currentPrice: startPrice,
        horizonDays,
        volWindow: params.volWindow,
        effectiveVolWindow,
        pathCount,
        seed,
        dailyDrift,
        dailyVol,
        annualizedVolPct,
        volFloorApplied,
        quantiles,
        returnPct,
        probAboveCurrentPct: (aboveCount / pathCount) * 100,
        fanPath,
        histogram,
    };
}
