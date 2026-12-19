import {
  ALERT_OUTLIER_DEVIATION_THRESHOLD,
  computeRelativePriceDeviation,
  evaluateEmaAlertOnBars,
  evaluateServerAlertTrigger,
  formatTelegramAlertMessage,
  isCronAlertTimeframe,
  isCronEmaCondition,
  isCronStaticCondition,
  resolveServerAlertSource,
  verifyUpstreamSpotSymbolMatch,
  type CronAlertTimeframe,
  type CronAlertTriggerOn,
  type CronAlertType,
  type EmaBarPoint,
} from '../src/utils/cronAlerts.ts';
import {
  ALERT_ID_REGEX,
  MAX_ALERTS_PER_USER,
  type FirestoreAlertMirrorSnapshot,
  type MirrorAlertEntry,
  type ServerAlertRecord,
  type ServerTriggeredRecord,
} from './firestoreRest.ts';
import {
  createMemoizedSpotFetcher,
  filterPlausibleCronEmaLivePrice,
  verifyAlertTriggerSpotConfirmation,
  type FreshSingleSymbolSpotResult,
  type SpotRejectionCooldownTracker,
} from './spotChecks.ts';

export const MAX_SYNCED_USERS = 500;
export const MIRROR_OWNER_BUCKET = '__mirror__';
export const RECENT_TELEGRAM_DEDUP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_TELEGRAM_DEDUP_ENTRIES = 500;

export interface TelegramCredentials {
  botToken: string;
  chatId: string;
}

export interface TelegramSendResult {
  ok: boolean;
  configured: boolean;
  error?: string;
}

export interface SendTelegramMessageOptions {
  credentials?: TelegramCredentials;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface TelegramDeliveryTracker {
  claimSlot(dedupKey: string, nowMs?: number): boolean;
  size(): number;
}

export interface ClientAlertSyncResult {
  nextActiveMap: Map<string, ServerAlertRecord>;
  pendingTriggered: ServerTriggeredRecord[];
  seenClientIds: Set<string>;
}

export interface CronAlertEvaluationOutput {
  triggered: boolean;
  triggeredPrice: number | null;
  resolvedTargetPrice: number;
}

export interface CronAlertsStateStores {
  activeAlertsByUid: Map<string, Map<string, ServerAlertRecord>>;
  triggeredAlertsByUid: Map<string, Map<string, ServerTriggeredRecord>>;
  triggeredMirrorById: Map<string, ServerTriggeredRecord>;
  lastObservedPriceBySymbol: Map<string, number>;
  spotRejectionCooldown: SpotRejectionCooldownTracker;
  telegramDeliveryTracker: TelegramDeliveryTracker;
}

export interface RunCronAlertsEvaluationParams {
  activeAlertsToCheck: ReadonlyArray<ServerAlertRecord>;
  latestPrices: Map<string, number>;
  barsByPair: ReadonlyMap<string, ReadonlyArray<EmaBarPoint>>;
  stores: CronAlertsStateStores;
  fetchSpotPrice: (symbol: string) => Promise<FreshSingleSymbolSpotResult | null>;
  markFirestoreAlertTriggered: (
    uid: string,
    alertId: string,
    idToken: string,
    computedEmaValue?: number
  ) => Promise<boolean>;
  patchAlertMirror: (
    alerts: ReadonlyArray<MirrorAlertEntry>,
    triggered: ReadonlyArray<ServerTriggeredRecord>
  ) => Promise<boolean>;
  sendTelegram?: (htmlText: string) => Promise<TelegramSendResult>;
  nowMs?: number;
  logger?: Pick<Console, 'warn'>;
}

export interface CronAlertsEvaluationResult {
  checked: number;
  triggered: number;
  timestamp: number;
  rejectedSymbols: Set<string>;
  confirmedSpotSymbols: Set<string>;
}

export function readTelegramCredentials(env: NodeJS.ProcessEnv = process.env): TelegramCredentials {
  return {
    botToken: env.TELEGRAM_BOT_TOKEN?.trim() ?? '',
    chatId: env.TELEGRAM_CHAT_ID?.trim() ?? '',
  };
}

export async function sendTelegramMessage(
  htmlText: string,
  options?: SendTelegramMessageOptions
): Promise<TelegramSendResult> {
  const { botToken, chatId } = options?.credentials ?? readTelegramCredentials();
  if (!botToken || !chatId) {
    return {
      ok: false,
      configured: false,
      error:
        'Telegram is not configured on the server. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in environment secrets.',
    };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 8000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });

