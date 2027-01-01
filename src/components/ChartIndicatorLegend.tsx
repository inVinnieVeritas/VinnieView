import React, { useSyncExternalStore } from 'react';
import { BellPlus, Eye, EyeOff, Settings, X } from 'lucide-react';
import type { IndicatorKey, IndicatorSettings, TimeframeInterval } from '../types/trading';
import {
  EMPTY_OVERLAY_LEGEND_SNAPSHOT,
  formatOverlayLegendValue,
  type OverlayLegendStore,
} from '../utils/chartOverlayLegend';
import { useSymbolQuote } from '../services/quoteStore';
import { formatTimeframeBadge } from '../utils/cronAlerts';
import { formatPrice, getCurrencySymbol } from '../utils/market';
import { computeAvgEntryUnrealizedPnl, type ChartPositionMatch } from '../utils/portfolio';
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

const NOOP_SUBSCRIBE = () => () => {};
const GET_EMPTY_OVERLAY_SNAPSHOT = () => EMPTY_OVERLAY_LEGEND_SNAPSHOT;

interface ChartIndicatorLegendProps {
  symbol?: string;
  indicators: IndicatorSettings;
  hiddenIndicators: Partial<Record<IndicatorKey, boolean>>;
  activeInterval?: TimeframeInterval;
  onToggleVisible: (key: IndicatorKey) => void;
  onRemove: (key: IndicatorKey) => void;
  onOpenSettings?: (key: IndicatorKey) => void;
  onCreateEmaAlert?: (period: number) => void;
  chartPosition?: ChartPositionMatch | null;
  showAvgEntryLine?: boolean;
  showTradeMarkers?: boolean;
  pricePrecision?: number;
  hiddenForCompareMode?: boolean;
  onToggleAvgEntryLine?: () => void;
  onToggleTradeMarkers?: () => void;
  overlayValuesStore?: OverlayLegendStore | null;
  topOffsetPx?: number;
}

interface LegendRow {
  key: IndicatorKey;
  label: string;
  params: string;
  color: string;
  periodBadges?: Array<{ period: number; color: string; enabled: boolean }>;
  bollColors?: { upper: string; basis: string; lower: string };
}

