// Cloudflare Worker: public Vestige product catalogue plus dealer account API.
// The GET / catalogue contract is intentionally preserved for the existing scanner.

const CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQqxE08q7N5Wjv51m_mmoPusiqbdWXYvAMuuEUNh-M-0CCNkkQBU5a6tkyqAXCZ4aYhZn1IRWuiD7sG/pub?gid=1169149957&single=true&output=csv";
const ALLOWED_ORIGINS = new Set([
  "https://vinay3301.github.io"
]);
const PIN_HASH_ITERATIONS = 100000;
const LOGIN_WINDOW_MS = 24 * 60 * 60 * 1000;
const LOCKOUT_MS = 24 * 60 * 60 * 1000;
const SESSION_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_AUTH_BODY_BYTES = 8192;
const MAX_DATA_BODY_BYTES = 900000;

function parseCSV(input) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else {
      if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(field); field = ""; }
      else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ""; }
      else if (ch !== '\r') field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function corsHeaders(request, publicCatalogue = false) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  const origin = request.headers.get("Origin");
  if (publicCatalogue) {
    headers["Access-Control-Allow-Origin"] = "*";
  } else if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function json(request, data, status = 200, options = {}) {
  const headers = {
    ...corsHeaders(request, Boolean(options.publicCatalogue)),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": options.noStore ? "no-store" : "public, max-age=30"
  };
  if (options.retryAfter) headers["Retry-After"] = String(options.retryAfter);
  return new Response(JSON.stringify(data), { status, headers });
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes) {
  let binary = "";
  for (const value of new Uint8Array(bytes)) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function getSecret(env) {
  const secret = String(env.PIN_LOOKUP_SECRET || "");
  if (new TextEncoder().encode(secret).length < 32) {
    throw new Error("PIN_LOOKUP_SECRET is not configured. Set a random secret of at least 32 characters.");
  }
  return secret;
}

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

async function sha256Hex(value) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function derivePinHash(pin, salt, secret) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pin + ":" + secret),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    salt,
    iterations: PIN_HASH_ITERATIONS,
    hash: "SHA-256"
  }, material, 256);
  return base64Url(derived);
}

function equalStrings(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

function isValidPin(pin) {
  return typeof pin === "string" && /^\d{4}$/.test(pin);
}

async function readJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_AUTH_BODY_BYTES) throw new Error("Request body is too large.");
  const type = request.headers.get("Content-Type") || "";
  if (!type.toLowerCase().includes("application/json")) throw new Error("Content-Type must be application/json.");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_AUTH_BODY_BYTES) throw new Error("Request body is too large.");
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new Error("Request body must be valid JSON.");
  }
}

function requireDatabase(env) {
  if (!env.DB || typeof env.DB.prepare !== "function") {
    throw new Error("D1 database binding DB is unavailable.");
  }
}

function clientIp(request) {
  // Cloudflare supplies this header at the edge. Only its HMAC is stored in D1.
  return request.headers.get("CF-Connecting-IP") || "unknown-client";
}

async function getLoginAttempt(env, attemptKeyHash) {
  return env.DB.prepare(
    "SELECT failed_attempts, window_started_at, locked_until FROM login_attempts WHERE attempt_key_hash = ?"
  ).bind(attemptKeyHash).first();
}

async function recordFailedAttempt(env, attemptKeyHash, now) {
  await env.DB.prepare(`
    INSERT INTO login_attempts (
      attempt_key_hash, failed_attempts, window_started_at, locked_until, updated_at
    ) VALUES (?, 1, ?, NULL, ?)
    ON CONFLICT(attempt_key_hash) DO UPDATE SET
      failed_attempts = CASE
        WHEN login_attempts.window_started_at <= ? THEN 1
        ELSE login_attempts.failed_attempts + 1
      END,
      window_started_at = CASE
        WHEN login_attempts.window_started_at <= ? THEN excluded.window_started_at
        ELSE login_attempts.window_started_at
      END,
      locked_until = CASE
        WHEN (CASE
          WHEN login_attempts.window_started_at <= ? THEN 1
          ELSE login_attempts.failed_attempts + 1
        END) >= 3 THEN ?
        ELSE NULL
      END,
      updated_at = excluded.updated_at
  `).bind(
    attemptKeyHash, now, now,
    now - LOGIN_WINDOW_MS,
    now - LOGIN_WINDOW_MS,
    now - LOGIN_WINDOW_MS,
    now + LOCKOUT_MS
  ).run();
  return getLoginAttempt(env, attemptKeyHash);
}

