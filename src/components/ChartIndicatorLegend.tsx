import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BellPlus, ChevronDown, ChevronUp, Eye, EyeOff, Settings, X } from 'lucide-react';
import type { IndicatorKey, IndicatorSettings, TimeframeInterval } from '../types/trading';
import {
  EMPTY_OVERLAY_LEGEND_SNAPSHOT,
  formatOverlayLegendValue,
  type OverlayLegendStore,
} from '../utils/chartOverlayLegend';
import { useSymbolQuote } from '../services/quoteStore';
import { formatTimeframeBadge } from '../utils/cronAlerts';
import { formatPrice, formatSymbolDisplay, getCurrencySymbol } from '../utils/market';
import { resolveLegendTextColor } from '../utils/mobileChart';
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
  isPhoneChart?: boolean;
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
  isPhoneChart = false,
}: ChartIndicatorLegendProps) {
  const [mobileIndicatorsOpen, setMobileIndicatorsOpen] = useState(false);
  const mobileDropdownRef = useRef<HTMLDivElement | null>(null);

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

  // Collapse mobile indicator popover cleanly when switching to desktop or removing all indicators
  useEffect(() => {
    if (!isPhoneChart || rows.length === 0) {
      setMobileIndicatorsOpen(false);
    }
  }, [isPhoneChart, rows.length]);

  // Dismiss expanded mobile indicator panel when tapping outside on the chart or pressing Escape
  useEffect(() => {
    if (!isPhoneChart || !mobileIndicatorsOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && mobileDropdownRef.current?.contains(target)) {
        return;
      }
      setMobileIndicatorsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileIndicatorsOpen(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isPhoneChart, mobileIndicatorsOpen]);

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

  if (!isPhoneChart && rows.length === 0 && !showPositionRow) return null;

  const typography = resolveIndicatorLegendTypography(indicators.legendTypography);
  const fontFamilyCss = getIndicatorFontFamilyCss(typography.fontFamily);
  const fontWeightVal = typography.fontWeight === 'bold' ? 700 : 400;
  const effectiveFontSize = isPhoneChart ? Math.max(11.5, typography.fontSize) : typography.fontSize;
  const badgeFontSize = isPhoneChart
    ? Math.max(11.5, typography.fontSize - 0.5)
    : Math.max(9, typography.fontSize - 1);
  const tfLabel = activeInterval ? formatTimeframeBadge(activeInterval) : '1D';
  const displaySymbol = symbol ? formatSymbolDisplay(symbol) : '';

  const renderIndicatorRow = (row: LegendRow, mobilePanelItem = false) => {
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
        className={`${
          mobilePanelItem
            ? 'pointer-events-auto flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded px-1.5 py-1 leading-snug hover:bg-white/[0.04]'
            : 'pointer-events-none flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded bg-[#131722]/65 px-1.5 py-0.5 leading-normal'
        } ${isHidden ? 'text-[#5d606b]' : 'text-[#d1d4dc]'}`}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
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
                  const valueTextColor = resolveLegendTextColor(badge.color);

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
                          style={{ color: valueTextColor }}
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
                    <span style={{ color: resolveLegendTextColor(row.bollColors.upper) }}>
                      {formatOverlayLegendValue(overlayValues.boll.up, pricePrecision)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                    <span className="text-[#787b86]">MID</span>
                    <span style={{ color: resolveLegendTextColor(row.bollColors.basis) }}>
                      {formatOverlayLegendValue(overlayValues.boll.mid, pricePrecision)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                    <span className="text-[#787b86]">DN</span>
                    <span style={{ color: resolveLegendTextColor(row.bollColors.lower) }}>
                      {formatOverlayLegendValue(overlayValues.boll.dn, pricePrecision)}
                    </span>
                  </span>
                </span>
              )}
              {row.key === 'vwap' && !isHidden && overlayValues.vwap !== null && (
                <span
                  data-testid="indicator-value-vwap"
                  style={{
                    color: resolveLegendTextColor(row.color),
                    fontSize: `${badgeFontSize}px`,
                  }}
                  className="pointer-events-none whitespace-nowrap tabular-nums"
                >
                  {formatOverlayLegendValue(overlayValues.vwap, pricePrecision)}
                </span>
              )}
            </>
          )}
        </div>

        <div
          className={`pointer-events-auto ml-0.5 flex shrink-0 items-center ${
            mobilePanelItem
              ? 'gap-1 opacity-100'
              : 'gap-0.5 opacity-75 transition-opacity hover:opacity-100 focus-within:opacity-100'
          }`}
        >
          {row.key === 'ema' && onCreateEmaAlert && firstEnabledEmaPeriod !== null && (
            <button
              type="button"
              data-testid="indicator-ema-alert-btn"
              title={`Create dynamic EMA ${firstEnabledEmaPeriod} alert (${tfLabel})`}
              aria-label={`Create dynamic EMA ${firstEnabledEmaPeriod} alert`}
              onClick={() => onCreateEmaAlert(firstEnabledEmaPeriod)}
              className={`rounded text-[#38bdf8] hover:bg-[#38bdf8]/20 hover:text-[#bae6fd] ${
                mobilePanelItem ? 'p-1' : 'p-0.5'
              }`}
            >
              <BellPlus className={mobilePanelItem ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
            </button>
          )}
          {canConfigure && (
            <button
              type="button"
              data-testid={`indicator-settings-${row.key}`}
              title={`${row.label} Settings`}
              aria-label={`${row.label} Settings`}
              onClick={() => {
                if (mobilePanelItem) setMobileIndicatorsOpen(false);
                onOpenSettings?.(row.key);
              }}
              className={`rounded text-[#868993] hover:bg-[#2a2e39] hover:text-white ${
                mobilePanelItem ? 'p-1' : 'p-0.5'
              }`}
            >
              <Settings className={mobilePanelItem ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
            </button>
          )}
          <button
            type="button"
            data-testid={`indicator-eye-${row.key}`}
            title={isHidden ? `Show ${row.label}` : `Hide ${row.label}`}
            aria-label={isHidden ? `Show ${row.label}` : `Hide ${row.label}`}
            aria-pressed={isHidden}
            onClick={() => onToggleVisible(row.key)}
            className={`rounded text-[#868993] hover:bg-[#2a2e39] hover:text-white ${
              mobilePanelItem ? 'p-1' : 'p-0.5'
            }`}
          >
            {isHidden ? (
              <EyeOff className={`${mobilePanelItem ? 'h-3.5 w-3.5' : 'h-3 w-3'} text-[#f59e0b]`} />
            ) : (
              <Eye className={mobilePanelItem ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
            )}
          </button>
          <button
            type="button"
            data-testid={`indicator-remove-${row.key}`}
            title={`Remove ${row.label}`}
            aria-label={`Remove ${row.label}`}
            onClick={() => onRemove(row.key)}
            className={`rounded text-[#868993] hover:bg-[#f23645]/20 hover:text-[#f23645] ${
              mobilePanelItem ? 'p-1' : 'p-0.5'
            }`}
          >
            <X className={mobilePanelItem ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
          </button>
        </div>
      </div>
    );
  };

  const positionRowNode =
    showPositionRow && chartPosition ? (
      <div
        data-testid="indicator-legend-position"
        className={`pointer-events-none flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded bg-[#131722]/75 px-1.5 py-0.5 leading-normal text-[#d1d4dc] ${
          isPhoneChart ? 'text-[11.5px]' : ''
        }`}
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
    ) : null;

  const showMobileAvgRow = Boolean(
    chartPosition?.hasMatchedHolding && !hiddenForCompareMode && hasAvgEntry && chartPosition.avgBuyPrice !== null
  );
  const showMobileTradesChip = Boolean(
    chartPosition?.hasMatchedHolding && !hiddenForCompareMode && executionCount > 0
  );

  if (isPhoneChart) {
    return (
      <>
        {/* Mobile Row 1: SYMBOL · TF inline with compact Ind (N) ▾ & compact ▲▼ N Trades chip */}
        <div
          ref={mobileDropdownRef}
          data-testid="mobile-chart-header-hud"
          className="pointer-events-none absolute top-[5px] left-2.5 z-20 flex max-w-[calc(100%-72px)] flex-col items-start gap-1 select-none"
        >
          <div className="flex max-w-full items-center gap-1.5">
            {displaySymbol && (
              <span
                data-testid="mobile-chart-symbol-header"
                className="min-w-0 truncate font-mono text-[12px] leading-tight font-semibold text-[#d1d4dc]"
              >
                {displaySymbol} · {tfLabel}
              </span>
            )}
            {rows.length > 0 && (
              <button
                type="button"
                data-testid="mobile-indicators-toggle"
                aria-expanded={mobileIndicatorsOpen}
                aria-label={
                  mobileIndicatorsOpen
                    ? `Collapse ${rows.length} active indicators`
                    : `Expand ${rows.length} active indicators`
                }
                onClick={() => setMobileIndicatorsOpen((prev) => !prev)}
                className={`pointer-events-auto inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[10.5px] leading-none font-medium transition-colors active:scale-[0.98] ${
                  mobileIndicatorsOpen
                    ? 'border-[#60a5fa]/45 bg-[#1e293b]/92 text-[#93c5fd]'
                    : 'border-white/10 bg-[#181c27]/85 text-[#d1d4dc] hover:border-white/20 hover:text-white'
                }`}
              >
                <span>Ind ({rows.length})</span>
                {mobileIndicatorsOpen ? (
                  <ChevronUp className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                )}
              </button>
            )}
            {showMobileTradesChip && (
              <button
                type="button"
                data-testid="legend-toggle-trade-markers"
                aria-pressed={showTradeMarkers}
                title={
                  showTradeMarkers
                    ? 'Hide Buy/Sell trade execution markers'
                    : 'Show Buy/Sell trade execution markers'
                }
                aria-label={
                  showTradeMarkers
                    ? `Hide ${executionCount} trade execution markers`
                    : `Show ${executionCount} trade execution markers`
                }
                onClick={onToggleTradeMarkers}
                className={`pointer-events-auto inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px] leading-none font-medium tabular-nums transition-colors active:scale-[0.98] ${
                  showTradeMarkers
                    ? 'border-white/10 bg-[#181c27]/85 text-[#d1d4dc]'
                    : 'border-white/5 bg-[#131722]/75 text-[#5d606b]'
                }`}
              >
                <span aria-hidden="true" className="inline-flex items-center gap-px text-[8px] font-bold">
                  <span className={showTradeMarkers ? 'text-[#089981]' : 'text-[#5d606b]'}>▲</span>
                  <span className={showTradeMarkers ? 'text-[#f23645]' : 'text-[#5d606b]'}>▼</span>
                </span>
                <span className={showTradeMarkers ? '' : 'line-through opacity-75'}>
                  {executionCount}
                </span>
                {showTradeMarkers ? (
                  <Eye className="h-2.5 w-2.5 shrink-0 text-[#868993]" />
                ) : (
                  <EyeOff className="h-2.5 w-2.5 shrink-0 text-[#f59e0b]" />
                )}
              </button>
            )}
          </div>

          {mobileIndicatorsOpen && rows.length > 0 && (
            <div
              data-testid="mobile-indicators-panel"
              style={{
                fontFamily: fontFamilyCss,
                fontSize: `${effectiveFontSize}px`,
                fontWeight: fontWeightVal,
              }}
              className="pointer-events-auto flex w-full max-w-full flex-col gap-0.5 rounded-md border border-white/10 bg-[#131722]/90 p-1.5 shadow-xl backdrop-blur-sm"
            >
              {rows.map((row) => renderIndicatorRow(row, true))}
            </div>
          )}
        </div>

        {/* Mobile Row 3 (beneath canvas OHLCV): Single-line Avg Entry + live P&L row */}
        {showMobileAvgRow && chartPosition && chartPosition.avgBuyPrice !== null && (
          <div
            data-testid="chart-indicator-legend"
            aria-label="Active chart position controls"
            style={{
              top: `${topOffsetPx}px`,
              fontFamily: fontFamilyCss,
              fontWeight: fontWeightVal,
            }}
            className="pointer-events-none absolute left-2.5 z-10 flex max-w-[calc(100%-72px)] flex-col items-start select-none"
          >
            <div
              data-testid="indicator-legend-position"
              className="pointer-events-none flex max-w-full items-center rounded bg-[#131722]/75 px-1.5 py-0.5 leading-tight text-[#d1d4dc]"
            >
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
                className={`pointer-events-auto inline-flex min-w-0 items-center gap-1 whitespace-nowrap rounded px-0.5 py-0.5 font-mono text-[11px] transition-colors hover:bg-[#2a2e39]/80 ${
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
                  className={`tabular-nums ${showAvgEntryLine ? '' : 'line-through opacity-75'}`}
                >
                  Avg {getCurrencySymbol(chartPosition.currency)}
                  {formatPrice(chartPosition.avgBuyPrice, pricePrecision)}
                </span>
                {avgEntryPnl && (
                  <span
                    data-testid="legend-avg-entry-pnl"
                    style={{
                      color: showAvgEntryLine ? avgEntryPnl.color : undefined,
                    }}
                    className={`truncate tabular-nums ${showAvgEntryLine ? '' : 'opacity-65'}`}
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
            </div>
          </div>
        )}
      </>
    );
  }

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
      {rows.map((row) => renderIndicatorRow(row, false))}
      {positionRowNode}
    </div>
  );
}
