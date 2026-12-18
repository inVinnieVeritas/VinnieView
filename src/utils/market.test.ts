import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateDailyToMonthlyBars,
  aggregateDailyToWeeklyBars,
  aggregateHourlyTo4hBars,
  applyLivePriceToUtcDayQuote,
  buildLocalFuturesSearchMatches,
  computeAutoFitBarSpace,
  computeUtcDailyChange,
  dedupeOlderBars,
  extractTodayUtcDayOpen,
  formatSymbolDisplay,
  getAssetType,
  getDefaultCurrencyForSymbol,
  getFuturesRoot,
  getSymbolChainBadge,
  getSymbolSourceLabel,
  getSymbolVenueLabel,
  getUtcDayKey,
  getUtcDayStartMs,
  intervalToKrakenMinutes,
  intervalToKucoinType,
  intervalToOkxBar,
  intervalToPeriod,
  isBinanceSymbol,
  isDexSymbol,
  isExplicitDexOrAddressQuery,
  isFuturesSymbol,
  isKrakenSymbol,
  isKucoinSymbol,
  isOkxSymbol,
  isStockSymbol,
  isTradingViewFuturesSymbol,
  isYahooFuturesSymbol,
  mergeStockAndFuturesResults,
  normalizeBinanceKlines,
  normalizeBinancePairs,
  normalizeBinanceSymbol,
  normalizeGeckoTerminalOhlcv,
  normalizeKrakenAssetCode,
  normalizeKrakenOhlc,
  normalizeKucoinCandles,
  normalizeOkxCandles,
  parseBinanceWsKline,
  parseBinanceWsTicker,
  parseDexSymbol,
  parseKrakenSymbol,
  parseKucoinSymbol,
  parseOkxSymbol,
  parseOkxTickerDataItem,
  periodToInterval,
  stepSizeToPrecision,
  toYahooFinanceSymbol,
} from './market';

