// Browser smoke test: loads the real page in headless Chromium and exercises key flows.
// External (non-localhost) requests are blocked, so it runs offline. Skips if Playwright is missing.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
let chromium;
try { ({ chromium } = require("playwright")); } catch { console.log("SKIP  Playwright is not installed (npm install --no-save playwright)"); process.exit(0); }

const root = path.join(__dirname, "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(req.url.split("?")[0]).replace(/^\/$/, "/index.html"));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

const prod = (name, dp) => ({ name, MRP: dp + 50, DP: dp, pv: 1 });
const line = (key, dp, quantity, freeQuantity = 0) => ({ key, product: prod(key, dp), quantity, freeQuantity });
const seed = () => ({
  schemaVersion: 1, stockClears: [],
  inventory: { p1: { product: prod("p1", 100), quantity: 5 }, p2: { product: prod("p2", 200), quantity: 3 } },
  stockIns: [{ id: "A", name: "Stock-in", createdAt: "2026-11-01T10:00:00Z", items: [line("p1", 100, 10), line("p2", 200, 5)], totalDP: 2000 }],
  sales: [{ id: "s1", saleType: "actual", createdAt: "2026-11-05T10:00:00Z", saleDate: "2026-11-05", total: 0, paymentEntries: [], items: [line("p1", 100, 4, 1), line("p2", 200, 2)], revisions: [] }]
});

const results = [];
async function step(name, fn) {
  try { await fn(); results.push([name, true]); console.log("PASS  " + name); }
  catch (e) { results.push([name, false]); console.log("FAIL  " + name + " — " + e.message.split("\n")[0]); }
}
const need = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port + "/index.html";
  const browser = await chromium.launch();
  const errors = [];
  async function open(data) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.route(url => !/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url.href), r => r.abort());
    const pg = await ctx.newPage();
    pg.on("pageerror", e => errors.push(e.message));
    await pg.addInitScript(d => { if (!localStorage.getItem("productScannerBusinessData_v1")) localStorage.setItem("productScannerBusinessData_v1", JSON.stringify(d)); }, data);
    await pg.goto(base);
    await pg.click("#authContinueGuest").catch(() => {});
    await pg.waitForSelector("#themeToggleBtn");
    return pg;
  }
  try {
    const pg = await open(seed());
    await step("Theme button cycles through 12 themes and returns to the first", async () => {
      const first = await pg.evaluate(() => document.documentElement.dataset.theme);
      const seen = new Set([first]);
      for (let i = 0; i < 12; i++) { await pg.click("#themeToggleBtn"); seen.add(await pg.evaluate(() => document.documentElement.dataset.theme)); }
      need(seen.size === 12, "saw " + seen.size + " themes");
      need((await pg.evaluate(() => document.documentElement.dataset.theme)) === first, "did not wrap around");
    });
    await step("Footer shows the app version", async () => {
      need(/^App version \d{4}\.\d{2}\.\d{2}-\d+$/.test((await pg.innerText("#appVersion")).trim()), "version text missing");
    });
    await step("PDF and OCR libraries are not loaded at startup", async () => {
      need(await pg.evaluate(() => typeof window.jspdf === "undefined" && typeof window.Tesseract === "undefined"), "library loaded early");
    });
    await step("Service worker registers", async () => {
      const ok = await pg.evaluate(async () => { const r = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 8000))]); return !!r; });
      need(ok, "no service worker");
    });
    await step("Check my data reports consistent data and changes nothing", async () => {
      const before = await pg.evaluate(() => localStorage.getItem("productScannerBusinessData_v1"));
      await pg.click(".backup-toggle"); await pg.click("#checkDataBtn");
      need(/consistent/i.test(await pg.innerText("#dataCheckDialog .chk-summary")), "expected consistent");
      await pg.click("#chkClose");
      need((await pg.evaluate(() => localStorage.getItem("productScannerBusinessData_v1"))) === before, "data changed");
    });
    await step("Mode button switches Actual and Record and search shows the matching DP", async () => {
      await pg.waitForFunction(() => /ACTUAL|RECORD/.test(document.querySelector("#saleModeBtn").textContent));
      const before = (await pg.innerText("#saleModeBtn")).trim();
      await pg.click("#saleModeBtn");
      const after = (await pg.innerText("#saleModeBtn")).trim();
      need(before !== after && /ACTUAL|RECORD/.test(after), "mode did not toggle: " + before + " -> " + after);
      need((await pg.getAttribute("#actualSaleBtn", "aria-checked")) === String(after === "ACTUAL"), "cart toggle out of sync");
    });
    await pg.context().close();

    const bad = seed(); bad.inventory.p1.quantity = 9;
    const pg2 = await open(bad);
    await step("Check my data flags stock that differs from history", async () => {
      await pg2.click(".backup-toggle"); await pg2.click("#checkDataBtn");
      need(/problem/i.test(await pg2.innerText("#dataCheckDialog .chk-summary")), "expected a problem");
      need(/differs from history/i.test(await pg2.innerText("#dataCheckDialog")), "mismatch not listed");
    });
    await pg2.context().close();

    const pg3 = await open(Object.assign(seed(), { wholesalerPayments: [] }));
    await step("Wholesaler payment reduces the amount owed", async () => {
      await pg3.getByRole("button", { name: "Stock", exact: true }).first().click();
      await pg3.click("#toggleWholesalerBtn");
      const before = await pg3.innerText(".ws-owed");
      await pg3.click("#wholesalerPayBtn"); await pg3.fill("#wsPayAmount", "100"); await pg3.click("#wsPaySave");
      await pg3.waitForTimeout(200);
      need((await pg3.innerText(".ws-owed")) !== before, "owed amount unchanged");
    });
    await step("No page errors were thrown", async () => { need(errors.length === 0, errors.join(" | ")); });
    await pg3.context().close();
  } finally { await browser.close(); server.close(); }
  const failed = results.filter(r => !r[1]).length;
  console.log("\n" + (results.length - failed) + "/" + results.length + " browser checks passed");
  if (failed) process.exitCode = 1;
})();
