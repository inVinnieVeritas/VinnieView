import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { authFetch, useFirebaseAuthUser } from '../utils/authFetch';
import type {
  MarketPair,
  SerializedDrawing,
  StockSearchResult,
  TickerQuote,
} from '../types/trading';
import { useSymbolQuote } from '../services/quoteStore';
import {
  computeUtcDailyChange,
  extractTodayUtcDayOpen,
  formatPrice,
  formatSymbolDisplay,
  getCurrencySymbol,
  getSymbolSourceLabel,
  getUtcDayKey,
  isDexSymbol,
  isFuturesSymbol,
  isOkxSymbol,
  isStockSymbol,
} from '../utils/market';
import { isRatioSymbol } from '../utils/ratio';
import {
  buildDemoDailyHistory,
  buildDemoTickerStats,
  isDemoMode,
} from '../utils/demoMode';
import {
  computePerformanceGrid,
  computeSeasonalsSeries,
  computeSupportResistanceLevels,
  computeTechnicalsSummary,
  computeVolumeVs30dAvg,
  formatCompactUsd,
  formatRelativeAge,
  getAiTaLevelKey,
  hasCorruptedCachedKeyFacts,
  hasMatchingHorizontalDrawing,
  loadCachedKeyFacts,
  loadKeyFactsTimeframePreference,
  looksLikeRawKeyFactsJson,
  sanitizeStructuredKeyFacts,
  saveCachedKeyFacts,
  saveKeyFactsTimeframePreference,
  type AiTaLevel,
  type CachedKeyFacts,
  type DailyCandle,
  type KeyFactsBias,
  type KeyFactsTimeframe,
} from '../utils/tickerDetails';
import { AssetIcon } from './AssetIcon';
import { SeasonalsOverlayChart, TechnicalsGauge } from './TickerDetailsCharts';

export interface ActiveBarsSummary {
  high: number;
  low: number;
  volume: number;
}

interface TickerKeyStatsResponse {
  symbol: string;
  name?: string;
  exchange?: string;
  currency?: string;
  volume24h: number | null;
  dollarVolume24h: number | null;
  volumeIsShares: boolean;
  marketCap: number | null;
  fdv: number | null;
  volumeToMarketCap: number | null;
  updatedAt: number;
}

export interface PlottedAiLevelsState {
  symbol: string;
  timeframe: KeyFactsTimeframe;
  levels: AiTaLevel[];
  hiddenLevelKeys?: string[];
  currencySymbol?: string;
}

interface SymbolDetailsCardProps {
  symbol: string;
  pair?: MarketPair;
  stockInfo?: StockSearchResult;
  quote?: TickerQuote;
  fallbackRange?: ActiveBarsSummary | null;
  pricePrecision?: number;
  expanded?: boolean;
  mobileFullScreen?: boolean;
  plottedAiLevels?: PlottedAiLevelsState | null;
  onPlottedAiLevelsChange?: (next: PlottedAiLevelsState | null) => void;
  symbolDrawings?: SerializedDrawing[];
  onPinAiLevel?: (
    symbol: string,
    timeframe: KeyFactsTimeframe,
    level: AiTaLevel,
    levelIndex: number
  ) => void;
  onToggleExpanded?: () => void;
  onUtcDayOpenResolved?: (symbol: string, open: number, utcDayKey?: string) => void;
}

const CLIENT_CACHE_TTL_MS = 10 * 60 * 1000;
const dailyHistoryClientCache = new Map<string, { bars: DailyCandle[]; fetchedAt: number }>();
const tickerStatsClientCache = new Map<
  string,
  { stats: TickerKeyStatsResponse; fetchedAt: number }
>();

function formatCompactUnits(value: number | null | undefined): string {
  if (value === undefined || value === null || !Number.isFinite(value) || value < 0) return '—';
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(value >= 100 ? 0 : 2);
}

function getFallbackAssetName(
  symbol: string,
  pair?: MarketPair,
  stockInfo?: StockSearchResult,
  stats?: TickerKeyStatsResponse | null
): string {
  if (stats?.name) return stats.name;
  if (stockInfo?.name) return stockInfo.name;
  if (pair?.name) return pair.name;
  if (isRatioSymbol(symbol)) {
    return 'Cross-Asset Ratio';
  }
  if (isDexSymbol(symbol)) {
    return `${formatSymbolDisplay(symbol)} Pool`;
  }
  if (isOkxSymbol(symbol)) {
    return `${formatSymbolDisplay(symbol)} Spot`;
  }
  if (!isStockSymbol(symbol)) {
    return `${formatSymbolDisplay(symbol)} Spot`;
  }
  return formatSymbolDisplay(symbol);
}

