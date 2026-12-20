import React, { useMemo, useState } from 'react';
import { Lock } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  MarketPair,
  PortfolioAnalyticsPoint,
  PortfolioAnalyticsRange,
  PortfolioBenchmarkKey,
  PortfolioRiskMetrics,
} from '../types/trading';
import type { AllocationSlice } from '../utils/portfolio';
import {
  DEFAULT_RISK_FREE_RATE_PCT,
  PORTFOLIO_BENCHMARK_KEYS,
} from '../utils/portfolioRiskMetrics';
import { formatCurrencyAmount, formatPercent } from '../utils/market';
import { AssetIcon } from './AssetIcon';

interface PortfolioChartsProps {
  points: PortfolioAnalyticsPoint[];
  valuationMode: 'dated' | 'backtest';
  range: PortfolioAnalyticsRange;
  onRangeChange: (range: PortfolioAnalyticsRange) => void;
  allocations: AllocationSlice[];
  totalValueUsd: number;
  riskMetrics?: PortfolioRiskMetrics;
  dexPairs: Record<string, MarketPair>;
  loading: boolean;
  error: string | null;
  authRequired?: boolean;
  firebaseConfigured?: boolean;
  onSignIn?: () => void;
  privacyMode: boolean;
  hasHoldings: boolean;
  onOpenChart: (symbol: string) => void;
}

const BENCHMARK_CONFIG: Record<PortfolioBenchmarkKey, { label: string; color: string }> = {
  BTC: { label: 'BTC', color: '#f97316' },
  SPY: { label: 'SPY', color: '#38bdf8' },
  QQQ: { label: 'QQQ', color: '#a78bfa' },
  GLD: { label: 'GLD', color: '#eab308' },
};

interface FlattenedBenchmarkPoint extends PortfolioAnalyticsPoint {
  bench_BTC?: number;
  bench_SPY?: number;
  bench_QQQ?: number;
  bench_GLD?: number;
}

const RANGE_OPTIONS: Array<{ id: PortfolioAnalyticsRange; label: string }> = [
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: '90d', label: '90d' },
  { id: 'all', label: 'All' },
];

