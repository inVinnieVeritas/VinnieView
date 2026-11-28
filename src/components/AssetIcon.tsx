import React, { useEffect, useMemo, useState } from 'react';
import type { AssetType } from '../types/trading';
import { extractBaseTicker, isStockSymbol } from '../utils/market';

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

function isValidImageUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\/.+/i.test(url.trim());
}

/**
 * Circular asset icon with graceful 4-tier fallback:
 * 1. Explicit `logoUrl` (e.g., GeckoTerminal / DexScreener DEX token image)
 * 2. GMWalletApp branded crypto SVG
 * 3. SpotHQ cryptocurrency-icons color SVG
 * 4. Deterministic colored circular initials badge (used directly for Stocks & ETFs)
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
    () => extractBaseTicker(symbol, resolvedType),
    [symbol, resolvedType]
  );
  const baseSlug = baseTicker.toLowerCase();

  const candidates = useMemo(() => {
    const urls: string[] = [];
    if (isValidImageUrl(logoUrl)) {
      urls.push(logoUrl!.trim());
    }
    if (resolvedType === 'crypto' && /^[a-z0-9]{1,12}$/.test(baseSlug)) {
      urls.push(
        `https://cdn.jsdelivr.net/gh/GMWalletApp/crypto-icons@latest/assets/tokens/branded/${baseSlug}.svg`
      );
      urls.push(
        `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/svg/color/${baseSlug}.svg`
      );
    }
    return urls;
  }, [baseSlug, logoUrl, resolvedType]);

  const [stage, setStage] = useState(0);

  useEffect(() => {
    setStage(0);
  }, [symbol, logoUrl, resolvedType]);

  const activeUrl = candidates[stage];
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
        onError={() => setStage((prev) => prev + 1)}
        className="h-full w-full object-cover"
      />
    </span>
  );
}