function bearerToken(request) {
  const value = request.headers.get("Authorization") || "";
  const match = /^Bearer\s+([A-Za-z0-9_-]{40,})$/i.exec(value);
  return match ? match[1] : "";
}


async function getAuthenticatedDealer(request, env, refreshIdleExpiry = false) {
  const token = bearerToken(request);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  if (refreshIdleExpiry) {
    const refreshed = await env.DB.prepare(`
      UPDATE dealer_sessions
      SET expires_at = ?
      WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?
        AND EXISTS (
          SELECT 1 FROM dealers d
          WHERE d.id = dealer_sessions.dealer_id AND d.is_active = 1
        )
    `).bind(now + SESSION_IDLE_TIMEOUT_MS, tokenHash, now).run();
    if (Number(refreshed.meta?.changes || 0) !== 1) return null;
  }
  return env.DB.prepare(`
    SELECT d.id AS dealer_id, d.name
    FROM dealer_sessions s
    INNER JOIN dealers d ON d.id = s.dealer_id
    WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND d.is_active = 1
    LIMIT 1
  `).bind(tokenHash, now).first();
}

async function readDealerDataJson(request) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > MAX_DATA_BODY_BYTES) throw new Error("Dealer data is too large to sync.");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_DATA_BODY_BYTES) throw new Error("Dealer data is too large to sync.");
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new Error("Dealer data must be valid JSON.");
  }
}

function validDealerDataPayload(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const business = data.businessData;
  const active = data.activeCart;
  return Boolean(
    business && typeof business === "object" && business.schemaVersion === 1 &&
    business.inventory && typeof business.inventory === "object" && !Array.isArray(business.inventory) &&
    Array.isArray(business.stockIns) && Array.isArray(business.sales) &&
    active && typeof active === "object" && Array.isArray(active.cart) &&
    Array.isArray(data.savedCarts)
  );
}

async function getDealerData(request, env) {
  requireDatabase(env);
  const dealer = await getAuthenticatedDealer(request, env);
  if (!dealer) return json(request, { success: false, error: "Session expired. Please log in again." }, 401, { noStore: true });
  const row = await env.DB.prepare(
    "SELECT data_json, version, updated_at FROM dealer_data WHERE dealer_id = ? LIMIT 1"
  ).bind(dealer.dealer_id).first();
  if (!row) return json(request, { success: true, exists: false, version: 0, data: null }, 200, { noStore: true });
  let data;
  try { data = JSON.parse(row.data_json); }
  catch { throw new Error("Saved dealer data is unreadable. Contact support before making changes."); }
  return json(request, { success: true, exists: true, version: Number(row.version), updatedAt: Number(row.updated_at), data }, 200, { noStore: true });
}

