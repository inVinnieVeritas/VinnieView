import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Cloud,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AlertDraft,
  PriceAlert,
  PriceAlertCondition,
  PushSubscriptionRecord,
  TickerQuote,
} from '../types/trading';
import {
  formatAlertConditionLabel,
  inferDefaultAlertCondition,
} from '../utils/alerts';
import {
  formatPrice,
  formatSymbolDisplay,
  getSymbolVenueLabel,
} from '../utils/market';
import {
  getNotificationPermissionState,
  getVapidPublicKey,
  requestAndSubscribeWebPush,
  unsubscribeWebPush,
  type BrowserPushPermission,
} from '../utils/pwa';
import { AssetIcon } from './AssetIcon';

interface AlertsPanelProps {
  mode: 'drawer' | 'mobile-tab';
  open?: boolean;
  onClose?: () => void;
  alerts: PriceAlert[];
  activeSymbol: string;
  watchlist: string[];
  quotes: Record<string, TickerQuote>;
  draft?: AlertDraft | null;
  onClearDraft?: () => void;
  onCreateAlert: (input: {
    symbol: string;
    condition: PriceAlertCondition;
    targetPrice: number;
    note?: string;
  }) => Promise<void> | void;
  onToggleAlert: (alertId: string) => void;
  onRearmAlert: (alertId: string) => void;
  onDeleteAlert: (alertId: string) => void;
  onSelectSymbol: (symbol: string) => void;
  isSignedIn: boolean;
  pushSubscription: PushSubscriptionRecord | null;
  onUpdatePushSubscription: (sub: PushSubscriptionRecord | null) => Promise<void>;
  onSendTestTelegram?: () => Promise<{ ok: boolean; message: string }>;
  onOpenSignIn?: () => void;
}

type AlertFilterTab = 'active' | 'triggered' | 'all';

