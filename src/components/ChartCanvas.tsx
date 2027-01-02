import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Activity, AlertTriangle, Plus } from 'lucide-react';
import {
  dispose,
  init,
  type Chart,
  type DeepPartial,
  type IndicatorCreateTooltipDataSourceCallback,
  type IndicatorStyle,
  type Overlay,
  type OverlayCreate,
  type OverlayEvent,
  type OverlayStyle,
  type Styles,
} from 'klinecharts';
import { binanceWs } from '../services/binanceWs';
import { okxWs } from '../services/okxWs';
import { getQuote, subscribeQuote } from '../services/quoteStore';
import type {
  ChartDisplaySettings,
  CompareOverlayItem,
  DrawingToolId,
  EmaAlertSnapshot,
  EmojiMarkerExtendData,
  GifMarkerExtendData,
  GiphySearchItem,
  IndicatorKey,
  IndicatorLegendTypography,
  IndicatorLineStyle,
  IndicatorSettings,
  LineStyleType,
  MagnetMode,
  OhlcBar,
  PriceAlert,
  SerializedDrawing,
  SerializedDrawingStyles,
  SerializedPoint,
  TimeframeInterval,
} from '../types/trading';
import {
  DEFAULT_EMA_ALERT_PERIOD,
  DEFAULT_EMA_ALERT_TIMEFRAME,
  formatAlertConditionShort,
  isEmaAlert,
} from '../utils/alerts';
import { computeEmaSeries, formatTimeframeBadge, getLatestEmaValue } from '../utils/cronAlerts';
import {
  findNearestEmaHit,
  updateEmaLineConfig,
  type EmaHitCandidate,
  type EmaLinePatch,
  type EmaPolylineSample,
} from '../utils/emaHitTest';
import { registerCustomIndicators } from '../utils/customIndicators';
import {
  AVG_ENTRY_OVERLAY_Z_LEVEL,
  LIVE_PRICE_OVERLAY_Z_LEVEL,
  LIVE_PRICE_TAG_BORDER_SIZE,
  TRADE_MARKER_OVERLAY_Z_LEVEL,
  registerCustomOverlays,
  buildAiTaLevelOverlayDescriptors,
  createPriceAlertOverlayExtendData,
  type AiTaLevelOverlayData,
  type AvgEntryOverlayData,
  type LivePriceTagExtendData,
  type PriceAlertOverlayData,
  type TradeExecutionMarkerOverlayItem,
  type TradeExecutionMarkersOverlayData,
} from '../utils/customOverlays';
import {
  computeMobileOhlcvClearancePx,
  computeVolumePaneHeight,
  estimateCandleIntervalMs,
  findEnclosingCandleIndex,
  isPointAnnotationDrawing,
  MOBILE_CHART_BREAKPOINT_PX,
  resolveChartCanvasTypography,
  resolveMobileChartDeclutterState,
} from '../utils/mobileChart';
import type { AiTaLevel, KeyFactsTimeframe } from '../utils/keyFacts';
import type { ChartPositionMatch } from '../utils/portfolio';
import { getChartMarkerLabel } from '../utils/chartMarkerIcons';
import { buildDemoCandles, isDemoMode } from '../utils/demoMode';
import { isRatioSymbol } from '../utils/ratio';
import { ChartMarkerIcon } from './ChartMarkerIcon';
import { CompareOverlayLayer } from './CompareOverlayLayer';
import {
  buildEmptyCanvasIndicatorTooltip,
  computeOhlcvHeaderClearancePx,
  createOverlayLegendStore,
  extractOverlayLegendSnapshot,
  type OverlayLegendStore,
} from '../utils/chartOverlayLegend';
import {
  arePointsEqual,
  cloneDrawing,
  cloneDrawingWithOffset,
  computeClonePriceOffset,
  createDrawingHistory,
  generateDrawingId,
  getVisiblePriceBounds,
  pushDrawingHistory,
  reconcileRemoteHistory,
  redoDrawingHistory,
  undoDrawingHistory,
  type DrawingHistoryState,
} from '../utils/drawingHistory';
import {
  computeCandleCloseCountdown,
  computeQuickRangeBarSpace,
  computeResizeViewportPlan,
  formatLiveClock,
  formatMajorYAxisTickText,
  QUICK_RANGE_OPTIONS,
  type QuickRangeId,
  type QuickRangeOption,
  type ResizeViewportSnapshot,
} from '../utils/chartChrome';
import {
  computeAutoFitBarSpace,
  dedupeOlderBars,
  formatPrice,
  formatSymbolDisplay,
  formatVolume,
  getSymbolVenueLabel,
  intervalToOkxBar,
  intervalToPeriod,
  isDexSymbol,
  isKrakenSymbol,
  isKucoinSymbol,
  isOkxSymbol,
  isStockSymbol,
  parseKrakenSymbol,
  parseKucoinSymbol,
  parseOkxSymbol,
  periodToInterval,
  TIMEFRAMES,
} from '../utils/market';
import {
  areDrawingsEqual,
  DEFAULT_DRAWING_COLOR,
  DEFAULT_EMA_COLORS,
  DEFAULT_EMOJI_COLOR,
  DEFAULT_GIF_OPACITY,
  DEFAULT_GIF_WIDTH,
  DEFAULT_NEW_EMOJI_FONT_SIZE,
  DEFAULT_SMA_COLORS,
  getIndicatorFontFamilyCss,
  hexToRgba,
  MAX_EMOJI_FONT_SIZE,
  MAX_GIF_WIDTH,
  MIN_EMOJI_FONT_SIZE,
  MIN_GIF_WIDTH,
  resolveBollStyle,
  resolveIndicatorLegendTypography,
  resolveMacdStyle,
  resolveMovingAverageLines,
  resolveRsiStyle,
  resolveVolStyle,
  resolveVwapStyle,
  sanitizeDrawing,
  sanitizeEmojiExtendData,
  sanitizeGifExtendData,
} from '../utils/storage';
import { AvgEntryTopBadgeLayer } from './AvgEntryTopBadgeLayer';
import { ChartAlertPopover, type ChartAlertEditPatch } from './ChartAlertPopover';
import { ChartIndicatorLegend } from './ChartIndicatorLegend';
import { EmaLinePopover } from './EmaLinePopover';
import { FloatingDrawingToolbar } from './FloatingDrawingToolbar';
import {
  convertCanvasPixelToPoint,
  getCandlePaneRect,
  GifOverlayLayer,
  type StickerTransformPatch,
} from './GifOverlayLayer';
import { MobileChartFooterBar } from './MobileChartFooterBar';
import type { ActiveBarsSummary } from './SymbolDetailsCard';
import { TextNotePopover } from './TextNotePopover';
import { TradeMarkersOverlayLayer } from './TradeMarkersOverlayLayer';

const USER_DRAWINGS_GROUP = 'user_drawings';
const MEASURE_GROUP = 'temporary_measure';
const PRICE_ALERTS_GROUP = 'price_alerts';
const POSITION_OVERLAY_GROUP = 'portfolio_position';
const TRADE_MARKERS_OVERLAY_GROUP = 'portfolio_trade_markers';
export const AI_TA_LEVELS_GROUP = 'ai_ta_levels';
const LIVE_PRICE_OVERLAY_GROUP = 'live_price_tag';
const LIVE_PRICE_OVERLAY_ID = 'live_price_tag_overlay';
const BINANCE_PAGE_LIMIT = 1000;

function isHtmlStickerDrawing(name: string | undefined): boolean {
  return name === 'gifMarker' || name === 'emojiMarker';
}

function computeRecentBarsSummary(bars: OhlcBar[]): ActiveBarsSummary | null {
  if (bars.length === 0) return null;
  const last = bars[bars.length - 1];
  const cutoff = last.timestamp - 24 * 60 * 60 * 1000;
  let high = last.high;
  let low = last.low;
  let volume = 0;

  // For daily/weekly bars, use the latest candle directly; for intraday, roll up last 24h
  const spacing =
    bars.length >= 2 ? last.timestamp - bars[bars.length - 2].timestamp : 24 * 60 * 60 * 1000;
  if (spacing >= 20 * 60 * 60 * 1000) {
    return {
      high: last.high,
      low: last.low,
      volume: last.volume ?? 0,
    };
  }

  for (let i = bars.length - 1; i >= 0; i--) {
    const b = bars[i];
    if (b.timestamp < cutoff) break;
    if (b.high > high) high = b.high;
    if (b.low < low) low = b.low;
    volume += b.volume ?? 0;
  }
  return { high, low, volume };
}

export interface ChartCanvasHandle {
  deleteSelectedDrawing: () => void;
  clearAllDrawings: () => void;
  toggleLockAllDrawings: () => void;
  cancelActiveTool: () => void;
  resetView: () => void;
  undo: () => void;
  redo: () => void;
  pinHorizontalLevel: (drawing: SerializedDrawing, expectedSymbol?: string) => boolean;
}

interface ChartCanvasProps {
  symbol: string;
  interval: TimeframeInterval;
  pricePrecision: number;
  volumePrecision: number;
  indicators: IndicatorSettings;
  hiddenIndicators: Partial<Record<IndicatorKey, boolean>>;
  display: ChartDisplaySettings;
  activeTool: DrawingToolId;
  magnetMode: MagnetMode;
  stayInDrawingMode: boolean;
  drawingsHidden: boolean;
  mobilePointAnnotationsOverride?: boolean | null;
  selectedEmoji: string;
  selectedGif?: GiphySearchItem | null;
  savedDrawings: SerializedDrawing[];
  drawingsRevision: number;
  disableShortcuts?: boolean;
  onActiveToolChange: (tool: DrawingToolId) => void;
  onDrawingsChange: (symbol: string, drawings: SerializedDrawing[]) => void;
  onSelectedDrawingChange: (hasSelected: boolean) => void;
  onHistoryStateChange?: (state: { canUndo: boolean; canRedo: boolean }) => void;
  onToggleIndicatorVisible: (key: IndicatorKey) => void;
  onRemoveIndicator: (key: IndicatorKey) => void;
  onOpenIndicatorSettings?: (key: IndicatorKey) => void;
  onIndicatorsChange?: (next: IndicatorSettings) => void;
  onTogglePriceScale: () => void;
  onSelectInterval: (interval: TimeframeInterval) => void;
  onLatestBar?: (symbol: string, bar: OhlcBar) => void;
  onActiveBarsSummary?: (summary: ActiveBarsSummary | null) => void;
  onInitialBarsLoaded?: (symbol: string, bars: OhlcBar[]) => void;
  onResolvedPrecision?: (symbol: string, pricePrecision: number, volumePrecision: number) => void;
  onCreateAlertAtPrice?: (symbol: string, price: number, note?: string) => void;
  onCreateEmaAlert?: (symbol: string, period: number, timeframe: TimeframeInterval) => void;
  symbolAlerts?: PriceAlert[];
  emaSnapshots?: Record<string, EmaAlertSnapshot>;
  onUpdateAlert?: (alertId: string, patch: ChartAlertEditPatch) => void;
  onToggleAlert?: (alertId: string) => void;
  onRearmAlert?: (alertId: string) => void;
  onDeleteAlert?: (alertId: string) => void;
  compareOverlays?: CompareOverlayItem[];
  onToggleCompareVisibility?: (symbol: string) => void;
  onRemoveCompareOverlay?: (symbol: string) => void;
  onClearCompareOverlays?: () => void;
  onOpenRatioFromCompare?: (ratioSymbol: string) => void;
  chartPosition?: ChartPositionMatch | null;
  aiTaLevels?: {
    symbol: string;
    timeframe: KeyFactsTimeframe;
    levels: AiTaLevel[];
    hiddenLevelKeys?: string[];
    currencySymbol?: string;
  } | null;
  onToggleTradeMarkers?: () => void;
  onToggleAvgEntryLine?: () => void;
}

interface PendingCtrlDragClone {
  cloneId: string;
  draggedId: string;
  initialPoints: SerializedPoint[];
}

interface TextNoteEditorState {
  overlayId: string;
  overlayName: string;
  isNew: boolean;
  initialText: string;
  x: number;
  y: number;
}

interface PriceAxisHoverState {
  y: number;
  left: number;
  price: number;
}

interface SelectedEmaLineState {
  lineIndex: number;
  period: number;
  x: number;
  y: number;
  value: number;
}

function toKLineOverlayStyles(s: SerializedDrawingStyles): DeepPartial<OverlayStyle> {
  const klineLineStyle: 'solid' | 'dashed' = s.lineStyle === 'solid' ? 'solid' : 'dashed';
  const dashedValue =
    s.lineStyle === 'dotted' ? [2, 3] : s.lineStyle === 'dashed' ? [6, 4] : [0, 0];

  return {
    line: {
      color: s.color,
      size: s.lineWidth,
      style: klineLineStyle,
      dashedValue,
    },
    point: {
      color: s.color,
      borderColor: '#131722',
      borderSize: 1.5,
      radius: 4,
      activeColor: '#ffffff',
      activeBorderColor: s.color,
      activeBorderSize: 2,
      activeRadius: 5,
    },
    text: {
      color: '#ffffff',
      backgroundColor: s.color,
      borderColor: s.color,
      borderSize: 1,
      borderRadius: 2,
      size: 11,
      family: 'JetBrains Mono, monospace',
      paddingLeft: 5,
      paddingRight: 5,
      paddingTop: 3,
      paddingBottom: 3,
    },
    polygon: {
      color: `${s.color}22`,
      borderColor: s.color,
      borderSize: s.lineWidth,
      borderStyle: klineLineStyle,
      borderDashedValue: dashedValue,
    },
    rect: {
      color: `${s.color}22`,
      borderColor: s.color,
      borderSize: s.lineWidth,
      borderStyle: klineLineStyle,
      borderDashedValue: dashedValue,
    },
  };
}

function extractDrawingStyles(overlay: Overlay): SerializedDrawingStyles {
  const line = overlay.styles?.line;
  const color =
    typeof line?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(line.color)
      ? line.color
      : DEFAULT_DRAWING_COLOR;
  let lineStyle: LineStyleType = 'solid';
  if (line?.style === 'dashed') {
    const firstDash = Array.isArray(line.dashedValue) ? Number(line.dashedValue[0]) : 6;
    lineStyle = Number.isFinite(firstDash) && firstDash > 0 && firstDash <= 3 ? 'dotted' : 'dashed';
  }
  const lineWidth =
    typeof line?.size === 'number' && Number.isFinite(line.size)
      ? Math.max(1, Math.min(4, Math.round(line.size)))
      : 2;
  return { color, lineStyle, lineWidth };
}

function serializeOverlay(overlay: Overlay): SerializedDrawing | null {
  if (overlay.name === 'measureTool') return null;

  const points: SerializedPoint[] = (overlay.points ?? [])
    .filter((pt) => pt && (typeof pt.timestamp === 'number' || typeof pt.value === 'number'))
    .map((pt) => {
      const clean: SerializedPoint = {};
      if (typeof pt.timestamp === 'number' && Number.isFinite(pt.timestamp)) {
        clean.timestamp = Math.trunc(pt.timestamp);
      }
      if (typeof pt.value === 'number' && Number.isFinite(pt.value)) {
        clean.value = pt.value;
      }
      return clean;
    });

  if (points.length === 0) return null;

  const extendData =
    overlay.name === 'emojiMarker'
      ? sanitizeEmojiExtendData(overlay.extendData) ?? undefined
      : typeof overlay.extendData === 'string'
        ? overlay.extendData
        : undefined;

  return sanitizeDrawing({
    id: overlay.id,
    name: overlay.name,
    points,
    styles: extractDrawingStyles(overlay),
    lock: Boolean(overlay.lock),
    extendData,
  });
}

function buildChartStyles(
  display: ChartDisplaySettings,
  pricePrecision: number,
  symbol: string,
  legendTypography?: IndicatorLegendTypography,
  isPhoneChart = false
): DeepPartial<Styles> {
  const typo = resolveIndicatorLegendTypography(legendTypography);
  const indicatorFontFamily = getIndicatorFontFamilyCss(typo.fontFamily);
  const indicatorFontWeight = typo.fontWeight === 'bold' ? '700' : 'normal';
  const canvasTypo = resolveChartCanvasTypography(isPhoneChart);
  return {
    grid: {
      show: display.showGrid,
      horizontal: {
        show: display.showGrid,
        size: 1,
        color: '#1e222d',
        style: 'solid',
      },
      vertical: {
        show: display.showGrid,
        size: 1,
        color: '#1e222d',
        style: 'solid',
      },
    },
    candle: {
      type: display.candleType,
      bar: {
        upColor: '#089981',
        downColor: '#f23645',
        noChangeColor: '#787b86',
        upBorderColor: '#089981',
        downBorderColor: '#f23645',
        noChangeBorderColor: '#787b86',
        upWickColor: '#089981',
        downWickColor: '#f23645',
        noChangeWickColor: '#787b86',
      },
      area: {
        lineSize: 2,
        lineColor: '#2962ff',
        backgroundColor: [
          { offset: 0, color: 'rgba(41, 98, 255, 0.25)' },
          { offset: 1, color: 'rgba(41, 98, 255, 0.01)' },
        ],
      },
      priceMark: {
        show: true,
        high: {
          show: true,
          color: '#d1d4dc',
          textSize: 10,
          textFamily: 'JetBrains Mono, monospace',
        },
        low: {
          show: true,
          color: '#d1d4dc',
          textSize: 10,
          textFamily: 'JetBrains Mono, monospace',
        },
        last: {
          show: true,
          upColor: '#089981',
          downColor: '#f23645',
          noChangeColor: '#787b86',
          line: {
            show: true,
            style: 'dashed',
            dashedValue: [5, 3],
            size: 1.5,
          },
          // Visible live price + countdown badge is drawn on top of all overlay pills via
          // the isolated `livePriceTag` overlay (`zLevel: LIVE_PRICE_OVERLAY_Z_LEVEL`).
          // Keeping `text.show: true` with matching font/padding/border metrics preserves
          // KLineCharts' Y-axis auto-width sizing and `computeLivePriceExclusionBox()`.
          text: {
            show: true,
            size: 12,
            paddingLeft: 10,
            paddingRight: 6,
            paddingTop: 4,
            paddingBottom: 4,
            color: 'transparent',
            backgroundColor: 'transparent',
            borderColor: 'transparent',
            borderSize: LIVE_PRICE_TAG_BORDER_SIZE,
            family: 'JetBrains Mono, monospace',
            weight: '700',
            borderRadius: 3,
          },
          extendTexts: [
            {
              show: true,
              position: 'below_price',
              updateInterval: 1000,
              size: 10,
              paddingLeft: 10,
              paddingRight: 6,
              paddingTop: 1,
              paddingBottom: 3,
              color: 'transparent',
              backgroundColor: 'transparent',
              borderColor: 'transparent',
              borderSize: 0,
              family: 'JetBrains Mono, monospace',
              weight: '600',
              borderRadius: 2,
            },
          ],
        },
      },
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        offsetLeft: 10,
        offsetTop: canvasTypo.ohlcOffsetTop,
        offsetRight: 10,
        offsetBottom: 4,
        title: {
          show: canvasTypo.ohlcTitleShow,
          size: 12,
          family: 'JetBrains Mono, monospace',
          weight: '600',
          color: '#d1d4dc',
          marginLeft: 0,
          marginTop: 2,
          marginRight: 10,
          marginBottom: 4,
          template: `${formatSymbolDisplay(symbol)} · {period}`,
        },
        legend: {
          size: canvasTypo.ohlcLegendSize,
          family: 'JetBrains Mono, monospace',
          weight: 'normal',
          color: '#d1d4dc',
          marginLeft: 0,
          marginTop: canvasTypo.ohlcLegendMarginTop,
          marginRight: canvasTypo.ohlcLegendMarginRight,
          marginBottom: canvasTypo.ohlcLegendMarginBottom,
          template: ({ current }) => {
            if (!current) return [];
            const isUp = current.close >= current.open;
            const valColor = isUp ? '#089981' : '#f23645';
            return [
              {
                title: { text: 'O ', color: '#787b86' },
                value: { text: formatPrice(current.open, pricePrecision), color: valColor },
              },
              {
                title: { text: 'H ', color: '#787b86' },
                value: { text: formatPrice(current.high, pricePrecision), color: valColor },
              },
              {
                title: { text: 'L ', color: '#787b86' },
                value: { text: formatPrice(current.low, pricePrecision), color: valColor },
              },
              {
                title: { text: 'C ', color: '#787b86' },
                value: { text: formatPrice(current.close, pricePrecision), color: valColor },
              },
              {
                title: { text: 'V ', color: '#787b86' },
                value: { text: formatVolume(current.volume), color: '#d1d4dc' },
              },
            ];
          },
        },
      },
    },
    indicator: {
      ohlc: {
        upColor: 'rgba(8, 153, 129, 0.55)',
        downColor: 'rgba(242, 54, 69, 0.55)',
        noChangeColor: '#787b86',
      },
      bars: [
        {
          style: 'fill',
          borderStyle: 'solid',
          borderSize: 1,
          borderDashedValue: [2, 2],
          upColor: 'rgba(8, 153, 129, 0.55)',
          downColor: 'rgba(242, 54, 69, 0.55)',
          noChangeColor: '#787b86',
        },
      ],
      lines: [
        { style: 'solid', smooth: false, size: 1.5, dashedValue: [2, 2], color: '#f59e0b' },
        { style: 'solid', smooth: false, size: 1.5, dashedValue: [2, 2], color: '#2962ff' },
        { style: 'solid', smooth: false, size: 1.5, dashedValue: [2, 2], color: '#a855f7' },
        { style: 'solid', smooth: false, size: 1.5, dashedValue: [2, 2], color: '#06b6d4' },
        { style: 'solid', smooth: false, size: 1.5, dashedValue: [2, 2], color: '#ec4899' },
      ],
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        offsetLeft: 10,
        offsetTop: 4,
        title: {
          show: true,
          showName: true,
          showParams: true,
          size: typo.fontSize,
          weight: indicatorFontWeight,
          family: indicatorFontFamily,
          color: '#787b86',
          marginTop: 4,
          marginBottom: 4,
        },
        legend: {
          size: typo.fontSize,
          weight: indicatorFontWeight,
          family: indicatorFontFamily,
          color: '#d1d4dc',
          marginTop: 4,
          marginBottom: 4,
        },
      },
    },
    xAxis: {
      show: true,
      axisLine: { show: true, color: '#2a2e39', size: 1 },
      tickLine: { show: true, size: 1, length: 3, color: '#2a2e39' },
      tickText: {
        show: true,
        color: canvasTypo.xAxisTickColor,
        family: 'JetBrains Mono, monospace',
        size: canvasTypo.xAxisTickSize,
      },
    },
    yAxis: {
      show: true,
      axisLine: { show: true, color: '#2a2e39', size: 1 },
      tickLine: { show: true, size: 1, length: 3, color: '#2a2e39' },
      tickText: {
        show: true,
        color: canvasTypo.yAxisTickColor,
        family: 'JetBrains Mono, monospace',
        size: canvasTypo.yAxisTickSize,
      },
    },
    separator: {
      size: 1,
      color: '#2a2e39',
      fill: true,
      activeBackgroundColor: 'rgba(41, 98, 255, 0.2)',
    },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        line: { show: true, style: 'dashed', dashedValue: [4, 2], size: 1, color: '#787b86' },
        text: {
          show: true,
          color: '#ffffff',
          size: 11,
          family: 'JetBrains Mono, monospace',
          backgroundColor: '#2a2e39',
          borderColor: '#3b4150',
          borderSize: 1,
          borderRadius: 2,
          paddingLeft: 5,
          paddingRight: 5,
          paddingTop: 3,
          paddingBottom: 3,
        },
      },
      vertical: {
        show: true,
        line: { show: true, style: 'dashed', dashedValue: [4, 2], size: 1, color: '#787b86' },
        text: {
          show: true,
          color: '#ffffff',
          size: 11,
          family: 'JetBrains Mono, monospace',
          backgroundColor: '#2a2e39',
          borderColor: '#3b4150',
          borderSize: 1,
          borderRadius: 2,
          paddingLeft: 5,
          paddingRight: 5,
          paddingTop: 3,
          paddingBottom: 3,
        },
      },
    },
    overlay: {
      line: {
        style: 'solid',
        smooth: false,
        color: DEFAULT_DRAWING_COLOR,
        size: 2,
        dashedValue: [6, 4],
      },
      point: {
        color: DEFAULT_DRAWING_COLOR,
        borderColor: '#131722',
        borderSize: 1.5,
        radius: 4,
        activeColor: '#ffffff',
        activeBorderColor: DEFAULT_DRAWING_COLOR,
        activeBorderSize: 2,
        activeRadius: 5,
      },
      text: {
        color: '#ffffff',
        size: 11,
        family: 'JetBrains Mono, monospace',
        backgroundColor: DEFAULT_DRAWING_COLOR,
        borderRadius: 2,
        paddingLeft: 5,
        paddingRight: 5,
        paddingTop: 3,
        paddingBottom: 3,
      },
    },
  };
}

