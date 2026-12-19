import {
  ALERT_OUTLIER_DEVIATION_THRESHOLD,
  ALERT_SPOT_REJECTION_COOLDOWN_MS,
  computeRelativePriceDeviation,
  isLivePricePlausibleForBars,
  needsFreshSpotConfirmation,
  resolveServerAlertSource,
  validateConfirmedSpotTrigger,
  verifyUpstreamSpotSymbolMatch,
  type CronAlertCondition,
  type CronAlertSource,
  type CronAlertTriggerOn,
  type CronAlertType,
  type EmaBarPoint,
} from '../src/utils/cronAlerts.ts';
import { parseRatioSymbol } from '../src/utils/ratio.ts';

export type SpotCheckDecision = ReturnType<typeof needsFreshSpotConfirmation>;
export type SpotTriggerValidation = ReturnType<typeof validateConfirmedSpotTrigger>;

export type DexSpotNetwork =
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

export interface FreshSingleSymbolSpotResult {
  price: number;
  upstreamSymbol: string;
  source: CronAlertSource;
  venueFallback?: string;
}

export interface KrakenPairMetaLookup {
  upstreamKey: string;
  symbol: string;
}

export interface SpotCheckEndpoints {
  binanceBaseUrl: string;
  binanceUsBaseUrl: string;
  okxBaseUrl: string;
  krakenBaseUrl: string;
  kucoinBaseUrl: string;
  dexscreenerBaseUrl: string;
  geckoterminalBaseUrl: string;
  yahooChartBaseUrl: string;
  yahooUserAgent: string;
}

export interface FetchSingleSymbolSpotOptions {
  fetchImpl?: typeof fetch;
  resolveKrakenPairMeta?: (pairId: string) => Promise<KrakenPairMetaLookup | null>;
  endpoints?: Partial<SpotCheckEndpoints>;
}

export interface SpotRejectionCooldownTracker {
  isInCooldown(alertId: string, nowMs?: number): boolean;
  markRejected(alertId: string, nowMs?: number): void;
  size(): number;
}

export interface SpotConfirmationRequest {
  symbol: string;
  alertType: CronAlertType;
  condition: CronAlertCondition;
  targetPrice: number;
  candidatePrice: number;
  lastValidPrice: number | null;
  requireWhenHistoryMissing: boolean;
  withinPct?: number;
  emaTriggerOn?: CronAlertTriggerOn;
  threshold?: number;
  fetchSpotPrice: (symbol: string) => Promise<FreshSingleSymbolSpotResult | null>;
}

export interface SpotConfirmationResult {
  required: boolean;
  confirmed: boolean;
  effectivePrice: number;
  spotDecision: SpotCheckDecision;
  freshSpot: FreshSingleSymbolSpotResult | null;
  validation: SpotTriggerValidation | null;
}

export interface EmaLivePricePlausibilityInput {
  symbol: string;
  bars: ReadonlyArray<EmaBarPoint>;
  livePrice?: number;
  previousObservedPrice?: number;
  threshold?: number;
  spotDisagreementTolerance?: number;
  getSpotPrice: (symbol: string) => Promise<FreshSingleSymbolSpotResult | null>;
}

export interface EmaLivePricePlausibilityResult {
  effectiveLivePrice: number | undefined;
  effectivePrevPrice: number | undefined;
  droppedLivePrice: boolean;
  rawLivePrice: number | undefined;
  lastBarClose: number | null;
  confirmedSpotPrice: number | null;
}

export const BINANCE_US_BASE_URL = 'https://api.binance.us/api/v3';
export const MAX_SPOT_COOLDOWN_ENTRIES = 500;
export const EMA_SPOT_DISAGREEMENT_TOLERANCE = 0.05;

