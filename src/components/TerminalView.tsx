import { useEffect, useMemo, useRef, useState, type FC, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, Moon, RefreshCw, Search, SlidersHorizontal, Star, Sun, X } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import { TerminalChart } from './TerminalChart';
import { TerminalFibonacciCard } from './TerminalFibonacciCard';
import { TerminalMonteCarloCard } from './TerminalMonteCarloCard';
import { TerminalNewsPanel } from './TerminalNewsPanel';
import { TerminalNewsReaderModal } from './TerminalNewsReaderModal';
import { TerminalOverviewPanel } from './TerminalOverviewPanel';
import { TerminalSettingsDrawer } from './TerminalSettingsDrawer';
import {
    fetchMoreStockNews,
    fetchStockNews,
    fetchStockOverview,
    prefetchNewsArticle,
    type StockNewsItem,
    type StockOverviewData,
} from '../services/terminalInsights';
import {
    subscribeLiveQuotes,
    type LiveStreamSource,
    type LiveStreamState,
    type LiveTick,
} from '../services/liveStream';
import {
    QUICK_INDEX_CATALOG,
    fetchLatestTerminalQuoteDetails,
    fetchTerminalCandles,
    inferTerminalMarket,
    isIntradayTimeframe,
    loadMarketColorScheme,
    loadTerminalPreferences,
    loadWatchlist,
    normalizeTerminalSymbol,
    patchBarsWithLivePrice,
    saveMarketColorScheme,
    saveTerminalPreferences,
    saveWatchlist,
    searchTerminalSymbols,
    symbolsMatch,
    toChartQuerySymbol,
    updateCachedTerminalPrice,
    type ExtendedHoursQuote,
    type PriceScaleType,
    type TerminalCandle,
    type TerminalDividendEvent,
    type TerminalPreferences,
    type TerminalTimeframe,
    type WatchlistItem,
} from '../services/terminalData';
import { translations, type Language } from '../translations';
import {
    AUTO_REFRESH_INTERVAL_MS,
    getIntradayBucketSeconds,
    getMarketSessionState,
    type MarketSessionState,
} from '../utils/marketHours';
import {
    loadIndicatorSettings,
    sanitizeIndicatorSettings,
    saveIndicatorSettings,
    type SubIndicatorType,
    type TerminalIndicatorSettings,
    type TerminalOverlayFlags,
} from '../utils/terminalIndicators';
import {
    clearFibonacciConfig,
    computeFibonacciGrid,
    findFibonacciAnchor,
    loadFibonacciConfig,
    saveFibonacciConfig,
    type SymbolFibonacciConfig,
} from '../utils/terminalFibonacci';
import {
    runMonteCarloSimulation,
    type MonteCarloParams,
} from '../utils/terminalMonteCarlo';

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
    appTheme?: 'dark' | 'light';
    onInitialSymbolConsumed?: () => void;
    onClose?: () => void;
    onTogglePrivacy?: () => void;
    onLivePriceUpdate?: (symbol: string, price: number, extendedHours?: ExtendedHoursQuote | null) => void;
}

const TIMEFRAMES: TerminalTimeframe[] = ['5m', '15m', '30m', '60m', '1d', '1wk', '1mo'];
const SUB_INDICATORS: SubIndicatorType[] = ['vol', 'kdj', 'macd', 'rsi', 'bias', 'wr'];

