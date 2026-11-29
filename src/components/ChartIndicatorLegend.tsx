import React from 'react';
import { Eye, EyeOff, Settings, X } from 'lucide-react';
import type { IndicatorKey, IndicatorSettings } from '../types/trading';
import {
  DEFAULT_EMA_COLORS,
  DEFAULT_SMA_COLORS,
  getIndicatorFontFamilyCss,
  resolveIndicatorLegendTypography,
  resolveMovingAverageLines,
} from '../utils/storage';

interface ChartIndicatorLegendProps {
  indicators: IndicatorSettings;
  hiddenIndicators: Partial<Record<IndicatorKey, boolean>>;
  onToggleVisible: (key: IndicatorKey) => void;
  onRemove: (key: IndicatorKey) => void;
  onOpenSettings?: (key: 'ema' | 'sma') => void;
}

interface LegendRow {
  key: IndicatorKey;
  label: string;
  params: string;
  color: string;
  configurable?: boolean;
  periodBadges?: Array<{ period: number; color: string; enabled: boolean }>;
}

export function ChartIndicatorLegend({
  indicators,
  hiddenIndicators,
  onToggleVisible,
  onRemove,
  onOpenSettings,
}: ChartIndicatorLegendProps) {
  const rows: LegendRow[] = [];

  if (indicators.ema.enabled) {
    const emaLines = resolveMovingAverageLines(indicators.ema, DEFAULT_EMA_COLORS);
    rows.push({
      key: 'ema',
      label: 'EMA',
      params: indicators.ema.periods.join(', '),
      color: emaLines[0]?.color ?? DEFAULT_EMA_COLORS[0],
      configurable: true,
      periodBadges: emaLines.map((line) => ({
        period: line.period,
        color: line.color,
        enabled: line.enabled,
      })),
    });
  }
  if (indicators.sma.enabled) {
    const smaLines = resolveMovingAverageLines(indicators.sma, DEFAULT_SMA_COLORS);
    rows.push({
      key: 'sma',
      label: 'MA',
      params: indicators.sma.periods.join(', '),
      color: smaLines[0]?.color ?? DEFAULT_SMA_COLORS[0],
      configurable: true,
      periodBadges: smaLines.map((line) => ({
        period: line.period,
        color: line.color,
        enabled: line.enabled,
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

  const typography = resolveIndicatorLegendTypography(indicators.legendTypography);
  const fontFamilyCss = getIndicatorFontFamilyCss(typography.fontFamily);
  const fontWeightVal = typography.fontWeight === 'bold' ? 700 : 400;
  const badgeFontSize = Math.max(9, typography.fontSize - 1);

  return (
    <div
      data-testid="chart-indicator-legend"
      aria-label="Active chart indicators"
      style={{
        fontFamily: fontFamilyCss,
        fontSize: `${typography.fontSize}px`,
        fontWeight: fontWeightVal,
      }}
      className="pointer-events-none absolute top-[56px] left-2.5 z-10 flex flex-col items-start gap-0.5 select-none"
    >
      {rows.map((row) => {
        const isHidden = Boolean(hiddenIndicators[row.key]);
        const isConfigurable = Boolean(row.configurable && onOpenSettings);
        const settingsKey = row.key === 'ema' || row.key === 'sma' ? row.key : null;

        return (
          <div
            key={row.key}
            data-testid={`indicator-legend-${row.key}`}
            className={`group pointer-events-auto flex items-center gap-1.5 rounded px-1.5 py-0.5 leading-snug transition-colors hover:bg-[#1e222d]/90 ${
              isHidden ? 'text-[#5d606b]' : 'text-[#d1d4dc]'
            }`}
          >
            {row.periodBadges && row.periodBadges.length > 0 ? (
              <>
                <span className={isHidden ? 'line-through opacity-75' : ''}>{row.label}</span>
                <span
                  style={{ fontSize: `${badgeFontSize}px` }}
                  className="flex items-center gap-1.5 tabular-nums"
                >
                  {row.periodBadges.map((badge) => {
                    const dimmed = isHidden || !badge.enabled;
                    return (
                      <span
                        key={badge.period}
                        data-testid={`indicator-legend-${row.key}-${badge.period}`}
                        className="inline-flex items-center gap-1"
                      >
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: dimmed ? '#5d606b' : badge.color }}
                          className="h-2 w-2 shrink-0 rounded-full"
                        />
                        <span
                          className={
                            dimmed ? 'text-[#5d606b] line-through opacity-70' : 'text-[#9598a1]'
                          }
                        >
                          {badge.period}
                        </span>
                      </span>
                    );
                  })}
                </span>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: isHidden ? '#5d606b' : row.color }}
                  className="h-2 w-2 shrink-0 rounded-full"
                />
                <span className={isHidden ? 'line-through opacity-75' : ''}>{row.label}</span>
                {row.params && (
                  <span
                    style={{ fontSize: `${badgeFontSize}px` }}
                    className="text-[#787b86] tabular-nums"
                  >
                    ({row.params})
                  </span>
                )}
              </>
            )}

            <div
              className={`ml-0.5 flex items-center gap-0.5 transition-opacity ${
                isHidden || isConfigurable
                  ? 'opacity-75 group-hover:opacity-100 focus-within:opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
              }`}
            >
              {isConfigurable && settingsKey && (
                <button
                  type="button"
                  data-testid={`indicator-settings-${settingsKey}`}
                  title={`${row.label} Settings`}
                  aria-label={`${row.label} Settings`}
                  onClick={() => onOpenSettings?.(settingsKey)}
                  className="rounded p-0.5 text-[#868993] hover:bg-[#2a2e39] hover:text-white"
                >
                  <Settings className="h-3 w-3" />
                </button>
              )}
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
