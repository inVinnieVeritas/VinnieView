import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import type {
  AssetType,
  MarketPair,
  PortfolioHolding,
  PortfolioTransaction,
  PortfolioTransactionType,
  StockSearchResult,
  TickerQuote,
} from '../types/trading';
import {
  formatCurrencyAmount,
  formatPrice,
  formatSymbolDisplay,
  formatVolume,
  getDefaultCurrencyForSymbol,
  inferPricePrecision,
  isDexSymbol,
  isKrakenSymbol,
  isKucoinSymbol,
  isOkxSymbol,
  isStockSymbol,
  shortenAddress,
} from '../utils/market';
import {
  addTransactionToHolding,
  formatQuantity,
  MAX_HOLDING_NOTES_LENGTH,
} from '../utils/portfolio';
import { isDemoMode, searchDemoStocks } from '../utils/demoMode';
import { AssetIcon } from './AssetIcon';

export type PortfolioModalState =
  | { kind: 'none' }
  | { kind: 'addTransaction'; prefillHolding?: PortfolioHolding }
  | { kind: 'editTransaction'; holding: PortfolioHolding; transaction: PortfolioTransaction }
  | { kind: 'editHolding'; holding: PortfolioHolding };

interface PickedAsset {
  symbol: string;
  assetType: AssetType;
  currency: string;
  label: string;
  pairMeta?: MarketPair;
  stockInfo?: StockSearchResult;
}

interface PortfolioTransactionModalProps {
  modal: PortfolioModalState;
  holdings: PortfolioHolding[];
  quotes: Record<string, TickerQuote>;
  pairs: MarketPair[];
  krakenPairs: MarketPair[];
  kucoinPairs: MarketPair[];
  okxPairs: MarketPair[];
  dexPairs: Record<string, MarketPair>;
  onClose: () => void;
  onLogTransaction: (
    params: {
      symbol: string;
      assetType: AssetType;
      currency: string;
      transaction: Omit<PortfolioTransaction, 'id'>;
      holdingId?: string;
    },
    pairMeta?: MarketPair,
    stockInfo?: StockSearchResult
  ) => void;
  onUpdateTransaction: (
    holdingId: string,
    txId: string,
    patch: Omit<PortfolioTransaction, 'id'>
  ) => void;
  onUpdateHolding: (holding: PortfolioHolding) => void;
}

const POPULAR_STOCK_PICKS: StockSearchResult[] = [
  { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'MSFT', name: 'Microsoft Corporation', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'NYSE ARCA', quoteType: 'ETF', assetType: 'stock' },
  {
    symbol: 'IWDA.AS',
    name: 'iShares Core MSCI World UCITS ETF',
    exchange: 'Amsterdam',
    quoteType: 'ETF',
    assetType: 'stock',
  },
];

type AssetPickerTab = 'crypto' | 'kraken' | 'kucoin' | 'okx' | 'dex' | 'stock';

function inferAssetTabForHolding(holding?: PortfolioHolding): AssetPickerTab {
  if (!holding) return 'crypto';
  if (holding.assetType === 'stock' || isStockSymbol(holding.symbol)) return 'stock';
  if (isDexSymbol(holding.symbol)) return 'dex';
  if (isKrakenSymbol(holding.symbol)) return 'kraken';
  if (isKucoinSymbol(holding.symbol)) return 'kucoin';
  if (isOkxSymbol(holding.symbol)) return 'okx';
  return 'crypto';
}

function getModalSessionKey(modal: PortfolioModalState): string | null {
  switch (modal.kind) {
    case 'none':
      return null;
    case 'addTransaction':
      return `addTransaction:${modal.prefillHolding?.id ?? 'new'}`;
    case 'editTransaction':
      return `editTransaction:${modal.holding.id}:${modal.transaction.id}`;
    case 'editHolding':
      return `editHolding:${modal.holding.id}`;
  }
}

