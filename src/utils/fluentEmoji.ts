import { normalizeChartMarkerSymbol } from './chartMarkerIcons';

export const FLUENT_EMOJI_CDN_BASE =
  'https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@latest/assets';

/**
 * In-memory cache of resolved URL per canonical emoji symbol.
 * - string: confirmed working Fluent 3D asset URL
 * - null: all Fluent 3D candidates failed (fall back to SVG/Unicode immediately)
 */
const resolvedUrlCache = new Map<string, string | null>();

/**
 * Converts a Unicode emoji sequence into lowercase hyphen-separated hex codepoints.
 * Example: '🚀' -> '1f680', '⚠️' -> '26a0-fe0f', '🏴‍☠️' -> '1f3f4-200d-2620-fe0f'
 */
export function emojiToCodepointHex(symbol: string): string {
  const trimmed = symbol.trim();
  if (!trimmed) return '';
  const codepoints: string[] = [];
  for (const ch of trimmed) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined) {
      codepoints.push(cp.toString(16).toLowerCase());
    }
  }
  return codepoints.join('-');
}

/**
 * Returns ordered Fluent 3D candidate URLs for a given emoji symbol,
 * handling variation selector (U+FE0F) differences seamlessly for legacy saved markers.
 */
export function getFluentEmojiCandidateUrls(symbol: string): string[] {
  const canonical = normalizeChartMarkerSymbol(symbol);
  if (!canonical) return [];

  const exactHex = emojiToCodepointHex(canonical);
  if (!exactHex) return [];

  const candidates: string[] = [`${FLUENT_EMOJI_CDN_BASE}/${exactHex}.webp`];

  if (exactHex.endsWith('-fe0f')) {
    const stripped = exactHex.slice(0, -5);
    if (stripped) {
      candidates.push(`${FLUENT_EMOJI_CDN_BASE}/${stripped}.webp`);
    }
  } else if (!exactHex.includes('-fe0f')) {
    candidates.push(`${FLUENT_EMOJI_CDN_BASE}/${exactHex}-fe0f.webp`);
  }

  return candidates;
}

export function getCachedFluentEmojiUrl(symbol: string): string | null | undefined {
  const canonical = normalizeChartMarkerSymbol(symbol);
  if (!canonical) return null;
  return resolvedUrlCache.get(canonical);
}

export function markFluentEmojiResolved(symbol: string, url: string): void {
  const canonical = normalizeChartMarkerSymbol(symbol);
  if (!canonical) return;
  resolvedUrlCache.set(canonical, url);
}

export function markFluentEmojiFailed(symbol: string): void {
  const canonical = normalizeChartMarkerSymbol(symbol);
  if (!canonical) return;
  resolvedUrlCache.set(canonical, null);
}

export function clearFluentEmojiCache(): void {
  resolvedUrlCache.clear();
}
