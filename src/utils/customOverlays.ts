import { registerFigure, registerOverlay, type KLineData } from 'klinecharts';
import type {
  AlertType,
  EmaAlertTriggerOn,
  EmojiMarkerExtendData,
  PriceAlertCondition,
  TimeframeInterval,
} from '../types/trading';
import { computeCandleCloseCountdown, resolveHorizontalLineLabel } from './chartChrome';
import {
  getChartMarkerCanvasImage,
  getChartMarkerIconDefinition,
  preloadChartMarkerImages,
} from './chartMarkerIcons';
import { formatTimeframeBadge } from './cronAlerts';
import { isDemoMode } from './demoMode';
import { formatPrice, getCurrencySymbol, isStockSymbol } from './market';
import { getAiTaLevelKey, type AiTaLevel, type AiTaLevelType, type KeyFactsTimeframe } from './keyFacts';
export { getAiTaLevelKey };
import {
  AVG_ENTRY_PNL_NEGATIVE_COLOR,
  AVG_ENTRY_PNL_POSITIVE_COLOR,
  computeAvgEntryUnrealizedPnl,
  type AvgEntryUnrealizedPnl,
} from './portfolio';
export {
  AVG_ENTRY_PNL_NEGATIVE_COLOR,
  AVG_ENTRY_PNL_POSITIVE_COLOR,
  computeAvgEntryUnrealizedPnl,
  type AvgEntryUnrealizedPnl,
};
import { DEFAULT_EMOJI_COLOR, DEFAULT_EMOJI_FONT_SIZE, sanitizeEmojiExtendData } from './storage';
import {
  computeTradeMarkerLayouts,
  MOBILE_CHART_BREAKPOINT_PX,
  resolveChartCanvasTypography,
} from './mobileChart';
import { periodToTimeframeInterval, resolveChartYAxisPillY } from './yAxisPillLayout';

export const AI_TA_LEVEL_COLOR = '#c084fc';
export const AI_TA_LEVEL_BG_COLOR = '#2e1065';
export const AI_TA_LEVEL_HOVER_BG_COLOR = '#3b0764';
export const AI_TA_LEVEL_HOVER_BORDER_COLOR = '#e9d5ff';
export const AI_TA_LEVEL_DASHED_VALUE: [number, number] = [6, 4];
export const AI_TA_LEVEL_LINE_WIDTH = 1;
export const AI_TA_LEVEL_HOVER_LINE_WIDTH = 1.5;

export interface AiTaLevelOverlayData {
  levelId: string;
  timeframe: KeyFactsTimeframe;
  type: AiTaLevelType;
  price: number;
  label: string;
  note: string;
  currencySymbol?: string;
  hovered?: boolean;
}

export function createAiTaLevelOverlayExtendData(
  data: Omit<AiTaLevelOverlayData, 'hovered'>
): AiTaLevelOverlayData {
  return {
    ...data,
    hovered: false,
  };
}

export function formatAiTaLevelBadgeText(params: {
  timeframe: KeyFactsTimeframe;
  type: AiTaLevelType;
  price: number;
  precision?: number;
  currencySymbol?: string;
  note?: string;
  hovered?: boolean;
}): string {
  const typeTag =
    params.type === 'resistance' ? 'Res' : params.type === 'support' ? 'Sup' : 'Target';
  const currency = params.currencySymbol ?? '$';
  const formattedPrice = formatPrice(params.price, params.precision ?? 2);
  const base = `AI ${params.timeframe} ${typeTag} · ${currency}${formattedPrice}`;
  const cleanNote = typeof params.note === 'string' ? params.note.trim() : '';
  if (params.hovered && cleanNote) {
    const truncated = cleanNote.length > 76 ? `${cleanNote.slice(0, 75).trimEnd()}…` : cleanNote;
    return `${base} — ${truncated}`;
  }
  return base;
}

export interface AiTaLevelOverlayDescriptor {
  id: string;
  levelKey: string;
  name: 'aiTaLevelLine';
  points: Array<{ value: number }>;
  extendData: AiTaLevelOverlayData;
}

export function buildAiTaLevelOverlayDescriptors(params: {
  symbol: string;
  timeframe: KeyFactsTimeframe;
  levels: readonly AiTaLevel[];
  hiddenLevelKeys?: readonly string[];
  currencySymbol?: string;
}): AiTaLevelOverlayDescriptor[] {
  const sym = params.symbol.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
  const currencySymbol = params.currencySymbol ?? '$';
  const hiddenSet = new Set(params.hiddenLevelKeys ?? []);
  const result: AiTaLevelOverlayDescriptor[] = [];

  params.levels.forEach((lvl, idx) => {
    if (!lvl || typeof lvl.price !== 'number' || !Number.isFinite(lvl.price) || lvl.price <= 0) {
      return;
    }
    const levelKey = getAiTaLevelKey(lvl, idx);
    if (hiddenSet.has(levelKey)) return;
    const levelId = `ai_ta_${sym}_${params.timeframe}_${idx}_${lvl.type}`;
    result.push({
      id: levelId,
      levelKey,
      name: 'aiTaLevelLine',
      points: [{ value: lvl.price }],
      extendData: createAiTaLevelOverlayExtendData({
        levelId,
        timeframe: params.timeframe,
        type: lvl.type,
        price: lvl.price,
        label: lvl.label,
        note: lvl.note,
        currencySymbol,
      }),
    });
  });

  return result;
}

export interface AvgEntryOverlayData {
  avgBuyPrice: number;
  totalQuantity: number;
  currency: string;
  symbol: string;
  currentPrice?: number | null;
  hideInlineLabel?: boolean;
}

export const AVG_ENTRY_PNL_GAP_PX = 6;
export const EMOJI_MARKER_OVERLAY_Z_LEVEL = 10;
export const TRADE_MARKER_OVERLAY_Z_LEVEL = 20;
export const AVG_ENTRY_OVERLAY_Z_LEVEL = 100;
export const AVG_ENTRY_LABEL_BACKDROP_COLOR = 'rgba(19, 23, 34, 0.92)';
export const AVG_ENTRY_CROWD_BAND_PX = 16;

export interface TradeExecutionMarkerOverlayItem {
  id: string;
  holdingId: string;
  type: 'buy' | 'sell';
  dataIndex: number;
  price: number;
}

export interface TradeExecutionMarkersOverlayData {
  items: TradeExecutionMarkerOverlayItem[];
}

export interface TradeExecutionMarkerBadgeAttrs {
  anchorX: number;
  anchorY: number;
  badgeX: number;
  badgeY: number;
  isBuy: boolean;
}

export interface TradeExecutionMarkerFigure {
  type: 'tradeExecutionMarkerBadge';
  ignoreEvent: true;
  attrs: TradeExecutionMarkerBadgeAttrs;
}

export function resolveOverlayChartLabelSize(isPhoneViewport?: boolean): number {
  const isPhone =
    typeof isPhoneViewport === 'boolean'
      ? isPhoneViewport
      : typeof window !== 'undefined' &&
          typeof window.innerWidth === 'number' &&
          window.innerWidth > 0 &&
          window.innerWidth < MOBILE_CHART_BREAKPOINT_PX;
  return resolveChartCanvasTypography(isPhone).overlayLabelSize;
}

export function buildTradeExecutionMarkerFigures(params: {
  items: readonly TradeExecutionMarkerOverlayItem[];
  paneWidth: number;
  paneHeight: number;
  resolvePixel: (item: TradeExecutionMarkerOverlayItem) => { x: number; y: number } | null;
}): TradeExecutionMarkerFigure[] {
  const projectedInputs: Array<{
    id: string;
    holdingId: string;
    type: 'buy' | 'sell';
    anchorX: number;
    anchorY: number;
  }> = [];

  for (const item of params.items) {
    const coord = params.resolvePixel(item);
    if (!coord || !Number.isFinite(coord.x) || !Number.isFinite(coord.y)) continue;
    projectedInputs.push({
      id: item.id,
      holdingId: item.holdingId,
      type: item.type,
      anchorX: coord.x,
      anchorY: coord.y,
    });
  }

  const laidOut = computeTradeMarkerLayouts(projectedInputs, params.paneWidth, params.paneHeight);
  return laidOut.map((entry) => ({
    type: 'tradeExecutionMarkerBadge',
    ignoreEvent: true,
    attrs: {
      anchorX: entry.anchorX,
      anchorY: entry.anchorY,
      badgeX: entry.badgeX,
      badgeY: entry.badgeY,
      isBuy: entry.type === 'buy',
    },
  }));
}

let cachedAvgEntryMeasureCtx: CanvasRenderingContext2D | null | undefined;

export function measureAvgEntryTextWidth(text: string): number {
  const clean = typeof text === 'string' ? text : '';
  if (!clean) return 0;
  if (typeof document !== 'undefined') {
    if (cachedAvgEntryMeasureCtx === undefined) {
      try {
        cachedAvgEntryMeasureCtx = document.createElement('canvas').getContext('2d');
      } catch {
        cachedAvgEntryMeasureCtx = null;
      }
    }
    if (cachedAvgEntryMeasureCtx) {
      cachedAvgEntryMeasureCtx.font = '700 11px "JetBrains Mono", monospace';
      const measured = cachedAvgEntryMeasureCtx.measureText(clean).width;
      if (Number.isFinite(measured) && measured > 0) {
        return Math.ceil(measured);
      }
    }
  }
  return Math.ceil(clean.length * 6.8);
}

/**
 * Computes a left-aligned X coordinate for the `Avg Entry` inline chart badge,
 * anchored left-of-center (~26% of pane width) away from right-side live candles
 * and price-axis badges, and clamped cleanly inside narrow viewports.
 */
export function computeAvgEntryBadgeX(
  paneWidth: number,
  labelText: string,
  pnlText?: string | null
): number {
  const MIN_LEFT_MARGIN = 12;
  const RIGHT_MARGIN = 12;
  if (!Number.isFinite(paneWidth) || paneWidth <= 0) return MIN_LEFT_MARGIN;
  const cleanPnl = typeof pnlText === 'string' ? pnlText.trim() : '';
  // 11px JetBrains Mono (~6.8px/char); when P&L suffix is present, reserve combined width + 6px gap + knockout padding
  const estimatedBadgeWidth = cleanPnl
    ? measureAvgEntryTextWidth(labelText) +
      AVG_ENTRY_PNL_GAP_PX +
      measureAvgEntryTextWidth(cleanPnl) +
      6
    : Math.ceil(labelText.length * 6.8) + 14;
  const preferredX = Math.round(paneWidth * 0.26);
  const maxAllowedX = Math.max(
    MIN_LEFT_MARGIN,
    Math.floor(paneWidth - estimatedBadgeWidth - RIGHT_MARGIN)
  );
  return Math.min(Math.max(MIN_LEFT_MARGIN, preferredX), maxAllowedX);
}

export interface AvgEntryLabelLayout {
  baseText: string;
  baseX: number;
  baseWidth: number;
  pnl: AvgEntryUnrealizedPnl | null;
  pnlX: number | null;
  pnlWidth: number;
  totalWidth: number;
}

/**
 * Computes exact layout geometry for the `Avg Entry $...` label plus optional live
 * unrealized P&L suffix so both the overlay figures and 2D peer-overlay collision checks
 * share identical horizontal bounds.
 */
export function computeAvgEntryLabelLayout(params: {
  paneWidth: number;
  avgBuyPrice: number;
  currentPrice?: number | null;
  totalQuantity?: number | null;
  currency?: string;
  precision?: number;
}): AvgEntryLabelLayout {
  const currency = params.currency || 'USD';
  const precision = params.precision ?? 2;
  const currencySym = getCurrencySymbol(currency);
  const baseText = `Avg Entry ${currencySym}${formatPrice(params.avgBuyPrice, precision)}`;
  const pnl = computeAvgEntryUnrealizedPnl({
    avgEntryPrice: params.avgBuyPrice,
    currentPrice: params.currentPrice,
    quantity: params.totalQuantity,
    currency,
  });
  const baseWidth = measureAvgEntryTextWidth(baseText);
  const baseX = computeAvgEntryBadgeX(params.paneWidth, baseText, pnl?.text ?? null);

  if (!pnl) {
    return {
      baseText,
      baseX,
      baseWidth,
      pnl: null,
      pnlX: null,
      pnlWidth: 0,
      totalWidth: baseWidth + 6,
    };
  }

  const pnlWidth = measureAvgEntryTextWidth(pnl.text);
  const pnlX = baseX + baseWidth + AVG_ENTRY_PNL_GAP_PX;
  return {
    baseText,
    baseX,
    baseWidth,
    pnl,
    pnlX,
    pnlWidth,
    totalWidth: baseWidth + AVG_ENTRY_PNL_GAP_PX + pnlWidth + 6,
  };
}

export interface AvgEntryVerticalPlacement {
  drawBelow: boolean;
  y: number;
  baseline: 'top' | 'bottom';
}

/**
 * Smart vertical placement for the `Avg Entry` label: defaults to just above the yellow line,
 * but flips cleanly below when another visible horizontal line crowds within ~16px above and
 * the 16px band below is clear (or when near the top edge of the pane). Stays above if space
 * is clear or if both above and below bands are crowded.
 */
export function resolveAvgEntryVerticalPlacement(params: {
  lineY: number;
  peerLineYs?: readonly number[];
  paneHeight?: number | null;
  crowdBandPx?: number;
  lineOffsetPx?: number;
}): AvgEntryVerticalPlacement {
  const { lineY } = params;
  const crowdBand =
    typeof params.crowdBandPx === 'number' &&
    Number.isFinite(params.crowdBandPx) &&
    params.crowdBandPx > 0
      ? params.crowdBandPx
      : AVG_ENTRY_CROWD_BAND_PX;
  const offset =
    typeof params.lineOffsetPx === 'number' && Number.isFinite(params.lineOffsetPx)
      ? params.lineOffsetPx
      : 4;
  const paneHeight =
    typeof params.paneHeight === 'number' &&
    Number.isFinite(params.paneHeight) &&
    params.paneHeight > 0
      ? params.paneHeight
      : null;

  const canDrawAbove = lineY >= 26;
  const canDrawBelow =
    paneHeight === null || lineY + offset + AI_TA_LABEL_HEIGHT_PX <= paneHeight - 2;

  if (!canDrawAbove) {
    return {
      drawBelow: true,
      y: lineY + offset,
      baseline: 'top',
    };
  }

  let crowdedAbove = false;
  let crowdedBelow = false;
  if (params.peerLineYs && params.peerLineYs.length > 0) {
    for (const peerY of params.peerLineYs) {
      if (typeof peerY !== 'number' || !Number.isFinite(peerY)) continue;
      const dy = peerY - lineY;
      if (dy < 0 && dy >= -crowdBand) {
        crowdedAbove = true;
      } else if (dy > 0 && dy <= crowdBand) {
        crowdedBelow = true;
      }
    }
  }

  const drawBelow = crowdedAbove && !crowdedBelow && canDrawBelow;
  return {
    drawBelow,
    y: drawBelow ? lineY + offset : lineY - offset,
    baseline: drawBelow ? 'top' : 'bottom',
  };
}

export function resolveAvgEntryLivePrice(
  chart: { getDataList?: () => ReadonlyArray<{ close?: number }> },
  data?: AvgEntryOverlayData
): number | null {
  if (
    typeof data?.currentPrice === 'number' &&
    Number.isFinite(data.currentPrice) &&
    data.currentPrice > 0
  ) {
    return data.currentPrice;
  }
  const dataList = chart.getDataList?.();
  const lastClose =
    Array.isArray(dataList) && dataList.length > 0
      ? dataList[dataList.length - 1]?.close
      : undefined;
  return typeof lastClose === 'number' && Number.isFinite(lastClose) && lastClose > 0
    ? lastClose
    : null;
}

const AVG_ENTRY_HORIZONTAL_PEER_NAMES = new Set([
  'horizontalStraightLine',
  'horizontalRayLine',
  'priceAlertLine',
  'aiTaLevelLine',
]);

