// Derived from ricky5932TW/market-terminal (MIT License):
// pure client-side technical indicator algorithms (MA, BB, VWAP, VMA, KDJ, MACD, RSI, BIAS, W%R).
import type { TerminalCandle } from '../services/terminalData';

export type SubIndicatorType = 'vol' | 'kdj' | 'macd' | 'rsi' | 'bias' | 'wr';

export interface TerminalOverlayFlags {
    ma5: boolean;
    ma10: boolean;
    ma20: boolean;
    ma60: boolean;
    bb: boolean;
    vwap: boolean;
    liq: boolean;
    srVp: boolean;
    smv: boolean;
}

export interface TerminalIndicatorParams {
    maPeriods: [number, number, number, number];
    bbPeriod: number;
    bbStdDev: number;
    vwapPeriod: number;
    vmaFast: number;
    vmaSlow: number;
    kdjPeriod: number;
    kdjKSmooth: number;
    kdjDSmooth: number;
    macdFast: number;
    macdSlow: number;
    macdSignal: number;
    rsiPeriod: number;
    biasPeriods: [number, number, number];
    wrPeriod: number;
    swingLen: number;
    smvZThreshold: number;
    smvZLen: number;
}

export interface TerminalIndicatorSettings {
    overlays: TerminalOverlayFlags;
    activeSubPane: SubIndicatorType;
    params: TerminalIndicatorParams;
}

export const TERMINAL_INDICATORS_KEY = 'terminal_indicators_v1';

export const INDICATOR_PARAM_BOUNDS = {
    maPeriod: { min: 2, max: 250 },
    bbPeriod: { min: 2, max: 200 },
    bbStdDev: { min: 0.5, max: 5 },
    vwapPeriod: { min: 2, max: 200 },
    vmaFast: { min: 2, max: 120 },
    vmaSlow: { min: 3, max: 250 },
    kdjPeriod: { min: 2, max: 100 },
    kdjKSmooth: { min: 1, max: 30 },
    kdjDSmooth: { min: 1, max: 30 },
    macdFast: { min: 2, max: 100 },
    macdSlow: { min: 3, max: 200 },
    macdSignal: { min: 2, max: 60 },
    rsiPeriod: { min: 2, max: 100 },
    biasPeriod: { min: 2, max: 200 },
    wrPeriod: { min: 2, max: 100 },
    swingLen: { min: 2, max: 30 },
    smvZThreshold: { min: 1.0, max: 5.0 },
    smvZLen: { min: 10, max: 200 },
} as const;

export const DEFAULT_INDICATOR_SETTINGS: TerminalIndicatorSettings = {
    overlays: {
        ma5: true,
        ma10: true,
        ma20: true,
        ma60: false,
        bb: false,
        vwap: false,
        liq: false,
        srVp: false,
        smv: false,
    },
    activeSubPane: 'vol',
    params: {
        maPeriods: [5, 10, 20, 60],
        bbPeriod: 20,
        bbStdDev: 2,
        vwapPeriod: 20,
        vmaFast: 5,
        vmaSlow: 20,
        kdjPeriod: 9,
        kdjKSmooth: 3,
        kdjDSmooth: 3,
        macdFast: 12,
        macdSlow: 26,
        macdSignal: 9,
        rsiPeriod: 14,
        biasPeriods: [6, 12, 24],
        wrPeriod: 14,
        swingLen: 5,
        smvZThreshold: 2.0,
        smvZLen: 50,
    },
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
}

function clampFloat(value: unknown, fallback: number, min: number, max: number): number {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    const clamped = Math.min(max, Math.max(min, num));
    return Math.round(clamped * 10) / 10;
}

