import type {
  OhlcBar,
  ParsedRatioSymbol,
  TickerQuote,
  TimeframeInterval,
} from '../types/trading.ts';
import {
  BINANCE_SYMBOL_REGEX,
  DEX_SYMBOL_REGEX,
  formatSymbolDisplay,
  isDexSymbol,
  isFuturesSymbol,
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
} from './market.ts';

export const RATIO_PREFIX = 'RATIO:';
export const MAX_RATIO_SYMBOL_LENGTH = 110;
export const RATIO_SYMBOL_REGEX = /^RATIO:([a-zA-Z0-9._:\-^=!$]+)\/([a-zA-Z0-9._:\-^=!$]+)$/;

export const MAX_COMPARE_OVERLAYS = 4;

export const COMPARE_OVERLAY_COLORS: readonly string[] = [
  '#f59e0b', // Amber
  '#06b6d4', // Cyan
  '#a855f7', // Purple
  '#ec4899', // Pink
] as const;

export interface RatioPreset {
  symbol: string;
  numerator: string;
  denominator: string;
  label: string;
  subtitle: string;
}

export const POPULAR_RATIO_PRESETS: readonly RatioPreset[] = [
  {
    symbol: 'RATIO:BTCUSDT/NVDA',
    numerator: 'BTCUSDT',
    denominator: 'NVDA',
    label: 'BTCUSDT / NVDA',
    subtitle: 'Bitcoin vs Nvidia',
  },
  {
    symbol: 'RATIO:BTCUSDT/SPY',
    numerator: 'BTCUSDT',
    denominator: 'SPY',
    label: 'BTCUSDT / SPY',
    subtitle: 'Bitcoin vs S&P 500',
  },
  {
    symbol: 'RATIO:ETHUSDT/BTCUSDT',
    numerator: 'ETHUSDT',
    denominator: 'BTCUSDT',
    label: 'ETHUSDT / BTCUSDT',
    subtitle: 'Ethereum vs Bitcoin',
  },
  {
    symbol: 'RATIO:SOLUSDT/ETHUSDT',
    numerator: 'SOLUSDT',
    denominator: 'ETHUSDT',
    label: 'SOLUSDT / ETHUSDT',
    subtitle: 'Solana vs Ethereum',
  },
  {
    symbol: 'RATIO:BTCUSDT/GC1!',
    numerator: 'BTCUSDT',
    denominator: 'GC1!',
    label: 'BTCUSDT / GC1!',
    subtitle: 'Bitcoin vs Gold Futures',
  },
  {
    symbol: 'RATIO:NVDA/SPY',
    numerator: 'NVDA',
    denominator: 'SPY',
    label: 'NVDA / SPY',
    subtitle: 'Nvidia vs S&P 500',
  },
] as const;

const STANDARD_SPOT_QUOTES = new Set(['USD', 'USDT', 'USDC', 'EUR']);

const COMMON_CRYPTO_SHORTHANDS = new Set([
  'BTC',
  'XBT',
  'ETH',
  'SOL',
  'XRP',
  'DOGE',
  'BNB',
  'ADA',
  'AVAX',
  'LINK',
  'SUI',
  'DOT',
  'LTC',
  'UNI',
  'AAVE',
  'ARB',
  'OP',
  'NEAR',
  'APT',
  'ATOM',
  'HYPE',
  'XMR',
  'PEPE',
  'WIF',
  'BONK',
  'TAO',
  'RENDER',
  'FET',
  'INJ',
  'SEI',
  'TRX',
  'TON',
  'MATIC',
  'POL',
  'XLM',
  'HBAR',
  'FIL',
  'ALGO',
  'ENA',
  'PENDLE',
  'JUP',
  'ONDO',
  'MKR',
  'BCH',
  'ETC',
  'SHIB',
  'KAS',
  'STX',
  'TIA',
  'RUNE',
  'PYTH',
  'CRV',
  'LDO',
  'WLD',
  'GRT',
  'IMX',
  'FLOKI',
  'PENGU',
  'TRUMP',
  'PAXG',
  'ZEC',
  'DASH',
]);

