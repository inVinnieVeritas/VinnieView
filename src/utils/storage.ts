import {
  ALLOWED_INTERVALS,
  BINANCE_SYMBOL_REGEX,
  DEFAULT_WATCHLIST,
  DEX_SYMBOL_REGEX,
  isDexSymbol,
  isOkxSymbol,
  OKX_SYMBOL_REGEX,
  STOCK_SYMBOL_REGEX,
} from './market';
import type {
  CandleStyleType,
  ChartDisplaySettings,
  EmojiMarkerExtendData,
  IndicatorSettings,
  LineStyleType,
  PersistedDrawingToolId,
  PortfolioHolding,
  PriceScaleMode,
  SerializedDrawing,
  SerializedPoint,
  TimeframeInterval,
  WorkspaceBackupPayload,
  WorkspaceState,
} from '../types/trading';
import { sanitizeHoldingsList } from './portfolio';

export const LOCAL_STORAGE_KEY = 'vinnieview_workspace_v1';
export const LEGACY_LOCAL_STORAGE_KEY = 'kryptodesk_workspace_v1';
export const MAX_WATCHLIST_ITEMS = 200;
export const MAX_DRAWINGS_PER_SYMBOL = 500;
export const MAX_NOTE_LENGTH = 200;
export const MAX_EMOJI_SYMBOL_LENGTH = 16;
export const DEFAULT_EMOJI_FONT_SIZE = 24;
export const DEFAULT_EMOJI_COLOR = '#ffffff';

export const MAX_BRUSH_POINTS = 200;

export const ALLOWED_OVERLAY_NAMES = new Set<PersistedDrawingToolId>([
  'horizontalStraightLine',
  'horizontalRayLine',
  'verticalStraightLine',
  'straightLine',
  'priceLine',
  'segment',
  'rayLine',
  'infoLine',
  'crossline',
  'parallelStraightLine',
  'priceChannelLine',
  'fibonacciLine',
  'rectBox',
  'priceRange',
  'brush',
  'simpleAnnotation',
  'emojiMarker',
]);

export const DEFAULT_DRAWING_COLOR = '#2962ff';

const LEGACY_INTERVAL_MAP: Record<string, TimeframeInterval> = {
  '1': '1m',
  '5': '5m',
  '15': '15m',
  '60': '1h',
  '240': '4h',
  '1440': '1d',
  '10080': '1w',
  '43200': '1M',
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
  '1D': '1d',
  '1w': '1w',
  '1W': '1w',
  '1M': '1M',
};

export function migrateLegacySymbol(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmedRaw = raw.trim();
  if (!trimmedRaw) return null;

  // Preserve exact case for canonical on-chain DEX symbols (Base58 Solana pool addresses are case-sensitive)
  if (trimmedRaw.startsWith('DEX:')) {
    return isDexSymbol(trimmedRaw) ? trimmedRaw : null;
  }

  const trimmed = trimmedRaw.toUpperCase();

  // Handle legacy Kraken slash format (e.g. BTC/USD -> BTCUSDT, XBT/USD -> BTCUSDT, BTC/EUR -> BTCEUR)
  if (trimmed.includes('/')) {
    const parts = trimmed.split('/');
    if (parts.length !== 2) return null;
    const base = parts[0] === 'XBT' ? 'BTC' : parts[0];
    const quote = parts[1] === 'USD' ? 'USDT' : parts[1];
    const mapped = `${base}${quote}`;
    return BINANCE_SYMBOL_REGEX.test(mapped) ? mapped : null;
  }

  return isValidSymbol(trimmed) ? trimmed : null;
}

export function migrateLegacyInterval(raw: unknown): TimeframeInterval {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return LEGACY_INTERVAL_MAP[String(Math.trunc(raw))] ?? '1h';
  }
  if (typeof raw === 'string') {
    const mapped = LEGACY_INTERVAL_MAP[raw.trim()];
    if (mapped && ALLOWED_INTERVALS.has(mapped)) return mapped;
  }
  return '1h';
}

