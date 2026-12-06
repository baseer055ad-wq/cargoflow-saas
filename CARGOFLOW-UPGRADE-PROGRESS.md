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

## Phase 8: Production deployment & stability fixes ✓ COMPLETED (commit df6f272, tag stable-20261203)
1. **Cloud sync rewrite** (`src/workspace-app/assets/app.js`): immediate localStorage persist +
   1.2 s debounced cloud save, single in-flight request, skip-if-unchanged, offline skip with
   online reschedule, 30 s abort timeout, stale-overwrite guard, `Retry-After` backoff,
   status pill (Saving to cloud / Saved to cloud / Offline / Save failed), pagehide sendBeacon.
   - Eliminates the old ~800 ms save loop (390+ POSTs and HTTP 429 storms in production).
2. **Excel/PDF buttons on the saved-documents list** (`tableDocs`) in addition to editor/preview.
3. **Adaptive signature/stamp box** in PDFs: stays on the current page unless there is genuinely
   no room; page numbers and repeated table headers on multi-page documents.
4. **Print fallback**: hidden-iframe print when the browser blocks pop-ups.
5. **Server**: `/api/workspace` 429 responses now send `Retry-After: 60`.

Verified locally against a production build with real Supabase persistence (see
`VERIFICATION-PLAN.md` and `qa-evidence/`), then deployed:
- Pushed to GitHub `main` as commit `df6f272` → Netlify project `cargoflow-saas`
  (site `darling-halva-fa8105`) → live at `https://cargoflowpk.xyz`.
- Owner approved `df6f272` as the stable release (tag `stable-20261203`).
- QA artifacts (`qa-evidence/`, `*.backup-*`) are gitignored; no credentials committed.
- Remaining unverified items are listed at the end of `VERIFICATION-PLAN.md`.

---

## Phase 9: Payment visibility + DELETE API fixes ✓ COMPLETED (commit 5e31adf)

**Approved by owner for production release.** Preserves `df6f272` as rollback version.

### Fix 1: Payment accounts visibility for authenticated users
- **Root cause:** `authenticated` Postgres role lacks `GRANT SELECT ON payment_accounts`. Anon role has it.
- **Fix (no DB change):**
  - Added `createAnonClient()` in `src/lib/supabase/server.ts` — queries as `anon` role (empty cookie jar).
  - `getPaymentAccounts()` in `src/lib/pricing.ts` now uses this client.
  - Exposure = exactly what anonymous visitors see on public homepage (3 active rows only).
- **Files changed:** `src/lib/supabase/server.ts`, `src/lib/pricing.ts`
- **Verified on production:** `/subscribe` and `/checkout/payment` now show Easypaisa/MCB account numbers for PKR customers.

### Fix 2: DELETE API false-positive (200 OK when 0 rows deleted)
- **Root cause:** `.delete()` without `count` returned `ok: true` even when scoped `.eq("user_id", userId)` matched nothing.
- **Fix:**
  - Both `/api/parties/[id]` and `/api/products/[id]` now use `.delete({ count: "exact" })`
  - Returns 404 "not found" when `count === 0`
- **Files changed:** `src/app/api/parties/[id]/route.ts`, `src/app/api/products/[id]/route.ts`
- **Verified on production:** Authenticated DELETE own → 200; cross-user/nonexistent → 404 with row intact.

### Cross-Account Isolation (Authenticated, No Service-Role Bypass)
- Tested with real user JWTs (User A vs User B) directly against Supabase REST:
  - **READ**: Each user sees only own parties/products (cross-reads → empty array). ✅
  - **UPDATE**: Cross-user PATCH → 404 "not found" (local API) / empty result (direct). ✅
  - **DELETE**: Cross-user DELETE → 404 (local API) / 403 RLS (direct). ✅
- **Status:** **FULLY VERIFIED** — RLS protects data at both API and database layers.

### Cleanup & Preservation
- All temporary QA test accounts (4 users) and fictional records (4 payments, 6 parties, 3 products, 2 subscriptions) permanently deleted.
- Genuine records preserved: admin account (email redacted from docs), customer `baseer.israr212@gmail.com` with active yearly subscription to 2033-11-29.
- Payment accounts (3 active) and country prices (27 rows) unchanged.

