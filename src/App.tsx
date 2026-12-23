import { useState, useEffect, useMemo, useRef, useCallback, Suspense } from "react";
import {
  TrendingUp,
  Wallet,
  RefreshCw,
  Plus,
  ChevronRight,
  MoreHorizontal,
  LogOut,
  CloudUpload,
  CloudDownload,
  Trash2,
  GanttChartSquare,
  Eye,
  EyeOff,
  HelpCircle,
  Pencil,
  BarChart2,
  CandlestickChart,
  Sun,
  Moon
} from "lucide-react";
import "./App.css";

const GUIDE_BANNER_KEY = 'guide_banner_dismissed';

import { useLiveQuery } from "dexie-react-hooks";
import { db, type Asset, type SellRecord, type ExchangeConfig } from "./db/database";
import { useGoogleLogin } from "@react-oauth/google";
import { syncService } from "./services/sync";
import { priceService, type ExtendedHoursQuote, type PriceResult } from "./services/price";
import { exchangeService } from "./services/exchange";
import AddAssetModal from "./components/AddAssetModal";
import EditAssetModal from "./components/EditAssetModal";
import SellAssetModal from "./components/SellAssetModal";
import { translations, Language } from "./translations";
import { historyService } from "./services/history";
import { subscribeMultiLiveQuotes, type LiveStreamSource, type LiveStreamState, type LiveTick } from "./services/liveStream";
import { AUTO_REFRESH_INTERVAL_MS, isMarketActiveForPolling } from "./utils/marketHours";
import { loadTerminalPreferences, saveTerminalPreferences, symbolsMatch, toChartQuerySymbol } from "./services/terminalData";
import { AssetLogo } from "./components/AssetLogo";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { WatchlistView } from "./components/WatchlistView";
import { lazyWithRetry } from "./utils/lazyWithRetry";

const PerformanceView = lazyWithRetry(
  () => import("./components/PerformanceView").then((m) => ({ default: m.PerformanceView })),
  "PerformanceView",
);
const TrendChart = lazyWithRetry(
  () => import("./components/TrendChart").then((m) => ({ default: m.TrendChart })),
  "TrendChart",
);
const AnnualHeatmap = lazyWithRetry(
  () => import("./components/AnnualHeatmap").then((m) => ({ default: m.AnnualHeatmap })),
  "AnnualHeatmap",
);
const TerminalView = lazyWithRetry(
  () => import("./components/TerminalView").then((m) => ({ default: m.TerminalView })),
  "TerminalView",
);

const MARKET_ORDER = ['TW', 'US', 'Crypto'];
const TREND_RANGE_LABEL_KEYS = {
  '1W': 'range1W',
  '1M': 'range1M',
  '3M': 'range3M',
  '1Y': 'range1Y',
  MAX: 'rangeMax',
} as const;
const ASSETS_LIVE_FLUSH_MS = 500;
const ASSETS_SORT_MODE_KEY = 'assets_sort_mode';
type AssetSortMode = 'weight' | 'profitPct' | 'profitValue' | 'dayChangePct';
const VALID_ASSET_SORT_MODES: readonly AssetSortMode[] = ['weight', 'profitPct', 'profitValue', 'dayChangePct'];
const ASSETS_PREV_CLOSE_KEY = 'assets_prev_close_v1';
export type AppTheme = 'dark' | 'light';
const APP_THEME_KEY = 'app_theme';

function getLocalDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function loadDailyPrevCloseMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(ASSETS_PREV_CLOSE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.date !== getLocalDateKey() || typeof parsed.map !== 'object' || !parsed.map) {
      return {};
    }
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed.map)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function saveDailyPrevCloseMap(map: Record<string, number>): void {
  try {
    localStorage.setItem(ASSETS_PREV_CLOSE_KEY, JSON.stringify({
      date: getLocalDateKey(),
      map,
    }));
  } catch {
    // Ignore storage write errors
  }
}

function formatWeightPct(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0.0%';
  if (pct >= 99.95) return '100%';
  if (pct < 0.1) return '<0.1%';
  return `${pct.toFixed(1)}%`;
}

const LIVE_EXCLUDED_SYMBOLS = new Set(['USD', 'TWD', 'USD-USD', 'TWD-USD', 'USDT', 'USDT-USD', 'USDC', 'USDC-USD']);

