import type {
  AssetType,
  MarketPair,
  OhlcBar,
  QuoteAsset,
  StockSearchResult,
  TickerQuote,
  TimeframeInterval,
  TimeframeOption,
} from '../types/trading.ts';

export const TIMEFRAMES: readonly TimeframeOption[] = [
  { label: '1m', interval: '1m', periodType: 'minute', periodSpan: 1 },
  { label: '5m', interval: '5m', periodType: 'minute', periodSpan: 5 },
  { label: '15m', interval: '15m', periodType: 'minute', periodSpan: 15 },
  { label: '1h', interval: '1h', periodType: 'hour', periodSpan: 1 },
  { label: '4h', interval: '4h', periodType: 'hour', periodSpan: 4 },
  { label: '1D', interval: '1d', periodType: 'day', periodSpan: 1 },
  { label: '1W', interval: '1w', periodType: 'week', periodSpan: 1 },
  { label: '1M', interval: '1M', periodType: 'month', periodSpan: 1 },
] as const;

export const ALLOWED_INTERVALS = new Set<TimeframeInterval>([
  '1m',
  '5m',
  '15m',
  '1h',
  '4h',
  '1d',
  '1w',
  '1M',
]);

export const ALLOWED_QUOTES = new Set<QuoteAsset>(['USDT', 'USDC', 'EUR']);

export const DEFAULT_WATCHLIST: string[] = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'LINKUSDT',
  'BTCEUR',
];

export function intervalToPeriod(interval: TimeframeInterval): {
  type: TimeframeOption['periodType'];
  span: number;
} {
  const found = TIMEFRAMES.find((tf) => tf.interval === interval) ?? TIMEFRAMES[3];
  return { type: found.periodType, span: found.periodSpan };
}

export function periodToInterval(period: { type: string; span: number }): TimeframeInterval {
  const found = TIMEFRAMES.find(
    (tf) => tf.periodType === period.type && tf.periodSpan === period.span
  );
  return found ? found.interval : '1h';
}

export function stepSizeToPrecision(stepSize: string | undefined, fallback = 2): number {
  if (!stepSize) return fallback;
  const trimmed = stepSize.replace(/0+$/, '');
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx === -1) return 0;
  return Math.max(0, Math.min(8, trimmed.length - dotIdx - 1));
}

export interface BinanceExchangeSymbolRaw {
  symbol?: string;
  status?: string;
  baseAsset?: string;
  quoteAsset?: string;
  isSpotTradingAllowed?: boolean;
  filters?: Array<{
    filterType?: string;
    tickSize?: string;
    stepSize?: string;
  }>;
}

export function normalizeBinancePairs(symbols: BinanceExchangeSymbolRaw[]): MarketPair[] {
  const seen = new Set<string>();
  const pairs: MarketPair[] = [];

  for (const info of symbols) {
    if (!info || info.status !== 'TRADING') continue;
    if (info.isSpotTradingAllowed === false) continue;

    const symbol = typeof info.symbol === 'string' ? info.symbol.trim().toUpperCase() : '';
    const base = typeof info.baseAsset === 'string' ? info.baseAsset.trim().toUpperCase() : '';
    const quote = typeof info.quoteAsset === 'string' ? info.quoteAsset.trim().toUpperCase() : '';

    if (!symbol || !base || !ALLOWED_QUOTES.has(quote as QuoteAsset)) continue;
    if (seen.has(symbol)) continue;
    seen.add(symbol);

    const filters = Array.isArray(info.filters) ? info.filters : [];
    const priceFilter = filters.find((f) => f?.filterType === 'PRICE_FILTER');
    const lotFilter = filters.find((f) => f?.filterType === 'LOT_SIZE');

    pairs.push({
      symbol,
      base,
      quote: quote as QuoteAsset,
      pricePrecision: stepSizeToPrecision(priceFilter?.tickSize, 2),
      volumePrecision: stepSizeToPrecision(lotFilter?.stepSize, 4),
    });
  }

  const priorityOrder = new Map(DEFAULT_WATCHLIST.map((sym, idx) => [sym, idx]));
  const quoteRank: Record<string, number> = { USDT: 0, USDC: 1, EUR: 2, USD: 3 };

  pairs.sort((a, b) => {
    const aPri = priorityOrder.get(a.symbol);
    const bPri = priorityOrder.get(b.symbol);
    if (aPri !== undefined && bPri !== undefined) return aPri - bPri;
    if (aPri !== undefined) return -1;
    if (bPri !== undefined) return 1;
    if (a.quote !== b.quote) return (quoteRank[a.quote] ?? 9) - (quoteRank[b.quote] ?? 9);
    return a.symbol.localeCompare(b.symbol);
  });

  return pairs;
}

export function normalizeBinanceKlines(rows: unknown[]): OhlcBar[] {
  const bars: OhlcBar[] = [];

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const timestamp = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);

    if (
      !Number.isFinite(timestamp) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }

    bars.push({
      timestamp: Math.trunc(timestamp),
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }

  bars.sort((a, b) => a.timestamp - b.timestamp);

  const deduped: OhlcBar[] = [];
  for (const bar of bars) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timestamp === bar.timestamp) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

export function dedupeOlderBars(olderBars: OhlcBar[], beforeTimestamp: number): OhlcBar[] {
  const seen = new Set<number>();
  const filtered: OhlcBar[] = [];
  for (const bar of olderBars) {
    if (bar.timestamp >= beforeTimestamp) continue;
    if (seen.has(bar.timestamp)) continue;
    seen.add(bar.timestamp);
    filtered.push(bar);
  }
  filtered.sort((a, b) => a.timestamp - b.timestamp);
  return filtered;
}

export interface BinanceWsKlinePayload {
  symbol: string;
  interval: string;
  bar: OhlcBar;
}

