import type {
  PortfolioAnalyticsPoint,
  PortfolioBenchmarkComparisonMetrics,
  PortfolioBenchmarkKey,
  PortfolioRiskMetrics,
} from '../types/trading.ts';

export const PORTFOLIO_BENCHMARK_KEYS: readonly PortfolioBenchmarkKey[] = [
  'BTC',
  'SPY',
  'QQQ',
  'GLD',
] as const;

export const DEFAULT_RISK_FREE_RATE_PCT = 4.25;

const MS_PER_YEAR = 365 * 24 * 60 * 60 * 1000;
const MIN_STAT_INTERVALS = 4;
const EPSILON_STD = 1e-9;
const EPSILON_VAR = 1e-12;

function round2(value: number): number {
  const rounded = Number(value.toFixed(2));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function getPointBenchmarkReturn(
  point: PortfolioAnalyticsPoint,
  key: PortfolioBenchmarkKey
): number | null {
  const fromMap = point.benchmarkReturns?.[key];
  if (typeof fromMap === 'number' && Number.isFinite(fromMap)) {
    return fromMap;
  }
  if (key === 'BTC' && typeof point.btcReturnPct === 'number' && Number.isFinite(point.btcReturnPct)) {
    return point.btcReturnPct;
  }
  return null;
}

export interface ComputePortfolioRiskMetricsInput {
  points: PortfolioAnalyticsPoint[];
  ytdReturnPct: number | null;
  riskFreeRatePct?: number;
  availableBenchmarks?: Partial<Record<PortfolioBenchmarkKey, boolean>>;
}

/**
 * Computes deterministic portfolio return & risk statistics from an aligned equity/benchmark grid.
 * Returns null cleanly whenever sample size is insufficient or variance is zero.
 */
export function computePortfolioRiskMetrics(
  input: ComputePortfolioRiskMetricsInput
): PortfolioRiskMetrics {
  const {
    points,
    ytdReturnPct,
    riskFreeRatePct = DEFAULT_RISK_FREE_RATE_PCT,
    availableBenchmarks,
  } = input;

  const emptyBenchmarks: Record<PortfolioBenchmarkKey, PortfolioBenchmarkComparisonMetrics> = {
    BTC: { benchmarkReturnPct: null, alphaPct: null, beta: null },
    SPY: { benchmarkReturnPct: null, alphaPct: null, beta: null },
    QQQ: { benchmarkReturnPct: null, alphaPct: null, beta: null },
    GLD: { benchmarkReturnPct: null, alphaPct: null, beta: null },
  };

  const sanitizedYtd =
    typeof ytdReturnPct === 'number' && Number.isFinite(ytdReturnPct)
      ? round2(ytdReturnPct)
      : null;

  // Filter to aligned segment starting from the first positive equity valuation
  const firstPositiveIdx = points.findIndex(
    (p) => Number.isFinite(p.portfolioValueUsd) && p.portfolioValueUsd > 0
  );

  if (firstPositiveIdx < 0 || points.length - firstPositiveIdx < 2) {
    return {
      periodReturnPct: null,
      ytdReturnPct: sanitizedYtd,
      maxDrawdownPct: null,
      sharpeRatio: null,
      riskFreeRatePct,
      byBenchmark: emptyBenchmarks,
    };
  }

  const activePoints = points.slice(firstPositiveIdx);
  const firstPt = activePoints[0];
  const lastPt = activePoints[activePoints.length - 1];

  // 1. Period Return
  const periodReturnPct =
    Number.isFinite(lastPt.portfolioReturnPct)
      ? round2(lastPt.portfolioReturnPct)
      : firstPt.portfolioValueUsd > 0 && Number.isFinite(lastPt.portfolioValueUsd)
        ? round2(((lastPt.portfolioValueUsd - firstPt.portfolioValueUsd) / firstPt.portfolioValueUsd) * 100)
        : null;

  // 2. Max Drawdown (peak-to-trough % on positive equity values, <= 0)
  let runningPeak = activePoints[0].portfolioValueUsd;
  let worstDrawdown = 0;
  let positiveCount = 0;
  for (const pt of activePoints) {
    if (!Number.isFinite(pt.portfolioValueUsd) || pt.portfolioValueUsd <= 0) continue;
    positiveCount += 1;
    if (pt.portfolioValueUsd > runningPeak) {
      runningPeak = pt.portfolioValueUsd;
    }
    if (runningPeak > 0) {
      const dd = ((pt.portfolioValueUsd - runningPeak) / runningPeak) * 100;
      if (dd < worstDrawdown) {
        worstDrawdown = dd;
      }
    }
  }
  const maxDrawdownPct = positiveCount >= 2 ? round2(worstDrawdown) : null;

  // 3. Portfolio step returns for Sharpe & Beta
  const stepReturns: Array<{
    idx: number;
    portfolioReturn: number;
    dtMs: number;
  }> = [];

  for (let i = 1; i < activePoints.length; i++) {
    const prev = activePoints[i - 1];
    const curr = activePoints[i];
    const dtMs = curr.timestamp - prev.timestamp;
    if (
      dtMs > 0 &&
      Number.isFinite(prev.portfolioValueUsd) &&
      prev.portfolioValueUsd > 0 &&
      Number.isFinite(curr.portfolioValueUsd) &&
      curr.portfolioValueUsd > 0
    ) {
      const r = (curr.portfolioValueUsd - prev.portfolioValueUsd) / prev.portfolioValueUsd;
      if (Number.isFinite(r)) {
        stepReturns.push({ idx: i, portfolioReturn: r, dtMs });
      }
    }
  }

  // 4. Annualized Sharpe Ratio (fixed Rf = 4.25% by default)
  let sharpeRatio: number | null = null;
  if (stepReturns.length >= MIN_STAT_INTERVALS) {
    const totalSpanMs = stepReturns.reduce((acc, s) => acc + s.dtMs, 0);
    if (totalSpanMs > 0) {
      const avgStepMs = totalSpanMs / stepReturns.length;
      const periodsPerYear = MS_PER_YEAR / avgStepMs;
      const rfPerStep = (riskFreeRatePct / 100) / periodsPerYear;
      const excess = stepReturns.map((s) => s.portfolioReturn - rfPerStep);
      const meanExcess = excess.reduce((acc, v) => acc + v, 0) / excess.length;
      const variance =
        excess.reduce((acc, v) => acc + (v - meanExcess) * (v - meanExcess), 0) /
        (excess.length - 1);
      const stdDev = Math.sqrt(Math.max(0, variance));
      if (stdDev > EPSILON_STD && Number.isFinite(periodsPerYear) && periodsPerYear > 0) {
        const rawSharpe = (meanExcess / stdDev) * Math.sqrt(periodsPerYear);
        if (Number.isFinite(rawSharpe)) {
          sharpeRatio = round2(rawSharpe);
        }
      }
    }
  }

  // 5. Per-benchmark return, Alpha (excess return), and Beta (cov / var)
  const byBenchmark: Record<PortfolioBenchmarkKey, PortfolioBenchmarkComparisonMetrics> = {
    BTC: { benchmarkReturnPct: null, alphaPct: null, beta: null },
    SPY: { benchmarkReturnPct: null, alphaPct: null, beta: null },
    QQQ: { benchmarkReturnPct: null, alphaPct: null, beta: null },
    GLD: { benchmarkReturnPct: null, alphaPct: null, beta: null },
  };

  for (const key of PORTFOLIO_BENCHMARK_KEYS) {
    if (availableBenchmarks && availableBenchmarks[key] === false) {
      continue;
    }

    const firstRet = getPointBenchmarkReturn(firstPt, key);
    const lastRet = getPointBenchmarkReturn(lastPt, key);
    if (firstRet === null || lastRet === null) {
      continue;
    }

    const benchmarkReturnPct = round2(lastRet);
    const alphaPct =
      periodReturnPct !== null ? round2(periodReturnPct - benchmarkReturnPct) : null;

    // Collect paired step returns from normalized benchmark levels (1 + retPct / 100)
    const pairs: Array<{ rp: number; rb: number }> = [];
    for (const step of stepReturns) {
      const prevBenchPct = getPointBenchmarkReturn(activePoints[step.idx - 1], key);
      const currBenchPct = getPointBenchmarkReturn(activePoints[step.idx], key);
      if (prevBenchPct === null || currBenchPct === null) continue;
      const prevLevel = 1 + prevBenchPct / 100;
      const currLevel = 1 + currBenchPct / 100;
      if (prevLevel <= 0 || currLevel <= 0) continue;
      const rb = (currLevel - prevLevel) / prevLevel;
      if (Number.isFinite(rb)) {
        pairs.push({ rp: step.portfolioReturn, rb });
      }
    }

    let beta: number | null = null;
    if (pairs.length >= MIN_STAT_INTERVALS) {
      const n = pairs.length;
      const meanP = pairs.reduce((acc, p) => acc + p.rp, 0) / n;
      const meanB = pairs.reduce((acc, p) => acc + p.rb, 0) / n;
      let covSum = 0;
      let varBSum = 0;
      for (const p of pairs) {
        const dp = p.rp - meanP;
        const db = p.rb - meanB;
        covSum += dp * db;
        varBSum += db * db;
      }
      const varB = varBSum / (n - 1);
      if (varB > EPSILON_VAR) {
        const rawBeta = covSum / (n - 1) / varB;
        if (Number.isFinite(rawBeta)) {
          beta = round2(rawBeta);
        }
      }
    }

    byBenchmark[key] = {
      benchmarkReturnPct,
      alphaPct,
      beta,
    };
  }

  return {
    periodReturnPct,
    ytdReturnPct: sanitizedYtd,
    maxDrawdownPct,
    sharpeRatio,
    riskFreeRatePct,
    byBenchmark,
  };
}