const WELL_KNOWN_STOCK_TICKERS = new Set([
  'NVDA',
  'AAPL',
  'MSFT',
  'GOOGL',
  'GOOG',
  'AMZN',
  'META',
  'TSLA',
  'AMD',
  'INTC',
  'NFLX',
  'SPY',
  'QQQ',
  'IWM',
  'DIA',
  'VOO',
  'VTI',
  'GLD',
  'SLV',
  'TLT',
  'USO',
  'MSTR',
  'COIN',
  'PLTR',
  'HOOD',
  'ARM',
  'AVGO',
  'TSM',
  'SMCI',
  'ORCL',
  'CRM',
  'UBER',
  'SQ',
  'XYZ',
  'PYPL',
  'SHOP',
  'DIS',
  'BA',
  'JPM',
  'GS',
  'V',
  'MA',
  'WMT',
  'COST',
  'XOM',
  'CVX',
  'LLY',
  'UNH',
  'JNJ',
  'ASML',
  'NVO',
  'IBIT',
  'FBTC',
  'ETHA',
  'ARKK',
  'SOXX',
  'SMH',
  'XLK',
  'XLF',
  'XLE',
  'TQQQ',
  'SQQQ',
  'VIX',
  'DXY',
]);

export function isValidRatioLeg(symbol: unknown): symbol is string {
  if (typeof symbol !== 'string') return false;
  const trimmed = symbol.trim();
  if (!trimmed || trimmed.startsWith(RATIO_PREFIX) || trimmed.includes('/')) return false;
  if (trimmed.startsWith('DEX:')) {
    return trimmed.length <= 100 && DEX_SYMBOL_REGEX.test(trimmed);
  }
  if (trimmed.startsWith('KRAKEN:')) {
    return trimmed.length <= 44 && isKrakenSymbol(trimmed) && KRAKEN_SYMBOL_REGEX.test(trimmed);
  }
  if (trimmed.startsWith('KUCOIN:')) {
    return trimmed.length <= 44 && isKucoinSymbol(trimmed) && KUCOIN_SYMBOL_REGEX.test(trimmed);
  }
  if (trimmed.startsWith('OKX:')) {
    return trimmed.length <= 40 && isOkxSymbol(trimmed) && OKX_SYMBOL_REGEX.test(trimmed);
  }
  if (trimmed.length >= 4 && trimmed.length <= 24 && BINANCE_SYMBOL_REGEX.test(trimmed)) {
    return true;
  }
  if (
    trimmed.length >= 3 &&
    trimmed.length <= 14 &&
    (TRADINGVIEW_FUTURES_REGEX.test(trimmed) || YAHOO_FUTURES_REGEX.test(trimmed))
  ) {
    return true;
  }
  return trimmed.length >= 1 && trimmed.length <= 20 && STOCK_SYMBOL_REGEX.test(trimmed);
}

export function normalizeRatioLeg(
  raw: string,
  knownBinanceBases?: ReadonlySet<string>
): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith(RATIO_PREFIX) || trimmed.includes('/')) return null;

  // Preserve exact case for DEX symbols (Base58 pool addresses)
  if (trimmed.startsWith('DEX:')) {
    return isValidRatioLeg(trimmed) ? trimmed : null;
  }

  const upper = trimmed.toUpperCase();

  // Direct exchange-prefixed or futures or canonical Binance symbols
  if (
    upper.startsWith('KRAKEN:') ||
    upper.startsWith('KUCOIN:') ||
    upper.startsWith('OKX:')
  ) {
    return isValidRatioLeg(upper) ? upper : null;
  }

  if (TRADINGVIEW_FUTURES_REGEX.test(upper) || YAHOO_FUTURES_REGEX.test(upper)) {
    return upper;
  }

  if (BINANCE_SYMBOL_REGEX.test(upper)) {
    return upper;
  }

  // Shorthand crypto ticker (e.g. BTC -> BTCUSDT, XBT -> BTCUSDT, ETH -> ETHUSDT)
  // Never remap well-known equities/ETFs (e.g. NVDA, SPY, COIN, MSTR)
  const resolvedBase = upper === 'XBT' ? 'BTC' : upper;
  if (
    !WELL_KNOWN_STOCK_TICKERS.has(resolvedBase) &&
    (COMMON_CRYPTO_SHORTHANDS.has(upper) ||
      (knownBinanceBases ? knownBinanceBases.has(resolvedBase) : false))
  ) {
    const candidate = `${resolvedBase}USDT`;
    if (BINANCE_SYMBOL_REGEX.test(candidate)) {
      return candidate;
    }
  }

  if (isValidRatioLeg(upper)) {
    return upper;
  }

  return null;
}

