import { useCallback, useEffect, useMemo, useRef, useState, type FC, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpDown, Moon, Plus, RefreshCw, Search, Star, Sun, X } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import { AssetLogo } from './AssetLogo';
import type { TerminalHolding } from './TerminalView';
import {
    subscribeMultiLiveQuotes,
    type LiveStreamSource,
    type LiveStreamState,
    type LiveTick,
} from '../services/liveStream';
import {
    QUICK_INDEX_CATALOG,
    fetchWatchlistQuotes,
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
    type ExtendedHoursQuote,
    type TerminalMarket,
    type TerminalPreferences,
    type WatchlistItem,
    type WatchlistQuote,
} from '../services/terminalData';
import { translations, type Language } from '../translations';
import { AUTO_REFRESH_INTERVAL_MS, getMarketSessionState } from '../utils/marketHours';

export interface WatchlistViewProps {
    holdings: TerminalHolding[];
    language: Language;
    onSelectSymbol: (symbol: string) => void;
    onLivePriceUpdate?: (symbol: string, price: number, extendedHours?: ExtendedHoursQuote | null) => void;
}

type WatchlistFilter = 'all' | 'holdings' | 'watchlist' | 'index';
type WatchlistSortMode = 'default' | 'pctDesc' | 'pctAsc';

interface MergedWatchlistEntry {
    symbol: string;
    displaySymbol: string;
    name: string;
    market: TerminalMarket;
    isHolding: boolean;
    isWatchlist: boolean;
    holdingCurrentPrice?: number;
}

const MONOGRAM_COLORS: Record<TerminalMarket, string> = {
    US: '#2563eb',
    TW: '#059669',
    Crypto: '#d97706',
    Index: '#6366f1',
};

