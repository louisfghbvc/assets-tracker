// Derived from ricky5932TW/market-terminal (MIT License):
// pure client-side Fibonacci anchor detection and entry-level grid calculation.
import type { TerminalCandle } from '../services/terminalData';

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618] as const;
export type FibRatio = (typeof FIB_RATIOS)[number];

export const TERMINAL_FIBONACCI_KEY = 'terminal_fibonacci_v1';
const MAX_STORED_SYMBOLS = 200;

export interface FibonacciAnchorInfo {
    baseLow: number;
    baseLowDate: string;
    source: 'window_120_400' | 'fallback_1y';
    oneYearHigh: number;
    oneYearHighDate: string;
    sampleBars: number;
}

export type FibonacciZone = 'base' | 'retracement' | 'golden' | 'target' | 'extension';

export interface FibonacciLevel {
    ratio: FibRatio;
    label: string;
    price: number;
    diffFromCurrentPct: number | null;
    zone: FibonacciZone;
    color: string;
}

export type FibonacciValidationError = 'invalid_base' | 'invalid_target' | 'target_not_above_base';

export interface FibonacciGridResult {
    valid: boolean;
    error: FibonacciValidationError | null;
    baseLow: number | null;
    targetHigh: number | null;
    span: number | null;
    levels: FibonacciLevel[];
}

export interface SymbolFibonacciConfig {
    targetPrice: number | null;
    customBaseLow: number | null;
}

const FIB_COLORS: Record<FibRatio, string> = {
    0: '#94a3b8',
    0.236: '#60a5fa',
    0.382: '#22d3ee',
    0.5: '#f59e0b',
    0.618: '#eab308',
    0.786: '#fb923c',
    1: '#22c55e',
    1.618: '#a78bfa',
    2.618: '#f472b6',
};

function getFibZone(ratio: FibRatio): FibonacciZone {
    if (ratio === 0) return 'base';
    if (ratio === 1) return 'target';
    if (ratio === 0.382 || ratio === 0.5 || ratio === 0.618) return 'golden';
    if (ratio === 1.618 || ratio === 2.618) return 'extension';
    return 'retracement';
}

function formatFibLabel(ratio: FibRatio): string {
    if (ratio === 0) return '0.0';
    if (ratio === 1) return '1.0';
    return String(ratio);
}

function normalizeSymbolKey(symbol: string): string {
    return symbol.trim().toUpperCase();
}

function positiveFiniteOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function findFibonacciAnchor(dailyBars: TerminalCandle[]): FibonacciAnchorInfo | null {
    if (!Array.isArray(dailyBars) || dailyBars.length === 0) return null;

    const valid = dailyBars.filter(
        (bar) =>
            bar
            && Number.isFinite(bar.low)
            && bar.low > 0
            && Number.isFinite(bar.high)
            && bar.high > 0,
    );
    if (valid.length === 0) return null;

    const hasWindow = valid.length >= 120;
    const baseWindow = hasWindow
        ? valid.slice(-Math.min(valid.length, 400))
        : valid.slice(-252);

    let minBar = baseWindow[0];
    for (let i = 1; i < baseWindow.length; i++) {
        // On exact ties, prefer the more recent bar (<=).
        if (baseWindow[i].low <= minBar.low) {
            minBar = baseWindow[i];
        }
    }

    const oneYearWindow = valid.slice(-252);
    let maxBar = oneYearWindow[0];
    for (let i = 1; i < oneYearWindow.length; i++) {
        if (oneYearWindow[i].high >= maxBar.high) {
            maxBar = oneYearWindow[i];
        }
    }

    return {
        baseLow: minBar.low,
        baseLowDate: minBar.time,
        source: hasWindow ? 'window_120_400' : 'fallback_1y',
        oneYearHigh: maxBar.high,
        oneYearHighDate: maxBar.time,
        sampleBars: baseWindow.length,
    };
}

