import { useEffect, useMemo, useState, type FC } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Users } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import {
    fetchOverviewTechnicalsForTimeframe,
    formatCompactMetric,
    formatRelativeNewsTime,
    type AnalystRatingData,
    type CompanyProfileData,
    type DividendOverviewData,
    type EmployeesOverviewData,
    type PerformanceMetric,
    type RelatedSymbolItem,
    type SeasonalsOverviewData,
    type StockNewsItem,
    type TechnicalSummary,
    type TechnicalTimeframe,
} from '../services/terminalInsights';
import type { TechnicalRatingLabel } from '../utils/terminalTechnicalRating';
import { translations, type Language } from '../translations';

function getDirectionToneClass(value: number | null | undefined, colorScheme: MarketColorScheme, digits = 2): string {
    const threshold = 0.5 * 10 ** -digits;
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) < threshold) {
        return 'tone-flat';
    }
    const isUp = value > 0;
    if (colorScheme === 'tw') {
        return isUp ? 'tone-tw-up' : 'tone-tw-down';
    }
    return isUp ? 'tone-intl-up' : 'tone-intl-down';
}

function formatSignedPct(value: number | null | undefined, digits = 2): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const threshold = 0.5 * 10 ** -digits;
    if (Math.abs(value) < threshold) return `${(0).toFixed(digits)}%`;
    const sign = value > 0 ? '+' : '−';
    return `${sign}${Math.abs(value).toFixed(digits)}%`;
}

function formatPriceNum(value: number | null | undefined, currency?: string): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const abs = Math.abs(value);
    const digits = abs >= 1000 ? 1 : abs >= 1 ? 2 : 4;
    const text = value.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
    return currency ? `${text} ${currency}` : text;
}

function getRatingText(label: TechnicalRatingLabel, t: (typeof translations)['en']): string {
    switch (label) {
        case 'strong_buy':
            return t.terminalRatingStrongBuy;
        case 'buy':
            return t.terminalRatingBuy;
        case 'sell':
            return t.terminalRatingSell;
        case 'strong_sell':
            return t.terminalRatingStrongSell;
        default:
            return t.terminalRatingNeutral;
    }
}

function getRatingBadgeClass(label: TechnicalRatingLabel): string {
    if (label === 'strong_buy' || label === 'buy') return 'rating-buy';
    if (label === 'strong_sell' || label === 'sell') return 'rating-sell';
    return 'rating-neutral';
}

/* ── 1. Performance Card (1W .. ALL) ── */
export const PerformanceCard: FC<{
    items: PerformanceMetric[];
    colorScheme: MarketColorScheme;
    language: Language;
}> = ({ items, colorScheme, language }) => {
    const t = translations[language];
    if (!items.some((i) => i.returnPct !== null)) return null;

    return (
        <section
            id="overview-sec-perf"
            className="overview-section-card"
            data-testid="overview-performance-card"
        >
            <div className="overview-card-header">
                <h3>{t.terminalPerfTitle}</h3>
            </div>
            <div className="overview-perf-grid">
                {items.map((item) => (
                    <div
                        key={item.key}
                        className={`overview-perf-tile ${getDirectionToneClass(item.returnPct, colorScheme)}`}
                        data-testid={`perf-tile-${item.key}`}
                    >
                        <span className="overview-perf-value">{formatSignedPct(item.returnPct)}</span>
                        <span className="overview-perf-label">{item.key}</span>
                    </div>
                ))}
            </div>
        </section>
    );
};

/* ── 2. Technicals Semicircle Speedometer Gauge Card ── */
const TECH_TIMEFRAMES: Array<{ key: TechnicalTimeframe; label: string }> = [
    { key: '15m', label: '15m' },
    { key: '60m', label: '1H' },
    { key: '1d', label: '1D' },
    { key: '1wk', label: '1W' },
    { key: '1mo', label: '1M' },
];

