# CARGOFLOW UPGRADE PROGRESS

## Phase 1: Project Inspection & Checkpoint ✓ COMPLETED
- Created git checkpoint: "Initial checkpoint before document upgrade"
- Inspected existing project structure
- Identified key files: app.js (2202 lines), workspace-app/index.html, styles.css
- Verified existing functionality: authentication, dashboard, parties, products, shipments, documents, freight calculator, currency

## Phase 2: Commercial Invoice & Proforma Invoice Upgrade ✓ COMPLETED (commit e648c56)
1. **paperCSS()** — inv24.com pattern: 2×2 party grid (.party-row/.party-col), professional table styling (.items/.center/.right), totals block, declaration & signatures; backward-compatible classes kept (.paper-parts, .part, …)
2. **docMarkup()** — invoices get the 2×2 grid (Shipper | Invoice details / Consignee | Import party); other types keep the 3-column layout; items table, totals, declaration, dual signatures, footer
3. **exportExcelPro()** — party section mirrors the 2×2 grid for invoices, 3-column for the rest

## Phase 3: Per-Document PDF Engine ✓ COMPLETED (commits 79b0f67, 2b31163, 2961ff5)
- Dedicated pdf-lib renderer per document type (no more generic table dump):
  - **Commercial invoice / Proforma**: 2×2 party boxes, items table, totals block, declaration, dual signatures, page numbering ("Page x of y")
  - **Packing list**: packages/marks columns, gross/net/measurement totals row
  - **Bill of Lading**: 3-party boxes (shipper/consignee/notify), freight terms, originals, place of issue
  - **Goods Declaration**: Import GD (Form I) / Export GD (Form E) declaration type, GD ref, collectorate
  - **Delivery Order**: DO number, valid-until, terminal/release fields
  - **Shipping Instructions**: booking lines, remarks, signatory
  - **Certificate of Origin**: origin criterion, certificate no., chamber of commerce
- Shared drawing kit (`pdfMakeKit`): head/box/table/partyBox/noteBox/signatures/status-code strip, A4 portrait, automatic pagination

## Phase 4: Form Fields + Excel Sections ✓ COMPLETED (commit e193e8c)
- Per-type document form fields (BL freight terms/originals/place of issue, GD kind/ref/collectorate, DO number/valid-until/terminal, origin criterion/certificate/chamber, invoice import-party block with tax/reg/phone)
- **exportExcelPro()** per-type special sections mirroring each PDF layout; sheet naming per document type

## Phase 5: Freight Calculator Upgrade ✓ COMPLETED (commit 4974c68)
- Shipment link select: pick a saved shipment → goods value, qty, volume, chargeable weight auto-fill and recalculate
- Volume (m³) and chargeable weight (kg) inputs; shared `freightCalc(f)` helper
- Margin scenario table (10% / 20% / 30% + target) in the UI
- `exportFreightPdf` (inputs + landed cost + scenario table) and `exportFreightExcel` (inputs + MARGIN SCENARIOS section)

## Phase 6: FX Reference Rate Matrix ✓ COMPLETED (commit a3f31ea)
- `fxMatrixMarkup()` + `FX_MATRIX_BASES/QUOTES` (USD, EUR, GBP, CNY, AED, PKR) on the currency page
- "Fetch matrix rates" pulls every cross pair and saves to `db.rates`
- `exportFxMatrixPdf` / `exportFxMatrixExcel`; fixed `await render?0:0` typo

## Phase 7: Regression Testing & Export Verification ✓ COMPLETED
- **`scripts/verify-exports.mjs` + `scripts/run-verify.mjs`**: Node harness that loads the real `app.js`
  (via `__CF_TEST_HOOK__`), stubs the DOM, seeds a realistic workspace (company, 3 parties, 2 products,
  1 shipment, 8 documents, 20 FX pairs) and drives **every** export function, capturing the produced Blobs.
  - Runs app.js in the Node realm (`new Function`) — vm-realm arrays/objects silently fail pdf-lib
    (`instanceof Array/Object` validation) and ExcelJS (`row.values` setter)
  - PDFs re-parsed with pdf-lib (page count, A4 size) and content streams inflated with zlib to verify drawn text
    (hex `<…>Tj` and literal `(...)Tj` operators)
  - Spreadsheets re-opened with ExcelJS; every cell value checked
- **34/34 export flows PASS** — see `docs/EXPORT-VERIFICATION-REPORT.md`, samples in `docs/samples/`
  (8 document types × PDF+Excel, Word invoice, print/HTML, freight PDF/Excel with margin scenarios,
  FX converter + rate matrix PDF/Excel, parties/products/shipments PDF/Excel, JSON backup, CSV)
- **Real bugs found & fixed by the harness:**
  1. `renderBL` referenced `sumW` from another renderer's scope → BL PDF crashed with ReferenceError
  2. Products PDF read `p.hs`/`p.price` instead of `p.hs_code`/`p.default_price` → empty HS and 0.00 price columns
  3. `.productPick` line-item autofill read the same wrong keys → saved products filled no HS/price
  4. Renderer field gaps: BL table missing freightTerms/originals/placeOfIssue; GD missing declaration type;
     Origin missing criterion/certificate/chamber (closed before verification)
- `node --check` PASS · `next build` PASS (TypeScript + all routes)

## Regression status
- Auth, subscriptions, payments, party/product saving, RLS, cloud sync and exchange rates untouched —
  verification harness stubs those network calls and confirms exports work from local workspace data
- No new domains, databases or hosting projects
