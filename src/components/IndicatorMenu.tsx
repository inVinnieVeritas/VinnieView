import React, { useEffect, useState } from 'react';
import { RotateCcw, Settings, X } from 'lucide-react';
import type { IndicatorKey, IndicatorSettings } from '../types/trading';
import {
  DEFAULT_EMA_COLORS,
  DEFAULT_MA_LINE_STYLE,
  DEFAULT_MA_LINE_WIDTH,
  DEFAULT_SMA_COLORS,
  resolveBollStyle,
  resolveMacdStyle,
  resolveMovingAverageColors,
  resolveMovingAverageLines,
  resolveRsiStyle,
  resolveVolStyle,
  resolveVwapStyle,
  sanitizePeriods,
} from '../utils/storage';

interface IndicatorMenuProps {
  isOpen: boolean;
  indicators: IndicatorSettings;
  onChange: (next: IndicatorSettings) => void;
  onOpenSettings?: (key: IndicatorKey) => void;
  onClose: () => void;
}

function ToggleSwitch({
  checked,
  label,
  testId,
  onToggle,
}: {
  checked: boolean;
  label: string;
  testId?: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      data-testid={testId}
      aria-label={label}
      aria-checked={checked}
      onClick={onToggle}
      className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
        checked ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
      }`}
    >
      <span
        className={`block h-4 w-4 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export function IndicatorMenu({
  isOpen,
  indicators,
  onChange,
  onOpenSettings,
  onClose,
}: IndicatorMenuProps) {
  const [emaInput, setEmaInput] = useState(indicators.ema.periods.join(', '));
  const [smaInput, setSmaInput] = useState(indicators.sma.periods.join(', '));
  const [bollPeriodInput, setBollPeriodInput] = useState(String(indicators.boll.period));
  const [bollStdInput, setBollStdInput] = useState(String(indicators.boll.stdDev));
  const [rsiPeriodInput, setRsiPeriodInput] = useState(String(indicators.rsi.period));
  const [macdFastInput, setMacdFastInput] = useState(String(indicators.macd.fast));
  const [macdSlowInput, setMacdSlowInput] = useState(String(indicators.macd.slow));
  const [macdSignalInput, setMacdSignalInput] = useState(String(indicators.macd.signal));

  useEffect(() => {
    setEmaInput(indicators.ema.periods.join(', '));
    setSmaInput(indicators.sma.periods.join(', '));
    setBollPeriodInput(String(indicators.boll.period));
    setBollStdInput(String(indicators.boll.stdDev));
    setRsiPeriodInput(String(indicators.rsi.period));
    setMacdFastInput(String(indicators.macd.fast));
    setMacdSlowInput(String(indicators.macd.slow));
    setMacdSignalInput(String(indicators.macd.signal));
  }, [indicators, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const emaResolvedColors = resolveMovingAverageColors(
    indicators.ema.periods,
    indicators.ema.colors,
    DEFAULT_EMA_COLORS
  );
  const smaResolvedColors = resolveMovingAverageColors(
    indicators.sma.periods,
    indicators.sma.colors,
    DEFAULT_SMA_COLORS
  );

  const emaHasCustomColors = emaResolvedColors.some(
    (c, idx) => c.toLowerCase() !== DEFAULT_EMA_COLORS[idx % DEFAULT_EMA_COLORS.length]
  );
  const smaHasCustomColors = smaResolvedColors.some(
    (c, idx) => c.toLowerCase() !== DEFAULT_SMA_COLORS[idx % DEFAULT_SMA_COLORS.length]
  );
  const bollStyle = resolveBollStyle(indicators.boll);
  const vwapStyle = resolveVwapStyle(indicators.vwap);
  const volStyle = resolveVolStyle(indicators.vol);
  const rsiStyle = resolveRsiStyle(indicators.rsi);
  const macdStyle = resolveMacdStyle(indicators.macd);

  const remapMaForPeriods = (
    target: 'ema' | 'sma',
    nextPeriods: number[],
    defaults: readonly string[]
  ) => {
    const prevConfig = indicators[target];
    const prevLines = resolveMovingAverageLines(prevConfig, defaults);
    const prevByPeriod = new Map(prevLines.map((l) => [l.period, l]));

    const nextColors = nextPeriods.map(
      (p, idx) => prevByPeriod.get(p)?.color ?? defaults[idx % defaults.length]
    );
    const nextWidths = nextPeriods.map(
      (p) => prevByPeriod.get(p)?.lineWidth ?? DEFAULT_MA_LINE_WIDTH
    );
    const nextStyles = nextPeriods.map(
      (p) => prevByPeriod.get(p)?.lineStyle ?? DEFAULT_MA_LINE_STYLE
    );
    const nextEnabled = nextPeriods.map((p) => prevByPeriod.get(p)?.enabled ?? true);

    const hasCustomColors = nextColors.some(
      (c, idx) => c.toLowerCase() !== defaults[idx % defaults.length]
    );
    const hasCustomWidths = nextWidths.some((w) => w !== DEFAULT_MA_LINE_WIDTH);
    const hasCustomStyles = nextStyles.some((s) => s !== DEFAULT_MA_LINE_STYLE);
    const hasCustomEnabled = nextEnabled.some((e) => !e);

    return {
      enabled: prevConfig.enabled,
      periods: nextPeriods,
      ...(hasCustomColors ? { colors: nextColors } : {}),
      ...(hasCustomWidths ? { lineWidths: nextWidths } : {}),
      ...(hasCustomStyles ? { lineStyles: nextStyles } : {}),
      ...(hasCustomEnabled ? { enabledLines: nextEnabled } : {}),
    };
  };

  const commitEmaPeriods = () => {
    const parsed = emaInput
      .split(/[,\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const nextPeriods = sanitizePeriods(parsed, [20, 50, 200]);
    setEmaInput(nextPeriods.join(', '));
    onChange({
      ...indicators,
      ema: remapMaForPeriods('ema', nextPeriods, DEFAULT_EMA_COLORS),
    });
  };

  const handleEmaColorChange = (idx: number, hex: string) => {
    const nextColors = [...emaResolvedColors];
    nextColors[idx] = hex.toLowerCase();
    onChange({
      ...indicators,
      ema: {
        ...indicators.ema,
        colors: nextColors,
      },
    });
  };

  const handleResetEmaColors = () => {
    const nextEma = { ...indicators.ema };
    delete nextEma.colors;
    onChange({
      ...indicators,
      ema: nextEma,
    });
  };

  const commitSmaPeriods = () => {
    const parsed = smaInput
      .split(/[,\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const nextPeriods = sanitizePeriods(parsed, [20, 50]);
    setSmaInput(nextPeriods.join(', '));
    onChange({
      ...indicators,
      sma: remapMaForPeriods('sma', nextPeriods, DEFAULT_SMA_COLORS),
    });
  };

  const handleSmaColorChange = (idx: number, hex: string) => {
    const nextColors = [...smaResolvedColors];
    nextColors[idx] = hex.toLowerCase();
    onChange({
      ...indicators,
      sma: {
        ...indicators.sma,
        colors: nextColors,
      },
    });
  };

  const handleResetSmaColors = () => {
    const nextSma = { ...indicators.sma };
    delete nextSma.colors;
    onChange({
      ...indicators,
      sma: nextSma,
    });
  };

  const commitBollParams = () => {
    const rawPeriod = Number(bollPeriodInput);
    const rawStd = Number(bollStdInput);
    const period =
      Number.isFinite(rawPeriod) ? Math.max(5, Math.min(200, Math.round(rawPeriod))) : 20;
    const stdDev =
      Number.isFinite(rawStd) ? Math.max(0.5, Math.min(5, Math.round(rawStd * 10) / 10)) : 2;
    setBollPeriodInput(String(period));
    setBollStdInput(String(stdDev));
    onChange({
      ...indicators,
      boll: { ...indicators.boll, period, stdDev },
    });
  };

  const commitRsiParams = () => {
    const raw = Number(rsiPeriodInput);
    const period = Number.isFinite(raw) ? Math.max(2, Math.min(100, Math.round(raw))) : 14;
    setRsiPeriodInput(String(period));
    onChange({
      ...indicators,
      rsi: { ...indicators.rsi, period },
    });
  };

  const commitMacdParams = () => {
    const rawFast = Number(macdFastInput);
    const rawSlow = Number(macdSlowInput);
    const rawSignal = Number(macdSignalInput);
    const fast = Number.isFinite(rawFast) ? Math.max(2, Math.min(100, Math.round(rawFast))) : 12;
    const slow = Number.isFinite(rawSlow) ? Math.max(3, Math.min(200, Math.round(rawSlow))) : 26;
    const signal =
      Number.isFinite(rawSignal) ? Math.max(2, Math.min(100, Math.round(rawSignal))) : 9;
    setMacdFastInput(String(fast));
    setMacdSlowInput(String(slow));
    setMacdSignalInput(String(signal));
    onChange({
      ...indicators,
      macd: { ...indicators.macd, fast, slow, signal },
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Technical Indicators"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-12 px-3 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2a2e39] px-4 py-3">
          <h2 className="text-sm font-semibold text-white">Indicators</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Indicators menu"
            className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-2">
          {/* Price Overlays */}
          <div className="pt-1 pb-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
            Price Overlays
          </div>

          <div className="divide-y divide-[#1e222d]">
            {/* Bollinger Bands (Shaded) */}
            <div className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: bollStyle.upper.color }}
                      aria-hidden="true"
                    />
                    <span>Bollinger Bands (Shaded)</span>
                  </div>
                  <div className="text-[11px] text-[#787b86]">
                    Upper / Lower bands with translucent cloud &amp; dashed basis
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => onOpenSettings('boll')}
                      title="Bollinger Bands Style &amp; Inputs Settings"
                      aria-label="Open BOLL Settings"
                      className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <ToggleSwitch
                    testId="toggle-boll"
                    label="Toggle BOLL indicator"
                    checked={indicators.boll.enabled}
                    onToggle={() =>
                      onChange({
                        ...indicators,
                        boll: { ...indicators.boll, enabled: !indicators.boll.enabled },
                      })
                    }
                  />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <label htmlFor="boll-period-input" className="text-[11px] text-[#868993]">
                  Length
                </label>
                <input
                  id="boll-period-input"
                  type="number"
                  min={5}
                  max={200}
                  value={bollPeriodInput}
                  onChange={(e) => setBollPeriodInput(e.target.value)}
                  onBlur={commitBollParams}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitBollParams();
                  }}
                  className="h-7 w-16 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                />
                <label htmlFor="boll-std-input" className="text-[11px] text-[#868993]">
                  StdDev
                </label>
                <input
                  id="boll-std-input"
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={5}
                  value={bollStdInput}
                  onChange={(e) => setBollStdInput(e.target.value)}
                  onBlur={commitBollParams}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitBollParams();
                  }}
                  className="h-7 w-16 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitBollParams}
                  className="ml-auto h-7 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 text-xs font-medium text-[#d1d4dc] hover:text-white"
                >
                  Apply
                </button>
              </div>
            </div>

            {/* EMA */}
            <div className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: emaResolvedColors[0] ?? DEFAULT_EMA_COLORS[0] }}
                      aria-hidden="true"
                    />
                    <span>EMA</span>
                  </div>
                  <div className="text-[11px] text-[#787b86]">
                    Exponential Moving Average (multi-period)
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => onOpenSettings('ema')}
                      title="EMA Style &amp; Typography Settings"
                      aria-label="Open EMA Settings"
                      className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <ToggleSwitch
                    testId="toggle-ema"
                    label="Toggle EMA indicator"
                    checked={indicators.ema.enabled}
                    onToggle={() =>
                      onChange({
                        ...indicators,
                        ema: { ...indicators.ema, enabled: !indicators.ema.enabled },
                      })
                    }
                  />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <label htmlFor="ema-periods-input" className="text-[11px] text-[#868993]">
                  Periods
                </label>
                <input
                  id="ema-periods-input"
                  type="text"
                  value={emaInput}
                  onChange={(e) => setEmaInput(e.target.value)}
                  onBlur={commitEmaPeriods}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitEmaPeriods();
                  }}
                  placeholder="20, 50, 200"
                  className="h-7 flex-1 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitEmaPeriods}
                  className="h-7 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 text-xs font-medium text-[#d1d4dc] hover:text-white"
                >
                  Apply
                </button>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-[11px] text-[#868993]">Colors</span>
                {indicators.ema.periods.map((period, idx) => {
                  const hex =
                    emaResolvedColors[idx] ?? DEFAULT_EMA_COLORS[idx % DEFAULT_EMA_COLORS.length];
                  return (
                    <label
                      key={period}
                      title={`EMA ${period} line color (${hex})`}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#2a2e39] bg-[#0b0e11] px-1.5 py-0.5 transition-colors hover:border-[#3b4150]"
                    >
                      <span
                        className="relative h-3.5 w-3.5 shrink-0 overflow-hidden rounded-[3px] border border-white/20"
                        style={{ backgroundColor: hex }}
                      >
                        <input
                          type="color"
                          data-testid={`ema-color-${period}`}
                          aria-label={`EMA ${period} color`}
                          value={hex}
                          onChange={(e) => handleEmaColorChange(idx, e.target.value)}
                          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                        />
                      </span>
                      <span className="font-mono text-[11px] text-[#d1d4dc] tabular-nums">
                        {period}
                      </span>
                    </label>
                  );
                })}
                <button
                  type="button"
                  data-testid="reset-ema-colors"
                  disabled={!emaHasCustomColors}
                  onClick={handleResetEmaColors}
                  title="Reset EMA colors to defaults"
                  className={`ml-auto inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors ${
                    emaHasCustomColors
                      ? 'border-[#2a2e39] bg-[#1e222d] text-[#d1d4dc] hover:border-[#3b4150] hover:text-white'
                      : 'cursor-not-allowed border-[#1e222d] bg-transparent text-[#434651]'
                  }`}
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            {/* SMA */}
            <div className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: smaResolvedColors[0] ?? DEFAULT_SMA_COLORS[0] }}
                      aria-hidden="true"
                    />
                    <span>SMA</span>
                  </div>
                  <div className="text-[11px] text-[#787b86]">
                    Simple Moving Average (multi-period)
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => onOpenSettings('sma')}
                      title="MA (SMA) Style &amp; Typography Settings"
                      aria-label="Open MA Settings"
                      className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <ToggleSwitch
                    testId="toggle-sma"
                    label="Toggle SMA indicator"
                    checked={indicators.sma.enabled}
                    onToggle={() =>
                      onChange({
                        ...indicators,
                        sma: { ...indicators.sma, enabled: !indicators.sma.enabled },
                      })
                    }
                  />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <label htmlFor="sma-periods-input" className="text-[11px] text-[#868993]">
                  Periods
                </label>
                <input
                  id="sma-periods-input"
                  type="text"
                  value={smaInput}
                  onChange={(e) => setSmaInput(e.target.value)}
                  onBlur={commitSmaPeriods}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitSmaPeriods();
                  }}
                  placeholder="20, 50"
                  className="h-7 flex-1 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitSmaPeriods}
                  className="h-7 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 text-xs font-medium text-[#d1d4dc] hover:text-white"
                >
                  Apply
                </button>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-[11px] text-[#868993]">Colors</span>
                {indicators.sma.periods.map((period, idx) => {
                  const hex =
                    smaResolvedColors[idx] ?? DEFAULT_SMA_COLORS[idx % DEFAULT_SMA_COLORS.length];
                  return (
                    <label
                      key={period}
                      title={`SMA ${period} line color (${hex})`}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#2a2e39] bg-[#0b0e11] px-1.5 py-0.5 transition-colors hover:border-[#3b4150]"
                    >
                      <span
                        className="relative h-3.5 w-3.5 shrink-0 overflow-hidden rounded-[3px] border border-white/20"
                        style={{ backgroundColor: hex }}
                      >
                        <input
                          type="color"
                          data-testid={`sma-color-${period}`}
                          aria-label={`SMA ${period} color`}
                          value={hex}
                          onChange={(e) => handleSmaColorChange(idx, e.target.value)}
                          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                        />
                      </span>
                      <span className="font-mono text-[11px] text-[#d1d4dc] tabular-nums">
                        {period}
                      </span>
                    </label>
                  );
                })}
                <button
                  type="button"
                  data-testid="reset-sma-colors"
                  disabled={!smaHasCustomColors}
                  onClick={handleResetSmaColors}
                  title="Reset SMA colors to defaults"
                  className={`ml-auto inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors ${
                    smaHasCustomColors
                      ? 'border-[#2a2e39] bg-[#1e222d] text-[#d1d4dc] hover:border-[#3b4150] hover:text-white'
                      : 'cursor-not-allowed border-[#1e222d] bg-transparent text-[#434651]'
                  }`}
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            {/* VWAP */}
            <div className="flex items-center justify-between gap-2 py-2.5">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: vwapStyle.line.color }}
                    aria-hidden="true"
                  />
                  <span>VWAP</span>
                </div>
                <div className="text-[11px] text-[#787b86]">
                  Volume Weighted Average Price (resets daily on intraday)
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={() => onOpenSettings('vwap')}
                    title="VWAP Style Settings"
                    aria-label="Open VWAP Settings"
                    className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
                  >
                    <Settings className="h-3.5 w-3.5" />
                  </button>
                )}
                <ToggleSwitch
                  testId="toggle-vwap"
                  label="Toggle VWAP indicator"
                  checked={indicators.vwap.enabled}
                  onToggle={() =>
                    onChange({
                      ...indicators,
                      vwap: { ...indicators.vwap, enabled: !indicators.vwap.enabled },
                    })
                  }
                />
              </div>
            </div>
          </div>

          {/* Oscillators & Volume */}
          <div className="mt-2 border-t border-[#2a2e39] pt-3 pb-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
            Oscillators &amp; Volume
          </div>

          <div className="divide-y divide-[#1e222d]">
            {/* VOL */}
            <div className="flex items-center justify-between gap-2 py-2.5">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: volStyle.upColor }}
                    aria-hidden="true"
                  />
                  <span>Volume</span>
                </div>
                <div className="text-[11px] text-[#787b86]">Volume histogram (sub-pane)</div>
              </div>
              <div className="flex items-center gap-1.5">
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={() => onOpenSettings('vol')}
                    title="Volume Style &amp; MA Settings"
                    aria-label="Open Volume Settings"
                    className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
                  >
                    <Settings className="h-3.5 w-3.5" />
                  </button>
                )}
                <ToggleSwitch
                  testId="toggle-vol"
                  label="Toggle VOL indicator"
                  checked={indicators.vol.enabled}
                  onToggle={() =>
                    onChange({
                      ...indicators,
                      vol: { ...indicators.vol, enabled: !indicators.vol.enabled },
                    })
                  }
                />
              </div>
            </div>

            {/* RSI */}
            <div className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: rsiStyle.line.color }}
                      aria-hidden="true"
                    />
                    <span>RSI</span>
                  </div>
                  <div className="text-[11px] text-[#787b86]">
                    Wilder&apos;s RSI ({indicators.rsi.period}) · 70/30 bands
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => onOpenSettings('rsi')}
                      title="RSI Style &amp; Inputs Settings"
                      aria-label="Open RSI Settings"
                      className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <ToggleSwitch
                    testId="toggle-rsi"
                    label="Toggle RSI indicator"
                    checked={indicators.rsi.enabled}
                    onToggle={() =>
                      onChange({
                        ...indicators,
                        rsi: { ...indicators.rsi, enabled: !indicators.rsi.enabled },
                      })
                    }
                  />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <label htmlFor="rsi-period-input" className="text-[11px] text-[#868993]">
                  Length
                </label>
                <input
                  id="rsi-period-input"
                  type="number"
                  min={2}
                  max={100}
                  value={rsiPeriodInput}
                  onChange={(e) => setRsiPeriodInput(e.target.value)}
                  onBlur={commitRsiParams}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRsiParams();
                  }}
                  className="h-7 w-16 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitRsiParams}
                  className="ml-auto h-7 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 text-xs font-medium text-[#d1d4dc] hover:text-white"
                >
                  Apply
                </button>
              </div>
            </div>

            {/* MACD */}
            <div className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: macdStyle.macdLine.color }}
                      aria-hidden="true"
                    />
                    <span>MACD</span>
                  </div>
                  <div className="text-[11px] text-[#787b86]">
                    Moving Average Convergence Divergence ({indicators.macd.fast},{' '}
                    {indicators.macd.slow}, {indicators.macd.signal})
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => onOpenSettings('macd')}
                      title="MACD Style &amp; Inputs Settings"
                      aria-label="Open MACD Settings"
                      className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <ToggleSwitch
                    testId="toggle-macd"
                    label="Toggle MACD indicator"
                    checked={indicators.macd.enabled}
                    onToggle={() =>
                      onChange({
                        ...indicators,
                        macd: { ...indicators.macd, enabled: !indicators.macd.enabled },
                      })
                    }
                  />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input
                  aria-label="MACD fast length"
                  type="number"
                  min={2}
                  max={100}
                  value={macdFastInput}
                  onChange={(e) => setMacdFastInput(e.target.value)}
                  onBlur={commitMacdParams}
                  className="h-7 w-14 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                />
                <input
                  aria-label="MACD slow length"
                  type="number"
                  min={3}
                  max={200}
                  value={macdSlowInput}
                  onChange={(e) => setMacdSlowInput(e.target.value)}
                  onBlur={commitMacdParams}
                  className="h-7 w-14 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                />
                <input
                  aria-label="MACD signal length"
                  type="number"
                  min={2}
                  max={100}
                  value={macdSignalInput}
                  onChange={(e) => setMacdSignalInput(e.target.value)}
                  onBlur={commitMacdParams}
                  className="h-7 w-14 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white focus:border-[#2962ff] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitMacdParams}
                  className="ml-auto h-7 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 text-xs font-medium text-[#d1d4dc] hover:text-white"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
