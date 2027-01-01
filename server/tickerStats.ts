import {
  DEX_SYMBOL_REGEX,
  KRAKEN_SYMBOL_REGEX,
  KUCOIN_SYMBOL_REGEX,
  OKX_SYMBOL_REGEX,
  fetchJsonWithTimeout,
  normalizeBinanceSymbolServer,
  toYahooFinanceSymbol,
} from './spotChecks.ts';
import {
  BINANCE_BASE_URL,
  DEXSCREENER_BASE_URL,
  GECKOTERMINAL_BASE_URL,
  OKX_BASE_URL,
  YAHOO_CHART_BASE_URL,
  getFuturesRootServer,
  isValidServerAlertSymbol,
  normalizeBinanceKlineRows,
  normalizeYahooChartBars,
  type DexNetwork,
  type MarketDataService,
  type OhlcBarRecord,
  type YahooChartResponseRaw,
} from './marketData.ts';
import { resolveServerAlertSource } from '../src/utils/cronAlerts.ts';
import {
  AI_LEVEL_MAX_SPOT_RATIO,
  AI_LEVEL_MIN_SPOT_RATIO,
  buildKeyFactsGroundContext,
  getKeyFactsCacheKey,
  looksLikeRawKeyFactsJson,
  parseKeyFactsTimeframe,
  parseStructuredKeyFactsFromRawText,
  synthesizeKeyFactsSummary,
  type KeyFactsGroundContext,
  type KeyFactsTimeframe,
} from '../src/utils/keyFacts.ts';
import {
  FALLBACK_BRIEF_GEMINI_MODEL,
  PRIMARY_BRIEF_GEMINI_MODEL,
} from '../src/utils/marketBrief.ts';