export function parseBinanceWsKline(message: unknown): BinanceWsKlinePayload | null {
  if (!message || typeof message !== 'object') return null;
  const root = message as Record<string, unknown>;
  const payload =
    root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;

  if (payload.e !== 'kline' || !payload.k || typeof payload.k !== 'object') return null;
  const k = payload.k as Record<string, unknown>;
  const symbol = typeof k.s === 'string' ? k.s.toUpperCase() : '';
  const interval = typeof k.i === 'string' ? k.i : '';
  const timestamp = Number(k.t);
  const open = Number(k.o);
  const high = Number(k.h);
  const low = Number(k.l);
  const close = Number(k.c);
  const volume = Number(k.v);

  if (
    !symbol ||
    !interval ||
    !Number.isFinite(timestamp) ||
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close)
  ) {
    return null;
  }

  return {
    symbol,
    interval,
    bar: {
      timestamp: Math.trunc(timestamp),
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    },
  };
}

export function parseBinanceWsTicker(message: unknown, now = Date.now()): TickerQuote | null {
  if (!message || typeof message !== 'object') return null;
  const root = message as Record<string, unknown>;
  const payload =
    root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;

  if (payload.e !== '24hrTicker') return null;
  const symbol = typeof payload.s === 'string' ? payload.s.toUpperCase() : '';
  const last = Number(payload.c);
  const changePct = Number(payload.P);
  const change24h = payload.p !== undefined ? Number(payload.p) : undefined;
  const high = payload.h !== undefined ? Number(payload.h) : undefined;
  const low = payload.l !== undefined ? Number(payload.l) : undefined;
  const volume = payload.v !== undefined ? Number(payload.v) : undefined;

  if (!symbol || !Number.isFinite(last)) return null;

  return {
    symbol,
    price: last,
    changePct: Number.isFinite(changePct) ? changePct : 0,
    change24h: change24h !== undefined && Number.isFinite(change24h) ? change24h : undefined,
    high24h: high !== undefined && Number.isFinite(high) ? high : undefined,
    low24h: low !== undefined && Number.isFinite(low) ? low : undefined,
    volume24h: volume !== undefined && Number.isFinite(volume) ? volume : undefined,
    updatedAt: now,
  };
}

const UTC_DAY_MS = 86_400_000;

export interface UtcDayOpenBaseline {
  open: number;
  utcDayKey: string;
}

/**
 * Returns the canonical UTC calendar date string (e.g. "2026-12-04") for a timestamp.
 */
export function getUtcDayKey(timestampMs: number = Date.now()): string {
  const safeTs = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  return new Date(safeTs).toISOString().slice(0, 10);
}

/**
 * Returns the midnight 00:00:00.000 UTC epoch timestamp (ms) for a given timestamp.
 */
export function getUtcDayStartMs(timestampMs: number = Date.now()): number {
  const safeTs = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  return Math.floor(safeTs / UTC_DAY_MS) * UTC_DAY_MS;
}

/**
 * Computes TradingView-style daily price change ($ and %) against a 00:00 UTC open.
 */
export function computeUtcDailyChange(
  price: number,
  utcDayOpen: number
): { priceChange: number; changePct: number } | null {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(utcDayOpen) || utcDayOpen <= 0) {
    return null;
  }
  const priceChange = price - utcDayOpen;
  const changePct = (priceChange / utcDayOpen) * 100;
  if (!Number.isFinite(priceChange) || !Number.isFinite(changePct)) return null;
  return { priceChange, changePct };
}

/**
 * Extracts today's 00:00 UTC session opening price from daily (1D) OHLC bars,
 * returning null if no bar matches the current UTC date.
 */
export function extractTodayUtcDayOpen(
  dailyBars: readonly Pick<OhlcBar, 'timestamp' | 'open'>[],
  nowMs: number = Date.now()
): number | null {
  if (!Array.isArray(dailyBars) || dailyBars.length === 0) return null;
  const todayKey = getUtcDayKey(nowMs);
  for (let i = dailyBars.length - 1; i >= 0; i--) {
    const bar = dailyBars[i];
    if (!bar || !Number.isFinite(bar.timestamp) || !Number.isFinite(bar.open) || bar.open <= 0) {
      continue;
    }
    const barKey = getUtcDayKey(bar.timestamp);
    if (barKey === todayKey) {
      return bar.open;
    }
    // Daily bars are sorted chronologically; stop once we pass earlier days
    if (barKey < todayKey) break;
  }
  return null;
}

/**
 * Reconciles a live incoming quote (such as a Binance rolling 24hr @ticker WebSocket tick)
 * against a stored 00:00 UTC opening price baseline so changePct and priceChange stay
 * locked to the current UTC daily session instead of reverting to rolling 24h values.
 */
export function applyLivePriceToUtcDayQuote(
  incoming: TickerQuote,
  baseline: UtcDayOpenBaseline | undefined,
  nowMs: number = Date.now()
): TickerQuote {
  if (!incoming || typeof incoming !== 'object') {
    return incoming;
  }
  const todayKey = getUtcDayKey(nowMs);
  const incomingHasValidTodayOpen =
    incoming.utcDayOpen !== undefined &&
    Number.isFinite(incoming.utcDayOpen) &&
    incoming.utcDayOpen > 0 &&
    (!incoming.utcDayKey || incoming.utcDayKey === todayKey);

  const openToUse = incomingHasValidTodayOpen
    ? incoming.utcDayOpen!
    : baseline &&
        Number.isFinite(baseline.open) &&
        baseline.open > 0 &&
        baseline.utcDayKey === todayKey
      ? baseline.open
      : null;

  if (openToUse !== null && Number.isFinite(incoming.price) && incoming.price > 0) {
    const daily = computeUtcDailyChange(incoming.price, openToUse);
    if (daily) {
      return {
        ...incoming,
        utcDayOpen: openToUse,
        utcDayKey: todayKey,
        priceChange: daily.priceChange,
        changePct: daily.changePct,
      };
    }
  }

  return incoming;
}

