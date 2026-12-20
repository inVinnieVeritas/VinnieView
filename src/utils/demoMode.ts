import type {
  AssetType,
  CompareOverlayItem,
  EmaAlertSnapshot,
  MacroStripResponse,
  MarketBriefSettings,
  MarketPair,
  OhlcBar,
  PortfolioAnalyticsPoint,
  PortfolioAnalyticsRange,
  PortfolioAnalyticsResponse,
  PortfolioAssetMetrics,
  PortfolioBenchmarkKey,
  PortfolioHolding,
  PortfolioTransaction,
  PriceAlert,
  SerializedDrawing,
  StockSearchResult,
  TickerQuote,
  TimeframeInterval,
  WorkspaceState,
} from '../types/trading';
import { parseRatioSymbol } from './ratio';
import {
  computePortfolioDashboardSummary,
  FALLBACK_FX_RATES_TO_USD,
  getFxRateToUsd,
  recalculateFromTransactions,
} from './portfolio';
import {
  computePortfolioRiskMetrics,
  DEFAULT_RISK_FREE_RATE_PCT,
} from './portfolioRiskMetrics';
import { formatCurrencyAmount, formatPercent, formatPrice, formatSymbolDisplay } from './market';
import { createDefaultWorkspace } from './storage';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const DEMO_WATCHLIST_SYMBOLS: readonly string[] = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'LINKUSDT',
  'NVDA',
  'MSFT',
  'AAPL',
  'RATIO:BTCUSDT/NVDA',
  'RATIO:ETHUSDT/BTCUSDT',
];

export interface DemoMarketBriefPreview {
  generatedAt: number;
  cadenceLabel: string;
  depthLabel: string;
  portfolioSummary: string | null;
  movers: Array<{ symbol: string; price: number; changePct: number }>;
  approachingAlerts: Array<{ symbol: string; conditionLabel: string; distancePct: number }>;
  aiRecap: string | null;
}

export interface DemoModeEnvLike {
  VITE_DEFAULT_DEMO_MODE?: unknown;
}

/**
 * Resolves whether the build-time `VITE_DEFAULT_DEMO_MODE` flag is active.
 * Safe in both Vite browser bundles (where Vite inlines `import.meta.env.VITE_DEFAULT_DEMO_MODE`)
 * and Node/tsx unit tests (where `import.meta.env` is undefined or an explicit `env` is injected).
 */
