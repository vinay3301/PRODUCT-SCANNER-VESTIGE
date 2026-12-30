// Isolated regression tests for dealer inventory and the Actual Sale / Record Sale workflows.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const teluguNames = fs.readFileSync(path.join(__dirname, "..", "telugu-product-names.js"), "utf8");
const start = html.indexOf("function emptyBusinessData()");
const end = html.indexOf("// PRODUCT MATCHING", start);
assert.ok(start >= 0 && end > start, "Could not locate business-logic section in index.html");
let businessSource = html.slice(start, end);
// Stub the interactive payment dialog within the VM source itself.
const promptStart = businessSource.indexOf("function showSalePaymentDialog(");
const promptEnd = businessSource.indexOf("function salePaymentEntries", promptStart);
assert.ok(promptStart >= 0 && promptEnd > promptStart, "Could not locate payment dialog and payment helpers");
businessSource = businessSource.slice(0, promptStart) +
  'function showSalePaymentDialog(onChoice,total){ const choice = typeof testPaymentChoice === "string" ? testPaymentChoice : "paid"; const amount = choice === "paid" ? (testPaymentAmount === undefined ? total : Number(testPaymentAmount)) : 0; onChoice({ status: choice === "paid" ? (amount >= total ? "paid" : amount > 0 ? "partial" : "unpaid") : choice, amount }); }\n' +
  businessSource.slice(promptEnd);
const totalsStart = html.indexOf("function calculateCartTotals(items)");
const totalsEnd = html.indexOf("\n// RENDER SAVED CARTS", totalsStart);
assert.ok(totalsStart >= 0 && totalsEnd > totalsStart, "Could not locate cart totals function");
const totalsSource = html.slice(totalsStart, totalsEnd);
const normalizeStart = html.indexOf("function normalizeCartItem(item)");
const normalizeEnd = html.indexOf("\nfunction loadCartFromStorage()", normalizeStart);
assert.ok(normalizeStart >= 0 && normalizeEnd > normalizeStart, "Could not locate cart normalization function");
const normalizeSource = html.slice(normalizeStart, normalizeEnd);
const cartQuantityStart = html.lastIndexOf("function changeCartQuantity(");
const cartQuantityEnd = html.indexOf("\nfunction getAvailableStockForCart", cartQuantityStart);
assert.ok(cartQuantityStart >= 0 && cartQuantityEnd > cartQuantityStart, "Could not locate cart quantity handler");
const cartQuantitySource = html.slice(cartQuantityStart, cartQuantityEnd);

function createHarness() {
  const elements = new Map();
  const alerts = [];
  const storage = new Map();
  let failStorageWrites = false;
  function $(id) {
    if (id === "salePaymentDialog" && !elements.has(id)) return null;
    if (!elements.has(id)) {
      elements.set(id, {
        value: "", textContent: "", innerHTML: "", disabled: false, files: [], style: {}, children: [], scrollTop: 0,
        classList: { contains: () => false, toggle: () => {}, add: () => {}, remove: () => {} }, dataset: {}, onclick: null,
        setAttribute: () => {},
        addEventListener: () => {}, previousElementSibling: { textContent: "" },
        querySelector: () => ({ textContent: "" }), scrollIntoView: () => {}
      });
    }
    return elements.get(id);
  }
  const fakeDocument = {
    createElement: tag => { const checkoutInput = { value: "" }; return { tagName: tag, id: "", hidden: false, dataset: {}, querySelector: selector => selector === "#saleCheckoutAmount" ? checkoutInput : { value: "", textContent: "" }, addEventListener: (name, fn) => { fakeDocument.listeners.set("created:" + name, fn); } }; },
    body: { appendChild: el => elements.set(el.id, el) },
    listeners: new Map()
  };
  const context = {
    // The isolated harness runs as Guest and stubs cloud scheduling; cloud sync is tested separately.
    authIdentity: { type: "guest" },
    testPaymentChoice: undefined, testPaymentAmount: undefined,
    scheduleDealerCloudSync: () => {},
    document: fakeDocument,
    businessData: { schemaVersion: 1, inventory: {}, stockIns: [], sales: [] },
    cart: [], cartName: "", modeCarts: { stocking: { cart: [], cartName: "" }, selling: { cart: [], cartName: "" } }, savedCarts: [], currentMode: "stocking",
    editingSaleId: null, editingStockInId: null, transactionBusy: false, saleType: "actual", cartMode: "stocking",
    BUSINESS_STORAGE_KEY: "test-business", CART_STORAGE_KEY: "test-cart", SAVED_CARTS_STORAGE_KEY: "test-saved",
    $, localStorage: {
      setItem: (k, v) => { if (failStorageWrites) throw new Error("QuotaExceededError"); storage.set(k, v); },
      getItem: k => storage.has(k) ? storage.get(k) : null,
      removeItem: k => storage.delete(k)
    },
    normalizeText: v => String(v || "").toLowerCase(),
    numericValue: v => Number(v) || 0,
    formatCartMoney: v => "₹" + Number(v).toFixed(2),
    formatMoney: v => String(v),
    escapeHtml: v => String(v ?? ""),
    setStatus: () => {}, saveCartToStorage: () => {}, loadCartFromStorage: () => {}, loadSavedCartsFromStorage: () => {},
    alert: message => alerts.push(String(message)), confirm: () => true,
    showAppAlert: message => { alerts.push(String(message)); return Promise.resolve(true); },
    showAppConfirm: () => Promise.resolve(true), console
  };
  vm.runInNewContext(businessSource, context, { filename: "index.html#dealer-business-logic" });
  // Replace the interactive modal UI with deterministic test responses after script evaluation.
  context.showAppAlert = message => { alerts.push(String(message)); return Promise.resolve(true); };
  context.showAppConfirm = () => Promise.resolve(true);
  vm.runInNewContext(totalsSource, context, { filename: "index.html#cart-totals" });
  vm.runInNewContext(normalizeSource, context, { filename: "index.html#cart-normalization" });
  vm.runInNewContext(cartQuantitySource, context, { filename: "index.html#cart-quantity" });

  // Keep UI rendering inert in this isolated business-logic harness.
  context.renderCart = () => {};
  context.saveCartToStorage = () => {};
  context.loadCartFromStorage = () => {};
  context.loadSavedCartsFromStorage = () => {};
  $("saleDateInput").value = new Date().toISOString().slice(0, 16);
  return { context, alerts, storage, $, setFailStorageWrites: value => { failStorageWrites = value; } };
}

const results = [];
const pendingTests = [];
function test(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === "function") {
      pendingTests.push(result.then(() => results.push({ name, status: "PASS" })).catch(error => results.push({ name, status: "FAIL", error: error.message })));
    } else results.push({ name, status: "PASS" });
  } catch (error) { results.push({ name, status: "FAIL", error: error.message }); }
}
function product(name, MRP, DP, pv) { return { name, MRP, DP, pv }; }
const assure = product("ASSURE ENCHANT BODY TALK", 103, 73, 1.99);
const conditioner = product("ASSURE HAIR CONDITIONER", 330, 280, 2.9);
const k1 = "assure enchant body talk";
const k2 = "assure hair conditioner";
function seedStock(x, key = k1, item = assure, quantity = 5) {
  x.context.businessData.inventory[key] = { product: item, quantity };
}
function addSale(x, type = "actual", quantity = 2, freeQuantity = 1, date = new Date().toISOString()) {
  const c = x.context;
  seedStock(x, k1, assure, 10);
  c.currentMode = "selling";
  c.saleType = type;
  c.cart = [{ key: k1, product: assure, quantity, freeQuantity, quantityIncludesFree: true }];
  x.$("saleDateInput").value = date.slice(0, 16);
  c.postSale();
  return c.businessData.sales[0];
}

test("All inline JavaScript blocks in the page have valid syntax", () => {
  const blocks = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).filter(code => code.trim());
  assert.ok(blocks.length > 0);
  blocks.forEach((code, index) => new vm.Script(code, { filename: "index.html inline script " + (index + 1) }));
});

test("Sales startup markup includes the history container required by initialization", () => {
  assert.match(html, /id="salesHistoryList"/);
  assert.match(html, /const history=\$\("salesHistoryList"\) \|\| document\.createElement\("div"\)/);
  assert.match(html, /document\.head\.appendChild\(style\)/);
});

function customerSale(id, name, date, total, payments = []) {
  return { id, createdAt: date, saleDate: date, saleType: "actual", stockDeducted: true, customerName: name,
    paymentStatus: "unpaid", paymentEntries: payments.map(a => ({ date, amount: a })),
    items: [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }], total, revisions: [] };
}

test("Customers group sales by name ignoring case and extra spaces, keeping initials distinct", () => {
  const x = createHarness();
  x.context.businessData.sales = [
    customerSale("a", "Ravi K", "2026-12-01T10:00:00.000Z", 100),
    customerSale("b", "  ravi   k ", "2026-12-05T10:00:00.000Z", 200),
    customerSale("c", "Ravi S", "2026-12-06T10:00:00.000Z", 300),
    customerSale("d", "", "2026-12-07T10:00:00.000Z", 50)
  ];
  const list = x.context.buildCustomerIndex();
  assert.equal(list.length, 3);
  const ravik = list.find(c => c.name === "Ravi K");
  assert.ok(ravik, "display name keeps the first-entered spelling");
  assert.equal(ravik.sales.length, 2);
  assert.equal(ravik.sales[0].id, "b", "sales are newest first inside a customer");
  assert.equal(ravik.due, 300);
  assert.ok(list.some(c => c.name === "Walk-in / No name" && c.due === 50));
});

test("Customer totals use each sale's own payment ledger and never merge sale dates", () => {
  const x = createHarness();
  x.context.businessData.sales = [
    customerSale("old", "Ravi K", "2026-12-01T10:00:00.000Z", 1000, [400]),
    customerSale("new", "Ravi K", "2026-12-09T10:00:00.000Z", 500, [])
  ];
  const c = x.context.buildCustomerIndex()[0];
  assert.equal(c.sold, 1500);
  assert.equal(c.paid, 400);
  assert.equal(c.due, 1100);
  assert.equal(JSON.stringify(c.sales.map(s => s.id)), JSON.stringify(["new", "old"]));
});

test("Customer payment is applied to the latest unpaid sale first and written as dated entries", () => {
  const x = createHarness();
  x.context.businessData.sales = [
    customerSale("s1", "Ravi K", "2026-12-01T10:00:00.000Z", 1000),
    customerSale("s2", "Ravi K", "2026-12-05T10:00:00.000Z", 500),
    customerSale("s3", "Ravi K", "2026-12-09T10:00:00.000Z", 300)
  ];
  const key = x.context.customerKeyOf(x.context.businessData.sales[0]);
  assert.equal(x.context.applyCustomerPayment(key, 600, "2026-12-10"), true);
  const byId = id => x.context.businessData.sales.find(s => s.id === id);
  assert.equal(x.context.saleBalance(byId("s3")), 0, "latest sale settled first");
  assert.equal(x.context.saleBalance(byId("s2")), 200, "remaining 300 goes to the next latest");
  assert.equal(x.context.saleBalance(byId("s1")), 1000, "oldest untouched");
  assert.equal(byId("s3").paymentStatus, "paid");
  assert.equal(byId("s2").paymentStatus, "partial");
  assert.equal(byId("s3").paymentEntries.length, 1);
  assert.equal(byId("s3").paymentEntries[0].amount, 300);
  assert.ok(x.storage.has(x.context.BUSINESS_STORAGE_KEY), "saved through the normal business-data path");
});

test("Customer payment above the outstanding balance is rejected without changing any sale", () => {
  const x = createHarness();
  x.context.businessData.sales = [customerSale("s1", "Ravi K", "2026-12-01T10:00:00.000Z", 100), customerSale("s2", "Ravi K", "2026-12-02T10:00:00.000Z", 100)];
  const before = JSON.stringify(x.context.businessData.sales);
  const key = x.context.customerKeyOf(x.context.businessData.sales[0]);
  assert.equal(x.context.applyCustomerPayment(key, 201, "2026-12-10"), false);
  assert.equal(JSON.stringify(x.context.businessData.sales), before);
  assert.equal(x.context.applyCustomerPayment(key, 0, "2026-12-10"), false);
  assert.equal(x.context.applyCustomerPayment(key, 10.5, "2026-12-10"), false);
});

test("Customer payment skips sales flagged ADJUSTMENT NEEDED and never clamps recorded payments", () => {
  const x = createHarness();
  x.context.businessData.sales = [
    customerSale("adj", "Ravi K", "2026-12-09T10:00:00.000Z", 100, [150]),
    customerSale("open", "Ravi K", "2026-12-01T10:00:00.000Z", 100)
  ];
  const key = x.context.customerKeyOf(x.context.businessData.sales[0]);
  assert.equal(x.context.applyCustomerPayment(key, 100, "2026-12-10"), true);
  const adj = x.context.businessData.sales.find(s => s.id === "adj");
  assert.equal(adj.paymentEntries.length, 1);
  assert.equal(adj.paymentEntries[0].amount, 150);
  assert.equal(x.context.saleBalance(x.context.businessData.sales.find(s => s.id === "open")), 0);
});

test("Customers panel adds no stored data and keeps the existing Sale History panel", () => {
  const x = createHarness();
  x.context.businessData.sales = [customerSale("s1", "Ravi K", "2026-12-01T10:00:00.000Z", 100)];
  x.context.buildCustomerIndex();
  assert.equal(JSON.stringify(Object.keys(x.context.businessData).sort()), JSON.stringify(["inventory", "sales", "schemaVersion", "stockIns"]));
  assert.ok(!("customers" in x.context.businessData));
  assert.match(html, /id="salesHistorySection"/);
  assert.match(html, /SHOW SALE HISTORY/);
  assert.match(html, /id="customersSection"/);
  assert.match(html, /SHOW CUSTOMERS/);
  assert.match(html, /data-suggest","customers"/);
  assert.match(html, /id="cartNameSuggest"|panel\.id="cartNameSuggest"/);
});

test("Legacy cart free quantities migrate once into total quantity", () => {
  const x = createHarness();
  const migrated = x.context.normalizeCartItem({ key: k1, product: assure, quantity: 2, freeQuantity: 1 });
  assert.equal(migrated.quantity, 3);
  assert.equal(migrated.freeQuantity, 1);
  assert.equal(migrated.quantityIncludesFree, true);
  assert.equal(x.context.normalizeCartItem(migrated).quantity, 3);
});

test("Stock-in adds quantity and creates history", () => {
  const x = createHarness();
  x.context.cart = [{ key: k1, product: assure, quantity: 5, freeQuantity: 0 }];
  x.context.postStockIn();
  assert.equal(x.context.getStockQuantity(k1), 5);
  assert.equal(x.context.businessData.stockIns.length, 1);
});

test("Stock valuation retains accurate MRP, DP and PV calculations", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 5);
  seedStock(x, k2, conditioner, 1);
  const totals = x.context.getInventoryTotals();
  assert.ok(Math.abs(totals.mrp - 845) < 0.001);
  assert.ok(Math.abs(totals.dp - 645) < 0.001);
  assert.ok(Math.abs(totals.pv - 12.85) < 0.001);
});

