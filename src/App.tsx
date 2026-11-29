import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, signInWithGoogle, signOutUser } from './firebase';
import {
  loadCloudPortfolio,
  loadCloudWorkspace,
  saveCloudPortfolioHoldings,
  saveCloudSymbolDrawings,
  saveCloudWorkspaceMeta,
  saveFullCloudWorkspace,
  subscribeToPortfolioHoldings,
  subscribeToSymbolDrawings,
  subscribeToWorkspaceMeta,
} from './services/cloudSync';
import { binanceWs } from './services/binanceWs';
import { okxWs } from './services/okxWs';
import type {
  AssetType,
  ChartDisplaySettings,
  DrawingToolId,
  IndicatorKey,
  IndicatorSettings,
  MagnetMode,
  MarketPair,
  OhlcBar,
  PortfolioHolding,
  PortfolioTransaction,
  SaveStatus,
  SerializedDrawing,
  StockSearchResult,
  TickerQuote,
  TimeframeInterval,
  WorkspaceState,
} from './types/trading';
import { inferPricePrecision, isDexSymbol, isStockSymbol } from './utils/market';
import {
  addTransactionToHolding,
  areHoldingsEqual,
  deleteTransactionFromHolding,
  generateHoldingId,
  generateTransactionId,
  loadLocalPortfolio,
  MAX_PORTFOLIO_HOLDINGS,
  mergeHoldings,
  recalculateFromTransactions,
  sanitizeHolding,
  sanitizeHoldingsList,
  sanitizeTransaction,
  saveLocalPortfolio,
  updateTransactionInHolding,
} from './utils/portfolio';
import {
  areDrawingsEqual,
  hasLocalCustomizations,
  loadLocalWorkspace,
  MAX_WATCHLIST_ITEMS,
  mergeWorkspaces,
  saveLocalWorkspace,
} from './utils/storage';
import { ChartCanvas, type ChartCanvasHandle } from './components/ChartCanvas';
import { DrawingToolbar } from './components/DrawingToolbar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IndicatorMenu } from './components/IndicatorMenu';
import { PortfolioView } from './components/PortfolioView';
import { SettingsModal } from './components/SettingsModal';
import { SymbolSearchModal } from './components/SymbolSearchModal';
import type { ActiveBarsSummary } from './components/SymbolDetailsCard';
import { TopBar } from './components/TopBar';
import { WatchlistSidebar } from './components/WatchlistSidebar';

interface PendingMergePayload {
  workspace: WorkspaceState;
  portfolio: PortfolioHolding[];
}

