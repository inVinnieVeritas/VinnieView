import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  AssetType,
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
  formatVolume,
  getDefaultCurrencyForSymbol,
  getSymbolChainBadge,
  getSymbolSourceLabel,
  inferPricePrecision,
  shortenAddress,
} from '../utils/market';
import {
  applyBuyTransaction,
  applySellTransaction,
  computeHoldingValuation,
  computePortfolioSummary,
  formatQuantity,
  MAX_HOLDING_NOTES_LENGTH,
} from '../utils/portfolio';
import { AssetIcon } from './AssetIcon';

interface PortfolioViewProps {
  holdings: PortfolioHolding[];
  quotes: Record<string, TickerQuote>;
  pairs: MarketPair[];
  okxPairs: MarketPair[];
  dexPairs?: Record<string, MarketPair>;
  stockMeta: Record<string, StockSearchResult>;
  onAddHolding: (holding: Omit<PortfolioHolding, 'id'>, pairMeta?: MarketPair, stockInfo?: StockSearchResult) => void;
  onUpdateHolding: (holding: PortfolioHolding) => void;
  onBuyHolding: (id: string, buyQty: number, buyPrice: number) => void;
  onSellHolding: (id: string, sellQty: number) => void;
  onDeleteHolding: (id: string) => void;
  onOpenChart: (symbol: string) => void;
  onClose: () => void;
}

type ModalMode =
  | { kind: 'none' }
  | { kind: 'add' }
  | { kind: 'edit'; holding: PortfolioHolding }
  | { kind: 'buy'; holding: PortfolioHolding }
  | { kind: 'sell'; holding: PortfolioHolding };

interface PickedAsset {
  symbol: string;
  assetType: AssetType;
  currency: string;
  label: string;
  pairMeta?: MarketPair;
  stockInfo?: StockSearchResult;
}

const POPULAR_STOCK_PICKS: StockSearchResult[] = [
  { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'MSFT', name: 'Microsoft Corporation', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'NYSE ARCA', quoteType: 'ETF', assetType: 'stock' },
  { symbol: 'IWDA.AS', name: 'iShares Core MSCI World UCITS ETF', exchange: 'Amsterdam', quoteType: 'ETF', assetType: 'stock' },
];

