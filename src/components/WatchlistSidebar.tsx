import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  MarketPair,
  PortfolioHolding,
  StockSearchResult,
  TickerQuote,
  WatchlistCollapsedSections,
  WatchlistFlagColor,
  WatchlistFlagValue,
  WatchlistSectionKey,
} from '../types/trading';
import { isDemoMode } from '../utils/demoMode';
import {
  formatCurrencyAmount,
  formatPercent,
  formatPrice,
  formatSymbolDisplay,
  getCurrencySymbol,
  getSymbolChainBadge,
  getSymbolSourceLabel,
  isExplicitDexOrAddressQuery,
  isFuturesSymbol,
  isKrakenSymbol,
  isKucoinSymbol,
  isOkxSymbol,
  isStockSymbol,
  mergeStockAndFuturesResults,
} from '../utils/market';
import {
  buildWatchlistHoldingsLookup,
  computeHoldingValuation,
  computePortfolioSummary,
  formatQuantity,
  resolveWatchlistHoldingBadge,
} from '../utils/portfolio';
import {
  getWatchlistSectionKey,
  nextWatchlistFlagColor,
  WATCHLIST_FLAG_COLORS,
} from '../utils/storage';
import {
  inferRatioPricePrecision,
  isRatioSymbol,
  parseRatioSearchExpression,
} from '../utils/ratio';

import { AssetIcon } from './AssetIcon';
import { SymbolDetailsCard, type ActiveBarsSummary } from './SymbolDetailsCard';

const FLAG_COLOR_META: Record<WatchlistFlagColor, { label: string; hex: string }> = {
  red: { label: 'Red', hex: '#f23645' },
  blue: { label: 'Blue', hex: '#2962ff' },
  green: { label: 'Green', hex: '#089981' },
  amber: { label: 'Amber', hex: '#f59e0b' },
};

const WATCHLIST_SECTIONS: readonly { key: WatchlistSectionKey; label: string }[] = [
  { key: 'crypto', label: 'CRYPTO' },
  { key: 'stocks', label: 'STOCKS & FUTURES' },
  { key: 'ratios', label: 'RATIOS' },
] as const;

const RIGHT_SIDEBAR_WIDTH_STORAGE_KEY = 'vinnieview_right_sidebar_width_v2';
const DEFAULT_SIDEBAR_WIDTH = 290;
const MIN_SIDEBAR_WIDTH = 260;
const MAX_SIDEBAR_WIDTH = 500;

function clampSidebarWidth(width: number): number {
  const viewportCap =
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
      ? Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.45))
      : MAX_SIDEBAR_WIDTH;
  const maxWidth = Math.min(MAX_SIDEBAR_WIDTH, viewportCap);
  return Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxWidth, width)));
}

function loadSavedSidebarWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_WIDTH;
  try {
    const raw = window.localStorage.getItem(RIGHT_SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_SIDEBAR_WIDTH;
    return clampSidebarWidth(parsed);
  } catch {
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

function saveSidebarWidth(width: number): void {
  if (typeof window === 'undefined' || isDemoMode()) return;
  try {
    window.localStorage.setItem(RIGHT_SIDEBAR_WIDTH_STORAGE_KEY, String(clampSidebarWidth(width)));
  } catch {
    // Ignore storage quota errors
  }
}

interface FlagPopoverState {
  symbol: string;
  x: number;
  y: number;
}

interface WatchlistRowErrorBoundaryProps {
  symbol: string;
  onRemove: (symbol: string) => void;
  children: React.ReactNode;
}

interface WatchlistRowErrorBoundaryState {
  hasError: boolean;
}

class WatchlistRowErrorBoundary extends React.Component<
  WatchlistRowErrorBoundaryProps,
  WatchlistRowErrorBoundaryState
> {
  state: WatchlistRowErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): WatchlistRowErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown): void {
    console.warn(`[Watchlist] Isolated row render error for ${this.props.symbol}:`, error);
  }

  render() {
    if (this.state.hasError) {
      const label = typeof this.props.symbol === 'string' ? this.props.symbol : 'Unknown';
      return (
        <li className="flex items-center justify-between px-2 py-1.5 text-xs text-[#787b86]">
          <span className="truncate font-mono font-medium text-[#d1d4dc]">{label}</span>
          <div className="flex items-center gap-2 font-mono">
            <span>—</span>
            <button
              type="button"
              aria-label={`Remove ${label} from watchlist`}
              title="Remove"
              onClick={() => this.props.onRemove(this.props.symbol)}
              className="rounded p-0.5 text-[#787b86] hover:bg-[#f23645]/15 hover:text-[#f23645]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </li>
      );
    }
    return this.props.children;
  }
}

interface WatchlistSidebarProps {
  isOpen: boolean;
  watchlist: string[];
  watchlistFlags?: Record<string, WatchlistFlagValue>;
  collapsedSections?: WatchlistCollapsedSections;
  holdings: PortfolioHolding[];
  activeSymbol: string;
  activePricePrecision: number;
  activeBarsSummary?: ActiveBarsSummary | null;
  pairs: MarketPair[];
  krakenPairs: MarketPair[];
  kucoinPairs: MarketPair[];
  okxPairs: MarketPair[];
  dexPairs: Record<string, MarketPair>;
  stockMeta: Record<string, StockSearchResult>;
  quotes: Record<string, TickerQuote>;
  onSelectSymbol: (symbol: string) => void;
  onAddSymbol: (symbol: string, pair?: MarketPair, stockInfo?: StockSearchResult) => void;
  onRemoveSymbol: (symbol: string) => void;
  onReorderSymbols: (fromIndex: number, toIndex: number) => void;
  onSetSymbolFlag: (symbol: string, color: WatchlistFlagValue) => void;
  onToggleSectionCollapsed: (section: WatchlistSectionKey) => void;
  onUtcDayOpenResolved?: (symbol: string, open: number, utcDayKey?: string) => void;
  mobileFullScreen?: boolean;
  onOpenFullPortfolio: () => void;
  onClose: () => void;
}

