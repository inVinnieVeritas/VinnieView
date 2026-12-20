import { MAX_ALERTS_PER_USER } from './firestoreRest.ts';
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
  DEXSCREENER_BASE_URL,
  DEX_NETWORK_CONFIG,
  DEX_QUOTE_CACHE_TTL_MS,
  GECKOTERMINAL_BASE_URL,
  isValidServerAlertSymbol,
  type DexNetwork,
  type DexScreenerPairRaw,
  type GeckoPoolItemRaw,
  type MarketDataService,
  type OhlcBarRecord,
  type TickerSnapshot,
} from './marketData.ts';
import type { MarketBriefSettings, TickerQuote } from '../src/types/trading.ts';
import {
  formatTelegramSymbolLabel,
  getLatestEmaValue,
  isCronAlertTimeframe,
  isCronEmaCondition,
  isCronStaticCondition,
  resolveServerAlertSource,
  type CronAlertTimeframe,
} from '../src/utils/cronAlerts.ts';
import { computeUtcDailyChange } from '../src/utils/market.ts';
import {
  classifyBriefAssetClass,
  computeApproachingAlerts,
  computeBriefSymbolTechnicals,
  computePeriodChangePctFromDailyBars,
  computePortfolioBriefSummary,
  computeWatchlistMovers,
  formatMarketBriefDateLabel,
  formatTelegramMarketBriefMessages,
  generateGeminiMarketRecap,
  resolveMarketBriefTimeZone,
  type BriefAlertInput,
  type BriefPortfolioHoldingInput,
  type BriefSymbolTechnicals,
  type BriefWatchlistQuote,
  type MarketBriefPayload,
} from '../src/utils/marketBrief.ts';

export interface BriefFeedQuote {
  price: number;
  changePct24h: number | null;
}

export interface MarketBriefCycleInput {
  settings: MarketBriefSettings;
  watchlist: string[];
  portfolio: BriefPortfolioHoldingInput[];
  activeAlerts: BriefAlertInput[];
  brusselsDay: string;
  timestamp: number;
}

export interface MarketBriefCycleResult {
  status: number;
  body: Record<string, unknown>;
}

export type MarketBriefMarketDataDeps = Pick<
  MarketDataService,
  | 'dexQuoteCache'
  | 'getBinanceTradingDaySnapshots'
  | 'getBinanceTickerSnapshots'
  | 'getKrakenTickerSnapshots'
  | 'getKucoinTickerSnapshots'
  | 'getKucoinUtcDayOpen'
  | 'getOkxTickerSnapshots'
  | 'getDexUtcDayOpen'
  | 'fetchYahooStockQuote'
>;

export interface MarketBriefServiceOptions {
  marketData: MarketBriefMarketDataDeps;
  fetchRatioQuotes: (ratioSymbols: readonly string[]) => Promise<Record<string, TickerQuote>>;
  getLiveFxRateToUsd: (currencyRaw: string) => Promise<{ rate: number; live: boolean }>;
  fetchAlertTimeframeBars: (
    symbol: string,
    timeframe: CronAlertTimeframe
  ) => Promise<OhlcBarRecord[]>;
  sendTelegramMessage: (
    text: string
  ) => Promise<{ ok: boolean; configured: boolean; error?: string }>;
  generateGeminiRecap?: typeof generateGeminiMarketRecap;
  getGeminiApiKey?: () => string;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  sleepMs?: (ms: number) => Promise<void>;
}

const defaultSleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const defaultGetGeminiApiKey = (): string =>
  process.env.VINNIEVIEW_GEMINI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim() || '';