function formatAxisTime(ts: number, range: PortfolioAnalyticsRange): string {
  const d = new Date(ts);
  if (range === '24h') {
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  if (range === 'all') {
    return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatTooltipTimestamp(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatCompactUsdAxis(value: number, privacyMode: boolean): string {
  if (privacyMode) return '••••';
  if (!Number.isFinite(value)) return '$0';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}K`;
  if (abs >= 10) return `${sign}$${abs.toFixed(0)}`;
  return `${sign}$${abs.toFixed(2)}`;
}

interface HistoryTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: PortfolioAnalyticsPoint }>;
  privacyMode: boolean;
}

function HistoryTooltip({ active, payload, privacyMode }: HistoryTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  const isPos = pt.portfolioReturnPct >= 0;

  return (
    <div className="rounded border border-[#2a2e39] bg-[#131722] px-3 py-2 shadow-xl">
      <div className="text-[11px] text-[#787b86]">{formatTooltipTimestamp(pt.timestamp)}</div>
      <div className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
        {privacyMode ? '••••' : formatCurrencyAmount(pt.portfolioValueUsd, 'USD', 2)}
      </div>
      <div
        className={`mt-0.5 font-mono text-[11px] tabular-nums ${
          isPos ? 'text-[#089981]' : 'text-[#f23645]'
        }`}
      >
        {formatPercent(pt.portfolioReturnPct)} in range
      </div>
    </div>
  );
}

interface BenchmarkComparisonTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: FlattenedBenchmarkPoint }>;
  enabledBenchmarks: PortfolioBenchmarkKey[];
  primaryBenchmark: PortfolioBenchmarkKey;
}

function getFlattenedBenchmarkVal(
  pt: FlattenedBenchmarkPoint,
  key: PortfolioBenchmarkKey
): number | null {
  const val = pt[`bench_${key}`];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function BenchmarkComparisonTooltip({
  active,
  payload,
  enabledBenchmarks,
  primaryBenchmark,
}: BenchmarkComparisonTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  const primaryVal = getFlattenedBenchmarkVal(pt, primaryBenchmark);
  const spread = primaryVal !== null ? pt.portfolioReturnPct - primaryVal : null;

  return (
    <div className="rounded border border-[#2a2e39] bg-[#131722] px-3 py-2 shadow-xl">
      <div className="text-[11px] text-[#787b86]">{formatTooltipTimestamp(pt.timestamp)}</div>
      <div className="mt-1.5 space-y-1 font-mono text-xs tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-[#d1d4dc]">
            <span className="inline-block h-2 w-2 bg-[#2962ff]" />
            Portfolio
          </span>
          <span
            className={
              pt.portfolioReturnPct >= 0
                ? 'font-semibold text-[#089981]'
                : 'font-semibold text-[#f23645]'
            }
          >
            {formatPercent(pt.portfolioReturnPct)}
          </span>
        </div>
        {enabledBenchmarks.map((key) => {
          const val = getFlattenedBenchmarkVal(pt, key);
          if (val === null) return null;
          return (
            <div key={key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-[#d1d4dc]">
                <span
                  className="inline-block h-2 w-2"
                  style={{ backgroundColor: BENCHMARK_CONFIG[key].color }}
                />
                {BENCHMARK_CONFIG[key].label}
              </span>
              <span
                className={
                  val >= 0 ? 'font-semibold text-[#089981]' : 'font-semibold text-[#f23645]'
                }
              >
                {formatPercent(val)}
              </span>
            </div>
          );
        })}
        {spread !== null && (
          <div className="flex items-center justify-between gap-4 border-t border-[#2a2e39] pt-1 text-[11px]">
            <span className="text-[#787b86]">vs. {primaryBenchmark}</span>
            <span className={spread >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}>
              {formatPercent(spread)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function formatNullablePercent(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return formatPercent(val);
}

function formatNullableRatio(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return val.toFixed(2);
}

export function PortfolioCharts({
  points,
  valuationMode,
  range,
  onRangeChange,
  allocations,
  totalValueUsd,
  riskMetrics,
  dexPairs,
  loading,
  error,
  authRequired = false,
  firebaseConfigured = true,
  onSignIn,
  privacyMode,
  hasHoldings,
  onOpenChart,
}: PortfolioChartsProps) {
  const [chartMode, setChartMode] = useState<'history' | 'allocation'>('history');
  const [activeSliceIndex, setActiveSliceIndex] = useState<number | null>(null);
  const [enabledBenchmarks, setEnabledBenchmarks] = useState<PortfolioBenchmarkKey[]>(['BTC']);
  const [primaryBenchmark, setPrimaryBenchmark] = useState<PortfolioBenchmarkKey>('BTC');

  const chartSeries = useMemo<FlattenedBenchmarkPoint[]>(() => {
    return points.map((pt) => {
      const btc =
        typeof pt.benchmarkReturns?.BTC === 'number' && Number.isFinite(pt.benchmarkReturns.BTC)
          ? pt.benchmarkReturns.BTC
          : Number.isFinite(pt.btcReturnPct)
            ? pt.btcReturnPct
            : undefined;
      const spy =
        typeof pt.benchmarkReturns?.SPY === 'number' && Number.isFinite(pt.benchmarkReturns.SPY)
          ? pt.benchmarkReturns.SPY
          : undefined;
      const qqq =
        typeof pt.benchmarkReturns?.QQQ === 'number' && Number.isFinite(pt.benchmarkReturns.QQQ)
          ? pt.benchmarkReturns.QQQ
          : undefined;
      const gld =
        typeof pt.benchmarkReturns?.GLD === 'number' && Number.isFinite(pt.benchmarkReturns.GLD)
          ? pt.benchmarkReturns.GLD
          : undefined;
      return {
        ...pt,
        bench_BTC: btc,
        bench_SPY: spy,
        bench_QQQ: qqq,
        bench_GLD: gld,
      };
    });
  }, [points]);

  const availableBenchmarks = useMemo<Record<PortfolioBenchmarkKey, boolean>>(() => {
    const last = chartSeries[chartSeries.length - 1];
    return {
      BTC: last?.bench_BTC !== undefined,
      SPY: last?.bench_SPY !== undefined,
      QQQ: last?.bench_QQQ !== undefined,
      GLD: last?.bench_GLD !== undefined,
    };
  }, [chartSeries]);

  const handleToggleBenchmark = (key: PortfolioBenchmarkKey) => {
    setEnabledBenchmarks((prev) => {
      const isActive = prev.includes(key);
      if (isActive) {
        const next = prev.filter((k) => k !== key);
        if (primaryBenchmark === key && next.length > 0) {
          setPrimaryBenchmark(next[0]);
        }
        return next;
      }
      setPrimaryBenchmark(key);
      const nextSet = new Set([...prev, key]);
      return PORTFOLIO_BENCHMARK_KEYS.filter((k) => nextSet.has(k));
    });
  };

  const handleSelectPrimaryBenchmark = (key: PortfolioBenchmarkKey) => {
    setPrimaryBenchmark(key);
    setEnabledBenchmarks((prev) => {
      if (prev.includes(key)) return prev;
      const nextSet = new Set([...prev, key]);
      return PORTFOLIO_BENCHMARK_KEYS.filter((k) => nextSet.has(k));
    });
  };

  const rangeDelta = useMemo(() => {
    if (chartSeries.length < 2) return null;
    const firstNonZero = chartSeries.find((p) => p.portfolioValueUsd > 0) ?? chartSeries[0];
    const last = chartSeries[chartSeries.length - 1];
    const diffUsd = last.portfolioValueUsd - firstNonZero.portfolioValueUsd;
    const pct = last.portfolioReturnPct;
    return {
      diffUsd,
      pct,
      isPositive: diffUsd >= 0,
      latestBenchmarks: {
        BTC: last.bench_BTC ?? null,
        SPY: last.bench_SPY ?? null,
        QQQ: last.bench_QQQ ?? null,
        GLD: last.bench_GLD ?? null,
      },
    };
  }, [chartSeries]);

  const strokeColor = rangeDelta && !rangeDelta.isPositive ? '#f23645' : '#089981';

  const activeSlice =
    activeSliceIndex !== null && allocations[activeSliceIndex]
      ? allocations[activeSliceIndex]
      : null;

  const primaryBenchMetrics = riskMetrics?.byBenchmark?.[primaryBenchmark];
  const rfRateLabel = (riskMetrics?.riskFreeRatePct ?? DEFAULT_RISK_FREE_RATE_PCT).toFixed(2);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      {/* Left Card (~65% width) - Holdings Chart (History | Allocation) */}
      <div className="flex flex-col rounded border border-[#2a2e39] bg-[#0b0e11] p-4 lg:col-span-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#868993]">
                {chartMode === 'history' ? 'Holdings Chart' : 'Asset Allocation'}
              </h2>
              {chartMode === 'history' && rangeDelta && hasHoldings && (
                <span
                  className={`font-mono text-xs font-medium tabular-nums ${
                    rangeDelta.isPositive ? 'text-[#089981]' : 'text-[#f23645]'
                  }`}
                >
                  {privacyMode
                    ? `•••• (${formatPercent(rangeDelta.pct)})`
                    : `${formatCurrencyAmount(rangeDelta.diffUsd, 'USD', 2, true)} (${formatPercent(rangeDelta.pct)})`}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[#5d606b]">
              {chartMode === 'allocation'
                ? 'Live USD weight breakdown across active holdings'
                : valuationMode === 'dated'
                  ? 'Transaction-weighted portfolio value over time (USD)'
                  : 'Backtested from current holding quantities (USD)'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* History | Allocation segmented toggle */}
            <div
              className="flex items-center rounded border border-[#2a2e39] bg-[#131722] p-0.5"
              role="tablist"
              aria-label="Holdings chart mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={chartMode === 'history'}
                onClick={() => setChartMode('history')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  chartMode === 'history'
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:text-white'
                }`}
              >
                History
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={chartMode === 'allocation'}
                onClick={() => setChartMode('allocation')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  chartMode === 'allocation'
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:text-white'
                }`}
              >
                Allocation
              </button>
            </div>

            {/* Range selector buttons */}
            <div
              className="flex items-center rounded border border-[#2a2e39] bg-[#131722] p-0.5"
              role="group"
              aria-label="Analytics time range"
            >
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`range-btn-${opt.id}`}
                  onClick={() => onRangeChange(opt.id)}
                  className={`rounded px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                    range === opt.id
                      ? 'bg-[#2962ff] text-white'
                      : 'text-[#868993] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Chart Body */}
        <div className="mt-3 h-[252px] w-full">
          {!hasHoldings ? (
            <div className="flex h-full items-center justify-center rounded border border-dashed border-[#1e222d] text-xs text-[#5d606b]">
              Add a transaction to visualize portfolio history and allocation.
            </div>
          ) : chartMode === 'allocation' ? (
            <div className="grid h-full grid-cols-1 items-center gap-4 sm:grid-cols-12">
              <div className="relative h-[220px] sm:col-span-5">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={allocations}
                      dataKey="valueUsd"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      innerRadius={62}
                      outerRadius={92}
                      paddingAngle={allocations.length > 1 ? 2 : 0}
                      stroke="#0b0e11"
                      strokeWidth={2}
                      isAnimationActive={false}
                      onMouseEnter={(_, idx) => setActiveSliceIndex(idx)}
                      onMouseLeave={() => setActiveSliceIndex(null)}
                    >
                      {allocations.map((entry, idx) => (
                        <Cell
                          key={entry.holdingId}
                          fill={entry.color}
                          fillOpacity={
                            activeSliceIndex === null || activeSliceIndex === idx ? 1 : 0.45
                          }
                          className="cursor-pointer"
                          onClick={() => onOpenChart(entry.symbol)}
                        />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <div className="text-[10px] uppercase tracking-wider text-[#787b86]">
                    {activeSlice ? activeSlice.label : 'Total USD'}
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular-nums">
                    {activeSlice
                      ? `${activeSlice.weightPct.toFixed(1)}%`
                      : privacyMode
                        ? '••••'
                        : formatCurrencyAmount(totalValueUsd, 'USD', 0)}
                  </div>
                  {activeSlice && (
                    <div className="font-mono text-[10px] text-[#868993] tabular-nums">
                      {privacyMode ? '••••' : formatCurrencyAmount(activeSlice.valueUsd, 'USD', 2)}
                    </div>
                  )}
                </div>
              </div>

              <div className="max-h-[236px] space-y-1 overflow-y-auto pr-1 sm:col-span-7">
                {allocations.map((slice, idx) => (
                  <button
                    key={slice.holdingId}
                    type="button"
                    onMouseEnter={() => setActiveSliceIndex(idx)}
                    onMouseLeave={() => setActiveSliceIndex(null)}
                    onClick={() => onOpenChart(slice.symbol)}
                    className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left transition-colors ${
                      activeSliceIndex === idx ? 'bg-[#1e222d]' : 'hover:bg-[#131722]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0"
                        style={{ backgroundColor: slice.color }}
                      />
                      <AssetIcon
                        symbol={slice.symbol}
                        assetType={slice.assetType}
                        logoUrl={dexPairs[slice.symbol]?.logoUrl}
                        size={18}
                      />
                      <span className="truncate font-mono text-xs font-semibold text-white">
                        {slice.label}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                      <span className="text-[#868993]">
                        {privacyMode ? '••••' : formatCurrencyAmount(slice.valueUsd, 'USD', 2)}
                      </span>
                      <span className="w-12 text-right font-semibold text-white">
                        {slice.weightPct.toFixed(1)}%
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : authRequired && points.length === 0 ? (
            <div
              data-testid="portfolio-analytics-signin-required"
              className="flex h-full flex-col items-center justify-center rounded border border-[#2a2e39] bg-[#131722]/60 px-4 text-center"
            >
              <Lock className="mb-2 h-5 w-5 text-[#5b8cff]" />
              <div className="text-xs font-semibold text-white">
                {firebaseConfigured ? 'Sign in required' : 'Cloud analytics unavailable'}
              </div>
              <p className="mt-1 max-w-xs text-[11px] leading-relaxed text-[#868993]">
                {firebaseConfigured
                  ? 'Sign in with Google to load historical portfolio curves and benchmark analytics.'
                  : 'Firebase is not configured in this environment. Launch Demo Mode (?demo=1) to preview historical portfolio curves and benchmark analytics.'}
              </p>
              {firebaseConfigured && onSignIn && (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="mt-3 rounded border border-[#2962ff]/60 bg-[#2962ff]/20 px-3 py-1.5 text-[11px] font-medium text-[#5b8cff] transition-colors hover:bg-[#2962ff]/30 hover:text-white"
                >
                  Sign in with Google
                </button>
              )}
            </div>
          ) : loading && points.length === 0 ? (
            <div className="flex h-full flex-col justify-between py-2">
              <div className="h-full w-full animate-pulse rounded bg-[#131722]" />
            </div>
          ) : error && points.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded border border-[#2a2e39] bg-[#131722]/60 px-4 text-center text-xs text-[#f23645]">
              {error}
            </div>
          ) : (
            <div className={`relative h-full w-full ${loading ? 'opacity-60 transition-opacity' : ''}`}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="portfolioAreaFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={strokeColor} stopOpacity={0.24} />
                      <stop offset="100%" stopColor={strokeColor} stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#1e222d" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="timestamp"
                    tickFormatter={(v) => formatAxisTime(Number(v), range)}
                    stroke="#5d606b"
                    tick={{ fill: '#787b86', fontSize: 11, fontFamily: 'monospace' }}
                    tickLine={false}
                    axisLine={{ stroke: '#2a2e39' }}
                    minTickGap={36}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    width={64}
                    tickFormatter={(v) => formatCompactUsdAxis(Number(v), privacyMode)}
                    stroke="#5d606b"
                    tick={{ fill: '#787b86', fontSize: 11, fontFamily: 'monospace' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    content={<HistoryTooltip privacyMode={privacyMode} />}
                    cursor={{ stroke: '#5d606b', strokeDasharray: '3 3' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="portfolioValueUsd"
                    stroke={strokeColor}
                    strokeWidth={2}
                    fill="url(#portfolioAreaFill)"
                    dot={false}
                    activeDot={{ r: 3.5, fill: strokeColor, stroke: '#0b0e11', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Right Card (~35% width) - Performance vs. Benchmarks */}
      <div className="flex flex-col rounded border border-[#2a2e39] bg-[#0b0e11] p-4 lg:col-span-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#868993]">
              Performance vs. Benchmarks
            </h2>
            <p className="mt-0.5 text-[11px] text-[#5d606b]">
              Normalized % return ({range.toUpperCase()})
            </p>
          </div>
          <div
            role="group"
            aria-label="Toggle benchmark overlays"
            className="flex items-center gap-1"
          >
            {PORTFOLIO_BENCHMARK_KEYS.map((key) => {
              const active = enabledBenchmarks.includes(key);
              const hasData = chartSeries.length === 0 || availableBenchmarks[key];
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`benchmark-toggle-${key.toLowerCase()}`}
                  aria-pressed={active}
                  disabled={!hasData && !active}
                  onClick={() => handleToggleBenchmark(key)}
                  title={
                    hasData
                      ? `${active ? 'Hide' : 'Show'} ${key} benchmark overlay`
                      : `${key} benchmark unavailable for this range`
                  }
                  className={`flex h-6 items-center gap-1 rounded border px-1.5 font-mono text-[10px] font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'border-[#3b4150] bg-[#1e222d] text-white'
                      : 'border-[#2a2e39] bg-transparent text-[#787b86] hover:border-[#3b4150] hover:text-[#d1d4dc]'
                  } disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  <span
                    className="inline-block h-1.5 w-1.5 shrink-0"
                    style={{
                      backgroundColor: active ? BENCHMARK_CONFIG[key].color : '#5d606b',
                    }}
                  />
                  <span>{key}</span>
                </button>
              );
            })}
          </div>
        </div>

        {rangeDelta && hasHoldings && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
            <span className="flex items-center gap-1.5 text-[#d1d4dc]">
              <span className="inline-block h-2 w-2 bg-[#2962ff]" />
              <span>Port</span>
              <span className={rangeDelta.pct >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}>
                {formatPercent(rangeDelta.pct)}
              </span>
            </span>
            {enabledBenchmarks.map((key) => {
              const val = rangeDelta.latestBenchmarks[key];
              if (val === null) return null;
              return (
                <span key={key} className="flex items-center gap-1.5 text-[#d1d4dc]">
                  <span
                    className="inline-block h-2 w-2"
                    style={{ backgroundColor: BENCHMARK_CONFIG[key].color }}
                  />
                  <span>{key}</span>
                  <span className={val >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}>
                    {formatPercent(val)}
                  </span>
                </span>
              );
            })}
          </div>
        )}

        <div className="mt-2.5 h-[236px] w-full">
          {!hasHoldings ? (
            <div className="flex h-full items-center justify-center rounded border border-dashed border-[#1e222d] text-xs text-[#5d606b]">
              Benchmarks unlock once holdings are added.
            </div>
          ) : authRequired && chartSeries.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center rounded border border-[#2a2e39] bg-[#131722]/60 px-4 text-center text-xs text-[#868993]">
              <Lock className="mb-1.5 h-4 w-4 text-[#5b8cff]" />
              <span>
                {firebaseConfigured
                  ? 'Sign in to view benchmark overlays'
                  : 'Benchmark overlays unavailable'}
              </span>
            </div>
          ) : loading && chartSeries.length === 0 ? (
            <div className="h-full w-full animate-pulse rounded bg-[#131722]" />
          ) : error && chartSeries.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded border border-[#2a2e39] bg-[#131722]/60 px-4 text-center text-xs text-[#787b86]">
              Benchmarks unavailable
            </div>
          ) : (
            <div className={`relative h-full w-full ${loading ? 'opacity-60 transition-opacity' : ''}`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#1e222d" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="timestamp"
                    tickFormatter={(v) => formatAxisTime(Number(v), range)}
                    stroke="#5d606b"
                    tick={{ fill: '#787b86', fontSize: 10, fontFamily: 'monospace' }}
                    tickLine={false}
                    axisLine={{ stroke: '#2a2e39' }}
                    minTickGap={42}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    width={52}
                    tickFormatter={(v) => `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(0)}%`}
                    stroke="#5d606b"
                    tick={{ fill: '#787b86', fontSize: 10, fontFamily: 'monospace' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <ReferenceLine y={0} stroke="#2a2e39" strokeDasharray="3 3" />
                  <Tooltip
                    content={
                      <BenchmarkComparisonTooltip
                        enabledBenchmarks={enabledBenchmarks}
                        primaryBenchmark={primaryBenchmark}
                      />
                    }
                    cursor={{ stroke: '#5d606b', strokeDasharray: '3 3' }}
                  />
                  <Line
                    type="monotone"
                    dataKey="portfolioReturnPct"
                    name="Portfolio %"
                    stroke="#2962ff"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 3.5, fill: '#2962ff', stroke: '#0b0e11', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                  {enabledBenchmarks.map((key) => {
                    if (!availableBenchmarks[key]) return null;
                    const color = BENCHMARK_CONFIG[key].color;
                    return (
                      <Line
                        key={key}
                        type="monotone"
                        dataKey={`bench_${key}`}
                        name={`${key} %`}
                        stroke={color}
                        strokeWidth={key === primaryBenchmark ? 1.85 : 1.4}
                        strokeDasharray={key === primaryBenchmark ? undefined : '4 2'}
                        dot={false}
                        activeDot={{ r: 3, fill: color, stroke: '#0b0e11', strokeWidth: 2 }}
                        isAnimationActive={false}
                        connectNulls
                      />
                    );
                  })}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
      </div>

      {/* Risk & Return Metrics Strip */}
      {hasHoldings && (
        <section
          data-testid="portfolio-risk-metrics-strip"
          aria-label="Portfolio risk and return metrics"
          className="rounded border border-[#2a2e39] bg-[#0b0e11]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e222d] px-4 py-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#868993]">
                Risk &amp; Return
              </span>
              <span className="font-mono text-[10px] text-[#5d606b]">
                {range.toUpperCase()} · Rf {rfRateLabel}%
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[#787b86]">Alpha/Beta vs</span>
              <div
                role="group"
                aria-label="Primary benchmark for Alpha and Beta"
                className="flex items-center rounded border border-[#2a2e39] bg-[#131722] p-0.5"
              >
                {PORTFOLIO_BENCHMARK_KEYS.map((key) => {
                  const isPrimary = primaryBenchmark === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      data-testid={`primary-benchmark-${key.toLowerCase()}`}
                      aria-pressed={isPrimary}
                      onClick={() => handleSelectPrimaryBenchmark(key)}
                      className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors whitespace-nowrap ${
                        isPrimary
                          ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                          : 'text-[#787b86] hover:text-[#d1d4dc]'
                      }`}
                    >
                      {key}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 divide-y divide-[#1e222d] sm:grid-cols-3 sm:divide-y-0 sm:divide-x lg:grid-cols-6">
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#787b86]">Period Return</div>
              <div
                data-testid="metric-period-return"
                className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                  riskMetrics?.periodReturnPct === null || riskMetrics?.periodReturnPct === undefined
                    ? 'text-[#787b86]'
                    : riskMetrics.periodReturnPct >= 0
                      ? 'text-[#089981]'
                      : 'text-[#f23645]'
                }`}
              >
                {formatNullablePercent(riskMetrics?.periodReturnPct)}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#787b86]">YTD Return</div>
              <div
                data-testid="metric-ytd-return"
                className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                  riskMetrics?.ytdReturnPct === null || riskMetrics?.ytdReturnPct === undefined
                    ? 'text-[#787b86]'
                    : riskMetrics.ytdReturnPct >= 0
                      ? 'text-[#089981]'
                      : 'text-[#f23645]'
                }`}
              >
                {formatNullablePercent(riskMetrics?.ytdReturnPct)}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#787b86]">Alpha vs {primaryBenchmark}</div>
              <div
                data-testid="metric-alpha"
                className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                  primaryBenchMetrics?.alphaPct === null || primaryBenchMetrics?.alphaPct === undefined
                    ? 'text-[#787b86]'
                    : primaryBenchMetrics.alphaPct >= 0
                      ? 'text-[#089981]'
                      : 'text-[#f23645]'
                }`}
              >
                {formatNullablePercent(primaryBenchMetrics?.alphaPct)}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#787b86]">Beta vs {primaryBenchmark}</div>
              <div
                data-testid="metric-beta"
                className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                  primaryBenchMetrics?.beta === null || primaryBenchMetrics?.beta === undefined
                    ? 'text-[#787b86]'
                    : 'text-[#f8fafc]'
                }`}
              >
                {formatNullableRatio(primaryBenchMetrics?.beta)}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#787b86]">Max Drawdown</div>
              <div
                data-testid="metric-max-drawdown"
                className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                  riskMetrics?.maxDrawdownPct === null || riskMetrics?.maxDrawdownPct === undefined
                    ? 'text-[#787b86]'
                    : riskMetrics.maxDrawdownPct < 0
                      ? 'text-[#f23645]'
                      : 'text-[#d1d4dc]'
                }`}
              >
                {formatNullablePercent(riskMetrics?.maxDrawdownPct)}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#787b86]">Sharpe (Rf {rfRateLabel}%)</div>
              <div
                data-testid="metric-sharpe"
                className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                  riskMetrics?.sharpeRatio === null || riskMetrics?.sharpeRatio === undefined
                    ? 'text-[#787b86]'
                    : riskMetrics.sharpeRatio >= 1
                      ? 'text-[#089981]'
                      : riskMetrics.sharpeRatio < 0
                        ? 'text-[#f23645]'
                        : 'text-[#f8fafc]'
                }`}
              >
                {formatNullableRatio(riskMetrics?.sharpeRatio)}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