test("Actual Sale deducts paid and free units; free unit is excluded from amount and PV", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 5);
  x.context.currentMode = "selling";
  x.context.saleType = "actual";
  x.context.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 1 }];
  x.context.postSale();
  const sale = x.context.businessData.sales[0];
  assert.equal(x.context.getStockQuantity(k1), 2);
  assert.equal(sale.items[0].quantity, 2);
  assert.equal(sale.items[0].freeQuantity, 1);
  assert.equal(sale.total, 146);
});

test("An entirely free one-unit Actual Sale is valid and deducts one unit", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 1);
  x.context.currentMode = "selling";
  x.context.saleType = "actual";
  x.context.cart = [{ key: k1, product: assure, quantity: 1, freeQuantity: 1 }];
  x.context.postSale();
  assert.equal(x.context.getStockQuantity(k1), 0);
  assert.equal(x.context.businessData.sales[0].total, 0);
});

test("Record Sale stores a manually selected date and deducts paid plus free stock", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 5);
  x.context.currentMode = "selling";
  x.context.saleType = "record";
  x.$("saleDateInput").value = "2026-11-20T14:35";
  x.context.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 1 }];
  x.context.postSale();
  const sale = x.context.businessData.sales[0];
  assert.equal(x.context.getStockQuantity(k1), 2);
  assert.equal(sale.stockDeducted, true);
  assert.equal(sale.saleType, "record");
  assert.equal(new Date(sale.saleDate).toISOString(), new Date("2026-11-20T14:35").toISOString());
  assert.equal(sale.total, 160);
  assert.equal(sale.items[0].product.DP, 73, "Original catalogue DP must remain unchanged");
});

test("Record Sale rejects quantities above available stock", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 2);
  x.context.currentMode = "selling";
  x.context.saleType = "record";
  x.context.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 0 }];
  x.context.postSale();
  assert.equal(x.context.businessData.sales.length, 0);
  assert.equal(x.context.getStockQuantity(k1), 2);
  assert.match(x.alerts.join(" "), /Insufficient stock/);
});

test("Editing an older sale only changes stock for the products that changed", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 0);
  seedStock(x, k2, assure, 5);
  x.context.currentMode = "selling";
  x.context.saleType = "record";
  x.context.businessData.sales.push({ id: "old", createdAt: new Date().toISOString(), saleDate: new Date().toISOString(), saleType: "record", stockDeducted: false, customerName: "Ravi K", total: 0, paymentEntries: [], items: [
    { key: k1, product: assure, quantity: 1, freeQuantity: 0 },
    { key: k2, product: assure, quantity: 1, freeQuantity: 0 }] });
  x.context.editingSaleId = "old";
  x.context.cart = [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }, { key: k2, product: assure, quantity: 3, freeQuantity: 0 }];
  x.context.postSale();
  assert.equal(x.alerts.length, 0, x.alerts.join(" "));
  assert.equal(x.context.getStockQuantity(k1), 0, "Unchanged out-of-stock line must not block or change stock");
  assert.equal(x.context.getStockQuantity(k2), 3, "Only the +2 change is deducted");
});

test("Overview workbook reconciles app stock against stock-in and sale history", () => {
  const x = createHarness();
  const now = Date.now(), iso = d => new Date(now - d * 86400000).toISOString();
  const pr = (name, dp) => ({ name, MRP: dp + 50, DP: dp, pv: 2 });
  const data = { schemaVersion: 1,
    inventory: { A: { product: pr("Alpha", 100), quantity: 7 }, B: { product: pr("Beta", 200), quantity: 4 } },
    stockIns: [
      { id: "o", name: "Old", createdAt: iso(30), items: [{ key: "A", product: pr("Alpha", 100), quantity: 50 }] },
      { id: "n", name: "New", createdAt: iso(10), items: [{ key: "A", product: pr("Alpha", 100), quantity: 10 }, { key: "B", product: pr("Beta", 200), quantity: 6 }] }],
    stockClears: [{ createdAt: iso(15) }],
    sales: [
      { id: "s1", createdAt: iso(8), saleType: "actual", customerName: "Ravi K", total: 200, paymentEntries: [{ date: iso(8), amount: 100 }], items: [{ key: "A", product: pr("Alpha", 100), quantity: 2, freeQuantity: 1 }], revisions: [] },
      { id: "s2", createdAt: iso(4), saleType: "actual", customerName: "Ravi K", total: 200, paymentEntries: [], items: [{ key: "B", product: pr("Beta", 200), quantity: 1, freeQuantity: 0 }], revisions: [] },
      { id: "s3", createdAt: iso(2), saleType: "record", stockDeducted: false, customerName: "Sita M", total: 100, paymentEntries: [], items: [{ key: "A", product: pr("Alpha", 100), quantity: 1, freeQuantity: 0 }], revisions: [] }] };
  const sheets = JSON.parse(JSON.stringify(x.context.buildOverviewSheets(data, new Date().toISOString())));
  const names = sheets.map(s => s.name);
  assert.deepEqual(names, ["Read Me", "Reconciliation", "Stock Now", "Stock-In Entries", "Stock Clears", "Sales", "Sales Lines", "Payments", "Customers", "Sale Edits", "Wholesaler", "Wholesaler Payments"]);
  const rec = sheets.find(s => s.name === "Reconciliation").rows;
  const alpha = rec[1], beta = rec[2];
  assert.equal(alpha[3].v, 10, "Only stock-ins after the last clear count");
  assert.equal(alpha[4].v + alpha[5].v, 3, "Paid and free units sold after the clear");
  assert.equal(alpha[6].v, 7);
  assert.equal(alpha[8].v, 0, "Alpha app stock matches history (record sale that did not deduct is excluded)");
  assert.equal(beta[6].v, 5);
  assert.equal(beta[8].v, -1, "Beta app stock is one lower than history");
  assert.equal(beta[11].v, "APP MISMATCH (-1)");
  assert.equal(rec[1][9].input, true, "Physical count column is an empty input");
  const bytes = x.context.buildXlsxBytes(JSON.parse(JSON.stringify(sheets)));
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4B);
  const text = Buffer.from(bytes).toString("latin1");
  assert.ok(text.includes("xl/worksheets/sheet10.xml") && text.includes("[Content_Types].xml"));
  assert.ok(Array.from(bytes.slice(-22, -18)).join() === "80,75,5,6", "ZIP end record present");
});

test("Backup panel has Export, Import and Overview in one row without changing data", () => {
  assert.ok(html.includes('id="overviewBtn">Overview</button>'));
  assert.ok(html.includes('$("overviewBtn").addEventListener("click",exportOverviewWorkbook);'));
  const src = html.slice(html.indexOf("function exportOverviewWorkbook()"), html.indexOf("async function syncImportedDealerBackup()"));
  assert.ok(!/saveBusinessData|localStorage\.setItem|businessData\s*=/.test(src), "Overview export must be read-only");
});

test("Product Details DP follows Selling Actual/Record and always stays catalogue DP in Stocking", () => {
  const x = createHarness();
  const sourceStart = html.indexOf("function renderSelectedProductDP()");
  const sourceEnd = html.indexOf("\nfunction selectProduct(", sourceStart);
  assert.ok(sourceStart >= 0 && sourceEnd > sourceStart, "Could not locate Product Details DP renderer");
  x.context.selectedProduct = product("ASSURE ENCHANT BODY TALK", 103, 73, 1.99);
  x.context.currentMode = "selling";
  x.context.saleType = "actual";
  x.context.getRecordSaleDP = product => product.name === "Assure Hair Shampoo 200ML" ? 200 : Math.ceil(Number(product.DP) / 10) * 10;
  x.context.formatMoney = value => "₹" + value;
  vm.runInNewContext(html.slice(sourceStart, sourceEnd), x.context);
  x.context.renderSelectedProductDP();
  assert.equal(x.$("dp").textContent, "₹73", "Selling Actual shows catalogue DP");
  x.context.saleType = "record";
  x.context.renderSelectedProductDP();
  assert.equal(x.$("dp").textContent, "₹80", "Selling Record shows rounded DP");
  x.context.selectedProduct = product("Assure Hair Shampoo 200ML", 250, 166, 3);
  x.context.renderSelectedProductDP();
  assert.equal(x.$("dp").textContent, "₹200", "Special shampoo override is reflected in Product Details");
  x.context.currentMode = "stocking";
  x.context.renderSelectedProductDP();
  assert.equal(x.$("dp").textContent, "₹166", "Stocking always shows catalogue DP even if Record was last selected");
  x.context.selectedProduct = product("ASSURE ENCHANT BODY TALK", 103, 73, 1.99);
  x.context.currentMode = "selling";
  x.context.saleType = "actual";
  x.context.renderSelectedProductDP();
  assert.equal(x.$("dp").textContent, "₹73");
  x.context.saleType = "record";
  x.context.renderSelectedProductDP();
  assert.equal(x.$("dp").textContent, "₹80", "Displayed DP can be refreshed immediately after mode changes");
  const selectStart = html.indexOf("function selectProduct(");
  const selectEnd = html.indexOf("\n// ==========================================", selectStart);
  assert.ok(html.slice(selectStart, selectEnd).includes("renderSelectedProductDP();"), "Selecting a product refreshes its displayed DP");
  const cartStart = html.indexOf("function renderCart()");
  const cartEnd = html.indexOf("\nfunction selectedSaleDate()", cartStart);
  assert.ok(html.slice(cartStart, cartEnd).includes("renderSelectedProductDP();"), "Mode/cart rerenders refresh the displayed DP");
});

test("Record Sale rounds DP upward while preserving original catalogue DP", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 5);
  x.context.currentMode = "selling";
  x.context.cartMode = "selling";
  x.context.saleType = "record";
  const rounded = x.context.getRecordSaleDP(assure);
  assert.equal(rounded, 80);
  assert.equal(x.context.getRecordSaleDP(product("Assure Hair Shampoo 200ML", 250, 166, 3)), 200);
  x.context.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 1 }];
  x.$("saleDateInput").value = "2026-11-20T14:35";
  x.context.postSale();
  assert.equal(x.context.businessData.sales[0].total, 160);
  assert.equal(x.context.getStockQuantity(k1), 2);
  assert.equal(x.context.businessData.sales[0].stockDeducted, true);
  assert.equal(x.context.businessData.sales[0].items[0].product.DP, 73);
});

test("New stock-in stores total inventory DP value before and after the entry", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 2);
  x.context.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 0 }];
  x.context.postStockIn();
  const record = x.context.businessData.stockIns[0];
  assert.equal(record.stockValueBefore, 146);
  assert.equal(record.stockValueAfter, 365);
});

test("Editing stock-in adjusts inventory and later saved stock-value snapshots", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 6);
  const original = { id: "older", name: "Older", createdAt: "2026-11-01T10:00:00.000Z",
    items: [{ key: k1, product: assure, quantity: 3 }], totalDP: 219, totalMRP: 309, totalPV: 5.97,
    stockValueBefore: 146, stockValueAfter: 365 };
  const later = { id: "later", name: "Later", createdAt: "2026-11-02T10:00:00.000Z",
    items: [{ key: k1, product: assure, quantity: 1 }], totalDP: 73, totalMRP: 103, totalPV: 1.99,
    stockValueBefore: 365, stockValueAfter: 438 };
  x.context.businessData.stockIns = [later, original];
  x.context.editingStockInId = "older";
  x.context.cart = [{ key: k1, product: assure, quantity: 4, freeQuantity: 0 }];
  x.context.postStockIn();
  assert.equal(x.context.getStockQuantity(k1), 7);
  assert.equal(x.context.businessData.stockIns.find(r => r.id === "older").stockValueAfter, 438);
  assert.equal(x.context.businessData.stockIns.find(r => r.id === "later").stockValueBefore, 438);
  assert.equal(x.context.businessData.stockIns.find(r => r.id === "later").stockValueAfter, 511);
  assert.equal(x.context.editingStockInId, null);
});

test("Editing a stock-in from before Clear Stock does not recreate cleared inventory", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 2);
  x.context.businessData.stockIns = [
    { id: "later", createdAt: "2026-11-04T10:00:00.000Z", items: [{ key: k1, product: assure, quantity: 1 }],
      totalDP: 73, totalMRP: 103, totalPV: 1.99, stockValueBefore: 73, stockValueAfter: 146 },
    { id: "older", createdAt: "2026-11-01T10:00:00.000Z", items: [{ key: k1, product: assure, quantity: 3 }],
      totalDP: 219, totalMRP: 309, totalPV: 5.97, stockValueBefore: 146, stockValueAfter: 365 }
  ];
  x.context.businessData.stockClears = [{ createdAt: "2026-11-03T10:00:00.000Z" }];
  x.context.editingStockInId = "older";
  x.context.cart = [{ key: k1, product: assure, quantity: 4, freeQuantity: 0 }];
  x.context.postStockIn();
  assert.equal(x.context.getStockQuantity(k1), 2, "A later Clear Stock must remain authoritative");
  assert.equal(x.context.businessData.stockIns.find(r => r.id === "later").stockValueBefore, 73);
  assert.equal(x.context.businessData.stockIns.find(r => r.id === "later").stockValueAfter, 146);
});

test("Overselling is rejected for Actual Sale without changing stock or history", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 2);
  x.context.currentMode = "selling";
  x.context.saleType = "actual";
  x.context.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 0 }];
  x.context.postSale();
  assert.equal(x.context.getStockQuantity(k1), 2);
  assert.equal(x.context.businessData.sales.length, 0);
  assert.match(x.alerts.at(-1), /Insufficient stock/);
});

test("Stock List lists in-stock products first, then dimmed out-of-stock ones, with no direct quantity controls", () => {
  const start = html.indexOf("function renderInventory()");
  const end = html.indexOf("\nasync function clearAllStock()", start);
  assert.ok(start >= 0 && end > start, "Could not locate Stock List renderer");
  const source = html.slice(start, end);
  assert.match(source, /filter\(\(\[,v\]\)=>Number\(v\.quantity\)>0\)/);
  assert.match(source, /filter\(\(\[,v\]\)=>Number\(v\.quantity\)<=0&&v\.product\)/);
  assert.match(source, /out-of-stock/);
  assert.match(source, /No products are currently in stock/);
  assert.doesNotMatch(source, /data-stock-key|data-stock-delta/);
  assert.doesNotMatch(html, /function adjustStockQuantity\(/);
  assert.doesNotMatch(html, /stock-quantity-controls/);
});

test("Clear Stock resets quantities but retains product catalogue and sale history", async () => {
  const x = createHarness();
  seedStock(x, k1, assure, 7);
  x.context.businessData.sales = [{ id: "existing", createdAt: new Date().toISOString(), saleDate: new Date().toISOString(), saleType: "record", total: 20, items: [] }];
  await x.context.clearAllStock();
  assert.equal(x.context.getStockQuantity(k1), 0);
  assert.equal(x.context.businessData.inventory[k1].product.name, assure.name);
  assert.equal(x.context.businessData.sales.length, 1);
});

test("Switching between Stock and Selling keeps independent carts without a clear-cart prompt", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 5);
  x.context.cartMode = "selling";
  x.context.currentMode = "selling";
  x.context.cart = [{ key: k1, product: assure, quantity: 2, freeQuantity: 0 }];
  x.context.saveCartToStorage = () => { x.context.modeCarts[x.context.cartMode] = { cart: x.context.cart.map(item => ({ ...item })), cartName: x.context.cartName }; };
  x.context.setBusinessMode("stocking");
  assert.equal(x.context.cart.length, 0);
  assert.equal(x.context.cartMode, "stocking");
  assert.equal(x.context.modeCarts.selling.cart[0].quantity, 2);
  x.context.cart = [{ key: "stock-item", product: { ...assure, name: "Stock item" }, quantity: 4, freeQuantity: 0 }];
  x.context.setBusinessMode("selling");
  assert.equal(x.context.cart.length, 1);
  assert.equal(x.context.cart[0].quantity, 2);
  x.context.setBusinessMode("stocking");
  assert.equal(x.context.cart.length, 1);
  assert.equal(x.context.cart[0].quantity, 4);
  assert.equal(x.alerts.length, 0);
});

