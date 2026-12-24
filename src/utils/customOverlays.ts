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
import { DEFAULT_EMOJI_COLOR, DEFAULT_EMOJI_FONT_SIZE, sanitizeEmojiExtendData } from './storage';
import { periodToTimeframeInterval, resolveChartYAxisPillY } from './yAxisPillLayout';

export interface AvgEntryOverlayData {
  avgBuyPrice: number;
  totalQuantity: number;
  currency: string;
  symbol: string;
}

/**
 * Computes a left-aligned X coordinate for the `Avg Entry` inline chart badge,
 * anchored left-of-center (~26% of pane width) away from right-side live candles
 * and price-axis badges, and clamped cleanly inside narrow viewports.
 */
export function computeAvgEntryBadgeX(paneWidth: number, labelText: string): number {
  const MIN_LEFT_MARGIN = 12;
  const RIGHT_MARGIN = 12;
  if (!Number.isFinite(paneWidth) || paneWidth <= 0) return MIN_LEFT_MARGIN;
  // 11px JetBrains Mono (~6.8px/char) + 6px left/right padding + 2px border
  const estimatedBadgeWidth = Math.ceil(labelText.length * 6.8) + 14;
  const preferredX = Math.round(paneWidth * 0.26);
  const maxAllowedX = Math.max(
    MIN_LEFT_MARGIN,
    Math.floor(paneWidth - estimatedBadgeWidth - RIGHT_MARGIN)
  );
  return Math.min(Math.max(MIN_LEFT_MARGIN, preferredX), maxAllowedX);
}

export const ALERT_LABEL_LEFT_MARGIN_PX = 12;
export const ALERT_LABEL_MIN_VERTICAL_GAP_PX = 20;
export const ALERT_LABEL_LEFT_ZONE_WIDTH_PX = 180;

export interface AlertLabelLayoutCandidate {
  id: string;
  y: number;
  hovered?: boolean;
}

export interface LeftEdgeDrawingLabelObstacle {
  id?: string;
  x: number;
  y: number;
}

/**
 * Determines whether a visible alert line's on-chart text label should render:
 * - Always shows the label when the alert is hovered (line or Y-axis pill),
 *   revealing the full text cleanly on top.
 * - Hides the label when any other visible on-screen alert line is within
 *   `minVerticalGapPx` (default 20px) vertically on the current Y-axis scale,
 *   OR when any visible user drawing/text overlay label sits near the left edge
 *   (within `leftZoneWidthPx`, default 180px) and within `minVerticalGapPx` vertically,
 *   keeping the horizontal dashed line and right Y-axis price pill intact.
 */
export function shouldShowAlertOverlayLabel(
  targetId: string,
  candidates: readonly AlertLabelLayoutCandidate[],
  options: {
    minVerticalGapPx?: number;
    paneHeight?: number;
    drawingLabels?: readonly LeftEdgeDrawingLabelObstacle[];
    leftZoneWidthPx?: number;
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
      if (obstacle.x < -120 || obstacle.x > leftZoneWidth) continue;
      if (Math.abs(obstacle.y - target.y) < minGap) {
        return false;
      }
    }
  }

  return true;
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
    createPointFigures: ({ coordinates, bounding, overlay }) => {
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
        const anchorX = Math.max(12, Math.min(bounding.width - 12, c0.x));
        const alignRight = anchorX > bounding.width * 0.7;
        figures.push({
          type: 'text',
          attrs: {
            x: anchorX,
            y: c0.y - 6,
            text: labelText,
            align: alignRight ? 'right' : 'left',
            baseline: 'bottom',
          },
          styles: {
            color: lineColor,
            size: 11,
            weight: '600',
            family: 'Inter, system-ui, -apple-system, sans-serif',
            backgroundColor: 'rgba(19, 23, 34, 0.82)',
            borderColor: 'transparent',
            borderSize: 0,
            borderRadius: 3,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
          },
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
          styles: {
            color: lineColor,
            size: 11,
            weight: '600',
            family: 'Inter, system-ui, -apple-system, sans-serif',
            backgroundColor: 'rgba(19, 23, 34, 0.82)',
            borderColor: 'transparent',
            borderSize: 0,
            borderRadius: 3,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
          },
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
          const rawX = resolveOverlayPointX(p0);
          const anchorX =
            rawX !== null ? Math.max(12, Math.min(bounding.width - 12, rawX)) : 12;
          drawingLabels.push({ id: ov.id, x: anchorX, y: ovY });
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
          const labelX =
            rawX0 === null
              ? 8
              : extendsRight
                ? Math.max(8, Math.min(bounding.width - 12, rawX0 + 8))
                : Math.max(12, Math.min(bounding.width - 8, rawX0 - 8));
          drawingLabels.push({ id: ov.id, x: labelX, y: ovY });
          continue;
        }

        if (ov.name === 'simpleAnnotation') {
          const p0 = ov.points?.[0];
          const ovY = resolveOverlayValueY(p0?.value);
          const ovX = resolveOverlayPointX(p0);
          if (ovY !== null && ovX !== null) {
            drawingLabels.push({ id: ov.id, x: ovX, y: ovY });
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
                    });
                  }
                }
              }
            }
          }
          continue;
        }

        if (ov.name === 'avgEntryLine') {
          const ovVal = ov.points?.[0]?.value;
          const ovY = resolveOverlayValueY(ovVal);
          if (ovY !== null && typeof ovVal === 'number' && ovVal > 0) {
            const avgData = ov.extendData as AvgEntryOverlayData | undefined;
            const avgText = `Avg Entry ${getCurrencySymbol(avgData?.currency || 'USD')}${formatPrice(ovVal, precision)}`;
            drawingLabels.push({
              id: ov.id,
              x: computeAvgEntryBadgeX(bounding.width, avgText),
              y: ovY,
            });
          }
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
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, coordinates, bounding, overlay }) => {
      if (coordinates.length === 0) return [];
      const c0 = coordinates[0];
      const val = overlay.points?.[0]?.value;
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return [];

      const data = overlay.extendData as AvgEntryOverlayData | undefined;
      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const currencySym = getCurrencySymbol(data?.currency || 'USD');
      const labelText = `Avg Entry ${currencySym}${formatPrice(val, precision)}`;
      const badgeX = computeAvgEntryBadgeX(bounding.width, labelText);
      const drawBadgeBelow = c0.y < 26;

      return [
        {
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
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: badgeX,
            y: drawBadgeBelow ? c0.y + 4 : c0.y - 4,
            text: labelText,
            align: 'left',
            baseline: drawBadgeBelow ? 'top' : 'bottom',
          },
          styles: {
            color: '#fde68a',
            size: 11,
            weight: '600',
            family: 'JetBrains Mono, monospace',
            backgroundColor: 'rgba(15, 23, 42, 0.92)',
            borderColor: 'rgba(245, 158, 11, 0.65)',
            borderSize: 1,
            borderRadius: 3,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
          },
        },
      ];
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
}

