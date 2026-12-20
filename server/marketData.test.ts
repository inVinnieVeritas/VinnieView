import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_BRIEF_PORTFOLIO_ITEMS,
  MAX_BRIEF_WATCHLIST_ITEMS,
} from './firestoreRest.ts';
import {
  MAX_DEX_QUOTE_CACHE_ENTRIES,
  MAX_KLINES_CACHE_ENTRIES,
  aggregateDailyToMonthly,
  aggregateDailyToWeekly,
  aggregateHourlyTo4h,
  createMarketDataService,
  getFuturesRootServer,
  getYahooIntervalSpec,
  inferPricePrecision,
  isValidServerAlertSymbol,
  isYahooInstrumentSymbol,
  mapIntervalToGeckoTerminal,
  normalizeBinanceExchangeInfo,
  normalizeBinanceKlineRows,
  normalizeDexScreenerPairs,
  normalizeGeckoTerminalRows,
  normalizeKrakenAssetCodeServer,
  normalizeKrakenOhlcRows,
  normalizeKucoinCandleRows,
  normalizeYahooChartBars,
  sanitizeBriefPortfolioServer,
  sanitizeBriefWatchlistServer,
  stepSizeToPrecision,
  type OhlcBarRecord,
} from './marketData.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const POOL_LOW = 'PoolLowLiq1111111111111111111111';
const POOL_HIGH = 'PoolHighLiq222222222222222222222';
const POOL_CA = 'PoolCa11111111111111111111111111';
const POOL_CACHED = 'PoolCached1111111111111111111111';
const POOL_DS = 'PoolDS11111111111111111111111111';
const POOL_GT = 'PoolGT11111111111111111111111111';
const POOL_OHLCV = 'PoolOhlcv11111111111111111111111';

// ============================================================================
// Pure Validators & Sanitizers
// ============================================================================

test('isYahooInstrumentSymbol and getFuturesRootServer classify stocks, futures, and crypto', () => {
  assert.equal(isYahooInstrumentSymbol('AAPL'), true);
  assert.equal(isYahooInstrumentSymbol('BRK-B'), true);
  assert.equal(isYahooInstrumentSymbol('^GSPC'), true);
  assert.equal(isYahooInstrumentSymbol('ES1!'), true);
  assert.equal(isYahooInstrumentSymbol('NQ=F'), true);

  assert.equal(isYahooInstrumentSymbol('KRAKEN:BTC-USD'), false);
  assert.equal(isYahooInstrumentSymbol('ETH/USDT'), false);
  assert.equal(isYahooInstrumentSymbol(''), false);

  assert.equal(getFuturesRootServer('ES1!'), 'ES');
  assert.equal(getFuturesRootServer('NQ=F'), 'NQ');
  assert.equal(getFuturesRootServer('AAPL'), null);
  assert.equal(getFuturesRootServer('BTCUSDT'), null);
});

test('isValidServerAlertSymbol validates all supported venues and rejects malformed input', () => {
  assert.equal(isValidServerAlertSymbol('BTCUSDT'), true);
  assert.equal(isValidServerAlertSymbol('HYPE/USDT'), true);
  assert.equal(isValidServerAlertSymbol('KRAKEN:BTC-USD'), true);
  assert.equal(isValidServerAlertSymbol('KUCOIN:ETH-USDT'), true);
  assert.equal(isValidServerAlertSymbol('OKX:SOL-USDT'), true);
  assert.equal(
    isValidServerAlertSymbol('DEX:solana:BONK:3ne4mWqdYuNiYrYZC9TrA3FcfuFdErghH97vNPbjicr1'),
    true
  );
  assert.equal(isValidServerAlertSymbol('AAPL'), true);
  assert.equal(isValidServerAlertSymbol('ES1!'), true);

  assert.equal(isValidServerAlertSymbol(''), false);
  assert.equal(isValidServerAlertSymbol('   '), false);
  assert.equal(isValidServerAlertSymbol('A'.repeat(111)), false);
  assert.equal(isValidServerAlertSymbol('DROP TABLE;'), false);
});

test('sanitizeBriefWatchlistServer trims, deduplicates, drops invalid entries, and enforces cap', () => {
  assert.deepEqual(sanitizeBriefWatchlistServer(null), []);
  assert.deepEqual(
    sanitizeBriefWatchlistServer([
      ' BTCUSDT ',
      'BTCUSDT',
      'AAPL',
      '',
      123,
      'BAD SYMBOL!!;',
      'KRAKEN:ETH-USD',
    ]),
    ['BTCUSDT', 'AAPL', 'KRAKEN:ETH-USD']
  );

  const many = Array.from({ length: MAX_BRIEF_WATCHLIST_ITEMS + 20 }, (_, i) => `SYM${i}`);
  assert.equal(sanitizeBriefWatchlistServer(many).length, MAX_BRIEF_WATCHLIST_ITEMS);
});