export interface OkxTickerDataItem {
  instId?: string;
  last?: string;
  sodUtc0?: string;
  open24h?: string;
  high24h?: string;
  low24h?: string;
  vol24h?: string;
  ts?: string;
}

/**
 * Parses an OKX v5 ticker item using sodUtc0 (00:00 UTC open) for TradingView-style
 * daily change, falling back to open24h only when sodUtc0 is unavailable.
 */
export function parseOkxTickerDataItem(
  item: OkxTickerDataItem | null | undefined,
  now: number = Date.now()
): TickerQuote | null {
  if (!item || typeof item !== 'object') return null;
  const instId = typeof item.instId === 'string' ? item.instId.trim().toUpperCase() : '';
  if (!instId) return null;
  const price = Number(item.last);
  if (!Number.isFinite(price) || price <= 0) return null;

  const sodUtc0 = item.sodUtc0 !== undefined ? Number(item.sodUtc0) : NaN;
  const open24h = item.open24h !== undefined ? Number(item.open24h) : NaN;
  const hasUtcOpen = Number.isFinite(sodUtc0) && sodUtc0 > 0;
  const refOpen = hasUtcOpen ? sodUtc0 : Number.isFinite(open24h) && open24h > 0 ? open24h : NaN;
  const daily = Number.isFinite(refOpen) ? computeUtcDailyChange(price, refOpen) : null;

  const high24h = item.high24h !== undefined ? Number(item.high24h) : undefined;
  const low24h = item.low24h !== undefined ? Number(item.low24h) : undefined;
  const volume24h = item.vol24h !== undefined ? Number(item.vol24h) : undefined;

  return {
    symbol: `OKX:${instId}`,
    price,
    changePct: daily ? daily.changePct : 0,
    ...(daily ? { priceChange: daily.priceChange } : {}),
    ...(hasUtcOpen ? { utcDayOpen: sodUtc0, utcDayKey: getUtcDayKey(now) } : {}),
    high24h: high24h !== undefined && Number.isFinite(high24h) ? high24h : undefined,
    low24h: low24h !== undefined && Number.isFinite(low24h) ? low24h : undefined,
    volume24h: volume24h !== undefined && Number.isFinite(volume24h) ? volume24h : undefined,
    updatedAt: now,
  };
}


export const DEX_NETWORK_LABELS: Record<string, string> = {
  solana: 'SOL',
  eth: 'ETH',
  base: 'BASE',
  arbitrum: 'ARB',
  bsc: 'BSC',
  polygon: 'POL',
  avax: 'AVAX',
  optimism: 'OP',
  sui: 'SUI',
  ton: 'TON',
};

export const DEX_SYMBOL_REGEX =
  /^DEX:(solana|eth|base|arbitrum|bsc|polygon|avax|optimism|sui|ton):([A-Z0-9]{1,16}):([a-zA-Z0-9]{20,66})$/;

export interface ParsedDexSymbol {
  network:
    | 'solana'
    | 'eth'
    | 'base'
    | 'arbitrum'
    | 'bsc'
    | 'polygon'
    | 'avax'
    | 'optimism'
    | 'sui'
    | 'ton';
  ticker: string;
  poolAddress: string;
  chainLabel: string;
}

export const BINANCE_SYMBOL_REGEX = /^[A-Z0-9]{1,16}(USDT|USDC|EUR)$/;
export const KRAKEN_SYMBOL_REGEX = /^KRAKEN:([A-Z0-9]{1,20})-(USD|USDT|USDC|EUR)$/;
export const KUCOIN_SYMBOL_REGEX = /^KUCOIN:([A-Z0-9]{1,20})-(USDT|USDC|EUR)$/;
export const OKX_SYMBOL_REGEX = /^OKX:([A-Z0-9]{1,20})-(USDT|USDC|EUR)$/;
export const STOCK_SYMBOL_REGEX = /^[A-Z0-9^][A-Z0-9.\-^]{0,19}$/;
export const TRADINGVIEW_FUTURES_REGEX = /^([A-Z0-9]{1,10})1!$/;
export const YAHOO_FUTURES_REGEX = /^([A-Z0-9]{1,10})=F$/;

export interface FuturesContractInfo {
  root: string;
  name: string;
  exchange: string;
}

