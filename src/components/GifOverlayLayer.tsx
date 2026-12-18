import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, Lock } from 'lucide-react';
import type { Chart } from 'klinecharts';
import type { SerializedDrawing, SerializedPoint } from '../types/trading';
import {
  isValidGiphyMediaUrl,
  MAX_GIF_WIDTH,
  MIN_GIF_WIDTH,
  sanitizeGifExtendData,
} from '../utils/storage';

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

interface PaneRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface ActiveGifDrag {
  id: string;
  mode: 'move' | 'resize';
  corner?: ResizeCorner;
  aspectRatio: number;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  originWidth: number;
  liveX: number;
  liveY: number;
  liveWidth: number;
  moved: boolean;
}

interface GifOverlayLayerProps {
  chart: Chart | null;
  containerEl: HTMLDivElement | null;
  drawings: SerializedDrawing[];
  selectedId: string | null;
  drawingsHidden: boolean;
  projectionTick: number;
  onSelect: (drawing: SerializedDrawing) => void;
  onMoveCommit: (id: string, point: SerializedPoint) => void;
  onResizeCommit: (id: string, width: number) => void;
}

function estimateBarIntervalMs(bars: Array<{ timestamp: number }>): number {
  if (bars.length < 2) return 60_000;
  const start = Math.max(1, bars.length - 10);
  let sum = 0;
  let count = 0;
  for (let i = start; i < bars.length; i++) {
    const diff = bars[i].timestamp - bars[i - 1].timestamp;
    if (diff > 0 && Number.isFinite(diff)) {
      sum += diff;
      count++;
    }
  }
  return count > 0 ? Math.round(sum / count) : 60_000;
}

export function getCandlePaneRect(chart: Chart | null, containerEl: HTMLDivElement | null): PaneRect | null {
  if (!chart || !containerEl) return null;
  const mainSize = chart.getSize('candle_pane', 'main');
  if (mainSize && mainSize.width > 0 && mainSize.height > 0) {
    return {
      left: mainSize.left,
      top: mainSize.top,
      width: mainSize.width,
      height: mainSize.height,
    };
  }
  const w = containerEl.clientWidth;
  const h = containerEl.clientHeight;
  if (w <= 0 || h <= 0) return null;
  return {
    left: 0,
    top: 0,
    width: Math.max(0, w - 72),
    height: Math.max(0, h - 28),
  };
}

export function convertCanvasPixelToPoint(
  chart: Chart,
  absX: number,
  absY: number
): SerializedPoint | null {
  const converted = chart.convertFromPixel([{ x: absX, y: absY }], {
    paneId: 'candle_pane',
    absolute: true,
  });
  const pt = Array.isArray(converted) ? converted[0] : converted;
  if (!pt || typeof pt.value !== 'number' || !Number.isFinite(pt.value)) {
    return null;
  }

  let timestamp =
    typeof pt.timestamp === 'number' && Number.isFinite(pt.timestamp) ? pt.timestamp : undefined;

  if (timestamp === undefined && typeof pt.dataIndex === 'number' && Number.isFinite(pt.dataIndex)) {
    const bars = chart.getDataList();
    if (bars.length > 0) {
      const barMs = estimateBarIntervalMs(bars);
      if (pt.dataIndex >= bars.length - 1) {
        const last = bars[bars.length - 1];
        timestamp = last.timestamp + Math.round((pt.dataIndex - (bars.length - 1)) * barMs);
      } else if (pt.dataIndex <= 0) {
        const first = bars[0];
        timestamp = first.timestamp + Math.round(pt.dataIndex * barMs);
      } else {
        const clamped = Math.max(0, Math.min(bars.length - 1, Math.round(pt.dataIndex)));
        timestamp = bars[clamped].timestamp;
      }
    }
  }

  if (timestamp === undefined || !Number.isFinite(timestamp)) {
    return null;
  }

  return {
    timestamp: Math.round(timestamp),
    value: pt.value,
  };
}

