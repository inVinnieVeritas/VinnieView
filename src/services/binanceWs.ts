import type {
  FeedConnectionStatus,
  OhlcBar,
  TickerQuote,
  TimeframeInterval,
} from '../types/trading';
import {
  normalizeBinanceSymbol,
  parseBinanceWsKline,
  parseBinanceWsTicker,
} from '../utils/market';

const BINANCE_WS_SINGLE = 'wss://data-stream.binance.vision:443/ws';
const BINANCE_WS_COMBINED = 'wss://data-stream.binance.vision:443/stream';
const WATCHDOG_INTERVAL_MS = 10_000;
const STALE_THRESHOLD_MS = 25_000;

type KlineListener = (bar: OhlcBar) => void;
type TickerListener = (quote: TickerQuote) => void;
type StatusListener = () => void;

class BinanceWebSocketManager {
  // Dedicated single-stream kline socket for active chart
  private klineWs: WebSocket | null = null;
  private klineReconnectTimer: number | null = null;
  private klineReconnectDelay = 1500;
  private klineLastMessageAt = 0;
  private klineOpenedAt = 0;
  private klineStatus: FeedConnectionStatus = 'live';
  private activeKline: {
    symbol: string;
    interval: TimeframeInterval;
    listener: KlineListener;
  } | null = null;

  // Combined multi-stream ticker socket for Watchlist + active symbol
  private tickerWs: WebSocket | null = null;
  private tickerReconnectTimer: number | null = null;
  private tickerReconnectDelay = 1500;
  private tickerLastMessageAt = 0;
  private tickerOpenedAt = 0;
  private tickerStatus: FeedConnectionStatus = 'live';
  private tickerSymbolsKey = '';
  private tickerSymbols: string[] = [];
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
    if (this.tickerSymbols.length > 0) {
      this.tickerStatus = 'stale';
    }
    this.emitStatusIfChanged();
  };

  hasActiveStreams(): boolean {
    return Boolean(this.activeKline) || this.tickerSymbols.length > 0;
  }

  getConnectionStatus(): FeedConnectionStatus {
    const hasKline = Boolean(this.activeKline);
    const hasTicker = this.tickerSymbols.length > 0;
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

  private isStreamStale(socket: WebSocket | null, lastMessageAt: number, openedAt: number, now: number): boolean {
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
      if (this.tickerSymbols.length > 0) this.tickerStatus = 'stale';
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

    if (this.tickerSymbols.length > 0) {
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

    if (this.tickerSymbols.length > 0) {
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
    if (this.tickerSymbols.length > 0) {
      this.tickerReconnectDelay = 1500;
      this.openTickerSocket();
    }
  }

  private closeKlineSocket(): void {
    if (this.klineReconnectTimer !== null) {
      window.clearTimeout(this.klineReconnectTimer);
      this.klineReconnectTimer = null;
    }
    if (this.klineWs) {
      const sock = this.klineWs;
      this.klineWs = null;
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

    const streamName = `${sub.symbol.toLowerCase()}@kline_${sub.interval}`;
    const url = `${BINANCE_WS_SINGLE}/${streamName}`;

    try {
      const socket = new WebSocket(url);
      this.klineWs = socket;

      socket.onopen = () => {
        if (this.klineWs !== socket) return;
        this.klineReconnectDelay = 1500;
        this.klineLastMessageAt = Date.now();
        this.klineStatus = 'live';
        this.emitStatusIfChanged();
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string' || this.klineWs !== socket) return;
        this.klineLastMessageAt = Date.now();
        if (this.klineStatus !== 'live') {
          this.klineStatus = 'live';
          this.emitStatusIfChanged();
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        const update = parseBinanceWsKline(parsed);
        if (
          update &&
          this.activeKline &&
          update.symbol === this.activeKline.symbol &&
          update.interval === this.activeKline.interval
        ) {
          this.activeKline.listener(update.bar);
        }
      };

      socket.onerror = () => {
        // Handled on close
      };

      socket.onclose = () => {
        if (this.klineWs !== socket) return;
        this.klineWs = null;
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
    const normalizedSymbol = normalizeBinanceSymbol(symbol);
    if (!normalizedSymbol) {
      this.unsubscribeKline();
      return;
    }
    const isSame =
      this.activeKline &&
      this.activeKline.symbol === normalizedSymbol &&
      this.activeKline.interval === interval;

    this.activeKline = { symbol: normalizedSymbol, interval, listener };
    this.ensureMonitoring();

    if (
      isSame &&
      this.klineWs &&
      (this.klineWs.readyState === WebSocket.OPEN ||
        this.klineWs.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.klineReconnectDelay = 1500;
    this.openKlineSocket();
  }

  unsubscribeKline(symbol?: string, interval?: TimeframeInterval): void {
    if (!this.activeKline) return;
    if (symbol !== undefined && interval !== undefined) {
      const normalizedSymbol = normalizeBinanceSymbol(symbol) ?? symbol.trim().toUpperCase();
      if (this.activeKline.symbol !== normalizedSymbol || this.activeKline.interval !== interval) {
        return;
      }
    }
    this.activeKline = null;
    this.klineLastMessageAt = 0;
    this.klineOpenedAt = 0;
    this.klineStatus = 'live';
    this.closeKlineSocket();
    this.ensureMonitoring();
    this.emitStatusIfChanged();
  }

  private closeTickerSocket(): void {
    if (this.tickerReconnectTimer !== null) {
      window.clearTimeout(this.tickerReconnectTimer);
      this.tickerReconnectTimer = null;
    }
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

  private openTickerSocket(): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    this.closeTickerSocket();
    if (this.tickerSymbols.length === 0) {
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

    // Combined Binance stream (max ~100 streams per connection safely)
    const streams = this.tickerSymbols
      .slice(0, 100)
      .map((s) => `${s.toLowerCase()}@ticker`)
      .join('/');
    const url = `${BINANCE_WS_COMBINED}?streams=${streams}`;

    try {
      const socket = new WebSocket(url);
      this.tickerWs = socket;

      socket.onopen = () => {
        if (this.tickerWs !== socket) return;
        this.tickerReconnectDelay = 1500;
        this.tickerLastMessageAt = Date.now();
        this.tickerStatus = 'live';
        this.emitStatusIfChanged();
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string' || this.tickerWs !== socket) return;
        this.tickerLastMessageAt = Date.now();
        if (this.tickerStatus !== 'live') {
          this.tickerStatus = 'live';
          this.emitStatusIfChanged();
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        const quote = parseBinanceWsTicker(parsed);
        if (quote) {
          this.tickerListeners.forEach((cb) => cb(quote));
        }
      };

      socket.onerror = () => {
        // Handled on close
      };

      socket.onclose = () => {
        if (this.tickerWs !== socket) return;
        this.tickerWs = null;
        if (this.tickerSymbols.length === 0) {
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
    const normalized = Array.from(
      new Set(
        symbols
          .map((s) => normalizeBinanceSymbol(s))
          .filter((s): s is string => s !== null)
      )
    ).sort();
    const nextKey = normalized.join(',');
    if (nextKey === this.tickerSymbolsKey) return;

    this.tickerSymbols = normalized;
    this.tickerSymbolsKey = nextKey;
    this.tickerReconnectDelay = 1500;
    this.ensureMonitoring();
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
    this.tickerSymbols = [];
    this.tickerSymbolsKey = '';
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

export const binanceWs = new BinanceWebSocketManager();
