import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Eye, EyeOff, Loader2, X } from 'lucide-react';
import type { Chart } from 'klinecharts';
import type {
  CompareOverlayItem,
  OhlcBar,
  TimeframeInterval,
} from '../types/trading';
import {
  formatPercent,
  formatSymbolDisplay,
  intervalToOkxBar,
  isKrakenSymbol,
  isKucoinSymbol,
  isOkxSymbol,
  isStockSymbol,
  parseKrakenSymbol,
  parseKucoinSymbol,
  parseOkxSymbol,
} from '../utils/market';
import {
  alignOverlayCloseSeries,
  buildRatioSymbol,
  isRatioSymbol,
} from '../utils/ratio';
import { buildDemoCandles, isDemoMode } from '../utils/demoMode';
import { getCandlePaneRect } from './GifOverlayLayer';

interface OverlaySeriesCacheEntry {
  bars: OhlcBar[];
  fetchedAt: number;
}

const OVERLAY_CACHE_TTL_MS = 45_000;
const overlayBarsCache = new Map<string, OverlaySeriesCacheEntry>();
const overlayBarsInFlight = new Map<string, Promise<OhlcBar[]>>();

function buildOverlayKlinesUrl(symbol: string, interval: TimeframeInterval): string {
  if (isRatioSymbol(symbol)) {
    return `/api/ratio/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`;
  }
  if (isKrakenSymbol(symbol)) {
    const parsed = parseKrakenSymbol(symbol);
    if (parsed) {
      return `/api/kraken/klines?pair=${encodeURIComponent(parsed.pairId)}&interval=${encodeURIComponent(interval)}`;
    }
  }
  if (isKucoinSymbol(symbol)) {
    const parsed = parseKucoinSymbol(symbol);
    if (parsed) {
      return `/api/kucoin/klines?instId=${encodeURIComponent(parsed.instId)}&interval=${encodeURIComponent(interval)}`;
    }
  }
  if (isOkxSymbol(symbol)) {
    const parsed = parseOkxSymbol(symbol);
    if (parsed) {
      return `/api/okx/klines?instId=${encodeURIComponent(parsed.instId)}&bar=${encodeURIComponent(intervalToOkxBar(interval))}`;
    }
  }
  if (isStockSymbol(symbol)) {
    return `/api/stocks/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`;
  }
  return `/api/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`;
}

async function fetchOverlayBarsCached(
  symbol: string,
  interval: TimeframeInterval
): Promise<OhlcBar[]> {
  const key = `${symbol}::${interval}`;
  const now = Date.now();
  const cached = overlayBarsCache.get(key);
  if (cached && now - cached.fetchedAt < OVERLAY_CACHE_TTL_MS) {
    return cached.bars;
  }

  if (isDemoMode()) {
    const demoBars = buildDemoCandles(symbol, interval).bars;
    overlayBarsCache.set(key, { bars: demoBars, fetchedAt: now });
    return demoBars;
  }

  const inFlight = overlayBarsInFlight.get(key);
  if (inFlight) return inFlight;

  const promise = (async () => {
    try {
      const res = await fetch(buildOverlayKlinesUrl(symbol, interval));
      const data = (await res.json()) as { bars?: OhlcBar[]; error?: string };
      if (!res.ok || !Array.isArray(data.bars)) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (overlayBarsCache.size > 120) {
        const oldest = overlayBarsCache.keys().next().value;
        if (oldest) overlayBarsCache.delete(oldest);
      }
      overlayBarsCache.set(key, { bars: data.bars, fetchedAt: Date.now() });
      return data.bars;
    } finally {
      overlayBarsInFlight.delete(key);
    }
  })();

  overlayBarsInFlight.set(key, promise);
  return promise;
}

