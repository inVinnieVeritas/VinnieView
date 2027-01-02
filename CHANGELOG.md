# Changelog

All notable changes to **VinnieView** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.7] - 2027-01-02

### Added
- **Mobile Chart View Optimization (`< 768px`):** Collapsed active indicator rows by default into an inline `Ind (N)` toggle chip beside the `SYMBOL · TF` header along with a compact `Trades` toggle (with right Y-axis clearance and a translucent dark floating panel dismissed on outside tap), compacted the separate Volume sub-pane to `64px`–`76px` without its redundant `VOL` header, replaced the bottom date-range strip with a dedicated `36px` mobile chart footer bar between the X-axis and bottom navigation bar (direct one-tap `1h`, `4h`, `1D`, `1W`, and `1M` candle intervals plus an upward popover for `1m`, `5m`, and `15m` on the left; well-spaced, bezel-safe `%`, `log`, and `auto` buttons on the right), hid the visible horizontal scrollbar on the `MACRO` ticker strip while preserving touch scrolling, and improved mobile chart typography. Desktop (`>= 768px`) chart layout remains unchanged.
- **Mobile Higher-Timeframe (`1W` / `1M`) Auto-Declutter (`< 768px`):** Automatically decluttered weekly and monthly mobile charts while keeping `1D` and lower timeframes on mobile and all desktop views unchanged: hid the redundant on-chart `Avg Entry` text banner (leaving the dashed line and yellow Y-axis tag intact since the top-left HUD shows the same live P&L), defaulted point-anchored emojis/stickers and text notes to hidden with a 1-tap override toggle beside the Indicators and Compare icons in the mobile top bar, and defaulted trade markers to hidden while remaining toggleable via the Row-1 `▲▼` chip without altering saved preferences.
- **Mobile Watchlist Redesign (`< 768px`):** Redesigned mobile rows with TradingView-style `64px`–`68px` height, `36px` circular ticker icons, larger crisp typography with signed absolute and percent change when available, aligned flush-left color flag ribbons (`absolute left-0`) with native-menu-safe tap-to-cycle and long-press color picker on the left-edge/icon hit zone, a single-row non-wrapping top bar (`All`/flag chips, `Edit`/`Done`, and on-demand `+ Add` search), touch-safe pointer-captured reordering (mapped safely to full watchlist indices even when filtered) and deletion in `Edit` mode, and a collapsed-by-default bottom `Details` bar. Desktop (`>= 768px`) sidebar remains unchanged.
- **Live `Avg Entry` Unrealized P&L (`%` before `$`) & Canvas Layering (All Viewports):** Added live emerald/coral-red unrealized P&L next to both the yellow `Avg Entry` chart line label and top-left `Avg` legend in `% ($)` order (for example, `+51.2% (+$399.86)` or `-21.4% (-$228.95)`), with a percentage-only fallback when quantity is missing or `<= 0`. Elevated `Avg Entry` with a tight canvas-matched knockout backdrop (`rgba(19, 23, 34, 0.92)`), smart below-line flipping when crowded within `16px` above, expanded 2D collision bounding box, and canvas-rendered Buy/Sell trade markers (`zLevel: 20`) plus user emoji/annotation overlays strictly beneath `Avg Entry` (`zLevel: 100`).

### Changed
- **Legend Contrast Polish (All Viewports):** Lifted dim dark-blue indicator legend text (such as `EMA 50`, `MA 20`, and `MACD`) to high-contrast sky blue (`#60a5fa`) in legend values only without changing plotted chart line colors.

### Fixed
- **Key Facts JSON Truncation Fix (`1D` & `1W`) & Self-Healing Cache:** Increased Gemini output token headroom with reduced thinking overhead on `/api/ticker/key-facts`, added an automatic single retry on truncated or malformed JSON responses with clean `502` error handling instead of leaking raw JSON, and added frontend cache/rendering guards that ignore corrupted entries and prompt a clean Refresh (`↻`).
- **Unit Test Coverage:** Verified the full offline test suite including mobile chart layout, `1W`/`1M` auto-declutter and overrides, mobile watchlist formatting and filtered reordering, `Avg Entry` P&L and canvas layering, and Key Facts truncation/cache self-healing (`310` offline unit tests passing).

