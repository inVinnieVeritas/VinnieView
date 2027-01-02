import React, { useEffect, useRef } from 'react';
import {
  Activity,
  Bell,
  Briefcase,
  Check,
  Cloud,
  CloudOff,
  GitCompareArrows,
  Globe,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  Search,
  Settings,
  Smile,
  Undo2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  CompareOverlayItem,
  MarketPair,
  SaveStatus,
  TimeframeInterval,
} from '../types/trading';
import { reconnectActiveFeeds, useFeedConnectionStatus } from '../services/feedStatus';
import { useSymbolQuote } from '../services/quoteStore';
import {
  formatPercent,
  formatPrice,
  formatSymbolDisplay,
  getCurrencySymbol,
  getSymbolChainBadge,
  isFuturesSymbol,
  isKrakenSymbol,
  isKucoinSymbol,
  isOkxSymbol,
  isStockSymbol,
  TIMEFRAMES,
} from '../utils/market';
import { isRatioSymbol } from '../utils/ratio';

import { AssetIcon } from './AssetIcon';
import { ComparePopover } from './ComparePopover';
import { PWAInstallButton } from './PWAInstallButton';
import { VinnieViewLogo } from './VinnieViewLogo';

interface TopBarProps {
  activeSymbol: string;
  activePairLogoUrl?: string;
  activeInterval: TimeframeInterval;
  pricePrecision: number;
  demoMode?: boolean;
  activeIndicatorCount: number;
  saveStatus: SaveStatus;
  user: User | null;
  watchlistOpen: boolean;
  portfolioOpen: boolean;
  alertsOpen: boolean;
  macroStripOpen: boolean;
  activeAlertsCount: number;
  hasUnreadAlertTrigger?: boolean;
  holdingsCount: number;
  hasLocalMergePending: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onBrandClick?: () => void;
  onOpenSymbolSearch: () => void;
  onSelectInterval: (interval: TimeframeInterval) => void;
  onToggleIndicators: () => void;
  onTogglePortfolio: () => void;
  onToggleAlerts: () => void;
  onToggleMacroStrip: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenSettings: () => void;
  onToggleWatchlist: () => void;
  firebaseConfigured?: boolean;
  onLaunchDemo?: () => void;
  onSignIn: () => void;
  compareOverlays: CompareOverlayItem[];
  compareOpen: boolean;
  watchlist: string[];
  pairs: MarketPair[];
  krakenPairs: MarketPair[];
  kucoinPairs: MarketPair[];
  okxPairs: MarketPair[];
  onToggleCompare: () => void;
  onCloseCompare: () => void;
  onAddCompareOverlay: (symbol: string) => void;
  onToggleCompareVisibility: (symbol: string) => void;
  onRemoveCompareOverlay: (symbol: string) => void;
  onClearCompareOverlays: () => void;
  onOpenRatio: (ratioSymbol: string) => void;
  mobilePointAnnotationsVisible?: boolean;
  onToggleMobilePointAnnotations?: () => void;
}