test('sanitizeBriefPortfolioServer validates holdings, normalizes currency, and enforces cap', () => {
  assert.deepEqual(sanitizeBriefPortfolioServer('not-an-array'), []);
  assert.deepEqual(
    sanitizeBriefPortfolioServer([
      {
        symbol: ' BTCUSDT ',
        assetType: 'crypto',
        quantity: 1.5,
        avgBuyPrice: 50000,
        currency: 'eur',
      },
      {
        symbol: 'AAPL',
        assetType: 'stock',
        quantity: 10,
        avgBuyPrice: 0,
        currency: 'INVALID_123',
      },
      { symbol: 'ETHUSDT', quantity: 0, avgBuyPrice: 3000 },
      { symbol: 'SOLUSDT', quantity: 5, avgBuyPrice: -10 },
      { symbol: 'BAD;SQL', quantity: 2, avgBuyPrice: 10 },
      null,
    ]),
    [
      {
        symbol: 'BTCUSDT',
        assetType: 'crypto',
        quantity: 1.5,
        avgBuyPrice: 50000,
        currency: 'EUR',
      },
      {
        symbol: 'AAPL',
        assetType: 'stock',
        quantity: 10,
        avgBuyPrice: 0,
        currency: 'USD',
      },
    ]
  );

  const many = Array.from({ length: MAX_BRIEF_PORTFOLIO_ITEMS + 15 }, (_, i) => ({
    symbol: `T${i}`,
    quantity: 1,
    avgBuyPrice: 10,
  }));
  assert.equal(sanitizeBriefPortfolioServer(many).length, MAX_BRIEF_PORTFOLIO_ITEMS);
});

// ============================================================================
// Pure Exchange Normalizers & Timeframe Aggregators
// ============================================================================

test('stepSizeToPrecision and inferPricePrecision derive expected decimals', () => {
  assert.equal(stepSizeToPrecision('0.01000000', 4), 2);
  assert.equal(stepSizeToPrecision('1.00000000', 4), 0);
  assert.equal(stepSizeToPrecision('0.00001', 2), 5);
  assert.equal(stepSizeToPrecision(undefined, 3), 3);

  assert.equal(inferPricePrecision(2500), 2);
  assert.equal(inferPricePrecision(42.5), 3);
  assert.equal(inferPricePrecision(2.5), 4);
  assert.equal(inferPricePrecision(0.05), 6);
  assert.equal(inferPricePrecision(0.000042), 8);
});

test('normalizeBinanceExchangeInfo filters spot TRADING pairs and prioritizes flagship bases', () => {
  const normalized = normalizeBinanceExchangeInfo([
    {
      symbol: 'ZZZZUSDT',
      status: 'TRADING',
      baseAsset: 'ZZZZ',
      quoteAsset: 'USDT',
      isSpotTradingAllowed: true,
      filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.001000' }],
    },
    {
      symbol: 'BTCUSDT',
      status: 'TRADING',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      isSpotTradingAllowed: true,
      filters: [
        { filterType: 'PRICE_FILTER', tickSize: '0.010000' },
        { filterType: 'LOT_SIZE', stepSize: '0.000010' },
      ],
    },
    {
      symbol: 'ETHBTC',
      status: 'TRADING',
      baseAsset: 'ETH',
      quoteAsset: 'BTC',
      isSpotTradingAllowed: true,
    },
    {
      symbol: 'HALTUSDT',
      status: 'BREAK',
      baseAsset: 'HALT',
      quoteAsset: 'USDT',
      isSpotTradingAllowed: true,
    },
  ]);

  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].symbol, 'BTCUSDT');
  assert.equal(normalized[0].pricePrecision, 2);
  assert.equal(normalized[0].volumePrecision, 5);
  assert.equal(normalized[1].symbol, 'ZZZZUSDT');
  assert.equal(normalized[1].pricePrecision, 3);
});

test('normalizeKrakenAssetCodeServer resolves legacy X/Z prefixes and aliases', () => {
  assert.equal(normalizeKrakenAssetCodeServer('XXBT'), 'BTC');
  assert.equal(normalizeKrakenAssetCodeServer('XBT'), 'BTC');
  assert.equal(normalizeKrakenAssetCodeServer('ZUSD'), 'USD');
  assert.equal(normalizeKrakenAssetCodeServer('XXDG'), 'DOGE');
  assert.equal(normalizeKrakenAssetCodeServer('XETH'), 'ETH');
  assert.equal(normalizeKrakenAssetCodeServer('SOL'), 'SOL');
});

