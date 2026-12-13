// Derived from ricky5932TW/market-terminal (MIT License):
// Pine-style market structure & volume algorithms (ATR, Liquidity Hunter, Buyers/Sellers VP + Dynamic S/R, Smart Money Volume).
import type { TerminalCandle } from '../services/terminalData';

export interface LiquiditySignal {
    index: number;
    time: string;
    type: 'buy' | 'sell';
    price: number;
    sweptLevel: number;
}

export interface LiquidityHunterResult {
    signals: LiquiditySignal[];
    latestPoolHigh: number | null;
    latestPoolLow: number | null;
    poolHighIndex: number | null;
    poolLowIndex: number | null;
}

export interface VolumeProfileData {
    bot: number;
    step: number;
    rows: number;
    tot: number[];
    buy: number[];
    maxVol: number;
    pocRow: number;
    pocPrice: number;
}

export interface DynamicSRLevel {
    p: number;
    sc: number;
    raw: number;
    node: number;
    evid: number;
    nStr: number;
    supp: boolean;
    bornIndex: number;
}

export interface VolumeProfileSROptions {
    lookback?: number;
    rows?: number;
    swingLen?: number;
    srchAtr?: number;
    nodeMin?: number;
    evidMin?: number;
    pullMax?: number;
    scoreMin?: number;
    maxLvl?: number;
    mergeAtr?: number;
    breakAtr?: number;
    tick?: number;
}

export interface VolumeProfileSRResult {
    profile: VolumeProfileData | null;
    levels: DynamicSRLevel[];
}

export interface SmartMoneyBubble {
    index: number;
    time: string;
    price: number;
    z: number;
    isBull: boolean;
    cls: 'smart' | 'retail';
    volume: number;
}

export interface SmartMoneyLevel {
    createdIndex: number;
    time: string;
    price: number;
    isBull: boolean;
    cls: 'smart' | 'retail';
    z: number;
    volume: number;
}

export interface SmartMoneySummary {
    retailProfit: number;
    retailLoss: number;
    smartProfit: number;
    smartLoss: number;
}

export interface SmartMoneyVolumeOptions {
    zLen?: number;
    zThreshold?: number;
    maxLevels?: number;
}

export interface SmartMoneyVolumeResult {
    zScores: number[];
    bubbles: SmartMoneyBubble[];
    levels: SmartMoneyLevel[];
    summary: SmartMoneySummary;
}

function clipUnit(x: number): number {
    if (!Number.isFinite(x)) return 0;
    return Math.max(0, Math.min(1, x));
}

function calcVolumeSMA(bars: TerminalCandle[], period: number): (number | null)[] {
    const n = bars.length;
    const out: (number | null)[] = new Array(n).fill(null);
    if (n < period || period < 1) return out;

    let sum = 0;
    for (let i = 0; i < n; i++) {
        const v = Number.isFinite(bars[i].volume) && bars[i].volume > 0 ? bars[i].volume : 0;
        sum += v;
        if (i >= period) {
            const old = Number.isFinite(bars[i - period].volume) && bars[i - period].volume > 0 ? bars[i - period].volume : 0;
            sum -= old;
        }
        if (i >= period - 1) {
            out[i] = sum / period;
        }
    }
    return out;
}

export function calculateATR(bars: TerminalCandle[], period = 14): (number | null)[] {
    if (!Array.isArray(bars) || bars.length === 0) return [];
    const n = bars.length;
    const p = Math.max(1, Math.floor(Number.isFinite(period) ? period : 14));
    const out: (number | null)[] = new Array(n).fill(null);
    const trs = new Array<number>(n).fill(0);

    trs[0] = Math.max(0, bars[0].high - bars[0].low);
    for (let i = 1; i < n; i++) {
        const b = bars[i];
        const prevClose = bars[i - 1].close;
        const tr = Math.max(
            b.high - b.low,
            Math.abs(b.high - prevClose),
            Math.abs(b.low - prevClose),
        );
        trs[i] = Number.isFinite(tr) && tr >= 0 ? tr : 0;
    }

    if (n < p) {
        let sum = 0;
        for (let i = 0; i < n; i++) {
            sum += trs[i];
            out[i] = sum / (i + 1);
        }
        return out;
    }

    let rma = 0;
    for (let i = 0; i < p; i++) {
        rma += trs[i];
        out[i] = rma / (i + 1);
    }
    rma /= p;
    out[p - 1] = rma;

    for (let i = p; i < n; i++) {
        rma = (rma * (p - 1) + trs[i]) / p;
        out[i] = Number.isFinite(rma) ? rma : null;
    }

    return out;
}

