import type { TimeframeInterval } from '../types/trading';
import { computeCandleCloseCountdown } from './chartChrome';
import { isStockSymbol } from './market';

/**
 * Custom overlay names that draw persistent color-matched right Y-axis price pills.
 * No other custom overlay draws an always-visible right-axis price pill.
 */
export const Y_AXIS_PILL_OVERLAY_NAMES = new Set<string>([
  'horizontalStraightLine',
  'horizontalRayLine',
  'priceAlertLine',
  'avgEntryLine',
  'aiTaLevelLine',
]);

export const DEFAULT_Y_AXIS_PILL_GAP = 2;
export const DEFAULT_Y_AXIS_EDGE_PADDING = 2;

/**
 * Derives the exact outer visual height of a KLineCharts text pill from its
 * font size, vertical padding, and border thickness.
 */
export function computeYAxisPillHeight(
  fontSize: number,
  paddingTop: number,
  paddingBottom: number,
  borderSize = 0
): number {
  const safeFont = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 11;
  const safeTop = Number.isFinite(paddingTop) && paddingTop >= 0 ? paddingTop : 0;
  const safeBottom = Number.isFinite(paddingBottom) && paddingBottom >= 0 ? paddingBottom : 0;
  const safeBorder = Number.isFinite(borderSize) && borderSize >= 0 ? borderSize : 0;
  return safeFont + safeTop + safeBottom + safeBorder * 2;
}

/**
 * Default pill height for `horizontalStraightLine`, `horizontalRayLine`,
 * `priceAlertLine`, and `avgEntryLine`:
 * 11px JetBrains Mono + 3px top + 3px bottom + 2 * 1px border = 19px.
 */
export const DEFAULT_Y_AXIS_PILL_HEIGHT = computeYAxisPillHeight(11, 3, 3, 1);

export interface YAxisPillCandidate {
  id: string;
  price: number;
  rawY: number;
  height?: number;
}

export interface YAxisExclusionBox {
  top: number;
  bottom: number;
  /** Live spot price separating the upper (> spot) and lower (<= spot) stacks. */
  anchorPrice: number;
}

export interface ResolveYAxisPillLayoutOptions {
  paneHeight: number;
  exclusionBox: YAxisExclusionBox | null;
  gap?: number;
  edgePadding?: number;
  defaultPillHeight?: number;
}

export interface LastPriceMarkTextStyleLike {
  show?: boolean;
  size?: number;
  paddingTop?: number;
  paddingBottom?: number;
  borderSize?: number;
}

export interface LastPriceExtendTextStyleLike extends LastPriceMarkTextStyleLike {
  position?: string;
}

export interface PriceMarkStyleLike {
  show?: boolean;
  last?: {
    show?: boolean;
    text?: LastPriceMarkTextStyleLike;
    extendTexts?: LastPriceExtendTextStyleLike[];
  };
}

/**
 * Maps a KLineCharts v10 period descriptor back to our `TimeframeInterval`
 * so countdown visibility matches `ChartCanvas`'s `formatExtendText`.
 */
export function periodToTimeframeInterval(
  period: { span?: number; type?: string } | null | undefined
): TimeframeInterval {
  const span = period?.span ?? 1;
  const type = period?.type ?? 'hour';
  if (type === 'minute') {
    if (span === 1) return '1m';
    if (span === 5) return '5m';
    return '15m';
  }
  if (type === 'hour') {
    return span === 4 ? '4h' : '1h';
  }
  if (type === 'day') return '1d';
  if (type === 'week') return '1w';
  if (type === 'month') return '1M';
  return '1h';
}

/**
 * Computes the exact vertical bounding box occupied by KLineCharts v10's
 * `CandleLastPriceLabelView` (live price pill + active `extendTexts` such as the
 * candle-close countdown badge). Matches `CandleLastPriceLabelView.drawImp` in
 * `klinecharts@10.1.1`.
 */
