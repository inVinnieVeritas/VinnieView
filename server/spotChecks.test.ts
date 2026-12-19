import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMemoizedSpotFetcher,
  createSpotRejectionCooldownTracker,
  fetchFreshSingleSymbolSpotPrice,
  filterPlausibleCronEmaLivePrice,
  normalizeBinanceSymbolServer,
  resolvePlausibleEmaLivePrices,
  splitBinanceCompactPair,
  toYahooFinanceSymbol,
  verifyAlertTriggerSpotConfirmation,
  type FreshSingleSymbolSpotResult,
} from './spotChecks.ts';

function makeMockResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

test('venue symbol normalizers handle Binance pairs, compact splitting, and Yahoo futures', () => {
  assert.equal(normalizeBinanceSymbolServer('btcusdt'), 'BTCUSDT');
  assert.equal(normalizeBinanceSymbolServer('XBT/USD'), 'BTCUSDT');
  assert.equal(normalizeBinanceSymbolServer('HYPE/USDT'), 'HYPEUSDT');
  assert.equal(normalizeBinanceSymbolServer('OKX:BTC-USDT'), null);
  assert.equal(normalizeBinanceSymbolServer('KRAKEN:BTC-USD'), null);
  assert.equal(normalizeBinanceSymbolServer('KUCOIN:BTC-USDT'), null);
  assert.equal(normalizeBinanceSymbolServer('DEX:solana:BONK:11111111111111111111111111111111'), null);
  assert.equal(normalizeBinanceSymbolServer('AAPL'), null);

  assert.deepEqual(splitBinanceCompactPair('BTCUSDT'), { base: 'BTC', quote: 'USDT' });
  assert.deepEqual(splitBinanceCompactPair('ETHFDUSD'), { base: 'ETH', quote: 'FDUSD' });
  assert.deepEqual(splitBinanceCompactPair('SOLUSDC'), { base: 'SOL', quote: 'USDC' });
  assert.equal(splitBinanceCompactPair('USDT'), null);
  assert.equal(splitBinanceCompactPair('AAPL'), null);

  assert.equal(toYahooFinanceSymbol('es1!'), 'ES=F');
  assert.equal(toYahooFinanceSymbol('NQ1!'), 'NQ=F');
  assert.equal(toYahooFinanceSymbol('aapl'), 'AAPL');
});

test('fetchFreshSingleSymbolSpotPrice verifies Binance primary, rejects symbol mismatch, and handles HTTP 451 OKX fallback', async () => {
  // 1. Primary Binance success
  const okSpot = await fetchFreshSingleSymbolSpotPrice('BTCUSDT', 0, {
    fetchImpl: (async (url: string | URL | Request) => {
      assert.match(String(url), /data-api\.binance\.vision\/api\/v3\/ticker\/price\?symbol=BTCUSDT/);
      return makeMockResponse(200, { symbol: 'BTCUSDT', price: '47125.50' });
    }) as typeof fetch,
  });
  assert.deepEqual(okSpot, {
    price: 47125.5,
    upstreamSymbol: 'BTCUSDT',
    source: 'binance',
  });

  // 2. Symbol mismatch on primary + failed fallbacks -> fails closed (null)
  const mismatched = await fetchFreshSingleSymbolSpotPrice('BTCUSDT', 0, {
    fetchImpl: (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/ticker/price')) {
        return makeMockResponse(200, { symbol: 'BNBUSDT', price: '673.10' });
      }
      return makeMockResponse(500, {});
    }) as typeof fetch,
  });
  assert.equal(mismatched, null);

  // 3. HTTP 451 across Binance global, klines, and Binance US -> falls back to OKX exact pair
  const calledUrls: string[] = [];
  const fallback451 = await fetchFreshSingleSymbolSpotPrice('BTCUSDT', 0, {
    fetchImpl: (async (url: string | URL | Request) => {
      const s = String(url);
      calledUrls.push(s);
      if (s.includes('binance.vision') || s.includes('binance.us')) {
        return makeMockResponse(451, { msg: 'Service unavailable from a restricted location' });
      }
      if (s.includes('okx.com/api/v5/market/ticker?instId=BTC-USDT')) {
        return makeMockResponse(200, {
          code: '0',
          data: [{ instId: 'BTC-USDT', last: '47210.25' }],
        });
      }
      return makeMockResponse(404, {});
    }) as typeof fetch,
  });
  assert.deepEqual(fallback451, {
    price: 47210.25,
    upstreamSymbol: 'BTC-USDT',
    source: 'binance',
    venueFallback: 'okx_451_fallback',
  });
  assert.equal(calledUrls.length, 4);
});