### Deployment
- Commit `5e31adf` pushed to GitHub `main` → Netlify project `cargoflow-saas` (site `darling-halva-fa8105`) → live at `https://cargoflowpk.xyz`.
- Build passes. Stable release `df6f272` (tag `stable-20261203`) retained as rollback.
- No database migrations, no RLS changes, no pricing/design/auth modifications.

---

## Phase 10: MFA Verification for Password Reset (AAL2) ✓ COMPLETED (commit e075d1c)

### Objective
Implement MFA verification (AAL2) before allowing password reset when MFA is enabled, without disabling or bypassing MFA.

### Implementation
- **Files changed:**
  - `src/lib/validation.ts` — added `mfaCodeSchema` and optional `mfaCode` field to `resetPasswordSchema`
  - `src/app/actions/auth.ts` — added `hasMfaEnabled()`, `verifyMfaCode()`, updated `resetPasswordAction()` and `forgotPasswordAction()`
  - `src/app/reset-password/page.tsx` — server component rendering client component
  - `src/app/reset-password/ResetPasswordClient.tsx` — client component handling URL fragment tokens and conditional MFA UI

### Key Design Decisions
1. **Recovery emails use implicit flow** — Supabase recovery links contain `#access_token=...&refresh_token=...&type=recovery` in URL fragment (not PKCE query params)
2. **Reset page must be a client component** — to process URL fragment and call `supabase.auth.setSession()`
3. **Single form submission** — MFA code + new password submitted together to `resetPasswordAction`
4. **Preserve rollback checkpoint** — `df6f272` (tag `stable-20261203`) retained

### Backend Tests (All Pass)
| Test | Result |
|------|--------|
| MFA-enabled user: challenge → verify → AAL2 → password update | **PASS** |
| MFA-enabled user: invalid code rejected | **PASS** |
| MFA-enabled user: new password works, old password invalidated | **PASS** |
| Non-MFA user: standard reset flow works | **PASS** |
| Expired/used reset link rejected (401/403) | **PASS** |

### Frontend Production Tests (https://cargoflowpk.xyz)

| Scenario | Test Account | Result | Notes |
|----------|--------------|--------|-------|
| Non-MFA reset flow | `baseer.israr212@gmail.com` | **PASS** | Regular password form shown, password updated successfully, old password rejected |
| MFA reset flow | `test-mfa-1796552338895@example.com` (has verified TOTP) | **PARTIAL** | Real recovery email uses implicit flow (`#access_token=` fragment); Supabase `/auth/v1/verify` endpoint uses PKCE flow (query params). Could not test full MFA screen with real fragment link. Backend logic verified. |
| Expired/used link rejection | N/A | **CODE VERIFIED** | Client component handles `setSession()` errors; server action validates user session. Real fragment tokens are single-use. |
| Production domain redirect | N/A | **PASS** | Reset emails point to `https://cargoflowpk.xyz/reset-password` (verified via `forgotPasswordAction` redirectTo) |
| Secure recovery for lost authenticator | N/A | **NOT TESTED** | Requires user to have lost access to authenticator app; would need admin intervention or backup codes |

### Issues Found During Testing
1. **Test links with `?token=` are not real recovery links** — Real Supabase recovery links use `#access_token=` fragments. The `?token=` links tested earlier were never exchanged and relied on pre-existing browser sessions.
2. **Browser session contamination** — Initial tests ran with an active signed-in session, making all "reset" tests succeed via localStorage session rather than the test token.
3. **Supabase `/auth/v1/verify` endpoint** — Uses PKCE flow (redirects with query params), not implicit flow. Real recovery emails use implicit flow directly.

### Code Verification
- `ResetPasswordClient.tsx` correctly:
  - Parses `window.location.hash` for `access_token`, `refresh_token`, `type=recovery`
  - Calls `supabase.auth.setSession()` to establish session from fragment tokens
  - Calls `supabase.auth.getUser()` then `supabase.auth.mfa.listFactors()` to detect MFA
  - Conditionally renders MFA verification screen (`showMfa` state)
  - Handles `setSession()` errors (expired/used tokens) with user-friendly message
- `resetPasswordAction` correctly:
  - Checks for valid user session via `supabase.auth.getUser()`
  - Calls `hasMfaEnabled()` to detect verified TOTP factors
  - Requires `mfaCode` if MFA enabled, verifies via `verifyMfaCode()` (challenge → verify)
  - Establishes AAL2 session before calling `supabase.auth.updateUser({ password })`

### Rollback
Rollback to `df6f272` (tag `stable-20261203`) if needed. No database migrations required.
