import React from 'react';
import { Bell, Copy, Lock, Trash2, Unlock, X } from 'lucide-react';
import type {
  EmojiMarkerExtendData,
  GifMarkerExtendData,
  LineStyleType,
  SerializedDrawing,
} from '../types/trading';
import { EMOJI_SIZE_PRESETS } from '../utils/customOverlays';
import {
  DEFAULT_EMOJI_COLOR,
  DEFAULT_EMOJI_FONT_SIZE,
  GIF_OPACITY_PRESETS,
  MAX_NOTE_LENGTH,
  sanitizeEmojiExtendData,
  sanitizeGifExtendData,
} from '../utils/storage';
import { ChartMarkerIcon } from './ChartMarkerIcon';

const COLOR_SWATCHES = [
  { hex: '#2962ff', label: 'Blue' },
  { hex: '#089981', label: 'Green' },
  { hex: '#f23645', label: 'Red' },
  { hex: '#f59e0b', label: 'Amber' },
  { hex: '#a855f7', label: 'Purple' },
  { hex: '#ffffff', label: 'White' },
];

const LINE_WIDTHS = [1, 2, 3];

interface FloatingDrawingToolbarProps {
  drawing: SerializedDrawing;
  onUpdate: (
    patch: Partial<{
      color: string;
      lineStyle: LineStyleType;
      lineWidth: number;
      lock: boolean;
      extendData: string | EmojiMarkerExtendData | GifMarkerExtendData;
    }>
  ) => void;
  onClone: () => void;
  onDelete: () => void;
  onCreateAlertAtLevel?: (price: number, note?: string) => void;
  onClose: () => void;
}

