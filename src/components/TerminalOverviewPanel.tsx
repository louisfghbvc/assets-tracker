import { useEffect, useMemo, useState, type FC } from 'react';
import { ChevronDown, ChevronRight, Zap } from 'lucide-react';
import {
    formatBannerNewsTimestamp,
    formatCompactMetric,
    type FinancialPeriodPoint,
    type StockNewsItem,
    type StockOverviewData,
} from '../services/terminalInsights';
import { translations, type Language } from '../translations';

export interface TerminalOverviewPanelProps {
    symbol: string;
    overview: StockOverviewData | null;
    loading: boolean;
    error: string | null;
    latestNews: StockNewsItem | null;
    newsLoading: boolean;
    livePrice: number | null;
    language: Language;
    onOpenNewsTab: () => void;
    onSelectNews?: (item: StockNewsItem) => void;
    onRetry: () => void;
}

function formatPriceMetric(value: number | null | undefined, currency?: string): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const abs = Math.abs(value);
    const digits = abs >= 1000 ? 1 : abs >= 1 ? 2 : 4;
    const formatted = value.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
    return currency ? `${formatted} ${currency}` : formatted;
}

function formatRatioMetric(value: number | null | undefined): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    return value.toFixed(2);
}

function formatPercentMetric(value: number | null | undefined): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    return `${value.toFixed(2)}%`;
}

function formatMarginLine(amount: number | null, marginPct: number | null, currency: string): string {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
    const compact = formatCompactMetric(amount, currency);
    if (typeof marginPct === 'number' && Number.isFinite(marginPct)) {
        return `${compact} (${marginPct.toFixed(1)}%)`;
    }
    return compact;
}

