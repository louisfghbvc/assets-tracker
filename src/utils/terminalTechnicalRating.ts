export type TechnicalAction = 'buy' | 'neutral' | 'sell';
export type TechnicalRatingLabel = 'strong_sell' | 'sell' | 'neutral' | 'buy' | 'strong_buy';
export type TechnicalTimeframe = '15m' | '60m' | '1d' | '1wk' | '1mo';

export interface TechnicalIndicatorSignal {
    id: string;
    name: string;
    value: number | null;
    action: TechnicalAction;
}

export interface TechnicalGroupSummary {
    score: number;
    label: TechnicalRatingLabel;
    buy: number;
    neutral: number;
    sell: number;
    indicators: TechnicalIndicatorSignal[];
}

export interface TechnicalSummary {
    timeframe: TechnicalTimeframe;
    summary: TechnicalGroupSummary;
    oscillators: TechnicalGroupSummary;
    movingAverages: TechnicalGroupSummary;
    source: 'computed' | 'tradingview';
}

export interface OhlcvBar {
    timestampSec: number;
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

export function scoreToRatingLabel(score: number): TechnicalRatingLabel {
    if (!Number.isFinite(score)) return 'neutral';
    if (score <= -0.5) return 'strong_sell';
    if (score < -0.1) return 'sell';
    if (score <= 0.1) return 'neutral';
    if (score < 0.5) return 'buy';
    return 'strong_buy';
}

function finiteOrNull(value: number | null | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function getIsoWeekKey(dateStr: string): string {
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateStr;
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - dayNum + 1); // Monday of the week
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export function resampleDailyToWeekly(bars: OhlcvBar[]): OhlcvBar[] {
    if (!Array.isArray(bars) || bars.length === 0) return [];
    const sorted = [...bars]
        .filter((b) => (
            b != null
            && Number.isFinite(b.close) && b.close > 0
            && Number.isFinite(b.high) && b.high > 0
            && Number.isFinite(b.low) && b.low > 0
        ))
        .sort((a, b) => a.timestampSec - b.timestampSec);

    const groups = new Map<string, OhlcvBar>();
    for (const bar of sorted) {
        const key = getIsoWeekKey(bar.date);
        const existing = groups.get(key);
        const openVal = Number.isFinite(bar.open) && bar.open > 0 ? bar.open : bar.close;
        const volVal = Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume : 0;
        if (!existing) {
            groups.set(key, {
                timestampSec: bar.timestampSec,
                date: bar.date,
                open: openVal,
                high: Math.max(bar.high, openVal, bar.close),
                low: Math.min(bar.low, openVal, bar.close),
                close: bar.close,
                volume: volVal,
            });
        } else {
            existing.timestampSec = bar.timestampSec;
            existing.date = bar.date;
            existing.high = Math.max(existing.high, bar.high, openVal, bar.close);
            existing.low = Math.min(existing.low, bar.low, openVal, bar.close);
            existing.close = bar.close;
            existing.volume += volVal;
        }
    }

    return Array.from(groups.values()).sort((a, b) => a.timestampSec - b.timestampSec);
}

function calcSmaSeries(values: number[], period: number): Array<number | null> {
    const out: Array<number | null> = new Array(values.length).fill(null);
    if (period <= 0 || values.length < period) return out;
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
        sum += values[i];
        if (i >= period) sum -= values[i - period];
        if (i >= period - 1) out[i] = sum / period;
    }
    return out;
}

function calcEmaSeries(values: number[], period: number): Array<number | null> {
    const out: Array<number | null> = new Array(values.length).fill(null);
    if (period <= 0 || values.length < period) return out;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    let ema = sum / period;
    out[period - 1] = ema;
    const k = 2 / (period + 1);
    for (let i = period; i < values.length; i++) {
        ema = (values[i] - ema) * k + ema;
        out[i] = ema;
    }
    return out;
}

function calcWmaSeries(values: number[], period: number): Array<number | null> {
    const out: Array<number | null> = new Array(values.length).fill(null);
    if (period <= 0 || values.length < period) return out;
    const denom = (period * (period + 1)) / 2;
    for (let i = period - 1; i < values.length; i++) {
        let weighted = 0;
        for (let j = 0; j < period; j++) {
            weighted += values[i - period + 1 + j] * (j + 1);
        }
        out[i] = weighted / denom;
    }
    return out;
}

function calcRsiSeries(closes: number[], period = 14): Array<number | null> {
    const out: Array<number | null> = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;

    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
        const diff = closes[i] - closes[i - 1];
        if (diff >= 0) gainSum += diff;
        else lossSum += -diff;
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

    for (let i = period + 1; i < closes.length; i++) {
        const diff = closes[i] - closes[i - 1];
        const gain = diff > 0 ? diff : 0;
        const loss = diff < 0 ? -diff : 0;
        avgGain = (avgGain * (period - 1) + gain) / period;
        avgLoss = (avgLoss * (period - 1) + loss) / period;
        out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
}

function calcSmaNullable(values: Array<number | null>, period: number): Array<number | null> {
    const out: Array<number | null> = new Array(values.length).fill(null);
    for (let i = period - 1; i < values.length; i++) {
        let sum = 0;
        let ok = true;
        for (let j = i - period + 1; j <= i; j++) {
            const v = values[j];
            if (v === null || !Number.isFinite(v)) {
                ok = false;
                break;
            }
            sum += v;
        }
        if (ok) out[i] = sum / period;
    }
    return out;
}

function calcStochSeries(
    highs: number[],
    lows: number[],
    closes: number[],
    kPeriod = 14,
    smoothK = 3,
    smoothD = 3,
): { k: Array<number | null>; d: Array<number | null> } {
    const rawK: Array<number | null> = new Array(closes.length).fill(null);
    for (let i = kPeriod - 1; i < closes.length; i++) {
        let hi = -Infinity;
        let lo = Infinity;
        for (let j = i - kPeriod + 1; j <= i; j++) {
            if (highs[j] > hi) hi = highs[j];
            if (lows[j] < lo) lo = lows[j];
        }
        const span = hi - lo;
        rawK[i] = span > 1e-12 ? ((closes[i] - lo) / span) * 100 : 50;
    }
    const k = calcSmaNullable(rawK, smoothK);
    const d = calcSmaNullable(k, smoothD);
    return { k, d };
}

function calcCciSeries(highs: number[], lows: number[], closes: number[], period = 20): Array<number | null> {
    const out: Array<number | null> = new Array(closes.length).fill(null);
    if (closes.length < period) return out;
    const tp = closes.map((c, i) => (highs[i] + lows[i] + c) / 3);
    const sma = calcSmaSeries(tp, period);
    for (let i = period - 1; i < tp.length; i++) {
        const mean = sma[i];
        if (mean === null) continue;
        let madSum = 0;
        for (let j = i - period + 1; j <= i; j++) {
            madSum += Math.abs(tp[j] - mean);
        }
        const mad = madSum / period;
        out[i] = mad > 1e-12 ? (tp[i] - mean) / (0.015 * mad) : 0;
    }
    return out;
}

function calcAdx(
    highs: number[],
    lows: number[],
    closes: number[],
    period = 14,
): { adx: number; plusDi: number; minusDi: number } | null {
    const len = closes.length;
    if (len < period * 2 + 1) return null;

    const tr: number[] = [];
    const plusDm: number[] = [];
    const minusDm: number[] = [];
    for (let i = 1; i < len; i++) {
        const up = highs[i] - highs[i - 1];
        const down = lows[i - 1] - lows[i];
        plusDm.push(up > down && up > 0 ? up : 0);
        minusDm.push(down > up && down > 0 ? down : 0);
        tr.push(Math.max(
            highs[i] - lows[i],
            Math.abs(highs[i] - closes[i - 1]),
            Math.abs(lows[i] - closes[i - 1]),
        ));
    }

    let smoothTr = 0;
    let smoothPlus = 0;
    let smoothMinus = 0;
    for (let i = 0; i < period; i++) {
        smoothTr += tr[i];
        smoothPlus += plusDm[i];
        smoothMinus += minusDm[i];
    }

    const dxList: number[] = [];
    let lastPlusDi = 0;
    let lastMinusDi = 0;

    for (let i = period; i < tr.length; i++) {
        if (i > period) {
            smoothTr = smoothTr - smoothTr / period + tr[i];
            smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
            smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
        }
        const plusDi = smoothTr > 1e-12 ? (smoothPlus / smoothTr) * 100 : 0;
        const minusDi = smoothTr > 1e-12 ? (smoothMinus / smoothTr) * 100 : 0;
        const diSum = plusDi + minusDi;
        const dx = diSum > 1e-12 ? (Math.abs(plusDi - minusDi) / diSum) * 100 : 0;
        dxList.push(dx);
        lastPlusDi = plusDi;
        lastMinusDi = minusDi;
    }

    if (dxList.length < period) return null;
    let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < dxList.length; i++) {
        adx = (adx * (period - 1) + dxList[i]) / period;
    }
    if (!Number.isFinite(adx) || !Number.isFinite(lastPlusDi) || !Number.isFinite(lastMinusDi)) {
        return null;
    }
    return { adx, plusDi: lastPlusDi, minusDi: lastMinusDi };
}

function calcWilliamsRSeries(highs: number[], lows: number[], closes: number[], period = 14): Array<number | null> {
    const out: Array<number | null> = new Array(closes.length).fill(null);
    for (let i = period - 1; i < closes.length; i++) {
        let hi = -Infinity;
        let lo = Infinity;
        for (let j = i - period + 1; j <= i; j++) {
            if (highs[j] > hi) hi = highs[j];
            if (lows[j] < lo) lo = lows[j];
        }
        const span = hi - lo;
        out[i] = span > 1e-12 ? ((hi - closes[i]) / span) * -100 : -50;
    }
    return out;
}

function calcUltimateOscillator(highs: number[], lows: number[], closes: number[]): number | null {
    const len = closes.length;
    if (len < 29) return null;
    const bp: number[] = [];
    const tr: number[] = [];
    for (let i = 1; i < len; i++) {
        const minLow = Math.min(lows[i], closes[i - 1]);
        const maxHigh = Math.max(highs[i], closes[i - 1]);
        bp.push(closes[i] - minLow);
        tr.push(maxHigh - minLow);
    }
    const avgRatio = (p: number): number | null => {
        if (bp.length < p) return null;
        let bpSum = 0;
        let trSum = 0;
        for (let i = bp.length - p; i < bp.length; i++) {
            bpSum += bp[i];
            trSum += tr[i];
        }
        return trSum > 1e-12 ? bpSum / trSum : 0;
    };
    const a7 = avgRatio(7);
    const a14 = avgRatio(14);
    const a28 = avgRatio(28);
    if (a7 === null || a14 === null || a28 === null) return null;
    const uo = (100 * (4 * a7 + 2 * a14 + a28)) / 7;
    return Number.isFinite(uo) ? uo : null;
}

function calcHmaLast(closes: number[], period = 9): number | null {
    const half = Math.max(1, Math.floor(period / 2));
    const sqrtP = Math.max(1, Math.round(Math.sqrt(period)));
    if (closes.length < period + sqrtP) return null;
    const wmaHalf = calcWmaSeries(closes, half);
    const wmaFull = calcWmaSeries(closes, period);
    const diff: number[] = [];
    for (let i = 0; i < closes.length; i++) {
        const h = wmaHalf[i];
        const f = wmaFull[i];
        if (h !== null && f !== null) diff.push(2 * h - f);
    }
    const hma = calcWmaSeries(diff, sqrtP);
    return hma.length > 0 ? finiteOrNull(hma[hma.length - 1]) : null;
}

export function buildGroupSummary(
    indicators: TechnicalIndicatorSignal[],
    overrideScore?: number | null,
): TechnicalGroupSummary {
    let buy = 0;
    let neutral = 0;
    let sell = 0;
    for (const item of indicators) {
        if (item.action === 'buy') buy++;
        else if (item.action === 'sell') sell++;
        else neutral++;
    }
    const total = buy + neutral + sell;
    const computedScore = total > 0 ? (buy - sell) / total : 0;
    const score = typeof overrideScore === 'number' && Number.isFinite(overrideScore)
        ? Math.max(-1, Math.min(1, overrideScore))
        : computedScore;
    return {
        score,
        label: scoreToRatingLabel(score),
        buy,
        neutral,
        sell,
        indicators,
    };
}

function maAction(maVal: number, close: number): TechnicalAction {
    const tol = Math.max(1e-9, Math.abs(close) * 1e-6);
    if (maVal < close - tol) return 'buy';
    if (maVal > close + tol) return 'sell';
    return 'neutral';
}

export function computeTechnicalSummary(
    rawBars: OhlcvBar[],
    timeframe: TechnicalTimeframe = '1d',
): TechnicalSummary | null {
    if (!Array.isArray(rawBars)) return null;
    const bars = rawBars
        .filter((b) => (
            b != null
            && Number.isFinite(b.close) && b.close > 0
            && Number.isFinite(b.high) && b.high > 0
            && Number.isFinite(b.low) && b.low > 0
        ))
        .sort((a, b) => a.timestampSec - b.timestampSec);

    if (bars.length < 15) return null;

    const highs = bars.map((b) => b.high);
    const lows = bars.map((b) => b.low);
    const closes = bars.map((b) => b.close);
    const volumes = bars.map((b) => (Number.isFinite(b.volume) && b.volume >= 0 ? b.volume : 0));
    const last = bars.length - 1;
    const lastClose = closes[last];

    // 11 Oscillators
    const oscillators: TechnicalIndicatorSignal[] = [];

    // 1. RSI (14)
    const rsiSeries = calcRsiSeries(closes, 14);
    const rsiVal = rsiSeries[last];
    const rsiPrev = last > 0 ? rsiSeries[last - 1] : null;
    if (rsiVal !== null) {
        let action: TechnicalAction = 'neutral';
        if (rsiVal < 30 && rsiPrev !== null && rsiVal > rsiPrev) action = 'buy';
        else if (rsiVal > 70 && rsiPrev !== null && rsiVal < rsiPrev) action = 'sell';
        oscillators.push({ id: 'rsi14', name: 'RSI (14)', value: rsiVal, action });
    }

    // 2. Stochastic %K (14, 3, 3)
    const stoch = calcStochSeries(highs, lows, closes, 14, 3, 3);
    const kVal = stoch.k[last];
    const dVal = stoch.d[last];
    if (kVal !== null && dVal !== null) {
        let action: TechnicalAction = 'neutral';
        if (kVal < 20 && kVal > dVal) action = 'buy';
        else if (kVal > 80 && kVal < dVal) action = 'sell';
        oscillators.push({ id: 'stochK', name: 'Stochastic %K (14,3,3)', value: kVal, action });
    }

    // 3. CCI (20)
    const cciSeries = calcCciSeries(highs, lows, closes, 20);
    const cciVal = cciSeries[last];
    const cciPrev = last > 0 ? cciSeries[last - 1] : null;
    if (cciVal !== null) {
        let action: TechnicalAction = 'neutral';
        if (cciVal < -100 && cciPrev !== null && cciVal > cciPrev) action = 'buy';
        else if (cciVal > 100 && cciPrev !== null && cciVal < cciPrev) action = 'sell';
        oscillators.push({ id: 'cci20', name: 'CCI (20)', value: cciVal, action });
    }

    // 4. ADX (14)
    const adxRes = calcAdx(highs, lows, closes, 14);
    if (adxRes !== null) {
        let action: TechnicalAction = 'neutral';
        if (adxRes.adx > 20 && adxRes.plusDi > adxRes.minusDi) action = 'buy';
        else if (adxRes.adx > 20 && adxRes.minusDi > adxRes.plusDi) action = 'sell';
        oscillators.push({ id: 'adx14', name: 'ADX (14)', value: adxRes.adx, action });
    }

    // 5. Awesome Oscillator (5, 34)
    if (bars.length >= 36) {
        const medians = highs.map((h, i) => (h + lows[i]) / 2);
        const sma5 = calcSmaSeries(medians, 5);
        const sma34 = calcSmaSeries(medians, 34);
        const aoAt = (idx: number): number | null => {
            const s5 = sma5[idx];
            const s34 = sma34[idx];
            return s5 !== null && s34 !== null ? s5 - s34 : null;
        };
        const ao0 = aoAt(last);
        const ao1 = aoAt(last - 1);
        const ao2 = aoAt(last - 2);
        if (ao0 !== null && ao1 !== null && ao2 !== null) {
            let action: TechnicalAction = 'neutral';
            const crossUp = ao1 <= 0 && ao0 > 0;
            const crossDown = ao1 >= 0 && ao0 < 0;
            const saucerBuy = ao0 > 0 && ao1 > 0 && ao2 > ao1 && ao0 > ao1;
            const saucerSell = ao0 < 0 && ao1 < 0 && ao2 < ao1 && ao0 < ao1;
            if (crossUp || saucerBuy) action = 'buy';
            else if (crossDown || saucerSell) action = 'sell';
            oscillators.push({ id: 'ao', name: 'Awesome Oscillator', value: ao0, action });
        }
    }

    // 6. Momentum (10)
    if (bars.length >= 11) {
        const mom = lastClose - closes[last - 10];
        if (Number.isFinite(mom)) {
            const action: TechnicalAction = mom > 0 ? 'buy' : mom < 0 ? 'sell' : 'neutral';
            oscillators.push({ id: 'mom10', name: 'Momentum (10)', value: mom, action });
        }
    }

    // 7. MACD (12, 26, 9)
    if (bars.length >= 35) {
        const ema12 = calcEmaSeries(closes, 12);
        const ema26 = calcEmaSeries(closes, 26);
        const macdLine: Array<number | null> = closes.map((_, i) => {
            const f = ema12[i];
            const s = ema26[i];
            return f !== null && s !== null ? f - s : null;
        });
        const validMacd: number[] = [];
        let firstMacdIdx = -1;
        for (let i = 0; i < macdLine.length; i++) {
            const v = macdLine[i];
            if (v !== null) {
                if (firstMacdIdx === -1) firstMacdIdx = i;
                validMacd.push(v);
            }
        }
        const sigSeries = calcEmaSeries(validMacd, 9);
        const macdVal = validMacd[validMacd.length - 1];
        const sigVal = sigSeries[sigSeries.length - 1];
        if (Number.isFinite(macdVal) && sigVal !== null && Number.isFinite(sigVal)) {
            const action: TechnicalAction = macdVal > sigVal ? 'buy' : macdVal < sigVal ? 'sell' : 'neutral';
            oscillators.push({ id: 'macd', name: 'MACD (12,26)', value: macdVal, action });
        }
    }

    // 8. Stochastic RSI Fast (14, 14, 3, 3)
    const validRsi: number[] = [];
    for (const v of rsiSeries) {
        if (v !== null) validRsi.push(v);
    }
    if (validRsi.length >= 19) {
        const sRsi = calcStochSeries(validRsi, validRsi, validRsi, 14, 3, 3);
        const sk = sRsi.k[sRsi.k.length - 1];
        const sd = sRsi.d[sRsi.d.length - 1];
        if (sk !== null && sd !== null) {
            let action: TechnicalAction = 'neutral';
            if (sk < 20 && sk > sd) action = 'buy';
            else if (sk > 80 && sk < sd) action = 'sell';
            oscillators.push({ id: 'stochRsi', name: 'Stoch RSI (14,14,3,3)', value: sk, action });
        }
    }

    // 9. Williams %R (14)
    const wrSeries = calcWilliamsRSeries(highs, lows, closes, 14);
    const wrVal = wrSeries[last];
    const wrPrev = last > 0 ? wrSeries[last - 1] : null;
    if (wrVal !== null) {
        let action: TechnicalAction = 'neutral';
        if (wrVal < -80 && wrPrev !== null && wrVal > wrPrev) action = 'buy';
        else if (wrVal > -20 && wrPrev !== null && wrVal < wrPrev) action = 'sell';
        oscillators.push({ id: 'wr14', name: 'Williams %R (14)', value: wrVal, action });
    }

    // 10. Bull Bear Power (13)
    const ema13 = calcEmaSeries(closes, 13);
    const e13Now = ema13[last];
    const e13Prev = last > 0 ? ema13[last - 1] : null;
    if (e13Now !== null && e13Prev !== null) {
        const bullNow = highs[last] - e13Now;
        const bullPrev = highs[last - 1] - e13Prev;
        const bearNow = lows[last] - e13Now;
        const bearPrev = lows[last - 1] - e13Prev;
        const bbpVal = bullNow + bearNow;
        let action: TechnicalAction = 'neutral';
        if (e13Now > e13Prev && bearNow < 0 && bearNow > bearPrev) action = 'buy';
        else if (e13Now < e13Prev && bullNow > 0 && bullNow < bullPrev) action = 'sell';
        oscillators.push({ id: 'bbp13', name: 'Bull Bear Power (13)', value: bbpVal, action });
    }

    // 11. Ultimate Oscillator (7, 14, 28)
    const uoVal = calcUltimateOscillator(highs, lows, closes);
    if (uoVal !== null) {
        let action: TechnicalAction = 'neutral';
        if (uoVal > 70) action = 'buy';
        else if (uoVal < 30) action = 'sell';
        oscillators.push({ id: 'uo', name: 'Ultimate Osc (7,14,28)', value: uoVal, action });
    }

    // 15 Moving Averages
    const movingAverages: TechnicalIndicatorSignal[] = [];
    const maPeriods = [10, 20, 30, 50, 100, 200];
    for (const p of maPeriods) {
        const emaVal = calcEmaSeries(closes, p)[last];
        if (emaVal !== null && Number.isFinite(emaVal)) {
            movingAverages.push({ id: `ema${p}`, name: `EMA (${p})`, value: emaVal, action: maAction(emaVal, lastClose) });
        }
        const smaVal = calcSmaSeries(closes, p)[last];
        if (smaVal !== null && Number.isFinite(smaVal)) {
            movingAverages.push({ id: `sma${p}`, name: `SMA (${p})`, value: smaVal, action: maAction(smaVal, lastClose) });
        }
    }

    // Ichimoku Base Line (Kijun-sen, 26)
    if (bars.length >= 26) {
        let hi26 = -Infinity;
        let lo26 = Infinity;
        for (let i = last - 25; i <= last; i++) {
            if (highs[i] > hi26) hi26 = highs[i];
            if (lows[i] < lo26) lo26 = lows[i];
        }
        const kijun = (hi26 + lo26) / 2;
        if (Number.isFinite(kijun)) {
            movingAverages.push({ id: 'ichimokuBase', name: 'Ichimoku Base (26)', value: kijun, action: maAction(kijun, lastClose) });
        }
    }

    // VWMA (20)
    if (bars.length >= 20) {
        let pv = 0;
        let volSum = 0;
        for (let i = last - 19; i <= last; i++) {
            pv += closes[i] * volumes[i];
            volSum += volumes[i];
        }
        if (volSum > 0) {
            const vwma = pv / volSum;
            if (Number.isFinite(vwma)) {
                movingAverages.push({ id: 'vwma20', name: 'VWMA (20)', value: vwma, action: maAction(vwma, lastClose) });
            }
        }
    }

    // Hull MA (9)
    const hmaVal = calcHmaLast(closes, 9);
    if (hmaVal !== null) {
        movingAverages.push({ id: 'hma9', name: 'Hull MA (9)', value: hmaVal, action: maAction(hmaVal, lastClose) });
    }

    if (oscillators.length === 0 && movingAverages.length === 0) return null;

    const oscGroup = buildGroupSummary(oscillators);
    const maGroup = buildGroupSummary(movingAverages);
    const summaryScore = oscillators.length > 0 && movingAverages.length > 0
        ? (oscGroup.score + maGroup.score) / 2
        : buildGroupSummary([...oscillators, ...movingAverages]).score;

    const summaryGroup: TechnicalGroupSummary = {
        score: summaryScore,
        label: scoreToRatingLabel(summaryScore),
        buy: oscGroup.buy + maGroup.buy,
        neutral: oscGroup.neutral + maGroup.neutral,
        sell: oscGroup.sell + maGroup.sell,
        indicators: [],
    };

    return {
        timeframe,
        summary: summaryGroup,
        oscillators: oscGroup,
        movingAverages: maGroup,
        source: 'computed',
    };
}