export function computeFibonacciGrid(
    baseLow: number | null | undefined,
    targetHigh: number | null | undefined,
    currentPrice?: number | null,
): FibonacciGridResult {
    const safeBase = positiveFiniteOrNull(baseLow);
    const safeTarget = positiveFiniteOrNull(targetHigh);

    if (safeBase === null) {
        return { valid: false, error: 'invalid_base', baseLow: null, targetHigh: safeTarget, span: null, levels: [] };
    }
    if (safeTarget === null) {
        return { valid: false, error: 'invalid_target', baseLow: safeBase, targetHigh: null, span: null, levels: [] };
    }
    if (safeTarget <= safeBase) {
        return {
            valid: false,
            error: 'target_not_above_base',
            baseLow: safeBase,
            targetHigh: safeTarget,
            span: null,
            levels: [],
        };
    }

    const span = safeTarget - safeBase;
    const safeCurrent = positiveFiniteOrNull(currentPrice);

    const levels: FibonacciLevel[] = FIB_RATIOS.map((ratio) => {
        const price = safeBase + span * ratio;
        const diffFromCurrentPct = safeCurrent !== null
            ? ((price - safeCurrent) / safeCurrent) * 100
            : null;
        return {
            ratio,
            label: formatFibLabel(ratio),
            price,
            diffFromCurrentPct,
            zone: getFibZone(ratio),
            color: FIB_COLORS[ratio],
        };
    });

    return {
        valid: true,
        error: null,
        baseLow: safeBase,
        targetHigh: safeTarget,
        span,
        levels,
    };
}

function readAllConfigs(): Record<string, SymbolFibonacciConfig> {
    if (typeof localStorage === 'undefined') return {};
    try {
        const raw = localStorage.getItem(TERMINAL_FIBONACCI_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return parsed as Record<string, SymbolFibonacciConfig>;
    } catch {
        return {};
    }
}

function writeAllConfigs(map: Record<string, SymbolFibonacciConfig>): void {
    if (typeof localStorage === 'undefined') return;
    try {
        const keys = Object.keys(map);
        const next: Record<string, SymbolFibonacciConfig> = {};
        const kept = keys.length > MAX_STORED_SYMBOLS ? keys.slice(-MAX_STORED_SYMBOLS) : keys;
        for (const key of kept) {
            next[key] = map[key];
        }
        localStorage.setItem(TERMINAL_FIBONACCI_KEY, JSON.stringify(next));
    } catch {
        // Ignore storage quota errors
    }
}

export function loadFibonacciConfig(symbol: string): SymbolFibonacciConfig {
    const key = normalizeSymbolKey(symbol);
    if (!key) return { targetPrice: null, customBaseLow: null };
    const map = readAllConfigs();
    const entry = map[key];
    if (!entry || typeof entry !== 'object') {
        return { targetPrice: null, customBaseLow: null };
    }
    return {
        targetPrice: positiveFiniteOrNull(entry.targetPrice),
        customBaseLow: positiveFiniteOrNull(entry.customBaseLow),
    };
}

export function saveFibonacciConfig(symbol: string, config: SymbolFibonacciConfig): void {
    const key = normalizeSymbolKey(symbol);
    if (!key) return;
    const targetPrice = positiveFiniteOrNull(config.targetPrice);
    const customBaseLow = positiveFiniteOrNull(config.customBaseLow);
    const map = readAllConfigs();
    if (targetPrice === null && customBaseLow === null) {
        delete map[key];
    } else {
        // Re-insert so recently updated symbols stay within the LRU-like tail cap.
        delete map[key];
        map[key] = { targetPrice, customBaseLow };
    }
    writeAllConfigs(map);
}

export function clearFibonacciConfig(symbol: string): void {
    const key = normalizeSymbolKey(symbol);
    if (!key) return;
    const map = readAllConfigs();
    if (key in map) {
        delete map[key];
        writeAllConfigs(map);
    }
}
