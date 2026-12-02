import React from 'react';
import type {
  SeasonalsChartData,
  TechnicalRating,
  TechnicalsSummary,
} from '../utils/tickerDetails';

interface SeasonalsOverlayChartProps {
  data: SeasonalsChartData;
  loading?: boolean;
}

const MONTH_TICKS = [
  { label: 'Jan', frac: 0 },
  { label: 'Apr', frac: 90 / 365 },
  { label: 'Jul', frac: 181 / 365 },
  { label: 'Oct', frac: 273 / 365 },
  { label: 'Dec', frac: 350 / 365 },
] as const;

function formatSignedAxisPct(v: number): string {
  const rounded = Math.abs(v) >= 100 ? Math.round(v) : Number(v.toFixed(0));
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

export const SeasonalsOverlayChart: React.FC<SeasonalsOverlayChartProps> = ({
  data,
  loading = false,
}) => {
  if (loading && data.years.length === 0) {
    return (
      <div className="flex h-[106px] items-center justify-center text-[10px] text-[#787b86]">
        Loading daily history...
      </div>
    );
  }

  if (data.years.length === 0) {
    return (
      <div className="flex h-[84px] items-center justify-center text-[10px] text-[#787b86]">
        Insufficient daily history
      </div>
    );
  }

  const width = 212;
  const height = 104;
  const padLeft = 28;
  const padRight = 8;
  const padTop = 8;
  const padBottom = 18;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const span = Math.max(1, data.maxPct - data.minPct);
  const yMin = data.minPct - span * 0.08;
  const yMax = data.maxPct + span * 0.08;
  const yRange = Math.max(1e-6, yMax - yMin);

  const toX = (frac: number) => padLeft + Math.max(0, Math.min(1, frac)) * plotW;
  const toY = (pct: number) => padTop + (1 - (pct - yMin) / yRange) * plotH;

  const zeroY = toY(0);
  const currentSeries = data.years.find((y) => y.isCurrentYear) ?? data.years[data.years.length - 1];
  const latestPoint =
    currentSeries && currentSeries.points.length > 0
      ? currentSeries.points[currentSeries.points.length - 1]
      : null;

  return (
    <div className="space-y-1.5">
      {/* Compact Year Legend */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums">
        <div className="flex items-center gap-2">
          {data.years.map((series) => (
            <span key={series.year} className="inline-flex items-center gap-1 text-[#b2b5be]">
              <span
                className="inline-block h-[2px] w-2.5 rounded-full"
                style={{ backgroundColor: series.color }}
                aria-hidden="true"
              />
              <span className={series.isCurrentYear ? 'font-semibold text-white' : 'text-[#868993]'}>
                {series.year}
              </span>
            </span>
          ))}
        </div>
        {currentSeries && (
          <span
            className={`font-semibold ${
              currentSeries.latestPct >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
            }`}
          >
            {currentSeries.latestPct >= 0 ? '+' : ''}
            {currentSeries.latestPct.toFixed(1)}%
          </span>
        )}
      </div>

      {/* Inline SVG Seasonal Trajectories */}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-auto w-full overflow-visible"
        role="img"
        aria-label="Multi-year YTD seasonal percentage overlay chart"
      >
        {/* Subtle top & bottom grid hairlines */}
        <line
          x1={padLeft}
          y1={padTop}
          x2={width - padRight}
          y2={padTop}
          stroke="#1e222d"
          strokeWidth={0.75}
        />
        <line
          x1={padLeft}
          y1={height - padBottom}
          x2={width - padRight}
          y2={height - padBottom}
          stroke="#1e222d"
          strokeWidth={0.75}
        />

        {/* Horizontal 0% Dashed Baseline */}
        {zeroY >= padTop - 2 && zeroY <= height - padBottom + 2 && (
          <line
            x1={padLeft}
            y1={zeroY}
            x2={width - padRight}
            y2={zeroY}
            stroke="#434651"
            strokeWidth={0.9}
            strokeDasharray="2.5 2.5"
          />
        )}

        {/* Y-Axis Labels */}
        <text
          x={padLeft - 3}
          y={padTop + 4}
          textAnchor="end"
          fill="#787b86"
          fontSize="7.5"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {formatSignedAxisPct(yMax)}
        </text>
        {zeroY > padTop + 11 && zeroY < height - padBottom - 8 && (
          <text
            x={padLeft - 3}
            y={zeroY + 2.5}
            textAnchor="end"
            fill="#868993"
            fontSize="7.5"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          >
            0%
          </text>
        )}
        <text
          x={padLeft - 3}
          y={height - padBottom}
          textAnchor="end"
          fill="#787b86"
          fontSize="7.5"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {formatSignedAxisPct(yMin)}
        </text>

        {/* Prior Years First, Current Year On Top */}
        {data.years.map((series) => {
          if (series.points.length < 2) return null;
          const d = series.points
            .map(
              (pt, idx) =>
                `${idx === 0 ? 'M' : 'L'}${toX(pt.x).toFixed(1)},${toY(pt.pct).toFixed(1)}`
            )
            .join(' ');
          return (
            <path
              key={series.year}
              d={d}
              fill="none"
              stroke={series.color}
              strokeWidth={series.isCurrentYear ? 1.75 : 1.1}
              strokeOpacity={series.isCurrentYear ? 1 : 0.72}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}

        {/* Highlight Dot on Current Year's Latest Point */}
        {currentSeries && latestPoint && (
          <g>
            <circle
              cx={toX(latestPoint.x)}
              cy={toY(latestPoint.pct)}
              r={4.2}
              fill={currentSeries.color}
              fillOpacity={0.25}
            />
            <circle
              cx={toX(latestPoint.x)}
              cy={toY(latestPoint.pct)}
              r={2.3}
              fill={currentSeries.color}
              stroke="#0b0e11"
              strokeWidth={0.9}
            />
          </g>
        )}

        {/* X-Axis Month Labels */}
        {MONTH_TICKS.map((tick) => (
          <text
            key={tick.label}
            x={toX(tick.frac)}
            y={height - 4}
            textAnchor={tick.frac === 0 ? 'start' : tick.frac > 0.9 ? 'end' : 'middle'}
            fill="#787b86"
            fontSize="7.5"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          >
            {tick.label}
          </text>
        ))}
      </svg>
    </div>
  );
};

interface TechnicalsGaugeProps {
  summary: TechnicalsSummary;
  loading?: boolean;
}

const GAUGE_SEGMENTS = [
  { rating: 'Strong Sell' as TechnicalRating, startDeg: -180, endDeg: -146, color: '#f23645' },
  { rating: 'Sell' as TechnicalRating, startDeg: -142.5, endDeg: -109.5, color: '#f27457' },
  { rating: 'Neutral' as TechnicalRating, startDeg: -106, endDeg: -74, color: '#787b86' },
  { rating: 'Buy' as TechnicalRating, startDeg: -70.5, endDeg: -37.5, color: '#2962ff' },
  { rating: 'Strong Buy' as TechnicalRating, startDeg: -34, endDeg: 0, color: '#089981' },
] as const;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArcFlag = Math.abs(endDeg - startDeg) <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function getRatingColorClass(rating: TechnicalRating): string {
  switch (rating) {
    case 'Strong Buy':
      return 'text-[#089981]';
    case 'Buy':
      return 'text-[#5b8cff]';
    case 'Sell':
      return 'text-[#f27457]';
    case 'Strong Sell':
      return 'text-[#f23645]';
    default:
      return 'text-[#d1d4dc]';
  }
}

export const TechnicalsGauge: React.FC<TechnicalsGaugeProps> = ({ summary, loading = false }) => {
  if (loading && summary.evaluatedCount === 0) {
    return (
      <div className="flex h-[106px] items-center justify-center text-[10px] text-[#787b86]">
        Computing indicators...
      </div>
    );
  }

  if (summary.evaluatedCount === 0) {
    return (
      <div className="flex h-[84px] items-center justify-center text-[10px] text-[#787b86]">
        Insufficient daily candles
      </div>
    );
  }

  const cx = 100;
  const cy = 88;
  const radius = 64;
  // Map score [-1, +1] -> needle rotation [-84deg, +84deg] where 0deg points straight up
  const needleAngleDeg = Math.max(-84, Math.min(84, summary.score * 84));

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 200 100"
        className="block h-auto w-full max-w-[186px]"
        role="img"
        aria-label={`Technical analysis gauge: ${summary.rating}`}
      >
        {/* 5 Semicircle Segments */}
        {GAUGE_SEGMENTS.map((seg) => {
          const isActive = seg.rating === summary.rating;
          return (
            <path
              key={seg.rating}
              d={describeArc(cx, cy, radius, seg.startDeg, seg.endDeg)}
              fill="none"
              stroke={seg.color}
              strokeWidth={isActive ? 9.5 : 7}
              strokeOpacity={isActive ? 1 : 0.48}
              strokeLinecap="butt"
            />
          );
        })}

        {/* Subtle Inner Guide Arc */}
        <path
          d={describeArc(cx, cy, radius - 12, -180, 0)}
          fill="none"
          stroke="#1e222d"
          strokeWidth={0.8}
        />

        {/* Rotated Needle */}
        <g
          style={{
            transform: `rotate(${needleAngleDeg.toFixed(1)}deg)`,
            transformOrigin: `${cx}px ${cy}px`,
            transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <polygon
            points={`${cx - 2.2},${cy} ${cx + 2.2},${cy} ${cx},${cy - 50}`}
            fill="#d1d4dc"
          />
          <circle cx={cx} cy={cy} r={5} fill="#d1d4dc" />
          <circle cx={cx} cy={cy} r={2.2} fill="#0b0e11" />
        </g>

        {/* Left / Center / Right Minimal Scale Labels */}
        <text
          x={22}
          y={97}
          textAnchor="middle"
          fill="#787b86"
          fontSize="7"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          Sell
        </text>
        <text
          x={100}
          y={15}
          textAnchor="middle"
          fill="#787b86"
          fontSize="7"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          Neutral
        </text>
        <text
          x={178}
          y={97}
          textAnchor="middle"
          fill="#787b86"
          fontSize="7"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          Buy
        </text>
      </svg>

      {/* Centered Rating Label */}
      <div
        data-testid="technicals-rating-label"
        className={`-mt-1 text-center text-[13px] font-semibold tracking-tight ${getRatingColorClass(summary.rating)}`}
      >
        {summary.rating}
      </div>

      {/* Unboxed Sell / Neutral / Buy Counts */}
      <div className="mt-1.5 grid w-full grid-cols-3 border-t border-[#1e222d] pt-1.5 text-center font-mono tabular-nums">
        <div>
          <div className="text-[9px] uppercase tracking-wider text-[#787b86]">Sell</div>
          <div className="text-[11px] font-semibold text-[#f23645]">{summary.sellCount}</div>
        </div>
        <div>
          <div className="text-[9px] uppercase tracking-wider text-[#787b86]">Neutral</div>
          <div className="text-[11px] font-semibold text-[#b2b5be]">{summary.neutralCount}</div>
        </div>
        <div>
          <div className="text-[9px] uppercase tracking-wider text-[#787b86]">Buy</div>
          <div className="text-[11px] font-semibold text-[#089981]">{summary.buyCount}</div>
        </div>
      </div>
    </div>
  );
};
