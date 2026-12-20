import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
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
  AlertType,
  EmaAlertCondition,
  EmaAlertSnapshot,
  EmaAlertTriggerOn,
  PriceAlert,
  PriceAlertCondition,
  PushSubscriptionRecord,
  StaticPriceAlertCondition,
  TimeframeInterval,
} from '../types/trading';
import {
  DEFAULT_EMA_ALERT_PERIOD,
  DEFAULT_EMA_WITHIN_PCT,
  formatAlertConditionLabel,
  inferDefaultAlertCondition,
  isEmaAlert,
  PRIMARY_EMA_ALERT_TIMEFRAMES,
  resolveDefaultEmaTimeframe,
  SECONDARY_EMA_ALERT_TIMEFRAMES,
} from '../utils/alerts';
import { formatTimeframeBadge, isCronEmaCondition } from '../utils/cronAlerts';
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
import { authFetch } from '../utils/authFetch';
import { computeDemoEmaPreview } from '../utils/demoMode';
import { useQuotesSnapshot } from '../services/quoteStore';

export interface CreateAlertInput {
  symbol: string;
  alertType?: AlertType;
  condition: PriceAlertCondition;
  targetPrice: number;
  emaPeriod?: number;
  emaTimeframe?: TimeframeInterval;
  emaTriggerOn?: EmaAlertTriggerOn;
  withinPct?: number;
  lastEmaValue?: number | null;
  note?: string;
}

