import React, { useEffect, useRef, useState } from 'react';
import {
  Copy,
  FlipHorizontal2,
  ImageOff,
  Lock,
  RotateCcw,
  RotateCw,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { Chart } from 'klinecharts';
import type { SerializedDrawing, SerializedPoint } from '../types/trading';
import {
  GIF_OPACITY_PRESETS,
  isValidGiphyMediaUrl,
  MAX_EMOJI_FONT_SIZE,
  MAX_GIF_WIDTH,
  MIN_EMOJI_FONT_SIZE,
  MIN_GIF_WIDTH,
  MIN_STICKER_OPACITY,
  normalizeStickerRotation,
  sanitizeEmojiExtendData,
  sanitizeGifExtendData,
} from '../utils/storage';
import { getChartMarkerLabel } from '../utils/chartMarkerIcons';
import { ChartMarkerIcon } from './ChartMarkerIcon';

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

interface PaneRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StickerTransformPatch {
  size?: number;
  rotation?: number;
  flipX?: boolean;
  opacity?: number;
  lock?: boolean;
}

interface ActiveStickerDrag {
  id: string;
  kind: 'emojiMarker' | 'gifMarker';
  mode: 'move' | 'resize' | 'rotate';
  corner?: ResizeCorner;
  aspectRatio: number;
  minSize: number;
  maxSize: number;
  startClientX: number;
  startClientY: number;
  centerClientX: number;
  centerClientY: number;
  startRadius: number;
  startPointerAngle: number;
  originX: number;
  originY: number;
  originWidth: number;
  originRotation: number;
  liveX: number;
  liveY: number;
  liveWidth: number;
  liveRotation: number;
  shiftSnapping: boolean;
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
  onTransformCommit: (id: string, patch: StickerTransformPatch) => void;
  onClone: () => void;
  onDelete: () => void;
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

export function getCandlePaneRect(
  chart: Chart | null,
  containerEl: HTMLDivElement | null
): PaneRect | null {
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

  if (
    timestamp === undefined &&
    typeof pt.dataIndex === 'number' &&
    Number.isFinite(pt.dataIndex)
  ) {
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
  {
    corner: 'nw',
    posClass: '-top-2 -left-2',
    cursorClass: 'cursor-nwse-resize',
    label: 'Resize top-left',
  },
  {
    corner: 'ne',
    posClass: '-top-2 -right-2',
    cursorClass: 'cursor-nesw-resize',
    label: 'Resize top-right',
  },
  {
    corner: 'sw',
    posClass: '-bottom-2 -left-2',
    cursorClass: 'cursor-nesw-resize',
    label: 'Resize bottom-left',
  },
  {
    corner: 'se',
    posClass: '-bottom-2 -right-2',
    cursorClass: 'cursor-nwse-resize',
    label: 'Resize bottom-right',
  },
];

interface SelectedToolbarAnchor {
  drawing: SerializedDrawing;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotation: number;
  flipX: boolean;
  opacity: number;
}

export function GifOverlayLayer({
  chart,
  containerEl,
  drawings,
  selectedId,
  drawingsHidden,
  projectionTick,
  onSelect,
  onMoveCommit,
  onTransformCommit,
  onClone,
  onDelete,
}: GifOverlayLayerProps) {
  const [activeDrag, setActiveDrag] = useState<ActiveStickerDrag | null>(null);
  const activeDragRef = useRef<ActiveStickerDrag | null>(null);
  const [brokenGifIds, setBrokenGifIds] = useState<Record<string, boolean>>({});
  const [opacityMenuOpen, setOpacityMenuOpen] = useState(false);

  activeDragRef.current = activeDrag;

  // Close inline opacity popover when selection changes
  useEffect(() => {
    setOpacityMenuOpen(false);
  }, [selectedId]);

  // Bind global pointermove / pointerup while dragging, resizing, or rotating any sticker/GIF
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
        const next: ActiveStickerDrag = {
          ...current,
          liveX: current.originX + dx,
          liveY: current.originY + dy,
          moved,
        };
        activeDragRef.current = next;
        setActiveDrag(next);
      } else if (current.mode === 'resize') {
        // Radial scale from center works cleanly at any rotation angle and preserves aspect ratio
        const currentRadius = Math.hypot(
          e.clientX - current.centerClientX,
          e.clientY - current.centerClientY
        );
        const scale = currentRadius / Math.max(8, current.startRadius);
        const rawWidth = Math.round(current.originWidth * scale);
        const liveWidth = Math.max(current.minSize, Math.min(current.maxSize, rawWidth));
        const moved = current.moved || Math.abs(liveWidth - current.originWidth) > 0;
        const next: ActiveStickerDrag = {
          ...current,
          liveWidth,
          moved,
        };
        activeDragRef.current = next;
        setActiveDrag(next);
      } else if (current.mode === 'rotate') {
        const pointerAngle =
          (Math.atan2(e.clientY - current.centerClientY, e.clientX - current.centerClientX) * 180) /
          Math.PI;
        const rawRotation = normalizeStickerRotation(
          current.originRotation + (pointerAngle - current.startPointerAngle)
        );
        const liveRotation = e.shiftKey
          ? normalizeStickerRotation(Math.round(rawRotation / 15) * 15)
          : rawRotation;
        const moved = current.moved || liveRotation !== current.originRotation;
        const next: ActiveStickerDrag = {
          ...current,
          liveRotation,
          shiftSnapping: e.shiftKey,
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
          onTransformCommit(finished.id, { size: finished.liveWidth });
        }
      } else if (finished.mode === 'rotate') {
        if (finished.liveRotation !== finished.originRotation) {
          onTransformCommit(finished.id, { rotation: finished.liveRotation });
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isInteracting, chart, containerEl, onMoveCommit, onTransformCommit]);

  // Reference projectionTick so React re-projects whenever the chart scrolls/zooms/resizes
  void projectionTick;

  if (drawingsHidden || !chart || !containerEl || drawings.length === 0) {
    return null;
  }

  const paneRect = getCandlePaneRect(chart, containerEl);
  if (!paneRect || paneRect.width <= 0 || paneRect.height <= 0) {
    return null;
  }

  const containerRect = containerEl.getBoundingClientRect();
  let selectedToolbarAnchor: SelectedToolbarAnchor | null = null;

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
        const anchor = drawing.points[0];
        if (!anchor) return null;

        const isEmoji = drawing.name === 'emojiMarker';
        const isGif = drawing.name === 'gifMarker';
        if (!isEmoji && !isGif) return null;

        const emojiData = isEmoji ? sanitizeEmojiExtendData(drawing.extendData) : null;
        const gifData = isGif ? sanitizeGifExtendData(drawing.extendData) : null;
        if (isEmoji && !emojiData) return null;
        if (isGif && (!gifData || !isValidGiphyMediaUrl(gifData.url))) return null;

        const projected = projectPointToPaneLocal(chart, anchor, paneRect);
        if (!projected) return null;

        const draggingThis = activeDrag?.id === drawing.id ? activeDrag : null;
        const centerX = draggingThis ? draggingThis.liveX : projected.x;
        const centerY = draggingThis ? draggingThis.liveY : projected.y;

        const aspectRatio = isGif && gifData ? gifData.aspectRatio : 1;
        const baseWidth = isEmoji && emojiData ? emojiData.fontSize : gifData!.width;
        const width = draggingThis ? draggingThis.liveWidth : baseWidth;
        const height = isEmoji ? width : Math.max(24, Math.round(width / aspectRatio));

        const baseRotation = isEmoji && emojiData ? emojiData.rotation ?? 0 : gifData!.rotation ?? 0;
        const rotation = draggingThis ? draggingThis.liveRotation : baseRotation;
        const flipX = isEmoji && emojiData ? Boolean(emojiData.flipX) : Boolean(gifData!.flipX);
        const opacity = isEmoji && emojiData ? emojiData.opacity ?? 1 : gifData!.opacity;

        const minSize = isEmoji ? MIN_EMOJI_FONT_SIZE : MIN_GIF_WIDTH;
        const maxSize = isEmoji ? MAX_EMOJI_FONT_SIZE : MAX_GIF_WIDTH;

        // Skip rendering if completely outside the clipped pane bounds with generous rotation buffer
        const cullRadius = Math.hypot(width, height) / 2 + 48;
        if (
          centerX + cullRadius < 0 ||
          centerX - cullRadius > paneRect.width ||
          centerY + cullRadius < 0 ||
          centerY - cullRadius > paneRect.height
        ) {
          return null;
        }

        const isSelected = selectedId === drawing.id;
        const isLocked = drawing.lock;
        const isGifSticker = isGif && gifData?.mediaType === 'sticker';
        const isBrokenGif = isGif && Boolean(brokenGifIds[drawing.id]);

        if (isSelected) {
          selectedToolbarAnchor = {
            drawing,
            centerX,
            centerY,
            width,
            height,
            rotation,
            flipX,
            opacity,
          };
        }

        const getCenterClientCoords = () => ({
          centerClientX: containerRect.left + paneRect.left + centerX,
          centerClientY: containerRect.top + paneRect.top + centerY,
        });

        const handleBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          e.preventDefault();
          onSelect(drawing);
          if (isLocked) return;

          const { centerClientX, centerClientY } = getCenterClientCoords();
          const start: ActiveStickerDrag = {
            id: drawing.id,
            kind: isEmoji ? 'emojiMarker' : 'gifMarker',
            mode: 'move',
            aspectRatio,
            minSize,
            maxSize,
            startClientX: e.clientX,
            startClientY: e.clientY,
            centerClientX,
            centerClientY,
            startRadius: 1,
            startPointerAngle: 0,
            originX: centerX,
            originY: centerY,
            originWidth: width,
            originRotation: rotation,
            liveX: centerX,
            liveY: centerY,
            liveWidth: width,
            liveRotation: rotation,
            shiftSnapping: false,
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

          const { centerClientX, centerClientY } = getCenterClientCoords();
          const startRadius = Math.max(
            8,
            Math.hypot(e.clientX - centerClientX, e.clientY - centerClientY)
          );

          const start: ActiveStickerDrag = {
            id: drawing.id,
            kind: isEmoji ? 'emojiMarker' : 'gifMarker',
            mode: 'resize',
            corner,
            aspectRatio,
            minSize,
            maxSize,
            startClientX: e.clientX,
            startClientY: e.clientY,
            centerClientX,
            centerClientY,
            startRadius,
            startPointerAngle: 0,
            originX: centerX,
            originY: centerY,
            originWidth: width,
            originRotation: rotation,
            liveX: centerX,
            liveY: centerY,
            liveWidth: width,
            liveRotation: rotation,
            shiftSnapping: false,
            moved: false,
          };
          activeDragRef.current = start;
          setActiveDrag(start);
        };

        const handleRotatePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
          if (e.button !== 0 || isLocked) return;
          e.stopPropagation();
          e.preventDefault();
          onSelect(drawing);

          const { centerClientX, centerClientY } = getCenterClientCoords();
          const startPointerAngle =
            (Math.atan2(e.clientY - centerClientY, e.clientX - centerClientX) * 180) / Math.PI;

          const start: ActiveStickerDrag = {
            id: drawing.id,
            kind: isEmoji ? 'emojiMarker' : 'gifMarker',
            mode: 'rotate',
            aspectRatio,
            minSize,
            maxSize,
            startClientX: e.clientX,
            startClientY: e.clientY,
            centerClientX,
            centerClientY,
            startRadius: 1,
            startPointerAngle,
            originX: centerX,
            originY: centerY,
            originWidth: width,
            originRotation: rotation,
            liveX: centerX,
            liveY: centerY,
            liveWidth: width,
            liveRotation: rotation,
            shiftSnapping: e.shiftKey,
            moved: false,
          };
          activeDragRef.current = start;
          setActiveDrag(start);
        };

        const ariaLabel = isEmoji && emojiData
          ? `${emojiData.label || getChartMarkerLabel(emojiData.symbol)} chart sticker`
          : `${gifData!.title} chart ${isGifSticker ? 'sticker' : 'GIF'}`;

        // Ensure small emojis (e.g. 16-24px) still have crisp non-overlapping bounding visuals
        const showSelectionBox = isSelected;

        return (
          <div
            key={drawing.id}
            data-testid={isEmoji ? `emoji-marker-${drawing.id}` : `gif-marker-${drawing.id}`}
            role="button"
            tabIndex={-1}
            aria-label={ariaLabel}
            onPointerDown={handleBodyPointerDown}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              left: `${Math.round(centerX - width / 2)}px`,
              top: `${Math.round(centerY - height / 2)}px`,
              width: `${width}px`,
              height: `${height}px`,
              zIndex: isSelected ? 24 : 10,
              transform: rotation !== 0 ? `rotate(${rotation}deg)` : undefined,
              transformOrigin: 'center center',
            }}
            className={`group pointer-events-auto absolute touch-none ${
              isLocked
                ? 'cursor-default'
                : draggingThis?.mode === 'move'
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
            } ${
              showSelectionBox
                ? 'rounded-[3px] ring-[1.5px] ring-[#2962ff] shadow-[0_0_0_1px_rgba(19,23,34,0.85)]'
                : 'hover:ring-1 hover:ring-[#2962ff]/60'
            }`}
          >
            {/* Visual Artwork Container (handles opacity & horizontal flip independently from handles) */}
            <div
              className="flex h-full w-full items-center justify-center"
              style={{
                opacity,
                transform: flipX ? 'scaleX(-1)' : undefined,
              }}
            >
              {isEmoji && emojiData ? (
                <ChartMarkerIcon
                  symbol={emojiData.symbol}
                  size={width}
                  labelOverride={emojiData.label}
                  loading="eager"
                  className="h-full w-full"
                />
              ) : isBrokenGif && gifData ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1 rounded border border-[#2a2e39] bg-[#131722]/90 px-2 text-center text-[10px] text-[#868993]">
                  <ImageOff className="h-4 w-4 text-[#5d606b]" />
                  <span className="max-w-full truncate">{gifData.title}</span>
                </div>
              ) : gifData ? (
                <img
                  src={gifData.url}
                  alt={gifData.title}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  onError={() =>
                    setBrokenGifIds((prev) => ({
                      ...prev,
                      [drawing.id]: true,
                    }))
                  }
                  className={`h-full w-full object-contain select-none ${
                    isGifSticker
                      ? 'drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)]'
                      : 'rounded-[2px] shadow-[0_3px_12px_rgba(0,0,0,0.45)]'
                  }`}
                />
              ) : null}
            </div>

            {/* Lock indicator badge when selected & locked */}
            {isSelected && isLocked && (
              <span
                title="Locked"
                className="pointer-events-none absolute -top-2 -right-2 flex h-4 w-4 items-center justify-center rounded-full border border-[#f59e0b]/60 bg-[#131722] text-[#f59e0b] shadow"
              >
                <Lock className="h-2.5 w-2.5" />
              </span>
            )}

            {/* Top-Center Rotation Stem & Circular Handle (when selected & unlocked) */}
            {isSelected && !isLocked && (
              <>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-6 left-1/2 h-6 w-[1.5px] -translate-x-1/2 bg-[#2962ff]"
                />
                <button
                  type="button"
                  data-testid="sticker-rotate-handle"
                  aria-label="Drag to rotate (hold Shift for 15 degree snap)"
                  title="Drag to rotate (Shift = 15° snap)"
                  onPointerDown={handleRotatePointerDown}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute -top-9 left-1/2 z-30 flex h-5 w-5 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border-[1.5px] border-white bg-[#2962ff] text-white shadow-md transition-transform hover:scale-115 active:cursor-grabbing touch-none"
                >
                  <RotateCw className="h-2.5 w-2.5 stroke-[2.5]" />
                </button>
              </>
            )}

            {/* 4 Corner Aspect-Preserving Resize Handles (with generous touch hit area) */}
            {isSelected &&
              !isLocked &&
              RESIZE_CORNERS.map((item) => (
                <button
                  key={item.corner}
                  type="button"
                  data-testid={`sticker-resize-${item.corner}`}
                  aria-label={item.label}
                  title="Drag corner to resize"
                  onPointerDown={(e) => handleCornerPointerDown(item.corner, e)}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute ${item.posClass} ${item.cursorClass} z-30 flex h-4 w-4 items-center justify-center touch-none`}
                >
                  <span className="h-2.5 w-2.5 rounded-[2px] border border-white bg-[#2962ff] shadow-sm transition-transform hover:scale-125" />
                </button>
              ))}
          </div>
        );
      })}

      {/* Upright Live Feedback Pill While Resizing or Rotating */}
      {activeDrag && (activeDrag.mode === 'resize' || activeDrag.mode === 'rotate') && (
        <div
          data-testid="sticker-transform-tooltip"
          style={{
            left: `${Math.max(44, Math.min(paneRect.width - 44, Math.round(activeDrag.liveX)))}px`,
            top: `${Math.max(18, Math.min(paneRect.height - 28, Math.round(activeDrag.liveY + Math.hypot(activeDrag.liveWidth, activeDrag.liveWidth / activeDrag.aspectRatio) / 2 + 16)))}px`,
          }}
          className="pointer-events-none absolute z-40 -translate-x-1/2 whitespace-nowrap rounded border border-[#2962ff]/70 bg-[#131722]/95 px-2 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums shadow-lg"
        >
          {activeDrag.mode === 'rotate'
            ? `${activeDrag.liveRotation}°${activeDrag.shiftSnapping ? ' · snap' : ''}`
            : `${activeDrag.liveWidth}×${
                activeDrag.kind === 'emojiMarker'
                  ? activeDrag.liveWidth
                  : Math.max(24, Math.round(activeDrag.liveWidth / activeDrag.aspectRatio))
              }px`}
        </div>
      )}

      {/* Dynamic Compact Floating Toolbar (Anchored Above or Below Selected Sticker/GIF) */}
      {selectedToolbarAnchor && !activeDrag && (() => {
        const anchor = selectedToolbarAnchor as SelectedToolbarAnchor;
        const rad = (anchor.rotation * Math.PI) / 180;
        const aabbHalfH =
          (Math.abs(Math.sin(rad)) * anchor.width + Math.abs(Math.cos(rad)) * anchor.height) / 2;

        const toolbarHeight = 36;
        const toolbarEstWidth = 248;
        const topClearance = anchor.drawing.lock ? 14 : 44; // clears top rotation handle when unlocked
        const preferredAboveTop = Math.round(anchor.centerY - aabbHalfH - topClearance - toolbarHeight);
        const placeBelow = preferredAboveTop < 8;
        const top = placeBelow
          ? Math.max(
              8,
              Math.min(
                paneRect.height - toolbarHeight - 8,
                Math.round(anchor.centerY + aabbHalfH + 14)
              )
            )
          : preferredAboveTop;

        const clampedLeft = Math.max(
          8,
          Math.min(
            paneRect.width - toolbarEstWidth - 8,
            Math.round(anchor.centerX - toolbarEstWidth / 2)
          )
        );
        const opacityPct = Math.round(anchor.opacity * 100);

        return (
          <div
            data-testid="sticker-floating-toolbar"
            role="toolbar"
            aria-label="Sticker transform controls"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              left: `${clampedLeft}px`,
              top: `${top}px`,
            }}
            className="pointer-events-auto absolute z-40 flex h-9 items-center gap-1 rounded-md border border-[#2a2e39] bg-[#1e222d]/95 px-1.5 text-xs text-[#d1d4dc] shadow-xl backdrop-blur-md"
          >
            {/* Opacity Button + Inline Popover Slider & Presets */}
            <div className="relative">
              <button
                type="button"
                data-testid="sticker-opacity-trigger"
                aria-label={`Opacity ${opacityPct}%`}
                aria-expanded={opacityMenuOpen}
                title="Adjust opacity"
                onClick={() => setOpacityMenuOpen((v) => !v)}
                className={`flex h-7 items-center gap-1 rounded px-1.5 font-mono text-[11px] tabular-nums transition-colors ${
                  opacityMenuOpen
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#d1d4dc] hover:bg-[#2a2e39] hover:text-white'
                }`}
              >
                <span className="text-[10px] text-[#868993]">Op</span>
                <span>{opacityPct}%</span>
              </button>

              {opacityMenuOpen && (
                <div
                  data-testid="sticker-opacity-popover"
                  className={`absolute left-0 z-50 w-44 rounded-md border border-[#2a2e39] bg-[#131722] p-2 shadow-2xl ${
                    placeBelow ? 'top-8' : 'bottom-8'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between text-[10px] text-[#868993]">
                    <span className="font-semibold tracking-wider uppercase">Opacity</span>
                    <span className="font-mono text-white tabular-nums">{opacityPct}%</span>
                  </div>
                  <input
                    type="range"
                    data-testid="sticker-opacity-slider"
                    aria-label="Sticker opacity"
                    min={Math.round(MIN_STICKER_OPACITY * 100)}
                    max={100}
                    step={5}
                    value={opacityPct}
                    onChange={(e) =>
                      onTransformCommit(anchor.drawing.id, {
                        opacity: Number(e.target.value) / 100,
                      })
                    }
                    className="mb-2 h-1.5 w-full cursor-pointer accent-[#2962ff]"
                  />
                  <div className="grid grid-cols-4 gap-1">
                    {[...GIF_OPACITY_PRESETS].reverse().map((preset) => {
                      const active = Math.abs(anchor.opacity - preset) < 0.03;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => onTransformCommit(anchor.drawing.id, { opacity: preset })}
                          className={`rounded py-0.5 font-mono text-[10px] tabular-nums transition-colors ${
                            active
                              ? 'bg-[#2962ff] text-white'
                              : 'bg-[#1e222d] text-[#9ca3af] hover:text-white'
                          }`}
                        >
                          {Math.round(preset * 100)}%
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="h-4 w-px bg-[#2a2e39]" />

            {/* Flip Horizontal */}
            <button
              type="button"
              data-testid="sticker-flip-x"
              aria-label="Flip horizontal"
              aria-pressed={anchor.flipX}
              title={anchor.flipX ? 'Unflip horizontal' : 'Flip horizontal'}
              onClick={() =>
                onTransformCommit(anchor.drawing.id, { flipX: !anchor.flipX })
              }
              className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                anchor.flipX
                  ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                  : 'text-[#d1d4dc] hover:bg-[#2a2e39] hover:text-white'
              }`}
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" />
            </button>

            {/* Reset Rotation (0°) */}
            <button
              type="button"
              data-testid="sticker-reset-rotation"
              aria-label="Reset rotation to 0 degrees"
              title={
                anchor.rotation !== 0
                  ? `Reset rotation (${anchor.rotation}° → 0°)`
                  : 'Rotation is 0°'
              }
              disabled={anchor.rotation === 0}
              onClick={() => onTransformCommit(anchor.drawing.id, { rotation: 0 })}
              className={`flex h-7 items-center gap-0.5 rounded px-1.5 transition-colors ${
                anchor.rotation !== 0
                  ? 'text-[#d1d4dc] hover:bg-[#2a2e39] hover:text-white'
                  : 'cursor-default text-[#5d606b]'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {anchor.rotation !== 0 && (
                <span className="font-mono text-[10px] text-[#5b8cff] tabular-nums">
                  {anchor.rotation}°
                </span>
              )}
            </button>

            <div className="h-4 w-px bg-[#2a2e39]" />

            {/* Lock / Unlock */}
            <button
              type="button"
              data-testid="sticker-toggle-lock"
              aria-label={anchor.drawing.lock ? 'Unlock sticker' : 'Lock sticker'}
              aria-pressed={anchor.drawing.lock}
              title={anchor.drawing.lock ? 'Unlock sticker' : 'Lock sticker'}
              onClick={() =>
                onTransformCommit(anchor.drawing.id, { lock: !anchor.drawing.lock })
              }
              className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                anchor.drawing.lock
                  ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                  : 'text-[#d1d4dc] hover:bg-[#2a2e39] hover:text-white'
              }`}
            >
              {anchor.drawing.lock ? (
                <Lock className="h-3.5 w-3.5" />
              ) : (
                <Unlock className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Duplicate */}
            <button
              type="button"
              data-testid="sticker-duplicate"
              aria-label="Duplicate sticker"
              title="Duplicate"
              onClick={onClone}
              className="flex h-7 w-7 items-center justify-center rounded text-[#d1d4dc] transition-colors hover:bg-[#2a2e39] hover:text-white"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>

            {/* Delete */}
            <button
              type="button"
              data-testid="sticker-delete"
              aria-label="Delete sticker"
              title="Delete (Del)"
              onClick={onDelete}
              className="flex h-7 w-7 items-center justify-center rounded text-[#d1d4dc] transition-colors hover:bg-[#f23645]/20 hover:text-[#f23645]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })()}
    </div>
  );
}
