import type {
  AssetType,
  MarketPair,
  PortfolioAssetMetrics,
  PortfolioHolding,
  PortfolioTransaction,
  PortfolioTransactionType,
  StockSearchResult,
  TickerQuote,
  WatchlistSectionKey,
} from '../types/trading';
import {
  extractBaseTicker,
  formatCurrencyAmount,
  formatSymbolDisplay,
  getAssetType,
  getCurrencySymbol,
  getDefaultCurrencyForSymbol,
  getSymbolSourceLabel,
  isFuturesSymbol,
} from './market';
import {
  appendWatchlistSymbol,
  getWatchlistSectionKey,
  migrateLegacySymbol,
} from './storage';

export const LOCAL_PORTFOLIO_KEY = 'vinnieview_portfolio_v1';
export const MAX_PORTFOLIO_HOLDINGS = 200;
export const MAX_TRANSACTIONS_PER_HOLDING = 100;
export const MAX_HOLDING_NOTES_LENGTH = 200;
export const MAX_HOLDING_VALUE = 1_000_000_000_000;
const ZERO_QTY_EPSILON = 1e-9;

export const FALLBACK_FX_RATES_TO_USD: Record<string, number> = {
  USD: 1,
  USDT: 1,
  USDC: 1,
  EUR: 1.08,
  GBP: 1.27,
  CHF: 1.13,
  CAD: 0.72,
  AUD: 0.65,
  JPY: 0.0065,
};

export const ALLOCATION_COLORS = [
  '#2962ff',
  '#089981',
  '#f59e0b',
  '#a855f7',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#38bdf8',
  '#ef4444',
];

export function generateHoldingId(): string {
  return `hld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function generateTransactionId(): string {
  return `tx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function sanitizeTransaction(raw: unknown): PortfolioTransaction | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
  const id =
    rawId.length >= 1 && rawId.length <= 80 && /^[a-zA-Z0-9_\-]+$/.test(rawId)
      ? rawId
      : generateTransactionId();

  const type: PortfolioTransactionType = obj.type === 'sell' ? 'sell' : 'buy';

  const quantity = Number(obj.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_HOLDING_VALUE) {
    return null;
  }

  const price = Number(obj.price);
  if (!Number.isFinite(price) || price < 0 || price > MAX_HOLDING_VALUE) {
    return null;
  }

  const rawFee = obj.fee !== undefined ? Number(obj.fee) : 0;
  const fee =
    Number.isFinite(rawFee) && rawFee >= 0 && rawFee <= MAX_HOLDING_VALUE ? rawFee : 0;

  let date = 0;
  if (typeof obj.date === 'number' && Number.isFinite(obj.date) && obj.date >= 0) {
    date = Math.min(9_999_999_999_999, Math.trunc(obj.date));
  } else if (typeof obj.date === 'string' && obj.date.trim()) {
    const parsed = Date.parse(obj.date);
    if (Number.isFinite(parsed) && parsed >= 0) {
      date = Math.min(9_999_999_999_999, Math.trunc(parsed));
    }
  }

  const notes =
    typeof obj.notes === 'string'
      ? obj.notes.trim().slice(0, MAX_HOLDING_NOTES_LENGTH)
      : '';

  const result: PortfolioTransaction = {
    id,
    type,
    quantity: Number(quantity.toPrecision(12)),
    price: Number(price.toPrecision(12)),
    fee: Number(fee.toPrecision(12)),
    date,
  };

  if (notes.length > 0) {
    result.notes = notes;
  }

  return result;
}

export function sanitizeTransactionsList(raw: unknown): PortfolioTransaction[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const cleaned: PortfolioTransaction[] = [];
  for (const item of raw) {
    const clean = sanitizeTransaction(item);
    if (!clean) continue;
    let uniqueId = clean.id;
    while (seenIds.has(uniqueId)) {
      uniqueId = generateTransactionId();
    }
    seenIds.add(uniqueId);
    cleaned.push(uniqueId === clean.id ? clean : { ...clean, id: uniqueId });
    if (cleaned.length >= MAX_TRANSACTIONS_PER_HOLDING) break;
  }
  return cleaned.sort((a, b) => a.date - b.date);
}

export function sanitizeHolding(raw: unknown): PortfolioHolding | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const symbol = migrateLegacySymbol(obj.symbol);
  if (!symbol) return null;

  const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
  const id =
    rawId.length >= 1 && rawId.length <= 80 && /^[a-zA-Z0-9_\-]+$/.test(rawId)
      ? rawId
      : generateHoldingId();

  const rawAssetType = obj.assetType;
  const assetType: AssetType =
    rawAssetType === 'crypto' || rawAssetType === 'stock'
      ? rawAssetType
      : getAssetType(symbol);

  const quantity = Number(obj.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_HOLDING_VALUE) {
    return null;
  }

  const avgBuyPrice = Number(obj.avgBuyPrice);
  if (!Number.isFinite(avgBuyPrice) || avgBuyPrice < 0 || avgBuyPrice > MAX_HOLDING_VALUE) {
    return null;
  }

  const rawCurrency =
    typeof obj.currency === 'string' ? obj.currency.trim().toUpperCase() : '';
  const currency = /^[A-Z]{3,6}$/.test(rawCurrency)
    ? rawCurrency
    : getDefaultCurrencyForSymbol(symbol);

  const notes =
    typeof obj.notes === 'string'
      ? obj.notes.trim().slice(0, MAX_HOLDING_NOTES_LENGTH)
      : '';

  const rawRealizedPnl =
    obj.realizedPnl !== undefined && obj.realizedPnl !== null ? Number(obj.realizedPnl) : undefined;
  const realizedPnl =
    rawRealizedPnl !== undefined &&
    Number.isFinite(rawRealizedPnl) &&
    Math.abs(rawRealizedPnl) <= MAX_HOLDING_VALUE
      ? Number(rawRealizedPnl.toPrecision(12))
      : undefined;

  const transactions =
    Array.isArray(obj.transactions) ? sanitizeTransactionsList(obj.transactions) : undefined;

  const result: PortfolioHolding = {
    id,
    symbol,
    assetType,
    quantity,
    avgBuyPrice,
    currency,
  };

  if (notes.length > 0) {
    result.notes = notes;
  }
  if (realizedPnl !== undefined && realizedPnl !== 0) {
    result.realizedPnl = realizedPnl;
  }
  if (transactions && transactions.length > 0) {
    result.transactions = transactions;
  }

  return result;
}

export function sanitizeHoldingsList(raw: unknown): PortfolioHolding[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const cleaned: PortfolioHolding[] = [];
  for (const item of raw) {
    const clean = sanitizeHolding(item);
    if (!clean) continue;
    let uniqueId = clean.id;
    while (seenIds.has(uniqueId)) {
      uniqueId = generateHoldingId();
    }
    seenIds.add(uniqueId);
    cleaned.push(uniqueId === clean.id ? clean : { ...clean, id: uniqueId });
    if (cleaned.length >= MAX_PORTFOLIO_HOLDINGS) break;
  }
  return cleaned;
}