test("Sale totals keep free quantities excluded while the dealer is viewing the Stock tab", () => {
  const x = createHarness();
  x.context.cartMode = "selling";
  x.context.currentMode = "stocking";
  const totals = x.context.calculateCartTotals([{ key: k1, product: assure, quantity: 3, freeQuantity: 1 }]);
  assert.equal(totals.totalQuantity, 3);
  assert.equal(totals.totalDP, 146);
  assert.ok(Math.abs(totals.totalPV - 3.98) < 0.001);
});

test("Increasing a sale cart quantity while viewing Stock still enforces actual stock limits", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 2);
  x.context.cartMode = "selling";
  x.context.currentMode = "stocking";
  x.context.saleType = "actual";
  x.context.cart = [{ key: k1, product: assure, quantity: 2, freeQuantity: 0 }];
  x.context.changeCartQuantity(k1, 1);
  assert.equal(x.context.cart[0].quantity, 2);
  assert.match(x.alerts.at(-1), /available stock/);
});

test("Editing Actual Sale applies only the inventory difference", () => {
  const x = createHarness();
  const sale = addSale(x, "actual", 3, 1);
  const c = x.context;
  c.editingSaleId = sale.id;
  c.saleType = "actual";
  c.cartMode = "selling";
  c.cart = [{ key: k1, product: assure, quantity: 2, freeQuantity: 0 }];
  c.postSale();
  assert.equal(c.getStockQuantity(k1), 8);
  assert.equal(c.businessData.sales[0].total, 146);
  assert.equal(c.businessData.sales[0].revisions.length, 1);
});

test("Reducing an edited sale product to zero keeps the row until checkout and restores its stock", () => {
  const x = createHarness();
  const sale = addSale(x, "actual", 3, 1);
  const c = x.context;
  c.editingSaleId = sale.id;
  c.cartMode = "selling";
  c.saleType = "actual";
  c.cart = [{ key: k1, product: assure, quantity: 4, freeQuantity: 1 }];
  c.changeCartQuantity(k1, -4);
  assert.equal(c.cart.length, 1, "zero-quantity row must remain visible during sale editing");
  assert.equal(c.cart[0].quantity, 0);
  assert.equal(c.getStockQuantity(k1), 7, "inventory must not change before checkout");
  c.postSale();
  assert.equal(c.getStockQuantity(k1), 10, "previously deducted paid and free units must be restored");
  assert.equal(c.businessData.sales.length, 0, "fully returned sale must be deleted");
  assert.equal(c.editingSaleId, null);
});

test("Editing a multi-product sale removes zero lines and returns only those products to stock", () => {
  const x = createHarness();
  const c = x.context;
  seedStock(x, k1, assure, 10);
  seedStock(x, k2, conditioner, 10);
  c.currentMode = "selling";
  c.cartMode = "selling";
  c.saleType = "actual";
  c.cart = [
    { key: k1, product: assure, quantity: 2, freeQuantity: 0 },
    { key: k2, product: conditioner, quantity: 3, freeQuantity: 0 }
  ];
  c.postSale();
  const sale = c.businessData.sales[0];
  assert.equal(c.getStockQuantity(k1), 8);
  assert.equal(c.getStockQuantity(k2), 7);
  c.editingSaleId = sale.id;
  c.cartMode = "selling";
  c.cart = [
    { key: k1, product: assure, quantity: 1, freeQuantity: 0 },
    { key: k2, product: conditioner, quantity: 3, freeQuantity: 0 }
  ];
  c.changeCartQuantity(k2, -3);
  assert.equal(c.cart.length, 2, "zero-quantity row remains until update");
  c.postSale();
  assert.equal(c.getStockQuantity(k1), 9);
  assert.equal(c.getStockQuantity(k2), 10);
  assert.equal(c.businessData.sales.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(c.businessData.sales[0].items.map(i => i.key))), [k1]);
});

test("Editing a two-product sale to zero keeps both rows until checkout, then deletes sale and restores both products", () => {
  const x = createHarness();
  const c = x.context;
  seedStock(x, k1, assure, 10);
  seedStock(x, k2, conditioner, 10);
  c.currentMode = "selling";
  c.cartMode = "selling";
  c.saleType = "actual";
  c.cart = [
    { key: k1, product: assure, quantity: 1, freeQuantity: 0 },
    { key: k2, product: conditioner, quantity: 1, freeQuantity: 0 }
  ];
  c.postSale();
  const sale = c.businessData.sales[0];
  assert.ok(sale);
  assert.equal(c.getStockQuantity(k1), 9);
  assert.equal(c.getStockQuantity(k2), 9);

  c.editingSaleId = sale.id;
  c.cartMode = "selling";
  c.cart = [
    { key: k1, product: assure, quantity: 1, freeQuantity: 0 },
    { key: k2, product: conditioner, quantity: 1, freeQuantity: 0 }
  ];
  c.changeCartQuantity(k1, -1);
  assert.equal(c.cart.length, 2, "first zero-quantity product must remain visible");
  assert.equal(c.cart.find(item => item.key === k1).quantity, 0);
  c.changeCartQuantity(k2, -1);
  assert.equal(c.cart.length, 2, "second zero-quantity product must remain visible; cart must not empty");
  assert.ok(c.cart.every(item => item.quantity === 0));

  c.postSale();
  assert.equal(c.businessData.sales.length, 0, "fully returned original sale must be deleted");
  assert.equal(c.getStockQuantity(k1), 10, "first product stock must be restored");
  assert.equal(c.getStockQuantity(k2), 10, "second product stock must be restored");
  assert.equal(c.editingSaleId, null);
  assert.equal(c.cart.length, 0, "cart clears only after successful full-return checkout");
});

test("Fully returned stock-deducting Record Sale is deleted and its inventory is restored", () => {
  const x = createHarness();
  const sale = addSale(x, "record", 2, 1);
  const c = x.context;
  assert.equal(c.getStockQuantity(k1), 8);
  c.editingSaleId = sale.id;
  c.cartMode = "selling";
  c.saleType = "record";
  c.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 1 }];
  c.changeCartQuantity(k1, -3);
  c.postSale();
  assert.equal(c.getStockQuantity(k1), 10);
  assert.equal(c.businessData.sales.length, 0);
});

test("Changing Actual Sale to Record Sale keeps the previously deducted units deducted", () => {
  const x = createHarness();
  const sale = addSale(x, "actual", 3, 1);
  const c = x.context;
  assert.equal(c.getStockQuantity(k1), 7);
  c.editingSaleId = sale.id;
  c.saleType = "record";
  c.cart = [{ key: k1, product: assure, quantity: 2, freeQuantity: 0 }];
  x.$("saleDateInput").value = "2026-11-20T14:35";
  c.postSale();
  assert.equal(c.getStockQuantity(k1), 8);
  assert.equal(c.businessData.sales[0].saleType, "record");
  assert.equal(c.businessData.sales[0].stockDeducted, true);
});

test("Editing a stock-deducting Record Sale counts its original quantity as available", () => {
  const x = createHarness();
  const sale = addSale(x, "record", 1, 0);
  const c = x.context;
  assert.equal(c.getStockQuantity(k1), 9);
  c.editingSaleId = sale.id;
  c.cartMode = "selling";
  c.saleType = "record";
  c.cart = [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }];
  assert.equal(c.getSaleStockLimit(k1), 10, "the original Record Sale quantity must be added back while editing");
  assert.deepEqual(JSON.parse(JSON.stringify(c.getSaleStockShortages(c.cart))), []);
  c.postSale();
  assert.equal(c.businessData.sales.length, 1);
  assert.equal(c.getStockQuantity(k1), 9, "saving the unchanged sale must not double-deduct stock");
});

test("Changing Record Sale to Actual Sale keeps stock deducted without double-deducting", () => {
  const x = createHarness();
  const sale = addSale(x, "record", 2, 0);
  const c = x.context;
  assert.equal(c.getStockQuantity(k1), 8);
  c.editingSaleId = sale.id;
  c.saleType = "actual";
  c.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 1 }];
  c.postSale();
  assert.equal(c.getStockQuantity(k1), 7);
  assert.equal(c.businessData.sales[0].saleType, "actual");
  assert.equal(c.businessData.sales[0].stockDeducted, true);
});

test("Deleting Actual Sale restores all paid and free units", async () => {
  const x = createHarness();
  const sale = addSale(x, "actual", 3, 1);
  await x.context.deleteSale(sale.id);
  assert.equal(x.context.getStockQuantity(k1), 10);
  assert.equal(x.context.businessData.sales.length, 0);
});

test("Deleting a stock-deducting Record Sale restores paid and free quantities", async () => {
  const x = createHarness();
  const sale = addSale(x, "record", 3, 1);
  await x.context.deleteSale(sale.id);
  assert.equal(x.context.getStockQuantity(k1), 10);
  assert.equal(x.context.businessData.sales.length, 0);
});

test("Daily and monthly totals include both sale types and use recorded sale dates", () => {
  const x = createHarness();
  const c = x.context;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10).toISOString();
  const otherDay = now.getDate() === 1 ? 2 : 1;
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), otherDay, 10).toISOString();
  c.businessData.sales = [
    { id: "a", createdAt: today, saleDate: today, saleType: "actual", total: 100, items: [] },
    { id: "b", createdAt: today, saleDate: today, saleType: "record", total: 50, items: [] },
    { id: "c", createdAt: thisMonth, saleDate: thisMonth, saleType: "record", total: 25, items: [] }
  ];
  c.renderSalesOverview();
  assert.equal(x.$("salesTodayValue").textContent, "₹150.00");
  assert.equal(x.$("salesMonthValue").textContent, "₹175.00");
  c.businessData.sales = c.businessData.sales.filter(s => s.id !== "b");
  c.renderSalesOverview();
  assert.equal(x.$("salesTodayValue").textContent, "₹100.00");
});

test("Paid Sale History rows show only the five approved fields until expanded", () => {
  const x = createHarness();
  addSale(x, "record", 3, 1);
  x.context.renderSalesHistory();
  const htmlOut = x.$("salesHistoryList").innerHTML;
  const collapsed = htmlOut.split('<div class="history-detail"')[0];
  const expanded = htmlOut.slice(htmlOut.indexOf('<div class="history-detail"'));
  assert.match(collapsed, /Sale/);
  assert.match(collapsed, /Record Sale/);
  assert.match(collapsed, /Payment: PAID/);
  assert.match(collapsed, /Sale Amount:/);
  assert.doesNotMatch(collapsed, /total quantity|Total PV|Amount given:|Balance:/);
  assert.match(expanded, /3 total quantity/);
  assert.match(expanded, /Total PV:/);
  assert.match(expanded, /Amount given:/);
  assert.match(expanded, /data-history-share="sale"/);
  assert.match(expanded, /data-sale-action="track"/);
  assert.match(htmlOut, /style="border:2\.5px solid/);
});
test("Non-paid Sale History rows retain their existing collapsed details and actions", () => {
  const x = createHarness();
  const sale = addSale(x, "actual", 3, 1);
  sale.paymentEntries = [{date:sale.saleDate,amount:0}];
  sale.paymentStatus = "unpaid";
  x.context.renderSalesHistory();
  const htmlOut = x.$("salesHistoryList").innerHTML;
  const collapsed = htmlOut.split('<div class="history-detail"')[0];
  assert.match(collapsed, /UNPAID/);
  assert.match(collapsed, /total quantity/);
  assert.match(collapsed, /Total PV:/);
  assert.match(htmlOut, /data-sale-action="track"/);
});

test("Unsettled sales stay editable after seven days", () => {
  const x = createHarness();
  const sale = addSale(x, "actual", 2, 0);
  x.context.businessData.sales[0].createdAt = new Date(Date.now() - 30 * 86400000).toISOString();
  x.context.businessData.sales[0].paymentEntries = [];
  assert.equal(x.context.saleEditable(x.context.businessData.sales[0]), true);
});

test("Seven-day edit restriction is retained for fully paid sales", () => {
  const x = createHarness();
  const sale = addSale(x, "actual", 2, 0);
  x.context.businessData.sales[0].createdAt = new Date(Date.now() - 8 * 86400000).toISOString();
  x.context.businessData.sales[0].paymentEntries = [{ date: new Date().toISOString(), amount: x.context.businessData.sales[0].total }];
  assert.equal(x.context.saleEditable(x.context.businessData.sales[0]), false);
  x.context.editingSaleId = sale.id;
  x.context.cart = [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }];
  const before = x.context.getStockQuantity(k1);
  x.context.postSale();
  assert.equal(x.context.getStockQuantity(k1), before);
  assert.match(x.alerts.at(-1), /7 days/);
});


test("Sale cart uses compact sale-type toggle, checkout wording, and no direct stock controls", () => {
  assert.match(html, /SALE CART/);
  assert.match(html, /sale-type-toggle/);
  assert.match(html, /CHECK OUT ACTUAL SALE/);
  assert.match(html, /CHECK OUT RECORD SALE/);
  assert.doesNotMatch(html, /data-stock-delta|data-stock-key|stock-quantity-controls/);
  assert.match(html, /stock-quantity-value/);
  assert.match(html, /id="clearStockBtn"/);
  assert.doesNotMatch(html, /id="saveCartBtn"/);
  assert.doesNotMatch(html, /id="viewSavedBtn"/);
  assert.doesNotMatch(html, /Switching modes will clear it/);
});