export function computeLivePriceExclusionBox(params: {
  priceY: number;
  lastPrice: number;
  priceMarkStyle?: PriceMarkStyleLike | null;
  hasCountdownText: boolean;
}): YAxisExclusionBox | null {
  const { priceY, lastPrice, priceMarkStyle, hasCountdownText } = params;
  if (!Number.isFinite(priceY) || !Number.isFinite(lastPrice)) return null;

  const last = priceMarkStyle?.last;
  const text = last?.text;
  if (priceMarkStyle?.show === false || last?.show === false || text?.show === false) {
    return null;
  }

  const size = typeof text?.size === 'number' && Number.isFinite(text.size) ? text.size : 11;
  const paddingTop =
    typeof text?.paddingTop === 'number' && Number.isFinite(text.paddingTop) ? text.paddingTop : 3;
  const paddingBottom =
    typeof text?.paddingBottom === 'number' && Number.isFinite(text.paddingBottom)
      ? text.paddingBottom
      : 3;
  const borderSize =
    typeof text?.borderSize === 'number' && Number.isFinite(text.borderSize) ? text.borderSize : 0;

  let top = priceY - size / 2 - paddingTop - borderSize;
  let bottom = priceY + size / 2 + paddingBottom + borderSize;

  const extendTexts = Array.isArray(last?.extendTexts) ? last.extendTexts : [];
  if (hasCountdownText) {
    for (const ext of extendTexts) {
      if (!ext || ext.show === false) continue;
      const extHeight = computeYAxisPillHeight(
        typeof ext.size === 'number' ? ext.size : 10,
        typeof ext.paddingTop === 'number' ? ext.paddingTop : 1,
        typeof ext.paddingBottom === 'number' ? ext.paddingBottom : 3,
        typeof ext.borderSize === 'number' ? ext.borderSize : 0
      );
      if (ext.position === 'above_price') {
        top -= extHeight;
      } else {
        bottom += extHeight;
      }
    }
  }

  return { top, bottom, anchorPrice: lastPrice };
}

interface InternalCandidate {
  id: string;
  price: number;
  rawY: number;
  height: number;
  halfHeight: number;
}

/**
 * Resolves a vertical stack of pills constrained inside `[minTop, maxBottom]`,
 * pushing outward from `direction`:
 * - `'up'`: items sorted closest-to-`maxBottom` first (rawY desc), pushed upward;
 *   if the highest pill hits `minTop`, packs inward (downward) without ever
 *   crossing `maxBottom` or collapsing multiple pills onto a single pixel.
 * - `'down'`: items sorted closest-to-`minTop` first (rawY asc), pushed downward;
 *   if the lowest pill hits `maxBottom`, packs inward (upward) without ever
 *   crossing `minTop` or collapsing multiple pills onto a single pixel.
 */
