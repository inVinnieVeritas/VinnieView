import type { TimeframeInterval } from '../types/trading';

export type QuickRangeId = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'All';

export interface QuickRangeOption {
  id: QuickRangeId;
  label: string;
  interval: TimeframeInterval;
  windowMs: number | 'ytd' | 'all';
}

export const QUICK_RANGE_OPTIONS: readonly QuickRangeOption[] = [
  { id: '1D', label: '1D', interval: '5m', windowMs: 1 * 86_400_000 },
  { id: '5D', label: '5D', interval: '15m', windowMs: 5 * 86_400_000 },
  { id: '1M', label: '1M', interval: '1h', windowMs: 30 * 86_400_000 },
  { id: '3M', label: '3M', interval: '4h', windowMs: 90 * 86_400_000 },
  { id: '6M', label: '6M', interval: '1d', windowMs: 180 * 86_400_000 },
  { id: 'YTD', label: 'YTD', interval: '1d', windowMs: 'ytd' },
  { id: '1Y', label: '1Y', interval: '1d', windowMs: 365 * 86_400_000 },
  { id: '5Y', label: '5Y', interval: '1w', windowMs: 5 * 365 * 86_400_000 },
  { id: 'All', label: 'All', interval: '1M', windowMs: 'all' },
] as const;

const FIXED_INTERVAL_MS: Partial<Record<TimeframeInterval, number>> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 86_400_000,
  '1w': 7 * 86_400_000,
};

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

/**
 * Computes the UTC close timestamp (ms) of the candle that opened at `barOpenTimestampMs`.
 */
export function getCandleCloseTimestamp(
  barOpenTimestampMs: number,
  interval: TimeframeInterval
): number {
  if (interval === '1M') {
    const d = new Date(barOpenTimestampMs);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  const stepMs = FIXED_INTERVAL_MS[interval] ?? 3_600_000;
  return barOpenTimestampMs + stepMs;
}

/**
 * Computes a TradingView-style countdown string until the current candle closes
 * (e.g., `6d 11h` on 1W, `03:14:22` on 4h, `14:22` on 1h, `00:42` on 1m).
 * Returns empty string for closed stock/ETF sessions so stale timers are hidden.
 */
export function computeCandleCloseCountdown(
  barOpenTimestampMs: number | undefined,
  interval: TimeframeInterval,
  nowMs: number,
  isStock: boolean
): string {
  if (typeof barOpenTimestampMs !== 'number' || !Number.isFinite(barOpenTimestampMs)) {
    return '';
  }

  let closeTs = getCandleCloseTimestamp(barOpenTimestampMs, interval);
  let remainingMs = closeTs - nowMs;

  if (remainingMs <= 0) {
    // Stocks/ETFs close outside market hours & weekends; hide countdown when session is closed
    if (isStock) {
      return '';
    }
    // 24/7 crypto feeds: advance to the active bucket boundary if the latest bar hasn't rolled over yet
    if (interval === '1M') {
      const nowDate = new Date(nowMs);
      closeTs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() + 1, 1);
    } else {
      const stepMs = FIXED_INTERVAL_MS[interval] ?? 3_600_000;
      const elapsedBuckets = Math.floor((nowMs - barOpenTimestampMs) / stepMs) + 1;
      closeTs = barOpenTimestampMs + elapsedBuckets * stepMs;
    }
    remainingMs = Math.max(0, closeTs - nowMs);
  }

  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days >= 1) {
    return `${days}d ${hours}h`;
  }
  if (hours >= 1) {
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

/**
 * Formats Y-axis major grid tick labels cleanly:
 * for assets/ticks priced at or above $10,000, strips redundant `.00` trailing decimals
 * while leaving percentage ticks and sub-$10,000 ticks untouched.
 */
export function formatMajorYAxisTickText(
  text: string,
  value: string | number
): string {
  if (!text || text.endsWith('%')) return text;
  const numeric = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(numeric) || Math.abs(numeric) < 10_000) {
    return text;
  }
  // Only strip redundant all-zero fractional part (e.g., "96,000.00" -> "96,000")
  return text.replace(/\.0+$/, '');
}

/**
 * Formats the live footer clock as `HH:MM:SS UTC+1` (or `UTC` / `UTC-5` / `UTC+5:30`).
 */
export function formatLiveClock(now: Date): string {
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  // getTimezoneOffset() is minutes behind UTC (e.g. -60 for UTC+1)
  const offsetMinutes = -now.getTimezoneOffset();
  if (offsetMinutes === 0) {
    return `${hh}:${mm}:${ss} UTC`;
  }
  const sign = offsetMinutes > 0 ? '+' : '-';
  const absMins = Math.abs(offsetMinutes);
  const hrs = Math.floor(absMins / 60);
  const remMins = absMins % 60;
  const tz = remMins === 0 ? `UTC${sign}${hrs}` : `UTC${sign}${hrs}:${pad2(remMins)}`;
  return `${hh}:${mm}:${ss} ${tz}`;
}

/**
 * Computes the adaptive barSpace needed to display the selected quick-range window cleanly.
 */
