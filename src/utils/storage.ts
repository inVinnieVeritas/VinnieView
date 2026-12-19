import {
  ALLOWED_INTERVALS,
  BINANCE_SYMBOL_REGEX,
  DEFAULT_WATCHLIST,
  DEX_SYMBOL_REGEX,
  isDexSymbol,
  isKrakenSymbol,
  isKucoinSymbol,
  isOkxSymbol,
  isStockSymbol,
  KRAKEN_SYMBOL_REGEX,
  KUCOIN_SYMBOL_REGEX,
  normalizeBinanceSymbol,
  OKX_SYMBOL_REGEX,
  STOCK_SYMBOL_REGEX,
  TRADINGVIEW_FUTURES_REGEX,
  YAHOO_FUTURES_REGEX,
} from './market';
import type {
  BollIndicatorConfig,
  CandleStyleType,
  ChartDisplaySettings,
  CompareOverlayItem,
  DisplayRowDensity,
  EmojiMarkerExtendData,
  GifMarkerExtendData,
  GiphyMediaType,
  IndicatorFontFamily,
  IndicatorFontWeight,
  IndicatorLegendTypography,
  IndicatorLineStyle,
  IndicatorSettings,
  LineStyleType,
  MacdIndicatorConfig,
  MovingAverageIndicatorConfig,
  PersistedDrawingToolId,
  PortfolioHolding,
  PriceScaleMode,
  RsiIndicatorConfig,
  SerializedDrawing,
  SerializedPoint,
  TimeframeInterval,
  VolIndicatorConfig,
  VwapIndicatorConfig,
  WatchlistCollapsedSections,
  WatchlistFlagColor,
  WatchlistFlagValue,
  WatchlistSectionKey,
  WorkspaceBackupPayload,
  WorkspaceState,
} from '../types/trading';
import { LOCAL_PORTFOLIO_KEY, sanitizeHoldingsList } from './portfolio';
import { sanitizeMarketBriefSettings } from './marketBrief';
import {
  COMPARE_OVERLAY_COLORS,
  isRatioSymbol,
  MAX_COMPARE_OVERLAYS,
  parseRatioSymbol,
} from './ratio';

export const LOCAL_STORAGE_KEY = 'vinnieview_workspace_v1';
export const LEGACY_LOCAL_STORAGE_KEY = 'kryptodesk_workspace_v1';
export const LOCAL_WATCHLIST_BACKUP_KEY = 'vinnieview_watchlist_backup_v1';
export const LOCAL_MERGE_DISMISSED_KEY = 'vinnieview_merge_dismissed';
export const LOCAL_COMPARE_OVERLAYS_KEY = 'vinnieview_compare_overlays_v1';
export const MAX_WATCHLIST_ITEMS = 200;
export const MAX_DRAWINGS_PER_SYMBOL = 500;
export const MAX_NOTE_LENGTH = 200;
export const MAX_EMOJI_SYMBOL_LENGTH = 16;
export const MIN_EMOJI_FONT_SIZE = 16;
export const MAX_EMOJI_FONT_SIZE = 240;
export const DEFAULT_EMOJI_FONT_SIZE = 24;
export const DEFAULT_NEW_EMOJI_FONT_SIZE = 36;
export const DEFAULT_EMOJI_COLOR = '#ffffff';
export const DEFAULT_EMOJI_OPACITY = 1;
export const DEFAULT_GIF_WIDTH = 120;
export const MIN_GIF_WIDTH = 40;
export const MAX_GIF_WIDTH = 420;
export const DEFAULT_GIF_OPACITY = 1;
export const MIN_STICKER_OPACITY = 0.15;
export const GIF_OPACITY_PRESETS = [1, 0.75, 0.5, 0.25] as const;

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
  'gifMarker',
]);

export const DEFAULT_DRAWING_COLOR = '#2962ff';

export const DEFAULT_EMA_COLORS = [
  '#f59e0b', // Amber
  '#2962ff', // Blue
  '#a855f7', // Purple
  '#06b6d4', // Cyan
  '#ec4899', // Pink
  '#84cc16', // Lime
] as const;

export const DEFAULT_SMA_COLORS = [
  '#38bdf8', // Sky
  '#ec4899', // Pink
  '#84cc16', // Lime
  '#f97316', // Orange
  '#14b8a6', // Teal
  '#e879f9', // Fuchsia
] as const;

export const TRADINGVIEW_MA_SWATCHES = [
  '#f59e0b',
  '#2962ff',
  '#a855f7',
  '#38bdf8',
  '#ec4899',
  '#089981',
  '#f23645',
  '#84cc16',
  '#f97316',
  '#ffffff',
] as const;

export const DEFAULT_MA_LINE_WIDTH = 2;

export const DEFAULT_MA_LINE_STYLE: LineStyleType = 'solid';

export const INDICATOR_FONT_SIZES = [10, 11, 12, 13, 14] as const;

export const DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY: IndicatorLegendTypography = {
  fontSize: 11,
  fontWeight: 'normal',
  fontFamily: 'mono',
};

export interface ResolvedBollStyle {
  upper: IndicatorLineStyle;
  basis: IndicatorLineStyle;
  lower: IndicatorLineStyle;
  showFill: boolean;
  fillColor: string;
  fillOpacity: number;
}

export interface ResolvedVwapStyle {
  line: IndicatorLineStyle;
}

export interface ResolvedVolStyle {
  upColor: string;
  downColor: string;
  showMa: boolean;
  maPeriod: number;
  maLine: IndicatorLineStyle;
}

export interface ResolvedRsiStyle {
  line: IndicatorLineStyle;
  showBands: boolean;
  bandColor: string;
  bandOpacity: number;
}

export interface ResolvedMacdStyle {
  macdLine: IndicatorLineStyle;
  signalLine: IndicatorLineStyle;
  histUpColor: string;
  histDownColor: string;
}

export const DEFAULT_BOLL_STYLE: ResolvedBollStyle = {
  upper: { color: '#26a69a', lineWidth: 2, lineStyle: 'solid' },
  basis: { color: '#f59e0b', lineWidth: 2, lineStyle: 'dashed' },
  lower: { color: '#26a69a', lineWidth: 2, lineStyle: 'solid' },
  showFill: true,
  fillColor: '#26a69a',
  fillOpacity: 12,
};

export const DEFAULT_VWAP_STYLE: ResolvedVwapStyle = {
  line: { color: '#06b6d4', lineWidth: 2, lineStyle: 'solid' },
};

export const DEFAULT_VOL_STYLE: ResolvedVolStyle = {
  upColor: '#089981',
  downColor: '#f23645',
  showMa: false,
  maPeriod: 20,
  maLine: { color: '#f59e0b', lineWidth: 1, lineStyle: 'solid' },
};

export const DEFAULT_RSI_STYLE: ResolvedRsiStyle = {
  line: { color: '#a855f7', lineWidth: 2, lineStyle: 'solid' },
  showBands: true,
  bandColor: '#a855f7',
  bandOpacity: 8,
};

export const DEFAULT_MACD_STYLE: ResolvedMacdStyle = {
  macdLine: { color: '#2962ff', lineWidth: 2, lineStyle: 'solid' },
  signalLine: { color: '#f59e0b', lineWidth: 2, lineStyle: 'solid' },
  histUpColor: '#26a69a',
  histDownColor: '#f23645',
};