async function saveDealerData(request, env) {
  requireDatabase(env);
  const dealer = await getAuthenticatedDealer(request, env);
  if (!dealer) return json(request, { success: false, error: "Session expired. Please log in again." }, 401, { noStore: true });
  const body = await readDealerDataJson(request);
  const expectedVersion = body.expectedVersion;
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || !validDealerDataPayload(body.data)) {
    return json(request, { success: false, error: "Dealer data format is invalid." }, 400, { noStore: true });
  }
  const dataJson = JSON.stringify(body.data);
  if (new TextEncoder().encode(dataJson).length > MAX_DATA_BODY_BYTES - 256) {
    return json(request, { success: false, error: "Dealer data is too large to sync. Export a backup before continuing." }, 413, { noStore: true });
  }
  const now = Date.now();
  const result = await env.DB.prepare(`
    INSERT INTO dealer_data (dealer_id, data_json, version, updated_at)
    SELECT ?, ?, 1, ?
    WHERE ? = 0 OR EXISTS (
      SELECT 1 FROM dealer_data WHERE dealer_id = ? AND version = ?
    )
    ON CONFLICT(dealer_id) DO UPDATE SET
      data_json = excluded.data_json,
      version = dealer_data.version + 1,
      updated_at = excluded.updated_at
    WHERE dealer_data.version = ?
  `).bind(dealer.dealer_id, dataJson, now, expectedVersion, dealer.dealer_id, expectedVersion, expectedVersion).run();
  if (Number(result.meta?.changes || 0) !== 1) {
    const current = await env.DB.prepare(
      "SELECT version FROM dealer_data WHERE dealer_id = ? LIMIT 1"
    ).bind(dealer.dealer_id).first();
    return json(request, {
      success: false,
      error: "Dealer data was changed in another browser. Reload the app before saving more changes.",
      currentVersion: Number(current?.version || 0)
    }, 409, { noStore: true });
  }
  const saved = await env.DB.prepare(
    "SELECT version, updated_at FROM dealer_data WHERE dealer_id = ? LIMIT 1"
  ).bind(dealer.dealer_id).first();
  return json(request, { success: true, version: Number(saved.version), updatedAt: Number(saved.updated_at) }, 200, { noStore: true });
}