export function sanitizeIndicatorSettings(raw: unknown): TerminalIndicatorSettings {
    const defaults = DEFAULT_INDICATOR_SETTINGS;
    if (!raw || typeof raw !== 'object') {
        return {
            overlays: { ...defaults.overlays },
            activeSubPane: defaults.activeSubPane,
            params: {
                ...defaults.params,
                maPeriods: [...defaults.params.maPeriods] as [number, number, number, number],
                biasPeriods: [...defaults.params.biasPeriods] as [number, number, number],
            },
        };
    }

    const obj = raw as Record<string, unknown>;
    const rawOverlays = (obj.overlays && typeof obj.overlays === 'object'
        ? obj.overlays
        : {}) as Record<string, unknown>;
    const rawParams = (obj.params && typeof obj.params === 'object'
        ? obj.params
        : {}) as Record<string, unknown>;

    const activeSubPane: SubIndicatorType =
        obj.activeSubPane === 'vol'
        || obj.activeSubPane === 'kdj'
        || obj.activeSubPane === 'macd'
        || obj.activeSubPane === 'rsi'
        || obj.activeSubPane === 'bias'
        || obj.activeSubPane === 'wr'
            ? obj.activeSubPane
            : defaults.activeSubPane;

    const rawMa = Array.isArray(rawParams.maPeriods) ? rawParams.maPeriods : [];
    const maPeriods: [number, number, number, number] = [
        clampInt(rawMa[0], defaults.params.maPeriods[0], INDICATOR_PARAM_BOUNDS.maPeriod.min, INDICATOR_PARAM_BOUNDS.maPeriod.max),
        clampInt(rawMa[1], defaults.params.maPeriods[1], INDICATOR_PARAM_BOUNDS.maPeriod.min, INDICATOR_PARAM_BOUNDS.maPeriod.max),
        clampInt(rawMa[2], defaults.params.maPeriods[2], INDICATOR_PARAM_BOUNDS.maPeriod.min, INDICATOR_PARAM_BOUNDS.maPeriod.max),
        clampInt(rawMa[3], defaults.params.maPeriods[3], INDICATOR_PARAM_BOUNDS.maPeriod.min, INDICATOR_PARAM_BOUNDS.maPeriod.max),
    ];

    const rawBias = Array.isArray(rawParams.biasPeriods) ? rawParams.biasPeriods : [];
    const biasPeriods: [number, number, number] = [
        clampInt(rawBias[0], defaults.params.biasPeriods[0], INDICATOR_PARAM_BOUNDS.biasPeriod.min, INDICATOR_PARAM_BOUNDS.biasPeriod.max),
        clampInt(rawBias[1], defaults.params.biasPeriods[1], INDICATOR_PARAM_BOUNDS.biasPeriod.min, INDICATOR_PARAM_BOUNDS.biasPeriod.max),
        clampInt(rawBias[2], defaults.params.biasPeriods[2], INDICATOR_PARAM_BOUNDS.biasPeriod.min, INDICATOR_PARAM_BOUNDS.biasPeriod.max),
    ];

    let vmaFast = clampInt(rawParams.vmaFast, defaults.params.vmaFast, INDICATOR_PARAM_BOUNDS.vmaFast.min, INDICATOR_PARAM_BOUNDS.vmaFast.max);
    let vmaSlow = clampInt(rawParams.vmaSlow, defaults.params.vmaSlow, INDICATOR_PARAM_BOUNDS.vmaSlow.min, INDICATOR_PARAM_BOUNDS.vmaSlow.max);
    if (vmaFast >= vmaSlow) {
        if (vmaFast < INDICATOR_PARAM_BOUNDS.vmaSlow.max) {
            vmaSlow = vmaFast + 1;
        } else {
            vmaFast = INDICATOR_PARAM_BOUNDS.vmaFast.max - 1;
            vmaSlow = INDICATOR_PARAM_BOUNDS.vmaFast.max;
        }
    }

    let macdFast = clampInt(rawParams.macdFast, defaults.params.macdFast, INDICATOR_PARAM_BOUNDS.macdFast.min, INDICATOR_PARAM_BOUNDS.macdFast.max);
    let macdSlow = clampInt(rawParams.macdSlow, defaults.params.macdSlow, INDICATOR_PARAM_BOUNDS.macdSlow.min, INDICATOR_PARAM_BOUNDS.macdSlow.max);
    if (macdFast >= macdSlow) {
        if (macdFast < INDICATOR_PARAM_BOUNDS.macdSlow.max) {
            macdSlow = macdFast + 1;
        } else {
            macdFast = INDICATOR_PARAM_BOUNDS.macdFast.max - 1;
            macdSlow = INDICATOR_PARAM_BOUNDS.macdFast.max;
        }
    }

    return {
        overlays: {
            ma5: typeof rawOverlays.ma5 === 'boolean' ? rawOverlays.ma5 : defaults.overlays.ma5,
            ma10: typeof rawOverlays.ma10 === 'boolean' ? rawOverlays.ma10 : defaults.overlays.ma10,
            ma20: typeof rawOverlays.ma20 === 'boolean' ? rawOverlays.ma20 : defaults.overlays.ma20,
            ma60: typeof rawOverlays.ma60 === 'boolean' ? rawOverlays.ma60 : defaults.overlays.ma60,
            bb: typeof rawOverlays.bb === 'boolean' ? rawOverlays.bb : defaults.overlays.bb,
            vwap: typeof rawOverlays.vwap === 'boolean' ? rawOverlays.vwap : defaults.overlays.vwap,
            liq: typeof rawOverlays.liq === 'boolean' ? rawOverlays.liq : defaults.overlays.liq,
            srVp: typeof rawOverlays.srVp === 'boolean' ? rawOverlays.srVp : defaults.overlays.srVp,
            smv: typeof rawOverlays.smv === 'boolean' ? rawOverlays.smv : defaults.overlays.smv,
        },
        activeSubPane,
        params: {
            maPeriods,
            bbPeriod: clampInt(rawParams.bbPeriod, defaults.params.bbPeriod, INDICATOR_PARAM_BOUNDS.bbPeriod.min, INDICATOR_PARAM_BOUNDS.bbPeriod.max),
            bbStdDev: clampFloat(rawParams.bbStdDev, defaults.params.bbStdDev, INDICATOR_PARAM_BOUNDS.bbStdDev.min, INDICATOR_PARAM_BOUNDS.bbStdDev.max),
            vwapPeriod: clampInt(rawParams.vwapPeriod, defaults.params.vwapPeriod, INDICATOR_PARAM_BOUNDS.vwapPeriod.min, INDICATOR_PARAM_BOUNDS.vwapPeriod.max),
            vmaFast,
            vmaSlow,
            kdjPeriod: clampInt(rawParams.kdjPeriod, defaults.params.kdjPeriod, INDICATOR_PARAM_BOUNDS.kdjPeriod.min, INDICATOR_PARAM_BOUNDS.kdjPeriod.max),
            kdjKSmooth: clampInt(rawParams.kdjKSmooth, defaults.params.kdjKSmooth, INDICATOR_PARAM_BOUNDS.kdjKSmooth.min, INDICATOR_PARAM_BOUNDS.kdjKSmooth.max),
            kdjDSmooth: clampInt(rawParams.kdjDSmooth, defaults.params.kdjDSmooth, INDICATOR_PARAM_BOUNDS.kdjDSmooth.min, INDICATOR_PARAM_BOUNDS.kdjDSmooth.max),
            macdFast,
            macdSlow,
            macdSignal: clampInt(rawParams.macdSignal, defaults.params.macdSignal, INDICATOR_PARAM_BOUNDS.macdSignal.min, INDICATOR_PARAM_BOUNDS.macdSignal.max),
            rsiPeriod: clampInt(rawParams.rsiPeriod, defaults.params.rsiPeriod, INDICATOR_PARAM_BOUNDS.rsiPeriod.min, INDICATOR_PARAM_BOUNDS.rsiPeriod.max),
            biasPeriods,
            wrPeriod: clampInt(rawParams.wrPeriod, defaults.params.wrPeriod, INDICATOR_PARAM_BOUNDS.wrPeriod.min, INDICATOR_PARAM_BOUNDS.wrPeriod.max),
            swingLen: clampInt(rawParams.swingLen, defaults.params.swingLen, INDICATOR_PARAM_BOUNDS.swingLen.min, INDICATOR_PARAM_BOUNDS.swingLen.max),
            smvZThreshold: clampFloat(rawParams.smvZThreshold, defaults.params.smvZThreshold, INDICATOR_PARAM_BOUNDS.smvZThreshold.min, INDICATOR_PARAM_BOUNDS.smvZThreshold.max),
            smvZLen: clampInt(rawParams.smvZLen, defaults.params.smvZLen, INDICATOR_PARAM_BOUNDS.smvZLen.min, INDICATOR_PARAM_BOUNDS.smvZLen.max),
        },
    };
}

