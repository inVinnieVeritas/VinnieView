import type { OhlcBar, TickerQuote, TimeframeInterval } from '../types/trading';
import { isBinanceSymbol, parseBinanceWsKline, parseBinanceWsTicker } from '../utils/market';

const BINANCE_WS_SINGLE = 'wss://data-stream.binance.vision:443/ws';
const BINANCE_WS_COMBINED = 'wss://data-stream.binance.vision:443/stream';

type KlineListener = (bar: OhlcBar) => void;
type TickerListener = (quote: TickerQuote) => void;

class BinanceWebSocketManager {
  // Dedicated single-stream kline socket for active chart
  private klineWs: WebSocket | null = null;
  private klineReconnectTimer: number | null = null;
  private klineReconnectDelay = 1500;
  private activeKline: {
    symbol: string;
    interval: TimeframeInterval;
    listener: KlineListener;
  } | null = null;

  // Combined multi-stream ticker socket for Watchlist + active symbol
  private tickerWs: WebSocket | null = null;
  private tickerReconnectTimer: number | null = null;
  private tickerReconnectDelay = 1500;
  private tickerSymbolsKey = '';
  private tickerSymbols: string[] = [];
  private tickerListeners = new Set<TickerListener>();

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
    const streamName = `${sub.symbol.toLowerCase()}@kline_${sub.interval}`;
    const url = `${BINANCE_WS_SINGLE}/${streamName}`;

    try {
      const socket = new WebSocket(url);
      this.klineWs = socket;

      socket.onopen = () => {
        this.klineReconnectDelay = 1500;
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string' || this.klineWs !== socket) return;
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
        if (!this.activeKline) return;
        this.klineReconnectTimer = window.setTimeout(() => {
          this.klineReconnectTimer = null;
          this.klineReconnectDelay = Math.min(15000, Math.round(this.klineReconnectDelay * 1.6));
          this.openKlineSocket();
        }, this.klineReconnectDelay);
      };
    } catch {
      // Ignore offline socket instantiation error
    }
  }

  subscribeKline(symbol: string, interval: TimeframeInterval, listener: KlineListener): void {
    const trimmed = symbol.trim();
    if (!isBinanceSymbol(trimmed.toUpperCase())) {
      this.unsubscribeKline();
      return;
    }
    const normalizedSymbol = trimmed.toUpperCase();
    const isSame =
      this.activeKline &&
      this.activeKline.symbol === normalizedSymbol &&
      this.activeKline.interval === interval;

    this.activeKline = { symbol: normalizedSymbol, interval, listener };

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
    if (
      symbol !== undefined &&
      interval !== undefined &&
      (this.activeKline.symbol !== symbol.trim().toUpperCase() ||
        this.activeKline.interval !== interval)
    ) {
      return;
    }
    this.activeKline = null;
    this.closeKlineSocket();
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
    if (this.tickerSymbols.length === 0) return;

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
        this.tickerReconnectDelay = 1500;
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string' || this.tickerWs !== socket) return;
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
        if (this.tickerSymbols.length === 0) return;
        this.tickerReconnectTimer = window.setTimeout(() => {
          this.tickerReconnectTimer = null;
          this.tickerReconnectDelay = Math.min(15000, Math.round(this.tickerReconnectDelay * 1.6));
          this.openTickerSocket();
        }, this.tickerReconnectDelay);
      };
    } catch {
      // Ignore offline errors
    }
  }

  setTickerSymbols(symbols: string[]): void {
    const normalized = Array.from(
      new Set(
        symbols
          .map((s) => s.trim())
          .filter((s) => s.length > 0 && !s.startsWith('DEX:'))
          .map((s) => s.toUpperCase())
          .filter((s) => isBinanceSymbol(s))
      )
    ).sort();
    const nextKey = normalized.join(',');
    if (nextKey === this.tickerSymbolsKey) return;

    this.tickerSymbols = normalized;
    this.tickerSymbolsKey = nextKey;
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
    this.tickerSymbols = [];
    this.tickerSymbolsKey = '';
    this.tickerListeners.clear();
    this.closeKlineSocket();
    this.closeTickerSocket();
  }
}

export const binanceWs = new BinanceWebSocketManager();
