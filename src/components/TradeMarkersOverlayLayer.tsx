import React, { useEffect, useState } from 'react';
import type { Chart } from 'klinecharts';
import type { TimeframeInterval } from '../types/trading';
import { formatPrice, formatSymbolDisplay, getCurrencySymbol } from '../utils/market';
import {
  computeTradeMarkerLayouts,
  estimateCandleIntervalMs,
  findEnclosingCandleIndex,
} from '../utils/mobileChart';
import {
  formatQuantity,
  formatTransactionDateTime,
  type ChartTradeExecution,
} from '../utils/portfolio';
import { getCandlePaneRect } from './GifOverlayLayer';

export { findEnclosingCandleIndex };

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

interface ProjectedTradeMarkerInput {
  id: string;
  holdingId: string;
  type: 'buy' | 'sell';
  execution: ChartTradeExecution;
  anchorX: number;
  anchorY: number;
}

/**
 * Transparent interactive hitbox & execution detail tooltip layer paired with the
 * canvas-rendered `tradeExecutionMarkers` overlay (`zLevel: 20 < Avg Entry zLevel: 100`).
 * Visual badges paint inside KLineCharts' canvas so `Avg Entry` + knockout backdrop
 * always stay cleanly on top, while individual `pointer-events-auto` hitboxes sit inside
 * a `pointer-events-none` container at `z-[3]` (strictly below floating mobile panels).
 */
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

  const intervalMs = estimateCandleIntervalMs(bars, interval);
  const rawInputs: ProjectedTradeMarkerInput[] = [];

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

    rawInputs.push({
      id: execution.id,
      holdingId: execution.holdingId,
      type: execution.type,
      execution,
      anchorX: coord.x - paneRect.left,
      anchorY: coord.y - paneRect.top,
    });
  }

  const projected = computeTradeMarkerLayouts(rawInputs, paneRect.width, paneRect.height);

  if (projected.length === 0) {
    return null;
  }

  const hoveredMarker = hoveredKey
    ? projected.find((m) => `${m.holdingId}:${m.id}` === hoveredKey) ?? null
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
      {projected.map(({ execution, badgeX, badgeY }) => {
        const markerKey = `${execution.holdingId}:${execution.id}`;
        const isBuy = execution.type === 'buy';
        const isHovered = hoveredKey === markerKey;

        return (
          <div
            key={markerKey}
            role="img"
            data-testid={`trade-marker-${execution.type}-${execution.id}`}
            aria-label={`${isBuy ? 'Buy' : 'Sell'} ${formatQuantity(execution.quantity)} at ${formatPrice(execution.price, pricePrecision)}`}
            onMouseEnter={interactive ? () => setHoveredKey(markerKey) : undefined}
            onMouseLeave={
              interactive
                ? () => setHoveredKey((prev) => (prev === markerKey ? null : prev))
                : undefined
            }
            onClick={
              interactive
                ? () => setHoveredKey((prev) => (prev === markerKey ? null : markerKey))
                : undefined
            }
            style={{
              left: `${badgeX}px`,
              top: `${badgeY}px`,
            }}
            className={`${
              interactive ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
            } absolute h-[17px] w-[26px] -translate-x-1/2 -translate-y-1/2 rounded bg-transparent transition-shadow ${
              isHovered ? 'ring-1 ring-white/80' : ''
            }`}
          />
        );
      })}

      {/* Edge-clamped hover/tap tooltip with execution details */}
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