export function FloatingDrawingToolbar({
  drawing,
  onUpdate,
  onClone,
  onDelete,
  onCreateAlertAtLevel,
  onClose,
}: FloatingDrawingToolbarProps) {
  const isEmoji = drawing.name === 'emojiMarker';
  const isGif = drawing.name === 'gifMarker';
  const isHorizontalLevel =
    drawing.name === 'horizontalStraightLine' ||
    drawing.name === 'horizontalRayLine' ||
    drawing.name === 'priceLine';
  const levelPrice =
    isHorizontalLevel &&
    typeof drawing.points[0]?.value === 'number' &&
    Number.isFinite(drawing.points[0].value) &&
    drawing.points[0].value > 0
      ? drawing.points[0].value
      : null;
  const emojiData: EmojiMarkerExtendData = isEmoji
    ? sanitizeEmojiExtendData(drawing.extendData) ?? {
        symbol: '🚀',
        fontSize: DEFAULT_EMOJI_FONT_SIZE,
        color: DEFAULT_EMOJI_COLOR,
      }
    : { symbol: '🚀', fontSize: DEFAULT_EMOJI_FONT_SIZE, color: DEFAULT_EMOJI_COLOR };
  const gifData: GifMarkerExtendData | null = isGif
    ? sanitizeGifExtendData(drawing.extendData)
    : null;

  return (
    <div
      role="toolbar"
      aria-label="Selected drawing properties"
      data-testid="floating-drawing-toolbar"
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute top-14 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded border border-[#2a2e39] bg-[#131722]/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-sm"
    >
      {isGif && gifData ? (
        <>
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-[#2a2e39] bg-[#0b0e11] select-none"
            title={gifData.title}
          >
            <img
              src={gifData.previewUrl}
              alt={gifData.title}
              referrerPolicy="no-referrer"
              draggable={false}
              className="h-full w-full object-contain"
            />
          </span>

          <div className="h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

          {/* Opacity Presets (100% / 75% / 50% / 25%) */}
          <div className="flex items-center gap-0.5" role="group" aria-label="GIF opacity">
            {GIF_OPACITY_PRESETS.map((preset) => {
              const pct = Math.round(preset * 100);
              const active = Math.abs(gifData.opacity - preset) < 0.015;
              return (
                <button
                  key={pct}
                  type="button"
                  data-testid={`gif-opacity-${pct}`}
                  title={`Opacity ${pct}%`}
                  aria-label={`Set opacity to ${pct}%`}
                  aria-pressed={active}
                  onClick={() =>
                    onUpdate({
                      extendData: {
                        ...gifData,
                        opacity: preset,
                      },
                    })
                  }
                  className={`flex h-6 min-w-[34px] items-center justify-center rounded px-1.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                    active
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                  }`}
                >
                  {pct}%
                </button>
              );
            })}
          </div>
        </>
      ) : isEmoji ? (
        <>
          <span
            className="flex h-6 w-6 items-center justify-center select-none"
            aria-hidden="true"
          >
            <ChartMarkerIcon symbol={emojiData.symbol} size={18} />
          </span>

          <div className="h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

          {/* Emoji Size Selector (S / M / L / XL) */}
          <div className="flex items-center gap-0.5" role="group" aria-label="Emoji size">
            {EMOJI_SIZE_PRESETS.map((preset) => {
              const active = emojiData.fontSize === preset.size;
              return (
                <button
                  key={preset.label}
                  type="button"
                  data-testid={`emoji-size-${preset.label}`}
                  title={`Size ${preset.label} (${preset.size}px)`}
                  aria-label={`Set emoji size ${preset.label}`}
                  aria-pressed={active}
                  onClick={() =>
                    onUpdate({
                      extendData: {
                        ...emojiData,
                        fontSize: preset.size,
                      },
                    })
                  }
                  className={`flex h-6 min-w-[26px] items-center justify-center rounded px-1.5 font-mono text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          {/* Color Swatches */}
          <div className="flex items-center gap-1" role="group" aria-label="Drawing color">
            {COLOR_SWATCHES.map((swatch) => {
              const active = drawing.styles.color.toLowerCase() === swatch.hex;
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  title={`Color: ${swatch.label}`}
                  aria-label={`Set drawing color ${swatch.label}`}
                  aria-pressed={active}
                  onClick={() => onUpdate({ color: swatch.hex })}
                  className={`h-5 w-5 rounded-sm border transition-transform ${
                    active
                      ? 'scale-110 border-white ring-1 ring-white/60'
                      : 'border-[#2a2e39] hover:scale-105'
                  }`}
                  style={{ backgroundColor: swatch.hex }}
                />
              );
            })}
          </div>

          <div className="h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

          {/* Solid / Dashed / Dotted */}
          <div className="flex items-center gap-0.5" role="group" aria-label="Line style">
            <button
              type="button"
              data-testid="line-style-solid"
              title="Solid line"
              aria-label="Solid line style"
              aria-pressed={drawing.styles.lineStyle === 'solid'}
              onClick={() => onUpdate({ lineStyle: 'solid' })}
              className={`flex h-6 items-center rounded px-2 text-xs font-medium transition-colors ${
                drawing.styles.lineStyle === 'solid'
                  ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                  : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
              }`}
            >
              Solid
            </button>
            <button
              type="button"
              data-testid="line-style-dashed"
              title="Dashed line"
              aria-label="Dashed line style"
              aria-pressed={drawing.styles.lineStyle === 'dashed'}
              onClick={() => onUpdate({ lineStyle: 'dashed' })}
              className={`flex h-6 items-center rounded px-2 text-xs font-medium transition-colors ${
                drawing.styles.lineStyle === 'dashed'
                  ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                  : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
              }`}
            >
              Dashed
            </button>
            <button
              type="button"
              data-testid="line-style-dotted"
              title="Dotted line"
              aria-label="Dotted line style"
              aria-pressed={drawing.styles.lineStyle === 'dotted'}
              onClick={() => onUpdate({ lineStyle: 'dotted' })}
              className={`flex h-6 items-center rounded px-2 text-xs font-medium transition-colors ${
                drawing.styles.lineStyle === 'dotted'
                  ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                  : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
              }`}
            >
              Dotted
            </button>
          </div>

          <div className="h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

          {/* Thickness (1px / 2px / 3px) */}
          <div className="flex items-center gap-0.5" role="group" aria-label="Line thickness">
            {LINE_WIDTHS.map((w) => {
              const active = drawing.styles.lineWidth === w;
              return (
                <button
                  key={w}
                  type="button"
                  data-testid={`line-width-${w}`}
                  title={`Line width ${w}px`}
                  aria-label={`Line width ${w} pixels`}
                  aria-pressed={active}
                  onClick={() => onUpdate({ lineWidth: w })}
                  className={`flex h-6 min-w-[28px] items-center justify-center rounded px-1 font-mono text-[11px] transition-colors ${
                    active
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                  }`}
                >
                  {w}px
                </button>
              );
            })}
          </div>

          {/* Note / Label Text Editor for simpleAnnotation & horizontal lines */}
          {(drawing.name === 'simpleAnnotation' ||
            drawing.name === 'horizontalStraightLine' ||
            drawing.name === 'horizontalRayLine') && (
            <>
              <div className="h-4 w-px bg-[#2a2e39]" aria-hidden="true" />
              <label className="sr-only" htmlFor="drawing-note-input">
                {drawing.name === 'simpleAnnotation' ? 'Annotation text' : 'Horizontal line label'}
              </label>
              <input
                id="drawing-note-input"
                type="text"
                maxLength={MAX_NOTE_LENGTH}
                value={typeof drawing.extendData === 'string' ? drawing.extendData : ''}
                onChange={(e) => onUpdate({ extendData: e.target.value })}
                placeholder={
                  drawing.name === 'simpleAnnotation' ? 'Note text...' : 'Line label (e.g. Target 1)'
                }
                className="h-6 w-36 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
              />
            </>
          )}
        </>
      )}

      <div className="h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

      {/* Create Price Alert at Horizontal Level */}
      {levelPrice !== null && onCreateAlertAtLevel && (
        <button
          type="button"
          data-testid="create-alert-from-line-btn"
          title="Create Price Alert at this level"
          aria-label="Create Price Alert at this horizontal level"
          onClick={() =>
            onCreateAlertAtLevel(
              levelPrice,
              typeof drawing.extendData === 'string' && drawing.extendData.trim()
                ? drawing.extendData.trim()
                : undefined
            )
          }
          className="flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-[#7aa7ff] hover:bg-[#2962ff]/20 hover:text-white transition-colors"
        >
          <Bell className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Alert</span>
        </button>
      )}

      {/* Clone */}
      <button
        type="button"
        data-testid="clone-drawing-btn"
        title="Clone drawing (Ctrl+C / Ctrl+V)"
        aria-label="Clone selected drawing"
        onClick={onClone}
        className="flex h-6 w-6 items-center justify-center rounded text-[#868993] hover:bg-[#1e222d] hover:text-white transition-colors"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>

      {/* Lock Toggle */}
      <button
        type="button"
        title={drawing.lock ? 'Unlock drawing' : 'Lock drawing'}
        aria-label={drawing.lock ? 'Unlock drawing' : 'Lock drawing'}
        aria-pressed={drawing.lock}
        onClick={() => onUpdate({ lock: !drawing.lock })}
        className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
          drawing.lock
            ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
            : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
        }`}
      >
        {drawing.lock ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
      </button>

      {/* Delete */}
      <button
        type="button"
        title="Delete drawing (Delete)"
        aria-label="Delete selected drawing"
        onClick={onDelete}
        className="flex h-6 w-6 items-center justify-center rounded text-[#868993] hover:bg-[#f23645]/15 hover:text-[#f23645] transition-colors"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        title="Close drawing toolbar"
        aria-label="Close drawing toolbar"
        onClick={onClose}
        className="flex h-6 w-6 items-center justify-center rounded text-[#868993] hover:bg-[#1e222d] hover:text-white transition-colors"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
