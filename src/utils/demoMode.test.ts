import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDemoMarketBriefPreview,
  buildDemoPortfolioAnalytics,
  buildExitDemoUrl,
  computeDemoEmaPreview,
  createDemoAlerts,
  createDemoChartDrawings,
  createDemoChartDrawingsFromBars,
  createDemoCompareOverlays,
  createDemoEmaSnapshots,
  createDemoPortfolioHoldings,
  createDemoQuotes,
  createDemoStockMeta,
  createDemoWorkspace,
  isDemoMode,
} from './demoMode.ts';
import { computePortfolioDashboardSummary } from './portfolio.ts';
import { sanitizeMarketBriefSettings } from './marketBrief.ts';

test('isDemoMode activates strictly for ?demo=1 and buildExitDemoUrl strips demo param', () => {
  assert.equal(isDemoMode('?demo=1'), true);
  assert.equal(isDemoMode('?symbol=BTCUSDT&demo=1'), true);
  assert.equal(isDemoMode('?demo=0'), false);
  assert.equal(isDemoMode('?demo=true'), false);
  assert.equal(isDemoMode(''), false);

  assert.equal(buildExitDemoUrl('https://vinnieview.app/?demo=1'), '/');
  assert.equal(
    buildExitDemoUrl('https://vinnieview.app/?symbol=NVDA&demo=1#chart'),
    '/?symbol=NVDA#chart'
  );
});

test('createDemoPortfolioHoldings provides realistic holdings with multi-lot buys/sells/fees and realized PnL', () => {
  const fixedNow = Date.UTC(2026, 11, 18, 18, 0, 0);
  const holdings = createDemoPortfolioHoldings(fixedNow);
  const quotes = createDemoQuotes(fixedNow);
  const stockMeta = createDemoStockMeta();

  assert.ok(holdings.length >= 6);
  assert.ok(holdings.some((h) => h.assetType === 'crypto'));
  assert.ok(holdings.some((h) => h.assetType === 'stock'));
  assert.ok(stockMeta.NVDA && stockMeta.MSFT && stockMeta.AAPL);

  for (const h of holdings) {
    assert.ok(h.quantity > 0);
    assert.ok(h.avgBuyPrice > 0);
    assert.ok(Array.isArray(h.transactions) && h.transactions.length >= 2);
    assert.ok(quotes[h.symbol] && quotes[h.symbol].price > 0);
    for (const tx of h.transactions) {
      assert.ok(typeof tx.fee === 'number' && tx.fee > 0, `Expected positive fee on ${tx.id}`);
    }
  }

  // At least one holding has partial profit-taking sells with realized PnL
  assert.ok(holdings.some((h) => (h.realizedPnl ?? 0) > 0));
  assert.ok(
    holdings.some((h) => (h.transactions ?? []).some((tx) => tx.type === 'sell'))
  );

  const dashboard = computePortfolioDashboardSummary(holdings, quotes);
  assert.ok(dashboard.totalValueUsd > 100_000);
  assert.ok(dashboard.totalCostBasisUsd > 50_000);
  assert.ok(dashboard.totalRealizedPnlUsd > 0);
});

test('buildDemoPortfolioAnalytics replays dated quantities and generates consistent curves strictly in memory', () => {
  const fixedNow = Date.UTC(2026, 11, 18, 18, 0, 0);
  const holdings = createDemoPortfolioHoldings(fixedNow);
  const quotes = createDemoQuotes(fixedNow);
  const ranges = ['24h', '7d', '30d', '90d', 'all'] as const;

  for (const range of ranges) {
    const res = buildDemoPortfolioAnalytics(holdings, range, quotes, fixedNow);
    assert.equal(res.range, range);
    assert.equal(res.valuationMode, 'dated');
    assert.ok(res.points.length >= 20);
    assert.equal(res.points[0].portfolioReturnPct, 0);
    assert.equal(res.points[0].btcReturnPct, 0);
    assert.ok(res.points[res.points.length - 1].portfolioValueUsd > 100_000);
    for (const h of holdings) {
      const m = res.assetMetrics[h.symbol];
      assert.ok(m, `Expected metrics for ${h.symbol}`);
      assert.equal(typeof m.change1h, 'number');
      assert.equal(typeof m.change24h, 'number');
      assert.equal(typeof m.change7d, 'number');
      assert.equal(typeof m.change30d, 'number');
    }
  }

  // Empty demo holdings produce empty points cleanly
  const emptyRes = buildDemoPortfolioAnalytics([], '30d', quotes, fixedNow);
  assert.deepEqual(emptyRes.points, []);
  assert.equal(emptyRes.portfolioChange24hUsd, 0);
});

