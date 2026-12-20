import { fetchJsonWithTimeout } from './spotChecks.ts';
import {
  BINANCE_BASE_URL,
  YAHOO_CHART_BASE_URL,
  normalizeBinanceKlineRows,
  type MarketDataService,
  type StockQuoteRecord,
  type TickerSnapshot,
} from './marketData.ts';
import type {
  MacroStripChangeUnit,
  MacroStripDisplayFormat,
  MacroStripItem,
  MacroStripItemId,
  MacroStripResponse,
} from '../src/types/trading.ts';

export const MACRO_STRIP_CACHE_TTL_MS = 60_000;
const SPARKLINE_MAX_POINTS = 24;

export interface MacroTickerDefinition {
  id: MacroStripItemId;
  label: string;
  name: string;
  chartSymbol: string | null;
  upstreamSymbol: string;
  source: 'binance' | 'yahoo';
  displayFormat: MacroStripDisplayFormat;
  changeUnit: MacroStripChangeUnit;
}

export const MACRO_TICKER_DEFINITIONS: readonly MacroTickerDefinition[] = [
  {
    id: 'BTC',
    label: 'BTC/USD',
    name: 'Bitcoin Spot',
    chartSymbol: 'BTCUSDT',
    upstreamSymbol: 'BTCUSDT',
    source: 'binance',
    displayFormat: 'price',
    changeUnit: 'pct',
  },
  {
    id: 'SPY',
    label: 'SPY',
    name: 'SPDR S&P 500 ETF',
    chartSymbol: 'SPY',
    upstreamSymbol: 'SPY',
    source: 'yahoo',
    displayFormat: 'price',
    changeUnit: 'pct',
  },
  {
    id: 'QQQ',
    label: 'QQQ',
    name: 'Invesco QQQ Trust',
    chartSymbol: 'QQQ',
    upstreamSymbol: 'QQQ',
    source: 'yahoo',
    displayFormat: 'price',
    changeUnit: 'pct',
  },
  {
    id: 'GLD',
    label: 'GLD',
    name: 'SPDR Gold Shares',
    chartSymbol: 'GLD',
    upstreamSymbol: 'GLD',
    source: 'yahoo',
    displayFormat: 'price',
    changeUnit: 'pct',
  },
  {
    id: 'DXY',
    label: 'DXY',
    name: 'US Dollar Index',
    chartSymbol: null,
    upstreamSymbol: 'DX-Y.NYB',
    source: 'yahoo',
    displayFormat: 'index',
    changeUnit: 'pct',
  },
  {
    id: 'US10Y',
    label: '10Y Yield',
    name: 'US 10-Year Treasury Yield',
    chartSymbol: null,
    upstreamSymbol: '^TNX',
    source: 'yahoo',
    displayFormat: 'yield',
    changeUnit: 'bps',
  },
] as const;

interface YahooChartSparklinePayload {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        gmtoffset?: number;
        regularMarketTime?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
        }>;
      };
    }>;
  };
}

export type MacroStripMarketDataDeps = Pick<
  MarketDataService,
  'getBinanceTradingDaySnapshots' | 'fetchYahooStockQuote' | 'fetchYahooJson'
>;

export interface MacroStripServiceOptions {
  marketData: MacroStripMarketDataDeps;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  cacheTtlMs?: number;
}

