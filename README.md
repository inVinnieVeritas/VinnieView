# VinnieView

**A private, single-tenant market command center combining TradingView-style multi-asset charting with CoinMarketCap-style portfolio tracking, real-time alerts, and automated Telegram market briefs.**

Built with React, TypeScript, Express, Firebase (Auth & Firestore), Google AI Studio (Gemini API), and Google Cloud Run.

---

## 1. Overview & Concept

Most active investors juggle separate tabs for technical charting, cross-asset watchlists, portfolio P&L ledgers, and price alerts. **VinnieView** unifies those workflows into one fast, dark-themed personal workspace:

- **TradingView-style Technical Charting** — Multi-timeframe candlesticks across crypto, equities, futures, and custom ratio pairs, paired with persistent drawing tools, moving-average overlays, % performance comparison mode, and side-panel market analytics.
- **CoinMarketCap-style Portfolio & Trade Ledger** — Real-time holdings valuation, unrealized and realized P&L, transaction-weighted equity curves, BTC benchmark comparison, and an inline per-asset buy/sell transaction history with fees, notes, and CSV export.
- **Automated Alerts & Market Briefs** — Static price levels and dynamic moving-average (EMA) alerts backed by Telegram forwarding and scheduled market digest reports, all locked down behind single-tenant owner authentication.

---

## 2. Screenshots

### Charts Page

![VinnieView Charts Page](docs/charts-page.png)

The **Charts Page** centers on an interactive multi-asset candlestick canvas (`BTCUSDT` 1D shown above) with:
- **Compare Mode Overlay** plotting relative % performance (`ETHUSDT`) directly alongside the active chart with quick toggle controls.
- **Technical Overlays & Volume** including configurable EMA ribbons (`EMA 20`, `50`, `200`) and volume histogram.
- **Persistent Drawings & Fluent 3D Annotations** featuring custom trendlines, dashed horizontal support/resistance levels, and resizable/rotatable Microsoft Fluent 3D chart stickers anchored to `(timestamp, price)` coordinates.
- **Right-Hand Multi-Asset Watchlist** organized into collapsible **Crypto**, **Stocks & Futures**, and **Ratios** (such as `BTCUSDT / NVDA`) sections with color-coded flags and quick search.
- **Symbol Details Analytics** beneath the watchlist: a multi-window **Performance** matrix (`1W`, `1M`, `3M`, `6M`, `YTD`, `1Y`), a **Technicals** oscillator/moving-average summary gauge, and a multi-year **Seasonals** overlay.

---

### Portfolio Page

![VinnieView Portfolio Page](docs/portfolio-page.png)

The **Portfolio Page** provides a full CoinMarketCap-style holdings and P&L dashboard (shown above in `?demo=1` mode with sample in-memory data):
- **Holdings Equity Curve** (`24h`, `7d`, `30d`, `90d`, `All`) with a toggle between historical value and asset allocation views.
- **Performance vs. BTC** normalized % return chart benchmarking your portfolio trajectory directly against Bitcoin.
- **Summary Metric Cards** displaying **All-Time Profit** (split into unrealized and realized P&L), **Cost Basis**, and **Best / Worst Performer** highlights.
- **Holdings Table & Expandable Transaction History Drawer** showing per-asset price, multi-horizon changes (`1h`, `24h`, `7d`, `30d`), position value, average buy price, P&L, and an inline collapsible ledger of individual `BUY` / `SELL` fills with timestamps, execution prices, totals, fees, notes, inline edit/delete controls, Privacy masking, and **Export CSV** (Transactions ledger or Summary snapshot).

---

## 3. Key Features

### Charting & Technical Analysis (TradingView-Style)
- **Multi-Asset Coverage:** Stream and chart spot crypto pairs, equities, ETFs, futures, DEX pairs, and synthetic **Ratio Charts** (e.g., `BTCUSDT / NVDA`, `ETHUSDT / BTCUSDT`) across intraday (`1m`–`4h`) and higher timeframes (`1D`, `1W`, `1M`).
- **Compare Mode (% Performance Overlay):** Overlay one or more assets onto the active chart to compare relative percentage moves over the visible window, with one-click switching into a dedicated Ratio Chart.
- **Indicators & Study Controls:** Configurable EMA, SMA, Bollinger Bands, VWAP, Volume, RSI, and MACD overlays with customizable periods, colors, widths, and line styles.
- **Persistent Drawing Tools & Stickers:** Trendlines, rays, horizontal support/resistance levels, price channels, Fibonacci retracements, boxes, text notes, and **Microsoft Fluent 3D / GIPHY chart stickers** with TradingView-style corner resize handles, free/snapped rotation, flip/opacity controls, and undo/redo history synced per symbol.
- **Trade Execution Markers & Average Entry Line:** Automatically overlays a read-only dashed **Avg Entry** price line and directional `B`/`S` execution markers (with hover fill details for side, quantity, price, fee, and timestamp) from your existing portfolio holdings without writing to saved chart drawings. Toggles live in both **Settings** and the **Chart Legend**; USD-equivalent quote currencies (`USD`/`USDT`/`USDC`/`FDUSD`/`BUSD`/`DAI`) match together, while overlays stay hidden on `EUR`/other fiat mismatches, `RATIO:` pairs, non-exact continuous futures, and `% Compare Mode` (undated legacy holdings skip markers while retaining the Avg Entry line).
- **Live Feed Health & Performance:** Real-time quote ticks flow through an isolated external store (`quoteStore`) with memoized chart/watchlist surfaces, automatic WebSocket wake-up watchdogs, and a clickable Top Bar connection status dot (hidden in Demo Mode).
- **Sidebar Market Widgets:** Volume vs. 30-day average meter, multi-horizon **Performance** matrix, composite **Technicals** gauge, **Seasonals** year-over-year comparison, and **Gemini-powered Key Facts** for quick fundamental and catalyst context.