test("Every static event-listener target is present in the HTML or generated UI markup", () => {
  const declaredIds = new Set([...html.matchAll(/id=["']([^"']+)["']/g)].map(match => match[1]));
  const listenerTargets = [...html.matchAll(/\$\(["']([^"']+)["']\)\.addEventListener/g)].map(match => match[1]);
  const missingTargets = [...new Set(listenerTargets.filter(id => !declaredIds.has(id)))];
  assert.deepEqual(missingTargets, []);
  assert.doesNotMatch(html, /\$\(["']savedList["']\)\.addEventListener/);
});

test("Stock List shows ten products while histories retain three-entry scroll chaining", () => {
  assert.match(html, /limitListToTen\(el\)/);
  assert.match(html, /limitListTo\(el,3,"auto"\)/);
  assert.match(html, /function limitListTo\(el,visibleCount,overscrollBehavior="auto"\)/);
  const x = createHarness();
  const children = Array.from({ length: 12 }, (_, i) => ({
    getBoundingClientRect: () => ({ top: i * 58, bottom: i * 58 + 50 })
  }));
  const list = { children, style: {}, scrollTop: 116 };
  x.context.limitListToTen(list);
  assert.equal(list.style.maxHeight, "572px");
  assert.equal(list.style.overflowY, "auto");
  assert.equal(list.style.overscrollBehavior, "auto");
  assert.equal(list.style.scrollbarGutter, "stable");
  assert.equal(list.scrollTop, 116);
  x.context.limitListTo(list, 3, "auto");
  assert.equal(list.style.maxHeight, "166px");
  assert.equal(list.style.overscrollBehavior, "auto");
});

test("Stock-In and Sale carts show six entries and scroll only inside the product area", () => {
  const x = createHarness();
  const children = Array.from({ length: 9 }, (_, i) => ({
    getBoundingClientRect: () => ({ top: i * 52, bottom: i * 52 + 45 })
  }));
  const list = { children, style: {}, scrollTop: 104 };
  x.context.limitListTo(list, 6, "auto");
  assert.equal(list.style.maxHeight, "305px");
  assert.equal(list.style.overflowY, "auto");
  assert.equal(list.style.overscrollBehavior, "auto");
  assert.equal(list.scrollTop, 104);
  assert.match(html, /limitListTo\(list,6,"auto"\)/);
  assert.match(html, /\.cart-list\{gap:5px;margin-top:9px\}\.cart-item\{padding:7px 9px;gap:8px\}/);
  assert.match(html, /--font-cart-product:16px;\s*--font-cart-details:14px/);
});

test("Stock-in History shows three compact summaries with expandable alphabetized products", () => {
  assert.ok(businessSource.includes("function renderStockHistory()"));
  assert.match(businessSource, /limitListToThreeHistoryCards\(el\)/);
  assert.match(businessSource, /class="history-summary-toggle" data-history-toggle aria-expanded="false"/);
  assert.match(businessSource, /class="history-detail" id=.*hidden/);
  assert.ok(html.includes('$("stockHistoryList").addEventListener("click",handleHistoryToggle);'));
  assert.match(businessSource, /\.sort\(\(a,b\)=>String\(a\?\.product\?\.name/);
});

test("Stock products are sorted alphabetically without case sensitivity", () => {
  const x = createHarness();
  const rows = [
    ["z", { product: { name: "zeta" } }],
    ["b", { product: { name: "beta" } }],
    ["a", { product: { name: "Alpha" } }]
  ];
  rows.sort(x.context.compareProductEntriesByName);
  assert.deepEqual(rows.map(row => row[1].product.name), ["Alpha", "beta", "zeta"]);
});

test("Lists with five or fewer entries do not get an unnecessary scrollbar", () => {
  const x = createHarness();
  const list = {
    children: Array.from({ length: 5 }, (_, i) => ({
      getBoundingClientRect: () => ({ top: i * 58, bottom: i * 58 + 50 })
    })),
    style: { maxHeight: "999px" }, scrollTop: 0
  };
  x.context.limitListToFive(list);
  assert.equal(list.style.maxHeight, "");
  assert.equal(list.style.overflowY, "visible");
});

test("Legacy sales migrate as Actual Sale and obsolete payment/refund fields are removed", () => {
  const x = createHarness();
  const oldDate = "2026-11-01T12:00:00.000Z";
  const migrated = x.context.normalizeBusinessData({
    schemaVersion: 1, inventory: {}, stockIns: [],
    sales: [{ id: "legacy", createdAt: oldDate, total: 10, items: [], payments: [{ amount: 10 }], refunds: [] }]
  });
  assert.equal(migrated.sales[0].saleType, "actual");
  assert.equal(migrated.sales[0].saleDate, oldDate);
  assert.equal("payments" in migrated.sales[0], false);
  assert.equal("refunds" in migrated.sales[0], false);
});

test("Business and cart backup schemas validate; negative stock is rejected", () => {
  const x = createHarness();
  assert.equal(x.context.validBusinessData(x.context.businessData), true);
  assert.equal(x.context.validCartPayload({ cart: [{ product: assure, quantity: 1 }] }), true);
  assert.equal(x.context.validSavedCartPayload([{ id: "saved-1", cart: [{ product: assure, quantity: 1 }] }]), true);
  const invalid = { ...x.context.businessData, inventory: { [k1]: { product: assure, quantity: -1 } } };
  assert.equal(x.context.validBusinessData(invalid), false);
});

test("Backup validation rejects negative free and saved-cart quantities", () => {
  const x = createHarness();
  assert.equal(x.context.validCartPayload({ cart: [{ product: assure, quantity: 1, freeQuantity: -1 }] }), false);
  assert.equal(x.context.validSavedCartPayload([{ id: "saved-bad", cart: [{ product: assure, quantity: -2 }] }]), false);
});

test("Failed stock-in storage write preserves stock and the cart", () => {
  const x = createHarness();
  x.context.cart = [{ key: k1, product: assure, quantity: 3, freeQuantity: 0 }];
  x.setFailStorageWrites(true);
  x.context.postStockIn();
  assert.equal(x.context.getStockQuantity(k1), 0);
  assert.equal(x.context.businessData.stockIns.length, 0);
  assert.equal(x.context.cart.length, 1);
});

test("Failed sale storage write preserves inventory, sales and the cart", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 5);
  x.context.currentMode = "selling";
  x.context.saleType = "actual";
  x.context.cart = [{ key: k1, product: assure, quantity: 2, freeQuantity: 0 }];
  x.setFailStorageWrites(true);
  x.context.postSale();
  assert.equal(x.context.getStockQuantity(k1), 5);
  assert.equal(x.context.businessData.sales.length, 0);
  assert.equal(x.context.cart.length, 1);
});



test("Available stock picker subtracts the current sale cart without mutating inventory", () => {
  const x = createHarness();
  seedStock(x, k1, assure, 5);
  x.context.cart = [{ key: k1, product: assure, quantity: 2, freeQuantity: 0 }];
  assert.equal(x.context.getAvailableStockForCart(k1), 3);
  assert.equal(x.context.getStockQuantity(k1), 5);
  x.context.cart[0].quantity = 5;
  assert.equal(x.context.getAvailableStockForCart(k1), 0);
  assert.equal(x.context.getStockQuantity(k1), 5);
});

test("Sale checkout records paid or unpaid status", () => {
  const paid = createHarness();
  seedStock(paid, k1, assure, 5);
  paid.context.cart = [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }];
  paid.context.confirm = () => true;
  paid.context.postSale();
  assert.equal(paid.context.businessData.sales[0].paymentStatus, "paid");

  const partial = createHarness();
  seedStock(partial, k1, assure, 5);
  partial.context.cart = [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }];
  partial.context.testPaymentAmount = 30;
  partial.context.postSale();
  assert.equal(partial.context.businessData.sales[0].paymentStatus, "partial");
  assert.equal(partial.context.businessData.sales[0].paymentEntries[0].amount, 30);
  assert.equal(partial.context.saleBalance(partial.context.businessData.sales[0]), 43);

  const unpaid = createHarness();
  seedStock(unpaid, k1, assure, 5);
  unpaid.context.cart = [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }];
  unpaid.context.testPaymentChoice = "unpaid";
  unpaid.context.postSale();
  assert.equal(unpaid.context.businessData.sales[0].paymentStatus, "unpaid");

  const unspecified = createHarness();
  seedStock(unspecified, k1, assure, 5);
  unspecified.context.cart = [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }];
  unspecified.context.testPaymentChoice = "unknown";
  unspecified.context.postSale();
  assert.equal(unspecified.context.businessData.sales[0].paymentStatus, "unknown");
});

test("Legacy sales keep payment status unknown rather than being marked paid or unpaid", () => {
  const x = createHarness();
  const migrated = x.context.normalizeBusinessData({
    schemaVersion: 1, inventory: {}, stockIns: [],
    sales: [{ id: "legacy-payment", createdAt: "2026-11-01T12:00:00.000Z", total: 10, items: [] }]
  });
  assert.equal(migrated.sales[0].paymentStatus, "unknown");
});

test("Legacy paid and unpaid sales migrate to dated payment entries without losing NOT PROVIDED", () => {
  const x = createHarness(), date = "2026-11-01T12:00:00.000Z";
  const migrated = x.context.normalizeBusinessData({schemaVersion:1,inventory:{},stockIns:[],sales:[
    {id:"paid-old",createdAt:date,total:125,items:[],paymentStatus:"paid"},
    {id:"unpaid-old",createdAt:date,total:125,items:[],paymentStatus:"unpaid"},
    {id:"unknown-old",createdAt:date,total:125,items:[],paymentStatus:"unknown"}
  ]});
  assert.deepEqual(JSON.parse(JSON.stringify(migrated.sales[0].paymentEntries)),[{date,amount:125}]);
  assert.deepEqual(JSON.parse(JSON.stringify(migrated.sales[1].paymentEntries)),[{date,amount:0}]);
  assert.equal(migrated.sales[0].paymentStatus,"paid");
  assert.equal(migrated.sales[1].paymentStatus,"unpaid");
  assert.equal(migrated.sales[2].paymentStatus,"unknown");
});

test("Partial payment entries calculate paid amount, balance and payment status", () => {
  const x = createHarness(), sale = {total:500,paymentStatus:"partial",paymentEntries:[
    {date:"2026-12-01T12:00:00.000Z",amount:125},
    {date:"2026-12-03T12:00:00.000Z",amount:75}
  ]};
  assert.equal(x.context.salePaidAmount(sale),200);
  assert.equal(x.context.saleBalance(sale),300);
  assert.equal(x.context.salePaymentStatus(sale),"partial");
});

test("Returned-sale overpayment remains valid and is marked for adjustment, not silently hidden", () => {
  const x = createHarness(), sale = {total:150,paymentStatus:"paid",paymentEntries:[
    {date:"2026-12-01T12:00:00.000Z",amount:200}
  ]};
  assert.equal(x.context.saleBalance(sale),-50);
  assert.equal(x.context.salePaymentStatus(sale),"adjustment");
  const data = {schemaVersion:1,inventory:{},stockIns:[],sales:[{id:"returned",createdAt:"2026-12-01T12:00:00.000Z",total:150,items:[],paymentEntries:sale.paymentEntries}]};
  assert.equal(x.context.validBusinessData(data),true);
  assert.match(html,/ADJUSTMENT NEEDED/);
});