export function getIndicatorFontFamilyCss(family: IndicatorFontFamily): string {
  switch (family) {
    case 'sans':
      return 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    case 'inter':
      return '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    case 'mono':
    default:
      return '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
  }
}

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export function hexToRgba(hex: string, alpha: number): string {
  const safeAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  if (!HEX_COLOR_REGEX.test(hex)) {
    return `rgba(41, 98, 255, ${safeAlpha})`;
  }
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}

export const WATCHLIST_FLAG_COLORS: readonly WatchlistFlagColor[] = [
  'red',
  'blue',
  'green',
  'amber',
] as const;

export const WATCHLIST_FLAG_CYCLE: readonly WatchlistFlagValue[] = [
  null,
  'red',
  'blue',
  'green',
  'amber',
] as const;

const WATCHLIST_FLAG_COLOR_SET = new Set<string>(WATCHLIST_FLAG_COLORS);

export function isWatchlistFlagColor(value: unknown): value is WatchlistFlagColor {
  return typeof value === 'string' && WATCHLIST_FLAG_COLOR_SET.has(value);
}

export function nextWatchlistFlagColor(
  current?: WatchlistFlagValue
): WatchlistFlagValue {
  const normalized: WatchlistFlagValue =
    current !== undefined && current !== null && isWatchlistFlagColor(current)
      ? current
      : null;
  const idx = WATCHLIST_FLAG_CYCLE.indexOf(normalized);
  if (idx < 0) return 'red';
  return WATCHLIST_FLAG_CYCLE[(idx + 1) % WATCHLIST_FLAG_CYCLE.length];
}

export function getWatchlistSectionKey(symbol: string): WatchlistSectionKey {
  if (isRatioSymbol(symbol)) return 'ratios';
  if (isStockSymbol(symbol)) return 'stocks';
  return 'crypto';
}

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

  // Canonical Ratio symbols (e.g. RATIO:BTCUSDT/NVDA, RATIO:DEX:solana:.../NVDA)
  if (trimmedRaw.toUpperCase().startsWith('RATIO:')) {
    const parsedRatio = parseRatioSymbol(
      `RATIO:${trimmedRaw.slice(6)}`
    );
    return parsedRatio ? parsedRatio.canonical : null;
  }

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

/**
 * Normalizes any user-selected or typed symbol (Binance slash pairs like HYPE/USDT,
 * OKX pairs, DEX pool IDs, stocks, ETFs like SPY, or continuous futures like ES1!)
 * into its canonical persisted form.
 */
export function normalizeWatchlistSymbol(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const binance = normalizeBinanceSymbol(raw);
  if (binance) return binance;
  return migrateLegacySymbol(raw);
}

export interface PendingWatchlistMutations {
  adds: ReadonlySet<string>;
  removals: ReadonlySet<string>;
}

export interface AppendWatchlistResult {
  watchlist: string[];
  addedSymbol: string | null;
  changed: boolean;
}

/**
 * Immutably appends a single normalized symbol to the current watchlist array
 * (deduplicated by canonical symbol) without mutating the input array or
 * dropping/replacing any existing watchlist items.
 */
export function appendWatchlistSymbol(
  watchlist: readonly string[],
  symbol: string
): AppendWatchlistResult {
  const safePrev: string[] = [];
  const existingNormalized = new Set<string>();

  if (Array.isArray(watchlist)) {
    for (const entry of watchlist) {
      if (typeof entry !== 'string') continue;
      const trimmed = entry.trim();
      if (!trimmed) continue;
      let key = trimmed.toUpperCase();
      try {
        key = normalizeWatchlistSymbol(trimmed) ?? key;
      } catch {
        // Keep trimmed uppercase key if normalization fails
      }
      if (existingNormalized.has(key)) continue;
      existingNormalized.add(key);
      safePrev.push(entry);
      if (safePrev.length >= MAX_WATCHLIST_ITEMS) break;
    }
  }

  let normalized: string | null = null;
  try {
    normalized = normalizeWatchlistSymbol(symbol);
  } catch {
    normalized = null;
  }
  if (!normalized) {
    return { watchlist: safePrev, addedSymbol: null, changed: false };
  }

  if (existingNormalized.has(normalized) || safePrev.length >= MAX_WATCHLIST_ITEMS) {
    return { watchlist: safePrev, addedSymbol: normalized, changed: false };
  }

  return {
    watchlist: [...safePrev, normalized],
    addedSymbol: normalized,
    changed: true,
  };
}

/**
 * Safely removes only the single requested symbol from a watchlist array (matching
 * raw, trimmed, uppercase, or normalized equivalents) without affecting any other
 * entries or throwing on malformed elements.
 */
export function removeWatchlistSymbol(
  watchlist: readonly string[],
  symbol: string
): string[] {
  if (!Array.isArray(watchlist)) return [];
  const rawStr = typeof symbol === 'string' ? symbol : '';
  const trimmed = rawStr.trim();
  if (!trimmed) return [...watchlist];

  const matchSet = new Set<string>([rawStr, trimmed, trimmed.toUpperCase()]);
  try {
    const normalized = normalizeWatchlistSymbol(trimmed);
    if (normalized) matchSet.add(normalized);
  } catch {
    // Keep raw/trimmed matching even if normalization throws
  }

  return watchlist.filter((entry) => {
    if (typeof entry !== 'string') return false;
    if (matchSet.has(entry) || matchSet.has(entry.trim()) || matchSet.has(entry.trim().toUpperCase())) {
      return false;
    }
    try {
      const normalizedEntry = normalizeWatchlistSymbol(entry);
      if (normalizedEntry && matchSet.has(normalizedEntry)) {
        return false;
      }
    } catch {
      // Keep entry intact if normalization fails
    }
    return true;
  });
}

