import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CompareOverlayItem,
  MarketPair,
  StockSearchResult,
} from '../types/trading';
import {
  formatSymbolDisplay,
  isFuturesSymbol,
  isStockSymbol,
  mergeStockAndFuturesResults,
} from '../utils/market';
import {
  buildRatioSymbol,
  isRatioSymbol,
  MAX_COMPARE_OVERLAYS,
} from '../utils/ratio';
import { isDemoMode, searchDemoStocks } from '../utils/demoMode';
import { AssetIcon } from './AssetIcon';

const COMPARE_QUICK_PICKS: Array<{ symbol: string; label: string; group: string }> = [
  { symbol: 'BTCUSDT', label: 'Bitcoin', group: 'Crypto' },
  { symbol: 'ETHUSDT', label: 'Ethereum', group: 'Crypto' },
  { symbol: 'SOLUSDT', label: 'Solana', group: 'Crypto' },
  { symbol: 'NVDA', label: 'NVIDIA', group: 'Stock' },
  { symbol: 'SPY', label: 'S&P 500 ETF', group: 'ETF' },
  { symbol: 'QQQ', label: 'Nasdaq 100 ETF', group: 'ETF' },
  { symbol: 'GC1!', label: 'Gold Futures', group: 'Futures' },
];

interface ComparePopoverProps {
  isOpen: boolean;
  activeSymbol: string;
  overlays: CompareOverlayItem[];
  watchlist: string[];
  pairs: MarketPair[];
  krakenPairs: MarketPair[];
  kucoinPairs: MarketPair[];
  okxPairs: MarketPair[];
  onAddOverlay: (symbol: string) => void;
  onToggleVisibility: (symbol: string) => void;
  onRemoveOverlay: (symbol: string) => void;
  onClearAll: () => void;
  onOpenRatio: (ratioSymbol: string) => void;
  onClose: () => void;
}

