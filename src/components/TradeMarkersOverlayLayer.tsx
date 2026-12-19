import React, { useEffect, useState } from 'react';
import type { Chart } from 'klinecharts';
import type { TimeframeInterval } from '../types/trading';
import { formatPrice, formatSymbolDisplay, getCurrencySymbol } from '../utils/market';
import {
  formatQuantity,
  formatTransactionDateTime,
  type ChartTradeExecution,
} from '../utils/portfolio';
import { getCandlePaneRect } from './GifOverlayLayer';

interface TradeMarkersOverlayLayerProps {
  chart: Chart | null;
  containerEl: HTMLDivElement | null;
  symbol: string;
  interval: TimeframeInterval;
  executions: ChartTradeExecution[];
  visible: boolean;
  interactive?: boolean;
  pricePrecision: number;
  projectionTick: number;
  barCount: number;
}

interface ProjectedTradeMarker {
  execution: ChartTradeExecution;
  anchorX: number;
  anchorY: number;
  badgeX: number;
  badgeY: number;
}

const INTERVAL_MS_MAP: Record<TimeframeInterval, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
  '1w': 7 * 24 * 60 * 60_000,
  '1M': 31 * 24 * 60 * 60_000,
};

function estimateIntervalMs(
  bars: Array<{ timestamp: number }>,
  interval: TimeframeInterval
): number {
  const mapped = INTERVAL_MS_MAP[interval];
  if (mapped) return mapped;
  if (bars.length < 2) return 60_000;
  const start = Math.max(1, bars.length - 10);
  let sum = 0;
  let count = 0;
  for (let i = start; i < bars.length; i++) {
    const diff = bars[i].timestamp - bars[i - 1].timestamp;
    if (diff > 0 && Number.isFinite(diff)) {
      sum += diff;
      count += 1;
    }
  }
  return count > 0 ? Math.round(sum / count) : 60_000;
}

