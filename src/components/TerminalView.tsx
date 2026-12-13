import { useEffect, useMemo, useRef, useState, type FC, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, Search, Star, X } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import { TerminalChart } from './TerminalChart';
import {
    QUICK_INDEX_CATALOG,
    fetchTerminalCandles,
    inferTerminalMarket,
    loadMarketColorScheme,
    loadTerminalPreferences,
    loadWatchlist,
    normalizeTerminalSymbol,
    saveMarketColorScheme,
    saveTerminalPreferences,
    saveWatchlist,
    searchTerminalSymbols,
    symbolsMatch,
    toChartQuerySymbol,
    type PriceScaleType,
    type TerminalCandle,
    type TerminalPreferences,
    type TerminalRange,
    type TerminalTimeframe,
    type WatchlistItem,
} from '../services/terminalData';
import { translations, type Language } from '../translations';

export interface TerminalHolding {
    symbol: string;
    name: string;
    market: string;
    cost: number;
    quantity: number;
    currentPrice: number;
}

export interface TerminalViewProps {
    holdings: TerminalHolding[];
    initialSymbol?: string | null;
    language: Language;
    hideValues: boolean;
    onInitialSymbolConsumed?: () => void;
}

const TIMEFRAMES: TerminalTimeframe[] = ['1d', '1wk', '1mo'];
const RANGES: TerminalRange[] = ['1M', '3M', '6M', '1Y', '3Y', 'ALL'];
const SCALES: PriceScaleType[] = ['normal', 'percent', 'log'];