export function WatchlistSidebar({
  isOpen,
  watchlist,
  watchlistFlags,
  collapsedSections,
  holdings,
  activeSymbol,
  activePricePrecision,
  activeBarsSummary,
  pairs,
  krakenPairs,
  kucoinPairs,
  okxPairs,
  dexPairs,
  stockMeta,
  quotes,
  onSelectSymbol,
  onAddSymbol,
  onRemoveSymbol,
  onReorderSymbols,
  onSetSymbolFlag,
  onToggleSectionCollapsed,
  onUtcDayOpenResolved,
  mobileFullScreen = false,
  onOpenFullPortfolio,
  onClose,
}: WatchlistSidebarProps) {
  const [sidebarTab, setSidebarTab] = useState<'watchlist' | 'portfolio'>('watchlist');
  const [searchQuery, setSearchQuery] = useState('');
  const [dexSearchResults, setDexSearchResults] = useState<MarketPair[]>([]);
  const [stockSearchResults, setStockSearchResults] = useState<StockSearchResult[]>([]);
  const [remoteSearching, setRemoteSearching] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [flagFilter, setFlagFilter] = useState<'all' | WatchlistFlagColor>('all');
  const [flagPopover, setFlagPopover] = useState<FlagPopoverState | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSavedSidebarWidth());
  const [isResizing, setIsResizing] = useState(false);
  const flagPopoverRef = useRef<HTMLDivElement>(null);
  const resizeStartXRef = useRef(0);
  const resizeStartWidthRef = useRef(DEFAULT_SIDEBAR_WIDTH);
  const latestSidebarWidthRef = useRef(sidebarWidth);
  latestSidebarWidthRef.current = sidebarWidth;

  useEffect(() => {
    if (mobileFullScreen) return;
    const handleViewportResize = () => {
      setSidebarWidth((prev) => clampSidebarWidth(prev));
    };
    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, [mobileFullScreen]);

  useEffect(() => {
    if (!isResizing) return;

    const handlePointerMove = (e: PointerEvent) => {
      const deltaX = resizeStartXRef.current - e.clientX;
      const nextWidth = clampSidebarWidth(resizeStartWidthRef.current + deltaX);
      latestSidebarWidthRef.current = nextWidth;
      setSidebarWidth(nextWidth);
    };

    const handlePointerUp = () => {
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      saveSidebarWidth(latestSidebarWidthRef.current);
      // Ensure nested responsive charts reflow cleanly after splitter drag ends
      window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isResizing]);

  useEffect(() => {
    if (!flagPopover) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (flagPopoverRef.current && !flagPopoverRef.current.contains(e.target as Node)) {
        setFlagPopover(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFlagPopover(null);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [flagPopover]);

  const pairMap = useMemo(() => {
    const map = new Map<string, MarketPair>();
    for (const p of pairs) map.set(p.symbol, p);
    for (const p of krakenPairs) map.set(p.symbol, p);
    for (const p of kucoinPairs) map.set(p.symbol, p);
    for (const p of okxPairs) map.set(p.symbol, p);
    for (const [sym, p] of Object.entries(dexPairs)) map.set(sym, p);
    return map;
  }, [pairs, krakenPairs, kucoinPairs, okxPairs, dexPairs]);

  const safeWatchlist = useMemo(
    () =>
      Array.isArray(watchlist)
        ? watchlist.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : [],
    [watchlist]
  );

  const watchlistSet = useMemo(() => new Set(safeWatchlist), [safeWatchlist]);

  const knownBinanceBases = useMemo(() => {
    const set = new Set<string>();
    for (const p of pairs) {
      if (p.quote === 'USDT' || p.quote === 'USD' || p.quote === 'FDUSD' || p.quote === 'USDC') {
        set.add(p.base.toUpperCase());
      }
    }
    return set;
  }, [pairs]);

  const inlineRatioCandidate = useMemo(
    () => parseRatioSearchExpression(searchQuery, knownBinanceBases),
    [searchQuery, knownBinanceBases]
  );

  const queryIsFutures = useMemo(() => isFuturesSymbol(searchQuery.trim()), [searchQuery]);
  const queryIsExplicitDex = useMemo(
    () => isExplicitDexOrAddressQuery(searchQuery),
    [searchQuery]
  );

  const binanceSearchResults = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex || inlineRatioCandidate) return [];
    const q = searchQuery.trim().toUpperCase().replace(/[/-]/g, '');
    if (!q) return [];
    return pairs
      .filter(
        (p) =>
          !watchlistSet.has(p.symbol) &&
          (p.symbol.includes(q) || p.base.includes(q) || p.quote.includes(q))
      )
      .slice(0, 5);
  }, [pairs, searchQuery, watchlistSet, queryIsFutures, queryIsExplicitDex]);

  const krakenSearchResults = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex) return [];
    const q = searchQuery
      .trim()
      .toUpperCase()
      .replace(/^KRAKEN:/, '')
      .replace(/[/-]/g, '');
    if (!q) return [];
    return krakenPairs
      .filter((p) => {
        if (watchlistSet.has(p.symbol)) return false;
        const compact = `${p.base}${p.quote}`;
        const pairCompact = (p.instId ?? '').replace(/[/-]/g, '');
        return (
          compact.includes(q) ||
          pairCompact.includes(q) ||
          p.base.includes(q) ||
          p.quote.includes(q)
        );
      })
      .slice(0, 5);
  }, [krakenPairs, searchQuery, watchlistSet, queryIsFutures, queryIsExplicitDex]);

  const kucoinSearchResults = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex) return [];
    const q = searchQuery
      .trim()
      .toUpperCase()
      .replace(/^KUCOIN:/, '')
      .replace(/[/-]/g, '');
    if (!q) return [];
    return kucoinPairs
      .filter((p) => {
        if (watchlistSet.has(p.symbol)) return false;
        const compact = (p.instId ?? `${p.base}-${p.quote}`).replace('-', '');
        return compact.includes(q) || p.base.includes(q) || p.quote.includes(q);
      })
      .slice(0, 5);
  }, [kucoinPairs, searchQuery, watchlistSet, queryIsFutures, queryIsExplicitDex]);

  const okxSearchResults = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex) return [];
    const q = searchQuery
      .trim()
      .toUpperCase()
      .replace(/^OKX:/, '')
      .replace(/[/-]/g, '');
    if (!q) return [];
    return okxPairs
      .filter((p) => {
        if (watchlistSet.has(p.symbol)) return false;
        const compact = (p.instId ?? '').replace('-', '');
        return compact.includes(q) || p.base.includes(q) || p.quote.includes(q);
      })
      .slice(0, 5);
  }, [okxPairs, searchQuery, watchlistSet, queryIsFutures, queryIsExplicitDex]);

  const hasAnyCexMatch = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex) return false;
    const q = searchQuery
      .trim()
      .toUpperCase()
      .replace(/^(KRAKEN|KUCOIN|OKX):/, '')
      .replace(/[/-]/g, '');
    if (!q) return false;
    return (
      pairs.some((p) => p.symbol.includes(q) || p.base.includes(q)) ||
      krakenPairs.some((p) => `${p.base}${p.quote}`.includes(q) || p.base.includes(q)) ||
      kucoinPairs.some((p) => `${p.base}${p.quote}`.includes(q) || p.base.includes(q)) ||
      okxPairs.some((p) => `${p.base}${p.quote}`.includes(q) || p.base.includes(q))
    );
  }, [pairs, krakenPairs, kucoinPairs, okxPairs, searchQuery, queryIsFutures, queryIsExplicitDex]);

  const mergedStockSearchResults = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed || queryIsExplicitDex) return [];
    return mergeStockAndFuturesResults(trimmed, stockSearchResults)
      .filter((s) => !watchlistSet.has(s.symbol))
      .slice(0, 6);
  }, [searchQuery, stockSearchResults, watchlistSet, queryIsExplicitDex]);

  // Debounced Yahoo Stocks/ETFs + gated On-Chain DEX lookup right from Watchlist search input
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!isOpen || sidebarTab !== 'watchlist' || trimmed.length < 1 || inlineRatioCandidate) {
      setStockSearchResults([]);
      setDexSearchResults([]);
      setRemoteSearching(false);
      return;
    }

    const controller = new AbortController();
    setRemoteSearching(true);
    const looksLikeAddress =
      /^0x[a-fA-F0-9]{40}$/.test(trimmed) ||
      /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed) ||
      (trimmed.length > 24 && /^[a-zA-Z0-9]+$/.test(trimmed));
    const explicitDex = isExplicitDexOrAddressQuery(trimmed);
    const looksLikeFutures = isFuturesSymbol(trimmed);

    const timer = window.setTimeout(async () => {
      try {
        let fetchedStocks: StockSearchResult[] = [];
        if (!explicitDex && !looksLikeAddress) {
          try {
            const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(trimmed)}`, {
              signal: controller.signal,
            });
            const data = res.ok
              ? ((await res.json()) as { results?: StockSearchResult[] })
              : { results: [] };
            fetchedStocks = Array.isArray(data.results) ? data.results : [];
            setStockSearchResults(
              fetchedStocks.filter((s) => !watchlistSet.has(s.symbol)).slice(0, 5)
            );
          } catch (err) {
            if ((err as Error)?.name !== 'AbortError') setStockSearchResults([]);
          }
        } else {
          setStockSearchResults([]);
        }

        const mergedStockCount =
          !explicitDex && !looksLikeAddress
            ? mergeStockAndFuturesResults(trimmed, fetchedStocks).length
            : 0;
        const shouldSearchDex =
          trimmed.length >= 2 &&
          (explicitDex || (!hasAnyCexMatch && !looksLikeFutures && mergedStockCount === 0));

        if (shouldSearchDex) {
          try {
            const res = await fetch(`/api/dex/search?q=${encodeURIComponent(trimmed)}`, {
              signal: controller.signal,
            });
            const data = res.ok
              ? ((await res.json()) as { pairs?: MarketPair[] })
              : { pairs: [] };
            const items = Array.isArray(data.pairs)
              ? data.pairs
                  .filter(
                    (p) =>
                      !watchlistSet.has(p.symbol) &&
                      (looksLikeAddress || (p.liquidityUsd ?? 0) >= 50_000)
                  )
                  .slice(0, 5)
              : [];
            setDexSearchResults(items);
          } catch (err) {
            if ((err as Error)?.name !== 'AbortError') setDexSearchResults([]);
          }
        } else {
          setDexSearchResults([]);
        }
      } finally {
        if (!controller.signal.aborted) setRemoteSearching(false);
      }
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, sidebarTab, searchQuery, watchlistSet, hasAnyCexMatch, inlineRatioCandidate]);

  const portfolioSummary = useMemo(
    () => computePortfolioSummary(holdings, quotes),
    [holdings, quotes]
  );

  const holdingsLookup = useMemo(
    () => buildWatchlistHoldingsLookup(holdings, quotes),
    [holdings, quotes]
  );

  const flagCounts = useMemo(() => {
    const counts: Record<WatchlistFlagColor, number> = {
      red: 0,
      blue: 0,
      green: 0,
      amber: 0,
    };
    if (!watchlistFlags) return counts;
    for (const sym of safeWatchlist) {
      const c = watchlistFlags[sym];
      if (c !== undefined && c !== null && counts[c] !== undefined) {
        counts[c]++;
      }
    }
    return counts;
  }, [safeWatchlist, watchlistFlags]);

  const groupedSections = useMemo(() => {
    const buckets: Record<WatchlistSectionKey, Array<{ symbol: string; index: number }>> = {
      crypto: [],
      stocks: [],
      ratios: [],
    };
    safeWatchlist.forEach((symbol, index) => {
      const rawFlag = watchlistFlags !== undefined ? watchlistFlags[symbol] : undefined;
      const flag: WatchlistFlagValue =
        rawFlag !== undefined && rawFlag !== null && rawFlag in FLAG_COLOR_META ? rawFlag : null;
      if (flagFilter !== 'all' && flag !== flagFilter) return;
      let key: WatchlistSectionKey = 'crypto';
      try {
        key = getWatchlistSectionKey(symbol);
      } catch {
        key = 'crypto';
      }
      buckets[key].push({ symbol, index });
    });
    return WATCHLIST_SECTIONS.map((sec) => ({
      ...sec,
      items: buckets[sec.key],
    })).filter((sec) => sec.items.length > 0);
  }, [safeWatchlist, watchlistFlags, flagFilter]);

  if (!isOpen) return null;

  return (
    <>
      <aside
        aria-label="Watchlist and Portfolio Sidebar"
        data-testid="watchlist-sidebar"
        style={
          mobileFullScreen
            ? undefined
            : {
                width: `${sidebarWidth}px`,
                minWidth: `${MIN_SIDEBAR_WIDTH}px`,
                maxWidth: `${MAX_SIDEBAR_WIDTH}px`,
              }
        }
        className={
          mobileFullScreen
            ? 'flex min-h-0 flex-1 w-full flex-col overflow-y-auto bg-[#131722] select-none'
            : 'relative hidden lg:flex lg:z-10 lg:min-w-[260px] shrink-0 flex-col border-l border-[#2a2e39] bg-[#131722] select-none'
        }
      >
        {/* Left-Edge Draggable Vertical Splitter Handle (Desktop) */}
        {!mobileFullScreen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize watchlist sidebar"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            data-testid="watchlist-resize-handle"
            title="Drag to resize sidebar · Double-click to reset (290px)"
            onPointerDown={(e) => {
              e.preventDefault();
              resizeStartXRef.current = e.clientX;
              resizeStartWidthRef.current = sidebarWidth;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore if pointer capture is unsupported
              }
              setIsResizing(true);
            }}
            onDoubleClick={() => {
              const reset = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
              setSidebarWidth(reset);
              saveSidebarWidth(reset);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                setSidebarWidth((prev) => {
                  const next = clampSidebarWidth(prev + 16);
                  saveSidebarWidth(next);
                  return next;
                });
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                setSidebarWidth((prev) => {
                  const next = clampSidebarWidth(prev - 16);
                  saveSidebarWidth(next);
                  return next;
                });
              } else if (e.key === 'Home') {
                e.preventDefault();
                const reset = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
                setSidebarWidth(reset);
                saveSidebarWidth(reset);
              }
            }}
            className={`group/resize absolute top-0 bottom-0 -left-[5px] z-30 flex w-[10px] cursor-col-resize touch-none items-center justify-center focus-visible:outline-none ${
              isResizing ? 'bg-[#2962ff]/15' : ''
            }`}
          >
            <div
              className={`h-full w-[2px] transition-colors ${
                isResizing
                  ? 'bg-[#2962ff]'
                  : 'bg-transparent group-hover/resize:bg-[#2962ff]/75 group-focus-visible/resize:bg-[#2962ff]'
              }`}
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 h-7 w-[4px] rounded-full transition-opacity ${
                isResizing
                  ? 'bg-[#5b8cff] opacity-100'
                  : 'bg-[#5b8cff]/80 opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100'
              }`}
            />
          </div>
        )}
        {/* Header with Watchlist | Portfolio Tabs */}
        <div className="flex items-center justify-between gap-1 border-b border-[#2a2e39] px-2 py-1.5">
          <div
            className="flex flex-1 items-center gap-0.5 rounded bg-[#0b0e11] p-0.5"
            role="tablist"
            aria-label="Sidebar view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'watchlist'}
              onClick={() => setSidebarTab('watchlist')}
              className={`flex-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                sidebarTab === 'watchlist'
                  ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                  : 'text-[#868993] hover:text-white'
              }`}
            >
              Watchlist <span className="font-mono opacity-75">{watchlist.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              data-testid="sidebar-portfolio-tab"
              aria-selected={sidebarTab === 'portfolio'}
              onClick={() => setSidebarTab('portfolio')}
              className={`flex-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                sidebarTab === 'portfolio'
                  ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                  : 'text-[#868993] hover:text-white'
              }`}
            >
              Portfolio <span className="font-mono opacity-75">{holdings.length}</span>
            </button>
          </div>
          {!mobileFullScreen && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Sidebar"
              className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {sidebarTab === 'watchlist' ? (
          <div
            className={
              mobileFullScreen
                ? detailsExpanded
                  ? 'flex max-h-[42vh] shrink-0 flex-col overflow-hidden'
                  : 'flex min-h-0 flex-1 flex-col overflow-hidden'
                : detailsExpanded
                  ? 'flex min-h-[150px] flex-[1_1_42%] flex-col overflow-hidden'
                  : 'flex min-h-0 flex-1 flex-col overflow-hidden'
            }
          >
            {/* Add Pair / Stock / CA Search */}
            <div className="relative border-b border-[#2a2e39] p-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#787b86]" />
                <label htmlFor="watchlist-add-input" className="sr-only">
                  Add crypto pair, stock ticker, futures (ES1!), or contract address to watchlist
                </label>
                <input
                  id="watchlist-add-input"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && inlineRatioCandidate) {
                      e.preventDefault();
                      onAddSymbol(inlineRatioCandidate.canonical);
                      setSearchQuery('');
                      return;
                    }
                    if (e.key === 'Enter' && queryIsFutures && mergedStockSearchResults.length > 0) {
                      e.preventDefault();
                      const top = mergedStockSearchResults[0];
                      onAddSymbol(top.symbol, undefined, top);
                      setSearchQuery('');
                    }
                  }}
                  placeholder="Add crypto, AAPL, BTC/NVDA, or ES1!"
                  className="h-7 w-full rounded border border-[#2a2e39] bg-[#0b0e11] pl-7 pr-7 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-1.5 text-[#787b86] hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {searchQuery.trim().length > 0 && (
                <div className="absolute right-2 left-2 top-10 z-20 max-h-72 overflow-y-auto rounded border border-[#2a2e39] bg-[#0b0e11] shadow-2xl">
                  {!inlineRatioCandidate &&
                  binanceSearchResults.length === 0 &&
                  krakenSearchResults.length === 0 &&
                  kucoinSearchResults.length === 0 &&
                  okxSearchResults.length === 0 &&
                  mergedStockSearchResults.length === 0 &&
                  dexSearchResults.length === 0 &&
                  !remoteSearching ? (
                    <div className="px-3 py-2 text-xs text-[#787b86]">No new symbols match</div>
                  ) : (
                    <ul className="divide-y divide-[#1e222d]">
                      {inlineRatioCandidate && (
                        <li>
                          <button
                            type="button"
                            onClick={() => {
                              onAddSymbol(inlineRatioCandidate.canonical);
                              setSearchQuery('');
                            }}
                            className="flex w-full items-center justify-between gap-2 bg-[#131926] px-2.5 py-2 text-left text-xs text-white hover:bg-[#1e222d]"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <AssetIcon
                                symbol={inlineRatioCandidate.canonical}
                                assetType="crypto"
                                size={18}
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate font-mono font-semibold">
                                    {inlineRatioCandidate.displayLabel}
                                  </span>
                                  <span className="font-mono text-[9px] font-semibold text-[#38bdf8]">
                                    RATIO
                                  </span>
                                </div>
                                <div className="truncate font-mono text-[10px] text-[#787b86]">
                                  {watchlistSet.has(inlineRatioCandidate.canonical)
                                    ? 'Already in watchlist — open ratio chart'
                                    : 'Add & open cross-asset ratio'}
                                </div>
                              </div>
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                          </button>
                        </li>
                      )}
                      {binanceSearchResults.map((pair) => (
                        <li key={pair.symbol}>
                          <button
                            type="button"
                            onClick={() => {
                              onAddSymbol(pair.symbol, pair);
                              setSearchQuery('');
                            }}
                            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <AssetIcon symbol={pair.symbol} assetType="crypto" size={18} />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-medium">{pair.symbol}</span>
                                  <span className="text-[9px] text-[#eab308]">Binance</span>
                                </div>
                                {pair.priceUsd !== undefined && (
                                  <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                    ${formatPrice(pair.priceUsd, pair.pricePrecision)}
                                  </div>
                                )}
                              </div>
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                          </button>
                        </li>
                      ))}

                      {krakenSearchResults.map((pair) => (
                        <li key={pair.symbol}>
                          <button
                            type="button"
                            onClick={() => {
                              onAddSymbol(pair.symbol, pair);
                              setSearchQuery('');
                            }}
                            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <AssetIcon symbol={pair.symbol} assetType="crypto" size={18} />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-medium">
                                    {formatSymbolDisplay(pair.symbol)}
                                  </span>
                                  <span className="text-[9px] text-[#a78bfa]">Kraken</span>
                                </div>
                                {pair.priceUsd !== undefined && (
                                  <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                    {pair.quote === 'EUR' ? '€' : '$'}
                                    {formatPrice(pair.priceUsd, pair.pricePrecision)}
                                  </div>
                                )}
                              </div>
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                          </button>
                        </li>
                      ))}

                      {kucoinSearchResults.map((pair) => (
                        <li key={pair.symbol}>
                          <button
                            type="button"
                            onClick={() => {
                              onAddSymbol(pair.symbol, pair);
                              setSearchQuery('');
                            }}
                            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <AssetIcon symbol={pair.symbol} assetType="crypto" size={18} />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-medium">
                                    {formatSymbolDisplay(pair.symbol)}
                                  </span>
                                  <span className="text-[9px] text-[#10b981]">KuCoin</span>
                                </div>
                                {pair.priceUsd !== undefined && (
                                  <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                    {pair.quote === 'EUR' ? '€' : '$'}
                                    {formatPrice(pair.priceUsd, pair.pricePrecision)}
                                  </div>
                                )}
                              </div>
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                          </button>
                        </li>
                      ))}

                      {okxSearchResults.map((pair) => (
                        <li key={pair.symbol}>
                          <button
                            type="button"
                            onClick={() => {
                              onAddSymbol(pair.symbol, pair);
                              setSearchQuery('');
                            }}
                            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <AssetIcon symbol={pair.symbol} assetType="crypto" size={18} />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-medium">
                                    {formatSymbolDisplay(pair.symbol)}
                                  </span>
                                  <span className="text-[9px] text-[#f59e0b]">OKX</span>
                                </div>
                                {pair.priceUsd !== undefined && (
                                  <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                    ${formatPrice(pair.priceUsd, pair.pricePrecision)}
                                  </div>
                                )}
                              </div>
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                          </button>
                        </li>
                      ))}

                      {mergedStockSearchResults.map((st) => {
                        const isFuture = st.quoteType === 'FUTURE' || isFuturesSymbol(st.symbol);
                        return (
                          <li key={st.symbol}>
                            <button
                              type="button"
                              onClick={() => {
                                onAddSymbol(st.symbol, undefined, st);
                                setSearchQuery('');
                              }}
                              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <AssetIcon symbol={st.symbol} assetType="stock" size={18} />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-medium">{st.symbol}</span>
                                    <span
                                      className={`font-mono text-[9px] font-semibold uppercase ${
                                        isFuture ? 'text-[#f59e0b]' : 'text-[#5b8cff]'
                                      }`}
                                    >
                                      {isFuture
                                        ? 'FUTURES · YAHOO'
                                        : st.quoteType === 'ETF'
                                          ? 'ETF'
                                          : 'Stock'}
                                    </span>
                                  </div>
                                  <div className="truncate text-[10px] text-[#787b86]">
                                    {st.name}
                                  </div>
                                </div>
                              </div>
                              <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                            </button>
                          </li>
                        );
                      })}

                      {remoteSearching &&
                        stockSearchResults.length === 0 &&
                        dexSearchResults.length === 0 && (
                          <li className="flex items-center gap-1.5 px-2.5 py-2 text-[11px] text-[#787b86]">
                            <Loader2 className="h-3 w-3 animate-spin text-[#5b8cff]" />
                            <span>Searching stocks &amp; markets...</span>
                          </li>
                        )}

                      {dexSearchResults.map((pair) => (
                        <li key={pair.symbol}>
                          <button
                            type="button"
                            onClick={() => {
                              onAddSymbol(pair.symbol, pair);
                              setSearchQuery('');
                            }}
                            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <AssetIcon
                                symbol={pair.symbol}
                                assetType="crypto"
                                logoUrl={pair.logoUrl}
                                size={18}
                              />
                              <span className="truncate font-mono font-medium">
                                {formatSymbolDisplay(pair.symbol)}
                              </span>
                              {pair.chainLabel && (
                                <span className="shrink-0 font-mono text-[9px] text-[#5b8cff]">
                                  {pair.chainLabel}
                                </span>
                              )}
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Compact Flag Filter Row */}
            <div
              className="flex items-center gap-0.5 border-b border-[#2a2e39] bg-[#0b0e11]/60 px-2 py-1"
              role="group"
              aria-label="Filter watchlist by flag color"
              data-testid="watchlist-flag-filters"
            >
              <button
                type="button"
                data-testid="flag-filter-all"
                aria-pressed={flagFilter === 'all'}
                onClick={() => setFlagFilter('all')}
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                  flagFilter === 'all'
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                }`}
              >
                All
              </button>
              {WATCHLIST_FLAG_COLORS.map((color) => {
                const meta = FLAG_COLOR_META[color];
                const active = flagFilter === color;
                const count = flagCounts[color];
                return (
                  <button
                    key={color}
                    type="button"
                    data-testid={`flag-filter-${color}`}
                    aria-label={`Filter by ${meta.label} flag`}
                    aria-pressed={active}
                    title={`${meta.label} flag (${count})`}
                    onClick={() => setFlagFilter(active ? 'all' : color)}
                    className={`flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                      active
                        ? 'bg-[#1e222d] text-white ring-1 ring-[#3b4150]'
                        : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: meta.hex }}
                      aria-hidden="true"
                    />
                    {count > 0 && <span className="tabular-nums">{count}</span>}
                  </button>
                );
              })}
            </div>

            {/* Column Headers */}
            <div className="grid grid-cols-[1fr_auto] border-b border-[#2a2e39] px-3 py-1 text-[10px] font-medium text-[#787b86]">
              <span>Symbol</span>
              <span className="text-right">Last / Chg%</span>
            </div>

            {/* Collapsible Categorized Watchlist Sections (CRYPTO / STOCKS) */}
            <div className="flex-1 overflow-y-auto">
              {safeWatchlist.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#787b86]">
                  Your watchlist is empty. Search above to add crypto pairs, stocks, ETFs, or DEX
                  tokens.
                </div>
              ) : groupedSections.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#787b86]">
                  <p>No symbols flagged {FLAG_COLOR_META[flagFilter as WatchlistFlagColor]?.label}.</p>
                  <button
                    type="button"
                    onClick={() => setFlagFilter('all')}
                    className="mt-1.5 font-medium text-[#5b8cff] hover:underline"
                  >
                    Show all symbols
                  </button>
                </div>
              ) : (
                <div>
                  {groupedSections.map((section) => {
                    const isCollapsed = Boolean(collapsedSections?.[section.key]);
                    return (
                      <section
                        key={section.key}
                        data-testid={`watchlist-section-${section.key}`}
                        className="border-b border-[#1e222d] last:border-b-0"
                      >
                        <button
                          type="button"
                          data-testid={`watchlist-section-toggle-${section.key}`}
                          aria-expanded={!isCollapsed}
                          onClick={() => onToggleSectionCollapsed(section.key)}
                          className="flex w-full items-center justify-between bg-[#0b0e11]/75 px-2.5 py-1 text-left transition-colors hover:bg-[#1e222d]/80"
                        >
                          <div className="flex items-center gap-1">
                            {isCollapsed ? (
                              <ChevronRight className="h-3 w-3 text-[#787b86]" />
                            ) : (
                              <ChevronDown className="h-3 w-3 text-[#787b86]" />
                            )}
                            <span className="font-mono text-[10px] font-semibold tracking-wider text-[#868993]">
                              {section.label}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[#5d606b] tabular-nums">
                            {section.items.length}
                          </span>
                        </button>

                        {!isCollapsed && (
                          <ul className="divide-y divide-[#1e222d]">
                            {section.items.map(({ symbol, index }, sectionIdx) => {
                              const quote = quotes[symbol];
                              const pair = pairMap.get(symbol);
                              const stockInfo = stockMeta[symbol];
                              const isSelected = symbol === activeSymbol;
                              const rawPrice = quote?.price ?? pair?.priceUsd;
                              const price =
                                typeof rawPrice === 'number' && Number.isFinite(rawPrice)
                                  ? rawPrice
                                  : undefined;
                              const rawChangePct = quote?.changePct ?? pair?.change24h;
                              const changePct =
                                typeof rawChangePct === 'number' && Number.isFinite(rawChangePct)
                                  ? rawChangePct
                                  : undefined;
                              const isUp = (changePct ?? 0) >= 0;
                              let displayLabel = symbol;
                              let chainBadge: string | null = null;
                              let isOkx = false;
                              let isStock = false;
                              let isRatio = false;
                              let holdingBadge: ReturnType<typeof resolveWatchlistHoldingBadge> = null;
                              try {
                                displayLabel = formatSymbolDisplay(symbol) || symbol;
                                chainBadge = getSymbolChainBadge(symbol);
                                isOkx = isOkxSymbol(symbol);
                                isRatio = isRatioSymbol(symbol);
                                isStock = isStockSymbol(symbol);
                                holdingBadge = isRatio
                                  ? null
                                  : resolveWatchlistHoldingBadge(
                                      symbol,
                                      holdingsLookup,
                                      price
                                    );
                              } catch {
                                displayLabel = symbol;
                              }
                              const prefix =
                                !isRatio && isStock && quote
                                  ? getCurrencySymbol(quote.currency)
                                  : '';
                              const rawFlag =
                                watchlistFlags !== undefined ? watchlistFlags[symbol] : undefined;
                              const flagMeta =
                                rawFlag !== undefined && rawFlag !== null
                                  ? FLAG_COLOR_META[rawFlag]
                                  : undefined;
                              const flagColor: WatchlistFlagValue =
                                flagMeta && rawFlag !== undefined ? rawFlag : null;
                              const flagHex = flagMeta ? flagMeta.hex : null;
                              const prevInSection =
                                sectionIdx > 0 ? section.items[sectionIdx - 1].index : null;
                              const nextInSection =
                                sectionIdx < section.items.length - 1
                                  ? section.items[sectionIdx + 1].index
                                  : null;

                              return (
                                <WatchlistRowErrorBoundary
                                  key={symbol}
                                  symbol={symbol}
                                  onRemove={onRemoveSymbol}
                                >
                                  <li
                                    draggable
                                    onDragStart={() => setDragIndex(index)}
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={() => {
                                      if (dragIndex !== null && dragIndex !== index) {
                                        onReorderSymbols(dragIndex, index);
                                      }
                                      setDragIndex(null);
                                    }}
                                    onDragEnd={() => setDragIndex(null)}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      setFlagPopover({
                                        symbol,
                                        x: e.clientX,
                                        y: e.clientY,
                                      });
                                    }}
                                    className={`group relative flex items-center justify-between px-2 py-[var(--vv-watchlist-row-py)] transition-colors ${
                                      isSelected ? 'bg-[#2962ff]/15' : 'hover:bg-[#1e222d]'
                                    }`}
                                  >
                                    {/* Left-Side Clickable Bookmark Flag (Click cycles color; Right-click opens picker) */}
                                    <button
                                      type="button"
                                      data-testid={`watchlist-flag-${symbol}`}
                                      data-flag-value={flagColor !== null ? flagColor : 'none'}
                                      aria-label={
                                        flagMeta
                                          ? `${displayLabel} flag: ${flagMeta.label}. Click to cycle or right-click to choose`
                                          : `Flag ${displayLabel}. Click to cycle or right-click to choose`
                                      }
                                      title={
                                        flagMeta
                                          ? `Flag: ${flagMeta.label} (Click to cycle · Right-click for menu)`
                                          : 'Flag symbol (Click to cycle · Right-click for menu)'
                                      }
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setFlagPopover(null);
                                        onSetSymbolFlag(symbol, nextWatchlistFlagColor(flagColor));
                                      }}
                                      onContextMenu={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setFlagPopover({
                                          symbol,
                                          x: e.clientX,
                                          y: e.clientY,
                                        });
                                      }}
                                      className={`mr-1 flex h-5 w-4 shrink-0 items-center justify-center rounded transition-opacity ${
                                        flagHex !== null
                                          ? 'opacity-100'
                                          : 'text-[#5d606b] opacity-40 hover:opacity-100 group-hover:opacity-80'
                                      }`}
                                    >
                                      <Bookmark
                                        className="h-3 w-3"
                                        style={
                                          flagHex !== null
                                            ? { color: flagHex, fill: flagHex }
                                            : undefined
                                        }
                                      />
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        onSelectSymbol(symbol);
                                        if (window.innerWidth < 1024) onClose();
                                      }}
                                      className="flex min-w-0 flex-1 items-center justify-between gap-1 text-left"
                                    >
                                      <div className="flex min-w-0 flex-1 items-center gap-1.5 pr-0.5">
                                        <AssetIcon
                                          symbol={symbol}
                                          assetType={isStock ? 'stock' : 'crypto'}
                                          logoUrl={pair?.logoUrl}
                                          size={18}
                                        />
                                        <div className="min-w-0 flex-1">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span
                                              title={displayLabel}
                                              className={`shrink-0 max-w-full truncate font-mono font-semibold leading-tight text-[length:var(--vv-ticker-size)] ${
                                                isSelected ? 'text-white' : 'text-[#d1d4dc]'
                                              }`}
                                            >
                                              {displayLabel}
                                            </span>
                                            {holdingBadge && (
                                              <span
                                                data-testid={`watchlist-holding-badge-${symbol}`}
                                                title={holdingBadge.tooltip}
                                                className="min-w-0 shrink truncate rounded border border-[#2962ff]/30 bg-[#2962ff]/15 px-1 py-[1px] font-mono text-[8.5px] font-medium leading-none text-[#7ba4ff] tabular-nums"
                                              >
                                                {holdingBadge.formattedQty}
                                              </span>
                                            )}
                                          </div>
                                          <div className="truncate font-mono text-[9px] text-[#787b86]">
                                            {isRatio
                                              ? 'Cross-Asset Ratio'
                                              : chainBadge
                                                ? `${chainBadge} DEX`
                                                : isKrakenSymbol(symbol)
                                                  ? 'Kraken Spot'
                                                  : isKucoinSymbol(symbol)
                                                    ? 'KuCoin Spot'
                                                    : isOkx
                                                      ? 'OKX Spot'
                                                      : isFuturesSymbol(symbol) ||
                                                          stockInfo?.quoteType === 'FUTURE'
                                                        ? `Futures · ${quote?.currency || 'USD'}`
                                                        : isStock
                                                          ? `${stockInfo?.quoteType === 'ETF' ? 'ETF' : 'Stock'} · ${quote?.currency || 'USD'}`
                                                          : 'Binance Spot'}
                                          </div>
                                        </div>
                                      </div>

                                      <div className="shrink-0 pl-1 text-right font-mono tabular-nums">
                                        <div className="font-medium leading-tight text-white text-[length:var(--vv-price-size)]">
                                          {price !== undefined
                                            ? `${prefix}${formatPrice(
                                                price,
                                                isRatio
                                                  ? inferRatioPricePrecision(price)
                                                  : isStock
                                                    ? 2
                                                    : pair?.pricePrecision
                                              )}`
                                            : '—'}
                                        </div>
                                        <div
                                          className={`leading-tight text-[length:var(--vv-pct-size)] ${
                                            changePct !== undefined
                                              ? isUp
                                                ? 'text-[#089981]'
                                                : 'text-[#f23645]'
                                              : 'text-[#5d606b]'
                                          }`}
                                        >
                                          {formatPercent(changePct)}
                                        </div>
                                      </div>
                                    </button>

                                    {/* Hover / Focus Reorder + Remove Controls (Desktop only) */}
                                    <div className="absolute right-1.5 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded border border-[#2a2e39] bg-[#131722]/95 px-1 py-0.5 opacity-0 shadow-md transition-opacity group-hover:opacity-100 focus-within:opacity-100 md:flex">
                                      <button
                                        type="button"
                                        disabled={prevInSection === null}
                                        aria-label={`Move ${displayLabel} up`}
                                        title="Move up"
                                        onClick={() => {
                                          if (prevInSection !== null) {
                                            onReorderSymbols(index, prevInSection);
                                          }
                                        }}
                                        className="rounded p-0.5 text-[#787b86] hover:bg-[#2a2e39] hover:text-white disabled:opacity-30"
                                      >
                                        <ArrowUp className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={nextInSection === null}
                                        aria-label={`Move ${displayLabel} down`}
                                        title="Move down"
                                        onClick={() => {
                                          if (nextInSection !== null) {
                                            onReorderSymbols(index, nextInSection);
                                          }
                                        }}
                                        className="rounded p-0.5 text-[#787b86] hover:bg-[#2a2e39] hover:text-white disabled:opacity-30"
                                      >
                                        <ArrowDown className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        aria-label={`Remove ${displayLabel} from watchlist`}
                                        title="Remove"
                                        onClick={() => onRemoveSymbol(symbol)}
                                        className="rounded p-0.5 text-[#787b86] hover:bg-[#f23645]/15 hover:text-[#f23645]"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    </div>
                                  </li>
                                </WatchlistRowErrorBoundary>
                              );
                            })}
                          </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right-Click 5-Option Flag Color Popover */}
            {flagPopover && (
              <div
                ref={flagPopoverRef}
                role="menu"
                aria-label="Choose flag color"
                data-testid="flag-color-popover"
                style={{
                  left: Math.min(
                    Math.max(8, flagPopover.x - 120),
                    (typeof window !== 'undefined' ? window.innerWidth : 1200) - 156
                  ),
                  top: Math.min(
                    Math.max(48, flagPopover.y),
                    (typeof window !== 'undefined' ? window.innerHeight : 800) - 170
                  ),
                }}
                className="fixed z-50 w-36 rounded border border-[#2a2e39] bg-[#0b0e11] p-1 shadow-2xl"
              >
                {(() => {
                  const rawCurrent =
                    watchlistFlags !== undefined ? watchlistFlags[flagPopover.symbol] : undefined;
                  const isNoneCurrent = rawCurrent === undefined || rawCurrent === null;
                  return (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="flag-popover-none"
                      onClick={() => {
                        onSetSymbolFlag(flagPopover.symbol, null);
                        setFlagPopover(null);
                      }}
                      className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-[#1e222d] hover:text-white ${
                        isNoneCurrent ? 'bg-[#1e222d] font-semibold text-white' : 'text-[#868993]'
                      }`}
                    >
                      <Bookmark className="h-3 w-3 text-[#5d606b]" />
                      <span>None</span>
                    </button>
                  );
                })()}
                {WATCHLIST_FLAG_COLORS.map((color) => {
                  const meta = FLAG_COLOR_META[color];
                  const rawCurrent =
                    watchlistFlags !== undefined ? watchlistFlags[flagPopover.symbol] : undefined;
                  const isCurrent = rawCurrent === color;
                  return (
                    <button
                      key={color}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onSetSymbolFlag(flagPopover.symbol, color);
                        setFlagPopover(null);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-[#1e222d] ${
                        isCurrent ? 'bg-[#1e222d] font-semibold text-white' : 'text-[#d1d4dc]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Bookmark
                          className="h-3 w-3"
                          style={{ color: meta.hex, fill: meta.hex }}
                        />
                        <span>{meta.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Compact Portfolio Tab inside Right Sidebar */
          <div
            className={
              mobileFullScreen
                ? detailsExpanded
                  ? 'flex max-h-[42vh] shrink-0 flex-col overflow-hidden'
                  : 'flex min-h-0 flex-1 flex-col overflow-hidden'
                : detailsExpanded
                  ? 'flex min-h-[150px] flex-[1_1_42%] flex-col overflow-hidden'
                  : 'flex min-h-0 flex-1 flex-col overflow-hidden'
            }
          >
            <div className="border-b border-[#2a2e39] bg-[#0b0e11]/70 px-3 py-2.5">
              <div className="text-[11px] text-[#787b86]">Total Value</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular-nums">
                {formatCurrencyAmount(
                  portfolioSummary.totalValue,
                  portfolioSummary.primaryCurrency
                )}
              </div>
              <div
                className={`mt-0.5 font-mono text-[11px] tabular-nums ${
                  holdings.length === 0
                    ? 'text-[#787b86]'
                    : portfolioSummary.totalPnl >= 0
                      ? 'text-[#089981]'
                      : 'text-[#f23645]'
                }`}
              >
                {formatCurrencyAmount(
                  portfolioSummary.totalPnl,
                  portfolioSummary.primaryCurrency,
                  2,
                  true
                )}{' '}
                ({formatPercent(portfolioSummary.totalPnlPct)})
              </div>

              <button
                type="button"
                onClick={onOpenFullPortfolio}
                className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded bg-[#2962ff] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors"
              >
                <ExternalLink className="h-3 w-3" />
                <span>Manage Portfolio</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              {holdings.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#787b86]">
                  No holdings yet. Open Manage Portfolio to track crypto &amp; stock positions.
                </div>
              ) : (
                <ul className="divide-y divide-[#1e222d]">
                  {holdings.map((h) => {
                    const val = computeHoldingValuation(h, quotes[h.symbol]);
                    const displayLabel = formatSymbolDisplay(h.symbol);
                    const isSelected = h.symbol === activeSymbol;
                    const pnlUp = (val.unrealizedPnl ?? 0) >= 0;

                    return (
                      <li key={h.id}>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSymbol(h.symbol);
                            if (window.innerWidth < 1024) onClose();
                          }}
                          className={`flex w-full items-center justify-between gap-1.5 px-3 py-[var(--vv-portfolio-sidebar-py)] text-left transition-colors ${
                            isSelected ? 'bg-[#2962ff]/15' : 'hover:bg-[#1e222d]'
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2 pr-1.5">
                            <AssetIcon
                              symbol={h.symbol}
                              assetType={h.assetType}
                              logoUrl={pairMap.get(h.symbol)?.logoUrl}
                              size={20}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-mono font-semibold leading-tight text-white text-[length:var(--vv-ticker-size)]">
                                {displayLabel}
                              </div>
                              <div className="truncate font-mono text-[10px] text-[#787b86] tabular-nums">
                                {formatQuantity(h.quantity)} · {getSymbolSourceLabel(h.symbol)}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <div className="font-medium leading-tight text-white text-[length:var(--vv-price-size)]">
                              {formatCurrencyAmount(
                                val.marketValue ?? val.costBasis,
                                h.currency,
                                2
                              )}
                            </div>
                            <div
                              className={`leading-tight text-[length:var(--vv-pct-size)] ${
                                val.unrealizedPnl !== null
                                  ? pnlUp
                                    ? 'text-[#089981]'
                                    : 'text-[#f23645]'
                                  : 'text-[#5d606b]'
                              }`}
                            >
                              {val.unrealizedPnlPct !== null
                                ? formatPercent(val.unrealizedPnlPct)
                                : '—'}
                            </div>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* Scrollable Ticker Details Drawer (Desktop right sidebar & Mobile/Narrow Watchlist tab) */}
        <SymbolDetailsCard
          symbol={activeSymbol}
          pair={pairMap.get(activeSymbol)}
          stockInfo={stockMeta[activeSymbol]}
          quote={quotes[activeSymbol]}
          fallbackRange={activeBarsSummary}
          pricePrecision={activePricePrecision}
          expanded={detailsExpanded}
          mobileFullScreen={mobileFullScreen}
          onToggleExpanded={() => setDetailsExpanded((prev) => !prev)}
          onUtcDayOpenResolved={onUtcDayOpenResolved}
        />
      </aside>
    </>
  );
}
