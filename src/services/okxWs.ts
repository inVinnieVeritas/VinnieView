import type { OhlcBar, TickerQuote, TimeframeInterval } from '../types/trading';
import { intervalToOkxBar, parseOkxSymbol } from '../utils/market';

const OKX_WS_BUSINESS = 'wss://ws.okx.com:8443/ws/v5/business';
const OKX_WS_PUBLIC = 'wss://ws.okx.com:8443/ws/v5/public';
const PING_INTERVAL_MS = 25_000;

type KlineListener = (bar: OhlcBar) => void;
type TickerListener = (quote: TickerQuote) => void;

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
  data?: Array<{
    instId?: string;
    last?: string;
    open24h?: string;
    high24h?: string;
    low24h?: string;
    vol24h?: string;
    ts?: string;
  }>;
}

class OkxWebSocketManager {
  // Dedicated business WS for live candles
  private klineWs: WebSocket | null = null;
  private klineReconnectTimer: number | null = null;
  private klinePingTimer: number | null = null;
  private klineReconnectDelay = 1500;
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
  private tickerInstIdsKey = '';
  private tickerInstIds: string[] = [];
  private tickerListeners = new Set<TickerListener>();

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

    try {
      const socket = new WebSocket(OKX_WS_BUSINESS);
      this.klineWs = socket;

      socket.onopen = () => {
        if (this.klineWs !== socket || !this.activeKline) return;
        this.klineReconnectDelay = 1500;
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
        if (!this.activeKline) return;
        this.klineReconnectTimer = window.setTimeout(() => {
          this.klineReconnectTimer = null;
          this.klineReconnectDelay = Math.min(15000, Math.round(this.klineReconnectDelay * 1.6));
          this.openKlineSocket();
        }, this.klineReconnectDelay);
      };
    } catch {
      // Ignore offline errors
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
    const isSame =
      prev &&
      prev.instId === parsed.instId &&
      prev.channel === channel;

    this.activeKline = {
      symbol: `OKX:${parsed.instId}`,
      instId: parsed.instId,
      interval,
      channel,
      listener,
    };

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
      if (!parsed || this.activeKline.instId !== parsed.instId || this.activeKline.channel !== channel) {
        return;
      }
    }
    const prev = this.activeKline;
    this.activeKline = null;
    this.closeKlineSocket({ channel: prev.channel, instId: prev.instId });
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
    if (this.tickerInstIds.length === 0) return;

    try {
      const socket = new WebSocket(OKX_WS_PUBLIC);
      this.tickerWs = socket;

      socket.onopen = () => {
        if (this.tickerWs !== socket) return;
        this.tickerReconnectDelay = 1500;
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
          const instId = typeof item?.instId === 'string' ? item.instId.trim().toUpperCase() : '';
          if (!instId) continue;
          const price = Number(item.last);
          if (!Number.isFinite(price) || price <= 0) continue;

          const open24h = Number(item.open24h);
          const changePct =
            Number.isFinite(open24h) && open24h > 0 ? ((price - open24h) / open24h) * 100 : 0;
          const high24h = item.high24h !== undefined ? Number(item.high24h) : undefined;
          const low24h = item.low24h !== undefined ? Number(item.low24h) : undefined;
          const volume24h = item.vol24h !== undefined ? Number(item.vol24h) : undefined;

          const quote: TickerQuote = {
            symbol: `OKX:${instId}`,
            price,
            changePct: Number.isFinite(changePct) ? changePct : 0,
            high24h: high24h !== undefined && Number.isFinite(high24h) ? high24h : undefined,
            low24h: low24h !== undefined && Number.isFinite(low24h) ? low24h : undefined,
            volume24h: volume24h !== undefined && Number.isFinite(volume24h) ? volume24h : undefined,
            updatedAt: now,
          };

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
        if (this.tickerInstIds.length === 0) return;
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
    const instIds = Array.from(
      new Set(
        symbols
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
      this.closeTickerSocket();
      return;
    }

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
    this.closeKlineSocket();
    this.closeTickerSocket();
  }
}

export const okxWs = new OkxWebSocketManager();