function App() {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [syncingExchangeId, setSyncingExchangeId] = useState<number | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [deletingSymbol, setDeletingSymbol] = useState<string | null>(null);
  const [deletingRecordId, setDeletingRecordId] = useState<number | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(localStorage.getItem("google_access_token"));

  const [syncStatus, setSyncStatus] = useState<string>("");
  const [exchangeRate, setExchangeRate] = useState<number>(32.5);
  const [extendedQuotes, setExtendedQuotes] = useState<Record<string, ExtendedHoursQuote>>({});
  const [dailyPrevCloseMap, setDailyPrevCloseMap] = useState<Record<string, number>>(loadDailyPrevCloseMap);
  const [assetsAutoLive, setAssetsAutoLive] = useState<boolean>(() => loadTerminalPreferences().autoRefresh);
  const [assetsLiveState, setAssetsLiveState] = useState<LiveStreamState>('connecting');
  const [assetsLiveSource, setAssetsLiveSource] = useState<LiveStreamSource>('polling');
  const [liveAssetPrices, setLiveAssetPrices] = useState<Record<string, number>>({});
  const [assetFlashMap, setAssetFlashMap] = useState<Record<string, 'up' | 'down'>>({});
  const [balanceFlash, setBalanceFlash] = useState<'up' | 'down' | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<any>(null);
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'assets' | 'terminal' | 'trend' | 'performance' | 'settings'>('assets');
  const previousTabRef = useRef<'assets' | 'trend' | 'performance' | 'settings'>('assets');
  const [terminalSymbol, setTerminalSymbol] = useState<string | null>(null);
  const [isTerminalDetailOpen, setIsTerminalDetailOpen] = useState(false);
  const terminalEntrySourceRef = useRef<'assets' | 'watchlist' | 'other'>('watchlist');
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [marketFilter, setMarketFilter] = useState<string | null>(null);
  const [assetSortMode, setAssetSortMode] = useState<AssetSortMode>(() => {
    try {
      const saved = localStorage.getItem(ASSETS_SORT_MODE_KEY) as AssetSortMode | null;
      return saved && VALID_ASSET_SORT_MODES.includes(saved) ? saved : 'weight';
    } catch {
      return 'weight';
    }
  });
  const [isHeaderMenuOpen, setIsHeaderMenuOpen] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const [appTheme, setAppTheme] = useState<AppTheme>(() => {
    try {
      return localStorage.getItem(APP_THEME_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const toggleAppTheme = useCallback(() => {
    setAppTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);
  const [userProfile, setUserProfile] = useState<{ name: string, email: string, picture: string } | null>(null);
  const [hideValues, setHideValues] = useState<boolean>(() => {
    return localStorage.getItem("hideValues") === "true";
  });
  const [guideBannerDismissed, setGuideBannerDismissed] = useState<boolean>(() => {
    try { return localStorage.getItem(GUIDE_BANNER_KEY) === "true"; }
    catch { return false; }
  });
  const [hasInitialRefreshed, setHasInitialRefreshed] = useState(false);
  const [trendMode, setTrendMode] = useState<'value' | 'percent'>('value');
  const [trendRange, setTrendRange] = useState<'1W' | '1M' | '3M' | '1Y' | 'MAX'>('MAX');
  const [selectedHeatmapDate, setSelectedHeatmapDate] = useState<string | null>(null);
  const [isEditingNote, setIsEditingNote] = useState<number | null>(null);
  const [noteContent, setNoteContent] = useState('');
  const [isSellModalOpen, setIsSellModalOpen] = useState(false);
  const [sellingAsset, setSellingAsset] = useState<Asset | null>(null);
  const [sellModalScope, setSellModalScope] = useState<'single' | 'all'>('single');

  // Persist hideValues
  useEffect(() => {
    localStorage.setItem("hideValues", hideValues.toString());
  }, [hideValues]);

  // Persist assetSortMode
  useEffect(() => {
    try {
      localStorage.setItem(ASSETS_SORT_MODE_KEY, assetSortMode);
    } catch { /* private browsing */ }
  }, [assetSortMode]);

  // Sync eye-comfort theme attribute, PWA chrome, and localStorage
  useEffect(() => {
    document.documentElement.dataset.theme = appTheme;
    document.documentElement.style.colorScheme = appTheme;
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', appTheme === 'light' ? '#f3efe6' : '#0c0c0e');
    }
    const statusBarMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (statusBarMeta) {
      statusBarMeta.setAttribute('content', appTheme === 'light' ? 'default' : 'black-translucent');
    }
    try {
      localStorage.setItem(APP_THEME_KEY, appTheme);
    } catch { /* private browsing */ }
  }, [appTheme]);

  const syncPrevClosesFromResults = useCallback((results: PriceResult[]) => {
    if (results.length === 0) return;
    setDailyPrevCloseMap((prev) => {
      let next: Record<string, number> | null = null;
      for (const res of results) {
        if (!res?.symbol) continue;
        const rawPrev =
          typeof res.previousClose === 'number' && Number.isFinite(res.previousClose) && res.previousClose > 0
            ? res.previousClose
            : typeof res.change === 'number' && Number.isFinite(res.change) && res.price - res.change > 0
              ? res.price - res.change
              : undefined;
        if (rawPrev === undefined) continue;
        const symUpper = res.symbol.trim().toUpperCase();
        const normUpper = toChartQuerySymbol(res.symbol).toUpperCase();
        for (const k of [symUpper, normUpper]) {
          if (!k) continue;
          const cur = next ? next[k] : prev[k];
          if (cur !== rawPrev) {
            if (!next) next = { ...prev };
            next[k] = rawPrev;
          }
        }
      }
      if (!next) return prev;
      saveDailyPrevCloseMap(next);
      return next;
    });
  }, []);

  // Close header overflow menu on outside click or Escape
  useEffect(() => {
    if (!isHeaderMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setIsHeaderMenuOpen(false);
        setIsLoggingOut(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsHeaderMenuOpen(false);
        setIsLoggingOut(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isHeaderMenuOpen]);

  // Helper to mask values
  const displayValue = (value: string | number, prefix: string = "") => {
    if (hideValues) return "****";
    return typeof value === "number" ? `${prefix}${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : `${prefix}${value}`;
  };

  const openGuide = () => {
    window.open('./guide/', '_blank', 'noopener,noreferrer');
  };

  const [language, setLanguage] = useState<Language>((localStorage.getItem("app_language") as Language) || 'zh');

  const t = (key: keyof typeof translations.en) => {
    return translations[language][key] || translations.en[key] || key;
  };

  const toggleLanguage = () => {
    const newLang = language === 'zh' ? 'en' : 'zh';
    setLanguage(newLang);
    localStorage.setItem("app_language", newLang);
  };

  // Initialize from local storage
  useEffect(() => {
    const storedToken = localStorage.getItem("google_access_token");
    const storedProfile = localStorage.getItem("user_profile");

    if (storedToken) {
      setAccessToken(storedToken);
      if (storedProfile) {
        setUserProfile(JSON.parse(storedProfile));
      } else {
        fetchUserProfile(storedToken);
      }
    }
  }, []);

  const isMountedRef = useRef(true);
  const isRefreshingRef = useRef(false);
  isRefreshingRef.current = isRefreshing;
  const syncingExchangeIdRef = useRef<number | null>(null);
  syncingExchangeIdRef.current = syncingExchangeId;
  const silentRefreshInFlightRef = useRef(false);
  const lastSilentRefreshAtRef = useRef(Date.now());
  const assetsRef = useRef<Asset[] | undefined>(undefined);
  const extendedQuotesRef = useRef<Record<string, ExtendedHoursQuote>>(extendedQuotes);
  extendedQuotesRef.current = extendedQuotes;
  const liveAssetPricesRef = useRef<Record<string, number>>(liveAssetPrices);
  liveAssetPricesRef.current = liveAssetPrices;
  const liveTickTimestampsRef = useRef<Map<string, number>>(new Map());
  const pendingAssetTicksRef = useRef<Map<string, LiveTick>>(new Map());
  const assetTickFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAssetTickFlushAtRef = useRef<number>(0);
  const assetFlashTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const balanceFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevTotalBalanceRef = useRef<number | null>(null);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const initialRefreshStarted = useRef(false);

  // Auto-refresh on startup to update prices and record history
  useEffect(() => {
    let isMounted = true;
    const checkAndRefresh = async () => {
      if (!hasInitialRefreshed && !initialRefreshStarted.current) {
        try {
          // Only refresh if we have assets
          const assetCount = await db.assets.count();
          if (!isMounted || typeof window === 'undefined') return;
          if (assetCount > 0) {
            initialRefreshStarted.current = true;
            handleRefresh();
          }
          if (isMounted && typeof window !== 'undefined') {
            setHasInitialRefreshed(true);
          }
        } catch {
          // Ignore unmount or database teardown errors during startup check
        }
      }
    };
    checkAndRefresh();
    return () => {
      isMounted = false;
    };
  }, [hasInitialRefreshed]);

  const fetchUserProfile = async (token: string) => {
    try {
      const res = await fetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!isMountedRef.current || typeof window === 'undefined') return;
      if (res.status === 401) {
        handleLogout();
        setSyncStatus(t('sessionExpired'));
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (!isMountedRef.current || typeof window === 'undefined') return;
        const profile = { name: data.name, email: data.email, picture: data.picture };
        setUserProfile(profile);
        localStorage.setItem('user_profile', JSON.stringify(profile));
      }
    } catch (e) {
      console.error("Failed to fetch user profile", e);
    }
  };

  const assets = useLiveQuery(() => db.assets.toArray());
  assetsRef.current = assets;

  const effectiveAssets = useMemo(() => {
    if (!assets) return undefined;
    if (Object.keys(liveAssetPrices).length === 0) return assets;
    let changed = false;
    const next = assets.map((asset) => {
      const norm = toChartQuerySymbol(asset.symbol);
      const livePrice = liveAssetPrices[norm];
      if (
        typeof livePrice === 'number'
        && Number.isFinite(livePrice)
        && livePrice > 0
        && livePrice !== asset.currentPrice
      ) {
        changed = true;
        return { ...asset, currentPrice: livePrice };
      }
      return asset;
    });
    return changed ? next : assets;
  }, [assets, liveAssetPrices]);

  const openHoldingSymbols = useMemo(() => {
    if (!assets || assets.length === 0) return [];
    const set = new Set<string>();
    for (const asset of assets) {
      const raw = asset.symbol?.trim() || '';
      if (!raw) continue;
      const norm = toChartQuerySymbol(raw);
      if (!norm || LIVE_EXCLUDED_SYMBOLS.has(norm) || LIVE_EXCLUDED_SYMBOLS.has(raw.toUpperCase())) continue;
      if (isMarketActiveForPolling(asset.market, raw)) {
        set.add(norm);
      }
    }
    return Array.from(set).sort();
  }, [assets]);
  const openHoldingSymbolsKey = openHoldingSymbols.join('|');

  useEffect(() => {
    if (activeTab === 'assets') {
      setAssetsAutoLive(loadTerminalPreferences().autoRefresh);
    }
  }, [activeTab]);

  const handleToggleAssetsLive = useCallback(() => {
    setAssetsAutoLive((prev) => {
      const next = !prev;
      const currentPrefs = loadTerminalPreferences();
      saveTerminalPreferences({ ...currentPrefs, autoRefresh: next });
      return next;
    });
  }, []);
  const history = useLiveQuery(() => historyService.getHistory());
  const sellRecords = useLiveQuery(() => db.sellRecords.toArray());

  const filteredHistory = useMemo(() => {
    if (!history) return [];
    if (trendRange === 'MAX') return history;

    const now = new Date();
    const rangeMs = {
      '1W': 7 * 24 * 60 * 60 * 1000,
      '1M': 30 * 24 * 60 * 60 * 1000,
      '3M': 90 * 24 * 60 * 60 * 1000,
      '1Y': 365 * 24 * 60 * 60 * 1000,
    }[trendRange];

    const cutoffDate = new Date(now.getTime() - rangeMs).toISOString().split('T')[0];
    return history.filter(h => h.date >= cutoffDate);
  }, [history, trendRange]);

  const handleSelectHeatmapDate = (date: string | null) => {
    setSelectedHeatmapDate(date);
    if (date !== null && trendRange !== 'MAX' && !filteredHistory.some(h => h.date === date)) {
      setTrendRange('MAX');
    }
  };

  useEffect(() => {
    if (activeTab !== 'trend' || !selectedHeatmapDate) return;
    const el = document.querySelector(`[data-history-date="${selectedHeatmapDate}"]`);
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [selectedHeatmapDate, activeTab]);

  const mergedAssets = useMemo(() => {
    if (!effectiveAssets) return [];

    const groups: Record<string, {
      name: string;
      symbol: string;
      market: string;
      type: string;
      quantity: number;
      totalCostBasis: number;
      currentPrice: number;
      items: any[];
    }> = {};

    effectiveAssets.forEach(asset => {
      // Safety/Fallback: Normalize market in-memory if migration failed
      let currentMarket = asset.market;
      const m = currentMarket?.toUpperCase();
      if (m === 'CRYPTO') currentMarket = 'Crypto';
      else if (m === 'TW') currentMarket = 'TW';
      else if (m === 'US') currentMarket = 'US';

      if (!groups[asset.symbol]) {
        groups[asset.symbol] = {
          name: asset.name,
          symbol: asset.symbol,
          market: currentMarket,
          type: asset.type,
          quantity: asset.quantity,
          totalCostBasis: asset.quantity * asset.cost,
          currentPrice: asset.currentPrice || 0,
          items: [asset]
        };
      } else {
        const group = groups[asset.symbol];
        group.quantity += asset.quantity;
        group.totalCostBasis += asset.quantity * asset.cost;
        if (asset.currentPrice) group.currentPrice = asset.currentPrice;
        group.items.push(asset);
      }
    });

    return Object.values(groups).map(group => {
      const totalValue = group.quantity * group.currentPrice;
      const profit = group.totalCostBasis > 0 ? totalValue - group.totalCostBasis : 0;
      const profitPercent = group.totalCostBasis > 0 ? (profit / group.totalCostBasis) * 100 : 0;

      return {
        ...group,
        cost: group.totalCostBasis > 0 && group.quantity > 0 ? group.totalCostBasis / group.quantity : 0,
        totalValue,
        profit,
        profitPercent
      };
    });
  }, [effectiveAssets]);

  const exchangeConfigs = useLiveQuery(() => db.exchangeConfigs.toArray());

  const fetchExchangeRate = async () => {
    try {
      const rate = await priceService.fetchExchangeRate();
      if (isMountedRef.current && typeof window !== 'undefined') {
        setExchangeRate(rate);
      }
      return rate;
    } catch {
      return 32.5;
    }
  };

  useEffect(() => {
    fetchExchangeRate();
  }, []);

  const requireAuth = async () => {
    if (!accessToken) {
      login();
      return false;
    }
    return true;
  };

  const handleDeleteAsset = async (id: number) => {
    if (!(await requireAuth())) return;
    try {
      await db.assets.delete(id);
      setSyncStatus(t('recordDeleted'));
      setTimeout(() => setSyncStatus(""), 2000);
    } catch (err) {
      console.error("Failed to delete record:", err);
    }
  };

  const handleDeleteSymbol = async (symbol: string) => {
    if (!(await requireAuth())) return;
    try {
      const assetsToDelete = await db.assets.where("symbol").equals(symbol).toArray();
      for (const asset of assetsToDelete) {
        if (asset.id) await db.assets.delete(asset.id);
      }
      setSyncStatus(t('allRecordsCleared'));
      setDeletingSymbol(null);
      setTimeout(() => setSyncStatus(""), 3000);
    } catch (err) {
      console.error("Failed to delete symbol:", err);
      setDeletingSymbol(null);
    }
  };

  const login = useGoogleLogin({
    onSuccess: async (tokenResponse) => {
      setAccessToken(tokenResponse.access_token);
      localStorage.setItem("google_access_token", tokenResponse.access_token);

      // Fetch User Profile immediately after login
      await fetchUserProfile(tokenResponse.access_token);

      // Removed Auto-sync to prevent overwriting local work
      // User must manually choose to Backup (Upload) or Restore (Download)
    },
    scope: "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email",
  });

  const handleCloudUpload = async () => {
    if (!(await requireAuth())) return;
    setSyncStatus(t('uploading'));
    performUpload();
  };

  const performUpload = async (tokenOverride?: string, forceOverwrite = false) => {
    const token = tokenOverride || accessToken;
    if (!token) return;

    setSyncStatus(t('backingUp'));
    let result = await syncService.upload(token, { forceOverwrite });
    if (!result.success && result.code === 'SYNC_CONFLICT' && !forceOverwrite) {
      if (window.confirm(t('syncConflictOverwriteConfirm'))) {
        result = await syncService.upload(token, { forceOverwrite: true });
      }
    }
    let timeoutMs = 3000;
    if (result.success) {
      setSyncStatus(`${t('backupSuccess')} (${result.count} ${t('assets')})`);
    } else {
      timeoutMs = 6000;
      if (result.error === "UNAUTHORIZED") {
        handleLogout();
        setSyncStatus(t('sessionExpired'));
      } else {
        setSyncStatus(`${t('backupFailed')}: ${result.error}`);
      }
    }
    setTimeout(() => setSyncStatus(""), timeoutMs);
  };

  const handleCloudDownload = async () => {
    if (!(await requireAuth())) return;
    if (window.confirm(t('restoreConfirm'))) {
      performDownload();
    }
  };

  const performDownload = async (tokenOverride?: string, suppressLogout = false, allowDiscardLocalReconciliation = false) => {
    const token = tokenOverride || accessToken;
    if (!token) return;

    setSyncStatus(t('restoring'));
    let result = await syncService.download(token, { allowDiscardLocalReconciliation });
    if (!result.success && result.code === 'LOCAL_RECONCILIATION_PENDING' && !allowDiscardLocalReconciliation) {
      if (window.confirm(t('syncDownloadDiscardConfirm'))) {
        result = await syncService.download(token, { allowDiscardLocalReconciliation: true });
      }
    }
    let timeoutMs = 3000;
    if (result.success) {
      setSyncStatus(`${t('restoreSuccess')} (${result.count} ${t('assets')})`);
      await handleRefresh();
    } else {
      timeoutMs = 6000;
      if (result.error === "UNAUTHORIZED") {
        if (!suppressLogout) {
          handleLogout();
          setSyncStatus(t('sessionExpired'));
        } else {
          console.warn("Sync failed with UNAUTHORIZED, but logout suppressed (initial login).");
          setSyncStatus(t('restoreFailed'));
        }
      } else {
        setSyncStatus(`${t('restoreFailed')}: ${result.error}`);
      }
    }
    setTimeout(() => setSyncStatus(""), timeoutMs);
  };

  const handleLogout = () => {
    setAccessToken(null);
    setUserProfile(null);
    localStorage.removeItem("google_access_token");
    localStorage.removeItem("user_profile");
    // Removed: localStorage.removeItem("google_spreadsheet_id");
  };

  const handleRefresh = async () => {
    if (isRefreshing || syncingExchangeId !== null || !isMountedRef.current || typeof window === 'undefined') return;
    setIsRefreshing(true);
    setSyncStatus(t('refreshing'));

    try {
      const [configs, initialAssets] = await Promise.all([
        db.exchangeConfigs.toArray(),
        db.assets.toArray(),
      ]);
      if (!isMountedRef.current || typeof window === 'undefined') return;

      const initialSymbols = Array.from(
        new Set(initialAssets.map(a => a.symbol.trim()).filter(s => s.length > 0))
      );
      setSyncStatus(configs.length > 0 ? t('syncingExchanges') : t('refreshingPrices'));

      const ratePromise = fetchExchangeRate();
      const exchangesPromise = configs.length > 0
        ? Promise.allSettled(configs.map(config => exchangeService.syncBalances(config)))
        : Promise.resolve([] as PromiseSettledResult<any>[]);
      const initialPricesPromise = initialSymbols.length > 0
        ? priceService.fetchPrices(initialSymbols)
        : Promise.resolve([] as PriceResult[]);

      const [activeRate, exchangeResults, initialPrices] = await Promise.all([
        ratePromise,
        exchangesPromise,
        initialPricesPromise,
      ]);

      exchangeResults.forEach((result, index) => {
        if (result.status === 'rejected') {
          console.error(`Failed to sync ${configs[index].exchangeName}: ${result.reason?.message || result.reason}`);
        }
      });

      if (!isMountedRef.current || typeof window === 'undefined') return;
      const allAssets = configs.length > 0 ? await db.assets.toArray() : initialAssets;
      if (!isMountedRef.current || typeof window === 'undefined') return;

      const uniqueSymbols = Array.from(new Set(allAssets.map(a => a.symbol.trim()).filter(s => s.length > 0)));
      const initialSymbolSet = new Set(initialSymbols);
      const extraSymbols = uniqueSymbols.filter(s => !initialSymbolSet.has(s));

      let prices = initialPrices;
      if (extraSymbols.length > 0) {
        setSyncStatus(t('refreshingPrices'));
        const extraPrices = await priceService.fetchPrices(extraSymbols);
        if (!isMountedRef.current || typeof window === 'undefined') return;
        prices = [...initialPrices, ...extraPrices];
      }

      if (uniqueSymbols.length > 0) {
        syncExtendedQuotesFromResults(uniqueSymbols, prices);
        syncPrevClosesFromResults(prices);
        if (prices.length > 0) {
          const priceMap = new Map<string, number>();
          for (const p of prices) {
            const trimmed = p.symbol.trim();
            priceMap.set(trimmed, p.price);
            priceMap.set(trimmed.toUpperCase(), p.price);
          }
          const now = Date.now();

          await db.transaction('rw', db.assets, async () => {
            const updates = allAssets
              .filter(asset => {
                if (asset.id === undefined) return false;
                const sym = asset.symbol.trim();
                const p = priceMap.get(sym) ?? priceMap.get(sym.toUpperCase());
                return typeof p === 'number' && !isNaN(p) && p > 0;
              })
              .map(asset => {
                const sym = asset.symbol.trim();
                const price = (priceMap.get(sym) ?? priceMap.get(sym.toUpperCase()))!;
                return {
                  key: asset.id!,
                  changes: {
                    currentPrice: price,
                    lastUpdated: now
                  }
                };
              });

            if (updates.length > 0) {
              if (typeof db.assets.bulkUpdate === 'function') {
                await db.assets.bulkUpdate(updates);
              } else {
                for (const u of updates) {
                  await db.assets.update(u.key, u.changes);
                }
              }
            }
          });
        }
      }

      if (!isMountedRef.current || typeof window === 'undefined') return;
      setLiveAssetPrices({});
      liveTickTimestampsRef.current.clear();
      lastSilentRefreshAtRef.current = Date.now();
      setSyncStatus(t('refreshComplete'));

      // Save a snapshot of the current balance to history
      // Re-fetch assets to get updated prices
      const updatedAssets = await db.assets.toArray();
      const currentBalance = updatedAssets.reduce((sum, asset) => {
        const val = asset.currentPrice || 0;
        const valTwd = asset.market === 'TW' ? val * asset.quantity : val * asset.quantity * activeRate;
        return sum + valTwd;
      }, 0);

      if (currentBalance > 0) {
        await historyService.saveDailySnapshot(currentBalance);
      }
    } catch (e) {
      if (!isMountedRef.current || typeof window === 'undefined') return;
      console.error("Refresh failed:", e);
      setSyncStatus(t('refreshFailed'));
    } finally {
      if (isMountedRef.current && typeof window !== 'undefined') {
        setIsRefreshing(false);
        setTimeout(() => {
          if (isMountedRef.current && typeof window !== 'undefined') {
            setSyncStatus("");
          }
        }, 3000);
      }
    }
  };

  const handleSyncSingleExchange = async (config: ExchangeConfig) => {
    if (isRefreshing || syncingExchangeId !== null || !isMountedRef.current || typeof window === 'undefined') return;
    setSyncingExchangeId(config.id ?? -1);
    try {
      setSyncStatus(`${t('syncingExchanges')} (${t(config.exchangeName as any)})...`);
      await exchangeService.syncBalances(config);
      if (isMountedRef.current && typeof window !== 'undefined') {
        setSyncStatus(t('refreshComplete'));
      }
    } catch (e: any) {
      console.error(`Failed to sync ${config.exchangeName}: ${e.message || e}`);
      if (isMountedRef.current && typeof window !== 'undefined') {
        setSyncStatus(t('refreshFailed'));
      }
    } finally {
      if (isMountedRef.current && typeof window !== 'undefined') {
        setSyncingExchangeId(null);
        setTimeout(() => {
          if (isMountedRef.current && typeof window !== 'undefined') {
            setSyncStatus("");
          }
        }, 3000);
      }
    }
  };

  const silentRefreshAssetPrices = useCallback(async () => {
    if (
      !isMountedRef.current
      || typeof window === 'undefined'
      || isRefreshingRef.current
      || syncingExchangeIdRef.current !== null
      || silentRefreshInFlightRef.current
    ) {
      return;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }

    silentRefreshInFlightRef.current = true;
    try {
      const allAssets = await db.assets.toArray();
      if (!isMountedRef.current || typeof window === 'undefined') return;

      const openAssets = allAssets.filter((asset) => {
        const sym = asset.symbol?.trim() || '';
        return sym.length > 0 && isMarketActiveForPolling(asset.market, sym);
      });
      const uniqueSymbols = Array.from(new Set(openAssets.map((asset) => asset.symbol.trim())));
      if (uniqueSymbols.length === 0) return;

      const now = Date.now();
      const freshLiveMap = new Map<string, number>();
      const symbolsToFetch: string[] = [];
      for (const sym of uniqueSymbols) {
        const norm = toChartQuerySymbol(sym);
        const ts = liveTickTimestampsRef.current.get(norm);
        const livePrice = liveAssetPricesRef.current[norm];
        if (
          ts !== undefined
          && now - ts < AUTO_REFRESH_INTERVAL_MS
          && typeof livePrice === 'number'
          && Number.isFinite(livePrice)
          && livePrice > 0
        ) {
          freshLiveMap.set(sym, livePrice);
          freshLiveMap.set(sym.toUpperCase(), livePrice);
        } else {
          symbolsToFetch.push(sym);
        }
      }

      let fetchedPrices: PriceResult[] = [];
      if (symbolsToFetch.length > 0) {
        fetchedPrices = await priceService.fetchPrices(symbolsToFetch);
        if (!isMountedRef.current || typeof window === 'undefined') return;
        syncExtendedQuotesFromResults(symbolsToFetch, fetchedPrices);
        syncPrevClosesFromResults(fetchedPrices);
      }

      const priceMap = new Map<string, number>(freshLiveMap);
      for (const p of fetchedPrices) {
        const trimmed = p.symbol.trim();
        priceMap.set(trimmed, p.price);
        priceMap.set(trimmed.toUpperCase(), p.price);
      }
      if (priceMap.size === 0) return;

      await db.transaction('rw', db.assets, async () => {
        const updates = allAssets
          .filter((asset) => {
            if (asset.id === undefined) return false;
            const sym = asset.symbol.trim();
            const p = priceMap.get(sym) ?? priceMap.get(sym.toUpperCase());
            return typeof p === 'number' && !isNaN(p) && p > 0 && asset.currentPrice !== p;
          })
          .map((asset) => {
            const sym = asset.symbol.trim();
            const price = (priceMap.get(sym) ?? priceMap.get(sym.toUpperCase()))!;
            return {
              key: asset.id!,
              changes: {
                currentPrice: price,
                lastUpdated: now,
              },
            };
          });

        if (updates.length > 0) {
          if (typeof db.assets.bulkUpdate === 'function') {
            await db.assets.bulkUpdate(updates);
          } else {
            for (const u of updates) {
              await db.assets.update(u.key, u.changes);
            }
          }
        }
      });

      lastSilentRefreshAtRef.current = now;
    } catch {
      // Silent background refresh ignores transient errors
    } finally {
      silentRefreshInFlightRef.current = false;
    }
  }, []);

  const syncExtendedQuotesFromResults = useCallback((fetchedSymbols: string[], results: PriceResult[]) => {
    if (fetchedSymbols.length === 0) return;
    const extBySym = new Map<string, ExtendedHoursQuote>();
    for (const res of results) {
      if (res.extendedHours) {
        extBySym.set(res.symbol.trim().toUpperCase(), res.extendedHours);
      }
    }
    setExtendedQuotes((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const rawSym of fetchedSymbols) {
        const key = rawSym.trim().toUpperCase();
        if (!key) continue;
        const incoming = extBySym.get(key);
        if (incoming) {
          const cur = prev[key];
          if (
            !cur
            || cur.session !== incoming.session
            || cur.price !== incoming.price
            || cur.change !== incoming.change
            || cur.changePercent !== incoming.changePercent
          ) {
            next[key] = incoming;
            changed = true;
          }
        } else if (key in next) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const handleTerminalLivePrice = useCallback(async (
    symbol: string,
    price: number,
    extendedHours?: ExtendedHoursQuote | null,
  ) => {
    if (!isMountedRef.current || typeof window === 'undefined') return;
    if (!Number.isFinite(price) || price <= 0 || !symbol.trim()) return;
    try {
      const allAssets = await db.assets.toArray();
      if (!isMountedRef.current || typeof window === 'undefined') return;

      if (extendedHours !== undefined) {
        const matchedKeys = new Set<string>([symbol.trim().toUpperCase()]);
        for (const asset of allAssets) {
          if (symbolsMatch(asset.symbol, symbol)) {
            matchedKeys.add(asset.symbol.trim().toUpperCase());
          }
        }
        setExtendedQuotes((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const key of matchedKeys) {
            if (extendedHours) {
              const cur = prev[key];
              if (
                !cur
                || cur.session !== extendedHours.session
                || cur.price !== extendedHours.price
                || cur.change !== extendedHours.change
                || cur.changePercent !== extendedHours.changePercent
              ) {
                next[key] = extendedHours;
                changed = true;
              }
            } else if (key in next) {
              delete next[key];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      const normSym = toChartQuerySymbol(symbol);
      if (normSym) {
        setLiveAssetPrices((prev) => {
          if (!(normSym in prev) || prev[normSym] === price) return prev;
          return { ...prev, [normSym]: price };
        });
      }

      const now = Date.now();
      const updates = allAssets
        .filter(
          (asset) =>
            asset.id !== undefined
            && symbolsMatch(asset.symbol, symbol)
            && asset.currentPrice !== price,
        )
        .map((asset) => ({
          key: asset.id!,
          changes: {
            currentPrice: price,
            lastUpdated: now,
          },
        }));

      if (updates.length === 0) return;
      await db.transaction('rw', db.assets, async () => {
        if (typeof db.assets.bulkUpdate === 'function') {
          await db.assets.bulkUpdate(updates);
        } else {
          for (const u of updates) {
            await db.assets.update(u.key, u.changes);
          }
        }
      });
    } catch {
      // Ignore transient Dexie sync-back errors
    }
  }, []);

  useEffect(() => {
    const clearLiveTimers = () => {
      pendingAssetTicksRef.current.clear();
      if (assetTickFlushTimerRef.current !== null) {
        clearTimeout(assetTickFlushTimerRef.current);
        assetTickFlushTimerRef.current = null;
      }
      for (const tId of assetFlashTimersRef.current.values()) {
        clearTimeout(tId);
      }
      assetFlashTimersRef.current.clear();
      if (balanceFlashTimerRef.current !== null) {
        clearTimeout(balanceFlashTimerRef.current);
        balanceFlashTimerRef.current = null;
      }
    };

    if (!accessToken || activeTab !== 'assets') {
      return clearLiveTimers;
    }

    if (!assetsAutoLive) {
      setAssetsLiveState('paused');
      setAssetsLiveSource('polling');
      return clearLiveTimers;
    }

    if (openHoldingSymbols.length === 0) {
      setAssetsLiveState('closed');
      setAssetsLiveSource('polling');
      return clearLiveTimers;
    }

    let cancelled = false;

    const scheduleAssetFlashClear = (assetSymbol: string, dir: 'up' | 'down') => {
      setAssetFlashMap((prev) => ({ ...prev, [assetSymbol]: dir }));
      const existingTimer = assetFlashTimersRef.current.get(assetSymbol);
      if (existingTimer !== undefined) {
        clearTimeout(existingTimer);
      }
      const nextTimer = setTimeout(() => {
        assetFlashTimersRef.current.delete(assetSymbol);
        setAssetFlashMap((prev) => {
          if (!(assetSymbol in prev)) return prev;
          const copy = { ...prev };
          delete copy[assetSymbol];
          return copy;
        });
      }, 550);
      assetFlashTimersRef.current.set(assetSymbol, nextTimer);
    };

    const flushPendingAssetTicks = () => {
      if (cancelled || !isMountedRef.current || pendingAssetTicksRef.current.size === 0) return;
      const batch = Array.from(pendingAssetTicksRef.current.values());
      pendingAssetTicksRef.current.clear();
      const now = Date.now();
      lastAssetTickFlushAtRef.current = now;

      const currentAssets = assetsRef.current ?? [];
      const currentLive = liveAssetPricesRef.current;
      const regularUpdates: Record<string, number> = {};
      const prevCloseUpdates: Record<string, number> = {};
      const extendedSet = new Map<string, ExtendedHoursQuote>();
      const extendedClear = new Set<string>();
      const flashes: Array<[string, 'up' | 'down']> = [];

      for (const tick of batch) {
        if (!Number.isFinite(tick.price) || tick.price <= 0) continue;
        const normSym = toChartQuerySymbol(tick.symbol);
        if (!normSym) continue;

        const matchingAssets = currentAssets.filter((a) => symbolsMatch(a.symbol, tick.symbol));
        const matchedKeys = new Set<string>([tick.symbol.trim().toUpperCase(), normSym.toUpperCase()]);
        for (const a of matchingAssets) {
          const key = a.symbol.trim().toUpperCase();
          if (key) matchedKeys.add(key);
        }

        if (tick.session === 'pre' || tick.session === 'post' || tick.session === 'overnight') {
          const baseRegular =
            regularUpdates[normSym]
            ?? currentLive[normSym]
            ?? matchingAssets.find((a) => typeof a.currentPrice === 'number' && a.currentPrice > 0)?.currentPrice
            ?? tick.price;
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
          for (const k of matchedKeys) {
            extendedSet.set(k, nextExt);
          }
          continue;
        }

        const prevPrice =
          regularUpdates[normSym]
          ?? currentLive[normSym]
          ?? matchingAssets.find((a) => typeof a.currentPrice === 'number' && a.currentPrice > 0)?.currentPrice;
        if (typeof prevPrice === 'number' && prevPrice > 0 && prevPrice !== tick.price) {
          const dir: 'up' | 'down' = tick.price > prevPrice ? 'up' : 'down';
          for (const a of matchingAssets) {
            flashes.push([a.symbol, dir]);
          }
        }

        regularUpdates[normSym] = tick.price;
        liveTickTimestampsRef.current.set(normSym, now);
        for (const a of matchingAssets) {
          const assetNorm = toChartQuerySymbol(a.symbol);
          if (assetNorm) {
            regularUpdates[assetNorm] = tick.price;
            liveTickTimestampsRef.current.set(assetNorm, now);
          }
        }

        if (tick.session === 'regular') {
          for (const k of matchedKeys) {
            extendedClear.add(k);
          }
        }
        if (
          (tick.session === 'regular' || tick.session === undefined)
          && typeof tick.change === 'number'
          && Number.isFinite(tick.change)
        ) {
          const derivedPrev = tick.price - tick.change;
          if (Number.isFinite(derivedPrev) && derivedPrev > 0) {
            for (const k of matchedKeys) {
              prevCloseUpdates[k] = derivedPrev;
            }
          }
        }
      }

      if (Object.keys(prevCloseUpdates).length > 0) {
        setDailyPrevCloseMap((prev) => {
          let next: Record<string, number> | null = null;
          for (const [k, v] of Object.entries(prevCloseUpdates)) {
            if (prev[k] !== v) {
              if (!next) next = { ...prev };
              next[k] = v;
            }
          }
          if (!next) return prev;
          saveDailyPrevCloseMap(next);
          return next;
        });
      }

      if (Object.keys(regularUpdates).length > 0) {
        setLiveAssetPrices((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [k, v] of Object.entries(regularUpdates)) {
            if (next[k] !== v) {
              next[k] = v;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      if (extendedSet.size > 0 || extendedClear.size > 0) {
        setExtendedQuotes((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const k of extendedClear) {
            if (k in next && !extendedSet.has(k)) {
              delete next[k];
              changed = true;
            }
          }
          for (const [k, incoming] of extendedSet.entries()) {
            const cur = prev[k];
            if (
              !cur
              || cur.session !== incoming.session
              || cur.price !== incoming.price
              || cur.change !== incoming.change
              || cur.changePercent !== incoming.changePercent
            ) {
              next[k] = incoming;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      for (const [assetSym, dir] of flashes) {
        scheduleAssetFlashClear(assetSym, dir);
      }
    };

    const handle = subscribeMultiLiveQuotes(openHoldingSymbols, {
      onStateChange: (nextState, nextSource) => {
        if (cancelled || !isMountedRef.current) return;
        setAssetsLiveState(nextState);
        setAssetsLiveSource(nextSource);
      },
      onTick: (tick) => {
        if (cancelled || !isMountedRef.current) return;
        pendingAssetTicksRef.current.set(tick.symbol, tick);
        const now = Date.now();
        const elapsed = now - lastAssetTickFlushAtRef.current;
        if (elapsed >= ASSETS_LIVE_FLUSH_MS && assetTickFlushTimerRef.current === null) {
          flushPendingAssetTicks();
          return;
        }
        if (assetTickFlushTimerRef.current === null) {
          assetTickFlushTimerRef.current = setTimeout(() => {
            assetTickFlushTimerRef.current = null;
            flushPendingAssetTicks();
          }, Math.max(0, ASSETS_LIVE_FLUSH_MS - elapsed));
        }
      },
    });

    return () => {
      cancelled = true;
      handle.close();
      clearLiveTimers();
    };
  }, [accessToken, activeTab, assetsAutoLive, openHoldingSymbolsKey]);

  useEffect(() => {
    if (!accessToken || !hasInitialRefreshed || activeTab === 'terminal' || (activeTab === 'assets' && !assetsAutoLive)) {
      return;
    }

    const intervalId = window.setInterval(() => {
      void silentRefreshAssetPrices();
    }, AUTO_REFRESH_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible'
        && Date.now() - lastSilentRefreshAtRef.current >= AUTO_REFRESH_INTERVAL_MS
      ) {
        void silentRefreshAssetPrices();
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
  }, [accessToken, hasInitialRefreshed, activeTab, assetsAutoLive, silentRefreshAssetPrices]);

  const totalBalance = effectiveAssets?.reduce((sum, asset) => {
    const value = (asset.currentPrice || 0) * asset.quantity;
    return sum + (asset.market === 'TW' ? value : value * exchangeRate);
  }, 0) || 0;

  const yesterdayBalance = effectiveAssets?.reduce((sum, asset) => {
    const value = asset.cost * asset.quantity;
    return sum + (asset.market === 'TW' ? value : value * exchangeRate);
  }, 0) || 0;

  useEffect(() => {
    const prev = prevTotalBalanceRef.current;
    prevTotalBalanceRef.current = totalBalance;
    if (
      prev !== null
      && prev !== totalBalance
      && activeTab === 'assets'
      && assetsLiveState === 'live'
      && Object.keys(liveAssetPrices).length > 0
    ) {
      setBalanceFlash(totalBalance > prev ? 'up' : 'down');
      if (balanceFlashTimerRef.current !== null) {
        clearTimeout(balanceFlashTimerRef.current);
      }
      balanceFlashTimerRef.current = setTimeout(() => {
        balanceFlashTimerRef.current = null;
        setBalanceFlash(null);
      }, 550);
    }
  }, [totalBalance, activeTab, assetsLiveState, liveAssetPrices]);

  const balanceChange = totalBalance - yesterdayBalance;
  const balanceChangePercent = yesterdayBalance !== 0 ? ((balanceChange / yesterdayBalance) * 100).toFixed(1) : "0.0";

  const weightedAssets = useMemo(() => {
    return mergedAssets.map(asset => {
      const fx = asset.market === 'TW' ? 1 : exchangeRate;
      const valueTwd = asset.totalValue * fx;
      const costTwd = asset.totalCostBasis * fx;
      const profitTwd = asset.profit * fx;
      const weightPct = totalBalance > 0 ? (valueTwd / totalBalance) * 100 : 0;

      const symUpper = asset.symbol.trim().toUpperCase();
      const normUpper = toChartQuerySymbol(asset.symbol).toUpperCase();
      const prevClose = !LIVE_EXCLUDED_SYMBOLS.has(symUpper)
        ? (dailyPrevCloseMap[symUpper] ?? dailyPrevCloseMap[normUpper])
        : undefined;
      const hasDayChange =
        typeof prevClose === 'number'
        && Number.isFinite(prevClose)
        && prevClose > 0
        && typeof asset.currentPrice === 'number'
        && Number.isFinite(asset.currentPrice)
        && asset.currentPrice > 0;
      const dayChangePerUnit = hasDayChange ? asset.currentPrice - prevClose : null;
      const dayChange = hasDayChange && dayChangePerUnit !== null ? dayChangePerUnit * asset.quantity : null;
      const dayChangePct = hasDayChange && dayChangePerUnit !== null ? (dayChangePerUnit / prevClose) * 100 : null;
      const dayChangeTwd = hasDayChange && dayChange !== null ? dayChange * fx : null;
      const prevValueTwd = hasDayChange ? prevClose * asset.quantity * fx : null;

      return {
        ...asset,
        valueTwd,
        costTwd,
        profitTwd,
        weightPct,
        hasDayChange,
        dayChange,
        dayChangePct,
        dayChangeTwd,
        prevValueTwd,
      };
    });
  }, [mergedAssets, exchangeRate, totalBalance, dailyPrevCloseMap]);

  const portfolioDailyPnl = useMemo(() => {
    const known = weightedAssets.filter((a) => a.hasDayChange);
    if (known.length === 0) {
      return { hasData: false, amountTwd: 0, percent: 0 };
    }
    const amountTwd = known.reduce((sum, a) => sum + (a.dayChangeTwd ?? 0), 0);
    const prevTotalTwd = totalBalance - amountTwd;
    const percent = prevTotalTwd > 0 ? (amountTwd / prevTotalTwd) * 100 : 0;
    return { hasData: true, amountTwd, percent };
  }, [weightedAssets, totalBalance]);

  const marketStats = useMemo(() => {
    const stats: Record<string, { totalValue: number; totalCost: number; count: number }> = {
      TW: { totalValue: 0, totalCost: 0, count: 0 },
      US: { totalValue: 0, totalCost: 0, count: 0 },
      Crypto: { totalValue: 0, totalCost: 0, count: 0 },
    };

    weightedAssets.forEach(asset => {
      if (stats[asset.market]) {
        stats[asset.market].totalValue += asset.totalValue;
        stats[asset.market].totalCost += asset.totalCostBasis;
        stats[asset.market].count += 1;
      }
    });

    return MARKET_ORDER.map(market => {
      const val = stats[market];
      const fx = market === 'TW' ? 1 : exchangeRate;
      const totalValueTwd = val.totalValue * fx;
      const profit = val.totalValue - val.totalCost;
      const profitTwd = profit * fx;
      const profitPercent = val.totalCost > 0 ? (profit / val.totalCost) * 100 : 0;
      const sharePct = totalBalance > 0 ? (totalValueTwd / totalBalance) * 100 : 0;
      return {
        market,
        count: val.count,
        totalValue: val.totalValue,
        totalValueTwd,
        profit,
        profitTwd,
        profitPercent,
        sharePct,
      };
    });
  }, [weightedAssets, exchangeRate, totalBalance]);

  const activeMarketStats = useMemo(
    () => marketStats.filter(stat => stat.count > 0 || marketFilter === stat.market),
    [marketStats, marketFilter],
  );

  const filteredSortedAssets = useMemo(() => {
    const filtered = marketFilter
      ? weightedAssets.filter(a => a.market === marketFilter)
      : [...weightedAssets];

    return filtered.sort((a, b) => {
      if (assetSortMode === 'profitPct') {
        return (b.profitPercent - a.profitPercent) || (b.valueTwd - a.valueTwd);
      }
      if (assetSortMode === 'profitValue') {
        return (b.profitTwd - a.profitTwd) || (b.valueTwd - a.valueTwd);
      }
      if (assetSortMode === 'dayChangePct') {
        if (a.hasDayChange !== b.hasDayChange) {
          return a.hasDayChange ? -1 : 1;
        }
        return ((b.dayChangePct ?? 0) - (a.dayChangePct ?? 0)) || (b.valueTwd - a.valueTwd);
      }
      return (b.valueTwd - a.valueTwd) || a.symbol.localeCompare(b.symbol);
    });
  }, [weightedAssets, marketFilter, assetSortMode]);

  const exchangeTotals = useMemo(() => {
    if (!effectiveAssets) return {};
    return effectiveAssets.reduce((acc, asset) => {
      const value = (asset.currentPrice || 0) * asset.quantity;
      const valueTwd = asset.market === 'TW' ? value : value * exchangeRate;
      acc[asset.source] = (acc[asset.source] || 0) + valueTwd;
      return acc;
    }, {} as Record<string, number>);
  }, [effectiveAssets, exchangeRate]);

  const totalRealizedGainTWD = useMemo(() => {
    if (!sellRecords || sellRecords.length === 0) return null;
    return sellRecords.reduce((sum, r) => sum + (r.realizedGainTWD ?? r.realizedGain), 0);
  }, [sellRecords]);

  const sellsBySymbol = useMemo(() => {
    const map = new Map<string, SellRecord[]>();
    for (const r of sellRecords ?? []) {
      const bucket = map.get(r.symbol);
      if (bucket) bucket.push(r);
      else map.set(r.symbol, [r]);
    }
    return map;
  }, [sellRecords]);

  const terminalHoldings = useMemo(
    () => mergedAssets.map(a => ({
      symbol: a.symbol,
      name: a.name,
      market: a.market,
      cost: a.cost,
      quantity: a.quantity,
      currentPrice: a.currentPrice,
    })),
    [mergedAssets],
  );

  const openInTerminal = (symbol: string) => {
    if (activeTab !== 'terminal') {
      previousTabRef.current = activeTab;
      terminalEntrySourceRef.current = activeTab === 'assets' ? 'assets' : 'other';
    } else {
      terminalEntrySourceRef.current = 'watchlist';
    }
    setTerminalSymbol(symbol);
    setIsTerminalDetailOpen(true);
    setActiveTab('terminal');
  };

  const handleInitialSymbolConsumed = useCallback(() => {
    setTerminalSymbol(null);
  }, []);

  const closeTerminalDetail = useCallback(() => {
    setIsTerminalDetailOpen(false);
    if (terminalEntrySourceRef.current !== 'watchlist') {
      setActiveTab(previousTabRef.current);
    }
  }, []);

  useEffect(() => {
    const rootEl = document.getElementById('root');
    if (!rootEl) return;
    if (typeof rootEl.scrollTo === 'function') {
      rootEl.scrollTo({ top: 0 });
    } else {
      rootEl.scrollTop = 0;
    }
  }, [activeTab, isTerminalDetailOpen]);

  // ---------------------------------------------------------
  // RENDER CONDITIONAL: LOGIN SCREEN vs APP
  // ---------------------------------------------------------

  if (!accessToken) {
    return (
      <div className="login-container">
        <div className="login-card animate-fade-in">
          <div className="login-header">
            <div className="login-icon">
              <Wallet size={48} color="var(--primary)" />
            </div>
            <h1>{t('loginTitle')}</h1>
            <p>{t('loginSubtitle')}</p>
          </div>
          <button className="login-btn-large" onClick={() => login()}>
            <div className="google-icon-wrapper">
              <svg className="google-icon" viewBox="0 0 48 48">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
              </svg>
            </div>
            <span>{t('signInWithGoogle')}</span>
          </button>
        </div>
      </div>
    );
  }

  const isImmersiveTerminal = activeTab === 'terminal' && isTerminalDetailOpen;

  const assetsLivePillClass = !assetsAutoLive
    ? 'paused'
    : openHoldingSymbols.length === 0
      ? 'closed'
      : assetsLiveState === 'live'
        ? 'live'
        : assetsLiveState === 'connecting'
          ? 'connecting'
          : 'active';

  const assetsLivePillLabel = !assetsAutoLive
    ? t('terminalLivePaused')
    : openHoldingSymbols.length === 0
      ? t('terminalLiveClosed')
      : assetsLiveState === 'live'
        ? (assetsLiveSource === 'twse-mis' ? t('terminalLiveMis') : t('terminalLiveStream'))
        : assetsLiveState === 'connecting'
          ? t('terminalLiveConnecting')
          : t('terminalLiveAuto');

  const assetsLivePillTitle = !assetsAutoLive
    ? t('terminalLiveToggleOff')
    : openHoldingSymbols.length === 0
      ? t('terminalLiveClosedHint')
      : assetsLiveState === 'live'
        ? t('terminalLiveStreamHint')
        : assetsLiveState === 'connecting'
          ? t('terminalLiveConnectingHint')
          : t('terminalLiveFallbackHint');

  return (
    <div className={`app-container${isImmersiveTerminal ? ' terminal-active terminal-immersive' : activeTab === 'terminal' ? ' watchlist-active' : ''}`}>
      {/* Header (hidden in immersive Terminal mode) */}
      {activeTab !== 'terminal' && (
        <header className="header animate-fade-in">
          <div className="header-top">
            <div className="header-brand-cluster">
              <div className="logo-group">
                <div className="icon-bg">
                  <GanttChartSquare size={20} color="var(--primary)" />
                </div>
                <span>AssetTracker</span>
              </div>
              {activeTab === 'assets' && mergedAssets.length > 0 && (
                <button
                  type="button"
                  className={`terminal-live-pill ${assetsLivePillClass}`}
                  data-testid="assets-live-toggle"
                  onClick={handleToggleAssetsLive}
                  title={assetsLivePillTitle}
                  aria-pressed={assetsAutoLive}
                >
                  <span className="terminal-live-dot" aria-hidden="true" />
                  <span>{assetsLivePillLabel}</span>
                </button>
              )}
            </div>
            <div className="header-actions">
              <button type="button" className="action-btn" onClick={handleRefresh} data-hint={t('refreshPrices')}>
                <RefreshCw size={18} className={isRefreshing ? "spin" : ""} />
              </button>
              <button type="button" className="action-btn lang-btn active" onClick={toggleLanguage} data-hint={language === 'zh' ? 'Switch to English' : '切換至中文'}>
                <span style={{ fontWeight: 800, fontSize: '0.72rem' }}>{language === 'zh' ? '中文' : 'EN'}</span>
              </button>
              <div className="header-more-wrapper" ref={headerMenuRef}>
                <button
                  type="button"
                  className={`action-btn header-more-btn${isHeaderMenuOpen ? ' active' : ''}`}
                  data-testid="header-more-btn"
                  aria-label={t('moreActions')}
                  aria-haspopup="menu"
                  aria-expanded={isHeaderMenuOpen}
                  onClick={() => {
                    setIsHeaderMenuOpen(prev => !prev);
                    setIsLoggingOut(false);
                  }}
                >
                  <MoreHorizontal size={18} />
                </button>
                {isHeaderMenuOpen && (
                  <div className="header-more-menu" role="menu" data-testid="header-more-menu">
                    {userProfile && (
                      <div className="header-more-profile">
                        {userProfile.picture ? (
                          <img src={userProfile.picture} alt={userProfile.name} className="user-avatar" referrerPolicy="no-referrer" />
                        ) : (
                          <div className="header-more-avatar-fallback" aria-hidden="true">
                            {(userProfile.name?.trim()?.charAt(0) || '?').toUpperCase()}
                          </div>
                        )}
                        <div className="header-more-profile-text">
                          <span className="header-more-name">{userProfile.name}</span>
                          {userProfile.email && <span className="header-more-email">{userProfile.email}</span>}
                        </div>
                      </div>
                    )}
                    {exchangeRate > 1 && (
                      <div className="header-more-fx">
                        <span>{t('exchangeRate')} USD/TWD</span>
                        <strong>{exchangeRate.toFixed(2)}</strong>
                      </div>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="header-more-item"
                      data-testid="theme-toggle-btn"
                      onClick={() => {
                        toggleAppTheme();
                        setIsHeaderMenuOpen(false);
                      }}
                    >
                      {appTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                      <span>{appTheme === 'dark' ? t('themeSwitchToLight') : t('themeSwitchToDark')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="header-more-item"
                      onClick={() => {
                        setIsHeaderMenuOpen(false);
                        handleCloudUpload();
                      }}
                    >
                      <CloudUpload size={16} />
                      <span>{t('backupToCloud')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="header-more-item"
                      onClick={() => {
                        setIsHeaderMenuOpen(false);
                        handleCloudDownload();
                      }}
                    >
                      <CloudDownload size={16} />
                      <span>{t('restoreFromCloud')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="header-more-item"
                      data-testid="guide-btn"
                      onClick={() => {
                        setIsHeaderMenuOpen(false);
                        openGuide();
                      }}
                    >
                      <HelpCircle size={16} />
                      <span>{t('userGuide')}</span>
                    </button>
                    <div className="header-more-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      className={`header-more-item danger${isLoggingOut ? ' confirm-mode' : ''}`}
                      data-testid="header-logout-btn"
                      onClick={() => {
                        if (isLoggingOut) {
                          handleLogout();
                          setIsLoggingOut(false);
                          setIsHeaderMenuOpen(false);
                        } else {
                          setIsLoggingOut(true);
                          setTimeout(() => setIsLoggingOut(false), 3000);
                        }
                      }}
                    >
                      <LogOut size={16} />
                      <span>{isLoggingOut ? t('confirmLogout') : t('logoutAccount')}</span>
                    </button>
                  </div>
                )}
              </div>
              {activeTab === 'assets' && (
                <button
                  type="button"
                  className="action-btn header-add-btn"
                  data-testid="header-add-btn"
                  title={t('addNewAsset')}
                  aria-label={t('addNewAsset')}
                  onClick={async () => {
                    if (await requireAuth()) setIsModalOpen(true);
                  }}
                >
                  <Plus size={18} />
                </button>
              )}
            </div>
          </div>

          <div className="balance-section balance-hero-card">
            <div className="balance-hero-top">
              <div className="balance-hero-label-group">
                <p className="balance-label">{t('totalBalance')}</p>
                <button
                  type="button"
                  className="privacy-eye-btn"
                  onClick={() => setHideValues(!hideValues)}
                  data-testid="privacy-toggle"
                  aria-label={hideValues ? 'Show values' : 'Hide values'}
                >
                  {hideValues ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {totalRealizedGainTWD !== null && (
                <span className="balance-realized-pill">
                  {t('realized')}{' '}
                  <span className={`realized-amount ${totalRealizedGainTWD >= 0 ? 'positive' : 'negative'}`}>
                    {hideValues
                      ? '****'
                      : `${totalRealizedGainTWD >= 0 ? '+' : '-'}$${Math.abs(totalRealizedGainTWD).toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                  </span>
                </span>
              )}
            </div>

            <div className="balance-hero-main">
              <h1 className={`balance-amount${balanceFlash ? ` balance-flash-${balanceFlash}` : ''}`} data-testid="total-balance">
                {displayValue(totalBalance, '$')}
              </h1>
              <div className="balance-stat">
                <span className={`stat-value ${Number(balanceChange) >= 0 ? 'positive' : 'negative'}`}>
                  {displayValue(Math.abs(Number(balanceChange)), Number(balanceChange) >= 0 ? '+$' : '-$')} ({Number(balanceChange) >= 0 ? '+' : ''}{balanceChangePercent}%)
                </span>
                <span className="stat-label">{t('totalProfit')}</span>
                {exchangeRate > 1 && (
                  <span className="balance-fx-chip">USD/TWD {exchangeRate.toFixed(2)}</span>
                )}
              </div>
              {portfolioDailyPnl.hasData && (
                <div className="balance-daily-pnl" data-testid="daily-pnl-row">
                  <span className="daily-pnl-label">{t('todayPnl')}</span>
                  <span
                    className={`daily-pnl-value ${
                      portfolioDailyPnl.amountTwd > 0.005
                        ? 'positive'
                        : portfolioDailyPnl.amountTwd < -0.005
                          ? 'negative'
                          : 'neutral'
                    }`}
                    data-testid="daily-pnl-value"
                  >
                    {displayValue(
                      Math.abs(portfolioDailyPnl.amountTwd),
                      portfolioDailyPnl.amountTwd >= 0 ? '+$' : '-$',
                    )}{' '}
                    ({portfolioDailyPnl.percent >= 0 ? '+' : ''}
                    {portfolioDailyPnl.percent.toFixed(2)}%)
                  </span>
                </div>
              )}
            </div>

            {activeTab === 'assets' && activeMarketStats.length > 0 && (
              <div className="balance-allocation-wrap">
                <div className="portfolio-alloc-bar" data-testid="portfolio-allocation-bar">
                  {activeMarketStats.filter(stat => stat.sharePct > 0).map(stat => {
                    const label = stat.market === 'TW' ? t('marketChipTW') : stat.market === 'US' ? t('marketChipUS') : t('marketChipCrypto');
                    return (
                      <button
                        key={stat.market}
                        type="button"
                        className={`alloc-segment market-${stat.market.toLowerCase()}${marketFilter && marketFilter !== stat.market ? ' dimmed' : ''}`}
                        style={{ width: `${stat.sharePct}%` }}
                        data-testid={`alloc-segment-${stat.market}`}
                        title={`${label} ${formatWeightPct(stat.sharePct)}`}
                        aria-label={`${label} ${formatWeightPct(stat.sharePct)}`}
                        onClick={() => setMarketFilter(prev => prev === stat.market ? null : stat.market)}
                      />
                    );
                  })}
                </div>
                <div
                  className="market-filter-chips"
                  style={{ '--chip-cols': activeMarketStats.length + 1 } as React.CSSProperties}
                >
                  <button
                    type="button"
                    className={`market-chip${marketFilter === null ? ' active' : ''}`}
                    data-testid="market-chip-all"
                    aria-pressed={marketFilter === null}
                    onClick={() => setMarketFilter(null)}
                  >
                    <span className="market-chip-label">{t('allMarkets')}</span>
                    <span className="market-chip-weight">100%</span>
                    <span className={`market-chip-pnl ${Number(balanceChange) >= 0 ? 'positive' : 'negative'}`}>
                      {Number(balanceChange) >= 0 ? '+' : ''}{balanceChangePercent}%
                    </span>
                  </button>
                  {activeMarketStats.map(stat => {
                    const label = stat.market === 'TW' ? t('marketChipTW') : stat.market === 'US' ? t('marketChipUS') : t('marketChipCrypto');
                    return (
                      <button
                        key={stat.market}
                        type="button"
                        className={`market-chip market-${stat.market.toLowerCase()}${marketFilter === stat.market ? ' active' : ''}`}
                        data-testid={`market-chip-${stat.market}`}
                        aria-pressed={marketFilter === stat.market}
                        onClick={() => setMarketFilter(prev => prev === stat.market ? null : stat.market)}
                      >
                        <span className="market-chip-label">
                          <span className={`market-dot market-${stat.market.toLowerCase()}`} aria-hidden="true" />
                          <span>{label}</span>
                        </span>
                        <span className="market-chip-weight">{formatWeightPct(stat.sharePct)}</span>
                        <span className={`market-chip-pnl ${stat.profitPercent >= 0 ? 'positive' : 'negative'}`}>
                          {stat.profitPercent >= 0 ? '+' : ''}{stat.profitPercent.toFixed(1)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </header>
      )}

      {/* First-time user banner — shows only on empty portfolio, dismissed with ✕ */}
      {!guideBannerDismissed && (mergedAssets?.length ?? 0) === 0 && hasInitialRefreshed && (
        <div data-testid="guide-banner" style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          background: 'rgba(var(--primary-rgb), 0.1)', border: '1px solid rgba(var(--primary-rgb), 0.25)',
          borderRadius: '12px', padding: '0.75rem 1rem', margin: '0.75rem 0',
          fontSize: '0.875rem', color: 'var(--text-main)',
        }}>
          <span>👋 {t('guideBannerWelcome')}&nbsp;
            <button onClick={openGuide} style={{ background: 'none', border: 'none', color: 'var(--primary)', cursor: 'pointer', padding: 0, fontSize: 'inherit', textDecoration: 'underline', boxShadow: 'none' }}>
              {t('guideBannerLink')}
            </button>
          </span>
          <button
            onClick={() => {
              setGuideBannerDismissed(true);
              try { localStorage.setItem(GUIDE_BANNER_KEY, 'true'); } catch { /* private browsing */ }
            }}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '1.1rem', lineHeight: 1, padding: '0 0 0 0.5rem', boxShadow: 'none' }}
            aria-label="dismiss"
          >✕</button>
        </div>
      )}

      {/* Conditional Rendering based on Tab */}
      {
        activeTab === 'assets' && (
          <>
            {/* Assets List */}
            <section className="assets-section animate-fade-in" style={{ animationDelay: '0.1s' }}>
              <div className="section-header assets-section-header">
                <h2 className="assets-section-title">
                  <span>{t('yourAssets')}</span>
                  {filteredSortedAssets.length > 0 && (
                    <span className="assets-count-badge">{filteredSortedAssets.length}</span>
                  )}
                </h2>
                {weightedAssets.length > 0 && (
                  <div className="asset-sort-bar" role="group" aria-label="Sort holdings">
                    {([
                      { mode: 'weight', label: t('sortByWeight') },
                      { mode: 'profitPct', label: t('sortByReturn') },
                      { mode: 'profitValue', label: t('sortByPnl') },
                      { mode: 'dayChangePct', label: t('sortByToday') },
                    ] as const).map(opt => (
                      <button
                        key={opt.mode}
                        type="button"
                        className={`sort-pill${assetSortMode === opt.mode ? ' active' : ''}`}
                        data-testid={`asset-sort-${opt.mode}`}
                        aria-pressed={assetSortMode === opt.mode}
                        onClick={() => setAssetSortMode(opt.mode)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="assets-list">
                {filteredSortedAssets.map((asset) => {
                  const extQuote = asset.market === 'US'
                    ? extendedQuotes[asset.symbol.trim().toUpperCase()]
                    : undefined;
                  return (
                  <div
                    key={asset.symbol}
                    data-symbol={asset.symbol}
                    className={`asset-item market-${asset.market.toLowerCase()} ${expandedSymbol === asset.symbol ? 'expanded' : ''}`}
                    onClick={() => setExpandedSymbol(expandedSymbol === asset.symbol ? null : asset.symbol)}
                  >
                    <div className="asset-summary broker-row">
                      <div className="broker-row-main">
                        <div className="asset-icon">
                          <AssetLogo
                            symbol={asset.symbol}
                            market={asset.market}
                            fallbackIcon={asset.market === 'TW' ? <TrendingUp size={20} /> : asset.market === 'US' ? <TrendingUp size={20} /> : <Wallet size={20} />}
                          />
                        </div>
                        <div className="asset-info">
                          <div className="asset-title-line">
                            <span className="asset-symbol-primary">{asset.symbol}</span>
                            <span
                              className={`asset-weight-pill market-${asset.market.toLowerCase()}`}
                              data-testid={`asset-weight-${asset.symbol}`}
                              title={t('portfolioWeight')}
                            >
                              {formatWeightPct(asset.weightPct)}
                            </span>
                            {asset.items.some(i => i.source === 'pionex' || i.source === 'bitopro') && (
                              <span
                                className="source-badge"
                                title={asset.items.some(i => i.source === 'pionex') && asset.items.some(i => i.source === 'bitopro')
                                  ? `${t('pionex')} & ${t('bitopro')}`
                                  : asset.items.find(i => i.source === 'pionex') ? t('pionex') : t('bitopro')}
                              >
                                {asset.items.find(i => i.source === 'pionex') ? 'P' : 'B'}
                              </span>
                            )}
                          </div>
                          <p className="asset-name">{asset.name}</p>
                        </div>
                        <div className="asset-market">
                          <p className={`asset-price${assetFlashMap[asset.symbol] ? ` flash-${assetFlashMap[asset.symbol]}` : ''}`}>
                            {displayValue(asset.totalValue, '$')}
                            <span className="currency-unit"> {asset.market === 'TW' ? 'TWD' : 'USD'}</span>
                          </p>
                          <span className={`asset-profit-inline ${asset.profitPercent >= 0 ? 'positive' : 'negative'}`}>
                            {displayValue(Math.abs(asset.profit), asset.profit >= 0 ? '+$' : '-$')} ({asset.profitPercent >= 0 ? '+' : ''}{asset.profitPercent.toFixed(1)}%)
                          </span>
                        </div>
                      </div>

                      <div className={`broker-row-quote${extQuote ? ' has-ext-quote' : ''}`}>
                        <div className="broker-row-quote-main">
                          <button
                            type="button"
                            className="market-per-unit clickable"
                            data-testid={`open-terminal-price-${asset.symbol}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openInTerminal(asset.symbol);
                            }}
                            title={t('openInTerminal')}
                          >
                            <CandlestickChart size={12} />
                            <span>
                              ${(asset.currentPrice || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                            </span>
                            <span className="unit-suffix">{t('perUnit')}</span>
                          </button>
                          {asset.hasDayChange && asset.dayChange !== null && asset.dayChangePct !== null && (
                            <span
                              className={`asset-day-pnl ${
                                asset.dayChange > 0.0001 ? 'positive' : asset.dayChange < -0.0001 ? 'negative' : 'neutral'
                              }`}
                              data-testid={`asset-day-pnl-${asset.symbol}`}
                            >
                              <span className="asset-day-pnl-label">{t('todayPnl')}</span>{' '}
                              {displayValue(Math.abs(asset.dayChange), asset.dayChange >= 0 ? '+$' : '-$')} (
                              {asset.dayChangePct >= 0 ? '+' : ''}{asset.dayChangePct.toFixed(2)}%)
                            </span>
                          )}
                        </div>
                        {extQuote && (() => {
                          const isUp = extQuote.changePercent > 0;
                          const isDown = extQuote.changePercent < 0;
                          return (
                            <p
                              className="asset-ext-quote"
                              data-testid={`asset-ext-quote-${asset.symbol}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openInTerminal(asset.symbol);
                              }}
                              title={t('openInTerminal')}
                            >
                              <span className={`ext-session-icon ${extQuote.session}`} aria-hidden="true">
                                {extQuote.session === 'pre'
                                  ? <Sun size={11} />
                                  : extQuote.session === 'overnight'
                                    ? <Moon size={11} fill="currentColor" />
                                    : <Moon size={11} />}
                              </span>
                              <span>
                                {extQuote.session === 'pre'
                                  ? t('preMarket')
                                  : extQuote.session === 'overnight'
                                    ? t('overnightMarket')
                                    : t('afterHours')}
                              </span>
                              <span className="ext-price">
                                ${extQuote.price.toLocaleString(undefined, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </span>
                              <span className={`ext-delta ${isUp ? 'positive' : isDown ? 'negative' : ''}`}>
                                ({isUp ? '+' : ''}{extQuote.changePercent.toFixed(2)}%)
                              </span>
                            </p>
                          );
                        })()}
                      </div>

                      <div className="asset-weight-track" aria-hidden="true">
                        <div
                          className={`asset-weight-fill market-${asset.market.toLowerCase()}`}
                          style={{ width: `${asset.weightPct > 0 ? Math.max(1.5, Math.min(100, asset.weightPct)) : 0}%` }}
                        />
                      </div>
                    </div>

                    {expandedSymbol === asset.symbol && (
                      <div className="asset-details-expanded animate-slide-down" onClick={(e) => e.stopPropagation()}>
                        <div className={`position-summary${asset.market !== 'TW' ? ' has-twd' : ''}`}>
                          <div className="summary-stat">
                            <span className="label">{t('totalQuantity')}</span>
                            <span className="value">{displayValue(asset.quantity)}</span>
                          </div>
                          <div className="summary-stat">
                            <span className="label">{t('avgCost')}</span>
                            <span className="value">
                              {displayValue(asset.cost, '$')}
                            </span>
                          </div>
                          <div className="summary-stat">
                            <span className="label">{t('totalCost')}</span>
                            <span className="value">
                              {displayValue(asset.totalCostBasis, '$')}
                            </span>
                          </div>
                          {asset.market !== 'TW' && (
                            <div className="summary-stat">
                              <span className="label">{t('twdEquivalent')}</span>
                              <span className="value">
                                {hideValues ? '****' : `$${asset.valueTwd.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                              </span>
                            </div>
                          )}
                          {asset.hasDayChange && asset.dayChange !== null && asset.dayChangePct !== null && (
                            <div className="summary-stat">
                              <span className="label">{t('todayPnl')}</span>
                              <span
                                className={`value daily-pnl-value ${
                                  asset.dayChange > 0.0001 ? 'positive' : asset.dayChange < -0.0001 ? 'negative' : 'neutral'
                                }`}
                              >
                                {displayValue(Math.abs(asset.dayChange), asset.dayChange >= 0 ? '+$' : '-$')} (
                                {asset.dayChangePct >= 0 ? '+' : ''}{asset.dayChangePct.toFixed(2)}%)
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="expanded-action-row">
                          <button
                            type="button"
                            className="open-terminal-btn"
                            data-testid={`open-terminal-${asset.symbol}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openInTerminal(asset.symbol);
                            }}
                          >
                            <CandlestickChart size={16} />
                            <span>{t('openInTerminal')}</span>
                          </button>
                          <button
                            type="button"
                            className="drawer-sell-btn"
                            data-testid={`sell-symbol-${asset.symbol}`}
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (!(await requireAuth())) return;
                              setSellingAsset(asset.items[0]);
                              setSellModalScope(asset.items.length > 1 ? 'all' : 'single');
                              setIsSellModalOpen(true);
                            }}
                          >
                            <span>{t('sellStockAction')}</span>
                          </button>
                          <button
                            type="button"
                            className={`delete-item-btn drawer-delete-btn ${deletingSymbol === asset.symbol ? 'confirm-mode' : ''}`}
                            data-testid={`delete-symbol-${asset.symbol}`}
                            title={deletingSymbol === asset.symbol ? t('confirmDeletion') : t('deleteAsset')}
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (!(await requireAuth())) return;
                              if (deletingSymbol === asset.symbol) {
                                handleDeleteSymbol(asset.symbol);
                              } else {
                                setDeletingSymbol(asset.symbol);
                                setTimeout(() => {
                                  setDeletingSymbol(current => current === asset.symbol ? null : current);
                                }, 3000);
                              }
                            }}
                          >
                            <Trash2 size={15} />
                            <span className="confirm-text">{deletingSymbol === asset.symbol ? t('confirm') : t('deleteAsset')}</span>
                          </button>
                        </div>

                        <div className="records-list">
                          <p className="records-header">{t('individualRecords')}</p>
                          {asset.items.map((item: any, idx: number) => (

                            <div key={item.id || idx} className="record-item">
                              <div className="record-info">
                                <span className="record-qty">{displayValue(item.quantity)} {t('units')}</span>
                                <span className="record-cost"> {t('at')} {displayValue(item.cost, '$')}</span>
                                <span className="record-source"> ({item.source === 'manual' ? t('manual') : t(item.source as any)})</span>
                                <span className="record-purchase-date"> · {item.purchaseDate ? new Date(item.purchaseDate).toLocaleDateString() : '—'}</span>
                                {item.purchaseDate && item.purchaseDate > 0 && (
                                  <span className="record-holding-days"> · {t('holdingDays')}: {Math.floor((Date.now() - item.purchaseDate) / 86400000)} 天</span>
                                )}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <button
                                  className="edit-item-btn"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingAsset(item);
                                    setIsEditModalOpen(true);
                                  }}
                                  title={t('editAsset')}
                                >
                                  <Pencil size={16} />
                                </button>
                                <button
                                  className="sell-item-btn"
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    if (!(await requireAuth())) return;
                                    setSellingAsset(item);
                                    setSellModalScope('single');
                                    setIsSellModalOpen(true);
                                  }}
                                  title={t('sellPosition')}
                                >
                                  {t('sellBtn')}
                                </button>
                                <button
                                  className={`record-delete-btn ${deletingRecordId === item.id ? 'confirm-mode' : ''}`}
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    if (!(await requireAuth())) return;
                                    if (deletingRecordId === item.id) {
                                      if (item.id) handleDeleteAsset(item.id);
                                      setDeletingRecordId(null);
                                    } else {
                                      setDeletingRecordId(item.id || null);
                                      setTimeout(() => {
                                        setDeletingRecordId(curr => curr === item.id ? null : curr);
                                      }, 3000);
                                    }
                                  }}
                                  title={deletingRecordId === item.id ? t('confirmDeletion') : t('deleteRecord')}
                                >
                                  {deletingRecordId === item.id ? (
                                    <span className="confirm-text-small">{t('confirm')}</span>
                                  ) : (
                                    <span style={{ fontSize: '18px', color: 'currentColor', fontWeight: 'bold' }}>✕</span>
                                  )}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>

                        {(() => {
                          const symbolSells = sellsBySymbol.get(asset.symbol) ?? [];
                          return (
                            <div className="sell-history-section">
                              <p className="records-header">{t('sellHistory')}</p>
                              {symbolSells.length === 0 ? (
                                <p className="sell-history-empty">{t('noSellHistory')}</p>
                              ) : (
                                symbolSells.sort((a, b) => b.sellDate - a.sellDate).map(sr => (
                                  <div key={sr.id ?? sr.recordId} className="sell-history-entry">
                                    <div className="sell-history-item">
                                      <span className="sell-history-date">{new Date(sr.sellDate).toLocaleDateString()}</span>
                                      <span className="sell-history-detail">{t('soldAction')} {sr.soldQuantity} {t('shares')} @ ${sr.sellPrice}</span>
                                      <span className={`sell-history-gain ${sr.realizedGain >= 0 ? 'positive' : 'negative'}`}>
                                        → {t('realized')} {sr.realizedGain >= 0 ? '+' : ''}{(sr.realizedGainTWD ?? sr.realizedGain).toLocaleString(undefined, { maximumFractionDigits: 0 })} {sr.market === 'TW' ? 'TWD' : 'TWD≈'}
                                      </span>
                                    </div>
                                    {sr.reconciliation && (
                                      <details className="sell-reconciliation-details" onClick={(e) => e.stopPropagation()}>
                                        <summary>
                                          {t('reconciliationDetailsToggle').replace('{n}', String(sr.reconciliation.allocations.length))}
                                        </summary>
                                        <div className="sell-reconciliation-meta">
                                          <span>#{sr.reconciliation.reference}</span>
                                          <span>{sr.reconciliation.mode === 'deduct' ? t('reconciliationDeduct') : t('reconciliationRecordOnly')}</span>
                                          <span>{t('reconciliationSaleBasis')}: {sr.reconciliation.confirmedBasis.toLocaleString()}</span>
                                          {sr.reconciliation.estimatedBasis !== undefined && (
                                            <span>{t('reconciliationEstimatedBasis')}: {sr.reconciliation.estimatedBasis.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                                          )}
                                          {sr.reconciliation.tax ? (
                                            <span>{t('reconciliationTax')}: {sr.reconciliation.tax.toLocaleString()}</span>
                                          ) : null}
                                        </div>
                                        <div className="sell-reconciliation-allocs">
                                          {sr.reconciliation.allocations.map((alloc) => (
                                            <div key={alloc.assetId} className="sell-reconciliation-alloc-row">
                                              <span>{(alloc.originalPurchaseDate ?? alloc.originalPoolAsOfDate) ? new Date(alloc.originalPurchaseDate ?? alloc.originalPoolAsOfDate!).toLocaleDateString() : t('reconciliationUnknownDate')}</span>
                                              <span>{alloc.originalQuantity} → {alloc.newQuantity <= 1e-8 ? t('reconciliationDeletedTag') : alloc.newQuantity}</span>
                                              <span>{alloc.originalCost.toLocaleString(undefined, { maximumFractionDigits: 2 })} → {alloc.newQuantity <= 1e-8 ? '—' : alloc.newCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                                            </div>
                                          ))}
                                        </div>
                                      </details>
                                    )}
                                  </div>
                                ))
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                  );
                })}
                {assets?.length === 0 && (
                  <div className="empty-state" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                    <p>{t('noAssets')}</p>
                    <p style={{ marginTop: '8px', fontSize: '0.8rem' }}>
                      <button onClick={openGuide} data-testid="guide-hint" style={{ background: 'none', border: 'none', color: 'var(--primary)', cursor: 'pointer', fontSize: 'inherit', padding: 0, textDecoration: 'underline', boxShadow: 'none' }}>
                        {t('guideHint')}
                      </button>
                    </p>
                  </div>
                )}
              </div>

              {/* Closed Positions */}
              {(() => {
                const activeSymbols = new Set(mergedAssets.map(a => a.symbol));
                const closedSymbols = [...new Set((sellRecords ?? []).map(r => r.symbol))].filter(sym => !activeSymbols.has(sym));
                if (closedSymbols.length === 0) return null;
                return (
                  <div className="closed-positions-section">
                    <p className="section-sub-header">{t('closedPositions')}</p>
                    {closedSymbols.map(sym => {
                      const records = (sellsBySymbol.get(sym) ?? []).slice().sort((a, b) => b.sellDate - a.sellDate);
                      const firstName = records[0]?.name ?? sym;
                      const [closedExpanded, setClosedExpanded] = [expandedSymbol === `closed:${sym}`, (v: boolean) => setExpandedSymbol(v ? `closed:${sym}` : null)];
                      return (
                        <div key={sym} className="asset-item closed-position" onClick={() => setClosedExpanded(!closedExpanded)}>
                          <div className="asset-summary">
                            <div className="asset-info">
                              <p className="asset-name">{firstName}</p>
                              <p className="asset-symbol">{sym} · {t('fullySold')}</p>
                            </div>
                            <ChevronRight size={20} className={`expand-chevron ${closedExpanded ? 'rotated' : ''}`} />
                          </div>
                          {closedExpanded && (
                            <div className="asset-details-expanded animate-slide-down">
                              <div className="sell-history-section">
                                {records.map(sr => (
                                  <div key={sr.id ?? sr.recordId} className="sell-history-entry">
                                    <div className="sell-history-item">
                                      <span className="sell-history-date">{new Date(sr.sellDate).toLocaleDateString()}</span>
                                      <span className="sell-history-detail">{t('soldAction')} {sr.soldQuantity} {t('shares')} @ ${sr.sellPrice}</span>
                                      <span className={`sell-history-gain ${sr.realizedGain >= 0 ? 'positive' : 'negative'}`}>
                                        → {t('realized')} {sr.realizedGain >= 0 ? '+' : ''}{(sr.realizedGainTWD ?? sr.realizedGain).toLocaleString(undefined, { maximumFractionDigits: 0 })} TWD
                                      </span>
                                    </div>
                                    {sr.reconciliation && (
                                      <details className="sell-reconciliation-details" onClick={(e) => e.stopPropagation()}>
                                        <summary>
                                          {t('reconciliationDetailsToggle').replace('{n}', String(sr.reconciliation.allocations.length))}
                                        </summary>
                                        <div className="sell-reconciliation-meta">
                                          <span>#{sr.reconciliation.reference}</span>
                                          <span>{sr.reconciliation.mode === 'deduct' ? t('reconciliationDeduct') : t('reconciliationRecordOnly')}</span>
                                          <span>{t('reconciliationSaleBasis')}: {sr.reconciliation.confirmedBasis.toLocaleString()}</span>
                                          {sr.reconciliation.estimatedBasis !== undefined && (
                                            <span>{t('reconciliationEstimatedBasis')}: {sr.reconciliation.estimatedBasis.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                                          )}
                                          {sr.reconciliation.tax ? (
                                            <span>{t('reconciliationTax')}: {sr.reconciliation.tax.toLocaleString()}</span>
                                          ) : null}
                                        </div>
                                        <div className="sell-reconciliation-allocs">
                                          {sr.reconciliation.allocations.map((alloc) => (
                                            <div key={alloc.assetId} className="sell-reconciliation-alloc-row">
                                              <span>{(alloc.originalPurchaseDate ?? alloc.originalPoolAsOfDate) ? new Date(alloc.originalPurchaseDate ?? alloc.originalPoolAsOfDate!).toLocaleDateString() : t('reconciliationUnknownDate')}</span>
                                              <span>{alloc.originalQuantity} → {alloc.newQuantity <= 1e-8 ? t('reconciliationDeletedTag') : alloc.newQuantity}</span>
                                              <span>{alloc.originalCost.toLocaleString(undefined, { maximumFractionDigits: 2 })} → {alloc.newQuantity <= 1e-8 ? '—' : alloc.newCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                                            </div>
                                          ))}
                                        </div>
                                      </details>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </section>
          </>
        )
      }

      {
        activeTab === 'settings' && (
          <section className="settings-view animate-fade-in">
            <div className="card settings-container" style={{ marginBottom: '1rem' }}>
              <div className="settings-theme-row" data-testid="settings-theme-toggle">
                <span className="settings-theme-label">{t('themeLabel')}</span>
                <div className="settings-theme-pills" role="group" aria-label={t('themeLabel')}>
                  <button
                    type="button"
                    className={`settings-theme-pill${appTheme === 'dark' ? ' active' : ''}`}
                    aria-pressed={appTheme === 'dark'}
                    data-testid="settings-theme-dark"
                    onClick={() => setAppTheme('dark')}
                  >
                    <Moon size={14} />
                    <span>{t('themeWarmDark')}</span>
                  </button>
                  <button
                    type="button"
                    className={`settings-theme-pill${appTheme === 'light' ? ' active' : ''}`}
                    aria-pressed={appTheme === 'light'}
                    data-testid="settings-theme-light"
                    onClick={() => setAppTheme('light')}
                  >
                    <Sun size={14} />
                    <span>{t('themeWarmPaper')}</span>
                  </button>
                </div>
              </div>
              <button onClick={openGuide} data-testid="settings-guide-link" className="settings-guide-btn">
                <HelpCircle size={18} />
                {t('userGuide')}
              </button>
            </div>
            <div className="card settings-container">
              <h2 className="view-title">{t('exchanges')}</h2>
              <div className="exchange-list">
                {exchangeConfigs?.map(config => (
                  <div key={config.id} className="exchange-config-card">
                    <div className="exchange-info">
                      <p className="exchange-name">{t(config.exchangeName as any)}</p>
                      <p className="exchange-sync-time">
                        {t('lastSynced')}: {config.lastSynced ? new Date(config.lastSynced).toLocaleString() : t('never')}
                      </p>
                      {config.lastError && (
                        <p className="exchange-sync-error" style={{ color: 'var(--accent)', fontSize: '0.8rem', marginTop: '4px' }}>
                          ⚠️ {config.lastError}
                        </p>
                      )}
                      {exchangeTotals[config.exchangeName] > 0 && (
                        <p className="exchange-balance-total">
                          {displayValue(exchangeTotals[config.exchangeName], '$')} TWD
                        </p>
                      )}
                    </div>
                    <div className="exchange-actions">
                      <button
                        className="inline-sync-btn"
                        onClick={() => handleSyncSingleExchange(config)}
                        title={t('syncExchange')}
                        disabled={isRefreshing || syncingExchangeId !== null}
                      >
                        <RefreshCw size={18} className={syncingExchangeId === config.id ? 'spin' : ''} />
                      </button>
                      <button
                        className="inline-delete-btn"
                        onClick={() => {
                          if (config.id !== undefined && window.confirm(t('confirmDeleteExchange'))) {
                            exchangeService.deleteExchange(config.id, config.exchangeName);
                          }
                        }}
                        disabled={isRefreshing || syncingExchangeId !== null}
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="add-exchange-form card-sub">
                <h3>{t('addExchange')}</h3>
                <p className="tip">{t('readOnlyTip')}</p>
                <form onSubmit={async (e) => {
                  e.preventDefault();
                  const formData = new FormData(e.currentTarget);
                  const name = formData.get('exchangeName') as 'pionex' | 'bitopro';
                  const key = formData.get('apiKey') as string;
                  const secret = formData.get('apiSecret') as string;

                  if (name && key && secret) {
                    await db.exchangeConfigs.add({
                      exchangeName: name,
                      apiKey: key,
                      apiSecret: secret
                    });
                    (e.target as HTMLFormElement).reset();
                  }
                }}>
                  <select name="exchangeName" className="settings-select" required>
                    <option value="pionex">{t('pionex')}</option>
                    <option value="bitopro">{t('bitopro')}</option>
                  </select>
                  <input name="apiKey" type="text" placeholder={t('apiKey')} className="settings-input" required />
                  <input name="apiSecret" type="password" placeholder={t('apiSecret')} className="settings-input" required />
                  <button type="submit" className="settings-save-btn">{t('addExchange')}</button>
                </form>
              </div>
            </div>
          </section>
        )
      }
      {
        activeTab === 'trend' && (
          <section className="trend-view animate-fade-in">
            <div className="card trend-container">
              <div className="trend-header">
                <h2 className="view-title">{t('assetTrend')}</h2>
                <div className="trend-controls">
                  <div className="range-selector">
                    {(['1W', '1M', '3M', '1Y', 'MAX'] as const).map(r => (
                      <button
                        key={r}
                        className={`range-btn ${trendRange === r ? 'active' : ''}`}
                        aria-pressed={trendRange === r}
                        onClick={() => setTrendRange(r)}
                      >
                        {t(TREND_RANGE_LABEL_KEYS[r])}
                      </button>
                    ))}
                  </div>
                  <div className="mode-toggle">
                    <button
                      className={`mode-btn ${trendMode === 'value' ? 'active' : ''}`}
                      aria-pressed={trendMode === 'value'}
                      onClick={() => setTrendMode('value')}
                    >
                      {t('total')}
                    </button>
                    <button
                      className={`mode-btn ${trendMode === 'percent' ? 'active' : ''}`}
                      aria-pressed={trendMode === 'percent'}
                      onClick={() => setTrendMode('percent')}
                    >
                      {t('assetChangePercent')}
                    </button>
                  </div>
                </div>
              </div>

              <ErrorBoundary
                variant="panel"
                language={language}
                resetKeys={[activeTab, trendMode, trendRange]}
              >
                <Suspense fallback={<div className="tab-lazy-loading" role="status" aria-label="Loading"><div className="spinner" /></div>}>
                  <TrendChart
                    data={filteredHistory}
                    darkMode={appTheme === 'dark'}
                    mode={trendMode}
                    language={language}
                    hideValues={hideValues}
                  />

                  <AnnualHeatmap
                    data={history ?? []}
                    language={language}
                    hideValues={hideValues}
                    selectedDate={selectedHeatmapDate}
                    onSelectDate={handleSelectHeatmapDate}
                  />
                </Suspense>
              </ErrorBoundary>

              {(() => {
                const baseDisplayedHistory = filteredHistory.slice().reverse().slice(0, 15);
                const selectedMissingRecord = selectedHeatmapDate && !baseDisplayedHistory.some(h => h.date === selectedHeatmapDate)
                  ? [...(history ?? [])].reverse().find(h => h.date === selectedHeatmapDate)
                  : undefined;
                const displayedHistory = selectedMissingRecord
                  ? [selectedMissingRecord, ...baseDisplayedHistory]
                  : baseDisplayedHistory;

                if (displayedHistory.length === 0) return null;

                return (
                  <div className="recent-history-list">
                    <div className="recent-history-header">
                      <h3>{t('recentHistory')}</h3>
                      {selectedHeatmapDate && (
                        <div className="heatmap-selection-controls">
                          <span className="heatmap-selected-badge">{selectedHeatmapDate}</span>
                          <button
                            type="button"
                            className="heatmap-clear-btn"
                            data-testid="heatmap-clear-selection"
                            onClick={() => setSelectedHeatmapDate(null)}
                          >
                            {t('heatmapClearSelection')}
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="history-table-header">
                      <span>{t('date')}</span>
                      <span>{t('value')}</span>
                      <span>{t('change')}</span>
                    </div>
                    {displayedHistory.map((record, idx) => {
                      // Find previous record in full history to calculate change
                      const fullIndex = history?.findIndex(h => (record.id !== undefined ? h.id === record.id : h.date === record.date)) ?? -1;
                      const prevRecord = fullIndex > 0 ? history?.[fullIndex - 1] : null;
                      const isHighlighted = selectedHeatmapDate === record.date;

                      const change = prevRecord?.currency === record.currency
                        ? record.totalValue - prevRecord.totalValue
                        : null;
                      const changePercent = change !== null && prevRecord && prevRecord.totalValue > 0
                        ? (change / prevRecord.totalValue * 100).toFixed(1)
                        : null;

                      return (
                        <div
                          key={record.id ?? `${record.date}-${idx}`}
                          className={`history-item-container${isHighlighted ? ' highlighted' : ''}`}
                          data-history-date={record.date}
                          data-highlighted={isHighlighted ? 'true' : undefined}
                        >
                          <div className="history-row">
                            <span className="history-date">{record.date}</span>
                            <span className="history-value">{displayValue(record.totalValue, `${record.currency} `)}</span>
                            <span className={`history-change ${change === null ? 'neutral' : change >= 0 ? 'positive' : 'negative'}`}>
                              {change === null
                                ? prevRecord ? t('historyChangeUnavailable') : '—'
                                : hideValues
                                  ? '****'
                                  : `${record.currency} ${change > 0 ? '+' : ''}${change.toLocaleString()}${changePercent === null ? '' : ` (${changePercent}%)`}`}
                            </span>
                          </div>

                          <div className="history-note-section">
                            {isEditingNote === record.id ? (
                              <div className="note-edit-box">
                                <input
                                  autoFocus
                                  className="note-input"
                                  value={noteContent}
                                  onChange={(e) => setNoteContent(e.target.value)}
                                  placeholder={t('notePlaceholder')}
                                  onBlur={async () => {
                                    if (record.id) {
                                      await historyService.updateNote(record.id, noteContent);
                                    }
                                    setIsEditingNote(null);
                                  }}
                                  onKeyDown={async (e) => {
                                    if (e.key === 'Enter' && record.id) {
                                      await historyService.updateNote(record.id, noteContent);
                                      setIsEditingNote(null);
                                    }
                                  }}
                                />
                              </div>
                            ) : (
                              <div
                                className={`history-note ${!record.note ? 'empty' : ''}`}
                                onClick={() => {
                                  setIsEditingNote(record.id || null);
                                  setNoteContent(record.note || '');
                                }}
                              >
                                {record.note || `+ ${t('addNote')}`}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </section>
        )
      }

      {/* Watchlist / Terminal Tab */}
      {activeTab === 'terminal' && !isTerminalDetailOpen && (
        <ErrorBoundary
          variant="panel"
          language={language}
          resetKeys={[activeTab, isTerminalDetailOpen]}
          onBack={() => setActiveTab('assets')}
          backLabel={language === 'zh' ? '返回資產總覽' : 'Back to Assets'}
        >
          <WatchlistView
            holdings={terminalHoldings}
            language={language}
            onSelectSymbol={(sym) => {
              terminalEntrySourceRef.current = 'watchlist';
              setTerminalSymbol(sym);
              setIsTerminalDetailOpen(true);
            }}
            onLivePriceUpdate={handleTerminalLivePrice}
          />
        </ErrorBoundary>
      )}

      {activeTab === 'terminal' && isTerminalDetailOpen && (
        <ErrorBoundary
          variant="panel"
          language={language}
          resetKeys={[activeTab, isTerminalDetailOpen, terminalSymbol]}
          onBack={closeTerminalDetail}
          backLabel={language === 'zh' ? '返回' : 'Back'}
        >
          <Suspense fallback={<div className="tab-lazy-loading" role="status" aria-label="Loading"><div className="spinner" /></div>}>
            <TerminalView
              holdings={terminalHoldings}
              initialSymbol={terminalSymbol}
              language={language}
              hideValues={hideValues}
              appTheme={appTheme}
              onInitialSymbolConsumed={handleInitialSymbolConsumed}
              onClose={closeTerminalDetail}
              onTogglePrivacy={() => setHideValues((v) => !v)}
              onLivePriceUpdate={handleTerminalLivePrice}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Performance Tab */}
      {activeTab === 'performance' && (effectiveAssets ?? assets) && (
        <ErrorBoundary
          variant="panel"
          language={language}
          resetKeys={[activeTab]}
        >
          <Suspense fallback={<div className="tab-lazy-loading" role="status" aria-label="Loading"><div className="spinner" /></div>}>
            <PerformanceView
              assets={(effectiveAssets ?? assets)!}
              exchangeRate={exchangeRate}
              language={language}
              hideValues={hideValues}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Modal */}
      <AddAssetModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onAssetAdded={() => handleRefresh()}
        t={t}
      />

      <EditAssetModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        asset={editingAsset}
        t={t}
      />

      <SellAssetModal
        isOpen={isSellModalOpen}
        onClose={() => { setIsSellModalOpen(false); setSellingAsset(null); setSellModalScope('single'); }}
        asset={sellingAsset}
        defaultScope={sellModalScope}
        currentExchangeRate={exchangeRate}
        onSold={() => { setSyncStatus(t('sellSuccess')); setTimeout(() => setSyncStatus(""), 3000); }}
        language={language}
      />

      {/* Tab Bar (hidden in immersive Terminal detail mode) */}
      {!isImmersiveTerminal && (
        <nav className="tab-bar">
          <div data-testid="tab-assets" className={`tab-item ${activeTab === 'assets' ? 'active' : ''}`} onClick={() => setActiveTab('assets')}>
            <Wallet size={24} />
            <span className="tab-label">{t('assets')}</span>
          </div>
          <div
            data-testid="tab-terminal"
            className={`tab-item ${activeTab === 'terminal' ? 'active' : ''}`}
            onClick={() => {
              if (activeTab !== 'terminal') {
                previousTabRef.current = activeTab;
              }
              setIsTerminalDetailOpen(false);
              setActiveTab('terminal');
            }}
          >
            <CandlestickChart size={24} />
            <span className="tab-label">{t('terminal')}</span>
          </div>
          <div data-testid="tab-trend" className={`tab-item ${activeTab === 'trend' ? 'active' : ''}`} onClick={() => setActiveTab('trend')}>
            <TrendingUp size={24} />
            <span className="tab-label">{t('trend')}</span>
          </div>
          <div data-testid="tab-performance" className={`tab-item ${activeTab === 'performance' ? 'active' : ''}`} onClick={() => setActiveTab('performance')}>
            <BarChart2 size={24} />
            <span className="tab-label">{t('performance')}</span>
          </div>
          <div data-testid="tab-settings" className={`tab-item ${activeTab === 'settings' ? 'active' : ''}`} onClick={() => setActiveTab('settings')}>
            <GanttChartSquare size={24} />
            <span className="tab-label">{t('settings')}</span>
          </div>
        </nav>
      )}

      {/* Global Toast Notification - FORCE INLINE STYLES */}
      {
        syncStatus && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'fixed',
            top: '12%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            background: 'var(--popover-bg)',
            border: '1px solid rgba(var(--primary-rgb), 0.45)',
            boxShadow: 'var(--shadow-popover)',
            zIndex: 999999,
            padding: '12px 24px',
            fontSize: '1rem',
            fontWeight: 600,
            borderRadius: '20px',
            width: 'max-content',
            maxWidth: '90vw',
            textAlign: 'center',
            color: 'var(--text-main)',
            backdropFilter: 'blur(12px)',
            animation: 'simpleFadeIn 0.3s ease'
          }}>
            {syncStatus}
          </div>
        )
      }
    </div >
  );
}

export default App;
