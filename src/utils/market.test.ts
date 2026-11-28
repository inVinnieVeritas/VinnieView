import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateDailyToWeeklyBars,
  aggregateHourlyTo4hBars,
  dedupeOlderBars,
  formatSymbolDisplay,
  getAssetType,
  getDefaultCurrencyForSymbol,
  getSymbolChainBadge,
  getSymbolSourceLabel,
  intervalToOkxBar,
  isBinanceSymbol,
  isDexSymbol,
  isOkxSymbol,
  isStockSymbol,
  normalizeBinanceKlines,
  normalizeBinancePairs,
  normalizeGeckoTerminalOhlcv,
  normalizeOkxCandles,
  parseBinanceWsKline,
  parseBinanceWsTicker,
  parseDexSymbol,
  parseOkxSymbol,
  stepSizeToPrecision,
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
});