export const KNOWN_FUTURES_CONTRACTS: Record<string, FuturesContractInfo> = {
  ES: { root: 'ES', name: 'E-Mini S&P 500 Futures', exchange: 'CME' },
  NQ: { root: 'NQ', name: 'E-Mini Nasdaq-100 Futures', exchange: 'CME' },
  YM: { root: 'YM', name: 'Mini Dow Jones Futures', exchange: 'CBOT' },
  RTY: { root: 'RTY', name: 'E-Mini Russell 2000 Futures', exchange: 'CME' },
  MES: { root: 'MES', name: 'Micro E-Mini S&P 500 Futures', exchange: 'CME' },
  MNQ: { root: 'MNQ', name: 'Micro E-Mini Nasdaq-100 Futures', exchange: 'CME' },
  MYM: { root: 'MYM', name: 'Micro E-Mini Dow Futures', exchange: 'CBOT' },
  M2K: { root: 'M2K', name: 'Micro E-Mini Russell 2000 Futures', exchange: 'CME' },
  GC: { root: 'GC', name: 'Gold Futures', exchange: 'COMEX' },
  SI: { root: 'SI', name: 'Silver Futures', exchange: 'COMEX' },
  HG: { root: 'HG', name: 'Copper Futures', exchange: 'COMEX' },
  PL: { root: 'PL', name: 'Platinum Futures', exchange: 'NYMEX' },
  PA: { root: 'PA', name: 'Palladium Futures', exchange: 'NYMEX' },
  CL: { root: 'CL', name: 'WTI Crude Oil Futures', exchange: 'NYMEX' },
  BZ: { root: 'BZ', name: 'Brent Crude Oil Futures', exchange: 'NYMEX' },
  NG: { root: 'NG', name: 'Natural Gas Futures', exchange: 'NYMEX' },
  RB: { root: 'RB', name: 'RBOB Gasoline Futures', exchange: 'NYMEX' },
  HO: { root: 'HO', name: 'Heating Oil Futures', exchange: 'NYMEX' },
  ZB: { root: 'ZB', name: '30-Year U.S. Treasury Bond Futures', exchange: 'CBOT' },
  ZN: { root: 'ZN', name: '10-Year U.S. Treasury Note Futures', exchange: 'CBOT' },
  ZF: { root: 'ZF', name: '5-Year U.S. Treasury Note Futures', exchange: 'CBOT' },
  ZT: { root: 'ZT', name: '2-Year U.S. Treasury Note Futures', exchange: 'CBOT' },
  ZC: { root: 'ZC', name: 'Corn Futures', exchange: 'CBOT' },
  ZW: { root: 'ZW', name: 'Wheat Futures', exchange: 'CBOT' },
  ZS: { root: 'ZS', name: 'Soybean Futures', exchange: 'CBOT' },
  '6E': { root: '6E', name: 'Euro FX Futures', exchange: 'CME' },
  '6J': { root: '6J', name: 'Japanese Yen Futures', exchange: 'CME' },
  '6B': { root: '6B', name: 'British Pound Futures', exchange: 'CME' },
  '6A': { root: '6A', name: 'Australian Dollar Futures', exchange: 'CME' },
  '6C': { root: '6C', name: 'Canadian Dollar Futures', exchange: 'CME' },
  '6S': { root: '6S', name: 'Swiss Franc Futures', exchange: 'CME' },
  DX: { root: 'DX', name: 'US Dollar Index Futures', exchange: 'ICE' },
  BTC: { root: 'BTC', name: 'CME Bitcoin Futures', exchange: 'CME' },
  ETH: { root: 'ETH', name: 'CME Ether Futures', exchange: 'CME' },
  VX: { root: 'VX', name: 'Cboe VIX Futures', exchange: 'CFE' },
};

export interface ParsedOkxSymbol {
  instId: string;
  base: string;
  quote: QuoteAsset;
}

export interface ParsedKrakenSymbol {
  pairId: string;
  compact: string;
  base: string;
  quote: 'USD' | QuoteAsset;
}

export interface ParsedKucoinSymbol {
  instId: string;
  compact: string;
  base: string;
  quote: QuoteAsset;
}

export function isTradingViewFuturesSymbol(symbol: string): boolean {
  if (!symbol) return false;
  return TRADINGVIEW_FUTURES_REGEX.test(symbol.trim().toUpperCase());
}

export function isYahooFuturesSymbol(symbol: string): boolean {
  if (!symbol) return false;
  return YAHOO_FUTURES_REGEX.test(symbol.trim().toUpperCase());
}

export function isFuturesSymbol(symbol: string): boolean {
  return isTradingViewFuturesSymbol(symbol) || isYahooFuturesSymbol(symbol);
}

export function getFuturesRoot(symbol: string): string | null {
  if (!symbol) return null;
  const upper = symbol.trim().toUpperCase();
  const tvMatch = TRADINGVIEW_FUTURES_REGEX.exec(upper);
  if (tvMatch) return tvMatch[1];
  const yahooMatch = YAHOO_FUTURES_REGEX.exec(upper);
  if (yahooMatch) return yahooMatch[1];
  return null;
}

/**
 * Normalizes TradingView continuous futures notation (`ES1!`, `NQ1!`, `GC1!`, `CL1!`)
 * to Yahoo Finance futures notation (`ES=F`, `NQ=F`, `GC=F`, `CL=F`), while preserving
 * direct `=F` symbols and standard stock/ETF/index tickers.
 */
export function toYahooFinanceSymbol(symbol: string): string {
  const upper = (symbol || '').trim().toUpperCase();
  const tvMatch = TRADINGVIEW_FUTURES_REGEX.exec(upper);
  if (tvMatch) {
    return `${tvMatch[1]}=F`;
  }
  return upper;
}

const PARTIAL_FUTURES_QUERY_REGEX = /^([A-Z0-9]{1,10})(1|=)$/;
const FUTURES_KEYWORD_REGEX =
  /\b(future|futures|e-mini|emini|micro|crude|wti|brent|natural gas|treasury|comex|nymex|cbot|cme|vix|euro fx)\b/i;

function makeFuturesSearchResult(
  symbol: string,
  root: string
): StockSearchResult {
  const known = KNOWN_FUTURES_CONTRACTS[root];
  return {
    symbol,
    name: known?.name ?? `${root} Continuous Futures`,
    exchange: known?.exchange ?? 'Futures',
    quoteType: 'FUTURE',
    assetType: 'stock',
  };
}

/**
 * Builds instant local continuous-futures search matches for TradingView (`ES1!`, `NQ1!`, `GC1!`, ...)
 * and Yahoo (`ES=F`, `GC=F`, ...) queries so autocomplete works immediately even before Yahoo responds
 * or if Yahoo's autocomplete endpoint expects `=F` or transiently errors.
 */
