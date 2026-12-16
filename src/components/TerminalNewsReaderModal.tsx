import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ExternalLink, Share2, Zap } from 'lucide-react';
import { AssetLogo } from './AssetLogo';
import { inferTerminalMarket, symbolsMatch, toChartQuerySymbol } from '../services/terminalData';
import {
    fetchNewsArticle,
    formatBannerNewsTimestamp,
    type StockNewsArticle,
    type StockNewsItem,
} from '../services/terminalInsights';
import { translations, type Language } from '../translations';

export interface TerminalNewsReaderModalProps {
    item: StockNewsItem | null;
    activeSymbol: string;
    language: Language;
    onClose: () => void;
    onSelectSymbol?: (symbol: string) => void;
}

export const TerminalNewsReaderModal: FC<TerminalNewsReaderModalProps> = ({
    item,
    activeSymbol,
    language,
    onClose,
    onSelectSymbol,
}) => {
    const t = translations[language];
    const [article, setArticle] = useState<StockNewsArticle | null>(null);
    const [loading, setLoading] = useState<boolean>(false);
    const [copied, setCopied] = useState<boolean>(false);
    const touchStartRef = useRef<{ x: number; y: number } | null>(null);

    useEffect(() => {
        if (!item) {
            setArticle(null);
            setLoading(false);
            return;
        }

        let cancelled = false;
        setLoading(true);
        setArticle(null);
        setCopied(false);

        fetchNewsArticle(item, language)
            .then((result) => {
                if (cancelled) return;
                setArticle(result);
                setLoading(false);
            })
            .catch(() => {
                if (cancelled) return;
                setArticle({
                    url: item.link,
                    paragraphs: item.summary ? [item.summary] : [],
                    isPaywallExcerpt: Boolean(item.isPaywall),
                    fetchedAt: Date.now(),
                });
                setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [item?.id, item?.link, language]);

    useEffect(() => {
        if (!item || typeof document === 'undefined') return;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.body.style.overflow = prevOverflow;
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [item, onClose]);

    const tickerPills = useMemo(() => {
        if (!item) return [];
        const rawList = [activeSymbol, ...(item.relatedTickers ?? [])];
        const out: string[] = [];
        for (const raw of rawList) {
            const sym = toChartQuerySymbol(raw);
            if (!sym) continue;
            if (out.some((existing) => symbolsMatch(existing, sym))) continue;
            out.push(sym);
            if (out.length >= 5) break;
        }
        return out;
    }, [activeSymbol, item]);

    const footerTags = useMemo(() => {
        if (!item) return [];
        const market = inferTerminalMarket(activeSymbol);
        const marketLabel = market === 'US'
            ? t.terminalNewsTagUS
            : market === 'TW'
                ? t.terminalNewsTagTW
                : market === 'Crypto'
                    ? t.terminalNewsTagCrypto
                    : t.terminalNewsTagIndex;

        const candidates = [...(article?.tags ?? []), item.publisher, marketLabel];
        const out: string[] = [];
        const seen = new Set<string>();
        for (const raw of candidates) {
            const clean = raw.trim();
            if (!clean) continue;
            const key = clean.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(clean);
            if (out.length >= 4) break;
        }
        return out;
    }, [activeSymbol, article?.tags, item, t]);

    if (!item || typeof document === 'undefined') {
        return null;
    }

    const timestampLabel = formatBannerNewsTimestamp(item.publishedAt, language);
    const paragraphs = article?.paragraphs ?? [];
    const showFallbackNotice = !loading && Boolean(article?.isPaywallExcerpt || paragraphs.length === 0);

    const handleShare = async () => {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: item.title, url: item.link });
                return;
            } catch (err) {
                if (err instanceof Error && err.name === 'AbortError') return;
            }
        }
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            try {
                await navigator.clipboard.writeText(item.link);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
                return;
            } catch {
                // Fall through to opening original URL
            }
        }
        if (typeof window !== 'undefined') {
            window.open(item.link, '_blank', 'noopener,noreferrer');
        }
    };

    return createPortal(
        <div
            className="news-reader-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="news-reader-title"
            onClick={onClose}
        >
            <div
                className="news-reader-sheet"
                data-testid="news-reader-modal"
                onClick={(e) => e.stopPropagation()}
                onTouchStart={(e) => {
                    if (e.touches.length !== 1) return;
                    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                }}
                onTouchEnd={(e) => {
                    const start = touchStartRef.current;
                    touchStartRef.current = null;
                    if (!start || e.changedTouches.length !== 1) return;
                    const dx = e.changedTouches[0].clientX - start.x;
                    const dy = Math.abs(e.changedTouches[0].clientY - start.y);
                    if (dx > 75 && dx > dy * 1.5) {
                        onClose();
                    }
                }}
            >
                <header className="news-reader-topbar">
                    <button
                        type="button"
                        className="news-reader-back-btn"
                        data-testid="news-reader-back"
                        onClick={onClose}
                    >
                        <ChevronLeft size={19} aria-hidden="true" />
                        <span>{t.terminalNewsBack}</span>
                    </button>

                    <div className="news-reader-actions">
                        <button
                            type="button"
                            className="news-reader-icon-btn"
                            data-testid="news-reader-share"
                            aria-label="Share news"
                            onClick={handleShare}
                        >
                            {copied ? <Check size={17} /> : <Share2 size={17} />}
                        </button>
                        <a
                            href={item.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="news-reader-icon-btn"
                            data-testid="news-reader-external"
                            aria-label={t.terminalNewsSourceLink}
                            title={t.terminalNewsSourceLink}
                        >
                            <ExternalLink size={17} />
                        </a>
                    </div>
                </header>

                <div className="news-reader-scroll">
                    <div className="news-reader-publisher-row">
                        <span className="news-reader-publisher">{item.publisher}</span>
                        {item.isFlash && (
                            <span className="news-flash-badge">
                                <Zap size={11} aria-hidden="true" />
                                <span>{t.terminalNewsFlashBadge}</span>
                            </span>
                        )}
                    </div>

                    <h2 id="news-reader-title" className="news-reader-title" data-testid="news-reader-title">
                        {item.title}
                    </h2>

                    {timestampLabel && (
                        <div className="news-reader-timestamp">{timestampLabel}</div>
                    )}

                    {tickerPills.length > 0 && (
                        <div className="news-reader-tickers" data-testid="news-reader-tickers">
                            {tickerPills.map((sym) => {
                                const market = inferTerminalMarket(sym);
                                const label = sym.replace(/\.(TW|TWO)$/, '');
                                const pillContent = (
                                    <>
                                        <AssetLogo
                                            symbol={sym}
                                            market={market}
                                            fallbackIcon={<span className="news-ticker-dot" aria-hidden="true" />}
                                            className="news-reader-ticker-logo"
                                        />
                                        <span>{label}</span>
                                    </>
                                );
                                if (onSelectSymbol) {
                                    return (
                                        <button
                                            key={sym}
                                            type="button"
                                            className="news-reader-ticker-pill interactive"
                                            data-testid={`news-reader-ticker-${sym}`}
                                            onClick={() => onSelectSymbol(sym)}
                                        >
                                            {pillContent}
                                        </button>
                                    );
                                }
                                return (
                                    <span key={sym} className="news-reader-ticker-pill">
                                        {pillContent}
                                    </span>
                                );
                            })}
                        </div>
                    )}

                    {loading && (
                        <div className="news-reader-skeleton" data-testid="news-reader-loading" aria-label={t.terminalNewsLoadingArticle}>
                            <span className="news-reader-skel-line wide" />
                            <span className="news-reader-skel-line" />
                            <span className="news-reader-skel-line medium" />
                            <span className="news-reader-skel-line wide" />
                            <span className="news-reader-skel-line short" />
                        </div>
                    )}

                    {!loading && paragraphs.length > 0 && (
                        <div className="news-reader-body" data-testid="news-reader-body">
                            {paragraphs.map((para, idx) => (
                                <p key={idx}>{para}</p>
                            ))}
                        </div>
                    )}

                    {showFallbackNotice && (
                        <div className="news-reader-fallback-card" data-testid="news-reader-fallback-notice">
                            <p>
                                {item.isPaywall || article?.isPaywallExcerpt
                                    ? t.terminalNewsPaywallNotice
                                    : t.terminalNewsExcerptNotice}
                            </p>
                            <a
                                href={item.link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="news-reader-original-btn"
                                data-testid="news-reader-original-cta"
                            >
                                <span>{t.terminalNewsReadOriginal}</span>
                                <ExternalLink size={14} aria-hidden="true" />
                            </a>
                        </div>
                    )}

                    <footer className="news-reader-footer">
                        <div className="news-reader-footer-tags">
                            {footerTags.map((tag) => (
                                <span key={tag} className="news-reader-tag-pill">
                                    {tag}
                                </span>
                            ))}
                        </div>
                        <div className="news-reader-footer-bar">
                            <button
                                type="button"
                                className="news-reader-footer-back-btn"
                                data-testid="news-reader-footer-back"
                                onClick={onClose}
                            >
                                <ChevronLeft size={15} aria-hidden="true" />
                                <span>{t.terminalNewsBack}</span>
                            </button>
                            <a
                                href={item.link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="news-reader-source-link"
                            >
                                <span>{t.terminalNewsSourceLink}</span>
                                <ExternalLink size={12} aria-hidden="true" />
                            </a>
                        </div>
                    </footer>
                </div>
            </div>
        </div>,
        document.body,
    );
};