test('candle normalizers parse Kraken, KuCoin, Binance, GeckoTerminal, and Yahoo rows accurately', () => {
  // Kraken: [timeSec, open, high, low, close, vwap, volume, count]
  const krakenBars = normalizeKrakenOhlcRows([
    [1700003600, '102', '105', '101', '104', '103', '20', 5],
    [1700000000, '100', '103', '99', '102', '101', '15', 4],
  ]);
  assert.equal(krakenBars.length, 2);
  assert.equal(krakenBars[0].timestamp, 1700000000 * 1000);
  assert.equal(krakenBars[0].close, 102);

  // KuCoin: [timeSec, open, close, high, low, volume, turnover] (note close before high/low!)
  const kucoinBars = normalizeKucoinCandleRows([
    ['1700003600', '102', '104', '106', '100', '25', '2500'],
    ['1700000000', '100', '102', '105', '98', '10', '1000'],
  ]);
  assert.equal(kucoinBars.length, 2);
  assert.deepEqual(kucoinBars[0], {
    timestamp: 1700000000 * 1000,
    open: 100,
    high: 105,
    low: 98,
    close: 102,
    volume: 10,
  });

  // Binance / OKX rows
  const binanceBars = normalizeBinanceKlineRows([
    [1700000000000, '10', '12', '9', '11', '500'],
    ['bad'],
  ]);
  assert.equal(binanceBars.length, 1);
  assert.equal(binanceBars[0].close, 11);

  // GeckoTerminal rows (seconds -> ms)
  const geckoBars = normalizeGeckoTerminalRows([
    [1700000000, 1.5, 1.8, 1.4, 1.7, 900],
  ]);
  assert.equal(geckoBars.length, 1);
  assert.equal(geckoBars[0].timestamp, 1700000000 * 1000);

  // Yahoo chart payload (timestamps, quote)
  const yahooBars = normalizeYahooChartBars([1700000000, 1700003600], {
    open: [200, null],
    high: [205, 210],
    low: [198, 200],
    close: [204, 208],
    volume: [1000, 500],
  });
  assert.equal(yahooBars.length, 1);
  assert.equal(yahooBars[0].close, 204);
});

test('timeframe aggregators roll up daily -> weekly/monthly and hourly -> 4h correctly', () => {
  const daily: OhlcBarRecord[] = [
    // Mon 2024-01-01, Tue 2024-01-02, Mon 2024-01-08, Thu 2024-02-01
    { timestamp: Date.UTC(2024, 0, 1), open: 10, high: 12, low: 9, close: 11, volume: 100 },
    { timestamp: Date.UTC(2024, 0, 2), open: 11, high: 15, low: 10, close: 14, volume: 150 },
    { timestamp: Date.UTC(2024, 0, 8), open: 14, high: 16, low: 13, close: 15, volume: 200 },
    { timestamp: Date.UTC(2024, 1, 1), open: 15, high: 20, low: 14, close: 19, volume: 300 },
  ];

  const weekly = aggregateDailyToWeekly(daily);
  assert.equal(weekly.length, 3);
  assert.equal(weekly[0].open, 10);
  assert.equal(weekly[0].high, 15);
  assert.equal(weekly[0].low, 9);
  assert.equal(weekly[0].close, 14);
  assert.equal(weekly[0].volume, 250);

  const monthly = aggregateDailyToMonthly(daily);
  assert.equal(monthly.length, 2);
  assert.equal(monthly[0].timestamp, Date.UTC(2024, 0, 1));
  assert.equal(monthly[0].close, 15);
  assert.equal(monthly[0].volume, 450);
  assert.equal(monthly[1].timestamp, Date.UTC(2024, 1, 1));
  assert.equal(monthly[1].volume, 300);

  const hourly: OhlcBarRecord[] = [
    { timestamp: Date.UTC(2024, 0, 1, 0), open: 100, high: 102, low: 99, close: 101, volume: 10 },
    { timestamp: Date.UTC(2024, 0, 1, 2), open: 101, high: 108, low: 100, close: 106, volume: 20 },
    { timestamp: Date.UTC(2024, 0, 1, 4), open: 106, high: 107, low: 104, close: 105, volume: 30 },
  ];
  const fourHour = aggregateHourlyTo4h(hourly);
  assert.equal(fourHour.length, 2);
  assert.equal(fourHour[0].high, 108);
  assert.equal(fourHour[0].close, 106);
  assert.equal(fourHour[0].volume, 30);
  assert.equal(fourHour[1].timestamp, Date.UTC(2024, 0, 1, 4));
});