export function calculateLiquidityHunter(
    bars: TerminalCandle[],
    swingLen = 5,
): LiquidityHunterResult {
    const sw = Math.max(1, Math.floor(Number.isFinite(swingLen) ? swingLen : 5));
    const n = Array.isArray(bars) ? bars.length : 0;
    const signals: LiquiditySignal[] = [];

    if (n < sw * 2 + 2) {
        return {
            signals,
            latestPoolHigh: null,
            latestPoolLow: null,
            poolHighIndex: null,
            poolLowIndex: null,
        };
    }

    let lastHigh: number | null = null;
    let lastLow: number | null = null;
    let poolHighIndex: number | null = null;
    let poolLowIndex: number | null = null;

    for (let i = sw * 2; i < n; i++) {
        const p = i - sw;
        const candHi = bars[p].high;
        const candLo = bars[p].low;

        let isPivotHi = true;
        let isPivotLo = true;
        for (let k = p - sw; k <= p + sw; k++) {
            if (k === p) continue;
            if (k < p) {
                if (bars[k].high > candHi) isPivotHi = false;
                if (bars[k].low < candLo) isPivotLo = false;
            } else {
                if (bars[k].high >= candHi) isPivotHi = false;
                if (bars[k].low <= candLo) isPivotLo = false;
            }
            if (!isPivotHi && !isPivotLo) break;
        }

        if (isPivotHi) {
            lastHigh = candHi;
            poolHighIndex = p;
        }
        if (isPivotLo) {
            lastLow = candLo;
            poolLowIndex = p;
        }

        const b = bars[i];
        const buySweep = lastLow !== null && b.low < lastLow && b.close > lastLow;
        const sellSweep = lastHigh !== null && b.high > lastHigh && b.close < lastHigh;

        if (buySweep && lastLow !== null) {
            signals.push({
                index: i,
                time: b.time,
                type: 'buy',
                price: b.low,
                sweptLevel: lastLow,
            });
        }
        if (sellSweep && lastHigh !== null) {
            signals.push({
                index: i,
                time: b.time,
                type: 'sell',
                price: b.high,
                sweptLevel: lastHigh,
            });
        }
    }

    return {
        signals,
        latestPoolHigh: lastHigh,
        latestPoolLow: lastLow,
        poolHighIndex,
        poolLowIndex,
    };
}

function inferDefaultTick(bars: TerminalCandle[]): number {
    const refPrice = bars[bars.length - 1]?.close || 100;
    if (!Number.isFinite(refPrice) || refPrice <= 0) return 0.01;
    if (refPrice >= 500) return 0.5;
    if (refPrice >= 50) return 0.05;
    if (refPrice >= 5) return 0.01;
    return Math.max(1e-6, refPrice * 0.0005);
}

