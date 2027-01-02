import type { TimeframeInterval } from '../types/trading';

import { formatPrice } from './market';

export const MOBILE_CHART_BREAKPOINT_PX = 768;
export const DESKTOP_VOLUME_PANE_HEIGHT_PX = 88;
export const MOBILE_VOLUME_PANE_MIN_HEIGHT_PX = 64;
export const MOBILE_VOLUME_PANE_MAX_HEIGHT_PX = 76;
export const MOBILE_VOLUME_PANE_HEIGHT_RATIO = 0.11;
export const MOBILE_HUD_RIGHT_CLEARANCE_PX = 72;
export const BRIGHT_BLUE_LEGEND_COLOR = '#60a5fa';

export interface MobileTimeframeOption {
  value: TimeframeInterval;
  label: string;
}

export const MOBILE_PRIMARY_INTERVALS: readonly MobileTimeframeOption[] = [
  { value: '1h', label: '1h' },
  { value: '4h', label: '4h' },
  { value: '1d', label: '1D' },
  { value: '1w', label: '1W' },
  { value: '1M', label: '1M' },
] as const;

export const MOBILE_INTRADAY_INTERVALS: readonly MobileTimeframeOption[] = [
  { value: '1m', label: '1m' },
  { value: '5m', label: '5m' },
  { value: '15m', label: '15m' },
] as const;

export function resolveMobileIntradayTriggerState(activeInterval: TimeframeInterval): {
  isIntradayActive: boolean;
  label: string | null;
} {
  const match = MOBILE_INTRADAY_INTERVALS.find((item) => item.value === activeInterval);
  return match
    ? { isIntradayActive: true, label: match.label }
    : { isIntradayActive: false, label: null };
}

export const MOBILE_HIGHER_TIMEFRAMES: ReadonlySet<TimeframeInterval> = new Set<TimeframeInterval>([
  '1w',
  '1M',
]);

export const POINT_ANNOTATION_DRAWING_NAMES: ReadonlySet<string> = new Set<string>([
  'emojiMarker',
  'gifMarker',
  'simpleAnnotation',
]);

/**
 * Identifies point-anchored emoji/sticker/icon and text-note drawings that auto-hide
 * on compressed mobile 1W/1M charts while preserving horizontal lines, trendlines,
 * rays, Fibonacci levels, and AI key levels.
 */
export function isPointAnnotationDrawing(name: string | null | undefined): boolean {
  return typeof name === 'string' && POINT_ANNOTATION_DRAWING_NAMES.has(name);
}

/**
 * Returns true strictly on phone viewports (< 768px) viewing 1W or 1M candles.
 */
export function isMobileHigherTimeframeDeclutter(
  isPhoneChart: boolean,
  interval: TimeframeInterval
): boolean {
  return isPhoneChart && MOBILE_HIGHER_TIMEFRAMES.has(interval);
}

export interface MobileChartDeclutterInput {
  isPhoneChart: boolean;
  interval: TimeframeInterval;
  drawingsHidden: boolean;
  userShowTradeMarkers: boolean;
  mobilePointAnnotationsOverride?: boolean | null;
  mobileHigherTfTradeMarkersOverride?: boolean | null;
}

export interface MobileChartDeclutterState {
  isHigherTimeframeDeclutter: boolean;
  hideAvgEntryInlineLabel: boolean;
  pointAnnotationsVisible: boolean;
  tradeMarkersVisible: boolean;
}

/**
 * Resolves higher-timeframe (`1W` / `1M`) auto-declutter state strictly for mobile (`< 768px`):
 * - Desktop (`>= 768px`): completely unchanged; ignores mobile-only overrides.
 * - Mobile `<= 1D`: Avg Entry inline label stays visible, trade markers honor the user's
 *   saved preference, and point annotations default to visible unless manually toggled off.
 * - Mobile `1W` / `1M`: suppresses the redundant on-chart Avg Entry inline text label
 *   (keeping the dashed line + Y-axis price tag), defaults point-anchored emojis/stickers/notes
 *   to hidden (1-tap revealable), and defaults trade markers to hidden (1-tap revealable
 *   without mutating the saved `1D`/desktop preference).
 */