interface CompareOverlayLayerProps {
  chart: Chart | null;
  containerEl: HTMLDivElement | null;
  activeSymbol: string;
  interval: TimeframeInterval;
  overlays: CompareOverlayItem[];
  projectionTick: number;
  barCount: number;
  topOffsetPx?: number;
  onLegendHeightChange?: (height: number) => void;
  onToggleVisibility: (symbol: string) => void;
  onRemoveOverlay: (symbol: string) => void;
  onClearAll: () => void;
  onOpenRatio?: (ratioSymbol: string) => void;
}

interface OverlayFetchStatus {
  bars: OhlcBar[];
  loading: boolean;
  error: string | null;
}

interface ProjectedOverlaySeries {
  symbol: string;
  color: string;
  polylinePoints: string;
  lastPct: number | null;
  tagY: number | null;
  clamped: 'top' | 'bottom' | null;
}

const TAG_PADDING_Y = 12;
const TAG_MIN_SPACING_Y = 20;

function resolveTagPositions(
  items: Array<{ symbol: string; rawY: number }>,
  paneHeight: number
): Map<string, { y: number; clamped: 'top' | 'bottom' | null }> {
  const minY = TAG_PADDING_Y;
  const maxY = Math.max(minY, paneHeight - TAG_PADDING_Y);

  const sorted = items
    .map((item) => {
      const clamped: 'top' | 'bottom' | null =
        item.rawY < minY ? 'top' : item.rawY > maxY ? 'bottom' : null;
      const y = Math.max(minY, Math.min(maxY, item.rawY));
      return { symbol: item.symbol, y, clamped };
    })
    .sort((a, b) => a.y - b.y);

  // Forward pass: push overlapping tags downward
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].y - sorted[i - 1].y < TAG_MIN_SPACING_Y) {
      sorted[i].y = sorted[i - 1].y + TAG_MIN_SPACING_Y;
    }
  }

  // Backward pass: clamp inside bottom bound and push upward if needed
  if (sorted.length > 0 && sorted[sorted.length - 1].y > maxY) {
    sorted[sorted.length - 1].y = maxY;
    for (let i = sorted.length - 2; i >= 0; i--) {
      if (sorted[i + 1].y - sorted[i].y < TAG_MIN_SPACING_Y) {
        sorted[i].y = Math.max(minY, sorted[i + 1].y - TAG_MIN_SPACING_Y);
      }
    }
  }

  const out = new Map<string, { y: number; clamped: 'top' | 'bottom' | null }>();
  for (const item of sorted) {
    out.set(item.symbol, { y: Math.max(minY, Math.min(maxY, item.y)), clamped: item.clamped });
  }
  return out;
}