export function buildLocalFuturesSearchMatches(query: string): StockSearchResult[] {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];

  const upper = trimmed.toUpperCase();
  const matches: StockSearchResult[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: StockSearchResult) => {
    const key = item.symbol.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    matches.push(item);
  };

  // 1. Exact TradingView continuous futures (e.g. ES1!, nq1!, GC1!, BTC1!, or any valid {ROOT}1!)
  const tvMatch = TRADINGVIEW_FUTURES_REGEX.exec(upper);
  if (tvMatch) {
    const root = tvMatch[1];
    pushUnique(makeFuturesSearchResult(`${root}1!`, root));
    return matches;
  }

  // 2. Exact Yahoo Finance futures (e.g. ES=F, gc=f, CL=F)
  const yahooMatch = YAHOO_FUTURES_REGEX.exec(upper);
  if (yahooMatch) {
    const root = yahooMatch[1];
    pushUnique(makeFuturesSearchResult(`${root}=F`, root));
    return matches;
  }

  // 3. Partial futures suffix (e.g. ES1, NQ1, YM1, RTY1, ZB1, BTC1, ES=)
  const partialMatch = PARTIAL_FUTURES_QUERY_REGEX.exec(upper);
  if (partialMatch) {
    const [, rootPrefix, suffix] = partialMatch;
    const targetSuffix = suffix === '=' ? '=F' : '1!';
    const knownExact = KNOWN_FUTURES_CONTRACTS[rootPrefix];
    if (knownExact) {
      pushUnique(makeFuturesSearchResult(`${knownExact.root}${targetSuffix}`, knownExact.root));
    }
    for (const info of Object.values(KNOWN_FUTURES_CONTRACTS)) {
      if (info.root.startsWith(rootPrefix)) {
        pushUnique(makeFuturesSearchResult(`${info.root}${targetSuffix}`, info.root));
        if (matches.length >= 6) break;
      }
    }
    return matches;
  }

  // 4. Descriptive futures / commodity keyword queries (e.g. "gold futures", "crude oil", "e-mini")
  if (trimmed.length >= 3 && FUTURES_KEYWORD_REGEX.test(trimmed)) {
    const tokens = upper
      .replace(/FUTURES?/g, '')
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    for (const info of Object.values(KNOWN_FUTURES_CONTRACTS)) {
      const haystack = `${info.root} ${info.name} ${info.exchange}`.toUpperCase();
      if (tokens.length === 0 || tokens.every((tok) => haystack.includes(tok))) {
        pushUnique(makeFuturesSearchResult(`${info.root}1!`, info.root));
        if (matches.length >= 6) break;
      }
    }
  }

  return matches;
}

/**
 * Merges instant local futures matches with live Yahoo `/api/stocks/search` results,
 * preserving the user's preferred futures notation (`ES1!` or `ES=F`), upgrading
 * metadata with live Yahoo names/exchanges when available, and deduplicating by symbol.
 */
export function mergeStockAndFuturesResults(
  query: string,
  remoteResults: readonly StockSearchResult[]
): StockSearchResult[] {
  const trimmed = (query || '').trim();
  const localFutures = buildLocalFuturesSearchMatches(trimmed);
  if (localFutures.length === 0) {
    return [...remoteResults];
  }

  const remoteBySym = new Map<string, StockSearchResult>();
  for (const item of remoteResults) {
    if (!item?.symbol) continue;
    remoteBySym.set(item.symbol.toUpperCase(), item);
  }

  const merged: StockSearchResult[] = [];
  const seen = new Set<string>();
  const prioritizeLocal =
    isFuturesSymbol(trimmed) || PARTIAL_FUTURES_QUERY_REGEX.test(trimmed.toUpperCase());

  const pushItem = (item: StockSearchResult) => {
    const key = item.symbol.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(item);
  };

  const resolveLocalWithRemoteMeta = (local: StockSearchResult): StockSearchResult => {
    const remoteExact = remoteBySym.get(local.symbol.toUpperCase());
    if (remoteExact) {
      return {
        ...remoteExact,
        symbol: local.symbol,
        quoteType: 'FUTURE',
        assetType: 'stock',
      };
    }
    return local;
  };

  if (prioritizeLocal) {
    for (const local of localFutures) {
      pushItem(resolveLocalWithRemoteMeta(local));
    }
    for (const remote of remoteResults) {
      pushItem(remote);
    }
  } else {
    for (const remote of remoteResults) {
      pushItem(remote);
    }
    for (const local of localFutures) {
      pushItem(resolveLocalWithRemoteMeta(local));
    }
  }

  return merged;
}

export function isDexSymbol(symbol: string): boolean {
  return DEX_SYMBOL_REGEX.test(symbol);
}

export function isKrakenSymbol(symbol: string): boolean {
  return KRAKEN_SYMBOL_REGEX.test(symbol);
}

export function parseKrakenSymbol(symbol: string): ParsedKrakenSymbol | null {
  const match = KRAKEN_SYMBOL_REGEX.exec(symbol);
  if (!match) return null;
  const base = match[1];
  const quote = match[2] as 'USD' | QuoteAsset;
  return {
    pairId: `${base}-${quote}`,
    compact: `${base}${quote}`,
    base,
    quote,
  };
}

export function isKucoinSymbol(symbol: string): boolean {
  return KUCOIN_SYMBOL_REGEX.test(symbol);
}

export function parseKucoinSymbol(symbol: string): ParsedKucoinSymbol | null {
  const match = KUCOIN_SYMBOL_REGEX.exec(symbol);
  if (!match) return null;
  const base = match[1];
  const quote = match[2] as QuoteAsset;
  return {
    instId: `${base}-${quote}`,
    compact: `${base}${quote}`,
    base,
    quote,
  };
}

export function isOkxSymbol(symbol: string): boolean {
  return OKX_SYMBOL_REGEX.test(symbol);
}

export function parseOkxSymbol(symbol: string): ParsedOkxSymbol | null {
  const match = OKX_SYMBOL_REGEX.exec(symbol);
  if (!match) return null;
  const base = match[1];
  const quote = match[2] as QuoteAsset;
  return {
    instId: `${base}-${quote}`,
    base,
    quote,
  };
}

const KRAKEN_ASSET_ALIASES: Record<string, string> = {
  XBT: 'BTC',
  XXBT: 'BTC',
  XDG: 'DOGE',
  XXDG: 'DOGE',
  XETH: 'ETH',
  XXMR: 'XMR',
  XLTC: 'LTC',
  XXRP: 'XRP',
  XETC: 'ETC',
  XXLM: 'XLM',
  XZEC: 'ZEC',
  XMLN: 'MLN',
  XREP: 'REP',
  ZUSD: 'USD',
  ZEUR: 'EUR',
  ZGBP: 'GBP',
  ZJPY: 'JPY',
  ZCAD: 'CAD',
  ZAUD: 'AUD',
};

