import React, { useEffect, useMemo, useState } from 'react';
import {
  getChartMarkerDataUri,
  getChartMarkerLabel,
  normalizeChartMarkerSymbol,
} from '../utils/chartMarkerIcons';
import {
  getCachedFluentEmojiUrl,
  getFluentEmojiCandidateUrls,
  markFluentEmojiFailed,
  markFluentEmojiResolved,
} from '../utils/fluentEmoji';

interface ChartMarkerIconProps {
  symbol: string;
  size?: number;
  className?: string;
  decorative?: boolean;
  labelOverride?: string;
  loading?: 'lazy' | 'eager';
}

export function ChartMarkerIcon({
  symbol,
  size = 20,
  className = '',
  decorative = true,
  labelOverride,
  loading = 'lazy',
}: ChartMarkerIconProps) {
  const canonical = normalizeChartMarkerSymbol(symbol);
  const candidates = useMemo(() => getFluentEmojiCandidateUrls(canonical), [canonical]);
  const cachedUrl = getCachedFluentEmojiUrl(canonical);

  const [candidateIndex, setCandidateIndex] = useState<number>(() => {
    if (cachedUrl === null) return candidates.length;
    if (typeof cachedUrl === 'string') {
      const idx = candidates.indexOf(cachedUrl);
      return idx >= 0 ? idx : 0;
    }
    return 0;
  });

  useEffect(() => {
    const cached = getCachedFluentEmojiUrl(canonical);
    if (cached === null) {
      setCandidateIndex(candidates.length);
    } else if (typeof cached === 'string') {
      const idx = candidates.indexOf(cached);
      setCandidateIndex(idx >= 0 ? idx : 0);
    } else {
      setCandidateIndex(0);
    }
  }, [canonical, candidates]);

  const label = labelOverride || getChartMarkerLabel(canonical);
  const activeFluentUrl = candidateIndex < candidates.length ? candidates[candidateIndex] : null;

  if (activeFluentUrl) {
    return (
      <img
        src={activeFluentUrl}
        width={size}
        height={size}
        alt={decorative ? '' : label}
        aria-hidden={decorative || undefined}
        draggable={false}
        loading={loading}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => markFluentEmojiResolved(canonical, activeFluentUrl)}
        onError={() => {
          const nextIdx = candidateIndex + 1;
          if (nextIdx >= candidates.length) {
            markFluentEmojiFailed(canonical);
          }
          setCandidateIndex(nextIdx);
        }}
        className={`inline-block shrink-0 object-contain select-none drop-shadow-[0_1.5px_3px_rgba(0,0,0,0.62)] ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  // Fallback 1: Crisp hand-authored vector SVG for built-in trading icons
  const svgFallbackUri = getChartMarkerDataUri(canonical);
  if (svgFallbackUri) {
    return (
      <img
        src={svgFallbackUri}
        width={size}
        height={size}
        alt={decorative ? '' : label}
        aria-hidden={decorative || undefined}
        draggable={false}
        className={`inline-block shrink-0 object-contain select-none drop-shadow-[0_1.5px_2.5px_rgba(0,0,0,0.68)] ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  // Fallback 2: Crisp scalable Unicode glyph if offline and no custom SVG exists
  return (
    <span
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : label}
      className={`inline-flex shrink-0 items-center justify-center leading-none select-none ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.84),
        filter: 'drop-shadow(0 1.5px 2.5px rgba(0, 0, 0, 0.65))',
      }}
    >
      {canonical || symbol}
    </span>
  );
}
