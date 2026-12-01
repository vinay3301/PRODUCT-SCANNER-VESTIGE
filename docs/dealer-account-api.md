# Dealer accounts and D1 cloud data synchronisation

This document describes the registered-dealer account API and D1 cloud data synchronisation. The frontend uses authenticated sessions to read and save each dealer's inventory, stock-in history, sales history, and cart state. Guest data remains local to the browser.

## Dealer data synchronisation

The Worker exposes authenticated `GET /data` and `POST /data` endpoints. The dealer ID is taken from the validated bearer session, never from a client-supplied ID. `GET /data` returns the current document and its version; `POST /data` accepts `{ expectedVersion, data }` and updates the row only when the expected version still matches. A stale write returns HTTP `409` rather than overwriting another browser's newer data. The Worker limits data payloads to 900,000 bytes.

The JSON document includes `businessData` (inventory, stock-in history, stock-clear history and sales), `activeCart` (both Stocking and Selling drafts), and `savedCarts`.

On login, the frontend loads cloud data before showing the business app. If cloud data is empty, it uploads existing dealer data from that browser. If cloud data already exists and local data differs, it preserves the local copy and pauses sync rather than silently replacing either version. Local changes are saved first and queued for cloud sync; a pending recovery snapshot is retained in local storage. Logout attempts to flush pending changes.

**First-device migration:** after this version is deployed, the first login should be from the browser that contains the dealer's existing stock and sales records. Wait for the initial upload before signing in on a new/empty browser. Do not clear browser data if a local-versus-cloud conflict or sync warning appears; export a backup and preserve both copies for review.

Guest mode and theme preferences remain browser-local. JSON backup export/import remains available and should continue to be used as an independent recovery method.

## Before deploying

In Cloudflare Dashboard, open **Workers & Pages → vestige-products-api → Settings → Variables and Secrets**. Add a **secret** named `PIN_LOOKUP_SECRET` with at least 32 random characters. Keep it private; do not put it in GitHub, source files, or chat. Use a cryptographically random value (for example, generate one with a trusted password manager). The Worker returns HTTP 503 for account requests until this secret and the D1 binding `DB` are configured.

The Worker must be deployed with `wrangler.api.jsonc` so the `DB` D1 binding is available. This PR does not deploy the Worker or change its production configuration.

## Endpoints

All account requests use `https://vestige-products-api.vinaykinnera3301.workers.dev`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register` | Create account with `name`, `pin`, and `confirmPin` |
| POST | `/auth/login` | Verify PIN and create a session |
| GET | `/auth/session` | Validate the bearer session token |
| POST | `/auth/logout` | Revoke the bearer session token |

Registration JSON:

```json
{ "name": "Dealer name", "pin": "1234", "confirmPin": "1234" }
```

Login JSON:

```json
{ "pin": "1234" }
```

Successful login returns a random bearer token and expiry timestamp. The client must keep the token private and send it as `Authorization: Bearer <token>` for session validation and logout. Only a SHA-256 hash of the token is stored in D1. Registration intentionally does not log the user in.

## Security behaviour

- PIN lookup uses HMAC-SHA-256 with the server-only `PIN_LOOKUP_SECRET`; PIN verification uses PBKDF2-HMAC-SHA-256 with a per-account random salt and 100,000 iterations.
- PINs and session tokens are never stored in plaintext.
- A PIN must be exactly four decimal digits. Duplicate PINs return `PIN already taken. Try another one.`.
- Three failed attempts from the same Cloudflare-observed client IP within the 24-hour attempt window lock further login attempts from that IP for 24 hours. The IP itself is not stored; only an HMAC-derived identifier is stored.
- Successful login clears that client's failed-attempt record.
- Sessions expire after 30 days and can be revoked by logout.
- Account responses are marked `Cache-Control: no-store`.
- CORS permits the production GitHub Pages origin only.

## Deliberate scope limits

Automatic merging of simultaneous changes, account recovery, and cross-account data transfer are not currently provided. If a version conflict occurs, syncing pauses and the local recovery copy is retained. The app does not merge transaction histories automatically.
