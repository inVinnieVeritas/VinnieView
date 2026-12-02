import React, { useEffect, useState } from 'react';
import { Activity, Bell, Check, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import type {
  EmaAlertCondition,
  EmaAlertTriggerOn,
  PriceAlert,
  PriceAlertCondition,
  TimeframeInterval,
} from '../types/trading';
import {
  ALLOWED_EMA_ALERT_TIMEFRAMES,
  DEFAULT_EMA_ALERT_PERIOD,
  DEFAULT_EMA_ALERT_TIMEFRAME,
  DEFAULT_EMA_WITHIN_PCT,
  isEmaAlert,
} from '../utils/alerts';
import { formatTimeframeBadge } from '../utils/cronAlerts';

export interface ChartAlertEditPatch {
  condition?: PriceAlertCondition;
  targetPrice?: number;
  emaPeriod?: number;
  emaTimeframe?: TimeframeInterval;
  emaTriggerOn?: EmaAlertTriggerOn;
  withinPct?: number;
  note?: string;
}

interface ChartAlertPopoverProps {
  alert: PriceAlert;
  pricePrecision: number;
  currentInterval?: TimeframeInterval;
  onSelectInterval?: (interval: TimeframeInterval) => void;
  onSave: (alertId: string, patch: ChartAlertEditPatch) => void;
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
  currentInterval,
  onSelectInterval,
  onSave,
  onToggle,
  onRearm,
  onDelete,
  onClose,
}) => {
  const emaMode = isEmaAlert(alert);

  const [condition, setCondition] = useState<PriceAlertCondition>(alert.condition);
  const [priceInput, setPriceInput] = useState<string>(() =>
    formatEditablePrice(alert.targetPrice, pricePrecision)
  );
  const [emaPeriodInput, setEmaPeriodInput] = useState<string>(
    String(alert.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD)
  );
  const [emaTimeframe, setEmaTimeframe] = useState<TimeframeInterval>(
    alert.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME
  );
  const [emaTriggerOn, setEmaTriggerOn] = useState<EmaAlertTriggerOn>(
    alert.emaTriggerOn ?? 'candle_close'
  );
  const [withinPctInput, setWithinPctInput] = useState<string>(
    String(alert.withinPct ?? DEFAULT_EMA_WITHIN_PCT)
  );
  const [note, setNote] = useState<string>(alert.note ?? '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCondition(alert.condition);
    setPriceInput(formatEditablePrice(alert.targetPrice, pricePrecision));
    setEmaPeriodInput(String(alert.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD));
    setEmaTimeframe(alert.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME);
    setEmaTriggerOn(alert.emaTriggerOn ?? 'candle_close');
    setWithinPctInput(String(alert.withinPct ?? DEFAULT_EMA_WITHIN_PCT));
    setNote(alert.note ?? '');
    setError(null);
  }, [
    alert.id,
    alert.condition,
    alert.targetPrice,
    alert.emaPeriod,
    alert.emaTimeframe,
    alert.emaTriggerOn,
    alert.withinPct,
    alert.note,
    pricePrecision,
  ]);

  const isTriggered = !alert.active && alert.triggeredAt !== null;
  const hasTimeframeMismatch =
    emaMode && Boolean(currentInterval) && Boolean(alert.emaTimeframe) && currentInterval !== alert.emaTimeframe;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (emaMode) {
      const parsedPeriod = Math.trunc(Number(emaPeriodInput.trim()));
      if (!Number.isFinite(parsedPeriod) || parsedPeriod < 2 || parsedPeriod > 500) {
        setError('EMA period must be between 2 and 500.');
        return;
      }
      const nextCondition: EmaAlertCondition =
        condition === 'crosses_above' ||
        condition === 'crosses_below' ||
        condition === 'within_pct'
          ? condition
          : 'crosses_above';

      let parsedWithinPct: number | undefined;
      if (nextCondition === 'within_pct') {
        const pct = Number(withinPctInput.trim());
        if (!Number.isFinite(pct) || pct < 0.05 || pct > 25) {
          setError('Within % must be between 0.05 and 25.');
          return;
        }
        parsedWithinPct = Number(pct.toFixed(2));
      }

      setError(null);
      onSave(alert.id, {
        condition: nextCondition,
        emaPeriod: parsedPeriod,
        emaTimeframe,
        emaTriggerOn,
        withinPct: parsedWithinPct,
        note: note.trim().slice(0, 200),
      });
      onClose();
      return;
    }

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
      aria-label={emaMode ? 'Edit dynamic EMA alert' : 'Edit chart price alert'}
      data-testid="chart-alert-popover"
      onSubmit={handleSubmit}
      onMouseDown={(e) => e.stopPropagation()}
      className={`absolute top-14 left-1/2 z-30 flex max-w-[calc(100%-16px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded border bg-[#131722]/96 px-2.5 py-1.5 shadow-2xl backdrop-blur-sm ${
        emaMode ? 'border-[#38bdf8]/55' : 'border-[#f59e0b]/50'
      }`}
    >
      <div className="flex items-center gap-1.5">
        {emaMode ? (
          <Activity
            className={`h-3.5 w-3.5 ${alert.active ? 'text-[#38bdf8]' : 'text-[#94a3b8]'}`}
          />
        ) : (
          <Bell className={`h-3.5 w-3.5 ${alert.active ? 'text-[#f59e0b]' : 'text-[#94a3b8]'}`} />
        )}
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
            alert.active
              ? emaMode
                ? 'bg-[#38bdf8]/18 text-[#7dd3fc]'
                : 'bg-[#f59e0b]/18 text-[#fcd34d]'
              : isTriggered
                ? 'bg-[#475569]/40 text-[#cbd5e1]'
                : 'bg-[#2a2e39] text-[#94a3b8]'
          }`}
        >
          {emaMode
            ? alert.active
              ? 'EMA Alert'
              : isTriggered
                ? 'Triggered'
                : 'Paused'
            : alert.active
              ? 'Active'
              : isTriggered
                ? 'Triggered'
                : 'Paused'}
        </span>
      </div>

      <div className="h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

      {emaMode ? (
        <>
          {/* Timeframe Selector */}
          <label className="sr-only" htmlFor="chart-alert-tf-select">
            EMA Timeframe
          </label>
          <select
            id="chart-alert-tf-select"
            value={emaTimeframe}
            onChange={(e) => setEmaTimeframe(e.target.value as TimeframeInterval)}
            className="h-6 rounded border border-[#2a2e39] bg-[#0b0e11] px-1.5 font-mono text-[11px] font-semibold text-[#bae6fd] focus:border-[#38bdf8] focus:outline-none"
          >
            {(['1d', '1w', ...ALLOWED_EMA_ALERT_TIMEFRAMES.filter((t) => t !== '1d' && t !== '1w')] as TimeframeInterval[]).map(
              (tf) => (
                <option key={tf} value={tf}>
                  {formatTimeframeBadge(tf)}
                </option>
              )
            )}
          </select>

          {/* EMA Period */}
          <div className="flex items-center gap-1">
            <span className="font-mono text-[10px] text-[#868993]">EMA</span>
            <label className="sr-only" htmlFor="chart-alert-ema-period">
              EMA period
            </label>
            <input
              id="chart-alert-ema-period"
              type="number"
              min={2}
              max={500}
              step={1}
              value={emaPeriodInput}
              onChange={(e) => {
                setEmaPeriodInput(e.target.value);
                setError(null);
              }}
              className="h-6 w-14 rounded border border-[#2a2e39] bg-[#0b0e11] px-1.5 font-mono text-xs tabular-nums text-white focus:border-[#38bdf8] focus:outline-none"
            />
          </div>

          {/* EMA Condition */}
          <div className="flex items-center gap-0.5" role="group" aria-label="EMA alert condition">
            {(
              [
                { id: 'crosses_above', label: '≥', title: 'Crosses above EMA' },
                { id: 'crosses_below', label: '≤', title: 'Crosses below EMA' },
                { id: 'within_pct', label: '±%', title: 'Within % of EMA' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.title}
                onClick={() => setCondition(opt.id)}
                className={`flex h-6 min-w-[26px] items-center justify-center rounded px-1.5 font-mono text-xs font-semibold transition-colors ${
                  condition === opt.id
                    ? 'bg-[#38bdf8]/25 text-[#bae6fd]'
                    : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {condition === 'within_pct' && (
            <div className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min="0.05"
                max="25"
                aria-label="Within percentage"
                value={withinPctInput}
                onChange={(e) => {
                  setWithinPctInput(e.target.value);
                  setError(null);
                }}
                className="h-6 w-14 rounded border border-[#2a2e39] bg-[#0b0e11] px-1.5 font-mono text-xs tabular-nums text-white focus:border-[#38bdf8] focus:outline-none"
              />
              <span className="font-mono text-[10px] text-[#868993]">%</span>
            </div>
          )}

          {/* Trigger On */}
          <div className="flex items-center gap-0.5" role="group" aria-label="EMA trigger mode">
            {(
              [
                { id: 'candle_close', label: 'Close' },
                { id: 'live_price', label: 'Live' },
              ] as const
            ).map((modeOpt) => (
              <button
                key={modeOpt.id}
                type="button"
                onClick={() => setEmaTriggerOn(modeOpt.id)}
                className={`h-6 rounded px-1.5 text-[10px] font-semibold transition-colors ${
                  emaTriggerOn === modeOpt.id
                    ? 'bg-[#38bdf8]/22 text-[#bae6fd]'
                    : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                }`}
              >
                {modeOpt.label}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          {/* Static Condition */}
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
        </>
      )}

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
        className="hidden h-6 w-28 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 text-xs text-white placeholder-[#5d606b] focus:border-[#38bdf8] focus:outline-none sm:block"
      />

      {/* Save */}
      <button
        type="submit"
        data-testid="chart-alert-save-btn"
        title="Save alert changes"
        className={`flex h-6 items-center gap-1 rounded px-2 text-[11px] font-semibold text-[#0b0e11] transition-colors ${
          emaMode
            ? 'bg-[#38bdf8] hover:bg-[#7dd3fc]'
            : 'bg-[#f59e0b] hover:bg-[#fbbf24]'
        }`}
      >
        <Check className="h-3 w-3" />
        Save
      </button>

      {/* Switch to Alert TF when viewing a different chart timeframe */}
      {hasTimeframeMismatch && alert.emaTimeframe && onSelectInterval && (
        <button
          type="button"
          onClick={() => {
            onSelectInterval(alert.emaTimeframe!);
            onClose();
          }}
          className="flex h-6 items-center rounded border border-[#38bdf8]/40 bg-[#38bdf8]/12 px-1.5 text-[10px] font-semibold text-[#7dd3fc] hover:bg-[#38bdf8]/22 hover:text-white"
        >
          View {formatTimeframeBadge(alert.emaTimeframe)}
        </button>
      )}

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

      {error && <span className="w-full text-[10px] text-[#ff8a88]">{error}</span>}
    </form>
  );
};
