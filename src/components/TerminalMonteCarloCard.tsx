import { useMemo, type FC } from 'react';
import { ChevronDown, ChevronRight, Eye } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import { translations, type Language } from '../translations';
import {
    MC_HORIZONS,
    MC_PATH_COUNTS,
    MC_VOL_WINDOWS,
    type MonteCarloParams,
    type MonteCarloResult,
} from '../utils/terminalMonteCarlo';

export interface TerminalMonteCarloCardProps {
    result: MonteCarloResult | null;
    loadingData: boolean;
    params: MonteCarloParams;
    onChangeParams: (patch: Partial<MonteCarloParams>) => void;
    colorScheme: MarketColorScheme;
    language: Language;
    expanded: boolean;
    onToggleExpanded: () => void;
    showOnChart: boolean;
    onToggleShowOnChart: () => void;
}

function formatMcPrice(value: number | null | undefined): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const abs = Math.abs(value);
    const digits = abs >= 1000 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
    return value.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatSignedPct(pct: number | null | undefined): string {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return '—';
    if (Math.abs(pct) < 0.05) return '0.0%';
    const sign = pct > 0 ? '+' : '−';
    return `${sign}${Math.abs(pct).toFixed(1)}%`;
}

function getToneClass(pct: number | null | undefined, colorScheme: MarketColorScheme): string {
    if (typeof pct !== 'number' || !Number.isFinite(pct) || Math.abs(pct) < 0.05) {
        return 'tone-flat';
    }
    const isUp = pct > 0;
    if (colorScheme === 'tw') {
        return isUp ? 'tone-tw-up' : 'tone-tw-down';
    }
    return isUp ? 'tone-intl-up' : 'tone-intl-down';
}