/**
 * Normalizes Kraken legacy asset codes (e.g. `XXBT` -> `BTC`, `XXMR` -> `XMR`,
 * `ZUSD` -> `USD`, `XDG` -> `DOGE`) into standard ticker symbols.
 */
export function normalizeKrakenAssetCode(raw: string): string {
  const upper = (raw || '').trim().toUpperCase();
  if (!upper) return '';
  if (KRAKEN_ASSET_ALIASES[upper]) return KRAKEN_ASSET_ALIASES[upper];
  if (upper.length === 4 && (upper.startsWith('X') || upper.startsWith('Z'))) {
    const stripped = upper.slice(1);
    return KRAKEN_ASSET_ALIASES[stripped] ?? stripped;
  }
  return upper;
}

/**
 * Returns true when a user explicitly searches for a blockchain contract address
 * (EVM 0x... or Solana Base58 mint/pool) or explicitly targets a DEX pair (`DEX:` / `ca:`).
 */
export function isExplicitDexOrAddressQuery(query: string): boolean {
  const trimmed = (query || '').trim();
  if (!trimmed) return false;
  if (/^0x[a-fA-F0-9]{40}$/.test(trimmed)) return true;
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed)) return true;
  if (/^(dex|ca):/i.test(trimmed)) return true;
  return false;
}

/**
 * Normalizes Binance spot pairs, including slash-formatted pairs like
 * `HYPE/USDT` -> `HYPEUSDT`, `BTC/EUR` -> `BTCEUR`, `ETH/USDC` -> `ETHUSDC`,
 * `HYPE/USD` -> `HYPEUSDT`, and `XBT/USD` -> `BTCUSDT`.
 * Returns null for non-Binance symbols (DEX, Kraken, KuCoin, OKX, stocks, ETFs, futures).
 */
export function normalizeBinanceSymbol(symbol: string): string | null {
  if (typeof symbol !== 'string') return null;
  const trimmed = symbol.trim();
  if (
    !trimmed ||
    trimmed.startsWith('RATIO:') ||
    trimmed.startsWith('DEX:') ||
    trimmed.startsWith('KRAKEN:') ||
    trimmed.startsWith('KUCOIN:') ||
    trimmed.startsWith('OKX:')
  ) {
    return null;
  }
  const upper = trimmed.toUpperCase();
  if (upper.includes('/')) {
    const parts = upper.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const base = parts[0] === 'XBT' ? 'BTC' : parts[0];
    const quote = parts[1] === 'USD' ? 'USDT' : parts[1];
    const compact = `${base}${quote}`;
    return BINANCE_SYMBOL_REGEX.test(compact) ? compact : null;
  }
  return BINANCE_SYMBOL_REGEX.test(upper) ? upper : null;
}

export function isBinanceSymbol(symbol: string): boolean {
  return (
    !symbol.startsWith('RATIO:') &&
    !symbol.startsWith('DEX:') &&
    !symbol.startsWith('KRAKEN:') &&
    !symbol.startsWith('KUCOIN:') &&
    !symbol.startsWith('OKX:') &&
    BINANCE_SYMBOL_REGEX.test(symbol)
  );
}

export function isStockSymbol(symbol: string): boolean {
  if (
    typeof symbol !== 'string' ||
    !symbol ||
    symbol.startsWith('RATIO:') ||
    symbol.startsWith('DEX:') ||
    symbol.startsWith('KRAKEN:') ||
    symbol.startsWith('KUCOIN:') ||
    symbol.startsWith('OKX:')
  ) {
    return false;
  }
  if (BINANCE_SYMBOL_REGEX.test(symbol) || normalizeBinanceSymbol(symbol) !== null) return false;
  return STOCK_SYMBOL_REGEX.test(symbol) || isFuturesSymbol(symbol);
}

export function getAssetType(symbol: string): AssetType {
  return isStockSymbol(symbol) ? 'stock' : 'crypto';
}

export function getSymbolSourceLabel(
  symbol: string
): 'Binance' | 'Kraken Spot' | 'KuCoin Spot' | 'OKX' | 'DEX' | 'Stock' | 'Futures' | 'Ratio' {
  if (symbol.startsWith('RATIO:')) return 'Ratio';
  if (isKrakenSymbol(symbol)) return 'Kraken Spot';
  if (isKucoinSymbol(symbol)) return 'KuCoin Spot';
  if (isOkxSymbol(symbol)) return 'OKX';
  if (isDexSymbol(symbol)) return 'DEX';
  if (isFuturesSymbol(symbol)) return 'Futures';
  if (isStockSymbol(symbol)) return 'Stock';
  return 'Binance';
}

export function getSymbolVenueLabel(
  symbol: string
): 'Binance' | 'Kraken Spot' | 'KuCoin Spot' | 'OKX' | 'DEX' | 'Yahoo' | 'Ratio' {
  if (symbol.startsWith('RATIO:')) return 'Ratio';
  if (isKrakenSymbol(symbol)) return 'Kraken Spot';
  if (isKucoinSymbol(symbol)) return 'KuCoin Spot';
  if (isOkxSymbol(symbol)) return 'OKX';
  if (isDexSymbol(symbol)) return 'DEX';
  if (isStockSymbol(symbol)) return 'Yahoo';
  return 'Binance';
}

const CRYPTO_QUOTE_SUFFIXES = ['USDT', 'USDC', 'EUR', 'BTC', 'BNB', 'USD'] as const;

