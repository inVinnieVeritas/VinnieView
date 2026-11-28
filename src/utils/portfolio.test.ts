import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PortfolioHolding, TickerQuote } from '../types/trading';
import {
  applyBuyTransaction,
  applySellTransaction,
  areHoldingsEqual,
  computeHoldingValuation,
  computePortfolioSummary,
  mergeHoldings,
  sanitizeHolding,
  sanitizeHoldingsList,
} from './portfolio';
import { buildWorkspaceBackup, createDefaultWorkspace, validateWorkspaceBackup } from './storage';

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
});