function resolveBoundedStack(
  items: InternalCandidate[],
  direction: 'up' | 'down',
  minTop: number,
  maxBottom: number,
  gap: number
): number[] {
  const n = items.length;
  if (n === 0) return [];

  const ys = new Array<number>(n);

  if (direction === 'up') {
    // Pass 1: push upward away from maxBottom
    let ceilingBottom = maxBottom;
    for (let i = 0; i < n; i += 1) {
      const h = items[i].halfHeight;
      const center = Math.min(items[i].rawY, ceilingBottom - h);
      ys[i] = center;
      ceilingBottom = center - h - gap;
    }

    // Pass 2: if top-most pill (index n - 1) crosses minTop, pack inward cleanly
    const highestIdx = n - 1;
    if (ys[highestIdx] - items[highestIdx].halfHeight < minTop) {
      const totalRequired =
        items.reduce((sum, item) => sum + item.height, 0) + gap * Math.max(0, n - 1);
      const available = maxBottom - minTop;

      if (available >= totalRequired) {
        ys[highestIdx] = minTop + items[highestIdx].halfHeight;
        for (let i = highestIdx - 1; i >= 0; i -= 1) {
          const minCenter =
            ys[i + 1] + items[i + 1].halfHeight + gap + items[i].halfHeight;
          const maxCenter = maxBottom - items[i].halfHeight;
          ys[i] = Math.min(maxCenter, Math.max(ys[i], minCenter));
        }
      } else {
        // Cramped headroom above exclusion box: distribute monotonically strictly above maxBottom
        const maxBottomCenter = maxBottom - items[0].halfHeight;
        const topStartCenter = Math.min(minTop + items[highestIdx].halfHeight, maxBottomCenter);
        if (n === 1 || maxBottomCenter <= topStartCenter) {
          for (let i = 0; i < n; i += 1) {
            ys[i] = maxBottomCenter;
          }
        } else {
          const step = (maxBottomCenter - topStartCenter) / (n - 1);
          for (let i = 0; i < n; i += 1) {
            // i = 0 is closest to maxBottom, i = highestIdx is closest to topStartCenter
            ys[i] = maxBottomCenter - step * i;
          }
        }
      }
    }
  } else {
    // Pass 1: push downward away from minTop
    let floorTop = minTop;
    for (let i = 0; i < n; i += 1) {
      const h = items[i].halfHeight;
      const center = Math.max(items[i].rawY, floorTop + h);
      ys[i] = center;
      floorTop = center + h + gap;
    }

    // Pass 2: if bottom-most pill (index n - 1) crosses maxBottom, pack inward cleanly
    const lowestIdx = n - 1;
    if (ys[lowestIdx] + items[lowestIdx].halfHeight > maxBottom) {
      const totalRequired =
        items.reduce((sum, item) => sum + item.height, 0) + gap * Math.max(0, n - 1);
      const available = maxBottom - minTop;

      if (available >= totalRequired) {
        ys[lowestIdx] = maxBottom - items[lowestIdx].halfHeight;
        for (let i = lowestIdx - 1; i >= 0; i -= 1) {
          const maxCenter =
            ys[i + 1] - items[i + 1].halfHeight - gap - items[i].halfHeight;
          const minCenter = minTop + items[i].halfHeight;
          ys[i] = Math.max(minCenter, Math.min(ys[i], maxCenter));
        }
      } else {
        // Cramped space below exclusion box: distribute monotonically strictly below minTop
        const minTopCenter = minTop + items[0].halfHeight;
        const bottomEndCenter = Math.max(maxBottom - items[lowestIdx].halfHeight, minTopCenter);
        if (n === 1 || bottomEndCenter <= minTopCenter) {
          for (let i = 0; i < n; i += 1) {
            ys[i] = minTopCenter;
          }
        } else {
          const step = (bottomEndCenter - minTopCenter) / (n - 1);
          for (let i = 0; i < n; i += 1) {
            // i = 0 is closest to minTop, i = lowestIdx is closest to bottomEndCenter
            ys[i] = minTopCenter + step * i;
          }
        }
      }
    }
  }

  return ys;
}

/**
 * Pure, deterministic right-axis pill collision solver.
 *
 * - Keeps the live current-price + countdown exclusion box 100% unobstructed.
 * - Nudges levels strictly above spot (`price > anchorPrice`) upward and levels at or below
 *   spot (`price <= anchorPrice`) downward so price ordering never inverts across live price.
 * - Stacks adjacent colliding pills cleanly with `gap` vertical separation.
 * - Clamps cleanly inside `[edgePadding, paneHeight - edgePadding]` with a reverse inward-pack
 *   pass so multiple edge pills never collapse onto the same pixel or re-enter the exclusion box.
 */