test('normalizeDexScreenerPairs filters unsupported chains, ranks exact matches, and deduplicates by base token', () => {
  const results = normalizeDexScreenerPairs(
    [
      {
        chainId: 'unsupported-chain',
        pairAddress: '0x0000000000000000000000000000000000000000',
        baseToken: { address: '0xA', symbol: 'BONK' },
        quoteToken: { symbol: 'USDC' },
        priceUsd: '0.00002',
        liquidity: { usd: 500_000 },
        volume: { h24: 1_000_000 },
      },
      {
        chainId: 'solana',
        pairAddress: POOL_LOW,
        baseToken: { address: 'MintBonk111111111111111111111111', symbol: 'BONK' },
        quoteToken: { symbol: 'SOL' },
        priceUsd: '0.00002',
        liquidity: { usd: 60_000 },
        volume: { h24: 100_000 },
      },
      {
        chainId: 'solana',
        pairAddress: POOL_HIGH,
        baseToken: { address: 'MintBonk111111111111111111111111', symbol: 'BONK' },
        quoteToken: { symbol: 'USDC' },
        priceUsd: '0.000021',
        liquidity: { usd: 2_500_000 },
        volume: { h24: 4_000_000 },
      },
    ],
    'BONK'
  );

  assert.equal(results.length, 1);
  assert.equal(results[0].symbol, `DEX:solana:BONK:${POOL_HIGH}`);
  assert.equal(results[0].poolAddress, POOL_HIGH);
});

test('mapIntervalToGeckoTerminal and getYahooIntervalSpec map intervals consistently', () => {
  assert.deepEqual(mapIntervalToGeckoTerminal('4h'), {
    timeframe: 'hour',
    aggregate: '4',
    aggregateMode: 'none',
  });
  assert.deepEqual(mapIntervalToGeckoTerminal('1w'), {
    timeframe: 'day',
    aggregate: '1',
    aggregateMode: 'weekly',
  });
  assert.deepEqual(getYahooIntervalSpec('4h'), {
    yahooInterval: '1h',
    initialRange: '1y',
    pageWindowSec: 180 * 86400,
    maxLookbackSec: 720 * 86400,
    resample4h: true,
  });
});

// ============================================================================
// Bounded Caches (TTL & Eviction)
// ============================================================================

test('marketData bounded caches enforce TTL expiry, UTC midnight rollover, and max-size eviction', () => {
  const clock = Date.UTC(2025, 0, 15, 23, 50, 0);
  const service = createMarketDataService({ nowMs: () => clock });

  // klinesCache TTL + eviction
  service.setCachedKlines('BTCUSDT:1h:latest', {
    bars: [{ timestamp: clock, open: 1, high: 2, low: 1, close: 2, volume: 10 }],
    pricePrecision: 2,
    volumePrecision: 4,
    cachedAt: clock,
    ttl: 10_000,
  });
  assert.ok(service.getCachedKlines('BTCUSDT:1h:latest', clock + 5_000));
  assert.equal(service.getCachedKlines('BTCUSDT:1h:latest', clock + 10_000), null);

  for (let i = 0; i < MAX_KLINES_CACHE_ENTRIES + 5; i += 1) {
    service.setCachedKlines(`K:${i}`, {
      bars: [],
      pricePrecision: 2,
      volumePrecision: 2,
      cachedAt: clock,
      ttl: 60_000,
    });
  }
  assert.equal(service.klinesCache.size, MAX_KLINES_CACHE_ENTRIES + 1);
  assert.equal(service.klinesCache.has('BTCUSDT:1h:latest'), false);

  // dexQuoteCache eviction (>= 500)
  for (let i = 0; i < MAX_DEX_QUOTE_CACHE_ENTRIES + 5; i += 1) {
    service.setDexQuoteCacheEntry(
      `DEX:solana:TOK:Pool${String(i).padStart(20, '0')}`,
      {
        symbol: `DEX:solana:TOK:Pool${String(i).padStart(20, '0')}`,
        price: 1,
        changePct: 0,
        volume24h: 100,
        updatedAt: clock,
      },
      clock
    );
  }
  assert.equal(service.dexQuoteCache.size, MAX_DEX_QUOTE_CACHE_ENTRIES);
  assert.equal(service.dexQuoteCache.has(`DEX:solana:TOK:Pool${'0'.padStart(20, '0')}`), false);

  // utcDayOpenCache invalidates across UTC day key rollover and TTL expiry
  service.setCachedUtcDayOpen('KUCOIN:BTC-USDT', '2025-01-15', 95000, clock);
  assert.equal(
    service.getCachedUtcDayOpen('KUCOIN:BTC-USDT', '2025-01-15', clock + 5 * 60_000),
    95000
  );
  // Next UTC date misses immediately even if only 20 minutes later
  assert.equal(
    service.getCachedUtcDayOpen('KUCOIN:BTC-USDT', '2025-01-16', clock + 20 * 60_000),
    null
  );
  // Same UTC date after 6h TTL misses
  assert.equal(
    service.getCachedUtcDayOpen('KUCOIN:BTC-USDT', '2025-01-15', clock + 7 * 60 * 60_000),
    null
  );
});