## [1.2.6] - 2027-01-01

### Added
- **Live `Avg Entry` Unrealized P&L (`%` before `$`):** Added color-coded live unrealized P&L next to both the yellow `Avg Entry` chart line label and the top-left `Avg` legend in `% ($)` order (e.g., `+51.2% (+$399.86)` or `-21.4% (-$228.95)`), with a percentage-only fallback when position quantity is missing or `<= 0` and smooth in-place live quote updates without flickering or recreating other overlays.

### Changed
- **Higher-Timeframe `Avg Entry` Readability Polish:** Elevated `Avg Entry` above standard horizontal drawings (`zLevel: 100`) with a tight canvas-matched knockout backdrop (`rgba(19, 23, 34, 0.92)`, `borderSize: 0`), upgraded unrealized P&L colors to bold high-contrast emerald (`#34d399`) and bright coral-red (`#f87171`), added smart below-line flipping when another horizontal line sits within `16px` above and the `16px` band below is clear, and expanded the `Avg Entry` 2D collision bounding box width so staggered AI labels never overlap the P&L suffix. Kept all other horizontal and resting AI labels strictly transparent.

### Fixed
- **Key Facts JSON Truncation Fix (`1D` & `1W`):** Increased Gemini output token headroom with reduced thinking overhead (`thinkingLevel: 'LOW'`) on `/api/ticker/key-facts`, added an automatic single retry on truncated or malformed JSON responses, and returned a strict `502` error instead of falling back to raw JSON fragments as plain text.
- **Self-Healing Frontend Cache:** Added Key Facts `localStorage` cache, API response, and legacy plain-text render guards to ignore previously cached raw or truncated JSON strings, prevent broken JSON from being persisted or displayed, and prompt a clean Refresh (`↻`) to self-heal corrupted entries.
- **Unit Test Coverage:** Added backend and frontend regression tests covering Gemini JSON truncation retries, `502` rejection, corrupted cache self-healing, live `Avg Entry` unrealized P&L formatting (`%` before `$`), high-contrast colors, knockout backdrop, smart vertical flipping, and expanded 2D collision bounds (`287` offline unit tests passing).

## [1.2.5] - 2026-12-30

### Added
- **Scannable `1D | 1W` AI Key Facts Card:** Redesigned the right-sidebar **Key Facts** panel with a compact two-row header, an independent `1D | 1W` timeframe toggle (persisted locally and decoupled from the main chart interval), a bias/regime pill, a key metric strip, readable `12px` 2-line level notes with full hover tooltips, and an evergreen trigger callout. Keyed both server and `localStorage` caches by `symbol:timeframe` (keeping legacy single-key plain-text entries readable as `1D` fallbacks), guarded against stale in-flight responses when switching symbols or timeframes, and preserved last-known facts safely on refresh errors.
- **Real `1W` Grounding & Moving-Average Technical Context:** Extended `/api/ticker/key-facts` to compute and ground `1W` analysis on real UTC-aligned weekly candles, weekly swing highs/lows, pivots, weekly RSI(14), completed-week volume ratios, and weekly technical ratings, with `0.25x`–`3.0x` server-side price bounds, concise level notes, and bias/rating alignment rules. Added `EMA 21/50/200` (SMA-seeded) and `SMA 20/50/200` computation with price, percentage distance from spot, and stack alignment summary (omitting unavailable long periods cleanly while keeping fast MAs out of standalone horizontal levels and `200 SMA/EMA` eligible as a major macro barrier).
- **Ephemeral AI TA Chart Overlays:** Added an opt-in `Plot AI 1D/1W Levels (N)` toggle rendering `AI_TA_LEVELS_GROUP` as crisp `1px` `[6, 4]` bright violet (`#c084fc`) dashed lines with transparent resting left `AI 1D/1W` labels, a light translucent hover-only pill for expanded notes, outlined right Y-axis price pills below the live price tag, per-level eye visibility toggles, and automatic hiding during `% Compare` mode.
- **Per-Level Pin (`+`) to Permanent Drawings:** Added a per-level `+` button on each Key Level row that silently promotes an AI level into a permanent, editable, Firestore-synced `1px` solid violet (`#c084fc`) horizontal line with undo/redo and Demo Mode local-only support. Automatically unhides hidden chart drawings, detects existing lines within `0.05%` (flipping the button to `✓`), hides overlapping ephemeral dashed lines, and falls back cleanly when triggered from the **Portfolio** view while the chart is unmounted.
- **Unit Test Coverage:** Expanded offline test coverage for `1D | 1W` Key Facts parsing/caching, weekly candle aggregation, `EMA/SMA` computation and prompt rules, ephemeral overlay and pin helpers, and left-aligned label collision layouts (`282` offline unit tests passing).