export function loadIndicatorSettings(): TerminalIndicatorSettings {
    try {
        const raw = localStorage.getItem(TERMINAL_INDICATORS_KEY);
        if (!raw) return sanitizeIndicatorSettings(null);
        return sanitizeIndicatorSettings(JSON.parse(raw));
    } catch {
        return sanitizeIndicatorSettings(null);
    }
}

export function saveIndicatorSettings(settings: TerminalIndicatorSettings): void {
    try {
        localStorage.setItem(TERMINAL_INDICATORS_KEY, JSON.stringify(sanitizeIndicatorSettings(settings)));
    } catch {
        // Ignore storage quota errors
    }
}

export function calculateSMA(values: number[], period: number): (number | null)[] {
    if (!Array.isArray(values) || values.length === 0) return [];
    const p = Math.max(1, Math.floor(Number.isFinite(period) ? period : 1));
    const result: (number | null)[] = new Array(values.length).fill(null);
    if (values.length < p) return result;

    for (let i = p - 1; i < values.length; i++) {
        let sum = 0;
        let valid = true;
        for (let j = i - p + 1; j <= i; j++) {
            const v = values[j];
            if (!Number.isFinite(v)) {
                valid = false;
                break;
            }
            sum += v;
        }
        result[i] = valid ? sum / p : null;
    }

    return result;
}

