import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  extractFirestoreErrorCode,
  isFirebaseConfigured,
  isFirestoreOfflineError,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import { authFetch } from './utils/authFetch';
import { buildEnterDemoUrl } from './utils/firebaseConfig';
import {
  addCloudWatchlistSymbol,
  createCloudAlert,
  deleteCloudAlert,
  loadCloudAlerts,
  loadCloudPortfolio,
  loadCloudPushSubscription,
  loadCloudWorkspace,
  saveCloudDisplaySettings,
  saveCloudMarketBrief,
  saveCloudPortfolioHoldings,
  saveCloudPushSubscription,
  saveCloudSymbolDrawings,
  saveCloudWatchlistUpdate,
  saveCloudWorkspaceMeta,
  saveFullCloudWorkspace,
  subscribeToAlerts,
  subscribeToPortfolioHoldings,
  subscribeToSymbolDrawings,
  subscribeToWorkspaceMeta,
  updateCloudAlert,
} from './services/cloudSync';
import { binanceWs } from './services/binanceWs';
import { okxWs } from './services/okxWs';
import {
  getQuote,
  getQuotesSnapshot,
  mergeQuotes,
  replaceQuotes,
  setQuote,
  subscribeQuoteUpdates,
} from './services/quoteStore';
import type {
  AlertDraft,
  AssetType,
  ChartDisplaySettings,
  CompareOverlayItem,
  DrawingToolId,
  EmaAlertCondition,
  EmaAlertSnapshot,
  GiphySearchItem,
  IndicatorKey,
  IndicatorSettings,
  MagnetMode,
  MarketBriefSettings,
  MarketPair,
  MobileTabId,
  OhlcBar,
  PortfolioHolding,
  PortfolioTransaction,
  PriceAlert,
  PushSubscriptionRecord,
  SaveStatus,
  SerializedDrawing,
  StockSearchResult,
  TickerQuote,
  TimeframeInterval,
  WatchlistFlagValue,
  WatchlistSectionKey,
  WorkspaceState,
} from './types/trading';
import {
  DEFAULT_EMA_ALERT_PERIOD,
  DEFAULT_EMA_ALERT_TIMEFRAME,
  DEFAULT_EMA_WITHIN_PCT,
  evaluatePriceAlertTrigger,
  formatAlertConditionLabel,
  formatEmaAlertHeadline,
  generateAlertId,
  isEmaAlert,
  loadLocalAlerts,
  MAX_ALERTS,
  mergeAlerts,
  reconcileRemoteAlerts,
  resolveAlertSource,
  saveLocalAlerts,
} from './utils/alerts';
import {
  ALERT_OUTLIER_DEVIATION_THRESHOLD,
  ALERT_SPOT_REJECTION_COOLDOWN_MS,
  computeRelativePriceDeviation,
  doesQuoteSymbolMatchAlert,
  isCronEmaCondition,
  needsFreshSpotConfirmation,
} from './utils/cronAlerts';
import { sanitizeMarketBriefSettings } from './utils/marketBrief';
import { resolveMobileChartDeclutterState } from './utils/mobileChart';
import {
  applyLivePriceToUtcDayQuote,
  formatPrice,
  formatSymbolDisplay,
  getUtcDayKey,
  inferPricePrecision,
  isDexSymbol,
  isKrakenSymbol,
  isKucoinSymbol,
  isStockSymbol,
  normalizeBinanceSymbol,
  type UtcDayOpenBaseline,
} from './utils/market';
import { showLocalPriceAlertNotification } from './utils/pwa';
import {
  addTransactionToHolding,
  areHoldingsEqual,
  deleteTransactionFromHolding,
  generateHoldingId,
  generateTransactionId,
  loadLocalPortfolio,
  matchPortfolioPositionForChart,
  MAX_PORTFOLIO_HOLDINGS,
  mergeHoldings,
  recalculateFromTransactions,
  reconcileRemotePortfolioHoldings,
  resolvePortfolioAutoWatchlistAdd,
  sanitizeHolding,
  sanitizeHoldingsList,
  sanitizeTransaction,
  saveLocalPortfolio,
  updateTransactionInHolding,
} from './utils/portfolio';
import {
  appendWatchlistSymbol,
  areDrawingsEqual,
  clearLocalMigrationKeys,
  hasUnmergedLocalDifferences,
  isLocalMergeDismissed,
  loadCompareOverlays,
  loadLocalWorkspace,
  markLocalMergeDismissed,
  mergeBootstrappedCloudWorkspace,
  mergeWorkspaces,
  normalizeWatchlistSymbol,
  reconcileRemoteWatchlist,
  reconcileRemoteWatchlistFlags,
  removeWatchlistSymbol,
  resolveRowDensity,
  resolveTickerFontSize,
  sanitizeDisplay,
  saveCompareOverlays,
  saveLocalWorkspace,
} from './utils/storage';
import {
  buildDemoMarketBriefPreview,
  buildExitDemoUrl,
  createDemoAlerts,
  createDemoChartDrawingsFromBars,
  createDemoCompareOverlays,
  createDemoEmaSnapshots,
  createDemoPairs,
  createDemoPortfolioHoldings,
  createDemoQuotes,
  createDemoStockMeta,
  createDemoWorkspace,
  isDefaultDemoModeEnv,
  isDemoMode,
} from './utils/demoMode';
import {
  COMPARE_OVERLAY_COLORS,
  inferRatioPricePrecision,
  isRatioSymbol,
  MAX_COMPARE_OVERLAYS,
} from './utils/ratio';
import {
  buildPinnedAiLevelDrawing,
  getAiTaLevelKey,
  hasMatchingHorizontalDrawing,
  type AiTaLevel,
  type KeyFactsTimeframe,
} from './utils/tickerDetails';
import type { CreateAlertInput } from './components/AlertsPanel';
import type { ChartAlertEditPatch } from './components/ChartAlertPopover';
import { ChartCanvas, type ChartCanvasHandle } from './components/ChartCanvas';
import { DrawingToolbar } from './components/DrawingToolbar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IndicatorMenu } from './components/IndicatorMenu';
import { MacroContextStrip } from './components/MacroContextStrip';
import { MobileBottomNav } from './components/MobileBottomNav';
import { OfflineIndicator } from './components/PWAInstallButton';
import type { ActiveBarsSummary, PlottedAiLevelsState } from './components/SymbolDetailsCard';
import { TopBar } from './components/TopBar';
import { WatchlistSidebar } from './components/WatchlistSidebar';

const AlertsPanel = React.lazy(() =>
  import('./components/AlertsPanel').then((m) => ({ default: m.AlertsPanel }))
);
const IndicatorSettingsModal = React.lazy(() =>
  import('./components/IndicatorSettingsModal').then((m) => ({
    default: m.IndicatorSettingsModal,
  }))
);
const PortfolioView = React.lazy(() =>
  import('./components/PortfolioView').then((m) => ({ default: m.PortfolioView }))
);
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const SymbolSearchModal = React.lazy(() =>
  import('./components/SymbolSearchModal').then((m) => ({ default: m.SymbolSearchModal }))
);

interface PendingMergePayload {
  workspace: WorkspaceState;
  portfolio: PortfolioHolding[];
}