function roundTo(value: number, decimals: number): number {
  const rounded = Number(value.toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Downsamples or slices a close series cleanly to at most maxPoints while preserving the final value.
 */
export function buildSparklineSeries(closes: number[], maxPoints = SPARKLINE_MAX_POINTS): number[] {
  const valid = closes.filter((c) => typeof c === 'number' && Number.isFinite(c) && c > 0);
  if (valid.length <= maxPoints) {
    return valid.map((v) => roundTo(v, 4));
  }
  const sliced = valid.slice(valid.length - maxPoints);
  return sliced.map((v) => roundTo(v, 4));
}

/**
 * Derives the prior trading session's closing price from Yahoo intraday bars
 * grouped by exchange-local trading day (never blindly using range=5d chartPreviousClose).
 */
export function extractPriorTradingDayClose(
  timestampsSec: number[] | undefined,
  closes: Array<number | null> | undefined,
  gmtOffsetSec = 0
): number | null {
  if (!Array.isArray(timestampsSec) || !Array.isArray(closes)) return null;
  const len = Math.min(timestampsSec.length, closes.length);
  const validBars: Array<{ dayKey: number; close: number }> = [];

  for (let i = 0; i < len; i++) {
    const ts = timestampsSec[i];
    const close = closes[i];
    if (
      typeof ts === 'number' &&
      Number.isFinite(ts) &&
      typeof close === 'number' &&
      Number.isFinite(close) &&
      close > 0
    ) {
      const dayKey = Math.floor((ts + gmtOffsetSec) / 86_400);
      validBars.push({ dayKey, close });
    }
  }

  if (validBars.length < 2) return null;
  const latestDayKey = validBars[validBars.length - 1].dayKey;

  for (let i = validBars.length - 2; i >= 0; i--) {
    if (validBars[i].dayKey < latestDayKey) {
      return validBars[i].close;
    }
  }
  return null;
}

/**
 * Normalizes Yahoo ^TNX scale if an upstream feed ever returns 10x yield (e.g., 43.2 instead of 4.32).
 * Modern Yahoo Finance returns ^TNX directly in percent (e.g., 4.32 = 4.32%).
 */
export function normalizeTreasuryYieldValue(rawValue: number): number {
  if (!Number.isFinite(rawValue) || rawValue <= 0) return rawValue;
  return rawValue > 25 ? rawValue / 10 : rawValue;
}

function makeUnavailableItem(def: MacroTickerDefinition): MacroStripItem {
  return {
    id: def.id,
    label: def.label,
    name: def.name,
    chartSymbol: def.chartSymbol,
    upstreamSymbol: def.upstreamSymbol,
    displayFormat: def.displayFormat,
    changeUnit: def.changeUnit,
    price: null,
    previousClose: null,
    changePct: null,
    changeBps: null,
    sparkline: [],
    status: 'unavailable',
    updatedAt: null,
  };
}

export function createMacroStripService(options: MacroStripServiceOptions) {
  const {
    marketData,
    fetchImpl = fetch,
    nowMs = () => Date.now(),
    cacheTtlMs = MACRO_STRIP_CACHE_TTL_MS,
  } = options;

  let cachedResponse: MacroStripResponse | null = null;
  let cachedAt = 0;
  const lastGoodById = new Map<MacroStripItemId, MacroStripItem>();
  let inflightRefresh: Promise<MacroStripResponse> | null = null;

  async function fetchBtcMacroItem(def: MacroTickerDefinition, now: number): Promise<MacroStripItem> {
    const klineUrl = new URL(`${BINANCE_BASE_URL}/klines`);
    klineUrl.searchParams.set('symbol', def.upstreamSymbol);
    klineUrl.searchParams.set('interval', '1h');
    klineUrl.searchParams.set('limit', String(SPARKLINE_MAX_POINTS + 1));

    const [snapshotResult, klineResult] = await Promise.allSettled([
      marketData.getBinanceTradingDaySnapshots([def.upstreamSymbol]),
      fetchJsonWithTimeout(klineUrl.toString(), 8000, 'application/json', fetchImpl),
    ]);

    let snapshot: TickerSnapshot | undefined;
    if (snapshotResult.status === 'fulfilled') {
      snapshot = snapshotResult.value.get(def.upstreamSymbol);
    }

    let sparkline: number[] = [];
    let klineLastClose: number | null = null;
    let klineFirstClose: number | null = null;

    if (
      klineResult.status === 'fulfilled' &&
      klineResult.value.status === 200 &&
      Array.isArray(klineResult.value.data)
    ) {
      const bars = normalizeBinanceKlineRows(klineResult.value.data);
      const closes = bars.map((b) => b.close);
      sparkline = buildSparklineSeries(closes, SPARKLINE_MAX_POINTS);
      if (closes.length > 0) {
        klineLastClose = closes[closes.length - 1];
        klineFirstClose = closes[0];
      }
    }

    const price =
      snapshot && Number.isFinite(snapshot.price) && snapshot.price > 0
        ? snapshot.price
        : klineLastClose;

    if (price === null || !Number.isFinite(price) || price <= 0) {
      throw new Error('BTC macro quote unavailable');
    }

    let previousClose: number | null = null;
    let changePct: number | null = null;

    if (snapshot && Number.isFinite(snapshot.change24h)) {
      changePct = roundTo(snapshot.change24h, 2);
      if (snapshot.utcDayOpen && Number.isFinite(snapshot.utcDayOpen) && snapshot.utcDayOpen > 0) {
        previousClose = snapshot.utcDayOpen;
      } else {
        const denom = 1 + snapshot.change24h / 100;
        previousClose = denom > 0.01 ? roundTo(price / denom, 4) : null;
      }
    } else if (klineFirstClose && klineFirstClose > 0) {
      previousClose = klineFirstClose;
      changePct = roundTo(((price - klineFirstClose) / klineFirstClose) * 100, 2);
    }

    return {
      id: def.id,
      label: def.label,
      name: def.name,
      chartSymbol: def.chartSymbol,
      upstreamSymbol: def.upstreamSymbol,
      displayFormat: def.displayFormat,
      changeUnit: def.changeUnit,
      price: roundTo(price, 2),
      previousClose: previousClose !== null ? roundTo(previousClose, 2) : null,
      changePct,
      changeBps: null,
      sparkline,
      status: 'ok',
      updatedAt: now,
    };
  }

  async function fetchYahooMacroItem(
    def: MacroTickerDefinition,
    now: number
  ): Promise<MacroStripItem> {
    const sparklineUrl = `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(def.upstreamSymbol)}?interval=1h&range=5d&includePrePost=false`;

    // Fetch authoritative 1-session daily quote via marketData (uses interval=1d&range=5d -> yesterday's close)
    // alongside 1h/5d intraday bars for the sparkline.
    const [quoteResult, chartResult] = await Promise.allSettled([
      marketData.fetchYahooStockQuote(def.upstreamSymbol),
      marketData.fetchYahooJson(sparklineUrl, 8000),
    ]);

    const quote: StockQuoteRecord | null =
      quoteResult.status === 'fulfilled' ? quoteResult.value : null;

    let chartMeta: NonNullable<NonNullable<YahooChartSparklinePayload['chart']>['result']>[0]['meta'];
    let sparkline: number[] = [];
    let chartLastClose: number | null = null;
    let derivedPriorDayClose: number | null = null;

    if (
      chartResult.status === 'fulfilled' &&
      chartResult.value.status === 200 &&
      chartResult.value.data &&
      typeof chartResult.value.data === 'object'
    ) {
      const payload = chartResult.value.data as YahooChartSparklinePayload;
      const first = payload.chart?.result?.[0];
      chartMeta = first?.meta;
      const rawCloses = first?.indicators?.quote?.[0]?.close ?? [];
      const validCloses = rawCloses.filter(
        (c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0
      );
      const normalizedCloses =
        def.id === 'US10Y' ? validCloses.map(normalizeTreasuryYieldValue) : validCloses;
      sparkline = buildSparklineSeries(normalizedCloses, SPARKLINE_MAX_POINTS);
      if (normalizedCloses.length > 0) {
        chartLastClose = normalizedCloses[normalizedCloses.length - 1];
      }
      const gmtOffset =
        typeof chartMeta?.gmtoffset === 'number' && Number.isFinite(chartMeta.gmtoffset)
          ? chartMeta.gmtoffset
          : 0;
      const rawPriorClose = extractPriorTradingDayClose(first?.timestamp, rawCloses, gmtOffset);
      derivedPriorDayClose =
        rawPriorClose !== null
          ? def.id === 'US10Y'
            ? normalizeTreasuryYieldValue(rawPriorClose)
            : rawPriorClose
          : null;
    }

    const rawPrice =
      quote && Number.isFinite(quote.price) && quote.price > 0
        ? quote.price
        : typeof chartMeta?.regularMarketPrice === 'number' &&
            Number.isFinite(chartMeta.regularMarketPrice) &&
            chartMeta.regularMarketPrice > 0
          ? chartMeta.regularMarketPrice
          : chartLastClose;

    if (rawPrice === null || !Number.isFinite(rawPrice) || rawPrice <= 0) {
      throw new Error(`Yahoo macro quote unavailable for ${def.upstreamSymbol}`);
    }

    const price = def.id === 'US10Y' ? normalizeTreasuryYieldValue(rawPrice) : rawPrice;

    // Authoritative 1-session previousClose: prefer marketData daily quote's previousClose,
    // then intraday exchange-day grouped prior close, then explicit meta.previousClose.
    // Never blindly use range=5d meta.chartPreviousClose (which reflects 5 sessions ago).
    let previousClose: number | null = null;
    if (quote && Number.isFinite(quote.previousClose) && quote.previousClose > 0) {
      previousClose =
        def.id === 'US10Y'
          ? normalizeTreasuryYieldValue(quote.previousClose)
          : quote.previousClose;
    } else if (derivedPriorDayClose !== null && derivedPriorDayClose > 0) {
      previousClose = derivedPriorDayClose;
    } else if (
      typeof chartMeta?.previousClose === 'number' &&
      Number.isFinite(chartMeta.previousClose) &&
      chartMeta.previousClose > 0
    ) {
      previousClose =
        def.id === 'US10Y'
          ? normalizeTreasuryYieldValue(chartMeta.previousClose)
          : chartMeta.previousClose;
    }

    const changePct =
      previousClose !== null && previousClose > 0
        ? roundTo(((price - previousClose) / previousClose) * 100, 2)
        : null;

    const changeBps =
      def.changeUnit === 'bps' && previousClose !== null && previousClose > 0
        ? roundTo((price - previousClose) * 100, 1)
        : null;

    const precision = def.displayFormat === 'yield' ? 3 : 2;

    return {
      id: def.id,
      label: def.label,
      name: def.name,
      chartSymbol: def.chartSymbol,
      upstreamSymbol: def.upstreamSymbol,
      displayFormat: def.displayFormat,
      changeUnit: def.changeUnit,
      price: roundTo(price, precision),
      previousClose: previousClose !== null ? roundTo(previousClose, precision) : null,
      changePct,
      changeBps,
      sparkline,
      status: 'ok',
      updatedAt: now,
    };
  }

  async function refreshStrip(): Promise<MacroStripResponse> {
    const now = nowMs();
    const settled = await Promise.allSettled(
      MACRO_TICKER_DEFINITIONS.map((def) =>
        def.source === 'binance'
          ? fetchBtcMacroItem(def, now)
          : fetchYahooMacroItem(def, now)
      )
    );

    let partial = false;
    const items: MacroStripItem[] = MACRO_TICKER_DEFINITIONS.map((def, idx) => {
      const outcome = settled[idx];
      if (outcome.status === 'fulfilled') {
        lastGoodById.set(def.id, outcome.value);
        return outcome.value;
      }

      partial = true;
      const fallback = lastGoodById.get(def.id);
      if (fallback) {
        return {
          ...fallback,
          status: 'stale',
        };
      }
      return makeUnavailableItem(def);
    });

    const response: MacroStripResponse = {
      items,
      generatedAt: now,
      cached: false,
      partial,
    };

    const hasAnyGood = items.some((item) => item.status !== 'unavailable');
    if (hasAnyGood) {
      cachedResponse = response;
      cachedAt = now;
    }

    return response;
  }

  async function getMacroStrip(): Promise<MacroStripResponse> {
    const now = nowMs();
    if (cachedResponse && now - cachedAt < cacheTtlMs) {
      return {
        ...cachedResponse,
        cached: true,
      };
    }

    if (inflightRefresh) {
      return inflightRefresh;
    }

    inflightRefresh = refreshStrip().finally(() => {
      inflightRefresh = null;
    });

    return inflightRefresh;
  }

  return {
    getMacroStrip,
  };
}

export type MacroStripService = ReturnType<typeof createMacroStripService>;
