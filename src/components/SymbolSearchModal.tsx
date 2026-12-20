import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Loader2, Plus, Search, X } from 'lucide-react';
import type { MarketPair, StockSearchResult, TickerQuote } from '../types/trading';
import {
  formatPercent,
  formatPrice,
  formatSymbolDisplay,
  formatVolume,
  getCurrencySymbol,
  isExplicitDexOrAddressQuery,
  isFuturesSymbol,
  mergeStockAndFuturesResults,
  shortenAddress,
} from '../utils/market';
import {
  buildRatioSymbol,
  inferRatioPricePrecision,
  parseRatioSearchExpression,
  parseRatioSymbol,
  POPULAR_RATIO_PRESETS,
} from '../utils/ratio';
import { useQuotesSnapshot } from '../services/quoteStore';
import { isDemoMode, searchDemoStocks } from '../utils/demoMode';
import { AssetIcon } from './AssetIcon';

type SearchTab = 'ALL' | 'BINANCE' | 'KRAKEN' | 'KUCOIN' | 'OKX' | 'DEX' | 'STOCK' | 'RATIO';
type DexNetworkFilter = 'all' | 'eth' | 'base' | 'arbitrum' | 'bsc' | 'solana';

const DEX_MIN_LIQUIDITY_USD = 50_000;

const DEX_NETWORK_OPTIONS: Array<{ id: DexNetworkFilter; label: string }> = [
  { id: 'all', label: 'All Chains' },
  { id: 'eth', label: 'ETH' },
  { id: 'base', label: 'Base' },
  { id: 'arbitrum', label: 'Arbitrum' },
  { id: 'bsc', label: 'BSC' },
  { id: 'solana', label: 'Solana' },
];

const POPULAR_STOCKS: StockSearchResult[] = [
  { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'MSFT', name: 'Microsoft Corporation', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'TSLA', name: 'Tesla, Inc.', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'AMZN', name: 'Amazon.com, Inc.', exchange: 'NASDAQ', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'NYSE ARCA', quoteType: 'ETF', assetType: 'stock' },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust', exchange: 'NASDAQ', quoteType: 'ETF', assetType: 'stock' },
  { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', exchange: 'NYSE ARCA', quoteType: 'ETF', assetType: 'stock' },
  { symbol: 'BRK-B', name: 'Berkshire Hathaway Inc.', exchange: 'NYSE', quoteType: 'EQUITY', assetType: 'stock' },
  { symbol: 'IWDA.AS', name: 'iShares Core MSCI World UCITS ETF', exchange: 'Amsterdam', quoteType: 'ETF', assetType: 'stock' },
  { symbol: 'ES1!', name: 'E-Mini S&P 500 Futures', exchange: 'CME', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'NQ1!', name: 'E-Mini Nasdaq-100 Futures', exchange: 'CME', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'YM1!', name: 'Mini Dow Jones Futures', exchange: 'CBOT', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'RTY1!', name: 'E-Mini Russell 2000 Futures', exchange: 'CME', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'GC1!', name: 'Gold Futures', exchange: 'COMEX', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'SI1!', name: 'Silver Futures', exchange: 'COMEX', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'CL1!', name: 'WTI Crude Oil Futures', exchange: 'NYMEX', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'NG1!', name: 'Natural Gas Futures', exchange: 'NYMEX', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'ZB1!', name: '30-Year U.S. Treasury Bond Futures', exchange: 'CBOT', quoteType: 'FUTURE', assetType: 'stock' },
  { symbol: 'BTC1!', name: 'CME Bitcoin Futures', exchange: 'CME', quoteType: 'FUTURE', assetType: 'stock' },
];

function isContractAddressQuery(q: string): boolean {
  const trimmed = q.trim();
  return /^0x[a-fA-F0-9]{40}$/.test(trimmed) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed);
}

interface SymbolSearchModalProps {
  isOpen: boolean;
  pairs: MarketPair[];
  krakenPairs: MarketPair[];
  kucoinPairs: MarketPair[];
  okxPairs: MarketPair[];
  activeSymbol: string;
  watchlist: string[];
  loadingPairs: boolean;
  onSelectSymbol: (symbol: string, pair?: MarketPair, stockInfo?: StockSearchResult) => void;
  onAddToWatchlist: (symbol: string, pair?: MarketPair, stockInfo?: StockSearchResult) => void;
  onClose: () => void;
}