test('fetchFreshSingleSymbolSpotPrice handles OKX, Kraken aliases, KuCoin fallback, DEX fallback, Yahoo futures, and Ratio', async () => {
  // OKX valid & mismatch
  const okxValid = await fetchFreshSingleSymbolSpotPrice('OKX:SOL-USDT', 0, {
    fetchImpl: (async () =>
      makeMockResponse(200, {
        code: '0',
        data: [{ instId: 'SOL-USDT', last: '188.42' }],
      })) as typeof fetch,
  });
  assert.deepEqual(okxValid, { price: 188.42, upstreamSymbol: 'SOL-USDT', source: 'okx' });

  const okxMismatch = await fetchFreshSingleSymbolSpotPrice('OKX:SOL-USDT', 0, {
    fetchImpl: (async () =>
      makeMockResponse(200, {
        code: '0',
        data: [{ instId: 'ETH-USDT', last: '3100.00' }],
      })) as typeof fetch,
  });
  assert.equal(okxMismatch, null);

  // Kraken legacy alias XXBTZUSD with injected catalog resolver
  const krakenSpot = await fetchFreshSingleSymbolSpotPrice('KRAKEN:BTC-USD', 0, {
    resolveKrakenPairMeta: async (pairId) => {
      assert.equal(pairId, 'BTC-USD');
      return { upstreamKey: 'XXBTZUSD', symbol: 'KRAKEN:BTC-USD' };
    },
    fetchImpl: (async (url: string | URL | Request) => {
      assert.match(String(url), /Ticker\?pair=XXBTZUSD/);
      return makeMockResponse(200, {
        error: [],
        result: { XXBTZUSD: { c: ['47150.0', '0.1'] } },
      });
    }) as typeof fetch,
  });
  assert.deepEqual(krakenSpot, {
    price: 47150,
    upstreamSymbol: 'XXBTZUSD',
    source: 'kraken',
  });

  // KuCoin falls back to level1 when /market/stats errors
  const kucoinSpot = await fetchFreshSingleSymbolSpotPrice('KUCOIN:XMR-USDT', 0, {
    fetchImpl: (async (url: string | URL | Request) => {
      if (String(url).includes('/market/stats')) {
        return makeMockResponse(503, {});
      }
      return makeMockResponse(200, {
        code: '200000',
        data: { price: '215.75' },
      });
    }) as typeof fetch,
  });
  assert.deepEqual(kucoinSpot, {
    price: 215.75,
    upstreamSymbol: 'XMR-USDT',
    source: 'kucoin',
    venueFallback: 'kucoin_level1',
  });

  // DEX falls back to GeckoTerminal when DexScreener returns mismatched pairAddress
  const poolAddr = '0x1234567890abcdef1234567890abcdef12345678';
  const dexSpot = await fetchFreshSingleSymbolSpotPrice(`DEX:eth:PEPE:${poolAddr}`, 0, {
    fetchImpl: (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('dexscreener.com')) {
        return makeMockResponse(200, {
          pair: { pairAddress: '0xWRONGPOOLADDRESS000000000000000000000000', priceUsd: '9.99' },
        });
      }
      return makeMockResponse(200, {
        data: {
          attributes: {
            address: poolAddr.toUpperCase(),
            base_token_price_usd: '0.00001234',
          },
        },
      });
    }) as typeof fetch,
  });
  assert.deepEqual(dexSpot, {
    price: 0.00001234,
    upstreamSymbol: poolAddr.toUpperCase(),
    source: 'dex',
    venueFallback: 'geckoterminal',
  });

  // Yahoo continuous futures 1! -> =F with close fallback when regularMarketPrice is absent
  const yahooSpot = await fetchFreshSingleSymbolSpotPrice('ES1!', 0, {
    fetchImpl: (async (url: string | URL | Request) => {
      assert.match(String(url), /\/chart\/ES%3DF\?/);
      return makeMockResponse(200, {
        chart: {
          result: [
            {
              meta: { symbol: 'ES=F' },
              indicators: { quote: [{ close: [5980.5, null, 5992.25] }] },
            },
          ],
        },
      });
    }) as typeof fetch,
  });
  assert.deepEqual(yahooSpot, {
    price: 5992.25,
    upstreamSymbol: 'ES=F',
    source: 'yahoo',
  });

  // Recursive RATIO:BTCUSDT/ETHUSDT
  const ratioSpot = await fetchFreshSingleSymbolSpotPrice('RATIO:BTCUSDT/ETHUSDT', 0, {
    fetchImpl: (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('symbol=BTCUSDT')) {
        return makeMockResponse(200, { symbol: 'BTCUSDT', price: '50000' });
      }
      if (s.includes('symbol=ETHUSDT')) {
        return makeMockResponse(200, { symbol: 'ETHUSDT', price: '2500' });
      }
      return makeMockResponse(404, {});
    }) as typeof fetch,
  });
  assert.deepEqual(ratioSpot, {
    price: 20,
    upstreamSymbol: 'BTCUSDT/ETHUSDT',
    source: 'ratio',
  });
});