export function calculateVolumeProfileAndSR(
    bars: TerminalCandle[],
    options: VolumeProfileSROptions = {},
): VolumeProfileSRResult {
    const n = Array.isArray(bars) ? bars.length : 0;
    if (n === 0) {
        return { profile: null, levels: [] };
    }

    const lookback = Math.max(10, Math.floor(options.lookback ?? 220));
    const rows = Math.max(8, Math.floor(options.rows ?? 48));
    const swingLen = Math.max(1, Math.floor(options.swingLen ?? 5));
    const srchAtr = options.srchAtr ?? 1.2;
    const nodeMin = options.nodeMin ?? 0.08;
    const evidMin = options.evidMin ?? 0.22;
    const pullMax = options.pullMax ?? 0.85;
    const scoreMin = options.scoreMin ?? 30;
    const maxLvl = Math.max(1, Math.floor(options.maxLvl ?? 8));
    const mergeAtr = options.mergeAtr ?? 0.22;
    const breakAtr = options.breakAtr ?? 0.10;
    const minTick = options.tick && options.tick > 0 ? options.tick : inferDefaultTick(bars);

    const VOL_LEN = 40;
    const ABS_RAD = Math.min(3, swingLen);
    const PIV_VOL_X = 2.2;
    const ABS_BODY_MAX = 0.40;
    const ABS_VOL_X = 1.5;

    const avgVol = calcVolumeSMA(bars, VOL_LEN);
    const atr = calculateATR(bars, 14);

    const buildProfile = (newestIdx: number, oldestIdx: number) => {
        let lo = bars[newestIdx].low;
        let hi = bars[newestIdx].high;
        for (let i = oldestIdx; i <= newestIdx; i++) {
            if (bars[i].low < lo) lo = bars[i].low;
            if (bars[i].high > hi) hi = bars[i].high;
        }
        const span = Math.max(hi - lo, minTick * rows);
        const bot = lo - (span - (hi - lo)) * 0.5;
        const step = span / rows;
        const tot = new Float64Array(rows);
        const buy = new Float64Array(rows);

        for (let i = oldestIdx; i <= newestIdx; i++) {
            const b = bars[i];
            const l = b.low;
            const h = b.high;
            const r = h - l;
            const v = Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;
            if (v <= 0) continue;
            const bf = r > 0 ? clipUnit((b.close - l) / r) : 0.5;
            const r0 = Math.max(0, Math.min(rows - 1, Math.floor((l - bot) / step)));
            const r1 = Math.max(0, Math.min(rows - 1, Math.floor((h - bot) / step)));
            for (let j = r0; j <= r1; j++) {
                const rl = bot + j * step;
                const ov = r > 0 ? Math.max(0, Math.min(h, rl + step) - Math.max(l, rl)) : step;
                const frac = r > 0 ? ov / r : 1.0;
                if (frac > 0) {
                    const av = v * frac;
                    tot[j] += av;
                    buy[j] += av * bf;
                }
            }
        }
        return { bot, step, tot, buy };
    };

    const pivotFeatures = (pIdx: number, supp: boolean) => {
        const curVol = Number.isFinite(bars[pIdx].volume) && bars[pIdx].volume > 0 ? bars[pIdx].volume : 0;
        const vb = avgVol[pIdx] || curVol || 1;
        const vr = vb > 0 ? curVol / vb : 1.0;
        const vSc = clipUnit((vr - 0.8) / (PIV_VOL_X - 0.8));
        const pr = Math.max(bars[pIdx].high - bars[pIdx].low, minTick);
        const wick = supp
            ? Math.min(bars[pIdx].open, bars[pIdx].close) - bars[pIdx].low
            : bars[pIdx].high - Math.max(bars[pIdx].open, bars[pIdx].close);
        const wSc = clipUnit((wick / pr) / 0.50);

        let absSc = 0;
        for (let k = pIdx - ABS_RAD; k <= pIdx + ABS_RAD; k++) {
            if (k < 0 || k >= n) continue;
            const b = bars[k];
            const cr = Math.max(b.high - b.low, minTick);
            const v = Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;
            const base = avgVol[k] || v || 1;
            const vRat = base > 0 ? v / base : 1.0;
            const bRat = Math.abs(b.close - b.open) / cr;
            const small = clipUnit((ABS_BODY_MAX - bRat) / ABS_BODY_MAX);
            const av = clipUnit((vRat - 1.0) / (ABS_VOL_X - 1.0));
            absSc = Math.max(absSc, Math.sqrt(small * av));
        }
        return { vSc, wSc, absSc };
    };

    const profileNode = (
        raw: number,
        supp: boolean,
        atrP: number,
        prof: { bot: number; step: number; tot: Float64Array; buy: Float64Array },
    ) => {
        const { bot, step, tot, buy } = prof;
        let mx = 0;
        for (let r = 0; r < rows; r++) {
            if (tot[r] > mx) mx = tot[r];
        }
        if (mx <= 0) {
            return { node: raw, evid: 0, nStr: 0 };
        }
        const rad = Math.max(atrP * srchAtr, step * 2.0);
        let bestP = raw;
        let bestE = -1.0;
        let bestS = 0.0;

        for (let r = 0; r < rows; r++) {
            const p = bot + (r + 0.5) * step;
            const d = Math.abs(p - raw);
            if (d <= rad) {
                const rv = tot[r];
                const str = rv / mx;
                const lv = r > 0 ? tot[r - 1] : rv;
                const rv2 = r < rows - 1 ? tot[r + 1] : rv;
                const nAvg = Math.max((lv + rv2) * 0.5, mx * 0.01);
                const pk = clipUnit((rv / nAvg - 0.85) / 0.65);
                const bSh = rv > 0 ? clipUnit(buy[r] / rv) : 0.5;
                const dir = supp ? bSh : 1.0 - bSh;
                const prox = 1.0 - d / rad;
                const e = 0.50 * str + 0.20 * pk + 0.20 * dir + 0.10 * prox;
                if (e > bestE) {
                    bestE = e;
                    bestP = p;
                    bestS = str;
                }
            }
        }
        return { node: bestP, evid: Math.max(bestE, 0.0), nStr: bestS };
    };

    const lvls: DynamicSRLevel[] = [];
    const startIdx = Math.max(swingLen * 2, VOL_LEN + swingLen * 2 + 5);

    const storeLevel = (
        p: number,
        raw: number,
        node: number,
        evid: number,
        nStr: number,
        supp: boolean,
        sc: number,
        bornIndex: number,
        atrP: number,
    ) => {
        const tol = Math.max(atrP * mergeAtr, minTick);
        let id = -1;
        let bestDist = Infinity;
        for (let j = 0; j < lvls.length; j++) {
            if (lvls[j].supp === supp) {
                const dist = Math.abs(lvls[j].p - p);
                if (dist <= tol && dist < bestDist) {
                    bestDist = dist;
                    id = j;
                }
            }
        }
        if (id >= 0) {
            if (sc > lvls[id].sc) {
                lvls[id] = { p, sc, raw, node, evid, nStr, supp, bornIndex };
            }
        } else {
            lvls.push({ p, sc, raw, node, evid, nStr, supp, bornIndex });
        }
    };

    for (let i = startIdx; i < n; i++) {
        const pIdx = i - swingLen;
        const candHi = bars[pIdx].high;
        const candLo = bars[pIdx].low;
        let isPh = true;
        let isPl = true;
        for (let k = pIdx - swingLen; k <= pIdx + swingLen; k++) {
            if (k === pIdx) continue;
            if (k < pIdx) {
                if (bars[k].high > candHi) isPh = false;
                if (bars[k].low < candLo) isPl = false;
            } else {
                if (bars[k].high >= candHi) isPh = false;
                if (bars[k].low <= candLo) isPl = false;
            }
            if (!isPh && !isPl) break;
        }

        if (isPl || isPh) {
            const winBars = Math.max(1, Math.min(lookback, pIdx + 1));
            const oldestIdx = Math.max(0, pIdx - winBars + 1);
            const prof = buildProfile(pIdx, oldestIdx);
            const atrP = Math.max(atr[pIdx] || minTick, minTick);

            if (isPl) {
                const { node, evid, nStr } = profileNode(candLo, true, atrP, prof);
                const { vSc, wSc, absSc } = pivotFeatures(pIdx, true);
                const ok = nStr >= nodeMin && evid >= evidMin;
                const pull = ok ? pullMax * clipUnit(evid / 0.65) : 0;
                const p = candLo + (node - candLo) * pull;
                const sc = 100 * (0.50 * evid + 0.20 * absSc + 0.15 * vSc + 0.15 * wSc);
                if (ok && sc >= scoreMin) {
                    storeLevel(p, candLo, node, evid, nStr, true, sc, pIdx, atrP);
                }
            }

            if (isPh) {
                const { node, evid, nStr } = profileNode(candHi, false, atrP, prof);
                const { vSc, wSc, absSc } = pivotFeatures(pIdx, false);
                const ok = nStr >= nodeMin && evid >= evidMin;
                const pull = ok ? pullMax * clipUnit(evid / 0.65) : 0;
                const p = candHi + (node - candHi) * pull;
                const sc = 100 * (0.50 * evid + 0.20 * absSc + 0.15 * vSc + 0.15 * wSc);
                if (ok && sc >= scoreMin) {
                    storeLevel(p, candHi, node, evid, nStr, false, sc, pIdx, atrP);
                }
            }
        }

        const buf = Math.max((atr[i] || 0) * breakAtr, 0);
        const cl = bars[i].close;
        for (let j = lvls.length - 1; j >= 0; j--) {
            const lv = lvls[j];
            const broken = lv.supp ? cl < lv.p - buf : cl > lv.p + buf;
            if (broken) lvls.splice(j, 1);
        }

        while (lvls.length > maxLvl) {
            let weakIdx = 0;
            for (let j = 1; j < lvls.length; j++) {
                if (lvls[j].sc < lvls[weakIdx].sc) weakIdx = j;
            }
            lvls.splice(weakIdx, 1);
        }
    }

    const dispBars = Math.max(1, Math.min(lookback, n));
    const finalProf = buildProfile(n - 1, n - dispBars);
    let maxVol = 0;
    let pocRow = 0;
    for (let r = 0; r < rows; r++) {
        if (finalProf.tot[r] > maxVol) {
            maxVol = finalProf.tot[r];
            pocRow = r;
        }
    }

    if (maxVol <= 0) {
        return {
            profile: null,
            levels: lvls.sort((a, b) => b.sc - a.sc),
        };
    }

    const pocPrice = finalProf.bot + (pocRow + 0.5) * finalProf.step;

    return {
        profile: {
            bot: finalProf.bot,
            step: finalProf.step,
            rows,
            tot: Array.from(finalProf.tot),
            buy: Array.from(finalProf.buy),
            maxVol,
            pocRow,
            pocPrice,
        },
        levels: lvls.sort((a, b) => b.sc - a.sc),
    };
}