export function resolveYAxisPillPositions(
  candidates: readonly YAxisPillCandidate[],
  options: ResolveYAxisPillLayoutOptions
): Map<string, number> {
  const result = new Map<string, number>();
  if (candidates.length === 0) return result;

  const gap = options.gap ?? DEFAULT_Y_AXIS_PILL_GAP;
  const edgePadding = options.edgePadding ?? DEFAULT_Y_AXIS_EDGE_PADDING;
  const defaultHeight = options.defaultPillHeight ?? DEFAULT_Y_AXIS_PILL_HEIGHT;
  const paneHeight =
    Number.isFinite(options.paneHeight) && options.paneHeight > 0 ? options.paneHeight : 400;

  const valid: InternalCandidate[] = [];
  for (const c of candidates) {
    if (!Number.isFinite(c.rawY) || !Number.isFinite(c.price)) continue;
    const height =
      typeof c.height === 'number' && Number.isFinite(c.height) && c.height > 0
        ? c.height
        : defaultHeight;
    const halfHeight = height / 2;
    // Skip completely off-screen levels (natural pill box does not intersect [0, paneHeight])
    // so they never act as phantom edge spacers or get pulled onto the visible axis.
    if (c.rawY + halfHeight <= 0 || c.rawY - halfHeight >= paneHeight) {
      result.set(c.id, c.rawY);
      continue;
    }
    valid.push({
      id: c.id,
      price: c.price,
      rawY: c.rawY,
      height,
      halfHeight,
    });
  }

  if (valid.length === 0) return result;

  const minTop = edgePadding;
  const maxBottom = Math.max(minTop + defaultHeight, paneHeight - edgePadding);
  const exclusionBox = options.exclusionBox;

  if (!exclusionBox) {
    const sorted = [...valid].sort((a, b) => {
      if (a.rawY !== b.rawY) return a.rawY - b.rawY;
      if (a.price !== b.price) return b.price - a.price;
      return a.id.localeCompare(b.id);
    });
    const ys = resolveBoundedStack(sorted, 'down', minTop, maxBottom, gap);
    for (let i = 0; i < sorted.length; i += 1) {
      result.set(sorted[i].id, ys[i]);
    }
    return result;
  }

  const above: InternalCandidate[] = [];
  const atOrBelow: InternalCandidate[] = [];
  for (const item of valid) {
    if (item.price > exclusionBox.anchorPrice) {
      above.push(item);
    } else {
      atOrBelow.push(item);
    }
  }

  // Above-spot stack: closest to live price first (largest rawY first), pushed upward
  above.sort((a, b) => {
    if (a.rawY !== b.rawY) return b.rawY - a.rawY;
    if (a.price !== b.price) return a.price - b.price;
    return a.id.localeCompare(b.id);
  });
  const aboveMaxBottom = exclusionBox.top - gap;
  const aboveYs = resolveBoundedStack(above, 'up', minTop, aboveMaxBottom, gap);
  for (let i = 0; i < above.length; i += 1) {
    result.set(above[i].id, aboveYs[i]);
  }

  // At-or-below-spot stack: closest to live price first (smallest rawY first), pushed downward
  atOrBelow.sort((a, b) => {
    if (a.rawY !== b.rawY) return a.rawY - b.rawY;
    if (a.price !== b.price) return b.price - a.price;
    return a.id.localeCompare(b.id);
  });
  const belowMinTop = exclusionBox.bottom + gap;
  const belowYs = resolveBoundedStack(atOrBelow, 'down', belowMinTop, maxBottom, gap);
  for (let i = 0; i < atOrBelow.length; i += 1) {
    result.set(atOrBelow[i].id, belowYs[i]);
  }

  return result;
}

/**
 * Runtime KLineCharts adapter invoked fresh inside `createYAxisFigures` on each
 * render frame (no cross-frame cache so dragging, zooming, and live ticks are always exact).
 */
