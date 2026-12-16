import { useEffect, useState, type FC } from 'react';
import { ChevronDown, ChevronRight, Newspaper, RefreshCw, Zap } from 'lucide-react';
import { formatBannerNewsTimestamp, formatRelativeNewsTime, type StockNewsItem } from '../services/terminalInsights';
import { translations, type Language } from '../translations';

export const NEWS_PAGE_SIZE = 20;

export interface TerminalNewsPanelProps {
    symbol: string;
    items: StockNewsItem[];
    loading: boolean;
    refreshing?: boolean;
    loadingMore?: boolean;
    hasMoreSources?: boolean;
    error: string | null;
    language: Language;
    onRefresh: () => void;
    onSelectNews: (item: StockNewsItem) => void;
    onLoadMoreSources?: () => void;
    onPrefetchNews?: (item: StockNewsItem) => void;
    pageSize?: number;
}

export const TerminalNewsPanel: FC<TerminalNewsPanelProps> = ({
    symbol,
    items,
    loading,
    refreshing = false,
    loadingMore = false,
    hasMoreSources = false,
    error,
    language,
    onRefresh,
    onSelectNews,
    onLoadMoreSources,
    onPrefetchNews,
    pageSize = NEWS_PAGE_SIZE,
}) => {
    const t = translations[language];
    const [visibleCount, setVisibleCount] = useState<number>(pageSize);

    useEffect(() => {
        setVisibleCount(pageSize);
    }, [symbol, language, pageSize]);

    const visibleItems = items.slice(0, visibleCount);
    const remainingBuffered = Math.max(0, items.length - visibleItems.length);
    const isBusy = loading || refreshing;

    const handleRefreshClick = () => {
        setVisibleCount(pageSize);
        onRefresh();
    };

    const handleLoadMoreClick = () => {
        if (remainingBuffered > 0) {
            setVisibleCount((prev) => prev + pageSize);
            return;
        }
        if (hasMoreSources && onLoadMoreSources && !loadingMore) {
            setVisibleCount((prev) => Math.max(prev, items.length) + pageSize);
            onLoadMoreSources();
        }
    };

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
                    disabled={isBusy}
                    onClick={handleRefreshClick}
                >
                    <RefreshCw size={13} className={isBusy ? 'spin' : ''} />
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
                        onClick={handleRefreshClick}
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

            {visibleItems.length > 0 && (
                <>
                    <div className="news-list">
                        {visibleItems.map((item) => {
                            const relTime = formatBannerNewsTimestamp(item.publishedAt, language)
                                || formatRelativeNewsTime(item.publishedAt, language);
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    className="news-card"
                                    data-testid="terminal-news-item"
                                    onPointerDown={() => onPrefetchNews?.(item)}
                                    onMouseEnter={() => onPrefetchNews?.(item)}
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

                    {(remainingBuffered > 0 || (hasMoreSources && onLoadMoreSources) || !isBusy) && (
                        <div className="news-load-more-wrap">
                            {remainingBuffered > 0 ? (
                                <button
                                    type="button"
                                    className="news-load-more-btn"
                                    data-testid="news-load-more-btn"
                                    onClick={handleLoadMoreClick}
                                >
                                    <ChevronDown size={15} aria-hidden="true" />
                                    <span>
                                        {language === 'zh'
                                            ? `${t.terminalNewsLoadMore}（${t.terminalNewsLoadMoreCount.replace('{n}', String(remainingBuffered))}）`
                                            : `${t.terminalNewsLoadMore} (${t.terminalNewsLoadMoreCount.replace('{n}', String(remainingBuffered))})`}
                                    </span>
                                </button>
                            ) : hasMoreSources && onLoadMoreSources ? (
                                <button
                                    type="button"
                                    className="news-load-more-btn"
                                    data-testid="news-load-more-btn"
                                    disabled={loadingMore}
                                    onClick={handleLoadMoreClick}
                                >
                                    {loadingMore
                                        ? <RefreshCw size={14} className="spin" aria-hidden="true" />
                                        : <ChevronDown size={15} aria-hidden="true" />}
                                    <span>{loadingMore ? t.terminalNewsLoadingMore : t.terminalNewsLoadMoreSources}</span>
                                </button>
                            ) : !isBusy ? (
                                <p className="news-all-loaded" data-testid="news-all-loaded">
                                    {t.terminalNewsAllLoaded.replace('{n}', String(items.length))}
                                </p>
                            ) : null}
                        </div>
                    )}
                </>
            )}
        </div>
    );
};