function VinnieViewApp() {
  const isStaticDemo = useMemo(() => isDefaultDemoModeEnv(), []);
  const demoMode = useMemo(() => isDemoMode(), []);
  const demoQuotesSeededRef = useRef(false);
  if (demoMode && !demoQuotesSeededRef.current) {
    demoQuotesSeededRef.current = true;
    replaceQuotes(createDemoQuotes());
  }
  const handleExitDemo = useCallback(() => {
    if (isStaticDemo) return;
    if (typeof window !== 'undefined') {
      window.location.assign(buildExitDemoUrl(window.location.href));
    }
  }, [isStaticDemo]);

  const [workspace, setWorkspace] = useState<WorkspaceState>(() =>
    demoMode ? createDemoWorkspace() : loadLocalWorkspace()
  );
  const [portfolio, setPortfolio] = useState<PortfolioHolding[]>(() =>
    demoMode ? createDemoPortfolioHoldings() : loadLocalPortfolio()
  );
  const [alerts, setAlerts] = useState<PriceAlert[]>(() =>
    demoMode ? createDemoAlerts() : loadLocalAlerts()
  );
  const [emaSnapshots, setEmaSnapshots] = useState<Record<string, EmaAlertSnapshot>>(() =>
    demoMode ? createDemoEmaSnapshots(createDemoAlerts(), createDemoQuotes()) : {}
  );
  const [pushSubscription, setPushSubscription] = useState<PushSubscriptionRecord | null>(null);
  const [alertDraft, setAlertDraft] = useState<AlertDraft | null>(null);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [hasUnreadAlertTrigger, setHasUnreadAlertTrigger] = useState(false);
  const [triggeredToast, setTriggeredToast] = useState<{
    id: string;
    symbol: string;
    message: string;
  } | null>(null);
  const [drawingsRevision, setDrawingsRevision] = useState(0);

  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const [mobileTab, setMobileTab] = useState<MobileTabId>('chart');

  const [pairs, setPairs] = useState<MarketPair[]>([]);
  const [krakenPairs, setKrakenPairs] = useState<MarketPair[]>([]);
  const [kucoinPairs, setKucoinPairs] = useState<MarketPair[]>([]);
  const [okxPairs, setOkxPairs] = useState<MarketPair[]>([]);
  const [dexPairs, setDexPairs] = useState<Record<string, MarketPair>>({});
  const [stockMeta, setStockMeta] = useState<Record<string, StockSearchResult>>(() =>
    demoMode ? createDemoStockMeta() : {}
  );
  const [resolvedPrecisions, setResolvedPrecisions] = useState<
    Record<string, { pricePrecision: number; volumePrecision: number }>
  >({});
  const [loadingPairs, setLoadingPairs] = useState(true);

  const [activeTool, setActiveTool] = useState<DrawingToolId>('cursor');
  const [magnetMode, setMagnetMode] = useState<MagnetMode>('normal');
  const [stayInDrawingMode, setStayInDrawingMode] = useState(false);
  const [drawingsHidden, setDrawingsHidden] = useState(false);
  const [mobilePointAnnotationsOverride, setMobilePointAnnotationsOverride] = useState<
    boolean | null
  >(null);
  const [hiddenIndicators, setHiddenIndicators] = useState<Partial<Record<IndicatorKey, boolean>>>(
    {}
  );
  const [activeBarsSummary, setActiveBarsSummary] = useState<ActiveBarsSummary | null>(null);
  const [selectedEmoji, setSelectedEmoji] = useState<string>('🚀');
  const [selectedGif, setSelectedGif] = useState<GiphySearchItem | null>(null);
  const [hasSelectedDrawing, setHasSelectedDrawing] = useState(false);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

  const [symbolSearchOpen, setSymbolSearchOpen] = useState(false);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareOverlays, setCompareOverlays] = useState<CompareOverlayItem[]>(() =>
    demoMode ? createDemoCompareOverlays() : loadCompareOverlays()
  );
  const demoAnchoredSymbolsRef = useRef<Set<string>>(new Set());
  const [indicatorSettingsTarget, setIndicatorSettingsTarget] = useState<IndicatorKey | null>(
    null
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [portfolioOpen, setPortfolioOpen] = useState(false);
  const [portfolioPrivacyMode, setPortfolioPrivacyMode] = useState(false);
  const [plottedAiLevels, setPlottedAiLevels] = useState<PlottedAiLevelsState | null>(null);
  const [watchlistOpen, setWatchlistOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [macroStripOpen, setMacroStripOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = window.localStorage.getItem('vv_macro_strip_open');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem('vv_macro_strip_open', macroStripOpen ? 'true' : 'false');
    } catch {
      // Ignore storage quota / private-browsing errors
    }
  }, [macroStripOpen]);

  // Ephemeral AI TA levels auto-clear on symbol switch (never persisted to drawings/Firestore,
  // and intentionally retained across chart interval changes so 1W levels stay visible on 4h/15m).
  useEffect(() => {
    setPlottedAiLevels(null);
  }, [workspace.activeSymbol]);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudReadyUid, setCloudReadyUid] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('local');
  const [pendingLocalMerge, setPendingLocalMerge] = useState<PendingMergePayload | null>(null);
  const [unconfiguredBannerDismissed, setUnconfiguredBannerDismissed] = useState(false);

  const chartHandleRef = useRef<ChartCanvasHandle>(null);
  const workspaceRef = useRef(workspace);
  useEffect(() => {
    workspaceRef.current = workspace;
  }, [workspace]);
  const portfolioRef = useRef(portfolio);
  portfolioRef.current = portfolio;
  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;
  const utcDayOpenBySymbolRef = useRef<Map<string, UtcDayOpenBaseline>>(new Map());
  const [utcDayKeyState, setUtcDayKeyState] = useState<string>(() => getUtcDayKey());
  const pendingAlertUpdatesRef = useRef<Map<string, PriceAlert>>(new Map());
  const pendingAlertDeletesRef = useRef<Set<string>>(new Set());
  const prevQuotePricesRef = useRef<Record<string, number>>({});
  const alertSpotRejectionCooldownRef = useRef<Map<string, number>>(new Map());
  const verifyingAlertIdsRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<number | null>(null);
  const metaSaveTimerRef = useRef<number | null>(null);
  const displaySaveTimerRef = useRef<number | null>(null);
  const inFlightMetaWritesRef = useRef(0);
  const pendingWatchlistAddsRef = useRef<Set<string>>(new Set());
  const pendingWatchlistRemovalsRef = useRef<Set<string>>(new Set());
  const pendingWatchlistFlagsRef = useRef<Map<string, WatchlistFlagValue>>(new Map());
  const pendingWatchlistCleanupTimersRef = useRef<Map<string, number>>(new Map());
  const lastObservedRemoteUpdatedAtRef = useRef(0);
  const explicitEmptyWatchlistRef = useRef(false);
  const pendingMetaSyncRef = useRef(false);
  const pendingDisplaySyncRef = useRef<ChartDisplaySettings | null>(null);
  const portfolioSaveTimerRef = useRef<number | null>(null);
  const inFlightPortfolioWritesRef = useRef(0);
  const explicitEmptyPortfolioRef = useRef(false);
  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const authReadyRef = useRef(false);
  authReadyRef.current = authReady;
  const cloudReadyUidRef = useRef<string | null>(null);
  cloudReadyUidRef.current = cloudReadyUid;

  const clearPendingWatchlistTimer = useCallback((key: string) => {
    const timer = pendingWatchlistCleanupTimersRef.current.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingWatchlistCleanupTimersRef.current.delete(key);
    }
  }, []);

  const clearAllPendingWatchlistTimers = useCallback(() => {
    for (const timer of pendingWatchlistCleanupTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    pendingWatchlistCleanupTimersRef.current.clear();
  }, []);

  const schedulePendingWatchlistCleanup = useCallback(
    (key: string, onExpire: () => void, delayMs = 8000) => {
      clearPendingWatchlistTimer(key);
      const timer = window.setTimeout(() => {
        pendingWatchlistCleanupTimersRef.current.delete(key);
        onExpire();
      }, delayMs);
      pendingWatchlistCleanupTimersRef.current.set(key, timer);
    },
    [clearPendingWatchlistTimer]
  );

  // Responsive viewport listener (< 1024px narrow/mobile bottom-nav layout vs >= 1024px desktop layout)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 1023px)');
    let prevNarrow = mq.matches;
    const handleChange = () => {
      const isNarrow = mq.matches;
      setIsMobileViewport(isNarrow);
      // Keep right sidebar open by default whenever entering desktop (>= 1024px)
      if (prevNarrow && !isNarrow) {
        setWatchlistOpen(true);
      }
      prevNarrow = isNarrow;
    };
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const handleRegisterUtcDayOpen = useCallback(
    (symbol: string, open: number, utcDayKey?: string) => {
      if (!symbol || !Number.isFinite(open) || open <= 0) return;
      const key = utcDayKey || getUtcDayKey();
      const prevBaseline = utcDayOpenBySymbolRef.current.get(symbol);
      if (prevBaseline && prevBaseline.open === open && prevBaseline.utcDayKey === key) {
        return;
      }
      utcDayOpenBySymbolRef.current.set(symbol, { open, utcDayKey: key });
      const existing = getQuote(symbol);
      if (!existing) return;
      const nextQuote = applyLivePriceToUtcDayQuote(existing, { open, utcDayKey: key });
      if (
        nextQuote.utcDayOpen === existing.utcDayOpen &&
        nextQuote.utcDayKey === existing.utcDayKey &&
        nextQuote.changePct === existing.changePct &&
        nextQuote.priceChange === existing.priceChange
      ) {
        return;
      }
      setQuote(symbol, nextQuote);
    },
    []
  );

  // Detect 00:00 UTC midnight rollover so tracked crypto daily opens reset automatically
  useEffect(() => {
    const timer = window.setInterval(() => {
      const nextKey = getUtcDayKey();
      setUtcDayKeyState((prevKey) => {
        if (prevKey === nextKey) return prevKey;
        utcDayOpenBySymbolRef.current.clear();
        return nextKey;
      });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Fetch tradable Binance + Kraken + KuCoin + OKX spot pairs from backend (strictly skipped in Demo Mode)
  useEffect(() => {
    if (demoMode) {
      setPairs(createDemoPairs());
      setKrakenPairs([]);
      setKucoinPairs([]);
      setOkxPairs([]);
      setLoadingPairs(false);
      return;
    }
    let active = true;
    setLoadingPairs(true);
    const seedPairOpens = (list: MarketPair[]) => {
      const todayKey = getUtcDayKey();
      for (const p of list) {
        if (
          p.utcDayOpen !== undefined &&
          Number.isFinite(p.utcDayOpen) &&
          p.utcDayOpen > 0 &&
          (!p.utcDayKey || p.utcDayKey === todayKey)
        ) {
          utcDayOpenBySymbolRef.current.set(p.symbol, {
            open: p.utcDayOpen,
            utcDayKey: p.utcDayKey ?? todayKey,
          });
        }
      }
    };
    Promise.allSettled([
      fetch('/api/pairs')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<{ pairs?: MarketPair[] }>;
        })
        .then((data) => {
          if (active && Array.isArray(data.pairs)) {
            seedPairOpens(data.pairs);
            setPairs(data.pairs);
          }
        })
        .catch((err) => {
          console.error('Failed to load Binance pairs:', err);
        }),
      fetch('/api/kraken/pairs')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<{ pairs?: MarketPair[] }>;
        })
        .then((data) => {
          if (active && Array.isArray(data.pairs)) {
            seedPairOpens(data.pairs);
            setKrakenPairs(data.pairs);
          }
        })
        .catch((err) => {
          console.error('Failed to load Kraken pairs:', err);
        }),
      fetch('/api/kucoin/pairs')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<{ pairs?: MarketPair[] }>;
        })
        .then((data) => {
          if (active && Array.isArray(data.pairs)) {
            setKucoinPairs(data.pairs);
          }
        })
        .catch((err) => {
          console.error('Failed to load KuCoin pairs:', err);
        }),
      fetch('/api/okx/pairs')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<{ pairs?: MarketPair[] }>;
        })
        .then((data) => {
          if (active && Array.isArray(data.pairs)) {
            seedPairOpens(data.pairs);
            setOkxPairs(data.pairs);
          }
        })
        .catch((err) => {
          console.error('Failed to load OKX pairs:', err);
        }),
    ]).finally(() => {
      if (active) setLoadingPairs(false);
    });
    return () => {
      active = false;
    };
  }, [demoMode, utcDayKeyState]);

  // Aggregate all symbols needing live quotes: active chart + watchlist + portfolio holdings + active alerts
  const allTrackedSymbols = useMemo(() => {
    const set = new Set<string>(workspace.watchlist);
    set.add(workspace.activeSymbol);
    for (const h of portfolio) {
      set.add(h.symbol);
    }
    for (const a of alerts) {
      if (a.active) set.add(a.symbol);
    }
    return Array.from(set);
  }, [workspace.watchlist, workspace.activeSymbol, portfolio, alerts]);

  // Fetch TradingView-style 00:00 UTC tradingDay open baselines for all tracked Binance Spot pairs
  const binanceTickerKey = useMemo(
    () =>
      allTrackedSymbols
        .map((s) => normalizeBinanceSymbol(s))
        .filter((s): s is string => s !== null)
        .sort()
        .join(','),
    [allTrackedSymbols]
  );

  useEffect(() => {
    if (demoMode || !binanceTickerKey) return;
    let active = true;

    const fetchBinanceTradingDayQuotes = async () => {
      try {
        const res = await fetch(
          `/api/binance/tickers?symbols=${encodeURIComponent(binanceTickerKey)}`
        );
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, TickerQuote> };
        if (!active || !payload.quotes || typeof payload.quotes !== 'object') return;
        const todayKey = getUtcDayKey();
        const validQuotes: Array<[string, TickerQuote]> = [];
        for (const [sym, q] of Object.entries(payload.quotes)) {
          try {
            if (!sym || !q || typeof q !== 'object' || !Number.isFinite(q.price) || q.price <= 0) {
              continue;
            }
            if (q.utcDayOpen !== undefined && Number.isFinite(q.utcDayOpen) && q.utcDayOpen > 0) {
              utcDayOpenBySymbolRef.current.set(sym, {
                open: q.utcDayOpen,
                utcDayKey: q.utcDayKey ?? todayKey,
              });
            }
            validQuotes.push([sym, q]);
          } catch {
            // Isolate individual symbol quote parsing errors
          }
        }
        if (validQuotes.length === 0) return;
        const reconciledBatch: Record<string, TickerQuote> = {};
        for (const [sym, q] of validQuotes) {
          try {
            const existing = getQuote(sym);
            const baseline = utcDayOpenBySymbolRef.current.get(sym);
            // Keep fresher WebSocket price if we already have a newer tick, while anchoring changePct to utcDayOpen
            const baseQuote =
              existing && existing.updatedAt > q.updatedAt
                ? {
                    ...q,
                    price: existing.price,
                    high24h: existing.high24h ?? q.high24h,
                    low24h: existing.low24h ?? q.low24h,
                    volume24h: existing.volume24h ?? q.volume24h,
                    updatedAt: existing.updatedAt,
                  }
                : q;
            reconciledBatch[sym] = applyLivePriceToUtcDayQuote(baseQuote, baseline);
          } catch {
            // Isolate individual symbol reconciliation errors
          }
        }
        mergeQuotes(reconciledBatch);
      } catch {
        // Ignore transient Binance tradingDay polling failures
      }
    };

    void fetchBinanceTradingDayQuotes();
    const timer = window.setInterval(fetchBinanceTradingDayQuotes, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [demoMode, binanceTickerKey, utcDayKeyState]);

  useEffect(() => {
    if (demoMode) return;
    const offBinance = binanceWs.onTicker((incomingQuote) => {
      try {
        if (!incomingQuote?.symbol || !Number.isFinite(incomingQuote.price)) return;
        const baseline = utcDayOpenBySymbolRef.current.get(incomingQuote.symbol);
        const reconciled = applyLivePriceToUtcDayQuote(incomingQuote, baseline);
        setQuote(reconciled.symbol, reconciled);
      } catch {
        // Isolate malformed live Binance ticks
      }
    });
    const offOkx = okxWs.onTicker((incomingQuote) => {
      try {
        if (!incomingQuote?.symbol || !Number.isFinite(incomingQuote.price)) return;
        if (
          incomingQuote.utcDayOpen !== undefined &&
          Number.isFinite(incomingQuote.utcDayOpen) &&
          incomingQuote.utcDayOpen > 0
        ) {
          utcDayOpenBySymbolRef.current.set(incomingQuote.symbol, {
            open: incomingQuote.utcDayOpen,
            utcDayKey: incomingQuote.utcDayKey ?? getUtcDayKey(),
          });
        }
        const baseline = utcDayOpenBySymbolRef.current.get(incomingQuote.symbol);
        const reconciled = applyLivePriceToUtcDayQuote(incomingQuote, baseline);
        setQuote(reconciled.symbol, reconciled);
      } catch {
        // Isolate malformed live OKX ticks
      }
    });
    return () => {
      offBinance();
      offOkx();
    };
  }, [demoMode]);

  useEffect(() => {
    if (demoMode) {
      binanceWs.setTickerSymbols([]);
      okxWs.setTickerSymbols([]);
      return;
    }
    binanceWs.setTickerSymbols(allTrackedSymbols);
    okxWs.setTickerSymbols(allTrackedSymbols);
  }, [demoMode, allTrackedSymbols]);

  // Poll live USD quotes for any on-chain DEX symbols in active chart, watchlist, or portfolio
  const dexTickerKey = useMemo(
    () =>
      allTrackedSymbols
        .filter((s) => isDexSymbol(s))
        .sort()
        .join(','),
    [allTrackedSymbols]
  );

  useEffect(() => {
    if (demoMode || !dexTickerKey) return;
    let active = true;

    const fetchDexQuotes = async () => {
      try {
        const res = await fetch(`/api/dex/quotes?symbols=${encodeURIComponent(dexTickerKey)}`);
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, TickerQuote> };
        if (active && payload.quotes && typeof payload.quotes === 'object') {
          const todayKey = getUtcDayKey();
          const reconciledQuotes: Record<string, TickerQuote> = {};
          for (const [sym, q] of Object.entries(payload.quotes)) {
            try {
              if (!sym || !q || typeof q !== 'object' || !Number.isFinite(q.price) || q.price <= 0) {
                continue;
              }
              if (q.utcDayOpen !== undefined && Number.isFinite(q.utcDayOpen) && q.utcDayOpen > 0) {
                utcDayOpenBySymbolRef.current.set(sym, {
                  open: q.utcDayOpen,
                  utcDayKey: q.utcDayKey ?? todayKey,
                });
              }
              reconciledQuotes[sym] = applyLivePriceToUtcDayQuote(
                q,
                utcDayOpenBySymbolRef.current.get(sym)
              );
            } catch {
              // Isolate individual DEX symbol quote errors
            }
          }
          if (Object.keys(reconciledQuotes).length > 0) {
            mergeQuotes(reconciledQuotes);
          }
        }
      } catch {
        // Ignore transient polling failures
      }
    };

    void fetchDexQuotes();
    const timer = window.setInterval(fetchDexQuotes, 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [demoMode, dexTickerKey, utcDayKeyState]);

  // Poll live Kraken Spot quotes every 10s for any tracked Kraken symbols
  const krakenTickerKey = useMemo(
    () =>
      allTrackedSymbols
        .filter((s) => isKrakenSymbol(s))
        .sort()
        .join(','),
    [allTrackedSymbols]
  );

  useEffect(() => {
    if (demoMode || !krakenTickerKey) return;
    let active = true;

    const fetchKrakenQuotes = async () => {
      try {
        const res = await fetch(`/api/kraken/tickers?symbols=${encodeURIComponent(krakenTickerKey)}`);
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, TickerQuote> };
        if (active && payload.quotes && typeof payload.quotes === 'object') {
          const todayKey = getUtcDayKey();
          const reconciledQuotes: Record<string, TickerQuote> = {};
          for (const [sym, q] of Object.entries(payload.quotes)) {
            try {
              if (!sym || !q || typeof q !== 'object' || !Number.isFinite(q.price) || q.price <= 0) {
                continue;
              }
              if (q.utcDayOpen !== undefined && Number.isFinite(q.utcDayOpen) && q.utcDayOpen > 0) {
                utcDayOpenBySymbolRef.current.set(sym, {
                  open: q.utcDayOpen,
                  utcDayKey: q.utcDayKey ?? todayKey,
                });
              }
              reconciledQuotes[sym] = applyLivePriceToUtcDayQuote(
                q,
                utcDayOpenBySymbolRef.current.get(sym)
              );
            } catch {
              // Isolate individual Kraken symbol quote errors
            }
          }
          if (Object.keys(reconciledQuotes).length > 0) {
            mergeQuotes(reconciledQuotes);
          }
        }
      } catch {
        // Ignore transient Kraken polling failures
      }
    };

    void fetchKrakenQuotes();
    const timer = window.setInterval(fetchKrakenQuotes, 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [demoMode, krakenTickerKey, utcDayKeyState]);

  // Poll live KuCoin Spot quotes every 10s for any tracked KuCoin symbols
  const kucoinTickerKey = useMemo(
    () =>
      allTrackedSymbols
        .filter((s) => isKucoinSymbol(s))
        .sort()
        .join(','),
    [allTrackedSymbols]
  );

  useEffect(() => {
    if (demoMode || !kucoinTickerKey) return;
    let active = true;

    const fetchKucoinQuotes = async () => {
      try {
        const res = await fetch(`/api/kucoin/tickers?symbols=${encodeURIComponent(kucoinTickerKey)}`);
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, TickerQuote> };
        if (active && payload.quotes && typeof payload.quotes === 'object') {
          const todayKey = getUtcDayKey();
          const reconciledQuotes: Record<string, TickerQuote> = {};
          for (const [sym, q] of Object.entries(payload.quotes)) {
            try {
              if (!sym || !q || typeof q !== 'object' || !Number.isFinite(q.price) || q.price <= 0) {
                continue;
              }
              if (q.utcDayOpen !== undefined && Number.isFinite(q.utcDayOpen) && q.utcDayOpen > 0) {
                utcDayOpenBySymbolRef.current.set(sym, {
                  open: q.utcDayOpen,
                  utcDayKey: q.utcDayKey ?? todayKey,
                });
              }
              reconciledQuotes[sym] = applyLivePriceToUtcDayQuote(
                q,
                utcDayOpenBySymbolRef.current.get(sym)
              );
            } catch {
              // Isolate individual KuCoin symbol quote errors
            }
          }
          if (Object.keys(reconciledQuotes).length > 0) {
            mergeQuotes(reconciledQuotes);
          }
        }
      } catch {
        // Ignore transient KuCoin polling failures
      }
    };

    void fetchKucoinQuotes();
    const timer = window.setInterval(fetchKucoinQuotes, 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [demoMode, kucoinTickerKey, utcDayKeyState]);

  // Poll live Yahoo Finance quotes every 30s for any stock/ETF symbols in active chart, watchlist, or portfolio
  const stockTickerKey = useMemo(
    () =>
      allTrackedSymbols
        .filter((s) => isStockSymbol(s))
        .sort()
        .join(','),
    [allTrackedSymbols]
  );

  useEffect(() => {
    if (demoMode || !stockTickerKey) return;
    let active = true;

    const fetchStockQuotes = async () => {
      try {
        const res = await fetch(`/api/stocks/quotes?symbols=${encodeURIComponent(stockTickerKey)}`);
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, TickerQuote> };
        if (active && payload.quotes && typeof payload.quotes === 'object') {
          const validStockQuotes: Record<string, TickerQuote> = {};
          for (const [sym, q] of Object.entries(payload.quotes)) {
            if (!sym || !q || typeof q !== 'object' || !Number.isFinite(q.price) || q.price <= 0) {
              continue;
            }
            validStockQuotes[sym] = q;
          }
          if (Object.keys(validStockQuotes).length > 0) {
            mergeQuotes(validStockQuotes);
          }
        }
      } catch {
        // Ignore transient polling failures
      }
    };

    void fetchStockQuotes();
    const timer = window.setInterval(fetchStockQuotes, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [demoMode, stockTickerKey]);

  // Poll live cross-asset Ratio quotes every 15s for any tracked RATIO: symbols
  const ratioTickerKey = useMemo(
    () =>
      allTrackedSymbols
        .filter((s) => isRatioSymbol(s))
        .sort()
        .join(','),
    [allTrackedSymbols]
  );

  useEffect(() => {
    if (demoMode || !ratioTickerKey) return;
    let active = true;

    const fetchRatioQuotes = async () => {
      try {
        const res = await fetch(`/api/ratio/quotes?symbols=${encodeURIComponent(ratioTickerKey)}`);
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, TickerQuote> };
        if (active && payload.quotes && typeof payload.quotes === 'object') {
          const validRatioQuotes: Record<string, TickerQuote> = {};
          for (const [sym, q] of Object.entries(payload.quotes)) {
            if (!sym || !q || typeof q !== 'object' || !Number.isFinite(q.price) || q.price <= 0) {
              continue;
            }
            validRatioQuotes[sym] = q;
          }
          if (Object.keys(validRatioQuotes).length > 0) {
            mergeQuotes(validRatioQuotes);
          }
        }
      } catch {
        // Ignore transient ratio polling failures
      }
    };

    void fetchRatioQuotes();
    const timer = window.setInterval(fetchRatioQuotes, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [demoMode, ratioTickerKey]);

  // Persist workspace, portfolio, alerts & compare overlays to localStorage continuously (disabled in ?demo=1)
  useEffect(() => {
    if (demoMode) return;
    saveLocalWorkspace(workspace, {
      allowEmptyWatchlist: explicitEmptyWatchlistRef.current,
    });
  }, [demoMode, workspace]);

  useEffect(() => {
    if (demoMode) return;
    saveLocalPortfolio(portfolio, { allowEmpty: explicitEmptyPortfolioRef.current });
  }, [demoMode, portfolio]);

  useEffect(() => {
    if (demoMode) return;
    saveLocalAlerts(alerts);
  }, [demoMode, alerts]);

  useEffect(() => {
    if (demoMode) return;
    saveCompareOverlays(compareOverlays);
  }, [demoMode, compareOverlays]);

  // Evaluate armed price alerts imperatively via quoteStore (zero App re-renders on price ticks)
  useEffect(() => {
    const rollbackRejectedAlert = (originalAlert: PriceAlert, currentUser: User) => {
      const rollbackAt = Date.now();
      alertSpotRejectionCooldownRef.current.set(
        originalAlert.id,
        rollbackAt + ALERT_SPOT_REJECTION_COOLDOWN_MS
      );
      const restored: PriceAlert = {
        ...originalAlert,
        active: true,
        triggeredAt: null,
        updatedAt: rollbackAt,
      };
      const next = alertsRef.current.map((a) => (a.id === originalAlert.id ? restored : a));
      alertsRef.current = next;
      setAlerts(next);
      setTriggeredToast((prev) => (prev && prev.id === originalAlert.id ? null : prev));

      pendingAlertUpdatesRef.current.set(restored.id, restored);
      void updateCloudAlert(currentUser.uid, restored)
        .catch((err) => {
          console.error('Failed to re-arm spot-rejected alert:', err);
        })
        .finally(() => {
          if (pendingAlertUpdatesRef.current.get(restored.id) === restored) {
            pendingAlertUpdatesRef.current.delete(restored.id);
          }
        });
    };

    const finalizeTriggeredAlerts = (
      items: Array<{ alert: PriceAlert; triggeredPrice: number }>,
      currentUser: User | null,
      alreadyNotifiedServer: boolean
    ) => {
      if (items.length === 0) return;
      const now = Date.now();
      const triggeredSet = new Set(items.map((entry) => entry.alert.id));
      const nextAlerts = alertsRef.current.map((a) =>
        triggeredSet.has(a.id) && a.active
          ? { ...a, active: false, triggeredAt: now, updatedAt: now }
          : a
      );
      alertsRef.current = nextAlerts;
      setAlerts(nextAlerts);
      setHasUnreadAlertTrigger(true);

      const first = items[0].alert;
      const displaySym = formatSymbolDisplay(first.symbol);
      const bodyText = `${displaySym} ${formatAlertConditionLabel(first.condition).toLowerCase()} $${formatPrice(first.targetPrice)}${first.note ? ` · ${first.note}` : ''}`;

      setTriggeredToast({
        id: first.id,
        symbol: first.symbol,
        message: bodyText,
      });
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setTriggeredToast(null);
      }, 8000);

      for (const { alert: item, triggeredPrice } of items) {
        const symLabel = formatSymbolDisplay(item.symbol);
        const notifBody = `${symLabel} ${formatAlertConditionLabel(item.condition).toLowerCase()} $${formatPrice(item.targetPrice)}${item.note ? ` — ${item.note}` : ''}`;
        void showLocalPriceAlertNotification(`VinnieView Alert: ${symLabel}`, notifBody, item.symbol);

        if (currentUser && !demoMode) {
          const updatedTriggered: PriceAlert = {
            ...item,
            active: false,
            triggeredAt: now,
            updatedAt: now,
          };
          pendingAlertUpdatesRef.current.set(updatedTriggered.id, updatedTriggered);
          void updateCloudAlert(currentUser.uid, updatedTriggered)
            .catch((err) => {
              console.error('Failed to sync triggered alert:', err);
            })
            .finally(() => {
              if (pendingAlertUpdatesRef.current.get(updatedTriggered.id) === updatedTriggered) {
                pendingAlertUpdatesRef.current.delete(updatedTriggered.id);
              }
            });

          if (!alreadyNotifiedServer) {
            void currentUser
              .getIdToken()
              .then((idToken) =>
                fetch('/api/alerts/notify-telegram', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${idToken}`,
                  },
                  body: JSON.stringify({
                    alertId: item.id,
                    symbol: item.symbol,
                    condition: item.condition,
                    targetPrice: item.targetPrice,
                    triggeredPrice,
                    note: item.note,
                  }),
                })
              )
              .then(async (res) => {
                if (!res.ok) return;
                const payload = (await res.json().catch(() => null)) as {
                  rejected?: boolean;
                  reason?: string;
                  confirmedSpotPrice?: number | null;
                } | null;
                if (payload?.rejected) {
                  console.warn('[alerts] Server spot-check rejected trigger; keeping alert armed:', {
                    alertId: item.id,
                    symbol: item.symbol,
                    rawPrice: triggeredPrice,
                    confirmedSpotPrice: payload.confirmedSpotPrice ?? null,
                    reason: payload.reason ?? 'unknown',
                  });
                  rollbackRejectedAlert(item, currentUser);
                }
              })
              .catch(() => {
                // Optional Telegram forwarding is best-effort for within-threshold triggers
              });
          }
        }
      }
    };

    const evaluateChangedQuotes = (changedSymbols: readonly string[]) => {
      const latestQuotes = getQuotesSnapshot();
      const changedSet = new Set(changedSymbols);
      const currentAlerts = alertsRef.current;
      const currentUser = userRef.current;
      const nowMs = Date.now();
      const immediateTriggers: Array<{ alert: PriceAlert; triggeredPrice: number }> = [];
      const deferredVerifyTriggers: Array<{ alert: PriceAlert; triggeredPrice: number }> = [];

      for (const alert of currentAlerts) {
        if (!alert.active || !changedSet.has(alert.symbol)) continue;
        const cooldownUntil = alertSpotRejectionCooldownRef.current.get(alert.id);
        if (cooldownUntil !== undefined) {
          if (cooldownUntil > nowMs) continue;
          alertSpotRejectionCooldownRef.current.delete(alert.id);
        }
        if (verifyingAlertIdsRef.current.has(alert.id)) continue;

        const quote = latestQuotes[alert.symbol];
        if (!quote || !Number.isFinite(quote.price) || quote.price <= 0) continue;
        if (!doesQuoteSymbolMatchAlert(alert.symbol, quote.symbol)) continue;

        const prevPrice = prevQuotePricesRef.current[alert.symbol] ?? null;
        if (!evaluatePriceAlertTrigger(alert, prevPrice, quote.price, quote.symbol)) continue;

        if (currentUser && !demoMode) {
          const spotDecision = needsFreshSpotConfirmation({
            candidatePrice: quote.price,
            targetPrice: alert.targetPrice,
            lastValidPrice: prevPrice,
            threshold: ALERT_OUTLIER_DEVIATION_THRESHOLD,
            requireWhenHistoryMissing: false,
          });
          if (spotDecision.required) {
            deferredVerifyTriggers.push({ alert, triggeredPrice: quote.price });
            continue;
          }
        }

        immediateTriggers.push({ alert, triggeredPrice: quote.price });
      }

      // Update observed price cache for cross detection without letting unverified >10% outliers poison it
      for (const sym of changedSymbols) {
        const q = latestQuotes[sym];
        if (!q || !Number.isFinite(q.price) || q.price <= 0) continue;
        if (!doesQuoteSymbolMatchAlert(sym, q.symbol)) continue;
        const existingPrev = prevQuotePricesRef.current[sym];
        if (
          existingPrev !== undefined &&
          (computeRelativePriceDeviation(q.price, existingPrev) ?? 0) >
            ALERT_OUTLIER_DEVIATION_THRESHOLD
        ) {
          continue;
        }
        prevQuotePricesRef.current[sym] = q.price;
      }

      if (immediateTriggers.length > 0) {
        finalizeTriggeredAlerts(immediateTriggers, currentUser, false);
      }

      // For >10% outlier candidates, confirm with server spot check BEFORE disarming or notifying
      if (deferredVerifyTriggers.length > 0 && currentUser && !demoMode) {
        for (const candidate of deferredVerifyTriggers) {
          verifyingAlertIdsRef.current.add(candidate.alert.id);
          void currentUser
            .getIdToken()
            .then((idToken) =>
              fetch('/api/alerts/notify-telegram', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: JSON.stringify({
                  alertId: candidate.alert.id,
                  symbol: candidate.alert.symbol,
                  condition: candidate.alert.condition,
                  targetPrice: candidate.alert.targetPrice,
                  triggeredPrice: candidate.triggeredPrice,
                  note: candidate.alert.note,
                }),
              })
            )
            .then(async (res) => {
              if (!res.ok) {
                alertSpotRejectionCooldownRef.current.set(
                  candidate.alert.id,
                  Date.now() + ALERT_SPOT_REJECTION_COOLDOWN_MS
                );
                return;
              }
              const payload = (await res.json().catch(() => null)) as {
                ok?: boolean;
                rejected?: boolean;
                reason?: string;
                effectivePrice?: number;
                confirmedSpotPrice?: number | null;
              } | null;
              if (!payload || payload.rejected || !payload.ok) {
                alertSpotRejectionCooldownRef.current.set(
                  candidate.alert.id,
                  Date.now() + ALERT_SPOT_REJECTION_COOLDOWN_MS
                );
                console.warn('[alerts] Blocked outlier alert trigger; keeping alert armed:', {
                  alertId: candidate.alert.id,
                  symbol: candidate.alert.symbol,
                  rawPrice: candidate.triggeredPrice,
                  confirmedSpotPrice: payload?.confirmedSpotPrice ?? null,
                  reason: payload?.reason ?? 'spot_check_failed',
                });
                return;
              }

              const confirmedPrice =
                typeof payload.effectivePrice === 'number' &&
                Number.isFinite(payload.effectivePrice) &&
                payload.effectivePrice > 0
                  ? payload.effectivePrice
                  : candidate.triggeredPrice;
              prevQuotePricesRef.current[candidate.alert.symbol] = confirmedPrice;
              const stillArmed = alertsRef.current.find(
                (a) => a.id === candidate.alert.id && a.active
              );
              if (stillArmed) {
                finalizeTriggeredAlerts(
                  [{ alert: stillArmed, triggeredPrice: confirmedPrice }],
                  currentUser,
                  true
                );
              }
            })
            .catch(() => {
              // Fail closed on network errors: keep alert armed and retry after brief cooldown
              alertSpotRejectionCooldownRef.current.set(
                candidate.alert.id,
                Date.now() + ALERT_SPOT_REJECTION_COOLDOWN_MS
              );
            })
            .finally(() => {
              verifyingAlertIdsRef.current.delete(candidate.alert.id);
            });
        }
      }
    };

    // Seed observed prices from any quotes already in store
    const initialQuotes = getQuotesSnapshot();
    for (const [sym, q] of Object.entries(initialQuotes)) {
      if (Number.isFinite(q.price) && q.price > 0 && doesQuoteSymbolMatchAlert(sym, q.symbol)) {
        prevQuotePricesRef.current[sym] = q.price;
      }
    }

    return subscribeQuoteUpdates(evaluateChangedQuotes);
  }, [demoMode]);

  // Live evaluation & chart snapshot hydration for dynamic EMA alerts
  const activeEmaAlertsKey = useMemo(
    () =>
      alerts
        .filter((a) => isEmaAlert(a))
        .map(
          (a) =>
            `${a.id}:${a.symbol}:${a.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD}:${a.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME}:${a.condition}:${a.emaTriggerOn ?? 'candle_close'}:${a.withinPct ?? ''}:${a.active ? 1 : 0}:${a.updatedAt}`
        )
        .join('|'),
    [alerts]
  );

  useEffect(() => {
    const emaAlerts = alertsRef.current.filter((a) => isEmaAlert(a)).slice(0, 50);
    if (demoMode) {
      setEmaSnapshots(createDemoEmaSnapshots(emaAlerts, getQuotesSnapshot()));
      return;
    }
    if (!user || emaAlerts.length === 0) {
      setEmaSnapshots({});
      return;
    }

    let cancelled = false;

    const evaluateEmaAlerts = async () => {
      if (!auth?.currentUser) return;
      const currentList = alertsRef.current.filter((a) => isEmaAlert(a)).slice(0, 50);
      if (currentList.length === 0) return;

      try {
        const res = await authFetch('/api/alerts/ema-evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: currentList.map((a) => {
              const liveQuotePrice = getQuote(a.symbol)?.price;
              const prevPrice = prevQuotePricesRef.current[a.symbol];
              return {
                key: a.id,
                symbol: a.symbol,
                emaPeriod: a.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD,
                emaTimeframe: a.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME,
                condition: a.condition,
                emaTriggerOn: a.emaTriggerOn ?? 'candle_close',
                withinPct: a.withinPct,
                createdAt: a.createdAt,
                active: a.active,
                triggeredAt: a.triggeredAt,
                livePrice:
                  typeof liveQuotePrice === 'number' && Number.isFinite(liveQuotePrice)
                    ? liveQuotePrice
                    : undefined,
                previousObservedPrice:
                  typeof prevPrice === 'number' && Number.isFinite(prevPrice)
                    ? prevPrice
                    : undefined,
              };
            }),
          }),
        });
        if (!res || !res.ok || cancelled) return;

        const payload = (await res.json()) as {
          snapshots?: Record<
            string,
            {
              emaValue: number | null;
              evaluatedPrice: number | null;
              distancePct: number | null;
              triggered: boolean;
            }
          >;
          timestamp?: number;
        };
        if (cancelled || !payload.snapshots) return;

        const now = payload.timestamp ?? Date.now();
        const nextSnapshots: Record<string, EmaAlertSnapshot> = {};
        const triggeredItems: Array<{
          alert: PriceAlert;
          emaValue: number;
          evaluatedPrice: number;
        }> = [];

        for (const alert of currentList) {
          const snap = payload.snapshots[alert.id];
          if (!snap) continue;
          nextSnapshots[alert.id] = {
            emaValue: snap.emaValue,
            evaluatedPrice: snap.evaluatedPrice,
            distancePct: snap.distancePct,
            updatedAt: now,
          };
          if (alert.active && snap.triggered && typeof snap.emaValue === 'number' && snap.emaValue > 0) {
            const cooldownUntil = alertSpotRejectionCooldownRef.current.get(alert.id);
            if (cooldownUntil !== undefined && cooldownUntil > now) {
              continue;
            }
            triggeredItems.push({
              alert,
              emaValue: snap.emaValue,
              evaluatedPrice:
                typeof snap.evaluatedPrice === 'number' && snap.evaluatedPrice > 0
                  ? snap.evaluatedPrice
                  : getQuote(alert.symbol)?.price ?? snap.emaValue,
            });
          }
        }

        setEmaSnapshots(nextSnapshots);

        if (triggeredItems.length === 0) return;

        const trigMap = new Map(triggeredItems.map((t) => [t.alert.id, t]));
        const nextAlerts = alertsRef.current.map((a) => {
          const hit = trigMap.get(a.id);
          if (!hit || !a.active) return a;
          return {
            ...a,
            active: false,
            triggeredAt: now,
            targetPrice: hit.emaValue,
            lastEmaValue: hit.emaValue,
            updatedAt: now,
          };
        });
        alertsRef.current = nextAlerts;
        setAlerts(nextAlerts);
        setHasUnreadAlertTrigger(true);

        const firstHit = triggeredItems[0];
        const firstSym = formatSymbolDisplay(firstHit.alert.symbol);
        const firstHeadline = formatEmaAlertHeadline(firstHit.alert);
        const toastMsg = `${firstSym} ${firstHeadline} — EMA $${formatPrice(firstHit.emaValue)}${
          firstHit.alert.note ? ` · ${firstHit.alert.note}` : ''
        }`;

        setTriggeredToast({
          id: firstHit.alert.id,
          symbol: firstHit.alert.symbol,
          message: toastMsg,
        });
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
          setTriggeredToast(null);
        }, 8000);

        for (const hit of triggeredItems) {
          const symLabel = formatSymbolDisplay(hit.alert.symbol);
          const headline = formatEmaAlertHeadline(hit.alert);
          const notifBody = `${symLabel} ${headline} — Price $${formatPrice(hit.evaluatedPrice)} vs EMA $${formatPrice(hit.emaValue)}${
            hit.alert.note ? ` — ${hit.alert.note}` : ''
          }`;
          void showLocalPriceAlertNotification(
            `VinnieView EMA Alert: ${symLabel}`,
            notifBody,
            hit.alert.symbol
          );

          const currentUser = userRef.current;
          if (currentUser) {
            const updatedTriggered: PriceAlert = {
              ...hit.alert,
              active: false,
              triggeredAt: now,
              targetPrice: hit.emaValue,
              lastEmaValue: hit.emaValue,
              updatedAt: now,
            };
            pendingAlertUpdatesRef.current.set(updatedTriggered.id, updatedTriggered);
            void updateCloudAlert(currentUser.uid, updatedTriggered)
              .catch((err) => {
                console.error('Failed to sync triggered EMA alert:', err);
              })
              .finally(() => {
                if (pendingAlertUpdatesRef.current.get(updatedTriggered.id) === updatedTriggered) {
                  pendingAlertUpdatesRef.current.delete(updatedTriggered.id);
                }
              });

            void currentUser
              .getIdToken()
              .then((idToken) =>
                fetch('/api/alerts/notify-telegram', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${idToken}`,
                  },
                  body: JSON.stringify({
                    alertId: hit.alert.id,
                    symbol: hit.alert.symbol,
                    alertType: 'ema',
                    condition: hit.alert.condition,
                    targetPrice: hit.emaValue,
                    triggeredPrice: hit.evaluatedPrice,
                    emaPeriod: hit.alert.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD,
                    emaTimeframe: hit.alert.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME,
                    emaTriggerOn: hit.alert.emaTriggerOn ?? 'candle_close',
                    withinPct: hit.alert.withinPct,
                    note: hit.alert.note,
                  }),
                })
              )
              .then(async (notifyRes) => {
                if (!notifyRes.ok) return;
                const notifyPayload = (await notifyRes.json().catch(() => null)) as {
                  rejected?: boolean;
                  reason?: string;
                  confirmedSpotPrice?: number | null;
                } | null;
                if (notifyPayload?.rejected) {
                  const rollbackAt = Date.now();
                  alertSpotRejectionCooldownRef.current.set(
                    hit.alert.id,
                    rollbackAt + ALERT_SPOT_REJECTION_COOLDOWN_MS
                  );
                  console.warn('[alerts] Server spot-check rejected EMA trigger; keeping alert armed:', {
                    alertId: hit.alert.id,
                    symbol: hit.alert.symbol,
                    rawPrice: hit.evaluatedPrice,
                    confirmedSpotPrice: notifyPayload.confirmedSpotPrice ?? null,
                    reason: notifyPayload.reason ?? 'unknown',
                  });
                  const restored: PriceAlert = {
                    ...hit.alert,
                    active: true,
                    triggeredAt: null,
                    updatedAt: rollbackAt,
                  };
                  const rolledBack = alertsRef.current.map((a) =>
                    a.id === hit.alert.id ? restored : a
                  );
                  alertsRef.current = rolledBack;
                  setAlerts(rolledBack);
                  setTriggeredToast((prev) => (prev && prev.id === hit.alert.id ? null : prev));
                  pendingAlertUpdatesRef.current.set(restored.id, restored);
                  void updateCloudAlert(currentUser.uid, restored)
                    .catch((err) => {
                      console.error('Failed to re-arm spot-rejected EMA alert:', err);
                    })
                    .finally(() => {
                      if (pendingAlertUpdatesRef.current.get(restored.id) === restored) {
                        pendingAlertUpdatesRef.current.delete(restored.id);
                      }
                    });
                }
              })
              .catch(() => {
                // Best-effort Telegram forwarding
              });
          }
        }
      } catch {
        // Ignore transient network errors; next cycle retries cleanly
      }
    };

    void evaluateEmaAlerts();
    const timer = window.setInterval(() => {
      void evaluateEmaAlerts();
    }, 30_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeEmaAlertsKey, demoMode, user?.uid]);

  // Keep Starter-Tier background alert checker in sync with the signed-in user's alerts
  // and reconcile any alerts triggered by /api/cron/check-alerts back into Firestore.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const idToken = await user.getIdToken();
          if (cancelled) return;
          const response = await fetch('/api/alerts/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              alerts: alerts.map((a) => ({
                id: a.id,
                symbol: a.symbol,
                alertType: isEmaAlert(a) ? 'ema' : 'price',
                condition: a.condition,
                targetPrice: a.targetPrice,
                ...(isEmaAlert(a)
                  ? {
                      emaPeriod: a.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD,
                      emaTimeframe: a.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME,
                      emaTriggerOn: a.emaTriggerOn ?? 'candle_close',
                      ...(a.withinPct !== undefined ? { withinPct: a.withinPct } : {}),
                      ...(a.lastEmaValue !== undefined && a.lastEmaValue !== null
                        ? { lastEmaValue: a.lastEmaValue }
                        : {}),
                    }
                  : {}),
                note: a.note,
                active: a.active,
                triggeredAt: a.triggeredAt,
                createdAt: a.createdAt,
                updatedAt: a.updatedAt,
              })),
            }),
          });
          if (!response.ok || cancelled) return;
          const data = (await response.json()) as {
            pendingTriggered?: Array<{
              id: string;
              triggeredAt: number;
              triggeredPrice: number;
              triggeredEmaValue?: number;
            }>;
          };
          const pending = Array.isArray(data.pendingTriggered) ? data.pendingTriggered : [];
          if (pending.length === 0 || cancelled) return;

          const byId = new Map(pending.map((p) => [p.id, p]));
          const toReconcile: PriceAlert[] = [];
          const nextAlerts = alertsRef.current.map((a) => {
            const hit = byId.get(a.id);
            if (!hit || (!a.active && a.triggeredAt !== null)) return a;
            const resolvedEmaVal =
              isEmaAlert(a) &&
              typeof hit.triggeredEmaValue === 'number' &&
              Number.isFinite(hit.triggeredEmaValue) &&
              hit.triggeredEmaValue > 0
                ? hit.triggeredEmaValue
                : undefined;
            const updated: PriceAlert = {
              ...a,
              active: false,
              triggeredAt: hit.triggeredAt,
              ...(resolvedEmaVal !== undefined
                ? { targetPrice: resolvedEmaVal, lastEmaValue: resolvedEmaVal }
                : {}),
              updatedAt: hit.triggeredAt,
            };
            toReconcile.push(updated);
            return updated;
          });

          if (toReconcile.length > 0) {
            alertsRef.current = nextAlerts;
            setAlerts(nextAlerts);
            setHasUnreadAlertTrigger(true);
            for (const updated of toReconcile) {
              pendingAlertUpdatesRef.current.set(updated.id, updated);
              void updateCloudAlert(user.uid, updated)
                .catch((err) => {
                  console.error('Failed to reconcile background-triggered alert:', err);
                })
                .finally(() => {
                  if (pendingAlertUpdatesRef.current.get(updated.id) === updated) {
                    pendingAlertUpdatesRef.current.delete(updated.id);
                  }
                });
            }
          }
        } catch {
          // Best-effort sync; Firestore + local alerts continue unaffected
        }
      })();
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [user, alerts]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      clearAllPendingWatchlistTimers();
    };
  }, [clearAllPendingWatchlistTimers]);

  // Firebase Auth listener & initial Cloud Sync bootstrap (strictly disabled in ?demo=1 or when unconfigured)
  useEffect(() => {
    if (demoMode || !auth) {
      userRef.current = null;
      authReadyRef.current = true;
      cloudReadyUidRef.current = null;
      setUser(null);
      setAuthReady(true);
      setCloudReadyUid(null);
      setSaveStatus('local');
      return;
    }

    let retryTimer: number | null = null;
    let onlineHandler: (() => void) | null = null;

    const clearBootstrapRetry = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (onlineHandler) {
        window.removeEventListener('online', onlineHandler);
        onlineHandler = null;
      }
    };

    const bootstrapUserCloud = async (nextUser: User, attempt = 0) => {
      if (userRef.current?.uid !== nextUser.uid) return;
      const localSnapshot = loadLocalWorkspace();
      const localPortfolioSnapshot = loadLocalPortfolio();
      const localAlertsSnapshot = loadLocalAlerts();
      setSaveStatus('saving');
      try {
        // Load parent /users/{uid} FIRST so subcollection reads never race against
        // parentWorkspaceExists(userId) on brand-new or deleted accounts.
        const cloud = await loadCloudWorkspace(nextUser.uid);
        if (userRef.current?.uid !== nextUser.uid) return;

        if (cloud.exists) {
          const [cloudPortfolio, cloudAlerts, cloudPushSub] = await Promise.all([
            loadCloudPortfolio(nextUser.uid),
            loadCloudAlerts(nextUser.uid),
            loadCloudPushSubscription(nextUser.uid),
          ]);
          if (userRef.current?.uid !== nextUser.uid) return;

          const currentLocalBase: WorkspaceState =
            workspaceRef.current.watchlist.length > 0
              ? workspaceRef.current
              : localSnapshot;
          const { workspace: mergedCloudWorkspace, shouldSyncCloudWatchlist } =
            mergeBootstrappedCloudWorkspace(cloud.workspace, currentLocalBase, {
              adds: pendingWatchlistAddsRef.current,
              removals: pendingWatchlistRemovalsRef.current,
            });
          if (shouldSyncCloudWatchlist) {
            pendingMetaSyncRef.current = true;
          }
          lastObservedRemoteUpdatedAtRef.current = cloud.workspace.updatedAt;
          explicitEmptyWatchlistRef.current = false;

          setPushSubscription(cloudPushSub);
          workspaceRef.current = mergedCloudWorkspace;
          setWorkspace(mergedCloudWorkspace);
          setDrawingsRevision((r) => r + 1);

          const currentLocalPortfolio =
            portfolioRef.current.length > 0 ? portfolioRef.current : localPortfolioSnapshot;
          if (cloudPortfolio.exists && cloudPortfolio.holdings.length > 0) {
            explicitEmptyPortfolioRef.current = false;
            portfolioRef.current = cloudPortfolio.holdings;
            setPortfolio(cloudPortfolio.holdings);
          } else if (currentLocalPortfolio.length > 0) {
            explicitEmptyPortfolioRef.current = false;
            portfolioRef.current = currentLocalPortfolio;
            await saveCloudPortfolioHoldings(
              nextUser.uid,
              currentLocalPortfolio,
              mergedCloudWorkspace
            );
            setPortfolio(currentLocalPortfolio);
          } else {
            portfolioRef.current = [];
            setPortfolio([]);
          }

          if (cloudAlerts.length > 0) {
            setAlerts(cloudAlerts);
          } else if (localAlertsSnapshot.length > 0) {
            const merged = mergeAlerts(localAlertsSnapshot, cloudAlerts);
            setAlerts(merged);
            await Promise.all(
              merged.map((a) => createCloudAlert(nextUser.uid, a, mergedCloudWorkspace))
            );
          } else {
            setAlerts([]);
          }

          setSaveStatus('synced');

          const hasMergeableLocal =
            !isLocalMergeDismissed() &&
            hasUnmergedLocalDifferences(
              localSnapshot,
              mergedCloudWorkspace,
              localPortfolioSnapshot,
              cloudPortfolio.holdings
            );
          if (hasMergeableLocal) {
            setPendingLocalMerge({
              workspace: localSnapshot,
              portfolio: localPortfolioSnapshot,
            });
          } else {
            setPendingLocalMerge(null);
          }
        } else {
          // Brand new cloud account: seed parent workspace first, then subcollections seamlessly.
          const seedWorkspace =
            workspaceRef.current.watchlist.length > 0 ? workspaceRef.current : localSnapshot;
          setPushSubscription(null);
          await saveFullCloudWorkspace(nextUser.uid, seedWorkspace);
          if (localPortfolioSnapshot.length > 0) {
            await saveCloudPortfolioHoldings(nextUser.uid, localPortfolioSnapshot, seedWorkspace);
          }
          if (localAlertsSnapshot.length > 0) {
            await Promise.all(
              localAlertsSnapshot.map((a) => createCloudAlert(nextUser.uid, a, seedWorkspace))
            );
          }
          markLocalMergeDismissed();
          setPendingLocalMerge(null);
          setSaveStatus('synced');
        }
        cloudReadyUidRef.current = nextUser.uid;
        setCloudReadyUid(nextUser.uid);

        // Flush any display or workspace edits made before auth bootstrap completed.
        const queuedDisplay = pendingDisplaySyncRef.current;
        const queuedMeta = pendingMetaSyncRef.current;
        pendingDisplaySyncRef.current = null;
        pendingMetaSyncRef.current = false;
        if (queuedMeta) {
          void saveCloudWorkspaceMeta(nextUser.uid, workspaceRef.current, {
            allowEmptyWatchlist: explicitEmptyWatchlistRef.current,
          }).catch((err) => {
            if (isFirestoreOfflineError(err)) {
              setSaveStatus('local');
              return;
            }
            console.error(
              `Failed to flush deferred workspace sync [${extractFirestoreErrorCode(err) ?? 'unknown'}] (users/${nextUser.uid}):`,
              err
            );
            setSaveStatus('error');
          });
        } else if (queuedDisplay) {
          void saveCloudDisplaySettings(nextUser.uid, queuedDisplay, workspaceRef.current).catch(
            (err) => {
              if (isFirestoreOfflineError(err)) {
                setSaveStatus('local');
                return;
              }
              console.error(
                `Failed to flush deferred display sync [${extractFirestoreErrorCode(err) ?? 'unknown'}] (users/${nextUser.uid}):`,
                err
              );
              setSaveStatus('error');
            }
          );
        }
      } catch (err) {
        if (userRef.current?.uid !== nextUser.uid) return;
        if (isFirestoreOfflineError(err)) {
          setSaveStatus('local');
          cloudReadyUidRef.current = nextUser.uid;
          setCloudReadyUid(nextUser.uid);
          if (attempt < 1) {
            clearBootstrapRetry();
            retryTimer = window.setTimeout(() => {
              retryTimer = null;
              void bootstrapUserCloud(nextUser, attempt + 1);
            }, 3000);
          } else if (typeof window !== 'undefined' && !onlineHandler) {
            onlineHandler = () => {
              clearBootstrapRetry();
              void bootstrapUserCloud(nextUser, 0);
            };
            window.addEventListener('online', onlineHandler);
          }
          return;
        }
        console.error(
          `Cloud workspace load failed [${extractFirestoreErrorCode(err) ?? 'unknown'}] (users/${nextUser.uid}):`,
          err
        );
        setSaveStatus('error');
        cloudReadyUidRef.current = nextUser.uid;
        setCloudReadyUid(nextUser.uid);
      }
    };

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      clearBootstrapRetry();
      userRef.current = nextUser;
      authReadyRef.current = true;
      setUser(nextUser);
      setAuthReady(true);
      setAuthError(null);

      if (!nextUser) {
        if (metaSaveTimerRef.current !== null) {
          window.clearTimeout(metaSaveTimerRef.current);
          metaSaveTimerRef.current = null;
        }
        if (displaySaveTimerRef.current !== null) {
          window.clearTimeout(displaySaveTimerRef.current);
          displaySaveTimerRef.current = null;
        }
        inFlightMetaWritesRef.current = 0;
        if (portfolioSaveTimerRef.current !== null) {
          window.clearTimeout(portfolioSaveTimerRef.current);
          portfolioSaveTimerRef.current = null;
        }
        inFlightPortfolioWritesRef.current = 0;
        explicitEmptyPortfolioRef.current = false;
        pendingMetaSyncRef.current = false;
        pendingDisplaySyncRef.current = null;
        pendingWatchlistAddsRef.current.clear();
        pendingWatchlistRemovalsRef.current.clear();
        pendingWatchlistFlagsRef.current.clear();
        clearAllPendingWatchlistTimers();
        lastObservedRemoteUpdatedAtRef.current = 0;
        cloudReadyUidRef.current = null;
        setCloudReadyUid(null);
        setPendingLocalMerge(null);
        setPushSubscription(null);
        setSaveStatus('local');
        return;
      }

      void bootstrapUserCloud(nextUser, 0);
    });

    return () => {
      clearBootstrapRetry();
      unsub();
    };
  }, [demoMode, clearAllPendingWatchlistTimers]);

  // Live cross-device Firestore listener for workspace metadata
  useEffect(() => {
    if (!user || cloudReadyUid !== user.uid) return;

    const unsubscribe = subscribeToWorkspaceMeta(
      user.uid,
      (remoteMeta) => {
        // Ignore stale Firestore snapshots while a local metadata, display, or watchlist write is debounced or in-flight.
        if (
          metaSaveTimerRef.current !== null ||
          displaySaveTimerRef.current !== null ||
          inFlightMetaWritesRef.current > 0
        ) {
          return;
        }

        // Ignore cached local Firestore snapshots when we already have a non-empty watchlist
        // or pending local mutations so stale cache entries never overwrite live state.
        if (
          remoteMeta.fromCache &&
          (workspaceRef.current.watchlist.length > 0 ||
            pendingWatchlistAddsRef.current.size > 0 ||
            pendingWatchlistRemovalsRef.current.size > 0)
        ) {
          return;
        }

        // When a fresh server snapshot arrives after an offline blip, restore synced status.
        if (!remoteMeta.fromCache) {
          setSaveStatus((prev) => (prev === 'local' || prev === 'error' ? 'synced' : prev));
        }

        // Ignore out-of-order snapshots older than the newest server timestamp already observed.
        if (
          remoteMeta.updatedAt > 0 &&
          lastObservedRemoteUpdatedAtRef.current > 0 &&
          remoteMeta.updatedAt < lastObservedRemoteUpdatedAtRef.current
        ) {
          return;
        }
        if (remoteMeta.updatedAt > lastObservedRemoteUpdatedAtRef.current) {
          lastObservedRemoteUpdatedAtRef.current = remoteMeta.updatedAt;
        }

        // Clear any pending mutations that the remote snapshot now reflects.
        const remoteSet = new Set(remoteMeta.watchlist);
        for (const sym of Array.from(pendingWatchlistAddsRef.current)) {
          if (remoteSet.has(sym)) {
            pendingWatchlistAddsRef.current.delete(sym);
            clearPendingWatchlistTimer(`add:${sym}`);
          }
        }
        for (const sym of Array.from(pendingWatchlistRemovalsRef.current)) {
          if (!remoteSet.has(sym)) {
            pendingWatchlistRemovalsRef.current.delete(sym);
            clearPendingWatchlistTimer(`remove:${sym}`);
          }
        }

        const remoteFlags = remoteMeta.watchlistFlags ?? {};
        for (const [sym, pendingVal] of Array.from(pendingWatchlistFlagsRef.current.entries())) {
          const remoteVal: WatchlistFlagValue =
            remoteFlags[sym] !== undefined ? remoteFlags[sym] : null;
          if (remoteVal === pendingVal) {
            pendingWatchlistFlagsRef.current.delete(sym);
          }
        }

        setWorkspace((prev) => {
          const reconciledWatchlist = reconcileRemoteWatchlist(
            remoteMeta.watchlist,
            {
              adds: pendingWatchlistAddsRef.current,
              removals: pendingWatchlistRemovalsRef.current,
            },
            prev.watchlist
          );
          const reconciledFlags = reconcileRemoteWatchlistFlags(
            remoteMeta.watchlistFlags,
            pendingWatchlistFlagsRef.current,
            reconciledWatchlist
          );

          const watchlistChanged =
            JSON.stringify(prev.watchlist) !== JSON.stringify(reconciledWatchlist);
          const flagsChanged =
            JSON.stringify(prev.watchlistFlags ?? {}) !==
            JSON.stringify(reconciledFlags ?? {});
          const collapsedChanged =
            JSON.stringify(prev.collapsedWatchlistSections ?? {}) !==
            JSON.stringify(remoteMeta.collapsedWatchlistSections ?? {});
          const indicatorsChanged =
            JSON.stringify(prev.indicators) !== JSON.stringify(remoteMeta.indicators);
          const displayChanged =
            JSON.stringify(prev.display) !== JSON.stringify(remoteMeta.display);
          const marketBriefChanged =
            JSON.stringify(prev.marketBrief ?? null) !==
            JSON.stringify(remoteMeta.marketBrief ?? null);

          if (
            !watchlistChanged &&
            !flagsChanged &&
            !collapsedChanged &&
            !indicatorsChanged &&
            !displayChanged &&
            !marketBriefChanged
          ) {
            return prev;
          }

          const next: WorkspaceState = {
            ...prev,
            watchlist: reconciledWatchlist,
            watchlistFlags: reconciledFlags,
            collapsedWatchlistSections: remoteMeta.collapsedWatchlistSections,
            indicators: remoteMeta.indicators,
            display: remoteMeta.display,
            ...(remoteMeta.marketBrief ? { marketBrief: remoteMeta.marketBrief } : {}),
            updatedAt: remoteMeta.updatedAt,
          };
          workspaceRef.current = next;
          return next;
        });
        if (remoteMeta.pushSubscription !== undefined) {
          setPushSubscription(remoteMeta.pushSubscription);
        }
        if (
          pendingWatchlistAddsRef.current.size === 0 &&
          pendingWatchlistRemovalsRef.current.size === 0 &&
          pendingWatchlistFlagsRef.current.size === 0
        ) {
          setSaveStatus('synced');
        }
      },
      (err) => {
        console.error('Live workspace listener error:', err);
        setSaveStatus('error');
      }
    );

    return () => {
      unsubscribe();
    };
  }, [user, cloudReadyUid, clearPendingWatchlistTimer]);

  // Live cross-device Firestore listener for /users/{uid}/alerts
  useEffect(() => {
    if (!user || cloudReadyUid !== user.uid) {
      pendingAlertUpdatesRef.current.clear();
      pendingAlertDeletesRef.current.clear();
      return;
    }

    const unsubscribe = subscribeToAlerts(
      user.uid,
      (remoteAlerts) => {
        const reconciled = reconcileRemoteAlerts(
          remoteAlerts,
          pendingAlertUpdatesRef.current,
          pendingAlertDeletesRef.current
        );
        alertsRef.current = reconciled;
        setAlerts(reconciled);
        setSaveStatus('synced');
      },
      (err) => {
        console.error('Live alerts listener error:', err);
        setSaveStatus('error');
      }
    );

    return () => {
      unsubscribe();
    };
  }, [user, cloudReadyUid]);

  // Live cross-device Firestore listener for /users/{uid}/portfolio/holdings
  useEffect(() => {
    if (!user || cloudReadyUid !== user.uid) return;

    const unsubscribe = subscribeToPortfolioHoldings(
      user.uid,
      (remoteHoldings) => {
        const { holdings: reconciled, acceptedRemote } = reconcileRemotePortfolioHoldings(
          portfolioRef.current,
          remoteHoldings,
          {
            allowEmptyRemote: explicitEmptyPortfolioRef.current,
            hasPendingLocalWrite:
              portfolioSaveTimerRef.current !== null || inFlightPortfolioWritesRef.current > 0,
          }
        );
        if (!acceptedRemote) return;
        if (areHoldingsEqual(portfolioRef.current, reconciled)) return;
        if (reconciled.length > 0) {
          explicitEmptyPortfolioRef.current = false;
        }
        portfolioRef.current = reconciled;
        setPortfolio(reconciled);
        setSaveStatus('synced');
      },
      (err) => {
        console.error('Live portfolio listener error:', err);
        setSaveStatus('error');
      }
    );

    return () => {
      unsubscribe();
    };
  }, [user, cloudReadyUid]);

  // Live cross-device Firestore listener attached ONLY to the currently active symbol's drawings doc.
  useEffect(() => {
    if (!user || cloudReadyUid !== user.uid) return;

    const currentSymbol = workspace.activeSymbol;
    const unsubscribe = subscribeToSymbolDrawings(
      user.uid,
      currentSymbol,
      (sym, remoteDrawings) => {
        const existing = workspaceRef.current.drawingsBySymbol[sym] ?? [];
        if (areDrawingsEqual(existing, remoteDrawings)) {
          return;
        }

        setWorkspace((prev) => {
          const nextMap = { ...prev.drawingsBySymbol };
          if (remoteDrawings.length > 0) {
            nextMap[sym] = remoteDrawings;
          } else {
            delete nextMap[sym];
          }
          const next: WorkspaceState = {
            ...prev,
            drawingsBySymbol: nextMap,
            updatedAt: Date.now(),
          };
          workspaceRef.current = next;
          return next;
        });
        setDrawingsRevision((r) => r + 1);
        setSaveStatus('synced');
      },
      (err) => {
        console.error(`Live drawings listener error for ${currentSymbol}:`, err);
        setSaveStatus('error');
      }
    );

    return () => {
      unsubscribe();
    };
  }, [user, cloudReadyUid, workspace.activeSymbol]);

  // Debounced cloud sync for workspace metadata (always reads latest workspaceRef so it never overwrites newer Watchlist edits)
  const scheduleCloudMetaSave = useCallback(() => {
    const currentUser = userRef.current;
    if (!currentUser) {
      setSaveStatus('local');
      return;
    }

    // Wait for Firebase Auth & initial cloud bootstrap before writing to Firestore.
    if (!authReadyRef.current || cloudReadyUidRef.current !== currentUser.uid) {
      pendingMetaSyncRef.current = true;
      return;
    }

    setSaveStatus('saving');
    if (metaSaveTimerRef.current !== null) {
      window.clearTimeout(metaSaveTimerRef.current);
    }
    metaSaveTimerRef.current = window.setTimeout(async () => {
      metaSaveTimerRef.current = null;
      const activeUser = userRef.current;
      if (!activeUser || cloudReadyUidRef.current !== activeUser.uid) return;
      inFlightMetaWritesRef.current += 1;
      try {
        await saveCloudWorkspaceMeta(activeUser.uid, workspaceRef.current, {
          allowEmptyWatchlist: explicitEmptyWatchlistRef.current,
        });
        if (
          metaSaveTimerRef.current === null &&
          displaySaveTimerRef.current === null &&
          inFlightMetaWritesRef.current === 1 &&
          pendingWatchlistAddsRef.current.size === 0 &&
          pendingWatchlistRemovalsRef.current.size === 0 &&
          pendingWatchlistFlagsRef.current.size === 0
        ) {
          setSaveStatus('synced');
        }
      } catch (err) {
        console.error(
          `Failed to sync workspace metadata [${extractFirestoreErrorCode(err) ?? 'unknown'}] (users/${activeUser.uid}):`,
          err
        );
        setSaveStatus('error');
      } finally {
        inFlightMetaWritesRef.current = Math.max(0, inFlightMetaWritesRef.current - 1);
      }
    }, 400);
  }, []);

  // Dedicated debounced cloud sync for Display & Typography preferences so font-size
  // slider updates only write sanitized display fields and never break localStorage on failure.
  const scheduleCloudDisplaySave = useCallback((nextDisplay: ChartDisplaySettings) => {
    const currentUser = userRef.current;
    if (!currentUser) {
      setSaveStatus('local');
      return;
    }

    if (!authReadyRef.current || cloudReadyUidRef.current !== currentUser.uid) {
      pendingDisplaySyncRef.current = nextDisplay;
      return;
    }

    setSaveStatus('saving');
    if (displaySaveTimerRef.current !== null) {
      window.clearTimeout(displaySaveTimerRef.current);
    }
    displaySaveTimerRef.current = window.setTimeout(async () => {
      displaySaveTimerRef.current = null;
      const activeUser = userRef.current;
      if (!activeUser || cloudReadyUidRef.current !== activeUser.uid) return;
      inFlightMetaWritesRef.current += 1;
      try {
        await saveCloudDisplaySettings(
          activeUser.uid,
          workspaceRef.current.display,
          workspaceRef.current
        );
        if (
          metaSaveTimerRef.current === null &&
          displaySaveTimerRef.current === null &&
          inFlightMetaWritesRef.current === 1 &&
          pendingWatchlistAddsRef.current.size === 0 &&
          pendingWatchlistRemovalsRef.current.size === 0 &&
          pendingWatchlistFlagsRef.current.size === 0
        ) {
          setSaveStatus('synced');
        }
      } catch (err) {
        console.error(
          `Failed to sync display preferences [${extractFirestoreErrorCode(err) ?? 'unknown'}] (users/${activeUser.uid}):`,
          err
        );
        setSaveStatus('error');
      } finally {
        inFlightMetaWritesRef.current = Math.max(0, inFlightMetaWritesRef.current - 1);
      }
    }, 300);
  }, []);

  // Debounced cloud sync for portfolio holdings
  const scheduleCloudPortfolioSave = useCallback(() => {
    const currentUser = userRef.current;
    if (!currentUser) {
      setSaveStatus('local');
      return;
    }

    setSaveStatus('saving');
    if (portfolioSaveTimerRef.current !== null) {
      window.clearTimeout(portfolioSaveTimerRef.current);
    }
    portfolioSaveTimerRef.current = window.setTimeout(async () => {
      portfolioSaveTimerRef.current = null;
      const activeUser = userRef.current;
      if (!activeUser) return;
      inFlightPortfolioWritesRef.current += 1;
      try {
        await saveCloudPortfolioHoldings(
          activeUser.uid,
          portfolioRef.current,
          workspaceRef.current,
          { allowEmpty: explicitEmptyPortfolioRef.current }
        );
        if (portfolioSaveTimerRef.current === null && inFlightPortfolioWritesRef.current <= 1) {
          setSaveStatus('synced');
        }
      } catch (err) {
        console.error('Failed to sync portfolio holdings:', err);
        setSaveStatus('error');
      } finally {
        inFlightPortfolioWritesRef.current = Math.max(0, inFlightPortfolioWritesRef.current - 1);
      }
    }, 300);
  }, []);

  const updateWorkspaceMeta = useCallback(
    (updater: (prev: WorkspaceState) => WorkspaceState) => {
      const now = Date.now();
      const nextPreview: WorkspaceState = { ...updater(workspaceRef.current), updatedAt: now };
      workspaceRef.current = nextPreview;
      if (!demoMode) {
        saveLocalWorkspace(nextPreview, { allowEmptyWatchlist: explicitEmptyWatchlistRef.current });
      }
      setWorkspace((prev) => {
        const next: WorkspaceState = { ...updater(prev), updatedAt: now };
        workspaceRef.current = next;
        return next;
      });
      if (!demoMode) {
        scheduleCloudMetaSave();
      }
    },
    [demoMode, scheduleCloudMetaSave]
  );

  const updatePortfolio = useCallback(
    (updater: (prev: PortfolioHolding[]) => PortfolioHolding[]) => {
      const next = sanitizeHoldingsList(updater(portfolioRef.current));
      explicitEmptyPortfolioRef.current = next.length === 0;
      portfolioRef.current = next;
      if (!demoMode) {
        saveLocalPortfolio(next, { allowEmpty: explicitEmptyPortfolioRef.current });
      }
      setPortfolio(next);
      if (!demoMode) {
        scheduleCloudPortfolioSave();
      }
    },
    [demoMode, scheduleCloudPortfolioSave]
  );

  const registerAssetMeta = useCallback(
    (pair?: MarketPair, stockInfo?: StockSearchResult) => {
      if (pair) {
        if (pair.source === 'dex') {
          setDexPairs((prev) => ({ ...prev, [pair.symbol]: pair }));
        }
        if (typeof pair.priceUsd === 'number' && Number.isFinite(pair.priceUsd)) {
          setQuote(pair.symbol, {
            symbol: pair.symbol,
            price: pair.priceUsd,
            changePct: typeof pair.change24h === 'number' ? pair.change24h : 0,
            updatedAt: Date.now(),
          });
        }
      }
      if (stockInfo) {
        setStockMeta((prev) => ({ ...prev, [stockInfo.symbol]: stockInfo }));
      }
    },
    []
  );

  const handleSelectSymbol = useCallback(
    (symbol: string, pair?: MarketPair, stockInfo?: StockSearchResult) => {
      const normalized = normalizeWatchlistSymbol(symbol) ?? symbol.trim();
      if (!normalized) return;
      registerAssetMeta(
        pair ? { ...pair, symbol: normalized } : undefined,
        stockInfo ? { ...stockInfo, symbol: normalized } : undefined
      );
      setPortfolioOpen(false);
      setMobileTab('chart');
      if (normalized === workspaceRef.current.activeSymbol) return;
      setActiveBarsSummary(null);
      updateWorkspaceMeta((prev) => ({ ...prev, activeSymbol: normalized }));
    },
    [registerAssetMeta, updateWorkspaceMeta]
  );

  // % Performance Overlay (Compare Mode) handlers — pinned across chart switches
  const handleAddCompareOverlay = useCallback((rawSymbol: string) => {
    const normalized = normalizeWatchlistSymbol(rawSymbol) ?? rawSymbol.trim();
    if (!normalized) return;
    setCompareOverlays((prev) => {
      if (prev.some((item) => item.symbol === normalized)) {
        return prev.map((item) =>
          item.symbol === normalized ? { ...item, visible: true } : item
        );
      }
      if (prev.length >= MAX_COMPARE_OVERLAYS) return prev;
      const usedColors = new Set(prev.map((item) => item.color));
      const nextColor =
        COMPARE_OVERLAY_COLORS.find((c) => !usedColors.has(c)) ??
        COMPARE_OVERLAY_COLORS[prev.length % COMPARE_OVERLAY_COLORS.length];
      return [...prev, { symbol: normalized, color: nextColor, visible: true }];
    });
  }, []);

  const handleToggleCompareVisibility = useCallback((symbol: string) => {
    setCompareOverlays((prev) =>
      prev.map((item) =>
        item.symbol === symbol ? { ...item, visible: !item.visible } : item
      )
    );
  }, []);

  const handleRemoveCompareOverlay = useCallback((symbol: string) => {
    setCompareOverlays((prev) => prev.filter((item) => item.symbol !== symbol));
  }, []);

  const handleClearCompareOverlays = useCallback(() => {
    setCompareOverlays([]);
  }, []);

  // Open symbol when user clicks a browser / service worker push notification
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; symbol?: string } | null;
      if (data?.type === 'VINNIEVIEW_OPEN_SYMBOL' && typeof data.symbol === 'string' && data.symbol) {
        handleSelectSymbol(data.symbol);
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
  }, [handleSelectSymbol]);

  const handleSelectInterval = useCallback(
    (interval: TimeframeInterval) => {
      setPortfolioOpen(false);
      setMobileTab('chart');
      if (interval === workspaceRef.current.activeInterval) return;
      updateWorkspaceMeta((prev) => ({ ...prev, activeInterval: interval }));
    },
    [updateWorkspaceMeta]
  );

  // Reset mobile 1W/1M point-annotations override whenever the active timeframe changes
  useEffect(() => {
    setMobilePointAnnotationsOverride(null);
  }, [workspace.activeInterval]);

  const mobilePointAnnotationsVisible = resolveMobileChartDeclutterState({
    isPhoneChart: true,
    interval: workspace.activeInterval,
    drawingsHidden,
    userShowTradeMarkers: true,
    mobilePointAnnotationsOverride,
  }).pointAnnotationsVisible;

  const handleToggleMobilePointAnnotations = useCallback(() => {
    if (drawingsHidden) {
      setDrawingsHidden(false);
      setMobilePointAnnotationsOverride(true);
      return;
    }
    setMobilePointAnnotationsOverride((prev) => {
      const currentlyVisible = resolveMobileChartDeclutterState({
        isPhoneChart: true,
        interval: workspaceRef.current.activeInterval,
        drawingsHidden: false,
        userShowTradeMarkers: true,
        mobilePointAnnotationsOverride: prev,
      }).pointAnnotationsVisible;
      return !currentlyVisible;
    });
  }, [drawingsHidden]);

  const handleSelectSymbolAndInterval = useCallback(
    (symbol: string, interval?: TimeframeInterval) => {
      const normalized = normalizeWatchlistSymbol(symbol) ?? symbol.trim();
      if (!normalized) return;
      setPortfolioOpen(false);
      setMobileTab('chart');
      const cur = workspaceRef.current;
      const symbolChanged = normalized !== cur.activeSymbol;
      const intervalChanged = Boolean(interval && interval !== cur.activeInterval);
      if (!symbolChanged && !intervalChanged) return;
      if (symbolChanged) setActiveBarsSummary(null);
      updateWorkspaceMeta((prev) => ({
        ...prev,
        activeSymbol: normalized,
        ...(interval ? { activeInterval: interval } : {}),
      }));
    },
    [updateWorkspaceMeta]
  );

  // Price & Dynamic EMA Alerts CRUD + Horizontal Line / EMA Legend triggers + Web Push subscription sync
  const handleCreateAlert = useCallback(async (input: CreateAlertInput) => {
    const now = Date.now();
    const isEma = input.alertType === 'ema' || isCronEmaCondition(input.condition);
    const emaCondition: EmaAlertCondition = isCronEmaCondition(input.condition)
      ? input.condition
      : 'crosses_above';
    const initialEmaVal =
      typeof input.lastEmaValue === 'number' && Number.isFinite(input.lastEmaValue) && input.lastEmaValue > 0
        ? input.lastEmaValue
        : Number.isFinite(input.targetPrice) && input.targetPrice > 0
          ? input.targetPrice
          : 0;

    const newAlert: PriceAlert = isEma
      ? {
          id: generateAlertId(),
          symbol: input.symbol,
          source: resolveAlertSource(input.symbol),
          alertType: 'ema',
          condition: emaCondition,
          targetPrice: initialEmaVal,
          emaPeriod: Math.max(2, Math.min(500, Math.trunc(input.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD))),
          emaTimeframe: input.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME,
          emaTriggerOn: input.emaTriggerOn === 'live_price' ? 'live_price' : 'candle_close',
          ...(emaCondition === 'within_pct'
            ? {
                withinPct:
                  typeof input.withinPct === 'number' && Number.isFinite(input.withinPct)
                    ? Number(input.withinPct.toFixed(2))
                    : DEFAULT_EMA_WITHIN_PCT,
              }
            : {}),
          ...(initialEmaVal > 0 ? { lastEmaValue: initialEmaVal } : {}),
          ...(input.note ? { note: input.note.trim().slice(0, 200) } : {}),
          active: true,
          triggeredAt: null,
          createdAt: now,
          updatedAt: now,
        }
      : {
          id: generateAlertId(),
          symbol: input.symbol,
          source: resolveAlertSource(input.symbol),
          alertType: 'price',
          condition: input.condition,
          targetPrice: input.targetPrice,
          ...(input.note ? { note: input.note.trim().slice(0, 200) } : {}),
          active: true,
          triggeredAt: null,
          createdAt: now,
          updatedAt: now,
        };

    const nextAlerts = [newAlert, ...alertsRef.current].slice(0, MAX_ALERTS);
    alertsRef.current = nextAlerts;
    setAlerts(nextAlerts);

    const currentUser = userRef.current;
    if (currentUser) {
      pendingAlertUpdatesRef.current.set(newAlert.id, newAlert);
      setSaveStatus('saving');
      try {
        await createCloudAlert(currentUser.uid, newAlert, workspaceRef.current);
        setSaveStatus('synced');
      } catch (err) {
        console.error('Failed to save cloud alert:', err);
        setSaveStatus('error');
      } finally {
        if (pendingAlertUpdatesRef.current.get(newAlert.id) === newAlert) {
          pendingAlertUpdatesRef.current.delete(newAlert.id);
        }
      }
    }
  }, []);

  const handleToggleAlert = useCallback((alertId: string) => {
    const existing = alertsRef.current.find((a) => a.id === alertId);
    if (!existing) return;

    const now = Date.now();
    const updatedItem: PriceAlert = {
      ...existing,
      active: !existing.active,
      updatedAt: now,
    };
    const nextAlerts = alertsRef.current.map((a) => (a.id === alertId ? updatedItem : a));
    alertsRef.current = nextAlerts;
    setAlerts(nextAlerts);

    const currentUser = userRef.current;
    if (currentUser) {
      pendingAlertUpdatesRef.current.set(updatedItem.id, updatedItem);
      setSaveStatus('saving');
      void updateCloudAlert(currentUser.uid, updatedItem)
        .then(() => setSaveStatus('synced'))
        .catch((err) => {
          console.error('Failed to toggle cloud alert:', err);
          setSaveStatus('error');
        })
        .finally(() => {
          if (pendingAlertUpdatesRef.current.get(updatedItem.id) === updatedItem) {
            pendingAlertUpdatesRef.current.delete(updatedItem.id);
          }
        });
    }
  }, []);

  const handleRearmAlert = useCallback((alertId: string) => {
    const existing = alertsRef.current.find((a) => a.id === alertId);
    if (!existing) return;

    const now = Date.now();
    const updatedItem: PriceAlert = {
      ...existing,
      active: true,
      triggeredAt: null,
      updatedAt: now,
    };
    const nextAlerts = alertsRef.current.map((a) => (a.id === alertId ? updatedItem : a));
    alertsRef.current = nextAlerts;
    setAlerts(nextAlerts);

    const currentUser = userRef.current;
    if (currentUser) {
      pendingAlertUpdatesRef.current.set(updatedItem.id, updatedItem);
      setSaveStatus('saving');
      void updateCloudAlert(currentUser.uid, updatedItem)
        .then(() => setSaveStatus('synced'))
        .catch((err) => {
          console.error('Failed to re-arm cloud alert:', err);
          setSaveStatus('error');
        })
        .finally(() => {
          if (pendingAlertUpdatesRef.current.get(updatedItem.id) === updatedItem) {
            pendingAlertUpdatesRef.current.delete(updatedItem.id);
          }
        });
    }
  }, []);

  const handleUpdateAlert = useCallback((alertId: string, patch: ChartAlertEditPatch) => {
    const existing = alertsRef.current.find((a) => a.id === alertId);
    if (!existing) return;

    const emaMode = isEmaAlert(existing);
    if (
      !emaMode &&
      patch.targetPrice !== undefined &&
      (!Number.isFinite(patch.targetPrice) || patch.targetPrice <= 0 || patch.targetPrice > 1e12)
    ) {
      return;
    }

    if (
      emaMode &&
      patch.emaPeriod !== undefined &&
      (!Number.isFinite(patch.emaPeriod) || patch.emaPeriod < 2 || patch.emaPeriod > 500)
    ) {
      return;
    }

    const now = Date.now();
    const nextNote =
      patch.note !== undefined ? patch.note.trim().slice(0, 200) : existing.note;
    const nextCondition = patch.condition ?? existing.condition;

    const updatedItem: PriceAlert = emaMode
      ? {
          ...existing,
          alertType: 'ema',
          condition: nextCondition,
          emaPeriod:
            patch.emaPeriod !== undefined
              ? Math.trunc(patch.emaPeriod)
              : existing.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD,
          emaTimeframe: patch.emaTimeframe ?? existing.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME,
          emaTriggerOn: patch.emaTriggerOn ?? existing.emaTriggerOn ?? 'candle_close',
          withinPct:
            nextCondition === 'within_pct'
              ? patch.withinPct !== undefined &&
                Number.isFinite(patch.withinPct) &&
                patch.withinPct >= 0.05 &&
                patch.withinPct <= 25
                ? Number(patch.withinPct.toFixed(2))
                : existing.withinPct ?? DEFAULT_EMA_WITHIN_PCT
              : undefined,
          ...(nextNote ? { note: nextNote } : { note: undefined }),
          updatedAt: now,
        }
      : {
          ...existing,
          condition: nextCondition,
          targetPrice: patch.targetPrice ?? existing.targetPrice,
          ...(nextNote ? { note: nextNote } : { note: undefined }),
          updatedAt: now,
        };

    const nextAlerts = alertsRef.current.map((a) => (a.id === alertId ? updatedItem : a));
    alertsRef.current = nextAlerts;
    setAlerts(nextAlerts);

    const currentUser = userRef.current;
    if (currentUser) {
      pendingAlertUpdatesRef.current.set(updatedItem.id, updatedItem);
      setSaveStatus('saving');
      void updateCloudAlert(currentUser.uid, updatedItem)
        .then(() => setSaveStatus('synced'))
        .catch((err) => {
          console.error('Failed to update cloud alert:', err);
          setSaveStatus('error');
        })
        .finally(() => {
          if (pendingAlertUpdatesRef.current.get(updatedItem.id) === updatedItem) {
            pendingAlertUpdatesRef.current.delete(updatedItem.id);
          }
        });
    }
  }, []);

  const handleDeleteAlert = useCallback((alertId: string) => {
    const nextAlerts = alertsRef.current.filter((a) => a.id !== alertId);
    alertsRef.current = nextAlerts;
    setAlerts(nextAlerts);
    pendingAlertUpdatesRef.current.delete(alertId);

    const currentUser = userRef.current;
    if (currentUser) {
      pendingAlertDeletesRef.current.add(alertId);
      setSaveStatus('saving');
      void deleteCloudAlert(currentUser.uid, alertId)
        .then(() => setSaveStatus('synced'))
        .catch((err) => {
          console.error('Failed to delete cloud alert:', err);
          setSaveStatus('error');
        })
        .finally(() => {
          pendingAlertDeletesRef.current.delete(alertId);
        });
    }
  }, []);

  const handleCreateAlertAtPrice = useCallback(
    (symbol: string, price: number, note?: string) => {
      setAlertDraft({ symbol, alertType: 'price', targetPrice: price, note });
      setHasUnreadAlertTrigger(false);
      if (isMobileViewport) {
        setMobileTab('alerts');
      } else {
        setAlertsOpen(true);
      }
    },
    [isMobileViewport]
  );

  const handleCreateEmaAlert = useCallback(
    (symbol: string, period: number, timeframe: TimeframeInterval) => {
      setAlertDraft({
        symbol,
        alertType: 'ema',
        emaPeriod: period,
        emaTimeframe: timeframe,
        condition: 'crosses_above',
        emaTriggerOn: 'candle_close',
      });
      setHasUnreadAlertTrigger(false);
      if (isMobileViewport) {
        setMobileTab('alerts');
      } else {
        setAlertsOpen(true);
      }
    },
    [isMobileViewport]
  );

  const handleUpdatePushSubscription = useCallback(
    async (sub: PushSubscriptionRecord | null) => {
      setPushSubscription(sub);
      const currentUser = userRef.current;
      if (currentUser) {
        setSaveStatus('saving');
        try {
          await saveCloudPushSubscription(currentUser.uid, sub, workspaceRef.current);
          setSaveStatus('synced');
        } catch (err) {
          console.error('Failed to save push subscription:', err);
          setSaveStatus('error');
        }
      }
    },
    []
  );

  const handleIndicatorsChange = useCallback(
    (indicators: IndicatorSettings) => {
      updateWorkspaceMeta((prev) => ({ ...prev, indicators }));
    },
    [updateWorkspaceMeta]
  );

  const handleToggleIndicatorVisible = useCallback((key: IndicatorKey) => {
    setHiddenIndicators((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  const handleRemoveIndicator = useCallback(
    (key: IndicatorKey) => {
      setHiddenIndicators((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      updateWorkspaceMeta((prev) => ({
        ...prev,
        indicators: {
          ...prev.indicators,
          [key]: { ...prev.indicators[key], enabled: false },
        },
      }));
    },
    [updateWorkspaceMeta]
  );

  const handleRemoveAllIndicators = useCallback(() => {
    setHiddenIndicators({});
    updateWorkspaceMeta((prev) => ({
      ...prev,
      indicators: {
        ema: { ...prev.indicators.ema, enabled: false },
        sma: { ...prev.indicators.sma, enabled: false },
        boll: { ...prev.indicators.boll, enabled: false },
        vwap: { ...prev.indicators.vwap, enabled: false },
        vol: { ...prev.indicators.vol, enabled: false },
        rsi: { ...prev.indicators.rsi, enabled: false },
        macd: { ...prev.indicators.macd, enabled: false },
        ...(prev.indicators.legendTypography
          ? { legendTypography: prev.indicators.legendTypography }
          : {}),
      },
    }));
  }, [updateWorkspaceMeta]);

  const handleDisplayChange = useCallback(
    (display: ChartDisplaySettings) => {
      const cleanDisplay = sanitizeDisplay(display);
      const now = Date.now();
      const nextPreview: WorkspaceState = {
        ...workspaceRef.current,
        display: cleanDisplay,
        updatedAt: now,
      };
      workspaceRef.current = nextPreview;
      if (!demoMode) {
        saveLocalWorkspace(nextPreview, { allowEmptyWatchlist: explicitEmptyWatchlistRef.current });
      }
      setWorkspace((prev) => {
        const next: WorkspaceState = {
          ...prev,
          display: cleanDisplay,
          updatedAt: now,
        };
        workspaceRef.current = next;
        return next;
      });
      if (!demoMode) {
        scheduleCloudDisplaySave(cleanDisplay);
      }
    },
    [demoMode, scheduleCloudDisplaySave]
  );

  const handleToggleTradeMarkers = useCallback(() => {
    const curr = workspaceRef.current.display;
    handleDisplayChange({
      ...curr,
      showTradeMarkers: curr.showTradeMarkers === false,
    });
  }, [handleDisplayChange]);

  const handleToggleAvgEntryLine = useCallback(() => {
    const curr = workspaceRef.current.display;
    handleDisplayChange({
      ...curr,
      showAvgEntryLine: curr.showAvgEntryLine === false,
    });
  }, [handleDisplayChange]);

  const handleMarketBriefChange = useCallback((brief: MarketBriefSettings) => {
    const cleanBrief = sanitizeMarketBriefSettings(brief);
    const now = Date.now();
    const next: WorkspaceState = {
      ...workspaceRef.current,
      marketBrief: cleanBrief,
      updatedAt: now,
    };
    workspaceRef.current = next;
    if (!demoMode) {
      saveLocalWorkspace(next, { allowEmptyWatchlist: explicitEmptyWatchlistRef.current });
    }
    setWorkspace((prev) => {
      const updated: WorkspaceState = {
        ...prev,
        marketBrief: cleanBrief,
        updatedAt: now,
      };
      workspaceRef.current = updated;
      return updated;
    });

    const currentUser = userRef.current;
    if (!currentUser || !authReadyRef.current || cloudReadyUidRef.current !== currentUser.uid) {
      setSaveStatus(currentUser ? 'saving' : 'local');
      return;
    }

    setSaveStatus('saving');
    inFlightMetaWritesRef.current += 1;
    void saveCloudMarketBrief(currentUser.uid, cleanBrief, next)
      .then(() => {
        if (
          metaSaveTimerRef.current === null &&
          displaySaveTimerRef.current === null &&
          inFlightMetaWritesRef.current === 1 &&
          pendingWatchlistAddsRef.current.size === 0 &&
          pendingWatchlistRemovalsRef.current.size === 0 &&
          pendingWatchlistFlagsRef.current.size === 0
        ) {
          setSaveStatus('synced');
        }
      })
      .catch((err) => {
        console.error(
          `Failed to sync market brief preferences [${extractFirestoreErrorCode(err) ?? 'unknown'}] (users/${currentUser.uid}):`,
          err
        );
        setSaveStatus('error');
      })
      .finally(() => {
        inFlightMetaWritesRef.current = Math.max(0, inFlightMetaWritesRef.current - 1);
      });
  }, []);

  // Sync Scheduled Market Brief settings, watchlist, and minimal portfolio to server + cold-start mirror
  const briefSyncKey = useMemo(
    () =>
      JSON.stringify({
        settings: sanitizeMarketBriefSettings(workspace.marketBrief),
        watchlist: workspace.watchlist,
        portfolio: portfolio.map((h) => ({
          symbol: h.symbol,
          assetType: h.assetType,
          quantity: h.quantity,
          avgBuyPrice: h.avgBuyPrice,
          currency: h.currency,
        })),
      }),
    [workspace.marketBrief, workspace.watchlist, portfolio]
  );

  useEffect(() => {
    if (!user || cloudReadyUid !== user.uid) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const idToken = await user.getIdToken();
          if (cancelled) return;
          await fetch('/api/brief/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: briefSyncKey,
          });
        } catch {
          // Best-effort cold-start mirror sync
        }
      })();
    }, 650);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [user, cloudReadyUid, briefSyncKey]);

  const handleTogglePriceScale = useCallback(() => {
    const prev = workspaceRef.current;
    const cleanDisplay = sanitizeDisplay({
      ...prev.display,
      priceScale: prev.display.priceScale === 'logarithm' ? 'normal' : 'logarithm',
    });
    const now = Date.now();
    const nextPreview: WorkspaceState = {
      ...prev,
      display: cleanDisplay,
      updatedAt: now,
    };
    workspaceRef.current = nextPreview;
    if (!demoMode) {
      saveLocalWorkspace(nextPreview, { allowEmptyWatchlist: explicitEmptyWatchlistRef.current });
    }
    setWorkspace((curr) => {
      const next: WorkspaceState = {
        ...curr,
        display: cleanDisplay,
        updatedAt: now,
      };
      workspaceRef.current = next;
      return next;
    });
    scheduleCloudDisplaySave(cleanDisplay);
  }, [scheduleCloudDisplaySave]);

  const persistImmediateWatchlistChange = useCallback(
    (
      next: WorkspaceState,
      onSuccess?: () => void,
      label = 'update watchlist',
      options?: { allowEmptyWatchlist?: boolean }
    ) => {
      const currentUser = userRef.current;
      if (!currentUser) {
        setSaveStatus('local');
        return;
      }
      if (!authReadyRef.current || cloudReadyUidRef.current !== currentUser.uid) {
        pendingMetaSyncRef.current = true;
        setSaveStatus('saving');
        return;
      }
      setSaveStatus('saving');
      inFlightMetaWritesRef.current += 1;
      void saveCloudWatchlistUpdate(currentUser.uid, next, options)
        .then(() => {
          onSuccess?.();
          if (
            metaSaveTimerRef.current === null &&
            inFlightMetaWritesRef.current <= 1 &&
            pendingWatchlistAddsRef.current.size === 0 &&
            pendingWatchlistRemovalsRef.current.size === 0 &&
            pendingWatchlistFlagsRef.current.size === 0
          ) {
            setSaveStatus('synced');
          }
        })
        .catch((err) => {
          console.error(`[Watchlist] Failed to ${label} in Firestore:`, err);
          setSaveStatus('error');
        })
        .finally(() => {
          inFlightMetaWritesRef.current = Math.max(0, inFlightMetaWritesRef.current - 1);
        });
    },
    []
  );

  const handleAddWatchlistSymbol = useCallback(
    (
      symbol: string,
      pair?: MarketPair,
      stockInfo?: StockSearchResult,
      options?: { activate?: boolean }
    ) => {
      const shouldActivate = options?.activate !== false;
      const appended = appendWatchlistSymbol(workspaceRef.current.watchlist, symbol);
      const normalized = appended.addedSymbol;
      if (!normalized) {
        console.error('[Watchlist] Rejected invalid symbol:', symbol);
        return;
      }

      try {
        registerAssetMeta(
          pair ? { ...pair, symbol: normalized } : undefined,
          stockInfo ? { ...stockInfo, symbol: normalized } : undefined
        );
      } catch {
        // Never allow optional metadata registration to abort adding the symbol
      }

      if (shouldActivate) {
        setPortfolioOpen(false);
        setSymbolSearchOpen(false);
        setMobileTab('chart');
      }

      const symbolChanged = shouldActivate && normalized !== workspaceRef.current.activeSymbol;
      if (symbolChanged) {
        setActiveBarsSummary(null);
      }

      if (!appended.changed) {
        if (symbolChanged) {
          updateWorkspaceMeta((prev) => ({ ...prev, activeSymbol: normalized }));
        }
        return;
      }

      explicitEmptyWatchlistRef.current = false;
      const now = Date.now();
      const nextActiveSymbol = shouldActivate ? normalized : workspaceRef.current.activeSymbol;
      const next: WorkspaceState = {
        ...workspaceRef.current,
        activeSymbol: nextActiveSymbol,
        watchlist: appended.watchlist,
        updatedAt: now,
      };
      workspaceRef.current = next;
      if (!demoMode) {
        saveLocalWorkspace(next);
      }
      setWorkspace((prev) => {
        const res = appendWatchlistSymbol(prev.watchlist, normalized);
        const updated: WorkspaceState = {
          ...prev,
          activeSymbol: shouldActivate ? normalized : prev.activeSymbol,
          watchlist: res.watchlist,
          updatedAt: now,
        };
        workspaceRef.current = updated;
        return updated;
      });

      clearPendingWatchlistTimer(`remove:${normalized}`);
      pendingWatchlistAddsRef.current.add(normalized);
      pendingWatchlistRemovalsRef.current.delete(normalized);

      const currentUser = userRef.current;
      if (demoMode || !currentUser) {
        setSaveStatus('local');
        return;
      }
      if (!authReadyRef.current || cloudReadyUidRef.current !== currentUser.uid) {
        pendingMetaSyncRef.current = true;
        setSaveStatus('saving');
        return;
      }

      setSaveStatus('saving');
      inFlightMetaWritesRef.current += 1;
      void addCloudWatchlistSymbol(currentUser.uid, normalized, next)
        .then(() => {
          // Keep the added symbol protected from stale pre-write snapshots until the
          // confirming onSnapshot arrives (or the safety timeout expires).
          schedulePendingWatchlistCleanup(`add:${normalized}`, () => {
            pendingWatchlistAddsRef.current.delete(normalized);
            if (
              metaSaveTimerRef.current === null &&
              inFlightMetaWritesRef.current === 0 &&
              pendingWatchlistAddsRef.current.size === 0 &&
              pendingWatchlistRemovalsRef.current.size === 0 &&
              pendingWatchlistFlagsRef.current.size === 0
            ) {
              setSaveStatus('synced');
            }
          });
          if (metaSaveTimerRef.current === null && inFlightMetaWritesRef.current <= 1) {
            setSaveStatus('synced');
          }
        })
        .catch((err) => {
          console.error('[Watchlist] Failed to add symbol to Firestore:', normalized, err);
          setSaveStatus('error');
        })
        .finally(() => {
          inFlightMetaWritesRef.current = Math.max(0, inFlightMetaWritesRef.current - 1);
        });
    },
    [
      demoMode,
      registerAssetMeta,
      updateWorkspaceMeta,
      clearPendingWatchlistTimer,
      schedulePendingWatchlistCleanup,
    ]
  );

  const handleRemoveWatchlistSymbol = useCallback(
    (symbol: string) => {
      let target = typeof symbol === 'string' ? symbol.trim() : '';
      try {
        target = normalizeWatchlistSymbol(symbol) ?? target;
      } catch {
        // Keep raw trimmed target if normalization throws
      }
      if (!target) return;

      const prev = workspaceRef.current;
      const nextWatchlist = removeWatchlistSymbol(prev.watchlist, symbol);
      const isExplicitEmpty = nextWatchlist.length === 0 && prev.watchlist.length <= 1;
      explicitEmptyWatchlistRef.current = isExplicitEmpty;

      const now = Date.now();
      const nextFlags = prev.watchlistFlags ? { ...prev.watchlistFlags } : undefined;
      if (nextFlags) {
        if (target in nextFlags) delete nextFlags[target];
        if (symbol in nextFlags) delete nextFlags[symbol];
      }
      const next: WorkspaceState = {
        ...prev,
        watchlist: nextWatchlist,
        watchlistFlags:
          nextFlags && Object.keys(nextFlags).length > 0 ? nextFlags : undefined,
        updatedAt: now,
      };
      workspaceRef.current = next;
      if (!demoMode) {
        saveLocalWorkspace(next, { allowEmptyWatchlist: isExplicitEmpty });
      }
      setWorkspace((curr) => {
        const filtered = removeWatchlistSymbol(curr.watchlist, symbol);
        const currFlags = curr.watchlistFlags ? { ...curr.watchlistFlags } : undefined;
        if (currFlags) {
          if (target in currFlags) delete currFlags[target];
          if (symbol in currFlags) delete currFlags[symbol];
        }
        const updated: WorkspaceState = {
          ...curr,
          watchlist: filtered,
          watchlistFlags:
            currFlags && Object.keys(currFlags).length > 0 ? currFlags : undefined,
          updatedAt: now,
        };
        workspaceRef.current = updated;
        return updated;
      });

      clearPendingWatchlistTimer(`add:${target}`);
      pendingWatchlistAddsRef.current.delete(target);
      pendingWatchlistAddsRef.current.delete(symbol);
      pendingWatchlistRemovalsRef.current.add(target);
      pendingWatchlistFlagsRef.current.delete(target);

      persistImmediateWatchlistChange(
        next,
        () => {
          schedulePendingWatchlistCleanup(`remove:${target}`, () => {
            pendingWatchlistRemovalsRef.current.delete(target);
            if (
              metaSaveTimerRef.current === null &&
              inFlightMetaWritesRef.current === 0 &&
              pendingWatchlistAddsRef.current.size === 0 &&
              pendingWatchlistRemovalsRef.current.size === 0 &&
              pendingWatchlistFlagsRef.current.size === 0
            ) {
              setSaveStatus('synced');
            }
          });
        },
        `remove ${target}`,
        { allowEmptyWatchlist: isExplicitEmpty }
      );
    },
    [persistImmediateWatchlistChange, clearPendingWatchlistTimer, schedulePendingWatchlistCleanup]
  );

  const handleSetWatchlistFlag = useCallback(
    (symbol: string, color: WatchlistFlagValue) => {
      const target = normalizeWatchlistSymbol(symbol) ?? symbol;
      const nextColor: WatchlistFlagValue = color !== undefined ? color : null;
      const now = Date.now();
      const prev = workspaceRef.current;
      const nextFlags: Record<string, WatchlistFlagValue> = {
        ...(prev.watchlistFlags ?? {}),
        [target]: nextColor,
      };
      const next: WorkspaceState = {
        ...prev,
        watchlistFlags: nextFlags,
        updatedAt: now,
      };
      workspaceRef.current = next;
      if (!demoMode) {
        saveLocalWorkspace(next, { allowEmptyWatchlist: explicitEmptyWatchlistRef.current });
      }
      setWorkspace((curr) => {
        const updated: WorkspaceState = {
          ...curr,
          watchlistFlags: {
            ...(curr.watchlistFlags ?? {}),
            [target]: nextColor,
          },
          updatedAt: now,
        };
        workspaceRef.current = updated;
        return updated;
      });

      if (userRef.current) {
        pendingWatchlistFlagsRef.current.set(target, nextColor);
      }

      persistImmediateWatchlistChange(
        next,
        () => {
          if (pendingWatchlistFlagsRef.current.get(target) === nextColor) {
            pendingWatchlistFlagsRef.current.delete(target);
          }
        },
        `set flag on ${target}`,
        { allowEmptyWatchlist: explicitEmptyWatchlistRef.current }
      );
    },
    [persistImmediateWatchlistChange]
  );

  const handleToggleWatchlistSection = useCallback(
    (section: WatchlistSectionKey) => {
      updateWorkspaceMeta((prev) => {
        const nextCollapsed = {
          ...(prev.collapsedWatchlistSections ?? {}),
        };
        if (nextCollapsed[section]) {
          delete nextCollapsed[section];
        } else {
          nextCollapsed[section] = true;
        }
        return {
          ...prev,
          collapsedWatchlistSections:
            Object.keys(nextCollapsed).length > 0 ? nextCollapsed : undefined,
        };
      });
    },
    [updateWorkspaceMeta]
  );

  const handleReorderWatchlist = useCallback(
    (fromIndex: number, toIndex: number) => {
      const prev = workspaceRef.current;
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.watchlist.length ||
        toIndex >= prev.watchlist.length
      ) {
        return;
      }
      const now = Date.now();
      const reordered = [...prev.watchlist];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);
      const next: WorkspaceState = {
        ...prev,
        watchlist: reordered,
        updatedAt: now,
      };
      workspaceRef.current = next;
      if (!demoMode) {
        saveLocalWorkspace(next);
      }
      setWorkspace((curr) => {
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= curr.watchlist.length ||
          toIndex >= curr.watchlist.length
        ) {
          return curr;
        }
        const currReordered = [...curr.watchlist];
        const [currMoved] = currReordered.splice(fromIndex, 1);
        currReordered.splice(toIndex, 0, currMoved);
        const updated: WorkspaceState = {
          ...curr,
          watchlist: currReordered,
          updatedAt: now,
        };
        workspaceRef.current = updated;
        return updated;
      });
      persistImmediateWatchlistChange(next, undefined, 'reorder watchlist');
    },
    [persistImmediateWatchlistChange]
  );

  // Portfolio CRUD + Weighted-Average Transaction Handlers
  const handleLogTransaction = useCallback(
    (
      params: {
        symbol: string;
        assetType: AssetType;
        currency: string;
        transaction: Omit<PortfolioTransaction, 'id'>;
        holdingId?: string;
      },
      pairMeta?: MarketPair,
      stockInfo?: StockSearchResult
    ) => {
      registerAssetMeta(pairMeta, stockInfo);
      let loggedSymbol: string | null = null;
      updatePortfolio((prev) => {
        const targetIndex = params.holdingId
          ? prev.findIndex((h) => h.id === params.holdingId)
          : prev.findIndex((h) => h.symbol === params.symbol);

        if (targetIndex >= 0) {
          const existing = prev[targetIndex];
          const updated = addTransactionToHolding(existing, params.transaction);
          if (updated === existing) return prev;
          loggedSymbol = existing.symbol;
          const next = [...prev];
          if (updated) {
            next[targetIndex] = updated;
          } else {
            next.splice(targetIndex, 1);
          }
          return next;
        }

        // New holding from initial Buy transaction
        if (params.transaction.type !== 'buy') return prev;
        if (prev.length >= MAX_PORTFOLIO_HOLDINGS) return prev;
        const cleanTx = sanitizeTransaction({
          ...params.transaction,
          id: generateTransactionId(),
        });
        if (!cleanTx) return prev;
        const calc = recalculateFromTransactions([cleanTx]);
        if (calc.quantity <= 0) return prev;
        const cleanHolding = sanitizeHolding({
          id: generateHoldingId(),
          symbol: params.symbol,
          assetType: params.assetType,
          quantity: calc.quantity,
          avgBuyPrice: calc.avgBuyPrice,
          currency: params.currency,
          realizedPnl: calc.realizedPnl,
          transactions: [cleanTx],
          ...(cleanTx.notes ? { notes: cleanTx.notes } : {}),
        });
        if (!cleanHolding) return prev;
        loggedSymbol = cleanHolding.symbol;
        return [...prev, cleanHolding];
      });

      // One-way action-triggered auto-add: add the newly logged portfolio asset to the
      // Watchlist if not already present, without leaving Portfolio or switching activeSymbol.
      if (loggedSymbol) {
        const plan = resolvePortfolioAutoWatchlistAdd(workspaceRef.current.watchlist, {
          symbol: loggedSymbol,
          assetType: params.assetType,
          pairMeta,
          stockInfo,
        });
        if (plan.shouldAdd && plan.symbol) {
          handleAddWatchlistSymbol(plan.symbol, plan.pairMeta, plan.stockInfo, {
            activate: false,
          });
        }
      }
    },
    [registerAssetMeta, updatePortfolio, handleAddWatchlistSymbol]
  );

  const handleUpdateTransaction = useCallback(
    (holdingId: string, txId: string, patch: Omit<PortfolioTransaction, 'id'>) => {
      updatePortfolio((prev) => {
        const next: PortfolioHolding[] = [];
        for (const h of prev) {
          if (h.id !== holdingId) {
            next.push(h);
            continue;
          }
          const updated = updateTransactionInHolding(h, txId, patch);
          if (updated) next.push(updated);
        }
        return next;
      });
    },
    [updatePortfolio]
  );

  const handleDeleteTransaction = useCallback(
    (holdingId: string, txId: string) => {
      updatePortfolio((prev) => {
        const next: PortfolioHolding[] = [];
        for (const h of prev) {
          if (h.id !== holdingId) {
            next.push(h);
            continue;
          }
          const updated = deleteTransactionFromHolding(h, txId);
          if (updated) next.push(updated);
        }
        return next;
      });
    },
    [updatePortfolio]
  );

  const handleUpdateHolding = useCallback(
    (updated: PortfolioHolding) => {
      updatePortfolio((prev) =>
        prev.map((h) => {
          if (h.id !== updated.id) return h;
          return sanitizeHolding(updated) ?? h;
        })
      );
    },
    [updatePortfolio]
  );

  const handleDeleteHolding = useCallback(
    (id: string) => {
      updatePortfolio((prev) => prev.filter((h) => h.id !== id));
    },
    [updatePortfolio]
  );

  const handleDrawingsChange = useCallback((symbol: string, drawings: SerializedDrawing[]) => {
    setWorkspace((prev) => {
      const nextMap = { ...prev.drawingsBySymbol };
      if (drawings.length > 0) {
        nextMap[symbol] = drawings;
      } else {
        delete nextMap[symbol];
      }
      const next: WorkspaceState = {
        ...prev,
        drawingsBySymbol: nextMap,
        updatedAt: Date.now(),
      };
      workspaceRef.current = next;

      const currentUser = userRef.current;
      if (currentUser) {
        setSaveStatus('saving');
        void saveCloudSymbolDrawings(currentUser.uid, symbol, drawings, next)
          .then(() => setSaveStatus('synced'))
          .catch((err) => {
            console.error('Failed to sync drawings:', err);
            setSaveStatus('error');
          });
      } else {
        setSaveStatus('local');
      }

      return next;
    });
  }, []);

  const handlePinAiLevel = useCallback(
    (
      targetSymbol: string,
      timeframe: KeyFactsTimeframe,
      level: AiTaLevel,
      levelIndex: number
    ) => {
      const existing = workspaceRef.current.drawingsBySymbol[targetSymbol] ?? [];
      if (hasMatchingHorizontalDrawing(existing, level.price)) {
        return;
      }

      const pinnedDrawing = buildPinnedAiLevelDrawing({
        timeframe,
        level,
        anchorTimestamp: Date.now(),
      });
      if (!pinnedDrawing) return;

      // Automatically unhide drawings so the newly pinned line is immediately visible
      setDrawingsHidden(false);

      // Prefer live ChartCanvas creation so the pinned line joins undo/redo history immediately;
      // fall back cleanly to workspace state + drawingsRevision sync if ChartCanvas is unmounted
      // (e.g. Portfolio view or mobile Watchlist tab) or still loading bars.
      const pinnedLive =
        targetSymbol === workspaceRef.current.activeSymbol &&
        chartHandleRef.current?.pinHorizontalLevel(pinnedDrawing, targetSymbol) === true;

      if (!pinnedLive) {
        handleDrawingsChange(targetSymbol, [...existing, pinnedDrawing]);
        setDrawingsRevision((prev) => prev + 1);
      }

      // Avoid visual stacking: if ephemeral AI levels are plotted for this symbol + timeframe,
      // hide that individual ephemeral level now that a permanent solid drawing exists.
      const levelKey = getAiTaLevelKey(level, levelIndex);
      setPlottedAiLevels((prev) => {
        if (
          !prev ||
          prev.symbol.trim().toUpperCase() !== targetSymbol.trim().toUpperCase() ||
          prev.timeframe !== timeframe
        ) {
          return prev;
        }
        const currentHidden = prev.hiddenLevelKeys ?? [];
        if (currentHidden.includes(levelKey)) return prev;
        return {
          ...prev,
          hiddenLevelKeys: [...currentHidden, levelKey],
        };
      });
    },
    [handleDrawingsChange]
  );

  const handleLaunchDemo = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.location.assign(buildEnterDemoUrl(window.location.href));
  }, []);

  const handleSignIn = useCallback(async () => {
    if (isStaticDemo) {
      return;
    }
    if (demoMode) {
      handleExitDemo();
      return;
    }
    if (!isFirebaseConfigured) {
      return;
    }
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in was canceled or blocked.';
      setAuthError(msg);
      setSettingsOpen(true);
    }
  }, [isStaticDemo, demoMode, handleExitDemo]);

  const handleSignOut = useCallback(async () => {
    setAuthError(null);
    try {
      await signOutUser();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign out right now.';
      setAuthError(msg);
    }
  }, []);

  const handleSendTestTelegram = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    if (demoMode) {
      return {
        ok: true,
        message: 'Demo preview: simulated Telegram test alert ready (no external message sent).',
      };
    }
    const currentUser = userRef.current;
    if (!currentUser) {
      return { ok: false, message: 'Sign in first to send a test Telegram alert.' };
    }
    try {
      const idToken = await currentUser.getIdToken();
      const response = await fetch('/api/alerts/test-telegram', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        return {
          ok: false,
          message:
            payload.error ||
            `Unable to send test Telegram alert (HTTP ${response.status}).`,
        };
      }
      return {
        ok: true,
        message: 'Test alert sent to your configured Telegram chat.',
      };
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error ? err.message : 'Network error sending test Telegram alert.',
      };
    }
  }, [demoMode]);

  const handleSendBriefNow = useCallback(
    async (
      settingsOverride?: MarketBriefSettings
    ): Promise<{ ok: boolean; message: string }> => {
      if (demoMode) {
        const activeSettings = sanitizeMarketBriefSettings(
          settingsOverride ?? workspaceRef.current.marketBrief
        );
        const aiNote = activeSettings.includeAiRecap ? ' with demo AI recap' : '';
        return {
          ok: true,
          message: `Demo preview generated${aiNote} below (no Telegram or API call sent).`,
        };
      }
      const currentUser = userRef.current;
      if (!currentUser) {
        return { ok: false, message: 'Sign in first to send a Market Brief preview.' };
      }
      try {
        const idToken = await currentUser.getIdToken();
        const activeSettings = sanitizeMarketBriefSettings(
          settingsOverride ?? workspaceRef.current.marketBrief
        );
        const response = await fetch('/api/cron/market-brief?force=true', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            force: true,
            settings: activeSettings,
            watchlist: workspaceRef.current.watchlist,
            portfolio: portfolioRef.current.map((h) => ({
              symbol: h.symbol,
              assetType: h.assetType,
              quantity: h.quantity,
              avgBuyPrice: h.avgBuyPrice,
              currency: h.currency,
            })),
            alerts: alertsRef.current.map((a) => ({
              id: a.id,
              symbol: a.symbol,
              alertType: isEmaAlert(a) ? 'ema' : 'price',
              condition: a.condition,
              targetPrice: a.targetPrice,
              ...(isEmaAlert(a)
                ? {
                    emaPeriod: a.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD,
                    emaTimeframe: a.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME,
                    emaTriggerOn: a.emaTriggerOn ?? 'candle_close',
                    ...(a.withinPct !== undefined ? { withinPct: a.withinPct } : {}),
                  }
                : {}),
              active: a.active,
              triggeredAt: a.triggeredAt,
            })),
          }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          delivered?: boolean;
          error?: string;
          period?: string;
          aiModel?: string;
          aiError?: string;
        };
        if (!response.ok || !payload.ok) {
          return {
            ok: false,
            message:
              payload.error ||
              `Unable to send Market Brief preview (HTTP ${response.status}).`,
          };
        }
        const aiNote =
          activeSettings.includeAiRecap && payload.aiError
            ? ' (AI recap skipped — check Gemini API key)'
            : payload.aiModel
              ? ` with AI recap`
              : '';
        return {
          ok: true,
          message: `Market Brief sent to Telegram${aiNote}.`,
        };
      } catch (err) {
        return {
          ok: false,
          message:
            err instanceof Error ? err.message : 'Network error sending Market Brief preview.',
        };
      }
    },
    [demoMode]
  );

  const demoBriefPreview = useMemo(
    () =>
      demoMode
        ? buildDemoMarketBriefPreview(
            sanitizeMarketBriefSettings(workspace.marketBrief),
            portfolio,
            alerts,
            getQuotesSnapshot()
          )
        : null,
    [demoMode, workspace.marketBrief, portfolio, alerts]
  );

  const handleInitialBarsLoaded = useCallback(
    (loadedSymbol: string, bars: OhlcBar[]) => {
      if (!demoMode) return;
      if (loadedSymbol !== 'BTCUSDT') return;
      if (demoAnchoredSymbolsRef.current.has(loadedSymbol)) return;

      const existing = workspaceRef.current.drawingsBySymbol[loadedSymbol] ?? [];
      if (existing.length > 0 && !existing.every((d) => d.id.startsWith('demo_draw_'))) {
        demoAnchoredSymbolsRef.current.add(loadedSymbol);
        return;
      }

      const anchored = createDemoChartDrawingsFromBars(bars, loadedSymbol);
      if (anchored.length === 0) return;

      demoAnchoredSymbolsRef.current.add(loadedSymbol);
      setWorkspace((prev) => ({
        ...prev,
        drawingsBySymbol: {
          ...prev.drawingsBySymbol,
          [loadedSymbol]: anchored,
        },
        updatedAt: Date.now(),
      }));
      setDrawingsRevision((r) => r + 1);
    },
    [demoMode]
  );

  const handleDismissLocalMerge = useCallback(() => {
    clearLocalMigrationKeys();
    markLocalMergeDismissed();
    setPendingLocalMerge(null);
  }, []);

  const handleMergeLocalToCloud = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser || !pendingLocalMerge) return;

    const mergedWs = mergeWorkspaces(workspaceRef.current, pendingLocalMerge.workspace);
    const mergedPortfolio = mergeHoldings(portfolioRef.current, pendingLocalMerge.portfolio);
    clearLocalMigrationKeys();
    markLocalMergeDismissed();
    explicitEmptyWatchlistRef.current = false;
    workspaceRef.current = mergedWs;
    setWorkspace(mergedWs);
    setPortfolio(mergedPortfolio);
    setDrawingsRevision((r) => r + 1);
    setPendingLocalMerge(null);
    setSaveStatus('saving');

    try {
      await saveFullCloudWorkspace(currentUser.uid, mergedWs);
      await saveCloudPortfolioHoldings(currentUser.uid, mergedPortfolio, mergedWs);
      setSaveStatus('synced');
    } catch (err) {
      console.error('Failed to merge local workspace to cloud:', err);
      setSaveStatus('error');
    }
  }, [pendingLocalMerge]);

  const handleImportWorkspace = useCallback(
    async (imported: WorkspaceState, importedPortfolio?: PortfolioHolding[]) => {
      explicitEmptyWatchlistRef.current = imported.watchlist.length === 0;
      workspaceRef.current = imported;
      setWorkspace(imported);
      if (importedPortfolio !== undefined) {
        setPortfolio(importedPortfolio);
      }
      setDrawingsRevision((r) => r + 1);
      setPendingLocalMerge(null);

      const currentUser = userRef.current;
      if (currentUser) {
        setSaveStatus('saving');
        try {
          await saveFullCloudWorkspace(currentUser.uid, imported);
          if (importedPortfolio !== undefined) {
            await saveCloudPortfolioHoldings(currentUser.uid, importedPortfolio, imported);
          }
          setSaveStatus('synced');
        } catch (err) {
          console.error('Failed to sync imported workspace:', err);
          setSaveStatus('error');
        }
      } else {
        setSaveStatus('local');
      }
    },
    []
  );

  const handleLatestBar = useCallback((barSymbol: string, bar: OhlcBar) => {
    if (demoMode) return;
    const activeSym = workspaceRef.current.activeSymbol;
    if (!barSymbol || !doesQuoteSymbolMatchAlert(barSymbol, activeSym)) {
      return;
    }
    if (!Number.isFinite(bar.close) || bar.close <= 0) {
      return;
    }
    const sym = barSymbol;
    const activeInterval = workspaceRef.current.activeInterval;
    const isDailyCryptoBar =
      activeInterval === '1d' && !isStockSymbol(sym) && Number.isFinite(bar.open) && bar.open > 0;
    const todayKey = getUtcDayKey();

    if (isDailyCryptoBar && getUtcDayKey(bar.timestamp) === todayKey) {
      utcDayOpenBySymbolRef.current.set(sym, { open: bar.open, utcDayKey: todayKey });
    }

    const existing = getQuote(sym);
    if (isDailyCryptoBar && getUtcDayKey(bar.timestamp) === todayKey) {
      const baseline: UtcDayOpenBaseline = { open: bar.open, utcDayKey: todayKey };
      const baseQuote: TickerQuote =
        existing && doesQuoteSymbolMatchAlert(sym, existing.symbol)
          ? {
              ...existing,
              symbol: sym,
              price: bar.close,
              updatedAt: Date.now(),
            }
          : {
              symbol: sym,
              price: bar.close,
              changePct: ((bar.close - bar.open) / bar.open) * 100,
              updatedAt: Date.now(),
            };
      setQuote(sym, applyLivePriceToUtcDayQuote(baseQuote, baseline));
      return;
    }
    if (existing) return;
    setQuote(sym, {
      symbol: sym,
      price: bar.close,
      changePct: bar.open > 0 ? ((bar.close - bar.open) / bar.open) * 100 : 0,
      updatedAt: Date.now(),
    });
  }, [demoMode]);

  // Global Cmd/Ctrl+K shortcut for Symbol Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSymbolSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleResolvedPrecision = useCallback(
    (sym: string, pricePrec: number, volPrec: number) => {
      setResolvedPrecisions((prev) => {
        const cur = prev[sym];
        if (cur && cur.pricePrecision === pricePrec && cur.volumePrecision === volPrec) {
          return prev;
        }
        return {
          ...prev,
          [sym]: { pricePrecision: pricePrec, volumePrecision: volPrec },
        };
      });
    },
    []
  );

  const activePair = useMemo(
    () =>
      pairs.find((p) => p.symbol === workspace.activeSymbol) ??
      krakenPairs.find((p) => p.symbol === workspace.activeSymbol) ??
      kucoinPairs.find((p) => p.symbol === workspace.activeSymbol) ??
      okxPairs.find((p) => p.symbol === workspace.activeSymbol) ??
      dexPairs[workspace.activeSymbol],
    [pairs, krakenPairs, kucoinPairs, okxPairs, dexPairs, workspace.activeSymbol]
  );

  const activePricePrecision = useMemo(() => {
    if (isRatioSymbol(workspace.activeSymbol)) {
      const resolved = resolvedPrecisions[workspace.activeSymbol];
      if (resolved) return resolved.pricePrecision;
      const quote = getQuote(workspace.activeSymbol);
      if (quote && Number.isFinite(quote.price) && quote.price > 0) {
        return inferRatioPricePrecision(quote.price);
      }
      return 4;
    }
    if (activePair) return activePair.pricePrecision;
    const resolved = resolvedPrecisions[workspace.activeSymbol];
    if (resolved) return resolved.pricePrecision;
    if (isStockSymbol(workspace.activeSymbol)) return 2;
    const quote = getQuote(workspace.activeSymbol);
    if (quote && Number.isFinite(quote.price)) {
      return inferPricePrecision(quote.price);
    }
    const defaults: Record<string, number> = {
      BTCUSDT: 2,
      BTCEUR: 2,
      ETHUSDT: 2,
      SOLUSDT: 2,
      XRPUSDT: 4,
      LINKUSDT: 2,
    };
    return defaults[workspace.activeSymbol] ?? 2;
  }, [activePair, resolvedPrecisions, workspace.activeSymbol]);

  const activeIndicatorCount = useMemo(() => {
    const ind = workspace.indicators;
    return [
      ind.ema.enabled,
      ind.sma.enabled,
      ind.boll.enabled,
      ind.vwap.enabled,
      ind.vol.enabled,
      ind.rsi.enabled,
      ind.macd.enabled,
    ].filter(Boolean).length;
  }, [workspace.indicators]);

  const activeAlertsCount = useMemo(
    () => alerts.filter((a) => a.active).length,
    [alerts]
  );

  const activeSymbolAlerts = useMemo(() => {
    const recentCutoff = Date.now() - 24 * 60 * 60 * 1000;
    return alerts
      .filter(
        (a) =>
          a.symbol === workspace.activeSymbol &&
          (a.active || (a.triggeredAt !== null && a.triggeredAt >= recentCutoff))
      )
      .slice(0, 20);
  }, [alerts, workspace.activeSymbol]);

  const activeChartPosition = useMemo(
    () => matchPortfolioPositionForChart(workspace.activeSymbol, portfolio),
    [workspace.activeSymbol, portfolio]
  );

  const activeSymbolDrawings = workspace.drawingsBySymbol[workspace.activeSymbol] ?? [];
  const allDrawingsLocked =
    activeSymbolDrawings.length > 0 && activeSymbolDrawings.every((d) => d.lock);
  const anyModalOpen =
    symbolSearchOpen ||
    indicatorsOpen ||
    compareOpen ||
    Boolean(indicatorSettingsTarget) ||
    settingsOpen ||
    portfolioOpen ||
    alertsOpen;

  const showChartWorkspace = isMobileViewport
    ? mobileTab === 'chart'
    : !portfolioOpen;
  const showPortfolioView = isMobileViewport
    ? mobileTab === 'portfolio'
    : portfolioOpen;

  const resolvedTickerFontSize = resolveTickerFontSize(workspace.display);
  const resolvedRowDensity = resolveRowDensity(workspace.display);

  useEffect(() => {
    document.documentElement.dataset.tickerSize = String(resolvedTickerFontSize);
    document.documentElement.dataset.rowDensity = resolvedRowDensity;
  }, [resolvedTickerFontSize, resolvedRowDensity]);

  return (
    <div
      data-ticker-size={resolvedTickerFontSize}
      data-row-density={resolvedRowDensity}
      className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#131722] text-[#d1d4dc]"
    >
      <TopBar
        activeSymbol={workspace.activeSymbol}
        activePairLogoUrl={activePair?.logoUrl}
        activeInterval={workspace.activeInterval}
        pricePrecision={activePricePrecision}
        demoMode={demoMode}
        activeIndicatorCount={activeIndicatorCount}
        saveStatus={authReady ? saveStatus : 'local'}
        user={user}
        watchlistOpen={watchlistOpen}
        portfolioOpen={portfolioOpen}
        alertsOpen={alertsOpen}
        macroStripOpen={macroStripOpen}
        activeAlertsCount={activeAlertsCount}
        hasUnreadAlertTrigger={hasUnreadAlertTrigger}
        holdingsCount={portfolio.length}
        hasLocalMergePending={pendingLocalMerge !== null}
        canUndo={historyState.canUndo}
        canRedo={historyState.canRedo}
        onBrandClick={() => {
          setPortfolioOpen(false);
          setAlertsOpen(false);
          setIndicatorsOpen(false);
          setCompareOpen(false);
          setSettingsOpen(false);
          setSymbolSearchOpen(false);
          setMobileTab('chart');
        }}
        onOpenSymbolSearch={() => {
          setCompareOpen(false);
          setSymbolSearchOpen(true);
        }}
        onSelectInterval={handleSelectInterval}
        onToggleIndicators={() => {
          setCompareOpen(false);
          setIndicatorsOpen((o) => !o);
        }}
        onTogglePortfolio={() => {
          setAlertsOpen(false);
          setCompareOpen(false);
          setPortfolioOpen((o) => !o);
        }}
        onToggleAlerts={() => {
          setHasUnreadAlertTrigger(false);
          setCompareOpen(false);
          setAlertsOpen((o) => !o);
        }}
        onToggleMacroStrip={() => setMacroStripOpen((o) => !o)}
        onUndo={() => chartHandleRef.current?.undo()}
        onRedo={() => chartHandleRef.current?.redo()}
        onOpenSettings={() => {
          setCompareOpen(false);
          setSettingsOpen(true);
        }}
        onToggleWatchlist={() => setWatchlistOpen((o) => !o)}
        firebaseConfigured={isFirebaseConfigured && !isStaticDemo}
        onLaunchDemo={isStaticDemo ? undefined : handleLaunchDemo}
        onSignIn={handleSignIn}
        compareOverlays={compareOverlays}
        compareOpen={compareOpen}
        watchlist={workspace.watchlist}
        pairs={pairs}
        krakenPairs={krakenPairs}
        kucoinPairs={kucoinPairs}
        okxPairs={okxPairs}
        onToggleCompare={() => {
          setIndicatorsOpen(false);
          setCompareOpen((o) => !o);
        }}
        onCloseCompare={() => setCompareOpen(false)}
        onAddCompareOverlay={handleAddCompareOverlay}
        onToggleCompareVisibility={handleToggleCompareVisibility}
        onRemoveCompareOverlay={handleRemoveCompareOverlay}
        onClearCompareOverlays={handleClearCompareOverlays}
        onOpenRatio={(ratioSym) => {
          setCompareOpen(false);
          handleSelectSymbol(ratioSym);
        }}
        mobilePointAnnotationsVisible={mobilePointAnnotationsVisible}
        onToggleMobilePointAnnotations={handleToggleMobilePointAnnotations}
      />

      {macroStripOpen && (
        <MacroContextStrip
          isOpen={macroStripOpen}
          demoMode={demoMode}
          activeSymbol={workspace.activeSymbol}
          isChartActive={showChartWorkspace}
          onSelectSymbol={(sym) => {
            setPortfolioOpen(false);
            setMobileTab('chart');
            handleSelectSymbol(sym);
          }}
          onClose={() => setMacroStripOpen(false)}
        />
      )}

      {/* Subtle local-mode notice when Firebase is not configured (fresh clone) */}
      {!isFirebaseConfigured && !demoMode && !unconfiguredBannerDismissed && (
        <div
          role="status"
          data-testid="firebase-unconfigured-banner"
          className="z-30 flex flex-wrap items-center justify-between gap-2 border-b border-[#2a2e39] bg-[#171c28] px-3 py-1.5 text-xs text-[#d1d4dc]"
        >
          <span className="text-[#9ca3af]">
            Running in local-only mode (Firebase is not configured). Charts, watchlists, and
            drawings save in this browser.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="banner-launch-demo-btn"
              onClick={handleLaunchDemo}
              className="rounded bg-[#2962ff] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#1e53e5] transition-colors"
            >
              Launch Demo
            </button>
            <button
              type="button"
              aria-label="Dismiss local mode banner"
              onClick={() => setUnconfiguredBannerDismissed(true)}
              className="rounded border border-[#2a2e39] px-2 py-0.5 text-[11px] text-[#868993] hover:text-white transition-colors"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Non-intrusive PWA offline banner (hidden while online) */}
      <OfflineIndicator />

      {/* In-App Triggered Price Alert Banner */}
      {triggeredToast && (
        <div
          role="status"
          className="z-40 flex items-center justify-between gap-3 border-b border-amber-500/40 bg-[#1e1b12] px-3 py-1.5 text-xs text-amber-200"
        >
          <button
            type="button"
            onClick={() => {
              handleSelectSymbol(triggeredToast.symbol);
              setTriggeredToast(null);
            }}
            className="truncate text-left font-medium hover:text-white"
          >
            Price Alert Triggered: {triggeredToast.message}
          </button>
          <button
            type="button"
            onClick={() => setTriggeredToast(null)}
            className="shrink-0 rounded border border-amber-500/30 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/15"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* One-click local-to-cloud merge notification banner */}
      {user && pendingLocalMerge && (
        <div className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[#2a2e39] bg-[#1a2234] px-3 py-1.5 text-xs">
          <span className="text-[#d1d4dc]">
            Local watchlist, drawings, or portfolio holdings detected on this device. Merge them
            into your synced cloud workspace?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleMergeLocalToCloud}
              className="rounded bg-[#2962ff] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1e53e5]"
            >
              Merge Local Data
            </button>
            <button
              type="button"
              onClick={handleDismissLocalMerge}
              className="rounded border border-[#2a2e39] px-2.5 py-1 text-xs text-[#868993] hover:text-white"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace Area: Charting View (kept mounted for instant toggle) OR Portfolio / Mobile Watchlist / Mobile Alerts + Desktop Right Sidebar */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          className={
            showChartWorkspace
              ? 'relative flex min-h-0 min-w-0 flex-1 overflow-hidden'
              : 'hidden'
          }
        >
          <DrawingToolbar
            activeTool={activeTool}
            magnetMode={magnetMode}
            stayInDrawingMode={stayInDrawingMode}
            allDrawingsLocked={allDrawingsLocked}
            drawingsHidden={drawingsHidden}
            hasSelectedDrawing={hasSelectedDrawing}
            selectedEmoji={selectedEmoji}
            selectedGif={selectedGif}
            drawingCount={activeSymbolDrawings.length}
            activeIndicatorCount={activeIndicatorCount}
            activeSymbol={workspace.activeSymbol}
            onSelectTool={setActiveTool}
            onSelectEmoji={(emoji) => {
              setSelectedEmoji(emoji);
              setActiveTool('emojiMarker');
            }}
            onSelectGif={(gif) => {
              setSelectedGif(gif);
              setActiveTool('gifMarker');
            }}
            onToggleMagnet={() =>
              setMagnetMode((m) => (m === 'normal' ? 'weak_magnet' : 'normal'))
            }
            onToggleStayInDrawingMode={() => setStayInDrawingMode((v) => !v)}
            onToggleLockAllDrawings={() => chartHandleRef.current?.toggleLockAllDrawings()}
            onToggleHideAllDrawings={() => setDrawingsHidden((v) => !v)}
            onDeleteSelected={() => chartHandleRef.current?.deleteSelectedDrawing()}
            onClearAll={() => chartHandleRef.current?.clearAllDrawings()}
            onClearAllIndicators={handleRemoveAllIndicators}
            onClearDrawingsAndIndicators={() => {
              chartHandleRef.current?.clearAllDrawings();
              handleRemoveAllIndicators();
            }}
          />

          <ChartCanvas
            ref={chartHandleRef}
            symbol={workspace.activeSymbol}
            interval={workspace.activeInterval}
            pricePrecision={activePricePrecision}
            volumePrecision={
              activePair?.volumePrecision ??
              resolvedPrecisions[workspace.activeSymbol]?.volumePrecision ??
              (isStockSymbol(workspace.activeSymbol) ? 0 : 4)
            }
            indicators={workspace.indicators}
            hiddenIndicators={hiddenIndicators}
            display={workspace.display}
            activeTool={activeTool}
            magnetMode={magnetMode}
            stayInDrawingMode={stayInDrawingMode}
            drawingsHidden={drawingsHidden}
            mobilePointAnnotationsOverride={mobilePointAnnotationsOverride}
            selectedEmoji={selectedEmoji}
            selectedGif={selectedGif}
            savedDrawings={activeSymbolDrawings}
            drawingsRevision={drawingsRevision}
            disableShortcuts={anyModalOpen}
            onActiveToolChange={setActiveTool}
            onDrawingsChange={handleDrawingsChange}
            onSelectedDrawingChange={setHasSelectedDrawing}
            onHistoryStateChange={setHistoryState}
            onToggleIndicatorVisible={handleToggleIndicatorVisible}
            onRemoveIndicator={handleRemoveIndicator}
            onOpenIndicatorSettings={setIndicatorSettingsTarget}
            onIndicatorsChange={handleIndicatorsChange}
            onTogglePriceScale={handleTogglePriceScale}
            onSelectInterval={handleSelectInterval}
            onLatestBar={handleLatestBar}
            onActiveBarsSummary={setActiveBarsSummary}
            onInitialBarsLoaded={demoMode ? handleInitialBarsLoaded : undefined}
            onResolvedPrecision={handleResolvedPrecision}
            onCreateAlertAtPrice={handleCreateAlertAtPrice}
            onCreateEmaAlert={handleCreateEmaAlert}
            symbolAlerts={activeSymbolAlerts}
            emaSnapshots={emaSnapshots}
            onUpdateAlert={handleUpdateAlert}
            onToggleAlert={handleToggleAlert}
            onRearmAlert={handleRearmAlert}
            onDeleteAlert={handleDeleteAlert}
            compareOverlays={compareOverlays}
            onToggleCompareVisibility={handleToggleCompareVisibility}
            onRemoveCompareOverlay={handleRemoveCompareOverlay}
            onClearCompareOverlays={handleClearCompareOverlays}
            onOpenRatioFromCompare={(ratioSym) => handleSelectSymbol(ratioSym)}
            chartPosition={activeChartPosition}
            aiTaLevels={plottedAiLevels}
            onToggleTradeMarkers={handleToggleTradeMarkers}
            onToggleAvgEntryLine={handleToggleAvgEntryLine}
          />
        </div>

        {showPortfolioView && (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center bg-[#131722] text-xs font-medium text-[#868993]">
                Loading portfolio…
              </div>
            }
          >
            <PortfolioView
              holdings={portfolio}
              pairs={pairs}
              krakenPairs={krakenPairs}
              kucoinPairs={kucoinPairs}
              okxPairs={okxPairs}
              dexPairs={dexPairs}
              stockMeta={stockMeta}
              onLogTransaction={handleLogTransaction}
              onUpdateTransaction={handleUpdateTransaction}
              onDeleteTransaction={handleDeleteTransaction}
              onUpdateHolding={handleUpdateHolding}
              onDeleteHolding={handleDeleteHolding}
              onOpenChart={(sym) => handleSelectSymbol(sym)}
              privacyMode={portfolioPrivacyMode}
              onTogglePrivacyMode={() => setPortfolioPrivacyMode((prev) => !prev)}
              demoMode={demoMode}
              onExitDemo={isStaticDemo ? undefined : handleExitDemo}
              onClose={() => {
                setPortfolioOpen(false);
                setMobileTab('chart');
              }}
            />
          </Suspense>
        )}

        {/* Mobile Full-Screen Watchlist Tab */}
        {isMobileViewport && mobileTab === 'watchlist' && (
          <WatchlistSidebar
            isOpen
            mobileFullScreen
            watchlist={workspace.watchlist}
            watchlistFlags={workspace.watchlistFlags}
            collapsedSections={workspace.collapsedWatchlistSections}
            holdings={portfolio}
            activeSymbol={workspace.activeSymbol}
            activePricePrecision={activePricePrecision}
            activeBarsSummary={activeBarsSummary}
            pairs={pairs}
            krakenPairs={krakenPairs}
            kucoinPairs={kucoinPairs}
            okxPairs={okxPairs}
            dexPairs={dexPairs}
            stockMeta={stockMeta}
            onSelectSymbol={handleSelectSymbol}
            onAddSymbol={handleAddWatchlistSymbol}
            onRemoveSymbol={handleRemoveWatchlistSymbol}
            onReorderSymbols={handleReorderWatchlist}
            onSetSymbolFlag={handleSetWatchlistFlag}
            onToggleSectionCollapsed={handleToggleWatchlistSection}
            onUtcDayOpenResolved={handleRegisterUtcDayOpen}
            portfolioPrivacyMode={portfolioPrivacyMode}
            plottedAiLevels={plottedAiLevels}
            onPlottedAiLevelsChange={setPlottedAiLevels}
            activeSymbolDrawings={activeSymbolDrawings}
            onPinAiLevel={handlePinAiLevel}
            onOpenFullPortfolio={() => setMobileTab('portfolio')}
            onClose={() => setMobileTab('chart')}
          />
        )}

        {/* Mobile Full-Screen Alerts Tab */}
        {isMobileViewport && mobileTab === 'alerts' && (
          <Suspense fallback={null}>
            <AlertsPanel
              mode="mobile-tab"
              open
              alerts={alerts}
              activeSymbol={workspace.activeSymbol}
              activeInterval={workspace.activeInterval}
              emaPeriods={workspace.indicators.ema.periods}
              emaSnapshots={emaSnapshots}
              watchlist={workspace.watchlist}
              draft={alertDraft}
              onClearDraft={() => setAlertDraft(null)}
              onCreateAlert={handleCreateAlert}
              onToggleAlert={handleToggleAlert}
              onRearmAlert={handleRearmAlert}
              onDeleteAlert={handleDeleteAlert}
              onSelectSymbol={handleSelectSymbol}
              onSelectSymbolAndInterval={handleSelectSymbolAndInterval}
              isSignedIn={Boolean(user)}
              pushSubscription={pushSubscription}
              onUpdatePushSubscription={handleUpdatePushSubscription}
              onSendTestTelegram={handleSendTestTelegram}
              onOpenSignIn={isFirebaseConfigured ? handleSignIn : undefined}
              demoMode={demoMode}
            />
          </Suspense>
        )}

        {/* Desktop Single-Column Right Watchlist Sidebar (preserved >= 768px) */}
        {!isMobileViewport && (
          <WatchlistSidebar
            isOpen={watchlistOpen}
            watchlist={workspace.watchlist}
            watchlistFlags={workspace.watchlistFlags}
            collapsedSections={workspace.collapsedWatchlistSections}
            holdings={portfolio}
            activeSymbol={workspace.activeSymbol}
            activePricePrecision={activePricePrecision}
            activeBarsSummary={activeBarsSummary}
            pairs={pairs}
            krakenPairs={krakenPairs}
            kucoinPairs={kucoinPairs}
            okxPairs={okxPairs}
            dexPairs={dexPairs}
            stockMeta={stockMeta}
            onSelectSymbol={handleSelectSymbol}
            onAddSymbol={handleAddWatchlistSymbol}
            onRemoveSymbol={handleRemoveWatchlistSymbol}
            onReorderSymbols={handleReorderWatchlist}
            onSetSymbolFlag={handleSetWatchlistFlag}
            onToggleSectionCollapsed={handleToggleWatchlistSection}
            onUtcDayOpenResolved={handleRegisterUtcDayOpen}
            portfolioPrivacyMode={portfolioPrivacyMode}
            plottedAiLevels={plottedAiLevels}
            onPlottedAiLevelsChange={setPlottedAiLevels}
            activeSymbolDrawings={activeSymbolDrawings}
            onPinAiLevel={handlePinAiLevel}
            onOpenFullPortfolio={() => setPortfolioOpen(true)}
            onClose={() => setWatchlistOpen(false)}
          />
        )}
      </div>

      {/* Mobile Slim Bottom Tab Bar (< 768px) */}
      <MobileBottomNav
        activeTab={mobileTab}
        onSelectTab={(tab) => {
          if (tab === 'alerts') setHasUnreadAlertTrigger(false);
          setMobileTab(tab);
        }}
        activeAlertsCount={activeAlertsCount}
        hasUnreadTrigger={hasUnreadAlertTrigger}
      />

      {/* Desktop Right-Side Price Alerts Drawer (>= 768px) — mounted only when open */}
      {!isMobileViewport && alertsOpen && (
        <Suspense fallback={null}>
          <AlertsPanel
            mode="drawer"
            open={alertsOpen}
            onClose={() => setAlertsOpen(false)}
            alerts={alerts}
            activeSymbol={workspace.activeSymbol}
            activeInterval={workspace.activeInterval}
            emaPeriods={workspace.indicators.ema.periods}
            emaSnapshots={emaSnapshots}
            watchlist={workspace.watchlist}
            draft={alertDraft}
            onClearDraft={() => setAlertDraft(null)}
            onCreateAlert={handleCreateAlert}
            onToggleAlert={handleToggleAlert}
            onRearmAlert={handleRearmAlert}
            onDeleteAlert={handleDeleteAlert}
            onSelectSymbol={handleSelectSymbol}
            onSelectSymbolAndInterval={handleSelectSymbolAndInterval}
            isSignedIn={Boolean(user)}
            pushSubscription={pushSubscription}
            onUpdatePushSubscription={handleUpdatePushSubscription}
            onSendTestTelegram={handleSendTestTelegram}
            onOpenSignIn={isFirebaseConfigured && !isStaticDemo ? handleSignIn : undefined}
            demoMode={demoMode}
          />
        </Suspense>
      )}

      {/* Lazy-Loaded Modals — mounted only while open so chunks stay off the initial load */}
      {symbolSearchOpen && (
        <Suspense fallback={null}>
          <SymbolSearchModal
            isOpen={symbolSearchOpen}
            pairs={pairs}
            krakenPairs={krakenPairs}
            kucoinPairs={kucoinPairs}
            okxPairs={okxPairs}
            activeSymbol={workspace.activeSymbol}
            watchlist={workspace.watchlist}
            loadingPairs={loadingPairs}
            onSelectSymbol={handleSelectSymbol}
            onAddToWatchlist={handleAddWatchlistSymbol}
            onClose={() => setSymbolSearchOpen(false)}
          />
        </Suspense>
      )}

      <IndicatorMenu
        isOpen={indicatorsOpen}
        indicators={workspace.indicators}
        onChange={handleIndicatorsChange}
        onOpenSettings={(target) => {
          setIndicatorsOpen(false);
          setIndicatorSettingsTarget(target);
        }}
        onClose={() => setIndicatorsOpen(false)}
      />

      {indicatorSettingsTarget !== null && (
        <Suspense fallback={null}>
          <IndicatorSettingsModal
            target={indicatorSettingsTarget}
            indicators={workspace.indicators}
            onChange={handleIndicatorsChange}
            onClose={() => setIndicatorSettingsTarget(null)}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={settingsOpen}
            user={user}
            authError={authError}
            workspace={workspace}
            portfolio={portfolio}
            hasLocalMergePending={pendingLocalMerge !== null}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onMergeLocalToCloud={handleMergeLocalToCloud}
            onDismissLocalMerge={handleDismissLocalMerge}
            onImportWorkspace={handleImportWorkspace}
            onUpdateDisplay={handleDisplayChange}
            onUpdateMarketBrief={handleMarketBriefChange}
            onSendBriefNow={handleSendBriefNow}
            onClose={() => setSettingsOpen(false)}
            demoMode={demoMode}
            demoBriefPreview={demoBriefPreview}
            firebaseConfigured={isFirebaseConfigured && !isStaticDemo}
            onLaunchDemo={isStaticDemo ? undefined : handleLaunchDemo}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <VinnieViewApp />
    </ErrorBoundary>
  );
}