function projectPointToPaneLocal(
  chart: Chart,
  point: SerializedPoint,
  paneRect: PaneRect
): { x: number; y: number } | null {
  if (typeof point.value !== 'number' || !Number.isFinite(point.value)) return null;

  const bars = chart.getDataList();
  let coord: { x?: number; y?: number } | undefined;

  // Prefer direct timestamp lookup when within loaded bar history
  if (typeof point.timestamp === 'number' && Number.isFinite(point.timestamp)) {
    const direct = chart.convertToPixel(
      [{ timestamp: point.timestamp, value: point.value }],
      { paneId: 'candle_pane', absolute: true }
    );
    coord = Array.isArray(direct) ? direct[0] : direct;

    // Fallback for future/past timestamps outside exact candle timestamps or across timeframe switches
    if (
      (!coord || typeof coord.x !== 'number' || !Number.isFinite(coord.x)) &&
      bars.length > 0
    ) {
      const barMs = estimateBarIntervalMs(bars);
      let dataIndex: number;
      const firstTs = bars[0].timestamp;
      const lastTs = bars[bars.length - 1].timestamp;

      if (point.timestamp <= firstTs) {
        dataIndex = (point.timestamp - firstTs) / barMs;
      } else if (point.timestamp >= lastTs) {
        dataIndex = bars.length - 1 + (point.timestamp - lastTs) / barMs;
      } else {
        // Binary search for nearest bar bracketing timestamp
        let lo = 0;
        let hi = bars.length - 1;
        while (lo < hi - 1) {
          const mid = (lo + hi) >> 1;
          if (bars[mid].timestamp <= point.timestamp) lo = mid;
          else hi = mid;
        }
        const span = bars[hi].timestamp - bars[lo].timestamp;
        const frac = span > 0 ? (point.timestamp - bars[lo].timestamp) / span : 0;
        dataIndex = lo + Math.max(0, Math.min(1, frac));
      }

      const fallback = chart.convertToPixel(
        [{ dataIndex, value: point.value }],
        { paneId: 'candle_pane', absolute: true }
      );
      coord = Array.isArray(fallback) ? fallback[0] : fallback;
    }
  }

  if (
    !coord ||
    typeof coord.x !== 'number' ||
    !Number.isFinite(coord.x) ||
    typeof coord.y !== 'number' ||
    !Number.isFinite(coord.y)
  ) {
    return null;
  }

  return {
    x: coord.x - paneRect.left,
    y: coord.y - paneRect.top,
  };
}

const RESIZE_CORNERS: Array<{
  corner: ResizeCorner;
  posClass: string;
  cursorClass: string;
  label: string;
}> = [
  { corner: 'nw', posClass: '-top-1.5 -left-1.5', cursorClass: 'cursor-nwse-resize', label: 'Resize top-left' },
  { corner: 'ne', posClass: '-top-1.5 -right-1.5', cursorClass: 'cursor-nesw-resize', label: 'Resize top-right' },
  { corner: 'sw', posClass: '-bottom-1.5 -left-1.5', cursorClass: 'cursor-nesw-resize', label: 'Resize bottom-left' },
  { corner: 'se', posClass: '-bottom-1.5 -right-1.5', cursorClass: 'cursor-nwse-resize', label: 'Resize bottom-right' },
];

