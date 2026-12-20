# VinnieView

**A private, single-tenant market command center combining TradingView-style multi-asset charting, a live Macro Market-Context Strip, CoinMarketCap-style portfolio tracking with multi-benchmark risk analytics, real-time alerts, and automated Telegram market briefs.**

Built with React, TypeScript, Express, Firebase (Auth & Firestore), Google AI Studio (Gemini API), and Google Cloud Run.

---

## Live Demo

Try the interactive static demo on GitHub Pages: **[https://invinnieveritas.github.io/VinnieView/](https://invinnieveritas.github.io/VinnieView/)**

> The hosted demo launches straight into **Demo Mode** (`VITE_DEFAULT_DEMO_MODE=1`) on the **Chart view** by default (desktop and mobile) with the **Macro Market-Context Strip** enabled, using simulated client-side market, chart, macro, and portfolio data — no backend server, API keys, or sign-in required.

---

## 1. Overview & Concept

Most active investors juggle separate tabs for technical charting, macro tape context, cross-asset watchlists, portfolio P&L ledgers, benchmark risk metrics, and price alerts. **VinnieView** unifies those workflows into one fast, dark-themed personal workspace:

- **TradingView-Style Technical Charting & Macro Strip** — Multi-timeframe candlesticks across crypto, equities, futures, DEX pairs, and custom ratio pairs, paired with a collapsible **Macro Market-Context Strip**, persistent drawing tools, trade execution markers, moving-average overlays, % performance comparison mode, and side-panel market analytics.
- **CoinMarketCap-Style Portfolio, Benchmarks & Risk Analytics** — Real-time holdings valuation, unrealized and realized P&L, transaction-weighted equity curves, multi-select benchmark overlays (`BTC`, `SPY`, `QQQ`, `GLD`), risk/return metrics (`Period Return`, `YTD Return`, `Alpha`, `Beta`, `Max Drawdown`, annualized `Sharpe`), and an inline per-asset buy/sell transaction ledger with fees, notes, and CSV export.
- **Automated Alerts & Market Briefs** — Static price levels and dynamic moving-average (EMA) alerts backed by Telegram forwarding and scheduled market digest reports, all locked down behind single-tenant owner authentication.

---

## 2. Screenshots

### Main Chart & Macro Market-Context Strip

![VinnieView Charts Page with Macro Market-Context Strip](docs/charts-page.png)

The **Charts Page** centers on an interactive multi-asset candlestick canvas (`BTCUSDT` 1W shown above in `?demo=1` Demo Mode) with:
- **Macro Market-Context Strip** toggled from the Top Bar, showing live `BTC/USD`, `SPY`, `QQQ`, `GLD`, `DXY`, and `10Y Yield` (formatted in `bps`) alongside compact sparklines and click-to-chart navigation for chartable tickers.
- **Compare Mode Overlay** plotting relative % performance (`ETHUSDT`) directly alongside the active chart with quick toggle controls.
- **Technical Overlays & Trade Markers** including configurable EMA ribbons (`EMA 20`, `50`, `200`), volume histogram, read-only dashed **Avg Entry** line (`$71,753.84`), and directional `B`/`S` execution markers with interactive fill tooltips.
- **Persistent Drawings, Alerts & Fluent 3D Annotations** featuring active price alerts (`Alert > 98,500.00`), color-matched collision-free Y-axis price pills, custom horizontal support/resistance levels, and resizable/rotatable Microsoft Fluent 3D chart stickers anchored to `(timestamp, price)` coordinates.
- **Right-Hand Multi-Asset Watchlist & Symbol Details** organized into collapsible **Crypto**, **Stocks & Futures**, and **Ratios** (`BTCUSDT / NVDA`) sections above the **Performance** matrix (`1W`–`1Y`), **Technicals** gauge, and **Seasonals** year-over-year overlay.

---

### Portfolio Benchmarks, Risk Metrics & Demo Mode

![VinnieView Portfolio Page with Multi-Benchmark Overlays and Risk Metrics](docs/portfolio-page.png)

The **Portfolio Page** provides a full CoinMarketCap-style holdings, benchmark, and risk analytics dashboard (shown above in `?demo=1` **Demo Mode** with sample in-memory data and the expanded **Macro Strip**):
- **Holdings Chart** (`24h`, `7d`, `30d`, `90d`, `All`) with a toggle between historical equity curve and asset allocation views.
- **Performance vs. Benchmarks** normalized `%` return chart with multi-select toggles for **`BTC`**, **`SPY`**, **`QQQ`**, and **`GLD`** plotted directly alongside your portfolio trajectory.
- **Risk & Return Strip** displaying **`Period Return`**, **`YTD Return`**, **`Alpha`**, **`Beta`**, **`Max Drawdown`**, and annualized **`Sharpe`** (`4.25%` fixed risk-free rate), paired with a dedicated primary **`Alpha/Beta vs`** selector (`BTC`, `SPY`, `QQQ`, `GLD`).
- **Summary Metric Cards & Expandable Transaction Ledger** showing **All-Time Profit** (split into unrealized and realized P&L), **Cost Basis**, **Best / Worst Performer**, multi-horizon asset returns (`1h`, `24h`, `7d`, `30d`), an inline collapsible `BUY` / `SELL` transaction drawer with fees, notes, edit/delete controls, **Privacy** masking, and **Export CSV** (Transactions ledger or Summary snapshot).

---

## 3. Key Features

### Macro Market-Context Strip
- **Compact Collapsible Strip:** Enabled by default on initial load and collapsible on demand from the Top Bar **Macro** button (persisting the toggle in `localStorage` under `vv_macro_strip_open` and respecting a saved `'false'` preference).
- **6 Cross-Asset Context Indicators:** Streams cached quotes and compact sparklines for **`BTC/USD`**, **`SPY`**, **`QQQ`**, **`GLD`**, **`DXY`** (`DX-Y.NYB`), and **`10Y Yield`** (`^TNX`) via `GET /api/macro/strip`, refreshing every 60 seconds with graceful partial fallbacks.
- **Accurate Macro Formatting & Click-to-Chart:** Displays 1-session `%` changes for risk assets/DXY and **`bps`** for 10Y Yield, and opens the corresponding chart directly when clicking chartable tickers (`BTC/USD`, `SPY`, `QQQ`, `GLD`).

### Charting & Technical Analysis (TradingView-Style)
- **Multi-Asset Coverage:** Stream and chart spot crypto pairs across **Binance**, **OKX**, **Kraken**, and **KuCoin**, on-chain **DEX** pools (**DexScreener** & **GeckoTerminal**), **Yahoo Finance** equities/ETFs, continuous futures (TradingView-style `ES1!`/`GC1!` mapped to `=F` contracts), and synthetic **Ratio Charts** (e.g., `BTCUSDT / NVDA`, `ETHUSDT / BTCUSDT`) across intraday (`1m`–`4h`) and higher timeframes (`1D`, `1W`, `1M`).
- **Compare Mode (% Performance Overlay):** Overlay one or more assets onto the active chart to compare relative percentage moves over the visible window, with one-click switching into a dedicated Ratio Chart.
- **Indicators & Study Controls:** Configurable EMA, SMA, Bollinger Bands, VWAP, Volume, RSI, and MACD overlays with customizable periods, colors, widths, and line styles.
- **Persistent Drawing Tools & Stickers:** Trendlines, rays, horizontal support/resistance levels, price channels, Fibonacci retracements, boxes, text notes, and **Microsoft Fluent 3D / GIPHY chart stickers** with TradingView-style corner resize handles, free/snapped rotation, flip/opacity controls, collision-free right Y-axis price pills, and undo/redo history synced per symbol.
- **Trade Execution Markers & Average Entry Line:** Automatically overlays a read-only dashed **Avg Entry** price line and directional `B`/`S` execution markers (with hover fill details for side, quantity, price, fee, and timestamp) from your existing portfolio holdings without writing to saved chart drawings. Toggles live in both **Settings** and the **Chart Legend**; USD-equivalent quote currencies (`USD`/`USDT`/`USDC`/`FDUSD`/`BUSD`/`DAI`) match together, while overlays stay hidden on `EUR`/other fiat mismatches, `RATIO:` pairs, non-exact continuous futures, and `% Compare Mode` (undated legacy holdings skip markers while retaining the Avg Entry line).
- **Customizable Display, Typography & PWA Installability:** Adjust ticker font size and watchlist/table row density (**Compact** / **Comfortable**) in **Settings**, or install VinnieView as a standalone Progressive Web App via the Top Bar / Settings **Install App** button (with iOS Safari Home Screen guide, standalone `manifest.json`, icons, subpath-safe asset paths, and automatic service worker registration outside static demo builds).
- **Live Feed Health & Performance:** Real-time quote ticks flow through an isolated external store (`quoteStore`) with memoized chart/watchlist surfaces, automatic WebSocket wake-up watchdogs, and a clickable Top Bar connection status dot (hidden in Demo Mode).
- **Sidebar Market Widgets:** Volume vs. 30-day average meter, multi-horizon **Performance** matrix, composite **Technicals** gauge, **Seasonals** year-over-year comparison, and **Gemini-powered Key Facts** for quick fundamental and catalyst context.

### Portfolio Benchmarks & Risk Metrics (CoinMarketCap-Style)
- **Real-Time Valuation & P&L:** Tracks total portfolio equity, 24h change, total cost basis, unrealized P&L, realized P&L from partial or full sells, and automatic **Best & Worst Performer** attribution.
- **Multi-Benchmark Overlays:** Replays historical position quantities and prices across `24h`, `7d`, `30d`, `90d`, and `All` ranges alongside normalized multi-select **`BTC`**, **`SPY`**, **`QQQ`**, and **`GLD`** benchmark curves (backward-compatible with `btcReturnPct` while failing soft per benchmark if an upstream feed is unavailable).
- **Risk & Return Analytics:** Computes **`Period Return`**, **`YTD Return`**, **`Alpha`** and **`Beta`** against your selected primary benchmark (`BTC`, `SPY`, `QQQ`, or `GLD`), **`Max Drawdown`**, and annualized **`Sharpe Ratio`** using a **`4.25%`** fixed risk-free rate.
- **Full Transaction Ledger:** Record backdated buys and sells with exact date/time, execution price, quantity, brokerage/exchange fees, and trade notes; editing or deleting any fill immediately recalculates position quantity, average cost basis, and realized/unrealized P&L.
- **CSV Export & Privacy Mode:** Export either a complete timestamped **Transactions CSV** ledger or a one-row-per-asset **Summary CSV** snapshot, and toggle **Privacy Mode** to mask dollar balances on screen.

### Alerts Engine
- **Static Price Alerts:** Create `Above`, `Below`, or `Crosses` triggers directly from the Alerts panel or by clicking levels on the chart, complete with quick percentage offset buttons and optional trade notes.
- **Dynamic EMA Alerts:** Track live moving-average conditions (`Crosses Above`, `Crosses Below`, or `Within %` proximity) across customizable EMA periods and timeframes (`candle close` or `live price`), evaluated in multi-symbol batches with live EMA distance previews and active/triggered history management.
- **Fail-Closed Alert Integrity & Spot-Check Safeguards:** Enforces strict symbol-to-quote matching across `ChartCanvas`, `quoteStore`, and alert evaluators, validates dynamic EMA live prices against loaded candle closes, and performs a fresh single-symbol REST spot check against the alert's authoritative exchange on `>10%` deviations from target or last valid price (or when server history is missing on client triggers)—covering venue-native ticker formats and Binance HTTP `451`/`403` fallbacks. Any mismatch or upstream error fails closed, blocks Telegram delivery, keeps the alert armed, preserves `lastValidPrice`, and applies a 30-second cooldown.

### Automated Reports & Telegram Integration
- **Instant Alert Forwarding:** Triggered static price and dynamic EMA alerts forward directly to your configured Telegram chat, alongside optional browser / Web Push notifications.
- **Scheduled Market Briefs:** Configure daily or weekly Telegram market digests (compact or detailed) with independent toggles for Portfolio P&L summary, top Watchlist Movers, Approaching Alerts (with customizable proximity threshold), and an optional Gemini AI Market Recap.
- **Gemini Key Facts:** On-demand AI-generated ticker snapshots for quick equity and crypto context inside the symbol details card.

### Built-in Security
- **Fail-Closed Single-Tenant Owner Allowlist:** Sensitive single-tenant routes (Telegram notifications, alert/brief synchronization, forced brief runs, and paid/AI endpoints) verify the caller's Firebase ID token and enforce an explicit owner match via `VINNIEVIEW_OWNER_EMAIL` or `VINNIEVIEW_OWNER_UID`, failing closed with `403 Forbidden` if unconfigured or mismatched.
- **Authenticated Paid & High-Fanout Endpoints:** Gemini Key Facts, GIPHY search, portfolio historical analytics, and batch EMA evaluation require a verified Firebase ID token, failing closed with `401 Unauthorized` when unauthenticated or when Firebase is unconfigured.
- **Tiered Rate Limiting:** In-memory per-IP and per-user rate limiting behind Cloud Run proxy headers protects AI, GIPHY, Telegram, and analytics endpoints while keeping standard quote and candlestick polling smooth.
- **Hardened Firestore Security Rules:** User workspaces, watchlists, per-symbol drawings, portfolio holdings, and alerts are strictly scoped to the authenticated owner's UID without wildcard catch-all collection access.
- **Header-First Cron Authentication:** Scheduled background endpoints authenticate via a high-entropy `CRON_SECRET` passed in request headers (`x-cron-secret` or `Authorization: Bearer`).

---

## 4. Demo Mode (`?demo=1` & `VITE_DEFAULT_DEMO_MODE=1`)

Append `?demo=1` to the application URL—click **Launch Demo** in the Top Bar on an unconfigured fresh clone—or build with `VITE_DEFAULT_DEMO_MODE=1` to explore VinnieView immediately with realistic client-side mock data:

- Opens on the **Chart view** by default (desktop and mobile) with the **Macro Market-Context Strip** enabled, and lets visitors switch freely to **Portfolio**, **Alerts**, **Compare**, or **Settings** during their session.
- Pre-populates sample crypto and equity holdings, multi-lot buy/sell transaction history with fees and notes, dated equity curves with `BTC`/`SPY`/`QQQ`/`GLD` benchmark overlays and risk/return metrics across all ranges, a simulated Macro Strip, deterministic multi-timeframe candles and symbol details, active and triggered price/EMA alerts, an inline Market Brief preview, annotated chart drawings (trendline + support/resistance), Fluent 3D chart stickers, a Compare Mode overlay, and sample ratio pairs.
- Keeps all workspace, portfolio, alert, and drawing state **strictly in client-side memory** — zero Firebase initialization, no Firestore reads or writes, no workspace/portfolio `localStorage` persistence (only the lightweight `vv_macro_strip_open` UI toggle state is saved in `localStorage`), and zero `/api/*` backend calls.
- Real authenticated behavior and Firestore security rules remain completely unaffected when Demo Mode is not active.

---

## 5. Architecture & Tech Stack

### Tech Stack
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, KLineCharts (financial charting), Recharts (portfolio & benchmark analytics), Lucide Icons
- **Backend & Hosting:** Node.js 22, Express (`server.ts` + modular `server/*` services), Google Cloud Run
- **Data & Auth:** Firebase Authentication (Google Sign-In) & Cloud Firestore
- **Integrations:** Google AI Studio / Gemini API (`@google/genai`), GIPHY API, Telegram Bot API, Web Push (VAPID)

### Modular Backend Architecture (`server/`)
`server.ts` acts as a thin Express route/middleware shell backed by focused, offline-testable service modules:

| Module | Responsibility |
| --- | --- |
| `server/marketData.ts` | Multi-venue quote, kline, search, and DEX data adapters with shared caching & venue fallbacks. |
| `server/ratio.ts` | Synthetic cross-asset ratio leg fetching, caching, and quote/kline alignment. |
| `server/portfolioAnalytics.ts` | Historical portfolio equity replay, live FX conversion, `BTC`/`SPY`/`QQQ`/`GLD` benchmark grids, and risk/return metrics (`Alpha`, `Beta`, `Max Drawdown`, `Sharpe`, `YTD`). |
| `server/macroStrip.ts` | Cached `GET /api/macro/strip` aggregator for `BTC/USD`, `SPY`, `QQQ`, `GLD`, `DXY`, and `10Y Yield` (`bps`) with sparklines and graceful partial fallbacks. |
| `server/marketBrief.ts` | Scheduled and on-demand Telegram Market Brief generator (portfolio summary, movers, approaching alerts, optional Gemini recap). |
| `server/tickerStats.ts` | Symbol market cap, 52w/performance stats, and on-demand Gemini Key Facts orchestration. |
| `server/alertsCron.ts` | Background static-price and dynamic-EMA alert evaluation runner and Telegram forwarding. |
| `server/spotChecks.ts` | Authoritative single-symbol REST spot verification and `>10%` outlier safeguards. |
| `server/firestoreRest.ts` | Lazy Firebase config loader (`VITE_FIREBASE_*` → `firebase-applet-config.json` → `null`), Firebase ID token verifier, and Firestore REST mirror helpers. |

---

## 6. Self-Hosting, Fresh Clone & Quick Start

### Fresh Clone / Local Preview (Zero Firebase Config Required)

`firebase-applet-config.json` is optional. On a fresh clone with no Firebase file or env vars, `npm run dev` and `npm run build` succeed cleanly out of the box:

```bash
npm install
npm run dev
```

- Open **`http://localhost:3000/`** to use the full local-only workspace (charts, watchlists, drawings, and Macro Strip saved in browser storage) with a subtle dismissible local-mode banner and a Top Bar **Launch Demo** button.
- Open **`http://localhost:3000/?demo=1`** to jump straight into interactive Demo Mode with pre-populated portfolio benchmarks, risk metrics, transactions, alerts, and annotated charts.

### Development, Build & Test Commands

```bash
npm run dev          # Start Express + Vite dev server on port 3000
npm run lint         # TypeScript type-check (tsc --noEmit)
npm run build        # Production client bundle (works with or without firebase-applet-config.json)
npm start            # Run production Express server (port 3000)

# Run full offline unit test suite (Firestore rules, client utils/services, and server modules)
npx tsx --test firestore.rules.test.ts src/utils/*.test.ts src/services/*.test.ts server/*.test.ts
```

### Firebase Configuration Precedence

Both the browser client (via a safe `virtual:firebase-config` Vite module) and the Express backend (`server/firestoreRest.ts`) resolve Firebase credentials lazily in the exact same order:

1. **`VITE_FIREBASE_*` environment variables** (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, plus optional `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_FIRESTORE_DATABASE_ID`) — takes precedence when all required fields are set.
2. **`firebase-applet-config.json`** on disk (optional fallback; copy `firebase-applet-config.example.json` if you prefer a JSON file).
3. **`null`** — cleanly disables Firebase Auth/Firestore initialization on the client (local/demo mode) and fails closed with **`401 Unauthorized`** on auth-protected backend routes.

### Environment Variables

Copy `.env.example` to `.env` for local development (or set these in your hosting secret manager):

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_FIREBASE_API_KEY` | Optional (Cloud Sync) | Public Firebase Web API key (overrides `firebase-applet-config.json` when paired with required `VITE_FIREBASE_*` vars). |
| `VITE_FIREBASE_AUTH_DOMAIN` | Optional (Cloud Sync) | Firebase Auth domain (e.g., `your-project.firebaseapp.com`). |
| `VITE_FIREBASE_PROJECT_ID` | Optional (Cloud Sync) | Firebase / GCP project ID (also used lazily by backend token verification). |
| `VITE_FIREBASE_APP_ID` | Optional (Cloud Sync) | Firebase Web App ID. |
| `VITE_FIREBASE_STORAGE_BUCKET` | Optional | Firebase Storage bucket (optional Web SDK field). |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Optional | Firebase Messaging sender ID (optional Web SDK field). |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Optional | Named Firestore database ID (defaults to `(default)` if omitted). |
| `GEMINI_API_KEY` | For AI features | Server-side Gemini API key for ticker Key Facts and Scheduled Market Brief AI recaps. |
| `VINNIEVIEW_OWNER_EMAIL` | Yes (or UID) | Case-insensitive Google account email allowed on single-tenant owner routes. |
| `VINNIEVIEW_OWNER_UID` | Alternative to email | Firebase Auth UID allowlist alternative or complement to `VINNIEVIEW_OWNER_EMAIL`. |
| `TELEGRAM_BOT_TOKEN` | Optional | Telegram Bot token from `@BotFather` for alert forwarding and market briefs. |
| `TELEGRAM_CHAT_ID` | Optional | Target Telegram chat or channel ID for notifications and scheduled digests. |
| `CRON_SECRET` | Optional (scheduler) | High-entropy shared secret (32+ random bytes recommended) for scheduled alert and brief runs. |
| `VINNIEVIEW_GIPHY_API_KEY` | Optional | Server-side GIPHY Developer API key powering the chart GIF & Sticker search tab. |
| `VITE_VAPID_PUBLIC_KEY` | Optional | Base64URL Web Push VAPID public key for background browser push notifications. |
| `VITE_DEFAULT_DEMO_MODE` | Optional (build-time) | Set to `1` to launch a static build directly into offline Demo Mode without `?demo=1` (hides Sign-In / Exit Demo controls and skips service worker registration). |
| `VINNIEVIEW_IGNORE_FIREBASE_JSON` | Optional (build-time) | Set to `1` during static demo builds to ignore any local `firebase-applet-config.json` on disk. |
| `VITE_BASE_PATH` | Optional (build-time) | Optional Vite `base` subpath (e.g., `/VinnieView/`) for static subpath hosting such as GitHub Pages; leaves normal root `/` builds unchanged when unset. |

> **Fail-Closed Security:** If neither `VINNIEVIEW_OWNER_EMAIL` nor `VINNIEVIEW_OWNER_UID` is configured, all single-tenant owner routes (Telegram notifications, alert/brief sync, and manual brief triggers) fail closed with **`403 Forbidden`** until an owner variable is set.

### Static Demo & GitHub Pages Deployment

VinnieView includes a standalone static demo deployment workflow at `.github/workflows/pages.yml` that builds and publishes the client-only Demo Mode bundle to GitHub Pages without affecting normal local or server builds:

- **Optional Build-Time Flags:** Leaving `VITE_DEFAULT_DEMO_MODE`, `VINNIEVIEW_IGNORE_FIREBASE_JSON`, and `VITE_BASE_PATH` unset preserves standard local/server behavior 100%. Setting them produces a self-contained static demo bundle:
  ```bash
  VINNIEVIEW_IGNORE_FIREBASE_JSON=1 VITE_DEFAULT_DEMO_MODE=1 VITE_BASE_PATH=/VinnieView/ npm run build
  ```
- **Subpath-Safe Assets & SPA Fallback:** `index.html` references static icons and `manifest.json` via `%BASE_URL%`, `public/manifest.json` uses relative `./` paths for icons/scope, client brand/PWA icons resolve against `import.meta.env.BASE_URL`, and the workflow copies `dist/index.html` to `dist/404.html` as a static SPA fallback.
- **GitHub Actions Workflow (`.github/workflows/pages.yml`):** Triggers on pushes to `main` and `workflow_dispatch` on Node `22`, runs `npm run lint` (`tsc --noEmit`), builds the static demo bundle with `VITE_BASE_PATH=/${{ github.event.repository.name }}/` and `dist/404.html`, and deploys via the official GitHub Pages actions (`actions/configure-pages@v5`, `actions/upload-pages-artifact@v3`, `actions/deploy-pages@v4`).
- **CI Install & Bundler Notes:** The workflow installs dependencies with `--legacy-peer-deps` (using `npm ci --legacy-peer-deps` when a `package-lock.json` is present, or `npm install --legacy-peer-deps` otherwise) to resolve the `vite@8.4.4` / `esbuild@^0.25.0` peer-dependency conflict on CI runners. `react-is` (`^19.0.1`) is also declared directly in `package.json` to match `react` (`^19.0.1`) so Recharts resolves cleanly under Vite 8 / Rolldown when installed with `--legacy-peer-deps`.

### Firebase & Server Deployment

1. **Connect Firebase:** Create a Firebase project with **Google Sign-In** and **Cloud Firestore** enabled, configure either the `VITE_FIREBASE_*` environment variables or `firebase-applet-config.json`, and deploy the included `firestore.rules` to lock all user collections to the authenticated owner.
2. **Build & Deploy:** Run `npm run build` and `npm start` (listening on port `3000`), or deploy the container/repo to a platform such as **Google Cloud Run** with the environment variables above configured as secrets.
3. **External Scheduler (Optional):** Point your external cron scheduler at your deployed instance and pass `CRON_SECRET` via the `x-cron-secret` request header (header-first auth is preferred over query parameters).

---

## Disclaimer

VinnieView is provided for personal and informational use only and does not constitute financial, investment, trading, or tax advice. Market prices, technical indicators, portfolio analytics, and AI-generated summaries may be delayed, incomplete, or inaccurate—always verify critical data independently before making financial decisions. Upstream market data feeds, exchange APIs, logos, stickers, and third-party services remain subject to their respective providers' terms of service and licenses.

## License

Released under the [Non-Commercial Distribution License (Internal Business Use Permitted)](./LICENSE).