export function resolveChartYAxisPillY(params: {
  chart: {
    getDataList: () => Array<{ close?: number; timestamp?: number }>;
    getOverlays: (filter?: { paneId?: string }) => Array<{
      id: string;
      name: string;
      visible?: boolean;
      paneId?: string;
      points?: Array<{ value?: number }>;
    }>;
    getStyles: () => { candle?: { priceMark?: PriceMarkStyleLike } };
    getSymbol: () => { ticker?: string } | null;
    getPeriod: () => { span?: number; type?: string } | null;
  };
  yAxis?: { convertToNicePixel?: (value: number) => number; convertToPixel?: (value: number) => number } | null;
  overlay: { id: string; name: string; points?: Array<{ value?: number }> };
  rawY: number;
  paneHeight: number;
  pillHeight?: number;
  nowMs?: number;
}): number {
  const { chart, yAxis, overlay, rawY, paneHeight, pillHeight = DEFAULT_Y_AXIS_PILL_HEIGHT } = params;
  const currentPrice = overlay.points?.[0]?.value;
  if (typeof currentPrice !== 'number' || !Number.isFinite(currentPrice) || !Number.isFinite(rawY)) {
    return rawY;
  }

  // Live price label (CandleLastPriceLabelView) uses yAxis.convertToNicePixel (clamped to [5%, 98%]).
  const convertLivePriceY = (value: number): number | null => {
    if (yAxis?.convertToNicePixel) {
      const px = yAxis.convertToNicePixel(value);
      return Number.isFinite(px) ? px : null;
    }
    if (yAxis?.convertToPixel) {
      const px = yAxis.convertToPixel(value);
      return Number.isFinite(px) ? px : null;
    }
    return null;
  };

  // Overlay coordinates (OverlayView._drawOverlay) use unclamped yAxis.convertToPixel.
  // Using convertToPixel consistently for every overlay prevents bottom/top-edge clamp
  // asymmetry (where convertToNicePixel clamps peer pills to 5%..98% while rawY is unclamped,
  // causing two near-edge pills to swap order and collide on the same edge slot) and prevents
  // off-screen levels from clamping onto the visible axis as phantom spacers.
  const convertOverlayY = (value: number): number | null => {
    if (yAxis?.convertToPixel) {
      const px = yAxis.convertToPixel(value);
      return Number.isFinite(px) ? px : null;
    }
    if (yAxis?.convertToNicePixel) {
      const px = yAxis.convertToNicePixel(value);
      return Number.isFinite(px) ? px : null;
    }
    return null;
  };

  // 1. Compute live current-price + countdown exclusion box using exact CandleLastPriceLabelView coordinates
  let exclusionBox: YAxisExclusionBox | null = null;
  const dataList = chart.getDataList?.() ?? [];
  const lastBar = dataList.length > 0 ? dataList[dataList.length - 1] : null;
  if (lastBar && typeof lastBar.close === 'number' && Number.isFinite(lastBar.close)) {
    const priceY = convertLivePriceY(lastBar.close);
    if (priceY !== null) {
      const styles = chart.getStyles?.();
      const priceMarkStyle = styles?.candle?.priceMark ?? null;
      const ticker = chart.getSymbol?.()?.ticker ?? '';
      const interval = periodToTimeframeInterval(chart.getPeriod?.());
      const countdownText = computeCandleCloseCountdown(
        lastBar.timestamp,
        interval,
        params.nowMs ?? Date.now(),
        isStockSymbol(ticker)
      );
      exclusionBox = computeLivePriceExclusionBox({
        priceY,
        lastPrice: lastBar.close,
        priceMarkStyle,
        hasCountdownText: countdownText.length > 0,
      });
    }
  }

  // 2. Collect all currently visible level overlays on candle_pane (excluding hidden/toggled-off overlays)
  const rawOverlays = chart.getOverlays?.({ paneId: 'candle_pane' }) ?? [];
  const candidates: YAxisPillCandidate[] = [];
  const seenIds = new Set<string>();

  for (const ov of rawOverlays) {
    if (!ov || !Y_AXIS_PILL_OVERLAY_NAMES.has(ov.name)) continue;
    if (ov.visible === false) continue;
    const val = ov.points?.[0]?.value;
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    if (
      ov.name === 'priceAlertLine' ||
      ov.name === 'avgEntryLine' ||
      ov.name === 'aiTaLevelLine'
    ) {
      if (val <= 0) continue;
    }

    const isSelf = ov.id === overlay.id;
    const y = isSelf ? rawY : convertOverlayY(val);
    if (y === null) continue;
    seenIds.add(ov.id);
    candidates.push({
      id: ov.id,
      price: val,
      rawY: y,
      height: isSelf ? pillHeight : DEFAULT_Y_AXIS_PILL_HEIGHT,
    });
  }

  // Ensure an in-progress (actively drawing) overlay is also resolved cleanly
  if (!seenIds.has(overlay.id)) {
    candidates.push({
      id: overlay.id,
      price: currentPrice,
      rawY,
      height: pillHeight,
    });
  }

  const resolved = resolveYAxisPillPositions(candidates, {
    paneHeight,
    exclusionBox,
  });

  return resolved.get(overlay.id) ?? rawY;
}
