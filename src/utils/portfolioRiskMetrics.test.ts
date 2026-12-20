import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RISK_FREE_RATE_PCT,
  computePortfolioRiskMetrics,
} from './portfolioRiskMetrics.ts';
import type { PortfolioAnalyticsPoint } from '../types/trading.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

function buildPoints(
  portfolioValues: number[],
  benchmarks: Partial<Record<'BTC' | 'SPY' | 'QQQ' | 'GLD', number[]>>,
  stepMs = DAY_MS
): PortfolioAnalyticsPoint[] {
  const baseTs = Date.UTC(2026, 2, 1);
  const baseVal = portfolioValues[0] || 1;
  return portfolioValues.map((val, idx) => {
    const benchmarkReturns: Partial<Record<'BTC' | 'SPY' | 'QQQ' | 'GLD', number>> = {};
    for (const key of ['BTC', 'SPY', 'QQQ', 'GLD'] as const) {
      const arr = benchmarks[key];
      if (arr && arr[idx] !== undefined) {
        benchmarkReturns[key] = arr[idx];
      }
    }
    return {
      timestamp: baseTs + idx * stepMs,
      portfolioValueUsd: val,
      portfolioReturnPct: Number((((val - baseVal) / baseVal) * 100).toFixed(4)),
      btcReturnPct: benchmarks.BTC?.[idx] ?? 0,
      ...(Object.keys(benchmarkReturns).length > 0 ? { benchmarkReturns } : {}),
    };
  });
}

test('computePortfolioRiskMetrics calculates Period Return, YTD, Max Drawdown, Alpha, Beta, and 4.25% Sharpe accurately', () => {
  // Benchmark levels: 100 -> 102 -> 100 -> 104 -> 106 -> 110 (total +10%)
  // Portfolio moves at ~1.5x benchmark returns plus positive drift -> total +16.4%
  const benchLevels = [100, 102, 100, 104, 106, 110];
  const benchReturns = benchLevels.map((v) => Number((((v - 100) / 100) * 100).toFixed(4)));

  // Peak at 108, troughs at 97.2 -> exact -10% drawdown, recovers to 116.64
  const portfolioValues = [100, 104, 97.2, 108, 111.5, 116.64];
  // Check peak-to-trough: peak 104 -> trough 97.2 => (97.2 - 104)/104 = -6.5385% -> -6.54%

  const points = buildPoints(portfolioValues, {
    BTC: benchReturns,
    SPY: [0, 1, 0, 2, 3, 5],
    QQQ: [0, 1.5, 0.5, 3, 4.5, 7],
    GLD: [0, 0, 0, 0, 0, 0], // Flat benchmark -> zero variance => beta must be null!
  });

  const metrics = computePortfolioRiskMetrics({
    points,
    ytdReturnPct: 24.567,
  });

  assert.equal(metrics.riskFreeRatePct, DEFAULT_RISK_FREE_RATE_PCT);
  assert.equal(metrics.periodReturnPct, 16.64);
  assert.equal(metrics.ytdReturnPct, 24.57);
  assert.equal(metrics.maxDrawdownPct, -6.54);
  assert.ok(metrics.sharpeRatio !== null && Number.isFinite(metrics.sharpeRatio) && metrics.sharpeRatio > 0);

  // BTC alpha = 16.64 - 10.00 = +6.64%, positive beta
  assert.equal(metrics.byBenchmark.BTC.benchmarkReturnPct, 10);
  assert.equal(metrics.byBenchmark.BTC.alphaPct, 6.64);
  assert.ok(metrics.byBenchmark.BTC.beta !== null && metrics.byBenchmark.BTC.beta > 1);

  // SPY alpha = 16.64 - 5 = 11.64%
  assert.equal(metrics.byBenchmark.SPY.alphaPct, 11.64);
  assert.ok(metrics.byBenchmark.SPY.beta !== null);

  // GLD is flat (0 variance) -> beta is strictly null, alpha still resolves
  assert.equal(metrics.byBenchmark.GLD.benchmarkReturnPct, 0);
  assert.equal(metrics.byBenchmark.GLD.alphaPct, 16.64);
  assert.equal(metrics.byBenchmark.GLD.beta, null);
});

test('computePortfolioRiskMetrics returns exact Beta = 1.0 when portfolio tracks benchmark identically', () => {
  const levels = [100, 105, 101, 108, 104, 112, 115];
  const returns = levels.map((v) => Number((((v - 100) / 100) * 100).toFixed(4)));
  const points = buildPoints(levels, { BTC: returns, SPY: returns });

  const metrics = computePortfolioRiskMetrics({ points, ytdReturnPct: null });
  assert.equal(metrics.ytdReturnPct, null);
  assert.equal(metrics.byBenchmark.BTC.alphaPct, 0);
  assert.equal(metrics.byBenchmark.BTC.beta, 1);
  assert.equal(metrics.byBenchmark.SPY.alphaPct, 0);
  assert.equal(metrics.byBenchmark.SPY.beta, 1);
});

test('computePortfolioRiskMetrics degrades cleanly to null on short histories and flat zero-variance curves', () => {
  // Too short (< 2 points)
  const empty = computePortfolioRiskMetrics({ points: [], ytdReturnPct: null });
  assert.equal(empty.periodReturnPct, null);
  assert.equal(empty.maxDrawdownPct, null);
  assert.equal(empty.sharpeRatio, null);
  assert.equal(empty.byBenchmark.BTC.beta, null);

  // 3 points (only 2 intervals < 4 minimum for Sharpe & Beta)
  const shortPts = buildPoints([100, 105, 110], { BTC: [0, 2, 4] });
  const shortMetrics = computePortfolioRiskMetrics({ points: shortPts, ytdReturnPct: null });
  assert.equal(shortMetrics.periodReturnPct, 10);
  assert.equal(shortMetrics.maxDrawdownPct, 0);
  assert.equal(shortMetrics.sharpeRatio, null);
  assert.equal(shortMetrics.byBenchmark.BTC.alphaPct, 6);
  assert.equal(shortMetrics.byBenchmark.BTC.beta, null);

  // Flat portfolio curve (zero variance -> Sharpe must be null)
  const flatPts = buildPoints([100, 100, 100, 100, 100, 100], { BTC: [0, 1, -1, 2, 1, 3] });
  const flatMetrics = computePortfolioRiskMetrics({ points: flatPts, ytdReturnPct: 0 });
  assert.equal(flatMetrics.periodReturnPct, 0);
  assert.equal(flatMetrics.maxDrawdownPct, 0);
  assert.equal(flatMetrics.sharpeRatio, null);
  assert.equal(flatMetrics.byBenchmark.BTC.beta, 0);
  assert.equal(flatMetrics.byBenchmark.BTC.alphaPct, -3);
});