### Changed
- **Left-Aligned, Transparent Chart-Pane Line Labels:** Moved `horizontalStraightLine` text labels to the left edge of the candle pane (`12px` left margin) with left-zone collision avoidance and removed opaque background boxes behind `horizontalStraightLine`, `horizontalRayLine`, `Avg Entry`, and resting AI TA line labels (`backgroundColor: 'transparent'`, `borderSize: 0`), keeping candles, Bollinger Bands, and grid lines unobstructed while preserving double-click text editing and right Y-axis price pills.

## [1.2.4] - 2026-12-25

### Added
- **Passive EUR Equivalent Reference Values (Portfolio Only):** Added subtle muted `≈ €...` reference equivalents to the right-sidebar **Portfolio** tab (**Total Value** and **total P&L**) and **Portfolio** page totals (**Header Total Value**, **24h change**, **All-time Profit**, and **Cost Basis**), plus hover tooltips exposing EUR equivalents on each row's **Holdings** and **Profit/Loss** dollar values in the Assets table (keeping `Price` and `Avg. Buy Price` strictly USD-only). Powered by a client-side Frankfurter v2 EUR/USD reference rate helper (`api.frankfurter.dev/v2/rate/eur/usd`) with 6-hour `localStorage` caching (`vinnieview_eur_usd_rate_v1`), automatic Binance `EURUSDT` public ticker fallback when Frankfurter is unavailable with no cached rate, silent omission on network/validation failure, hover tooltips showing the active spot rate and date, and unified Privacy mode masking across both Portfolio surfaces so masked values and tooltips never leak. USD remains the primary currency everywhere else (charts, top bar, Macro strip, Watchlist, Symbol Details, individual quotes, transaction modals, stored portfolio data, and CSV exports), with no currency toggle added.
- **One-Way Portfolio-to-Watchlist Auto-Add:** Automatically adds newly logged portfolio holdings/transactions to the **Watchlist** on explicit portfolio add actions with case-insensitive deduplication and preserved exchange/asset category metadata (crypto and stocks/ETFs), without re-adding removed symbols on page load, removing watchlist entries on portfolio edits/deletes, or mutating Portfolio holdings from Watchlist actions.
- **Unit Test Coverage:** Added offline unit tests covering USD→EUR conversion, Frankfurter/`EURUSDT` payload validation, 6-hour cache TTL/fallback behavior, Privacy masking, and one-way Portfolio-to-Watchlist auto-add (`263/263` total offline tests passing).

## [1.2.3] - 2026-12-24

### Changed
- **Elevated Right Y-Axis Live Price Tag:** Rendered the live current price tag as the sole solid directional badge on the right Y-axis with a crisp `1.5px` white border, bolder price typography, a left-pointing notch aimed at the sharpened dashed live price line, and highest z-order above all drawing, alert, and Avg Entry pills.
- **Demoted Secondary Y-Axis Level Pills:** Styled secondary horizontal drawing, alert, and Avg Entry Y-axis pills as dark-tinted outlined pills while preserving hover contrast, click/drag interactions, and collision displacement around the anchored live price tag.
- **Test Coverage:** Updated overlay and Y-axis pill layout unit tests (`26/26` passing).

## [1.2.2] - 2026-12-22