export function calculateEMA(values: number[], period: number): (number | null)[] {
    if (!Array.isArray(values) || values.length === 0) return [];
    const p = Math.max(1, Math.floor(Number.isFinite(period) ? period : 1));
    const result: (number | null)[] = new Array(values.length).fill(null);
    if (values.length < p) return result;

    let initSum = 0;
    for (let i = 0; i < p; i++) {
        if (!Number.isFinite(values[i])) return result;
        initSum += values[i];
    }

    const k = 2 / (p + 1);
    let ema = initSum / p;
    result[p - 1] = ema;

    for (let i = p; i < values.length; i++) {
        const v = values[i];
        if (!Number.isFinite(v)) {
            result[i] = null;
            continue;
        }
        ema = v * k + ema * (1 - k);
        result[i] = Number.isFinite(ema) ? ema : null;
    }

    return result;
}

export function calculateBollingerBands(
    bars: TerminalCandle[],
    period: number,
    stdDev: number,
): { upper: (number | null)[]; middle: (number | null)[]; lower: (number | null)[] } {
    if (!Array.isArray(bars) || bars.length === 0) {
        return { upper: [], middle: [], lower: [] };
    }
    const p = Math.max(2, Math.floor(Number.isFinite(period) ? period : 20));
    const mult = Number.isFinite(stdDev) && stdDev > 0 ? stdDev : 2;
    const closes = bars.map((b) => b.close);
    const middle = calculateSMA(closes, p);
    const upper: (number | null)[] = new Array(bars.length).fill(null);
    const lower: (number | null)[] = new Array(bars.length).fill(null);

    for (let i = p - 1; i < bars.length; i++) {
        const mid = middle[i];
        if (mid === null) continue;
        let sqSum = 0;
        let valid = true;
        for (let j = i - p + 1; j <= i; j++) {
            const diff = closes[j] - mid;
            if (!Number.isFinite(diff)) {
                valid = false;
                break;
            }
            sqSum += diff * diff;
        }
        if (!valid) continue;
        const sd = Math.sqrt(sqSum / p);
        upper[i] = mid + mult * sd;
        lower[i] = mid - mult * sd;
    }

    return { upper, middle, lower };
}

export function calculateRollingVWAP(bars: TerminalCandle[], period: number): (number | null)[] {
    if (!Array.isArray(bars) || bars.length === 0) return [];
    const p = Math.max(1, Math.floor(Number.isFinite(period) ? period : 20));
    const result: (number | null)[] = new Array(bars.length).fill(null);
    if (bars.length < p) return result;

    for (let i = p - 1; i < bars.length; i++) {
        let tpVolSum = 0;
        let volSum = 0;
        let valid = true;
        for (let j = i - p + 1; j <= i; j++) {
            const bar = bars[j];
            const tp = (bar.high + bar.low + bar.close) / 3;
            const vol = Number.isFinite(bar.volume) && bar.volume > 0 ? bar.volume : 0;
            if (!Number.isFinite(tp)) {
                valid = false;
                break;
            }
            tpVolSum += tp * vol;
            volSum += vol;
        }
        result[i] = valid && volSum > 0 ? tpVolSum / volSum : null;
    }

    return result;
}

export function calculateVolumeMA(
    bars: TerminalCandle[],
    fast: number,
    slow: number,
    divisor = 1,
): { volume: number[]; mvFast: (number | null)[]; mvSlow: (number | null)[] } {
    if (!Array.isArray(bars) || bars.length === 0) {
        return { volume: [], mvFast: [], mvSlow: [] };
    }
    const safeDiv = Number.isFinite(divisor) && divisor > 0 ? divisor : 1;
    const volume = bars.map((bar) => (
        Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume / safeDiv : 0
    ));
    return {
        volume,
        mvFast: calculateSMA(volume, fast),
        mvSlow: calculateSMA(volume, slow),
    };
}

