import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  dispose,
  init,
  type Chart,
  type DeepPartial,
  type Overlay,
  type OverlayCreate,
  type OverlayEvent,
  type OverlayStyle,
  type Styles,
} from 'klinecharts';
import { binanceWs } from '../services/binanceWs';
import { okxWs } from '../services/okxWs';
import type {
  ChartDisplaySettings,
  DrawingToolId,
  EmojiMarkerExtendData,
  IndicatorSettings,
  LineStyleType,
  MagnetMode,
  OhlcBar,
  SerializedDrawing,
  SerializedDrawingStyles,
  SerializedPoint,
  TimeframeInterval,
} from '../types/trading';
import { registerCustomOverlays } from '../utils/customOverlays';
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
  dedupeOlderBars,
  formatPrice,
  formatSymbolDisplay,
  formatVolume,
  intervalToOkxBar,
  intervalToPeriod,
  isDexSymbol,
  isOkxSymbol,
  isStockSymbol,
  parseOkxSymbol,
  periodToInterval,
} from '../utils/market';
import {
  areDrawingsEqual,
  DEFAULT_DRAWING_COLOR,
  DEFAULT_EMOJI_COLOR,
  DEFAULT_EMOJI_FONT_SIZE,
  sanitizeDrawing,
  sanitizeEmojiExtendData,
} from '../utils/storage';
import { FloatingDrawingToolbar } from './FloatingDrawingToolbar';

const USER_DRAWINGS_GROUP = 'user_drawings';
const MEASURE_GROUP = 'temporary_measure';
const BINANCE_PAGE_LIMIT = 1000;

export interface ChartCanvasHandle {
  deleteSelectedDrawing: () => void;
  clearAllDrawings: () => void;
  cancelActiveTool: () => void;
  undo: () => void;
  redo: () => void;
}

interface ChartCanvasProps {
  symbol: string;
  interval: TimeframeInterval;
  pricePrecision: number;
  volumePrecision: number;
  indicators: IndicatorSettings;
  display: ChartDisplaySettings;
  activeTool: DrawingToolId;
  magnetMode: MagnetMode;
  selectedEmoji: string;
  savedDrawings: SerializedDrawing[];
  drawingsRevision: number;
  disableShortcuts?: boolean;
  onActiveToolChange: (tool: DrawingToolId) => void;
  onDrawingsChange: (symbol: string, drawings: SerializedDrawing[]) => void;
  onSelectedDrawingChange: (hasSelected: boolean) => void;
  onHistoryStateChange?: (state: { canUndo: boolean; canRedo: boolean }) => void;
  onTogglePriceScale: () => void;
  onLatestBar?: (bar: OhlcBar) => void;
  onResolvedPrecision?: (symbol: string, pricePrecision: number, volumePrecision: number) => void;
}

interface PendingCtrlDragClone {
  cloneId: string;
  draggedId: string;
  initialPoints: SerializedPoint[];
}

function toKLineOverlayStyles(s: SerializedDrawingStyles): DeepPartial<OverlayStyle> {
  return {
    line: {
      color: s.color,
      size: s.lineWidth,
      style: s.lineStyle,
      dashedValue: s.lineStyle === 'dashed' ? [6, 4] : [0, 0],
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
      borderStyle: s.lineStyle,
    },
    rect: {
      color: `${s.color}22`,
      borderColor: s.color,
      borderSize: s.lineWidth,
      borderStyle: s.lineStyle,
    },
  };
}

