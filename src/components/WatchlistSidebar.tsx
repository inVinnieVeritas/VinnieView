import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GripVertical,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  MarketPair,
  PortfolioHolding,
  SerializedDrawing,
  StockSearchResult,
  WatchlistCollapsedSections,
  WatchlistFlagColor,
  WatchlistFlagValue,
  WatchlistSectionKey,
} from '../types/trading';
import { useQuotesSnapshot, useSymbolQuote } from '../services/quoteStore';
import { useEurUsdRate } from '../services/useEurUsdRate';
import { isDemoMode, searchDemoStocks } from '../utils/demoMode';
import { formatEurEquivalent, formatEurRateTooltip } from '../utils/eurRate';
import {
  formatCurrencyAmount,
  formatPercent,
  formatPrice,
  formatSymbolDisplay,
  getCurrencySymbol,
  getSymbolChainBadge,
  getSymbolSourceLabel,
  isExplicitDexOrAddressQuery,
  isFuturesSymbol,
  isKrakenSymbol,
  isKucoinSymbol,
  isOkxSymbol,
  isStockSymbol,
  mergeStockAndFuturesResults,
} from '../utils/market';
import {
  buildWatchlistHoldingsLookup,
  computeHoldingValuation,
  computePortfolioSummary,
  formatQuantity,
  resolveWatchlistHoldingBadge,
  type WatchlistHoldingsLookup,
} from '../utils/portfolio';
import {
  getWatchlistSectionKey,
  nextWatchlistFlagColor,
  WATCHLIST_FLAG_COLORS,
} from '../utils/storage';
import {
  inferRatioPricePrecision,
  isRatioSymbol,
  parseRatioSearchExpression,
} from '../utils/ratio';
import {
  formatMobileWatchlistChange,
  resolveFilteredReorderTarget,
  resolveTouchDragTargetIndex,
  type TouchDragRowBand,
} from '../utils/watchlistMobile';

import type { AiTaLevel, KeyFactsTimeframe } from '../utils/tickerDetails';
import { AssetIcon } from './AssetIcon';
import {
  SymbolDetailsCard,
  type ActiveBarsSummary,
  type PlottedAiLevelsState,
} from './SymbolDetailsCard';

const FLAG_COLOR_META: Record<WatchlistFlagColor, { label: string; hex: string }> = {
  red: { label: 'Red', hex: '#f23645' },
  blue: { label: 'Blue', hex: '#2962ff' },
  green: { label: 'Green', hex: '#089981' },
  amber: { label: 'Amber', hex: '#f59e0b' },
};

const WATCHLIST_SECTIONS: readonly { key: WatchlistSectionKey; label: string }[] = [
  { key: 'crypto', label: 'CRYPTO' },
  { key: 'stocks', label: 'STOCKS & FUTURES' },
  { key: 'ratios', label: 'RATIOS' },
] as const;

const RIGHT_SIDEBAR_WIDTH_STORAGE_KEY = 'vinnieview_right_sidebar_width_v2';
const DEFAULT_SIDEBAR_WIDTH = 290;
const MIN_SIDEBAR_WIDTH = 260;
const MAX_SIDEBAR_WIDTH = 500;

function clampSidebarWidth(width: number): number {
  const viewportCap =
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
      ? Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.45))
      : MAX_SIDEBAR_WIDTH;
  const maxWidth = Math.min(MAX_SIDEBAR_WIDTH, viewportCap);
  return Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxWidth, width)));
}

function loadSavedSidebarWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_WIDTH;
  try {
    const raw = window.localStorage.getItem(RIGHT_SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_SIDEBAR_WIDTH;
    return clampSidebarWidth(parsed);
  } catch {
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

function saveSidebarWidth(width: number): void {
  if (typeof window === 'undefined' || isDemoMode()) return;
  try {
    window.localStorage.setItem(RIGHT_SIDEBAR_WIDTH_STORAGE_KEY, String(clampSidebarWidth(width)));
  } catch {
    // Ignore storage quota errors
  }
}

interface FlagPopoverState {
  symbol: string;
  x: number;
  y: number;
}

interface WatchlistRowErrorBoundaryProps {
  symbol: string;
  onRemove: (symbol: string) => void;
  children: React.ReactNode;
}

interface WatchlistRowErrorBoundaryState {
  hasError: boolean;
}

class WatchlistRowErrorBoundary extends React.Component<
  WatchlistRowErrorBoundaryProps,
  WatchlistRowErrorBoundaryState
> {
  state: WatchlistRowErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): WatchlistRowErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown): void {
    console.warn(`[Watchlist] Isolated row render error for ${this.props.symbol}:`, error);
  }

  render() {
    if (this.state.hasError) {
      const label = typeof this.props.symbol === 'string' ? this.props.symbol : 'Unknown';
      return (
        <li className="flex items-center justify-between px-2 py-1.5 text-xs text-[#787b86]">
          <span className="truncate font-mono font-medium text-[#d1d4dc]">{label}</span>
          <div className="flex items-center gap-2 font-mono">
            <span>—</span>
            <button
              type="button"
              aria-label={`Remove ${label} from watchlist`}
              title="Remove"
              onClick={() => this.props.onRemove(this.props.symbol)}
              className="rounded p-0.5 text-[#787b86] hover:bg-[#f23645]/15 hover:text-[#f23645]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </li>
      );
    }
    return this.props.children;
  }
}

interface WatchlistRowProps {
  symbol: string;
  index: number;
  sectionKey: WatchlistSectionKey;
  prevInSection: number | null;
  nextInSection: number | null;
  isSelected: boolean;
  isPhoneView: boolean;
  isEditMode: boolean;
  canReorderInSection: boolean;
  isTouchDraggingThis: boolean;
  touchDropPosition: 'above' | 'below' | null;
  pair?: MarketPair;
  stockInfo?: StockSearchResult;
  rawFlag?: WatchlistFlagValue;
  holdingsLookup: WatchlistHoldingsLookup;
  onDragStartIndex: (index: number) => void;
  onDropAtIndex: (index: number) => void;
  onDragEnd: () => void;
  onTouchDragStart: (sectionKey: WatchlistSectionKey, watchlistIndex: number) => void;
  onTouchDragMove: (sectionKey: WatchlistSectionKey, clientY: number) => void;
  onTouchDragEnd: (sectionKey: WatchlistSectionKey, cancelled?: boolean) => void;
  onOpenFlagPopover: (symbol: string, x: number, y: number) => void;
  onClearFlagPopover: () => void;
  onSetSymbolFlag: (symbol: string, color: WatchlistFlagValue) => void;
  onSelectSymbol: (symbol: string) => void;
  onReorderSymbols: (fromIndex: number, toIndex: number) => void;
  onRemoveSymbol: (symbol: string) => void;
  onCloseMobile: () => void;
}

const MOBILE_FLAG_LONG_PRESS_MS = 450;
const MOBILE_FLAG_MOVE_TOLERANCE_PX = 8;