export const ChartCanvas = React.memo(
  React.forwardRef<ChartCanvasHandle, ChartCanvasProps>(function ChartCanvas(
    {
      symbol,
      interval,
      pricePrecision,
      volumePrecision,
      indicators,
      hiddenIndicators,
      display,
      activeTool,
      magnetMode,
      stayInDrawingMode,
      drawingsHidden,
      mobilePointAnnotationsOverride = null,
      selectedEmoji,
      selectedGif = null,
      savedDrawings,
      drawingsRevision,
      disableShortcuts = false,
      onActiveToolChange,
      onDrawingsChange,
      onSelectedDrawingChange,
      onHistoryStateChange,
      onToggleIndicatorVisible,
      onRemoveIndicator,
      onOpenIndicatorSettings,
      onIndicatorsChange,
      onTogglePriceScale,
      onSelectInterval,
      onLatestBar,
      onActiveBarsSummary,
      onInitialBarsLoaded,
      onResolvedPrecision,
      onCreateAlertAtPrice,
      onCreateEmaAlert,
      symbolAlerts = [],
      emaSnapshots = {},
      onUpdateAlert,
      onToggleAlert,
      onRearmAlert,
      onDeleteAlert,
      compareOverlays = [],
      onToggleCompareVisibility,
      onRemoveCompareOverlay,
      onClearCompareOverlays,
      onOpenRatioFromCompare,
      chartPosition = null,
      aiTaLevels = null,
      onToggleTradeMarkers,
      onToggleAvgEntryLine,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<Chart | null>(null);

    const [loadingBars, setLoadingBars] = useState(true);
    const [loadingOlderBars, setLoadingOlderBars] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [selectedDrawing, setSelectedDrawing] = useState<SerializedDrawing | null>(null);
    const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
    const [selectedEmaLine, setSelectedEmaLine] = useState<SelectedEmaLineState | null>(null);
    const [textNoteEditor, setTextNoteEditor] = useState<TextNoteEditorState | null>(null);
    const [barCount, setBarCount] = useState(0);
    const [measureActive, setMeasureActive] = useState(false);
    const [rearmVersion, setRearmVersion] = useState(0);
    const [percentageScale, setPercentageScale] = useState(false);
    const [activeRangeId, setActiveRangeId] = useState<QuickRangeId | null>(null);
    const [clockText, setClockText] = useState(() => formatLiveClock(new Date()));
    const [priceAxisHover, setPriceAxisHover] = useState<PriceAxisHoverState | null>(null);
    const [gifDrawings, setGifDrawings] = useState<SerializedDrawing[]>([]);
    const [gifProjectionTick, setGifProjectionTick] = useState(0);
    const [isPhoneChart, setIsPhoneChart] = useState<boolean>(() =>
      typeof window !== 'undefined' ? window.innerWidth < MOBILE_CHART_BREAKPOINT_PX : false
    );
    const [chartHeightPx, setChartHeightPx] = useState<number>(560);
    const isPhoneChartRef = useRef<boolean>(isPhoneChart);
    isPhoneChartRef.current = isPhoneChart;
    const volTooltipSuppressedRef = useRef<boolean>(false);
    const [ohlcvClearancePx, setOhlcvClearancePx] = useState<number>(() =>
      typeof window !== 'undefined' && window.innerWidth < MOBILE_CHART_BREAKPOINT_PX
        ? computeMobileOhlcvClearancePx(Math.max(200, window.innerWidth - 76), pricePrecision)
        : computeOhlcvHeaderClearancePx(800, pricePrecision)
    );
    const [compareLegendHeight, setCompareLegendHeight] = useState(0);

    useEffect(() => {
      if (typeof window === 'undefined') return;
      const query = `(max-width: ${MOBILE_CHART_BREAKPOINT_PX - 1}px)`;
      if (typeof window.matchMedia === 'function') {
        const mql = window.matchMedia(query);
        const onChange = () => setIsPhoneChart(mql.matches);
        onChange();
        if (typeof mql.addEventListener === 'function') {
          mql.addEventListener('change', onChange);
          return () => mql.removeEventListener('change', onChange);
        }
        mql.addListener(onChange);
        return () => mql.removeListener(onChange);
      }
      const onResize = () => setIsPhoneChart(window.innerWidth < MOBILE_CHART_BREAKPOINT_PX);
      onResize();
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, []);

    const gifDrawingsRef = useRef<SerializedDrawing[]>([]);
    const gifProjectionRafRef = useRef<number | null>(null);
    const overlayLegendStoreRef = useRef<OverlayLegendStore | null>(null);
    if (!overlayLegendStoreRef.current) {
      overlayLegendStoreRef.current = createOverlayLegendStore();
    }
    const overlayLegendRafRef = useRef<number | null>(null);
    const overlayCrosshairIndexRef = useRef<number | null>(null);
    const symbolLoadingOverlayResetRef = useRef(false);
    const indicatorsRef = useRef(indicators);
    indicatorsRef.current = indicators;
    const [mobileHigherTfTradeMarkersOverride, setMobileHigherTfTradeMarkersOverride] = useState<
      boolean | null
    >(null);
    useEffect(() => {
      setMobileHigherTfTradeMarkersOverride(null);
    }, [interval, isPhoneChart]);

    const showAvgEntryLine = display.showAvgEntryLine !== false;
    const showTradeMarkers = display.showTradeMarkers !== false;
    const declutter = resolveMobileChartDeclutterState({
      isPhoneChart,
      interval,
      drawingsHidden,
      userShowTradeMarkers: showTradeMarkers,
      mobilePointAnnotationsOverride,
      mobileHigherTfTradeMarkersOverride,
    });
    const pointAnnotationsVisible = declutter.pointAnnotationsVisible;
    const pointAnnotationsVisibleRef = useRef(pointAnnotationsVisible);
    pointAnnotationsVisibleRef.current = pointAnnotationsVisible;
    const effectiveShowTradeMarkers = declutter.tradeMarkersVisible;
    const handleEffectiveToggleTradeMarkers = useCallback(() => {
      if (declutter.isHigherTimeframeDeclutter) {
        setMobileHigherTfTradeMarkersOverride((prev) => {
          const currentlyVisible = typeof prev === 'boolean' ? prev : false;
          return !currentlyVisible;
        });
        return;
      }
      onToggleTradeMarkers?.();
    }, [declutter.isHigherTimeframeDeclutter, onToggleTradeMarkers]);

    const hasTradeMarkersRef = useRef(false);
    hasTradeMarkersRef.current = Boolean(
      chartPosition &&
        chartPosition.executions.length > 0 &&
        effectiveShowTradeMarkers &&
        !percentageScale
    );
    const selectedGifRef = useRef<GiphySearchItem | null>(selectedGif);
    selectedGifRef.current = selectedGif;
    const selectedEmojiRef = useRef<string>(selectedEmoji);
    selectedEmojiRef.current = selectedEmoji;

    const scheduleGifProjection = useCallback(() => {
      if (gifDrawingsRef.current.length === 0 && !hasTradeMarkersRef.current) return;
      if (gifProjectionRafRef.current !== null) return;
      gifProjectionRafRef.current = window.requestAnimationFrame(() => {
        gifProjectionRafRef.current = null;
        setGifProjectionTick((t) => (t + 1) % 1_000_000);
      });
    }, []);
    const scheduleGifProjectionRef = useRef(scheduleGifProjection);
    scheduleGifProjectionRef.current = scheduleGifProjection;

    const publishOverlayLegendNow = useCallback(() => {
      const store = overlayLegendStoreRef.current;
      const chart = chartRef.current;
      if (!store || !chart || symbolLoadingOverlayResetRef.current) return;
      const dataList = chart.getDataList();
      const emaResult = chart.getIndicators({ id: 'ind_ema', paneId: 'candle_pane' })[0]?.result as
        | ReadonlyArray<Record<string, unknown>>
        | undefined;
      const smaResult = chart.getIndicators({ id: 'ind_sma', paneId: 'candle_pane' })[0]?.result as
        | ReadonlyArray<Record<string, unknown>>
        | undefined;
      const bollResult = chart.getIndicators({ id: 'ind_boll', paneId: 'candle_pane' })[0]
        ?.result as ReadonlyArray<Record<string, unknown>> | undefined;
      const vwapResult = chart.getIndicators({ id: 'ind_vwap', paneId: 'candle_pane' })[0]
        ?.result as ReadonlyArray<Record<string, unknown>> | undefined;
      const lastClose =
        dataList.length > 0 && Number.isFinite(dataList[dataList.length - 1]?.close)
          ? dataList[dataList.length - 1].close
          : null;
      const snapshot = extractOverlayLegendSnapshot({
        dataLength: dataList.length,
        crosshairDataIndex: overlayCrosshairIndexRef.current,
        indicators: indicatorsRef.current,
        hiddenIndicators: hiddenIndicatorsRef.current,
        emaResult,
        smaResult,
        bollResult,
        vwapResult,
        latestClose: lastClose,
      });
      store.publish(snapshot);
    }, []);

    const scheduleOverlayLegendSync = useCallback(
      (crosshairDataIndex?: number | null) => {
        if (crosshairDataIndex !== undefined) {
          overlayCrosshairIndexRef.current = crosshairDataIndex;
        }
        if (symbolLoadingOverlayResetRef.current) return;
        if (overlayLegendRafRef.current !== null) return;
        overlayLegendRafRef.current = window.requestAnimationFrame(() => {
          overlayLegendRafRef.current = null;
          publishOverlayLegendNow();
        });
      },
      [publishOverlayLegendNow]
    );
    const scheduleOverlayLegendSyncRef = useRef(scheduleOverlayLegendSync);
    scheduleOverlayLegendSyncRef.current = scheduleOverlayLegendSync;

    const resetOverlayLegendStore = useCallback(() => {
      if (overlayLegendRafRef.current !== null) {
        window.cancelAnimationFrame(overlayLegendRafRef.current);
        overlayLegendRafRef.current = null;
      }
      overlayCrosshairIndexRef.current = null;
      overlayLegendStoreRef.current?.reset();
    }, []);

    const suppressMainPaneIndicatorTooltip = useCallback<
      IndicatorCreateTooltipDataSourceCallback<unknown>
    >(({ crosshair }) => {
      const idx =
        typeof crosshair?.paneId === 'string' && typeof crosshair?.dataIndex === 'number'
          ? crosshair.dataIndex
          : null;
      scheduleOverlayLegendSyncRef.current(idx);
      return buildEmptyCanvasIndicatorTooltip();
    }, []);

    const suppressVolTooltip = useCallback<
      IndicatorCreateTooltipDataSourceCallback<unknown>
    >(() => buildEmptyCanvasIndicatorTooltip(), []);

    const updateOhlcvClearance = useCallback(() => {
      const chart = chartRef.current;
      const el = containerRef.current;
      const mainWidth =
        chart?.getSize('candle_pane', 'main')?.width ??
        (el && el.clientWidth > 0 ? Math.max(120, el.clientWidth - 76) : 800);
      const bars = chart?.getDataList();
      const refPrice =
        Array.isArray(bars) && bars.length > 0 ? bars[bars.length - 1]?.close ?? null : null;
      const next = isPhoneChartRef.current
        ? computeMobileOhlcvClearancePx(mainWidth, pricePrecisionRef.current, refPrice)
        : computeOhlcvHeaderClearancePx(mainWidth, pricePrecisionRef.current);
      setOhlcvClearancePx((prev) => (prev === next ? prev : next));
    }, []);
    const updateOhlcvClearanceRef = useRef(updateOhlcvClearance);
    updateOhlcvClearanceRef.current = updateOhlcvClearance;

    useEffect(() => {
      updateOhlcvClearance();
    }, [isPhoneChart, barCount, symbol, pricePrecision, updateOhlcvClearance]);

    useEffect(() => {
      if (compareOverlays.length === 0) {
        setCompareLegendHeight(0);
      }
    }, [compareOverlays.length]);

    const onUpdateAlertRef = useRef(onUpdateAlert);
    onUpdateAlertRef.current = onUpdateAlert;
    const pricePrecisionRef = useRef(pricePrecision);
    pricePrecisionRef.current = pricePrecision;
    const draggingAlertIdRef = useRef<string | null>(null);
    const hoveredAlertOverlayIdRef = useRef<string | null>(null);
    const hoveredAiLevelOverlayIdRef = useRef<string | null>(null);
    const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
    const lastOverlayInteractionAtRef = useRef<number>(0);
    const isResizingRef = useRef(false);

    // Refs to prevent stale closures inside klinecharts callbacks
    const symbolRef = useRef(symbol);
    const intervalRef = useRef(interval);
    const displayRef = useRef(display);
    const percentageScaleRef = useRef(percentageScale);
    const pendingRangeZoomRef = useRef<QuickRangeOption | null>(null);
    const activeToolRef = useRef(activeTool);
    const magnetModeRef = useRef(magnetMode);
    const stayInDrawingModeRef = useRef(stayInDrawingMode);
    const drawingsHiddenRef = useRef(drawingsHidden);
    const hiddenIndicatorsRef = useRef(hiddenIndicators);
    const savedDrawingsRef = useRef(savedDrawings);
    const disableShortcutsRef = useRef(disableShortcuts);
    const onActiveToolChangeRef = useRef(onActiveToolChange);
    const onDrawingsChangeRef = useRef(onDrawingsChange);
    const onHistoryStateChangeRef = useRef(onHistoryStateChange);
    const onLatestBarRef = useRef(onLatestBar);
    const onActiveBarsSummaryRef = useRef(onActiveBarsSummary);
    const onInitialBarsLoadedRef = useRef(onInitialBarsLoaded);
    const onResolvedPrecisionRef = useRef(onResolvedPrecision);
    const dexPollTimerRef = useRef<number | null>(null);
    const stockPollTimerRef = useRef<number | null>(null);
    const barsRequestSeqRef = useRef(0);
    const subscribeSeqRef = useRef(0);
    const pendingOverlayIdRef = useRef<string | null>(null);
    const completedMeasureActiveRef = useRef(false);
    const measureDismissCleanupRef = useRef<(() => void) | null>(null);
    const isRestoringRef = useRef(false);
    const selectedIdRef = useRef<string | null>(null);
    const selectedDrawingRef = useRef<SerializedDrawing | null>(null);
    const textNoteEditorRef = useRef<TextNoteEditorState | null>(null);
    const lastStyleRef = useRef<SerializedDrawingStyles>({
      color: DEFAULT_DRAWING_COLOR,
      lineStyle: 'solid',
      lineWidth: 2,
    });

    // Undo / Redo history (scoped to active symbol, max 50 steps)
    const historyRef = useRef<DrawingHistoryState>(createDrawingHistory(savedDrawings));

    // Global Ctrl/Cmd modifier tracking + Ctrl-Drag clone tracking + internal drawing clipboard
    const modifierHeldRef = useRef(false);
    const ctrlDragCloneRef = useRef<PendingCtrlDragClone | null>(null);
    const clipboardRef = useRef<SerializedDrawing | null>(null);

    symbolRef.current = symbol;
    intervalRef.current = interval;
    displayRef.current = display;
    percentageScaleRef.current = percentageScale;
    activeToolRef.current = activeTool;
    magnetModeRef.current = magnetMode;
    stayInDrawingModeRef.current = stayInDrawingMode;
    drawingsHiddenRef.current = drawingsHidden;
    hiddenIndicatorsRef.current = hiddenIndicators;
    savedDrawingsRef.current = savedDrawings;
    disableShortcutsRef.current = disableShortcuts;
    onActiveToolChangeRef.current = onActiveToolChange;
    onDrawingsChangeRef.current = onDrawingsChange;
    onHistoryStateChangeRef.current = onHistoryStateChange;
    onLatestBarRef.current = onLatestBar;
    onActiveBarsSummaryRef.current = onActiveBarsSummary;
    onInitialBarsLoadedRef.current = onInitialBarsLoaded;
    onResolvedPrecisionRef.current = onResolvedPrecision;
    selectedDrawingRef.current = selectedDrawing;
    textNoteEditorRef.current = textNoteEditor;

    // Live footer clock updated every second
    useEffect(() => {
      const timer = window.setInterval(() => {
        setClockText(formatLiveClock(new Date()));
      }, 1000);
      return () => window.clearInterval(timer);
    }, []);

    const notifyHistoryState = useCallback(() => {
      onHistoryStateChangeRef.current?.({
        canUndo: historyRef.current.past.length > 0,
        canRedo: historyRef.current.future.length > 0,
      });
    }, []);

    useEffect(() => {
      selectedIdRef.current = selectedDrawing?.id ?? null;
      onSelectedDrawingChange(selectedDrawing !== null);
    }, [selectedDrawing, onSelectedDrawingChange]);

    // Track Ctrl / Cmd modifier globally via keydown, keyup, pointerdown, blur, and visibilitychange
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Control' || e.key === 'Meta' || e.ctrlKey || e.metaKey) {
          modifierHeldRef.current = true;
        }
      };
      const onKeyUp = (e: KeyboardEvent) => {
        modifierHeldRef.current = Boolean(e.ctrlKey || e.metaKey);
      };
      const onPointerDown = (e: MouseEvent | PointerEvent) => {
        modifierHeldRef.current = Boolean(e.ctrlKey || e.metaKey);
      };
      const onBlur = () => {
        modifierHeldRef.current = false;
      };
      const onVisibilityChange = () => {
        if (document.hidden) {
          modifierHeldRef.current = false;
        }
      };

      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('keyup', onKeyUp, true);
      window.addEventListener('pointerdown', onPointerDown, true);
      window.addEventListener('mousedown', onPointerDown, true);
      window.addEventListener('blur', onBlur);
      document.addEventListener('visibilitychange', onVisibilityChange);

      return () => {
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('keyup', onKeyUp, true);
        window.removeEventListener('pointerdown', onPointerDown, true);
        window.removeEventListener('mousedown', onPointerDown, true);
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }, []);

    const readCurrentSerializedOverlays = useCallback((): SerializedDrawing[] => {
      const chart = chartRef.current;
      if (!chart) return [];
      const pendingNewNoteId = textNoteEditorRef.current?.isNew
        ? textNoteEditorRef.current.overlayId
        : null;
      const overlays = chart.getOverlays({ groupId: USER_DRAWINGS_GROUP });
      const serialized: SerializedDrawing[] = [];
      for (const ov of overlays) {
        if (ov.id === pendingOverlayIdRef.current) continue;
        if (pendingNewNoteId && ov.id === pendingNewNoteId) continue;
        const item = serializeOverlay(ov);
        if (item) serialized.push(item);
      }
      for (const gif of gifDrawingsRef.current) {
        serialized.push(cloneDrawing(gif));
      }
      return serialized;
    }, []);

    // Commit completed drawing change: push 1 undoable snapshot & persist once to Firestore/localStorage
    const commitCurrentOverlays = useCallback(() => {
      const chart = chartRef.current;
      if (!chart || isRestoringRef.current) return;
      const serialized = readCurrentSerializedOverlays();
      if (areDrawingsEqual(historyRef.current.present, serialized)) {
        return;
      }
      historyRef.current = pushDrawingHistory(historyRef.current, serialized);
      notifyHistoryState();
      onDrawingsChangeRef.current(symbolRef.current, serialized);
    }, [readCurrentSerializedOverlays, notifyHistoryState]);

    const openTextNoteEditor = useCallback((overlay: Overlay, isNew: boolean) => {
      const chart = chartRef.current;
      const el = containerRef.current;
      const fallbackX = (el?.clientWidth ?? 800) / 2;
      const fallbackY = (el?.clientHeight ?? 500) / 2;

      let x = fallbackX;
      let y = fallbackY;
      const anchorPoint = overlay.points?.[0];
      if (chart && anchorPoint) {
        const px = chart.convertToPixel(anchorPoint, {
          paneId: 'candle_pane',
          absolute: true,
        }) as { x?: number; y?: number } | undefined;
        if (typeof px?.x === 'number' && Number.isFinite(px.x)) x = px.x;
        if (typeof px?.y === 'number' && Number.isFinite(px.y)) y = px.y;
      }

      const nextEditor: TextNoteEditorState = {
        overlayId: overlay.id,
        overlayName: overlay.name,
        isNew,
        initialText: typeof overlay.extendData === 'string' ? overlay.extendData : '',
        x,
        y,
      };
      textNoteEditorRef.current = nextEditor;
      setSelectedDrawing(null);
      setSelectedEmaLine(null);
      setTextNoteEditor(nextEditor);
    }, []);

    const dismissTextNoteEditor = useCallback((resetToolToCursor = false) => {
      const editor = textNoteEditorRef.current;
      if (!editor) return;
      textNoteEditorRef.current = null;
      setTextNoteEditor(null);
      if (editor.isNew) {
        const chart = chartRef.current;
        if (chart) {
          isRestoringRef.current = true;
          try {
            chart.removeOverlay({ id: editor.overlayId });
          } finally {
            isRestoringRef.current = false;
          }
        }
        if (resetToolToCursor) {
          onActiveToolChangeRef.current('cursor');
        }
      }
    }, []);

    const handleSaveTextNote = useCallback(
      (text: string) => {
        const editor = textNoteEditorRef.current;
        const chart = chartRef.current;
        if (!editor || !chart) return;

        textNoteEditorRef.current = null;
        setTextNoteEditor(null);

        chart.overrideOverlay({
          id: editor.overlayId,
          extendData: text,
        });

        commitCurrentOverlays();

        if (
          editor.isNew &&
          stayInDrawingModeRef.current &&
          activeToolRef.current === 'simpleAnnotation'
        ) {
          setSelectedDrawing(null);
          setRearmVersion((v) => v + 1);
          return;
        }

        if (editor.isNew) {
          onActiveToolChangeRef.current('cursor');
        }
        const savedOverlay = chart.getOverlays({ id: editor.overlayId })[0];
        const serialized = savedOverlay ? serializeOverlay(savedOverlay) : null;
        if (serialized) {
          setSelectedDrawing(serialized);
        }
      },
      [commitCurrentOverlays]
    );

    const handleCancelTextNote = useCallback(() => {
      dismissTextNoteEditor(true);
    }, [dismissTextNoteEditor]);

    // Forward ref so overlay callbacks can attach themselves cleanly to newly cloned overlays
    const buildOverlayCallbacksRef = useRef<() => Partial<OverlayCreate>>(() => ({}));

    const buildOverlayCallbacks = useCallback((): Partial<OverlayCreate> => {
      return {
        onDrawEnd: (event: OverlayEvent<unknown>) => {
          if (pendingOverlayIdRef.current === event.overlay.id) {
            pendingOverlayIdRef.current = null;
          }
          if (event.overlay.name === 'simpleAnnotation') {
            openTextNoteEditor(event.overlay, true);
            return;
          }
          const serialized = serializeOverlay(event.overlay);
          commitCurrentOverlays();
          if (
            stayInDrawingModeRef.current &&
            activeToolRef.current !== 'cursor' &&
            activeToolRef.current !== 'measureTool'
          ) {
            setSelectedDrawing(null);
            setRearmVersion((v) => v + 1);
          } else {
            onActiveToolChangeRef.current('cursor');
            if (serialized) {
              setSelectedDrawing(serialized);
            }
          }
        },
        onPressedMoveStart: (event: OverlayEvent<unknown>) => {
          if (
            isRestoringRef.current ||
            event.overlay.lock ||
            event.overlay.id === pendingOverlayIdRef.current ||
            !modifierHeldRef.current ||
            ctrlDragCloneRef.current !== null
          ) {
            return;
          }
          const chart = chartRef.current;
          if (!chart) return;
          const preDrag = serializeOverlay(event.overlay);
          if (!preDrag) return;

          const cloneId = generateDrawingId();
          const callbacks = buildOverlayCallbacksRef.current();
          chart.createOverlay({
            id: cloneId,
            name: preDrag.name,
            groupId: USER_DRAWINGS_GROUP,
            mode: magnetModeRef.current,
            lock: false,
            visible: isPointAnnotationDrawing(preDrag.name)
              ? pointAnnotationsVisibleRef.current
              : !drawingsHiddenRef.current,
            points: preDrag.points.map((pt) => ({
              timestamp: pt.timestamp,
              value: pt.value,
            })),
            styles: toKLineOverlayStyles(preDrag.styles),
            extendData: preDrag.extendData,
            ...callbacks,
          });

          ctrlDragCloneRef.current = {
            cloneId,
            draggedId: event.overlay.id,
            initialPoints: preDrag.points,
          };
        },
        onPressedMoveEnd: (event: OverlayEvent<unknown>) => {
          const chart = chartRef.current;
          const pendingClone = ctrlDragCloneRef.current;
          const serialized = serializeOverlay(event.overlay);

          if (pendingClone && pendingClone.draggedId === event.overlay.id) {
            ctrlDragCloneRef.current = null;
            // If the user Ctrl+clicked without actually dragging, clean up the unmoved duplicate silently
            if (!serialized || arePointsEqual(serialized.points, pendingClone.initialPoints)) {
              if (chart) {
                isRestoringRef.current = true;
                try {
                  chart.removeOverlay({ id: pendingClone.cloneId });
                } finally {
                  isRestoringRef.current = false;
                }
              }
              return;
            }
            setSelectedDrawing(serialized);
            commitCurrentOverlays();
            return;
          }

          if (serialized && selectedIdRef.current === serialized.id) {
            setSelectedDrawing(serialized);
          }
          commitCurrentOverlays();
        },
        onRemoved: (event: OverlayEvent<unknown>) => {
          if (pendingOverlayIdRef.current === event.overlay.id) {
            pendingOverlayIdRef.current = null;
            return;
          }
          if (selectedIdRef.current === event.overlay.id) {
            setSelectedDrawing(null);
          }
          if (!isRestoringRef.current) {
            commitCurrentOverlays();
          }
        },
        onSelected: (event: OverlayEvent<unknown>) => {
          if (event.overlay.id === pendingOverlayIdRef.current) return;
          if (textNoteEditorRef.current?.overlayId === event.overlay.id) return;
          lastOverlayInteractionAtRef.current = Date.now();
          const serialized = serializeOverlay(event.overlay);
          if (serialized) {
            setSelectedAlertId(null);
            setSelectedEmaLine(null);
            setSelectedDrawing(serialized);
          }
        },
        onClick: (event: OverlayEvent<unknown>) => {
          if (event.overlay.id === pendingOverlayIdRef.current) return;
          if (textNoteEditorRef.current?.overlayId === event.overlay.id) return;
          lastOverlayInteractionAtRef.current = Date.now();
          const serialized = serializeOverlay(event.overlay);
          if (serialized) {
            setSelectedAlertId(null);
            setSelectedEmaLine(null);
            setSelectedDrawing(serialized);
          }
        },
        onDoubleClick: (event: OverlayEvent<unknown>) => {
          if (event.overlay.id === pendingOverlayIdRef.current) return;
          if (
            event.overlay.name !== 'simpleAnnotation' &&
            event.overlay.name !== 'horizontalStraightLine' &&
            event.overlay.name !== 'horizontalRayLine'
          ) {
            return;
          }
          if (event.overlay.lock) return;
          openTextNoteEditor(event.overlay, false);
        },
        onDeselected: (event: OverlayEvent<unknown>) => {
          if (selectedIdRef.current === event.overlay.id) {
            setSelectedDrawing(null);
          }
        },
      };
    }, [commitCurrentOverlays, openTextNoteEditor]);

    buildOverlayCallbacksRef.current = buildOverlayCallbacks;

    const renderOverlaysFromSnapshot = useCallback(
      (list: SerializedDrawing[], preserveSelectedId?: string | null) => {
        const chart = chartRef.current;
        if (!chart) return;
        isRestoringRef.current = true;
        try {
          chart.removeOverlay({ groupId: USER_DRAWINGS_GROUP });
          pendingOverlayIdRef.current = null;
          ctrlDragCloneRef.current = null;

          const callbacks = buildOverlayCallbacks();
          const nextGifs: SerializedDrawing[] = [];
          let nextSelected: SerializedDrawing | null = null;
          for (const item of list) {
            if (isHtmlStickerDrawing(item.name)) {
              const clonedSticker = cloneDrawing(item);
              nextGifs.push(clonedSticker);
              if (preserveSelectedId && item.id === preserveSelectedId) {
                nextSelected = cloneDrawing(item);
              }
              continue;
            }
            const overlayConfig: OverlayCreate = {
              id: item.id,
              name: item.name,
              groupId: USER_DRAWINGS_GROUP,
              mode: magnetModeRef.current,
              lock: item.lock,
              visible: isPointAnnotationDrawing(item.name)
                ? pointAnnotationsVisibleRef.current
                : !drawingsHiddenRef.current,
              points: item.points.map((pt) => ({
                timestamp: pt.timestamp,
                value: pt.value,
              })),
              styles: toKLineOverlayStyles(item.styles),
              extendData: item.extendData,
              ...callbacks,
            };
            chart.createOverlay(overlayConfig);
            if (preserveSelectedId && item.id === preserveSelectedId) {
              nextSelected = cloneDrawing(item);
            }
          }
          gifDrawingsRef.current = nextGifs;
          setGifDrawings(nextGifs);
          setSelectedDrawing(nextSelected);
          if (nextGifs.length > 0) {
            scheduleGifProjectionRef.current();
          }
        } finally {
          isRestoringRef.current = false;
        }
      },
      [buildOverlayCallbacks]
    );

    const clearTemporaryMeasure = useCallback(() => {
      if (measureDismissCleanupRef.current) {
        measureDismissCleanupRef.current();
        measureDismissCleanupRef.current = null;
      }
      completedMeasureActiveRef.current = false;
      setMeasureActive(false);
      const chart = chartRef.current;
      if (chart) {
        chart.removeOverlay({ groupId: MEASURE_GROUP });
      }
    }, []);

    const cancelPendingOverlay = useCallback(() => {
      const chart = chartRef.current;
      if (chart && pendingOverlayIdRef.current) {
        const id = pendingOverlayIdRef.current;
        pendingOverlayIdRef.current = null;
        chart.removeOverlay({ id });
      }
    }, []);

    const handleUndo = useCallback(() => {
      dismissTextNoteEditor(false);
      cancelPendingOverlay();
      clearTemporaryMeasure();
      const { state, changed } = undoDrawingHistory(historyRef.current);
      if (!changed) return;
      historyRef.current = state;
      notifyHistoryState();
      renderOverlaysFromSnapshot(state.present, selectedIdRef.current);
      onDrawingsChangeRef.current(symbolRef.current, state.present);
    }, [
      dismissTextNoteEditor,
      cancelPendingOverlay,
      clearTemporaryMeasure,
      notifyHistoryState,
      renderOverlaysFromSnapshot,
    ]);

    const handleRedo = useCallback(() => {
      dismissTextNoteEditor(false);
      cancelPendingOverlay();
      clearTemporaryMeasure();
      const { state, changed } = redoDrawingHistory(historyRef.current);
      if (!changed) return;
      historyRef.current = state;
      notifyHistoryState();
      renderOverlaysFromSnapshot(state.present, selectedIdRef.current);
      onDrawingsChangeRef.current(symbolRef.current, state.present);
    }, [
      dismissTextNoteEditor,
      cancelPendingOverlay,
      clearTemporaryMeasure,
      notifyHistoryState,
      renderOverlaysFromSnapshot,
    ]);

    const createOffsetDuplicate = useCallback(
      (source: SerializedDrawing): SerializedDrawing | null => {
        const chart = chartRef.current;
        if (!chart) return null;

        const bars = chart.getDataList();
        const range = chart.getVisibleRange();
        const bounds = getVisiblePriceBounds(bars, range.from, range.to);
        const priceOffset = computeClonePriceOffset(source, bounds, 0.01);
        const cloned = cloneDrawingWithOffset(source, priceOffset, { unlock: true });
        if (!cloned) return null;

        if (isHtmlStickerDrawing(cloned.name)) {
          const nextGifs = [...gifDrawingsRef.current, cloned];
          gifDrawingsRef.current = nextGifs;
          setGifDrawings(nextGifs);
          setSelectedDrawing(cloned);
          commitCurrentOverlays();
          scheduleGifProjectionRef.current();
          return cloned;
        }

        const callbacks = buildOverlayCallbacks();
        chart.createOverlay({
          id: cloned.id,
          name: cloned.name,
          groupId: USER_DRAWINGS_GROUP,
          mode: magnetModeRef.current,
          lock: cloned.lock,
          visible: isPointAnnotationDrawing(cloned.name)
            ? pointAnnotationsVisibleRef.current
            : !drawingsHiddenRef.current,
          points: cloned.points.map((pt) => ({
            timestamp: pt.timestamp,
            value: pt.value,
          })),
          styles: toKLineOverlayStyles(cloned.styles),
          extendData: cloned.extendData,
          ...callbacks,
        });

        setSelectedDrawing(cloned);
        commitCurrentOverlays();
        return cloned;
      },
      [buildOverlayCallbacks, commitCurrentOverlays]
    );

    const handleCloneSelected = useCallback(() => {
      const current = selectedDrawingRef.current;
      if (!current) return;
      createOffsetDuplicate(current);
    }, [createOffsetDuplicate]);

    const deleteSelectedDrawing = useCallback(() => {
      const chart = chartRef.current;
      const id = selectedIdRef.current;
      if (!chart || !id) return;

      if (isHtmlStickerDrawing(selectedDrawingRef.current?.name)) {
        const nextGifs = gifDrawingsRef.current.filter((item) => item.id !== id);
        gifDrawingsRef.current = nextGifs;
        setGifDrawings(nextGifs);
        setSelectedDrawing(null);
        commitCurrentOverlays();
        return;
      }

      isRestoringRef.current = true;
      try {
        chart.removeOverlay({ id });
        setSelectedDrawing(null);
      } finally {
        isRestoringRef.current = false;
      }
      commitCurrentOverlays();
    }, [commitCurrentOverlays]);

    const clearAllDrawings = useCallback(() => {
      const chart = chartRef.current;
      if (!chart) return;
      isRestoringRef.current = true;
      try {
        chart.removeOverlay({ groupId: USER_DRAWINGS_GROUP });
        gifDrawingsRef.current = [];
        setGifDrawings([]);
        pendingOverlayIdRef.current = null;
        ctrlDragCloneRef.current = null;
        setSelectedDrawing(null);
      } finally {
        isRestoringRef.current = false;
      }
      commitCurrentOverlays();
    }, [commitCurrentOverlays]);

    const toggleLockAllDrawings = useCallback(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const current = readCurrentSerializedOverlays();
      if (current.length === 0) return;
      const shouldLock = current.some((d) => !d.lock);
      chart.overrideOverlay({
        groupId: USER_DRAWINGS_GROUP,
        lock: shouldLock,
      });
      if (gifDrawingsRef.current.length > 0) {
        const nextGifs = gifDrawingsRef.current.map((item) => ({
          ...item,
          lock: shouldLock,
        }));
        gifDrawingsRef.current = nextGifs;
        setGifDrawings(nextGifs);
      }
      if (selectedDrawingRef.current) {
        setSelectedDrawing({ ...selectedDrawingRef.current, lock: shouldLock });
      }
      commitCurrentOverlays();
    }, [readCurrentSerializedOverlays, commitCurrentOverlays]);

    const handleSelectGifMarker = useCallback((drawing: SerializedDrawing) => {
      lastOverlayInteractionAtRef.current = Date.now();
      setSelectedAlertId(null);
      setSelectedEmaLine(null);
      setSelectedDrawing(drawing);
    }, []);

    const handleMoveGifCommit = useCallback(
      (id: string, nextPoint: SerializedPoint) => {
        let updatedItem: SerializedDrawing | null = null;
        const nextGifs = gifDrawingsRef.current.map((item) => {
          if (item.id !== id) return item;
          updatedItem = {
            ...item,
            points: [nextPoint],
          };
          return updatedItem;
        });
        if (!updatedItem) return;
        gifDrawingsRef.current = nextGifs;
        setGifDrawings(nextGifs);
        if (selectedIdRef.current === id) {
          setSelectedDrawing(updatedItem);
        }
        commitCurrentOverlays();
      },
      [commitCurrentOverlays]
    );

    const handleTransformStickerCommit = useCallback(
      (id: string, patch: StickerTransformPatch) => {
        let updatedItem: SerializedDrawing | null = null;
        const nextStickers = gifDrawingsRef.current.map((item) => {
          if (item.id !== id) return item;
          const nextLock = patch.lock !== undefined ? patch.lock : item.lock;

          if (item.name === 'emojiMarker') {
            const existing = sanitizeEmojiExtendData(item.extendData);
            if (!existing) return item;
            const nextFontSize =
              patch.size !== undefined
                ? Math.max(MIN_EMOJI_FONT_SIZE, Math.min(MAX_EMOJI_FONT_SIZE, Math.round(patch.size)))
                : existing.fontSize;
            const merged = sanitizeEmojiExtendData({
              ...existing,
              fontSize: nextFontSize,
              rotation: patch.rotation !== undefined ? patch.rotation : existing.rotation ?? 0,
              flipX: patch.flipX !== undefined ? patch.flipX : Boolean(existing.flipX),
              opacity: patch.opacity !== undefined ? patch.opacity : existing.opacity ?? 1,
            });
            if (!merged) return item;
            updatedItem = {
              ...item,
              lock: nextLock,
              extendData: merged,
            };
            return updatedItem;
          }

          if (item.name === 'gifMarker') {
            const existing = sanitizeGifExtendData(item.extendData);
            if (!existing) return item;
            const nextWidth =
              patch.size !== undefined
                ? Math.max(MIN_GIF_WIDTH, Math.min(MAX_GIF_WIDTH, Math.round(patch.size)))
                : existing.width;
            const merged = sanitizeGifExtendData({
              ...existing,
              width: nextWidth,
              rotation: patch.rotation !== undefined ? patch.rotation : existing.rotation ?? 0,
              flipX: patch.flipX !== undefined ? patch.flipX : Boolean(existing.flipX),
              opacity: patch.opacity !== undefined ? patch.opacity : existing.opacity,
            });
            if (!merged) return item;
            updatedItem = {
              ...item,
              lock: nextLock,
              extendData: merged,
            };
            return updatedItem;
          }

          return item;
        });
        if (!updatedItem) return;
        gifDrawingsRef.current = nextStickers;
        setGifDrawings(nextStickers);
        if (selectedIdRef.current === id) {
          setSelectedDrawing(updatedItem);
        }
        commitCurrentOverlays();
      },
      [commitCurrentOverlays]
    );

    const applyCandleYAxis = useCallback((chart: Chart, scaleOverride?: string) => {
      const effectiveName =
        scaleOverride ?? (percentageScaleRef.current ? 'percentage' : displayRef.current.priceScale);
      chart.overrideYAxis({
        paneId: 'candle_pane',
        name: effectiveName,
        createTicks: ({ defaultTicks }) =>
          defaultTicks.map((tick) => ({
            ...tick,
            text: formatMajorYAxisTickText(tick.text, tick.value),
          })),
      });
    }, []);

    const computeDefaultRightOffsetPx = (barSpace: number): number =>
      Math.max(12, Math.min(24, Math.round(barSpace * 1.5)));

    const applyAutoFit = useCallback((loadedBarCount: number, scrollDurationMs = 0) => {
      const chart = chartRef.current;
      if (!chart || loadedBarCount <= 0) return;

      const mainSize = chart.getSize('candle_pane', 'main');
      const paneWidth =
        mainSize && mainSize.width > 0
          ? mainSize.width
          : containerRef.current?.clientWidth || 800;

      const barSpace = computeAutoFitBarSpace(paneWidth, loadedBarCount);
      const rightOffsetPx = computeDefaultRightOffsetPx(barSpace);
      chart.setBarSpace(barSpace);
      chart.setOffsetRightDistance(rightOffsetPx);
      chart.scrollToRealTime(scrollDurationMs);
    }, []);

    const applyRangeWindowZoom = useCallback(
      (bars: readonly { timestamp: number }[], range: QuickRangeOption, scrollDurationMs = 0) => {
        const chart = chartRef.current;
        if (!chart || bars.length === 0) return;

        const mainSize = chart.getSize('candle_pane', 'main');
        const paneWidth =
          mainSize && mainSize.width > 0
            ? mainSize.width
            : containerRef.current?.clientWidth || 800;

        const barSpace = computeQuickRangeBarSpace(bars, range, paneWidth);
        const rightOffsetPx = computeDefaultRightOffsetPx(barSpace);
        chart.setBarSpace(barSpace);
        chart.setOffsetRightDistance(rightOffsetPx);
        chart.scrollToRealTime(scrollDurationMs);
      },
      []
    );

    const handleSelectQuickRange = useCallback(
      (range: QuickRangeOption) => {
        setActiveRangeId(range.id);
        if (range.interval === intervalRef.current) {
          pendingRangeZoomRef.current = null;
          const bars = chartRef.current?.getDataList() ?? [];
          applyRangeWindowZoom(bars, range, 180);
        } else {
          pendingRangeZoomRef.current = range;
          onSelectInterval(range.interval);
        }
      },
      [applyRangeWindowZoom, onSelectInterval]
    );

    const handleTogglePercentScale = useCallback(() => {
      setPercentageScale((prev) => !prev);
    }, []);

    const handleToggleLogScale = useCallback(() => {
      if (percentageScaleRef.current) {
        setPercentageScale(false);
        if (displayRef.current.priceScale !== 'logarithm') {
          onTogglePriceScale();
        }
        return;
      }
      onTogglePriceScale();
    }, [onTogglePriceScale]);

    const resetChartView = useCallback(() => {
      const chart = chartRef.current;
      if (!chart) return;
      pendingRangeZoomRef.current = null;
      setActiveRangeId(null);
      const currentCount = chart.getDataList().length;
      if (currentCount > 0) {
        applyAutoFit(currentCount, 0);
      } else {
        chart.setOffsetRightDistance(computeDefaultRightOffsetPx(10));
        chart.scrollToRealTime(0);
      }
      // Re-run Y-axis auto-scale AFTER fitting visible bars so price range snaps tightly
      applyCandleYAxis(chart);
    }, [applyAutoFit, applyCandleYAxis]);

    const handleCanvasDoubleClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const chart = chartRef.current;
        const el = containerRef.current;
        if (!chart || !el) return;

        const rect = el.getBoundingClientRect();
        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;
        const mainSize = chart.getSize('candle_pane', 'main');
        const rightAxisStartX =
          mainSize && mainSize.width > 0
            ? mainSize.left + mainSize.width
            : Math.max(0, rect.width - 72);
        const paneTop = mainSize ? mainSize.top : 0;
        const paneBottom =
          mainSize && mainSize.height > 0 ? mainSize.top + mainSize.height : rect.height;

        if (localX >= rightAxisStartX && localY >= paneTop && localY <= paneBottom) {
          resetChartView();
        }
      },
      [resetChartView]
    );

    const handleCanvasMouseMove = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const chart = chartRef.current;
        const el = containerRef.current;
        if (!chart || !el || e.buttons !== 0 || textNoteEditorRef.current) {
          setPriceAxisHover(null);
          return;
        }

        const rect = el.getBoundingClientRect();
        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;
        const mainSize = chart.getSize('candle_pane', 'main');
        const rightAxisStartX =
          mainSize && mainSize.width > 0
            ? mainSize.left + mainSize.width
            : Math.max(0, rect.width - 72);
        const paneTop = mainSize ? mainSize.top : 0;
        const paneBottom =
          mainSize && mainSize.height > 0 ? mainSize.top + mainSize.height : rect.height;

        const nearRightAxis =
          localX >= rightAxisStartX - 26 &&
          localX <= rect.width &&
          localY >= paneTop + 12 &&
          localY <= paneBottom - 12;

        if (!nearRightAxis) {
          setPriceAxisHover((prev) => (prev ? null : prev));
          return;
        }

        const bars = chart.getDataList();
        if (bars.length === 0) {
          setPriceAxisHover(null);
          return;
        }

        const converted = chart.convertFromPixel([{ y: localY }], {
          paneId: 'candle_pane',
          absolute: true,
        });
        const pt = Array.isArray(converted) ? converted[0] : converted;
        const price = pt?.value;
        if (typeof price !== 'number' || !Number.isFinite(price)) {
          setPriceAxisHover(null);
          return;
        }

        const clampedLeft = Math.max(4, Math.round(rightAxisStartX - 22));
        setPriceAxisHover({
          y: Math.round(localY),
          left: clampedLeft,
          price,
        });
      },
      []
    );

    const handleQuickAddHorizontalLine = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        e.stopPropagation();
        const chart = chartRef.current;
        if (!chart || !priceAxisHover) return;

        const bars = chart.getDataList();
        if (bars.length === 0) return;

        const anchorTimestamp = bars[bars.length - 1].timestamp;
        const newId = generateDrawingId();
        const callbacks = buildOverlayCallbacks();

        if (pendingOverlayIdRef.current) {
          cancelPendingOverlay();
        }
        if (activeToolRef.current !== 'cursor') {
          onActiveToolChangeRef.current('cursor');
        }

        chart.createOverlay({
          id: newId,
          name: 'horizontalStraightLine',
          groupId: USER_DRAWINGS_GROUP,
          mode: magnetModeRef.current,
          lock: false,
          visible: !drawingsHiddenRef.current,
          points: [{ timestamp: anchorTimestamp, value: priceAxisHover.price }],
          styles: toKLineOverlayStyles(lastStyleRef.current),
          ...callbacks,
        });

        const created = chart.getOverlays({ id: newId })[0];
        const serialized = created ? serializeOverlay(created) : null;
        if (serialized) {
          setSelectedDrawing(serialized);
        }
        commitCurrentOverlays();
        setPriceAxisHover(null);
      },
      [priceAxisHover, buildOverlayCallbacks, cancelPendingOverlay, commitCurrentOverlays]
    );

    const handleCanvasMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
      pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    }, []);

    const handleCanvasClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const down = pointerDownPosRef.current;
        pointerDownPosRef.current = null;
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) {
          return;
        }

        // Preserve drawing and alert line click priority
        if (Date.now() - lastOverlayInteractionAtRef.current < 120) {
          return;
        }

        // Click-to-place GIPHY GIF or transparent sticker at the exact clicked (timestamp, price)
        if (
          (activeToolRef.current === 'emojiMarker' ||
            (activeToolRef.current === 'gifMarker' && selectedGifRef.current)) &&
          !textNoteEditorRef.current &&
          !loadingBars
        ) {
          const chart = chartRef.current;
          const el = containerRef.current;
          if (!chart || !el) return;
          const rect = el.getBoundingClientRect();
          const localX = e.clientX - rect.left;
          const localY = e.clientY - rect.top;
          const paneRect = getCandlePaneRect(chart, el);
          if (
            !paneRect ||
            localX < paneRect.left ||
            localX >= paneRect.left + paneRect.width ||
            localY < paneRect.top ||
            localY > paneRect.top + paneRect.height
          ) {
            return;
          }

          const point = convertCanvasPixelToPoint(chart, localX, localY);
          if (!point) return;

          let newDrawing: SerializedDrawing | null = null;

          if (activeToolRef.current === 'emojiMarker') {
            const extendData = sanitizeEmojiExtendData({
              symbol: selectedEmojiRef.current,
              fontSize: DEFAULT_NEW_EMOJI_FONT_SIZE,
              color: DEFAULT_EMOJI_COLOR,
            });
            if (!extendData) return;
            newDrawing = {
              id: generateDrawingId(),
              name: 'emojiMarker',
              points: [point],
              styles: {
                color: DEFAULT_DRAWING_COLOR,
                lineStyle: 'solid',
                lineWidth: 2,
              },
              lock: false,
              extendData,
            };
          } else if (selectedGifRef.current) {
            const picked = selectedGifRef.current;
            const extendData = sanitizeGifExtendData({
              giphyId: picked.id,
              url: picked.url,
              previewUrl: picked.previewUrl,
              title: picked.title,
              mediaType: picked.mediaType,
              width: DEFAULT_GIF_WIDTH,
              aspectRatio: picked.aspectRatio,
              opacity: DEFAULT_GIF_OPACITY,
            });
            if (!extendData) return;
            newDrawing = {
              id: generateDrawingId(),
              name: 'gifMarker',
              points: [point],
              styles: {
                color: DEFAULT_DRAWING_COLOR,
                lineStyle: 'solid',
                lineWidth: 2,
              },
              lock: false,
              extendData,
            };
          }

          if (!newDrawing) return;

          const nextStickers = [...gifDrawingsRef.current, newDrawing];
          gifDrawingsRef.current = nextStickers;
          setGifDrawings(nextStickers);
          setSelectedAlertId(null);
          setSelectedEmaLine(null);
          commitCurrentOverlays();
          scheduleGifProjectionRef.current();

          // Immediately select placed emoji/GIF so resize/rotate handles & toolbar are ready right away
          onActiveToolChangeRef.current('cursor');
          setSelectedDrawing(newDrawing);
          return;
        }

        if (isHtmlStickerDrawing(selectedDrawingRef.current?.name)) {
          setSelectedDrawing(null);
        }

        if (activeToolRef.current !== 'cursor' || textNoteEditorRef.current || loadingBars) {
          setSelectedEmaLine(null);
          return;
        }

        const chart = chartRef.current;
        const el = containerRef.current;
        if (!chart || !el) {
          setSelectedEmaLine(null);
          return;
        }

        if (!indicators.ema.enabled || hiddenIndicatorsRef.current.ema) {
          setSelectedEmaLine(null);
          return;
        }

        const rect = el.getBoundingClientRect();
        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;
        const mainSize = chart.getSize('candle_pane', 'main');
        const paneLeft = mainSize ? mainSize.left : 0;
        const rightAxisStartX =
          mainSize && mainSize.width > 0
            ? mainSize.left + mainSize.width
            : Math.max(0, rect.width - 72);
        const paneTop = mainSize ? mainSize.top : 0;
        const paneBottom =
          mainSize && mainSize.height > 0 ? mainSize.top + mainSize.height : rect.height;

        if (
          localX < paneLeft ||
          localX >= rightAxisStartX ||
          localY < paneTop ||
          localY > paneBottom
        ) {
          setSelectedEmaLine(null);
          return;
        }

        const bars = chart.getDataList();
        if (bars.length === 0) {
          setSelectedEmaLine(null);
          return;
        }

        const converted = chart.convertFromPixel([{ x: localX, y: localY }], {
          paneId: 'candle_pane',
          absolute: true,
        });
        const pt = Array.isArray(converted) ? converted[0] : converted;
        const rawIndex = pt?.dataIndex;
        if (typeof rawIndex !== 'number' || !Number.isFinite(rawIndex)) {
          setSelectedEmaLine(null);
          return;
        }

        const centerIdx = Math.max(0, Math.min(bars.length - 1, Math.round(rawIndex)));
        const sampleIndices: number[] = [];
        for (let idx = centerIdx - 2; idx <= centerIdx + 2; idx++) {
          if (idx >= 0 && idx < bars.length) {
            sampleIndices.push(idx);
          }
        }
        if (sampleIndices.length === 0) {
          setSelectedEmaLine(null);
          return;
        }

        const allEmaLines = resolveMovingAverageLines(indicators.ema, DEFAULT_EMA_COLORS);
        const activeEmaEntries = allEmaLines
          .map((line, lineIndex) => ({ line, lineIndex }))
          .filter(({ line }) => line.enabled);

        if (activeEmaEntries.length === 0) {
          setSelectedEmaLine(null);
          return;
        }

        const emaIndicator = chart.getIndicators({ id: 'ind_ema', paneId: 'candle_pane' })[0];
        const indicatorResult = Array.isArray(emaIndicator?.result)
          ? (emaIndicator.result as Array<Record<string, unknown> | undefined>)
          : [];
        const indicatorFigures = Array.isArray(emaIndicator?.figures) ? emaIndicator.figures : [];

        const candidates: EmaHitCandidate[] = [];

        activeEmaEntries.forEach(({ line, lineIndex }, activeIdx) => {
          const figKey = indicatorFigures[activeIdx]?.key ?? `ema${activeIdx + 1}`;
          let fallbackSeries: Array<number | null> | null = null;
          const validPoints: Array<{ dataIndex: number; value: number }> = [];

          for (const sampleIdx of sampleIndices) {
            const row = indicatorResult[sampleIdx];
            let val: number | undefined;
            if (row) {
              const direct = row[figKey];
              const byPeriod = row[`ema${line.period}`];
              if (typeof direct === 'number' && Number.isFinite(direct)) {
                val = direct;
              } else if (typeof byPeriod === 'number' && Number.isFinite(byPeriod)) {
                val = byPeriod;
              }
            }
            if (val === undefined) {
              if (!fallbackSeries) {
                fallbackSeries = computeEmaSeries(
                  bars.map((b) => b.close),
                  line.period
                );
              }
              const computed = fallbackSeries[sampleIdx];
              if (typeof computed === 'number' && Number.isFinite(computed)) {
                val = computed;
              }
            }
            if (typeof val === 'number' && Number.isFinite(val)) {
              validPoints.push({ dataIndex: sampleIdx, value: val });
            }
          }

          if (validPoints.length === 0) return;

          const pixelCoords = chart.convertToPixel(validPoints, {
            paneId: 'candle_pane',
            absolute: true,
          });
          const coordArr = Array.isArray(pixelCoords) ? pixelCoords : [pixelCoords];
          const samples: EmaPolylineSample[] = [];
          for (let i = 0; i < validPoints.length; i++) {
            const coord = coordArr[i];
            if (
              coord &&
              typeof coord.x === 'number' &&
              Number.isFinite(coord.x) &&
              typeof coord.y === 'number' &&
              Number.isFinite(coord.y)
            ) {
              samples.push({
                x: coord.x,
                y: coord.y,
                value: validPoints[i].value,
              });
            }
          }

          if (samples.length > 0) {
            candidates.push({
              lineIndex,
              period: line.period,
              color: line.color,
              lineWidth: line.lineWidth,
              samples,
            });
          }
        });

        const hit = findNearestEmaHit({
          clickX: localX,
          clickY: localY,
          candidates,
          maxDistancePx: 10,
        });

        if (hit) {
          setSelectedDrawing(null);
          setSelectedAlertId(null);
          setSelectedEmaLine({
            lineIndex: hit.lineIndex,
            period: hit.period,
            x: localX,
            y: localY,
            value: hit.value,
          });
        } else {
          setSelectedEmaLine(null);
        }
      },
      [indicators.ema, loadingBars, commitCurrentOverlays]
    );

    const handleUpdateSelectedEmaLine = useCallback(
      (patch: EmaLinePatch) => {
        if (!selectedEmaLine || !onIndicatorsChange) return;
        const nextEma = updateEmaLineConfig(indicators.ema, selectedEmaLine.lineIndex, patch);
        onIndicatorsChange({
          ...indicators,
          ema: nextEma,
        });
      },
      [selectedEmaLine, indicators, onIndicatorsChange]
    );

    const pinHorizontalLevel = useCallback(
      (drawing: SerializedDrawing, expectedSymbol?: string): boolean => {
        const chart = chartRef.current;
        if (!chart || isRestoringRef.current) return false;
        if (expectedSymbol && symbolRef.current !== expectedSymbol) return false;

        const bars = chart.getDataList();
        if (!Array.isArray(bars) || bars.length === 0) return false;

        const price = drawing.points?.[0]?.value;
        if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
          return false;
        }

        if (pendingOverlayIdRef.current) {
          cancelPendingOverlay();
        }
        if (activeToolRef.current !== 'cursor') {
          onActiveToolChangeRef.current('cursor');
        }

        const anchorTimestamp = bars[bars.length - 1].timestamp;
        const callbacks = buildOverlayCallbacks();

        chart.createOverlay({
          id: drawing.id || generateDrawingId(),
          name: 'horizontalStraightLine',
          groupId: USER_DRAWINGS_GROUP,
          mode: magnetModeRef.current,
          lock: drawing.lock === true,
          visible: true,
          points: [{ timestamp: anchorTimestamp, value: price }],
          styles: toKLineOverlayStyles(drawing.styles),
          ...(drawing.extendData !== undefined ? { extendData: drawing.extendData } : {}),
          ...callbacks,
        });

        commitCurrentOverlays();
        return true;
      },
      [buildOverlayCallbacks, cancelPendingOverlay, commitCurrentOverlays]
    );

    useImperativeHandle(
      ref,
      () => ({
        deleteSelectedDrawing,
        clearAllDrawings,
        toggleLockAllDrawings,
        cancelActiveTool: () => {
          cancelPendingOverlay();
          onActiveToolChangeRef.current('cursor');
          setSelectedDrawing(null);
          setSelectedEmaLine(null);
        },
        resetView: resetChartView,
        undo: handleUndo,
        redo: handleRedo,
        pinHorizontalLevel,
      }),
      [
        deleteSelectedDrawing,
        clearAllDrawings,
        toggleLockAllDrawings,
        cancelPendingOverlay,
        resetChartView,
        handleUndo,
        handleRedo,
        pinHorizontalLevel,
      ]
    );

    // Mount klinecharts v10 instance once
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      registerCustomOverlays();
      registerCustomIndicators();

      const chart = init(el, {
        locale: 'en-US',
        styles: buildChartStyles(
          display,
          pricePrecision,
          symbol,
          indicators.legendTypography,
          isPhoneChartRef.current
        ),
        layout: {
          barSpaceLimit: {
            min: 1,
            max: 120,
          },
        },
        formatter: {
          formatExtendText: ({ type, data }) => {
            if (type !== 'last_price') return '';
            return computeCandleCloseCountdown(
              data?.timestamp,
              intervalRef.current,
              Date.now(),
              isStockSymbol(symbolRef.current)
            );
          },
        },
      });
      if (!chart) return;
      chartRef.current = chart;

      chart.setSymbol({
        ticker: symbol,
        pricePrecision,
        volumePrecision,
      });
      chart.setPeriod(intervalToPeriod(interval));
      chart.setOffsetRightDistance(computeDefaultRightOffsetPx(10));
      applyCandleYAxis(chart, display.priceScale);

      const onChartViewportAction = () => {
        scheduleGifProjectionRef.current();
      };
      const onChartCrosshairAction = (rawCrosshair?: unknown) => {
        scheduleGifProjectionRef.current();
        const cr =
          rawCrosshair && typeof rawCrosshair === 'object'
            ? (rawCrosshair as { dataIndex?: unknown; x?: unknown; paneId?: unknown })
            : null;
        if (cr && typeof cr.dataIndex === 'number' && Number.isInteger(cr.dataIndex)) {
          scheduleOverlayLegendSyncRef.current(cr.dataIndex);
          return;
        }
        if (cr && typeof cr.x === 'number' && Number.isFinite(cr.x)) {
          const converted = chart.convertFromPixel([{ x: cr.x }], { paneId: 'candle_pane' });
          const pt = Array.isArray(converted) ? converted[0] : converted;
          if (pt && typeof pt.dataIndex === 'number' && Number.isInteger(pt.dataIndex)) {
            scheduleOverlayLegendSyncRef.current(pt.dataIndex);
            return;
          }
        }
        scheduleOverlayLegendSyncRef.current(null);
      };
      const onContainerPointerLeave = () => {
        scheduleOverlayLegendSyncRef.current(null);
        const hoveredId = hoveredAlertOverlayIdRef.current;
        if (hoveredId) {
          hoveredAlertOverlayIdRef.current = null;
          const matches = chart.getOverlays({ id: hoveredId });
          const target = Array.isArray(matches) ? matches[0] : null;
          if (target && target.name === 'priceAlertLine') {
            const prevData = (target.extendData ?? {}) as PriceAlertOverlayData;
            if (prevData.hovered) {
              chart.overrideOverlay({
                id: hoveredId,
                extendData: { ...prevData, hovered: false },
              });
            }
          }
        }
        const hoveredAiId = hoveredAiLevelOverlayIdRef.current;
        if (hoveredAiId) {
          hoveredAiLevelOverlayIdRef.current = null;
          const matches = chart.getOverlays({ id: hoveredAiId });
          const target = Array.isArray(matches) ? matches[0] : null;
          if (target && target.name === 'aiTaLevelLine') {
            const prevData = (target.extendData ?? {}) as AiTaLevelOverlayData;
            if (prevData.hovered) {
              chart.overrideOverlay({
                id: hoveredAiId,
                extendData: { ...prevData, hovered: false },
              });
            }
          }
        }
      };
      chart.subscribeAction('onZoom', onChartViewportAction);
      chart.subscribeAction('onScroll', onChartViewportAction);
      chart.subscribeAction('onVisibleRangeChange', onChartViewportAction);
      chart.subscribeAction('onPaneDrag', onChartViewportAction);
      chart.subscribeAction('onCrosshairChange', onChartCrosshairAction);
      el.addEventListener('pointerleave', onContainerPointerLeave, { passive: true });
      updateOhlcvClearanceRef.current();

      const stopDexPoll = () => {
        if (dexPollTimerRef.current !== null) {
          window.clearInterval(dexPollTimerRef.current);
          dexPollTimerRef.current = null;
        }
      };

      const stopStockPoll = () => {
        if (stockPollTimerRef.current !== null) {
          window.clearInterval(stockPollTimerRef.current);
          stockPollTimerRef.current = null;
        }
      };

      // klinecharts v10 DataLoader API with Binance, Kraken, KuCoin, OKX, DEX & Yahoo Finance pagination
      chart.setDataLoader({
        getBars: async ({ type, timestamp, symbol: sym, period, callback }) => {
          const reqInterval = periodToInterval(period);
          const isRatio = isRatioSymbol(sym.ticker);
          const isStock = !isRatio && isStockSymbol(sym.ticker);
          const isDex = !isRatio && isDexSymbol(sym.ticker);
          const isKraken = !isRatio && isKrakenSymbol(sym.ticker);
          const parsedKraken = isKraken ? parseKrakenSymbol(sym.ticker) : null;
          const isKucoin = !isRatio && isKucoinSymbol(sym.ticker);
          const parsedKucoin = isKucoin ? parseKucoinSymbol(sym.ticker) : null;
          const isOkx = !isRatio && isOkxSymbol(sym.ticker);
          const parsedOkx = isOkx ? parseOkxSymbol(sym.ticker) : null;
          const endpointBase = isRatio
            ? '/api/ratio/klines'
            : isStock
              ? '/api/stocks/klines'
              : '/api/klines';

          if (type === 'init') {
            const requestedTicker = sym.ticker;
            const reqSeq = ++barsRequestSeqRef.current;
            setLoadingBars(true);
            setLoadError(null);

            if (isDemoMode()) {
              const demoPayload = buildDemoCandles(requestedTicker, reqInterval);
              onResolvedPrecisionRef.current?.(
                requestedTicker,
                demoPayload.pricePrecision,
                demoPayload.volumePrecision
              );
              const bars = demoPayload.bars;
              setBarCount(bars.length);
              const last = bars.length > 0 ? bars[bars.length - 1] : null;
              if (last) onLatestBarRef.current?.(requestedTicker, last);
              onActiveBarsSummaryRef.current?.(computeRecentBarsSummary(bars));
              if (bars.length > 0) {
                onInitialBarsLoadedRef.current?.(requestedTicker, bars);
              }
              callback(bars, { forward: false, backward: false });
              symbolLoadingOverlayResetRef.current = false;
              setLoadingBars(false);
              scheduleOverlayLegendSyncRef.current(null);

              window.requestAnimationFrame(() => {
                if (reqSeq !== barsRequestSeqRef.current || symbolRef.current !== requestedTicker) {
                  return;
                }
                applyCandleYAxis(chart);
                const pendingRange = pendingRangeZoomRef.current;
                if (pendingRange && pendingRange.interval === reqInterval) {
                  pendingRangeZoomRef.current = null;
                  applyRangeWindowZoom(bars, pendingRange, 0);
                } else {
                  applyAutoFit(bars.length, 0);
                }
                renderOverlaysFromSnapshot(savedDrawingsRef.current);
                scheduleGifProjectionRef.current();
                scheduleOverlayLegendSyncRef.current();
              });
              return;
            }

            try {
              const requestUrl =
                isRatio
                  ? `/api/ratio/klines?symbol=${encodeURIComponent(requestedTicker)}&interval=${encodeURIComponent(reqInterval)}`
                  : isKraken && parsedKraken
                    ? `/api/kraken/klines?pair=${encodeURIComponent(parsedKraken.pairId)}&interval=${encodeURIComponent(reqInterval)}`
                    : isKucoin && parsedKucoin
                      ? `/api/kucoin/klines?instId=${encodeURIComponent(parsedKucoin.instId)}&interval=${encodeURIComponent(reqInterval)}`
                      : isOkx && parsedOkx
                        ? `/api/okx/klines?instId=${encodeURIComponent(parsedOkx.instId)}&bar=${encodeURIComponent(intervalToOkxBar(reqInterval))}`
                        : `${endpointBase}?symbol=${encodeURIComponent(requestedTicker)}&interval=${encodeURIComponent(reqInterval)}`;

              const response = await fetch(requestUrl);
              const data = (await response.json()) as {
                bars?: OhlcBar[];
                pricePrecision?: number;
                volumePrecision?: number;
                hasMore?: boolean;
                error?: string;
              };

              if (reqSeq !== barsRequestSeqRef.current || symbolRef.current !== requestedTicker) {
                return;
              }

              if (!response.ok || !Array.isArray(data.bars)) {
                throw new Error(data.error || `HTTP ${response.status}`);
              }

              if (typeof data.pricePrecision === 'number') {
                onResolvedPrecisionRef.current?.(
                  requestedTicker,
                  data.pricePrecision,
                  typeof data.volumePrecision === 'number' ? data.volumePrecision : 2
                );
              }

              const bars = data.bars;
              setBarCount(bars.length);
              const last = bars.length > 0 ? bars[bars.length - 1] : null;
              if (last) onLatestBarRef.current?.(requestedTicker, last);
              onActiveBarsSummaryRef.current?.(computeRecentBarsSummary(bars));
              if (bars.length > 0) {
                onInitialBarsLoadedRef.current?.(requestedTicker, bars);
              }

              const canPaginateLeft = isKraken
                ? false
                : isRatio || isStock || isOkx || isKucoin
                  ? Boolean(data.hasMore)
                  : bars.length >= (isDex ? 50 : BINANCE_PAGE_LIMIT);

              callback(bars, {
                forward: canPaginateLeft,
                backward: false,
              });
              symbolLoadingOverlayResetRef.current = false;
              setLoadingBars(false);
              scheduleOverlayLegendSyncRef.current(null);

              // Auto-fit zoom/spacing (or pending quick-range zoom) & restore drawings
              window.requestAnimationFrame(() => {
                if (reqSeq !== barsRequestSeqRef.current || symbolRef.current !== requestedTicker) {
                  return;
                }
                applyCandleYAxis(chart);
                const pendingRange = pendingRangeZoomRef.current;
                if (pendingRange && pendingRange.interval === reqInterval) {
                  pendingRangeZoomRef.current = null;
                  applyRangeWindowZoom(bars, pendingRange, 0);
                } else {
                  applyAutoFit(bars.length, 0);
                }
                renderOverlaysFromSnapshot(savedDrawingsRef.current);
                scheduleGifProjectionRef.current();
                scheduleOverlayLegendSyncRef.current();
              });
            } catch (err) {
              if (reqSeq !== barsRequestSeqRef.current || symbolRef.current !== requestedTicker) {
                return;
              }
              const msg = err instanceof Error ? err.message : 'Unable to load candles.';
              setLoadError(msg);
              setLoadingBars(false);
              symbolLoadingOverlayResetRef.current = false;
              resetOverlayLegendStore();
              callback([], { forward: false, backward: false });
            }
            return;
          }

          if (type === 'forward') {
            if (isDemoMode() || isKraken) {
              callback([], { forward: false, backward: false });
              return;
            }
            if (isResizingRef.current) {
              callback([], { forward: true, backward: false });
              return;
            }
            if (timestamp === null || !Number.isFinite(timestamp)) {
              callback([], { forward: false, backward: false });
              return;
            }

            const requestedTicker = sym.ticker;
            const reqSeq = barsRequestSeqRef.current;
            setLoadingOlderBars(true);
            try {
              const requestUrl =
                isKucoin && parsedKucoin
                  ? `/api/kucoin/klines?instId=${encodeURIComponent(parsedKucoin.instId)}&interval=${encodeURIComponent(reqInterval)}&endTime=${Math.trunc(timestamp) - 1}`
                  : isOkx && parsedOkx
                    ? `/api/okx/klines?instId=${encodeURIComponent(parsedOkx.instId)}&bar=${encodeURIComponent(intervalToOkxBar(reqInterval))}&after=${Math.trunc(timestamp)}`
                    : `${endpointBase}?symbol=${encodeURIComponent(requestedTicker)}&interval=${encodeURIComponent(reqInterval)}&endTime=${Math.trunc(timestamp) - 1}`;

              const response = await fetch(requestUrl);
              const data = (await response.json()) as {
                bars?: OhlcBar[];
                hasMore?: boolean;
                error?: string;
              };

              if (reqSeq !== barsRequestSeqRef.current || symbolRef.current !== requestedTicker) {
                return;
              }

              if (!response.ok || !Array.isArray(data.bars)) {
                throw new Error(data.error || `HTTP ${response.status}`);
              }

              const rawCount = data.bars.length;
              const olderBars = dedupeOlderBars(data.bars, timestamp);
              if (olderBars.length > 0) {
                setBarCount((prev) => prev + olderBars.length);
              }
              const hasMoreOlder =
                isRatio || isStock || isOkx || isKucoin
                  ? Boolean(data.hasMore && olderBars.length > 0)
                  : rawCount >= (isDex ? 50 : BINANCE_PAGE_LIMIT) && olderBars.length > 0;
              callback(olderBars, {
                forward: hasMoreOlder,
                backward: false,
              });
              scheduleGifProjectionRef.current();
              scheduleOverlayLegendSyncRef.current();
            } catch (err) {
              if (reqSeq !== barsRequestSeqRef.current || symbolRef.current !== requestedTicker) {
                return;
              }
              console.error('Failed to load older klines:', err);
              callback([], { forward: false, backward: false });
            } finally {
              if (reqSeq === barsRequestSeqRef.current && symbolRef.current === requestedTicker) {
                setLoadingOlderBars(false);
              }
            }
            return;
          }

          callback([], { forward: false, backward: false });
        },
        subscribeBar: ({ symbol: sym, period, callback }) => {
          stopDexPoll();
          stopStockPoll();
          if (isDemoMode()) {
            return;
          }
          const subTicker = sym.ticker;
          const subSeq = ++subscribeSeqRef.current;
          const isSubscriptionActive = () =>
            subSeq === subscribeSeqRef.current && symbolRef.current === subTicker;
          const reqInterval = periodToInterval(period);

          if (isRatioSymbol(subTicker)) {
            const pollLiveRatioBar = async () => {
              try {
                const res = await fetch(
                  `/api/ratio/quotes?symbols=${encodeURIComponent(subTicker)}`
                );
                if (!res.ok || !isSubscriptionActive()) return;
                const payload = (await res.json()) as {
                  quotes?: Record<string, { price?: number }>;
                };
                if (!isSubscriptionActive()) return;
                const livePrice = payload.quotes?.[subTicker]?.price;
                if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
                  return;
                }
                const list = chart.getDataList();
                if (list.length === 0) return;
                const last = list[list.length - 1];
                const updated: OhlcBar = {
                  timestamp: last.timestamp,
                  open: last.open,
                  high: Math.max(last.high, livePrice),
                  low: Math.min(last.low, livePrice),
                  close: livePrice,
                  volume: last.volume ?? 0,
                };
                callback(updated);
                onLatestBarRef.current?.(subTicker, updated);
                scheduleGifProjectionRef.current();
                scheduleOverlayLegendSyncRef.current();
              } catch {
                // Ignore transient ratio quote polling errors
              }
            };
            stockPollTimerRef.current = window.setInterval(pollLiveRatioBar, 15000);
            return;
          }

          if (isStockSymbol(subTicker)) {
            const pollLiveStockBar = async () => {
              try {
                const res = await fetch(
                  `/api/stocks/quotes?symbols=${encodeURIComponent(subTicker)}`
                );
                if (!res.ok || !isSubscriptionActive()) return;
                const payload = (await res.json()) as {
                  quotes?: Record<string, { price?: number }>;
                };
                if (!isSubscriptionActive()) return;
                const livePrice = payload.quotes?.[subTicker]?.price;
                if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
                  return;
                }
                const list = chart.getDataList();
                if (list.length === 0) return;
                const last = list[list.length - 1];
                const updated: OhlcBar = {
                  timestamp: last.timestamp,
                  open: last.open,
                  high: Math.max(last.high, livePrice),
                  low: Math.min(last.low, livePrice),
                  close: livePrice,
                  volume: last.volume ?? 0,
                };
                callback(updated);
                onLatestBarRef.current?.(subTicker, updated);
                scheduleOverlayLegendSyncRef.current();
              } catch {
                // Ignore transient stock quote polling errors
              }
            };
            stockPollTimerRef.current = window.setInterval(pollLiveStockBar, 30000);
            return;
          }

          if (isDexSymbol(subTicker)) {
            const pollLiveDexBar = async () => {
              try {
                const res = await fetch(
                  `/api/dex/quotes?symbols=${encodeURIComponent(subTicker)}`
                );
                if (!res.ok || !isSubscriptionActive()) return;
                const payload = (await res.json()) as {
                  quotes?: Record<string, { price?: number }>;
                };
                if (!isSubscriptionActive()) return;
                const livePrice = payload.quotes?.[subTicker]?.price;
                if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
                  return;
                }
                const list = chart.getDataList();
                if (list.length === 0) return;
                const last = list[list.length - 1];
                const updated: OhlcBar = {
                  timestamp: last.timestamp,
                  open: last.open,
                  high: Math.max(last.high, livePrice),
                  low: Math.min(last.low, livePrice),
                  close: livePrice,
                  volume: last.volume ?? 0,
                };
                callback(updated);
                onLatestBarRef.current?.(subTicker, updated);
                scheduleOverlayLegendSyncRef.current();
              } catch {
                // Ignore transient polling errors
              }
            };
            dexPollTimerRef.current = window.setInterval(pollLiveDexBar, 6000);
            return;
          }

          if (isKrakenSymbol(subTicker) || isKucoinSymbol(subTicker)) {
            const quoteEndpoint = isKrakenSymbol(subTicker)
              ? `/api/kraken/tickers?symbols=${encodeURIComponent(subTicker)}`
              : `/api/kucoin/tickers?symbols=${encodeURIComponent(subTicker)}`;
            const pollLiveSpotBar = async () => {
              try {
                const res = await fetch(quoteEndpoint);
                if (!res.ok || !isSubscriptionActive()) return;
                const payload = (await res.json()) as {
                  quotes?: Record<string, { price?: number }>;
                };
                if (!isSubscriptionActive()) return;
                const livePrice = payload.quotes?.[subTicker]?.price;
                if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
                  return;
                }
                const list = chart.getDataList();
                if (list.length === 0) return;
                const last = list[list.length - 1];
                const updated: OhlcBar = {
                  timestamp: last.timestamp,
                  open: last.open,
                  high: Math.max(last.high, livePrice),
                  low: Math.min(last.low, livePrice),
                  close: livePrice,
                  volume: last.volume ?? 0,
                };
                callback(updated);
                onLatestBarRef.current?.(subTicker, updated);
                scheduleOverlayLegendSyncRef.current();
              } catch {
                // Ignore transient spot polling errors
              }
            };
            dexPollTimerRef.current = window.setInterval(pollLiveSpotBar, 8000);
            return;
          }

          if (isOkxSymbol(subTicker)) {
            okxWs.subscribeKline(subTicker, reqInterval, (bar) => {
              if (!isSubscriptionActive()) return;
              callback(bar);
              onLatestBarRef.current?.(subTicker, bar);
              scheduleOverlayLegendSyncRef.current();
            });
            return;
          }

          binanceWs.subscribeKline(subTicker, reqInterval, (bar) => {
            if (!isSubscriptionActive()) return;
            callback(bar);
            onLatestBarRef.current?.(subTicker, bar);
            scheduleOverlayLegendSyncRef.current();
          });
        },
        unsubscribeBar: ({ symbol: sym, period }) => {
          subscribeSeqRef.current += 1;
          stopDexPoll();
          stopStockPoll();
          if (
            isRatioSymbol(sym.ticker) ||
            isDexSymbol(sym.ticker) ||
            isStockSymbol(sym.ticker) ||
            isKrakenSymbol(sym.ticker) ||
            isKucoinSymbol(sym.ticker)
          ) {
            return;
          }
          const reqInterval = periodToInterval(period);
          if (isOkxSymbol(sym.ticker)) {
            okxWs.unsubscribeKline(sym.ticker, reqInterval);
            return;
          }
          binanceWs.unsubscribeKline(sym.ticker, reqInterval);
        },
      });

      let resizeGeneration = 0;
      let pendingResizeSnapshot: ResizeViewportSnapshot | null = null;

      const captureLiveViewportSnapshot = (): ResizeViewportSnapshot | null => {
        const mainSize = chart.getSize('candle_pane', 'main');
        const rootSize = chart.getSize('candle_pane', 'root');
        const totalBars = chart.getDataList().length;
        if (
          !mainSize ||
          mainSize.width <= 0 ||
          !rootSize ||
          rootSize.width <= 0 ||
          totalBars <= 0
        ) {
          return null;
        }
        const barSpace = chart.getBarSpace().bar;
        if (!Number.isFinite(barSpace) || barSpace <= 0) return null;
        return {
          mainWidth: mainSize.width,
          containerWidth: rootSize.width,
          barSpace,
          offsetRightDistance: chart.getOffsetRightDistance(),
          visibleRange: chart.getVisibleRange(),
          totalBars,
        };
      };

      const observer = new ResizeObserver(() => {
        const nextW = Math.floor(el.clientWidth);
        const nextH = Math.floor(el.clientHeight);
        if (nextW <= 0 || nextH <= 0) {
          return;
        }
        setChartHeightPx((prev) => (Math.abs(prev - nextH) >= 12 ? nextH : prev));

        setSelectedEmaLine(null);

        const snapshot = pendingResizeSnapshot ?? captureLiveViewportSnapshot();
        const barSpaceLimit = chart.getLayoutOptions().barSpaceLimit;
        const plan = snapshot
          ? computeResizeViewportPlan(snapshot, nextW, barSpaceLimit)
          : null;

        const gen = ++resizeGeneration;
        isResizingRef.current = true;
        if (snapshot && plan) {
          pendingResizeSnapshot = snapshot;
        }

        const finishResizeCycle = () => {
          if (gen !== resizeGeneration) return;
          pendingResizeSnapshot = null;
          isResizingRef.current = false;
          scheduleGifProjectionRef.current();
          updateOhlcvClearanceRef.current();
        };

        updateOhlcvClearanceRef.current();

        if (!plan) {
          chart.resize();
          applyCandleYAxis(chart);
          scheduleGifProjectionRef.current();
          Promise.resolve().then(finishResizeCycle);
          return;
        }

        const restoreRightAnchor = () => {
          if (plan.anchorMode === 'live') {
            chart.setOffsetRightDistance(plan.offsetRightDistance);
          } else {
            chart.scrollToDataIndex(plan.rightEdgeBarIndex, 0);
          }
        };

        if (plan.isGrowing) {
          // Growing (e.g. half-screen split -> 34-inch ultrawide): widen barSpace BEFORE
          // layout expands totalBarSpace so visible bar count never spikes to multi-year history.
          chart.setBarSpace(plan.nextBarSpace);
          restoreRightAnchor();
          chart.resize();
          applyCandleYAxis(chart);

          // Immediately after layout updates totalBarSpace (before browser paint), lock right anchor & Y-axis auto-scale
          Promise.resolve().then(() => {
            if (gen !== resizeGeneration) return;
            restoreRightAnchor();
            applyCandleYAxis(chart);
            Promise.resolve().then(finishResizeCycle);
          });
        } else {
          // Shrinking (e.g. 34-inch ultrawide -> half-screen split): shrink totalBarSpace FIRST
          // while barSpace is still wider, then scale barSpace down before browser paint.
          chart.resize();

          Promise.resolve().then(() => {
            if (gen !== resizeGeneration) return;
            chart.setBarSpace(plan.nextBarSpace);
            restoreRightAnchor();
            applyCandleYAxis(chart);
            Promise.resolve().then(finishResizeCycle);
          });
        }
      });
      observer.observe(el);

      return () => {
        resizeGeneration++;
        barsRequestSeqRef.current += 1;
        subscribeSeqRef.current += 1;
        isResizingRef.current = false;
        if (gifProjectionRafRef.current !== null) {
          window.cancelAnimationFrame(gifProjectionRafRef.current);
          gifProjectionRafRef.current = null;
        }
        if (overlayLegendRafRef.current !== null) {
          window.cancelAnimationFrame(overlayLegendRafRef.current);
          overlayLegendRafRef.current = null;
        }
        chart.unsubscribeAction('onZoom', onChartViewportAction);
        chart.unsubscribeAction('onScroll', onChartViewportAction);
        chart.unsubscribeAction('onVisibleRangeChange', onChartViewportAction);
        chart.unsubscribeAction('onPaneDrag', onChartViewportAction);
        chart.unsubscribeAction('onCrosshairChange', onChartCrosshairAction);
        el.removeEventListener('pointerleave', onContainerPointerLeave);
        observer.disconnect();
        stopDexPoll();
        stopStockPoll();
        clearTemporaryMeasure();
        binanceWs.unsubscribeKline();
        okxWs.unsubscribeKline();
        dispose(el);
        chartRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Update symbol, precision, & interval when props change; reset Undo/Redo stacks when switching symbols
    const prevSymbolRef = useRef(symbol);
    const prevIntervalRef = useRef(interval);
    const prevPrecisionRef = useRef(pricePrecision);
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      const symbolChanged = prevSymbolRef.current !== symbol;
      const intervalChanged = prevIntervalRef.current !== interval;
      const precisionChanged = prevPrecisionRef.current !== pricePrecision;
      prevSymbolRef.current = symbol;
      prevIntervalRef.current = interval;
      prevPrecisionRef.current = pricePrecision;

      if (symbolChanged || intervalChanged) {
        symbolLoadingOverlayResetRef.current = true;
        resetOverlayLegendStore();
      }
      if (symbolChanged) {
        dismissTextNoteEditor(false);
        cancelPendingOverlay();
        clearTemporaryMeasure();
        ctrlDragCloneRef.current = null;
        pendingRangeZoomRef.current = null;
        setActiveRangeId(null);
        setSelectedDrawing(null);
        historyRef.current = createDrawingHistory(savedDrawingsRef.current);
        notifyHistoryState();
        chart.setSymbol({
          ticker: symbol,
          pricePrecision,
          volumePrecision,
        });
      } else if (precisionChanged) {
        chart.setSymbol({
          ticker: symbol,
          pricePrecision,
          volumePrecision,
        });
      }
      if (precisionChanged) {
        updateOhlcvClearanceRef.current();
      }
      if (intervalChanged) {
        dismissTextNoteEditor(false);
        cancelPendingOverlay();
        clearTemporaryMeasure();
        if (pendingRangeZoomRef.current?.interval !== interval) {
          pendingRangeZoomRef.current = null;
          setActiveRangeId(null);
        }
        chart.setPeriod(intervalToPeriod(interval));
      }
    }, [
      symbol,
      interval,
      pricePrecision,
      volumePrecision,
      dismissTextNoteEditor,
      cancelPendingOverlay,
      clearTemporaryMeasure,
      notifyHistoryState,
      resetOverlayLegendStore,
    ]);

    // Restore drawings if externally updated (live onSnapshot remote update, merge, or JSON import)
    const lastAppliedRevisionRef = useRef(drawingsRevision);
    useEffect(() => {
      if (lastAppliedRevisionRef.current !== drawingsRevision) {
        lastAppliedRevisionRef.current = drawingsRevision;
        historyRef.current = reconcileRemoteHistory(historyRef.current, savedDrawings);
        notifyHistoryState();
        renderOverlaysFromSnapshot(savedDrawings, selectedIdRef.current);
        scheduleGifProjectionRef.current();
      }
    }, [drawingsRevision, savedDrawings, renderOverlaysFromSnapshot, notifyHistoryState]);

    // Update chart display styles (grid, candle type, indicator legend typography, tooltip symbol & precision)
    useEffect(() => {
      chartRef.current?.setStyles(
        buildChartStyles(display, pricePrecision, symbol, indicators.legendTypography, isPhoneChart)
      );
    }, [display, pricePrecision, symbol, indicators.legendTypography, isPhoneChart]);

    // Update price-axis scale (Normal, Logarithmic, or Percentage) & clean tick formatter
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      applyCandleYAxis(chart, percentageScale ? 'percentage' : display.priceScale);
    }, [display.priceScale, percentageScale, applyCandleYAxis]);

    // Sync indicators declaratively
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      const hidden = hiddenIndicatorsRef.current;

      const toKlineLineStyle = (line: IndicatorLineStyle) => ({
        style: line.lineStyle === 'solid' ? ('solid' as const) : ('dashed' as const),
        smooth: false,
        size: line.lineWidth,
        dashedValue:
          line.lineStyle === 'dotted'
            ? [2, 3]
            : line.lineStyle === 'dashed'
              ? [6, 4]
              : [0, 0],
        color: line.color,
      });

      const syncOverlayIndicator = (
        key: IndicatorKey,
        id: string,
        name: string,
        enabled: boolean,
        calcParams: number[],
        shortName?: string,
        lineConfigs?: IndicatorLineStyle[],
        extendData?: unknown
      ) => {
        const existing = chart.getIndicators({ id, paneId: 'candle_pane' })[0];
        if (!enabled || (lineConfigs && lineConfigs.length === 0)) {
          if (existing) {
            chart.removeIndicator({ id, paneId: 'candle_pane' });
          }
          return;
        }

        const styles: DeepPartial<IndicatorStyle> = {
          tooltip: {
            showRule: 'none' as const,
          },
          ...(lineConfigs && lineConfigs.length > 0
            ? {
                lines: lineConfigs.map(toKlineLineStyle),
              }
            : {}),
        };

        if (existing) {
          chart.overrideIndicator({
            id,
            name,
            paneId: 'candle_pane',
            shortName: shortName ?? name,
            calcParams,
            visible: !hidden[key],
            styles,
            createTooltipDataSource: suppressMainPaneIndicatorTooltip,
            ...(extendData !== undefined ? { extendData } : {}),
          });
        } else {
          chart.createIndicator(
            {
              id,
              name,
              shortName: shortName ?? name,
              paneId: 'candle_pane',
              calcParams,
              visible: !hidden[key],
              styles,
              createTooltipDataSource: suppressMainPaneIndicatorTooltip,
              ...(extendData !== undefined ? { extendData } : {}),
            },
            true
          );
        }
      };

      const typo = resolveIndicatorLegendTypography(indicators.legendTypography);
      const subPaneTooltipStyles: DeepPartial<IndicatorStyle> = {
        tooltip: {
          title: {
            size: typo.fontSize,
            weight: typo.fontWeight === 'bold' ? '700' : 'normal',
            family: getIndicatorFontFamilyCss(typo.fontFamily),
          },
          legend: {
            size: typo.fontSize,
            weight: typo.fontWeight === 'bold' ? '700' : 'normal',
            family: getIndicatorFontFamilyCss(typo.fontFamily),
          },
        },
      };

      const syncSubPaneIndicator = (
        key: IndicatorKey,
        id: string,
        paneId: string,
        name: string,
        enabled: boolean,
        calcParams: number[],
        height: number,
        extraStyles?: DeepPartial<IndicatorStyle>,
        extendData?: unknown,
        suppressTooltip = false
      ) => {
        let existing: ReturnType<typeof chart.getIndicators>[number] | undefined =
          chart.getIndicators({ id, paneId })[0];
        if (!enabled) {
          if (existing) {
            chart.removeIndicator({ id, paneId });
          }
          if (key === 'vol') {
            volTooltipSuppressedRef.current = false;
          }
          return;
        }

        // Recreate VOL cleanly if tooltip suppression state flipped between mobile and desktop
        if (key === 'vol' && existing && volTooltipSuppressedRef.current !== suppressTooltip) {
          chart.removeIndicator({ id, paneId });
          existing = undefined;
        }

        const mergedStyles: DeepPartial<IndicatorStyle> = {
          ...subPaneTooltipStyles,
          ...extraStyles,
        };

        if (existing) {
          chart.overrideIndicator({
            id,
            name,
            paneId,
            calcParams,
            visible: !hidden[key],
            styles: mergedStyles,
            ...(extendData !== undefined ? { extendData } : {}),
            ...(suppressTooltip ? { createTooltipDataSource: suppressVolTooltip } : {}),
          });
          if (key === 'vol') {
            chart.setPaneOptions({ id: paneId, height, minHeight: 56 });
          }
        } else {
          chart.createIndicator(
            {
              id,
              name,
              paneId,
              calcParams,
              visible: !hidden[key],
              styles: mergedStyles,
              ...(extendData !== undefined ? { extendData } : {}),
              ...(suppressTooltip ? { createTooltipDataSource: suppressVolTooltip } : {}),
            },
            false
          );
          chart.setPaneOptions({ id: paneId, height, minHeight: 56 });
          if (key === 'vol') {
            volTooltipSuppressedRef.current = suppressTooltip;
          }
        }
      };

      const activeEmaLines = resolveMovingAverageLines(
        indicators.ema,
        DEFAULT_EMA_COLORS
      ).filter((line) => line.enabled);
      const activeSmaLines = resolveMovingAverageLines(
        indicators.sma,
        DEFAULT_SMA_COLORS
      ).filter((line) => line.enabled);
      const bollStyle = resolveBollStyle(indicators.boll);
      const vwapStyle = resolveVwapStyle(indicators.vwap);
      const volStyle = resolveVolStyle(indicators.vol);
      const rsiStyle = resolveRsiStyle(indicators.rsi);
      const macdStyle = resolveMacdStyle(indicators.macd);

      syncOverlayIndicator(
        'ema',
        'ind_ema',
        'EMA',
        indicators.ema.enabled,
        activeEmaLines.map((l) => l.period),
        'EMA',
        activeEmaLines
      );
      syncOverlayIndicator(
        'sma',
        'ind_sma',
        'SMA',
        indicators.sma.enabled,
        activeSmaLines.map((l) => l.period),
        'MA',
        activeSmaLines
      );
      syncOverlayIndicator(
        'boll',
        'ind_boll',
        'BOLL',
        indicators.boll.enabled,
        [indicators.boll.period, indicators.boll.stdDev],
        'BOLL',
        [bollStyle.upper, bollStyle.basis, bollStyle.lower],
        {
          showFill: bollStyle.showFill,
          fillColor: bollStyle.fillColor,
          fillOpacity: bollStyle.fillOpacity,
          logScale: !percentageScale && display.priceScale === 'logarithm',
          interval,
        }
      );
      syncOverlayIndicator('vwap', 'ind_vwap', 'VWAP', indicators.vwap.enabled, [], 'VWAP', [
        vwapStyle.line,
      ]);

      syncSubPaneIndicator(
        'vol',
        'ind_vol',
        'pane_vol',
        'VOL',
        indicators.vol.enabled,
        volStyle.showMa ? [volStyle.maPeriod] : [],
        computeVolumePaneHeight(isPhoneChart, chartHeightPx),
        {
          bars: [
            {
              style: 'fill',
              borderStyle: 'solid',
              borderSize: 1,
              borderDashedValue: [2, 2],
              upColor: hexToRgba(volStyle.upColor, 0.72),
              downColor: hexToRgba(volStyle.downColor, 0.72),
              noChangeColor: '#868993',
            },
          ],
          ...(volStyle.showMa ? { lines: [toKlineLineStyle(volStyle.maLine)] } : {}),
        },
        undefined,
        isPhoneChart
      );
      syncSubPaneIndicator(
        'rsi',
        'ind_rsi',
        'pane_rsi',
        'RSI',
        indicators.rsi.enabled,
        [indicators.rsi.period],
        104,
        {
          lines: [toKlineLineStyle(rsiStyle.line)],
        },
        {
          showBands: rsiStyle.showBands,
          bandColor: rsiStyle.bandColor,
          bandOpacity: rsiStyle.bandOpacity,
        }
      );
      syncSubPaneIndicator(
        'macd',
        'ind_macd',
        'pane_macd',
        'MACD',
        indicators.macd.enabled,
        [indicators.macd.fast, indicators.macd.slow, indicators.macd.signal],
        104,
        {
          lines: [
            toKlineLineStyle(macdStyle.macdLine),
            toKlineLineStyle(macdStyle.signalLine),
          ],
          bars: [
            {
              style: 'fill',
              borderStyle: 'solid',
              borderSize: 1,
              borderDashedValue: [2, 2],
              upColor: hexToRgba(macdStyle.histUpColor, 0.78),
              downColor: hexToRgba(macdStyle.histDownColor, 0.78),
              noChangeColor: '#868993',
            },
          ],
        }
      );
      scheduleOverlayLegendSyncRef.current();
    }, [
      indicators,
      display.priceScale,
      percentageScale,
      interval,
      isPhoneChart,
      chartHeightPx,
      suppressMainPaneIndicatorTooltip,
      suppressVolTooltip,
    ]);

    // Update indicator visibility instantaneously without recreating panes
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const map: Array<[IndicatorKey, string, string, boolean]> = [
        ['ema', 'ind_ema', 'EMA', true],
        ['sma', 'ind_sma', 'SMA', true],
        ['boll', 'ind_boll', 'BOLL', true],
        ['vwap', 'ind_vwap', 'VWAP', true],
        ['vol', 'ind_vol', 'VOL', false],
        ['rsi', 'ind_rsi', 'RSI', false],
        ['macd', 'ind_macd', 'MACD', false],
      ];
      for (const [key, id, name, isMainPaneOverlay] of map) {
        chart.overrideIndicator({
          id,
          name,
          visible: !hiddenIndicators[key],
          ...(isMainPaneOverlay
            ? { createTooltipDataSource: suppressMainPaneIndicatorTooltip }
            : key === 'vol' && isPhoneChart
              ? { createTooltipDataSource: suppressVolTooltip }
              : {}),
        });
      }
      scheduleOverlayLegendSyncRef.current();
    }, [hiddenIndicators, isPhoneChart, suppressMainPaneIndicatorTooltip, suppressVolTooltip]);

    // Activate drawing overlay when user selects a drawing tool
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      dismissTextNoteEditor(false);
      cancelPendingOverlay();

      if (activeTool === 'cursor') return;

      // Starting any new tool clears any lingering temporary measurement
      clearTemporaryMeasure();
      setSelectedDrawing(null);
      setSelectedEmaLine(null);

      // Emoji & GIF / Sticker markers are HTML overlays placed on chart click (not klinecharts canvas overlays)
      if (activeTool === 'gifMarker' || activeTool === 'emojiMarker') {
        return;
      }

      // Temporary TradingView-style Measuring Tape / Ruler (never persisted to Firestore or Undo/Redo)
      if (activeTool === 'measureTool') {
        const overlayId = chart.createOverlay({
          name: 'measureTool',
          groupId: MEASURE_GROUP,
          mode: magnetMode,
          onDrawEnd: (event: OverlayEvent<unknown>) => {
            if (pendingOverlayIdRef.current === event.overlay.id) {
              pendingOverlayIdRef.current = null;
            }
            completedMeasureActiveRef.current = true;
            setMeasureActive(true);
            onActiveToolChangeRef.current('cursor');

            // Dismiss measurement cleanly on the next click anywhere on the chart
            window.requestAnimationFrame(() => {
              if (!completedMeasureActiveRef.current) return;
              const chartEl = containerRef.current;
              if (!chartEl) return;
              const handleDismissClick = () => {
                clearTemporaryMeasure();
              };
              chartEl.addEventListener('pointerdown', handleDismissClick, {
                capture: true,
                once: true,
              });
              measureDismissCleanupRef.current = () => {
                chartEl.removeEventListener('pointerdown', handleDismissClick, { capture: true });
              };
            });
          },
        });

        if (typeof overlayId === 'string') {
          pendingOverlayIdRef.current = overlayId;
        }
        return;
      }

      const callbacks = buildOverlayCallbacks();
      const extendData = activeTool === 'simpleAnnotation' ? '' : undefined;

      const overlayId = chart.createOverlay({
        name: activeTool,
        groupId: USER_DRAWINGS_GROUP,
        mode: magnetMode,
        visible: isPointAnnotationDrawing(activeTool)
          ? pointAnnotationsVisibleRef.current
          : !drawingsHiddenRef.current,
        extendData,
        styles: toKLineOverlayStyles(lastStyleRef.current),
        ...callbacks,
      });

      if (typeof overlayId === 'string') {
        pendingOverlayIdRef.current = overlayId;
      }
    }, [
      activeTool,
      selectedEmoji,
      magnetMode,
      rearmVersion,
      dismissTextNoteEditor,
      cancelPendingOverlay,
      clearTemporaryMeasure,
      buildOverlayCallbacks,
    ]);

    // Update magnet mode on existing overlays
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.overrideOverlay({
        groupId: USER_DRAWINGS_GROUP,
        mode: magnetMode,
      });
    }, [magnetMode]);

    // Non-destructively hide/show all drawings (or only point-anchored emojis/notes on mobile 1W/1M)
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const overlays = chart.getOverlays({ groupId: USER_DRAWINGS_GROUP });
      for (const ov of overlays) {
        const nextVisible = isPointAnnotationDrawing(ov.name)
          ? pointAnnotationsVisible
          : !drawingsHidden;
        chart.overrideOverlay({
          id: ov.id,
          visible: nextVisible,
        });
      }
      if (drawingsHidden) {
        setSelectedDrawing(null);
      } else if (!pointAnnotationsVisible) {
        setSelectedDrawing((prev) =>
          prev && isPointAnnotationDrawing(prev.name) ? null : prev
        );
      } else if (gifDrawingsRef.current.length > 0) {
        scheduleGifProjectionRef.current();
      }
    }, [drawingsHidden, pointAnnotationsVisible]);

    // Keep placed GIF/sticker HTML overlays synchronized across scale/pane/data changes & Y-axis drags
    const hasGifDrawings = gifDrawings.length > 0;
    useEffect(() => {
      if (!hasGifDrawings) return;
      scheduleGifProjectionRef.current();
    }, [
      hasGifDrawings,
      barCount,
      symbol,
      interval,
      display.priceScale,
      percentageScale,
      indicators,
      hiddenIndicators,
    ]);

    useEffect(() => {
      if (!hasGifDrawings) return;
      const el = containerRef.current;
      if (!el) return;
      const syncOnInteract = () => {
        scheduleGifProjectionRef.current();
      };
      el.addEventListener('pointermove', syncOnInteract, { passive: true });
      el.addEventListener('pointerup', syncOnInteract, { passive: true });
      el.addEventListener('wheel', syncOnInteract, { passive: true });
      return () => {
        el.removeEventListener('pointermove', syncOnInteract);
        el.removeEventListener('pointerup', syncOnInteract);
        el.removeEventListener('wheel', syncOnInteract);
      };
    }, [hasGifDrawings]);

    // Keyboard shortcuts: Undo/Redo, Copy/Paste, Escape, Delete/Backspace
    // Always ignored when focus is inside an input/textarea or when any modal is open
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const isTyping =
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable);

        if (disableShortcutsRef.current || isTyping) return;
        if (document.querySelector('[role="dialog"]')) return;

        const mod = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();

        // Undo: Ctrl+Z / Cmd+Z
        if (mod && key === 'z' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          handleUndo();
          return;
        }

        // Redo: Ctrl+Y / Cmd+Y / Ctrl+Shift+Z / Cmd+Shift+Z
        if (mod && !e.altKey && (key === 'y' || (key === 'z' && e.shiftKey))) {
          e.preventDefault();
          handleRedo();
          return;
        }

        // Copy selected drawing: Ctrl+C / Cmd+C
        if (mod && key === 'c' && !e.shiftKey && !e.altKey) {
          const selected = selectedDrawingRef.current;
          const nativeSelection = window.getSelection()?.toString();
          if (selected && !nativeSelection) {
            e.preventDefault();
            clipboardRef.current = cloneDrawing(selected);
          }
          return;
        }

        // Paste drawing from internal clipboard: Ctrl+V / Cmd+V
        if (mod && key === 'v' && !e.shiftKey && !e.altKey) {
          if (clipboardRef.current) {
            e.preventDefault();
            const pasted = createOffsetDuplicate(clipboardRef.current);
            if (pasted) {
              clipboardRef.current = cloneDrawing(pasted);
            }
          }
          return;
        }

        // Reset View / Auto-Fit: Alt+R
        if (e.altKey && !mod && key === 'r') {
          e.preventDefault();
          resetChartView();
          return;
        }

        if (e.key === 'Escape') {
          if (completedMeasureActiveRef.current) {
            clearTemporaryMeasure();
          }
          if (pendingOverlayIdRef.current || activeTool !== 'cursor') {
            cancelPendingOverlay();
            onActiveToolChangeRef.current('cursor');
          }
          if (selectedIdRef.current) {
            setSelectedDrawing(null);
          }
          setSelectedAlertId(null);
          setSelectedEmaLine(null);
          return;
        }

        if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIdRef.current) {
          e.preventDefault();
          deleteSelectedDrawing();
        }
      };

      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [
      activeTool,
      cancelPendingOverlay,
      clearTemporaryMeasure,
      deleteSelectedDrawing,
      handleUndo,
      handleRedo,
      createOffsetDuplicate,
      resetChartView,
    ]);

    // Handle updates from FloatingDrawingToolbar (color, line style, thickness, lock, note text, emoji size, GIF opacity)
    const handleUpdateSelected = useCallback(
      (
        patch: Partial<{
          color: string;
          lineStyle: LineStyleType;
          lineWidth: number;
          lock: boolean;
          extendData: string | EmojiMarkerExtendData | GifMarkerExtendData;
        }>
      ) => {
        const chart = chartRef.current;
        if (!chart || !selectedDrawing) return;

        const nextStyles: SerializedDrawingStyles = {
          color: patch.color ?? selectedDrawing.styles.color,
          lineStyle: patch.lineStyle ?? selectedDrawing.styles.lineStyle,
          lineWidth: patch.lineWidth ?? selectedDrawing.styles.lineWidth,
        };
        const nextLock = patch.lock !== undefined ? patch.lock : selectedDrawing.lock;
        const nextExtendData =
          patch.extendData !== undefined ? patch.extendData : selectedDrawing.extendData;

        if (isHtmlStickerDrawing(selectedDrawing.name)) {
          const sanitizedExtend =
            selectedDrawing.name === 'gifMarker'
              ? sanitizeGifExtendData(nextExtendData)
              : sanitizeEmojiExtendData(nextExtendData);
          if (!sanitizedExtend) return;
          const updated: SerializedDrawing = {
            ...selectedDrawing,
            lock: nextLock,
            extendData: sanitizedExtend,
          };
          const nextStickers = gifDrawingsRef.current.map((item) =>
            item.id === selectedDrawing.id ? updated : item
          );
          gifDrawingsRef.current = nextStickers;
          setGifDrawings(nextStickers);
          setSelectedDrawing(updated);
          commitCurrentOverlays();
          return;
        }

        lastStyleRef.current = nextStyles;

        chart.overrideOverlay({
          id: selectedDrawing.id,
          styles: toKLineOverlayStyles(nextStyles),
          lock: nextLock,
          extendData: nextExtendData,
        });

        const updated: SerializedDrawing = {
          ...selectedDrawing,
          styles: nextStyles,
          lock: nextLock,
          ...(nextExtendData !== undefined ? { extendData: nextExtendData } : {}),
        };
        setSelectedDrawing(updated);
        commitCurrentOverlays();
      },
      [selectedDrawing, commitCurrentOverlays]
    );

    // Clear selected alert & EMA popovers on symbol/interval change or if targets disappear
    useEffect(() => {
      setSelectedAlertId(null);
      setSelectedEmaLine(null);
      draggingAlertIdRef.current = null;
      hoveredAlertOverlayIdRef.current = null;
      hoveredAiLevelOverlayIdRef.current = null;
    }, [symbol]);

    useEffect(() => {
      setSelectedEmaLine(null);
      hoveredAlertOverlayIdRef.current = null;
      hoveredAiLevelOverlayIdRef.current = null;
    }, [interval]);

    useEffect(() => {
      if (!selectedEmaLine) return;
      if (!indicators.ema.enabled || hiddenIndicators.ema) {
        setSelectedEmaLine(null);
        return;
      }
      const line = resolveMovingAverageLines(indicators.ema, DEFAULT_EMA_COLORS)[
        selectedEmaLine.lineIndex
      ];
      if (!line || line.period !== selectedEmaLine.period) {
        setSelectedEmaLine(null);
      }
    }, [selectedEmaLine, indicators.ema, hiddenIndicators.ema]);

    useEffect(() => {
      if (selectedAlertId && !symbolAlerts.some((a) => a.id === selectedAlertId)) {
        setSelectedAlertId(null);
      }
    }, [selectedAlertId, symbolAlerts]);

    // Render TradingView-style horizontal dashed price & dynamic EMA alert lines in isolated PRICE_ALERTS_GROUP
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart || loadingBars || barCount === 0) return;
      if (draggingAlertIdRef.current) return;

      hoveredAlertOverlayIdRef.current = null;
      chart.removeOverlay({ groupId: PRICE_ALERTS_GROUP });

      const loadedBars = chart.getDataList();
      const latestBarClose =
        loadedBars.length > 0 ? loadedBars[loadedBars.length - 1]?.close : undefined;

      // Sort triggered alerts behind active alerts so active lines stay crisply on top
      const ordered = [...symbolAlerts].sort((a, b) => Number(a.active) - Number(b.active));

      for (const alert of ordered) {
        const isEma = isEmaAlert(alert);
        let displayPrice = alert.targetPrice;

        if (isEma) {
          const period = Math.trunc(alert.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD);
          const alertTf = alert.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME;
          if (alertTf === interval && loadedBars.length >= period) {
            const localEma = getLatestEmaValue(
              loadedBars.map((b) => ({ timestamp: b.timestamp, close: b.close })),
              period,
              typeof latestBarClose === 'number' && Number.isFinite(latestBarClose)
                ? latestBarClose
                : undefined
            );
            if (localEma !== null && Number.isFinite(localEma) && localEma > 0) {
              displayPrice = localEma;
            }
          }
          if (!Number.isFinite(displayPrice) || displayPrice <= 0 || alertTf !== interval) {
            const snapVal = emaSnapshots[alert.id]?.emaValue;
            if (typeof snapVal === 'number' && Number.isFinite(snapVal) && snapVal > 0) {
              displayPrice = snapVal;
            } else if (
              typeof alert.lastEmaValue === 'number' &&
              Number.isFinite(alert.lastEmaValue) &&
              alert.lastEmaValue > 0
            ) {
              displayPrice = alert.lastEmaValue;
            }
          }
        }

        if (!Number.isFinite(displayPrice) || displayPrice <= 0) continue;
        const isTriggered = !alert.active && alert.triggeredAt !== null;
        const overlayId = `price_alert_${alert.id}`;
        const extendData: PriceAlertOverlayData = createPriceAlertOverlayExtendData({
          alertId: alert.id,
          alertType: isEma ? 'ema' : 'price',
          condition: alert.condition,
          active: alert.active,
          triggered: isTriggered,
          emaPeriod: isEma ? alert.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD : undefined,
          emaTimeframe: isEma ? alert.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME : undefined,
          emaTriggerOn: isEma ? alert.emaTriggerOn ?? 'candle_close' : undefined,
          withinPct: isEma ? alert.withinPct : undefined,
          chartInterval: interval,
          note: alert.note,
        });

        const setOverlayHovered = (targetChart: Chart, targetId: string, hovered: boolean) => {
          const matches = targetChart.getOverlays({ id: targetId });
          const target = Array.isArray(matches) ? matches[0] : null;
          if (!target || target.name !== 'priceAlertLine') return;
          const prevData = (target.extendData ?? {}) as PriceAlertOverlayData;
          if (Boolean(prevData.hovered) === hovered) return;
          targetChart.overrideOverlay({
            id: targetId,
            extendData: { ...prevData, hovered },
          });
        };

        chart.createOverlay({
          id: overlayId,
          name: 'priceAlertLine',
          groupId: PRICE_ALERTS_GROUP,
          lock: !alert.active || isEma,
          visible: true,
          points: [{ value: displayPrice }],
          extendData,
          onMouseEnter: (event: OverlayEvent<unknown>) => {
            const prevHoveredId = hoveredAlertOverlayIdRef.current;
            if (prevHoveredId && prevHoveredId !== event.overlay.id) {
              setOverlayHovered(event.chart, prevHoveredId, false);
            }
            hoveredAlertOverlayIdRef.current = event.overlay.id;
            setOverlayHovered(event.chart, event.overlay.id, true);
          },
          onMouseLeave: (event: OverlayEvent<unknown>) => {
            if (hoveredAlertOverlayIdRef.current === event.overlay.id) {
              hoveredAlertOverlayIdRef.current = null;
            }
            setOverlayHovered(event.chart, event.overlay.id, false);
          },
          onClick: () => {
            lastOverlayInteractionAtRef.current = Date.now();
            setSelectedDrawing(null);
            setSelectedEmaLine(null);
            setSelectedAlertId(alert.id);
          },
          onSelected: () => {
            lastOverlayInteractionAtRef.current = Date.now();
            setSelectedDrawing(null);
            setSelectedEmaLine(null);
            setSelectedAlertId(alert.id);
          },
          onPressedMoveStart: () => {
            if (!alert.active || isEma) return;
            draggingAlertIdRef.current = alert.id;
          },
          onPressedMoveEnd: (event: OverlayEvent<unknown>) => {
            draggingAlertIdRef.current = null;
            if (!alert.active || isEma) return;
            const rawVal = event.overlay.points?.[0]?.value;
            if (typeof rawVal !== 'number' || !Number.isFinite(rawVal) || rawVal <= 0) return;
            const decimals = Math.max(0, Math.min(8, pricePrecisionRef.current));
            const rounded = Number(rawVal.toFixed(decimals));
            if (rounded > 0 && Math.abs(rounded - alert.targetPrice) > 1e-10) {
              onUpdateAlertRef.current?.(alert.id, { targetPrice: rounded });
            }
          },
        });
      }

      return () => {
        if (!draggingAlertIdRef.current) {
          chart.removeOverlay({ groupId: PRICE_ALERTS_GROUP });
        }
      };
    }, [symbolAlerts, emaSnapshots, symbol, interval, barCount, loadingBars, pricePrecision]);

    // Render read-only Portfolio Average Entry Price dashed line in isolated POSITION_OVERLAY_GROUP
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      chart.removeOverlay({ groupId: POSITION_OVERLAY_GROUP });

      const avgPrice = chartPosition?.avgBuyPrice ?? null;
      if (
        loadingBars ||
        barCount === 0 ||
        percentageScale ||
        !showAvgEntryLine ||
        typeof avgPrice !== 'number' ||
        !Number.isFinite(avgPrice) ||
        avgPrice <= 0
      ) {
        return;
      }

      const liveQuotePrice = getQuote(symbol)?.price;
      const initialCurrentPrice =
        typeof liveQuotePrice === 'number' && Number.isFinite(liveQuotePrice) && liveQuotePrice > 0
          ? liveQuotePrice
          : null;

      const extendData: AvgEntryOverlayData = {
        avgBuyPrice: avgPrice,
        totalQuantity: chartPosition?.totalQuantity ?? 0,
        currency: chartPosition?.currency ?? 'USD',
        symbol,
        currentPrice: initialCurrentPrice,
        hideInlineLabel: declutter.hideAvgEntryInlineLabel,
      };

      chart.createOverlay({
        id: 'portfolio_avg_entry_line',
        name: 'avgEntryLine',
        groupId: POSITION_OVERLAY_GROUP,
        lock: true,
        visible: true,
        zLevel: AVG_ENTRY_OVERLAY_Z_LEVEL,
        points: [{ value: avgPrice }],
        extendData,
      });

      return () => {
        chart.removeOverlay({ groupId: POSITION_OVERLAY_GROUP });
      };
    }, [
      chartPosition?.avgBuyPrice,
      chartPosition?.totalQuantity,
      chartPosition?.currency,
      showAvgEntryLine,
      declutter.hideAvgEntryInlineLabel,
      percentageScale,
      symbol,
      interval,
      barCount,
      loadingBars,
      pricePrecision,
    ]);

    // Render Buy/Sell trade execution badges on KLineCharts' canvas at zLevel 20 (strictly below Avg Entry zLevel 100)
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      chart.removeOverlay({ groupId: TRADE_MARKERS_OVERLAY_GROUP });

      const executions = chartPosition?.executions ?? [];
      if (
        loadingBars ||
        barCount === 0 ||
        percentageScale ||
        !effectiveShowTradeMarkers ||
        executions.length === 0
      ) {
        return;
      }

      const bars = chart.getDataList();
      if (!bars || bars.length === 0) return;

      const intervalMs = estimateCandleIntervalMs(bars, interval);
      const items: TradeExecutionMarkerOverlayItem[] = [];

      for (const exec of executions) {
        const dataIndex = findEnclosingCandleIndex(bars, exec.date, intervalMs);
        if (dataIndex === null) continue;
        items.push({
          id: exec.id,
          holdingId: exec.holdingId,
          type: exec.type,
          dataIndex,
          price: exec.price,
        });
      }

      if (items.length === 0) return;

      const extendData: TradeExecutionMarkersOverlayData = { items };
      chart.createOverlay({
        id: 'portfolio_trade_markers_overlay',
        name: 'tradeExecutionMarkers',
        groupId: TRADE_MARKERS_OVERLAY_GROUP,
        lock: true,
        visible: true,
        zLevel: TRADE_MARKER_OVERLAY_Z_LEVEL,
        points: [{ value: items[0].price }],
        extendData,
      });
      scheduleGifProjectionRef.current();

      return () => {
        chart.removeOverlay({ groupId: TRADE_MARKERS_OVERLAY_GROUP });
      };
    }, [
      chartPosition?.executions,
      effectiveShowTradeMarkers,
      percentageScale,
      symbol,
      interval,
      barCount,
      loadingBars,
    ]);

    // Smoothly update live unrealized P&L on the Avg Entry overlay when live quotes tick
    // without removing or recreating any chart overlays/drawings.
    useEffect(() => {
      const chart = chartRef.current;
      const avgPrice = chartPosition?.avgBuyPrice ?? null;
      if (
        !chart ||
        loadingBars ||
        barCount === 0 ||
        percentageScale ||
        !showAvgEntryLine ||
        typeof avgPrice !== 'number' ||
        !Number.isFinite(avgPrice) ||
        avgPrice <= 0
      ) {
        return;
      }

      const syncAvgEntryLivePrice = () => {
        if (chartRef.current !== chart) return;
        const quotePrice = getQuote(symbol)?.price;
        if (typeof quotePrice !== 'number' || !Number.isFinite(quotePrice) || quotePrice <= 0) {
          return;
        }
        const existing = chart.getOverlays({ id: 'portfolio_avg_entry_line' });
        const target = Array.isArray(existing) ? existing[0] : null;
        if (!target || target.name !== 'avgEntryLine') return;
        const prevData = (target.extendData ?? {}) as AvgEntryOverlayData;
        if (prevData.currentPrice === quotePrice) return;
        chart.overrideOverlay({
          id: 'portfolio_avg_entry_line',
          extendData: {
            ...prevData,
            currentPrice: quotePrice,
          },
        });
      };

      syncAvgEntryLivePrice();
      return subscribeQuote(symbol, syncAvgEntryLivePrice);
    }, [
      chartPosition?.avgBuyPrice,
      showAvgEntryLine,
      percentageScale,
      symbol,
      barCount,
      loadingBars,
    ]);

    // Render ephemeral read-only AI Technical Analysis levels in isolated AI_TA_LEVELS_GROUP
    // (never saved to drawingsBySymbol, undo history, or Firestore; stays visible across chart interval changes)
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      hoveredAiLevelOverlayIdRef.current = null;
      chart.removeOverlay({ groupId: AI_TA_LEVELS_GROUP });

      if (
        loadingBars ||
        barCount === 0 ||
        percentageScale ||
        !aiTaLevels ||
        aiTaLevels.levels.length === 0 ||
        aiTaLevels.symbol.trim().toUpperCase() !== symbol.trim().toUpperCase()
      ) {
        return;
      }

      const descriptors = buildAiTaLevelOverlayDescriptors({
        symbol,
        timeframe: aiTaLevels.timeframe,
        levels: aiTaLevels.levels,
        hiddenLevelKeys: aiTaLevels.hiddenLevelKeys,
        currencySymbol: aiTaLevels.currencySymbol ?? '$',
      });

      const setAiOverlayHovered = (targetChart: Chart, targetId: string, hovered: boolean) => {
        const matches = targetChart.getOverlays({ id: targetId });
        const target = Array.isArray(matches) ? matches[0] : null;
        if (!target || target.name !== 'aiTaLevelLine') return;
        const prevData = (target.extendData ?? {}) as AiTaLevelOverlayData;
        if (Boolean(prevData.hovered) === hovered) return;
        targetChart.overrideOverlay({
          id: targetId,
          extendData: { ...prevData, hovered },
        });
      };

      for (const desc of descriptors) {
        chart.createOverlay({
          id: desc.id,
          name: desc.name,
          groupId: AI_TA_LEVELS_GROUP,
          lock: true,
          visible: true,
          points: desc.points,
          extendData: desc.extendData,
          onMouseEnter: (event: OverlayEvent<unknown>) => {
            const prevHoveredId = hoveredAiLevelOverlayIdRef.current;
            if (prevHoveredId && prevHoveredId !== event.overlay.id) {
              setAiOverlayHovered(event.chart, prevHoveredId, false);
            }
            hoveredAiLevelOverlayIdRef.current = event.overlay.id;
            setAiOverlayHovered(event.chart, event.overlay.id, true);
          },
          onMouseLeave: (event: OverlayEvent<unknown>) => {
            if (hoveredAiLevelOverlayIdRef.current === event.overlay.id) {
              hoveredAiLevelOverlayIdRef.current = null;
            }
            setAiOverlayHovered(event.chart, event.overlay.id, false);
          },
        });
      }

      return () => {
        hoveredAiLevelOverlayIdRef.current = null;
        chart.removeOverlay({ groupId: AI_TA_LEVELS_GROUP });
      };
    }, [aiTaLevels, symbol, interval, barCount, loadingBars, percentageScale, pricePrecision]);

    // Render top-z-order Live Current Price Tag in isolated LIVE_PRICE_OVERLAY_GROUP so it
    // always sits above horizontal drawing, alert, and Avg Entry pills on the right Y-axis.
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      const stockMode = isStockSymbol(symbol);
      const nextExtendData: LivePriceTagExtendData = {
        interval,
        isStock: stockMode,
        tick: Date.now(),
      };

      const existing = chart.getOverlays({ id: LIVE_PRICE_OVERLAY_ID });
      if (Array.isArray(existing) && existing.length > 0) {
        chart.overrideOverlay({
          id: LIVE_PRICE_OVERLAY_ID,
          zLevel: LIVE_PRICE_OVERLAY_Z_LEVEL,
          visible: !loadingBars && barCount > 0,
          extendData: nextExtendData,
        });
      } else {
        chart.createOverlay({
          id: LIVE_PRICE_OVERLAY_ID,
          name: 'livePriceTag',
          groupId: LIVE_PRICE_OVERLAY_GROUP,
          lock: true,
          visible: !loadingBars && barCount > 0,
          zLevel: LIVE_PRICE_OVERLAY_Z_LEVEL,
          points: [{ value: 0 }],
          extendData: nextExtendData,
        });
      }

      if (stockMode || loadingBars || barCount === 0) {
        return;
      }

      const timer = window.setInterval(() => {
        if (chartRef.current !== chart) return;
        chart.overrideOverlay({
          id: LIVE_PRICE_OVERLAY_ID,
          extendData: {
            interval: intervalRef.current,
            isStock: isStockSymbol(symbolRef.current),
            tick: Date.now(),
          },
        });
      }, 1000);

      return () => {
        window.clearInterval(timer);
      };
    }, [symbol, interval, barCount, loadingBars, pricePrecision, percentageScale]);

    const selectedChartAlert = selectedAlertId
      ? symbolAlerts.find((a) => a.id === selectedAlertId) ?? null
      : null;

    const selectedEmaLineConfig = selectedEmaLine
      ? resolveMovingAverageLines(indicators.ema, DEFAULT_EMA_COLORS)[selectedEmaLine.lineIndex] ??
        null
      : null;

    const activeEmaChartAlerts = symbolAlerts.filter((a) => a.active && isEmaAlert(a));

    const isLogScale = !percentageScale && display.priceScale === 'logarithm';
    const timeframeLabel =
      TIMEFRAMES.find((tf) => tf.interval === interval)?.label ?? interval.toUpperCase();
    const venueLabel = getSymbolVenueLabel(symbol).toUpperCase();
    const isEditingLineLabel =
      textNoteEditor?.overlayName === 'horizontalStraightLine' ||
      textNoteEditor?.overlayName === 'horizontalRayLine';

    return (
      <main
        className="relative flex flex-1 flex-col overflow-hidden bg-[#131722]"
        data-testid="chart-workspace"
        data-symbol={symbol}
        data-interval={interval}
        data-bar-count={barCount}
        data-drawing-count={savedDrawings.length}
        data-measure-active={measureActive ? 'true' : 'false'}
        data-price-scale={percentageScale ? 'percentage' : display.priceScale}
      >
        <div className="relative min-h-0 flex-1 bg-[#131722]">
          {/* Centered Non-Interactive Chart Background Watermark */}
          {display.showWatermark && (
            <div
              aria-hidden="true"
              data-testid="chart-watermark"
              className="pointer-events-none absolute inset-0 z-0 flex flex-col items-center justify-center px-6 text-center select-none"
            >
              <span className="max-w-full truncate font-mono text-4xl font-bold tracking-wider text-white/[0.055] sm:text-5xl md:text-6xl">
                {formatSymbolDisplay(symbol)}
              </span>
              <span className="mt-1 font-mono text-xs font-semibold tracking-[0.22em] text-white/[0.055] uppercase sm:text-sm">
                {timeframeLabel} · {venueLabel}
              </span>
            </div>
          )}

          {/* Interactive Top-Left Active Indicator Legend */}
          <ChartIndicatorLegend
            symbol={symbol}
            indicators={indicators}
            hiddenIndicators={hiddenIndicators}
            activeInterval={interval}
            onToggleVisible={onToggleIndicatorVisible}
            onRemove={onRemoveIndicator}
            onOpenSettings={onOpenIndicatorSettings}
            onCreateEmaAlert={
              onCreateEmaAlert
                ? (period) => onCreateEmaAlert(symbol, period, interval)
                : undefined
            }
            chartPosition={chartPosition}
            showAvgEntryLine={showAvgEntryLine}
            showTradeMarkers={effectiveShowTradeMarkers}
            pricePrecision={pricePrecision}
            hiddenForCompareMode={percentageScale}
            onToggleAvgEntryLine={onToggleAvgEntryLine}
            onToggleTradeMarkers={handleEffectiveToggleTradeMarkers}
            overlayValuesStore={overlayLegendStoreRef.current}
            topOffsetPx={
              ohlcvClearancePx +
              (compareOverlays.length > 0 && compareLegendHeight > 0
                ? compareLegendHeight + 6
                : 0)
            }
            isPhoneChart={isPhoneChart}
          />

          {/* Active Dynamic EMA Alerts Chart HUD Strip (with Timeframe Mismatch Indicator) */}
          {activeEmaChartAlerts.length > 0 && (
            <div
              data-testid="chart-ema-alerts-hud"
              className="pointer-events-none absolute top-2 right-[84px] z-10 flex max-w-[60%] flex-wrap items-center justify-end gap-1.5"
            >
              {activeEmaChartAlerts.slice(0, 4).map((alert) => {
                const alertTf = alert.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME;
                const period = alert.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD;
                const isMismatch = alertTf !== interval;
                const snapVal = emaSnapshots[alert.id]?.emaValue ?? alert.lastEmaValue ?? null;

                return (
                  <div
                    key={alert.id}
                    data-testid={`chart-ema-alert-badge-${alert.id}`}
                    className={`pointer-events-auto flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] shadow-md backdrop-blur-sm ${
                      isMismatch
                        ? 'border-amber-400/50 bg-[#181c27]/92 text-amber-200'
                        : 'border-[#38bdf8]/45 bg-[#181c27]/92 text-[#bae6fd]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDrawing(null);
                        setSelectedEmaLine(null);
                        setSelectedAlertId(alert.id);
                      }}
                      title="Click to edit dynamic EMA alert"
                      className="flex items-center gap-1 text-left hover:text-white"
                    >
                      {isMismatch ? (
                        <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" />
                      ) : (
                        <Activity className="h-3 w-3 shrink-0 text-[#38bdf8]" />
                      )}
                      <span className="font-semibold">
                        {formatTimeframeBadge(alertTf)} EMA {period}
                      </span>
                      <span className="opacity-80">
                        {formatAlertConditionShort(alert.condition, alert.withinPct)}
                      </span>
                      {snapVal && snapVal > 0 ? (
                        <span className="tabular-nums opacity-90">
                          {isRatioSymbol(symbol) ? '' : '$'}
                          {formatPrice(snapVal, pricePrecision)}
                        </span>
                      ) : null}
                      <span className="rounded bg-[#0b0e11]/70 px-1 text-[9px] text-[#94a3b8]">
                        {alert.emaTriggerOn === 'live_price' ? 'Live' : 'Close'}
                      </span>
                    </button>

                    {isMismatch && (
                      <button
                        type="button"
                        data-testid={`chart-ema-switch-tf-${alert.id}`}
                        title={`Alert monitors ${formatTimeframeBadge(alertTf)} while chart is ${formatTimeframeBadge(interval)}. Click to switch chart to ${formatTimeframeBadge(alertTf)}.`}
                        onClick={() => onSelectInterval(alertTf)}
                        className="rounded border border-amber-400/45 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200 transition-colors hover:bg-amber-400/30 hover:text-white"
                      >
                        Alert TF {formatTimeframeBadge(alertTf)} · viewing {formatTimeframeBadge(interval)}
                      </button>
                    )}
                  </div>
                );
              })}
              {activeEmaChartAlerts.length > 4 && (
                <span className="pointer-events-auto rounded border border-[#38bdf8]/35 bg-[#181c27]/90 px-1.5 py-0.5 font-mono text-[10px] text-[#7dd3fc]">
                  +{activeEmaChartAlerts.length - 4} EMA
                </span>
              )}
            </div>
          )}

          {/* Floating Drawing Properties Toolbar (non-sticker vector drawings) */}
          {selectedDrawing &&
            !isHtmlStickerDrawing(selectedDrawing.name) &&
            !textNoteEditor &&
            !selectedChartAlert && (
              <FloatingDrawingToolbar
                drawing={selectedDrawing}
                onUpdate={handleUpdateSelected}
                onClone={handleCloneSelected}
                onDelete={deleteSelectedDrawing}
                onCreateAlertAtLevel={
                  onCreateAlertAtPrice
                    ? (price, note) => onCreateAlertAtPrice(symbol, price, note)
                    : undefined
                }
                onClose={() => setSelectedDrawing(null)}
              />
            )}

          {/* Quick-Edit Popover for Clicked Price / EMA Alert Line/Badge on Chart */}
          {selectedChartAlert && !textNoteEditor && onUpdateAlert && onDeleteAlert && (
            <ChartAlertPopover
              alert={selectedChartAlert}
              pricePrecision={pricePrecision}
              currentInterval={interval}
              onSelectInterval={onSelectInterval}
              onSave={(alertId, patch) => onUpdateAlert(alertId, patch)}
              onToggle={onToggleAlert}
              onRearm={onRearmAlert}
              onDelete={onDeleteAlert}
              onClose={() => setSelectedAlertId(null)}
            />
          )}

          {/* Inline EMA Line Style & Alert Popover */}
          {selectedEmaLine &&
            selectedEmaLineConfig &&
            !textNoteEditor &&
            !selectedChartAlert &&
            !selectedDrawing && (
              <EmaLinePopover
                period={selectedEmaLineConfig.period}
                color={selectedEmaLineConfig.color}
                lineWidth={selectedEmaLineConfig.lineWidth}
                enabled={selectedEmaLineConfig.enabled}
                value={selectedEmaLine.value}
                pricePrecision={pricePrecision}
                interval={interval}
                x={selectedEmaLine.x}
                y={selectedEmaLine.y}
                containerWidth={containerRef.current?.clientWidth ?? 800}
                containerHeight={containerRef.current?.clientHeight ?? 500}
                onUpdate={handleUpdateSelectedEmaLine}
                onCreateAlert={
                  onCreateEmaAlert
                    ? () => onCreateEmaAlert(symbol, selectedEmaLineConfig.period, interval)
                    : undefined
                }
                onOpenSettings={
                  onOpenIndicatorSettings ? () => onOpenIndicatorSettings('ema') : undefined
                }
                onClose={() => setSelectedEmaLine(null)}
              />
            )}

          {/* Inline Text Note / Horizontal Line Label Input Popover */}
          {textNoteEditor && (
            <TextNotePopover
              key={textNoteEditor.overlayId}
              initialText={textNoteEditor.initialText}
              isNew={textNoteEditor.isNew}
              title={
                isEditingLineLabel
                  ? 'Line Label'
                  : textNoteEditor.isNew
                    ? 'Text Note'
                    : 'Edit Text Note'
              }
              placeholder={
                isEditingLineLabel ? 'e.g. Target 1, Support...' : 'Type chart note...'
              }
              allowEmpty={isEditingLineLabel}
              x={textNoteEditor.x}
              y={textNoteEditor.y}
              containerWidth={containerRef.current?.clientWidth ?? 800}
              containerHeight={containerRef.current?.clientHeight ?? 500}
              onSave={handleSaveTextNote}
              onCancel={handleCancelTextNote}
            />
          )}

          {/* Active Drawing Hint */}
          {activeTool !== 'cursor' && !selectedDrawing && !textNoteEditor && (
            <div className="pointer-events-none absolute bottom-9 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded border border-[#2a2e39] bg-[#131722]/95 px-3 py-1 text-[11px] text-[#d1d4dc]">
              {activeTool === 'gifMarker' && selectedGif ? (
                <>
                  <span>Click on chart to place</span>
                  <img
                    src={selectedGif.previewUrl}
                    alt={selectedGif.title}
                    referrerPolicy="no-referrer"
                    className="h-4 w-4 rounded-sm object-contain"
                  />
                  <span className="max-w-[140px] truncate font-medium text-white">
                    {selectedGif.title}
                  </span>
                </>
              ) : activeTool === 'emojiMarker' ? (
                <>
                  <span>Click on chart to place</span>
                  <ChartMarkerIcon symbol={selectedEmoji} size={15} />
                  <span className="font-medium text-white">
                    {getChartMarkerLabel(selectedEmoji)}
                  </span>
                </>
              ) : activeTool === 'measureTool' ? (
                'Click start and end points to measure'
              ) : activeTool === 'brush' ? (
                'Click and drag on chart to draw freehand'
              ) : activeTool === 'simpleAnnotation' ? (
                'Click on chart to place text note'
              ) : (
                'Click on chart to place drawing'
              )}
              {stayInDrawingMode && activeTool !== 'measureTool' && ' (Continuous)'}
              <span>· Press</span>
              <span className="font-mono text-white">Esc</span>
              <span>to cancel</span>
            </div>
          )}

          {/* Subtle Older-History Pagination Indicator */}
          {loadingOlderBars && !loadingBars && (
            <div className="pointer-events-none absolute top-2 right-20 z-10 rounded border border-[#2a2e39] bg-[#131722]/90 px-2 py-0.5 text-[11px] text-[#d1d4dc]">
              Loading history...
            </div>
          )}

          {/* Initial Loading Overlay */}
          {loadingBars && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[#131722]/75">
              <div className="rounded border border-[#2a2e39] bg-[#1e222d] px-4 py-2 text-xs text-[#d1d4dc]">
                Loading {formatSymbolDisplay(symbol)} market data...
              </div>
            </div>
          )}

          {/* Error Banner */}
          {loadError && !loadingBars && (
            <div
              role="alert"
              className="absolute top-12 left-1/2 z-20 -translate-x-1/2 rounded border border-[#f23645]/40 bg-[#1e222d] px-4 py-2.5 text-xs text-[#f23645] shadow-lg"
            >
              {loadError}
            </div>
          )}

          {/* klinecharts Canvas Mount (transparent so watermark shines behind candles) */}
          <div
            className="relative z-[1] h-full w-full"
            onMouseMove={handleCanvasMouseMove}
            onMouseLeave={() => setPriceAxisHover(null)}
          >
            <div
              ref={containerRef}
              data-testid="klinechart-canvas"
              onMouseDown={handleCanvasMouseDown}
              onClick={handleCanvasClick}
              onDoubleClick={handleCanvasDoubleClick}
              className={`h-full w-full touch-none bg-transparent ${
                activeTool === 'simpleAnnotation'
                  ? 'cursor-text'
                  : activeTool === 'gifMarker' || activeTool === 'emojiMarker'
                    ? 'cursor-crosshair'
                    : ''
              }`}
            />

            {/* Clipped % Performance Compare Overlay Layer & Top-Left Legend */}
            {compareOverlays.length > 0 && (
              <CompareOverlayLayer
                chart={chartRef.current}
                containerEl={containerRef.current}
                activeSymbol={symbol}
                interval={interval}
                overlays={compareOverlays}
                projectionTick={gifProjectionTick}
                barCount={barCount}
                topOffsetPx={ohlcvClearancePx}
                onLegendHeightChange={setCompareLegendHeight}
                onToggleVisibility={(sym) => onToggleCompareVisibility?.(sym)}
                onRemoveOverlay={(sym) => onRemoveCompareOverlay?.(sym)}
                onClearAll={() => onClearCompareOverlays?.()}
                onOpenRatio={onOpenRatioFromCompare}
              />
            )}

            {/* Clipped Portfolio Buy/Sell Execution Markers Overlay Layer */}
            <TradeMarkersOverlayLayer
              chart={chartRef.current}
              containerEl={containerRef.current}
              symbol={symbol}
              interval={interval}
              executions={chartPosition?.executions ?? []}
              visible={effectiveShowTradeMarkers && !percentageScale && !loadingBars && barCount > 0}
              interactive={activeTool === 'cursor'}
              pricePrecision={pricePrecision}
              projectionTick={gifProjectionTick}
              barCount={barCount}
            />

            {/* Clipped Interactive HTML Overlay Layer for Placed Fluent 3D Emojis, Icons & GIPHY GIFs */}
            <GifOverlayLayer
              chart={chartRef.current}
              containerEl={containerRef.current}
              drawings={gifDrawings}
              selectedId={
                isHtmlStickerDrawing(selectedDrawing?.name) && selectedDrawing
                  ? selectedDrawing.id
                  : null
              }
              drawingsHidden={drawingsHidden || !pointAnnotationsVisible}
              projectionTick={gifProjectionTick}
              onSelect={handleSelectGifMarker}
              onMoveCommit={handleMoveGifCommit}
              onTransformCommit={handleTransformStickerCommit}
              onClone={handleCloneSelected}
              onDelete={deleteSelectedDrawing}
            />

            {/* Keep Avg Entry price & live P&L cleanly above resting emoji/GIF annotations */}
            <AvgEntryTopBadgeLayer
              chart={chartRef.current}
              containerEl={containerRef.current}
              symbol={symbol}
              avgBuyPrice={chartPosition?.avgBuyPrice ?? null}
              totalQuantity={chartPosition?.totalQuantity ?? 0}
              currency={chartPosition?.currency ?? 'USD'}
              pricePrecision={pricePrecision}
              visible={Boolean(
                showAvgEntryLine &&
                  !declutter.hideAvgEntryInlineLabel &&
                  !percentageScale &&
                  !loadingBars &&
                  barCount > 0 &&
                  !drawingsHidden &&
                  pointAnnotationsVisible &&
                  gifDrawings.length > 0 &&
                  chartPosition?.avgBuyPrice &&
                  chartPosition.avgBuyPrice > 0
              )}
              isPhoneChart={isPhoneChart}
              projectionTick={gifProjectionTick}
            />

            {/* Hovering Price-Axis '+' Quick-Draw Button for Horizontal Line */}
            {priceAxisHover && !loadingBars && !textNoteEditor && (
              <button
                type="button"
                data-testid="price-axis-quick-add-btn"
                title={`Add Horizontal Line at ${formatPrice(priceAxisHover.price, pricePrecision)}`}
                aria-label={`Add Horizontal Line at ${formatPrice(priceAxisHover.price, pricePrecision)}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={handleQuickAddHorizontalLine}
                style={{
                  left: `${priceAxisHover.left}px`,
                  top: `${priceAxisHover.y}px`,
                }}
                className="absolute z-20 hidden h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-[#3b4150] bg-[#1e222d] text-[#d1d4dc] shadow-lg transition-colors hover:border-[#2962ff] hover:bg-[#2962ff] hover:text-white md:flex"
              >
                <Plus className="h-3 w-3 stroke-[2.5]" />
              </button>
            )}
          </div>
        </div>

        {/* Slim Mobile-Only Chart Footer Bar (< 768px): One-tap intervals + intraday popover + bezel-safe %, log, auto */}
        <MobileChartFooterBar
          interval={interval}
          onSelectInterval={onSelectInterval}
          percentageScale={percentageScale}
          isLogScale={isLogScale}
          onTogglePercentScale={handleTogglePercentScale}
          onToggleLogScale={handleToggleLogScale}
          onResetView={resetChartView}
        />

        {/* Slim TradingView-Style Bottom Quick-Range, Live Clock & Scale Footer Bar (Desktop >= 768px only) */}
        <footer
          data-testid="chart-bottom-bar"
          className="hidden h-[26px] shrink-0 items-center justify-between gap-2 border-t border-[#2a2e39] bg-[#131722] px-2 select-none md:flex"
        >
          {/* Left: Quick Date-Range Buttons */}
          <div
            className="flex min-w-0 items-center gap-0.5 overflow-x-auto"
            role="group"
            aria-label="Quick date range"
          >
            {QUICK_RANGE_OPTIONS.map((range) => {
              const active = activeRangeId === range.id;
              return (
                <button
                  key={range.id}
                  type="button"
                  data-testid={`quick-range-${range.id}`}
                  aria-pressed={active}
                  title={`Zoom to ${range.label} (${range.interval})`}
                  onClick={() => handleSelectQuickRange(range)}
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                  }`}
                >
                  {range.label}
                </button>
              );
            })}
          </div>

          {/* Right: Live Local/UTC Clock + %, log, auto Scale Toggles */}
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              data-testid="chart-live-clock"
              className="hidden font-mono text-[11px] text-[#868993] tabular-nums sm:inline"
            >
              {clockText}
            </span>
            <div className="hidden h-3 w-px bg-[#2a2e39] sm:block" aria-hidden="true" />
            <div className="flex items-center gap-0.5" role="group" aria-label="Price scale mode">
              <button
                type="button"
                data-testid="price-scale-pct"
                aria-label="Toggle percentage price scale"
                aria-pressed={percentageScale}
                title="Percentage scale (%)"
                onClick={handleTogglePercentScale}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  percentageScale
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                }`}
              >
                %
              </button>
              <button
                type="button"
                data-testid="price-scale-toggle"
                aria-label={
                  isLogScale
                    ? 'Price axis scale: Logarithmic. Click to switch to Normal scale'
                    : 'Price axis scale: Normal. Click to switch to Logarithmic scale'
                }
                aria-pressed={isLogScale}
                title={isLogScale ? 'Switch to Normal linear scale' : 'Switch to Logarithmic scale'}
                onClick={handleToggleLogScale}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  isLogScale
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                }`}
              >
                log
              </button>
              <button
                type="button"
                data-testid="reset-view-btn"
                aria-label="Reset View and Auto-Fit chart (Alt+R)"
                title="Reset View / Auto-Fit (Alt+R)"
                onClick={resetChartView}
                className="rounded px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#868993] transition-colors hover:bg-[#1e222d] hover:text-white"
              >
                auto
              </button>
            </div>
          </div>
        </footer>
      </main>
    );
  })
);