export function GifOverlayLayer({
  chart,
  containerEl,
  drawings,
  selectedId,
  drawingsHidden,
  projectionTick,
  onSelect,
  onMoveCommit,
  onResizeCommit,
}: GifOverlayLayerProps) {
  const [activeDrag, setActiveDrag] = useState<ActiveGifDrag | null>(null);
  const activeDragRef = useRef<ActiveGifDrag | null>(null);
  const [brokenIds, setBrokenIds] = useState<Record<string, boolean>>({});

  activeDragRef.current = activeDrag;

  // Bind global pointermove / pointerup while dragging or resizing a GIF marker
  const isInteracting = activeDrag !== null;

  useEffect(() => {
    if (!isInteracting) return;

    const handlePointerMove = (e: PointerEvent) => {
      const current = activeDragRef.current;
      if (!current) return;
      const dx = e.clientX - current.startClientX;
      const dy = e.clientY - current.startClientY;

      if (current.mode === 'move') {
        const moved = current.moved || Math.hypot(dx, dy) > 2;
        const next: ActiveGifDrag = {
          ...current,
          liveX: current.originX + dx,
          liveY: current.originY + dy,
          moved,
        };
        activeDragRef.current = next;
        setActiveDrag(next);
      } else if (current.mode === 'resize' && current.corner) {
        const signX = current.corner === 'ne' || current.corner === 'se' ? 1 : -1;
        const signY = current.corner === 'se' || current.corner === 'sw' ? 1 : -1;
        const deltaWidth = Math.round(signX * dx + signY * dy * current.aspectRatio);
        const liveWidth = Math.max(
          MIN_GIF_WIDTH,
          Math.min(MAX_GIF_WIDTH, current.originWidth + deltaWidth)
        );
        const moved = current.moved || Math.abs(deltaWidth) > 1;
        const next: ActiveGifDrag = {
          ...current,
          liveWidth,
          moved,
        };
        activeDragRef.current = next;
        setActiveDrag(next);
      }
    };

    const handlePointerUp = () => {
      const finished = activeDragRef.current;
      activeDragRef.current = null;
      setActiveDrag(null);
      if (!finished || !finished.moved || !chart) return;

      const paneRect = getCandlePaneRect(chart, containerEl);
      if (!paneRect) return;

      if (finished.mode === 'move') {
        const nextPoint = convertCanvasPixelToPoint(
          chart,
          finished.liveX + paneRect.left,
          finished.liveY + paneRect.top
        );
        if (nextPoint) {
          onMoveCommit(finished.id, nextPoint);
        }
      } else if (finished.mode === 'resize') {
        if (finished.liveWidth !== finished.originWidth) {
          onResizeCommit(finished.id, finished.liveWidth);
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isInteracting, chart, containerEl, onMoveCommit, onResizeCommit]);

  // Reference projectionTick so React re-projects whenever the chart scrolls/zooms/resizes
  void projectionTick;

  if (drawingsHidden || !chart || !containerEl || drawings.length === 0) {
    return null;
  }

  const paneRect = getCandlePaneRect(chart, containerEl);
  if (!paneRect || paneRect.width <= 0 || paneRect.height <= 0) {
    return null;
  }

  return (
    <div
      data-testid="gif-overlay-layer"
      className="pointer-events-none absolute z-[12] overflow-hidden select-none"
      style={{
        left: `${paneRect.left}px`,
        top: `${paneRect.top}px`,
        width: `${paneRect.width}px`,
        height: `${paneRect.height}px`,
      }}
    >
      {drawings.map((drawing) => {
        const gifData = sanitizeGifExtendData(drawing.extendData);
        const anchor = drawing.points[0];
        if (!gifData || !anchor || !isValidGiphyMediaUrl(gifData.url)) {
          return null;
        }

        const projected = projectPointToPaneLocal(chart, anchor, paneRect);
        if (!projected) return null;

        const draggingThis = activeDrag?.id === drawing.id ? activeDrag : null;
        const centerX = draggingThis ? draggingThis.liveX : projected.x;
        const centerY = draggingThis ? draggingThis.liveY : projected.y;
        const width = draggingThis ? draggingThis.liveWidth : gifData.width;
        const height = Math.max(24, Math.round(width / gifData.aspectRatio));

        // Skip rendering if completely outside the clipped pane bounds with generous buffer
        if (
          centerX + width / 2 < -40 ||
          centerX - width / 2 > paneRect.width + 40 ||
          centerY + height / 2 < -40 ||
          centerY - height / 2 > paneRect.height + 40
        ) {
          return null;
        }

        const isSelected = selectedId === drawing.id;
        const isLocked = drawing.lock;
        const isSticker = gifData.mediaType === 'sticker';
        const isBroken = Boolean(brokenIds[drawing.id]);

        const handleBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          onSelect(drawing);
          if (isLocked) return;

          const start: ActiveGifDrag = {
            id: drawing.id,
            mode: 'move',
            aspectRatio: gifData.aspectRatio,
            startClientX: e.clientX,
            startClientY: e.clientY,
            originX: centerX,
            originY: centerY,
            originWidth: width,
            liveX: centerX,
            liveY: centerY,
            liveWidth: width,
            moved: false,
          };
          activeDragRef.current = start;
          setActiveDrag(start);
        };

        const handleCornerPointerDown = (
          corner: ResizeCorner,
          e: React.PointerEvent<HTMLButtonElement>
        ) => {
          if (e.button !== 0 || isLocked) return;
          e.stopPropagation();
          e.preventDefault();
          onSelect(drawing);

          const start: ActiveGifDrag = {
            id: drawing.id,
            mode: 'resize',
            corner,
            aspectRatio: gifData.aspectRatio,
            startClientX: e.clientX,
            startClientY: e.clientY,
            originX: centerX,
            originY: centerY,
            originWidth: width,
            liveX: centerX,
            liveY: centerY,
            liveWidth: width,
            moved: false,
          };
          activeDragRef.current = start;
          setActiveDrag(start);
        };

        return (
          <div
            key={drawing.id}
            data-testid={`gif-marker-${drawing.id}`}
            role="button"
            tabIndex={-1}
            aria-label={`${gifData.title} chart ${isSticker ? 'sticker' : 'GIF'}`}
            onPointerDown={handleBodyPointerDown}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              left: `${Math.round(centerX - width / 2)}px`,
              top: `${Math.round(centerY - height / 2)}px`,
              width: `${width}px`,
              height: `${height}px`,
              zIndex: isSelected ? 20 : 10,
            }}
            className={`group pointer-events-auto absolute touch-none transition-shadow ${
              isLocked
                ? 'cursor-default'
                : draggingThis?.mode === 'move'
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
            } ${
              isSelected
                ? 'rounded-[3px] ring-[1.5px] ring-[#2962ff] shadow-[0_0_0_1px_rgba(19,23,34,0.8)]'
                : 'hover:ring-1 hover:ring-[#2962ff]/60 hover:ring-offset-0'
            }`}
          >
            {isBroken ? (
              <div
                className="flex h-full w-full flex-col items-center justify-center gap-1 rounded border border-[#2a2e39] bg-[#131722]/90 px-2 text-center text-[10px] text-[#868993]"
                style={{ opacity: gifData.opacity }}
              >
                <ImageOff className="h-4 w-4 text-[#5d606b]" />
                <span className="truncate max-w-full">{gifData.title}</span>
              </div>
            ) : (
              <img
                src={gifData.url}
                alt={gifData.title}
                referrerPolicy="no-referrer"
                draggable={false}
                onError={() =>
                  setBrokenIds((prev) => ({
                    ...prev,
                    [drawing.id]: true,
                  }))
                }
                style={{ opacity: gifData.opacity }}
                className={`h-full w-full object-contain select-none ${
                  isSticker
                    ? 'drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)]'
                    : 'rounded-[2px] shadow-[0_3px_12px_rgba(0,0,0,0.45)]'
                }`}
              />
            )}

            {/* Lock indicator badge when selected & locked */}
            {isSelected && isLocked && (
              <span
                title="Locked"
                className="pointer-events-none absolute -top-2 -right-2 flex h-4 w-4 items-center justify-center rounded-full border border-[#f59e0b]/60 bg-[#131722] text-[#f59e0b] shadow"
              >
                <Lock className="h-2.5 w-2.5" />
              </span>
            )}

            {/* Live dimension badge while resizing */}
            {draggingThis?.mode === 'resize' && (
              <div className="pointer-events-none absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-[#2a2e39] bg-[#131722]/95 px-1.5 py-0.5 font-mono text-[10px] text-[#d1d4dc] tabular-nums shadow">
                {width}×{height}
              </div>
            )}

            {/* 4 Corner Resize Handles when selected and unlocked */}
            {isSelected &&
              !isLocked &&
              RESIZE_CORNERS.map((item) => (
                <button
                  key={item.corner}
                  type="button"
                  data-testid={`gif-resize-${item.corner}`}
                  aria-label={item.label}
                  title="Drag corner to resize"
                  onPointerDown={(e) => handleCornerPointerDown(item.corner, e)}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute ${item.posClass} ${item.cursorClass} z-30 h-2.5 w-2.5 rounded-[2px] border border-white bg-[#2962ff] shadow-sm transition-transform hover:scale-125`}
                />
              ))}
          </div>
        );
      })}
    </div>
  );
}