export function TopBar({
  activeSymbol,
  activePairLogoUrl,
  activeInterval,
  pricePrecision,
  demoMode = false,
  activeIndicatorCount,
  saveStatus,
  user,
  watchlistOpen,
  portfolioOpen,
  alertsOpen,
  macroStripOpen,
  activeAlertsCount,
  hasUnreadAlertTrigger = false,
  holdingsCount,
  hasLocalMergePending,
  canUndo,
  canRedo,
  onBrandClick,
  onOpenSymbolSearch,
  onSelectInterval,
  onToggleIndicators,
  onTogglePortfolio,
  onToggleAlerts,
  onToggleMacroStrip,
  onUndo,
  onRedo,
  onOpenSettings,
  onToggleWatchlist,
  firebaseConfigured = true,
  onLaunchDemo,
  onSignIn,
  compareOverlays,
  compareOpen,
  watchlist,
  pairs,
  krakenPairs,
  kucoinPairs,
  okxPairs,
  onToggleCompare,
  onCloseCompare,
  onAddCompareOverlay,
  onToggleCompareVisibility,
  onRemoveCompareOverlay,
  onClearCompareOverlays,
  onOpenRatio,
  mobilePointAnnotationsVisible = true,
  onToggleMobilePointAnnotations,
}: TopBarProps) {
  const liveQuote = useSymbolQuote(activeSymbol);
  const feedConnection = useFeedConnectionStatus();
  const compareContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!compareOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        compareContainerRef.current &&
        !compareContainerRef.current.contains(event.target as Node)
      ) {
        onCloseCompare();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseCompare();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [compareOpen, onCloseCompare]);

  const isUp = (liveQuote?.changePct ?? 0) >= 0;
  const displaySymbol = formatSymbolDisplay(activeSymbol);
  const chainBadge = getSymbolChainBadge(activeSymbol);
  const isRatio = isRatioSymbol(activeSymbol);
  const isKraken = isKrakenSymbol(activeSymbol);
  const isKucoin = isKucoinSymbol(activeSymbol);
  const isOkx = isOkxSymbol(activeSymbol);
  const isStock = isStockSymbol(activeSymbol);
  const stockCurrencyPrefix = isStock && !isRatio ? getCurrencySymbol(liveQuote?.currency) : '';
  const activeCompareCount = compareOverlays.filter((o) => o.symbol !== activeSymbol).length;

  return (
    <header className="z-40 flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-[#2a2e39] bg-[#131722] px-2.5 py-1 select-none">
      {/* Left: Brand, Symbol Search & Timeframes */}
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          data-testid="brand-title"
          onClick={onBrandClick}
          title="VinnieView — Return to Chart View"
          aria-label="VinnieView — Focus main chart view"
          className="group flex h-8 items-center gap-2 rounded px-1 pr-1.5 transition-colors hover:bg-[#1e222d] whitespace-nowrap shrink-0"
        >
          <VinnieViewLogo size={26} />
          <span className="hidden text-base font-bold leading-none tracking-tight sm:inline md:text-lg">
            <span className="text-[#f8fafc]">Vinnie</span>
            <span className="text-[#2962ff]">View</span>
          </span>
        </button>

        <div className="h-4 w-px bg-[#2a2e39] shrink-0" aria-hidden="true" />

        <button
          type="button"
          data-testid="symbol-search-btn"
          onClick={onOpenSymbolSearch}
          aria-label={`Search symbol, currently ${displaySymbol}`}
          className="flex min-h-7 min-w-0 max-w-[165px] sm:max-w-[230px] items-center gap-1.5 rounded px-2 py-0.5 font-semibold text-white hover:bg-[#1e222d] transition-colors whitespace-nowrap shrink-0"
        >
          <AssetIcon
            symbol={activeSymbol}
            assetType={isStock ? 'stock' : 'crypto'}
            logoUrl={activePairLogoUrl}
            size={18}
          />
          <span className="truncate font-mono leading-none tracking-tight text-[length:var(--vv-header-ticker-size)]">
            {displaySymbol}
          </span>
          <Search className="h-3 w-3 shrink-0 text-[#787b86]" />
          {chainBadge && (
            <span className="shrink-0 font-mono text-[10px] font-medium text-[#5b8cff]">
              {chainBadge}
            </span>
          )}
          {isKraken && (
            <span className="shrink-0 font-mono text-[10px] font-medium text-[#a78bfa]">
              KRAKEN
            </span>
          )}
          {isKucoin && (
            <span className="shrink-0 font-mono text-[10px] font-medium text-[#10b981]">
              KUCOIN
            </span>
          )}
          {isOkx && (
            <span className="shrink-0 font-mono text-[10px] font-medium text-[#f59e0b]">
              OKX
            </span>
          )}
          {isRatio && (
            <span className="shrink-0 font-mono text-[10px] font-medium text-[#38bdf8]">
              RATIO
            </span>
          )}
          {isStock && (
            <span
              className={`shrink-0 font-mono text-[10px] font-medium ${
                isFuturesSymbol(activeSymbol) ? 'text-[#f59e0b]' : 'text-[#868993]'
              }`}
            >
              {isFuturesSymbol(activeSymbol) ? 'FUTURES' : liveQuote?.currency || 'STOCK'}
            </span>
          )}
        </button>

        {liveQuote && (
          <div className="hidden items-baseline gap-2 px-1 font-mono tabular-nums sm:flex whitespace-nowrap shrink-0">
            <span className="font-medium leading-none text-white text-[length:var(--vv-header-quote-size)]">
              {stockCurrencyPrefix}
              {formatPrice(liveQuote.price, pricePrecision)}
            </span>
            <span
              className={`leading-none text-[length:var(--vv-pct-size)] ${
                isUp ? 'text-[#089981]' : 'text-[#f23645]'
              }`}
            >
              {formatPercent(liveQuote.changePct)}
            </span>
          </div>
        )}

        <div className="mx-0.5 h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

        {/* Timeframe Selector */}
        <nav
          aria-label="Chart timeframe"
          className="flex items-center gap-0.5 overflow-x-auto no-scrollbar"
        >
          {TIMEFRAMES.map((tf) => {
            const active = tf.interval === activeInterval && !portfolioOpen;
            return (
              <button
                key={tf.interval}
                type="button"
                aria-label={`Timeframe ${tf.label}`}
                aria-pressed={active}
                onClick={() => onSelectInterval(tf.interval)}
                className={`h-7 rounded px-2 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
                }`}
              >
                {tf.label}
              </button>
            );
          })}
        </nav>

        <div className="mx-0.5 hidden h-4 w-px bg-[#2a2e39] sm:block" aria-hidden="true" />

        {/* Indicators Toggle */}
        <button
          type="button"
          onClick={onToggleIndicators}
          aria-label="Open Indicators menu"
          className="flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <Activity className="h-3.5 w-3.5 text-[#868993]" />
          <span className="hidden md:inline">Indicators</span>
          {activeIndicatorCount > 0 && (
            <span className="font-mono text-[11px] text-[#5b8cff] tabular-nums">
              ({activeIndicatorCount})
            </span>
          )}
        </button>

        {/* % Performance Overlay Compare Toggle & Popover */}
        <div ref={compareContainerRef} className="relative shrink-0">
          <button
            type="button"
            data-testid="compare-toggle-btn"
            aria-label="Compare symbols (% performance overlay)"
            aria-expanded={compareOpen}
            aria-pressed={compareOpen || activeCompareCount > 0}
            onClick={onToggleCompare}
            className={`flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              compareOpen || activeCompareCount > 0
                ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                : 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
            }`}
          >
            <GitCompareArrows
              className={`h-3.5 w-3.5 ${
                compareOpen || activeCompareCount > 0 ? 'text-[#5b8cff]' : 'text-[#868993]'
              }`}
            />
            <span className="hidden md:inline">Compare</span>
            {activeCompareCount > 0 && (
              <span className="font-mono text-[11px] text-[#5b8cff] tabular-nums">
                ({activeCompareCount})
              </span>
            )}
          </button>

          <ComparePopover
            isOpen={compareOpen}
            activeSymbol={activeSymbol}
            overlays={compareOverlays}
            watchlist={watchlist}
            pairs={pairs}
            krakenPairs={krakenPairs}
            kucoinPairs={kucoinPairs}
            okxPairs={okxPairs}
            onAddOverlay={onAddCompareOverlay}
            onToggleVisibility={onToggleCompareVisibility}
            onRemoveOverlay={onRemoveCompareOverlay}
            onClearAll={onClearCompareOverlays}
            onOpenRatio={onOpenRatio}
            onClose={onCloseCompare}
          />
        </div>

        {/* Mobile-only 1-tap Point Annotations (Emojis/Stickers/Text Notes) Toggle (< 768px) */}
        {onToggleMobilePointAnnotations && (
          <button
            type="button"
            data-testid="mobile-point-annotations-toggle"
            aria-label={
              mobilePointAnnotationsVisible
                ? 'Hide emojis and text notes'
                : 'Show emojis and text notes'
            }
            aria-pressed={mobilePointAnnotationsVisible}
            title={
              mobilePointAnnotationsVisible
                ? 'Hide emojis & text notes'
                : 'Show emojis & text notes'
            }
            onClick={onToggleMobilePointAnnotations}
            className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors md:hidden ${
              mobilePointAnnotationsVisible
                ? 'bg-[#2962ff]/20 text-[#60a5fa]'
                : 'text-[#5d606b] hover:bg-[#1e222d] hover:text-[#b2b5be]'
            }`}
          >
            <Smile className="h-3.5 w-3.5" />
            {!mobilePointAnnotationsVisible && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute h-[1.5px] w-4 -rotate-45 rounded-full bg-[#868993]"
              />
            )}
          </button>
        )}

        <div className="mx-0.5 hidden h-4 w-px bg-[#2a2e39] lg:block" aria-hidden="true" />

        {/* Portfolio Toggle (Desktop >= 1024px — narrow/mobile uses bottom tab bar) */}
        <button
          type="button"
          data-testid="portfolio-toggle-btn"
          aria-pressed={portfolioOpen}
          onClick={onTogglePortfolio}
          className={`hidden h-7 items-center gap-1.5 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 lg:flex ${
            portfolioOpen
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
          }`}
        >
          <Briefcase className="h-3.5 w-3.5" />
          <span>Portfolio</span>
          {holdingsCount > 0 && (
            <span className="font-mono text-[11px] text-[#5b8cff] tabular-nums">
              ({holdingsCount})
            </span>
          )}
        </button>

        {/* Price Alerts Drawer Toggle (Desktop >= 1024px — narrow/mobile uses bottom tab bar) */}
        <button
          type="button"
          data-testid="alerts-toggle-btn"
          title="Price Alerts"
          aria-label={`Price Alerts (${activeAlertsCount} active)`}
          aria-pressed={alertsOpen}
          onClick={onToggleAlerts}
          className={`relative hidden h-7 items-center gap-1 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 lg:flex ${
            alertsOpen
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
          }`}
        >
          <Bell className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Alerts</span>
          {activeAlertsCount > 0 && (
            <span
              className={`font-mono text-[11px] tabular-nums ${
                hasUnreadAlertTrigger ? 'text-amber-400' : 'text-[#5b8cff]'
              }`}
            >
              ({activeAlertsCount})
            </span>
          )}
          {hasUnreadAlertTrigger && (
            <span
              className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-amber-400"
              aria-hidden="true"
            />
          )}
        </button>

        {/* Macro Market-Context Strip Toggle */}
        <button
          type="button"
          data-testid="macro-strip-toggle-btn"
          title={macroStripOpen ? 'Hide Macro Market Strip' : 'Show Macro Market Strip'}
          aria-label={macroStripOpen ? 'Hide Macro Market Strip' : 'Show Macro Market Strip'}
          aria-pressed={macroStripOpen}
          onClick={onToggleMacroStrip}
          className={`flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            macroStripOpen
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
          }`}
        >
          <Globe
            className={`h-3.5 w-3.5 ${macroStripOpen ? 'text-[#5b8cff]' : 'text-[#868993]'}`}
          />
          <span className="hidden xl:inline">Macro</span>
        </button>

        <div className="mx-0.5 hidden h-4 w-px bg-[#2a2e39] md:block" aria-hidden="true" />

        {/* Subtle Undo / Redo Drawing Controls (Desktop) */}
        <div
          className="hidden items-center gap-0.5 shrink-0 md:flex"
          role="group"
          aria-label="Drawing history"
        >
          <button
            type="button"
            data-testid="undo-btn"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo drawing change (Ctrl+Z)"
            aria-label="Undo drawing change"
            className="flex h-7 w-7 items-center justify-center rounded text-[#868993] hover:bg-[#1e222d] hover:text-white transition-colors disabled:opacity-30 disabled:pointer-events-none"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="redo-btn"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo drawing change (Ctrl+Y / Ctrl+Shift+Z)"
            aria-label="Redo drawing change"
            className="flex h-7 w-7 items-center justify-center rounded text-[#868993] hover:bg-[#1e222d] hover:text-white transition-colors disabled:opacity-30 disabled:pointer-events-none"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Right: Feed Status, Save Status, Auth, Settings, Watchlist */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Compact Live Feed Status Dot (hidden in ?demo=1; click to reconnect when not already reconnecting) */}
        {!demoMode && (() => {
          const { status, hasActiveStreams } = feedConnection;
          const isReconnecting = status === 'reconnecting';
          const isStale = status === 'stale';
          const dotColorClass = isReconnecting
            ? 'bg-[#f59e0b] animate-pulse'
            : isStale
              ? 'bg-[#f23645]'
              : 'bg-[#089981]';
          const statusTooltip = !hasActiveStreams
            ? 'Market feed: Live (Polling)'
            : isReconnecting
              ? 'Market feed: Reconnecting…'
              : isStale
                ? 'Market feed: Stale — Click to reconnect'
                : 'Market feed: Live — Click to reconnect';
          return (
            <button
              type="button"
              data-testid="feed-status-dot"
              data-feed-status={status}
              disabled={!hasActiveStreams || isReconnecting}
              onClick={() => {
                reconnectActiveFeeds();
              }}
              title={statusTooltip}
              aria-label={statusTooltip}
              className={`flex h-7 w-7 items-center justify-center rounded transition-colors shrink-0 ${
                hasActiveStreams && !isReconnecting
                  ? 'hover:bg-[#1e222d] cursor-pointer'
                  : 'cursor-default'
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${dotColorClass}`} aria-hidden="true" />
            </button>
          );
        })()}

        {/* Save Status */}
        <button
          type="button"
          onClick={onOpenSettings}
          title={
            user
              ? 'Cloud sync active via Firebase Firestore'
              : firebaseConfigured
                ? 'Saved locally in browser storage — sign in to sync across devices'
                : 'Saved locally in browser storage (Firebase not configured)'
          }
          aria-label={`Save status: ${saveStatus}`}
          className="hidden h-7 items-center gap-1.5 rounded px-2 text-xs text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc] transition-colors md:flex whitespace-nowrap shrink-0"
        >
          {saveStatus === 'saving' && (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#5b8cff]" />
              <span>Saving</span>
            </>
          )}
          {saveStatus === 'synced' && (
            <>
              <Cloud className="h-3.5 w-3.5 text-[#089981]" />
              <span className="text-[#d1d4dc]">Synced</span>
            </>
          )}
          {saveStatus === 'local' && (
            <>
              <Check className="h-3.5 w-3.5 text-[#868993]" />
              <span>Saved locally</span>
            </>
          )}
          {saveStatus === 'error' && (
            <>
              <CloudOff className="h-3.5 w-3.5 text-[#f23645]" />
              <span className="text-[#f23645]">Sync error</span>
            </>
          )}
        </button>

        {/* Auth Button (or Launch Demo when Firebase is unconfigured on a fresh clone) */}
        {!user ? (
          firebaseConfigured ? (
            <button
              type="button"
              onClick={onSignIn}
              className="flex h-7 items-center gap-1.5 rounded bg-[#2962ff] px-2.5 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Sign in</span>
            </button>
          ) : !demoMode && onLaunchDemo ? (
            <button
              type="button"
              data-testid="launch-demo-btn"
              onClick={onLaunchDemo}
              className="flex h-7 items-center gap-1.5 rounded bg-[#2962ff] px-2.5 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Launch Demo</span>
            </button>
          ) : null
        ) : (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Account and cloud sync settings"
            className="relative flex h-7 items-center gap-1.5 rounded border border-[#2a2e39] bg-[#1e222d] px-2 text-xs font-medium text-[#d1d4dc] hover:border-[#3b4150] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Account'}
                referrerPolicy="no-referrer"
                className="h-4 w-4 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#2962ff] text-[10px] font-bold text-white">
                {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
              </span>
            )}
            <span className="hidden max-w-24 truncate md:inline">
              {user.displayName?.split(' ')[0] || 'Account'}
            </span>
            {hasLocalMergePending && (
              <span className="text-[10px] font-semibold text-[#f59e0b]">Merge</span>
            )}
          </button>
        )}

        {/* Install PWA button (auto-hidden when standalone or unsupported) */}
        <PWAInstallButton variant="topbar" />

        {/* Settings */}
        <button
          type="button"
          onClick={onOpenSettings}
          title="Workspace Settings & Backup"
          aria-label="Workspace Settings"
          className="flex h-7 w-7 items-center justify-center rounded text-[#868993] hover:bg-[#1e222d] hover:text-white transition-colors shrink-0"
        >
          <Settings className="h-4 w-4" />
        </button>

        {/* Watchlist / Right Panel Toggle (Desktop >= 1024px — narrow/mobile uses bottom tab bar) */}
        <button
          type="button"
          onClick={onToggleWatchlist}
          title={watchlistOpen ? 'Hide Sidebar' : 'Show Sidebar'}
          aria-label={watchlistOpen ? 'Hide Sidebar' : 'Show Sidebar'}
          aria-pressed={watchlistOpen}
          className={`hidden h-7 w-7 items-center justify-center rounded transition-colors shrink-0 lg:flex ${
            watchlistOpen
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#868993] hover:bg-[#1e222d] hover:text-white'
          }`}
        >
          {watchlistOpen ? (
            <PanelRightClose className="h-4 w-4" />
          ) : (
            <PanelRightOpen className="h-4 w-4" />
          )}
        </button>
      </div>
    </header>
  );
}