export const TerminalMonteCarloCard: FC<TerminalMonteCarloCardProps> = ({
    result,
    loadingData,
    params,
    onChangeParams,
    colorScheme,
    language,
    expanded,
    onToggleExpanded,
    showOnChart,
    onToggleShowOnChart,
}) => {
    const t = translations[language];
    const isValid = Boolean(result?.valid && result.quantiles && result.returnPct);

    const histGeometry = useMemo(() => {
        if (!result || !result.valid || result.histogram.length === 0 || !result.quantiles || !result.currentPrice) {
            return null;
        }
        const W = 340;
        const H = 120;
        const padX = 12;
        const topPad = 14;
        const botPad = 94;
        const plotW = W - padX * 2;
        const plotH = botPad - topPad;
        const bins = result.histogram;
        const maxCount = Math.max(1, ...bins.map((b) => b.count));
        const minP = bins[0].fromPrice;
        const maxP = bins[bins.length - 1].toPrice;
        const span = Math.max(1e-6, maxP - minP);
        const toX = (price: number) => padX + Math.max(0, Math.min(1, (price - minP) / span)) * plotW;

        const { p10, p25, p50, p75, p90 } = result.quantiles;
        const slotW = plotW / bins.length;
        const barW = Math.max(4, slotW - 3);

        const bars = bins.map((bin, idx) => {
            const h = bin.count > 0 ? Math.max(3, (bin.count / maxCount) * plotH) : 0;
            const zone: 'core' | 'outer' | 'tail' =
                bin.midPrice >= p25 && bin.midPrice <= p75
                    ? 'core'
                    : bin.midPrice >= p10 && bin.midPrice <= p90
                        ? 'outer'
                        : 'tail';
            return {
                idx,
                x: padX + idx * slotW + 1.5,
                y: botPad - h,
                w: barW,
                h,
                zone,
            };
        });

        return {
            W,
            H,
            topPad,
            botPad,
            bars,
            nowX: toX(result.currentPrice),
            p10X: toX(p10),
            p50X: toX(p50),
            p90X: toX(p90),
        };
    }, [result]);

    const quantileItems = isValid && result?.quantiles && result?.returnPct
        ? [
            { key: 'P10', price: result.quantiles.p10, pct: result.returnPct.p10, accent: false },
            { key: 'P25', price: result.quantiles.p25, pct: result.returnPct.p25, accent: false },
            { key: 'P50', price: result.quantiles.p50, pct: result.returnPct.p50, accent: true },
            { key: 'P75', price: result.quantiles.p75, pct: result.returnPct.p75, accent: false },
            { key: 'P90', price: result.quantiles.p90, pct: result.returnPct.p90, accent: false },
        ]
        : [];

    return (
        <section
            className={`fib-card mc-card${expanded ? ' expanded' : ''}`}
            data-testid="mc-card"
        >
            <button
                type="button"
                className="fib-card-toggle"
                data-testid="mc-card-toggle"
                aria-expanded={expanded}
                onClick={onToggleExpanded}
            >
                <span className="fib-card-title-group">
                    {expanded
                        ? <ChevronDown size={15} className="fib-chevron" aria-hidden="true" />
                        : <ChevronRight size={15} className="fib-chevron" aria-hidden="true" />}
                    <span className="fib-card-title">{t.terminalMcTitle}</span>
                </span>
                <span className="fib-card-badges">
                    {showOnChart && isValid && (
                        <span className="fib-status-badge active mc-active-badge" data-testid="mc-drawn-badge">
                            {t.terminalMcDrawnBadge}
                        </span>
                    )}
                    {!expanded && (
                        <span className="fib-status-badge">
                            {params.horizonDays}D · HV{params.volWindow}
                        </span>
                    )}
                </span>
            </button>

            {expanded && (
                <div className="fib-card-body mc-card-body" data-testid="mc-card-body">
                    <div className="fib-actions-row mc-actions-row">
                        <button
                            type="button"
                            className={`fib-action-btn mc-chart-btn${showOnChart && isValid ? ' active' : ''}`}
                            data-testid="mc-chart-toggle"
                            aria-pressed={showOnChart && isValid}
                            disabled={!isValid}
                            onClick={onToggleShowOnChart}
                        >
                            <Eye size={13} aria-hidden="true" />
                            <span>{t.terminalMcOverlayOnChart}</span>
                        </button>
                        {isValid && result && (
                            <div className="mc-meta-pills">
                                <span className="fib-status-badge">
                                    {t.terminalMcAnnualVol} {result.annualizedVolPct.toFixed(1)}%
                                    {result.volFloorApplied ? ` (${t.terminalMcVolFloor})` : ''}
                                </span>
                                {result.probAboveCurrentPct !== null && (
                                    <span className="fib-status-badge">
                                        {t.terminalMcProbUp} {result.probAboveCurrentPct.toFixed(0)}%
                                    </span>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="mc-params-stack">
                        <div className="mc-param-row">
                            <span className="mc-param-label">{t.terminalMcHorizon}</span>
                            <div className="mc-pill-group">
                                {MC_HORIZONS.map((d) => (
                                    <button
                                        key={d}
                                        type="button"
                                        className={`mc-pill-btn${params.horizonDays === d ? ' active' : ''}`}
                                        data-testid={`mc-horizon-${d}`}
                                        aria-pressed={params.horizonDays === d}
                                        onClick={() => onChangeParams({ horizonDays: d })}
                                    >
                                        {d}D
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="mc-param-split">
                            <div className="mc-param-row">
                                <span className="mc-param-label">{t.terminalMcVolWindow}</span>
                                <div className="mc-pill-group">
                                    {MC_VOL_WINDOWS.map((w) => (
                                        <button
                                            key={w}
                                            type="button"
                                            className={`mc-pill-btn${params.volWindow === w ? ' active' : ''}`}
                                            data-testid={`mc-vol-${w}`}
                                            aria-pressed={params.volWindow === w}
                                            onClick={() => onChangeParams({ volWindow: w })}
                                        >
                                            HV{w}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="mc-param-row">
                                <span className="mc-param-label">{t.terminalMcPaths}</span>
                                <div className="mc-pill-group">
                                    {MC_PATH_COUNTS.map((count) => (
                                        <button
                                            key={count}
                                            type="button"
                                            className={`mc-pill-btn${params.pathCount === count ? ' active' : ''}`}
                                            data-testid={`mc-paths-${count}`}
                                            aria-pressed={params.pathCount === count}
                                            onClick={() => onChangeParams({ pathCount: count })}
                                        >
                                            {count}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>

                    {loadingData && !result && (
                        <p className="fib-validation-msg">{t.terminalLoading}</p>
                    )}

                    {!loadingData && !isValid && (
                        <p className="fib-validation-msg is-error" data-testid="mc-error-msg" role="alert">
                            {t.terminalMcInsufficientData}
                        </p>
                    )}

                    {isValid && quantileItems.length > 0 && (
                        <>
                            <div className="mc-quantiles-grid" data-testid="mc-quantiles-grid">
                                {quantileItems.map((q) => (
                                    <div
                                        key={q.key}
                                        className={`mc-quantile-tile${q.accent ? ' is-median' : ''}`}
                                        data-testid={`mc-quantile-${q.key}`}
                                    >
                                        <span className="mc-q-label">{q.key}</span>
                                        <strong className="mc-q-price">{formatMcPrice(q.price)}</strong>
                                        <span className={`mc-q-pct ${getToneClass(q.pct, colorScheme)}`}>
                                            {formatSignedPct(q.pct)}
                                        </span>
                                    </div>
                                ))}
                            </div>

                            {histGeometry && (
                                <div className="mc-hist-wrap">
                                    <div className="mc-hist-header">
                                        <span>{t.terminalMcDistTitle}</span>
                                        <span className="mc-hist-legend">
                                            <em className="mc-leg-now">{t.terminalMcNowLabel}</em>
                                            <em className="mc-leg-med">{t.terminalMcMedianLabel}</em>
                                        </span>
                                    </div>
                                    <svg
                                        className="mc-hist-svg"
                                        data-testid="mc-histogram-svg"
                                        viewBox={`0 0 ${histGeometry.W} ${histGeometry.H}`}
                                        role="img"
                                        aria-label={t.terminalMcDistTitle}
                                    >
                                        {histGeometry.bars.map((bar) => (
                                            <rect
                                                key={bar.idx}
                                                x={bar.x}
                                                y={bar.y}
                                                width={bar.w}
                                                height={bar.h}
                                                rx={2}
                                                className={`mc-hist-bar zone-${bar.zone}`}
                                            />
                                        ))}
                                        <line
                                            x1={histGeometry.nowX}
                                            x2={histGeometry.nowX}
                                            y1={histGeometry.topPad - 4}
                                            y2={histGeometry.botPad}
                                            stroke="var(--text-muted)"
                                            strokeWidth="1.2"
                                            strokeDasharray="3 2"
                                        />
                                        <line
                                            x1={histGeometry.p50X}
                                            x2={histGeometry.p50X}
                                            y1={histGeometry.topPad - 4}
                                            y2={histGeometry.botPad}
                                            className="mc-hist-median-line"
                                            strokeWidth="1.6"
                                        />
                                        <line
                                            x1={10}
                                            x2={histGeometry.W - 10}
                                            y1={histGeometry.botPad}
                                            y2={histGeometry.botPad}
                                            stroke="var(--border-subtle)"
                                            strokeWidth="1"
                                        />
                                        <text x={histGeometry.p10X} y={110} textAnchor="middle" fontSize="8.5" fill="var(--text-muted)">
                                            P10
                                        </text>
                                        <text x={histGeometry.p50X} y={110} textAnchor="middle" fontSize="8.5" fontWeight="700" className="mc-hist-median-text">
                                            P50
                                        </text>
                                        <text x={histGeometry.p90X} y={110} textAnchor="middle" fontSize="8.5" fill="var(--text-muted)">
                                            P90
                                        </text>
                                    </svg>
                                </div>
                            )}
                        </>
                    )}

                    <p className="mc-disclaimer-box" data-testid="mc-disclaimer">
                        {t.terminalMcDisclaimer}
                    </p>
                </div>
            )}
        </section>
    );
};