function formatPrice(price: number): string {
    if (!Number.isFinite(price) || price <= 0) return '—';
    const abs = Math.abs(price);
    const digits = abs >= 1000 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
    return price.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatDiffValue(diff: number, referencePrice?: number): string {
    const scale = typeof referencePrice === 'number' && Number.isFinite(referencePrice) && referencePrice > 0
        ? Math.abs(referencePrice)
        : Math.abs(diff);
    const digits = scale >= 1000 ? 1 : scale >= 10 ? 2 : scale >= 1 ? 3 : 4;
    return Math.abs(diff).toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatSignedDelta(
    change: number | undefined,
    changePercent: number | undefined,
    referencePrice?: number,
): string | null {
    if (
        typeof change !== 'number'
        || !Number.isFinite(change)
        || typeof changePercent !== 'number'
        || !Number.isFinite(changePercent)
    ) {
        return null;
    }
    const sign = change > 0 ? '+' : change < 0 ? '−' : '';
    const pctSign = changePercent > 0 ? '+' : changePercent < 0 ? '−' : '';
    const absPct = Math.abs(changePercent).toFixed(2);
    return `${sign}${formatDiffValue(change, referencePrice)} ${pctSign}${absPct}%`;
}

function getMonogramText(symbol: string): string {
    const clean = symbol.replace(/^\^/, '').replace(/\.(TW|TWO)$/, '').replace(/-USD.*$/, '');
    return clean.slice(0, 2).toUpperCase() || '??';
}

export const WatchlistView: FC<WatchlistViewProps> = ({
    holdings,
    language,
    onSelectSymbol,
    onLivePriceUpdate,
}) => {
    const t = translations[language];

    const [watchlist, setWatchlist] = useState<WatchlistItem[]>(loadWatchlist);
    const [prefs, setPrefs] = useState<TerminalPreferences>(loadTerminalPreferences);
    const [colorScheme, setColorScheme] = useState<MarketColorScheme>(loadMarketColorScheme);
    const [filter, setFilter] = useState<WatchlistFilter>('all');
    const [sortMode, setSortMode] = useState<WatchlistSortMode>('default');

    const [quotes, setQuotes] = useState<Record<string, WatchlistQuote>>(() => {
        const seeded: Record<string, WatchlistQuote> = {};
        for (const h of holdings) {
            if (!h || typeof h.symbol !== 'string') continue;
            const sym = toChartQuerySymbol(h.symbol);
            if (sym && Number.isFinite(h.currentPrice) && h.currentPrice > 0) {
                seeded[sym] = {
                    symbol: sym,
                    price: h.currentPrice,
                    updatedAt: 0,
                };
            }
        }
        return seeded;
    });

    const [flashMap, setFlashMap] = useState<Record<string, 'up' | 'down'>>({});
    const [streamState, setStreamState] = useState<LiveStreamState>('fallback');
    const [streamSource, setStreamSource] = useState<LiveStreamSource>('polling');
    const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

    const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [searchResults, setSearchResults] = useState<WatchlistItem[]>([]);
    const [isSearching, setIsSearching] = useState<boolean>(false);

    const quotesRef = useRef<Record<string, WatchlistQuote>>(quotes);
    quotesRef.current = quotes;
    const streamStateRef = useRef<LiveStreamState>(streamState);
    streamStateRef.current = streamState;
    const onLivePriceUpdateRef = useRef(onLivePriceUpdate);
    onLivePriceUpdateRef.current = onLivePriceUpdate;

    const pendingTicksRef = useRef<Map<string, LiveTick>>(new Map());
    const tickFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastTickFlushAtRef = useRef<number>(0);
    const flashTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
    const lastParentSyncMapRef = useRef<Map<string, number>>(new Map());
    const lastFallbackSyncAtRef = useRef<number>(0);
    const holdingSymbolsRef = useRef<Set<string>>(new Set());

    const mergedEntries = useMemo<MergedWatchlistEntry[]>(() => {
        const bySymbol = new Map<string, MergedWatchlistEntry>();

        for (const h of holdings) {
            if (!h || typeof h.symbol !== 'string') continue;
            const sym = toChartQuerySymbol(h.symbol);
            if (!sym) continue;
            const existing = bySymbol.get(sym);
            if (existing) {
                existing.isHolding = true;
                if (!existing.holdingCurrentPrice && h.currentPrice > 0) {
                    existing.holdingCurrentPrice = h.currentPrice;
                }
                continue;
            }
            bySymbol.set(sym, {
                symbol: sym,
                displaySymbol: sym.replace(/\.(TW|TWO)$/, ''),
                name: h.name || sym,
                market: inferTerminalMarket(sym),
                isHolding: true,
                isWatchlist: false,
                holdingCurrentPrice: h.currentPrice > 0 ? h.currentPrice : undefined,
            });
        }

        for (const w of watchlist) {
            const sym = normalizeTerminalSymbol(w.symbol);
            if (!sym) continue;
            const matchedKey = Array.from(bySymbol.keys()).find((k) => symbolsMatch(k, sym));
            if (matchedKey) {
                const entry = bySymbol.get(matchedKey)!;
                entry.isWatchlist = true;
                continue;
            }
            bySymbol.set(sym, {
                symbol: sym,
                displaySymbol: sym.replace(/\.(TW|TWO)$/, ''),
                name: w.name || sym,
                market: w.market || inferTerminalMarket(sym),
                isHolding: false,
                isWatchlist: true,
            });
        }

        return Array.from(bySymbol.values());
    }, [holdings, watchlist]);

    const holdingSet = useMemo(() => {
        const next = new Set<string>();
        for (const entry of mergedEntries) {
            if (entry.isHolding) next.add(entry.symbol);
        }
        return next;
    }, [mergedEntries]);
    holdingSymbolsRef.current = holdingSet;

    const allSymbols = useMemo(() => mergedEntries.map((e) => e.symbol), [mergedEntries]);
    const allSymbolsKey = allSymbols.join('|');

    const openSymbols = useMemo(
        () => allSymbols.filter((sym) => getMarketSessionState(inferTerminalMarket(sym), sym) !== 'closed'),
        [allSymbols],
    );
    const openSymbolsKey = openSymbols.join('|');
    const anyMarketOpen = openSymbols.length > 0;

    // Keep seed prices populated if holdings arrive after mount
    useEffect(() => {
        setQuotes((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const entry of mergedEntries) {
                if (!next[entry.symbol] && entry.holdingCurrentPrice && entry.holdingCurrentPrice > 0) {
                    next[entry.symbol] = {
                        symbol: entry.symbol,
                        price: entry.holdingCurrentPrice,
                        updatedAt: 0,
                    };
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
    }, [mergedEntries]);

    const refreshSnapshots = useCallback(async (symbolsToFetch: string[], force = false) => {
        if (symbolsToFetch.length === 0) return;
        if (force) setIsRefreshing(true);
        try {
            const fetched = await fetchWatchlistQuotes(symbolsToFetch);
            lastFallbackSyncAtRef.current = Date.now();
            setQuotes((prev) => {
                const next = { ...prev };
                for (const [sym, snap] of Object.entries(fetched)) {
                    const current = prev[sym];
                    if (
                        !force
                        && current
                        && current.updatedAt > snap.updatedAt
                    ) {
                        continue;
                    }
                    next[sym] = snap;
                }
                return next;
            });
        } catch {
            // Non-blocking background quote refresh error
        } finally {
            if (force) setIsRefreshing(false);
        }
    }, []);

    // Initial batch quote snapshot fetch when symbol list changes
    useEffect(() => {
        if (allSymbols.length === 0) return;
        void refreshSnapshots(allSymbols, false);
    }, [allSymbolsKey, refreshSnapshots]);

    // Multi-symbol live streaming with 250ms batched tick flush
    useEffect(() => {
        const clearTimers = () => {
            pendingTicksRef.current.clear();
            if (tickFlushTimerRef.current !== null) {
                clearTimeout(tickFlushTimerRef.current);
                tickFlushTimerRef.current = null;
            }
            for (const tId of flashTimersRef.current.values()) {
                clearTimeout(tId);
            }
            flashTimersRef.current.clear();
        };

        if (!prefs.autoRefresh) {
            setStreamState('paused');
            setStreamSource('polling');
            return clearTimers;
        }

        if (!anyMarketOpen || openSymbols.length === 0) {
            setStreamState('closed');
            setStreamSource('polling');
            return clearTimers;
        }

        let cancelled = false;

        const scheduleFlashClear = (sym: string, dir: 'up' | 'down') => {
            setFlashMap((prev) => ({ ...prev, [sym]: dir }));
            const existingTimer = flashTimersRef.current.get(sym);
            if (existingTimer !== undefined) {
                clearTimeout(existingTimer);
            }
            const nextTimer = setTimeout(() => {
                flashTimersRef.current.delete(sym);
                setFlashMap((prev) => {
                    if (!(sym in prev)) return prev;
                    const copy = { ...prev };
                    delete copy[sym];
                    return copy;
                });
            }, 550);
            flashTimersRef.current.set(sym, nextTimer);
        };

        const flushPendingTicks = () => {
            if (cancelled || pendingTicksRef.current.size === 0) return;
            const batch = Array.from(pendingTicksRef.current.values());
            pendingTicksRef.current.clear();
            const now = Date.now();
            lastTickFlushAtRef.current = now;

            const currentQuotes = quotesRef.current;
            const updates: Record<string, WatchlistQuote> = {};
            const flashes: Array<[string, 'up' | 'down']> = [];

            for (const tick of batch) {
                const sym = tick.symbol;
                const prev = currentQuotes[sym];

                if (tick.session === 'pre' || tick.session === 'post' || tick.session === 'overnight') {
                    const baseRegular = prev?.price ?? tick.price;
                    const extChange = typeof tick.change === 'number' && Number.isFinite(tick.change)
                        ? tick.change
                        : tick.price - baseRegular;
                    const extPct = typeof tick.changePercent === 'number' && Number.isFinite(tick.changePercent)
                        ? tick.changePercent
                        : baseRegular > 0
                            ? (extChange / baseRegular) * 100
                            : 0;
                    const nextExt: ExtendedHoursQuote = {
                        session: tick.session,
                        price: tick.price,
                        change: extChange,
                        changePercent: extPct,
                        timestamp: Math.floor(tick.timestampMs / 1000),
                    };

                    if (prev?.extendedHours && prev.extendedHours.price !== tick.price) {
                        flashes.push([sym, tick.price > prev.extendedHours.price ? 'up' : 'down']);
                    }

                    updates[sym] = {
                        symbol: sym,
                        price: baseRegular,
                        ...(prev?.previousClose !== undefined ? { previousClose: prev.previousClose } : {}),
                        ...(prev?.change !== undefined ? { change: prev.change } : {}),
                        ...(prev?.changePercent !== undefined ? { changePercent: prev.changePercent } : {}),
                        extendedHours: nextExt,
                        updatedAt: now,
                    };

                    if (holdingSymbolsRef.current.has(sym)) {
                        const lastSync = lastParentSyncMapRef.current.get(sym) ?? 0;
                        if (now - lastSync >= 3_000) {
                            lastParentSyncMapRef.current.set(sym, now);
                            onLivePriceUpdateRef.current?.(sym, baseRegular, nextExt);
                        }
                    }
                    continue;
                }

                const prevClose = prev?.previousClose;
                const nextChange = typeof tick.change === 'number' && Number.isFinite(tick.change)
                    ? tick.change
                    : prevClose !== undefined && prevClose > 0
                        ? tick.price - prevClose
                        : prev?.change;
                const nextPct = typeof tick.changePercent === 'number' && Number.isFinite(tick.changePercent)
                    ? tick.changePercent
                    : prevClose !== undefined && prevClose > 0
                        ? ((tick.price - prevClose) / prevClose) * 100
                        : prev?.changePercent;

                if (prev && prev.price !== tick.price) {
                    flashes.push([sym, tick.price > prev.price ? 'up' : 'down']);
                }

                updates[sym] = {
                    symbol: sym,
                    price: tick.price,
                    ...(prevClose !== undefined ? { previousClose: prevClose } : {}),
                    ...(nextChange !== undefined ? { change: nextChange } : {}),
                    ...(nextPct !== undefined ? { changePercent: nextPct } : {}),
                    extendedHours: null,
                    updatedAt: now,
                };

                if (holdingSymbolsRef.current.has(sym)) {
                    const lastSync = lastParentSyncMapRef.current.get(sym) ?? 0;
                    if (now - lastSync >= 3_000) {
                        lastParentSyncMapRef.current.set(sym, now);
                        onLivePriceUpdateRef.current?.(sym, tick.price, null);
                    }
                }
            }

            if (Object.keys(updates).length > 0) {
                setQuotes((prev) => ({ ...prev, ...updates }));
            }
            for (const [sym, dir] of flashes) {
                scheduleFlashClear(sym, dir);
            }
        };

        const handle = subscribeMultiLiveQuotes(openSymbols, {
            onStateChange: (nextState, nextSource) => {
                if (cancelled) return;
                setStreamState(nextState);
                setStreamSource(nextSource);
            },
            onTick: (tick) => {
                if (cancelled) return;
                pendingTicksRef.current.set(tick.symbol, tick);
                const now = Date.now();
                const elapsed = now - lastTickFlushAtRef.current;
                if (elapsed >= 250 && tickFlushTimerRef.current === null) {
                    flushPendingTicks();
                    return;
                }
                if (tickFlushTimerRef.current === null) {
                    tickFlushTimerRef.current = setTimeout(() => {
                        tickFlushTimerRef.current = null;
                        flushPendingTicks();
                    }, Math.max(0, 250 - elapsed));
                }
            },
        });

        return () => {
            cancelled = true;
            handle.close();
            clearTimers();
        };
    }, [prefs.autoRefresh, anyMarketOpen, openSymbolsKey]);

    // Fallback 30s batch polling when streaming is unavailable
    useEffect(() => {
        if (!prefs.autoRefresh || !anyMarketOpen || openSymbols.length === 0) {
            return;
        }

        const runFallbackPoll = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            if (streamStateRef.current === 'live') return;
            void refreshSnapshots(openSymbols, false);
        };

        const intervalId = window.setInterval(runFallbackPoll, AUTO_REFRESH_INTERVAL_MS);
        const handleVisibilityChange = () => {
            if (
                document.visibilityState === 'visible'
                && Date.now() - lastFallbackSyncAtRef.current >= AUTO_REFRESH_INTERVAL_MS
            ) {
                runFallbackPoll();
            }
        };

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibilityChange);
        }

        return () => {
            window.clearInterval(intervalId);
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', handleVisibilityChange);
            }
        };
    }, [prefs.autoRefresh, anyMarketOpen, openSymbolsKey, refreshSnapshots]);

    // Debounced search inside Search & Watchlist modal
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

    const updatePrefs = (patch: Partial<TerminalPreferences>) => {
        setPrefs((prev) => {
            const next = { ...prev, ...patch };
            saveTerminalPreferences(next);
            return next;
        });
    };

    const handleToggleColorScheme = () => {
        const next: MarketColorScheme = colorScheme === 'tw' ? 'intl' : 'tw';
        setColorScheme(next);
        saveMarketColorScheme(next);
    };

    const handleCycleSort = () => {
        setSortMode((prev) => (prev === 'default' ? 'pctDesc' : prev === 'pctDesc' ? 'pctAsc' : 'default'));
    };

    const addToWatchlist = (item: WatchlistItem) => {
        const norm = normalizeTerminalSymbol(item.symbol);
        if (!norm) return;
        setWatchlist((prev) => {
            if (prev.some((w) => symbolsMatch(w.symbol, norm))) return prev;
            const next = [{ symbol: norm, name: item.name || norm, market: item.market || inferTerminalMarket(norm) }, ...prev];
            saveWatchlist(next);
            return next;
        });
    };

    const removeFromWatchlist = (symbol: string) => {
        setWatchlist((prev) => {
            const next = prev.filter((w) => !symbolsMatch(w.symbol, symbol));
            saveWatchlist(next);
            return next;
        });
    };

    const handleSearchSubmit = (e: FormEvent) => {
        e.preventDefault();
        const normalized = normalizeTerminalSymbol(searchQuery);
        if (!normalized) return;
        setSearchQuery('');
        setIsSearchOpen(false);
        onSelectSymbol(normalized);
    };

    const visibleEntries = useMemo(() => {
        const filtered = mergedEntries.filter((entry) => {
            if (filter === 'holdings') return entry.isHolding;
            if (filter === 'watchlist') return entry.isWatchlist;
            if (filter === 'index') return entry.market === 'Index';
            return true;
        });

        if (sortMode === 'default') return filtered;

        return [...filtered].sort((a, b) => {
            const pctA = quotes[a.symbol]?.changePercent;
            const pctB = quotes[b.symbol]?.changePercent;
            const hasA = typeof pctA === 'number' && Number.isFinite(pctA);
            const hasB = typeof pctB === 'number' && Number.isFinite(pctB);
            if (!hasA && !hasB) return 0;
            if (!hasA) return 1;
            if (!hasB) return -1;
            return sortMode === 'pctDesc' ? pctB - pctA : pctA - pctB;
        });
    }, [mergedEntries, filter, sortMode, quotes]);

    const liveStatusClass = !prefs.autoRefresh
        ? 'paused'
        : !anyMarketOpen
            ? 'closed'
            : streamState === 'live'
                ? 'live'
                : streamState === 'connecting'
                    ? 'connecting'
                    : 'active';
    const liveStatusLabel = !prefs.autoRefresh
        ? t.terminalLivePaused
        : !anyMarketOpen
            ? t.terminalLiveClosed
            : streamState === 'live'
                ? (streamSource === 'twse-mis' ? t.terminalLiveMis : t.terminalLiveStream)
                : streamState === 'connecting'
                    ? t.terminalLiveConnecting
                    : t.terminalLiveAuto;
    const liveStatusTitle = !prefs.autoRefresh
        ? t.terminalLiveToggleOff
        : !anyMarketOpen
            ? t.terminalLiveClosedHint
            : streamState === 'live'
                ? t.terminalLiveStreamHint
                : streamState === 'connecting'
                    ? t.terminalLiveConnectingHint
                    : t.terminalLiveFallbackHint;

    const sortTitle = sortMode === 'pctDesc'
        ? t.watchlistSortPctDesc
        : sortMode === 'pctAsc'
            ? t.watchlistSortPctAsc
            : t.watchlistSortDefault;

    const filterTabs: Array<{ key: WatchlistFilter; label: string }> = [
        { key: 'all', label: t.watchlistFilterAll },
        { key: 'holdings', label: t.watchlistFilterHoldings },
        { key: 'watchlist', label: t.watchlistFilterWatchlist },
        { key: 'index', label: t.watchlistFilterIndex },
    ];

    return (
        <section
            className={`watchlist-view color-scheme-${colorScheme}`}
            data-testid="watchlist-view"
        >
            <header className="watchlist-header">
                <div className="watchlist-header-left">
                    <h1 className="watchlist-title">{t.watchlistTitle}</h1>
                    <button
                        type="button"
                        className={`terminal-live-pill ${liveStatusClass}`}
                        data-testid="watchlist-live-toggle"
                        data-stream-state={streamState}
                        data-stream-source={streamSource}
                        aria-pressed={prefs.autoRefresh}
                        aria-label={liveStatusTitle}
                        title={liveStatusTitle}
                        onClick={() => updatePrefs({ autoRefresh: !prefs.autoRefresh })}
                    >
                        <span className="terminal-live-dot" aria-hidden="true" />
                        <span>{liveStatusLabel}</span>
                    </button>
                </div>

                <div className="watchlist-toolbar">
                    <button
                        type="button"
                        className="terminal-icon-btn watchlist-scheme-btn"
                        data-testid="watchlist-scheme-btn"
                        aria-label={colorScheme === 'tw' ? t.watchlistSchemeTw : t.watchlistSchemeIntl}
                        title={colorScheme === 'tw' ? t.watchlistSchemeTw : t.watchlistSchemeIntl}
                        onClick={handleToggleColorScheme}
                    >
                        <span>{colorScheme === 'tw' ? t.watchlistSchemeTw : t.watchlistSchemeIntl}</span>
                    </button>
                    <button
                        type="button"
                        className={`terminal-icon-btn${sortMode !== 'default' ? ' active-sort' : ''}`}
                        data-testid="watchlist-sort-btn"
                        aria-label={sortTitle}
                        title={sortTitle}
                        onClick={handleCycleSort}
                    >
                        <ArrowUpDown size={15} />
                    </button>
                    <button
                        type="button"
                        className="terminal-icon-btn"
                        data-testid="watchlist-search-btn"
                        aria-label={t.watchlistManageTitle}
                        title={t.watchlistManageTitle}
                        onClick={() => setIsSearchOpen(true)}
                    >
                        <Search size={16} />
                    </button>
                    <button
                        type="button"
                        className="terminal-icon-btn"
                        data-testid="watchlist-refresh-btn"
                        aria-label={t.refreshPrices}
                        title={t.refreshPrices}
                        disabled={isRefreshing}
                        onClick={() => void refreshSnapshots(allSymbols, true)}
                    >
                        <RefreshCw size={15} className={isRefreshing ? 'spin' : ''} />
                    </button>
                </div>
            </header>

            <div className="watchlist-filters" role="tablist" aria-label={t.watchlistTitle}>
                {filterTabs.map((tab) => (
                    <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={filter === tab.key}
                        data-testid={`watchlist-filter-${tab.key}`}
                        className={`watchlist-filter-chip${filter === tab.key ? ' active' : ''}`}
                        onClick={() => setFilter(tab.key)}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            {visibleEntries.length === 0 ? (
                <div className="watchlist-empty" data-testid="watchlist-empty">
                    <p>{t.watchlistEmpty}</p>
                    <button
                        type="button"
                        className="watchlist-empty-add-btn"
                        onClick={() => setIsSearchOpen(true)}
                    >
                        <Plus size={15} />
                        <span>{t.watchlistAddPrompt}</span>
                    </button>
                </div>
            ) : (
                <div className="watchlist-list" data-testid="watchlist-list">
                    {visibleEntries.map((entry) => {
                        const quote = quotes[entry.symbol];
                        const flash = flashMap[entry.symbol];
                        const change = quote?.change;
                        const changePercent = quote?.changePercent;
                        const dirClass = typeof changePercent !== 'number' || !Number.isFinite(changePercent) || changePercent === 0
                            ? 'neutral'
                            : changePercent > 0
                                ? 'up'
                                : 'down';
                        const deltaText = formatSignedDelta(change, changePercent, quote?.price);
                        const ext = entry.market === 'US' ? quote?.extendedHours : null;
                        const extDirClass = !ext || ext.change === 0
                            ? 'neutral'
                            : ext.change > 0
                                ? 'up'
                                : 'down';

                        return (
                            <button
                                key={entry.symbol}
                                type="button"
                                className="watchlist-row"
                                data-testid={`watchlist-row-${entry.symbol}`}
                                onClick={() => onSelectSymbol(entry.symbol)}
                            >
                                <div className="watchlist-row-left">
                                    <div className="watchlist-avatar">
                                        <AssetLogo
                                            symbol={entry.symbol}
                                            market={entry.market}
                                            className="watchlist-logo-container"
                                            fallbackIcon={(
                                                <span
                                                    className="watchlist-monogram"
                                                    style={{ backgroundColor: MONOGRAM_COLORS[entry.market] }}
                                                >
                                                    {getMonogramText(entry.symbol)}
                                                </span>
                                            )}
                                        />
                                    </div>
                                    <div className="watchlist-identity">
                                        <div className="watchlist-symbol-line">
                                            <strong className="watchlist-symbol">{entry.displaySymbol}</strong>
                                            {entry.isHolding && (
                                                <span
                                                    className="watchlist-holding-dot"
                                                    title={t.watchlistHoldingDot}
                                                    aria-label={t.watchlistHoldingDot}
                                                />
                                            )}
                                        </div>
                                        <span className="watchlist-name">{entry.name}</span>
                                    </div>
                                </div>

                                <div className="watchlist-row-right">
                                    <span
                                        className={`watchlist-price${flash ? ` flash-${flash}` : ''}`}
                                        data-testid={`watchlist-price-${entry.symbol}`}
                                    >
                                        {quote ? formatPrice(quote.price) : '—'}
                                    </span>
                                    {deltaText && (
                                        <span
                                            className={`watchlist-delta ${dirClass}`}
                                            data-testid={`watchlist-delta-${entry.symbol}`}
                                        >
                                            {deltaText}
                                        </span>
                                    )}
                                    {ext && (
                                        <span
                                            className={`watchlist-ext-line ${extDirClass}`}
                                            data-testid={`watchlist-ext-${entry.symbol}`}
                                        >
                                            {ext.session === 'pre'
                                                ? <Sun size={11} className="ext-session-icon pre" />
                                                : ext.session === 'overnight'
                                                    ? <Moon size={11} className="ext-session-icon overnight" fill="currentColor" />
                                                    : <Moon size={11} className="ext-session-icon post" />}
                                            <span className="watchlist-ext-price">{formatPrice(ext.price)}</span>
                                            {Number.isFinite(ext.change) && Number.isFinite(ext.changePercent) && (
                                                <span>
                                                    {ext.change > 0 ? '+' : ext.change < 0 ? '−' : ''}
                                                    {formatDiffValue(ext.change, ext.price)} ({ext.changePercent >= 0 ? '+' : ''}
                                                    {ext.changePercent.toFixed(2)}%)
                                                </span>
                                            )}
                                        </span>
                                    )}
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}

            {isSearchOpen && typeof document !== 'undefined' && createPortal(
                <div
                    className="modal-overlay terminal-search-overlay"
                    data-testid="watchlist-search-modal"
                    onClick={() => setIsSearchOpen(false)}
                >
                    <div
                        className="modal-content terminal-search-sheet"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header">
                            <h3>{t.watchlistManageTitle}</h3>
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
                                data-testid="watchlist-search-input"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder={t.terminalSearchPlaceholder}
                            />
                            <button
                                type="submit"
                                className="terminal-direct-open-btn"
                                data-testid="watchlist-direct-open-btn"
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
                                                    data-testid={`watchlist-search-result-${item.symbol}`}
                                                    onClick={() => {
                                                        setSearchQuery('');
                                                        setIsSearchOpen(false);
                                                        onSelectSymbol(item.symbol);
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
                                                            data-testid={starred ? `quick-watchlist-remove-${item.symbol}` : `watchlist-add-${item.symbol}`}
                                                            aria-label={starred ? t.terminalRemoveWatchlist : t.terminalAddWatchlist}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (starred) removeFromWatchlist(item.symbol);
                                                                else addToWatchlist(item);
                                                            }}
                                                        >
                                                            {starred ? <Star size={15} fill="currentColor" /> : <Plus size={15} />}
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
                                    <div className="terminal-search-list">
                                        {QUICK_INDEX_CATALOG.map((item) => {
                                            const starred = watchlist.some((w) => symbolsMatch(w.symbol, item.symbol));
                                            return (
                                                <div
                                                    key={item.symbol}
                                                    className="terminal-search-row"
                                                    onClick={() => {
                                                        setIsSearchOpen(false);
                                                        onSelectSymbol(item.symbol);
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
                                                            data-testid={starred ? `quick-watchlist-remove-${item.symbol}` : `watchlist-add-${item.symbol}`}
                                                            aria-label={starred ? t.terminalRemoveWatchlist : t.terminalAddWatchlist}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (starred) removeFromWatchlist(item.symbol);
                                                                else addToWatchlist(item);
                                                            }}
                                                        >
                                                            {starred ? <Star size={15} fill="currentColor" /> : <Plus size={15} />}
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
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
                                                        setIsSearchOpen(false);
                                                        onSelectSymbol(item.symbol);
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
                                                            removeFromWatchlist(item.symbol);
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