export function extractBaseTicker(symbol: string, assetType?: AssetType): string {
  const trimmed = (symbol || '').trim();
  if (!trimmed) return '?';

  const dex = parseDexSymbol(trimmed);
  if (dex) return dex.ticker.toUpperCase();

  const kraken = parseKrakenSymbol(trimmed);
  if (kraken) return kraken.base.toUpperCase();

  const kucoin = parseKucoinSymbol(trimmed);
  if (kucoin) return kucoin.base.toUpperCase();

  const okx = parseOkxSymbol(trimmed);
  if (okx) return okx.base.toUpperCase();

  const upper = trimmed.toUpperCase();
  const futuresRoot = getFuturesRoot(upper);
  if (futuresRoot) return futuresRoot;

  const resolvedType = assetType ?? getAssetType(upper);
  if (resolvedType === 'stock') {
    const cleanStock = upper.replace(/^\^/, '').split('.')[0];
    return cleanStock || upper;
  }

  // Handle slash or hyphen formatted crypto pairs (e.g. BTC/USD, LIT-USDT)
  if (upper.includes('/')) {
    return upper.split('/')[0] || upper;
  }
  if (upper.includes('-')) {
    return upper.split('-')[0] || upper;
  }

  for (const suffix of CRYPTO_QUOTE_SUFFIXES) {
    if (upper.endsWith(suffix) && upper.length > suffix.length) {
      return upper.slice(0, -suffix.length);
    }
  }
  return upper;
}

export function intervalToOkxBar(interval: TimeframeInterval): string {
  switch (interval) {
    case '1m':
      return '1m';
    case '5m':
      return '5m';
    case '15m':
      return '15m';
    case '1h':
      return '1H';
    case '4h':
      return '4H';
    case '1d':
      return '1Dutc';
    case '1w':
      return '1Wutc';
    case '1M':
      return '1Mutc';
    default:
      return '1H';
  }
}