    if (!response.ok) {
      let description = `Telegram API responded with HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { description?: string };
        if (typeof errJson.description === 'string' && errJson.description.trim()) {
          description = errJson.description.trim().slice(0, 200);
        }
      } catch {
        // Ignore parse failure on error body
      }
      console.error('[telegram] sendMessage failed:', response.status, description);
      return { ok: false, configured: true, error: description };
    }

    return { ok: true, configured: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error sending Telegram message';
    console.error('[telegram] sendMessage error:', message);
    return { ok: false, configured: true, error: 'Unable to reach Telegram API right now.' };
  } finally {
    clearTimeout(timeout);
  }
}

export function createTelegramDeliveryTracker(options?: {
  ttlMs?: number;
  maxEntries?: number;
}): TelegramDeliveryTracker {
  const ttlMs = options?.ttlMs ?? RECENT_TELEGRAM_DEDUP_TTL_MS;
  const maxEntries = options?.maxEntries ?? MAX_TELEGRAM_DEDUP_ENTRIES;
  const recentDeliveries = new Map<string, number>();

  return {
    claimSlot(dedupKey: string, nowMs = Date.now()): boolean {
      if (recentDeliveries.size > maxEntries) {
        for (const [k, ts] of recentDeliveries.entries()) {
          if (nowMs - ts > ttlMs) {
            recentDeliveries.delete(k);
          }
        }
      }
      const existing = recentDeliveries.get(dedupKey);
      if (existing && nowMs - existing < ttlMs) {
        return false;
      }
      recentDeliveries.set(dedupKey, nowMs);
      return true;
    },
    size(): number {
      return recentDeliveries.size;
    },
  };
}

export function buildClientAlertDedupKey(
  uid: string,
  alertId: string,
  alertType: CronAlertType,
  targetPrice: number,
  emaTimeframe?: CronAlertTimeframe,
  emaPeriod?: number
): string {
  return alertType === 'ema'
    ? `${uid}:${alertId}:ema:${emaTimeframe}:${emaPeriod}`
    : `${uid}:${alertId}:${targetPrice}`;
}

export function buildCronAlertDedupKey(
  alert: Pick<ServerAlertRecord, 'id' | 'alertType' | 'targetPrice' | 'emaTimeframe' | 'emaPeriod'>
): string {
  return alert.alertType === 'ema'
    ? `${alert.id}:ema:${alert.emaTimeframe ?? '1d'}:${alert.emaPeriod ?? 0}`
    : `${alert.id}:${alert.targetPrice}`;
}

export function buildMirrorAlertListFromMemory(
  activeAlertsByUid: ReadonlyMap<string, ReadonlyMap<string, ServerAlertRecord>>,
  nowMs = Date.now()
): MirrorAlertEntry[] {
  const seen = new Set<string>();
  const list: MirrorAlertEntry[] = [];
  for (const userMap of activeAlertsByUid.values()) {
    for (const alert of userMap.values()) {
      if (!alert.active || alert.triggeredAt !== null) continue;
      if (seen.has(alert.id)) continue;
      seen.add(alert.id);
      list.push({
        id: alert.id,
        symbol: alert.symbol,
        source: alert.source,
        alertType: alert.alertType,
        condition: alert.condition,
        targetPrice: alert.targetPrice,
        ...(alert.alertType === 'ema' && alert.emaPeriod !== undefined
          ? {
              emaPeriod: Math.trunc(alert.emaPeriod),
              emaTimeframe: alert.emaTimeframe ?? '1d',
              emaTriggerOn: alert.emaTriggerOn ?? 'candle_close',
              ...(alert.condition === 'within_pct' && alert.withinPct !== undefined
                ? { withinPct: alert.withinPct }
                : {}),
            }
          : {}),
        createdAt:
          typeof alert.createdAt === 'number' && Number.isFinite(alert.createdAt)
            ? Math.trunc(alert.createdAt)
            : nowMs,
      });
      if (list.length >= MAX_ALERTS_PER_USER) return list;
    }
  }
  return list;
}

export function buildMirrorTriggeredListFromMemory(
  triggeredMirrorById: ReadonlyMap<string, ServerTriggeredRecord>,
  triggeredAlertsByUid: ReadonlyMap<string, ReadonlyMap<string, ServerTriggeredRecord>>
): ServerTriggeredRecord[] {
  const byId = new Map<string, ServerTriggeredRecord>();
  for (const [id, rec] of triggeredMirrorById.entries()) {
    byId.set(id, rec);
  }
  for (const userTriggered of triggeredAlertsByUid.values()) {
    for (const [id, rec] of userTriggered.entries()) {
      byId.set(id, rec);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => b.triggeredAt - a.triggeredAt)
    .slice(0, MAX_ALERTS_PER_USER);
}

export function hydrateAlertsFromMirrorSnapshot(
  mirrorSnapshot: FirestoreAlertMirrorSnapshot,
  triggeredMirrorById: Map<string, ServerTriggeredRecord>,
  activeAlertsByUid: Map<string, Map<string, ServerAlertRecord>>,
  dedupIds: Set<string>,
  activeAlertsToCheck: ServerAlertRecord[]
): void {
  for (const t of mirrorSnapshot.triggered) {
    triggeredMirrorById.set(t.id, t);
  }
  if (mirrorSnapshot.alerts.length === 0) return;

  const mirrorMap = new Map<string, ServerAlertRecord>();
  for (const item of mirrorSnapshot.alerts) {
    if (triggeredMirrorById.has(item.id)) continue;
    const rec: ServerAlertRecord = {
      id: item.id,
      ownerId: MIRROR_OWNER_BUCKET,
      symbol: item.symbol,
      source: item.source,
      alertType: item.alertType,
      condition: item.condition,
      targetPrice: item.targetPrice,
      ...(item.alertType === 'ema'
        ? {
            emaPeriod: item.emaPeriod,
            emaTimeframe: item.emaTimeframe,
            emaTriggerOn: item.emaTriggerOn,
            withinPct: item.withinPct,
          }
        : {}),
      createdAt: item.createdAt,
      active: true,
      triggeredAt: null,
      fromMirror: true,
    };
    mirrorMap.set(item.id, rec);
    if (!dedupIds.has(item.id)) {
      dedupIds.add(item.id);
      activeAlertsToCheck.push(rec);
    }
  }
  if (mirrorMap.size > 0) {
    activeAlertsByUid.set(MIRROR_OWNER_BUCKET, mirrorMap);
  }
}

export function reconcileClientSyncedAlerts(params: {
  uid: string;
  rawAlerts: ReadonlyArray<unknown>;
  isValidSymbol: (symbol: string) => boolean;
  pendingTriggeredMap?: Map<string, ServerTriggeredRecord>;
  triggeredMirrorById: Map<string, ServerTriggeredRecord>;
  nowMs?: number;
}): ClientAlertSyncResult {
  const { uid, rawAlerts, isValidSymbol, pendingTriggeredMap, triggeredMirrorById } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nextActiveMap = new Map<string, ServerAlertRecord>();
  const pendingTriggered: ServerTriggeredRecord[] = [];
  const seenClientIds = new Set<string>();

  for (const raw of rawAlerts) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const symbol = typeof item.symbol === 'string' ? item.symbol.trim() : '';
    const rawAlertType = item.alertType;
    const condition = item.condition;
    const targetPrice = Number(item.targetPrice ?? 0);
    const active = item.active === true;
    const triggeredAt =
      typeof item.triggeredAt === 'number' && Number.isFinite(item.triggeredAt)
        ? Math.trunc(item.triggeredAt)
        : null;
    const createdAt =
      typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt > 0
        ? Math.trunc(item.createdAt)
        : nowMs;
    const updatedAt =
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) && item.updatedAt > 0
        ? Math.trunc(item.updatedAt)
        : 0;
    const note =
      typeof item.note === 'string' && item.note.trim()
        ? item.note.trim().slice(0, 200)
        : undefined;

    if (!ALERT_ID_REGEX.test(id)) continue;
    if (!isValidSymbol(symbol)) continue;

    const isEma = rawAlertType === 'ema' || isCronEmaCondition(condition);
    let emaPeriod: number | undefined;
    let emaTimeframe: CronAlertTimeframe | undefined;
    let emaTriggerOn: CronAlertTriggerOn | undefined;
    let withinPct: number | undefined;

    if (isEma) {
      if (!isCronEmaCondition(condition)) continue;
      const parsedPeriod = Math.trunc(Number(item.emaPeriod));
      if (!Number.isFinite(parsedPeriod) || parsedPeriod < 2 || parsedPeriod > 500) continue;
      emaPeriod = parsedPeriod;
      emaTimeframe = isCronAlertTimeframe(item.emaTimeframe) ? item.emaTimeframe : '1d';
      emaTriggerOn = item.emaTriggerOn === 'live_price' ? 'live_price' : 'candle_close';
      if (condition === 'within_pct') {
        const parsedPct = Number(item.withinPct);
        withinPct =
          Number.isFinite(parsedPct) && parsedPct >= 0.05 && parsedPct <= 25
            ? Number(parsedPct.toFixed(2))
            : 1;
      }
    } else {
      if (!isCronStaticCondition(condition)) continue;
      if (!Number.isFinite(targetPrice) || targetPrice <= 0 || targetPrice > 1e12) continue;
    }

    seenClientIds.add(id);

    // If the background cron triggered this alert while client still shows it active, return it for reconciliation
    const bgTriggered = pendingTriggeredMap?.get(id) ?? triggeredMirrorById.get(id);
    if (bgTriggered) {
      const rearmedAfterTrigger = updatedAt > bgTriggered.triggeredAt + 1000;
      if (active && triggeredAt === null && !rearmedAfterTrigger) {
        pendingTriggered.push(bgTriggered);
        continue;
      }
      // Client already persisted the triggered state or explicitly re-armed the alert — clear pending entry
      pendingTriggeredMap?.delete(id);
      triggeredMirrorById.delete(id);
    }

    if (!active || triggeredAt !== null) continue;

    nextActiveMap.set(id, {
      id,
      ownerId: uid,
      symbol,
      source: resolveServerAlertSource(symbol),
      alertType: isEma ? 'ema' : 'price',
      condition,
      targetPrice: Number.isFinite(targetPrice) && targetPrice >= 0 ? targetPrice : 0,
      ...(isEma
        ? {
            emaPeriod,
            emaTimeframe,
            emaTriggerOn,
            ...(withinPct !== undefined ? { withinPct } : {}),
          }
        : {}),
      createdAt,
      ...(note ? { note } : {}),
      active: true,
      triggeredAt: null,
    });
  }

  return { nextActiveMap, pendingTriggered, seenClientIds };
}

export function extractVerifiedBulkBinanceFallbackPrice(
  requestedSymbol: string,
  data: unknown
): number | null {
  if (!data || typeof data !== 'object') return null;
  const rec = data as { symbol?: string; price?: string };
  const p = Number(rec.price);
  if (
    Number.isFinite(p) &&
    p > 0 &&
    verifyUpstreamSpotSymbolMatch({
      source: 'binance',
      requestedSymbol,
      upstreamSymbol: rec.symbol,
    })
  ) {
    return p;
  }
  return null;
}

export function collectCronFetchRequirements(activeAlerts: ReadonlyArray<ServerAlertRecord>): {
  priceNeededSymbols: string[];
  emaCandlePairs: Map<string, { symbol: string; timeframe: CronAlertTimeframe }>;
} {
  const priceNeededSymbols = Array.from(
    new Set(
      activeAlerts
        .filter((a) => a.alertType !== 'ema' || a.emaTriggerOn === 'live_price')
        .map((a) => a.symbol)
    )
  );

  const emaCandlePairs = new Map<string, { symbol: string; timeframe: CronAlertTimeframe }>();
  for (const alert of activeAlerts) {
    if (alert.alertType === 'ema') {
      const tf = alert.emaTimeframe ?? '1d';
      const key = `${alert.symbol}::${tf}`;
      if (!emaCandlePairs.has(key)) {
        emaCandlePairs.set(key, { symbol: alert.symbol, timeframe: tf });
      }
    }
  }

  return { priceNeededSymbols, emaCandlePairs };
}

export function evaluateSingleCronAlert(params: {
  alert: ServerAlertRecord;
  prevPrice: number | null;
  latestPrices: ReadonlyMap<string, number>;
  barsByPair: ReadonlyMap<string, ReadonlyArray<EmaBarPoint>>;
  nowMs: number;
}): CronAlertEvaluationOutput {
  const { alert, prevPrice, latestPrices, barsByPair, nowMs } = params;
  let triggered = false;
  let triggeredPrice: number | null = null;
  let resolvedTargetPrice = alert.targetPrice;

  if (alert.alertType === 'ema') {
    if (!isCronEmaCondition(alert.condition) || !alert.emaPeriod) {
      return { triggered: false, triggeredPrice: null, resolvedTargetPrice };
    }
    const tf = alert.emaTimeframe ?? '1d';
    const bars = barsByPair.get(`${alert.symbol}::${tf}`) ?? [];
    const rawLivePrice = latestPrices.get(alert.symbol) ?? null;
    const livePrice = filterPlausibleCronEmaLivePrice(rawLivePrice, bars);

    const evalRes = evaluateEmaAlertOnBars(
      {
        active: alert.active,
        triggeredAt: alert.triggeredAt,
        condition: alert.condition,
        emaPeriod: alert.emaPeriod,
        emaTimeframe: tf,
        emaTriggerOn: alert.emaTriggerOn ?? 'candle_close',
        withinPct: alert.withinPct,
        createdAt: alert.createdAt,
      },
      bars,
      {
        nowMs,
        livePrice,
        previousObservedPrice: prevPrice,
      }
    );

    if (evalRes.triggered && evalRes.emaValue !== null && evalRes.evaluatedPrice !== null) {
      triggered = true;
      triggeredPrice = evalRes.evaluatedPrice;
      resolvedTargetPrice = evalRes.emaValue;
    }
  } else {
    const currentPrice = latestPrices.get(alert.symbol);
    if (currentPrice === undefined || !Number.isFinite(currentPrice) || currentPrice <= 0) {
      return { triggered: false, triggeredPrice: null, resolvedTargetPrice };
    }
    if (evaluateServerAlertTrigger(alert, prevPrice, currentPrice)) {
      triggered = true;
      triggeredPrice = currentPrice;
    }
  }

  return { triggered, triggeredPrice, resolvedTargetPrice };
}

export function applyObservedCronPricesWithOutlierGuard(params: {
  latestPrices: ReadonlyMap<string, number>;
  lastObservedPriceBySymbol: Map<string, number>;
  rejectedSymbols: ReadonlySet<string>;
  confirmedSpotSymbols: ReadonlySet<string>;
  threshold?: number;
}): { updated: string[]; skippedOutliers: string[] } {
  const threshold = params.threshold ?? ALERT_OUTLIER_DEVIATION_THRESHOLD;
  const updated: string[] = [];
  const skippedOutliers: string[] = [];

  for (const [sym, price] of params.latestPrices.entries()) {
    if (!Number.isFinite(price) || price <= 0) continue;
    if (params.rejectedSymbols.has(sym)) continue;
    const existingLast = params.lastObservedPriceBySymbol.get(sym);
    if (
      existingLast !== undefined &&
      !params.confirmedSpotSymbols.has(sym) &&
      (computeRelativePriceDeviation(price, existingLast) ?? 0) > threshold
    ) {
      skippedOutliers.push(sym);
      continue;
    }
    params.lastObservedPriceBySymbol.set(sym, price);
    updated.push(sym);
  }

  return { updated, skippedOutliers };
}

export async function runCronAlertsEvaluationCycle(
  params: RunCronAlertsEvaluationParams
): Promise<CronAlertsEvaluationResult> {
  const {
    activeAlertsToCheck,
    latestPrices,
    barsByPair,
    stores,
    fetchSpotPrice,
    markFirestoreAlertTriggered,
    patchAlertMirror,
  } = params;
  const timestamp = params.nowMs ?? Date.now();
  const sendTelegram = params.sendTelegram ?? sendTelegramMessage;
  const logger = params.logger ?? console;

  let triggeredCount = 0;
  const rejectedSymbols = new Set<string>();
  const confirmedSpotSymbols = new Set<string>();
  const getCronSpotPrice = createMemoizedSpotFetcher(fetchSpotPrice);

  for (const alert of activeAlertsToCheck) {
    if (stores.spotRejectionCooldown.isInCooldown(alert.id, timestamp)) {
      continue;
    }

    const prevPrice = stores.lastObservedPriceBySymbol.get(alert.symbol) ?? null;
    const evalOut = evaluateSingleCronAlert({
      alert,
      prevPrice,
      latestPrices,
      barsByPair,
      nowMs: timestamp,
    });

    if (!evalOut.triggered || evalOut.triggeredPrice === null) continue;

    let triggeredPrice = evalOut.triggeredPrice;
    const resolvedTargetPrice = evalOut.resolvedTargetPrice;

    const spotCheck = await verifyAlertTriggerSpotConfirmation({
      symbol: alert.symbol,
      alertType: alert.alertType,
      condition: alert.condition,
      targetPrice: resolvedTargetPrice,
      candidatePrice: triggeredPrice,
      lastValidPrice: prevPrice,
      requireWhenHistoryMissing: false,
      withinPct: alert.withinPct,
      emaTriggerOn: alert.emaTriggerOn,
      fetchSpotPrice: getCronSpotPrice,
    });

    if (spotCheck.required) {
      if (!spotCheck.confirmed) {
        stores.spotRejectionCooldown.markRejected(alert.id, timestamp);
        rejectedSymbols.add(alert.symbol);
        logger.warn('[cron/check-alerts] Rejected anomalous trigger:', {
          alertId: alert.id,
          symbol: alert.symbol,
          alertType: alert.alertType,
          condition: alert.condition,
          rawPrice: triggeredPrice,
          confirmedSpotPrice: spotCheck.freshSpot?.price ?? null,
          confirmedUpstreamSymbol: spotCheck.freshSpot?.upstreamSymbol ?? null,
          venueFallback: spotCheck.freshSpot?.venueFallback ?? null,
          targetPrice: resolvedTargetPrice,
          lastValidPrice: prevPrice,
          checkReason: spotCheck.spotDecision.reason,
          rejectionReason: spotCheck.validation?.reason ?? 'spot_check_failed',
          disagreementPct: spotCheck.validation?.disagreementPct ?? null,
        });
        continue;
      }

      triggeredPrice = spotCheck.effectivePrice;
      if (
        spotCheck.freshSpot &&
        Number.isFinite(spotCheck.freshSpot.price) &&
        spotCheck.freshSpot.price > 0
      ) {
        latestPrices.set(alert.symbol, spotCheck.freshSpot.price);
        confirmedSpotSymbols.add(alert.symbol);
      }
    }

    triggeredCount += 1;

    // Mark inactive immediately in memory so subsequent warm cron runs never fire duplicates
    stores.activeAlertsByUid.get(alert.ownerId)?.delete(alert.id);
    stores.activeAlertsByUid.get(MIRROR_OWNER_BUCKET)?.delete(alert.id);

    const triggeredRecord: ServerTriggeredRecord = {
      id: alert.id,
      triggeredAt: timestamp,
      triggeredPrice,
      ...(alert.alertType === 'ema' && resolvedTargetPrice > 0
        ? { triggeredEmaValue: resolvedTargetPrice }
        : {}),
    };
    stores.triggeredMirrorById.set(alert.id, triggeredRecord);

    if (alert.ownerId !== MIRROR_OWNER_BUCKET) {
      let userTriggeredMap = stores.triggeredAlertsByUid.get(alert.ownerId);
      if (!userTriggeredMap) {
        userTriggeredMap = new Map<string, ServerTriggeredRecord>();
        stores.triggeredAlertsByUid.set(alert.ownerId, userTriggeredMap);
      }
      userTriggeredMap.set(alert.id, triggeredRecord);
    }

    if (alert.fromFirestoreRest && alert.idToken) {
      await markFirestoreAlertTriggered(
        alert.ownerId,
        alert.id,
        alert.idToken,
        alert.alertType === 'ema' ? resolvedTargetPrice : undefined
      );
    }

    const dedupKey = buildCronAlertDedupKey(alert);
    if (stores.telegramDeliveryTracker.claimSlot(dedupKey, timestamp)) {
      const message = formatTelegramAlertMessage({
        symbol: alert.symbol,
        alertType: alert.alertType,
        condition: alert.condition,
        targetPrice: resolvedTargetPrice,
        triggeredPrice,
        emaPeriod: alert.emaPeriod,
        emaTimeframe: alert.emaTimeframe,
        emaTriggerOn: alert.emaTriggerOn,
        withinPct: alert.withinPct,
        note: alert.note,
      });
      await sendTelegram(message);
    }
  }

  // Update Firestore mirror (PATCH) whenever any alert triggered so it never re-fires after another cold start
  if (triggeredCount > 0) {
    await patchAlertMirror(
      buildMirrorAlertListFromMemory(stores.activeAlertsByUid, timestamp),
      buildMirrorTriggeredListFromMemory(stores.triggeredMirrorById, stores.triggeredAlertsByUid)
    );
  }

  applyObservedCronPricesWithOutlierGuard({
    latestPrices,
    lastObservedPriceBySymbol: stores.lastObservedPriceBySymbol,
    rejectedSymbols,
    confirmedSpotSymbols,
  });

  return {
    checked: activeAlertsToCheck.length,
    triggered: triggeredCount,
    timestamp,
    rejectedSymbols,
    confirmedSpotSymbols,
  };
}