function formatQuotePrice(price: number): string {
    if (!Number.isFinite(price)) return '—';
    const abs = Math.abs(price);
    const digits = abs >= 1000 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
    return price.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

function formatQuoteDiff(diff: number, referencePrice?: number): string {
    const scale = typeof referencePrice === 'number' && Number.isFinite(referencePrice) && referencePrice > 0
        ? Math.abs(referencePrice)
        : Math.abs(diff);
    const digits = scale >= 1000 ? 1 : scale >= 10 ? 2 : scale >= 1 ? 3 : 4;
    return Math.abs(diff).toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

export const TerminalView: FC<TerminalViewProps> = ({
    holdings,
    initialSymbol = null,
    language,
    hideValues,
    appTheme = 'dark',
    onInitialSymbolConsumed,
    onClose,
    onTogglePrivacy,
    onLivePriceUpdate,
}) => {
    const t = translations[language];

    const [watchlist, setWatchlist] = useState<WatchlistItem[]>(loadWatchlist);
    const [prefs, setPrefs] = useState<TerminalPreferences>(loadTerminalPreferences);
    const [colorScheme, setColorScheme] = useState<MarketColorScheme>(loadMarketColorScheme);
    const [indicators, setIndicators] = useState<TerminalIndicatorSettings>(loadIndicatorSettings);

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
    const [events, setEvents] = useState<TerminalDividendEvent[]>([]);
    const [resolvedSymbol, setResolvedSymbol] = useState<string>(activeSymbol);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [refreshNonce, setRefreshNonce] = useState<number>(0);
    const forceRefreshRef = useRef<boolean>(false);
    const [marketSession, setMarketSession] = useState<MarketSessionState>(() =>
        getMarketSessionState(inferTerminalMarket(activeSymbol), activeSymbol),
    );
    const [extendedHours, setExtendedHours] = useState<ExtendedHoursQuote | null>(null);
    const [regularPriceOverride, setRegularPriceOverride] = useState<number | null>(null);
    const [streamState, setStreamState] = useState<LiveStreamState>('fallback');
    const [streamSource, setStreamSource] = useState<LiveStreamSource>('polling');
    const [liveTickPrice, setLiveTickPrice] = useState<number | null>(null);
    const [liveTickDelta, setLiveTickDelta] = useState<{ diff: number; pct: number } | null>(null);
    const [priceFlashDir, setPriceFlashDir] = useState<'up' | 'down' | null>(null);
    const [extFlashDir, setExtFlashDir] = useState<'up' | 'down' | null>(null);

    const barsRef = useRef<TerminalCandle[]>(bars);
    barsRef.current = bars;
    const resolvedSymbolRef = useRef<string>(resolvedSymbol);
    resolvedSymbolRef.current = resolvedSymbol || activeSymbol;
    const timeframeRef = useRef<TerminalTimeframe>(prefs.timeframe);
    timeframeRef.current = prefs.timeframe;
    const streamStateRef = useRef<LiveStreamState>(streamState);
    streamStateRef.current = streamState;
    const regularPriceOverrideRef = useRef<number | null>(regularPriceOverride);
    regularPriceOverrideRef.current = regularPriceOverride;
    const onLivePriceUpdateRef = useRef(onLivePriceUpdate);
    onLivePriceUpdateRef.current = onLivePriceUpdate;
    const lastUpdatedAtRef = useRef<number>(Date.now());
    const silentTickInFlightRef = useRef<boolean>(false);
    const lastRegularPriceRef = useRef<number | null>(null);
    const lastExtPriceRef = useRef<number | null>(null);
    const priceFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const extFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastParentSyncAtRef = useRef<number>(0);
    const pendingTickRef = useRef<LiveTick | null>(null);
    const tickThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastTickFlushAtRef = useRef<number>(0);
    const liveTickReceivedForLoadRef = useRef<boolean>(false);

    const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
    const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [searchResults, setSearchResults] = useState<WatchlistItem[]>([]);
    const [isSearching, setIsSearching] = useState<boolean>(false);

    type TerminalSubView = 'chart' | 'overview' | 'news';
    const [activeSubView, setActiveSubView] = useState<TerminalSubView>('chart');
    const [overviewData, setOverviewData] = useState<StockOverviewData | null>(null);
    const [overviewLoading, setOverviewLoading] = useState<boolean>(false);
    const [overviewError, setOverviewError] = useState<string | null>(null);
    const [newsItems, setNewsItems] = useState<StockNewsItem[]>([]);
    const [newsLoading, setNewsLoading] = useState<boolean>(false);
    const [newsRefreshing, setNewsRefreshing] = useState<boolean>(false);
    const [newsLoadingMore, setNewsLoadingMore] = useState<boolean>(false);
    const [newsExtraLoaded, setNewsExtraLoaded] = useState<boolean>(false);
    const [newsError, setNewsError] = useState<string | null>(null);
    const [selectedNewsItem, setSelectedNewsItem] = useState<StockNewsItem | null>(null);
    const [insightsNonce, setInsightsNonce] = useState<number>(0);
    const forceInsightsRefreshRef = useRef<boolean>(false);
    const currentSymbolKeyRef = useRef<string>(activeSymbol);
    const [isFibExpanded, setIsFibExpanded] = useState<boolean>(false);
    const [showFibOnChart, setShowFibOnChart] = useState<boolean>(false);
    const [fibConfig, setFibConfig] = useState<SymbolFibonacciConfig>(() =>
        loadFibonacciConfig(activeSymbol),
    );
    const [dailyFibBars, setDailyFibBars] = useState<{ symbol: string; bars: TerminalCandle[] } | null>(null);
    const [dailyFibLoading, setDailyFibLoading] = useState<boolean>(false);
    const [isMcExpanded, setIsMcExpanded] = useState<boolean>(false);
    const [showMcOnChart, setShowMcOnChart] = useState<boolean>(false);
    const [mcParams, setMcParams] = useState<MonteCarloParams>({
        horizonDays: 30,
        volWindow: 20,
        pathCount: 1000,
    });

    const updatePrefs = (patch: Partial<TerminalPreferences>) => {
        setPrefs((prev) => {
            const next = { ...prev, ...patch };
            saveTerminalPreferences(next);
            return next;
        });
    };

    const updateIndicators = (next: TerminalIndicatorSettings) => {
        const sanitized = sanitizeIndicatorSettings(next);
        setIndicators(sanitized);
        saveIndicatorSettings(sanitized);
    };

    const toggleOverlay = (key: keyof TerminalOverlayFlags) => {
        updateIndicators({
            ...indicators,
            overlays: {
                ...indicators.overlays,
                [key]: !indicators.overlays[key],
            },
        });
    };

    const selectSubPane = (sub: SubIndicatorType) => {
        if (indicators.activeSubPane === sub) return;
        updateIndicators({
            ...indicators,
            activeSubPane: sub,
        });
    };

    const selectSymbol = (rawSymbol: string) => {
        const nextSym = toChartQuerySymbol(rawSymbol);
        if (!nextSym) return;
        setActiveSymbol(nextSym);
        setShowFibOnChart(false);
        setShowMcOnChart(false);
        setDailyFibBars(null);
        setFibConfig(loadFibonacciConfig(nextSym));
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

    // Load OHLCV history & best-effort dividend events when activeSymbol, timeframe, or refresh changes
    useEffect(() => {
        let cancelled = false;
        const forceRefresh = forceRefreshRef.current;
        forceRefreshRef.current = false;

        setLoading(true);
        setError(null);
        setExtendedHours(null);
        setRegularPriceOverride(null);
        setLiveTickPrice(null);
        setLiveTickDelta(null);
        setPriceFlashDir(null);
        setExtFlashDir(null);
        lastRegularPriceRef.current = null;
        lastExtPriceRef.current = null;
        liveTickReceivedForLoadRef.current = false;

        fetchTerminalCandles(activeSymbol, prefs.timeframe, { forceRefresh })
            .then((res) => {
                if (cancelled) return;
                setBars(res.bars);
                setEvents(res.events ?? []);
                setResolvedSymbol(res.resolvedSymbol);
                setMarketSession(getMarketSessionState(inferTerminalMarket(res.resolvedSymbol), res.resolvedSymbol));
                lastUpdatedAtRef.current = Date.now();
                if (res.bars.length > 0) {
                    const lastClose = res.bars[res.bars.length - 1].close;
                    lastRegularPriceRef.current = lastClose;
                    onLivePriceUpdateRef.current?.(res.resolvedSymbol, lastClose);
                }
                setLoading(false);
                if (inferTerminalMarket(res.resolvedSymbol) === 'US') {
                    void fetchLatestTerminalQuoteDetails(res.resolvedSymbol)
                        .then((quote) => {
                            if (cancelled || liveTickReceivedForLoadRef.current || !quote || quote.price <= 0) return;
                            setRegularPriceOverride(quote.price);
                            lastRegularPriceRef.current = quote.price;
                            setExtendedHours(quote.extendedHours ?? null);
                            lastExtPriceRef.current = quote.extendedHours?.price ?? null;
                            onLivePriceUpdateRef.current?.(
                                res.resolvedSymbol,
                                quote.price,
                                quote.extendedHours ?? null,
                            );
                        })
                        .catch(() => {
                            // Non-blocking best-effort extended hours quote
                        });
                }
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                setBars([]);
                setEvents([]);
                setResolvedSymbol(activeSymbol);
                setMarketSession(getMarketSessionState(inferTerminalMarket(activeSymbol), activeSymbol));
                setError(err instanceof Error && err.message ? err.message : t.terminalLoadError);
                setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [activeSymbol, prefs.timeframe, refreshNonce, t.terminalLoadError]);

    const hasBars = bars.length > 0;

    // Live WebSocket / TWSE MIS streaming subscription with automatic 30s fallback
    useEffect(() => {
        const clearStreamTimers = () => {
            pendingTickRef.current = null;
            if (tickThrottleTimerRef.current !== null) {
                clearTimeout(tickThrottleTimerRef.current);
                tickThrottleTimerRef.current = null;
            }
            if (priceFlashTimerRef.current !== null) {
                clearTimeout(priceFlashTimerRef.current);
                priceFlashTimerRef.current = null;
            }
            if (extFlashTimerRef.current !== null) {
                clearTimeout(extFlashTimerRef.current);
                extFlashTimerRef.current = null;
            }
        };

        if (!prefs.autoRefresh) {
            setStreamState('paused');
            setStreamSource('polling');
            return clearStreamTimers;
        }

        if (loading || error || !hasBars) {
            return clearStreamTimers;
        }

        const sym = resolvedSymbol || activeSymbol;
        const session = getMarketSessionState(inferTerminalMarket(sym), sym);
        setMarketSession(session);
        if (session === 'closed') {
            setStreamState('closed');
            setStreamSource('polling');
            return clearStreamTimers;
        }

        let cancelled = false;

        const triggerRegularFlash = (nextPrice: number) => {
            const prev = lastRegularPriceRef.current;
            lastRegularPriceRef.current = nextPrice;
            if (prev === null || nextPrice === prev) return;
            setPriceFlashDir(nextPrice > prev ? 'up' : 'down');
            if (priceFlashTimerRef.current !== null) clearTimeout(priceFlashTimerRef.current);
            priceFlashTimerRef.current = setTimeout(() => {
                setPriceFlashDir(null);
                priceFlashTimerRef.current = null;
            }, 550);
        };

        const triggerExtFlash = (nextPrice: number) => {
            const prev = lastExtPriceRef.current;
            lastExtPriceRef.current = nextPrice;
            if (prev === null || nextPrice === prev) return;
            setExtFlashDir(nextPrice > prev ? 'up' : 'down');
            if (extFlashTimerRef.current !== null) clearTimeout(extFlashTimerRef.current);
            extFlashTimerRef.current = setTimeout(() => {
                setExtFlashDir(null);
                extFlashTimerRef.current = null;
            }, 550);
        };

        const flushTick = (tick: LiveTick) => {
            if (cancelled) return;
            const now = Date.now();
            lastTickFlushAtRef.current = now;
            lastUpdatedAtRef.current = now;
            liveTickReceivedForLoadRef.current = true;

            const currentBars = barsRef.current;
            const latestClose = currentBars.length > 0 ? currentBars[currentBars.length - 1].close : tick.price;
            const activeTf = timeframeRef.current;
            const shouldSyncParent = now - lastParentSyncAtRef.current >= 3_000;

            if (tick.session === 'pre' || tick.session === 'post' || tick.session === 'overnight') {
                const baseRegular = regularPriceOverrideRef.current ?? latestClose;
                const change = typeof tick.change === 'number' && Number.isFinite(tick.change)
                    ? tick.change
                    : tick.price - baseRegular;
                const changePercent = typeof tick.changePercent === 'number' && Number.isFinite(tick.changePercent)
                    ? tick.changePercent
                    : baseRegular > 0
                        ? (change / baseRegular) * 100
                        : 0;
                const nextExt: ExtendedHoursQuote = {
                    session: tick.session,
                    price: tick.price,
                    change,
                    changePercent,
                    timestamp: Math.floor(tick.timestampMs / 1000),
                };

                setExtendedHours(nextExt);
                triggerExtFlash(tick.price);

                if (isIntradayTimeframe(activeTf)) {
                    setLiveTickPrice(tick.price);
                    updateCachedTerminalPrice(sym, activeTf, tick.price);
                }

                if (shouldSyncParent) {
                    lastParentSyncAtRef.current = now;
                    onLivePriceUpdateRef.current?.(sym, baseRegular, nextExt);
                }
                return;
            }

            setRegularPriceOverride(tick.price);
            setLiveTickPrice(tick.price);
            setExtendedHours(null);
            lastExtPriceRef.current = null;
            if (
                typeof tick.change === 'number'
                && Number.isFinite(tick.change)
                && typeof tick.changePercent === 'number'
                && Number.isFinite(tick.changePercent)
            ) {
                setLiveTickDelta({ diff: tick.change, pct: tick.changePercent });
            }
            triggerRegularFlash(tick.price);
            updateCachedTerminalPrice(sym, activeTf, tick.price);

            if (shouldSyncParent) {
                lastParentSyncAtRef.current = now;
                onLivePriceUpdateRef.current?.(sym, tick.price, null);
            }
        };

        const handle = subscribeLiveQuotes(sym, {
            onStateChange: (nextState, nextSource) => {
                if (cancelled) return;
                setStreamState(nextState);
                setStreamSource(nextSource);
            },
            onTick: (tick) => {
                if (cancelled) return;
                const now = Date.now();
                const elapsed = now - lastTickFlushAtRef.current;
                if (elapsed >= 250 && tickThrottleTimerRef.current === null) {
                    flushTick(tick);
                    return;
                }
                pendingTickRef.current = tick;
                if (tickThrottleTimerRef.current === null) {
                    tickThrottleTimerRef.current = setTimeout(() => {
                        tickThrottleTimerRef.current = null;
                        const latest = pendingTickRef.current;
                        pendingTickRef.current = null;
                        if (latest) {
                            flushTick(latest);
                        }
                    }, Math.max(0, 250 - elapsed));
                }
            },
        });

        return () => {
            cancelled = true;
            handle.close();
            clearStreamTimers();
        };
    }, [prefs.autoRefresh, resolvedSymbol, activeSymbol, loading, error, hasBars]);

    // 30-second silent background quote refresh (intraday rollover + fallback polling)
    useEffect(() => {
        const symNow = resolvedSymbol || activeSymbol;
        setMarketSession(getMarketSessionState(inferTerminalMarket(symNow), symNow));

        if (!prefs.autoRefresh || loading || error || barsRef.current.length === 0) {
            return;
        }

        let cancelled = false;

        const runSilentTick = async () => {
            if (cancelled || silentTickInFlightRef.current) return;
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

            const currentBars = barsRef.current;
            const sym = resolvedSymbolRef.current;
            if (!sym || currentBars.length === 0) return;

            const session = getMarketSessionState(inferTerminalMarket(sym), sym);
            setMarketSession(session);
            if (session === 'closed') return;

            silentTickInFlightRef.current = true;
            try {
                const lastBar = currentBars[currentBars.length - 1];
                let nextBars = currentBars;
                if (isIntradayTimeframe(prefs.timeframe)) {
                    const bucketSec = getIntradayBucketSeconds(prefs.timeframe);
                    if (bucketSec && Math.floor(Date.now() / 1000) >= lastBar.timestamp + bucketSec) {
                        try {
                            const refreshed = await fetchTerminalCandles(sym, prefs.timeframe, { forceRefresh: true });
                            if (cancelled) return;
                            if (refreshed.bars.length > 0) {
                                nextBars = refreshed.bars;
                                setBars(refreshed.bars);
                                setEvents(refreshed.events ?? []);
                                setResolvedSymbol(refreshed.resolvedSymbol);
                                setLiveTickPrice(null);
                            }
                        } catch {
                            // Ignore transient boundary refresh failure
                        }
                    }
                }

                if (streamStateRef.current === 'live') {
                    lastUpdatedAtRef.current = Date.now();
                    return;
                }

                const quoteDetails = await fetchLatestTerminalQuoteDetails(sym);
                if (cancelled) return;
                if (quoteDetails && quoteDetails.price > 0) {
                    setLiveTickPrice(null);
                    setLiveTickDelta(null);
                    setRegularPriceOverride(quoteDetails.price);
                    lastRegularPriceRef.current = quoteDetails.price;
                    setExtendedHours(quoteDetails.extendedHours ?? null);
                    lastExtPriceRef.current = quoteDetails.extendedHours?.price ?? null;
                    const barPatchPrice = isIntradayTimeframe(prefs.timeframe)
                        ? (quoteDetails.extendedHours?.price ?? quoteDetails.price)
                        : quoteDetails.price;
                    setBars((prev) => patchBarsWithLivePrice(prev.length > 0 ? prev : nextBars, barPatchPrice));
                    updateCachedTerminalPrice(sym, prefs.timeframe, barPatchPrice);
                    lastUpdatedAtRef.current = Date.now();
                    onLivePriceUpdateRef.current?.(sym, quoteDetails.price, quoteDetails.extendedHours ?? null);
                }
            } catch {
                // Keep existing chart & quote untouched on transient network error
            } finally {
                silentTickInFlightRef.current = false;
            }
        };

        const intervalId = window.setInterval(() => {
            void runSilentTick();
        }, AUTO_REFRESH_INTERVAL_MS);

        const handleVisibilityChange = () => {
            if (
                document.visibilityState === 'visible'
                && Date.now() - lastUpdatedAtRef.current >= AUTO_REFRESH_INTERVAL_MS
            ) {
                void runSilentTick();
            }
        };

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibilityChange);
        }

        return () => {
            cancelled = true;
            window.clearInterval(intervalId);
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', handleVisibilityChange);
            }
        };
    }, [prefs.autoRefresh, prefs.timeframe, resolvedSymbol, activeSymbol, loading, error]);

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
    currentSymbolKeyRef.current = currentSymbolKey;

    // Load saved per-symbol Fibonacci config & clear chart overlay lines on symbol switch
    useEffect(() => {
        setFibConfig(loadFibonacciConfig(currentSymbolKey));
        setShowFibOnChart(false);
        setShowMcOnChart(false);
        setDailyFibBars(null);
    }, [currentSymbolKey]);

    // Clear Monte Carlo fan overlay when timeframe changes
    useEffect(() => {
        setShowMcOnChart(false);
    }, [prefs.timeframe]);

    // Lazily fetch 1D bars for Fibonacci / Monte Carlo calculations when viewing non-daily timeframes
    useEffect(() => {
        if (prefs.timeframe === '1d') {
            setDailyFibLoading(false);
            return;
        }
        if (!isFibExpanded && !showFibOnChart && !isMcExpanded && !showMcOnChart) {
            return;
        }
        if (dailyFibBars?.symbol === currentSymbolKey && dailyFibBars.bars.length > 0) {
            return;
        }
        let cancelled = false;
        setDailyFibLoading(true);
        fetchTerminalCandles(currentSymbolKey, '1d')
            .then((res) => {
                if (cancelled) return;
                setDailyFibBars({ symbol: res.resolvedSymbol || currentSymbolKey, bars: res.bars });
                setDailyFibLoading(false);
            })
            .catch(() => {
                if (cancelled) return;
                setDailyFibLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [prefs.timeframe, isFibExpanded, showFibOnChart, isMcExpanded, showMcOnChart, currentSymbolKey, dailyFibBars?.symbol, dailyFibBars?.bars.length]);

    const handleUpdateFibConfig = (next: SymbolFibonacciConfig) => {
        setFibConfig(next);
        saveFibonacciConfig(currentSymbolKey, next);
    };

    const handleClearFibConfig = () => {
        clearFibonacciConfig(currentSymbolKey);
        setFibConfig({ targetPrice: null, customBaseLow: null });
        setShowFibOnChart(false);
    };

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
        if (activeSubView !== 'chart') {
            forceInsightsRefreshRef.current = true;
            setInsightsNonce((n) => n + 1);
        }
        forceRefreshRef.current = true;
        setRefreshNonce((n) => n + 1);
    };

    const handleRefreshInsights = () => {
        forceInsightsRefreshRef.current = true;
        setInsightsNonce((n) => n + 1);
    };

    const handleLoadMoreNewsSources = async () => {
        if (newsLoadingMore || newsExtraLoaded) return;
        const symSnapshot = currentSymbolKey;
        const langSnapshot = language;
        setNewsLoadingMore(true);
        try {
            const merged = await fetchMoreStockNews(symSnapshot, newsItems, {
                language: langSnapshot,
                displayName: displayName !== symSnapshot ? displayName : undefined,
                exchange: overviewData?.exchangeLabel,
            });
            if (currentSymbolKeyRef.current !== symSnapshot) return;
            setNewsItems(merged);
            setNewsExtraLoaded(true);
        } catch {
            // Non-fatal: keep existing items visible cleanly
        } finally {
            setNewsLoadingMore(false);
        }
    };

    // Reset insights state when symbol or language changes so stale data never flashes
    useEffect(() => {
        setOverviewData(null);
        setOverviewError(null);
        setNewsItems([]);
        setNewsLoading(false);
        setNewsRefreshing(false);
        setNewsLoadingMore(false);
        setNewsExtraLoaded(false);
        setNewsError(null);
        setSelectedNewsItem(null);
    }, [activeSymbol, language]);

    // Lazy-fetch overview & news ONLY when Overview or News sub-view is active
    useEffect(() => {
        if (activeSubView === 'chart') return;
        let cancelled = false;
        const forceRefresh = forceInsightsRefreshRef.current;
        forceInsightsRefreshRef.current = false;

        if (activeSubView === 'overview') {
            if (!overviewData || overviewData.symbol !== currentSymbolKey || forceRefresh) {
                setOverviewLoading(true);
                setOverviewError(null);
                fetchStockOverview(currentSymbolKey, {
                    language,
                    currentPrice: displayedRegularPrice,
                    forceRefresh,
                    onPartial: (partialData) => {
                        if (cancelled) return;
                        setOverviewData(partialData);
                        setOverviewLoading(false);
                    },
                })
                    .then((data) => {
                        if (cancelled) return;
                        setOverviewData(data);
                        setOverviewLoading(false);
                    })
                    .catch((err: unknown) => {
                        if (cancelled) return;
                        setOverviewError(err instanceof Error && err.message ? err.message : t.terminalOverviewError);
                        setOverviewLoading(false);
                    });
            }
        }

        if (newsItems.length === 0 || forceRefresh) {
            if (forceRefresh) {
                setNewsExtraLoaded(false);
                setNewsLoadingMore(false);
            }
            if (newsItems.length === 0) {
                setNewsLoading(true);
            } else {
                setNewsRefreshing(true);
            }
            setNewsError(null);
            fetchStockNews(currentSymbolKey, {
                language,
                displayName: displayName !== currentSymbolKey ? displayName : undefined,
                exchange: overviewData?.exchangeLabel,
                forceRefresh,
                onPartial: (partial) => {
                    if (cancelled || partial.length === 0) return;
                    setNewsItems(partial);
                    setNewsLoading(false);
                    setNewsRefreshing(true);
                },
            })
                .then((items) => {
                    if (cancelled) return;
                    setNewsItems(items);
                    setNewsLoading(false);
                    setNewsRefreshing(false);
                })
                .catch((err: unknown) => {
                    if (cancelled) return;
                    setNewsError(err instanceof Error && err.message ? err.message : t.terminalNewsError);
                    setNewsLoading(false);
                    setNewsRefreshing(false);
                });
        }

        return () => {
            cancelled = true;
        };
    }, [activeSubView, currentSymbolKey, language, insightsNonce]);

    const inferredMarket = inferTerminalMarket(currentSymbolKey);
    const exchangeTag = (overviewData?.symbol === currentSymbolKey && overviewData.exchangeLabel)
        ? overviewData.exchangeLabel
        : inferredMarket === 'TW'
            ? (language === 'zh' ? '台灣' : (currentSymbolKey.endsWith('.TWO') ? 'TPEx' : 'TWSE'))
            : inferredMarket === 'Index'
                ? (language === 'zh' ? '指數' : 'Index')
                : inferredMarket;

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
    const displayedRegularPrice = regularPriceOverride ?? (latestBar ? latestBar.close : null);
    const effectiveDailyBars = prefs.timeframe === '1d'
        ? bars
        : (dailyFibBars?.symbol === currentSymbolKey || (dailyFibBars && symbolsMatch(dailyFibBars.symbol, currentSymbolKey)))
            ? dailyFibBars.bars
            : bars;
    const fibAnchor = useMemo(() => findFibonacciAnchor(effectiveDailyBars), [effectiveDailyBars]);
    const fibBaseLow = fibConfig.customBaseLow ?? fibAnchor?.baseLow ?? null;
    const fibGrid = useMemo(
        () => computeFibonacciGrid(fibBaseLow, fibConfig.targetPrice, displayedRegularPrice),
        [fibBaseLow, fibConfig.targetPrice, displayedRegularPrice],
    );
    const activeFibChartLines = showFibOnChart && fibGrid.valid ? fibGrid.levels : [];
    const mcResult = useMemo(() => {
        if (!isMcExpanded && !showMcOnChart) return null;
        return runMonteCarloSimulation(effectiveDailyBars, currentSymbolKey, mcParams, displayedRegularPrice);
    }, [isMcExpanded, showMcOnChart, effectiveDailyBars, currentSymbolKey, mcParams, displayedRegularPrice]);
    const activeMcOverlay = showMcOnChart && mcResult?.valid
        ? { horizonDays: mcResult.horizonDays, fanPath: mcResult.fanPath }
        : null;
    const computedQuoteDiff = displayedRegularPrice !== null && latestBar
        ? prevBar
            ? displayedRegularPrice - prevBar.close
            : displayedRegularPrice - latestBar.open
        : null;
    const quoteDiff = liveTickDelta ? liveTickDelta.diff : computedQuoteDiff;
    const computedChangePct = displayedRegularPrice !== null && latestBar
        ? prevBar && prevBar.close > 0
            ? ((displayedRegularPrice - prevBar.close) / prevBar.close) * 100
            : latestBar.open > 0
                ? ((displayedRegularPrice - latestBar.open) / latestBar.open) * 100
                : null
        : null;
    const latestChangePct = liveTickDelta ? liveTickDelta.pct : computedChangePct;
    const quoteDirClass = latestChangePct === null || latestChangePct === 0
        ? 'neutral'
        : latestChangePct > 0
            ? 'up'
            : 'down';

    const timeframeLabels: Record<TerminalTimeframe, string> = {
        '5m': t.terminalTf5m,
        '15m': t.terminalTf15m,
        '30m': t.terminalTf30m,
        '60m': t.terminalTf60m,
        '1d': t.terminalDaily,
        '1wk': t.terminalWeekly,
        '1mo': t.terminalMonthly,
    };

    const subLabels: Record<SubIndicatorType, string> = {
        vol: t.terminalSubVol,
        kdj: t.terminalSubKdj,
        macd: t.terminalSubMacd,
        rsi: t.terminalSubRsi,
        bias: t.terminalSubBias,
        wr: t.terminalSubWr,
    };

    const isSessionClosed = marketSession === 'closed';
    const liveStatusClass = !prefs.autoRefresh
        ? 'paused'
        : isSessionClosed
            ? 'closed'
            : streamState === 'live'
                ? 'live'
                : streamState === 'connecting'
                    ? 'connecting'
                    : 'active';
    const liveStatusLabel = !prefs.autoRefresh
        ? t.terminalLivePaused
        : isSessionClosed
            ? t.terminalLiveClosed
            : streamState === 'live'
                ? (streamSource === 'twse-mis' ? t.terminalLiveMis : t.terminalLiveStream)
                : streamState === 'connecting'
                    ? t.terminalLiveConnecting
                    : t.terminalLiveAuto;
    const liveStatusTitle = !prefs.autoRefresh
        ? t.terminalLiveToggleOff
        : isSessionClosed
            ? t.terminalLiveClosedHint
            : streamState === 'live'
                ? t.terminalLiveStreamHint
                : streamState === 'connecting'
                    ? t.terminalLiveConnectingHint
                    : t.terminalLiveFallbackHint;

    return (
        <section
            className={`terminal-view terminal-immersive-shell color-scheme-${colorScheme}`}
            data-testid="terminal-view"
        >
            {/* Immersive Yahoo Top Bar */}
            <header className="terminal-top-bar">
                <div className="terminal-top-left">
                    {onClose && (
                        <button
                            type="button"
                            className="terminal-close-circle"
                            data-testid="terminal-close-btn"
                            aria-label={t.terminalBack}
                            onClick={onClose}
                        >
                            <X size={18} />
                        </button>
                    )}
                    <button
                        type="button"
                        className="terminal-title-trigger"
                        onClick={() => setIsSearchOpen(true)}
                    >
                        <span className="terminal-title-name">{displayName}</span>
                        <span className="terminal-title-sub">
                            <span className="terminal-title-code" data-testid="terminal-active-symbol">
                                {currentSymbolKey}
                            </span>
                            {exchangeTag && (
                                <span className="terminal-exchange-sep" data-testid="terminal-exchange-label">
                                    · {exchangeTag}
                                </span>
                            )}
                        </span>
                    </button>
                    <button
                        type="button"
                        className={`terminal-live-pill ${liveStatusClass}`}
                        data-testid="terminal-live-toggle"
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

                <div className="terminal-top-actions">
                    <button
                        type="button"
                        className="terminal-icon-btn"
                        data-testid="terminal-search-btn"
                        aria-label={t.terminalSearchTitle}
                        onClick={() => setIsSearchOpen(true)}
                    >
                        <Search size={16} />
                    </button>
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
                    {onTogglePrivacy && (
                        <button
                            type="button"
                            className="terminal-icon-btn"
                            data-testid="privacy-toggle"
                            aria-label="Privacy toggle"
                            aria-pressed={hideValues}
                            onClick={onTogglePrivacy}
                        >
                            {hideValues ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                    )}
                    <button
                        type="button"
                        className="terminal-icon-btn"
                        data-testid="terminal-settings-btn"
                        aria-label={t.terminalSettingsTitle}
                        title={t.terminalSettingsTitle}
                        onClick={() => setIsSettingsOpen(true)}
                    >
                        <SlidersHorizontal size={16} />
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
            </header>

            {/* Yahoo Quote Summary Row */}
            <div className="terminal-quote-row">
                <div className="terminal-quote-left">
                    <span
                        className={`terminal-quote-price ${quoteDirClass}${priceFlashDir ? ` flash-${priceFlashDir}` : ''}`}
                        data-testid="terminal-quote-price"
                    >
                        {displayedRegularPrice !== null ? formatQuotePrice(displayedRegularPrice) : '—'}
                    </span>
                    {matchedHolding && (
                        <span className="terminal-holding-cost" data-testid="terminal-holding-cost">
                            {t.avgCost}: {hideValues ? '••••' : formatQuotePrice(matchedHolding.cost)}
                        </span>
                    )}
                </div>

                {latestChangePct !== null && quoteDiff !== null && (
                    <span className={`terminal-quote-delta ${quoteDirClass}`}>
                        {quoteDiff > 0 ? '▲' : quoteDiff < 0 ? '▼' : ''}{' '}
                        {formatQuoteDiff(quoteDiff, displayedRegularPrice ?? undefined)} ({Math.abs(latestChangePct).toFixed(2)}%)
                    </span>
                )}
            </div>

            {extendedHours && (
                <div className="terminal-ext-row" data-testid="terminal-extended-quote">
                    <span className={`terminal-ext-badge ${extendedHours.session}`}>
                        {extendedHours.session === 'pre'
                            ? <Sun size={12} />
                            : extendedHours.session === 'overnight'
                                ? <Moon size={12} fill="currentColor" />
                                : <Moon size={12} />}
                        <span>
                            {extendedHours.session === 'pre'
                                ? t.terminalPreMarket
                                : extendedHours.session === 'overnight'
                                    ? t.terminalOvernight
                                    : t.terminalAfterHours}
                        </span>
                    </span>
                    <span className={`terminal-ext-price${extFlashDir ? ` flash-${extFlashDir}` : ''}`}>
                        {formatQuotePrice(extendedHours.price)}
                    </span>
                    <span
                        className={`terminal-ext-delta ${
                            extendedHours.change > 0 ? 'up' : extendedHours.change < 0 ? 'down' : 'neutral'
                        }`}
                    >
                        {extendedHours.change > 0 ? '+' : extendedHours.change < 0 ? '-' : ''}
                        {formatQuoteDiff(extendedHours.change, extendedHours.price)} ({extendedHours.changePercent >= 0 ? '+' : ''}
                        {extendedHours.changePercent.toFixed(2)}%)
                    </span>
                </div>
            )}

            {/* Compact Holdings / Watchlist Strip */}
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
            </div>

            {/* Segmented Sub-View Switcher (Chart / Overview / News) */}
            <div className="terminal-subview-bar" role="group" aria-label="Terminal section selector">
                <button
                    type="button"
                    data-testid="terminal-view-tab-chart"
                    aria-pressed={activeSubView === 'chart'}
                    className={`terminal-subview-btn${activeSubView === 'chart' ? ' active' : ''}`}
                    onClick={() => setActiveSubView('chart')}
                >
                    {t.terminalSubViewChart}
                </button>
                <button
                    type="button"
                    data-testid="terminal-view-tab-overview"
                    aria-pressed={activeSubView === 'overview'}
                    className={`terminal-subview-btn${activeSubView === 'overview' ? ' active' : ''}`}
                    onClick={() => setActiveSubView('overview')}
                >
                    {t.terminalSubViewOverview}
                </button>
                <button
                    type="button"
                    data-testid="terminal-view-tab-news"
                    aria-pressed={activeSubView === 'news'}
                    className={`terminal-subview-btn${activeSubView === 'news' ? ' active' : ''}`}
                    onClick={() => setActiveSubView('news')}
                >
                    {t.terminalSubViewNews}
                </button>
            </div>

            {activeSubView === 'chart' && (
                <>
                    {/* Segmented Timeframe Bar (5m / 15m / 30m / 60m / 1D / 1W / 1M) */}
                    <div className="terminal-tf-bar" role="group" aria-label="Timeframe selector">
                        {TIMEFRAMES.map((tf) => (
                            <button
                                key={tf}
                                type="button"
                                data-testid={`terminal-tf-${tf}`}
                                aria-pressed={prefs.timeframe === tf}
                                className={`terminal-tf-btn${prefs.timeframe === tf ? ' active' : ''}`}
                                onClick={() => {
                                    setShowMcOnChart(false);
                                    updatePrefs({ timeframe: tf });
                                }}
                            >
                                {timeframeLabels[tf]}
                            </button>
                        ))}
                    </div>

                    <div className="terminal-chart-scroll">
                        {/* Main Dual-Pane Chart Stage */}
                        <div className="terminal-chart-stage">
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
                                    events={events}
                                    timeframe={prefs.timeframe}
                                    scaleMode={prefs.scaleMode}
                                    colorScheme={colorScheme}
                                    avgCost={matchedHolding?.cost ?? null}
                                    showCostLine={prefs.showCostLine}
                                    hideValues={hideValues}
                                    language={language}
                                    indicators={indicators}
                                    isHolding={matchedHolding !== null}
                                    liveTickPrice={liveTickPrice}
                                    fibonacciLines={activeFibChartLines}
                                    monteCarloOverlay={activeMcOverlay}
                                    appTheme={appTheme}
                                    onToggleOverlay={toggleOverlay}
                                    onToggleCostLine={() => updatePrefs({ showCostLine: !prefs.showCostLine })}
                                />
                            )}
                        </div>

                        {/* Bottom Synchronized Sub-Chart Switcher */}
                        <nav className="terminal-sub-bar" data-testid="terminal-sub-bar" aria-label="Sub-chart indicator selector">
                            {SUB_INDICATORS.map((sub) => (
                                <button
                                    key={sub}
                                    type="button"
                                    data-testid={`terminal-sub-${sub}`}
                                    aria-pressed={indicators.activeSubPane === sub}
                                    className={`terminal-sub-tab${indicators.activeSubPane === sub ? ' active' : ''}`}
                                    onClick={() => selectSubPane(sub)}
                                >
                                    {subLabels[sub]}
                                </button>
                            ))}
                        </nav>

                        {/* Collapsible Decision Cards */}
                        <div className="terminal-decision-stack">
                            <TerminalFibonacciCard
                                symbol={currentSymbolKey}
                                anchor={fibAnchor}
                                loadingAnchor={dailyFibLoading}
                                currentPrice={displayedRegularPrice}
                                analystTargetMean={overviewData?.symbol === currentSymbolKey ? overviewData.analystRating?.targetMean ?? null : null}
                                colorScheme={colorScheme}
                                language={language}
                                expanded={isFibExpanded}
                                onToggleExpanded={() => setIsFibExpanded((prev) => !prev)}
                                config={fibConfig}
                                onChangeConfig={handleUpdateFibConfig}
                                onClearConfig={handleClearFibConfig}
                                showOnChart={showFibOnChart}
                                onToggleShowOnChart={() => setShowFibOnChart((prev) => !prev)}
                                grid={fibGrid}
                            />
                            <TerminalMonteCarloCard
                                result={mcResult}
                                loadingData={dailyFibLoading && prefs.timeframe !== '1d'}
                                params={mcParams}
                                onChangeParams={(patch) => setMcParams((prev) => ({ ...prev, ...patch }))}
                                colorScheme={colorScheme}
                                language={language}
                                expanded={isMcExpanded}
                                onToggleExpanded={() => setIsMcExpanded((prev) => !prev)}
                                showOnChart={showMcOnChart}
                                onToggleShowOnChart={() => setShowMcOnChart((prev) => !prev)}
                            />
                        </div>
                    </div>
                </>
            )}

            {activeSubView === 'overview' && (
                <TerminalOverviewPanel
                    symbol={currentSymbolKey}
                    overview={overviewData}
                    loading={overviewLoading}
                    error={overviewError}
                    latestNews={newsItems[0] ?? null}
                    newsItems={newsItems}
                    newsLoading={newsLoading}
                    livePrice={displayedRegularPrice}
                    colorScheme={colorScheme}
                    language={language}
                    onOpenNewsTab={() => setActiveSubView('news')}
                    onSelectNews={(item) => setSelectedNewsItem(item)}
                    onSelectSymbol={(sym) => selectSymbol(sym)}
                    onRetry={handleRefreshInsights}
                />
            )}

            {activeSubView === 'news' && (
                <TerminalNewsPanel
                    symbol={currentSymbolKey}
                    items={newsItems}
                    loading={newsLoading}
                    refreshing={newsRefreshing}
                    loadingMore={newsLoadingMore}
                    hasMoreSources={!newsExtraLoaded}
                    error={newsError}
                    language={language}
                    onRefresh={handleRefreshInsights}
                    onSelectNews={(item) => setSelectedNewsItem(item)}
                    onLoadMoreSources={handleLoadMoreNewsSources}
                    onPrefetchNews={(item) => prefetchNewsArticle(item, language)}
                />
            )}

            <TerminalNewsReaderModal
                item={selectedNewsItem}
                activeSymbol={currentSymbolKey}
                language={language}
                onClose={() => setSelectedNewsItem(null)}
                onSelectSymbol={(sym) => {
                    setSelectedNewsItem(null);
                    selectSymbol(sym);
                }}
            />

            {/* Indicator & Display Parameter Drawer */}
            <TerminalSettingsDrawer
                isOpen={isSettingsOpen}
                onClose={() => setIsSettingsOpen(false)}
                scaleMode={prefs.scaleMode}
                onChangeScaleMode={(scaleMode: PriceScaleType) => updatePrefs({ scaleMode })}
                colorScheme={colorScheme}
                onToggleColorScheme={handleToggleColorScheme}
                indicators={indicators}
                onUpdateIndicators={updateIndicators}
                language={language}
            />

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
