import React, { useEffect, useMemo, useState } from 'react';
import type { AssetType } from '../types/trading';
import { extractBaseTicker, isFuturesSymbol, isStockSymbol } from '../utils/market';

interface AssetIconProps {
  symbol: string;
  assetType?: AssetType;
  logoUrl?: string;
  size?: number;
  className?: string;
}

const BADGE_PALETTE = [
  '#2962ff',
  '#089981',
  '#f59e0b',
  '#a855f7',
  '#06b6d4',
  '#ec4899',
  '#6366f1',
  '#14b8a6',
  '#f97316',
  '#3b82f6',
] as const;

function hashTickerColor(ticker: string): string {
  let hash = 0;
  for (let i = 0; i < ticker.length; i++) {
    hash = (hash * 31 + ticker.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % BADGE_PALETTE.length;
  return BADGE_PALETTE[idx];
}

function isValidImageUrl(url?: string | null): url is string {
  if (!url) return false;
  return /^https:\/\/.+/i.test(url.trim());
}

// Client-side memory cache & in-flight deduplication for /api/icon/:symbol fallback
const resolvedBackendIcons = new Map<string, string | null>();
const inflightIconRequests = new Map<string, Promise<string | null>>();

function fetchFallbackIcon(baseSymbol: string): Promise<string | null> {
  const key = baseSymbol.trim().toUpperCase();
  if (!key || !/^[A-Z0-9.\-^]{1,20}$/.test(key)) {
    return Promise.resolve(null);
  }
  if (resolvedBackendIcons.has(key)) {
    return Promise.resolve(resolvedBackendIcons.get(key) ?? null);
  }
  const existing = inflightIconRequests.get(key);
  if (existing) return existing;

  const req = fetch(`/api/icon/${encodeURIComponent(key)}`)
    .then((res) => (res.ok ? (res.json() as Promise<{ url?: string | null }>) : { url: null }))
    .then((data) => {
      const url = isValidImageUrl(data?.url) ? data.url.trim() : null;
      resolvedBackendIcons.set(key, url);
      return url;
    })
    .catch(() => {
      resolvedBackendIcons.set(key, null);
      return null;
    })
    .finally(() => {
      inflightIconRequests.delete(key);
    });

  inflightIconRequests.set(key, req);
  return req;
}

/**
 * Circular asset icon with graceful 5-tier fallback:
 * 1. Explicit `logoUrl` (e.g., GeckoTerminal / DexScreener DEX token image)
 * 2. Elbstream real Stock/ETF logo (`api.elbstream.com/logos/symbol/:ticker?format=png`)
 * 3. Elbstream modern Crypto logo (`api.elbstream.com/logos/crypto/:base?format=png`)
 * 4. Cached backend `/api/icon/:symbol` (GeckoTerminal / CoinGecko search for newer tokens)
 * 5. Deterministic colored circular initials badge
 */
export function AssetIcon({
  symbol,
  assetType,
  logoUrl,
  size = 20,
  className = '',
}: AssetIconProps) {
  const resolvedType: AssetType = assetType ?? (isStockSymbol(symbol) ? 'stock' : 'crypto');
  const baseTicker = useMemo(
    () => extractBaseTicker(symbol, resolvedType).toUpperCase(),
    [symbol, resolvedType]
  );

  const directCandidates = useMemo(() => {
    const urls: string[] = [];
    if (isValidImageUrl(logoUrl)) {
      urls.push(logoUrl.trim());
    }

    if (resolvedType === 'stock') {
      const fullTicker = symbol.trim().toUpperCase();
      // Skip market indices (e.g. ^GSPC) and continuous futures (e.g. ES1!, ES=F) that don't have company logos
      if (
        fullTicker &&
        !fullTicker.startsWith('^') &&
        !isFuturesSymbol(fullTicker) &&
        /^[A-Z0-9.\-]{1,20}$/.test(fullTicker)
      ) {
        urls.push(
          `https://api.elbstream.com/logos/symbol/${encodeURIComponent(fullTicker)}?format=png`
        );
        // If exchange-suffixed (e.g. IWDA.AS, AIR.PA), also try stripped base ticker
        const dotIdx = fullTicker.indexOf('.');
        if (dotIdx > 0) {
          const stripped = fullTicker.slice(0, dotIdx);
          if (stripped && stripped !== fullTicker) {
            urls.push(
              `https://api.elbstream.com/logos/symbol/${encodeURIComponent(stripped)}?format=png`
            );
          }
        }
      }
    } else if (/^[A-Z0-9]{1,16}$/.test(baseTicker)) {
      urls.push(
        `https://api.elbstream.com/logos/crypto/${encodeURIComponent(baseTicker)}?format=png`
      );
    }

    return urls;
  }, [baseTicker, logoUrl, resolvedType, symbol]);

  const [stage, setStage] = useState(0);
  const [backendUrl, setBackendUrl] = useState<string | null>(() => {
    if (resolvedType !== 'crypto') return null;
    return resolvedBackendIcons.get(baseTicker) ?? null;
  });
  const [backendFailed, setBackendFailed] = useState(false);

  useEffect(() => {
    setStage(0);
    setBackendFailed(false);
    setBackendUrl(resolvedType === 'crypto' ? (resolvedBackendIcons.get(baseTicker) ?? null) : null);
  }, [symbol, logoUrl, resolvedType, baseTicker]);

  // Only invoke cached /api/icon/:symbol if all direct candidates (DEX logo + Elbstream) failed
  const directExhausted = stage >= directCandidates.length;
  useEffect(() => {
    if (!directExhausted || resolvedType !== 'crypto' || backendFailed) return;
    if (resolvedBackendIcons.has(baseTicker)) {
      setBackendUrl(resolvedBackendIcons.get(baseTicker) ?? null);
      return;
    }

    let cancelled = false;
    fetchFallbackIcon(baseTicker).then((url) => {
      if (!cancelled) {
        setBackendUrl(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [directExhausted, resolvedType, baseTicker, backendFailed]);

  const activeUrl = !directExhausted
    ? directCandidates[stage]
    : !backendFailed && backendUrl
      ? backendUrl
      : undefined;

  const badgeColor = useMemo(() => hashTickerColor(baseTicker || symbol), [baseTicker, symbol]);
  const initials = (baseTicker || symbol.replace(/[^a-zA-Z0-9]/g, '') || '?')
    .slice(0, size >= 24 ? 3 : 2)
    .toUpperCase();
  const fontSize = Math.max(8, Math.round(size * (initials.length >= 3 ? 0.34 : 0.42)));

  if (!activeUrl) {
    return (
      <span
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          backgroundColor: badgeColor,
          fontSize,
        }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full font-mono font-bold tracking-tight text-white select-none ${className}`}
      >
        {initials}
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#1e222d] select-none ${className}`}
    >
      <img
        src={activeUrl}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          if (!directExhausted) {
            setStage((prev) => prev + 1);
          } else {
            setBackendFailed(true);
          }
        }}
        className="h-full w-full object-cover"
      />
    </span>
  );
}
