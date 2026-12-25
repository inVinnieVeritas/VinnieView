import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PortfolioHolding, TickerQuote } from '../types/trading';
import {
  addTransactionToHolding,
  applyBuyTransaction,
  applySellTransaction,
  areHoldingsEqual,
  buildAssetsCsv,
  buildTransactionsCsv,
  buildWatchlistHoldingsLookup,
  computeHoldingValuation,
  computePortfolioDashboardSummary,
  computePortfolioSummary,
  deleteTransactionFromHolding,
  escapeCsvCell,
  formatCompactHoldingQuantity,
  formatTransactionDateTime,
  getChronologicalTransactionsForHolding,
  getEffectiveTransactionsForHolding,
  inferChartQuoteCurrency,
  matchPortfolioPositionForChart,
  mergeHoldings,
  normalizePortfolioMatchKey,
  normalizeQuoteCurrencyGroup,
  recalculateFromTransactions,
  reconcileRemotePortfolioHoldings,
  resolvePortfolioAutoWatchlistAdd,
  resolveWatchlistHoldingBadge,
  sanitizeHolding,
  sanitizeHoldingsList,
  updateTransactionInHolding,
} from './portfolio';
import {
  appendWatchlistSymbol,
  buildWorkspaceBackup,
  createDefaultWorkspace,
  removeWatchlistSymbol,
  validateWorkspaceBackup,
} from './storage';