export function SymbolSearchModal({
  isOpen,
  pairs,
  krakenPairs,
  kucoinPairs,
  okxPairs,
  activeSymbol,
  watchlist,
  loadingPairs,
  onSelectSymbol,
  onAddToWatchlist,
  onClose,
}: SymbolSearchModalProps) {
  const quotes = useQuotesSnapshot();
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchTab>('ALL');
  const [dexNetwork, setDexNetwork] = useState<DexNetworkFilter>('all');
  const [dexResults, setDexResults] = useState<MarketPair[]>([]);
  const [dexLoading, setDexLoading] = useState(false);
  const [dexError, setDexError] = useState<string | null>(null);
  const [stockResults, setStockResults] = useState<StockSearchResult[]>([]);
  const [stockLoading, setStockLoading] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);
  const [ratioLegA, setRatioLegA] = useState('BTCUSDT');
  const [ratioLegB, setRatioLegB] = useState('NVDA');
  const inputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);
  const activeSymbolRef = useRef(activeSymbol);
  activeSymbolRef.current = activeSymbol;

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;

    setQuery('');
    setDexNetwork('all');
    setDexResults([]);
    setDexError(null);
    setStockResults([]);
    setStockError(null);
    const currentActive = activeSymbolRef.current;
    const parsedActive = parseRatioSymbol(currentActive);
    if (parsedActive) {
      setRatioLegA(parsedActive.numerator);
      setRatioLegB(parsedActive.denominator);
    } else {
      setRatioLegA(currentActive || 'BTCUSDT');
      setRatioLegB(currentActive === 'NVDA' ? 'SPY' : 'NVDA');
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const knownBinanceBases = useMemo(() => new Set(pairs.map((p) => p.base)), [pairs]);
  const parsedRatioQuery = useMemo(
    () => parseRatioSearchExpression(query, knownBinanceBases),
    [query, knownBinanceBases]
  );
  const builderRatioSymbol = useMemo(
    () => buildRatioSymbol(ratioLegA, ratioLegB, knownBinanceBases),
    [ratioLegA, ratioLegB, knownBinanceBases]
  );
  const builderParsedRatio = useMemo(
    () => (builderRatioSymbol ? parseRatioSymbol(builderRatioSymbol) : null),
    [builderRatioSymbol]
  );

  const queryIsAddress = useMemo(() => isContractAddressQuery(query), [query]);
  const queryIsExplicitDex = useMemo(() => isExplicitDexOrAddressQuery(query), [query]);
  const queryIsFutures = useMemo(() => isFuturesSymbol(query.trim()), [query]);

  // Debounced live Yahoo Finance Stocks & ETFs search
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (activeTab !== 'ALL' && activeTab !== 'STOCK') {
      setStockResults([]);
      setStockLoading(false);
      setStockError(null);
      return;
    }

    if (trimmed.length < 1) {
      setStockResults(activeTab === 'STOCK' ? POPULAR_STOCKS : []);
      setStockLoading(false);
      setStockError(null);
      return;
    }

    // Skip Yahoo search if the query is a ratio expression or blockchain contract address
    if (
      parsedRatioQuery !== null ||
      queryIsExplicitDex ||
      (trimmed.length > 24 && /^[a-zA-Z0-9]+$/.test(trimmed))
    ) {
      setStockResults([]);
      setStockLoading(false);
      setStockError(null);
      return;
    }

    if (isDemoMode()) {
      setStockResults(searchDemoStocks(trimmed));
      setStockLoading(false);
      setStockError(null);
      return;
    }

    const controller = new AbortController();
    setStockLoading(true);
    setStockError(null);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as { results?: StockSearchResult[]; error?: string };
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setStockResults(Array.isArray(data.results) ? data.results : []);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setStockResults([]);
        setStockError(err instanceof Error ? err.message : 'Unable to search stocks and ETFs.');
      } finally {
        if (!controller.signal.aborted) {
          setStockLoading(false);
        }
      }
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query, activeTab, queryIsExplicitDex, parsedRatioQuery]);

  const watchlistSet = useMemo(() => new Set(watchlist), [watchlist]);

  const filteredBinance = useMemo(() => {
    if (activeTab !== 'ALL' && activeTab !== 'BINANCE') return [];
    if (queryIsExplicitDex || queryIsFutures) return [];
    const q = query.trim().toUpperCase().replace(/[/-]/g, '');
    return pairs
      .filter((p) => {
        if (!q) return true;
        return p.symbol.includes(q) || p.base.includes(q) || p.quote.includes(q);
      })
      .slice(0, activeTab === 'ALL' && q ? 40 : 120);
  }, [pairs, query, activeTab, queryIsExplicitDex, queryIsFutures]);

  const filteredKraken = useMemo(() => {
    if (activeTab !== 'ALL' && activeTab !== 'KRAKEN') return [];
    if (queryIsExplicitDex || queryIsFutures) return [];
    const q = query
      .trim()
      .toUpperCase()
      .replace(/^KRAKEN:/, '')
      .replace(/[/-]/g, '');
    return krakenPairs
      .filter((p) => {
        if (!q) return true;
        const compact = `${p.base}${p.quote}`;
        const pairCompact = (p.instId ?? '').replace(/[/-]/g, '');
        return (
          compact.includes(q) ||
          pairCompact.includes(q) ||
          p.base.includes(q) ||
          p.quote.includes(q)
        );
      })
      .slice(0, activeTab === 'ALL' && q ? 40 : 120);
  }, [krakenPairs, query, activeTab, queryIsExplicitDex, queryIsFutures]);

  const filteredKucoin = useMemo(() => {
    if (activeTab !== 'ALL' && activeTab !== 'KUCOIN') return [];
    if (queryIsExplicitDex || queryIsFutures) return [];
    const q = query
      .trim()
      .toUpperCase()
      .replace(/^KUCOIN:/, '')
      .replace(/[/-]/g, '');
    return kucoinPairs
      .filter((p) => {
        if (!q) return true;
        const compact = (p.instId ?? `${p.base}-${p.quote}`).replace('-', '');
        return compact.includes(q) || p.base.includes(q) || p.quote.includes(q);
      })
      .slice(0, activeTab === 'ALL' && q ? 40 : 120);
  }, [kucoinPairs, query, activeTab, queryIsExplicitDex, queryIsFutures]);

  const filteredOkx = useMemo(() => {
    if (activeTab !== 'ALL' && activeTab !== 'OKX') return [];
    if (queryIsExplicitDex || queryIsFutures) return [];
    const q = query
      .trim()
      .toUpperCase()
      .replace(/^OKX:/, '')
      .replace(/[/-]/g, '');
    return okxPairs
      .filter((p) => {
        if (!q) return true;
        const compact = (p.instId ?? '').replace('-', '');
        return compact.includes(q) || p.base.includes(q) || p.quote.includes(q);
      })
      .slice(0, activeTab === 'ALL' && q ? 40 : 120);
  }, [okxPairs, query, activeTab, queryIsExplicitDex, queryIsFutures]);

  const mergedStockResults = useMemo(() => {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return activeTab === 'STOCK' ? POPULAR_STOCKS : [];
    }
    if (queryIsExplicitDex) return [];
    return mergeStockAndFuturesResults(trimmed, stockResults);
  }, [query, activeTab, queryIsExplicitDex, stockResults]);

  const hasCexOrStockMatch =
    filteredBinance.length > 0 ||
    filteredKraken.length > 0 ||
    filteredKucoin.length > 0 ||
    filteredOkx.length > 0 ||
    mergedStockResults.length > 0;

  // Only query DexScreener if user explicitly chose DEX tab, pasted a contract address / DEX query,
  // or NO major CEX (Binance, Kraken, KuCoin, OKX) and NO Yahoo Finance symbol matched.
  const shouldFetchDex = useMemo(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return false;
    if (parsedRatioQuery !== null) return false;
    if (activeTab === 'DEX') return true;
    if (activeTab !== 'ALL') return false;
    if (queryIsExplicitDex) return true;
    if (queryIsFutures) return false;
    if (loadingPairs || stockLoading) return false;
    return !hasCexOrStockMatch;
  }, [
    query,
    activeTab,
    parsedRatioQuery,
    queryIsExplicitDex,
    queryIsFutures,
    loadingPairs,
    stockLoading,
    hasCexOrStockMatch,
  ]);

  // Debounced live on-chain DEX token / contract-address search (GeckoTerminal + DexScreener)
  useEffect(() => {
    if (!isOpen || !shouldFetchDex || isDemoMode()) {
      setDexResults([]);
      setDexLoading(false);
      setDexError(null);
      return;
    }

    const trimmed = query.trim();
    const controller = new AbortController();
    setDexLoading(true);
    setDexError(null);

    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: trimmed });
        if (dexNetwork !== 'all') {
          params.set('network', dexNetwork);
        }
        const res = await fetch(`/api/dex/search?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as { pairs?: MarketPair[]; error?: string };
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        const rawPairs = Array.isArray(data.pairs) ? data.pairs : [];
        const filtered = queryIsAddress
          ? rawPairs
          : rawPairs.filter((p) => (p.liquidityUsd ?? 0) >= DEX_MIN_LIQUIDITY_USD);
        setDexResults(filtered);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setDexResults([]);
        setDexError(err instanceof Error ? err.message : 'Unable to search on-chain tokens.');
      } finally {
        if (!controller.signal.aborted) {
          setDexLoading(false);
        }
      }
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, shouldFetchDex, query, dexNetwork, queryIsAddress]);

  const showBinanceSection =
    (activeTab === 'BINANCE' || (activeTab === 'ALL' && filteredBinance.length > 0)) &&
    !queryIsExplicitDex &&
    !queryIsFutures;
  const showKrakenSection =
    (activeTab === 'KRAKEN' ||
      (activeTab === 'ALL' && query.trim().length > 0 && filteredKraken.length > 0)) &&
    !queryIsExplicitDex &&
    !queryIsFutures;
  const showKucoinSection =
    (activeTab === 'KUCOIN' ||
      (activeTab === 'ALL' && query.trim().length > 0 && filteredKucoin.length > 0)) &&
    !queryIsExplicitDex &&
    !queryIsFutures;
  const showOkxSection =
    (activeTab === 'OKX' ||
      (activeTab === 'ALL' && query.trim().length > 0 && filteredOkx.length > 0)) &&
    !queryIsExplicitDex &&
    !queryIsFutures;
  const showStockSection =
    activeTab === 'STOCK' ||
    (activeTab === 'ALL' && query.trim().length >= 1 && !queryIsExplicitDex && parsedRatioQuery === null);
  const showDexSection = shouldFetchDex;
  const showChainSelector = activeTab === 'DEX' || queryIsExplicitDex;

  const filteredRatioPresets = useMemo(() => {
    const q = query.trim().toUpperCase().replace(/\s+/g, '');
    if (!q) return POPULAR_RATIO_PRESETS;
    return POPULAR_RATIO_PRESETS.filter(
      (p) =>
        p.label.replace(/\s+/g, '').toUpperCase().includes(q) ||
        p.subtitle.toUpperCase().includes(q) ||
        p.numerator.includes(q) ||
        p.denominator.includes(q)
    );
  }, [query]);

  const totalCount =
    activeTab === 'RATIO'
      ? filteredRatioPresets.length + (parsedRatioQuery ? 1 : 0)
      : (parsedRatioQuery ? 1 : 0) +
        (showBinanceSection ? filteredBinance.length : 0) +
        (showKrakenSection ? filteredKraken.length : 0) +
        (showKucoinSection ? filteredKucoin.length : 0) +
        (showOkxSection ? filteredOkx.length : 0) +
        (showStockSection ? mergedStockResults.length : 0) +
        (showDexSection ? dexResults.length : 0);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Symbol Search"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-12 px-3 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2a2e39] px-4 py-3">
          <h2 className="text-sm font-semibold text-white">Symbol Search</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Symbol Search"
            className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search Input + Source Tabs */}
        <div className="border-b border-[#2a2e39] px-4 py-2.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-[#868993]" />
            <label htmlFor="symbol-search-input" className="sr-only">
              Search crypto pairs, OKX spot, stocks, ETFs, futures (ES1!, NQ1!, GC1!), or paste an EVM/Solana contract address
            </label>
            <input
              id="symbol-search-input"
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && parsedRatioQuery) {
                  e.preventDefault();
                  onSelectSymbol(parsedRatioQuery.canonical);
                  onClose();
                  return;
                }
                if (e.key === 'Enter' && queryIsFutures && mergedStockResults.length > 0) {
                  e.preventDefault();
                  const top = mergedStockResults[0];
                  onSelectSymbol(top.symbol, undefined, top);
                  onClose();
                }
              }}
              placeholder="Search ticker (BTC, NVDA, ES1!), ratio (BTC / NVDA), or paste contract address..."
              className="w-full rounded border border-[#2a2e39] bg-[#0b0e11] py-2 pl-9 pr-3 text-sm text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
            />
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <div
              className="flex items-center gap-1 overflow-x-auto no-scrollbar"
              role="tablist"
              aria-label="Market source filter"
            >
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'BINANCE', label: 'Binance' },
                  { id: 'KRAKEN', label: 'Kraken' },
                  { id: 'KUCOIN', label: 'KuCoin' },
                  { id: 'OKX', label: 'OKX' },
                  { id: 'DEX', label: 'On-Chain DEX' },
                  { id: 'STOCK', label: 'Stocks & Futures' },
                  { id: 'RATIO', label: 'Compare / Ratio' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === tab.id
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <span className="font-mono text-xs text-[#868993] tabular-nums whitespace-nowrap shrink-0">
              {totalCount} {totalCount === 1 ? 'result' : 'results'}
            </span>
          </div>

          {/* Optional Chain Selector for On-Chain DEX / Contract-Address Lookup */}
          {showChainSelector && (
            <div className="mt-2 flex items-center gap-1.5 overflow-x-auto border-t border-[#1e222d] pt-2 no-scrollbar">
              <span className="text-[11px] text-[#787b86] whitespace-nowrap shrink-0">
                Network:
              </span>
              {DEX_NETWORK_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDexNetwork(opt.id)}
                  className={`rounded px-2 py-0.5 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                    dexNetwork === opt.id
                      ? 'bg-[#1e222d] text-white'
                      : 'text-[#787b86] hover:bg-[#1e222d]/60 hover:text-[#d1d4dc]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto">
          {/* Direct Ratio Expression Match (e.g. BTC / NVDA) */}
          {parsedRatioQuery && (
            <div className="border-b border-[#2a2e39] bg-[#161b26]" data-testid="ratio-expression-match">
              <div className="flex items-center justify-between border-b border-[#1e222d] bg-[#0b0e11]/70 px-4 py-1.5 text-[10px] font-semibold tracking-wider text-[#5b8cff] uppercase">
                <span>Ratio Chart Expression</span>
                <span className="font-mono text-[10px] text-[#787b86] normal-case">
                  Press Enter to open
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelectSymbol(parsedRatioQuery.canonical);
                    onClose();
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <AssetIcon symbol={parsedRatioQuery.canonical} size={24} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-white">
                        {parsedRatioQuery.displayLabel}
                      </span>
                      <span className="font-mono text-[10px] font-semibold text-[#5b8cff]">
                        RATIO
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#868993]">
                      {formatSymbolDisplay(parsedRatioQuery.numerator)} divided by{' '}
                      {formatSymbolDisplay(parsedRatioQuery.denominator)}
                    </div>
                  </div>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    title="Invert ratio (B / A)"
                    onClick={() =>
                      setQuery(`${parsedRatioQuery.denominator} / ${parsedRatioQuery.numerator}`)
                    }
                    className="rounded border border-[#2a2e39] px-2 py-1 text-[11px] text-[#868993] hover:bg-[#1e222d] hover:text-white"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSymbol(parsedRatioQuery.canonical);
                      onClose();
                    }}
                    className="rounded bg-[#2962ff] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1e53e5]"
                  >
                    Open Ratio
                  </button>
                  <button
                    type="button"
                    disabled={watchlistSet.has(parsedRatioQuery.canonical)}
                    aria-label={
                      watchlistSet.has(parsedRatioQuery.canonical)
                        ? `${parsedRatioQuery.displayLabel} already in watchlist`
                        : `Add ${parsedRatioQuery.displayLabel} to watchlist`
                    }
                    onClick={() => onAddToWatchlist(parsedRatioQuery.canonical)}
                    className={`flex h-7 w-7 items-center justify-center rounded border border-[#2a2e39] transition-colors ${
                      watchlistSet.has(parsedRatioQuery.canonical)
                        ? 'text-[#089981]'
                        : 'text-[#868993] hover:bg-[#2a2e39] hover:text-white'
                    }`}
                  >
                    {watchlistSet.has(parsedRatioQuery.canonical) ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'RATIO' ? (
            <div data-testid="ratio-builder-tab">
              {/* Interactive Ratio Builder */}
              <div className="border-b border-[#2a2e39] bg-[#0b0e11]/50 p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-[#868993] uppercase">
                    Build Custom Ratio Chart (Asset A / Asset B)
                  </span>
                  <span className="text-[11px] text-[#5d606b]">
                    Crypto, Stocks, ETFs &amp; Futures
                  </span>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    type="text"
                    value={ratioLegA}
                    onChange={(e) => setRatioLegA(e.target.value)}
                    placeholder="Asset A (e.g. BTC, BTCUSDT)"
                    aria-label="Ratio numerator asset"
                    className="flex-1 rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
                  />
                  <button
                    type="button"
                    title="Swap assets"
                    onClick={() => {
                      const prevA = ratioLegA;
                      setRatioLegA(ratioLegB);
                      setRatioLegB(prevA);
                    }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center self-center rounded border border-[#2a2e39] bg-[#131722] text-[#868993] hover:bg-[#1e222d] hover:text-white"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="text"
                    value={ratioLegB}
                    onChange={(e) => setRatioLegB(e.target.value)}
                    placeholder="Asset B (e.g. NVDA, SPY, GC1!)"
                    aria-label="Ratio denominator asset"
                    className="flex-1 rounded border border-[#2a2e39] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
                  />
                </div>

                {builderParsedRatio ? (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-[#2a2e39] bg-[#131722] px-3 py-2">
                    <div className="flex items-center gap-2.5">
                      <AssetIcon symbol={builderParsedRatio.canonical} size={22} />
                      <span className="font-mono text-xs font-semibold text-white">
                        {builderParsedRatio.displayLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSymbol(builderParsedRatio.canonical);
                          onClose();
                        }}
                        className="rounded bg-[#2962ff] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1e53e5]"
                      >
                        Open Ratio Chart
                      </button>
                      <button
                        type="button"
                        disabled={watchlistSet.has(builderParsedRatio.canonical)}
                        onClick={() => onAddToWatchlist(builderParsedRatio.canonical)}
                        className={`rounded border border-[#2a2e39] px-2.5 py-1 text-xs font-medium transition-colors ${
                          watchlistSet.has(builderParsedRatio.canonical)
                            ? 'text-[#089981]'
                            : 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
                        }`}
                      >
                        {watchlistSet.has(builderParsedRatio.canonical)
                          ? 'In Watchlist'
                          : '+ Watchlist'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-[#787b86]">
                    Enter two distinct valid tickers (for example <span className="font-mono text-[#d1d4dc]">BTC</span> and{' '}
                    <span className="font-mono text-[#d1d4dc]">NVDA</span>).
                  </p>
                )}
              </div>

              {/* Popular Ratio Presets */}
              <div className="border-b border-[#1e222d] bg-[#0b0e11]/70 px-4 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                Popular Cross-Asset Ratios
              </div>
              <ul className="divide-y divide-[#1e222d]">
                {filteredRatioPresets.map((preset) => {
                  const quote = quotes[preset.symbol];
                  const inWatchlist = watchlistSet.has(preset.symbol);
                  const isSelected = preset.symbol === activeSymbol;
                  const isUp = (quote?.changePct ?? 0) >= 0;

                  return (
                    <li
                      key={preset.symbol}
                      className={`flex items-center justify-between px-4 py-2 transition-colors ${
                        isSelected ? 'bg-[#2962ff]/12' : 'hover:bg-[#1e222d]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSymbol(preset.symbol);
                          onClose();
                        }}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-3 text-left"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <AssetIcon symbol={preset.symbol} size={22} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-semibold text-white">
                                {preset.label}
                              </span>
                              <span className="font-mono text-[10px] font-semibold text-[#5b8cff]">
                                RATIO
                              </span>
                            </div>
                            <div className="truncate text-[11px] text-[#868993]">
                              {preset.subtitle}
                            </div>
                          </div>
                        </div>
                        {quote && (
                          <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                            <span className="text-[#d1d4dc]">
                              {formatPrice(quote.price, inferRatioPricePrecision(quote.price))}
                            </span>
                            <span className={isUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                              {formatPercent(quote.changePct)}
                            </span>
                          </div>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={inWatchlist}
                        aria-label={
                          inWatchlist
                            ? `${preset.label} already in watchlist`
                            : `Add ${preset.label} to watchlist`
                        }
                        onClick={() => onAddToWatchlist(preset.symbol)}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
                          inWatchlist
                            ? 'text-[#089981]'
                            : 'text-[#868993] hover:bg-[#2a2e39] hover:text-white'
                        }`}
                      >
                        {inWatchlist ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : activeTab === 'DEX' && query.trim().length < 2 ? (
            <div className="p-6 text-center text-xs text-[#868993]">
              Paste an EVM contract address (<span className="font-mono text-[#d1d4dc]">0x...</span>),
              a Solana mint address, or type any token symbol to find verified on-chain DEX pools
              ranked by 24h volume and liquidity.
            </div>
          ) : loadingPairs &&
            pairs.length === 0 &&
            krakenPairs.length === 0 &&
            kucoinPairs.length === 0 &&
            okxPairs.length === 0 &&
            !showStockSection &&
            !showDexSection &&
            !parsedRatioQuery ? (
            <div className="p-6 text-center text-xs text-[#868993]">
              Loading Binance, Kraken, KuCoin &amp; OKX spot pairs...
            </div>
          ) : (
            <>
              {/* Direct Contract-Address DEX Matches surface first when pasting an address */}
              {showDexSection && queryIsAddress && (
                <DexResultsSection
                  dexResults={dexResults}
                  dexLoading={dexLoading}
                  dexError={dexError}
                  quotes={quotes}
                  watchlistSet={watchlistSet}
                  activeSymbol={activeSymbol}
                  hasOtherResults={false}
                  isAddressLookup
                  onSelectSymbol={(sym, pair) => {
                    onSelectSymbol(sym, pair);
                    onClose();
                  }}
                  onAddToWatchlist={onAddToWatchlist}
                />
              )}

              {/* 1. Binance Spot Matches */}
              {showBinanceSection && filteredBinance.length > 0 && (
                <div data-testid="binance-search-results">
                  <div className="flex items-center justify-between border-y border-[#1e222d] bg-[#0b0e11]/70 px-4 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                    <span>Binance Spot</span>
                    <span className="font-mono text-[10px] text-[#5d606b] normal-case">
                      {filteredBinance.length} shown
                    </span>
                  </div>
                  <ul className="divide-y divide-[#1e222d]">
                    {filteredBinance.map((pair) => {
                      const live = quotes[pair.symbol];
                      const price = live?.price ?? pair.priceUsd;
                      const changePct = live?.changePct ?? pair.change24h;
                      const inWatchlist = watchlistSet.has(pair.symbol);
                      const isSelected = pair.symbol === activeSymbol;
                      const isUp = (changePct ?? 0) >= 0;

                      return (
                        <li
                          key={pair.symbol}
                          className={`flex items-center justify-between px-4 py-2 transition-colors ${
                            isSelected ? 'bg-[#2962ff]/12' : 'hover:bg-[#1e222d]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectSymbol(pair.symbol, pair);
                              onClose();
                            }}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-3 text-left"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <AssetIcon symbol={pair.symbol} assetType="crypto" size={20} />
                              <span className="font-mono text-xs font-semibold text-white">
                                {pair.symbol}
                              </span>
                              <span className="text-[11px] font-medium text-[#eab308]">
                                Binance
                              </span>
                              <span className="truncate text-[11px] text-[#787b86]">Spot</span>
                            </div>
                            {price !== undefined && (
                              <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                                <span className="text-[#d1d4dc]">
                                  {pair.quote === 'EUR' ? '€' : '$'}
                                  {formatPrice(price, pair.pricePrecision)}
                                </span>
                                <span className={isUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                                  {formatPercent(changePct)}
                                </span>
                              </div>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={inWatchlist}
                            aria-label={
                              inWatchlist
                                ? `${pair.symbol} already in watchlist`
                                : `Add ${pair.symbol} to watchlist`
                            }
                            onClick={() => onAddToWatchlist(pair.symbol, pair)}
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
                              inWatchlist
                                ? 'text-[#089981]'
                                : 'text-[#868993] hover:bg-[#2a2e39] hover:text-white'
                            }`}
                          >
                            {inWatchlist ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* 2. Kraken Spot Matches */}
              {showKrakenSection && filteredKraken.length > 0 && (
                <div data-testid="kraken-search-results">
                  <div className="flex items-center justify-between border-y border-[#1e222d] bg-[#0b0e11]/70 px-4 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                    <span>Kraken Spot</span>
                    <span className="font-mono text-[10px] text-[#5d606b] normal-case">
                      {filteredKraken.length} shown
                    </span>
                  </div>
                  <ul className="divide-y divide-[#1e222d]">
                    {filteredKraken.map((pair) => {
                      const live = quotes[pair.symbol];
                      const price = live?.price ?? pair.priceUsd;
                      const changePct = live?.changePct ?? pair.change24h;
                      const inWatchlist = watchlistSet.has(pair.symbol);
                      const isSelected = pair.symbol === activeSymbol;
                      const isUp = (changePct ?? 0) >= 0;
                      const displayLabel = formatSymbolDisplay(pair.symbol);

                      return (
                        <li
                          key={pair.symbol}
                          className={`flex items-center justify-between px-4 py-2 transition-colors ${
                            isSelected ? 'bg-[#2962ff]/12' : 'hover:bg-[#1e222d]'
                          }`}
                        >
                          <button
                            type="button"
                            data-testid={`kraken-search-item-${pair.instId ?? pair.symbol}`}
                            onClick={() => {
                              onSelectSymbol(pair.symbol, pair);
                              onClose();
                            }}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-3 text-left"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <AssetIcon symbol={pair.symbol} assetType="crypto" size={20} />
                              <span className="font-mono text-xs font-semibold text-white">
                                {displayLabel}
                              </span>
                              <span className="text-[11px] font-medium text-[#a78bfa]">
                                Kraken Spot
                              </span>
                            </div>
                            {price !== undefined && (
                              <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                                <span className="text-[#d1d4dc]">
                                  {pair.quote === 'EUR' ? '€' : '$'}
                                  {formatPrice(price, pair.pricePrecision)}
                                </span>
                                <span className={isUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                                  {formatPercent(changePct)}
                                </span>
                              </div>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={inWatchlist}
                            aria-label={
                              inWatchlist
                                ? `${displayLabel} already in watchlist`
                                : `Add ${displayLabel} to watchlist`
                            }
                            onClick={() => onAddToWatchlist(pair.symbol, pair)}
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
                              inWatchlist
                                ? 'text-[#089981]'
                                : 'text-[#868993] hover:bg-[#2a2e39] hover:text-white'
                            }`}
                          >
                            {inWatchlist ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* 3. KuCoin Spot Matches */}
              {showKucoinSection && filteredKucoin.length > 0 && (
                <div data-testid="kucoin-search-results">
                  <div className="flex items-center justify-between border-y border-[#1e222d] bg-[#0b0e11]/70 px-4 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                    <span>KuCoin Spot</span>
                    <span className="font-mono text-[10px] text-[#5d606b] normal-case">
                      {filteredKucoin.length} shown
                    </span>
                  </div>
                  <ul className="divide-y divide-[#1e222d]">
                    {filteredKucoin.map((pair) => {
                      const live = quotes[pair.symbol];
                      const price = live?.price ?? pair.priceUsd;
                      const changePct = live?.changePct ?? pair.change24h;
                      const inWatchlist = watchlistSet.has(pair.symbol);
                      const isSelected = pair.symbol === activeSymbol;
                      const isUp = (changePct ?? 0) >= 0;
                      const displayLabel = formatSymbolDisplay(pair.symbol);

                      return (
                        <li
                          key={pair.symbol}
                          className={`flex items-center justify-between px-4 py-2 transition-colors ${
                            isSelected ? 'bg-[#2962ff]/12' : 'hover:bg-[#1e222d]'
                          }`}
                        >
                          <button
                            type="button"
                            data-testid={`kucoin-search-item-${pair.instId ?? pair.symbol}`}
                            onClick={() => {
                              onSelectSymbol(pair.symbol, pair);
                              onClose();
                            }}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-3 text-left"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <AssetIcon symbol={pair.symbol} assetType="crypto" size={20} />
                              <span className="font-mono text-xs font-semibold text-white">
                                {displayLabel}
                              </span>
                              <span className="text-[11px] font-medium text-[#10b981]">
                                KuCoin Spot
                              </span>
                            </div>
                            {price !== undefined && (
                              <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                                <span className="text-[#d1d4dc]">
                                  {pair.quote === 'EUR' ? '€' : '$'}
                                  {formatPrice(price, pair.pricePrecision)}
                                </span>
                                <span className={isUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                                  {formatPercent(changePct)}
                                </span>
                              </div>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={inWatchlist}
                            aria-label={
                              inWatchlist
                                ? `${displayLabel} already in watchlist`
                                : `Add ${displayLabel} to watchlist`
                            }
                            onClick={() => onAddToWatchlist(pair.symbol, pair)}
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
                              inWatchlist
                                ? 'text-[#089981]'
                                : 'text-[#868993] hover:bg-[#2a2e39] hover:text-white'
                            }`}
                          >
                            {inWatchlist ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* 4. OKX Spot Matches */}
              {showOkxSection && filteredOkx.length > 0 && (
                <div data-testid="okx-search-results">
                  <div className="flex items-center justify-between border-y border-[#1e222d] bg-[#0b0e11]/70 px-4 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                    <span>OKX Spot</span>
                    <span className="font-mono text-[10px] text-[#5d606b] normal-case">
                      {filteredOkx.length} shown
                    </span>
                  </div>
                  <ul className="divide-y divide-[#1e222d]">
                    {filteredOkx.map((pair) => {
                      const live = quotes[pair.symbol];
                      const price = live?.price ?? pair.priceUsd;
                      const changePct = live?.changePct ?? pair.change24h;
                      const inWatchlist = watchlistSet.has(pair.symbol);
                      const isSelected = pair.symbol === activeSymbol;
                      const isUp = (changePct ?? 0) >= 0;
                      const displayLabel = formatSymbolDisplay(pair.symbol);

                      return (
                        <li
                          key={pair.symbol}
                          className={`flex items-center justify-between px-4 py-2 transition-colors ${
                            isSelected ? 'bg-[#2962ff]/12' : 'hover:bg-[#1e222d]'
                          }`}
                        >
                          <button
                            type="button"
                            data-testid={`okx-search-item-${pair.instId ?? pair.symbol}`}
                            onClick={() => {
                              onSelectSymbol(pair.symbol, pair);
                              onClose();
                            }}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-3 text-left"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <AssetIcon symbol={pair.symbol} assetType="crypto" size={20} />
                              <span className="font-mono text-xs font-semibold text-white">
                                {displayLabel}
                              </span>
                              <span className="text-[11px] font-medium text-[#f59e0b]">OKX</span>
                              <span className="truncate text-[11px] text-[#787b86]">Spot</span>
                            </div>
                            {price !== undefined && (
                              <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                                <span className="text-[#d1d4dc]">
                                  {pair.quote === 'EUR' ? '€' : '$'}
                                  {formatPrice(price, pair.pricePrecision)}
                                </span>
                                <span className={isUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                                  {formatPercent(changePct)}
                                </span>
                              </div>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={inWatchlist}
                            aria-label={
                              inWatchlist
                                ? `${displayLabel} already in watchlist`
                                : `Add ${displayLabel} to watchlist`
                            }
                            onClick={() => onAddToWatchlist(pair.symbol, pair)}
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
                              inWatchlist
                                ? 'text-[#089981]'
                                : 'text-[#868993] hover:bg-[#2a2e39] hover:text-white'
                            }`}
                          >
                            {inWatchlist ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Stocks, ETFs & Futures Matches (Yahoo Finance) */}
              {showStockSection && (
                <div data-testid="stock-search-results">
                  <div className="flex items-center justify-between border-y border-[#1e222d] bg-[#0b0e11]/70 px-4 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                    <span>
                      {query.trim().length === 0
                        ? 'Popular Stocks, ETFs & Futures'
                        : 'Stocks, ETFs & Futures'}
                    </span>
                    {stockLoading && <Loader2 className="h-3 w-3 animate-spin text-[#5b8cff]" />}
                  </div>

                  {stockError && mergedStockResults.length === 0 ? (
                    <div className="px-4 py-3 text-center text-xs text-[#f23645]">{stockError}</div>
                  ) : stockLoading && mergedStockResults.length === 0 ? (
                    <div className="px-4 py-3 text-center text-xs text-[#868993]">
                      Searching stocks, ETFs &amp; futures...
                    </div>
                  ) : mergedStockResults.length === 0 ? (
                    activeTab === 'STOCK' ? (
                      <div className="p-6 text-center text-xs text-[#868993]">
                        No matching stocks, ETFs, or futures found for &ldquo;{query.trim()}&rdquo;.
                      </div>
                    ) : null
                  ) : (
                    <ul className="divide-y divide-[#1e222d]">
                      {mergedStockResults.map((item) => {
                        const quote = quotes[item.symbol];
                        const inWatchlist = watchlistSet.has(item.symbol);
                        const isSelected = item.symbol === activeSymbol;
                        const isUp = (quote?.changePct ?? 0) >= 0;
                        const isFuture =
                          item.quoteType === 'FUTURE' || isFuturesSymbol(item.symbol);

                        return (
                          <li
                            key={item.symbol}
                            className={`flex items-center justify-between px-4 py-2 transition-colors ${
                              isSelected ? 'bg-[#2962ff]/12' : 'hover:bg-[#1e222d]'
                            }`}
                          >
                            <button
                              type="button"
                              data-testid={`stock-search-item-${item.symbol}`}
                              onClick={() => {
                                onSelectSymbol(item.symbol, undefined, item);
                                onClose();
                              }}
                              className="flex min-w-0 flex-1 items-center justify-between gap-2 pr-3 text-left"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <AssetIcon symbol={item.symbol} assetType="stock" size={22} />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-xs font-semibold text-white">
                                      {item.symbol}
                                    </span>
                                    <span
                                      className={`font-mono text-[10px] font-semibold uppercase ${
                                        isFuture ? 'text-[#f59e0b]' : 'text-[#5b8cff]'
                                      }`}
                                    >
                                      {isFuture
                                        ? 'FUTURES'
                                        : item.quoteType === 'ETF'
                                          ? 'ETF'
                                          : 'Stock'}
                                    </span>
                                    {isFuture && (
                                      <span className="font-mono text-[10px] text-[#787b86]">
                                        · YAHOO
                                      </span>
                                    )}
                                    {item.exchange && (
                                      <span className="truncate text-[11px] text-[#787b86]">
                                        · {item.exchange}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 truncate text-[11px] text-[#868993]">
                                    {item.name}
                                  </div>
                                </div>
                              </div>

                              {quote && (
                                <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                                  <span className="text-[#d1d4dc]">
                                    {getCurrencySymbol(quote.currency)}
                                    {formatPrice(quote.price, 2)}
                                  </span>
                                  <span className={isUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                                    {formatPercent(quote.changePct)}
                                  </span>
                                </div>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={inWatchlist}
                              aria-label={
                                inWatchlist
                                  ? `${item.symbol} already in watchlist`
                                  : `Add ${item.symbol} to watchlist`
                              }
                              onClick={() => onAddToWatchlist(item.symbol, undefined, item)}
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
                                inWatchlist
                                  ? 'text-[#089981]'
                                  : 'text-[#868993] hover:bg-[#2a2e39] hover:text-white'
                              }`}
                            >
                              {inWatchlist ? (
                                <Check className="h-3.5 w-3.5" />
                              ) : (
                                <Plus className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {/* On-Chain DEX Matches (non-CA text query) */}
              {showDexSection && !queryIsAddress && (
                <DexResultsSection
                  dexResults={dexResults}
                  dexLoading={dexLoading}
                  dexError={dexError}
                  quotes={quotes}
                  watchlistSet={watchlistSet}
                  activeSymbol={activeSymbol}
                  hasOtherResults={
                    filteredBinance.length > 0 ||
                    filteredKraken.length > 0 ||
                    filteredKucoin.length > 0 ||
                    filteredOkx.length > 0 ||
                    mergedStockResults.length > 0
                  }
                  isAddressLookup={false}
                  onSelectSymbol={(sym, pair) => {
                    onSelectSymbol(sym, pair);
                    onClose();
                  }}
                  onAddToWatchlist={onAddToWatchlist}
                />
              )}

              {/* Empty state when filtering specific CEX tabs */}
              {activeTab === 'BINANCE' && filteredBinance.length === 0 && (
                <div className="p-6 text-center text-xs text-[#868993]">
                  No matching Binance spot pairs found. Try{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('KRAKEN')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    Kraken
                  </button>
                  ,{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('KUCOIN')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    KuCoin
                  </button>
                  , or{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('DEX')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    On-Chain DEX
                  </button>{' '}
                  for coins not listed on Binance.
                </div>
              )}

              {activeTab === 'KRAKEN' && filteredKraken.length === 0 && (
                <div className="p-6 text-center text-xs text-[#868993]">
                  No matching Kraken spot pairs found. Switch to{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('ALL')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    All
                  </button>{' '}
                  or{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('KUCOIN')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    KuCoin
                  </button>
                  .
                </div>
              )}

              {activeTab === 'KUCOIN' && filteredKucoin.length === 0 && (
                <div className="p-6 text-center text-xs text-[#868993]">
                  No matching KuCoin spot pairs found. Switch to{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('ALL')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    All
                  </button>{' '}
                  or{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('KRAKEN')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    Kraken
                  </button>
                  .
                </div>
              )}

              {activeTab === 'OKX' && filteredOkx.length === 0 && (
                <div className="p-6 text-center text-xs text-[#868993]">
                  No matching OKX spot pairs found. Switch to{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('ALL')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    All
                  </button>{' '}
                  or paste a contract address under{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('DEX')}
                    className="text-[#5b8cff] underline hover:text-white"
                  >
                    On-Chain DEX
                  </button>
                  .
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface DexResultsSectionProps {
  dexResults: MarketPair[];
  dexLoading: boolean;
  dexError: string | null;
  quotes: Record<string, TickerQuote>;
  watchlistSet: Set<string>;
  activeSymbol: string;
  hasOtherResults: boolean;
  isAddressLookup: boolean;
  onSelectSymbol: (symbol: string, pair: MarketPair) => void;
  onAddToWatchlist: (symbol: string, pair: MarketPair) => void;
}

function DexResultsSection({
  dexResults,
  dexLoading,
  dexError,
  quotes,
  watchlistSet,
  activeSymbol,
  hasOtherResults,
  isAddressLookup,
  onSelectSymbol,
  onAddToWatchlist,
}: DexResultsSectionProps) {
  return (
    <div data-testid="dex-search-results">
      <div className="flex items-center justify-between border-y border-[#1e222d] bg-[#0b0e11]/70 px-4 py-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
        <span>
          {isAddressLookup ? 'On-Chain DEX Pools · Contract Lookup' : 'On-Chain DEX Pools'}
        </span>
        {dexLoading && <Loader2 className="h-3 w-3 animate-spin text-[#5b8cff]" />}
      </div>

      {dexError ? (
        <div className="px-4 py-4 text-center text-xs text-[#f23645]">{dexError}</div>
      ) : dexLoading && dexResults.length === 0 ? (
        <div className="px-4 py-4 text-center text-xs text-[#868993]">
          {isAddressLookup
            ? 'Querying GeckoTerminal token pools across chains...'
            : 'Searching on-chain pools...'}
        </div>
      ) : dexResults.length === 0 ? (
        !hasOtherResults ? (
          <div className="p-6 text-center text-xs text-[#868993]">
            No matching pools found for this query or contract address.
          </div>
        ) : (
          <div className="px-4 py-3 text-center text-xs text-[#787b86]">
            No on-chain DEX pools matched.
          </div>
        )
      ) : (
        <ul className="divide-y divide-[#1e222d]">
          {dexResults.map((pair) => {
            const live = quotes[pair.symbol];
            const price = live?.price ?? pair.priceUsd;
            const changePct = live?.changePct ?? pair.change24h;
            const inWatchlist = watchlistSet.has(pair.symbol);
            const isSelected = pair.symbol === activeSymbol;
            const isUp = (changePct ?? 0) >= 0;
            const displayLabel = formatSymbolDisplay(pair.symbol);
            const tokenAddressShort = pair.tokenAddress
              ? shortenAddress(pair.tokenAddress)
              : pair.poolAddress
                ? shortenAddress(pair.poolAddress)
                : null;

            return (
              <li
                key={pair.symbol}
                className={`flex items-center justify-between px-4 py-2 transition-colors ${
                  isSelected ? 'bg-[#2962ff]/12' : 'hover:bg-[#1e222d]'
                }`}
              >
                <button
                  type="button"
                  data-testid="dex-search-item"
                  onClick={() => onSelectSymbol(pair.symbol, pair)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 pr-3 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AssetIcon
                      symbol={pair.symbol}
                      assetType="crypto"
                      logoUrl={pair.logoUrl}
                      size={22}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-xs font-semibold text-white">
                          {displayLabel}
                        </span>
                        {pair.name && pair.name.toUpperCase() !== pair.base && (
                          <span className="truncate text-[11px] text-[#d1d4dc]">{pair.name}</span>
                        )}
                        <span className="font-mono text-[10px] font-semibold text-[#5b8cff]">
                          {pair.chainLabel ? `${pair.chainLabel} · DEX` : 'DEX'}
                        </span>
                        {pair.dexId && (
                          <span className="truncate text-[11px] text-[#787b86]">{pair.dexId}</span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[10px] text-[#787b86] tabular-nums">
                        {tokenAddressShort && <span>{tokenAddressShort}</span>}
                        {pair.liquidityUsd !== undefined && pair.liquidityUsd > 0 && (
                          <span>Liq ${formatVolume(pair.liquidityUsd)}</span>
                        )}
                        {pair.volume24hUsd !== undefined && pair.volume24hUsd > 0 && (
                          <span>24h Vol ${formatVolume(pair.volume24hUsd)}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {price !== undefined && (
                    <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                      <span className="text-[#d1d4dc]">
                        ${formatPrice(price, pair.pricePrecision)}
                      </span>
                      <span className={isUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                        {formatPercent(changePct)}
                      </span>
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  disabled={inWatchlist}
                  aria-label={
                    inWatchlist
                      ? `${displayLabel} already in watchlist`
                      : `Add ${displayLabel} to watchlist`
                  }
                  onClick={() => onAddToWatchlist(pair.symbol, pair)}
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
                    inWatchlist
                      ? 'text-[#089981]'
                      : 'text-[#868993] hover:bg-[#2a2e39] hover:text-white'
                  }`}
                >
                  {inWatchlist ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
