import type { FC } from 'react';
import { ChevronRight, Newspaper, RefreshCw, Zap } from 'lucide-react';
import { formatBannerNewsTimestamp, formatRelativeNewsTime, type StockNewsItem } from '../services/terminalInsights';
import { translations, type Language } from '../translations';

export interface TerminalNewsPanelProps {
    symbol: string;
    items: StockNewsItem[];
    loading: boolean;
    error: string | null;
    language: Language;
    onRefresh: () => void;
    onSelectNews: (item: StockNewsItem) => void;
}

export const TerminalNewsPanel: FC<TerminalNewsPanelProps> = ({
    symbol,
    items,
    loading,
    error,
    language,
    onRefresh,
    onSelectNews,
}) => {
    const t = translations[language];

    return (
        <div className="terminal-panel-scroll" data-testid="terminal-news-panel">
            <div className="news-panel-header">
                <div className="news-panel-title-wrap">
                    <Newspaper size={15} aria-hidden="true" />
                    <h3>{t.terminalNewsTitle}</h3>
                    <span className="news-symbol-pill">{symbol}</span>
                </div>
                <button
                    type="button"
                    className="news-refresh-btn"
                    data-testid="news-refresh-btn"
                    disabled={loading}
                    onClick={onRefresh}
                >
                    <RefreshCw size={13} className={loading ? 'spin' : ''} />
                    <span>{t.terminalNewsRefresh}</span>
                </button>
            </div>

            {loading && items.length === 0 && (
                <div className="news-list" data-testid="terminal-news-loading">
                    {Array.from({ length: 4 }).map((_, idx) => (
                        <div key={idx} className="news-skeleton" aria-hidden="true">
                            <span className="news-skeleton-title" />
                            <span className="news-skeleton-meta" />
                        </div>
                    ))}
                </div>
            )}

            {!loading && error && items.length === 0 && (
                <div className="overview-error-card" role="alert" data-testid="terminal-news-error">
                    <p>{t.terminalNewsError}</p>
                    <button
                        type="button"
                        className="terminal-retry-btn"
                        data-testid="news-retry-btn"
                        onClick={onRefresh}
                    >
                        {t.terminalRetry}
                    </button>
                </div>
            )}

            {!loading && !error && items.length === 0 && (
                <div className="overview-error-card" data-testid="terminal-news-empty">
                    <p>{t.terminalNewsEmpty}</p>
                </div>
            )}

            {items.length > 0 && (
                <div className="news-list">
                    {items.map((item) => {
                        const relTime = formatBannerNewsTimestamp(item.publishedAt, language)
                            || formatRelativeNewsTime(item.publishedAt, language);
                        return (
                            <button
                                key={item.id}
                                type="button"
                                className="news-card"
                                data-testid="terminal-news-item"
                                onClick={() => onSelectNews(item)}
                            >
                                <div className="news-card-meta">
                                    <span className="news-publisher">{item.publisher}</span>
                                    {relTime && <span className="news-time">{relTime}</span>}
                                    {item.isFlash && (
                                        <span className="news-flash-badge" title={t.terminalNewsFlashBadge}>
                                            <Zap size={10} aria-hidden="true" />
                                        </span>
                                    )}
                                    {item.isPaywall && (
                                        <span className="news-preview-badge">{t.terminalNewsPreviewBadge}</span>
                                    )}
                                    <ChevronRight size={14} className="news-ext-icon" aria-hidden="true" />
                                </div>
                                <h4 className="news-card-title">{item.title}</h4>
                                {item.summary && <p className="news-card-summary">{item.summary}</p>}
                                {item.relatedTickers && item.relatedTickers.length > 0 && (
                                    <div className="news-tickers-row">
                                        {item.relatedTickers.slice(0, 3).map((ticker) => (
                                            <span key={ticker} className="news-ticker-chip">
                                                {ticker}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
};
