export const EUR_USD_RATE_CACHE_KEY = 'vinnieview_eur_usd_rate_v1';
export const EUR_USD_RATE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const FRANKFURTER_EUR_USD_URL = 'https://api.frankfurter.dev/v2/rate/eur/usd';
export const BINANCE_EURUSDT_URL =
  'https://data-api.binance.vision/api/v3/ticker/price?symbol=EURUSDT';

export type EurUsdRateSource = 'frankfurter' | 'EURUSDT';

export interface EurUsdRateInfo {
  /** USD per 1 EUR (e.g. 1.0710 means 1 EUR = 1.0710 USD, so eur = usd / rate). */
  rate: number;
  /** ISO calendar date string (YYYY-MM-DD) for the reference rate. */
  date: string;
  source: EurUsdRateSource;
  fetchedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface FetchEurUsdRateOptions {
  fetchImpl?: typeof fetch;
  storage?: StorageLike | null;
  nowMs?: number;
  ttlMs?: number;
  /** Bypass module-level in-memory memoization (primarily for deterministic unit tests). */
  bypassMemoryCache?: boolean;
}

let memoryRateCache: EurUsdRateInfo | null = null;
let inFlightRatePromise: Promise<EurUsdRateInfo | null> | null = null;

function formatUtcDate(nowMs: number): string {
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  return new Date(safeMs).toISOString().slice(0, 10);
}

function normalizeRateDate(raw: unknown, fallbackNowMs: number): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  return formatUtcDate(fallbackNowMs);
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return null;
}

export function sanitizeCachedEurUsdRate(raw: unknown): EurUsdRateInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rate = obj.rate;
  const fetchedAt = obj.fetchedAt;
  const source = obj.source;
  const date = obj.date;

  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
  if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
  if (source !== 'frankfurter' && source !== 'EURUSDT') return null;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) return null;

  return {
    rate,
    date: date.trim(),
    source,
    fetchedAt,
  };
}

/**
 * Validates Frankfurter v2 response `{ date, base, quote, rate }`
 * where `base === 'EUR'`, `quote === 'USD'`, and `rate` is positive & finite.
 */
export function parseFrankfurterEurUsdPayload(
  payload: unknown,
  nowMs = Date.now()
): EurUsdRateInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const base = typeof obj.base === 'string' ? obj.base.trim().toUpperCase() : '';
  const quote = typeof obj.quote === 'string' ? obj.quote.trim().toUpperCase() : '';
  const rate = obj.rate;

  if (base !== 'EUR' || quote !== 'USD') return null;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;

  return {
    rate,
    date: normalizeRateDate(obj.date, nowMs),
    source: 'frankfurter',
    fetchedAt: nowMs,
  };
}

/**
 * Validates Binance public market-data fallback `{ symbol: 'EURUSDT', price: '...' }`.
 */
export function parseBinanceEurUsdtPayload(
  payload: unknown,
  nowMs = Date.now()
): EurUsdRateInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim().toUpperCase() : '';
  if (symbol !== 'EURUSDT') return null;

  const parsed =
    typeof obj.price === 'number'
      ? obj.price
      : typeof obj.price === 'string' && obj.price.trim().length > 0
        ? Number(obj.price.trim())
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return null;

  return {
    rate: parsed,
    date: formatUtcDate(nowMs),
    source: 'EURUSDT',
    fetchedAt: nowMs,
  };
}