export function findEnclosingCandleIndex(
  bars: Array<{ timestamp: number }>,
  targetTs: number,
  intervalMs: number
): number | null {
  if (bars.length === 0 || !Number.isFinite(targetTs) || targetTs <= 0) {
    return null;
  }
  const firstTs = bars[0].timestamp;
  const lastTs = bars[bars.length - 1].timestamp;
  const safeInterval = Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : 60_000;

  if (targetTs < firstTs || targetTs > lastTs + safeInterval) {
    return null;
  }

  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid].timestamp <= targetTs) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export const TradeMarkersOverlayLayer: React.FC<TradeMarkersOverlayLayerProps> = ({
  chart,
  containerEl,
  symbol,
  interval,
  executions,
  visible,
  interactive = true,
  pricePrecision,
  projectionTick,
  barCount,
}) => {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  // Clear hover tooltip cleanly on symbol, interval, visibility, or compare-mode changes
  useEffect(() => {
    setHoveredKey(null);
  }, [symbol, interval, visible]);

  // Keep reference to projectionTick and barCount so React re-projects on pan/zoom/history loads
  void projectionTick;
  void barCount;

  if (!visible || !chart || !containerEl || executions.length === 0) {
    return null;
  }

  const paneRect = getCandlePaneRect(chart, containerEl);
  if (!paneRect || paneRect.width <= 0 || paneRect.height <= 0) {
    return null;
  }

  const bars = chart.getDataList();
  if (!bars || bars.length === 0) {
    return null;
  }

  const intervalMs = estimateIntervalMs(bars, interval);
  const projected: ProjectedTradeMarker[] = [];

  for (const execution of executions) {
    const barIdx = findEnclosingCandleIndex(bars, execution.date, intervalMs);
    if (barIdx === null) continue;

    const converted = chart.convertToPixel(
      [{ dataIndex: barIdx, value: execution.price }],
      { paneId: 'candle_pane', absolute: true }
    );
    const coord = Array.isArray(converted) ? converted[0] : converted;
    if (
      !coord ||
      typeof coord.x !== 'number' ||
      typeof coord.y !== 'number' ||
      !Number.isFinite(coord.x) ||
      !Number.isFinite(coord.y)
    ) {
      continue;
    }

    const localX = coord.x - paneRect.left;
    const localY = coord.y - paneRect.top;

    // Skip markers scrolled outside the candle pane viewport
    if (
      localX < -24 ||
      localX > paneRect.width + 24 ||
      localY < -24 ||
      localY > paneRect.height + 24
    ) {
      continue;
    }

    // Place Buy badge slightly below fill price and Sell badge slightly above fill price
    const baseOffsetY = execution.type === 'buy' ? 14 : -14;
    let badgeY = localY + baseOffsetY;

    // Stagger overlapping markers on the same candle/price level so each badge stays hoverable
    let collisionCount = 0;
    for (const prev of projected) {
      if (Math.abs(prev.badgeX - localX) < 26 && Math.abs(prev.badgeY - badgeY) < 18) {
        collisionCount += 1;
        badgeY += execution.type === 'buy' ? 19 : -19;
      }
      if (collisionCount >= 4) break;
    }

    // Clamp badge gently inside vertical bounds so edge fills stay visible
    badgeY = Math.max(12, Math.min(paneRect.height - 12, badgeY));

    projected.push({
      execution,
      anchorX: localX,
      anchorY: localY,
      badgeX: localX,
      badgeY,
    });
  }

  if (projected.length === 0) {
    return null;
  }

  const hoveredMarker = hoveredKey
    ? projected.find((m) => `${m.execution.holdingId}:${m.execution.id}` === hoveredKey) ?? null
    : null;

  // Edge-clamped tooltip coordinates inside candle pane
  const TOOLTIP_WIDTH = 220;
  const TOOLTIP_HEIGHT = 132;
  let tooltipLeft = 0;
  let tooltipTop = 0;
  if (hoveredMarker) {
    tooltipLeft = hoveredMarker.badgeX + 16;
    if (tooltipLeft + TOOLTIP_WIDTH > paneRect.width - 8) {
      tooltipLeft = hoveredMarker.badgeX - TOOLTIP_WIDTH - 16;
    }
    tooltipLeft = Math.max(8, Math.min(paneRect.width - TOOLTIP_WIDTH - 8, tooltipLeft));

    tooltipTop = hoveredMarker.badgeY - TOOLTIP_HEIGHT / 2;
    tooltipTop = Math.max(8, Math.min(paneRect.height - TOOLTIP_HEIGHT - 8, tooltipTop));
  }

  return (
    <div
      data-testid="trade-markers-layer"
      style={{
        left: `${paneRect.left}px`,
        top: `${paneRect.top}px`,
        width: `${paneRect.width}px`,
        height: `${paneRect.height}px`,
      }}
      className="pointer-events-none absolute z-[3] overflow-hidden select-none"
    >
      {projected.map(({ execution, anchorX, anchorY, badgeX, badgeY }) => {
        const markerKey = `${execution.holdingId}:${execution.id}`;
        const isBuy = execution.type === 'buy';
        const isHovered = hoveredKey === markerKey;

        return (
          <React.Fragment key={markerKey}>
            {/* Exact fill price anchor dot */}
            <span
              aria-hidden="true"
              style={{
                left: `${anchorX}px`,
                top: `${anchorY}px`,
              }}
              className={`pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-[#131722] ${
                isBuy ? 'bg-[#089981]' : 'bg-[#f23645]'
              }`}
            />

            {/* Compact directional B / S execution badge */}
            <div
              role="img"
              data-testid={`trade-marker-${execution.type}-${execution.id}`}
              aria-label={`${isBuy ? 'Buy' : 'Sell'} ${formatQuantity(execution.quantity)} at ${formatPrice(execution.price, pricePrecision)}`}
              onMouseEnter={interactive ? () => setHoveredKey(markerKey) : undefined}
              onMouseLeave={
                interactive
                  ? () => setHoveredKey((prev) => (prev === markerKey ? null : prev))
                  : undefined
              }
              style={{
                left: `${badgeX}px`,
                top: `${badgeY}px`,
              }}
              className={`${
                interactive ? 'pointer-events-auto' : 'pointer-events-none'
              } absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-0.5 rounded px-1 py-px font-mono text-[9px] leading-tight font-bold tracking-tight shadow-md ring-1 ring-[#131722] transition-transform ${
                isBuy
                  ? 'bg-[#089981] text-white'
                  : 'bg-[#f23645] text-white'
              } ${isHovered ? 'z-20 scale-110 ring-white/70' : 'z-10'}`}
            >
              <span className="text-[7px] leading-none">{isBuy ? '▲' : '▼'}</span>
              <span>{isBuy ? 'B' : 'S'}</span>
            </div>
          </React.Fragment>
        );
      })}

      {/* Edge-clamped hover tooltip with execution details */}
      {hoveredMarker && (() => {
        const tx = hoveredMarker.execution;
        const isBuy = tx.type === 'buy';
        const currencySym = getCurrencySymbol(tx.currency);
        const notional = tx.quantity * tx.price;
        const showVenueSource =
          tx.holdingSymbol.trim().toUpperCase() !== symbol.trim().toUpperCase();

        return (
          <div
            data-testid="trade-marker-tooltip"
            style={{
              left: `${tooltipLeft}px`,
              top: `${tooltipTop}px`,
              width: `${TOOLTIP_WIDTH}px`,
            }}
            className="pointer-events-none absolute z-30 rounded-md border border-[#2a2e39] bg-[#181c27]/95 px-2.5 py-2 text-[11px] text-[#d1d4dc] shadow-xl backdrop-blur-sm"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-[#2a2e39]/80 pb-1">
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                  isBuy
                    ? 'bg-[#089981]/20 text-[#34d399]'
                    : 'bg-[#f23645]/20 text-[#fb7185]'
                }`}
              >
                <span>{isBuy ? '▲' : '▼'}</span>
                <span>{isBuy ? 'BUY' : 'SELL'}</span>
              </span>
              <span className="font-mono text-[10px] text-[#9ca3af]">
                {formatTransactionDateTime(tx.date)}
              </span>
            </div>

            <div className="space-y-0.5 font-mono text-[10.5px] tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#868993]">Price</span>
                <span className="font-semibold text-white">
                  {currencySym}
                  {formatPrice(tx.price, pricePrecision)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#868993]">Qty</span>
                <span className="text-[#e2e8f0]">{formatQuantity(tx.quantity)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#868993]">Total</span>
                <span className="text-[#e2e8f0]">
                  {currencySym}
                  {formatPrice(notional, 2)}
                </span>
              </div>
              {tx.fee > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#868993]">Fee</span>
                  <span className="text-[#cbd5e1]">
                    {currencySym}
                    {formatPrice(tx.fee, 2)}
                  </span>
                </div>
              )}
              {showVenueSource && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#868993]">Holding</span>
                  <span className="truncate text-[#93c5fd]">
                    {formatSymbolDisplay(tx.holdingSymbol)}
                  </span>
                </div>
              )}
            </div>

            {tx.notes && (
              <p className="mt-1.5 truncate border-t border-[#2a2e39]/70 pt-1 text-[10px] text-[#94a3b8] italic">
                {tx.notes}
              </p>
            )}
          </div>
        );
      })()}
    </div>
  );
};
