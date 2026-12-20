import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Cloud,
  Download,
  Loader2,
  LogOut,
  Merge,
  RotateCcw,
  Send,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  CandleStyleType,
  ChartDisplaySettings,
  DisplayRowDensity,
  MarketBriefCadence,
  MarketBriefDayOfWeek,
  MarketBriefDepth,
  MarketBriefProximityPct,
  MarketBriefSettings,
  PortfolioHolding,
  WorkspaceState,
} from '../types/trading';
import {
  isValidIanaTimeZone,
  MARKET_BRIEF_COMMON_TIMEZONES,
  MARKET_BRIEF_DAYS,
  MARKET_BRIEF_PROXIMITY_OPTIONS,
  resolveMarketBriefTimeZone,
  sanitizeMarketBriefSettings,
} from '../utils/marketBrief';
import {
  buildWorkspaceBackup,
  DEFAULT_ROW_DENSITY,
  DEFAULT_TICKER_FONT_SIZE,
  MAX_TICKER_FONT_SIZE,
  MIN_TICKER_FONT_SIZE,
  resolveRowDensity,
  resolveTickerFontSize,
  TICKER_FONT_SIZE_PRESETS,
  validateWorkspaceBackup,
} from '../utils/storage';
import { PWAInstallButton } from './PWAInstallButton';
import type { DemoMarketBriefPreview } from '../utils/demoMode';
import { formatPercent, formatPrice, formatSymbolDisplay } from '../utils/market';

interface SettingsModalProps {
  isOpen: boolean;
  user: User | null;
  authError: string | null;
  workspace: WorkspaceState;
  portfolio: PortfolioHolding[];
  hasLocalMergePending: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onMergeLocalToCloud: () => void;
  onDismissLocalMerge: () => void;
  onImportWorkspace: (imported: WorkspaceState, importedPortfolio?: PortfolioHolding[]) => void;
  onUpdateDisplay: (next: ChartDisplaySettings) => void;
  onUpdateMarketBrief: (next: MarketBriefSettings) => void;
  onSendBriefNow: (
    settingsOverride?: MarketBriefSettings
  ) => Promise<{ ok: boolean; message: string }>;
  onClose: () => void;
  demoMode?: boolean;
  demoBriefPreview?: DemoMarketBriefPreview | null;
  firebaseConfigured?: boolean;
  onLaunchDemo?: () => void;
}

function buildBriefTimezoneOptions(resolvedBriefTimezone: string): string[] {
  const options: string[] = [...MARKET_BRIEF_COMMON_TIMEZONES];
  try {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidIanaTimeZone(detected) && !options.includes(detected)) {
      options.push(detected);
    }
  } catch {
    // Ignore browser Intl timezone detection failures
  }
  if (!options.includes(resolvedBriefTimezone)) {
    options.push(resolvedBriefTimezone);
  }
  return options;
}

