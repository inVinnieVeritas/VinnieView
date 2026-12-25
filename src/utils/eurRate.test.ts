import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BINANCE_EURUSDT_URL,
  EUR_USD_RATE_CACHE_KEY,
  EUR_USD_RATE_TTL_MS,
  FRANKFURTER_EUR_USD_URL,
  convertUsdToEur,
  fetchEurUsdRate,
  formatEurEquivalent,
  formatEurRateTooltip,
  formatEurRowTooltip,
  isEurUsdRateFresh,
  parseBinanceEurUsdtPayload,
  parseFrankfurterEurUsdPayload,
  readCachedEurUsdRate,
  resetEurUsdRateMemoryCacheForTests,
  writeCachedEurUsdRate,
  type EurUsdRateInfo,
  type StorageLike,
} from './eurRate';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe('EUR/USD passive reference rate helper', () => {
  it('converts USD to EUR accurately (eur = usd / rate) and formats unsigned/signed labels', () => {
    // 1 EUR = 1.0710 USD -> $1,071.00 = €1,000.00
    assert.equal(convertUsdToEur(1071, 1.071), 1000);
    assert.equal(convertUsdToEur(-535.5, 1.071), -500);
    assert.equal(convertUsdToEur(100, 0), null);
    assert.equal(convertUsdToEur(100, -1.08), null);
    assert.equal(convertUsdToEur(Number.NaN, 1.08), null);
    assert.equal(convertUsdToEur(100, Number.POSITIVE_INFINITY), null);

    assert.equal(formatEurEquivalent(10710, 1.071), '≈ €10,000.00');
    assert.equal(formatEurEquivalent(214.2, 1.071, { signed: true }), '≈ +€200.00');
    assert.equal(formatEurEquivalent(-214.2, 1.071, { signed: true }), '≈ -€200.00');
    assert.equal(formatEurEquivalent(-0.001, 1.071, { signed: true }), '≈ +€0.00');
    assert.equal(formatEurEquivalent(500, null), null);
  });

  it('validates Frankfurter v2 and Binance EURUSDT payloads and rejects malformed or non-positive rates', () => {
    const now = Date.UTC(2026, 11, 25, 10, 0, 0);

    const validFrankfurter = parseFrankfurterEurUsdPayload(
      { date: '2026-12-24', base: 'EUR', quote: 'USD', rate: 1.071 },
      now
    );
    assert.deepEqual(validFrankfurter, {
      rate: 1.071,
      date: '2026-12-24',
      source: 'frankfurter',
      fetchedAt: now,
    });

    // Reject wrong currency pair, non-positive, NaN, string rate, or malformed payload
    assert.equal(
      parseFrankfurterEurUsdPayload({ date: '2026-12-24', base: 'USD', quote: 'EUR', rate: 0.93 }, now),
      null
    );
    assert.equal(
      parseFrankfurterEurUsdPayload({ date: '2026-12-24', base: 'EUR', quote: 'GBP', rate: 0.85 }, now),
      null
    );
    assert.equal(
      parseFrankfurterEurUsdPayload({ date: '2026-12-24', base: 'EUR', quote: 'USD', rate: 0 }, now),
      null
    );
    assert.equal(
      parseFrankfurterEurUsdPayload({ date: '2026-12-24', base: 'EUR', quote: 'USD', rate: -1.07 }, now),
      null
    );
    assert.equal(
      parseFrankfurterEurUsdPayload({ date: '2026-12-24', base: 'EUR', quote: 'USD', rate: '1.07' }, now),
      null
    );
    assert.equal(parseFrankfurterEurUsdPayload(null, now), null);

    // Binance EURUSDT fallback validation
    const validBinance = parseBinanceEurUsdtPayload(
      { symbol: 'EURUSDT', price: '1.08450000' },
      now
    );
    assert.deepEqual(validBinance, {
      rate: 1.0845,
      date: '2026-12-25',
      source: 'EURUSDT',
      fetchedAt: now,
    });
    assert.equal(parseBinanceEurUsdtPayload({ symbol: 'BTCUSDT', price: '95000' }, now), null);
    assert.equal(parseBinanceEurUsdtPayload({ symbol: 'EURUSDT', price: '0' }, now), null);
    assert.equal(parseBinanceEurUsdtPayload({ symbol: 'EURUSDT', price: '-1.05' }, now), null);
    assert.equal(parseBinanceEurUsdtPayload({ symbol: 'EURUSDT', price: 'abc' }, now), null);
  });

  it('caches fetched rates in localStorage for 6 hours and re-fetches only after TTL expiry', async () => {
    resetEurUsdRateMemoryCacheForTests();
    const storage = createMemoryStorage();
    const t0 = Date.UTC(2026, 11, 25, 10, 0, 0);
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ date: '2026-12-24', base: 'EUR', quote: 'USD', rate: 1.071 }),
      } as Response;
    }) as typeof fetch;

    // Initial fetch hits Frankfurter and populates localStorage cache
    const first = await fetchEurUsdRate({
      fetchImpl: mockFetch,
      storage,
      nowMs: t0,
      bypassMemoryCache: true,
    });
    assert.equal(requestedUrls.length, 1);
    assert.equal(requestedUrls[0], FRANKFURTER_EUR_USD_URL);
    assert.equal(first?.rate, 1.071);
    assert.equal(first?.source, 'frankfurter');

    const stored = readCachedEurUsdRate(storage);
    assert.deepEqual(stored, first);
    assert.equal(isEurUsdRateFresh(stored, t0 + EUR_USD_RATE_TTL_MS - 1000), true);
    assert.equal(isEurUsdRateFresh(stored, t0 + EUR_USD_RATE_TTL_MS), false);

    // Within 6-hour TTL: returns cached value with ZERO network requests
    const second = await fetchEurUsdRate({
      fetchImpl: mockFetch,
      storage,
      nowMs: t0 + 3 * 60 * 60 * 1000,
      bypassMemoryCache: true,
    });
    assert.equal(requestedUrls.length, 1);
    assert.deepEqual(second, first);

    // After 6-hour TTL expires: re-fetches Frankfurter
    const third = await fetchEurUsdRate({
      fetchImpl: mockFetch,
      storage,
      nowMs: t0 + EUR_USD_RATE_TTL_MS + 1000,
      bypassMemoryCache: true,
    });
    assert.equal(requestedUrls.length, 2);
    assert.equal(third?.fetchedAt, t0 + EUR_USD_RATE_TTL_MS + 1000);
  });

  it('falls back to Binance EURUSDT when Frankfurter fails and no cache exists, preserves stale cache otherwise, and fails silently when both fail', async () => {
    resetEurUsdRateMemoryCacheForTests();
    const t0 = Date.UTC(2026, 11, 25, 12, 0, 0);

    // 1. Frankfurter fails + empty cache -> falls back to Binance EURUSDT
    const emptyStorage = createMemoryStorage();
    const urls1: string[] = [];
    const fallbackFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls1.push(url);
      if (url === FRANKFURTER_EUR_USD_URL) {
        return { ok: false, status: 503, json: async () => ({}) } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ symbol: 'EURUSDT', price: '1.0825' }),
      } as Response;
    }) as typeof fetch;

    const fallbackRate = await fetchEurUsdRate({
      fetchImpl: fallbackFetch,
      storage: emptyStorage,
      nowMs: t0,
      bypassMemoryCache: true,
    });
    assert.deepEqual(urls1, [FRANKFURTER_EUR_USD_URL, BINANCE_EURUSDT_URL]);
    assert.equal(fallbackRate?.rate, 1.0825);
    assert.equal(fallbackRate?.source, 'EURUSDT');
    assert.ok(emptyStorage.store.has(EUR_USD_RATE_CACHE_KEY));

    // 2. Frankfurter fails + stale cached rate exists -> reuses stale cache without hitting Binance
    const staleStorage = createMemoryStorage();
    const staleEntry: EurUsdRateInfo = {
      rate: 1.069,
      date: '2026-12-23',
      source: 'frankfurter',
      fetchedAt: t0 - EUR_USD_RATE_TTL_MS - 60_000,
    };
    writeCachedEurUsdRate(staleEntry, staleStorage);

    const urls2: string[] = [];
    const failingFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      urls2.push(String(input));
      throw new Error('Network offline');
    }) as typeof fetch;

    const reused = await fetchEurUsdRate({
      fetchImpl: failingFetch,
      storage: staleStorage,
      nowMs: t0,
      bypassMemoryCache: true,
    });
    assert.deepEqual(urls2, [FRANKFURTER_EUR_USD_URL]);
    assert.deepEqual(reused, staleEntry);

    // 3. Both endpoints fail + empty cache -> silently returns null (no thrown error)
    const noCacheResult = await fetchEurUsdRate({
      fetchImpl: failingFetch,
      storage: createMemoryStorage(),
      nowMs: t0,
      bypassMemoryCache: true,
    });
    assert.equal(noCacheResult, null);
  });

  it('hides all EUR equivalent labels and tooltips when Privacy mode is enabled', () => {
    const rateInfo: EurUsdRateInfo = {
      rate: 1.071,
      date: '2026-12-24',
      source: 'frankfurter',
      fetchedAt: Date.UTC(2026, 11, 25, 10, 0, 0),
    };

    // Visible mode
    assert.equal(formatEurEquivalent(10710, rateInfo.rate, { privacyMode: false }), '≈ €10,000.00');
    assert.equal(
      formatEurRateTooltip(rateInfo, { privacyMode: false }),
      '1 EUR = 1.0710 USD · 2026-12-24 (current spot rate)'
    );
    assert.equal(
      formatEurRateTooltip(rateInfo, { historical: true, privacyMode: false }),
      '1 EUR = 1.0710 USD · 2026-12-24 (current spot rate, not historical per-trade FX)'
    );
    assert.equal(
      formatEurRowTooltip(5355, rateInfo, { privacyMode: false }),
      '≈ €5,000.00 · 1 EUR = 1.0710 USD · 2026-12-24 (current spot rate)'
    );
    assert.equal(
      formatEurRowTooltip(-107.1, rateInfo, { signed: true, historical: true, privacyMode: false }),
      '≈ -€100.00 · 1 EUR = 1.0710 USD · 2026-12-24 (current spot rate, not historical per-trade FX)'
    );

    // Privacy mode masks / omits every EUR label and tooltip completely
    assert.equal(formatEurEquivalent(10710, rateInfo.rate, { privacyMode: true }), null);
    assert.equal(
      formatEurEquivalent(214.2, rateInfo.rate, { signed: true, privacyMode: true }),
      null
    );
    assert.equal(formatEurRateTooltip(rateInfo, { privacyMode: true }), undefined);
    assert.equal(formatEurRateTooltip(rateInfo, { historical: true, privacyMode: true }), undefined);
    assert.equal(formatEurRowTooltip(5355, rateInfo, { privacyMode: true }), undefined);
    assert.equal(
      formatEurRowTooltip(-107.1, rateInfo, { signed: true, historical: true, privacyMode: true }),
      undefined
    );
  });
});