test("Sale History exposes Track Amount and separate payment status styling", () => {
  const x = createHarness();
  const sale = {id:"partial-1",createdAt:new Date().toISOString(),saleDate:new Date().toISOString(),saleType:"actual",total:100,items:[],paymentEntries:[{date:new Date().toISOString(),amount:40}]};
  x.context.businessData.sales=[sale];
  x.context.renderSalesHistory();
  const out=x.$("salesHistoryList").innerHTML;
  assert.match(out,/Track Amount/);
  assert.match(out,/PARTIALLY PAID/);
  assert.match(out,/data-payment-status="partial"/);
  assert.match(out,/data-sale-action="track"/);
});
test("Free products have a soft-orange cart border and red summary value in the UI and PDF", () => {
  assert.match(html, /has-free-quantity/);
  assert.match(html, /\.cart-item\.has-free-quantity\s*\{\s*border:2px solid #e9ad70/);
  assert.match(html, /free-products-value-row span,.free-products-value-row strong\{color:var\(--danger-text\)!important\}/);
  assert.match(html, /c\.strokeStyle=isSale&&free>0\?"#e9ad70":border;c\.lineWidth=isSale&&free>0\?4:2/);
  assert.match(html, /summary\("Total Free Products Value","−"\+formatCartMoney\(freeValue\),y\+288,false,"#c62828"\)/);
});

test("Sale UI uses product-style available-stock rows and an unpaid-sales counter", () => {
  assert.match(html, /id="saleStockPickerToggle"/);
  assert.match(html, /id="saleStockResults"/);
  assert.match(html, /class="manual-search-result"[^>]*role="option" data-sale-stock-key/);
  assert.match(html, /stock-picker-panel/);
  assert.match(html, /#saleStockResults \.manual-search-result/);
  assert.match(html, /isn't available to add/);
  assert.match(html, /data-payment-choice="paid">PAID/);
  assert.match(html, /data-payment-choice="unpaid">UNPAID/);
  assert.match(html, /data-payment-choice="unknown">NOT SPECIFIED/);
  assert.doesNotMatch(html, /data-payment-choice="cancel"|sale-payment-cancel/);
  assert.match(html, /sale-payment-panel/);
  assert.doesNotMatch(html, /confirm\("Has this sale been paid/);
  assert.match(html, /id="unpaidSalesFilterBtn"/);
  assert.match(html, /UNPAID SALES:/);
  assert.match(html, /Payment: /);
});

test("Selling mode keeps product fields visible and opens Sale History from the bottom of the cart", () => {
  assert.match(html, /id="productListSection" class="product-list-section"/);
  assert.doesNotMatch(html, /sellingViewNav|showProductListBtn|showSaleHistoryBtn/);
  assert.match(html, /id="saleHistoryToggleBtn"/);
  assert.match(html, /className="secondary sale-history-toggle-btn"/);
  assert.match(html, /\$\("cartSection"\)\.appendChild\(historyToggle\)/);
  assert.match(html, /\$\("cartSection"\)\.insertAdjacentElement\("afterend",section\)/);
  assert.match(html, /function showSellingView\(view\)/);
  assert.match(html, /\$\("productListSection"\)\.classList\.remove\("hidden"\)/);
  assert.match(html, /history\.classList\.toggle\("hidden",!showHistory\)/);
  assert.match(html, /if\(showHistory\)\{[\s\S]*?limitListToThreeHistoryCards\(\$\("salesHistoryList"\)\)/);
  assert.match(html, /saleHistoryToggleBtn.*SHOW SALE HISTORY/);
  assert.match(html, /saleHistoryToggleBtn"\)\.classList\.toggle\("hidden",currentMode!=="selling"\)/);
  assert.match(html, /section\.id="salesHistorySection";section\.className="sale-history-section hidden"/);
  assert.match(html, /salesOverview\.id="salesOverviewSection"/);
  assert.match(html, /salesOverview\.className="business-panel hidden"/);
  assert.match(html, /section\.insertAdjacentElement\("afterend",salesOverview\)/);
  assert.match(html, /\$\("salesOverviewSection"\)\.classList\.toggle\("hidden",currentMode!=="selling"\)/);
  assert.doesNotMatch(html, /controls\.innerHTML='<div class="sales-overview"/);
  assert.match(html, /class="business-stat sales-today-stat"><label for="salesMonthSelect">Select Month<\/label><select id="salesMonthSelect"/);
  assert.match(html, /<small>Today\\'s Sale<\/small><strong id="salesTodayValue"/);
  assert.match(html, /class="business-stat monthly-sales-stat"><small>Sale Value<\/small><strong id="salesMonthValue"/);
  assert.match(html, /<small>Money Collected<\/small><strong id="salesCollectedValue"/);
  assert.match(html, /<small>Balance Remaining<\/small><strong id="salesOutstandingValue"/);
});

test("Stock List and Stock-In History start hidden and open exclusively", () => {
  assert.match(html, /class="business-list hidden" id="stockList"/);
  assert.match(html, /class="business-list hidden" id="stockHistoryList"/);
  assert.match(html, /history\.classList\.add\("hidden"\);list\.classList\.toggle\("hidden",!opening\)/);
  assert.match(html, /list\.classList\.add\("hidden"\);history\.classList\.toggle\("hidden",!opening\)/);
});

test("Stock-in and sale carts are persisted independently", () => {
  assert.match(html, /modeCarts = \{stocking:\{cart:\[\],cartName:""\},selling:\{cart:\[\],cartName:""\}\}/);
  assert.match(html, /carts:modeCarts/);
  assert.match(html, /const draft=modeCarts\[requested\]/);
});

test("Sale history layout has side-by-side checkout and clear-cart actions", () => {
  assert.match(html, /sale-checkout-actions/);
  assert.match(html, /clearButton\.textContent="CLEAR CART"/);
  assert.match(html, /CHECK OUT SALE/);
  assert.match(html, /clearButton\.addEventListener\("click"/);
});
test("Stock list and Stock-in History buttons reflect the currently open panel", () => {
  assert.match(html, /toggleStockListBtn"\)\.classList\.toggle\("active",opening\)/);
  assert.match(html, /toggleStockHistoryBtn"\)\.classList\.toggle\("active",opening\)/);
  assert.match(html, /stock-view-actions button\.active/);
});

test("Sale PDF sharing requires an explicit Actual or Record calculation choice", () => {
  assert.match(html, /name="historySaleCalculation" value="actual"/);
  assert.match(html, /name="historySaleCalculation" value="record"/);
  assert.match(html, /type==="sale"&&!calculationMode/);
  assert.match(html, /Please choose ACTUAL MODE or RECORD MODE calculations/);
  assert.match(html, /saleCalculationMode==="record"\?getRecordSaleDP\(item\.product\):item\.product\?\.DP/);
  assert.match(html, /pdfDP:isSale&&saleCalculationMode==="record"\?getRecordSaleDP\(item\.product\):item\.product\?\.DP/);
  assert.match(html, /saleCalculationMode\.toUpperCase\(\)/);
  assert.match(html, /RECORD MODE calculations/);
  assert.match(html, /if\(share\.dataset\.historyShare==="sale"\)openHistoryShareDialog\("sale",share\.dataset\.historyId\)/);
});

test("Sale history shows three compact summaries, expands product details, and sorts newest first", () => {
  assert.match(businessSource, /records=\[\.\.\.\(businessData\.sales\|\|\[\]\)\]\.sort\(\(a,b\)=>new Date\(b\.saleDate\|\|b\.createdAt\)/);
  assert.match(businessSource, /limitListTo\(el,3,"auto"\)/);
  assert.match(businessSource, /class="history-summary-toggle" data-history-toggle aria-expanded="false"/);
  assert.match(businessSource, /class="history-detail" id=.*hidden/);
  assert.match(businessSource, /function handleHistoryToggle\(event\)/);
  assert.match(businessSource, /if\(opening\)limitListToTen\(details\)/);
  assert.match(businessSource, /history-product-row/);
  assert.ok(html.includes('$("salesHistoryList").addEventListener("click",handleHistoryToggle);'));
  assert.match(businessSource, /data-sale-action="edit"/);
  assert.match(businessSource, /data-sale-action="delete"/);
});
test("Stock-in history sorts newest first and products alphabetically", () => {
  assert.match(businessSource, /stockIns\|\|\[\]\)\]\.sort\(\(a,b\)=>new Date\(b\.createdAt\)/);
  assert.match(businessSource, /history-product-row/);
  assert.match(businessSource, /\(r\.items\|\|\[\]\)\]\.sort\(\(a,b\)=>String\(a\?\.product\?\.name/);
});

test("Manual search stock status reflects dealer inventory quantities", () => {
  assert.match(html, /manual-search-stock\.in-stock/);
  assert.match(html, /manual-search-stock\.out-of-stock/);
  assert.match(html, /manual-search-result-content/);
  assert.match(html, /name\.textContent = getManualProductDisplayName\(product\)/);
  assert.match(html, /stock\.textContent = stockStatus/);

  const start = html.indexOf("function getManualProductStockStatus(product)");
  const end = html.indexOf("\nfunction ", start + 1);
  assert.ok(start >= 0 && end > start, "Could not locate manual search stock-status helper");
  const context = {
    businessData: {
      inventory: {
        "assure enchant": { quantity: 4 },
        "assure aloe gel": { quantity: 0 },
        "assure face wash": { quantity: -2 }
      }
    },
    normalizeText: value => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, " ").replace(/\\s+/g, " ").trim()
  };
  vm.runInNewContext(html.slice(start, end), context);
  assert.equal(context.getManualProductStockStatus({ name: "Assure Enchant" }), "In-stock");
  assert.equal(context.getManualProductStockStatus({ name: "Assure Aloe Gel" }), "Out of stock");
  assert.equal(context.getManualProductStockStatus({ name: "Assure Face Wash" }), "Out of stock");
  assert.equal(context.getManualProductStockStatus({ name: "Unknown Product" }), "Out of stock");
});

test("Manual product search matches word prefixes only, prioritizes exact names, and sorts alphabetically", () => {
  assert.ok(html.indexOf('class="manual-search-panel"') < html.indexOf('class="camera-scanner-area hidden"'));
  assert.match(html, /grid-template-columns:minmax\(0,4fr\) 40px minmax\(0,1fr\)/);
  assert.match(html, /addEventListener\("input",renderManualProductSearch\)/);
  assert.match(html, /id="showCameraScannerBtn"[^>]*>[\s\S]*?SCAN/);
  assert.match(html, /id="cameraScannerArea" class="camera-scanner-area hidden"/);
  assert.match(html, /handleCameraScannerToggle/);
  assert.match(html, /textContent = "CLOSE"/);
  assert.match(html, /textContent = "SCAN"/);
  assert.match(html, /id="cameraStopConfirmDialog"/);
  assert.match(html, /id="confirmCameraStopBtn">STOP CAMERA/);
  assert.match(html, /id="cancelCameraCloseBtn">CANCEL/);
  assert.match(html, /Select product by SEARCH\/SCAN/);
  assert.doesNotMatch(html, /Point the camera at a product/);

  const closeStart = html.indexOf("function hideCameraScannerArea()");
  const closeEnd = html.indexOf("\nfunction stopCamera(updateStatus", closeStart);
  assert.ok(closeStart >= 0 && closeEnd > closeStart, "Could not locate camera close handlers");
  const cameraElements = new Map();
  const cameraStopCount = { value: 0 };
  const cameraContext = {
    cameraCloseAfterStart: false,
    startingCamera: false,
    stream: null,
    $ (id) {
      const elements = cameraElements;
      if (!elements.has(id)) {
        const classes = new Set(id === "cameraScannerArea" ? ["hidden"] : []);
        elements.set(id, {
          textContent: "",
          attrs: {},
          showModal() { this.modalOpen = true; },
          close() { this.modalOpen = false; },
          classList: {
            contains: value => classes.has(value),
            add: value => classes.add(value),
            remove: value => classes.delete(value)
          },
          setAttribute: (key, value) => { elements.get(id).attrs[key] = value; }
        });
      }
      return elements.get(id);
    },
    stopCamera: () => { cameraStopCount.value++; },
    console
  };
  vm.runInNewContext(html.slice(closeStart, closeEnd), cameraContext);
  cameraContext.handleCameraScannerToggle();
  assert.equal(cameraContext.$("cameraScannerArea").classList.contains("hidden"), false);
  assert.equal(cameraContext.$("showCameraScannerBtn").textContent, "CLOSE");
  cameraContext.handleCameraScannerToggle();
  assert.equal(cameraContext.$("cameraScannerArea").classList.contains("hidden"), true);
  assert.equal(cameraContext.$("showCameraScannerBtn").textContent, "SCAN");

  cameraContext.handleCameraScannerToggle();
  cameraContext.stream = { getTracks: () => [{ readyState: "live" }] };
  cameraContext.handleCameraScannerToggle();
  assert.equal(cameraContext.$("cameraScannerArea").classList.contains("hidden"), false);
  assert.equal(cameraContext.$("cameraStopConfirmDialog").modalOpen, true);
  cameraContext.confirmCameraScannerClose();
  assert.equal(cameraStopCount.value, 1);
  assert.equal(cameraContext.$("cameraScannerArea").classList.contains("hidden"), true);

  cameraContext.handleCameraScannerToggle();
  cameraContext.stream = { getTracks: () => [{ readyState: "ended" }] };
  cameraContext.handleCameraScannerToggle();
  assert.equal(cameraStopCount.value, 2);
  assert.equal(cameraContext.$("cameraScannerArea").classList.contains("hidden"), true);
  assert.match(html, /selectManualProduct\(product\)/);
  assert.doesNotMatch(html, /manualProductSelectBtn|confirmManualProductSelection/);
  assert.match(html, /limitListTo\(results, 5, "auto"\)/);
  assert.match(html, /overscroll-behavior:auto/);
  assert.match(html, /\.outstanding-sales-rows\{[^}]*overscroll-behavior:contain/);
  assert.match(html, /let currentMode = "selling"/);
  assert.match(html, /setBusinessMode\(cart.length \? cartMode : "selling"\)/);
  assert.match(html, /id="sellingModeBtn" class="active"/);

  const start = html.indexOf("function findManualProductMatches(query)");
  const end = html.indexOf("\nfunction renderManualProductSearch()", start);
  assert.ok(start >= 0 && end > start, "Could not locate manual product matching function");
  const context = {
    products: [
      { name: "Aloe Vera Vestige Gel" },
      { name: "Vestige Aloe Vera Gel" },
      { name: "Best Vestige Shampoo" },
      { name: "Vespa Body Lotion" },
      { name: "Assure Enchant" },
      { name: "Vestige Face Wash" },
      { name: "Ves" }
    ],
    normalizeText: value => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim()
  };
  vm.runInNewContext(html.slice(start, end), context);
  const names = JSON.parse(JSON.stringify(
    context.findManualProductMatches("ves").map(item => item.name)
  ));
  assert.deepEqual(names, [
    "Ves",
    "Aloe Vera Vestige Gel",
    "Best Vestige Shampoo",
    "Vespa Body Lotion",
    "Vestige Aloe Vera Gel",
    "Vestige Face Wash"
  ]);
  const multiWordNames = JSON.parse(JSON.stringify(
    context.findManualProductMatches("ves gel").map(item => item.name)
  ));
  assert.deepEqual(multiWordNames, [
    "Aloe Vera Vestige Gel",
    "Vestige Aloe Vera Gel"
  ]);
});

test("Sale History viewport is sized to exactly the first three visible cards", () => {
  assert.match(html, /function limitListToThreeHistoryCards\(el\)/);
  assert.match(html, /const firstThreeHeight=cards\.slice\(0,3\)\.reduce/);
  assert.match(html, /const viewportHeight=Math\.ceil\(firstThreeHeight\+gap\*2\)/);
  assert.match(html, /el\.style\.height=viewportHeight\+"px"/);
  assert.match(html, /el\.style\.gridAutoRows="max-content"/);
  assert.match(html, /limitListToThreeHistoryCards\(el\)/);
  assert.match(html, /function showSellingView\(view\)[\s\S]*?limitListToThreeHistoryCards\(\$\("salesHistoryList"\)\)/);
});

test("Sale History is placed below the cart and its controls bind after insertion", () => {
  const sectionInsert = html.indexOf('$("cartSection").insertAdjacentElement("afterend",section)');
  const saleShareListener = html.indexOf('$("shareSaleHistoryBtn").addEventListener');
  const stockShareListener = html.indexOf('$("shareStockHistoryBtn").addEventListener');
  assert.ok(sectionInsert >= 0, "Sale History section must be inserted below the cart");
  assert.ok(saleShareListener > sectionInsert, "Sale History share listener must bind after insertion");
  assert.ok(stockShareListener > sectionInsert, "Stock-in history share listener must bind after insertion");
});

test("Stock action row has the requested 40/40/20 layout and stock PDFs", () => {
  assert.match(html, /\.stock-action-row\{display:grid;grid-template-columns:2fr 2fr 1fr/);
  assert.match(html, /id="shareStockBtn"/);
  assert.match(html, /id="shareStockHistoryBtn"/);
  assert.match(html, /id="clearStockBtn" class="clear-stock-btn"/);
  assert.match(html, /async function shareCurrentStockPdf/);
});
test("Sale and Stock-in histories expose individual and date-range PDF sharing", () => {
  assert.match(html, /id="shareStockHistoryBtn"/);
  assert.match(html, /id="shareSaleHistoryBtn"/);
  assert.match(html, /data-history-share="stock"/);
  assert.match(html, /data-history-share="sale"/);
  assert.match(html, /id="historyShareFrom"/);
  assert.match(html, /id="historyShareTo"/);
  assert.match(html, /async function shareHistoryPdf/);
  assert.match(html, /navigator\.share/);
  assert.match(html, /doc\.output\("blob"\)/);
  assert.match(html, /historyLocalDate\(d\)>=range\.from&&historyLocalDate\(d\)<=range\.to/);
});

test("Shared PDFs use the pale-green live-cart snapshot with transaction metadata", () => {
  assert.match(html, /function createCartImage\(cartData, includeLayout = false\)/);
  assert.match(html, /#eef6ee/);
  assert.match(html, /#c6d9cc/);
  assert.match(html, /Cart Summary/);
  assert.match(html, /const width=1024,padding=32,cw=width-padding\*2/);
  assert.match(html, /Quantity/);
  assert.match(html, /Total Value/);
  assert.match(html, /totalValue=unitDP\*q/);
  assert.match(html, /formatMoney\(totalValue\)/);
  assert.match(html, /const columns=\{info:586,quantity:218,total:156\}/);
  const pdfSource=html.slice(html.indexOf("function createCartImage("),html.indexOf("async function pdfAddCartSnapshot("));
  assert.doesNotMatch(pdfSource, /availableStock|Available Stock|available:/i);
  assert.match(pdfSource, /c\.fillText\(String\(q\),xQty\+columns\.quantity\/2,y\+h\/2\+10\)/);
  assert.match(html, /maxW=pageW-margin\*2,maxH=pageH-margin\*2/);
  assert.match(html, /pageContext\.drawImage\(crop,\(pageCanvas\.width-drawW\)\/2,0,drawW,drawH\)/);
  assert.match(html, /Customer: /);
  // Simpler icon UI: icon buttons keep accessible names and existing hooks.
  assert.match(html, /aria-label="'\+escapeHtml\(label\)\+'"/);
  assert.match(html, /data-sale-action="edit"/);
  assert.match(html, /data-sale-action="delete"/);
  assert.match(html, /data-action="toggle-free"/);
  assert.match(html, /function setupSimplifiedUI\(\)/);
  assert.match(html, /id="floatingSearchBtn"|fab\.id="floatingSearchBtn"/);
  assert.match(html, /id="clearStockBtn" class="clear-stock-btn"/);
  assert.match(html, /id="exportBackupBtn"/);
  assert.match(html, /Payment: /);
  assert.match(html, /Cart Summary/);
  assert.match(html, /Paid: /);
  assert.match(html, /Free qty/);
  assert.match(html, /async function pdfAddCartSnapshot\(doc,data\)/);
  assert.match(html, /const detailY=55\+names\.length\*36\+10/);
  assert.match(html, /contentBottom\+24/);
  assert.match(html, /PAYMENT STATUS:/);
  assert.match(html, /STOCK REFERENCE:/);
});

test("All PDF exports use cart snapshot layout and the requested filenames", () => {
  assert.match(html, /function pdfStartPage\(/);
  assert.match(html, /function pdfShareOrDownload\(/);
  assert.ok(html.includes('filename=label+"_"+(isSale?"SALE":"STOCK")+"_"+stamp+".PDF"'));
  assert.ok(html.includes('(isSale?"SALE":"STOCK")+"_HISTORY_"+dateRange+".PDF"'));
  assert.match(html, /pdfDateStamp\(date\)/);
  assert.match(html, /_TO_/);
  assert.match(html, /async function pdfAddCartSnapshot/);
  assert.match(html, /const cardBounds=\[\]/);
  assert.match(html, /cardBounds\.push\(\{top:y,bottom:y\+h\}\)/);
  assert.match(html, /const layout=await createCartImage\(data,true\)/);
  assert.match(html, /for\(let start=0;start<cardBounds\.length;start\+=7\)/);
  assert.match(html, /cardBounds\[end-1\]\.bottom\+pad/);
  assert.match(html, /pages\.push\(\{top:Math\.max\(0,summaryTop-pad\),bottom:source\.height\}\)/);
  assert.match(html, /crop\.getContext\("2d"\)\.drawImage\(source,0,page\.top,width,cropH,0,0,width,cropH\)/);
  assert.match(html, /pageCanvas\.width=width/);
  assert.match(html, /pageCanvas\.height=Math\.ceil\(width\*maxH\/maxW\)/);
  assert.match(html, /doc\.addImage\(finalUrl,"PNG",margin,margin,maxW,maxH\)/);
  assert.match(html, /doc\.output\("blob"\)/);
});
test("All warning and confirmation prompts use the app's themed dialog, not browser dialogs", () => {
  assert.doesNotMatch(html, /\b(?:alert|confirm|prompt)\s*\(/);
  assert.match(businessSource, /function showAppDialog\(/);
  assert.match(businessSource, /function showAppAlert\(/);
  assert.match(businessSource, /function showAppConfirm\(/);
  assert.match(html, /\.app-dialog-panel/);
  assert.match(html, /var\(--panel\)/);
});
test("Sale History typography matches the larger Stock-in History details", () => {
  assert.match(html, /\.sale-history-list \.history-card strong\{font-size:15px\}/);
  assert.match(html, /\.sale-history-list \.history-card small\{font-size:13px\}/);
  assert.match(html, /\.sale-history-list \.history-detail\{font-size:15px;line-height:1\.6/);
});


test("PDF filename formats retain sale/customer and stock/reference conventions", () => {
  assert.match(html, /function pdfFilenamePart\(value,fallback\)/);
  assert.ok(html.includes('filename=label+"_"+(isSale?"SALE":"STOCK")+"_"+stamp+".PDF"'));
  assert.match(html, /\(isSale\?"SALE":"STOCK"\)\+"_HISTORY_"\+dateRange\+"\.PDF"/);
  assert.match(html, /PAYMENT STATUS:/);
  assert.match(html, /STOCK REFERENCE:/);
});


test("Top 10 button replaces the Telugu toggle; Telugu names stay display-only", () => {
  assert.ok(html.includes("grid-template-columns:minmax(0,4fr) 40px minmax(0,1fr)"));
  assert.ok(html.includes('id="topSellersBtn"'));
  assert.ok(!html.includes('id="searchLanguageToggleBtn"'));
  assert.ok(!html.includes("psv-search-language"));
  assert.ok(html.includes("name.textContent = getManualProductDisplayName(product)"));
  const searchStart = html.indexOf("function findManualProductMatches(query)");
  const searchEnd = html.indexOf("\nfunction getManualProductStockStatus", searchStart);
  assert.ok(searchStart >= 0 && searchEnd > searchStart);
  assert.ok(html.slice(searchStart, searchEnd).includes("normalizeText(product.name)"));
  assert.ok(html.includes('<script src="telugu-product-names.js"></script>'));
  assert.ok(teluguNames.includes('"assure enchant talc 100g": "అష్యూర్ ఎన్‌చాంట్ టాల్క్ 100 జి"'));
  assert.ok(teluguNames.includes('"vestige kido shake": "వెస్టిజ్ కిడో షేక్"'));
  assert.equal((teluguNames.match(/^  "/gm) || []).length, 192);
});

test("Top 10 sellers rank by paid units, show record DP, and change nothing", () => {
  const x = createHarness();
  const line = (name, dp, quantity, freeQuantity = 0) => ({ key: name.toLowerCase(), product: { name, DP: dp, MRP: dp + 50, pv: 1 }, quantity, freeQuantity });
  const sales = [
    { id: "1", createdAt: "2026-12-01T10:00:00Z", items: [line("Alpha", 101, 3), line("Beta", 200, 5, 2)] },
    { id: "2", createdAt: "2026-12-02T10:00:00Z", items: [line("alpha", 103, 4), line("Gamma", 50, 1), line("Assure Hair Shampoo 200ML", 166, 2)] }
  ];
  for (let i = 0; i < 12; i++) sales.push({ id: "x" + i, createdAt: "2026-12-03T10:00:00Z", items: [line("Filler " + i, 10, 1)] });
  const before = JSON.stringify(sales);
  const top = x.context.buildTopSellers(sales, 10);
  assert.equal(top.length, 10);
  assert.deepStrictEqual([top[0].name, top[0].sold, top[0].dp], ["alpha", 7, 110]);
  assert.deepStrictEqual([top[1].name, top[1].sold, top[1].free], ["Beta", 5, 2]);
  assert.equal(top[2].name, "Assure Hair Shampoo 200ML");
  assert.equal(top[2].dp, 200);
  assert.equal(x.context.buildTopSellers([], 10).length, 0);
  assert.equal(JSON.stringify(sales), before);
  assert.ok(html.includes("function showTopSellers()") && html.includes("getTeluguProductName(r.name)"));
  assert.ok(html.includes("selectManualProduct(catalogueProductFor(r))"));
  assert.ok(!html.includes("top10-rank"));
});


test("Numeric manual search matches DP or MRP within plus or minus ten, nearest first", () => {
  const start = html.indexOf("function findManualProductMatches(query)");
  const end = html.indexOf("\nfunction ", start + 1);
  assert.ok(start >= 0 && end > start, "Could not locate manual product search function");
  const source = html.slice(start, end);
  const sandbox = { normalizeText: value => String(value || "").toLowerCase(), products: [
    { name: "DP exact", DP: 200, MRP: 250 },
    { name: "MRP near", DP: 150, MRP: 205 },
    { name: "DP lower edge", DP: 190, MRP: 260 },
    { name: "Outside range", DP: 211, MRP: 300 }
  ] };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  assert.deepEqual(Array.from(sandbox.findManualProductMatches("200"), p => p.name), ["DP exact", "MRP near", "DP lower edge"]);
  assert.deepEqual(Array.from(sandbox.findManualProductMatches("₹200"), p => p.name), ["DP exact", "MRP near", "DP lower edge"]);
});

test("Sale history PDF can include the paid amount inside the Cart Summary only", () => {
  assert.ok(html.includes('name="historyPaymentTracking" value="yes"'));
  assert.ok(html.includes('name="historyPaymentTracking" value="no"'));
  assert.ok(html.includes('includePaymentTracking==="yes"'));
  assert.ok(html.includes("?{paid:salePaidAmount(record),balance:saleBalance(record)}:null"));
  const pdfSource = html.slice(html.indexOf("function createCartImage("), html.indexOf("async function pdfAddCartSnapshot("));
  assert.ok(pdfSource.includes('summary("Paid amount",formatCartMoney(paymentSummary.paid)'));
  assert.ok(pdfSource.includes('summary("Balance due"'));
  assert.ok(pdfSource.indexOf('"Total Sale Value"') < pdfSource.indexOf('"Paid amount"'));
  assert.ok(pdfSource.indexOf('"Paid amount"') < pdfSource.indexOf('summary("Total PV"'));
  assert.ok(!pdfSource.includes("Payment Tracking"));
  assert.ok(!pdfSource.includes("Amount given"));
  assert.ok(pdfSource.includes("summaryH=(isSale?450:375)+trackingPanelHeight"));
});

test("Sale PDF payment status and date are laid out on separate lines", () => {
  assert.ok(html.includes('c.fillText("Payment: "'));
  assert.ok(html.includes('c.fillText("Sale Date: "'));
  assert.ok(html.includes('padding+10,y+78'));
  assert.ok(html.includes('padding+10,y+120'));
  assert.ok(!html.includes('c.fillText("|",padding+230,y+78)'));
});

test("Checkout retains selected Actual or Record mode for the next sale", () => {
  const checkoutStart = html.indexOf("function completeSaleCheckout(");
  const checkoutEnd = html.indexOf("async function deleteSale(", checkoutStart);
  assert.ok(checkoutStart >= 0 && checkoutEnd > checkoutStart, "Could not locate sale checkout function");
  const checkout = html.slice(checkoutStart, checkoutEnd);
  assert.doesNotMatch(checkout, /saleType="actual"/);
});

test("Theme button cycles through 12 themes in a circle and every theme has styles", () => {
  const block = html.slice(html.indexOf("const THEMES=["), html.indexOf("function themeById"));
  const ids = [...block.matchAll(/\{id:"([a-z]+)",name:"([^"]+)",mode:"(light|dark)"/g)].map(m => m[1]);
  assert.strictEqual(ids.length, 12);
  assert.strictEqual(new Set(ids).size, 12);
  assert.deepStrictEqual(ids.slice(0, 2), ["light", "dark"]);
  for (const id of ids.slice(2)) assert.ok(html.includes(':root[data-theme="' + id + '"]'), "missing CSS for " + id);
  const next = id => ids[(ids.indexOf(id) + 1) % ids.length];
  let id = "light";
  const seen = [];
  for (let i = 0; i < 12; i++) { seen.push(id); id = next(id); }
  assert.strictEqual(id, "light");
  assert.strictEqual(new Set(seen).size, 12);
  // one click listener only, and the saved choice is validated against the list
  assert.strictEqual((html.match(/\$\("themeToggleBtn"\)\.addEventListener/g) || []).length, 1);
  assert.ok(html.includes('THEMES.some(t=>t.id===saved)'));
  assert.ok(html.includes('id="themeToggleBtn"') && html.includes('aria-label="Theme"'));
});

test("Wholesaler account: Stock Amount deducts free items at DP, oldest stock first, payments settle oldest first", () => {
  const x = createHarness();
  const prod = (name, dp) => ({ name, DP: dp, MRP: dp + 50, pv: 1 });
  const line = (key, dp, quantity, freeQuantity = 0) => ({ key, product: prod(key, dp), quantity, freeQuantity });
  const data = {
    schemaVersion: 1, inventory: {}, stockClears: [],
    stockIns: [
      { id: "A", name: "Stock-in", createdAt: "2026-11-01T10:00:00Z", items: [line("p1", 100, 10), line("p2", 200, 5)] },
      { id: "B", name: "Stock-in", createdAt: "2026-11-10T10:00:00Z", items: [line("p1", 100, 10)] }
    ],
    sales: [
      { id: "s1", saleType: "actual", createdAt: "2026-11-05T10:00:00Z", items: [line("p1", 100, 4, 1), line("p2", 200, 2)] },
      { id: "s2", saleType: "actual", createdAt: "2026-11-12T10:00:00Z", items: [line("p1", 100, 6, 2)] },
      { id: "s3", saleType: "record", stockDeducted: false, createdAt: "2026-11-13T10:00:00Z", items: [line("p1", 100, 1, 3)] }
    ],
    wholesalerPayments: [{ id: "w1", date: "2026-12-05", amount: 1500 }]
  };
  const before = JSON.stringify(data);
  const m = x.context.buildWholesalerAccount(data, "2026-12-21");
  assert.equal(JSON.stringify(data), before, "calculation must not change data");
  const [a, b] = m.entries;
  assert.deepStrictEqual([a.stockValue, a.freeCredit, a.stockAmount], [2000, 100, 1900]);
  assert.deepStrictEqual([b.stockValue, b.freeCredit, b.stockAmount], [1000, 200, 800]);
  assert.deepStrictEqual([a.paid, a.due, a.status], [1500, 400, "part"]);
  assert.deepStrictEqual([b.paid, b.due, b.status], [0, 800, "unpaid"]);
  assert.equal(m.stockAmountTotal, 2700);
  assert.equal(m.owed, 1200);
  assert.equal(m.paidThisMonth, 1500);
  assert.equal(m.advance, 0);
  const pv = x.context.previewWholesalerPayment(m, 1000);
  assert.equal(pv.lines.length, 2);
  assert.deepStrictEqual([pv.lines[0].apply, pv.lines[0].dueAfter, pv.lines[1].apply, pv.lines[1].dueAfter], [400, 0, 600, 200]);
  assert.equal(x.context.previewWholesalerPayment(m, 1500).extra, 300);
  const over = x.context.buildWholesalerAccount(Object.assign({}, data, { wholesalerPayments: [{ id: "w", date: "2026-12-05", amount: 3000 }] }), "2026-12-21");
  assert.deepStrictEqual([over.owed, over.advance, over.entries[0].status, over.entries[1].status], [0, 300, "paid", "paid"]);
  const none = x.context.buildWholesalerAccount({ stockIns: [], sales: [] }, "2026-12-21");
  assert.deepStrictEqual([none.owed, none.entries.length], [0, 0]);
});

test("Wholesaler account: Clear Stock closes older stock so later free units are unmatched", () => {
  const x = createHarness();
  const line = (quantity, freeQuantity = 0) => ({ key: "p1", product: { name: "P1", DP: 100, MRP: 150, pv: 1 }, quantity, freeQuantity });
  const m = x.context.buildWholesalerAccount({
    stockIns: [{ id: "A", createdAt: "2026-11-01T10:00:00Z", items: [line(10)] }],
    stockClears: [{ createdAt: "2026-11-02T10:00:00Z" }],
    sales: [{ id: "s", saleType: "actual", createdAt: "2026-11-03T10:00:00Z", items: [line(0, 1)] }]
  }, "2026-12-21");
  assert.equal(m.entries[0].freeCredit, 0);
  assert.equal(m.unmatchedFree, 1);
});

test("Wholesaler breakdown adds up to total intake (opening + entries = sold before + sold + free + cleared + shelf)", () => {
  const x = createHarness();
  const line = (quantity, freeQuantity = 0) => ({ key: "p1", product: { name: "P1", DP: 100, MRP: 150, pv: 1 }, quantity, freeQuantity });
  const stock = (id, at, q) => ({ id, name: id, createdAt: at, items: [line(q)] });
  // His example: opening 20,000; entries 30,000 + 20,000 + 30,000; 500 units sold; 300 on the shelf; 30,000 paid
  const data = {
    stockIns: [stock("A", "2026-11-01T10:00:00Z", 300), stock("B", "2026-11-02T10:00:00Z", 200), stock("C", "2026-11-03T10:00:00Z", 300)],
    stockClears: [],
    sales: [{ id: "s", saleType: "actual", createdAt: "2026-11-05T10:00:00Z", saleDate: "2026-11-05", customerName: "R", total: 50000, paymentEntries: [{ date: "2026-11-05", amount: 30000 }], items: [line(500)] }],
    wholesalerOpening: { amount: 20000, date: "2026-10-01" },
    wholesalerPayments: [{ id: "w1", date: "2026-12-01", amount: 30000, createdAt: "2026-12-01T10:00:00Z" }]
  };
  const m = x.context.buildWholesalerAccount(data, "2026-12-21");
  const P = JSON.parse(JSON.stringify(m.parts));
  assert.equal(P.intake, 100000);
  assert.equal(P.openingBalance, 20000);
  assert.equal(P.entriesValue, 80000);
  assert.equal(P.soldValue, 50000);
  assert.equal(P.shelfValue, 30000);
  assert.equal(P.gap, 0);
  assert.equal(m.owed, 70000); // opening balance is still unpaid
  assert.equal(m.customersOwe, 20000); // from sales entered in the app only
  assert.equal(P.salesTotal - P.salesReceived, 20000);
});

test("Wholesaler pays only for sold stock: shelf stock is 'pay when sold'", () => {
  const x = createHarness();
  const line = (quantity, freeQuantity = 0) => ({ key: "p1", product: { name: "P1", DP: 100, MRP: 150, pv: 1 }, quantity, freeQuantity });
  const data = {
    stockIns: [{ id: "A", createdAt: "2026-11-01T10:00:00Z", items: [line(300)] }, { id: "B", createdAt: "2026-11-02T10:00:00Z", items: [line(200)] }, { id: "C", createdAt: "2026-11-03T10:00:00Z", items: [line(300)] }],
    stockClears: [],
    sales: [{ id: "s", saleType: "actual", createdAt: "2026-11-05T10:00:00Z", total: 50000, paymentEntries: [{ date: "2026-11-05", amount: 30000 }], items: [line(500)] }],
    wholesalerOpening: { amount: 20000, date: "2026-10-01" },
    wholesalerPayments: [{ id: "w1", date: "2026-12-01", amount: 30000, createdAt: "2026-12-01T10:00:00Z" }]
  };
  const m = x.context.buildWholesalerAccount(data, "2026-12-21");
  assert.equal(m.dueNow, 40000); // opening 20,000 + sold 50,000 - paid 30,000
  assert.equal(m.payLater, 30000); // shelf stock
  assert.equal(m.owed, 70000); // total incl. shelf (statement label unchanged)
  assert.equal(m.netNow, -20000); // customers owe 20,000, owed now 40,000
  const none = x.context.buildWholesalerAccount({ stockIns: [data.stockIns[0]], sales: [], wholesalerPayments: [] }, "2026-12-21");
  assert.deepStrictEqual([none.dueNow, none.payLater], [0, 30000]);
  const over = x.context.buildWholesalerAccount(Object.assign({}, data, { wholesalerPayments: [{ id: "w", date: "2026-12-01", amount: 90000, createdAt: "2026-12-01T10:00:00Z" }] }), "2026-12-21");
  assert.equal(over.dueNow, 0);
  assert.ok(html.includes("= You owe wholesaler now") && html.includes("not owed yet, pay when sold"));
});

test("Wholesaler card: calculation is rolled up under the red number, with divider lines and coloured amounts", () => {
  for (const needle of ['<details class="ws-roll"><summary>', "Tap to see how this adds up", ".ws-part{background:var(--secondary-bg)", ".ws-row.c-g b", ".ws-row.c-r b", ".ws-row.c-b b"]) assert.ok(html.includes(needle), "missing " + needle);
  const note = html.indexOf('class="ws-note ws-net-note"'), end = html.indexOf("</details>'+", note), pay = html.indexOf('id="wholesalerPayBtn"', note);
  assert.ok(note > 0 && end > note && pay > end, "buttons must sit after the rolled-up section");
});

test("Record sales: wholesaler side counts DP value only; the mark-up is the dealer's saving", () => {
  const x = createHarness();
  const line = (quantity) => ({ key: "p1", product: { name: "P1", DP: 96, MRP: 150, pv: 1 }, quantity, freeQuantity: 0 });
  const data = {
    stockIns: [{ id: "A", createdAt: "2026-11-01T10:00:00Z", items: [line(10)] }],
    stockClears: [],
    sales: [
      { id: "r", saleType: "record", stockDeducted: true, createdAt: "2026-11-02T10:00:00Z", customerName: "R", total: 200, paymentEntries: [{ date: "2026-11-02", amount: 150 }], items: [line(2)] },
      { id: "a", saleType: "actual", createdAt: "2026-11-03T10:00:00Z", customerName: "S", total: 96, paymentEntries: [], items: [line(1)] }
    ],
    wholesalerPayments: []
  };
  const m = x.context.buildWholesalerAccount(data, "2026-12-21");
  assert.equal(x.context.saleDpValue(data.sales[0]), 192);
  assert.equal(x.context.saleRecordSaving(data.sales[0]), 8);
  assert.equal(x.context.saleRecordSaving(data.sales[1]), 0);
  assert.equal(m.parts.salesTotal, 288); // 192 + 96
  assert.equal(m.parts.salesFullTotal, 296);
  assert.equal(m.customersOwe, 138); // (192-150) + 96: received money covers the DP part first
  assert.equal(m.customersOweFull, 146); // what customers really owe, including mark-up
  assert.ok(html.includes("Saved with Record Sales") && html.includes("salesSavedValue"));
});

test("Wholesaler breakdown: free items, Clear Stock and sale-before-stock-in still balance", () => {
  const x = createHarness();
  const line = (quantity, freeQuantity = 0) => ({ key: "p1", product: { name: "P1", DP: 100, MRP: 150, pv: 1 }, quantity, freeQuantity });
  const data = {
    stockIns: [{ id: "A", createdAt: "2026-11-01T10:00:00Z", items: [line(10)] }, { id: "B", createdAt: "2026-11-10T10:00:00Z", items: [line(4)] }],
    stockClears: [{ createdAt: "2026-11-08T10:00:00Z" }],
    sales: [
      { id: "s1", saleType: "actual", createdAt: "2026-11-02T10:00:00Z", total: 300, items: [line(2, 1)] },
      { id: "s2", saleType: "actual", createdAt: "2026-11-09T10:00:00Z", total: 100, items: [line(1)] }
    ]
  };
  const P = JSON.parse(JSON.stringify(x.context.buildWholesalerAccount(data, "2026-12-21").parts));
  assert.equal(P.soldValue, 300);
  assert.equal(P.freeValue, 100);
  assert.equal(P.clearedValue, 700);
  assert.equal(P.unmatchedSold, 0);
  assert.equal(P.shelfValue, 300); // entry B has 4 units; the one sold before B was created is settled against it
  assert.equal(P.intake, 1400);
  assert.equal(P.gap, 0);
});

test("Wholesaler card renders the Layout A breakdown with a tie-out line", () => {
  for (const needle of ["Total intake stock value", "Where the stock went (stock value)", "Sold since the app", "On the shelf now", "Matches total intake", "Does not match total intake", "= You owe wholesaler now", "= Customers owe you"]) assert.ok(html.includes(needle), "missing " + needle);
});

test("Wholesaler payments are validated, normalised and wired to the Stock tab", () => {
  assert.ok(html.includes("d.wholesalerPayments!==undefined"));
  assert.ok(html.includes("copy.wholesalerPayments=") );
  assert.ok(html.includes('id="toggleWholesalerBtn"') && html.includes('id="wholesalerPanel"'));
  assert.ok(html.includes("Delete this wholesaler payment?"));
  assert.ok(html.includes("function openWholesalerPayDialog(editId)"));
});

test("Wholesaler extras: opening balance, free breakdown, net position, statement rows", () => {
  const x = createHarness();
  const line = (key, name, dp, quantity, freeQuantity = 0) => ({ key, product: { name, DP: dp, MRP: dp + 50, pv: 1 }, quantity, freeQuantity });
  const data = {
    stockIns: [{ id: "A", name: "Stock-in", createdAt: "2026-11-01T10:00:00Z", items: [line("p1", "Shampoo", 100, 10), line("p2", "Soap", 20, 10)] }],
    stockClears: [],
    sales: [
      { id: "s1", saleType: "actual", createdAt: "2026-11-05T10:00:00Z", saleDate: "2026-11-05", customerName: "Ravi K", total: 500, paymentEntries: [{ date: "2026-11-05", amount: 100 }], items: [line("p1", "Shampoo", 100, 3, 2), line("p2", "Soap", 20, 1, 1)] }
    ],
    wholesalerOpening: { amount: 500, date: "2026-10-01", note: "Old balance" },
    wholesalerPayments: [{ id: "w1", date: "2026-12-01", amount: 600, mode: "upi", note: "Ref 123", createdAt: "2026-12-01T10:00:00Z" }]
  };
  const m = x.context.buildWholesalerAccount(data, "2026-12-21");
  assert.equal(m.entries[0].id, "opening");
  assert.deepStrictEqual([m.entries[0].stockAmount, m.entries[0].paid, m.entries[0].status], [500, 500, "paid"]);
  const a = m.entries[1];
  assert.deepStrictEqual([a.stockValue, a.freeCredit, a.stockAmount, a.paid, a.due], [1200, 220, 980, 100, 880]);
  assert.equal(JSON.stringify(a.freeLines.map(l => [l.name, l.units, l.amount])), JSON.stringify([["Shampoo", 2, 200], ["Soap", 1, 20]]));
  assert.equal(m.stockAmountTotal, 1480);
  assert.equal(m.owed, 880);
  assert.equal(m.customersOwe, 220); // DP value of the sale (320) minus the 100 received
  assert.equal(m.net, 220 - 880);
  assert.equal(m.changes.length, 0, "legacy payments without a snapshot never warn");
  const st = x.context.buildWholesalerStatement(data, "2026-12-21");
  assert.equal(st.entries.length, 2);
  assert.deepStrictEqual([st.payments[0].amount, st.payments[0].mode, st.payments[0].note], [600, "upi", "Ref 123"]);
  assert.equal(JSON.stringify(st.summary.map(r => r[0])), JSON.stringify(["Total Stock Amount", "Paid so far", "Owed to wholesaler"]));
});

test("Wholesaler warning appears when a paid entry's Stock Amount changes and clears after Got it", () => {
  const x = createHarness();
  const line = (quantity, freeQuantity = 0) => ({ key: "p1", product: { name: "P1", DP: 100, MRP: 150, pv: 1 }, quantity, freeQuantity });
  const data = {
    stockIns: [{ id: "A", name: "Stock-in", createdAt: "2026-11-01T10:00:00Z", items: [line(10)] }],
    stockClears: [],
    sales: [],
    wholesalerPayments: [{ id: "w1", date: "2026-11-20", amount: 1000, createdAt: "2026-11-20T10:00:00Z", amounts: { A: 1000 } }]
  };
  assert.equal(x.context.buildWholesalerAccount(data, "2026-12-21").changes.length, 0);
  data.sales.push({ id: "s", saleType: "actual", createdAt: "2026-11-25T10:00:00Z", items: [line(0, 2)] });
  const m = x.context.buildWholesalerAccount(data, "2026-12-21");
  assert.equal(m.changes.length, 1);
  assert.deepStrictEqual([m.changes[0].was, m.changes[0].now], [1000, 800]);
  assert.equal(m.advance, 200);
  data.wholesalerAck = { A: { amount: 800, at: "2026-12-22T10:00:00Z" } };
  assert.equal(x.context.buildWholesalerAccount(data, "2026-12-21").changes.length, 0);
  data.sales.push({ id: "s2", saleType: "actual", createdAt: "2026-12-23T10:00:00Z", items: [line(0, 1)] });
  assert.equal(x.context.buildWholesalerAccount(data, "2026-12-21").changes.length, 1);
});

test("Wholesaler extras are validated and wired to the UI", () => {
  for (const needle of ["d.wholesalerOpening!==undefined", "d.wholesalerAck!==undefined", 'id="wholesalerStatementBtn"', "function shareWholesalerStatement()", "function openWholesalerOpeningDialog()", "function acknowledgeWholesalerChanges()", 'data-ws-edit="', "Customers owe you", 'id="wsPayMode"']) assert.ok(html.includes(needle), "missing " + needle);
});

test("Combine entries tool is removed but combined entries still show their note", () => {
  for (const needle of ["data-merge-stock-ins", "openMergeStockInsDialog", "function mergeStockIns", 'id="mergeBackup"']) assert.ok(!html.includes(needle), "should be gone: " + needle);
  assert.ok(html.includes("Combined from "));
});

test("Cloud usage meter uses the Worker limit with 70% and 90% thresholds", () => {
  const x = createHarness(), L = x.context.cloudUsage(0).limit;
  assert.equal(L, 899744);
  assert.equal(x.context.cloudUsage(0).level, "ok");
  assert.equal(x.context.cloudUsage(Math.floor(L * 0.69)).level, "ok");
  assert.equal(x.context.cloudUsage(Math.ceil(L * 0.7)).level, "warn");
  assert.equal(x.context.cloudUsage(Math.ceil(L * 0.9)).level, "error");
  assert.equal(x.context.cloudUsage(L / 2).percent, 50);
  assert.equal(x.context.cloudUsage("bad").bytes, 0);
});

function checkFixture() {
  const prod = (name, dp) => ({ name, DP: dp, MRP: dp + 50, pv: 1 });
  const line = (key, dp, quantity, freeQuantity = 0) => ({ key, product: prod(key, dp), quantity, freeQuantity });
  return {
    schemaVersion: 1, stockClears: [],
    inventory: { p1: { product: prod("p1", 100), quantity: 5 } },
    stockIns: [{ id: "A", name: "Stock-in", createdAt: "2026-11-01T10:00:00Z", items: [line("p1", 100, 10)] }],
    sales: [{ id: "s1", saleType: "actual", createdAt: "2026-11-05T10:00:00Z", total: 400, payments: [], items: [line("p1", 100, 4, 1)] }]
  };
}

test("Data check: consistent data reports no errors and does not change the data", () => {
  const x = createHarness(), data = checkFixture(), before = JSON.stringify(data);
  const r = x.context.runDataChecks(data, { nowMs: Date.parse("2026-12-01T00:00:00Z"), todayText: "2026-12-01" });
  assert.equal(JSON.stringify(data), before);
  assert.equal(r.errors, 0);
  assert.ok(r.ok >= 2);
});

test("Data check: tampered stock, duplicate ids, overpaid sale and bad format are reported", () => {
  const x = createHarness(), opts = { nowMs: Date.parse("2026-12-01T00:00:00Z"), todayText: "2026-12-01" };
  const tampered = checkFixture(); tampered.inventory.p1.quantity = 9;
  assert.ok(x.context.runDataChecks(tampered, opts).items.some(i => i.level === "error" && /differs from history/.test(i.title)));
  const dup = checkFixture(); dup.sales.push(JSON.parse(JSON.stringify(dup.sales[0])));
  assert.ok(x.context.runDataChecks(dup, opts).items.some(i => i.level === "error" && /Duplicate/.test(i.title)));
  const over = checkFixture(); over.sales[0].paymentEntries = [{ id: "p", amount: 99999, date: "2026-11-06" }];
  assert.ok(x.context.runDataChecks(over, opts).warnings >= 1);
  const bad = x.context.runDataChecks({ nope: true }, opts);
  assert.equal(bad.errors, 1);
});

test("Data check: cloud usage is reported only when a size is given", () => {
  const x = createHarness(), opts = { nowMs: Date.parse("2026-12-01T00:00:00Z"), todayText: "2026-12-01" };
  assert.ok(!x.context.runDataChecks(checkFixture(), opts).items.some(i => /Cloud storage/.test(i.title)));
  const hi = x.context.runDataChecks(checkFixture(), Object.assign({ cloudBytes: 850000 }, opts));
  assert.ok(hi.items.some(i => i.level === "error" && /Cloud storage/.test(i.title)));
});

test("Reliability: libraries load on demand, service worker is registered, version and check button exist", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const head = html.slice(0, html.indexOf("</head>"));
  assert.ok(!/<script[^>]+src=["']https?:\/\/cdn\.jsdelivr/.test(head), "no blocking CDN script in head");
  assert.ok(html.includes("ensurePdfLibrary") && html.includes("ensureOcrLibrary"));
  assert.ok(!/typeof window\.jspdf\s*===\s*["']undefined["']/.test(html));
  assert.ok(html.includes('serviceWorker.register("sw.js")'));
  for (const id of ['id="checkDataBtn"', 'id="cloudUsageBox"', 'id="appVersion"']) assert.ok(html.includes(id), id);
  assert.match(html, /const APP_VERSION="\d{4}\.\d{2}\.\d{2}-\d+"/);
  const sw = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
  assert.ok(sw.includes("cdn.jsdelivr.net") && sw.includes("product-scanner-v3"));
});

test("Stock trail: stored 'before' is exact, only a product's oldest entry is approximate, later ones are exact", () => {
  const x = createHarness();
  const prod = n => ({ name: n, DP: 100, MRP: 150, pv: 1 });
  const line = (key, quantity, freeQuantity = 0, before) => Object.assign({ key, product: prod(key), quantity, freeQuantity }, before === undefined ? {} : { before });
  const data = {
    schemaVersion: 1, inventory: {},
    stockIns: [
      { id: "A", createdAt: "2026-11-01T10:00:00Z", items: [line("p1", 10)] },
      { id: "B", createdAt: "2026-11-10T10:00:00Z", items: [line("p1", 5, 0, 4)] },
      { id: "C", createdAt: "2026-11-20T10:00:00Z", items: [line("p1", 3)] }
    ],
    sales: [{ id: "s1", saleType: "actual", createdAt: "2026-11-05T10:00:00Z", items: [line("p1", 4, 2)] },
            { id: "s2", saleType: "record", stockDeducted: false, createdAt: "2026-11-06T10:00:00Z", items: [line("p1", 99)] }],
    stockClears: [{ id: "c", createdAt: "2026-11-15T10:00:00Z" }]
  };
  const before = JSON.stringify(data), t = x.context.buildStockTrail(data);
  assert.equal(JSON.stringify(data), before);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(t.A.p1)), { before: 0, after: 10, approx: true });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(t.B.p1)), { before: 4, after: 9, approx: false }, "10-4-2=4 matches stored before");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(t.C.p1)), { before: 0, after: 3, approx: false }, "clear resets to zero, so it is known");
  const later = x.context.buildStockTrail({ schemaVersion: 1, stockClears: [], sales: [], stockIns: [
    { id: "X", createdAt: "2026-11-01T10:00:00Z", items: [line("p9", 6)] }, { id: "Y", createdAt: "2026-11-02T10:00:00Z", items: [line("p9", 2)] }] });
  assert.equal(later.X.p9.approx, true, "oldest entry of a product has no record before it");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(later.Y.p9)), { before: 6, after: 8, approx: false }, "later entries are exact from the records");
});

test("Sale edit diff: added, removed, changed lines, and later edits use the next revision as 'after'", () => {
  const x = createHarness();
  const it = (key, q, f = 0) => ({ key, product: { name: key.toUpperCase() }, quantity: q, freeQuantity: f });
  const sale = {
    id: "s", total: 500, saleType: "actual", saleDate: "2026-11-05", items: [it("a", 1), it("c", 2)],
    revisions: [
      { revisedAt: "2026-11-06T10:00:00Z", previousTotal: 300, previousItems: [it("a", 3), it("b", 1)], previousSaleType: "actual", previousSaleDate: "2026-11-05" },
      { revisedAt: "2026-11-07T10:00:00Z", previousTotal: 450, previousItems: [it("a", 2, 1), it("c", 2)], previousSaleType: "actual", previousSaleDate: "2026-11-05" }
    ]
  };
  const d0 = JSON.parse(JSON.stringify(x.context.diffSaleRevision(sale, 0)));
  assert.equal(d0.totalBefore, 300); assert.equal(d0.totalAfter, 450);
  assert.deepStrictEqual(d0.changes.map(c => c.type + ":" + c.name), ["changed:A", "removed:B", "added:C"]);
  const d1 = JSON.parse(JSON.stringify(x.context.diffSaleRevision(sale, 1)));
  assert.equal(d1.totalAfter, 500);
  assert.deepStrictEqual(d1.changes.map(c => c.type + ":" + c.name), ["changed:A"]);
  assert.deepStrictEqual(d0.same.map(c => c.name), [], "no unchanged lines in edit 0");
  assert.deepStrictEqual(d1.same.map(c => c.name), ["C"], "unchanged lines are listed so the popup shows the whole sale");
  const names = d => JSON.parse(JSON.stringify(d.afterList)).map(i => i.name + ":" + i.paid + "/" + i.free);
  assert.deepStrictEqual(names(d0), ["A:2/1", "C:2/0"], "edit 0 result equals the next edit's starting list");
  assert.deepStrictEqual(names(d1), ["A:1/0", "C:2/0"], "last edit result equals the sale card items");
  assert.equal(d0.isLast, false); assert.equal(d1.isLast, true); assert.equal(d0.beforeCount, 2);
  assert.equal(x.context.diffSaleRevision(sale, 5), null);
  assert.equal(x.context.diffSaleRevision({ id: "n" }, 0), null);
});

test("Stock before/after and edit history UI hooks exist", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const needle of ["buildStockTrail(businessData)", "stockCartBefore(", 'class="stock-ba', "saleEditLines(", "data-edit-sale", 'id="saleEditDialog"'.replace('id="', '').replace('"', '')]) assert.ok(html.includes(needle), needle);
  assert.ok(/i\.before=Number\(next\.inventory\[i\.key\]\?\.quantity\)\|\|0/.test(html), "new stock-in stores before");
});

test("Product trail: stock-ins, sales, sale edits and Clear Stock give a running balance that matches the app", () => {
  const x = createHarness();
  const prod = n => ({ name: n, DP: 100, MRP: 150, pv: 1 });
  const it = (q, f = 0) => ({ key: "p1", product: prod("p1"), quantity: q, freeQuantity: f });
  const data = {
    schemaVersion: 1,
    inventory: { p1: { product: prod("p1"), quantity: 7, updatedAt: "2026-11-25T10:00:00Z" } },
    stockIns: [
      { id: "A", name: "First", createdAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-01T10:00:00Z", items: [it(10)] },
      { id: "B", name: "Second", createdAt: "2026-11-20T10:00:00Z", updatedAt: "2026-11-25T10:00:00Z", items: [it(6)] }
    ],
    sales: [
      { id: "s1", customerName: "Ravi", saleType: "actual", createdAt: "2026-11-05T10:00:00Z", updatedAt: "2026-11-07T10:00:00Z", items: [it(2, 1)],
        revisions: [{ revisedAt: "2026-11-07T10:00:00Z", previousItems: [it(4, 1)] }] },
      { id: "s2", customerName: "Rec", saleType: "record", stockDeducted: false, createdAt: "2026-11-06T10:00:00Z", items: [it(50)] }
    ],
    stockClears: []
  };
  const before = JSON.stringify(data), t = JSON.parse(JSON.stringify(x.context.buildProductTrail(data, "p1")));
  assert.equal(JSON.stringify(data), before);
  assert.deepStrictEqual(t.rows.map(r => r.delta + ">" + r.balance), ["10>10", "-5>5", "2>7", "6>13"].map(v => v).slice(0, 0).concat(["10>10", "-5>5", "2>7", "6>13"]));
  assert.equal(t.rows[1].note, "incl. 1 free");
  assert.equal(t.rows[2].note, "returned 2 to stock");
  assert.equal(t.recordsQty, 13);
  assert.equal(t.matches, false, "app says 7 but records say 13");
  data.inventory.p1.quantity = 13;
  assert.equal(x.context.buildProductTrail(data, "p1").matches, true);
  assert.equal(x.context.buildProductTrail(data, "missing").rows.length, 0);
});

test("Product trail: Clear Stock zeroes the balance and an unexplained stock change is flagged", () => {
  const x = createHarness(), prod = { name: "p1", DP: 100, MRP: 150, pv: 1 };
  const data = {
    schemaVersion: 1, sales: [],
    inventory: { p1: { product: prod, quantity: 3, updatedAt: "2026-12-07T17:15:06.179Z" } },
    stockIns: [{ id: "A", name: "A", createdAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-01T10:00:00Z", items: [{ key: "p1", product: prod, quantity: 3 }] }],
    stockClears: []
  };
  const t = JSON.parse(JSON.stringify(x.context.buildProductTrail(data, "p1")));
  assert.ok(t.untracked > 0, "last change has no event behind it");
  data.stockClears = [{ createdAt: "2026-11-10T10:00:00Z" }];
  const c = JSON.parse(JSON.stringify(x.context.buildProductTrail(data, "p1")));
  assert.deepStrictEqual(c.rows.map(r => r.kind + ":" + r.delta + ">" + r.balance), ["in:3>3", "clear:-3>0"]);
});

test("Product trail UI: stock rows open the popup, no extra panel is added", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const needle of ["data-trail-key", "openProductTrailDialog", "out-of-stock", "tr.rows.slice().reverse()", "buildProductTrail(businessData,key)", 'id="ptCount"']) assert.ok(html.includes(needle), needle);
  assert.ok(!/id="productTrail(Panel|Section)"/.test(html));
});

test("Search auto-shows the top result in Product Details and keeps the list", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const needle of ["previewSearchProduct(top)", "SEARCH_AUTO_SELECT_DELAY_MS", "manual-search-showing", "top-pick", "clearTimeout(searchAutoSelectTimer)"]) assert.ok(html.includes(needle), needle);
  assert.match(html, /function selectManualProduct\(product\) \{[\s\S]*?\$\("manualProductSearch"\)\.value = "";/, "tapping a result still selects it and clears the search");
});

(async () => {
  await Promise.all(pendingTests);
  for (const result of results) {
    console.log((result.status === "PASS" ? "PASS" : "FAIL") + "  " + result.name + (result.error ? " — " + result.error : ""));
  }
  const failed = results.filter(r => r.status === "FAIL");
  console.log("\n" + (results.length - failed.length) + "/" + results.length + " tests passed");
  const asyncStart = results.length;
  const asyncTests = [
    ["Backup import restores inventory, sales and cart storage", async () => {
      const x = createHarness();
      const payload = {
        app: "Product Scanner Vestige", backupVersion: 1,
        businessData: { schemaVersion: 1, inventory: { [k1]: { product: assure, quantity: 4 } }, stockIns: [], sales: [] },
        activeCart: { cartName: "Draft", cart: [{ key: k1, product: assure, quantity: 1, freeQuantity: 0 }] },
        savedCarts: [{ id: "saved-1", cart: [{ key: k1, product: assure, quantity: 2, freeQuantity: 0 }] }]
      };
      const input = x.$("backupFile"); input.files = [{ text: async () => JSON.stringify(payload) }];
      await x.context.importBusinessBackup({ target: input });
      assert.equal(x.context.getStockQuantity(k1), 4);
      assert.ok(x.storage.has(x.context.BUSINESS_STORAGE_KEY));
      assert.ok(x.storage.has(x.context.CART_STORAGE_KEY));
      assert.ok(x.storage.has(x.context.SAVED_CARTS_STORAGE_KEY));
      assert.match(x.alerts.at(-1), /Backup restored in this browser/i);
    }],
    ["Invalid backup import leaves existing browser data untouched", async () => {
      const x = createHarness();
      x.storage.set(x.context.BUSINESS_STORAGE_KEY, "keep-business");
      x.storage.set(x.context.CART_STORAGE_KEY, "keep-cart");
      x.storage.set(x.context.SAVED_CARTS_STORAGE_KEY, "keep-saved");
      const payload = {
        app: "Product Scanner Vestige", backupVersion: 1,
        businessData: { schemaVersion: 1, inventory: { bad: { product: assure, quantity: -1 } }, stockIns: [], sales: [] },
        activeCart: { cart: [] }, savedCarts: []
      };
      const input = x.$("backupFile"); input.files = [{ text: async () => JSON.stringify(payload) }];
      await x.context.importBusinessBackup({ target: input });
      assert.equal(x.storage.get(x.context.BUSINESS_STORAGE_KEY), "keep-business");
      assert.equal(x.storage.get(x.context.CART_STORAGE_KEY), "keep-cart");
      assert.equal(x.storage.get(x.context.SAVED_CARTS_STORAGE_KEY), "keep-saved");
      assert.match(x.alerts.at(-1), /import failed/i);
    }],
    ["Partial backup import storage failure rolls back all previous values", async () => {
      const x = createHarness();
      const old = [[x.context.BUSINESS_STORAGE_KEY, "old-business"], [x.context.CART_STORAGE_KEY, "old-cart"], [x.context.SAVED_CARTS_STORAGE_KEY, "old-saved"]];
      old.forEach(([k, v]) => x.storage.set(k, v));
      const originalSet = x.context.localStorage.setItem;
      let writes = 0;
      x.context.localStorage.setItem = (k, v) => { writes++; if (writes === 2) throw new Error("QuotaExceededError"); originalSet(k, v); };
      const payload = { app: "Product Scanner Vestige", backupVersion: 1, businessData: { schemaVersion: 1, inventory: {}, stockIns: [], sales: [] }, activeCart: { cart: [] }, savedCarts: [] };
      const input = x.$("backupFile"); input.files = [{ text: async () => JSON.stringify(payload) }];
      await x.context.importBusinessBackup({ target: input });
      old.forEach(([k, v]) => assert.equal(x.storage.get(k), v));
      assert.match(x.alerts.at(-1), /import failed/i);
    }]
  ];
  for (const [name, fn] of asyncTests) {
    try { await fn(); results.push({ name, status: "PASS" }); }
    catch (error) { results.push({ name, status: "FAIL", error: error.message }); }
  }
  const asyncResults = results.slice(asyncStart);
  for (const result of asyncResults) console.log((result.status === "PASS" ? "PASS" : "FAIL") + "  " + result.name + (result.error ? " — " + result.error : ""));
  const allFailed = results.filter(r => r.status === "FAIL");
  console.log("\n" + (results.length - allFailed.length) + "/" + results.length + " total tests passed");
  if (allFailed.length) process.exitCode = 1;
})();
