import { useEffect, useMemo, useState, type FC } from 'react';
import { ChevronDown, ChevronRight, Eye, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import { translations, type Language } from '../translations';
import type {
    FibonacciAnchorInfo,
    FibonacciGridResult,
    FibonacciZone,
    SymbolFibonacciConfig,
} from '../utils/terminalFibonacci';

export interface TerminalFibonacciCardProps {
    symbol: string;
    anchor: FibonacciAnchorInfo | null;
    loadingAnchor: boolean;
    currentPrice: number | null;
    analystTargetMean?: number | null;
    colorScheme: MarketColorScheme;
    language: Language;
    expanded: boolean;
    onToggleExpanded: () => void;
    config: SymbolFibonacciConfig;
    onChangeConfig: (next: SymbolFibonacciConfig) => void;
    onClearConfig: () => void;
    showOnChart: boolean;
    onToggleShowOnChart: () => void;
    grid: FibonacciGridResult;
}

function formatFibPrice(value: number | null | undefined): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const abs = Math.abs(value);
    const digits = abs >= 1000 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
    return value.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatPlainPriceInput(value: number | null | undefined): string {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '';
    const abs = Math.abs(value);
    const digits = abs >= 1000 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
    return Number(value.toFixed(digits)).toString();
}

function parsePositiveInput(raw: string): number | null {
    const cleaned = raw.replace(/,/g, '').trim();
    if (!cleaned) return null;
    const num = Number(cleaned);
    if (!Number.isFinite(num) || num <= 0) return null;
    return num;
}

function formatDiffPct(pct: number | null): string {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return '—';
    if (Math.abs(pct) < 0.05) return '0.0%';
    const sign = pct > 0 ? '+' : '−';
    return `${sign}${Math.abs(pct).toFixed(1)}%`;
}

function getDiffToneClass(pct: number | null, colorScheme: MarketColorScheme): string {
    if (typeof pct !== 'number' || !Number.isFinite(pct) || Math.abs(pct) < 0.05) {
        return 'tone-flat';
    }
    const isUp = pct > 0;
    if (colorScheme === 'tw') {
        return isUp ? 'tone-tw-up' : 'tone-tw-down';
    }
    return isUp ? 'tone-intl-up' : 'tone-intl-down';
}

export const TerminalFibonacciCard: FC<TerminalFibonacciCardProps> = ({
    symbol,
    anchor,
    loadingAnchor,
    currentPrice,
    analystTargetMean = null,
    colorScheme,
    language,
    expanded,
    onToggleExpanded,
    config,
    onChangeConfig,
    onClearConfig,
    showOnChart,
    onToggleShowOnChart,
    grid,
}) => {
    const t = translations[language];
    const [baseInput, setBaseInput] = useState<string>(() => formatPlainPriceInput(config.customBaseLow));
    const [targetInput, setTargetInput] = useState<string>(() => formatPlainPriceInput(config.targetPrice));

    useEffect(() => {
        setBaseInput(formatPlainPriceInput(config.customBaseLow));
    }, [symbol, config.customBaseLow]);

    useEffect(() => {
        setTargetInput(formatPlainPriceInput(config.targetPrice));
    }, [symbol, config.targetPrice]);

    const handleBaseChange = (raw: string) => {
        setBaseInput(raw);
        const trimmed = raw.trim();
        if (!trimmed) {
            onChangeConfig({ ...config, customBaseLow: null });
            return;
        }
        const parsed = parsePositiveInput(raw);
        if (parsed !== null) {
            onChangeConfig({ ...config, customBaseLow: parsed });
        }
    };

    const handleTargetChange = (raw: string) => {
        setTargetInput(raw);
        const trimmed = raw.trim();
        if (!trimmed) {
            onChangeConfig({ ...config, targetPrice: null });
            return;
        }
        const parsed = parsePositiveInput(raw);
        if (parsed !== null) {
            onChangeConfig({ ...config, targetPrice: parsed });
        }
    };

    const handleApplyTarget = (value: number) => {
        if (!Number.isFinite(value) || value <= 0) return;
        const formatted = formatPlainPriceInput(value);
        setTargetInput(formatted);
        onChangeConfig({ ...config, targetPrice: Number(formatted) });
    };

    const handleResetBase = () => {
        setBaseInput('');
        onChangeConfig({ ...config, customBaseLow: null });
    };

    const zoneLabelMap: Record<FibonacciZone, string> = {
        base: t.terminalFibZoneBase,
        retracement: '',
        golden: t.terminalFibZoneGolden,
        target: t.terminalFibZoneTarget,
        extension: t.terminalFibZoneExt,
    };

    const nearestLabel = useMemo(() => {
        if (!grid.valid || typeof currentPrice !== 'number' || !Number.isFinite(currentPrice) || currentPrice <= 0) {
            return null;
        }
        let best = grid.levels[0];
        let bestDist = Math.abs(best.price - currentPrice);
        for (let i = 1; i < grid.levels.length; i++) {
            const dist = Math.abs(grid.levels[i].price - currentPrice);
            if (dist < bestDist) {
                bestDist = dist;
                best = grid.levels[i];
            }
        }
        return best.label;
    }, [grid, currentPrice]);

    const hasInvalidRawBase = baseInput.trim().length > 0 && parsePositiveInput(baseInput) === null;
    const hasInvalidRawTarget = targetInput.trim().length > 0 && parsePositiveInput(targetInput) === null;
    const canClear = Boolean(config.targetPrice !== null || config.customBaseLow !== null || baseInput.trim() || targetInput.trim() || showOnChart);

    const baseCaption = config.customBaseLow !== null
        ? t.terminalFibManualBase
        : loadingAnchor && !anchor
            ? t.terminalLoading
            : anchor
                ? (anchor.source === 'window_120_400' ? t.terminalFibAutoBaseWindow : t.terminalFibAutoBaseFallback)
                    .replace('{date}', anchor.baseLowDate)
                : '';

    const validationMessage = (() => {
        if (hasInvalidRawBase || hasInvalidRawTarget) {
            return t.terminalFibErrInvalidPrice;
        }
        if (grid.valid) return null;
        if (grid.error === 'target_not_above_base') {
            return t.terminalFibErrTargetBelowBase;
        }
        if (grid.error === 'invalid_target') {
            return t.terminalFibEmptyHint;
        }
        return t.terminalFibErrInvalidPrice;
    })();

    return (
        <section
            className={`fib-card${expanded ? ' expanded' : ''}`}
            data-testid="fib-card"
        >
            <button
                type="button"
                className="fib-card-toggle"
                data-testid="fib-card-toggle"
                aria-expanded={expanded}
                onClick={onToggleExpanded}
            >
                <span className="fib-card-title-group">
                    {expanded
                        ? <ChevronDown size={15} className="fib-chevron" aria-hidden="true" />
                        : <ChevronRight size={15} className="fib-chevron" aria-hidden="true" />}
                    <span className="fib-card-title">{t.terminalFibTitle}</span>
                </span>
                <span className="fib-card-badges">
                    {showOnChart && grid.valid && (
                        <span className="fib-status-badge active" data-testid="fib-drawn-badge">
                            {t.terminalFibDrawnBadge}
                        </span>
                    )}
                    {!expanded && config.targetPrice !== null && (
                        <span className="fib-status-badge">
                            {t.terminalFibTargetChip.replace('{price}', formatFibPrice(config.targetPrice))}
                        </span>
                    )}
                </span>
            </button>

            {expanded && (
                <div className="fib-card-body" data-testid="fib-card-body">
                    <div className="fib-actions-row">
                        <button
                            type="button"
                            className={`fib-action-btn${showOnChart && grid.valid ? ' active' : ''}`}
                            data-testid="fib-chart-toggle"
                            aria-pressed={showOnChart && grid.valid}
                            disabled={!grid.valid}
                            onClick={onToggleShowOnChart}
                        >
                            <Eye size={13} aria-hidden="true" />
                            <span>{t.terminalFibDrawOnChart}</span>
                        </button>
                        <button
                            type="button"
                            className="fib-action-btn subtle"
                            data-testid="fib-clear-btn"
                            disabled={!canClear}
                            onClick={() => {
                                setBaseInput('');
                                setTargetInput('');
                                onClearConfig();
                            }}
                        >
                            <Trash2 size={13} aria-hidden="true" />
                            <span>{t.terminalFibClear}</span>
                        </button>
                    </div>

                    <div className="fib-inputs-grid">
                        <div className="fib-input-group">
                            <div className="fib-input-label-row">
                                <label htmlFor="fib-base-input">{t.terminalFibBaseLabel}</label>
                                {config.customBaseLow !== null && (
                                    <button
                                        type="button"
                                        className="fib-inline-btn"
                                        data-testid="fib-reset-base-btn"
                                        onClick={handleResetBase}
                                    >
                                        <RotateCcw size={11} aria-hidden="true" />
                                        <span>{t.terminalFibResetAuto}</span>
                                    </button>
                                )}
                            </div>
                            <input
                                id="fib-base-input"
                                type="text"
                                inputMode="decimal"
                                className="fib-input"
                                data-testid="fib-base-input"
                                value={baseInput}
                                onChange={(e) => handleBaseChange(e.target.value)}
                                placeholder={
                                    anchor
                                        ? `${t.terminalFibAutoBase} ${formatFibPrice(anchor.baseLow)}`
                                        : '—'
                                }
                            />
                            {baseCaption && <span className="fib-input-hint">{baseCaption}</span>}
                        </div>

                        <div className="fib-input-group">
                            <div className="fib-input-label-row">
                                <label htmlFor="fib-target-input">{t.terminalFibTargetLabel}</label>
                            </div>
                            <input
                                id="fib-target-input"
                                type="text"
                                inputMode="decimal"
                                className="fib-input"
                                data-testid="fib-target-input"
                                value={targetInput}
                                onChange={(e) => handleTargetChange(e.target.value)}
                                placeholder={
                                    anchor
                                        ? formatFibPrice(anchor.oneYearHigh)
                                        : '0.00'
                                }
                            />
                        </div>
                    </div>

                    {(anchor?.oneYearHigh || (typeof analystTargetMean === 'number' && Number.isFinite(analystTargetMean) && analystTargetMean > 0)) && (
                        <div className="fib-quick-row">
                            {anchor?.oneYearHigh && (
                                <button
                                    type="button"
                                    className="fib-quick-chip"
                                    data-testid="fib-apply-1y-high"
                                    onClick={() => handleApplyTarget(anchor.oneYearHigh)}
                                >
                                    <Sparkles size={11} aria-hidden="true" />
                                    <span>
                                        {t.terminalFibApply1YHigh.replace('{price}', formatFibPrice(anchor.oneYearHigh))}
                                    </span>
                                </button>
                            )}
                            {typeof analystTargetMean === 'number' && Number.isFinite(analystTargetMean) && analystTargetMean > 0 && (
                                <button
                                    type="button"
                                    className="fib-quick-chip"
                                    data-testid="fib-apply-analyst-target"
                                    onClick={() => handleApplyTarget(analystTargetMean)}
                                >
                                    <span>
                                        {t.terminalFibApplyAnalyst.replace('{price}', formatFibPrice(analystTargetMean))}
                                    </span>
                                </button>
                            )}
                        </div>
                    )}

                    {validationMessage && (
                        <p
                            className={`fib-validation-msg${grid.error === 'target_not_above_base' || hasInvalidRawBase || hasInvalidRawTarget ? ' is-error' : ''}`}
                            data-testid="fib-validation-msg"
                            role={grid.error === 'target_not_above_base' || hasInvalidRawBase || hasInvalidRawTarget ? 'alert' : undefined}
                        >
                            {validationMessage}
                        </p>
                    )}

                    {grid.valid && !hasInvalidRawBase && !hasInvalidRawTarget && (
                        <div className="fib-levels-grid" data-testid="fib-levels-grid">
                            <div className="fib-level-head">
                                <span>{t.terminalFibColRatio}</span>
                                <span className="num">{t.terminalFibColPrice}</span>
                                <span className="num">{t.terminalFibColDiff}</span>
                            </div>
                            {grid.levels.map((level) => {
                                const zoneText = zoneLabelMap[level.zone];
                                const isNearest = nearestLabel === level.label;
                                return (
                                    <div
                                        key={level.label}
                                        className={`fib-level-row zone-${level.zone}${isNearest ? ' is-nearest' : ''}`}
                                        data-testid={`fib-level-${level.label}`}
                                    >
                                        <span className="fib-level-ratio">
                                            <span
                                                className="fib-color-dot"
                                                style={{ backgroundColor: level.color }}
                                                aria-hidden="true"
                                            />
                                            <strong>{level.label}</strong>
                                            {zoneText && <em className="fib-zone-tag">{zoneText}</em>}
                                        </span>
                                        <span className="fib-level-price num">{formatFibPrice(level.price)}</span>
                                        <span className={`fib-level-diff num ${getDiffToneClass(level.diffFromCurrentPct, colorScheme)}`}>
                                            {formatDiffPct(level.diffFromCurrentPct)}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    <p className="fib-disclaimer">{t.terminalFibDisclaimer}</p>
                </div>
            )}
        </section>
    );
};