function collectSurvivingLocalWatchlist(
  currentLocalWatchlist: readonly string[] | undefined,
  removals: ReadonlySet<string>
): string[] {
  if (!Array.isArray(currentLocalWatchlist) || currentLocalWatchlist.length === 0) return [];
  const surviving: string[] = [];
  const seen = new Set<string>();
  for (const rawSym of currentLocalWatchlist) {
    if (typeof rawSym !== 'string') continue;
    const trimmed = rawSym.trim();
    if (!trimmed) continue;
    let normalized = trimmed;
    try {
      normalized = normalizeWatchlistSymbol(trimmed) ?? trimmed;
    } catch {
      normalized = trimmed;
    }
    if (removals.has(rawSym) || removals.has(trimmed) || removals.has(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    surviving.push(normalized);
    if (surviving.length >= MAX_WATCHLIST_ITEMS) break;
  }
  return surviving;
}

/**
 * Reconciles an incoming Firestore watchlist snapshot against unconfirmed local
 * additions/removals so stale snapshots, partial refreshes, or failed-write
 * rollbacks never silently drop valid Watchlist symbols, collapse the list to a
 * single added item, or wipe a non-empty list to 0.
 */
export function reconcileRemoteWatchlist(
  remoteWatchlist: readonly string[],
  pending: PendingWatchlistMutations,
  currentLocalWatchlist?: readonly string[]
): string[] {
  const seen = new Set<string>();
  const remoteCleaned: string[] = [];

  if (Array.isArray(remoteWatchlist)) {
    for (const rawSym of remoteWatchlist) {
      let sym: string | null = null;
      try {
        sym = typeof rawSym === 'string' ? (normalizeWatchlistSymbol(rawSym) ?? rawSym.trim()) : null;
      } catch {
        sym = null;
      }
      if (!sym || pending.removals.has(sym) || seen.has(sym)) continue;
      seen.add(sym);
      remoteCleaned.push(sym);
      if (remoteCleaned.length >= MAX_WATCHLIST_ITEMS) break;
    }
  }

  // Guard against empty remote snapshots wiping or collapsing a non-empty local watchlist
  // (including when a single pending add is in flight, which would otherwise turn the
  // watchlist into a 1-item array containing only the newly added symbol).
  const baseList: string[] =
    remoteCleaned.length > 0
      ? remoteCleaned
      : collectSurvivingLocalWatchlist(currentLocalWatchlist, pending.removals);

  const result: string[] = [];
  const finalSeen = new Set<string>();
  for (const sym of baseList) {
    if (pending.removals.has(sym) || finalSeen.has(sym)) continue;
    finalSeen.add(sym);
    result.push(sym);
    if (result.length >= MAX_WATCHLIST_ITEMS) return result;
  }

  for (const added of pending.adds) {
    if (pending.removals.has(added) || finalSeen.has(added)) continue;
    finalSeen.add(added);
    result.push(added);
    if (result.length >= MAX_WATCHLIST_ITEMS) break;
  }

  return result;
}

export interface BootstrappedCloudMergeResult {
  workspace: WorkspaceState;
  shouldSyncCloudWatchlist: boolean;
}

/**
 * Safely merges a freshly loaded cloud workspace during auth bootstrap with any
 * non-empty local watchlist or in-flight local edits so an empty/stale cloud
 * document never wipes local tickers already loaded in state or localStorage.
 */
export function mergeBootstrappedCloudWorkspace(
  cloudWorkspace: WorkspaceState,
  currentLocalWorkspace: WorkspaceState,
  pending: PendingWatchlistMutations = { adds: new Set(), removals: new Set() }
): BootstrappedCloudMergeResult {
  const cloudWatchlist = Array.isArray(cloudWorkspace.watchlist)
    ? sanitizeWatchlist(cloudWorkspace.watchlist)
    : [];
  const localSurviving = collectSurvivingLocalWatchlist(
    currentLocalWorkspace.watchlist,
    pending.removals
  );

  const hasPendingMutations = pending.adds.size > 0 || pending.removals.size > 0;
  const cloudIsEmptyWhileLocalHasItems = cloudWatchlist.length === 0 && localSurviving.length > 0;

  const reconciledWatchlist = reconcileRemoteWatchlist(
    cloudWatchlist,
    pending,
    currentLocalWorkspace.watchlist
  );

  const shouldSyncCloudWatchlist =
    cloudIsEmptyWhileLocalHasItems ||
    hasPendingMutations ||
    (cloudWatchlist.length === 0 && reconciledWatchlist.length > 0);

  const mergedFlags = sanitizeWatchlistFlags(
    {
      ...(cloudIsEmptyWhileLocalHasItems ? (currentLocalWorkspace.watchlistFlags ?? {}) : {}),
      ...(cloudWorkspace.watchlistFlags ?? {}),
    },
    reconciledWatchlist
  );

  return {
    workspace: {
      ...cloudWorkspace,
      watchlist: reconciledWatchlist,
      ...(mergedFlags !== undefined ? { watchlistFlags: mergedFlags } : {}),
    },
    shouldSyncCloudWatchlist,
  };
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

export const DEFAULT_TICKER_FONT_SIZE = 13;
export const MIN_TICKER_FONT_SIZE = 12;
export const MAX_TICKER_FONT_SIZE = 18;
export const DEFAULT_ROW_DENSITY: DisplayRowDensity = 'compact';

export const TICKER_FONT_SIZE_PRESETS: readonly {
  id: 'compact' | 'default' | 'large' | 'xlarge';
  label: string;
  size: number;
}[] = [
  { id: 'compact', label: 'Compact', size: 12 },
  { id: 'default', label: 'Default', size: 13 },
  { id: 'large', label: 'Large', size: 15 },
  { id: 'xlarge', label: 'Extra Large', size: 17 },
] as const;

export function resolveTickerFontSize(display?: ChartDisplaySettings): number {
  const raw = Number(display?.tickerFontSize);
  if (!Number.isFinite(raw)) return DEFAULT_TICKER_FONT_SIZE;
  return Math.max(MIN_TICKER_FONT_SIZE, Math.min(MAX_TICKER_FONT_SIZE, Math.round(raw)));
}

export function resolveRowDensity(display?: ChartDisplaySettings): DisplayRowDensity {
  return display?.rowDensity === 'comfortable' ? 'comfortable' : DEFAULT_ROW_DENSITY;
}

export function createDefaultDisplay(): ChartDisplaySettings {
  return {
    showGrid: true,
    candleType: 'candle_solid',
    priceScale: 'normal',
    showWatermark: true,
    tickerFontSize: DEFAULT_TICKER_FONT_SIZE,
    rowDensity: DEFAULT_ROW_DENSITY,
    showTradeMarkers: true,
    showAvgEntryLine: true,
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
  if (isRatioSymbol(migrated) || isDexSymbol(migrated)) {
    return migrated
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 120);
  }
  const normalized = migrated.trim().toUpperCase();
  const tvFuturesMatch = TRADINGVIEW_FUTURES_REGEX.exec(normalized);
  if (tvFuturesMatch) {
    return `FUT_${tvFuturesMatch[1]}_1`;
  }
  const yahooFuturesMatch = YAHOO_FUTURES_REGEX.exec(normalized);
  if (yahooFuturesMatch) {
    return `FUT_${yahooFuturesMatch[1]}_F`;
  }
  const prefixed = normalized.startsWith('^') ? `IDX_${normalized.slice(1)}` : normalized;
  return prefixed
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function isValidSymbol(symbol: unknown): symbol is string {
  if (typeof symbol !== 'string') return false;
  if (symbol.startsWith('RATIO:')) {
    return isRatioSymbol(symbol);
  }
  if (symbol.startsWith('DEX:')) {
    return symbol.length <= 110 && DEX_SYMBOL_REGEX.test(symbol);
  }
  if (symbol.startsWith('KRAKEN:')) {
    return symbol.length <= 44 && isKrakenSymbol(symbol) && KRAKEN_SYMBOL_REGEX.test(symbol);
  }
  if (symbol.startsWith('KUCOIN:')) {
    return symbol.length <= 44 && isKucoinSymbol(symbol) && KUCOIN_SYMBOL_REGEX.test(symbol);
  }
  if (symbol.startsWith('OKX:')) {
    return symbol.length <= 40 && isOkxSymbol(symbol) && OKX_SYMBOL_REGEX.test(symbol);
  }
  if (symbol.length >= 4 && symbol.length <= 24 && BINANCE_SYMBOL_REGEX.test(symbol)) {
    return true;
  }
  if (
    symbol.length >= 3 &&
    symbol.length <= 14 &&
    (TRADINGVIEW_FUTURES_REGEX.test(symbol) || YAHOO_FUTURES_REGEX.test(symbol))
  ) {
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

export function sanitizeIndicatorColors(
  colors: unknown,
  maxLength = 6
): string[] | undefined {
  if (!Array.isArray(colors)) return undefined;
  const limit = Math.max(1, Math.min(6, Math.trunc(maxLength)));
  const cleaned: string[] = [];
  for (const entry of colors) {
    if (typeof entry === 'string' && HEX_COLOR_REGEX.test(entry)) {
      cleaned.push(entry.toLowerCase());
      if (cleaned.length >= limit) break;
    }
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function resolveMovingAverageColors(
  periods: readonly number[],
  customColors: readonly string[] | undefined,
  defaults: readonly string[]
): string[] {
  return periods.map((_, idx) => {
    const candidate = customColors?.[idx];
    if (typeof candidate === 'string' && HEX_COLOR_REGEX.test(candidate)) {
      return candidate.toLowerCase();
    }
    return defaults[idx % defaults.length];
  });
}

export function sanitizeIndicatorLineWidths(
  widths: unknown,
  maxLength = 6
): number[] | undefined {
  if (!Array.isArray(widths)) return undefined;
  const limit = Math.max(1, Math.min(6, Math.trunc(maxLength)));
  const cleaned: number[] = [];
  for (const entry of widths) {
    const num = typeof entry === 'number' ? Math.round(entry) : Number.NaN;
    if (Number.isFinite(num) && num >= 1 && num <= 4) {
      cleaned.push(num);
      if (cleaned.length >= limit) break;
    }
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function sanitizeIndicatorLineStyles(
  styles: unknown,
  maxLength = 6
): LineStyleType[] | undefined {
  if (!Array.isArray(styles)) return undefined;
  const limit = Math.max(1, Math.min(6, Math.trunc(maxLength)));
  const cleaned: LineStyleType[] = [];
  for (const entry of styles) {
    if (entry === 'solid' || entry === 'dashed' || entry === 'dotted') {
      cleaned.push(entry);
      if (cleaned.length >= limit) break;
    }
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function sanitizeIndicatorEnabledLines(
  flags: unknown,
  maxLength = 6
): boolean[] | undefined {
  if (!Array.isArray(flags)) return undefined;
  const limit = Math.max(1, Math.min(6, Math.trunc(maxLength)));
  const cleaned: boolean[] = [];
  for (const entry of flags) {
    if (typeof entry === 'boolean') {
      cleaned.push(entry);
      if (cleaned.length >= limit) break;
    }
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function sanitizeIndicatorLegendTypography(
  raw: unknown
): IndicatorLegendTypography | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const rawSize = typeof obj.fontSize === 'number' ? Math.round(obj.fontSize) : Number.NaN;
  const fontSize =
    Number.isFinite(rawSize) && rawSize >= 10 && rawSize <= 14
      ? rawSize
      : DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY.fontSize;
  const fontWeight: IndicatorFontWeight =
    obj.fontWeight === 'bold' || obj.fontWeight === 'normal'
      ? obj.fontWeight
      : DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY.fontWeight;
  const fontFamily: IndicatorFontFamily =
    obj.fontFamily === 'sans' || obj.fontFamily === 'mono' || obj.fontFamily === 'inter'
      ? obj.fontFamily
      : DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY.fontFamily;
  return { fontSize, fontWeight, fontFamily };
}

export function resolveIndicatorLegendTypography(
  raw?: IndicatorLegendTypography
): IndicatorLegendTypography {
  return sanitizeIndicatorLegendTypography(raw) ?? { ...DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY };
}

export interface ResolvedMovingAverageLine {
  period: number;
  color: string;
  lineWidth: number;
  lineStyle: LineStyleType;
  enabled: boolean;
}

export function resolveMovingAverageLines(
  config: MovingAverageIndicatorConfig,
  defaultColors: readonly string[]
): ResolvedMovingAverageLine[] {
  const colors = resolveMovingAverageColors(config.periods, config.colors, defaultColors);
  return config.periods.map((period, idx) => {
    const rawWidth = config.lineWidths?.[idx];
    const lineWidth =
      typeof rawWidth === 'number' && Number.isFinite(rawWidth)
        ? Math.max(1, Math.min(4, Math.round(rawWidth)))
        : DEFAULT_MA_LINE_WIDTH;
    const rawStyle = config.lineStyles?.[idx];
    const lineStyle: LineStyleType =
      rawStyle === 'dashed' || rawStyle === 'dotted' ? rawStyle : DEFAULT_MA_LINE_STYLE;
    const rawEnabled = config.enabledLines?.[idx];
    const enabled = typeof rawEnabled === 'boolean' ? rawEnabled : true;
    return {
      period,
      color: colors[idx] ?? defaultColors[idx % defaultColors.length],
      lineWidth,
      lineStyle,
      enabled,
    };
  });
}

export function sanitizeHexColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return HEX_COLOR_REGEX.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

export function sanitizeOpacityPercent(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return Math.max(0, Math.min(50, Math.round(raw)));
}

export function sanitizeIndicatorLineStyle(raw: unknown): IndicatorLineStyle | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const color = sanitizeHexColor(obj.color);
  if (!color) return undefined;
  const rawWidth = typeof obj.lineWidth === 'number' ? Math.round(obj.lineWidth) : Number.NaN;
  const lineWidth =
    Number.isFinite(rawWidth) && rawWidth >= 1 && rawWidth <= 4 ? rawWidth : DEFAULT_MA_LINE_WIDTH;
  const lineStyle: LineStyleType =
    obj.lineStyle === 'dashed' || obj.lineStyle === 'dotted' ? obj.lineStyle : 'solid';
  return { color, lineWidth, lineStyle };
}

export function resolveBollStyle(config: BollIndicatorConfig): ResolvedBollStyle {
  return {
    upper: sanitizeIndicatorLineStyle(config.upper) ?? { ...DEFAULT_BOLL_STYLE.upper },
    basis: sanitizeIndicatorLineStyle(config.basis) ?? { ...DEFAULT_BOLL_STYLE.basis },
    lower: sanitizeIndicatorLineStyle(config.lower) ?? { ...DEFAULT_BOLL_STYLE.lower },
    showFill: typeof config.showFill === 'boolean' ? config.showFill : DEFAULT_BOLL_STYLE.showFill,
    fillColor: sanitizeHexColor(config.fillColor) ?? DEFAULT_BOLL_STYLE.fillColor,
    fillOpacity: sanitizeOpacityPercent(config.fillOpacity) ?? DEFAULT_BOLL_STYLE.fillOpacity,
  };
}

export function resolveVwapStyle(config: VwapIndicatorConfig): ResolvedVwapStyle {
  return {
    line: sanitizeIndicatorLineStyle(config.line) ?? { ...DEFAULT_VWAP_STYLE.line },
  };
}

export function resolveVolStyle(config: VolIndicatorConfig): ResolvedVolStyle {
  const rawPeriod = typeof config.maPeriod === 'number' ? Math.trunc(config.maPeriod) : Number.NaN;
  return {
    upColor: sanitizeHexColor(config.upColor) ?? DEFAULT_VOL_STYLE.upColor,
    downColor: sanitizeHexColor(config.downColor) ?? DEFAULT_VOL_STYLE.downColor,
    showMa: typeof config.showMa === 'boolean' ? config.showMa : DEFAULT_VOL_STYLE.showMa,
    maPeriod:
      Number.isFinite(rawPeriod) && rawPeriod >= 2 && rawPeriod <= 200
        ? rawPeriod
        : DEFAULT_VOL_STYLE.maPeriod,
    maLine: sanitizeIndicatorLineStyle(config.maLine) ?? { ...DEFAULT_VOL_STYLE.maLine },
  };
}

export function resolveRsiStyle(config: RsiIndicatorConfig): ResolvedRsiStyle {
  return {
    line: sanitizeIndicatorLineStyle(config.line) ?? { ...DEFAULT_RSI_STYLE.line },
    showBands: typeof config.showBands === 'boolean' ? config.showBands : DEFAULT_RSI_STYLE.showBands,
    bandColor: sanitizeHexColor(config.bandColor) ?? DEFAULT_RSI_STYLE.bandColor,
    bandOpacity: sanitizeOpacityPercent(config.bandOpacity) ?? DEFAULT_RSI_STYLE.bandOpacity,
  };
}

export function resolveMacdStyle(config: MacdIndicatorConfig): ResolvedMacdStyle {
  return {
    macdLine: sanitizeIndicatorLineStyle(config.macdLine) ?? { ...DEFAULT_MACD_STYLE.macdLine },
    signalLine: sanitizeIndicatorLineStyle(config.signalLine) ?? {
      ...DEFAULT_MACD_STYLE.signalLine,
    },
    histUpColor: sanitizeHexColor(config.histUpColor) ?? DEFAULT_MACD_STYLE.histUpColor,
    histDownColor: sanitizeHexColor(config.histDownColor) ?? DEFAULT_MACD_STYLE.histDownColor,
  };
}

export function normalizeStickerRotation(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  const mod = Math.round(n) % 360;
  return mod < 0 ? mod + 360 : mod;
}

export function sanitizeEmojiExtendData(raw: unknown): EmojiMarkerExtendData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const symbol =
    typeof obj.symbol === 'string' ? obj.symbol.trim().slice(0, MAX_EMOJI_SYMBOL_LENGTH) : '';
  if (!symbol) return null;

  const rawSize = Number(obj.fontSize);
  const fontSize = Number.isFinite(rawSize)
    ? Math.max(MIN_EMOJI_FONT_SIZE, Math.min(MAX_EMOJI_FONT_SIZE, Math.round(rawSize)))
    : DEFAULT_EMOJI_FONT_SIZE;

  const color =
    typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color)
      ? obj.color
      : DEFAULT_EMOJI_COLOR;

  const result: EmojiMarkerExtendData = { symbol, fontSize, color };

  if (obj.rotation !== undefined) {
    const rotation = normalizeStickerRotation(obj.rotation);
    if (rotation !== 0) {
      result.rotation = rotation;
    }
  }

  if (obj.flipX === true) {
    result.flipX = true;
  }

  if (obj.opacity !== undefined) {
    const rawOpacity = Number(obj.opacity);
    if (Number.isFinite(rawOpacity)) {
      const clamped = Math.max(
        MIN_STICKER_OPACITY,
        Math.min(1, Number(rawOpacity.toFixed(2)))
      );
      if (clamped < 1) {
        result.opacity = clamped;
      }
    }
  }

  if (typeof obj.label === 'string' && obj.label.trim().length > 0) {
    result.label = obj.label.trim().slice(0, 80);
  }

  return result;
}

export function isValidGiphyMediaUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'giphy.com' || host.endsWith('.giphy.com');
  } catch {
    return false;
  }
}

export function sanitizeGifExtendData(raw: unknown): GifMarkerExtendData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const giphyId =
    typeof obj.giphyId === 'string' ? obj.giphyId.trim().slice(0, 64) : '';
  if (!giphyId || !/^[a-zA-Z0-9_-]+$/.test(giphyId)) return null;

  if (!isValidGiphyMediaUrl(obj.url)) return null;
  const url = obj.url.trim();
  const previewUrl = isValidGiphyMediaUrl(obj.previewUrl) ? obj.previewUrl.trim() : url;

  const title =
    typeof obj.title === 'string' && obj.title.trim().length > 0
      ? obj.title.trim().slice(0, 120)
      : 'GIPHY Marker';
  const mediaType: GiphyMediaType = obj.mediaType === 'gif' ? 'gif' : 'sticker';

  const rawWidth = Number(obj.width);
  const width = Number.isFinite(rawWidth)
    ? Math.max(MIN_GIF_WIDTH, Math.min(MAX_GIF_WIDTH, Math.round(rawWidth)))
    : DEFAULT_GIF_WIDTH;

  const rawAspect = Number(obj.aspectRatio);
  const aspectRatio =
    Number.isFinite(rawAspect) && rawAspect >= 0.2 && rawAspect <= 5
      ? Number(rawAspect.toFixed(4))
      : 1;

  const rawOpacity = Number(obj.opacity);
  const opacity = Number.isFinite(rawOpacity)
    ? Math.max(MIN_STICKER_OPACITY, Math.min(1, Number(rawOpacity.toFixed(2))))
    : DEFAULT_GIF_OPACITY;

  const result: GifMarkerExtendData = {
    giphyId,
    url,
    previewUrl,
    title,
    mediaType,
    width,
    aspectRatio,
    opacity,
  };

  if (obj.rotation !== undefined) {
    const rotation = normalizeStickerRotation(obj.rotation);
    if (rotation !== 0) {
      result.rotation = rotation;
    }
  }

  if (obj.flipX === true) {
    result.flipX = true;
  }

  return result;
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

  if (name === 'gifMarker') {
    const gifData = sanitizeGifExtendData(obj.extendData);
    if (!gifData) return null;
    return {
      id,
      name,
      points: points.slice(0, 1),
      styles: { color, lineStyle, lineWidth },
      lock,
      extendData: gifData,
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

  const emaPeriods = sanitizePeriods(obj.ema?.periods, defaults.ema.periods);
  const emaColors = sanitizeIndicatorColors(obj.ema?.colors, emaPeriods.length);
  const emaLineWidths = sanitizeIndicatorLineWidths(obj.ema?.lineWidths, emaPeriods.length);
  const emaLineStyles = sanitizeIndicatorLineStyles(obj.ema?.lineStyles, emaPeriods.length);
  const emaEnabledLines = sanitizeIndicatorEnabledLines(obj.ema?.enabledLines, emaPeriods.length);

  const smaPeriods = sanitizePeriods(obj.sma?.periods, defaults.sma.periods);
  const smaColors = sanitizeIndicatorColors(obj.sma?.colors, smaPeriods.length);
  const smaLineWidths = sanitizeIndicatorLineWidths(obj.sma?.lineWidths, smaPeriods.length);
  const smaLineStyles = sanitizeIndicatorLineStyles(obj.sma?.lineStyles, smaPeriods.length);
  const smaEnabledLines = sanitizeIndicatorEnabledLines(obj.sma?.enabledLines, smaPeriods.length);

  const bollUpper = sanitizeIndicatorLineStyle(obj.boll?.upper);
  const bollBasis = sanitizeIndicatorLineStyle(obj.boll?.basis);
  const bollLower = sanitizeIndicatorLineStyle(obj.boll?.lower);
  const bollShowFill = typeof obj.boll?.showFill === 'boolean' ? obj.boll.showFill : undefined;
  const bollFillColor = sanitizeHexColor(obj.boll?.fillColor);
  const bollFillOpacity = sanitizeOpacityPercent(obj.boll?.fillOpacity);

  const vwapLine = sanitizeIndicatorLineStyle(obj.vwap?.line);

  const volUpColor = sanitizeHexColor(obj.vol?.upColor);
  const volDownColor = sanitizeHexColor(obj.vol?.downColor);
  const volShowMa = typeof obj.vol?.showMa === 'boolean' ? obj.vol.showMa : undefined;
  const volMaPeriod =
    typeof obj.vol?.maPeriod === 'number' && obj.vol.maPeriod >= 2 && obj.vol.maPeriod <= 200
      ? Math.trunc(obj.vol.maPeriod)
      : undefined;
  const volMaLine = sanitizeIndicatorLineStyle(obj.vol?.maLine);

  const rsiLine = sanitizeIndicatorLineStyle(obj.rsi?.line);
  const rsiShowBands = typeof obj.rsi?.showBands === 'boolean' ? obj.rsi.showBands : undefined;
  const rsiBandColor = sanitizeHexColor(obj.rsi?.bandColor);
  const rsiBandOpacity = sanitizeOpacityPercent(obj.rsi?.bandOpacity);

  const macdLine = sanitizeIndicatorLineStyle(obj.macd?.macdLine);
  const macdSignalLine = sanitizeIndicatorLineStyle(obj.macd?.signalLine);
  const macdHistUpColor = sanitizeHexColor(obj.macd?.histUpColor);
  const macdHistDownColor = sanitizeHexColor(obj.macd?.histDownColor);

  const legendTypography = sanitizeIndicatorLegendTypography(obj.legendTypography);

  return {
    ema: {
      enabled: typeof obj.ema?.enabled === 'boolean' ? obj.ema.enabled : defaults.ema.enabled,
      periods: emaPeriods,
      ...(emaColors ? { colors: emaColors } : {}),
      ...(emaLineWidths ? { lineWidths: emaLineWidths } : {}),
      ...(emaLineStyles ? { lineStyles: emaLineStyles } : {}),
      ...(emaEnabledLines ? { enabledLines: emaEnabledLines } : {}),
    },
    sma: {
      enabled: typeof obj.sma?.enabled === 'boolean' ? obj.sma.enabled : defaults.sma.enabled,
      periods: smaPeriods,
      ...(smaColors ? { colors: smaColors } : {}),
      ...(smaLineWidths ? { lineWidths: smaLineWidths } : {}),
      ...(smaLineStyles ? { lineStyles: smaLineStyles } : {}),
      ...(smaEnabledLines ? { enabledLines: smaEnabledLines } : {}),
    },
    boll: {
      enabled: typeof obj.boll?.enabled === 'boolean' ? obj.boll.enabled : defaults.boll.enabled,
      period:
        typeof obj.boll?.period === 'number' && obj.boll.period >= 2 && obj.boll.period <= 200
          ? Math.trunc(obj.boll.period)
          : defaults.boll.period,
      stdDev:
        typeof obj.boll?.stdDev === 'number' && obj.boll.stdDev >= 0.5 && obj.boll.stdDev <= 5
          ? Math.round(Number(obj.boll.stdDev) * 10) / 10
          : defaults.boll.stdDev,
      ...(bollUpper ? { upper: bollUpper } : {}),
      ...(bollBasis ? { basis: bollBasis } : {}),
      ...(bollLower ? { lower: bollLower } : {}),
      ...(bollShowFill !== undefined ? { showFill: bollShowFill } : {}),
      ...(bollFillColor ? { fillColor: bollFillColor } : {}),
      ...(bollFillOpacity !== undefined ? { fillOpacity: bollFillOpacity } : {}),
    },
    vwap: {
      enabled: typeof obj.vwap?.enabled === 'boolean' ? obj.vwap.enabled : defaults.vwap.enabled,
      ...(vwapLine ? { line: vwapLine } : {}),
    },
    vol: {
      enabled: typeof obj.vol?.enabled === 'boolean' ? obj.vol.enabled : defaults.vol.enabled,
      ...(volUpColor ? { upColor: volUpColor } : {}),
      ...(volDownColor ? { downColor: volDownColor } : {}),
      ...(volShowMa !== undefined ? { showMa: volShowMa } : {}),
      ...(volMaPeriod !== undefined ? { maPeriod: volMaPeriod } : {}),
      ...(volMaLine ? { maLine: volMaLine } : {}),
    },
    rsi: {
      enabled: typeof obj.rsi?.enabled === 'boolean' ? obj.rsi.enabled : defaults.rsi.enabled,
      period:
        typeof obj.rsi?.period === 'number' && obj.rsi.period >= 2 && obj.rsi.period <= 100
          ? Math.trunc(obj.rsi.period)
          : defaults.rsi.period,
      ...(rsiLine ? { line: rsiLine } : {}),
      ...(rsiShowBands !== undefined ? { showBands: rsiShowBands } : {}),
      ...(rsiBandColor ? { bandColor: rsiBandColor } : {}),
      ...(rsiBandOpacity !== undefined ? { bandOpacity: rsiBandOpacity } : {}),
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
      ...(macdLine ? { macdLine } : {}),
      ...(macdSignalLine ? { signalLine: macdSignalLine } : {}),
      ...(macdHistUpColor ? { histUpColor: macdHistUpColor } : {}),
      ...(macdHistDownColor ? { histDownColor: macdHistDownColor } : {}),
    },
    ...(legendTypography ? { legendTypography } : {}),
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
  const rawTickerSize = Number(obj.tickerFontSize);
  const tickerFontSize = Number.isFinite(rawTickerSize)
    ? Math.max(MIN_TICKER_FONT_SIZE, Math.min(MAX_TICKER_FONT_SIZE, Math.round(rawTickerSize)))
    : DEFAULT_TICKER_FONT_SIZE;
  const rowDensity: DisplayRowDensity =
    obj.rowDensity === 'comfortable' ? 'comfortable' : DEFAULT_ROW_DENSITY;
  return {
    showGrid: typeof obj.showGrid === 'boolean' ? obj.showGrid : defaults.showGrid,
    candleType,
    priceScale,
    showWatermark:
      typeof obj.showWatermark === 'boolean' ? obj.showWatermark : defaults.showWatermark,
    tickerFontSize,
    rowDensity,
    showTradeMarkers:
      typeof obj.showTradeMarkers === 'boolean'
        ? obj.showTradeMarkers
        : defaults.showTradeMarkers,
    showAvgEntryLine:
      typeof obj.showAvgEntryLine === 'boolean'
        ? obj.showAvgEntryLine
        : defaults.showAvgEntryLine,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively removes `undefined` properties from plain objects and `undefined`
 * elements from arrays while preserving `null`, primitives, Dates, and non-plain
 * class instances (such as Firestore `FieldValue` sentinels like `serverTimestamp()`
 * and `arrayUnion()`).
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      out[k] = stripUndefinedDeep(v);
    }
    return out as T;
  }
  return value;
}

export function sanitizeWatchlist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_WATCHLIST];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of raw) {
    try {
      const rawSym =
        typeof item === 'string'
          ? item
          : item && typeof item === 'object' && 'symbol' in item
            ? (item as { symbol?: unknown }).symbol
            : null;
      const migrated = migrateLegacySymbol(rawSym);
      if (!migrated) continue;
      if (seen.has(migrated)) continue;
      seen.add(migrated);
      cleaned.push(migrated);
      if (cleaned.length >= MAX_WATCHLIST_ITEMS) break;
    } catch {
      // Isolate individual corrupted entries without dropping sibling tickers
    }
  }
  return cleaned;
}

export function sanitizeWatchlistFlags(
  raw: unknown,
  allowedSymbols?: readonly string[]
): Record<string, WatchlistFlagValue> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const allowedSet = allowedSymbols ? new Set(allowedSymbols) : null;
  const cleaned: Record<string, WatchlistFlagValue> = {};
  let count = 0;

  for (const [rawSym, rawColor] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_WATCHLIST_ITEMS) break;
    let normalizedValue: WatchlistFlagValue;
    if (rawColor === null) {
      normalizedValue = null;
    } else if (isWatchlistFlagColor(rawColor)) {
      normalizedValue = rawColor;
    } else {
      continue;
    }
    const sym = migrateLegacySymbol(rawSym);
    if (!sym) continue;
    if (allowedSet && !allowedSet.has(sym)) continue;
    cleaned[sym] = normalizedValue;
    count++;
  }

  return count > 0 ? cleaned : undefined;
}

export function reconcileRemoteWatchlistFlags(
  remoteFlags: Record<string, WatchlistFlagValue> | undefined,
  pendingFlags: ReadonlyMap<string, WatchlistFlagValue>,
  allowedSymbols: readonly string[]
): Record<string, WatchlistFlagValue> | undefined {
  const merged: Record<string, WatchlistFlagValue> = {
    ...(remoteFlags ?? {}),
  };
  for (const [sym, pendingVal] of pendingFlags.entries()) {
    merged[sym] = pendingVal;
  }
  return sanitizeWatchlistFlags(merged, allowedSymbols);
}

export function sanitizeCollapsedWatchlistSections(
  raw: unknown
): WatchlistCollapsedSections | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const cleaned: WatchlistCollapsedSections = {};
  let hasAny = false;
  for (const key of ['crypto', 'stocks', 'ratios'] as const) {
    if (typeof obj[key] === 'boolean' && obj[key]) {
      cleaned[key] = true;
      hasAny = true;
    }
  }
  return hasAny ? cleaned : undefined;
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

  // Also absorb any inline flagColor fields if a backup carried object-shaped watchlist entries
  const inlineFlags: Record<string, unknown> = {};
  if (Array.isArray(obj.watchlist)) {
    for (const item of obj.watchlist) {
      if (item && typeof item === 'object' && 'symbol' in item && 'flagColor' in item) {
        const entry = item as { symbol?: unknown; flagColor?: unknown };
        if (
          typeof entry.symbol === 'string' &&
          (entry.flagColor === null || typeof entry.flagColor === 'string')
        ) {
          inlineFlags[entry.symbol] = entry.flagColor;
        }
      }
    }
  }
  const mergedRawFlags =
    obj.watchlistFlags && typeof obj.watchlistFlags === 'object'
      ? { ...inlineFlags, ...(obj.watchlistFlags as Record<string, unknown>) }
      : Object.keys(inlineFlags).length > 0
        ? inlineFlags
        : undefined;
  const watchlistFlags = sanitizeWatchlistFlags(mergedRawFlags, watchlist);
  const collapsedWatchlistSections = sanitizeCollapsedWatchlistSections(
    obj.collapsedWatchlistSections
  );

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

  const marketBrief = obj.marketBrief ? sanitizeMarketBriefSettings(obj.marketBrief) : undefined;

  return {
    activeSymbol,
    activeInterval,
    watchlist,
    ...(watchlistFlags !== undefined ? { watchlistFlags } : {}),
    ...(collapsedWatchlistSections ? { collapsedWatchlistSections } : {}),
    indicators: sanitizeIndicators(obj.indicators),
    display: sanitizeDisplay(obj.display),
    drawingsBySymbol,
    ...(marketBrief ? { marketBrief } : {}),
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

  const mergedFlags = sanitizeWatchlistFlags(
    {
      ...(local.watchlistFlags ?? {}),
      ...(cloud.watchlistFlags ?? {}),
    },
    mergedWatchlist
  );
  const mergedCollapsed = sanitizeCollapsedWatchlistSections(
    cloud.updatedAt >= local.updatedAt
      ? cloud.collapsedWatchlistSections
      : local.collapsedWatchlistSections
  );

  const mergedMarketBrief =
    cloud.updatedAt >= local.updatedAt
      ? (cloud.marketBrief ?? local.marketBrief)
      : (local.marketBrief ?? cloud.marketBrief);

  return {
    activeSymbol: cloud.activeSymbol || local.activeSymbol,
    activeInterval: cloud.activeInterval || local.activeInterval,
    watchlist: mergedWatchlist,
    ...(mergedFlags !== undefined ? { watchlistFlags: mergedFlags } : {}),
    ...(mergedCollapsed ? { collapsedWatchlistSections: mergedCollapsed } : {}),
    indicators: cloud.updatedAt >= local.updatedAt ? cloud.indicators : local.indicators,
    display: cloud.updatedAt >= local.updatedAt ? cloud.display : local.display,
    drawingsBySymbol: mergedDrawings,
    ...(mergedMarketBrief ? { marketBrief: sanitizeMarketBriefSettings(mergedMarketBrief) } : {}),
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
  if (
    local.watchlistFlags &&
    Object.values(local.watchlistFlags).some((c) => c !== null && c !== undefined)
  ) {
    return true;
  }
  if (local.watchlist.length !== DEFAULT_WATCHLIST.length) return true;
  return local.watchlist.some((sym, i) => sym !== DEFAULT_WATCHLIST[i]);
}

function isDefaultWatchlistOnly(watchlist: readonly string[]): boolean {
  if (watchlist.length !== DEFAULT_WATCHLIST.length) return false;
  return watchlist.every((sym, i) => sym === DEFAULT_WATCHLIST[i]);
}

/**
 * Returns true ONLY when local storage contains genuine user-created watchlist symbols,
 * drawings, flags, or portfolio holdings that are NOT already present in the cloud workspace
 * and NOT just the built-in default seed symbols.
 */
export function hasUnmergedLocalDifferences(
  local: WorkspaceState,
  cloud: WorkspaceState,
  localPortfolio: PortfolioHolding[] = [],
  cloudPortfolio: PortfolioHolding[] = []
): boolean {
  // 1. Check for local drawings missing from cloud
  for (const [sym, localList] of Object.entries(local.drawingsBySymbol)) {
    if (localList.length === 0) continue;
    const cloudIds = new Set((cloud.drawingsBySymbol[sym] ?? []).map((d) => d.id));
    if (localList.some((d) => !cloudIds.has(d.id))) {
      return true;
    }
  }

  // 2. Check for custom local watchlist symbols missing from cloud (suppress if local is just the default seed list)
  if (!isDefaultWatchlistOnly(local.watchlist)) {
    const cloudWatchlistSet = new Set(cloud.watchlist);
    if (local.watchlist.some((sym) => !cloudWatchlistSet.has(sym))) {
      return true;
    }
  }

  // 3. Check for local watchlist flags not already set (or explicitly cleared to null) in cloud
  if (local.watchlistFlags) {
    const cloudFlags = cloud.watchlistFlags ?? {};
    for (const [sym, color] of Object.entries(local.watchlistFlags)) {
      if (color !== null && color !== undefined && cloudFlags[sym] === undefined) {
        return true;
      }
    }
  }

  // 4. Check for local portfolio holdings not already present in cloud
  if (localPortfolio.length > 0) {
    const cloudIds = new Set(cloudPortfolio.map((h) => h.id));
    const cloudSigs = new Set(
      cloudPortfolio.map((h) => `${h.symbol}|${h.assetType}|${h.quantity}|${h.avgBuyPrice}`)
    );
    const hasNewHolding = localPortfolio.some((h) => {
      const sig = `${h.symbol}|${h.assetType}|${h.quantity}|${h.avgBuyPrice}`;
      return !cloudIds.has(h.id) && !cloudSigs.has(sig);
    });
    if (hasNewHolding) {
      return true;
    }
  }

  return false;
}

export function isLocalMergeDismissed(): boolean {
  try {
    return window.localStorage.getItem(LOCAL_MERGE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markLocalMergeDismissed(): void {
  try {
    window.localStorage.setItem(LOCAL_MERGE_DISMISSED_KEY, '1');
  } catch {
    // Ignore storage errors cleanly
  }
}

export function clearLocalMigrationKeys(): void {
  try {
    window.localStorage.removeItem(LOCAL_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
    window.localStorage.removeItem(LOCAL_WATCHLIST_BACKUP_KEY);
    window.localStorage.removeItem(LOCAL_PORTFOLIO_KEY);
  } catch {
    // Ignore storage errors cleanly
  }
}

type StorageReader = Pick<Storage, 'getItem'>;
type StorageReadWriter = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;

function getDefaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readBackupWatchlist(storage: StorageReader | null): string[] | null {
  if (!storage) return null;
  try {
    const rawBackup = storage.getItem(LOCAL_WATCHLIST_BACKUP_KEY);
    if (!rawBackup) return null;
    const parsed = JSON.parse(rawBackup);
    if (!Array.isArray(parsed)) return null;
    const cleaned = sanitizeWatchlist(parsed);
    return cleaned.length > 0 ? cleaned : null;
  } catch {
    return null;
  }
}

function readExistingSavedWatchlist(storage: StorageReader | null): string[] | null {
  if (!storage) return null;
  try {
    const raw =
      storage.getItem(LOCAL_STORAGE_KEY) ?? storage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { watchlist?: unknown } | null;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.watchlist)) {
        const cleaned = sanitizeWatchlist(parsed.watchlist);
        if (cleaned.length > 0) return cleaned;
      }
    }
  } catch {
    // Fall through to dedicated watchlist backup
  }
  return readBackupWatchlist(storage);
}

export function loadLocalWorkspace(storageArg?: StorageReader): WorkspaceState {
  const storage = storageArg ?? getDefaultStorage();
  if (!storage) return createDefaultWorkspace();

  try {
    const raw =
      storage.getItem(LOCAL_STORAGE_KEY) ?? storage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (!raw) {
      const backup = readBackupWatchlist(storage);
      const defaults = createDefaultWorkspace();
      return backup ? { ...defaults, watchlist: backup } : defaults;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const backup = readBackupWatchlist(storage);
      const defaults = createDefaultWorkspace();
      return backup ? { ...defaults, watchlist: backup } : defaults;
    }

    const sanitized = sanitizeWorkspace(parsed);
    const rawWatchlist = (parsed as { watchlist?: unknown }).watchlist;

    // If the stored watchlist array was non-empty but every item failed sanitization (corrupted entries),
    // or if watchlist was missing/invalid, recover from last-known-good backup before falling back to defaults.
    if (
      !Array.isArray(rawWatchlist) ||
      (rawWatchlist.length > 0 && sanitized.watchlist.length === 0)
    ) {
      const backup = readBackupWatchlist(storage);
      return {
        ...sanitized,
        watchlist: backup ?? [...DEFAULT_WATCHLIST],
      };
    }

    return sanitized;
  } catch {
    const backup = readBackupWatchlist(storage);
    const defaults = createDefaultWorkspace();
    return backup ? { ...defaults, watchlist: backup } : defaults;
  }
}

export interface SaveLocalWorkspaceOptions {
  allowEmptyWatchlist?: boolean;
  storage?: StorageReadWriter;
}

export function saveLocalWorkspace(
  workspace: WorkspaceState,
  options?: SaveLocalWorkspaceOptions
): void {
  const storage = options?.storage ?? getDefaultStorage();
  if (!storage || !workspace || typeof workspace !== 'object') return;

  try {
    const hasWatchlistArray = Array.isArray(workspace.watchlist);
    const cleanedWatchlist = hasWatchlistArray ? sanitizeWatchlist(workspace.watchlist) : [];

    // Protect saved watchlist tickers from accidental empty overwrites during partial refreshes or errors.
    // Only allow persisting an empty watchlist when explicitly triggered by removing the final ticker.
    let watchlistToPersist = cleanedWatchlist;
    if (!hasWatchlistArray || (cleanedWatchlist.length === 0 && !options?.allowEmptyWatchlist)) {
      const existing = readExistingSavedWatchlist(storage);
      if (existing && existing.length > 0) {
        watchlistToPersist = existing;
      }
    }

    const safeWorkspace: WorkspaceState = {
      ...workspace,
      watchlist: watchlistToPersist,
    };

    storage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(safeWorkspace));
    if (watchlistToPersist.length > 0) {
      storage.setItem(LOCAL_WATCHLIST_BACKUP_KEY, JSON.stringify(watchlistToPersist));
    } else if (options?.allowEmptyWatchlist) {
      if (typeof storage.removeItem === 'function') {
        storage.removeItem(LOCAL_WATCHLIST_BACKUP_KEY);
      } else {
        storage.setItem(LOCAL_WATCHLIST_BACKUP_KEY, '[]');
      }
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function sanitizeCompareOverlays(raw: unknown): CompareOverlayItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleaned: CompareOverlayItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const normalized = normalizeWatchlistSymbol(obj.symbol);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    const color =
      typeof obj.color === 'string' && HEX_COLOR_REGEX.test(obj.color)
        ? obj.color.toLowerCase()
        : COMPARE_OVERLAY_COLORS[cleaned.length % COMPARE_OVERLAY_COLORS.length];
    const visible = typeof obj.visible === 'boolean' ? obj.visible : true;
    cleaned.push({ symbol: normalized, color, visible });
    if (cleaned.length >= MAX_COMPARE_OVERLAYS) break;
  }
  return cleaned;
}

export function loadCompareOverlays(storageArg?: StorageReader): CompareOverlayItem[] {
  const storage = storageArg ?? getDefaultStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(LOCAL_COMPARE_OVERLAYS_KEY);
    if (!raw) return [];
    return sanitizeCompareOverlays(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveCompareOverlays(
  overlays: readonly CompareOverlayItem[],
  storageArg?: StorageReadWriter
): void {
  const storage = storageArg ?? getDefaultStorage();
  if (!storage) return;
  try {
    const cleaned = sanitizeCompareOverlays(overlays);
    storage.setItem(LOCAL_COMPARE_OVERLAYS_KEY, JSON.stringify(cleaned));
  } catch {
    // Ignore storage errors
  }
}

