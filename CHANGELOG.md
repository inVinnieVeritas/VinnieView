# Changelog

All notable changes to **VinnieView** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-19

### Added
- **Chart Trade Execution Markers & Average Entry Line:**
  - Added a read-only dashed **Avg Entry** price line overlay (`avgEntryLine`, `lock: true`, `ignoreEvent: true`) rendered inside an isolated `POSITION_OVERLAY_GROUP` so position overlays are never saved into `drawingsBySymbol` or Firestore `symbolDrawings` and cannot be deleted by drawing eraser/delete shortcuts.
  - Added candle-pane-clipped directional `B`/`S` execution markers (`TradeMarkersOverlayLayer.tsx`) featuring binary-search candle snapping, collision staggering for closely spaced fills, and edge-clamped hover tooltips displaying side, quantity, execution price, fee, and timestamp.
  - Added backwards-compatible `showTradeMarkers` and `showAvgEntryLine` display toggles (both defaulting to `true`) accessible in both **Settings** and the **Chart Legend**.
  - Added quote-currency group matching (`USD`/`USDT`/`USDC`/`FDUSD`/`BUSD`/`DAI` match together), automatically hiding position overlays on `EUR`/non-USD fiat mismatches, `RATIO:` symbols, non-exact continuous futures, and `% Compare Mode`. Undated legacy holdings (`date === 0`) skip execution markers while still displaying the **Avg Entry** line when `quantity > 0 && avgBuyPrice > 0`.
- **Live Feed Connection Status Indicator:**
  - Added a compact live feed status dot in `TopBar` next to Save Status (hidden in `?demo=1` Demo Mode) backed by `src/services/feedStatus.ts`, displaying `Live`, `Reconnecting`, or `Stale` status tooltips.
  - Clicking the indicator triggers a debounced (`2.5s`) manual reconnect for active Binance/OKX streams while ignoring clicks during active reconnection and never marking polling-only views (stocks, futures, DEX) as `stale`.
- **Licensing & Financial Disclaimer:**
  - Added a root MIT `LICENSE` (`Copyright (c) 2026 Vincent Vanderveken`) and a concise financial/informational disclaimer section in `README.md`.

### Changed / Reliability
- **Phase 2 Performance & Rendering Optimizations:**
  - Decoupled live price ticks from root `App` state via an external `quoteStore` (`useSyncExternalStore` with per-symbol `useSymbolQuote` and imperative `subscribeQuoteUpdates` hooks) so rapid market ticks no longer trigger unnecessary full-workspace re-renders.
  - Memoized `ChartCanvas`, `WatchlistRow`, and `SidebarPortfolioTab` with `React.memo` to isolate chart and watchlist updates from unrelated quote ticks.
  - Added `React.lazy` code-splitting for secondary views and modals (`PortfolioView`, `AlertsPanel`, `SettingsModal`, `SymbolSearchModal`, `IndicatorSettingsModal`) and wrapped the workspace in a top-level `ErrorBoundary`.
  - Added WebSocket health watchdogs (`10s` check / `25s` stale threshold) and automatic browser `visibilitychange`/`online`/`offline` recovery across `binanceWs` and `okxWs`, plus `AbortController` cleanup for symbol-detail requests.

### Fixed
- **Alert Integrity & False-Positive Telegram Prevention:**
  - Fixed cross-symbol quote contamination by tagging every `ChartCanvas` bar emission (`onLatestBar`) with its owning symbol and discarding stale in-flight fetches, polls, and WebSocket callbacks across symbol switches.
  - Enforced a strict `quote.symbol`-to-key invariant and positive finite price check inside `quoteStore` (`setQuote`, `mergeQuotes`, `replaceQuotes`).
  - Added exact normalized symbol verification in alert evaluators (`evaluatePriceAlertTrigger`, `doesQuoteSymbolMatchAlert`) and plausibility checks for dynamic EMA `livePrice` inputs against loaded candle closes (`isLivePricePlausibleForBars`).
  - Added fresh single-symbol REST spot confirmation on `>10%` price deviations from the alert target or last valid price (and on client-submitted triggers when server price history is missing), using venue-native ticker matching across Binance, OKX, Kraken (including legacy pair aliases such as `XXBTZUSD`), KuCoin, DEX pool addresses, Yahoo Finance (including continuous futures `1!` to `=F`), and ratio legs, with automatic Binance HTTP `451`/`403` fallback resilience.
  - Enforced fail-closed handling on spot mismatch or upstream network error: blocks Telegram delivery, keeps the alert armed (rolling back optimistic client state when needed), avoids overwriting `lastValidPrice` with unverified outliers, and applies a `30s` per-alert rejection cooldown.

### Verification
- TypeScript type-check (`npm run lint` / `tsc --noEmit`): passed with 0 errors.
- Production build (`npm run build`): succeeded.
- Unit tests (`npx tsx --test firestore.rules.test.ts src/utils/*.test.ts src/services/*.test.ts`): **160/160 passing**.

## [1.0.0] - 2026-12-18

### Added
- Initial release of VinnieView with multi-asset TradingView-style charting, CoinMarketCap-style portfolio & transaction ledger, static and dynamic EMA alerts with Telegram forwarding, Scheduled Market Briefs, Gemini Key Facts, single-tenant owner allowlist security, and `?demo=1` in-memory Demo Mode.