describe('Binance market utilities', () => {
  it('computes decimal precision from Binance tickSize and stepSize strings', () => {
    assert.equal(stepSizeToPrecision('0.01000000'), 2);
    assert.equal(stepSizeToPrecision('0.00010000'), 4);
    assert.equal(stepSizeToPrecision('1.00000000'), 0);
    assert.equal(stepSizeToPrecision('0.00000010'), 7);
    assert.equal(stepSizeToPrecision(undefined, 3), 3);
  });

  it('filters TRADING USDT, USDC, and EUR spot pairs and sorts defaults first', () => {
    const raw = [
      {
        symbol: 'ETHBTC',
        status: 'TRADING',
        baseAsset: 'ETH',
        quoteAsset: 'BTC',
        isSpotTradingAllowed: true,
      },
      {
        symbol: 'SOLUSDC',
        status: 'TRADING',
        baseAsset: 'SOL',
        quoteAsset: 'USDC',
        isSpotTradingAllowed: true,
        filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.01000000' }],
      },
      {
        symbol: 'OLDUSDT',
        status: 'BREAK',
        baseAsset: 'OLD',
        quoteAsset: 'USDT',
        isSpotTradingAllowed: true,
      },
      {
        symbol: 'BTCUSDT',
        status: 'TRADING',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        isSpotTradingAllowed: true,
        filters: [
          { filterType: 'PRICE_FILTER', tickSize: '0.01000000' },
          { filterType: 'LOT_SIZE', stepSize: '0.00001000' },
        ],
      },
      {
        symbol: 'BTCEUR',
        status: 'TRADING',
        baseAsset: 'BTC',
        quoteAsset: 'EUR',
        isSpotTradingAllowed: true,
        filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.01000000' }],
      },
    ];

    const pairs = normalizeBinancePairs(raw);
    assert.deepEqual(
      pairs.map((p) => p.symbol),
      ['BTCUSDT', 'BTCEUR', 'SOLUSDC']
    );
    assert.equal(pairs[0].pricePrecision, 2);
    assert.equal(pairs[0].volumePrecision, 5);
  });

  it('normalizes Binance kline rows into sorted, deduplicated klinecharts bars', () => {
    const rows = [
      [1700003600000, '36000.00', '36500.00', '35900.00', '36400.00', '125.5'],
      [1700000000000, '35500.00', '36100.00', '35400.00', '36000.00', '210.2'],
      [1700003600000, '36000.00', '36600.00', '35900.00', '36550.00', '140.0'], // duplicate newer
    ];

    const bars = normalizeBinanceKlines(rows);
    assert.equal(bars.length, 2);
    assert.equal(bars[0].timestamp, 1700000000000);
    assert.equal(bars[1].timestamp, 1700003600000);
    assert.equal(bars[1].close, 36550);
  });

  it('removes boundary duplicates when paginating older history with dedupeOlderBars', () => {
    const older = [
      { timestamp: 1000, open: 1, high: 2, low: 1, close: 2, volume: 10 },
      { timestamp: 2000, open: 2, high: 3, low: 2, close: 3, volume: 12 },
      { timestamp: 2000, open: 2, high: 3, low: 2, close: 3, volume: 12 },
      { timestamp: 3000, open: 3, high: 4, low: 3, close: 4, volume: 14 }, // boundary duplicate
    ];

    const cleaned = dedupeOlderBars(older, 3000);
    assert.deepEqual(
      cleaned.map((b) => b.timestamp),
      [1000, 2000]
    );
  });

  it('parses Binance single-stream kline WebSocket payloads', () => {
    const payload = {
      e: 'kline',
      s: 'BTCUSDT',
      k: {
        t: 1700000000000,
        s: 'BTCUSDT',
        i: '1h',
        o: '91000.50',
        h: '91500.00',
        l: '90800.00',
        c: '91250.25',
        v: '42.15',
      },
    };

    const parsed = parseBinanceWsKline(payload);
    assert.ok(parsed);
    assert.equal(parsed.symbol, 'BTCUSDT');
    assert.equal(parsed.interval, '1h');
    assert.equal(parsed.bar.timestamp, 1700000000000);
    assert.equal(parsed.bar.close, 91250.25);
  });

  it('parses Binance combined-stream 24hrTicker WebSocket payloads', () => {
    const payload = {
      stream: 'ethusdt@ticker',
      data: {
        e: '24hrTicker',
        s: 'ETHUSDT',
        c: '3250.45',
        P: '2.84',
        h: '3300.00',
        l: '3100.00',
        v: '98500.12',
      },
    };

    const quote = parseBinanceWsTicker(payload, 1700000000000);
    assert.ok(quote);
    assert.equal(quote.symbol, 'ETHUSDT');
    assert.equal(quote.price, 3250.45);
    assert.equal(quote.changePct, 2.84);
  });

  it('parses and formats canonical on-chain DEX symbols and GeckoTerminal OHLCV bars', () => {
    const grassSym = 'DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk';
    assert.equal(isDexSymbol(grassSym), true);
    assert.equal(isDexSymbol('BTCUSDT'), false);
    assert.equal(formatSymbolDisplay(grassSym), 'GRASS/USD');
    assert.equal(getSymbolChainBadge(grassSym), 'SOL');

    const parsed = parseDexSymbol(grassSym);
    assert.ok(parsed);
    assert.equal(parsed.network, 'solana');
    assert.equal(parsed.ticker, 'GRASS');
    assert.equal(parsed.poolAddress, 'GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk');

    const bars = normalizeGeckoTerminalOhlcv([
      [1700092800, 0.36, 0.38, 0.35, 0.37, 1500],
      [1700006400, 0.34, 0.37, 0.33, 0.36, 1200],
    ]);
    assert.equal(bars.length, 2);
    assert.equal(bars[0].timestamp, 1700006400000);
    assert.equal(bars[1].timestamp, 1700092800000);

    const weekly = aggregateDailyToWeeklyBars(bars);
    assert.equal(weekly.length, 1);
    assert.equal(weekly[0].open, 0.34);
    assert.equal(weekly[0].high, 0.38);
    assert.equal(weekly[0].low, 0.33);
    assert.equal(weekly[0].close, 0.37);
    assert.equal(weekly[0].volume, 2700);
  });

  it('classifies Binance crypto, DEX, and stock/ETF symbols and resamples 1h bars to 4h', () => {
    assert.equal(isBinanceSymbol('BTCUSDT'), true);
    assert.equal(isBinanceSymbol('BTCEUR'), true);
    assert.equal(isBinanceSymbol('AAPL'), false);

    assert.equal(isStockSymbol('AAPL'), true);
    assert.equal(isStockSymbol('BRK-B'), true);
    assert.equal(isStockSymbol('IWDA.AS'), true);
    assert.equal(isStockSymbol('^GSPC'), true);
    assert.equal(isStockSymbol('BTCUSDT'), false);
    assert.equal(isStockSymbol('DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk'), false);

    assert.equal(getAssetType('BTCUSDT'), 'crypto');
    assert.equal(getAssetType('AAPL'), 'stock');
    assert.equal(getDefaultCurrencyForSymbol('BTCEUR'), 'EUR');
    assert.equal(getDefaultCurrencyForSymbol('IWDA.AS'), 'EUR');
    assert.equal(getDefaultCurrencyForSymbol('AAPL'), 'USD');

    const baseTs = 1700006400000; // aligned to 4h UTC boundary (multiple of 14400000)
    const hourly = [
      { timestamp: baseTs, open: 100, high: 105, low: 99, close: 102, volume: 1000 },
      { timestamp: baseTs + 3_600_000, open: 102, high: 108, low: 101, close: 106, volume: 1500 },
      { timestamp: baseTs + 7_200_000, open: 106, high: 107, low: 98, close: 104, volume: 800 },
      { timestamp: baseTs + 14_400_000, open: 104, high: 112, low: 103, close: 111, volume: 2200 },
    ];
    const fourHour = aggregateHourlyTo4hBars(hourly);
    assert.equal(fourHour.length, 2);
    assert.equal(fourHour[0].timestamp, baseTs);
    assert.equal(fourHour[0].open, 100);
    assert.equal(fourHour[0].high, 108);
    assert.equal(fourHour[0].low, 98);
    assert.equal(fourHour[0].close, 104);
    assert.equal(fourHour[0].volume, 3300);
    assert.equal(fourHour[1].timestamp, baseTs + 14_400_000);
    assert.equal(fourHour[1].close, 111);
  });

  it('classifies OKX spot symbols, maps OKX intervals, and normalizes OKX candle rows', () => {
    assert.equal(isOkxSymbol('OKX:LIT-USDT'), true);
    assert.equal(isOkxSymbol('OKX:LIT-EUR'), true);
    assert.equal(isOkxSymbol('BTCUSDT'), false);
    assert.equal(isBinanceSymbol('OKX:LIT-USDT'), false);
    assert.equal(isStockSymbol('OKX:LIT-USDT'), false);
    assert.equal(getAssetType('OKX:LIT-USDT'), 'crypto');
    assert.equal(formatSymbolDisplay('OKX:LIT-USDT'), 'LIT-USDT');
    assert.equal(getDefaultCurrencyForSymbol('OKX:LIT-USDT'), 'USD');
    assert.equal(getDefaultCurrencyForSymbol('OKX:LIT-EUR'), 'EUR');
    assert.equal(getSymbolSourceLabel('OKX:LIT-USDT'), 'OKX');
    assert.equal(getSymbolSourceLabel('BTCUSDT'), 'Binance');
    assert.equal(getSymbolSourceLabel('AAPL'), 'Stock');
    assert.equal(
      getSymbolSourceLabel('DEX:eth:LIT:0x232cebd95a33941247d97268e5059268432b4ee2'),
      'DEX'
    );
    assert.equal(
      getSymbolChainBadge('DEX:eth:LIT:0x232cebd95a33941247d97268e5059268432b4ee2'),
      'ETH'
    );

    const parsed = parseOkxSymbol('OKX:LIT-USDT');
    assert.ok(parsed);
    assert.equal(parsed.instId, 'LIT-USDT');
    assert.equal(parsed.base, 'LIT');
    assert.equal(parsed.quote, 'USDT');

    assert.equal(intervalToOkxBar('1m'), '1m');
    assert.equal(intervalToOkxBar('1h'), '1H');
    assert.equal(intervalToOkxBar('4h'), '4H');
    assert.equal(intervalToOkxBar('1d'), '1Dutc');
    assert.equal(intervalToOkxBar('1w'), '1Wutc');
    assert.equal(intervalToOkxBar('1M'), '1Mutc');

    const okxRows = [
      ['1700003600000', '1.82', '1.90', '1.80', '1.88', '125000', '231000', '231000', '1'],
      ['1700000000000', '1.75', '1.84', '1.74', '1.82', '98000', '175000', '175000', '1'],
    ];
    const normalized = normalizeOkxCandles(okxRows);
    assert.equal(normalized.length, 2);
    assert.equal(normalized[0].timestamp, 1700000000000);
    assert.equal(normalized[1].timestamp, 1700003600000);
    assert.equal(normalized[1].close, 1.88);
  });

  it('supports 1M monthly timeframe mapping and aggregates daily bars into monthly UTC candles', () => {
    const period = intervalToPeriod('1M');
    assert.deepEqual(period, { type: 'month', span: 1 });
    assert.equal(periodToInterval(period), '1M');

    const daily = [
      { timestamp: Date.UTC(2025, 0, 5), open: 100, high: 112, low: 98, close: 108, volume: 500 },
      { timestamp: Date.UTC(2025, 0, 20), open: 108, high: 120, low: 104, close: 115, volume: 700 },
      { timestamp: Date.UTC(2025, 1, 3), open: 116, high: 125, low: 110, close: 122, volume: 650 },
    ];
    const monthly = aggregateDailyToMonthlyBars(daily);
    assert.equal(monthly.length, 2);
    assert.equal(monthly[0].timestamp, Date.UTC(2025, 0, 1));
    assert.equal(monthly[0].open, 100);
    assert.equal(monthly[0].high, 120);
    assert.equal(monthly[0].low, 98);
    assert.equal(monthly[0].close, 115);
    assert.equal(monthly[0].volume, 1200);
    assert.equal(monthly[1].timestamp, Date.UTC(2025, 1, 1));
    assert.equal(monthly[1].open, 116);
    assert.equal(monthly[1].close, 122);
  });

  it('computes adaptive auto-fit bar space for sparse (<90 bars) and deep (>=90 bars) charts', () => {
    // Sparse chart: 20 bars on 1200px pane -> floor((1200-80)/20) = 56, clamped to 44
    assert.equal(computeAutoFitBarSpace(1200, 20), 44);
    // Mid-sparse chart: 50 bars on 1200px pane -> floor((1200-80)/50) = 22
    assert.equal(computeAutoFitBarSpace(1200, 50), 22);
    // Deep history: 500 bars on 1200px pane -> floor(1200/120) = 10
    assert.equal(computeAutoFitBarSpace(1200, 500), 10);
    // Narrow viewport enforces minimum 8px barSpace
    assert.equal(computeAutoFitBarSpace(600, 500), 8);
    assert.equal(computeAutoFitBarSpace(400, 85), 8);
  });

  it('normalizes TradingView 1! continuous futures and direct =F tickers to Yahoo Finance symbols', () => {
    assert.equal(isTradingViewFuturesSymbol('ES1!'), true);
    assert.equal(isTradingViewFuturesSymbol('nq1!'), true);
    assert.equal(isTradingViewFuturesSymbol('GC1!'), true);
    assert.equal(isTradingViewFuturesSymbol('CL1!'), true);
    assert.equal(isTradingViewFuturesSymbol('BTC1!'), true);
    assert.equal(isTradingViewFuturesSymbol('ES=F'), false);
    assert.equal(isYahooFuturesSymbol('ES=F'), true);
    assert.equal(isYahooFuturesSymbol('gc=f'), true);
    assert.equal(isFuturesSymbol('ES1!'), true);
    assert.equal(isFuturesSymbol('ES=F'), true);
    assert.equal(isFuturesSymbol('AAPL'), false);

    assert.equal(getFuturesRoot('ES1!'), 'ES');
    assert.equal(getFuturesRoot('nq1!'), 'NQ');
    assert.equal(getFuturesRoot('GC=F'), 'GC');
    assert.equal(getFuturesRoot('AAPL'), null);

    assert.equal(toYahooFinanceSymbol('ES1!'), 'ES=F');
    assert.equal(toYahooFinanceSymbol('nq1!'), 'NQ=F');
    assert.equal(toYahooFinanceSymbol('GC1!'), 'GC=F');
    assert.equal(toYahooFinanceSymbol('CL1!'), 'CL=F');
    assert.equal(toYahooFinanceSymbol('BTC1!'), 'BTC=F');
    assert.equal(toYahooFinanceSymbol('ES=F'), 'ES=F');
    assert.equal(toYahooFinanceSymbol('aapl'), 'AAPL');

    // Routed through Yahoo Finance feed & displays user's chosen symbol cleanly
    assert.equal(isStockSymbol('ES1!'), true);
    assert.equal(isStockSymbol('es1!'), true);
    assert.equal(isStockSymbol('ES=F'), true);
    assert.equal(isStockSymbol('gc=f'), true);
    assert.equal(getAssetType('ES1!'), 'stock');
    assert.equal(getSymbolSourceLabel('ES1!'), 'Futures');
    assert.equal(getSymbolSourceLabel('ES=F'), 'Futures');
    assert.equal(getSymbolVenueLabel('ES1!'), 'Yahoo');
    assert.equal(getSymbolVenueLabel('NQ=F'), 'Yahoo');
    assert.equal(formatSymbolDisplay('ES1!'), 'ES1!');
    assert.equal(formatSymbolDisplay('ES=F'), 'ES=F');
  });

  it('builds instant local continuous futures search matches and merges live Yahoo results cleanly', () => {
    const namedContracts = [
      ['es1!', 'ES1!', 'ES=F'],
      ['NQ1!', 'NQ1!', 'NQ=F'],
      ['YM1!', 'YM1!', 'YM=F'],
      ['RTY1!', 'RTY1!', 'RTY=F'],
      ['GC1!', 'GC1!', 'GC=F'],
      ['SI1!', 'SI1!', 'SI=F'],
      ['CL1!', 'CL1!', 'CL=F'],
      ['NG1!', 'NG1!', 'NG=F'],
      ['ZB1!', 'ZB1!', 'ZB=F'],
      ['BTC1!', 'BTC1!', 'BTC=F'],
    ] as const;

    for (const [input, expectedSymbol, expectedYahoo] of namedContracts) {
      assert.equal(toYahooFinanceSymbol(input), expectedYahoo);
      const matches = buildLocalFuturesSearchMatches(input);
      assert.equal(matches.length, 1);
      assert.equal(matches[0].symbol, expectedSymbol);
      assert.equal(matches[0].quoteType, 'FUTURE');
      assert.equal(matches[0].assetType, 'stock');
    }

    // Direct =F notation preserved
    const directMatches = buildLocalFuturesSearchMatches('gc=f');
    assert.equal(directMatches.length, 1);
    assert.equal(directMatches[0].symbol, 'GC=F');
    assert.equal(directMatches[0].name, 'Gold Futures');

    // Arbitrary valid {ROOT}1! contract outside known table still resolves
    const customMatches = buildLocalFuturesSearchMatches('le1!');
    assert.equal(customMatches.length, 1);
    assert.equal(customMatches[0].symbol, 'LE1!');
    assert.equal(customMatches[0].quoteType, 'FUTURE');

    // Partial suffix prefix (e.g., YM1, ZB1, ES=) surfaces instant matches
    const partialYm = buildLocalFuturesSearchMatches('YM1');
    assert.ok(partialYm.some((m) => m.symbol === 'YM1!'));
    const partialEsEq = buildLocalFuturesSearchMatches('ES=');
    assert.ok(partialEsEq.some((m) => m.symbol === 'ES=F'));

    // Plain stock ticker does not inject false futures results ahead of equities
    assert.deepEqual(buildLocalFuturesSearchMatches('AAPL'), []);
    assert.deepEqual(buildLocalFuturesSearchMatches('CL'), []);

    // Merging upgrades metadata from live Yahoo results while preserving user's 1! symbol and deduping
    const merged = mergeStockAndFuturesResults('es1!', [
      {
        symbol: 'ES1!',
        name: 'E-Mini S&P 500 Dec 26',
        exchange: 'CME',
        quoteType: 'FUTURE',
        assetType: 'stock',
      },
      {
        symbol: 'MES=F',
        name: 'Micro E-mini S&P 500',
        exchange: 'CME',
        quoteType: 'FUTURE',
        assetType: 'stock',
      },
    ]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].symbol, 'ES1!');
    assert.equal(merged[0].name, 'E-Mini S&P 500 Dec 26');
    assert.equal(merged[1].symbol, 'MES=F');

    // Even when remote results are empty (e.g. transient error), local futures match still renders
    const fallbackMerged = mergeStockAndFuturesResults('CL1!', []);
    assert.equal(fallbackMerged.length, 1);
    assert.equal(fallbackMerged[0].symbol, 'CL1!');
    assert.equal(fallbackMerged[0].quoteType, 'FUTURE');
  });

  it('normalizes Binance slash pairs (HYPE/USDT -> HYPEUSDT) and accepts ETFs (SPY, QQQ) as Yahoo stocks', () => {
    assert.equal(normalizeBinanceSymbol('HYPE/USDT'), 'HYPEUSDT');
    assert.equal(normalizeBinanceSymbol('hype/usdt'), 'HYPEUSDT');
    assert.equal(normalizeBinanceSymbol('HYPE/USD'), 'HYPEUSDT');
    assert.equal(normalizeBinanceSymbol('BTC/EUR'), 'BTCEUR');
    assert.equal(normalizeBinanceSymbol('ETH/USDC'), 'ETHUSDC');
    assert.equal(normalizeBinanceSymbol('XBT/USD'), 'BTCUSDT');
    assert.equal(normalizeBinanceSymbol('HYPEUSDT'), 'HYPEUSDT');
    assert.equal(normalizeBinanceSymbol('SPY'), null);
    assert.equal(normalizeBinanceSymbol('QQQ'), null);
    assert.equal(normalizeBinanceSymbol('OKX:HYPE-USDT'), null);
    assert.equal(
      normalizeBinanceSymbol('DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk'),
      null
    );

    assert.equal(isStockSymbol('HYPE/USDT'), false);
    assert.equal(isStockSymbol('SPY'), true);
    assert.equal(isStockSymbol('QQQ'), true);
    assert.equal(getAssetType('SPY'), 'stock');
    assert.equal(getSymbolVenueLabel('SPY'), 'Yahoo');
  });

  it('classifies Kraken Spot and KuCoin Spot symbols, normalizes asset codes & candles, and detects explicit DEX/CA queries', () => {
    // Kraken Spot
    assert.equal(isKrakenSymbol('KRAKEN:XMR-USD'), true);
    assert.equal(isKrakenSymbol('KRAKEN:XMR-EUR'), true);
    assert.equal(isKrakenSymbol('BTCUSDT'), false);
    assert.equal(isBinanceSymbol('KRAKEN:XMR-USD'), false);
    assert.equal(isStockSymbol('KRAKEN:XMR-USD'), false);
    assert.equal(getAssetType('KRAKEN:XMR-USD'), 'crypto');
    assert.equal(formatSymbolDisplay('KRAKEN:XMR-USD'), 'XMRUSD');
    assert.equal(getSymbolSourceLabel('KRAKEN:XMR-USD'), 'Kraken Spot');
    assert.equal(getSymbolVenueLabel('KRAKEN:XMR-USD'), 'Kraken Spot');
    assert.equal(getDefaultCurrencyForSymbol('KRAKEN:XMR-USD'), 'USD');
    assert.equal(getDefaultCurrencyForSymbol('KRAKEN:XMR-EUR'), 'EUR');

    const parsedKraken = parseKrakenSymbol('KRAKEN:XMR-USD');
    assert.ok(parsedKraken);
    assert.equal(parsedKraken.pairId, 'XMR-USD');
    assert.equal(parsedKraken.base, 'XMR');
    assert.equal(parsedKraken.quote, 'USD');

    assert.equal(normalizeKrakenAssetCode('XXMR'), 'XMR');
    assert.equal(normalizeKrakenAssetCode('XXBT'), 'BTC');
    assert.equal(normalizeKrakenAssetCode('XBT'), 'BTC');
    assert.equal(normalizeKrakenAssetCode('XDG'), 'DOGE');
    assert.equal(normalizeKrakenAssetCode('ZUSD'), 'USD');
    assert.equal(normalizeKrakenAssetCode('ZEUR'), 'EUR');

    assert.equal(intervalToKrakenMinutes('1m'), 1);
    assert.equal(intervalToKrakenMinutes('1h'), 60);
    assert.equal(intervalToKrakenMinutes('4h'), 240);
    assert.equal(intervalToKrakenMinutes('1d'), 1440);
    assert.equal(intervalToKrakenMinutes('1w'), 10080);

    const krakenBars = normalizeKrakenOhlc([
      [1700003600, '165.0', '168.5', '164.0', '167.2', '166.1', '120.5', 45],
      [1700000000, '160.0', '166.0', '159.5', '165.0', '163.0', '95.0', 30],
    ]);
    assert.equal(krakenBars.length, 2);
    assert.equal(krakenBars[0].timestamp, 1700000000000);
    assert.equal(krakenBars[1].timestamp, 1700003600000);
    assert.equal(krakenBars[1].close, 167.2);
    assert.equal(krakenBars[1].volume, 120.5);

    // KuCoin Spot
    assert.equal(isKucoinSymbol('KUCOIN:XMR-USDT'), true);
    assert.equal(isKucoinSymbol('KUCOIN:XMR-EUR'), true);
    assert.equal(isKucoinSymbol('BTCUSDT'), false);
    assert.equal(isBinanceSymbol('KUCOIN:XMR-USDT'), false);
    assert.equal(isStockSymbol('KUCOIN:XMR-USDT'), false);
    assert.equal(getAssetType('KUCOIN:XMR-USDT'), 'crypto');
    assert.equal(formatSymbolDisplay('KUCOIN:XMR-USDT'), 'XMRUSDT');
    assert.equal(getSymbolSourceLabel('KUCOIN:XMR-USDT'), 'KuCoin Spot');
    assert.equal(getSymbolVenueLabel('KUCOIN:XMR-USDT'), 'KuCoin Spot');
    assert.equal(getDefaultCurrencyForSymbol('KUCOIN:XMR-USDT'), 'USD');
    assert.equal(getDefaultCurrencyForSymbol('KUCOIN:XMR-EUR'), 'EUR');

    const parsedKucoin = parseKucoinSymbol('KUCOIN:XMR-USDT');
    assert.ok(parsedKucoin);
    assert.equal(parsedKucoin.instId, 'XMR-USDT');
    assert.equal(parsedKucoin.base, 'XMR');
    assert.equal(parsedKucoin.quote, 'USDT');

    assert.equal(intervalToKucoinType('1m'), '1min');
    assert.equal(intervalToKucoinType('1h'), '1hour');
    assert.equal(intervalToKucoinType('4h'), '4hour');
    assert.equal(intervalToKucoinType('1d'), '1day');
    assert.equal(intervalToKucoinType('1w'), '1week');
    assert.equal(intervalToKucoinType('1M'), '1month');

    // KuCoin row order is [timeSec, open, close, high, low, volume, turnover], newest first
    const kucoinBars = normalizeKucoinCandles([
      ['1700003600', '165.0', '167.2', '168.5', '164.0', '120.5', '20000'],
      ['1700000000', '160.0', '165.0', '166.0', '159.5', '95.0', '15500'],
    ]);
    assert.equal(kucoinBars.length, 2);
    assert.equal(kucoinBars[0].timestamp, 1700000000000);
    assert.equal(kucoinBars[1].timestamp, 1700003600000);
    assert.equal(kucoinBars[1].open, 165.0);
    assert.equal(kucoinBars[1].high, 168.5);
    assert.equal(kucoinBars[1].low, 164.0);
    assert.equal(kucoinBars[1].close, 167.2);
    assert.equal(kucoinBars[1].volume, 120.5);

    // Explicit DEX / contract-address query detection
    assert.equal(isExplicitDexOrAddressQuery('XMR'), false);
    assert.equal(isExplicitDexOrAddressQuery('BTC'), false);
    assert.equal(isExplicitDexOrAddressQuery('0x232cebd95a33941247d97268e5059268432b4ee2'), true);
    assert.equal(isExplicitDexOrAddressQuery('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'), true);
    assert.equal(isExplicitDexOrAddressQuery('dex:pepe'), true);
    assert.equal(isExplicitDexOrAddressQuery('ca:0x1234'), true);
  });

  it('computes TradingView-style 00:00 UTC daily change and keeps WebSocket ticks anchored to utcDayOpen', () => {
    const nowMs = Date.UTC(2026, 11, 4, 15, 30, 0); // 2026-12-04T15:30:00Z
    const todayMidnight = Date.UTC(2026, 11, 4, 0, 0, 0);
    const yesterdayMidnight = Date.UTC(2026, 11, 3, 0, 0, 0);

    assert.equal(getUtcDayKey(nowMs), '2026-12-04');
    assert.equal(getUtcDayStartMs(nowMs), todayMidnight);

    // Pure UTC daily change math
    const up = computeUtcDailyChange(105, 100);
    assert.ok(up);
    assert.equal(up.priceChange, 5);
    assert.equal(up.changePct, 5);

    const down = computeUtcDailyChange(95, 100);
    assert.ok(down);
    assert.equal(down.priceChange, -5);
    assert.equal(down.changePct, -5);
    assert.equal(computeUtcDailyChange(100, 0), null);

    // Extracts today's 1D UTC open from daily bars and returns null when today's bar is missing
    const dailyBars = [
      { timestamp: yesterdayMidnight, open: 90000 },
      { timestamp: todayMidnight, open: 92000 },
    ];
    assert.equal(extractTodayUtcDayOpen(dailyBars, nowMs), 92000);
    assert.equal(
      extractTodayUtcDayOpen([{ timestamp: yesterdayMidnight, open: 90000 }], nowMs),
      null
    );

    // Incoming Binance @ticker rolling 24h stream (+8.5% rolling) must recompute against utcDayOpen (+2.5% today)
    const wsTick = parseBinanceWsTicker(
      {
        stream: 'btcusdt@ticker',
        data: {
          e: '24hrTicker',
          s: 'BTCUSDT',
          c: '94300',
          P: '8.50', // rolling 24h change should NOT overwrite UTC daily change
          h: '95000',
          l: '91000',
          v: '12345',
        },
      },
      nowMs
    );
    assert.ok(wsTick);
    const reconciled = applyLivePriceToUtcDayQuote(
      wsTick,
      { open: 92000, utcDayKey: '2026-12-04' },
      nowMs
    );
    assert.equal(reconciled.price, 94300);
    assert.equal(reconciled.utcDayOpen, 92000);
    assert.equal(reconciled.utcDayKey, '2026-12-04');
    assert.equal(reconciled.priceChange, 2300);
    assert.ok(Math.abs(reconciled.changePct - 2.5) < 1e-9);
    assert.equal(reconciled.high24h, 95000);
    assert.equal(reconciled.volume24h, 12345);

    // After UTC midnight rollover, stale yesterday baseline is ignored (does not apply old open)
    const nextDayMs = Date.UTC(2026, 11, 5, 0, 5, 0);
    const afterMidnight = applyLivePriceToUtcDayQuote(
      wsTick,
      { open: 92000, utcDayKey: '2026-12-04' },
      nextDayMs
    );
    assert.equal(afterMidnight.utcDayOpen, undefined);
    assert.equal(afterMidnight.changePct, 8.5);

    // OKX ticker parsing prefers sodUtc0 over open24h, falling back to open24h if sodUtc0 absent
    const okxWithSod = parseOkxTickerDataItem(
      {
        instId: 'BTC-USDT',
        last: '102',
        sodUtc0: '100',
        open24h: '90',
        high24h: '105',
        low24h: '89',
        vol24h: '500',
      },
      nowMs
    );
    assert.ok(okxWithSod);
    assert.equal(okxWithSod.symbol, 'OKX:BTC-USDT');
    assert.equal(okxWithSod.utcDayOpen, 100);
    assert.equal(okxWithSod.utcDayKey, '2026-12-04');
    assert.equal(okxWithSod.priceChange, 2);
    assert.ok(Math.abs(okxWithSod.changePct - 2) < 1e-9);

    const okxFallback = parseOkxTickerDataItem(
      {
        instId: 'LIT-USDT',
        last: '110',
        open24h: '100',
      },
      nowMs
    );
    assert.ok(okxFallback);
    assert.equal(okxFallback.utcDayOpen, undefined);
    assert.ok(Math.abs(okxFallback.changePct - 10) < 1e-9);
  });
});

