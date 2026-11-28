import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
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
} from '../types/trading';
import {
  formatCurrencyAmount,
  formatPercent,
  formatPrice,
  formatSymbolDisplay,
  getCurrencySymbol,
  getSymbolChainBadge,
  getSymbolSourceLabel,
  isOkxSymbol,
  isStockSymbol,
} from '../utils/market';
import {
  computeHoldingValuation,
  computePortfolioSummary,
  formatQuantity,
} from '../utils/portfolio';

import { AssetIcon } from './AssetIcon';
import { SymbolDetailsCard, type ActiveBarsSummary } from './SymbolDetailsCard';

interface WatchlistSidebarProps {
  isOpen: boolean;
  watchlist: string[];
  holdings: PortfolioHolding[];
  activeSymbol: string;
  activePricePrecision: number;
  activeBarsSummary?: ActiveBarsSummary | null;
  pairs: MarketPair[];
  okxPairs: MarketPair[];
  dexPairs: Record<string, MarketPair>;
  stockMeta: Record<string, StockSearchResult>;
  quotes: Record<string, TickerQuote>;
  drawingsCountBySymbol: Record<string, number>;
  onSelectSymbol: (symbol: string) => void;
  onAddSymbol: (symbol: string, pair?: MarketPair, stockInfo?: StockSearchResult) => void;
  onRemoveSymbol: (symbol: string) => void;
  onReorderSymbols: (fromIndex: number, toIndex: number) => void;
  onOpenFullPortfolio: () => void;
  onClose: () => void;
}