test('verifyAlertTriggerSpotConfirmation rejects BTCUSDT $673.10 outlier and fails closed on network error', async () => {
  // Exact production regression scenario: BTCUSDT target $38,386.35 receives bogus $673.10
  const rejected = await verifyAlertTriggerSpotConfirmation({
    symbol: 'BTCUSDT',
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    candidatePrice: 673.1,
    lastValidPrice: 47120,
    requireWhenHistoryMissing: true,
    fetchSpotPrice: async () => ({
      price: 47100,
      upstreamSymbol: 'BTCUSDT',
      source: 'binance',
    }),
  });
  assert.equal(rejected.required, true);
  assert.equal(rejected.confirmed, false);
  assert.equal(rejected.freshSpot?.price, 47100);

  // Network error during required spot check -> fails closed
  const failedClosed = await verifyAlertTriggerSpotConfirmation({
    symbol: 'BTCUSDT',
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    candidatePrice: 38200,
    lastValidPrice: null,
    requireWhenHistoryMissing: true,
    fetchSpotPrice: async () => null,
  });
  assert.equal(failedClosed.required, true);
  assert.equal(failedClosed.confirmed, false);

  // Within 10% and server history present -> does not invoke fresh spot check
  let fetchCalled = false;
  const skipped = await verifyAlertTriggerSpotConfirmation({
    symbol: 'BTCUSDT',
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    candidatePrice: 38250,
    lastValidPrice: 38500,
    requireWhenHistoryMissing: true,
    fetchSpotPrice: async () => {
      fetchCalled = true;
      return null;
    },
  });
  assert.equal(fetchCalled, false);
  assert.equal(skipped.required, false);
  assert.equal(skipped.confirmed, true);
  assert.equal(skipped.effectivePrice, 38250);

  // Genuine >10% gap confirmed by fresh spot -> confirmed with spot price
  const confirmedGap = await verifyAlertTriggerSpotConfirmation({
    symbol: 'NVDA',
    alertType: 'price',
    condition: 'above',
    targetPrice: 120,
    candidatePrice: 138.5,
    lastValidPrice: 118,
    requireWhenHistoryMissing: true,
    fetchSpotPrice: async () => ({
      price: 138.4,
      upstreamSymbol: 'NVDA',
      source: 'yahoo',
    }),
  });
  assert.equal(confirmedGap.required, true);
  assert.equal(confirmedGap.confirmed, true);
  assert.equal(confirmedGap.effectivePrice, 138.4);
});