export const DEFAULT_SPOT_CHECK_ENDPOINTS: SpotCheckEndpoints = {
  binanceBaseUrl: 'https://data-api.binance.vision/api/v3',
  binanceUsBaseUrl: BINANCE_US_BASE_URL,
  okxBaseUrl: 'https://www.okx.com/api/v5',
  krakenBaseUrl: 'https://api.kraken.com/0/public',
  kucoinBaseUrl: 'https://api.kucoin.com/api/v1',
  dexscreenerBaseUrl: 'https://api.dexscreener.com/latest/dex',
  geckoterminalBaseUrl: 'https://api.geckoterminal.com/api/v2',
  yahooChartBaseUrl: 'https://query1.finance.yahoo.com/v8/finance/chart',
  yahooUserAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

export const BINANCE_SYMBOL_REGEX = /^[A-Z0-9]{1,16}(USDT|USDC|EUR)$/;
export const KRAKEN_SYMBOL_REGEX = /^KRAKEN:([A-Z0-9]{1,20}-(USD|USDT|USDC|EUR))$/;
export const KUCOIN_SYMBOL_REGEX = /^KUCOIN:([A-Z0-9]{1,20}-(USDT|USDC|EUR))$/;
export const OKX_SYMBOL_REGEX = /^OKX:([A-Z0-9]{1,20}-(USDT|USDC|EUR))$/;
export const DEX_SYMBOL_REGEX =
  /^DEX:(solana|eth|base|arbitrum|bsc|polygon|avax|optimism|sui|ton):([A-Z0-9]{1,16}):([a-zA-Z0-9]{20,66})$/;
export const TRADINGVIEW_FUTURES_REGEX = /^([A-Z0-9]{1,10})1!$/;

export const DEX_SPOT_NETWORK_SLUGS: Record<DexSpotNetwork, { gtSlug: string; dsChain: string }> = {
  solana: { gtSlug: 'solana', dsChain: 'solana' },
  eth: { gtSlug: 'eth', dsChain: 'ethereum' },
  base: { gtSlug: 'base', dsChain: 'base' },
  arbitrum: { gtSlug: 'arbitrum', dsChain: 'arbitrum' },
  bsc: { gtSlug: 'bsc', dsChain: 'bsc' },
  polygon: { gtSlug: 'polygon_pos', dsChain: 'polygon' },
  avax: { gtSlug: 'avax', dsChain: 'avalanche' },
  optimism: { gtSlug: 'optimism', dsChain: 'optimism' },
  sui: { gtSlug: 'sui-network', dsChain: 'sui' },
  ton: { gtSlug: 'ton', dsChain: 'ton' },
};

export function toYahooFinanceSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  const tvMatch = TRADINGVIEW_FUTURES_REGEX.exec(upper);
  if (tvMatch) {
    return `${tvMatch[1]}=F`;
  }
  return upper;
}

export function normalizeBinanceSymbolServer(raw: string): string | null {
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

export function splitBinanceCompactPair(compact: string): { base: string; quote: string } | null {
  for (const quote of ['USDT', 'USDC', 'FDUSD', 'BUSD', 'EUR', 'USD'] as const) {
    if (compact.endsWith(quote) && compact.length > quote.length) {
      return { base: compact.slice(0, -quote.length), quote };
    }
  }
  return null;
}

export async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 10000,
  acceptHeader = 'application/json',
  fetchImpl: typeof fetch = fetch
): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: acceptHeader, 'User-Agent': 'VinnieView/2.0' },
    });
    const data = await response.json().catch(() => null);
    return { status: response.status, data };
  } finally {
    clearTimeout(timeout);
  }
}

export function createSpotRejectionCooldownTracker(options?: {
  maxEntries?: number;
  cooldownMs?: number;
}): SpotRejectionCooldownTracker {
  const maxEntries = options?.maxEntries ?? MAX_SPOT_COOLDOWN_ENTRIES;
  const cooldownMs = options?.cooldownMs ?? ALERT_SPOT_REJECTION_COOLDOWN_MS;
  const entries = new Map<string, number>();

  return {
    isInCooldown(alertId: string, nowMs = Date.now()): boolean {
      const expiresAt = entries.get(alertId);
      if (expiresAt === undefined) return false;
      if (expiresAt <= nowMs) {
        entries.delete(alertId);
        return false;
      }
      return true;
    },
    markRejected(alertId: string, nowMs = Date.now()): void {
      if (entries.size >= maxEntries) {
        for (const [key, exp] of entries.entries()) {
          if (exp <= nowMs || entries.size >= maxEntries) {
            entries.delete(key);
          }
          if (entries.size < maxEntries) break;
        }
      }
      entries.set(alertId, nowMs + cooldownMs);
    },
    size(): number {
      return entries.size;
    },
  };
}