export function calculateKDJ(
    bars: TerminalCandle[],
    period: number,
    kSmooth: number,
    dSmooth: number,
): { k: (number | null)[]; d: (number | null)[]; j: (number | null)[] } {
    const len = Array.isArray(bars) ? bars.length : 0;
    if (len === 0) return { k: [], d: [], j: [] };

    const p = Math.max(1, Math.floor(Number.isFinite(period) ? period : 9));
    const kS = Math.max(1, Math.floor(Number.isFinite(kSmooth) ? kSmooth : 3));
    const dS = Math.max(1, Math.floor(Number.isFinite(dSmooth) ? dSmooth : 3));

    const k: (number | null)[] = new Array(len).fill(null);
    const d: (number | null)[] = new Array(len).fill(null);
    const j: (number | null)[] = new Array(len).fill(null);
    if (len < p) return { k, d, j };

    let prevK = 50;
    let prevD = 50;

    for (let i = p - 1; i < len; i++) {
        let highest = -Infinity;
        let lowest = Infinity;
        for (let idx = i - p + 1; idx <= i; idx++) {
            if (bars[idx].high > highest) highest = bars[idx].high;
            if (bars[idx].low < lowest) lowest = bars[idx].low;
        }
        const denom = highest - lowest;
        const rsv = denom <= 0 ? 50 : ((bars[i].close - lowest) / denom) * 100;
        const kVal = ((kS - 1) * prevK + rsv) / kS;
        const dVal = ((dS - 1) * prevD + kVal) / dS;
        const jVal = 3 * kVal - 2 * dVal;

        prevK = kVal;
        prevD = dVal;
        k[i] = kVal;
        d[i] = dVal;
        j[i] = jVal;
    }

    return { k, d, j };
}

export function calculateMACD(
    bars: TerminalCandle[],
    fast: number,
    slow: number,
    signal: number,
): { dif: (number | null)[]; dea: (number | null)[]; hist: (number | null)[] } {
    const len = Array.isArray(bars) ? bars.length : 0;
    if (len === 0) return { dif: [], dea: [], hist: [] };

    const f = Math.max(1, Math.floor(Number.isFinite(fast) ? fast : 12));
    const s = Math.max(f + 1, Math.floor(Number.isFinite(slow) ? slow : 26));
    const sig = Math.max(1, Math.floor(Number.isFinite(signal) ? signal : 9));

    const closes = bars.map((b) => b.close);
    const emaFast = calculateEMA(closes, f);
    const emaSlow = calculateEMA(closes, s);

    const dif: (number | null)[] = new Array(len).fill(null);
    const dea: (number | null)[] = new Array(len).fill(null);
    const hist: (number | null)[] = new Array(len).fill(null);

    const validDifIndices: number[] = [];
    const validDifValues: number[] = [];

    for (let i = 0; i < len; i++) {
        const ef = emaFast[i];
        const es = emaSlow[i];
        if (ef !== null && es !== null) {
            const val = ef - es;
            dif[i] = val;
            validDifIndices.push(i);
            validDifValues.push(val);
        }
    }

    const deaSlice = calculateEMA(validDifValues, sig);
    for (let idx = 0; idx < validDifIndices.length; idx++) {
        const barIdx = validDifIndices[idx];
        const deaVal = deaSlice[idx];
        dea[barIdx] = deaVal;
        if (deaVal !== null && dif[barIdx] !== null) {
            hist[barIdx] = dif[barIdx]! - deaVal;
        }
    }

    return { dif, dea, hist };
}

