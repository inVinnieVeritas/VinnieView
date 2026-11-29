import React from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import type { IndicatorKey, IndicatorSettings } from '../types/trading';
import {
  DEFAULT_EMA_COLORS,
  DEFAULT_SMA_COLORS,
  resolveMovingAverageColors,
} from '../utils/storage';

interface ChartIndicatorLegendProps {
  indicators: IndicatorSettings;
  hiddenIndicators: Partial<Record<IndicatorKey, boolean>>;
  onToggleVisible: (key: IndicatorKey) => void;
  onRemove: (key: IndicatorKey) => void;
}

interface LegendRow {
  key: IndicatorKey;
  label: string;
  params: string;
  color: string;
  periodBadges?: Array<{ period: number; color: string }>;
}

export function ChartIndicatorLegend({
  indicators,
  hiddenIndicators,
  onToggleVisible,
  onRemove,
}: ChartIndicatorLegendProps) {
  const rows: LegendRow[] = [];

  if (indicators.ema.enabled) {
    const emaColors = resolveMovingAverageColors(
      indicators.ema.periods,
      indicators.ema.colors,
      DEFAULT_EMA_COLORS
    );
    rows.push({
      key: 'ema',
      label: 'EMA',
      params: indicators.ema.periods.join(', '),
      color: emaColors[0] ?? DEFAULT_EMA_COLORS[0],
      periodBadges: indicators.ema.periods.map((period, idx) => ({
        period,
        color: emaColors[idx] ?? DEFAULT_EMA_COLORS[idx % DEFAULT_EMA_COLORS.length],
      })),
    });
  }
  if (indicators.sma.enabled) {
    const smaColors = resolveMovingAverageColors(
      indicators.sma.periods,
      indicators.sma.colors,
      DEFAULT_SMA_COLORS
    );
    rows.push({
      key: 'sma',
      label: 'SMA',
      params: indicators.sma.periods.join(', '),
      color: smaColors[0] ?? DEFAULT_SMA_COLORS[0],
      periodBadges: indicators.sma.periods.map((period, idx) => ({
        period,
        color: smaColors[idx] ?? DEFAULT_SMA_COLORS[idx % DEFAULT_SMA_COLORS.length],
      })),
    });
  }
  if (indicators.boll.enabled) {
    rows.push({
      key: 'boll',
      label: 'BOLL',
      params: `${indicators.boll.period}, ${indicators.boll.stdDev}`,
      color: '#26a69a',
    });
  }
  if (indicators.vwap.enabled) {
    rows.push({
      key: 'vwap',
      label: 'VWAP',
      params: '',
      color: '#06b6d4',
    });
  }
  if (indicators.vol.enabled) {
    rows.push({
      key: 'vol',
      label: 'Vol',
      params: '',
      color: '#089981',
    });
  }
  if (indicators.rsi.enabled) {
    rows.push({
      key: 'rsi',
      label: 'RSI',
      params: `${indicators.rsi.period}`,
      color: '#a855f7',
    });
  }
  if (indicators.macd.enabled) {
    rows.push({
      key: 'macd',
      label: 'MACD',
      params: `${indicators.macd.fast}, ${indicators.macd.slow}, ${indicators.macd.signal}`,
      color: '#f59e0b',
    });
  }

  if (rows.length === 0) return null;

  return (
    <div
      data-testid="chart-indicator-legend"
      aria-label="Active chart indicators"
      className="pointer-events-none absolute top-[56px] left-2.5 z-10 flex flex-col items-start gap-0.5 select-none"
    >
      {rows.map((row) => {
        const isHidden = Boolean(hiddenIndicators[row.key]);
        return (
          <div
            key={row.key}
            data-testid={`indicator-legend-${row.key}`}
            className={`group pointer-events-auto flex items-center gap-1.5 rounded px-1.5 py-0.5 font-mono text-[11px] leading-none transition-colors hover:bg-[#1e222d]/90 ${
              isHidden ? 'text-[#5d606b]' : 'text-[#d1d4dc]'
            }`}
          >
            {row.periodBadges && row.periodBadges.length > 0 ? (
              <>
                <span className={isHidden ? 'line-through opacity-75' : 'font-medium'}>
                  {row.label}
                </span>
                <span className="flex items-center gap-1.5 text-[10px] tabular-nums">
                  {row.periodBadges.map((badge) => (
                    <span
                      key={badge.period}
                      data-testid={`indicator-legend-${row.key}-${badge.period}`}
                      className="inline-flex items-center gap-1"
                    >
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: isHidden ? '#5d606b' : badge.color }}
                        className="h-2 w-2 shrink-0 rounded-full"
                      />
                      <span className={isHidden ? 'text-[#5d606b]' : 'text-[#9598a1]'}>
                        {badge.period}
                      </span>
                    </span>
                  ))}
                </span>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: isHidden ? '#5d606b' : row.color }}
                  className="h-2 w-2 shrink-0 rounded-full"
                />
                <span className={isHidden ? 'line-through opacity-75' : 'font-medium'}>
                  {row.label}
                </span>
                {row.params && (
                  <span className="text-[10px] text-[#787b86] tabular-nums">({row.params})</span>
                )}
              </>
            )}
            <div
              className={`ml-0.5 flex items-center gap-0.5 transition-opacity ${
                isHidden
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
              }`}
            >
              <button
                type="button"
                data-testid={`indicator-eye-${row.key}`}
                title={isHidden ? `Show ${row.label}` : `Hide ${row.label}`}
                aria-label={isHidden ? `Show ${row.label}` : `Hide ${row.label}`}
                aria-pressed={isHidden}
                onClick={() => onToggleVisible(row.key)}
                className="rounded p-0.5 text-[#868993] hover:bg-[#2a2e39] hover:text-white"
              >
                {isHidden ? (
                  <EyeOff className="h-3 w-3 text-[#f59e0b]" />
                ) : (
                  <Eye className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                data-testid={`indicator-remove-${row.key}`}
                title={`Remove ${row.label}`}
                aria-label={`Remove ${row.label}`}
                onClick={() => onRemove(row.key)}
                className="rounded p-0.5 text-[#868993] hover:bg-[#f23645]/20 hover:text-[#f23645]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