export const TechnicalsGaugeCard: FC<{
    symbol: string;
    technicals: Partial<Record<TechnicalTimeframe, TechnicalSummary>>;
    language: Language;
}> = ({ symbol, technicals, language }) => {
    const t = translations[language];
    const [selectedTf, setSelectedTf] = useState<TechnicalTimeframe>('1d');
    const [groupTab, setGroupTab] = useState<'summary' | 'oscillators' | 'movingAverages'>('summary');
    const [showIndicators, setShowIndicators] = useState(false);
    const [onDemandTech, setOnDemandTech] = useState<Partial<Record<TechnicalTimeframe, TechnicalSummary>>>({});
    const [loadingTf, setLoadingTf] = useState<TechnicalTimeframe | null>(null);

    useEffect(() => {
        setOnDemandTech({});
        setLoadingTf(null);
        setShowIndicators(false);
        setGroupTab('summary');
        const preferred: TechnicalTimeframe = technicals['1d']
            ? '1d'
            : (TECH_TIMEFRAMES.find((tf) => Boolean(technicals[tf.key]))?.key ?? '1d');
        setSelectedTf(preferred);
    }, [symbol]);

    const mergedMap = useMemo(
        () => ({ ...onDemandTech, ...technicals }),
        [onDemandTech, technicals],
    );

    const activeSummary = mergedMap[selectedTf]
        ?? mergedMap['1d']
        ?? TECH_TIMEFRAMES.map((tf) => mergedMap[tf.key]).find(Boolean)
        ?? null;

    if (!activeSummary) return null;

    const handleSelectTf = async (tf: TechnicalTimeframe) => {
        setSelectedTf(tf);
        if (!mergedMap[tf] && (tf === '15m' || tf === '60m')) {
            setLoadingTf(tf);
            const fetched = await fetchOverviewTechnicalsForTimeframe(symbol, tf);
            if (fetched) {
                setOnDemandTech((prev) => ({ ...prev, [tf]: fetched }));
            }
            setLoadingTf((curr) => (curr === tf ? null : curr));
        }
    };

    const groupData = groupTab === 'summary'
        ? activeSummary.summary
        : groupTab === 'oscillators'
            ? activeSummary.oscillators
            : activeSummary.movingAverages;

    const scoreClamped = Math.max(-1, Math.min(1, groupData.score));
    // Map -1..+1 to needle angle -90..+90 degrees (0 = pointing straight up)
    const needleDeg = scoreClamped * 90;
    const totalSignals = groupData.buy + groupData.neutral + groupData.sell;
    const detailIndicators = groupTab === 'summary'
        ? [...activeSummary.oscillators.indicators, ...activeSummary.movingAverages.indicators]
        : groupData.indicators;

    return (
        <section
            id="overview-sec-tech"
            className="overview-section-card"
            data-testid="overview-technicals-card"
        >
            <div className="overview-card-header">
                <h3>{t.terminalTechTitle}</h3>
                <span className="overview-badge-subtle">
                    {activeSummary.source === 'tradingview' ? 'TradingView' : t.terminalTechComputed}
                </span>
            </div>

            <div className="overview-pill-strip" role="tablist" aria-label={t.terminalTechTitle}>
                {TECH_TIMEFRAMES.map((tf) => {
                    const hasData = Boolean(mergedMap[tf.key]);
                    const isIntraday = tf.key === '15m' || tf.key === '60m';
                    return (
                        <button
                            key={tf.key}
                            type="button"
                            role="tab"
                            aria-selected={selectedTf === tf.key}
                            data-testid={`tech-tf-${tf.key}`}
                            disabled={!hasData && !isIntraday}
                            className={`overview-chip-btn${selectedTf === tf.key ? ' active' : ''}`}
                            onClick={() => { void handleSelectTf(tf.key); }}
                        >
                            {tf.label}
                        </button>
                    );
                })}
            </div>

            <div className="tech-gauge-wrap">
                {loadingTf === selectedTf && !mergedMap[selectedTf] ? (
                    <div className="overview-skeleton-row" />
                ) : (
                    <>
                        <svg
                            className="tech-gauge-svg"
                            viewBox="0 0 240 138"
                            role="img"
                            aria-label={`${t.terminalTechTitle}: ${getRatingText(groupData.label, t)}`}
                        >
                            {/* 5 colored semicircle segments */}
                            <path d="M 24 122 A 96 96 0 0 1 42.3 65.6" fill="none" stroke="#ef4444" strokeWidth="14" strokeLinecap="butt" />
                            <path d="M 45.6 61.3 A 96 96 0 0 1 90.3 30.7" fill="none" stroke="#fb923c" strokeWidth="14" strokeLinecap="butt" />
                            <path d="M 95.3 29.2 A 96 96 0 0 1 144.7 29.2" fill="none" stroke="#94a3b8" strokeWidth="14" strokeLinecap="butt" />
                            <path d="M 149.7 30.7 A 96 96 0 0 1 194.4 61.3" fill="none" stroke="#38bdf8" strokeWidth="14" strokeLinecap="butt" />
                            <path d="M 197.7 65.6 A 96 96 0 0 1 216 122" fill="none" stroke="#22c55e" strokeWidth="14" strokeLinecap="butt" />

                            {/* Subtle labels */}
                            <text x="16" y="135" fontSize="9" fill="var(--text-muted)" textAnchor="start">
                                {t.terminalRatingStrongSell}
                            </text>
                            <text x="120" y="14" fontSize="9" fill="var(--text-muted)" textAnchor="middle">
                                {t.terminalRatingNeutral}
                            </text>
                            <text x="224" y="135" fontSize="9" fill="var(--text-muted)" textAnchor="end">
                                {t.terminalRatingStrongBuy}
                            </text>

                            {/* Needle */}
                            <g transform={`rotate(${needleDeg} 120 122)`}>
                                <line x1="120" y1="122" x2="120" y2="42" stroke="var(--text-main)" strokeWidth="3.2" strokeLinecap="round" />
                            </g>
                            <circle cx="120" cy="122" r="6" fill="var(--text-main)" />
                            <circle cx="120" cy="122" r="2.6" fill="var(--surface)" />
                        </svg>

                        <div className="tech-gauge-verdict">
                            <strong
                                className={`tech-rating-label ${getRatingBadgeClass(groupData.label)}`}
                                data-testid="tech-rating-label"
                            >
                                {getRatingText(groupData.label, t)}
                            </strong>
                            {totalSignals > 0 && (
                                <div className="tech-counts-row">
                                    <span className="tech-count sell">
                                        {t.terminalTechSell}: <strong>{groupData.sell}</strong>
                                    </span>
                                    <span className="tech-count neutral">
                                        {t.terminalTechNeutral}: <strong>{groupData.neutral}</strong>
                                    </span>
                                    <span className="tech-count buy">
                                        {t.terminalTechBuy}: <strong>{groupData.buy}</strong>
                                    </span>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>

            <div className="earnings-mode-toggle tech-group-toggle" role="group" aria-label={t.terminalTechTitle}>
                {(['summary', 'oscillators', 'movingAverages'] as const).map((tab) => (
                    <button
                        key={tab}
                        type="button"
                        data-testid={`tech-group-${tab}`}
                        aria-pressed={groupTab === tab}
                        className={`earnings-mode-btn${groupTab === tab ? ' active' : ''}`}
                        onClick={() => setGroupTab(tab)}
                    >
                        {tab === 'summary'
                            ? t.terminalTechSummary
                            : tab === 'oscillators'
                                ? t.terminalTechOscillators
                                : t.terminalTechMovingAverages}
                    </button>
                ))}
            </div>

            {detailIndicators.length > 0 && (
                <>
                    <button
                        type="button"
                        className="overview-more-btn"
                        data-testid="tech-indicators-toggle"
                        aria-expanded={showIndicators}
                        onClick={() => setShowIndicators((prev) => !prev)}
                    >
                        <span>
                            {showIndicators ? t.terminalTechHideIndicators : t.terminalTechShowIndicators}
                            {` (${detailIndicators.length})`}
                        </span>
                        {showIndicators ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>

                    {showIndicators && (
                        <div className="tech-indicator-table" data-testid="tech-indicator-table">
                            {detailIndicators.map((ind) => (
                                <div key={ind.id} className="tech-indicator-row">
                                    <span className="tech-ind-name">{ind.name}</span>
                                    <span className="tech-ind-val">
                                        {ind.value !== null ? ind.value.toFixed(2) : '—'}
                                    </span>
                                    <span className={`tech-ind-action ${ind.action}`}>
                                        {ind.action === 'buy'
                                            ? t.terminalTechBuy
                                            : ind.action === 'sell'
                                                ? t.terminalTechSell
                                                : t.terminalTechNeutral}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

/* ── 3. Analyst Rating & 1Y Price Target Fan Chart ── */
export const AnalystForecastCard: FC<{
    rating: AnalystRatingData;
    priceHistory1Y?: Array<{ date: string; close: number }>;
    currentPrice: number | null;
    currency: string;
    colorScheme: MarketColorScheme;
    language: Language;
}> = ({ rating, priceHistory1Y = [], currentPrice, currency, colorScheme, language }) => {
    const t = translations[language];
    const total = rating.strongBuy + rating.buy + rating.hold + rating.sell + rating.strongSell;
    const meanTarget = rating.targetMean ?? rating.targetMedian;
    const upsidePct =
        meanTarget !== null && currentPrice !== null && currentPrice > 0
            ? ((meanTarget - currentPrice) / currentPrice) * 100
            : null;

    const fanGeom = useMemo(() => {
        if (meanTarget === null && rating.targetHigh === null && rating.targetLow === null) return null;
        const sampledHistory = priceHistory1Y
            .filter((p) => Number.isFinite(p.close) && p.close > 0)
            .slice(-60);
        const startPrice = currentPrice ?? sampledHistory[sampledHistory.length - 1]?.close ?? meanTarget;
        if (startPrice === null || !Number.isFinite(startPrice)) return null;

        const targetValues = [
            startPrice,
            ...sampledHistory.map((p) => p.close),
            ...(rating.targetHigh !== null ? [rating.targetHigh] : []),
            ...(rating.targetLow !== null ? [rating.targetLow] : []),
            ...(meanTarget !== null ? [meanTarget] : []),
        ];
        const minVal = Math.min(...targetValues) * 0.96;
        const maxVal = Math.max(...targetValues) * 1.04;
        const span = Math.max(maxVal - minVal, 1e-6);

        const W = 320;
        const H = 128;
        const top = 12;
        const bottom = 108;
        const splitX = sampledHistory.length >= 2 ? 196 : 64;
        const endX = 278;

        const yOf = (val: number) => bottom - ((val - minVal) / span) * (bottom - top);
        const histPoints = sampledHistory.length >= 2
            ? sampledHistory
                .map((p, idx) => {
                    const x = 12 + (idx / (sampledHistory.length - 1)) * (splitX - 12);
                    return `${x.toFixed(1)},${yOf(p.close).toFixed(1)}`;
                })
                .join(' ')
            : `12,${yOf(startPrice).toFixed(1)} ${splitX},${yOf(startPrice).toFixed(1)}`;

        const startY = yOf(startPrice);
        return {
            W,
            H,
            splitX,
            endX,
            startY,
            histPoints,
            highY: rating.targetHigh !== null ? yOf(rating.targetHigh) : null,
            meanY: meanTarget !== null ? yOf(meanTarget) : null,
            lowY: rating.targetLow !== null ? yOf(rating.targetLow) : null,
        };
    }, [priceHistory1Y, currentPrice, meanTarget, rating.targetHigh, rating.targetLow]);

    return (
        <section
            id="overview-sec-forecast"
            className="overview-section-card"
            data-testid="overview-forecast-card"
        >
            <div className="overview-card-header">
                <h3>{t.terminalForecastTitle}</h3>
                {rating.consensusLabel && (
                    <span className={`overview-rating-pill ${getRatingBadgeClass(rating.consensusLabel)}`}>
                        {getRatingText(rating.consensusLabel, t)}
                    </span>
                )}
            </div>

            {rating.totalAnalysts > 0 && (
                <p className="overview-subcaption">
                    {t.terminalForecastAnalysts.replace('{n}', String(rating.totalAnalysts))}
                </p>
            )}

            {total > 0 && (
                <div className="forecast-dist-wrap">
                    <div className="forecast-dist-bar">
                        {rating.strongBuy > 0 && <span className="seg strong-buy" style={{ flex: rating.strongBuy }} />}
                        {rating.buy > 0 && <span className="seg buy" style={{ flex: rating.buy }} />}
                        {rating.hold > 0 && <span className="seg hold" style={{ flex: rating.hold }} />}
                        {rating.sell > 0 && <span className="seg sell" style={{ flex: rating.sell }} />}
                        {rating.strongSell > 0 && <span className="seg strong-sell" style={{ flex: rating.strongSell }} />}
                    </div>
                    <div className="forecast-dist-legend">
                        <span>{t.terminalRatingStrongBuy}: {rating.strongBuy}</span>
                        <span>{t.terminalRatingBuy}: {rating.buy}</span>
                        <span>{t.terminalRatingNeutral}: {rating.hold}</span>
                        <span>{t.terminalRatingSell}: {rating.sell + rating.strongSell}</span>
                    </div>
                </div>
            )}

            {meanTarget !== null && (
                <div className="forecast-target-hero">
                    <div>
                        <span className="overview-stat-label">{t.terminalForecastTargetAvg}</span>
                        <div className="forecast-target-price">{formatPriceNum(meanTarget, currency)}</div>
                    </div>
                    {upsidePct !== null && (
                        <span className={`forecast-upside-chip ${getDirectionToneClass(upsidePct, colorScheme)}`}>
                            {formatSignedPct(upsidePct, 1)}
                        </span>
                    )}
                </div>
            )}

            {fanGeom && (
                <svg
                    className="forecast-fan-svg"
                    viewBox={`0 0 ${fanGeom.W} ${fanGeom.H}`}
                    role="img"
                    aria-label={t.terminalForecastTitle}
                >
                    <line
                        x1={fanGeom.splitX}
                        x2={fanGeom.splitX}
                        y1={8}
                        y2={114}
                        stroke="var(--border-subtle)"
                        strokeDasharray="3 3"
                    />
                    {fanGeom.highY !== null && fanGeom.lowY !== null && (
                        <polygon
                            points={`${fanGeom.splitX},${fanGeom.startY} ${fanGeom.endX},${fanGeom.highY} ${fanGeom.endX},${fanGeom.lowY}`}
                            fill="rgba(var(--primary-rgb), 0.12)"
                        />
                    )}
                    <polyline
                        points={fanGeom.histPoints}
                        fill="none"
                        stroke="var(--text-main)"
                        strokeWidth="1.8"
                    />
                    {fanGeom.highY !== null && (
                        <>
                            <line x1={fanGeom.splitX} y1={fanGeom.startY} x2={fanGeom.endX} y2={fanGeom.highY} stroke="#22c55e" strokeWidth="1.5" strokeDasharray="4 3" />
                            <circle cx={fanGeom.endX} cy={fanGeom.highY} r="3" fill="#22c55e" />
                            <text x={fanGeom.endX + 4} y={fanGeom.highY + 3} fontSize="8.5" fill="#22c55e">
                                {formatPriceNum(rating.targetHigh)}
                            </text>
                        </>
                    )}
                    {fanGeom.meanY !== null && (
                        <>
                            <line x1={fanGeom.splitX} y1={fanGeom.startY} x2={fanGeom.endX} y2={fanGeom.meanY} stroke="var(--primary)" strokeWidth="1.8" strokeDasharray="4 3" />
                            <circle cx={fanGeom.endX} cy={fanGeom.meanY} r="3.5" fill="var(--primary)" />
                            <text x={fanGeom.endX + 4} y={fanGeom.meanY + 3} fontSize="8.5" fontWeight="700" fill="var(--primary)">
                                {formatPriceNum(meanTarget)}
                            </text>
                        </>
                    )}
                    {fanGeom.lowY !== null && (
                        <>
                            <line x1={fanGeom.splitX} y1={fanGeom.startY} x2={fanGeom.endX} y2={fanGeom.lowY} stroke="#ef4444" strokeWidth="1.5" strokeDasharray="4 3" />
                            <circle cx={fanGeom.endX} cy={fanGeom.lowY} r="3" fill="#ef4444" />
                            <text x={fanGeom.endX + 4} y={fanGeom.lowY + 3} fontSize="8.5" fill="#ef4444">
                                {formatPriceNum(rating.targetLow)}
                            </text>
                        </>
                    )}
                    <circle cx={fanGeom.splitX} cy={fanGeom.startY} r="3.5" fill="var(--text-main)" />
                    <text x={12} y={124} fontSize="8.5" fill="var(--text-muted)">{t.terminalForecastPast1Y}</text>
                    <text x={fanGeom.endX} y={124} fontSize="8.5" fill="var(--text-muted)" textAnchor="end">{t.terminalForecastNext1Y}</text>
                </svg>
            )}

            <div className="forecast-chips-row">
                <div className="forecast-chip">
                    <span>{t.terminalForecastTargetHigh}</span>
                    <strong>{formatPriceNum(rating.targetHigh)}</strong>
                </div>
                <div className="forecast-chip">
                    <span>{t.terminalForecastTargetMedian}</span>
                    <strong>{formatPriceNum(rating.targetMedian)}</strong>
                </div>
                <div className="forecast-chip">
                    <span>{t.terminalForecastTargetLow}</span>
                    <strong>{formatPriceNum(rating.targetLow)}</strong>
                </div>
            </div>
        </section>
    );
};

/* ── 4. Dividends History Card ── */
export const DividendsCard: FC<{
    dividends: DividendOverviewData;
    language: Language;
}> = ({ dividends, language }) => {
    const t = translations[language];
    const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
    const [showHistory, setShowHistory] = useState(false);

    const annual = dividends.annualPayouts;
    const activeIdx = annual.length > 0 ? Math.min(selectedIdx ?? (annual.length - 1), annual.length - 1) : -1;
    const activeYear = activeIdx >= 0 ? annual[activeIdx] : null;
    const maxAnnual = Math.max(0.001, ...annual.map((a) => a.totalAmount));

    const freqLabel = (() => {
        switch (dividends.frequency) {
            case 'monthly': return t.terminalDivFreqMonthly;
            case 'quarterly': return t.terminalDivFreqQuarterly;
            case 'semiannual': return t.terminalDivFreqSemiannual;
            case 'annual': return t.terminalDivFreqAnnual;
            default: return '—';
        }
    })();

    return (
        <section
            id="overview-sec-dividends"
            className="overview-section-card"
            data-testid="overview-dividends-card"
        >
            <div className="overview-card-header">
                <h3>{t.terminalDivTitle}</h3>
                {dividends.exDividendDate && (
                    <span className="overview-badge-subtle">
                        {t.terminalDivExDate}: {dividends.exDividendDate}
                    </span>
                )}
            </div>

            <div className="overview-kpi-grid-4">
                <div className="overview-kpi-box">
                    <span>{t.terminalStatDividendYield}</span>
                    <strong>{dividends.dividendYieldPct !== null ? `${dividends.dividendYieldPct.toFixed(2)}%` : '—'}</strong>
                </div>
                <div className="overview-kpi-box">
                    <span>{t.terminalDivTtmAmount}</span>
                    <strong>{dividends.trailing12mAmount !== null ? dividends.trailing12mAmount.toFixed(2) : '—'}</strong>
                </div>
                <div className="overview-kpi-box">
                    <span>{t.terminalDivPayoutRatio}</span>
                    <strong>{dividends.payoutRatioPct !== null ? `${dividends.payoutRatioPct.toFixed(1)}%` : '—'}</strong>
                </div>
                <div className="overview-kpi-box">
                    <span>{t.terminalDivFrequency}</span>
                    <strong>{freqLabel}</strong>
                </div>
            </div>

            {annual.length > 0 && (
                <>
                    {activeYear && (
                        <div className="earnings-summary-strip">
                            <span className="earnings-summary-date">{activeYear.year}</span>
                            <span className="earnings-summary-metric revenue">
                                {t.terminalDivAnnualTotal}:{' '}
                                <strong>{activeYear.totalAmount.toFixed(2)} {dividends.currency}</strong>
                            </span>
                            {activeYear.avgYieldPct !== null && (
                                <span className="earnings-summary-metric">
                                    {t.terminalStatDividendYield}:{' '}
                                    <strong>{activeYear.avgYieldPct.toFixed(2)}%</strong>
                                </span>
                            )}
                        </div>
                    )}

                    <svg className="earnings-chart-svg" viewBox="0 0 340 128" role="img" aria-label={t.terminalDivTitle}>
                        {annual.map((pt, idx) => {
                            const slotW = 340 / annual.length;
                            const barW = Math.min(26, Math.max(12, Math.floor(slotW * 0.56)));
                            const cx = slotW * idx + slotW / 2;
                            const h = Math.max(4, (pt.totalAmount / maxAnnual) * 86);
                            const y = 102 - h;
                            const selected = idx === activeIdx;
                            return (
                                <g key={pt.year} className="earnings-bar-group" onClick={() => setSelectedIdx(idx)}>
                                    <rect
                                        x={cx - barW / 2}
                                        y={y}
                                        width={barW}
                                        height={h}
                                        rx={4}
                                        fill="var(--primary)"
                                        opacity={selected ? 1 : 0.65}
                                    />
                                    <text
                                        x={cx}
                                        y={119}
                                        textAnchor="middle"
                                        fontSize="10"
                                        fontWeight={selected ? '700' : '500'}
                                        fill={selected ? 'var(--text-main)' : 'var(--text-muted)'}
                                    >
                                        {pt.year.slice(-2)}
                                    </text>
                                </g>
                            );
                        })}
                    </svg>
                </>
            )}

            {dividends.recentPayouts.length > 0 && (
                <>
                    <button
                        type="button"
                        className="overview-more-btn"
                        aria-expanded={showHistory}
                        onClick={() => setShowHistory((prev) => !prev)}
                    >
                        <span>{showHistory ? t.terminalLessFinancials : t.terminalDivHistory}</span>
                        {showHistory ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>
                    {showHistory && (
                        <div className="overview-stats-list compact">
                            {dividends.recentPayouts.map((p) => (
                                <div key={p.date} className="overview-stat-row">
                                    <span className="overview-stat-label">{p.date}</span>
                                    <span className="overview-stat-value">{p.amount.toFixed(3)} {dividends.currency}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

/* ── 5. Seasonals Card (12-month avg bar + multi-year cumulative overlay) ── */
const SEASONAL_MONTH_LABELS_EN = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const CURVE_COLORS = ['#94a3b8', '#a78bfa', '#38bdf8', '#f59e0b'];

export const SeasonalsCard: FC<{
    seasonals: SeasonalsOverviewData;
    colorScheme: MarketColorScheme;
    language: Language;
}> = ({ seasonals, colorScheme, language }) => {
    const t = translations[language];
    const [mode, setMode] = useState<'monthly' | 'overlay'>('monthly');
    const currentMonth = new Date().getMonth() + 1;
    const [selectedMonth, setSelectedMonth] = useState<number>(currentMonth);

    const activeStat = seasonals.monthlyStats.find((s) => s.month === selectedMonth) ?? seasonals.monthlyStats[0];
    const maxAbsMonthly = Math.max(1, ...seasonals.monthlyStats.map((s) => Math.abs(s.avgReturnPct)));

    const overlayGeom = useMemo(() => {
        if (seasonals.yearCurves.length === 0) return null;
        const vals: number[] = [0];
        for (const c of seasonals.yearCurves) {
            for (const pt of c.points) vals.push(pt.cumulativePct);
        }
        const minV = Math.min(...vals);
        const maxV = Math.max(...vals);
        const span = Math.max(maxV - minV, 1);
        const xOf = (m: number) => 16 + ((m - 1) / 11) * 308;
        const yOf = (v: number) => 108 - ((v - minV) / span) * 90;
        return { xOf, yOf, zeroY: yOf(0) };
    }, [seasonals.yearCurves]);

    return (
        <section
            id="overview-sec-seasonals"
            className="overview-section-card"
            data-testid="overview-seasonals-card"
        >
            <div className="overview-card-header">
                <h3>{t.terminalSeasonalsTitle}</h3>
                <div className="earnings-mode-toggle" role="group" aria-label={t.terminalSeasonalsTitle}>
                    <button
                        type="button"
                        data-testid="seasonals-mode-monthly"
                        aria-pressed={mode === 'monthly'}
                        className={`earnings-mode-btn${mode === 'monthly' ? ' active' : ''}`}
                        onClick={() => setMode('monthly')}
                    >
                        {t.terminalSeasonalsMonthly}
                    </button>
                    <button
                        type="button"
                        data-testid="seasonals-mode-overlay"
                        aria-pressed={mode === 'overlay'}
                        className={`earnings-mode-btn${mode === 'overlay' ? ' active' : ''}`}
                        onClick={() => setMode('overlay')}
                    >
                        {t.terminalSeasonalsOverlay}
                    </button>
                </div>
            </div>

            {mode === 'monthly' ? (
                <>
                    {activeStat && (
                        <div className="earnings-summary-strip" data-testid="seasonals-selected-month">
                            <span className="earnings-summary-date">
                                {language === 'zh' ? `${activeStat.month} 月` : SEASONAL_MONTH_LABELS_EN[activeStat.month - 1]}
                            </span>
                            <span className={`earnings-summary-metric ${getDirectionToneClass(activeStat.avgReturnPct, colorScheme)}`}>
                                {t.terminalSeasonalsAvg}: <strong>{formatSignedPct(activeStat.avgReturnPct)}</strong>
                            </span>
                            <span className="earnings-summary-metric">
                                {t.terminalSeasonalsWinRate}: <strong>{activeStat.winRatePct.toFixed(0)}%</strong>
                            </span>
                            <span className="earnings-summary-metric">
                                ({activeStat.positiveCount}/{activeStat.sampleCount})
                            </span>
                        </div>
                    )}

                    <svg className="earnings-chart-svg" viewBox="0 0 340 132" role="img" aria-label={t.terminalSeasonalsTitle}>
                        <line x1={8} x2={332} y1={60} y2={60} stroke="var(--border-subtle)" strokeDasharray="3 3" />
                        {seasonals.monthlyStats.map((st, idx) => {
                            const slotW = 324 / 12;
                            const cx = 8 + slotW * idx + slotW / 2;
                            const barW = Math.min(18, Math.floor(slotW * 0.62));
                            const h = Math.max(2, (Math.abs(st.avgReturnPct) / maxAbsMonthly) * 44);
                            const y = st.avgReturnPct >= 0 ? 60 - h : 60;
                            const isUp = st.avgReturnPct >= 0;
                            const fillColor = colorScheme === 'tw'
                                ? (isUp ? '#ef4444' : '#22c55e')
                                : (isUp ? '#22c55e' : '#ef4444');
                            const selected = st.month === selectedMonth;
                            return (
                                <g key={st.month} className="earnings-bar-group" onClick={() => setSelectedMonth(st.month)}>
                                    <rect
                                        x={cx - barW / 2}
                                        y={y}
                                        width={barW}
                                        height={h}
                                        rx={3}
                                        fill={fillColor}
                                        opacity={selected ? 1 : 0.62}
                                    />
                                    <text
                                        x={cx}
                                        y={122}
                                        textAnchor="middle"
                                        fontSize="10"
                                        fontWeight={selected ? '800' : '500'}
                                        fill={selected ? 'var(--text-main)' : 'var(--text-muted)'}
                                    >
                                        {language === 'zh' ? st.month : SEASONAL_MONTH_LABELS_EN[idx]}
                                    </text>
                                </g>
                            );
                        })}
                    </svg>
                </>
            ) : overlayGeom ? (
                <>
                    <svg className="earnings-chart-svg" viewBox="0 0 340 132" role="img" aria-label={t.terminalSeasonalsOverlay}>
                        <line x1={16} x2={324} y1={overlayGeom.zeroY} y2={overlayGeom.zeroY} stroke="var(--border-subtle)" strokeDasharray="3 3" />
                        {seasonals.yearCurves.map((curve, idx) => {
                            const color = curve.isCurrentYear
                                ? 'var(--primary)'
                                : CURVE_COLORS[idx % CURVE_COLORS.length];
                            const pts = curve.points
                                .map((p) => `${overlayGeom.xOf(p.month).toFixed(1)},${overlayGeom.yOf(p.cumulativePct).toFixed(1)}`)
                                .join(' ');
                            return (
                                <polyline
                                    key={curve.year}
                                    points={pts}
                                    fill="none"
                                    stroke={color}
                                    strokeWidth={curve.isCurrentYear ? 2.4 : 1.5}
                                    opacity={curve.isCurrentYear ? 1 : 0.72}
                                />
                            );
                        })}
                        {Array.from({ length: 12 }, (_, idx) => (
                            <text
                                key={idx}
                                x={overlayGeom.xOf(idx + 1)}
                                y={124}
                                textAnchor="middle"
                                fontSize="9.5"
                                fill="var(--text-muted)"
                            >
                                {language === 'zh' ? idx + 1 : SEASONAL_MONTH_LABELS_EN[idx]}
                            </text>
                        ))}
                    </svg>
                    <div className="earnings-legend">
                        {seasonals.yearCurves.map((curve, idx) => {
                            const color = curve.isCurrentYear
                                ? 'var(--primary)'
                                : CURVE_COLORS[idx % CURVE_COLORS.length];
                            return (
                                <span key={curve.year} className="earnings-legend-item">
                                    <span className="legend-swatch" style={{ background: color }} />
                                    {curve.year}
                                </span>
                            );
                        })}
                    </div>
                </>
            ) : null}
        </section>
    );
};

/* ── 6. Company Profile & Employees Card ── */
export const CompanyProfileCard: FC<{
    profile: CompanyProfileData | null | undefined;
    employees: EmployeesOverviewData | null | undefined;
    currency: string;
    language: Language;
}> = ({ profile, employees, currency, language }) => {
    const t = translations[language];
    const [expanded, setExpanded] = useState(false);

    if (!profile && !employees) return null;
    const hasMeta = Boolean(
        profile?.sector || profile?.industry || profile?.ceo || profile?.headquarters || profile?.foundedYear || profile?.website,
    );

    return (
        <section
            id="overview-sec-about"
            className="overview-section-card"
            data-testid="overview-about-card"
        >
            <div className="overview-card-header">
                <h3>{t.terminalAboutTitle}</h3>
                {profile?.website && (
                    <a
                        href={profile.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="overview-ext-link"
                    >
                        <span>{t.terminalAboutWebsite}</span>
                        <ExternalLink size={12} aria-hidden="true" />
                    </a>
                )}
            </div>

            {profile?.description && (
                <div>
                    <p className={`overview-bio-text${expanded ? ' expanded' : ''}`}>
                        {profile.description}
                    </p>
                    {profile.description.length > 140 && (
                        <button
                            type="button"
                            className="overview-inline-link-btn"
                            onClick={() => setExpanded((prev) => !prev)}
                        >
                            {expanded ? t.terminalLessFinancials : t.terminalAboutReadMore}
                        </button>
                    )}
                </div>
            )}

            {hasMeta && (
                <div className="overview-profile-grid">
                    {profile?.sector && (
                        <div className="overview-profile-item">
                            <span>{t.terminalAboutSector}</span>
                            <strong>{profile.sector}</strong>
                        </div>
                    )}
                    {profile?.industry && (
                        <div className="overview-profile-item">
                            <span>{t.terminalAboutIndustry}</span>
                            <strong>{profile.industry}</strong>
                        </div>
                    )}
                    {profile?.ceo && (
                        <div className="overview-profile-item">
                            <span>{t.terminalAboutCeo}</span>
                            <strong>{profile.ceo}</strong>
                        </div>
                    )}
                    {profile?.headquarters && (
                        <div className="overview-profile-item">
                            <span>{t.terminalAboutHq}</span>
                            <strong>{profile.headquarters}</strong>
                        </div>
                    )}
                    {profile?.foundedYear && (
                        <div className="overview-profile-item">
                            <span>{t.terminalAboutFounded}</span>
                            <strong>{profile.foundedYear}</strong>
                        </div>
                    )}
                </div>
            )}

            {employees && (
                <div className="overview-employees-box" data-testid="overview-employees-box">
                    <div className="overview-employees-header">
                        <Users size={14} aria-hidden="true" />
                        <span>{t.terminalEmployeesTitle}</span>
                        {currency && <span className="overview-employees-cur">{currency}</span>}
                    </div>
                    <div className="overview-kpi-grid-3">
                        <div className="overview-kpi-box">
                            <span>{t.terminalEmployeesCount}</span>
                            <strong>{employees.count.toLocaleString()}</strong>
                        </div>
                        <div className="overview-kpi-box">
                            <span>{t.terminalEmployeesRevPer}</span>
                            <strong>{formatCompactMetric(employees.revenuePerEmployee)}</strong>
                        </div>
                        <div className="overview-kpi-box">
                            <span>{t.terminalEmployeesNetPer}</span>
                            <strong>{formatCompactMetric(employees.netIncomePerEmployee)}</strong>
                        </div>
                    </div>
                </div>
            )}
        </section>
    );
};

/* ── 7. Related / Peer Symbols Card ── */
export const RelatedSymbolsCard: FC<{
    items: RelatedSymbolItem[];
    language: Language;
    onSelectSymbol: (symbol: string) => void;
}> = ({ items, language, onSelectSymbol }) => {
    const t = translations[language];
    if (items.length === 0) return null;

    return (
        <section
            id="overview-sec-related"
            className="overview-section-card"
            data-testid="overview-related-card"
        >
            <div className="overview-card-header">
                <h3>{t.terminalRelatedTitle}</h3>
            </div>
            <div className="overview-related-scroll">
                {items.map((item) => (
                    <button
                        key={item.symbol}
                        type="button"
                        className="overview-related-card"
                        data-testid={`related-symbol-${item.symbol}`}
                        onClick={() => onSelectSymbol(item.symbol)}
                    >
                        <div className="overview-related-top">
                            <strong>{item.symbol}</strong>
                            <span className="overview-related-market">{item.market}</span>
                        </div>
                        <span className="overview-related-name">{item.name}</span>
                    </button>
                ))}
            </div>
        </section>
    );
};

/* ── 8. Compact News Preview Card (Top 3) ── */
export const OverviewNewsPreviewCard: FC<{
    items: StockNewsItem[];
    language: Language;
    onOpenNewsTab: () => void;
    onSelectNews?: (item: StockNewsItem) => void;
}> = ({ items, language, onOpenNewsTab, onSelectNews }) => {
    const t = translations[language];
    if (items.length === 0) return null;
    const topItems = items.slice(0, 3);

    return (
        <section
            id="overview-sec-news"
            className="overview-section-card"
            data-testid="overview-news-preview-card"
        >
            <div className="overview-card-header">
                <h3>{t.terminalNewsTitle}</h3>
                <button
                    type="button"
                    className="overview-inline-link-btn"
                    onClick={onOpenNewsTab}
                >
                    {t.terminalViewAllNews}
                </button>
            </div>
            <div className="overview-news-preview-list">
                {topItems.map((item) => (
                    <button
                        key={item.id}
                        type="button"
                        className="overview-news-preview-item"
                        onClick={() => {
                            onOpenNewsTab();
                            onSelectNews?.(item);
                        }}
                    >
                        <span className="overview-news-preview-title">{item.title}</span>
                        <span className="overview-news-preview-meta">
                            {[item.publisher, formatRelativeNewsTime(item.publishedAt, language)].filter(Boolean).join(' · ')}
                        </span>
                    </button>
                ))}
            </div>
        </section>
    );
};