export function SettingsModal({
  isOpen,
  user,
  authError,
  workspace,
  portfolio,
  hasLocalMergePending,
  onSignIn,
  onSignOut,
  onMergeLocalToCloud,
  onDismissLocalMerge,
  onImportWorkspace,
  onUpdateDisplay,
  onUpdateMarketBrief,
  onSendBriefNow,
  onClose,
  demoMode = false,
  demoBriefPreview = null,
  firebaseConfigured = true,
  onLaunchDemo,
}: SettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [backupMessage, setBackupMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [sendingBrief, setSendingBrief] = useState(false);
  const [briefStatus, setBriefStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setBackupMessage(null);
    setBriefStatus(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const totalDrawings = Object.values(workspace.drawingsBySymbol).reduce(
    (sum, list) => sum + list.length,
    0
  );

  const handleExport = () => {
    const payload = buildWorkspaceBackup(workspace, portfolio);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    anchor.href = url;
    anchor.download = `vinnieview-backup-${dateStamp}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    setBackupMessage({
      type: 'success',
      text: `Exported ${workspace.watchlist.length} watchlist symbols, ${totalDrawings} drawings, and ${portfolio.length} portfolio holdings.`,
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const result = validateWorkspaceBackup(text);
      if (!result.ok) {
        setBackupMessage({ type: 'error', text: result.error });
        return;
      }
      onImportWorkspace(result.workspace, result.portfolio);
      const importedDrawings = Object.values(result.workspace.drawingsBySymbol).reduce(
        (sum, list) => sum + list.length,
        0
      );
      const holdingsNote =
        result.portfolio !== undefined ? `, and ${result.portfolio.length} portfolio holdings` : '';
      setBackupMessage({
        type: 'success',
        text: `Imported ${result.workspace.watchlist.length} watchlist symbols, ${importedDrawings} drawings${holdingsNote}.`,
      });
    } catch {
      setBackupMessage({ type: 'error', text: 'Failed to read the selected file.' });
    }
  };

  const tickerFontSize = resolveTickerFontSize(workspace.display);
  const rowDensity = resolveRowDensity(workspace.display);
  const isTypographyModified =
    tickerFontSize !== DEFAULT_TICKER_FONT_SIZE || rowDensity !== DEFAULT_ROW_DENSITY;
  const marketBrief = sanitizeMarketBriefSettings(workspace.marketBrief);
  const resolvedBriefTimezone = resolveMarketBriefTimeZone(marketBrief.timezone);
  const briefTimezoneOptions = buildBriefTimezoneOptions(resolvedBriefTimezone);

  const handleBriefFieldUpdate = (patch: Partial<MarketBriefSettings>) => {
    setBriefStatus(null);
    onUpdateMarketBrief(sanitizeMarketBriefSettings({ ...marketBrief, ...patch }));
  };

  const handleSendBriefClick = async () => {
    if (sendingBrief) return;
    setSendingBrief(true);
    setBriefStatus(null);
    try {
      const result = await onSendBriefNow(marketBrief);
      setBriefStatus({
        type: result.ok ? 'success' : 'error',
        text: result.message,
      });
    } catch {
      setBriefStatus({
        type: 'error',
        text: 'Unable to send market brief preview right now.',
      });
    } finally {
      setSendingBrief(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Settings"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-8 sm:pt-12 px-3 pb-6 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-md flex-col overflow-hidden rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-[#2a2e39] px-4 py-3">
          <h2 className="text-sm font-semibold text-white">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 divide-y divide-[#1e222d] overflow-y-auto px-4 py-2">
          {/* Cloud Sync Section */}
          <section className="py-3">
            <h3 className="text-xs font-semibold text-white">Cloud Sync (Firebase)</h3>
            {!user ? (
              firebaseConfigured ? (
                <div className="mt-2">
                  <p className="text-xs text-[#868993]">
                    Your watchlist, indicators, and per-symbol drawings are saved locally in this
                    browser. Sign in with Google to sync across desktop and mobile devices.
                  </p>
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="mt-3 flex w-full items-center justify-center gap-2 rounded bg-[#2962ff] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors"
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    <span>Sign in with Google</span>
                  </button>
                </div>
              ) : (
                <div className="mt-2" data-testid="settings-firebase-unconfigured">
                  <p className="text-xs text-[#868993]">
                    Firebase is not configured in this environment. Your workspace saves locally in
                    this browser. Set <span className="font-mono text-[#d1d4dc]">VITE_FIREBASE_*</span>{' '}
                    environment variables (or add{' '}
                    <span className="font-mono text-[#d1d4dc]">firebase-applet-config.json</span>) to
                    enable cloud sync.
                  </p>
                  {!demoMode && onLaunchDemo && (
                    <button
                      type="button"
                      onClick={onLaunchDemo}
                      className="mt-3 flex w-full items-center justify-center gap-2 rounded bg-[#2962ff] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Launch Demo Mode</span>
                    </button>
                  )}
                </div>
              )
            ) : (
              <div className="mt-2 space-y-2.5">
                <div className="flex items-center justify-between rounded border border-[#2a2e39] bg-[#0b0e11] px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">
                      {user.displayName || 'Google Account'}
                    </div>
                    <div className="truncate text-[11px] text-[#868993]">{user.email}</div>
                  </div>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="ml-3 flex items-center gap-1 rounded border border-[#2a2e39] px-2.5 py-1 text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white shrink-0"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>

                {hasLocalMergePending && (
                  <div className="rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 p-2.5">
                    <p className="text-xs text-[#f5d08a]">
                      Local watchlist changes or drawings were found from before sign-in. Merge them
                      into your cloud workspace?
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={onMergeLocalToCloud}
                        className="flex items-center gap-1.5 rounded bg-[#2962ff] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1e53e5]"
                      >
                        <Merge className="h-3.5 w-3.5" />
                        <span>Merge Local Data</span>
                      </button>
                      <button
                        type="button"
                        onClick={onDismissLocalMerge}
                        className="rounded border border-[#2a2e39] px-2.5 py-1 text-xs text-[#868993] hover:text-white"
                      >
                        Keep Cloud Only
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {authError && (
              <p role="alert" className="mt-2 text-xs text-[#f23645]">
                {authError}
              </p>
            )}
          </section>

          {/* Chart Appearance */}
          <section className="py-3">
            <h3 className="text-xs font-semibold text-white">Chart Display</h3>
            <div className="mt-2.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Candle Style</span>
                <div className="flex items-center gap-1 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5">
                  {(
                    [
                      { id: 'candle_solid', label: 'Solid' },
                      { id: 'candle_stroke', label: 'Hollow' },
                      { id: 'area', label: 'Area' },
                    ] as Array<{ id: CandleStyleType; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateDisplay({ ...workspace.display, candleType: opt.id })
                      }
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        workspace.display.candleType === opt.id
                          ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                          : 'text-[#868993] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Price Scale</span>
                <div className="flex items-center gap-1 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5">
                  {(
                    [
                      { id: 'normal', label: 'Normal' },
                      { id: 'logarithm', label: 'Log' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateDisplay({ ...workspace.display, priceScale: opt.id })
                      }
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        workspace.display.priceScale === opt.id
                          ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                          : 'text-[#868993] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Background Grid</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Toggle Background Grid"
                  aria-checked={workspace.display.showGrid}
                  onClick={() =>
                    onUpdateDisplay({
                      ...workspace.display,
                      showGrid: !workspace.display.showGrid,
                    })
                  }
                  className={`h-5 w-9 rounded-full transition-colors ${
                    workspace.display.showGrid ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                  }`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                      workspace.display.showGrid ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Chart Watermark</span>
                <button
                  type="button"
                  role="switch"
                  data-testid="toggle-watermark"
                  aria-label="Toggle Chart Watermark"
                  aria-checked={workspace.display.showWatermark}
                  onClick={() =>
                    onUpdateDisplay({
                      ...workspace.display,
                      showWatermark: !workspace.display.showWatermark,
                    })
                  }
                  className={`h-5 w-9 rounded-full transition-colors ${
                    workspace.display.showWatermark ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                  }`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                      workspace.display.showWatermark ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Trade Execution Markers</span>
                <button
                  type="button"
                  role="switch"
                  data-testid="toggle-trade-markers"
                  aria-label="Toggle Trade Execution Markers"
                  aria-checked={workspace.display.showTradeMarkers !== false}
                  onClick={() =>
                    onUpdateDisplay({
                      ...workspace.display,
                      showTradeMarkers: workspace.display.showTradeMarkers === false,
                    })
                  }
                  className={`h-5 w-9 rounded-full transition-colors ${
                    workspace.display.showTradeMarkers !== false ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                  }`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                      workspace.display.showTradeMarkers !== false
                        ? 'translate-x-4'
                        : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Average Entry Line</span>
                <button
                  type="button"
                  role="switch"
                  data-testid="toggle-avg-entry-line"
                  aria-label="Toggle Average Entry Line"
                  aria-checked={workspace.display.showAvgEntryLine !== false}
                  onClick={() =>
                    onUpdateDisplay({
                      ...workspace.display,
                      showAvgEntryLine: workspace.display.showAvgEntryLine === false,
                    })
                  }
                  className={`h-5 w-9 rounded-full transition-colors ${
                    workspace.display.showAvgEntryLine !== false ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                  }`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                      workspace.display.showAvgEntryLine !== false
                        ? 'translate-x-4'
                        : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Display & Typography */}
          <section className="py-3" data-testid="display-typography-section">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-white">Display &amp; Typography</h3>
              <button
                type="button"
                data-testid="reset-display-settings-btn"
                onClick={() =>
                  onUpdateDisplay({
                    ...workspace.display,
                    tickerFontSize: DEFAULT_TICKER_FONT_SIZE,
                    rowDensity: DEFAULT_ROW_DENSITY,
                  })
                }
                disabled={!isTypographyModified}
                className="inline-flex items-center gap-1 rounded border border-[#2a2e39] px-2 py-0.5 text-[11px] font-medium text-[#868993] transition-colors hover:border-[#3b4150] hover:text-white disabled:cursor-default disabled:opacity-45"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset Display Settings</span>
              </button>
            </div>

            <div className="mt-2.5 space-y-3">
              {/* Ticker & Price Font Size Presets + Fine-Tune Slider */}
              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="ticker-font-size-slider"
                    className="text-xs text-[#868993]"
                  >
                    Ticker &amp; Price Font Size
                  </label>
                  <span
                    data-testid="ticker-font-size-value"
                    className="font-mono text-xs font-semibold text-[#5b8cff] tabular-nums"
                  >
                    {tickerFontSize}px
                  </span>
                </div>

                <div
                  role="group"
                  aria-label="Ticker and price font size presets"
                  className="mt-2 grid grid-cols-4 gap-1 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
                >
                  {TICKER_FONT_SIZE_PRESETS.map((preset) => {
                    const active = tickerFontSize === preset.size;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`ticker-size-preset-${preset.id}`}
                        aria-pressed={active}
                        onClick={() =>
                          onUpdateDisplay({
                            ...workspace.display,
                            tickerFontSize: preset.size,
                          })
                        }
                        className={`flex flex-col items-center justify-center rounded px-1.5 py-1 text-center transition-colors ${
                          active
                            ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                            : 'text-[#868993] hover:text-white'
                        }`}
                      >
                        <span className="text-[11px] font-medium leading-tight">
                          {preset.label}
                        </span>
                        <span className="font-mono text-[10px] leading-tight opacity-75 tabular-nums">
                          {preset.size}px
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2.5">
                  <input
                    id="ticker-font-size-slider"
                    data-testid="ticker-font-size-slider"
                    type="range"
                    min={MIN_TICKER_FONT_SIZE}
                    max={MAX_TICKER_FONT_SIZE}
                    step={1}
                    value={tickerFontSize}
                    onChange={(e) =>
                      onUpdateDisplay({
                        ...workspace.display,
                        tickerFontSize: Number(e.target.value),
                      })
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[#2a2e39] accent-[#2962ff]"
                  />
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#5d606b] tabular-nums">
                    <span>{MIN_TICKER_FONT_SIZE}px</span>
                    <span>15px</span>
                    <span>{MAX_TICKER_FONT_SIZE}px</span>
                  </div>
                </div>
              </div>

              {/* Row Density / Padding Toggle */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-[#868993]">Row Density / Padding</div>
                  <div className="text-[10px] text-[#5d606b]">
                    Extra breathing room for larger fonts
                  </div>
                </div>
                <div
                  role="group"
                  aria-label="Row density"
                  className="flex shrink-0 items-center gap-1 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
                >
                  {(
                    [
                      { id: 'compact', label: 'Compact' },
                      { id: 'comfortable', label: 'Comfortable' },
                    ] as Array<{ id: DisplayRowDensity; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`row-density-${opt.id}`}
                      aria-pressed={rowDensity === opt.id}
                      onClick={() =>
                        onUpdateDisplay({
                          ...workspace.display,
                          rowDensity: opt.id,
                        })
                      }
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        rowDensity === opt.id
                          ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                          : 'text-[#868993] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Typography & Density Preview */}
              <div className="overflow-hidden rounded border border-[#2a2e39] bg-[#0b0e11]">
                <div className="flex items-center justify-between gap-2 px-3 py-[var(--vv-watchlist-row-py)]">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono font-semibold leading-tight text-white text-[length:var(--vv-ticker-size)]">
                      BTCUSDT
                    </div>
                    <div className="truncate font-mono text-[9px] text-[#787b86]">
                      Binance Spot · Live Preview
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="font-medium leading-tight text-white text-[length:var(--vv-price-size)]">
                      92,450.00
                    </div>
                    <div className="leading-tight text-[#089981] text-[length:var(--vv-pct-size)]">
                      +2.45%
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Alerts & Notifications — Scheduled Market Brief */}
          <section className="py-3" data-testid="scheduled-market-brief-section">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Bell className="h-3.5 w-3.5 text-[#5b8cff]" />
                <h3 className="text-xs font-semibold text-white">Alerts &amp; Notifications</h3>
              </div>
              <span className="font-mono text-[10px] text-[#787b86]">Telegram Digest</span>
            </div>

            <div className="mt-2.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-3 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-white">Scheduled Market Brief</div>
                  <p className="mt-0.5 text-[11px] text-[#868993]">
                    Receive a scheduled Telegram digest of your portfolio, watchlist movers, and
                    approaching alerts.
                  </p>
                </div>
              </div>

              {/* Cadence selector */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-[#868993]">Cadence</span>
                <div
                  role="group"
                  aria-label="Market brief cadence"
                  className="flex items-center gap-1 rounded border border-[#2a2e39] bg-[#131722] p-0.5"
                >
                  {(
                    [
                      { id: 'off', label: 'Off' },
                      { id: 'daily', label: 'Daily' },
                      { id: 'weekly', label: 'Weekly' },
                    ] as Array<{ id: MarketBriefCadence; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`brief-cadence-${opt.id}`}
                      aria-pressed={marketBrief.cadence === opt.id}
                      onClick={() => handleBriefFieldUpdate({ cadence: opt.id })}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        marketBrief.cadence === opt.id
                          ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                          : 'text-[#868993] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Timezone selector */}
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="market-brief-timezone" className="text-xs text-[#868993]">
                  Timezone
                </label>
                <select
                  id="market-brief-timezone"
                  data-testid="brief-timezone-select"
                  value={resolvedBriefTimezone}
                  onChange={(e) =>
                    handleBriefFieldUpdate({
                      timezone: e.target.value,
                    })
                  }
                  className="max-w-[180px] rounded border border-[#2a2e39] bg-[#131722] px-2 py-1 text-xs text-white focus:border-[#2962ff] focus:outline-none"
                >
                  {briefTimezoneOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              {/* Day-of-Week selector when Weekly */}
              {marketBrief.cadence === 'weekly' && (
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <label htmlFor="market-brief-day" className="text-xs text-[#868993]">
                      Day of Week
                    </label>
                    <div className="text-[10px] text-[#5d606b]">{resolvedBriefTimezone}</div>
                  </div>
                  <select
                    id="market-brief-day"
                    data-testid="brief-day-select"
                    value={marketBrief.dayOfWeek}
                    onChange={(e) =>
                      handleBriefFieldUpdate({
                        dayOfWeek: e.target.value as MarketBriefDayOfWeek,
                      })
                    }
                    className="rounded border border-[#2a2e39] bg-[#131722] px-2.5 py-1 text-xs text-white focus:border-[#2962ff] focus:outline-none"
                  >
                    {MARKET_BRIEF_DAYS.map((day) => (
                      <option key={day.value} value={day.value}>
                        {day.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Brief Depth selector */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[#868993]">Brief Depth</span>
                  <div
                    role="group"
                    aria-label="Market brief depth"
                    className="flex items-center gap-1 rounded border border-[#2a2e39] bg-[#131722] p-0.5"
                  >
                    {(
                      [
                        { id: 'basic', label: 'Basic' },
                        { id: 'detailed', label: 'Detailed' },
                      ] as Array<{ id: MarketBriefDepth; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`brief-depth-${opt.id}`}
                        aria-pressed={marketBrief.depth === opt.id}
                        onClick={() => handleBriefFieldUpdate({ depth: opt.id })}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                          marketBrief.depth === opt.id
                            ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                            : 'text-[#868993] hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="text-[10px] text-[#5d606b]">
                  {marketBrief.depth === 'detailed'
                    ? 'Itemized holdings, full watchlist RSI(14) & EMA 50/200 roundup, and 4–5 bullet AI analysis.'
                    : 'Compact summary: top movers, portfolio totals, approaching alerts, and 3-bullet AI recap.'}
                </div>
              </div>

              {/* Digest section toggles */}
              <div className="space-y-2.5 border-t border-[#1e222d] pt-2.5">
                {/* Portfolio P&L */}
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-[#d1d4dc]">Portfolio P&amp;L</div>
                    <div className="text-[10px] text-[#5d606b]">
                      {marketBrief.depth === 'detailed'
                        ? 'Total value, unrealized P&L, plus itemized holding breakdown'
                        : 'Total value, unrealized gain/loss, top winner & loser'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    data-testid="brief-toggle-portfolio"
                    aria-label="Include Portfolio P&L"
                    aria-checked={marketBrief.includePortfolioPnl}
                    onClick={() =>
                      handleBriefFieldUpdate({
                        includePortfolioPnl: !marketBrief.includePortfolioPnl,
                      })
                    }
                    className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                      marketBrief.includePortfolioPnl ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                        marketBrief.includePortfolioPnl ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {/* Watchlist Movers */}
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-[#d1d4dc]">
                      {marketBrief.depth === 'detailed'
                        ? 'Watchlist Technical Roundup'
                        : 'Watchlist Movers'}
                    </div>
                    <div className="text-[10px] text-[#5d606b]">
                      {marketBrief.depth === 'detailed'
                        ? `All symbols grouped by asset class with ${marketBrief.cadence === 'daily' ? '24h' : '7d'} %, RSI(14), and EMA 50/200`
                        : `Top gainers & losers (${marketBrief.cadence === 'daily' ? '24h change' : '7d / 1W change'})`}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    data-testid="brief-toggle-movers"
                    aria-label="Include Watchlist Movers"
                    aria-checked={marketBrief.includeWatchlistMovers}
                    onClick={() =>
                      handleBriefFieldUpdate({
                        includeWatchlistMovers: !marketBrief.includeWatchlistMovers,
                      })
                    }
                    className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                      marketBrief.includeWatchlistMovers ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                        marketBrief.includeWatchlistMovers ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {/* Approaching Alerts + Proximity Threshold */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs text-[#d1d4dc]">Approaching Alerts</div>
                      <div className="text-[10px] text-[#5d606b]">
                        Active price &amp; EMA alerts close to triggering
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      data-testid="brief-toggle-approaching"
                      aria-label="Include Approaching Alerts"
                      aria-checked={marketBrief.includeApproachingAlerts}
                      onClick={() =>
                        handleBriefFieldUpdate({
                          includeApproachingAlerts: !marketBrief.includeApproachingAlerts,
                        })
                      }
                      className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                        marketBrief.includeApproachingAlerts ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                      }`}
                    >
                      <span
                        className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                          marketBrief.includeApproachingAlerts
                            ? 'translate-x-4'
                            : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  {marketBrief.includeApproachingAlerts && (
                    <div className="flex items-center justify-between gap-2 pl-2">
                      <span className="text-[11px] text-[#868993]">Proximity Threshold</span>
                      <div
                        role="group"
                        aria-label="Approaching alert proximity threshold"
                        className="flex items-center gap-1 rounded border border-[#2a2e39] bg-[#131722] p-0.5"
                      >
                        {MARKET_BRIEF_PROXIMITY_OPTIONS.map((pct: MarketBriefProximityPct) => (
                          <button
                            key={pct}
                            type="button"
                            data-testid={`brief-threshold-${pct}`}
                            aria-pressed={marketBrief.approachingThresholdPct === pct}
                            onClick={() =>
                              handleBriefFieldUpdate({ approachingThresholdPct: pct })
                            }
                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                              marketBrief.approachingThresholdPct === pct
                                ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                                : 'text-[#868993] hover:text-white'
                            }`}
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* AI Market Recap */}
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 text-xs text-[#d1d4dc]">
                      <Sparkles className="h-3 w-3 text-[#f59e0b]" />
                      <span>AI Market Recap</span>
                    </div>
                    <div className="text-[10px] text-[#5d606b]">
                      {marketBrief.depth === 'detailed'
                        ? '4–5 technical bullets: sector rotation, RSI extremes & EMA levels'
                        : '3 concise cross-asset theme bullets from live run data'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    data-testid="brief-toggle-ai"
                    aria-label="Include AI Market Recap"
                    aria-checked={marketBrief.includeAiRecap}
                    onClick={() =>
                      handleBriefFieldUpdate({
                        includeAiRecap: !marketBrief.includeAiRecap,
                      })
                    }
                    className={`h-5 w-9 shrink-0 rounded-full transition-colors ${
                      marketBrief.includeAiRecap ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                        marketBrief.includeAiRecap ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Send Brief Now test button */}
              <div className="border-t border-[#1e222d] pt-2.5">
                <button
                  type="button"
                  data-testid="send-brief-now-btn"
                  disabled={sendingBrief || (!user && !demoMode)}
                  onClick={handleSendBriefClick}
                  className="flex w-full items-center justify-center gap-1.5 rounded bg-[#2962ff] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1e53e5] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {sendingBrief ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Generating &amp; Sending Brief…</span>
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      <span>{demoMode ? 'Preview Brief Now' : 'Send Brief Now'}</span>
                    </>
                  )}
                </button>
                {!user && !demoMode && (
                  <p className="mt-1.5 text-[11px] text-[#787b86]">
                    {firebaseConfigured
                      ? 'Sign in with Google above to sync your brief settings and send a Telegram preview.'
                      : 'Configure Firebase env vars to sync brief settings, or launch Demo Mode to preview a sample brief.'}
                  </p>
                )}
                {briefStatus && (
                  <p
                    role="status"
                    className={`mt-2 text-xs ${
                      briefStatus.type === 'error' ? 'text-[#f23645]' : 'text-[#089981]'
                    }`}
                  >
                    {briefStatus.text}
                  </p>
                )}

                {demoMode && demoBriefPreview && (
                  <div
                    data-testid="demo-market-brief-preview"
                    className="mt-3 space-y-2 rounded border border-[#2a2e39] bg-[#131722] p-2.5 text-[11px] text-[#d1d4dc]"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[#1e222d] pb-1.5">
                      <span className="font-semibold text-white">Sample Brief Preview</span>
                      <span className="font-mono text-[10px] text-[#7dd3fc]">
                        {demoBriefPreview.cadenceLabel} · {demoBriefPreview.depthLabel}
                      </span>
                    </div>

                    {demoBriefPreview.portfolioSummary && (
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#787b86]">
                          Portfolio
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#f8fafc] tabular-nums">
                          {demoBriefPreview.portfolioSummary}
                        </div>
                      </div>
                    )}

                    {demoBriefPreview.movers.length > 0 && (
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#787b86]">
                          Top Watchlist Movers
                        </div>
                        <div className="mt-1 space-y-0.5">
                          {demoBriefPreview.movers.map((m) => (
                            <div
                              key={m.symbol}
                              className="flex items-center justify-between font-mono text-[11px] tabular-nums"
                            >
                              <span className="text-[#d1d4dc]">
                                {formatSymbolDisplay(m.symbol)}
                              </span>
                              <span className="flex items-center gap-2">
                                <span className="text-[#94a3b8]">${formatPrice(m.price)}</span>
                                <span
                                  className={
                                    m.changePct >= 0 ? 'text-[#26a69a]' : 'text-[#ef5350]'
                                  }
                                >
                                  {formatPercent(m.changePct)}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {demoBriefPreview.approachingAlerts.length > 0 && (
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#787b86]">
                          Approaching Alerts
                        </div>
                        <div className="mt-1 space-y-0.5">
                          {demoBriefPreview.approachingAlerts.map((a, idx) => (
                            <div
                              key={`${a.symbol}-${idx}`}
                              className="flex items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="truncate text-[#d1d4dc]">
                                {formatSymbolDisplay(a.symbol)} · {a.conditionLabel}
                              </span>
                              <span className="shrink-0 font-mono text-[#7dd3fc] tabular-nums">
                                {a.distancePct.toFixed(1)}% away
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {demoBriefPreview.aiRecap && (
                      <div className="border-t border-[#1e222d] pt-1.5">
                        <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#f59e0b]">
                          <Sparkles className="h-3 w-3" />
                          <span>AI Market Recap (Demo)</span>
                        </div>
                        <p className="mt-0.5 leading-relaxed text-[#94a3b8]">
                          {demoBriefPreview.aiRecap}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Local Backup & Restore */}
          <section className="py-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-white">Local Backup (JSON)</h3>
              <span className="font-mono text-[11px] text-[#787b86] tabular-nums">
                {workspace.watchlist.length} symbols · {totalDrawings} drawings · {portfolio.length}{' '}
                holdings
              </span>
            </div>
            <p className="mt-1 text-xs text-[#868993]">
              Export or restore all watchlists, indicators, price-level drawings, and portfolio
              holdings.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleExport}
                className="flex items-center justify-center gap-1.5 rounded border border-[#2a2e39] bg-[#1e222d] px-3 py-2 text-xs font-medium text-[#d1d4dc] hover:border-[#3b4150] hover:text-white transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export All Data (JSON)</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded border border-[#2a2e39] bg-[#1e222d] px-3 py-2 text-xs font-medium text-[#d1d4dc] hover:border-[#3b4150] hover:text-white transition-colors"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import Data (JSON)</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              aria-label="Import workspace JSON file"
              onChange={handleFileChange}
              className="hidden"
            />

            {backupMessage && (
              <p
                role="status"
                className={`mt-2 text-xs ${
                  backupMessage.type === 'error' ? 'text-[#f23645]' : 'text-[#089981]'
                }`}
              >
                {backupMessage.text}
              </p>
            )}
          </section>

          {/* App Installation (PWA) */}
          <section className="py-3">
            <PWAInstallButton variant="settings" />
          </section>
        </div>

        <div className="flex items-center justify-between border-t border-[#2a2e39] px-4 py-2 text-[11px] text-[#787b86]">
          <span>VinnieView Terminal</span>
          <a
            href="https://elbstream.com/logos"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#868993] transition-colors hover:text-[#d1d4dc] hover:underline"
          >
            Logos by Elbstream
          </a>
        </div>
      </div>
    </div>
  );
}
