import type { AssetType, PortfolioHolding, TickerQuote } from '../types/trading';
import { getAssetType, getDefaultCurrencyForSymbol } from './market';
import { migrateLegacySymbol } from './storage';

export const LOCAL_PORTFOLIO_KEY = 'vinnieview_portfolio_v1';
export const MAX_PORTFOLIO_HOLDINGS = 200;
export const MAX_HOLDING_NOTES_LENGTH = 200;
export const MAX_HOLDING_VALUE = 1_000_000_000_000;
const ZERO_QTY_EPSILON = 1e-9;

export function generateHoldingId(): string {
  return `hld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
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

export interface HoldingValuation {
  costBasis: number;
  livePrice: number | null;
  marketValue: number | null;
  unrealizedPnl: number | null;
  unrealizedPnlPct: number | null;
}

export function computeHoldingValuation(
  holding: PortfolioHolding,
  quote?: TickerQuote
): HoldingValuation {
  const costBasis = holding.quantity * holding.avgBuyPrice;
  const livePrice =
    quote && Number.isFinite(quote.price) && quote.price >= 0 ? quote.price : null;

  if (livePrice === null) {
    return {
      costBasis,
      livePrice: null,
      marketValue: null,
      unrealizedPnl: null,
      unrealizedPnlPct: null,
    };
  }

  const marketValue = holding.quantity * livePrice;
  const unrealizedPnl = marketValue - costBasis;
  const unrealizedPnlPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : null;

  return {
    costBasis,
    livePrice,
    marketValue,
    unrealizedPnl,
    unrealizedPnlPct,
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
      // Fallback to cost basis in totalValue display only when unpriced so total value never drops to 0 mid-load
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
    const sig = `${h.symbol}|${h.assetType}|${h.quantity}|${h.avgBuyPrice}`;
    if (!byId.has(h.id) && !existingKeys.has(sig)) {
      byId.set(h.id, h);
      existingKeys.add(sig);
    }
  }

  return Array.from(byId.values()).slice(0, MAX_PORTFOLIO_HOLDINGS);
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

export function loadLocalPortfolio(): PortfolioHolding[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_PORTFOLIO_KEY);
    if (!raw) return [];
    return sanitizeHoldingsList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveLocalPortfolio(holdings: PortfolioHolding[]): void {
  try {
    window.localStorage.setItem(LOCAL_PORTFOLIO_KEY, JSON.stringify(holdings));
  } catch {
    // Ignore storage quota errors
  }
}