function formatQuotePrice(price: number): string {
    if (!Number.isFinite(price)) return '—';
    const abs = Math.abs(price);
    const digits = abs >= 1000 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
    return price.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

export const TerminalView: FC<TerminalViewProps> = ({
    holdings,
    initialSymbol = null,
    language,
    hideValues,
    onInitialSymbolConsumed,
}) => {
    const t = translations[language];

    const [watchlist, setWatchlist] = useState<WatchlistItem[]>(loadWatchlist);
    const [prefs, setPrefs] = useState<TerminalPreferences>(loadTerminalPreferences);
    const [colorScheme, setColorScheme] = useState<MarketColorScheme>(loadMarketColorScheme);

    const [activeSymbol, setActiveSymbol] = useState<string>(() => {
        if (initialSymbol && initialSymbol.trim()) {
            return toChartQuerySymbol(initialSymbol);
        }
        const initialPrefs = loadTerminalPreferences();
        if (initialPrefs.lastSymbol) {
            return initialPrefs.lastSymbol;
        }
        if (holdings.length > 0) {
            return toChartQuerySymbol(holdings[0].symbol);
        }
        const initialWatchlist = loadWatchlist();
        return initialWatchlist[0]?.symbol || '^TWII';
    });

    const [bars, setBars] = useState<TerminalCandle[]>([]);
    const [resolvedSymbol, setResolvedSymbol] = useState<string>(activeSymbol);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [refreshNonce, setRefreshNonce] = useState<number>(0);
    const forceRefreshRef = useRef<boolean>(false);

    const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [searchResults, setSearchResults] = useState<WatchlistItem[]>([]);
    const [isSearching, setIsSearching] = useState<boolean>(false);

    const updatePrefs = (patch: Partial<TerminalPreferences>) => {
        setPrefs((prev) => {
            const next = { ...prev, ...patch };
            saveTerminalPreferences(next);
            return next;
        });
    };

    const selectSymbol = (rawSymbol: string) => {
        const nextSym = toChartQuerySymbol(rawSymbol);
        if (!nextSym) return;
        setActiveSymbol(nextSym);
        updatePrefs({ lastSymbol: nextSym });
    };

    // Consume deep-link symbol when navigating from an Asset card
    useEffect(() => {
        if (!initialSymbol || !initialSymbol.trim()) return;
        const nextSym = toChartQuerySymbol(initialSymbol);
        if (nextSym) {
            setActiveSymbol(nextSym);
            updatePrefs({ lastSymbol: nextSym });
        }
        onInitialSymbolConsumed?.();
    }, [initialSymbol, onInitialSymbolConsumed]);

    // Persist initial activeSymbol if lastSymbol wasn't set yet
    useEffect(() => {
        if (!prefs.lastSymbol && activeSymbol) {
            updatePrefs({ lastSymbol: activeSymbol });
        }
    }, [activeSymbol, prefs.lastSymbol]);

    // Load OHLCV history when activeSymbol, timeframe, or manual refresh changes
    useEffect(() => {
        let cancelled = false;
        const forceRefresh = forceRefreshRef.current;
        forceRefreshRef.current = false;

        setLoading(true);
        setError(null);

        fetchTerminalCandles(activeSymbol, prefs.timeframe, { forceRefresh })
            .then((res) => {
                if (cancelled) return;
                setBars(res.bars);
                setResolvedSymbol(res.resolvedSymbol);
                setLoading(false);
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                setBars([]);
                setResolvedSymbol(activeSymbol);
                setError(err instanceof Error && err.message ? err.message : t.terminalLoadError);
                setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [activeSymbol, prefs.timeframe, refreshNonce, t.terminalLoadError]);

    // Debounced live search when Search modal is open
    useEffect(() => {
        if (!isSearchOpen) return;
        const trimmed = searchQuery.trim();
        if (!trimmed) {
            setSearchResults([]);
            setIsSearching(false);
            return;
        }

        let cancelled = false;
        setIsSearching(true);

        const timer = setTimeout(() => {
            searchTerminalSymbols(trimmed)
                .then((items) => {
                    if (cancelled) return;
                    setSearchResults(items);
                    setIsSearching(false);
                })
                .catch(() => {
                    if (cancelled) return;
                    setSearchResults([]);
                    setIsSearching(false);
                });
        }, 300);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [searchQuery, isSearchOpen]);

    const currentSymbolKey = resolvedSymbol || activeSymbol;

    const matchedHolding = useMemo(
        () => holdings.find((h) => symbolsMatch(h.symbol, currentSymbolKey) || symbolsMatch(h.symbol, activeSymbol)) ?? null,
        [holdings, currentSymbolKey, activeSymbol],
    );

    const matchedWatchlist = useMemo(
        () => watchlist.find((w) => symbolsMatch(w.symbol, currentSymbolKey) || symbolsMatch(w.symbol, activeSymbol)) ?? null,
        [watchlist, currentSymbolKey, activeSymbol],
    );

    const displayName = matchedHolding?.name || matchedWatchlist?.name || currentSymbolKey;
    const isInWatchlist = matchedWatchlist !== null;

    const tickerStripItems = useMemo(() => {
        const items: Array<{ symbol: string; label: string; isHolding: boolean }> = [];
        const seenSymbols: string[] = [];

        for (const h of holdings) {
            const querySym = toChartQuerySymbol(h.symbol);
            if (!querySym || seenSymbols.some((s) => symbolsMatch(s, querySym))) continue;
            seenSymbols.push(querySym);
            items.push({
                symbol: querySym,
                label: querySym.replace(/\.(TW|TWO)$/, ''),
                isHolding: true,
            });
        }

        for (const w of watchlist) {
            if (seenSymbols.some((s) => symbolsMatch(s, w.symbol))) continue;
            seenSymbols.push(w.symbol);
            items.push({
                symbol: w.symbol,
                label: w.symbol.replace(/\.(TW|TWO)$/, ''),
                isHolding: false,
            });
        }

        return items;
    }, [holdings, watchlist]);

    const toggleWatchlistItem = (item: WatchlistItem) => {
        const normalizedSym = normalizeTerminalSymbol(item.symbol);
        if (!normalizedSym) return;
        setWatchlist((prev) => {
            const exists = prev.some((w) => symbolsMatch(w.symbol, normalizedSym));
            const next = exists
                ? prev.filter((w) => !symbolsMatch(w.symbol, normalizedSym))
                : [{ ...item, symbol: normalizedSym }, ...prev];
            saveWatchlist(next);
            return next;
        });
    };

    const removeWatchlistItem = (symbol: string) => {
        setWatchlist((prev) => {
            const next = prev.filter((w) => !symbolsMatch(w.symbol, symbol));
            saveWatchlist(next);
            return next;
        });
    };

    const handleToggleColorScheme = () => {
        const next: MarketColorScheme = colorScheme === 'tw' ? 'intl' : 'tw';
        setColorScheme(next);
        saveMarketColorScheme(next);
    };

    const handleRefreshOrRetry = () => {
        forceRefreshRef.current = true;
        setRefreshNonce((n) => n + 1);
    };

    const handleSearchSubmit = (e: FormEvent) => {
        e.preventDefault();
        const normalized = normalizeTerminalSymbol(searchQuery);
        if (!normalized) return;
        selectSymbol(normalized);
        setSearchQuery('');
        setIsSearchOpen(false);
    };

    const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
    const prevBar = bars.length > 1 ? bars[bars.length - 2] : null;
    const latestChangePct = latestBar
        ? prevBar && prevBar.close > 0
            ? ((latestBar.close - prevBar.close) / prevBar.close) * 100
            : latestBar.open > 0
                ? ((latestBar.close - latestBar.open) / latestBar.open) * 100
                : null
        : null;
    const quoteDirClass = latestChangePct === null || latestChangePct === 0
        ? 'neutral'
        : latestChangePct > 0
            ? 'up'
            : 'down';

    const timeframeLabels: Record<TerminalTimeframe, string> = {
        '1d': t.terminalDaily,
        '1wk': t.terminalWeekly,
        '1mo': t.terminalMonthly,
    };

    const scaleLabels: Record<PriceScaleType, string> = {
        normal: t.terminalScaleNormal,
        percent: t.terminalScalePercent,
        log: t.terminalScaleLog,
    };

    return (
        <section className={`terminal-view animate-fade-in color-scheme-${colorScheme}`} data-testid="terminal-view">
            {/* Top Ticker Switcher */}
            <div className="terminal-ticker-bar">
                <div className="terminal-ticker-scroll" role="tablist" aria-label={t.terminal}>
                    {tickerStripItems.map((item) => {
                        const isActive = symbolsMatch(item.symbol, currentSymbolKey) || symbolsMatch(item.symbol, activeSymbol);
                        return (
                            <button
                                key={item.symbol}
                                type="button"
                                role="tab"
                                aria-selected={isActive}
                                data-testid={`ticker-chip-${item.symbol}`}
                                className={`terminal-chip${isActive ? ' active' : ''}${item.isHolding ? ' is-holding' : ''}`}
                                onClick={() => selectSymbol(item.symbol)}
                            >
                                {item.isHolding && <span className="holding-dot" aria-hidden="true" />}
                                <span>{item.label}</span>
                            </button>
                        );
                    })}
                </div>
                <button
                    type="button"
                    className="terminal-search-btn"
                    data-testid="terminal-search-btn"
                    aria-label={t.terminalSearchTitle}
                    onClick={() => setIsSearchOpen(true)}
                >
                    <Search size={17} />
                </button>
            </div>

            {/* Symbol Header */}
            <div className="card terminal-main-card">
                <div className="terminal-symbol-header">
                    <div className="terminal-symbol-identity">
                        <div className="terminal-symbol-title-row">
                            <h2 className="terminal-symbol-code" data-testid="terminal-active-symbol">
                                {currentSymbolKey}
                            </h2>
                            <button
                                type="button"
                                className={`terminal-icon-btn${isInWatchlist ? ' starred' : ''}`}
                                data-testid="terminal-watchlist-toggle"
                                aria-pressed={isInWatchlist}
                                aria-label={isInWatchlist ? t.terminalRemoveWatchlist : t.terminalAddWatchlist}
                                title={isInWatchlist ? t.terminalRemoveWatchlist : t.terminalAddWatchlist}
                                onClick={() => toggleWatchlistItem({
                                    symbol: currentSymbolKey,
                                    name: displayName,
                                    market: inferTerminalMarket(currentSymbolKey),
                                })}
                            >
                                <Star size={16} fill={isInWatchlist ? 'currentColor' : 'none'} />
                            </button>
                            <button
                                type="button"
                                className="terminal-icon-btn"
                                data-testid="terminal-refresh-btn"
                                aria-label={t.terminalRefresh}
                                title={t.terminalRefresh}
                                disabled={loading}
                                onClick={handleRefreshOrRetry}
                            >
                                <RefreshCw size={15} className={loading ? 'spin' : ''} />
                            </button>
                        </div>
                        <p className="terminal-symbol-name">{displayName}</p>
                    </div>

                    <div className="terminal-quote-summary">
                        <span className="terminal-quote-price" data-testid="terminal-quote-price">
                            {latestBar ? formatQuotePrice(latestBar.close) : '—'}
                        </span>
                        {latestChangePct !== null && (
                            <span className={`terminal-quote-chg ${quoteDirClass}`}>
                                {latestChangePct > 0 ? '+' : ''}
                                {latestChangePct.toFixed(2)}%
                            </span>
                        )}
                    </div>
                </div>

                {matchedHolding && (
                    <div className="terminal-holding-badge-row">
                        <span className="terminal-holding-cost" data-testid="terminal-holding-cost">
                            {t.avgCost}: {hideValues ? '••••' : formatQuotePrice(matchedHolding.cost)}
                        </span>
                        {hideValues && (
                            <span className="terminal-cost-hidden-hint">{t.terminalCostHiddenInPrivacy}</span>
                        )}
                    </div>
                )}

                {/* Timeframe, Range & Chart Mode Controls */}
                <div className="terminal-controls">
                    <div className="terminal-controls-row">
                        <div className="terminal-pill-group">
                            {TIMEFRAMES.map((tf) => (
                                <button
                                    key={tf}
                                    type="button"
                                    data-testid={`terminal-tf-${tf}`}
                                    aria-pressed={prefs.timeframe === tf}
                                    className={`terminal-pill${prefs.timeframe === tf ? ' active' : ''}`}
                                    onClick={() => updatePrefs({ timeframe: tf })}
                                >
                                    {timeframeLabels[tf]}
                                </button>
                            ))}
                        </div>

                        <div className="terminal-pill-group">
                            {SCALES.map((mode) => (
                                <button
                                    key={mode}
                                    type="button"
                                    data-testid={`terminal-scale-${mode}`}
                                    aria-pressed={prefs.scaleMode === mode}
                                    className={`terminal-pill${prefs.scaleMode === mode ? ' active' : ''}`}
                                    onClick={() => updatePrefs({ scaleMode: mode })}
                                >
                                    {scaleLabels[mode]}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="terminal-controls-row">
                        <div className="terminal-pill-group terminal-range-scroll">
                            {RANGES.map((r) => (
                                <button
                                    key={r}
                                    type="button"
                                    data-testid={`terminal-range-${r}`}
                                    aria-pressed={prefs.range === r}
                                    className={`terminal-pill${prefs.range === r ? ' active' : ''}`}
                                    onClick={() => updatePrefs({ range: r })}
                                >
                                    {r}
                                </button>
                            ))}
                        </div>

                        <div className="terminal-mode-actions">
                            <button
                                type="button"
                                className="terminal-mode-chip"
                                data-testid="terminal-color-toggle"
                                aria-pressed={colorScheme === 'tw'}
                                onClick={handleToggleColorScheme}
                            >
                                {colorScheme === 'tw' ? t.heatmapColorTW : t.heatmapColorIntl}
                            </button>

                            {matchedHolding && (
                                <button
                                    type="button"
                                    className={`terminal-mode-chip${prefs.showCostLine && !hideValues ? ' active' : ''}`}
                                    data-testid="terminal-cost-line-toggle"
                                    aria-pressed={prefs.showCostLine && !hideValues}
                                    disabled={hideValues}
                                    onClick={() => updatePrefs({ showCostLine: !prefs.showCostLine })}
                                >
                                    {t.terminalCostLine}
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                {/* Candlestick Chart Area */}
                <div className="terminal-chart-card">
                    {loading && (
                        <div className="terminal-chart-state" role="status">
                            <div className="spinner" />
                            <span>{t.terminalLoading}</span>
                        </div>
                    )}

                    {!loading && error && (
                        <div className="terminal-chart-state error" role="alert">
                            <p>{error}</p>
                            <button
                                type="button"
                                className="terminal-retry-btn"
                                data-testid="terminal-retry-btn"
                                onClick={handleRefreshOrRetry}
                            >
                                {t.terminalRetry}
                            </button>
                        </div>
                    )}

                    {!loading && !error && bars.length > 0 && (
                        <TerminalChart
                            symbol={currentSymbolKey}
                            bars={bars}
                            range={prefs.range}
                            timeframe={prefs.timeframe}
                            scaleMode={prefs.scaleMode}
                            colorScheme={colorScheme}
                            avgCost={matchedHolding?.cost ?? null}
                            showCostLine={prefs.showCostLine}
                            hideValues={hideValues}
                            language={language}
                        />
                    )}
                </div>
            </div>

            {/* Search & Watchlist Modal */}
            {isSearchOpen && typeof document !== 'undefined' && createPortal(
                <div
                    className="modal-overlay terminal-search-overlay"
                    data-testid="terminal-search-modal"
                    onClick={() => setIsSearchOpen(false)}
                >
                    <div
                        className="modal-content terminal-search-sheet"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header">
                            <h3>{t.terminalSearchTitle}</h3>
                            <button
                                type="button"
                                className="close-btn"
                                aria-label={t.cancel}
                                onClick={() => setIsSearchOpen(false)}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <form className="terminal-search-form" onSubmit={handleSearchSubmit}>
                            <input
                                type="text"
                                autoFocus
                                className="terminal-search-input"
                                data-testid="terminal-search-input"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder={t.terminalSearchPlaceholder}
                            />
                            <button
                                type="submit"
                                className="terminal-direct-open-btn"
                                data-testid="terminal-direct-open-btn"
                                disabled={!searchQuery.trim()}
                            >
                                {t.terminalDirectOpen}
                            </button>
                        </form>

                        {searchQuery.trim() ? (
                            <div className="terminal-search-section">
                                {isSearching ? (
                                    <p className="terminal-search-empty">{t.terminalLoading}</p>
                                ) : searchResults.length === 0 ? (
                                    <p className="terminal-search-empty">{t.terminalNoResults}</p>
                                ) : (
                                    <div className="terminal-search-list">
                                        {searchResults.map((item) => {
                                            const starred = watchlist.some((w) => symbolsMatch(w.symbol, item.symbol));
                                            return (
                                                <div
                                                    key={item.symbol}
                                                    className="terminal-search-row"
                                                    data-testid={`search-result-${item.symbol}`}
                                                    onClick={() => {
                                                        selectSymbol(item.symbol);
                                                        setSearchQuery('');
                                                        setIsSearchOpen(false);
                                                    }}
                                                >
                                                    <div className="terminal-search-row-info">
                                                        <strong>{item.symbol}</strong>
                                                        <span>{item.name}</span>
                                                    </div>
                                                    <div className="terminal-search-row-actions">
                                                        <span className="terminal-market-tag">{item.market}</span>
                                                        <button
                                                            type="button"
                                                            className={`terminal-icon-btn${starred ? ' starred' : ''}`}
                                                            data-testid={`search-star-${item.symbol}`}
                                                            aria-label={starred ? t.terminalRemoveWatchlist : t.terminalAddWatchlist}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                toggleWatchlistItem(item);
                                                            }}
                                                        >
                                                            <Star size={15} fill={starred ? 'currentColor' : 'none'} />
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        ) : (
                            <>
                                <div className="terminal-search-section">
                                    <p className="terminal-search-label">{t.terminalQuickIndices}</p>
                                    <div className="terminal-quick-chips">
                                        {QUICK_INDEX_CATALOG.map((item) => (
                                            <button
                                                key={item.symbol}
                                                type="button"
                                                className="terminal-quick-chip"
                                                onClick={() => {
                                                    selectSymbol(item.symbol);
                                                    setIsSearchOpen(false);
                                                }}
                                            >
                                                {item.symbol}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="terminal-search-section">
                                    <p className="terminal-search-label">{t.terminalWatchlist}</p>
                                    {watchlist.length === 0 ? (
                                        <p className="terminal-search-empty">{t.terminalNoResults}</p>
                                    ) : (
                                        <div className="terminal-search-list">
                                            {watchlist.map((item) => (
                                                <div
                                                    key={item.symbol}
                                                    className="terminal-search-row"
                                                    onClick={() => {
                                                        selectSymbol(item.symbol);
                                                        setIsSearchOpen(false);
                                                    }}
                                                >
                                                    <div className="terminal-search-row-info">
                                                        <strong>{item.symbol}</strong>
                                                        <span>{item.name}</span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        className="terminal-icon-btn"
                                                        data-testid={`watchlist-remove-${item.symbol}`}
                                                        aria-label={t.terminalRemoveWatchlist}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            removeWatchlistItem(item.symbol);
                                                        }}
                                                    >
                                                        <X size={15} />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </div>,
                document.body,
            )}
        </section>
    );
};
