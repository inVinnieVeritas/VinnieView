import type {
  FeedConnectionStatus,
  OhlcBar,
  TickerQuote,
  TimeframeInterval,
} from '../types/trading';
import {
  intervalToOkxBar,
  parseOkxSymbol,
  parseOkxTickerDataItem,
  type OkxTickerDataItem,
} from '../utils/market';

const OKX_WS_BUSINESS = 'wss://ws.okx.com:8443/ws/v5/business';
const OKX_WS_PUBLIC = 'wss://ws.okx.com:8443/ws/v5/public';
const PING_INTERVAL_MS = 15_000;
const WATCHDOG_INTERVAL_MS = 10_000;
const STALE_THRESHOLD_MS = 25_000;

type KlineListener = (bar: OhlcBar) => void;
type TickerListener = (quote: TickerQuote) => void;
type StatusListener = () => void;

interface OkxCandlePayload {
  arg?: {
    channel?: string;
    instId?: string;
  };
  data?: unknown[];
}

interface OkxTickerPayload {
  arg?: {
    channel?: string;
    instId?: string;
  };
  data?: OkxTickerDataItem[];
}

class OkxWebSocketManager {
  // Dedicated business WS for live candles
  private klineWs: WebSocket | null = null;
  private klineReconnectTimer: number | null = null;
  private klinePingTimer: number | null = null;
  private klineReconnectDelay = 1500;
  private klineLastMessageAt = 0;
  private klineOpenedAt = 0;
  private klineStatus: FeedConnectionStatus = 'live';
  private activeKline: {
    symbol: string;
    instId: string;
    interval: TimeframeInterval;
    channel: string;
    listener: KlineListener;
  } | null = null;

  // Public WS for Watchlist / Portfolio live tickers
  private tickerWs: WebSocket | null = null;
  private tickerReconnectTimer: number | null = null;
  private tickerPingTimer: number | null = null;
  private tickerReconnectDelay = 1500;
  private tickerLastMessageAt = 0;
  private tickerOpenedAt = 0;
  private tickerStatus: FeedConnectionStatus = 'live';
  private tickerInstIdsKey = '';
  private tickerInstIds: string[] = [];
  private tickerListeners = new Set<TickerListener>();

  // Watchdog, browser wake-up listeners & connection status subscribers
  private watchdogTimer: number | null = null;
  private lifecycleAttached = false;
  private statusListeners = new Set<StatusListener>();
  private lastEmittedStatusKey = 'live:0';