function toDateTimeLocalString(tsMs: number): string {
  const date = tsMs > 0 ? new Date(tsMs) : new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function PortfolioTransactionModal({
  modal,
  holdings,
  quotes,
  pairs,
  krakenPairs,
  kucoinPairs,
  okxPairs,
  dexPairs,
  onClose,
  onLogTransaction,
  onUpdateTransaction,
  onUpdateHolding,
}: PortfolioTransactionModalProps) {
  const [assetSearch, setAssetSearch] = useState('');
  const [assetTab, setAssetTab] = useState<AssetPickerTab>('crypto');
  const [pickedAsset, setPickedAsset] = useState<PickedAsset | null>(null);
  const [stockResults, setStockResults] = useState<StockSearchResult[]>([]);
  const [dexResults, setDexResults] = useState<MarketPair[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);

  const [txType, setTxType] = useState<PortfolioTransactionType>('buy');
  const [qtyInput, setQtyInput] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const [feeInput, setFeeInput] = useState('0');
  const [dateInput, setDateInput] = useState(() => toDateTimeLocalString(Date.now()));
  const [currencyInput, setCurrencyInput] = useState('USD');
  const [notesInput, setNotesInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;
  const dexPairsRef = useRef(dexPairs);
  dexPairsRef.current = dexPairs;
  const modalRef = useRef(modal);
  modalRef.current = modal;
  const lastInitializedSessionRef = useRef<string | null>(null);

  const modalSessionKey = getModalSessionKey(modal);

  // Initialize form defaults STRICTLY ONCE when the modal transitions from closed -> open
  // or when the target holding/transaction ID explicitly changes.
  // Never re-run on live quote ticks, dexPairs updates, or background Firestore snapshots.
  useEffect(() => {
    if (!modalSessionKey) {
      lastInitializedSessionRef.current = null;
      return;
    }
    if (lastInitializedSessionRef.current === modalSessionKey) {
      return;
    }
    lastInitializedSessionRef.current = modalSessionKey;

    const currentModal = modalRef.current;
    const latestQuotes = quotesRef.current;
    const latestDexPairs = dexPairsRef.current;
    let focusTimer: number | null = null;

    setFormError(null);
    setAssetSearch('');

    if (currentModal.kind === 'addTransaction') {
      if (currentModal.prefillHolding) {
        const h = currentModal.prefillHolding;
        const live = latestQuotes[h.symbol]?.price;
        setAssetTab(inferAssetTabForHolding(h));
        setPickedAsset({
          symbol: h.symbol,
          assetType: h.assetType,
          currency: h.currency,
          label: formatSymbolDisplay(h.symbol),
          pairMeta: latestDexPairs[h.symbol],
        });
        setTxType('buy');
        setQtyInput('');
        setPriceInput(
          live !== undefined && Number.isFinite(live) ? String(live) : String(h.avgBuyPrice)
        );
        setFeeInput('0');
        setDateInput(toDateTimeLocalString(Date.now()));
        setCurrencyInput(h.currency);
        setNotesInput('');
      } else {
        setAssetTab('crypto');
        setPickedAsset(null);
        setTxType('buy');
        setQtyInput('');
        setPriceInput('');
        setFeeInput('0');
        setDateInput(toDateTimeLocalString(Date.now()));
        setCurrencyInput('USD');
        setNotesInput('');
        if (typeof window !== 'undefined' && window.innerWidth >= 768) {
          focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 40);
        }
      }
    } else if (currentModal.kind === 'editTransaction') {
      const { holding, transaction } = currentModal;
      setAssetTab(inferAssetTabForHolding(holding));
      setPickedAsset({
        symbol: holding.symbol,
        assetType: holding.assetType,
        currency: holding.currency,
        label: formatSymbolDisplay(holding.symbol),
        pairMeta: latestDexPairs[holding.symbol],
      });
      setTxType(transaction.type);
      setQtyInput(String(transaction.quantity));
      setPriceInput(String(transaction.price));
      setFeeInput(String(transaction.fee));
      setDateInput(toDateTimeLocalString(transaction.date > 0 ? transaction.date : Date.now()));
      setCurrencyInput(holding.currency);
      setNotesInput(transaction.notes ?? '');
    } else if (currentModal.kind === 'editHolding') {
      const h = currentModal.holding;
      setAssetTab(inferAssetTabForHolding(h));
      setPickedAsset({
        symbol: h.symbol,
        assetType: h.assetType,
        currency: h.currency,
        label: formatSymbolDisplay(h.symbol),
        pairMeta: latestDexPairs[h.symbol],
      });
      setQtyInput(String(h.quantity));
      setPriceInput(String(h.avgBuyPrice));
      setCurrencyInput(h.currency);
      setNotesInput(h.notes ?? '');
    }

    return () => {
      if (focusTimer !== null) {
        window.clearTimeout(focusTimer);
      }
    };
  }, [modalSessionKey]);

  // Remote search for Stocks/ETFs or DEX when choosing an asset
  useEffect(() => {
    if (modal.kind !== 'addTransaction' || pickedAsset) return;
    const trimmed = assetSearch.trim();
    if (
      assetTab === 'crypto' ||
      assetTab === 'kraken' ||
      assetTab === 'kucoin' ||
      assetTab === 'okx'
    ) {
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

    if (isDemoMode()) {
      if (assetTab === 'stock') {
        setStockResults(searchDemoStocks(trimmed));
      } else {
        setDexResults([]);
      }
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
  }, [modal.kind, pickedAsset, assetSearch, assetTab]);

  const filteredBinancePairs = useMemo(() => {
    if (assetTab !== 'crypto') return [];
    const q = assetSearch.trim().toUpperCase().replace(/[/-]/g, '');
    return pairs.filter((p) => !q || p.symbol.includes(q) || p.base.includes(q)).slice(0, 12);
  }, [pairs, assetSearch, assetTab]);

  const filteredKrakenPairs = useMemo(() => {
    if (assetTab !== 'kraken') return [];
    const q = assetSearch
      .trim()
      .toUpperCase()
      .replace(/^KRAKEN:/, '')
      .replace(/[/-]/g, '');
    return krakenPairs
      .filter((p) => {
        if (!q) return true;
        const compact = `${p.base}${p.quote}`;
        return compact.includes(q) || p.base.includes(q);
      })
      .slice(0, 12);
  }, [krakenPairs, assetSearch, assetTab]);

  const filteredKucoinPairs = useMemo(() => {
    if (assetTab !== 'kucoin') return [];
    const q = assetSearch
      .trim()
      .toUpperCase()
      .replace(/^KUCOIN:/, '')
      .replace(/[/-]/g, '');
    return kucoinPairs
      .filter((p) => {
        if (!q) return true;
        const compact = (p.instId ?? `${p.base}-${p.quote}`).replace('-', '');
        return compact.includes(q) || p.base.includes(q);
      })
      .slice(0, 12);
  }, [kucoinPairs, assetSearch, assetTab]);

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

  const matchedExistingHolding = useMemo(() => {
    if (modal.kind === 'addTransaction' && modal.prefillHolding) return modal.prefillHolding;
    if (modal.kind === 'editTransaction' || modal.kind === 'editHolding') return modal.holding;
    if (!pickedAsset) return undefined;
    return holdings.find((h) => h.symbol === pickedAsset.symbol);
  }, [modal, pickedAsset, holdings]);

  const livePriceForPicked = useMemo(() => {
    if (!pickedAsset) return null;
    const q = quotes[pickedAsset.symbol]?.price ?? pickedAsset.pairMeta?.priceUsd;
    return q !== undefined && Number.isFinite(q) && q > 0 ? q : null;
  }, [pickedAsset, quotes]);

  const tradePreview = useMemo(() => {
    if (modal.kind === 'editHolding') return null;
    const qty = Number(qtyInput);
    const price = Number(priceInput);
    const fee = Number(feeInput || 0);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) return null;
    const safeFee = Number.isFinite(fee) && fee >= 0 ? fee : 0;
    const total = txType === 'buy' ? qty * price + safeFee : Math.max(0, qty * price - safeFee);

    let projectedHolding: PortfolioHolding | null | undefined;
    let estRealizedPnl: number | null = null;
    if (modal.kind === 'addTransaction' && matchedExistingHolding) {
      projectedHolding = addTransactionToHolding(matchedExistingHolding, {
        type: txType,
        quantity: qty,
        price,
        fee: safeFee,
        date: Date.now(),
      });
      if (txType === 'sell') {
        const sellQty = Math.min(matchedExistingHolding.quantity, qty);
        estRealizedPnl = (price - matchedExistingHolding.avgBuyPrice) * sellQty - safeFee;
      }
    }

    return { total, projectedHolding, estRealizedPnl };
  }, [modal, qtyInput, priceInput, feeInput, txType, matchedExistingHolding]);

  if (modal.kind === 'none') return null;

  const handleSelectAsset = (asset: PickedAsset) => {
    setPickedAsset(asset);
    setCurrencyInput(asset.currency);
    setFormError(null);
    const live = quotes[asset.symbol]?.price ?? asset.pairMeta?.priceUsd;
    if (live !== undefined && Number.isFinite(live)) {
      setPriceInput(String(live));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickedAsset) {
      setFormError('Select a crypto pair, DEX pool, or stock/ETF first.');
      return;
    }

    const quantity = Number(qtyInput);
    const price = Number(priceInput);
    const currency = currencyInput.trim().toUpperCase() || 'USD';
    const cleanNotes = notesInput.trim().slice(0, MAX_HOLDING_NOTES_LENGTH);

    if (!Number.isFinite(quantity) || quantity <= 0) {
      setFormError('Enter a valid quantity greater than 0.');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setFormError('Enter a valid price (0 or higher).');
      return;
    }
    if (!/^[A-Z]{3,6}$/.test(currency)) {
      setFormError('Currency must be a 3-letter code such as USD or EUR.');
      return;
    }

    if (modal.kind === 'editHolding') {
      onUpdateHolding({
        ...modal.holding,
        quantity,
        avgBuyPrice: price,
        currency,
        ...(cleanNotes ? { notes: cleanNotes } : { notes: undefined }),
      });
      onClose();
      return;
    }

    const fee = Number(feeInput || 0);
    if (!Number.isFinite(fee) || fee < 0) {
      setFormError('Fee must be 0 or higher.');
      return;
    }

    const parsedDate = Date.parse(dateInput);
    const dateMs = Number.isFinite(parsedDate) && parsedDate > 0 ? Math.trunc(parsedDate) : Date.now();

    if (
      modal.kind === 'addTransaction' &&
      txType === 'sell' &&
      (!matchedExistingHolding || matchedExistingHolding.quantity <= 0)
    ) {
      setFormError('You need an existing position in this asset before recording a Sell.');
      return;
    }

    const txPayload: Omit<PortfolioTransaction, 'id'> = {
      type: txType,
      quantity,
      price,
      fee,
      date: dateMs,
      ...(cleanNotes ? { notes: cleanNotes } : {}),
    };

    if (modal.kind === 'addTransaction') {
      onLogTransaction(
        {
          symbol: pickedAsset.symbol,
          assetType: pickedAsset.assetType,
          currency,
          transaction: txPayload,
          holdingId: modal.prefillHolding?.id ?? matchedExistingHolding?.id,
        },
        pickedAsset.pairMeta,
        pickedAsset.stockInfo
      );
      onClose();
    } else if (modal.kind === 'editTransaction') {
      onUpdateTransaction(modal.holding.id, modal.transaction.id, txPayload);
      onClose();
    }
  };

  const title =
    modal.kind === 'editHolding'
      ? `Edit ${formatSymbolDisplay(modal.holding.symbol)}`
      : modal.kind === 'editTransaction'
        ? `Edit Transaction · ${formatSymbolDisplay(modal.holding.symbol)}`
        : modal.prefillHolding
          ? `Add Transaction · ${formatSymbolDisplay(modal.prefillHolding.symbol)}`
          : 'Add Transaction';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="portfolio-transaction-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-3 pt-10 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-md flex-col overflow-hidden rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2a2e39] px-4 py-3">
          <h2 className="text-sm font-semibold text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 overflow-y-auto p-4">
          {/* Asset selector (when adding a new transaction without a locked holding) */}
          {modal.kind === 'addTransaction' && !modal.prefillHolding && (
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
                  <div className="flex items-center gap-0.5 overflow-x-auto rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5 no-scrollbar">
                    {(
                      [
                        { id: 'crypto', label: 'Binance' },
                        { id: 'kraken', label: 'Kraken' },
                        { id: 'kucoin', label: 'KuCoin' },
                        { id: 'okx', label: 'OKX' },
                        { id: 'dex', label: 'DEX' },
                        { id: 'stock', label: 'Stocks' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setAssetTab(t.id)}
                        className={`flex-1 rounded px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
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
                            : assetTab === 'kraken'
                              ? 'Search Kraken spot pair (XMR, BTC, ETH)...'
                              : assetTab === 'kucoin'
                                ? 'Search KuCoin spot pair (XMR, KCS, BTC)...'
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

                  <div className="max-h-44 divide-y divide-[#1e222d] overflow-y-auto rounded border border-[#2a2e39] bg-[#0b0e11]">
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

                    {assetTab === 'kraken' &&
                      (filteredKrakenPairs.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-[#787b86]">
                          No matching Kraken spot pairs found.
                        </div>
                      ) : (
                        filteredKrakenPairs.map((pair) => {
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
                                <span className="text-[10px] text-[#a78bfa]">Kraken Spot</span>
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

                    {assetTab === 'kucoin' &&
                      (filteredKucoinPairs.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-[#787b86]">
                          No matching KuCoin spot pairs found.
                        </div>
                      ) : (
                        filteredKucoinPairs.map((pair) => {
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
                                <span className="text-[10px] text-[#10b981]">KuCoin Spot</span>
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
                              currency:
                                st.symbol.endsWith('.AS') ||
                                st.symbol.endsWith('.DE') ||
                                st.symbol.endsWith('.PA')
                                  ? 'EUR'
                                  : 'USD',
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
                              <span className="ml-2 text-[11px] text-[#787b86]">{st.name}</span>
                            </div>
                          </div>
                          <span className="shrink-0 text-[10px] text-[#868993]">{st.exchange}</span>
                        </button>
                      ))}

                    {assetTab === 'dex' &&
                      (dexResults.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-[#787b86]">
                          {assetSearch.trim().length < 2
                            ? 'Enter a token ticker or paste a contract address.'
                            : searchingRemote
                              ? 'Searching on-chain pools…'
                              : 'No matching DEX pools found.'}
                        </div>
                      ) : (
                        dexResults.map((pair) => (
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
                            className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-[#1e222d]"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <AssetIcon
                                symbol={pair.symbol}
                                assetType="crypto"
                                logoUrl={pair.logoUrl}
                                size={18}
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-semibold text-white">
                                    {pair.base}/USD
                                  </span>
                                  <span className="text-[10px] text-[#5b8cff]">
                                    {pair.chainLabel}
                                  </span>
                                </div>
                                <div className="truncate font-mono text-[10px] text-[#787b86]">
                                  {shortenAddress(pair.poolAddress ?? '')} · Liq $
                                  {formatVolume(pair.liquidityUsd ?? 0)}
                                </div>
                              </div>
                            </div>
                            {pair.priceUsd !== undefined && (
                              <span className="shrink-0 font-mono text-[11px] text-[#d1d4dc] tabular-nums">
                                ${formatPrice(pair.priceUsd, pair.pricePrecision)}
                              </span>
                            )}
                          </button>
                        ))
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Buy / Sell Segmented Toggle (for Add / Edit Transaction) */}
          {modal.kind !== 'editHolding' && (
            <div className="grid grid-cols-2 gap-1 rounded border border-[#2a2e39] bg-[#0b0e11] p-1">
              <button
                type="button"
                data-testid="tx-type-buy"
                onClick={() => setTxType('buy')}
                className={`rounded py-1.5 text-xs font-semibold transition-colors ${
                  txType === 'buy'
                    ? 'bg-[#089981] text-white'
                    : 'text-[#868993] hover:text-white'
                }`}
              >
                Buy
              </button>
              <button
                type="button"
                data-testid="tx-type-sell"
                onClick={() => setTxType('sell')}
                className={`rounded py-1.5 text-xs font-semibold transition-colors ${
                  txType === 'sell'
                    ? 'bg-[#f23645] text-white'
                    : 'text-[#868993] hover:text-white'
                }`}
              >
                Sell
              </button>
            </div>
          )}

          {/* Quantity & Price inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#d1d4dc]">Quantity</label>
                {modal.kind === 'addTransaction' && txType === 'sell' && matchedExistingHolding && (
                  <span className="font-mono text-[10px] text-[#787b86] tabular-nums">
                    Avail: {formatQuantity(matchedExistingHolding.quantity)}
                  </span>
                )}
              </div>
              <input
                type="number"
                step="any"
                min="0"
                required
                data-testid="tx-quantity-input"
                value={qtyInput}
                onChange={(e) => setQtyInput(e.target.value)}
                placeholder="0.00"
                className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none tabular-nums"
              />
              {modal.kind === 'addTransaction' && txType === 'sell' && matchedExistingHolding && (
                <div className="mt-1 flex items-center gap-1">
                  {[0.25, 0.5, 1].map((frac) => (
                    <button
                      key={frac}
                      type="button"
                      onClick={() =>
                        setQtyInput(
                          String(Number((matchedExistingHolding.quantity * frac).toPrecision(10)))
                        )
                      }
                      className="rounded border border-[#2a2e39] bg-[#0b0e11] px-1.5 py-0.5 font-mono text-[10px] text-[#868993] hover:border-[#3b4150] hover:text-white"
                    >
                      {frac === 1 ? 'Max' : `${frac * 100}%`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#d1d4dc]">
                  {modal.kind === 'editHolding' ? 'Avg Buy Price' : 'Price Per Unit'}
                </label>
                {livePriceForPicked !== null && (
                  <button
                    type="button"
                    onClick={() => setPriceInput(String(livePriceForPicked))}
                    className="text-[10px] text-[#5b8cff] hover:text-white"
                  >
                    Use live
                  </button>
                )}
              </div>
              <input
                type="number"
                step="any"
                min="0"
                required
                data-testid="tx-price-input"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                placeholder="0.00"
                className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none tabular-nums"
              />
            </div>
          </div>

          {/* Fee & Date/Time (for transactions) OR Currency (for new asset / edit holding) */}
          {modal.kind !== 'editHolding' ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#d1d4dc]">
                  Fee ({currencyInput})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  data-testid="tx-fee-input"
                  value={feeInput}
                  onChange={(e) => setFeeInput(e.target.value)}
                  placeholder="0.00"
                  className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#d1d4dc]">Date &amp; Time</label>
                <input
                  type="datetime-local"
                  data-testid="tx-datetime-input"
                  value={dateInput}
                  onChange={(e) => setDateInput(e.target.value)}
                  className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2 py-1.5 font-mono text-[11px] text-white focus:border-[#2962ff] focus:outline-none"
                />
                {modal.kind === 'editTransaction' && modal.transaction.date <= 0 && (
                  <p className="mt-1 text-[10px] text-[#f59e0b]">
                    Legacy / Initial entry — set or backdate the exact fill time.
                  </p>
                )}
              </div>
            </div>
          ) : null}

          {/* Currency & Notes */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#d1d4dc]">Currency</label>
              <input
                type="text"
                maxLength={6}
                disabled={modal.kind === 'editTransaction' || Boolean(modal.kind === 'addTransaction' && matchedExistingHolding)}
                value={currencyInput}
                onChange={(e) => setCurrencyInput(e.target.value.toUpperCase())}
                className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs uppercase text-white focus:border-[#2962ff] focus:outline-none disabled:opacity-60"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-[#d1d4dc]">Notes (optional)</label>
              <input
                type="text"
                maxLength={MAX_HOLDING_NOTES_LENGTH}
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="DCA, Ledger cold wallet, etc."
                className="mt-1 w-full rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
              />
            </div>
          </div>

          {/* Live Calculation Preview */}
          {tradePreview && (
            <div className="space-y-1 rounded border border-[#2a2e39] bg-[#0b0e11] px-3 py-2.5 font-mono text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-[#787b86]">
                  {txType === 'buy' ? 'Total Spent' : 'Net Proceeds'}
                </span>
                <span className="font-semibold text-white">
                  {formatCurrencyAmount(tradePreview.total, currencyInput, 2)}
                </span>
              </div>
              {modal.kind === 'addTransaction' && matchedExistingHolding && (
                <>
                  {tradePreview.projectedHolding ? (
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#787b86]">New Position</span>
                      <span className="text-[#d1d4dc]">
                        {formatQuantity(tradePreview.projectedHolding.quantity)} @{' '}
                        {formatCurrencyAmount(
                          tradePreview.projectedHolding.avgBuyPrice,
                          currencyInput,
                          inferPricePrecision(tradePreview.projectedHolding.avgBuyPrice)
                        )}
                      </span>
                    </div>
                  ) : (
                    <div className="text-[11px] text-[#f59e0b]">
                      This sell closes the entire position (0 remaining).
                    </div>
                  )}
                  {tradePreview.estRealizedPnl !== null && (
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#787b86]">Est. Realized PnL</span>
                      <span
                        className={
                          tradePreview.estRealizedPnl >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                        }
                      >
                        {formatCurrencyAmount(tradePreview.estRealizedPnl, currencyInput, 2, true)}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {formError && (
            <div className="rounded border border-[#f23645]/40 bg-[#f23645]/10 px-3 py-2 text-xs text-[#f23645]">
              {formError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-[#2a2e39] px-3 py-1.5 text-xs font-medium text-[#868993] hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="submit-transaction-btn"
              className={`rounded px-4 py-1.5 text-xs font-semibold text-white transition-colors ${
                modal.kind !== 'editHolding' && txType === 'sell'
                  ? 'bg-[#f23645] hover:bg-[#d92d3b]'
                  : 'bg-[#2962ff] hover:bg-[#1e53e5]'
              }`}
            >
              {modal.kind === 'editHolding'
                ? 'Save Holding'
                : modal.kind === 'editTransaction'
                  ? 'Save Changes'
                  : txType === 'sell'
                    ? 'Record Sell'
                    : 'Add Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
