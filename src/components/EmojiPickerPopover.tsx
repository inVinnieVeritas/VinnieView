import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import type { GiphyMediaType, GiphySearchItem } from '../types/trading';
import { EMOJI_CATEGORIES } from '../utils/customOverlays';
import { getChartMarkerLabel, normalizeChartMarkerSymbol } from '../utils/chartMarkerIcons';
import { isValidGiphyMediaUrl } from '../utils/storage';
import { ChartMarkerIcon } from './ChartMarkerIcon';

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
  if (typeof window !== 'undefined') {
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

  useEffect(() => {
    if (!isOpen || activeTab !== 'gifs') return;

    const controller = new AbortController();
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
        const res = await fetch(`/api/giphy/search?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as GiphyApiResponse | null;
        if (controller.signal.aborted) return;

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
  }, [isOpen, activeTab, mediaType, debouncedQuery, fetchNonce]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore || !apiConfigured) return;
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
      const res = await fetch(`/api/giphy/search?${params.toString()}`);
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
  }, [loadingMore, hasMore, apiConfigured, mediaType, offset, debouncedQuery]);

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
      className={`absolute -top-24 left-11 z-40 flex max-h-[min(540px,calc(100vh-190px))] flex-col overflow-hidden rounded-md border border-[#2a2e39] bg-[#131722] shadow-2xl transition-[width] duration-150 ${
        activeTab === 'gifs' ? 'w-[324px]' : 'w-[268px]'
      }`}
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
        <div className="overflow-y-auto p-2.5">
          {recentEmojis.length > 0 && (
            <div className="mb-2.5 border-b border-[#2a2e39] pb-2" data-testid="recent-emojis-section">
              <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                Recently Used
              </div>
              <div className="grid grid-cols-8 gap-1">
                {recentEmojis.map((emoji) => {
                  const label = getChartMarkerLabel(emoji);
                  const isSelected = normalizeChartMarkerSymbol(emoji) === normalizedSelected;
                  return (
                    <button
                      key={`recent-${emoji}`}
                      type="button"
                      title={label}
                      aria-label={`Place ${label} marker`}
                      aria-pressed={isSelected}
                      onClick={() => onSelectEmoji(emoji)}
                      className={`flex h-7 w-7 items-center justify-center rounded transition-transform duration-150 hover:scale-105 hover:bg-[#1e222d] focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
                        isSelected ? 'bg-[#2962ff]/20 ring-1 ring-[#2962ff]/70' : ''
                      }`}
                    >
                      <ChartMarkerIcon symbol={emoji} size={18} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            {EMOJI_CATEGORIES.map((category) => (
              <div key={category.id}>
                <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                  {category.label}
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {category.items.map((emoji) => {
                    const label = getChartMarkerLabel(emoji);
                    const isSelected = normalizeChartMarkerSymbol(emoji) === normalizedSelected;
                    return (
                      <button
                        key={`${category.id}-${emoji}`}
                        type="button"
                        title={label}
                        aria-label={`Select ${label}`}
                        aria-pressed={isSelected}
                        onClick={() => onSelectEmoji(emoji)}
                        className={`flex h-9 w-9 items-center justify-center rounded transition-transform duration-150 hover:scale-105 hover:bg-[#1e222d] focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
                          isSelected ? 'bg-[#2962ff]/20 ring-1 ring-[#2962ff]/70' : ''
                        }`}
                      >
                        <ChartMarkerIcon symbol={emoji} size={22} />
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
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

            {!apiConfigured ? (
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