const WatchlistRow = React.memo(function WatchlistRow({
  symbol,
  index,
  sectionKey,
  prevInSection,
  nextInSection,
  isSelected,
  isPhoneView,
  isEditMode,
  canReorderInSection,
  isTouchDraggingThis,
  touchDropPosition,
  pair,
  stockInfo,
  rawFlag,
  holdingsLookup,
  onDragStartIndex,
  onDropAtIndex,
  onDragEnd,
  onTouchDragStart,
  onTouchDragMove,
  onTouchDragEnd,
  onOpenFlagPopover,
  onClearFlagPopover,
  onSetSymbolFlag,
  onSelectSymbol,
  onReorderSymbols,
  onRemoveSymbol,
  onCloseMobile,
}: WatchlistRowProps) {
  const quote = useSymbolQuote(symbol);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const flagTargetRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };
  }, []);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  };

  const rawPrice = quote?.price ?? pair?.priceUsd;
  const price =
    typeof rawPrice === 'number' && Number.isFinite(rawPrice) ? rawPrice : undefined;
  const rawChangePct = quote?.changePct ?? pair?.change24h;
  const changePct =
    typeof rawChangePct === 'number' && Number.isFinite(rawChangePct)
      ? rawChangePct
      : undefined;
  const isUp = (changePct ?? 0) >= 0;

  let displayLabel = symbol;
  let chainBadge: string | null = null;
  let isOkx = false;
  let isStock = false;
  let isRatio = false;
  let holdingBadge: ReturnType<typeof resolveWatchlistHoldingBadge> = null;
  try {
    displayLabel = formatSymbolDisplay(symbol) || symbol;
    chainBadge = getSymbolChainBadge(symbol);
    isOkx = isOkxSymbol(symbol);
    isRatio = isRatioSymbol(symbol);
    isStock = isStockSymbol(symbol);
    holdingBadge = isRatio ? null : resolveWatchlistHoldingBadge(symbol, holdingsLookup, price);
    if (
      holdingBadge &&
      price !== undefined &&
      Number.isFinite(price) &&
      price > 0 &&
      (!isStock || !quote?.currency || quote.currency === 'USD')
    ) {
      const liveUsdValue = holdingBadge.quantity * price;
      holdingBadge = {
        ...holdingBadge,
        usdValue: liveUsdValue,
        tooltip: `In Portfolio: ${formatQuantity(holdingBadge.quantity)} ${holdingBadge.baseTicker} (${formatCurrencyAmount(liveUsdValue, 'USD', 2)})`,
      };
    }
  } catch {
    displayLabel = symbol;
  }

  const prefix = !isRatio && isStock && quote ? getCurrencySymbol(quote.currency) : '';
  const activePrecision =
    price !== undefined
      ? isRatio
        ? inferRatioPricePrecision(price)
        : isStock
          ? 2
          : pair?.pricePrecision
      : pair?.pricePrecision;
  const flagMeta =
    rawFlag !== undefined && rawFlag !== null ? FLAG_COLOR_META[rawFlag] : undefined;
  const flagColor: WatchlistFlagValue = flagMeta && rawFlag !== undefined ? rawFlag : null;
  const flagHex = flagMeta ? flagMeta.hex : null;

  const subtitleText = isRatio
    ? 'Cross-Asset Ratio'
    : chainBadge
      ? `${chainBadge} DEX`
      : isKrakenSymbol(symbol)
        ? 'Kraken Spot'
        : isKucoinSymbol(symbol)
          ? 'KuCoin Spot'
          : isOkx
            ? 'OKX Spot'
            : isFuturesSymbol(symbol) || stockInfo?.quoteType === 'FUTURE'
              ? `Futures · ${quote?.currency || 'USD'}`
              : isStock
                ? `${stockInfo?.quoteType === 'ETF' ? 'ETF' : 'Stock'} · ${quote?.currency || 'USD'}`
                : 'Binance Spot';

  // Mobile (< 768px) TradingView-style spacious row layout
  if (isPhoneView) {
    const mobileChange = formatMobileWatchlistChange({
      changePct,
      priceChange: quote?.priceChange,
      precision: activePrecision,
      referencePrice: price,
    });

    const dropBorderClass =
      touchDropPosition === 'above'
        ? 'border-t-2 border-t-[#2962ff]'
        : touchDropPosition === 'below'
          ? 'border-b-2 border-b-[#2962ff]'
          : '';

    return (
      <li
        draggable={false}
        data-testid={`mobile-watchlist-row-${symbol}`}
        data-watchlist-index={index}
        data-section-key={sectionKey}
        className={`relative flex min-h-[66px] items-center border-b border-white/[0.06] px-3.5 py-3 transition-colors select-none ${
          isTouchDraggingThis
            ? 'z-10 bg-[#1b2232] opacity-90 ring-1 ring-[#2962ff]/60'
            : isSelected
              ? 'bg-[#2962ff]/12'
              : 'bg-[#0f131b] active:bg-white/[0.04]'
        } ${dropBorderClass}`}
      >
        {/* Flush-left color flag ribbon (absolute so flagged & unflagged 36px icons stay aligned) */}
        {flagHex !== null && (
          <span
            aria-hidden="true"
            data-testid={`mobile-flag-ribbon-${symbol}`}
            className="pointer-events-none absolute top-1/2 left-0 h-4 w-2 -translate-y-1/2 rounded-r-[3px]"
            style={{ backgroundColor: flagHex }}
          />
        )}

        {isEditMode ? (
          <>
            {/* Touch-safe drag handle mapped to full watchlist indices */}
            <button
              type="button"
              disabled={!canReorderInSection}
              data-testid={`mobile-drag-handle-${symbol}`}
              aria-label={
                canReorderInSection
                  ? `Drag to reorder ${displayLabel}`
                  : `Reorder unavailable for single visible item ${displayLabel}`
              }
              onPointerDown={(e) => {
                if (!canReorderInSection) return;
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // Ignore if pointer capture is unsupported
                }
                onTouchDragStart(sectionKey, index);
              }}
              onPointerMove={(e) => {
                if (!isTouchDraggingThis) return;
                e.preventDefault();
                onTouchDragMove(sectionKey, e.clientY);
              }}
              onPointerUp={(e) => {
                if (!isTouchDraggingThis) return;
                e.preventDefault();
                try {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                } catch {
                  // Ignore
                }
                onTouchDragEnd(sectionKey, false);
              }}
              onPointerCancel={(e) => {
                if (!isTouchDraggingThis) return;
                try {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                } catch {
                  // Ignore
                }
                onTouchDragEnd(sectionKey, true);
              }}
              className={`-ml-2 mr-2 flex h-11 w-9 shrink-0 touch-none items-center justify-center rounded-md transition-colors ${
                canReorderInSection
                  ? 'cursor-grab text-[#9ca3af] active:cursor-grabbing active:bg-white/[0.06] active:text-white'
                  : 'cursor-not-allowed text-[#4b5563] opacity-40'
              }`}
            >
              <GripVertical className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 flex-1 items-center gap-3">
              <AssetIcon
                symbol={symbol}
                assetType={isStock ? 'stock' : 'crypto'}
                logoUrl={pair?.logoUrl}
                size={36}
                className="shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    title={displayLabel}
                    className="min-w-0 truncate font-sans text-[17px] font-semibold leading-tight text-[#f3f4f6]"
                  >
                    {displayLabel}
                  </span>
                  {holdingBadge && (
                    <span
                      data-testid={`watchlist-holding-badge-${symbol}`}
                      title={holdingBadge.tooltip}
                      className="shrink-0 rounded border border-[#2962ff]/35 bg-[#2962ff]/15 px-1.5 py-0.5 font-mono text-xs font-medium leading-none text-[#8ab4ff] tabular-nums"
                    >
                      {holdingBadge.formattedQty}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate text-[13.5px] leading-snug text-[#9ca3af]">
                  {subtitleText}
                </div>
              </div>
            </div>

            <button
              type="button"
              data-testid={`mobile-remove-${symbol}`}
              aria-label={`Remove ${displayLabel} from watchlist`}
              onClick={() => onRemoveSymbol(symbol)}
              className="ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[#f87171] transition-colors active:bg-[#f87171]/15"
            >
              <Trash2 className="h-5 w-5" />
            </button>
          </>
        ) : (
          <>
            {/* Combined Left-Edge + 36px Icon Flag Touch Zone (tap = cycle, long-press = color picker) */}
            <button
              ref={flagTargetRef}
              type="button"
              data-testid={`watchlist-flag-${symbol}`}
              data-flag-value={flagColor !== null ? flagColor : 'none'}
              aria-label={
                flagMeta
                  ? `${displayLabel} flag: ${flagMeta.label}. Tap to cycle or press and hold for colors`
                  : `Flag ${displayLabel}. Tap to cycle or press and hold for colors`
              }
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                clearLongPressTimer();
                longPressTriggeredRef.current = false;
                pressOriginRef.current = { x: e.clientX, y: e.clientY };
                longPressTimerRef.current = window.setTimeout(() => {
                  longPressTriggeredRef.current = true;
                  longPressTimerRef.current = null;
                  const rect = flagTargetRef.current?.getBoundingClientRect();
                  const anchorX = rect ? rect.left + 132 : e.clientX + 120;
                  const anchorY = rect ? rect.bottom - 4 : e.clientY;
                  onOpenFlagPopover(symbol, anchorX, anchorY);
                }, MOBILE_FLAG_LONG_PRESS_MS);
              }}
              onPointerMove={(e) => {
                const origin = pressOriginRef.current;
                if (!origin) return;
                if (
                  Math.hypot(e.clientX - origin.x, e.clientY - origin.y) >
                  MOBILE_FLAG_MOVE_TOLERANCE_PX
                ) {
                  clearLongPressTimer();
                }
              }}
              onPointerUp={clearLongPressTimer}
              onPointerCancel={clearLongPressTimer}
              onPointerLeave={clearLongPressTimer}
              onClick={(e) => {
                e.stopPropagation();
                if (longPressTriggeredRef.current) {
                  longPressTriggeredRef.current = false;
                  return;
                }
                onClearFlagPopover();
                onSetSymbolFlag(symbol, nextWatchlistFlagColor(flagColor));
              }}
              className="-my-3 -ml-3.5 flex min-h-[64px] shrink-0 select-none items-center justify-center py-3 pl-3.5 pr-3 [-webkit-touch-callout:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962ff]"
            >
              <AssetIcon
                symbol={symbol}
                assetType={isStock ? 'stock' : 'crypto'}
                logoUrl={pair?.logoUrl}
                size={36}
              />
            </button>

            {/* Row Body: Tap anywhere right of icon to open chart */}
            <button
              type="button"
              onClick={() => {
                onClearFlagPopover();
                onSelectSymbol(symbol);
                onCloseMobile();
              }}
              className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left focus-visible:outline-none"
            >
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    title={displayLabel}
                    className="min-w-0 truncate font-sans text-[17px] font-semibold leading-tight text-[#f3f4f6]"
                  >
                    {displayLabel}
                  </span>
                  {holdingBadge && (
                    <span
                      data-testid={`watchlist-holding-badge-${symbol}`}
                      title={holdingBadge.tooltip}
                      className="shrink-0 rounded border border-[#2962ff]/35 bg-[#2962ff]/15 px-1.5 py-0.5 font-mono text-xs font-medium leading-none text-[#8ab4ff] tabular-nums"
                    >
                      {holdingBadge.formattedQty}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate text-[13.5px] leading-snug text-[#9ca3af]">
                  {subtitleText}
                </div>
              </div>

              <div className="shrink-0 whitespace-nowrap text-right tabular-nums">
                <div className="text-[17px] font-semibold leading-tight text-[#f3f4f6]">
                  {price !== undefined ? `${prefix}${formatPrice(price, activePrecision)}` : '—'}
                </div>
                <div
                  className={`mt-0.5 text-[14px] font-medium leading-snug whitespace-nowrap ${
                    mobileChange.hasChange
                      ? mobileChange.isUp
                        ? 'text-[#34d399]'
                        : 'text-[#f87171]'
                      : 'text-[#6b7280]'
                  }`}
                >
                  {mobileChange.absText !== null ? (
                    <span className="inline-flex items-center gap-2 whitespace-nowrap">
                      <span>{mobileChange.absText}</span>
                      <span>{mobileChange.pctText}</span>
                    </span>
                  ) : (
                    <span>{mobileChange.pctText}</span>
                  )}
                </div>
              </div>
            </button>
          </>
        )}
      </li>
    );
  }

  return (
    <li
      draggable
      onDragStart={() => onDragStartIndex(index)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={() => onDropAtIndex(index)}
      onDragEnd={onDragEnd}
      onContextMenu={(e) => {
        e.preventDefault();
        onOpenFlagPopover(symbol, e.clientX, e.clientY);
      }}
      className={`group relative flex items-center justify-between px-2 py-[var(--vv-watchlist-row-py)] transition-colors ${
        isSelected ? 'bg-[#2962ff]/15' : 'hover:bg-[#1e222d]'
      }`}
    >
      {/* Left-Side Clickable Bookmark Flag (Click cycles color; Right-click opens picker) */}
      <button
        type="button"
        data-testid={`watchlist-flag-${symbol}`}
        data-flag-value={flagColor !== null ? flagColor : 'none'}
        aria-label={
          flagMeta
            ? `${displayLabel} flag: ${flagMeta.label}. Click to cycle or right-click to choose`
            : `Flag ${displayLabel}. Click to cycle or right-click to choose`
        }
        title={
          flagMeta
            ? `Flag: ${flagMeta.label} (Click to cycle · Right-click for menu)`
            : 'Flag symbol (Click to cycle · Right-click for menu)'
        }
        onClick={(e) => {
          e.stopPropagation();
          onClearFlagPopover();
          onSetSymbolFlag(symbol, nextWatchlistFlagColor(flagColor));
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenFlagPopover(symbol, e.clientX, e.clientY);
        }}
        className={`mr-1 flex h-5 w-4 shrink-0 items-center justify-center rounded transition-opacity ${
          flagHex !== null
            ? 'opacity-100'
            : 'text-[#5d606b] opacity-40 hover:opacity-100 group-hover:opacity-80'
        }`}
      >
        <Bookmark
          className="h-3 w-3"
          style={flagHex !== null ? { color: flagHex, fill: flagHex } : undefined}
        />
      </button>

      <button
        type="button"
        onClick={() => {
          onSelectSymbol(symbol);
          if (window.innerWidth < 1024) onCloseMobile();
        }}
        className="flex min-w-0 flex-1 items-center justify-between gap-1 text-left"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5 pr-0.5">
          <AssetIcon
            symbol={symbol}
            assetType={isStock ? 'stock' : 'crypto'}
            logoUrl={pair?.logoUrl}
            size={18}
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1">
              <span
                title={displayLabel}
                className={`shrink-0 max-w-full truncate font-mono font-semibold leading-tight text-[length:var(--vv-ticker-size)] ${
                  isSelected ? 'text-white' : 'text-[#d1d4dc]'
                }`}
              >
                {displayLabel}
              </span>
              {holdingBadge && (
                <span
                  data-testid={`watchlist-holding-badge-${symbol}`}
                  title={holdingBadge.tooltip}
                  className="min-w-0 shrink truncate rounded border border-[#2962ff]/30 bg-[#2962ff]/15 px-1 py-[1px] font-mono text-[8.5px] font-medium leading-none text-[#7ba4ff] tabular-nums"
                >
                  {holdingBadge.formattedQty}
                </span>
              )}
            </div>
            <div className="truncate font-mono text-[9px] text-[#787b86]">{subtitleText}</div>
          </div>
        </div>

        <div className="shrink-0 pl-1 text-right font-mono tabular-nums">
          <div className="font-medium leading-tight text-white text-[length:var(--vv-price-size)]">
            {price !== undefined ? `${prefix}${formatPrice(price, activePrecision)}` : '—'}
          </div>
          <div
            className={`leading-tight text-[length:var(--vv-pct-size)] ${
              changePct !== undefined
                ? isUp
                  ? 'text-[#089981]'
                  : 'text-[#f23645]'
                : 'text-[#5d606b]'
            }`}
          >
            {formatPercent(changePct)}
          </div>
        </div>
      </button>

      {/* Hover / Focus Reorder + Remove Controls (Desktop only) */}
      <div className="absolute right-1.5 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded border border-[#2a2e39] bg-[#131722]/95 px-1 py-0.5 opacity-0 shadow-md transition-opacity group-hover:opacity-100 focus-within:opacity-100 md:flex">
        <button
          type="button"
          disabled={prevInSection === null}
          aria-label={`Move ${displayLabel} up`}
          title="Move up"
          onClick={() => {
            if (prevInSection !== null) {
              onReorderSymbols(index, prevInSection);
            }
          }}
          className="rounded p-0.5 text-[#787b86] hover:bg-[#2a2e39] hover:text-white disabled:opacity-30"
        >
          <ArrowUp className="h-3 w-3" />
        </button>
        <button
          type="button"
          disabled={nextInSection === null}
          aria-label={`Move ${displayLabel} down`}
          title="Move down"
          onClick={() => {
            if (nextInSection !== null) {
              onReorderSymbols(index, nextInSection);
            }
          }}
          className="rounded p-0.5 text-[#787b86] hover:bg-[#2a2e39] hover:text-white disabled:opacity-30"
        >
          <ArrowDown className="h-3 w-3" />
        </button>
        <button
          type="button"
          aria-label={`Remove ${displayLabel} from watchlist`}
          title="Remove"
          onClick={() => onRemoveSymbol(symbol)}
          className="rounded p-0.5 text-[#787b86] hover:bg-[#f23645]/15 hover:text-[#f23645]"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </li>
  );
});

interface SidebarPortfolioTabProps {
  holdings: PortfolioHolding[];
  activeSymbol: string;
  pairMap: Map<string, MarketPair>;
  mobileFullScreen: boolean;
  detailsExpanded: boolean;
  privacyMode: boolean;
  onSelectSymbol: (symbol: string) => void;
  onOpenFullPortfolio: () => void;
  onClose: () => void;
}

const SidebarPortfolioTab = React.memo(function SidebarPortfolioTab({
  holdings,
  activeSymbol,
  pairMap,
  mobileFullScreen,
  detailsExpanded,
  privacyMode,
  onSelectSymbol,
  onOpenFullPortfolio,
  onClose,
}: SidebarPortfolioTabProps) {
  const quotes = useQuotesSnapshot();
  const eurRate = useEurUsdRate();
  const portfolioSummary = useMemo(
    () => computePortfolioSummary(holdings, quotes),
    [holdings, quotes]
  );

  const mask = (value: string) => (privacyMode ? '••••' : value);
  const canShowEur =
    !privacyMode &&
    eurRate !== null &&
    holdings.length > 0 &&
    portfolioSummary.primaryCurrency !== 'EUR';
  const totalValueEur = canShowEur
    ? formatEurEquivalent(portfolioSummary.totalValue, eurRate.rate, { privacyMode })
    : null;
  const totalPnlEur = canShowEur
    ? formatEurEquivalent(portfolioSummary.totalPnl, eurRate.rate, {
        signed: true,
        privacyMode,
      })
    : null;
  const spotTooltip = canShowEur ? formatEurRateTooltip(eurRate, { privacyMode }) : undefined;
  const historicalTooltip = canShowEur
    ? formatEurRateTooltip(eurRate, { historical: true, privacyMode })
    : undefined;

  return (
    <div
      className={
        mobileFullScreen
          ? detailsExpanded
            ? 'flex max-h-[42vh] shrink-0 flex-col overflow-hidden'
            : 'flex min-h-0 flex-1 flex-col overflow-hidden'
          : detailsExpanded
            ? 'flex min-h-[150px] flex-[1_1_42%] flex-col overflow-hidden'
            : 'flex min-h-0 flex-1 flex-col overflow-hidden'
      }
    >
      <div className="border-b border-[#2a2e39] bg-[#0b0e11]/70 px-3 py-2.5">
        <div className="text-[11px] text-[#787b86]">Total Value</div>
        <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular-nums">
          {mask(formatCurrencyAmount(portfolioSummary.totalValue, portfolioSummary.primaryCurrency))}
        </div>
        {totalValueEur && (
          <div
            data-testid="sidebar-portfolio-total-eur"
            title={spotTooltip}
            className="mt-0.5 font-mono text-[11px] text-[#787b86] tabular-nums"
          >
            {totalValueEur}
          </div>
        )}
        <div
          className={`mt-0.5 font-mono text-[11px] tabular-nums ${
            holdings.length === 0
              ? 'text-[#787b86]'
              : portfolioSummary.totalPnl >= 0
                ? 'text-[#089981]'
                : 'text-[#f23645]'
          }`}
        >
          {mask(
            formatCurrencyAmount(
              portfolioSummary.totalPnl,
              portfolioSummary.primaryCurrency,
              2,
              true
            )
          )}{' '}
          ({formatPercent(portfolioSummary.totalPnlPct)})
        </div>
        {totalPnlEur && (
          <div
            data-testid="sidebar-portfolio-pnl-eur"
            title={historicalTooltip}
            className="mt-0.5 font-mono text-[10px] text-[#787b86] tabular-nums"
          >
            {totalPnlEur}
          </div>
        )}

        <button
          type="button"
          onClick={onOpenFullPortfolio}
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded bg-[#2962ff] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors"
        >
          <ExternalLink className="h-3 w-3" />
          <span>Manage Portfolio</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {holdings.length === 0 ? (
          <div className="p-4 text-center text-xs text-[#787b86]">
            No holdings yet. Open Manage Portfolio to track crypto &amp; stock positions.
          </div>
        ) : (
          <ul className="divide-y divide-[#1e222d]">
            {holdings.map((h) => {
              const val = computeHoldingValuation(h, quotes[h.symbol]);
              const displayLabel = formatSymbolDisplay(h.symbol);
              const isSelected = h.symbol === activeSymbol;
              const pnlUp = (val.unrealizedPnl ?? 0) >= 0;

              return (
                <li key={h.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSymbol(h.symbol);
                      if (window.innerWidth < 1024) onClose();
                    }}
                    className={`flex w-full items-center justify-between gap-1.5 px-3 py-[var(--vv-portfolio-sidebar-py)] text-left transition-colors ${
                      isSelected ? 'bg-[#2962ff]/15' : 'hover:bg-[#1e222d]'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2 pr-1.5">
                      <AssetIcon
                        symbol={h.symbol}
                        assetType={h.assetType}
                        logoUrl={pairMap.get(h.symbol)?.logoUrl}
                        size={20}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono font-semibold leading-tight text-white text-[length:var(--vv-ticker-size)]">
                          {displayLabel}
                        </div>
                        <div className="truncate font-mono text-[10px] text-[#787b86] tabular-nums">
                          {mask(formatQuantity(h.quantity))} · {getSymbolSourceLabel(h.symbol)}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="font-medium leading-tight text-white text-[length:var(--vv-price-size)]">
                        {mask(formatCurrencyAmount(val.marketValue ?? val.costBasis, h.currency, 2))}
                      </div>
                      <div
                        className={`leading-tight text-[length:var(--vv-pct-size)] ${
                          val.unrealizedPnl !== null
                            ? pnlUp
                              ? 'text-[#089981]'
                              : 'text-[#f23645]'
                            : 'text-[#5d606b]'
                        }`}
                      >
                        {val.unrealizedPnlPct !== null ? formatPercent(val.unrealizedPnlPct) : '—'}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
});

interface WatchlistSidebarProps {
  isOpen: boolean;
  watchlist: string[];
  watchlistFlags?: Record<string, WatchlistFlagValue>;
  collapsedSections?: WatchlistCollapsedSections;
  holdings: PortfolioHolding[];
  activeSymbol: string;
  activePricePrecision: number;
  activeBarsSummary?: ActiveBarsSummary | null;
  pairs: MarketPair[];
  krakenPairs: MarketPair[];
  kucoinPairs: MarketPair[];
  okxPairs: MarketPair[];
  dexPairs: Record<string, MarketPair>;
  stockMeta: Record<string, StockSearchResult>;
  onSelectSymbol: (symbol: string) => void;
  onAddSymbol: (symbol: string, pair?: MarketPair, stockInfo?: StockSearchResult) => void;
  onRemoveSymbol: (symbol: string) => void;
  onReorderSymbols: (fromIndex: number, toIndex: number) => void;
  onSetSymbolFlag: (symbol: string, color: WatchlistFlagValue) => void;
  onToggleSectionCollapsed: (section: WatchlistSectionKey) => void;
  onUtcDayOpenResolved?: (symbol: string, open: number, utcDayKey?: string) => void;
  mobileFullScreen?: boolean;
  portfolioPrivacyMode?: boolean;
  plottedAiLevels?: PlottedAiLevelsState | null;
  onPlottedAiLevelsChange?: (next: PlottedAiLevelsState | null) => void;
  activeSymbolDrawings?: SerializedDrawing[];
  onPinAiLevel?: (
    symbol: string,
    timeframe: KeyFactsTimeframe,
    level: AiTaLevel,
    levelIndex: number
  ) => void;
  onOpenFullPortfolio: () => void;
  onClose: () => void;
}

export function WatchlistSidebar({
  isOpen,
  watchlist,
  watchlistFlags,
  collapsedSections,
  holdings,
  activeSymbol,
  activePricePrecision,
  activeBarsSummary,
  pairs,
  krakenPairs,
  kucoinPairs,
  okxPairs,
  dexPairs,
  stockMeta,
  onSelectSymbol,
  onAddSymbol,
  onRemoveSymbol,
  onReorderSymbols,
  onSetSymbolFlag,
  onToggleSectionCollapsed,
  onUtcDayOpenResolved,
  mobileFullScreen = false,
  portfolioPrivacyMode = false,
  plottedAiLevels = null,
  onPlottedAiLevelsChange,
  activeSymbolDrawings = [],
  onPinAiLevel,
  onOpenFullPortfolio,
  onClose,
}: WatchlistSidebarProps) {
  const [isBelowMd, setIsBelowMd] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false
  );
  const isPhoneView = mobileFullScreen && isBelowMd;

  const [sidebarTab, setSidebarTab] = useState<'watchlist' | 'portfolio'>('watchlist');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [dexSearchResults, setDexSearchResults] = useState<MarketPair[]>([]);
  const [stockSearchResults, setStockSearchResults] = useState<StockSearchResult[]>([]);
  const [remoteSearching, setRemoteSearching] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [touchDragState, setTouchDragState] = useState<{
    sectionKey: WatchlistSectionKey;
    fromWatchlistIndex: number;
    targetWatchlistIndex: number;
  } | null>(null);
  const [flagFilter, setFlagFilter] = useState<'all' | WatchlistFlagColor>('all');
  const [flagPopover, setFlagPopover] = useState<FlagPopoverState | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState<boolean>(() => !isPhoneView);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSavedSidebarWidth());
  const [isResizing, setIsResizing] = useState(false);
  const flagPopoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const watchlistScrollRef = useRef<HTMLDivElement>(null);
  const touchDragStateRef = useRef(touchDragState);
  touchDragStateRef.current = touchDragState;
  const resizeStartXRef = useRef(0);
  const resizeStartWidthRef = useRef(DEFAULT_SIDEBAR_WIDTH);
  const latestSidebarWidthRef = useRef(sidebarWidth);
  latestSidebarWidthRef.current = sidebarWidth;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const handleChange = () => setIsBelowMd(mq.matches);
    handleChange();
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    if (isPhoneView) {
      setSidebarTab('watchlist');
      setDetailsExpanded(false);
    } else {
      setIsEditMode(false);
      setMobileSearchOpen(false);
      setTouchDragState(null);
    }
  }, [isPhoneView]);

  useEffect(() => {
    if (isPhoneView && mobileSearchOpen) {
      const raf = window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [isPhoneView, mobileSearchOpen]);

  useEffect(() => {
    if (mobileFullScreen) return;
    const handleViewportResize = () => {
      setSidebarWidth((prev) => clampSidebarWidth(prev));
    };
    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, [mobileFullScreen]);

  useEffect(() => {
    if (!isResizing) return;

    const handlePointerMove = (e: PointerEvent) => {
      const deltaX = resizeStartXRef.current - e.clientX;
      const nextWidth = clampSidebarWidth(resizeStartWidthRef.current + deltaX);
      latestSidebarWidthRef.current = nextWidth;
      setSidebarWidth(nextWidth);
    };

    const handlePointerUp = () => {
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      saveSidebarWidth(latestSidebarWidthRef.current);
      // Ensure nested responsive charts reflow cleanly after splitter drag ends
      window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isResizing]);

  useEffect(() => {
    if (!flagPopover) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (flagPopoverRef.current && !flagPopoverRef.current.contains(e.target as Node)) {
        setFlagPopover(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFlagPopover(null);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [flagPopover]);

  const pairMap = useMemo(() => {
    const map = new Map<string, MarketPair>();
    for (const p of pairs) map.set(p.symbol, p);
    for (const p of krakenPairs) map.set(p.symbol, p);
    for (const p of kucoinPairs) map.set(p.symbol, p);
    for (const p of okxPairs) map.set(p.symbol, p);
    for (const [sym, p] of Object.entries(dexPairs)) map.set(sym, p);
    return map;
  }, [pairs, krakenPairs, kucoinPairs, okxPairs, dexPairs]);

  const safeWatchlist = useMemo(
    () =>
      Array.isArray(watchlist)
        ? watchlist.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : [],
    [watchlist]
  );

  const watchlistSet = useMemo(() => new Set(safeWatchlist), [safeWatchlist]);

  const knownBinanceBases = useMemo(() => {
    const set = new Set<string>();
    for (const p of pairs) {
      if (p.quote === 'USDT' || p.quote === 'USD' || p.quote === 'FDUSD' || p.quote === 'USDC') {
        set.add(p.base.toUpperCase());
      }
    }
    return set;
  }, [pairs]);

  const inlineRatioCandidate = useMemo(
    () => parseRatioSearchExpression(searchQuery, knownBinanceBases),
    [searchQuery, knownBinanceBases]
  );

  const queryIsFutures = useMemo(() => isFuturesSymbol(searchQuery.trim()), [searchQuery]);
  const queryIsExplicitDex = useMemo(
    () => isExplicitDexOrAddressQuery(searchQuery),
    [searchQuery]
  );

  const binanceSearchResults = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex || inlineRatioCandidate) return [];
    const q = searchQuery.trim().toUpperCase().replace(/[/-]/g, '');
    if (!q) return [];
    return pairs
      .filter(
        (p) =>
          !watchlistSet.has(p.symbol) &&
          (p.symbol.includes(q) || p.base.includes(q) || p.quote.includes(q))
      )
      .slice(0, 5);
  }, [pairs, searchQuery, watchlistSet, queryIsFutures, queryIsExplicitDex]);

  const krakenSearchResults = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex) return [];
    const q = searchQuery
      .trim()
      .toUpperCase()
      .replace(/^KRAKEN:/, '')
      .replace(/[/-]/g, '');
    if (!q) return [];
    return krakenPairs
      .filter((p) => {
        if (watchlistSet.has(p.symbol)) return false;
        const compact = `${p.base}${p.quote}`;
        const pairCompact = (p.instId ?? '').replace(/[/-]/g, '');
        return (
          compact.includes(q) ||
          pairCompact.includes(q) ||
          p.base.includes(q) ||
          p.quote.includes(q)
        );
      })
      .slice(0, 5);
  }, [krakenPairs, searchQuery, watchlistSet, queryIsFutures, queryIsExplicitDex]);

  const kucoinSearchResults = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex) return [];
    const q = searchQuery
      .trim()
      .toUpperCase()
      .replace(/^KUCOIN:/, '')
      .replace(/[/-]/g, '');
    if (!q) return [];
    return kucoinPairs
      .filter((p) => {
        if (watchlistSet.has(p.symbol)) return false;
        const compact = (p.instId ?? `${p.base}-${p.quote}`).replace('-', '');
        return compact.includes(q) || p.base.includes(q) || p.quote.includes(q);
      })
      .slice(0, 5);
  }, [kucoinPairs, searchQuery, watchlistSet, queryIsFutures, queryIsExplicitDex]);

  const okxSearchResults = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex) return [];
    const q = searchQuery
      .trim()
      .toUpperCase()
      .replace(/^OKX:/, '')
      .replace(/[/-]/g, '');
    if (!q) return [];
    return okxPairs
      .filter((p) => {
        if (watchlistSet.has(p.symbol)) return false;
        const compact = (p.instId ?? '').replace('-', '');
        return compact.includes(q) || p.base.includes(q) || p.quote.includes(q);
      })
      .slice(0, 5);
  }, [okxPairs, searchQuery, watchlistSet, queryIsFutures, queryIsExplicitDex]);

  const hasAnyCexMatch = useMemo(() => {
    if (queryIsFutures || queryIsExplicitDex) return false;
    const q = searchQuery
      .trim()
      .toUpperCase()
      .replace(/^(KRAKEN|KUCOIN|OKX):/, '')
      .replace(/[/-]/g, '');
    if (!q) return false;
    return (
      pairs.some((p) => p.symbol.includes(q) || p.base.includes(q)) ||
      krakenPairs.some((p) => `${p.base}${p.quote}`.includes(q) || p.base.includes(q)) ||
      kucoinPairs.some((p) => `${p.base}${p.quote}`.includes(q) || p.base.includes(q)) ||
      okxPairs.some((p) => `${p.base}${p.quote}`.includes(q) || p.base.includes(q))
    );
  }, [pairs, krakenPairs, kucoinPairs, okxPairs, searchQuery, queryIsFutures, queryIsExplicitDex]);

  const mergedStockSearchResults = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed || queryIsExplicitDex) return [];
    return mergeStockAndFuturesResults(trimmed, stockSearchResults)
      .filter((s) => !watchlistSet.has(s.symbol))
      .slice(0, 6);
  }, [searchQuery, stockSearchResults, watchlistSet, queryIsExplicitDex]);

  // Debounced Yahoo Stocks/ETFs + gated On-Chain DEX lookup right from Watchlist search input
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!isOpen || sidebarTab !== 'watchlist' || trimmed.length < 1 || inlineRatioCandidate) {
      setStockSearchResults([]);
      setDexSearchResults([]);
      setRemoteSearching(false);
      return;
    }

    if (isDemoMode()) {
      const explicitDex = isExplicitDexOrAddressQuery(trimmed);
      setStockSearchResults(
        explicitDex
          ? []
          : searchDemoStocks(trimmed)
              .filter((s) => !watchlistSet.has(s.symbol))
              .slice(0, 5)
      );
      setDexSearchResults([]);
      setRemoteSearching(false);
      return;
    }

    const controller = new AbortController();
    setRemoteSearching(true);
    const looksLikeAddress =
      /^0x[a-fA-F0-9]{40}$/.test(trimmed) ||
      /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed) ||
      (trimmed.length > 24 && /^[a-zA-Z0-9]+$/.test(trimmed));
    const explicitDex = isExplicitDexOrAddressQuery(trimmed);
    const looksLikeFutures = isFuturesSymbol(trimmed);

    const timer = window.setTimeout(async () => {
      try {
        let fetchedStocks: StockSearchResult[] = [];
        if (!explicitDex && !looksLikeAddress) {
          try {
            const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(trimmed)}`, {
              signal: controller.signal,
            });
            const data = res.ok
              ? ((await res.json()) as { results?: StockSearchResult[] })
              : { results: [] };
            fetchedStocks = Array.isArray(data.results) ? data.results : [];
            setStockSearchResults(
              fetchedStocks.filter((s) => !watchlistSet.has(s.symbol)).slice(0, 5)
            );
          } catch (err) {
            if ((err as Error)?.name !== 'AbortError') setStockSearchResults([]);
          }
        } else {
          setStockSearchResults([]);
        }

        const mergedStockCount =
          !explicitDex && !looksLikeAddress
            ? mergeStockAndFuturesResults(trimmed, fetchedStocks).length
            : 0;
        const shouldSearchDex =
          trimmed.length >= 2 &&
          (explicitDex || (!hasAnyCexMatch && !looksLikeFutures && mergedStockCount === 0));

        if (shouldSearchDex) {
          try {
            const res = await fetch(`/api/dex/search?q=${encodeURIComponent(trimmed)}`, {
              signal: controller.signal,
            });
            const data = res.ok
              ? ((await res.json()) as { pairs?: MarketPair[] })
              : { pairs: [] };
            const items = Array.isArray(data.pairs)
              ? data.pairs
                  .filter(
                    (p) =>
                      !watchlistSet.has(p.symbol) &&
                      (looksLikeAddress || (p.liquidityUsd ?? 0) >= 50_000)
                  )
                  .slice(0, 5)
              : [];
            setDexSearchResults(items);
          } catch (err) {
            if ((err as Error)?.name !== 'AbortError') setDexSearchResults([]);
          }
        } else {
          setDexSearchResults([]);
        }
      } finally {
        if (!controller.signal.aborted) setRemoteSearching(false);
      }
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, sidebarTab, searchQuery, watchlistSet, hasAnyCexMatch, inlineRatioCandidate]);

  const holdingsLookup = useMemo(
    () => buildWatchlistHoldingsLookup(holdings, {}),
    [holdings]
  );

  const handleOpenFlagPopover = React.useCallback((symbol: string, x: number, y: number) => {
    setFlagPopover({ symbol, x, y });
  }, []);

  const handleClearFlagPopover = React.useCallback(() => {
    setFlagPopover(null);
  }, []);

  const dragIndexRef = useRef<number | null>(dragIndex);
  dragIndexRef.current = dragIndex;

  const handleDropAtIndex = React.useCallback(
    (targetIndex: number) => {
      if (dragIndexRef.current !== null && dragIndexRef.current !== targetIndex) {
        onReorderSymbols(dragIndexRef.current, targetIndex);
      }
      setDragIndex(null);
    },
    [onReorderSymbols]
  );

  const handleDragEnd = React.useCallback(() => {
    setDragIndex(null);
  }, []);

  const flagCounts = useMemo(() => {
    const counts: Record<WatchlistFlagColor, number> = {
      red: 0,
      blue: 0,
      green: 0,
      amber: 0,
    };
    if (!watchlistFlags) return counts;
    for (const sym of safeWatchlist) {
      const c = watchlistFlags[sym];
      if (c !== undefined && c !== null && counts[c] !== undefined) {
        counts[c]++;
      }
    }
    return counts;
  }, [safeWatchlist, watchlistFlags]);

  const groupedSections = useMemo(() => {
    const buckets: Record<WatchlistSectionKey, Array<{ symbol: string; index: number }>> = {
      crypto: [],
      stocks: [],
      ratios: [],
    };
    safeWatchlist.forEach((symbol, index) => {
      const rawFlag = watchlistFlags !== undefined ? watchlistFlags[symbol] : undefined;
      const flag: WatchlistFlagValue =
        rawFlag !== undefined && rawFlag !== null && rawFlag in FLAG_COLOR_META ? rawFlag : null;
      if (flagFilter !== 'all' && flag !== flagFilter) return;
      let key: WatchlistSectionKey = 'crypto';
      try {
        key = getWatchlistSectionKey(symbol);
      } catch {
        key = 'crypto';
      }
      buckets[key].push({ symbol, index });
    });
    return WATCHLIST_SECTIONS.map((sec) => ({
      ...sec,
      items: buckets[sec.key],
    })).filter((sec) => sec.items.length > 0);
  }, [safeWatchlist, watchlistFlags, flagFilter]);

  const groupedSectionsRef = useRef(groupedSections);
  groupedSectionsRef.current = groupedSections;

  const handleTouchDragStart = React.useCallback(
    (sectionKey: WatchlistSectionKey, watchlistIndex: number) => {
      setFlagPopover(null);
      setTouchDragState({
        sectionKey,
        fromWatchlistIndex: watchlistIndex,
        targetWatchlistIndex: watchlistIndex,
      });
    },
    []
  );

  const handleTouchDragMove = React.useCallback(
    (sectionKey: WatchlistSectionKey, clientY: number) => {
      const current = touchDragStateRef.current;
      if (!current || current.sectionKey !== sectionKey) return;
      const container = watchlistScrollRef.current;
      if (!container) return;

      const rowNodes = container.querySelectorAll<HTMLLIElement>(
        `li[data-section-key="${sectionKey}"][data-watchlist-index]`
      );
      const bands: TouchDragRowBand[] = [];
      rowNodes.forEach((node) => {
        const idxAttr = node.dataset.watchlistIndex;
        if (idxAttr === undefined) return;
        const parsedIdx = Number(idxAttr);
        if (!Number.isInteger(parsedIdx)) return;
        const rect = node.getBoundingClientRect();
        bands.push({
          watchlistIndex: parsedIdx,
          top: rect.top,
          bottom: rect.bottom,
        });
      });
      bands.sort((a, b) => a.top - b.top);

      const nextTarget = resolveTouchDragTargetIndex(
        bands,
        clientY,
        current.targetWatchlistIndex
      );
      if (nextTarget !== current.targetWatchlistIndex) {
        setTouchDragState((prev) =>
          prev && prev.sectionKey === sectionKey
            ? { ...prev, targetWatchlistIndex: nextTarget }
            : prev
        );
      }
    },
    []
  );

  const handleTouchDragEnd = React.useCallback(
    (sectionKey: WatchlistSectionKey, cancelled = false) => {
      const current = touchDragStateRef.current;
      setTouchDragState(null);
      if (cancelled || !current || current.sectionKey !== sectionKey) return;
      const section = groupedSectionsRef.current.find((sec) => sec.key === sectionKey);
      if (!section) return;
      const visibleIndices = section.items.map((item) => item.index);
      const resolved = resolveFilteredReorderTarget(
        visibleIndices,
        current.fromWatchlistIndex,
        current.targetWatchlistIndex
      );
      if (resolved) {
        onReorderSymbols(resolved.fromIndex, resolved.toIndex);
      }
    },
    [onReorderSymbols]
  );

  const handleAddFromSearch = React.useCallback(
    (symbol: string, customPair?: MarketPair, stockInfo?: StockSearchResult) => {
      onAddSymbol(symbol, customPair, stockInfo);
      setSearchQuery('');
      if (isPhoneView) {
        setMobileSearchOpen(false);
      }
    },
    [onAddSymbol, isPhoneView]
  );

  if (!isOpen) return null;

  const effectiveSidebarTab = isPhoneView ? 'watchlist' : sidebarTab;

  return (
    <>
      <aside
        aria-label="Watchlist and Portfolio Sidebar"
        data-testid="watchlist-sidebar"
        style={
          mobileFullScreen
            ? undefined
            : {
                width: `${sidebarWidth}px`,
                minWidth: `${MIN_SIDEBAR_WIDTH}px`,
                maxWidth: `${MAX_SIDEBAR_WIDTH}px`,
              }
        }
        className={
          mobileFullScreen
            ? `flex min-h-0 flex-1 w-full flex-col ${
                detailsExpanded ? 'overflow-y-auto' : 'overflow-hidden'
              } ${isPhoneView ? 'bg-[#0f131b]' : 'bg-[#131722]'} select-none`
            : 'relative hidden lg:flex lg:z-10 lg:min-w-[260px] shrink-0 flex-col border-l border-[#2a2e39] bg-[#131722] select-none'
        }
      >
        {/* Left-Edge Draggable Vertical Splitter Handle (Desktop) */}
        {!mobileFullScreen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize watchlist sidebar"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            data-testid="watchlist-resize-handle"
            title="Drag to resize sidebar · Double-click to reset (290px)"
            onPointerDown={(e) => {
              e.preventDefault();
              resizeStartXRef.current = e.clientX;
              resizeStartWidthRef.current = sidebarWidth;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore if pointer capture is unsupported
              }
              setIsResizing(true);
            }}
            onDoubleClick={() => {
              const reset = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
              setSidebarWidth(reset);
              saveSidebarWidth(reset);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                setSidebarWidth((prev) => {
                  const next = clampSidebarWidth(prev + 16);
                  saveSidebarWidth(next);
                  return next;
                });
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                setSidebarWidth((prev) => {
                  const next = clampSidebarWidth(prev - 16);
                  saveSidebarWidth(next);
                  return next;
                });
              } else if (e.key === 'Home') {
                e.preventDefault();
                const reset = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
                setSidebarWidth(reset);
                saveSidebarWidth(reset);
              }
            }}
            className={`group/resize absolute top-0 bottom-0 -left-[5px] z-30 flex w-[10px] cursor-col-resize touch-none items-center justify-center focus-visible:outline-none ${
              isResizing ? 'bg-[#2962ff]/15' : ''
            }`}
          >
            <div
              className={`h-full w-[2px] transition-colors ${
                isResizing
                  ? 'bg-[#2962ff]'
                  : 'bg-transparent group-hover/resize:bg-[#2962ff]/75 group-focus-visible/resize:bg-[#2962ff]'
              }`}
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 h-7 w-[4px] rounded-full transition-opacity ${
                isResizing
                  ? 'bg-[#5b8cff] opacity-100'
                  : 'bg-[#5b8cff]/80 opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100'
              }`}
            />
          </div>
        )}
        {/* Header with Watchlist | Portfolio Tabs (hidden on < 768px where bottom nav already has both tabs) */}
        {!isPhoneView && (
          <div className="flex items-center justify-between gap-1 border-b border-[#2a2e39] px-2 py-1.5">
            <div
              className="flex flex-1 items-center gap-0.5 rounded bg-[#0b0e11] p-0.5"
              role="tablist"
              aria-label="Sidebar view"
            >
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === 'watchlist'}
                onClick={() => setSidebarTab('watchlist')}
                className={`flex-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  sidebarTab === 'watchlist'
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:text-white'
                }`}
              >
                Watchlist <span className="font-mono opacity-75">{watchlist.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                data-testid="sidebar-portfolio-tab"
                aria-selected={sidebarTab === 'portfolio'}
                onClick={() => setSidebarTab('portfolio')}
                className={`flex-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  sidebarTab === 'portfolio'
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:text-white'
                }`}
              >
                Portfolio <span className="font-mono opacity-75">{holdings.length}</span>
              </button>
            </div>
            {!mobileFullScreen && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Sidebar"
                className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {effectiveSidebarTab === 'watchlist' ? (
          <div
            className={
              mobileFullScreen
                ? detailsExpanded
                  ? 'flex max-h-[42vh] shrink-0 flex-col overflow-hidden'
                  : 'flex min-h-0 flex-1 flex-col overflow-hidden'
                : detailsExpanded
                  ? 'flex min-h-[150px] flex-[1_1_42%] flex-col overflow-hidden'
                  : 'flex min-h-0 flex-1 flex-col overflow-hidden'
            }
          >
            {/* Mobile (< 768px) Single-Row Top Bar: Scrollable Flag Chips + Edit/Done + + Add */}
            {isPhoneView && (
              <div
                data-testid="mobile-watchlist-topbar"
                className="flex shrink-0 items-center gap-2 border-b border-white/[0.08] bg-[#131722] px-3 py-2"
              >
                <div
                  className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  role="group"
                  aria-label="Filter watchlist by flag color"
                  data-testid="watchlist-flag-filters"
                >
                  <div className="flex w-max items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="flag-filter-all"
                      aria-pressed={flagFilter === 'all'}
                      onClick={() => setFlagFilter('all')}
                      className={`h-8 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors ${
                        flagFilter === 'all'
                          ? 'bg-[#2962ff]/20 text-[#7ba4ff]'
                          : 'text-[#9ca3af] active:bg-white/[0.06] active:text-white'
                      }`}
                    >
                      All
                    </button>
                    {WATCHLIST_FLAG_COLORS.map((color) => {
                      const meta = FLAG_COLOR_META[color];
                      const active = flagFilter === color;
                      const count = flagCounts[color];
                      return (
                        <button
                          key={color}
                          type="button"
                          data-testid={`flag-filter-${color}`}
                          aria-label={`Filter by ${meta.label} flag`}
                          aria-pressed={active}
                          title={`${meta.label} flag (${count})`}
                          onClick={() => setFlagFilter(active ? 'all' : color)}
                          className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-[#1e2433] text-white ring-1 ring-white/15'
                              : 'text-[#9ca3af] active:bg-white/[0.06] active:text-white'
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: meta.hex }}
                            aria-hidden="true"
                          />
                          {count > 0 && <span className="tabular-nums">{count}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="mobile-watchlist-edit-toggle"
                    aria-pressed={isEditMode}
                    onClick={() => {
                      setFlagPopover(null);
                      setTouchDragState(null);
                      setIsEditMode((prev) => {
                        const next = !prev;
                        if (next) {
                          setMobileSearchOpen(false);
                          setSearchQuery('');
                        }
                        return next;
                      });
                    }}
                    className={`h-8 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold transition-colors ${
                      isEditMode
                        ? 'bg-[#2962ff] text-white active:bg-[#1e53e5]'
                        : 'bg-[#1b202c] text-[#d1d4dc] active:bg-[#252b3b]'
                    }`}
                  >
                    {isEditMode ? 'Done' : 'Edit'}
                  </button>
                  <button
                    type="button"
                    data-testid="mobile-watchlist-add-toggle"
                    aria-expanded={mobileSearchOpen}
                    onClick={() => {
                      setFlagPopover(null);
                      setTouchDragState(null);
                      setMobileSearchOpen((prev) => {
                        const next = !prev;
                        if (next) {
                          setIsEditMode(false);
                        } else {
                          setSearchQuery('');
                        }
                        return next;
                      });
                    }}
                    className={`flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold transition-colors ${
                      mobileSearchOpen
                        ? 'bg-[#1e2433] text-white ring-1 ring-white/15'
                        : 'bg-[#2962ff]/20 text-[#7ba4ff] active:bg-[#2962ff]/30'
                    }`}
                  >
                    {mobileSearchOpen ? (
                      <>
                        <X className="h-3.5 w-3.5" />
                        <span>Close</span>
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Add Pair / Stock / CA Search (always visible on desktop; on-demand via + Add on < 768px) */}
            {(!isPhoneView || mobileSearchOpen) && (
              <div
                className={
                  isPhoneView
                    ? 'relative shrink-0 border-b border-white/[0.08] bg-[#131722] px-3 py-2.5'
                    : 'relative border-b border-[#2a2e39] p-2'
                }
              >
                <div className="relative flex items-center">
                  <Search
                    className={
                      isPhoneView
                        ? 'pointer-events-none absolute left-3 h-4 w-4 text-[#9ca3af]'
                        : 'pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#787b86]'
                    }
                  />
                  <label htmlFor="watchlist-add-input" className="sr-only">
                    Add crypto pair, stock ticker, futures (ES1!), or contract address to watchlist
                  </label>
                  <input
                    ref={searchInputRef}
                    id="watchlist-add-input"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && isPhoneView) {
                        e.preventDefault();
                        setSearchQuery('');
                        setMobileSearchOpen(false);
                        return;
                      }
                      if (e.key === 'Enter' && inlineRatioCandidate) {
                        e.preventDefault();
                        handleAddFromSearch(inlineRatioCandidate.canonical);
                        return;
                      }
                      if (
                        e.key === 'Enter' &&
                        queryIsFutures &&
                        mergedStockSearchResults.length > 0
                      ) {
                        e.preventDefault();
                        const top = mergedStockSearchResults[0];
                        handleAddFromSearch(top.symbol, undefined, top);
                      }
                    }}
                    placeholder="Add crypto, AAPL, BTC/NVDA, or ES1!"
                    className={
                      isPhoneView
                        ? 'h-10 w-full rounded-lg border border-white/10 bg-[#0b0e14] pl-9 pr-9 text-sm text-white placeholder-[#6b7280] focus:border-[#2962ff] focus:outline-none'
                        : 'h-7 w-full rounded border border-[#2a2e39] bg-[#0b0e11] pl-7 pr-7 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none'
                    }
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setSearchQuery('')}
                      className={
                        isPhoneView
                          ? 'absolute right-2 flex h-7 w-7 items-center justify-center rounded text-[#9ca3af] active:text-white'
                          : 'absolute right-1.5 text-[#787b86] hover:text-white'
                      }
                    >
                      <X className={isPhoneView ? 'h-4 w-4' : 'h-3 w-3'} />
                    </button>
                  )}
                </div>

                {searchQuery.trim().length > 0 && (
                  <div
                    className={
                      isPhoneView
                        ? 'absolute right-3 left-3 top-[52px] z-20 max-h-80 overflow-y-auto rounded-lg border border-white/10 bg-[#0b0e14] shadow-2xl'
                        : 'absolute right-2 left-2 top-10 z-20 max-h-72 overflow-y-auto rounded border border-[#2a2e39] bg-[#0b0e11] shadow-2xl'
                    }
                  >
                    {!inlineRatioCandidate &&
                    binanceSearchResults.length === 0 &&
                    krakenSearchResults.length === 0 &&
                    kucoinSearchResults.length === 0 &&
                    okxSearchResults.length === 0 &&
                    mergedStockSearchResults.length === 0 &&
                    dexSearchResults.length === 0 &&
                    !remoteSearching ? (
                      <div className="px-3 py-2 text-xs text-[#787b86]">No new symbols match</div>
                    ) : (
                      <ul className="divide-y divide-[#1e222d]">
                        {inlineRatioCandidate && (
                          <li>
                            <button
                              type="button"
                              onClick={() => handleAddFromSearch(inlineRatioCandidate.canonical)}
                              className={`flex w-full items-center justify-between gap-2 bg-[#131926] text-left text-white hover:bg-[#1e222d] ${
                                isPhoneView ? 'px-3 py-2.5 text-sm' : 'px-2.5 py-2 text-xs'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <AssetIcon
                                  symbol={inlineRatioCandidate.canonical}
                                  assetType="crypto"
                                  size={isPhoneView ? 24 : 18}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-mono font-semibold">
                                      {inlineRatioCandidate.displayLabel}
                                    </span>
                                    <span className="font-mono text-[9px] font-semibold text-[#38bdf8]">
                                      RATIO
                                    </span>
                                  </div>
                                  <div className="truncate font-mono text-[10px] text-[#787b86]">
                                    {watchlistSet.has(inlineRatioCandidate.canonical)
                                      ? 'Already in watchlist — open ratio chart'
                                      : 'Add & open cross-asset ratio'}
                                  </div>
                                </div>
                              </div>
                              <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                            </button>
                          </li>
                        )}
                        {binanceSearchResults.map((pair) => (
                          <li key={pair.symbol}>
                            <button
                              type="button"
                              onClick={() => handleAddFromSearch(pair.symbol, pair)}
                              className={`flex w-full items-center justify-between gap-2 text-left text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white ${
                                isPhoneView ? 'px-3 py-2.5 text-sm' : 'px-2.5 py-1.5 text-xs'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <AssetIcon
                                  symbol={pair.symbol}
                                  assetType="crypto"
                                  size={isPhoneView ? 24 : 18}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-medium">{pair.symbol}</span>
                                    <span className="text-[9px] text-[#eab308]">Binance</span>
                                  </div>
                                  {pair.priceUsd !== undefined && (
                                    <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                      ${formatPrice(pair.priceUsd, pair.pricePrecision)}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                            </button>
                          </li>
                        ))}

                        {krakenSearchResults.map((pair) => (
                          <li key={pair.symbol}>
                            <button
                              type="button"
                              onClick={() => handleAddFromSearch(pair.symbol, pair)}
                              className={`flex w-full items-center justify-between gap-2 text-left text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white ${
                                isPhoneView ? 'px-3 py-2.5 text-sm' : 'px-2.5 py-1.5 text-xs'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <AssetIcon
                                  symbol={pair.symbol}
                                  assetType="crypto"
                                  size={isPhoneView ? 24 : 18}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-medium">
                                      {formatSymbolDisplay(pair.symbol)}
                                    </span>
                                    <span className="text-[9px] text-[#a78bfa]">Kraken</span>
                                  </div>
                                  {pair.priceUsd !== undefined && (
                                    <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                      {pair.quote === 'EUR' ? '€' : '$'}
                                      {formatPrice(pair.priceUsd, pair.pricePrecision)}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                            </button>
                          </li>
                        ))}

                        {kucoinSearchResults.map((pair) => (
                          <li key={pair.symbol}>
                            <button
                              type="button"
                              onClick={() => handleAddFromSearch(pair.symbol, pair)}
                              className={`flex w-full items-center justify-between gap-2 text-left text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white ${
                                isPhoneView ? 'px-3 py-2.5 text-sm' : 'px-2.5 py-1.5 text-xs'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <AssetIcon
                                  symbol={pair.symbol}
                                  assetType="crypto"
                                  size={isPhoneView ? 24 : 18}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-medium">
                                      {formatSymbolDisplay(pair.symbol)}
                                    </span>
                                    <span className="text-[9px] text-[#10b981]">KuCoin</span>
                                  </div>
                                  {pair.priceUsd !== undefined && (
                                    <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                      {pair.quote === 'EUR' ? '€' : '$'}
                                      {formatPrice(pair.priceUsd, pair.pricePrecision)}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                            </button>
                          </li>
                        ))}

                        {okxSearchResults.map((pair) => (
                          <li key={pair.symbol}>
                            <button
                              type="button"
                              onClick={() => handleAddFromSearch(pair.symbol, pair)}
                              className={`flex w-full items-center justify-between gap-2 text-left text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white ${
                                isPhoneView ? 'px-3 py-2.5 text-sm' : 'px-2.5 py-1.5 text-xs'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <AssetIcon
                                  symbol={pair.symbol}
                                  assetType="crypto"
                                  size={isPhoneView ? 24 : 18}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-medium">
                                      {formatSymbolDisplay(pair.symbol)}
                                    </span>
                                    <span className="text-[9px] text-[#f59e0b]">OKX</span>
                                  </div>
                                  {pair.priceUsd !== undefined && (
                                    <div className="font-mono text-[10px] text-[#787b86] tabular-nums">
                                      ${formatPrice(pair.priceUsd, pair.pricePrecision)}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                            </button>
                          </li>
                        ))}

                        {mergedStockSearchResults.map((st) => {
                          const isFuture = st.quoteType === 'FUTURE' || isFuturesSymbol(st.symbol);
                          return (
                            <li key={st.symbol}>
                              <button
                                type="button"
                                onClick={() => handleAddFromSearch(st.symbol, undefined, st)}
                                className={`flex w-full items-center justify-between gap-2 text-left text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white ${
                                  isPhoneView ? 'px-3 py-2.5 text-sm' : 'px-2.5 py-1.5 text-xs'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <AssetIcon
                                    symbol={st.symbol}
                                    assetType="stock"
                                    size={isPhoneView ? 24 : 18}
                                  />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono font-medium">{st.symbol}</span>
                                      <span
                                        className={`font-mono text-[9px] font-semibold uppercase ${
                                          isFuture ? 'text-[#f59e0b]' : 'text-[#5b8cff]'
                                        }`}
                                      >
                                        {isFuture
                                          ? 'FUTURES · YAHOO'
                                          : st.quoteType === 'ETF'
                                            ? 'ETF'
                                            : 'Stock'}
                                      </span>
                                    </div>
                                    <div className="truncate text-[10px] text-[#787b86]">
                                      {st.name}
                                    </div>
                                  </div>
                                </div>
                                <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                              </button>
                            </li>
                          );
                        })}

                        {remoteSearching &&
                          stockSearchResults.length === 0 &&
                          dexSearchResults.length === 0 && (
                            <li className="flex items-center gap-1.5 px-2.5 py-2 text-[11px] text-[#787b86]">
                              <Loader2 className="h-3 w-3 animate-spin text-[#5b8cff]" />
                              <span>Searching stocks &amp; markets...</span>
                            </li>
                          )}

                        {dexSearchResults.map((pair) => (
                          <li key={pair.symbol}>
                            <button
                              type="button"
                              onClick={() => handleAddFromSearch(pair.symbol, pair)}
                              className={`flex w-full items-center justify-between gap-2 text-left text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white ${
                                isPhoneView ? 'px-3 py-2.5 text-sm' : 'px-2.5 py-1.5 text-xs'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <AssetIcon
                                  symbol={pair.symbol}
                                  assetType="crypto"
                                  logoUrl={pair.logoUrl}
                                  size={isPhoneView ? 24 : 18}
                                />
                                <span className="truncate font-mono font-medium">
                                  {formatSymbolDisplay(pair.symbol)}
                                </span>
                                {pair.chainLabel && (
                                  <span className="shrink-0 font-mono text-[9px] text-[#5b8cff]">
                                    {pair.chainLabel}
                                  </span>
                                )}
                              </div>
                              <Plus className="h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Compact Flag Filter Row (Desktop / >= 768px only; combined into mobile top bar on < 768px) */}
            {!isPhoneView && (
              <div
                className="flex items-center gap-0.5 border-b border-[#2a2e39] bg-[#0b0e11]/60 px-2 py-1"
                role="group"
                aria-label="Filter watchlist by flag color"
                data-testid="watchlist-flag-filters"
              >
                <button
                  type="button"
                  data-testid="flag-filter-all"
                  aria-pressed={flagFilter === 'all'}
                  onClick={() => setFlagFilter('all')}
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                    flagFilter === 'all'
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                  }`}
                >
                  All
                </button>
                {WATCHLIST_FLAG_COLORS.map((color) => {
                  const meta = FLAG_COLOR_META[color];
                  const active = flagFilter === color;
                  const count = flagCounts[color];
                  return (
                    <button
                      key={color}
                      type="button"
                      data-testid={`flag-filter-${color}`}
                      aria-label={`Filter by ${meta.label} flag`}
                      aria-pressed={active}
                      title={`${meta.label} flag (${count})`}
                      onClick={() => setFlagFilter(active ? 'all' : color)}
                      className={`flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                        active
                          ? 'bg-[#1e222d] text-white ring-1 ring-[#3b4150]'
                          : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: meta.hex }}
                        aria-hidden="true"
                      />
                      {count > 0 && <span className="tabular-nums">{count}</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Column Headers (Desktop / >= 768px only) */}
            {!isPhoneView && (
              <div className="grid grid-cols-[1fr_auto] border-b border-[#2a2e39] px-3 py-1 text-[10px] font-medium text-[#787b86]">
                <span>Symbol</span>
                <span className="text-right">Last / Chg%</span>
              </div>
            )}

            {/* Collapsible Categorized Watchlist Sections (CRYPTO / STOCKS) */}
            <div ref={watchlistScrollRef} className="flex-1 overflow-y-auto">
              {safeWatchlist.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#787b86]">
                  Your watchlist is empty. Search above to add crypto pairs, stocks, ETFs, or DEX
                  tokens.
                </div>
              ) : groupedSections.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#787b86]">
                  <p>No symbols flagged {FLAG_COLOR_META[flagFilter as WatchlistFlagColor]?.label}.</p>
                  <button
                    type="button"
                    onClick={() => setFlagFilter('all')}
                    className="mt-1.5 font-medium text-[#5b8cff] hover:underline"
                  >
                    Show all symbols
                  </button>
                </div>
              ) : (
                <div>
                  {groupedSections.map((section) => {
                    const isCollapsed = Boolean(collapsedSections?.[section.key]);
                    const canReorderInSection = section.items.length >= 2;
                    return (
                      <section
                        key={section.key}
                        data-testid={`watchlist-section-${section.key}`}
                        className={
                          isPhoneView
                            ? 'border-b border-white/[0.06] last:border-b-0'
                            : 'border-b border-[#1e222d] last:border-b-0'
                        }
                      >
                        <button
                          type="button"
                          data-testid={`watchlist-section-toggle-${section.key}`}
                          aria-expanded={!isCollapsed}
                          onClick={() => onToggleSectionCollapsed(section.key)}
                          className={
                            isPhoneView
                              ? 'flex w-full items-center justify-between border-b border-white/[0.06] bg-[#0b0e14] px-3.5 py-1.5 text-left transition-colors active:bg-white/[0.04]'
                              : 'flex w-full items-center justify-between bg-[#0b0e11]/75 px-2.5 py-1 text-left transition-colors hover:bg-[#1e222d]/80'
                          }
                        >
                          <div className="flex items-center gap-1.5">
                            {isCollapsed ? (
                              <ChevronRight
                                className={
                                  isPhoneView
                                    ? 'h-3.5 w-3.5 text-[#9ca3af]'
                                    : 'h-3 w-3 text-[#787b86]'
                                }
                              />
                            ) : (
                              <ChevronDown
                                className={
                                  isPhoneView
                                    ? 'h-3.5 w-3.5 text-[#9ca3af]'
                                    : 'h-3 w-3 text-[#787b86]'
                                }
                              />
                            )}
                            <span
                              className={
                                isPhoneView
                                  ? 'text-xs font-semibold tracking-wider text-[#9ca3af]'
                                  : 'font-mono text-[10px] font-semibold tracking-wider text-[#868993]'
                              }
                            >
                              {section.label}
                            </span>
                          </div>
                          <span
                            className={
                              isPhoneView
                                ? 'text-xs font-medium text-[#6b7280] tabular-nums'
                                : 'font-mono text-[10px] text-[#5d606b] tabular-nums'
                            }
                          >
                            {section.items.length}
                          </span>
                        </button>

                        {!isCollapsed && (
                          <ul className={isPhoneView ? '' : 'divide-y divide-[#1e222d]'}>
                            {section.items.map(({ symbol, index }, sectionIdx) => {
                              const prevInSection =
                                sectionIdx > 0 ? section.items[sectionIdx - 1].index : null;
                              const nextInSection =
                                sectionIdx < section.items.length - 1
                                  ? section.items[sectionIdx + 1].index
                                  : null;
                              const isTouchDraggingThis =
                                touchDragState !== null &&
                                touchDragState.sectionKey === section.key &&
                                touchDragState.fromWatchlistIndex === index;
                              const touchDropPosition: 'above' | 'below' | null =
                                touchDragState !== null &&
                                touchDragState.sectionKey === section.key &&
                                touchDragState.targetWatchlistIndex === index &&
                                touchDragState.fromWatchlistIndex !== index
                                  ? touchDragState.fromWatchlistIndex > index
                                    ? 'above'
                                    : 'below'
                                  : null;

                              return (
                                <WatchlistRowErrorBoundary
                                  key={symbol}
                                  symbol={symbol}
                                  onRemove={onRemoveSymbol}
                                >
                                  <WatchlistRow
                                    symbol={symbol}
                                    index={index}
                                    sectionKey={section.key}
                                    prevInSection={prevInSection}
                                    nextInSection={nextInSection}
                                    isSelected={symbol === activeSymbol}
                                    isPhoneView={isPhoneView}
                                    isEditMode={isPhoneView && isEditMode}
                                    canReorderInSection={canReorderInSection}
                                    isTouchDraggingThis={isTouchDraggingThis}
                                    touchDropPosition={touchDropPosition}
                                    pair={pairMap.get(symbol)}
                                    stockInfo={stockMeta[symbol]}
                                    rawFlag={
                                      watchlistFlags !== undefined
                                        ? watchlistFlags[symbol]
                                        : undefined
                                    }
                                    holdingsLookup={holdingsLookup}
                                    onDragStartIndex={setDragIndex}
                                    onDropAtIndex={handleDropAtIndex}
                                    onDragEnd={handleDragEnd}
                                    onTouchDragStart={handleTouchDragStart}
                                    onTouchDragMove={handleTouchDragMove}
                                    onTouchDragEnd={handleTouchDragEnd}
                                    onOpenFlagPopover={handleOpenFlagPopover}
                                    onClearFlagPopover={handleClearFlagPopover}
                                    onSetSymbolFlag={onSetSymbolFlag}
                                    onSelectSymbol={onSelectSymbol}
                                    onReorderSymbols={onReorderSymbols}
                                    onRemoveSymbol={onRemoveSymbol}
                                    onCloseMobile={onClose}
                                  />
                                </WatchlistRowErrorBoundary>
                              );
                            })}
                          </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right-Click / Long-Press 5-Option Flag Color Popover */}
            {flagPopover && (
              <div
                ref={flagPopoverRef}
                role="menu"
                aria-label="Choose flag color"
                data-testid="flag-color-popover"
                style={{
                  left: Math.min(
                    Math.max(8, flagPopover.x - 120),
                    (typeof window !== 'undefined' ? window.innerWidth : 1200) -
                      (isPhoneView ? 184 : 156)
                  ),
                  top: Math.min(
                    Math.max(48, flagPopover.y),
                    (typeof window !== 'undefined' ? window.innerHeight : 800) -
                      (isPhoneView ? 236 : 170)
                  ),
                }}
                className={
                  isPhoneView
                    ? 'fixed z-50 w-44 rounded-lg border border-white/15 bg-[#0b0e14] p-1.5 shadow-2xl'
                    : 'fixed z-50 w-36 rounded border border-[#2a2e39] bg-[#0b0e11] p-1 shadow-2xl'
                }
              >
                {(() => {
                  const rawCurrent =
                    watchlistFlags !== undefined ? watchlistFlags[flagPopover.symbol] : undefined;
                  const isNoneCurrent = rawCurrent === undefined || rawCurrent === null;
                  return (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="flag-popover-none"
                      onClick={() => {
                        onSetSymbolFlag(flagPopover.symbol, null);
                        setFlagPopover(null);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded text-left transition-colors hover:bg-[#1e222d] hover:text-white ${
                        isPhoneView ? 'px-3 py-2 text-sm' : 'px-2 py-1 text-xs'
                      } ${
                        isNoneCurrent ? 'bg-[#1e222d] font-semibold text-white' : 'text-[#868993]'
                      }`}
                    >
                      <Bookmark
                        className={isPhoneView ? 'h-4 w-4 text-[#5d606b]' : 'h-3 w-3 text-[#5d606b]'}
                      />
                      <span>None</span>
                    </button>
                  );
                })()}
                {WATCHLIST_FLAG_COLORS.map((color) => {
                  const meta = FLAG_COLOR_META[color];
                  const rawCurrent =
                    watchlistFlags !== undefined ? watchlistFlags[flagPopover.symbol] : undefined;
                  const isCurrent = rawCurrent === color;
                  return (
                    <button
                      key={color}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onSetSymbolFlag(flagPopover.symbol, color);
                        setFlagPopover(null);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded text-left transition-colors hover:bg-[#1e222d] ${
                        isPhoneView ? 'px-3 py-2 text-sm' : 'px-2 py-1 text-xs'
                      } ${
                        isCurrent ? 'bg-[#1e222d] font-semibold text-white' : 'text-[#d1d4dc]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Bookmark
                          className={isPhoneView ? 'h-4 w-4' : 'h-3 w-3'}
                          style={{ color: meta.hex, fill: meta.hex }}
                        />
                        <span>{meta.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Compact Portfolio Tab inside Right Sidebar (subscribes to quotes only while visible) */
          <SidebarPortfolioTab
            holdings={holdings}
            activeSymbol={activeSymbol}
            pairMap={pairMap}
            mobileFullScreen={mobileFullScreen}
            detailsExpanded={detailsExpanded}
            privacyMode={portfolioPrivacyMode}
            onSelectSymbol={onSelectSymbol}
            onOpenFullPortfolio={onOpenFullPortfolio}
            onClose={onClose}
          />
        )}

        {/* Scrollable Ticker Details Drawer (Desktop right sidebar & Mobile/Narrow Watchlist tab) */}
        <SymbolDetailsCard
          symbol={activeSymbol}
          pair={pairMap.get(activeSymbol)}
          stockInfo={stockMeta[activeSymbol]}
          fallbackRange={activeBarsSummary}
          pricePrecision={activePricePrecision}
          expanded={detailsExpanded}
          mobileFullScreen={mobileFullScreen}
          plottedAiLevels={plottedAiLevels}
          onPlottedAiLevelsChange={onPlottedAiLevelsChange}
          symbolDrawings={activeSymbolDrawings}
          onPinAiLevel={onPinAiLevel}
          onToggleExpanded={() => setDetailsExpanded((prev) => !prev)}
          onUtcDayOpenResolved={onUtcDayOpenResolved}
        />
      </aside>
    </>
  );
}