export function createDefaultIndicators(): IndicatorSettings {
  return {
    ema: { enabled: true, periods: [20, 50, 200] },
    sma: { enabled: false, periods: [20, 50] },
    boll: { enabled: false, period: 20, stdDev: 2 },
    vwap: { enabled: false },
    vol: { enabled: true },
    rsi: { enabled: false, period: 14 },
    macd: { enabled: false, fast: 12, slow: 26, signal: 9 },
  };
}

export function createDefaultDisplay(): ChartDisplaySettings {
  return {
    showGrid: true,
    candleType: 'candle_solid',
    priceScale: 'normal',
    showWatermark: true,
  };
}

export function createDefaultWorkspace(): WorkspaceState {
  return {
    activeSymbol: 'BTCUSDT',
    activeInterval: '1h',
    watchlist: [...DEFAULT_WATCHLIST],
    indicators: createDefaultIndicators(),
    display: createDefaultDisplay(),
    drawingsBySymbol: {},
    updatedAt: Date.now(),
  };
}

export function symbolToDocKey(symbol: string): string {
  const migrated = migrateLegacySymbol(symbol) ?? symbol;
  if (isDexSymbol(migrated)) {
    return migrated
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 120);
  }
  const normalized = migrated.trim().toUpperCase();
  const prefixed = normalized.startsWith('^') ? `IDX_${normalized.slice(1)}` : normalized;
  return prefixed
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function isValidSymbol(symbol: unknown): symbol is string {
  if (typeof symbol !== 'string') return false;
  if (symbol.startsWith('DEX:')) {
    return symbol.length <= 110 && DEX_SYMBOL_REGEX.test(symbol);
  }
  if (symbol.startsWith('OKX:')) {
    return symbol.length <= 40 && isOkxSymbol(symbol) && OKX_SYMBOL_REGEX.test(symbol);
  }
  if (symbol.length >= 4 && symbol.length <= 24 && BINANCE_SYMBOL_REGEX.test(symbol)) {
    return true;
  }
  return symbol.length >= 1 && symbol.length <= 20 && STOCK_SYMBOL_REGEX.test(symbol);
}

export function sanitizePeriods(periods: unknown, fallback: number[]): number[] {
  if (!Array.isArray(periods)) return [...fallback];
  const cleaned = periods
    .map((n) => Math.trunc(Number(n)))
    .filter((n) => Number.isFinite(n) && n >= 2 && n <= 500);
  const unique = Array.from(new Set(cleaned)).slice(0, 6);
  return unique.length > 0 ? unique : [...fallback];
}

export function sanitizeEmojiExtendData(raw: unknown): EmojiMarkerExtendData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const symbol =
    typeof obj.symbol === 'string' ? obj.symbol.trim().slice(0, MAX_EMOJI_SYMBOL_LENGTH) : '';
  if (!symbol) return null;

  const rawSize = Number(obj.fontSize);
  const fontSize = Number.isFinite(rawSize)
    ? Math.max(12, Math.min(64, Math.round(rawSize)))
    : DEFAULT_EMOJI_FONT_SIZE;

  const color =
    typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color)
      ? obj.color
      : DEFAULT_EMOJI_COLOR;

  return { symbol, fontSize, color };
}