async function registerDealer(request, env) {
  requireDatabase(env);
  const secret = getSecret(env);
  const body = await readJson(request);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const pin = body.pin;
  if (!name || name.length > 80) {
    return json(request, { success: false, error: "Enter a name between 1 and 80 characters." }, 400, { noStore: true });
  }
  if (!isValidPin(pin) || body.confirmPin !== pin) {
    return json(request, { success: false, error: "Enter a matching 4-digit PIN and confirmation." }, 400, { noStore: true });
  }

  const pinLookupHash = await hmacHex(secret, "dealer-pin:" + pin);
  const existing = await env.DB.prepare(
    "SELECT id FROM dealers WHERE pin_lookup_hash = ? LIMIT 1"
  ).bind(pinLookupHash).first();
  if (existing) {
    return json(request, { success: false, error: "PIN already taken. Try another one." }, 409, { noStore: true });
  }

  const salt = randomBytes(16);
  const pinSalt = base64Url(salt);
  const pinHash = await derivePinHash(pin, salt, secret);
  const id = crypto.randomUUID();
  const now = Date.now();

  try {
    await env.DB.prepare(`
      INSERT INTO dealers (id, name, pin_lookup_hash, pin_hash, pin_salt, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).bind(id, name, pinLookupHash, pinHash, pinSalt, now, now).run();
  } catch (error) {
    const duplicate = await env.DB.prepare(
      "SELECT id FROM dealers WHERE pin_lookup_hash = ? LIMIT 1"
    ).bind(pinLookupHash).first();
    if (duplicate) {
      return json(request, { success: false, error: "PIN already taken. Try another one." }, 409, { noStore: true });
    }
    throw error;
  }

  // Account creation deliberately does not create a login session.
  return json(request, { success: true, message: "Account created. Return to login and enter your PIN." }, 201, { noStore: true });
}

async function loginDealer(request, env) {
  requireDatabase(env);
  const secret = getSecret(env);
  const body = await readJson(request);
  const pin = body.pin;
  if (!isValidPin(pin)) {
    return json(request, { success: false, error: "Enter your 4-digit PIN." }, 400, { noStore: true });
  }

  const now = Date.now();
  const attemptKeyHash = await hmacHex(secret, "login-attempt-ip:" + clientIp(request));
  const previousAttempt = await getLoginAttempt(env, attemptKeyHash);
  if (previousAttempt?.locked_until && Number(previousAttempt.locked_until) > now) {
    const retryAfter = Math.max(1, Math.ceil((Number(previousAttempt.locked_until) - now) / 1000));
    return json(request, {
      success: false,
      error: "Too many incorrect PIN attempts. Login is blocked for 24 hours."
    }, 429, { noStore: true, retryAfter });
  }

  const pinLookupHash = await hmacHex(secret, "dealer-pin:" + pin);
  const dealer = await env.DB.prepare(
    "SELECT id, name, pin_hash, pin_salt, is_active FROM dealers WHERE pin_lookup_hash = ? LIMIT 1"
  ).bind(pinLookupHash).first();

  let valid = false;
  if (dealer && Number(dealer.is_active) === 1) {
    const saltBytes = Uint8Array.from(
      atob(String(dealer.pin_salt).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(dealer.pin_salt).length + 3) % 4)),
      character => character.charCodeAt(0)
    );
    const candidateHash = await derivePinHash(pin, saltBytes, secret);
    valid = equalStrings(candidateHash, dealer.pin_hash);
  }

  if (!valid) {
    const attempt = await recordFailedAttempt(env, attemptKeyHash, now);
    const locked = attempt?.locked_until && Number(attempt.locked_until) > now;
    return json(request, {
      success: false,
      error: locked
        ? "Too many incorrect PIN attempts. Login is blocked for 24 hours."
        : "Incorrect PIN."
    }, locked ? 429 : 401, { noStore: true, retryAfter: locked ? Math.ceil(LOCKOUT_MS / 1000) : undefined });
  }

  await env.DB.prepare("DELETE FROM login_attempts WHERE attempt_key_hash = ?").bind(attemptKeyHash).run();

  const token = base64Url(randomBytes(32));
  const tokenHash = await sha256Hex(token);
  const sessionId = crypto.randomUUID();
  const expiresAt = now + SESSION_IDLE_TIMEOUT_MS;
  await env.DB.batch([
    env.DB.prepare("UPDATE dealer_sessions SET revoked_at = ? WHERE dealer_id = ? AND revoked_at IS NULL").bind(now, dealer.id),
    env.DB.prepare(`
      INSERT INTO dealer_sessions (id, dealer_id, token_hash, created_at, expires_at, revoked_at)
      VALUES (?, ?, ?, ?, ?, NULL)
    `).bind(sessionId, dealer.id, tokenHash, now, expiresAt)
  ]);

  return json(request, {
    success: true,
    token,
    expiresAt,
    dealer: { id: dealer.id, name: dealer.name }
  }, 200, { noStore: true });
}

async function getDealerSession(request, env) {
  requireDatabase(env);
  const token = bearerToken(request);
  if (!token) {
    return json(request, { success: false, error: "Login required." }, 401, { noStore: true });
  }
  const dealer = await getAuthenticatedDealer(request, env, true);
  if (!dealer) {
    return json(request, { success: false, error: "Session expired or signed in on another device. Please log in again." }, 401, { noStore: true });
  }
  return json(request, {
    success: true,
    dealer: { id: dealer.dealer_id, name: dealer.name },
    expiresAt: Date.now() + SESSION_IDLE_TIMEOUT_MS
  }, 200, { noStore: true });
}

async function logoutDealer(request, env) {
  requireDatabase(env);
  const token = bearerToken(request);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare(
      "UPDATE dealer_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL"
    ).bind(Date.now(), tokenHash).run();
  }
  return json(request, { success: true, message: "Logged out." }, 200, { noStore: true });
}

async function handleDealerData(request, env, pathname) {
  if (pathname === "/data" && request.method === "GET") return getDealerData(request, env);
  if (pathname === "/data" && request.method === "POST") return saveDealerData(request, env);
  return null;
}

async function handleAuth(request, env, pathname) {
  if (pathname === "/auth/register" && request.method === "POST") return registerDealer(request, env);
  if (pathname === "/auth/login" && request.method === "POST") return loginDealer(request, env);
  if (pathname === "/auth/session" && request.method === "GET") return getDealerSession(request, env);
  if (pathname === "/auth/logout" && request.method === "POST") return logoutDealer(request, env);
  return null;
}

async function productCatalogue(request) {
  const upstream = await fetch(CSV_URL, {
    headers: { "Accept": "text/csv" },
    cf: { cacheTtl: 30, cacheEverything: true }
  });
  if (!upstream.ok) throw new Error("Google Sheets returned HTTP " + upstream.status);
  const csv = (await upstream.text()).replace(/^\uFEFF/, "");
  if (!csv || csv.trimStart().startsWith("<!DOCTYPE html") || csv.trimStart().startsWith("<html")) {
    throw new Error("Published CSV did not return CSV data. Check that the products tab is published as CSV.");
  }
  const rows = parseCSV(csv);
  if (rows.length < 2) return json(request, { success: true, totalProducts: 0, products: [] }, 200, { publicCatalogue: true });
  const headers = rows[0].map(v => String(v).trim().toLowerCase());
  const ni = headers.indexOf("name"), mi = headers.indexOf("mrp"), di = headers.indexOf("dp"), pi = headers.indexOf("pv"), idi = headers.indexOf("product_id");
  if ([ni, mi, di, pi, idi].some(i => i < 0)) throw new Error("Required CSV headers missing. Expected Name, MRP, DP, PV and Product_ID. Found: " + headers.join(", "));
  const sourceRows = rows.slice(1).filter(r => String(r[ni] ?? "").trim());
  const seenIds = new Set();
  const products = sourceRows.map((r, index) => {
    const productId = String(r[idi] ?? "").trim();
    if (!productId) throw new Error("Product_ID is blank for catalogue row " + (index + 2) + ". Fill column G for every product.");
    if (seenIds.has(productId)) throw new Error("Duplicate Product_ID found in the catalogue: " + productId);
    seenIds.add(productId);
    return {
      productId,
      name: String(r[ni] ?? "").trim(),
      MRP: String(r[mi] ?? "").trim(),
      DP: String(r[di] ?? "").trim(),
      pv: String(r[pi] ?? "").trim()
    };
  });
  return json(request, { success: true, totalProducts: products.length, products }, 200, { publicCatalogue: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, pathname === "/") });
    }

    try {
      const authResponse = await handleAuth(request, env, pathname);
      const dataResponse = await handleDealerData(request, env, pathname);
      if (dataResponse) return dataResponse;
      if (authResponse) return authResponse;

      if (pathname.startsWith("/auth/")) {
        return json(request, { success: false, error: "Unsupported authentication route or method." }, 405, { noStore: true });
      }
      if (pathname !== "/") {
        return json(request, { success: false, error: "Not found." }, 404, { noStore: true });
      }
      if (request.method !== "GET") {
        return json(request, { success: false, error: "Only GET is supported for the product catalogue." }, 405, { publicCatalogue: true });
      }
      try {
        return await productCatalogue(request);
      } catch (error) {
        return json(request, {
          success: false,
          error: String(error && error.message ? error.message : error)
        }, 502);
      }
    } catch (error) {
      const message = String(error && error.message ? error.message : error);
      // Diagnostic only: never log request bodies, PINs, tokens, or secrets.
      console.error("Worker request error", { path: pathname, message });
      const status = /PIN_LOOKUP_SECRET|D1 database binding/.test(message) ? 503
        : /too large to sync/i.test(message) ? 413
        : /Request body|Content-Type|Dealer data must be valid JSON/.test(message) ? 400 : 500;
      return json(request, {
        success: false,
        error: status === 500 ? "The account service could not complete the request." : message
      }, status, { noStore: true });
    }
  }
};
