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
        const response = await fetchImpl(url, {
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
          return {
            status: 200,
            body: {
              ok: true,
              symbol: rawSymbol,
              summary: text,
              generatedAt: nowMs(),
              model: attempt.model,
            },
          };
        }
        lastErr = 'Empty response from Gemini';
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Gemini request failed';
      } finally {
        clearTimeout(timer);
      }
    }

    return { status: 502, body: { ok: false, error: lastErr } };
  }

  return {
    tickerDailyHistoryCache,
    tickerStatsCache,
    fetchTickerDailyHistoryBars,
    fetchTickerKeyStats,
    generateTickerKeyFacts,
  };
}

export type TickerStatsService = ReturnType<typeof createTickerStatsService>;
