import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ALERT_OUTLIER_DEVIATION_THRESHOLD,
  ALERT_SPOT_REJECTION_COOLDOWN_MS,
  computeRelativePriceDeviation,
  evaluateEmaAlertOnBars,
  evaluateServerAlertTrigger,
  formatTelegramAlertMessage,
  formatTelegramSymbolLabel,
  formatTelegramTestMessage,
  getLatestEmaValue,
  isCronAlertTimeframe,
  isCronEmaCondition,
  isCronStaticCondition,
  isLivePricePlausibleForBars,
  needsFreshSpotConfirmation,
  resolveServerAlertSource,
  validateConfirmedSpotTrigger,
  verifyUpstreamSpotSymbolMatch,
  type CronAlertCondition,
  type CronAlertSource,
  type CronAlertTimeframe,
  type CronAlertTriggerOn,
  type CronAlertType,
} from './src/utils/cronAlerts.ts';
import type { MarketBriefSettings, TickerQuote, TimeframeInterval } from './src/types/trading.ts';
import {
  computeUtcDailyChange,
  extractTodayUtcDayOpen,
  getUtcDayKey,
} from './src/utils/market.ts';
import {
  alignAndBuildRatioBars,
  computeRatioQuote,
  inferRatioPrecisionFromBars,
  parseRatioSymbol,
} from './src/utils/ratio.ts';
import {
  classifyBriefAssetClass,
  computeApproachingAlerts,
  computeBriefSymbolTechnicals,
  computePeriodChangePctFromDailyBars,
  computePortfolioBriefSummary,
  computeWatchlistMovers,
  DEFAULT_MARKET_BRIEF_SETTINGS,
  FALLBACK_BRIEF_GEMINI_MODEL,
  formatMarketBriefDateLabel,
  formatTelegramMarketBriefMessages,
  generateGeminiMarketRecap,
  PRIMARY_BRIEF_GEMINI_MODEL,
  resolveMarketBriefTimeZone,
  sanitizeMarketBriefSettings,
  shouldRunMarketBrief,
  type BriefAlertInput,
  type BriefPortfolioHoldingInput,
  type BriefSymbolTechnicals,
  type BriefWatchlistQuote,
  type MarketBriefPayload,
} from './src/utils/marketBrief.ts';
import {
  checkOwnerAccess,
  evaluateCronSecret,
  getOwnerStartupWarning,
  InMemoryRateLimiter,
  normalizeClientIp,
  parseOwnerAllowlistConfig,
  type CronSecretEvaluation,
} from './src/utils/serverSecurity.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const PAIRS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const LATEST_KLINES_CACHE_TTL_MS = 10 * 1000; // 10 seconds
const HISTORY_KLINES_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes for historical pages
const BINANCE_BASE_URL = 'https://data-api.binance.vision/api/v3';
const BINANCE_TICKERS_CACHE_TTL_MS = 20 * 1000; // 20 seconds
const OKX_BASE_URL = 'https://www.okx.com/api/v5';
const OKX_TICKERS_CACHE_TTL_MS = 20 * 1000; // 20 seconds
const OKX_LATEST_KLINES_CACHE_TTL_MS = 8 * 1000; // 8 seconds
const OKX_INST_ID_REGEX = /^[A-Z0-9]{1,20}-(USDT|USDC|EUR)$/;
const KRAKEN_BASE_URL = 'https://api.kraken.com/0/public';
const KRAKEN_TICKERS_CACHE_TTL_MS = 20 * 1000; // 20 seconds
const KRAKEN_LATEST_KLINES_CACHE_TTL_MS = 10 * 1000; // 10 seconds
const KRAKEN_PAIR_ID_REGEX = /^[A-Z0-9]{1,20}-(USD|USDT|USDC|EUR)$/;
const KRAKEN_ALLOWED_QUOTES = new Set(['USD', 'USDT', 'USDC', 'EUR']);
const KUCOIN_BASE_URL = 'https://api.kucoin.com/api/v1';
const KUCOIN_TICKERS_CACHE_TTL_MS = 20 * 1000; // 20 seconds
const KUCOIN_LATEST_KLINES_CACHE_TTL_MS = 10 * 1000; // 10 seconds
const KUCOIN_INST_ID_REGEX = /^[A-Z0-9]{1,20}-(USDT|USDC|EUR)$/;
const DEXSCREENER_BASE_URL = 'https://api.dexscreener.com/latest/dex';
const DEX_SEARCH_MIN_LIQUIDITY_USD = 50_000;
const GECKOTERMINAL_BASE_URL = 'https://api.geckoterminal.com/api/v2';
const DEX_SEARCH_CACHE_TTL_MS = 30 * 1000; // 30 seconds
const DEX_QUOTE_CACHE_TTL_MS = 5 * 1000; // 5 seconds
const DEX_LATEST_KLINES_CACHE_TTL_MS = 15 * 1000; // 15 seconds
const YAHOO_SEARCH_URL = 'https://query1.finance.yahoo.com/v1/finance/search';
const YAHOO_CHART_BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart';
const YAHOO_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const STOCK_SEARCH_CACHE_TTL_MS = 60 * 1000; // 60 seconds
const STOCK_QUOTE_CACHE_TTL_MS = 15 * 1000; // 15 seconds
const STOCK_LATEST_KLINES_CACHE_TTL_MS = 20 * 1000; // 20 seconds
const ALLOWED_QUOTES = new Set(['USDT', 'USDC', 'EUR']);
const ALLOWED_INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M']);
const OKX_BAR_MAP: Record<string, string> = {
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
const KRAKEN_INTERVAL_MAP: Record<string, { minutes: number; aggregateMonthly: boolean }> = {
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
const KUCOIN_INTERVAL_MAP: Record<string, string> = {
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
const ALLOWED_STOCK_QUOTE_TYPES = new Set(['EQUITY', 'ETF', 'INDEX', 'MUTUALFUND', 'FUTURE']);
const STOCK_SYMBOL_REGEX = /^[A-Z0-9^][A-Z0-9.\-^]{0,19}$/;
const TRADINGVIEW_FUTURES_REGEX = /^([A-Z0-9]{1,10})1!$/;
const YAHOO_FUTURES_REGEX = /^([A-Z0-9]{1,10})=F$/;

const KNOWN_FUTURES_METADATA: Record<string, { name: string; exchange: string }> = {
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

function isYahooInstrumentSymbol(symbol: string): boolean {
  return (
    STOCK_SYMBOL_REGEX.test(symbol) ||
    TRADINGVIEW_FUTURES_REGEX.test(symbol) ||
    YAHOO_FUTURES_REGEX.test(symbol)
  );
}

function getFuturesRootServer(symbol: string): string | null {
  const upper = symbol.trim().toUpperCase();
  const tvMatch = TRADINGVIEW_FUTURES_REGEX.exec(upper);
  if (tvMatch) return tvMatch[1];
  const yahooMatch = YAHOO_FUTURES_REGEX.exec(upper);
  if (yahooMatch) return yahooMatch[1];
  return null;
}

function toYahooFinanceSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  const tvMatch = TRADINGVIEW_FUTURES_REGEX.exec(upper);
  if (tvMatch) {
    return `${tvMatch[1]}=F`;
  }
  return upper;
}

const DEFAULT_PRIORITY = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'LINKUSDT', 'BTCEUR'];
const DEFAULT_KRAKEN_PRIORITY = [
  'KRAKEN:XMR-USD',
  'KRAKEN:XMR-USDT',
  'KRAKEN:XMR-EUR',
  'KRAKEN:BTC-USD',
  'KRAKEN:ETH-USD',
  'KRAKEN:SOL-USD',
];
const DEFAULT_KUCOIN_PRIORITY = [
  'KUCOIN:XMR-USDT',
  'KUCOIN:BTC-USDT',
  'KUCOIN:ETH-USDT',
  'KUCOIN:SOL-USDT',
  'KUCOIN:XMR-USDC',
  'KUCOIN:HYPE-USDT',
];
const DEFAULT_OKX_PRIORITY = ['OKX:LIT-USDT', 'OKX:BTC-USDT', 'OKX:ETH-USDT', 'OKX:SOL-USDT', 'OKX:HYPE-USDT', 'OKX:SUI-USDT'];
const DEFAULT_EVM_NETWORKS: DexNetwork[] = ['eth', 'base', 'arbitrum', 'bsc'];

type DexNetwork =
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

const DEX_NETWORK_CONFIG: Record<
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

const DS_CHAIN_TO_NETWORK = new Map<string, DexNetwork>(
  Object.entries(DEX_NETWORK_CONFIG).map(([net, cfg]) => [cfg.dsChain, net as DexNetwork])
);

const DEX_SYMBOL_REGEX =
  /^DEX:(solana|eth|base|arbitrum|bsc|polygon|avax|optimism|sui|ton):([A-Z0-9]{1,16}):([a-zA-Z0-9]{20,66})$/;

interface MarketPairRecord {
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

interface OhlcBarRecord {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface DexQuoteRecord {
  symbol: string;
  price: number;
  changePct: number;
  priceChange?: number;
  utcDayOpen?: number;
  utcDayKey?: string;
  volume24h?: number;
  updatedAt: number;
}

interface BinanceFilterRaw {
  filterType?: string;
  tickSize?: string;
  stepSize?: string;
}

interface BinanceSymbolRaw {
  symbol?: string;
  status?: string;
  baseAsset?: string;
  quoteAsset?: string;
  isSpotTradingAllowed?: boolean;
  filters?: BinanceFilterRaw[];
}

interface DexScreenerPairRaw {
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

interface StockSearchItem {
  symbol: string;
  name: string;
  exchange: string;
  quoteType: string;
  assetType: 'stock';
}

interface StockQuoteRecord {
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

interface YahooSearchQuoteRaw {
  symbol?: string;
  shortname?: string;
  longname?: string;
  exchDisp?: string;
  exchange?: string;
  quoteType?: string;
}

interface YahooChartResponseRaw {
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

interface OkxInstrumentRaw {
  instId?: string;
  baseCcy?: string;
  quoteCcy?: string;
  state?: string;
  tickSz?: string;
  lotSz?: string;
}

interface OkxTickerRaw {
  instId?: string;
  last?: string;
  sodUtc0?: string;
  open24h?: string;
  high24h?: string;
  low24h?: string;
  vol24h?: string;
  volCcy24h?: string;
}

interface GeckoIncludedItemRaw {
  id?: string;
  type?: string;
  attributes?: {
    address?: string;
    name?: string;
    symbol?: string;
    image_url?: string;
  };
}

interface GeckoPoolItemRaw {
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

interface TickerSnapshot {
  price: number;
  change24h: number;
  priceChange?: number;
  utcDayOpen?: number;
  utcDayKey?: string;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
}

const BINANCE_TRADING_DAY_CACHE_TTL_MS = 10 * 1000; // 10 seconds
const BINANCE_CATALOG_TRADING_DAY_TTL_MS = 60 * 1000; // 60 seconds
const UTC_DAY_OPEN_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (always invalidated on new UTC date)

const binanceTradingDayCache = new Map<string, { snap: TickerSnapshot; cachedAt: number }>();
let binanceCatalogTradingDayCache: {
  bySymbol: Map<string, TickerSnapshot>;
  utcDayKey: string;
  cachedAt: number;
} | null = null;
const utcDayOpenCache = new Map<string, { open: number; cachedAt: number }>();

function getCachedUtcDayOpen(symbol: string, todayKey: string, nowMs: number): number | null {
  const key = `${symbol}:${todayKey}`;
  const cached = utcDayOpenCache.get(key);
  if (cached && nowMs - cached.cachedAt < UTC_DAY_OPEN_CACHE_TTL_MS && cached.open > 0) {
    return cached.open;
  }
  return null;
}

function setCachedUtcDayOpen(symbol: string, todayKey: string, open: number, nowMs: number): void {
  if (!Number.isFinite(open) || open <= 0) return;
  if (utcDayOpenCache.size > 600) {
    const oldestKey = utcDayOpenCache.keys().next().value;
    if (oldestKey) utcDayOpenCache.delete(oldestKey);
  }
  utcDayOpenCache.set(`${symbol}:${todayKey}`, { open, cachedAt: nowMs });
}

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

interface KrakenPairMeta {
  pair: MarketPairRecord;
  upstreamKey: string;
  altname: string;
}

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

const klinesCache = new Map<
  string,
  {
    bars: OhlcBarRecord[];
    pricePrecision: number;
    volumePrecision: number;
    currency?: string;
    hasMore?: boolean;
    cachedAt: number;
    ttl: number;
  }
>();
const dexSearchCache = new Map<string, { pairs: MarketPairRecord[]; cachedAt: number }>();
const MAX_DEX_QUOTE_CACHE_ENTRIES = 500;
const dexQuoteCache = new Map<string, { quote: DexQuoteRecord; cachedAt: number }>();
const stockSearchCache = new Map<string, { results: StockSearchItem[]; cachedAt: number }>();
const stockQuoteCache = new Map<string, { quote: StockQuoteRecord; cachedAt: number }>();

function setDexQuoteCacheEntry(symbol: string, quote: DexQuoteRecord, cachedAt: number): void {
  if (dexQuoteCache.has(symbol)) {
    dexQuoteCache.delete(symbol);
  } else if (dexQuoteCache.size >= MAX_DEX_QUOTE_CACHE_ENTRIES) {
    const oldest = dexQuoteCache.keys().next().value;
    if (oldest !== undefined) dexQuoteCache.delete(oldest);
  }
  dexQuoteCache.set(symbol, { quote, cachedAt });
}

function stepSizeToPrecision(stepSize: string | undefined, fallback: number): number {
  if (!stepSize) return fallback;
  const trimmed = stepSize.replace(/0+$/, '');
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx === -1) return 0;
  return Math.max(0, Math.min(8, trimmed.length - dotIdx - 1));
}

function inferPricePrecision(price: number): number {
  if (!Number.isFinite(price) || price === 0) return 2;
  const abs = Math.abs(price);
  if (abs >= 1000) return 2;
  if (abs >= 10) return 3;
  if (abs >= 0.1) return 4;
  if (abs >= 0.001) return 6;
  return 8;
}

function normalizeBinanceExchangeInfo(symbols: BinanceSymbolRaw[]): MarketPairRecord[] {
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

async function getBinancePairs(forceRefresh = false): Promise<{
  pairs: MarketPairRecord[];
  bySymbol: Map<string, MarketPairRecord>;
  cachedAt: number;
}> {
  const now = Date.now();
  if (!forceRefresh && pairsCache && now - pairsCache.cachedAt < PAIRS_CACHE_TTL_MS) {
    return pairsCache;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${BINANCE_BASE_URL}/exchangeInfo`, {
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
  const now = Date.now();
  if (binanceTickersCache && now - binanceTickersCache.cachedAt < BINANCE_TICKERS_CACHE_TTL_MS) {
    return binanceTickersCache.bySymbol;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${BINANCE_BASE_URL}/ticker/24hr?type=MINI`, {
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

interface BinanceTradingDayRaw {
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

/**
 * Fetches TradingView-style 00:00 UTC daily session stats for specific Binance Spot symbols
 * using Binance's GET /api/v3/ticker/tradingDay (chunked up to 100 symbols per request),
 * with an automatic 1D kline open fallback if any requested symbol is missing.
 */
async function getBinanceTradingDaySnapshots(
  symbols: readonly string[]
): Promise<Map<string, TickerSnapshot>> {
  const now = Date.now();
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
      const { status, data } = await fetchJsonWithTimeout(url.toString(), 8000);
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
              ...(priceChange !== undefined && Number.isFinite(priceChange) ? { priceChange } : {}),
              ...(Number.isFinite(open) && open > 0 ? { utcDayOpen: open, utcDayKey: todayKey } : {}),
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
            const { status, data } = await fetchJsonWithTimeout(klineUrl, 6000);
            if (status !== 200 || !Array.isArray(data) || data.length === 0) return;
            const row = data[0];
            if (!Array.isArray(row) || row.length < 6) return;
            const ts = Number(row[0]);
            const open = Number(row[1]);
            const high = Number(row[2]);
            const low = Number(row[3]);
            const close = Number(row[4]);
            const volume = Number(row[5]);
            if (!Number.isFinite(close) || close <= 0 || !Number.isFinite(open) || open <= 0) return;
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
  const now = Date.now();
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
  const now = Date.now();
  if (!forceRefresh && okxPairsCache && now - okxPairsCache.cachedAt < PAIRS_CACHE_TTL_MS) {
    return okxPairsCache;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${OKX_BASE_URL}/public/instruments?instType=SPOT`, {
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
  const now = Date.now();
  if (okxTickersCache && now - okxTickersCache.cachedAt < OKX_TICKERS_CACHE_TTL_MS) {
    return okxTickersCache.byInstId;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${OKX_BASE_URL}/market/tickers?instType=SPOT`, {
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
      const refOpen = hasUtcOpen ? sodUtc0 : Number.isFinite(open24h) && open24h > 0 ? open24h : NaN;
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

const KRAKEN_ASSET_ALIASES_SERVER: Record<string, string> = {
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

function normalizeKrakenAssetCodeServer(raw: string): string {
  const upper = (raw || '').trim().toUpperCase();
  if (!upper) return '';
  if (KRAKEN_ASSET_ALIASES_SERVER[upper]) return KRAKEN_ASSET_ALIASES_SERVER[upper];
  if (upper.length === 4 && (upper.startsWith('X') || upper.startsWith('Z'))) {
    const stripped = upper.slice(1);
    return KRAKEN_ASSET_ALIASES_SERVER[stripped] ?? stripped;
  }
  return upper;
}

interface KrakenAssetPairRaw {
  altname?: string;
  wsname?: string;
  base?: string;
  quote?: string;
  status?: string;
  pair_decimals?: number;
  lot_decimals?: number;
}

interface KrakenTickerRaw {
  c?: [string, string];
  o?: string;
  h?: [string, string];
  l?: [string, string];
  v?: [string, string];
  p?: [string, string];
}

async function getKrakenPairs(forceRefresh = false): Promise<{
  pairs: MarketPairRecord[];
  byPairId: Map<string, KrakenPairMeta>;
  byUpstreamKey: Map<string, KrakenPairMeta>;
  cachedAt: number;
}> {
  const now = Date.now();
  if (!forceRefresh && krakenPairsCache && now - krakenPairsCache.cachedAt < PAIRS_CACHE_TTL_MS) {
    return krakenPairsCache;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14000);
  try {
    const response = await fetch(`${KRAKEN_BASE_URL}/AssetPairs`, {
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
    if ((payload.error && payload.error.length > 0) || !payload.result || typeof payload.result !== 'object') {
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
  const now = Date.now();
  if (krakenTickersCache && now - krakenTickersCache.cachedAt < KRAKEN_TICKERS_CACHE_TTL_MS) {
    return krakenTickersCache.byPairId;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const [pairsData, response] = await Promise.all([
      getKrakenPairs(),
      fetch(`${KRAKEN_BASE_URL}/Ticker`, {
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

function normalizeKrakenOhlcRows(rows: unknown[]): OhlcBarRecord[] {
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

  const { status, data } = await fetchJsonWithTimeout(url.toString(), 12000);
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

interface KucoinSymbolRaw {
  symbol?: string;
  baseCurrency?: string;
  quoteCurrency?: string;
  enableTrading?: boolean;
  priceIncrement?: string;
  baseIncrement?: string;
}

interface KucoinTickerRaw {
  symbol?: string;
  last?: string;
  changeRate?: string;
  high?: string;
  low?: string;
  vol?: string;
  volValue?: string;
}

async function getKucoinPairs(forceRefresh = false): Promise<{
  pairs: MarketPairRecord[];
  byInstId: Map<string, MarketPairRecord>;
  cachedAt: number;
}> {
  const now = Date.now();
  if (!forceRefresh && kucoinPairsCache && now - kucoinPairsCache.cachedAt < PAIRS_CACHE_TTL_MS) {
    return kucoinPairsCache;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14000);
  try {
    const response = await fetch(`${KUCOIN_BASE_URL}/symbols`, {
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
  const now = Date.now();
  if (kucoinTickersCache && now - kucoinTickersCache.cachedAt < KUCOIN_TICKERS_CACHE_TTL_MS) {
    return kucoinTickersCache.byInstId;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${KUCOIN_BASE_URL}/market/allTickers`, {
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

async function getKucoinUtcDayOpen(instId: string, nowMs = Date.now()): Promise<number | null> {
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
  nowMs = Date.now()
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
      'application/json;version=20230302'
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

function normalizeKucoinCandleRows(rows: unknown[]): OhlcBarRecord[] {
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
      : Math.floor(Date.now() / 1000);
  // Request up to 1,450 bars per KuCoin page (KuCoin caps at 1,500; omitting startAt only returns 100)
  const startSec = Math.max(0, endSec - stepSec * 1450);

  const url = new URL(`${KUCOIN_BASE_URL}/market/candles`);
  url.searchParams.set('type', mappedType);
  url.searchParams.set('symbol', instId);
  url.searchParams.set('startAt', String(startSec));
  url.searchParams.set('endAt', String(endSec));

  const { status, data } = await fetchJsonWithTimeout(url.toString(), 12000);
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

function normalizeBinanceKlineRows(rows: unknown[]): OhlcBarRecord[] {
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

function normalizeGeckoTerminalRows(rows: unknown[]): OhlcBarRecord[] {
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

function aggregateDailyToWeekly(dailyBars: OhlcBarRecord[]): OhlcBarRecord[] {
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

function aggregateDailyToMonthly(dailyBars: OhlcBarRecord[]): OhlcBarRecord[] {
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

function normalizeDexScreenerPairs(rawPairs: DexScreenerPairRaw[], query: string): MarketPairRecord[] {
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
    const tokenAddress = typeof p.baseToken?.address === 'string' ? p.baseToken.address.trim() : '';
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

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 10000,
  acceptHeader = 'application/json'
): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: acceptHeader, 'User-Agent': 'VinnieView/2.0' },
    });
    const data = await response.json().catch(() => null);
    return { status: response.status, data };
  } finally {
    clearTimeout(timeout);
  }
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
    'application/json;version=20230302'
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
  const now = Date.now();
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
        10000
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
    const searchRes = await fetchJsonWithTimeout(searchUrl.toString(), 10000);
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

function mapIntervalToGeckoTerminal(interval: string): {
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

  let res = await fetchJsonWithTimeout(url.toString(), 12000);
  if (res.status === 429) {
    // Brief polite backoff on GeckoTerminal burst rate limit
    await new Promise((resolve) => setTimeout(resolve, 1200));
    res = await fetchJsonWithTimeout(url.toString(), 12000);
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

async function fetchYahooJson(url: string, timeoutMs = 10000): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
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

function aggregateHourlyTo4h(hourlyBars: OhlcBarRecord[]): OhlcBarRecord[] {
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

function normalizeYahooChartBars(
  timestamps: number[] | undefined,
  quote: {
    open?: Array<number | null>;
    high?: Array<number | null>;
    low?: Array<number | null>;
    close?: Array<number | null>;
    volume?: Array<number | null>;
  } | undefined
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

function getYahooIntervalSpec(interval: string): {
  yahooInterval: string;
  initialRange: string;
  pageWindowSec: number;
  maxLookbackSec: number | null;
  resample4h: boolean;
} {
  const DAY = 86400;
  switch (interval) {
    case '1m':
      return { yahooInterval: '1m', initialRange: '5d', pageWindowSec: 5 * DAY, maxLookbackSec: 28 * DAY, resample4h: false };
    case '5m':
      return { yahooInterval: '5m', initialRange: '1mo', pageWindowSec: 25 * DAY, maxLookbackSec: 58 * DAY, resample4h: false };
    case '15m':
      return { yahooInterval: '15m', initialRange: '1mo', pageWindowSec: 25 * DAY, maxLookbackSec: 58 * DAY, resample4h: false };
    case '1h':
      return { yahooInterval: '1h', initialRange: '6mo', pageWindowSec: 180 * DAY, maxLookbackSec: 720 * DAY, resample4h: false };
    case '4h':
      return { yahooInterval: '1h', initialRange: '1y', pageWindowSec: 180 * DAY, maxLookbackSec: 720 * DAY, resample4h: true };
    case '1d':
      return { yahooInterval: '1d', initialRange: '2y', pageWindowSec: 730 * DAY, maxLookbackSec: null, resample4h: false };
    case '1w':
      return { yahooInterval: '1wk', initialRange: '10y', pageWindowSec: 3650 * DAY, maxLookbackSec: null, resample4h: false };
    case '1M':
      return { yahooInterval: '1mo', initialRange: 'max', pageWindowSec: 7300 * DAY, maxLookbackSec: null, resample4h: false };
    default:
      return { yahooInterval: '1d', initialRange: '2y', pageWindowSec: 730 * DAY, maxLookbackSec: null, resample4h: false };
  }
}

async function searchYahooStocks(query: string): Promise<StockSearchItem[]> {
  const cleanQuery = query.trim();
  const upperQuery = cleanQuery.toUpperCase();
  const tvFuturesMatch = TRADINGVIEW_FUTURES_REGEX.exec(upperQuery);
  const yahooFuturesMatch = YAHOO_FUTURES_REGEX.exec(upperQuery);
  const futuresRoot = tvFuturesMatch ? tvFuturesMatch[1] : yahooFuturesMatch ? yahooFuturesMatch[1] : null;
  const preferredFuturesSymbol = tvFuturesMatch
    ? `${tvFuturesMatch[1]}1!`
    : yahooFuturesMatch
      ? `${yahooFuturesMatch[1]}=F`
      : null;
  const upstreamQuery = futuresRoot ? `${futuresRoot}=F` : cleanQuery;

  const cacheKey = upperQuery;
  const now = Date.now();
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
      futuresRoot && (rawSym === targetYahooFuturesSymbol || mappedSymbol === preferredFuturesSymbol)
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
          name: (liveMeta?.name || known?.name || `${futuresRoot} Continuous Futures`).slice(0, 100),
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
  const nowSec = Math.floor(Date.now() / 1000);
  const url = new URL(`${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSymbol)}`);
  url.searchParams.set('interval', spec.yahooInterval);
  url.searchParams.set('includePrePost', 'false');

  if (endTimeMs !== undefined) {
    const period2 = Math.floor(endTimeMs / 1000);
    const minAllowedStart =
      spec.maxLookbackSec !== null ? nowSec - spec.maxLookbackSec : 0;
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
  const currency = typeof meta?.currency === 'string' && meta.currency ? meta.currency.toUpperCase() : 'USD';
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
      spec.maxLookbackSec !== null ? nowSec - spec.maxLookbackSec + 86400 : firstTradeSec + 86400;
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

async function fetchYahooStockQuote(symbol: string): Promise<StockQuoteRecord | null> {
  const requestedSymbol = symbol.trim().toUpperCase();
  const yahooSymbol = toYahooFinanceSymbol(requestedSymbol);
  const now = Date.now();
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
    typeof meta.previousClose === 'number' && Number.isFinite(meta.previousClose) && meta.previousClose > 0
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
  const currency = typeof meta.currency === 'string' && meta.currency ? meta.currency.toUpperCase() : 'USD';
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

// ============================================================================
// Portfolio Analytics Engine (POST /api/portfolio/analytics)
// ============================================================================

type PortfolioAnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'all';

const ALLOWED_ANALYTICS_RANGES = new Set<PortfolioAnalyticsRange>([
  '24h',
  '7d',
  '30d',
  '90d',
  'all',
]);
const PORTFOLIO_24H_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes
const PORTFOLIO_LONG_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const FX_RATE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const BINANCE_SYMBOL_REGEX = /^[A-Z0-9]{1,16}(USDT|USDC|EUR)$/;
const KRAKEN_SYMBOL_REGEX = /^KRAKEN:([A-Z0-9]{1,20}-(USD|USDT|USDC|EUR))$/;
const KUCOIN_SYMBOL_REGEX = /^KUCOIN:([A-Z0-9]{1,20}-(USDT|USDC|EUR))$/;
const OKX_SYMBOL_REGEX = /^OKX:([A-Z0-9]{1,20}-(USDT|USDC|EUR))$/;
const CURRENCY_CODE_REGEX = /^[A-Z]{3,6}$/;

function normalizeBinanceSymbolServer(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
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

const FALLBACK_FX_RATES_TO_USD: Record<string, number> = {
  USD: 1,
  USDT: 1,
  USDC: 1,
  EUR: 1.085,
  GBP: 1.27,
  CHF: 1.13,
  CAD: 0.72,
  AUD: 0.65,
  JPY: 0.0066,
  HKD: 0.128,
  SEK: 0.094,
  NOK: 0.092,
  DKK: 0.145,
  SGD: 0.745,
  INR: 0.0119,
  KRW: 0.00072,
  BRL: 0.175,
};

interface PortfolioAnalyticsTransactionInput {
  type: 'buy' | 'sell';
  quantity: number;
  price: number;
  fee: number;
  date: number;
}

interface PortfolioAnalyticsHoldingInput {
  symbol: string;
  assetType: 'crypto' | 'stock';
  quantity: number;
  avgBuyPrice: number;
  currency: string;
  transactions?: PortfolioAnalyticsTransactionInput[];
}

const portfolioCandleCache = new Map<
  string,
  { bars: OhlcBarRecord[]; cachedAt: number; ttl: number }
>();
const fxRateCache = new Map<string, { rate: number; cachedAt: number }>();

// Serialized queue for GeckoTerminal DEX OHLCV fetches to avoid free-tier 429 bursts
let dexAnalyticsQueueTail: Promise<void> = Promise.resolve();
let lastDexAnalyticsFetchAt = 0;

function enqueueDexAnalyticsFetch<T>(task: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const waitMs = Math.max(0, 360 - (Date.now() - lastDexAnalyticsFetchAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastDexAnalyticsFetchAt = Date.now();
    return task();
  };
  const next = dexAnalyticsQueueTail.then(run, run);
  dexAnalyticsQueueTail = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function isValidAnalyticsSymbol(symbol: string): boolean {
  if (!symbol || symbol.length > 110) return false;
  return (
    normalizeBinanceSymbolServer(symbol) !== null ||
    KRAKEN_SYMBOL_REGEX.test(symbol) ||
    KUCOIN_SYMBOL_REGEX.test(symbol) ||
    OKX_SYMBOL_REGEX.test(symbol) ||
    DEX_SYMBOL_REGEX.test(symbol) ||
    isYahooInstrumentSymbol(symbol)
  );
}

async function getLiveFxRateToUsd(currencyRaw: string): Promise<{ rate: number; live: boolean }> {
  const cur = currencyRaw.trim().toUpperCase();
  if (!cur || cur === 'USD' || cur === 'USDT' || cur === 'USDC') {
    return { rate: 1, live: true };
  }
  if (!CURRENCY_CODE_REGEX.test(cur)) {
    return { rate: 1, live: false };
  }

  const now = Date.now();
  const cached = fxRateCache.get(cur);
  if (cached && now - cached.cachedAt < FX_RATE_CACHE_TTL_MS) {
    return { rate: cached.rate, live: true };
  }

  try {
    const pair = `${cur}USD=X`;
    const url = `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(pair)}?interval=1d&range=5d`;
    const { status, data } = await fetchYahooJson(url, 7000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as YahooChartResponseRaw;
      const result = payload.chart?.result?.[0];
      const meta = result?.meta;
      const closes = (result?.indicators?.quote?.[0]?.close ?? []).filter(
        (c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0
      );
      const rate =
        typeof meta?.regularMarketPrice === 'number' &&
        Number.isFinite(meta.regularMarketPrice) &&
        meta.regularMarketPrice > 0
          ? meta.regularMarketPrice
          : closes.length > 0
            ? closes[closes.length - 1]
            : NaN;
      if (Number.isFinite(rate) && rate > 0) {
        fxRateCache.set(cur, { rate, cachedAt: now });
        return { rate, live: true };
      }
    }
  } catch {
    // Fallback below
  }

  const fallback = FALLBACK_FX_RATES_TO_USD[cur] ?? 1;
  return { rate: fallback, live: false };
}

function setPortfolioCandleCache(key: string, bars: OhlcBarRecord[], ttl: number): void {
  if (portfolioCandleCache.size > 400) {
    const oldest = portfolioCandleCache.keys().next().value;
    if (oldest) portfolioCandleCache.delete(oldest);
  }
  portfolioCandleCache.set(key, { bars, cachedAt: Date.now(), ttl });
}

async function fetchPortfolioSymbolBars(
  symbol: string,
  assetType: 'crypto' | 'stock',
  granularity: 'hourly' | 'daily',
  ttlMs: number
): Promise<OhlcBarRecord[]> {
  const cacheKey = `${symbol}:${granularity}`;
  const now = Date.now();
  const cached = portfolioCandleCache.get(cacheKey);
  if (cached && now - cached.cachedAt < Math.min(cached.ttl, ttlMs)) {
    return cached.bars;
  }

  let bars: OhlcBarRecord[] = [];

  // 1. On-chain DEX pool (GeckoTerminal)
  const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
  if (dexMatch) {
    const network = dexMatch[1] as DexNetwork;
    const poolAddress = dexMatch[3];
    const interval = granularity === 'hourly' ? '1h' : '1d';
    const res = await enqueueDexAnalyticsFetch(() =>
      fetchDexKlines(network, poolAddress, interval)
    );
    bars = res.bars;
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 2a. Kraken Spot pair
  const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol);
  if (krakenMatch) {
    const intervalKey = granularity === 'hourly' ? '1h' : '1d';
    try {
      const res = await fetchKrakenKlinesServer(krakenMatch[1], intervalKey);
      bars = res.bars;
    } catch {
      bars = [];
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 2b. KuCoin Spot pair
  const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol);
  if (kucoinMatch) {
    const intervalKey = granularity === 'hourly' ? '1h' : '1d';
    try {
      const res = await fetchKucoinKlinesServer(kucoinMatch[1], intervalKey);
      bars = res.bars;
    } catch {
      bars = [];
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 2c. OKX Spot pair
  const okxMatch = OKX_SYMBOL_REGEX.exec(symbol);
  if (okxMatch) {
    const instId = okxMatch[1];
    const okxBar = granularity === 'hourly' ? '1H' : '1Dutc';
    const url = new URL(`${OKX_BASE_URL}/market/candles`);
    url.searchParams.set('instId', instId);
    url.searchParams.set('bar', okxBar);
    url.searchParams.set('limit', '300');
    const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as { code?: string; data?: unknown[] };
      if (payload.code === '0' && Array.isArray(payload.data)) {
        bars = normalizeBinanceKlineRows(payload.data);
      }
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 3. Binance Spot pair (also accepts slash-formatted pairs like HYPE/USDT)
  const normalizedBinance = assetType === 'crypto' ? normalizeBinanceSymbolServer(symbol) : null;
  if (normalizedBinance) {
    const interval = granularity === 'hourly' ? '1h' : '1d';
    const limit = granularity === 'hourly' ? '750' : '1000';
    const url = new URL(`${BINANCE_BASE_URL}/klines`);
    url.searchParams.set('symbol', normalizedBinance);
    url.searchParams.set('interval', interval);
    url.searchParams.set('limit', limit);
    const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
    if (status === 200 && Array.isArray(data)) {
      bars = normalizeBinanceKlineRows(data);
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 4. Yahoo Finance Stock / ETF / Futures
  if (isYahooInstrumentSymbol(symbol)) {
    const yahooSymbol = toYahooFinanceSymbol(symbol);
    const url = new URL(`${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSymbol)}`);
    if (granularity === 'hourly') {
      url.searchParams.set('interval', '1h');
      url.searchParams.set('range', '1mo');
    } else {
      url.searchParams.set('interval', '1d');
      url.searchParams.set('range', '2y');
    }
    url.searchParams.set('includePrePost', 'false');
    const { status, data } = await fetchYahooJson(url.toString(), 10000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as YahooChartResponseRaw;
      const result = payload.chart?.result?.[0];
      if (result) {
        bars = normalizeYahooChartBars(result.timestamp, result.indicators?.quote?.[0]);
      }
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  return [];
}

/**
 * Binary-search lookup returning the close price of the most recent bar at or
 * before `targetTs`. Naturally forward-fills stock/ETF prices across weekends
 * and after-hours timestamps so mixed crypto + equity portfolios never dip
 * artificially when stock markets are closed.
 */
function lookupPriceAtOrBefore(
  bars: OhlcBarRecord[],
  targetTs: number,
  fallbackFirstIfEarlier = true
): number | null {
  if (bars.length === 0) return null;
  if (targetTs < bars[0].timestamp) {
    return fallbackFirstIfEarlier ? bars[0].close : null;
  }
  let lo = 0;
  let hi = bars.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].timestamp <= targetTs) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const price = bars[best].close;
  return Number.isFinite(price) && price > 0 ? price : null;
}

function computeHorizonChangePct(
  latestPrice: number | null,
  bars: OhlcBarRecord[],
  nowMs: number,
  lookbackMs: number,
  maxStaleGapMs: number
): number | null {
  if (latestPrice === null || !Number.isFinite(latestPrice) || latestPrice <= 0 || bars.length < 2) {
    return null;
  }
  const targetTs = nowMs - lookbackMs;
  // Ensure history actually reaches back near targetTs (not a brand-new 2-day token for 30d)
  if (bars[0].timestamp > targetTs + maxStaleGapMs) {
    return null;
  }
  const refPrice = lookupPriceAtOrBefore(bars, targetTs, true);
  if (refPrice === null || !Number.isFinite(refPrice) || refPrice <= 0) {
    return null;
  }
  const pct = ((latestPrice - refPrice) / refPrice) * 100;
  return Number.isFinite(pct) ? pct : null;
}

function computeHoldingQuantityAtTimestamp(
  holding: PortfolioAnalyticsHoldingInput,
  timestamp: number,
  useDatedTransactions: boolean
): number {
  if (!useDatedTransactions) return holding.quantity;
  const txs = holding.transactions;
  if (!txs || txs.length === 0 || txs.every((tx) => tx.date <= 0)) {
    return holding.quantity;
  }
  let qty = 0;
  for (const tx of txs) {
    if (tx.date <= timestamp) {
      if (tx.type === 'buy') {
        qty += tx.quantity;
      } else {
        qty = Math.max(0, qty - tx.quantity);
      }
    }
  }
  return qty;
}

function sanitizeAnalyticsHoldingsBody(raw: unknown): PortfolioAnalyticsHoldingInput[] | null {
  if (!Array.isArray(raw) || raw.length > 200) return null;
  const cleaned: PortfolioAnalyticsHoldingInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim() : '';
    if (!isValidAnalyticsSymbol(symbol)) continue;
    const assetType: 'crypto' | 'stock' = obj.assetType === 'stock' ? 'stock' : 'crypto';
    const quantity = Number(obj.quantity);
    const avgBuyPrice = Number(obj.avgBuyPrice);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e12) continue;
    if (!Number.isFinite(avgBuyPrice) || avgBuyPrice < 0 || avgBuyPrice > 1e12) continue;
    const rawCurrency =
      typeof obj.currency === 'string' && CURRENCY_CODE_REGEX.test(obj.currency.trim().toUpperCase())
        ? obj.currency.trim().toUpperCase()
        : 'USD';

    let transactions: PortfolioAnalyticsTransactionInput[] | undefined;
    if (Array.isArray(obj.transactions)) {
      const validTxs: PortfolioAnalyticsTransactionInput[] = [];
      for (const rawTx of obj.transactions.slice(0, 100)) {
        if (!rawTx || typeof rawTx !== 'object') continue;
        const tx = rawTx as Record<string, unknown>;
        const type: 'buy' | 'sell' | null =
          tx.type === 'buy' || tx.type === 'sell' ? tx.type : null;
        const tQty = Number(tx.quantity);
        const tPrice = Number(tx.price);
        const tFee = Number(tx.fee ?? 0);
        const tDate = Number(tx.date ?? 0);
        if (
          !type ||
          !Number.isFinite(tQty) ||
          tQty <= 0 ||
          tQty > 1e12 ||
          !Number.isFinite(tPrice) ||
          tPrice < 0 ||
          tPrice > 1e12 ||
          !Number.isFinite(tFee) ||
          tFee < 0 ||
          !Number.isFinite(tDate) ||
          tDate < 0 ||
          tDate > 9_999_999_999_999
        ) {
          continue;
        }
        validTxs.push({
          type,
          quantity: tQty,
          price: tPrice,
          fee: tFee,
          date: Math.trunc(tDate),
        });
      }
      if (validTxs.length > 0) {
        validTxs.sort((a, b) => a.date - b.date);
        transactions = validTxs;
      }
    }

    cleaned.push({
      symbol,
      assetType,
      quantity,
      avgBuyPrice,
      currency: rawCurrency,
      ...(transactions ? { transactions } : {}),
    });
  }
  return cleaned;
}

// ============================================================================
// Background Price Alert Checker (Starter-Tier Zero-IAM) & Telegram Delivery
// ============================================================================

interface FirebaseAppletClientConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  idToken: string;
}

interface ServerAlertRecord {
  id: string;
  ownerId: string;
  symbol: string;
  source: CronAlertSource;
  alertType: CronAlertType;
  condition: CronAlertCondition;
  targetPrice: number;
  emaPeriod?: number;
  emaTimeframe?: CronAlertTimeframe;
  emaTriggerOn?: CronAlertTriggerOn;
  withinPct?: number;
  note?: string;
  active: boolean;
  triggeredAt: number | null;
  createdAt?: number;
  fromFirestoreRest?: boolean;
  fromMirror?: boolean;
  idToken?: string;
}

interface ServerTriggeredRecord {
  id: string;
  triggeredAt: number;
  triggeredPrice: number;
  triggeredEmaValue?: number;
}

interface MirrorAlertEntry {
  id: string;
  symbol: string;
  source: CronAlertSource;
  alertType: CronAlertType;
  condition: CronAlertCondition;
  targetPrice: number;
  emaPeriod?: number;
  emaTimeframe?: CronAlertTimeframe;
  emaTriggerOn?: CronAlertTriggerOn;
  withinPct?: number;
  createdAt: number;
}

const ALERT_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const ALERT_SYMBOL_FALLBACK_REGEX = /^[a-zA-Z0-9._/\-^=!$]{1,32}$/;
const MAX_SYNCED_USERS = 500;
const MAX_ALERTS_PER_USER = 100;
const MIRROR_OWNER_BUCKET = '__mirror__';
const RECENT_TELEGRAM_DEDUP_TTL_MS = 10 * 60 * 1000; // 10 minutes

const serverActiveAlertsByUid = new Map<string, Map<string, ServerAlertRecord>>();
const serverTriggeredAlertsByUid = new Map<string, Map<string, ServerTriggeredRecord>>();
const serverTriggeredMirrorById = new Map<string, ServerTriggeredRecord>();
const serverLastObservedPriceBySymbol = new Map<string, number>();
const recentTelegramDeliveries = new Map<string, number>();
const MAX_SPOT_COOLDOWN_ENTRIES = 500;
const serverAlertSpotRejectionCooldown = new Map<string, number>();
let mirrorHydratedFromFirestore = false;

function isAlertInSpotRejectionCooldown(alertId: string, nowMs = Date.now()): boolean {
  const expiresAt = serverAlertSpotRejectionCooldown.get(alertId);
  if (expiresAt === undefined) return false;
  if (expiresAt <= nowMs) {
    serverAlertSpotRejectionCooldown.delete(alertId);
    return false;
  }
  return true;
}

function markAlertSpotRejectionCooldown(alertId: string, nowMs = Date.now()): void {
  if (serverAlertSpotRejectionCooldown.size >= MAX_SPOT_COOLDOWN_ENTRIES) {
    for (const [key, exp] of serverAlertSpotRejectionCooldown.entries()) {
      if (exp <= nowMs || serverAlertSpotRejectionCooldown.size >= MAX_SPOT_COOLDOWN_ENTRIES) {
        serverAlertSpotRejectionCooldown.delete(key);
      }
      if (serverAlertSpotRejectionCooldown.size < MAX_SPOT_COOLDOWN_ENTRIES) break;
    }
  }
  serverAlertSpotRejectionCooldown.set(alertId, nowMs + ALERT_SPOT_REJECTION_COOLDOWN_MS);
}

function loadFirebaseAppletClientConfig(): FirebaseAppletClientConfig | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
    const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
    const firestoreDatabaseId =
      typeof raw.firestoreDatabaseId === 'string' && raw.firestoreDatabaseId.trim()
        ? raw.firestoreDatabaseId.trim()
        : '(default)';
    if (!projectId || !apiKey) return null;
    return { projectId, apiKey, firestoreDatabaseId };
  } catch (err) {
    console.error('[alerts] Failed to read firebase-applet-config.json:', err);
    return null;
  }
}

const firebaseAppletConfig = loadFirebaseAppletClientConfig();

function isValidServerAlertSymbol(symbol: string): boolean {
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

const lastCronQueryDeprecationWarnByRoute = new Map<string, number>();
const CRON_QUERY_WARN_THROTTLE_MS = 60_000;

function checkCronSecretRequest(req: express.Request, routeLabel: string): CronSecretEvaluation {
  const evaluation = evaluateCronSecret(
    {
      headerSecret: req.header('x-cron-secret'),
      authorizationHeader: req.header('authorization'),
      querySecret: typeof req.query.secret === 'string' ? req.query.secret : null,
    },
    process.env.CRON_SECRET
  );

  if (evaluation.authorized && evaluation.deprecatedQueryUsed) {
    const now = Date.now();
    const lastWarn = lastCronQueryDeprecationWarnByRoute.get(routeLabel) ?? 0;
    if (now - lastWarn >= CRON_QUERY_WARN_THROTTLE_MS) {
      lastCronQueryDeprecationWarnByRoute.set(routeLabel, now);
      console.warn(
        `[Security Deprecation] ${routeLabel} authenticated using ?secret= query parameter. Migrate your cron scheduler to send the secret via the x-cron-secret or Authorization: Bearer header so secrets do not appear in URLs or logs.`
      );
    }
  }

  return evaluation;
}

const aiTelegramRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 12,
});
const paidFanoutRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 45,
});
const cronRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
});
const authAttemptRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 90,
});
const marketPollingRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 450,
});

const DEDICATED_RATE_LIMITED_PATHS = new Set<string>([
  '/ticker/key-facts',
  '/giphy/search',
  '/portfolio/analytics',
  '/alerts/ema-evaluate',
  '/alerts/sync',
  '/alerts/notify-telegram',
  '/alerts/test-telegram',
  '/brief/sync',
  '/cron/check-alerts',
  '/cron/market-brief',
]);

function getRequestClientIp(req: express.Request): string {
  return normalizeClientIp(req.ip || req.socket?.remoteAddress || null);
}

function enforceRateLimit(
  limiter: InMemoryRateLimiter,
  key: string,
  res: express.Response
): boolean {
  const result = limiter.consume(key);
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    res.status(429).json({
      ok: false,
      code: 'rate_limited',
      error: 'Too many requests. Please wait a moment and try again.',
      retryAfterSeconds: result.retryAfterSeconds,
    });
    return false;
  }
  return true;
}

async function requireAuthorizedUser(
  req: express.Request,
  res: express.Response,
  options: {
    requireOwnerConfigured: boolean;
    limiter: InMemoryRateLimiter;
    authErrorMessage?: string;
  }
): Promise<VerifiedFirebaseUser | null> {
  const clientIp = getRequestClientIp(req);
  if (!enforceRateLimit(authAttemptRateLimiter, `auth-ip:${clientIp}`, res)) {
    return null;
  }

  const authUser = await verifyFirebaseIdToken(req);
  const ownerConfig = parseOwnerAllowlistConfig();
  const access = checkOwnerAccess(authUser, ownerConfig, {
    requireConfigured: options.requireOwnerConfigured,
  });

  if (!access.allowed) {
    res.status(access.status).json({
      ok: false,
      code: access.code,
      error:
        access.status === 401 && options.authErrorMessage
          ? options.authErrorMessage
          : access.error,
    });
    return null;
  }

  if (!enforceRateLimit(options.limiter, `uid:${authUser!.uid}`, res)) {
    return null;
  }

  return authUser!;
}

function extractBearerToken(req: express.Request): string | null {
  const authHeader = req.header('authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (token.length < 20 || token.length > 4096) return null;
  return token;
}

async function verifyFirebaseIdToken(req: express.Request): Promise<VerifiedFirebaseUser | null> {
  const idToken = extractBearerToken(req);
  if (!idToken || !firebaseAppletConfig) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
      firebaseAppletConfig.apiKey
    )}`;
    const response = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      users?: Array<{ localId?: string; email?: string }>;
    };
    const user = Array.isArray(json.users) ? json.users[0] : null;
    const uid = typeof user?.localId === 'string' ? user.localId.trim() : '';
    if (!uid || !ALERT_ID_REGEX.test(uid)) return null;
    const email = typeof user?.email === 'string' ? user.email.trim() : null;
    return { uid, email, idToken };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function sendTelegramMessage(
  htmlText: string
): Promise<{ ok: boolean; configured: boolean; error?: string }> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? '';
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim() ?? '';
  if (!botToken || !chatId) {
    return {
      ok: false,
      configured: false,
      error:
        'Telegram is not configured on the server. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in environment secrets.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });

    if (!response.ok) {
      let description = `Telegram API responded with HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { description?: string };
        if (typeof errJson.description === 'string' && errJson.description.trim()) {
          description = errJson.description.trim().slice(0, 200);
        }
      } catch {
        // Ignore parse failure on error body
      }
      console.error('[telegram] sendMessage failed:', response.status, description);
      return { ok: false, configured: true, error: description };
    }

    return { ok: true, configured: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error sending Telegram message';
    console.error('[telegram] sendMessage error:', message);
    return { ok: false, configured: true, error: 'Unable to reach Telegram API right now.' };
  } finally {
    clearTimeout(timeout);
  }
}

function claimTelegramDeliverySlot(dedupKey: string): boolean {
  const now = Date.now();
  if (recentTelegramDeliveries.size > 500) {
    for (const [k, ts] of recentTelegramDeliveries.entries()) {
      if (now - ts > RECENT_TELEGRAM_DEDUP_TTL_MS) {
        recentTelegramDeliveries.delete(k);
      }
    }
  }
  const existing = recentTelegramDeliveries.get(dedupKey);
  if (existing && now - existing < RECENT_TELEGRAM_DEDUP_TTL_MS) {
    return false;
  }
  recentTelegramDeliveries.set(dedupKey, now);
  return true;
}

function readFirestoreFieldString(fields: Record<string, unknown>, key: string): string | null {
  const raw = fields[key] as { stringValue?: unknown } | undefined;
  return typeof raw?.stringValue === 'string' ? raw.stringValue : null;
}

function readFirestoreFieldBool(fields: Record<string, unknown>, key: string): boolean | null {
  const raw = fields[key] as { booleanValue?: unknown } | undefined;
  return typeof raw?.booleanValue === 'boolean' ? raw.booleanValue : null;
}

function readFirestoreFieldNumber(fields: Record<string, unknown>, key: string): number | null {
  const raw = fields[key] as { doubleValue?: unknown; integerValue?: unknown } | undefined;
  if (typeof raw?.doubleValue === 'number' && Number.isFinite(raw.doubleValue)) {
    return raw.doubleValue;
  }
  if (typeof raw?.integerValue === 'string' || typeof raw?.integerValue === 'number') {
    const n = Number(raw.integerValue);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function readFirestoreFieldTriggeredAt(fields: Record<string, unknown>): number | null {
  const raw = fields.triggeredAt as
    | { nullValue?: unknown; timestampValue?: unknown; integerValue?: unknown; doubleValue?: unknown }
    | undefined;
  if (!raw || raw.nullValue !== undefined) return null;
  if (typeof raw.timestampValue === 'string') {
    const parsed = Date.parse(raw.timestampValue);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }
  const numeric = readFirestoreFieldNumber(fields, 'triggeredAt');
  return numeric !== null && numeric >= 0 ? Math.trunc(numeric) : null;
}

async function fetchUserFirestoreAlertsViaRest(
  uid: string,
  idToken: string
): Promise<ServerAlertRecord[]> {
  if (!firebaseAppletConfig) return [];
  const { projectId, firestoreDatabaseId } = firebaseAppletConfig;
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${baseUrl}/users/${encodeURIComponent(uid)}:runQuery`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'alerts' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerId' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
          limit: MAX_ALERTS_PER_USER,
        },
      }),
    });

    if (!response.ok) {
      console.error('[cron] Firestore REST alerts query failed:', response.status);
      return [];
    }

    const rows = (await response.json()) as Array<{
      document?: { name?: string; fields?: Record<string, unknown> };
    }>;
    if (!Array.isArray(rows)) return [];

    const alerts: ServerAlertRecord[] = [];
    for (const row of rows) {
      const docName = row?.document?.name;
      const fields = row?.document?.fields;
      if (!docName || !fields) continue;
      const alertId = docName.split('/').pop() ?? '';
      if (!ALERT_ID_REGEX.test(alertId)) continue;

      const active = readFirestoreFieldBool(fields, 'active');
      const triggered = readFirestoreFieldBool(fields, 'triggered');
      const triggeredAt = readFirestoreFieldTriggeredAt(fields);
      if (active !== true || triggered === true || triggeredAt !== null) continue;

      const symbol = readFirestoreFieldString(fields, 'symbol')?.trim() ?? '';
      const rawAlertType = readFirestoreFieldString(fields, 'alertType');
      const rawCondition = readFirestoreFieldString(fields, 'condition') ?? '';
      const targetPrice = readFirestoreFieldNumber(fields, 'targetPrice') ?? 0;
      const note = readFirestoreFieldString(fields, 'note')?.trim() ?? undefined;
      const createdAtField = fields.createdAt as
        | { timestampValue?: unknown; integerValue?: unknown; doubleValue?: unknown }
        | undefined;
      let createdAt = Date.now();
      if (typeof createdAtField?.timestampValue === 'string') {
        const parsed = Date.parse(createdAtField.timestampValue);
        if (Number.isFinite(parsed) && parsed > 0) createdAt = parsed;
      } else {
        const numCreated = readFirestoreFieldNumber(fields, 'createdAt');
        if (numCreated !== null && numCreated > 0) createdAt = Math.trunc(numCreated);
      }

      if (!isValidServerAlertSymbol(symbol)) continue;

      const isEma = rawAlertType === 'ema' || isCronEmaCondition(rawCondition);
      if (isEma) {
        if (!isCronEmaCondition(rawCondition)) continue;
        const emaPeriodRaw = readFirestoreFieldNumber(fields, 'emaPeriod');
        const emaPeriod = emaPeriodRaw !== null ? Math.trunc(emaPeriodRaw) : NaN;
        if (!Number.isFinite(emaPeriod) || emaPeriod < 2 || emaPeriod > 500) continue;
        const tfRaw = readFirestoreFieldString(fields, 'emaTimeframe') ?? '1d';
        const emaTimeframe: CronAlertTimeframe = isCronAlertTimeframe(tfRaw) ? tfRaw : '1d';
        const trigRaw = readFirestoreFieldString(fields, 'emaTriggerOn');
        const emaTriggerOn: CronAlertTriggerOn = trigRaw === 'live_price' ? 'live_price' : 'candle_close';
        const withinRaw = readFirestoreFieldNumber(fields, 'withinPct');
        const withinPct =
          rawCondition === 'within_pct'
            ? withinRaw !== null && withinRaw >= 0.05 && withinRaw <= 25
              ? Number(withinRaw.toFixed(2))
              : 1
            : undefined;

        alerts.push({
          id: alertId,
          ownerId: uid,
          symbol,
          source: resolveServerAlertSource(symbol),
          alertType: 'ema',
          condition: rawCondition,
          targetPrice: Number.isFinite(targetPrice) && targetPrice >= 0 ? targetPrice : 0,
          emaPeriod,
          emaTimeframe,
          emaTriggerOn,
          ...(withinPct !== undefined ? { withinPct } : {}),
          ...(note ? { note: note.slice(0, 200) } : {}),
          active: true,
          triggeredAt: null,
          createdAt,
          fromFirestoreRest: true,
          idToken,
        });
        continue;
      }

      if (!isCronStaticCondition(rawCondition)) continue;
      if (!Number.isFinite(targetPrice) || targetPrice <= 0) continue;

      alerts.push({
        id: alertId,
        ownerId: uid,
        symbol,
        source: resolveServerAlertSource(symbol),
        alertType: 'price',
        condition: rawCondition,
        targetPrice,
        ...(note ? { note: note.slice(0, 200) } : {}),
        active: true,
        triggeredAt: null,
        createdAt,
        fromFirestoreRest: true,
        idToken,
      });
    }
    return alerts;
  } catch (err) {
    console.error('[cron] Firestore REST alerts query error:', err);
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function markFirestoreAlertTriggeredViaRest(
  uid: string,
  alertId: string,
  idToken: string,
  computedEmaValue?: number
): Promise<boolean> {
  if (!firebaseAppletConfig) return false;
  const { projectId, firestoreDatabaseId } = firebaseAppletConfig;
  const docPath = `projects/${projectId}/databases/${firestoreDatabaseId}/documents/users/${uid}/alerts/${alertId}`;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents:commit`;

  const fields: Record<string, unknown> = {
    active: { booleanValue: false },
    triggered: { booleanValue: true },
  };
  const fieldPaths = ['active', 'triggered'];
  if (typeof computedEmaValue === 'number' && Number.isFinite(computedEmaValue) && computedEmaValue > 0) {
    fields.targetPrice = { doubleValue: computedEmaValue };
    fields.lastEmaValue = { doubleValue: computedEmaValue };
    fieldPaths.push('targetPrice', 'lastEmaValue');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(commitUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: docPath,
              fields,
            },
            updateMask: {
              fieldPaths,
            },
            updateTransforms: [
              { fieldPath: 'triggeredAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
    });
    if (!response.ok) {
      console.error('[cron] Firestore REST trigger commit failed:', response.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[cron] Firestore REST trigger commit error:', err);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function getAlertMirrorKey(): string | null {
  const secret = process.env.CRON_SECRET?.trim() ?? '';
  if (!secret) return null;
  return crypto
    .createHash('sha256')
    .update(`vinnieview-alert-mirror-v1:${secret}`, 'utf8')
    .digest('hex');
}

function getAlertMirrorDocumentUrl(): string | null {
  if (!firebaseAppletConfig) return null;
  const mirrorKey = getAlertMirrorKey();
  if (!mirrorKey) return null;
  const { projectId, firestoreDatabaseId } = firebaseAppletConfig;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(
    firestoreDatabaseId
  )}/documents/alertMirrors/${mirrorKey}`;
}

function buildMirrorAlertListFromMemory(): MirrorAlertEntry[] {
  const seen = new Set<string>();
  const list: MirrorAlertEntry[] = [];
  for (const userMap of serverActiveAlertsByUid.values()) {
    for (const alert of userMap.values()) {
      if (!alert.active || alert.triggeredAt !== null) continue;
      if (seen.has(alert.id)) continue;
      seen.add(alert.id);
      list.push({
        id: alert.id,
        symbol: alert.symbol,
        source: alert.source,
        alertType: alert.alertType,
        condition: alert.condition,
        targetPrice: alert.targetPrice,
        ...(alert.alertType === 'ema' && alert.emaPeriod !== undefined
          ? {
              emaPeriod: Math.trunc(alert.emaPeriod),
              emaTimeframe: alert.emaTimeframe ?? '1d',
              emaTriggerOn: alert.emaTriggerOn ?? 'candle_close',
              ...(alert.condition === 'within_pct' && alert.withinPct !== undefined
                ? { withinPct: alert.withinPct }
                : {}),
            }
          : {}),
        createdAt:
          typeof alert.createdAt === 'number' && Number.isFinite(alert.createdAt)
            ? Math.trunc(alert.createdAt)
            : Date.now(),
      });
      if (list.length >= MAX_ALERTS_PER_USER) return list;
    }
  }
  return list;
}

function buildMirrorTriggeredListFromMemory(): ServerTriggeredRecord[] {
  const byId = new Map<string, ServerTriggeredRecord>();
  for (const [id, rec] of serverTriggeredMirrorById.entries()) {
    byId.set(id, rec);
  }
  for (const userTriggered of serverTriggeredAlertsByUid.values()) {
    for (const [id, rec] of userTriggered.entries()) {
      byId.set(id, rec);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => b.triggeredAt - a.triggeredAt)
    .slice(0, MAX_ALERTS_PER_USER);
}

async function fetchAlertMirrorFromFirestore(): Promise<{
  alerts: MirrorAlertEntry[];
  triggered: ServerTriggeredRecord[];
} | null> {
  const mirrorUrl = getAlertMirrorDocumentUrl();
  if (!mirrorUrl) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(mirrorUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) {
      return { alerts: [], triggered: [] };
    }
    if (!response.ok) {
      console.error('[cron] Firestore mirror GET failed:', response.status);
      return null;
    }

    const doc = (await response.json()) as {
      fields?: {
        alerts?: { arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> } };
        triggered?: { arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> } };
      };
    };

    const alerts: MirrorAlertEntry[] = [];
    const rawAlerts = doc?.fields?.alerts?.arrayValue?.values ?? [];
    for (const entry of rawAlerts) {
      const f = entry?.mapValue?.fields;
      if (!f) continue;
      const id = readFirestoreFieldString(f, 'id')?.trim() ?? '';
      const symbol = readFirestoreFieldString(f, 'symbol')?.trim() ?? '';
      const rawAlertType = readFirestoreFieldString(f, 'alertType');
      const rawCondition = readFirestoreFieldString(f, 'condition') ?? '';
      const targetPrice = readFirestoreFieldNumber(f, 'targetPrice') ?? 0;
      const createdAt = readFirestoreFieldNumber(f, 'createdAt') ?? Date.now();
      if (!ALERT_ID_REGEX.test(id)) continue;
      if (!isValidServerAlertSymbol(symbol)) continue;

      const isEma = rawAlertType === 'ema' || isCronEmaCondition(rawCondition);
      if (isEma) {
        if (!isCronEmaCondition(rawCondition)) continue;
        const emaPeriodRaw = readFirestoreFieldNumber(f, 'emaPeriod');
        const emaPeriod = emaPeriodRaw !== null ? Math.trunc(emaPeriodRaw) : NaN;
        if (!Number.isFinite(emaPeriod) || emaPeriod < 2 || emaPeriod > 500) continue;
        const tfRaw = readFirestoreFieldString(f, 'emaTimeframe') ?? '1d';
        const emaTimeframe: CronAlertTimeframe = isCronAlertTimeframe(tfRaw) ? tfRaw : '1d';
        const trigRaw = readFirestoreFieldString(f, 'emaTriggerOn');
        const emaTriggerOn: CronAlertTriggerOn =
          trigRaw === 'live_price' ? 'live_price' : 'candle_close';
        const withinRaw = readFirestoreFieldNumber(f, 'withinPct');
        const withinPct =
          rawCondition === 'within_pct'
            ? withinRaw !== null && withinRaw >= 0.05 && withinRaw <= 25
              ? Number(withinRaw.toFixed(2))
              : 1
            : undefined;

        alerts.push({
          id,
          symbol,
          source: resolveServerAlertSource(symbol),
          alertType: 'ema',
          condition: rawCondition,
          targetPrice: Number.isFinite(targetPrice) && targetPrice >= 0 ? targetPrice : 0,
          emaPeriod,
          emaTimeframe,
          emaTriggerOn,
          ...(withinPct !== undefined ? { withinPct } : {}),
          createdAt: Math.trunc(createdAt),
        });
        if (alerts.length >= MAX_ALERTS_PER_USER) break;
        continue;
      }

      if (!isCronStaticCondition(rawCondition)) continue;
      if (!Number.isFinite(targetPrice) || targetPrice <= 0) continue;
      alerts.push({
        id,
        symbol,
        source: resolveServerAlertSource(symbol),
        alertType: 'price',
        condition: rawCondition,
        targetPrice,
        createdAt: Math.trunc(createdAt),
      });
      if (alerts.length >= MAX_ALERTS_PER_USER) break;
    }

    const triggered: ServerTriggeredRecord[] = [];
    const rawTriggered = doc?.fields?.triggered?.arrayValue?.values ?? [];
    for (const entry of rawTriggered) {
      const f = entry?.mapValue?.fields;
      if (!f) continue;
      const id = readFirestoreFieldString(f, 'id')?.trim() ?? '';
      const triggeredAt = readFirestoreFieldNumber(f, 'triggeredAt');
      const triggeredPrice = readFirestoreFieldNumber(f, 'triggeredPrice');
      const triggeredEmaValue = readFirestoreFieldNumber(f, 'triggeredEmaValue');
      if (!ALERT_ID_REGEX.test(id)) continue;
      if (triggeredAt === null || triggeredAt < 0) continue;
      if (triggeredPrice === null || triggeredPrice <= 0) continue;
      triggered.push({
        id,
        triggeredAt: Math.trunc(triggeredAt),
        triggeredPrice,
        ...(triggeredEmaValue !== null && triggeredEmaValue > 0 ? { triggeredEmaValue } : {}),
      });
      if (triggered.length >= MAX_ALERTS_PER_USER) break;
    }

    return { alerts, triggered };
  } catch (err) {
    console.error('[cron] Firestore mirror GET error:', err);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function patchAlertMirrorInFirestore(
  alerts: MirrorAlertEntry[],
  triggered: ServerTriggeredRecord[]
): Promise<boolean> {
  const mirrorUrl = getAlertMirrorDocumentUrl();
  if (!mirrorUrl) return false;

  const trimmedAlerts = alerts.slice(0, MAX_ALERTS_PER_USER);
  const trimmedTriggered = triggered.slice(0, MAX_ALERTS_PER_USER);
  const now = Date.now();

  const patchUrl =
    `${mirrorUrl}?updateMask.fieldPaths=alerts` +
    `&updateMask.fieldPaths=triggered` +
    `&updateMask.fieldPaths=updatedAt`;

  const body = {
    fields: {
      alerts: {
        arrayValue: {
          values: trimmedAlerts.map((a) => {
            const fields: Record<string, unknown> = {
              id: { stringValue: a.id },
              symbol: { stringValue: a.symbol },
              source: { stringValue: a.source },
              alertType: { stringValue: a.alertType },
              condition: { stringValue: a.condition },
              targetPrice: { doubleValue: a.targetPrice },
              createdAt: { integerValue: String(Math.trunc(a.createdAt)) },
            };
            if (a.alertType === 'ema' && typeof a.emaPeriod === 'number') {
              fields.emaPeriod = { integerValue: String(Math.trunc(a.emaPeriod)) };
              fields.emaTimeframe = { stringValue: a.emaTimeframe ?? '1d' };
              fields.emaTriggerOn = { stringValue: a.emaTriggerOn ?? 'candle_close' };
              if (a.condition === 'within_pct' && typeof a.withinPct === 'number') {
                fields.withinPct = { doubleValue: a.withinPct };
              }
            }
            return { mapValue: { fields } };
          }),
        },
      },
      triggered: {
        arrayValue: {
          values: trimmedTriggered.map((t) => {
            const fields: Record<string, unknown> = {
              id: { stringValue: t.id },
              triggeredAt: { integerValue: String(Math.trunc(t.triggeredAt)) },
              triggeredPrice: { doubleValue: t.triggeredPrice },
            };
            if (typeof t.triggeredEmaValue === 'number' && Number.isFinite(t.triggeredEmaValue) && t.triggeredEmaValue > 0) {
              fields.triggeredEmaValue = { doubleValue: t.triggeredEmaValue };
            }
            return { mapValue: { fields } };
          }),
        },
      },
      updatedAt: { integerValue: String(now) },
    },
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(patchUrl, {
      method: 'PATCH',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.error('[cron] Firestore mirror PATCH failed:', response.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[cron] Firestore mirror PATCH error:', err);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

interface ServerBriefSnapshot {
  settings: MarketBriefSettings;
  watchlist: string[];
  portfolio: BriefPortfolioHoldingInput[];
  updatedAt: number;
}

const MAX_BRIEF_WATCHLIST_ITEMS = 200;
const MAX_BRIEF_PORTFOLIO_ITEMS = 200;

const serverBriefSnapshotByUid = new Map<string, ServerBriefSnapshot>();
let serverBriefMirrorCache: ServerBriefSnapshot | null = null;

function sanitizeBriefWatchlistServer(raw: unknown): string[] {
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

function sanitizeBriefPortfolioServer(raw: unknown): BriefPortfolioHoldingInput[] {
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
    const rawCurrency = typeof obj.currency === 'string' ? obj.currency.trim().toUpperCase() : 'USD';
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

function getBriefMirrorKey(): string | null {
  const secret = process.env.CRON_SECRET?.trim() ?? '';
  if (!secret) return null;
  return crypto
    .createHash('sha256')
    .update(`vinnieview-brief-mirror-v1:${secret}`, 'utf8')
    .digest('hex');
}

function getBriefMirrorDocumentUrl(): string | null {
  if (!firebaseAppletConfig) return null;
  const mirrorKey = getBriefMirrorKey();
  if (!mirrorKey) return null;
  const { projectId, firestoreDatabaseId } = firebaseAppletConfig;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(
    firestoreDatabaseId
  )}/documents/briefMirrors/${mirrorKey}`;
}

async function fetchBriefMirrorFromFirestore(): Promise<ServerBriefSnapshot | null> {
  const mirrorUrl = getBriefMirrorDocumentUrl();
  if (!mirrorUrl) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(mirrorUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      console.error('[brief] Firestore brief mirror GET failed:', response.status);
      return null;
    }

    const doc = (await response.json()) as {
      fields?: {
        settings?: { mapValue?: { fields?: Record<string, unknown> } };
        watchlist?: { arrayValue?: { values?: Array<{ stringValue?: string }> } };
        portfolio?: { arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> } };
        updatedAt?: { integerValue?: string; doubleValue?: number };
      };
    };

    const sf = doc?.fields?.settings?.mapValue?.fields ?? {};
    const settings = sanitizeMarketBriefSettings({
      cadence: readFirestoreFieldString(sf, 'cadence') ?? undefined,
      dayOfWeek: readFirestoreFieldString(sf, 'dayOfWeek') ?? undefined,
      depth: readFirestoreFieldString(sf, 'depth') ?? undefined,
      includePortfolioPnl: readFirestoreFieldBool(sf, 'includePortfolioPnl') ?? undefined,
      includeWatchlistMovers: readFirestoreFieldBool(sf, 'includeWatchlistMovers') ?? undefined,
      includeApproachingAlerts: readFirestoreFieldBool(sf, 'includeApproachingAlerts') ?? undefined,
      approachingThresholdPct: readFirestoreFieldNumber(sf, 'approachingThresholdPct') ?? undefined,
      includeAiRecap: readFirestoreFieldBool(sf, 'includeAiRecap') ?? undefined,
    });

    const rawWatchlist = (doc?.fields?.watchlist?.arrayValue?.values ?? []).map(
      (v) => v?.stringValue ?? ''
    );
    const watchlist = sanitizeBriefWatchlistServer(rawWatchlist);

    const rawPortfolio = (doc?.fields?.portfolio?.arrayValue?.values ?? []).map((entry) => {
      const f = entry?.mapValue?.fields;
      if (!f) return null;
      return {
        symbol: readFirestoreFieldString(f, 'symbol') ?? '',
        assetType: readFirestoreFieldString(f, 'assetType') ?? 'crypto',
        quantity: readFirestoreFieldNumber(f, 'quantity') ?? 0,
        avgBuyPrice: readFirestoreFieldNumber(f, 'avgBuyPrice') ?? 0,
        currency: readFirestoreFieldString(f, 'currency') ?? 'USD',
      };
    });
    const portfolio = sanitizeBriefPortfolioServer(rawPortfolio);
    const updatedAt = readFirestoreFieldNumber(doc?.fields ?? {}, 'updatedAt') ?? Date.now();

    return {
      settings,
      watchlist,
      portfolio,
      updatedAt: Math.trunc(updatedAt),
    };
  } catch (err) {
    console.error('[brief] Firestore brief mirror GET error:', err);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function patchBriefMirrorInFirestore(snapshot: ServerBriefSnapshot): Promise<boolean> {
  const mirrorUrl = getBriefMirrorDocumentUrl();
  if (!mirrorUrl) return false;

  const patchUrl =
    `${mirrorUrl}?updateMask.fieldPaths=settings` +
    `&updateMask.fieldPaths=watchlist` +
    `&updateMask.fieldPaths=portfolio` +
    `&updateMask.fieldPaths=updatedAt`;

  const s = sanitizeMarketBriefSettings(snapshot.settings);
  const body = {
    fields: {
      settings: {
        mapValue: {
          fields: {
            cadence: { stringValue: s.cadence },
            dayOfWeek: { stringValue: s.dayOfWeek },
            depth: { stringValue: s.depth },
            includePortfolioPnl: { booleanValue: s.includePortfolioPnl },
            includeWatchlistMovers: { booleanValue: s.includeWatchlistMovers },
            includeApproachingAlerts: { booleanValue: s.includeApproachingAlerts },
            approachingThresholdPct: { integerValue: String(s.approachingThresholdPct) },
            includeAiRecap: { booleanValue: s.includeAiRecap },
          },
        },
      },
      watchlist: {
        arrayValue: {
          values: snapshot.watchlist.slice(0, MAX_BRIEF_WATCHLIST_ITEMS).map((sym) => ({
            stringValue: sym,
          })),
        },
      },
      portfolio: {
        arrayValue: {
          values: snapshot.portfolio.slice(0, MAX_BRIEF_PORTFOLIO_ITEMS).map((h) => ({
            mapValue: {
              fields: {
                symbol: { stringValue: h.symbol },
                assetType: { stringValue: h.assetType },
                quantity: { doubleValue: h.quantity },
                avgBuyPrice: { doubleValue: h.avgBuyPrice },
                currency: { stringValue: h.currency },
              },
            },
          })),
        },
      },
      updatedAt: { integerValue: String(Math.trunc(snapshot.updatedAt)) },
    },
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(patchUrl, {
      method: 'PATCH',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.error('[brief] Firestore brief mirror PATCH failed:', response.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[brief] Firestore brief mirror PATCH error:', err);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

interface BriefFeedQuote {
  price: number;
  changePct24h: number | null;
}

async function fetchMarketBriefQuotes(uniqueSymbols: string[]): Promise<Map<string, BriefFeedQuote>> {
  const quotes = new Map<string, BriefFeedQuote>();
  if (uniqueSymbols.length === 0) return quotes;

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

  if (ratioSymbols.length > 0) {
    tasks.push(
      (async () => {
        const ratioQuotes = await fetchRatioQuotesServer(ratioSymbols);
        for (const [sym, q] of Object.entries(ratioQuotes)) {
          if (q && Number.isFinite(q.price) && q.price > 0) {
            quotes.set(sym, {
              price: q.price,
              changePct24h: Number.isFinite(q.changePct) ? q.changePct : null,
            });
          }
        }
      })()
    );
  }

  // 1. Binance (TradingView-style 00:00 UTC tradingDay snapshot + 24hr fallback)
  if (binanceSymbols.length > 0) {
    tasks.push(
      (async () => {
        const normalizedPairs = binanceSymbols
          .map((original) => ({ original, normalized: normalizeBinanceSymbolServer(original) }))
          .filter((item): item is { original: string; normalized: string } => item.normalized !== null);

        let tradingDaySnapshots = new Map<string, TickerSnapshot>();
        try {
          tradingDaySnapshots = await getBinanceTradingDaySnapshots(
            normalizedPairs.map((p) => p.normalized)
          );
        } catch {
          // Fall through to 24hr snapshot fallback
        }

        const missing: Array<{ original: string; normalized: string }> = [];
        for (const { original, normalized } of normalizedPairs) {
          const snap = tradingDaySnapshots.get(normalized);
          if (snap && Number.isFinite(snap.price) && snap.price > 0) {
            quotes.set(original, {
              price: snap.price,
              changePct24h: Number.isFinite(snap.change24h) ? snap.change24h : null,
            });
          } else {
            missing.push({ original, normalized });
          }
        }

        if (missing.length > 0) {
          let fallbackSnapshots = new Map<string, TickerSnapshot>();
          try {
            fallbackSnapshots = await getBinanceTickerSnapshots();
          } catch {
            // ignore
          }
          for (const { original, normalized } of missing) {
            const snap = fallbackSnapshots.get(normalized);
            if (snap && Number.isFinite(snap.price) && snap.price > 0) {
              quotes.set(original, {
                price: snap.price,
                changePct24h: Number.isFinite(snap.change24h) ? snap.change24h : null,
              });
            }
          }
        }
      })()
    );
  }

  // 2a. Kraken Spot (uses today's 00:00 UTC open `o` and last price `c[0]`)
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
              quotes.set(sym, {
                price: snap.price,
                changePct24h: Number.isFinite(snap.change24h) ? snap.change24h : null,
              });
            }
          }
        } catch {
          // Ignore transient Kraken error
        }
      })()
    );
  }

  // 2b. KuCoin Spot (uses today's 1D UTC candle open when available, fallback to 24h changeRate)
  if (kucoinSymbols.length > 0) {
    tasks.push(
      (async () => {
        try {
          const nowMs = Date.now();
          const snapshots = await getKucoinTickerSnapshots();
          await Promise.allSettled(
            kucoinSymbols.map(async (sym) => {
              const match = KUCOIN_SYMBOL_REGEX.exec(sym.trim().toUpperCase());
              if (!match) return;
              const instId = match[1];
              const snap = snapshots.get(instId);
              if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return;
              const utcOpen = await getKucoinUtcDayOpen(instId, nowMs);
              const daily = utcOpen !== null ? computeUtcDailyChange(snap.price, utcOpen) : null;
              quotes.set(sym, {
                price: snap.price,
                changePct24h: daily
                  ? daily.changePct
                  : Number.isFinite(snap.change24h)
                    ? snap.change24h
                    : null,
              });
            })
          );
        } catch {
          // Ignore transient KuCoin error
        }
      })()
    );
  }

  // 2c. OKX (uses sodUtc0 00:00 UTC open when available, fallback to open24h)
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
              quotes.set(sym, {
                price: snap.price,
                changePct24h: Number.isFinite(snap.change24h) ? snap.change24h : null,
              });
            }
          }
        } catch {
          // Ignore transient OKX error
        }
      })()
    );
  }

  // 3. DEX (DexScreener/GeckoTerminal live price + cached 1D UTC candle open when available)
  if (dexSymbols.length > 0) {
    tasks.push(
      (async () => {
        const now = Date.now();
        const missingItems: Array<{ symbol: string; network: DexNetwork; poolAddress: string }> = [];
        const missingByChain = new Map<
          string,
          Array<{ symbol: string; network: DexNetwork; poolAddress: string }>
        >();

        for (const sym of dexSymbols) {
          const cached = dexQuoteCache.get(sym);
          if (cached && now - cached.cachedAt < DEX_QUOTE_CACHE_TTL_MS && cached.quote.price > 0) {
            quotes.set(sym, {
              price: cached.quote.price,
              changePct24h: Number.isFinite(cached.quote.changePct) ? cached.quote.changePct : null,
            });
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
            const { status, data } = await fetchJsonWithTimeout(url, 8000);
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
            await Promise.allSettled(
              items.map(async (item) => {
                const matched = byPoolLower.get(item.poolAddress.toLowerCase());
                const price = Number(matched?.priceUsd);
                const ch24 = Number(matched?.priceChange?.h24);
                if (!Number.isFinite(price) || price <= 0) return;
                const utcOpen = await getDexUtcDayOpen(item.symbol, item.network, item.poolAddress, now);
                const daily = utcOpen !== null ? computeUtcDailyChange(price, utcOpen) : null;
                quotes.set(item.symbol, {
                  price,
                  changePct24h: daily
                    ? daily.changePct
                    : Number.isFinite(ch24)
                      ? ch24
                      : null,
                });
              })
            );
          })
        );

        const stillMissing = missingItems.filter((item) => !quotes.has(item.symbol));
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
                'application/json;version=20230302'
              );
              if (status !== 200 || !data || typeof data !== 'object') return;
              const pool = (data as { data?: GeckoPoolItemRaw }).data;
              const price = Number(pool?.attributes?.base_token_price_usd);
              const ch24 = Number(pool?.attributes?.price_change_percentage?.h24);
              if (!Number.isFinite(price) || price <= 0) return;
              const utcOpen = await getDexUtcDayOpen(item.symbol, item.network, item.poolAddress, now);
              const daily = utcOpen !== null ? computeUtcDailyChange(price, utcOpen) : null;
              quotes.set(item.symbol, {
                price,
                changePct24h: daily
                  ? daily.changePct
                  : Number.isFinite(ch24)
                    ? ch24
                    : null,
              });
            })
          );
        }
      })()
    );
  }

  // 4. Yahoo Finance (stocks, ETFs, and 1! -> =F continuous futures)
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
        const entries = Array.from(byYahooUpstream.entries());
        for (let i = 0; i < entries.length; i += 6) {
          const chunk = entries.slice(i, i + 6);
          await Promise.allSettled(
            chunk.map(async ([upstream, origSymbols]) => {
              try {
                const quote = await fetchYahooStockQuote(upstream);
                if (quote && Number.isFinite(quote.price) && quote.price > 0) {
                  for (const orig of origSymbols) {
                    quotes.set(orig, {
                      price: quote.price,
                      changePct24h: Number.isFinite(quote.changePct) ? quote.changePct : null,
                    });
                  }
                }
              } catch {
                // Ignore transient Yahoo error for individual symbol
              }
            })
          );
        }
      })()
    );
  }

  await Promise.allSettled(tasks);
  return quotes;
}

async function fetchLatestAlertPrices(uniqueSymbols: string[]): Promise<Map<string, number>> {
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

  if (ratioSymbols.length > 0) {
    tasks.push(
      (async () => {
        const ratioQuotes = await fetchRatioQuotesServer(ratioSymbols);
        for (const [sym, q] of Object.entries(ratioQuotes)) {
          if (q && Number.isFinite(q.price) && q.price > 0) {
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
                6000
              );
              if (status === 200 && data && typeof data === 'object') {
                const rec = data as { symbol?: string; price?: string };
                const p = Number(rec.price);
                if (
                  Number.isFinite(p) &&
                  p > 0 &&
                  verifyUpstreamSpotSymbolMatch({
                    source: 'binance',
                    requestedSymbol: original,
                    upstreamSymbol: rec.symbol,
                  })
                ) {
                  prices.set(original, p);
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
        const now = Date.now();
        const missingItems: Array<{ symbol: string; network: DexNetwork; poolAddress: string }> = [];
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
            const { status, data } = await fetchJsonWithTimeout(url, 8000);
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
                'application/json;version=20230302'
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

interface FreshSingleSymbolSpotResult {
  price: number;
  upstreamSymbol: string;
  source: CronAlertSource;
  venueFallback?: string;
}

const BINANCE_US_BASE_URL = 'https://api.binance.us/api/v3';

function splitBinanceCompactPair(compact: string): { base: string; quote: string } | null {
  for (const quote of ['USDT', 'USDC', 'FDUSD', 'BUSD', 'EUR', 'USD'] as const) {
    if (compact.endsWith(quote) && compact.length > quote.length) {
      return { base: compact.slice(0, -quote.length), quote };
    }
  }
  return null;
}

/**
 * Fetches an uncached, single-symbol live spot price directly from the alert's authoritative venue
 * (bypassing bulk snapshot caches) and verifies the returned upstream ticker matches the requested symbol.
 * Returns null on any network/upstream error or symbol mismatch so callers fail closed.
 */
async function fetchFreshSingleSymbolSpotPrice(
  symbol: string,
  depth = 0
): Promise<FreshSingleSymbolSpotResult | null> {
  if (!symbol || depth > 2) return null;
  const source = resolveServerAlertSource(symbol);

  try {
    if (source === 'ratio') {
      const parsed = parseRatioSymbol(symbol);
      if (!parsed) return null;
      const [numSpot, denSpot] = await Promise.all([
        fetchFreshSingleSymbolSpotPrice(parsed.numerator, depth + 1),
        fetchFreshSingleSymbolSpotPrice(parsed.denominator, depth + 1),
      ]);
      if (!numSpot || !denSpot || denSpot.price <= 0) return null;
      const ratioPrice = numSpot.price / denSpot.price;
      if (!Number.isFinite(ratioPrice) || ratioPrice <= 0) return null;
      return {
        price: ratioPrice,
        upstreamSymbol: `${numSpot.upstreamSymbol}/${denSpot.upstreamSymbol}`,
        source: 'ratio',
      };
    }

    if (source === 'binance') {
      const normalized = normalizeBinanceSymbolServer(symbol);
      if (!normalized) return null;

      let sawGeoBlock = false;

      // 1. Primary Binance public market-data host (data-api.binance.vision)
      try {
        const { status, data } = await fetchJsonWithTimeout(
          `${BINANCE_BASE_URL}/ticker/price?symbol=${encodeURIComponent(normalized)}`,
          5000
        );
        if (status === 451 || status === 403) {
          sawGeoBlock = true;
        } else if (status === 200 && data && typeof data === 'object') {
          const rec = data as { symbol?: string; price?: string };
          const price = Number(rec.price);
          if (
            Number.isFinite(price) &&
            price > 0 &&
            verifyUpstreamSpotSymbolMatch({
              source: 'binance',
              requestedSymbol: symbol,
              upstreamSymbol: rec.symbol,
            })
          ) {
            return { price, upstreamSymbol: rec.symbol ?? normalized, source: 'binance' };
          }
        }
      } catch {
        // Fall through to secondary Binance spot check
      }

      // 2. Fallback: Binance 1m latest candle close on data-api.binance.vision
      try {
        const { status, data } = await fetchJsonWithTimeout(
          `${BINANCE_BASE_URL}/klines?symbol=${encodeURIComponent(normalized)}&interval=1m&limit=1`,
          5000
        );
        if (status === 451 || status === 403) {
          sawGeoBlock = true;
        } else if (status === 200 && Array.isArray(data) && Array.isArray(data[0])) {
          const closePrice = Number((data[0] as unknown[])[4]);
          if (Number.isFinite(closePrice) && closePrice > 0) {
            return {
              price: closePrice,
              upstreamSymbol: normalized,
              source: 'binance',
              venueFallback: 'binance_klines_1m',
            };
          }
        }
      } catch {
        // Fall through to Binance US / geo-block fallback
      }

      // 3. Fallback: Binance US ticker/price (helps when global Binance returns HTTP 451)
      try {
        const { status, data } = await fetchJsonWithTimeout(
          `${BINANCE_US_BASE_URL}/ticker/price?symbol=${encodeURIComponent(normalized)}`,
          5000
        );
        if (status === 451 || status === 403) {
          sawGeoBlock = true;
        } else if (status === 200 && data && typeof data === 'object') {
          const rec = data as { symbol?: string; price?: string };
          const price = Number(rec.price);
          if (
            Number.isFinite(price) &&
            price > 0 &&
            verifyUpstreamSpotSymbolMatch({
              source: 'binance',
              requestedSymbol: symbol,
              upstreamSymbol: rec.symbol,
            })
          ) {
            return {
              price,
              upstreamSymbol: rec.symbol ?? normalized,
              source: 'binance',
              venueFallback: 'binance_us',
            };
          }
        }
      } catch {
        // Fall through to OKX cross-venue fallback if geo-blocked
      }

      // 4. Geo-block (HTTP 451/403) cross-venue fallback via OKX spot for the exact same BASE-QUOTE pair
      if (sawGeoBlock) {
        const split = splitBinanceCompactPair(normalized);
        if (split && (split.quote === 'USDT' || split.quote === 'USDC' || split.quote === 'EUR')) {
          const okxInstId = `${split.base}-${split.quote}`;
          const { status, data } = await fetchJsonWithTimeout(
            `${OKX_BASE_URL}/market/ticker?instId=${encodeURIComponent(okxInstId)}`,
            5000
          );
          if (status === 200 && data && typeof data === 'object') {
            const payload = data as {
              code?: string;
              data?: Array<{ instId?: string; last?: string }>;
            };
            const row = payload.code === '0' && Array.isArray(payload.data) ? payload.data[0] : null;
            const price = row ? Number(row.last) : NaN;
            if (
              row &&
              Number.isFinite(price) &&
              price > 0 &&
              verifyUpstreamSpotSymbolMatch({
                source: 'okx',
                requestedSymbol: `OKX:${okxInstId}`,
                upstreamSymbol: row.instId,
              })
            ) {
              return {
                price,
                upstreamSymbol: row.instId ?? okxInstId,
                source: 'binance',
                venueFallback: 'okx_451_fallback',
              };
            }
          }
        }
      }

      return null;
    }

    if (source === 'okx') {
      const match = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (!match) return null;
      const instId = match[1];
      const { status, data } = await fetchJsonWithTimeout(
        `${OKX_BASE_URL}/market/ticker?instId=${encodeURIComponent(instId)}`,
        5000
      );
      if (status !== 200 || !data || typeof data !== 'object') return null;
      const payload = data as {
        code?: string;
        data?: Array<{ instId?: string; last?: string }>;
      };
      const row = payload.code === '0' && Array.isArray(payload.data) ? payload.data[0] : null;
      const price = row ? Number(row.last) : NaN;
      if (
        !row ||
        !Number.isFinite(price) ||
        price <= 0 ||
        !verifyUpstreamSpotSymbolMatch({
          source: 'okx',
          requestedSymbol: symbol,
          upstreamSymbol: row.instId,
        })
      ) {
        return null;
      }
      return { price, upstreamSymbol: row.instId ?? instId, source: 'okx' };
    }

    if (source === 'kraken') {
      const match = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (!match) return null;
      const pairId = match[1];
      let expectedUpstreamKeys: string[] | undefined;
      let queryPair = pairId.replace('-', '');
      try {
        const krakenCatalog = await getKrakenPairs();
        const meta = krakenCatalog.byPairId.get(pairId);
        if (meta) {
          queryPair = meta.upstreamKey;
          expectedUpstreamKeys = [meta.upstreamKey, meta.pair.symbol];
        }
      } catch {
        // Proceed with compact pairId query; verifyUpstreamSpotSymbolMatch handles legacy aliases
      }
      const { status, data } = await fetchJsonWithTimeout(
        `${KRAKEN_BASE_URL}/Ticker?pair=${encodeURIComponent(queryPair)}`,
        5000
      );
      if (status !== 200 || !data || typeof data !== 'object') return null;
      const payload = data as {
        error?: string[];
        result?: Record<string, { c?: [string, string] }>;
      };
      if (Array.isArray(payload.error) && payload.error.length > 0) return null;
      const entries = Object.entries(payload.result ?? {});
      for (const [returnedKey, row] of entries) {
        const price = Number(row?.c?.[0]);
        if (
          Number.isFinite(price) &&
          price > 0 &&
          verifyUpstreamSpotSymbolMatch({
            source: 'kraken',
            requestedSymbol: symbol,
            upstreamSymbol: returnedKey,
            expectedUpstreamKeys,
          })
        ) {
          return { price, upstreamSymbol: returnedKey, source: 'kraken' };
        }
      }
      return null;
    }

    if (source === 'kucoin') {
      const match = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (!match) return null;
      const instId = match[1];

      // Prefer /market/stats because it echoes data.symbol in the response payload
      try {
        const { status, data } = await fetchJsonWithTimeout(
          `${KUCOIN_BASE_URL}/market/stats?symbol=${encodeURIComponent(instId)}`,
          5000
        );
        if (status === 200 && data && typeof data === 'object') {
          const payload = data as {
            code?: string;
            data?: { symbol?: string; last?: string };
          };
          const price = payload.code === '200000' ? Number(payload.data?.last) : NaN;
          if (
            Number.isFinite(price) &&
            price > 0 &&
            verifyUpstreamSpotSymbolMatch({
              source: 'kucoin',
              requestedSymbol: symbol,
              upstreamSymbol: payload.data?.symbol,
            })
          ) {
            return {
              price,
              upstreamSymbol: payload.data?.symbol ?? instId,
              source: 'kucoin',
            };
          }
        }
      } catch {
        // Fall through to level1 endpoint
      }

      const { status, data } = await fetchJsonWithTimeout(
        `${KUCOIN_BASE_URL}/market/orderbook/level1?symbol=${encodeURIComponent(instId)}`,
        5000
      );
      if (status !== 200 || !data || typeof data !== 'object') return null;
      const payload = data as { code?: string; data?: { price?: string } };
      const price = payload.code === '200000' ? Number(payload.data?.price) : NaN;
      if (!Number.isFinite(price) || price <= 0) return null;
      return {
        price,
        upstreamSymbol: instId,
        source: 'kucoin',
        venueFallback: 'kucoin_level1',
      };
    }

    if (source === 'dex') {
      const match = DEX_SYMBOL_REGEX.exec(symbol.trim());
      if (!match) return null;
      const network = match[1] as DexNetwork;
      const poolAddress = match[3];
      const netCfg = DEX_NETWORK_CONFIG[network];
      if (!netCfg) return null;

      try {
        const { status, data } = await fetchJsonWithTimeout(
          `${DEXSCREENER_BASE_URL}/pairs/${netCfg.dsChain}/${encodeURIComponent(poolAddress)}`,
          6000
        );
        if (status === 200 && data && typeof data === 'object') {
          const payload = data as {
            pair?: { pairAddress?: string; priceUsd?: string };
            pairs?: Array<{ pairAddress?: string; priceUsd?: string }>;
          };
          const candidates = [
            ...(payload.pair ? [payload.pair] : []),
            ...(Array.isArray(payload.pairs) ? payload.pairs : []),
          ];
          for (const pair of candidates) {
            const price = Number(pair.priceUsd);
            if (
              Number.isFinite(price) &&
              price > 0 &&
              verifyUpstreamSpotSymbolMatch({
                source: 'dex',
                requestedSymbol: symbol,
                upstreamSymbol: pair.pairAddress,
              })
            ) {
              return { price, upstreamSymbol: pair.pairAddress ?? poolAddress, source: 'dex' };
            }
          }
        }
      } catch {
        // Fall through to GeckoTerminal pool check
      }

      const { status, data } = await fetchJsonWithTimeout(
        `${GECKOTERMINAL_BASE_URL}/networks/${netCfg.gtSlug}/pools/${encodeURIComponent(poolAddress)}`,
        6000,
        'application/json;version=20230302'
      );
      if (status === 200 && data && typeof data === 'object') {
        const attrs = (
          data as {
            data?: { attributes?: { address?: string; base_token_price_usd?: string } };
          }
        ).data?.attributes;
        const price = Number(attrs?.base_token_price_usd);
        if (
          Number.isFinite(price) &&
          price > 0 &&
          verifyUpstreamSpotSymbolMatch({
            source: 'dex',
            requestedSymbol: symbol,
            upstreamSymbol: attrs?.address,
          })
        ) {
          return {
            price,
            upstreamSymbol: attrs?.address ?? poolAddress,
            source: 'dex',
            venueFallback: 'geckoterminal',
          };
        }
      }
      return null;
    }

    // Yahoo Finance (stocks, ETFs, continuous futures 1! -> =F)
    const yahooSym = toYahooFinanceSymbol(symbol);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(
        `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSym)}?interval=1m&range=1d`,
        {
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'User-Agent': YAHOO_USER_AGENT,
          },
        }
      );
      if (!response.ok) return null;
      const payload = (await response.json().catch(() => null)) as {
        chart?: {
          result?: Array<{
            meta?: { symbol?: string; regularMarketPrice?: number };
            indicators?: { quote?: Array<{ close?: Array<number | null> }> };
          }>;
        };
      } | null;
      const first = payload?.chart?.result?.[0];
      if (!first) return null;
      const returnedSymbol = first.meta?.symbol;
      if (
        !verifyUpstreamSpotSymbolMatch({
          source: 'yahoo',
          requestedSymbol: symbol,
          upstreamSymbol: returnedSymbol,
        })
      ) {
        return null;
      }
      let price = Number(first.meta?.regularMarketPrice);
      if (!Number.isFinite(price) || price <= 0) {
        const closes = first.indicators?.quote?.[0]?.close ?? [];
        for (let i = closes.length - 1; i >= 0; i--) {
          const c = closes[i];
          if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
            price = c;
            break;
          }
        }
      }
      if (!Number.isFinite(price) || price <= 0) return null;
      return { price, upstreamSymbol: returnedSymbol ?? yahooSym, source: 'yahoo' };
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return null;
  }
}

const alertCandleCache = new Map<
  string,
  { bars: OhlcBarRecord[]; cachedAt: number; ttlMs: number }
>();

/**
 * Fetches historical OHLC candles for a `(symbol, timeframe)` across all 4 market feeds
 * (Binance including slash pairs, OKX, GeckoTerminal DEX, and Yahoo Finance including 1! -> =F)
 * for dynamic EMA alert evaluation on both `/api/cron/check-alerts` and `/api/alerts/ema-evaluate`.
 */
async function fetchAlertTimeframeBars(
  symbol: string,
  timeframe: CronAlertTimeframe
): Promise<OhlcBarRecord[]> {
  const cacheKey = `${symbol}::${timeframe}`;
  const now = Date.now();
  const ttlMs =
    timeframe === '1d' || timeframe === '1w' || timeframe === '1M'
      ? 90 * 1000
      : 25 * 1000;
  const cached = alertCandleCache.get(cacheKey);
  if (cached && now - cached.cachedAt < cached.ttlMs) {
    return cached.bars;
  }

  let bars: OhlcBarRecord[] = [];
  const source = resolveServerAlertSource(symbol);

  try {
    if (source === 'ratio') {
      const parsedRatio = parseRatioSymbol(symbol);
      if (parsedRatio) {
        const [resA, resB] = await Promise.all([
          fetchCachedLegBars(parsedRatio.numerator, timeframe as TimeframeInterval),
          fetchCachedLegBars(parsedRatio.denominator, timeframe as TimeframeInterval),
        ]);
        bars = alignAndBuildRatioBars(resA.bars, resB.bars, timeframe as TimeframeInterval);
      }
    } else if (source === 'dex') {
      const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
      if (dexMatch) {
        const network = dexMatch[1] as DexNetwork;
        const poolAddress = dexMatch[3];
        const res = await enqueueDexAnalyticsFetch(() =>
          fetchDexKlines(network, poolAddress, timeframe)
        );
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
        const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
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
        const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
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

const RATIO_LEG_KLINES_LATEST_TTL_MS = 45 * 1000;
const RATIO_LEG_KLINES_HISTORY_TTL_MS = 5 * 60 * 1000;
const RATIO_LEG_QUOTE_TTL_MS = 12 * 1000;

interface CachedLegBarsEntry {
  bars: OhlcBarRecord[];
  hasMore: boolean;
  cachedAt: number;
  ttlMs: number;
}

const ratioLegKlinesCache = new Map<string, CachedLegBarsEntry>();
const ratioLegKlinesInFlight = new Map<
  string,
  Promise<{ bars: OhlcBarRecord[]; hasMore: boolean }>
>();
const ratioLegQuoteCache = new Map<string, { quote: TickerQuote | null; cachedAt: number }>();
const ratioLegQuoteInFlight = new Map<string, Promise<TickerQuote | null>>();

async function fetchUncachedLegBars(
  symbol: string,
  interval: TimeframeInterval,
  endTimeMs?: number
): Promise<{ bars: OhlcBarRecord[]; hasMore: boolean }> {
  const source = resolveServerAlertSource(symbol);

  if (source === 'dex') {
    const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
    if (!dexMatch) return { bars: [], hasMore: false };
    const network = dexMatch[1] as DexNetwork;
    const poolAddress = dexMatch[3];
    const res = await fetchDexKlines(network, poolAddress, interval, endTimeMs);
    return { bars: res.bars, hasMore: res.bars.length > 0 };
  }

  if (source === 'kraken') {
    const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!krakenMatch) return { bars: [], hasMore: false };
    const res = await fetchKrakenKlinesServer(krakenMatch[1], interval);
    const filteredBars =
      endTimeMs !== undefined ? res.bars.filter((b) => b.timestamp < endTimeMs) : res.bars;
    return { bars: filteredBars, hasMore: false };
  }

  if (source === 'kucoin') {
    const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!kucoinMatch) return { bars: [], hasMore: false };
    const res = await fetchKucoinKlinesServer(kucoinMatch[1], interval, endTimeMs);
    return { bars: res.bars, hasMore: res.hasMore };
  }

  if (source === 'okx') {
    const okxMatch = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    const mappedBar = OKX_BAR_MAP[interval];
    if (!okxMatch || !mappedBar) return { bars: [], hasMore: false };
    const instId = okxMatch[1];
    const endpoint = endTimeMs !== undefined ? 'history-candles' : 'candles';
    const url = new URL(`${OKX_BASE_URL}/market/${endpoint}`);
    url.searchParams.set('instId', instId);
    url.searchParams.set('bar', mappedBar);
    url.searchParams.set('limit', '300');
    if (endTimeMs !== undefined) {
      url.searchParams.set('after', String(Math.trunc(endTimeMs)));
    }
    const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as { code?: string; data?: unknown[] };
      if (payload.code === '0' && Array.isArray(payload.data)) {
        const bars = normalizeBinanceKlineRows(payload.data);
        return { bars, hasMore: bars.length >= 200 };
      }
    }
    return { bars: [], hasMore: false };
  }

  if (source === 'binance') {
    const normalized = normalizeBinanceSymbolServer(symbol);
    if (!normalized || !ALLOWED_INTERVALS.has(interval)) return { bars: [], hasMore: false };
    const url = new URL(`${BINANCE_BASE_URL}/klines`);
    url.searchParams.set('symbol', normalized);
    url.searchParams.set('interval', interval);
    url.searchParams.set('limit', '1000');
    if (endTimeMs !== undefined) {
      url.searchParams.set('endTime', String(Math.trunc(endTimeMs)));
    }
    const { status, data } = await fetchJsonWithTimeout(url.toString(), 12000);
    if (status === 200 && Array.isArray(data)) {
      const bars = normalizeBinanceKlineRows(data);
      return { bars, hasMore: bars.length >= 500 };
    }
    return { bars: [], hasMore: false };
  }

  // Yahoo Finance (stocks, ETFs, indices, continuous futures 1! -> =F)
  const res = await fetchYahooStockKlines(symbol, interval, endTimeMs);
  return { bars: res.bars, hasMore: res.hasMore };
}

async function fetchCachedLegBars(
  symbol: string,
  interval: TimeframeInterval,
  endTimeMs?: number
): Promise<{ bars: OhlcBarRecord[]; hasMore: boolean }> {
  const endBucket = endTimeMs !== undefined ? String(Math.trunc(endTimeMs)) : 'latest';
  const cacheKey = `${symbol}::${interval}::${endBucket}`;
  const now = Date.now();
  const cached = ratioLegKlinesCache.get(cacheKey);
  if (cached && now - cached.cachedAt < cached.ttlMs) {
    return { bars: cached.bars, hasMore: cached.hasMore };
  }

  const inFlight = ratioLegKlinesInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const ttlMs =
    endTimeMs !== undefined ? RATIO_LEG_KLINES_HISTORY_TTL_MS : RATIO_LEG_KLINES_LATEST_TTL_MS;

  const promise = (async () => {
    try {
      const result = await fetchUncachedLegBars(symbol, interval, endTimeMs);
      if (result.bars.length > 0) {
        if (ratioLegKlinesCache.size > 300) {
          const oldest = ratioLegKlinesCache.keys().next().value;
          if (oldest) ratioLegKlinesCache.delete(oldest);
        }
        ratioLegKlinesCache.set(cacheKey, {
          bars: result.bars,
          hasMore: result.hasMore,
          cachedAt: Date.now(),
          ttlMs,
        });
      }
      return result;
    } catch (err) {
      if (cached) {
        return { bars: cached.bars, hasMore: cached.hasMore };
      }
      throw err;
    } finally {
      ratioLegKlinesInFlight.delete(cacheKey);
    }
  })();

  ratioLegKlinesInFlight.set(cacheKey, promise);
  return promise;
}

async function fetchUncachedLegQuote(symbol: string): Promise<TickerQuote | null> {
  const now = Date.now();
  const source = resolveServerAlertSource(symbol);

  if (source === 'binance') {
    const normalized = normalizeBinanceSymbolServer(symbol);
    if (!normalized) return null;
    try {
      const tdSnaps = await getBinanceTradingDaySnapshots([normalized]);
      const td = tdSnaps.get(normalized);
      if (td && Number.isFinite(td.price) && td.price > 0) {
        return {
          symbol,
          price: td.price,
          changePct: Number.isFinite(td.change24h) ? td.change24h : 0,
          utcDayOpen: td.utcDayOpen,
          utcDayKey: td.utcDayKey,
          updatedAt: now,
        };
      }
    } catch {
      // Fall through to 24hr snapshot
    }
    try {
      const snaps = await getBinanceTickerSnapshots();
      const snap = snaps.get(normalized);
      if (snap && Number.isFinite(snap.price) && snap.price > 0) {
        return {
          symbol,
          price: snap.price,
          changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
          updatedAt: now,
        };
      }
    } catch {
      // Fall through to ticker/price
    }
    const { status, data } = await fetchJsonWithTimeout(
      `${BINANCE_BASE_URL}/ticker/price?symbol=${encodeURIComponent(normalized)}`,
      6000
    );
    if (status === 200 && data && typeof data === 'object') {
      const p = Number((data as { price?: string }).price);
      if (Number.isFinite(p) && p > 0) {
        return { symbol, price: p, changePct: 0, updatedAt: now };
      }
    }
    return null;
  }

  if (source === 'kraken') {
    const match = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!match) return null;
    const snaps = await getKrakenTickerSnapshots();
    const snap = snaps.get(match[1]);
    if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return null;
    return {
      symbol,
      price: snap.price,
      changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
      utcDayOpen: snap.utcDayOpen,
      utcDayKey: snap.utcDayKey,
      updatedAt: now,
    };
  }

  if (source === 'kucoin') {
    const match = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!match) return null;
    const snaps = await getKucoinTickerSnapshots();
    const snap = snaps.get(match[1]);
    if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return null;
    return {
      symbol,
      price: snap.price,
      changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
      utcDayOpen: snap.utcDayOpen,
      utcDayKey: snap.utcDayKey,
      updatedAt: now,
    };
  }

  if (source === 'okx') {
    const match = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!match) return null;
    const snaps = await getOkxTickerSnapshots();
    const snap = snaps.get(match[1]);
    if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return null;
    return {
      symbol,
      price: snap.price,
      changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
      utcDayOpen: snap.utcDayOpen,
      utcDayKey: snap.utcDayKey,
      updatedAt: now,
    };
  }

  if (source === 'dex') {
    const cachedDex = dexQuoteCache.get(symbol);
    if (cachedDex && now - cachedDex.cachedAt < DEX_QUOTE_CACHE_TTL_MS && cachedDex.quote.price > 0) {
      return {
        symbol,
        price: cachedDex.quote.price,
        changePct: cachedDex.quote.changePct,
        utcDayOpen: cachedDex.quote.utcDayOpen,
        utcDayKey: cachedDex.quote.utcDayKey,
        updatedAt: cachedDex.quote.updatedAt,
      };
    }
    const match = DEX_SYMBOL_REGEX.exec(symbol);
    if (!match) return null;
    const network = match[1] as DexNetwork;
    const poolAddress = match[3];
    const dsChain = DEX_NETWORK_CONFIG[network].dsChain;
    const url = `${DEXSCREENER_BASE_URL}/pairs/${dsChain}/${encodeURIComponent(poolAddress)}`;
    const { status, data } = await fetchJsonWithTimeout(url, 8000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as { pairs?: DexScreenerPairRaw[]; pair?: DexScreenerPairRaw };
      const pair = Array.isArray(payload.pairs) ? payload.pairs[0] : payload.pair;
      const price = Number(pair?.priceUsd);
      if (Number.isFinite(price) && price > 0) {
        const changePct = Number(pair?.priceChange?.h24 ?? 0);
        return {
          symbol,
          price,
          changePct: Number.isFinite(changePct) ? changePct : 0,
          updatedAt: now,
        };
      }
    }
    return null;
  }

  // Yahoo Finance (stocks, ETFs, futures)
  const yahooQuote = await fetchYahooStockQuote(symbol);
  if (!yahooQuote || !Number.isFinite(yahooQuote.price) || yahooQuote.price <= 0) return null;
  const derivedPriceChange =
    typeof yahooQuote.previousClose === 'number' &&
    Number.isFinite(yahooQuote.previousClose) &&
    yahooQuote.previousClose > 0
      ? yahooQuote.price - yahooQuote.previousClose
      : undefined;
  return {
    symbol,
    price: yahooQuote.price,
    changePct: Number.isFinite(yahooQuote.changePct) ? yahooQuote.changePct : 0,
    ...(derivedPriceChange !== undefined ? { priceChange: derivedPriceChange } : {}),
    previousClose: yahooQuote.previousClose,
    currency: yahooQuote.currency,
    name: yahooQuote.name,
    exchange: yahooQuote.exchange,
    updatedAt: yahooQuote.updatedAt || now,
  };
}

async function fetchCachedLegQuote(symbol: string): Promise<TickerQuote | null> {
  const now = Date.now();
  const cached = ratioLegQuoteCache.get(symbol);
  if (cached && now - cached.cachedAt < RATIO_LEG_QUOTE_TTL_MS) {
    return cached.quote;
  }

  const inFlight = ratioLegQuoteInFlight.get(symbol);
  if (inFlight) return inFlight;

  const promise = (async () => {
    try {
      const quote = await fetchUncachedLegQuote(symbol);
      if (ratioLegQuoteCache.size > 300) {
        const oldest = ratioLegQuoteCache.keys().next().value;
        if (oldest) ratioLegQuoteCache.delete(oldest);
      }
      ratioLegQuoteCache.set(symbol, { quote, cachedAt: Date.now() });
      return quote;
    } catch {
      return cached?.quote ?? null;
    } finally {
      ratioLegQuoteInFlight.delete(symbol);
    }
  })();

  ratioLegQuoteInFlight.set(symbol, promise);
  return promise;
}

async function fetchRatioQuotesServer(
  ratioSymbols: readonly string[]
): Promise<Record<string, TickerQuote>> {
  const parsedList = ratioSymbols
    .map((s) => parseRatioSymbol(s))
    .filter((p): p is NonNullable<typeof p> => p !== null);

  if (parsedList.length === 0) return {};

  const uniqueLegs = Array.from(
    new Set(parsedList.flatMap((p) => [p.numerator, p.denominator]))
  );

  const legQuoteMap = new Map<string, TickerQuote | null>();
  const BATCH_SIZE = 6;
  for (let i = 0; i < uniqueLegs.length; i += BATCH_SIZE) {
    const batch = uniqueLegs.slice(i, i + BATCH_SIZE);
    const settled = await Promise.allSettled(batch.map((leg) => fetchCachedLegQuote(leg)));
    for (let j = 0; j < batch.length; j++) {
      const outcome = settled[j];
      legQuoteMap.set(batch[j], outcome.status === 'fulfilled' ? outcome.value : null);
    }
  }

  const quotes: Record<string, TickerQuote> = {};
  const now = Date.now();
  for (const parsed of parsedList) {
    const computed = computeRatioQuote(
      parsed.canonical,
      legQuoteMap.get(parsed.numerator),
      legQuoteMap.get(parsed.denominator),
      now
    );
    if (computed) {
      quotes[parsed.canonical] = computed;
    }
  }
  return quotes;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  const ownerStartupWarning = getOwnerStartupWarning(parseOwnerAllowlistConfig());
  if (ownerStartupWarning) {
    console.warn(ownerStartupWarning);
  }

  // Generous per-IP rate limit for normal market quotes, klines, and search polling
  app.use('/api', (req, res, next) => {
    if (DEDICATED_RATE_LIMITED_PATHS.has(req.path)) {
      next();
      return;
    }
    const clientIp = getRequestClientIp(req);
    if (!enforceRateLimit(marketPollingRateLimiter, `market:${clientIp}`, res)) {
      return;
    }
    next();
  });

  app.post('/api/portfolio/analytics', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: false,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Sign in required to load historical portfolio analytics.',
    });
    if (!authUser) return;

    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }

    const rawRange = typeof body.range === 'string' ? body.range.trim().toLowerCase() : '30d';
    if (!ALLOWED_ANALYTICS_RANGES.has(rawRange as PortfolioAnalyticsRange)) {
      res.status(400).json({
        error: 'Invalid range. Allowed values: 24h, 7d, 30d, 90d, all.',
      });
      return;
    }
    const range = rawRange as PortfolioAnalyticsRange;

    const holdings = sanitizeAnalyticsHoldingsBody(body.holdings);
    if (holdings === null) {
      res.status(400).json({ error: 'holdings must be an array of at most 200 positions.' });
      return;
    }

    if (holdings.length === 0) {
      res.json({
        range,
        valuationMode: 'backtest',
        points: [],
        assetMetrics: {},
        fxRatesToUsd: { USD: 1 },
        portfolioChange24hUsd: 0,
        portfolioChange24hPct: 0,
        warnings: [],
        generatedAt: Date.now(),
      });
      return;
    }

    const nowMs = Date.now();
    const HOUR_MS = 60 * 60 * 1000;
    const DAY_MS = 24 * HOUR_MS;
    const cacheTtl = range === '24h' ? PORTFOLIO_24H_CACHE_TTL_MS : PORTFOLIO_LONG_CACHE_TTL_MS;
    const warnings: string[] = [];

    try {
      // 1. Collect unique currencies and fetch live FX rates to USD
      const uniqueCurrencies = new Set<string>(['USD']);
      for (const h of holdings) {
        uniqueCurrencies.add(h.currency);
      }
      const fxRatesToUsd: Record<string, number> = { USD: 1 };
      await Promise.all(
        Array.from(uniqueCurrencies).map(async (cur) => {
          const { rate, live } = await getLiveFxRateToUsd(cur);
          fxRatesToUsd[cur] = rate;
          if (!live && cur !== 'USD' && cur !== 'USDT' && cur !== 'USDC') {
            warnings.push(`Using fallback USD FX rate for ${cur}.`);
          }
        })
      );

      // 2. Collect unique symbols to fetch (+ BTCUSDT benchmark)
      const symbolAssetTypes = new Map<string, 'crypto' | 'stock'>();
      symbolAssetTypes.set('BTCUSDT', 'crypto');
      for (const h of holdings) {
        if (!symbolAssetTypes.has(h.symbol)) {
          symbolAssetTypes.set(h.symbol, h.assetType);
        }
      }

      const hourlyBarsBySymbol = new Map<string, OhlcBarRecord[]>();
      const dailyBarsBySymbol = new Map<string, OhlcBarRecord[]>();
      const needDailyForChart = range === '90d' || range === 'all';

      const uniqueSymbols = Array.from(symbolAssetTypes.entries());
      // Fetch in modest batches to avoid overwhelming upstream APIs
      const BATCH_SIZE = 6;
      for (let i = 0; i < uniqueSymbols.length; i += BATCH_SIZE) {
        const batch = uniqueSymbols.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async ([sym, assetType]) => {
            try {
              const hourly = await fetchPortfolioSymbolBars(
                sym,
                assetType,
                'hourly',
                PORTFOLIO_24H_CACHE_TTL_MS
              );
              hourlyBarsBySymbol.set(sym, hourly);
            } catch (err) {
              console.warn('[portfolio/analytics] hourly fetch failed:', sym, err instanceof Error ? err.message : err);
              hourlyBarsBySymbol.set(sym, []);
            }

            // Always fetch daily bars if chart needs 90d/all OR if hourly doesn't span 30d (e.g. OKX 300h = 12.5d)
            const hourlyBars = hourlyBarsBySymbol.get(sym) ?? [];
            const hourlySpans30d =
              hourlyBars.length > 0 && hourlyBars[0].timestamp <= nowMs - 28 * DAY_MS;

            if (needDailyForChart || !hourlySpans30d) {
              try {
                const daily = await fetchPortfolioSymbolBars(
                  sym,
                  assetType,
                  'daily',
                  cacheTtl
                );
                dailyBarsBySymbol.set(sym, daily);
              } catch (err) {
                console.warn('[portfolio/analytics] daily fetch failed:', sym, err instanceof Error ? err.message : err);
                dailyBarsBySymbol.set(sym, []);
              }
            }
          })
        );
      }

      // 3. Determine range window & valuation mode (dated vs backtest)
      let rangeStartMs = nowMs - 30 * DAY_MS;
      if (range === '24h') rangeStartMs = nowMs - DAY_MS;
      else if (range === '7d') rangeStartMs = nowMs - 7 * DAY_MS;
      else if (range === '30d') rangeStartMs = nowMs - 30 * DAY_MS;
      else if (range === '90d') rangeStartMs = nowMs - 90 * DAY_MS;
      else if (range === 'all') {
        let earliestTx = Infinity;
        for (const h of holdings) {
          for (const tx of h.transactions ?? []) {
            if (tx.date > 0 && tx.date < earliestTx) {
              earliestTx = tx.date;
            }
          }
        }
        // Default "All" lookback to 1 year (or earliest transaction date, bounded to 2 years)
        const minAll = nowMs - 730 * DAY_MS;
        rangeStartMs =
          Number.isFinite(earliestTx) && earliestTx < nowMs - 7 * DAY_MS
            ? Math.max(minAll, earliestTx - DAY_MS)
            : nowMs - 365 * DAY_MS;
      }

      const rangeSpanMs = Math.max(HOUR_MS, nowMs - rangeStartMs);
      let hasHistoricalDatedTx = false;
      for (const h of holdings) {
        for (const tx of h.transactions ?? []) {
          if (tx.date > 0 && tx.date <= nowMs - rangeSpanMs * 0.15) {
            hasHistoricalDatedTx = true;
            break;
          }
        }
        if (hasHistoricalDatedTx) break;
      }
      const valuationMode: 'dated' | 'backtest' = hasHistoricalDatedTx ? 'dated' : 'backtest';

      // 4. Build aligned timestamp grid from BTCUSDT bars
      const btcChartBars = needDailyForChart
        ? dailyBarsBySymbol.get('BTCUSDT') ?? hourlyBarsBySymbol.get('BTCUSDT') ?? []
        : hourlyBarsBySymbol.get('BTCUSDT') ?? dailyBarsBySymbol.get('BTCUSDT') ?? [];

      const rawGridBars = btcChartBars.filter((b) => b.timestamp >= rangeStartMs);
      const timestamps: number[] = [];

      if (rawGridBars.length >= 2) {
        const targetCount =
          range === '24h'
            ? 25
            : range === '7d'
              ? 84
              : range === '30d'
                ? 120
                : range === '90d'
                  ? 90
                  : 160;
        const step = Math.max(1, Math.floor(rawGridBars.length / targetCount));
        for (let i = 0; i < rawGridBars.length; i += step) {
          timestamps.push(rawGridBars[i].timestamp);
        }
        const lastTs = rawGridBars[rawGridBars.length - 1].timestamp;
        if (timestamps[timestamps.length - 1] !== lastTs) {
          timestamps.push(lastTs);
        }
      } else {
        // Fallback uniform synthetic grid if BTC feed temporarily unavailable
        const steps = range === '24h' ? 24 : range === '7d' ? 42 : 60;
        const delta = rangeSpanMs / steps;
        for (let i = 0; i <= steps; i++) {
          timestamps.push(Math.round(rangeStartMs + i * delta));
        }
      }

      // 5. Evaluate portfolio USD value & BTC benchmark at every aligned timestamp
      const rawPoints: Array<{
        timestamp: number;
        portfolioValueUsd: number;
        btcPrice: number | null;
      }> = [];

      for (const ts of timestamps) {
        let totalUsd = 0;
        for (const h of holdings) {
          const qty = computeHoldingQuantityAtTimestamp(h, ts, valuationMode === 'dated');
          if (qty <= 0) continue;

          const primaryBars = needDailyForChart
            ? dailyBarsBySymbol.get(h.symbol) ?? hourlyBarsBySymbol.get(h.symbol) ?? []
            : hourlyBarsBySymbol.get(h.symbol)?.length
              ? hourlyBarsBySymbol.get(h.symbol)!
              : dailyBarsBySymbol.get(h.symbol) ?? [];

          // If hourly bars don't reach far enough back for 30d (e.g. OKX), fall back to daily bars for earlier timestamps
          let priceNative = lookupPriceAtOrBefore(primaryBars, ts, false);
          if (priceNative === null) {
            const altBars = dailyBarsBySymbol.get(h.symbol) ?? hourlyBarsBySymbol.get(h.symbol) ?? [];
            priceNative = lookupPriceAtOrBefore(altBars, ts, true);
          }
          if (priceNative === null) {
            priceNative = h.avgBuyPrice;
          }

          const fx = fxRatesToUsd[h.currency] ?? 1;
          totalUsd += qty * priceNative * fx;
        }

        const btcPrice = lookupPriceAtOrBefore(btcChartBars, ts, true);
        rawPoints.push({
          timestamp: ts,
          portfolioValueUsd: Number.isFinite(totalUsd) ? totalUsd : 0,
          btcPrice,
        });
      }

      const baseIndex = rawPoints.findIndex(
        (p) => p.portfolioValueUsd > 0 && p.btcPrice !== null && p.btcPrice > 0
      );
      const baseVal = baseIndex >= 0 ? rawPoints[baseIndex].portfolioValueUsd : 0;
      const baseBtc = baseIndex >= 0 ? (rawPoints[baseIndex].btcPrice ?? 0) : 0;

      const points = rawPoints.map((p, idx) => {
        if (baseIndex < 0 || idx < baseIndex || baseVal <= 0) {
          return {
            timestamp: p.timestamp,
            portfolioValueUsd: Number(p.portfolioValueUsd.toFixed(2)),
            portfolioReturnPct: 0,
            btcReturnPct: 0,
          };
        }
        const portfolioReturnPct = ((p.portfolioValueUsd - baseVal) / baseVal) * 100;
        const btcReturnPct =
          baseBtc > 0 && p.btcPrice !== null ? ((p.btcPrice - baseBtc) / baseBtc) * 100 : 0;
        return {
          timestamp: p.timestamp,
          portfolioValueUsd: Number(p.portfolioValueUsd.toFixed(2)),
          portfolioReturnPct: Number(portfolioReturnPct.toFixed(2)),
          btcReturnPct: Number(btcReturnPct.toFixed(2)),
        };
      });

      // 6. Compute per-asset 1h%, 24h%, 7d%, 30d% metrics + aggregate 24h portfolio delta
      const assetMetrics: Record<
        string,
        {
          symbol: string;
          latestPrice: number | null;
          latestPriceUsd: number | null;
          change1h: number | null;
          change24h: number | null;
          change7d: number | null;
          change30d: number | null;
        }
      > = {};

      const processedSymbols = new Set<string>();
      for (const h of holdings) {
        if (processedSymbols.has(h.symbol)) continue;
        processedSymbols.add(h.symbol);

        const hourly = hourlyBarsBySymbol.get(h.symbol) ?? [];
        const daily = dailyBarsBySymbol.get(h.symbol) ?? [];
        const fx = fxRatesToUsd[h.currency] ?? 1;

        const latestPrice =
          hourly.length > 0
            ? hourly[hourly.length - 1].close
            : daily.length > 0
              ? daily[daily.length - 1].close
              : null;

        const latestPriceUsd =
          latestPrice !== null && Number.isFinite(latestPrice) ? latestPrice * fx : null;

        // 1h% from hourly bars (compare latest vs previous bar if within 4h)
        let change1h: number | null = null;
        if (hourly.length >= 2) {
          const lastBar = hourly[hourly.length - 1];
          const prevBar = hourly[hourly.length - 2];
          if (
            lastBar.timestamp - prevBar.timestamp <= 4 * HOUR_MS &&
            prevBar.close > 0 &&
            latestPrice !== null
          ) {
            change1h = ((latestPrice - prevBar.close) / prevBar.close) * 100;
          }
        }

        // For crypto assets, align daily change to today's 00:00 UTC candle open (TradingView-style 1D)
        const isCryptoHolding =
          h.assetType === 'crypto' && resolveServerAlertSource(h.symbol) !== 'yahoo';
        const todayUtcOpen = isCryptoHolding ? extractTodayUtcDayOpen(daily, nowMs) : null;
        const utcDaily =
          todayUtcOpen !== null && latestPrice !== null
            ? computeUtcDailyChange(latestPrice, todayUtcOpen)
            : null;
        const change24h =
          utcDaily !== null
            ? utcDaily.changePct
            : (computeHorizonChangePct(latestPrice, hourly, nowMs, DAY_MS, 18 * HOUR_MS) ??
              computeHorizonChangePct(latestPrice, daily, nowMs, DAY_MS, 4 * DAY_MS));

        const change7d =
          computeHorizonChangePct(latestPrice, hourly, nowMs, 7 * DAY_MS, 2 * DAY_MS) ??
          computeHorizonChangePct(latestPrice, daily, nowMs, 7 * DAY_MS, 4 * DAY_MS);

        const change30d =
          computeHorizonChangePct(latestPrice, daily, nowMs, 30 * DAY_MS, 6 * DAY_MS) ??
          computeHorizonChangePct(latestPrice, hourly, nowMs, 30 * DAY_MS, 4 * DAY_MS);

        if (latestPrice === null) {
          warnings.push(`Historical candles unavailable for ${h.symbol}.`);
        }

        assetMetrics[h.symbol] = {
          symbol: h.symbol,
          latestPrice,
          latestPriceUsd,
          change1h: change1h !== null && Number.isFinite(change1h) ? Number(change1h.toFixed(2)) : null,
          change24h: change24h !== null && Number.isFinite(change24h) ? Number(change24h.toFixed(2)) : null,
          change7d: change7d !== null && Number.isFinite(change7d) ? Number(change7d.toFixed(2)) : null,
          change30d: change30d !== null && Number.isFinite(change30d) ? Number(change30d.toFixed(2)) : null,
        };
      }

      // Compute aggregate 24h portfolio dollar and % change from per-holding 24h delta
      let totalNowUsd = 0;
      let totalPrev24hUsd = 0;
      for (const h of holdings) {
        const m = assetMetrics[h.symbol];
        const fx = fxRatesToUsd[h.currency] ?? 1;
        const currentUsd = h.quantity * (m?.latestPrice ?? h.avgBuyPrice) * fx;
        totalNowUsd += currentUsd;
        if (m && m.change24h !== null && m.change24h > -99.9) {
          totalPrev24hUsd += currentUsd / (1 + m.change24h / 100);
        } else {
          totalPrev24hUsd += currentUsd;
        }
      }
      const portfolioChange24hUsd = totalNowUsd - totalPrev24hUsd;
      const portfolioChange24hPct =
        totalPrev24hUsd > 0 ? (portfolioChange24hUsd / totalPrev24hUsd) * 100 : 0;

      res.json({
        range,
        valuationMode,
        points,
        assetMetrics,
        fxRatesToUsd,
        portfolioChange24hUsd: Number(portfolioChange24hUsd.toFixed(2)),
        portfolioChange24hPct: Number(portfolioChange24hPct.toFixed(2)),
        warnings: warnings.slice(0, 8),
        generatedAt: nowMs,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Portfolio analytics failed';
      console.error('[POST /api/portfolio/analytics]', message);
      res.status(502).json({ error: 'Unable to compute portfolio analytics right now.' });
    }
  });

  app.get('/api/pairs', async (_req, res) => {
    try {
      const [data, tickers] = await Promise.all([
        getBinancePairs(),
        getBinanceTickerSnapshots(),
      ]);
      const tradingDayMap = await getBinanceCatalogTradingDaySnapshots(data.pairs);
      const enriched = data.pairs.map((p) => {
        const td = tradingDayMap.get(p.symbol);
        const snap = td ?? tickers.get(p.symbol);
        if (!snap) return p;
        return {
          ...p,
          priceUsd: snap.price,
          change24h: snap.change24h,
          ...(snap.utcDayOpen !== undefined ? { utcDayOpen: snap.utcDayOpen } : {}),
          ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
          high24h: snap.high24h ?? tickers.get(p.symbol)?.high24h,
          low24h: snap.low24h ?? tickers.get(p.symbol)?.low24h,
          volume24hUsd: snap.volume24h ?? tickers.get(p.symbol)?.volume24h,
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        pairs: enriched,
        cachedAt: data.cachedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Binance pairs';
      console.error('[GET /api/pairs]', message);
      res.status(502).json({ error: 'Unable to load Binance spot pairs right now.' });
    }
  });

  app.get('/api/binance/tickers', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = rawList
      .split(',')
      .map((s) => normalizeBinanceSymbolServer(s))
      .filter((s): s is string => s !== null)
      .slice(0, 100);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const snapshots = await getBinanceTradingDaySnapshots(requested);
      const now = Date.now();
      const quotes: Record<
        string,
        {
          symbol: string;
          price: number;
          changePct: number;
          priceChange?: number;
          utcDayOpen?: number;
          utcDayKey?: string;
          high24h?: number;
          low24h?: number;
          volume24h?: number;
          exchange: string;
          updatedAt: number;
        }
      > = {};

      for (const sym of requested) {
        const snap = snapshots.get(sym);
        if (!snap) continue;
        quotes[sym] = {
          symbol: sym,
          price: snap.price,
          changePct: snap.change24h,
          ...(snap.priceChange !== undefined ? { priceChange: snap.priceChange } : {}),
          ...(snap.utcDayOpen !== undefined ? { utcDayOpen: snap.utcDayOpen } : {}),
          ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
          high24h: snap.high24h,
          low24h: snap.low24h,
          volume24h: snap.volume24h,
          exchange: 'Binance Spot',
          updatedAt: now,
        };
      }

      res.setHeader('Cache-Control', 'public, max-age=5');
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Binance tradingDay tickers';
      console.error('[GET /api/binance/tickers]', message);
      res.status(502).json({ error: 'Unable to fetch Binance quotes right now.' });
    }
  });

  app.get('/api/okx/pairs', async (_req, res) => {
    try {
      const [data, tickers] = await Promise.all([
        getOkxPairs(),
        getOkxTickerSnapshots(),
      ]);
      const enriched = data.pairs.map((p) => {
        const snap = p.instId ? tickers.get(p.instId) : undefined;
        if (!snap) return p;
        return {
          ...p,
          priceUsd: snap.price,
          change24h: snap.change24h,
          ...(snap.utcDayOpen !== undefined ? { utcDayOpen: snap.utcDayOpen } : {}),
          ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
          high24h: snap.high24h,
          low24h: snap.low24h,
          volume24hUsd: snap.volume24h,
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        pairs: enriched,
        cachedAt: data.cachedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch OKX pairs';
      console.error('[GET /api/okx/pairs]', message);
      res.status(502).json({ error: 'Unable to load OKX spot pairs right now.' });
    }
  });

  app.get('/api/okx/klines', async (req, res) => {
    const rawInstParam =
      typeof req.query.instId === 'string'
        ? req.query.instId.trim().toUpperCase()
        : typeof req.query.symbol === 'string'
          ? req.query.symbol.trim().toUpperCase().replace(/^OKX:/, '')
          : '';
    const rawBar =
      typeof req.query.bar === 'string'
        ? req.query.bar.trim()
        : typeof req.query.interval === 'string'
          ? req.query.interval.trim()
          : '1H';
    const rawAfter = req.query.after !== undefined ? Number(req.query.after) : undefined;

    if (!OKX_INST_ID_REGEX.test(rawInstParam)) {
      res.status(400).json({ error: 'Invalid OKX instId parameter.' });
      return;
    }

    const mappedBar = OKX_BAR_MAP[rawBar];
    if (!mappedBar) {
      res.status(400).json({
        error: 'Invalid OKX bar parameter. Allowed: 1m, 5m, 15m, 1H, 4H, 1Dutc, 1Wutc, 1Mutc.',
      });
      return;
    }

    if (
      rawAfter !== undefined &&
      (!Number.isFinite(rawAfter) || rawAfter <= 0 || rawAfter > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid after parameter.' });
      return;
    }

    const afterInt = rawAfter !== undefined ? Math.trunc(rawAfter) : undefined;
    const canonicalSymbol = `OKX:${rawInstParam}`;

    try {
      const pairsData = await getOkxPairs();
      const matched = pairsData.byInstId.get(rawInstParam);
      if (!matched) {
        res.status(404).json({ error: `Unsupported OKX spot pair: ${rawInstParam}` });
        return;
      }

      const cacheKey = `${canonicalSymbol}:${mappedBar}:${afterInt ?? 'latest'}`;
      const cached = klinesCache.get(cacheKey);
      const now = Date.now();
      if (cached && now - cached.cachedAt < cached.ttl) {
        res.json({
          symbol: canonicalSymbol,
          instId: rawInstParam,
          bar: mappedBar,
          pricePrecision: cached.pricePrecision,
          volumePrecision: cached.volumePrecision,
          hasMore: Boolean(cached.hasMore),
          bars: cached.bars,
        });
        return;
      }

      const endpoint = afterInt !== undefined ? 'market/history-candles' : 'market/candles';
      const url = new URL(`${OKX_BASE_URL}/${endpoint}`);
      url.searchParams.set('instId', rawInstParam);
      url.searchParams.set('bar', mappedBar);
      url.searchParams.set('limit', afterInt !== undefined ? '100' : '300');
      if (afterInt !== undefined) {
        url.searchParams.set('after', String(afterInt));
      }

      const { status, data } = await fetchJsonWithTimeout(url.toString(), 12000);
      if (status !== 200 || !data || typeof data !== 'object') {
        throw new Error(`OKX candles HTTP ${status}`);
      }
      const payload = data as { code?: string; msg?: string; data?: unknown[] };
      if (payload.code !== '0' || !Array.isArray(payload.data)) {
        throw new Error(payload.msg || 'OKX candles returned invalid payload');
      }

      const bars = normalizeBinanceKlineRows(payload.data);
      const expectedPage = afterInt !== undefined ? 100 : 300;
      const hasMore = payload.data.length >= Math.min(expectedPage, 100) && bars.length > 0;
      const ttl =
        afterInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : OKX_LATEST_KLINES_CACHE_TTL_MS;

      if (klinesCache.size > 240) {
        const oldestKey = klinesCache.keys().next().value;
        if (oldestKey) klinesCache.delete(oldestKey);
      }
      klinesCache.set(cacheKey, {
        bars,
        pricePrecision: matched.pricePrecision,
        volumePrecision: matched.volumePrecision,
        hasMore,
        cachedAt: now,
        ttl,
      });

      res.json({
        symbol: canonicalSymbol,
        instId: rawInstParam,
        bar: mappedBar,
        pricePrecision: matched.pricePrecision,
        volumePrecision: matched.volumePrecision,
        hasMore,
        bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch OKX candles';
      console.error('[GET /api/okx/klines]', rawInstParam, mappedBar, message);
      res.status(502).json({ error: `Unable to fetch historical candle data for ${rawInstParam}.` });
    }
  });

  app.get('/api/kraken/pairs', async (_req, res) => {
    try {
      const [data, tickers] = await Promise.all([
        getKrakenPairs(),
        getKrakenTickerSnapshots(),
      ]);
      const enriched = data.pairs.map((p) => {
        const snap = p.instId ? tickers.get(p.instId) : undefined;
        if (!snap) return p;
        return {
          ...p,
          priceUsd: snap.price,
          change24h: snap.change24h,
          ...(snap.utcDayOpen !== undefined ? { utcDayOpen: snap.utcDayOpen } : {}),
          ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
          high24h: snap.high24h,
          low24h: snap.low24h,
          volume24hUsd: snap.quoteVolume24h ?? snap.volume24h,
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        pairs: enriched,
        cachedAt: data.cachedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Kraken pairs';
      console.error('[GET /api/kraken/pairs]', message);
      res.status(502).json({ error: 'Unable to load Kraken spot pairs right now.' });
    }
  });

  app.get('/api/kraken/tickers', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = rawList
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => KRAKEN_SYMBOL_REGEX.test(s))
      .slice(0, 60);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const snapshots = await getKrakenTickerSnapshots();
      const now = Date.now();
      const quotes: Record<
        string,
        {
          symbol: string;
          price: number;
          changePct: number;
          priceChange?: number;
          utcDayOpen?: number;
          utcDayKey?: string;
          high24h?: number;
          low24h?: number;
          volume24h?: number;
          exchange: string;
          updatedAt: number;
        }
      > = {};

      for (const sym of requested) {
        try {
          const match = KRAKEN_SYMBOL_REGEX.exec(sym);
          if (!match) continue;
          const snap = snapshots.get(match[1]);
          if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) continue;
          quotes[sym] = {
            symbol: sym,
            price: snap.price,
            changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
            ...(snap.priceChange !== undefined && Number.isFinite(snap.priceChange)
              ? { priceChange: snap.priceChange }
              : {}),
            ...(snap.utcDayOpen !== undefined && Number.isFinite(snap.utcDayOpen)
              ? { utcDayOpen: snap.utcDayOpen }
              : {}),
            ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
            high24h: snap.high24h,
            low24h: snap.low24h,
            volume24h: snap.volume24h,
            exchange: 'Kraken Spot',
            updatedAt: now,
          };
        } catch {
          // Isolate individual Kraken symbol errors without failing sibling quotes
        }
      }

      res.setHeader('Cache-Control', 'public, max-age=5');
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Kraken tickers';
      console.error('[GET /api/kraken/tickers]', message);
      res.status(502).json({ error: 'Unable to fetch Kraken quotes right now.' });
    }
  });

  app.get('/api/kraken/klines', async (req, res) => {
    const rawPairParam =
      typeof req.query.pair === 'string'
        ? req.query.pair.trim().toUpperCase().replace(/^KRAKEN:/, '')
        : typeof req.query.symbol === 'string'
          ? req.query.symbol.trim().toUpperCase().replace(/^KRAKEN:/, '')
          : '';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1h';

    if (!KRAKEN_PAIR_ID_REGEX.test(rawPairParam)) {
      res.status(400).json({ error: 'Invalid Kraken pair parameter.' });
      return;
    }

    if (!KRAKEN_INTERVAL_MAP[rawInterval]) {
      res.status(400).json({
        error: 'Invalid Kraken interval parameter. Allowed: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    const canonicalSymbol = `KRAKEN:${rawPairParam}`;
    const cacheKey = `${canonicalSymbol}:${rawInterval}:latest`;
    const now = Date.now();
    const cached = klinesCache.get(cacheKey);
    if (cached && now - cached.cachedAt < cached.ttl) {
      res.json({
        symbol: canonicalSymbol,
        pair: rawPairParam,
        interval: rawInterval,
        pricePrecision: cached.pricePrecision,
        volumePrecision: cached.volumePrecision,
        hasMore: false,
        bars: cached.bars,
      });
      return;
    }

    try {
      const result = await fetchKrakenKlinesServer(rawPairParam, rawInterval);
      if (klinesCache.size > 240) {
        const oldestKey = klinesCache.keys().next().value;
        if (oldestKey) klinesCache.delete(oldestKey);
      }
      klinesCache.set(cacheKey, {
        bars: result.bars,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: false,
        cachedAt: now,
        ttl: KRAKEN_LATEST_KLINES_CACHE_TTL_MS,
      });

      res.json({
        symbol: canonicalSymbol,
        pair: rawPairParam,
        interval: rawInterval,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: false,
        bars: result.bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Kraken candles';
      console.error('[GET /api/kraken/klines]', rawPairParam, rawInterval, message);
      res.status(502).json({ error: `Unable to fetch Kraken candle data for ${rawPairParam}.` });
    }
  });

  app.get('/api/kucoin/pairs', async (_req, res) => {
    try {
      const [data, tickers] = await Promise.all([
        getKucoinPairs(),
        getKucoinTickerSnapshots(),
      ]);
      const enriched = data.pairs.map((p) => {
        const snap = p.instId ? tickers.get(p.instId) : undefined;
        if (!snap) return p;
        return {
          ...p,
          priceUsd: snap.price,
          change24h: snap.change24h,
          high24h: snap.high24h,
          low24h: snap.low24h,
          volume24hUsd: snap.quoteVolume24h ?? snap.volume24h,
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        pairs: enriched,
        cachedAt: data.cachedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch KuCoin pairs';
      console.error('[GET /api/kucoin/pairs]', message);
      res.status(502).json({ error: 'Unable to load KuCoin spot pairs right now.' });
    }
  });

  app.get('/api/kucoin/tickers', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = rawList
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => KUCOIN_SYMBOL_REGEX.test(s))
      .slice(0, 60);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const snapshots = await getKucoinTickerSnapshots();
      const now = Date.now();
      const todayKey = getUtcDayKey(now);
      const quotes: Record<
        string,
        {
          symbol: string;
          price: number;
          changePct: number;
          priceChange?: number;
          utcDayOpen?: number;
          utcDayKey?: string;
          high24h?: number;
          low24h?: number;
          volume24h?: number;
          exchange: string;
          updatedAt: number;
        }
      > = {};

      await Promise.allSettled(
        requested.map(async (sym) => {
          try {
            const match = KUCOIN_SYMBOL_REGEX.exec(sym);
            if (!match) return;
            const instId = match[1];
            const snap = snapshots.get(instId);
            if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return;
            const utcOpen = await getKucoinUtcDayOpen(instId, now);
            const daily = utcOpen !== null ? computeUtcDailyChange(snap.price, utcOpen) : null;
            quotes[sym] = {
              symbol: sym,
              price: snap.price,
              changePct: daily
                ? daily.changePct
                : Number.isFinite(snap.change24h)
                  ? snap.change24h
                  : 0,
              ...(daily ? { priceChange: daily.priceChange } : {}),
              ...(utcOpen !== null ? { utcDayOpen: utcOpen, utcDayKey: todayKey } : {}),
              high24h: snap.high24h,
              low24h: snap.low24h,
              volume24h: snap.volume24h,
              exchange: 'KuCoin Spot',
              updatedAt: now,
            };
          } catch {
            // Isolate individual KuCoin symbol errors without failing sibling quotes
          }
        })
      );

      res.setHeader('Cache-Control', 'public, max-age=5');
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch KuCoin tickers';
      console.error('[GET /api/kucoin/tickers]', message);
      res.status(502).json({ error: 'Unable to fetch KuCoin quotes right now.' });
    }
  });

  app.get('/api/kucoin/klines', async (req, res) => {
    const rawInstParam =
      typeof req.query.instId === 'string'
        ? req.query.instId.trim().toUpperCase().replace(/^KUCOIN:/, '')
        : typeof req.query.symbol === 'string'
          ? req.query.symbol.trim().toUpperCase().replace(/^KUCOIN:/, '')
          : '';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1h';
    const rawEndTime = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;

    if (!KUCOIN_INST_ID_REGEX.test(rawInstParam)) {
      res.status(400).json({ error: 'Invalid KuCoin symbol parameter.' });
      return;
    }

    if (!KUCOIN_INTERVAL_MAP[rawInterval]) {
      res.status(400).json({
        error: 'Invalid KuCoin interval parameter. Allowed: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    if (
      rawEndTime !== undefined &&
      (!Number.isFinite(rawEndTime) || rawEndTime <= 0 || rawEndTime > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid endTime parameter.' });
      return;
    }

    const endTimeInt = rawEndTime !== undefined ? Math.trunc(rawEndTime) : undefined;
    const canonicalSymbol = `KUCOIN:${rawInstParam}`;
    const cacheKey = `${canonicalSymbol}:${rawInterval}:${endTimeInt ?? 'latest'}`;
    const now = Date.now();
    const cached = klinesCache.get(cacheKey);
    if (cached && now - cached.cachedAt < cached.ttl) {
      res.json({
        symbol: canonicalSymbol,
        instId: rawInstParam,
        interval: rawInterval,
        pricePrecision: cached.pricePrecision,
        volumePrecision: cached.volumePrecision,
        hasMore: Boolean(cached.hasMore),
        bars: cached.bars,
      });
      return;
    }

    try {
      const result = await fetchKucoinKlinesServer(rawInstParam, rawInterval, endTimeInt);
      const ttl =
        endTimeInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : KUCOIN_LATEST_KLINES_CACHE_TTL_MS;
      if (klinesCache.size > 240) {
        const oldestKey = klinesCache.keys().next().value;
        if (oldestKey) klinesCache.delete(oldestKey);
      }
      klinesCache.set(cacheKey, {
        bars: result.bars,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: result.hasMore,
        cachedAt: now,
        ttl,
      });

      res.json({
        symbol: canonicalSymbol,
        instId: rawInstParam,
        interval: rawInterval,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: result.hasMore,
        bars: result.bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch KuCoin candles';
      console.error('[GET /api/kucoin/klines]', rawInstParam, rawInterval, message);
      res.status(502).json({ error: `Unable to fetch KuCoin candle data for ${rawInstParam}.` });
    }
  });

  app.get('/api/dex/search', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const sanitizedQ = rawQ.replace(/[\x00-\x1f\x7f]/g, '');
    if (sanitizedQ.length < 2 || sanitizedQ.length > 100) {
      res.status(400).json({ error: 'Query must be between 2 and 100 characters.' });
      return;
    }

    const rawNetwork =
      typeof req.query.network === 'string' ? req.query.network.trim().toLowerCase() : '';
    let requestedNetwork: DexNetwork | undefined;
    if (rawNetwork && rawNetwork !== 'all') {
      if (!Object.prototype.hasOwnProperty.call(DEX_NETWORK_CONFIG, rawNetwork)) {
        res.status(400).json({ error: 'Unsupported DEX network parameter.' });
        return;
      }
      requestedNetwork = rawNetwork as DexNetwork;
    }

    try {
      const pairs = await searchDexTokens(sanitizedQ, requestedNetwork);
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({ pairs });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'DEX search failed';
      console.error('[GET /api/dex/search]', sanitizedQ, message);
      res.status(502).json({ error: 'Unable to search on-chain DEX pairs right now.' });
    }
  });

  app.get('/api/dex/quotes', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = rawList
      .split(',')
      .map((s) => s.trim())
      .filter((s) => DEX_SYMBOL_REGEX.test(s))
      .slice(0, 20);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    const now = Date.now();
    const quotes: Record<string, DexQuoteRecord> = {};
    const missingItems: Array<{ symbol: string; network: DexNetwork; poolAddress: string }> = [];
    const missingByChain = new Map<
      string,
      Array<{ symbol: string; network: DexNetwork; poolAddress: string }>
    >();

    for (const sym of requested) {
      const cached = dexQuoteCache.get(sym);
      if (cached && now - cached.cachedAt < DEX_QUOTE_CACHE_TTL_MS) {
        quotes[sym] = cached.quote;
        continue;
      }
      const match = DEX_SYMBOL_REGEX.exec(sym);
      if (!match) continue;
      const network = match[1] as DexNetwork;
      const poolAddress = match[3];
      const netConfig = DEX_NETWORK_CONFIG[network];
      if (!netConfig) continue;
      const item = { symbol: sym, network, poolAddress };
      missingItems.push(item);
      const dsChain = netConfig.dsChain;
      const bucket = missingByChain.get(dsChain) ?? [];
      bucket.push(item);
      missingByChain.set(dsChain, bucket);
    }

    try {
      await Promise.allSettled(
        Array.from(missingByChain.entries()).map(async ([dsChain, items]) => {
          try {
            const addresses = items.map((i) => i.poolAddress).join(',');
            const url = `${DEXSCREENER_BASE_URL}/pairs/${dsChain}/${addresses}`;
            const { status, data } = await fetchJsonWithTimeout(url, 8000);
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

            const todayKey = getUtcDayKey(now);
            await Promise.allSettled(
              items.map(async (item) => {
                try {
                  const matched = byPoolLower.get(item.poolAddress.toLowerCase());
                  if (!matched) return;
                  const price = Number(matched.priceUsd);
                  if (!Number.isFinite(price) || price <= 0) return;
                  const fallbackChangePct = Number(matched.priceChange?.h24 ?? 0);
                  const volume24h = Number(matched.volume?.h24);
                  const utcOpen = await getDexUtcDayOpen(
                    item.symbol,
                    item.network,
                    item.poolAddress,
                    now
                  );
                  const daily = utcOpen !== null ? computeUtcDailyChange(price, utcOpen) : null;
                  const record: DexQuoteRecord = {
                    symbol: item.symbol,
                    price,
                    changePct: daily
                      ? daily.changePct
                      : Number.isFinite(fallbackChangePct)
                        ? fallbackChangePct
                        : 0,
                    ...(daily ? { priceChange: daily.priceChange } : {}),
                    ...(utcOpen !== null ? { utcDayOpen: utcOpen, utcDayKey: todayKey } : {}),
                    volume24h: Number.isFinite(volume24h) ? volume24h : undefined,
                    updatedAt: now,
                  };
                  quotes[item.symbol] = record;
                  setDexQuoteCacheEntry(item.symbol, record, now);
                } catch {
                  // Isolate individual DEX pool quote errors cleanly
                }
              })
            );
          } catch {
            // Isolate individual chain batch errors without failing other chains
          }
        })
      );

      // Fallback to GeckoTerminal direct pool lookup for any pool not returned by DexScreener
      const stillMissing = missingItems.filter((item) => !quotes[item.symbol]);
      if (stillMissing.length > 0) {
        const todayKey = getUtcDayKey(now);
        await Promise.allSettled(
          stillMissing.slice(0, 8).map(async (item) => {
            try {
              const gtSlug = DEX_NETWORK_CONFIG[item.network]?.gtSlug;
              if (!gtSlug) return;
              const url = `${GECKOTERMINAL_BASE_URL}/networks/${gtSlug}/pools/${encodeURIComponent(item.poolAddress)}`;
              const { status, data } = await fetchJsonWithTimeout(
                url,
                8000,
                'application/json;version=20230302'
              );
              if (status !== 200 || !data || typeof data !== 'object') return;
              const pool = (data as { data?: GeckoPoolItemRaw }).data;
              const attrs = pool?.attributes;
              const price = Number(attrs?.base_token_price_usd);
              if (!Number.isFinite(price) || price <= 0) return;
              const fallbackChangePct = Number(attrs?.price_change_percentage?.h24 ?? 0);
              const volume24h = Number(attrs?.volume_usd?.h24);
              const utcOpen = await getDexUtcDayOpen(
                item.symbol,
                item.network,
                item.poolAddress,
                now
              );
              const daily = utcOpen !== null ? computeUtcDailyChange(price, utcOpen) : null;
              const record: DexQuoteRecord = {
                symbol: item.symbol,
                price,
                changePct: daily
                  ? daily.changePct
                  : Number.isFinite(fallbackChangePct)
                    ? fallbackChangePct
                    : 0,
                ...(daily ? { priceChange: daily.priceChange } : {}),
                ...(utcOpen !== null ? { utcDayOpen: utcOpen, utcDayKey: todayKey } : {}),
                volume24h: Number.isFinite(volume24h) ? volume24h : undefined,
                updatedAt: now,
              };
              quotes[item.symbol] = record;
              setDexQuoteCacheEntry(item.symbol, record, now);
            } catch {
              // Isolate individual GeckoTerminal pool errors cleanly
            }
          })
        );
      }

      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'DEX quotes failed';
      console.error('[GET /api/dex/quotes]', message);
      res.status(502).json({ error: 'Unable to fetch on-chain DEX quotes right now.' });
    }
  });

  app.get('/api/stocks/search', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const sanitizedQ = rawQ.replace(/[\x00-\x1f\x7f]/g, '');
    if (sanitizedQ.length < 1 || sanitizedQ.length > 80) {
      res.status(400).json({ error: 'Query must be between 1 and 80 characters.' });
      return;
    }

    try {
      const results = await searchYahooStocks(sanitizedQ);
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json({ results });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stock search failed';
      console.error('[GET /api/stocks/search]', sanitizedQ, message);
      res.status(502).json({ error: 'Unable to search stocks and ETFs right now.' });
    }
  });

  app.get('/api/stocks/klines', async (req, res) => {
    const rawSymbol =
      typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : 'AAPL';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1d';
    const rawEndTime = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;

    if (!isYahooInstrumentSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Invalid stock, ETF, or futures symbol parameter.' });
      return;
    }

    if (!ALLOWED_INTERVALS.has(rawInterval)) {
      res.status(400).json({
        error: 'Invalid interval. Allowed values: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    if (
      rawEndTime !== undefined &&
      (!Number.isFinite(rawEndTime) || rawEndTime <= 0 || rawEndTime > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid endTime parameter.' });
      return;
    }

    const endTimeInt = rawEndTime !== undefined ? Math.trunc(rawEndTime) : undefined;
    const cacheKey = `STOCK:${rawSymbol}:${rawInterval}:${endTimeInt ?? 'latest'}`;
    const now = Date.now();
    const cached = klinesCache.get(cacheKey);
    if (cached && now - cached.cachedAt < cached.ttl) {
      res.json({
        symbol: rawSymbol,
        interval: rawInterval,
        currency: cached.currency ?? 'USD',
        pricePrecision: cached.pricePrecision,
        volumePrecision: cached.volumePrecision,
        hasMore: Boolean(cached.hasMore),
        bars: cached.bars,
      });
      return;
    }

    try {
      const result = await fetchYahooStockKlines(rawSymbol, rawInterval, endTimeInt);
      const ttl =
        endTimeInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : STOCK_LATEST_KLINES_CACHE_TTL_MS;

      if (klinesCache.size > 240) {
        const oldestKey = klinesCache.keys().next().value;
        if (oldestKey) klinesCache.delete(oldestKey);
      }
      klinesCache.set(cacheKey, {
        bars: result.bars,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        currency: result.currency,
        hasMore: result.hasMore,
        cachedAt: now,
        ttl,
      });

      res.json({
        symbol: rawSymbol,
        interval: rawInterval,
        currency: result.currency,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: result.hasMore,
        bars: result.bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stock klines failed';
      console.error('[GET /api/stocks/klines]', rawSymbol, rawInterval, message);
      res.status(502).json({ error: `Unable to load chart data for ${rawSymbol}.` });
    }
  });

  app.get('/api/stocks/quotes', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = Array.from(
      new Set(
        rawList
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => isYahooInstrumentSymbol(s))
      )
    ).slice(0, 50);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const quotes: Record<string, StockQuoteRecord> = {};
      const BATCH_SIZE = 5;
      for (let i = 0; i < requested.length; i += BATCH_SIZE) {
        const batch = requested.slice(i, i + BATCH_SIZE);
        const settled = await Promise.allSettled(
          batch.map((sym) => fetchYahooStockQuote(sym))
        );
        for (let j = 0; j < settled.length; j++) {
          const outcome = settled[j];
          if (outcome.status === 'fulfilled' && outcome.value) {
            quotes[batch[j]] = outcome.value;
          }
        }
      }
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stock quotes failed';
      console.error('[GET /api/stocks/quotes]', message);
      res.status(502).json({ error: 'Unable to fetch stock quotes right now.' });
    }
  });

  app.get('/api/ratio/klines', async (req, res) => {
    const rawSymbolParam =
      typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1d';
    const rawEndTime = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;

    const parsed = parseRatioSymbol(rawSymbolParam);
    if (!parsed) {
      res.status(400).json({
        error: 'Invalid ratio symbol. Expected format RATIO:SYMBOL_A/SYMBOL_B.',
      });
      return;
    }

    if (!ALLOWED_INTERVALS.has(rawInterval)) {
      res.status(400).json({
        error: 'Invalid interval. Allowed values: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    if (
      rawEndTime !== undefined &&
      (!Number.isFinite(rawEndTime) || rawEndTime <= 0 || rawEndTime > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid endTime parameter.' });
      return;
    }

    const endTimeInt = rawEndTime !== undefined ? Math.trunc(rawEndTime) : undefined;
    const interval = rawInterval as TimeframeInterval;

    try {
      const [resA, resB] = await Promise.all([
        fetchCachedLegBars(parsed.numerator, interval, endTimeInt),
        fetchCachedLegBars(parsed.denominator, interval, endTimeInt),
      ]);

      const bars = alignAndBuildRatioBars(resA.bars, resB.bars, interval);
      const pricePrecision = inferRatioPrecisionFromBars(bars);

      res.json({
        symbol: parsed.canonical,
        numerator: parsed.numerator,
        denominator: parsed.denominator,
        interval,
        pricePrecision,
        volumePrecision: 2,
        hasMore: Boolean(resA.hasMore && resB.hasMore && bars.length > 0),
        bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Ratio klines failed';
      console.error('[GET /api/ratio/klines]', parsed.canonical, interval, message);
      res.status(502).json({ error: `Unable to load ratio chart for ${parsed.displayLabel}.` });
    }
  });

  app.get('/api/ratio/quotes', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = Array.from(
      new Set(
        rawList
          .split(',')
          .map((s) => s.trim())
          .filter((s) => parseRatioSymbol(s) !== null)
      )
    ).slice(0, 30);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const quotes = await fetchRatioQuotesServer(requested);
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Ratio quotes failed';
      console.error('[GET /api/ratio/quotes]', message);
      res.status(502).json({ error: 'Unable to fetch ratio quotes right now.' });
    }
  });

  app.get('/api/klines', async (req, res) => {
    const rawSymbolParam =
      typeof req.query.symbol === 'string' ? req.query.symbol.trim() : 'BTCUSDT';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1h';
    const rawEndTime = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;

    if (!ALLOWED_INTERVALS.has(rawInterval)) {
      res.status(400).json({
        error: 'Invalid interval. Allowed values: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    if (
      rawEndTime !== undefined &&
      (!Number.isFinite(rawEndTime) || rawEndTime <= 0 || rawEndTime > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid endTime parameter.' });
      return;
    }

    const endTimeInt = rawEndTime !== undefined ? Math.trunc(rawEndTime) : undefined;

    // Route 1: Canonical On-Chain DEX Pool Symbol (e.g. DEX:solana:GRASS:<poolAddress>)
    const dexMatch = DEX_SYMBOL_REGEX.exec(rawSymbolParam);
    if (dexMatch) {
      const network = dexMatch[1] as DexNetwork;
      const poolAddress = dexMatch[3];
      const cacheKey = `${rawSymbolParam}:${rawInterval}:${endTimeInt ?? 'latest'}`;
      const cached = klinesCache.get(cacheKey);
      const now = Date.now();
      if (cached && now - cached.cachedAt < cached.ttl) {
        res.json({
          symbol: rawSymbolParam,
          interval: rawInterval,
          pricePrecision: cached.pricePrecision,
          volumePrecision: cached.volumePrecision,
          bars: cached.bars,
        });
        return;
      }

      try {
        const result = await fetchDexKlines(network, poolAddress, rawInterval, endTimeInt);
        const ttl =
          endTimeInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : DEX_LATEST_KLINES_CACHE_TTL_MS;

        if (klinesCache.size > 240) {
          const oldestKey = klinesCache.keys().next().value;
          if (oldestKey) klinesCache.delete(oldestKey);
        }
        klinesCache.set(cacheKey, {
          bars: result.bars,
          pricePrecision: result.pricePrecision,
          volumePrecision: result.volumePrecision,
          cachedAt: now,
          ttl,
        });

        res.json({
          symbol: rawSymbolParam,
          interval: rawInterval,
          pricePrecision: result.pricePrecision,
          volumePrecision: result.volumePrecision,
          bars: result.bars,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to fetch DEX OHLCV';
        console.error('[GET /api/klines DEX]', rawSymbolParam, rawInterval, message);
        res.status(502).json({ error: 'Unable to fetch on-chain historical candle data right now.' });
      }
      return;
    }

    // Route 2: Binance Spot Symbol (normalizes slash pairs like HYPE/USDT -> HYPEUSDT)
    const rawSymbol = normalizeBinanceSymbolServer(rawSymbolParam);
    if (!rawSymbol) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }

    try {
      const pairsData = await getBinancePairs();
      const matched = pairsData.bySymbol.get(rawSymbol);
      if (!matched) {
        res.status(404).json({ error: `Unsupported trading pair: ${rawSymbol}` });
        return;
      }

      const cacheKey = `${matched.symbol}:${rawInterval}:${endTimeInt ?? 'latest'}`;
      const cached = klinesCache.get(cacheKey);
      const now = Date.now();
      if (cached && now - cached.cachedAt < cached.ttl) {
        res.json({
          symbol: matched.symbol,
          interval: rawInterval,
          pricePrecision: cached.pricePrecision,
          volumePrecision: cached.volumePrecision,
          bars: cached.bars,
        });
        return;
      }

      const url = new URL(`${BINANCE_BASE_URL}/klines`);
      url.searchParams.set('symbol', matched.symbol);
      url.searchParams.set('interval', rawInterval);
      url.searchParams.set('limit', '1000');
      if (endTimeInt !== undefined) {
        url.searchParams.set('endTime', String(endTimeInt));
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      let rows: unknown[];
      try {
        const response = await fetch(url.toString(), {
          signal: controller.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
        });
        if (!response.ok) {
          throw new Error(`Binance klines HTTP ${response.status}`);
        }
        const json = (await response.json()) as unknown;
        if (!Array.isArray(json)) {
          throw new Error('Binance klines returned non-array payload');
        }
        rows = json;
      } finally {
        clearTimeout(timeout);
      }

      const bars = normalizeBinanceKlineRows(rows);
      const ttl = endTimeInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : LATEST_KLINES_CACHE_TTL_MS;

      if (klinesCache.size > 240) {
        const oldestKey = klinesCache.keys().next().value;
        if (oldestKey) klinesCache.delete(oldestKey);
      }
      klinesCache.set(cacheKey, {
        bars,
        pricePrecision: matched.pricePrecision,
        volumePrecision: matched.volumePrecision,
        cachedAt: now,
        ttl,
      });

      res.json({
        symbol: matched.symbol,
        interval: rawInterval,
        pricePrecision: matched.pricePrecision,
        volumePrecision: matched.volumePrecision,
        bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch klines';
      console.error('[GET /api/klines]', rawSymbol, rawInterval, message);
      res.status(502).json({ error: 'Unable to fetch historical candle data from Binance.' });
    }
  });

  // Cached token/asset logo fallback for newer crypto tokens missing from Elbstream (24h memory cache)
  const ICON_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const ICON_MISS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const ICON_CACHE_MAX_ENTRIES = 1000;
  const ICON_SYMBOL_REGEX = /^[A-Z0-9.\-^]{1,20}$/;
  const iconCache = new Map<string, { url: string | null; cachedAt: number; ttl: number }>();

  const isSafeHttpsIconUrl = (candidate: unknown): candidate is string => {
    if (typeof candidate !== 'string') return false;
    const trimmed = candidate.trim();
    if (!trimmed || trimmed.length > 512) return false;
    if (/missing[._-]/i.test(trimmed)) return false;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.startsWith('169.254.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  app.get('/api/icon/:symbol', async (req, res) => {
    const rawSym = String(req.params.symbol ?? '').trim().toUpperCase();
    if (!ICON_SYMBOL_REGEX.test(rawSym)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }

    const now = Date.now();
    const cached = iconCache.get(rawSym);
    if (cached && now - cached.cachedAt < cached.ttl) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({ symbol: rawSym, url: cached.url });
      return;
    }

    let resolvedUrl: string | null = null;

    // 1. Try GeckoTerminal token search first (strong coverage of modern DEX / meme tokens)
    try {
      const gtUrl = new URL(`${GECKOTERMINAL_BASE_URL}/search/pools`);
      gtUrl.searchParams.set('query', rawSym);
      gtUrl.searchParams.set('include', 'base_token');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(gtUrl.toString(), {
          signal: controller.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
        });
        if (response.ok) {
          const json = (await response.json()) as {
            included?: Array<{
              type?: string;
              attributes?: { symbol?: string; image_url?: string | null };
            }>;
          };
          if (Array.isArray(json.included)) {
            const exact = json.included.find(
              (item) =>
                item.type === 'token' &&
                item.attributes?.symbol?.trim().toUpperCase() === rawSym &&
                isSafeHttpsIconUrl(item.attributes?.image_url)
            );
            if (exact && isSafeHttpsIconUrl(exact.attributes?.image_url)) {
              resolvedUrl = exact.attributes.image_url.trim();
            }
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Fall through to CoinGecko search
    }

    // 2. Fallback to CoinGecko public search API
    if (!resolvedUrl) {
      try {
        const cgUrl = new URL('https://api.coingecko.com/api/v3/search');
        cgUrl.searchParams.set('query', rawSym);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetch(cgUrl.toString(), {
            signal: controller.signal,
            headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
          });
          if (response.ok) {
            const json = (await response.json()) as {
              coins?: Array<{ symbol?: string; large?: string; thumb?: string }>;
            };
            if (Array.isArray(json.coins)) {
              const exact = json.coins.find(
                (coin) =>
                  coin.symbol?.trim().toUpperCase() === rawSym &&
                  (isSafeHttpsIconUrl(coin.large) || isSafeHttpsIconUrl(coin.thumb))
              );
              if (exact) {
                const candidate = isSafeHttpsIconUrl(exact.large) ? exact.large : exact.thumb;
                if (isSafeHttpsIconUrl(candidate)) {
                  resolvedUrl = candidate.trim();
                }
              }
            }
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        // Ignore transient upstream errors and return null fallback cleanly
      }
    }

    if (iconCache.size >= ICON_CACHE_MAX_ENTRIES) {
      const oldestKey = iconCache.keys().next().value;
      if (oldestKey) iconCache.delete(oldestKey);
    }
    iconCache.set(rawSym, {
      url: resolvedUrl,
      cachedAt: now,
      ttl: resolvedUrl ? ICON_CACHE_TTL_MS : ICON_MISS_CACHE_TTL_MS,
    });

    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({ symbol: rawSym, url: resolvedUrl });
  });

  // Sync signed-in user's active alerts to the lightweight in-memory Starter-Tier checker
  // AND to the minimal non-sensitive Firestore cold-start mirror, returning any alerts
  // triggered while the user was away so the client reconciles Firestore.
  app.post('/api/alerts/sync', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: true,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Authentication required.',
    });
    if (!authUser) return;

    const body = req.body as { alerts?: unknown } | null;
    if (!body || !Array.isArray(body.alerts) || body.alerts.length > MAX_ALERTS_PER_USER) {
      res.status(400).json({ error: 'Invalid alerts payload.' });
      return;
    }

    // On first sync after a cold start, pull any pending cron-triggered IDs from the mirror
    if (!mirrorHydratedFromFirestore) {
      mirrorHydratedFromFirestore = true;
      const mirrorSnapshot = await fetchAlertMirrorFromFirestore();
      if (mirrorSnapshot) {
        for (const t of mirrorSnapshot.triggered) {
          serverTriggeredMirrorById.set(t.id, t);
        }
      }
    }

    const uid = authUser.uid;
    if (!serverActiveAlertsByUid.has(uid) && serverActiveAlertsByUid.size >= MAX_SYNCED_USERS) {
      const oldestUid = serverActiveAlertsByUid.keys().next().value;
      if (oldestUid && oldestUid !== MIRROR_OWNER_BUCKET) {
        serverActiveAlertsByUid.delete(oldestUid);
        serverTriggeredAlertsByUid.delete(oldestUid);
      }
    }

    // Clear the generic mirror bucket once a real authenticated session syncs its authoritative list
    serverActiveAlertsByUid.delete(MIRROR_OWNER_BUCKET);

    const nextActiveMap = new Map<string, ServerAlertRecord>();
    const pendingTriggeredMap = serverTriggeredAlertsByUid.get(uid);
    const pendingTriggered: ServerTriggeredRecord[] = [];
    const seenClientIds = new Set<string>();

    for (const raw of body.alerts) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      const symbol = typeof item.symbol === 'string' ? item.symbol.trim() : '';
      const rawAlertType = item.alertType;
      const condition = item.condition;
      const targetPrice = Number(item.targetPrice ?? 0);
      const active = item.active === true;
      const triggeredAt =
        typeof item.triggeredAt === 'number' && Number.isFinite(item.triggeredAt)
          ? Math.trunc(item.triggeredAt)
          : null;
      const createdAt =
        typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt > 0
          ? Math.trunc(item.createdAt)
          : Date.now();
      const updatedAt =
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) && item.updatedAt > 0
          ? Math.trunc(item.updatedAt)
          : 0;
      const note =
        typeof item.note === 'string' && item.note.trim()
          ? item.note.trim().slice(0, 200)
          : undefined;

      if (!ALERT_ID_REGEX.test(id)) continue;
      if (!isValidServerAlertSymbol(symbol)) continue;

      const isEma = rawAlertType === 'ema' || isCronEmaCondition(condition);
      let emaPeriod: number | undefined;
      let emaTimeframe: CronAlertTimeframe | undefined;
      let emaTriggerOn: CronAlertTriggerOn | undefined;
      let withinPct: number | undefined;

      if (isEma) {
        if (!isCronEmaCondition(condition)) continue;
        const parsedPeriod = Math.trunc(Number(item.emaPeriod));
        if (!Number.isFinite(parsedPeriod) || parsedPeriod < 2 || parsedPeriod > 500) continue;
        emaPeriod = parsedPeriod;
        emaTimeframe = isCronAlertTimeframe(item.emaTimeframe) ? item.emaTimeframe : '1d';
        emaTriggerOn = item.emaTriggerOn === 'live_price' ? 'live_price' : 'candle_close';
        if (condition === 'within_pct') {
          const parsedPct = Number(item.withinPct);
          withinPct =
            Number.isFinite(parsedPct) && parsedPct >= 0.05 && parsedPct <= 25
              ? Number(parsedPct.toFixed(2))
              : 1;
        }
      } else {
        if (!isCronStaticCondition(condition)) continue;
        if (!Number.isFinite(targetPrice) || targetPrice <= 0 || targetPrice > 1e12) continue;
      }

      seenClientIds.add(id);

      // If the background cron triggered this alert while client still shows it active, return it for reconciliation
      const bgTriggered = pendingTriggeredMap?.get(id) ?? serverTriggeredMirrorById.get(id);
      if (bgTriggered) {
        const rearmedAfterTrigger = updatedAt > bgTriggered.triggeredAt + 1000;
        if (active && triggeredAt === null && !rearmedAfterTrigger) {
          pendingTriggered.push(bgTriggered);
          continue;
        }
        // Client already persisted the triggered state or explicitly re-armed the alert — clear pending entry
        pendingTriggeredMap?.delete(id);
        serverTriggeredMirrorById.delete(id);
      }

      if (!active || triggeredAt !== null) continue;

      nextActiveMap.set(id, {
        id,
        ownerId: uid,
        symbol,
        source: resolveServerAlertSource(symbol),
        alertType: isEma ? 'ema' : 'price',
        condition,
        targetPrice: Number.isFinite(targetPrice) && targetPrice >= 0 ? targetPrice : 0,
        ...(isEma
          ? {
              emaPeriod,
              emaTimeframe,
              emaTriggerOn,
              ...(withinPct !== undefined ? { withinPct } : {}),
            }
          : {}),
        createdAt,
        ...(note ? { note } : {}),
        active: true,
        triggeredAt: null,
      });
    }

    // Prune pendingTriggered entries for alerts deleted by the user
    if (pendingTriggeredMap) {
      for (const id of Array.from(pendingTriggeredMap.keys())) {
        if (!seenClientIds.has(id)) {
          pendingTriggeredMap.delete(id);
        }
      }
      if (pendingTriggeredMap.size === 0) {
        serverTriggeredAlertsByUid.delete(uid);
      }
    }
    for (const id of Array.from(serverTriggeredMirrorById.keys())) {
      if (!seenClientIds.has(id)) {
        serverTriggeredMirrorById.delete(id);
      }
    }

    if (nextActiveMap.size > 0) {
      serverActiveAlertsByUid.set(uid, nextActiveMap);
    } else {
      serverActiveAlertsByUid.delete(uid);
    }

    // Mirror active thresholds to Firestore REST for Starter-Tier cold-start cron fallback (best-effort)
    void patchAlertMirrorInFirestore(
      buildMirrorAlertListFromMemory(),
      buildMirrorTriggeredListFromMemory()
    );

    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, synced: nextActiveMap.size, pendingTriggered });
  });

  // Compute live dynamic EMA values & evaluation states for client-side chart badges and multi-timeframe EMA alerts
  app.post('/api/alerts/ema-evaluate', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: false,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Sign in required to evaluate live EMA alerts.',
    });
    if (!authUser) return;

    const body = req.body as { items?: unknown } | null;
    if (!body || !Array.isArray(body.items) || body.items.length > 50) {
      res.status(400).json({ error: 'items must be an array of at most 50 EMA alert queries.' });
      return;
    }

    interface EmaEvalQueryItem {
      key: string;
      symbol: string;
      emaPeriod: number;
      emaTimeframe: CronAlertTimeframe;
      condition?: CronAlertCondition;
      emaTriggerOn: CronAlertTriggerOn;
      withinPct?: number;
      createdAt?: number;
      livePrice?: number;
      previousObservedPrice?: number;
      active: boolean;
      triggeredAt: number | null;
    }

    const parsedItems: EmaEvalQueryItem[] = [];
    const uniqueFetchPairs = new Map<string, { symbol: string; timeframe: CronAlertTimeframe }>();

    for (const raw of body.items) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const key = typeof obj.key === 'string' && obj.key.trim() ? obj.key.trim().slice(0, 160) : '';
      const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim() : '';
      const emaPeriod = Math.trunc(Number(obj.emaPeriod));
      const tfRaw = typeof obj.emaTimeframe === 'string' ? obj.emaTimeframe.trim() : '1d';
      if (!key || !isValidServerAlertSymbol(symbol)) continue;
      if (!Number.isFinite(emaPeriod) || emaPeriod < 2 || emaPeriod > 500) continue;
      if (!isCronAlertTimeframe(tfRaw)) continue;

      const condition = isCronEmaCondition(obj.condition) ? obj.condition : undefined;
      const emaTriggerOn: CronAlertTriggerOn =
        obj.emaTriggerOn === 'live_price' ? 'live_price' : 'candle_close';
      const withinRaw = Number(obj.withinPct);
      const withinPct =
        Number.isFinite(withinRaw) && withinRaw >= 0.05 && withinRaw <= 25
          ? Number(withinRaw.toFixed(2))
          : undefined;
      const createdAtRaw = Number(obj.createdAt);
      const createdAt =
        Number.isFinite(createdAtRaw) && createdAtRaw > 0 ? Math.trunc(createdAtRaw) : undefined;
      const liveRaw = Number(obj.livePrice);
      const livePrice = Number.isFinite(liveRaw) && liveRaw > 0 ? liveRaw : undefined;
      const prevRaw = Number(obj.previousObservedPrice);
      const previousObservedPrice = Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : undefined;
      const active = obj.active !== false;
      const trigAtRaw = obj.triggeredAt;
      const triggeredAt =
        typeof trigAtRaw === 'number' && Number.isFinite(trigAtRaw) ? Math.trunc(trigAtRaw) : null;

      parsedItems.push({
        key,
        symbol,
        emaPeriod,
        emaTimeframe: tfRaw,
        condition,
        emaTriggerOn,
        withinPct,
        createdAt,
        livePrice,
        previousObservedPrice,
        active,
        triggeredAt,
      });

      const pairKey = `${symbol}::${tfRaw}`;
      if (!uniqueFetchPairs.has(pairKey)) {
        uniqueFetchPairs.set(pairKey, { symbol, timeframe: tfRaw });
      }
    }

    const barsByPair = new Map<string, OhlcBarRecord[]>();
    const pairs = Array.from(uniqueFetchPairs.entries());
    const BATCH = 6;
    for (let i = 0; i < pairs.length; i += BATCH) {
      const slice = pairs.slice(i, i + BATCH);
      await Promise.allSettled(
        slice.map(async ([pairKey, { symbol, timeframe }]) => {
          const bars = await fetchAlertTimeframeBars(symbol, timeframe);
          barsByPair.set(pairKey, bars);
        })
      );
    }

    const nowMs = Date.now();
    const snapshots: Record<
      string,
      {
        emaValue: number | null;
        evaluatedPrice: number | null;
        distancePct: number | null;
        triggered: boolean;
        evaluatedBarTime: number | null;
      }
    > = {};

    const emaSpotCheckMemo = new Map<string, FreshSingleSymbolSpotResult | null>();
    const getMemoizedSpotPrice = async (
      sym: string
    ): Promise<FreshSingleSymbolSpotResult | null> => {
      if (emaSpotCheckMemo.has(sym)) {
        return emaSpotCheckMemo.get(sym) ?? null;
      }
      const spot = await fetchFreshSingleSymbolSpotPrice(sym);
      emaSpotCheckMemo.set(sym, spot);
      return spot;
    };

    for (const item of parsedItems) {
      const bars = barsByPair.get(`${item.symbol}::${item.emaTimeframe}`) ?? [];
      let effectiveLivePrice = item.livePrice;
      let effectivePrevPrice = item.previousObservedPrice;

      if (
        effectiveLivePrice !== undefined &&
        bars.length > 0 &&
        !isLivePricePlausibleForBars(effectiveLivePrice, bars, ALERT_OUTLIER_DEVIATION_THRESHOLD)
      ) {
        const freshSpot = await getMemoizedSpotPrice(item.symbol);
        const disagreement =
          freshSpot && freshSpot.price > 0
            ? computeRelativePriceDeviation(effectiveLivePrice, freshSpot.price)
            : null;
        if (freshSpot && freshSpot.price > 0 && disagreement !== null && disagreement <= 0.05) {
          effectiveLivePrice = freshSpot.price;
        } else {
          console.warn('[alerts/ema-evaluate] Dropped implausible client livePrice:', {
            symbol: item.symbol,
            timeframe: item.emaTimeframe,
            rawLivePrice: effectiveLivePrice,
            lastBarClose: bars[bars.length - 1]?.close ?? null,
            confirmedSpotPrice: freshSpot?.price ?? null,
          });
          effectiveLivePrice = freshSpot && freshSpot.price > 0 ? freshSpot.price : undefined;
        }
      }

      if (
        effectivePrevPrice !== undefined &&
        bars.length > 0 &&
        !isLivePricePlausibleForBars(effectivePrevPrice, bars, ALERT_OUTLIER_DEVIATION_THRESHOLD)
      ) {
        effectivePrevPrice = undefined;
      }

      if (item.condition && isCronEmaCondition(item.condition)) {
        const evalRes = evaluateEmaAlertOnBars(
          {
            active: item.active,
            triggeredAt: item.triggeredAt,
            condition: item.condition,
            emaPeriod: item.emaPeriod,
            emaTimeframe: item.emaTimeframe,
            emaTriggerOn: item.emaTriggerOn,
            withinPct: item.withinPct,
            createdAt: item.createdAt,
          },
          bars,
          {
            nowMs,
            livePrice: effectiveLivePrice,
            previousObservedPrice: effectivePrevPrice,
          }
        );
        snapshots[item.key] = evalRes;
      } else {
        const emaVal = getLatestEmaValue(bars, item.emaPeriod, effectiveLivePrice);
        const latestPrice =
          effectiveLivePrice ?? (bars.length > 0 ? bars[bars.length - 1].close : null);
        const distancePct =
          emaVal !== null && emaVal > 0 && latestPrice !== null
            ? ((latestPrice - emaVal) / emaVal) * 100
            : null;
        snapshots[item.key] = {
          emaValue: emaVal,
          evaluatedPrice: latestPrice,
          distancePct,
          triggered: false,
          evaluatedBarTime: bars.length > 0 ? bars[bars.length - 1].timestamp : null,
        };
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ snapshots, timestamp: nowMs });
  });

  // Deliver a Telegram notification when a live in-browser alert triggers
  app.post('/api/alerts/notify-telegram', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: true,
      limiter: aiTelegramRateLimiter,
      authErrorMessage: 'Authentication required.',
    });
    if (!authUser) return;

    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }

    const alertId = typeof body.alertId === 'string' ? body.alertId.trim() : '';
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim() : '';
    const alertType: CronAlertType = body.alertType === 'ema' ? 'ema' : 'price';
    const condition = body.condition;
    const targetPrice = Number(body.targetPrice);
    const triggeredPrice = Number(body.triggeredPrice);
    const emaPeriod =
      body.emaPeriod !== undefined ? Math.trunc(Number(body.emaPeriod)) : undefined;
    const emaTimeframe = isCronAlertTimeframe(body.emaTimeframe) ? body.emaTimeframe : undefined;
    const emaTriggerOn: CronAlertTriggerOn | undefined =
      body.emaTriggerOn === 'live_price'
        ? 'live_price'
        : body.emaTriggerOn === 'candle_close'
          ? 'candle_close'
          : undefined;
    const withinPct =
      typeof body.withinPct === 'number' && Number.isFinite(body.withinPct) && body.withinPct > 0
        ? body.withinPct
        : undefined;
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 200)
        : undefined;

    if (!ALERT_ID_REGEX.test(alertId) || !isValidServerAlertSymbol(symbol)) {
      res.status(400).json({ error: 'Invalid alert identifier or symbol.' });
      return;
    }
    if (alertType === 'ema') {
      if (!isCronEmaCondition(condition)) {
        res.status(400).json({ error: 'Invalid EMA alert condition.' });
        return;
      }
      if (!emaPeriod || emaPeriod < 2 || emaPeriod > 500 || !emaTimeframe) {
        res.status(400).json({ error: 'Invalid EMA period or timeframe.' });
        return;
      }
    } else if (!isCronStaticCondition(condition)) {
      res.status(400).json({ error: 'Invalid alert condition.' });
      return;
    }
    if (
      !Number.isFinite(targetPrice) ||
      targetPrice <= 0 ||
      !Number.isFinite(triggeredPrice) ||
      triggeredPrice <= 0
    ) {
      res.status(400).json({ error: 'Invalid price values.' });
      return;
    }

    if (isAlertInSpotRejectionCooldown(alertId)) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: false,
        delivered: false,
        rejected: true,
        reason: 'spot_check_cooldown',
        confirmedSpotPrice: null,
        configured: true,
      });
      return;
    }

    // Basic condition sanity check for static price triggers
    if (
      alertType === 'price' &&
      ((condition === 'above' && triggeredPrice < targetPrice) ||
        (condition === 'below' && triggeredPrice > targetPrice))
    ) {
      markAlertSpotRejectionCooldown(alertId);
      console.warn('[alerts/notify-telegram] Rejected trigger failing static condition:', {
        alertId,
        symbol,
        condition,
        rawPrice: triggeredPrice,
        targetPrice,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: false,
        delivered: false,
        rejected: true,
        reason: 'condition_not_met',
        confirmedSpotPrice: null,
        configured: true,
      });
      return;
    }

    const lastValidPrice = serverLastObservedPriceBySymbol.get(symbol) ?? null;
    const spotDecision = needsFreshSpotConfirmation({
      candidatePrice: triggeredPrice,
      targetPrice,
      lastValidPrice,
      threshold: ALERT_OUTLIER_DEVIATION_THRESHOLD,
      requireWhenHistoryMissing: true,
    });

    let effectiveTriggeredPrice = triggeredPrice;

    if (spotDecision.required) {
      const freshSpot = await fetchFreshSingleSymbolSpotPrice(symbol);
      const validation = validateConfirmedSpotTrigger({
        alertType,
        condition,
        targetPrice,
        candidatePrice: triggeredPrice,
        confirmedSpotPrice: freshSpot?.price ?? null,
        previousPrice: lastValidPrice,
        withinPct,
        emaTriggerOn,
      });

      if (!validation.confirmed) {
        markAlertSpotRejectionCooldown(alertId);
        console.warn('[alerts/notify-telegram] Rejected anomalous trigger:', {
          alertId,
          symbol,
          alertType,
          condition,
          rawPrice: triggeredPrice,
          confirmedSpotPrice: freshSpot?.price ?? null,
          confirmedUpstreamSymbol: freshSpot?.upstreamSymbol ?? null,
          venueFallback: freshSpot?.venueFallback ?? null,
          targetPrice,
          lastValidPrice,
          checkReason: spotDecision.reason,
          rejectionReason: validation.reason,
          disagreementPct: validation.disagreementPct,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: false,
          delivered: false,
          rejected: true,
          reason: validation.reason,
          confirmedSpotPrice: freshSpot?.price ?? null,
          configured: true,
        });
        return;
      }

      effectiveTriggeredPrice = validation.effectivePrice ?? triggeredPrice;
      if (freshSpot && Number.isFinite(freshSpot.price) && freshSpot.price > 0) {
        serverLastObservedPriceBySymbol.set(symbol, freshSpot.price);
      }
    } else {
      serverLastObservedPriceBySymbol.set(symbol, triggeredPrice);
    }

    // Mark inactive in server registry & Firestore mirror only AFTER spot verification succeeds
    serverActiveAlertsByUid.get(authUser.uid)?.delete(alertId);
    serverActiveAlertsByUid.get(MIRROR_OWNER_BUCKET)?.delete(alertId);
    void patchAlertMirrorInFirestore(
      buildMirrorAlertListFromMemory(),
      buildMirrorTriggeredListFromMemory()
    );

    const dedupKey =
      alertType === 'ema'
        ? `${authUser.uid}:${alertId}:ema:${emaTimeframe}:${emaPeriod}`
        : `${authUser.uid}:${alertId}:${targetPrice}`;
    if (!claimTelegramDeliverySlot(dedupKey)) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, delivered: false, configured: true });
      return;
    }

    const message = formatTelegramAlertMessage({
      symbol,
      alertType,
      condition,
      targetPrice,
      triggeredPrice: effectiveTriggeredPrice,
      emaPeriod,
      emaTimeframe,
      emaTriggerOn,
      withinPct,
      note,
    });
    const result = await sendTelegramMessage(message);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: result.ok || !result.configured,
      delivered: result.ok,
      rejected: false,
      effectivePrice: effectiveTriggeredPrice,
      configured: result.configured,
    });
  });

  // Send a test Telegram alert from the Alerts panel
  app.post('/api/alerts/test-telegram', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: true,
      limiter: aiTelegramRateLimiter,
      authErrorMessage: 'Sign in to send a test Telegram alert.',
    });
    if (!authUser) return;

    const result = await sendTelegramMessage(formatTelegramTestMessage(authUser.email));
    res.setHeader('Cache-Control', 'no-store');
    if (!result.configured) {
      res.status(503).json({ ok: false, error: result.error });
      return;
    }
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error || 'Telegram delivery failed.' });
      return;
    }
    res.json({ ok: true, sentAt: Date.now() });
  });

  // Lightweight, zero-cost background alert checker (GET or POST /api/cron/check-alerts)
  // Secured via x-cron-secret header or ?secret= query param compared against CRON_SECRET.
  // Supports both static price alerts AND dynamic timeframe-aware EMA alerts across all 4 market feeds.
  // Checks in-memory cache first; if empty after a container cold restart, falls back to
  // fetching the minimal active-alerts mirror via Firestore REST (GET) and updates it (PATCH).
  const handleCronCheckAlerts = async (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');

    const clientIp = getRequestClientIp(req);
    if (!enforceRateLimit(cronRateLimiter, `cron-alerts:${clientIp}`, res)) {
      return;
    }

    const cronAuth = checkCronSecretRequest(req, '/api/cron/check-alerts');
    if (!cronAuth.authorized) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const activeAlertsToCheck: ServerAlertRecord[] = [];
    const dedupIds = new Set<string>();

    // Optional: if caller supplies a valid Firebase ID token, query that user's Firestore alerts via REST
    const optionalBearerUser = await verifyFirebaseIdToken(req);
    if (optionalBearerUser) {
      const restAlerts = await fetchUserFirestoreAlertsViaRest(
        optionalBearerUser.uid,
        optionalBearerUser.idToken
      );
      for (const alert of restAlerts) {
        if (!dedupIds.has(alert.id)) {
          dedupIds.add(alert.id);
          activeAlertsToCheck.push(alert);
        }
      }
    }

    // 1. Check in-memory cache first (fast, zero Firestore reads while container is warm)
    for (const userAlerts of serverActiveAlertsByUid.values()) {
      for (const alert of userAlerts.values()) {
        if (!alert.active || alert.triggeredAt !== null) continue;
        if (!dedupIds.has(alert.id)) {
          dedupIds.add(alert.id);
          activeAlertsToCheck.push(alert);
        }
      }
    }

    // 2. Cold-start fallback: if memory is empty, fetch the non-sensitive active-alerts mirror via Firestore REST (GET)
    if (activeAlertsToCheck.length === 0) {
      const mirrorSnapshot = await fetchAlertMirrorFromFirestore();
      mirrorHydratedFromFirestore = true;
      if (mirrorSnapshot) {
        for (const t of mirrorSnapshot.triggered) {
          serverTriggeredMirrorById.set(t.id, t);
        }
        if (mirrorSnapshot.alerts.length > 0) {
          const mirrorMap = new Map<string, ServerAlertRecord>();
          for (const item of mirrorSnapshot.alerts) {
            if (serverTriggeredMirrorById.has(item.id)) continue;
            const rec: ServerAlertRecord = {
              id: item.id,
              ownerId: MIRROR_OWNER_BUCKET,
              symbol: item.symbol,
              source: item.source,
              alertType: item.alertType,
              condition: item.condition,
              targetPrice: item.targetPrice,
              ...(item.alertType === 'ema'
                ? {
                    emaPeriod: item.emaPeriod,
                    emaTimeframe: item.emaTimeframe,
                    emaTriggerOn: item.emaTriggerOn,
                    withinPct: item.withinPct,
                  }
                : {}),
              createdAt: item.createdAt,
              active: true,
              triggeredAt: null,
              fromMirror: true,
            };
            mirrorMap.set(item.id, rec);
            if (!dedupIds.has(item.id)) {
              dedupIds.add(item.id);
              activeAlertsToCheck.push(rec);
            }
          }
          if (mirrorMap.size > 0) {
            serverActiveAlertsByUid.set(MIRROR_OWNER_BUCKET, mirrorMap);
          }
        }
      }
    }

    const timestamp = Date.now();
    if (activeAlertsToCheck.length === 0) {
      res.json({ checked: 0, triggered: 0, timestamp });
      return;
    }

    // Fetch live spot prices once per unique symbol (for static price alerts + live_price EMA alerts)
    const priceNeededSymbols = Array.from(
      new Set(
        activeAlertsToCheck
          .filter((a) => a.alertType !== 'ema' || a.emaTriggerOn === 'live_price')
          .map((a) => a.symbol)
      )
    );
    const latestPrices = await fetchLatestAlertPrices(priceNeededSymbols);

    // Fetch historical candles once per unique (symbol, timeframe) for active dynamic EMA alerts
    const emaCandlePairs = new Map<string, { symbol: string; timeframe: CronAlertTimeframe }>();
    for (const alert of activeAlertsToCheck) {
      if (alert.alertType === 'ema') {
        const tf = alert.emaTimeframe ?? '1d';
        const key = `${alert.symbol}::${tf}`;
        if (!emaCandlePairs.has(key)) {
          emaCandlePairs.set(key, { symbol: alert.symbol, timeframe: tf });
        }
      }
    }

    const barsByPair = new Map<string, OhlcBarRecord[]>();
    if (emaCandlePairs.size > 0) {
      const entries = Array.from(emaCandlePairs.entries());
      const BATCH = 6;
      for (let i = 0; i < entries.length; i += BATCH) {
        const slice = entries.slice(i, i + BATCH);
        await Promise.allSettled(
          slice.map(async ([pairKey, { symbol, timeframe }]) => {
            const bars = await fetchAlertTimeframeBars(symbol, timeframe);
            barsByPair.set(pairKey, bars);
          })
        );
      }
    }

    let triggeredCount = 0;
    const cronSpotMemo = new Map<string, FreshSingleSymbolSpotResult | null>();
    const rejectedSymbols = new Set<string>();
    const confirmedSpotSymbols = new Set<string>();

    const getCronSpotPrice = async (
      sym: string
    ): Promise<FreshSingleSymbolSpotResult | null> => {
      if (cronSpotMemo.has(sym)) {
        return cronSpotMemo.get(sym) ?? null;
      }
      const spot = await fetchFreshSingleSymbolSpotPrice(sym);
      cronSpotMemo.set(sym, spot);
      return spot;
    };

    for (const alert of activeAlertsToCheck) {
      if (isAlertInSpotRejectionCooldown(alert.id, timestamp)) {
        continue;
      }

      let triggered = false;
      let triggeredPrice: number | null = null;
      let resolvedTargetPrice = alert.targetPrice;
      const prevPrice = serverLastObservedPriceBySymbol.get(alert.symbol) ?? null;

      if (alert.alertType === 'ema') {
        if (!isCronEmaCondition(alert.condition) || !alert.emaPeriod) continue;
        const tf = alert.emaTimeframe ?? '1d';
        const bars = barsByPair.get(`${alert.symbol}::${tf}`) ?? [];
        const rawLivePrice = latestPrices.get(alert.symbol) ?? null;
        const livePrice =
          rawLivePrice !== null &&
          (bars.length === 0 ||
            isLivePricePlausibleForBars(rawLivePrice, bars, ALERT_OUTLIER_DEVIATION_THRESHOLD))
            ? rawLivePrice
            : null;

        const evalRes = evaluateEmaAlertOnBars(
          {
            active: alert.active,
            triggeredAt: alert.triggeredAt,
            condition: alert.condition,
            emaPeriod: alert.emaPeriod,
            emaTimeframe: tf,
            emaTriggerOn: alert.emaTriggerOn ?? 'candle_close',
            withinPct: alert.withinPct,
            createdAt: alert.createdAt,
          },
          bars,
          {
            nowMs: timestamp,
            livePrice,
            previousObservedPrice: prevPrice,
          }
        );

        if (evalRes.triggered && evalRes.emaValue !== null && evalRes.evaluatedPrice !== null) {
          triggered = true;
          triggeredPrice = evalRes.evaluatedPrice;
          resolvedTargetPrice = evalRes.emaValue;
        }
      } else {
        const currentPrice = latestPrices.get(alert.symbol);
        if (currentPrice === undefined || !Number.isFinite(currentPrice) || currentPrice <= 0) {
          continue;
        }
        if (evaluateServerAlertTrigger(alert, prevPrice, currentPrice)) {
          triggered = true;
          triggeredPrice = currentPrice;
        }
      }

      if (!triggered || triggeredPrice === null) continue;

      const spotDecision = needsFreshSpotConfirmation({
        candidatePrice: triggeredPrice,
        targetPrice: resolvedTargetPrice,
        lastValidPrice: prevPrice,
        threshold: ALERT_OUTLIER_DEVIATION_THRESHOLD,
        requireWhenHistoryMissing: false,
      });

      if (spotDecision.required) {
        const freshSpot = await getCronSpotPrice(alert.symbol);
        const validation = validateConfirmedSpotTrigger({
          alertType: alert.alertType,
          condition: alert.condition,
          targetPrice: resolvedTargetPrice,
          candidatePrice: triggeredPrice,
          confirmedSpotPrice: freshSpot?.price ?? null,
          previousPrice: prevPrice,
          withinPct: alert.withinPct,
          emaTriggerOn: alert.emaTriggerOn,
        });

        if (!validation.confirmed) {
          markAlertSpotRejectionCooldown(alert.id, timestamp);
          rejectedSymbols.add(alert.symbol);
          console.warn('[cron/check-alerts] Rejected anomalous trigger:', {
            alertId: alert.id,
            symbol: alert.symbol,
            alertType: alert.alertType,
            condition: alert.condition,
            rawPrice: triggeredPrice,
            confirmedSpotPrice: freshSpot?.price ?? null,
            confirmedUpstreamSymbol: freshSpot?.upstreamSymbol ?? null,
            venueFallback: freshSpot?.venueFallback ?? null,
            targetPrice: resolvedTargetPrice,
            lastValidPrice: prevPrice,
            checkReason: spotDecision.reason,
            rejectionReason: validation.reason,
            disagreementPct: validation.disagreementPct,
          });
          continue;
        }

        triggeredPrice = validation.effectivePrice ?? triggeredPrice;
        if (freshSpot && Number.isFinite(freshSpot.price) && freshSpot.price > 0) {
          latestPrices.set(alert.symbol, freshSpot.price);
          confirmedSpotSymbols.add(alert.symbol);
        }
      }

      triggeredCount += 1;

      // Mark inactive immediately in memory so subsequent warm cron runs never fire duplicates
      serverActiveAlertsByUid.get(alert.ownerId)?.delete(alert.id);
      serverActiveAlertsByUid.get(MIRROR_OWNER_BUCKET)?.delete(alert.id);

      const triggeredRecord: ServerTriggeredRecord = {
        id: alert.id,
        triggeredAt: timestamp,
        triggeredPrice,
        ...(alert.alertType === 'ema' && resolvedTargetPrice > 0
          ? { triggeredEmaValue: resolvedTargetPrice }
          : {}),
      };
      serverTriggeredMirrorById.set(alert.id, triggeredRecord);

      if (alert.ownerId !== MIRROR_OWNER_BUCKET) {
        let userTriggeredMap = serverTriggeredAlertsByUid.get(alert.ownerId);
        if (!userTriggeredMap) {
          userTriggeredMap = new Map<string, ServerTriggeredRecord>();
          serverTriggeredAlertsByUid.set(alert.ownerId, userTriggeredMap);
        }
        userTriggeredMap.set(alert.id, triggeredRecord);
      }

      if (alert.fromFirestoreRest && alert.idToken) {
        await markFirestoreAlertTriggeredViaRest(
          alert.ownerId,
          alert.id,
          alert.idToken,
          alert.alertType === 'ema' ? resolvedTargetPrice : undefined
        );
      }

      const dedupKey =
        alert.alertType === 'ema'
          ? `${alert.id}:ema:${alert.emaTimeframe ?? '1d'}:${alert.emaPeriod ?? 0}`
          : `${alert.id}:${alert.targetPrice}`;
      if (claimTelegramDeliverySlot(dedupKey)) {
        const message = formatTelegramAlertMessage({
          symbol: alert.symbol,
          alertType: alert.alertType,
          condition: alert.condition,
          targetPrice: resolvedTargetPrice,
          triggeredPrice,
          emaPeriod: alert.emaPeriod,
          emaTimeframe: alert.emaTimeframe,
          emaTriggerOn: alert.emaTriggerOn,
          withinPct: alert.withinPct,
          note: alert.note,
        });
        await sendTelegramMessage(message);
      }
    }

    // Update Firestore mirror (PATCH) whenever any alert triggered so it never re-fires after another cold start
    if (triggeredCount > 0) {
      await patchAlertMirrorInFirestore(
        buildMirrorAlertListFromMemory(),
        buildMirrorTriggeredListFromMemory()
      );
    }

    for (const [sym, price] of latestPrices.entries()) {
      if (!Number.isFinite(price) || price <= 0) continue;
      if (rejectedSymbols.has(sym)) continue;
      const existingLast = serverLastObservedPriceBySymbol.get(sym);
      if (
        existingLast !== undefined &&
        !confirmedSpotSymbols.has(sym) &&
        (computeRelativePriceDeviation(price, existingLast) ?? 0) > ALERT_OUTLIER_DEVIATION_THRESHOLD
      ) {
        continue;
      }
      serverLastObservedPriceBySymbol.set(sym, price);
    }

    res.json({
      checked: activeAlertsToCheck.length,
      triggered: triggeredCount,
      timestamp,
    });
  };

  app.get('/api/cron/check-alerts', handleCronCheckAlerts);
  app.post('/api/cron/check-alerts', handleCronCheckAlerts);

  // Sync Scheduled Market Brief settings, watchlist, and minimal portfolio to server memory + cold-start Firestore mirror
  app.post('/api/brief/sync', async (req, res) => {
    const firebaseUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: true,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Unauthorized',
    });
    if (!firebaseUser) return;

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const snapshot: ServerBriefSnapshot = {
      settings: sanitizeMarketBriefSettings(body.settings),
      watchlist: sanitizeBriefWatchlistServer(body.watchlist),
      portfolio: sanitizeBriefPortfolioServer(body.portfolio),
      updatedAt: Date.now(),
    };

    serverBriefSnapshotByUid.set(firebaseUser.uid, snapshot);
    serverBriefMirrorCache = snapshot;

    // Best-effort PATCH to Starter-Tier Firestore cold-start mirror
    const mirrorSynced = await patchBriefMirrorInFirestore(snapshot);

    res.json({
      ok: true,
      mirrorSynced,
      cadence: snapshot.settings.cadence,
      watchlistCount: snapshot.watchlist.length,
      portfolioCount: snapshot.portfolio.length,
    });
  });

  // Modular Scheduled Market Brief endpoint (GET/POST /api/cron/market-brief)
  // Protected by CRON_SECRET (x-cron-secret, Authorization: Bearer, or ?secret=).
  // Also allows authenticated signed-in users to trigger an immediate preview via POST ?force=true.
  const handleCronMarketBrief = async (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');

    const clientIp = getRequestClientIp(req);
    if (!enforceRateLimit(cronRateLimiter, `cron-brief:${clientIp}`, res)) {
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const force =
      req.query.force === 'true' ||
      req.query.force === '1' ||
      body.force === true;

    const cronAuth = checkCronSecretRequest(req, '/api/cron/market-brief');
    const cronAuthorized = cronAuth.authorized;
    let firebaseUser: VerifiedFirebaseUser | null = null;

    if (!cronAuthorized) {
      if (req.method === 'POST' && force) {
        firebaseUser = await requireAuthorizedUser(req, res, {
          requireOwnerConfigured: true,
          limiter: aiTelegramRateLimiter,
          authErrorMessage: 'Sign in required to send a manual market brief.',
        });
        if (!firebaseUser) {
          return;
        }
      } else {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
    }

    const timestamp = Date.now();
    const nowDate = new Date(timestamp);

    // 1. Resolve Brief snapshot (request override for authenticated preview -> memory -> Firestore cold-start mirror)
    let snapshot: ServerBriefSnapshot | null = null;
    if (!cronAuthorized && firebaseUser && (body.settings || body.watchlist || body.portfolio)) {
      const existing = serverBriefSnapshotByUid.get(firebaseUser.uid) ?? serverBriefMirrorCache;
      snapshot = {
        settings: body.settings
          ? sanitizeMarketBriefSettings(body.settings)
          : (existing?.settings ?? { ...DEFAULT_MARKET_BRIEF_SETTINGS }),
        watchlist: Array.isArray(body.watchlist)
          ? sanitizeBriefWatchlistServer(body.watchlist)
          : (existing?.watchlist ?? []),
        portfolio: Array.isArray(body.portfolio)
          ? sanitizeBriefPortfolioServer(body.portfolio)
          : (existing?.portfolio ?? []),
        updatedAt: timestamp,
      };
      serverBriefSnapshotByUid.set(firebaseUser.uid, snapshot);
      serverBriefMirrorCache = snapshot;
      void patchBriefMirrorInFirestore(snapshot);
    } else {
      snapshot = serverBriefMirrorCache;
      if (!snapshot && serverBriefSnapshotByUid.size > 0) {
        for (const candidate of serverBriefSnapshotByUid.values()) {
          if (!snapshot || candidate.updatedAt > snapshot.updatedAt) {
            snapshot = candidate;
          }
        }
      }
      if (!snapshot) {
        const mirrored = await fetchBriefMirrorFromFirestore();
        if (mirrored) {
          snapshot = mirrored;
          serverBriefMirrorCache = mirrored;
        }
      }
    }

    const settings = snapshot?.settings ?? { ...DEFAULT_MARKET_BRIEF_SETTINGS };
    const schedule = shouldRunMarketBrief(settings, { force, now: nowDate });
    if (!schedule.shouldRun) {
      res.json({
        ok: true,
        skipped: true,
        reason: schedule.reason,
        cadence: settings.cadence,
        dayOfWeek: settings.dayOfWeek,
        brusselsDay: schedule.brusselsDay,
        timestamp,
      });
      return;
    }

    const effectiveCadence: 'daily' | 'weekly' =
      settings.cadence === 'daily' ? 'daily' : 'weekly';
    const periodLabel: '24h' | '7d' = effectiveCadence === 'daily' ? '24h' : '7d';
    const watchlist = snapshot?.watchlist ?? [];
    const portfolio = snapshot?.portfolio ?? [];

    // 2. Collect active alerts if Approaching Alerts section is enabled
    let activeAlerts: BriefAlertInput[] = [];
    if (settings.includeApproachingAlerts) {
      if (!cronAuthorized && firebaseUser && Array.isArray(body.alerts)) {
        for (const raw of body.alerts.slice(0, MAX_ALERTS_PER_USER)) {
          if (!raw || typeof raw !== 'object') continue;
          const a = raw as Record<string, unknown>;
          const id = typeof a.id === 'string' ? a.id.trim() : '';
          const symbol = typeof a.symbol === 'string' ? a.symbol.trim() : '';
          const condition = typeof a.condition === 'string' ? a.condition.trim() : '';
          const active = a.active === true;
          const triggeredAt = typeof a.triggeredAt === 'number' ? a.triggeredAt : null;
          if (!id || !isValidServerAlertSymbol(symbol) || !active || triggeredAt !== null) continue;
          const isEma = a.alertType === 'ema' || isCronEmaCondition(condition);
          if (isEma) {
            if (!isCronEmaCondition(condition)) continue;
            const emaPeriod = Math.trunc(Number(a.emaPeriod));
            if (!Number.isFinite(emaPeriod) || emaPeriod < 2 || emaPeriod > 500) continue;
            const emaTimeframe: CronAlertTimeframe = isCronAlertTimeframe(a.emaTimeframe)
              ? a.emaTimeframe
              : '1d';
            activeAlerts.push({
              id,
              symbol,
              alertType: 'ema',
              condition,
              targetPrice: Number(a.targetPrice) || 0,
              emaPeriod,
              emaTimeframe,
              emaTriggerOn: a.emaTriggerOn === 'live_price' ? 'live_price' : 'candle_close',
              withinPct: typeof a.withinPct === 'number' ? a.withinPct : undefined,
              active: true,
              triggeredAt: null,
            });
          } else if (isCronStaticCondition(condition)) {
            const targetPrice = Number(a.targetPrice);
            if (!Number.isFinite(targetPrice) || targetPrice <= 0) continue;
            activeAlerts.push({
              id,
              symbol,
              alertType: 'price',
              condition,
              targetPrice,
              active: true,
              triggeredAt: null,
            });
          }
        }
      } else {
        const seenAlertIds = new Set<string>();
        for (const userMap of serverActiveAlertsByUid.values()) {
          for (const a of userMap.values()) {
            if (!a.active || a.triggeredAt !== null || seenAlertIds.has(a.id)) continue;
            seenAlertIds.add(a.id);
            activeAlerts.push({
              id: a.id,
              symbol: a.symbol,
              alertType: a.alertType,
              condition: a.condition,
              targetPrice: a.targetPrice,
              emaPeriod: a.emaPeriod,
              emaTimeframe: a.emaTimeframe,
              emaTriggerOn: a.emaTriggerOn,
              withinPct: a.withinPct,
              active: true,
              triggeredAt: null,
            });
          }
        }
        if (activeAlerts.length === 0) {
          const alertMirror = await fetchAlertMirrorFromFirestore();
          if (alertMirror && alertMirror.alerts.length > 0) {
            activeAlerts = alertMirror.alerts.map((a) => ({
              id: a.id,
              symbol: a.symbol,
              alertType: a.alertType,
              condition: a.condition,
              targetPrice: a.targetPrice,
              emaPeriod: a.emaPeriod,
              emaTimeframe: a.emaTimeframe,
              emaTriggerOn: a.emaTriggerOn,
              withinPct: a.withinPct,
              active: true,
              triggeredAt: null,
            }));
          }
        }
      }
    }

    // 3. Gather all unique symbols needed for enabled sections and fetch live quotes across all 4 feeds
    const symbolsSet = new Set<string>();
    if (settings.includePortfolioPnl) {
      for (const h of portfolio) symbolsSet.add(h.symbol);
    }
    if (settings.includeWatchlistMovers || settings.includeAiRecap) {
      for (const sym of watchlist) symbolsSet.add(sym);
    }
    if (settings.includeApproachingAlerts) {
      for (const a of activeAlerts) symbolsSet.add(a.symbol);
    }

    const quoteMap = await fetchMarketBriefQuotes(Array.from(symbolsSet));
    const livePriceMap = new Map<string, number>();
    for (const [sym, q] of quoteMap.entries()) {
      if (Number.isFinite(q.price) && q.price > 0) {
        livePriceMap.set(sym, q.price);
      }
    }

    const depth = settings.depth;
    const isDetailed = depth === 'detailed';

    // 3b. Fetch 1D historical bars once per symbol when needed for Detailed RSI(14)/EMA 50/200 or 7d period changes
    const dailyBarsBySymbol = new Map<string, OhlcBarRecord[]>();
    const technicalsBySymbol = new Map<string, BriefSymbolTechnicals>();
    const dailyBarSymbolsSet = new Set<string>();

    if (isDetailed) {
      if (settings.includePortfolioPnl || settings.includeAiRecap) {
        for (const h of portfolio) {
          if (livePriceMap.has(h.symbol)) dailyBarSymbolsSet.add(h.symbol);
        }
      }
      if (settings.includeWatchlistMovers || settings.includeAiRecap) {
        for (const sym of watchlist) {
          if (livePriceMap.has(sym)) dailyBarSymbolsSet.add(sym);
        }
      }
    } else if (periodLabel === '7d' && (settings.includeWatchlistMovers || settings.includeAiRecap)) {
      for (const sym of watchlist) {
        if (livePriceMap.has(sym)) dailyBarSymbolsSet.add(sym);
      }
    }

    if (dailyBarSymbolsSet.size > 0) {
      const dailySymbols = Array.from(dailyBarSymbolsSet);
      for (let i = 0; i < dailySymbols.length; i += 6) {
        const batch = dailySymbols.slice(i, i + 6);
        await Promise.allSettled(
          batch.map(async (sym) => {
            try {
              const bars = await fetchAlertTimeframeBars(sym, '1d');
              if (bars.length > 0) {
                dailyBarsBySymbol.set(sym, bars);
                if (isDetailed) {
                  technicalsBySymbol.set(
                    sym,
                    computeBriefSymbolTechnicals(bars, livePriceMap.get(sym) ?? null)
                  );
                }
              }
            } catch {
              // Ignore per-symbol candle failure cleanly
            }
          })
        );
      }
    }

    // 4. Portfolio P&L section (only when enabled)
    let portfolioSummary = null;
    if (settings.includePortfolioPnl) {
      const fxRates = new Map<string, number>([
        ['USD', 1],
        ['USDT', 1],
        ['USDC', 1],
      ]);
      const uniqueCurrencies = Array.from(
        new Set(portfolio.map((h) => (h.currency || 'USD').trim().toUpperCase()))
      ).filter((c) => !fxRates.has(c));

      if (uniqueCurrencies.length > 0) {
        await Promise.allSettled(
          uniqueCurrencies.map(async (cur) => {
            const { rate } = await getLiveFxRateToUsd(cur);
            fxRates.set(cur, rate);
          })
        );
      }
      portfolioSummary = computePortfolioBriefSummary(
        portfolio,
        livePriceMap,
        fxRates,
        isDetailed ? technicalsBySymbol : undefined
      );
    }

    // 5. Watchlist Movers / Technical Roundup section (24h for Daily, 7d/1W for Weekly)
    const watchlistQuotesSnapshot: BriefWatchlistQuote[] = [];
    if (settings.includeWatchlistMovers || settings.includeAiRecap) {
      for (const sym of watchlist) {
        const q = quoteMap.get(sym);
        if (!q || !Number.isFinite(q.price) || q.price <= 0) continue;

        let resolvedPct: number | null = q.changePct24h;
        if (periodLabel === '7d') {
          const dailyBars = dailyBarsBySymbol.get(sym);
          const periodPct = dailyBars
            ? computePeriodChangePctFromDailyBars(dailyBars, q.price, 7)
            : null;
          resolvedPct = periodPct ?? q.changePct24h;
        }

        if (resolvedPct !== null && Number.isFinite(resolvedPct)) {
          watchlistQuotesSnapshot.push({
            symbol: sym,
            label: formatTelegramSymbolLabel(sym),
            assetClass: classifyBriefAssetClass(sym),
            price: q.price,
            changePct: resolvedPct,
            ...(isDetailed ? { technicals: technicalsBySymbol.get(sym) ?? null } : {}),
          });
        }
      }
    }

    const watchlistMovers = settings.includeWatchlistMovers
      ? computeWatchlistMovers(watchlistQuotesSnapshot, periodLabel, 3)
      : null;

    // 6. Approaching Alerts section (static price + dynamic EMA)
    let approachingAlerts = null;
    if (settings.includeApproachingAlerts) {
      const emaValuesByAlertId = new Map<string, number>();
      const emaAlerts = activeAlerts.filter(
        (a) => a.alertType === 'ema' && typeof a.emaPeriod === 'number' && a.emaTimeframe
      );

      if (emaAlerts.length > 0) {
        const pairMap = new Map<string, { symbol: string; timeframe: CronAlertTimeframe }>();
        for (const a of emaAlerts) {
          const tf = a.emaTimeframe ?? '1d';
          const key = `${a.symbol}::${tf}`;
          if (!pairMap.has(key)) {
            pairMap.set(key, { symbol: a.symbol, timeframe: tf });
          }
        }

        const barsByPair = new Map<string, OhlcBarRecord[]>();
        const pairEntries = Array.from(pairMap.entries());
        for (let i = 0; i < pairEntries.length; i += 6) {
          const chunk = pairEntries.slice(i, i + 6);
          await Promise.allSettled(
            chunk.map(async ([pairKey, { symbol, timeframe }]) => {
              if (timeframe === '1d' && dailyBarsBySymbol.has(symbol)) {
                barsByPair.set(pairKey, dailyBarsBySymbol.get(symbol)!);
                return;
              }
              const bars = await fetchAlertTimeframeBars(symbol, timeframe);
              barsByPair.set(pairKey, bars);
            })
          );
        }

        for (const a of emaAlerts) {
          const tf = a.emaTimeframe ?? '1d';
          const bars = barsByPair.get(`${a.symbol}::${tf}`) ?? [];
          const livePrice = livePriceMap.get(a.symbol) ?? null;
          const emaVal = getLatestEmaValue(bars, a.emaPeriod!, livePrice);
          if (emaVal !== null && Number.isFinite(emaVal) && emaVal > 0) {
            emaValuesByAlertId.set(a.id, emaVal);
          }
        }
      }

      approachingAlerts = computeApproachingAlerts(
        activeAlerts,
        livePriceMap,
        emaValuesByAlertId,
        settings.approachingThresholdPct
      );
    }

    const briefTimeZone = resolveMarketBriefTimeZone(settings.timezone);
    const briefPayload: MarketBriefPayload = {
      cadence: effectiveCadence,
      depth,
      dateLabel: formatMarketBriefDateLabel(nowDate, briefTimeZone),
      timezone: briefTimeZone,
      periodLabel,
      portfolio: portfolioSummary,
      watchlistMovers,
      watchlistQuotesSnapshot,
      approachingAlerts,
      approachingThresholdPct: settings.approachingThresholdPct,
      aiRecapBullets: null,
      aiModelUsed: null,
    };

    // 7. Optional AI Market Recap via Gemini REST API (graceful fallback, never blocks Telegram)
    let aiModel: string | null = null;
    let aiError: string | undefined;
    if (settings.includeAiRecap) {
      const geminiApiKey =
        process.env.VINNIEVIEW_GEMINI_API_KEY?.trim() ||
        process.env.GEMINI_API_KEY?.trim() ||
        '';
      if (geminiApiKey) {
        const recapRes = await generateGeminiMarketRecap(briefPayload, {
          apiKey: geminiApiKey,
        });
        if (recapRes.bullets && recapRes.bullets.length > 0) {
          briefPayload.aiRecapBullets = recapRes.bullets;
          briefPayload.aiModelUsed = recapRes.model;
          aiModel = recapRes.model;
        } else if (recapRes.error) {
          aiError = recapRes.error;
          console.warn('[brief] AI recap skipped after error:', recapRes.error);
        }
      } else {
        aiError = 'missing-gemini-api-key';
      }
    }

    // 8. Format and send sequentially via Telegram (auto-splitting cleanly at 3,800 chars)
    const telegramMessages = formatTelegramMarketBriefMessages(briefPayload, 3800);
    let telegramResult: { ok: boolean; configured: boolean; error?: string } = {
      ok: true,
      configured: true,
    };

    for (let idx = 0; idx < telegramMessages.length; idx++) {
      if (idx > 0) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const resMsg = await sendTelegramMessage(telegramMessages[idx]);
      telegramResult = resMsg;
      if (!resMsg.ok) {
        break;
      }
    }

    res.status(telegramResult.ok ? 200 : telegramResult.configured ? 502 : 400).json({
      ok: telegramResult.ok,
      skipped: false,
      delivered: telegramResult.ok,
      configured: telegramResult.configured,
      ...(telegramResult.error ? { error: telegramResult.error } : {}),
      cadence: effectiveCadence,
      depth,
      period: periodLabel,
      messageCount: telegramMessages.length,
      brusselsDay: schedule.brusselsDay,
      sections: {
        portfolioPnl: Boolean(portfolioSummary),
        watchlistMovers: Boolean(watchlistMovers),
        approachingAlerts: approachingAlerts !== null ? approachingAlerts.length : null,
        aiRecap: Boolean(briefPayload.aiRecapBullets && briefPayload.aiRecapBullets.length > 0),
      },
      ...(aiModel ? { aiModel } : {}),
      ...(aiError ? { aiError } : {}),
      timestamp,
    });
  };

  app.get('/api/cron/market-brief', handleCronMarketBrief);
  app.post('/api/cron/market-brief', handleCronMarketBrief);

  // =========================================================================
  // TICKER DETAILS DRAWER ENDPOINTS (Daily History, Key Stats, Opt-In AI Brief)
  // =========================================================================

  const TICKER_DETAILS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
  const tickerDailyHistoryCache = new Map<
    string,
    { bars: OhlcBarRecord[]; cachedAt: number }
  >();

  interface TickerKeyStatsPayload {
    symbol: string;
    name?: string;
    exchange?: string;
    currency: string;
    volume24h: number | null;
    dollarVolume24h: number | null;
    volumeIsShares: boolean;
    marketCap: number | null;
    fdv: number | null;
    volumeToMarketCap: number | null;
    updatedAt: number;
  }

  const tickerStatsCache = new Map<
    string,
    { stats: TickerKeyStatsPayload; cachedAt: number }
  >();

  const COINGECKO_KNOWN_IDS: Record<string, string> = {
    BTC: 'bitcoin',
    ETH: 'ethereum',
    SOL: 'solana',
    BNB: 'binancecoin',
    XRP: 'ripple',
    ADA: 'cardano',
    DOGE: 'dogecoin',
    AVAX: 'avalanche-2',
    LINK: 'chainlink',
    DOT: 'polkadot',
    SUI: 'sui',
    TAO: 'bittensor',
    NEAR: 'near',
    RENDER: 'render-token',
    FET: 'fetch-ai',
    ARB: 'arbitrum',
    OP: 'optimism',
    INJ: 'injective-protocol',
    APT: 'aptos',
    HYPE: 'hyperliquid',
    PEPE: 'pepe',
    UNI: 'uniswap',
    AAVE: 'aave',
    LTC: 'litecoin',
    BCH: 'bitcoin-cash',
    TRX: 'tron',
    TON: 'the-open-network',
    SHIB: 'shiba-inu',
    XLM: 'stellar',
    ICP: 'internet-computer',
    ONDO: 'ondo-finance',
    KAS: 'kaspa',
    SEI: 'sei-network',
    TIA: 'celestia',
    WIF: 'dogwifcoin',
    BONK: 'bonk',
    JUP: 'jupiter-exchange-solana',
    ATOM: 'cosmos',
    ALGO: 'algorand',
    VET: 'vechain',
    FIL: 'filecoin',
    HBAR: 'hedera-hashgraph',
    MKR: 'maker',
    STX: 'blockstack',
    IMX: 'immutable-x',
    GRT: 'the-graph',
    RUNE: 'thorchain',
    ENA: 'ethena',
    PENGU: 'pudgy-penguins',
    VIRTUAL: 'virtual-protocol',
    WLFI: 'world-liberty-financial',
    POL: 'polygon-ecosystem-token',
    MATIC: 'polygon-ecosystem-token',
    CRO: 'crypto-com-chain',
    XMR: 'monero',
    ZEC: 'zcash',
    ETC: 'ethereum-classic',
    PENDLE: 'pendle',
    WLD: 'worldcoin-wld',
    LDO: 'lido-dao',
    CRV: 'curve-dao-token',
    PYTH: 'pyth-network',
  };

  const DEX_TO_DEXSCREENER_CHAIN: Record<string, string> = {
    solana: 'solana',
    eth: 'ethereum',
    base: 'base',
    bsc: 'bsc',
    arbitrum: 'arbitrum',
    polygon_pos: 'polygon',
    avax: 'avalanche',
    optimism: 'optimism',
    'sui-network': 'sui',
    ton: 'ton',
  };

  function extractCryptoBaseTicker(symbol: string): string | null {
    const trimmed = symbol.trim().toUpperCase();
    const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(trimmed);
    if (krakenMatch) {
      const base = krakenMatch[1].split('-')[0];
      return base || null;
    }
    const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(trimmed);
    if (kucoinMatch) {
      const base = kucoinMatch[1].split('-')[0];
      return base || null;
    }
    const okxMatch = OKX_SYMBOL_REGEX.exec(trimmed);
    if (okxMatch) {
      const base = okxMatch[1].split('-')[0];
      return base || null;
    }
    const normalized = normalizeBinanceSymbolServer(trimmed);
    if (!normalized) return null;
    for (const quote of ['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'EUR', 'USD', 'BTC', 'ETH', 'BNB']) {
      if (normalized.endsWith(quote) && normalized.length > quote.length) {
        return normalized.slice(0, -quote.length);
      }
    }
    return null;
  }

  async function fetchTickerDailyHistoryBars(symbol: string): Promise<OhlcBarRecord[]> {
    const cacheKey = symbol.trim().toUpperCase();
    const now = Date.now();
    const cached = tickerDailyHistoryCache.get(cacheKey);
    if (cached && now - cached.cachedAt < TICKER_DETAILS_CACHE_TTL_MS) {
      return cached.bars;
    }

    const source = resolveServerAlertSource(symbol);
    let bars: OhlcBarRecord[] = [];

    if (source === 'dex') {
      const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
      if (dexMatch) {
        const network = dexMatch[1] as DexNetwork;
        const poolAddress = dexMatch[3];
        const res = await enqueueDexAnalyticsFetch(() =>
          fetchDexKlines(network, poolAddress, '1d')
        );
        bars = res.bars;
      }
    } else if (source === 'kraken') {
      const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (krakenMatch) {
        try {
          const res = await fetchKrakenKlinesServer(krakenMatch[1], '1d');
          bars = res.bars;
        } catch {
          bars = [];
        }
      }
    } else if (source === 'kucoin') {
      const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (kucoinMatch) {
        try {
          const res = await fetchKucoinKlinesServer(kucoinMatch[1], '1d');
          bars = res.bars;
        } catch {
          bars = [];
        }
      }
    } else if (source === 'okx') {
      const okxMatch = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (okxMatch) {
        const instId = okxMatch[1];
        const collected: OhlcBarRecord[] = [];
        let afterParam: string | undefined;
        // Fetch up to 3 pages of 300 daily candles (~900 days / ~2.5-3 calendar years)
        for (let page = 0; page < 3; page++) {
          const endpoint = page === 0 ? '/market/candles' : '/market/history-candles';
          const url = new URL(`${OKX_BASE_URL}${endpoint}`);
          url.searchParams.set('instId', instId);
          url.searchParams.set('bar', '1D');
          url.searchParams.set('limit', '300');
          if (afterParam) url.searchParams.set('after', afterParam);
          const { status, data } = await fetchJsonWithTimeout(url.toString(), 9000);
          if (status !== 200 || !data || typeof data !== 'object') break;
          const payload = data as { code?: string; data?: unknown[] };
          if (payload.code !== '0' || !Array.isArray(payload.data) || payload.data.length === 0) {
            break;
          }
          const pageBars = normalizeBinanceKlineRows(payload.data);
          if (pageBars.length === 0) break;
          collected.push(...pageBars);
          const oldestTs = pageBars[0].timestamp;
          if (afterParam && String(oldestTs) === afterParam) break;
          afterParam = String(oldestTs);
          if (pageBars.length < 250) break;
        }
        // Deduplicate & sort ascending
        const byTs = new Map<number, OhlcBarRecord>();
        for (const b of collected) byTs.set(b.timestamp, b);
        bars = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
      }
    } else if (source === 'binance') {
      const normalized = normalizeBinanceSymbolServer(symbol);
      if (normalized) {
        const url = new URL(`${BINANCE_BASE_URL}/klines`);
        url.searchParams.set('symbol', normalized);
        url.searchParams.set('interval', '1d');
        url.searchParams.set('limit', '1000');
        const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
        if (status === 200 && Array.isArray(data)) {
          bars = normalizeBinanceKlineRows(data);
        }
      }
    } else {
      // Yahoo Finance (stocks, ETFs, continuous futures 1! -> =F) — fetch 5y daily for 3+ calendar years
      const yahooSymbol = toYahooFinanceSymbol(symbol);
      const url = new URL(`${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSymbol)}`);
      url.searchParams.set('interval', '1d');
      url.searchParams.set('range', '5y');
      url.searchParams.set('includePrePost', 'false');
      const { status, data } = await fetchYahooJson(url.toString(), 12000);
      if (status === 200 && data && typeof data === 'object') {
        const payload = data as YahooChartResponseRaw;
        const result = payload.chart?.result?.[0];
        if (result) {
          bars = normalizeYahooChartBars(result.timestamp, result.indicators?.quote?.[0]);
        }
      }
    }

    if (bars.length > 0) {
      if (tickerDailyHistoryCache.size > 160) {
        const oldest = tickerDailyHistoryCache.keys().next().value;
        if (oldest) tickerDailyHistoryCache.delete(oldest);
      }
      tickerDailyHistoryCache.set(cacheKey, { bars, cachedAt: now });
    }
    return bars;
  }

  app.get('/api/ticker/daily-history', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    if (!rawSymbol || !isValidServerAlertSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Invalid or missing symbol parameter' });
      return;
    }

    try {
      const bars = await fetchTickerDailyHistoryBars(rawSymbol);
      res.json({
        symbol: rawSymbol,
        bars,
        count: bars.length,
        fetchedAt: Date.now(),
      });
    } catch (err) {
      console.warn(
        '[ticker/daily-history] Failed:',
        rawSymbol,
        err instanceof Error ? err.message : err
      );
      res.status(502).json({ error: 'Unable to load daily history' });
    }
  });

  async function fetchTickerKeyStats(symbol: string): Promise<TickerKeyStatsPayload> {
    const cacheKey = symbol.trim().toUpperCase();
    const now = Date.now();
    const cached = tickerStatsCache.get(cacheKey);
    if (cached && now - cached.cachedAt < TICKER_DETAILS_CACHE_TTL_MS) {
      return cached.stats;
    }

    const source = resolveServerAlertSource(symbol);
    let stats: TickerKeyStatsPayload = {
      symbol,
      currency: 'USD',
      volume24h: null,
      dollarVolume24h: null,
      volumeIsShares: false,
      marketCap: null,
      fdv: null,
      volumeToMarketCap: null,
      updatedAt: now,
    };

    if (
      source === 'binance' ||
      source === 'kraken' ||
      source === 'kucoin' ||
      source === 'okx'
    ) {
      const baseTicker = extractCryptoBaseTicker(symbol);
      let marketCap: number | null = null;
      let fdv: number | null = null;
      let cgVolume: number | null = null;
      let name: string | undefined;

      if (baseTicker) {
        try {
          const knownId = COINGECKO_KNOWN_IDS[baseTicker];
          const cgUrl = new URL('https://api.coingecko.com/api/v3/coins/markets');
          cgUrl.searchParams.set('vs_currency', 'usd');
          if (knownId) {
            cgUrl.searchParams.set('ids', knownId);
          } else {
            cgUrl.searchParams.set('symbols', baseTicker.toLowerCase());
            cgUrl.searchParams.set('order', 'market_cap_desc');
            cgUrl.searchParams.set('per_page', '5');
            cgUrl.searchParams.set('page', '1');
          }
          const { status, data } = await fetchJsonWithTimeout(cgUrl.toString(), 6500);
          if (status === 200 && Array.isArray(data) && data.length > 0) {
            const rows = data as Array<{
              symbol?: string;
              name?: string;
              market_cap?: number | null;
              fully_diluted_valuation?: number | null;
              total_volume?: number | null;
            }>;
            const exact = rows
              .filter(
                (r) =>
                  typeof r.symbol === 'string' &&
                  r.symbol.toUpperCase() === baseTicker
              )
              .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
            const chosen = exact[0] ?? rows[0];
            if (chosen) {
              if (typeof chosen.name === 'string' && chosen.name.trim()) {
                name = chosen.name.trim();
              }
              if (typeof chosen.market_cap === 'number' && Number.isFinite(chosen.market_cap) && chosen.market_cap > 0) {
                marketCap = chosen.market_cap;
              }
              if (
                typeof chosen.fully_diluted_valuation === 'number' &&
                Number.isFinite(chosen.fully_diluted_valuation) &&
                chosen.fully_diluted_valuation > 0
              ) {
                fdv = chosen.fully_diluted_valuation;
              }
              if (
                typeof chosen.total_volume === 'number' &&
                Number.isFinite(chosen.total_volume) &&
                chosen.total_volume > 0
              ) {
                cgVolume = chosen.total_volume;
              }
            }
          }
        } catch {
          // CoinGecko free API rate-limit or timeout — fall back to exchange volume gracefully
        }
      }

      // Exchange 24h quote volume fallback if CoinGecko lacked volume
      let exchangeVol: number | null = null;
      if (source === 'binance') {
        const normalized = normalizeBinanceSymbolServer(symbol);
        if (normalized) {
          try {
            const { status, data } = await fetchJsonWithTimeout(
              `${BINANCE_BASE_URL}/ticker/24hr?symbol=${encodeURIComponent(normalized)}`,
              6000
            );
            if (status === 200 && data && typeof data === 'object') {
              const qv = Number((data as { quoteVolume?: string }).quoteVolume);
              if (Number.isFinite(qv) && qv > 0) exchangeVol = qv;
            }
          } catch {
            // ignore
          }
        }
      } else if (source === 'kraken') {
        const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        if (krakenMatch) {
          try {
            const snapshots = await getKrakenTickerSnapshots();
            const snap = snapshots.get(krakenMatch[1]);
            const qv = snap?.quoteVolume24h ?? null;
            if (qv !== null && Number.isFinite(qv) && qv > 0) exchangeVol = qv;
          } catch {
            // ignore
          }
        }
      } else if (source === 'kucoin') {
        const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        if (kucoinMatch) {
          try {
            const snapshots = await getKucoinTickerSnapshots();
            const snap = snapshots.get(kucoinMatch[1]);
            const qv = snap?.quoteVolume24h ?? null;
            if (qv !== null && Number.isFinite(qv) && qv > 0) exchangeVol = qv;
          } catch {
            // ignore
          }
        }
      } else if (source === 'okx') {
        const okxMatch = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        if (okxMatch) {
          try {
            const { status, data } = await fetchJsonWithTimeout(
              `${OKX_BASE_URL}/market/ticker?instId=${encodeURIComponent(okxMatch[1])}`,
              6000
            );
            if (status === 200 && data && typeof data === 'object') {
              const row = (data as { data?: Array<{ volCcy24h?: string }> }).data?.[0];
              const qv = Number(row?.volCcy24h);
              if (Number.isFinite(qv) && qv > 0) exchangeVol = qv;
            }
          } catch {
            // ignore
          }
        }
      }

      const volume24h = cgVolume ?? exchangeVol;
      const volumeToMarketCap =
        volume24h !== null && marketCap !== null && marketCap > 0
          ? volume24h / marketCap
          : null;

      const exchangeName =
        source === 'kraken'
          ? 'Kraken Spot'
          : source === 'kucoin'
            ? 'KuCoin Spot'
            : source === 'okx'
              ? 'OKX'
              : 'Binance';

      stats = {
        symbol,
        name,
        exchange: exchangeName,
        currency: 'USD',
        volume24h,
        dollarVolume24h: volume24h,
        volumeIsShares: false,
        marketCap,
        fdv,
        volumeToMarketCap,
        updatedAt: now,
      };
    } else if (source === 'dex') {
      const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
      if (dexMatch) {
        const network = dexMatch[1];
        const poolAddress = dexMatch[3];
        const dsChain = DEX_TO_DEXSCREENER_CHAIN[network] ?? network;
        let marketCap: number | null = null;
        let fdv: number | null = null;
        let volume24h: number | null = null;
        let name: string | undefined;
        let exchange: string | undefined = `DEX · ${network.toUpperCase()}`;

        try {
          const { status, data } = await fetchJsonWithTimeout(
            `${DEXSCREENER_BASE_URL}/pairs/${encodeURIComponent(dsChain)}/${encodeURIComponent(poolAddress)}`,
            6500
          );
          if (status === 200 && data && typeof data === 'object') {
            const pair =
              (data as { pair?: Record<string, unknown>; pairs?: Array<Record<string, unknown>> })
                .pair ??
              (data as { pairs?: Array<Record<string, unknown>> }).pairs?.[0];
            if (pair) {
              const baseToken = pair.baseToken as { name?: string } | undefined;
              if (typeof baseToken?.name === 'string' && baseToken.name.trim()) {
                name = baseToken.name.trim();
              }
              if (typeof pair.dexId === 'string' && pair.dexId.trim()) {
                exchange = `${pair.dexId.toUpperCase()} · ${network.toUpperCase()}`;
              }
              const mc = Number(pair.marketCap);
              if (Number.isFinite(mc) && mc > 0) marketCap = mc;
              const f = Number(pair.fdv);
              if (Number.isFinite(f) && f > 0) fdv = f;
              const vol = Number((pair.volume as { h24?: number } | undefined)?.h24);
              if (Number.isFinite(vol) && vol > 0) volume24h = vol;
            }
          }
        } catch {
          // fall back to GeckoTerminal
        }

        if (marketCap === null && fdv === null && volume24h === null) {
          try {
            const { status, data } = await fetchJsonWithTimeout(
              `${GECKOTERMINAL_BASE_URL}/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(poolAddress)}`,
              6500
            );
            if (status === 200 && data && typeof data === 'object') {
              const attrs = (data as { data?: { attributes?: Record<string, unknown> } }).data
                ?.attributes;
              if (attrs) {
                const mc = Number(attrs.market_cap_usd);
                if (Number.isFinite(mc) && mc > 0) marketCap = mc;
                const f = Number(attrs.fdv_usd);
                if (Number.isFinite(f) && f > 0) fdv = f;
                const vol = Number((attrs.volume_usd as { h24?: string } | undefined)?.h24);
                if (Number.isFinite(vol) && vol > 0) volume24h = vol;
              }
            }
          } catch {
            // ignore
          }
        }

        const capForRatio = marketCap ?? fdv;
        stats = {
          symbol,
          name,
          exchange,
          currency: 'USD',
          volume24h,
          dollarVolume24h: volume24h,
          volumeIsShares: false,
          marketCap,
          fdv,
          volumeToMarketCap:
            volume24h !== null && capForRatio !== null && capForRatio > 0
              ? volume24h / capForRatio
              : null,
          updatedAt: now,
        };
      }
    } else {
      // Stocks / ETFs / Futures via Yahoo Finance
      const quote = await fetchYahooStockQuote(symbol).catch(() => null);
      const yahooSymbol = toYahooFinanceSymbol(symbol);
      let marketCap: number | null = null;
      let shareVol: number | null =
        quote?.volume24h !== undefined && Number.isFinite(quote.volume24h) && quote.volume24h > 0
          ? quote.volume24h
          : null;

      // Attempt Yahoo v10 quoteSummary / v7 quote for marketCap (gracefully skipped if Yahoo gates it)
      if (getFuturesRootServer(symbol) === null) {
        try {
          const qsUrl = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(yahooSymbol)}?modules=price`;
          const { status, data } = await fetchYahooJson(qsUrl, 4500);
          if (status === 200 && data && typeof data === 'object') {
            const priceMod = (
              data as {
                quoteSummary?: {
                  result?: Array<{
                    price?: {
                      marketCap?: { raw?: number };
                      regularMarketVolume?: { raw?: number };
                    };
                  }>;
                };
              }
            ).quoteSummary?.result?.[0]?.price;
            const mc = priceMod?.marketCap?.raw;
            if (typeof mc === 'number' && Number.isFinite(mc) && mc > 0) {
              marketCap = mc;
            }
            const rv = priceMod?.regularMarketVolume?.raw;
            if (shareVol === null && typeof rv === 'number' && Number.isFinite(rv) && rv > 0) {
              shareVol = rv;
            }
          }
        } catch {
          // ignore
        }

        if (marketCap === null) {
          try {
            const v7Url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(yahooSymbol)}`;
            const { status, data } = await fetchYahooJson(v7Url, 4500);
            if (status === 200 && data && typeof data === 'object') {
              const row = (
                data as {
                  quoteResponse?: {
                    result?: Array<{ marketCap?: number; regularMarketVolume?: number }>;
                  };
                }
              ).quoteResponse?.result?.[0];
              if (
                typeof row?.marketCap === 'number' &&
                Number.isFinite(row.marketCap) &&
                row.marketCap > 0
              ) {
                marketCap = row.marketCap;
              }
              if (
                shareVol === null &&
                typeof row?.regularMarketVolume === 'number' &&
                Number.isFinite(row.regularMarketVolume) &&
                row.regularMarketVolume > 0
              ) {
                shareVol = row.regularMarketVolume;
              }
            }
          } catch {
            // ignore
          }
        }
      }

      const dollarVol =
        shareVol !== null && quote?.price && Number.isFinite(quote.price) && quote.price > 0
          ? shareVol * quote.price
          : null;

      stats = {
        symbol,
        name: quote?.name,
        exchange: quote?.exchange ?? 'Yahoo Finance',
        currency: quote?.currency ?? 'USD',
        volume24h: shareVol,
        dollarVolume24h: dollarVol,
        volumeIsShares: true,
        marketCap,
        fdv: null, // Equities/futures do not have FDV — hidden gracefully in UI
        volumeToMarketCap:
          dollarVol !== null && marketCap !== null && marketCap > 0
            ? dollarVol / marketCap
            : null,
        updatedAt: now,
      };
    }

    if (tickerStatsCache.size > 200) {
      const oldest = tickerStatsCache.keys().next().value;
      if (oldest) tickerStatsCache.delete(oldest);
    }
    tickerStatsCache.set(cacheKey, { stats, cachedAt: now });
    return stats;
  }

  app.get('/api/ticker/stats', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    if (!rawSymbol || !isValidServerAlertSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Invalid or missing symbol parameter' });
      return;
    }

    try {
      const stats = await fetchTickerKeyStats(rawSymbol);
      res.json(stats);
    } catch (err) {
      console.warn('[ticker/stats] Failed:', rawSymbol, err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'Unable to load ticker stats' });
    }
  });

  app.post('/api/ticker/key-facts', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: false,
      limiter: aiTelegramRateLimiter,
      authErrorMessage: 'Sign in required to generate Key Facts.',
    });
    if (!authUser) return;

    const body = req.body as Record<string, unknown> | undefined;
    const rawSymbol = typeof body?.symbol === 'string' ? body.symbol.trim() : '';
    if (!rawSymbol || !isValidServerAlertSymbol(rawSymbol)) {
      res.status(400).json({ ok: false, error: 'Invalid or missing symbol' });
      return;
    }

    const price = Number(body?.price);
    const changePct = Number(body?.changePct);
    if (!Number.isFinite(price) || price <= 0) {
      res.status(400).json({ ok: false, error: 'Valid current price is required' });
      return;
    }

    const geminiApiKey =
      process.env.VINNIEVIEW_GEMINI_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      '';
    if (!geminiApiKey) {
      res.status(503).json({
        ok: false,
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const sanitizeNums = (input: unknown): number[] =>
      Array.isArray(input)
        ? input
            .map((n) => Number(n))
            .filter((n) => Number.isFinite(n) && n > 0)
            .slice(0, 4)
        : [];

    const assetName =
      typeof body?.assetName === 'string' ? body.assetName.trim().slice(0, 80) : rawSymbol;
    const supportLevels = sanitizeNums(body?.supportLevels);
    const resistanceLevels = sanitizeNums(body?.resistanceLevels);
    const high52w = Number.isFinite(Number(body?.high52w)) ? Number(body?.high52w) : null;
    const low52w = Number.isFinite(Number(body?.low52w)) ? Number(body?.low52w) : null;
    const technicalsRating =
      typeof body?.technicalsRating === 'string'
        ? body.technicalsRating.trim().slice(0, 24)
        : null;
    const rsi14 = Number.isFinite(Number(body?.rsi14)) ? Number(body?.rsi14) : null;
    const volumeRatio = Number.isFinite(Number(body?.volumeRatio))
      ? Number(body?.volumeRatio)
      : null;

    const groundedPayload = {
      symbol: rawSymbol,
      name: assetName,
      currentPrice: price,
      change24hPct: Number.isFinite(changePct) ? Number(changePct.toFixed(2)) : null,
      supportLevels,
      resistanceLevels,
      high52w,
      low52w,
      technicalsRating,
      rsi14: rsi14 !== null ? Number(rsi14.toFixed(1)) : null,
      volumeVs30dAvg: volumeRatio !== null ? Number(volumeRatio.toFixed(2)) : null,
    };

    const prompt = [
      'You are an institutional market strategist writing a concise Key Facts card for a single ticker inside a dark trading terminal.',
      'Write strictly 3 crisp, information-dense sentences in a single plain paragraph (no bullet points, no markdown bold/italics, no headings):',
      'Sentence 1: Highlight the key nearby support and resistance zones relative to current price.',
      'Sentence 2: Summarize current momentum, technical trend posture, RSI, or volume context.',
      'Sentence 3: Identify the key near-term technical inflection, breakout catalyst, or downside risk to monitor.',
      'Rules:',
      '- Ground every number strictly in TICKER_JSON below; never fabricate news, earnings dates, or external headlines.',
      '- Use standard "$" and "%" symbols for prices and percentages (no LaTeX).',
      '- Keep the entire 3-sentence brief under 70 words.',
      '',
      'TICKER_JSON:',
      JSON.stringify(groundedPayload),
    ].join('\n');

    const attempts: Array<{ model: string; generationConfig: Record<string, unknown> }> = [
      {
        model: PRIMARY_BRIEF_GEMINI_MODEL,
        generationConfig: {
          thinkingConfig: { thinkingLevel: 'HIGH' },
          maxOutputTokens: 1024,
        },
      },
      {
        model: FALLBACK_BRIEF_GEMINI_MODEL,
        generationConfig: {
          maxOutputTokens: 512,
        },
      },
    ];

    let lastErr = 'Unable to generate Key Facts right now.';
    for (const attempt of attempts) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 22_000);
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(attempt.model)}:generateContent`;
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey,
            'User-Agent': 'aistudio-build',
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: attempt.generationConfig,
          }),
          signal: controller.signal,
        });
        const json = (await response.json().catch(() => null)) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
          error?: { message?: string };
        } | null;

        if (!response.ok) {
          lastErr = json?.error?.message ?? `Gemini HTTP ${response.status}`;
          continue;
        }
        const parts = json?.candidates?.[0]?.content?.parts;
        const text = Array.isArray(parts)
          ? parts
              .filter((p) => p && p.thought !== true && typeof p.text === 'string')
              .map((p) => p.text as string)
              .join(' ')
              .replace(/\*\*(.*?)\*\*/g, '$1')
              .replace(/\s+/g, ' ')
              .trim()
          : '';
        if (text.length >= 20) {
          res.json({
            ok: true,
            symbol: rawSymbol,
            summary: text,
            generatedAt: Date.now(),
            model: attempt.model,
          });
          return;
        }
        lastErr = 'Empty response from Gemini';
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Gemini request failed';
      } finally {
        clearTimeout(timer);
      }
    }

    res.status(502).json({ ok: false, error: lastErr });
  });

  // ── GIPHY Stickers & GIFs Proxy (VINNIEVIEW_GIPHY_API_KEY stays strictly server-side) ──
  interface GiphyNormalizedItem {
    id: string;
    title: string;
    url: string;
    previewUrl: string;
    width: number;
    height: number;
    aspectRatio: number;
    mediaType: 'sticker' | 'gif';
  }

  interface GiphyCacheEntry {
    expiresAt: number;
    payload: {
      configured: true;
      items: GiphyNormalizedItem[];
      total: number;
      offset: number;
      hasMore: boolean;
    };
  }

  const giphySearchCache = new Map<string, GiphyCacheEntry>();
  const GIPHY_CACHE_TTL_MS = 5 * 60_000;
  const GIPHY_CACHE_MAX_ENTRIES = 120;

  function isSafeGiphyCdnUrl(raw: unknown): raw is string {
    if (typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 512) return false;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return host === 'giphy.com' || host.endsWith('.giphy.com');
    } catch {
      return false;
    }
  }

  app.get('/api/giphy/search', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: false,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Sign in required to search GIPHY stickers and GIFs.',
    });
    if (!authUser) return;

    const apiKey = (process.env.VINNIEVIEW_GIPHY_API_KEY || '').trim();
    const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const endpointType: 'stickers' | 'gifs' = rawType === 'gifs' || rawType === 'gif' ? 'gifs' : 'stickers';
    const mediaType: 'sticker' | 'gif' = endpointType === 'gifs' ? 'gif' : 'sticker';

    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const parsedLimit = Number(req.query.limit);
    const limit = Number.isFinite(parsedLimit)
      ? Math.max(1, Math.min(30, Math.round(parsedLimit)))
      : 24;
    const parsedOffset = Number(req.query.offset);
    const offset = Number.isFinite(parsedOffset)
      ? Math.max(0, Math.min(200, Math.round(parsedOffset)))
      : 0;

    if (!apiKey) {
      res.json({
        configured: false,
        items: [],
        total: 0,
        offset,
        hasMore: false,
        message: 'Set VINNIEVIEW_GIPHY_API_KEY in Settings -> Secrets to enable GIPHY search.',
      });
      return;
    }

    const cacheKey = `${endpointType}:${rawQuery.toLowerCase()}:${limit}:${offset}`;
    const now = Date.now();
    const cached = giphySearchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.json(cached.payload);
      return;
    }

    const endpointPath = rawQuery.length > 0 ? 'search' : 'trending';
    const upstreamUrl = new URL(`https://api.giphy.com/v1/${endpointType}/${endpointPath}`);
    upstreamUrl.searchParams.set('api_key', apiKey);
    upstreamUrl.searchParams.set('limit', String(limit));
    upstreamUrl.searchParams.set('offset', String(offset));
    upstreamUrl.searchParams.set('rating', 'pg-13');
    if (rawQuery.length > 0) {
      upstreamUrl.searchParams.set('q', rawQuery);
      upstreamUrl.searchParams.set('lang', 'en');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const upstream = await fetch(upstreamUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      const json = (await upstream.json().catch(() => null)) as {
        data?: Array<{
          id?: string;
          title?: string;
          images?: Record<
            string,
            { url?: string; width?: string; height?: string; webp?: string } | undefined
          >;
        }>;
        pagination?: { total_count?: number; count?: number; offset?: number };
        meta?: { status?: number; msg?: string };
      } | null;

      if (!upstream.ok) {
        const msg = json?.meta?.msg || `GIPHY HTTP ${upstream.status}`;
        res.status(upstream.status === 401 || upstream.status === 403 ? 401 : 502).json({
          configured: true,
          error:
            upstream.status === 401 || upstream.status === 403
              ? 'GIPHY rejected VINNIEVIEW_GIPHY_API_KEY. Verify your API key in Settings -> Secrets.'
              : `GIPHY search failed (${msg}).`,
          items: [],
          total: 0,
          offset,
          hasMore: false,
        });
        return;
      }

      const rawList = Array.isArray(json?.data) ? json.data : [];
      const items: GiphyNormalizedItem[] = [];

      for (const entry of rawList) {
        const id = typeof entry?.id === 'string' ? entry.id.trim().slice(0, 64) : '';
        if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) continue;
        const images = entry?.images ?? {};
        const primary =
          images.fixed_height ??
          images.downsized ??
          images.downsized_medium ??
          images.fixed_width ??
          images.original;
        const preview =
          images.fixed_height_small ??
          images.fixed_width_small ??
          images.fixed_height ??
          primary;

        const primaryUrl = primary?.url ?? primary?.webp;
        if (!isSafeGiphyCdnUrl(primaryUrl)) continue;
        const previewCandidate = preview?.url ?? preview?.webp;
        const previewUrl = isSafeGiphyCdnUrl(previewCandidate) ? previewCandidate : primaryUrl;

        const rawW = Number(primary?.width);
        const rawH = Number(primary?.height);
        const width = Number.isFinite(rawW) && rawW > 0 ? Math.round(rawW) : 200;
        const height = Number.isFinite(rawH) && rawH > 0 ? Math.round(rawH) : 200;
        const aspectRatio = Number(Math.max(0.2, Math.min(5, width / height)).toFixed(4));
        const title =
          typeof entry?.title === 'string' && entry.title.trim().length > 0
            ? entry.title.trim().slice(0, 120)
            : 'GIPHY Marker';

        items.push({
          id,
          title,
          url: primaryUrl,
          previewUrl,
          width,
          height,
          aspectRatio,
          mediaType,
        });
      }

      const totalCount = Number(json?.pagination?.total_count);
      const total = Number.isFinite(totalCount) ? totalCount : offset + items.length;
      const hasMore = offset + items.length < total && items.length >= limit;

      const payload = {
        configured: true as const,
        items,
        total,
        offset,
        hasMore,
      };

      if (giphySearchCache.size >= GIPHY_CACHE_MAX_ENTRIES) {
        const oldestKey = giphySearchCache.keys().next().value;
        if (oldestKey) giphySearchCache.delete(oldestKey);
      }
      giphySearchCache.set(cacheKey, {
        expiresAt: now + GIPHY_CACHE_TTL_MS,
        payload,
      });

      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GIPHY request failed';
      res.status(502).json({
        configured: true,
        error: msg,
        items: [],
        total: 0,
        offset,
        hasMore: false,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VinnieView server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
