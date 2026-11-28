import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { IndicatorSettings } from '../types/trading';
import { sanitizePeriods } from '../utils/storage';

interface IndicatorMenuProps {
  isOpen: boolean;
  indicators: IndicatorSettings;
  onChange: (next: IndicatorSettings) => void;
  onClose: () => void;
}

export function IndicatorMenu({
  isOpen,
  indicators,
  onChange,
  onClose,
}: IndicatorMenuProps) {
  const [emaInput, setEmaInput] = useState(indicators.ema.periods.join(', '));
  const [smaInput, setSmaInput] = useState(indicators.sma.periods.join(', '));

  useEffect(() => {
    setEmaInput(indicators.ema.periods.join(', '));
    setSmaInput(indicators.sma.periods.join(', '));
  }, [indicators.ema.periods, indicators.sma.periods, isOpen]);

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

  const commitEmaPeriods = () => {
    const parsed = emaInput
      .split(/[,\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const nextPeriods = sanitizePeriods(parsed, [20, 50, 200]);
    setEmaInput(nextPeriods.join(', '));
    onChange({
      ...indicators,
      ema: { ...indicators.ema, periods: nextPeriods },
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
      sma: { ...indicators.sma, periods: nextPeriods },
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Technical Indicators"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-14 px-3 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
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

        <div className="divide-y divide-[#1e222d] px-4 py-1">
          {/* EMA */}
          <div className="py-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-white">EMA</div>
                <div className="text-[11px] text-[#787b86]">
                  Exponential Moving Average (main pane)
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Toggle EMA indicator"
                aria-checked={indicators.ema.enabled}
                onClick={() =>
                  onChange({
                    ...indicators,
                    ema: { ...indicators.ema, enabled: !indicators.ema.enabled },
                  })
                }
                className={`h-5 w-9 rounded-full transition-colors ${
                  indicators.ema.enabled ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                }`}
              >
                <span
                  className={`block h-4 w-4 translate-x-0.5 rounded-full bg-white transition-transform ${
                    indicators.ema.enabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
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
          </div>

          {/* SMA */}
          <div className="py-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-white">SMA</div>
                <div className="text-[11px] text-[#787b86]">
                  Simple Moving Average (main pane)
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Toggle SMA indicator"
                aria-checked={indicators.sma.enabled}
                onClick={() =>
                  onChange({
                    ...indicators,
                    sma: { ...indicators.sma, enabled: !indicators.sma.enabled },
                  })
                }
                className={`h-5 w-9 rounded-full transition-colors ${
                  indicators.sma.enabled ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                }`}
              >
                <span
                  className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                    indicators.sma.enabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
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
          </div>

          {/* BOLL */}
          <div className="flex items-center justify-between py-3">
            <div>
              <div className="text-xs font-semibold text-white">BOLL</div>
              <div className="text-[11px] text-[#787b86]">
                Bollinger Bands ({indicators.boll.period}, {indicators.boll.stdDev})
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Toggle BOLL indicator"
              aria-checked={indicators.boll.enabled}
              onClick={() =>
                onChange({
                  ...indicators,
                  boll: { ...indicators.boll, enabled: !indicators.boll.enabled },
                })
              }
              className={`h-5 w-9 rounded-full transition-colors ${
                indicators.boll.enabled ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
              }`}
            >
              <span
                className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                  indicators.boll.enabled ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* VOL */}
          <div className="flex items-center justify-between py-3">
            <div>
              <div className="text-xs font-semibold text-white">VOL</div>
              <div className="text-[11px] text-[#787b86]">Volume histogram (sub-pane)</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Toggle VOL indicator"
              aria-checked={indicators.vol.enabled}
              onClick={() =>
                onChange({
                  ...indicators,
                  vol: { enabled: !indicators.vol.enabled },
                })
              }
              className={`h-5 w-9 rounded-full transition-colors ${
                indicators.vol.enabled ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
              }`}
            >
              <span
                className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                  indicators.vol.enabled ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* RSI */}
          <div className="flex items-center justify-between py-3">
            <div>
              <div className="text-xs font-semibold text-white">RSI</div>
              <div className="text-[11px] text-[#787b86]">
                Relative Strength Index ({indicators.rsi.period})
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Toggle RSI indicator"
              aria-checked={indicators.rsi.enabled}
              onClick={() =>
                onChange({
                  ...indicators,
                  rsi: { ...indicators.rsi, enabled: !indicators.rsi.enabled },
                })
              }
              className={`h-5 w-9 rounded-full transition-colors ${
                indicators.rsi.enabled ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
              }`}
            >
              <span
                className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                  indicators.rsi.enabled ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* MACD */}
          <div className="flex items-center justify-between py-3">
            <div>
              <div className="text-xs font-semibold text-white">MACD</div>
              <div className="text-[11px] text-[#787b86]">
                Moving Average Convergence Divergence ({indicators.macd.fast},{' '}
                {indicators.macd.slow}, {indicators.macd.signal})
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Toggle MACD indicator"
              aria-checked={indicators.macd.enabled}
              onClick={() =>
                onChange({
                  ...indicators,
                  macd: { ...indicators.macd, enabled: !indicators.macd.enabled },
                })
              }
              className={`h-5 w-9 rounded-full transition-colors ${
                indicators.macd.enabled ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
              }`}
            >
              <span
                className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                  indicators.macd.enabled ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
