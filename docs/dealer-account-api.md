# Dealer account API (first backend phase)

This document describes the account endpoints added to `worker.js`. The `index.html` frontend now calls these endpoints for account creation, PIN login, session validation, and logout. Dealer stock and sales data still remains in browser-local storage for this phase; it is namespaced by dealer on each browser and is not yet synchronized through D1.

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

- PIN lookup uses HMAC-SHA-256 with the server-only `PIN_LOOKUP_SECRET`; PIN verification uses PBKDF2-HMAC-SHA-256 with a per-account random salt and 210,000 iterations.
- PINs and session tokens are never stored in plaintext.
- A PIN must be exactly four decimal digits. Duplicate PINs return `PIN already taken. Try another one.`.
- Three failed attempts from the same Cloudflare-observed client IP within the 24-hour attempt window lock further login attempts from that IP for 24 hours. The IP itself is not stored; only an HMAC-derived identifier is stored.
- Successful login clears that client's failed-attempt record.
- Sessions expire after 30 days and can be revoked by logout.
- Account responses are marked `Cache-Control: no-store`.
- CORS permits the production GitHub Pages origin only.

## Deliberate scope limits

This phase does **not** include dealer data read/write/sync endpoints, frontend login screens, guest-mode integration, local-data migration, account recovery, or conflict resolution. Existing stock and sales data remains in browser localStorage. Those are separate phases and must be added before registered accounts can sync data between browsers.