test('resolvePlausibleEmaLivePrices and filterPlausibleCronEmaLivePrice guard against cross-symbol outliers', async () => {
  const btcBars = [
    { timestamp: 1_766_000_000_000, close: 46800 },
    { timestamp: 1_766_086_400_000, close: 47000 },
    { timestamp: 1_766_172_800_000, close: 47100 },
  ];

  // Plausible live price skips spot check
  let spotCalls = 0;
  const plausible = await resolvePlausibleEmaLivePrices({
    symbol: 'BTCUSDT',
    bars: btcBars,
    livePrice: 47200,
    previousObservedPrice: 46950,
    getSpotPrice: async () => {
      spotCalls += 1;
      return null;
    },
  });
  assert.equal(spotCalls, 0);
  assert.equal(plausible.droppedLivePrice, false);
  assert.equal(plausible.effectiveLivePrice, 47200);
  assert.equal(plausible.effectivePrevPrice, 46950);

  // Bogus $673.10 livePrice & previousObservedPrice dropped and replaced with confirmed spot
  const bogus = await resolvePlausibleEmaLivePrices({
    symbol: 'BTCUSDT',
    bars: btcBars,
    livePrice: 673.1,
    previousObservedPrice: 675,
    getSpotPrice: async () => ({
      price: 47150,
      upstreamSymbol: 'BTCUSDT',
      source: 'binance',
    }),
  });
  assert.equal(bogus.droppedLivePrice, true);
  assert.equal(bogus.effectiveLivePrice, 47150);
  assert.equal(bogus.effectivePrevPrice, undefined);
  assert.equal(bogus.lastBarClose, 47100);
  assert.equal(bogus.confirmedSpotPrice, 47150);

  // Implausible livePrice when spot check fails closed -> undefined
  const spotFailed = await resolvePlausibleEmaLivePrices({
    symbol: 'BTCUSDT',
    bars: btcBars,
    livePrice: 673.1,
    getSpotPrice: async () => null,
  });
  assert.equal(spotFailed.droppedLivePrice, true);
  assert.equal(spotFailed.effectiveLivePrice, undefined);

  // Genuine >10% breakout corroborated by spot within 5% -> accepted without warning drop
  const verifiedBreakout = await resolvePlausibleEmaLivePrices({
    symbol: 'BTCUSDT',
    bars: btcBars,
    livePrice: 54000,
    getSpotPrice: async () => ({
      price: 53900,
      upstreamSymbol: 'BTCUSDT',
      source: 'binance',
    }),
  });
  assert.equal(verifiedBreakout.droppedLivePrice, false);
  assert.equal(verifiedBreakout.effectiveLivePrice, 53900);

  // Cron EMA livePrice plausibility filter
  assert.equal(filterPlausibleCronEmaLivePrice(47200, btcBars), 47200);
  assert.equal(filterPlausibleCronEmaLivePrice(673.1, btcBars), null);
  assert.equal(filterPlausibleCronEmaLivePrice(673.1, []), 673.1);
});

test('createMemoizedSpotFetcher deduplicates lookups and createSpotRejectionCooldownTracker enforces TTL & cap', async () => {
  let calls = 0;
  const memoized = createMemoizedSpotFetcher(async (sym): Promise<FreshSingleSymbolSpotResult | null> => {
    calls += 1;
    return sym === 'BTCUSDT'
      ? { price: 47000, upstreamSymbol: 'BTCUSDT', source: 'binance' }
      : null;
  });

  const r1 = await memoized('BTCUSDT');
  const r2 = await memoized('BTCUSDT');
  const m1 = await memoized('MISSING');
  const m2 = await memoized('MISSING');
  assert.equal(calls, 2);
  assert.equal(r1?.price, 47000);
  assert.equal(r2?.price, 47000);
  assert.equal(m1, null);
  assert.equal(m2, null);

  const tracker = createSpotRejectionCooldownTracker({ maxEntries: 2, cooldownMs: 30_000 });
  assert.equal(tracker.isInCooldown('a1', 1000), false);
  tracker.markRejected('a1', 1000);
  assert.equal(tracker.isInCooldown('a1', 10_000), true);
  assert.equal(tracker.isInCooldown('a1', 30_999), true);
  assert.equal(tracker.isInCooldown('a1', 31_000), false);
  assert.equal(tracker.size(), 0);

  tracker.markRejected('a1', 50_000);
  tracker.markRejected('a2', 50_000);
  tracker.markRejected('a3', 50_000);
  assert.equal(tracker.size(), 2);
  assert.equal(tracker.isInCooldown('a1', 50_100), false);
  assert.equal(tracker.isInCooldown('a2', 50_100), true);
  assert.equal(tracker.isInCooldown('a3', 50_100), true);
});