export function CompareOverlayLayer({
  chart,
  containerEl,
  activeSymbol,
  interval,
  overlays,
  projectionTick,
  barCount,
  topOffsetPx = 48,
  onLegendHeightChange,
  onToggleVisibility,
  onRemoveOverlay,
  onClearAll,
  onOpenRatio,
}: CompareOverlayLayerProps) {
  const [seriesBySymbol, setSeriesBySymbol] = useState<Record<string, OverlayFetchStatus>>({});
  const alignedCacheRef = useRef<
    Map<string, { sig: string; closes: Array<number | null> }>
  >(new Map());
  const legendStripRef = useRef<HTMLDivElement | null>(null);
  const onLegendHeightChangeRef = useRef(onLegendHeightChange);
  onLegendHeightChangeRef.current = onLegendHeightChange;

  useEffect(() => {
    const el = legendStripRef.current;
    if (!el || overlays.length === 0) {
      onLegendHeightChangeRef.current?.(0);
      return;
    }
    const reportHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      onLegendHeightChangeRef.current?.(h);
    };
    reportHeight();
    const ro = new ResizeObserver(reportHeight);
    ro.observe(el);
    return () => {
      ro.disconnect();
      onLegendHeightChangeRef.current?.(0);
    };
  }, [overlays.length]);

  const activeSymbolsToFetch = useMemo(() => {
    return overlays
      .filter((item) => item.visible && item.symbol !== activeSymbol)
      .map((item) => item.symbol);
  }, [overlays, activeSymbol]);

  const fetchSignature = activeSymbolsToFetch.join('|');

  useEffect(() => {
    if (activeSymbolsToFetch.length === 0) return;
    let cancelled = false;

    for (const sym of activeSymbolsToFetch) {
      const cacheKey = `${sym}::${interval}`;
      const cached = overlayBarsCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < OVERLAY_CACHE_TTL_MS) {
        setSeriesBySymbol((prev) => ({
          ...prev,
          [sym]: { bars: cached.bars, loading: false, error: null },
        }));
        continue;
      }

      setSeriesBySymbol((prev) => ({
        ...prev,
        [sym]: {
          bars: prev[sym]?.bars ?? [],
          loading: true,
          error: null,
        },
      }));

      fetchOverlayBarsCached(sym, interval)
        .then((bars) => {
          if (cancelled) return;
          setSeriesBySymbol((prev) => ({
            ...prev,
            [sym]: { bars, loading: false, error: null },
          }));
        })
        .catch((err) => {
          if (cancelled) return;
          setSeriesBySymbol((prev) => ({
            ...prev,
            [sym]: {
              bars: [],
              loading: false,
              error: err instanceof Error ? err.message : 'Failed to load',
            },
          }));
        });
    }

    return () => {
      cancelled = true;
    };
  }, [fetchSignature, interval]);

  // Compute aligned projection on every render / projectionTick / barCount change
  const projection = useMemo(() => {
    // Reference projectionTick and barCount so React recomputes on viewport/bar changes
    void projectionTick;
    void barCount;

    if (!chart || !containerEl || overlays.length === 0) {
      return null;
    }

    const paneRect = getCandlePaneRect(chart, containerEl);
    if (!paneRect || paneRect.width <= 0 || paneRect.height <= 0) {
      return null;
    }

    const dataList = chart.getDataList() as OhlcBar[];
    if (dataList.length === 0) {
      return {
        paneRect,
        mainVisiblePct: null as number | null,
        anchorY: null as number | null,
        series: [] as ProjectedOverlaySeries[],
        pctBySymbol: {} as Record<string, number | null>,
      };
    }

    const visibleRange = chart.getVisibleRange();
    const fromIdx = Math.max(0, Math.min(dataList.length - 1, Math.floor(visibleRange.from)));
    const toIdx = Math.max(fromIdx, Math.min(dataList.length - 1, Math.ceil(visibleRange.to) - 1));

    // Find leftmost valid positive main close in visible range
    let mainAnchorIdx = -1;
    let mainAnchorPrice = 0;
    for (let i = fromIdx; i <= toIdx; i++) {
      const c = dataList[i]?.close;
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
        mainAnchorIdx = i;
        mainAnchorPrice = c;
        break;
      }
    }

    let mainLastClose = 0;
    for (let i = toIdx; i >= fromIdx; i--) {
      const c = dataList[i]?.close;
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
        mainLastClose = c;
        break;
      }
    }

    const mainVisiblePct =
      mainAnchorPrice > 0 && mainLastClose > 0
        ? ((mainLastClose - mainAnchorPrice) / mainAnchorPrice) * 100
        : null;

    let anchorY: number | null = null;
    if (mainAnchorIdx >= 0 && mainAnchorPrice > 0) {
      const anchorPx = chart.convertToPixel(
        [{ dataIndex: mainAnchorIdx, value: mainAnchorPrice }],
        { paneId: 'candle_pane', absolute: true }
      );
      const pt = Array.isArray(anchorPx) ? anchorPx[0] : anchorPx;
      if (pt && typeof pt.y === 'number' && Number.isFinite(pt.y)) {
        const localY = pt.y - paneRect.top;
        if (localY >= 0 && localY <= paneRect.height) {
          anchorY = localY;
        }
      }
    }

    const dataSig = `${interval}:${dataList.length}:${dataList[0].timestamp}:${dataList[dataList.length - 1].timestamp}`;
    const rawProjected: Array<{
      symbol: string;
      color: string;
      polylinePoints: string;
      lastPct: number | null;
      rawTagY: number | null;
    }> = [];
    const pctBySymbol: Record<string, number | null> = {};

    for (const item of overlays) {
      if (!item.visible || item.symbol === activeSymbol) continue;
      const entry = seriesBySymbol[item.symbol];
      if (!entry || entry.bars.length === 0) {
        pctBySymbol[item.symbol] = null;
        continue;
      }

      const overlaySig = `${dataSig}:${entry.bars.length}:${entry.bars[0].timestamp}:${entry.bars[entry.bars.length - 1].timestamp}`;
      const cachedAligned = alignedCacheRef.current.get(item.symbol);
      let alignedCloses: Array<number | null>;
      if (cachedAligned && cachedAligned.sig === overlaySig) {
        alignedCloses = cachedAligned.closes;
      } else {
        alignedCloses = alignOverlayCloseSeries(dataList, entry.bars, interval);
        alignedCacheRef.current.set(item.symbol, { sig: overlaySig, closes: alignedCloses });
      }

      if (mainAnchorPrice <= 0) {
        pctBySymbol[item.symbol] = null;
        continue;
      }

      // Find leftmost valid positive overlay close in visible range
      let compAnchorPrice = 0;
      for (let i = fromIdx; i <= toIdx; i++) {
        const v = alignedCloses[i];
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          compAnchorPrice = v;
          break;
        }
      }
      if (compAnchorPrice <= 0) {
        pctBySymbol[item.symbol] = null;
        continue;
      }

      const pointsToConvert: Array<{ dataIndex: number; value: number }> = [];
      let lastPct: number | null = null;

      // Downsample gently only if > 600 visible bars to keep SVG rendering crisp & instant
      const visibleSpan = toIdx - fromIdx + 1;
      const step = visibleSpan > 600 ? Math.ceil(visibleSpan / 600) : 1;

      for (let i = fromIdx; i <= toIdx; i += step) {
        const v = alignedCloses[i];
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
        const pct = (v - compAnchorPrice) / compAnchorPrice;
        const mappedPrice = mainAnchorPrice * (1 + pct);
        if (!Number.isFinite(mappedPrice) || mappedPrice <= 0) continue;
        pointsToConvert.push({ dataIndex: i, value: mappedPrice });
        lastPct = pct * 100;
      }

      // Always include the rightmost visible bar if step skipped it
      if (step > 1) {
        const vLast = alignedCloses[toIdx];
        if (typeof vLast === 'number' && Number.isFinite(vLast) && vLast > 0) {
          const pct = (vLast - compAnchorPrice) / compAnchorPrice;
          const mappedPrice = mainAnchorPrice * (1 + pct);
          if (Number.isFinite(mappedPrice) && mappedPrice > 0) {
            pointsToConvert.push({ dataIndex: toIdx, value: mappedPrice });
            lastPct = pct * 100;
          }
        }
      }

      pctBySymbol[item.symbol] = lastPct;

      if (pointsToConvert.length === 0) continue;

      const converted = chart.convertToPixel(pointsToConvert, {
        paneId: 'candle_pane',
        absolute: true,
      });
      const coords = Array.isArray(converted) ? converted : [converted];

      const svgPairs: string[] = [];
      let rawTagY: number | null = null;
      for (const coord of coords) {
        if (
          !coord ||
          typeof coord.x !== 'number' ||
          !Number.isFinite(coord.x) ||
          typeof coord.y !== 'number' ||
          !Number.isFinite(coord.y)
        ) {
          continue;
        }
        const lx = coord.x - paneRect.left;
        const ly = coord.y - paneRect.top;
        svgPairs.push(`${lx.toFixed(1)},${ly.toFixed(1)}`);
        rawTagY = ly;
      }

      if (svgPairs.length > 0) {
        rawProjected.push({
          symbol: item.symbol,
          color: item.color,
          polylinePoints: svgPairs.join(' '),
          lastPct,
          rawTagY,
        });
      }
    }

    const tagInputs = rawProjected
      .filter((s): s is typeof s & { rawTagY: number } => s.rawTagY !== null)
      .map((s) => ({ symbol: s.symbol, rawY: s.rawTagY }));
    const resolvedTags = resolveTagPositions(tagInputs, paneRect.height);

    const series: ProjectedOverlaySeries[] = rawProjected.map((s) => {
      const tag = resolvedTags.get(s.symbol);
      return {
        symbol: s.symbol,
        color: s.color,
        polylinePoints: s.polylinePoints,
        lastPct: s.lastPct,
        tagY: tag ? tag.y : null,
        clamped: tag ? tag.clamped : null,
      };
    });

    return {
      paneRect,
      mainVisiblePct,
      anchorY,
      series,
      pctBySymbol,
    };
  }, [chart, containerEl, overlays, activeSymbol, interval, seriesBySymbol, projectionTick, barCount]);

  if (overlays.length === 0) return null;

  const activeIsRatio = isRatioSymbol(activeSymbol);

  return (
    <>
      {/* Strictly Clipped SVG Polylines + Right-Edge Clamped % Tags inside Candle Plot Rect */}
      {projection && (
        <div
          aria-hidden="true"
          data-testid="compare-overlay-canvas"
          style={{
            left: `${projection.paneRect.left}px`,
            top: `${projection.paneRect.top}px`,
            width: `${projection.paneRect.width}px`,
            height: `${projection.paneRect.height}px`,
          }}
          className="pointer-events-none absolute z-[6] overflow-hidden select-none"
        >
          <svg
            width={projection.paneRect.width}
            height={projection.paneRect.height}
            viewBox={`0 0 ${projection.paneRect.width} ${projection.paneRect.height}`}
            className="block h-full w-full"
          >
            <defs>
              <clipPath id="vinnieview-compare-plot-clip">
                <rect
                  x={0}
                  y={0}
                  width={projection.paneRect.width}
                  height={projection.paneRect.height}
                />
              </clipPath>
            </defs>
            <g clipPath="url(#vinnieview-compare-plot-clip)">
              {projection.anchorY !== null && (
                <line
                  x1={0}
                  y1={projection.anchorY}
                  x2={projection.paneRect.width}
                  y2={projection.anchorY}
                  stroke="#787b86"
                  strokeOpacity={0.28}
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
              )}
              {projection.series.map((s) => (
                <polyline
                  key={s.symbol}
                  points={s.polylinePoints}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={1.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeOpacity={0.94}
                />
              ))}
            </g>
          </svg>

          {/* Clamped Right-Edge % Tags positioned strictly LEFT of the price axis */}
          {projection.series.map((s) => {
            if (s.tagY === null || s.lastPct === null) return null;
            const clampCue = s.clamped === 'top' ? '▲ ' : s.clamped === 'bottom' ? '▼ ' : '';
            return (
              <div
                key={`tag-${s.symbol}`}
                data-testid={`compare-tag-${s.symbol}`}
                style={{
                  top: `${s.tagY}px`,
                  backgroundColor: s.color,
                }}
                className="absolute right-1.5 -translate-y-1/2 rounded-[3px] px-1.5 py-[1px] font-mono text-[10px] font-semibold leading-tight text-[#0b0e11] shadow-sm tabular-nums whitespace-nowrap"
              >
                {clampCue}
                {formatSymbolDisplay(s.symbol).split('/')[0]} {formatPercent(s.lastPct)}
              </div>
            );
          })}
        </div>
      )}

      {/* Top-Left Compact Compare Legend Strip with 1-Click Clear */}
      <div
        ref={legendStripRef}
        data-testid="compare-legend-strip"
        style={{ top: `${topOffsetPx}px` }}
        className="pointer-events-none absolute left-2.5 right-[92px] z-10 flex flex-wrap items-center gap-1.5 select-none"
      >
        {/* Main Symbol Baseline % */}
        {projection?.mainVisiblePct !== null && projection?.mainVisiblePct !== undefined && (
          <div className="pointer-events-none flex items-center gap-1 rounded border border-[#2a2e39]/80 bg-[#131722]/85 px-1.5 py-0.5 font-mono text-[10px] text-[#d1d4dc] tabular-nums">
            <span className="font-semibold text-white">{formatSymbolDisplay(activeSymbol)}</span>
            <span
              className={
                projection.mainVisiblePct >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
              }
            >
              {formatPercent(projection.mainVisiblePct)}
            </span>
          </div>
        )}

        {/* Compared Overlay Chips */}
        {overlays.map((item) => {
          const isSameAsMain = item.symbol === activeSymbol;
          const status = seriesBySymbol[item.symbol];
          const pct = projection?.pctBySymbol[item.symbol] ?? null;
          const ratioTarget =
            !activeIsRatio && !isSameAsMain ? buildRatioSymbol(activeSymbol, item.symbol) : null;

          return (
            <div
              key={item.symbol}
              data-testid={`compare-legend-${item.symbol}`}
              className={`pointer-events-none flex items-center gap-1 rounded border border-[#2a2e39]/90 bg-[#131722]/90 px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                item.visible && !isSameAsMain ? 'text-[#d1d4dc]' : 'text-[#5d606b]'
              }`}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: item.color,
                  opacity: item.visible && !isSameAsMain ? 1 : 0.35,
                }}
              />
              <span className={item.visible && !isSameAsMain ? 'font-semibold' : 'line-through'}>
                {formatSymbolDisplay(item.symbol)}
              </span>

              {isSameAsMain ? (
                <span className="text-[9px] text-[#787b86]">Main</span>
              ) : status?.loading ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin text-[#787b86]" />
              ) : status?.error ? (
                <span className="text-[9px] text-[#f23645]" title={status.error}>
                  Err
                </span>
              ) : pct !== null ? (
                <span
                  className={`tabular-nums ${
                    pct >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                  }`}
                >
                  {formatPercent(pct)}
                </span>
              ) : null}

              {ratioTarget && onOpenRatio && (
                <button
                  type="button"
                  title={`Open Ratio Chart (${formatSymbolDisplay(ratioTarget)})`}
                  onClick={() => onOpenRatio(ratioTarget)}
                  className="pointer-events-auto ml-0.5 rounded p-0.5 text-[#787b86] hover:bg-[#1e222d] hover:text-[#5b8cff]"
                >
                  <ArrowLeftRight className="h-2.5 w-2.5" />
                </button>
              )}

              <button
                type="button"
                title={item.visible ? 'Hide overlay' : 'Show overlay'}
                onClick={() => onToggleVisibility(item.symbol)}
                className="pointer-events-auto rounded p-0.5 text-[#787b86] hover:bg-[#1e222d] hover:text-white"
              >
                {item.visible ? (
                  <Eye className="h-2.5 w-2.5" />
                ) : (
                  <EyeOff className="h-2.5 w-2.5" />
                )}
              </button>

              <button
                type="button"
                title={`Remove ${formatSymbolDisplay(item.symbol)}`}
                onClick={() => onRemoveOverlay(item.symbol)}
                className="pointer-events-auto rounded p-0.5 text-[#787b86] hover:bg-[#1e222d] hover:text-[#f23645]"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </div>
          );
        })}

        {/* Inline 1-Click Clear Action */}
        <button
          type="button"
          data-testid="compare-legend-clear"
          onClick={onClearAll}
          className="pointer-events-auto rounded border border-[#2a2e39]/80 bg-[#131722]/90 px-1.5 py-0.5 text-[10px] font-medium text-[#868993] transition-colors hover:border-[#f23645]/50 hover:bg-[#1e222d] hover:text-[#f23645]"
        >
          Clear
        </button>
      </div>
    </>
  );
}
