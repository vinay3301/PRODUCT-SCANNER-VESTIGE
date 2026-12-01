// Static safety checks for the Cloudflare D1 account schema.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const sql = fs.readFileSync(path.join(__dirname, "..", "migrations", "0001_create_dealer_accounts.sql"), "utf8");
const normalized = sql.replace(/\s+/g, " ").toLowerCase();

assert.match(normalized, /create table if not exists dealers/);
assert.match(normalized, /name text not null/);
assert.match(normalized, /pin_lookup_hash text not null unique/);
assert.match(normalized, /pin_hash text not null/);
assert.match(normalized, /pin_salt text not null/);
assert.doesNotMatch(normalized, /\bpin\s+text\b/, "Plaintext PINs must never be stored");

assert.match(normalized, /create table if not exists dealer_data/);
assert.match(normalized, /data_json text not null check \(json_valid\(data_json\)\)/);
assert.match(normalized, /version integer not null default 1/);
assert.match(normalized, /foreign key \(dealer_id\) references dealers\(id\) on delete cascade/);

assert.match(normalized, /create table if not exists dealer_sessions/);
assert.match(normalized, /token_hash text not null unique/);
assert.match(normalized, /expires_at integer not null/);
assert.match(normalized, /revoked_at integer/);

assert.match(normalized, /create table if not exists login_attempts/);
assert.match(normalized, /attempt_key_hash text primary key/);
assert.match(normalized, /failed_attempts integer not null default 0/);
assert.match(normalized, /locked_until integer/);

console.log("D1 schema safety checks passed.");