### Fixed
- **Chart Alert Hover Reset:** Cleared `hoveredAlertOverlayIdRef` on timeframe (`interval`) switches and before recreating `PRICE_ALERTS_GROUP` overlays (always seeding recreated alert overlays with `hovered: false`), preventing hovered alert labels from sticking open outside KLineCharts' active hover tracker.
- **Unified Demo-Mode Guards:** Updated `src/firebase.ts` and `src/utils/tickerDetails.ts` to use `isDemoMode()` so `VITE_DEFAULT_DEMO_MODE=1` builds never initialize Firebase, run `testConnection`, or persist cached key facts to `localStorage` even when `VINNIEVIEW_IGNORE_FIREBASE_JSON=1` is not set.

### Changed
- **Macro Market-Context Strip Refinements:** Added a subtle left-padded `MACRO` label prefix with vertical dividers, ordered `BTC/USD` first (`MACRO | BTC/USD [badge] | SPY  QQQ  GLD  DXY  10Y Yield`), made the `BTC/USD` tile context-aware (active highlight + `Base` badge on BTC spot pairs; compact `vs BTC` 24h relative spread badge on non-BTC tickers computed strictly from client-side quote state with no extra network requests), reserved fixed tile/badge slot widths so `SPY` and the rest of the strip never shift horizontally when switching symbols, and added client unit test coverage.
- **Social Preview Metadata & Changelog Sync:** Added `og:url`, `og:image`, and `twitter:image` tags in `index.html` pointing to the GitHub Pages deployment and synced `CHANGELOG.md` and `package.json` for `v1.2.2`.

## [1.2.1] - 2026-12-21

### Added
- **Static GitHub Pages Demo Deployment:** Added `.github/workflows/pages.yml` and optional build-time flags (`VITE_BASE_PATH`, `VITE_DEFAULT_DEMO_MODE=1`, `VINNIEVIEW_IGNORE_FIREBASE_JSON=1`) with subpath-safe asset paths and `dist/404.html` SPA fallback, while keeping standard local/server builds unchanged.

### Changed
- **Chart-First & Macro-On Defaults:** Opened VinnieView on the **Chart** view by default (desktop and mobile) with the **Macro Market-Context Strip** enabled by default unless explicitly toggled off in `localStorage` (`vv_macro_strip_open`).
- **Documentation:** Updated `README.md` with the live GitHub Pages demo URL (`https://invinnieveritas.github.io/VinnieView/`), static deployment notes, and feature coverage.

### Fixed
- **On-Chart Alert Label Clutter:** Anchored `priceAlertLine` text badges to the left edge of the chart pane inside compact dark pills, suppressed resting labels that collide vertically (`< 20px`) with other visible alert lines or left-side drawing labels (`<= 180px`), and revealed full labels cleanly on hover.
- **Pages CI Build Compatibility:** Declared `react-is` (`^19.0.1`) directly in `package.json` matching `react` (`^19.0.1`) and passed `--legacy-peer-deps` in `.github/workflows/pages.yml` so Recharts resolves cleanly under Vite 8 / Rolldown.

## [1.2.0] - 2026-12-20

### Added
- **Macro Market-Context Strip:** Added a collapsible cross-asset macro strip (`BTC/USD`, `SPY`, `QQQ`, `GLD`, `DXY`, and `10Y Yield` in `bps`) backed by `GET /api/macro/strip` with compact sparklines, click-to-chart navigation, and demo-mode simulation.
- **Portfolio Multi-Benchmark Overlays & Risk Metrics:** Added multi-select benchmark curves (`BTC`, `SPY`, `QQQ`, `GLD`), primary `Alpha/Beta vs` selector, and risk/return metrics (`Period Return`, `YTD Return`, `Alpha`, `Beta`, `Max Drawdown`, and annualized `Sharpe` at a `4.25%` fixed risk-free rate).
- **Fresh-Clone Firebase Fallback & Modular Server Decomposition:** Added graceful unconfigured fresh-clone fallback with a one-click **Launch Demo** banner and extracted backend logic into focused, offline-tested `server/*` modules.

### Fixed
- **Right Y-Axis Pill Clamping & Spacing:** Resolved right Y-axis pill overlap near the bottom edge of the price scale and aligned Macro Strip left padding with the Top Bar.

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
  - Added a root `LICENSE` (`Non-Commercial Distribution License (Internal Business Use Permitted)`, `Copyright (c) 2026 Vincent Vanderveken`) and a concise financial/informational disclaimer section in `README.md`.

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