### Portfolio & Transaction Tracking (CoinMarketCap-Style)
- **Real-Time Valuation & P&L:** Tracks total portfolio equity, 24h change, total cost basis, unrealized P&L, realized P&L from partial or full sells, and automatic **Best & Worst Performer** attribution.
- **Equity Curve & BTC Benchmark:** Replays historical position quantities and prices across `24h`, `7d`, `30d`, `90d`, and `All` ranges alongside a normalized **Performance vs. BTC** comparison curve.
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
- **Authenticated Paid & High-Fanout Endpoints:** Gemini Key Facts, GIPHY search, portfolio historical analytics, and batch EMA evaluation require a verified Firebase ID token, with clean sign-in prompts on the client when logged out.
- **Tiered Rate Limiting:** In-memory per-IP and per-user rate limiting behind Cloud Run proxy headers protects AI, GIPHY, Telegram, and analytics endpoints while keeping standard quote and candlestick polling smooth.
- **Hardened Firestore Security Rules:** User workspaces, watchlists, per-symbol drawings, portfolio holdings, and alerts are strictly scoped to the authenticated owner's UID without wildcard catch-all collection access.
- **Header-First Cron Authentication:** Scheduled background endpoints authenticate via a high-entropy `CRON_SECRET` passed in request headers (`x-cron-secret` or `Authorization: Bearer`).

---

## 4. Demo Mode (`?demo=1`)

Append `?demo=1` to the application URL to explore VinnieView immediately with realistic client-side mock data:

- Pre-populates sample crypto and equity holdings, multi-lot buy/sell transaction history with fees and notes, a local dated equity curve across all ranges, active and triggered price/EMA alerts, an inline Market Brief preview, annotated chart drawings (trendline + support/resistance), Fluent 3D chart stickers, a Compare Mode overlay, and sample ratio pairs.
- Runs **strictly in client-side memory** — no Firestore reads or writes, no `localStorage` persistence, and no calls to paid, analytics, alert, or GIPHY backend endpoints.
- Real authenticated behavior and Firestore security rules remain completely unaffected when `?demo=1` is not present.

---

## 5. Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, KLineCharts (financial charting), Recharts (portfolio analytics), Lucide Icons
- **Backend & Hosting:** Node.js 22, Express (`server.ts`), Google Cloud Run
- **Data & Auth:** Firebase Authentication (Google Sign-In) & Cloud Firestore
- **Integrations:** Google AI Studio / Gemini API (`@google/genai`), GIPHY API, Telegram Bot API, Web Push (VAPID)

---

## 6. Self-Hosting & Quick Start

### Local Preview (No Firebase Required)

```bash
npm install
cp firebase-applet-config.example.json firebase-applet-config.json
npm run dev
```

Open `http://localhost:3000/?demo=1` to preview the full interface with in-memory mock portfolio holdings, transaction history, alerts, and annotated charts without configuring Firebase or backend secrets.

### Environment Variables

Copy `.env.example` to `.env` for local development (or set these in your hosting secret manager):

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | For AI features | Server-side Gemini API key for ticker Key Facts and Scheduled Market Brief AI recaps. |
| `VINNIEVIEW_OWNER_EMAIL` | Yes (or UID) | Case-insensitive Google account email allowed on single-tenant owner routes. |
| `VINNIEVIEW_OWNER_UID` | Alternative to email | Firebase Auth UID allowlist alternative or complement to `VINNIEVIEW_OWNER_EMAIL`. |
| `TELEGRAM_BOT_TOKEN` | Optional | Telegram Bot token from `@BotFather` for alert forwarding and market briefs. |
| `TELEGRAM_CHAT_ID` | Optional | Target Telegram chat or channel ID for notifications and scheduled digests. |
| `CRON_SECRET` | Optional (scheduler) | High-entropy shared secret (32+ random bytes recommended) for scheduled alert and brief runs. |
| `VINNIEVIEW_GIPHY_API_KEY` | Optional | Server-side GIPHY Developer API key powering the chart GIF & Sticker search tab. |
| `VITE_VAPID_PUBLIC_KEY` | Optional | Base64URL Web Push VAPID public key for background browser push notifications. |

> **Fail-Closed Security:** If neither `VINNIEVIEW_OWNER_EMAIL` nor `VINNIEVIEW_OWNER_UID` is configured, all single-tenant owner routes (Telegram notifications, alert/brief sync, and manual brief triggers) fail closed with **`403 Forbidden`** until an owner variable is set.

### Firebase & Deployment

1. **Connect Firebase:** Create a Firebase project with **Google Sign-In** and **Cloud Firestore** enabled, copy `firebase-applet-config.example.json` to `firebase-applet-config.json` with your project's public Web SDK config, and deploy the included `firestore.rules` to lock all user collections to the authenticated owner.
2. **Build & Deploy:** Run `npm run build` and `npm start` (listening on port `3000`), or deploy the container/repo to a platform such as **Google Cloud Run** with the environment variables above configured as secrets.
3. **External Scheduler (Optional):** Point your external cron scheduler at your deployed instance and pass `CRON_SECRET` via the `x-cron-secret` request header (header-first auth is preferred over query parameters).

---

## Disclaimer

VinnieView is provided for personal and informational use only and does not constitute financial, investment, trading, or tax advice. Market prices, technical indicators, portfolio analytics, and AI-generated summaries may be delayed, incomplete, or inaccurate—always verify critical data independently before making financial decisions. Upstream market data feeds, exchange APIs, logos, stickers, and third-party services remain subject to their respective providers' terms of service and licenses.

## License

Released under the [MIT License](./LICENSE).