export const AlertsPanel: React.FC<AlertsPanelProps> = ({
  mode,
  open = true,
  onClose,
  alerts,
  activeSymbol,
  watchlist,
  quotes,
  draft,
  onClearDraft,
  onCreateAlert,
  onToggleAlert,
  onRearmAlert,
  onDeleteAlert,
  onSelectSymbol,
  isSignedIn,
  pushSubscription,
  onUpdatePushSubscription,
  onSendTestTelegram,
  onOpenSignIn,
}) => {
  const [symbol, setSymbol] = useState<string>(draft?.symbol || activeSymbol);
  const [condition, setCondition] = useState<PriceAlertCondition>(
    draft?.condition ?? 'above'
  );
  const [targetPriceInput, setTargetPriceInput] = useState<string>(
    draft?.targetPrice ? String(draft.targetPrice) : ''
  );
  const [note, setNote] = useState<string>(draft?.note ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [filterTab, setFilterTab] = useState<AlertFilterTab>('all');

  const [permission, setPermission] = useState<BrowserPushPermission>(() =>
    getNotificationPermissionState()
  );
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatusMessage, setPushStatusMessage] = useState<string | null>(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramStatus, setTelegramStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const vapidConfigured = Boolean(getVapidPublicKey());

  // Sync draft (e.g. from horizontal line click) into form fields
  useEffect(() => {
    if (draft) {
      setSymbol(draft.symbol);
      const currentPrice = quotes[draft.symbol]?.price;
      setCondition(
        draft.condition ?? inferDefaultAlertCondition(draft.targetPrice, currentPrice)
      );
      setTargetPriceInput(formatDraftPriceInput(draft.targetPrice));
      setNote(draft.note ?? '');
      setFormError(null);
    }
  }, [draft, quotes]);

  // Keep default symbol aligned when opening without a draft
  useEffect(() => {
    if (open && !draft) {
      setSymbol(activeSymbol);
      const livePrice = quotes[activeSymbol]?.price;
      if (livePrice && Number.isFinite(livePrice)) {
        setTargetPriceInput((prev) => (prev ? prev : formatDraftPriceInput(livePrice)));
      }
      setPermission(getNotificationPermissionState());
    }
  }, [open, activeSymbol, draft, quotes]);

  const symbolChoices = useMemo(() => {
    const set = new Set<string>();
    if (draft?.symbol) set.add(draft.symbol);
    if (activeSymbol) set.add(activeSymbol);
    for (const sym of watchlist) set.add(sym);
    for (const alert of alerts) set.add(alert.symbol);
    return Array.from(set);
  }, [activeSymbol, watchlist, alerts, draft]);

  const activeQuote = quotes[symbol];
  const livePrice = activeQuote?.price;

  const activeCount = useMemo(
    () => alerts.filter((a) => a.active).length,
    [alerts]
  );
  const triggeredCount = useMemo(
    () => alerts.filter((a) => a.triggeredAt !== null).length,
    [alerts]
  );

  const filteredAlerts = useMemo(() => {
    if (filterTab === 'active') return alerts.filter((a) => a.active);
    if (filterTab === 'triggered') return alerts.filter((a) => a.triggeredAt !== null);
    return alerts;
  }, [alerts, filterTab]);

  if (mode === 'drawer' && !open) return null;

  const handleSymbolChange = (nextSym: string) => {
    setSymbol(nextSym);
    onClearDraft?.();
    const nextQuote = quotes[nextSym]?.price;
    if (nextQuote && Number.isFinite(nextQuote)) {
      setTargetPriceInput(formatDraftPriceInput(nextQuote));
    }
  };

  const applyQuickOffset = (pctOffset: number) => {
    if (!livePrice || !Number.isFinite(livePrice)) return;
    const computed = livePrice * (1 + pctOffset);
    setTargetPriceInput(formatDraftPriceInput(computed));
    if (pctOffset > 0) setCondition('above');
    else if (pctOffset < 0) setCondition('below');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const parsedPrice = Number(targetPriceInput.replace(/,/g, '').trim());
    if (!symbol.trim()) {
      setFormError('Select a symbol first.');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setFormError('Enter a valid positive target price.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreateAlert({
        symbol: symbol.trim(),
        condition,
        targetPrice: parsedPrice,
        note: note.trim() || undefined,
      });
      setNote('');
      onClearDraft?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save alert.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushStatusMessage(null);
    try {
      const result = await requestAndSubscribeWebPush();
      setPermission(result.permission);
      setPushStatusMessage(result.message);
      if (result.subscription) {
        await onUpdatePushSubscription(result.subscription);
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushStatusMessage(null);
    try {
      await unsubscribeWebPush();
      await onUpdatePushSubscription(null);
      setPushStatusMessage('Web Push subscription removed for this device.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestTelegram = async () => {
    if (!onSendTestTelegram || telegramBusy) return;
    setTelegramBusy(true);
    setTelegramStatus(null);
    try {
      const result = await onSendTestTelegram();
      setTelegramStatus(result);
    } catch (err) {
      setTelegramStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to send test Telegram alert.',
      });
    } finally {
      setTelegramBusy(false);
    }
  };

  const panelBody = (
    <div className="flex h-full flex-col bg-[#131722] text-[#d1d4dc]">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#2a2e39] px-4 py-3">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[#2962ff]" />
          <h2 className="text-sm font-semibold text-[#f8fafc]">Price Alerts</h2>
          <span className="rounded bg-[#2962ff]/18 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#7aa7ff]">
            {activeCount} active
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isSignedIn ? (
            <span
              title="Synced across your signed-in devices via Firestore"
              className="inline-flex items-center gap-1 rounded bg-[#1e222d] px-2 py-0.5 text-[10px] font-medium text-[#26a69a]"
            >
              <Cloud className="h-3 w-3" />
              Cloud Sync
            </span>
          ) : (
            <button
              type="button"
              onClick={onOpenSignIn}
              className="rounded border border-[#2a2e39] bg-[#1e222d] px-2 py-0.5 text-[10px] font-medium text-[#94a3b8] hover:border-[#2962ff]/60 hover:text-white"
            >
              Sign in to sync
            </button>
          )}
          {mode === 'drawer' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-[#787b86] transition-colors hover:bg-[#2a2e39] hover:text-white"
              aria-label="Close Price Alerts"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {/* Create Alert Form */}
        <form
          onSubmit={handleSubmit}
          className="rounded-md border border-[#2a2e39] bg-[#181c27] p-3 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
              {draft ? 'Alert from Chart Level' : 'New Price Alert'}
            </span>
            {draft && onClearDraft && (
              <button
                type="button"
                onClick={onClearDraft}
                className="text-[11px] text-[#787b86] hover:text-white"
              >
                Reset
              </button>
            )}
          </div>

          {/* Symbol + Live Price */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[#787b86]">
              <label htmlFor="alert-symbol-select">Asset</label>
              {livePrice !== undefined && (
                <span className="tabular-nums text-[#d1d4dc]">
                  Last: <strong className="font-semibold">${formatPrice(livePrice)}</strong>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <AssetIcon symbol={symbol} size={22} />
              <select
                id="alert-symbol-select"
                value={symbol}
                onChange={(e) => handleSymbolChange(e.target.value)}
                className="h-8 flex-1 rounded border border-[#2a2e39] bg-[#131722] px-2 text-xs font-medium text-[#f8fafc] focus:border-[#2962ff] focus:outline-none"
              >
                {symbolChoices.map((sym) => (
                  <option key={sym} value={sym}>
                    {formatSymbolDisplay(sym)} ({getSymbolVenueLabel(sym)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Condition */}
          <div className="space-y-1">
            <span className="block text-[11px] text-[#787b86]">Condition</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'above', label: 'Above' },
                  { id: 'below', label: 'Below' },
                  { id: 'cross', label: 'Crosses' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCondition(opt.id)}
                  className={`h-8 rounded border text-xs font-medium transition-colors ${
                    condition === opt.id
                      ? 'border-[#2962ff] bg-[#2962ff]/20 text-white'
                      : 'border-[#2a2e39] bg-[#131722] text-[#94a3b8] hover:border-[#3c4354] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Target Price */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#787b86]">
              <label htmlFor="alert-price-input">Target Price</label>
              {livePrice && Number(targetPriceInput) > 0 && (
                <span className="tabular-nums text-[11px] text-[#94a3b8]">
                  {formatDistancePct(livePrice, Number(targetPriceInput))} from last
                </span>
              )}
            </div>
            <input
              id="alert-price-input"
              type="number"
              step="any"
              min="0"
              inputMode="decimal"
              value={targetPriceInput}
              onChange={(e) => setTargetPriceInput(e.target.value)}
              placeholder={livePrice ? formatDraftPriceInput(livePrice) : '0.00'}
              className="h-9 w-full rounded border border-[#2a2e39] bg-[#131722] px-2.5 text-sm font-medium tabular-nums text-[#f8fafc] placeholder-[#525866] focus:border-[#2962ff] focus:outline-none"
            />
            {livePrice !== undefined && (
              <div className="flex items-center gap-1">
                {[
                  { label: '-5%', delta: -0.05 },
                  { label: '-2%', delta: -0.02 },
                  { label: 'Last', delta: 0 },
                  { label: '+2%', delta: 0.02 },
                  { label: '+5%', delta: 0.05 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyQuickOffset(preset.delta)}
                    className="flex-1 rounded border border-[#2a2e39] bg-[#131722] py-1 text-[10px] font-medium tabular-nums text-[#94a3b8] transition-colors hover:border-[#3c4354] hover:text-white"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Optional Note */}
          <div className="space-y-1">
            <label htmlFor="alert-note-input" className="block text-[11px] text-[#787b86]">
              Note (optional)
            </label>
            <input
              id="alert-note-input"
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Breakout level or support retest"
              className="h-8 w-full rounded border border-[#2a2e39] bg-[#131722] px-2.5 text-xs text-[#f8fafc] placeholder-[#525866] focus:border-[#2962ff] focus:outline-none"
            />
          </div>

          {formError && (
            <div className="rounded border border-[#ef5350]/40 bg-[#ef5350]/10 px-2.5 py-1.5 text-[11px] text-[#ff8a88]">
              {formError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded bg-[#2962ff] text-xs font-semibold text-white transition-colors hover:bg-[#1e53e5] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {submitting ? 'Saving Alert...' : 'Create Alert'}
          </button>
        </form>

        {/* Browser & Web Push Notifications Settings Card */}
        <div className="rounded-md border border-[#2a2e39] bg-[#181c27] p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
                {permission === 'granted' ? (
                  <BellRing className="h-3.5 w-3.5 text-[#26a69a]" />
                ) : (
                  <BellOff className="h-3.5 w-3.5 text-[#787b86]" />
                )}
                <span>Browser &amp; Push Alerts</span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#787b86]">
                {permission === 'unsupported'
                  ? 'This browser does not support Web Notifications.'
                  : permission === 'denied'
                    ? 'Notifications are blocked in your browser site settings.'
                    : permission === 'granted' && pushSubscription
                      ? 'Web Push subscription is active and synced to your account.'
                      : permission === 'granted' && !vapidConfigured
                        ? 'Live browser alerts are enabled while VinnieView is open. Configure VITE_VAPID_PUBLIC_KEY for server-triggered background push.'
                        : permission === 'granted'
                          ? 'Browser notifications allowed. Click below to register Web Push for this device.'
                          : 'Enable browser notifications to receive instant pop-up alerts when price levels hit.'}
              </p>
            </div>
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            {permission !== 'unsupported' && permission !== 'denied' && (
              <>
                {!(permission === 'granted' && (pushSubscription || !vapidConfigured)) ? (
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void handleEnablePush()}
                    className="inline-flex h-7 items-center gap-1.5 rounded border border-[#2962ff]/60 bg-[#2962ff]/18 px-2.5 text-[11px] font-medium text-[#8cb4ff] transition-colors hover:bg-[#2962ff]/30 hover:text-white disabled:opacity-50"
                  >
                    <BellRing className="h-3 w-3" />
                    {pushBusy ? 'Enabling...' : 'Enable Notifications'}
                  </button>
                ) : (
                  <span className="inline-flex h-7 items-center gap-1 rounded border border-[#26a69a]/35 bg-[#26a69a]/12 px-2 text-[11px] font-medium text-[#26a69a]">
                    <CheckCircle2 className="h-3 w-3" />
                    {pushSubscription ? 'Push Active' : 'Browser Alerts On'}
                  </span>
                )}

                {pushSubscription && (
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void handleDisablePush()}
                    className="inline-flex h-7 items-center rounded border border-[#2a2e39] px-2 text-[11px] text-[#94a3b8] hover:border-[#ef5350]/50 hover:text-[#ff8a88]"
                  >
                    Disable Push
                  </button>
                )}
              </>
            )}
          </div>

          {pushStatusMessage && (
            <p className="mt-2 text-[11px] text-[#94a3b8]">{pushStatusMessage}</p>
          )}
        </div>

        {/* Telegram Delivery Settings Card */}
        {onSendTestTelegram && (
          <div className="rounded-md border border-[#2a2e39] bg-[#181c27] p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
                  <Send className="h-3.5 w-3.5 text-[#38bdf8]" />
                  <span>Telegram Alerts</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#787b86]">
                  Triggered alerts forward to your configured Telegram bot chat (server env{' '}
                  <code className="text-[#94a3b8]">TELEGRAM_BOT_TOKEN</code> &amp;{' '}
                  <code className="text-[#94a3b8]">TELEGRAM_CHAT_ID</code>) and run on{' '}
                  <code className="text-[#94a3b8]">/api/cron/check-alerts</code>.
                </p>
              </div>
            </div>

            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                data-testid="send-test-telegram-btn"
                disabled={telegramBusy || !isSignedIn}
                onClick={() => void handleTestTelegram()}
                className="inline-flex h-7 items-center gap-1.5 rounded border border-[#38bdf8]/45 bg-[#38bdf8]/12 px-2.5 text-[11px] font-medium text-[#7dd3fc] transition-colors hover:bg-[#38bdf8]/22 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-3 w-3" />
                {telegramBusy ? 'Sending...' : 'Send Test Telegram Alert'}
              </button>
              {!isSignedIn && onOpenSignIn && (
                <button
                  type="button"
                  onClick={onOpenSignIn}
                  className="text-[11px] text-[#7aa7ff] hover:underline"
                >
                  Sign in first
                </button>
              )}
            </div>

            {telegramStatus && (
              <p
                className={`mt-2 text-[11px] leading-relaxed ${
                  telegramStatus.ok ? 'text-[#26a69a]' : 'text-[#ff8a88]'
                }`}
              >
                {telegramStatus.message}
              </p>
            )}
          </div>
        )}

        {/* Alerts Filter & List */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between border-b border-[#2a2e39] pb-2">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'all', label: `All (${alerts.length})` },
                  { id: 'active', label: `Active (${activeCount})` },
                  { id: 'triggered', label: `Triggered (${triggeredCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    filterTab === tab.id
                      ? 'bg-[#2a2e39] text-white'
                      : 'text-[#787b86] hover:text-[#d1d4dc]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredAlerts.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#2a2e39] px-4 py-8 text-center">
              <Bell className="mx-auto h-6 w-6 text-[#434651]" />
              <p className="mt-2 text-xs font-medium text-[#94a3b8]">
                {filterTab === 'triggered'
                  ? 'No triggered alerts yet'
                  : filterTab === 'active'
                    ? 'No active alerts armed'
                    : 'No price alerts created yet'}
              </p>
              <p className="mt-1 text-[11px] text-[#787b86]">
                Create one above or select any horizontal line on the chart and click its bell icon.
              </p>
            </div>
          ) : (
            <div className="space-y-2 pb-4">
              {filteredAlerts.map((alert) => {
                const quote = quotes[alert.symbol];
                const isTriggered = !alert.active && alert.triggeredAt !== null;
                const dist =
                  quote?.price !== undefined
                    ? formatDistancePct(quote.price, alert.targetPrice)
                    : null;

                return (
                  <div
                    key={alert.id}
                    className={`rounded-md border p-2.5 transition-colors ${
                      isTriggered
                        ? 'border-amber-500/40 bg-amber-500/8'
                        : alert.active
                          ? 'border-[#2a2e39] bg-[#181c27]'
                          : 'border-[#2a2e39]/60 bg-[#151923] opacity-75'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSymbol(alert.symbol);
                          if (mode === 'drawer') onClose?.();
                        }}
                        className="flex min-w-0 items-center gap-2 text-left group"
                      >
                        <AssetIcon symbol={alert.symbol} size={22} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-[#f8fafc] group-hover:text-[#7aa7ff]">
                              {formatSymbolDisplay(alert.symbol)}
                            </span>
                            <span className="rounded bg-[#2a2e39] px-1 py-0.5 text-[9px] font-medium uppercase text-[#94a3b8]">
                              {getSymbolVenueLabel(alert.symbol)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px]">
                            <span className="text-[#94a3b8]">
                              {formatAlertConditionLabel(alert.condition)}
                            </span>
                            <span className="font-semibold tabular-nums text-[#f8fafc]">
                              ${formatPrice(alert.targetPrice)}
                            </span>
                            {dist && (
                              <span className="tabular-nums text-[10px] text-[#787b86]">
                                ({dist})
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      {/* Status badge */}
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          alert.active
                            ? 'bg-[#26a69a]/15 text-[#26a69a]'
                            : isTriggered
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-[#2a2e39] text-[#94a3b8]'
                        }`}
                      >
                        {alert.active ? 'Active' : isTriggered ? 'Triggered' : 'Paused'}
                      </span>
                    </div>

                    {alert.note && (
                      <p className="mt-1.5 truncate text-[11px] text-[#94a3b8]">
                        {alert.note}
                      </p>
                    )}

                    <div className="mt-2 flex items-center justify-between border-t border-[#2a2e39]/60 pt-2">
                      <span className="text-[10px] tabular-nums text-[#787b86]">
                        {isTriggered && alert.triggeredAt
                          ? `Triggered ${formatShortTime(alert.triggeredAt)}`
                          : quote?.price !== undefined
                            ? `Now $${formatPrice(quote.price)}`
                            : `Created ${formatShortTime(alert.createdAt)}`}
                      </span>

                      <div className="flex items-center gap-1">
                        {isTriggered ? (
                          <button
                            type="button"
                            onClick={() => onRearmAlert(alert.id)}
                            title="Re-arm alert"
                            className="inline-flex items-center gap-1 rounded border border-[#2a2e39] bg-[#131722] px-2 py-1 text-[10px] font-medium text-[#d1d4dc] hover:border-[#2962ff] hover:text-white"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Re-arm
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onToggleAlert(alert.id)}
                            title={alert.active ? 'Pause alert' : 'Resume alert'}
                            className="inline-flex items-center gap-1 rounded border border-[#2a2e39] bg-[#131722] px-2 py-1 text-[10px] font-medium text-[#d1d4dc] hover:border-[#2962ff] hover:text-white"
                          >
                            {alert.active ? (
                              <>
                                <Pause className="h-3 w-3" />
                                Pause
                              </>
                            ) : (
                              <>
                                <Play className="h-3 w-3" />
                                Resume
                              </>
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onDeleteAlert(alert.id)}
                          title="Delete alert"
                          className="rounded p-1 text-[#787b86] transition-colors hover:bg-[#ef5350]/15 hover:text-[#ef5350]"
                          aria-label="Delete alert"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (mode === 'mobile-tab') {
    return <div className="h-full w-full overflow-hidden">{panelBody}</div>;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55"
      onClick={onClose}
    >
      <aside
        className="h-full w-full max-w-[400px] border-l border-[#2a2e39] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {panelBody}
      </aside>
    </div>
  );
};

function formatDraftPriceInput(price: number): string {
  if (!Number.isFinite(price)) return '';
  if (price >= 1000) return price.toFixed(2);
  if (price >= 1) return Number(price.toFixed(4)).toString();
  if (price >= 0.001) return Number(price.toFixed(6)).toString();
  return Number(price.toFixed(8)).toString();
}

function formatDistancePct(currentPrice: number, targetPrice: number): string {
  if (!Number.isFinite(currentPrice) || currentPrice <= 0 || !Number.isFinite(targetPrice)) {
    return '';
  }
  const pct = ((targetPrice - currentPrice) / currentPrice) * 100;
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

function formatShortTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}
