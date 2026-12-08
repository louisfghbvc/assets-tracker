import { useMemo, useState, type CSSProperties, type FC } from 'react';
import type { HistoryRecord } from '../db/database';
import { translations, type Language } from '../translations';
import { computeAnnualHeatmap, getHeatmapIntensity } from '../utils/annualHeatmap';

export const COLOR_SCHEME_STORAGE_KEY = 'market_color_scheme';
export type MarketColorScheme = 'tw' | 'intl';

export interface AnnualHeatmapProps {
    data: HistoryRecord[];
    language: Language;
    hideValues?: boolean;
    selectedDate?: string | null;
    onSelectDate?: (date: string | null) => void;
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

function readInitialColorScheme(): MarketColorScheme {
    try {
        return localStorage.getItem(COLOR_SCHEME_STORAGE_KEY) === 'intl' ? 'intl' : 'tw';
    } catch {
        return 'tw';
    }
}

function formatSignedPct(value: number | null): string {
    if (value === null || !Number.isFinite(value)) return '—';
    const prefix = value > 0 ? '+' : '';
    return `${prefix}${value.toFixed(1)}%`;
}

function getDirectionClass(value: number | null): 'up' | 'down' | 'neutral' {
    if (value === null || !Number.isFinite(value) || value === 0) return 'neutral';
    return value > 0 ? 'up' : 'down';
}

function formatCompactValue(value: number, locale: string): string {
    return new Intl.NumberFormat(locale, {
        notation: 'compact',
        maximumFractionDigits: 1,
    }).format(value);
}

function formatFullAmount(value: number, currency: string, locale: string): string {
    const formatted = new Intl.NumberFormat(locale, {
        maximumFractionDigits: 0,
    }).format(value);
    return `${currency} ${formatted}`;
}

export const AnnualHeatmap: FC<AnnualHeatmapProps> = ({
    data,
    language,
    hideValues = false,
    selectedDate = null,
    onSelectDate,
}) => {
    const t = translations[language];
    const locale = language === 'zh' ? 'zh-TW' : 'en-US';
    const [colorScheme, setColorScheme] = useState<MarketColorScheme>(readInitialColorScheme);

    const matrix = useMemo(() => computeAnnualHeatmap(data), [data]);

    const toggleColorScheme = () => {
        const next: MarketColorScheme = colorScheme === 'tw' ? 'intl' : 'tw';
        setColorScheme(next);
        try {
            localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, next);
        } catch {
            // Ignore storage write errors (e.g. private browsing)
        }
    };

    const yearSpanLabel = useMemo(() => {
        if (matrix.kind !== 'ready' || matrix.rows.length === 0) return null;
        const latestYear = matrix.rows[0].year;
        const earliestYear = matrix.rows[matrix.rows.length - 1].year;
        return earliestYear === latestYear
            ? `${latestYear} · ${matrix.currency}`
            : `${earliestYear} – ${latestYear} · ${matrix.currency}`;
    }, [matrix]);

    return (
        <section className="annual-heatmap-section" aria-label={t.annualHeatmap}>
            <div className="heatmap-header">
                <div className="heatmap-title-group">
                    <h3>{t.annualHeatmap}</h3>
                    {yearSpanLabel && <span className="heatmap-year-range">{yearSpanLabel}</span>}
                </div>
                <button
                    type="button"
                    className="heatmap-color-toggle"
                    data-testid="heatmap-color-toggle"
                    aria-pressed={colorScheme === 'tw'}
                    onClick={toggleColorScheme}
                >
                    {colorScheme === 'tw' ? t.heatmapColorTW : t.heatmapColorIntl}
                </button>
            </div>

            {matrix.kind === 'empty' && (
                <div className="heatmap-status" role="status">
                    {t.heatmapEmpty}
                </div>
            )}

            {matrix.kind === 'unavailable' && (
                <div className="heatmap-status" role="status">
                    {t.heatmapMixedCurrency}
                </div>
            )}

            {matrix.kind === 'ready' && (
                <>
                    {matrix.snapshotCount < 2 && (
                        <div className="heatmap-status heatmap-status-inline" role="status">
                            {t.heatmapSingleSnapshot}
                        </div>
                    )}
                    <div
                        className={`heatmap-scroll-wrap color-scheme-${colorScheme}`}
                        data-testid="annual-heatmap"
                    >
                        <table className="annual-heatmap-table">
                            <thead>
                                <tr>
                                    <th scope="col" className="heatmap-sticky-col">{t.heatmapYear}</th>
                                    {MONTHS.map((m) => (
                                        <th key={m} scope="col">
                                            {language === 'zh' ? `${m}${t.heatmapMonthSuffix}` : EN_MONTHS[m - 1]}
                                        </th>
                                    ))}
                                    <th scope="col" className="heatmap-num heatmap-sep">{t.heatmapStart}</th>
                                    <th scope="col" className="heatmap-num">{t.heatmapEnd}</th>
                                    <th scope="col" className="heatmap-num">{t.heatmapAnnual}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {matrix.rows.map((row) => {
                                    const annualDir = getDirectionClass(row.netChangePct);
                                    return (
                                        <tr key={row.year}>
                                            <th scope="row" className="heatmap-sticky-col heatmap-year-cell">
                                                {row.year}
                                            </th>
                                            {MONTHS.map((m) => {
                                                const cell = row.months[m];
                                                if (!cell) {
                                                    return (
                                                        <td
                                                            key={m}
                                                            className="heatmap-empty-cell"
                                                            aria-label={`${row.year}-${String(m).padStart(2, '0')}`}
                                                        >
                                                            —
                                                        </td>
                                                    );
                                                }

                                                const isSelected = selectedDate === cell.date;
                                                const dirClass = getDirectionClass(cell.pctChange);
                                                const alpha = cell.pctChange === null ? 0 : getHeatmapIntensity(cell.pctChange);
                                                const label = formatSignedPct(cell.pctChange);
                                                const cellMeta = hideValues
                                                    ? `${cell.date} (${label})`
                                                    : `${cell.date}: ${formatFullAmount(cell.totalValue, row.currency, locale)} (${label})`;

                                                return (
                                                    <td key={m}>
                                                        <button
                                                            type="button"
                                                            className={`heatmap-cell ${dirClass}${isSelected ? ' selected' : ''}`}
                                                            style={{ '--hm-alpha': String(alpha) } as CSSProperties}
                                                            aria-pressed={isSelected}
                                                            data-heatmap-date={cell.date}
                                                            title={cellMeta}
                                                            aria-label={cellMeta}
                                                            onClick={() => onSelectDate?.(isSelected ? null : cell.date)}
                                                        >
                                                            {label}
                                                        </button>
                                                    </td>
                                                );
                                            })}
                                            <td
                                                className="heatmap-num heatmap-sep"
                                                title={hideValues ? undefined : formatFullAmount(row.startValue, row.currency, locale)}
                                            >
                                                {hideValues ? '••••' : formatCompactValue(row.startValue, locale)}
                                            </td>
                                            <td
                                                className="heatmap-num"
                                                title={hideValues ? undefined : formatFullAmount(row.endValue, row.currency, locale)}
                                            >
                                                {hideValues ? '••••' : formatCompactValue(row.endValue, locale)}
                                            </td>
                                            <td className={`heatmap-num heatmap-annual-cell ${annualDir}`}>
                                                {formatSignedPct(row.netChangePct)}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    <p className="heatmap-caption">
                        <span>{t.heatmapClickHint}</span>
                        <span>{t.heatmapDisclaimer}</span>
                    </p>
                </>
            )}
        </section>
    );
};