export function calculateSmartMoneyVolume(
    bars: TerminalCandle[],
    options: SmartMoneyVolumeOptions = {},
): SmartMoneyVolumeResult {
    const n = Array.isArray(bars) ? bars.length : 0;
    const zScores = new Array<number>(n).fill(0);
    const bubbles: SmartMoneyBubble[] = [];
    const activeLevels: SmartMoneyLevel[] = [];

    if (n === 0) {
        return {
            zScores,
            bubbles,
            levels: activeLevels,
            summary: { retailProfit: 0, retailLoss: 0, smartProfit: 0, smartLoss: 0 },
        };
    }

    const zLen = Math.max(5, Math.floor(Number.isFinite(options.zLen) ? options.zLen! : 50));
    const thAbs = Number.isFinite(options.zThreshold) ? options.zThreshold! : 2.0;
    const maxLevels = Math.max(1, Math.floor(options.maxLevels ?? 12));

    for (let i = 0; i < n; i++) {
        const b = bars[i];
        const start = Math.max(0, i - zLen + 1);
        const cnt = i - start + 1;
        let sum = 0;
        for (let j = start; j <= i; j++) {
            const vol = Number.isFinite(bars[j].volume) && bars[j].volume > 0 ? bars[j].volume : 0;
            sum += vol;
        }
        const mean = sum / cnt;
        let varSum = 0;
        for (let j = start; j <= i; j++) {
            const vol = Number.isFinite(bars[j].volume) && bars[j].volume > 0 ? bars[j].volume : 0;
            const d = vol - mean;
            varSum += d * d;
        }
        const stdev = Math.sqrt(varSum / Math.max(1, cnt));
        const curVol = Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;
        const z = stdev > 0 ? (curVol - mean) / stdev : 0;
        zScores[i] = Number.isFinite(z) ? z : 0;

        // Level mitigation check: candle real body crossing an active SMV reference price
        const ocMin = Math.min(b.open, b.close);
        const ocMax = Math.max(b.open, b.close);
        for (let k = activeLevels.length - 1; k >= 0; k--) {
            const lv = activeLevels[k];
            if (i > lv.createdIndex && ocMin <= lv.price && ocMax >= lv.price) {
                activeLevels.splice(k, 1);
            }
        }

        if (cnt >= Math.min(10, zLen) && curVol > 0 && zScores[i] >= thAbs) {
            const isBull = b.close >= b.open;
            const range = Math.max(b.high - b.low, 1e-9);
            const bodyRatio = Math.abs(b.close - b.open) / range;
            const cls: 'smart' | 'retail' = bodyRatio >= 0.45 ? 'smart' : 'retail';
            const price = (b.high + b.low + b.close) / 3;

            bubbles.push({
                index: i,
                time: b.time,
                price,
                z: zScores[i],
                isBull,
                cls,
                volume: curVol,
            });

            activeLevels.unshift({
                createdIndex: i,
                time: b.time,
                price,
                isBull,
                cls,
                z: zScores[i],
                volume: curVol,
            });
            while (activeLevels.length > maxLevels) {
                activeLevels.pop();
            }
        }
    }

    const lastClose = bars[n - 1].close;
    let retailProfit = 0;
    let retailLoss = 0;
    let smartProfit = 0;
    let smartLoss = 0;

    for (let k = 0; k < activeLevels.length; k++) {
        const lv = activeLevels[k];
        const inProfit = lv.isBull ? lastClose >= lv.price : lastClose <= lv.price;
        if (lv.cls === 'smart') {
            if (inProfit) smartProfit += lv.volume;
            else smartLoss += lv.volume;
        } else {
            if (inProfit) retailProfit += lv.volume;
            else retailLoss += lv.volume;
        }
    }

    return {
        zScores,
        bubbles,
        levels: activeLevels,
        summary: { retailProfit, retailLoss, smartProfit, smartLoss },
    };
}
