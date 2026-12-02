import React from 'react';
import { BellPlus, Eye, EyeOff, Settings, X } from 'lucide-react';
import type { IndicatorKey, IndicatorSettings, TimeframeInterval } from '../types/trading';
import { formatTimeframeBadge } from '../utils/cronAlerts';
import {
  DEFAULT_EMA_COLORS,
  DEFAULT_SMA_COLORS,
  getIndicatorFontFamilyCss,
  resolveBollStyle,
  resolveIndicatorLegendTypography,
  resolveMacdStyle,
  resolveMovingAverageLines,
  resolveRsiStyle,
  resolveVolStyle,
  resolveVwapStyle,
} from '../utils/storage';

interface ChartIndicatorLegendProps {
  indicators: IndicatorSettings;
  hiddenIndicators: Partial<Record<IndicatorKey, boolean>>;
  activeInterval?: TimeframeInterval;
  onToggleVisible: (key: IndicatorKey) => void;
  onRemove: (key: IndicatorKey) => void;
  onOpenSettings?: (key: IndicatorKey) => void;
  onCreateEmaAlert?: (period: number) => void;
}

interface LegendRow {
  key: IndicatorKey;
  label: string;
  params: string;
  color: string;
  periodBadges?: Array<{ period: number; color: string; enabled: boolean }>;
}

export function ChartIndicatorLegend({
  indicators,
  hiddenIndicators,
  activeInterval,
  onToggleVisible,
  onRemove,
  onOpenSettings,
  onCreateEmaAlert,
}: ChartIndicatorLegendProps) {
  const rows: LegendRow[] = [];

  if (indicators.ema.enabled) {
    const emaLines = resolveMovingAverageLines(indicators.ema, DEFAULT_EMA_COLORS);
    rows.push({
      key: 'ema',
      label: 'EMA',
      params: indicators.ema.periods.join(', '),
      color: emaLines[0]?.color ?? DEFAULT_EMA_COLORS[0],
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
      periodBadges: smaLines.map((line) => ({
        period: line.period,
        color: line.color,
        enabled: line.enabled,
      })),
    });
  }
  if (indicators.boll.enabled) {
    const bollStyle = resolveBollStyle(indicators.boll);
    rows.push({
      key: 'boll',
      label: 'BOLL',
      params: `${indicators.boll.period}, ${indicators.boll.stdDev}`,
      color: bollStyle.upper.color,
    });
  }
  if (indicators.vwap.enabled) {
    const vwapStyle = resolveVwapStyle(indicators.vwap);
    rows.push({
      key: 'vwap',
      label: 'VWAP',
      params: '',
      color: vwapStyle.line.color,
    });
  }
  if (indicators.vol.enabled) {
    const volStyle = resolveVolStyle(indicators.vol);
    rows.push({
      key: 'vol',
      label: 'Vol',
      params: volStyle.showMa ? `MA ${volStyle.maPeriod}` : '',
      color: volStyle.upColor,
    });
  }
  if (indicators.rsi.enabled) {
    const rsiStyle = resolveRsiStyle(indicators.rsi);
    rows.push({
      key: 'rsi',
      label: 'RSI',
      params: `${indicators.rsi.period}`,
      color: rsiStyle.line.color,
    });
  }
  if (indicators.macd.enabled) {
    const macdStyle = resolveMacdStyle(indicators.macd);
    rows.push({
      key: 'macd',
      label: 'MACD',
      params: `${indicators.macd.fast}, ${indicators.macd.slow}, ${indicators.macd.signal}`,
      color: macdStyle.macdLine.color,
    });
  }

  if (rows.length === 0) return null;

  const typography = resolveIndicatorLegendTypography(indicators.legendTypography);
  const fontFamilyCss = getIndicatorFontFamilyCss(typography.fontFamily);
  const fontWeightVal = typography.fontWeight === 'bold' ? 700 : 400;
  const badgeFontSize = Math.max(9, typography.fontSize - 1);
  const tfLabel = activeInterval ? formatTimeframeBadge(activeInterval) : '1D';

  return (
    <div
      data-testid="chart-indicator-legend"
      aria-label="Active chart indicators"
      style={{
        fontFamily: fontFamilyCss,
        fontSize: `${typography.fontSize}px`,
        fontWeight: fontWeightVal,
      }}
      className="pointer-events-none absolute top-[58px] left-2.5 right-20 z-10 flex flex-col items-start gap-1.5 select-none"
    >
      {rows.map((row) => {
        const isHidden = Boolean(hiddenIndicators[row.key]);
        const canConfigure = Boolean(onOpenSettings);
        const firstEnabledEmaPeriod =
          row.key === 'ema'
            ? row.periodBadges?.find((b) => b.enabled)?.period ??
              row.periodBadges?.[0]?.period ??
              200
            : null;

        return (
          <div
            key={row.key}
            data-testid={`indicator-legend-${row.key}`}
            className={`group pointer-events-auto flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-1 rounded bg-[#131722]/65 px-1.5 py-0.5 leading-normal transition-colors hover:bg-[#1e222d]/90 ${
              isHidden ? 'text-[#5d606b]' : 'text-[#d1d4dc]'
            }`}
          >
            {row.periodBadges && row.periodBadges.length > 0 ? (
              <>
                <span className={isHidden ? 'line-through opacity-75' : ''}>{row.label}</span>
                <span
                  style={{ fontSize: `${badgeFontSize}px` }}
                  className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums"
                >
                  {row.periodBadges.map((badge) => {
                    const dimmed = isHidden || !badge.enabled;
                    const canAlertBadge = row.key === 'ema' && Boolean(onCreateEmaAlert) && badge.enabled;
                    if (canAlertBadge) {
                      return (
                        <button
                          key={badge.period}
                          type="button"
                          data-testid={`indicator-legend-${row.key}-${badge.period}`}
                          title={`Create ${tfLabel} EMA ${badge.period} alert`}
                          aria-label={`Create ${tfLabel} EMA ${badge.period} alert`}
                          onClick={() => onCreateEmaAlert?.(badge.period)}
                          className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-[#38bdf8]/18 hover:text-[#bae6fd]"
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
                        </button>
                      );
                    }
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
                isHidden || canConfigure
                  ? 'opacity-75 group-hover:opacity-100 focus-within:opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
              }`}
            >
              {row.key === 'ema' && onCreateEmaAlert && firstEnabledEmaPeriod !== null && (
                <button
                  type="button"
                  data-testid="indicator-ema-alert-btn"
                  title={`Create dynamic EMA ${firstEnabledEmaPeriod} alert (${tfLabel})`}
                  aria-label={`Create dynamic EMA ${firstEnabledEmaPeriod} alert`}
                  onClick={() => onCreateEmaAlert(firstEnabledEmaPeriod)}
                  className="rounded p-0.5 text-[#38bdf8] hover:bg-[#38bdf8]/20 hover:text-[#bae6fd]"
                >
                  <BellPlus className="h-3 w-3" />
                </button>
              )}
              {canConfigure && (
                <button
                  type="button"
                  data-testid={`indicator-settings-${row.key}`}
                  title={`${row.label} Settings`}
                  aria-label={`${row.label} Settings`}
                  onClick={() => onOpenSettings?.(row.key)}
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
