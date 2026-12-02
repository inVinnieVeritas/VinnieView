import type { MovingAverageIndicatorConfig } from '../types/trading';
import {
  DEFAULT_EMA_COLORS,
  DEFAULT_MA_LINE_STYLE,
  DEFAULT_MA_LINE_WIDTH,
  resolveMovingAverageLines,
} from './storage';

export interface EmaPolylineSample {
  x: number;
  y: number;
  value: number;
}

export interface EmaHitCandidate {
  lineIndex: number;
  period: number;
  color: string;
  lineWidth: number;
  samples: EmaPolylineSample[];
}

export interface EmaHitResult {
  lineIndex: number;
  period: number;
  color: string;
  lineWidth: number;
  value: number;
  distancePx: number;
}

export interface EmaLinePatch {
  color?: string;
  lineWidth?: number;
  enabled?: boolean;
}

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Computes shortest Euclidean distance from point (px, py) to line segment (x1, y1)-(x2, y2),
 * along with the projection parameter t in [0, 1] for interpolating the EMA value.
 */
export function pointToSegmentDistance(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { distance: number; t: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;

  if (lenSq <= 1e-9) {
    return {
      distance: Math.hypot(px - x1, py - y1),
      t: 0,
    };
  }

  const rawT = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;

  return {
    distance: Math.hypot(px - projX, py - projY),
    t,
  };
}

/**
 * Hit-tests a click coordinate (in chart-container pixel space) against one or more
 * active EMA line polyline segments around the clicked x-position.
 * Returns the closest EMA within threshold, or null if none is near enough.
 */
export function findNearestEmaHit(params: {
  clickX: number;
  clickY: number;
  candidates: readonly EmaHitCandidate[];
  maxDistancePx?: number;
}): EmaHitResult | null {
  const { clickX, clickY, candidates, maxDistancePx = 10 } = params;
  if (!Number.isFinite(clickX) || !Number.isFinite(clickY) || candidates.length === 0) {
    return null;
  }

  let best: EmaHitResult | null = null;

  for (const candidate of candidates) {
    const validSamples = candidate.samples.filter(
      (s) => Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.value)
    );
    if (validSamples.length === 0) continue;

    const threshold = Math.max(maxDistancePx, candidate.lineWidth + 7);
    let minDist = Infinity;
    let bestValue = validSamples[0].value;

    if (validSamples.length === 1) {
      const s = validSamples[0];
      minDist = Math.hypot(clickX - s.x, clickY - s.y);
      bestValue = s.value;
    } else {
      for (let i = 0; i < validSamples.length - 1; i++) {
        const a = validSamples[i];
        const b = validSamples[i + 1];
        const { distance, t } = pointToSegmentDistance(clickX, clickY, a.x, a.y, b.x, b.y);
        if (distance < minDist) {
          minDist = distance;
          bestValue = a.value + t * (b.value - a.value);
        }
      }
    }

    if (minDist > threshold) continue;

    // Prefer strictly closer line; if virtually tied (within 0.25px), prefer later-rendered line on top
    if (!best || minDist < best.distancePx - 0.25 || Math.abs(minDist - best.distancePx) <= 0.25) {
      best = {
        lineIndex: candidate.lineIndex,
        period: candidate.period,
        color: candidate.color,
        lineWidth: candidate.lineWidth,
        value: bestValue,
        distancePx: minDist,
      };
    }
  }

  return best;
}

/**
 * Updates a single EMA line's color, lineWidth, or visibility (enabledLines[lineIndex])
 * while preserving all other EMA lines and compact Firestore/localStorage formatting.
 */
export function updateEmaLineConfig(
  prev: MovingAverageIndicatorConfig,
  lineIndex: number,
  patch: EmaLinePatch
): MovingAverageIndicatorConfig {
  const resolved = resolveMovingAverageLines(prev, DEFAULT_EMA_COLORS);
  if (lineIndex < 0 || lineIndex >= resolved.length) {
    return prev;
  }

  const nextLines = resolved.map((line, idx) => {
    if (idx !== lineIndex) return line;
    const nextColor =
      typeof patch.color === 'string' && HEX_COLOR_REGEX.test(patch.color.trim())
        ? patch.color.trim().toLowerCase()
        : line.color;
    const nextWidth =
      typeof patch.lineWidth === 'number' && Number.isFinite(patch.lineWidth)
        ? Math.max(1, Math.min(4, Math.round(patch.lineWidth)))
        : line.lineWidth;
    const nextEnabled =
      typeof patch.enabled === 'boolean' ? patch.enabled : line.enabled;
    return {
      ...line,
      color: nextColor,
      lineWidth: nextWidth,
      enabled: nextEnabled,
    };
  });

  const periods = nextLines.map((l) => l.period);
  const colors = nextLines.map((l) => l.color.toLowerCase());
  const lineWidths = nextLines.map((l) => l.lineWidth);
  const lineStyles = nextLines.map((l) => l.lineStyle);
  const enabledLines = nextLines.map((l) => l.enabled);

  const hasCustomColors = colors.some(
    (c, idx) => c !== DEFAULT_EMA_COLORS[idx % DEFAULT_EMA_COLORS.length]
  );
  const hasCustomWidths = lineWidths.some((w) => w !== DEFAULT_MA_LINE_WIDTH);
  const hasCustomStyles = lineStyles.some((s) => s !== DEFAULT_MA_LINE_STYLE);
  const hasCustomEnabled = enabledLines.some((e) => !e);

  return {
    enabled: prev.enabled,
    periods,
    ...(hasCustomColors ? { colors } : {}),
    ...(hasCustomWidths ? { lineWidths } : {}),
    ...(hasCustomStyles ? { lineStyles } : {}),
    ...(hasCustomEnabled ? { enabledLines } : {}),
  };
}

/**
 * Computes a viewport-clamped (left, top) coordinate for the EMA popover right beside the click.
 */
export function clampEmaPopoverPosition(
  clickX: number,
  clickY: number,
  popoverWidth: number,
  popoverHeight: number,
  containerWidth: number,
  containerHeight: number
): { left: number; top: number } {
  const padding = 12;
  const offset = 14;
  const safeW = Math.max(containerWidth, popoverWidth + padding * 2);
  const safeH = Math.max(containerHeight, popoverHeight + padding * 2);

  // Prefer placing to the right of the click; flip left if it would overflow the right edge (leaving room for Y-axis)
  const rightLimit = safeW - popoverWidth - padding;
  let left = clickX + offset;
  if (left > rightLimit) {
    left = clickX - popoverWidth - offset;
  }
  left = Math.max(padding, Math.min(rightLimit, left));

  let top = clickY - popoverHeight * 0.42;
  const bottomLimit = safeH - popoverHeight - padding;
  top = Math.max(padding, Math.min(bottomLimit, top));

  return {
    left: Math.round(left),
    top: Math.round(top),
  };
}