export function computeQuickRangeBarSpace(
  bars: readonly { timestamp: number }[],
  range: QuickRangeOption,
  paneWidth: number,
  nowMs = Date.now()
): number {
  const safeWidth = Math.max(240, paneWidth);
  if (bars.length === 0) return 8;

  let barsInWindow: number;
  if (range.windowMs === 'all') {
    barsInWindow = bars.length;
  } else {
    const latestTs = bars[bars.length - 1].timestamp;
    const cutoffTs =
      range.windowMs === 'ytd'
        ? Date.UTC(new Date(nowMs).getUTCFullYear(), 0, 1)
        : latestTs - range.windowMs;

    let count = 0;
    for (let i = bars.length - 1; i >= 0; i--) {
      if (bars[i].timestamp >= cutoffTs) {
        count++;
      } else {
        break;
      }
    }
    barsInWindow = Math.max(10, count);
  }

  const usableWidth = Math.max(160, safeWidth - 64);
  const rawBarSpace = usableWidth / Math.max(barsInWindow, 1);
  return Math.min(44, Math.max(2, Number(rawBarSpace.toFixed(2))));
}

/**
 * Returns true if a 6-digit hex color is perceptually bright enough to require dark label text.
 */
export function isLightHexColor(hex: string): boolean {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return false;
  const r = parseInt(match[1].slice(0, 2), 16);
  const g = parseInt(match[1].slice(2, 4), 16);
  const b = parseInt(match[1].slice(4, 6), 16);
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance >= 195;
}

/**
 * Extracts a clean trimmed inline label from a horizontal line overlay's extendData.
 */
export function resolveHorizontalLineLabel(extendData: unknown): string {
  if (typeof extendData !== 'string') return '';
  return extendData.trim();
}

export interface ResizeViewportSnapshot {
  mainWidth: number;
  containerWidth: number;
  barSpace: number;
  offsetRightDistance: number;
  visibleRange: {
    from: number;
    to: number;
    realFrom: number;
    realTo: number;
  };
  totalBars: number;
}

export interface ResizeViewportPlan {
  nextMainWidth: number;
  nextBarSpace: number;
  isGrowing: boolean;
  anchorMode: 'live' | 'historical';
  offsetRightDistance: number;
  rightEdgeBarIndex: number;
}

/**
 * Computes the exact scaled barSpace and right-edge candle anchor required to keep the
 * visible bar count and right-edge anchor stable when the chart container resizes
 * (e.g., switching between half-screen split and 34-inch ultrawide full-screen).
 * Returns null if the resize is height-only or lacks valid viewport dimensions.
 */
export function computeResizeViewportPlan(
  snapshot: ResizeViewportSnapshot,
  nextContainerWidth: number,
  barSpaceLimit: { min: number; max: number } = { min: 1, max: 120 }
): ResizeViewportPlan | null {
  if (
    !Number.isFinite(nextContainerWidth) ||
    nextContainerWidth <= 0 ||
    !Number.isFinite(snapshot.mainWidth) ||
    snapshot.mainWidth <= 0 ||
    !Number.isFinite(snapshot.containerWidth) ||
    snapshot.containerWidth <= 0 ||
    !Number.isFinite(snapshot.barSpace) ||
    snapshot.barSpace <= 0 ||
    snapshot.totalBars <= 0
  ) {
    return null;
  }

  const yAxisWidth = Math.max(0, snapshot.containerWidth - snapshot.mainWidth);
  const nextMainWidth = Math.max(40, Math.floor(nextContainerWidth) - yAxisWidth);

  if (Math.abs(nextMainWidth - snapshot.mainWidth) < 1) {
    return null;
  }

  const minBarSpace = Math.max(0.5, barSpaceLimit.min);
  const maxBarSpace = Math.max(minBarSpace, barSpaceLimit.max);
  const widthRatio = nextMainWidth / snapshot.mainWidth;
  const rawNextBarSpace = snapshot.barSpace * widthRatio;
  const nextBarSpace = Number(
    Math.min(maxBarSpace, Math.max(minBarSpace, rawNextBarSpace)).toFixed(4)
  );
  const appliedRatio = nextBarSpace / snapshot.barSpace;

  const isLiveAnchored =
    snapshot.visibleRange.realTo >= snapshot.totalBars || snapshot.offsetRightDistance > 0;
  const maxOffsetRight = Math.max(0, nextMainWidth * 0.45);
  const scaledOffsetRight = isLiveAnchored
    ? Math.max(0, Math.min(maxOffsetRight, Number((snapshot.offsetRightDistance * appliedRatio).toFixed(2))))
    : 0;

  const rightEdgeBarIndex = Math.max(
    0,
    Math.min(snapshot.totalBars - 1, Math.round(snapshot.visibleRange.realTo) - 1)
  );

  return {
    nextMainWidth,
    nextBarSpace,
    isGrowing: nextMainWidth > snapshot.mainWidth,
    anchorMode: isLiveAnchored ? 'live' : 'historical',
    offsetRightDistance: scaledOffsetRight,
    rightEdgeBarIndex,
  };
}