function extractDrawingStyles(overlay: Overlay): SerializedDrawingStyles {
  const line = overlay.styles?.line;
  const color =
    typeof line?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(line.color)
      ? line.color
      : DEFAULT_DRAWING_COLOR;
  const lineStyle: LineStyleType = line?.style === 'dashed' ? 'dashed' : 'solid';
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
  symbol: string
): DeepPartial<Styles> {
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
            dashedValue: [4, 4],
            size: 1,
          },
          text: {
            show: true,
            size: 11,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 3,
            paddingBottom: 3,
            color: '#ffffff',
            family: 'JetBrains Mono, monospace',
            weight: '500',
            borderRadius: 2,
          },
        },
      },
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        offsetLeft: 10,
        offsetTop: 8,
        offsetRight: 10,
        offsetBottom: 4,
        title: {
          show: true,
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
          size: 11,
          family: 'JetBrains Mono, monospace',
          weight: 'normal',
          color: '#d1d4dc',
          marginLeft: 0,
          marginTop: 2,
          marginRight: 10,
          marginBottom: 4,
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
          size: 11,
          family: 'JetBrains Mono, monospace',
          color: '#787b86',
        },
        legend: {
          size: 11,
          family: 'JetBrains Mono, monospace',
          color: '#d1d4dc',
        },
      },
    },
    xAxis: {
      show: true,
      axisLine: { show: true, color: '#2a2e39', size: 1 },
      tickLine: { show: true, size: 1, length: 3, color: '#2a2e39' },
      tickText: {
        show: true,
        color: '#d1d4dc',
        family: 'JetBrains Mono, monospace',
        size: 11,
      },
    },
    yAxis: {
      show: true,
      axisLine: { show: true, color: '#2a2e39', size: 1 },
      tickLine: { show: true, size: 1, length: 3, color: '#2a2e39' },
      tickText: {
        show: true,
        color: '#d1d4dc',
        family: 'JetBrains Mono, monospace',
        size: 11,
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

export const ChartCanvas = React.forwardRef<ChartCanvasHandle, ChartCanvasProps>(
  function ChartCanvas(
    {
      symbol,
      interval,
      pricePrecision,
      volumePrecision,
      indicators,
      display,
      activeTool,
      magnetMode,
      selectedEmoji,
      savedDrawings,
      drawingsRevision,
      disableShortcuts = false,
      onActiveToolChange,
      onDrawingsChange,
      onSelectedDrawingChange,
      onHistoryStateChange,
      onTogglePriceScale,
      onLatestBar,
      onResolvedPrecision,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<Chart | null>(null);

    const [loadingBars, setLoadingBars] = useState(true);
    const [loadingOlderBars, setLoadingOlderBars] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [selectedDrawing, setSelectedDrawing] = useState<SerializedDrawing | null>(null);
    const [barCount, setBarCount] = useState(0);
    const [measureActive, setMeasureActive] = useState(false);

    // Refs to prevent stale closures inside klinecharts callbacks
    const symbolRef = useRef(symbol);
    const magnetModeRef = useRef(magnetMode);
    const savedDrawingsRef = useRef(savedDrawings);
    const disableShortcutsRef = useRef(disableShortcuts);
    const onActiveToolChangeRef = useRef(onActiveToolChange);
    const onDrawingsChangeRef = useRef(onDrawingsChange);
    const onHistoryStateChangeRef = useRef(onHistoryStateChange);
    const onLatestBarRef = useRef(onLatestBar);
    const onResolvedPrecisionRef = useRef(onResolvedPrecision);
    const dexPollTimerRef = useRef<number | null>(null);
    const stockPollTimerRef = useRef<number | null>(null);
    const pendingOverlayIdRef = useRef<string | null>(null);
    const completedMeasureActiveRef = useRef(false);
    const measureDismissCleanupRef = useRef<(() => void) | null>(null);
    const isRestoringRef = useRef(false);
    const selectedIdRef = useRef<string | null>(null);
    const selectedDrawingRef = useRef<SerializedDrawing | null>(null);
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
    magnetModeRef.current = magnetMode;
    savedDrawingsRef.current = savedDrawings;
    disableShortcutsRef.current = disableShortcuts;
    onActiveToolChangeRef.current = onActiveToolChange;
    onDrawingsChangeRef.current = onDrawingsChange;
    onHistoryStateChangeRef.current = onHistoryStateChange;
    onLatestBarRef.current = onLatestBar;
    onResolvedPrecisionRef.current = onResolvedPrecision;
    selectedDrawingRef.current = selectedDrawing;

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
      const overlays = chart.getOverlays({ groupId: USER_DRAWINGS_GROUP });
      const serialized: SerializedDrawing[] = [];
      for (const ov of overlays) {
        if (ov.id === pendingOverlayIdRef.current) continue;
        const item = serializeOverlay(ov);
        if (item) serialized.push(item);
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

    // Forward ref so overlay callbacks can attach themselves cleanly to newly cloned overlays
    const buildOverlayCallbacksRef = useRef<() => Partial<OverlayCreate>>(() => ({}));

    const buildOverlayCallbacks = useCallback((): Partial<OverlayCreate> => {
      return {
        onDrawEnd: (event: OverlayEvent<unknown>) => {
          if (pendingOverlayIdRef.current === event.overlay.id) {
            pendingOverlayIdRef.current = null;
          }
          onActiveToolChangeRef.current('cursor');
          const serialized = serializeOverlay(event.overlay);
          if (serialized) {
            setSelectedDrawing(serialized);
          }
          commitCurrentOverlays();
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
          const serialized = serializeOverlay(event.overlay);
          if (serialized) setSelectedDrawing(serialized);
        },
        onClick: (event: OverlayEvent<unknown>) => {
          if (event.overlay.id === pendingOverlayIdRef.current) return;
          const serialized = serializeOverlay(event.overlay);
          if (serialized) setSelectedDrawing(serialized);
        },
        onDeselected: (event: OverlayEvent<unknown>) => {
          if (selectedIdRef.current === event.overlay.id) {
            setSelectedDrawing(null);
          }
        },
      };
    }, [commitCurrentOverlays]);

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
          let nextSelected: SerializedDrawing | null = null;
          for (const item of list) {
            const overlayConfig: OverlayCreate = {
              id: item.id,
              name: item.name,
              groupId: USER_DRAWINGS_GROUP,
              mode: magnetModeRef.current,
              lock: item.lock,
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
          setSelectedDrawing(nextSelected);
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
      cancelPendingOverlay();
      clearTemporaryMeasure();
      const { state, changed } = undoDrawingHistory(historyRef.current);
      if (!changed) return;
      historyRef.current = state;
      notifyHistoryState();
      renderOverlaysFromSnapshot(state.present, selectedIdRef.current);
      onDrawingsChangeRef.current(symbolRef.current, state.present);
    }, [cancelPendingOverlay, clearTemporaryMeasure, notifyHistoryState, renderOverlaysFromSnapshot]);

    const handleRedo = useCallback(() => {
      cancelPendingOverlay();
      clearTemporaryMeasure();
      const { state, changed } = redoDrawingHistory(historyRef.current);
      if (!changed) return;
      historyRef.current = state;
      notifyHistoryState();
      renderOverlaysFromSnapshot(state.present, selectedIdRef.current);
      onDrawingsChangeRef.current(symbolRef.current, state.present);
    }, [cancelPendingOverlay, clearTemporaryMeasure, notifyHistoryState, renderOverlaysFromSnapshot]);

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

        const callbacks = buildOverlayCallbacks();
        chart.createOverlay({
          id: cloned.id,
          name: cloned.name,
          groupId: USER_DRAWINGS_GROUP,
          mode: magnetModeRef.current,
          lock: cloned.lock,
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
        pendingOverlayIdRef.current = null;
        ctrlDragCloneRef.current = null;
        setSelectedDrawing(null);
      } finally {
        isRestoringRef.current = false;
      }
      commitCurrentOverlays();
    }, [commitCurrentOverlays]);

    useImperativeHandle(
      ref,
      () => ({
        deleteSelectedDrawing,
        clearAllDrawings,
        cancelActiveTool: () => {
          cancelPendingOverlay();
          onActiveToolChangeRef.current('cursor');
          setSelectedDrawing(null);
        },
        undo: handleUndo,
        redo: handleRedo,
      }),
      [deleteSelectedDrawing, clearAllDrawings, cancelPendingOverlay, handleUndo, handleRedo]
    );

    // Mount klinecharts v10 instance once
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      registerCustomOverlays();

      const chart = init(el, {
        locale: 'en-US',
        styles: buildChartStyles(display, pricePrecision, symbol),
      });
      if (!chart) return;
      chartRef.current = chart;

      chart.setSymbol({
        ticker: symbol,
        pricePrecision,
        volumePrecision,
      });
      chart.setPeriod(intervalToPeriod(interval));
      chart.overrideYAxis({ paneId: 'candle_pane', name: display.priceScale });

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

      // klinecharts v10 DataLoader API with Binance, OKX, DEX & Yahoo Finance Stocks/ETFs pagination
      chart.setDataLoader({
        getBars: async ({ type, timestamp, symbol: sym, period, callback }) => {
          const reqInterval = periodToInterval(period);
          const isStock = isStockSymbol(sym.ticker);
          const isDex = isDexSymbol(sym.ticker);
          const isOkx = isOkxSymbol(sym.ticker);
          const parsedOkx = isOkx ? parseOkxSymbol(sym.ticker) : null;
          const endpointBase = isStock ? '/api/stocks/klines' : '/api/klines';

          if (type === 'init') {
            setLoadingBars(true);
            setLoadError(null);

            try {
              const requestUrl =
                isOkx && parsedOkx
                  ? `/api/okx/klines?instId=${encodeURIComponent(parsedOkx.instId)}&bar=${encodeURIComponent(intervalToOkxBar(reqInterval))}`
                  : `${endpointBase}?symbol=${encodeURIComponent(sym.ticker)}&interval=${encodeURIComponent(reqInterval)}`;

              const response = await fetch(requestUrl);
              const data = (await response.json()) as {
                bars?: OhlcBar[];
                pricePrecision?: number;
                volumePrecision?: number;
                hasMore?: boolean;
                error?: string;
              };

              if (!response.ok || !Array.isArray(data.bars)) {
                throw new Error(data.error || `HTTP ${response.status}`);
              }

              if (typeof data.pricePrecision === 'number') {
                onResolvedPrecisionRef.current?.(
                  sym.ticker,
                  data.pricePrecision,
                  typeof data.volumePrecision === 'number' ? data.volumePrecision : 2
                );
              }

              const bars = data.bars;
              setBarCount(bars.length);
              const last = bars.length > 0 ? bars[bars.length - 1] : null;
              if (last) onLatestBarRef.current?.(last);

              const canPaginateLeft =
                isStock || isOkx
                  ? Boolean(data.hasMore)
                  : bars.length >= (isDex ? 50 : BINANCE_PAGE_LIMIT);

              callback(bars, {
                forward: canPaginateLeft,
                backward: false,
              });
              setLoadingBars(false);

              // Restore drawings after data is loaded so timestamps map cleanly across timeframes
              window.requestAnimationFrame(() => {
                renderOverlaysFromSnapshot(savedDrawingsRef.current);
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Unable to load candles.';
              setLoadError(msg);
              setLoadingBars(false);
              callback([], { forward: false, backward: false });
            }
            return;
          }

          if (type === 'forward') {
            if (timestamp === null || !Number.isFinite(timestamp)) {
              callback([], { forward: false, backward: false });
              return;
            }

            setLoadingOlderBars(true);
            try {
              const requestUrl =
                isOkx && parsedOkx
                  ? `/api/okx/klines?instId=${encodeURIComponent(parsedOkx.instId)}&bar=${encodeURIComponent(intervalToOkxBar(reqInterval))}&after=${Math.trunc(timestamp)}`
                  : `${endpointBase}?symbol=${encodeURIComponent(sym.ticker)}&interval=${encodeURIComponent(reqInterval)}&endTime=${Math.trunc(timestamp) - 1}`;

              const response = await fetch(requestUrl);
              const data = (await response.json()) as {
                bars?: OhlcBar[];
                hasMore?: boolean;
                error?: string;
              };

              if (!response.ok || !Array.isArray(data.bars)) {
                throw new Error(data.error || `HTTP ${response.status}`);
              }

              const rawCount = data.bars.length;
              const olderBars = dedupeOlderBars(data.bars, timestamp);
              if (olderBars.length > 0) {
                setBarCount((prev) => prev + olderBars.length);
              }
              const hasMoreOlder =
                isStock || isOkx
                  ? Boolean(data.hasMore && olderBars.length > 0)
                  : rawCount >= (isDex ? 50 : BINANCE_PAGE_LIMIT) && olderBars.length > 0;
              callback(olderBars, {
                forward: hasMoreOlder,
                backward: false,
              });
            } catch (err) {
              console.error('Failed to load older klines:', err);
              callback([], { forward: false, backward: false });
            } finally {
              setLoadingOlderBars(false);
            }
            return;
          }

          callback([], { forward: false, backward: false });
        },
        subscribeBar: ({ symbol: sym, period, callback }) => {
          stopDexPoll();
          stopStockPoll();
          const reqInterval = periodToInterval(period);

          if (isStockSymbol(sym.ticker)) {
            const pollLiveStockBar = async () => {
              try {
                const res = await fetch(
                  `/api/stocks/quotes?symbols=${encodeURIComponent(sym.ticker)}`
                );
                if (!res.ok) return;
                const payload = (await res.json()) as {
                  quotes?: Record<string, { price?: number }>;
                };
                const livePrice = payload.quotes?.[sym.ticker]?.price;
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
                onLatestBarRef.current?.(updated);
              } catch {
                // Ignore transient stock quote polling errors
              }
            };
            stockPollTimerRef.current = window.setInterval(pollLiveStockBar, 30000);
            return;
          }

          if (isDexSymbol(sym.ticker)) {
            const pollLiveDexBar = async () => {
              try {
                const res = await fetch(
                  `/api/dex/quotes?symbols=${encodeURIComponent(sym.ticker)}`
                );
                if (!res.ok) return;
                const payload = (await res.json()) as {
                  quotes?: Record<string, { price?: number }>;
                };
                const livePrice = payload.quotes?.[sym.ticker]?.price;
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
                onLatestBarRef.current?.(updated);
              } catch {
                // Ignore transient polling errors
              }
            };
            dexPollTimerRef.current = window.setInterval(pollLiveDexBar, 6000);
            return;
          }

          if (isOkxSymbol(sym.ticker)) {
            okxWs.subscribeKline(sym.ticker, reqInterval, (bar) => {
              callback(bar);
              onLatestBarRef.current?.(bar);
            });
            return;
          }

          binanceWs.subscribeKline(sym.ticker, reqInterval, (bar) => {
            callback(bar);
            onLatestBarRef.current?.(bar);
          });
        },
        unsubscribeBar: ({ symbol: sym, period }) => {
          stopDexPoll();
          stopStockPoll();
          if (isDexSymbol(sym.ticker) || isStockSymbol(sym.ticker)) return;
          const reqInterval = periodToInterval(period);
          if (isOkxSymbol(sym.ticker)) {
            okxWs.unsubscribeKline(sym.ticker, reqInterval);
            return;
          }
          binanceWs.unsubscribeKline(sym.ticker, reqInterval);
        },
      });

      const observer = new ResizeObserver(() => {
        chart.resize();
      });
      observer.observe(el);

      return () => {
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

      if (symbolChanged) {
        cancelPendingOverlay();
        clearTemporaryMeasure();
        ctrlDragCloneRef.current = null;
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
      if (intervalChanged) {
        cancelPendingOverlay();
        clearTemporaryMeasure();
        chart.setPeriod(intervalToPeriod(interval));
      }
    }, [
      symbol,
      interval,
      pricePrecision,
      volumePrecision,
      cancelPendingOverlay,
      clearTemporaryMeasure,
      notifyHistoryState,
    ]);

    // Restore drawings if externally updated (live onSnapshot remote update, merge, or JSON import)
    const lastAppliedRevisionRef = useRef(drawingsRevision);
    useEffect(() => {
      if (lastAppliedRevisionRef.current !== drawingsRevision) {
        lastAppliedRevisionRef.current = drawingsRevision;
        historyRef.current = reconcileRemoteHistory(historyRef.current, savedDrawings);
        notifyHistoryState();
        renderOverlaysFromSnapshot(savedDrawings, selectedIdRef.current);
      }
    }, [drawingsRevision, savedDrawings, renderOverlaysFromSnapshot, notifyHistoryState]);

    // Update chart display styles (grid, candle type, tooltip symbol & precision)
    useEffect(() => {
      chartRef.current?.setStyles(buildChartStyles(display, pricePrecision, symbol));
    }, [display, pricePrecision, symbol]);

    // Update price-axis scale (Normal vs Logarithmic)
    useEffect(() => {
      chartRef.current?.overrideYAxis({
        paneId: 'candle_pane',
        name: display.priceScale,
      });
    }, [display.priceScale]);

    // Sync indicators declaratively
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      const syncOverlayIndicator = (
        id: string,
        name: string,
        enabled: boolean,
        calcParams: number[],
        shortName?: string
      ) => {
        chart.removeIndicator({ id });
        if (enabled) {
          chart.createIndicator(
            {
              id,
              name,
              shortName: shortName ?? name,
              paneId: 'candle_pane',
              calcParams,
            },
            true
          );
        }
      };

      const syncSubPaneIndicator = (
        id: string,
        paneId: string,
        name: string,
        enabled: boolean,
        calcParams: number[],
        height: number
      ) => {
        chart.removeIndicator({ id });
        if (enabled) {
          chart.createIndicator(
            {
              id,
              name,
              paneId,
              calcParams,
            },
            false
          );
          chart.setPaneOptions({ id: paneId, height, minHeight: 56 });
        }
      };

      syncOverlayIndicator('ind_ema', 'EMA', indicators.ema.enabled, indicators.ema.periods, 'EMA');
      syncOverlayIndicator('ind_sma', 'MA', indicators.sma.enabled, indicators.sma.periods, 'SMA');
      syncOverlayIndicator(
        'ind_boll',
        'BOLL',
        indicators.boll.enabled,
        [indicators.boll.period, indicators.boll.stdDev],
        'BOLL'
      );

      syncSubPaneIndicator('ind_vol', 'pane_vol', 'VOL', indicators.vol.enabled, [5, 10, 20], 88);
      syncSubPaneIndicator(
        'ind_rsi',
        'pane_rsi',
        'RSI',
        indicators.rsi.enabled,
        [indicators.rsi.period],
        104
      );
      syncSubPaneIndicator(
        'ind_macd',
        'pane_macd',
        'MACD',
        indicators.macd.enabled,
        [indicators.macd.fast, indicators.macd.slow, indicators.macd.signal],
        104
      );
    }, [indicators]);

    // Activate drawing overlay when user selects a drawing tool
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      cancelPendingOverlay();

      if (activeTool === 'cursor') return;

      // Starting any new tool clears any lingering temporary measurement
      clearTemporaryMeasure();
      setSelectedDrawing(null);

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
      const extendData =
        activeTool === 'simpleAnnotation'
          ? 'Note'
          : activeTool === 'emojiMarker'
            ? {
                symbol: selectedEmoji,
                fontSize: DEFAULT_EMOJI_FONT_SIZE,
                color: DEFAULT_EMOJI_COLOR,
              }
            : undefined;

      const overlayId = chart.createOverlay({
        name: activeTool,
        groupId: USER_DRAWINGS_GROUP,
        mode: magnetMode,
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
    ]);

    // Handle updates from FloatingDrawingToolbar (color, line style, thickness, lock, note text, emoji size)
    const handleUpdateSelected = useCallback(
      (
        patch: Partial<{
          color: string;
          lineStyle: LineStyleType;
          lineWidth: number;
          lock: boolean;
          extendData: string | EmojiMarkerExtendData;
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

    const isLogScale = display.priceScale === 'logarithm';

    return (
      <main
        className="relative flex flex-1 flex-col overflow-hidden bg-[#131722]"
        data-testid="chart-workspace"
        data-symbol={symbol}
        data-interval={interval}
        data-bar-count={barCount}
        data-drawing-count={savedDrawings.length}
        data-measure-active={measureActive ? 'true' : 'false'}
        data-price-scale={display.priceScale}
      >
        <div className="relative min-h-0 flex-1 bg-[#131722]">
          {/* Floating Drawing Properties Toolbar */}
          {selectedDrawing && (
            <FloatingDrawingToolbar
              drawing={selectedDrawing}
              onUpdate={handleUpdateSelected}
              onClone={handleCloneSelected}
              onDelete={deleteSelectedDrawing}
              onClose={() => setSelectedDrawing(null)}
            />
          )}

          {/* Active Drawing Hint */}
          {activeTool !== 'cursor' && !selectedDrawing && (
            <div className="pointer-events-none absolute bottom-9 left-1/2 z-20 -translate-x-1/2 rounded border border-[#2a2e39] bg-[#131722]/95 px-3 py-1 text-[11px] text-[#d1d4dc]">
              {activeTool === 'emojiMarker'
                ? `Click on chart to place ${selectedEmoji}`
                : activeTool === 'measureTool'
                  ? 'Click start and end points to measure'
                  : 'Click on chart to place drawing'}{' '}
              · Press <span className="font-mono text-white">Esc</span> to cancel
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

          {/* klinecharts Canvas Mount */}
          <div
            ref={containerRef}
            data-testid="klinechart-canvas"
            className="h-full w-full touch-none bg-[#131722]"
          />

          {/* Bottom-Right Log / Normal Price-Axis Scale Toggle */}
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
            onClick={onTogglePriceScale}
            className={`absolute right-1.5 bottom-1 z-20 flex h-5 min-w-[46px] items-center justify-center rounded border px-1.5 font-mono text-[10px] font-semibold tracking-tight transition-colors select-none ${
              isLogScale
                ? 'border-[#2962ff] bg-[#2962ff]/25 text-[#5b8cff] hover:bg-[#2962ff]/35'
                : 'border-[#2a2e39] bg-[#1e222d]/95 text-[#d1d4dc] hover:border-[#3b4150] hover:text-white'
            }`}
          >
            {isLogScale ? 'Log' : 'Normal'}
          </button>
        </div>
      </main>
    );
  }
);