test('createDemoAlerts and EMA snapshot/preview helpers populate active, triggered, and dynamic EMA alerts locally', () => {
  const fixedNow = Date.UTC(2026, 11, 18, 18, 0, 0);
  const alerts = createDemoAlerts(fixedNow);
  const quotes = createDemoQuotes(fixedNow);

  assert.ok(alerts.length >= 6);
  assert.ok(alerts.some((a) => a.active && a.alertType === 'price'));
  assert.ok(alerts.some((a) => a.active && a.alertType === 'ema'));
  assert.ok(alerts.some((a) => !a.active && typeof a.triggeredAt === 'number'));

  const snapshots = createDemoEmaSnapshots(alerts, quotes, fixedNow);
  const emaAlerts = alerts.filter((a) => a.alertType === 'ema');
  assert.equal(Object.keys(snapshots).length, emaAlerts.length);
  for (const emaAlert of emaAlerts) {
    const snap = snapshots[emaAlert.id];
    assert.ok(snap && typeof snap.emaValue === 'number' && snap.emaValue > 0);
    assert.ok(typeof snap.distancePct === 'number');
  }

  const preview = computeDemoEmaPreview('BTCUSDT', 50, '1d', quotes.BTCUSDT.price);
  assert.ok(preview.value !== null && preview.value > 0 && preview.value < quotes.BTCUSDT.price);
  assert.ok(preview.distancePct !== null && preview.distancePct > 0);
});

test('buildDemoMarketBriefPreview generates dynamic sections respecting marketBrief toggles', () => {
  const fixedNow = Date.UTC(2026, 11, 18, 18, 0, 0);
  const ws = createDemoWorkspace(fixedNow);
  const holdings = createDemoPortfolioHoldings(fixedNow);
  const alerts = createDemoAlerts(fixedNow);
  const quotes = createDemoQuotes(fixedNow);

  assert.equal(ws.activeSymbol, 'BTCUSDT');
  assert.ok(ws.watchlist.includes('BTCUSDT'));
  assert.ok(ws.watchlist.includes('NVDA'));
  assert.equal(ws.marketBrief?.cadence, 'daily');

  const fullPreview = buildDemoMarketBriefPreview(
    sanitizeMarketBriefSettings(ws.marketBrief),
    holdings,
    alerts,
    quotes,
    fixedNow
  );
  assert.ok(fullPreview.portfolioSummary && fullPreview.portfolioSummary.includes('$'));
  assert.ok(fullPreview.movers.length > 0);
  assert.ok(fullPreview.approachingAlerts.length > 0);
  assert.ok(fullPreview.aiRecap && fullPreview.aiRecap.length > 20);

  const trimmedPreview = buildDemoMarketBriefPreview(
    sanitizeMarketBriefSettings({
      ...ws.marketBrief,
      includePortfolioPnl: false,
      includeWatchlistMovers: false,
      includeApproachingAlerts: false,
      includeAiRecap: false,
    }),
    holdings,
    alerts,
    quotes,
    fixedNow
  );
  assert.equal(trimmedPreview.portfolioSummary, null);
  assert.deepEqual(trimmedPreview.movers, []);
  assert.deepEqual(trimmedPreview.approachingAlerts, []);
  assert.equal(trimmedPreview.aiRecap, null);
});

test('demo chart annotations seed trendline, S/R lines, Fluent 3D stickers, compare overlay, and ratio pairs', () => {
  const fixedNow = Date.UTC(2026, 11, 18, 18, 0, 0);
  const ws = createDemoWorkspace(fixedNow);
  const overlays = createDemoCompareOverlays();

  assert.ok(ws.watchlist.includes('RATIO:BTCUSDT/NVDA'));
  assert.ok(ws.watchlist.includes('RATIO:ETHUSDT/BTCUSDT'));
  assert.equal(overlays.length, 1);
  assert.equal(overlays[0].symbol, 'ETHUSDT');
  assert.equal(overlays[0].visible, true);

  const initialDrawings = ws.drawingsBySymbol.BTCUSDT ?? [];
  assert.equal(initialDrawings.length, createDemoChartDrawings(fixedNow).length);
  assert.ok(initialDrawings.some((d) => d.name === 'segment'));
  assert.ok(initialDrawings.filter((d) => d.name === 'horizontalStraightLine').length >= 2);
  assert.equal(initialDrawings.filter((d) => d.name === 'emojiMarker').length, 2);

  // Calibrate onto synthetic bars and verify every anchor lies inside the bar timestamp window
  const syntheticBars = Array.from({ length: 60 }, (_, idx) => {
    const base = 82_000 + idx * 140 + Math.sin(idx / 4) * 900;
    return {
      timestamp: fixedNow - (60 - idx) * 4 * 60 * 60 * 1000,
      open: base,
      high: base + 550,
      low: base - 480,
      close: base + (idx % 3 === 0 ? 320 : -110),
      volume: 1200 + idx * 10,
    };
  });

  const anchored = createDemoChartDrawingsFromBars(syntheticBars, 'BTCUSDT');
  assert.equal(anchored.length, 5);
  const minTs = syntheticBars[0].timestamp;
  const maxTs = syntheticBars[syntheticBars.length - 1].timestamp;
  for (const drawing of anchored) {
    assert.ok(drawing.id.startsWith('demo_draw_'));
    for (const pt of drawing.points) {
      assert.ok(
        typeof pt.timestamp === 'number' && pt.timestamp >= minTs && pt.timestamp <= maxTs,
        `Expected ${drawing.id} timestamp within loaded bars`
      );
      assert.ok(typeof pt.value === 'number' && pt.value > 70_000 && pt.value < 105_000);
    }
  }
});