export function areHoldingsEqual(a: PortfolioHolding[], b: PortfolioHolding[]): boolean {
  if (a.length !== b.length) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Replays a holding's chronological transactions using CoinMarketCap-style
 * Weighted Average Cost accounting to derive exact quantity, avgBuyPrice, and realizedPnl.
 */
export function recalculateFromTransactions(
  transactions: PortfolioTransaction[]
): { quantity: number; avgBuyPrice: number; realizedPnl: number } {
  const ordered = [...transactions].sort((a, b) => a.date - b.date);
  let qty = 0;
  let avg = 0;
  let realizedPnl = 0;

  for (const tx of ordered) {
    if (tx.type === 'buy') {
      const nextQty = qty + tx.quantity;
      if (nextQty > ZERO_QTY_EPSILON) {
        const totalCost = qty * avg + tx.quantity * tx.price + tx.fee;
        avg = totalCost / nextQty;
        qty = nextQty;
      }
    } else {
      const sellQty = Math.min(qty, tx.quantity);
      if (sellQty > ZERO_QTY_EPSILON) {
        realizedPnl += (tx.price - avg) * sellQty - tx.fee;
        qty = Math.max(0, qty - sellQty);
        if (qty <= ZERO_QTY_EPSILON) {
          qty = 0;
          avg = 0;
        }
      }
    }
  }

  return {
    quantity: qty > ZERO_QTY_EPSILON ? Number(qty.toPrecision(12)) : 0,
    avgBuyPrice: qty > ZERO_QTY_EPSILON ? Number(avg.toPrecision(12)) : 0,
    realizedPnl: Math.abs(realizedPnl) > ZERO_QTY_EPSILON ? Number(realizedPnl.toPrecision(12)) : 0,
  };
}

export interface EffectiveTransactionRow {
  holdingId: string;
  symbol: string;
  assetType: AssetType;
  currency: string;
  transaction: PortfolioTransaction;
  isLegacySynthetic: boolean;
}

export function formatTransactionDateTime(tsMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) {
    return 'Legacy / Initial';
  }
  const d = new Date(tsMs);
  if (!Number.isFinite(d.getTime())) {
    return 'Legacy / Initial';
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Returns the effective transaction list for a holding.
 * Legacy holdings without a transactions array seamlessly surface as an initial Buy entry.
 */
export function getEffectiveTransactionsForHolding(
  holding: PortfolioHolding
): EffectiveTransactionRow[] {
  if (holding.transactions && holding.transactions.length > 0) {
    return holding.transactions.map((tx) => ({
      holdingId: holding.id,
      symbol: holding.symbol,
      assetType: holding.assetType,
      currency: holding.currency,
      transaction: tx,
      isLegacySynthetic: false,
    }));
  }

  return [
    {
      holdingId: holding.id,
      symbol: holding.symbol,
      assetType: holding.assetType,
      currency: holding.currency,
      transaction: {
        id: `legacy_${holding.id}`,
        type: 'buy',
        quantity: holding.quantity,
        price: holding.avgBuyPrice,
        fee: 0,
        date: 0,
        ...(holding.notes ? { notes: holding.notes } : {}),
      },
      isLegacySynthetic: true,
    },
  ];
}

/**
 * Returns effective transactions for a single holding sorted newest-first,
 * keeping legacy un-timestamped entries (date === 0) cleanly at the bottom.
 */
export function getChronologicalTransactionsForHolding(
  holding: PortfolioHolding
): EffectiveTransactionRow[] {
  return getEffectiveTransactionsForHolding(holding).sort((a, b) => {
    const diff = b.transaction.date - a.transaction.date;
    if (diff !== 0) return diff;
    return b.transaction.id.localeCompare(a.transaction.id);
  });
}

/**
 * Appends a Buy or Sell transaction to an existing holding, preserving legacy
 * holdings by materializing their initial Buy baseline before replaying weighted average cost.
 * Returns null if the resulting quantity is sold down to 0.
 */
export function addTransactionToHolding(
  holding: PortfolioHolding,
  txInput: Omit<PortfolioTransaction, 'id'> & { id?: string }
): PortfolioHolding | null {
  const cleanTx = sanitizeTransaction({
    ...txInput,
    id: txInput.id ?? generateTransactionId(),
  });
  if (!cleanTx) return holding;

  const existingList: PortfolioTransaction[] =
    holding.transactions && holding.transactions.length > 0
      ? [...holding.transactions]
      : [
          {
            id: generateTransactionId(),
            type: 'buy',
            quantity: holding.quantity,
            price: holding.avgBuyPrice,
            fee: 0,
            date: Math.max(0, cleanTx.date - 1000),
            ...(holding.notes ? { notes: holding.notes } : {}),
          },
        ];

  const nextTransactions = sanitizeTransactionsList([...existingList, cleanTx]);
  const calc = recalculateFromTransactions(nextTransactions);
  if (calc.quantity <= ZERO_QTY_EPSILON) {
    return null;
  }

  return sanitizeHolding({
    ...holding,
    quantity: calc.quantity,
    avgBuyPrice: calc.avgBuyPrice,
    realizedPnl: calc.realizedPnl,
    transactions: nextTransactions,
  });
}

/**
 * Updates an existing (or synthetic legacy) transaction on a holding and recalculates weighted average cost.
 */
export function updateTransactionInHolding(
  holding: PortfolioHolding,
  txId: string,
  txPatch: Omit<PortfolioTransaction, 'id'>
): PortfolioHolding | null {
  const isLegacy = txId === `legacy_${holding.id}` || !holding.transactions?.length;
  const replacement = sanitizeTransaction({
    ...txPatch,
    id: isLegacy ? generateTransactionId() : txId,
  });
  if (!replacement) return holding;

  const nextList = isLegacy
    ? [replacement]
    : holding.transactions!.map((tx) => (tx.id === txId ? replacement : tx));

  const cleanedList = sanitizeTransactionsList(nextList);
  const calc = recalculateFromTransactions(cleanedList);
  if (calc.quantity <= ZERO_QTY_EPSILON) {
    return null;
  }

  return sanitizeHolding({
    ...holding,
    quantity: calc.quantity,
    avgBuyPrice: calc.avgBuyPrice,
    realizedPnl: calc.realizedPnl,
    transactions: cleanedList,
  });
}

/**
 * Deletes a transaction from a holding and recalculates weighted average cost.
 * Returns null if no transactions remain or remaining quantity drops to 0.
 */
export function deleteTransactionFromHolding(
  holding: PortfolioHolding,
  txId: string
): PortfolioHolding | null {
  if (!holding.transactions || holding.transactions.length === 0) {
    if (txId === `legacy_${holding.id}`) return null;
    return holding;
  }

  const remaining = holding.transactions.filter((tx) => tx.id !== txId);
  if (remaining.length === 0) return null;

  const calc = recalculateFromTransactions(remaining);
  if (calc.quantity <= ZERO_QTY_EPSILON) return null;

  return sanitizeHolding({
    ...holding,
    quantity: calc.quantity,
    avgBuyPrice: calc.avgBuyPrice,
    realizedPnl: calc.realizedPnl,
    transactions: remaining,
  });
}

/**
 * Logs a Buy transaction against an existing holding, returning updated quantity
 * and recalculated weighted-average entry price.
 */
export function applyBuyTransaction(
  holding: PortfolioHolding,
  buyQuantity: number,
  buyPrice: number
): PortfolioHolding {
  if (!Number.isFinite(buyQuantity) || buyQuantity <= 0) return holding;
  if (!Number.isFinite(buyPrice) || buyPrice < 0) return holding;

  const newQuantity = holding.quantity + buyQuantity;
  if (newQuantity <= 0 || newQuantity > MAX_HOLDING_VALUE) return holding;

  const totalCost = holding.quantity * holding.avgBuyPrice + buyQuantity * buyPrice;
  const newAvgBuyPrice = totalCost / newQuantity;

  return {
    ...holding,
    quantity: Number(newQuantity.toPrecision(12)),
    avgBuyPrice: Number(newAvgBuyPrice.toPrecision(12)),
  };
}

/**
 * Logs a Sell transaction against an existing holding.
 * Reduces quantity (average entry price stays unchanged), or returns null if sold to 0.
 */
export function applySellTransaction(
  holding: PortfolioHolding,
  sellQuantity: number
): PortfolioHolding | null {
  if (!Number.isFinite(sellQuantity) || sellQuantity <= 0) return holding;
  const remaining = holding.quantity - sellQuantity;
  if (remaining <= ZERO_QTY_EPSILON) {
    return null;
  }
  return {
    ...holding,
    quantity: Number(remaining.toPrecision(12)),
  };
}

export function getFxRateToUsd(
  currency: string | undefined,
  fxRatesToUsd?: Record<string, number>
): number {
  const code = (currency || 'USD').trim().toUpperCase();
  if (code === 'USD' || code === 'USDT' || code === 'USDC') return 1;
  const liveRate = fxRatesToUsd?.[code];
  if (typeof liveRate === 'number' && Number.isFinite(liveRate) && liveRate > 0) {
    return liveRate;
  }
  return FALLBACK_FX_RATES_TO_USD[code] ?? 1;
}

export interface HoldingValuation {
  costBasis: number;
  livePrice: number | null;
  marketValue: number | null;
  unrealizedPnl: number | null;
  unrealizedPnlPct: number | null;
  realizedPnl: number;
  totalPnl: number | null;
  totalPnlPct: number | null;
  fxRateToUsd: number;
  costBasisUsd: number;
  marketValueUsd: number | null;
  unrealizedPnlUsd: number | null;
  realizedPnlUsd: number;
  totalPnlUsd: number | null;
}

export function computeHoldingValuation(
  holding: PortfolioHolding,
  quote?: TickerQuote,
  fxRatesToUsd?: Record<string, number>
): HoldingValuation {
  const fx = getFxRateToUsd(holding.currency, fxRatesToUsd);
  const costBasis = holding.quantity * holding.avgBuyPrice;
  const costBasisUsd = costBasis * fx;
  const realizedPnl = holding.realizedPnl ?? 0;
  const realizedPnlUsd = realizedPnl * fx;
  const livePrice =
    quote && Number.isFinite(quote.price) && quote.price >= 0 ? quote.price : null;

  if (livePrice === null) {
    return {
      costBasis,
      livePrice: null,
      marketValue: null,
      unrealizedPnl: null,
      unrealizedPnlPct: null,
      realizedPnl,
      totalPnl: null,
      totalPnlPct: null,
      fxRateToUsd: fx,
      costBasisUsd,
      marketValueUsd: null,
      unrealizedPnlUsd: null,
      realizedPnlUsd,
      totalPnlUsd: null,
    };
  }

  const marketValue = holding.quantity * livePrice;
  const marketValueUsd = marketValue * fx;
  const unrealizedPnl = marketValue - costBasis;
  const unrealizedPnlUsd = unrealizedPnl * fx;
  const unrealizedPnlPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : null;
  const totalPnl = unrealizedPnl + realizedPnl;
  const totalPnlUsd = totalPnl * fx;
  const totalPnlPct = costBasis > 0 ? (totalPnl / costBasis) * 100 : null;

  return {
    costBasis,
    livePrice,
    marketValue,
    unrealizedPnl,
    unrealizedPnlPct,
    realizedPnl,
    totalPnl,
    totalPnlPct,
    fxRateToUsd: fx,
    costBasisUsd,
    marketValueUsd,
    unrealizedPnlUsd,
    realizedPnlUsd,
    totalPnlUsd,
  };
}

export interface PortfolioSummary {
  totalValue: number;
  totalCostBasis: number;
  totalPnl: number;
  totalPnlPct: number;
  pricedCount: number;
  totalCount: number;
  primaryCurrency: string;
  hasMixedCurrencies: boolean;
}

export function computePortfolioSummary(
  holdings: PortfolioHolding[],
  quotes: Record<string, TickerQuote>
): PortfolioSummary {
  let totalValue = 0;
  let totalCostBasis = 0;
  let pricedValue = 0;
  let pricedCostBasis = 0;
  let pricedCount = 0;

  const currencies = new Set<string>();

  for (const h of holdings) {
    currencies.add(h.currency);
    const val = computeHoldingValuation(h, quotes[h.symbol]);
    totalCostBasis += val.costBasis;
    if (val.marketValue !== null) {
      totalValue += val.marketValue;
      pricedValue += val.marketValue;
      pricedCostBasis += val.costBasis;
      pricedCount += 1;
    } else {
      totalValue += val.costBasis;
    }
  }

  const totalPnl = pricedCount > 0 ? pricedValue - pricedCostBasis : 0;
  const totalPnlPct = pricedCostBasis > 0 ? (totalPnl / pricedCostBasis) * 100 : 0;

  const primaryCurrency =
    currencies.size === 1 ? Array.from(currencies)[0] : 'USD';

  return {
    totalValue,
    totalCostBasis,
    totalPnl,
    totalPnlPct,
    pricedCount,
    totalCount: holdings.length,
    primaryCurrency,
    hasMixedCurrencies: currencies.size > 1,
  };
}

export interface PerformerMetric {
  holdingId: string;
  symbol: string;
  assetType: AssetType;
  pnlUsd: number;
  pnlPct: number;
  marketValueUsd: number;
}

export interface AllocationSlice {
  holdingId: string;
  symbol: string;
  label: string;
  assetType: AssetType;
  valueUsd: number;
  weightPct: number;
  color: string;
}

export interface PortfolioDashboardSummary {
  totalValueUsd: number;
  totalCostBasisUsd: number;
  totalUnrealizedPnlUsd: number;
  totalRealizedPnlUsd: number;
  allTimeProfitUsd: number;
  allTimeProfitPct: number;
  change24hUsd: number;
  change24hPct: number;
  pricedCount: number;
  hasFxConvertedHoldings: boolean;
  bestPerformer: PerformerMetric | null;
  worstPerformer: PerformerMetric | null;
  allocations: AllocationSlice[];
}

export function computePortfolioDashboardSummary(
  holdings: PortfolioHolding[],
  quotes: Record<string, TickerQuote>,
  fxRatesToUsd?: Record<string, number>,
  assetMetrics?: Record<string, PortfolioAssetMetrics>
): PortfolioDashboardSummary {
  let totalValueUsd = 0;
  let totalCostBasisUsd = 0;
  let pricedValueUsd = 0;
  let pricedCostBasisUsd = 0;
  let totalRealizedPnlUsd = 0;
  let prev24hTotalValueUsd = 0;
  let pricedCount = 0;
  let hasFxConvertedHoldings = false;

  const performers: PerformerMetric[] = [];
  const rawAllocations: Array<{
    holdingId: string;
    symbol: string;
    label: string;
    assetType: AssetType;
    valueUsd: number;
  }> = [];

  for (const h of holdings) {
    const code = h.currency.toUpperCase();
    if (code !== 'USD' && code !== 'USDT' && code !== 'USDC') {
      hasFxConvertedHoldings = true;
    }

    const quote = quotes[h.symbol];
    const val = computeHoldingValuation(h, quote, fxRatesToUsd);
    totalCostBasisUsd += val.costBasisUsd;
    totalRealizedPnlUsd += val.realizedPnlUsd;

    const currentValueUsd = val.marketValueUsd ?? val.costBasisUsd;
    totalValueUsd += currentValueUsd;

    if (val.marketValueUsd !== null && val.totalPnlUsd !== null) {
      pricedValueUsd += val.marketValueUsd;
      pricedCostBasisUsd += val.costBasisUsd;
      pricedCount += 1;

      performers.push({
        holdingId: h.id,
        symbol: h.symbol,
        assetType: h.assetType,
        pnlUsd: val.totalPnlUsd,
        pnlPct: val.totalPnlPct ?? 0,
        marketValueUsd: val.marketValueUsd,
      });
    }

    // Estimate 24h prior value using live quote changePct or backend analytics change24h
    const pct24h =
      quote && Number.isFinite(quote.changePct)
        ? quote.changePct
        : assetMetrics?.[h.symbol]?.change24h ?? 0;
    const denom = 1 + pct24h / 100;
    const prevValue = denom > 0.01 ? currentValueUsd / denom : currentValueUsd;
    prev24hTotalValueUsd += prevValue;

    rawAllocations.push({
      holdingId: h.id,
      symbol: h.symbol,
      label: formatSymbolDisplay(h.symbol),
      assetType: h.assetType,
      valueUsd: currentValueUsd,
    });
  }

  const totalUnrealizedPnlUsd = pricedCount > 0 ? pricedValueUsd - pricedCostBasisUsd : 0;
  const allTimeProfitUsd = totalUnrealizedPnlUsd + totalRealizedPnlUsd;
  const allTimeProfitPct =
    totalCostBasisUsd > 0 ? (allTimeProfitUsd / totalCostBasisUsd) * 100 : 0;

  const change24hUsd = totalValueUsd - prev24hTotalValueUsd;
  const change24hPct =
    prev24hTotalValueUsd > 0 ? (change24hUsd / prev24hTotalValueUsd) * 100 : 0;

  // Sort performers by USD profit descending (tie-break by %)
  const sortedPerformers = [...performers].sort(
    (a, b) => b.pnlUsd - a.pnlUsd || b.pnlPct - a.pnlPct
  );
  const bestPerformer = sortedPerformers.length > 0 ? sortedPerformers[0] : null;
  const worstPerformer =
    sortedPerformers.length > 1
      ? sortedPerformers[sortedPerformers.length - 1]
      : sortedPerformers.length === 1 && sortedPerformers[0].pnlUsd < 0
        ? sortedPerformers[0]
        : null;

  const allocations: AllocationSlice[] = rawAllocations
    .sort((a, b) => b.valueUsd - a.valueUsd)
    .map((slice, idx) => ({
      ...slice,
      weightPct: totalValueUsd > 0 ? (slice.valueUsd / totalValueUsd) * 100 : 0,
      color: ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length],
    }));

  return {
    totalValueUsd,
    totalCostBasisUsd,
    totalUnrealizedPnlUsd,
    totalRealizedPnlUsd,
    allTimeProfitUsd,
    allTimeProfitPct,
    change24hUsd,
    change24hPct,
    pricedCount,
    hasFxConvertedHoldings,
    bestPerformer,
    worstPerformer,
    allocations,
  };
}

function mergeHoldingTransactions(
  cloudHolding: PortfolioHolding,
  localHolding: PortfolioHolding
): PortfolioHolding {
  const cloudTxs = cloudHolding.transactions ?? [];
  const localTxs = localHolding.transactions ?? [];
  if (cloudTxs.length === 0 && localTxs.length === 0) {
    return cloudHolding;
  }

  const byTxId = new Map<string, PortfolioTransaction>();
  for (const tx of cloudTxs) {
    byTxId.set(tx.id, tx);
  }
  let addedLocal = false;
  for (const tx of localTxs) {
    if (!byTxId.has(tx.id)) {
      byTxId.set(tx.id, tx);
      addedLocal = true;
    }
  }

  if (!addedLocal) {
    return cloudHolding;
  }

  const mergedTxs = sanitizeTransactionsList(Array.from(byTxId.values()));
  const calc = recalculateFromTransactions(mergedTxs);
  if (calc.quantity <= ZERO_QTY_EPSILON) {
    return cloudHolding;
  }

  return (
    sanitizeHolding({
      ...cloudHolding,
      quantity: calc.quantity,
      avgBuyPrice: calc.avgBuyPrice,
      realizedPnl: calc.realizedPnl,
      transactions: mergedTxs,
    }) ?? cloudHolding
  );
}

export function mergeHoldings(
  cloud: PortfolioHolding[],
  local: PortfolioHolding[]
): PortfolioHolding[] {
  const byId = new Map<string, PortfolioHolding>();
  const existingKeys = new Set<string>();

  for (const h of cloud) {
    byId.set(h.id, h);
    existingKeys.add(`${h.symbol}|${h.assetType}|${h.quantity}|${h.avgBuyPrice}`);
  }

  for (const h of local) {
    const existingById = byId.get(h.id);
    if (existingById) {
      byId.set(h.id, mergeHoldingTransactions(existingById, h));
      continue;
    }
    const sig = `${h.symbol}|${h.assetType}|${h.quantity}|${h.avgBuyPrice}`;
    if (!existingKeys.has(sig)) {
      byId.set(h.id, h);
      existingKeys.add(sig);
    }
  }

  return Array.from(byId.values()).slice(0, MAX_PORTFOLIO_HOLDINGS);
}

export interface ReconcileRemotePortfolioOptions {
  allowEmptyRemote?: boolean;
  hasPendingLocalWrite?: boolean;
}

/**
 * Safely reconciles an incoming cloud portfolio snapshot against current local holdings.
 * Never allows an empty or stale remote snapshot to wipe populated local holdings or
 * drop newly logged transactions while a local save is pending or in flight.
 */
export function reconcileRemotePortfolioHoldings(
  localHoldings: PortfolioHolding[],
  remoteHoldings: PortfolioHolding[],
  options: ReconcileRemotePortfolioOptions = {}
): { holdings: PortfolioHolding[]; acceptedRemote: boolean } {
  if (options.hasPendingLocalWrite) {
    return { holdings: localHoldings, acceptedRemote: false };
  }
  if (remoteHoldings.length === 0 && localHoldings.length > 0 && !options.allowEmptyRemote) {
    return { holdings: localHoldings, acceptedRemote: false };
  }
  return { holdings: remoteHoldings, acceptedRemote: true };
}

export function formatQuantity(qty: number): string {
  if (!Number.isFinite(qty)) return '0';
  if (Math.abs(qty) >= 1000) {
    return qty.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  if (Math.abs(qty) >= 1) {
    return qty.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  return qty.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

/**
 * Compact tabular badge formatter for owned Watchlist rows:
 * - Exact integer for whole shares/coins (e.g. `1`, `25`, `1,500`)
 * - Compact decimals for fractional tokens (e.g. `35.95`, `985.5`, `0.25`)
 * - K/M shorthand only for very large meme/token balances (>= 100,000)
 */
export function formatCompactHoldingQuantity(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '';
  const abs = Math.abs(qty);
  if (abs >= 1_000_000_000) {
    return `${Number((qty / 1_000_000_000).toFixed(2))}B`;
  }
  if (abs >= 1_000_000) {
    return `${Number((qty / 1_000_000).toFixed(2))}M`;
  }
  if (abs >= 100_000) {
    return `${Number((qty / 1_000).toFixed(1))}K`;
  }
  if (Math.abs(qty - Math.round(qty)) < 1e-8) {
    return Math.round(qty).toLocaleString('en-US');
  }
  if (abs >= 1000) {
    return qty.toLocaleString('en-US', { maximumFractionDigits: 1 });
  }
  if (abs >= 1) {
    return qty.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  if (abs >= 0.01) {
    return qty.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  return qty.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

/**
 * Normalizes any Watchlist or Portfolio symbol (Binance, OKX, DEX pool, or Stock/ETF)
 * to a canonical asset-type-scoped base key so cross-venue pairs match cleanly:
 * - `BTCUSDT` / `BTC-USDT` / `BTCEUR` -> `crypto:BTC`
 * - `OKX:LIT-USDT` / `LIT/USD` -> `crypto:LIT`
 * - `DEX:solana:GRASS:<pool>` / `GRASS/USD` -> `crypto:GRASS`
 * - `NVDA` -> `stock:NVDA`, `IWDA.AS` -> `stock:IWDA`
 */
const CRYPTO_PAIR_DELIM_REGEX = /^[A-Z0-9]{1,20}[/-](USDT|USDC|USD|EUR|BTC|ETH|BNB)$/;

export function normalizePortfolioMatchKey(symbol: string, assetType?: AssetType): string {
  const trimmed = (symbol || '').trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  if (isFuturesSymbol(upper)) {
    return `futures:${upper}`;
  }
  const resolvedType: AssetType =
    assetType ?? (CRYPTO_PAIR_DELIM_REGEX.test(upper) ? 'crypto' : getAssetType(trimmed));
  const base = extractBaseTicker(trimmed, resolvedType).toUpperCase();
  return `${resolvedType}:${base}`;
}

export interface WatchlistHoldingAggregate {
  quantity: number;
  usdValue: number | null;
  baseTicker: string;
}

export interface WatchlistHoldingsLookup {
  byExactSymbol: Map<string, WatchlistHoldingAggregate>;
  byNormalizedKey: Map<string, WatchlistHoldingAggregate>;
}

export interface WatchlistHoldingBadgeInfo {
  quantity: number;
  usdValue: number | null;
  baseTicker: string;
  formattedQty: string;
  tooltip: string;
}

export function buildWatchlistHoldingsLookup(
  holdings: PortfolioHolding[],
  quotes: Record<string, TickerQuote>,
  fxRatesToUsd?: Record<string, number>
): WatchlistHoldingsLookup {
  const byExactSymbol = new Map<string, WatchlistHoldingAggregate>();
  const byNormalizedKey = new Map<string, WatchlistHoldingAggregate>();

  const accumulate = (
    map: Map<string, WatchlistHoldingAggregate>,
    key: string,
    qty: number,
    usdVal: number | null,
    baseTicker: string
  ) => {
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { quantity: qty, usdValue: usdVal, baseTicker });
      return;
    }
    existing.quantity += qty;
    if (usdVal !== null) {
      existing.usdValue = (existing.usdValue ?? 0) + usdVal;
    }
  };

  for (const h of holdings) {
    if (!Number.isFinite(h.quantity) || h.quantity <= ZERO_QTY_EPSILON) continue;
    const upperSym = h.symbol.toUpperCase();
    const baseTicker = isFuturesSymbol(upperSym)
      ? upperSym
      : extractBaseTicker(h.symbol, h.assetType).toUpperCase();
    const val = computeHoldingValuation(h, quotes[h.symbol], fxRatesToUsd);
    const usdVal = val.marketValueUsd ?? (val.costBasisUsd > 0 ? val.costBasisUsd : null);

    accumulate(byExactSymbol, upperSym, h.quantity, usdVal, baseTicker);
    const normKey = normalizePortfolioMatchKey(h.symbol, h.assetType);
    if (normKey) {
      accumulate(byNormalizedKey, normKey, h.quantity, usdVal, baseTicker);
    }
  }

  return { byExactSymbol, byNormalizedKey };
}

export function resolveWatchlistHoldingBadge(
  symbol: string,
  lookup: WatchlistHoldingsLookup,
  livePriceUsd?: number
): WatchlistHoldingBadgeInfo | null {
  const upperSym = symbol.toUpperCase();
  const exact = lookup.byExactSymbol.get(upperSym);
  // Continuous futures (e.g. ES1!, CL1!, BTC1!) must ONLY match an exact Portfolio holding for that contract
  // so they never collide with spot crypto (BTCUSDT) or identically-rooted equities (ES, CL).
  if (isFuturesSymbol(upperSym)) {
    if (!exact || exact.quantity <= ZERO_QTY_EPSILON) return null;
    const formattedQty = formatCompactHoldingQuantity(exact.quantity);
    if (!formattedQty) return null;
    const resolvedUsdValue =
      exact.usdValue !== null
        ? exact.usdValue
        : livePriceUsd !== undefined && Number.isFinite(livePriceUsd) && livePriceUsd > 0
          ? exact.quantity * livePriceUsd
          : null;
    const valueText =
      resolvedUsdValue !== null
        ? ` (${formatCurrencyAmount(resolvedUsdValue, 'USD', 2)})`
        : '';
    return {
      quantity: exact.quantity,
      usdValue: resolvedUsdValue,
      baseTicker: exact.baseTicker,
      formattedQty,
      tooltip: `In Portfolio: ${formatQuantity(exact.quantity)} ${exact.baseTicker}${valueText}`,
    };
  }

  const assetType = getAssetType(symbol);
  const normKey = normalizePortfolioMatchKey(symbol, assetType);
  const normalized = normKey ? lookup.byNormalizedKey.get(normKey) : undefined;

  // For crypto (Binance/OKX/DEX), prefer the unified base-symbol aggregate so BTCUSDT/BTCEUR or LIT-USDT/LIT/USD reflect the full owned position.
  // For stocks/ETFs, prefer exact listing match first (e.g. IWDA.AS) and fall back to base match.
  const agg = assetType === 'crypto' ? normalized ?? exact : exact ?? normalized;
  if (!agg || agg.quantity <= ZERO_QTY_EPSILON) return null;

  const formattedQty = formatCompactHoldingQuantity(agg.quantity);
  if (!formattedQty) return null;

  const resolvedUsdValue =
    agg.usdValue !== null
      ? agg.usdValue
      : livePriceUsd !== undefined && Number.isFinite(livePriceUsd) && livePriceUsd > 0
        ? agg.quantity * livePriceUsd
        : null;

  const valueText =
    resolvedUsdValue !== null
      ? ` (${formatCurrencyAmount(resolvedUsdValue, 'USD', 2)})`
      : '';

  return {
    quantity: agg.quantity,
    usdValue: resolvedUsdValue,
    baseTicker: agg.baseTicker,
    formattedQty,
    tooltip: `In Portfolio: ${formatQuantity(agg.quantity)} ${agg.baseTicker}${valueText}`,
  };
}

export interface ChartTradeExecution {
  id: string;
  holdingId: string;
  holdingSymbol: string;
  type: PortfolioTransactionType;
  quantity: number;
  price: number;
  fee: number;
  date: number;
  currency: string;
  notes?: string;
}

export interface ChartPositionMatch {
  hasMatchedHolding: boolean;
  avgBuyPrice: number | null;
  totalQuantity: number;
  currency: string;
  executions: ChartTradeExecution[];
  undatedCount: number;
}

const USD_QUOTE_GROUP = new Set(['USD', 'USDT', 'USDC', 'FDUSD', 'BUSD', 'DAI']);
const CHART_DELIM_QUOTE_REGEX =
  /^[A-Z0-9]{1,20}[/-](USDT|USDC|FDUSD|BUSD|DAI|USD|EUR|GBP|CHF|CAD|AUD|JPY|BTC|ETH|BNB)$/;
const CHART_COMPACT_QUOTE_REGEX = /(USDT|USDC|FDUSD|BUSD|DAI|EUR|GBP|USD)$/;

/**
 * Groups USD-pegged quote currencies (USD, USDT, USDC, FDUSD, BUSD, DAI) together
 * so USD/USDT/USDC holdings overlay cleanly across USD-quoted venues, while keeping
 * non-USD fiat currencies (EUR, GBP, CHF, etc.) isolated.
 */
export function normalizeQuoteCurrencyGroup(currency?: string): string {
  const upper = (currency || '').trim().toUpperCase();
  if (!upper) return 'USD_GROUP';
  if (USD_QUOTE_GROUP.has(upper)) return 'USD_GROUP';
  return upper;
}

function normalizeSymbolCaseForMatch(symbol: string): string {
  const trimmed = (symbol || '').trim();
  if (!trimmed) return '';
  if (/^dex:/i.test(trimmed)) {
    const parts = trimmed.split(':');
    if (parts.length >= 4) {
      return `DEX:${parts[1].toLowerCase()}:${parts[2].toUpperCase()}:${parts.slice(3).join(':')}`;
    }
  }
  const upper = trimmed.toUpperCase();
  if (upper.startsWith('BINANCE:')) {
    return upper.slice('BINANCE:'.length);
  }
  // Support both canonical hyphenated (KRAKEN:BTC-USD) and compact (KRAKEN:BTCUSD) forms
  const compactExMatch = /^(KRAKEN|OKX|KUCOIN):([A-Z0-9]{1,20}?)(USDT|USDC|EUR|USD)$/.exec(upper);
  if (compactExMatch && !compactExMatch[2].includes('-') && !compactExMatch[2].includes('/')) {
    return `${compactExMatch[1]}:${compactExMatch[2]}-${compactExMatch[3]}`;
  }
  return upper;
}

/**
 * Infers the quote currency of an active chart symbol (Binance, OKX, Kraken, KuCoin,
 * DEX pools, Stocks/ETFs, and Continuous Futures).
 */
export function inferChartQuoteCurrency(symbol: string): string {
  const normalized = normalizeSymbolCaseForMatch(symbol);
  if (!normalized) return 'USD';
  if (normalized.startsWith('DEX:')) return 'USD';

  const prefixMatch = /^(?:OKX|KRAKEN|KUCOIN):(.+)$/.exec(normalized);
  const inner = prefixMatch ? prefixMatch[1] : normalized;

  const delimMatch = CHART_DELIM_QUOTE_REGEX.exec(inner);
  if (delimMatch) {
    return delimMatch[1];
  }

  const assetType = getAssetType(normalized);
  if (prefixMatch || assetType === 'crypto') {
    const compactMatch = CHART_COMPACT_QUOTE_REGEX.exec(inner);
    if (compactMatch && inner.length > compactMatch[1].length) {
      return compactMatch[1];
    }
  }

  return getDefaultCurrencyForSymbol(normalized);
}

/**
 * Matches the active chart symbol to portfolio holdings, extracting:
 * - Weighted average entry price (`avgBuyPrice`) across open matched holdings
 * - Chronologically sorted dated trade executions (`date > 0`, `price > 0`, `quantity > 0`)
 *
 * Rules:
 * - Ratio symbols (`RATIO:...`) never match.
 * - Continuous futures (`ES1!`, `BTC1!`, `ES=F`, etc.) require an exact symbol match.
 * - USD-pegged currencies (`USD`, `USDT`, `USDC`, etc.) match across each other, while
 *   mismatched fiat quotes (e.g. USD holding viewed on `BTCEUR`) are excluded.
 * - Legacy holdings without `transactions` or with undated (`date === 0`) entries still
 *   provide `avgBuyPrice` while omitting undated rows from chart markers.
 */
export function matchPortfolioPositionForChart(
  chartSymbol: string,
  holdings: PortfolioHolding[]
): ChartPositionMatch {
  const empty: ChartPositionMatch = {
    hasMatchedHolding: false,
    avgBuyPrice: null,
    totalQuantity: 0,
    currency: 'USD',
    executions: [],
    undatedCount: 0,
  };

  const normalizedChart = normalizeSymbolCaseForMatch(chartSymbol);
  if (!normalizedChart || normalizedChart.startsWith('RATIO:') || !Array.isArray(holdings) || holdings.length === 0) {
    return empty;
  }

  const upperChart = normalizedChart.toUpperCase();
  const chartIsFutures = isFuturesSymbol(upperChart);
  const chartAssetType: AssetType = getAssetType(normalizedChart);
  const chartNormKey = normalizePortfolioMatchKey(normalizedChart, chartAssetType);
  const chartQuoteCurrency = inferChartQuoteCurrency(normalizedChart);
  const chartQuoteGroup = normalizeQuoteCurrencyGroup(chartQuoteCurrency);
  const displayCurrency = chartQuoteGroup === 'USD_GROUP' ? 'USD' : chartQuoteCurrency;

  const exactMatches: PortfolioHolding[] = [];
  const normalizedMatches: PortfolioHolding[] = [];

  for (const h of holdings) {
    if (!h || typeof h.symbol !== 'string') continue;
    const normalizedHolding = normalizeSymbolCaseForMatch(h.symbol);
    if (!normalizedHolding || normalizedHolding.startsWith('RATIO:')) continue;

    const upperHolding = normalizedHolding.toUpperCase();
    const holdingIsFutures = isFuturesSymbol(upperHolding);

    const holdingCurrency =
      typeof h.currency === 'string' && h.currency.trim()
        ? h.currency.trim().toUpperCase()
        : getDefaultCurrencyForSymbol(normalizedHolding);

    if (normalizeQuoteCurrencyGroup(holdingCurrency) !== chartQuoteGroup) {
      continue;
    }

    if (chartIsFutures || holdingIsFutures) {
      if (upperHolding === upperChart) {
        exactMatches.push(h);
      }
      continue;
    }

    if (upperHolding === upperChart) {
      exactMatches.push(h);
      continue;
    }

    const holdingNormKey = normalizePortfolioMatchKey(normalizedHolding, h.assetType);
    if (chartNormKey && holdingNormKey && holdingNormKey === chartNormKey) {
      normalizedMatches.push(h);
    }
  }

  // For stocks/ETFs, prefer exact listing match when present; for crypto, aggregate across USD-equivalent venues.
  const matchedHoldings =
    chartIsFutures
      ? exactMatches
      : chartAssetType === 'stock'
        ? exactMatches.length > 0
          ? exactMatches
          : normalizedMatches
        : [...exactMatches, ...normalizedMatches];

  if (matchedHoldings.length === 0) {
    return { ...empty, currency: displayCurrency };
  }

  let openQuantity = 0;
  let weightedCost = 0;
  let undatedCount = 0;
  const executions: ChartTradeExecution[] = [];

  for (const h of matchedHoldings) {
    const qty = Number(h.quantity);
    const avg = Number(h.avgBuyPrice);
    const hasOpenPosition = Number.isFinite(qty) && qty > ZERO_QTY_EPSILON;

    if (hasOpenPosition && Number.isFinite(avg) && avg > 0) {
      openQuantity += qty;
      weightedCost += qty * avg;
    }

    const holdingCurrency =
      typeof h.currency === 'string' && h.currency.trim()
        ? h.currency.trim().toUpperCase()
        : displayCurrency;

    if (Array.isArray(h.transactions) && h.transactions.length > 0) {
      for (const tx of h.transactions) {
        if (!tx || typeof tx !== 'object') continue;
        const txDate = Number(tx.date);
        if (!Number.isFinite(txDate) || txDate <= 0) {
          undatedCount += 1;
          continue;
        }
        const txQty = Number(tx.quantity);
        const txPrice = Number(tx.price);
        if (!Number.isFinite(txQty) || txQty <= ZERO_QTY_EPSILON) continue;
        if (!Number.isFinite(txPrice) || txPrice <= 0) continue;

        const rawFee = Number(tx.fee);
        const fee = Number.isFinite(rawFee) && rawFee >= 0 ? rawFee : 0;

        executions.push({
          id: tx.id,
          holdingId: h.id,
          holdingSymbol: h.symbol,
          type: tx.type === 'sell' ? 'sell' : 'buy',
          quantity: txQty,
          price: txPrice,
          fee,
          date: Math.trunc(txDate),
          currency: holdingCurrency,
          ...(tx.notes ? { notes: tx.notes } : {}),
        });
      }
    } else if (hasOpenPosition) {
      undatedCount += 1;
    }
  }

  executions.sort((a, b) => a.date - b.date || a.id.localeCompare(b.id));

  const avgBuyPrice = openQuantity > ZERO_QTY_EPSILON ? weightedCost / openQuantity : null;
  const hasMatchedHolding = avgBuyPrice !== null || executions.length > 0;

  return {
    hasMatchedHolding,
    avgBuyPrice,
    totalQuantity: openQuantity,
    currency: displayCurrency,
    executions,
    undatedCount,
  };
}

/**
 * Escapes CSV cell values per RFC-4180 and neutralizes spreadsheet formula injection.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildAssetsCsv(
  holdings: PortfolioHolding[],
  quotes: Record<string, TickerQuote>,
  fxRatesToUsd?: Record<string, number>,
  assetMetrics?: Record<string, PortfolioAssetMetrics>
): string {
  const headers = [
    'Asset',
    'Symbol',
    'Source',
    'Currency',
    'Quantity',
    'Avg Buy Price',
    'Live Price',
    '1h %',
    '24h %',
    '7d %',
    '30d %',
    'Holdings Value (USD)',
    'Cost Basis (USD)',
    'Profit/Loss (USD)',
    'Profit/Loss (%)',
    'Notes',
  ];

  const rows = holdings.map((h) => {
    const quote = quotes[h.symbol];
    const val = computeHoldingValuation(h, quote, fxRatesToUsd);
    const metrics = assetMetrics?.[h.symbol];
    const change24h =
      quote && Number.isFinite(quote.changePct) ? quote.changePct : metrics?.change24h ?? null;

    return [
      formatSymbolDisplay(h.symbol),
      h.symbol,
      getSymbolSourceLabel(h.symbol),
      h.currency,
      h.quantity,
      h.avgBuyPrice,
      val.livePrice ?? '',
      metrics?.change1h !== null && metrics?.change1h !== undefined
        ? Number(metrics.change1h.toFixed(2))
        : '',
      change24h !== null ? Number(change24h.toFixed(2)) : '',
      metrics?.change7d !== null && metrics?.change7d !== undefined
        ? Number(metrics.change7d.toFixed(2))
        : '',
      metrics?.change30d !== null && metrics?.change30d !== undefined
        ? Number(metrics.change30d.toFixed(2))
        : '',
      val.marketValueUsd !== null ? Number(val.marketValueUsd.toFixed(2)) : Number(val.costBasisUsd.toFixed(2)),
      Number(val.costBasisUsd.toFixed(2)),
      val.totalPnlUsd !== null ? Number(val.totalPnlUsd.toFixed(2)) : '',
      val.totalPnlPct !== null ? Number(val.totalPnlPct.toFixed(2)) : '',
      h.notes ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function buildTransactionsCsv(holdings: PortfolioHolding[]): string {
  const headers = [
    'Date & Time',
    'Date (UTC)',
    'Asset',
    'Symbol',
    'Side',
    'Quantity',
    'Price',
    'Fee',
    'Currency',
    'Total',
    'Record Type',
    'Notes',
  ];

  const allRows = holdings
    .flatMap((h) => getEffectiveTransactionsForHolding(h))
    .sort((a, b) => b.transaction.date - a.transaction.date);

  const lines = allRows.map(({ symbol, currency, transaction, isLegacySynthetic }) => {
    const total =
      transaction.type === 'buy'
        ? transaction.quantity * transaction.price + transaction.fee
        : Math.max(0, transaction.quantity * transaction.price - transaction.fee);
    const isLegacy = isLegacySynthetic || transaction.date <= 0;
    const localDateTime = isLegacy
      ? 'Legacy / Initial'
      : formatTransactionDateTime(transaction.date);
    const utcDateStr = isLegacy ? 'Initial Position' : new Date(transaction.date).toISOString();
    const recordType = isLegacy ? 'Legacy / Initial' : 'Recorded';

    return [
      localDateTime,
      utcDateStr,
      formatSymbolDisplay(symbol),
      symbol,
      transaction.type.toUpperCase(),
      transaction.quantity,
      transaction.price,
      transaction.fee,
      currency,
      Number(total.toFixed(4)),
      recordType,
      transaction.notes ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...lines].join('\r\n');
}

export function loadLocalPortfolio(): PortfolioHolding[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_PORTFOLIO_KEY);
    if (!raw) return [];
    return sanitizeHoldingsList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export interface SaveLocalPortfolioOptions {
  allowEmpty?: boolean;
}

export function saveLocalPortfolio(
  holdings: PortfolioHolding[],
  options?: SaveLocalPortfolioOptions
): void {
  try {
    const clean = sanitizeHoldingsList(holdings);
    if (clean.length === 0 && !options?.allowEmpty) {
      const existingRaw = window.localStorage.getItem(LOCAL_PORTFOLIO_KEY);
      if (existingRaw) {
        try {
          const existing = sanitizeHoldingsList(JSON.parse(existingRaw));
          if (existing.length > 0) {
            return;
          }
        } catch {
          // Existing entry corrupted; safe to overwrite
        }
      }
    }
    window.localStorage.setItem(LOCAL_PORTFOLIO_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export interface PortfolioAutoWatchlistInput {
  symbol: string;
  assetType?: AssetType;
  pairMeta?: MarketPair;
  stockInfo?: StockSearchResult;
}

export interface PortfolioAutoWatchlistResult {
  shouldAdd: boolean;
  symbol: string | null;
  watchlist: string[];
  assetType: AssetType;
  sourceLabel: ReturnType<typeof getSymbolSourceLabel>;
  sectionKey: WatchlistSectionKey;
  pairMeta?: MarketPair;
  stockInfo?: StockSearchResult;
}

/**
 * Pure one-way planner for automatically adding a newly logged portfolio asset
 * to the Watchlist without duplicating existing entries (case-insensitive /
 * canonical symbol matching) while preserving exchange and asset-category metadata.
 */
export function resolvePortfolioAutoWatchlistAdd(
  currentWatchlist: readonly string[],
  input: PortfolioAutoWatchlistInput
): PortfolioAutoWatchlistResult {
  const appended = appendWatchlistSymbol(currentWatchlist, input.symbol);
  const normalized = appended.addedSymbol;
  const resolvedAssetType: AssetType = normalized
    ? getAssetType(normalized)
    : input.assetType ?? 'crypto';
  const sourceLabel = normalized ? getSymbolSourceLabel(normalized) : 'Binance';
  const sectionKey: WatchlistSectionKey = normalized
    ? getWatchlistSectionKey(normalized)
    : resolvedAssetType === 'stock'
      ? 'stocks'
      : 'crypto';

  if (!normalized || !appended.changed) {
    return {
      shouldAdd: false,
      symbol: normalized,
      watchlist: appended.watchlist,
      assetType: resolvedAssetType,
      sourceLabel,
      sectionKey,
    };
  }

  return {
    shouldAdd: true,
    symbol: normalized,
    watchlist: appended.watchlist,
    assetType: resolvedAssetType,
    sourceLabel,
    sectionKey,
    ...(input.pairMeta ? { pairMeta: { ...input.pairMeta, symbol: normalized } } : {}),
    ...(input.stockInfo ? { stockInfo: { ...input.stockInfo, symbol: normalized } } : {}),
  };
}

export const AVG_ENTRY_PNL_POSITIVE_COLOR = '#34d399';
export const AVG_ENTRY_PNL_NEGATIVE_COLOR = '#f87171';

export interface AvgEntryUnrealizedPnl {
  pctPnl: number;
  dollarPnl: number | null;
  isPositive: boolean;
  color: string;
  text: string;
}

/**
 * Formats a signed currency delta cleanly for compact chart labels:
 * - Explicit `+` / `-` sign (`+$399.86`, `-$42.10`, `+$0.00`)
 * - Compact `K` / `M` / `B` shorthand for large amounts (`>= 100,000`)
 * - Extra precision for tiny non-zero amounts (`< 0.01`)
 */
export function formatCompactSignedCurrency(amount: number, currency = 'USD'): string {
  const normalized = Math.abs(amount) < 1e-12 ? 0 : amount;
  const sign = normalized < 0 ? '-' : '+';
  const sym = getCurrencySymbol(currency);
  const abs = Math.abs(normalized);

  if (abs >= 1_000_000_000) {
    return `${sign}${sym}${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 100_000) {
    return `${sign}${sym}${(abs / 1_000).toFixed(1)}K`;
  }
  if (abs > 0 && abs < 0.01) {
    const decimals = abs >= 0.0001 ? 4 : 6;
    return `${sign}${sym}${abs.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
  }
  return `${sign}${sym}${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Computes and formats live unrealized P&L for a position's `Avg Entry` label.
 * Returns `null` when `avgEntryPrice` or `currentPrice` is missing/invalid (`<= 0` or non-finite).
 * When `quantity` is unavailable or `<= 0`, returns percentage-only formatting (e.g. `+51.2%`).
 */
export function computeAvgEntryUnrealizedPnl(params: {
  avgEntryPrice: number | null | undefined;
  currentPrice: number | null | undefined;
  quantity?: number | null;
  currency?: string;
}): AvgEntryUnrealizedPnl | null {
  const { avgEntryPrice, currentPrice, quantity, currency = 'USD' } = params;
  if (
    typeof avgEntryPrice !== 'number' ||
    !Number.isFinite(avgEntryPrice) ||
    avgEntryPrice <= 0 ||
    typeof currentPrice !== 'number' ||
    !Number.isFinite(currentPrice) ||
    currentPrice <= 0
  ) {
    return null;
  }

  const rawDiff = currentPrice - avgEntryPrice;
  const rawPct = (rawDiff / avgEntryPrice) * 100;
  if (!Number.isFinite(rawPct)) return null;

  const pctPnl = Math.abs(rawPct) < 1e-12 ? 0 : rawPct;
  const isPositive = pctPnl >= 0;
  const color = isPositive ? AVG_ENTRY_PNL_POSITIVE_COLOR : AVG_ENTRY_PNL_NEGATIVE_COLOR;
  const pctSign = pctPnl < 0 ? '-' : '+';
  const pctText = `${pctSign}${Math.abs(pctPnl).toFixed(1)}%`;

  const hasValidQty =
    typeof quantity === 'number' && Number.isFinite(quantity) && quantity > ZERO_QTY_EPSILON;
  if (!hasValidQty) {
    return {
      pctPnl,
      dollarPnl: null,
      isPositive,
      color,
      text: pctText,
    };
  }

  const rawDollar = rawDiff * quantity;
  if (!Number.isFinite(rawDollar)) {
    return {
      pctPnl,
      dollarPnl: null,
      isPositive,
      color,
      text: pctText,
    };
  }

  const dollarPnl = Math.abs(rawDollar) < 1e-12 ? 0 : rawDollar;
  const dollarText = formatCompactSignedCurrency(dollarPnl, currency);

  return {
    pctPnl,
    dollarPnl,
    isPositive,
    color,
    text: `${pctText} (${dollarText})`,
  };
}


