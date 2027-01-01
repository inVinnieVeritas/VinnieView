import type { IndicatorKey, IndicatorSettings } from '../types/trading';
import { formatPrice } from './market';
import {
  DEFAULT_EMA_COLORS,
  DEFAULT_SMA_COLORS,
  resolveMovingAverageLines,
} from './storage';

export interface OverlayBollValues {
  up: number | null;
  mid: number | null;
  dn: number | null;
}

export interface OverlayLegendValuesSnapshot {
  /** Aligned 1-to-1 with resolveMovingAverageLines(indicators.ema); disabled lines are null. */
  ema: Array<number | null>;
  /** Aligned 1-to-1 with resolveMovingAverageLines(indicators.sma); disabled lines are null. */
  sma: Array<number | null>;
  /** Bollinger Bands live values (null when BOLL is disabled or hidden). */
  boll: OverlayBollValues | null;
  /** VWAP live value (null when VWAP is disabled or hidden). */
  vwap: number | null;
  /** Latest candle close price (always reflects live bar, independent of crosshair hover). */
  latestClose?: number | null;
}

export const EMPTY_OVERLAY_LEGEND_SNAPSHOT: OverlayLegendValuesSnapshot = Object.freeze({
  ema: [],
  sma: [],
  boll: null,
  vwap: null,
  latestClose: null,
});

export interface EmptyCanvasTooltipDataSourceResult {
  name: string;
  calcParamsText: string;
  legends: [];
  features: [];
}

/**
 * Returned from KLineCharts v10's per-indicator `createTooltipDataSource` on main-pane
 * overlay indicators (`candle_pane`) so KLineCharts skips drawing duplicate canvas tooltip
 * rows while leaving global `indicator.tooltip.showRule: 'always'` intact for sub-panes.
 */
export function buildEmptyCanvasIndicatorTooltip(): EmptyCanvasTooltipDataSourceResult {
  return {
    name: '',
    calcParamsText: '',
    legends: [],
    features: [],
  };
}

export function resolveOverlayTargetBarIndex(
  dataLength: number,
  crosshairDataIndex?: number | null
): number | null {
  if (!Number.isInteger(dataLength) || dataLength <= 0) {
    return null;
  }
  if (
    typeof crosshairDataIndex === 'number' &&
    Number.isInteger(crosshairDataIndex) &&
    crosshairDataIndex >= 0 &&
    crosshairDataIndex < dataLength
  ) {
    return crosshairDataIndex;
  }
  return dataLength - 1;
}