interface AlertsPanelProps {
  mode: 'drawer' | 'mobile-tab';
  open?: boolean;
  onClose?: () => void;
  alerts: PriceAlert[];
  activeSymbol: string;
  activeInterval: TimeframeInterval;
  emaPeriods?: number[];
  emaSnapshots?: Record<string, EmaAlertSnapshot>;
  watchlist: string[];
  draft?: AlertDraft | null;
  onClearDraft?: () => void;
  onCreateAlert: (input: CreateAlertInput) => Promise<void> | void;
  onToggleAlert: (alertId: string) => void;
  onRearmAlert: (alertId: string) => void;
  onDeleteAlert: (alertId: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onSelectSymbolAndInterval?: (symbol: string, interval?: TimeframeInterval) => void;
  isSignedIn: boolean;
  pushSubscription: PushSubscriptionRecord | null;
  onUpdatePushSubscription: (sub: PushSubscriptionRecord | null) => Promise<void>;
  onSendTestTelegram?: () => Promise<{ ok: boolean; message: string }>;
  onOpenSignIn?: () => void;
  demoMode?: boolean;
}

type AlertFilterTab = 'active' | 'triggered' | 'all';

export const AlertsPanel: React.FC<AlertsPanelProps> = ({
  mode,
  open = true,
  onClose,
  alerts,
  activeSymbol,
  activeInterval,
  emaPeriods = [20, 50, 200],
  emaSnapshots = {},
  watchlist,
  draft,
  onClearDraft,
  onCreateAlert,
  onToggleAlert,
  onRearmAlert,
  onDeleteAlert,
  onSelectSymbol,
  onSelectSymbolAndInterval,
  isSignedIn,
  pushSubscription,
  onUpdatePushSubscription,
  onSendTestTelegram,
  onOpenSignIn,
  demoMode = false,
}) => {
  const quotes = useQuotesSnapshot();
  const [alertMode, setAlertMode] = useState<AlertType>(
    draft?.alertType === 'ema' ? 'ema' : 'price'
  );
  const [symbol, setSymbol] = useState<string>(draft?.symbol || activeSymbol);
  const [staticCondition, setStaticCondition] = useState<StaticPriceAlertCondition>(
    draft?.condition === 'above' || draft?.condition === 'below' || draft?.condition === 'cross'
      ? draft.condition
      : 'above'
  );
  const [targetPriceInput, setTargetPriceInput] = useState<string>(
    draft?.targetPrice ? String(draft.targetPrice) : ''
  );

  const [emaPeriodInput, setEmaPeriodInput] = useState<string>(
    String(draft?.emaPeriod ?? emaPeriods[0] ?? DEFAULT_EMA_ALERT_PERIOD)
  );
  const [emaTimeframe, setEmaTimeframe] = useState<TimeframeInterval>(
    draft?.emaTimeframe ?? resolveDefaultEmaTimeframe(activeInterval)
  );
  const [emaCondition, setEmaCondition] = useState<EmaAlertCondition>(
    draft?.condition && isCronEmaCondition(draft.condition) ? draft.condition : 'crosses_above'
  );
  const [emaTriggerOn, setEmaTriggerOn] = useState<EmaAlertTriggerOn>(
    draft?.emaTriggerOn ?? 'candle_close'
  );
  const [withinPctInput, setWithinPctInput] = useState<string>(
    String(draft?.withinPct ?? DEFAULT_EMA_WITHIN_PCT)
  );
  const [emaPreview, setEmaPreview] = useState<{
    loading: boolean;
    value: number | null;
    distancePct: number | null;
  }>({ loading: false, value: null, distancePct: null });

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

  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;
  const wasOpenRef = useRef(false);

  // Sync draft (from horizontal line click OR EMA legend click) into form fields strictly when draft changes
  useEffect(() => {
    if (!draft) return;
    setSymbol(draft.symbol);
    setNote(draft.note ?? '');
    setFormError(null);

    if (draft.alertType === 'ema') {
      setAlertMode('ema');
      setEmaPeriodInput(String(draft.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD));
      setEmaTimeframe(draft.emaTimeframe ?? resolveDefaultEmaTimeframe(activeInterval));
      setEmaCondition(
        draft.condition && isCronEmaCondition(draft.condition) ? draft.condition : 'crosses_above'
      );
      setEmaTriggerOn(draft.emaTriggerOn ?? 'candle_close');
      setWithinPctInput(String(draft.withinPct ?? DEFAULT_EMA_WITHIN_PCT));
    } else {
      setAlertMode('price');
      const currentPrice = quotesRef.current[draft.symbol]?.price;
      const targetVal = draft.targetPrice ?? currentPrice ?? 0;
      setStaticCondition(
        draft.condition === 'above' || draft.condition === 'below' || draft.condition === 'cross'
          ? draft.condition
          : inferDefaultAlertCondition(targetVal, currentPrice)
      );
      setTargetPriceInput(targetVal > 0 ? formatDraftPriceInput(targetVal) : '');
    }
  }, [draft, activeInterval]);

  // Keep default symbol aligned strictly on closed -> open transition (never overwrite user selection on live quote ticks)
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (justOpened && !draft) {
      setSymbol(activeSymbol);
      const livePrice = quotesRef.current[activeSymbol]?.price;
      if (livePrice && Number.isFinite(livePrice)) {
        setTargetPriceInput((prev) => (prev ? prev : formatDraftPriceInput(livePrice)));
      }
      setPermission(getNotificationPermissionState());
    }
  }, [open, activeSymbol, draft]);

  // Fetch live EMA preview when Dynamic EMA mode is visible
  const parsedPreviewPeriod = Math.trunc(Number(emaPeriodInput.trim()));
  const activeQuote = quotes[symbol];
  const livePrice = activeQuote?.price;

  useEffect(() => {
    const isVisible = mode === 'mobile-tab' || open;
    if (!isVisible || alertMode !== 'ema') return;
    if (!symbol.trim() || !Number.isFinite(parsedPreviewPeriod) || parsedPreviewPeriod < 2 || parsedPreviewPeriod > 500) {
      setEmaPreview({ loading: false, value: null, distancePct: null });
      return;
    }
    if (demoMode) {
      const preview = computeDemoEmaPreview(symbol, parsedPreviewPeriod, emaTimeframe, livePrice);
      setEmaPreview({
        loading: false,
        value: preview.value,
        distancePct: preview.distancePct,
      });
      return;
    }
    if (!isSignedIn) {
      setEmaPreview({ loading: false, value: null, distancePct: null });
      return;
    }

    let cancelled = false;
    setEmaPreview((prev) => ({ ...prev, loading: true }));

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await authFetch('/api/alerts/ema-evaluate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              items: [
                {
                  key: 'preview',
                  symbol: symbol.trim(),
                  emaPeriod: parsedPreviewPeriod,
                  emaTimeframe,
                  condition: emaCondition,
                  emaTriggerOn,
                  livePrice: typeof livePrice === 'number' && Number.isFinite(livePrice) ? livePrice : undefined,
                  active: false,
                },
              ],
            }),
          });
          if (!res || !res.ok || cancelled) {
            if (!cancelled) setEmaPreview({ loading: false, value: null, distancePct: null });
            return;
          }
          const payload = (await res.json()) as {
            snapshots?: Record<
              string,
              { emaValue?: number | null; distancePct?: number | null }
            >;
          };
          if (cancelled) return;
          const snap = payload.snapshots?.preview;
          setEmaPreview({
            loading: false,
            value: typeof snap?.emaValue === 'number' && Number.isFinite(snap.emaValue) ? snap.emaValue : null,
            distancePct:
              typeof snap?.distancePct === 'number' && Number.isFinite(snap.distancePct)
                ? snap.distancePct
                : null,
          });
        } catch {
          if (!cancelled) setEmaPreview({ loading: false, value: null, distancePct: null });
        }
      })();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    mode,
    open,
    alertMode,
    demoMode,
    isSignedIn,
    symbol,
    parsedPreviewPeriod,
    emaTimeframe,
    emaCondition,
    emaTriggerOn,
    livePrice,
  ]);

  const symbolChoices = useMemo(() => {
    const set = new Set<string>();
    if (draft?.symbol) set.add(draft.symbol);
    if (activeSymbol) set.add(activeSymbol);
    for (const sym of watchlist) set.add(sym);
    for (const alert of alerts) set.add(alert.symbol);
    return Array.from(set);
  }, [activeSymbol, watchlist, alerts, draft]);

  const emaPeriodPresets = useMemo(() => {
    const set = new Set<number>([20, 50, 100, 200]);
    for (const p of emaPeriods) {
      if (Number.isInteger(p) && p >= 2 && p <= 500) set.add(p);
    }
    return Array.from(set)
      .sort((a, b) => a - b)
      .slice(0, 6);
  }, [emaPeriods]);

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
    if (pctOffset > 0) setStaticCondition('above');
    else if (pctOffset < 0) setStaticCondition('below');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!symbol.trim()) {
      setFormError('Select a symbol first.');
      return;
    }

    if (alertMode === 'ema') {
      const parsedPeriod = Math.trunc(Number(emaPeriodInput.trim()));
      if (!Number.isFinite(parsedPeriod) || parsedPeriod < 2 || parsedPeriod > 500) {
        setFormError('Enter an EMA period between 2 and 500.');
        return;
      }

      let parsedWithinPct: number | undefined;
      if (emaCondition === 'within_pct') {
        const pct = Number(withinPctInput.trim());
        if (!Number.isFinite(pct) || pct < 0.05 || pct > 25) {
          setFormError('Enter a proximity percentage between 0.05% and 25%.');
          return;
        }
        parsedWithinPct = Number(pct.toFixed(2));
      }

      const initialEmaVal =
        typeof emaPreview.value === 'number' && Number.isFinite(emaPreview.value) && emaPreview.value > 0
          ? emaPreview.value
          : 0;

      setSubmitting(true);
      try {
        await onCreateAlert({
          symbol: symbol.trim(),
          alertType: 'ema',
          condition: emaCondition,
          targetPrice: initialEmaVal,
          emaPeriod: parsedPeriod,
          emaTimeframe,
          emaTriggerOn,
          withinPct: parsedWithinPct,
          lastEmaValue: initialEmaVal > 0 ? initialEmaVal : null,
          note: note.trim() || undefined,
        });
        setNote('');
        onClearDraft?.();
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Unable to save EMA alert.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const parsedPrice = Number(targetPriceInput.replace(/,/g, '').trim());
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setFormError('Enter a valid positive target price.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreateAlert({
        symbol: symbol.trim(),
        alertType: 'price',
        condition: staticCondition,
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
          ) : onOpenSignIn ? (
            <button
              type="button"
              onClick={onOpenSignIn}
              className="rounded border border-[#2a2e39] bg-[#1e222d] px-2 py-0.5 text-[10px] font-medium text-[#94a3b8] hover:border-[#2962ff]/60 hover:text-white"
            >
              Sign in to sync
            </button>
          ) : (
            <span className="rounded bg-[#1e222d] px-2 py-0.5 text-[10px] font-medium text-[#787b86]">
              Local only
            </span>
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
              {draft?.alertType === 'ema'
                ? 'Dynamic EMA Alert'
                : draft
                  ? 'Alert from Chart Level'
                  : alertMode === 'ema'
                    ? 'New EMA Alert'
                    : 'New Price Alert'}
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

          {/* Alert Mode Switch: Price Level vs Dynamic EMA */}
          <div
            role="tablist"
            aria-label="Alert type"
            className="grid grid-cols-2 gap-1 rounded bg-[#131722] p-0.5 border border-[#2a2e39]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={alertMode === 'price'}
              data-testid="alert-mode-price-tab"
              onClick={() => {
                setAlertMode('price');
                setFormError(null);
              }}
              className={`flex h-7 items-center justify-center gap-1.5 rounded text-[11px] font-semibold transition-colors ${
                alertMode === 'price'
                  ? 'bg-[#2962ff]/25 text-white'
                  : 'text-[#868993] hover:text-white'
              }`}
            >
              <Bell className="h-3 w-3" />
              Price Level
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={alertMode === 'ema'}
              data-testid="alert-mode-ema-tab"
              onClick={() => {
                setAlertMode('ema');
                setFormError(null);
              }}
              className={`flex h-7 items-center justify-center gap-1.5 rounded text-[11px] font-semibold transition-colors ${
                alertMode === 'ema'
                  ? 'bg-[#38bdf8]/22 text-[#bae6fd]'
                  : 'text-[#868993] hover:text-white'
              }`}
            >
              <Activity className="h-3 w-3" />
              Dynamic EMA
            </button>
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

          {alertMode === 'ema' ? (
            <>
              {/* EMA Timeframe Selector (1D & 1W primary + lower/monthly timeframes) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#787b86]">
                  <span>EMA Timeframe</span>
                  <span className="text-[10px] text-[#7dd3fc]">
                    1D &amp; 1W recommended
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {PRIMARY_EMA_ALERT_TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      data-testid={`ema-tf-${tf}`}
                      onClick={() => setEmaTimeframe(tf)}
                      className={`h-8 rounded border font-mono text-xs font-semibold transition-colors ${
                        emaTimeframe === tf
                          ? 'border-[#38bdf8] bg-[#38bdf8]/20 text-[#e0f2fe]'
                          : 'border-[#2a2e39] bg-[#131722] text-[#94a3b8] hover:border-[#3c4354] hover:text-white'
                      }`}
                    >
                      {formatTimeframeBadge(tf)} {tf === '1d' ? '(Daily)' : '(Weekly)'}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {SECONDARY_EMA_ALERT_TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      data-testid={`ema-tf-${tf}`}
                      onClick={() => setEmaTimeframe(tf)}
                      className={`h-6 rounded border font-mono text-[10px] font-medium transition-colors ${
                        emaTimeframe === tf
                          ? 'border-[#38bdf8] bg-[#38bdf8]/20 text-[#e0f2fe]'
                          : 'border-[#2a2e39] bg-[#131722] text-[#868993] hover:border-[#3c4354] hover:text-white'
                      }`}
                    >
                      {formatTimeframeBadge(tf)}
                    </button>
                  ))}
                </div>
              </div>

              {/* EMA Period + Quick Presets */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#787b86]">
                  <label htmlFor="alert-ema-period-input">EMA Period</label>
                  {!isSignedIn && !demoMode ? (
                    onOpenSignIn ? (
                      <button
                        type="button"
                        onClick={onOpenSignIn}
                        data-testid="ema-preview-signin-btn"
                        className="text-[11px] font-medium text-[#5b8cff] hover:underline"
                      >
                        Sign in required for live EMA
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#868993]">Sign in required for live EMA</span>
                    )
                  ) : (
                    <span className="tabular-nums text-[11px] text-[#7dd3fc]">
                      {emaPreview.loading
                        ? 'Computing EMA...'
                        : emaPreview.value !== null
                          ? `${formatTimeframeBadge(emaTimeframe)} EMA ${parsedPreviewPeriod}: $${formatPrice(emaPreview.value)}${
                              emaPreview.distancePct !== null
                                ? ` (${emaPreview.distancePct >= 0 ? '+' : ''}${emaPreview.distancePct.toFixed(2)}%)`
                                : ''
                            }`
                          : 'Computed dynamically'}
                    </span>
                  )}
                </div>
                <input
                  id="alert-ema-period-input"
                  data-testid="alert-ema-period-input"
                  type="number"
                  min={2}
                  max={500}
                  step={1}
                  inputMode="numeric"
                  value={emaPeriodInput}
                  onChange={(e) => setEmaPeriodInput(e.target.value)}
                  className="h-8 w-full rounded border border-[#2a2e39] bg-[#131722] px-2.5 font-mono text-xs font-medium tabular-nums text-[#f8fafc] focus:border-[#38bdf8] focus:outline-none"
                />
                <div className="flex items-center gap-1">
                  {emaPeriodPresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setEmaPeriodInput(String(preset))}
                      className={`flex-1 rounded border py-1 font-mono text-[10px] font-medium tabular-nums transition-colors ${
                        String(preset) === emaPeriodInput.trim()
                          ? 'border-[#38bdf8]/70 bg-[#38bdf8]/18 text-[#bae6fd]'
                          : 'border-[#2a2e39] bg-[#131722] text-[#94a3b8] hover:border-[#3c4354] hover:text-white'
                      }`}
                    >
                      EMA {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* EMA Condition */}
              <div className="space-y-1.5">
                <span className="block text-[11px] text-[#787b86]">Condition</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'crosses_above', label: 'Crosses Above' },
                      { id: 'crosses_below', label: 'Crosses Below' },
                      { id: 'within_pct', label: 'Within %' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEmaCondition(opt.id)}
                      className={`h-8 rounded border px-1 text-[11px] font-medium transition-colors ${
                        emaCondition === opt.id
                          ? 'border-[#38bdf8] bg-[#38bdf8]/20 text-white'
                          : 'border-[#2a2e39] bg-[#131722] text-[#94a3b8] hover:border-[#3c4354] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {emaCondition === 'within_pct' && (
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <div className="relative flex-1">
                      <input
                        type="number"
                        step="0.1"
                        min="0.05"
                        max="25"
                        aria-label="Within percentage threshold"
                        value={withinPctInput}
                        onChange={(e) => setWithinPctInput(e.target.value)}
                        className="h-7 w-full rounded border border-[#2a2e39] bg-[#131722] px-2 pr-6 font-mono text-xs tabular-nums text-white focus:border-[#38bdf8] focus:outline-none"
                      />
                      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 font-mono text-[10px] text-[#868993]">
                        %
                      </span>
                    </div>
                    {[0.5, 1, 2].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setWithinPctInput(String(pct))}
                        className={`h-7 rounded border px-2 font-mono text-[10px] font-medium transition-colors ${
                          Number(withinPctInput) === pct
                            ? 'border-[#38bdf8]/70 bg-[#38bdf8]/18 text-[#bae6fd]'
                            : 'border-[#2a2e39] bg-[#131722] text-[#94a3b8] hover:text-white'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Trigger On: Candle Close vs Live Price */}
              <div className="space-y-1">
                <span className="block text-[11px] text-[#787b86]">Trigger Evaluation</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      {
                        id: 'candle_close',
                        label: 'Candle Close',
                        hint: 'Confirmed close',
                      },
                      {
                        id: 'live_price',
                        label: 'Live Price',
                        hint: 'Real-time touch',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEmaTriggerOn(opt.id)}
                      className={`flex flex-col items-start rounded border px-2.5 py-1.5 text-left transition-colors ${
                        emaTriggerOn === opt.id
                          ? 'border-[#38bdf8] bg-[#38bdf8]/18 text-white'
                          : 'border-[#2a2e39] bg-[#131722] text-[#94a3b8] hover:border-[#3c4354] hover:text-white'
                      }`}
                    >
                      <span className="text-[11px] font-semibold">{opt.label}</span>
                      <span className="text-[10px] text-[#787b86]">{opt.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Static Condition */}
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
                      onClick={() => setStaticCondition(opt.id)}
                      className={`h-8 rounded border text-xs font-medium transition-colors ${
                        staticCondition === opt.id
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
            </>
          )}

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
              placeholder={
                alertMode === 'ema'
                  ? 'e.g. Daily 200 EMA trend reclaim'
                  : 'e.g. Breakout level or support retest'
              }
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
            data-testid="create-alert-submit-btn"
            className={`flex h-9 w-full items-center justify-center gap-1.5 rounded text-xs font-semibold transition-colors disabled:opacity-50 ${
              alertMode === 'ema'
                ? 'bg-[#0ea5e9] text-[#082f49] hover:bg-[#38bdf8]'
                : 'bg-[#2962ff] text-white hover:bg-[#1e53e5]'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            {submitting
              ? 'Saving Alert...'
              : alertMode === 'ema'
                ? `Create ${formatTimeframeBadge(emaTimeframe)} EMA ${emaPeriodInput.trim() || DEFAULT_EMA_ALERT_PERIOD} Alert`
                : 'Create Price Alert'}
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
                          : 'Enable browser notifications to receive instant pop-up alerts when price levels or EMAs hit.'}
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
                  Triggered price and dynamic EMA alerts forward to your Telegram chat (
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
                disabled={telegramBusy || (!isSignedIn && !demoMode)}
                onClick={() => void handleTestTelegram()}
                className="inline-flex h-7 items-center gap-1.5 rounded border border-[#38bdf8]/45 bg-[#38bdf8]/12 px-2.5 text-[11px] font-medium text-[#7dd3fc] transition-colors hover:bg-[#38bdf8]/22 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-3 w-3" />
                {telegramBusy
                  ? 'Sending...'
                  : demoMode
                    ? 'Preview Test Telegram Alert'
                    : 'Send Test Telegram Alert'}
              </button>
              {!isSignedIn && !demoMode && onOpenSignIn && (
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
                    : 'No price or EMA alerts created yet'}
              </p>
              <p className="mt-1 text-[11px] text-[#787b86]">
                Create one above, click any EMA period in the chart legend, or select a horizontal line and click its bell icon.
              </p>
            </div>
          ) : (
            <div className="space-y-2 pb-4">
              {filteredAlerts.map((alert) => {
                const quote = quotes[alert.symbol];
                const isTriggered = !alert.active && alert.triggeredAt !== null;
                const emaModeCard = isEmaAlert(alert);
                const snap = emaSnapshots[alert.id];
                const effectivePrice = emaModeCard
                  ? snap?.emaValue ??
                    alert.lastEmaValue ??
                    (alert.targetPrice > 0 ? alert.targetPrice : null)
                  : alert.targetPrice;
                const dist =
                  quote?.price !== undefined && effectivePrice && effectivePrice > 0
                    ? formatDistancePct(quote.price, effectivePrice)
                    : null;

                return (
                  <div
                    key={alert.id}
                    className={`rounded-md border p-2.5 transition-colors ${
                      isTriggered
                        ? 'border-amber-500/40 bg-amber-500/8'
                        : alert.active
                          ? emaModeCard
                            ? 'border-[#38bdf8]/30 bg-[#181c27]'
                            : 'border-[#2a2e39] bg-[#181c27]'
                          : 'border-[#2a2e39]/60 bg-[#151923] opacity-75'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (emaModeCard && alert.emaTimeframe && onSelectSymbolAndInterval) {
                            onSelectSymbolAndInterval(alert.symbol, alert.emaTimeframe);
                          } else {
                            onSelectSymbol(alert.symbol);
                          }
                          if (mode === 'drawer') onClose?.();
                        }}
                        className="flex min-w-0 items-center gap-2 text-left group"
                      >
                        <AssetIcon symbol={alert.symbol} size={22} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-[#f8fafc] group-hover:text-[#7aa7ff]">
                              {formatSymbolDisplay(alert.symbol)}
                            </span>
                            <span className="rounded bg-[#2a2e39] px-1 py-0.5 text-[9px] font-medium uppercase text-[#94a3b8]">
                              {getSymbolVenueLabel(alert.symbol)}
                            </span>
                            {emaModeCard && (
                              <span className="rounded border border-[#38bdf8]/40 bg-[#38bdf8]/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#7dd3fc]">
                                {formatTimeframeBadge(alert.emaTimeframe ?? '1d')} EMA{' '}
                                {alert.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px]">
                            <span className="text-[#94a3b8]">
                              {formatAlertConditionLabel(alert.condition, alert.withinPct)}
                            </span>
                            {effectivePrice !== null && effectivePrice > 0 ? (
                              <span className="font-semibold tabular-nums text-[#f8fafc]">
                                {emaModeCard ? '~' : ''}${formatPrice(effectivePrice)}
                              </span>
                            ) : (
                              <span className="text-[10px] text-[#7dd3fc]">Dynamic EMA</span>
                            )}
                            {emaModeCard && (
                              <span className="rounded bg-[#131722] px-1 py-0.5 text-[9px] font-medium text-[#94a3b8]">
                                {alert.emaTriggerOn === 'live_price' ? 'Live' : 'Close'}
                              </span>
                            )}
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
                            ? emaModeCard
                              ? 'bg-[#38bdf8]/18 text-[#7dd3fc]'
                              : 'bg-[#26a69a]/15 text-[#26a69a]'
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
