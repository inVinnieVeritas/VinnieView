import React from 'react';
import {
  Activity,
  Briefcase,
  Check,
  Cloud,
  CloudOff,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  Search,
  Settings,
  Undo2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { SaveStatus, TickerQuote, TimeframeInterval } from '../types/trading';
import {
  formatPercent,
  formatPrice,
  formatSymbolDisplay,
  getCurrencySymbol,
  getSymbolChainBadge,
  isOkxSymbol,
  isStockSymbol,
  TIMEFRAMES,
} from '../utils/market';

import { AssetIcon } from './AssetIcon';

interface TopBarProps {
  activeSymbol: string;
  activePairLogoUrl?: string;
  activeInterval: TimeframeInterval;
  pricePrecision: number;
  liveQuote?: TickerQuote;
  activeIndicatorCount: number;
  saveStatus: SaveStatus;
  user: User | null;
  watchlistOpen: boolean;
  portfolioOpen: boolean;
  holdingsCount: number;
  hasLocalMergePending: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onOpenSymbolSearch: () => void;
  onSelectInterval: (interval: TimeframeInterval) => void;
  onToggleIndicators: () => void;
  onTogglePortfolio: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenSettings: () => void;
  onToggleWatchlist: () => void;
  onSignIn: () => void;
}

export function TopBar({
  activeSymbol,
  activePairLogoUrl,
  activeInterval,
  pricePrecision,
  liveQuote,
  activeIndicatorCount,
  saveStatus,
  user,
  watchlistOpen,
  portfolioOpen,
  holdingsCount,
  hasLocalMergePending,
  canUndo,
  canRedo,
  onOpenSymbolSearch,
  onSelectInterval,
  onToggleIndicators,
  onTogglePortfolio,
  onUndo,
  onRedo,
  onOpenSettings,
  onToggleWatchlist,
  onSignIn,
}: TopBarProps) {
  const isUp = (liveQuote?.changePct ?? 0) >= 0;
  const displaySymbol = formatSymbolDisplay(activeSymbol);
  const chainBadge = getSymbolChainBadge(activeSymbol);
  const isOkx = isOkxSymbol(activeSymbol);
  const isStock = isStockSymbol(activeSymbol);
  const stockCurrencyPrefix = isStock ? getCurrencySymbol(liveQuote?.currency) : '';

  return (
    <header className="z-40 flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[#2a2e39] bg-[#131722] px-2.5 select-none">
      {/* Left: Brand, Symbol Search & Timeframes */}
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          data-testid="brand-title"
          className="pr-1.5 text-xs font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          VinnieView
        </span>

        <div className="h-4 w-px bg-[#2a2e39] shrink-0" aria-hidden="true" />

        <button
          type="button"
          data-testid="symbol-search-btn"
          onClick={onOpenSymbolSearch}
          aria-label={`Search symbol, currently ${displaySymbol}`}
          className="flex h-7 items-center gap-1.5 rounded px-2 text-xs font-semibold text-white hover:bg-[#1e222d] transition-colors whitespace-nowrap shrink-0"
        >
          <AssetIcon
            symbol={activeSymbol}
            assetType={isStock ? 'stock' : 'crypto'}
            logoUrl={activePairLogoUrl}
            size={18}
          />
          <span className="font-mono tracking-tight">{displaySymbol}</span>
          <Search className="h-3 w-3 text-[#787b86]" />
          {chainBadge && (
            <span className="font-mono text-[10px] font-medium text-[#5b8cff]">
              {chainBadge}
            </span>
          )}
          {isOkx && (
            <span className="font-mono text-[10px] font-medium text-[#f59e0b]">
              OKX
            </span>
          )}
          {isStock && (
            <span className="font-mono text-[10px] font-medium text-[#868993]">
              {liveQuote?.currency || 'STOCK'}
            </span>
          )}
        </button>

        {liveQuote && (
          <div className="hidden items-center gap-2 px-1 font-mono text-xs tabular-nums sm:flex whitespace-nowrap shrink-0">
            <span className="font-medium text-white">
              {stockCurrencyPrefix}
              {formatPrice(liveQuote.price, pricePrecision)}
            </span>
            <span className={isUp ? 'text-[#089981]' : 'text-[#f23645]'}>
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

        <div className="mx-0.5 h-4 w-px bg-[#2a2e39]" aria-hidden="true" />

        {/* Portfolio Toggle */}
        <button
          type="button"
          data-testid="portfolio-toggle-btn"
          aria-pressed={portfolioOpen}
          onClick={onTogglePortfolio}
          className={`flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            portfolioOpen
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
          }`}
        >
          <Briefcase className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Portfolio</span>
          {holdingsCount > 0 && (
            <span className="font-mono text-[11px] text-[#5b8cff] tabular-nums">
              ({holdingsCount})
            </span>
          )}
        </button>

        <div className="mx-0.5 hidden h-4 w-px bg-[#2a2e39] sm:block" aria-hidden="true" />

        {/* Subtle Undo / Redo Drawing Controls */}
        <div
          className="hidden items-center gap-0.5 shrink-0 sm:flex"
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

      {/* Right: Save Status, Auth, Settings, Watchlist */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Save Status */}
        <button
          type="button"
          onClick={onOpenSettings}
          title={
            user
              ? 'Cloud sync active via Firebase Firestore'
              : 'Saved locally in browser storage — sign in to sync across devices'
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

        {/* Auth Button */}
        {!user ? (
          <button
            type="button"
            onClick={onSignIn}
            className="flex h-7 items-center gap-1.5 rounded bg-[#2962ff] px-2.5 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors whitespace-nowrap shrink-0"
          >
            <span>Sign in</span>
          </button>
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

        {/* Watchlist / Right Panel Toggle */}
        <button
          type="button"
          onClick={onToggleWatchlist}
          title={watchlistOpen ? 'Hide Sidebar' : 'Show Sidebar'}
          aria-label={watchlistOpen ? 'Hide Sidebar' : 'Show Sidebar'}
          aria-pressed={watchlistOpen}
          className={`flex h-7 w-7 items-center justify-center rounded transition-colors shrink-0 ${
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