export function sanitizeBriefActiveAlerts(rawAlerts: unknown): BriefAlertInput[] {
  if (!Array.isArray(rawAlerts)) return [];
  const activeAlerts: BriefAlertInput[] = [];
  for (const raw of rawAlerts.slice(0, MAX_ALERTS_PER_USER)) {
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
  return activeAlerts;
}

export function createMarketBriefService(options: MarketBriefServiceOptions) {
  const {
    marketData,
    fetchRatioQuotes,
    getLiveFxRateToUsd,
    fetchAlertTimeframeBars,
    sendTelegramMessage,
  } = options;
  const generateGeminiRecap = options.generateGeminiRecap ?? generateGeminiMarketRecap;
  const getGeminiApiKey = options.getGeminiApiKey ?? defaultGetGeminiApiKey;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? (() => Date.now());
  const sleepMs = options.sleepMs ?? defaultSleepMs;

  async function fetchMarketBriefQuotes(
    uniqueSymbols: string[]
  ): Promise<Map<string, BriefFeedQuote>> {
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
          const ratioQuotes = await fetchRatioQuotes(ratioSymbols);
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
            .filter(
              (item): item is { original: string; normalized: string } => item.normalized !== null
            );

          let tradingDaySnapshots = new Map<string, TickerSnapshot>();
          try {
            tradingDaySnapshots = await marketData.getBinanceTradingDaySnapshots(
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
              fallbackSnapshots = await marketData.getBinanceTickerSnapshots();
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
            const snapshots = await marketData.getKrakenTickerSnapshots();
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
            const now = nowMs();
            const snapshots = await marketData.getKucoinTickerSnapshots();
            await Promise.allSettled(
              kucoinSymbols.map(async (sym) => {
                const match = KUCOIN_SYMBOL_REGEX.exec(sym.trim().toUpperCase());
                if (!match) return;
                const instId = match[1];
                const snap = snapshots.get(instId);
                if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return;
                const utcOpen = await marketData.getKucoinUtcDayOpen(instId, now);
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
            const snapshots = await marketData.getOkxTickerSnapshots();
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
          const now = nowMs();
          const missingItems: Array<{ symbol: string; network: DexNetwork; poolAddress: string }> =
            [];
          const missingByChain = new Map<
            string,
            Array<{ symbol: string; network: DexNetwork; poolAddress: string }>
          >();

          for (const sym of dexSymbols) {
            const cached = marketData.dexQuoteCache.get(sym);
            if (cached && now - cached.cachedAt < DEX_QUOTE_CACHE_TTL_MS && cached.quote.price > 0) {
              quotes.set(sym, {
                price: cached.quote.price,
                changePct24h: Number.isFinite(cached.quote.changePct)
                  ? cached.quote.changePct
                  : null,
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
              const { status, data } = await fetchJsonWithTimeout(
                url,
                8000,
                'application/json',
                fetchImpl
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
              await Promise.allSettled(
                items.map(async (item) => {
                  const matched = byPoolLower.get(item.poolAddress.toLowerCase());
                  const price = Number(matched?.priceUsd);
                  const ch24 = Number(matched?.priceChange?.h24);
                  if (!Number.isFinite(price) || price <= 0) return;
                  const utcOpen = await marketData.getDexUtcDayOpen(
                    item.symbol,
                    item.network,
                    item.poolAddress,
                    now
                  );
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
                  'application/json;version=20230302',
                  fetchImpl
                );
                if (status !== 200 || !data || typeof data !== 'object') return;
                const pool = (data as { data?: GeckoPoolItemRaw }).data;
                const price = Number(pool?.attributes?.base_token_price_usd);
                const ch24 = Number(pool?.attributes?.price_change_percentage?.h24);
                if (!Number.isFinite(price) || price <= 0) return;
                const utcOpen = await marketData.getDexUtcDayOpen(
                  item.symbol,
                  item.network,
                  item.poolAddress,
                  now
                );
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
                  const quote = await marketData.fetchYahooStockQuote(upstream);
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

  async function runMarketBriefCycle(input: MarketBriefCycleInput): Promise<MarketBriefCycleResult> {
    const { settings, watchlist, portfolio, activeAlerts, brusselsDay, timestamp } = input;
    const nowDate = new Date(timestamp);

    const effectiveCadence: 'daily' | 'weekly' =
      settings.cadence === 'daily' ? 'daily' : 'weekly';
    const periodLabel: '24h' | '7d' = effectiveCadence === 'daily' ? '24h' : '7d';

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
      const geminiApiKey = getGeminiApiKey();
      if (geminiApiKey) {
        const recapRes = await generateGeminiRecap(briefPayload, {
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
        await sleepMs(200);
      }
      const resMsg = await sendTelegramMessage(telegramMessages[idx]);
      telegramResult = resMsg;
      if (!resMsg.ok) {
        break;
      }
    }

    return {
      status: telegramResult.ok ? 200 : telegramResult.configured ? 502 : 400,
      body: {
        ok: telegramResult.ok,
        skipped: false,
        delivered: telegramResult.ok,
        configured: telegramResult.configured,
        ...(telegramResult.error ? { error: telegramResult.error } : {}),
        cadence: effectiveCadence,
        depth,
        period: periodLabel,
        messageCount: telegramMessages.length,
        brusselsDay,
        sections: {
          portfolioPnl: Boolean(portfolioSummary),
          watchlistMovers: Boolean(watchlistMovers),
          approachingAlerts: approachingAlerts !== null ? approachingAlerts.length : null,
          aiRecap: Boolean(briefPayload.aiRecapBullets && briefPayload.aiRecapBullets.length > 0),
        },
        ...(aiModel ? { aiModel } : {}),
        ...(aiError ? { aiError } : {}),
        timestamp,
      },
    };
  }

  return {
    fetchMarketBriefQuotes,
    runMarketBriefCycle,
  };
}

export type MarketBriefService = ReturnType<typeof createMarketBriefService>;
