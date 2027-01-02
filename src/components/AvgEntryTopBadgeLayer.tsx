import React from 'react';
import type { Chart } from 'klinecharts';
import { useSymbolQuote } from '../services/quoteStore';
import {
  AVG_ENTRY_LABEL_BACKDROP_COLOR,
  collectAvgEntryPeerLineYs,
  computeAvgEntryLabelLayout,
  resolveAvgEntryLivePrice,
  resolveAvgEntryVerticalPlacement,
  resolveOverlayChartLabelSize,
} from '../utils/customOverlays';
import { getCandlePaneRect } from './GifOverlayLayer';

interface AvgEntryTopBadgeLayerProps {
  chart: Chart | null;
  containerEl: HTMLDivElement | null;
  symbol: string;
  avgBuyPrice: number | null;
  totalQuantity: number;
  currency: string;
  pricePrecision: number;
  visible: boolean;
  isPhoneChart: boolean;
  projectionTick: number;
}

/**
 * Lightweight pointer-events-none DOM mirror of the `Avg Entry` knockout label
 * rendered strictly at `z-[6]` ONLY when HTML emoji/GIF stickers (`z-[4]`) are present
 * on the chart—guaranteeing `Avg Entry` price & live P&L never get covered by custom
 * emoji markers like 🚀 or flags while keeping top HUD (`z-10`/`z-20`) and active
 * sticker toolbars (`z-40`) cleanly above it.
 */
export const AvgEntryTopBadgeLayer: React.FC<AvgEntryTopBadgeLayerProps> = ({
  chart,
  containerEl,
  symbol,
  avgBuyPrice,
  totalQuantity,
  currency,
  pricePrecision,
  visible,
  isPhoneChart,
  projectionTick,
}) => {
  const liveQuote = useSymbolQuote(visible ? symbol : null);
  void projectionTick;

  if (
    !visible ||
    !chart ||
    !containerEl ||
    typeof avgBuyPrice !== 'number' ||
    !Number.isFinite(avgBuyPrice) ||
    avgBuyPrice <= 0
  ) {
    return null;
  }

  const paneRect = getCandlePaneRect(chart, containerEl);
  if (!paneRect || paneRect.width <= 0 || paneRect.height <= 0) {
    return null;
  }

  const converted = chart.convertToPixel([{ value: avgBuyPrice }], {
    paneId: 'candle_pane',
    absolute: true,
  });
  const coord = Array.isArray(converted) ? converted[0] : converted;
  if (!coord || typeof coord.y !== 'number' || !Number.isFinite(coord.y)) {
    return null;
  }

  const lineY = coord.y - paneRect.top;
  if (lineY < -20 || lineY > paneRect.height + 20) {
    return null;
  }

  const quotePrice =
    typeof liveQuote?.price === 'number' && Number.isFinite(liveQuote.price) && liveQuote.price > 0
      ? liveQuote.price
      : null;
  const livePrice = resolveAvgEntryLivePrice(chart, {
    avgBuyPrice,
    totalQuantity,
    currency,
    symbol,
    currentPrice: quotePrice,
  });

  const layout = computeAvgEntryLabelLayout({
    paneWidth: paneRect.width,
    avgBuyPrice,
    currentPrice: livePrice,
    totalQuantity,
    currency,
    precision: pricePrecision,
  });

  const peerLineYs = collectAvgEntryPeerLineYs(
    chart,
    null,
    'candle_pane',
    'portfolio_avg_entry_line'
  );
  const vertical = resolveAvgEntryVerticalPlacement({
    lineY,
    peerLineYs,
    paneHeight: paneRect.height,
  });

  const fontSize = resolveOverlayChartLabelSize(isPhoneChart);
  const verticalStyle: React.CSSProperties =
    vertical.baseline === 'top'
      ? { top: `${vertical.y}px` }
      : { bottom: `${paneRect.height - vertical.y}px` };

  const sharedBadgeStyle: React.CSSProperties = {
    fontFamily: '"JetBrains Mono", monospace',
    fontSize: `${fontSize}px`,
    fontWeight: 700,
    lineHeight: 1.2,
    backgroundColor: AVG_ENTRY_LABEL_BACKDROP_COLOR,
    borderRadius: '2px',
    padding: '1px 3px',
  };

  return (
    <div
      aria-hidden="true"
      data-testid="avg-entry-top-badge-layer"
      style={{
        left: `${paneRect.left}px`,
        top: `${paneRect.top}px`,
        width: `${paneRect.width}px`,
        height: `${paneRect.height}px`,
      }}
      className="pointer-events-none absolute z-[6] overflow-hidden select-none"
    >
      <span
        style={{
          ...sharedBadgeStyle,
          ...verticalStyle,
          left: `${layout.baseX}px`,
          color: '#fde68a',
        }}
        className="absolute whitespace-nowrap tabular-nums"
      >
        {layout.baseText}
      </span>
      {layout.pnl && layout.pnlX !== null && (
        <span
          style={{
            ...sharedBadgeStyle,
            ...verticalStyle,
            left: `${layout.pnlX}px`,
            color: layout.pnl.color,
          }}
          className="absolute whitespace-nowrap tabular-nums"
        >
          {layout.pnl.text}
        </span>
      )}
    </div>
  );
};