export const SymbolDetailsCard: React.FC<SymbolDetailsCardProps> = ({
  symbol,
  pair,
  stockInfo,
  quote: quoteProp,
  fallbackRange,
  pricePrecision = 2,
  expanded: controlledExpanded,
  mobileFullScreen = false,
  plottedAiLevels = null,
  onPlottedAiLevelsChange,
  symbolDrawings = [],
  onPinAiLevel,
  onToggleExpanded,
  onUtcDayOpenResolved,
}) => {
  const storeQuote = useSymbolQuote(symbol);
  const quote = quoteProp ?? storeQuote;
  const [internalExpanded, setInternalExpanded] = useState(true);
  const expanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;
  const handleToggle = useCallback(() => {
    if (onToggleExpanded) {
      onToggleExpanded();
    } else {
      setInternalExpanded((prev) => !prev);
    }
  }, [onToggleExpanded]);

  const [dailyBars, setDailyBars] = useState<DailyCandle[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [stats, setStats] = useState<TickerKeyStatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  // Strictly opt-in Key Facts state with persisted 1D | 1W preference (NEVER auto-fetched!)
  const [keyFactsTimeframe, setKeyFactsTimeframe] = useState<KeyFactsTimeframe>(() =>
    loadKeyFactsTimeframePreference()
  );
  const [keyFacts, setKeyFacts] = useState<CachedKeyFacts | null>(() =>
    loadCachedKeyFacts(symbol, loadKeyFactsTimeframePreference())
  );
  const [keyFactsLoading, setKeyFactsLoading] = useState(false);
  const [keyFactsError, setKeyFactsError] = useState<string | null>(() => {
    const initialTf = loadKeyFactsTimeframePreference();
    const initialEntry = loadCachedKeyFacts(symbol, initialTf);
    return !initialEntry && hasCorruptedCachedKeyFacts(symbol, initialTf)
      ? `Cached ${initialTf} Key Facts was incomplete. Click Refresh (↻) to reload.`
      : null;
  });
  const [relativeNow, setRelativeNow] = useState(() => Date.now());

  const cacheKey = symbol.trim().toUpperCase();
  const activeSymbolRef = useRef(symbol);
  activeSymbolRef.current = symbol;
  const activeKfTimeframeRef = useRef<KeyFactsTimeframe>(keyFactsTimeframe);
  activeKfTimeframeRef.current = keyFactsTimeframe;
  const plottedAiLevelsRef = useRef<PlottedAiLevelsState | null>(plottedAiLevels);
  plottedAiLevelsRef.current = plottedAiLevels;
  const keyFactsRequestIdRef = useRef(0);

  // Sync cached Key Facts from localStorage on ticker or 1D/1W switch (0 API calls)
  // Incrementing keyFactsRequestIdRef also invalidates any stale in-flight request UI mutation.
  useEffect(() => {
    keyFactsRequestIdRef.current += 1;
    const cachedEntry = loadCachedKeyFacts(symbol, keyFactsTimeframe);
    setKeyFacts(cachedEntry);
    setKeyFactsError(
      !cachedEntry && hasCorruptedCachedKeyFacts(symbol, keyFactsTimeframe)
        ? `Cached ${keyFactsTimeframe} Key Facts was incomplete. Click Refresh (↻) to reload.`
        : null
    );
    setKeyFactsLoading(false);
    setRelativeNow(Date.now());
  }, [symbol, keyFactsTimeframe]);

  // Periodically tick relative timestamp label while a cached Key Facts card is visible
  useEffect(() => {
    if (!keyFacts) return;
    const timer = window.setInterval(() => setRelativeNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [keyFacts]);

  // Fetch daily candles (for 30d avg volume, Performance Grid, 3Y Seasonals, Technicals Gauge)
  const isRatio = isRatioSymbol(symbol);
  useEffect(() => {
    if (!symbol) return;
    const cached = dailyHistoryClientCache.get(cacheKey);
    const now = Date.now();
    if (cached && now - cached.fetchedAt < CLIENT_CACHE_TTL_MS) {
      setDailyBars(cached.bars);
      setHistoryLoading(false);
      return;
    }

    if (isDemoMode()) {
      const demoBars = buildDemoDailyHistory(symbol);
      dailyHistoryClientCache.set(cacheKey, { bars: demoBars, fetchedAt: now });
      setDailyBars(demoBars);
      setHistoryLoading(false);
      return;
    }

    let cancelled = false;
    setDailyBars([]);
    setHistoryLoading(true);

    const historyUrl = isRatio
      ? `/api/ratio/klines?symbol=${encodeURIComponent(symbol)}&interval=1d`
      : `/api/ticker/daily-history?symbol=${encodeURIComponent(symbol)}`;

    fetch(historyUrl)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((payload: { bars?: DailyCandle[] }) => {
        if (cancelled) return;
        const bars = Array.isArray(payload.bars) ? payload.bars : [];
        dailyHistoryClientCache.set(cacheKey, { bars, fetchedAt: Date.now() });
        setDailyBars(bars);
      })
      .catch(() => {
        if (!cancelled) setDailyBars([]);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [symbol, cacheKey, isRatio]);

  // Fetch Key Stats (10m server + client cache; CoinGecko / DexScreener / Yahoo metadata)
  useEffect(() => {
    if (!symbol || isRatio) {
      setStats(null);
      setStatsLoading(false);
      return;
    }
    const cached = tickerStatsClientCache.get(cacheKey);
    const now = Date.now();
    if (cached && now - cached.fetchedAt < CLIENT_CACHE_TTL_MS) {
      setStats(cached.stats);
      setStatsLoading(false);
      return;
    }

    if (isDemoMode()) {
      const demoStats = buildDemoTickerStats(symbol);
      tickerStatsClientCache.set(cacheKey, { stats: demoStats, fetchedAt: now });
      setStats(demoStats);
      setStatsLoading(false);
      return;
    }

    let cancelled = false;
    setStats(null);
    setStatsLoading(true);

    fetch(`/api/ticker/stats?symbol=${encodeURIComponent(symbol)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((payload: TickerKeyStatsResponse) => {
        if (cancelled) return;
        tickerStatsClientCache.set(cacheKey, { stats: payload, fetchedAt: Date.now() });
        setStats(payload);
      })
      .catch(() => {
        if (!cancelled) setStats(null);
      })
      .finally(() => {
        if (!cancelled) setStatsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [symbol, cacheKey, isRatio]);

  const assetType: 'crypto' | 'stock' = isStockSymbol(symbol) ? 'stock' : 'crypto';
  const isFuture = isFuturesSymbol(symbol);
  const displaySymbol = formatSymbolDisplay(symbol);
  const sourceLabel = isRatio
    ? 'Cross-Asset Ratio'
    : stats?.exchange ?? stockInfo?.exchange ?? getSymbolSourceLabel(symbol);
  const assetName = getFallbackAssetName(symbol, pair, stockInfo, stats);
  const currencyPrefix = isRatio
    ? ''
    : getCurrencySymbol(stats?.currency ?? pair?.currency ?? quote?.currency);

  // Hydrate central utcDayOpen baseline from loaded 1D candle for crypto tickers (especially KuCoin & DEX)
  const todayUtcOpenFromBars = useMemo(() => {
    if (assetType !== 'crypto' || isRatio) return null;
    return extractTodayUtcDayOpen(dailyBars);
  }, [assetType, isRatio, dailyBars]);

  useEffect(() => {
    if (assetType === 'crypto' && !isRatio && todayUtcOpenFromBars !== null) {
      onUtcDayOpenResolved?.(symbol, todayUtcOpenFromBars, getUtcDayKey());
    }
  }, [assetType, isRatio, symbol, todayUtcOpenFromBars, onUtcDayOpenResolved]);

  const livePrice =
    quote?.price && Number.isFinite(quote.price) && quote.price > 0
      ? quote.price
      : pair?.priceUsd && Number.isFinite(pair.priceUsd) && pair.priceUsd > 0
        ? pair.priceUsd
        : dailyBars.length > 0
          ? dailyBars[dailyBars.length - 1].close
          : undefined;

  const activeUtcDayOpen =
    assetType === 'crypto'
      ? quote?.utcDayOpen !== undefined && Number.isFinite(quote.utcDayOpen) && quote.utcDayOpen > 0
        ? quote.utcDayOpen
        : todayUtcOpenFromBars !== null
          ? todayUtcOpenFromBars
          : pair?.utcDayOpen !== undefined && Number.isFinite(pair.utcDayOpen) && pair.utcDayOpen > 0
            ? pair.utcDayOpen
            : null
      : null;

  const utcDailyFromOpen = useMemo(() => {
    if (livePrice === undefined || activeUtcDayOpen === null) return null;
    return computeUtcDailyChange(livePrice, activeUtcDayOpen);
  }, [livePrice, activeUtcDayOpen]);

  const quoteChangePct =
    utcDailyFromOpen !== null
      ? utcDailyFromOpen.changePct
      : quote?.changePct !== undefined && Number.isFinite(quote.changePct)
        ? quote.changePct
        : quote?.change24h !== undefined && Number.isFinite(quote.change24h)
          ? quote.change24h
          : pair?.change24h !== undefined && Number.isFinite(pair.change24h)
            ? pair.change24h
            : undefined;

  const changePct =
    quoteChangePct !== undefined
      ? quoteChangePct
      : dailyBars.length >= 2 && livePrice !== undefined
        ? ((livePrice - dailyBars[dailyBars.length - 2].close) /
            dailyBars[dailyBars.length - 2].close) *
          100
        : undefined;

  const changeAbs = useMemo(() => {
    if (utcDailyFromOpen !== null) return utcDailyFromOpen.priceChange;
    if (quote?.priceChange !== undefined && Number.isFinite(quote.priceChange)) {
      return quote.priceChange;
    }
    if (livePrice === undefined || changePct === undefined) return undefined;
    const denom = 1 + changePct / 100;
    if (denom <= 0) return undefined;
    const prev = livePrice / denom;
    return livePrice - prev;
  }, [utcDailyFromOpen, quote?.priceChange, livePrice, changePct]);

  const isUp = (changePct ?? 0) >= 0;

  // For the 24h Volume vs 30d Average bar, keep units consistent with daily candle volume
  // (daily candles use base volume for Binance/OKX/Yahoo and USD volume for DEX)
  const rawCandleVol24h = useMemo(() => {
    if (isDexSymbol(symbol)) {
      return stats?.volume24h ?? quote?.volume24h ?? fallbackRange?.volume ?? null;
    }
    if (assetType === 'stock') {
      return stats?.volume24h ?? quote?.volume24h ?? fallbackRange?.volume ?? null;
    }
    // For Binance/OKX, daily kline `volume` is base-asset volume; use latest daily bar volume
    // (or quoteVolume / price approximation if live quote volume is quote-denominated)
    if (dailyBars.length > 0 && dailyBars[dailyBars.length - 1].volume > 0) {
      return dailyBars[dailyBars.length - 1].volume;
    }
    if (quote?.volume24h && livePrice && livePrice > 0) {
      return quote.volume24h / livePrice;
    }
    return fallbackRange?.volume ?? null;
  }, [symbol, assetType, stats?.volume24h, quote?.volume24h, fallbackRange?.volume, dailyBars, livePrice]);

  // All 4 quantitative sections computed 100% locally ($0 extra API calls)
  const volumeComparison = useMemo(
    () => computeVolumeVs30dAvg(dailyBars, rawCandleVol24h),
    [dailyBars, rawCandleVol24h]
  );

  const performanceTiles = useMemo(
    () => computePerformanceGrid(dailyBars, livePrice),
    [dailyBars, livePrice]
  );

  const seasonalsData = useMemo(
    () => computeSeasonalsSeries(dailyBars, livePrice, 3),
    [dailyBars, livePrice]
  );

  const technicalsSummary = useMemo(
    () => computeTechnicalsSummary(dailyBars, livePrice),
    [dailyBars, livePrice]
  );

  const supportResistance = useMemo(
    () => computeSupportResistanceLevels(dailyBars, livePrice),
    [dailyBars, livePrice]
  );

  // Key Stats rows (gracefully hiding unavailable fields like FDV on equities)
  const effectiveVolume24hUsd =
    stats?.dollarVolume24h ??
    (assetType === 'crypto' ? (quote?.volume24h ?? null) : null);

  const effectiveVolumeDisplay = useMemo(() => {
    if (stats?.volumeIsShares && stats.volume24h !== null) {
      return `${formatCompactUnits(stats.volume24h)} sh`;
    }
    if (effectiveVolume24hUsd !== null && effectiveVolume24hUsd > 0) {
      return formatCompactUsd(effectiveVolume24hUsd, currencyPrefix);
    }
    if (volumeComparison.currentVolume !== null && volumeComparison.currentVolume > 0) {
      return isDexSymbol(symbol)
        ? formatCompactUsd(volumeComparison.currentVolume, currencyPrefix)
        : formatCompactUnits(volumeComparison.currentVolume);
    }
    return null;
  }, [stats, effectiveVolume24hUsd, currencyPrefix, volumeComparison.currentVolume, symbol]);

  const effectiveMarketCap = stats?.marketCap ?? null;
  const effectiveFdv = assetType === 'stock' ? null : (stats?.fdv ?? null);
  const effectiveVolToMcap = stats?.volumeToMarketCap ?? null;

  const {
    user: authUser,
    authReady,
    firebaseConfigured,
    signIn: handleSignIn,
  } = useFirebaseAuthUser();

  useEffect(() => {
    if (authUser) {
      setKeyFactsError((prev) =>
        prev && prev.toLowerCase().includes('sign in') ? null : prev
      );
    }
  }, [authUser]);

  const isAiLevelsPlottedForActive = Boolean(
    plottedAiLevels &&
      plottedAiLevels.symbol.trim().toUpperCase() === cacheKey &&
      plottedAiLevels.timeframe === keyFactsTimeframe &&
      plottedAiLevels.levels.length > 0
  );

  const hiddenAiLevelKeySet = useMemo(() => {
    if (!isAiLevelsPlottedForActive || !plottedAiLevels?.hiddenLevelKeys?.length) {
      return new Set<string>();
    }
    return new Set(plottedAiLevels.hiddenLevelKeys);
  }, [isAiLevelsPlottedForActive, plottedAiLevels?.hiddenLevelKeys]);

  const handleSelectKeyFactsTimeframe = useCallback(
    (nextTf: KeyFactsTimeframe) => {
      if (nextTf === keyFactsTimeframe) return;
      saveKeyFactsTimeframePreference(nextTf);
      setKeyFactsTimeframe(nextTf);

      // If AI levels are currently plotted on this symbol, swap in the selected timeframe's
      // cached levels with fresh (empty) per-level exclusions, or cleanly turn plotting OFF.
      const currentPlot = plottedAiLevelsRef.current;
      if (currentPlot && currentPlot.symbol.trim().toUpperCase() === cacheKey) {
        const nextCached = loadCachedKeyFacts(symbol, nextTf);
        const nextLevels = nextCached?.structured?.levels ?? [];
        if (nextLevels.length > 0) {
          onPlottedAiLevelsChange?.({
            symbol,
            timeframe: nextTf,
            levels: nextLevels,
            hiddenLevelKeys: [],
            currencySymbol: currencyPrefix,
          });
        } else {
          onPlottedAiLevelsChange?.(null);
        }
      }
    },
    [keyFactsTimeframe, cacheKey, symbol, currencyPrefix, onPlottedAiLevelsChange]
  );

  const handleTogglePlotAiLevels = useCallback(() => {
    const levels = keyFacts?.structured?.levels ?? [];
    if (isAiLevelsPlottedForActive) {
      onPlottedAiLevelsChange?.(null);
      return;
    }
    if (levels.length === 0) return;
    onPlottedAiLevelsChange?.({
      symbol,
      timeframe: keyFactsTimeframe,
      levels,
      hiddenLevelKeys: [],
      currencySymbol: currencyPrefix,
    });
  }, [
    keyFacts,
    isAiLevelsPlottedForActive,
    symbol,
    keyFactsTimeframe,
    currencyPrefix,
    onPlottedAiLevelsChange,
  ]);

  const handleToggleSingleAiLevel = useCallback(
    (levelKey: string) => {
      const currentPlot = plottedAiLevelsRef.current;
      if (
        !currentPlot ||
        currentPlot.symbol.trim().toUpperCase() !== cacheKey ||
        currentPlot.timeframe !== keyFactsTimeframe
      ) {
        return;
      }
      const nextHidden = new Set(currentPlot.hiddenLevelKeys ?? []);
      if (nextHidden.has(levelKey)) {
        nextHidden.delete(levelKey);
      } else {
        nextHidden.add(levelKey);
      }
      onPlottedAiLevelsChange?.({
        ...currentPlot,
        hiddenLevelKeys: Array.from(nextHidden),
      });
    },
    [cacheKey, keyFactsTimeframe, onPlottedAiLevelsChange]
  );

  // Strictly opt-in Gemini Key Facts trigger (button click ONLY)
  const handleGenerateKeyFacts = useCallback(async () => {
    if (isDemoMode()) {
      setKeyFactsError('AI Key Facts require a live backend sign-in (disabled in Demo Mode).');
      return;
    }
    if (!authUser) {
      setKeyFactsError('Sign in required to generate Key Facts.');
      return;
    }
    if (!livePrice || !Number.isFinite(livePrice) || livePrice <= 0) {
      setKeyFactsError('Waiting for live price data.');
      return;
    }
    const reqId = ++keyFactsRequestIdRef.current;
    const targetSymbol = symbol;
    const targetTimeframe = keyFactsTimeframe;
    const targetCurrencyPrefix = currencyPrefix;

    setKeyFactsLoading(true);
    setKeyFactsError(null);

    try {
      const response = await authFetch('/api/ticker/key-facts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: targetSymbol,
          timeframe: targetTimeframe,
          assetName,
          price: livePrice,
          changePct: changePct ?? 0,
          supportLevels: supportResistance.supportLevels,
          resistanceLevels: supportResistance.resistanceLevels,
          high52w: supportResistance.high52w,
          low52w: supportResistance.low52w,
          technicalsRating:
            technicalsSummary.evaluatedCount > 0 ? technicalsSummary.rating : null,
          rsi14: technicalsSummary.rsi14,
          volumeRatio: volumeComparison.ratio,
        }),
      });
      if (reqId !== keyFactsRequestIdRef.current) return;
      if (!response) {
        setKeyFactsError('Sign in required to generate Key Facts.');
        return;
      }
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        timeframe?: KeyFactsTimeframe;
        summary?: string;
        structured?: unknown;
        bias?: unknown;
        regime?: unknown;
        metrics?: unknown;
        levels?: unknown;
        trigger?: unknown;
        generatedAt?: number;
        model?: string;
        error?: string;
      } | null;
      if (reqId !== keyFactsRequestIdRef.current) return;

      if (!response.ok || !data?.ok || (!data.summary && !data.structured && !data.trigger)) {
        // Keep any currently plotted AI levels intact on network/rate-limit/API error
        if (response.status === 401) {
          setKeyFactsError('Sign in required to generate Key Facts.');
        } else if (response.status === 403) {
          setKeyFactsError(data?.error ?? 'Owner access required to generate Key Facts.');
        } else if (response.status === 429) {
          setKeyFactsError(data?.error ?? 'Too many Key Facts requests. Please wait a moment.');
        } else {
          setKeyFactsError(data?.error ?? 'Unable to generate Key Facts right now.');
        }
        return;
      }

      const structuredCandidate =
        data.structured ??
        (data.bias || data.levels || data.trigger
          ? {
              bias: data.bias,
              regime: data.regime,
              metrics: data.metrics,
              levels: data.levels,
              trigger: data.trigger,
            }
          : null);
      const structured = structuredCandidate
        ? sanitizeStructuredKeyFacts(structuredCandidate, {
            timeframe: targetTimeframe,
            spotPrice: livePrice,
          })
        : null;

      // Guard against raw/truncated JSON strings ever overwriting a valid cache
      if (!structured && (!data.summary || looksLikeRawKeyFactsJson(data.summary))) {
        setKeyFactsError(
          'AI returned an incomplete Key Facts response. Click Refresh (↻) to try again.'
        );
        return;
      }

      const saved = saveCachedKeyFacts(
        targetSymbol,
        {
          summary: data.summary,
          structured,
          timeframe: targetTimeframe,
        },
        data.generatedAt ?? Date.now(),
        data.model
      );

      // Guard against stale response after switching symbol or 1D/1W timeframe
      if (
        reqId !== keyFactsRequestIdRef.current ||
        activeSymbolRef.current.trim().toUpperCase() !== targetSymbol.trim().toUpperCase() ||
        activeKfTimeframeRef.current !== targetTimeframe
      ) {
        return;
      }

      setKeyFacts(saved);
      setRelativeNow(Date.now());

      // Keep plotting ON and swap in updated levels (resetting per-level exclusions) if plotting was active
      const currentPlot = plottedAiLevelsRef.current;
      if (
        currentPlot &&
        currentPlot.symbol.trim().toUpperCase() === targetSymbol.trim().toUpperCase()
      ) {
        const updatedLevels = saved.structured?.levels ?? [];
        if (updatedLevels.length > 0) {
          onPlottedAiLevelsChange?.({
            symbol: targetSymbol,
            timeframe: targetTimeframe,
            levels: updatedLevels,
            hiddenLevelKeys: [],
            currencySymbol: targetCurrencyPrefix,
          });
        } else {
          onPlottedAiLevelsChange?.(null);
        }
      }
    } catch {
      if (reqId === keyFactsRequestIdRef.current) {
        // Preserve currently plotted AI levels untouched on network errors
        setKeyFactsError('Network error while generating Key Facts.');
      }
    } finally {
      if (reqId === keyFactsRequestIdRef.current) {
        setKeyFactsLoading(false);
      }
    }
  }, [
    authUser,
    symbol,
    keyFactsTimeframe,
    currencyPrefix,
    assetName,
    livePrice,
    changePct,
    supportResistance,
    technicalsSummary,
    volumeComparison.ratio,
    onPlottedAiLevelsChange,
  ]);

  const volUnitSuffix =
    isDexSymbol(symbol) ? '' : assetType === 'stock' ? '' : '';

  const formatVolumeBarValue = (val: number | null) => {
    if (val === null) return '—';
    return isDexSymbol(symbol)
      ? formatCompactUsd(val, currencyPrefix)
      : `${formatCompactUnits(val)}${volUnitSuffix}`;
  };

  return (
    <section
      aria-label="Ticker details"
      data-testid="symbol-details-card"
      className={
        mobileFullScreen
          ? 'shrink-0 border-t border-[#2a2e39] bg-[#131722]'
          : expanded
            ? 'flex min-h-0 flex-[1_1_58%] flex-col overflow-hidden border-t border-[#2a2e39] bg-[#131722]'
            : 'shrink-0 border-t border-[#2a2e39] bg-[#131722]'
      }
    >
      {/* Sticky Drawer Collapse Toggle Bar */}
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        data-testid="symbol-details-toggle"
        className={`flex w-full shrink-0 items-center justify-between gap-2 border-b border-[#1e222d] text-left transition-colors hover:bg-[#1e222d] ${
          mobileFullScreen
            ? 'px-2.5 py-1.5 max-md:min-h-[44px] max-md:border-b-0 max-md:px-3.5 max-md:py-2.5'
            : 'px-2.5 py-1.5'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5 max-md:gap-2">
          <AssetIcon
            symbol={symbol}
            assetType={assetType}
            logoUrl={pair?.logoUrl}
            size={16}
          />
          <span
            className={`truncate font-mono text-[11px] font-semibold text-white ${
              mobileFullScreen ? 'max-md:font-sans max-md:text-[13.5px] max-md:text-[#f3f4f6]' : ''
            }`}
          >
            {displaySymbol}
          </span>
          <span
            className={`shrink-0 text-[10px] text-[#787b86] ${
              mobileFullScreen ? 'max-md:text-xs max-md:text-[#9ca3af]' : ''
            }`}
          >
            Details
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 max-md:gap-2">
          {!expanded && livePrice !== undefined && (
            <span
              className={`font-mono text-[10.5px] font-medium text-[#d1d4dc] tabular-nums ${
                mobileFullScreen ? 'max-md:text-[13.5px] max-md:font-semibold max-md:text-[#f3f4f6]' : ''
              }`}
            >
              {currencyPrefix}
              {formatPrice(livePrice, pricePrecision)}
            </span>
          )}
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#787b86] max-md:h-4 max-md:w-4 max-md:text-[#9ca3af]" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-[#787b86] max-md:h-4 max-md:w-4 max-md:text-[#9ca3af]" />
          )}
        </div>
      </button>

      {/* Scrollable Stacked Drawer Body */}
      {expanded && (
        <div
          data-testid="ticker-details-scroll"
          className={
            mobileFullScreen
              ? 'space-y-2.5 px-3 py-3 pb-5'
              : 'flex-1 space-y-2.5 overflow-y-auto px-2.5 py-2.5'
          }
        >
          {/* 1. Header & 24h Volume vs 30d Average Bar */}
          <div
            data-testid="ticker-details-header"
            className="rounded border border-[#2a2e39] bg-[#0b0e11] p-2.5"
          >
            <div className="flex items-start gap-2">
              <AssetIcon
                symbol={symbol}
                assetType={assetType}
                logoUrl={pair?.logoUrl}
                size={24}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[12px] font-semibold leading-tight text-white">
                  {displaySymbol}
                </div>
                <div className="truncate text-[10.5px] leading-tight text-[#b2b5be]" title={assetName}>
                  {assetName}
                </div>
                <div className="mt-0.5 truncate font-mono text-[9.5px] uppercase tracking-wider text-[#787b86]">
                  {isFuture ? `FUTURES · ${sourceLabel}` : sourceLabel}
                </div>
              </div>
            </div>

            {/* Price & 24h Change ($ and %) */}
            <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-t border-[#1e222d] pt-2 font-mono tabular-nums">
              <span className="text-[15px] font-semibold leading-none text-white">
                {livePrice !== undefined
                  ? `${currencyPrefix}${formatPrice(livePrice, pricePrecision)}`
                  : '—'}
              </span>
              {changePct !== undefined && (
                <span
                  className={`text-[10.5px] font-medium leading-none ${
                    isUp ? 'text-[#089981]' : 'text-[#f23645]'
                  }`}
                >
                  {changeAbs !== undefined && (
                    <>
                      {changeAbs >= 0 ? '+' : '-'}
                      {currencyPrefix}
                      {formatPrice(Math.abs(changeAbs), pricePrecision)}{' '}
                    </>
                  )}
                  ({isUp ? '+' : ''}
                  {changePct.toFixed(2)}%)
                </span>
              )}
            </div>

            {/* 24h Volume vs 30-Day Average Bar */}
            <div className="mt-2.5 border-t border-[#1e222d] pt-2">
              <div className="mb-1 flex items-center justify-between text-[9.5px] text-[#787b86]">
                <span>24h Vol vs 30d Avg</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    volumeComparison.ratio !== null && volumeComparison.ratio >= 1
                      ? 'text-[#089981]'
                      : 'text-[#b2b5be]'
                  }`}
                >
                  {volumeComparison.ratio !== null
                    ? `${volumeComparison.ratio.toFixed(2)}×`
                    : historyLoading
                      ? '...'
                      : '—'}
                </span>
              </div>
              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#1e222d]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    volumeComparison.ratio !== null && volumeComparison.ratio >= 1
                      ? 'bg-[#089981]'
                      : 'bg-[#2962ff]'
                  }`}
                  style={{ width: `${volumeComparison.barPct}%` }}
                />
                {/* 1.0x Average Reference Tick at 50% */}
                <div
                  className="pointer-events-none absolute top-0 bottom-0 left-1/2 w-[1px] bg-[#787b86]/70"
                  title="30-day average (1.0×)"
                  aria-hidden="true"
                />
              </div>
              <div className="mt-1 flex items-center justify-between font-mono text-[9.5px] text-[#787b86] tabular-nums">
                <span>Now {formatVolumeBarValue(volumeComparison.currentVolume)}</span>
                <span>Avg {formatVolumeBarValue(volumeComparison.avg30dVolume)}</span>
              </div>
            </div>
          </div>

          {/* 2. Performance Grid (3x2 Local from Daily Candles) */}
          <div
            data-testid="ticker-performance-grid"
            className="rounded border border-[#2a2e39] bg-[#0b0e11] p-2.5"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10.5px] font-semibold tracking-wide text-[#d1d4dc]">
                Performance
              </span>
              <span className="font-mono text-[9.5px] text-[#787b86]">1D Close</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {performanceTiles.map((tile) => {
                const val = tile.returnPct;
                const pos = val !== null && val >= 0;
                const neg = val !== null && val < 0;
                return (
                  <div
                    key={tile.label}
                    className={`rounded border px-1 py-1.5 text-center ${
                      pos
                        ? 'border-[#089981]/25 bg-[#089981]/10'
                        : neg
                          ? 'border-[#f23645]/25 bg-[#f23645]/10'
                          : 'border-[#1e222d] bg-[#131722]'
                    }`}
                  >
                    <div className="font-mono text-[9px] font-medium uppercase tracking-wider text-[#868993]">
                      {tile.label}
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${
                        pos ? 'text-[#089981]' : neg ? 'text-[#f23645]' : 'text-[#5d606b]'
                      }`}
                    >
                      {val !== null
                        ? `${val >= 0 ? '+' : ''}${Math.abs(val) >= 100 ? val.toFixed(0) : val.toFixed(1)}%`
                        : historyLoading
                          ? '...'
                          : 'N/A'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Technicals Gauge (Local 10 MAs + 5 Oscillators) */}
          <div
            data-testid="ticker-technicals-card"
            className="rounded border border-[#2a2e39] bg-[#0b0e11] p-2.5"
          >
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[10.5px] font-semibold tracking-wide text-[#d1d4dc]">
                Technicals
              </span>
              <span className="font-mono text-[9.5px] text-[#787b86]">1D · 15 Ind.</span>
            </div>
            <TechnicalsGauge summary={technicalsSummary} loading={historyLoading} />
          </div>

          {/* 4. Seasonals Overlay Chart (3-Year Local SVG) */}
          <div
            data-testid="ticker-seasonals-card"
            className="rounded border border-[#2a2e39] bg-[#0b0e11] p-2.5"
          >
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10.5px] font-semibold tracking-wide text-[#d1d4dc]">
                Seasonals
              </span>
              <span className="font-mono text-[9.5px] text-[#787b86]">YTD %</span>
            </div>
            <SeasonalsOverlayChart data={seasonalsData} loading={historyLoading} />
          </div>

          {/* 5. Key Stats */}
          <div
            data-testid="ticker-key-stats-card"
            className="rounded border border-[#2a2e39] bg-[#0b0e11] p-2.5"
          >
            <div className="mb-1.5 text-[10.5px] font-semibold tracking-wide text-[#d1d4dc]">
              Key Stats
            </div>

            {statsLoading && !effectiveVolumeDisplay && effectiveMarketCap === null ? (
              <div className="space-y-1.5 py-1">
                <div className="h-3 w-full animate-pulse rounded bg-[#1e222d]" />
                <div className="h-3 w-4/5 animate-pulse rounded bg-[#1e222d]" />
              </div>
            ) : (
              <dl className="divide-y divide-[#1e222d] text-[10.5px]">
                <div className="flex items-center justify-between gap-2 py-1 first:pt-0 last:pb-0">
                  <dt className="text-[#787b86]">24h Volume</dt>
                  <dd className="font-mono font-medium text-[#d1d4dc] tabular-nums">
                    {effectiveVolumeDisplay ?? '—'}
                  </dd>
                </div>

                {effectiveMarketCap !== null && (
                  <div className="flex items-center justify-between gap-2 py-1 first:pt-0 last:pb-0">
                    <dt className="text-[#787b86]">Market Cap</dt>
                    <dd className="font-mono font-medium text-[#d1d4dc] tabular-nums">
                      {formatCompactUsd(effectiveMarketCap, currencyPrefix)}
                    </dd>
                  </div>
                )}

                {effectiveFdv !== null && (
                  <div className="flex items-center justify-between gap-2 py-1 first:pt-0 last:pb-0">
                    <dt className="text-[#787b86]">FDV</dt>
                    <dd className="font-mono font-medium text-[#d1d4dc] tabular-nums">
                      {formatCompactUsd(effectiveFdv, currencyPrefix)}
                    </dd>
                  </div>
                )}

                {effectiveVolToMcap !== null && (
                  <div className="flex items-center justify-between gap-2 py-1 first:pt-0 last:pb-0">
                    <dt className="text-[#787b86]">Vol / MCap</dt>
                    <dd className="font-mono font-medium text-[#d1d4dc] tabular-nums">
                      {(effectiveVolToMcap * 100).toFixed(2)}%
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </div>

          {/* 6. On-Demand "Key Facts" AI Card (Click-to-Load Only, 1D | 1W Scannable Layout) */}
          <div
            data-testid="ticker-key-facts-card"
            className="rounded border border-[#2a2e39] bg-[#0b0e11] p-2.5"
          >
            {/* Header Row 1: Title + 1D | 1W segmented toggle + Refresh */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <Sparkles className="h-3 w-3 shrink-0 text-[#a78bfa]" />
                <span className="truncate text-[10.5px] font-semibold tracking-wide text-[#d1d4dc]">
                  Key Facts
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <div
                  role="group"
                  aria-label="Key Facts timeframe"
                  data-testid="key-facts-timeframe-toggle"
                  className="inline-flex items-center rounded border border-[#2a2e39] bg-[#131722] p-0.5"
                >
                  {(['1D', '1W'] as const).map((tf) => {
                    const active = keyFactsTimeframe === tf;
                    return (
                      <button
                        key={tf}
                        type="button"
                        onClick={() => handleSelectKeyFactsTimeframe(tf)}
                        data-testid={`key-facts-tf-${tf.toLowerCase()}`}
                        aria-pressed={active}
                        className={`rounded-sm px-1.5 py-0.5 font-mono text-[9.5px] font-semibold leading-none transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#2a2e39] text-white'
                            : 'text-[#787b86] hover:text-[#d1d4dc]'
                        }`}
                      >
                        {tf}
                      </button>
                    );
                  })}
                </div>
                {(keyFacts || (keyFactsError && authUser)) && (
                  <button
                    type="button"
                    onClick={handleGenerateKeyFacts}
                    disabled={keyFactsLoading}
                    aria-label="Refresh Key Facts"
                    title={`Refresh ${keyFactsTimeframe} Key Facts`}
                    data-testid="key-facts-refresh-btn"
                    className="rounded p-1 text-[#787b86] transition-colors hover:bg-[#1e222d] hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${keyFactsLoading ? 'animate-spin text-[#a78bfa]' : ''}`}
                    />
                  </button>
                )}
              </div>
            </div>

            {keyFacts ? (
              keyFacts.structured ? (
                (() => {
                  const s = keyFacts.structured;
                  const biasStyles: Record<
                    KeyFactsBias,
                    { label: string; className: string }
                  > = {
                    bullish: {
                      label: 'Bullish',
                      className: 'border-[#089981]/40 bg-[#089981]/12 text-[#26c6a8]',
                    },
                    neutral: {
                      label: 'Neutral',
                      className: 'border-[#475569]/50 bg-[#1e222d] text-[#cbd5e1]',
                    },
                    bearish: {
                      label: 'Bearish',
                      className: 'border-[#f23645]/40 bg-[#f23645]/12 text-[#ff6b78]',
                    },
                  };
                  const biasMeta = biasStyles[s.bias];
                  const volLabel = keyFactsTimeframe === '1W' ? 'Vol 12w' : 'Vol 30d';
                  const hasMetrics =
                    s.metrics.rsi !== null ||
                    s.metrics.volumeRatio !== null ||
                    Boolean(s.metrics.rating);
                  const levelCount = s.levels.length;

                  return (
                    <div className="mt-2 space-y-2">
                      {/* Header Row 2: Bias/Regime + Updated Xm ago */}
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          data-testid="key-facts-bias-pill"
                          className={`inline-flex max-w-[138px] items-center truncate rounded border px-1.5 py-0.5 text-[9.5px] font-semibold leading-tight ${biasMeta.className}`}
                          title={`${biasMeta.label} · ${s.regime}`}
                        >
                          <span className="truncate">
                            {biasMeta.label} · {s.regime}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[9px] tabular-nums text-[#787b86]">
                          {keyFactsLoading
                            ? 'Refreshing…'
                            : formatRelativeAge(keyFacts.generatedAt, relativeNow)}
                        </span>
                      </div>

                      {/* Compact Metric Chips Row */}
                      {hasMetrics && (
                        <div
                          data-testid="key-facts-metrics-row"
                          className="flex flex-wrap items-center gap-1 border-t border-[#1e222d] pt-1.5"
                        >
                          {s.metrics.rsi !== null && (
                            <span className="inline-flex items-center gap-1 rounded bg-[#131722] px-1.5 py-0.5 font-mono text-[9.5px] tabular-nums text-[#c7cad3]">
                              <span className="text-[#787b86]">RSI</span>
                              <span className="font-semibold text-[#e5e7eb]">
                                {s.metrics.rsi.toFixed(1)}
                              </span>
                            </span>
                          )}
                          {s.metrics.volumeRatio !== null && (
                            <span className="inline-flex items-center gap-1 rounded bg-[#131722] px-1.5 py-0.5 font-mono text-[9.5px] tabular-nums text-[#c7cad3]">
                              <span className="text-[#787b86]">{volLabel}</span>
                              <span className="font-semibold text-[#e5e7eb]">
                                {s.metrics.volumeRatio.toFixed(2)}x
                              </span>
                            </span>
                          )}
                          {s.metrics.rating && (
                            <span
                              className={`inline-flex items-center rounded bg-[#131722] px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                s.metrics.rating.toLowerCase().includes('buy')
                                  ? 'text-[#26c6a8]'
                                  : s.metrics.rating.toLowerCase().includes('sell')
                                    ? 'text-[#ff6b78]'
                                    : 'text-[#cbd5e1]'
                              }`}
                            >
                              {s.metrics.rating}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Scannable Key Levels Rows (display-only with full hover tooltip + per-level eye toggle while plotted) */}
                      {levelCount > 0 && (
                        <div
                          data-testid="key-facts-levels-list"
                          className="space-y-1 border-t border-[#1e222d] pt-1.5"
                        >
                          <div className="flex items-center justify-between text-[9.5px] font-medium text-[#787b86]">
                            <span>Key Levels ({keyFactsTimeframe})</span>
                            <span className="font-mono text-[9px] text-[#64748b]">Price</span>
                          </div>
                          <div className="divide-y divide-[#1e222d]/80">
                            {s.levels.map((lvl, idx) => {
                              const levelKey = getAiTaLevelKey(lvl, idx);
                              const isHiddenOnChart =
                                isAiLevelsPlottedForActive && hiddenAiLevelKeySet.has(levelKey);
                              const isPinned = hasMatchingHorizontalDrawing(
                                symbolDrawings,
                                lvl.price
                              );
                              const typeLabel =
                                lvl.type === 'target'
                                  ? 'Target'
                                  : lvl.type === 'resistance'
                                    ? 'Res'
                                    : 'Sup';
                              const typeColor =
                                lvl.type === 'target'
                                  ? 'text-[#c084fc]'
                                  : lvl.type === 'resistance'
                                    ? 'text-[#f87171]'
                                    : 'text-[#34d399]';
                              const formattedPrice = `${currencyPrefix}${formatPrice(
                                lvl.price,
                                pricePrecision
                              )}`;
                              const tooltipText = lvl.note
                                ? `${lvl.label} (${formattedPrice}) — ${lvl.note}`
                                : `${lvl.label} (${formattedPrice})`;

                              return (
                                <div
                                  key={`${lvl.type}-${lvl.price}-${idx}`}
                                  title={tooltipText}
                                  className={`py-1.5 first:pt-1 last:pb-0 transition-opacity ${
                                    isHiddenOnChart ? 'opacity-50' : ''
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div className="flex min-w-0 items-baseline gap-1.5">
                                      <span
                                        className={`shrink-0 text-[10px] font-semibold ${typeColor}`}
                                      >
                                        {typeLabel}
                                      </span>
                                      <span className="truncate text-[10.5px] font-medium text-[#e2e8f0]">
                                        {lvl.label}
                                      </span>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                      <span className="font-mono text-[11px] font-semibold tabular-nums text-white">
                                        {formattedPrice}
                                      </span>
                                      {isAiLevelsPlottedForActive && onPlottedAiLevelsChange && (
                                        <button
                                          type="button"
                                          onClick={() => handleToggleSingleAiLevel(levelKey)}
                                          data-testid={`ai-level-eye-toggle-${idx}`}
                                          aria-pressed={!isHiddenOnChart}
                                          aria-label={
                                            isHiddenOnChart
                                              ? `Show ${lvl.label} on chart`
                                              : `Hide ${lvl.label} on chart`
                                          }
                                          title={
                                            isHiddenOnChart
                                              ? `Show ${lvl.label} on chart`
                                              : `Hide ${lvl.label} on chart`
                                          }
                                          className={`rounded p-0.5 transition-colors ${
                                            isHiddenOnChart
                                              ? 'text-[#64748b] hover:bg-[#1e222d] hover:text-[#cbd5e1]'
                                              : 'text-[#c084fc] hover:bg-[#2e1065]/70 hover:text-white'
                                          }`}
                                        >
                                          {isHiddenOnChart ? (
                                            <EyeOff className="h-3.5 w-3.5" />
                                          ) : (
                                            <Eye className="h-3.5 w-3.5" />
                                          )}
                                        </button>
                                      )}
                                      {onPinAiLevel &&
                                        (isPinned ? (
                                          <button
                                            type="button"
                                            disabled
                                            data-testid={`ai-level-pin-btn-${idx}`}
                                            data-pinned="true"
                                            aria-label="Saved to chart drawings"
                                            title="Saved to chart drawings"
                                            className="cursor-default rounded p-0.5 text-[#089981]"
                                          >
                                            <Check className="h-3.5 w-3.5" />
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onPinAiLevel(symbol, keyFactsTimeframe, lvl, idx)
                                            }
                                            data-testid={`ai-level-pin-btn-${idx}`}
                                            data-pinned="false"
                                            aria-label={`Pin ${lvl.label} to chart drawings`}
                                            title={`Pin ${lvl.label} to chart drawings`}
                                            className="rounded p-0.5 text-[#94a3b8] transition-colors hover:bg-[#2e1065]/70 hover:text-[#c084fc]"
                                          >
                                            <Plus className="h-3.5 w-3.5" />
                                          </button>
                                        ))}
                                    </div>
                                  </div>
                                  {lvl.note && (
                                    <p className="mt-1 line-clamp-2 text-[12px] leading-[1.35] text-[#cbd5e1]">
                                      {lvl.note}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Highlighted 1-Sentence Trigger Callout */}
                      <div
                        data-testid="key-facts-trigger-callout"
                        className="rounded border border-[#2a2e39] bg-[#131722] px-2 py-1.5"
                      >
                        <div className="mb-0.5 text-[9.5px] font-semibold tracking-wide text-[#c084fc]">
                          Trigger
                        </div>
                        <p className="text-[11px] leading-[1.4] text-[#e2e8f0]">{s.trigger}</p>
                      </div>

                      {/* Opt-in Ephemeral Chart Plot Toggle */}
                      {levelCount > 0 && onPlottedAiLevelsChange && (
                        <button
                          type="button"
                          onClick={handleTogglePlotAiLevels}
                          data-testid="plot-ai-levels-btn"
                          aria-pressed={isAiLevelsPlottedForActive}
                          className={`flex w-full items-center justify-center gap-1.5 rounded border px-2 py-1.5 text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                            isAiLevelsPlottedForActive
                              ? 'border-[#c084fc] bg-[#2e1065] text-white hover:bg-[#3b0764]'
                              : 'border-[#c084fc]/50 bg-[#2e1065]/60 text-[#e9d5ff] hover:bg-[#2e1065] hover:text-white'
                          }`}
                        >
                          {isAiLevelsPlottedForActive ? (
                            <>
                              <EyeOff className="h-3 w-3 shrink-0" />
                              <span>Hide AI {keyFactsTimeframe} Levels</span>
                            </>
                          ) : (
                            <>
                              <Eye className="h-3 w-3 shrink-0" />
                              <span>
                                Plot AI {keyFactsTimeframe} Levels ({levelCount})
                              </span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  );
                })()
              ) : !looksLikeRawKeyFactsJson(keyFacts.summary) ? (
                /* Graceful Legacy Plain-Text Cache Fallback */
                <div className="mt-2">
                  <p className="text-[11px] leading-[1.45] text-[#c7cad3]">{keyFacts.summary}</p>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[9.5px] text-[#787b86]">
                    <span>{formatRelativeAge(keyFacts.generatedAt, relativeNow)}</span>
                    {keyFactsLoading && <span className="text-[#a78bfa]">Refreshing…</span>}
                  </div>
                </div>
              ) : (
                /* Recovery Prompt when Legacy Cache Contains Raw/Truncated JSON */
                <div
                  data-testid="key-facts-corrupted-fallback"
                  className="mt-2 space-y-2 rounded border border-[#f23645]/35 bg-[#131722]/70 p-2"
                >
                  <p className="text-[10.5px] leading-snug text-[#cbd5e1]">
                    Cached {keyFactsTimeframe} Key Facts was incomplete. Click Refresh (↻) to reload.
                  </p>
                  <button
                    type="button"
                    onClick={handleGenerateKeyFacts}
                    disabled={keyFactsLoading}
                    className="flex w-full items-center justify-center gap-1.5 rounded border border-[#a78bfa]/45 bg-[#a78bfa]/12 px-2 py-1 text-[10.5px] font-medium text-[#c4b5fd] transition-colors hover:bg-[#a78bfa]/22 hover:text-white disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3 w-3 ${keyFactsLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh {keyFactsTimeframe} Key Facts</span>
                  </button>
                </div>
              )
            ) : authReady && !authUser ? (
              <div
                data-testid="key-facts-signin-required"
                className="mt-2 space-y-2 rounded border border-[#1e222d] bg-[#131722]/70 p-2"
              >
                <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-[#d1d4dc]">
                  <Lock className="h-3 w-3 text-[#787b86]" />
                  <span>{firebaseConfigured ? 'Sign in required' : 'Firebase not configured'}</span>
                </div>
                <p className="text-[10px] leading-snug text-[#787b86]">
                  {firebaseConfigured
                    ? 'Sign in with Google to generate on-demand Key Facts.'
                    : 'Key Facts requires Firebase sign-in (not configured in this environment).'}
                </p>
                {firebaseConfigured && (
                  <button
                    type="button"
                    onClick={() => void handleSignIn()}
                    className="flex w-full items-center justify-center gap-1.5 rounded border border-[#2962ff]/50 bg-[#2962ff]/15 px-2.5 py-1.5 text-[11px] font-medium text-[#5b8cff] transition-colors hover:bg-[#2962ff]/25 hover:text-white"
                  >
                    <span>Sign in with Google</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <p className="text-[10.5px] leading-snug text-[#787b86]">
                  On-demand structured {keyFactsTimeframe} brief with bias, key TA levels, and
                  actionable trigger.
                </p>
                <button
                  type="button"
                  onClick={handleGenerateKeyFacts}
                  disabled={keyFactsLoading}
                  data-testid="generate-key-facts-btn"
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-[#a78bfa]/45 bg-[#a78bfa]/12 px-2.5 py-1.5 text-[11px] font-medium text-[#c4b5fd] transition-colors hover:bg-[#a78bfa]/22 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {keyFactsLoading ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>Generating {keyFactsTimeframe}…</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3 w-3" />
                      <span>Generate {keyFactsTimeframe} Key Facts</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {keyFactsError && (
              <p className="mt-1.5 text-[10px] leading-snug text-[#f23645]">{keyFactsError}</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
