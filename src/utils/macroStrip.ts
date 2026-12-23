import type { MacroStripItem, MacroStripItemId } from '../types/trading';

export const CRYPTO_MACRO_ORDER: readonly MacroStripItemId[] = ['BTC'] as const;

export const TRADITIONAL_MACRO_ORDER: readonly MacroStripItemId[] = [
  'SPY',
  'QQQ',
  'GLD',
  'DXY',
  'US10Y',
] as const;

export const MACRO_STRIP_DISPLAY_ORDER: readonly MacroStripItemId[] = [
  ...CRYPTO_MACRO_ORDER,
  ...TRADITIONAL_MACRO_ORDER,
] as const;

export const MACRO_SKELETON_CRYPTO_LABELS: readonly string[] = ['BTC/USD'] as const;

export const MACRO_SKELETON_TRADITIONAL_LABELS: readonly string[] = [
  'SPY',
  'QQQ',
  'GLD',
  'DXY',
  '10Y Yield',
] as const;

export interface OrderedMacroStripGroups {
  crypto: MacroStripItem[];
  traditional: MacroStripItem[];
  ordered: MacroStripItem[];
}

/**
 * Orders Macro Strip items with crypto (`BTC/USD`) first right after `MACRO |`,
 * followed by a divider and traditional macro benchmarks
 * (`SPY`, `QQQ`, `GLD`, `DXY`, `10Y Yield`).
 */
export function orderMacroStripItems(items: readonly MacroStripItem[]): OrderedMacroStripGroups {
  const byId = new Map<MacroStripItemId, MacroStripItem>();
  for (const item of items) {
    byId.set(item.id, item);
  }

  const crypto: MacroStripItem[] = [];
  const usedIds = new Set<MacroStripItemId>();

  for (const id of CRYPTO_MACRO_ORDER) {
    const match = byId.get(id);
    if (match) {
      crypto.push(match);
      usedIds.add(id);
    }
  }

  const traditional: MacroStripItem[] = [];
  for (const id of TRADITIONAL_MACRO_ORDER) {
    const match = byId.get(id);
    if (match) {
      traditional.push(match);
      usedIds.add(id);
    }
  }

  // Preserve any future non-BTC items cleanly in the traditional group
  for (const item of items) {
    if (!usedIds.has(item.id)) {
      traditional.push(item);
    }
  }

  return {
    crypto,
    traditional,
    ordered: [...crypto, ...traditional],
  };
}

const SPOT_BTC_PAIR_REGEX = /^(BTC|XBT)([-/]?)(USD|USDT|USDC|EUR|FDUSD|BUSD|DAI)$/;

/**
 * Returns true when the active chart symbol represents spot BTC
 * (e.g., `BTCUSDT`, `BTCUSD`, `BTC-USD`, `KRAKEN:BTC-USD`, `OKX:BTC-USDT`),
 * while returning false for ratio pairs (`RATIO:BTCUSDT/NVDA`), altcoins, or equities.
 */
export function isBtcMacroSymbol(symbol: string | null | undefined): boolean {
  if (!symbol || typeof symbol !== 'string') return false;
  const upper = symbol.trim().toUpperCase();
  if (!upper) return false;
  if (upper.startsWith('RATIO:') || upper.startsWith('DEX:')) return false;

  const withoutExchange = upper.includes(':') ? upper.slice(upper.indexOf(':') + 1) : upper;
  if (withoutExchange === 'BTC' || withoutExchange === 'XBT') return true;
  return SPOT_BTC_PAIR_REGEX.test(withoutExchange);
}

export interface VsBtcSpreadDisplay {
  spreadPct: number;
  text: string;
  tone: 'up' | 'down' | 'neutral';
}

/**
 * Computes and formats the active ticker's 24h performance relative to BTC
 * (`activeChangePct - btcChangePct`), returning `null` when viewing BTC itself,
 * when not viewing a chart, or when either 24h change value is unavailable.
 */
export function computeVsBtcSpread(params: {
  activeSymbol: string | null | undefined;
  activeChangePct: number | null | undefined;
  btcChangePct: number | null | undefined;
  isChartActive?: boolean;
}): VsBtcSpreadDisplay | null {
  if (params.isChartActive === false) return null;
  if (!params.activeSymbol || isBtcMacroSymbol(params.activeSymbol)) return null;
  if (
    typeof params.activeChangePct !== 'number' ||
    !Number.isFinite(params.activeChangePct) ||
    typeof params.btcChangePct !== 'number' ||
    !Number.isFinite(params.btcChangePct)
  ) {
    return null;
  }

  const spreadPct = params.activeChangePct - params.btcChangePct;
  if (!Number.isFinite(spreadPct)) return null;

  // Avoid formatting tiny negative floating-point residuals as "-0.00%"
  if (Math.abs(spreadPct) < 0.005) {
    return {
      spreadPct: 0,
      text: 'vs BTC 0.00%',
      tone: 'neutral',
    };
  }

  const sign = spreadPct > 0 ? '+' : '';
  return {
    spreadPct,
    text: `vs BTC ${sign}${spreadPct.toFixed(2)}%`,
    tone: spreadPct > 0 ? 'up' : 'down',
  };
}