export function ComparePopover({
  isOpen,
  activeSymbol,
  overlays,
  watchlist,
  pairs,
  krakenPairs,
  kucoinPairs,
  okxPairs,
  onAddOverlay,
  onToggleVisibility,
  onRemoveOverlay,
  onClearAll,
  onOpenRatio,
  onClose,
}: ComparePopoverProps) {
  const [query, setQuery] = useState('');
  const [stockResults, setStockResults] = useState<StockSearchResult[]>([]);
  const [stockLoading, setStockLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setStockResults([]);
      setStockLoading(false);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 1) {
      setStockResults([]);
      setStockLoading(false);
      return;
    }

    if (isDemoMode()) {
      setStockResults(searchDemoStocks(trimmed));
      setStockLoading(false);
      return;
    }

    const controller = new AbortController();
    setStockLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as { results?: StockSearchResult[] };
        if (res.ok && Array.isArray(data.results)) {
          setStockResults(data.results);
        } else {
          setStockResults([]);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setStockResults([]);
      } finally {
        if (!controller.signal.aborted) {
          setStockLoading(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query]);

  const activeSet = useMemo(() => new Set(overlays.map((o) => o.symbol)), [overlays]);
  const atLimit = overlays.length >= MAX_COMPARE_OVERLAYS;
  const activeIsRatio = isRatioSymbol(activeSymbol);

  const searchMatches = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const qUpper = trimmed.toUpperCase().replace(/[/-]/g, '');
    const results: Array<{ symbol: string; subtitle: string; badge: string }> = [];
    const seen = new Set<string>();

    const push = (symbol: string, subtitle: string, badge: string) => {
      if (seen.has(symbol) || isRatioSymbol(symbol)) return;
      seen.add(symbol);
      results.push({ symbol, subtitle, badge });
    };

    for (const p of pairs) {
      if (p.symbol.includes(qUpper) || p.base.includes(qUpper)) {
        push(p.symbol, `${p.base}/${p.quote}`, 'Binance');
        if (results.length >= 10) break;
      }
    }

    const mergedStocks = mergeStockAndFuturesResults(trimmed, stockResults);
    for (const s of mergedStocks) {
      push(
        s.symbol,
        s.name || s.exchange || 'Stock',
        s.quoteType === 'FUTURE' || isFuturesSymbol(s.symbol)
          ? 'Futures'
          : s.quoteType === 'ETF'
            ? 'ETF'
            : 'Stock'
      );
      if (results.length >= 20) break;
    }

    for (const list of [
      { items: krakenPairs, badge: 'Kraken' },
      { items: kucoinPairs, badge: 'KuCoin' },
      { items: okxPairs, badge: 'OKX' },
    ]) {
      for (const p of list.items) {
        const compact = `${p.base}${p.quote}`;
        if (compact.includes(qUpper) || p.base.includes(qUpper)) {
          push(p.symbol, formatSymbolDisplay(p.symbol), list.badge);
          if (results.length >= 26) break;
        }
      }
    }

    return results.slice(0, 24);
  }, [query, pairs, krakenPairs, kucoinPairs, okxPairs, stockResults]);

  const watchlistPicks = useMemo(() => {
    return watchlist
      .filter((sym) => sym !== activeSymbol && !isRatioSymbol(sym))
      .slice(0, 8);
  }, [watchlist, activeSymbol]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-label="Compare Symbols"
      className="fixed left-2 right-2 top-12 z-50 flex max-h-[75vh] flex-col overflow-hidden rounded border border-[#2a2e39] bg-[#131722] shadow-2xl sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-1.5 sm:w-80"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#2a2e39] px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-white">Compare (% Overlay)</span>
          <span className="font-mono text-[10px] text-[#787b86] tabular-nums">
            {overlays.length}/{MAX_COMPARE_OVERLAYS}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {overlays.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="rounded px-1.5 py-0.5 text-[11px] text-[#868993] hover:bg-[#1e222d] hover:text-[#f23645]"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close compare popover"
            className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Active Overlays */}
      {overlays.length > 0 && (
        <div className="border-b border-[#2a2e39] bg-[#0b0e11]/60 px-3 py-2">
          <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
            Active Overlays (Pinned)
          </div>
          <ul className="space-y-1">
            {overlays.map((item) => {
              const isSameAsMain = item.symbol === activeSymbol;
              const ratioTarget = !activeIsRatio
                ? buildRatioSymbol(activeSymbol, item.symbol)
                : null;
              return (
                <li
                  key={item.symbol}
                  className="flex items-center justify-between gap-2 rounded bg-[#131722] px-2 py-1 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <span
                      className={`truncate font-mono text-[11px] font-semibold ${
                        item.visible && !isSameAsMain
                          ? 'text-[#d1d4dc]'
                          : 'text-[#5d606b] line-through'
                      }`}
                    >
                      {formatSymbolDisplay(item.symbol)}
                    </span>
                    {isSameAsMain && (
                      <span className="font-mono text-[10px] text-[#787b86]">Main</span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {ratioTarget && (
                      <button
                        type="button"
                        title={`Open Ratio Chart (${formatSymbolDisplay(ratioTarget)})`}
                        onClick={() => {
                          onOpenRatio(ratioTarget);
                          onClose();
                        }}
                        className="rounded p-1 text-[#787b86] hover:bg-[#1e222d] hover:text-[#5b8cff]"
                      >
                        <ArrowLeftRight className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      title={item.visible ? 'Hide overlay' : 'Show overlay'}
                      onClick={() => onToggleVisibility(item.symbol)}
                      className="rounded p-1 text-[#787b86] hover:bg-[#1e222d] hover:text-white"
                    >
                      {item.visible ? (
                        <Eye className="h-3 w-3" />
                      ) : (
                        <EyeOff className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      title={`Remove ${formatSymbolDisplay(item.symbol)}`}
                      onClick={() => onRemoveOverlay(item.symbol)}
                      className="rounded p-1 text-[#787b86] hover:bg-[#1e222d] hover:text-[#f23645]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Search Input */}
      <div className="border-b border-[#2a2e39] px-3 py-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#787b86]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Add crypto, stock, ETF, or futures..."
            className="w-full rounded border border-[#2a2e39] bg-[#0b0e11] py-1.5 pl-8 pr-7 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
          />
          {stockLoading && (
            <Loader2 className="pointer-events-none absolute right-2 h-3.5 w-3.5 animate-spin text-[#5b8cff]" />
          )}
        </div>
        {atLimit && (
          <p className="mt-1.5 text-[10px] text-[#f59e0b]">
            Maximum of {MAX_COMPARE_OVERLAYS} overlays active. Remove one to add another.
          </p>
        )}
      </div>

      {/* Results / Quick Picks */}
      <div className="flex-1 overflow-y-auto py-1">
        {query.trim().length > 0 ? (
          searchMatches.length === 0 ? (
            <div className="px-3 py-5 text-center text-xs text-[#787b86]">
              {stockLoading ? 'Searching markets...' : 'No matching symbols found.'}
            </div>
          ) : (
            <ul className="divide-y divide-[#1e222d]">
              {searchMatches.map((item) => {
                const isAdded = activeSet.has(item.symbol);
                const isMain = item.symbol === activeSymbol;
                const disabled = isAdded || isMain || atLimit;
                return (
                  <li key={item.symbol}>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onAddOverlay(item.symbol)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                        disabled
                          ? 'cursor-default opacity-60'
                          : 'hover:bg-[#1e222d]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <AssetIcon
                          symbol={item.symbol}
                          assetType={isStockSymbol(item.symbol) ? 'stock' : 'crypto'}
                          size={18}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-white">
                              {formatSymbolDisplay(item.symbol)}
                            </span>
                            <span className="font-mono text-[10px] text-[#787b86]">
                              {item.badge}
                            </span>
                          </div>
                          <div className="truncate text-[10px] text-[#787b86]">
                            {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px]">
                        {isMain ? (
                          <span className="text-[#787b86]">Main</span>
                        ) : isAdded ? (
                          <Check className="h-3.5 w-3.5 text-[#089981]" />
                        ) : (
                          <Plus className="h-3.5 w-3.5 text-[#868993]" />
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : (
          <>
            <div className="px-3 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
              Quick Compare
            </div>
            <ul className="divide-y divide-[#1e222d]">
              {COMPARE_QUICK_PICKS.map((pick) => {
                const isAdded = activeSet.has(pick.symbol);
                const isMain = pick.symbol === activeSymbol;
                const disabled = isAdded || isMain || atLimit;
                return (
                  <li key={pick.symbol}>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onAddOverlay(pick.symbol)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors ${
                        disabled ? 'cursor-default opacity-60' : 'hover:bg-[#1e222d]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <AssetIcon
                          symbol={pick.symbol}
                          assetType={isStockSymbol(pick.symbol) ? 'stock' : 'crypto'}
                          size={18}
                        />
                        <span className="font-mono text-xs font-semibold text-white">
                          {pick.symbol}
                        </span>
                        <span className="truncate text-[11px] text-[#787b86]">{pick.label}</span>
                      </div>
                      <span className="shrink-0">
                        {isMain ? (
                          <span className="font-mono text-[10px] text-[#787b86]">Main</span>
                        ) : isAdded ? (
                          <Check className="h-3.5 w-3.5 text-[#089981]" />
                        ) : (
                          <Plus className="h-3.5 w-3.5 text-[#868993]" />
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {watchlistPicks.length > 0 && (
              <>
                <div className="mt-1 border-t border-[#1e222d] px-3 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                  From Watchlist
                </div>
                <ul className="divide-y divide-[#1e222d]">
                  {watchlistPicks.map((sym) => {
                    const isAdded = activeSet.has(sym);
                    const disabled = isAdded || atLimit;
                    return (
                      <li key={sym}>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onAddOverlay(sym)}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors ${
                            disabled ? 'cursor-default opacity-60' : 'hover:bg-[#1e222d]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <AssetIcon
                              symbol={sym}
                              assetType={isStockSymbol(sym) ? 'stock' : 'crypto'}
                              size={18}
                            />
                            <span className="truncate font-mono text-xs font-semibold text-[#d1d4dc]">
                              {formatSymbolDisplay(sym)}
                            </span>
                          </div>
                          <span className="shrink-0">
                            {isAdded ? (
                              <Check className="h-3.5 w-3.5 text-[#089981]" />
                            ) : (
                              <Plus className="h-3.5 w-3.5 text-[#868993]" />
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