// ============================================================================
// Offline Exchange Adapters & Fallbacks
// ============================================================================

test('Binance adapters cache catalog, serve stale tickers on outage, and fallback to 1D kline on tradingDay miss', async () => {
  let clock = 1_700_000_000_000;
  let exchangeInfoCalls = 0;
  let tickerFail = false;

  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/exchangeInfo')) {
      exchangeInfoCalls += 1;
      return jsonResponse({
        symbols: [
          {
            symbol: 'BTCUSDT',
            status: 'TRADING',
            baseAsset: 'BTC',
            quoteAsset: 'USDT',
            isSpotTradingAllowed: true,
          },
          {
            symbol: 'ETHUSDT',
            status: 'TRADING',
            baseAsset: 'ETH',
            quoteAsset: 'USDT',
            isSpotTradingAllowed: true,
          },
        ],
      });
    }
    if (url.includes('/ticker/24hr')) {
      if (tickerFail) return jsonResponse({ msg: 'outage' }, 503);
      return jsonResponse([
        {
          symbol: 'BTCUSDT',
          lastPrice: '100000',
          priceChangePercent: '2.5',
          highPrice: '101000',
          lowPrice: '98000',
          quoteVolume: '5000000',
        },
      ]);
    }
    if (url.includes('/ticker/tradingDay')) {
      // Return BTCUSDT only so ETHUSDT exercises the 1D kline fallback
      return jsonResponse([
        {
          symbol: 'BTCUSDT',
          openPrice: '98000',
          lastPrice: '100000',
          priceChangePercent: '2.04',
          highPrice: '101000',
          lowPrice: '97500',
          quoteVolume: '4200000',
        },
      ]);
    }
    if (url.includes('/klines') && url.includes('symbol=ETHUSDT')) {
      return jsonResponse([
        [clock - 3600_000, '3000', '3150', '2950', '3120', '100', clock, '310000'],
      ]);
    }
    return jsonResponse({}, 404);
  };

  const service = createMarketDataService({ fetchImpl, nowMs: () => clock });

  const pairs1 = await service.getBinancePairs();
  const pairs2 = await service.getBinancePairs();
  assert.equal(exchangeInfoCalls, 1);
  assert.equal(pairs1.pairs.length, 2);
  assert.equal(pairs2.bySymbol.has('ETHUSDT'), true);

  await service.getBinancePairs(true);
  assert.equal(exchangeInfoCalls, 2);

  // Stale ticker fallback after TTL expiry when upstream errors
  const snap1 = await service.getBinanceTickerSnapshots();
  assert.equal(snap1.get('BTCUSDT')?.price, 100000);
  clock += 30_000;
  tickerFail = true;
  const snap2 = await service.getBinanceTickerSnapshots();
  assert.equal(snap2.get('BTCUSDT')?.price, 100000);

  // Trading day snapshots pre-filter invalid symbol and fill ETHUSDT via 1D kline fallback
  const td = await service.getBinanceTradingDaySnapshots(['BTCUSDT', 'ETHUSDT', 'NONEXISTENTUSDT']);
  assert.equal(td.get('BTCUSDT')?.price, 100000);
  assert.equal(td.get('ETHUSDT')?.price, 3120);
  assert.equal(td.get('ETHUSDT')?.change24h, 4);
  assert.equal(td.has('NONEXISTENTUSDT'), false);
});