export function normalizeOkxCandles(rows: unknown[]): OhlcBar[] {
  const bars: OhlcBar[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const timestamp = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);

    if (
      !Number.isFinite(timestamp) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }

    bars.push({
      timestamp: Math.trunc(timestamp),
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }

  bars.sort((a, b) => a.timestamp - b.timestamp);
  const deduped: OhlcBar[] = [];
  for (const bar of bars) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timestamp === bar.timestamp) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

export function intervalToKrakenMinutes(interval: TimeframeInterval): number {
  switch (interval) {
    case '1m':
      return 1;
    case '5m':
      return 5;
    case '15m':
      return 15;
    case '1h':
      return 60;
    case '4h':
      return 240;
    case '1d':
      return 1440;
    case '1w':
      return 10080;
    case '1M':
      return 10080; // Kraken max native interval is 15d (21600); fetch weekly/daily and aggregate to UTC months
    default:
      return 60;
  }
}

export function intervalToKucoinType(interval: TimeframeInterval): string {
  switch (interval) {
    case '1m':
      return '1min';
    case '5m':
      return '5min';
    case '15m':
      return '15min';
    case '1h':
      return '1hour';
    case '4h':
      return '4hour';
    case '1d':
      return '1day';
    case '1w':
      return '1week';
    case '1M':
      return '1month';
    default:
      return '1hour';
  }
}

/**
 * Normalizes Kraken `/0/public/OHLC` rows:
 * `[timeSec, open, high, low, close, vwap, volume, count]`
 */
export function normalizeKrakenOhlc(rows: unknown[]): OhlcBar[] {
  const bars: OhlcBar[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const tsSec = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[6]);

    if (
      !Number.isFinite(tsSec) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }

    bars.push({
      timestamp: Math.trunc(tsSec) * 1000,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }

  bars.sort((a, b) => a.timestamp - b.timestamp);
  const deduped: OhlcBar[] = [];
  for (const bar of bars) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timestamp === bar.timestamp) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

/**
 * Normalizes KuCoin `/api/v1/market/candles` rows (returned newest-first):
 * `[timeSec, open, close, high, low, volume, turnover]`
 */
export function normalizeKucoinCandles(rows: unknown[]): OhlcBar[] {
  const bars: OhlcBar[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const tsSec = Number(row[0]);
    const open = Number(row[1]);
    const close = Number(row[2]);
    const high = Number(row[3]);
    const low = Number(row[4]);
    const volume = Number(row[5]);

    if (
      !Number.isFinite(tsSec) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }

    bars.push({
      timestamp: Math.trunc(tsSec) * 1000,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }

  bars.sort((a, b) => a.timestamp - b.timestamp);
  const deduped: OhlcBar[] = [];
  for (const bar of bars) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timestamp === bar.timestamp) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

export function getDefaultCurrencyForSymbol(symbol: string, quoteCurrency?: string): string {
  if (quoteCurrency && /^[A-Z]{3,6}$/.test(quoteCurrency.trim().toUpperCase())) {
    return quoteCurrency.trim().toUpperCase();
  }
  if (isDexSymbol(symbol)) return 'USD';
  const kraken = parseKrakenSymbol(symbol);
  if (kraken) return kraken.quote === 'EUR' ? 'EUR' : 'USD';
  const kucoin = parseKucoinSymbol(symbol);
  if (kucoin) return kucoin.quote === 'EUR' ? 'EUR' : 'USD';
  const okx = parseOkxSymbol(symbol);
  if (okx) return okx.quote === 'EUR' ? 'EUR' : 'USD';
  if (symbol.endsWith('EUR')) return 'EUR';
  if (symbol.endsWith('USDT') || symbol.endsWith('USDC')) return 'USD';
  if (/\.(AS|DE|PA|MI|MC|BR|VI|HE|LS|F)$/.test(symbol)) return 'EUR';
  if (symbol.endsWith('.L')) return 'GBP';
  if (symbol.endsWith('.SW')) return 'CHF';
  if (symbol.endsWith('.TO')) return 'CAD';
  if (symbol.endsWith('.AX')) return 'AUD';
  if (symbol.endsWith('.T')) return 'JPY';
  return 'USD';
}

export function parseDexSymbol(symbol: string): ParsedDexSymbol | null {
  const match = DEX_SYMBOL_REGEX.exec(symbol);
  if (!match) return null;
  const network = match[1] as ParsedDexSymbol['network'];
  const ticker = match[2];
  const poolAddress = match[3];
  return {
    network,
    ticker,
    poolAddress,
    chainLabel: DEX_NETWORK_LABELS[network] ?? network.toUpperCase(),
  };
}

export function formatSymbolDisplay(symbol: string): string {
  if (typeof symbol !== 'string' || !symbol) return '';
  if (symbol.startsWith('RATIO:')) {
    const rest = symbol.slice(6);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      const a = rest.slice(0, slashIdx);
      const b = rest.slice(slashIdx + 1);
      return `${formatSymbolDisplay(a)} / ${formatSymbolDisplay(b)}`;
    }
  }
  const dex = parseDexSymbol(symbol);
  if (dex) return `${dex.ticker}/USD`;
  const kraken = parseKrakenSymbol(symbol);
  if (kraken) return kraken.compact;
  const kucoin = parseKucoinSymbol(symbol);
  if (kucoin) return kucoin.compact;
  const okx = parseOkxSymbol(symbol);
  if (okx) return okx.instId;
  return symbol;
}

export function getSymbolChainBadge(symbol: string): string | null {
  const dex = parseDexSymbol(symbol);
  return dex ? dex.chainLabel : null;
}

export function shortenAddress(address: string | undefined): string {
  if (!address) return '';
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function normalizeGeckoTerminalOhlcv(rows: unknown[]): OhlcBar[] {
  const bars: OhlcBar[] = [];

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const tsSec = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);

    if (
      !Number.isFinite(tsSec) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }

    bars.push({
      timestamp: Math.trunc(tsSec) * 1000,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }

  bars.sort((a, b) => a.timestamp - b.timestamp);

  const deduped: OhlcBar[] = [];
  for (const bar of bars) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timestamp === bar.timestamp) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

export function aggregateDailyToWeeklyBars(dailyBars: OhlcBar[]): OhlcBar[] {
  if (dailyBars.length === 0) return [];
  const sorted = [...dailyBars].sort((a, b) => a.timestamp - b.timestamp);
  const buckets = new Map<number, OhlcBar>();

  for (const bar of sorted) {
    const d = new Date(bar.timestamp);
    const day = d.getUTCDay(); // 0=Sun..6=Sat
    const diffToMonday = (day + 6) % 7;
    const weekStart = Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate() - diffToMonday
    );

    const existing = buckets.get(weekStart);
    if (!existing) {
      buckets.set(weekStart, {
        timestamp: weekStart,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

export function aggregateDailyToMonthlyBars(dailyBars: OhlcBar[]): OhlcBar[] {
  if (dailyBars.length === 0) return [];
  const sorted = [...dailyBars].sort((a, b) => a.timestamp - b.timestamp);
  const buckets = new Map<number, OhlcBar>();

  for (const bar of sorted) {
    const d = new Date(bar.timestamp);
    const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const existing = buckets.get(monthStart);
    if (!existing) {
      buckets.set(monthStart, {
        timestamp: monthStart,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

export function computeAutoFitBarSpace(paneWidth: number, barCount: number): number {
  const safeWidth = Number.isFinite(paneWidth) && paneWidth > 0 ? paneWidth : 800;
  const safeCount = Number.isFinite(barCount) && barCount > 0 ? Math.trunc(barCount) : 0;

  if (safeCount > 0 && safeCount < 90) {
    return Math.min(44, Math.max(8, Math.floor((safeWidth - 80) / Math.max(safeCount, 1))));
  }
  return Math.max(8, Math.floor(safeWidth / 120));
}

export function inferPricePrecision(price: number): number {
  if (!Number.isFinite(price) || price === 0) return 2;
  const abs = Math.abs(price);
  if (abs >= 1000) return 2;
  if (abs >= 10) return 3;
  if (abs >= 0.1) return 4;
  if (abs >= 0.001) return 6;
  return 8;
}

export function formatPrice(price: number | undefined, precision?: number): string {
  if (price === undefined || !Number.isFinite(price)) return '—';
  const dec =
    precision !== undefined ? Math.max(0, Math.min(8, precision)) : inferPricePrecision(price);
  return price.toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

export function formatPercent(pct: number | undefined): string {
  if (pct === undefined || !Number.isFinite(pct)) return '—';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export function aggregateHourlyTo4hBars(hourlyBars: OhlcBar[]): OhlcBar[] {
  if (hourlyBars.length === 0) return [];
  const sorted = [...hourlyBars].sort((a, b) => a.timestamp - b.timestamp);
  const buckets = new Map<number, OhlcBar>();
  const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

  for (const bar of sorted) {
    const bucketStart = Math.floor(bar.timestamp / FOUR_HOURS_MS) * FOUR_HOURS_MS;
    const existing = buckets.get(bucketStart);
    if (!existing) {
      buckets.set(bucketStart, {
        timestamp: bucketStart,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

export function formatVolume(vol: number | undefined): string {
  if (vol === undefined || !Number.isFinite(vol)) return '—';
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(2)}K`;
  return vol.toFixed(2);
}

export function getCurrencySymbol(currency?: string): string {
  switch ((currency ?? 'USD').toUpperCase()) {
    case 'EUR':
      return '€';
    case 'GBP':
      return '£';
    case 'JPY':
      return '¥';
    case 'CHF':
      return 'CHF ';
    case 'CAD':
      return 'CA$';
    case 'AUD':
      return 'A$';
    default:
      return '$';
  }
}

export function formatCurrencyAmount(
  amount: number | undefined,
  currency = 'USD',
  precision = 2,
  showSign = false
): string {
  if (amount === undefined || !Number.isFinite(amount)) return '—';
  const sign = amount < 0 ? '-' : showSign && amount > 0 ? '+' : '';
  const sym = getCurrencySymbol(currency);
  const absFormatted = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
  return `${sign}${sym}${absFormatted}`;
}