  private readonly handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.checkHealthAndReconnect(false);
    }
  };

  private readonly handleOnline = () => {
    this.checkHealthAndReconnect(true);
  };

  private readonly handleOffline = () => {
    if (!this.hasActiveStreams()) return;
    if (this.activeKline) {
      this.klineStatus = 'stale';
    }
    if (this.tickerInstIds.length > 0) {
      this.tickerStatus = 'stale';
    }
    this.emitStatusIfChanged();
  };

  hasActiveStreams(): boolean {
    return Boolean(this.activeKline) || this.tickerInstIds.length > 0;
  }

  getConnectionStatus(): FeedConnectionStatus {
    const hasKline = Boolean(this.activeKline);
    const hasTicker = this.tickerInstIds.length > 0;
    if (!hasKline && !hasTicker) return 'live';

    const statuses: FeedConnectionStatus[] = [];
    if (hasKline) statuses.push(this.klineStatus);
    if (hasTicker) statuses.push(this.tickerStatus);

    if (statuses.includes('reconnecting')) return 'reconnecting';
    if (statuses.includes('stale')) return 'stale';
    return 'live';
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatusIfChanged(): void {
    const nextKey = `${this.getConnectionStatus()}:${this.hasActiveStreams() ? 1 : 0}`;
    if (nextKey === this.lastEmittedStatusKey) return;
    this.lastEmittedStatusKey = nextKey;
    this.statusListeners.forEach((cb) => cb());
  }

  private ensureMonitoring(): void {
    if (typeof window === 'undefined') return;
    if (!this.hasActiveStreams()) {
      this.stopMonitoring();
      return;
    }

    if (!this.lifecycleAttached) {
      this.lifecycleAttached = true;
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this.handleVisibilityChange);
      }
      window.addEventListener('online', this.handleOnline);
      window.addEventListener('offline', this.handleOffline);
    }

    if (this.watchdogTimer === null) {
      this.watchdogTimer = window.setInterval(() => {
        this.runWatchdogCheck();
      }, WATCHDOG_INTERVAL_MS);
    }
  }

  private stopMonitoring(): void {
    if (this.watchdogTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.lifecycleAttached && typeof window !== 'undefined') {
      this.lifecycleAttached = false;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      }
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
    }
  }

  private isStreamStale(
    socket: WebSocket | null,
    lastMessageAt: number,
    openedAt: number,
    now: number
  ): boolean {
    if (!socket) return true;
    if (socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      return true;
    }
    if (socket.readyState === WebSocket.CONNECTING) {
      return openedAt > 0 && now - openedAt >= STALE_THRESHOLD_MS;
    }
    const baseline = lastMessageAt > 0 ? lastMessageAt : openedAt;
    return baseline > 0 && now - baseline >= STALE_THRESHOLD_MS;
  }

  private runWatchdogCheck(): void {
    if (!this.hasActiveStreams()) {
      this.stopMonitoring();
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (this.activeKline) this.klineStatus = 'stale';
      if (this.tickerInstIds.length > 0) this.tickerStatus = 'stale';
      this.emitStatusIfChanged();
      return;
    }

    const now = Date.now();

    if (this.activeKline) {
      if (this.isStreamStale(this.klineWs, this.klineLastMessageAt, this.klineOpenedAt, now)) {
        if (this.klineReconnectTimer === null) {
          this.klineStatus = 'stale';
          this.emitStatusIfChanged();
          this.klineReconnectDelay = 1500;
          this.openKlineSocket();
        }
      }
    }

    if (this.tickerInstIds.length > 0) {
      if (this.isStreamStale(this.tickerWs, this.tickerLastMessageAt, this.tickerOpenedAt, now)) {
        if (this.tickerReconnectTimer === null) {
          this.tickerStatus = 'stale';
          this.emitStatusIfChanged();
          this.tickerReconnectDelay = 1500;
          this.openTickerSocket();
        }
      }
    }
  }

  checkHealthAndReconnect(forceIfNotOpen = false): void {
    if (!this.hasActiveStreams()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.handleOffline();
      return;
    }

    const now = Date.now();

    if (this.activeKline) {
      const notOpen = !this.klineWs || this.klineWs.readyState !== WebSocket.OPEN;
      const stale = this.isStreamStale(
        this.klineWs,
        this.klineLastMessageAt,
        this.klineOpenedAt,
        now
      );
      if (stale || (forceIfNotOpen && notOpen)) {
        this.klineReconnectDelay = 1500;
        this.openKlineSocket();
      }
    }

    if (this.tickerInstIds.length > 0) {
      const notOpen = !this.tickerWs || this.tickerWs.readyState !== WebSocket.OPEN;
      const stale = this.isStreamStale(
        this.tickerWs,
        this.tickerLastMessageAt,
        this.tickerOpenedAt,
        now
      );
      if (stale || (forceIfNotOpen && notOpen)) {
        this.tickerReconnectDelay = 1500;
        this.openTickerSocket();
      }
    }
  }

  forceReconnect(): void {
    if (!this.hasActiveStreams()) return;
    if (this.getConnectionStatus() === 'reconnecting') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.handleOffline();
      return;
    }

    if (this.activeKline) {
      this.klineReconnectDelay = 1500;
      this.openKlineSocket();
    }
    if (this.tickerInstIds.length > 0) {
      this.tickerReconnectDelay = 1500;
      this.openTickerSocket();
    }
  }

  private clearKlineTimers(): void {
    if (this.klineReconnectTimer !== null) {
      window.clearTimeout(this.klineReconnectTimer);
      this.klineReconnectTimer = null;
    }
    if (this.klinePingTimer !== null) {
      window.clearInterval(this.klinePingTimer);
      this.klinePingTimer = null;
    }
  }

  private closeKlineSocket(sendUnsub?: { channel: string; instId: string }): void {
    this.clearKlineTimers();
    if (this.klineWs) {
      const sock = this.klineWs;
      this.klineWs = null;
      if (sendUnsub && sock.readyState === WebSocket.OPEN) {
        try {
          sock.send(
            JSON.stringify({
              op: 'unsubscribe',
              args: [{ channel: sendUnsub.channel, instId: sendUnsub.instId }],
            })
          );
        } catch {
          // ignore
        }
      }
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close();
      } catch {
        // ignore
      }
    }
  }

  private openKlineSocket(): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    const sub = this.activeKline;
    if (!sub) return;

    this.closeKlineSocket();
    this.klineOpenedAt = Date.now();
    this.klineLastMessageAt = 0;
    this.klineStatus = 'reconnecting';
    this.emitStatusIfChanged();

    try {
      const socket = new WebSocket(OKX_WS_BUSINESS);
      this.klineWs = socket;

      socket.onopen = () => {
        if (this.klineWs !== socket || !this.activeKline) return;
        this.klineReconnectDelay = 1500;
        this.klineLastMessageAt = Date.now();
        this.klineStatus = 'live';
        this.emitStatusIfChanged();
        try {
          socket.send(
            JSON.stringify({
              op: 'subscribe',
              args: [{ channel: this.activeKline.channel, instId: this.activeKline.instId }],
            })
          );
        } catch {
          // ignore
        }

        this.klinePingTimer = window.setInterval(() => {
          if (this.klineWs === socket && socket.readyState === WebSocket.OPEN) {
            try {
              socket.send('ping');
            } catch {
              // ignore
            }
          }
        }, PING_INTERVAL_MS);
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string' || this.klineWs !== socket) return;
        this.klineLastMessageAt = Date.now();
        if (this.klineStatus !== 'live') {
          this.klineStatus = 'live';
          this.emitStatusIfChanged();
        }
        if (event.data === 'pong') return;

        let parsed: OkxCandlePayload;
        try {
          parsed = JSON.parse(event.data) as OkxCandlePayload;
        } catch {
          return;
        }

        const current = this.activeKline;
        if (
          !current ||
          !parsed.arg ||
          parsed.arg.channel !== current.channel ||
          parsed.arg.instId !== current.instId ||
          !Array.isArray(parsed.data) ||
          parsed.data.length === 0
        ) {
          return;
        }

        for (const row of parsed.data) {
          if (!Array.isArray(row) || row.length < 6) continue;
          const timestamp = Number(row[0]);
          const open = Number(row[1]);
          const high = Number(row[2]);
          const low = Number(row[3]);
          const close = Number(row[4]);
          const volume = Number(row[5]);

          if (
            !Number.isFinite(timestamp) ||
            !Number.isFinite(open) ||
            !Number.isFinite(high) ||
            !Number.isFinite(low) ||
            !Number.isFinite(close)
          ) {
            continue;
          }

          current.listener({
            timestamp: Math.trunc(timestamp),
            open,
            high,
            low,
            close,
            volume: Number.isFinite(volume) ? volume : 0,
          });
        }
      };

      socket.onerror = () => {
        // Handled on close
      };

      socket.onclose = () => {
        if (this.klineWs !== socket) return;
        this.klineWs = null;
        this.clearKlineTimers();
        if (!this.activeKline) {
          this.klineStatus = 'live';
          this.emitStatusIfChanged();
          return;
        }
        this.klineStatus =
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'stale'
            : 'reconnecting';
        this.emitStatusIfChanged();
        this.klineReconnectTimer = window.setTimeout(() => {
          this.klineReconnectTimer = null;
          this.klineReconnectDelay = Math.min(15000, Math.round(this.klineReconnectDelay * 1.6));
          this.openKlineSocket();
        }, this.klineReconnectDelay);
      };
    } catch {
      this.klineStatus = 'stale';
      this.emitStatusIfChanged();
    }
  }

  subscribeKline(symbol: string, interval: TimeframeInterval, listener: KlineListener): void {
    const parsed = parseOkxSymbol(symbol.trim().toUpperCase());
    if (!parsed) {
      this.unsubscribeKline();
      return;
    }

    const channel = `candle${intervalToOkxBar(interval)}`;
    const prev = this.activeKline;
    const isSame = prev && prev.instId === parsed.instId && prev.channel === channel;

    this.activeKline = {
      symbol: `OKX:${parsed.instId}`,
      instId: parsed.instId,
      interval,
      channel,
      listener,
    };
    this.ensureMonitoring();

    if (
      isSame &&
      this.klineWs &&
      (this.klineWs.readyState === WebSocket.OPEN ||
        this.klineWs.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    // If socket is already open, swap channel cleanly in place without tearing down TCP
    if (this.klineWs && this.klineWs.readyState === WebSocket.OPEN) {
      try {
        if (prev) {
          this.klineWs.send(
            JSON.stringify({
              op: 'unsubscribe',
              args: [{ channel: prev.channel, instId: prev.instId }],
            })
          );
        }
        this.klineWs.send(
          JSON.stringify({
            op: 'subscribe',
            args: [{ channel, instId: parsed.instId }],
          })
        );
        return;
      } catch {
        // Fall through to reconnect
      }
    }

    this.klineReconnectDelay = 1500;
    this.openKlineSocket();
  }

  unsubscribeKline(symbol?: string, interval?: TimeframeInterval): void {
    if (!this.activeKline) return;
    if (symbol !== undefined && interval !== undefined) {
      const parsed = parseOkxSymbol(symbol.trim().toUpperCase());
      const channel = `candle${intervalToOkxBar(interval)}`;
      if (
        !parsed ||
        this.activeKline.instId !== parsed.instId ||
        this.activeKline.channel !== channel
      ) {
        return;
      }
    }
    const prev = this.activeKline;
    this.activeKline = null;
    this.klineLastMessageAt = 0;
    this.klineOpenedAt = 0;
    this.klineStatus = 'live';
    this.closeKlineSocket({ channel: prev.channel, instId: prev.instId });
    this.ensureMonitoring();
    this.emitStatusIfChanged();
  }

  private clearTickerTimers(): void {
    if (this.tickerReconnectTimer !== null) {
      window.clearTimeout(this.tickerReconnectTimer);
      this.tickerReconnectTimer = null;
    }
    if (this.tickerPingTimer !== null) {
      window.clearInterval(this.tickerPingTimer);
      this.tickerPingTimer = null;
    }
  }

  private closeTickerSocket(): void {
    this.clearTickerTimers();
    if (this.tickerWs) {
      const sock = this.tickerWs;
      this.tickerWs = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close();
      } catch {
        // ignore
      }
    }
  }

  private sendTickerSubscribe(socket: WebSocket, instIds: string[]): void {
    if (instIds.length === 0 || socket.readyState !== WebSocket.OPEN) return;
    const args = instIds.slice(0, 80).map((instId) => ({
      channel: 'tickers',
      instId,
    }));
    try {
      socket.send(JSON.stringify({ op: 'subscribe', args }));
    } catch {
      // ignore
    }
  }

  private openTickerSocket(): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    this.closeTickerSocket();
    if (this.tickerInstIds.length === 0) {
      this.tickerLastMessageAt = 0;
      this.tickerOpenedAt = 0;
      this.tickerStatus = 'live';
      this.emitStatusIfChanged();
      return;
    }

    this.tickerOpenedAt = Date.now();
    this.tickerLastMessageAt = 0;
    this.tickerStatus = 'reconnecting';
    this.emitStatusIfChanged();

    try {
      const socket = new WebSocket(OKX_WS_PUBLIC);
      this.tickerWs = socket;

      socket.onopen = () => {
        if (this.tickerWs !== socket) return;
        this.tickerReconnectDelay = 1500;
        this.tickerLastMessageAt = Date.now();
        this.tickerStatus = 'live';
        this.emitStatusIfChanged();
        this.sendTickerSubscribe(socket, this.tickerInstIds);

        this.tickerPingTimer = window.setInterval(() => {
          if (this.tickerWs === socket && socket.readyState === WebSocket.OPEN) {
            try {
              socket.send('ping');
            } catch {
              // ignore
            }
          }
        }, PING_INTERVAL_MS);
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string' || this.tickerWs !== socket) return;
        this.tickerLastMessageAt = Date.now();
        if (this.tickerStatus !== 'live') {
          this.tickerStatus = 'live';
          this.emitStatusIfChanged();
        }
        if (event.data === 'pong') return;

        let parsed: OkxTickerPayload;
        try {
          parsed = JSON.parse(event.data) as OkxTickerPayload;
        } catch {
          return;
        }

        if (!Array.isArray(parsed.data) || parsed.data.length === 0) return;
        const now = Date.now();

        for (const item of parsed.data) {
          const quote = parseOkxTickerDataItem(item, now);
          if (!quote) continue;
          this.tickerListeners.forEach((cb) => cb(quote));
        }
      };

      socket.onerror = () => {
        // Handled on close
      };

      socket.onclose = () => {
        if (this.tickerWs !== socket) return;
        this.tickerWs = null;
        this.clearTickerTimers();
        if (this.tickerInstIds.length === 0) {
          this.tickerStatus = 'live';
          this.emitStatusIfChanged();
          return;
        }
        this.tickerStatus =
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'stale'
            : 'reconnecting';
        this.emitStatusIfChanged();
        this.tickerReconnectTimer = window.setTimeout(() => {
          this.tickerReconnectTimer = null;
          this.tickerReconnectDelay = Math.min(15000, Math.round(this.tickerReconnectDelay * 1.6));
          this.openTickerSocket();
        }, this.tickerReconnectDelay);
      };
    } catch {
      this.tickerStatus = 'stale';
      this.emitStatusIfChanged();
    }
  }

  setTickerSymbols(symbols: string[]): void {
    const instIds = Array.from(
      new Set(
        (Array.isArray(symbols) ? symbols : [])
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s) => parseOkxSymbol(s.trim().toUpperCase()))
          .filter((p): p is NonNullable<typeof p> => p !== null)
          .map((p) => p.instId)
      )
    ).sort();

    const nextKey = instIds.join(',');
    if (nextKey === this.tickerInstIdsKey) return;

    const prevSet = new Set(this.tickerInstIds);
    const nextSet = new Set(instIds);
    const removed = this.tickerInstIds.filter((id) => !nextSet.has(id));
    const added = instIds.filter((id) => !prevSet.has(id));

    this.tickerInstIds = instIds;
    this.tickerInstIdsKey = nextKey;

    if (instIds.length === 0) {
      this.tickerLastMessageAt = 0;
      this.tickerOpenedAt = 0;
      this.tickerStatus = 'live';
      this.closeTickerSocket();
      this.ensureMonitoring();
      this.emitStatusIfChanged();
      return;
    }

    this.ensureMonitoring();

    if (this.tickerWs && this.tickerWs.readyState === WebSocket.OPEN) {
      try {
        if (removed.length > 0) {
          this.tickerWs.send(
            JSON.stringify({
              op: 'unsubscribe',
              args: removed.map((instId) => ({ channel: 'tickers', instId })),
            })
          );
        }
        if (added.length > 0) {
          this.sendTickerSubscribe(this.tickerWs, added);
        }
        return;
      } catch {
        // Fall through to reopen
      }
    }

    this.tickerReconnectDelay = 1500;
    this.openTickerSocket();
  }

  onTicker(listener: TickerListener): () => void {
    this.tickerListeners.add(listener);
    return () => {
      this.tickerListeners.delete(listener);
    };
  }

  dispose(): void {
    this.activeKline = null;
    this.tickerInstIds = [];
    this.tickerInstIdsKey = '';
    this.tickerListeners.clear();
    this.klineLastMessageAt = 0;
    this.klineOpenedAt = 0;
    this.tickerLastMessageAt = 0;
    this.tickerOpenedAt = 0;
    this.klineStatus = 'live';
    this.tickerStatus = 'live';
    this.closeKlineSocket();
    this.closeTickerSocket();
    this.stopMonitoring();
    this.emitStatusIfChanged();
  }
}

export const okxWs = new OkxWebSocketManager();