export function PortfolioView({
  holdings,
  quotes,
  pairs,
  okxPairs,
  dexPairs = {},
  stockMeta,
  onAddHolding,
  onUpdateHolding,
  onBuyHolding,
  onSellHolding,
  onDeleteHolding,
  onOpenChart,
  onClose,
}: PortfolioViewProps) {
  const [filterType, setFilterType] = useState<'all' | AssetType>('all');
  const [modal, setModal] = useState<ModalMode>({ kind: 'none' });

  // Add / Edit form state
  const [assetSearch, setAssetSearch] = useState('');
  const [assetTab, setAssetTab] = useState<'crypto' | 'okx' | 'stock' | 'dex'>('crypto');
  const [pickedAsset, setPickedAsset] = useState<PickedAsset | null>(null);
  const [stockResults, setStockResults] = useState<StockSearchResult[]>([]);
  const [dexResults, setDexResults] = useState<MarketPair[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);

  const [qtyInput, setQtyInput] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const [currencyInput, setCurrencyInput] = useState('USD');
  const [notesInput, setNotesInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Quick Buy / Sell state
  const [tradeQtyInput, setTradeQtyInput] = useState('');
  const [tradePriceInput, setTradePriceInput] = useState('');
  const [tradeError, setTradeError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const summary = useMemo(() => computePortfolioSummary(holdings, quotes), [holdings, quotes]);

  const filteredHoldings = useMemo(() => {
    if (filterType === 'all') return holdings;
    return holdings.filter((h) => h.assetType === filterType);
  }, [holdings, filterType]);

  // Escape closes inner modal first, or Portfolio view if no modal open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (modal.kind !== 'none') {
          setModal({ kind: 'none' });
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal.kind, onClose]);

  // Remote search for Stocks/ETFs or DEX when adding a holding
  useEffect(() => {
    if (modal.kind !== 'add') return;
    const trimmed = assetSearch.trim();
    if (assetTab === 'crypto' || assetTab === 'okx') {
      setStockResults([]);
      setDexResults([]);
      setSearchingRemote(false);
      return;
    }

    if (assetTab === 'stock' && trimmed.length < 1) {
      setStockResults(POPULAR_STOCK_PICKS);
      setSearchingRemote(false);
      return;
    }

    if (assetTab === 'dex' && trimmed.length < 2) {
      setDexResults([]);
      setSearchingRemote(false);
      return;
    }

    const controller = new AbortController();
    setSearchingRemote(true);
    const timer = window.setTimeout(async () => {
      try {
        if (assetTab === 'stock') {
          const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(trimmed)}`, {
            signal: controller.signal,
          });
          if (res.ok) {
            const data = (await res.json()) as { results?: StockSearchResult[] };
            setStockResults(Array.isArray(data.results) ? data.results : []);
          }
        } else {
          const res = await fetch(`/api/dex/search?q=${encodeURIComponent(trimmed)}`, {
            signal: controller.signal,
          });
          if (res.ok) {
            const data = (await res.json()) as { pairs?: MarketPair[] };
            setDexResults(Array.isArray(data.pairs) ? data.pairs : []);
          }
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      } finally {
        if (!controller.signal.aborted) setSearchingRemote(false);
      }
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [modal.kind, assetSearch, assetTab]);

  const filteredBinancePairs = useMemo(() => {
    if (assetTab !== 'crypto') return [];
    const q = assetSearch.trim().toUpperCase().replace(/[/-]/g, '');
    return pairs
      .filter((p) => !q || p.symbol.includes(q) || p.base.includes(q))
      .slice(0, 12);
  }, [pairs, assetSearch, assetTab]);

  const filteredOkxPairs = useMemo(() => {
    if (assetTab !== 'okx') return [];
    const q = assetSearch.trim().toUpperCase().replace(/[/-]/g, '');
    return okxPairs
      .filter((p) => {
        if (!q) return true;
        const compact = (p.instId ?? '').replace('-', '');
        return compact.includes(q) || p.base.includes(q);
      })
      .slice(0, 12);
  }, [okxPairs, assetSearch, assetTab]);

  const openAddModal = () => {
    setAssetSearch('');
    setAssetTab('crypto');
    setPickedAsset(null);
    setQtyInput('');
    setPriceInput('');
    setCurrencyInput('USD');
    setNotesInput('');
    setFormError(null);
    setModal({ kind: 'add' });
    window.setTimeout(() => searchInputRef.current?.focus(), 40);
  };

  const openEditModal = (h: PortfolioHolding) => {
    setPickedAsset({
      symbol: h.symbol,
      assetType: h.assetType,
      currency: h.currency,
      label: formatSymbolDisplay(h.symbol),
    });
    setQtyInput(String(h.quantity));
    setPriceInput(String(h.avgBuyPrice));
    setCurrencyInput(h.currency);
    setNotesInput(h.notes ?? '');
    setFormError(null);
    setModal({ kind: 'edit', holding: h });
  };

  const openBuyModal = (h: PortfolioHolding) => {
    const live = quotes[h.symbol]?.price;
    setTradeQtyInput('');
    setTradePriceInput(live !== undefined && Number.isFinite(live) ? String(live) : String(h.avgBuyPrice));
    setTradeError(null);
    setModal({ kind: 'buy', holding: h });
  };

  const openSellModal = (h: PortfolioHolding) => {
    setTradeQtyInput('');
    setTradePriceInput('');
    setTradeError(null);
    setModal({ kind: 'sell', holding: h });
  };

  const handleSelectAsset = (asset: PickedAsset) => {
    setPickedAsset(asset);
    setCurrencyInput(asset.currency);
    setFormError(null);
    const live = quotes[asset.symbol]?.price ?? asset.pairMeta?.priceUsd;
    if (live !== undefined && Number.isFinite(live) && !priceInput) {
      setPriceInput(String(live));
    }
  };

  const handleSaveHolding = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickedAsset) {
      setFormError('Select a crypto pair or stock/ETF symbol first.');
      return;
    }
    const quantity = Number(qtyInput);
    const avgBuyPrice = Number(priceInput);
    const currency = currencyInput.trim().toUpperCase() || 'USD';

    if (!Number.isFinite(quantity) || quantity <= 0) {
      setFormError('Enter a valid quantity greater than 0.');
      return;
    }
    if (!Number.isFinite(avgBuyPrice) || avgBuyPrice < 0) {
      setFormError('Enter a valid average buy price (0 or higher).');
      return;
    }
    if (!/^[A-Z]{3,6}$/.test(currency)) {
      setFormError('Currency must be a 3-letter code like USD or EUR.');
      return;
    }

    const cleanNotes = notesInput.trim().slice(0, MAX_HOLDING_NOTES_LENGTH);

    if (modal.kind === 'add') {
      onAddHolding(
        {
          symbol: pickedAsset.symbol,
          assetType: pickedAsset.assetType,
          quantity,
          avgBuyPrice,
          currency,
          ...(cleanNotes ? { notes: cleanNotes } : {}),
        },
        pickedAsset.pairMeta,
        pickedAsset.stockInfo
      );
      setModal({ kind: 'none' });
    } else if (modal.kind === 'edit') {
      onUpdateHolding({
        ...modal.holding,
        quantity,
        avgBuyPrice,
        currency,
        ...(cleanNotes ? { notes: cleanNotes } : { notes: undefined }),
      });
      setModal({ kind: 'none' });
    }
  };

  const handleConfirmBuy = (e: React.FormEvent) => {
    e.preventDefault();
    if (modal.kind !== 'buy') return;
    const buyQty = Number(tradeQtyInput);
    const buyPrice = Number(tradePriceInput);
    if (!Number.isFinite(buyQty) || buyQty <= 0) {
      setTradeError('Enter a buy quantity greater than 0.');
      return;
    }
    if (!Number.isFinite(buyPrice) || buyPrice < 0) {
      setTradeError('Enter a valid buy price.');
      return;
    }
    onBuyHolding(modal.holding.id, buyQty, buyPrice);
    setModal({ kind: 'none' });
  };

  const handleConfirmSell = (e: React.FormEvent) => {
    e.preventDefault();
    if (modal.kind !== 'sell') return;
    const sellQty = Number(tradeQtyInput);
    if (!Number.isFinite(sellQty) || sellQty <= 0) {
      setTradeError('Enter a sell quantity greater than 0.');
      return;
    }
    onSellHolding(modal.holding.id, sellQty);
    setModal({ kind: 'none' });
  };

  const buyPreview = useMemo(() => {
    if (modal.kind !== 'buy') return null;
    const q = Number(tradeQtyInput);
    const p = Number(tradePriceInput);
    if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p < 0) return null;
    return applyBuyTransaction(modal.holding, q, p);
  }, [modal, tradeQtyInput, tradePriceInput]);

  const sellPreview = useMemo(() => {
    if (modal.kind !== 'sell') return null;
    const q = Number(tradeQtyInput);
    if (!Number.isFinite(q) || q <= 0) return null;
    return {
      result: applySellTransaction(modal.holding, q),
    };
  }, [modal, tradeQtyInput]);

  const pnlPositive = summary.totalPnl >= 0;

  return (
    <section
      aria-label="Portfolio and Holdings Tracker"
      data-testid="portfolio-view"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#131722] text-[#d1d4dc]"
    >
      {/* Top Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2a2e39] px-4 py-3 md:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 items-center gap-1.5 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 text-xs font-medium text-[#d1d4dc] hover:border-[#3b4150] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Chart</span>
          </button>
          <div className="flex items-baseline gap-2">
            <h1 className="text-base font-semibold tracking-tight text-white">Portfolio</h1>
            <span className="font-mono text-xs text-[#787b86] tabular-nums">
              {holdings.length} {holdings.length === 1 ? 'position' : 'positions'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Asset Type Filter */}
          <div
            className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
            role="tablist"
            aria-label="Filter holdings by asset class"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'crypto', label: 'Crypto' },
                { id: 'stock', label: 'Stocks & ETFs' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filterType === tab.id}
                onClick={() => setFilterType(tab.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  filterType === tab.id
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="add-holding-btn"
            onClick={openAddModal}
            className="flex h-8 items-center gap-1.5 rounded bg-[#2962ff] px-3 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Holding</span>
          </button>
        </div>
      </div>

      {/* Summary Bar */}
      <div className="grid grid-cols-1 divide-y divide-[#2a2e39] border-b border-[#2a2e39] bg-[#0b0e11]/70 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3.5 md:px-6">
          <div className="text-xs text-[#787b86]">
            Total Value
            {summary.hasMixedCurrencies && (
              <span className="ml-1.5 text-[11px] text-[#5d606b]">(nominal)</span>
            )}
          </div>
          <div
            data-testid="portfolio-total-value"
            className="mt-1 font-mono text-xl font-semibold text-white tabular-nums"
          >
            {formatCurrencyAmount(summary.totalValue, summary.primaryCurrency)}
          </div>
        </div>

        <div className="px-4 py-3.5 md:px-6">
          <div className="text-xs text-[#787b86]">Total Cost Basis</div>
          <div
            data-testid="portfolio-cost-basis"
            className="mt-1 font-mono text-xl font-semibold text-[#d1d4dc] tabular-nums"
          >
            {formatCurrencyAmount(summary.totalCostBasis, summary.primaryCurrency)}
          </div>
        </div>

        <div className="px-4 py-3.5 md:px-6">
          <div className="text-xs text-[#787b86]">Total Unrealized PnL</div>
          <div
            data-testid="portfolio-total-pnl"
            className={`mt-1 flex items-baseline gap-2 font-mono text-xl font-semibold tabular-nums ${
              holdings.length === 0
                ? 'text-[#787b86]'
                : pnlPositive
                  ? 'text-[#089981]'
                  : 'text-[#f23645]'
            }`}
          >
            <span>
              {formatCurrencyAmount(summary.totalPnl, summary.primaryCurrency, 2, true)}
            </span>
            <span className="text-sm font-medium">
              ({formatPercent(summary.totalPnlPct)})
            </span>
          </div>
        </div>
      </div>

      {/* Holdings Table / Mobile List */}
      <div className="flex-1 overflow-y-auto px-4 py-4 md:px-6">
        {filteredHoldings.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md rounded border border-[#2a2e39] bg-[#0b0e11]/60 p-6 text-center">
            <h2 className="text-sm font-semibold text-white">
              {holdings.length === 0 ? 'No holdings tracked yet' : 'No positions match this filter'}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#868993]">
              {holdings.length === 0
                ? 'Add your crypto pairs, on-chain tokens, or stocks and ETFs to track live market value and unrealized PnL across all your devices.'
                : 'Switch back to All positions or add a new holding in this category.'}
            </p>
            <button
              type="button"
              onClick={openAddModal}
              className="mt-4 inline-flex items-center gap-1.5 rounded bg-[#2962ff] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add First Holding</span>
            </button>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto rounded border border-[#2a2e39] md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#2a2e39] bg-[#0b0e11] text-[11px] font-medium text-[#787b86]">
                    <th className="px-4 py-2.5">Asset</th>
                    <th className="px-3 py-2.5 text-right">Quantity</th>
                    <th className="px-3 py-2.5 text-right">Avg Entry</th>
                    <th className="px-3 py-2.5 text-right">Live Price</th>
                    <th className="px-3 py-2.5 text-right">Market Value</th>
                    <th className="px-3 py-2.5 text-right">Unrealized PnL</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e222d] text-xs">
                  {filteredHoldings.map((h) => {
                    const quote = quotes[h.symbol];
                    const val = computeHoldingValuation(h, quote);
                    const displayLabel = formatSymbolDisplay(h.symbol);
                    const chainBadge = getSymbolChainBadge(h.symbol);
                    const stockInfo = stockMeta[h.symbol];
                    const pricePrec = inferPricePrecision(val.livePrice ?? h.avgBuyPrice);
                    const pnlUp = (val.unrealizedPnl ?? 0) >= 0;
                    const dayUp = (quote?.changePct ?? 0) >= 0;

                    return (
                      <tr
                        key={h.id}
                        data-testid={`holding-row-${h.symbol}`}
                        onClick={() => onOpenChart(h.symbol)}
                        className="cursor-pointer transition-colors hover:bg-[#1e222d]"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <AssetIcon
                              symbol={h.symbol}
                              assetType={h.assetType}
                              logoUrl={dexPairs[h.symbol]?.logoUrl}
                              size={24}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-white">
                                  {displayLabel}
                                </span>
                                <span className="text-[11px] text-[#787b86]">
                                  {h.assetType === 'stock'
                                    ? stockInfo?.quoteType === 'ETF'
                                      ? 'ETF'
                                      : 'Stock'
                                    : chainBadge
                                      ? `${chainBadge} DEX`
                                      : getSymbolSourceLabel(h.symbol)}
                                </span>
                              </div>
                              {(stockInfo?.name || quote?.name || h.notes) && (
                                <div className="mt-0.5 max-w-[260px] truncate text-[11px] text-[#787b86]">
                                  {h.notes || stockInfo?.name || quote?.name}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right font-mono text-[#d1d4dc] tabular-nums">
                          {formatQuantity(h.quantity)}
                        </td>

                        <td className="px-3 py-3 text-right font-mono text-[#d1d4dc] tabular-nums">
                          {formatCurrencyAmount(h.avgBuyPrice, h.currency, pricePrec)}
                        </td>

                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          {val.livePrice !== null ? (
                            <div>
                              <div className="text-white">
                                {formatCurrencyAmount(val.livePrice, h.currency, pricePrec)}
                              </div>
                              {quote && Number.isFinite(quote.changePct) && (
                                <div
                                  className={`text-[11px] ${
                                    dayUp ? 'text-[#089981]' : 'text-[#f23645]'
                                  }`}
                                >
                                  {formatPercent(quote.changePct)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#5d606b]">Loading…</span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-right font-mono font-medium text-white tabular-nums">
                          {val.marketValue !== null
                            ? formatCurrencyAmount(val.marketValue, h.currency, 2)
                            : formatCurrencyAmount(val.costBasis, h.currency, 2)}
                        </td>

                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          {val.unrealizedPnl !== null ? (
                            <div className={pnlUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                              <div className="font-medium">
                                {formatCurrencyAmount(val.unrealizedPnl, h.currency, 2, true)}
                              </div>
                              {val.unrealizedPnlPct !== null && (
                                <div className="text-[11px]">
                                  {formatPercent(val.unrealizedPnlPct)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#5d606b]">—</span>
                          )}
                        </td>

                        <td
                          className="px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openBuyModal(h)}
                              className="rounded border border-[#089981]/40 bg-[#089981]/10 px-2 py-1 text-[11px] font-medium text-[#089981] hover:bg-[#089981]/20 transition-colors"
                            >
                              Buy
                            </button>
                            <button
                              type="button"
                              onClick={() => openSellModal(h)}
                              className="rounded border border-[#f23645]/40 bg-[#f23645]/10 px-2 py-1 text-[11px] font-medium text-[#f23645] hover:bg-[#f23645]/20 transition-colors"
                            >
                              Sell
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(h)}
                              aria-label={`Edit ${displayLabel}`}
                              title="Edit holding"
                              className="rounded p-1.5 text-[#868993] hover:bg-[#2a2e39] hover:text-white transition-colors"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteHolding(h.id)}
                              aria-label={`Delete ${displayLabel}`}
                              title="Delete holding"
                              className="rounded p-1.5 text-[#868993] hover:bg-[#f23645]/15 hover:text-[#f23645] transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="space-y-2.5 md:hidden">
              {filteredHoldings.map((h) => {
                const quote = quotes[h.symbol];
                const val = computeHoldingValuation(h, quote);
                const displayLabel = formatSymbolDisplay(h.symbol);
                const chainBadge = getSymbolChainBadge(h.symbol);
                const pricePrec = inferPricePrecision(val.livePrice ?? h.avgBuyPrice);
                const pnlUp = (val.unrealizedPnl ?? 0) >= 0;

                return (
                  <div
                    key={h.id}
                    onClick={() => onOpenChart(h.symbol)}
                    className="rounded border border-[#2a2e39] bg-[#0b0e11]/70 p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <AssetIcon
                          symbol={h.symbol}
                          assetType={h.assetType}
                          logoUrl={dexPairs[h.symbol]?.logoUrl}
                          size={24}
                        />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-semibold text-white">
                              {displayLabel}
                            </span>
                            <span className="text-[11px] text-[#787b86]">
                              {h.assetType === 'stock'
                                ? 'Stock'
                                : chainBadge
                                  ? `${chainBadge} DEX`
                                  : getSymbolSourceLabel(h.symbol)}
                            </span>
                          </div>
                          {h.notes && (
                            <div className="mt-0.5 text-[11px] text-[#787b86]">{h.notes}</div>
                          )}
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums">
                        <div className="text-sm font-semibold text-white">
                          {val.marketValue !== null
                            ? formatCurrencyAmount(val.marketValue, h.currency, 2)
                            : formatCurrencyAmount(val.costBasis, h.currency, 2)}
                        </div>
                        {val.unrealizedPnl !== null && (
                          <div
                            className={`text-xs ${pnlUp ? 'text-[#089981]' : 'text-[#f23645]'}`}
                          >
                            {formatCurrencyAmount(val.unrealizedPnl, h.currency, 2, true)}
                            {val.unrealizedPnlPct !== null &&
                              ` (${formatPercent(val.unrealizedPnlPct)})`}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-[#1e222d] pt-2.5 font-mono text-[11px] tabular-nums">
                      <div>
                        <div className="text-[#787b86]">Qty</div>
                        <div className="text-[#d1d4dc]">{formatQuantity(h.quantity)}</div>
                      </div>
                      <div>
                        <div className="text-[#787b86]">Avg Entry</div>
                        <div className="text-[#d1d4dc]">
                          {formatCurrencyAmount(h.avgBuyPrice, h.currency, pricePrec)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[#787b86]">Live</div>
                        <div className="text-white">
                          {val.livePrice !== null
                            ? formatCurrencyAmount(val.livePrice, h.currency, pricePrec)
                            : '…'}
                        </div>
                      </div>
                    </div>

                    <div
                      className="mt-3 flex items-center justify-end gap-1.5 border-t border-[#1e222d] pt-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openBuyModal(h)}
                        className="rounded border border-[#089981]/40 bg-[#089981]/10 px-2.5 py-1 text-xs font-medium text-[#089981]"
                      >
                        Buy
                      </button>
                      <button
                        type="button"
                        onClick={() => openSellModal(h)}
                        className="rounded border border-[#f23645]/40 bg-[#f23645]/10 px-2.5 py-1 text-xs font-medium text-[#f23645]"
                      >
                        Sell
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(h)}
                        aria-label={`Edit ${displayLabel}`}
                        className="rounded border border-[#2a2e39] px-2 py-1 text-xs text-[#d1d4dc]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteHolding(h.id)}
                        aria-label={`Delete ${displayLabel}`}
                        className="rounded border border-[#2a2e39] p-1 text-[#868993] hover:text-[#f23645]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Add / Edit Holding Modal */}
      {(modal.kind === 'add' || modal.kind === 'edit') && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={modal.kind === 'add' ? 'Add Holding' : 'Edit Holding'}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-12 px-3 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal({ kind: 'none' });
          }}
        >
          <div className="flex max-h-[84vh] w-full max-w-md flex-col overflow-hidden rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#2a2e39] px-4 py-3">
              <h2 className="text-sm font-semibold text-white">
                {modal.kind === 'add' ? 'Add Holding' : `Edit ${formatSymbolDisplay(modal.holding.symbol)}`}
              </h2>
              <button
                type="button"
                onClick={() => setModal({ kind: 'none' })}
                aria-label="Close modal"
                className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveHolding} className="overflow-y-auto p-4 space-y-3.5">
              {modal.kind === 'add' && (
                <div>
                  <label className="block text-xs font-medium text-[#d1d4dc]">Asset</label>
                  {pickedAsset ? (
                    <div className="mt-1.5 flex items-center justify-between rounded border border-[#2962ff]/50 bg-[#2962ff]/10 px-3 py-2">
                      <div className="flex items-center gap-2">
                        <AssetIcon
                          symbol={pickedAsset.symbol}
                          assetType={pickedAsset.assetType}
                          logoUrl={pickedAsset.pairMeta?.logoUrl}
                          size={20}
                        />
                        <div>
                          <span className="font-mono text-xs font-semibold text-white">
                            {pickedAsset.label}
                          </span>
                          <span className="ml-2 text-[11px] text-[#868993]">
                            {pickedAsset.assetType === 'stock' ? 'Stock / ETF' : 'Crypto'} ·{' '}
                            {pickedAsset.currency}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPickedAsset(null)}
                        className="text-xs text-[#5b8cff] hover:text-white"
                      >
                        Change
                      </button>
                    </div>
                  ) : (
                    <div className="mt-1.5 space-y-2">
                      <div className="flex items-center gap-1 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5">
                        {(
                          [
                            { id: 'crypto', label: 'Binance' },
                            { id: 'okx', label: 'OKX' },
                            { id: 'dex', label: 'DEX' },
                            { id: 'stock', label: 'Stocks' },
                          ] as const
                        ).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setAssetTab(t.id)}
                            className={`flex-1 rounded py-1 text-[11px] font-medium transition-colors ${
                              assetTab === t.id
                                ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                                : 'text-[#868993] hover:text-white'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>

                      <div className="relative flex items-center">
                        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#787b86]" />
                        <input
                          ref={searchInputRef}
                          type="text"
                          value={assetSearch}
                          onChange={(e) => setAssetSearch(e.target.value)}
                          placeholder={
                            assetTab === 'stock'
                              ? 'Search stock or ETF (AAPL, NVDA, IWDA.AS)...'
                              : assetTab === 'dex'
                                ? 'Paste EVM (0x...) / Solana CA or search DEX token...'
                                : assetTab === 'okx'
                                  ? 'Search OKX spot pair (LIT, HYPE, BTC)...'
                                  : 'Search Binance pair (BTC, ETH, SOL)...'
                          }
                          className="w-full rounded border border-[#2a2e39] bg-[#0b0e11] py-1.5 pl-8 pr-3 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
                        />
                        {searchingRemote && (
                          <Loader2 className="absolute right-2.5 h-3.5 w-3.5 animate-spin text-[#5b8cff]" />
                        )}
                      </div>

                      <div className="max-h-44 overflow-y-auto rounded border border-[#2a2e39] bg-[#0b0e11] divide-y divide-[#1e222d]">
                        {assetTab === 'crypto' &&
                          filteredBinancePairs.map((pair) => {
                            const price = quotes[pair.symbol]?.price ?? pair.priceUsd;
                            return (
                              <button
                                key={pair.symbol}
                                type="button"
                                onClick={() =>
                                  handleSelectAsset({
                                    symbol: pair.symbol,
                                    assetType: 'crypto',
                                    currency: getDefaultCurrencyForSymbol(pair.symbol),
                                    label: pair.symbol,
                                    pairMeta: pair,
                                  })
                                }
                                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[#1e222d]"
                              >
                                <div className="flex items-center gap-2">
                                  <AssetIcon symbol={pair.symbol} assetType="crypto" size={18} />
                                  <span className="font-mono font-semibold text-white">
                                    {pair.symbol}
                                  </span>
                                  <span className="text-[10px] text-[#eab308]">Binance</span>
                                </div>
                                {price !== undefined && (
                                  <span className="font-mono text-[11px] text-[#d1d4dc] tabular-nums">
                                    {pair.quote === 'EUR' ? '€' : '$'}
                                    {formatPrice(price, pair.pricePrecision)}
                                  </span>
                                )}
                              </button>
                            );
                          })}

                        {assetTab === 'okx' &&
                          (filteredOkxPairs.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-[#787b86]">
                              No matching OKX spot pairs found.
                            </div>
                          ) : (
                            filteredOkxPairs.map((pair) => {
                              const price = quotes[pair.symbol]?.price ?? pair.priceUsd;
                              return (
                                <button
                                  key={pair.symbol}
                                  type="button"
                                  onClick={() =>
                                    handleSelectAsset({
                                      symbol: pair.symbol,
                                      assetType: 'crypto',
                                      currency: getDefaultCurrencyForSymbol(pair.symbol),
                                      label: formatSymbolDisplay(pair.symbol),
                                      pairMeta: pair,
                                    })
                                  }
                                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[#1e222d]"
                                >
                                  <div className="flex items-center gap-2">
                                    <AssetIcon symbol={pair.symbol} assetType="crypto" size={18} />
                                    <span className="font-mono font-semibold text-white">
                                      {formatSymbolDisplay(pair.symbol)}
                                    </span>
                                    <span className="text-[10px] text-[#f59e0b]">OKX</span>
                                  </div>
                                  {price !== undefined && (
                                    <span className="font-mono text-[11px] text-[#d1d4dc] tabular-nums">
                                      {pair.quote === 'EUR' ? '€' : '$'}
                                      {formatPrice(price, pair.pricePrecision)}
                                    </span>
                                  )}
                                </button>
                              );
                            })
                          ))}

                        {assetTab === 'stock' &&
                          stockResults.map((st) => (
                            <button
                              key={st.symbol}
                              type="button"
                              onClick={() =>
                                handleSelectAsset({
                                  symbol: st.symbol,
                                  assetType: 'stock',
                                  currency: st.symbol.endsWith('.AS') || st.symbol.endsWith('.DE') || st.symbol.endsWith('.PA') ? 'EUR' : 'USD',
                                  label: st.symbol,
                                  stockInfo: st,
                                })
                              }
                              className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-[#1e222d]"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <AssetIcon symbol={st.symbol} assetType="stock" size={18} />
                                <div className="min-w-0 truncate">
                                  <span className="font-mono font-semibold text-white">
                                    {st.symbol}
                                  </span>
                                  <span className="ml-2 text-[11px] text-[#787b86]">
                                    {st.name}
                                  </span>
                                </div>
                              </div>
                              <span className="shrink-0 text-[10px] text-[#787b86]">
                                {st.exchange || st.quoteType}
                              </span>
                            </button>
                          ))}

                        {assetTab === 'dex' &&
                          (dexResults.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-[#787b86]">
                              {assetSearch.trim().length < 2
                                ? 'Paste a contract address (0x... or Solana mint) or type a token symbol.'
                                : searchingRemote
                                  ? 'Searching on-chain pools...'
                                  : 'No matching DEX pools found.'}
                            </div>
                          ) : (
                            dexResults.map((pair) => {
                              const addrShort = pair.tokenAddress
                                ? shortenAddress(pair.tokenAddress)
                                : pair.poolAddress
                                  ? shortenAddress(pair.poolAddress)
                                  : null;
                              return (
                                <button
                                  key={pair.symbol}
                                  type="button"
                                  onClick={() =>
                                    handleSelectAsset({
                                      symbol: pair.symbol,
                                      assetType: 'crypto',
                                      currency: 'USD',
                                      label: formatSymbolDisplay(pair.symbol),
                                      pairMeta: pair,
                                    })
                                  }
                                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[#1e222d]"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <AssetIcon
                                      symbol={pair.symbol}
                                      assetType="crypto"
                                      logoUrl={pair.logoUrl}
                                      size={20}
                                    />
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <span className="font-mono font-semibold text-white">
                                          {formatSymbolDisplay(pair.symbol)}
                                        </span>
                                        {pair.name && pair.name.toUpperCase() !== pair.base && (
                                          <span className="truncate text-[10px] text-[#d1d4dc]">
                                            {pair.name}
                                          </span>
                                        )}
                                        {pair.chainLabel && (
                                          <span className="shrink-0 font-mono text-[10px] text-[#5b8cff]">
                                            {pair.chainLabel}
                                          </span>
                                        )}
                                        {pair.dexId && (
                                          <span className="truncate text-[10px] text-[#787b86]">
                                            {pair.dexId}
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-[#787b86] tabular-nums">
                                        {addrShort && <span>{addrShort}</span>}
                                        {pair.liquidityUsd !== undefined && pair.liquidityUsd > 0 && (
                                          <span>Liq ${formatVolume(pair.liquidityUsd)}</span>
                                        )}
                                        {pair.volume24hUsd !== undefined && pair.volume24hUsd > 0 && (
                                          <span>Vol ${formatVolume(pair.volume24hUsd)}</span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  {pair.priceUsd !== undefined && (
                                    <span className="shrink-0 font-mono text-[11px] text-[#d1d4dc] tabular-nums">
                                      ${formatPrice(pair.priceUsd, pair.pricePrecision)}
                                    </span>
                                  )}
                                </button>
                              );
                            })
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="holding-qty" className="block text-xs font-medium text-[#d1d4dc]">
                    Quantity
                  </label>
                  <input
                    id="holding-qty"
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={qtyInput}
                    onChange={(e) => setQtyInput(e.target.value)}
                    placeholder="e.g. 10"
                    className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="holding-price" className="block text-xs font-medium text-[#d1d4dc]">
                    Avg Buy Price
                  </label>
                  <input
                    id="holding-price"
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    placeholder="e.g. 185.50"
                    className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="holding-currency" className="block text-xs font-medium text-[#d1d4dc]">
                    Currency
                  </label>
                  <select
                    id="holding-currency"
                    value={currencyInput}
                    onChange={(e) => setCurrencyInput(e.target.value)}
                    className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="CHF">CHF</option>
                    <option value="CAD">CAD</option>
                    <option value="AUD">AUD</option>
                  </select>
                </div>

                <div>
                  <div className="text-xs font-medium text-[#787b86]">Est. Cost Basis</div>
                  <div className="mt-1 flex h-[30px] items-center rounded border border-[#1e222d] bg-[#0b0e11]/50 px-2.5 font-mono text-xs text-[#d1d4dc] tabular-nums">
                    {Number(qtyInput) > 0 && Number(priceInput) >= 0
                      ? formatCurrencyAmount(Number(qtyInput) * Number(priceInput), currencyInput)
                      : '—'}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="holding-notes" className="block text-xs font-medium text-[#d1d4dc]">
                  Notes <span className="text-[#787b86]">(optional)</span>
                </label>
                <input
                  id="holding-notes"
                  type="text"
                  maxLength={MAX_HOLDING_NOTES_LENGTH}
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="e.g. Long-term core position"
                  className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
                />
              </div>

              {formError && (
                <p role="alert" className="text-xs text-[#f23645]">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModal({ kind: 'none' })}
                  className="rounded border border-[#2a2e39] px-3 py-1.5 text-xs text-[#868993] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="save-holding-btn"
                  className="rounded bg-[#2962ff] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1e53e5]"
                >
                  {modal.kind === 'add' ? 'Add Position' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Buy Modal */}
      {modal.kind === 'buy' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Log Buy for ${formatSymbolDisplay(modal.holding.symbol)}`}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-16 px-3 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal({ kind: 'none' });
          }}
        >
          <div className="w-full max-w-sm rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#2a2e39] px-4 py-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-[#089981]" />
                <h2 className="text-sm font-semibold text-white">
                  Log Buy · {formatSymbolDisplay(modal.holding.symbol)}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModal({ kind: 'none' })}
                aria-label="Close"
                className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmBuy} className="p-4 space-y-3">
              <div className="flex items-center justify-between rounded border border-[#1e222d] bg-[#0b0e11] px-3 py-2 font-mono text-xs tabular-nums">
                <span className="text-[#787b86]">Current</span>
                <span className="text-[#d1d4dc]">
                  {formatQuantity(modal.holding.quantity)} @{' '}
                  {formatCurrencyAmount(
                    modal.holding.avgBuyPrice,
                    modal.holding.currency,
                    inferPricePrecision(modal.holding.avgBuyPrice)
                  )}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="buy-qty" className="block text-xs font-medium text-[#d1d4dc]">
                    Buy Quantity
                  </label>
                  <input
                    id="buy-qty"
                    type="number"
                    step="any"
                    min="0"
                    required
                    autoFocus
                    value={tradeQtyInput}
                    onChange={(e) => setTradeQtyInput(e.target.value)}
                    placeholder="e.g. 5"
                    className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#089981] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="buy-price" className="block text-xs font-medium text-[#d1d4dc]">
                    Buy Price ({modal.holding.currency})
                  </label>
                  <input
                    id="buy-price"
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={tradePriceInput}
                    onChange={(e) => setTradePriceInput(e.target.value)}
                    className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#089981] focus:outline-none"
                  />
                </div>
              </div>

              {buyPreview && (
                <div className="rounded border border-[#089981]/30 bg-[#089981]/10 px-3 py-2 font-mono text-xs tabular-nums">
                  <div className="flex justify-between text-[#d1d4dc]">
                    <span className="text-[#868993]">New Quantity</span>
                    <span className="font-semibold text-white">
                      {formatQuantity(buyPreview.quantity)}
                    </span>
                  </div>
                  <div className="mt-1 flex justify-between text-[#d1d4dc]">
                    <span className="text-[#868993]">New Avg Entry</span>
                    <span className="font-semibold text-[#089981]">
                      {formatCurrencyAmount(
                        buyPreview.avgBuyPrice,
                        modal.holding.currency,
                        inferPricePrecision(buyPreview.avgBuyPrice)
                      )}
                    </span>
                  </div>
                </div>
              )}

              {tradeError && (
                <p role="alert" className="text-xs text-[#f23645]">
                  {tradeError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModal({ kind: 'none' })}
                  className="rounded border border-[#2a2e39] px-3 py-1.5 text-xs text-[#868993] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="confirm-buy-btn"
                  className="rounded bg-[#089981] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#07846f]"
                >
                  Confirm Buy
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Sell Modal */}
      {modal.kind === 'sell' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Log Sell for ${formatSymbolDisplay(modal.holding.symbol)}`}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-16 px-3 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal({ kind: 'none' });
          }}
        >
          <div className="w-full max-w-sm rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#2a2e39] px-4 py-3">
              <div className="flex items-center gap-2">
                <TrendingDown className="h-4 w-4 text-[#f23645]" />
                <h2 className="text-sm font-semibold text-white">
                  Log Sell · {formatSymbolDisplay(modal.holding.symbol)}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModal({ kind: 'none' })}
                aria-label="Close"
                className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSell} className="p-4 space-y-3">
              <div className="flex items-center justify-between rounded border border-[#1e222d] bg-[#0b0e11] px-3 py-2 font-mono text-xs tabular-nums">
                <span className="text-[#787b86]">Available</span>
                <span className="text-white">{formatQuantity(modal.holding.quantity)}</span>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="sell-qty" className="text-xs font-medium text-[#d1d4dc]">
                    Sell Quantity
                  </label>
                  <button
                    type="button"
                    onClick={() => setTradeQtyInput(String(modal.holding.quantity))}
                    className="font-mono text-[11px] text-[#5b8cff] hover:text-white"
                  >
                    Max ({formatQuantity(modal.holding.quantity)})
                  </button>
                </div>
                <input
                  id="sell-qty"
                  type="number"
                  step="any"
                  min="0"
                  required
                  autoFocus
                  value={tradeQtyInput}
                  onChange={(e) => setTradeQtyInput(e.target.value)}
                  placeholder="e.g. 2"
                  className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#f23645] focus:outline-none"
                />
              </div>

              {sellPreview && (
                <div className="rounded border border-[#f23645]/30 bg-[#f23645]/10 px-3 py-2 font-mono text-xs tabular-nums">
                  {sellPreview.result === null ? (
                    <span className="text-[#fca5a5]">
                      Position will be sold to 0 and removed from Portfolio.
                    </span>
                  ) : (
                    <div className="flex justify-between text-[#d1d4dc]">
                      <span className="text-[#868993]">Remaining Quantity</span>
                      <span className="font-semibold text-white">
                        {formatQuantity(sellPreview.result.quantity)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {tradeError && (
                <p role="alert" className="text-xs text-[#f23645]">
                  {tradeError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModal({ kind: 'none' })}
                  className="rounded border border-[#2a2e39] px-3 py-1.5 text-xs text-[#868993] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="confirm-sell-btn"
                  className="rounded bg-[#f23645] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#dc2636]"
                >
                  Confirm Sell
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