export const TerminalOverviewPanel: FC<TerminalOverviewPanelProps> = ({
    symbol,
    overview,
    loading,
    error,
    latestNews,
    newsLoading,
    livePrice,
    language,
    onOpenNewsTab,
    onSelectNews,
    onRetry,
}) => {
    const t = translations[language];
    const [showMoreFinancials, setShowMoreFinancials] = useState(false);
    const [earningsMode, setEarningsMode] = useState<'annual' | 'quarterly'>('annual');
    const [selectedPeriodIndex, setSelectedPeriodIndex] = useState<number | null>(null);

    useEffect(() => {
        setShowMoreFinancials(false);
        setSelectedPeriodIndex(null);
    }, [symbol]);

    useEffect(() => {
        setSelectedPeriodIndex(null);
    }, [earningsMode]);

    const effectiveStats = useMemo(() => {
        if (!overview) return null;
        const activePrice =
            typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
                ? livePrice
                : overview.currentPrice;

        const isEquity = overview.assetKind === 'equity';
        const marketCap = isEquity && activePrice !== null && overview.sharesOutstanding !== null
            ? activePrice * overview.sharesOutstanding
            : overview.marketCap;

        const peTtm = isEquity && activePrice !== null && overview.basicEpsTtm !== null && overview.basicEpsTtm > 0
            ? activePrice / overview.basicEpsTtm
            : overview.peTtm;

        const divYieldPct =
            overview.assetKind !== 'crypto'
            && overview.assetKind !== 'index'
            && overview.trailingDividendPerShare !== null
            && overview.trailingDividendPerShare > 0
            && activePrice !== null
            && activePrice > 0
                ? overview.dividendYieldPct ?? ((overview.trailingDividendPerShare / activePrice) * 100)
                : overview.dividendYieldPct;

        return {
            activePrice,
            marketCap: marketCap !== null && Number.isFinite(marketCap) ? marketCap : null,
            peTtm: peTtm !== null && Number.isFinite(peTtm) ? peTtm : null,
            dividendYieldPct: divYieldPct !== null && Number.isFinite(divYieldPct) ? divYieldPct : null,
        };
    }, [overview, livePrice]);

    const keyStatRows = useMemo(() => {
        if (!overview || !effectiveStats) return [];
        const cur = overview.currency;
        const rows: Array<{ key: string; label: string; value: string }> = [
            {
                key: 'volume',
                label: t.terminalStatVolume,
                value: formatCompactMetric(overview.volume),
            },
            {
                key: 'avgVolume30d',
                label: t.terminalStatAvgVolume30d,
                value: formatCompactMetric(overview.avgVolume30d),
            },
        ];

        if (overview.assetKind === 'equity') {
            rows.push(
                {
                    key: 'marketCap',
                    label: t.terminalStatMarketCap,
                    value: formatCompactMetric(effectiveStats.marketCap, cur),
                },
                {
                    key: 'dividendYield',
                    label: t.terminalStatDividendYield,
                    value: formatPercentMetric(effectiveStats.dividendYieldPct),
                },
                {
                    key: 'peTtm',
                    label: t.terminalStatPeTtm,
                    value: formatRatioMetric(effectiveStats.peTtm),
                },
                {
                    key: 'basicEpsTtm',
                    label: t.terminalStatBasicEps,
                    value: formatPriceMetric(overview.basicEpsTtm, cur),
                },
                {
                    key: 'netIncomeFy',
                    label: t.terminalStatNetIncomeFy,
                    value: formatCompactMetric(overview.netIncomeFy, cur),
                },
                {
                    key: 'revenueFy',
                    label: t.terminalStatRevenueFy,
                    value: formatCompactMetric(overview.revenueFy, cur),
                },
                {
                    key: 'sharesOutstanding',
                    label: t.terminalStatShares,
                    value: formatCompactMetric(overview.sharesOutstanding),
                },
                {
                    key: 'beta1y',
                    label: t.terminalStatBeta1y,
                    value: formatRatioMetric(overview.beta1y),
                },
            );
            return rows;
        }

        if (overview.assetKind === 'etf') {
            rows.push({
                key: 'dividendYield',
                label: t.terminalStatDividendYield,
                value: formatPercentMetric(effectiveStats.dividendYieldPct),
            });
        }
        if (overview.assetKind !== 'crypto' && overview.beta1y !== null) {
            rows.push({
                key: 'beta1y',
                label: t.terminalStatBeta1y,
                value: formatRatioMetric(overview.beta1y),
            });
        }
        if (overview.fiftyTwoWeekHigh !== null && overview.fiftyTwoWeekLow !== null) {
            rows.push({
                key: 'range52w',
                label: t.terminalStat52wRange,
                value: `${formatPriceMetric(overview.fiftyTwoWeekLow)} – ${formatPriceMetric(overview.fiftyTwoWeekHigh)}`,
            });
        }
        return rows;
    }, [overview, effectiveStats, t]);

    const hasAnnual = (overview?.annualEarnings.length ?? 0) > 0;
    const hasQuarterly = (overview?.quarterlyEarnings.length ?? 0) > 0;
    const activeEarningsMode: 'annual' | 'quarterly' =
        earningsMode === 'annual' && !hasAnnual && hasQuarterly
            ? 'quarterly'
            : earningsMode === 'quarterly' && !hasQuarterly && hasAnnual
                ? 'annual'
                : earningsMode;

    const earningsSeries: FinancialPeriodPoint[] = useMemo(() => {
        if (!overview || overview.assetKind !== 'equity') return [];
        const preferred = activeEarningsMode === 'annual' ? overview.annualEarnings : overview.quarterlyEarnings;
        if (preferred.length > 0) return preferred;
        return activeEarningsMode === 'annual' ? overview.quarterlyEarnings : overview.annualEarnings;
    }, [overview, activeEarningsMode]);
    const activePeriodIdx = earningsSeries.length === 0
        ? -1
        : Math.min(
            selectedPeriodIndex ?? (earningsSeries.length - 1),
            earningsSeries.length - 1,
        );
    const activePeriod = activePeriodIdx >= 0 ? earningsSeries[activePeriodIdx] : null;

    const chartGeometry = useMemo(() => {
        if (earningsSeries.length === 0) return null;
        const chartWidth = 340;
        const topPad = 14;
        const bottomPad = 132;
        const plotHeight = bottomPad - topPad;

        const allValues: number[] = [];
        for (const p of earningsSeries) {
            if (typeof p.revenue === 'number' && Number.isFinite(p.revenue)) allValues.push(p.revenue);
            if (typeof p.netIncome === 'number' && Number.isFinite(p.netIncome)) allValues.push(p.netIncome);
        }
        const maxVal = Math.max(0, ...allValues);
        const minVal = Math.min(0, ...allValues);
        const span = Math.max(maxVal - minVal, 1);

        const zeroY = topPad + (maxVal / span) * plotHeight;
        const slotWidth = chartWidth / earningsSeries.length;
        const barWidth = Math.min(18, Math.max(9, Math.floor(slotWidth * 0.28)));
        const barGap = 4;

        const bars = earningsSeries.map((pt, idx) => {
            const centerX = slotWidth * idx + slotWidth / 2;
            const revVal = pt.revenue ?? 0;
            const netVal = pt.netIncome ?? 0;

            const toBar = (val: number | null, x: number) => {
                if (val === null || !Number.isFinite(val)) {
                    return { x, y: zeroY, width: barWidth, height: 0, negative: false };
                }
                const scaled = (Math.abs(val) / span) * plotHeight;
                const height = Math.max(scaled, val === 0 ? 1 : 3);
                if (val >= 0) {
                    return { x, y: zeroY - height, width: barWidth, height, negative: false };
                }
                return { x, y: zeroY, width: barWidth, height, negative: true };
            };

            return {
                idx,
                pt,
                slotX: slotWidth * idx + 4,
                slotW: Math.max(slotWidth - 8, 24),
                centerX,
                revBar: toBar(pt.revenue, centerX - barWidth - barGap / 2),
                netBar: toBar(pt.netIncome, centerX + barGap / 2),
                isNegativeNet: netVal < 0,
                revNonZero: revVal !== 0,
            };
        });

        return { chartWidth, zeroY, bottomY: 148, bars };
    }, [earningsSeries]);

    const range52wPct = useMemo(() => {
        if (!overview || !effectiveStats) return null;
        const low = overview.fiftyTwoWeekLow;
        const high = overview.fiftyTwoWeekHigh;
        const cur = effectiveStats.activePrice;
        if (low === null || high === null || cur === null) return null;
        if (high <= low) return 50;
        return Math.max(0, Math.min(100, ((cur - low) / (high - low)) * 100));
    }, [overview, effectiveStats]);

    const flashTimestamp = latestNews ? formatBannerNewsTimestamp(latestNews.publishedAt, language) : '';

    return (
        <div className="terminal-panel-scroll" data-testid="terminal-overview-panel">
            {/* Top Flash News Banner */}
            {newsLoading && !latestNews && (
                <div className="terminal-flash-news skeleton" aria-hidden="true">
                    <span className="flash-skeleton-line" />
                </div>
            )}

            {latestNews && (
                <button
                    type="button"
                    className="terminal-flash-news"
                    data-testid="terminal-flash-news"
                    onClick={() => {
                        onOpenNewsTab();
                        if (onSelectNews) {
                            onSelectNews(latestNews);
                        }
                    }}
                >
                    <Zap size={13} className="flash-bolt-icon" aria-hidden="true" />
                    <span className="flash-news-text">
                        {flashTimestamp ? <span className="flash-news-time">{flashTimestamp} · </span> : null}
                        <span>{latestNews.title}</span>
                    </span>
                    <ChevronRight size={15} className="flash-chevron" aria-hidden="true" />
                </button>
            )}

            {loading && !overview && (
                <div className="overview-section-card" data-testid="terminal-overview-loading">
                    <div className="overview-skeleton-header" />
                    {Array.from({ length: 6 }).map((_, idx) => (
                        <div key={idx} className="overview-skeleton-row" />
                    ))}
                </div>
            )}

            {!loading && error && !overview && (
                <div className="overview-error-card" role="alert" data-testid="terminal-overview-error">
                    <p>{t.terminalOverviewError}</p>
                    <button
                        type="button"
                        className="terminal-retry-btn"
                        data-testid="overview-retry-btn"
                        onClick={onRetry}
                    >
                        {t.terminalRetry}
                    </button>
                </div>
            )}

            {overview && (
                <>
                    {/* Key Statistics Section */}
                    <section className="overview-section-card" data-testid="terminal-key-stats">
                        <div className="overview-card-header">
                            <h3>{t.terminalKeyStats}</h3>
                            {(overview.sector || overview.industry) && (
                                <span className="overview-sector-pill">
                                    {[overview.sector, overview.industry].filter(Boolean).join(' · ')}
                                </span>
                            )}
                        </div>

                        <div className="overview-stats-list">
                            {keyStatRows.map((row) => (
                                <div
                                    key={row.key}
                                    className="overview-stat-row"
                                    data-testid={`stat-row-${row.key}`}
                                >
                                    <span className="overview-stat-label">{row.label}</span>
                                    <span className="overview-stat-value">{row.value}</span>
                                </div>
                            ))}
                        </div>

                        {overview.assetKind !== 'equity' && (
                            <p className="overview-non-equity-note" data-testid="overview-non-equity-note">
                                {t.terminalNonEquityNote}
                            </p>
                        )}

                        <button
                            type="button"
                            className="overview-more-btn"
                            data-testid="overview-more-financials-btn"
                            aria-expanded={showMoreFinancials}
                            onClick={() => setShowMoreFinancials((prev) => !prev)}
                        >
                            <span>{showMoreFinancials ? t.terminalLessFinancials : t.terminalMoreFinancials}</span>
                            {showMoreFinancials ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        </button>

                        {showMoreFinancials && (
                            <div className="overview-more-panel" data-testid="overview-more-financials-panel">
                                {overview.fiftyTwoWeekLow !== null && overview.fiftyTwoWeekHigh !== null && (
                                    <div className="overview-range-52w">
                                        <div className="overview-range-header">
                                            <span>{t.terminalStat52wRange}</span>
                                            <span>
                                                {formatPriceMetric(overview.fiftyTwoWeekLow)} – {formatPriceMetric(overview.fiftyTwoWeekHigh)}
                                            </span>
                                        </div>
                                        <div className="overview-range-track">
                                            <div
                                                className="overview-range-fill"
                                                style={{ width: `${range52wPct ?? 50}%` }}
                                            />
                                            <span
                                                className="overview-range-dot"
                                                style={{ left: `${range52wPct ?? 50}%` }}
                                            />
                                        </div>
                                    </div>
                                )}

                                {overview.assetKind === 'equity' && (
                                    <div className="overview-stats-list compact">
                                        <div className="overview-stat-row" data-testid="stat-row-grossProfit">
                                            <span className="overview-stat-label">{t.terminalStatGrossProfit}</span>
                                            <span className="overview-stat-value">
                                                {formatMarginLine(overview.grossProfitFy, overview.grossMarginPct, overview.currency)}
                                            </span>
                                        </div>
                                        <div className="overview-stat-row" data-testid="stat-row-operatingIncome">
                                            <span className="overview-stat-label">{t.terminalStatOperatingIncome}</span>
                                            <span className="overview-stat-value">
                                                {formatMarginLine(overview.operatingIncomeFy, overview.operatingMarginPct, overview.currency)}
                                            </span>
                                        </div>
                                        <div className="overview-stat-row" data-testid="stat-row-freeCashFlow">
                                            <span className="overview-stat-label">{t.terminalStatFcf}</span>
                                            <span className="overview-stat-value">
                                                {formatCompactMetric(overview.freeCashFlowFy, overview.currency)}
                                            </span>
                                        </div>
                                        <div className="overview-stat-row" data-testid="stat-row-dividendsPaid">
                                            <span className="overview-stat-label">{t.terminalStatDivPaid}</span>
                                            <span className="overview-stat-value">
                                                {formatCompactMetric(overview.annualCashDividendsPaid, overview.currency)}
                                            </span>
                                        </div>
                                        {overview.pbRatio !== null && (
                                            <div className="overview-stat-row" data-testid="stat-row-pbRatio">
                                                <span className="overview-stat-label">{t.terminalStatPbRatio}</span>
                                                <span className="overview-stat-value">
                                                    {formatRatioMetric(overview.pbRatio)}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </section>

                    {/* Earnings Annual / Quarterly Section */}
                    {overview.assetKind === 'equity' && (hasAnnual || hasQuarterly) && chartGeometry && (
                        <section className="overview-section-card" data-testid="terminal-earnings-section">
                            <div className="overview-card-header">
                                <h3>{t.terminalEarningsTitle}</h3>
                                <div className="earnings-mode-toggle" role="group" aria-label={t.terminalEarningsTitle}>
                                    <button
                                        type="button"
                                        data-testid="earnings-mode-annual"
                                        aria-pressed={activeEarningsMode === 'annual'}
                                        disabled={!hasAnnual}
                                        className={`earnings-mode-btn${activeEarningsMode === 'annual' ? ' active' : ''}`}
                                        onClick={() => setEarningsMode('annual')}
                                    >
                                        {t.terminalEarningsAnnual}
                                    </button>
                                    <button
                                        type="button"
                                        data-testid="earnings-mode-quarterly"
                                        aria-pressed={activeEarningsMode === 'quarterly'}
                                        disabled={!hasQuarterly}
                                        className={`earnings-mode-btn${activeEarningsMode === 'quarterly' ? ' active' : ''}`}
                                        onClick={() => setEarningsMode('quarterly')}
                                    >
                                        {t.terminalEarningsQuarterly}
                                    </button>
                                </div>
                            </div>

                            {activePeriod && (
                                <div className="earnings-summary-strip" data-testid="earnings-selected-summary">
                                    <span className="earnings-summary-date">{activePeriod.asOfDate}</span>
                                    <span className="earnings-summary-metric revenue">
                                        {t.terminalEarningsRevenue}:{' '}
                                        <strong>{formatCompactMetric(activePeriod.revenue, activePeriod.currency)}</strong>
                                    </span>
                                    <span className={`earnings-summary-metric net${(activePeriod.netIncome ?? 0) < 0 ? ' negative' : ''}`}>
                                        {t.terminalEarningsNetIncome}:{' '}
                                        <strong>{formatCompactMetric(activePeriod.netIncome, activePeriod.currency)}</strong>
                                    </span>
                                    <span className="earnings-summary-metric margin">
                                        {t.terminalEarningsNetMargin}:{' '}
                                        <strong>{formatPercentMetric(activePeriod.netMarginPct)}</strong>
                                    </span>
                                </div>
                            )}

                            <svg
                                className="earnings-chart-svg"
                                data-testid="earnings-chart"
                                viewBox={`0 0 ${chartGeometry.chartWidth} 156`}
                                role="img"
                                aria-label={t.terminalEarningsTitle}
                            >
                                <line
                                    x1={4}
                                    x2={chartGeometry.chartWidth - 4}
                                    y1={chartGeometry.zeroY}
                                    y2={chartGeometry.zeroY}
                                    stroke="var(--border-subtle)"
                                    strokeDasharray="3 3"
                                />
                                {chartGeometry.bars.map((bar) => {
                                    const selected = bar.idx === activePeriodIdx;
                                    return (
                                        <g
                                            key={bar.pt.asOfDate}
                                            className="earnings-bar-group"
                                            onClick={() => setSelectedPeriodIndex(bar.idx)}
                                        >
                                            <rect
                                                x={bar.slotX}
                                                y={6}
                                                width={bar.slotW}
                                                height={128}
                                                rx={6}
                                                fill={selected ? 'rgba(var(--primary-rgb), 0.12)' : 'transparent'}
                                            />
                                            <rect
                                                x={bar.revBar.x}
                                                y={bar.revBar.y}
                                                width={bar.revBar.width}
                                                height={bar.revBar.height}
                                                rx={3}
                                                fill="var(--market-tw)"
                                                opacity={selected ? 1 : 0.72}
                                            />
                                            <rect
                                                x={bar.netBar.x}
                                                y={bar.netBar.y}
                                                width={bar.netBar.width}
                                                height={bar.netBar.height}
                                                rx={3}
                                                fill={bar.netBar.negative ? 'var(--accent)' : 'var(--success)'}
                                                opacity={selected ? 1 : 0.72}
                                            />
                                            <text
                                                x={bar.centerX}
                                                y={chartGeometry.bottomY}
                                                textAnchor="middle"
                                                fontSize="10"
                                                fontWeight={selected ? '700' : '500'}
                                                fill={selected ? 'var(--text-main)' : 'var(--text-muted)'}
                                            >
                                                {bar.pt.label}
                                            </text>
                                        </g>
                                    );
                                })}
                            </svg>

                            <div className="earnings-period-pills" role="group" aria-label={t.terminalEarningsTitle}>
                                {earningsSeries.map((pt, idx) => (
                                    <button
                                        key={pt.asOfDate}
                                        type="button"
                                        data-testid={`earnings-period-${idx}`}
                                        aria-pressed={idx === activePeriodIdx}
                                        className={`earnings-period-pill${idx === activePeriodIdx ? ' active' : ''}`}
                                        onClick={() => setSelectedPeriodIndex(idx)}
                                    >
                                        {pt.label}
                                    </button>
                                ))}
                            </div>

                            <div className="earnings-legend">
                                <span className="earnings-legend-item">
                                    <span className="legend-swatch revenue" />
                                    {t.terminalEarningsRevenue}
                                </span>
                                <span className="earnings-legend-item">
                                    <span className="legend-swatch net" />
                                    {t.terminalEarningsNetIncome}
                                </span>
                            </div>
                        </section>
                    )}
                </>
            )}
        </div>
    );
};
