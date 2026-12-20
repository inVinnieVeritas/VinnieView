import {
  MAX_BRIEF_PORTFOLIO_ITEMS,
  MAX_BRIEF_WATCHLIST_ITEMS,
} from './firestoreRest.ts';
import { extractVerifiedBulkBinanceFallbackPrice } from './alertsCron.ts';
import {
  DEX_SYMBOL_REGEX,
  KRAKEN_SYMBOL_REGEX,
  KUCOIN_SYMBOL_REGEX,
  OKX_SYMBOL_REGEX,
  TRADINGVIEW_FUTURES_REGEX,
  fetchJsonWithTimeout,
  normalizeBinanceSymbolServer,
  toYahooFinanceSymbol,
} from './spotChecks.ts';
import type { TimeframeInterval } from '../src/types/trading.ts';
import {
  resolveServerAlertSource,
  type CronAlertTimeframe,
} from '../src/utils/cronAlerts.ts';
import {
  computeUtcDailyChange,
  extractTodayUtcDayOpen,
  getUtcDayKey,
} from '../src/utils/market.ts';
import type { BriefPortfolioHoldingInput } from '../src/utils/marketBrief.ts';
import { alignAndBuildRatioBars, parseRatioSymbol } from '../src/utils/ratio.ts';

// ============================================================================
// Constants, Venue Maps & Symbol Patterns
// ============================================================================

export const PAIRS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
export const LATEST_KLINES_CACHE_TTL_MS = 10 * 1000; // 10 seconds
export const HISTORY_KLINES_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes for historical pages
export const BINANCE_BASE_URL = 'https://data-api.binance.vision/api/v3';
export const BINANCE_TICKERS_CACHE_TTL_MS = 20 * 1000; // 20 seconds
export const OKX_BASE_URL = 'https://www.okx.com/api/v5';
export const OKX_TICKERS_CACHE_TTL_MS = 20 * 1000; // 20 seconds
export const OKX_LATEST_KLINES_CACHE_TTL_MS = 8 * 1000; // 8 seconds
export const OKX_INST_ID_REGEX = /^[A-Z0-9]{1,20}-(USDT|USDC|EUR)$/;
export const KRAKEN_BASE_URL = 'https://api.kraken.com/0/public';
export const KRAKEN_TICKERS_CACHE_TTL_MS = 20 * 1000; // 20 seconds
export const KRAKEN_LATEST_KLINES_CACHE_TTL_MS = 10 * 1000; // 10 seconds
export const KRAKEN_PAIR_ID_REGEX = /^[A-Z0-9]{1,20}-(USD|USDT|USDC|EUR)$/;
export const KRAKEN_ALLOWED_QUOTES = new Set(['USD', 'USDT', 'USDC', 'EUR']);
export const KUCOIN_BASE_URL = 'https://api.kucoin.com/api/v1';
export const KUCOIN_TICKERS_CACHE_TTL_MS = 20 * 1000; // 20 seconds
export const KUCOIN_LATEST_KLINES_CACHE_TTL_MS = 10 * 1000; // 10 seconds
export const KUCOIN_INST_ID_REGEX = /^[A-Z0-9]{1,20}-(USDT|USDC|EUR)$/;
export const DEXSCREENER_BASE_URL = 'https://api.dexscreener.com/latest/dex';
export const DEX_SEARCH_MIN_LIQUIDITY_USD = 50_000;
export const GECKOTERMINAL_BASE_URL = 'https://api.geckoterminal.com/api/v2';
export const DEX_SEARCH_CACHE_TTL_MS = 30 * 1000; // 30 seconds
export const DEX_QUOTE_CACHE_TTL_MS = 5 * 1000; // 5 seconds
export const DEX_LATEST_KLINES_CACHE_TTL_MS = 15 * 1000; // 15 seconds
export const YAHOO_SEARCH_URL = 'https://query1.finance.yahoo.com/v1/finance/search';
export const YAHOO_CHART_BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart';
export const YAHOO_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
export const STOCK_SEARCH_CACHE_TTL_MS = 60 * 1000; // 60 seconds
export const STOCK_QUOTE_CACHE_TTL_MS = 15 * 1000; // 15 seconds
export const STOCK_LATEST_KLINES_CACHE_TTL_MS = 20 * 1000; // 20 seconds
export const BINANCE_TRADING_DAY_CACHE_TTL_MS = 10 * 1000; // 10 seconds
export const BINANCE_CATALOG_TRADING_DAY_TTL_MS = 60 * 1000; // 60 seconds
export const UTC_DAY_OPEN_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (always invalidated on new UTC date)
export const MAX_DEX_QUOTE_CACHE_ENTRIES = 500;
export const MAX_KLINES_CACHE_ENTRIES = 240;

export const ALLOWED_QUOTES = new Set(['USDT', 'USDC', 'EUR']);
export const ALLOWED_INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M']);
export const CURRENCY_CODE_REGEX = /^[A-Z]{3,6}$/;
export const ALERT_SYMBOL_FALLBACK_REGEX = /^[a-zA-Z0-9._/\-^=!$]{1,32}$/;

export const OKX_BAR_MAP: Record<string, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1H',
  '1H': '1H',
  '4h': '4H',
  '4H': '4H',
  '1d': '1Dutc',
  '1D': '1Dutc',
  '1Dutc': '1Dutc',
  '1w': '1Wutc',
  '1W': '1Wutc',
  '1Wutc': '1Wutc',
  '1M': '1Mutc',
  '1Mutc': '1Mutc',
};

export const KRAKEN_INTERVAL_MAP: Record<string, { minutes: number; aggregateMonthly: boolean }> = {
  '1m': { minutes: 1, aggregateMonthly: false },
  '5m': { minutes: 5, aggregateMonthly: false },
  '15m': { minutes: 15, aggregateMonthly: false },
  '1h': { minutes: 60, aggregateMonthly: false },
  '4h': { minutes: 240, aggregateMonthly: false },
  '1d': { minutes: 1440, aggregateMonthly: false },
  '1D': { minutes: 1440, aggregateMonthly: false },
  '1w': { minutes: 10080, aggregateMonthly: false },
  '1W': { minutes: 10080, aggregateMonthly: false },
  '1M': { minutes: 10080, aggregateMonthly: true },
};

export const KUCOIN_INTERVAL_MAP: Record<string, string> = {
  '1m': '1min',
  '1min': '1min',
  '5m': '5min',
  '5min': '5min',
  '15m': '15min',
  '15min': '15min',
  '1h': '1hour',
  '1hour': '1hour',
  '4h': '4hour',
  '4hour': '4hour',
  '1d': '1day',
  '1D': '1day',
  '1day': '1day',
  '1w': '1week',
  '1W': '1week',
  '1week': '1week',
  '1M': '1month',
  '1month': '1month',
};

export const ALLOWED_STOCK_QUOTE_TYPES = new Set([
  'EQUITY',
  'ETF',
  'INDEX',
  'MUTUALFUND',
  'FUTURE',
]);
export const STOCK_SYMBOL_REGEX = /^[A-Z0-9^][A-Z0-9.\-^]{0,19}$/;
export const YAHOO_FUTURES_REGEX = /^([A-Z0-9]{1,10})=F$/;

export const KNOWN_FUTURES_METADATA: Record<string, { name: string; exchange: string }> = {
  ES: { name: 'E-Mini S&P 500 Futures', exchange: 'CME' },
  NQ: { name: 'E-Mini Nasdaq-100 Futures', exchange: 'CME' },
  YM: { name: 'Mini Dow Jones Futures', exchange: 'CBOT' },
  RTY: { name: 'E-Mini Russell 2000 Futures', exchange: 'CME' },
  MES: { name: 'Micro E-Mini S&P 500 Futures', exchange: 'CME' },
  MNQ: { name: 'Micro E-Mini Nasdaq-100 Futures', exchange: 'CME' },
  MYM: { name: 'Micro E-Mini Dow Futures', exchange: 'CBOT' },
  M2K: { name: 'Micro E-Mini Russell 2000 Futures', exchange: 'CME' },
  GC: { name: 'Gold Futures', exchange: 'COMEX' },
  SI: { name: 'Silver Futures', exchange: 'COMEX' },
  HG: { name: 'Copper Futures', exchange: 'COMEX' },
  PL: { name: 'Platinum Futures', exchange: 'NYMEX' },
  PA: { name: 'Palladium Futures', exchange: 'NYMEX' },
  CL: { name: 'WTI Crude Oil Futures', exchange: 'NYMEX' },
  BZ: { name: 'Brent Crude Oil Futures', exchange: 'NYMEX' },
  NG: { name: 'Natural Gas Futures', exchange: 'NYMEX' },
  RB: { name: 'RBOB Gasoline Futures', exchange: 'NYMEX' },
  HO: { name: 'Heating Oil Futures', exchange: 'NYMEX' },
  ZB: { name: '30-Year U.S. Treasury Bond Futures', exchange: 'CBOT' },
  ZN: { name: '10-Year U.S. Treasury Note Futures', exchange: 'CBOT' },
  ZF: { name: '5-Year U.S. Treasury Note Futures', exchange: 'CBOT' },
  ZT: { name: '2-Year U.S. Treasury Note Futures', exchange: 'CBOT' },
  ZC: { name: 'Corn Futures', exchange: 'CBOT' },
  ZW: { name: 'Wheat Futures', exchange: 'CBOT' },
  ZS: { name: 'Soybean Futures', exchange: 'CBOT' },
  '6E': { name: 'Euro FX Futures', exchange: 'CME' },
  '6J': { name: 'Japanese Yen Futures', exchange: 'CME' },
  '6B': { name: 'British Pound Futures', exchange: 'CME' },
  '6A': { name: 'Australian Dollar Futures', exchange: 'CME' },
  '6C': { name: 'Canadian Dollar Futures', exchange: 'CME' },
  '6S': { name: 'Swiss Franc Futures', exchange: 'CME' },
  DX: { name: 'US Dollar Index Futures', exchange: 'ICE' },
  BTC: { name: 'CME Bitcoin Futures', exchange: 'CME' },
  ETH: { name: 'CME Ether Futures', exchange: 'CME' },
  VX: { name: 'Cboe VIX Futures', exchange: 'CFE' },
};

export const DEFAULT_PRIORITY = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'LINKUSDT',
  'BTCEUR',
];
export const DEFAULT_KRAKEN_PRIORITY = [
  'KRAKEN:XMR-USD',
  'KRAKEN:XMR-USDT',
  'KRAKEN:XMR-EUR',
  'KRAKEN:BTC-USD',
  'KRAKEN:ETH-USD',
  'KRAKEN:SOL-USD',
];
export const DEFAULT_KUCOIN_PRIORITY = [
  'KUCOIN:XMR-USDT',
  'KUCOIN:BTC-USDT',
  'KUCOIN:ETH-USDT',
  'KUCOIN:SOL-USDT',
  'KUCOIN:XMR-USDC',
  'KUCOIN:HYPE-USDT',
];
export const DEFAULT_OKX_PRIORITY = [
  'OKX:LIT-USDT',
  'OKX:BTC-USDT',
  'OKX:ETH-USDT',
  'OKX:SOL-USDT',
  'OKX:HYPE-USDT',
  'OKX:SUI-USDT',
];

export type DexNetwork =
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

export const DEFAULT_EVM_NETWORKS: DexNetwork[] = ['eth', 'base', 'arbitrum', 'bsc'];

export const DEX_NETWORK_CONFIG: Record<
  DexNetwork,
  { label: string; gtSlug: string; dsChain: string }
> = {
  solana: { label: 'SOL', gtSlug: 'solana', dsChain: 'solana' },
  eth: { label: 'ETH', gtSlug: 'eth', dsChain: 'ethereum' },
  base: { label: 'BASE', gtSlug: 'base', dsChain: 'base' },
  arbitrum: { label: 'ARB', gtSlug: 'arbitrum', dsChain: 'arbitrum' },
  bsc: { label: 'BSC', gtSlug: 'bsc', dsChain: 'bsc' },
  polygon: { label: 'POL', gtSlug: 'polygon_pos', dsChain: 'polygon' },
  avax: { label: 'AVAX', gtSlug: 'avax', dsChain: 'avalanche' },
  optimism: { label: 'OP', gtSlug: 'optimism', dsChain: 'optimism' },
  sui: { label: 'SUI', gtSlug: 'sui-network', dsChain: 'sui' },
  ton: { label: 'TON', gtSlug: 'ton', dsChain: 'ton' },
};

export const DS_CHAIN_TO_NETWORK = new Map<string, DexNetwork>(
  Object.entries(DEX_NETWORK_CONFIG).map(([net, cfg]) => [cfg.dsChain, net as DexNetwork])
);