export function sanitizeDrawing(raw: unknown): SerializedDrawing | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const name = obj.name as PersistedDrawingToolId;
  if (typeof name !== 'string' || !ALLOWED_OVERLAY_NAMES.has(name)) return null;

  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0 && obj.id.length <= 100
      ? obj.id.trim()
      : `drw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const maxPoints = name === 'brush' ? MAX_BRUSH_POINTS : 10;
  if (!Array.isArray(obj.points) || obj.points.length === 0) {
    return null;
  }
  if (name !== 'brush' && obj.points.length > maxPoints) {
    return null;
  }

  const rawPoints: SerializedPoint[] = [];
  for (const pt of obj.points) {
    if (!pt || typeof pt !== 'object') continue;
    const p = pt as Record<string, unknown>;
    const cleanPt: SerializedPoint = {};
    if (typeof p.timestamp === 'number' && Number.isFinite(p.timestamp)) {
      cleanPt.timestamp = Math.trunc(p.timestamp);
    }
    if (typeof p.value === 'number' && Number.isFinite(p.value)) {
      cleanPt.value = p.value;
    }
    if (typeof p.dataIndex === 'number' && Number.isFinite(p.dataIndex)) {
      cleanPt.dataIndex = Math.trunc(p.dataIndex);
    }
    if (cleanPt.timestamp !== undefined || cleanPt.value !== undefined) {
      rawPoints.push(cleanPt);
    }
  }

  if (rawPoints.length === 0) return null;

  let points = rawPoints;
  if (name === 'brush' && rawPoints.length > MAX_BRUSH_POINTS) {
    const sampled: SerializedPoint[] = [];
    const lastIndex = rawPoints.length - 1;
    for (let i = 0; i < MAX_BRUSH_POINTS; i++) {
      const idx = Math.round((i * lastIndex) / (MAX_BRUSH_POINTS - 1));
      sampled.push(rawPoints[idx]);
    }
    points = sampled;
  }

  const rawStyles = (obj.styles && typeof obj.styles === 'object' ? obj.styles : {}) as Record<
    string,
    unknown
  >;
  const color =
    typeof rawStyles.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawStyles.color)
      ? rawStyles.color
      : DEFAULT_DRAWING_COLOR;
  const lineStyle: LineStyleType =
    rawStyles.lineStyle === 'dashed'
      ? 'dashed'
      : rawStyles.lineStyle === 'dotted'
        ? 'dotted'
        : 'solid';
  const rawWidth = Number(rawStyles.lineWidth);
  const lineWidth = Number.isFinite(rawWidth) ? Math.max(1, Math.min(4, Math.round(rawWidth))) : 2;

  const lock = Boolean(obj.lock);

  if (name === 'emojiMarker') {
    const emojiData = sanitizeEmojiExtendData(obj.extendData);
    if (!emojiData) return null;
    return {
      id,
      name,
      points,
      styles: { color, lineStyle, lineWidth },
      lock,
      extendData: emojiData,
    };
  }

  const extendData =
    typeof obj.extendData === 'string' ? obj.extendData.slice(0, MAX_NOTE_LENGTH) : undefined;

  const result: SerializedDrawing = {
    id,
    name,
    points,
    styles: { color, lineStyle, lineWidth },
    lock,
  };

  if (extendData !== undefined) {
    result.extendData = extendData;
  }

  return result;
}

export function sanitizeIndicators(raw: unknown): IndicatorSettings {
  const defaults = createDefaultIndicators();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, Record<string, unknown> | undefined>;

  return {
    ema: {
      enabled: typeof obj.ema?.enabled === 'boolean' ? obj.ema.enabled : defaults.ema.enabled,
      periods: sanitizePeriods(obj.ema?.periods, defaults.ema.periods),
    },
    sma: {
      enabled: typeof obj.sma?.enabled === 'boolean' ? obj.sma.enabled : defaults.sma.enabled,
      periods: sanitizePeriods(obj.sma?.periods, defaults.sma.periods),
    },
    boll: {
      enabled: typeof obj.boll?.enabled === 'boolean' ? obj.boll.enabled : defaults.boll.enabled,
      period:
        typeof obj.boll?.period === 'number' && obj.boll.period >= 2 && obj.boll.period <= 200
          ? Math.trunc(obj.boll.period)
          : defaults.boll.period,
      stdDev:
        typeof obj.boll?.stdDev === 'number' && obj.boll.stdDev >= 1 && obj.boll.stdDev <= 5
          ? Number(obj.boll.stdDev)
          : defaults.boll.stdDev,
    },
    vwap: {
      enabled: typeof obj.vwap?.enabled === 'boolean' ? obj.vwap.enabled : defaults.vwap.enabled,
    },
    vol: {
      enabled: typeof obj.vol?.enabled === 'boolean' ? obj.vol.enabled : defaults.vol.enabled,
    },
    rsi: {
      enabled: typeof obj.rsi?.enabled === 'boolean' ? obj.rsi.enabled : defaults.rsi.enabled,
      period:
        typeof obj.rsi?.period === 'number' && obj.rsi.period >= 2 && obj.rsi.period <= 100
          ? Math.trunc(obj.rsi.period)
          : defaults.rsi.period,
    },
    macd: {
      enabled: typeof obj.macd?.enabled === 'boolean' ? obj.macd.enabled : defaults.macd.enabled,
      fast:
        typeof obj.macd?.fast === 'number' && obj.macd.fast >= 2 && obj.macd.fast <= 100
          ? Math.trunc(obj.macd.fast)
          : defaults.macd.fast,
      slow:
        typeof obj.macd?.slow === 'number' && obj.macd.slow >= 3 && obj.macd.slow <= 200
          ? Math.trunc(obj.macd.slow)
          : defaults.macd.slow,
      signal:
        typeof obj.macd?.signal === 'number' && obj.macd.signal >= 2 && obj.macd.signal <= 100
          ? Math.trunc(obj.macd.signal)
          : defaults.macd.signal,
    },
  };
}

export function sanitizeDisplay(raw: unknown): ChartDisplaySettings {
  const defaults = createDefaultDisplay();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;
  const allowedCandles = new Set<CandleStyleType>(['candle_solid', 'candle_stroke', 'area']);
  const candleType =
    typeof obj.candleType === 'string' && allowedCandles.has(obj.candleType as CandleStyleType)
      ? (obj.candleType as CandleStyleType)
      : defaults.candleType;
  const priceScale: PriceScaleMode = obj.priceScale === 'logarithm' ? 'logarithm' : 'normal';
  return {
    showGrid: typeof obj.showGrid === 'boolean' ? obj.showGrid : defaults.showGrid,
    candleType,
    priceScale,
    showWatermark:
      typeof obj.showWatermark === 'boolean' ? obj.showWatermark : defaults.showWatermark,
  };
}

export function sanitizeWatchlist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_WATCHLIST];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of raw) {
    const migrated = migrateLegacySymbol(item);
    if (!migrated) continue;
    if (seen.has(migrated)) continue;
    seen.add(migrated);
    cleaned.push(migrated);
    if (cleaned.length >= MAX_WATCHLIST_ITEMS) break;
  }
  return cleaned;
}

export function sanitizeWorkspace(raw: unknown): WorkspaceState {
  const defaults = createDefaultWorkspace();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  const activeSymbol = migrateLegacySymbol(obj.activeSymbol) ?? defaults.activeSymbol;
  const activeInterval = migrateLegacyInterval(obj.activeInterval);

  const watchlist = Array.isArray(obj.watchlist)
    ? sanitizeWatchlist(obj.watchlist)
    : defaults.watchlist;

  const drawingsBySymbol: Record<string, SerializedDrawing[]> = {};
  if (obj.drawingsBySymbol && typeof obj.drawingsBySymbol === 'object') {
    for (const [rawSym, list] of Object.entries(obj.drawingsBySymbol as Record<string, unknown>)) {
      const sym = migrateLegacySymbol(rawSym);
      if (!sym || !Array.isArray(list)) continue;
      const existingList = drawingsBySymbol[sym] ?? [];
      const seenIds = new Set(existingList.map((d) => d.id));
      for (const item of list) {
        const clean = sanitizeDrawing(item);
        if (clean && !seenIds.has(clean.id)) {
          seenIds.add(clean.id);
          existingList.push(clean);
        }
        if (existingList.length >= MAX_DRAWINGS_PER_SYMBOL) break;
      }
      if (existingList.length > 0) {
        drawingsBySymbol[sym] = existingList;
      }
    }
  }

  return {
    activeSymbol,
    activeInterval,
    watchlist,
    indicators: sanitizeIndicators(obj.indicators),
    display: sanitizeDisplay(obj.display),
    drawingsBySymbol,
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : Date.now(),
  };
}

export function areDrawingsEqual(a: SerializedDrawing[], b: SerializedDrawing[]): boolean {
  if (a.length !== b.length) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function buildWorkspaceBackup(
  workspace: WorkspaceState,
  portfolio: PortfolioHolding[] = []
): WorkspaceBackupPayload {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    app: 'VinnieView',
    workspace: sanitizeWorkspace(workspace),
    portfolio: sanitizeHoldingsList(portfolio),
  };
}

export function validateWorkspaceBackup(
  jsonText: string
):
  | { ok: true; workspace: WorkspaceState; portfolio?: PortfolioHolding[] }
  | { ok: false; error: string } {
  if (!jsonText || !jsonText.trim()) {
    return { ok: false, error: 'Backup file is empty.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      ok: false,
      error: 'Invalid JSON syntax. Please select a valid VinnieView backup file.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }

  const obj = parsed as Record<string, unknown>;
  const candidate = obj.workspace && typeof obj.workspace === 'object' ? obj.workspace : parsed;
  const candObj = candidate as Record<string, unknown>;

  const hasKnownKeys =
    Array.isArray(candObj.watchlist) ||
    (candObj.drawingsBySymbol && typeof candObj.drawingsBySymbol === 'object') ||
    (candObj.indicators && typeof candObj.indicators === 'object') ||
    Array.isArray(obj.portfolio);

  if (!hasKnownKeys) {
    return {
      ok: false,
      error:
        'Unrecognized backup format. Expected watchlist, indicators, drawingsBySymbol, or portfolio.',
    };
  }

  const portfolio = Array.isArray(obj.portfolio)
    ? sanitizeHoldingsList(obj.portfolio)
    : undefined;

  return { ok: true, workspace: sanitizeWorkspace(candidate), portfolio };
}

export function mergeWorkspaces(cloud: WorkspaceState, local: WorkspaceState): WorkspaceState {
  const mergedWatchlist = Array.from(new Set([...cloud.watchlist, ...local.watchlist])).slice(
    0,
    MAX_WATCHLIST_ITEMS
  );

  const mergedDrawings: Record<string, SerializedDrawing[]> = {};
  const allSymbols = new Set([
    ...Object.keys(cloud.drawingsBySymbol),
    ...Object.keys(local.drawingsBySymbol),
  ]);

  for (const sym of allSymbols) {
    const cloudList = cloud.drawingsBySymbol[sym] ?? [];
    const localList = local.drawingsBySymbol[sym] ?? [];
    const byId = new Map<string, SerializedDrawing>();
    for (const d of cloudList) byId.set(d.id, d);
    for (const d of localList) {
      if (!byId.has(d.id)) {
        byId.set(d.id, d);
      }
    }
    const combined = Array.from(byId.values()).slice(0, MAX_DRAWINGS_PER_SYMBOL);
    if (combined.length > 0) {
      mergedDrawings[sym] = combined;
    }
  }

  return {
    activeSymbol: cloud.activeSymbol || local.activeSymbol,
    activeInterval: cloud.activeInterval || local.activeInterval,
    watchlist: mergedWatchlist,
    indicators: cloud.updatedAt >= local.updatedAt ? cloud.indicators : local.indicators,
    display: cloud.updatedAt >= local.updatedAt ? cloud.display : local.display,
    drawingsBySymbol: mergedDrawings,
    updatedAt: Date.now(),
  };
}

export function hasLocalCustomizations(local: WorkspaceState): boolean {
  const totalDrawings = Object.values(local.drawingsBySymbol).reduce(
    (sum, list) => sum + list.length,
    0
  );
  if (totalDrawings > 0) return true;
  if (local.display.priceScale !== 'normal') return true;
  if (local.watchlist.length !== DEFAULT_WATCHLIST.length) return true;
  return local.watchlist.some((sym, i) => sym !== DEFAULT_WATCHLIST[i]);
}

export function loadLocalWorkspace(): WorkspaceState {
  try {
    const raw =
      window.localStorage.getItem(LOCAL_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (!raw) return createDefaultWorkspace();
    return sanitizeWorkspace(JSON.parse(raw));
  } catch {
    return createDefaultWorkspace();
  }
}

export function saveLocalWorkspace(workspace: WorkspaceState): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage quota errors cleanly
  }
}
