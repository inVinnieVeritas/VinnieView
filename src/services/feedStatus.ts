import { useSyncExternalStore } from 'react';
import type { FeedConnectionStatus } from '../types/trading';
import { binanceWs } from './binanceWs';
import { okxWs } from './okxWs';

export interface FeedConnectionSnapshot {
  status: FeedConnectionStatus;
  hasActiveStreams: boolean;
}

const MANUAL_RECONNECT_COOLDOWN_MS = 2500;
let lastManualReconnectAt = 0;

let cachedSnapshot: FeedConnectionSnapshot = {
  status: 'live',
  hasActiveStreams: false,
};

function computeSnapshot(): FeedConnectionSnapshot {
  const binanceActive = binanceWs.hasActiveStreams();
  const okxActive = okxWs.hasActiveStreams();
  const hasActiveStreams = binanceActive || okxActive;

  // Edge case: when no Binance or OKX WS stream is active (e.g., viewing only stocks/futures/DEX),
  // never mark the feed dot as stale.
  if (!hasActiveStreams) {
    if (cachedSnapshot.status === 'live' && !cachedSnapshot.hasActiveStreams) {
      return cachedSnapshot;
    }
    cachedSnapshot = { status: 'live', hasActiveStreams: false };
    return cachedSnapshot;
  }

  const statuses: FeedConnectionStatus[] = [];
  if (binanceActive) statuses.push(binanceWs.getConnectionStatus());
  if (okxActive) statuses.push(okxWs.getConnectionStatus());

  let nextStatus: FeedConnectionStatus = 'live';
  if (statuses.includes('reconnecting')) {
    nextStatus = 'reconnecting';
  } else if (statuses.includes('stale')) {
    nextStatus = 'stale';
  }

  if (
    cachedSnapshot.status === nextStatus &&
    cachedSnapshot.hasActiveStreams === hasActiveStreams
  ) {
    return cachedSnapshot;
  }

  cachedSnapshot = { status: nextStatus, hasActiveStreams };
  return cachedSnapshot;
}

export function getFeedConnectionSnapshot(): FeedConnectionSnapshot {
  return computeSnapshot();
}

export function subscribeFeedConnectionStatus(listener: () => void): () => void {
  const offBinance = binanceWs.subscribeStatus(listener);
  const offOkx = okxWs.subscribeStatus(listener);
  return () => {
    offBinance();
    offOkx();
  };
}

export function useFeedConnectionStatus(): FeedConnectionSnapshot {
  return useSyncExternalStore(
    subscribeFeedConnectionStatus,
    getFeedConnectionSnapshot,
    getFeedConnectionSnapshot
  );
}

export function reconnectActiveFeeds(): boolean {
  const snapshot = getFeedConnectionSnapshot();
  if (!snapshot.hasActiveStreams) return false;
  if (snapshot.status === 'reconnecting') return false;

  const now = Date.now();
  if (now - lastManualReconnectAt < MANUAL_RECONNECT_COOLDOWN_MS) {
    return false;
  }
  lastManualReconnectAt = now;

  binanceWs.forceReconnect();
  okxWs.forceReconnect();
  return true;
}