export function isRatioSymbol(symbol: unknown): boolean {
  if (typeof symbol !== 'string') return false;
  if (!symbol.startsWith(RATIO_PREFIX) || symbol.length > MAX_RATIO_SYMBOL_LENGTH) return false;
  const match = RATIO_SYMBOL_REGEX.exec(symbol);
  if (!match) return false;
  const [, num, den] = match;
  if (!num || !den || num === den) return false;
  return isValidRatioLeg(num) && isValidRatioLeg(den);
}

export function formatRatioLegLabel(leg: string): string {
  if (isDexSymbol(leg) || isKrakenSymbol(leg) || isKucoinSymbol(leg) || isOkxSymbol(leg)) {
    return formatSymbolDisplay(leg);
  }
  return leg;
}

export function formatRatioDisplay(symbol: string): string {
  const parsed = parseRatioSymbol(symbol);
  if (!parsed) return symbol;
  return parsed.displayLabel;
}

export function parseRatioSymbol(symbol: unknown): ParsedRatioSymbol | null {
  if (typeof symbol !== 'string') return null;
  const trimmed = symbol.trim();
  if (!trimmed.startsWith(RATIO_PREFIX) || trimmed.length > MAX_RATIO_SYMBOL_LENGTH) return null;
  const match = RATIO_SYMBOL_REGEX.exec(trimmed);
  if (!match) return null;

  const rawNum = match[1];
  const rawDen = match[2];
  const numerator = rawNum.startsWith('DEX:') ? rawNum : rawNum.toUpperCase();
  const denominator = rawDen.startsWith('DEX:') ? rawDen : rawDen.toUpperCase();

  if (!isValidRatioLeg(numerator) || !isValidRatioLeg(denominator)) return null;
  if (numerator === denominator) return null;

  const canonical = `${RATIO_PREFIX}${numerator}/${denominator}`;
  if (canonical.length > MAX_RATIO_SYMBOL_LENGTH) return null;

  return {
    numerator,
    denominator,
    canonical,
    displayLabel: `${formatRatioLegLabel(numerator)} / ${formatRatioLegLabel(denominator)}`,
  };
}

export function buildRatioSymbol(
  numeratorRaw: string,
  denominatorRaw: string,
  knownBinanceBases?: ReadonlySet<string>
): string | null {
  const numerator = normalizeRatioLeg(numeratorRaw, knownBinanceBases);
  const denominator = normalizeRatioLeg(denominatorRaw, knownBinanceBases);
  if (!numerator || !denominator || numerator === denominator) return null;
  const candidate = `${RATIO_PREFIX}${numerator}/${denominator}`;
  return isRatioSymbol(candidate) ? candidate : null;
}

/**
 * Parses a user-typed expression like `BTC / NVDA`, `BTCUSDT/NVDA`, `ETH/BTC`,
 * `NVDA/SPY`, or `RATIO:BTCUSDT/NVDA` into a canonical `ParsedRatioSymbol`.
 *
 * Intentionally returns `null` for standard spot pairs such as `BTC/USD`, `ETH/USDT`,
 * `HYPE/USDT`, `XBT/USD`, or `BTC/EUR` so normal single-asset lookup stays intact.
 */
export function parseRatioSearchExpression(
  rawQuery: string,
  knownBinanceBases?: ReadonlySet<string>
): ParsedRatioSymbol | null {
  if (typeof rawQuery !== 'string') return null;
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  // Direct canonical ratio format
  if (trimmed.toUpperCase().startsWith(RATIO_PREFIX)) {
    const rest = trimmed.slice(RATIO_PREFIX.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0 || slashIdx !== rest.lastIndexOf('/')) return null;
    const rawA = rest.slice(0, slashIdx).trim();
    const rawB = rest.slice(slashIdx + 1).trim();
    const canonical = buildRatioSymbol(rawA, rawB, knownBinanceBases);
    return canonical ? parseRatioSymbol(canonical) : null;
  }

  if (!trimmed.includes('/')) return null;
  const parts = trimmed.split('/');
  if (parts.length !== 2) return null;

  const leftRaw = parts[0].trim();
  const rightRaw = parts[1].trim();
  if (!leftRaw || !rightRaw) return null;

  const leftUpper = leftRaw.toUpperCase();
  const rightUpper = rightRaw.toUpperCase();

  // Do NOT hijack standard spot crypto pairs like BTC/USD, ETH/USDT, BTC/EUR, HYPE/USDT
  if (
    STANDARD_SPOT_QUOTES.has(rightUpper) &&
    !leftUpper.includes(':') &&
    normalizeBinanceSymbol(`${leftUpper}/${rightUpper}`) !== null
  ) {
    return null;
  }

  const canonical = buildRatioSymbol(leftRaw, rightRaw, knownBinanceBases);
  return canonical ? parseRatioSymbol(canonical) : null;
}

