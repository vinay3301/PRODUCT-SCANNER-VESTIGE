# Dealer accounts and D1 cloud data synchronisation

This guide describes the registered-dealer account API and the shared business-data storage used by Product Scanner Vestige.

The frontend is served from:

`https://vinay3301.github.io/PRODUCT-SCANNER-VESTIGE/`

The product catalogue and dealer API are served by:

`https://vestige-products-api.vinaykinnera3301.workers.dev`

## Account and data endpoints

All dealer data endpoints require a valid bearer session token returned by `POST /auth/login`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register` | Create an account using a name and matching four-digit PIN |
| POST | `/auth/login` | Verify the PIN and create a session |
| GET | `/auth/session` | Validate the current session |
| POST | `/auth/logout` | Revoke the current session |
| GET | `/data` | Read the authenticated dealer's saved business data and version |
| POST | `/data` | Save the authenticated dealer's business data using a version check |
| GET | `/` | Read the public product catalogue |

Registration JSON:

```json
{ "name": "Dealer name", "pin": "1234", "confirmPin": "1234" }
```

Login JSON:

```json
{ "pin": "1234" }
```

Successful login returns a random bearer token, expiry timestamp, and dealer profile. The client sends the token in the `Authorization: Bearer <token>` header. Only a SHA-256 hash of the session token is stored in D1.

## Dealer data format and version checks

The `dealer_data` table stores one JSON document per dealer. The Worker obtains the dealer ID from the authenticated session; the client cannot choose another dealer's ID.

The data document contains:

- `businessData`: current inventory, stock-in history, stock-clear history, and sales history.
- `activeCart`: the active cart, both Stocking and Selling cart drafts, and their cart names.
- `savedCarts`: saved cart records.

A successful `GET /data` returns `exists`, `version`, and `data`. If the dealer has not saved cloud data yet, it returns `exists: false`, `version: 0`, and `data: null`.

A save request uses this shape:

```json
{
  "expectedVersion": 0,
  "data": {
    "businessData": {
      "schemaVersion": 1,
      "inventory": {},
      "stockIns": [],
      "stockClears": [],
      "sales": []
    },
    "activeCart": {
      "cartName": "",
      "cart": [],
      "cartMode": "selling",
      "carts": {
        "stocking": { "cart": [], "cartName": "" },
        "selling": { "cart": [], "cartName": "" }
      }
    },
    "savedCarts": []
  }
}
```

The example is an empty document for illustration; the frontend sends the dealer's actual records. The first save uses version `0`. Each accepted update increments the stored version. If another browser has already saved a newer version, the Worker returns HTTP `409` and does not overwrite that newer record. Data payloads are limited to 900,000 bytes.

## Frontend synchronisation behaviour

For a registered dealer:

1. After session validation, the app reads that dealer's cloud record before initializing the business screens.
2. If cloud data exists and this browser has no local dealer records, the cloud data is copied into this browser's local cache.
3. If cloud data does not exist, existing local dealer records in this browser are uploaded as the initial cloud copy.
4. If cloud data and existing local records differ, the app preserves the local records and pauses synchronisation rather than silently replacing either copy.
5. Business-data and cart changes are saved locally first, then queued for cloud synchronisation.
6. A pending-sync snapshot is kept in browser storage so an interrupted request can be recovered on the next login.
7. Logout attempts to flush queued changes before revoking the session.

Guest mode remains browser-local and is not uploaded to D1. Theme and other presentation preferences also remain local to each browser.

## Important first-login procedure

If stock or sales records already exist in one browser, sign in there first after the cloud-sync version is deployed. Allow the first login to upload those records before signing in on a new or empty browser.

When a new browser signs in after the first upload, it should download the dealer's cloud records. If the app reports that no cloud records exist yet, do not start entering stock or sales in that empty browser until the browser containing the original records has signed in and completed the initial upload.

If a local-versus-cloud conflict warning appears:

- Do not clear browser data or uninstall/clear site storage.
- Export a JSON backup from the browser containing the records you need to preserve.
- Keep the other browser's data intact as well.
- Do not continue editing from both browsers until the conflicting copies have been reviewed.

The app deliberately does not merge conflicting transaction histories automatically.

## Backups

Cloud synchronisation is not a replacement for backups. Use **Export backup** regularly and keep the JSON file somewhere separate from the device. Importing a backup replaces the current business data and queues the imported data for cloud synchronisation when signed in.

Treat backup files as private business information.

## Cloudflare configuration

The API Worker must use `wrangler.api.jsonc`, not the frontend `wrangler.jsonc`. The API configuration binds D1 as `DB` and points to the existing `vestige-dealer-data` database.

Required Worker configuration:

- D1 binding: `DB` → `vestige-dealer-data`
- Secret: `PIN_LOOKUP_SECRET`, at least 32 random characters

Keep `PIN_LOOKUP_SECRET` private. Never commit it to GitHub or share it in chat.

The D1 schema is defined in `migrations/0001_create_dealer_accounts.sql` and creates the `dealers`, `dealer_data`, `dealer_sessions`, and `login_attempts` tables.

Validate the API Worker configuration without deploying:

```sh
npx wrangler@4 deploy --config wrangler.api.jsonc --dry-run
```

Deploy the API Worker only when a Worker source change needs to be published and Cloudflare is not already deploying it from the connected Git repository:

```sh
npx wrangler@4 deploy --config wrangler.api.jsonc
```

Do not deploy the frontend configuration as the product API Worker, or the API configuration as the frontend Worker.

## Security behaviour

- PIN lookup uses HMAC-SHA-256 with the server-only `PIN_LOOKUP_SECRET`.
- PIN verification uses PBKDF2-HMAC-SHA-256 with a per-account random salt and 100,000 iterations, the supported Cloudflare Workers WebCrypto limit.
- PINs and session tokens are never stored in plaintext.
- A PIN must be exactly four decimal digits. Duplicate PINs are rejected.
- Three failed attempts from the same Cloudflare-observed client IP within the 24-hour attempt window lock further attempts from that IP for 24 hours. The IP itself is not stored; only an HMAC-derived identifier is stored.
- Sessions expire after 30 days and can be revoked by logout.
- Account and dealer-data responses use `Cache-Control: no-store`.
- CORS permits the production GitHub Pages origin only.

Account recovery and automatic conflict merging are not currently provided.
