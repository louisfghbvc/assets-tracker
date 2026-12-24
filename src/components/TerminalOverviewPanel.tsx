import { useEffect, useMemo, useState, type FC } from 'react';
import { Calendar, ChevronDown, ChevronRight, Zap } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import {
    AnalystForecastCard,
    CompanyProfileCard,
    DividendsCard,
    OverviewNewsPreviewCard,
    PerformanceCard,
    RelatedSymbolsCard,
    SeasonalsCard,
    TechnicalsGaugeCard,
} from './TerminalOverviewCards';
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
    newsItems?: StockNewsItem[];
    newsLoading: boolean;
    livePrice: number | null;
    colorScheme?: MarketColorScheme;
    language: Language;
    onOpenNewsTab: () => void;
    onSelectNews?: (item: StockNewsItem) => void;
    onSelectSymbol?: (symbol: string) => void;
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
    newsItems,
    newsLoading,
    livePrice,
    colorScheme = 'intl',
    language,
    onOpenNewsTab,
    onSelectNews,
    onSelectSymbol,
    onRetry,
}) => {
    const t = translations[language];
    const [showMoreFinancials, setShowMoreFinancials] = useState(false);
    const [earningsMode, setEarningsMode] = useState<'annual' | 'quarterly' | 'eps'>('annual');
    const [selectedPeriodIndex, setSelectedPeriodIndex] = useState<number | null>(null);
    const [selectedEpsIdx, setSelectedEpsIdx] = useState<number | null>(null);

    useEffect(() => {
        setShowMoreFinancials(false);
        setSelectedPeriodIndex(null);
        setSelectedEpsIdx(null);
    }, [symbol]);

    useEffect(() => {
        setSelectedPeriodIndex(null);
        setSelectedEpsIdx(null);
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
            if (overview.etfMetrics?.aum != null) {
                rows.push({
                    key: 'aum',
                    label: t.terminalStatAum,
                    value: formatCompactMetric(overview.etfMetrics.aum, cur),
                });
            }
            if (overview.etfMetrics?.expenseRatioPct != null) {
                rows.push({
                    key: 'expenseRatio',
                    label: t.terminalStatExpenseRatio,
                    value: formatPercentMetric(overview.etfMetrics.expenseRatioPct),
                });
            }
            if (overview.etfMetrics?.nav != null) {
                rows.push({
                    key: 'nav',
                    label: t.terminalStatNav,
                    value: formatPriceMetric(overview.etfMetrics.nav, cur),
                });
            }
        }
        if (overview.assetKind === 'crypto' && overview.cryptoMetrics) {
            if (overview.cryptoMetrics.marketCap != null) {
                rows.push({
                    key: 'marketCap',
                    label: t.terminalStatMarketCap,
                    value: formatCompactMetric(overview.cryptoMetrics.marketCap, cur),
                });
            }
            if (overview.cryptoMetrics.circulatingSupply != null) {
                rows.push({
                    key: 'circSupply',
                    label: t.terminalStatCircSupply,
                    value: formatCompactMetric(overview.cryptoMetrics.circulatingSupply),
                });
            }
            if (overview.cryptoMetrics.totalSupply != null) {
                rows.push({
                    key: 'totalSupply',
                    label: t.terminalStatTotalSupply,
                    value: formatCompactMetric(overview.cryptoMetrics.totalSupply),
                });
            }
            if (overview.cryptoMetrics.maxSupply != null) {
                rows.push({
                    key: 'maxSupply',
                    label: t.terminalStatMaxSupply,
                    value: formatCompactMetric(overview.cryptoMetrics.maxSupply),
                });
            }
            if (overview.cryptoMetrics.fdv != null) {
                rows.push({
                    key: 'fdv',
                    label: t.terminalStatFdv,
                    value: formatCompactMetric(overview.cryptoMetrics.fdv, cur),
                });
            }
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
    const hasEps = (overview?.epsHistory?.length ?? 0) > 0;
    const activeEarningsMode: 'annual' | 'quarterly' | 'eps' =
        earningsMode === 'eps' && hasEps
            ? 'eps'
            : earningsMode === 'annual' && !hasAnnual && hasQuarterly
                ? 'quarterly'
                : earningsMode === 'quarterly' && !hasQuarterly && hasAnnual
                    ? 'annual'
                    : earningsMode === 'eps'
                        ? (hasAnnual ? 'annual' : 'quarterly')
                        : earningsMode;

    const earningsSeries: FinancialPeriodPoint[] = useMemo(() => {
        if (!overview || overview.assetKind !== 'equity') return [];
        const preferred = activeEarningsMode === 'quarterly' ? overview.quarterlyEarnings : overview.annualEarnings;
        if (preferred.length > 0) return preferred;
        return activeEarningsMode === 'quarterly' ? overview.annualEarnings : overview.quarterlyEarnings;
    }, [overview, activeEarningsMode]);

    const epsSeries = useMemo(() => (overview?.assetKind === 'equity' ? (overview.epsHistory ?? []) : []), [overview]);
    const activeEpsIndex = epsSeries.length > 0 ? Math.min(selectedEpsIdx ?? (epsSeries.length - 1), epsSeries.length - 1) : -1;
    const activeEps = activeEpsIndex >= 0 ? epsSeries[activeEpsIndex] : null;

    const hasPerf = Boolean(overview?.performance?.some((p) => p.returnPct !== null));
    const hasTech = Boolean(overview?.technicals && Object.keys(overview.technicals).length > 0);
    const hasForecast = Boolean(overview?.assetKind === 'equity' && overview.analystRating);
    const hasEarningsCard = Boolean(
        overview?.assetKind === 'equity'
        && (hasAnnual || hasQuarterly || hasEps || overview.upcomingEarnings),
    );
    const hasDividends = Boolean(overview?.dividends);
    const hasSeasonals = Boolean(overview?.seasonals);
    const hasAbout = Boolean(overview?.companyProfile || overview?.employees);
    const hasRelated = Boolean(overview?.relatedSymbols && overview.relatedSymbols.length > 0 && onSelectSymbol);

    const jumpItems = useMemo(() => {
        const list: Array<{ id: string; label: string }> = [
            { id: 'overview-sec-stats', label: t.terminalJumpStats },
        ];
        if (hasPerf) list.push({ id: 'overview-sec-perf', label: t.terminalJumpPerf });
        if (hasTech) list.push({ id: 'overview-sec-tech', label: t.terminalJumpTech });
        if (hasForecast) list.push({ id: 'overview-sec-forecast', label: t.terminalJumpForecast });
        if (hasEarningsCard) list.push({ id: 'overview-sec-earnings', label: t.terminalJumpEarnings });
        if (hasDividends) list.push({ id: 'overview-sec-dividends', label: t.terminalJumpDividends });
        if (hasSeasonals) list.push({ id: 'overview-sec-seasonals', label: t.terminalJumpSeasonals });
        if (hasAbout) list.push({ id: 'overview-sec-about', label: t.terminalJumpAbout });
        if (hasRelated) list.push({ id: 'overview-sec-related', label: t.terminalJumpRelated });
        return list;
    }, [t, hasPerf, hasTech, hasForecast, hasEarningsCard, hasDividends, hasSeasonals, hasAbout, hasRelated]);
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
                    {/* Section Quick Jump Strip */}
                    {jumpItems.length > 2 && (
                        <nav className="overview-jump-strip" aria-label={t.terminalSubViewOverview}>
                            {jumpItems.map((item) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    className="overview-chip-btn"
                                    onClick={() => {
                                        document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                    }}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </nav>
                    )}

                    {/* Key Statistics Section */}
                    <section id="overview-sec-stats" className="overview-section-card" data-testid="terminal-key-stats">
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
                                        {overview.extendedRatios?.forwardPe != null && (
                                            <div className="overview-stat-row" data-testid="stat-row-forwardPe">
                                                <span className="overview-stat-label">{t.terminalStatForwardPe}</span>
                                                <span className="overview-stat-value">
                                                    {formatRatioMetric(overview.extendedRatios.forwardPe)}
                                                </span>
                                            </div>
                                        )}
                                        {overview.extendedRatios?.roePct != null && (
                                            <div className="overview-stat-row" data-testid="stat-row-roe">
                                                <span className="overview-stat-label">{t.terminalStatRoe}</span>
                                                <span className="overview-stat-value">
                                                    {formatPercentMetric(overview.extendedRatios.roePct)}
                                                </span>
                                            </div>
                                        )}
                                        {overview.extendedRatios?.roaPct != null && (
                                            <div className="overview-stat-row" data-testid="stat-row-roa">
                                                <span className="overview-stat-label">{t.terminalStatRoa}</span>
                                                <span className="overview-stat-value">
                                                    {formatPercentMetric(overview.extendedRatios.roaPct)}
                                                </span>
                                            </div>
                                        )}
                                        {overview.extendedRatios?.totalCash != null && (
                                            <div className="overview-stat-row" data-testid="stat-row-totalCash">
                                                <span className="overview-stat-label">{t.terminalStatTotalCash}</span>
                                                <span className="overview-stat-value">
                                                    {formatCompactMetric(overview.extendedRatios.totalCash, overview.currency)}
                                                </span>
                                            </div>
                                        )}
                                        {overview.extendedRatios?.totalDebt != null && (
                                            <div className="overview-stat-row" data-testid="stat-row-totalDebt">
                                                <span className="overview-stat-label">{t.terminalStatTotalDebt}</span>
                                                <span className="overview-stat-value">
                                                    {formatCompactMetric(overview.extendedRatios.totalDebt, overview.currency)}
                                                </span>
                                            </div>
                                        )}
                                        {overview.extendedRatios?.debtToEquity != null && (
                                            <div className="overview-stat-row" data-testid="stat-row-debtToEquity">
                                                <span className="overview-stat-label">{t.terminalStatDebtToEquity}</span>
                                                <span className="overview-stat-value">
                                                    {formatRatioMetric(overview.extendedRatios.debtToEquity)}
                                                </span>
                                            </div>
                                        )}
                                        {overview.extendedRatios?.currentRatio != null && (
                                            <div className="overview-stat-row" data-testid="stat-row-currentRatio">
                                                <span className="overview-stat-label">{t.terminalStatCurrentRatio}</span>
                                                <span className="overview-stat-value">
                                                    {formatRatioMetric(overview.extendedRatios.currentRatio)}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </section>

                    {/* 4. Performance (1W - ALL) */}
                    {overview.performance && (
                        <PerformanceCard
                            items={overview.performance}
                            colorScheme={colorScheme}
                            language={language}
                        />
                    )}

                    {/* 5. Technicals (Speedometer Gauge + 26 Indicators) */}
                    {overview.technicals && Object.keys(overview.technicals).length > 0 && (
                        <TechnicalsGaugeCard
                            symbol={symbol}
                            technicals={overview.technicals}
                            language={language}
                        />
                    )}

                    {/* 8. Analyst Rating & 1Y Price Target Forecast */}
                    {overview.assetKind === 'equity' && overview.analystRating && (
                        <AnalystForecastCard
                            rating={overview.analystRating}
                            priceHistory1Y={overview.priceHistory1Y}
                            currentPrice={effectiveStats?.activePrice ?? overview.currentPrice}
                            currency={overview.currency}
                            colorScheme={colorScheme}
                            language={language}
                        />
                    )}

                    {/* 3 & 9. Earnings Annual / Quarterly / EPS + Upcoming Earnings */}
                    {hasEarningsCard && (
                        <section id="overview-sec-earnings" className="overview-section-card" data-testid="terminal-earnings-section">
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
                                    {hasEps && (
                                        <button
                                            type="button"
                                            data-testid="earnings-mode-eps"
                                            aria-pressed={activeEarningsMode === 'eps'}
                                            className={`earnings-mode-btn${activeEarningsMode === 'eps' ? ' active' : ''}`}
                                            onClick={() => setEarningsMode('eps')}
                                        >
                                            {t.terminalEarningsEps}
                                        </button>
                                    )}
                                </div>
                            </div>

                            {overview.upcomingEarnings && (
                                <div className="upcoming-earnings-strip" data-testid="upcoming-earnings-strip">
                                    <div className="upcoming-earnings-date">
                                        <Calendar size={13} aria-hidden="true" />
                                        <span>
                                            {t.terminalUpcomingEarnings}:{' '}
                                            <strong>
                                                {overview.upcomingEarnings.nextDateMs
                                                    ? new Date(overview.upcomingEarnings.nextDateMs).toLocaleDateString('sv')
                                                    : '—'}
                                            </strong>
                                        </span>
                                    </div>
                                    <div className="upcoming-earnings-metrics">
                                        {overview.upcomingEarnings.epsEstimate !== null && (
                                            <span>
                                                {t.terminalEstEps}: <strong>{overview.upcomingEarnings.epsEstimate.toFixed(2)}</strong>
                                            </span>
                                        )}
                                        {overview.upcomingEarnings.revenueEstimate !== null && (
                                            <span>
                                                {t.terminalEstRevenue}:{' '}
                                                <strong>{formatCompactMetric(overview.upcomingEarnings.revenueEstimate, overview.currency)}</strong>
                                            </span>
                                        )}
                                    </div>
                                </div>
                            )}

                            {activeEarningsMode === 'eps' && epsSeries.length > 0 ? (
                                <>
                                    {activeEps && (
                                        <div className="earnings-summary-strip" data-testid="eps-selected-summary">
                                            <span className="earnings-summary-date">{activeEps.asOfDate}</span>
                                            <span className="earnings-summary-metric revenue">
                                                {t.terminalEarningsEps}:{' '}
                                                <strong>{formatPriceMetric(activeEps.actualEps, activeEps.currency)}</strong>
                                            </span>
                                            {activeEps.estimateEps !== null && (
                                                <span className="earnings-summary-metric">
                                                    {t.terminalEstEps}: <strong>{activeEps.estimateEps.toFixed(2)}</strong>
                                                </span>
                                            )}
                                            {activeEps.surprisePct !== null && (
                                                <span className={`earnings-summary-metric ${activeEps.surprisePct >= 0 ? 'net' : 'net negative'}`}>
                                                    {t.terminalEpsSurprise}:{' '}
                                                    <strong>{activeEps.surprisePct >= 0 ? '+' : ''}{activeEps.surprisePct.toFixed(1)}%</strong>
                                                </span>
                                            )}
                                        </div>
                                    )}
                                    <svg className="earnings-chart-svg" data-testid="eps-chart" viewBox="0 0 340 132" role="img" aria-label={t.terminalEarningsEps}>
                                        {(() => {
                                            const maxAbs = Math.max(0.01, ...epsSeries.flatMap((p) => [Math.abs(p.actualEps ?? 0), Math.abs(p.estimateEps ?? 0)]));
                                            const slotW = 340 / epsSeries.length;
                                            const barW = Math.min(18, Math.max(10, Math.floor(slotW * 0.34)));
                                            return epsSeries.map((pt, idx) => {
                                                const cx = slotW * idx + slotW / 2;
                                                const actH = Math.max(3, (Math.abs(pt.actualEps ?? 0) / maxAbs) * 76);
                                                const estH = pt.estimateEps !== null ? Math.max(3, (Math.abs(pt.estimateEps) / maxAbs) * 76) : 0;
                                                const selected = idx === activeEpsIndex;
                                                return (
                                                    <g key={pt.asOfDate} className="earnings-bar-group" onClick={() => setSelectedEpsIdx(idx)}>
                                                        <rect
                                                            x={cx - barW - 1}
                                                            y={104 - actH}
                                                            width={barW}
                                                            height={actH}
                                                            rx={3}
                                                            fill={(pt.actualEps ?? 0) < 0 ? 'var(--accent)' : 'var(--primary)'}
                                                            opacity={selected ? 1 : 0.7}
                                                        />
                                                        {pt.estimateEps !== null && (
                                                            <rect
                                                                x={cx + 2}
                                                                y={104 - estH}
                                                                width={barW}
                                                                height={estH}
                                                                rx={3}
                                                                fill="var(--text-muted)"
                                                                opacity={selected ? 0.85 : 0.45}
                                                            />
                                                        )}
                                                        <text
                                                            x={cx}
                                                            y={122}
                                                            textAnchor="middle"
                                                            fontSize="9.5"
                                                            fontWeight={selected ? '700' : '500'}
                                                            fill={selected ? 'var(--text-main)' : 'var(--text-muted)'}
                                                        >
                                                            {pt.label}
                                                        </text>
                                                    </g>
                                                );
                                            });
                                        })()}
                                    </svg>
                                </>
                            ) : chartGeometry && (hasAnnual || hasQuarterly) ? (
                                <>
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
                                </>
                            ) : null}
                        </section>
                    )}

                    {/* 6. Dividends */}
                    {overview.dividends && (
                        <DividendsCard dividends={overview.dividends} language={language} />
                    )}

                    {/* 7. Seasonals */}
                    {overview.seasonals && (
                        <SeasonalsCard
                            seasonals={overview.seasonals}
                            colorScheme={colorScheme}
                            language={language}
                        />
                    )}

                    {/* 10. About Company & Employees */}
                    {(overview.companyProfile || overview.employees) && (
                        <CompanyProfileCard
                            profile={overview.companyProfile}
                            employees={overview.employees}
                            currency={overview.currency}
                            language={language}
                        />
                    )}

                    {/* 11. Related / Peer Symbols */}
                    {overview.relatedSymbols && overview.relatedSymbols.length > 0 && onSelectSymbol && (
                        <RelatedSymbolsCard
                            items={overview.relatedSymbols}
                            language={language}
                            onSelectSymbol={onSelectSymbol}
                        />
                    )}

                    {/* Bottom Latest News Preview */}
                    {newsItems && newsItems.length > 0 && (
                        <OverviewNewsPreviewCard
                            items={newsItems}
                            language={language}
                            onOpenNewsTab={onOpenNewsTab}
                            onSelectNews={onSelectNews}
                        />
                    )}
                </>
            )}
        </div>
    );
};