/**
 * Dynamically infers klinecharts display precision from a ratio's magnitude,
 * supporting up to 8 decimals for inverted pairs like `NVDA / BTCUSDT` (~0.0014 -> 6)
 * or low-value alt/BTC ratios (~0.000045 -> 8).
 */
export function inferRatioPricePrecision(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 4;
  const abs = Math.abs(price);
  if (abs >= 100) return 2;
  if (abs >= 10) return 3;
  if (abs >= 1) return 4;
  if (abs >= 0.01) return 5;
  if (abs >= 0.001) return 6;
  if (abs >= 0.0001) return 7;
  return 8;
}

export interface RatioOhlcInput {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export function inferRatioPrecisionFromBars(bars: readonly RatioOhlcInput[]): number {
  for (let i = bars.length - 1; i >= 0; i--) {
    const close = bars[i]?.close;
    if (Number.isFinite(close) && close > 0) {
      return inferRatioPricePrecision(close);
    }
  }
  return 4;
}

export function isDailyOrHigherInterval(interval: TimeframeInterval): boolean {
  return interval === '1d' || interval === '1w' || interval === '1M';
}

export function getIntervalMs(interval: TimeframeInterval): number {
  switch (interval) {
    case '1m':
      return 60_000;
    case '5m':
      return 5 * 60_000;
    case '15m':
      return 15 * 60_000;
    case '1h':
      return 60 * 60_000;
    case '4h':
      return 4 * 60 * 60_000;
    case '1d':
      return 24 * 60 * 60_000;
    case '1w':
      return 7 * 24 * 60 * 60_000;
    case '1M':
      return 30 * 24 * 60 * 60_000;
  }
}

/**
 * Normalizes a UTC timestamp into a calendar bucket key for daily/weekly/monthly
 * cross-asset alignment so crypto (00:00 UTC) and Yahoo Finance stock/futures bars
 * (13:30/14:30/04:00 UTC) match on the exact trading date/week/month.
 */
export function getUtcCalendarKey(timestamp: number, interval: '1d' | '1w' | '1M'): string {
  const d = new Date(timestamp);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();

  if (interval === '1M') {
    return `${year}-${String(month + 1).padStart(2, '0')}`;
  }

  if (interval === '1w') {
    // ISO week anchored to UTC Monday. If a provider timestamps a weekly bar late Sunday (>= 20:00 UTC),
    // treat it as belonging to the incoming Monday week.
    const adjustedMs =
      d.getUTCDay() === 0 && d.getUTCHours() >= 20 ? timestamp + 6 * 3600_000 : timestamp;
    const adj = new Date(adjustedMs);
    const diffToMonday = (adj.getUTCDay() + 6) % 7;
    const monday = new Date(
      Date.UTC(adj.getUTCFullYear(), adj.getUTCMonth(), adj.getUTCDate() - diffToMonday)
    );
    return `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
  }

  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getCalendarKeyTimestamp(key: string, interval: '1d' | '1w' | '1M'): number {
  const parts = key.split('-').map((p) => Number(p));
  if (interval === '1M') {
    return Date.UTC(parts[0], (parts[1] || 1) - 1, 1);
  }
  return Date.UTC(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
}

function isPositiveFinite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function sanitizeBarList(bars: readonly RatioOhlcInput[]): OhlcBar[] {
  const valid: OhlcBar[] = [];
  for (const bar of bars) {
    if (
      !bar ||
      !Number.isFinite(bar.timestamp) ||
      !isPositiveFinite(bar.open) ||
      !isPositiveFinite(bar.high) ||
      !isPositiveFinite(bar.low) ||
      !isPositiveFinite(bar.close)
    ) {
      continue;
    }
    valid.push({
      timestamp: Math.trunc(bar.timestamp),
      open: bar.open,
      high: Math.max(bar.high, bar.open, bar.close),
      low: Math.min(bar.low, bar.open, bar.close),
      close: bar.close,
      volume: typeof bar.volume === 'number' && Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume : 0,
    });
  }
  valid.sort((a, b) => a.timestamp - b.timestamp);
  const deduped: OhlcBar[] = [];
  for (const bar of valid) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timestamp === bar.timestamp) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

/**
 * Computes a zero/NaN-guarded ratio OHLC bar from barA / barB.
 * When `flatB` is true (carried-forward weekend/holiday close), divides all of A's
 * OHLC cleanly by `barB.close`. When both bars have intrabar range, uses bounded
 * wick estimation (`highA / max(openB, closeB)` and `max(openA, closeA) / lowB`)
 * so non-simultaneous opposite wicks cannot create distorted spikes.
 */
export function computeGuardedRatioBar(
  barA: RatioOhlcInput,
  barB: RatioOhlcInput,
  timestamp: number,
  flatB = false
): OhlcBar | null {
  if (
    !isPositiveFinite(barA.open) ||
    !isPositiveFinite(barA.high) ||
    !isPositiveFinite(barA.low) ||
    !isPositiveFinite(barA.close) ||
    !isPositiveFinite(barB.close)
  ) {
    return null;
  }

  if (flatB) {
    const denom = barB.close;
    const open = barA.open / denom;
    const close = barA.close / denom;
    const high = Math.max(open, close, barA.high / denom);
    const low = Math.min(open, close, barA.low / denom);
    if (!isPositiveFinite(open) || !isPositiveFinite(high) || !isPositiveFinite(low) || !isPositiveFinite(close)) {
      return null;
    }
    return {
      timestamp,
      open,
      high,
      low,
      close,
      volume:
        typeof barA.volume === 'number' && Number.isFinite(barA.volume) && barA.volume >= 0
          ? barA.volume
          : 0,
    };
  }

  if (!isPositiveFinite(barB.open) || !isPositiveFinite(barB.high) || !isPositiveFinite(barB.low)) {
    return computeGuardedRatioBar(barA, barB, timestamp, true);
  }

  const open = barA.open / barB.open;
  const close = barA.close / barB.close;
  const bodyMaxA = Math.max(barA.open, barA.close);
  const bodyMinA = Math.min(barA.open, barA.close);
  const bodyMaxB = Math.max(barB.open, barB.close);
  const bodyMinB = Math.min(barB.open, barB.close);

  const high = Math.max(open, close, barA.high / bodyMaxB, bodyMaxA / barB.low);
  const low = Math.min(open, close, barA.low / bodyMinB, bodyMinA / barB.high);

  if (!isPositiveFinite(open) || !isPositiveFinite(high) || !isPositiveFinite(low) || !isPositiveFinite(close)) {
    return null;
  }

  return {
    timestamp,
    open,
    high,
    low,
    close,
    volume:
      typeof barA.volume === 'number' && Number.isFinite(barA.volume) && barA.volume >= 0
        ? barA.volume
        : 0,
  };
}

/**
 * Aligns two OHLC bar series (`barsA` / `barsB`) across crypto, stocks, and futures:
 * - On `1d`, `1w`, `1M`: aligns by normalized UTC calendar date/week/month (NOT raw ms equality)
 *   and carries forward the latest prior leg-B close across weekend/holiday bars when leg A trades 24/7.
 * - On intraday (`1m`, `5m`, `15m`, `1h`, `4h`): matches each leg-A bar to the most recent prior
 *   leg-B bar within a session-aware lookback window (handling Yahoo `:30` vs crypto `:00` cleanly).
 */
export function alignAndBuildRatioBars(
  rawBarsA: readonly RatioOhlcInput[],
  rawBarsB: readonly RatioOhlcInput[],
  interval: TimeframeInterval
): OhlcBar[] {
  const barsA = sanitizeBarList(rawBarsA);
  const barsB = sanitizeBarList(rawBarsB);
  if (barsA.length === 0 || barsB.length === 0) return [];

  if (interval === '1d' || interval === '1w' || interval === '1M') {
    const mapB = new Map<string, OhlcBar>();
    const keyedB: Array<{ key: string; keyTs: number; bar: OhlcBar }> = [];
    for (const b of barsB) {
      const key = getUtcCalendarKey(b.timestamp, interval);
      mapB.set(key, b);
    }
    for (const [key, bar] of mapB.entries()) {
      keyedB.push({ key, keyTs: getCalendarKeyTimestamp(key, interval), bar });
    }
    keyedB.sort((x, y) => x.keyTs - y.keyTs);

    const maxCarryGapMs =
      interval === '1d'
        ? 14 * 24 * 60 * 60_000
        : interval === '1w'
          ? 35 * 24 * 60 * 60_000
          : 65 * 24 * 60 * 60_000;

    const result: OhlcBar[] = [];
    let bIdx = 0;
    let lastB: { key: string; keyTs: number; bar: OhlcBar } | null = null;

    // Deduplicate A by calendar key (keeping latest bar per calendar date/week/month)
    const keyedA: Array<{ key: string; keyTs: number; bar: OhlcBar }> = [];
    const seenA = new Map<string, number>();
    for (const a of barsA) {
      const key = getUtcCalendarKey(a.timestamp, interval);
      const entry = { key, keyTs: getCalendarKeyTimestamp(key, interval), bar: a };
      const existingIdx = seenA.get(key);
      if (existingIdx !== undefined) {
        keyedA[existingIdx] = entry;
      } else {
        seenA.set(key, keyedA.length);
        keyedA.push(entry);
      }
    }

    for (const aEntry of keyedA) {
      while (bIdx < keyedB.length && keyedB[bIdx].keyTs <= aEntry.keyTs) {
        lastB = keyedB[bIdx];
        bIdx++;
      }
      if (!lastB) continue;

      const isExactDateMatch = lastB.key === aEntry.key;
      if (!isExactDateMatch && aEntry.keyTs - lastB.keyTs > maxCarryGapMs) {
        continue;
      }

      const ratioBar = computeGuardedRatioBar(
        aEntry.bar,
        lastB.bar,
        aEntry.bar.timestamp,
        !isExactDateMatch
      );
      if (ratioBar) {
        result.push(ratioBar);
      }
    }

    return result;
  }

  // Intraday alignment (1m, 5m, 15m, 1h, 4h):
  // Match each leg-A bar to the most recent prior leg-B bar (tB <= tA) within a session-aware window.
  // For 1h (Yahoo :30 vs crypto :00), delta is 30m = 0.5 * intervalMs, well inside 1.5 * intervalMs.
  const intervalMs = getIntervalMs(interval);
  const sessionLookbackMs =
    interval === '1m' || interval === '5m' || interval === '15m'
      ? Math.max(intervalMs * 2, 15 * 60_000)
      : Math.round(intervalMs * 1.5);

  const buildWithLookback = (maxLookbackMs: number): OhlcBar[] => {
    const out: OhlcBar[] = [];
    let bIdx = 0;
    let lastB: OhlcBar | null = null;
    let lastUsedBTimestamp = -1;

    for (const barA of barsA) {
      while (bIdx < barsB.length && barsB[bIdx].timestamp <= barA.timestamp) {
        lastB = barsB[bIdx];
        bIdx++;
      }
      if (!lastB) continue;

      const ageMs = barA.timestamp - lastB.timestamp;
      if (ageMs < 0 || ageMs > maxLookbackMs) continue;

      const isFreshMatch = lastB.timestamp !== lastUsedBTimestamp && ageMs <= intervalMs;
      const ratioBar = computeGuardedRatioBar(barA, lastB, barA.timestamp, !isFreshMatch);
      if (ratioBar) {
        out.push(ratioBar);
        lastUsedBTimestamp = lastB.timestamp;
      }
    }
    return out;
  };

  const sessionAligned = buildWithLookback(sessionLookbackMs);
  if (sessionAligned.length > 0) {
    return sessionAligned;
  }

  // Fallback for wide timezone offsets or sparse sessions: carry forward up to 72h
  return buildWithLookback(72 * 60 * 60_000);
}

/**
 * Aligns a secondary symbol's close prices onto the main chart's bar array (`mainBars`)
 * for `% Performance Overlay` rendering.
 * Returns an array of exact length `mainBars.length`, with `null` before the overlay's
 * history begins and carried-forward closes across weekends/holidays/closed sessions.
 */
export function alignOverlayCloseSeries(
  mainBars: readonly RatioOhlcInput[],
  rawOverlayBars: readonly RatioOhlcInput[],
  interval: TimeframeInterval
): Array<number | null> {
  if (mainBars.length === 0) return [];
  const overlayBars = sanitizeBarList(rawOverlayBars);
  if (overlayBars.length === 0) return mainBars.map(() => null);

  if (interval === '1d' || interval === '1w' || interval === '1M') {
    const mapO = new Map<string, number>();
    for (const bar of overlayBars) {
      mapO.set(getUtcCalendarKey(bar.timestamp, interval), bar.close);
    }
    const keyedO = Array.from(mapO.entries())
      .map(([key, close]) => ({ key, keyTs: getCalendarKeyTimestamp(key, interval), close }))
      .sort((a, b) => a.keyTs - b.keyTs);

    const out: Array<number | null> = new Array(mainBars.length).fill(null);
    let oIdx = 0;
    let lastClose: number | null = null;

    for (let i = 0; i < mainBars.length; i++) {
      const mKey = getUtcCalendarKey(mainBars[i].timestamp, interval);
      const mKeyTs = getCalendarKeyTimestamp(mKey, interval);
      while (oIdx < keyedO.length && keyedO[oIdx].keyTs <= mKeyTs) {
        lastClose = keyedO[oIdx].close;
        oIdx++;
      }
      out[i] = lastClose;
    }
    return out;
  }

  // Intraday: match most recent prior overlay bar (tO <= tMain), carrying forward across closed sessions
  const out: Array<number | null> = new Array(mainBars.length).fill(null);
  let oIdx = 0;
  let lastClose: number | null = null;
  for (let i = 0; i < mainBars.length; i++) {
    const tMain = mainBars[i].timestamp;
    while (oIdx < overlayBars.length && overlayBars[oIdx].timestamp <= tMain) {
      lastClose = overlayBars[oIdx].close;
      oIdx++;
    }
    out[i] = lastClose;
  }
  return out;
}

/**
 * Computes a live zero/NaN-guarded `TickerQuote` for a ratio symbol from its two leg quotes.
 */
export function computeRatioQuote(
  canonicalSymbol: string,
  quoteA: TickerQuote | null | undefined,
  quoteB: TickerQuote | null | undefined,
  now = Date.now()
): TickerQuote | null {
  if (!quoteA || !quoteB) return null;
  if (!isPositiveFinite(quoteA.price) || !isPositiveFinite(quoteB.price)) return null;

  const price = quoteA.price / quoteB.price;
  if (!isPositiveFinite(price)) return null;

  const baselineA =
    isPositiveFinite(quoteA.utcDayOpen)
      ? quoteA.utcDayOpen
      : isPositiveFinite(quoteA.previousClose)
        ? quoteA.previousClose
        : Number.isFinite(quoteA.changePct) && quoteA.changePct > -99.9
          ? quoteA.price / (1 + quoteA.changePct / 100)
          : null;

  const baselineB =
    isPositiveFinite(quoteB.utcDayOpen)
      ? quoteB.utcDayOpen
      : isPositiveFinite(quoteB.previousClose)
        ? quoteB.previousClose
        : Number.isFinite(quoteB.changePct) && quoteB.changePct > -99.9
          ? quoteB.price / (1 + quoteB.changePct / 100)
          : null;

  let baselineRatio: number | undefined;
  let changePct = 0;
  let priceChange: number | undefined;

  if (isPositiveFinite(baselineA) && isPositiveFinite(baselineB)) {
    const ratioBase = baselineA / baselineB;
    if (isPositiveFinite(ratioBase)) {
      baselineRatio = ratioBase;
      priceChange = price - ratioBase;
      changePct = ((price - ratioBase) / ratioBase) * 100;
    }
  } else if (Number.isFinite(quoteA.changePct) && Number.isFinite(quoteB.changePct)) {
    const denomFactor = 1 + quoteB.changePct / 100;
    if (denomFactor > 0.001) {
      changePct = ((1 + quoteA.changePct / 100) / denomFactor - 1) * 100;
    }
  }

  return {
    symbol: canonicalSymbol,
    price,
    changePct: Number.isFinite(changePct) ? changePct : 0,
    ...(priceChange !== undefined && Number.isFinite(priceChange) ? { priceChange } : {}),
    ...(baselineRatio !== undefined ? { previousClose: baselineRatio, utcDayOpen: baselineRatio } : {}),
    name: formatRatioDisplay(canonicalSymbol),
    exchange: 'RATIO',
    updatedAt: Math.max(quoteA.updatedAt || 0, quoteB.updatedAt || 0, now),
  };
}

export function isStockOrFuturesLeg(symbol: string): boolean {
  return isStockSymbol(symbol) || isFuturesSymbol(symbol);
}