export function collectAvgEntryPeerLineYs(
  chart: {
    getOverlays?: (filter?: { paneId?: string }) => Array<{
      id: string;
      name: string;
      visible?: boolean;
      points?: Array<{ value?: number }>;
    }>;
    convertToPixel?: (
      points: Array<{ value: number }>,
      finder: { paneId: string }
    ) => Array<{ y?: number }> | { y?: number };
  },
  yAxis: { convertToPixel?: (value: number) => number } | null | undefined,
  paneId: string,
  selfOverlayId: string
): number[] {
  const peerOverlays = chart.getOverlays?.({ paneId }) ?? [];
  const ys: number[] = [];
  for (const ov of peerOverlays) {
    if (!ov || ov.visible === false || ov.id === selfOverlayId) continue;
    if (!AVG_ENTRY_HORIZONTAL_PEER_NAMES.has(ov.name)) continue;
    const ovVal = ov.points?.[0]?.value;
    if (typeof ovVal !== 'number' || !Number.isFinite(ovVal)) continue;
    let px: number | null = null;
    if (yAxis?.convertToPixel) {
      const converted = yAxis.convertToPixel(ovVal);
      if (Number.isFinite(converted)) px = converted;
    } else if (chart.convertToPixel) {
      const converted = chart.convertToPixel([{ value: ovVal }], { paneId });
      const pt = Array.isArray(converted) ? converted[0] : converted;
      if (typeof pt?.y === 'number' && Number.isFinite(pt.y)) px = pt.y;
    }
    if (px !== null) ys.push(px);
  }
  return ys;
}

export const ALERT_LABEL_LEFT_MARGIN_PX = 12;
export const ALERT_LABEL_MIN_VERTICAL_GAP_PX = 20;
export const ALERT_LABEL_LEFT_ZONE_WIDTH_PX = 180;

export const AI_TA_LABEL_LEFT_MARGIN_PX = ALERT_LABEL_LEFT_MARGIN_PX;
export const AI_TA_LABEL_HEIGHT_PX = 16;
export const AI_TA_LABEL_LINE_OFFSET_PX = 5;
export const AI_TA_LABEL_STAGGER_GAP_PX = 10;
export const AI_TA_LABEL_HORIZONTAL_GAP_PX = 6;
export const AI_TA_LABEL_VERTICAL_GAP_PX = 2;
export const AI_TA_LABEL_MAX_RIGHT_RATIO = 0.55;

export interface ChartLabelRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function estimateChartLabelWidth(
  text: string,
  options?: { charWidthPx?: number; extraPaddingPx?: number }
): number {
  const clean = typeof text === 'string' ? text : '';
  const charWidth =
    typeof options?.charWidthPx === 'number' && Number.isFinite(options.charWidthPx)
      ? options.charWidthPx
      : 6.8;
  const extraPadding =
    typeof options?.extraPaddingPx === 'number' && Number.isFinite(options.extraPaddingPx)
      ? options.extraPaddingPx
      : 4;
  return Math.max(0, Math.ceil(clean.length * charWidth) + extraPadding);
}

export function buildLineLabelRect(params: {
  x: number;
  lineY: number;
  width: number;
  height?: number;
  lineOffsetPx?: number;
  align?: 'left' | 'right';
  baseline?: 'top' | 'bottom';
}): ChartLabelRect {
  const height = params.height ?? AI_TA_LABEL_HEIGHT_PX;
  const offset = params.lineOffsetPx ?? AI_TA_LABEL_LINE_OFFSET_PX;
  const width = Math.max(0, params.width);
  const baseline = params.baseline ?? (params.lineY < 26 ? 'top' : 'bottom');
  const align = params.align ?? 'left';

  const left = align === 'right' ? params.x - width : params.x;
  const right = align === 'right' ? params.x : params.x + width;
  const top = baseline === 'top' ? params.lineY + offset : params.lineY - offset - height;
  const bottom = baseline === 'top' ? params.lineY + offset + height : params.lineY - offset;

  return { left, right, top, bottom };
}

export function doLabelRectsOverlap(
  a: ChartLabelRect,
  b: ChartLabelRect,
  padding?: { x?: number; y?: number }
): boolean {
  const padX = padding?.x ?? AI_TA_LABEL_HORIZONTAL_GAP_PX;
  const padY = padding?.y ?? AI_TA_LABEL_VERTICAL_GAP_PX;
  return (
    a.left < b.right + padX &&
    a.right + padX > b.left &&
    a.top < b.bottom + padY &&
    a.bottom + padY > b.top
  );
}

export interface AlertLabelLayoutCandidate {
  id: string;
  y: number;
  hovered?: boolean;
}

export interface LeftEdgeDrawingLabelObstacle {
  id?: string;
  x: number;
  y: number;
  width?: number;
}

/**
 * Determines whether a visible alert line's on-chart text label should render:
 * - Always shows the label when the alert is hovered (line or Y-axis pill),
 *   revealing the full text cleanly on top.
 * - Hides the label when any other visible on-screen alert line is within
 *   `minVerticalGapPx` (default 20px) vertically on the current Y-axis scale,
 *   OR when any visible higher-priority drawing/Avg Entry label overlaps it
 *   horizontally and vertically, keeping the horizontal dashed line and right
 *   Y-axis price pill intact.
 */
export function shouldShowAlertOverlayLabel(
  targetId: string,
  candidates: readonly AlertLabelLayoutCandidate[],
  options: {
    minVerticalGapPx?: number;
    paneHeight?: number;
    drawingLabels?: readonly LeftEdgeDrawingLabelObstacle[];
    leftZoneWidthPx?: number;
    targetWidth?: number;
  } = {}
): boolean {
  const minGap =
    typeof options.minVerticalGapPx === 'number' &&
    Number.isFinite(options.minVerticalGapPx) &&
    options.minVerticalGapPx >= 0
      ? options.minVerticalGapPx
      : ALERT_LABEL_MIN_VERTICAL_GAP_PX;
  const leftZoneWidth =
    typeof options.leftZoneWidthPx === 'number' &&
    Number.isFinite(options.leftZoneWidthPx) &&
    options.leftZoneWidthPx >= 0
      ? options.leftZoneWidthPx
      : ALERT_LABEL_LEFT_ZONE_WIDTH_PX;
  const paneHeight =
    typeof options.paneHeight === 'number' &&
    Number.isFinite(options.paneHeight) &&
    options.paneHeight > 0
      ? options.paneHeight
      : null;
  const targetWidth =
    typeof options.targetWidth === 'number' &&
    Number.isFinite(options.targetWidth) &&
    options.targetWidth > 0
      ? options.targetWidth
      : null;

  const visible = candidates.filter((c) => {
    if (!Number.isFinite(c.y)) return false;
    if (paneHeight !== null && (c.y < -minGap || c.y > paneHeight + minGap)) {
      return false;
    }
    return true;
  });

  const target = visible.find((c) => c.id === targetId);
  if (!target) return false;
  if (target.hovered) return true;

  for (const other of visible) {
    if (other.id === targetId) continue;
    if (Math.abs(other.y - target.y) < minGap) {
      return false;
    }
  }

  if (options.drawingLabels && options.drawingLabels.length > 0) {
    for (const obstacle of options.drawingLabels) {
      if (!Number.isFinite(obstacle.x) || !Number.isFinite(obstacle.y)) continue;
      if (paneHeight !== null && (obstacle.y < -minGap || obstacle.y > paneHeight + minGap)) {
        continue;
      }
      if (targetWidth !== null) {
        const targetLeft = ALERT_LABEL_LEFT_MARGIN_PX;
        const targetRight = targetLeft + targetWidth;
        const obsLeft = obstacle.x;
        const obsWidth =
          typeof obstacle.width === 'number' &&
          Number.isFinite(obstacle.width) &&
          obstacle.width > 0
            ? obstacle.width
            : 120;
        const obsRight = obsLeft + obsWidth;
        if (
          targetRight + AI_TA_LABEL_HORIZONTAL_GAP_PX <= obsLeft ||
          targetLeft >= obsRight + AI_TA_LABEL_HORIZONTAL_GAP_PX
        ) {
          continue;
        }
      } else if (obstacle.x < -120 || obstacle.x > leftZoneWidth) {
        continue;
      }
      if (Math.abs(obstacle.y - target.y) < minGap) {
        return false;
      }
    }
  }

  return true;
}

export const HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX = ALERT_LABEL_LEFT_MARGIN_PX;
export const HORIZONTAL_LINE_LABEL_HEIGHT_PX = 18;
export const HORIZONTAL_LINE_LABEL_LINE_OFFSET_PX = 5;
export const HORIZONTAL_LINE_LABEL_MIN_GAP_PX = 2;

export interface HorizontalLineLabelCandidate {
  id: string;
  y: number;
  text?: string;
  width?: number;
}

export interface HorizontalLineLabelLayout {
  show: boolean;
  x: number;
  y: number;
  align: 'left';
  baseline: 'top' | 'bottom';
}

/**
 * Resolves left-aligned label placement for `horizontalStraightLine` overlays so labels sit
 * cleanly near the left edge of the candle pane (never covering live right-side candles) and
 * avoid overlapping sibling horizontal lines or horizontally intersecting `Avg Entry` badges.
 */