export function WatchlistSidebar({
  isOpen,
  watchlist,
  holdings,
  activeSymbol,
  activePricePrecision,
  activeBarsSummary,
  pairs,
  okxPairs,
  dexPairs,
  stockMeta,
  quotes,
  drawingsCountBySymbol,
  onSelectSymbol,
  onAddSymbol,
  onRemoveSymbol,
  onReorderSymbols,
  onOpenFullPortfolio,
  onClose,
}: WatchlistSidebarProps) {
  const [sidebarTab, setSidebarTab] = useState<'watchlist' | 'portfolio'>('watchlist');
  const [searchQuery, setSearchQuery] = useState('');
  const [dexSearchResults, setDexSearchResults] = useState<MarketPair[]>([]);
  const [stockSearchResults, setStockSearchResults] = useState<StockSearchResult[]>([]);
  const [remoteSearching, setRemoteSearching] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const pairMap = useMemo(() => {
    const map = new Map<string, MarketPair>();
    for (const p of pairs) map.set(p.symbol, p);
    for (const p of okxPairs) map.set(p.symbol, p);
    for (const [sym, p] of Object.entries(dexPairs)) map.set(sym, p);
    return map;
  }, [pairs, okxPairs, dexPairs]);

  const watchlistSet = useMemo(() => new Set(watchlist), [watchlist]);

  const binanceSearchResults = useMemo(() => {
    const q = searchQuery.trim().toUpperCase().replace(/[/-]/g, '');
    if (!q) return [];
    return pairs
      .filter(
        (p) =>
          !watchlistSet.has(p.symbol) &&
          (p.symbol.includes(q) || p.base.includes(q) || p.quote.includes(q))
      )
      .slice(0, 5);
  }, [pairs, searchQuery, watchlistSet]);

  const okxSearchResults = useMemo(() => {
    const q = searchQuery.trim().toUpperCase().replace(/[/-]/g, '');
    if (!q) return [];
    return okxPairs
      .filter((p) => {
        if (watchlistSet.has(p.symbol)) return false;
        const compact = (p.instId ?? '').replace('-', '');
        return compact.includes(q) || p.base.includes(q) || p.quote.includes(q);
      })
      .slice(0, 5);
  }, [okxPairs, searchQuery, watchlistSet]);

  // Debounced Yahoo Stocks/ETFs + On-Chain DEX lookup right from Watchlist search input
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!isOpen || sidebarTab !== 'watchlist' || trimmed.length < 1) {
      setStockSearchResults([]);
      setDexSearchResults([]);
      setRemoteSearching(false);
      return;
    }

    const controller = new AbortController();
    setRemoteSearching(true);
    const looksLikeAddress = trimmed.length > 24 && /^[a-zA-Z0-9]+$/.test(trimmed);

    const timer = window.setTimeout(async () => {
      try {
        const tasks: Promise<void>[] = [];

        if (!looksLikeAddress) {
          tasks.push(
            fetch(`/api/stocks/search?q=${encodeURIComponent(trimmed)}`, {
              signal: controller.signal,
            })
              .then((res) => (res.ok ? res.json() : { results: [] }))
              .then((data: { results?: StockSearchResult[] }) => {
                const items = Array.isArray(data.results)
                  ? data.results.filter((s) => !watchlistSet.has(s.symbol)).slice(0, 5)
                  : [];
                setStockSearchResults(items);
              })
              .catch((err) => {
                if ((err as Error)?.name !== 'AbortError') setStockSearchResults([]);
              })
          );
        } else {
          setStockSearchResults([]);
        }

        if (trimmed.length >= 2) {
          tasks.push(
            fetch(`/api/dex/search?q=${encodeURIComponent(trimmed)}`, {
              signal: controller.signal,
            })
              .then((res) => (res.ok ? res.json() : { pairs: [] }))
              .then((data: { pairs?: MarketPair[] }) => {
                const items = Array.isArray(data.pairs)
                  ? data.pairs.filter((p) => !watchlistSet.has(p.symbol)).slice(0, 5)
                  : [];
                setDexSearchResults(items);
              })
              .catch((err) => {
                if ((err as Error)?.name !== 'AbortError') setDexSearchResults([]);
              })
          );
        } else {
          setDexSearchResults([]);
        }

        await Promise.all(tasks);
      } finally {
        if (!controller.signal.aborted) setRemoteSearching(false);
      }
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, sidebarTab, searchQuery, watchlistSet]);

  const portfolioSummary = useMemo(
    () => computePortfolioSummary(holdings, quotes),
    [holdings, quotes]
  );

  if (!isOpen) return null;

  return (
    <>
      {/* Mobile Backdrop */}
      <div
        className="fixed inset-x-0 top-10 bottom-0 z-30 bg-black/50 lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        aria-label="Watchlist and Portfolio Sidebar"
        className="fixed top-10 right-0 bottom-0 z-40 flex w-64 flex-col border-l border-[#2a2e39] bg-[#131722] lg:static lg:z-10 lg:w-56 shrink-0 select-none"
      >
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
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Sidebar"
            className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {sidebarTab === 'watchlist' ? (
          <>
            {/* Add Pair / Stock / CA Search */}
            <div className="relative border-b border-[#2a2e39] p-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#787b86]" />
                <label htmlFor="watchlist-add-input" className="sr-only">
                  Add crypto pair, stock ticker, or contract address to watchlist
                </label>
                <input
                  id="watchlist-add-input"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Add crypto, stock (AAPL), or CA"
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
                  {binanceSearchResults.length === 0 &&
                  okxSearchResults.length === 0 &&
                  stockSearchResults.length === 0 &&
                  dexSearchResults.length === 0 &&
                  !remoteSearching ? (
                    <div className="px-3 py-2 text-xs text-[#787b86]">No new symbols match</div>
                  ) : (
                    <ul className="divide-y divide-[#1e222d]">
                      {stockSearchResults.map((st) => (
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
                                  <span className="text-[9px] text-[#5b8cff]">
                                    {st.quoteType === 'ETF' ? 'ETF' : 'Stock'}
                                  </span>
                                </div>
                                <div className="truncate text-[10px] text-[#787b86]">{st.name}</div>
                              </div>
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                          </button>
                        </li>
                      ))}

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
                                  <span className="text-[9px] text-[#787b86]">Binance</span>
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

                      {remoteSearching &&
                        stockSearchResults.length === 0 &&
                        dexSearchResults.length === 0 && (
                          <li className="flex items-center gap-1.5 px-2.5 py-2 text-[11px] text-[#787b86]">
                            <Loader2 className="h-3 w-3 animate-spin text-[#5b8cff]" />
                            <span>Searching stocks &amp; DEX...</span>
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

            {/* Column Headers */}
            <div className="grid grid-cols-[1fr_auto] border-b border-[#2a2e39] px-3 py-1.5 text-[11px] font-medium text-[#787b86]">
              <span>Symbol</span>
              <span className="text-right">Last / Chg%</span>
            </div>

            {/* Watchlist Items */}
            <div className="flex-1 overflow-y-auto">
              {watchlist.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#787b86]">
                  Your watchlist is empty. Search above to add crypto pairs, stocks, ETFs, or DEX
                  tokens.
                </div>
              ) : (
                <ul className="divide-y divide-[#1e222d]">
                  {watchlist.map((symbol, index) => {
                    const quote = quotes[symbol];
                    const pair = pairMap.get(symbol);
                    const stockInfo = stockMeta[symbol];
                    const isSelected = symbol === activeSymbol;
                    const price = quote?.price ?? pair?.priceUsd;
                    const changePct = quote?.changePct ?? pair?.change24h;
                    const isUp = (changePct ?? 0) >= 0;
                    const drawCount = drawingsCountBySymbol[symbol] ?? 0;
                    const displayLabel = formatSymbolDisplay(symbol);
                    const chainBadge = getSymbolChainBadge(symbol);
                    const isOkx = isOkxSymbol(symbol);
                    const isStock = isStockSymbol(symbol);
                    const prefix = isStock && quote ? getCurrencySymbol(quote.currency) : '';

                    return (
                      <li
                        key={symbol}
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
                        className={`group relative flex items-center justify-between px-3 py-2 transition-colors ${
                          isSelected ? 'bg-[#2962ff]/15' : 'hover:bg-[#1e222d]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSymbol(symbol);
                            if (window.innerWidth < 1024) onClose();
                          }}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                        >
                          <div className="flex min-w-0 items-center gap-2 pr-1">
                            <AssetIcon
                              symbol={symbol}
                              assetType={isStock ? 'stock' : 'crypto'}
                              logoUrl={pair?.logoUrl}
                              size={20}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <span
                                  className={`truncate font-mono text-xs font-semibold ${
                                    isSelected ? 'text-white' : 'text-[#d1d4dc]'
                                  }`}
                                >
                                  {displayLabel}
                                </span>
                                {drawCount > 0 && (
                                  <span
                                    title={`${drawCount} saved drawings`}
                                    className="shrink-0 font-mono text-[10px] text-[#5b8cff] tabular-nums"
                                  >
                                    · {drawCount}
                                  </span>
                                )}
                              </div>
                              {chainBadge && (
                                <div className="font-mono text-[9px] text-[#787b86]">
                                  {chainBadge} DEX
                                </div>
                              )}
                              {isOkx && (
                                <div className="font-mono text-[9px] text-[#f59e0b]">
                                  OKX Spot
                                </div>
                              )}
                              {isStock && (
                                <div className="truncate font-mono text-[9px] text-[#787b86]">
                                  {stockInfo?.quoteType === 'ETF' ? 'ETF' : 'Stock'}
                                  {quote?.currency ? ` · ${quote.currency}` : ''}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="text-right font-mono tabular-nums">
                            <div className="text-xs font-medium text-white">
                              {price !== undefined
                                ? `${prefix}${formatPrice(price, isStock ? 2 : pair?.pricePrecision)}`
                                : '—'}
                            </div>
                            <div
                              className={`text-[11px] ${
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

                        {/* Hover / Focus Reorder + Remove Controls */}
                        <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded border border-[#2a2e39] bg-[#131722]/95 px-1 py-0.5 opacity-0 shadow-md transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            disabled={index === 0}
                            aria-label={`Move ${displayLabel} up`}
                            title="Move up"
                            onClick={() => onReorderSymbols(index, index - 1)}
                            className="rounded p-0.5 text-[#787b86] hover:bg-[#2a2e39] hover:text-white disabled:opacity-30"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={index === watchlist.length - 1}
                            aria-label={`Move ${displayLabel} down`}
                            title="Move down"
                            onClick={() => onReorderSymbols(index, index + 1)}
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
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        ) : (
          /* Compact Portfolio Tab inside Right Sidebar */
          <div className="flex min-h-0 flex-1 flex-col">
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
                          className={`flex w-full items-center justify-between px-3 py-2 text-left transition-colors ${
                            isSelected ? 'bg-[#2962ff]/15' : 'hover:bg-[#1e222d]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2 pr-1.5">
                            <AssetIcon
                              symbol={h.symbol}
                              assetType={h.assetType}
                              logoUrl={pairMap.get(h.symbol)?.logoUrl}
                              size={20}
                            />
                            <div className="min-w-0">
                              <div className="truncate font-mono text-xs font-semibold text-white">
                                {displayLabel}
                              </div>
                              <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                {formatQuantity(h.quantity)} · {getSymbolSourceLabel(h.symbol)}
                              </div>
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <div className="text-xs font-medium text-white">
                              {formatCurrencyAmount(
                                val.marketValue ?? val.costBasis,
                                h.currency,
                                2
                              )}
                            </div>
                            <div
                              className={`text-[11px] ${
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

        {/* Collapsible Bottom-Right Symbol Details Card */}
        <SymbolDetailsCard
          symbol={activeSymbol}
          pair={pairMap.get(activeSymbol)}
          stockInfo={stockMeta[activeSymbol]}
          quote={quotes[activeSymbol]}
          fallbackRange={activeBarsSummary}
          pricePrecision={activePricePrecision}
        />
      </aside>
    </>
  );
}
