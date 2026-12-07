// Static regression checks for the dealer account API. No live D1 or production Worker is contacted.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const vm = require("node:vm");

const worker = fs.readFileSync(path.join(__dirname, "..", "worker.js"), "utf8");

assert.doesNotMatch(worker, /pin\s*:\s*pin\s*[,}]/i, "Raw PIN values must not be persisted in account records");
assert.match(worker, /PIN_LOOKUP_SECRET/);
assert.match(worker, /PBKDF2/);
assert.match(worker, /PIN_HASH_ITERATIONS\s*=\s*100000/);
assert.match(worker, /hmacHex\(secret, "dealer-pin:" \+ pin\)/);
assert.match(worker, /token_hash/);
assert.match(worker, /sha256Hex\(token\)/);
assert.match(worker, /failed_attempts/);
assert.match(worker, /LOCKOUT_MS\s*=\s*24 \* 60 \* 60 \* 1000/);
assert.match(worker, /SESSION_IDLE_TIMEOUT_MS\s*=\s*10 \* 60 \* 1000/);
assert.match(worker, /UPDATE dealer_sessions SET revoked_at = \? WHERE dealer_id = \? AND revoked_at IS NULL/);
assert.match(worker, /SET expires_at = \?/);
assert.match(worker, /PIN already taken\. Try another one\./);
assert.match(worker, /pathname === "\/auth\/register"/);
assert.match(worker, /pathname === "\/auth\/login"/);
assert.match(worker, /pathname === "\/auth\/session"/);
assert.match(worker, /pathname === "\/auth\/logout"/);
assert.match(worker, /async function getDealerData\(request, env\)/);
assert.match(worker, /async function saveDealerData\(request, env\)/);
assert.match(worker, /dealer_data WHERE dealer_id = \?/);
assert.match(worker, /expectedVersion/);
assert.match(worker, /MAX_DATA_BODY_BYTES = 900000/);
assert.match(worker, /EXISTS \(\s*SELECT 1 FROM dealer_data WHERE dealer_id = \? AND version = \?\s*\)/);
assert.match(worker, /WHERE dealer_data\.version = \?/);
assert.match(worker, /"https:\/\/vinay3301\.github\.io"/);
assert.match(worker, /async function productCatalogue\(request\)/);
assert.match(worker, /headers\\.indexOf\\("product_id"\\)/);
assert.match(worker, /Required CSV headers missing\\. Expected Name, MRP, DP, PV and Product_ID/);
assert.match(worker, /Duplicate Product_ID found in the catalogue/);
assert.match(worker, /Product_ID is blank for catalogue row/);
assert.match(worker, /productId,/);
assert.match(worker, /pathname !== "\/"/);
assert.match(worker, /request\.method !== "GET"/);
assert.match(worker, /Account creation deliberately does not create a login session/);

new vm.Script(worker.replace("export default {", "const workerExport = {"), { filename: "worker.js" });
console.log("Dealer account API safety and syntax checks passed.");
