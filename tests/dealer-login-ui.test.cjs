// Static regression checks for the dealer login entry UI and local-data separation.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
assert.match(html, /Welcome to Vestige Sales/);
assert.match(html, /id="authOpenLogin"[^>]*>Login</);
assert.match(html, /id="authOpenRegister"[^>]*>Create Account</);
assert.match(html, /id="authContinueGuest"[^>]*>Continue as Guest</);
assert.match(html, /auth-handshake/);
assert.match(html, /#21875a/);
assert.match(html, /background:#eaf5ed/);
assert.match(html, /id="authLoginPin1"/);
assert.match(html, /id="authLoginPin2"/);
assert.match(html, /id="authLoginPin3"/);
assert.match(html, /id="authLoginPin4"/);
assert.match(html, /function getLoginPin\(\)/);
assert.match(html, /authLoginCreateAccount/);
assert.match(html, /authLoginContinueGuest/);
assert.match(html, /authRegisterLogin/);
assert.match(html, /authRegisterContinueGuest/);
assert.match(html, /auth-pin-box/);
assert.doesNotMatch(html, /authLoginBack|authRegisterBack/);
assert.match(html, /AUTH_TOKEN_STORAGE_KEY/);
assert.match(html, /authRequest\("\/register"/);
assert.match(html, /authRequest\("\/login"/);
assert.match(html, /authRequest\("\/session"/);
assert.match(html, /authRequest\("\/logout"/);
assert.match(html, /GUEST_BUSINESS_STORAGE_KEY\+suffix/);
assert.match(html, /GUEST_CART_STORAGE_KEY\+suffix/);
assert.match(html, /initializeAuthGate\(\);/);
assert.match(html, /height:42px;min-height:42px;max-height:42px/);
assert.ok(html.indexOf('id="authRegisterForm"') < html.indexOf('id="authRegisterLogin"'), "Account navigation links should appear below the registration form");
assert.match(html, /id="headerUserRow"/);
assert.match(html, /Hello!, "\+authIdentity\.name/);
assert.match(html, /async function prepareDealerCloudData\(\)/);
assert.match(html, /dealerDataRequest\("\/data"/);
assert.match(html, /function scheduleDealerCloudSync\(\)/);
assert.match(html, /cloudSyncBootstrapping/);
assert.match(html, /dealerCloudPendingKey/);
assert.match(html, /await flushDealerCloudSync\(\)/);
assert.match(html, /No cloud records were found yet/);
// Divergent local data must be snapshotted before the latest cloud copy is applied.
assert.match(html, /psv-cloud-recovery-/);
assert.match(html, /localStorage\.setItem\(recoveryKey,JSON\.stringify\(recovery\)\)/);
assert.match(html, /applyDealerCloudData\(remote\.data\)/);
assert.match(html, /No local data was replaced/);
assert.doesNotMatch(html, /initializeBusinessFeatures\(\);\s*loadProducts\(\);\s*\}\)\(\);/);
console.log("Dealer login UI and storage isolation checks passed.");

assert.match(html, /async function dealerDataRequest\(path,body,token\)/);
assert.match(html, /DEALER_INACTIVITY_TIMEOUT_MS=10\*60\*1000/);
assert.match(html, /You were logged out due to 10 minutes of inactivity/);
assert.match(html, /startDealerSessionMonitoring\(\)/);
assert.match(html, /expireDealerSession\(/);
console.log("Dealer cloud endpoint and inactivity session checks passed.");

assert.match(html, /id="cloudSyncIndicator"/);
assert.match(html, /cloud-sync-outer/);
assert.match(html, /cloud-sync-symbol/);
assert.match(html, /cloudSyncSymbol/);
assert.match(html, /Cloud sync successful/);
assert.match(html, /Cloud sync in progress/);
assert.match(html, /Cloud sync failed or unavailable/);
assert.match(html, /Cloud sync conflict/);
assert.doesNotMatch(html, /id="cloudSyncStatus"/);
assert.doesNotMatch(html, /class="cloud-status"/);

