# Product Scanner Vestige

A mobile-friendly Vestige product and dealer sales manager. The application supports live catalogue search, camera-based OCR scanning, dealer accounts with 4-digit PIN login, and Cloudflare D1 synchronisation of registered dealers' stock, carts, and sales history.

**Live application:** https://vinay3301.github.io/PRODUCT-SCANNER-VESTIGE/  
**Source repository:** https://github.com/vinay3301/PRODUCT-SCANNER-VESTIGE

---

## Contents

- [What the application does](#what-the-application-does)
- [Technology and data architecture](#technology-and-data-architecture)
- [Getting started](#getting-started)
- [Screen layout](#screen-layout)
- [Button-by-button guide](#button-by-button-guide)
- [Stock and sales calculations](#stock-and-sales-calculations)
- [History display, PDF sharing, and scrolling](#history-display-pdf-sharing-and-scrolling)
- [Custom warning and confirmation dialogs](#custom-warning-and-confirmation-dialogs)
- [Dealer accounts, cloud sync, backup, and restore](#dealer-accounts-cloud-sync-backup-and-restore)
- [Cloud sync badge, recovery, and troubleshooting](#cloud-sync-badge-recovery-and-troubleshooting)
- [Important operating notes](#important-operating-notes)
- [Repository and deployment](#repository-and-deployment)

---

## What the application does

The application has two connected purposes:

1. **Identify products:** Read a Vestige product name from its packaging with a phone camera, match the OCR text against the product catalogue, and show the product's MRP, DP, and PV.
2. **Manage dealer activity:** Maintain stock, record stock-in transactions, prepare sale carts, check out Actual sales, record Record sales using rounded DP without changing stock, and review transaction history.

The interface is designed for mobile browsers and also works on desktop browsers. No separate Android installation is required.

## Technology and data architecture

| Component | Responsibility |
|---|---|
| HTML, CSS, JavaScript (index.html) | Application interface and client-side logic |
| GitHub Pages | Hosts the public website |
| Cloudflare Worker API | Supplies the product catalogue and authenticated dealer account/data endpoints |
| Google Sheets / published catalogue source | Upstream product information source used by the API |
| Tesseract.js v5 | Reads product-name text from captured images |
| Browser Camera API (getUserMedia) | Accesses the device camera |
| Canvas API | Crops and prepares camera images for OCR and creates cart images where used |
| Browser localStorage | Keeps the local app cache, guest data, session token, and pending dealer-sync recovery snapshot |
| Cloudflare D1 | Stores registered dealer accounts, sessions, and each dealer's versioned business-data document |
| JSON backup file | Allows business data to be exported and restored manually |

### Product catalogue API

The frontend requests the product catalogue from:

https://vestige-products-api.vinaykinnera3301.workers.dev/

The API response is expected to contain success: true and a products array. The badge in the page header reports the number of products loaded or indicates an API connection problem.

The website, Worker, and D1 database are separate components:

- GitHub Pages serves the frontend.
- The Cloudflare Worker supplies product data and authenticates dealer sessions.
- Authenticated `/data` requests load and save each dealer's versioned data in the bound D1 database.
- Updating `index.html` does not, by itself, update or deploy the Worker.

### Registered dealer data and guest data

Registered dealers sign in with their 4-digit PIN. Their inventory, stock-in history, sales history, active carts, and saved-cart data are loaded from Cloudflare D1 after login and synchronised after changes. The browser keeps a local cache so the interface can work with the most recently loaded data. Guest mode remains local to that browser and is not uploaded to D1.

**First-time migration:** If a dealer already has stock or sales in the older browser-only version, sign in first on the same browser profile that currently contains that data. The first successful sync copies that local dealer data into D1. Do this before signing in and making changes from a blank second browser.

**Important:** Keep exporting backups. If two browsers edit the same dealer account at once, version checks prevent a stale browser from silently overwriting newer cloud data; a conflict pauses syncing and the local changes remain on that device. Export a backup before switching devices if a conflict is shown.

## Getting started

1. Open the [live application](https://vinay3301.github.io/PRODUCT-SCANNER-VESTIGE/) in a modern browser.
2. Choose **Login** or **Create Account** for a registered dealer, or choose **Continue as Guest** for browser-only use.
3. For an existing dealer with older local records, complete the first login on the browser that contains those records so they can be migrated to D1.
4. Wait for the product-count/API badge in the header to show that products have loaded.
5. Find a product by typing in the manual catalogue search, or press **SCAN** to reveal the camera scanner and then press **Start camera**.
6. The application opens in **Selling** mode when there is no unfinished cart. Choose **Stock** when entering stock received.
7. Use **Export backup** regularly and keep the downloaded JSON file somewhere safe.

Camera access normally requires HTTPS. The GitHub Pages address is served over HTTPS.

## Screen layout

The page contains these main areas:

- **Header:** VESTIGE SALES title, light/dark theme control, and product catalogue status on the first row; a registered dealer's greeting, compact cloud-sync verification badge, and Log out control appear together on the second row.
- **Manual product search:** catalogue search field, SCAN/CLOSE toggle, matching product list, and stock-status labels based on the currently loaded dealer inventory.
- **Camera scanner:** hidden until opened with SCAN; contains the live camera image, horizontal product-name scanning frame, and camera controls.
- **Product card:** selected product name, MRP, DP, PV, match information, and product-match choices.
- **Work-mode switch:** Stock and Selling.
- **Current Stock panel:** stock value summary, stock list, stock-in history, Share Stock, Share Stock-In History, and Clear Stock actions. Shown in Stock mode.
- **Cart panel:** Stock-in Cart or Sale Cart depending on the active cart mode.
- **Selling controls:** sale type, optional Record Sale date/time, and available-stock product picker remain with the Sale Cart. The manual search, scanner, and product details above remain visible.
- **Sale History:** initially hidden in Selling mode; opened with the button at the bottom of the Sale Cart. It appears below the cart and can be hidden again.
- **Sale Statistics:** shown only in Selling mode below the Sale Cart and Sale History, immediately before Backup. The left column contains the month selector above Today's Sale; the right column contains Sale Value, Money Collected, and Balance Remaining.
- **Backup panel:** export and import business data.

---

## Button-by-button guide

### 1. Manual product search

The manual search is positioned above the camera scanner and uses an approximately **80% search field / 20% SCAN button** layout.

| Control | What it does |
|---|---|
| **Search product from catalogue** | Filters the already-loaded product catalogue as you type; it does not send a separate API request for every keystroke. Every typed term must match the beginning of a word in the product name. A full exact-name match is prioritised, and the remaining matches are sorted alphabetically. |
| **Matching product row** | Shows the product name on the left and its dealer stock status on the right. **In-stock** appears in green when the browser's local inventory quantity is greater than zero; **Out of stock** appears in red when the quantity is zero, negative, or missing. |
| **Select a matching product row** | Immediately selects that product and displays its MRP, DP, and PV in the existing product card. The search field and result list are then cleared. |
| **Search results area** | Shows up to five rows in its visible area. Additional matches are available by scrolling inside the results area. When the list reaches its top or bottom, continued scrolling can move the surrounding page. |
| **SCAN** | Reveals the camera scanner area. It does not start the camera automatically; use **Start camera** inside the revealed area when ready. |
| **CLOSE** | Hides the scanner area when the camera is not running. If the camera is running or still starting, a confirmation dialog appears. |
| **CANCEL** | Closes the confirmation dialog and leaves the scanner open with the camera state unchanged. |
| **STOP CAMERA** | Stops the camera and closes the scanner area after confirmation. |

Stock status is read from this browser's local dealer inventory. It is not a live lookup of another device or a remote dealer database.

### 2. Scanner controls

| Button | What it does |
|---|---|
| **Start camera** | Requests access to the device camera, preferring the rear-facing camera on phones. It ensures the product catalogue is loaded and initializes the OCR worker. Once ready, the application monitors the image for steadiness and can capture automatically. |
| **Capture now** | Takes a capture immediately instead of waiting for the automatic steady-frame detector. The captured scanning area is processed through the OCR passes. It is disabled when capture is not currently available. |
| **Stop camera** | Stops the active camera tracks and releases the camera stream. Start the camera again when you want to scan. |
| **Scan another product** | Clears the previous product selection and match display so another product can be scanned. If the camera is still running, scanning resumes without requiring the camera to be started again. |

**Scanning tip:** Keep the printed product name inside the horizontal frame. Good lighting, a steady phone, and readable text improve recognition.

### 3. Product selection

| Control | What it does |
|---|---|
| **Product match choice** | Each suggested product is selectable. Tap the correct name to confirm it and display that product's MRP, DP, and PV. |
| **＋ Add to Cart** | Adds one unit of the selected product to the active Stock-in Cart or Sale Cart. In an Actual Sale, the application prevents adding more units than the available stock. |
| **Match score** | Shows how closely the OCR text matches a catalogue product. It is an algorithmic similarity score, not a guarantee or probability that the product is correct. |

The camera OCR matching engine displays up to five candidates. A sufficiently high top match can be selected automatically after a short delay, but the user can still choose a different suggested result. If the match is uncertain, select the correct result manually. Manual catalogue search is a separate path and selects a product immediately when its result row is tapped. The round language button at the right of the search field switches only the manual-search result names between English and their phonetic Telugu-script display names; the search input remains English-only. The selected display language is remembered in this browser. Telugu display names are maintained in `telugu-product-names.js`; products without a mapping fall back to their original English name. Product data, selection, stock labels, product details, carts, histories, and PDFs are not translated by this search-only feature.

### 4. Work-mode controls

| Button | What it does |
|---|---|
| **Stock** | Switches to the stock-in workflow. Shows Current Stock and the Stock-in Cart. Stock List and Stock-in History are initially hidden and can be opened independently with their respective controls. The transaction button becomes **SAVE STOCK-IN** (or **UPDATE STOCK-IN** while editing a saved entry). |
| **Selling** | Switches to the selling workflow and changes the cart to Sale Cart. The manual search, scanner, and product details remain visible; Sale History starts hidden and is opened from the button at the bottom of the Sale Cart. The transaction button becomes **CHECK OUT SALE**. |

The application opens in **Selling** mode when there is no unfinished cart. If an unfinished cart exists, its saved purpose (Stock or Selling) is restored instead. The active cart is stored locally; switching modes does not silently clear the cart or change its purpose.

### 5. Stock mode

The Current Stock panel is visible in Stock mode.

| Button | What it does |
|---|---|
| **View stock list** | Opens or closes the current inventory list. Only products with a positive on-hand quantity are displayed, in alphabetical order. Each row shows DP, PV, and current quantity. A maximum of 10 product rows are visible at a time; longer lists scroll internally and allow page scrolling to continue at the list boundaries. Stock List rows are informational; they do not provide direct plus/minus quantity editing. |
| **Stock-in history** | Opens or closes the list of saved stock-in transactions. Select a history summary to expand or collapse its product details. Each entry shows Stock Value Before and Stock Value After (total inventory DP value) and has an Edit Stock-in action. |
| **Share Stock** | Creates a PDF of the current positive-quantity stock list, including product name, quantity, DP, and PV. On supported devices it opens the device share sheet; otherwise it downloads the PDF for sharing. |
| **Share Stock-In History** | Opens a date-range selector and creates a PDF containing matching stock-in history records. Individual records can also be shared from their history cards. |
| **Clear Stock** | After a custom in-app confirmation, sets all current stock quantities to zero. It keeps product entries and stock-in/sale history; it does not delete the product catalogue. This action cannot be undone unless a backup is available. |
| **＋ Add to Cart** (on the product card) | Adds one unit of the selected catalogue product to the Stock-in Cart. |
| **SAVE STOCK-IN** | Saves all positive quantities in the Stock-in Cart as a stock-in transaction, increases the corresponding inventory quantities, records the total DP value of inventory immediately before and after the entry, adds a record to Stock-in History, and clears the completed cart. |

The Stock-in Cart name field is optional. It can be used for a supplier name, invoice/reference, or a short note. If left blank, the transaction is labelled **Stock-in**.

### 6. Selling mode

Selling mode provides the customer sale workflow.

| Button / control | What it does |
|---|---|
| **Actual** | Selects an Actual Sale. This workflow remains unchanged: original catalogue DP is used, and on successful checkout sold units—including units marked free—are deducted from stock. The application checks stock availability before allowing checkout. |
| **Record** | Selects a Record Sale. It records the sale and deducts the paid and free quantities from current stock. Each product DP is rounded upward to the next multiple of ₹10 for the Record Sale cart and recorded sale total. Assure Hair Shampoo 200ML is fixed at ₹200 in Record mode. |
| **Record Sale date and time** | Appears when Record is selected. Sets the date and time stored with that Record Sale. |
| **Select product from available stock** | Dropdown containing products with a positive stock quantity. It is an alternative to scanning a product. |
| **ADD** | Adds one unit of the selected dropdown product to the Sale Cart. The dropdown is cleared after adding. |
| **CHECK OUT SALE** | Opens three payment-status buttons: **PAID**, **UNPAID**, and **NOT SPECIFIED**. Selecting UNPAID or NOT SPECIFIED saves without asking for an amount. Selecting PAID reveals a blank amount field and a confirmation button. After confirmation, the sale is saved and the paid and free quantities are deducted from inventory. Record mode retains rounded DP pricing; Actual mode retains original DP pricing. |
| **CLEAR SALE CART** | After an in-app confirmation, clears the current sale cart and cancels an in-progress sale edit. It does not change stock or delete existing sale history. |
| **SHOW SALE HISTORY / HIDE SALE HISTORY** | The button at the bottom of the Sale Cart opens or hides Sale History below the cart. The product search, scanner, and product details remain on the page; opening history does not replace or hide them. |

The customer-name field is optional. If entered, the name is shown in the Sale History summary; otherwise the record is labelled **Sale**.

#### Free quantity

Each cart product row includes a free-quantity field in the selling workflow.

- Enter a whole number of free units.
- Free quantity cannot be negative or greater than the row's total quantity.
- Free units are included in the total quantity and stock deduction for an Actual Sale.
- Free units are excluded from the sale amount and PV calculation; the remaining paid quantity is used for those totals.

Example: if a customer receives 3 units and 1 is free, the cart quantity is 3, free quantity is 1, and 2 units are treated as paid units. An Actual Sale deducts all 3 units from stock.

### 7. Cart controls used in both modes

| Control | What it does |
|---|---|
| **Cart / Customer name** or **Stock-in reference** | Optional text field. Its label and placeholder change with the active cart mode. The value is stored with the active cart. |
| **＋ (increase cart quantity)** | Adds one unit to the selected cart line. In an Actual Sale, the available-stock limit is enforced. |
| **− (decrease cart quantity)** | Removes one unit from the selected cart line. When the quantity reaches zero, the line is removed. |
| **Free quantity** | In Selling mode, specifies how many units in that cart line are free. It must be a whole number from zero up to the total quantity. |
| **Cart Summary** | In Stock-in mode, displays total products, total quantity, Total DP and Total PV. In Selling mode, displays total products, total quantity, Total Cart Value (all units), Total Free Products Value as a negative amount, Total Sale Value after subtracting free-product value, and Total PV. |

The cart is saved locally as it is edited. For registered dealers, the latest cart is also queued for D1 synchronisation; guest carts remain browser-local.

### 8. History controls

Stock-in History is in Stock mode; Sale History is in Selling mode. Both history panels are initially hidden until opened from their respective controls. Sale History is opened or hidden using the button at the bottom of the Sale Cart.

| Control | What it does |
|---|---|
| **History summary (＋ / −)** | Tap a stock-in or sale summary to expand its product details. Tap it again to collapse those details. Each record expands independently. |
| **Share this Stock-in PDF / Share this Sale PDF** | Creates a PDF for that individual history record. Sale PDFs first require an explicit choice between ACTUAL MODE calculations (original catalogue DP) and RECORD MODE calculations (rounded Record DP, including the Assure Hair Shampoo 200ML ₹200 override); both product DP values and sale amount totals use the selected calculation. No calculation is preselected. Stock-in PDFs include the saved Stock Value Before and Stock Value After amounts. |
| **Share Stock-In History / Share Sale History PDF** | Opens a date-range selector. For Sale History PDFs, you must also choose ACTUAL MODE or RECORD MODE calculations before creating the PDF; no calculation is preselected. |
| **UNPAID SALES** | Opens outstanding sales in oldest-first order, with up to five rows visible at once. Select a sale to open its dated payment tracker. |
| **Track Amount** | Opens an app-styled table with Date, Amount given and Balance columns. The original checkout receipt is retained; later collections are recorded with their own dates. Amount fields start blank for zero-value entries and accept whole numbers only. The redundant separate Outstanding Balance line is not shown; the Balance column provides the running balance. Saving rejects negative entries and totals above the current sale value. Returned sales with recorded payments above the revised value show ADJUSTMENT NEEDED until the amounts are corrected. |
| **Monthly Sale summary** | Select a month with recorded sales to see sale value, money collected and outstanding balance. Sales remain assigned to their original sale month, regardless of later collection dates. |
| **Edit / Return** | Available on eligible recent sale records (within seven days of their original creation, or at any time until the sale is fully paid). Loads the saved sale into the Sale Cart so it can be corrected and saved again. A product reduced to zero stays in the editing cart until checkout; its previously deducted quantity is then returned to stock. If every product is reduced to zero, the sale is deleted and its deducted stock is restored without a payment-status prompt. When at least one product remains, the normal payment-status choice is still required. |
| **Delete** | Permanently deletes the selected sale record after an in-app confirmation. If the sale had deducted stock (including new Record Sales), its deducted quantities are returned to stock. Older Record Sale entries created before this update remain non-deducting when deleted. |

Sale History is ordered newest first by sale date/time. Stock-in History is ordered newest first by stock-in creation time. Expanded Sale History and Stock-in History product details show up to 10 rows at a time, then scroll internally with page scroll chaining. Products inside an expanded stock-in record are alphabetically ordered.

### 8a. Customers panel (Selling mode)

A **SHOW CUSTOMERS / HIDE CUSTOMERS** button sits below the Sale Cart. The SHOW SALE HISTORY button is no longer shown; customers and their dated sales are viewed here.

- **One row per customer.** Sales are grouped by the customer name typed in the Sale Cart, ignoring capital letters and extra spaces (so `Ravi K` and `ravi  k` are one customer, while `Ravi K` and `Ravi S` stay separate). The name is shown as first entered. Sales with no name are grouped as **Walk-in / No name**. The list is sorted by outstanding amount, has a search box and a **Due only** filter.
- **Dated sales inside each customer.** Tap a customer to see every sale as its own dated block (newest first) with its own products, status, payments and the usual Share, Track Amount, Edit / Return and Delete actions. Unpaid and partly paid sales open expanded; fully paid sales are collapsed. Products from different days are never merged.
- **RECEIVE PAYMENT.** Enter one whole-number amount and a date. It is applied to the **latest unpaid sale first**, then the next latest. A preview shows how the amount is split before saving. The result is saved as ordinary dated entries in each sale's Track Amount ledger, so Sale History, monthly totals and PDFs all stay correct. An amount above the customer's outstanding balance is rejected, and recorded payments are never reduced or clamped.
- **STATEMENT PDF.** Creates a PDF of all the customer's sales, oldest first, using the normal cart-style sale pages (with the Actual/Record and payment-tracking choices) and a "customer total due" line.
- **Name suggestions.** While a Sale Cart is open, the customer name field suggests existing customers to avoid accidental spelling variants.

**Icon-based layout.** To keep the screen simple, actions are icons with a tooltip and screen-reader name: share (PDF), list (Track Amount), pen (Edit / Return, within 7 days, or any time until fully paid) and a red bin (Delete). A customer header shows the name, sale count, amount due and a chevron; the statement PDF is a share icon beside it and **RECEIVE PAYMENT** is one full-width button. Sale blocks show a one-line "Paid ₹x · Due ₹y" and "Product × n" lines (with "+ n free" when used).

Other simplifications: each cart row has a paid − / + and a **Free** pill; tapping Free shows a second − / + below for the free units only (tapping it again removes the free units; reduce the paid quantity to 0 to remove an item); "Paid · Free" shows only when free items exist; CLEAR CART (30%) sits left of CHECK OUT SALE / ADD STOCK-IN (70%); the Record Sale date box is hidden (new records use the current time); products are listed alphabetically; the statement SHARE button sits beside RECEIVE PAYMENT (90% / 10%, icon only) inside an opened customer; rarely used stock actions sit behind a **⋯** menu (Share Stock, Share Stock-In History, Clear Stock); the Backup panel is collapsed until tapped; and a round search button appears when the product search box has scrolled out of view.

The Customers panel stores nothing of its own. It is calculated from the existing sales each time, so backups, cloud sync and the data format are unchanged.

**Stock-in history cards** now show "date · name", product count, quantity, DP and "Stock before → after", with share and edit icons, month headings, A-Z products and a search box.

**Overview (Backup panel).** The third button next to Export and Import downloads an Excel file with stock now, every stock-in, sale line, payment, customer total and a Reconciliation sheet that compares the app stock with what the history adds up to, with a column to type your physical count. It never changes your data.

### 9. Backup controls

| Button | What it does |
|---|---|
| **Export backup** | Downloads a versioned JSON backup containing business inventory, stock-in history, sales history, and the active cart. The file also retains the saved-cart data field for backup-format compatibility, but the current interface does not provide saved-cart management controls. Keep the downloaded file somewhere separate from the device. |
| **Import backup** | Opens a file picker for a previously exported Product Scanner JSON backup. The application validates the file and asks for confirmation before replacing the business data and cart data in this browser. |

**Import is a replacement, not a merge.** It replaces the current stock, stock-in history, sales history, active cart, and saved-cart compatibility data with the contents of the selected backup. Export the current state first if you may need it later.

### Combined stock-in entries

The temporary "Combine entries" tool was removed after it was used once for the opening stock. A stock-in that was combined keeps its "Combined from N entries" note; nothing else changed.

### Wholesaler account (Stock tab, "Wholesaler account" button)

| Item | What it does |
|---|---|
| **Stock Value** | DP value of a stock-in. Reference only; never changes. |
| **Stock Amount** | Stock Value minus the actual DP of free units given from that stock-in. This is what the wholesaler is paid. |
| **Pay wholesaler** | Enter an amount and date. The app settles the oldest unpaid Stock Amount first and previews how the payment is applied. Extra money is kept as "Advance paid". |
| **Owed now** | Total Stock Amount minus total paid, with Paid so far, Paid this month, unpaid entries (oldest first), settled entries and the list of payments (each can be deleted after confirmation). |

Sold and free units use up the oldest stock-in of that product first (paid units first, then free units). Clear Stock closes older stock. Payments are saved as `wholesalerPayments` in the business data; stock quantities, sales and customer payments are never changed. Everything else is calculated, so edited sales and stock-ins are picked up automatically. Payments are not yet in the Overview Excel export.

**Stock breakdown (inside the Wholesaler account)**
- **Total intake stock value** = Opening balance (stock sold before using the app, still owed to the wholesaler until you pay it) + all stock entries at DP.
- **Where the stock went** splits that same total into Sold before the app, Sold since the app, Free items given, Cleared stock (only if Clear Stock was used) and On the shelf now. A green "Matches total intake" line confirms the parts add up; otherwise a red line shows the difference.
- **Wholesaler (you pay only when stock is sold):** Opening balance + Sold since the app − Paid so far = You owe wholesaler now. Stock still on the shelf is shown as "On the shelf, pay when sold" and is left out of the big number, "Your position" and "You are short by". Free items are never charged. The statement PDF and Excel still show the total stock amount including shelf stock. **Customers:** Sales made since the app − Received = Customers owe you (only sales entered in the app; old customer dues are not included).
- **Customers (DP basis):** sales since the app are counted at their **DP value only**, because the wholesaler is paid DP. A Record Sale's rounded-up mark-up is your own saving and is left out here. Money received on a sale covers its DP part first. Customers owe you = DP value − received, so it can be lower than the real balance in Sale History.
- **Sale Statistics → Saved with Record Sales:** for the selected month, Record Sale value − DP value of the same items.
- Stock values use the DP recorded on each stock-in and "Sales made" uses the DP on each sale, so the two can differ slightly if a product's DP changed. Nothing is saved; it is all calculated.

**Wholesaler account extras**
- **Net position ("Your position"):** Customers owe you (+), You owe wholesaler (−), then "You are short by" / "You are ahead by" with a one-line explanation. The card shows Bought from wholesaler − Paid so far, so the owed amount is visibly the difference; "this month" appears only when it differs from the total paid.
- **Opening balance:** what you owed before using the app; it is the oldest entry and is settled first.
- **Free items breakdown:** tap "Free items given" on a stock-in to see product, units, DP and amount.
- **Payments:** each has an optional "Paid by" (Cash/UPI/Bank) and note; Edit and Delete are on each payment row.
- **Change warning:** if the Stock Amount of an entry you paid against changes later (for example more free items given), a banner shows was/now until you tap "Got it". Payments saved before this feature never warn.
- **Statement PDF:** summary, stock entries and payments (needs the PDF library to load, like other PDFs).
- **Overview Excel:** new "Wholesaler" and "Wholesaler Payments" sheets.

### Sale-mode button (next to product search)

| Button | What it does |
|---|---|
| **Round sale-mode button** (replaces the old Top 10 button) | A single round button beside the search box that shows **Act.** or **Rec.**. Tap it to switch the sale mode; it stays in step with the Actual/Record toggle in the Sale Cart. Search results show each product's DP for the current mode (Record mode shows the rounded-up record DP), in a smaller font. Only the first 3 results are visible; scroll for the rest. The right-most tag is In-stock/Out-of-stock; next to it the next is "Showing" (top result only), and the third from the right is the DP for the current mode. |

### 10. Theme control

| Button | What it does |
|---|---|
| **Round Theme button in the header** | One button cycles through 12 themes in a circle: Light, Dark, Ocean Mist, Warm Coral, Dusty Rose, Fresh Mint, Slate and Teal, Peach Cream, Midnight Teal, Charcoal and Mint, Espresso and Gold, Graphite and Sky, then back to Light. A small label shows the theme name for a moment after each tap. The selected theme is saved in this browser under `psv-theme` and restored on the next visit; an unknown saved value falls back to Light. The click handler applies the selected theme once per click. |

---

## Stock and sales calculations

### Stock-in

When **SAVE STOCK-IN** is pressed:

1. Each positive cart quantity is added to the existing stock quantity for that product.
2. A stock-in history record is created with its date/time, optional reference/name, products, quantities, and DP/MRP/PV totals.
3. The Stock-in Cart is cleared after the data is saved.

### Actual Sale

When **CHECK OUT SALE** is pressed with **Actual** selected:

1. The application checks that enough stock is available for every cart line.
2. Paid and free units are both included in the quantity deducted from stock.
3. The sale amount is calculated using DP multiplied by paid quantity.
4. PV is calculated using PV multiplied by paid quantity.
5. The sale is saved to Sale History and inventory is reduced.

### Record Sale

When **Record** is selected:

1. The application saves the sale details and the selected record date/time.
2. The sale amount and PV are calculated from paid quantities.
3. Current inventory is not deducted or otherwise changed.

### Editing and deleting a sale

- Sales can be edited within seven days of their original creation, and at any later time until fully paid.
- Saving an edited Actual Sale recalculates the stock effect by accounting for the original transaction and the revised quantities.
- Deleting an Actual Sale returns its paid and free quantities to stock.
- Deleting a new Record Sale returns its deducted stock. Older Record Sale entries created before the stock-deduction update remain non-deducting.

---

## History display, PDF sharing, and scrolling

To keep the page compact on phones:

- Manual catalogue search shows up to **five matching products** in its visible area.
- The Stock List shows up to **10 products** in its visible area; only positive stock quantities are listed. The View Stock List and Stock-in History buttons highlight the currently open panel.
- Stock-in History and Sale History each show up to **three transaction summaries** in their visible areas.
- Additional items remain accessible by scrolling within each list. When a list reaches its top or bottom, continued scrolling can move the surrounding page rather than trapping the gesture.
- History summaries start collapsed. Product details appear only when an individual record is expanded.
- The Stock List is alphabetical. Both histories are newest first.
- Individual stock-in and sale records can be shared as PDFs. Each history also supports a date-range PDF export; select From and To dates, and matching records are included.
- Share actions use the device share sheet when supported; otherwise the PDF is downloaded.

These limits apply to the visible list area, not to the total number of records retained.

## Custom warning and confirmation dialogs

Warnings, notices, and confirmation prompts are displayed in the application's own theme-matched dialog rather than the browser's default alert() or confirm() windows. Confirmation dialogs provide explicit **Cancel** and **Confirm** actions; informational messages provide an **OK** action. The dialog follows the active light or dark theme and is used for actions such as clearing stock, clearing a cart, importing a backup, and confirming scanner or history actions.

### PDF filenames and document design

All generated PDF reports use a descriptive **Vestige** filename that identifies the document type and reporting date. Individual Sale PDFs include the customer's name, and individual Stock-in PDFs include the stock-in reference text. Date-range history exports include both selected dates and include a customer/reference in the filename when all selected records share the same one; otherwise the filename indicates multiple customers/references.

PDFs share a consistent, colourful, cart-inspired layout with a branded header, larger and more readable text, larger product-table rows and headings, alternating row backgrounds, highlighted totals, and page numbers. Sale PDFs include the same Cart Summary fields as the live Sale Cart: Total Products, Total Quantity, Total Cart Value, negative Total Free Products Value, Total Sale Value, and Total PV. Current Stock, Stock-in History, and Sale History use layouts appropriate to their data. Sale reports also display payment status and sale type. PDF reports use a compact A5 portrait page size for mobile viewing and continue to use the device share sheet when supported, with a download fallback.

Examples:
- `Vestige_Current_Stock_YYYY-MM-DD.pdf`
- `Vestige_Sale_Record_YYYY-MM-DD_HHMM.pdf`
- `Vestige_Stock_In_Record_YYYY-MM-DD_HHMM.pdf`
- `Vestige_Sale_History_YYYY-MM-DD_to_YYYY-MM-DD.pdf`
- `Vestige_Stock_In_History_YYYY-MM-DD_to_YYYY-MM-DD.pdf`

The separate Shopping Cart image export remains a PNG and is not affected by the PDF report design.

## Dealer accounts, cloud sync, backup, and restore

Registered dealer accounts use Cloudflare D1 as the shared source of truth. After a successful login, the app downloads that dealer's inventory, stock-in history, sales history, and cart state. Changes are saved locally first and queued for cloud synchronisation. Guest mode continues to use only browser storage.

- Use the same dealer PIN to access the same account from another browser or device.
- An internet connection and a valid login session are required to load or synchronise D1 data.
- The app retains a local cache and a pending-sync recovery snapshot; do not clear browser data while a sync warning is visible.
- Simultaneous edits from different browsers are protected by a D1 version check. If a conflict is reported, the app pauses syncing rather than overwriting the other browser's newer data. Export a backup from the browser that has the local changes.
- Private/incognito sessions may have separate or temporary local caches.
- A downloaded JSON backup remains the portable manual recovery copy.

Recommended routine:

1. Export a backup after important stock or sales activity.
2. Keep more than one backup copy in a safe location.
3. Before importing, export the current browser data in case you need to return to it.
4. Import only a backup you trust; importing replaces the current local records.

The backup file contains business records and product details. Treat it as private business information. Importing a backup replaces the current dealer data in the app and then queues the imported data for cloud synchronisation when signed in.

## Cloud sync badge, recovery, and troubleshooting

### Verification-style status badge

A registered dealer sees a small scalloped badge immediately after the dealer name in the header. The badge uses the same outer scalloped silhouette in every state; only the badge fill colour and the white symbol inside it change. The badge is sized to sit inline with the greeting text (18px normally and 16px on very narrow screens) with a small 4px gap. There is no separate cloud-sync status message row.

| Badge appearance | Meaning | What it tells the user |
|---|---|---|
| Green badge with a white tick | **Sync successful** | The latest change was successfully synchronised with the dealer account in the cloud. |
| Orange badge with white circular arrows | **Syncing / connecting** | A cloud connection or synchronisation is in progress. Wait for the badge to turn green before assuming the latest changes are in the cloud. |
| Red badge with a white exclamation mark | **Sync failed or offline** | The cloud could not currently be reached or the last synchronisation failed. Changes are kept in the browser's local data while the app attempts to recover connectivity. |
| Purple badge with a white exclamation mark | **Sync conflict** | The cloud version and the pending local version do not agree. Automatic syncing is paused to avoid silently overwriting newer data. |

Tap the badge to open **Cloud Sync Details**. The same panel opens with Enter or Space when the badge has keyboard focus. It shows the stage where the latest recorded failure occurred, the available error message and HTTP status, the browser online/offline state, and a reminder that local data remains on this device. The badge is shown for registered dealer sessions, not Guest mode. The panel is diagnostic only: it does not retry a request, upload data, change local records, or clear a conflict.

The browser's online/offline events update the badge. When connectivity returns, the app attempts to resume queued synchronisation. A green badge is the confirmation to look for after reconnecting; merely seeing the browser come back online does not prove that the cloud write has completed.


### Cloud Sync Details panel

- Tap the dealer's coloured sync badge to inspect the latest recorded sync error; keyboard users can focus the badge and press Enter or Space.
- The panel reports whether the issue occurred during initial cloud loading, preparing a local pending snapshot, uploading dealer changes, or a cloud-version conflict. It includes an HTTP status and error type when available, plus the browser's current online/offline report.
- Error text is length-limited and common credential/URL patterns are redacted. PINs, bearer tokens, secrets, and business records are not intentionally displayed.
- A successful cloud load or upload clears the previous diagnostic. The panel does not retry requests or modify local/cloud data. Existing local-first saving, recovery snapshots, version-conflict protection, and manual backup guidance remain unchanged.
- If the panel says no detailed error has been recorded, the current badge status has no retained request failure to show yet. Keep the page open, reproduce the issue if safe, then tap the badge again.

### Cloud data recovery behaviour

When a registered dealer logs in and the browser has local dealer data that differs from the cloud copy, the app first attempts to save a recovery snapshot in browser localStorage using a key beginning with:

`psv-cloud-recovery-<dealer-id>-<timestamp>`

After the snapshot is stored successfully, the latest cloud copy can be applied to the active browser session. This protects the pre-existing local browser data from being silently discarded during cloud recovery. If the browser cannot store the recovery snapshot (for example, because localStorage is full or unavailable), the app stops that replacement path and leaves the existing local records untouched rather than proceeding without a recovery copy.

The recovery snapshot is a safety copy in that browser's localStorage; it is not a second cloud backup and is not automatically exported as a JSON file. Keep using **Export backup** to create a portable copy outside the browser. Do not clear site data, localStorage, or browser storage while investigating a sync problem, because doing so can remove the local working copy and its recovery snapshot.

### Recommended troubleshooting steps

| What you see | Recommended action |
|---|---|
| Orange syncing badge stays visible | Keep the page open briefly and check the connection. Wait for the green tick before switching devices or assuming the cloud copy is current. |
| Red failed/offline badge | Check that the device has internet access, then wait for the app's reconnect handling. If the badge remains red after the connection is restored, reload the page normally and sign in again if asked. Do not clear browser storage. |
| Purple conflict badge | Stop making further edits in that browser until the data situation is understood. Export a backup from the browser that contains the records you need to preserve. Do not repeatedly retry imports or overwrite another browser's data. |
| The greeting appears but no badge is visible | Confirm that this is a registered dealer login rather than Guest mode. The badge is intentionally hidden for guests and until a dealer sync status is available. |
| Theme button appears not to change the page | Click once and allow the page to update. The theme selection is stored under `psv-theme`. If an older cached page is still open after a frontend update, perform a normal page refresh and try again. Do not clear site data or localStorage as a theme troubleshooting step. |
| A frontend update is not visible yet | Confirm the GitHub Pages deployment has completed, then refresh the page normally. A frontend-only update does not require a Cloudflare Worker deployment. |

### Theme toggle regression fix

A duplicate click listener had been attached to the theme button. One click could therefore apply the selected theme and then immediately toggle it back, making the button appear unresponsive. The duplicate listener was removed; the remaining handler calls the theme application routine once and saves the selected value to `psv-theme`. The theme preference itself is unchanged, and existing saved light/dark preferences are retained.

### Scope and data-safety notes

- The badge is a visual status indicator; it does not itself perform a sync or repair a failed cloud request.
- The badge's green state means the app reported a successful cloud sync. It is not a substitute for periodic JSON exports.
- The badge and theme-toggle fixes are frontend changes. They do not require changing the D1 schema or deploying the Worker.
- The local recovery snapshot and portable **Export backup** file are different safeguards. Keep both the browser's local data and an external backup until the account's cloud data has been verified.

---

## Reliability tools

- **Check my data** (Backup section): a read-only check that compares stock with the stock-in and sale history, and looks for duplicate records, payments above a sale total, empty sale lines, future-dated records and unmatched free units on the wholesaler account. It never changes data.
- **Cloud storage meter** (Backup section, registered dealers): shows how full the cloud copy is against the Worker limit. It turns amber at 70% and red at 90%, and the sync message warns from 85%.
- **Slow or offline network**: the PDF (jsPDF) and OCR (Tesseract) libraries no longer block the page. They load on demand, are prefetched a few seconds after start-up, and are cached by the service worker (`sw.js`, now registered) after the first successful load. A first-ever load still needs one online visit.
- **App version**: shown at the bottom of the page. `APP_VERSION` in `index.html` is bumped by hand in each PR.
- **Browser smoke test**: `node tests/browser-smoke.test.cjs` loads the real page in headless Chromium (needs `npm install --no-save playwright`; skipped if missing) and runs on every push to `main` and every pull request.

## Stock before/after and sale edit history

- Every product line in a saved stock-in shows the stock before and after that entry, for example `4 → 7`. New entries store the exact "before" quantity; entries without a stored value are rebuilt from the records by replaying stock-ins, sales and Clear Stock in date order. Only the oldest entry of each product (nothing recorded before it) is shown with a `~` as an estimate; everything after it is calculated exactly from the records. The Stock-in Cart shows the same preview live (`5 → 9`) before you save.
- Each edit of a sale is one line ("Edited 6 Nov 2026, 3:30 pm · 3 changes") in the Customers panel and in Sale History. Tapping it opens a popup with the changes made in that edit (added, removed or changed products, paid and free shown separately, plus any total, type or date change) followed by the full product list after that edit. Each edit starts from the previous edit's list and the last edit's list is the same as the sale card. A "Created … · N products" line above the edit lines shows the starting point.

## Product trail (tap a product in the stock list)

- Open **View stock list** and tap any product. Products that are now out of stock are listed after the in-stock ones (dimmed, Qty 0) and open the same popup. It shows every movement of that product with a running balance, newest first: stock-ins, sales (with free units noted), sale edits ("returned 1 to stock" / "took 1 more") and Clear Stock. Entries that were edited after saving are marked.
- Type your **Physical count** in the popup to see the difference from the app straight away. The count is not saved.
- The popup warns when the records add up to a different number than the app shows, and when a product's stock was last changed with no sale or stock-in behind it (for example a deleted sale).
- It only reads existing data and adds no new panel to the page.

## Search shows the top result

- While you type in the product search, the top result is shown in Product Details a quarter of a second after you stop typing, and it changes as the top result changes. The result list stays visible with the shown product highlighted ("Showing"), and Add to Cart works straight away. Tapping another result selects it as before.

## Important operating notes

- A working internet connection is required to load the product catalogue and external OCR library.
- Camera permission is required for camera scanning. Product selection from the available-stock dropdown can be used in Selling mode without scanning.
- OCR results can be imperfect. Always verify the product name and price details before adding or checking out.
- A match score is a similarity measure, not a correctness guarantee.
- Manual search stock labels reflect the currently loaded inventory for the active dealer account (or the local guest inventory).
- Actual Sale and Record Sale have different inventory effects. Confirm the selected sale type before checkout.
- Checkout records the amount received when PAID is selected; a smaller amount is PARTIALLY PAID. UNPAID and NOT SPECIFIED remain separate choices. Later collections are tracked as dated entries. Payment-method logging (Cash / Online) is not exposed as a control.
- Guest-mode data is not synchronised. Registered dealer data synchronises through the authenticated Worker API and D1.

## Repository and deployment

### Main files

| File / location | Purpose |
|---|---|
| index.html | Main application: markup, styles, scanner, OCR, stock, sales, history, and backup logic |
| manifest.webmanifest | Web app manifest referenced by the page |
| README.md | Project and user documentation |

Keep companion files referenced by the HTML in the repository. The Cloudflare Worker source/configuration is a separate deployment component and is not contained in the frontend HTML.

### Live website

GitHub Pages serves the application at:

https://vinay3301.github.io/PRODUCT-SCANNER-VESTIGE/

### Updating the frontend

1. Make frontend changes in a dedicated Git branch.
2. Review the diff and run the repository's applicable regression checks.
3. Open a pull request into main.
4. Merge only after the changes and checks have been reviewed.
5. Confirm the GitHub Pages deployment and test the live website.

A frontend-only README or HTML change does not require a Cloudflare Worker deployment.

---

*Documentation updated against the current `main` branch frontend and dealer login UI regression tests. This guide also documents the inline cloud-sync badge states, local recovery-snapshot behaviour, troubleshooting steps, and the duplicate theme-toggle listener fix. Keep it synchronized with future UI and workflow changes.*


---

## Cloud account storage foundation

The registered-dealer account system and D1 data-sync endpoints are implemented. The database foundation is defined in `migrations/0001_create_dealer_accounts.sql`.

The D1 schema prepares four tables:

- `dealers`: dealer name, globally unique keyed PIN lookup value, secure PIN hash and account status.
- `dealer_data`: one versioned JSON business-data document per registered dealer.
- `dealer_sessions`: hashed session tokens with expiry and revocation timestamps.
- `login_attempts`: server-side failed-attempt windows and lockout timestamps.

PINs and session tokens must never be stored in plaintext. The Worker uses `PIN_LOOKUP_SECRET` for keyed PIN lookup and secure PIN verification. Only authenticated dealer sessions can read or update the matching dealer's D1 record. Guest-mode data remains in browser `localStorage` and is not uploaded to D1.

### Cloudflare Worker configuration

The frontend and product-catalogue API are separate deployments:

- `wrangler.jsonc` belongs to the GitHub Pages frontend Worker project.
- `worker.js` contains the product-catalogue route, PIN account endpoints (`/auth/register`, `/auth/login`, `/auth/session`, `/auth/logout`), and authenticated dealer data endpoints (`GET /data`, `POST /data`).
- `wrangler.api.jsonc` is the dedicated Wrangler configuration for `vestige-products-api`. It declares the D1 binding as `DB` and points to the existing `vestige-dealer-data` database.
- The API configuration also points Wrangler migrations to `migrations/`.

Keep these configurations separate. Do not deploy the frontend configuration as the product API Worker, or vice versa.

### Apply the D1 migration

The D1 database has already been created in Cloudflare. From the repository root, apply the checked-in migration to that existing remote database with:

```sh
npx wrangler@4 d1 migrations apply vestige-dealer-data --remote --config wrangler.api.jsonc
```

The migration creates the account, dealer-data, session, and login-attempt tables. It does not deploy or change the running product API Worker.

### Validate or deploy the product API Worker

Validate the API Worker configuration without deploying:

```sh
npx wrangler@4 deploy --config wrangler.api.jsonc --dry-run
```

A real API Worker deployment, when Worker source changes are not already deployed through the connected Cloudflare build, uses:

```sh
npx wrangler@4 deploy --config wrangler.api.jsonc
```

Do not run the real deploy command as part of the database migration step. The public catalogue remains available at `GET /`; account and data routes require a valid dealer session.

Do not commit PIN lookup secrets, authentication secrets, or other credentials to this repository. The D1 `dealer_data` row is isolated by the dealer ID taken from the authenticated session, and version checks reject stale writes.

**Customers sort.** The "Due only" filter was replaced by a **Sort** checkbox. Unchecked: customers with the highest amount due first. Checked: customers whose newest sale was created most recently first. All customers are always listed.
