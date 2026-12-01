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
assert.match(html, /#78a99a/);
assert.match(html, /AUTH_TOKEN_STORAGE_KEY/);
assert.match(html, /authRequest\("\/register"/);
assert.match(html, /authRequest\("\/login"/);
assert.match(html, /authRequest\("\/session"/);
assert.match(html, /authRequest\("\/logout"/);
assert.match(html, /GUEST_BUSINESS_STORAGE_KEY\+suffix/);
assert.match(html, /GUEST_CART_STORAGE_KEY\+suffix/);
assert.match(html, /initializeAuthGate\(\);/);
assert.doesNotMatch(html, /initializeBusinessFeatures\(\);\s*loadProducts\(\);\s*\}\)\(\);/);
console.log("Dealer login UI and storage isolation checks passed.");