export const TICKER_DETAILS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface TickerKeyStatsPayload {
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

export interface TickerKeyFactsResult {
  status: number;
  body: Record<string, unknown>;
}

export function buildKeyFactsPrompt(params: {
  symbol: string;
  assetName: string;
  timeframe: KeyFactsTimeframe;
  spotPrice: number;
  groundContext: KeyFactsGroundContext;
}): string {
  const { symbol, assetName, timeframe, spotPrice, groundContext } = params;
  const minAllowedLevel = Number(
    (spotPrice * AI_LEVEL_MIN_SPOT_RATIO).toFixed(spotPrice >= 100 ? 2 : 6)
  );
  const maxAllowedLevel = Number(
    (spotPrice * AI_LEVEL_MAX_SPOT_RATIO).toFixed(spotPrice >= 100 ? 2 : 6)
  );

  const maEntries = groundContext.movingAverages?.available ?? [];
  const movingAveragesPayload =
    maEntries.length > 0
      ? {
          stackSummary: groundContext.movingAverages.stackSummary,
          entries: Object.fromEntries(
            maEntries.map((entry) => [
              entry.label,
              {
                price: entry.value,
                distancePctFromSpot: entry.distancePct,
                summary: entry.formatted,
              },
            ])
          ),
        }
      : undefined;

  const groundedPayload: Record<string, unknown> = {
    symbol,
    name: assetName,
    timeframe,
    candlesAnalyzed: groundContext.barCount,
    currentSpotPrice: spotPrice,
    periodChangePct: groundContext.changePct,
    supportLevels: groundContext.supportLevels,
    resistanceLevels: groundContext.resistanceLevels,
    swingHighs: groundContext.swingHighs,
    swingLows: groundContext.swingLows,
    classicPivot: groundContext.pivot,
    high52w: groundContext.high52w,
    low52w: groundContext.low52w,
    technicalsRating: groundContext.technicalsRating,
    ...(movingAveragesPayload ? { movingAverages: movingAveragesPayload } : {}),
    trendPosition: groundContext.trendPosition,
    rsi14: groundContext.rsi14,
    volumeRatio: groundContext.volumeRatio,
    volumeRatioBasis: groundContext.volumeLabel,
    validPriceRange: { min: minAllowedLevel, max: maxAllowedLevel },
  };

  const maContextLines =
    maEntries.length > 0
      ? [
          '',
          `MOVING_AVERAGES_CONTEXT (${timeframe} — technical context only):`,
          ...maEntries.map((entry) => `- ${entry.formatted}`),
          ...(groundContext.movingAverages.stackSummary
            ? [`- Stack: ${groundContext.movingAverages.stackSummary}`]
            : []),
        ]
      : [];

  return [
    `You are an institutional market strategist generating a structured ${timeframe} technical analysis Key Facts card inside a dark trading terminal.`,
    'Return ONLY a valid JSON object matching the exact schema below (no markdown, no code fences, no extra prose):',
    '{',
    '  "bias": "bullish" | "neutral" | "bearish",',
    '  "regime": "1-3 word market regime such as Breakout, Uptrend, Compression, Range-Bound, Downtrend, Oversold Bounce, Distribution",',
    '  "levels": [',
    '    { "type": "target" | "resistance" | "support", "price": number, "label": "concise 1-3 word level name", "note": "concrete 5 to 7 word TA rationale" }',
    '  ],',
    '  "trigger": "1 concise actionable sentence highlighting the key breakout, reclaim, or invalidation condition."',
    '}',
    'Strict rules:',
    `- Ground EVERY level and judgment strictly in the ${timeframe} structure inside TICKER_JSON below; never fabricate news, earnings dates, or ungrounded levels.`,
    `- Enforce strict directional consistency between bias/regime and technicalsRating/trendPosition: NEVER output "bullish" (e.g. "Bullish · Pullback") when technicalsRating is "Strong Sell" or "Sell" in a sustained downtrend below major moving averages—use "bearish" with a regime like "Downtrend" or "Oversold Bounce" instead.`,
    '- Moving averages context, confluence, and triggers: Use the available EMA 21/50/200 and SMA 20/50/200 values and stack alignment to ground trend bias/regime, sharpen the 1-sentence trigger (e.g., calling out a reclaim or loss of a key EMA/SMA when relevant), and note confluence inside a horizontal level\'s concise 5 to 7 word note (e.g., "Swing high + 50 SMA confluence").',
    `- Do NOT output fast moving averages (20 SMA, 21 EMA, 50 SMA, 50 EMA) as standalone horizontal levels, since dynamic moving averages drift quickly and are already plotted on the chart. Only emit 200 SMA or 200 EMA as a standalone horizontal level if it acts as a major macro barrier strictly within [${minAllowedLevel}, ${maxAllowedLevel}] and no cleaner horizontal swing or pivot level sits nearby.`,
    `- Provide 2 to 4 high-conviction levels (at most 4), each with a positive finite price strictly within [${minAllowedLevel}, ${maxAllowedLevel}].`,
    '- Support prices must sit below currentSpotPrice; resistance and target prices must sit above currentSpotPrice (unless testing exact pivot).',
    '- Keep every level note short and concrete: 5 to 7 words max (under 56 chars) so it fits cleanly in a narrow sidebar without truncation.',
    '- Do NOT state "currently trades at $X" or repeat the live spot price in the trigger sentence so it stays evergreen against live ticks.',
    '- Keep labels under 24 chars and trigger under 150 chars with plain text (no markdown bold/italics/LaTeX).',
    ...maContextLines,
    '',
    'TICKER_JSON:',
    JSON.stringify(groundedPayload),
  ].join('\n');
}

export const COINGECKO_KNOWN_IDS: Record<string, string> = {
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

export const DEX_TO_DEXSCREENER_CHAIN: Record<string, string> = {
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

export type TickerStatsMarketDataDeps = Pick<
  MarketDataService,
  | 'fetchDexKlines'
  | 'fetchKrakenKlinesServer'
  | 'fetchKucoinKlinesServer'
  | 'fetchYahooJson'
  | 'fetchYahooStockQuote'
  | 'getKrakenTickerSnapshots'
  | 'getKucoinTickerSnapshots'
>;

export interface TickerStatsServiceOptions {
  marketData: TickerStatsMarketDataDeps;
  enqueueDexFetch: <T>(task: () => Promise<T>) => Promise<T>;
  getGeminiApiKey?: () => string;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

const defaultGetGeminiApiKey = (): string =>
  process.env.VINNIEVIEW_GEMINI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim() || '';

export function extractCryptoBaseTicker(symbol: string): string | null {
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

export function createTickerStatsService(options: TickerStatsServiceOptions) {
  const { marketData, enqueueDexFetch } = options;
  const getGeminiApiKey = options.getGeminiApiKey ?? defaultGetGeminiApiKey;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? (() => Date.now());

  const tickerDailyHistoryCache = new Map<
    string,
    { bars: OhlcBarRecord[]; cachedAt: number }
  >();
  const tickerStatsCache = new Map<
    string,
    { stats: TickerKeyStatsPayload; cachedAt: number }
  >();
  const tickerKeyFactsGroundCache = new Map<
    string,
    { context: KeyFactsGroundContext; cachedAt: number }
  >();

  async function fetchTickerDailyHistoryBars(symbol: string): Promise<OhlcBarRecord[]> {
    const cacheKey = symbol.trim().toUpperCase();
    const now = nowMs();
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
        const res = await enqueueDexFetch(() =>
          marketData.fetchDexKlines(network, poolAddress, '1d')
        );
        bars = res.bars;
      }
    } else if (source === 'kraken') {
      const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (krakenMatch) {
        try {
          const res = await marketData.fetchKrakenKlinesServer(krakenMatch[1], '1d');
          bars = res.bars;
        } catch {
          bars = [];
        }
      }
    } else if (source === 'kucoin') {
      const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (kucoinMatch) {
        try {
          const res = await marketData.fetchKucoinKlinesServer(kucoinMatch[1], '1d');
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
          const { status, data } = await fetchJsonWithTimeout(
            url.toString(),
            9000,
            'application/json',
            fetchImpl
          );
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
        const { status, data } = await fetchJsonWithTimeout(
          url.toString(),
          10000,
          'application/json',
          fetchImpl
        );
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
      const { status, data } = await marketData.fetchYahooJson(url.toString(), 12000);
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

  async function fetchTickerKeyStats(symbol: string): Promise<TickerKeyStatsPayload> {
    const cacheKey = symbol.trim().toUpperCase();
    const now = nowMs();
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
          const { status, data } = await fetchJsonWithTimeout(
            cgUrl.toString(),
            6500,
            'application/json',
            fetchImpl
          );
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
                  typeof r.symbol === 'string' && r.symbol.toUpperCase() === baseTicker
              )
              .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
            const chosen = exact[0] ?? rows[0];
            if (chosen) {
              if (typeof chosen.name === 'string' && chosen.name.trim()) {
                name = chosen.name.trim();
              }
              if (
                typeof chosen.market_cap === 'number' &&
                Number.isFinite(chosen.market_cap) &&
                chosen.market_cap > 0
              ) {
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
              6000,
              'application/json',
              fetchImpl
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
            const snapshots = await marketData.getKrakenTickerSnapshots();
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
            const snapshots = await marketData.getKucoinTickerSnapshots();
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
              6000,
              'application/json',
              fetchImpl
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
            6500,
            'application/json',
            fetchImpl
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
              6500,
              'application/json',
              fetchImpl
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
      const quote = await marketData.fetchYahooStockQuote(symbol).catch(() => null);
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
          const { status, data } = await marketData.fetchYahooJson(qsUrl, 4500);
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
            const { status, data } = await marketData.fetchYahooJson(v7Url, 4500);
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

  async function resolveKeyFactsGroundContext(params: {
    symbol: string;
    timeframe: KeyFactsTimeframe;
    spotPrice: number;
    clientFallback: {
      changePct: number | null;
      supportLevels: number[];
      resistanceLevels: number[];
      high52w: number | null;
      low52w: number | null;
      rsi14: number | null;
      volumeRatio: number | null;
      technicalsRating: string | null;
    };
  }): Promise<KeyFactsGroundContext> {
    const cacheKey = getKeyFactsCacheKey(params.symbol, params.timeframe);
    const now = nowMs();
    const cached = tickerKeyFactsGroundCache.get(cacheKey);
    if (cached && now - cached.cachedAt < TICKER_DETAILS_CACHE_TTL_MS && cached.context.barCount > 0) {
      return cached.context;
    }

    let dailyBars: OhlcBarRecord[] = [];
    try {
      dailyBars = await fetchTickerDailyHistoryBars(params.symbol);
    } catch {
      dailyBars = [];
    }

    const context = buildKeyFactsGroundContext({
      dailyBars,
      timeframe: params.timeframe,
      spotPrice: params.spotPrice,
      nowMs: now,
      clientFallback: params.clientFallback,
    });

    if (context.barCount > 0) {
      if (tickerKeyFactsGroundCache.size > 200) {
        const oldest = tickerKeyFactsGroundCache.keys().next().value;
        if (oldest) tickerKeyFactsGroundCache.delete(oldest);
      }
      tickerKeyFactsGroundCache.set(cacheKey, { context, cachedAt: now });
    }
    return context;
  }

  async function generateTickerKeyFacts(
    body: Record<string, unknown> | undefined
  ): Promise<TickerKeyFactsResult> {
    const rawSymbol = typeof body?.symbol === 'string' ? body.symbol.trim() : '';
    if (!rawSymbol || !isValidServerAlertSymbol(rawSymbol)) {
      return { status: 400, body: { ok: false, error: 'Invalid or missing symbol' } };
    }

    const price = Number(body?.price);
    const changePct = Number(body?.changePct);
    if (!Number.isFinite(price) || price <= 0) {
      return { status: 400, body: { ok: false, error: 'Valid current price is required' } };
    }

    const tfParsed = parseKeyFactsTimeframe(body?.timeframe);
    if (!tfParsed.ok) {
      return { status: 400, body: { ok: false, error: tfParsed.error } };
    }
    const timeframe = tfParsed.timeframe;

    const geminiApiKey = getGeminiApiKey();
    if (!geminiApiKey) {
      return {
        status: 503,
        body: {
          ok: false,
          error: 'Gemini API key is not configured on the server.',
        },
      };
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
    const clientSupportLevels = sanitizeNums(body?.supportLevels);
    const clientResistanceLevels = sanitizeNums(body?.resistanceLevels);
    const clientHigh52w =
      body?.high52w !== null && body?.high52w !== undefined && Number.isFinite(Number(body?.high52w))
        ? Number(body?.high52w)
        : null;
    const clientLow52w =
      body?.low52w !== null && body?.low52w !== undefined && Number.isFinite(Number(body?.low52w))
        ? Number(body?.low52w)
        : null;
    const clientTechnicalsRating =
      typeof body?.technicalsRating === 'string'
        ? body.technicalsRating.trim().slice(0, 24)
        : null;
    const clientRsi14 =
      body?.rsi14 !== null && body?.rsi14 !== undefined && Number.isFinite(Number(body?.rsi14))
        ? Number(body?.rsi14)
        : null;
    const clientVolumeRatio =
      body?.volumeRatio !== null &&
      body?.volumeRatio !== undefined &&
      Number.isFinite(Number(body?.volumeRatio))
        ? Number(body?.volumeRatio)
        : null;

    const groundContext = await resolveKeyFactsGroundContext({
      symbol: rawSymbol,
      timeframe,
      spotPrice: price,
      clientFallback: {
        changePct: Number.isFinite(changePct) ? Number(changePct.toFixed(2)) : null,
        supportLevels: clientSupportLevels,
        resistanceLevels: clientResistanceLevels,
        high52w: clientHigh52w,
        low52w: clientLow52w,
        rsi14: clientRsi14 !== null ? Number(clientRsi14.toFixed(1)) : null,
        volumeRatio: clientVolumeRatio !== null ? Number(clientVolumeRatio.toFixed(2)) : null,
        technicalsRating: clientTechnicalsRating,
      },
    });

    const prompt = buildKeyFactsPrompt({
      symbol: rawSymbol,
      assetName,
      timeframe,
      spotPrice: price,
      groundContext,
    });

    const responseSchema = {
      type: 'OBJECT',
      properties: {
        bias: { type: 'STRING', enum: ['bullish', 'neutral', 'bearish'] },
        regime: { type: 'STRING' },
        levels: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              type: { type: 'STRING', enum: ['support', 'resistance', 'target'] },
              price: { type: 'NUMBER' },
              label: { type: 'STRING' },
              note: { type: 'STRING' },
            },
            required: ['type', 'price', 'label', 'note'],
          },
        },
        trigger: { type: 'STRING' },
      },
      required: ['bias', 'regime', 'levels', 'trigger'],
    };

    const conciseRetrySuffix =
      '\n\nCRITICAL RETRY INSTRUCTION: Your previous response was truncated or invalid JSON. Return ONLY one compact, complete, strictly valid JSON object matching the schema. Keep every level note under 6 words and trigger to 1 short sentence so the JSON completes cleanly.';

    const attempts: Array<{
      model: string;
      generationConfig: Record<string, unknown>;
      allowParseRetry: boolean;
    }> = [
      {
        model: PRIMARY_BRIEF_GEMINI_MODEL,
        generationConfig: {
          thinkingConfig: { thinkingLevel: 'LOW' },
          maxOutputTokens: 4096,
          responseMimeType: 'application/json',
          responseSchema,
        },
        allowParseRetry: true,
      },
      {
        model: FALLBACK_BRIEF_GEMINI_MODEL,
        generationConfig: {
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
          responseSchema,
        },
        allowParseRetry: false,
      },
    ];

    let lastErr = 'Unable to generate Key Facts right now.';
    for (const attempt of attempts) {
      const maxSubAttempts = attempt.allowParseRetry ? 2 : 1;
      for (let subAttempt = 0; subAttempt < maxSubAttempts; subAttempt++) {
        const activePrompt = subAttempt === 0 ? prompt : `${prompt}${conciseRetrySuffix}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 22_000);
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(attempt.model)}:generateContent`;
          const response = await fetchImpl(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': geminiApiKey,
              'User-Agent': 'aistudio-build',
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: activePrompt }] }],
              generationConfig: attempt.generationConfig,
            }),
            signal: controller.signal,
          });
          const json = (await response.json().catch(() => null)) as {
            candidates?: Array<{
              finishReason?: string;
              content?: { parts?: Array<{ text?: string; thought?: boolean }> };
            }>;
            error?: { message?: string };
          } | null;

          if (!response.ok) {
            lastErr = json?.error?.message ?? `Gemini HTTP ${response.status}`;
            break;
          }

          const candidate = json?.candidates?.[0];
          const finishReason =
            typeof candidate?.finishReason === 'string' ? candidate.finishReason : null;
          const parts = candidate?.content?.parts;
          const text = Array.isArray(parts)
            ? parts
                .filter((p) => p && p.thought !== true && typeof p.text === 'string')
                .map((p) => p.text as string)
                .join('')
                .trim()
            : '';

          if (!text) {
            console.warn('[ticker/key-facts] Empty Gemini response', {
              symbol: rawSymbol,
              timeframe,
              model: attempt.model,
              finishReason,
              subAttempt,
            });
            lastErr =
              finishReason === 'MAX_TOKENS'
                ? 'AI Key Facts response was truncated. Please click Refresh to try again.'
                : 'Empty response from Gemini';
            if (finishReason === 'MAX_TOKENS' && subAttempt + 1 < maxSubAttempts) {
              continue;
            }
            break;
          }

          const structured = parseStructuredKeyFactsFromRawText(text, {
            timeframe,
            spotPrice: price,
            groundedMetrics: {
              rsi: groundContext.rsi14,
              volumeRatio: groundContext.volumeRatio,
              rating: groundContext.technicalsRating,
            },
          });

          if (structured) {
            const summary = synthesizeKeyFactsSummary(structured);
            return {
              status: 200,
              body: {
                ok: true,
                symbol: rawSymbol,
                timeframe,
                bias: structured.bias,
                regime: structured.regime,
                metrics: structured.metrics,
                levels: structured.levels,
                trigger: structured.trigger,
                structured,
                summary,
                generatedAt: nowMs(),
                model: attempt.model,
              },
            };
          }

          const isTruncated = finishReason === 'MAX_TOKENS';
          const isRawJson = looksLikeRawKeyFactsJson(text);
          console.warn('[ticker/key-facts] Failed to parse structured Key Facts JSON', {
            symbol: rawSymbol,
            timeframe,
            model: attempt.model,
            finishReason,
            subAttempt,
            isRawJson,
            textLength: text.length,
          });

          // Never return truncated or raw JSON fragments as plain-text summary
          if (isTruncated || isRawJson) {
            lastErr = isTruncated
              ? 'AI Key Facts response was truncated. Please click Refresh to try again.'
              : 'AI returned an incomplete Key Facts response. Please click Refresh to try again.';
            if (subAttempt + 1 < maxSubAttempts) {
              continue;
            }
            break;
          }

          // Graceful legacy plain-text fallback only for genuine non-JSON prose
          const cleanedProse = text
            .replace(/\*\*(.*?)\*\*/g, '$1')
            .replace(/\s+/g, ' ')
            .trim();
          if (cleanedProse.length >= 20 && !looksLikeRawKeyFactsJson(cleanedProse)) {
            return {
              status: 200,
              body: {
                ok: true,
                symbol: rawSymbol,
                timeframe,
                summary: cleanedProse,
                generatedAt: nowMs(),
                model: attempt.model,
              },
            };
          }
          lastErr = 'AI returned an incomplete Key Facts response. Please click Refresh to try again.';
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : 'Gemini request failed';
          break;
        } finally {
          clearTimeout(timer);
        }
      }
    }

    return { status: 502, body: { ok: false, error: lastErr } };
  }

  return {
    tickerDailyHistoryCache,
    tickerStatsCache,
    tickerKeyFactsGroundCache,
    fetchTickerDailyHistoryBars,
    fetchTickerKeyStats,
    generateTickerKeyFacts,
  };
}

export type TickerStatsService = ReturnType<typeof createTickerStatsService>;