export function ChartIndicatorLegend({
  symbol,
  indicators,
  hiddenIndicators,
  activeInterval,
  onToggleVisible,
  onRemove,
  onOpenSettings,
  onCreateEmaAlert,
  chartPosition = null,
  showAvgEntryLine = true,
  showTradeMarkers = true,
  pricePrecision = 2,
  hiddenForCompareMode = false,
  onToggleAvgEntryLine,
  onToggleTradeMarkers,
  overlayValuesStore = null,
  topOffsetPx = 48,
}: ChartIndicatorLegendProps) {
  const overlayValues = useSyncExternalStore(
    overlayValuesStore ? overlayValuesStore.subscribe : NOOP_SUBSCRIBE,
    overlayValuesStore ? overlayValuesStore.getSnapshot : GET_EMPTY_OVERLAY_SNAPSHOT,
    GET_EMPTY_OVERLAY_SNAPSHOT
  );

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
      bollColors: {
        upper: bollStyle.upper.color,
        basis: bollStyle.basis.color,
        lower: bollStyle.lower.color,
      },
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

  const hasAvgEntry =
    chartPosition?.avgBuyPrice !== null &&
    chartPosition?.avgBuyPrice !== undefined &&
    chartPosition.avgBuyPrice > 0;
  const liveQuote = useSymbolQuote(hasAvgEntry && !hiddenForCompareMode ? symbol : null);
  const liveCurrentPrice =
    typeof liveQuote?.price === 'number' && Number.isFinite(liveQuote.price) && liveQuote.price > 0
      ? liveQuote.price
      : overlayValues.latestClose ?? null;
  const avgEntryPnl =
    hasAvgEntry && chartPosition && chartPosition.avgBuyPrice !== null
      ? computeAvgEntryUnrealizedPnl({
          avgEntryPrice: chartPosition.avgBuyPrice,
          currentPrice: liveCurrentPrice,
          quantity: chartPosition.totalQuantity,
          currency: chartPosition.currency,
        })
      : null;
  const executionCount = chartPosition?.executions.length ?? 0;
  const showPositionRow = Boolean(
    chartPosition?.hasMatchedHolding &&
      !hiddenForCompareMode &&
      (hasAvgEntry || executionCount > 0)
  );

  if (rows.length === 0 && !showPositionRow) return null;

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
        top: `${topOffsetPx}px`,
        fontFamily: fontFamilyCss,
        fontSize: `${typography.fontSize}px`,
        fontWeight: fontWeightVal,
      }}
      className="pointer-events-none absolute left-2.5 right-[92px] z-10 flex flex-col items-start gap-1 select-none"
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
        const maSeriesValues =
          row.key === 'ema'
            ? overlayValues.ema
            : row.key === 'sma'
              ? overlayValues.sma
              : null;

        return (
          <div
            key={row.key}
            data-testid={`indicator-legend-${row.key}`}
            className={`pointer-events-none flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded bg-[#131722]/65 px-1.5 py-0.5 leading-normal ${
              isHidden ? 'text-[#5d606b]' : 'text-[#d1d4dc]'
            }`}
          >
            {row.periodBadges && row.periodBadges.length > 0 ? (
              <>
                <span className={isHidden ? 'line-through opacity-75' : ''}>{row.label}</span>
                <span
                  style={{ fontSize: `${badgeFontSize}px` }}
                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums"
                >
                  {row.periodBadges.map((badge, badgeIdx) => {
                    const dimmed = isHidden || !badge.enabled;
                    const canAlertBadge =
                      row.key === 'ema' && Boolean(onCreateEmaAlert) && badge.enabled;
                    const hasInlineValue =
                      !dimmed && maSeriesValues !== null && maSeriesValues.length > badgeIdx;
                    const inlineValueText = hasInlineValue
                      ? formatOverlayLegendValue(maSeriesValues[badgeIdx], pricePrecision)
                      : null;

                    return (
                      <span
                        key={`${badge.period}-${badgeIdx}`}
                        className="inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        {canAlertBadge ? (
                          <button
                            type="button"
                            data-testid={`indicator-legend-${row.key}-${badge.period}`}
                            title={`Create ${tfLabel} EMA ${badge.period} alert`}
                            aria-label={`Create ${tfLabel} EMA ${badge.period} alert`}
                            onClick={() => onCreateEmaAlert?.(badge.period)}
                            className="pointer-events-auto inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-[#38bdf8]/18 hover:text-[#bae6fd]"
                          >
                            <span
                              aria-hidden="true"
                              style={{ backgroundColor: dimmed ? '#5d606b' : badge.color }}
                              className="h-2 w-2 shrink-0 rounded-full"
                            />
                            <span
                              className={
                                dimmed
                                  ? 'text-[#5d606b] line-through opacity-70'
                                  : 'text-[#9598a1]'
                              }
                            >
                              {badge.period}
                            </span>
                          </button>
                        ) : (
                          <span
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
                                dimmed
                                  ? 'text-[#5d606b] line-through opacity-70'
                                  : 'text-[#9598a1]'
                              }
                            >
                              {badge.period}
                            </span>
                          </span>
                        )}
                        {inlineValueText !== null && (
                          <span
                            data-testid={`indicator-value-${row.key}-${badge.period}`}
                            style={{ color: badge.color }}
                            className="pointer-events-none tabular-nums"
                          >
                            {inlineValueText}
                          </span>
                        )}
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
                {row.key === 'boll' && !isHidden && overlayValues.boll && row.bollColors && (
                  <span
                    data-testid="indicator-value-boll"
                    style={{ fontSize: `${badgeFontSize}px` }}
                    className="pointer-events-none inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums"
                  >
                    <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                      <span className="text-[#787b86]">UP</span>
                      <span style={{ color: row.bollColors.upper }}>
                        {formatOverlayLegendValue(overlayValues.boll.up, pricePrecision)}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                      <span className="text-[#787b86]">MID</span>
                      <span style={{ color: row.bollColors.basis }}>
                        {formatOverlayLegendValue(overlayValues.boll.mid, pricePrecision)}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                      <span className="text-[#787b86]">DN</span>
                      <span style={{ color: row.bollColors.lower }}>
                        {formatOverlayLegendValue(overlayValues.boll.dn, pricePrecision)}
                      </span>
                    </span>
                  </span>
                )}
                {row.key === 'vwap' && !isHidden && overlayValues.vwap !== null && (
                  <span
                    data-testid="indicator-value-vwap"
                    style={{ color: row.color, fontSize: `${badgeFontSize}px` }}
                    className="pointer-events-none whitespace-nowrap tabular-nums"
                  >
                    {formatOverlayLegendValue(overlayValues.vwap, pricePrecision)}
                  </span>
                )}
              </>
            )}

            <div className="pointer-events-auto ml-0.5 flex items-center gap-0.5 opacity-75 transition-opacity hover:opacity-100 focus-within:opacity-100">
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

      {showPositionRow && chartPosition && (
        <div
          data-testid="indicator-legend-position"
          className="pointer-events-none flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded bg-[#131722]/75 px-1.5 py-0.5 leading-normal text-[#d1d4dc]"
        >
          {hasAvgEntry && chartPosition.avgBuyPrice !== null && (
            <button
              type="button"
              data-testid="legend-toggle-avg-entry"
              aria-pressed={showAvgEntryLine}
              title={
                showAvgEntryLine
                  ? 'Hide Average Entry price line'
                  : 'Show Average Entry price line'
              }
              onClick={onToggleAvgEntryLine}
              className={`pointer-events-auto inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-[#2a2e39]/80 ${
                showAvgEntryLine ? 'text-[#fde68a]' : 'text-[#5d606b]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${
                  showAvgEntryLine ? 'bg-[#f59e0b]' : 'bg-[#5d606b]'
                }`}
              />
              <span
                style={{ fontSize: `${badgeFontSize}px` }}
                className={`tabular-nums ${showAvgEntryLine ? '' : 'line-through opacity-75'}`}
              >
                Avg {getCurrencySymbol(chartPosition.currency)}
                {formatPrice(chartPosition.avgBuyPrice, pricePrecision)}
              </span>
              {avgEntryPnl && (
                <span
                  data-testid="legend-avg-entry-pnl"
                  style={{
                    fontSize: `${badgeFontSize}px`,
                    color: showAvgEntryLine ? avgEntryPnl.color : undefined,
                  }}
                  className={`tabular-nums ${showAvgEntryLine ? '' : 'opacity-65'}`}
                >
                  {avgEntryPnl.text}
                </span>
              )}
              {showAvgEntryLine ? (
                <Eye className="h-3 w-3 shrink-0 text-[#fbbf24]" />
              ) : (
                <EyeOff className="h-3 w-3 shrink-0 text-[#f59e0b]" />
              )}
            </button>
          )}

          {executionCount > 0 && (
            <button
              type="button"
              data-testid="legend-toggle-trade-markers"
              aria-pressed={showTradeMarkers}
              title={
                showTradeMarkers
                  ? 'Hide Buy/Sell trade execution markers'
                  : 'Show Buy/Sell trade execution markers'
              }
              onClick={onToggleTradeMarkers}
              className={`pointer-events-auto inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-[#2a2e39]/80 ${
                showTradeMarkers ? 'text-[#d1d4dc]' : 'text-[#5d606b]'
              }`}
            >
              <span
                aria-hidden="true"
                className="inline-flex items-center gap-0.5 font-mono text-[8px] font-bold"
              >
                <span className={showTradeMarkers ? 'text-[#089981]' : 'text-[#5d606b]'}>▲</span>
                <span className={showTradeMarkers ? 'text-[#f23645]' : 'text-[#5d606b]'}>▼</span>
              </span>
              <span
                style={{ fontSize: `${badgeFontSize}px` }}
                className={`tabular-nums ${showTradeMarkers ? '' : 'line-through opacity-75'}`}
              >
                Trades ({executionCount})
              </span>
              {showTradeMarkers ? (
                <Eye className="h-3 w-3 shrink-0 text-[#868993]" />
              ) : (
                <EyeOff className="h-3 w-3 shrink-0 text-[#f59e0b]" />
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
