import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Loader2, Lock, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { authFetch, useFirebaseAuthUser } from '../utils/authFetch';
import type { GiphyMediaType, GiphySearchItem } from '../types/trading';
import type {
  EmojiCatalogCategoryId,
  EmojiCatalogItem,
} from '../utils/emojiCatalog';
import { getChartMarkerLabel, normalizeChartMarkerSymbol } from '../utils/chartMarkerIcons';
import { isValidGiphyMediaUrl } from '../utils/storage';
import { isDemoMode } from '../utils/demoMode';
import { ChartMarkerIcon } from './ChartMarkerIcon';

type EmojiCatalogModule = typeof import('../utils/emojiCatalog');
type IconPickerCategoryTab = 'trading' | 'recent' | 'smileys' | 'symbols' | 'animals';

let cachedEmojiCatalogModule: EmojiCatalogModule | null = null;

const ICON_CATEGORY_TABS: readonly {
  id: IconPickerCategoryTab;
  label: string;
  fullLabel: string;
}[] = [
  { id: 'trading', label: 'Trading', fullLabel: 'Trading & Crypto' },
  { id: 'recent', label: 'Recent', fullLabel: 'Recently Used' },
  { id: 'smileys', label: 'Smileys', fullLabel: 'Smileys & Gestures' },
  { id: 'symbols', label: 'Symbols', fullLabel: 'Symbols & Objects' },
  { id: 'animals', label: 'Nature', fullLabel: 'Animals & Nature' },
];

const GIPHY_PRESETS = [
  'bullish',
  'bearish',
  'green candle',
  'buy the dip',
  'rekt',
  'moon',
  'pepe',
] as const;

const RECENT_GIFS_STORAGE_KEY = 'vinnieview_recent_gifs_v1';
const MAX_RECENT_GIFS = 6;
const GIPHY_PAGE_LIMIT = 24;

function loadRecentGifs(): GiphySearchItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_GIFS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean: GiphySearchItem[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 64) : '';
      if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) continue;
      if (!isValidGiphyMediaUrl(obj.url)) continue;
      const previewUrl = isValidGiphyMediaUrl(obj.previewUrl) ? obj.previewUrl : obj.url;
      const width = Number.isFinite(Number(obj.width)) && Number(obj.width) > 0 ? Number(obj.width) : 200;
      const height =
        Number.isFinite(Number(obj.height)) && Number(obj.height) > 0 ? Number(obj.height) : 200;
      const aspectRatio =
        Number.isFinite(Number(obj.aspectRatio)) &&
        Number(obj.aspectRatio) >= 0.2 &&
        Number(obj.aspectRatio) <= 5
          ? Number(obj.aspectRatio)
          : Number((width / height).toFixed(4));
      clean.push({
        id,
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 120) : 'GIPHY Marker',
        url: obj.url,
        previewUrl,
        width,
        height,
        aspectRatio,
        mediaType: obj.mediaType === 'gif' ? 'gif' : 'sticker',
      });
      if (clean.length >= MAX_RECENT_GIFS) break;
    }
    return clean;
  } catch {
    return [];
  }
}