export const KRAKEN_ASSET_ALIASES_SERVER: Record<string, string> = {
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

// ============================================================================
// Shared Market Data Types
// ============================================================================

export interface MarketPairRecord {
  symbol: string;
  base: string;
  quote: 'USDT' | 'USDC' | 'EUR' | 'USD';
  pricePrecision: number;
  volumePrecision: number;
  source?: 'binance' | 'kraken' | 'kucoin' | 'okx' | 'dex';
  instId?: string;
  exchange?: string;
  name?: string;
  network?: DexNetwork;
  chainLabel?: string;
  dexId?: string;
  tokenAddress?: string;
  poolAddress?: string;
  liquidityUsd?: number;
  volume24hUsd?: number;
  priceUsd?: number;
  change24h?: number;
  utcDayOpen?: number;
  utcDayKey?: string;
  high24h?: number;
  low24h?: number;
  logoUrl?: string;
}

export interface OhlcBarRecord {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface DexQuoteRecord {
  symbol: string;
  price: number;
  changePct: number;
  priceChange?: number;
  utcDayOpen?: number;
  utcDayKey?: string;
  volume24h?: number;
  updatedAt: number;
}

export interface BinanceFilterRaw {
  filterType?: string;
  tickSize?: string;
  stepSize?: string;
}

export interface BinanceSymbolRaw {
  symbol?: string;
  status?: string;
  baseAsset?: string;
  quoteAsset?: string;
  isSpotTradingAllowed?: boolean;
  filters?: BinanceFilterRaw[];
}

export interface DexScreenerPairRaw {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  quoteToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  priceChange?: { h24?: number };
  volume?: { h24?: number };
  liquidity?: { usd?: number };
  info?: { imageUrl?: string };
}

export interface StockSearchItem {
  symbol: string;
  name: string;
  exchange: string;
  quoteType: string;
  assetType: 'stock';
}

export interface StockQuoteRecord {
  symbol: string;
  price: number;
  previousClose: number;
  changePct: number;
  currency: string;
  name?: string;
  exchange?: string;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
  updatedAt: number;
}

export interface YahooSearchQuoteRaw {
  symbol?: string;
  shortname?: string;
  longname?: string;
  exchDisp?: string;
  exchange?: string;
  quoteType?: string;
}

export interface YahooChartResponseRaw {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        currency?: string;
        shortName?: string;
        longName?: string;
        exchangeName?: string;
        regularMarketPrice?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        firstTradeDate?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
    error?: { code?: string; description?: string } | null;
  };
}

export interface OkxInstrumentRaw {
  instId?: string;
  baseCcy?: string;
  quoteCcy?: string;
  state?: string;
  tickSz?: string;
  lotSz?: string;
}

export interface OkxTickerRaw {
  instId?: string;
  last?: string;
  sodUtc0?: string;
  open24h?: string;
  high24h?: string;
  low24h?: string;
  vol24h?: string;
  volCcy24h?: string;
}

export interface GeckoIncludedItemRaw {
  id?: string;
  type?: string;
  attributes?: {
    address?: string;
    name?: string;
    symbol?: string;
    image_url?: string;
  };
}

export interface GeckoPoolItemRaw {
  id?: string;
  attributes?: {
    address?: string;
    name?: string;
    base_token_price_usd?: string;
    quote_token_price_usd?: string;
    reserve_in_usd?: string;
    volume_usd?: { h24?: string };
    price_change_percentage?: { h24?: string };
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

export interface TickerSnapshot {
  price: number;
  change24h: number;
  priceChange?: number;
  utcDayOpen?: number;
  utcDayKey?: string;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
}

export interface KrakenPairMeta {
  pair: MarketPairRecord;
  upstreamKey: string;
  altname: string;
}

export interface BinanceTradingDayRaw {
  symbol?: string;
  priceChange?: string;
  priceChangePercent?: string;
  openPrice?: string;
  highPrice?: string;
  lowPrice?: string;
  lastPrice?: string;
  volume?: string;
  openTime?: number;
}

export interface KrakenAssetPairRaw {
  altname?: string;
  wsname?: string;
  base?: string;
  quote?: string;
  status?: string;
  pair_decimals?: number;
  lot_decimals?: number;
}

export interface KrakenTickerRaw {
  c?: [string, string];
  o?: string;
  h?: [string, string];
  l?: [string, string];
  v?: [string, string];
  p?: [string, string];
}

export interface KucoinSymbolRaw {
  symbol?: string;
  baseCurrency?: string;
  quoteCurrency?: string;
  enableTrading?: boolean;
  priceIncrement?: string;
  baseIncrement?: string;
}

export interface KucoinTickerRaw {
  symbol?: string;
  last?: string;
  changeRate?: string;
  high?: string;
  low?: string;
  vol?: string;
  volValue?: string;
}

export interface CachedKlinesEntry {
  bars: OhlcBarRecord[];
  pricePrecision: number;
  volumePrecision: number;
  currency?: string;
  hasMore?: boolean;
  cachedAt: number;
  ttl: number;
}

export interface MarketDataServiceOptions {
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  sleepMs?: (ms: number) => Promise<void>;
}

export interface FetchLatestAlertPricesDeps {
  fetchRatioQuotes?: (
    symbols: string[]
  ) => Promise<Record<string, { price?: number } | null | undefined>>;
}

export interface FetchAlertTimeframeBarsDeps {
  fetchRatioLegBars?: (
    legSymbol: string,
    interval: TimeframeInterval
  ) => Promise<{ bars: OhlcBarRecord[] }>;
  enqueueDexFetch?: <T>(task: () => Promise<T>) => Promise<T>;
}

// ============================================================================
// Pure Validators, Sanitizers, Normalizers & OHLC Aggregators
// ============================================================================

export function isYahooInstrumentSymbol(symbol: string): boolean {
  return (
    STOCK_SYMBOL_REGEX.test(symbol) ||
    TRADINGVIEW_FUTURES_REGEX.test(symbol) ||
    YAHOO_FUTURES_REGEX.test(symbol)
  );
}

export function getFuturesRootServer(symbol: string): string | null {
  const upper = symbol.trim().toUpperCase();
  const tvMatch = TRADINGVIEW_FUTURES_REGEX.exec(upper);
  if (tvMatch) return tvMatch[1];
  const yahooMatch = YAHOO_FUTURES_REGEX.exec(upper);
  if (yahooMatch) return yahooMatch[1];
  return null;
}

export function isValidServerAlertSymbol(symbol: string): boolean {
  const trimmed = symbol.trim();
  if (!trimmed || trimmed.length > 110) return false;
  if (DEX_SYMBOL_REGEX.test(trimmed)) return true;
  const upper = trimmed.toUpperCase();
  if (KRAKEN_SYMBOL_REGEX.test(upper)) return true;
  if (KUCOIN_SYMBOL_REGEX.test(upper)) return true;
  if (OKX_SYMBOL_REGEX.test(upper)) return true;
  if (normalizeBinanceSymbolServer(upper) !== null) return true;
  if (isYahooInstrumentSymbol(upper)) return true;
  return ALERT_SYMBOL_FALLBACK_REGEX.test(trimmed);
}

export function sanitizeBriefWatchlistServer(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const rawSym = typeof item === 'string' ? item.trim() : '';
    if (!rawSym || !isValidServerAlertSymbol(rawSym)) continue;
    if (seen.has(rawSym)) continue;
    seen.add(rawSym);
    out.push(rawSym);
    if (out.length >= MAX_BRIEF_WATCHLIST_ITEMS) break;
  }
  return out;
}

export function sanitizeBriefPortfolioServer(raw: unknown): BriefPortfolioHoldingInput[] {
  if (!Array.isArray(raw)) return [];
  const out: BriefPortfolioHoldingInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim() : '';
    if (!symbol || !isValidServerAlertSymbol(symbol)) continue;
    const quantity = Number(obj.quantity);
    const avgBuyPrice = Number(obj.avgBuyPrice);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    if (!Number.isFinite(avgBuyPrice) || avgBuyPrice < 0) continue;
    const assetType: 'crypto' | 'stock' = obj.assetType === 'stock' ? 'stock' : 'crypto';
    const rawCurrency =
      typeof obj.currency === 'string' ? obj.currency.trim().toUpperCase() : 'USD';
    const currency = CURRENCY_CODE_REGEX.test(rawCurrency) ? rawCurrency : 'USD';
    out.push({
      symbol,
      assetType,
      quantity,
      avgBuyPrice,
      currency,
    });
    if (out.length >= MAX_BRIEF_PORTFOLIO_ITEMS) break;
  }
  return out;
}

export function stepSizeToPrecision(stepSize: string | undefined, fallback: number): number {
  if (!stepSize) return fallback;
  const trimmed = stepSize.replace(/0+$/, '');
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx === -1) return 0;
  return Math.max(0, Math.min(8, trimmed.length - dotIdx - 1));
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

export function normalizeBinanceExchangeInfo(symbols: BinanceSymbolRaw[]): MarketPairRecord[] {
  const seen = new Set<string>();
  const pairs: MarketPairRecord[] = [];

  for (const info of symbols) {
    if (!info || info.status !== 'TRADING') continue;
    if (info.isSpotTradingAllowed === false) continue;

    const symbol = typeof info.symbol === 'string' ? info.symbol.trim().toUpperCase() : '';
    const base = typeof info.baseAsset === 'string' ? info.baseAsset.trim().toUpperCase() : '';
    const quote = typeof info.quoteAsset === 'string' ? info.quoteAsset.trim().toUpperCase() : '';

    if (!symbol || !base || !ALLOWED_QUOTES.has(quote)) continue;
    if (seen.has(symbol)) continue;
    seen.add(symbol);

    const filters = Array.isArray(info.filters) ? info.filters : [];
    const priceFilter = filters.find((f) => f?.filterType === 'PRICE_FILTER');
    const lotFilter = filters.find((f) => f?.filterType === 'LOT_SIZE');

    const pricePrecision = stepSizeToPrecision(priceFilter?.tickSize, 2);
    const volumePrecision = stepSizeToPrecision(lotFilter?.stepSize, 4);

    pairs.push({
      symbol,
      base,
      quote: quote as 'USDT' | 'USDC' | 'EUR',
      pricePrecision,
      volumePrecision,
      source: 'binance',
    });
  }

  const priority = new Map(DEFAULT_PRIORITY.map((s, idx) => [s, idx]));
  const quoteRank: Record<string, number> = { USDT: 0, USDC: 1, EUR: 2 };

  pairs.sort((a, b) => {
    const ap = priority.get(a.symbol);
    const bp = priority.get(b.symbol);
    if (ap !== undefined && bp !== undefined) return ap - bp;
    if (ap !== undefined) return -1;
    if (bp !== undefined) return 1;
    if (a.quote !== b.quote) return (quoteRank[a.quote] ?? 9) - (quoteRank[b.quote] ?? 9);
    return a.symbol.localeCompare(b.symbol);
  });

  return pairs;
}

export function normalizeKrakenAssetCodeServer(raw: string): string {
  const upper = (raw || '').trim().toUpperCase();
  if (!upper) return '';
  if (KRAKEN_ASSET_ALIASES_SERVER[upper]) return KRAKEN_ASSET_ALIASES_SERVER[upper];
  if (upper.length === 4 && (upper.startsWith('X') || upper.startsWith('Z'))) {
    const stripped = upper.slice(1);
    return KRAKEN_ASSET_ALIASES_SERVER[stripped] ?? stripped;
  }
  return upper;
}

export function normalizeKrakenOhlcRows(rows: unknown[]): OhlcBarRecord[] {
  const bars: OhlcBarRecord[] = [];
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
  const deduped: OhlcBarRecord[] = [];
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

export function normalizeKucoinCandleRows(rows: unknown[]): OhlcBarRecord[] {
  const bars: OhlcBarRecord[] = [];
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
  const deduped: OhlcBarRecord[] = [];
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

export function normalizeBinanceKlineRows(rows: unknown[]): OhlcBarRecord[] {
  const bars: OhlcBarRecord[] = [];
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

  const deduped: OhlcBarRecord[] = [];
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

export function normalizeGeckoTerminalRows(rows: unknown[]): OhlcBarRecord[] {
  const bars: OhlcBarRecord[] = [];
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

  const deduped: OhlcBarRecord[] = [];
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

export function aggregateDailyToWeekly(dailyBars: OhlcBarRecord[]): OhlcBarRecord[] {
  if (dailyBars.length === 0) return [];
  const buckets = new Map<number, OhlcBarRecord>();
  for (const bar of dailyBars) {
    const d = new Date(bar.timestamp);
    const diffToMonday = (d.getUTCDay() + 6) % 7;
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

export function aggregateDailyToMonthly(dailyBars: OhlcBarRecord[]): OhlcBarRecord[] {
  if (dailyBars.length === 0) return [];
  const buckets = new Map<number, OhlcBarRecord>();
  for (const bar of dailyBars) {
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

export function normalizeDexScreenerPairs(
  rawPairs: DexScreenerPairRaw[],
  query: string
): MarketPairRecord[] {
  const qUpper = query.trim().toUpperCase();
  const qLower = query.trim().toLowerCase();

  type RankedPair = {
    record: MarketPairRecord;
    tokenKey: string;
    exactMatch: number;
    score: number;
  };

  const candidates: RankedPair[] = [];

  for (const p of rawPairs) {
    if (!p || typeof p !== 'object') continue;
    const chainId = typeof p.chainId === 'string' ? p.chainId.trim().toLowerCase() : '';
    const network = DS_CHAIN_TO_NETWORK.get(chainId);
    if (!network) continue;

    const poolAddress = typeof p.pairAddress === 'string' ? p.pairAddress.trim() : '';
    if (!/^[a-zA-Z0-9]{20,66}$/.test(poolAddress)) continue;

    const rawBaseTicker =
      typeof p.baseToken?.symbol === 'string'
        ? p.baseToken.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)
        : '';
    if (!rawBaseTicker) continue;

    const priceUsd = Number(p.priceUsd);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) continue;

    const liquidityUsd = Number(p.liquidity?.usd ?? 0);
    const vol24h = Number(p.volume?.h24 ?? 0);
    const change24h = Number(p.priceChange?.h24 ?? 0);
    const tokenName =
      typeof p.baseToken?.name === 'string' && p.baseToken.name.trim()
        ? p.baseToken.name.trim().slice(0, 64)
        : rawBaseTicker;
    const tokenAddress =
      typeof p.baseToken?.address === 'string' ? p.baseToken.address.trim() : '';
    const dexId = typeof p.dexId === 'string' ? p.dexId.trim().slice(0, 32) : 'dex';
    const netCfg = DEX_NETWORK_CONFIG[network];
    const canonicalSymbol = `DEX:${network}:${rawBaseTicker}:${poolAddress}`;

    if (!DEX_SYMBOL_REGEX.test(canonicalSymbol)) continue;

    const exactAddressMatch =
      tokenAddress.toLowerCase() === qLower || poolAddress.toLowerCase() === qLower ? 2 : 0;
    const exactTickerMatch = rawBaseTicker === qUpper ? 1 : 0;
    const exactMatch = Math.max(exactAddressMatch, exactTickerMatch);
    const volClean = Number.isFinite(vol24h) ? vol24h : 0;
    const liqClean = Number.isFinite(liquidityUsd) ? liquidityUsd : 0;
    const score = volClean + liqClean * 0.5;

    const logoUrl =
      typeof p.info?.imageUrl === 'string' && /^https?:\/\//i.test(p.info.imageUrl.trim())
        ? p.info.imageUrl.trim()
        : undefined;

    candidates.push({
      record: {
        symbol: canonicalSymbol,
        base: rawBaseTicker,
        quote: 'USD',
        name: tokenName,
        pricePrecision: inferPricePrecision(priceUsd),
        volumePrecision: 2,
        source: 'dex',
        network,
        chainLabel: netCfg.label,
        dexId,
        tokenAddress: tokenAddress || undefined,
        poolAddress,
        liquidityUsd: liqClean,
        volume24hUsd: volClean,
        priceUsd,
        change24h: Number.isFinite(change24h) ? change24h : 0,
        ...(logoUrl ? { logoUrl } : {}),
      },
      tokenKey: `${network}:${(tokenAddress || rawBaseTicker).toLowerCase()}`,
      exactMatch,
      score,
    });
  }

  // Sort by highest 24h volume + liquidity within exact matches first
  candidates.sort((a, b) => {
    if (a.exactMatch !== b.exactMatch) return b.exactMatch - a.exactMatch;
    return b.score - a.score;
  });

  // Deduplicate by token-on-chain so each token surfaces its deepest liquidity pool cleanly
  const seenTokens = new Set<string>();
  const results: MarketPairRecord[] = [];
  for (const item of candidates) {
    if (seenTokens.has(item.tokenKey)) continue;
    seenTokens.add(item.tokenKey);
    results.push(item.record);
    if (results.length >= 16) break;
  }

  return results;
}

export function mapIntervalToGeckoTerminal(interval: string): {
  timeframe: 'minute' | 'hour' | 'day';
  aggregate: string;
  aggregateMode: 'none' | 'weekly' | 'monthly';
} {
  switch (interval) {
    case '1m':
      return { timeframe: 'minute', aggregate: '1', aggregateMode: 'none' };
    case '5m':
      return { timeframe: 'minute', aggregate: '5', aggregateMode: 'none' };
    case '15m':
      return { timeframe: 'minute', aggregate: '15', aggregateMode: 'none' };
    case '1h':
      return { timeframe: 'hour', aggregate: '1', aggregateMode: 'none' };
    case '4h':
      return { timeframe: 'hour', aggregate: '4', aggregateMode: 'none' };
    case '1d':
      return { timeframe: 'day', aggregate: '1', aggregateMode: 'none' };
    case '1w':
      return { timeframe: 'day', aggregate: '1', aggregateMode: 'weekly' };
    case '1M':
      return { timeframe: 'day', aggregate: '1', aggregateMode: 'monthly' };
    default:
      return { timeframe: 'hour', aggregate: '1', aggregateMode: 'none' };
  }
}

export function aggregateHourlyTo4h(hourlyBars: OhlcBarRecord[]): OhlcBarRecord[] {
  if (hourlyBars.length === 0) return [];
  const buckets = new Map<number, OhlcBarRecord>();
  const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

  for (const bar of hourlyBars) {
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

export function normalizeYahooChartBars(
  timestamps: number[] | undefined,
  quote:
    | {
        open?: Array<number | null>;
        high?: Array<number | null>;
        low?: Array<number | null>;
        close?: Array<number | null>;
        volume?: Array<number | null>;
      }
    | undefined
): OhlcBarRecord[] {
  if (!Array.isArray(timestamps) || !quote) return [];
  const opens = quote.open ?? [];
  const highs = quote.high ?? [];
  const lows = quote.low ?? [];
  const closes = quote.close ?? [];
  const volumes = quote.volume ?? [];

  const bars: OhlcBarRecord[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const tsSec = timestamps[i];
    const open = opens[i];
    const high = highs[i];
    const low = lows[i];
    const close = closes[i];
    const volume = volumes[i];

    if (
      typeof tsSec !== 'number' ||
      !Number.isFinite(tsSec) ||
      typeof open !== 'number' ||
      !Number.isFinite(open) ||
      typeof high !== 'number' ||
      !Number.isFinite(high) ||
      typeof low !== 'number' ||
      !Number.isFinite(low) ||
      typeof close !== 'number' ||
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
      volume: typeof volume === 'number' && Number.isFinite(volume) ? volume : 0,
    });
  }

  bars.sort((a, b) => a.timestamp - b.timestamp);
  const deduped: OhlcBarRecord[] = [];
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

export function getYahooIntervalSpec(interval: string): {
  yahooInterval: string;
  initialRange: string;
  pageWindowSec: number;
  maxLookbackSec: number | null;
  resample4h: boolean;
} {
  const DAY = 86400;
  switch (interval) {
    case '1m':
      return {
        yahooInterval: '1m',
        initialRange: '5d',
        pageWindowSec: 5 * DAY,
        maxLookbackSec: 28 * DAY,
        resample4h: false,
      };
    case '5m':
      return {
        yahooInterval: '5m',
        initialRange: '1mo',
        pageWindowSec: 25 * DAY,
        maxLookbackSec: 58 * DAY,
        resample4h: false,
      };
    case '15m':
      return {
        yahooInterval: '15m',
        initialRange: '1mo',
        pageWindowSec: 25 * DAY,
        maxLookbackSec: 58 * DAY,
        resample4h: false,
      };
    case '1h':
      return {
        yahooInterval: '1h',
        initialRange: '6mo',
        pageWindowSec: 180 * DAY,
        maxLookbackSec: 720 * DAY,
        resample4h: false,
      };
    case '4h':
      return {
        yahooInterval: '1h',
        initialRange: '1y',
        pageWindowSec: 180 * DAY,
        maxLookbackSec: 720 * DAY,
        resample4h: true,
      };
    case '1d':
      return {
        yahooInterval: '1d',
        initialRange: '2y',
        pageWindowSec: 730 * DAY,
        maxLookbackSec: null,
        resample4h: false,
      };
    case '1w':
      return {
        yahooInterval: '1wk',
        initialRange: '10y',
        pageWindowSec: 3650 * DAY,
        maxLookbackSec: null,
        resample4h: false,
      };
    case '1M':
      return {
        yahooInterval: '1mo',
        initialRange: 'max',
        pageWindowSec: 7300 * DAY,
        maxLookbackSec: null,
        resample4h: false,
      };
    default:
      return {
        yahooInterval: '1d',
        initialRange: '2y',
        pageWindowSec: 730 * DAY,
        maxLookbackSec: null,
        resample4h: false,
      };
  }
}

// ============================================================================
// Stateless Market Data Service Factory (Owns Caches & Adapters per Instance)
// ============================================================================

export function createMarketDataService(options?: MarketDataServiceOptions) {
  const fetchFn: typeof fetch = options?.fetchImpl ?? fetch;
  const getNow: () => number = options?.nowMs ?? (() => Date.now());
  const sleep: (ms: number) => Promise<void> =
    options?.sleepMs ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const binanceTradingDayCache = new Map<string, { snap: TickerSnapshot; cachedAt: number }>();
  let binanceCatalogTradingDayCache: {
    bySymbol: Map<string, TickerSnapshot>;
    utcDayKey: string;
    cachedAt: number;
  } | null = null;
  const utcDayOpenCache = new Map<string, { open: number; cachedAt: number }>();

  let pairsCache: {
    pairs: MarketPairRecord[];
    bySymbol: Map<string, MarketPairRecord>;
    cachedAt: number;
  } | null = null;

  let binanceTickersCache: {
    bySymbol: Map<string, TickerSnapshot>;
    cachedAt: number;
  } | null = null;

  let okxPairsCache: {
    pairs: MarketPairRecord[];
    byInstId: Map<string, MarketPairRecord>;
    cachedAt: number;
  } | null = null;

  let okxTickersCache: {
    byInstId: Map<string, TickerSnapshot>;
    cachedAt: number;
  } | null = null;

  let krakenPairsCache: {
    pairs: MarketPairRecord[];
    byPairId: Map<string, KrakenPairMeta>;
    byUpstreamKey: Map<string, KrakenPairMeta>;
    cachedAt: number;
  } | null = null;

  let krakenTickersCache: {
    byPairId: Map<string, TickerSnapshot & { quoteVolume24h?: number }>;
    cachedAt: number;
  } | null = null;

  let kucoinPairsCache: {
    pairs: MarketPairRecord[];
    byInstId: Map<string, MarketPairRecord>;
    cachedAt: number;
  } | null = null;

  let kucoinTickersCache: {
    byInstId: Map<string, TickerSnapshot & { quoteVolume24h?: number }>;
    cachedAt: number;
  } | null = null;

  const klinesCache = new Map<string, CachedKlinesEntry>();
  const dexSearchCache = new Map<string, { pairs: MarketPairRecord[]; cachedAt: number }>();
  const dexQuoteCache = new Map<string, { quote: DexQuoteRecord; cachedAt: number }>();
  const stockSearchCache = new Map<string, { results: StockSearchItem[]; cachedAt: number }>();
  const stockQuoteCache = new Map<string, { quote: StockQuoteRecord; cachedAt: number }>();
  const alertCandleCache = new Map<
    string,
    { bars: OhlcBarRecord[]; cachedAt: number; ttlMs: number }
  >();

  function getCachedUtcDayOpen(symbol: string, todayKey: string, nowMs = getNow()): number | null {
    const key = `${symbol}:${todayKey}`;
    const cached = utcDayOpenCache.get(key);
    if (cached && nowMs - cached.cachedAt < UTC_DAY_OPEN_CACHE_TTL_MS && cached.open > 0) {
      return cached.open;
    }
    return null;
  }

  function setCachedUtcDayOpen(
    symbol: string,
    todayKey: string,
    open: number,
    nowMs = getNow()
  ): void {
    if (!Number.isFinite(open) || open <= 0) return;
    if (utcDayOpenCache.size > 600) {
      const oldestKey = utcDayOpenCache.keys().next().value;
      if (oldestKey) utcDayOpenCache.delete(oldestKey);
    }
    utcDayOpenCache.set(`${symbol}:${todayKey}`, { open, cachedAt: nowMs });
  }

  function setDexQuoteCacheEntry(
    symbol: string,
    quote: DexQuoteRecord,
    cachedAt = getNow()
  ): void {
    if (dexQuoteCache.has(symbol)) {
      dexQuoteCache.delete(symbol);
    } else if (dexQuoteCache.size >= MAX_DEX_QUOTE_CACHE_ENTRIES) {
      const oldest = dexQuoteCache.keys().next().value;
      if (oldest !== undefined) dexQuoteCache.delete(oldest);
    }
    dexQuoteCache.set(symbol, { quote, cachedAt });
  }

  function getCachedKlines(cacheKey: string, nowMs = getNow()): CachedKlinesEntry | null {
    const cached = klinesCache.get(cacheKey);
    if (cached && nowMs - cached.cachedAt < cached.ttl) {
      return cached;
    }
    return null;
  }

  function setCachedKlines(cacheKey: string, entry: CachedKlinesEntry): void {
    if (klinesCache.size > MAX_KLINES_CACHE_ENTRIES) {
      const oldestKey = klinesCache.keys().next().value;
      if (oldestKey) klinesCache.delete(oldestKey);
    }
    klinesCache.set(cacheKey, entry);
  }

  async function getBinancePairs(forceRefresh = false): Promise<{
    pairs: MarketPairRecord[];
    bySymbol: Map<string, MarketPairRecord>;
    cachedAt: number;
  }> {
    const now = getNow();
    if (!forceRefresh && pairsCache && now - pairsCache.cachedAt < PAIRS_CACHE_TTL_MS) {
      return pairsCache;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetchFn(`${BINANCE_BASE_URL}/exchangeInfo`, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
      });
      if (!response.ok) {
        throw new Error(`Binance exchangeInfo HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        symbols?: BinanceSymbolRaw[];
      };
      if (!Array.isArray(payload.symbols)) {
        throw new Error('Binance exchangeInfo returned invalid symbols payload');
      }

      const pairs = normalizeBinanceExchangeInfo(payload.symbols);
      const bySymbol = new Map(pairs.map((p) => [p.symbol, p]));
      pairsCache = { pairs, bySymbol, cachedAt: now };
      return pairsCache;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getBinanceTickerSnapshots(): Promise<Map<string, TickerSnapshot>> {
    const now = getNow();
    if (binanceTickersCache && now - binanceTickersCache.cachedAt < BINANCE_TICKERS_CACHE_TTL_MS) {
      return binanceTickersCache.bySymbol;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchFn(`${BINANCE_BASE_URL}/ticker/24hr?type=MINI`, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
      });
      if (!response.ok) return binanceTickersCache?.bySymbol ?? new Map();
      const rows = (await response.json()) as Array<{
        symbol?: string;
        lastPrice?: string;
        openPrice?: string;
        highPrice?: string;
        lowPrice?: string;
        volume?: string;
      }>;
      if (!Array.isArray(rows)) return binanceTickersCache?.bySymbol ?? new Map();

      const bySymbol = new Map<string, TickerSnapshot>();
      for (const row of rows) {
        const sym = typeof row?.symbol === 'string' ? row.symbol.toUpperCase() : '';
        const price = Number(row?.lastPrice);
        const open = Number(row?.openPrice);
        const high24h = Number(row?.highPrice);
        const low24h = Number(row?.lowPrice);
        const volume24h = Number(row?.volume);
        if (!sym || !Number.isFinite(price) || price <= 0) continue;
        const change24h = Number.isFinite(open) && open > 0 ? ((price - open) / open) * 100 : 0;
        bySymbol.set(sym, {
          price,
          change24h: Number.isFinite(change24h) ? change24h : 0,
          high24h: Number.isFinite(high24h) && high24h > 0 ? high24h : undefined,
          low24h: Number.isFinite(low24h) && low24h > 0 ? low24h : undefined,
          volume24h: Number.isFinite(volume24h) && volume24h >= 0 ? volume24h : undefined,
        });
      }
      binanceTickersCache = { bySymbol, cachedAt: now };
      return bySymbol;
    } catch {
      return binanceTickersCache?.bySymbol ?? new Map();
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Fetches TradingView-style 00:00 UTC daily session stats for specific Binance Spot symbols
   * using Binance's GET /api/v3/ticker/tradingDay (chunked up to 100 symbols per request),
   * with an automatic 1D kline open fallback if any requested symbol is missing.
   */
  async function getBinanceTradingDaySnapshots(
    symbols: readonly string[]
  ): Promise<Map<string, TickerSnapshot>> {
    const now = getNow();
    const todayKey = getUtcDayKey(now);
    const result = new Map<string, TickerSnapshot>();
    const normalizedList = Array.from(
      new Set(
        symbols
          .map((s) => normalizeBinanceSymbolServer(s))
          .filter((s): s is string => s !== null)
      )
    );
    if (normalizedList.length === 0) return result;

    const missing: string[] = [];
    for (const sym of normalizedList) {
      const cached = binanceTradingDayCache.get(sym);
      if (
        cached &&
        now - cached.cachedAt < BINANCE_TRADING_DAY_CACHE_TTL_MS &&
        cached.snap.utcDayKey === todayKey
      ) {
        result.set(sym, cached.snap);
      } else {
        missing.push(sym);
      }
    }

    if (missing.length === 0) return result;

    // Pre-filter against the cached Binance Spot catalog when available so a single unmapped
    // or delisted ticker (e.g. DCTRUSDT) never causes Binance's batch /ticker/tradingDay endpoint
    // to reject the entire chunk with HTTP 400 (-1121 Invalid symbol).
    let queryableMissing = missing;
    try {
      const pairsCatalog = await getBinancePairs();
      if (pairsCatalog.bySymbol.size > 0) {
        queryableMissing = missing.filter((sym) => pairsCatalog.bySymbol.has(sym));
      }
    } catch {
      // If the pairs catalog is temporarily unavailable, proceed with batch + per-symbol fallback
    }

    if (queryableMissing.length === 0) return result;

    // Query GET /api/v3/ticker/tradingDay in chunks of up to 100 symbols (Binance API limit)
    for (let i = 0; i < queryableMissing.length; i += 100) {
      const chunk = queryableMissing.slice(i, i + 100);
      const url = new URL(`${BINANCE_BASE_URL}/ticker/tradingDay`);
      if (chunk.length === 1) {
        url.searchParams.set('symbol', chunk[0]);
      } else {
        url.searchParams.set('symbols', JSON.stringify(chunk));
      }
      url.searchParams.set('timeZone', '0');
      url.searchParams.set('type', 'FULL');

      try {
        const { status, data } = await fetchJsonWithTimeout(
          url.toString(),
          8000,
          'application/json',
          fetchFn
        );
        if (status === 200 && data) {
          const rows: BinanceTradingDayRaw[] = Array.isArray(data)
            ? (data as BinanceTradingDayRaw[])
            : typeof data === 'object'
              ? [data as BinanceTradingDayRaw]
              : [];
          for (const row of rows) {
            try {
              const sym = typeof row?.symbol === 'string' ? row.symbol.toUpperCase() : '';
              const price = Number(row?.lastPrice);
              const open = Number(row?.openPrice);
              if (!sym || !Number.isFinite(price) || price <= 0) continue;
              const computed =
                Number.isFinite(open) && open > 0 ? computeUtcDailyChange(price, open) : null;
              const rawPriceChange = Number(row?.priceChange);
              const rawChangePct = Number(row?.priceChangePercent);
              const priceChange = Number.isFinite(rawPriceChange)
                ? rawPriceChange
                : computed?.priceChange;
              const changePct = Number.isFinite(rawChangePct)
                ? rawChangePct
                : (computed?.changePct ?? 0);
              const high24h = Number(row?.highPrice);
              const low24h = Number(row?.lowPrice);
              const volume24h = Number(row?.volume);
              const snap: TickerSnapshot = {
                price,
                change24h: Number.isFinite(changePct) ? changePct : 0,
                ...(priceChange !== undefined && Number.isFinite(priceChange)
                  ? { priceChange }
                  : {}),
                ...(Number.isFinite(open) && open > 0
                  ? { utcDayOpen: open, utcDayKey: todayKey }
                  : {}),
                high24h: Number.isFinite(high24h) && high24h > 0 ? high24h : undefined,
                low24h: Number.isFinite(low24h) && low24h > 0 ? low24h : undefined,
                volume24h: Number.isFinite(volume24h) && volume24h >= 0 ? volume24h : undefined,
              };
              result.set(sym, snap);
              if (binanceTradingDayCache.size > 600) {
                const oldestKey = binanceTradingDayCache.keys().next().value;
                if (oldestKey) binanceTradingDayCache.delete(oldestKey);
              }
              binanceTradingDayCache.set(sym, { snap, cachedAt: now });
            } catch {
              // Isolate individual malformed rows without dropping sibling symbols
            }
          }
        }
      } catch {
        // Fall through to per-symbol 1D kline fallback for any unresolved symbols
      }
    }

    // Fallback: compute per-symbol from current 1D (UTC) candle open if tradingDay missed any symbol
    const stillMissing = queryableMissing.filter((sym) => !result.has(sym));
    if (stillMissing.length > 0) {
      const FALLBACK_CONCURRENCY = 6;
      for (let i = 0; i < stillMissing.length; i += FALLBACK_CONCURRENCY) {
        const batch = stillMissing.slice(i, i + FALLBACK_CONCURRENCY);
        await Promise.allSettled(
          batch.map(async (sym) => {
            try {
              const klineUrl = `${BINANCE_BASE_URL}/klines?symbol=${encodeURIComponent(sym)}&interval=1d&limit=1`;
              const { status, data } = await fetchJsonWithTimeout(
                klineUrl,
                6000,
                'application/json',
                fetchFn
              );
              if (status !== 200 || !Array.isArray(data) || data.length === 0) return;
              const row = data[0];
              if (!Array.isArray(row) || row.length < 6) return;
              const ts = Number(row[0]);
              const open = Number(row[1]);
              const high = Number(row[2]);
              const low = Number(row[3]);
              const close = Number(row[4]);
              const volume = Number(row[5]);
              if (!Number.isFinite(close) || close <= 0 || !Number.isFinite(open) || open <= 0) {
                return;
              }
              const daily = computeUtcDailyChange(close, open);
              const barDayKey = Number.isFinite(ts) ? getUtcDayKey(ts) : todayKey;
              const snap: TickerSnapshot = {
                price: close,
                change24h: daily ? daily.changePct : 0,
                ...(daily ? { priceChange: daily.priceChange } : {}),
                utcDayOpen: open,
                utcDayKey: barDayKey,
                high24h: Number.isFinite(high) && high > 0 ? high : undefined,
                low24h: Number.isFinite(low) && low > 0 ? low : undefined,
                volume24h: Number.isFinite(volume) && volume >= 0 ? volume : undefined,
              };
              result.set(sym, snap);
              binanceTradingDayCache.set(sym, { snap, cachedAt: now });
            } catch {
              // Isolate individual symbol kline failures cleanly
            }
          })
        );
      }
    }

    return result;
  }

  async function getBinanceCatalogTradingDaySnapshots(
    pairs: readonly MarketPairRecord[]
  ): Promise<Map<string, TickerSnapshot>> {
    const now = getNow();
    const todayKey = getUtcDayKey(now);
    if (
      binanceCatalogTradingDayCache &&
      binanceCatalogTradingDayCache.utcDayKey === todayKey &&
      now - binanceCatalogTradingDayCache.cachedAt < BINANCE_CATALOG_TRADING_DAY_TTL_MS
    ) {
      return binanceCatalogTradingDayCache.bySymbol;
    }

    const topSymbols = pairs.slice(0, 100).map((p) => p.symbol);
    const bySymbol = await getBinanceTradingDaySnapshots(topSymbols);
    if (bySymbol.size > 0) {
      binanceCatalogTradingDayCache = { bySymbol, utcDayKey: todayKey, cachedAt: now };
    }
    return bySymbol;
  }

  async function getOkxPairs(forceRefresh = false): Promise<{
    pairs: MarketPairRecord[];
    byInstId: Map<string, MarketPairRecord>;
    cachedAt: number;
  }> {
    const now = getNow();
    if (!forceRefresh && okxPairsCache && now - okxPairsCache.cachedAt < PAIRS_CACHE_TTL_MS) {
      return okxPairsCache;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetchFn(`${OKX_BASE_URL}/public/instruments?instType=SPOT`, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
      });
      if (!response.ok) {
        throw new Error(`OKX instruments HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        code?: string;
        msg?: string;
        data?: OkxInstrumentRaw[];
      };
      if (payload.code !== '0' || !Array.isArray(payload.data)) {
        throw new Error(payload.msg || 'OKX instruments returned invalid payload');
      }

      const seen = new Set<string>();
      const pairs: MarketPairRecord[] = [];
      for (const info of payload.data) {
        if (!info || info.state !== 'live') continue;
        const instId = typeof info.instId === 'string' ? info.instId.trim().toUpperCase() : '';
        const base = typeof info.baseCcy === 'string' ? info.baseCcy.trim().toUpperCase() : '';
        const quote = typeof info.quoteCcy === 'string' ? info.quoteCcy.trim().toUpperCase() : '';
        if (!instId || !base || !ALLOWED_QUOTES.has(quote)) continue;
        if (!OKX_INST_ID_REGEX.test(instId)) continue;
        if (seen.has(instId)) continue;
        seen.add(instId);

        pairs.push({
          symbol: `OKX:${instId}`,
          instId,
          base,
          quote: quote as 'USDT' | 'USDC' | 'EUR',
          pricePrecision: stepSizeToPrecision(info.tickSz, 4),
          volumePrecision: stepSizeToPrecision(info.lotSz, 4),
          source: 'okx',
        });
      }

      const priority = new Map(DEFAULT_OKX_PRIORITY.map((s, idx) => [s, idx]));
      const quoteRank: Record<string, number> = { USDT: 0, USDC: 1, EUR: 2 };
      pairs.sort((a, b) => {
        const ap = priority.get(a.symbol);
        const bp = priority.get(b.symbol);
        if (ap !== undefined && bp !== undefined) return ap - bp;
        if (ap !== undefined) return -1;
        if (bp !== undefined) return 1;
        if (a.quote !== b.quote) return (quoteRank[a.quote] ?? 9) - (quoteRank[b.quote] ?? 9);
        return a.symbol.localeCompare(b.symbol);
      });

      const byInstId = new Map(pairs.map((p) => [p.instId!, p]));
      okxPairsCache = { pairs, byInstId, cachedAt: now };
      return okxPairsCache;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getOkxTickerSnapshots(): Promise<Map<string, TickerSnapshot>> {
    const now = getNow();
    if (okxTickersCache && now - okxTickersCache.cachedAt < OKX_TICKERS_CACHE_TTL_MS) {
      return okxTickersCache.byInstId;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchFn(`${OKX_BASE_URL}/market/tickers?instType=SPOT`, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
      });
      if (!response.ok) return okxTickersCache?.byInstId ?? new Map();
      const payload = (await response.json()) as { code?: string; data?: OkxTickerRaw[] };
      if (payload.code !== '0' || !Array.isArray(payload.data)) {
        return okxTickersCache?.byInstId ?? new Map();
      }

      const todayKey = getUtcDayKey(now);
      const byInstId = new Map<string, TickerSnapshot>();
      for (const row of payload.data) {
        const instId = typeof row?.instId === 'string' ? row.instId.trim().toUpperCase() : '';
        const price = Number(row?.last);
        const sodUtc0 = Number(row?.sodUtc0);
        const open24h = Number(row?.open24h);
        const high24h = Number(row?.high24h);
        const low24h = Number(row?.low24h);
        const volume24h = Number(row?.vol24h);
        if (!instId || !Number.isFinite(price) || price <= 0) continue;
        const hasUtcOpen = Number.isFinite(sodUtc0) && sodUtc0 > 0;
        const refOpen = hasUtcOpen
          ? sodUtc0
          : Number.isFinite(open24h) && open24h > 0
            ? open24h
            : NaN;
        const daily = Number.isFinite(refOpen) ? computeUtcDailyChange(price, refOpen) : null;
        byInstId.set(instId, {
          price,
          change24h: daily ? daily.changePct : 0,
          ...(daily ? { priceChange: daily.priceChange } : {}),
          ...(hasUtcOpen ? { utcDayOpen: sodUtc0, utcDayKey: todayKey } : {}),
          high24h: Number.isFinite(high24h) && high24h > 0 ? high24h : undefined,
          low24h: Number.isFinite(low24h) && low24h > 0 ? low24h : undefined,
          volume24h: Number.isFinite(volume24h) && volume24h >= 0 ? volume24h : undefined,
        });
      }
      okxTickersCache = { byInstId, cachedAt: now };
      return byInstId;
    } catch {
      return okxTickersCache?.byInstId ?? new Map();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getKrakenPairs(forceRefresh = false): Promise<{
    pairs: MarketPairRecord[];
    byPairId: Map<string, KrakenPairMeta>;
    byUpstreamKey: Map<string, KrakenPairMeta>;
    cachedAt: number;
  }> {
    const now = getNow();
    if (!forceRefresh && krakenPairsCache && now - krakenPairsCache.cachedAt < PAIRS_CACHE_TTL_MS) {
      return krakenPairsCache;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 14000);
    try {
      const response = await fetchFn(`${KRAKEN_BASE_URL}/AssetPairs`, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
      });
      if (!response.ok) {
        throw new Error(`Kraken AssetPairs HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        error?: string[];
        result?: Record<string, KrakenAssetPairRaw>;
      };
      if (
        (payload.error && payload.error.length > 0) ||
        !payload.result ||
        typeof payload.result !== 'object'
      ) {
        throw new Error(payload.error?.join('; ') || 'Kraken AssetPairs returned invalid payload');
      }

      const byPairId = new Map<string, KrakenPairMeta>();
      const byUpstreamKey = new Map<string, KrakenPairMeta>();
      const pairs: MarketPairRecord[] = [];

      for (const [upstreamKey, info] of Object.entries(payload.result)) {
        if (!info || upstreamKey.endsWith('.d')) continue;
        if (info.status && info.status !== 'online') continue;

        let base = '';
        let quote = '';
        if (typeof info.wsname === 'string' && info.wsname.includes('/')) {
          const [rawBase, rawQuote] = info.wsname.split('/');
          base = normalizeKrakenAssetCodeServer(rawBase);
          quote = normalizeKrakenAssetCodeServer(rawQuote);
        } else {
          base = normalizeKrakenAssetCodeServer(info.base ?? '');
          quote = normalizeKrakenAssetCodeServer(info.quote ?? '');
        }

        if (!base || !quote || !KRAKEN_ALLOWED_QUOTES.has(quote)) continue;
        const pairId = `${base}-${quote}`;
        if (!KRAKEN_PAIR_ID_REGEX.test(pairId)) continue;
        if (byPairId.has(pairId)) continue;

        const pricePrecision =
          typeof info.pair_decimals === 'number' && Number.isFinite(info.pair_decimals)
            ? Math.max(0, Math.min(8, Math.trunc(info.pair_decimals)))
            : 2;
        const volumePrecision =
          typeof info.lot_decimals === 'number' && Number.isFinite(info.lot_decimals)
            ? Math.max(0, Math.min(8, Math.trunc(info.lot_decimals)))
            : 4;

        const record: MarketPairRecord = {
          symbol: `KRAKEN:${pairId}`,
          instId: pairId,
          base,
          quote: quote as 'USD' | 'USDT' | 'USDC' | 'EUR',
          pricePrecision,
          volumePrecision,
          source: 'kraken',
          exchange: 'Kraken Spot',
        };

        const meta: KrakenPairMeta = {
          pair: record,
          upstreamKey,
          altname: (info.altname ?? `${base}${quote}`).trim().toUpperCase(),
        };
        byPairId.set(pairId, meta);
        byUpstreamKey.set(upstreamKey.toUpperCase(), meta);
        if (meta.altname) {
          byUpstreamKey.set(meta.altname, meta);
        }
        pairs.push(record);
      }

      const priority = new Map(DEFAULT_KRAKEN_PRIORITY.map((s, idx) => [s, idx]));
      const quoteRank: Record<string, number> = { USD: 0, USDT: 1, USDC: 2, EUR: 3 };
      pairs.sort((a, b) => {
        const ap = priority.get(a.symbol);
        const bp = priority.get(b.symbol);
        if (ap !== undefined && bp !== undefined) return ap - bp;
        if (ap !== undefined) return -1;
        if (bp !== undefined) return 1;
        if (a.quote !== b.quote) return (quoteRank[a.quote] ?? 9) - (quoteRank[b.quote] ?? 9);
        return a.symbol.localeCompare(b.symbol);
      });

      krakenPairsCache = { pairs, byPairId, byUpstreamKey, cachedAt: now };
      return krakenPairsCache;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getKrakenTickerSnapshots(): Promise<
    Map<string, TickerSnapshot & { quoteVolume24h?: number }>
  > {
    const now = getNow();
    if (krakenTickersCache && now - krakenTickersCache.cachedAt < KRAKEN_TICKERS_CACHE_TTL_MS) {
      return krakenTickersCache.byPairId;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const [pairsData, response] = await Promise.all([
        getKrakenPairs(),
        fetchFn(`${KRAKEN_BASE_URL}/Ticker`, {
          signal: controller.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
        }),
      ]);
      if (!response.ok) return krakenTickersCache?.byPairId ?? new Map();
      const payload = (await response.json()) as {
        error?: string[];
        result?: Record<string, KrakenTickerRaw>;
      };
      if (!payload.result || typeof payload.result !== 'object') {
        return krakenTickersCache?.byPairId ?? new Map();
      }

      const todayKey = getUtcDayKey(now);
      const byPairId = new Map<string, TickerSnapshot & { quoteVolume24h?: number }>();
      for (const [key, row] of Object.entries(payload.result)) {
        const meta = pairsData.byUpstreamKey.get(key.toUpperCase());
        if (!meta || !row) continue;
        const price = Number(row.c?.[0]);
        // Kraken Ticker `o` is today's 00:00 UTC session opening price
        const utcOpen = Number(row.o);
        const high24h = Number(row.h?.[1] ?? row.h?.[0]);
        const low24h = Number(row.l?.[1] ?? row.l?.[0]);
        const volume24h = Number(row.v?.[1] ?? row.v?.[0]);
        const vwap24h = Number(row.p?.[1] ?? row.p?.[0]);
        if (!Number.isFinite(price) || price <= 0) continue;
        const hasUtcOpen = Number.isFinite(utcOpen) && utcOpen > 0;
        const daily = hasUtcOpen ? computeUtcDailyChange(price, utcOpen) : null;
        const quoteVolume24h =
          Number.isFinite(volume24h) && volume24h >= 0
            ? volume24h * (Number.isFinite(vwap24h) && vwap24h > 0 ? vwap24h : price)
            : undefined;
        byPairId.set(meta.pair.instId!, {
          price,
          change24h: daily ? daily.changePct : 0,
          ...(daily ? { priceChange: daily.priceChange } : {}),
          ...(hasUtcOpen ? { utcDayOpen: utcOpen, utcDayKey: todayKey } : {}),
          high24h: Number.isFinite(high24h) && high24h > 0 ? high24h : undefined,
          low24h: Number.isFinite(low24h) && low24h > 0 ? low24h : undefined,
          volume24h: Number.isFinite(volume24h) && volume24h >= 0 ? volume24h : undefined,
          quoteVolume24h,
        });
      }
      krakenTickersCache = { byPairId, cachedAt: now };
      return byPairId;
    } catch {
      return krakenTickersCache?.byPairId ?? new Map();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function fetchKrakenKlinesServer(
    pairId: string,
    intervalKey: string
  ): Promise<{
    bars: OhlcBarRecord[];
    pricePrecision: number;
    volumePrecision: number;
    hasMore: boolean;
  }> {
    const mapping = KRAKEN_INTERVAL_MAP[intervalKey];
    if (!mapping) {
      throw new Error(`Unsupported Kraken interval: ${intervalKey}`);
    }
    const pairsData = await getKrakenPairs();
    const meta = pairsData.byPairId.get(pairId);
    if (!meta) {
      throw new Error(`Unsupported Kraken spot pair: ${pairId}`);
    }

    const url = new URL(`${KRAKEN_BASE_URL}/OHLC`);
    url.searchParams.set('pair', meta.upstreamKey);
    url.searchParams.set('interval', String(mapping.minutes));

    const { status, data } = await fetchJsonWithTimeout(
      url.toString(),
      12000,
      'application/json',
      fetchFn
    );
    if (status !== 200 || !data || typeof data !== 'object') {
      throw new Error(`Kraken OHLC HTTP ${status}`);
    }
    const payload = data as {
      error?: string[];
      result?: Record<string, unknown>;
    };
    if ((payload.error && payload.error.length > 0) || !payload.result) {
      throw new Error(payload.error?.join('; ') || 'Kraken OHLC returned invalid payload');
    }

    const seriesEntry = Object.entries(payload.result).find(
      ([k, v]) => k !== 'last' && Array.isArray(v)
    );
    const rawRows = Array.isArray(seriesEntry?.[1]) ? seriesEntry![1] : [];
    let bars = normalizeKrakenOhlcRows(rawRows);
    if (mapping.aggregateMonthly) {
      bars = aggregateDailyToMonthly(bars);
    }

    return {
      bars,
      pricePrecision: meta.pair.pricePrecision,
      volumePrecision: meta.pair.volumePrecision,
      hasMore: false,
    };
  }

  async function getKucoinPairs(forceRefresh = false): Promise<{
    pairs: MarketPairRecord[];
    byInstId: Map<string, MarketPairRecord>;
    cachedAt: number;
  }> {
    const now = getNow();
    if (!forceRefresh && kucoinPairsCache && now - kucoinPairsCache.cachedAt < PAIRS_CACHE_TTL_MS) {
      return kucoinPairsCache;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 14000);
    try {
      const response = await fetchFn(`${KUCOIN_BASE_URL}/symbols`, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
      });
      if (!response.ok) {
        throw new Error(`KuCoin symbols HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        code?: string;
        msg?: string;
        data?: KucoinSymbolRaw[];
      };
      if (payload.code !== '200000' || !Array.isArray(payload.data)) {
        throw new Error(payload.msg || 'KuCoin symbols returned invalid payload');
      }

      const seen = new Set<string>();
      const pairs: MarketPairRecord[] = [];
      for (const info of payload.data) {
        if (!info || info.enableTrading === false) continue;
        const instId = typeof info.symbol === 'string' ? info.symbol.trim().toUpperCase() : '';
        const base =
          typeof info.baseCurrency === 'string' ? info.baseCurrency.trim().toUpperCase() : '';
        const quote =
          typeof info.quoteCurrency === 'string' ? info.quoteCurrency.trim().toUpperCase() : '';
        if (!instId || !base || !ALLOWED_QUOTES.has(quote)) continue;
        if (!KUCOIN_INST_ID_REGEX.test(instId)) continue;
        if (seen.has(instId)) continue;
        seen.add(instId);

        pairs.push({
          symbol: `KUCOIN:${instId}`,
          instId,
          base,
          quote: quote as 'USDT' | 'USDC' | 'EUR',
          pricePrecision: stepSizeToPrecision(info.priceIncrement, 4),
          volumePrecision: stepSizeToPrecision(info.baseIncrement, 4),
          source: 'kucoin',
          exchange: 'KuCoin Spot',
        });
      }

      const priority = new Map(DEFAULT_KUCOIN_PRIORITY.map((s, idx) => [s, idx]));
      const quoteRank: Record<string, number> = { USDT: 0, USDC: 1, EUR: 2 };
      pairs.sort((a, b) => {
        const ap = priority.get(a.symbol);
        const bp = priority.get(b.symbol);
        if (ap !== undefined && bp !== undefined) return ap - bp;
        if (ap !== undefined) return -1;
        if (bp !== undefined) return 1;
        if (a.quote !== b.quote) return (quoteRank[a.quote] ?? 9) - (quoteRank[b.quote] ?? 9);
        return a.symbol.localeCompare(b.symbol);
      });

      const byInstId = new Map(pairs.map((p) => [p.instId!, p]));
      kucoinPairsCache = { pairs, byInstId, cachedAt: now };
      return kucoinPairsCache;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getKucoinTickerSnapshots(): Promise<
    Map<string, TickerSnapshot & { quoteVolume24h?: number }>
  > {
    const now = getNow();
    if (kucoinTickersCache && now - kucoinTickersCache.cachedAt < KUCOIN_TICKERS_CACHE_TTL_MS) {
      return kucoinTickersCache.byInstId;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetchFn(`${KUCOIN_BASE_URL}/market/allTickers`, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
      });
      if (!response.ok) return kucoinTickersCache?.byInstId ?? new Map();
      const payload = (await response.json()) as {
        code?: string;
        data?: { ticker?: KucoinTickerRaw[] };
      };
      if (payload.code !== '200000' || !Array.isArray(payload.data?.ticker)) {
        return kucoinTickersCache?.byInstId ?? new Map();
      }

      const byInstId = new Map<string, TickerSnapshot & { quoteVolume24h?: number }>();
      for (const row of payload.data.ticker) {
        const instId = typeof row?.symbol === 'string' ? row.symbol.trim().toUpperCase() : '';
        const price = Number(row?.last);
        const changeRate = Number(row?.changeRate);
        const high24h = Number(row?.high);
        const low24h = Number(row?.low);
        const volume24h = Number(row?.vol);
        const quoteVolume24h = Number(row?.volValue);
        if (!instId || !Number.isFinite(price) || price <= 0) continue;
        byInstId.set(instId, {
          price,
          change24h: Number.isFinite(changeRate) ? changeRate * 100 : 0,
          high24h: Number.isFinite(high24h) && high24h > 0 ? high24h : undefined,
          low24h: Number.isFinite(low24h) && low24h > 0 ? low24h : undefined,
          volume24h: Number.isFinite(volume24h) && volume24h >= 0 ? volume24h : undefined,
          quoteVolume24h:
            Number.isFinite(quoteVolume24h) && quoteVolume24h >= 0 ? quoteVolume24h : undefined,
        });
      }
      kucoinTickersCache = { byInstId, cachedAt: now };
      return byInstId;
    } catch {
      return kucoinTickersCache?.byInstId ?? new Map();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function fetchKucoinKlinesServer(
    instId: string,
    intervalKey: string,
    endTimeMs?: number
  ): Promise<{
    bars: OhlcBarRecord[];
    pricePrecision: number;
    volumePrecision: number;
    hasMore: boolean;
  }> {
    const mappedType = KUCOIN_INTERVAL_MAP[intervalKey];
    if (!mappedType) {
      throw new Error(`Unsupported KuCoin interval: ${intervalKey}`);
    }
    const pairsData = await getKucoinPairs();
    const matched = pairsData.byInstId.get(instId);
    if (!matched) {
      throw new Error(`Unsupported KuCoin spot pair: ${instId}`);
    }

    const stepSecondsByInterval: Record<string, number> = {
      '1m': 60,
      '5m': 300,
      '15m': 900,
      '1h': 3600,
      '4h': 14400,
      '1d': 86400,
      '1w': 604800,
      '1M': 2592000,
    };
    const stepSec = stepSecondsByInterval[intervalKey] ?? 86400;
    const endSec =
      endTimeMs !== undefined && Number.isFinite(endTimeMs) && endTimeMs > 0
        ? Math.max(1, Math.floor(endTimeMs / 1000))
        : Math.floor(getNow() / 1000);
    // Request up to 1,450 bars per KuCoin page (KuCoin caps at 1,500; omitting startAt only returns 100)
    const startSec = Math.max(0, endSec - stepSec * 1450);

    const url = new URL(`${KUCOIN_BASE_URL}/market/candles`);
    url.searchParams.set('type', mappedType);
    url.searchParams.set('symbol', instId);
    url.searchParams.set('startAt', String(startSec));
    url.searchParams.set('endAt', String(endSec));

    const { status, data } = await fetchJsonWithTimeout(
      url.toString(),
      12000,
      'application/json',
      fetchFn
    );
    if (status !== 200 || !data || typeof data !== 'object') {
      throw new Error(`KuCoin candles HTTP ${status}`);
    }
    const payload = data as { code?: string; msg?: string; data?: unknown[] };
    if (payload.code !== '200000' || !Array.isArray(payload.data)) {
      throw new Error(payload.msg || 'KuCoin candles returned invalid payload');
    }

    const bars = normalizeKucoinCandleRows(payload.data);
    const hasMore = payload.data.length >= 200 && bars.length > 0;
    return {
      bars,
      pricePrecision: matched.pricePrecision,
      volumePrecision: matched.volumePrecision,
      hasMore,
    };
  }

  async function getKucoinUtcDayOpen(instId: string, nowMs = getNow()): Promise<number | null> {
    const canonical = `KUCOIN:${instId}`;
    const todayKey = getUtcDayKey(nowMs);
    const cached = getCachedUtcDayOpen(canonical, todayKey, nowMs);
    if (cached !== null) return cached;

    try {
      const res = await fetchKucoinKlinesServer(instId, '1d');
      const open = extractTodayUtcDayOpen(res.bars, nowMs);
      if (open !== null) {
        setCachedUtcDayOpen(canonical, todayKey, open, nowMs);
        return open;
      }
    } catch {
      // Graceful fallback to KuCoin 24h changeRate when 1D candle is unavailable
    }
    return null;
  }

  async function getDexUtcDayOpen(
    symbol: string,
    network: DexNetwork,
    poolAddress: string,
    nowMs = getNow()
  ): Promise<number | null> {
    const todayKey = getUtcDayKey(nowMs);
    const cached = getCachedUtcDayOpen(symbol, todayKey, nowMs);
    if (cached !== null) return cached;

    try {
      const netCfg = DEX_NETWORK_CONFIG[network];
      const url = new URL(
        `${GECKOTERMINAL_BASE_URL}/networks/${netCfg.gtSlug}/pools/${encodeURIComponent(poolAddress)}/ohlcv/day`
      );
      url.searchParams.set('aggregate', '1');
      url.searchParams.set('limit', '2');
      url.searchParams.set('currency', 'usd');
      url.searchParams.set('token', 'base');
      const { status, data } = await fetchJsonWithTimeout(
        url.toString(),
        6000,
        'application/json;version=20230302',
        fetchFn
      );
      if (status === 200 && data && typeof data === 'object') {
        const rows = (data as { data?: { attributes?: { ohlcv_list?: unknown[] } } }).data
          ?.attributes?.ohlcv_list;
        if (Array.isArray(rows) && rows.length > 0) {
          const bars = normalizeGeckoTerminalRows(rows);
          const open = extractTodayUtcDayOpen(bars, nowMs);
          if (open !== null) {
            setCachedUtcDayOpen(symbol, todayKey, open, nowMs);
            return open;
          }
        }
      }
    } catch {
      // Graceful fallback to DexScreener/GeckoTerminal 24h change when 1D candle is unavailable
    }
    return null;
  }

  async function fetchGeckoTerminalTokenPoolsForNetwork(
    network: DexNetwork,
    tokenAddress: string
  ): Promise<MarketPairRecord[]> {
    const netCfg = DEX_NETWORK_CONFIG[network];
    const url = `${GECKOTERMINAL_BASE_URL}/networks/${netCfg.gtSlug}/tokens/${encodeURIComponent(tokenAddress)}/pools?include=base_token,quote_token,dex`;
    const { status, data } = await fetchJsonWithTimeout(
      url,
      9000,
      'application/json;version=20230302',
      fetchFn
    );
    if (status !== 200 || !data || typeof data !== 'object') return [];

    const payload = data as {
      data?: GeckoPoolItemRaw[];
      included?: GeckoIncludedItemRaw[];
    };
    const pools = Array.isArray(payload.data) ? payload.data : [];
    const included = Array.isArray(payload.included) ? payload.included : [];

    const tokenById = new Map<
      string,
      { address: string; name: string; symbol: string; logoUrl?: string }
    >();
    const dexNameById = new Map<string, string>();
    for (const inc of included) {
      if (!inc?.id) continue;
      if (inc.type === 'token') {
        const rawImg =
          typeof inc.attributes?.image_url === 'string' ? inc.attributes.image_url.trim() : '';
        const validLogo =
          rawImg && /^https?:\/\//i.test(rawImg) && !rawImg.endsWith('missing.png')
            ? rawImg
            : undefined;
        tokenById.set(inc.id, {
          address: typeof inc.attributes?.address === 'string' ? inc.attributes.address.trim() : '',
          name: typeof inc.attributes?.name === 'string' ? inc.attributes.name.trim() : '',
          symbol: typeof inc.attributes?.symbol === 'string' ? inc.attributes.symbol.trim() : '',
          logoUrl: validLogo,
        });
      } else if (inc.type === 'dex' && typeof inc.attributes?.name === 'string') {
        dexNameById.set(inc.id, inc.attributes.name.trim());
      }
    }

    const addrLower = tokenAddress.toLowerCase();
    const results: MarketPairRecord[] = [];

    for (const pool of pools) {
      const attrs = pool?.attributes;
      const poolAddress = typeof attrs?.address === 'string' ? attrs.address.trim() : '';
      if (!/^[a-zA-Z0-9]{20,66}$/.test(poolAddress)) continue;

      const baseId = pool.relationships?.base_token?.data?.id;
      const quoteId = pool.relationships?.quote_token?.data?.id;
      const dexRelId = pool.relationships?.dex?.data?.id;
      const baseToken = baseId ? tokenById.get(baseId) : undefined;
      const quoteToken = quoteId ? tokenById.get(quoteId) : undefined;

      const matchedIsQuote =
        quoteToken?.address.toLowerCase() === addrLower &&
        baseToken?.address.toLowerCase() !== addrLower;

      // Prefer pools where searched contract is base_token so OHLCV candles track that token directly
      const targetToken = matchedIsQuote ? quoteToken : baseToken;
      const priceStr = matchedIsQuote ? attrs?.quote_token_price_usd : attrs?.base_token_price_usd;
      const priceUsd = Number(priceStr);
      if (!Number.isFinite(priceUsd) || priceUsd <= 0) continue;

      const rawTicker = (targetToken?.symbol || attrs?.name?.split('/')[0] || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 16);
      if (!rawTicker) continue;

      const canonicalSymbol = `DEX:${network}:${rawTicker}:${poolAddress}`;
      if (!DEX_SYMBOL_REGEX.test(canonicalSymbol)) continue;

      const liquidityUsd = Number(attrs?.reserve_in_usd ?? 0);
      const volume24hUsd = Number(attrs?.volume_usd?.h24 ?? 0);
      const change24h = Number(attrs?.price_change_percentage?.h24 ?? 0);
      const dexName = (dexRelId ? dexNameById.get(dexRelId) : undefined) || dexRelId || 'DEX';
      const tokenName = (targetToken?.name || rawTicker).slice(0, 64);

      results.push({
        symbol: canonicalSymbol,
        base: rawTicker,
        quote: 'USD',
        name: tokenName,
        pricePrecision: inferPricePrecision(priceUsd),
        volumePrecision: 2,
        source: 'dex',
        network,
        chainLabel: netCfg.label,
        dexId: dexName.slice(0, 32),
        tokenAddress: targetToken?.address || tokenAddress,
        poolAddress,
        liquidityUsd: Number.isFinite(liquidityUsd) ? liquidityUsd : 0,
        volume24hUsd: Number.isFinite(volume24hUsd) ? volume24hUsd : 0,
        priceUsd,
        change24h: Number.isFinite(change24h) ? change24h : 0,
        ...(targetToken?.logoUrl ? { logoUrl: targetToken.logoUrl } : {}),
      });
    }

    return results;
  }

  async function searchDexTokens(
    query: string,
    requestedNetwork?: DexNetwork
  ): Promise<MarketPairRecord[]> {
    const rawTrimmed = query.trim();
    const explicitPrefixMatch = /^(dex|ca):(.*)$/i.exec(rawTrimmed);
    const cleanQuery = explicitPrefixMatch ? explicitPrefixMatch[2].trim() : rawTrimmed;
    const isEvmAddress = /^0x[a-fA-F0-9]{40}$/.test(cleanQuery);
    const isSolanaMint = !isEvmAddress && /^[1-9A-HJ-NP-Za-km-z]{32,48}$/.test(cleanQuery);
    const isAddressSearch = isEvmAddress || isSolanaMint;
    const cacheKey = `${requestedNetwork ?? 'all'}:${isSolanaMint ? cleanQuery : cleanQuery.toLowerCase()}`;
    const now = getNow();
    const cached = dexSearchCache.get(cacheKey);
    if (cached && now - cached.cachedAt < DEX_SEARCH_CACHE_TTL_MS) {
      return cached.pairs;
    }

    let results: MarketPairRecord[] = [];

    if (isAddressSearch) {
      const networksToQuery: DexNetwork[] = isSolanaMint
        ? ['solana']
        : requestedNetwork && requestedNetwork !== 'solana'
          ? [requestedNetwork]
          : DEFAULT_EVM_NETWORKS;

      const settled = await Promise.allSettled(
        networksToQuery.map((net) => fetchGeckoTerminalTokenPoolsForNetwork(net, cleanQuery))
      );

      const seenPools = new Set<string>();
      const combined: MarketPairRecord[] = [];
      for (const outcome of settled) {
        if (outcome.status !== 'fulfilled') continue;
        for (const pool of outcome.value) {
          if (seenPools.has(pool.symbol)) continue;
          seenPools.add(pool.symbol);
          combined.push(pool);
        }
      }

      // Rank contract-address pools by 24h volume + liquidity (reserve_in_usd)
      combined.sort((a, b) => {
        const scoreA = (a.volume24hUsd ?? 0) + (a.liquidityUsd ?? 0) * 0.5;
        const scoreB = (b.volume24hUsd ?? 0) + (b.liquidityUsd ?? 0) * 0.5;
        return scoreB - scoreA;
      });

      results = combined.slice(0, 16);

      // Graceful fallback to DexScreener token lookup if GeckoTerminal returned no pools
      if (results.length === 0) {
        const tokenRes = await fetchJsonWithTimeout(
          `${DEXSCREENER_BASE_URL}/tokens/${encodeURIComponent(cleanQuery)}`,
          10000,
          'application/json',
          fetchFn
        );
        const tokenPayload = tokenRes.data as { pairs?: DexScreenerPairRaw[] } | null;
        if (tokenRes.status === 200 && Array.isArray(tokenPayload?.pairs)) {
          const filtered = requestedNetwork
            ? tokenPayload.pairs.filter(
                (p) => DS_CHAIN_TO_NETWORK.get((p.chainId ?? '').toLowerCase()) === requestedNetwork
              )
            : tokenPayload.pairs;
          results = normalizeDexScreenerPairs(filtered, cleanQuery);
        }
      }
    } else {
      const searchUrl = new URL(`${DEXSCREENER_BASE_URL}/search`);
      searchUrl.searchParams.set('q', cleanQuery);
      const searchRes = await fetchJsonWithTimeout(
        searchUrl.toString(),
        10000,
        'application/json',
        fetchFn
      );
      const searchPayload = searchRes.data as { pairs?: DexScreenerPairRaw[] } | null;
      if (searchRes.status === 200 && Array.isArray(searchPayload?.pairs)) {
        const filtered = requestedNetwork
          ? searchPayload.pairs.filter(
              (p) => DS_CHAIN_TO_NETWORK.get((p.chainId ?? '').toLowerCase()) === requestedNetwork
            )
          : searchPayload.pairs;
        // Filter out low-liquidity meme wrappers (< $50k liquidity) on general ticker searches
        results = normalizeDexScreenerPairs(filtered, cleanQuery).filter(
          (pair) => (pair.liquidityUsd ?? 0) >= DEX_SEARCH_MIN_LIQUIDITY_USD
        );
      }
    }

    if (dexSearchCache.size > 120) {
      const oldest = dexSearchCache.keys().next().value;
      if (oldest) dexSearchCache.delete(oldest);
    }
    dexSearchCache.set(cacheKey, { pairs: results, cachedAt: now });
    return results;
  }

  async function fetchDexKlines(
    network: DexNetwork,
    poolAddress: string,
    interval: string,
    endTimeMs?: number
  ): Promise<{ bars: OhlcBarRecord[]; pricePrecision: number; volumePrecision: number }> {
    const netCfg = DEX_NETWORK_CONFIG[network];
    const { timeframe, aggregate, aggregateMode } = mapIntervalToGeckoTerminal(interval);

    const url = new URL(
      `${GECKOTERMINAL_BASE_URL}/networks/${netCfg.gtSlug}/pools/${poolAddress}/ohlcv/${timeframe}`
    );
    url.searchParams.set('aggregate', aggregate);
    url.searchParams.set('limit', '1000');
    url.searchParams.set('currency', 'usd');
    url.searchParams.set('token', 'base');
    if (endTimeMs !== undefined) {
      url.searchParams.set('before_timestamp', String(Math.floor(endTimeMs / 1000)));
    }

    let res = await fetchJsonWithTimeout(url.toString(), 12000, 'application/json', fetchFn);
    if (res.status === 429) {
      // Brief polite backoff on GeckoTerminal burst rate limit
      await sleep(1200);
      res = await fetchJsonWithTimeout(url.toString(), 12000, 'application/json', fetchFn);
    }

    if (res.status !== 200) {
      throw new Error(`GeckoTerminal OHLCV HTTP ${res.status}`);
    }

    const payload = res.data as {
      data?: { attributes?: { ohlcv_list?: unknown[] } };
    } | null;
    const rows = payload?.data?.attributes?.ohlcv_list;
    if (!Array.isArray(rows)) {
      throw new Error('GeckoTerminal OHLCV returned invalid payload');
    }

    const rawBars = normalizeGeckoTerminalRows(rows);
    const bars =
      aggregateMode === 'weekly'
        ? aggregateDailyToWeekly(rawBars)
        : aggregateMode === 'monthly'
          ? aggregateDailyToMonthly(rawBars)
          : rawBars;
    const lastClose = bars.length > 0 ? bars[bars.length - 1].close : 1;

    return {
      bars,
      pricePrecision: inferPricePrecision(lastClose),
      volumePrecision: 2,
    };
  }

  async function fetchYahooJson(
    url: string,
    timeoutMs = 10000
  ): Promise<{ status: number; data: unknown }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': YAHOO_USER_AGENT,
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      const data = await response.json().catch(() => null);
      return { status: response.status, data };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function fetchYahooStockQuote(symbol: string): Promise<StockQuoteRecord | null> {
    const requestedSymbol = symbol.trim().toUpperCase();
    const yahooSymbol = toYahooFinanceSymbol(requestedSymbol);
    const now = getNow();
    const cached = stockQuoteCache.get(yahooSymbol);
    if (cached && now - cached.cachedAt < STOCK_QUOTE_CACHE_TTL_MS) {
      return { ...cached.quote, symbol: requestedSymbol };
    }

    const url = `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSymbol)}?interval=1d&range=5d`;
    let status = 0;
    let data: unknown = null;
    try {
      const res = await fetchYahooJson(url, 8000);
      status = res.status;
      data = res.data;
    } catch {
      return null;
    }
    if (status !== 200 || !data || typeof data !== 'object') return null;

    const payload = data as YahooChartResponseRaw;
    const result = payload.chart?.result?.[0];
    const meta = result?.meta;
    if (!result || !meta) return null;

    const closes = (result.indicators?.quote?.[0]?.close ?? []).filter(
      (c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0
    );

    const price =
      typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice)
        ? meta.regularMarketPrice
        : closes.length > 0
          ? closes[closes.length - 1]
          : NaN;

    if (!Number.isFinite(price) || price <= 0) return null;

    let previousClose =
      typeof meta.previousClose === 'number' &&
      Number.isFinite(meta.previousClose) &&
      meta.previousClose > 0
        ? meta.previousClose
        : closes.length >= 2
          ? closes[closes.length - 2]
          : typeof meta.chartPreviousClose === 'number' &&
              Number.isFinite(meta.chartPreviousClose) &&
              meta.chartPreviousClose > 0
            ? meta.chartPreviousClose
            : price;

    if (!Number.isFinite(previousClose) || previousClose <= 0) {
      previousClose = price;
    }

    const changePct = previousClose > 0 ? ((price - previousClose) / previousClose) * 100 : 0;
    const currency =
      typeof meta.currency === 'string' && meta.currency ? meta.currency.toUpperCase() : 'USD';
    const futuresRoot = getFuturesRootServer(requestedSymbol);
    const knownFut = futuresRoot ? KNOWN_FUTURES_METADATA[futuresRoot] : undefined;
    const name =
      typeof meta.shortName === 'string' && meta.shortName.trim()
        ? meta.shortName.trim().slice(0, 100)
        : typeof meta.longName === 'string' && meta.longName.trim()
          ? meta.longName.trim().slice(0, 100)
          : knownFut?.name;
    const exchange =
      typeof meta.exchangeName === 'string' && meta.exchangeName.trim()
        ? meta.exchangeName.trim().slice(0, 32)
        : knownFut?.exchange;

    const quoteArr = result.indicators?.quote?.[0];
    const highs = (quoteArr?.high ?? []).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
    );
    const lows = (quoteArr?.low ?? []).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
    );
    const vols = (quoteArr?.volume ?? []).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
    );

    const high24h =
      typeof meta.regularMarketDayHigh === 'number' &&
      Number.isFinite(meta.regularMarketDayHigh) &&
      meta.regularMarketDayHigh > 0
        ? meta.regularMarketDayHigh
        : highs.length > 0
          ? highs[highs.length - 1]
          : undefined;
    const low24h =
      typeof meta.regularMarketDayLow === 'number' &&
      Number.isFinite(meta.regularMarketDayLow) &&
      meta.regularMarketDayLow > 0
        ? meta.regularMarketDayLow
        : lows.length > 0
          ? lows[lows.length - 1]
          : undefined;
    const volume24h =
      typeof meta.regularMarketVolume === 'number' &&
      Number.isFinite(meta.regularMarketVolume) &&
      meta.regularMarketVolume >= 0
        ? meta.regularMarketVolume
        : vols.length > 0
          ? vols[vols.length - 1]
          : undefined;

    const quote: StockQuoteRecord = {
      symbol: requestedSymbol,
      price,
      previousClose,
      changePct: Number.isFinite(changePct) ? changePct : 0,
      currency,
      name,
      exchange,
      high24h,
      low24h,
      volume24h,
      updatedAt: now,
    };

    if (stockQuoteCache.size > 300) {
      const oldest = stockQuoteCache.keys().next().value;
      if (oldest) stockQuoteCache.delete(oldest);
    }
    stockQuoteCache.set(yahooSymbol, { quote, cachedAt: now });
    return quote;
  }

  async function searchYahooStocks(query: string): Promise<StockSearchItem[]> {
    const cleanQuery = query.trim();
    const upperQuery = cleanQuery.toUpperCase();
    const tvFuturesMatch = TRADINGVIEW_FUTURES_REGEX.exec(upperQuery);
    const yahooFuturesMatch = YAHOO_FUTURES_REGEX.exec(upperQuery);
    const futuresRoot = tvFuturesMatch
      ? tvFuturesMatch[1]
      : yahooFuturesMatch
        ? yahooFuturesMatch[1]
        : null;
    const preferredFuturesSymbol = tvFuturesMatch
      ? `${tvFuturesMatch[1]}1!`
      : yahooFuturesMatch
        ? `${yahooFuturesMatch[1]}=F`
        : null;
    const upstreamQuery = futuresRoot ? `${futuresRoot}=F` : cleanQuery;

    const cacheKey = upperQuery;
    const now = getNow();
    const cached = stockSearchCache.get(cacheKey);
    if (cached && now - cached.cachedAt < STOCK_SEARCH_CACHE_TTL_MS) {
      return cached.results;
    }

    const url = new URL(YAHOO_SEARCH_URL);
    url.searchParams.set('q', upstreamQuery);
    url.searchParams.set('quotesCount', '16');
    url.searchParams.set('newsCount', '0');
    url.searchParams.set('listsCount', '0');

    let rawQuotes: YahooSearchQuoteRaw[] = [];
    let searchFailed = false;
    try {
      const { status, data } = await fetchYahooJson(url.toString(), 8000);
      if (status === 200 && data && typeof data === 'object') {
        const payload = data as { quotes?: YahooSearchQuoteRaw[] };
        rawQuotes = Array.isArray(payload.quotes) ? payload.quotes : [];
      } else if (!futuresRoot) {
        throw new Error(`Yahoo Finance search HTTP ${status}`);
      } else {
        searchFailed = true;
      }
    } catch (err) {
      if (!futuresRoot) throw err;
      searchFailed = true;
    }

    const seen = new Set<string>();
    const results: StockSearchItem[] = [];
    let matchedFuturesItem: StockSearchItem | null = null;
    const targetYahooFuturesSymbol = futuresRoot ? `${futuresRoot}=F` : null;

    for (const item of rawQuotes) {
      if (!item || typeof item !== 'object') continue;
      const quoteType = typeof item.quoteType === 'string' ? item.quoteType.trim().toUpperCase() : '';
      if (!ALLOWED_STOCK_QUOTE_TYPES.has(quoteType)) continue;

      const rawSym = typeof item.symbol === 'string' ? item.symbol.trim().toUpperCase() : '';
      if (!isYahooInstrumentSymbol(rawSym)) continue;

      const mappedSymbol =
        tvFuturesMatch && rawSym === targetYahooFuturesSymbol && preferredFuturesSymbol
          ? preferredFuturesSymbol
          : rawSym;

      if (seen.has(mappedSymbol)) continue;
      seen.add(mappedSymbol);

      const knownFut =
        futuresRoot &&
        (rawSym === targetYahooFuturesSymbol || mappedSymbol === preferredFuturesSymbol)
          ? KNOWN_FUTURES_METADATA[futuresRoot]
          : undefined;

      const name = (
        typeof item.shortname === 'string' && item.shortname.trim()
          ? item.shortname
          : typeof item.longname === 'string' && item.longname.trim()
            ? item.longname
            : knownFut?.name ?? mappedSymbol
      )
        .trim()
        .slice(0, 100);
      const exchange = (
        typeof item.exchDisp === 'string' && item.exchDisp.trim()
          ? item.exchDisp
          : typeof item.exchange === 'string' && item.exchange.trim()
            ? item.exchange
            : knownFut?.exchange ?? ''
      )
        .trim()
        .slice(0, 32);

      const entry: StockSearchItem = {
        symbol: mappedSymbol,
        name,
        exchange,
        quoteType: rawSym === targetYahooFuturesSymbol ? 'FUTURE' : quoteType,
        assetType: 'stock',
      };

      if (preferredFuturesSymbol && mappedSymbol === preferredFuturesSymbol) {
        matchedFuturesItem = entry;
        continue;
      }

      results.push(entry);
      if (results.length >= 12) break;
    }

    if (futuresRoot && preferredFuturesSymbol) {
      if (matchedFuturesItem) {
        results.unshift(matchedFuturesItem);
      } else {
        const known = KNOWN_FUTURES_METADATA[futuresRoot];
        let liveMeta: StockQuoteRecord | null = null;
        try {
          liveMeta = await fetchYahooStockQuote(preferredFuturesSymbol);
        } catch {
          liveMeta = null;
        }

        if (liveMeta || known) {
          results.unshift({
            symbol: preferredFuturesSymbol,
            name: (liveMeta?.name || known?.name || `${futuresRoot} Continuous Futures`).slice(
              0,
              100
            ),
            exchange: (liveMeta?.exchange || known?.exchange || 'Futures').slice(0, 32),
            quoteType: 'FUTURE',
            assetType: 'stock',
          });
        } else if (searchFailed) {
          throw new Error('Yahoo Finance futures lookup unavailable');
        }
      }
    }

    const trimmedResults = results.slice(0, 12);

    if (stockSearchCache.size > 150) {
      const oldest = stockSearchCache.keys().next().value;
      if (oldest) stockSearchCache.delete(oldest);
    }
    stockSearchCache.set(cacheKey, { results: trimmedResults, cachedAt: now });
    return trimmedResults;
  }

  async function fetchYahooStockKlines(
    symbol: string,
    interval: string,
    endTimeMs?: number
  ): Promise<{
    bars: OhlcBarRecord[];
    currency: string;
    pricePrecision: number;
    volumePrecision: number;
    hasMore: boolean;
  }> {
    const yahooSymbol = toYahooFinanceSymbol(symbol);
    const spec = getYahooIntervalSpec(interval);
    const nowSec = Math.floor(getNow() / 1000);
    const url = new URL(`${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSymbol)}`);
    url.searchParams.set('interval', spec.yahooInterval);
    url.searchParams.set('includePrePost', 'false');

    if (endTimeMs !== undefined) {
      const period2 = Math.floor(endTimeMs / 1000);
      const minAllowedStart = spec.maxLookbackSec !== null ? nowSec - spec.maxLookbackSec : 0;
      if (period2 <= minAllowedStart) {
        return { bars: [], currency: 'USD', pricePrecision: 2, volumePrecision: 0, hasMore: false };
      }
      const period1 = Math.max(minAllowedStart, period2 - spec.pageWindowSec);
      if (period1 >= period2) {
        return { bars: [], currency: 'USD', pricePrecision: 2, volumePrecision: 0, hasMore: false };
      }
      url.searchParams.set('period1', String(period1));
      url.searchParams.set('period2', String(period2));
    } else {
      url.searchParams.set('range', spec.initialRange);
    }

    const { status, data } = await fetchYahooJson(url.toString(), 12000);
    if (status !== 200 || !data || typeof data !== 'object') {
      throw new Error(`Yahoo Finance chart HTTP ${status}`);
    }

    const payload = data as YahooChartResponseRaw;
    const result = payload.chart?.result?.[0];
    if (!result) {
      const errDesc = payload.chart?.error?.description ?? 'Symbol not found';
      throw new Error(errDesc);
    }

    const rawBars = normalizeYahooChartBars(result.timestamp, result.indicators?.quote?.[0]);
    const bars = spec.resample4h ? aggregateHourlyTo4h(rawBars) : rawBars;
    const meta = result.meta;
    const currency =
      typeof meta?.currency === 'string' && meta.currency ? meta.currency.toUpperCase() : 'USD';
    const lastPrice =
      bars.length > 0
        ? bars[bars.length - 1].close
        : typeof meta?.regularMarketPrice === 'number'
          ? meta.regularMarketPrice
          : 100;

    let hasMore = false;
    if (bars.length > 0) {
      const earliestSec = Math.floor(bars[0].timestamp / 1000);
      const firstTradeSec =
        typeof meta?.firstTradeDate === 'number' && Number.isFinite(meta.firstTradeDate)
          ? meta.firstTradeDate
          : 0;
      const minWindowSec =
        spec.maxLookbackSec !== null
          ? nowSec - spec.maxLookbackSec + 86400
          : firstTradeSec + 86400;
      hasMore = earliestSec > Math.max(firstTradeSec + 86400, minWindowSec);
    }

    return {
      bars,
      currency,
      pricePrecision: lastPrice >= 1 ? 2 : inferPricePrecision(lastPrice),
      volumePrecision: 0,
      hasMore,
    };
  }

  async function fetchLatestAlertPrices(
    uniqueSymbols: string[],
    deps?: FetchLatestAlertPricesDeps
  ): Promise<Map<string, number>> {
    const prices = new Map<string, number>();
    if (uniqueSymbols.length === 0) return prices;

    const binanceSymbols: string[] = [];
    const krakenSymbols: string[] = [];
    const kucoinSymbols: string[] = [];
    const okxSymbols: string[] = [];
    const dexSymbols: string[] = [];
    const yahooSymbols: string[] = [];
    const ratioSymbols: string[] = [];

    for (const sym of uniqueSymbols) {
      const source = resolveServerAlertSource(sym);
      if (source === 'ratio') ratioSymbols.push(sym);
      else if (source === 'binance') binanceSymbols.push(sym);
      else if (source === 'kraken') krakenSymbols.push(sym);
      else if (source === 'kucoin') kucoinSymbols.push(sym);
      else if (source === 'okx') okxSymbols.push(sym);
      else if (source === 'dex') dexSymbols.push(sym);
      else yahooSymbols.push(sym);
    }

    const tasks: Promise<void>[] = [];

    if (ratioSymbols.length > 0 && deps?.fetchRatioQuotes) {
      const fetchRatioQuotes = deps.fetchRatioQuotes;
      tasks.push(
        (async () => {
          const ratioQuotes = await fetchRatioQuotes(ratioSymbols);
          for (const [sym, q] of Object.entries(ratioQuotes)) {
            if (q && typeof q.price === 'number' && Number.isFinite(q.price) && q.price > 0) {
              prices.set(sym, q.price);
            }
          }
        })()
      );
    }

    // 1. Binance (1 snapshot fetch for all Binance alerts + targeted fallback for slash/new pairs)
    if (binanceSymbols.length > 0) {
      tasks.push(
        (async () => {
          let snapshots = new Map<string, TickerSnapshot>();
          try {
            snapshots = await getBinanceTickerSnapshots();
          } catch {
            // Fall through to per-symbol ticker/price fallback
          }
          const missing: Array<{ original: string; normalized: string }> = [];
          for (const sym of binanceSymbols) {
            const normalized = normalizeBinanceSymbolServer(sym);
            if (!normalized) continue;
            const snap = snapshots.get(normalized);
            if (snap && Number.isFinite(snap.price) && snap.price > 0) {
              prices.set(sym, snap.price);
            } else {
              missing.push({ original: sym, normalized });
            }
          }
          if (missing.length > 0) {
            await Promise.allSettled(
              missing.slice(0, 12).map(async ({ original, normalized }) => {
                const { status, data } = await fetchJsonWithTimeout(
                  `${BINANCE_BASE_URL}/ticker/price?symbol=${encodeURIComponent(normalized)}`,
                  6000,
                  'application/json',
                  fetchFn
                );
                if (status === 200) {
                  const verifiedPrice = extractVerifiedBulkBinanceFallbackPrice(original, data);
                  if (verifiedPrice !== null) {
                    prices.set(original, verifiedPrice);
                  }
                }
              })
            );
          }
        })()
      );
    }

    // 2a. Kraken Spot (1 snapshot fetch for all Kraken alerts)
    if (krakenSymbols.length > 0) {
      tasks.push(
        (async () => {
          try {
            const snapshots = await getKrakenTickerSnapshots();
            for (const sym of krakenSymbols) {
              const match = KRAKEN_SYMBOL_REGEX.exec(sym.trim().toUpperCase());
              if (!match) continue;
              const snap = snapshots.get(match[1]);
              if (snap && Number.isFinite(snap.price) && snap.price > 0) {
                prices.set(sym, snap.price);
              }
            }
          } catch {
            // Ignore transient Kraken error
          }
        })()
      );
    }

    // 2b. KuCoin Spot (1 snapshot fetch for all KuCoin alerts)
    if (kucoinSymbols.length > 0) {
      tasks.push(
        (async () => {
          try {
            const snapshots = await getKucoinTickerSnapshots();
            for (const sym of kucoinSymbols) {
              const match = KUCOIN_SYMBOL_REGEX.exec(sym.trim().toUpperCase());
              if (!match) continue;
              const snap = snapshots.get(match[1]);
              if (snap && Number.isFinite(snap.price) && snap.price > 0) {
                prices.set(sym, snap.price);
              }
            }
          } catch {
            // Ignore transient KuCoin error
          }
        })()
      );
    }

    // 2c. OKX (1 snapshot fetch for all OKX alerts)
    if (okxSymbols.length > 0) {
      tasks.push(
        (async () => {
          try {
            const snapshots = await getOkxTickerSnapshots();
            for (const sym of okxSymbols) {
              const match = OKX_SYMBOL_REGEX.exec(sym.trim().toUpperCase());
              if (!match) continue;
              const snap = snapshots.get(match[1]);
              if (snap && Number.isFinite(snap.price) && snap.price > 0) {
                prices.set(sym, snap.price);
              }
            }
          } catch {
            // Ignore transient OKX error
          }
        })()
      );
    }

    // 3. DEX (DexScreener batched by chain + GeckoTerminal pool fallback)
    if (dexSymbols.length > 0) {
      tasks.push(
        (async () => {
          const now = getNow();
          const missingItems: Array<{ symbol: string; network: DexNetwork; poolAddress: string }> =
            [];
          const missingByChain = new Map<
            string,
            Array<{ symbol: string; network: DexNetwork; poolAddress: string }>
          >();

          for (const sym of dexSymbols) {
            const cached = dexQuoteCache.get(sym);
            if (cached && now - cached.cachedAt < DEX_QUOTE_CACHE_TTL_MS && cached.quote.price > 0) {
              prices.set(sym, cached.quote.price);
              continue;
            }
            const match = DEX_SYMBOL_REGEX.exec(sym);
            if (!match) continue;
            const network = match[1] as DexNetwork;
            const poolAddress = match[3];
            const item = { symbol: sym, network, poolAddress };
            missingItems.push(item);
            const dsChain = DEX_NETWORK_CONFIG[network].dsChain;
            const bucket = missingByChain.get(dsChain) ?? [];
            bucket.push(item);
            missingByChain.set(dsChain, bucket);
          }

          await Promise.allSettled(
            Array.from(missingByChain.entries()).map(async ([dsChain, items]) => {
              const addresses = items.map((i) => i.poolAddress).join(',');
              const url = `${DEXSCREENER_BASE_URL}/pairs/${dsChain}/${addresses}`;
              const { status, data } = await fetchJsonWithTimeout(
                url,
                8000,
                'application/json',
                fetchFn
              );
              if (status !== 200 || !data || typeof data !== 'object') return;
              const payload = data as { pairs?: DexScreenerPairRaw[]; pair?: DexScreenerPairRaw };
              const pairsList: DexScreenerPairRaw[] = Array.isArray(payload.pairs)
                ? payload.pairs
                : payload.pair
                  ? [payload.pair]
                  : [];
              const byPoolLower = new Map<string, DexScreenerPairRaw>();
              for (const p of pairsList) {
                if (typeof p?.pairAddress === 'string') {
                  byPoolLower.set(p.pairAddress.toLowerCase(), p);
                }
              }
              for (const item of items) {
                const matched = byPoolLower.get(item.poolAddress.toLowerCase());
                const price = Number(matched?.priceUsd);
                if (Number.isFinite(price) && price > 0) {
                  prices.set(item.symbol, price);
                }
              }
            })
          );

          const stillMissing = missingItems.filter((item) => !prices.has(item.symbol));
          if (stillMissing.length > 0) {
            await Promise.allSettled(
              stillMissing.slice(0, 8).map(async (item) => {
                const gtSlug = DEX_NETWORK_CONFIG[item.network].gtSlug;
                const url = `${GECKOTERMINAL_BASE_URL}/networks/${gtSlug}/pools/${encodeURIComponent(
                  item.poolAddress
                )}`;
                const { status, data } = await fetchJsonWithTimeout(
                  url,
                  8000,
                  'application/json;version=20230302',
                  fetchFn
                );
                if (status !== 200 || !data || typeof data !== 'object') return;
                const pool = (data as { data?: GeckoPoolItemRaw }).data;
                const price = Number(pool?.attributes?.base_token_price_usd);
                if (Number.isFinite(price) && price > 0) {
                  prices.set(item.symbol, price);
                }
              })
            );
          }
        })()
      );
    }

    // 4. Yahoo Finance (stocks, ETFs like SPY, continuous futures 1! -> =F)
    if (yahooSymbols.length > 0) {
      tasks.push(
        (async () => {
          const byYahooUpstream = new Map<string, string[]>();
          for (const sym of yahooSymbols) {
            const upstream = toYahooFinanceSymbol(sym);
            const group = byYahooUpstream.get(upstream) ?? [];
            group.push(sym);
            byYahooUpstream.set(upstream, group);
          }
          await Promise.allSettled(
            Array.from(byYahooUpstream.entries()).map(async ([upstream, origSymbols]) => {
              try {
                const quote = await fetchYahooStockQuote(upstream);
                if (quote && Number.isFinite(quote.price) && quote.price > 0) {
                  for (const orig of origSymbols) {
                    prices.set(orig, quote.price);
                  }
                }
              } catch {
                // Ignore transient Yahoo error for individual symbol
              }
            })
          );
        })()
      );
    }

    await Promise.allSettled(tasks);
    return prices;
  }

  /**
   * Fetches historical OHLC candles for a `(symbol, timeframe)` across all market feeds
   * (Binance including slash pairs, OKX, Kraken, KuCoin, GeckoTerminal DEX, Yahoo Finance
   * including 1! -> =F, and synthetic ratios) for dynamic EMA alert evaluation on both
   * `/api/cron/check-alerts` and `/api/alerts/ema-evaluate`.
   */
  async function fetchAlertTimeframeBars(
    symbol: string,
    timeframe: CronAlertTimeframe,
    deps?: FetchAlertTimeframeBarsDeps
  ): Promise<OhlcBarRecord[]> {
    const cacheKey = `${symbol}::${timeframe}`;
    const now = getNow();
    const ttlMs =
      timeframe === '1d' || timeframe === '1w' || timeframe === '1M' ? 90 * 1000 : 25 * 1000;
    const cached = alertCandleCache.get(cacheKey);
    if (cached && now - cached.cachedAt < cached.ttlMs) {
      return cached.bars;
    }

    let bars: OhlcBarRecord[] = [];
    const source = resolveServerAlertSource(symbol);

    try {
      if (source === 'ratio') {
        const parsedRatio = parseRatioSymbol(symbol);
        if (parsedRatio && deps?.fetchRatioLegBars) {
          const [resA, resB] = await Promise.all([
            deps.fetchRatioLegBars(parsedRatio.numerator, timeframe as TimeframeInterval),
            deps.fetchRatioLegBars(parsedRatio.denominator, timeframe as TimeframeInterval),
          ]);
          bars = alignAndBuildRatioBars(resA.bars, resB.bars, timeframe as TimeframeInterval);
        }
      } else if (source === 'dex') {
        const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
        if (dexMatch) {
          const network = dexMatch[1] as DexNetwork;
          const poolAddress = dexMatch[3];
          const runFetch = () => fetchDexKlines(network, poolAddress, timeframe);
          const res = deps?.enqueueDexFetch ? await deps.enqueueDexFetch(runFetch) : await runFetch();
          bars = res.bars;
        }
      } else if (source === 'kraken') {
        const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        if (krakenMatch) {
          const res = await fetchKrakenKlinesServer(krakenMatch[1], timeframe);
          bars = res.bars;
        }
      } else if (source === 'kucoin') {
        const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        if (kucoinMatch) {
          const res = await fetchKucoinKlinesServer(kucoinMatch[1], timeframe);
          bars = res.bars;
        }
      } else if (source === 'okx') {
        const okxMatch = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        const mappedBar = OKX_BAR_MAP[timeframe];
        if (okxMatch && mappedBar) {
          const instId = okxMatch[1];
          const url = new URL(`${OKX_BASE_URL}/market/candles`);
          url.searchParams.set('instId', instId);
          url.searchParams.set('bar', mappedBar);
          url.searchParams.set('limit', '300');
          const { status, data } = await fetchJsonWithTimeout(
            url.toString(),
            10000,
            'application/json',
            fetchFn
          );
          if (status === 200 && data && typeof data === 'object') {
            const payload = data as { code?: string; data?: unknown[] };
            if (payload.code === '0' && Array.isArray(payload.data)) {
              bars = normalizeBinanceKlineRows(payload.data);
            }
          }
        }
      } else if (source === 'binance') {
        const normalized = normalizeBinanceSymbolServer(symbol);
        if (normalized && ALLOWED_INTERVALS.has(timeframe)) {
          const url = new URL(`${BINANCE_BASE_URL}/klines`);
          url.searchParams.set('symbol', normalized);
          url.searchParams.set('interval', timeframe);
          url.searchParams.set('limit', '500');
          const { status, data } = await fetchJsonWithTimeout(
            url.toString(),
            10000,
            'application/json',
            fetchFn
          );
          if (status === 200 && Array.isArray(data)) {
            bars = normalizeBinanceKlineRows(data);
          }
        }
      } else {
        const res = await fetchYahooStockKlines(symbol, timeframe);
        bars = res.bars;
      }
    } catch (err) {
      console.warn(
        '[alerts] Historical candle fetch failed:',
        symbol,
        timeframe,
        err instanceof Error ? err.message : err
      );
      return cached?.bars ?? [];
    }

    if (bars.length > 0) {
      if (alertCandleCache.size > 240) {
        const oldest = alertCandleCache.keys().next().value;
        if (oldest) alertCandleCache.delete(oldest);
      }
      alertCandleCache.set(cacheKey, { bars, cachedAt: now, ttlMs });
    }
    return bars;
  }

  return {
    dexQuoteCache,
    alertCandleCache,
    klinesCache,
    utcDayOpenCache,
    getCachedUtcDayOpen,
    setCachedUtcDayOpen,
    setDexQuoteCacheEntry,
    getCachedKlines,
    setCachedKlines,
    getBinancePairs,
    getBinanceTickerSnapshots,
    getBinanceTradingDaySnapshots,
    getBinanceCatalogTradingDaySnapshots,
    getOkxPairs,
    getOkxTickerSnapshots,
    getKrakenPairs,
    getKrakenTickerSnapshots,
    fetchKrakenKlinesServer,
    getKucoinPairs,
    getKucoinTickerSnapshots,
    getKucoinUtcDayOpen,
    getDexUtcDayOpen,
    fetchKucoinKlinesServer,
    fetchGeckoTerminalTokenPoolsForNetwork,
    searchDexTokens,
    fetchDexKlines,
    fetchYahooJson,
    searchYahooStocks,
    fetchYahooStockKlines,
    fetchYahooStockQuote,
    fetchLatestAlertPrices,
    fetchAlertTimeframeBars,
  };
}

export type MarketDataService = ReturnType<typeof createMarketDataService>;