export function calculateRSI(bars: TerminalCandle[], period: number): (number | null)[] {
    const len = Array.isArray(bars) ? bars.length : 0;
    if (len === 0) return [];

    const p = Math.max(1, Math.floor(Number.isFinite(period) ? period : 14));
    const result: (number | null)[] = new Array(len).fill(null);
    if (len <= p) return result;

    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= p; i++) {
        const diff = bars[i].close - bars[i - 1].close;
        if (diff > 0) gainSum += diff;
        else if (diff < 0) lossSum += Math.abs(diff);
    }

    let avgGain = gainSum / p;
    let avgLoss = lossSum / p;

    const toRsi = (g: number, l: number) => {
        if (g === 0 && l === 0) return 50;
        if (l === 0) return 100;
        if (g === 0) return 0;
        const rs = g / l;
        return 100 - 100 / (1 + rs);
    };

    result[p] = toRsi(avgGain, avgLoss);

    for (let i = p + 1; i < len; i++) {
        const diff = bars[i].close - bars[i - 1].close;
        const gain = diff > 0 ? diff : 0;
        const loss = diff < 0 ? Math.abs(diff) : 0;
        avgGain = (avgGain * (p - 1) + gain) / p;
        avgLoss = (avgLoss * (p - 1) + loss) / p;
        result[i] = toRsi(avgGain, avgLoss);
    }

    return result;
}

export function calculateBIAS(
    bars: TerminalCandle[],
    periods: [number, number, number],
): { b1: (number | null)[]; b2: (number | null)[]; b3: (number | null)[] } {
    if (!Array.isArray(bars) || bars.length === 0) {
        return { b1: [], b2: [], b3: [] };
    }
    const closes = bars.map((b) => b.close);
    const computeOne = (period: number): (number | null)[] => {
        const sma = calculateSMA(closes, period);
        return sma.map((avg, i) => (
            avg !== null && avg !== 0 && Number.isFinite(closes[i])
                ? ((closes[i] - avg) / avg) * 100
                : null
        ));
    };
    return {
        b1: computeOne(periods[0]),
        b2: computeOne(periods[1]),
        b3: computeOne(periods[2]),
    };
}

export function calculateWilliamsR(bars: TerminalCandle[], period: number): (number | null)[] {
    const len = Array.isArray(bars) ? bars.length : 0;
    if (len === 0) return [];

    const p = Math.max(1, Math.floor(Number.isFinite(period) ? period : 14));
    const result: (number | null)[] = new Array(len).fill(null);
    if (len < p) return result;

    for (let i = p - 1; i < len; i++) {
        let highest = -Infinity;
        let lowest = Infinity;
        for (let idx = i - p + 1; idx <= i; idx++) {
            if (bars[idx].high > highest) highest = bars[idx].high;
            if (bars[idx].low < lowest) lowest = bars[idx].low;
        }
        const denom = highest - lowest;
        result[i] = denom <= 0 ? -50 : -((highest - bars[i].close) / denom) * 100;
    }

    return result;
}

export interface ComputedTerminalIndicators {
    ma: [(number | null)[], (number | null)[], (number | null)[], (number | null)[]];
    bb: { upper: (number | null)[]; middle: (number | null)[]; lower: (number | null)[] };
    vwap: (number | null)[];
    vma: { volume: number[]; mvFast: (number | null)[]; mvSlow: (number | null)[] };
    kdj: { k: (number | null)[]; d: (number | null)[]; j: (number | null)[] };
    macd: { dif: (number | null)[]; dea: (number | null)[]; hist: (number | null)[] };
    rsi: (number | null)[];
    bias: { b1: (number | null)[]; b2: (number | null)[]; b3: (number | null)[] };
    wr: (number | null)[];
}

export function computeAllTerminalIndicators(
    bars: TerminalCandle[],
    settings: TerminalIndicatorSettings,
    volumeDivisor = 1,
): ComputedTerminalIndicators {
    const closes = bars.map((b) => b.close);
    const { params } = settings;

    return {
        ma: [
            calculateSMA(closes, params.maPeriods[0]),
            calculateSMA(closes, params.maPeriods[1]),
            calculateSMA(closes, params.maPeriods[2]),
            calculateSMA(closes, params.maPeriods[3]),
        ],
        bb: calculateBollingerBands(bars, params.bbPeriod, params.bbStdDev),
        vwap: calculateRollingVWAP(bars, params.vwapPeriod),
        vma: calculateVolumeMA(bars, params.vmaFast, params.vmaSlow, volumeDivisor),
        kdj: calculateKDJ(bars, params.kdjPeriod, params.kdjKSmooth, params.kdjDSmooth),
        macd: calculateMACD(bars, params.macdFast, params.macdSlow, params.macdSignal),
        rsi: calculateRSI(bars, params.rsiPeriod),
        bias: calculateBIAS(bars, params.biasPeriods),
        wr: calculateWilliamsR(bars, params.wrPeriod),
    };
}
