import { formatPercent, inferPricePrecision } from './market.ts';

export interface MobileWatchlistChangeDisplay {
  absText: string | null;
  pctText: string;
  isUp: boolean;
  hasChange: boolean;
}

/**
 * Formats an absolute 24h/session price delta with an explicit +/- sign
 * while avoiding `-0.00` artifacts and keeping low-priced crypto deltas compact.
 * Returns `null` when no valid upstream priceChange is available (never fabricates).
 */
export function formatSignedPriceChange(
  priceChange: number | undefined,
  precision?: number,
  referencePrice?: number
): string | null {
  if (priceChange === undefined || !Number.isFinite(priceChange)) {
    return null;
  }

  const inferredRef =
    referencePrice !== undefined && Number.isFinite(referencePrice) && referencePrice > 0
      ? referencePrice
      : Math.abs(priceChange);

  const dec =
    precision !== undefined && Number.isFinite(precision)
      ? Math.max(0, Math.min(8, Math.trunc(precision)))
      : inferPricePrecision(inferredRef);

  const absVal = Math.abs(priceChange);
  const rounded = Number(absVal.toFixed(dec));
  if (rounded === 0) {
    const zeroDecimals = Math.min(dec, 4);
    return (0).toLocaleString('en-US', {
      minimumFractionDigits: zeroDecimals,
      maximumFractionDigits: zeroDecimals,
    });
  }

  const sign = priceChange > 0 ? '+' : '-';
  const minDecimals = dec <= 4 ? dec : Math.min(2, dec);
  const formattedAbs = absVal.toLocaleString('en-US', {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: dec,
  });

  return `${sign}${formattedAbs}`;
}

/**
 * Formats the mobile Watchlist change line (`absText` + `pctText`) using only
 * real ticker quote fields without inventing missing absolute deltas.
 */
export function formatMobileWatchlistChange(params: {
  changePct?: number;
  priceChange?: number;
  precision?: number;
  referencePrice?: number;
}): MobileWatchlistChangeDisplay {
  const { changePct, priceChange, precision, referencePrice } = params;
  const hasPct = changePct !== undefined && Number.isFinite(changePct);
  const hasAbs = priceChange !== undefined && Number.isFinite(priceChange);

  const absText = hasAbs
    ? formatSignedPriceChange(priceChange, precision, referencePrice)
    : null;
  const pctText = hasPct ? formatPercent(changePct) : '—';
  const directionalVal = hasPct ? changePct! : hasAbs ? priceChange! : 0;

  return {
    absText,
    pctText,
    isUp: directionalVal >= 0,
    hasChange: hasPct || hasAbs,
  };
}

/**
 * Maps a drag-and-drop operation within a (possibly flag-filtered) section
 * strictly back to valid underlying full-watchlist indices.
 */
export function resolveFilteredReorderTarget(
  visibleSectionWatchlistIndices: readonly number[],
  draggedWatchlistIndex: number,
  targetWatchlistIndex: number
): { fromIndex: number; toIndex: number } | null {
  if (visibleSectionWatchlistIndices.length < 2) return null;
  if (draggedWatchlistIndex === targetWatchlistIndex) return null;
  if (!visibleSectionWatchlistIndices.includes(draggedWatchlistIndex)) return null;
  if (!visibleSectionWatchlistIndices.includes(targetWatchlistIndex)) return null;
  return {
    fromIndex: draggedWatchlistIndex,
    toIndex: targetWatchlistIndex,
  };
}

export interface TouchDragRowBand {
  watchlistIndex: number;
  top: number;
  bottom: number;
}

/**
 * Resolves which visible sibling row's full-watchlist index corresponds to a vertical
 * pointer position during mobile Edit-mode touch reordering.
 */
export function resolveTouchDragTargetIndex(
  rowBands: readonly TouchDragRowBand[],
  clientY: number,
  fallbackWatchlistIndex: number
): number {
  if (rowBands.length === 0 || !Number.isFinite(clientY)) {
    return fallbackWatchlistIndex;
  }

  if (clientY <= rowBands[0].top) {
    return rowBands[0].watchlistIndex;
  }

  const last = rowBands[rowBands.length - 1];
  if (clientY >= last.bottom) {
    return last.watchlistIndex;
  }

  for (let i = 0; i < rowBands.length; i++) {
    const band = rowBands[i];
    if (clientY >= band.top && clientY <= band.bottom) {
      return band.watchlistIndex;
    }
    if (i < rowBands.length - 1) {
      const next = rowBands[i + 1];
      if (clientY > band.bottom && clientY < next.top) {
        const midpoint = (band.bottom + next.top) / 2;
        return clientY < midpoint ? band.watchlistIndex : next.watchlistIndex;
      }
    }
  }

  return fallbackWatchlistIndex;
}