test('Kraken & KuCoin adapters map aliases, compute UTC change, and aggregate Kraken monthly klines', async () => {
  const clock = Date.UTC(2025, 3, 15, 12, 0, 0);
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('api.kraken.com/0/public/AssetPairs')) {
      return jsonResponse({
        error: [],
        result: {
          XXBTZUSD: {
            wsname: 'XBT/USD',
            base: 'XXBT',
            quote: 'ZUSD',
            pair_decimals: 1,
            lot_decimals: 8,
            status: 'online',
          },
        },
      });
    }
    if (url.includes('api.kraken.com/0/public/Ticker')) {
      return jsonResponse({
        error: [],
        result: {
          XXBTZUSD: {
            c: ['105000', '0.1'],
            o: '100000',
            h: ['106000', '106500'],
            l: ['99500', '99000'],
            v: ['50', '100'],
          },
        },
      });
    }
    if (url.includes('api.kraken.com/0/public/OHLC')) {
      return jsonResponse({
        error: [],
        result: {
          XXBTZUSD: [
            [Date.UTC(2025, 0, 1) / 1000, '90000', '95000', '89000', '94000', '92000', '10', 5],
            [Date.UTC(2025, 0, 15) / 1000, '94000', '99000', '93000', '98000', '96000', '20', 8],
            [Date.UTC(2025, 1, 1) / 1000, '98000', '102000', '97000', '101000', '100000', '15', 6],
          ],
          last: 123,
        },
      });
    }
    if (url.includes('api.kucoin.com/api/v1/symbols')) {
      return jsonResponse({
        code: '200000',
        data: [
          {
            symbol: 'ETH-USDT',
            baseCurrency: 'ETH',
            quoteCurrency: 'USDT',
            enableTrading: true,
            priceIncrement: '0.01',
            baseIncrement: '0.0001',
          },
        ],
      });
    }
    if (url.includes('api.kucoin.com/api/v1/market/candles')) {
      return jsonResponse({
        code: '200000',
        data: [
          [
            String(Math.floor(Date.UTC(2025, 3, 15, 0, 0, 0) / 1000)),
            '3000',
            '3150',
            '3200',
            '2980',
            '500',
            '1500000',
          ],
        ],
      });
    }
    return jsonResponse({}, 404);
  };

  const service = createMarketDataService({ fetchImpl, nowMs: () => clock });

  const krakenCatalog = await service.getKrakenPairs();
  assert.equal(krakenCatalog.byPairId.get('BTC-USD')?.upstreamKey, 'XXBTZUSD');

  const krakenSnaps = await service.getKrakenTickerSnapshots();
  assert.equal(krakenSnaps.get('BTC-USD')?.price, 105000);
  assert.equal(krakenSnaps.get('BTC-USD')?.change24h, 5);

  const krakenMonthly = await service.fetchKrakenKlinesServer('BTC-USD', '1M');
  assert.equal(krakenMonthly.bars.length, 2);
  assert.equal(krakenMonthly.bars[0].high, 99000);
  assert.equal(krakenMonthly.bars[0].volume, 30);

  const kucoinOpen = await service.getKucoinUtcDayOpen('ETH-USDT');
  assert.equal(kucoinOpen, 3000);

  const kucoinKlines = await service.fetchKucoinKlinesServer('ETH-USDT', '1d');
  assert.equal(kucoinKlines.bars.length, 1);
  assert.equal(kucoinKlines.bars[0].close, 3150);
});

test('DEX search falls back to DexScreener on GeckoTerminal miss and fetchDexKlines retries HTTP 429', async () => {
  const clock = 1_700_000_000_000;
  let geckoOhlcvCalls = 0;
  const sleeps: number[] = [];

  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('geckoterminal.com') && url.includes('/tokens/')) {
      return jsonResponse({ data: [] }, 404);
    }
    if (url.includes('dexscreener.com') && url.includes('/tokens/')) {
      return jsonResponse({
        pairs: [
          {
            chainId: 'solana',
            pairAddress: POOL_CA,
            baseToken: {
              address: 'Mint11111111111111111111111111111111111111',
              symbol: 'GRASS',
            },
            quoteToken: { symbol: 'USDC' },
            priceUsd: '2.5',
            liquidity: { usd: 8000 },
            volume: { h24: 15000 },
          },
        ],
      });
    }
    if (url.includes('geckoterminal.com') && url.includes('/ohlcv/')) {
      geckoOhlcvCalls += 1;
      if (geckoOhlcvCalls === 1) {
        return jsonResponse({ error: 'rate limited' }, 429);
      }
      return jsonResponse({
        data: {
          attributes: {
            ohlcv_list: [[1700000000, 2.4, 2.6, 2.3, 2.5, 1000]],
          },
        },
      });
    }
    return jsonResponse({}, 404);
  };

  const service = createMarketDataService({
    fetchImpl,
    nowMs: () => clock,
    sleepMs: async (ms) => {
      sleeps.push(ms);
    },
  });

  const found = await service.searchDexTokens('Mint11111111111111111111111111111111111111');
  assert.equal(found.length, 1);
  assert.equal(found[0].symbol, `DEX:solana:GRASS:${POOL_CA}`);

  const klines = await service.fetchDexKlines('solana', POOL_CA, '1h');
  assert.equal(geckoOhlcvCalls, 2);
  assert.deepEqual(sleeps, [1200]);
  assert.equal(klines.bars.length, 1);
  assert.equal(klines.bars[0].close, 2.5);
});