export function isDefaultDemoModeEnv(env?: DemoModeEnvLike | null): boolean {
  const raw =
    env !== undefined
      ? env?.VITE_DEFAULT_DEMO_MODE
      : typeof import.meta !== 'undefined' && import.meta.env
        ? import.meta.env.VITE_DEFAULT_DEMO_MODE
        : undefined;
  if (raw === true || raw === 1) return true;
  if (typeof raw !== 'string') return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

export function resolveDemoMode(
  search?: string,
  env?: DemoModeEnvLike | null
): boolean {
  if (isDefaultDemoModeEnv(env)) return true;
  const query =
    typeof search === 'string'
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  if (!query) return false;
  try {
    return new URLSearchParams(query).get('demo') === '1';
  } catch {
    return false;
  }
}

export function isDemoMode(
  search?: string,
  env?: DemoModeEnvLike | null
): boolean {
  return resolveDemoMode(search, env);
}

export function buildExitDemoUrl(href?: string): string {
  const raw =
    typeof href === 'string'
      ? href
      : typeof window !== 'undefined'
        ? window.location.href
        : '/';
  try {
    const parsed = new URL(raw, 'http://localhost');
    parsed.searchParams.delete('demo');
    const search = parsed.searchParams.toString();
    return `${parsed.pathname}${search ? `?${search}` : ''}${parsed.hash}`;
  } catch {
    return '/';
  }
}

interface DemoSeedAsset {
  id: string;
  symbol: string;
  assetType: AssetType;
  currency: string;
  notes?: string;
  price: number;
  change1h: number;
  change24h: number;
  change7d: number;
  change30d: number;
  transactions: Array<{
    id: string;
    type: 'buy' | 'sell';
    quantity: number;
    price: number;
    fee: number;
    daysAgo: number;
    hourOffset?: number;
    notes?: string;
  }>;
}

const DEMO_SEED_ASSETS: readonly DemoSeedAsset[] = [
  {
    id: 'demo_btc',
    symbol: 'BTCUSDT',
    assetType: 'crypto',
    currency: 'USD',
    notes: 'Core macro BTC allocation',
    price: 96_420,
    change1h: 0.42,
    change24h: 2.84,
    change7d: 6.45,
    change30d: 14.9,
    transactions: [
      {
        id: 'demo_tx_btc_1',
        type: 'buy',
        quantity: 0.45,
        price: 62_800,
        fee: 28.26,
        daysAgo: 218,
        hourOffset: 9,
        notes: 'Initial spot accumulation on daily 50 EMA retest',
      },
      {
        id: 'demo_tx_btc_2',
        type: 'buy',
        quantity: 0.35,
        price: 71_450,
        fee: 25.0,
        daysAgo: 132,
        hourOffset: 14,
        notes: 'Breakout add above range highs',
      },
      {
        id: 'demo_tx_btc_3',
        type: 'sell',
        quantity: 0.15,
        price: 91_800,
        fee: 13.77,
        daysAgo: 47,
        hourOffset: 17,
        notes: 'Partial profit trim into psychological resistance',
      },
      {
        id: 'demo_tx_btc_4',
        type: 'buy',
        quantity: 0.2,
        price: 88_250,
        fee: 17.65,
        daysAgo: 18,
        hourOffset: 11,
        notes: 'Reloaded dip near 4H support zone',
      },
    ],
  },
  {
    id: 'demo_nvda',
    symbol: 'NVDA',
    assetType: 'stock',
    currency: 'USD',
    notes: 'AI compute leader',
    price: 141.85,
    change1h: 0.65,
    change24h: 3.12,
    change7d: 5.8,
    change30d: 11.4,
    transactions: [
      {
        id: 'demo_tx_nvda_1',
        type: 'buy',
        quantity: 85,
        price: 94.6,
        fee: 2.45,
        daysAgo: 196,
        hourOffset: 15,
        notes: 'Core equity entry post-split consolidation',
      },
      {
        id: 'demo_tx_nvda_2',
        type: 'buy',
        quantity: 75,
        price: 116.4,
        fee: 2.1,
        daysAgo: 104,
        hourOffset: 16,
        notes: 'Added on earnings pullback',
      },
      {
        id: 'demo_tx_nvda_3',
        type: 'sell',
        quantity: 20,
        price: 138.9,
        fee: 1.35,
        daysAgo: 26,
        hourOffset: 19,
        notes: 'Rebalanced position weight below 25%',
      },
    ],
  },
  {
    id: 'demo_eth',
    symbol: 'ETHUSDT',
    assetType: 'crypto',
    currency: 'USD',
    notes: 'Spot ETH & L2 beta',
    price: 3_485,
    change1h: -0.18,
    change24h: 1.56,
    change7d: 4.12,
    change30d: 8.65,
    transactions: [
      {
        id: 'demo_tx_eth_1',
        type: 'buy',
        quantity: 5.2,
        price: 2_690,
        fee: 13.99,
        daysAgo: 175,
        hourOffset: 10,
        notes: 'Multi-month range low bid',
      },
      {
        id: 'demo_tx_eth_2',
        type: 'buy',
        quantity: 3.2,
        price: 3_120,
        fee: 9.98,
        daysAgo: 62,
        hourOffset: 13,
        notes: 'Trend continuation add',
      },
    ],
  },
  {
    id: 'demo_sol',
    symbol: 'SOLUSDT',
    assetType: 'crypto',
    currency: 'USD',
    notes: 'High-beta L1 momentum',
    price: 214.6,
    change1h: 0.94,
    change24h: 4.68,
    change7d: 9.35,
    change30d: 18.2,
    transactions: [
      {
        id: 'demo_tx_sol_1',
        type: 'buy',
        quantity: 90,
        price: 138.5,
        fee: 12.46,
        daysAgo: 164,
        hourOffset: 8,
        notes: 'Accumulated on weekly support reclaim',
      },
      {
        id: 'demo_tx_sol_2',
        type: 'buy',
        quantity: 55,
        price: 164.2,
        fee: 9.03,
        daysAgo: 84,
        hourOffset: 18,
        notes: 'Added on volume breakout',
      },
      {
        id: 'demo_tx_sol_3',
        type: 'sell',
        quantity: 30,
        price: 206.5,
        fee: 6.2,
        daysAgo: 21,
        hourOffset: 12,
        notes: 'Locked partial gains above $205',
      },
    ],
  },
  {
    id: 'demo_msft',
    symbol: 'MSFT',
    assetType: 'stock',
    currency: 'USD',
    notes: 'Cloud & enterprise compounder',
    price: 446.2,
    change1h: -0.11,
    change24h: -0.64,
    change7d: 1.45,
    change30d: 4.3,
    transactions: [
      {
        id: 'demo_tx_msft_1',
        type: 'buy',
        quantity: 30,
        price: 408.5,
        fee: 1.85,
        daysAgo: 188,
        hourOffset: 15,
        notes: 'Long-term quality compounder tranche 1',
      },
      {
        id: 'demo_tx_msft_2',
        type: 'buy',
        quantity: 18,
        price: 429.0,
        fee: 1.4,
        daysAgo: 73,
        hourOffset: 17,
        notes: 'Post-guidance dip fill',
      },
    ],
  },
  {
    id: 'demo_aapl',
    symbol: 'AAPL',
    assetType: 'stock',
    currency: 'USD',
    notes: 'Defensive mega-cap anchor',
    price: 234.4,
    change1h: 0.08,
    change24h: 0.72,
    change7d: 2.1,
    change30d: 5.15,
    transactions: [
      {
        id: 'demo_tx_aapl_1',
        type: 'buy',
        quantity: 50,
        price: 204.8,
        fee: 1.5,
        daysAgo: 151,
        hourOffset: 14,
        notes: 'Defensive tech allocation',
      },
      {
        id: 'demo_tx_aapl_2',
        type: 'buy',
        quantity: 22,
        price: 221.3,
        fee: 1.1,
        daysAgo: 68,
        hourOffset: 16,
        notes: 'Added ahead of holiday quarter',
      },
      {
        id: 'demo_tx_aapl_3',
        type: 'sell',
        quantity: 10,
        price: 232.0,
        fee: 0.95,
        daysAgo: 14,
        hourOffset: 18,
        notes: 'Small trim for dry powder',
      },
    ],
  },
  {
    id: 'demo_link',
    symbol: 'LINKUSDT',
    assetType: 'crypto',
    currency: 'USD',
    notes: 'Oracle & RWA infrastructure',
    price: 19.84,
    change1h: -0.35,
    change24h: -1.92,
    change7d: -2.4,
    change30d: 12.8,
    transactions: [
      {
        id: 'demo_tx_link_1',
        type: 'buy',
        quantity: 400,
        price: 14.65,
        fee: 5.86,
        daysAgo: 112,
        hourOffset: 11,
        notes: 'Accumulation below $15',
      },
      {
        id: 'demo_tx_link_2',
        type: 'buy',
        quantity: 220,
        price: 21.4,
        fee: 4.71,
        daysAgo: 29,
        hourOffset: 20,
        notes: 'Breakout follow-through entry',
      },
    ],
  },
];

const DEMO_SEED_BY_SYMBOL = new Map<string, DemoSeedAsset>(
  DEMO_SEED_ASSETS.map((asset) => [asset.symbol.toUpperCase(), asset])
);

export function createDemoPortfolioHoldings(nowMs = Date.now()): PortfolioHolding[] {
  return DEMO_SEED_ASSETS.map((seed) => {
    const transactions: PortfolioTransaction[] = seed.transactions.map((tx) => ({
      id: tx.id,
      type: tx.type,
      quantity: tx.quantity,
      price: tx.price,
      fee: tx.fee,
      date: nowMs - tx.daysAgo * DAY_MS + (tx.hourOffset ?? 12) * HOUR_MS,
      ...(tx.notes ? { notes: tx.notes } : {}),
    }));

    const { quantity, avgBuyPrice, realizedPnl } = recalculateFromTransactions(transactions);

    return {
      id: seed.id,
      symbol: seed.symbol,
      assetType: seed.assetType,
      quantity,
      avgBuyPrice,
      currency: seed.currency,
      ...(seed.notes ? { notes: seed.notes } : {}),
      realizedPnl,
      transactions,
    };
  });
}

export function createDemoQuotes(nowMs = Date.now()): Record<string, TickerQuote> {
  const quotes: Record<string, TickerQuote> = {};
  for (const seed of DEMO_SEED_ASSETS) {
    const prevPrice = seed.price / (1 + seed.change24h / 100);
    quotes[seed.symbol] = {
      symbol: seed.symbol,
      price: seed.price,
      changePct: seed.change24h,
      priceChange: Number((seed.price - prevPrice).toFixed(4)),
      change24h: seed.change24h,
      previousClose: Number(prevPrice.toFixed(4)),
      currency: seed.currency,
      updatedAt: nowMs,
    };
  }
  return quotes;
}

export function createDemoStockMeta(): Record<string, StockSearchResult> {
  return {
    NVDA: {
      symbol: 'NVDA',
      name: 'NVIDIA Corporation',
      exchange: 'NASDAQ',
      quoteType: 'EQUITY',
      assetType: 'stock',
    },
    MSFT: {
      symbol: 'MSFT',
      name: 'Microsoft Corporation',
      exchange: 'NASDAQ',
      quoteType: 'EQUITY',
      assetType: 'stock',
    },
    AAPL: {
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      quoteType: 'EQUITY',
      assetType: 'stock',
    },
  };
}

export function createDemoAlerts(nowMs = Date.now()): PriceAlert[] {
  return [
    {
      id: 'demo_alert_btc_100k',
      symbol: 'BTCUSDT',
      source: 'binance',
      alertType: 'price',
      condition: 'above',
      targetPrice: 98_500,
      note: 'Breakout watch ahead of $100k macro resistance',
      active: true,
      triggeredAt: null,
      createdAt: nowMs - 6 * DAY_MS,
      updatedAt: nowMs - 6 * DAY_MS,
    },
    {
      id: 'demo_alert_nvda_pullback',
      symbol: 'NVDA',
      source: 'yahoo',
      alertType: 'price',
      condition: 'below',
      targetPrice: 138.0,
      note: 'Potential add zone on VWAP / prior breakout retest',
      active: true,
      triggeredAt: null,
      createdAt: nowMs - 4 * DAY_MS,
      updatedAt: nowMs - 4 * DAY_MS,
    },
    {
      id: 'demo_alert_eth_ema50',
      symbol: 'ETHUSDT',
      source: 'binance',
      alertType: 'ema',
      condition: 'crosses_above',
      targetPrice: 3_342.5,
      emaPeriod: 50,
      emaTimeframe: '1d',
      emaTriggerOn: 'candle_close',
      lastEmaValue: 3_342.5,
      note: 'Daily 50 EMA trend acceleration confirmation',
      active: true,
      triggeredAt: null,
      createdAt: nowMs - 5 * DAY_MS,
      updatedAt: nowMs - 2 * HOUR_MS,
    },
    {
      id: 'demo_alert_btc_ema200',
      symbol: 'BTCUSDT',
      source: 'binance',
      alertType: 'ema',
      condition: 'within_pct',
      targetPrice: 93_980,
      emaPeriod: 200,
      emaTimeframe: '4h',
      emaTriggerOn: 'live_price',
      withinPct: 2.5,
      lastEmaValue: 93_980,
      note: 'Alert when price approaches 4H 200 EMA support',
      active: true,
      triggeredAt: null,
      createdAt: nowMs - 3 * DAY_MS,
      updatedAt: nowMs - 1 * HOUR_MS,
    },
    {
      id: 'demo_alert_sol_triggered',
      symbol: 'SOLUSDT',
      source: 'binance',
      alertType: 'price',
      condition: 'above',
      targetPrice: 208.0,
      note: 'Momentum expansion target hit — review trailing stop',
      active: false,
      triggeredAt: nowMs - 3.5 * HOUR_MS,
      createdAt: nowMs - 9 * DAY_MS,
      updatedAt: nowMs - 3.5 * HOUR_MS,
    },
    {
      id: 'demo_alert_nvda_triggered',
      symbol: 'NVDA',
      source: 'yahoo',
      alertType: 'price',
      condition: 'above',
      targetPrice: 138.5,
      note: 'Range breakout confirmed on above-average volume',
      active: false,
      triggeredAt: nowMs - 19 * HOUR_MS,
      createdAt: nowMs - 12 * DAY_MS,
      updatedAt: nowMs - 19 * HOUR_MS,
    },
  ];
}

export function computeDemoEmaPreview(
  symbol: string,
  period: number,
  timeframe: TimeframeInterval,
  livePrice?: number
): { value: number | null; distancePct: number | null } {
  const seed = DEMO_SEED_BY_SYMBOL.get(symbol.trim().toUpperCase());
  const basePrice =
    typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : seed?.price ?? null;
  if (basePrice === null) {
    return { value: null, distancePct: null };
  }

  const tfFactor =
    timeframe === '1w'
      ? 0.055
      : timeframe === '1d'
        ? 0.032
        : timeframe === '4h'
          ? 0.018
          : timeframe === '1h'
            ? 0.009
            : 0.004;
  const periodFactor = Math.min(2.2, Math.max(0.4, Math.log10(Math.max(2, period)) / 1.7));
  const offsetPct = tfFactor * periodFactor;
  const emaValue = Number((basePrice * (1 - offsetPct)).toFixed(basePrice >= 1000 ? 2 : 4));
  const distancePct = Number((((basePrice - emaValue) / emaValue) * 100).toFixed(2));
  return { value: emaValue, distancePct };
}

export function createDemoEmaSnapshots(
  alerts: PriceAlert[],
  quotes: Record<string, TickerQuote>,
  nowMs = Date.now()
): Record<string, EmaAlertSnapshot> {
  const snapshots: Record<string, EmaAlertSnapshot> = {};
  for (const alert of alerts) {
    if (alert.alertType !== 'ema') continue;
    const livePrice =
      quotes[alert.symbol]?.price ?? DEMO_SEED_BY_SYMBOL.get(alert.symbol.toUpperCase())?.price;
    const preview = computeDemoEmaPreview(
      alert.symbol,
      alert.emaPeriod ?? 50,
      alert.emaTimeframe ?? '1d',
      livePrice
    );
    snapshots[alert.id] = {
      emaValue: preview.value ?? alert.lastEmaValue ?? null,
      evaluatedPrice: livePrice ?? null,
      distancePct: preview.distancePct,
      updatedAt: nowMs,
    };
  }
  return snapshots;
}

export function createDemoCompareOverlays(): CompareOverlayItem[] {
  return [
    {
      symbol: 'ETHUSDT',
      color: '#f59e0b',
      visible: true,
    },
  ];
}

export function createDemoChartDrawings(nowMs = Date.now()): SerializedDrawing[] {
  const stepMs = 4 * HOUR_MS;
  const latestTs = Math.floor(nowMs / stepMs) * stepMs;
  const btcPrice = DEMO_SEED_BY_SYMBOL.get('BTCUSDT')?.price ?? 96_420;
  const support = Number((btcPrice * 0.942).toFixed(2));
  const resistance = Number((btcPrice * 1.028).toFixed(2));
  const trendStart = Number((btcPrice * 0.915).toFixed(2));
  const trendEnd = Number((btcPrice * 0.978).toFixed(2));
  const rocketPrice = Number((btcPrice * 1.012).toFixed(2));

  return [
    {
      id: 'demo_draw_trendline',
      name: 'segment',
      points: [
        { timestamp: latestTs - 42 * stepMs, value: trendStart },
        { timestamp: latestTs - 8 * stepMs, value: trendEnd },
      ],
      styles: {
        color: '#2962ff',
        lineStyle: 'solid',
        lineWidth: 2,
      },
      lock: false,
    },
    {
      id: 'demo_draw_resistance',
      name: 'horizontalStraightLine',
      points: [{ timestamp: latestTs - 20 * stepMs, value: resistance }],
      styles: {
        color: '#ef5350',
        lineStyle: 'dashed',
        lineWidth: 1.5,
      },
      lock: false,
    },
    {
      id: 'demo_draw_support',
      name: 'horizontalStraightLine',
      points: [{ timestamp: latestTs - 32 * stepMs, value: support }],
      styles: {
        color: '#26a69a',
        lineStyle: 'dashed',
        lineWidth: 1.5,
      },
      lock: false,
    },
    {
      id: 'demo_draw_sticker_rocket',
      name: 'emojiMarker',
      points: [{ timestamp: latestTs - 12 * stepMs, value: rocketPrice }],
      styles: {
        color: '#2962ff',
        lineStyle: 'solid',
        lineWidth: 2,
      },
      lock: false,
      extendData: {
        symbol: '🚀',
        fontSize: 44,
        color: '#f8fafc',
        rotation: -10,
        opacity: 1,
        label: 'Breakout',
      },
    },
    {
      id: 'demo_draw_sticker_target',
      name: 'emojiMarker',
      points: [{ timestamp: latestTs - 4 * stepMs, value: resistance }],
      styles: {
        color: '#ef5350',
        lineStyle: 'solid',
        lineWidth: 2,
      },
      lock: false,
      extendData: {
        symbol: '🎯',
        fontSize: 38,
        color: '#f8fafc',
        rotation: 0,
        opacity: 0.95,
        label: 'Target',
      },
    },
  ];
}

export function createDemoChartDrawingsFromBars(
  bars: readonly OhlcBar[],
  _symbol = 'BTCUSDT'
): SerializedDrawing[] {
  if (bars.length < 12) return [];

  const windowBars = bars.slice(-Math.min(52, bars.length));
  const n = windowBars.length;
  const roundPrice = (v: number): number =>
    v >= 1000 ? Number(v.toFixed(2)) : v >= 1 ? Number(v.toFixed(4)) : Number(v.toFixed(6));

  // Find swing lows for rising/structure trendline across left and right halves
  const leftStart = Math.max(2, Math.floor(n * 0.08));
  const leftEnd = Math.max(leftStart + 2, Math.floor(n * 0.45));
  const rightStart = Math.max(leftEnd + 2, Math.floor(n * 0.58));
  const rightEnd = Math.max(rightStart + 1, n - 4);

  let leftLowBar = windowBars[leftStart];
  for (let i = leftStart; i <= leftEnd; i++) {
    if (windowBars[i].low < leftLowBar.low) leftLowBar = windowBars[i];
  }

  let rightLowBar = windowBars[rightStart];
  for (let i = rightStart; i <= rightEnd; i++) {
    if (windowBars[i].low < rightLowBar.low) rightLowBar = windowBars[i];
  }

  // Find highest high (resistance) and overall window range
  let peakBar = windowBars[0];
  let troughBar = windowBars[0];
  for (const bar of windowBars) {
    if (bar.high > peakBar.high) peakBar = bar;
    if (bar.low < troughBar.low) troughBar = bar;
  }

  const priceSpan = Math.max(peakBar.high - troughBar.low, peakBar.close * 0.015);
  const resistancePrice = roundPrice(peakBar.high);
  const supportPrice = roundPrice(Math.min(leftLowBar.low, rightLowBar.low));

  // Place Rocket sticker above the strongest bullish candle in the right half
  const rallyStart = Math.floor(n * 0.52);
  let rallyBar = windowBars[Math.max(rallyStart, n - 10)];
  let bestGain = -Infinity;
  for (let i = rallyStart; i < n - 2; i++) {
    const gain = windowBars[i].close - windowBars[i].open;
    if (gain > bestGain) {
      bestGain = gain;
      rallyBar = windowBars[i];
    }
  }
  const rocketPrice = roundPrice(rallyBar.high + priceSpan * 0.14);

  // Place Target sticker near resistance on the right side (avoid overlapping rocket)
  const targetIdx = Math.max(0, n - 4);
  const targetBar =
    windowBars[targetIdx].timestamp === rallyBar.timestamp && targetIdx >= 2
      ? windowBars[targetIdx - 2]
      : windowBars[targetIdx];
  const targetPrice = roundPrice(resistancePrice + priceSpan * 0.04);

  return [
    {
      id: 'demo_draw_trendline',
      name: 'segment',
      points: [
        { timestamp: leftLowBar.timestamp, value: roundPrice(leftLowBar.low) },
        { timestamp: rightLowBar.timestamp, value: roundPrice(rightLowBar.low) },
      ],
      styles: {
        color: '#2962ff',
        lineStyle: 'solid',
        lineWidth: 2,
      },
      lock: false,
    },
    {
      id: 'demo_draw_resistance',
      name: 'horizontalStraightLine',
      points: [{ timestamp: peakBar.timestamp, value: resistancePrice }],
      styles: {
        color: '#ef5350',
        lineStyle: 'dashed',
        lineWidth: 1.5,
      },
      lock: false,
    },
    {
      id: 'demo_draw_support',
      name: 'horizontalStraightLine',
      points: [{ timestamp: leftLowBar.timestamp, value: supportPrice }],
      styles: {
        color: '#26a69a',
        lineStyle: 'dashed',
        lineWidth: 1.5,
      },
      lock: false,
    },
    {
      id: 'demo_draw_sticker_rocket',
      name: 'emojiMarker',
      points: [{ timestamp: rallyBar.timestamp, value: rocketPrice }],
      styles: {
        color: '#2962ff',
        lineStyle: 'solid',
        lineWidth: 2,
      },
      lock: false,
      extendData: {
        symbol: '🚀',
        fontSize: 44,
        color: '#f8fafc',
        rotation: -10,
        opacity: 1,
        label: 'Breakout',
      },
    },
    {
      id: 'demo_draw_sticker_target',
      name: 'emojiMarker',
      points: [{ timestamp: targetBar.timestamp, value: targetPrice }],
      styles: {
        color: '#ef5350',
        lineStyle: 'solid',
        lineWidth: 2,
      },
      lock: false,
      extendData: {
        symbol: '🎯',
        fontSize: 38,
        color: '#f8fafc',
        rotation: 0,
        opacity: 0.95,
        label: 'Target',
      },
    },
  ];
}

export function createDemoWorkspace(nowMs = Date.now()): WorkspaceState {
  const base = createDefaultWorkspace();
  return {
    ...base,
    activeSymbol: 'BTCUSDT',
    activeInterval: '4h',
    watchlist: [...DEMO_WATCHLIST_SYMBOLS],
    drawingsBySymbol: {
      BTCUSDT: createDemoChartDrawings(nowMs),
    },
    marketBrief: {
      cadence: 'daily',
      depth: 'detailed',
      dayOfWeek: 'sunday',
      includePortfolioPnl: true,
      includeWatchlistMovers: true,
      includeApproachingAlerts: true,
      approachingThresholdPct: 3,
      includeAiRecap: true,
    },
    updatedAt: nowMs,
  };
}

export function buildDemoMarketBriefPreview(
  settings: MarketBriefSettings,
  holdings: PortfolioHolding[],
  alerts: PriceAlert[],
  quotes: Record<string, TickerQuote>,
  nowMs = Date.now()
): DemoMarketBriefPreview {
  const dashboard = computePortfolioDashboardSummary(holdings, quotes);
  const cadenceLabel =
    settings.cadence === 'off'
      ? 'Paused (Preview)'
      : settings.cadence === 'weekly'
        ? `Weekly (${settings.dayOfWeek.toUpperCase()})`
        : 'Daily 08:30 CET';
  const depthLabel = settings.depth === 'detailed' ? 'Detailed Digest' : 'Compact Digest';

  const portfolioSummary = settings.includePortfolioPnl
    ? `Total Equity ${formatCurrencyAmount(dashboard.totalValueUsd, 'USD', 2)} (${formatCurrencyAmount(
        dashboard.change24hUsd,
        'USD',
        2,
        true
      )} / ${formatPercent(dashboard.change24hPct)} 24h) · All-Time P&L ${formatCurrencyAmount(
        dashboard.allTimeProfitUsd,
        'USD',
        2,
        true
      )} (${formatPercent(dashboard.allTimeProfitPct)})`
    : null;

  const movers = settings.includeWatchlistMovers
    ? DEMO_WATCHLIST_SYMBOLS.map((sym) => {
        const q = quotes[sym];
        const seed = DEMO_SEED_BY_SYMBOL.get(sym);
        return {
          symbol: sym,
          price: q?.price ?? seed?.price ?? 0,
          changePct: q?.changePct ?? seed?.change24h ?? 0,
        };
      })
        .filter((item) => item.price > 0)
        .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
        .slice(0, settings.depth === 'detailed' ? 6 : 4)
    : [];

  const thresholdPct = settings.approachingThresholdPct || 3;
  const approachingAlerts = settings.includeApproachingAlerts
    ? alerts
        .filter((a) => a.active && a.targetPrice > 0)
        .map((a) => {
          const livePrice =
            quotes[a.symbol]?.price ?? DEMO_SEED_BY_SYMBOL.get(a.symbol.toUpperCase())?.price ?? 0;
          const distancePct =
            livePrice > 0 ? Math.abs(((a.targetPrice - livePrice) / livePrice) * 100) : 99;
          const conditionLabel =
            a.alertType === 'ema'
              ? `${(a.emaTimeframe ?? '1d').toUpperCase()} EMA ${a.emaPeriod ?? 50} ($${formatPrice(
                  a.targetPrice
                )})`
              : `${a.condition === 'below' ? 'Below' : 'Above'} $${formatPrice(a.targetPrice)}`;
          return {
            symbol: formatSymbolDisplay(a.symbol),
            conditionLabel,
            distancePct: Number(distancePct.toFixed(2)),
          };
        })
        .filter((item) => item.distancePct <= Math.max(thresholdPct, 3.5))
        .sort((a, b) => a.distancePct - b.distancePct)
    : [];

  const aiRecap = settings.includeAiRecap
    ? `Risk appetite remains constructive across both spot crypto and mega-cap AI equities, led by SOL (+4.68%) and NVDA (+3.12%) while MSFT and LINK consolidate modestly. Portfolio beta is outpacing BTC over the trailing 30-day window with realized gains already locked on BTC, NVDA, and SOL; key near-term catalysts are BTC's $98.5k–$100k resistance cluster and NVDA holding $138 support.`
    : null;

  return {
    generatedAt: nowMs,
    cadenceLabel,
    depthLabel,
    portfolioSummary,
    movers,
    approachingAlerts,
    aiRecap,
  };
}

export function buildDemoMacroStrip(nowMs = Date.now()): MacroStripResponse {
  return {
    items: [
      {
        id: 'BTC',
        label: 'BTC/USD',
        name: 'Bitcoin Spot',
        chartSymbol: 'BTCUSDT',
        upstreamSymbol: 'BTCUSDT',
        displayFormat: 'price',
        changeUnit: 'pct',
        price: 96420,
        previousClose: 93757.29,
        changePct: 2.84,
        changeBps: null,
        sparkline: [93820, 94050, 93940, 94310, 94680, 94520, 94990, 95410, 95280, 95840, 96110, 96420],
        status: 'ok',
        updatedAt: nowMs,
      },
      {
        id: 'SPY',
        label: 'SPY',
        name: 'SPDR S&P 500 ETF',
        chartSymbol: 'SPY',
        upstreamSymbol: 'SPY',
        displayFormat: 'price',
        changeUnit: 'pct',
        price: 598.42,
        previousClose: 593.55,
        changePct: 0.82,
        changeBps: null,
        sparkline: [593.6, 594.1, 594.8, 594.4, 595.2, 595.9, 596.3, 596.0, 597.1, 597.8, 598.1, 598.42],
        status: 'ok',
        updatedAt: nowMs,
      },
      {
        id: 'QQQ',
        label: 'QQQ',
        name: 'Invesco QQQ Trust',
        chartSymbol: 'QQQ',
        upstreamSymbol: 'QQQ',
        displayFormat: 'price',
        changeUnit: 'pct',
        price: 518.65,
        previousClose: 512.1,
        changePct: 1.28,
        changeBps: null,
        sparkline: [512.2, 513.0, 513.8, 513.2, 514.6, 515.4, 515.1, 516.3, 517.2, 517.9, 518.2, 518.65],
        status: 'ok',
        updatedAt: nowMs,
      },
      {
        id: 'GLD',
        label: 'GLD',
        name: 'SPDR Gold Shares',
        chartSymbol: 'GLD',
        upstreamSymbol: 'GLD',
        displayFormat: 'price',
        changeUnit: 'pct',
        price: 246.18,
        previousClose: 245.15,
        changePct: 0.42,
        changeBps: null,
        sparkline: [245.1, 245.3, 245.0, 245.4, 245.6, 245.5, 245.8, 245.7, 245.9, 246.0, 246.1, 246.18],
        status: 'ok',
        updatedAt: nowMs,
      },
      {
        id: 'DXY',
        label: 'DXY',
        name: 'US Dollar Index',
        chartSymbol: null,
        upstreamSymbol: 'DX-Y.NYB',
        displayFormat: 'index',
        changeUnit: 'pct',
        price: 106.38,
        previousClose: 106.74,
        changePct: -0.34,
        changeBps: null,
        sparkline: [106.78, 106.72, 106.75, 106.66, 106.61, 106.64, 106.55, 106.51, 106.48, 106.44, 106.41, 106.38],
        status: 'ok',
        updatedAt: nowMs,
      },
      {
        id: 'US10Y',
        label: '10Y Yield',
        name: 'US 10-Year Treasury Yield',
        chartSymbol: null,
        upstreamSymbol: '^TNX',
        displayFormat: 'yield',
        changeUnit: 'bps',
        price: 4.315,
        previousClose: 4.352,
        changePct: -0.85,
        changeBps: -3.7,
        sparkline: [4.352, 4.349, 4.355, 4.344, 4.338, 4.341, 4.332, 4.328, 4.325, 4.322, 4.318, 4.315],
        status: 'ok',
        updatedAt: nowMs,
      },
    ],
    generatedAt: nowMs,
    cached: false,
    partial: false,
  };
}

interface RangeCurveSpec {
  pointCount: number;
  spanMs: number;
  startPortfolioScale: number;
  btcTotalReturnPct: number;
  spyTotalReturnPct: number;
  qqqTotalReturnPct: number;
  gldTotalReturnPct: number;
  waveAmp: number;
  btcWaveAmp: number;
}

const DEMO_RANGE_SPECS: Record<PortfolioAnalyticsRange, RangeCurveSpec> = {
  '24h': {
    pointCount: 25,
    spanMs: 24 * HOUR_MS,
    startPortfolioScale: 0.978,
    btcTotalReturnPct: 2.84,
    spyTotalReturnPct: 0.82,
    qqqTotalReturnPct: 1.28,
    gldTotalReturnPct: 0.42,
    waveAmp: 0.0045,
    btcWaveAmp: 0.45,
  },
  '7d': {
    pointCount: 29,
    spanMs: 7 * DAY_MS,
    startPortfolioScale: 0.946,
    btcTotalReturnPct: 6.45,
    spyTotalReturnPct: 1.74,
    qqqTotalReturnPct: 2.65,
    gldTotalReturnPct: 1.12,
    waveAmp: 0.011,
    btcWaveAmp: 1.25,
  },
  '30d': {
    pointCount: 31,
    spanMs: 30 * DAY_MS,
    startPortfolioScale: 0.892,
    btcTotalReturnPct: 14.9,
    spyTotalReturnPct: 4.15,
    qqqTotalReturnPct: 6.28,
    gldTotalReturnPct: 3.18,
    waveAmp: 0.019,
    btcWaveAmp: 2.4,
  },
  '90d': {
    pointCount: 46,
    spanMs: 90 * DAY_MS,
    startPortfolioScale: 0.805,
    btcTotalReturnPct: 26.8,
    spyTotalReturnPct: 8.95,
    qqqTotalReturnPct: 12.6,
    gldTotalReturnPct: 7.42,
    waveAmp: 0.028,
    btcWaveAmp: 4.1,
  },
  all: {
    pointCount: 64,
    spanMs: 220 * DAY_MS,
    startPortfolioScale: 0.685,
    btcTotalReturnPct: 48.2,
    spyTotalReturnPct: 18.4,
    qqqTotalReturnPct: 24.8,
    gldTotalReturnPct: 16.5,
    waveAmp: 0.036,
    btcWaveAmp: 6.5,
  },
};

function computeHeldQuantityAtTimestamp(holding: PortfolioHolding, tsMs: number): number {
  const txs = holding.transactions;
  if (!Array.isArray(txs) || txs.length === 0) {
    return holding.quantity;
  }
  const dated = txs.filter((tx) => tx.date > 0);
  if (dated.length === 0) return holding.quantity;

  let qty = 0;
  for (const tx of dated) {
    if (tx.date <= tsMs) {
      qty = tx.type === 'buy' ? qty + tx.quantity : Math.max(0, qty - tx.quantity);
    }
  }
  return qty;
}

export function buildDemoPortfolioAnalytics(
  holdings: PortfolioHolding[],
  range: PortfolioAnalyticsRange,
  quotes: Record<string, TickerQuote>,
  nowMs = Date.now()
): PortfolioAnalyticsResponse {
  const fxRatesToUsd: Record<string, number> = { ...FALLBACK_FX_RATES_TO_USD };

  if (holdings.length === 0) {
    return {
      range,
      valuationMode: 'dated',
      fxRatesToUsd,
      points: [],
      assetMetrics: {},
      portfolioChange24hUsd: 0,
      portfolioChange24hPct: 0,
      warnings: [],
      generatedAt: nowMs,
    };
  }

  let totalValueUsd = 0;
  let totalPrev24hUsd = 0;
  const assetMetrics: Record<string, PortfolioAssetMetrics> = {};
  const holdingMeta: Array<{
    holding: PortfolioHolding;
    latestPriceUsd: number;
    rangeReturnPct: number;
    phase: number;
  }> = [];

  holdings.forEach((h, idx) => {
    const seed = DEMO_SEED_BY_SYMBOL.get(h.symbol.toUpperCase());
    const quote = quotes[h.symbol];
    const latestPrice =
      quote && Number.isFinite(quote.price) && quote.price > 0
        ? quote.price
        : seed?.price ?? (h.avgBuyPrice > 0 ? h.avgBuyPrice : 100);
    const fxRate = getFxRateToUsd(h.currency, fxRatesToUsd);
    const latestPriceUsd = latestPrice * fxRate;
    const change24h =
      seed?.change24h ??
      (quote && Number.isFinite(quote.changePct) ? quote.changePct : 1.15);
    const change7d = seed?.change7d ?? Number((change24h * 2.2).toFixed(2));
    const change30d = seed?.change30d ?? Number((change24h * 4.1).toFixed(2));

    const valueUsd = h.quantity * latestPriceUsd;
    totalValueUsd += valueUsd;
    const denom = 1 + change24h / 100;
    totalPrev24hUsd += denom > 0.01 ? valueUsd / denom : valueUsd;

    assetMetrics[h.symbol] = {
      symbol: h.symbol,
      latestPrice,
      latestPriceUsd,
      change1h: seed?.change1h ?? Number((change24h * 0.16).toFixed(2)),
      change24h: Number(change24h.toFixed(2)),
      change7d,
      change30d,
    };

    const rangeReturnPct =
      range === '24h'
        ? change24h
        : range === '7d'
          ? change7d
          : range === '30d'
            ? change30d
            : range === '90d'
              ? change30d * 1.95
              : change30d * 3.1;

    holdingMeta.push({
      holding: h,
      latestPriceUsd,
      rangeReturnPct,
      phase: (idx + 1) * 0.85,
    });
  });

  const portfolioChange24hUsd = Number((totalValueUsd - totalPrev24hUsd).toFixed(2));
  const portfolioChange24hPct =
    totalPrev24hUsd > 0
      ? Number((((totalValueUsd - totalPrev24hUsd) / totalPrev24hUsd) * 100).toFixed(2))
      : 0;

  const spec = DEMO_RANGE_SPECS[range];
  const startTs = nowMs - spec.spanMs;
  const stepMs = spec.pointCount > 1 ? spec.spanMs / (spec.pointCount - 1) : spec.spanMs;

  // Replay dated holdings quantities + deterministic per-asset historical price paths
  const rawSeries: Array<{
    timestamp: number;
    valueUsd: number;
    btcReturnPct: number;
    benchmarkReturns: Record<PortfolioBenchmarkKey, number>;
  }> = [];
  for (let i = 0; i < spec.pointCount; i++) {
    const t = spec.pointCount > 1 ? i / (spec.pointCount - 1) : 1;
    const timestamp = Math.round(startTs + i * stepMs);
    const envelope = Math.sin(Math.PI * t);
    const easedProgress = t + 0.08 * Math.sin(Math.PI * 2 * t) * envelope;

    let stepValueUsd = 0;
    if (i === spec.pointCount - 1) {
      stepValueUsd = totalValueUsd;
    } else {
      for (const meta of holdingMeta) {
        const qtyAtTs =
          range === 'all' || range === '90d'
            ? computeHeldQuantityAtTimestamp(meta.holding, timestamp)
            : meta.holding.quantity;
        if (qtyAtTs <= 0) continue;

        const startFactor = Math.max(0.35, 1 / (1 + meta.rangeReturnPct / 100));
        const wave =
          envelope *
          (Math.sin(t * Math.PI * 3.5 + meta.phase) * 0.65 +
            Math.cos(t * Math.PI * 7.0 - meta.phase * 0.6) * 0.35);
        const priceFactor = startFactor + (1 - startFactor) * easedProgress + spec.waveAmp * wave;
        stepValueUsd += qtyAtTs * meta.latestPriceUsd * Math.max(0.2, priceFactor);
      }
      if (stepValueUsd <= 0) {
        stepValueUsd =
          totalValueUsd * (spec.startPortfolioScale + (1 - spec.startPortfolioScale) * easedProgress);
      }
    }

    const btcWave =
      envelope *
      (Math.sin(t * Math.PI * 4.0 - 0.25) * 0.7 + Math.sin(t * Math.PI * 8.5 + 0.6) * 0.3);
    const spyWave =
      envelope *
      (Math.sin(t * Math.PI * 3.0 + 0.35) * 0.75 + Math.cos(t * Math.PI * 6.0 - 0.2) * 0.25);
    const qqqWave =
      envelope *
      (Math.sin(t * Math.PI * 3.5 + 0.1) * 0.7 + Math.cos(t * Math.PI * 7.2 + 0.4) * 0.3);
    const gldWave =
      envelope *
      (Math.sin(t * Math.PI * 2.5 - 0.5) * 0.6 + Math.cos(t * Math.PI * 5.0 + 0.7) * 0.4);

    const btcReturnPct =
      i === 0
        ? 0
        : i === spec.pointCount - 1
          ? spec.btcTotalReturnPct
          : Number((spec.btcTotalReturnPct * easedProgress + spec.btcWaveAmp * btcWave).toFixed(2));
    const spyReturnPct =
      i === 0
        ? 0
        : i === spec.pointCount - 1
          ? spec.spyTotalReturnPct
          : Number(
              (spec.spyTotalReturnPct * easedProgress + spec.btcWaveAmp * 0.38 * spyWave).toFixed(2)
            );
    const qqqReturnPct =
      i === 0
        ? 0
        : i === spec.pointCount - 1
          ? spec.qqqTotalReturnPct
          : Number(
              (spec.qqqTotalReturnPct * easedProgress + spec.btcWaveAmp * 0.52 * qqqWave).toFixed(2)
            );
    const gldReturnPct =
      i === 0
        ? 0
        : i === spec.pointCount - 1
          ? spec.gldTotalReturnPct
          : Number(
              (spec.gldTotalReturnPct * easedProgress + spec.btcWaveAmp * 0.3 * gldWave).toFixed(2)
            );

    rawSeries.push({
      timestamp,
      valueUsd: Number(Math.max(1, stepValueUsd).toFixed(2)),
      btcReturnPct,
      benchmarkReturns: {
        BTC: btcReturnPct,
        SPY: spyReturnPct,
        QQQ: qqqReturnPct,
        GLD: gldReturnPct,
      },
    });
  }

  const baseStartValue = rawSeries[0]?.valueUsd || Math.max(1, totalValueUsd);
  const points: PortfolioAnalyticsPoint[] = rawSeries.map((pt, idx) => ({
    timestamp: pt.timestamp,
    portfolioValueUsd: pt.valueUsd,
    portfolioReturnPct:
      idx === 0
        ? 0
        : Number((((pt.valueUsd - baseStartValue) / baseStartValue) * 100).toFixed(2)),
    btcReturnPct: pt.btcReturnPct,
    benchmarkReturns: pt.benchmarkReturns,
  }));

  const riskMetrics = computePortfolioRiskMetrics({
    points,
    ytdReturnPct: 31.42,
    riskFreeRatePct: DEFAULT_RISK_FREE_RATE_PCT,
    availableBenchmarks: { BTC: true, SPY: true, QQQ: true, GLD: true },
  });

  return {
    range,
    valuationMode: 'dated',
    fxRatesToUsd,
    points,
    assetMetrics,
    portfolioChange24hUsd,
    portfolioChange24hPct,
    riskMetrics,
    warnings: [],
    generatedAt: nowMs,
  };
}

const DEMO_EXTRA_REFERENCE_PRICES: Record<
  string,
  { price: number; name: string; exchange: string; assetType: 'crypto' | 'stock'; marketCap: number; volume24h: number }
> = {
  SPY: {
    price: 598.42,
    name: 'SPDR S&P 500 ETF Trust',
    exchange: 'NYSEARCA',
    assetType: 'stock',
    marketCap: 615_000_000_000,
    volume24h: 48_200_000,
  },
  QQQ: {
    price: 518.65,
    name: 'Invesco QQQ Trust',
    exchange: 'NASDAQ',
    assetType: 'stock',
    marketCap: 312_000_000_000,
    volume24h: 34_600_000,
  },
  GLD: {
    price: 246.18,
    name: 'SPDR Gold Shares',
    exchange: 'NYSEARCA',
    assetType: 'stock',
    marketCap: 74_500_000_000,
    volume24h: 6_850_000,
  },
};

const DEMO_INTERVAL_MS: Record<TimeframeInterval, number> = {
  '1m': 60 * 1000,
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '1h': HOUR_MS,
  '4h': 4 * HOUR_MS,
  '1d': DAY_MS,
  '1w': 7 * DAY_MS,
  '1M': 30 * DAY_MS,
};

function hashDemoSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getDemoSpotPrice(symbol: string): {
  price: number;
  precision: number;
  baseVolume: number;
  assetType: 'crypto' | 'stock';
  name: string;
  exchange: string;
  marketCap: number;
} {
  const upper = symbol.trim().toUpperCase();
  const seed = DEMO_SEED_ASSETS.find((a) => a.symbol === upper);
  if (seed) {
    const isCrypto = seed.assetType === 'crypto';
    const precision = seed.price >= 100 ? 2 : seed.price >= 1 ? 2 : 4;
    const marketCapMap: Record<string, number> = {
      BTCUSDT: 1_910_000_000_000,
      ETHUSDT: 419_000_000_000,
      SOLUSDT: 103_000_000_000,
      LINKUSDT: 12_600_000_000,
      NVDA: 3_470_000_000_000,
      MSFT: 3_310_000_000_000,
      AAPL: 3_540_000_000_000,
    };
    const volMap: Record<string, number> = {
      BTCUSDT: 38_400,
      ETHUSDT: 412_000,
      SOLUSDT: 3_850_000,
      LINKUSDT: 14_200_000,
      NVDA: 42_500_000,
      MSFT: 19_800_000,
      AAPL: 47_300_000,
    };
    return {
      price: seed.price,
      precision,
      baseVolume: volMap[upper] ?? (isCrypto ? 250_000 : 12_000_000),
      assetType: seed.assetType,
      name: createDemoStockMeta()[upper]?.name ?? upper.replace(/USDT$/, ''),
      exchange: createDemoStockMeta()[upper]?.exchange ?? (isCrypto ? 'Binance' : 'NASDAQ'),
      marketCap: marketCapMap[upper] ?? seed.price * 100_000_000,
    };
  }
  const extra = DEMO_EXTRA_REFERENCE_PRICES[upper];
  if (extra) {
    return {
      price: extra.price,
      precision: 2,
      baseVolume: extra.volume24h,
      assetType: extra.assetType,
      name: extra.name,
      exchange: extra.exchange,
      marketCap: extra.marketCap,
    };
  }
  const h = hashDemoSeed(upper);
  const price = Number((25 + (h % 450) + ((h >>> 8) % 99) / 100).toFixed(2));
  return {
    price,
    precision: 2,
    baseVolume: 500_000 + (h % 2_000_000),
    assetType: upper.endsWith('USDT') ? 'crypto' : 'stock',
    name: upper,
    exchange: upper.endsWith('USDT') ? 'Binance' : 'NASDAQ',
    marketCap: price * 250_000_000,
  };
}

const DEMO_CRYPTO_NAMES: Record<string, string> = {
  BTCUSDT: 'Bitcoin',
  ETHUSDT: 'Ethereum',
  SOLUSDT: 'Solana',
  LINKUSDT: 'Chainlink',
};

export function createDemoPairs(): MarketPair[] {
  return DEMO_SEED_ASSETS.filter((a) => a.assetType === 'crypto').map((a) => ({
    symbol: a.symbol,
    base: a.symbol.replace(/USDT$/, ''),
    quote: 'USDT',
    pricePrecision: a.price >= 100 ? 2 : 3,
    volumePrecision: a.price >= 1000 ? 3 : 2,
    assetType: 'crypto',
    source: 'binance',
    name: DEMO_CRYPTO_NAMES[a.symbol] ?? a.symbol.replace(/USDT$/, ''),
    exchange: 'Binance',
    currency: 'USD',
  }));
}

export function searchDemoStocks(query: string): StockSearchResult[] {
  const q = query.trim().toUpperCase();
  const baseMap: Record<string, StockSearchResult> = {
    ...createDemoStockMeta(),
    SPY: {
      symbol: 'SPY',
      name: 'SPDR S&P 500 ETF Trust',
      exchange: 'NYSE ARCA',
      quoteType: 'ETF',
      assetType: 'stock',
    },
    QQQ: {
      symbol: 'QQQ',
      name: 'Invesco QQQ Trust',
      exchange: 'NASDAQ',
      quoteType: 'ETF',
      assetType: 'stock',
    },
    GLD: {
      symbol: 'GLD',
      name: 'SPDR Gold Shares',
      exchange: 'NYSE ARCA',
      quoteType: 'ETF',
      assetType: 'stock',
    },
  };
  const all = Object.values(baseMap);
  if (!q) return all;
  return all.filter(
    (item) =>
      item.symbol.toUpperCase().includes(q) || item.name.toUpperCase().includes(q)
  );
}

/**
 * Generates deterministic, realistic OHLCV candles for static/offline Demo Mode
 * ending right at the symbol's demo spot price so charts, drawings, trade markers,
 * alerts, and compare overlays stay visually consistent with zero `/api/*` calls.
 */
export function buildDemoCandles(
  symbol: string,
  interval: TimeframeInterval,
  count = 220,
  nowMs = Date.now()
): { bars: OhlcBar[]; pricePrecision: number; volumePrecision: number } {
  const parsedRatio = parseRatioSymbol(symbol);
  if (parsedRatio) {
    const legA = buildDemoCandles(parsedRatio.numerator, interval, count, nowMs);
    const legB = buildDemoCandles(parsedRatio.denominator, interval, count, nowMs);
    const len = Math.min(legA.bars.length, legB.bars.length);
    const bars: OhlcBar[] = [];
    for (let i = 0; i < len; i++) {
      const a = legA.bars[i];
      const b = legB.bars[i];
      const denomClose = Math.max(1e-9, b.close);
      const denomOpen = Math.max(1e-9, b.open);
      const o = a.open / denomOpen;
      const c = a.close / denomClose;
      const hi = Math.max(o, c, a.high / Math.max(1e-9, b.low));
      const lo = Math.min(o, c, a.low / Math.max(1e-9, b.high));
      bars.push({
        timestamp: a.timestamp,
        open: Number(o.toFixed(4)),
        high: Number(hi.toFixed(4)),
        low: Number(lo.toFixed(4)),
        close: Number(c.toFixed(4)),
        volume: 0,
      });
    }
    const lastClose = bars[bars.length - 1]?.close ?? 1;
    const pricePrecision = lastClose >= 100 ? 2 : lastClose >= 1 ? 4 : 6;
    return { bars, pricePrecision, volumePrecision: 2 };
  }

  const meta = getDemoSpotPrice(symbol);
  const stepMs = DEMO_INTERVAL_MS[interval] ?? DAY_MS;
  const alignedEnd = Math.floor(nowMs / stepMs) * stepMs;
  const safeCount = Math.max(30, Math.min(1200, Math.trunc(count)));
  const seed = hashDemoSeed(`${symbol.trim().toUpperCase()}::${interval}`);

  // Scale per-bar volatility realistically by timeframe & asset class
  const baseVolPct =
    meta.assetType === 'crypto'
      ? interval === '1m'
        ? 0.0025
        : interval === '5m'
          ? 0.0045
          : interval === '15m'
            ? 0.007
            : interval === '1h'
              ? 0.011
              : interval === '4h'
                ? 0.018
                : interval === '1d'
                  ? 0.028
                  : interval === '1w'
                    ? 0.052
                    : 0.085
      : interval === '1m'
        ? 0.0012
        : interval === '5m'
          ? 0.0022
          : interval === '15m'
            ? 0.0035
            : interval === '1h'
              ? 0.0055
              : interval === '4h'
                ? 0.009
                : interval === '1d'
                  ? 0.015
                  : interval === '1w'
                    ? 0.028
                    : 0.048;

  // Deterministic pseudo-random walk ending cleanly at meta.price
  let state = seed || 1337;
  const nextRand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  const rawCloses: number[] = new Array(safeCount);
  let level = 1;
  const phase = (seed % 360) * (Math.PI / 180);
  for (let i = 0; i < safeCount; i++) {
    const progress = i / Math.max(1, safeCount - 1);
    const wave =
      Math.sin(progress * Math.PI * 3.5 + phase) * 0.35 +
      Math.cos(progress * Math.PI * 8.2 + phase * 0.5) * 0.15;
    const noise = (nextRand() - 0.485) * 2;
    const stepReturn = (noise * 0.68 + wave * 0.12 + 0.045) * baseVolPct;
    level = Math.max(0.25, level * (1 + stepReturn));
    rawCloses[i] = level;
  }

  const finalScale = meta.price / Math.max(1e-9, rawCloses[safeCount - 1]);
  const factor = Math.pow(10, meta.precision);
  const roundPrice = (v: number) => Math.round(v * factor) / factor;

  const bars: OhlcBar[] = [];
  let prevClose = roundPrice(rawCloses[0] * finalScale * (1 - baseVolPct * 0.3));
  for (let i = 0; i < safeCount; i++) {
    const timestamp = alignedEnd - (safeCount - 1 - i) * stepMs;
    const close = i === safeCount - 1 ? meta.price : roundPrice(rawCloses[i] * finalScale);
    const open = i === 0 ? prevClose : prevClose;
    const wickUp = Math.abs(nextRand()) * baseVolPct * 0.65 * Math.max(open, close);
    const wickDown = Math.abs(nextRand()) * baseVolPct * 0.65 * Math.min(open, close);
    const high = roundPrice(Math.max(open, close) + wickUp);
    const low = roundPrice(Math.max(1e-6, Math.min(open, close) - wickDown));
    const volScale = 0.55 + nextRand() * 1.15 + (Math.abs(close - open) / Math.max(1e-9, open)) * 12;
    const volume = Number((meta.baseVolume * (stepMs / DAY_MS) * volScale).toFixed(2));
    bars.push({ timestamp, open, high, low, close, volume: Math.max(1, volume) });
    prevClose = close;
  }

  return {
    bars,
    pricePrecision: meta.precision,
    volumePrecision: meta.assetType === 'stock' ? 0 : 3,
  };
}

export function buildDemoDailyHistory(
  symbol: string,
  nowMs = Date.now()
): OhlcBar[] {
  return buildDemoCandles(symbol, '1d', 900, nowMs).bars;
}

export function buildDemoTickerStats(symbol: string, nowMs = Date.now()): {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  volume24h: number;
  dollarVolume24h: number;
  volumeIsShares: boolean;
  marketCap: number;
  fdv: number | null;
  volumeToMarketCap: number;
  updatedAt: number;
} {
  const upper = symbol.trim().toUpperCase();
  const meta = getDemoSpotPrice(upper);
  const dollarVolume24h = meta.baseVolume * meta.price;
  return {
    symbol: upper,
    name: meta.name,
    exchange: meta.exchange,
    currency: 'USD',
    volume24h: meta.baseVolume,
    dollarVolume24h,
    volumeIsShares: meta.assetType === 'stock',
    marketCap: meta.marketCap,
    fdv: meta.assetType === 'crypto' ? Math.round(meta.marketCap * 1.08) : null,
    volumeToMarketCap: meta.marketCap > 0 ? Number((dollarVolume24h / meta.marketCap).toFixed(4)) : 0,
    updatedAt: nowMs,
  };
}