export function createMemoizedSpotFetcher(
  fetchSpot: (symbol: string) => Promise<FreshSingleSymbolSpotResult | null>
): (symbol: string) => Promise<FreshSingleSymbolSpotResult | null> {
  const memo = new Map<string, FreshSingleSymbolSpotResult | null>();
  return async (symbol: string): Promise<FreshSingleSymbolSpotResult | null> => {
    if (memo.has(symbol)) {
      return memo.get(symbol) ?? null;
    }
    const spot = await fetchSpot(symbol);
    memo.set(symbol, spot);
    return spot;
  };
}

/**
 * Fetches an uncached, single-symbol live spot price directly from the alert's authoritative venue
 * (bypassing bulk snapshot caches) and verifies the returned upstream ticker matches the requested symbol.
 * Returns null on any network/upstream error or symbol mismatch so callers fail closed.
 */
export async function fetchFreshSingleSymbolSpotPrice(
  symbol: string,
  depth = 0,
  options?: FetchSingleSymbolSpotOptions
): Promise<FreshSingleSymbolSpotResult | null> {
  if (!symbol || depth > 2) return null;
  const source = resolveServerAlertSource(symbol);
  const fetchFn = options?.fetchImpl ?? fetch;
  const endpoints: SpotCheckEndpoints = options?.endpoints
    ? { ...DEFAULT_SPOT_CHECK_ENDPOINTS, ...options.endpoints }
    : DEFAULT_SPOT_CHECK_ENDPOINTS;

  try {
    if (source === 'ratio') {
      const parsed = parseRatioSymbol(symbol);
      if (!parsed) return null;
      const [numSpot, denSpot] = await Promise.all([
        fetchFreshSingleSymbolSpotPrice(parsed.numerator, depth + 1, options),
        fetchFreshSingleSymbolSpotPrice(parsed.denominator, depth + 1, options),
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
          `${endpoints.binanceBaseUrl}/ticker/price?symbol=${encodeURIComponent(normalized)}`,
          5000,
          'application/json',
          fetchFn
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
          `${endpoints.binanceBaseUrl}/klines?symbol=${encodeURIComponent(normalized)}&interval=1m&limit=1`,
          5000,
          'application/json',
          fetchFn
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
          `${endpoints.binanceUsBaseUrl}/ticker/price?symbol=${encodeURIComponent(normalized)}`,
          5000,
          'application/json',
          fetchFn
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
            `${endpoints.okxBaseUrl}/market/ticker?instId=${encodeURIComponent(okxInstId)}`,
            5000,
            'application/json',
            fetchFn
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
        `${endpoints.okxBaseUrl}/market/ticker?instId=${encodeURIComponent(instId)}`,
        5000,
        'application/json',
        fetchFn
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
      if (options?.resolveKrakenPairMeta) {
        try {
          const meta = await options.resolveKrakenPairMeta(pairId);
          if (meta) {
            queryPair = meta.upstreamKey;
            expectedUpstreamKeys = [meta.upstreamKey, meta.symbol];
          }
        } catch {
          // Proceed with compact pairId query; verifyUpstreamSpotSymbolMatch handles legacy aliases
        }
      }
      const { status, data } = await fetchJsonWithTimeout(
        `${endpoints.krakenBaseUrl}/Ticker?pair=${encodeURIComponent(queryPair)}`,
        5000,
        'application/json',
        fetchFn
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
          `${endpoints.kucoinBaseUrl}/market/stats?symbol=${encodeURIComponent(instId)}`,
          5000,
          'application/json',
          fetchFn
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
        `${endpoints.kucoinBaseUrl}/market/orderbook/level1?symbol=${encodeURIComponent(instId)}`,
        5000,
        'application/json',
        fetchFn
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
      const network = match[1] as DexSpotNetwork;
      const poolAddress = match[3];
      const netCfg = DEX_SPOT_NETWORK_SLUGS[network];
      if (!netCfg) return null;

      try {
        const { status, data } = await fetchJsonWithTimeout(
          `${endpoints.dexscreenerBaseUrl}/pairs/${netCfg.dsChain}/${encodeURIComponent(poolAddress)}`,
          6000,
          'application/json',
          fetchFn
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
        `${endpoints.geckoterminalBaseUrl}/networks/${netCfg.gtSlug}/pools/${encodeURIComponent(poolAddress)}`,
        6000,
        'application/json;version=20230302',
        fetchFn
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
      const response = await fetchFn(
        `${endpoints.yahooChartBaseUrl}/${encodeURIComponent(yahooSym)}?interval=1m&range=1d`,
        {
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'User-Agent': endpoints.yahooUserAgent,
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

export async function verifyAlertTriggerSpotConfirmation(
  params: SpotConfirmationRequest
): Promise<SpotConfirmationResult> {
  const spotDecision = needsFreshSpotConfirmation({
    candidatePrice: params.candidatePrice,
    targetPrice: params.targetPrice,
    lastValidPrice: params.lastValidPrice,
    threshold: params.threshold ?? ALERT_OUTLIER_DEVIATION_THRESHOLD,
    requireWhenHistoryMissing: params.requireWhenHistoryMissing,
  });

  if (!spotDecision.required) {
    return {
      required: false,
      confirmed: true,
      effectivePrice: params.candidatePrice,
      spotDecision,
      freshSpot: null,
      validation: null,
    };
  }

  const freshSpot = await params.fetchSpotPrice(params.symbol);
  const validation = validateConfirmedSpotTrigger({
    alertType: params.alertType,
    condition: params.condition,
    targetPrice: params.targetPrice,
    candidatePrice: params.candidatePrice,
    confirmedSpotPrice: freshSpot?.price ?? null,
    previousPrice: params.lastValidPrice,
    withinPct: params.withinPct,
    emaTriggerOn: params.emaTriggerOn,
  });

  return {
    required: true,
    confirmed: validation.confirmed,
    effectivePrice: validation.effectivePrice ?? params.candidatePrice,
    spotDecision,
    freshSpot,
    validation,
  };
}

export async function resolvePlausibleEmaLivePrices(
  input: EmaLivePricePlausibilityInput
): Promise<EmaLivePricePlausibilityResult> {
  const threshold = input.threshold ?? ALERT_OUTLIER_DEVIATION_THRESHOLD;
  const tolerance = input.spotDisagreementTolerance ?? EMA_SPOT_DISAGREEMENT_TOLERANCE;
  let effectiveLivePrice = input.livePrice;
  let effectivePrevPrice = input.previousObservedPrice;
  let droppedLivePrice = false;
  let confirmedSpotPrice: number | null = null;
  const lastBarClose =
    input.bars.length > 0 ? (input.bars[input.bars.length - 1]?.close ?? null) : null;

  if (
    effectiveLivePrice !== undefined &&
    input.bars.length > 0 &&
    !isLivePricePlausibleForBars(effectiveLivePrice, input.bars, threshold)
  ) {
    const freshSpot = await input.getSpotPrice(input.symbol);
    confirmedSpotPrice = freshSpot?.price ?? null;
    const disagreement =
      freshSpot && freshSpot.price > 0
        ? computeRelativePriceDeviation(effectiveLivePrice, freshSpot.price)
        : null;
    if (freshSpot && freshSpot.price > 0 && disagreement !== null && disagreement <= tolerance) {
      effectiveLivePrice = freshSpot.price;
    } else {
      droppedLivePrice = true;
      effectiveLivePrice = freshSpot && freshSpot.price > 0 ? freshSpot.price : undefined;
    }
  }

  if (
    effectivePrevPrice !== undefined &&
    input.bars.length > 0 &&
    !isLivePricePlausibleForBars(effectivePrevPrice, input.bars, threshold)
  ) {
    effectivePrevPrice = undefined;
  }

  return {
    effectiveLivePrice,
    effectivePrevPrice,
    droppedLivePrice,
    rawLivePrice: input.livePrice,
    lastBarClose,
    confirmedSpotPrice,
  };
}

export function filterPlausibleCronEmaLivePrice(
  rawLivePrice: number | null,
  bars: ReadonlyArray<EmaBarPoint>,
  threshold = ALERT_OUTLIER_DEVIATION_THRESHOLD
): number | null {
  return rawLivePrice !== null &&
    (bars.length === 0 || isLivePricePlausibleForBars(rawLivePrice, bars, threshold))
    ? rawLivePrice
    : null;
}