export function readCachedEurUsdRate(
  storage: StorageLike | null = getDefaultStorage()
): EurUsdRateInfo | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(EUR_USD_RATE_CACHE_KEY);
    if (!raw) return null;
    return sanitizeCachedEurUsdRate(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeCachedEurUsdRate(
  entry: EurUsdRateInfo,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(EUR_USD_RATE_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function isEurUsdRateFresh(
  cached: EurUsdRateInfo | null,
  nowMs = Date.now(),
  ttlMs = EUR_USD_RATE_TTL_MS
): boolean {
  if (!cached) return false;
  if (!Number.isFinite(nowMs) || !Number.isFinite(ttlMs) || ttlMs <= 0) return false;
  const age = nowMs - cached.fetchedAt;
  return age >= 0 && age < ttlMs;
}

export function getSynchronouslyCachedEurUsdRate(
  nowMs = Date.now(),
  storage: StorageLike | null = getDefaultStorage()
): EurUsdRateInfo | null {
  if (memoryRateCache && isEurUsdRateFresh(memoryRateCache, nowMs)) {
    return memoryRateCache;
  }
  const stored = readCachedEurUsdRate(storage);
  if (stored) {
    memoryRateCache = stored;
    return stored;
  }
  return memoryRateCache;
}

export function resetEurUsdRateMemoryCacheForTests(): void {
  memoryRateCache = null;
  inFlightRatePromise = null;
}

async function fetchJsonSafely(
  url: string,
  fetchImpl: typeof fetch
): Promise<unknown | null> {
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Fetches or returns the cached EUR/USD spot reference rate.
 * - Returns cached rate immediately when within the 6-hour TTL.
 * - Primary source: Frankfurter v2 (`https://api.frankfurter.dev/v2/rate/eur/usd`).
 * - If Frankfurter fails: reuses stale cached rate if available, otherwise tries
 *   Binance public market-data `EURUSDT` ticker.
 * - Fails silently to `null` with zero thrown errors if no valid rate is available.
 */
export async function fetchEurUsdRate(
  options?: FetchEurUsdRateOptions
): Promise<EurUsdRateInfo | null> {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? EUR_USD_RATE_TTL_MS;
  const storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
  const fetchImpl = options?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  const useSharedMemory = !options?.bypassMemoryCache && options?.fetchImpl === undefined;

  if (useSharedMemory && isEurUsdRateFresh(memoryRateCache, nowMs, ttlMs)) {
    return memoryRateCache;
  }

  const cached = readCachedEurUsdRate(storage);
  if (isEurUsdRateFresh(cached, nowMs, ttlMs)) {
    if (useSharedMemory) {
      memoryRateCache = cached;
    }
    return cached;
  }

  if (useSharedMemory && inFlightRatePromise) {
    return inFlightRatePromise;
  }

  const runFetch = async (): Promise<EurUsdRateInfo | null> => {
    if (!fetchImpl) {
      return cached;
    }

    const frankfurterPayload = await fetchJsonSafely(FRANKFURTER_EUR_USD_URL, fetchImpl);
    const parsedPrimary = parseFrankfurterEurUsdPayload(frankfurterPayload, nowMs);
    if (parsedPrimary) {
      writeCachedEurUsdRate(parsedPrimary, storage);
      if (useSharedMemory) {
        memoryRateCache = parsedPrimary;
      }
      return parsedPrimary;
    }

    // If Frankfurter failed and we already have a cached rate, preserve it rather than failing
    if (cached) {
      if (useSharedMemory) {
        memoryRateCache = cached;
      }
      return cached;
    }

    // Optional fallback only when Frankfurter fails and no cached rate exists
    const binancePayload = await fetchJsonSafely(BINANCE_EURUSDT_URL, fetchImpl);
    const parsedFallback = parseBinanceEurUsdtPayload(binancePayload, nowMs);
    if (parsedFallback) {
      writeCachedEurUsdRate(parsedFallback, storage);
      if (useSharedMemory) {
        memoryRateCache = parsedFallback;
      }
      return parsedFallback;
    }

    return null;
  };

  if (useSharedMemory) {
    inFlightRatePromise = runFetch().finally(() => {
      inFlightRatePromise = null;
    });
    return inFlightRatePromise;
  }

  return runFetch();
}

/**
 * Converts a USD amount to EUR using USD-per-1-EUR `eurUsdRate` (`eur = usd / rate`).
 */
export function convertUsdToEur(usdAmount: number, eurUsdRate: number): number | null {
  if (!Number.isFinite(usdAmount) || !Number.isFinite(eurUsdRate) || eurUsdRate <= 0) {
    return null;
  }
  return usdAmount / eurUsdRate;
}

/**
 * Formats a passive EUR equivalent reference label (`≈ €X,XXX.XX` or `≈ ±€X.XX`).
 * Returns `null` whenever Privacy mode is active or no valid rate/amount is available.
 */
export function formatEurEquivalent(
  usdAmount: number,
  eurUsdRate: number | null,
  options?: {
    signed?: boolean;
    privacyMode?: boolean;
    decimals?: number;
  }
): string | null {
  if (options?.privacyMode) return null;
  if (eurUsdRate === null) return null;

  const eur = convertUsdToEur(usdAmount, eurUsdRate);
  if (eur === null) return null;

  const decimals = options?.decimals ?? 2;
  const rounded = Math.abs(eur) < 0.5 * Math.pow(10, -decimals) ? 0 : eur;
  const absFormatted = Math.abs(rounded).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  if (options?.signed) {
    const sign = rounded >= 0 ? '+' : '-';
    return `≈ ${sign}€${absFormatted}`;
  }

  return rounded < 0 ? `≈ -€${absFormatted}` : `≈ €${absFormatted}`;
}

/**
 * Builds the subtle hover tooltip describing the active EUR/USD spot rate and date.
 * Returns `undefined` when Privacy mode is enabled or no valid rate is available.
 */
export function formatEurRateTooltip(
  rateInfo: EurUsdRateInfo | null,
  options?: {
    historical?: boolean;
    privacyMode?: boolean;
  }
): string | undefined {
  if (options?.privacyMode || !rateInfo) return undefined;
  const sourceNote = rateInfo.source === 'EURUSDT' ? ' · EURUSDT' : '';
  const basisNote = options?.historical
    ? 'current spot rate, not historical per-trade FX'
    : 'current spot rate';
  return `1 EUR = ${rateInfo.rate.toFixed(4)} USD · ${rateInfo.date}${sourceNote} (${basisNote})`;
}

/**
 * Builds the `title` hover tooltip for individual Assets table USD figures
 * (Holdings value / Profit/Loss), returning `undefined` in Privacy mode so
 * masked balances are never leaked.
 */
export function formatEurRowTooltip(
  usdAmount: number,
  rateInfo: EurUsdRateInfo | null,
  options?: {
    signed?: boolean;
    historical?: boolean;
    privacyMode?: boolean;
  }
): string | undefined {
  if (options?.privacyMode || !rateInfo) return undefined;
  const formatted = formatEurEquivalent(usdAmount, rateInfo.rate, {
    signed: options?.signed,
    privacyMode: false,
  });
  if (!formatted) return undefined;
  const rateTooltip = formatEurRateTooltip(rateInfo, {
    historical: options?.historical,
    privacyMode: false,
  });
  return rateTooltip ? `${formatted} · ${rateTooltip}` : formatted;
}
