import React, { useEffect, useState } from 'react';
import { Bell, Check, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import type { PriceAlert, PriceAlertCondition } from '../types/trading';

interface ChartAlertPopoverProps {
  alert: PriceAlert;
  pricePrecision: number;
  onSave: (
    alertId: string,
    patch: {
      condition: PriceAlertCondition;
      targetPrice: number;
      note: string;
    }
  ) => void;
  onToggle?: (alertId: string) => void;
  onRearm?: (alertId: string) => void;
  onDelete: (alertId: string) => void;
  onClose: () => void;
}

function formatEditablePrice(price: number, precision: number): string {
  if (!Number.isFinite(price)) return '';
  const clamped = Math.max(0, Math.min(8, precision));
  return Number(price.toFixed(clamped)).toString();
}

export const ChartAlertPopover: React.FC<ChartAlertPopoverProps> = ({
  alert,
  pricePrecision,
  onSave,
  onToggle,
  onRearm,
  onDelete,
  onClose,
}) => {
  const [condition, setCondition] = useState<PriceAlertCondition>(alert.condition);
  const [priceInput, setPriceInput] = useState<string>(() =>
    formatEditablePrice(alert.targetPrice, pricePrecision)
  );
  const [note, setNote] = useState<string>(alert.note ?? '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCondition(alert.condition);
    setPriceInput(formatEditablePrice(alert.targetPrice, pricePrecision));
    setNote(alert.note ?? '');
    setError(null);
  }, [alert.id, alert.condition, alert.targetPrice, alert.note, pricePrecision]);

  const isTriggered = !alert.active && alert.triggeredAt !== null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(priceInput.replace(/,/g, '').trim());
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1e12) {
      setError('Enter a valid positive price.');
      return;
    }
    setError(null);
    onSave(alert.id, {
      condition,
      targetPrice: parsed,
      note: note.trim().slice(0, 200),
    });
    onClose();
  };

  return (
    <form
      role="dialog"
      aria-label="Edit chart price alert"
      data-testid="chart-alert-popover"
      onSubmit={handleSubmit}
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute top-14 left-1/2 z-30 flex max-w-[calc(100%-16px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded border border-[#f59e0b]/50 bg-[#131722]/96 px-2.5 py-1.5 shadow-2xl backdrop-blur-sm"
    >
      <div className="flex items-center gap-1.5">
        <Bell className={`h-3.5 w-3.5 ${alert.active ? 'text-[#f59e0b]' : 'text-[#94a3b8]'}`} />
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
            alert.active
              ? 'bg-[#f59e0b]/18 text-[#fcd34d]'
              : isTriggered
                ? 'bg-[#475569]/40 text-[#cbd5e1]'
                : 'bg-[#2a2e39] text-[#94a3b8]'
          }`}
        >
          {alert.active ? 'Active' : isTriggered ? 'Triggered' : 'Paused'}
        </span>
      </div>

      <div className="h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

      {/* Condition */}
      <div className="flex items-center gap-0.5" role="group" aria-label="Alert condition">
        {(
          [
            { id: 'above', label: '>' },
            { id: 'below', label: '<' },
            { id: 'cross', label: '×' },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            title={
              opt.id === 'above'
                ? 'Price crosses above'
                : opt.id === 'below'
                  ? 'Price crosses below'
                  : 'Price crosses either way'
            }
            onClick={() => setCondition(opt.id)}
            className={`flex h-6 min-w-[24px] items-center justify-center rounded px-1.5 font-mono text-xs font-semibold transition-colors ${
              condition === opt.id
                ? 'bg-[#f59e0b]/25 text-[#fde68a]'
                : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Target Price */}
      <label className="sr-only" htmlFor="chart-alert-price-input">
        Alert target price
      </label>
      <input
        id="chart-alert-price-input"
        data-testid="chart-alert-price-input"
        type="number"
        step="any"
        min="0"
        inputMode="decimal"
        value={priceInput}
        onChange={(e) => {
          setPriceInput(e.target.value);
          setError(null);
        }}
        className="h-6 w-28 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs tabular-nums text-white focus:border-[#f59e0b] focus:outline-none"
      />

      {/* Optional Note */}
      <label className="sr-only" htmlFor="chart-alert-note-input">
        Alert note
      </label>
      <input
        id="chart-alert-note-input"
        type="text"
        maxLength={200}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Note..."
        className="hidden h-6 w-28 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 text-xs text-white placeholder-[#5d606b] focus:border-[#f59e0b] focus:outline-none sm:block"
      />

      {/* Save */}
      <button
        type="submit"
        data-testid="chart-alert-save-btn"
        title="Save alert changes"
        className="flex h-6 items-center gap-1 rounded bg-[#f59e0b] px-2 text-[11px] font-semibold text-[#0b0e11] transition-colors hover:bg-[#fbbf24]"
      >
        <Check className="h-3 w-3" />
        Save
      </button>

      {/* Re-arm or Pause/Resume */}
      {isTriggered && onRearm ? (
        <button
          type="button"
          title="Re-arm alert"
          onClick={() => {
            onRearm(alert.id);
            onClose();
          }}
          className="flex h-6 items-center gap-1 rounded border border-[#2a2e39] px-1.5 text-[11px] text-[#d1d4dc] transition-colors hover:border-[#f59e0b] hover:text-white"
        >
          <RotateCcw className="h-3 w-3" />
          Re-arm
        </button>
      ) : onToggle ? (
        <button
          type="button"
          title={alert.active ? 'Pause alert' : 'Resume alert'}
          onClick={() => onToggle(alert.id)}
          className="flex h-6 w-6 items-center justify-center rounded text-[#868993] transition-colors hover:bg-[#1e222d] hover:text-white"
        >
          {alert.active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>
      ) : null}

      {/* Delete */}
      <button
        type="button"
        data-testid="chart-alert-delete-btn"
        title="Delete alert"
        aria-label="Delete alert"
        onClick={() => {
          onDelete(alert.id);
          onClose();
        }}
        className="flex h-6 w-6 items-center justify-center rounded text-[#868993] transition-colors hover:bg-[#f23645]/15 hover:text-[#f23645]"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      {/* Close */}
      <button
        type="button"
        title="Close alert editor"
        aria-label="Close alert editor"
        onClick={onClose}
        className="flex h-6 w-6 items-center justify-center rounded text-[#868993] transition-colors hover:bg-[#1e222d] hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>

      {error && (
        <span className="w-full text-[10px] text-[#ff8a88]">{error}</span>
      )}
    </form>
  );
};