export function resolveMobileChartDeclutterState(
  input: MobileChartDeclutterInput
): MobileChartDeclutterState {
  const {
    isPhoneChart,
    interval,
    drawingsHidden,
    userShowTradeMarkers,
    mobilePointAnnotationsOverride = null,
    mobileHigherTfTradeMarkersOverride = null,
  } = input;

  if (!isPhoneChart) {
    return {
      isHigherTimeframeDeclutter: false,
      hideAvgEntryInlineLabel: false,
      pointAnnotationsVisible: !drawingsHidden,
      tradeMarkersVisible: userShowTradeMarkers,
    };
  }

  const isHigherTimeframeDeclutter = MOBILE_HIGHER_TIMEFRAMES.has(interval);

  const defaultPointAnnotationsVisible = !drawingsHidden && !isHigherTimeframeDeclutter;
  const pointAnnotationsVisible = drawingsHidden
    ? false
    : typeof mobilePointAnnotationsOverride === 'boolean'
      ? mobilePointAnnotationsOverride
      : defaultPointAnnotationsVisible;

  const tradeMarkersVisible = isHigherTimeframeDeclutter
    ? typeof mobileHigherTfTradeMarkersOverride === 'boolean'
      ? mobileHigherTfTradeMarkersOverride
      : false
    : userShowTradeMarkers;

  return {
    isHigherTimeframeDeclutter,
    hideAvgEntryInlineLabel: isHigherTimeframeDeclutter,
    pointAnnotationsVisible,
    tradeMarkersVisible,
  };
}

export interface ChartCanvasTypographyTokens {
  yAxisTickSize: number;
  yAxisTickColor: string;
  xAxisTickSize: number;
  xAxisTickColor: string;
  ohlcTitleShow: boolean;
  ohlcOffsetTop: number;
  ohlcLegendSize: number;
  ohlcLegendMarginRight: number;
  ohlcLegendMarginTop: number;
  ohlcLegendMarginBottom: number;
  overlayLabelSize: number;
}

export interface TradeMarkerLayoutInput {
  id: string;
  holdingId: string;
  type: 'buy' | 'sell';
  anchorX: number;
  anchorY: number;
}

export interface TradeMarkerLayoutItem extends TradeMarkerLayoutInput {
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

/**
 * Computes the compact separate Volume sub-pane height for mobile (< 768px) viewports:
 * ~11% of available chart container height, clamped cleanly between 64px and 76px.
 */
export function computeMobileVolumePaneHeight(chartHeightPx: number): number {
  if (!Number.isFinite(chartHeightPx) || chartHeightPx <= 0) {
    return 68;
  }
  const proportional = Math.round(chartHeightPx * MOBILE_VOLUME_PANE_HEIGHT_RATIO);
  return Math.max(
    MOBILE_VOLUME_PANE_MIN_HEIGHT_PX,
    Math.min(MOBILE_VOLUME_PANE_MAX_HEIGHT_PX, proportional)
  );
}

/**
 * Returns the separate Volume sub-pane height: compact (64–76px) on phones (< 768px),
 * unchanged (88px) on desktop (>= 768px).
 */
export function computeVolumePaneHeight(isPhoneChart: boolean, chartHeightPx: number): number {
  return isPhoneChart ? computeMobileVolumePaneHeight(chartHeightPx) : DESKTOP_VOLUME_PANE_HEIGHT_PX;
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.trim();
  const shortMatch = /^#([0-9a-f]{3})$/i.exec(clean);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('').map((c) => parseInt(c + c, 16));
    return { r, g, b };
  }
  const fullMatch = /^#([0-9a-f]{6})$/i.exec(clean);
  if (fullMatch) {
    const raw = fullMatch[1];
    return {
      r: parseInt(raw.slice(0, 2), 16),
      g: parseInt(raw.slice(2, 4), 16),
      b: parseInt(raw.slice(4, 6), 16),
    };
  }
  return null;
}

function srgbChannelToLinear(channel255: number): number {
  const s = channel255 / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  return (
    0.2126 * srgbChannelToLinear(rgb.r) +
    0.7152 * srgbChannelToLinear(rgb.g) +
    0.0722 * srgbChannelToLinear(rgb.b)
  );
}

/**
 * Lifts dim dark-blue indicator colors (such as default `#2962ff` on EMA 50, MA 20, MACD)
 * to crisp high-contrast sky blue (`#60a5fa`) in legend text across all viewports,
 * while leaving already-bright colors and non-blue hues untouched.
 */
export function resolveLegendTextColor(color: string | null | undefined): string {
  if (typeof color !== 'string' || !color.trim()) {
    return '#d1d4dc';
  }
  const rgb = parseHexRgb(color);
  if (!rgb) return color;
  const lum = relativeLuminance(rgb);
  const isDimDarkBlue =
    rgb.b >= 150 && rgb.b > rgb.r * 1.5 && rgb.b > rgb.g * 1.35 && lum < 0.25;
  return isDimDarkBlue ? BRIGHT_BLUE_LEGEND_COLOR : color;
}

/**
 * Resolves chart canvas typography tokens for mobile (< 768px) vs desktop (>= 768px).
 * Desktop tokens match existing defaults exactly; mobile lifts Y-axis tick legibility
 * and coordinates OHLC offset beneath the inline mobile SYMBOL · TF + Ind (N) header.
 */
