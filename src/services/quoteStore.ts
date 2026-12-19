import { useCallback, useSyncExternalStore } from 'react';
import type { TickerQuote } from '../types/trading';
import { doesQuoteSymbolMatchAlert } from '../utils/cronAlerts';

type Listener = () => void;
type QuoteUpdateListener = (changedSymbols: readonly string[]) => void;

const EMPTY_QUOTES: Record<string, TickerQuote> = Object.freeze({});

let quotesSnapshot: Record<string, TickerQuote> = EMPTY_QUOTES;
const globalListeners = new Set<Listener>();
const symbolListeners = new Map<string, Set<Listener>>();
const updateListeners = new Set<QuoteUpdateListener>();

function isValidQuoteForKey(symbol: string, quote: TickerQuote | undefined): quote is TickerQuote {
  if (!symbol || !quote) return false;
  if (typeof quote.price !== 'number' || !Number.isFinite(quote.price) || quote.price <= 0) {
    return false;
  }
  if (!quote.symbol || !doesQuoteSymbolMatchAlert(symbol, quote.symbol)) {
    console.warn('[quoteStore] Rejected cross-symbol quote write:', {
      key: symbol,
      quoteSymbol: quote.symbol ?? null,
      price: quote.price,
    });
    return false;
  }
  return true;
}

function areQuotesEqual(a: TickerQuote | undefined, b: TickerQuote | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.symbol === b.symbol &&
    a.price === b.price &&
    a.changePct === b.changePct &&
    a.priceChange === b.priceChange &&
    a.change24h === b.change24h &&
    a.utcDayOpen === b.utcDayOpen &&
    a.utcDayKey === b.utcDayKey &&
    a.previousClose === b.previousClose &&
    a.currency === b.currency &&
    a.name === b.name &&
    a.exchange === b.exchange &&
    a.high24h === b.high24h &&
    a.low24h === b.low24h &&
    a.volume24h === b.volume24h &&
    a.updatedAt === b.updatedAt
  );
}

function notifySymbols(changedSymbols: readonly string[]): void {
  if (changedSymbols.length === 0) return;

  for (const sym of changedSymbols) {
    const bucket = symbolListeners.get(sym);
    if (!bucket) continue;
    for (const listener of bucket) {
      listener();
    }
  }

  for (const listener of globalListeners) {
    listener();
  }

  for (const listener of updateListeners) {
    listener(changedSymbols);
  }
}

export function getQuotesSnapshot(): Record<string, TickerQuote> {
  return quotesSnapshot;
}

export function getQuote(symbol: string | null | undefined): TickerQuote | undefined {
  if (!symbol) return undefined;
  return quotesSnapshot[symbol];
}

export function setQuote(quote: TickerQuote): void;
export function setQuote(symbol: string, quote: TickerQuote): void;
export function setQuote(symbolOrQuote: string | TickerQuote, maybeQuote?: TickerQuote): void {
  const symbol = typeof symbolOrQuote === 'string' ? symbolOrQuote : symbolOrQuote.symbol;
  const quote = typeof symbolOrQuote === 'string' ? maybeQuote : symbolOrQuote;
  if (!isValidQuoteForKey(symbol, quote)) return;

  const existing = quotesSnapshot[symbol];
  if (areQuotesEqual(existing, quote)) return;

  quotesSnapshot = {
    ...quotesSnapshot,
    [symbol]: quote,
  };
  notifySymbols([symbol]);
}

export function mergeQuotes(updates: Record<string, TickerQuote>): void {
  const entries = Object.entries(updates);
  if (entries.length === 0) return;

  let next: Record<string, TickerQuote> | null = null;
  const changedSymbols: string[] = [];

  for (const [symbol, quote] of entries) {
    if (!isValidQuoteForKey(symbol, quote)) continue;
    const existing = quotesSnapshot[symbol];
    if (areQuotesEqual(existing, quote)) continue;
    if (!next) {
      next = { ...quotesSnapshot };
    }
    next[symbol] = quote;
    changedSymbols.push(symbol);
  }

  if (!next || changedSymbols.length === 0) return;
  quotesSnapshot = next;
  notifySymbols(changedSymbols);
}

export function replaceQuotes(nextQuotes: Record<string, TickerQuote>): void {
  const prev = quotesSnapshot;
  const sanitizedNext: Record<string, TickerQuote> = {};
  const changedSet = new Set<string>();

  for (const [symbol, nextQuote] of Object.entries(nextQuotes)) {
    if (!isValidQuoteForKey(symbol, nextQuote)) continue;
    sanitizedNext[symbol] = nextQuote;
    if (!areQuotesEqual(prev[symbol], nextQuote)) {
      changedSet.add(symbol);
    }
  }
  for (const symbol of Object.keys(prev)) {
    if (!(symbol in sanitizedNext)) {
      changedSet.add(symbol);
    }
  }

  if (changedSet.size === 0) return;

  const nextEntries = Object.entries(sanitizedNext);
  quotesSnapshot = nextEntries.length === 0 ? EMPTY_QUOTES : sanitizedNext;
  notifySymbols(Array.from(changedSet));
}

export function subscribeQuotes(listener: Listener): () => void {
  globalListeners.add(listener);
  return () => {
    globalListeners.delete(listener);
  };
}

export function subscribeQuote(symbol: string, listener: Listener): () => void {
  if (!symbol) return () => {};
  let bucket = symbolListeners.get(symbol);
  if (!bucket) {
    bucket = new Set<Listener>();
    symbolListeners.set(symbol, bucket);
  }
  bucket.add(listener);
  return () => {
    const current = symbolListeners.get(symbol);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      symbolListeners.delete(symbol);
    }
  };
}

export function subscribeQuoteUpdates(listener: QuoteUpdateListener): () => void {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

export function useQuotesSnapshot(): Record<string, TickerQuote> {
  return useSyncExternalStore(subscribeQuotes, getQuotesSnapshot, getQuotesSnapshot);
}

export function useSymbolQuote(symbol: string | null | undefined): TickerQuote | undefined {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!symbol) return () => {};
      return subscribeQuote(symbol, onStoreChange);
    },
    [symbol]
  );

  const getSnapshot = useCallback(
    () => (symbol ? quotesSnapshot[symbol] : undefined),
    [symbol]
  );

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