test('Yahoo adapters handle futures search fallback, quote caching, and 4h resampling', async () => {
  const clock = 1_700_000_000_000;
  let chartCalls = 0;

  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/v1/finance/search')) {
      return jsonResponse({ quotes: [] });
    }
    if (url.includes('/v8/finance/chart/ES%3DF')) {
      chartCalls += 1;
      return jsonResponse({
        chart: {
          result: [
            {
              meta: {
                currency: 'USD',
                regularMarketPrice: 5250,
                chartPreviousClose: 5000,
                regularMarketDayHigh: 5260,
                regularMarketDayLow: 5190,
                regularMarketVolume: 120000,
              },
              timestamp: [
                Date.UTC(2025, 0, 2, 12) / 1000,
                Date.UTC(2025, 0, 2, 13) / 1000,
                Date.UTC(2025, 0, 2, 16) / 1000,
              ],
              indicators: {
                quote: [
                  {
                    open: [5200, 5210, 5230],
                    high: [5220, 5240, 5260],
                    low: [5190, 5205, 5225],
                    close: [5210, 5235, 5250],
                    volume: [100, 200, 300],
                  },
                ],
              },
            },
          ],
        },
      });
    }
    return jsonResponse({}, 404);
  };

  const service = createMarketDataService({ fetchImpl, nowMs: () => clock });

  const searchRes = await service.searchYahooStocks('ES1!');
  assert.equal(searchRes.length, 1);
  assert.equal(searchRes[0].symbol, 'ES1!');
  assert.equal(searchRes[0].quoteType, 'FUTURE');

  const q1 = await service.fetchYahooStockQuote('ES1!');
  const q2 = await service.fetchYahooStockQuote('ES=F');
  assert.equal(chartCalls, 1);
  assert.ok(q1);
  assert.ok(q2);
  assert.equal(q1.price, 5250);
  assert.ok(Math.abs(q1.changePct - ((5250 - 5235) / 5235) * 100) < 1e-6);
  assert.equal(q2.price, 5250);

  const klines4h = await service.fetchYahooStockKlines('ES1!', '4h');
  assert.equal(klines4h.bars.length, 2);
  assert.equal(klines4h.bars[0].volume, 300);
});

// ============================================================================
// Alert Multi-Venue Fetchers
// ============================================================================

test('fetchLatestAlertPrices fans out across all venues, verifies Binance fallback, and uses DEX cache + GeckoTerminal fallback', async () => {
  const clock = 1_700_000_000_000;
  const cachedDexSym = `DEX:solana:CACHED:${POOL_CACHED}`;
  const dsDexSym = `DEX:solana:TOK1:${POOL_DS}`;
  const gtDexSym = `DEX:solana:TOK2:${POOL_GT}`;

  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('data-api.binance.vision/api/v3/ticker/24hr')) {
      return jsonResponse([{ symbol: 'BTCUSDT', lastPrice: '99000' }]);
    }
    if (url.includes('ticker/price?symbol=HYPEUSDT')) {
      return jsonResponse({ symbol: 'HYPEUSDT', price: '24.5' });
    }
    if (url.includes('ticker/price?symbol=SPOOFUSDT')) {
      // Mismatched symbol returned by upstream must be rejected fail-closed!
      return jsonResponse({ symbol: 'BTCUSDT', price: '99000' });
    }
    if (url.includes('api.kraken.com/0/public/AssetPairs')) {
      return jsonResponse({
        error: [],
        result: {
          XXBTZUSD: { wsname: 'XBT/USD', base: 'XXBT', quote: 'ZUSD', status: 'online' },
        },
      });
    }
    if (url.includes('api.kraken.com/0/public/Ticker')) {
      return jsonResponse({
        error: [],
        result: {
          XXBTZUSD: { c: ['98900', '1'], o: '98000', h: ['99500'], l: ['97500'], v: ['10'] },
        },
      });
    }
    if (url.includes('api.kucoin.com/api/v1/market/allTickers')) {
      return jsonResponse({
        code: '200000',
        data: { ticker: [{ symbol: 'ETH-USDT', last: '3200', changeRate: '0.02' }] },
      });
    }
    if (url.includes('www.okx.com/api/v5/market/tickers')) {
      return jsonResponse({
        code: '0',
        data: [{ instId: 'SOL-USDT', last: '185', sodUtc0: '180' }],
      });
    }
    if (url.includes('dexscreener.com/latest/dex/pairs/solana/')) {
      return jsonResponse({
        pairs: [{ pairAddress: POOL_DS, priceUsd: '1.25' }],
      });
    }
    if (url.includes(`geckoterminal.com/api/v2/networks/solana/pools/${POOL_GT}`)) {
      return jsonResponse({
        data: { attributes: { base_token_price_usd: '0.75' } },
      });
    }
    if (url.includes('/v8/finance/chart/ES%3DF')) {
      return jsonResponse({
        chart: {
          result: [{ meta: { regularMarketPrice: 5400, chartPreviousClose: 5350 } }],
        },
      });
    }
    return jsonResponse({}, 404);
  };

  const service = createMarketDataService({ fetchImpl, nowMs: () => clock });
  service.setDexQuoteCacheEntry(
    cachedDexSym,
    {
      symbol: cachedDexSym,
      price: 4.2,
      changePct: 0,
      volume24h: 1000,
      updatedAt: clock,
    },
    clock
  );

  const prices = await service.fetchLatestAlertPrices(
    [
      'BTCUSDT',
      'HYPE/USDT',
      'SPOOFUSDT',
      'KRAKEN:BTC-USD',
      'KUCOIN:ETH-USDT',
      'OKX:SOL-USDT',
      cachedDexSym,
      dsDexSym,
      gtDexSym,
      'ES1!',
      'RATIO:ETHUSDT/BTCUSDT',
    ],
    {
      fetchRatioQuotes: async () => ({
        'RATIO:ETHUSDT/BTCUSDT': { price: 0.032 },
      }),
    }
  );

  assert.equal(prices.get('BTCUSDT'), 99000);
  assert.equal(prices.get('HYPE/USDT'), 24.5);
  assert.equal(prices.has('SPOOFUSDT'), false);
  assert.equal(prices.get('KRAKEN:BTC-USD'), 98900);
  assert.equal(prices.get('KUCOIN:ETH-USDT'), 3200);
  assert.equal(prices.get('OKX:SOL-USDT'), 185);
  assert.equal(prices.get(cachedDexSym), 4.2);
  assert.equal(prices.get(dsDexSym), 1.25);
  assert.equal(prices.get(gtDexSym), 0.75);
  assert.equal(prices.get('ES1!'), 5400);
  assert.equal(prices.get('RATIO:ETHUSDT/BTCUSDT'), 0.032);
});