export function resolveChartCanvasTypography(isPhoneChart: boolean): ChartCanvasTypographyTokens {
  if (!isPhoneChart) {
    return {
      yAxisTickSize: 11,
      yAxisTickColor: '#d1d4dc',
      xAxisTickSize: 11,
      xAxisTickColor: '#d1d4dc',
      ohlcTitleShow: true,
      ohlcOffsetTop: 8,
      ohlcLegendSize: 11,
      ohlcLegendMarginRight: 8,
      ohlcLegendMarginTop: 2,
      ohlcLegendMarginBottom: 4,
      overlayLabelSize: 11,
    };
  }
  return {
    yAxisTickSize: 12,
    yAxisTickColor: '#b2b5be',
    xAxisTickSize: 11,
    xAxisTickColor: '#b2b5be',
    ohlcTitleShow: false,
    ohlcOffsetTop: 26,
    ohlcLegendSize: 10.5,
    ohlcLegendMarginRight: 5,
    ohlcLegendMarginTop: 1,
    ohlcLegendMarginBottom: 2,
    overlayLabelSize: 11.5,
  };
}

/**
 * Computes tight vertical clearance (px) beneath the mobile DOM header row
 * (`SYMBOL · TF` + `Ind (N) ▾` + compact `▲▼ N` at top 5px..26px) and the compact
 * 10.5px canvas OHLCV row. Adapts to actual formatted price length so 4-digit/small
 * prices stay tight on 1 line while 5-digit symbols that wrap `V` clear cleanly.
 */
export function computeMobileOhlcvClearancePx(
  mainPaneWidth: number,
  pricePrecision = 2,
  referencePrice?: number | null
): number {
  const safeWidth =
    typeof mainPaneWidth === 'number' && Number.isFinite(mainPaneWidth) && mainPaneWidth > 0
      ? mainPaneWidth
      : 340;
  const effectiveWidth = Math.max(120, safeWidth - 16);
  const safePrecision = Math.max(0, Math.min(8, Math.round(pricePrecision)));
  const priceChars =
    typeof referencePrice === 'number' && Number.isFinite(referencePrice) && referencePrice > 0
      ? formatPrice(referencePrice, safePrecision).length
      : 7 + Math.max(0, safePrecision - 2);
  // 4 price values + "O H L C V " (10 chars) + compact volume ("142.3K", ~7 chars)
  const totalChars = priceChars * 4 + 17;
  // 10.5px JetBrains Mono (~6.5px/char conservative width) + 4 compact 5px gaps + margin buffer
  const estimatedOhlcvWidth = Math.ceil(totalChars * 6.5) + 24;
  const ohlcvLines = Math.min(3, Math.max(1, Math.ceil(estimatedOhlcvWidth / effectiveWidth)));
  const lineHeight = 16;
  const gap = ohlcvLines > 1 ? 6 : 4;
  return 26 + ohlcvLines * lineHeight + gap;
}

export function estimateCandleIntervalMs(
  bars: ReadonlyArray<{ timestamp: number }>,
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
  bars: ReadonlyArray<{ timestamp: number }>,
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

/**
 * Pure stagger & clamp layout solver shared between the canvas `tradeExecutionMarkers`
 * overlay (zLevel 20) and the invisible interactive DOM hitbox/tooltip layer so visual
 * badges and hover hit areas always align pixel-for-pixel.
 */
export function computeTradeMarkerLayouts<T extends TradeMarkerLayoutInput>(
  items: readonly T[],
  paneWidth: number,
  paneHeight: number
): Array<T & { badgeX: number; badgeY: number }> {
  if (!Number.isFinite(paneWidth) || !Number.isFinite(paneHeight) || paneWidth <= 0 || paneHeight <= 0) {
    return [];
  }

  const laidOut: Array<T & { badgeX: number; badgeY: number }> = [];

  for (const item of items) {
    const { anchorX, anchorY } = item;
    if (!Number.isFinite(anchorX) || !Number.isFinite(anchorY)) continue;

    if (
      anchorX < -24 ||
      anchorX > paneWidth + 24 ||
      anchorY < -24 ||
      anchorY > paneHeight + 24
    ) {
      continue;
    }

    const baseOffsetY = item.type === 'buy' ? 14 : -14;
    let badgeY = anchorY + baseOffsetY;

    let collisionCount = 0;
    for (const prev of laidOut) {
      if (Math.abs(prev.badgeX - anchorX) < 26 && Math.abs(prev.badgeY - badgeY) < 18) {
        collisionCount += 1;
        badgeY += item.type === 'buy' ? 19 : -19;
      }
      if (collisionCount >= 4) break;
    }

    badgeY = Math.max(12, Math.min(paneHeight - 12, badgeY));

    laidOut.push({
      ...item,
      badgeX: anchorX,
      badgeY,
    });
  }

  return laidOut;
}