function VinnieViewApp() {
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => loadLocalWorkspace());
  const [portfolio, setPortfolio] = useState<PortfolioHolding[]>(() => loadLocalPortfolio());
  const [drawingsRevision, setDrawingsRevision] = useState(0);

  const [pairs, setPairs] = useState<MarketPair[]>([]);
  const [okxPairs, setOkxPairs] = useState<MarketPair[]>([]);
  const [dexPairs, setDexPairs] = useState<Record<string, MarketPair>>({});
  const [stockMeta, setStockMeta] = useState<Record<string, StockSearchResult>>({});
  const [resolvedPrecisions, setResolvedPrecisions] = useState<
    Record<string, { pricePrecision: number; volumePrecision: number }>
  >({});
  const [loadingPairs, setLoadingPairs] = useState(true);
  const [quotes, setQuotes] = useState<Record<string, TickerQuote>>({});

  const [activeTool, setActiveTool] = useState<DrawingToolId>('cursor');
  const [magnetMode, setMagnetMode] = useState<MagnetMode>('normal');
  const [stayInDrawingMode, setStayInDrawingMode] = useState(false);
  const [drawingsHidden, setDrawingsHidden] = useState(false);
  const [hiddenIndicators, setHiddenIndicators] = useState<Partial<Record<IndicatorKey, boolean>>>(
    {}
  );
  const [activeBarsSummary, setActiveBarsSummary] = useState<ActiveBarsSummary | null>(null);
  const [selectedEmoji, setSelectedEmoji] = useState<string>('🚀');
  const [hasSelectedDrawing, setHasSelectedDrawing] = useState(false);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

  const [symbolSearchOpen, setSymbolSearchOpen] = useState(false);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [portfolioOpen, setPortfolioOpen] = useState(false);
  const [watchlistOpen, setWatchlistOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudReadyUid, setCloudReadyUid] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('local');
  const [pendingLocalMerge, setPendingLocalMerge] = useState<PendingMergePayload | null>(null);

  const chartHandleRef = useRef<ChartCanvasHandle>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const portfolioRef = useRef(portfolio);
  portfolioRef.current = portfolio;
  const metaSaveTimerRef = useRef<number | null>(null);
  const portfolioSaveTimerRef = useRef<number | null>(null);
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  // Fetch tradable Binance + OKX spot pairs (USDT, USDC, EUR) from backend
  useEffect(() => {
    let active = true;
    setLoadingPairs(true);
    Promise.allSettled([
      fetch('/api/pairs')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<{ pairs?: MarketPair[] }>;
        })
        .then((data) => {
          if (active && Array.isArray(data.pairs)) {
            setPairs(data.pairs);
          }
        })
        .catch((err) => {
          console.error('Failed to load Binance pairs:', err);
        }),
      fetch('/api/okx/pairs')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<{ pairs?: MarketPair[] }>;
        })
        .then((data) => {
          if (active && Array.isArray(data.pairs)) {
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
  }, []);

  // Aggregate all symbols needing live quotes: active chart + watchlist + portfolio holdings
  const allTrackedSymbols = useMemo(() => {
    const set = new Set<string>(workspace.watchlist);
    set.add(workspace.activeSymbol);
    for (const h of portfolio) {
      set.add(h.symbol);
    }
    return Array.from(set);
  }, [workspace.watchlist, workspace.activeSymbol, portfolio]);

  useEffect(() => {
    const offBinance = binanceWs.onTicker((incomingQuote) => {
      setQuotes((prev) => ({
        ...prev,
        [incomingQuote.symbol]: incomingQuote,
      }));
    });
    const offOkx = okxWs.onTicker((incomingQuote) => {
      setQuotes((prev) => ({
        ...prev,
        [incomingQuote.symbol]: incomingQuote,
      }));
    });
    return () => {
      offBinance();
      offOkx();
    };
  }, []);

  useEffect(() => {
    binanceWs.setTickerSymbols(allTrackedSymbols);
    okxWs.setTickerSymbols(allTrackedSymbols);
  }, [allTrackedSymbols]);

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
    if (!dexTickerKey) return;
    let active = true;

    const fetchDexQuotes = async () => {
      try {
        const res = await fetch(`/api/dex/quotes?symbols=${encodeURIComponent(dexTickerKey)}`);
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, TickerQuote> };
        if (active && payload.quotes && typeof payload.quotes === 'object') {
          setQuotes((prev) => ({
            ...prev,
            ...payload.quotes,
          }));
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
  }, [dexTickerKey]);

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
    if (!stockTickerKey) return;
    let active = true;

    const fetchStockQuotes = async () => {
      try {
        const res = await fetch(`/api/stocks/quotes?symbols=${encodeURIComponent(stockTickerKey)}`);
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, TickerQuote> };
        if (active && payload.quotes && typeof payload.quotes === 'object') {
          setQuotes((prev) => ({
            ...prev,
            ...payload.quotes,
          }));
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
  }, [stockTickerKey]);

  // Persist workspace & portfolio to localStorage continuously as offline/local cache
  useEffect(() => {
    saveLocalWorkspace(workspace);
  }, [workspace]);

  useEffect(() => {
    saveLocalPortfolio(portfolio);
  }, [portfolio]);

  // Firebase Auth listener & initial Cloud Sync bootstrap
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setAuthError(null);

      if (!nextUser) {
        setCloudReadyUid(null);
        setPendingLocalMerge(null);
        setSaveStatus('local');
        return;
      }

      const localSnapshot = loadLocalWorkspace();
      const localPortfolioSnapshot = loadLocalPortfolio();
      setSaveStatus('saving');
      try {
        const [cloud, cloudPortfolio] = await Promise.all([
          loadCloudWorkspace(nextUser.uid),
          loadCloudPortfolio(nextUser.uid),
        ]);

        if (cloud.exists) {
          setWorkspace(cloud.workspace);
          setDrawingsRevision((r) => r + 1);

          if (cloudPortfolio.exists) {
            setPortfolio(cloudPortfolio.holdings);
          } else if (localPortfolioSnapshot.length > 0) {
            await saveCloudPortfolioHoldings(
              nextUser.uid,
              localPortfolioSnapshot,
              cloud.workspace
            );
            setPortfolio(localPortfolioSnapshot);
          } else {
            setPortfolio([]);
          }

          setSaveStatus('synced');

          const hasMergeableLocal =
            hasLocalCustomizations(localSnapshot) ||
            (cloudPortfolio.exists && localPortfolioSnapshot.length > 0);
          if (hasMergeableLocal) {
            setPendingLocalMerge({
              workspace: localSnapshot,
              portfolio: localPortfolioSnapshot,
            });
          } else {
            setPendingLocalMerge(null);
          }
        } else {
          // Brand new cloud account: seed cloud from current local workspace + portfolio seamlessly
          await saveFullCloudWorkspace(nextUser.uid, localSnapshot);
          if (localPortfolioSnapshot.length > 0) {
            await saveCloudPortfolioHoldings(nextUser.uid, localPortfolioSnapshot, localSnapshot);
          }
          setPendingLocalMerge(null);
          setSaveStatus('synced');
        }
        setCloudReadyUid(nextUser.uid);
      } catch (err) {
        console.error('Cloud workspace load failed:', err);
        setSaveStatus('error');
        setCloudReadyUid(nextUser.uid);
      }
    });

    return () => unsub();
  }, []);

  // Live cross-device Firestore listener for workspace metadata
  useEffect(() => {
    if (!user || cloudReadyUid !== user.uid) return;

    const unsubscribe = subscribeToWorkspaceMeta(
      user.uid,
      (remoteMeta) => {
        setWorkspace((prev) => {
          const watchlistChanged =
            JSON.stringify(prev.watchlist) !== JSON.stringify(remoteMeta.watchlist);
          const indicatorsChanged =
            JSON.stringify(prev.indicators) !== JSON.stringify(remoteMeta.indicators);
          const displayChanged =
            JSON.stringify(prev.display) !== JSON.stringify(remoteMeta.display);

          if (!watchlistChanged && !indicatorsChanged && !displayChanged) {
            return prev;
          }

          return {
            ...prev,
            watchlist: remoteMeta.watchlist,
            indicators: remoteMeta.indicators,
            display: remoteMeta.display,
            updatedAt: remoteMeta.updatedAt,
          };
        });
        setSaveStatus('synced');
      },
      (err) => {
        console.error('Live workspace listener error:', err);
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
        if (areHoldingsEqual(portfolioRef.current, remoteHoldings)) return;
        setPortfolio(remoteHoldings);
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
          return {
            ...prev,
            drawingsBySymbol: nextMap,
            updatedAt: Date.now(),
          };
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

  // Debounced cloud sync for workspace metadata
  const scheduleCloudMetaSave = useCallback((nextWorkspace: WorkspaceState) => {
    const currentUser = userRef.current;
    if (!currentUser) {
      setSaveStatus('local');
      return;
    }

    setSaveStatus('saving');
    if (metaSaveTimerRef.current !== null) {
      window.clearTimeout(metaSaveTimerRef.current);
    }
    metaSaveTimerRef.current = window.setTimeout(async () => {
      metaSaveTimerRef.current = null;
      try {
        await saveCloudWorkspaceMeta(currentUser.uid, nextWorkspace);
        setSaveStatus('synced');
      } catch (err) {
        console.error('Failed to sync workspace metadata:', err);
        setSaveStatus('error');
      }
    }, 400);
  }, []);

  // Debounced cloud sync for portfolio holdings
  const scheduleCloudPortfolioSave = useCallback((nextHoldings: PortfolioHolding[]) => {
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
      try {
        await saveCloudPortfolioHoldings(
          currentUser.uid,
          nextHoldings,
          workspaceRef.current
        );
        setSaveStatus('synced');
      } catch (err) {
        console.error('Failed to sync portfolio holdings:', err);
        setSaveStatus('error');
      }
    }, 300);
  }, []);

  const updateWorkspaceMeta = useCallback(
    (updater: (prev: WorkspaceState) => WorkspaceState) => {
      setWorkspace((prev) => {
        const next = { ...updater(prev), updatedAt: Date.now() };
        scheduleCloudMetaSave(next);
        return next;
      });
    },
    [scheduleCloudMetaSave]
  );

  const updatePortfolio = useCallback(
    (updater: (prev: PortfolioHolding[]) => PortfolioHolding[]) => {
      setPortfolio((prev) => {
        const next = sanitizeHoldingsList(updater(prev));
        scheduleCloudPortfolioSave(next);
        return next;
      });
    },
    [scheduleCloudPortfolioSave]
  );

  const registerAssetMeta = useCallback(
    (pair?: MarketPair, stockInfo?: StockSearchResult) => {
      if (pair) {
        if (pair.source === 'dex') {
          setDexPairs((prev) => ({ ...prev, [pair.symbol]: pair }));
        }
        if (typeof pair.priceUsd === 'number' && Number.isFinite(pair.priceUsd)) {
          setQuotes((prev) => ({
            ...prev,
            [pair.symbol]: {
              symbol: pair.symbol,
              price: pair.priceUsd!,
              changePct: typeof pair.change24h === 'number' ? pair.change24h : 0,
              updatedAt: Date.now(),
            },
          }));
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
      registerAssetMeta(pair, stockInfo);
      setPortfolioOpen(false);
      if (symbol === workspaceRef.current.activeSymbol) return;
      setActiveBarsSummary(null);
      updateWorkspaceMeta((prev) => ({ ...prev, activeSymbol: symbol }));
    },
    [registerAssetMeta, updateWorkspaceMeta]
  );

  const handleSelectInterval = useCallback(
    (interval: TimeframeInterval) => {
      setPortfolioOpen(false);
      if (interval === workspaceRef.current.activeInterval) return;
      updateWorkspaceMeta((prev) => ({ ...prev, activeInterval: interval }));
    },
    [updateWorkspaceMeta]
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
      },
    }));
  }, [updateWorkspaceMeta]);

  const handleDisplayChange = useCallback(
    (display: ChartDisplaySettings) => {
      updateWorkspaceMeta((prev) => ({ ...prev, display }));
    },
    [updateWorkspaceMeta]
  );

  const handleTogglePriceScale = useCallback(() => {
    updateWorkspaceMeta((prev) => ({
      ...prev,
      display: {
        ...prev.display,
        priceScale: prev.display.priceScale === 'logarithm' ? 'normal' : 'logarithm',
      },
    }));
  }, [updateWorkspaceMeta]);

  const handleAddWatchlistSymbol = useCallback(
    (symbol: string, pair?: MarketPair, stockInfo?: StockSearchResult) => {
      registerAssetMeta(pair, stockInfo);
      updateWorkspaceMeta((prev) => {
        if (prev.watchlist.includes(symbol) || prev.watchlist.length >= MAX_WATCHLIST_ITEMS) {
          return prev;
        }
        return { ...prev, watchlist: [...prev.watchlist, symbol] };
      });
    },
    [registerAssetMeta, updateWorkspaceMeta]
  );

  const handleRemoveWatchlistSymbol = useCallback(
    (symbol: string) => {
      updateWorkspaceMeta((prev) => ({
        ...prev,
        watchlist: prev.watchlist.filter((s) => s !== symbol),
      }));
    },
    [updateWorkspaceMeta]
  );

  const handleReorderWatchlist = useCallback(
    (fromIndex: number, toIndex: number) => {
      updateWorkspaceMeta((prev) => {
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= prev.watchlist.length ||
          toIndex >= prev.watchlist.length
        ) {
          return prev;
        }
        const next = [...prev.watchlist];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return { ...prev, watchlist: next };
      });
    },
    [updateWorkspaceMeta]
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
      updatePortfolio((prev) => {
        const targetIndex = params.holdingId
          ? prev.findIndex((h) => h.id === params.holdingId)
          : prev.findIndex((h) => h.symbol === params.symbol);

        if (targetIndex >= 0) {
          const existing = prev[targetIndex];
          const updated = addTransactionToHolding(existing, params.transaction);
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
        return [...prev, cleanHolding];
      });
    },
    [registerAssetMeta, updatePortfolio]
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

  const handleSignIn = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in was canceled or blocked.';
      setAuthError(msg);
      setSettingsOpen(true);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthError(null);
    try {
      await signOutUser();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign out right now.';
      setAuthError(msg);
    }
  }, []);

  const handleMergeLocalToCloud = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser || !pendingLocalMerge) return;

    const mergedWs = mergeWorkspaces(workspaceRef.current, pendingLocalMerge.workspace);
    const mergedPortfolio = mergeHoldings(portfolioRef.current, pendingLocalMerge.portfolio);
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

  const handleLatestBar = useCallback((bar: OhlcBar) => {
    const sym = workspaceRef.current.activeSymbol;
    setQuotes((prev) => {
      if (prev[sym]) return prev;
      return {
        ...prev,
        [sym]: {
          symbol: sym,
          price: bar.close,
          changePct: bar.open > 0 ? ((bar.close - bar.open) / bar.open) * 100 : 0,
          updatedAt: Date.now(),
        },
      };
    });
  }, []);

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
      okxPairs.find((p) => p.symbol === workspace.activeSymbol) ??
      dexPairs[workspace.activeSymbol],
    [pairs, okxPairs, dexPairs, workspace.activeSymbol]
  );

  const activePricePrecision = useMemo(() => {
    if (activePair) return activePair.pricePrecision;
    const resolved = resolvedPrecisions[workspace.activeSymbol];
    if (resolved) return resolved.pricePrecision;
    if (isStockSymbol(workspace.activeSymbol)) return 2;
    const quote = quotes[workspace.activeSymbol];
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
  }, [activePair, resolvedPrecisions, quotes, workspace.activeSymbol]);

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

  const drawingsCountBySymbol = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const [sym, list] of Object.entries(workspace.drawingsBySymbol)) {
      counts[sym] = list.length;
    }
    return counts;
  }, [workspace.drawingsBySymbol]);

  const activeSymbolDrawings = workspace.drawingsBySymbol[workspace.activeSymbol] ?? [];
  const allDrawingsLocked =
    activeSymbolDrawings.length > 0 && activeSymbolDrawings.every((d) => d.lock);
  const anyModalOpen = symbolSearchOpen || indicatorsOpen || settingsOpen || portfolioOpen;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#131722] text-[#d1d4dc]">
      <TopBar
        activeSymbol={workspace.activeSymbol}
        activePairLogoUrl={activePair?.logoUrl}
        activeInterval={workspace.activeInterval}
        pricePrecision={activePricePrecision}
        liveQuote={quotes[workspace.activeSymbol]}
        activeIndicatorCount={activeIndicatorCount}
        saveStatus={authReady ? saveStatus : 'local'}
        user={user}
        watchlistOpen={watchlistOpen}
        portfolioOpen={portfolioOpen}
        holdingsCount={portfolio.length}
        hasLocalMergePending={pendingLocalMerge !== null}
        canUndo={historyState.canUndo}
        canRedo={historyState.canRedo}
        onOpenSymbolSearch={() => setSymbolSearchOpen(true)}
        onSelectInterval={handleSelectInterval}
        onToggleIndicators={() => setIndicatorsOpen((o) => !o)}
        onTogglePortfolio={() => setPortfolioOpen((o) => !o)}
        onUndo={() => chartHandleRef.current?.undo()}
        onRedo={() => chartHandleRef.current?.redo()}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleWatchlist={() => setWatchlistOpen((o) => !o)}
        onSignIn={handleSignIn}
      />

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
              onClick={() => setPendingLocalMerge(null)}
              className="rounded border border-[#2a2e39] px-2.5 py-1 text-xs text-[#868993] hover:text-white"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace Area: Charting View (kept mounted for instant toggle) OR Portfolio View + Right Sidebar */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          className={
            portfolioOpen
              ? 'hidden'
              : 'relative flex min-h-0 flex-1 overflow-hidden'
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
            drawingCount={activeSymbolDrawings.length}
            activeIndicatorCount={activeIndicatorCount}
            activeSymbol={workspace.activeSymbol}
            onSelectTool={setActiveTool}
            onSelectEmoji={(emoji) => {
              setSelectedEmoji(emoji);
              setActiveTool('emojiMarker');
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
            selectedEmoji={selectedEmoji}
            savedDrawings={activeSymbolDrawings}
            drawingsRevision={drawingsRevision}
            disableShortcuts={anyModalOpen}
            onActiveToolChange={setActiveTool}
            onDrawingsChange={handleDrawingsChange}
            onSelectedDrawingChange={setHasSelectedDrawing}
            onHistoryStateChange={setHistoryState}
            onToggleIndicatorVisible={handleToggleIndicatorVisible}
            onRemoveIndicator={handleRemoveIndicator}
            onTogglePriceScale={handleTogglePriceScale}
            onLatestBar={handleLatestBar}
            onActiveBarsSummary={setActiveBarsSummary}
            onResolvedPrecision={handleResolvedPrecision}
          />
        </div>

        {portfolioOpen && (
          <PortfolioView
            holdings={portfolio}
            quotes={quotes}
            pairs={pairs}
            okxPairs={okxPairs}
            dexPairs={dexPairs}
            stockMeta={stockMeta}
            onLogTransaction={handleLogTransaction}
            onUpdateTransaction={handleUpdateTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onUpdateHolding={handleUpdateHolding}
            onDeleteHolding={handleDeleteHolding}
            onOpenChart={(sym) => handleSelectSymbol(sym)}
            onClose={() => setPortfolioOpen(false)}
          />
        )}

        <WatchlistSidebar
          isOpen={watchlistOpen}
          watchlist={workspace.watchlist}
          holdings={portfolio}
          activeSymbol={workspace.activeSymbol}
          activePricePrecision={activePricePrecision}
          activeBarsSummary={activeBarsSummary}
          pairs={pairs}
          okxPairs={okxPairs}
          dexPairs={dexPairs}
          stockMeta={stockMeta}
          quotes={quotes}
          drawingsCountBySymbol={drawingsCountBySymbol}
          onSelectSymbol={handleSelectSymbol}
          onAddSymbol={handleAddWatchlistSymbol}
          onRemoveSymbol={handleRemoveWatchlistSymbol}
          onReorderSymbols={handleReorderWatchlist}
          onOpenFullPortfolio={() => setPortfolioOpen(true)}
          onClose={() => setWatchlistOpen(false)}
        />
      </div>

      {/* Modals */}
      <SymbolSearchModal
        isOpen={symbolSearchOpen}
        pairs={pairs}
        okxPairs={okxPairs}
        activeSymbol={workspace.activeSymbol}
        watchlist={workspace.watchlist}
        quotes={quotes}
        loadingPairs={loadingPairs}
        onSelectSymbol={handleSelectSymbol}
        onAddToWatchlist={handleAddWatchlistSymbol}
        onClose={() => setSymbolSearchOpen(false)}
      />

      <IndicatorMenu
        isOpen={indicatorsOpen}
        indicators={workspace.indicators}
        onChange={handleIndicatorsChange}
        onClose={() => setIndicatorsOpen(false)}
      />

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
        onDismissLocalMerge={() => setPendingLocalMerge(null)}
        onImportWorkspace={handleImportWorkspace}
        onUpdateDisplay={handleDisplayChange}
        onClose={() => setSettingsOpen(false)}
      />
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