test('fetchAlertTimeframeBars enforces intraday vs daily TTL, stale fallback, and ratio/DEX callbacks', async () => {
  let clock = 1_700_000_000_000;
  let binanceCalls = 0;
  let binanceFail = false;
  let dexQueued = false;

  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('data-api.binance.vision/api/v3/klines')) {
      binanceCalls += 1;
      if (binanceFail) throw new Error('network down');
      return jsonResponse([[clock - 60_000, '100', '105', '99', '104', '50']]);
    }
    if (url.includes(`geckoterminal.com/api/v2/networks/solana/pools/${POOL_OHLCV}/ohlcv/`)) {
      return jsonResponse({
        data: { attributes: { ohlcv_list: [[1700000000, 1, 2, 0.5, 1.5, 100]] } },
      });
    }
    return jsonResponse({}, 404);
  };

  const service = createMarketDataService({ fetchImpl, nowMs: () => clock });

  // Intraday 15m (25s TTL)
  const bars1 = await service.fetchAlertTimeframeBars('BTCUSDT', '15m');
  assert.equal(bars1.length, 1);
  assert.equal(binanceCalls, 1);

  clock += 10_000; // still within 25s TTL
  const bars2 = await service.fetchAlertTimeframeBars('BTCUSDT', '15m');
  assert.equal(bars2.length, 1);
  assert.equal(binanceCalls, 1);

  // Advance past 25s TTL and force error -> returns stale cached bars
  clock += 20_000;
  binanceFail = true;
  const staleBars = await service.fetchAlertTimeframeBars('BTCUSDT', '15m');
  assert.equal(staleBars.length, 1);
  assert.equal(staleBars[0].close, 104);
  assert.equal(binanceCalls, 2);

  // DEX route goes through injected enqueueDexFetch
  const dexBars = await service.fetchAlertTimeframeBars(`DEX:solana:TOK:${POOL_OHLCV}`, '1h', {
    enqueueDexFetch: async (fn) => {
      dexQueued = true;
      return fn();
    },
  });
  assert.equal(dexQueued, true);
  assert.equal(dexBars.length, 1);

  // Ratio route uses injected fetchRatioLegBars
  const ratioBars = await service.fetchAlertTimeframeBars('RATIO:ETHUSDT/BTCUSDT', '1d', {
    fetchRatioLegBars: async (leg) => ({
      bars: [
        {
          timestamp: Date.UTC(2025, 0, 1),
          open: leg === 'ETHUSDT' ? 3000 : 100000,
          high: leg === 'ETHUSDT' ? 3100 : 101000,
          low: leg === 'ETHUSDT' ? 2900 : 99000,
          close: leg === 'ETHUSDT' ? 3000 : 100000,
          volume: 10,
        },
      ],
    }),
  });
  assert.equal(ratioBars.length, 1);
  assert.ok(Math.abs(ratioBars[0].close - 0.03) < 1e-9);
});
