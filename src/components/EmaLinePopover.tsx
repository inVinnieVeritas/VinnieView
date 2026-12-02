import React from 'react';
import { BellPlus, Eye, EyeOff, Settings, X } from 'lucide-react';
import type { TimeframeInterval } from '../types/trading';
import { formatTimeframeBadge } from '../utils/cronAlerts';
import { clampEmaPopoverPosition, type EmaLinePatch } from '../utils/emaHitTest';
import { formatPrice } from '../utils/market';
import { TRADINGVIEW_MA_SWATCHES } from '../utils/storage';

const LINE_WIDTH_OPTIONS = [1, 2, 3, 4] as const;
const POPOVER_WIDTH = 248;
const POPOVER_HEIGHT = 232;

interface EmaLinePopoverProps {
  period: number;
  color: string;
  lineWidth: number;
  enabled: boolean;
  value: number;
  pricePrecision: number;
  interval: TimeframeInterval;
  x: number;
  y: number;
  containerWidth: number;
  containerHeight: number;
  onUpdate: (patch: EmaLinePatch) => void;
  onCreateAlert?: () => void;
  onOpenSettings?: () => void;
  onClose: () => void;
}

export const EmaLinePopover: React.FC<EmaLinePopoverProps> = ({
  period,
  color,
  lineWidth,
  enabled,
  value,
  pricePrecision,
  interval,
  x,
  y,
  containerWidth,
  containerHeight,
  onUpdate,
  onCreateAlert,
  onOpenSettings,
  onClose,
}) => {
  const pos = clampEmaPopoverPosition(
    x,
    y,
    POPOVER_WIDTH,
    POPOVER_HEIGHT,
    containerWidth,
    containerHeight
  );

  const normalizedColor = color.toLowerCase();

  return (
    <div
      data-testid="ema-line-popover"
      aria-label={`EMA ${period} style editor`}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="absolute z-30 w-[248px] rounded-lg border border-[#363a45] bg-[#1e222d]/95 p-3 shadow-2xl backdrop-blur-sm select-none"
    >
      {/* Header */}
      <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-[#2a2e39] pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/25"
            style={{ backgroundColor: color, opacity: enabled ? 1 : 0.4 }}
          />
          <span className="truncate font-mono text-xs font-semibold text-white">
            EMA {period}
          </span>
          <span className="rounded bg-[#131722] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#94a3b8]">
            {formatTimeframeBadge(interval)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onOpenSettings && (
            <button
              type="button"
              data-testid="ema-popover-settings-btn"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              title="Open full EMA settings"
              aria-label="Open full EMA settings"
              className="rounded p-1 text-[#868993] transition-colors hover:bg-[#2a2e39] hover:text-white"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            data-testid="ema-popover-close-btn"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close EMA editor"
            className="rounded p-1 text-[#868993] transition-colors hover:bg-[#2a2e39] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Price readout */}
      {Number.isFinite(value) && value > 0 && (
        <div className="mb-2.5 flex items-center justify-between text-[11px]">
          <span className="text-[#868993]">Level</span>
          <span className="font-mono font-semibold text-[#e2e8f0] tabular-nums">
            {formatPrice(value, pricePrecision)}
          </span>
        </div>
      )}

      {/* Color Swatches + Custom Color Picker */}
      <div className="mb-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-medium text-[#94a3b8]">Color</span>
          <label
            title="Pick custom color"
            className="flex cursor-pointer items-center gap-1 font-mono text-[10px] text-[#868993] hover:text-white"
          >
            <span className="uppercase">{normalizedColor}</span>
            <input
              type="color"
              data-testid="ema-popover-color-input"
              value={normalizedColor}
              onChange={(e) => onUpdate({ color: e.target.value })}
              aria-label={`EMA ${period} custom color`}
              className="h-4 w-4 cursor-pointer rounded border border-[#363a45] bg-transparent p-0"
            />
          </label>
        </div>
        <div className="grid grid-cols-10 gap-1">
          {TRADINGVIEW_MA_SWATCHES.map((swatch) => {
            const active = normalizedColor === swatch.toLowerCase();
            return (
              <button
                key={swatch}
                type="button"
                data-testid={`ema-popover-swatch-${swatch.slice(1)}`}
                onClick={() => onUpdate({ color: swatch })}
                title={swatch}
                aria-label={`Set EMA ${period} color to ${swatch}`}
                aria-pressed={active}
                style={{ backgroundColor: swatch }}
                className={`h-4 w-4 rounded-sm transition-transform hover:scale-110 ${
                  active ? 'ring-2 ring-white ring-offset-1 ring-offset-[#1e222d]' : 'ring-1 ring-black/30'
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Line Width (px) */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[#94a3b8]">Thickness</span>
        <div className="flex items-center gap-1" role="group" aria-label="EMA line width">
          {LINE_WIDTH_OPTIONS.map((w) => {
            const active = lineWidth === w;
            return (
              <button
                key={w}
                type="button"
                data-testid={`ema-popover-width-${w}`}
                aria-pressed={active}
                onClick={() => onUpdate({ lineWidth: w })}
                className={`flex h-6 w-8 items-center justify-center rounded border font-mono text-[11px] transition-colors ${
                  active
                    ? 'border-[#2962ff] bg-[#2962ff]/20 font-semibold text-white'
                    : 'border-[#2a2e39] bg-[#131722] text-[#94a3b8] hover:border-[#3b4150] hover:text-white'
                }`}
              >
                {w}px
              </button>
            );
          })}
        </div>
      </div>

      {/* Visibility & Set EMA Alert Actions */}
      <div className="flex flex-col gap-1.5 border-t border-[#2a2e39] pt-2.5">
        <button
          type="button"
          data-testid="ema-popover-toggle-visibility"
          onClick={() => onUpdate({ enabled: !enabled })}
          className={`flex w-full items-center justify-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium transition-colors ${
            enabled
              ? 'border-[#2a2e39] bg-[#131722] text-[#d1d4dc] hover:border-[#3b4150] hover:text-white'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
          }`}
        >
          {enabled ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          <span>{enabled ? `Hide EMA ${period}` : `Show EMA ${period}`}</span>
        </button>

        {onCreateAlert && (
          <button
            type="button"
            data-testid="ema-popover-set-alert"
            onClick={() => {
              onClose();
              onCreateAlert();
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded bg-[#2962ff] px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1e53e5]"
          >
            <BellPlus className="h-3.5 w-3.5" />
            <span>Set EMA Alert</span>
          </button>
        )}
      </div>
    </div>
  );
};