export function resolveHorizontalStraightLineLabelLayout(
  targetId: string,
  candidates: readonly HorizontalLineLabelCandidate[],
  options: {
    paneHeight?: number;
    leftZoneObstacles?: readonly LeftEdgeDrawingLabelObstacle[];
    leftZoneWidthPx?: number;
    leftMarginPx?: number;
  } = {}
): HorizontalLineLabelLayout {
  const x =
    typeof options.leftMarginPx === 'number' && Number.isFinite(options.leftMarginPx)
      ? Math.max(0, options.leftMarginPx)
      : HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX;
  const paneHeight =
    typeof options.paneHeight === 'number' &&
    Number.isFinite(options.paneHeight) &&
    options.paneHeight > 0
      ? options.paneHeight
      : null;
  const leftZoneWidth =
    typeof options.leftZoneWidthPx === 'number' &&
    Number.isFinite(options.leftZoneWidthPx) &&
    options.leftZoneWidthPx >= 0
      ? options.leftZoneWidthPx
      : ALERT_LABEL_LEFT_ZONE_WIDTH_PX;

  const visibleCandidates = candidates
    .filter((c) => {
      if (!Number.isFinite(c.y)) return false;
      if (
        paneHeight !== null &&
        (c.y < -HORIZONTAL_LINE_LABEL_HEIGHT_PX ||
          c.y > paneHeight + HORIZONTAL_LINE_LABEL_HEIGHT_PX)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.id.localeCompare(b.id)));

  const occupied: ChartLabelRect[] = [];
  if (options.leftZoneObstacles && options.leftZoneObstacles.length > 0) {
    for (const obs of options.leftZoneObstacles) {
      if (!Number.isFinite(obs.x) || !Number.isFinite(obs.y)) continue;
      if (
        paneHeight !== null &&
        (obs.y < -HORIZONTAL_LINE_LABEL_HEIGHT_PX ||
          obs.y > paneHeight + HORIZONTAL_LINE_LABEL_HEIGHT_PX)
      ) {
        continue;
      }
      const obsWidth =
        typeof obs.width === 'number' && Number.isFinite(obs.width) && obs.width > 0
          ? obs.width
          : 120;
      const obsBelow = obs.y < 26;
      const obsTop = obsBelow ? obs.y + 4 : obs.y - 4 - HORIZONTAL_LINE_LABEL_HEIGHT_PX;
      const obsBottom = obsBelow ? obs.y + 4 + HORIZONTAL_LINE_LABEL_HEIGHT_PX : obs.y - 4;
      occupied.push({
        left: obs.x,
        right: obs.x + obsWidth,
        top: obsTop,
        bottom: obsBottom,
      });
    }
  }

  const overlaps = (rect: ChartLabelRect): boolean =>
    occupied.some((slot) =>
      doLabelRectsOverlap(rect, slot, {
        x: AI_TA_LABEL_HORIZONTAL_GAP_PX,
        y: HORIZONTAL_LINE_LABEL_MIN_GAP_PX,
      })
    );

  const trySlot = (
    lineY: number,
    width: number,
    placement: 'above' | 'below'
  ): { y: number; baseline: 'top' | 'bottom'; rect: ChartLabelRect } | null => {
    if (placement === 'above') {
      const bottom = lineY - HORIZONTAL_LINE_LABEL_LINE_OFFSET_PX;
      const top = bottom - HORIZONTAL_LINE_LABEL_HEIGHT_PX;
      if (top < 2) return null;
      const rect: ChartLabelRect = { left: x, right: x + width, top, bottom };
      if (overlaps(rect)) return null;
      return { y: bottom, baseline: 'bottom', rect };
    }
    const top = lineY + HORIZONTAL_LINE_LABEL_LINE_OFFSET_PX;
    const bottom = top + HORIZONTAL_LINE_LABEL_HEIGHT_PX;
    if (paneHeight !== null && bottom > paneHeight - 2) return null;
    const rect: ChartLabelRect = { left: x, right: x + width, top, bottom };
    if (overlaps(rect)) return null;
    return { y: top, baseline: 'top', rect };
  };

  for (const candidate of visibleCandidates) {
    const candidateWidth =
      typeof candidate.width === 'number' &&
      Number.isFinite(candidate.width) &&
      candidate.width > 0
        ? candidate.width
        : candidate.text
          ? estimateChartLabelWidth(candidate.text, { charWidthPx: 6.4 })
          : leftZoneWidth;
    const preferBelow = candidate.y < 26;
    const first = trySlot(candidate.y, candidateWidth, preferBelow ? 'below' : 'above');
    const chosen =
      first ?? trySlot(candidate.y, candidateWidth, preferBelow ? 'above' : 'below');
    if (chosen) {
      occupied.push(chosen.rect);
      if (candidate.id === targetId) {
        return {
          show: true,
          x,
          y: chosen.y,
          align: 'left',
          baseline: chosen.baseline,
        };
      }
    } else if (candidate.id === targetId) {
      return {
        show: false,
        x,
        y: candidate.y - HORIZONTAL_LINE_LABEL_LINE_OFFSET_PX,
        align: 'left',
        baseline: 'bottom',
      };
    }
  }

  return {
    show: false,
    x,
    y: 0,
    align: 'left',
    baseline: 'bottom',
  };
}

export interface AiTaLevelLabelCandidate {
  id: string;
  y: number;
  type?: AiTaLevelType;
  text?: string;
  width?: number;
  hovered?: boolean;
}

export interface AiTaLevelLabelLayout {
  show: boolean;
  x: number;
  y: number;
  align: 'left';
  baseline: 'top' | 'bottom';
  staggered: boolean;
}

const AI_TA_LEVEL_TYPE_PRIORITY: Record<AiTaLevelType, number> = {
  target: 0,
  resistance: 1,
  support: 2,
};

/**
 * Greedy deterministic 2D layout resolver for ephemeral AI TA level labels:
 * 1. Higher-priority obstacles (manual drawings, rendered alerts, Avg Entry) are
 *    seeded as already-placed 2D rects first so lower-priority AI levels never
 *    suppress them.
 * 2. AI levels are evaluated deterministically top-to-bottom (breaking exact-pixel
 *    ties by Target -> Res -> Sup -> id) against already-placed rects only,
 *    preventing mutual suppression.
 * 3. When a resting AI label collides in 2D (both X and Y) with an already-placed
 *    rect, it staggers horizontally to the right along its own line (`right + 10px`),
 *    skipping past any other intersecting obstacles such as `Avg Entry`, and only
 *    suppresses if staggering would push its right edge past ~55% of pane width.
 * 4. Hovered AI levels are always forced visible at the left margin on top with
 *    their expanded translucent hover pill.
 */
export function resolveAiTaLevelLabelLayout(
  targetId: string,
  candidates: readonly AiTaLevelLabelCandidate[],
  options: {
    paneWidth?: number;
    paneHeight?: number;
    obstacles?: readonly ChartLabelRect[];
    leftMarginPx?: number;
    staggerGapPx?: number;
    maxRightRatio?: number;
  } = {}
): AiTaLevelLabelLayout {
  const leftMargin =
    typeof options.leftMarginPx === 'number' && Number.isFinite(options.leftMarginPx)
      ? Math.max(0, options.leftMarginPx)
      : AI_TA_LABEL_LEFT_MARGIN_PX;
  const staggerGap =
    typeof options.staggerGapPx === 'number' && Number.isFinite(options.staggerGapPx)
      ? Math.max(0, options.staggerGapPx)
      : AI_TA_LABEL_STAGGER_GAP_PX;
  const maxRightRatio =
    typeof options.maxRightRatio === 'number' &&
    Number.isFinite(options.maxRightRatio) &&
    options.maxRightRatio > 0
      ? options.maxRightRatio
      : AI_TA_LABEL_MAX_RIGHT_RATIO;
  const paneWidth =
    typeof options.paneWidth === 'number' &&
    Number.isFinite(options.paneWidth) &&
    options.paneWidth > 0
      ? options.paneWidth
      : null;
  const paneHeight =
    typeof options.paneHeight === 'number' &&
    Number.isFinite(options.paneHeight) &&
    options.paneHeight > 0
      ? options.paneHeight
      : null;
  const maxRightX = paneWidth !== null ? paneWidth * maxRightRatio : null;

  const visibleCandidates = candidates
    .filter((c) => {
      if (!Number.isFinite(c.y)) return false;
      if (
        paneHeight !== null &&
        (c.y < -AI_TA_LABEL_HEIGHT_PX || c.y > paneHeight + AI_TA_LABEL_HEIGHT_PX)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const ay = Math.round(a.y);
      const by = Math.round(b.y);
      if (ay !== by) return ay - by;
      const typeDiff =
        (AI_TA_LEVEL_TYPE_PRIORITY[a.type ?? 'support'] ?? 2) -
        (AI_TA_LEVEL_TYPE_PRIORITY[b.type ?? 'support'] ?? 2);
      if (typeDiff !== 0) return typeDiff;
      return a.id.localeCompare(b.id);
    });

  const target = visibleCandidates.find((c) => c.id === targetId);
  if (!target) {
    return {
      show: false,
      x: leftMargin,
      y: 0,
      align: 'left',
      baseline: 'bottom',
      staggered: false,
    };
  }

  // Hovered AI level always reveals on top at the left margin with its expanded note pill
  if (target.hovered) {
    const drawBelow = target.y < 26;
    return {
      show: true,
      x: leftMargin,
      y: drawBelow
        ? target.y + AI_TA_LABEL_LINE_OFFSET_PX
        : target.y - AI_TA_LABEL_LINE_OFFSET_PX,
      align: 'left',
      baseline: drawBelow ? 'top' : 'bottom',
      staggered: false,
    };
  }

  const placedRects: ChartLabelRect[] = [];
  if (options.obstacles && options.obstacles.length > 0) {
    for (const obs of options.obstacles) {
      if (
        !Number.isFinite(obs.left) ||
        !Number.isFinite(obs.right) ||
        !Number.isFinite(obs.top) ||
        !Number.isFinite(obs.bottom)
      ) {
        continue;
      }
      if (
        paneHeight !== null &&
        (obs.bottom < -AI_TA_LABEL_HEIGHT_PX || obs.top > paneHeight + AI_TA_LABEL_HEIGHT_PX)
      ) {
        continue;
      }
      placedRects.push(obs);
    }
  }

  for (const candidate of visibleCandidates) {
    const drawBelow = candidate.y < 26;
    const baseline: 'top' | 'bottom' = drawBelow ? 'top' : 'bottom';
    const labelY = drawBelow
      ? candidate.y + AI_TA_LABEL_LINE_OFFSET_PX
      : candidate.y - AI_TA_LABEL_LINE_OFFSET_PX;
    const width =
      typeof candidate.width === 'number' &&
      Number.isFinite(candidate.width) &&
      candidate.width > 0
        ? candidate.width
        : candidate.text
          ? estimateChartLabelWidth(candidate.text)
          : 140;

    let candidateX = leftMargin;
    let placedRect: ChartLabelRect | null = null;

    for (let attempt = 0; attempt <= placedRects.length; attempt++) {
      const trialRect = buildLineLabelRect({
        x: candidateX,
        lineY: candidate.y,
        width,
        height: AI_TA_LABEL_HEIGHT_PX,
        lineOffsetPx: AI_TA_LABEL_LINE_OFFSET_PX,
        align: 'left',
        baseline,
      });

      let maxBlockerRight = -Infinity;
      for (const obstacle of placedRects) {
        if (doLabelRectsOverlap(trialRect, obstacle)) {
          if (obstacle.right > maxBlockerRight) {
            maxBlockerRight = obstacle.right;
          }
        }
      }

      if (maxBlockerRight === -Infinity) {
        if (candidateX > leftMargin && maxRightX !== null && trialRect.right > maxRightX) {
          placedRect = null;
        } else {
          placedRect = trialRect;
        }
        break;
      }

      const nextX = Math.ceil(maxBlockerRight + staggerGap);
      if (nextX <= candidateX) {
        placedRect = null;
        break;
      }
      if (maxRightX !== null && nextX + width > maxRightX) {
        placedRect = null;
        break;
      }
      candidateX = nextX;
    }

    if (placedRect) {
      placedRects.push(placedRect);
      if (candidate.id === targetId) {
        return {
          show: true,
          x: candidateX,
          y: labelY,
          align: 'left',
          baseline,
          staggered: candidateX > leftMargin,
        };
      }
    } else if (candidate.id === targetId) {
      return {
        show: false,
        x: leftMargin,
        y: labelY,
        align: 'left',
        baseline,
        staggered: false,
      };
    }
  }

  return {
    show: false,
    x: leftMargin,
    y: 0,
    align: 'left',
    baseline: 'bottom',
    staggered: false,
  };
}

export interface PriceAlertOverlayData {
  alertId: string;
  alertType?: AlertType;
  condition: PriceAlertCondition;
  active: boolean;
  triggered: boolean;
  hovered?: boolean;
  emaPeriod?: number;
  emaTimeframe?: TimeframeInterval;
  emaTriggerOn?: EmaAlertTriggerOn;
  withinPct?: number;
  chartInterval?: TimeframeInterval;
  note?: string;
}

/**
 * Builds fresh extendData for a `priceAlertLine` overlay, always initializing `hovered: false`
 * so overlays recreated on timeframe switch or alert list updates never inherit a stale
 * hovered state outside KLineCharts' active hover tracker.
 */
export function createPriceAlertOverlayExtendData(
  data: Omit<PriceAlertOverlayData, 'hovered'>
): PriceAlertOverlayData {
  return {
    ...data,
    hovered: false,
  };
}

export function formatChartAlertBadgeText(
  data: Pick<
    PriceAlertOverlayData,
    | 'alertType'
    | 'condition'
    | 'active'
    | 'triggered'
    | 'emaPeriod'
    | 'emaTimeframe'
    | 'emaTriggerOn'
    | 'withinPct'
    | 'chartInterval'
    | 'note'
  >,
  price: number,
  precision = 2
): string {
  const formattedPrice = formatPrice(price, precision);
  const cleanNote = typeof data.note === 'string' ? data.note.trim() : '';
  const snippet =
    cleanNote.length > 0
      ? cleanNote.length > 20
        ? `${cleanNote.slice(0, 19)}…`
        : cleanNote
      : '';

  if (data.alertType === 'ema') {
    const tf = formatTimeframeBadge(data.emaTimeframe ?? '1d');
    const period = Math.trunc(data.emaPeriod ?? 200);
    const condSymbol =
      data.condition === 'crosses_above' || data.condition === 'above'
        ? '≥'
        : data.condition === 'crosses_below' || data.condition === 'below'
          ? '≤'
          : `±${typeof data.withinPct === 'number' && Number.isFinite(data.withinPct) ? Number(data.withinPct.toFixed(2)) : 1}%`;
    const modeTag = data.emaTriggerOn === 'live_price' ? 'Live' : 'Close';
    const statusPrefix = data.active ? '' : data.triggered ? '[Triggered] ' : '[Paused] ';
    const tfMismatch =
      data.chartInterval && data.emaTimeframe && data.chartInterval !== data.emaTimeframe
        ? ` · Chart ${formatTimeframeBadge(data.chartInterval)}`
        : '';
    const base = `${statusPrefix}${tf} EMA ${period} ${condSymbol} ${formattedPrice} (${modeTag})${tfMismatch}`;
    return snippet ? `${base} · ${snippet}` : base;
  }

  const symbol =
    data.condition === 'above' ? '>' : data.condition === 'below' ? '<' : '×';
  const prefix = data.active ? 'Alert' : data.triggered ? 'Triggered' : 'Paused';
  const base = `${prefix} ${symbol} ${formattedPrice}`;
  if (!snippet) return base;
  return `${base} · ${snippet}`;
}

export interface EmojiCategory {
  id: string;
  label: string;
  items: readonly string[];
}

export const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
  {
    id: 'symbols',
    label: 'Symbols & Flags',
    items: [
      '🏁',
      '✅',
      '❌',
      '✈️',
      '🚀',
      '🎯',
      '⚠️',
      '❓',
      '❗',
      '⭐',
      '🔥',
      '📍',
      '🔒',
      '⬆️',
      '⬇️',
      '➡️',
      '⬅️',
    ],
  },
  {
    id: 'gestures',
    label: 'Gestures & Smileys',
    items: ['👍', '👎', '👀', '💀', '🤡', '😎', '🤑', '😱'],
  },
  {
    id: 'finance',
    label: 'Currency & Finance',
    items: ['💰', '💵', '🪙', '📈', '📉', '💎', '🐻', '🐂'],
  },
] as const;

export const EMOJI_SIZE_PRESETS = [
  { label: 'S', size: 18 },
  { label: 'M', size: 24 },
  { label: 'L', size: 32 },
  { label: 'XL', size: 42 },
] as const;

export const RECENT_EMOJIS_STORAGE_KEY = 'vinnieview_recent_emojis_v1';
const MAX_RECENT_EMOJIS = 8;

export function loadRecentEmojis(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_EMOJIS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_RECENT_EMOJIS);
  } catch {
    return [];
  }
}