describe('Portfolio & Holdings utilities', () => {
  it('sanitizes valid crypto, stock, and DEX holdings and drops invalid entries', () => {
    const cleaned = sanitizeHoldingsList([
      {
        id: 'h_btc',
        symbol: 'BTC/USD', // legacy format auto-migrated
        assetType: 'crypto',
        quantity: 0.5,
        avgBuyPrice: 60000,
        currency: 'USD',
        notes: '  Core position  ',
      },
      {
        id: 'h_aapl',
        symbol: 'AAPL',
        assetType: 'stock',
        quantity: 12,
        avgBuyPrice: 185.5,
        currency: 'USD',
      },
      {
        id: 'h_etf',
        symbol: 'IWDA.AS',
        assetType: 'stock',
        quantity: 25,
        avgBuyPrice: 96.2,
        currency: 'EUR',
      },
      {
        id: 'h_bad_qty',
        symbol: 'ETHUSDT',
        assetType: 'crypto',
        quantity: 0,
        avgBuyPrice: 2500,
      },
      {
        id: 'h_bad_price',
        symbol: 'SOLUSDT',
        assetType: 'crypto',
        quantity: 10,
        avgBuyPrice: -5,
      },
    ]);

    assert.equal(cleaned.length, 3);
    assert.equal(cleaned[0].symbol, 'BTCUSDT');
    assert.equal(cleaned[0].notes, 'Core position');
    assert.equal(cleaned[1].symbol, 'AAPL');
    assert.equal(cleaned[1].assetType, 'stock');
    assert.equal(cleaned[2].symbol, 'IWDA.AS');
    assert.equal(cleaned[2].currency, 'EUR');

    assert.equal(sanitizeHolding(null), null);
    assert.equal(sanitizeHolding({ symbol: 'INVALID/XYZ', quantity: 1, avgBuyPrice: 1 }), null);
  });

  it('recalculates weighted average entry price on Buy transactions', () => {
    const initial: PortfolioHolding = {
      id: 'h_1',
      symbol: 'AAPL',
      assetType: 'stock',
      quantity: 10,
      avgBuyPrice: 100,
      currency: 'USD',
    };

    // Buy 10 more at $150 => 20 shares @ $125 avg
    const updated = applyBuyTransaction(initial, 10, 150);
    assert.equal(updated.quantity, 20);
    assert.equal(updated.avgBuyPrice, 125);

    // Buy 5 more at $200 => 25 shares @ $140 avg
    const updated2 = applyBuyTransaction(updated, 5, 200);
    assert.equal(updated2.quantity, 25);
    assert.equal(updated2.avgBuyPrice, 140);
  });

  it('reduces quantity on partial Sell and removes holding when sold to 0', () => {
    const initial: PortfolioHolding = {
      id: 'h_2',
      symbol: 'BTCUSDT',
      assetType: 'crypto',
      quantity: 1.5,
      avgBuyPrice: 70000,
      currency: 'USD',
    };

    const partial = applySellTransaction(initial, 0.5);
    assert.ok(partial);
    assert.equal(partial.quantity, 1);
    assert.equal(partial.avgBuyPrice, 70000);

    const closed = applySellTransaction(partial, 1);
    assert.equal(closed, null);

    const oversold = applySellTransaction(partial, 1.5);
    assert.equal(oversold, null);
  });

  it('computes per-holding valuation and aggregate portfolio summary accurately', () => {
    const holdings: PortfolioHolding[] = [
      {
        id: 'h_btc',
        symbol: 'BTCUSDT',
        assetType: 'crypto',
        quantity: 2,
        avgBuyPrice: 50000,
        currency: 'USD',
      },
      {
        id: 'h_nvda',
        symbol: 'NVDA',
        assetType: 'stock',
        quantity: 10,
        avgBuyPrice: 100,
        currency: 'USD',
      },
    ];

    const quotes: Record<string, TickerQuote> = {
      BTCUSDT: { symbol: 'BTCUSDT', price: 60000, changePct: 4.5, updatedAt: Date.now() },
      NVDA: { symbol: 'NVDA', price: 90, changePct: -2.0, updatedAt: Date.now() },
    };

    const btcVal = computeHoldingValuation(holdings[0], quotes.BTCUSDT);
    assert.equal(btcVal.costBasis, 100000);
    assert.equal(btcVal.marketValue, 120000);
    assert.equal(btcVal.unrealizedPnl, 20000);
    assert.equal(btcVal.unrealizedPnlPct, 20);

    const summary = computePortfolioSummary(holdings, quotes);
    assert.equal(summary.totalCostBasis, 101000);
    assert.equal(summary.totalValue, 120900);
    assert.equal(summary.totalPnl, 19900);
    assert.ok(Math.abs(summary.totalPnlPct - (19900 / 101000) * 100) < 1e-6);
    assert.equal(summary.pricedCount, 2);
    assert.equal(summary.primaryCurrency, 'USD');
    assert.equal(summary.hasMixedCurrencies, false);
  });

  it('merges cloud and local holdings without duplicating identical positions', () => {
    const cloud: PortfolioHolding[] = [
      { id: 'c1', symbol: 'AAPL', assetType: 'stock', quantity: 5, avgBuyPrice: 200, currency: 'USD' },
    ];
    const local: PortfolioHolding[] = [
      { id: 'l1', symbol: 'AAPL', assetType: 'stock', quantity: 5, avgBuyPrice: 200, currency: 'USD' }, // same sig
      { id: 'l2', symbol: 'SOLUSDT', assetType: 'crypto', quantity: 10, avgBuyPrice: 140, currency: 'USD' },
    ];

    const merged = mergeHoldings(cloud, local);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].symbol, 'AAPL');
    assert.equal(merged[1].symbol, 'SOLUSDT');
    assert.equal(areHoldingsEqual(merged, [...merged]), true);
  });

  it('includes and restores portfolio holdings in VinnieView JSON backups', () => {
    const ws = createDefaultWorkspace();
    const holdings: PortfolioHolding[] = [
      {
        id: 'h_brk',
        symbol: 'BRK-B',
        assetType: 'stock',
        quantity: 4,
        avgBuyPrice: 410.5,
        currency: 'USD',
        notes: 'Long term',
      },
      {
        id: 'h_eth',
        symbol: 'ETHUSDT',
        assetType: 'crypto',
        quantity: 1.25,
        avgBuyPrice: 2800,
        currency: 'USD',
      },
    ];

    const payload = buildWorkspaceBackup(ws, holdings);
    assert.equal(payload.app, 'VinnieView');
    assert.equal(payload.portfolio?.length, 2);

    const parsed = validateWorkspaceBackup(JSON.stringify(payload));
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.ok(parsed.portfolio);
      assert.equal(parsed.portfolio.length, 2);
      assert.equal(parsed.portfolio[0].symbol, 'BRK-B');
      assert.equal(parsed.portfolio[0].notes, 'Long term');
      assert.equal(parsed.portfolio[1].symbol, 'ETHUSDT');
    }
  });

  it('supports OKX spot and EVM DEX pool holdings with accurate unrealized PnL', () => {
    const dexSym = 'DEX:eth:PEPE:0xA43fe16908251ee70EF74718545e4FE6C5cCEc9f';
    const cleaned = sanitizeHoldingsList([
      {
        id: 'h_lit',
        symbol: 'OKX:LIT-USDT',
        assetType: 'crypto',
        quantity: 500,
        avgBuyPrice: 1.2,
        currency: 'USD',
      },
      {
        id: 'h_pepe',
        symbol: dexSym,
        assetType: 'crypto',
        quantity: 1_000_000,
        avgBuyPrice: 0.00001,
        currency: 'USD',
      },
    ]);

    assert.equal(cleaned.length, 2);
    assert.equal(cleaned[0].symbol, 'OKX:LIT-USDT');
    assert.equal(cleaned[1].symbol, dexSym);

    const summary = computePortfolioSummary(cleaned, {
      'OKX:LIT-USDT': { symbol: 'OKX:LIT-USDT', price: 1.8, changePct: 12.5, updatedAt: Date.now() },
      [dexSym]: { symbol: dexSym, price: 0.000015, changePct: 8.0, updatedAt: Date.now() },
    });
    assert.equal(summary.totalCostBasis, 610);
    assert.equal(summary.totalValue, 915);
    assert.equal(summary.totalPnl, 305);
    assert.equal(summary.pricedCount, 2);
  });

  it('computes weighted-average cost basis and realized PnL across buy/sell/edit/delete transactions', () => {
    // Start with a legacy holding (no transactions array)
    const legacy: PortfolioHolding = {
      id: 'h_eth',
      symbol: 'ETHUSDT',
      assetType: 'crypto',
      quantity: 2,
      avgBuyPrice: 2000,
      currency: 'USD',
    };

    // Legacy holding surfaces as a synthetic Buy row
    const legacyRows = getEffectiveTransactionsForHolding(legacy);
    assert.equal(legacyRows.length, 1);
    assert.equal(legacyRows[0].isLegacySynthetic, true);

    // Add a second Buy of 2 ETH @ $3000 with $20 fee -> total cost = 4000 + 6020 = 10020 / 4 = 2505
    const afterBuy = addTransactionToHolding(legacy, {
      type: 'buy',
      quantity: 2,
      price: 3000,
      fee: 20,
      date: 1_700_000_000_000,
    });
    assert.ok(afterBuy);
    assert.equal(afterBuy.quantity, 4);
    assert.equal(afterBuy.avgBuyPrice, 2505);
    assert.equal(afterBuy.transactions?.length, 2);

    // Sell 1 ETH @ $3505 with $5 fee -> realized PnL = (3505 - 2505) * 1 - 5 = +995
    const afterSell = addTransactionToHolding(afterBuy, {
      type: 'sell',
      quantity: 1,
      price: 3505,
      fee: 5,
      date: 1_700_100_000_000,
    });
    assert.ok(afterSell);
    assert.equal(afterSell.quantity, 3);
    assert.equal(afterSell.avgBuyPrice, 2505);
    assert.equal(afterSell.realizedPnl, 995);

    // Edit the sell transaction to $3605 (fee $5) -> realized PnL becomes +1095
    const sellTxId = afterSell.transactions![2].id;
    const afterEdit = updateTransactionInHolding(afterSell, sellTxId, {
      type: 'sell',
      quantity: 1,
      price: 3605,
      fee: 5,
      date: 1_700_100_000_000,
    });
    assert.ok(afterEdit);
    assert.equal(afterEdit.realizedPnl, 1095);

    // Delete the sell transaction -> returns to 4 ETH, 0 realized PnL
    const afterDelete = deleteTransactionFromHolding(afterEdit, sellTxId);
    assert.ok(afterDelete);
    assert.equal(afterDelete.quantity, 4);
    assert.equal(afterDelete.realizedPnl ?? 0, 0);

    // Direct recalculateFromTransactions sanity check
    const calc = recalculateFromTransactions([
      { id: 't1', type: 'buy', quantity: 10, price: 100, fee: 0, date: 1000 },
      { id: 't2', type: 'sell', quantity: 4, price: 150, fee: 10, date: 2000 },
    ]);
    assert.equal(calc.quantity, 6);
    assert.equal(calc.avgBuyPrice, 100);
    assert.equal(calc.realizedPnl, 190);
  });

  it('converts non-USD holdings using live FX rates and identifies best/worst performers & allocation', () => {
    const holdings: PortfolioHolding[] = [
      {
        id: 'h_btc',
        symbol: 'BTCUSDT',
        assetType: 'crypto',
        quantity: 1,
        avgBuyPrice: 50000,
        currency: 'USD',
        realizedPnl: 2000,
      },
      {
        id: 'h_iwda',
        symbol: 'IWDA.AS',
        assetType: 'stock',
        quantity: 100,
        avgBuyPrice: 100,
        currency: 'EUR',
      },
    ];

    const quotes: Record<string, TickerQuote> = {
      BTCUSDT: { symbol: 'BTCUSDT', price: 60000, changePct: 5, updatedAt: Date.now() },
      'IWDA.AS': { symbol: 'IWDA.AS', price: 90, changePct: -1, updatedAt: Date.now() },
    };

    const fxRates = { USD: 1, EUR: 1.1 };
    const summary = computePortfolioDashboardSummary(holdings, quotes, fxRates);

    // BTC: value = 60,000, cost = 50,000, unrealized = +10,000, realized = +2,000 => total = +12,000
    // IWDA.AS: value = 9,000 EUR * 1.1 = 9,900 USD, cost = 10,000 EUR * 1.1 = 11,000 USD => unrealized = -1,100 USD
    assert.equal(summary.hasFxConvertedHoldings, true);
    assert.ok(Math.abs(summary.totalValueUsd - 69900) < 1e-6);
    assert.ok(Math.abs(summary.totalCostBasisUsd - 61000) < 1e-6);
    assert.ok(Math.abs(summary.totalUnrealizedPnlUsd - 8900) < 1e-6);
    assert.ok(Math.abs(summary.totalRealizedPnlUsd - 2000) < 1e-6);
    assert.ok(Math.abs(summary.allTimeProfitUsd - 10900) < 1e-6);

    assert.equal(summary.bestPerformer?.symbol, 'BTCUSDT');
    assert.equal(summary.worstPerformer?.symbol, 'IWDA.AS');

    const totalWeight = summary.allocations.reduce((acc, s) => acc + s.weightPct, 0);
    assert.ok(Math.abs(totalWeight - 100) < 1e-6);
  });

  it('escapes formula injection in CSV exports and generates Assets and Transactions CSV', () => {
    assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
    assert.equal(escapeCsvCell('+1+2'), "'+1+2");
    assert.equal(escapeCsvCell('-100'), "'-100");
    assert.equal(escapeCsvCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(escapeCsvCell('hello, "world"'), '"hello, ""world"""');

    const holdings: PortfolioHolding[] = [
      {
        id: 'h_1',
        symbol: 'BTCUSDT',
        assetType: 'crypto',
        quantity: 0.5,
        avgBuyPrice: 60000,
        currency: 'USD',
        notes: '=HYPERLINK("bad")',
      },
    ];
    const assetsCsv = buildAssetsCsv(holdings, {
      BTCUSDT: { symbol: 'BTCUSDT', price: 65000, changePct: 2.5, updatedAt: Date.now() },
    });
    assert.ok(assetsCsv.includes("'=HYPERLINK(\"\"bad\"\")"));
    assert.ok(assetsCsv.includes('BTCUSDT'));

    const txCsv = buildTransactionsCsv(holdings);
    assert.ok(txCsv.includes('Initial Position'));
    assert.ok(txCsv.includes('BUY'));
  });

  it('matches Watchlist stocks, spot crypto, OKX, and DEX tokens against Portfolio holdings by normalized base symbol', () => {
    assert.equal(formatCompactHoldingQuantity(1), '1');
    assert.equal(formatCompactHoldingQuantity(35.95), '35.95');
    assert.equal(formatCompactHoldingQuantity(985.5), '985.5');
    assert.equal(formatCompactHoldingQuantity(0.025), '0.025');
    assert.equal(formatCompactHoldingQuantity(1_250_000), '1.25M');

    assert.equal(normalizePortfolioMatchKey('NVDA'), 'stock:NVDA');
    assert.equal(normalizePortfolioMatchKey('BRK-B'), 'stock:BRK-B');
    assert.equal(normalizePortfolioMatchKey('BTCUSDT'), 'crypto:BTC');
    assert.equal(normalizePortfolioMatchKey('BTC-USDT'), 'crypto:BTC');
    assert.equal(normalizePortfolioMatchKey('OKX:LIT-USDT'), 'crypto:LIT');
    assert.equal(normalizePortfolioMatchKey('LIT/USD'), 'crypto:LIT');
    assert.equal(
      normalizePortfolioMatchKey('DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk'),
      'crypto:GRASS'
    );
    assert.equal(normalizePortfolioMatchKey('GRASS/USD'), 'crypto:GRASS');

    const grassDex = 'DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk';
    const holdings: PortfolioHolding[] = [
      {
        id: 'h_nvda',
        symbol: 'NVDA',
        assetType: 'stock',
        quantity: 1,
        avgBuyPrice: 120,
        currency: 'USD',
      },
      {
        id: 'h_btc',
        symbol: 'BTCUSDT',
        assetType: 'crypto',
        quantity: 0.5,
        avgBuyPrice: 60000,
        currency: 'USD',
      },
      {
        id: 'h_lit',
        symbol: 'OKX:LIT-USDT',
        assetType: 'crypto',
        quantity: 35.95,
        avgBuyPrice: 1.5,
        currency: 'USD',
      },
      {
        id: 'h_grass',
        symbol: grassDex,
        assetType: 'crypto',
        quantity: 985.5,
        avgBuyPrice: 0.4,
        currency: 'USD',
      },
    ];

    const quotes: Record<string, TickerQuote> = {
      NVDA: { symbol: 'NVDA', price: 140, changePct: 2, updatedAt: Date.now() },
      BTCUSDT: { symbol: 'BTCUSDT', price: 90000, changePct: 1, updatedAt: Date.now() },
      'OKX:LIT-USDT': { symbol: 'OKX:LIT-USDT', price: 2, changePct: 4, updatedAt: Date.now() },
      [grassDex]: { symbol: grassDex, price: 0.5, changePct: 8, updatedAt: Date.now() },
    };

    const lookup = buildWatchlistHoldingsLookup(holdings, quotes);

    // Exact stock match
    const nvdaBadge = resolveWatchlistHoldingBadge('NVDA', lookup);
    assert.ok(nvdaBadge);
    assert.equal(nvdaBadge.formattedQty, '1');
    assert.equal(nvdaBadge.tooltip, 'In Portfolio: 1 NVDA ($140.00)');

    // Cross-quote crypto match: BTCEUR in Watchlist recognizes BTCUSDT in Portfolio
    const btcEurBadge = resolveWatchlistHoldingBadge('BTCEUR', lookup);
    assert.ok(btcEurBadge);
    assert.equal(btcEurBadge.formattedQty, '0.5');
    assert.equal(btcEurBadge.tooltip, 'In Portfolio: 0.5 BTC ($45,000.00)');

    // OKX match & cross-venue DEX/spot match for LIT
    const litBadge = resolveWatchlistHoldingBadge('OKX:LIT-USDT', lookup);
    assert.ok(litBadge);
    assert.equal(litBadge.formattedQty, '35.95');
    assert.equal(litBadge.tooltip, 'In Portfolio: 35.95 LIT ($71.90)');

    // DEX pool match for GRASS
    const grassBadge = resolveWatchlistHoldingBadge(grassDex, lookup);
    assert.ok(grassBadge);
    assert.equal(grassBadge.formattedQty, '985.5');
    assert.equal(grassBadge.tooltip, 'In Portfolio: 985.5 GRASS ($492.75)');

    // Unowned symbol returns null
    assert.equal(resolveWatchlistHoldingBadge('SOLUSDT', lookup), null);

    // Continuous futures (BTC1!, ES1!, CL1!, ES=F) must NEVER falsely match spot crypto (BTCUSDT) or equities unless manually held
    assert.equal(normalizePortfolioMatchKey('BTC1!'), 'futures:BTC1!');
    assert.equal(normalizePortfolioMatchKey('ES1!'), 'futures:ES1!');
    assert.equal(normalizePortfolioMatchKey('ES=F'), 'futures:ES=F');
    assert.equal(resolveWatchlistHoldingBadge('BTC1!', lookup), null);
    assert.equal(resolveWatchlistHoldingBadge('ES1!', lookup), null);
    assert.equal(resolveWatchlistHoldingBadge('ES=F', lookup), null);

    // When a user manually adds a futures position (e.g. ES1!) to Portfolio, exact match succeeds cleanly
    const lookupWithFuture = buildWatchlistHoldingsLookup(
      [
        ...holdings,
        {
          id: 'h_es_fut',
          symbol: 'ES1!',
          assetType: 'stock',
          quantity: 2,
          avgBuyPrice: 5900,
          currency: 'USD',
        },
      ],
      {
        ...quotes,
        'ES1!': { symbol: 'ES1!', price: 6000, changePct: 0.8, updatedAt: Date.now() },
      }
    );
    const esFutBadge = resolveWatchlistHoldingBadge('ES1!', lookupWithFuture);
    assert.ok(esFutBadge);
    assert.equal(esFutBadge.formattedQty, '2');
    assert.equal(esFutBadge.tooltip, 'In Portfolio: 2 ES1! ($12,000.00)');
    // And ES=F still does not collide with ES1!
    assert.equal(resolveWatchlistHoldingBadge('ES=F', lookupWithFuture), null);
  });

  it('formats transaction timestamps as DD/MM/YYYY HH:mm and orders per-asset history newest-first', () => {
    assert.equal(formatTransactionDateTime(0), 'Legacy / Initial');
    assert.equal(formatTransactionDateTime(NaN), 'Legacy / Initial');

    const localSample = new Date(2026, 2, 5, 9, 7, 0, 0).getTime(); // 05/03/2026 09:07 local
    assert.equal(formatTransactionDateTime(localSample), '05/03/2026 09:07');

    const newerTs = new Date(2026, 11, 18, 14, 35, 0, 0).getTime(); // 18/12/2026 14:35 local
    const holding: PortfolioHolding = {
      id: 'h_nvda',
      symbol: 'NVDA',
      assetType: 'stock',
      quantity: 3,
      avgBuyPrice: 120,
      currency: 'USD',
      transactions: [
        { id: 'tx_old', type: 'buy', quantity: 1, price: 100, fee: 0, date: localSample, notes: 'First lot' },
        { id: 'tx_new', type: 'buy', quantity: 2, price: 130, fee: 0, date: newerTs, notes: 'Added on dip' },
      ],
    };

    const ordered = getChronologicalTransactionsForHolding(holding);
    assert.equal(ordered.length, 2);
    assert.equal(ordered[0].transaction.id, 'tx_new');
    assert.equal(ordered[1].transaction.id, 'tx_old');

    // CSV includes both formatted local DD/MM/YYYY HH:mm and UTC ISO timestamp + Record Type
    const csv = buildTransactionsCsv([holding]);
    assert.ok(csv.includes('Date & Time,Date (UTC),Asset,Symbol,Side,Quantity,Price,Fee,Currency,Total,Record Type,Notes'));
    assert.ok(csv.includes('18/12/2026 14:35'));
    assert.ok(csv.includes('05/03/2026 09:07'));
    assert.ok(csv.includes('Recorded'));
  });

  it('upgrades Legacy / Initial holdings safely and protects transactions against stale or empty remote syncs', () => {
    const legacyHolding: PortfolioHolding = {
      id: 'h_legacy',
      symbol: 'NVDA',
      assetType: 'stock',
      quantity: 1,
      avgBuyPrice: 110,
      currency: 'USD',
    };

    const legacyRows = getChronologicalTransactionsForHolding(legacyHolding);
    assert.equal(legacyRows.length, 1);
    assert.equal(legacyRows[0].isLegacySynthetic, true);
    assert.equal(formatTransactionDateTime(legacyRows[0].transaction.date), 'Legacy / Initial');

    // Editing the legacy synthetic row persists a real timestamped transaction without dropping the holding
    const backdatedMs = new Date(2025, 4, 10, 15, 30, 0, 0).getTime();
    const upgraded = updateTransactionInHolding(legacyHolding, 'legacy_h_legacy', {
      type: 'buy',
      quantity: 1,
      price: 112,
      fee: 2,
      date: backdatedMs,
      notes: 'Backdated fill',
    });
    assert.ok(upgraded);
    assert.equal(upgraded.transactions?.length, 1);
    assert.equal(upgraded.transactions?.[0].date, backdatedMs);
    assert.equal(upgraded.avgBuyPrice, 114);

    // Guard against empty remote snapshot wiping populated local holdings
    const blockedEmpty = reconcileRemotePortfolioHoldings([upgraded], [], {
      allowEmptyRemote: false,
      hasPendingLocalWrite: false,
    });
    assert.equal(blockedEmpty.acceptedRemote, false);
    assert.equal(blockedEmpty.holdings.length, 1);

    // Guard against stale remote snapshot overwriting while a local save is pending
    const blockedPending = reconcileRemotePortfolioHoldings([upgraded], [legacyHolding], {
      allowEmptyRemote: false,
      hasPendingLocalWrite: true,
    });
    assert.equal(blockedPending.acceptedRemote, false);
    assert.equal(blockedPending.holdings[0].transactions?.length, 1);

    // Intentional empty state allowed only when explicitly flagged
    const allowedEmpty = reconcileRemotePortfolioHoldings([upgraded], [], {
      allowEmptyRemote: true,
      hasPendingLocalWrite: false,
    });
    assert.equal(allowedEmpty.acceptedRemote, true);
    assert.equal(allowedEmpty.holdings.length, 0);

    // Transaction-preserving mergeHoldings combines missing local fills on matching holding IDs
    const secondLotMs = new Date(2025, 5, 1, 10, 0, 0, 0).getTime();
    const localWithExtraTx = addTransactionToHolding(upgraded, {
      type: 'buy',
      quantity: 2,
      price: 120,
      fee: 0,
      date: secondLotMs,
    });
    assert.ok(localWithExtraTx);
    const merged = mergeHoldings([upgraded], [localWithExtraTx]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].transactions?.length, 2);
    assert.equal(merged[0].quantity, 3);
    // (1 * 114 + 2 * 120) / 3 = 354 / 3 = 118
    assert.equal(merged[0].avgBuyPrice, 118);
  });

  it('matches chart positions across exact/prefixed symbols and USD/USDT/USDC quotes while hiding fiat mismatches', () => {
    assert.equal(normalizeQuoteCurrencyGroup('USD'), 'USD_GROUP');
    assert.equal(normalizeQuoteCurrencyGroup('USDT'), 'USD_GROUP');
    assert.equal(normalizeQuoteCurrencyGroup('USDC'), 'USD_GROUP');
    assert.equal(normalizeQuoteCurrencyGroup('EUR'), 'EUR');

    assert.equal(inferChartQuoteCurrency('BTCUSDT'), 'USDT');
    assert.equal(inferChartQuoteCurrency('btcusdc'), 'USDC');
    assert.equal(inferChartQuoteCurrency('BTCEUR'), 'EUR');
    assert.equal(inferChartQuoteCurrency('OKX:BTC-USDT'), 'USDT');
    assert.equal(inferChartQuoteCurrency('KRAKEN:BTCEUR'), 'EUR');
    assert.equal(inferChartQuoteCurrency('DEX:solana:GRASS:pool123'), 'USD');
    assert.equal(inferChartQuoteCurrency('IWDA.AS'), 'EUR');
    assert.equal(inferChartQuoteCurrency('NVDA'), 'USD');

    const t1 = new Date('2026-01-10T10:00:00Z').getTime();
    const t2 = new Date('2026-02-15T14:30:00Z').getTime();
    const t3 = new Date('2026-03-01T08:00:00Z').getTime();

    const holdings: PortfolioHolding[] = [
      {
        id: 'h_btc_binance',
        symbol: 'BTCUSDT',
        assetType: 'crypto',
        quantity: 0.5,
        avgBuyPrice: 60000,
        currency: 'USD',
        transactions: [
          { id: 'tx_2', type: 'sell', quantity: 0.1, price: 72000, fee: 5, date: t2, notes: 'Trim' },
          { id: 'tx_1', type: 'buy', quantity: 0.6, price: 60000, fee: 10, date: t1, notes: 'Entry' },
        ],
      },
      {
        id: 'h_btc_okx',
        symbol: 'OKX:BTC-USDT',
        assetType: 'crypto',
        quantity: 0.5,
        avgBuyPrice: 80000,
        currency: 'USDT',
        transactions: [
          { id: 'tx_3', type: 'buy', quantity: 0.5, price: 80000, fee: 0, date: t3 },
        ],
      },
      {
        id: 'h_iwda_eur',
        symbol: 'IWDA.AS',
        assetType: 'stock',
        quantity: 10,
        avgBuyPrice: 95,
        currency: 'EUR',
      },
      {
        id: 'h_es_fut',
        symbol: 'ES1!',
        assetType: 'stock',
        quantity: 2,
        avgBuyPrice: 5850,
        currency: 'USD',
      },
    ];

    // Cross-venue USD/USDT/USDC matching + chronological execution sorting + weighted avgBuyPrice
    const btcUsdMatch = matchPortfolioPositionForChart('KRAKEN:BTC-USD', holdings);
    assert.equal(btcUsdMatch.hasMatchedHolding, true);
    assert.equal(btcUsdMatch.totalQuantity, 1);
    assert.equal(btcUsdMatch.avgBuyPrice, 70000);
    assert.equal(btcUsdMatch.currency, 'USD');
    assert.deepEqual(
      btcUsdMatch.executions.map((e) => e.id),
      ['tx_1', 'tx_2', 'tx_3']
    );

    // Compact exchange-prefixed variants and lowercase symbols also match cleanly
    assert.equal(matchPortfolioPositionForChart('KRAKEN:BTCUSD', holdings).avgBuyPrice, 70000);
    assert.equal(matchPortfolioPositionForChart('BINANCE:BTCUSDT', holdings).avgBuyPrice, 70000);
    const lowerOkxMatch = matchPortfolioPositionForChart('okx:btc-usdt', holdings);
    assert.equal(lowerOkxMatch.hasMatchedHolding, true);
    assert.equal(lowerOkxMatch.avgBuyPrice, 70000);

    // Fiat mismatch: USD/USDT BTC holdings MUST hide on BTCEUR / KRAKEN:BTC-EUR / KRAKEN:BTCEUR
    const btcEurMatch = matchPortfolioPositionForChart('BTCEUR', holdings);
    assert.equal(btcEurMatch.hasMatchedHolding, false);
    assert.equal(btcEurMatch.avgBuyPrice, null);
    assert.equal(btcEurMatch.executions.length, 0);
    assert.equal(matchPortfolioPositionForChart('KRAKEN:BTC-EUR', holdings).hasMatchedHolding, false);
    assert.equal(matchPortfolioPositionForChart('KRAKEN:BTCEUR', holdings).hasMatchedHolding, false);

    // EUR stock holding matches EUR chart
    const iwdaMatch = matchPortfolioPositionForChart('IWDA.AS', holdings);
    assert.equal(iwdaMatch.hasMatchedHolding, true);
    assert.equal(iwdaMatch.avgBuyPrice, 95);
    assert.equal(iwdaMatch.currency, 'EUR');
    assert.equal(iwdaMatch.executions.length, 0);
    assert.equal(iwdaMatch.undatedCount, 1);

    // Ratio symbols never match
    const ratioMatch = matchPortfolioPositionForChart('RATIO:BTCUSDT/ETHUSDT', holdings);
    assert.equal(ratioMatch.hasMatchedHolding, false);
    assert.equal(ratioMatch.avgBuyPrice, null);
    assert.equal(ratioMatch.executions.length, 0);

    // Continuous futures only match exact contract symbol
    const es1Match = matchPortfolioPositionForChart('ES1!', holdings);
    assert.equal(es1Match.hasMatchedHolding, true);
    assert.equal(es1Match.avgBuyPrice, 5850);
    assert.equal(matchPortfolioPositionForChart('ES=F', holdings).hasMatchedHolding, false);
    assert.equal(matchPortfolioPositionForChart('BTC1!', holdings).hasMatchedHolding, false);
  });

  it('excludes undated (date === 0) transactions from markers while preserving legacy avgBuyPrice and handles empty positions', () => {
    const datedTs = new Date('2026-04-05T12:00:00Z').getTime();
    const holdings: PortfolioHolding[] = [
      {
        id: 'h_eth_mixed',
        symbol: 'ETHUSDT',
        assetType: 'crypto',
        quantity: 3,
        avgBuyPrice: 2500,
        currency: 'USD',
        transactions: [
          { id: 'tx_legacy', type: 'buy', quantity: 2, price: 2400, fee: 0, date: 0 },
          { id: 'tx_dated', type: 'buy', quantity: 1, price: 2700, fee: 3, date: datedTs, notes: 'Dip buy' },
        ],
      },
      {
        id: 'h_sol_zero',
        symbol: 'SOLUSDT',
        assetType: 'crypto',
        quantity: 0,
        avgBuyPrice: 140,
        currency: 'USD',
        transactions: [],
      },
    ];

    const ethMatch = matchPortfolioPositionForChart('ETHUSDT', holdings);
    assert.equal(ethMatch.hasMatchedHolding, true);
    assert.equal(ethMatch.avgBuyPrice, 2500);
    assert.equal(ethMatch.executions.length, 1);
    assert.equal(ethMatch.executions[0].id, 'tx_dated');
    assert.equal(ethMatch.executions[0].fee, 3);
    assert.equal(ethMatch.executions[0].notes, 'Dip buy');
    assert.equal(ethMatch.undatedCount, 1);

    // Zero-quantity holding with no dated transactions reports no position
    const solMatch = matchPortfolioPositionForChart('SOLUSDT', holdings);
    assert.equal(solMatch.hasMatchedHolding, false);
    assert.equal(solMatch.avgBuyPrice, null);
    assert.equal(solMatch.executions.length, 0);

    // Unheld symbol returns empty match
    const xrpMatch = matchPortfolioPositionForChart('XRPUSDT', holdings);
    assert.equal(xrpMatch.hasMatchedHolding, false);
    assert.equal(xrpMatch.avgBuyPrice, null);
    assert.equal(xrpMatch.executions.length, 0);
  });

  it('auto-adds newly logged portfolio crypto and stock/ETF assets to the watchlist with preserved exchange and category metadata', () => {
    const initialWatchlist = ['BTCUSDT', 'AAPL'];

    // 1. Kraken spot crypto holding not yet in watchlist
    const krakenPlan = resolvePortfolioAutoWatchlistAdd(initialWatchlist, {
      symbol: 'kraken:sol-usd',
      assetType: 'crypto',
      pairMeta: {
        symbol: 'KRAKEN:SOL-USD',
        base: 'SOL',
        quote: 'USD',
        pricePrecision: 2,
        volumePrecision: 2,
        source: 'kraken',
      },
    });
    assert.equal(krakenPlan.shouldAdd, true);
    assert.equal(krakenPlan.symbol, 'KRAKEN:SOL-USD');
    assert.equal(krakenPlan.assetType, 'crypto');
    assert.equal(krakenPlan.sourceLabel, 'Kraken Spot');
    assert.equal(krakenPlan.sectionKey, 'crypto');
    assert.equal(krakenPlan.pairMeta?.source, 'kraken');
    assert.equal(krakenPlan.pairMeta?.symbol, 'KRAKEN:SOL-USD');
    assert.deepEqual(krakenPlan.watchlist, ['BTCUSDT', 'AAPL', 'KRAKEN:SOL-USD']);

    // 2. Stock/ETF holding not yet in watchlist preserves stockInfo exchange + stocks section
    const etfPlan = resolvePortfolioAutoWatchlistAdd(krakenPlan.watchlist, {
      symbol: 'iwda.as',
      assetType: 'stock',
      stockInfo: {
        symbol: 'IWDA.AS',
        name: 'iShares Core MSCI World UCITS ETF',
        exchange: 'AMS',
        quoteType: 'ETF',
        assetType: 'stock',
      },
    });
    assert.equal(etfPlan.shouldAdd, true);
    assert.equal(etfPlan.symbol, 'IWDA.AS');
    assert.equal(etfPlan.assetType, 'stock');
    assert.equal(etfPlan.sourceLabel, 'Stock');
    assert.equal(etfPlan.sectionKey, 'stocks');
    assert.equal(etfPlan.stockInfo?.exchange, 'AMS');
    assert.equal(etfPlan.stockInfo?.quoteType, 'ETF');
    assert.deepEqual(etfPlan.watchlist, ['BTCUSDT', 'AAPL', 'KRAKEN:SOL-USD', 'IWDA.AS']);

    // 3. On-chain DEX holding preserves DEX prefix and pair metadata
    const dexSym = 'DEX:solana:BONK:7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm';
    const dexPlan = resolvePortfolioAutoWatchlistAdd(etfPlan.watchlist, {
      symbol: dexSym,
      assetType: 'crypto',
      pairMeta: {
        symbol: dexSym,
        base: 'BONK',
        quote: 'USD',
        pricePrecision: 6,
        volumePrecision: 0,
        source: 'dex',
        network: 'solana',
        dexId: 'raydium',
      },
    });
    assert.equal(dexPlan.shouldAdd, true);
    assert.equal(dexPlan.symbol, dexSym);
    assert.equal(dexPlan.sourceLabel, 'DEX');
    assert.equal(dexPlan.sectionKey, 'crypto');
    assert.equal(dexPlan.pairMeta?.dexId, 'raydium');
  });

  it('deduplicates portfolio auto-adds case-insensitively without modifying existing watchlist entries', () => {
    const existingWatchlist = ['BTCUSDT', 'KRAKEN:ETH-USD', 'NVDA'];

    // Case-insensitive Binance match
    const dupBinance = resolvePortfolioAutoWatchlistAdd(existingWatchlist, {
      symbol: 'btcusdt',
      assetType: 'crypto',
    });
    assert.equal(dupBinance.shouldAdd, false);
    assert.equal(dupBinance.symbol, 'BTCUSDT');
    assert.deepEqual(dupBinance.watchlist, existingWatchlist);

    // Legacy slash pair match resolves to existing BTCUSDT
    const dupSlash = resolvePortfolioAutoWatchlistAdd(existingWatchlist, {
      symbol: 'btc/usdt',
      assetType: 'crypto',
    });
    assert.equal(dupSlash.shouldAdd, false);
    assert.deepEqual(dupSlash.watchlist, existingWatchlist);

    // Case-insensitive exchange-prefixed pair match
    const dupKraken = resolvePortfolioAutoWatchlistAdd(existingWatchlist, {
      symbol: 'kraken:eth-usd',
      assetType: 'crypto',
    });
    assert.equal(dupKraken.shouldAdd, false);
    assert.equal(dupKraken.symbol, 'KRAKEN:ETH-USD');
    assert.deepEqual(dupKraken.watchlist, existingWatchlist);

    // Case-insensitive stock ticker match
    const dupStock = resolvePortfolioAutoWatchlistAdd(existingWatchlist, {
      symbol: 'nvda',
      assetType: 'stock',
    });
    assert.equal(dupStock.shouldAdd, false);
    assert.deepEqual(dupStock.watchlist, existingWatchlist);
  });

  it('keeps sync strictly one-way so watchlist additions and removals never modify portfolio holdings', () => {
    const initialHoldings: PortfolioHolding[] = [
      {
        id: 'h_btc',
        symbol: 'BTCUSDT',
        assetType: 'crypto',
        quantity: 0.5,
        avgBuyPrice: 60000,
        currency: 'USD',
      },
    ];
    const portfolioSnapshot = JSON.stringify(initialHoldings);
    let watchlist = ['BTCUSDT'];

    // Adding a new symbol manually to the watchlist does not mutate portfolio holdings
    const manualAdd = appendWatchlistSymbol(watchlist, 'SPY');
    watchlist = manualAdd.watchlist;
    assert.deepEqual(watchlist, ['BTCUSDT', 'SPY']);
    assert.equal(JSON.stringify(initialHoldings), portfolioSnapshot);

    // Manually removing a held symbol from the watchlist keeps it removed and leaves portfolio intact
    watchlist = removeWatchlistSymbol(watchlist, 'BTCUSDT');
    assert.deepEqual(watchlist, ['SPY']);
    assert.equal(JSON.stringify(initialHoldings), portfolioSnapshot);
  });
});