function readFiniteNumber(
  entry: Record<string, unknown> | null | undefined,
  key: string
): number | null {
  if (!entry || typeof entry !== 'object') return null;
  const raw = entry[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export interface ExtractOverlayLegendInput {
  dataLength: number;
  crosshairDataIndex?: number | null;
  indicators: IndicatorSettings;
  hiddenIndicators: Partial<Record<IndicatorKey, boolean>>;
  emaResult?: ReadonlyArray<Record<string, unknown>> | null;
  smaResult?: ReadonlyArray<Record<string, unknown>> | null;
  bollResult?: ReadonlyArray<Record<string, unknown>> | null;
  vwapResult?: ReadonlyArray<Record<string, unknown>> | null;
  latestClose?: number | null;
}

export function extractOverlayLegendSnapshot(
  input: ExtractOverlayLegendInput
): OverlayLegendValuesSnapshot {
  const targetIndex = resolveOverlayTargetBarIndex(input.dataLength, input.crosshairDataIndex);
  if (targetIndex === null) {
    return EMPTY_OVERLAY_LEGEND_SNAPSHOT;
  }

  const { indicators, hiddenIndicators, emaResult, smaResult, bollResult, vwapResult } = input;

  // EMA (KLineCharts built-in keys: ema1, ema2, ema3, ... corresponding to enabled lines only)
  const ema: Array<number | null> = [];
  if (indicators.ema.enabled && !hiddenIndicators.ema) {
    const emaLines = resolveMovingAverageLines(indicators.ema, DEFAULT_EMA_COLORS);
    const entry = emaResult?.[targetIndex];
    let activeIdx = 0;
    for (const line of emaLines) {
      if (!line.enabled) {
        ema.push(null);
      } else {
        activeIdx += 1;
        ema.push(readFiniteNumber(entry, `ema${activeIdx}`));
      }
    }
  }

  // SMA / MA (custom indicator keys: sma0, sma1, sma2, ... corresponding to enabled lines only)
  const sma: Array<number | null> = [];
  if (indicators.sma.enabled && !hiddenIndicators.sma) {
    const smaLines = resolveMovingAverageLines(indicators.sma, DEFAULT_SMA_COLORS);
    const entry = smaResult?.[targetIndex];
    let activeIdx = 0;
    for (const line of smaLines) {
      if (!line.enabled) {
        sma.push(null);
      } else {
        sma.push(readFiniteNumber(entry, `sma${activeIdx}`));
        activeIdx += 1;
      }
    }
  }

  // Bollinger Bands (custom indicator keys: up, mid, dn)
  let boll: OverlayBollValues | null = null;
  if (indicators.boll.enabled && !hiddenIndicators.boll) {
    const entry = bollResult?.[targetIndex];
    boll = {
      up: readFiniteNumber(entry, 'up'),
      mid: readFiniteNumber(entry, 'mid'),
      dn: readFiniteNumber(entry, 'dn'),
    };
  }

  // VWAP (custom indicator key: vwap)
  let vwap: number | null = null;
  if (indicators.vwap.enabled && !hiddenIndicators.vwap) {
    vwap = readFiniteNumber(vwapResult?.[targetIndex], 'vwap');
  }

  const latestClose =
    typeof input.latestClose === 'number' &&
    Number.isFinite(input.latestClose) &&
    input.latestClose > 0
      ? input.latestClose
      : null;

  return { ema, sma, boll, vwap, latestClose };
}

function areNumberArraysEqual(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function areOverlayLegendSnapshotsEqual(
  a: OverlayLegendValuesSnapshot,
  b: OverlayLegendValuesSnapshot
): boolean {
  if (a === b) return true;
  if (a.vwap !== b.vwap) return false;
  if ((a.latestClose ?? null) !== (b.latestClose ?? null)) return false;
  if (!areNumberArraysEqual(a.ema, b.ema)) return false;
  if (!areNumberArraysEqual(a.sma, b.sma)) return false;
  if (a.boll === null || b.boll === null) {
    return a.boll === b.boll;
  }
  return a.boll.up === b.boll.up && a.boll.mid === b.boll.mid && a.boll.dn === b.boll.dn;
}

export function formatOverlayLegendValue(
  value: number | null | undefined,
  pricePrecision: number
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  return formatPrice(value, pricePrecision);
}

export interface OverlayLegendStore {
  getSnapshot: () => OverlayLegendValuesSnapshot;
  subscribe: (listener: () => void) => () => void;
  publish: (next: OverlayLegendValuesSnapshot) => void;
  reset: () => void;
}

/**
 * Lightweight ref-backed external store consumed exclusively by `ChartIndicatorLegend`
 * via `useSyncExternalStore` so high-frequency crosshair updates never re-render
 * `ChartCanvas` or top-level `App` state.
 */
export function createOverlayLegendStore(): OverlayLegendStore {
  let current: OverlayLegendValuesSnapshot = EMPTY_OVERLAY_LEGEND_SNAPSHOT;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    getSnapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish: (next) => {
      if (areOverlayLegendSnapshotsEqual(current, next)) {
        return;
      }
      current = next;
      notify();
    },
    reset: () => {
      if (areOverlayLegendSnapshotsEqual(current, EMPTY_OVERLAY_LEGEND_SNAPSHOT)) {
        return;
      }
      current = EMPTY_OVERLAY_LEGEND_SNAPSHOT;
      notify();
    },
  };
}

/**
 * Computes the vertical clearance (px) beneath KLineCharts' standard candle OHLCV header
 * (`offsetTop: 8`, title row `18px`, OHLCV rows `17px` each, plus `5px` breathing gap).
 * Adapts automatically when narrow chart viewports wrap the OHLCV header onto 2-3 lines.
 */
export function computeOhlcvHeaderClearancePx(
  mainPaneWidth: number,
  pricePrecision = 2
): number {
  const safeWidth =
    typeof mainPaneWidth === 'number' && Number.isFinite(mainPaneWidth) && mainPaneWidth > 0
      ? mainPaneWidth
      : 800;
  const effectiveWidth = Math.max(120, safeWidth - 20);
  const safePrecision = Math.max(0, Math.min(8, Math.round(pricePrecision)));
  const titleLines = effectiveWidth < 200 ? 2 : 1;
  const estimatedOhlcvWidth = 420 + Math.max(0, safePrecision - 2) * 28;
  const ohlcvLines = Math.min(3, Math.max(1, Math.ceil(estimatedOhlcvWidth / effectiveWidth)));
  return 8 + titleLines * 18 + ohlcvLines * 17 + 5;
}