export function saveRecentEmoji(symbol: string): string[] {
  const clean = symbol.trim();
  if (!clean) return loadRecentEmojis();
  const next = [clean, ...loadRecentEmojis().filter((item) => item !== clean)].slice(
    0,
    MAX_RECENT_EMOJIS
  );
  if (typeof window !== 'undefined' && !isDemoMode()) {
    try {
      window.localStorage.setItem(RECENT_EMOJIS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export const FIBONACCI_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export function computeFibonacciLevels(startPrice: number, endPrice: number) {
  const diff = startPrice - endPrice;
  return FIBONACCI_LEVELS.map((ratio) => ({
    ratio,
    price: endPrice + diff * ratio,
  }));
}

export function formatMeasureElapsed(durationMs: number): string {
  const absMs = Math.max(0, Math.abs(durationMs));
  const totalMinutes = Math.round(absMs / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return remMinutes > 0 ? `${totalHours}h ${remMinutes}m` : `${totalHours}h`;
  }
  const totalDays = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (totalDays >= 7 || remHours === 0) {
    return `${totalDays}d`;
  }
  return `${totalDays}d ${remHours}h`;
}

export interface MeasureMetrics {
  priceDiff: number;
  pctChange: number;
  isUp: boolean;
  barCount: number;
  elapsedLabel: string;
  priceLineText: string;
  timeLineText: string;
}

function findNearestBarIndex(bars: KLineData[], timestamp: number): number | null {
  if (bars.length === 0) return null;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = bars[mid].timestamp;
    if (t === timestamp) return mid;
    if (t < timestamp) lo = mid + 1;
    else hi = mid - 1;
  }
  if (lo >= bars.length) return bars.length - 1;
  if (hi < 0) return 0;
  return Math.abs(bars[lo].timestamp - timestamp) < Math.abs(bars[hi].timestamp - timestamp)
    ? lo
    : hi;
}

export function computeMeasureMetrics(params: {
  startValue: number;
  endValue: number;
  startTimestamp?: number;
  endTimestamp?: number;
  startDataIndex?: number;
  endDataIndex?: number;
  bars?: KLineData[];
  pricePrecision?: number;
}): MeasureMetrics {
  const {
    startValue,
    endValue,
    startTimestamp,
    endTimestamp,
    startDataIndex,
    endDataIndex,
    bars = [],
    pricePrecision = 2,
  } = params;

  const priceDiff = endValue - startValue;
  const pctChange = startValue !== 0 ? (priceDiff / startValue) * 100 : 0;
  const isUp = priceDiff >= 0;

  let barCount = 0;
  if (typeof startDataIndex === 'number' && typeof endDataIndex === 'number') {
    barCount = Math.abs(Math.round(endDataIndex - startDataIndex));
  } else if (
    typeof startTimestamp === 'number' &&
    typeof endTimestamp === 'number' &&
    bars.length > 0
  ) {
    const i0 = findNearestBarIndex(bars, startTimestamp);
    const i1 = findNearestBarIndex(bars, endTimestamp);
    if (i0 !== null && i1 !== null) {
      barCount = Math.abs(i1 - i0);
    }
  }

  let elapsedMs = 0;
  if (typeof startTimestamp === 'number' && typeof endTimestamp === 'number') {
    elapsedMs = Math.abs(endTimestamp - startTimestamp);
  }
  const elapsedLabel = formatMeasureElapsed(elapsedMs);

  const sign = priceDiff >= 0 ? '+' : '-';
  const pctSign = pctChange >= 0 ? '+' : '';
  const priceLineText = `${sign}${formatPrice(Math.abs(priceDiff), pricePrecision)} (${pctSign}${pctChange.toFixed(2)}%)`;
  const barWord = barCount === 1 ? 'bar' : 'bars';
  const timeLineText = `${barCount} ${barWord}, ${elapsedLabel}`;

  return {
    priceDiff,
    pctChange,
    isUp,
    barCount,
    elapsedLabel,
    priceLineText,
    timeLineText,
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#2962ff';
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const SECONDARY_Y_AXIS_PILL_BG_BASE = '#131722';
export const LIVE_PRICE_OVERLAY_Z_LEVEL = 1e20;
export const LIVE_PRICE_TAG_BORDER_SIZE = 1.5;
export const LIVE_PRICE_TAG_BORDER_COLOR = 'rgba(255, 255, 255, 0.95)';

export interface SecondaryYAxisPillStyle {
  style: 'stroke_fill';
  color: string;
  size: number;
  weight: string;
  family: string;
  backgroundColor: string;
  borderColor: string;
  borderSize: number;
  borderRadius: number;
  paddingLeft: number;
  paddingRight: number;
  paddingTop: number;
  paddingBottom: number;
}

export interface LivePriceTagExtendData {
  interval?: TimeframeInterval;
  isStock?: boolean;
  tick?: number;
}

function normalizeSixDigitHex(hex: string, fallback = '#2962ff'): string {
  const trimmed = typeof hex === 'string' ? hex.trim() : '';
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

/**
 * Linearly blends `foregroundHex` over `backgroundHex` by `ratio` (0..1),
 * returning an opaque `#rrggbb` hex string so Y-axis pills cleanly mask
 * underlying axis tick numbers while maintaining a subtle color tint.
 */
export function blendHexColors(
  foregroundHex: string,
  backgroundHex: string,
  ratio: number
): string {
  const fg = normalizeSixDigitHex(foregroundHex);
  const bg = normalizeSixDigitHex(backgroundHex, SECONDARY_Y_AXIS_PILL_BG_BASE);
  const t = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;

  const fgR = parseInt(fg.slice(1, 3), 16);
  const fgG = parseInt(fg.slice(3, 5), 16);
  const fgB = parseInt(fg.slice(5, 7), 16);

  const bgR = parseInt(bg.slice(1, 3), 16);
  const bgG = parseInt(bg.slice(3, 5), 16);
  const bgB = parseInt(bg.slice(5, 7), 16);

  const r = Math.round(bgR + (fgR - bgR) * t);
  const g = Math.round(bgG + (fgG - bgG) * t);
  const b = Math.round(bgB + (fgB - bgB) * t);

  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Builds the demoted dark-themed outlined pill style used by all secondary
 * right Y-axis level badges (horizontal drawings, price/EMA alerts, and
 * Avg Entry) so the solid live current price tag remains the single primary
 * focal anchor on the price scale.
 */
export function buildSecondaryYAxisPillStyle(
  accentColor: string,
  options?: { hovered?: boolean; muted?: boolean }
): SecondaryYAxisPillStyle {
  const hovered = Boolean(options?.hovered);
  const muted = Boolean(options?.muted);
  const accent = normalizeSixDigitHex(accentColor, '#64748b');

  const backgroundColor = muted
    ? blendHexColors('#64748b', SECONDARY_Y_AXIS_PILL_BG_BASE, hovered ? 0.24 : 0.12)
    : blendHexColors(accent, SECONDARY_Y_AXIS_PILL_BG_BASE, hovered ? 0.3 : 0.18);

  const borderColor = muted
    ? hovered
      ? '#94a3b8'
      : '#475569'
    : hovered
      ? blendHexColors('#ffffff', accent, 0.22)
      : accent;

  const color = muted
    ? hovered
      ? '#f8fafc'
      : '#cbd5e1'
    : hovered
      ? '#ffffff'
      : blendHexColors('#ffffff', accent, 0.62);

  return {
    style: 'stroke_fill',
    color,
    size: 11,
    weight: hovered ? '700' : '600',
    family: 'JetBrains Mono, monospace',
    backgroundColor,
    borderColor,
    borderSize: 1,
    borderRadius: 2,
    paddingLeft: 5,
    paddingRight: 5,
    paddingTop: 3,
    paddingBottom: 3,
  };
}

/**
 * Builds the high-contrast dark-violet outlined pill style for ephemeral AI TA
 * levels on the right Y-axis, staying subordinate to the elevated solid live
 * current price tag while remaining crisp over busy price scales.
 */
export function buildAiTaYAxisPillStyle(options?: {
  hovered?: boolean;
}): SecondaryYAxisPillStyle {
  const hovered = Boolean(options?.hovered);
  return {
    style: 'stroke_fill',
    color: '#ffffff',
    size: 11,
    weight: '700',
    family: 'JetBrains Mono, monospace',
    backgroundColor: hovered ? AI_TA_LEVEL_HOVER_BG_COLOR : AI_TA_LEVEL_BG_COLOR,
    borderColor: hovered ? AI_TA_LEVEL_HOVER_BORDER_COLOR : AI_TA_LEVEL_COLOR,
    borderSize: 1.5,
    borderRadius: 3,
    paddingLeft: 5,
    paddingRight: 5,
    paddingTop: 3,
    paddingBottom: 3,
  };
}

export interface TransparentChartLabelStyle {
  color: string;
  size: number;
  weight: string;
  family: string;
  backgroundColor: string;
  borderColor: string;
  borderSize: number;
  borderRadius: number;
  paddingLeft: number;
  paddingRight: number;
  paddingTop: number;
  paddingBottom: number;
  style?: 'fill' | 'stroke_fill';
}

/**
 * Transparent chart-pane text style for horizontal line and ray labels so text
 * floats cleanly above the line without masking candles, Bollinger Bands, or grid lines.
 */
export function buildTransparentChartLabelStyle(
  lineColor: string,
  options?: { isPhoneViewport?: boolean }
): TransparentChartLabelStyle {
  return {
    color: lineColor,
    size: resolveOverlayChartLabelSize(options?.isPhoneViewport),
    weight: '600',
    family: 'Inter, system-ui, -apple-system, sans-serif',
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    borderSize: 0,
    borderRadius: 0,
    paddingLeft: 0,
    paddingRight: 0,
    paddingTop: 1,
    paddingBottom: 1,
  };
}

/**
 * Canvas-matched `#131722` knockout backdrop style for the read-only Avg Entry label
 * so crossing horizontal lines on compressed 1W/1M charts never obscure the text while
 * blending seamlessly into empty chart background space.
 */
export function buildAvgEntryChartLabelStyle(options?: {
  isPhoneViewport?: boolean;
}): TransparentChartLabelStyle {
  return {
    style: 'fill',
    color: '#fde68a',
    size: resolveOverlayChartLabelSize(options?.isPhoneViewport),
    weight: '700',
    family: 'JetBrains Mono, monospace',
    backgroundColor: AVG_ENTRY_LABEL_BACKDROP_COLOR,
    borderColor: 'transparent',
    borderSize: 0,
    borderRadius: 2,
    paddingLeft: 3,
    paddingRight: 3,
    paddingTop: 1,
    paddingBottom: 1,
  };
}

/**
 * Canvas-matched `#131722` knockout backdrop style for the live unrealized P&L suffix
 * rendered immediately to the right of the yellow Avg Entry label.
 */
export function buildAvgEntryPnlChartLabelStyle(
  color: string,
  options?: { isPhoneViewport?: boolean }
): TransparentChartLabelStyle {
  return {
    style: 'fill',
    color,
    size: resolveOverlayChartLabelSize(options?.isPhoneViewport),
    weight: '700',
    family: 'JetBrains Mono, monospace',
    backgroundColor: AVG_ENTRY_LABEL_BACKDROP_COLOR,
    borderColor: 'transparent',
    borderSize: 0,
    borderRadius: 2,
    paddingLeft: 3,
    paddingRight: 3,
    paddingTop: 1,
    paddingBottom: 1,
  };
}

/**
 * Chart-pane text style for ephemeral AI TA level labels: transparent at rest so
 * candles and indicators remain unobstructed, with a light translucent pill only on
 * hover when revealing the expanded AI note.
 */
export function buildAiTaChartLabelStyle(options?: {
  hovered?: boolean;
  isPhoneViewport?: boolean;
}): TransparentChartLabelStyle {
  const hovered = Boolean(options?.hovered);
  if (hovered) {
    return {
      style: 'stroke_fill',
      color: '#ffffff',
      size: 12,
      weight: '700',
      family: 'JetBrains Mono, monospace',
      backgroundColor: 'rgba(46, 16, 101, 0.78)',
      borderColor: AI_TA_LEVEL_COLOR,
      borderSize: 1,
      borderRadius: 4,
      paddingLeft: 6,
      paddingRight: 6,
      paddingTop: 2,
      paddingBottom: 2,
    };
  }
  return {
    style: 'fill',
    color: '#d8b4fe',
    size: resolveOverlayChartLabelSize(options?.isPhoneViewport),
    weight: '700',
    family: 'JetBrains Mono, monospace',
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    borderSize: 0,
    borderRadius: 0,
    paddingLeft: 0,
    paddingRight: 0,
    paddingTop: 1,
    paddingBottom: 1,
  };
}

export function resolveLivePriceDirectionColor(
  lastBar: { open: number; close: number },
  prevBar?: { close: number } | null,
  styles?: {
    upColor?: string;
    downColor?: string;
    noChangeColor?: string;
    compareRule?: string;
  }
): string {
  const upColor = styles?.upColor || '#089981';
  const downColor = styles?.downColor || '#f23645';
  const noChangeColor = styles?.noChangeColor || '#787b86';
  const compareRule = styles?.compareRule || 'current_open';
  const comparePrice =
    compareRule === 'current_open'
      ? lastBar.open
      : typeof prevBar?.close === 'number' && Number.isFinite(prevBar.close)
        ? prevBar.close
        : lastBar.close;

  if (lastBar.close > comparePrice) return upColor;
  if (lastBar.close < comparePrice) return downColor;
  return noChangeColor;
}

export interface LivePriceTagGeometry {
  top: number;
  bottom: number;
  bodyLeft: number;
  bodyRight: number;
  notchTipX: number;
  notchBaseX: number;
  notchHalfHeight: number;
  priceCenterY: number;
  countdownCenterY: number | null;
  textX: number;
  textAlign: 'left' | 'right';
  radius: number;
  borderSize: number;
  outerTop: number;
  outerBottom: number;
}

/**
 * Computes the unified geometry for the elevated live current price tag
 * (price row + optional candle countdown row + left-pointing notch) anchored
 * at the exact live `priceY` coordinate.
 */
export function computeLivePriceTagGeometry(params: {
  priceY: number;
  axisWidth: number;
  isFromZero: boolean;
  hasCountdown: boolean;
  borderSize?: number;
  notchSize?: number;
}): LivePriceTagGeometry {
  const { priceY, axisWidth, isFromZero, hasCountdown } = params;
  const borderSize =
    typeof params.borderSize === 'number' && Number.isFinite(params.borderSize)
      ? params.borderSize
      : LIVE_PRICE_TAG_BORDER_SIZE;
  const notchSize =
    typeof params.notchSize === 'number' && Number.isFinite(params.notchSize)
      ? params.notchSize
      : 5;

  // Matches CandleLastPriceLabelView vertical sizing (size 12 + padTop 4 + padBottom 4 = 20px;
  // optional countdown row size 10 + padTop 1 + padBottom 3 = 14px)
  const priceHalfSpan = 10;
  const countdownRowHeight = hasCountdown ? 14 : 0;
  const top = priceY - priceHalfSpan;
  const bottom = priceY + priceHalfSpan + countdownRowHeight;
  const safeAxisWidth = Math.max(44, Number.isFinite(axisWidth) ? axisWidth : 64);

  if (isFromZero) {
    const notchTipX = Math.max(0.75, borderSize / 2);
    const notchBaseX = notchTipX + notchSize;
    const bodyLeft = notchBaseX;
    const bodyRight = Math.max(bodyLeft + 24, safeAxisWidth - 1);
    return {
      top,
      bottom,
      bodyLeft,
      bodyRight,
      notchTipX,
      notchBaseX,
      notchHalfHeight: 4.5,
      priceCenterY: priceY,
      countdownCenterY: hasCountdown ? priceY + priceHalfSpan + 1 + 5 : null,
      textX: bodyLeft + 4,
      textAlign: 'left',
      radius: 3,
      borderSize,
      outerTop: top - borderSize,
      outerBottom: bottom + borderSize,
    };
  }

  const notchTipX = Math.max(24, safeAxisWidth - Math.max(0.75, borderSize / 2));
  const notchBaseX = notchTipX - notchSize;
  const bodyRight = notchBaseX;
  const bodyLeft = Math.min(bodyRight - 24, 1);
  return {
    top,
    bottom,
    bodyLeft,
    bodyRight,
    notchTipX,
    notchBaseX,
    notchHalfHeight: 4.5,
    priceCenterY: priceY,
    countdownCenterY: hasCountdown ? priceY + priceHalfSpan + 1 + 5 : null,
    textX: bodyRight - 4,
    textAlign: 'right',
    radius: 3,
    borderSize,
    outerTop: top - borderSize,
    outerBottom: bottom + borderSize,
  };
}

function resolveOverlayLineStyle(
  styles:
    | { line?: { color?: unknown; size?: unknown; style?: unknown; dashedValue?: unknown } }
    | null
    | undefined,
  defaultWidth = 1.5
): {
  lineColor: string;
  lineSize: number;
  lineStyle: 'solid' | 'dashed';
  dashedValue: number[];
} {
  const lineColor =
    typeof styles?.line?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(styles.line.color)
      ? styles.line.color
      : '#2962ff';
  const lineSize =
    typeof styles?.line?.size === 'number' && Number.isFinite(styles.line.size)
      ? styles.line.size
      : defaultWidth;
  const lineStyle: 'solid' | 'dashed' = styles?.line?.style === 'dashed' ? 'dashed' : 'solid';
  const rawDash = styles?.line?.dashedValue;
  const dashedValue =
    lineStyle === 'dashed'
      ? Array.isArray(rawDash) && rawDash.length >= 2
        ? rawDash.map((v) => Number(v) || 2)
        : [6, 4]
      : [0, 0];
  return { lineColor, lineSize, lineStyle, dashedValue };
}

interface VectorMarkerAttrs {
  x: number;
  y: number;
  symbol: string;
  size: number;
  onImageReady?: () => void;
}

interface VectorMarkerStyles {
  color?: string;
}

let overlaysRegistered = false;

export function registerCustomOverlays(): void {
  if (overlaysRegistered) return;
  overlaysRegistered = true;

  preloadChartMarkerImages();

  // Custom high-DPI vector SVG marker figure for crisp cross-platform chart annotations
  registerFigure<VectorMarkerAttrs | VectorMarkerAttrs[], VectorMarkerStyles>({
    name: 'vectorMarker',
    checkEventOn: (coordinate, rawAttrs) => {
      const items = Array.isArray(rawAttrs) ? rawAttrs : [rawAttrs];
      for (const item of items) {
        if (!item) continue;
        const drawSize = Math.max(14, item.size || DEFAULT_EMOJI_FONT_SIZE);
        const half = Math.max(12, drawSize / 2 + 5);
        if (
          coordinate.x >= item.x - half &&
          coordinate.x <= item.x + half &&
          coordinate.y >= item.y - half &&
          coordinate.y <= item.y + half
        ) {
          return true;
        }
      }
      return false;
    },
    draw: (ctx, rawAttrs, styles) => {
      const items = Array.isArray(rawAttrs) ? rawAttrs : [rawAttrs];
      for (const item of items) {
        if (!item) continue;
        const drawSize = Math.max(14, item.size || DEFAULT_EMOJI_FONT_SIZE);
        const half = drawSize / 2;
        const img = getChartMarkerCanvasImage(item.symbol, item.onImageReady);

        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = Math.max(3, Math.round(drawSize * 0.18));
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = Math.max(1, Math.round(drawSize * 0.05));

        if (img) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, item.x - half, item.y - half, drawSize, drawSize);
        } else if (!getChartMarkerIconDefinition(item.symbol)) {
          // Graceful fallback for any legacy/custom Unicode marker outside the vector set
          ctx.font = `${drawSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = styles?.color ?? DEFAULT_EMOJI_COLOR;
          ctx.fillText(item.symbol, item.x, item.y);
        }

        ctx.restore();
      }
    },
  });

  // 1. Custom 1-point Vector Icon / Emoji Marker overlay (preserves saved emojiMarker IDs)
  registerOverlay<EmojiMarkerExtendData>({
    name: 'emojiMarker',
    totalStep: 2,
    zLevel: EMOJI_MARKER_OVERLAY_Z_LEVEL,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, coordinates, overlay }) => {
      if (coordinates.length === 0) return [];
      const data = sanitizeEmojiExtendData(overlay.extendData) ?? {
        symbol: '🚀',
        fontSize: DEFAULT_EMOJI_FONT_SIZE,
        color: DEFAULT_EMOJI_COLOR,
      };
      const coord = coordinates[0];
      const overlayId = overlay.id;
      return [
        {
          type: 'vectorMarker',
          attrs: {
            x: coord.x,
            y: coord.y,
            symbol: data.symbol,
            size: data.fontSize,
            onImageReady: () => {
              try {
                chart.overrideOverlay({ id: overlayId });
              } catch {
                // Ignore if chart instance has already been disposed
              }
            },
          },
          styles: {
            color: data.color,
          },
        },
      ];
    },
  });

  // 2. Temporary TradingView-style Measuring Tape / Ruler overlay
  registerOverlay({
    name: 'measureTool',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates, bounding, overlay }) => {
      if (coordinates.length < 2) return [];
      const [c0, c1] = coordinates;
      const [p0, p1] = overlay.points;
      if (typeof p0?.value !== 'number' || typeof p1?.value !== 'number') {
        return [];
      }

      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const metrics = computeMeasureMetrics({
        startValue: p0.value,
        endValue: p1.value,
        startTimestamp: p0.timestamp,
        endTimestamp: p1.timestamp,
        startDataIndex: p0.dataIndex,
        endDataIndex: p1.dataIndex,
        bars: chart.getDataList(),
        pricePrecision: precision,
      });

      const accent = metrics.isUp ? '#089981' : '#f23645';
      const fill = metrics.isUp ? 'rgba(8, 153, 129, 0.16)' : 'rgba(242, 54, 69, 0.16)';

      const minX = Math.min(c0.x, c1.x);
      const maxX = Math.max(c0.x, c1.x);
      const minY = Math.min(c0.y, c1.y);
      const maxY = Math.max(c0.y, c1.y);
      const width = Math.max(1, maxX - minX);
      const height = Math.max(1, maxY - minY);
      const midX = (minX + maxX) / 2;
      const midY = (minY + maxY) / 2;

      // Measure badge dimensions and clamp cleanly inside chart bounds
      const maxChars = Math.max(metrics.priceLineText.length, metrics.timeLineText.length);
      const badgeW = Math.max(146, Math.round(maxChars * 6.8 + 20));
      const badgeH = 38;
      const desiredX = midX - badgeW / 2;
      const badgeX = Math.max(8, Math.min(bounding.width - badgeW - 8, desiredX));
      const desiredY = metrics.isUp ? minY - badgeH - 8 : maxY + 8;
      const badgeY = Math.max(8, Math.min(bounding.height - badgeH - 8, desiredY));
      const badgeCenterX = badgeX + badgeW / 2;

      return [
        // Translucent shaded region
        {
          type: 'rect',
          ignoreEvent: true,
          attrs: {
            x: minX,
            y: minY,
            width,
            height,
          },
          styles: {
            style: 'stroke_fill',
            color: fill,
            borderColor: accent,
            borderSize: 1,
            borderStyle: 'solid',
          },
        },
        // Dashed horizontal & vertical midpoint crosshairs
        {
          type: 'line',
          ignoreEvent: true,
          attrs: [
            {
              coordinates: [
                { x: minX, y: midY },
                { x: maxX, y: midY },
              ],
            },
            {
              coordinates: [
                { x: midX, y: minY },
                { x: midX, y: maxY },
              ],
            },
          ],
          styles: {
            style: 'dashed',
            dashedValue: [4, 4],
            color: accent,
            size: 1,
          },
        },
        // Label badge background
        {
          type: 'rect',
          ignoreEvent: true,
          attrs: {
            x: badgeX,
            y: badgeY,
            width: badgeW,
            height: badgeH,
          },
          styles: {
            style: 'fill',
            color: accent,
            borderRadius: 4,
          },
        },
        // Label line 1: Price delta & percentage
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: badgeCenterX,
            y: badgeY + 12,
            text: metrics.priceLineText,
            align: 'center',
            baseline: 'middle',
          },
          styles: {
            color: '#ffffff',
            size: 11,
            weight: '600',
            family: 'JetBrains Mono, monospace',
            backgroundColor: 'transparent',
            borderSize: 0,
          },
        },
        // Label line 2: Bar count & elapsed time
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: badgeCenterX,
            y: badgeY + 26,
            text: metrics.timeLineText,
            align: 'center',
            baseline: 'middle',
          },
          styles: {
            color: 'rgba(255, 255, 255, 0.92)',
            size: 10,
            weight: '500',
            family: 'JetBrains Mono, monospace',
            backgroundColor: 'transparent',
            borderSize: 0,
          },
        },
      ];
    },
  });

  // 3. TradingView-polished Fibonacci Retracement (overrides built-in fibonacciLine)
  registerOverlay({
    name: 'fibonacciLine',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates, bounding, overlay }) => {
      if (coordinates.length < 2) return [];
      const [c0, c1] = coordinates;
      const [p0, p1] = overlay.points;
      if (typeof p0?.value !== 'number' || typeof p1?.value !== 'number') {
        return [];
      }

      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const { lineColor, lineSize, lineStyle, dashedValue } = resolveOverlayLineStyle(
        overlay.styles,
        1.5
      );

      const startX = Math.min(c0.x, c1.x);
      const endX = Math.max(c0.x, c1.x);
      const spanWidth = Math.max(40, endX - startX);
      const drawEndX = Math.min(bounding.width, startX + spanWidth);

      const yDiff = c0.y - c1.y;
      const levels = computeFibonacciLevels(p0.value, p1.value);

      const zoneRects: Array<{ x: number; y: number; width: number; height: number }> = [];
      const levelLines: Array<{ coordinates: Array<{ x: number; y: number }> }> = [];
      const levelTexts: Array<{
        x: number;
        y: number;
        text: string;
        align: CanvasTextAlign;
        baseline: CanvasTextBaseline;
      }> = [];

      const levelYs = levels.map((lvl) => c1.y + yDiff * lvl.ratio);

      for (let i = 0; i < levels.length; i++) {
        const lvl = levels[i];
        const y = levelYs[i];

        levelLines.push({
          coordinates: [
            { x: startX, y },
            { x: drawEndX, y },
          ],
        });

        levelTexts.push({
          x: startX + 6,
          y: y - 2,
          text: `${lvl.ratio} (${formatPrice(lvl.price, precision)})`,
          align: 'left',
          baseline: 'bottom',
        });

        if (i < levels.length - 1 && i % 2 === 0) {
          const yNext = levelYs[i + 1];
          zoneRects.push({
            x: startX,
            y: Math.min(y, yNext),
            width: Math.max(1, drawEndX - startX),
            height: Math.max(1, Math.abs(yNext - y)),
          });
        }
      }

      return [
        // Subtle alternating translucent TradingView zone fills
        {
          type: 'rect',
          ignoreEvent: true,
          attrs: zoneRects,
          styles: {
            style: 'fill',
            color: hexToRgba(lineColor, 0.08),
          },
        },
        // Dashed diagonal anchor trendline connecting points A & B
        {
          type: 'line',
          ignoreEvent: true,
          attrs: {
            coordinates: [c0, c1],
          },
          styles: {
            style: 'dashed',
            dashedValue: [4, 4],
            color: hexToRgba(lineColor, 0.55),
            size: 1,
          },
        },
        // Main Fibonacci horizontal retracement levels (clickable & draggable)
        {
          type: 'line',
          attrs: levelLines,
          styles: {
            style: lineStyle,
            dashedValue,
            color: lineColor,
            size: lineSize,
          },
        },
        // Crisp TradingView ratio + exact price labels
        {
          type: 'text',
          ignoreEvent: true,
          attrs: levelTexts,
          styles: {
            color: lineColor,
            size: 11,
            weight: '500',
            family: 'JetBrains Mono, monospace',
            backgroundColor: 'rgba(19, 23, 34, 0.72)',
            borderColor: 'transparent',
            borderSize: 0,
            borderRadius: 2,
            paddingLeft: 4,
            paddingRight: 4,
            paddingTop: 1,
            paddingBottom: 1,
          },
        },
      ];
    },
  });

  // 4. Shaded Rectangle / Zone Box overlay
  registerOverlay({
    name: 'rectBox',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const [c0, c1] = coordinates;
      const { lineColor, lineSize, lineStyle, dashedValue } = resolveOverlayLineStyle(
        overlay.styles,
        1.5
      );

      const minX = Math.min(c0.x, c1.x);
      const minY = Math.min(c0.y, c1.y);
      const width = Math.max(1, Math.abs(c1.x - c0.x));
      const height = Math.max(1, Math.abs(c1.y - c0.y));

      return [
        {
          type: 'rect',
          attrs: {
            x: minX,
            y: minY,
            width,
            height,
          },
          styles: {
            style: 'stroke_fill',
            color: hexToRgba(lineColor, 0.16),
            borderColor: lineColor,
            borderSize: lineSize,
            borderStyle: lineStyle,
            borderDashedValue: dashedValue,
          },
        },
      ];
    },
  });

  // 5. Persistent TradingView-style Price Range overlay
  registerOverlay({
    name: 'priceRange',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates, bounding, overlay }) => {
      if (coordinates.length < 2) return [];
      const [c0, c1] = coordinates;
      const [p0, p1] = overlay.points;
      if (typeof p0?.value !== 'number' || typeof p1?.value !== 'number') {
        return [];
      }

      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const metrics = computeMeasureMetrics({
        startValue: p0.value,
        endValue: p1.value,
        startTimestamp: p0.timestamp,
        endTimestamp: p1.timestamp,
        startDataIndex: p0.dataIndex,
        endDataIndex: p1.dataIndex,
        bars: chart.getDataList(),
        pricePrecision: precision,
      });

      const {
        lineColor: customColor,
        lineSize,
        lineStyle,
        dashedValue,
      } = resolveOverlayLineStyle(overlay.styles, 1.5);
      const accent =
        customColor.toLowerCase() === '#2962ff'
          ? metrics.isUp
            ? '#089981'
            : '#f23645'
          : customColor;

      const minX = Math.min(c0.x, c1.x);
      const maxX = Math.max(c0.x, c1.x);
      const minY = Math.min(c0.y, c1.y);
      const maxY = Math.max(c0.y, c1.y);
      const width = Math.max(2, maxX - minX);
      const height = Math.max(2, maxY - minY);
      const midX = (minX + maxX) / 2;

      const labelText = metrics.priceLineText;
      const badgeW = Math.max(128, Math.round(labelText.length * 6.8 + 18));
      const badgeH = 22;
      const badgeX = Math.max(8, Math.min(bounding.width - badgeW - 8, midX - badgeW / 2));
      const desiredY = metrics.isUp ? minY - badgeH - 6 : maxY + 6;
      const badgeY = Math.max(8, Math.min(bounding.height - badgeH - 8, desiredY));

      return [
        {
          type: 'rect',
          attrs: {
            x: minX,
            y: minY,
            width,
            height,
          },
          styles: {
            style: 'stroke_fill',
            color: hexToRgba(accent, 0.14),
            borderColor: accent,
            borderSize: lineSize,
            borderStyle: lineStyle,
            borderDashedValue: dashedValue,
          },
        },
        {
          type: 'line',
          ignoreEvent: true,
          attrs: {
            coordinates: [
              { x: midX, y: minY },
              { x: midX, y: maxY },
            ],
          },
          styles: {
            style: 'dashed',
            dashedValue: [4, 4],
            color: accent,
            size: 1,
          },
        },
        {
          type: 'rect',
          ignoreEvent: true,
          attrs: {
            x: badgeX,
            y: badgeY,
            width: badgeW,
            height: badgeH,
          },
          styles: {
            style: 'fill',
            color: accent,
            borderRadius: 3,
          },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: badgeX + badgeW / 2,
            y: badgeY + badgeH / 2,
            text: labelText,
            align: 'center',
            baseline: 'middle',
          },
          styles: {
            color: '#ffffff',
            size: 11,
            weight: '600',
            family: 'JetBrains Mono, monospace',
            backgroundColor: 'transparent',
            borderSize: 0,
          },
        },
      ];
    },
  });

  // 6. TradingView-style Info Line overlay (segment + price/percent/bars/angle readout)
  registerOverlay({
    name: 'infoLine',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates, bounding, overlay }) => {
      if (coordinates.length < 2) return [];
      const [c0, c1] = coordinates;
      const [p0, p1] = overlay.points;
      if (typeof p0?.value !== 'number' || typeof p1?.value !== 'number') {
        return [];
      }

      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const { lineColor, lineSize, lineStyle, dashedValue } = resolveOverlayLineStyle(
        overlay.styles,
        2
      );

      const metrics = computeMeasureMetrics({
        startValue: p0.value,
        endValue: p1.value,
        startTimestamp: p0.timestamp,
        endTimestamp: p1.timestamp,
        startDataIndex: p0.dataIndex,
        endDataIndex: p1.dataIndex,
        bars: chart.getDataList(),
        pricePrecision: precision,
      });

      const dx = c1.x - c0.x;
      const dy = -(c1.y - c0.y);
      const angleDeg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
      const line1 = metrics.priceLineText;
      const line2 = `${metrics.timeLineText} · ${angleDeg}°`;

      const maxChars = Math.max(line1.length, line2.length);
      const badgeW = Math.max(150, Math.round(maxChars * 6.5 + 18));
      const badgeH = 36;
      const midX = (c0.x + c1.x) / 2;
      const midY = (c0.y + c1.y) / 2;
      const badgeX = Math.max(8, Math.min(bounding.width - badgeW - 8, midX - badgeW / 2));
      const desiredY = midY - badgeH - 10;
      const badgeY = Math.max(8, Math.min(bounding.height - badgeH - 8, desiredY));
      const badgeCenterX = badgeX + badgeW / 2;

      return [
        // Main clickable/draggable segment
        {
          type: 'line',
          attrs: {
            coordinates: [c0, c1],
          },
          styles: {
            style: lineStyle,
            dashedValue,
            color: lineColor,
            size: lineSize,
          },
        },
        // Compact info card background
        {
          type: 'rect',
          ignoreEvent: true,
          attrs: {
            x: badgeX,
            y: badgeY,
            width: badgeW,
            height: badgeH,
          },
          styles: {
            style: 'stroke_fill',
            color: 'rgba(19, 23, 34, 0.92)',
            borderColor: lineColor,
            borderSize: 1,
            borderRadius: 4,
          },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: badgeCenterX,
            y: badgeY + 11,
            text: line1,
            align: 'center',
            baseline: 'middle',
          },
          styles: {
            color: metrics.isUp ? '#089981' : '#f23645',
            size: 11,
            weight: '600',
            family: 'JetBrains Mono, monospace',
            backgroundColor: 'transparent',
            borderSize: 0,
          },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: badgeCenterX,
            y: badgeY + 25,
            text: line2,
            align: 'center',
            baseline: 'middle',
          },
          styles: {
            color: '#d1d4dc',
            size: 10,
            weight: '500',
            family: 'JetBrains Mono, monospace',
            backgroundColor: 'transparent',
            borderSize: 0,
          },
        },
      ];
    },
  });

  // 7. TradingView-style Crossline overlay (1-point full horizontal + vertical intersection)
  registerOverlay({
    name: 'crossline',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding, overlay }) => {
      if (coordinates.length === 0) return [];
      const c0 = coordinates[0];
      const { lineColor, lineSize, lineStyle, dashedValue } = resolveOverlayLineStyle(
        overlay.styles,
        2
      );

      return [
        {
          type: 'line',
          attrs: [
            {
              coordinates: [
                { x: 0, y: c0.y },
                { x: bounding.width, y: c0.y },
              ],
            },
            {
              coordinates: [
                { x: c0.x, y: 0 },
                { x: c0.x, y: bounding.height },
              ],
            },
          ],
          styles: {
            style: lineStyle,
            dashedValue,
            color: lineColor,
            size: lineSize,
          },
        },
      ];
    },
  });

  // 8. Interactive TradingView-style Text Note overlay (overrides built-in simpleAnnotation so text is clickable, draggable, and double-clickable)
  registerOverlay({
    name: 'simpleAnnotation',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length === 0) return [];
      const c0 = coordinates[0];
      const { lineColor } = resolveOverlayLineStyle(overlay.styles, 1.5);
      const rawText = typeof overlay.extendData === 'string' ? overlay.extendData.trim() : '';
      const displayText = rawText.length > 0 ? rawText : 'Text...';
      const isPlaceholder = rawText.length === 0;

      return [
        {
          type: 'text',
          attrs: {
            x: c0.x,
            y: c0.y,
            text: displayText,
            align: 'left',
            baseline: 'middle',
          },
          styles: {
            color: isPlaceholder ? '#868993' : '#ffffff',
            size: 12,
            weight: '500',
            family: 'Inter, system-ui, -apple-system, sans-serif',
            backgroundColor: 'rgba(11, 14, 17, 0.92)',
            borderColor: isPlaceholder ? '#2a2e39' : lineColor,
            borderSize: 1,
            borderRadius: 4,
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 5,
            paddingBottom: 5,
          },
        },
      ];
    },
  });

  // 9. TradingView-style Horizontal Line with always-visible color-matched Y-axis price pill + optional inline label
  registerOverlay({
    name: 'horizontalStraightLine',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, coordinates, bounding, overlay, yAxis }) => {
      if (coordinates.length === 0) return [];
      const c0 = coordinates[0];
      const { lineColor, lineSize, lineStyle, dashedValue } = resolveOverlayLineStyle(
        overlay.styles,
        2
      );
      const figures: Array<Record<string, unknown>> = [
        {
          type: 'line',
          attrs: {
            coordinates: [
              { x: 0, y: c0.y },
              { x: bounding.width, y: c0.y },
            ],
          },
          styles: {
            style: lineStyle,
            dashedValue,
            color: lineColor,
            size: lineSize,
          },
        },
      ];

      const labelText = resolveHorizontalLineLabel(overlay.extendData);
      if (labelText) {
        const resolveOverlayValueY = (value: number | undefined): number | null => {
          if (typeof value !== 'number' || !Number.isFinite(value)) return null;
          if (yAxis?.convertToPixel) {
            const px = yAxis.convertToPixel(value);
            return Number.isFinite(px) ? px : null;
          }
          const converted = chart.convertToPixel([{ value }], { paneId: 'candle_pane' });
          const pt = Array.isArray(converted) ? converted[0] : converted;
          return typeof pt?.y === 'number' && Number.isFinite(pt.y) ? pt.y : null;
        };

        const peerOverlays = chart.getOverlays?.({ paneId: 'candle_pane' }) ?? [];
        const lineCandidates: HorizontalLineLabelCandidate[] = [];
        const leftZoneObstacles: LeftEdgeDrawingLabelObstacle[] = [];
        const precision = chart.getSymbol()?.pricePrecision ?? 2;
        let includedSelf = false;

        for (const ov of peerOverlays) {
          if (!ov || ov.visible === false) continue;
          if (ov.name === 'horizontalStraightLine') {
            const lbl = ov.id === overlay.id ? labelText : resolveHorizontalLineLabel(ov.extendData);
            if (!lbl) continue;
            const isSelf = ov.id === overlay.id;
            const ovY = isSelf ? c0.y : resolveOverlayValueY(ov.points?.[0]?.value);
            if (ovY === null) continue;
            if (isSelf) includedSelf = true;
            lineCandidates.push({ id: ov.id, y: ovY, text: lbl });
            continue;
          }
          if (ov.name === 'avgEntryLine') {
            const avgData = ov.extendData as AvgEntryOverlayData | undefined;
            if (avgData?.hideInlineLabel) continue;
            const ovVal = ov.points?.[0]?.value;
            const ovY = resolveOverlayValueY(ovVal);
            if (ovY !== null && typeof ovVal === 'number' && ovVal > 0) {
              const avgLayout = computeAvgEntryLabelLayout({
                paneWidth: bounding.width,
                avgBuyPrice: ovVal,
                currentPrice: resolveAvgEntryLivePrice(chart, avgData),
                totalQuantity: avgData?.totalQuantity,
                currency: avgData?.currency || 'USD',
                precision,
              });
              leftZoneObstacles.push({
                id: ov.id,
                x: avgLayout.baseX,
                y: ovY,
                width: avgLayout.totalWidth,
              });
            }
          }
        }
        if (!includedSelf) {
          lineCandidates.push({ id: overlay.id, y: c0.y, text: labelText });
        }

        const layout = resolveHorizontalStraightLineLabelLayout(overlay.id, lineCandidates, {
          paneHeight: bounding.height,
          leftZoneObstacles,
          leftZoneWidthPx: ALERT_LABEL_LEFT_ZONE_WIDTH_PX,
          leftMarginPx: HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX,
        });

        if (layout.show) {
          figures.push({
            type: 'text',
            attrs: {
              x: layout.x,
              y: layout.y,
              text: labelText,
              align: layout.align,
              baseline: layout.baseline,
            },
            styles: buildTransparentChartLabelStyle(lineColor) as unknown as Record<string, unknown>,
          });
        }
      }

      return figures as never;
    },
    createYAxisFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
      if (coordinates.length === 0) return [];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val)) return [];
      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const { lineColor } = resolveOverlayLineStyle(overlay.styles, 2);
      const isFromZero = yAxis?.isFromZero() ?? true;
      const x = isFromZero ? 0 : bounding.width;
      const align = isFromZero ? 'left' : 'right';
      const pillY = resolveChartYAxisPillY({
        chart,
        yAxis,
        overlay,
        rawY: coordinates[0].y,
        paneHeight: bounding.height,
      });

      return [
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x,
            y: pillY,
            text: formatPrice(val, precision),
            align,
            baseline: 'middle',
          },
          styles: buildSecondaryYAxisPillStyle(lineColor),
        },
      ];
    },
  });

  // 10. TradingView-style Horizontal Ray with always-visible color-matched Y-axis price pill + optional inline label
  registerOverlay({
    name: 'horizontalRayLine',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, bounding, overlay }) => {
      if (coordinates.length === 0) return [];
      const c0 = coordinates[0];
      const extendsRight = !coordinates[1] || coordinates[0].x <= coordinates[1].x;
      const endPoint = { x: extendsRight ? bounding.width : 0, y: c0.y };
      const { lineColor, lineSize, lineStyle, dashedValue } = resolveOverlayLineStyle(
        overlay.styles,
        2
      );

      const figures: Array<Record<string, unknown>> = [
        {
          type: 'line',
          attrs: {
            coordinates: [c0, endPoint],
          },
          styles: {
            style: lineStyle,
            dashedValue,
            color: lineColor,
            size: lineSize,
          },
        },
      ];

      const labelText = resolveHorizontalLineLabel(overlay.extendData);
      if (labelText) {
        const labelX = extendsRight
          ? Math.max(8, Math.min(bounding.width - 12, c0.x + 8))
          : Math.max(12, Math.min(bounding.width - 8, c0.x - 8));
        figures.push({
          type: 'text',
          attrs: {
            x: labelX,
            y: c0.y - 6,
            text: labelText,
            align: extendsRight ? 'left' : 'right',
            baseline: 'bottom',
          },
          styles: buildTransparentChartLabelStyle(lineColor) as unknown as Record<string, unknown>,
        });
      }

      return figures as never;
    },
    createYAxisFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
      if (coordinates.length === 0) return [];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val)) return [];
      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const { lineColor } = resolveOverlayLineStyle(overlay.styles, 2);
      const isFromZero = yAxis?.isFromZero() ?? true;
      const x = isFromZero ? 0 : bounding.width;
      const align = isFromZero ? 'left' : 'right';
      const pillY = resolveChartYAxisPillY({
        chart,
        yAxis,
        overlay,
        rawY: coordinates[0].y,
        paneHeight: bounding.height,
      });

      return [
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x,
            y: pillY,
            text: formatPrice(val, precision),
            align,
            baseline: 'middle',
          },
          styles: buildSecondaryYAxisPillStyle(lineColor),
        },
      ];
    },
    performEventPressedMove: ({ points, performPoint }) => {
      if (points[0]) points[0].value = performPoint.value;
      if (points[1]) points[1].value = performPoint.value;
    },
    performEventMoveForDrawing: ({ currentStep, points, performPoint }) => {
      if (currentStep === 2 && points[0]) {
        points[0].value = performPoint.value;
      }
    },
  });

  // 11. TradingView-style Visual Price Alert Horizontal Dashed Line + Inline Badge + Y-Axis Pill
  registerOverlay<PriceAlertOverlayData>({
    name: 'priceAlertLine',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, coordinates, bounding, overlay, yAxis }) => {
      if (coordinates.length === 0) return [];
      const c0 = coordinates[0];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return [];

      const rawData = overlay.extendData as PriceAlertOverlayData | undefined;
      const isEma = rawData?.alertType === 'ema';
      const isHovered = rawData?.hovered === true;
      const alertData: PriceAlertOverlayData = {
        alertId: rawData?.alertId ?? '',
        alertType: isEma ? 'ema' : 'price',
        condition:
          rawData?.condition === 'above' ||
          rawData?.condition === 'below' ||
          rawData?.condition === 'cross' ||
          rawData?.condition === 'crosses_above' ||
          rawData?.condition === 'crosses_below' ||
          rawData?.condition === 'within_pct'
            ? rawData.condition
            : isEma
              ? 'crosses_above'
              : 'above',
        active: rawData?.active !== false,
        triggered: rawData?.triggered === true,
        hovered: isHovered,
        emaPeriod: rawData?.emaPeriod,
        emaTimeframe: rawData?.emaTimeframe,
        emaTriggerOn: rawData?.emaTriggerOn,
        withinPct: rawData?.withinPct,
        chartInterval: rawData?.chartInterval,
        note: typeof rawData?.note === 'string' ? rawData.note : undefined,
      };

      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const isActive = alertData.active;
      const accentColor = isActive ? (isEma ? '#38bdf8' : '#f59e0b') : '#64748b';
      const textColor = isActive ? (isEma ? '#bae6fd' : '#fde68a') : '#cbd5e1';
      const badgeText = formatChartAlertBadgeText(alertData, val, precision);
      const drawBadgeBelow = c0.y < 26;

      // Collect visible alert lines and left-side user drawing/text labels on the current scale
      const paneId = overlay.paneId || 'candle_pane';
      const alertCandidates: AlertLabelLayoutCandidate[] = [];
      const drawingLabels: LeftEdgeDrawingLabelObstacle[] = [];
      let includedSelf = false;
      const paneOverlays = chart.getOverlays?.({ paneId }) ?? [];

      const resolveOverlayPointX = (
        pt: { timestamp?: number; dataIndex?: number; value?: number } | undefined
      ): number | null => {
        if (!pt || typeof chart.convertToPixel !== 'function') return null;
        if (typeof pt.timestamp !== 'number' && typeof pt.dataIndex !== 'number') return null;
        const converted = chart.convertToPixel(pt, { paneId });
        const coord = Array.isArray(converted) ? converted[0] : converted;
        return typeof coord?.x === 'number' && Number.isFinite(coord.x) ? coord.x : null;
      };

      const resolveOverlayValueY = (value: unknown): number | null => {
        if (typeof value !== 'number' || !Number.isFinite(value)) return null;
        const px = yAxis?.convertToPixel ? yAxis.convertToPixel(value) : null;
        return typeof px === 'number' && Number.isFinite(px) ? px : null;
      };

      for (const ov of paneOverlays) {
        if (!ov || ov.visible === false) continue;

        if (ov.name === 'priceAlertLine') {
          const ovVal = ov.points?.[0]?.value;
          if (typeof ovVal !== 'number' || !Number.isFinite(ovVal) || ovVal <= 0) continue;
          const isSelf = ov.id === overlay.id;
          const ovY = isSelf ? c0.y : resolveOverlayValueY(ovVal);
          if (ovY === null) continue;
          if (isSelf) includedSelf = true;
          const ovData = ov.extendData as PriceAlertOverlayData | undefined;
          alertCandidates.push({
            id: ov.id,
            y: ovY,
            hovered: isSelf ? isHovered : ovData?.hovered === true,
          });
          continue;
        }

        if (ov.name === 'horizontalStraightLine') {
          const labelText = resolveHorizontalLineLabel(ov.extendData);
          if (!labelText) continue;
          const p0 = ov.points?.[0];
          const ovY = resolveOverlayValueY(p0?.value);
          if (ovY === null) continue;
          drawingLabels.push({
            id: ov.id,
            x: HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX,
            y: ovY,
            width: estimateChartLabelWidth(labelText, { charWidthPx: 6.4 }),
          });
          continue;
        }

        if (ov.name === 'horizontalRayLine') {
          const labelText = resolveHorizontalLineLabel(ov.extendData);
          if (!labelText) continue;
          const p0 = ov.points?.[0];
          const ovY = resolveOverlayValueY(p0?.value);
          if (ovY === null) continue;
          const rawX0 = resolveOverlayPointX(p0);
          const rawX1 = resolveOverlayPointX(ov.points?.[1]);
          const extendsRight = rawX0 === null || rawX1 === null || rawX0 <= rawX1;
          const labelWidth = estimateChartLabelWidth(labelText, { charWidthPx: 6.4 });
          const labelX =
            rawX0 === null
              ? 8
              : extendsRight
                ? Math.max(8, Math.min(bounding.width - 12, rawX0 + 8))
                : Math.max(12, Math.min(bounding.width - 8, rawX0 - 8)) - labelWidth;
          drawingLabels.push({ id: ov.id, x: labelX, y: ovY, width: labelWidth });
          continue;
        }

        if (ov.name === 'simpleAnnotation') {
          const p0 = ov.points?.[0];
          const ovY = resolveOverlayValueY(p0?.value);
          const ovX = resolveOverlayPointX(p0);
          if (ovY !== null && ovX !== null) {
            const annText = resolveHorizontalLineLabel(ov.extendData);
            drawingLabels.push({
              id: ov.id,
              x: ovX,
              y: ovY,
              width: annText ? estimateChartLabelWidth(annText, { charWidthPx: 6.4 }) : 90,
            });
          }
          continue;
        }

        if (ov.name === 'fibonacciLine') {
          const p0 = ov.points?.[0];
          const p1 = ov.points?.[1];
          if (
            typeof p0?.value === 'number' &&
            Number.isFinite(p0.value) &&
            typeof p1?.value === 'number' &&
            Number.isFinite(p1.value)
          ) {
            const x0 = resolveOverlayPointX(p0);
            const x1 = resolveOverlayPointX(p1);
            if (x0 !== null && x1 !== null) {
              const leftX = Math.min(x0, x1) + 4;
              if (leftX >= -120 && leftX <= ALERT_LABEL_LEFT_ZONE_WIDTH_PX) {
                for (const level of computeFibonacciLevels(p0.value, p1.value)) {
                  const lvlY = resolveOverlayValueY(level.price);
                  if (lvlY !== null) {
                    drawingLabels.push({
                      id: `${ov.id}_${level.ratio}`,
                      x: leftX,
                      y: lvlY,
                      width: 96,
                    });
                  }
                }
              }
            }
          }
          continue;
        }

        if (ov.name === 'avgEntryLine') {
          const avgData = ov.extendData as AvgEntryOverlayData | undefined;
          if (avgData?.hideInlineLabel) continue;
          const ovVal = ov.points?.[0]?.value;
          const ovY = resolveOverlayValueY(ovVal);
          if (ovY !== null && typeof ovVal === 'number' && ovVal > 0) {
            const avgLayout = computeAvgEntryLabelLayout({
              paneWidth: bounding.width,
              avgBuyPrice: ovVal,
              currentPrice: resolveAvgEntryLivePrice(chart, avgData),
              totalQuantity: avgData?.totalQuantity,
              currency: avgData?.currency || 'USD',
              precision,
            });
            drawingLabels.push({
              id: ov.id,
              x: avgLayout.baseX,
              y: ovY,
              width: avgLayout.totalWidth,
            });
          }
          continue;
        }

        // Ephemeral AI TA levels have lower priority than alerts and stagger around alerts,
        // so alerts must never treat aiTaLevelLine as an obstacle (preventing mutual suppression).
        if (ov.name === 'aiTaLevelLine') {
          continue;
        }

        // Generic fallback for any other labeled drawing/box overlay near the left edge
        const genericLabel = resolveHorizontalLineLabel(ov.extendData);
        if (genericLabel && Array.isArray(ov.points) && ov.points.length > 0) {
          let minX: number | null = null;
          let labelY: number | null = null;
          for (const pt of ov.points) {
            const ptY = resolveOverlayValueY(pt?.value);
            const ptX = resolveOverlayPointX(pt);
            if (ptY !== null && (labelY === null || ptY < labelY)) {
              labelY = ptY;
            }
            if (ptX !== null && (minX === null || ptX < minX)) {
              minX = ptX;
            }
          }
          if (labelY !== null) {
            drawingLabels.push({
              id: ov.id,
              x: minX !== null ? Math.max(0, minX) : 12,
              y: labelY,
              width: estimateChartLabelWidth(genericLabel, { charWidthPx: 6.4 }),
            });
          }
        }
      }
      if (!includedSelf) {
        alertCandidates.push({ id: overlay.id, y: c0.y, hovered: isHovered });
      }

      const showLabel = shouldShowAlertOverlayLabel(overlay.id, alertCandidates, {
        minVerticalGapPx: ALERT_LABEL_MIN_VERTICAL_GAP_PX,
        paneHeight: bounding.height,
        drawingLabels,
        leftZoneWidthPx: ALERT_LABEL_LEFT_ZONE_WIDTH_PX,
        targetWidth: estimateChartLabelWidth(badgeText, { extraPaddingPx: 14 }),
      });

      const figures: Array<{
        type: string;
        attrs: Record<string, unknown>;
        styles: Record<string, unknown>;
      }> = [
        {
          type: 'line',
          attrs: {
            coordinates: [
              { x: 0, y: c0.y },
              { x: bounding.width, y: c0.y },
            ],
          },
          styles: {
            style: 'dashed',
            dashedValue: isActive ? (isEma ? [4, 3] : [6, 4]) : [3, 4],
            color: accentColor,
            size: isHovered ? (isActive ? 2 : 1.5) : isActive ? 1.5 : 1,
          },
        },
      ];

      if (showLabel) {
        figures.push({
          type: 'text',
          attrs: {
            x: ALERT_LABEL_LEFT_MARGIN_PX,
            y: drawBadgeBelow ? c0.y + 4 : c0.y - 4,
            text: badgeText,
            align: 'left',
            baseline: drawBadgeBelow ? 'top' : 'bottom',
          },
          styles: {
            color: isHovered ? '#ffffff' : textColor,
            size: 11,
            weight: '600',
            family: 'JetBrains Mono, monospace',
            backgroundColor: isHovered
              ? 'rgba(19, 23, 34, 0.96)'
              : isActive
                ? 'rgba(19, 23, 34, 0.88)'
                : 'rgba(19, 23, 34, 0.82)',
            borderColor: isHovered
              ? accentColor
              : hexToRgba(accentColor, isActive ? 0.55 : 0.45),
            borderSize: isHovered ? 1.5 : 1,
            borderRadius: 4,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
          },
        });
      }

      return figures;
    },
    createYAxisFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
      if (coordinates.length === 0) return [];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return [];

      const rawData = overlay.extendData as PriceAlertOverlayData | undefined;
      const isEma = rawData?.alertType === 'ema';
      const isActive = rawData?.active !== false;
      const isHovered = Boolean(rawData?.hovered);
      const accentColor = isActive ? (isEma ? '#0ea5e9' : '#f59e0b') : '#64748b';
      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const isFromZero = yAxis?.isFromZero() ?? true;
      const x = isFromZero ? 0 : bounding.width;
      const align = isFromZero ? 'left' : 'right';
      const pillY = resolveChartYAxisPillY({
        chart,
        yAxis,
        overlay,
        rawY: coordinates[0].y,
        paneHeight: bounding.height,
      });

      return [
        {
          type: 'text',
          // Allow hover enter/leave on the Y-axis pill to reveal colliding alert labels
          // without intercepting Y-axis price-scale drag or click interactions.
          ignoreEvent: [
            'onClick',
            'onDoubleClick',
            'onRightClick',
            'onPressedMoveStart',
            'onPressedMoving',
            'onPressedMoveEnd',
            'onSelected',
            'onDeselected',
            'onMouseMove',
          ],
          attrs: {
            x,
            y: pillY,
            text: formatPrice(val, precision),
            align,
            baseline: 'middle',
          },
          styles: buildSecondaryYAxisPillStyle(accentColor, {
            hovered: isHovered,
            muted: !isActive,
          }),
        },
      ];
    },
    performEventPressedMove: ({ points, performPoint }) => {
      if (
        points[0] &&
        typeof performPoint.value === 'number' &&
        Number.isFinite(performPoint.value) &&
        performPoint.value > 0
      ) {
        points[0].value = performPoint.value;
      }
    },
  });

  // 12. Read-only Portfolio Average Entry Price Dashed Horizontal Line + Inline Label + Y-Axis Pill
  registerOverlay<AvgEntryOverlayData>({
    name: 'avgEntryLine',
    totalStep: 2,
    lock: true,
    zLevel: AVG_ENTRY_OVERLAY_Z_LEVEL,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, coordinates, bounding, overlay, yAxis }) => {
      if (coordinates.length === 0) return [];
      const c0 = coordinates[0];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return [];

      const data = overlay.extendData as AvgEntryOverlayData | undefined;
      const lineFigure = {
        type: 'line',
        ignoreEvent: true,
        attrs: {
          coordinates: [
            { x: 0, y: c0.y },
            { x: bounding.width, y: c0.y },
          ],
        },
        styles: {
          style: 'dashed',
          dashedValue: [5, 4],
          color: '#f59e0b',
          size: 1.25,
        },
      };

      if (data?.hideInlineLabel) {
        return [lineFigure];
      }

      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const livePrice = resolveAvgEntryLivePrice(chart, data);
      const layout = computeAvgEntryLabelLayout({
        paneWidth: bounding.width,
        avgBuyPrice: val,
        currentPrice: livePrice,
        totalQuantity: data?.totalQuantity,
        currency: data?.currency || 'USD',
        precision,
      });
      const paneId = overlay.paneId || 'candle_pane';
      const peerLineYs = collectAvgEntryPeerLineYs(chart, yAxis, paneId, overlay.id);
      const vertical = resolveAvgEntryVerticalPlacement({
        lineY: c0.y,
        peerLineYs,
        paneHeight: bounding.height,
      });
      const labelY = vertical.y;
      const labelBaseline = vertical.baseline;

      const figures: Array<{
        type: string;
        ignoreEvent: boolean;
        attrs: Record<string, unknown>;
        styles: Record<string, unknown>;
      }> = [
        lineFigure,
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: layout.baseX,
            y: labelY,
            text: layout.baseText,
            align: 'left',
            baseline: labelBaseline,
          },
          styles: buildAvgEntryChartLabelStyle() as unknown as Record<string, unknown>,
        },
      ];

      if (layout.pnl && layout.pnlX !== null) {
        figures.push({
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: layout.pnlX,
            y: labelY,
            text: layout.pnl.text,
            align: 'left',
            baseline: labelBaseline,
          },
          styles: buildAvgEntryPnlChartLabelStyle(
            layout.pnl.color
          ) as unknown as Record<string, unknown>,
        });
      }

      return figures;
    },
    createYAxisFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
      if (coordinates.length === 0) return [];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return [];

      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const isFromZero = yAxis?.isFromZero() ?? true;
      const x = isFromZero ? 0 : bounding.width;
      const align = isFromZero ? 'left' : 'right';
      const pillY = resolveChartYAxisPillY({
        chart,
        yAxis,
        overlay,
        rawY: coordinates[0].y,
        paneHeight: bounding.height,
      });

      return [
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x,
            y: pillY,
            text: formatPrice(val, precision),
            align,
            baseline: 'middle',
          },
          styles: buildSecondaryYAxisPillStyle('#f59e0b'),
        },
      ];
    },
  });

  // 12b. Ephemeral Read-only AI Technical Analysis Level (Violet dotted line + left AI tag + Y-axis pill)
  registerOverlay<AiTaLevelOverlayData>({
    name: 'aiTaLevelLine',
    totalStep: 2,
    lock: true,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, coordinates, bounding, overlay, yAxis }) => {
      if (coordinates.length === 0) return [];
      const c0 = coordinates[0];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return [];

      const rawData = overlay.extendData as AiTaLevelOverlayData | undefined;
      const timeframe: KeyFactsTimeframe = rawData?.timeframe === '1W' ? '1W' : '1D';
      const levelType: AiTaLevelType =
        rawData?.type === 'resistance' || rawData?.type === 'support' || rawData?.type === 'target'
          ? rawData.type
          : 'support';
      const isHovered = Boolean(rawData?.hovered);
      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const restingBadgeText = formatAiTaLevelBadgeText({
        timeframe,
        type: levelType,
        price: val,
        precision,
        currencySymbol: rawData?.currencySymbol ?? '$',
        note: rawData?.note,
        hovered: false,
      });
      const badgeText = isHovered
        ? formatAiTaLevelBadgeText({
            timeframe,
            type: levelType,
            price: val,
            precision,
            currencySymbol: rawData?.currencySymbol ?? '$',
            note: rawData?.note,
            hovered: true,
          })
        : restingBadgeText;

      const paneId = overlay.paneId || 'candle_pane';
      const resolveOverlayValueY = (value: number | undefined): number | null => {
        if (typeof value !== 'number' || !Number.isFinite(value)) return null;
        if (yAxis?.convertToPixel) {
          const px = yAxis.convertToPixel(value);
          return Number.isFinite(px) ? px : null;
        }
        const converted = chart.convertToPixel([{ value }], { paneId });
        const pt = Array.isArray(converted) ? converted[0] : converted;
        return typeof pt?.y === 'number' && Number.isFinite(pt.y) ? pt.y : null;
      };
      const resolveOverlayPointX = (
        pt: { timestamp?: number; dataIndex?: number; value?: number } | undefined
      ): number | null => {
        if (!pt || typeof chart.convertToPixel !== 'function') return null;
        if (typeof pt.timestamp !== 'number' && typeof pt.dataIndex !== 'number') return null;
        const converted = chart.convertToPixel(pt, { paneId });
        const coord = Array.isArray(converted) ? converted[0] : converted;
        return typeof coord?.x === 'number' && Number.isFinite(coord.x) ? coord.x : null;
      };

      const peerOverlays = chart.getOverlays?.({ paneId }) ?? [];
      const aiCandidates: AiTaLevelLabelCandidate[] = [];
      const obstacleRects: ChartLabelRect[] = [];
      const hLineCandidates: HorizontalLineLabelCandidate[] = [];
      const avgEntryObstacles: LeftEdgeDrawingLabelObstacle[] = [];
      const alertDrawingObstacles: LeftEdgeDrawingLabelObstacle[] = [];
      const alertPeers: Array<{ id: string; y: number; hovered: boolean; text: string }> = [];
      let includedSelf = false;

      for (const ov of peerOverlays) {
        if (!ov || ov.visible === false) continue;

        if (ov.name === 'aiTaLevelLine') {
          const ovVal = ov.points?.[0]?.value;
          if (typeof ovVal !== 'number' || !Number.isFinite(ovVal) || ovVal <= 0) continue;
          const isSelf = ov.id === overlay.id;
          const ovY = isSelf ? c0.y : resolveOverlayValueY(ovVal);
          if (ovY === null) continue;
          if (isSelf) includedSelf = true;
          const ovData = ov.extendData as AiTaLevelOverlayData | undefined;
          const ovTf: KeyFactsTimeframe = ovData?.timeframe === '1W' ? '1W' : '1D';
          const ovType: AiTaLevelType =
            ovData?.type === 'resistance' ||
            ovData?.type === 'support' ||
            ovData?.type === 'target'
              ? ovData.type
              : 'support';
          const ovRestText = isSelf
            ? restingBadgeText
            : formatAiTaLevelBadgeText({
                timeframe: ovTf,
                type: ovType,
                price: ovVal,
                precision,
                currencySymbol: ovData?.currencySymbol ?? '$',
                note: ovData?.note,
                hovered: false,
              });
          aiCandidates.push({
            id: ov.id,
            y: ovY,
            type: isSelf ? levelType : ovType,
            text: ovRestText,
            hovered: isSelf ? isHovered : ovData?.hovered === true,
          });
          continue;
        }

        if (ov.name === 'avgEntryLine') {
          const avgData = ov.extendData as AvgEntryOverlayData | undefined;
          if (avgData?.hideInlineLabel) continue;
          const ovVal = ov.points?.[0]?.value;
          const ovY = resolveOverlayValueY(ovVal);
          if (ovY !== null && typeof ovVal === 'number' && ovVal > 0) {
            const avgLayout = computeAvgEntryLabelLayout({
              paneWidth: bounding.width,
              avgBuyPrice: ovVal,
              currentPrice: resolveAvgEntryLivePrice(chart, avgData),
              totalQuantity: avgData?.totalQuantity,
              currency: avgData?.currency || 'USD',
              precision,
            });
            avgEntryObstacles.push({
              id: ov.id,
              x: avgLayout.baseX,
              y: ovY,
              width: avgLayout.totalWidth,
            });
            alertDrawingObstacles.push({
              id: ov.id,
              x: avgLayout.baseX,
              y: ovY,
              width: avgLayout.totalWidth,
            });
            const avgPeerYs = collectAvgEntryPeerLineYs(chart, yAxis, paneId, ov.id);
            const avgVertical = resolveAvgEntryVerticalPlacement({
              lineY: ovY,
              peerLineYs: avgPeerYs,
              paneHeight: bounding.height,
            });
            obstacleRects.push(
              buildLineLabelRect({
                x: avgLayout.baseX,
                lineY: ovY,
                width: avgLayout.totalWidth,
                height: AI_TA_LABEL_HEIGHT_PX,
                lineOffsetPx: 4,
                align: 'left',
                baseline: avgVertical.baseline,
              })
            );
          }
          continue;
        }

        if (ov.name === 'horizontalStraightLine') {
          const lbl = resolveHorizontalLineLabel(ov.extendData);
          if (!lbl) continue;
          const ovY = resolveOverlayValueY(ov.points?.[0]?.value);
          if (ovY !== null) {
            const width = estimateChartLabelWidth(lbl, { charWidthPx: 6.4 });
            hLineCandidates.push({ id: ov.id, y: ovY, text: lbl, width });
            alertDrawingObstacles.push({
              id: ov.id,
              x: HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX,
              y: ovY,
              width,
            });
          }
          continue;
        }

        if (ov.name === 'horizontalRayLine') {
          const lbl = resolveHorizontalLineLabel(ov.extendData);
          if (!lbl) continue;
          const p0 = ov.points?.[0];
          const ovY = resolveOverlayValueY(p0?.value);
          if (ovY !== null) {
            const rawX0 = resolveOverlayPointX(p0);
            const rawX1 = resolveOverlayPointX(ov.points?.[1]);
            const extendsRight = rawX0 === null || rawX1 === null || rawX0 <= rawX1;
            const width = estimateChartLabelWidth(lbl, { charWidthPx: 6.4 });
            const labelX =
              rawX0 === null
                ? 8
                : extendsRight
                  ? Math.max(8, Math.min(bounding.width - 12, rawX0 + 8))
                  : Math.max(12, Math.min(bounding.width - 8, rawX0 - 8));
            const leftX = extendsRight ? labelX : labelX - width;
            alertDrawingObstacles.push({ id: ov.id, x: leftX, y: ovY, width });
            obstacleRects.push(
              buildLineLabelRect({
                x: labelX,
                lineY: ovY,
                width,
                height: HORIZONTAL_LINE_LABEL_HEIGHT_PX,
                lineOffsetPx: 6,
                align: extendsRight ? 'left' : 'right',
                baseline: 'bottom',
              })
            );
          }
          continue;
        }

        if (ov.name === 'priceAlertLine') {
          const ovVal = ov.points?.[0]?.value;
          const ovY = resolveOverlayValueY(ovVal);
          if (ovY !== null && typeof ovVal === 'number' && ovVal > 0) {
            const ovData = (ov.extendData ?? {}) as PriceAlertOverlayData;
            const alertText = formatChartAlertBadgeText(
              {
                alertType: ovData.alertType === 'ema' ? 'ema' : 'price',
                condition: ovData.condition ?? 'above',
                active: ovData.active !== false,
                triggered: ovData.triggered === true,
                emaPeriod: ovData.emaPeriod,
                emaTimeframe: ovData.emaTimeframe,
                emaTriggerOn: ovData.emaTriggerOn,
                withinPct: ovData.withinPct,
                chartInterval: ovData.chartInterval,
                note: typeof ovData.note === 'string' ? ovData.note : undefined,
              },
              ovVal,
              precision
            );
            alertPeers.push({
              id: ov.id,
              y: ovY,
              hovered: ovData.hovered === true,
              text: alertText,
            });
          }
          continue;
        }
      }

      // Add only actually rendered horizontalStraightLine labels at their resolved slots
      for (const hCand of hLineCandidates) {
        const hLayout = resolveHorizontalStraightLineLabelLayout(hCand.id, hLineCandidates, {
          paneHeight: bounding.height,
          leftZoneObstacles: avgEntryObstacles,
          leftZoneWidthPx: ALERT_LABEL_LEFT_ZONE_WIDTH_PX,
          leftMarginPx: HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX,
        });
        if (hLayout.show) {
          obstacleRects.push(
            buildLineLabelRect({
              x: hLayout.x,
              lineY: hCand.y,
              width: hCand.width ?? estimateChartLabelWidth(hCand.text ?? '', { charWidthPx: 6.4 }),
              height: HORIZONTAL_LINE_LABEL_HEIGHT_PX,
              lineOffsetPx: HORIZONTAL_LINE_LABEL_LINE_OFFSET_PX,
              align: 'left',
              baseline: hLayout.baseline,
            })
          );
        }
      }

      // Add only actually rendered priceAlertLine labels so hidden alerts never act as phantom blockers
      if (alertPeers.length > 0) {
        const alertCandidatesForCheck: AlertLabelLayoutCandidate[] = alertPeers.map((a) => ({
          id: a.id,
          y: a.y,
          hovered: a.hovered,
        }));
        for (const alertPeer of alertPeers) {
          const alertWidth = estimateChartLabelWidth(alertPeer.text, { extraPaddingPx: 14 });
          const alertVisible = shouldShowAlertOverlayLabel(alertPeer.id, alertCandidatesForCheck, {
            minVerticalGapPx: ALERT_LABEL_MIN_VERTICAL_GAP_PX,
            paneHeight: bounding.height,
            drawingLabels: alertDrawingObstacles,
            leftZoneWidthPx: ALERT_LABEL_LEFT_ZONE_WIDTH_PX,
            targetWidth: alertWidth,
          });
          if (alertVisible) {
            obstacleRects.push(
              buildLineLabelRect({
                x: ALERT_LABEL_LEFT_MARGIN_PX,
                lineY: alertPeer.y,
                width: alertWidth,
                height: 18,
                lineOffsetPx: 4,
                align: 'left',
              })
            );
          }
        }
      }

      if (!includedSelf) {
        aiCandidates.push({
          id: overlay.id,
          y: c0.y,
          type: levelType,
          text: restingBadgeText,
          hovered: isHovered,
        });
      }

      const labelLayout = resolveAiTaLevelLabelLayout(overlay.id, aiCandidates, {
        paneWidth: bounding.width,
        paneHeight: bounding.height,
        obstacles: obstacleRects,
        leftMarginPx: AI_TA_LABEL_LEFT_MARGIN_PX,
        staggerGapPx: AI_TA_LABEL_STAGGER_GAP_PX,
        maxRightRatio: AI_TA_LABEL_MAX_RIGHT_RATIO,
      });

      const nonBlockingEvents: Array<
        | 'onClick'
        | 'onDoubleClick'
        | 'onRightClick'
        | 'onPressedMoveStart'
        | 'onPressedMoving'
        | 'onPressedMoveEnd'
        | 'onSelected'
        | 'onDeselected'
      > = [
        'onClick',
        'onDoubleClick',
        'onRightClick',
        'onPressedMoveStart',
        'onPressedMoving',
        'onPressedMoveEnd',
        'onSelected',
        'onDeselected',
      ];

      const figures: Array<{
        type: string;
        ignoreEvent?: typeof nonBlockingEvents;
        attrs: Record<string, unknown>;
        styles: Record<string, unknown>;
      }> = [
        {
          type: 'line',
          ignoreEvent: nonBlockingEvents,
          attrs: {
            coordinates: [
              { x: 0, y: c0.y },
              { x: bounding.width, y: c0.y },
            ],
          },
          styles: {
            style: 'dashed',
            dashedValue: AI_TA_LEVEL_DASHED_VALUE,
            color: isHovered ? 'rgba(192, 132, 252, 1)' : 'rgba(192, 132, 252, 0.95)',
            size: isHovered ? AI_TA_LEVEL_HOVER_LINE_WIDTH : AI_TA_LEVEL_LINE_WIDTH,
          },
        },
      ];

      if (labelLayout.show) {
        figures.push({
          type: 'text',
          ignoreEvent: nonBlockingEvents,
          attrs: {
            x: labelLayout.x,
            y: labelLayout.y,
            text: badgeText,
            align: labelLayout.align,
            baseline: labelLayout.baseline,
          },
          styles: buildAiTaChartLabelStyle({ hovered: isHovered }) as unknown as Record<
            string,
            unknown
          >,
        });
      }

      return figures;
    },
    createYAxisFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
      if (coordinates.length === 0) return [];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return [];

      const rawData = overlay.extendData as AiTaLevelOverlayData | undefined;
      const isHovered = Boolean(rawData?.hovered);
      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const isFromZero = yAxis?.isFromZero() ?? true;
      const x = isFromZero ? 0 : bounding.width;
      const align = isFromZero ? 'left' : 'right';
      const pillY = resolveChartYAxisPillY({
        chart,
        yAxis,
        overlay,
        rawY: coordinates[0].y,
        paneHeight: bounding.height,
      });

      return [
        {
          type: 'text',
          ignoreEvent: [
            'onClick',
            'onDoubleClick',
            'onRightClick',
            'onPressedMoveStart',
            'onPressedMoving',
            'onPressedMoveEnd',
            'onSelected',
            'onDeselected',
            'onMouseMove',
          ],
          attrs: {
            x,
            y: pillY,
            text: formatPrice(val, precision),
            align,
            baseline: 'middle',
          },
          styles: buildAiTaYAxisPillStyle({ hovered: isHovered }),
        },
      ];
    },
  });

  interface LivePriceTagBadgeAttrs {
    priceY: number;
    axisWidth: number;
    isFromZero: boolean;
    priceText: string;
    countdownText: string;
    fillColor: string;
    borderColor: string;
    borderSize: number;
  }

  // Custom high-contrast solid live price tag with unified crisp white border & left-pointing notch
  registerFigure<LivePriceTagBadgeAttrs | LivePriceTagBadgeAttrs[]>({
    name: 'livePriceTagBadge',
    checkEventOn: () => false,
    draw: (ctx, rawAttrs) => {
      const items = Array.isArray(rawAttrs) ? rawAttrs : [rawAttrs];
      for (const item of items) {
        if (!item || !Number.isFinite(item.priceY)) continue;

        const hasCountdown = item.countdownText.length > 0;
        const geom = computeLivePriceTagGeometry({
          priceY: item.priceY,
          axisWidth: item.axisWidth,
          isFromZero: item.isFromZero,
          hasCountdown,
          borderSize: item.borderSize,
        });

        const {
          top,
          bottom,
          bodyLeft,
          bodyRight,
          notchTipX,
          notchBaseX,
          notchHalfHeight,
          priceCenterY,
          countdownCenterY,
          textX,
          textAlign,
          radius,
          borderSize,
        } = geom;

        ctx.save();
        ctx.beginPath();

        if (item.isFromZero) {
          // Right-side Y-axis: left-pointing notch at (notchTipX, priceCenterY) facing live price line
          const notchTopY = Math.max(top + 1, priceCenterY - notchHalfHeight);
          const notchBottomY = Math.min(bottom - 1, priceCenterY + notchHalfHeight);
          const r = Math.min(radius, (bottom - top) / 2, (bodyRight - bodyLeft) / 2);

          ctx.moveTo(notchTipX, priceCenterY);
          ctx.lineTo(notchBaseX, notchTopY);
          ctx.lineTo(bodyLeft, top + 1.5);
          ctx.quadraticCurveTo(bodyLeft, top, bodyLeft + 1.5, top);
          ctx.lineTo(bodyRight - r, top);
          ctx.quadraticCurveTo(bodyRight, top, bodyRight, top + r);
          ctx.lineTo(bodyRight, bottom - r);
          ctx.quadraticCurveTo(bodyRight, bottom, bodyRight - r, bottom);
          ctx.lineTo(bodyLeft + 1.5, bottom);
          ctx.quadraticCurveTo(bodyLeft, bottom, bodyLeft, bottom - 1.5);
          ctx.lineTo(notchBaseX, notchBottomY);
          ctx.closePath();
        } else {
          // Left-side Y-axis mirror: right-pointing notch facing the live price line
          const notchTopY = Math.max(top + 1, priceCenterY - notchHalfHeight);
          const notchBottomY = Math.min(bottom - 1, priceCenterY + notchHalfHeight);
          const r = Math.min(radius, (bottom - top) / 2, (bodyRight - bodyLeft) / 2);

          ctx.moveTo(notchTipX, priceCenterY);
          ctx.lineTo(notchBaseX, notchBottomY);
          ctx.lineTo(bodyRight, bottom - 1.5);
          ctx.quadraticCurveTo(bodyRight, bottom, bodyRight - 1.5, bottom);
          ctx.lineTo(bodyLeft + r, bottom);
          ctx.quadraticCurveTo(bodyLeft, bottom, bodyLeft, bottom - r);
          ctx.lineTo(bodyLeft, top + r);
          ctx.quadraticCurveTo(bodyLeft, top, bodyLeft + r, top);
          ctx.lineTo(bodyRight - 1.5, top);
          ctx.quadraticCurveTo(bodyRight, top, bodyRight, top + 1.5);
          ctx.lineTo(notchBaseX, notchTopY);
          ctx.closePath();
        }

        // Subtle elevation shadow so the live price badge stands cleanly off crowded scales
        ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 1;
        ctx.fillStyle = item.fillColor;
        ctx.fill();

        // Crisp 1.5px high-contrast border around the entire unified pill + notch
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.lineWidth = borderSize;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = item.borderColor;
        ctx.stroke();

        // Prominent bold white live price text
        ctx.textAlign = textAlign;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 12px "JetBrains Mono", monospace';
        ctx.fillText(item.priceText, textX, priceCenterY + 0.5);

        // Cohesive candle countdown directly below inside the same solid pill
        if (hasCountdown && countdownCenterY !== null) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.fillText(item.countdownText, textX, countdownCenterY + 0.5);
        }

        ctx.restore();
      }
    },
  });

  // 13. Non-interactive top-z-order Live Current Price Tag (always renders above drawings/alerts/Avg Entry)
  registerOverlay<LivePriceTagExtendData>({
    name: 'livePriceTag',
    totalStep: 2,
    lock: true,
    zLevel: LIVE_PRICE_OVERLAY_Z_LEVEL,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: () => [],
    createYAxisFigures: ({ chart, bounding, yAxis, overlay }) => {
      const styles = chart.getStyles();
      const priceMark = styles?.candle?.priceMark;
      const lastStyles = priceMark?.last;
      if (priceMark?.show === false || lastStyles?.show === false || lastStyles?.text?.show === false) {
        return [];
      }

      const dataList = chart.getDataList();
      if (!Array.isArray(dataList) || dataList.length === 0) return [];
      const lastBar = dataList[dataList.length - 1];
      if (!lastBar || typeof lastBar.close !== 'number' || !Number.isFinite(lastBar.close)) {
        return [];
      }
      const prevBar = dataList.length >= 2 ? dataList[dataList.length - 2] : null;

      const priceY = yAxis?.convertToNicePixel
        ? yAxis.convertToNicePixel(lastBar.close)
        : yAxis?.convertToPixel
          ? yAxis.convertToPixel(lastBar.close)
          : Number.NaN;
      if (!Number.isFinite(priceY)) return [];

      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const yAxisType = (styles?.yAxis as { type?: string } | undefined)?.type;
      let priceText = formatPrice(lastBar.close, precision);
      if (yAxisType === 'percentage' && yAxis) {
        const yAxisLike = yAxis as unknown as {
          getRange?: () => unknown;
          valueToRealValue?: (value: number, opts?: { range?: unknown }) => number;
          realValueToDisplayValue?: (value: number, opts?: { range?: unknown }) => number;
          displayValueToText?: (value: number, precision?: number) => string;
        };
        if (
          yAxisLike.getRange &&
          yAxisLike.valueToRealValue &&
          yAxisLike.realValueToDisplayValue &&
          yAxisLike.displayValueToText
        ) {
          const range = yAxisLike.getRange();
          const realVal = yAxisLike.valueToRealValue(lastBar.close, { range });
          const dispVal = yAxisLike.realValueToDisplayValue(realVal, { range });
          const formatted = yAxisLike.displayValueToText(dispVal, precision);
          if (typeof formatted === 'string' && formatted.length > 0) {
            priceText = formatted;
          }
        }
      }

      const extendData = (overlay.extendData ?? {}) as LivePriceTagExtendData;
      const ticker = chart.getSymbol()?.ticker ?? '';
      const isStock =
        typeof extendData.isStock === 'boolean' ? extendData.isStock : isStockSymbol(ticker);
      const interval =
        extendData.interval ?? periodToTimeframeInterval(chart.getPeriod?.());
      const countdownText = computeCandleCloseCountdown(
        lastBar.timestamp,
        interval,
        Date.now(),
        isStock
      );

      const fillColor = resolveLivePriceDirectionColor(lastBar, prevBar, {
        upColor: lastStyles?.upColor,
        downColor: lastStyles?.downColor,
        noChangeColor: lastStyles?.noChangeColor,
        compareRule: (lastStyles as { compareRule?: string } | undefined)?.compareRule,
      });

      return [
        {
          type: 'livePriceTagBadge',
          ignoreEvent: true,
          attrs: {
            priceY,
            axisWidth: bounding.width,
            isFromZero: yAxis?.isFromZero() ?? true,
            priceText,
            countdownText,
            fillColor,
            borderColor: LIVE_PRICE_TAG_BORDER_COLOR,
            borderSize: LIVE_PRICE_TAG_BORDER_SIZE,
          },
        },
      ];
    },
  });

  // 14. Canvas-rendered Buy/Sell Trade Execution Markers at zLevel 20 (strictly below Avg Entry zLevel 100)
  registerFigure({
    name: 'tradeExecutionMarkerBadge',
    checkEventOn: () => false,
    draw: (ctx, attrs) => {
      const items = (
        Array.isArray(attrs) ? attrs : [attrs]
      ) as TradeExecutionMarkerBadgeAttrs[];

      for (const item of items) {
        if (
          !item ||
          !Number.isFinite(item.anchorX) ||
          !Number.isFinite(item.anchorY) ||
          !Number.isFinite(item.badgeX) ||
          !Number.isFinite(item.badgeY)
        ) {
          continue;
        }

        const fill = item.isBuy ? '#089981' : '#f23645';

        ctx.save();

        // 1. Exact fill price anchor dot (4px radius with #131722 ring)
        ctx.beginPath();
        ctx.arc(item.anchorX, item.anchorY, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = '#131722';
        ctx.stroke();

        // 2. Compact rounded ▲ B / ▼ S execution badge centered at (badgeX, badgeY)
        const badgeW = 24;
        const badgeH = 15;
        const radius = 3;
        const left = Math.round(item.badgeX - badgeW / 2) + 0.5;
        const top = Math.round(item.badgeY - badgeH / 2) + 0.5;

        ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 1;

        ctx.beginPath();
        ctx.moveTo(left + radius, top);
        ctx.lineTo(left + badgeW - radius, top);
        ctx.quadraticCurveTo(left + badgeW, top, left + badgeW, top + radius);
        ctx.lineTo(left + badgeW, top + badgeH - radius);
        ctx.quadraticCurveTo(left + badgeW, top + badgeH, left + badgeW - radius, top + badgeH);
        ctx.lineTo(left + radius, top + badgeH);
        ctx.quadraticCurveTo(left, top + badgeH, left, top + badgeH - radius);
        ctx.lineTo(left, top + radius);
        ctx.quadraticCurveTo(left, top, left + radius, top);
        ctx.closePath();

        ctx.fillStyle = fill;
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#131722';
        ctx.stroke();

        // Crisp directional triangle + B/S letter
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const centerY = top + badgeH / 2 + 0.5;
        ctx.font = '700 7px "JetBrains Mono", monospace';
        ctx.fillText(item.isBuy ? '▲' : '▼', left + 7.5, centerY);
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.fillText(item.isBuy ? 'B' : 'S', left + 16.5, centerY);

        ctx.restore();
      }
    },
  });

  registerOverlay<TradeExecutionMarkersOverlayData>({
    name: 'tradeExecutionMarkers',
    totalStep: 2,
    lock: true,
    zLevel: TRADE_MARKER_OVERLAY_Z_LEVEL,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, bounding, overlay, xAxis, yAxis }) => {
      const data = overlay.extendData as TradeExecutionMarkersOverlayData | undefined;
      const items = data?.items;
      if (!Array.isArray(items) || items.length === 0) return [];
      const paneId = overlay.paneId || 'candle_pane';

      return buildTradeExecutionMarkerFigures({
        items,
        paneWidth: bounding.width,
        paneHeight: bounding.height,
        resolvePixel: (item) => {
          let x: number | null = null;
          let y: number | null = null;

          if (xAxis && typeof (xAxis as { convertToPixel?: (v: number) => number }).convertToPixel === 'function') {
            const px = (xAxis as { convertToPixel: (v: number) => number }).convertToPixel(item.dataIndex);
            if (typeof px === 'number' && Number.isFinite(px)) x = px;
          }
          if (yAxis && typeof yAxis.convertToPixel === 'function') {
            const py = yAxis.convertToPixel(item.price);
            if (typeof py === 'number' && Number.isFinite(py)) y = py;
          }
          if (x === null || y === null) {
            const converted = chart.convertToPixel(
              [{ dataIndex: item.dataIndex, value: item.price }],
              { paneId }
            );
            const pt = Array.isArray(converted) ? converted[0] : converted;
            if (x === null && typeof pt?.x === 'number' && Number.isFinite(pt.x)) x = pt.x;
            if (y === null && typeof pt?.y === 'number' && Number.isFinite(pt.y)) y = pt.y;
          }
          if (x === null || y === null) return null;
          return { x, y };
        },
      });
    },
  });
}

