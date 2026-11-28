import type { KLineData } from 'klinecharts';
import type { SerializedDrawing, SerializedPoint } from '../types/trading';
import { areDrawingsEqual, sanitizeDrawing } from './storage';

export const MAX_HISTORY_STEPS = 50;

export interface DrawingHistoryState {
  past: SerializedDrawing[][];
  present: SerializedDrawing[];
  future: SerializedDrawing[][];
}

export function clonePoint(pt: SerializedPoint): SerializedPoint {
  const copy: SerializedPoint = {};
  if (pt.timestamp !== undefined) copy.timestamp = pt.timestamp;
  if (pt.value !== undefined) copy.value = pt.value;
  if (pt.dataIndex !== undefined) copy.dataIndex = pt.dataIndex;
  return copy;
}

export function cloneDrawing(drawing: SerializedDrawing): SerializedDrawing {
  const copy: SerializedDrawing = {
    id: drawing.id,
    name: drawing.name,
    points: drawing.points.map(clonePoint),
    styles: {
      color: drawing.styles.color,
      lineStyle: drawing.styles.lineStyle,
      lineWidth: drawing.styles.lineWidth,
    },
    lock: drawing.lock,
  };
  if (drawing.extendData !== undefined) {
    copy.extendData =
      typeof drawing.extendData === 'string' ? drawing.extendData : { ...drawing.extendData };
  }
  return copy;
}

export function cloneDrawingsSnapshot(drawings: SerializedDrawing[]): SerializedDrawing[] {
  return drawings.map(cloneDrawing);
}

export function createDrawingHistory(
  initial: SerializedDrawing[] = []
): DrawingHistoryState {
  return {
    past: [],
    present: cloneDrawingsSnapshot(initial),
    future: [],
  };
}

export function pushDrawingHistory(
  state: DrawingHistoryState,
  next: SerializedDrawing[],
  maxSteps = MAX_HISTORY_STEPS
): DrawingHistoryState {
  if (areDrawingsEqual(state.present, next)) {
    return state;
  }
  const nextPast = [...state.past, cloneDrawingsSnapshot(state.present)];
  if (nextPast.length > maxSteps) {
    nextPast.splice(0, nextPast.length - maxSteps);
  }
  return {
    past: nextPast,
    present: cloneDrawingsSnapshot(next),
    future: [],
  };
}

export function undoDrawingHistory(
  state: DrawingHistoryState,
  maxSteps = MAX_HISTORY_STEPS
): { state: DrawingHistoryState; changed: boolean } {
  if (state.past.length === 0) {
    return { state, changed: false };
  }
  const previous = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  const nextFuture = [...state.future, cloneDrawingsSnapshot(state.present)];
  if (nextFuture.length > maxSteps) {
    nextFuture.splice(0, nextFuture.length - maxSteps);
  }
  return {
    state: {
      past: nextPast,
      present: cloneDrawingsSnapshot(previous),
      future: nextFuture,
    },
    changed: true,
  };
}

export function redoDrawingHistory(
  state: DrawingHistoryState,
  maxSteps = MAX_HISTORY_STEPS
): { state: DrawingHistoryState; changed: boolean } {
  if (state.future.length === 0) {
    return { state, changed: false };
  }
  const next = state.future[state.future.length - 1];
  const nextFuture = state.future.slice(0, -1);
  const nextPast = [...state.past, cloneDrawingsSnapshot(state.present)];
  if (nextPast.length > maxSteps) {
    nextPast.splice(0, nextPast.length - maxSteps);
  }
  return {
    state: {
      past: nextPast,
      present: cloneDrawingsSnapshot(next),
      future: nextFuture,
    },
    changed: true,
  };
}

/**
 * Updates present state when a remote Firestore snapshot arrives from another device
 * without pushing a synthetic local undo entry or wiping existing undo history.
 */
export function reconcileRemoteHistory(
  state: DrawingHistoryState,
  remote: SerializedDrawing[]
): DrawingHistoryState {
  if (areDrawingsEqual(state.present, remote)) {
    return state;
  }
  return {
    ...state,
    present: cloneDrawingsSnapshot(remote),
  };
}

let idCounter = 0;

export function generateDrawingId(): string {
  idCounter = (idCounter + 1) % 100000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `drw_${Date.now()}_${idCounter}_${rand}`;
}

export interface VisiblePriceBounds {
  minLow: number;
  maxHigh: number;
  range: number;
}

export function getVisiblePriceBounds(
  bars: Pick<KLineData, 'high' | 'low'>[],
  visibleFrom: number,
  visibleTo: number
): VisiblePriceBounds | null {
  if (!Array.isArray(bars) || bars.length === 0) return null;
  const start = Math.max(0, Math.floor(visibleFrom));
  const end = Math.min(bars.length - 1, Math.ceil(visibleTo));
  if (end < start) return null;

  let minLow = Infinity;
  let maxHigh = -Infinity;
  for (let i = start; i <= end; i++) {
    const b = bars[i];
    if (!b) continue;
    if (Number.isFinite(b.low) && b.low < minLow) minLow = b.low;
    if (Number.isFinite(b.high) && b.high > maxHigh) maxHigh = b.high;
  }

  if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh)) return null;
  return {
    minLow,
    maxHigh,
    range: Math.max(0, maxHigh - minLow),
  };
}

/**
 * Computes a smart vertical offset (~1% of the visible price range) for pasted/cloned drawings
 * so the copy is immediately visible and easy to grab without flying off-screen.
 */
export function computeClonePriceOffset(
  source: SerializedDrawing,
  bounds: VisiblePriceBounds | null,
  fraction = 0.01
): number {
  const numericValues = source.points
    .map((p) => p.value)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const maxPointValue = numericValues.length > 0 ? Math.max(...numericValues) : undefined;
  const avgPointValue =
    numericValues.length > 0
      ? numericValues.reduce((sum, v) => sum + v, 0) / numericValues.length
      : undefined;

  if (bounds && bounds.range > 0) {
    const magnitude = bounds.range * fraction;
    // Prefer offsetting slightly upward; flip downward if it would push above visible top
    if (maxPointValue !== undefined && maxPointValue + magnitude > bounds.maxHigh) {
      return -magnitude;
    }
    return magnitude;
  }

  const refPrice = avgPointValue !== undefined && avgPointValue !== 0 ? Math.abs(avgPointValue) : 100;
  return refPrice * 0.005;
}

export function cloneDrawingWithOffset(
  source: SerializedDrawing,
  priceOffset: number,
  options?: { unlock?: boolean }
): SerializedDrawing | null {
  const unlock = options?.unlock ?? true;
  const offsetPoints: SerializedPoint[] = source.points.map((pt) => {
    const next = clonePoint(pt);
    if (next.value !== undefined && Number.isFinite(next.value)) {
      next.value = Number((next.value + priceOffset).toPrecision(12));
    }
    return next;
  });

  return sanitizeDrawing({
    id: generateDrawingId(),
    name: source.name,
    points: offsetPoints,
    styles: {
      color: source.styles.color,
      lineStyle: source.styles.lineStyle,
      lineWidth: source.styles.lineWidth,
    },
    lock: unlock ? false : source.lock,
    extendData:
      source.extendData !== undefined && typeof source.extendData !== 'string'
        ? { ...source.extendData }
        : source.extendData,
  });
}

export function arePointsEqual(a: SerializedPoint[], b: SerializedPoint[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].timestamp !== b[i].timestamp) return false;
    if (a[i].value !== b[i].value) return false;
  }
  return true;
}
