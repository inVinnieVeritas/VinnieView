# VinnieView Firestore Security Specification

## 1. Data Invariants
1. **Strict Owner Isolation**: A user may only read or write `/users/{userId}`, `/users/{userId}/symbolDrawings/{symbolKey}`, and `/users/{userId}/portfolio/holdings` when authenticated with a verified email (`request.auth.token.email_verified == true`) and `request.auth.uid == userId`.
2. **Master Gate**: Every single-document operation on subcollections (`/users/{userId}/symbolDrawings/{symbolKey}` and `/users/{userId}/portfolio/{docId}`) verifies that the parent `/users/{userId}` document exists (or exists after the atomic batch via `existsAfter`) and belongs to `request.auth.uid`.
3. **Immutable Ownership & Creation Time**: `ownerId` and `createdAt` can never be mutated after document creation.
4. **Server Temporal Integrity**: `createdAt == request.time` on creation and `updatedAt == request.time` on creation and update.
5. **Strict Schema & Bounds**: Unknown shadow fields are rejected via `hasAll` / `hasOnly` and action-based `affectedKeys().hasOnly()`. All strings, numbers, arrays, and IDs enforce explicit `.size()`, range, and regex bounds.
6. **Zero PII in Firestore**: No email addresses, phone numbers, or personal profile fields are persisted in Firestore documents.
7. **Portfolio Document Confinement**: Under `/users/{userId}/portfolio/{docId}`, only the singleton document `docId == 'holdings'` is allowed; `list` is explicitly denied.

## 2. The "Dirty Dozen+" Adversarial Payloads
1. **Unauthenticated Read**: `get /users/userA` or `get /users/userA/portfolio/holdings` with `auth == null` -> `PERMISSION_DENIED`.
2. **Cross-Tenant Read**: `get /users/userA/portfolio/holdings` as `userB` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: `create /users/userA` or `create /users/userA/portfolio/holdings` as `userA` with `email_verified: false` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: `create /users/userA/portfolio/holdings` as `userA` with `{ ownerId: "userB", ... }` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: `create /users/userA/portfolio/holdings` with extra key `isAdmin: true` or extra key inside a holding item -> `PERMISSION_DENIED`.
6. **ID Poisoning**: `create /users/userA/symbolDrawings/<200-char-invalid-id>` or `create /users/userA/portfolio/arbitraryDoc` -> `PERMISSION_DENIED`.
7. **Orphaned Subcollection Create**: `create /users/userA/portfolio/holdings` when parent `/users/userA` does not exist -> `PERMISSION_DENIED`.
8. **Invalid Interval or Price Scale Value**: `update /users/userA` with `activeInterval: "99m"` or `display.priceScale: "bogus"` -> `PERMISSION_DENIED`.
9. **Watchlist or Portfolio Array Overflow**: `update /users/userA` with `watchlist` length `201`, or `update /users/userA/portfolio/holdings` with `holdings` length `201` -> `PERMISSION_DENIED`.
10. **Immutable Field Tampering**: `update /users/userA/portfolio/holdings` changing `ownerId` or `createdAt` -> `PERMISSION_DENIED`.
11. **Client-Forged Timestamp**: `update /users/userA/portfolio/holdings` with `updatedAt` != `request.time` -> `PERMISSION_DENIED`.
12. **Blanket List Scraping**: `list /users` or `list /users/userA/portfolio` as any authenticated user -> `PERMISSION_DENIED`; `list /users/userA/symbolDrawings` as `userB` -> `PERMISSION_DENIED`.
13. **Drawing Payload Abuse**: Persisting temporary `measureTool` overlays or an `emojiMarker` with shadow keys / oversized symbol / invalid `fontSize` in `extendData` -> `PERMISSION_DENIED`.
14. **Portfolio Value Poisoning**: Writing a holding with `quantity <= 0`, `avgBuyPrice < 0`, invalid `assetType` (not `'crypto'` or `'stock'`), invalid `currency`, or oversized `notes > 200` chars -> `PERMISSION_DENIED`.
15. **Malformed OKX or DEX Symbol Injection**: Writing `activeSymbol`, `watchlist`, `symbolDrawings.symbol`, or `holdings[].symbol` with malformed OKX pair (`OKX:LIT-BTC`, `OKX:../../bad`) or invalid DEX pool format -> `PERMISSION_DENIED`.
16. **Indicator / Watermark / Overlay Schema Poisoning**: Writing `indicators.vwap` with non-boolean `enabled` or ghost keys, `display.showWatermark` as a non-boolean string, an arbitrary unapproved drawing `name` outside the explicit allowlist (which includes `rayLine`, `infoLine`, `crossline`, `priceChannelLine`, `brush`), an invalid `styles.lineStyle` outside `['solid', 'dashed', 'dotted']`, or overflowing `points` (`>200` for `brush`, `>10` for all other overlays) -> `PERMISSION_DENIED`.