function saveRecentGif(item: GiphySearchItem): GiphySearchItem[] {
  const next = [item, ...loadRecentGifs().filter((entry) => entry.id !== item.id)].slice(
    0,
    MAX_RECENT_GIFS
  );
  if (typeof window !== 'undefined' && !isDemoMode()) {
    try {
      window.localStorage.setItem(RECENT_GIFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

interface GiphyApiResponse {
  configured?: boolean;
  items?: GiphySearchItem[];
  total?: number;
  offset?: number;
  hasMore?: boolean;
  message?: string;
  error?: string;
}

interface EmojiPickerPopoverProps {
  isOpen: boolean;
  recentEmojis: string[];
  selectedEmoji: string;
  selectedGif?: GiphySearchItem | null;
  onSelectEmoji: (emoji: string) => void;
  onSelectGif: (item: GiphySearchItem) => void;
  onClose: () => void;
}

export function EmojiPickerPopover({
  isOpen,
  recentEmojis,
  selectedEmoji,
  selectedGif,
  onSelectEmoji,
  onSelectGif,
  onClose,
}: EmojiPickerPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const normalizedSelected = normalizeChartMarkerSymbol(selectedEmoji);

  const [activeTab, setActiveTab] = useState<'icons' | 'gifs'>('icons');
  const [iconCategory, setIconCategory] = useState<IconPickerCategoryTab>('trading');
  const [iconSearchInput, setIconSearchInput] = useState('');
  const [catalogModule, setCatalogModule] = useState<EmojiCatalogModule | null>(
    () => cachedEmojiCatalogModule
  );
  const [hoveredIcon, setHoveredIcon] = useState<{ symbol: string; name: string } | null>(null);
  const iconSearchRef = useRef<HTMLInputElement>(null);

  const [mediaType, setMediaType] = useState<GiphyMediaType>('sticker');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [gifItems, setGifItems] = useState<GiphySearchItem[]>([]);
  const [recentGifs, setRecentGifs] = useState<GiphySearchItem[]>(() => loadRecentGifs());
  const [loadingGifs, setLoadingGifs] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [apiConfigured, setApiConfigured] = useState(true);
  const [apiMessage, setApiMessage] = useState<string | null>(null);
  const [fetchNonce, setFetchNonce] = useState(0);

  // Lazy-load the full Fluent 3D emoji catalog on demand when Icons tab opens
  useEffect(() => {
    if (!isOpen || activeTab !== 'icons' || catalogModule) return;
    let cancelled = false;
    import('../utils/emojiCatalog')
      .then((mod) => {
        cachedEmojiCatalogModule = mod;
        if (!cancelled) {
          setCatalogModule(mod);
        }
      })
      .catch(() => {
        // Ignore dynamic import error; recent/fallback controls still work
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab, catalogModule]);

  const iconSearchQuery = iconSearchInput.trim();

  const filteredCatalogItems = useMemo<EmojiCatalogItem[]>(() => {
    if (!catalogModule) return [];
    if (iconSearchQuery) {
      return catalogModule.searchEmojiCatalog(iconSearchQuery, 'all');
    }
    if (iconCategory === 'recent') {
      return recentEmojis.map((symbol) => {
        const canonical = normalizeChartMarkerSymbol(symbol);
        const match =
          catalogModule.getCatalogItemBySymbol(canonical) ??
          catalogModule.getCatalogItemBySymbol(symbol);
        return (
          match ?? {
            symbol: canonical,
            name: getChartMarkerLabel(canonical),
            keywords: [],
            category: 'trading' as EmojiCatalogCategoryId,
          }
        );
      });
    }
    return [...catalogModule.getCatalogItemsByCategory(iconCategory)];
  }, [catalogModule, iconSearchQuery, iconCategory, recentEmojis]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (popoverRef.current && target && !popoverRef.current.contains(target)) {
        // Ignore clicks on the toggle button itself (handled by button onClick)
        const el = target instanceof Element ? target.closest('[data-emoji-trigger="true"]') : null;
        if (!el) {
          onClose();
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const {
    user: authUser,
    authReady,
    firebaseConfigured,
    signIn: handleSignIn,
  } = useFirebaseAuthUser();
  const [authRequired, setAuthRequired] = useState(false);

  useEffect(() => {
    if (!isOpen || activeTab !== 'gifs') return;
    if (!authReady) return;
    if (!authUser) {
      setAuthRequired(true);
      setLoadingGifs(false);
      setApiConfigured(true);
      setApiMessage(null);
      setGifItems([]);
      setHasMore(false);
      return;
    }

    const controller = new AbortController();
    setAuthRequired(false);
    setLoadingGifs(true);
    setApiMessage(null);
    setOffset(0);

    const endpointType = mediaType === 'gif' ? 'gifs' : 'stickers';
    const params = new URLSearchParams({
      type: endpointType,
      limit: String(GIPHY_PAGE_LIMIT),
      offset: '0',
    });
    if (debouncedQuery) {
      params.set('q', debouncedQuery);
    }

    (async () => {
      try {
        const res = await authFetch(`/api/giphy/search?${params.toString()}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        if (!res) {
          setAuthRequired(true);
          setGifItems([]);
          setHasMore(false);
          return;
        }

        const data = (await res.json().catch(() => null)) as GiphyApiResponse | null;
        if (controller.signal.aborted) return;

        if (res.status === 401) {
          setAuthRequired(true);
          setGifItems([]);
          setHasMore(false);
          return;
        }

        if (res.status === 403 || res.status === 429) {
          setApiConfigured(true);
          setGifItems([]);
          setHasMore(false);
          setApiMessage(
            data?.error ??
              (res.status === 403
                ? 'Owner access required to search GIPHY.'
                : 'Too many GIPHY requests. Please wait a moment.')
          );
          return;
        }

        if (!data) {
          setApiConfigured(true);
          setGifItems([]);
          setHasMore(false);
          setApiMessage('Unable to load GIPHY results right now.');
          return;
        }

        if (data.configured === false) {
          setApiConfigured(false);
          setGifItems([]);
          setHasMore(false);
          setApiMessage(
            data.message ?? 'Set VINNIEVIEW_GIPHY_API_KEY in Settings -> Secrets to enable GIPHY search.'
          );
          return;
        }

        setApiConfigured(true);
        if (!res.ok || data.error) {
          setGifItems([]);
          setHasMore(false);
          setApiMessage(data.error ?? `GIPHY search failed (HTTP ${res.status}).`);
          return;
        }

        const nextItems = Array.isArray(data.items) ? data.items : [];
        setGifItems(nextItems);
        setOffset(nextItems.length);
        setHasMore(Boolean(data.hasMore));
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setApiConfigured(true);
        setGifItems([]);
        setHasMore(false);
        setApiMessage('Network error while contacting GIPHY.');
      } finally {
        if (!controller.signal.aborted) {
          setLoadingGifs(false);
        }
      }
    })();

    return () => controller.abort();
  }, [isOpen, activeTab, mediaType, debouncedQuery, fetchNonce, authReady, authUser?.uid]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore || !apiConfigured || !authUser) return;
    setLoadingMore(true);
    try {
      const endpointType = mediaType === 'gif' ? 'gifs' : 'stickers';
      const params = new URLSearchParams({
        type: endpointType,
        limit: String(GIPHY_PAGE_LIMIT),
        offset: String(offset),
      });
      if (debouncedQuery) {
        params.set('q', debouncedQuery);
      }
      const res = await authFetch(`/api/giphy/search?${params.toString()}`);
      if (!res || res.status === 401) {
        setAuthRequired(true);
        setHasMore(false);
        return;
      }
      const data = (await res.json().catch(() => null)) as GiphyApiResponse | null;
      if (res.ok && data && Array.isArray(data.items)) {
        setGifItems((prev) => {
          const existingIds = new Set(prev.map((item) => item.id));
          const merged = [...prev];
          for (const item of data.items ?? []) {
            if (!existingIds.has(item.id)) {
              merged.push(item);
            }
          }
          return merged;
        });
        setOffset((prev) => prev + data.items!.length);
        setHasMore(Boolean(data.hasMore));
      } else {
        setHasMore(false);
      }
    } catch {
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, apiConfigured, authUser, mediaType, offset, debouncedQuery]);

  const handlePickGif = (item: GiphySearchItem) => {
    const updated = saveRecentGif(item);
    setRecentGifs(updated);
    onSelectGif(item);
  };

  if (!isOpen) return null;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Chart annotation icons and GIFs picker"
      data-testid="emoji-picker-popover"
      className="absolute -top-24 left-11 z-40 flex max-h-[min(540px,calc(100vh-190px))] w-[324px] flex-col overflow-hidden rounded-md border border-[#2a2e39] bg-[#131722] shadow-2xl"
    >
      {/* Top Segmented Tab Bar: Icons | GIFs */}
      <div className="border-b border-[#2a2e39] px-2.5 pt-2 pb-2">
        <div
          role="tablist"
          aria-label="Marker type"
          className="flex items-center gap-0.5 rounded bg-[#0b0e11] p-0.5"
        >
          <button
            type="button"
            role="tab"
            data-testid="marker-tab-icons"
            aria-selected={activeTab === 'icons'}
            onClick={() => setActiveTab('icons')}
            className={`flex-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'icons'
                ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                : 'text-[#868993] hover:text-white'
            }`}
          >
            Icons
          </button>
          <button
            type="button"
            role="tab"
            data-testid="marker-tab-gifs"
            aria-selected={activeTab === 'gifs'}
            onClick={() => setActiveTab('gifs')}
            className={`flex-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'gifs'
                ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                : 'text-[#868993] hover:text-white'
            }`}
          >
            GIFs
          </button>
        </div>
      </div>

      {activeTab === 'icons' ? (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="icons-picker-panel">
          {/* Search Input & Compact Category Tabs */}
          <div className="space-y-2 border-b border-[#2a2e39] p-2.5">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#787b86]" />
              <label htmlFor="emoji-catalog-search-input" className="sr-only">
                Search chart emojis and icons
              </label>
              <input
                ref={iconSearchRef}
                id="emoji-catalog-search-input"
                data-testid="emoji-search-input"
                type="text"
                value={iconSearchInput}
                onChange={(e) => setIconSearchInput(e.target.value)}
                placeholder="Search emojis (rocket, bull, target...)"
                className="h-7 w-full rounded border border-[#2a2e39] bg-[#0b0e11] pl-7 pr-6 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
              />
              {iconSearchInput && (
                <button
                  type="button"
                  aria-label="Clear emoji search"
                  onClick={() => {
                    setIconSearchInput('');
                    iconSearchRef.current?.focus();
                  }}
                  className="absolute right-1.5 text-[#787b86] hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div
              role="tablist"
              aria-label="Emoji categories"
              className="grid grid-cols-5 gap-0.5 rounded bg-[#0b0e11] p-0.5"
            >
              {ICON_CATEGORY_TABS.map((tab) => {
                const isActive = !iconSearchQuery && iconCategory === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    data-testid={`emoji-cat-${tab.id}`}
                    aria-selected={isActive}
                    title={tab.fullLabel}
                    onClick={() => {
                      setIconCategory(tab.id);
                      if (iconSearchInput) setIconSearchInput('');
                    }}
                    className={`rounded px-1 py-1 text-[10px] font-semibold transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                        : 'text-[#868993] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Emoji Grid */}
          <div className="min-h-[220px] max-h-[340px] flex-1 overflow-y-auto p-2.5">
            {!catalogModule ? (
              <div className="grid grid-cols-7 gap-1" aria-busy="true" aria-label="Loading emojis">
                {Array.from({ length: 28 }).map((_, idx) => (
                  <div
                    key={`emoji-skel-${idx}`}
                    className="h-9 w-9 animate-pulse rounded bg-[#1e222d]/70"
                  />
                ))}
              </div>
            ) : (
              <>
                {/* Quick Recently Used strip when viewing pinned Trading & Crypto */}
                {!iconSearchQuery && iconCategory === 'trading' && recentEmojis.length > 0 && (
                  <div
                    className="mb-2.5 border-b border-[#2a2e39] pb-2"
                    data-testid="recent-emojis-section"
                  >
                    <div className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                      <Clock className="h-2.5 w-2.5" />
                      <span>Recently Used</span>
                    </div>
                    <div className="grid grid-cols-8 gap-1">
                      {recentEmojis.slice(0, 8).map((emoji) => {
                        const canonical = normalizeChartMarkerSymbol(emoji);
                        const catalogMatch =
                          catalogModule.getCatalogItemBySymbol(canonical) ??
                          catalogModule.getCatalogItemBySymbol(emoji);
                        const label = catalogMatch?.name ?? getChartMarkerLabel(canonical);
                        const isSelected = canonical === normalizedSelected;
                        return (
                          <button
                            key={`recent-${emoji}`}
                            type="button"
                            title={label}
                            aria-label={`Place ${label} marker`}
                            aria-pressed={isSelected}
                            onMouseEnter={() => setHoveredIcon({ symbol: canonical, name: label })}
                            onMouseLeave={() => setHoveredIcon(null)}
                            onClick={() => onSelectEmoji(canonical)}
                            className={`flex h-8 w-8 items-center justify-center rounded transition-transform duration-150 hover:scale-110 hover:bg-[#1e222d] focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
                              isSelected ? 'bg-[#2962ff]/20 ring-1 ring-[#2962ff]/70' : ''
                            }`}
                          >
                            <ChartMarkerIcon symbol={canonical} size={20} labelOverride={label} />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Section Header */}
                <div className="mb-1.5 flex items-center justify-between text-[10px] text-[#787b86]">
                  <span className="font-semibold tracking-wider uppercase">
                    {iconSearchQuery
                      ? `Search · "${iconSearchQuery}"`
                      : ICON_CATEGORY_TABS.find((t) => t.id === iconCategory)?.fullLabel ??
                        'Trading & Crypto'}
                  </span>
                  <span className="font-mono tabular-nums">{filteredCatalogItems.length}</span>
                </div>

                {filteredCatalogItems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded border border-[#2a2e39] bg-[#0b0e11] px-3 py-7 text-center">
                    <p className="text-xs text-[#868993]">
                      {iconSearchQuery
                        ? `No emojis matched "${iconSearchQuery}".`
                        : 'No recently used emojis yet.'}
                    </p>
                    {iconSearchQuery ? (
                      <button
                        type="button"
                        onClick={() => setIconSearchInput('')}
                        className="mt-2 text-[11px] font-medium text-[#5b8cff] hover:underline"
                      >
                        Clear search
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setIconCategory('trading')}
                        className="mt-2 text-[11px] font-medium text-[#5b8cff] hover:underline"
                      >
                        Browse Trading &amp; Crypto
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-7 gap-1">
                    {filteredCatalogItems.map((item) => {
                      const canonical = normalizeChartMarkerSymbol(item.symbol);
                      const isSelected = canonical === normalizedSelected;
                      return (
                        <button
                          key={`${item.category}-${item.symbol}`}
                          type="button"
                          title={item.name}
                          aria-label={`Select ${item.name}`}
                          aria-pressed={isSelected}
                          onMouseEnter={() =>
                            setHoveredIcon({ symbol: canonical, name: item.name })
                          }
                          onMouseLeave={() => setHoveredIcon(null)}
                          onClick={() => onSelectEmoji(canonical)}
                          className={`flex h-9 w-9 items-center justify-center rounded transition-transform duration-150 hover:scale-110 hover:bg-[#1e222d] focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
                            isSelected ? 'bg-[#2962ff]/20 ring-1 ring-[#2962ff]/70' : ''
                          }`}
                        >
                          <ChartMarkerIcon
                            symbol={canonical}
                            size={24}
                            labelOverride={item.name}
                          />
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Subtle Hover Preview Footer */}
          <div className="flex h-8 items-center justify-between border-t border-[#2a2e39] bg-[#0b0e11]/80 px-2.5 text-[11px] text-[#787b86]">
            {hoveredIcon ? (
              <div className="flex min-w-0 items-center gap-1.5">
                <ChartMarkerIcon
                  symbol={hoveredIcon.symbol}
                  size={18}
                  labelOverride={hoveredIcon.name}
                  loading="eager"
                />
                <span className="truncate font-medium text-[#d1d4dc]">{hoveredIcon.name}</span>
              </div>
            ) : (
              <span className="text-[10px]">Click any sticker, then click chart</span>
            )}
            <span className="shrink-0 text-[10px] font-medium text-[#5d606b]">Fluent 3D</span>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="giphy-picker-panel">
          {/* Search Input & Stickers / GIFs Mode Switch */}
          <div className="space-y-2 border-b border-[#2a2e39] p-2.5">
            <div className="flex items-center gap-1.5">
              <div className="relative flex flex-1 items-center">
                <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#787b86]" />
                <label htmlFor="giphy-search-input" className="sr-only">
                  Search GIPHY stickers and GIFs
                </label>
                <input
                  id="giphy-search-input"
                  data-testid="giphy-search-input"
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      setDebouncedQuery(searchInput.trim());
                    }
                  }}
                  placeholder={mediaType === 'sticker' ? 'Search transparent stickers...' : 'Search animated GIFs...'}
                  className="h-7 w-full rounded border border-[#2a2e39] bg-[#0b0e11] pl-7 pr-6 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
                />
                {searchInput && (
                  <button
                    type="button"
                    aria-label="Clear GIF search"
                    onClick={() => {
                      setSearchInput('');
                      setDebouncedQuery('');
                    }}
                    className="absolute right-1.5 text-[#787b86] hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* Stickers vs GIFs Segmented Switch */}
              <div
                role="group"
                aria-label="GIPHY media type"
                className="flex shrink-0 items-center rounded bg-[#0b0e11] p-0.5"
              >
                <button
                  type="button"
                  data-testid="giphy-mode-stickers"
                  aria-pressed={mediaType === 'sticker'}
                  onClick={() => setMediaType('sticker')}
                  className={`rounded px-2 py-1 text-[10px] font-semibold transition-colors whitespace-nowrap ${
                    mediaType === 'sticker'
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:text-white'
                  }`}
                >
                  Stickers
                </button>
                <button
                  type="button"
                  data-testid="giphy-mode-gifs"
                  aria-pressed={mediaType === 'gif'}
                  onClick={() => setMediaType('gif')}
                  className={`rounded px-2 py-1 text-[10px] font-semibold transition-colors whitespace-nowrap ${
                    mediaType === 'gif'
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:text-white'
                  }`}
                >
                  GIFs
                </button>
              </div>
            </div>

            {/* One-Click Trading / Crypto Preset Filter Buttons */}
            <div className="flex flex-wrap gap-1" role="group" aria-label="Trading search presets">
              {GIPHY_PRESETS.map((preset) => {
                const active = debouncedQuery.toLowerCase() === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`giphy-preset-${preset.replace(/\s+/g, '-')}`}
                    aria-pressed={active}
                    onClick={() => {
                      if (active) {
                        setSearchInput('');
                        setDebouncedQuery('');
                      } else {
                        setSearchInput(preset);
                        setDebouncedQuery(preset);
                      }
                    }}
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-[#2962ff]/60 bg-[#2962ff]/20 text-[#7ba4ff]'
                        : 'border-[#2a2e39] bg-[#0b0e11] text-[#9ca3af] hover:border-[#3b4150] hover:text-white'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Results Area */}
          <div className="min-h-[210px] max-h-[340px] flex-1 overflow-y-auto p-2.5">
            {recentGifs.length > 0 && !debouncedQuery && apiConfigured && (
              <div className="mb-2.5 border-b border-[#2a2e39] pb-2" data-testid="recent-gifs-section">
                <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                  Recently Used
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {recentGifs.map((item) => {
                    const isSelected = selectedGif?.id === item.id;
                    return (
                      <button
                        key={`recent-gif-${item.id}`}
                        type="button"
                        title={item.title}
                        aria-label={`Place recent ${item.title}`}
                        onClick={() => handlePickGif(item)}
                        className={`flex h-10 w-full items-center justify-center overflow-hidden rounded bg-[#0b0e11] p-0.5 transition-transform duration-150 hover:scale-105 hover:bg-[#1e222d] ${
                          isSelected ? 'ring-1 ring-[#2962ff]' : 'border border-[#2a2e39]/60'
                        }`}
                      >
                        <img
                          src={item.previewUrl}
                          alt={item.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          className={`h-full w-full ${
                            item.mediaType === 'sticker' ? 'object-contain' : 'object-cover'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {authRequired ? (
              <div
                data-testid="giphy-signin-required"
                className="flex flex-col items-center justify-center rounded border border-[#2a2e39] bg-[#0b0e11] px-3 py-6 text-center"
              >
                <Lock className="mb-2 h-5 w-5 text-[#5b8cff]" />
                <div className="text-xs font-semibold text-white">
                  {firebaseConfigured ? 'Sign in required' : 'Firebase not configured'}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#868993]">
                  {firebaseConfigured
                    ? 'Sign in with Google to search GIPHY stickers and GIFs. Local 3D icons in the Icons tab work anytime.'
                    : 'GIPHY search requires Firebase sign-in (not configured). Local 3D icons in the Icons tab work anytime.'}
                </p>
                {firebaseConfigured && (
                  <button
                    type="button"
                    onClick={() => void handleSignIn()}
                    className="mt-3 flex items-center gap-1.5 rounded border border-[#2962ff]/60 bg-[#2962ff]/20 px-3 py-1.5 text-[11px] font-medium text-[#5b8cff] transition-colors hover:bg-[#2962ff]/30 hover:text-white"
                  >
                    <span>Sign in with Google</span>
                  </button>
                )}
              </div>
            ) : !apiConfigured ? (
              <div
                data-testid="giphy-unconfigured-state"
                className="flex flex-col items-center justify-center rounded border border-[#2a2e39] bg-[#0b0e11] px-3 py-6 text-center"
              >
                <Sparkles className="mb-2 h-5 w-5 text-[#5b8cff]" />
                <div className="text-xs font-semibold text-white">GIPHY API Key Required</div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#868993]">
                  Add <span className="font-mono text-[#d1d4dc]">VINNIEVIEW_GIPHY_API_KEY</span> in
                  AI Studio <span className="text-[#d1d4dc]">Settings → Secrets</span> to search
                  animated stickers and GIFs.
                </p>
                <button
                  type="button"
                  onClick={() => setFetchNonce((n) => n + 1)}
                  className="mt-3 flex items-center gap-1 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 py-1 text-[11px] font-medium text-[#d1d4dc] hover:border-[#3b4150] hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              </div>
            ) : loadingGifs ? (
              <div className="grid grid-cols-3 gap-1.5" aria-busy="true" aria-label="Loading GIPHY results">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <div
                    key={`gif-skel-${idx}`}
                    className="h-[74px] animate-pulse rounded border border-[#2a2e39]/60 bg-[#1e222d]/70"
                  />
                ))}
              </div>
            ) : apiMessage ? (
              <div className="flex flex-col items-center justify-center rounded border border-[#2a2e39] bg-[#0b0e11] px-3 py-6 text-center">
                <p className="text-xs text-[#f23645]">{apiMessage}</p>
                <button
                  type="button"
                  onClick={() => setFetchNonce((n) => n + 1)}
                  className="mt-2.5 flex items-center gap-1 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 py-1 text-[11px] font-medium text-[#d1d4dc] hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              </div>
            ) : gifItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded border border-[#2a2e39] bg-[#0b0e11] px-3 py-6 text-center">
                <p className="text-xs text-[#868993]">
                  No {mediaType === 'sticker' ? 'stickers' : 'GIFs'} matched &ldquo;{debouncedQuery}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedQuery('');
                  }}
                  className="mt-2 text-[11px] font-medium text-[#5b8cff] hover:underline"
                >
                  Show trending {mediaType === 'sticker' ? 'stickers' : 'GIFs'}
                </button>
              </div>
            ) : (
              <>
                <div className="mb-1.5 flex items-center justify-between text-[10px] text-[#787b86]">
                  <span className="font-semibold tracking-wider uppercase">
                    {debouncedQuery
                      ? `${mediaType === 'sticker' ? 'Stickers' : 'GIFs'} · ${debouncedQuery}`
                      : `Trending ${mediaType === 'sticker' ? 'Stickers' : 'GIFs'}`}
                  </span>
                  <span className="font-mono tabular-nums">{gifItems.length}</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {gifItems.map((item) => {
                    const isSelected = selectedGif?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={`${item.title} — click to place on chart`}
                        aria-label={`Select ${item.title}`}
                        onClick={() => handlePickGif(item)}
                        className={`group relative flex h-[76px] w-full items-center justify-center overflow-hidden rounded border transition-all duration-150 focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
                          isSelected
                            ? 'border-[#2962ff] bg-[#2962ff]/15 ring-1 ring-[#2962ff]/60'
                            : 'border-[#2a2e39]/80 bg-[#0b0e11] hover:border-[#5b8cff]/70 hover:bg-[#1e222d]'
                        }`}
                      >
                        <img
                          src={item.previewUrl}
                          alt={item.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          className={`h-full w-full transition-transform duration-150 group-hover:scale-105 ${
                            item.mediaType === 'sticker'
                              ? 'object-contain p-1 drop-shadow-[0_1.5px_3px_rgba(0,0,0,0.75)]'
                              : 'object-cover'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>

                {hasMore && (
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={handleLoadMore}
                    className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded border border-[#2a2e39] bg-[#0b0e11] py-1.5 text-[11px] font-medium text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white disabled:opacity-50"
                  >
                    {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>{loadingMore ? 'Loading...' : 'Load more'}</span>
                  </button>
                )}
              </>
            )}
          </div>

          {/* Required GIPHY Attribution Footer */}
          <div className="flex items-center justify-between border-t border-[#2a2e39] bg-[#0b0e11]/80 px-2.5 py-1.5 text-[10px] text-[#787b86]">
            <span>Click any item, then click chart</span>
            <span className="font-semibold tracking-wide text-[#9ca3af]">Powered by GIPHY</span>
          </div>
        </div>
      )}
    </div>
  );
}
