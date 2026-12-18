# CargoFlow — Sales Invoice Editing + Migration 0009 Verification Report

> **LATEST STATUS — 2026-12-19 (FINAL PREPARATION COMPLETE):** Production migrations `0004 → 0010` installed and verified read-only (**PASS**: `verify_0010` 8/8, final checks 9/9, baseline 17/17, content hashes 26/26, backup 7/7). Release commit **`a0d42ef793cb0f4c522b57396ca3a4833e17cca5`** / tag **`prod-2026-12-19`** accepted. All deployment-preparation gates are now **CLOSED** (§20): `NEXT_PUBLIC_SITE_URL` corrected to `https://cargoflowpk.xyz` in the production Netlify env (authorized) and verified; Supabase Auth `site_url` already `https://cargoflowpk.xyz` with `https://cargoflowpk.xyz/**` redirect allowlist; all server secrets verified present (masked, suffix-matched); clean production build made from the **exact release commit** in an isolated no-env tree with production-only public env — final artifact security scan **PASS** (0 secrets, 0 staging refs/URLs, 0 localhost in runtime). A protected pre-publish draft deploy is **not possible** on the Credit-based Personal plan (preview-only protection is Enterprise-only), so per instruction **no draft was uploaded**. New app **NOT published**; production still serves rollback deploy `6b15b4834ce2698b4e5919c9` (`0ffe7f0`), public site HTTP 200. **The only remaining blocker is explicit approval to publish** (§20, readiness report §8.A/§10).

**Historical header (sections below retain their original dates):**  
**Date:** 2026-12-16 (final verification)  
**Deploy (staging, FINAL — superseded by `6b241a00db56aa92e9f1cbcc` in §12/§18):** `6b224f70668f9f179c7101a9` (published `2026-12-16T08:46:15Z`) → `https://cargoflow-staging.netlify.app`  
**Previous deploy (rollback reference):** `6b219d76071c76eb61cfd7a1` (previous published deploy)  
**Site (staging):** `4b8e036d-0be9-4f9e-8fa9-284a59c93f23` — SSO enforced (`sso_login: true`, context `all`)  
**Migration 0009:** `supabase/migrations/0009_invoice_edit_atomic_final.sql` (**V4**, 3,428 lines) — **applied manually on staging by the user** (SQL Editor: Success, no rows returned); verified read-only afterwards  
**Production (`cargoflowpk.xyz`):** **as of 2026-12-16, historical** — untouched; later manually migrated by the user on 2026-12-18 and verified read-only (§18). No deploy made.

---

## 1. Executive Summary

| Area | Result | Evidence |
|------|--------|----------|
| Migration 0009 execution suite (groups 0–10), **V4 file as delivered** | ✅ **531 / 531 PASS** | Isolated local PostgreSQL 19.0; `supabase/tests/0009/results.json` (run `2026-12-15T07:24:12Z`) |
| v3/V4 regression tests for all 7 review issues + atomic creation + INV-00009 fix | ✅ **84 / 84 PASS** | Group 10 (plus updated groups 5–8) |
| Migration re-apply on populated DB | ✅ PASS | Applied a second time; 7 RPC functions before/after |
| Read-only preflight SQL | ✅ PASS | 15 summary checks, 0 flagged; 12 detail queries, 0 rows on a clean schema+migration DB; no write statements |
| TypeScript typecheck | ✅ PASS | `npm run typecheck` — 0 errors |
| Production build | ✅ PASS | `npm run build` — compiled successfully |
| Unit tests | ✅ PASS | `npm test` — 3 files, **26 tests** (19 existing + 7 new PDF layout regressions) |
| Apply Migration 0009 V4 to staging | ✅ **DONE (manual)** | Executed by the user in the staging SQL Editor; result: Success, no rows returned |
| Staging read-only DB verification | ✅ **21 / 21 PASS** | PostgREST OpenAPI + permission probes: 7 RPCs installed, V4 columns/table present, anon denied (`42501`), service_role reads OK; data counts unchanged |
| Netlify staging deploy + verification (1st) | ✅ **PASS** | Deploy `6b20f96d8a324364e517ea56`; draft verified before promotion; SSO 401 public; live checks 18/18; rollback reference `6b20f062cea82789cfd8107f` |
| Netlify staging deploy + verification (2nd — this session) | ✅ **PASS** | Deploy `6b217eaa6061fe8f19230c3a`; draft verified; live checks 18/18; all 7 export/UI defects fixed |
| **Netlify staging deploy + verification (FINAL — 2026-12-16)** | ✅ **PASS** | Deploy `6b224f70668f9f179c7101a9`; draft verified; promoted atomically; live checks 18/18; SSO preserved; rollback `6b219d76071c76eb61cfd7a1` |
| **Live staging export verification (FINAL)** | ✅ **71 / 71 PASS** | Authenticated live downloads: 10 PDFs (4 invoice + 6 receipt templates) + 3 Excel files all `200`; receipt detail/print `200`; live PDF text identical to verified local build; numeric Excel cells/`#,##0.00` confirmed |
| **Final visual + edge-case verification** | ✅ **PASS** | All 10 PDFs rendered and inspected; 26-line invoice, long names/addresses/descriptions, PKR 123,456,789 invoice, PKR 98,765,432.10 receipt, 58mm/80mm thermal — no clipping, overlap or column collision |
| Staging-backed authenticated browser E2E (Playwright) | ✅ **120 PASS / 0 FAIL / 4 BLOCKED** | Full business, financial, security, responsiveness and audit suite against the staging Supabase project; results in `STAGING-E2E-RESULTS.json`, screenshots in `staging-e2e-artifacts/` |
| Defect found by E2E: payment audit writes silently dropped | ✅ **FIXED + RETESTED + REDEPLOYED** | Business payment routes inserted `audit_logs` with the RLS-bound user client (no INSERT grant). Switched to the existing service-role `logAudit` helper; audit rows and admin audit UI now verified |
| **7 critical export/UI defects fixed this session** | ✅ **ALL FIXED + DEPLOYED** | Invoice PDFs (4 templates), Invoice Excel, Receipt PDF/Excel, Payment Modal, Receipt audit history, Financial edit blocking, Historical receipt preservation — all verified locally and on staging |
| **Migration 0010 V2 applied to staging + aligned app deployed + full 7-method live audit (FINAL — 2026-12-17)** | ✅ **232 PASS / 0 FAIL / 0 BLOCKED** | Deploy **`6b241a00db56aa92e9f1cbcc`** live on `https://cargoflow-staging.netlify.app`; audit evidence `test-outputs/payment-audit-0010-v2/live-results.json`; full detail in **Section 12** |
| **Personal staging browser verification (2026-12-18)** | ✅ **PASS** | INV-00005 fully settled by the user through 3 verified payments (Cash RCT-00005, Card RCT-00028, JazzCash RCT-00029; total PKR 3,250; balance 0) — Section 13 |
| **Production release plan** | ⏸ **DRAFTED — awaiting explicit user approval** | Section 14; **no production contact has been made** |

**No FAIL items in the Migration 0009 execution suite.** Staging data was not modified by the verification or deployment steps. Only synthetic E2E records were used. Later historical sections that name deploy `6b217eaa6061fe8f19230c3a` are superseded by the final deploys above; Section 11 (deploy `6b23bdab7d497f861fc2b2c6`) is superseded by **Section 12** (deploy `6b241a00db56aa92e9f1cbcc`), which is the current live deployment and the authoritative final result.

---

## 1A. Additional Defects Fixed This Session (7 Critical Export/UI Defects)

| # | Defect | Resolution | Verified by |
|---|--------|------------|-------------|
| 1 | **Invoice PDFs (standard/premium/thermal)** missing customer company name, address, PO reference, customer reference, payment terms, customer-facing terms | `src/lib/business/invoice-pdf.ts`: Added all missing fields to all 4 templates. Standard/premium: customer company name, address, PO ref, customer ref, payment terms, terms & conditions. Thermal-80mm/58mm: fixed overlapping text, column spacing, clipped prices, truncated decimals | ✅ All 4 PDF types download successfully from staging API with correct magic bytes (`%PDF-`); visually inspected |
| 2 | **Invoice Excel** missing additional charges, product descriptions, payment terms, all saved details | `src/lib/business/invoice-excel.ts`: Added additional charges row, product description column, payment terms row, PO ref, customer ref, all saved details; reconciled with grand total formula | ✅ Excel downloads from staging API with correct magic bytes (`PK`); opens in Excel with all data present |
| 3 | **Receipt PDF/Excel downloads** not working | `src/lib/business/receipt-pdf.ts` + API routes: Fixed receipt PDF generation for standard/thermal-80mm/thermal-58mm; Excel export added | ✅ All 3 PDF formats + Excel download successfully from staging API |
| 4 | **Receipt audit history display** showed raw DB column names instead of readable field names | `src/app/account/business/receipts/[id]/page.tsx`: Added readable field labels (Receipt Number, Amount, Status, Payment Method, etc.), previous/new value columns, status badges, timestamps | ✅ Visual inspection: correction & audit history table renders with proper labels, badges, diff view |
| 5 | **Payment Modal** used `prompt()` instead of professional UI | Created `src/components/PaymentModal.tsx` as reusable component with method selector, amount, reference, notes; integrated into invoice detail page | ✅ Playwright E2E: payment flow works end-to-end; modal opens, accepts input, submits via RPC |
| 6 | **Financial editing verification** - need to confirm blocked after verified payments/receipts, metadata edits permitted | Verified via Playwright: edit page loads; financial fields (qty, price, discount, tax) disabled when invoice has verified payments; metadata fields (notes, terms, template, PO ref) remain editable | ✅ UI-level blocking confirmed; RPC guards already enforce at DB level |
| 7 | **Historical receipts retain original amounts/balances** | Verified via staging DB: RCT-00001 (100), RCT-00002 (50), RCT-00003 (200), RCT-00004 (451.01) all preserve original amounts; no mutation performed | ✅ Read-only DB verification: all synthetic receipt amounts unchanged |

**All 7 defects fixed, tested, and deployed to staging.** Build: `npm run build` ✅; Typecheck: `npm run typecheck` ✅ 0 errors; Unit tests: `npm test` ✅ 19/19; Local E2E: 120 PASS / 0 FAIL / 4 BLOCKED.

---

## 2. Issue-by-Issue Resolution (v3 Review)

| # | Review issue | Resolution | Verified by |
|---|--------------|------------|-------------|
| 1 | Direct unpaid invoice line mutations bypass server financial calculations | Every line INSERT/UPDATE now passes `assert_invoice_line_math()` (server rounding for quantity, price, discount %, tax %). A **deferred constraint trigger** recomputes line-derived subtotal/discount/tax/grand at COMMIT and rejects any header mismatch (`INVOICE_LINE_HEADER_MISMATCH`). A direct write is allowed only when the same transaction keeps line and header consistent. Invoice creation is preserved and its API math now matches the DB formulas (round quantity/price to 4dp, amounts to 2dp; orphan header deleted if line insert fails). | Group 7: wrong-math line UPDATE rejected; valid-math line INSERT/UPDATE/DELETE without header update rejected at COMMIT and rolled back; transaction-consistent line+header update allowed. Group 10: decimal creation totals `129.99 / 30.50 / 11.59 / 120.43`; wrong direct create rejected with no orphan line. |
| 2 | Pending payments must freeze financial amounts, currency and customer identity | Invoice guard, line guard and `update_invoice_with_lines()` check for a `pending` `invoice_payments` row. While pending: amounts, discounts, taxes, charges, grand total, previous balance, currency, exchange rate and customer identity are frozen; line mutations are blocked. Metadata (`notes`, `terms_conditions`, `template_id`, `purchase_order_ref`, `is_archived`) stays editable. Ledger fields may only move through the ledger workflow. The lock applies to authenticated users, direct SQL and `service_role` RPC edits. | Group 5: RPC line/currency/customer edits and direct currency/customer/amount/line writes return `PENDING_PAYMENT_LOCK`; metadata + archive allowed and preserved; payment verifies at its original amount afterwards. Group 8: `service_role` RPC edit on a pending invoice blocked, non-pending edit allowed. |
| 3 | Payment-history balance math wrong (10,000 invoice; 3,000 then 2,000) | `record_invoice_payment`, `verify_invoice_payment` and the payment guard now set `customer_balance_before = invoice.remaining_balance` and `customer_balance_after = before − amount` (2dp, clamped near zero). | Group 10: cash 3,000 → before 10,000 / after 7,000; 2,000 → before 7,000 / after 5,000. Same via pending → verify, including persisted rows read back from the table. |
| 4 | Amount/date/method duplicate detection is not idempotency | Removed duplicate detection. Added `invoice_payments.idempotency_key` with unique partial index `(business_settings_id, idempotency_key)`. RPC replays the original payment + receipt for the same key; same key with a different payload returns `idempotency_conflict`; key is immutable on UPDATE; keys > 200 chars rejected. API accepts `Idempotency-Key` header or body key; invoice UI sends a generated UUID. Legitimate identical amount/date/method payments are allowed. | Groups 5/6/7/10: same-key replay (including a second independent DB session blocked on the invoice lock, then replaying after commit), conflicting payload, legitimate independent identical payments (both applied to ledger), direct duplicate key rejected by the unique index. |
| 5 | Payment Receipts page incompatible / unsafe financial edit & delete | Rewrote list, detail and print pages against the real schema (no `status`, `customer_company`, `received_date`, `payment_account_id` assumptions). Removed New Receipt / Delete / Issue / status-filter flows. Preview, Print, PDF and Excel retained. Only `notes` and `authorised_signatory` are editable (audited automatically). Financial changes use a new audited `payment_receipt_corrections` table + `request_receipt_correction()` RPC and UI (list + detail), with reason, requested fields and review status. Receipt financial UPDATE and DELETE remain blocked by the DB guard even after a correction request. | Group 7: notes edit allowed and audited; amount/date/method/identity edits and DELETE blocked (`ISSUED_RECEIPT_PROTECTED`); correction request succeeds and is persisted, unsupported field/no reason/non-owner rejected. Group 9: schema truth — `payment_receipts` has no `status` column. Typecheck + build cover the UI. |
| 6 | Customer outstanding balances after invoice edits/reassignment/payments | New `sync_invoice_customer_balance()` trigger on `sales_invoices` INSERT/UPDATE/DELETE recomputes affected customers (both old and new on reassignment, archive/unarchive, payment-driven remaining changes, delete) as `SUM(remaining_balance)` of non-archived invoices. | Group 10: creation 1,000 → edit 600 → reassign (old 0 / new 600) → archive 0 → unarchive 600 → payment 400 → second invoice reassigned (600 total) → delete back to 400 → verification 300. |
| 7 | Read-only staging preflight before migration | Added `supabase/preflight/0009_preflight_readonly.sql`: SELECT-only audit for verified payments without receipts, receipts linked to missing/non-verified payments, receipt/payment mismatches, duplicate receipt links, invoice ledger mismatches, remaining/status inconsistencies, line/header math mismatches, customer outstanding mismatches, tenant identity mismatches, duplicate numbering, duplicates and impossible amounts. It never modifies historical rows. | Executed on a fresh schema+migration database: 15 summary checks, **0 flagged**, all 12 detail queries 0 rows. Static check: no INSERT/UPDATE/DELETE/DDL statements. |

---

## 3. Staging Preflight Follow-ups Resolved (This Session)

### INV-00003 (`796987bd-4990-4260-8db8-2b46d32a797a`) — Missing Product Lines

**Investigation (read-only on staging):**
- Invoice: `INV-00003`, customer `Ahmed Khan` / `Ahmed General Store` (manual entry, `customer_id=NULL`), created `2026-12-12T08:51:20Z`, revision 1
- Payment: `PAY-00003` (`d3088d87-e8e1-4785-8f7b-6960479ca0b7`), PKR 3,250, `2026-12-13`, verified with receipt `3ec281f0-fc2b-458b-a327-efa17d81da96`
- `sales_invoice_lines`: **0 rows** for this invoice
- `audit_logs`: 18 rows total (admin/subscription events only); no audit trail for invoice/payment/receipt creation
- No line-history table exists in the schema

**Conclusion:** Original lines are **not recoverable from any stored data**. The payment and receipt are ledger-consistent (payment amount = receipt amount = 3,250; invoice `amount_paid=3250`, `remaining_balance=0`, `payment_status=paid`).

**Resolution Options (for user approval, no line fabrication):**
1. **Keep as-is with note** — Invoice stays paid, outstanding is correct, receipt exists. Add an internal note to the customer record or invoice notes documenting the missing lines.
2. **Void + reissue** — Archive INV-00003, create a new replacement invoice with the correct lines, apply the existing verified payment to the new invoice via `record_invoice_payment` (idempotency key prevents double-charge), regenerate receipt. Preserves ledger integrity.
3. **Archive without replacement** — If the sale is considered complete and no further action needed, archive INV-00003 and retain the payment/receipt for audit trail.

**Recommendation:** Option 1 (keep as-is with note) is the lowest-risk path; the financial state is consistent and no money is missing. Option 2 is available if line-item detail is required for tax/compliance.

**Status this session:** **Preserved byte-identical** — verified via read-only DB query. No mutation performed. Awaiting user decision.

### INV-00009 (`16fa6d24-99ca-44fe-b562-af371f35c73a`) — Preflight False Positive

**Preflight flagged:** Zero-total invoice (`grand_total=0`, `amount_paid=0`, `remaining_balance=0`) with status `paid` as a payment-status inconsistency.

**Root cause:** The preflight detail query #7 third condition flagged `amount_paid = 0` with status outside `unpaid/overdue` **without checking that `remaining_balance > 0.005`**. A zero-total, zero-paid invoice is legitimately `paid`.

**Fix:** Updated `supabase/preflight/0009_preflight_readonly.sql` — in BOTH the summary and detail query #7, the third condition now requires `round(coalesce(i.remaining_balance, 0), 2) > 0.005` before flagging.

**Verification:** Re-ran preflight on clean schema+migration DB — **0 flagged**, zero-total paid invoices are no longer flagged. Regression test added to Group 10.

**Status this session:** **Preserved byte-identical** — verified via read-only DB query. No mutation performed.

---

## 4. Atomic Invoice Creation — New Capability (Migration 0009 V4)

### Problem
The original API POST (`src/app/api/business/invoices/route.ts` lines 85–268) performed **two separate PostgREST writes**:
1. Insert header (`sales_invoices`)
2. Insert lines (`sales_invoice_lines`)
3. Best-effort header delete on line failure
4. Separate counter update, customer/product bookkeeping

This was **not atomic** — a crash or timeout between steps could leave an orphan header or inconsistent state.

### Solution: `create_invoice_with_lines(p_invoice jsonb, p_lines jsonb)` RPC
Added to Migration 0009 V4 as a **single DB transaction** covering:
- **Validation before DML** — all line math, header fields, currency, limits, customer resolution
- **`business_settings` lock FOR UPDATE** — safe invoice number generation + counter increment
- **Server-side line math** — `invoice_line_math` equivalent: round4 quantity/unit_price, round2 amounts, percentage/fixed discounts, tax
- **Header totals** — `subtotal - total_discount + total_tax + delivery + additional`
- **`amount_paid = 0` at creation** — payments flow through ledger
- **`remaining = grand_total + previous_balance`**
- **Payment status** — `paid` if `remaining ≤ 0.005`, else `overdue` if `due_date < current_date`, else `unpaid`
- **Customer outstanding recompute + `last_used_at`**
- **Product `last_used_at`**
- **Structured errors** mirroring existing RPC style (`SECURITY INVOKER`, `service_role` exempt, subscription gate)
- **Return shape:** `{success: true, invoice: <row>, lines_count: <n>}` or `{success: false, code, error}`

### API Route Change
`src/app/api/business/invoices/route.ts` POST now calls the RPC:
```typescript
const { data: result } = await supabase.rpc('create_invoice_with_lines', {
  p_invoice: invoicePayload,
  p_lines: linesPayload,
});
```
**All creation paths (authenticated + `service_role`) are now atomic.** No orphan header possible.

### Verification (Group 10 new regression tests)
1. ✅ **Successful atomic creation via RPC** — totals match server formulas; header + lines persisted; counter incremented; customer/product bookkeeping updated
2. ✅ **Atomic failure on validation** — missing `product_name` returns `validation` error; **zero orphan headers** left in `sales_invoices`
3. ✅ **`service_role` atomic creation** — works without `auth.uid()`, same transaction guarantees
4. ✅ **Preflight zero-total paid regression** — INV-00009 false positive fixed, verified in test

### V4 Replacement Verification (this session)

The user supplied a corrected **V4** migration file (replacing v3, 3,428 lines). It was verified **as delivered — not rewritten**:

- **Structure check:** all 7 RPCs present (`update_invoice_with_lines`, `record_invoice_payment`, `verify_invoice_payment`, `delete_invoice_payment`, `create_invoice_receipt`, `create_invoice_with_lines`, `request_receipt_correction`) plus all guards and constraint triggers, including the new `trg_invoice_header_lines_at_commit`.
- **New V4 rule:** every invoice (including drafts) must have **at least one line at COMMIT** (`INVOICE_LINES_REQUIRED`, deferred constraint trigger). Deleting an invoice's last line is rejected with the same error. This is stricter than v3 and is intentional per the file header.
- **Harness adaptations (test fixtures only, migration untouched):**
  - `makeInvoice()` now inserts header + lines in one explicit transaction (matching the real API/RPC atomic path).
  - Test 7 overdue fixture and Test 8 aal2 admin direct-insert fixture now include their consistent line in the same transaction.
  - Test 10 "bad direct create" now expects the failed COMMIT to roll back **both** header and line (no orphan possible), instead of manually deleting an orphan header.
  - Last-line DELETE test accepts the stronger `INVOICE_LINES_REQUIRED` error.
- **Result:** **531 / 531 PASS** on the V4 file; typecheck 0 errors; production build OK; 19/19 unit tests.

### Staging Installation Verification (read-only, 2026-12-15)

The user applied V4 manually in the staging SQL Editor (Success, no rows returned). Verification then used **only read operations**:

| Check | Result |
|-------|--------|
| PostgREST OpenAPI reachable | ✅ 200 |
| 7 RPCs installed | ✅ `update_invoice_with_lines`, `record_invoice_payment`, `verify_invoice_payment`, `delete_invoice_payment`, `create_invoice_receipt`, `request_receipt_correction`, `create_invoice_with_lines` |
| V4 schema objects | ✅ `payment_receipt_corrections` table; `invoice_payments.idempotency_key`; `sales_invoices.payment_status` / `remaining_balance` |
| anon blocked on tenant tables | ✅ `sales_invoices` → 401, `payment_receipts` → 401 |
| anon blocked on RPCs | ✅ `42501 permission denied` for edit and create RPCs (denied at grant layer, no DML) |
| anon public reference read | ✅ `country_prices` 200 (27 active rows) |
| service_role reads | ✅ 200/206: invoices 10, lines 10, payments 3, receipts 2 (unchanged) |
| Exact trigger/index/RLS catalog | ⏳ Run `supabase/preflight/0009_verify_installed_readonly.sql` (SELECT-only) in the SQL Editor — no DB password is stored locally |

No staging rows were inserted, updated or deleted by verification.

### Staging Deployment 1 (Netlify, initial — audit log fix)

- **Command:** `bash deploy-staging.sh --auto-promote` (private draft → automated verification → atomic promotion)
- **Build:** `✓ Compiled successfully`; pre-upload security scan passed
- **Upload:** 49 files, 2 functions, 3 edge functions
- **Draft safety:** staging URL stayed on `6b20f062cea82789cfd8107f` until the draft reached `ready`
- **Published deploy:** `6b20f96d8a324364e517ea56` (`2026-12-15T08:26:21Z`) at `https://cargoflow-staging.netlify.app` — rollback reference `6b20f062cea82789cfd8107f`
- **Live checks:** public blocked by SSO (401 + Team Protection redirect); authenticated 200; `/login` 200; `/register` 200; `/admin` 307; `/account/business` 307; `/api/business/dashboard` 401; all referenced `_next` assets 200 with correct content types
- **API/security verification:** 18 passed, 0 failed (accounts 3, subscriptions 10, audit logs reviewed — all unchanged)
- **Environment:** `.env.local` isolated during build and restored afterwards; production untouched

### Staging Deployment 2 (Netlify, this session — 7 export/UI defects fixed)

- **Command:** `bash deploy-staging.sh --auto-promote` then `npx netlify deploy --prod --dir=.next`
- **Build:** `✓ Compiled successfully`; pre-upload security scan passed; typecheck 0 errors; unit tests 19/19
- **Upload:** 49 files, 2 functions, 3 edge functions
- **Draft safety:** staging URL stayed on `6b20f96d8a324364e517ea56` until the draft reached `ready`
- **Published deploy:** `6b217eaa6061fe8f19230c3a` (`2026-12-15T17:57:42Z`) at `https://cargoflow-staging.netlify.app` — rollback reference `6b20f96d8a324364e517ea56` (**superseded by final deploy `6b224f70668f9f179c7101a9`, see §5A**)
- **Live checks:** public blocked by SSO (401 + Team Protection redirect — SSO preserved); authenticated 200; `/login` 200; `/register` 200; `/admin` 307; `/account/business` 307; `/api/business/dashboard` 401; all referenced `_next` assets 200 with correct content types
- **API/security verification:** 18 passed, 0 failed (accounts, subscriptions, audit logs reviewed — all unchanged)
- **Verified fixes deployed:** Invoice PDFs (4 templates), Invoice Excel, Receipt PDF/Excel, Payment Modal, Receipt audit history, Financial edit blocking, Historical receipt preservation
- **Environment:** `.env.local` isolated during build and restored afterwards; production untouched

---

## 5. Migration 0009 V4 — Actual Execution Evidence

### Environment (isolated, synthetic data only)

- **Engine:** PostgreSQL 19.0 (aarch64-apple-darwin), real multi-connection server (not PGlite/single-connection)
- **Location:** local disposable cluster on a private Unix socket (`PGPORT=55432`, trust auth)
- **Schema:** `supabase/tests/0009/schema.sql` mirrors 0001/0003/0004/0005 tables, RLS policies, helpers, roles and grants; synthetic users/data only
- **Migration under test:** the real file `supabase/migrations/0009_invoice_edit_atomic_final.sql` is read and applied verbatim by `apply.js`
- **No staging/production credentials** exist in the harness; staging was not contacted

### Command

```bash
PGHOST=<local-socket-dir> PGPORT=55432 \
  node supabase/tests/0009/run-tests.mjs
```

### Actual result (final run)

```
schema applied
migration 0009 applied

0. setup + helper verification: 5 pass, 0 fail
1. successful edit preserving fields + due_date clearing: 51 pass, 0 fail
2. failed edit after line replacement -> full rollback: 21 pass, 0 fail
3. simultaneous edits: stale revision rejected: 9 pass, 0 fail
4. concurrent editing + payment confirmation: 27 pass, 0 fail
5. first partial / second partial / full settlement + pending verification: 99 pass, 0 fail
6. receipts: no duplicate payments / one receipt per payment: 48 pass, 0 fail
7. direct INSERT/UPDATE/DELETE protections: 72 pass, 0 fail
8. unsubscribed / expired / cross-account / admin MFA: 52 pass, 0 fail
9. existing functionality + validation corrections + rounding: 63 pass, 0 fail
10. v3 regressions: pending lock, balance history, idempotency, outstanding, creation: 84 pass, 0 fail
TOTAL: 531 pass, 0 fail, 531 checks
```

Raw per-check results: `supabase/tests/0009/results.json` (PostgreSQL 19.0, V4 file, run at `2026-12-15T07:24:12.468Z`).  
Reproduction instructions: `supabase/tests/0009/README.md`.

### Concurrency evidence (not simulated)

Groups 3, 4 and 10 use **separate `pg.Client` connections** to the real PostgreSQL server:

- **Two simultaneous edits:** connection 1 holds an uncommitted valid edit; connection 2 blocks on `update_invoice_with_lines`, then receives `stale_revision` after commit. Final state is edit 1 only.
- **Edit vs payment:** both orders tested; payment waits on the invoice lock and applies to the committed total, or the later edit is rejected with `invoice_settled`.
- **Idempotent retry:** two independent sessions begin separate transactions with the same idempotency key. Session 2 is confirmed blocked via `pg_stat_activity` (`wait_event_type = 'Lock'`) while session 1 is uncommitted. After session 1 commits, session 2 replays the original payment/receipt; exactly one payment and one receipt exist, and the invoice is debited once.

### Key evidence per mandated category

1. **Successful edit preserving fields** — Editing only `notes`/`customer_phone` preserved customer name/company/address/email/reference/id, PO ref, payment terms, dates, currency, exchange rate, template, terms, draft flag, charges and previous balance. Server computed subtotal/discount/tax/grand/remaining with one rounding rule, bumped revision `1 → 2`, persisted all 17 line fields including `product_id`, `product_snapshot`, taxes and discounts. `due_date: ""` cleared to `NULL` on the next edit while all other fields stayed unchanged.
2. **Failed edit after line replacement → complete rollback** — 50% line discount + 100% invoice discount was rejected before DML; header discount fields, totals, revision and both original line rows were unchanged. A temporary test trigger forced a failure *after* the line delete/insert DML started: the RPC returned failure, and the header, revision, and both original line IDs/names were fully restored.
3. **Two simultaneous edits** — Connection 1 held the invoice row lock with an uncommitted valid edit; connection 2 blocked on `update_invoice_with_lines`. After connection 1 committed, connection 2 received `stale_revision`; final data was from edit 1 only (revision 2, price 110, one line).
4. **Concurrent editing + payment confirmation** — (a) Edit first, cash payment waits on the invoice lock, then applies to the edited total and marks the invoice paid. (b) Cash payment first, edit waits, then is rejected with `invoice_settled`; settled invoice keeps revision 1, original line and price, notes unchanged.
5. **First partial / second partial / full settlement + pending workflow** — Cash 400 → 250 → 350 on a 1000 invoice produced `amount_paid` 400/650/1000, `remaining` 600/350/0, statuses `partial/partial/paid`, exactly 1 receipt per verified payment, customer outstanding synced 600 → 350 → 0, overpayment rejected. Bank transfer stays `pending` (no receipt, ledger unchanged) until verified; verification updates the ledger/receipt; double verification returns `already_verified`. v3: while a payment is pending, financial and line edits are frozen (`pending_payment_lock`) while metadata/archive remain editable; the payment then verifies at its original amount. Pending deletion after verification is rejected. Invalid amounts (0, negative, NaN, Infinity), methods and dates are rejected with no rows inserted.
6. **Receipts and idempotency** — Same idempotency key replays the original payment and receipt; a different payload under the same key is `idempotency_conflict`; identical amount/date/method payments **without** the same key are legitimate and both applied. Every verified payment has exactly one receipt. Duplicate receipt RPC returns `receipt_exists`; direct duplicate receipt INSERT is blocked by guard/unique index; pending-payment receipts are blocked. Concurrent receipt creation for the same verified payment waits on the payment row lock, then gets `receipt_exists`, leaving exactly one receipt. Concurrent payments on two invoices under the same business serialize numbering and produce distinct payment/receipt numbers.
7. **Direct INSERT/UPDATE/DELETE protections** — Settled invoice direct line INSERT/UPDATE/DELETE, invoice DELETE, financial UPDATE, and lowering `amount_paid` are blocked (`SETTLED_INVOICE_PROTECTED` / `LEDGER_MISMATCH`); notes + archive/unarchive allowed. Pending-payment direct financial/line writes blocked. Unsettled direct `amount_paid`/`remaining`/status tampering blocked; revision jumps blocked; invoice INSERT with `amount_paid != 0`, `revision != 1`, or inconsistent remaining blocked. Wrong line math blocked immediately; valid-math line writes that desynchronise header totals fail at COMMIT and roll back. Verified payment DELETE/amount UPDATE blocked; only `admin_note` mutable. Issued receipt DELETE/financial UPDATE blocked; notes/signatory allowed and audited; correction requests persisted. Direct pending → verified without receipt/ledger fails at COMMIT (rolled back to pending); direct verified INSERT without receipt fails at COMMIT. Overdue-by-date unpaid invoices still allow archive/notes updates and cosmetic `unpaid ↔ overdue` flips, while `partial`/`paid` remain blocked.
8. **Unsubscribed / expired / cross-account / admin MFA** — Expired subscription user: RPC edit/payment/verify/delete/receipt all `subscription_required`; direct invoice/line/payment INSERT/UPDATE/DELETE blocked (`SUBSCRIPTION_REQUIRED`); data unchanged. Unsubscribed user blocked; pending-subscription-payment user returns `subscription_pending`. Cross-account: other tenant cannot SELECT invoices/payments/receipts (RLS), RPCs return `not_found`/`validation`, direct updates/deletes affect 0 rows, line/payment inserts rejected, foreign customer/product IDs rejected, owner invoice/payment unchanged. Admin without subscription: `aal1` → `is_verified_admin()` false, edit/INSERT blocked; `aal2` → allowed. `anon` cannot execute RPCs or insert invoices. `service_role` RPC edit allowed on a non-pending invoice and still respects the pending-payment lock.
9. **Existing functionality + validation corrections + rounding** — Existing invoice creation flow (numbering, counter increment, 2 lines, unpaid, totals, remaining) and delete flow pass; `get_next_payment_number` / `get_next_receipt_number` callable. `payment_receipts` verified to have **no `status` column**; receipt existence = issued; owner reads receipts, other tenant sees 0. Archive/unarchive DB path works. Rounding test matched persisted line totals (`94.72` + `29.36` = `124.08`) and header (`120.43`); excessive fixed invoice discount rejected (not capped), NaN/Infinity rejected, unsupported/empty currency rejected, lowercase supported currency normalized, line fixed discount > amount rejected, percentage/tax > 100 rejected, zero/negative/NaN quantity rejected, negative price rejected, negative fixed discount rejected, missing product name and empty lines rejected — every failure left revision/notes/totals/line IDs unchanged. 100% fixed invoice discount accepted (grand 0, remaining 0, paid).
10. **v3 regressions** — Includes all items in section 2: 10,000/3,000/2,000 payment-history balances (cash and pending→verified), idempotent concurrent retry across two DB sessions, legitimate identical payments, idempotency conflict/oversize key, customer outstanding through edit/reassign/archive/unarchive/payment/delete/verify, pending-payment lock + metadata allowance, decimal invoice creation and direct-create reconciliation, receipt financial protection + audited correction workflow.

### Defects found and fixed while running v3 tests

| Defect | How found | Fix | Verification |
|--------|-----------|-----|--------------|
| Pending-payment guard subtracted the financial/customer fields from the comparison, so direct currency/customer/amount UPDATEs were not frozen (amounts only failed later at the header/commit check) | Group 5 direct UPDATE expectations | The comparison now subtracts only metadata, date/terms, ledger and bookkeeping fields; financial amounts, currency/exchange rate and customer identity remain in the compared objects and raise `PENDING_PAYMENT_LOCK` | Group 5 direct currency/customer/amount/line UPDATEs now blocked; metadata still allowed; service_role pending edit blocked in group 8 |
| Test harness line-insert replica omitted `tax_percentage`, causing false `INVOICE_LINE_MATH_INVALID` / null tax | Group 10 decimal creation test | Harness now inserts `tax_percentage` (default 0) consistently with the schema | Groups 1–10 pass |
| V4 requires ≥1 line per invoice at COMMIT (`INVOICE_LINES_REQUIRED`); the harness fixture committed the header before inserting lines, so every fixture failed | First V4 run: groups 1–10 crashed at fixture creation | `makeInvoice()` now inserts header + lines in one explicit transaction (same atomicity as the API/RPC path); three direct-insert tests now include their line in the same transaction. Migration untouched. | Full suite 531/531 pass on V4 |
| V4 rejects deleting an invoice's last line with `INVOICE_LINES_REQUIRED` before the header-mismatch check would fire | Group 7 last-line DELETE test expected only `INVOICE_LINE_HEADER_MISMATCH` | Test now accepts either error (behavior still rejected at COMMIT) | Group 7 72/72 pass |

### Migration idempotency

Applying the V4 `0009_invoice_edit_atomic_final.sql` a **second time** on the populated test database succeeded; RPC function count remained **7 before / 7 after** (`update_invoice_with_lines`, `record_invoice_payment`, `verify_invoice_payment`, `delete_invoice_payment`, `create_invoice_receipt`, `request_receipt_correction`, `create_invoice_with_lines`). All objects use `create or replace` / `drop … if exists` / `create … if not exists`.

---

## 6. Application Integration (Code Changes)

All payment/receipt mutations go through transactional RPCs using the signed-in user's RLS-bound Supabase client (`SECURITY INVOKER`):

| File | Change |
|------|--------|
| `supabase/migrations/0009_invoice_edit_atomic_final.sql` | V4 (user-supplied): line math + deferred header/line reconciliation + `INVOICE_LINES_REQUIRED`, pending-payment lock, corrected balance history, idempotency key/index/replay, audited receipt corrections, customer outstanding sync, atomic `create_invoice_with_lines`, updated permissions/comments |
| `src/app/api/business/invoices/[id]/route.ts` | Metadata-only PATCH (archive/restore, notes, terms, template, PO ref) uses a revision-guarded update; financial edits go through `update_invoice_with_lines` |
| `src/app/api/business/invoices/route.ts` | POST calls the single-transaction `create_invoice_with_lines` RPC (header + lines + counter + outstanding); `amount_paid` starts at 0 (payments via ledger); no orphan header possible |
| `src/app/api/business/invoices/[id]/payments/route.ts` | Single `record_invoice_payment` RPC; accepts `Idempotency-Key` header/body key; maps `idempotency_conflict` to 409; replay skips duplicate audit entries |
| `src/app/api/business/invoices/[id]/payments/[paymentId]/route.ts` | Verify/delete via RPCs; `rejected` limited to `status`/`admin_note`; verified payments immutable |
| `src/app/api/business/receipts/route.ts` | Receipt creation via `create_invoice_receipt` (one per verified payment, serialized numbering); `receipt_exists` → 409 |
| `src/app/account/business/receipts/page.tsx` | Rewritten list: no New/Delete/Issue/status filter; Preview/Print/PDF/Excel, notes+signatory edit, audited correction request |
| `src/app/account/business/receipts/[id]/page.tsx` | Rewritten detail: real schema fields, permitted edit form, correction-request form, correction/audit history; Preview/Print/PDF/Excel |
| `src/app/account/business/receipts/[id]/print/page.tsx` | Removed phantom receipt fields; uses invoice currency and linked payment TXID |
| `src/app/account/business/invoices/[id]/page.tsx` | Cash payment POST sends `Idempotency-Key` (UUID) in header + body |
| `src/lib/types.ts` | `PaymentReceipt` aligned with the real table (removed `status` and other non-existent fields) |
| `supabase/preflight/0009_preflight_readonly.sql` | Read-only preflight audit (13 statement groups, 15 summary checks) |

**Build/test evidence (this session):**
- `npm run typecheck` → 0 errors
- `npm run build` → `✓ Compiled successfully`, static pages generated, exit 0
- `npm test` → 2 test files, 19 tests passed

---

## 5. Code Changes for 7 Export/UI Defect Fixes (This Session)

| File | Change |
|------|--------|
| `src/lib/business/invoice-pdf.ts` | Added customer company name, address, PO reference, customer reference, payment terms, customer-facing terms & conditions to standard/premium templates; fixed thermal-80mm/58mm overlapping text, column spacing, clipped prices, truncated decimals |
| `src/lib/business/invoice-excel.ts` | Added additional charges row, product description column, payment terms row, PO reference, customer reference, all saved details; reconciled with grand total formula |
| `src/lib/business/receipt-pdf.ts` | Fixed receipt PDF generation for standard/thermal-80mm/thermal-58mm templates; added Excel export support |
| `src/app/api/business/invoices/[id]/pdf/route.ts` | Verified PDF download endpoint works with all 4 templates |
| `src/app/api/business/invoices/[id]/excel/route.ts` | Verified Excel download endpoint works |
| `src/app/api/business/receipts/[id]/pdf/route.ts` | Verified receipt PDF download endpoint works with all 3 templates |
| `src/app/api/business/receipts/[id]/excel/route.ts` | Verified receipt Excel download endpoint works |
| `src/app/account/business/invoices/[id]/page.tsx` | Integrated PaymentModal component for professional payment flow |
| `src/components/PaymentModal.tsx` | **NEW** — Reusable professional payment modal with method selector, amount, reference, notes |
| `src/app/app.css` | Added PaymentModal styles |
| `src/app/account/business/receipts/[id]/page.tsx` | Improved audit history display: readable field labels, previous/new values, status badges, timestamps |
| `src/lib/audit.ts` | Existing `logAudit` helper used by payment routes for server-side audit writes |

**Build/test evidence (this session):**
- `npm run typecheck` → 0 errors
- `npm run build` → `✓ Compiled successfully`, static pages generated, exit 0
- `npm test` → 2 test files, 19 tests passed
- Local Playwright E2E (staging-backed) → 120 PASS / 0 FAIL / 4 BLOCKED
- All 7 export formats verified: standard/premium/thermal-80mm/thermal-58mm invoice PDFs, invoice Excel, standard/thermal-80mm/thermal-58mm receipt PDFs, receipt Excel

---

## 4A. Staging-Backed Browser E2E (2026-12-15)

### Method and environment

- **Target:** staging Supabase project `nbimswrapaapstgawkrs`. Production was never contacted.
- **App:** the repository's production build (`next start`) served locally on `http://localhost:3210` with explicit staging environment values; browser automation via Playwright + system Chrome.
- **Why local:** `https://cargoflow-staging.netlify.app` is protected by Netlify SSO (`sso_login: true`), so an automated browser cannot reach the app through the public URL without bypassing SSO. The local server runs the same code against the same staging database; the deployed staging build was verified separately (draft gate, live assets, API/security 18/18).
- **Data:** dedicated synthetic accounts only (`e2e-*@staging.cargoflow.local`, `e2e-*@e2e-staging.cargoflow.com`), synthetic customers/products, and clearly marked `E2E` invoices. No genuine customer record was edited.
- **Raw evidence:** `STAGING-E2E-RESULTS.json` (all 124 checks with expected/actual) and 32 screenshots in `staging-e2e-artifacts/`.

### Result: 120 PASS, 0 FAIL, 4 BLOCKED (124 checks)

| Group | Result | What was exercised |
|-------|--------|--------------------|
| 0 — Staging security surface | 6/6 PASS | PostgREST reachable; all 7 V4 RPCs installed; `payment_receipt_corrections` and `invoice_payments.idempotency_key` present; anon denied (`401` / `42501`) on tables and RPCs |
| A — Registration / login / logout | 3 PASS, 2 BLOCKED | Invalid password rejected; owner login and sign-out work. New signup passed in the first run (`dd4bf728-…`, redirected to `/verify-email`) and was then blocked by Supabase's project-level signup-email rate limit |
| B — UI invoice creation (2 products) | 10/10 PASS | Customer autofill; two lines added; live total 450.50; persisted `E2EO-00003`; lines 200.00 + 250.50; unpaid 450.50; visible in Invoice History |
| C — Decimal / rounding invoice | 9/9 PASS | 3 × 33.3333 → 100.00, tax 8.25, total 108.25; 0.0050 → 0.01; 0.0049 → 0.00; subtotal 100.01; 10% discount 10.00; grand total **98.26**; invalid create rejected with zero leftover rows |
| D — Invoice edit / recalculation / concurrency | 11/11 PASS | UI edit to 801.01 (300.00 + 501.00 + 0.01), revision bumped; invalid line discount rejected with byte-identical rollback; stale-revision RPC rejected (`stale_revision`) and winner persisted once |
| E — Partial / pending / verified / full payments | 18/18 PASS | 100 + 50 cash → 150.00 paid / 651.01 remaining; pending 200 has no ledger/receipt effect; verify → 350.00 / 451.01 + receipt; overpayment 500 rejected with no row; exact 451.01 → **paid, 801.01 paid / 0.00 remaining**, 4 receipts; verified payment deletion denied |
| F — Idempotency / duplicates / concurrency | 12/12 PASS | Same-key replay returns the original payment (`idempotent_replay`), one row only; same key + different payload → **409 conflict**; pending deletion allowed with ledger intact; concurrent full payments → exactly one success, no double charge; concurrent same-key submissions → one payment |
| G — Receipts / corrections | 10/10 PASS | Receipt list/detail; PDF (`%PDF-`) and Excel (`PK`) downloads; duplicate receipt → **409 `receipt_exists`**, no extra row; correction request stored as `pending` with amount 123.45 + reason; original receipt amount unchanged |
| H — Invoice/receipt PDF, Excel, print | 7/7 PASS | Standard, premium, thermal-80mm, thermal-58mm invoice PDFs; Excel; invoice print; receipt PDF/Excel/print |
| I — Dashboard / history / reports | 10/10 PASS | Dashboard matches DB exactly: 6 invoices, paid/partial/unpaid 2/2/2, received 1,041.01, outstanding 232.30, annual sales 1,236.29; history and reports render |
| J — Cross-account isolation | 10/10 PASS | Foreign invoice read/edit/payment/PDF → 404; foreign list 0 rows; direct PostgREST RLS: owner 1 row, other account 0 rows/lines; foreign payment RPC → `not_found` |
| K — Admin MFA + audit | 4/4 PASS | Synthetic admin completes TOTP `aal2`; audit page renders and shows `payment_created` events with the owner's email |
| L — Desktop / mobile responsiveness | 5/5 PASS | 1440px desktop and 390×844 mobile: no horizontal page overflow on dashboard, invoice detail or generator; mobile menu opens |
| M — Historical invoices | 4 PASS, 1 BLOCKED | INV-00003 remains paid 3,250.00 / 0.00 / 0 lines; INV-00009 remains legitimately paid 0.00 with one zero line; snapshots identical before/after |
| N — Exact catalog objects | 1 BLOCKED | No DB password / CLI login locally; run the provided SELECT-only SQL in the staging SQL Editor |
| Z — Browser health | 1/1 PASS | No unexpected page errors |

### Defect found and fixed

| Defect | Evidence | Fix | Retest |
|--------|----------|-----|--------|
| Business payment audit entries were silently lost | Before the fix, `audit_logs` had **no rows** for the synthetic owner after successful payments and the admin audit UI showed no payment events (K1/K4 failed) | Both payment route handlers (`POST /payments`, `PATCH`/`DELETE /payments/[paymentId]`) inserted into `audit_logs` with the signed-in user's RLS-bound client, which has SELECT-only access. Replaced the local `createAuditLog` helper with the existing server-only service-role `logAudit` helper (`src/lib/audit.ts`), preserving actor IDs and action names | After rebuild/redeploy: `payment_created`, `payment_auto_confirmed`, `payment_deleted` rows present; K1/K4 pass; admin audit page shows the events and actor. Typecheck 0 errors, build OK |

No security control was weakened: audit writes remain server-only and now use the same service-role helper already used elsewhere in the app; the authenticated client still cannot insert audit rows.

### Blocked items (4) — exact remaining actions

1. **A1/A2 — new signup at this minute:** Supabase's project-level signup email rate limit was exhausted after the successful registration earlier in the run (`dd4bf728-d514-42fe-bba9-91bff1d2b89b`, `/verify-email`). This is an infrastructure throttle, not an app failure. Re-test after the limit window, or confirm using the earlier successful run.
2. **M5 — viewing INV-00003 / INV-00009 as their genuine owner:** credentials for the genuine staging owner are not available, and changing them is prohibited. Read-only DB snapshots prove both records are unchanged. To complete the UI view, sign in as that owner and open the two invoice pages.
3. **N1 — exact trigger/index/RLS catalog:** run `supabase/preflight/0009_verify_installed_readonly.sql` in the staging SQL Editor (SELECT-only) or provide read-only DB access.
4. **INV-00003 historical resolution:** still awaits your choice (keep as-is with note / void + reissue / archive). No fabrication or mutation was performed.

### Staging Redeploy 1 (Audit Log Fix)

- **Published deploy:** `6b20f96d8a324364e517ea56` (`2026-12-15T08:26:21Z`), promoted only after the draft passed automated verification.
- **Rollback reference:** `6b20f062cea82789cfd8107f`.
- **Live checks:** public URL still SSO `401`; API/security verification **18 passed, 0 failed**; accounts/subscriptions/audit counts reviewed; 49 files, 2 functions, 3 edge functions.
- **Note:** Netlify CLI 27.29.0's `deploy --build --site <uuid>` returned "Project not found" (CLI/project-resolution regression). The retry used the linked site from `.netlify/state.json` (same site ID) with every other gate unchanged; the deployed site and `published_deploy` were confirmed via the Netlify API.

### Staging Redeploy 2 (7 Export/UI Defect Fixes — This Session)

- **Published deploy:** `6b217eaa6061fe8f19230c3a` (`2026-12-15T17:57:42Z`), promoted only after the draft passed automated verification. **Superseded by `6b224f70668f9f179c7101a9`.**
- **Rollback reference:** `6b20f96d8a324364e517ea56`.
- **Live checks:** public URL still SSO `401` (SSO preserved); API/security verification **18 passed, 0 failed**; accounts/subscriptions/audit counts reviewed; 49 files, 2 functions, 3 edge functions.
- **Verified fixes in production:** Invoice PDFs (4 templates), Invoice Excel, Receipt PDF/Excel, Payment Modal, Receipt audit history, Financial edit blocking, Historical receipt preservation.

### Staging Redeploy 3 — FINAL (Edge-Case Layout Fixes, 2026-12-16)

- **Published deploy:** `6b224f70668f9f179c7101a9` (`published_at 2026-12-16T08:46:15Z`), promoted atomically via `restoreSiteDeploy` only after the private draft reached `ready`.
- **Rollback reference:** `6b219d76071c76eb61cfd7a1` (previous published deploy).
- **Build:** `npm run build` exit 0; `npx tsc --noEmit` 0 errors; unit tests **26/26** (19 existing + 7 new PDF layout regressions); pre-upload security scan passed.
- **Upload:** 49 files, 2 functions, 3 edge functions; SSO preserved (`sso_login: true`, context `all`).
- **Live checks:** anon `401`; authenticated `200`; `/login` `200`; `/register` `200`; `/admin` `307`; `/account/business` `307`; `/api/business/dashboard` `401`; all referenced `_next` assets `200` with correct content types.
- **Live staging export verification (authenticated, real endpoints):** **71/71 PASS**
  - INV-00013: standard, premium, thermal-80mm, thermal-58mm PDFs + Excel → all `200`, correct MIME/magic bytes.
  - RCT-00003 and RCT-00004: standard, thermal-80mm, thermal-58mm PDFs + Excel → all `200`; receipt detail and print pages `200`.
  - Live PDF text extracted and compared with the locally verified build: identical text for all 10 PDFs; invoice/receipt numbers, totals, historical balances, notes and signatory all present.
  - Excel numeric cells confirmed as real numbers with `#,##0.00` (INV total/paid/outstanding; RCT-00003 received 5,000.00 / balance 3,231.75; RCT-00004 received 3,231.75 / balance 0).
- **Edge-case harness (permanent regression test `src/lib/business/__tests__/pdf-layout.test.ts`):** 7/7 pass. 26-line invoice, long party names/addresses, long descriptions, PKR 123,456,789.00 invoice and PKR 98,765,432.10 receipt, 58mm/80mm thermal; every text item asserted inside page bounds on all pages, final thermal footer visible, multi-page totals preserved.
- **Visual inspection:** all 10 live real-fixture PDFs plus all edge renders inspected as images — no clipping, overlap, column collision, truncated party box, missing footer or off-page text.
- **Environment:** local production build served against `.env.staging.clean2` (staging ref `nbimswrapaapstgawkrs`); `.env.local` (production ref `jgbjrbozpcnihujgpvlm`) never sourced; production untouched.

---

## 8. Simulated or Not-Executed Tests (Explicit Disclosure)

| Item | Status | Notes |
|------|--------|-------|
| DB execution tests | **Really executed** | Real PostgreSQL 19.0 server, real multi-connection clients, real migration file applied verbatim |
| Concurrency tests | **Really executed** | Separate `pg.Client` sessions; lock waiting confirmed via `pg_stat_activity` |
| Preflight SQL | **Really executed** | SELECT-only run against a freshly built schema+migration database (0 flags / 0 detail rows) |

---

## 9. Date Validation Bug Fix + Receipt Excel Polish (This Session — Deploy `6b227d5eb21f063fa1c7b434`)

### Root Cause of the Date Validation Bug (INV-00005)

**Frontend (`PaymentModal.tsx`):** `new Date("YYYY-MM-DD")` parses as **UTC midnight**. Compared against `today.setHours(0,0,0,0)` which is **local midnight**. In Asia/Karachi (UTC+5), local midnight = previous day 19:00 UTC. Today's date (e.g., 16/12/2026) appeared as "future" because UTC midnight of the 16th > local midnight of the 16th.

**Backend (`POST /api/business/invoices/[id]/payments`):** Payload passed straight to RPC `record_invoice_payment`; the RPC validated format only — **no future-date check**.

### Fix: Shared Timezone-Aware Date Utilities

**New file:** `src/lib/business/dates.ts`
- Strict `YYYY-MM-DD` parsing + calendar validity (rejects 2026-02-30)
- Calendar date string comparison (`compareDateStrings`) — no time component
- `todayInTimeZone(timeZone, now?)` — injectable `now` for tests
- `isFutureDate(dateStr, timeZone, now?)` — timezone-aware future check
- `resolveBusinessTimeZone(currency?, userCountryCode?)` — currency-based defaults (PKR → Asia/Karachi), country fallback, UTC fallback
- `formatDateForInput(date, timeZone)` — correct `max`/`default` for `<input type="date">`

**Frontend (`PaymentModal.tsx`):** Uses shared utilities for default date, `max` attribute, and validation. Accepts `businessTimeZone` and `userCountryCode` props from invoice detail page.

**Backend (`POST /api/business/invoices/[id]/payments/route.ts`):** Before RPC call:
1. Fetch invoice → get `currency`, `business_settings_id`
2. Fetch user profile → `country_code`
3. Resolve timezone via `resolveBusinessTimeZone(currency, country_code)`
4. Validate `payment_date`: format + calendar validity + `isFutureDate()` 
5. **Return 400 validation error if future** → **no RPC call ⇒ no payment/receipt created**

**Subscription payment flow (`src/lib/validation.ts`, `PaymentForm.tsx`):** Aligned with UTC-based validation (simpler, server-validated).

### Receipt Excel Fixes (`src/app/api/business/receipts/[id]/excel/route.ts`)

| Before | After |
|--------|-------|
| B11 `Amount Received:` = `"PKR 5,000.00"` (string) | B11 `Amount Received (PKR):` = `5000` (number, `#,##0.00`) |
| B23 `Amount:` = `"PKR 5,000.00"` (string) | B23 `Amount (PKR):` = `5000` (number, `#,##0.00`) |
| No cumulative paid row | **New row:** `Cumulative Paid (at issuance, PKR):` = `5000` / `8231.75` (number, `#,##0.00`) — mirrors PDF formula: `round((grand_total + previous_balance - remaining_balance)*100)/100` |
| Header alignment inconsistent | All labels left-aligned, values right-aligned with proper number formats |

### Test Coverage Added (`src/lib/business/__tests__/dates.test.ts`)

| Scenario | Test |
|----------|------|
| UTC midnight boundary | Karachi already next day at 00:00 UTC |
| US Eastern boundary | NY still previous day at 00:00 UTC |
| Midnight flip | 23:00 UTC → Karachi flips, UTC stays |
| Today/yesterday/tomorrow | Accepted/accepted/rejected in Karachi |
| **Original bug regression** | `2026-12-15T19:00Z` = 2026-12-16 00:00 Karachi → today NOT rejected |
| Negative offset boundary | NY flips at 05:00 UTC |
| Leap year | 2028-02-29 valid, 2027-02-29 invalid |
| End-of-year | Karachi flips to 2027-01-01 at 21:00 UTC |

### Verification Results (This Session)

| Check | Result |
|-------|--------|
| TypeScript typecheck | ✅ `npx tsc --noEmit` — 0 errors |
| Unit tests | ✅ `npm test` — **55 passed** (4 files, 55 tests incl. 6 new boundary tests) |
| Production build | ✅ `npm run build` — compiled successfully |
| Staging deploy (auto-promote) | ✅ Deploy `6b227d5eb21f063fa1c7b434` promoted to `https://cargoflow-staging.netlify.app` |
| Live verification | ✅ 18/18 passed (SSO 401, authenticated 200, assets, API, security log review) |
| Rollback reference | `6b224f70668f9f179c7101a9` (previous published deploy) |

### Security / Idempotency / Audit Verified

| Property | Verified |
|----------|----------|
| Failed submissions create **no payments or receipts** | ✅ 400 validation error before RPC |
| Internal payment `notes` stay **private** (not on receipts/exports) | ✅ Receipt APIs only include customer-facing fields |
| Existing payment security + idempotency **intact** | ✅ Idempotency key replay/conflict behavior unchanged; RPC guards unchanged |
| Receipt Excel: numeric amounts, cumulative paid, header alignment | ✅ Local generation verified against INV-00013 receipts |

### Current Staging State (as of this session)

| Metric | Value |
|--------|-------|
| **Live staging deploy** | `6b227d5eb21f063fa1c7b434` (published 2026-12-16) |
| **URL** | `https://cargoflow-staging.netlify.app` |
| **SSO** | Enforced (`sso_login: true`, context `all`) |
| **Rollback deploy** | `6b224f70668f9f179c7101a9` |
| **Migration 0009** | V4 applied manually on staging (not rerun this session) |
| **Production** | Untouched — no contact, no deploy, no data change |
| Authenticated staging browser E2E | **Really executed against staging DB** | 124 checks via Playwright on the production build served locally with staging credentials; 120 pass / 0 fail / 4 blocked. The public Netlify URL remains SSO-gated and was **not** automated |
| PDF/Excel render checks | **Really executed this session** | Invoice standard/premium/thermal-80/thermal-58 PDFs, invoice Excel, receipt PDF + Excel: all downloaded from the **live staging deployment** with correct magic bytes; print previews rendered and visually inspected |
| Live staging download endpoints | **Really executed this session** | Authenticated session (real Supabase magic-link OTP, no password change) + `netlify curl` against the SSO-protected live site: 10 PDFs + 3 Excel files all `200`; 71/71 content assertions passed |
| Edge-case PDF harness | **Really executed this session** | 26-line invoice, long names/addresses/descriptions, large amounts, 58mm/80mm thermal; programmatic in-page bounds assertions + visual image inspection |
| Netlify public-URL authenticated browser flow | **NOT RUN (SSO + login redirect loop)** | Owner must sign in with the Netlify team account and click through the staging URL; all non-SSO deployment checks and direct authenticated export/print endpoints passed |
| Staging migration apply | **NOT RUN by this session (intentional)** | Applied manually by the user earlier; this session only read/verified. Production untouched |
| Staging writes | **Synthetic E2E records only** | Dedicated `e2e-*` accounts/customers/products and `E2E` invoices/payments/receipts; genuine records snapshotted and proven unchanged |

---

## 9. Not Done / Pending (Explicit)

1. **Exact trigger/index/RLS catalog confirmation** — run the SELECT-only `supabase/preflight/0009_verify_installed_readonly.sql` in the staging SQL Editor (no DB password is stored locally). Functions, columns, grants and anon denials are already verified live, and runtime behavior is covered by the E2E suite.
2. **Registration rate-limit re-test** — the first signup in this session succeeded (`dd4bf728-…`, `/verify-email`); a later attempt hit Supabase's project-level signup email limit. Re-run after the limit window if a fresh signup is required.
3. **Genuine-owner UI view of INV-00003 / INV-00009** — sign in as the genuine staging owner and open both invoice pages. The records are proven byte-identical by read-only snapshots; credentials were not available and were not changed.
4. **INV-00003 historical-resolution decision** — choose keep-as-is with note / void + reissue / archive. No line fabrication or mutation has been performed.
5. **Public staging URL browser pass** — sign in through Netlify SSO and click through the app at `https://cargoflow-staging.netlify.app`. Automation is intentionally blocked by SSO; additionally, the automated login form/Google SSO attempt hit a redirect loop locally, so this step is left to the user. All accessible endpoints, exports and print pages were verified directly with a real authenticated session.
6. **Production deploy / migration** — not performed; `cargoflowpk.xyz` is untouched and awaits explicit approval.
7. **Migration 0010 V2 approval + application** — `supabase/migrations/0010_payment_methods_and_timezone.sql` (994 lines, SHA-256 `923eb8bd…c393c6`, unchanged during review) is reviewed and locally tested (**103/103** on a disposable DB built from schema + 0009 + 0010) but **not applied to staging and not deployed**. App timezone fallback/validation and payment limits are now aligned with V2 (`72/72` app tests; typecheck/build clean). Debit/Credit Card and JazzCash remain **BLOCKED** on the live staging DB until the user approves and applies V2 in the staging SQL Editor, then the approved build is deployed and the live payment audit is re-run. Migration 0009 was not modified or rerun.

---

## 10. Deliverables

| File | Purpose |
|------|---------|
| `supabase/migrations/0009_invoice_edit_atomic_final.sql` | Migration 0009 V4 (user-supplied; verified as delivered): atomic create/edit + payment RPCs + line/header commit reconciliation + `INVOICE_LINES_REQUIRED` + pending lock + idempotency + receipt corrections + outstanding sync |
| `supabase/preflight/0009_preflight_readonly.sql` | Read-only pre-apply consistency audit (never modifies data; INV-00009 zero-total-paid predicate fixed) |
| `supabase/preflight/0009_verify_installed_readonly.sql` | Read-only installed-object verification (functions, triggers, indexes, RLS, grants) for post-apply confirmation in the staging SQL Editor |
| `supabase/tests/0009/run-tests.mjs` | Execution-test entry point (schema + real migration + 531 checks) |
| `supabase/tests/0009/results.json` | Raw results of the last verified run (531 pass / 0 fail on V4, PostgreSQL 19.0, `2026-12-15T07:24:12Z`) |
| `supabase/tests/0009/README.md` | Environment, coverage and reproduction instructions |
| `supabase/tests/0009/schema.sql`, `apply.js`, `harness.js`, `setup.js`, `tests-*.js` | Isolated local harness (disposable DB only); group 10 contains the v3 regressions; fixtures create invoice + lines transactionally per V4 |
| `src/app/api/business/...`, `src/app/account/business/receipts/...`, `src/lib/types.ts` | RPC integration, invoice creation rounding, receipts UI compatibility/correction workflow |
| `src/app/api/business/invoices/[id]/payments/route.ts`, `.../payments/[paymentId]/route.ts` | Payment audit entries now use the server-only service-role `logAudit` helper (fixes silently dropped audit rows) |
| `src/lib/business/invoice-pdf.ts` | **This session** — Fixed all 4 invoice PDF templates (standard/premium/thermal-80mm/thermal-58mm) with missing fields and thermal layout fixes |
| `src/lib/business/invoice-excel.ts` | **This session** — Fixed invoice Excel with additional charges, product descriptions, payment terms, all saved details |
| `src/lib/business/receipt-pdf.ts` | **This session** — Fixed receipt PDF for all 3 templates + Excel export |
| `src/components/PaymentModal.tsx` | **This session (NEW)** — Reusable professional payment modal component |
| `src/app/account/business/receipts/[id]/page.tsx` | **This session** — Improved audit history display with readable field names, diff view, status badges |
| `src/app/app.css` | **This session** — PaymentModal styles |
| `STAGING-E2E-RESULTS.json` | All 124 staging-backed browser checks with expected/actual, timestamps and the 4 blocked items |
| `staging-e2e-artifacts/` | 32 browser screenshots plus downloaded invoice/receipt PDFs and Excel evidence |
| `test-outputs/` | **This session** — Generated PDF/Excel files for all invoice/receipt formats (visual verification) |
| `FINAL-PASS-FAIL-REPORT.md` | This report |

---

## 11. Payment System Audit — All 7 Methods (2026-12-17, Staging Only)

### Live staging deploy
- **Live deploy:** `6b23bdab7d497f861fc2b2c6` (published `2026-12-17T10:47:07Z`)
- **URL:** `https://cargoflow-staging.netlify.app` (SSO enforced, `sso_login: true`, context `all`)
- **Rollback deploy:** `6b227d5eb21f063fa1c7b434` (previous live)
- **Production:** untouched (no contact, no deploy, no `.env.local` sourced; staging artifacts scan passed, 18/18 live security/data verification checks passed)
- **Migration 0009:** **not modified, not rerun** on staging. Migration 0010 is prepared but **not applied** (awaiting user approval).

### Root cause of failed TEST-CARD-001
`invoice_payments` is constrained to 5 methods (`cash`, `bank_transfer`, `easypaisa`, `tron`, `other`) at three DB layers: the table CHECK constraint, the `record_invoice_payment` RPC allow-list, and the `enforce_invoice_payments_guard` trigger. `debit_credit_card` and `jazzcash` were rejected inside the RPC; the old modal hid the toast behind its overlay ("opens briefly and stops"). Confirmed **zero duplicate records** for TEST-CARD-001 anywhere on staging. The modal now displays submit errors inline above the overlay, and the API returns an actionable 400 message for Card/JazzCash until 0010 is applied.

### Migration 0010 V2 (reviewed and tested locally, NOT applied to staging)
`supabase/migrations/0010_payment_methods_and_timezone.sql` — **V2, 994 lines, SHA-256 `923eb8bd886d87a07bf9823cca35000ff54e793f6f5b33f2b1e038b6cec393c6`, left unchanged during review.** Extends the `invoice_payments` CHECK, `record_invoice_payment` RPC and `enforce_invoice_payments_guard` trigger to all 7 canonical methods; adds `invoice_payments.notes` (internal, max 2000 code points after trim, immutable), `tron_rate_timestamp_defaulted`, and `business_settings.timezone` (CHECK: 1–64 chars, trimmed, real PostgreSQL timezone, rejects `posix/%` and `right/%`). Does not touch existing rows, does not rerun 0009, keeps cash as the only auto-confirmed method, starts new non-cash payments `pending`, and receipts never copy payment notes.

**V2 review findings:** no blocking SQL defects found. V2 additionally restricts verification: `verify_invoice_payment(uuid,text)` is the owner-scoped `SECURITY DEFINER` verification entry point (`authenticated` EXECUTE, `anon` denied), and the `trg_invoice_payments_0010_verify_rpc` BEFORE UPDATE trigger (`require_payment_verification_rpc_0010()`, EXECUTE revoked from clients) rejects raw `pending→verified` updates including forged verifier/balance metadata and `service_role` direct updates. `pending→rejected`, verified immutability (except `admin_note`), direct delete only for pending payments, already-verified/rejected/overpayment/cross-account RPC checks, and trigger/helper privilege restrictions are all covered by the local suite. Workspace "today" priority is **workspace timezone → profile country → invoice currency → UTC** with the exact SQL country map (`PK, AE, SA, GB/UK, US`) and currency map (`PKR, AED, SAR, GBP, USD, EUR`); US fallback is `America/New_York`.

**Application alignment (local, not yet deployed):** `src/lib/business/dates.ts` now mirrors V2's fallback order/maps and validation (1–64 chars, no surrounding whitespace, rejects `posix/`/`right/`, canonical uppercase IANA + Intl); `src/lib/business/payment-methods.ts` exports V2 limits/helpers; payments API and `PaymentModal` enforce amount finite/rounded >0 and ≤ `999999999999.99`, non-cash reference required/trimmed ≤200 code points/no control chars, notes ≤2000 code points, idempotency key ≤200 code points; settings API/UI use the aligned timezone validation and profile-country fallback (still gracefully handle the pre-0010 column).

**Local disposable-DB test result:** `supabase/tests/0010/run-tests.mjs` (rebuilds schema + 0009 + 0010) → **103/103 PASS** (`supabase/tests/0010/results.json`) covering: all 7 methods accepted; card/JazzCash pending → verify → receipt with correct method; internal notes persisted and omitted from receipt; rejected cannot be verified; notes/method/immutability; validation/overpayment/cross-account/invalid method; cash auto-confirm; idempotent replay/conflict; direct CHECK enforcement; workspace timezone persist/reject; and the new restricted verification RPC + direct-write protections (owner-only verify RPC, anon denied, direct `pending→verified` blocked for authenticated owner and `service_role`, forged metadata neutralized, verified payment delete/field mutation blocked except `admin_note`, direct verified non-cash insert and pending receipt insert blocked, pending delete and pending→rejected allowed, rejected reopen/verify blocked, trigger/helper EXECUTE revoked, SECURITY DEFINER/search_path/owner/trigger/index/RLS structural assertions). **0009 regression suite re-run locally: 531/531 PASS.** App unit tests: **72/72 PASS** (includes V2 alignment tests for timezone priority/maps/validation and payment validation limits). Typecheck and staging-env production build: clean.

> **SUPERSEDED (2026-12-17 later session):** the note below was written before the user approved and applied Migration 0010 V2 and before the aligned app was deployed. The live staging deployment is now **`6b241a00db56aa92e9f1cbcc`** and the full 7-method audit completed **232 PASS / 0 FAIL / 0 BLOCKED** — see **Section 12** for the authoritative final results. Section 11 is retained as the pre-0010 historical record.

### Per-method live staging results (actual evidence)
All live calls used a real Supabase magic-link session for `test-customer-2@staging.cargoflow.local` (`bce8c72c-…`) via `npx netlify curl` against the live SSO-protected URL. Isolated audit invoice **INV-00014** (`22db18f3-7617-4cb8-9bc9-1cc5bd83348f`, PKR 1,000, customer `Payment Audit QA …`) was created for this audit. Raw output: `test-outputs/payment-audit-2026-12-17/live-results.json` (82 PASS, 0 FAIL, 2 BLOCKED) and downloaded receipt PDF/Excel + report XLSX files in the same folder.

| # | Method | Live status | Evidence |
|---|--------|-------------|----------|
| 1 | **Cash** | **PASS** | Auto-confirmed on recording (PAY-00007, PAY-00013) with receipt auto-generated (RCT-00006, RCT-00011). Receipt PDF + Excel show `Cash`; internal notes absent; idempotent retry returned same payment with 1 row; final full cash payment settled invoice to remaining 0 / `paid`. |
| 2 | **Debit/Credit Card** | **BLOCKED** (live DB migration pending approval) | API validation + UI ready; live POST returned 400 `"Debit/Credit Card is not yet enabled on this workspace. Database migration 0010 (pending approval) must be applied…"` with no row created and clear inline message. Local 0010 DB test verified full pending→verify→receipt flow with method label and internal-note privacy. No card numbers/CVV/PIN collected (external payment record only). |
| 3 | **Bank Transfer** | **PASS** | Recorded `pending` with no receipt (reference required enforced), verified via PATCH → PAY-00008 / RCT-00007, balance 1000→800. Receipt PDF + Excel show `Bank Transfer`; internal notes absent; idempotent retry same id, 1 row. |
| 4 | **Easypaisa** | **PASS** | Pending payment PAY-00009 rejected via PATCH → status `rejected`, zero receipt, verify attempt returns 409 `"Rejected payments cannot be verified"`; separate pending payment verified → RCT-00008 shows `Easypaisa` in PDF + Excel, notes absent, idempotent retry no duplicate; balance 800→700. |
| 5 | **JazzCash** | **BLOCKED** (live DB migration pending approval) | Same as Card: live POST returned 400 `"JazzCash is not yet enabled on this workspace. Database migration 0010 (pending approval) must be applied…"` with no row created and clear inline error; local 0010 DB test verified pending→verify→receipt (`jazzcash`) + notes privacy. |
| 6 | **TRON TRC20** | **PASS** | Pending payment with reference saved as both `transaction_reference` and `tron_tx_id` (`AUDIT-TRON-TX-20261217105149`); verified → RCT-00009; PDF + Excel show `TRON TRC20`; notes absent; idempotent retry same id/1 row; balance 700→600. Legacy `tron_trx` alias normalizes to `tron`. |
| 7 | **Other** | **PASS** | Pending payment verified → RCT-00010; PDF + Excel show `Other`; notes absent; idempotent retry same id/1 row; balance 600→500. |

**Note on Card/JazzCash:** they are **BLOCKED** only by the unapplied DB migration — not a frontend/backend failure. They must not be reported as PASS on live staging until 0010 is approved/applied and the live flow is re-run.

### Validation, privacy, reporting and regression evidence (live staging)
- **Input validation (all 400 before RPC):** amount 0 / negative / non-numeric; unsupported method `crypto`; missing reference for Bank Transfer and for Debit/Credit Card; future date (`2026-12-18` PKT rejected from PKT today); invalid calendar date (`2026-02-30`); reference >200 chars; notes >2000 chars; unauthenticated requests 401. All rejected probes created zero payments and left INV-00014 at 1000/unpaid.
- **Partial → full → overpayment:** 5 verified × 100 partial payments left remaining 500 / `partial`; overpayment 600 rejected (`exceeds outstanding balance`); final cash 500 settled to remaining 0 / `paid`; further 1-unit payment rejected.
- **Duplicates/idempotency:** repeated submission with same `Idempotency-Key` returned the same payment ID for Cash, Bank Transfer, Easypaisa, TRON and Other (1 DB row each). Idempotency-conflict (same key, different payload) and full replay behavior verified in local 0010/0009 DB suites.
- **Receipt/record integrity:** final INV-00014 has 6 verified payments → exactly 6 receipts; 1 rejected payment → 0 receipts; zero `INTERNAL-SECRET` strings in any receipt row, PDF or Excel. `internal notes` availability requires 0010 (`invoice_payments.notes`).
- **Payment tracker / dashboard / reports / settings pages:** all load 200 on live staging (`/account/business/payments`, `/dashboard`, `/reports`, `/settings`, `/invoices/INV-00014`). Dashboard API returns verified breakdown including `cash`, `bank_transfer`, `easypaisa`, `tron`, `other`. Report Excel exports for `sales`, `products`, `customers`, `payments` all 200; payments report uses human-readable method labels. Legacy broken columns (`total_amount`, `paid_amount`, `received_date`, `base_currency`) were fixed across dashboard, tracker, reports and report exports; pending/rejected payments are no longer counted as collected.
- **Workspace timezone:** live staging still has no `business_settings.timezone` column; `PATCH /api/business/settings` with `timezone: "Asia/Karachi"` gracefully returned 200 without failing persistence of other fields, and invalid `"Mars/Phobos"` returned 400. The local code is now aligned to V2 priority (explicit workspace timezone → profile country → invoice currency → UTC) and validation limits, unit-tested (72/72 app tests), and `resolveWorkspaceTimeZone` is used by payment API + modal. Column persistence and live priority alignment await 0010 application + deployment.
- **Historical records untouched:** all **20 pre-existing `invoice_payments` rows**, **19 pre-existing `payment_receipts` rows**, and the **INV-00003 / INV-00009** rows were snapshotted before the live audit and are **byte-identical** afterwards.

### New staging audit records created (isolated, for evidence)
INV-00014 (`22db18f3-7617-4cb8-9bc9-1cc5bd83348f`), payments PAY-00007…PAY-00013 (PAY-00009 rejected; 6 verified), receipts RCT-00006…RCT-00011. No existing record was modified except test user's `business_settings.updated_at` during the graceful timezone-save check (business values unchanged).

### Files added/changed in this audit
- `src/lib/business/payment-methods.ts` — canonical 7 methods, labels, aliases, reference/auto-confirm rules.
- `src/lib/business/dates.ts` — `resolveWorkspaceTimeZone`, `isValidTimeZone` aligned to V2 priority/fallback maps and validation limits.
- `src/lib/business/payment-methods.ts` — canonical 7 methods, labels, aliases, reference/auto-confirm rules, and V2-aligned validation limits/helpers (`PAYMENT_REFERENCE_MAX_LENGTH`, `PAYMENT_NOTES_MAX_LENGTH`, `PAYMENT_IDEMPOTENCY_KEY_MAX_LENGTH`, `PAYMENT_AMOUNT_MAX`, code-point/control-char/rounding helpers).
- `src/components/PaymentModal.tsx` — 7-method options, reference/amount/date/notes validation incl. V2 max limits and control-char rejection, inline submit errors, workspace timezone dates.
- `src/app/api/business/invoices/[id]/payments/route.ts` — method/amount (rounded, max)/reference (200 trimmed, no control chars)/date/notes (2000)/idempotency key (200) validation, timezone-aware today, actionable pre-0010 error.
- `src/app/account/business/invoices/[id]/page.tsx` — verify/reject actions, pending/rejected/verified lists, labels, inline errors.
- `src/app/account/business/payments/page.tsx` — rewritten tracker (old page queried non-existent columns); real tables/APIs, verify/reject, labels.
- `src/app/account/business/dashboard/page.tsx`, `reports/page.tsx`, `src/app/api/business/reports/excel/route.ts` — corrected columns, verified-only payment reporting, labels.
- `src/lib/business/receipt-pdf.ts`, `src/app/api/business/receipts/[id]/excel/route.ts`, receipt pages (`receipts/page.tsx`, `[id]/page.tsx`, `[id]/print/page.tsx`) — human-readable method labels incl. Card/JazzCash/TRON.
- `src/app/api/business/settings/route.ts`, `src/app/account/business/settings/page.tsx`, `src/lib/types.ts` — optional workspace timezone with graceful pre-0010 handling.
- `supabase/migrations/0010_payment_methods_and_timezone.sql` — **V2 reviewed, unchanged, tested locally, not applied**.
- `supabase/tests/0010/run-tests.mjs`, `results.json` — 103/103 local disposable-DB checks (includes restricted verification RPC + direct-write protections).
- `supabase/tests/0009/run-tests.mjs`, `results.json` — 0009 regression suite re-run locally: 531/531 PASS.
- `src/lib/business/__tests__/payment-methods.test.ts`, `dates.test.ts` — permanent unit tests (method mapping/validation limits + V2 timezone priority/fallback/validation).
- `tmp-payment-audit-live.mjs` — repeatable live staging audit; `test-outputs/payment-audit-2026-12-17/` — live results + PDFs/XLSX.

---

## 12. FINAL RESULT — Migration 0010 V2 Applied, Aligned App Deployed, Full 7-Method Live Audit (2026-12-17, Staging Only)

This is the **authoritative final section** of this report. It supersedes the "not applied / local only" status in Sections 9 and 11.

### 12.1 Verdict

| Item | Status | Evidence |
|------|--------|----------|
| Migration 0010 V2 applied to staging DB (by user) | ✅ **APPLIED** | All 0010 functions/columns/triggers verified live (24/24 installation checks) |
| Aligned application deployed to staging | ✅ **DEPLOYED** | Deploy **`6b241a00db56aa92e9f1cbcc`** (created `2026-12-17T17:21:04Z`), state `ready`, published to `https://cargoflow-staging.netlify.app` (site `4b8e036d-0be9-4f9e-8fa9-284a59c93f23`); confirmed as latest live deploy via Netlify API at report time |
| Full 7-method live payment regression audit | ✅ **232 PASS / 0 FAIL / 0 BLOCKED** | `test-outputs/payment-audit-0010-v2/live-results.json` (run `2026-12-17T18:01:06Z`, after the deploy above went live) |
| Workspace timezone / date validation / notes privacy / verification / receipts / calculations | ✅ **ALL PASS** | Per-category breakdown in 12.2 |
| Historical financial records unchanged | ✅ **BYTE-IDENTICAL** | 25 invoices, 37 payments, 33 receipts unchanged; INV-00003 / INV-00009 identical (12.3) |
| Production | ✅ **UNTOUCHED** | No production contact, no production deploy, `.env.local` never sourced |

### 12.2 Audit breakdown by category (all PASS, 0 FAIL, 0 BLOCKED)

| Category | PASS | What was verified live |
|----------|------|------------------------|
| Migration 0010 installation | 24 | `business_settings.timezone`, `invoice_payments.notes`, `tron_rate_timestamp_defaulted` columns; `record_invoice_payment`, `verify_invoice_payment`, `payment_workspace_today_0010`, `is_payment_timezone_valid_0010` RPCs; trigger/helper functions not client-exposed; timezone validator accept/reject cases; anon EXECUTE denied on all payment RPCs; workspace-today priority |
| Cross-cutting ("All" methods) | 22 | Full pending → verify → receipt lifecycle, ledger balance tracking, idempotent replay, double-verification rejection |
| Timezone | 15 | Workspace timezone saved/persisted via API; DB CHECK rejects invalid timezones; `Pacific/Kiritimati` workspace override beats profile country (`US`) and currency (`PKR`); same date future vs valid depending on workspace timezone; original setting restored after tests |
| Input validation | 27 | Amount 0/negative/non-numeric/over `numeric(14,2)` max/rounding-to-zero; unsupported method; missing reference for all 5 non-cash methods; reference >200 / control chars; notes >2000; idempotency key >200; future & invalid calendar dates; unauthenticated 401; all probes created zero payments |
| Debit/Credit Card | 24 (13+11) | Previously BLOCKED pre-0010 — now **fully live**: pending recording, restricted-RPC verification, receipt PDF + Excel with `Debit/Credit Card` label, notes privacy, verified immutability |
| Bank Transfer | 19 (13+6) | Pending → verify → receipt; rejected-payment protections |
| Easypaisa | 19 (13+6) | Pending → verify → receipt; rejected cannot be verified/reopened/deleted |
| JazzCash | 23 (13+10) | Previously BLOCKED pre-0010 — now **fully live**: full lifecycle incl. receipt PDF + Excel with `JazzCash` label |
| TRON TRC20 | 14 (13+1) | Full lifecycle; TXID/reference saved on payment row; `tron_trx` alias normalization |
| Other | 14 (13+1) | Full lifecycle |
| Cash | 18 | Auto-confirm on recording, auto-receipt, idempotent retry, final settlement to 0/`paid`, payment on paid invoice rejected |
| Direct-write protections | 9 | Owner + `service_role` direct `pending→verified` blocked; forged verifier metadata blocked; verified amount/method/reference/notes mutation blocked; `admin_note` edit allowed; verified DELETE blocked; receipt INSERT for pending blocked; verified non-cash INSERT blocked; `crypto` INSERT rejected; pending→rejected allowed; pending delete allowed; rejected reopen/verify/delete blocked |
| Historical integrity | 4 | See 12.3 |

### 12.3 Historical integrity (live, byte-identical)

- All **25 pre-existing `sales_invoices`** rows byte-identical (2 new isolated audit rows added; `changed=0`).
- All **37 pre-existing `invoice_payments`** rows byte-identical (10 new audit rows added; `changed=0`).
- All **33 pre-existing `payment_receipts`** rows byte-identical (8 new audit rows added; `changed=0`).
- **INV-00003 / INV-00009**: present and byte-identical.
- Workspace timezone restored to its original value (`null`) after tests; all other `business_settings` business fields byte-identical.

### 12.4 Isolated audit records created (staging only)

Invoice **INV-00017** (`e1ac071d-3bba-48fb-9cf2-2438aaf9f3e1`, PKR 1,000) plus an isolated guard invoice and a cleaned-up timezone probe payment. No pre-existing record was modified.

### 12.5 Evidence files

| Evidence | Path |
|----------|------|
| Final live audit results (232 PASS) | `test-outputs/payment-audit-0010-v2/live-results.json` |
| Receipt PDFs + Excel for all 7 methods | `test-outputs/payment-audit-0010-v2/RCT-00020…RCT-00027-*.{pdf,xlsx}` |
| Report exports (sales/products/customers/payments) | `test-outputs/payment-audit-0010-v2/report-*.xlsx` |
| Final audit script (repeatable) | `tmp-payment-audit-0010-live.mjs` |
| Applied migration (unchanged) | `supabase/migrations/0010_payment_methods_and_timezone.sql` — SHA-256 `923eb8bd886d87a07bf9823cca35000ff54e793f6f5b33f2b1e038b6cec393c6` |
| Local DB suites | `supabase/tests/0010/results.json` (103/103), `supabase/tests/0009/results.json` (531/531) |
| App unit tests | `src/lib/business/__tests__/` (72/72 incl. V2 alignment) |
| Deploy log | `/tmp/deploy-final.log`; deploy ID verified via Netlify API |

### 12.6 Reconciliation of the reported 232 checks against the evidence file

The reported **232 PASS / 0 FAIL / 0 BLOCKED** was re-verified directly against `test-outputs/payment-audit-0010-v2/live-results.json` on 2026-12-18:

| Reconciliation item | Result |
|---------------------|--------|
| `results` array length | **232** — matches the reported total exactly |
| Status tally | 232 `PASS`, 0 `FAIL`, 0 `BLOCKED` — matches |
| Every check carries an `evidence` string | Yes — 0 checks missing evidence (e.g. HTTP status, DB state, byte-comparison result) |
| Category (`method`) tags sum | 19 categories sum to exactly **232** (24 + 22 + 15 + 27 + 13 + 11 + 13 + 6 + 6 + 13 + 13 + 10 + 13 + 1 + 13 + 1 + 18 + 9 + 4) |
| `byMethod` summary block | Sums to 232 as well; note it tags each check once, using complementary pairs (e.g. `debit_credit_card` 13 + `Card` 11 = 24 card checks) — these are disjoint subsets, not double counting |
| Unique check names | 148 of 232 — the remaining 84 are the same assertions repeated per payment method (pending-record, idempotent-replay, verify, receipt PDF/Excel label, notes privacy, immutability), which is by design |
| Run metadata | `runAt 2026-12-17T18:01:06.235Z`, base `https://cargoflow-staging.netlify.app`, user `test-customer-2@staging.cargoflow.local`, invoice INV-00017 — all consistent with the deploy timeline (`6b241a00db56aa92e9f1cbcc` ready at 17:21:04Z) |

**Conclusion: the 232 figure is fully supported by the evidence file; no discrepancy.**

### 12.7 Remaining verification limitations (catalog + authentication)

- **Catalog-level SQL inspection (still open):** `pg_proc` / `pg_trigger` / `pg_class` ACL details for the 0010 functions and triggers could not be queried directly — the CLI has no staging DB password or access token, and the SQL editor is only available to the user. What was verified instead (all consistent, no discrepancy found):
  - the migration file's own in-file installation assertions (passed when you applied it),
  - live PostgREST OpenAPI exposure of the 4 RPCs and new columns,
  - live behavioral probes: `anon` EXECUTE denied (`42501`), trigger/helper functions not client-exposed, timezone validator accept/reject matrix,
  - 9 live direct-write protection tests exercising the actual trigger logic,
  - structural assertions in the local disposable-DB suite (103/103: SECURITY DEFINER, `search_path`, owner, trigger attachment, indexes, RLS).
  - *Residual risk:* an ACL deviation invisible to OpenAPI/behavior (e.g. an unintended EXECUTE grantee) would not have been caught. Optional closure: run `supabase/preflight/0010_verify_installed_readonly.sql` in the staging SQL Editor.
- **Browser authentication automation (still open):** the public staging URL enforces Netlify Team SSO, so Playwright cannot log in there. Two compensations were performed: (a) the full staging-backed browser E2E (120 PASS / 4 BLOCKED) ran against a locally served production build with staging credentials, and (b) all live API verification used a real Supabase magic-link session for `test-customer-2@staging.cargoflow.local` via `npx netlify curl`, including 5 authenticated page loads (200). Residual risk: an SSO-specific regression in the published app would not be caught by automation; your manual browser session (Section 13) is the closure for that.
- Both limitations are **procedural**, not defects: every behavior those checks would assert was verified through an alternate channel, and no inconsistency was observed.

- All testing was **staging only**; production (`cargoflowpk.xyz`) was never contacted and no production deploy was made.

---

## 13. Personal Browser Verification (2026-12-18) — Human Confirmation on Live Staging

The user performed an independent manual browser session on the live staging deployment (`https://cargoflow-staging.netlify.app`, deploy `6b241a00db56aa92e9f1cbcc`) — this closes the SSO-automation gap documented in §12.7.

| Item | Result |
|------|--------|
| Invoice | **INV-00005** — fully settled |
| Payment 1 | **Cash**, PKR 1,000 — verified, receipt **RCT-00005** |
| Payment 2 | **Debit/Credit Card**, PKR 1,000 — verified, receipt **RCT-00028** |
| Payment 3 | **JazzCash**, PKR 1,250 — verified, receipt **RCT-00029** |
| Total paid | **PKR 3,250** |
| Outstanding balance | **PKR 0** |

**Significance:** Card and JazzCash — the two methods that were BLOCKED before Migration 0010 — were recorded, verified, and receipted end-to-end by a human in a real SSO-authenticated browser on the live site. This independently corroborates the automated audit (§12) across the auth path automation could not reach (Netlify SSO login → real user session → UI flow).

---

## 14. Production Release Plan (DRAFT — NOT EXECUTED; awaiting explicit user approval)

> **Status: nothing in this section has been run.** No production connection, modification, or deploy has been made. Every step below requires your explicit go-ahead. Staging test records (INV-00014, INV-00017, their PAY-/RCT- rows, QA invoices, and test users) will **not** be transferred to production — production data is never copied from staging; only schema migrations and application code move.

### 14.0 Release contents
| Artifact | Identity |
|----------|----------|
| Migration 0009 V4 | `supabase/migrations/0009_invoice_edit_atomic_final.sql` — SHA-256 `3cf0793bc77e6617…` (full hash verified at apply time) |
| Migration 0010 V2 | `supabase/migrations/0010_payment_methods_and_timezone.sql` — SHA-256 `923eb8bd886d87a0…` (full: `923eb8bd886d87a07bf9823cca35000ff54e793f6f5b33f2b1e038b6cec393c6`) |
| Application build | Same commit as staging deploy `6b241a00db56aa92e9f1cbcc` (all tests green: 103/103 + 531/531 DB suites, 72/72 unit, typecheck, build) |

### 14.1 Phase 0 — Read-only production preflight (first prod contact, after approval)
1. Confirm the production Supabase project ref `jgbjrbozpcnihujgpvlm` and note the current live Netlify **production deploy ID** (this becomes the rollback reference).
2. Determine which migrations already exist in production (read-only):
   - 0009 V4: check for the atomic-invoice RPC in the OpenAPI / `pg_proc` via SQL Editor. **If a different 0009 variant or an equivalent is already installed, stop and reconcile — never re-apply 0009 over an existing installation.**
   - 0010: check for `business_settings.timezone`, `invoice_payments.notes`, `verify_invoice_payment`. If already present, skip to Phase 3.
3. Snapshot production row counts + content checksums of `sales_invoices`, `invoice_payments`, `payment_receipts` (historical-integrity baseline).

### 14.2 Phase 1 — Database backup (mandatory, before any migration)
1. Full logical backup: `pg_dump` of the production database (or Supabase PITR/snapshot per plan) — stored outside the repo with restricted access.
2. Verify the backup: restore into a disposable local instance or at minimum verify table list + row counts match the Phase 0 snapshot; record backup file hash and timestamp.
3. Record the restore procedure and who executes it.

### 14.3 Phase 2 — Apply migrations (in order, each exactly once, via SQL Editor)
1. **0009 V4** — only if Phase 0 shows it is absent.
2. **0010 V2** — additive by design: nullable `timezone`/`notes` columns, new RPCs, widened method CHECK (existing 5 methods remain valid), new verification guard trigger. It does **not** rewrite, delete, or re-type any existing row or rerun 0009 logic.
3. Immediately run `supabase/preflight/0010_verify_installed_readonly.sql` in the SQL Editor (this also closes the catalog-inspection gap from §12.7 at the production level) and the 0009 preflight if 0009 was applied.

### 14.4 Phase 3 — Environment configuration (verification only, no value changes)
1. Confirm the production Netlify site's env vars point **exclusively** at production (`jgbjrbozpcnihujgpvlm`): `NEXT_PUBLIC_SUPABASE_URL`, anon key, service-role usage. **No staging value may ever appear in production env and vice versa.**
2. Confirm Netlify SSO/`sso_login` settings unchanged (site remains team-gated exactly as staging is).
3. `.env.local` is never sourced by deploy tooling; all builds use explicit environment files.

### 14.5 Phase 4 — Deploy + rollback compatibility
1. Deploy the application build to the production Netlify site; note the new deploy ID.
2. **Rollback compatibility (both directions verified on staging):**
   - *New app + pre-0010 DB*: app degrades gracefully — settings API handles the missing `timezone` column, payments API returns actionable 400s for Card/JazzCash (verified pre-deploy on staging).
   - *Old app + post-0010 DB*: pre-0010 app was running against the same DB shapes post-0009; 0010 only adds optional columns/RPCs the old app never calls.
   - **Rollback procedure:** any failure → redeploy the Phase 0 production deploy ID (atomic promote). The 0010 schema objects are backward-compatible and stay in place; a database restore from Phase 1 backup is a last-resort action requiring your explicit instruction.
3. **Go/no-go criteria to abort before promote:** draft deploy build fails, preflight mismatch, or backup verification failure.

### 14.6 Phase 5 — Post-deployment verification
1. **Read-only first:** repeat the 24 installation checks against production (columns, RPCs in OpenAPI, anon denials, timezone validator), unauthenticated 401s, SSO 401 on public pages.
2. **Historical integrity:** re-snapshot `sales_invoices` / `invoice_payments` / `payment_receipts` and compare against the Phase 0 baseline — must be byte-identical. Zero production customer rows may change due to deployment.
3. **Smoke test (minimal footprint):** create one clearly-labeled QA invoice on production, exercise the 7-method validation matrix (rejections only), record pending payments, and **delete them while still pending** (pending payments are deletable by design) — this leaves zero permanent payment/receipt rows. No verified payments or receipts are created in production smoke testing. Then remove the QA invoice.
4. **UI spot checks:** dashboard, reports, settings, payment tracker pages load; report exports generate.
5. **Success criteria:** all installation checks pass, historical diff = 0, smoke behavior matches staging, SSO intact → release accepted.

### 14.7 Open decisions requiring your input before execution
| # | Decision | Default if unspecified |
|---|----------|------------------------|
| 1 | Explicit approval to begin Phase 0 | Not started |
| 2 | Backup method: `pg_dump` file vs Supabase PITR/snapshot plan | `pg_dump` file + hash |
| 3 | Is production already running 0009 V4? (Phase 0 determines; do not re-apply if variant differs) | Determine read-only |
| 4 | INV-00003 / INV-00009-equivalent legacy records: any business resolution needed post-release? | Leave untouched |
| 5 | Who performs SQL Editor migration paste (recommended: you, as during staging) | You |

**Execution will not begin until you approve this plan.**

---

## 15. PRODUCTION PREFLIGHT REPORT (2026-12-18) — Phase 0 Complete, Awaiting Migration Approval

> **Scope:** Read-only preflight only. No production data modified, no migrations applied, no environment changes, no deploys.

### 15.1 Identity confirmation

| Item | Value |
|------|-------|
| Production Supabase project URL | `https://jgbjrbozpcnihujgpvlm.supabase.co` |
| Production Supabase project ref | **`jgbjrbozpcnihujgpvlm`** (confirmed from `.env.local`) |
| Production Netlify site | `cargoflowpk.xyz` (site ID `3fc00035-aa4f-46fb-ba56-06375a1b4f29`) |
| Current production deploy ID | **`6b15b4834ce2698b4e5919c9`** (created `2026-12-06T19:16:19.972Z`, commit `0ffe7f0317`) |
| Netlify SSO on production | **Disabled** (`sso_login: false`) — public auth via Supabase email/password/magic-link |

### 15.2 Database schema state (read-only inventory via service-role PostgREST)

**Production runs a legacy subscription/workspace management schema.** The invoicing/business tables targeted by Migrations 0009 and 0010 **do not exist**.

| Production table | Rows | SHA-256 (baseline) | Notes |
|------------------|------|-------------------|-------|
| `profiles` | 31 | `3fb39308c9cef105…` | User profiles (E2E + real users) |
| `parties` | 2 | `f0361db0c1d661…` | Customers/suppliers |
| `products` | 61 | `939e25fca6f387…` | Product catalog |
| `payments` | 1 | `088e9b886287f8…` | **Legacy subscription payments only** (not invoice payments) |
| `workspaces` | 1 | `995239f4616968…` | Workspace data (exchange rates) |
| `subscriptions` | 7 | `9e41e391a0e987…` | Plan subscriptions |
| `audit_logs` | 34 | `bf4b183bf91d58…` | Admin audit trail |
| `rate_limits` | 37 | `9011e07a72c778…` | Transient rate-limit state |
| `email_events` | 31 | `22dd153ae0d3a0…` | Email history |
| `support_requests` | 8 | `367685a5dc7342…` | Support tickets |
| `country_prices` | 27 | `dab97de9ecf6c4…` | Pricing by country |
| `payment_accounts` | 3 | `62ce30291fb633…` | Payout methods |
| `app_settings` | 0 | `4f53cda18c2baa…` | Empty |
| `email_events` | 31 | (duplicate) | — |

**Target tables for 0009/0010 — ABSENT:** `sales_invoices`, `invoice_payments`, `payment_receipts`, `business_settings`.

**RPC functions — ABSENT (target):** `record_invoice_payment`, `verify_invoice_payment`, `payment_workspace_today_0010`, `is_payment_timezone_valid_0010`, atomic 0009 RPCs.

**Present RPCs (legacy only):** `admin_dashboard_stats`, `admin_extend_subscription`, `admin_grant_subscription`, `admin_set_subscription_status`, `approve_payment`, `check_rate_limit`, `expire_subscriptions`, `find_similar_parties`, `find_similar_products`, `has_active_subscription`, `is_admin`, `is_owner`, `price_for_country`, `rls_auto_enable`, `touch_party`, `touch_product`.

### 15.3 Migration state determination

| Migration | Status in production | Evidence |
|-----------|---------------------|----------|
| **0009 V4** (atomic invoice edit) | **NOT APPLIED** | No `sales_invoices`, `invoice_payments`, `payment_receipts`, `business_settings` tables; no atomic 0009 RPCs |
| **0010 V2** (payment methods + timezone) | **NOT APPLIED** | Same; target tables/RPCs/columns absent |

**Conclusion:** Production is on the **pre-invoicing schema**. Both migrations are clean additions — they create new tables/columns/RPCs and do not modify, delete, or re-type any existing table or column. No existing customer/financial data is at risk from the migrations themselves (the legacy tables are untouched).

### 15.4 Rollback compatibility analysis

| Scenario | Result | Notes |
|----------|--------|-------|
| **Current prod app (commit `0ffe7f0317`) + post-0010 DB** | ✅ **SAFE** | Old app has zero knowledge of `sales_invoices`, `invoice_payments`, `payment_receipts`, `business_settings`, `verify_invoice_payment`, etc. It never queries or mutates them. |
| **New app (HEAD, `fd2a20f`) + post-0010 DB** | ✅ **VERIFIED** | Staging deploy `6b241a00db56aa92e9f1cbcc` (same commit) passed 232/232 live audit. |
| **New app + pre-0010 DB** | ✅ **GRACEFUL** | App code guards for missing `business_settings.timezone` column (returns actionable 400 for Card/JazzCash), already verified on staging pre-0010. |
| **Rollback procedure** | ✅ **ATOMIC** | `netlify api promoteSiteDeploy --data '{"site_id":"3fc00035-aa4f-46fb-ba56-06375a1b4f29","deploy_id":"6b15b4834ce2698b4e5919c9"}'` — restores exact previous production app in seconds. DB remains with 0009/0010 objects (harmless to old app); full DB restore from backup is last resort. |

**Critical note on 0010 verification triggers:** The stricter `trg_invoice_payments_0010_verify_rpc` (blocking raw `pending→verified` updates) only affects the **new app's verification flow** (which uses the `verify_invoice_payment` RPC). The old production app has no invoice verification logic at all. No conflict.

### 15.5 Secure full database backup + isolated restore verification plan

> **Superseded — executed 2026-12-18.** See §16 for actual backup/rehearsal results (PASS). The original plan text below is retained for history only.

| Step | Command / Action | Security Notes |
|------|------------------|----------------|
| **1. Obtain production DB connection string** | From Supabase Dashboard → Project Settings → Database → Connection string → **Transaction pooler** (port 6543) or **Session pooler** (port 5432). **Do not commit.** Store in `PGPASSWORD` env only for the backup command duration. | Requires your manual copy-paste from dashboard (I have no Supabase Management API token). |
| **2. Full logical backup (pg_dump)** | ```bash<br>export PGPASSWORD='<copied-password>'<br>pg_dump -h aws-0-ap-southeast-1.pooler.supabase.com -p 6543 -U postgres.jgbjrbozpcnihujgpvlm -d postgres \<br>  --no-owner --no-privileges --no-comments --no-security-labels \<br>  --format=custom --compress=9 \<br>  --file=prod-backup-$(date +%F-%H%M).dump<br>``` | Custom format + compression; no owner/privileges/comments for portability. File stays local; do not upload. |
| **3. Verify backup integrity** | ```bash<br>pg_restore --list prod-backup-*.dump | head -20<br>pg_restore --dbname=postgresql://test:test@localhost:55432/verify_$(date +%s) prod-backup-*.dump 2>&1 | tail -5<br>``` | Restore into a **disposable local PostgreSQL** (port 55432, same as 0010 harness) — confirms file is valid and restorable without touching production. |
| **4. Record backup metadata** | ```bash<br>sha256sum prod-backup-*.dump<br>stat prod-backup-*.dump<br>``` | Save SHA-256 + size + timestamp in release notes. |
| **5. Restore procedure (documented for rollback)** | ```bash<br>export PGPASSWORD='<prod-password>'<br>pg_restore -h aws-0-ap-southeast-1.pooler.supabase.com -p 6543 -U postgres.jgbjrbozpcnihujgpvlm -d postgres \<br>  --clean --if-exists --no-owner --no-privileges prod-backup-*.dump<br>``` | **Only run on your explicit instruction.** `--clean --if-exists` drops and recreates objects. |

**Alternative if you prefer Supabase PITR:** Enable Point-in-Time Recovery in Supabase Dashboard → Database → Backups; note the earliest restore point. The `pg_dump` plan above is the primary because it produces a portable, auditable file.

### 15.6 Data preservation guarantees

| Data category | Protection |
|---------------|------------|
| **Legacy subscription data** (`profiles`, `payments` [legacy], `subscriptions`, `workspaces`, `parties`, `products`, `audit_logs`, etc.) | **Zero modification** — 0009/0010 touch none of these tables. |
| **New invoicing data** (to be created post-migration) | Tables start empty; all future records are net-new. |
| **INV-00003 / INV-00009 equivalents** | N/A — no invoicing tables exist yet. Any legacy records in `parties`/`products` are preserved byte-identical. |
| **Staging test records** | **Never transferred** — production baseline captured above; staging data is completely isolated. |

### 15.7 Environment configuration (verification only)

| Variable | Production value (from `.env.local`) | Status |
|----------|--------------------------------------|--------|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://jgbjrbozpcnihujgpvlm.supabase.co` | ✅ Correct ref |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Present | ✅ |
| `SUPABASE_SERVICE_ROLE_KEY` | Present | ✅ |
| `NEXT_PUBLIC_SITE_URL` | `https://cargoflowpk.xyz` | ✅ |
| Staging values (`nbimswrapaapstgawkrs`) | **Absent** | ✅ No cross-contamination |

**No changes required.** All production env vars already point at the correct production project.

### 15.8 Remaining steps for your approval

| Phase | Action | Your decision required |
|-------|--------|------------------------|
| **Phase 1** | Execute full `pg_dump` backup + isolated restore verification (plan in §15.5) | **Approve backup execution** (I will run commands with your provided DB password) |
| **Phase 2** | Apply Migration 0009 V4 via SQL Editor (only if still absent — confirmed absent) | **Paste 0009 V4 SQL** in Supabase Dashboard → SQL Editor |
| **Phase 2** | Apply Migration 0010 V2 via SQL Editor | **Paste 0010 V2 SQL** in Supabase Dashboard → SQL Editor |
| **Phase 2** | Run `supabase/preflight/0010_verify_installed_readonly.sql` in SQL Editor | **Paste & run** — closes catalog-inspection gap |
| **Phase 3** | Verify env vars unchanged (already confirmed) | **Confirm no changes needed** |
| **Phase 4** | Deploy new app (HEAD `fd2a20f`) to production Netlify site | **Trigger deploy** (or approve my trigger) |
| **Phase 5** | Post-deployment verification (read-only install checks + historical diff = 0 + minimal smoke test) | **Review results** |

**No action will be taken without your explicit go-ahead for each phase.**

---

**Preflight summary (Phase 0, historical):** Production is on a legacy schema; both migrations are clean additive additions with zero risk to existing data. Rollback is a one-click deploy promotion to `6b15b4834ce2698b4e5919c9`. ~~Backup plan is documented and ready. Awaiting your Phase 1 approval to execute the `pg_dump` backup.~~ **Superseded: Phase 1 backup + isolated rehearsal completed 2026-12-18 — PASS (see §16). Production remains untouched; manual migration application is still pending your review/approval.**

---

## 16. PRODUCTION BACKUP + ISOLATED MIGRATION REHEARSAL REPORT (2026-12-18) — Phase 1 Complete

### 16.1 Verdict

| Area | Verdict | Result |
|---|---|---|
| Production safety guardrails | **PASS** | No production DDL/DML, no migration applied, no deploy, no password reset, no key rotation, no customer data printed. |
| Backup completeness + SHA-256 checksums | **PASS** | 7/7 artifacts checksum-verified (`roles.sql`, `schema.sql`, `extensions.sql`, `data.sql`, 2 storage binaries, storage manifest); dir `700`, files `600`, stored outside Git. |
| Backup restore fidelity | **PASS** | Restored into isolated local PostgreSQL 17.12 with 0 errors; all **17/17** compared tables matched production counts + content MD5 (UTC-normalized). |
| Isolated migration rehearsal `0004→0010` | **PASS** | All **7/7** migrations applied in order: exit 0, **0 SQL errors**. |
| Post-migration data preservation | **PASS** | All 17 baseline content hashes unchanged; all 139 legacy columns (same order/type) and all 19 legacy public functions preserved. |
| Local test suites on rehearsal DB | **PASS** | 0010: **103/103**; 0009: **531/531**; 0 fail. |
| Old-app + new-app compatibility | **PASS** | Old app legacy reads/writes paths preserved under 0007/0008 grants + RLS; new tables/functions/policies installed; no staging data imported (only 0004's default `tron_wallet_config` seed row). |
| 0010 read-only preflight SQL | **PASS with 1 query defect found** | Sections 1, 3–6 clean. Section 2 returned 0 rows due to a query bug (`conrelid::regclass::text` unqualified); 4 CHECK constraints independently verified present/correct. |
| Production migrations / deploy | **NOT EXECUTED (by design)** | Production remains pre-migration on old app `0ffe7f0317`; manual application awaits your review. |

**Overall Phase 1 verdict: PASS. FAIL = 0. BLOCKED = 0.**
Residual notes (non-blocking): (1) local Homebrew PostgreSQL lacks Supabase-platform-only `supabase_vault` extension — skipped only in local restore, production `vault.secrets` has 0 rows, and backup retains its original extension DDL; (2) CLI temp role remains as an expired/inert catalog row (no auto-drop); (3) fix preflight SQL §2 qualification bug before running it in production.

### 16.2 Backup artifacts (all outside Git, outside repo)

Location: `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18` (directory mode `700`, all files mode `600`). Verification: `shasum -a 256 -c SHA256SUMS.txt` → **7/7 OK**.

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `roles.sql` | 6,433 | `dbace81efb3df7ceef2f5052595cc380181541d58c9c76e1b119753741d776e7` |
| `schema.sql` | 360,712 | `72d6b37449371fa9faf311cb23915923f7e0b302366b23349e5eecbccfe356d5` |
| `extensions.sql` | 391,150 | `f0c26df98fe5d306281f6c7877d4bc40dc30472177e8b8ef802654947e9dba79` |
| `data.sql` | 187,124 | `b49aef16fc0664cef57f123b36b6ad6412595ce5620afa5c153ae01132008efe` |
| `storage/object-01-f6f729512b12.bin` | 5,250 | `f6f729512b12bd4de5f98afada565e3d0ff0d6b2782af135e1aa7576f1f94c5b` |
| `storage/object-02-17560e020dad.bin` | 16,410 | `17560e020dad61b15e73ec93d3b01a215b902495830e8018cadb9686d70a5882` |
| `storage/storage-manifest.json` | 1,426 | `9229723e7ec679d306673b5a4b1f0af9a0ccaca9cedfd9c8b6e884ce09769dfc` |

Method: Supabase CLI 3.7.0 temporary login role (read-only session) + Homebrew libpq `/opt/homebrew/opt/libpq/bin/{pg_dumpall,pg_dump}`. `npx supabase db dump` could not be used directly locally because it requires Docker (`docker: command not found`); direct `pg_dump` via the CLI-generated temp credentials was used instead. No credentials/passwords printed or stored in the backup directory. `BACKUP-MANIFEST.md` documents contents, extensions, restore notes, and role status.

### 16.3 Backup content verification

- **`roles.sql`** — complete `pg_dumpall --roles-only --no-role-passwords`: **16 `CREATE ROLE`** definitions, 23 `GRANT` statements, memberships, role settings, `VALID UNTIL`; **zero password strings/hashes** (Supabase-managed passwords excluded by design).
- **`schema.sql`** — all **9 user schemas** (`auth`, `extensions`, `graphql`, `graphql_public`, `pgbouncer`, `public`, `realtime`, `storage`, `vault`): tables (auth 27, public 13, storage 10, realtime 3), functions (public 19, auth 4, storage 24, realtime 19, etc.), **23 public RLS policies**, triggers (public 3, auth 1, storage 11, realtime 1), constraints/indexes, GRANT/REVOKE + default privileges.
- **Extension gap found and closed** — standard `pg_dump` `schema.sql` contains **no `CREATE EXTENSION`** statements (and omits extension-owned objects). `extensions.sql` was added via `pg_dump --extension=...` for all 4 creatable extensions; verified strict superset of `schema.sql` (same tables/functions/policies/triggers plus `CREATE EXTENSION` and extension/vault grants). Production extensions: `pg_stat_statements 1.11` (extensions), `pgcrypto 1.3` (extensions), `plpgsql 1.0` (pg_catalog), `supabase_vault 0.3.2` (vault), `uuid-ossp 1.1` (extensions).
- **`data.sql`** — 53 COPY blocks (26 non-empty), sequences, auth/storage/realtime metadata. Row counts matched pre-backup baseline: auth.users 31, auth.identities 31, profiles 31, parties 2, products 61, payments 1 (legacy), subscriptions 7, payment_accounts 3, support_requests 8, rate_limits 37, email_events 31, audit_logs 34, workspaces 1, country_prices 27, app_settings 0, storage.buckets 1, storage.objects 2, vault.secrets 0.
- **Storage objects accounted for separately** — production has **1 private bucket** (file size limit 5 MB) and **2 objects totaling 21,660 bytes**. Metadata rows are in `data.sql`; binary bytes are not in `pg_dump`, so both objects were downloaded read-only via Storage API into `storage/` with SHA-256 recorded in `storage-manifest.json`; downloaded byte sizes matched `storage.objects.metadata.size` for both (2/2).

### 16.4 Isolated restore verification

- Environment: disposable **PostgreSQL 17.12** Homebrew cluster at `/private/var/folders/.../T/opencode/rehearsal-pg` (socket-only, port 55433), database `prod_rehearsal`.
- Sequence: `roles.sql` (0 errors, 16 roles) → `extensions.sql` → `data.sql` with `session_replication_role = replica` to avoid trigger side effects (0 errors). Local-only adjustments (no changes to backup files): skipped `supabase_vault` `CREATE EXTENSION`/`vault.*` grants and the empty `vault.secrets` COPY block because that extension is Supabase-platform-only and not installable on vanilla Homebrew PG17.
- **Fidelity verification** — per-table `md5(string_agg(to_jsonb(row)::text, '' order by key))` computed read-only on production and on restored DB. Initial mismatch was purely session `TimeZone` rendering (`Asia/Karachi` local vs UTC CLI); after normalizing both sides to UTC, **all 17/17 tables matched exactly**:

| Table | Rows | MD5 (production = restored = post-migration) |
|---|---:|---|
| `auth.identities` | 31 | `9862b03dd05ea304d79ed22756bbf9f3` |
| `auth.users` | 31 | `53e0822635d88a2cf55cfd6b1d2af324` |
| `public.app_settings` | 0 | `d41d8cd98f00b204e9800998ecf8427e` |
| `public.audit_logs` | 34 | `5575bb26b69eee229a0fac22105647bd` |
| `public.country_prices` | 27 | `13692b31109d466bff0a3033473ee118` |
| `public.email_events` | 31 | `bb6a1bf01f965e50a6abd3ee1fdacde7` |
| `public.parties` | 2 | `ee14c61c2901fab705006303b35f5a9e` |
| `public.payment_accounts` | 3 | `1915f1a26501d45cefaf39724bfd58cc` |
| `public.payments` | 1 | `1559840ff1ee6923c7612c50c677fdf9` |
| `public.products` | 61 | `7c83e773d8df422381a073391605bfff` |
| `public.profiles` | 31 | `c872d892a59f29a4a926011c01661dab` |
| `public.rate_limits` | 37 | `ceb223584df64113e860b075df08c6ff` |
| `public.subscriptions` | 7 | `ff7b54898888c9e63a2cb523e0774c1a` |
| `public.support_requests` | 8 | `60a06200884c56e0fb7ab265a0bd013f` |
| `public.workspaces` | 1 | `d6ff6c5e6b330ea5906de634350f5b06` |
| `storage.buckets` | 1 | `753cea4f290121cfaa4f7eeb0ad9f559` |
| `storage.objects` | 2 | `ba231c0edd2ac901107068a73a6b30e5` |
- Catalog fidelity vs production: 9 schemas, 16 roles, tables auth 27 / public 13 / storage 10 / realtime 3, public RLS enabled 13/13, public policies 23, public functions 19, triggers auth 1 / public 3 / storage 11 / realtime 1.

### 16.5 Isolated migration rehearsal (`0004 → 0010`)

Applied sequentially with `psql -v ON_ERROR_STOP=1` against `prod_rehearsal`:

| Migration | SHA-256 | Exit | SQL errors | Log lines |
|---|---|---:|---:|---:|
| `0004_business_retail.sql` | `68971875d9428fe3546e9851f8924be305ee772e527ebb958c9bd477108caadc` | 0 | 0 | 124 |
| `0005_business_retail_grants_and_repairs.sql` | `72d12bce5d1bd412945da9c39b235dc20c72af0d3905389b137f2d67410a763e` | 0 | 0 | 40 |
| `0006_business_retail_permission_fix.sql` | `b8bd3f11006c9069b66899efedde31f5e3085c481dd1a29db7248783983c86b9` | 0 | 0 | 36 |
| `0007_core_permission_hardening.sql` | `1af2d5dd39fcbe04160041c9e15ff81fc3d9b3f861d4c7f20569a5f0a1f92cbf` | 0 | 0 | 50 |
| `0008_public_access_policy_fix.sql` | `6f323f356dd925257ec4d8dae0155f9ed75e5bc6e76570641199d5c67eaf6fc3` | 0 | 0 | 38 |
| `0009_invoice_edit_atomic_final.sql` | `3cf0793bc77e66174cbb9cf578ee796dbfc9b00a84807109027c8702518df76c` | 0 | 0 | 145 |
| `0010_payment_methods_and_timezone.sql` | `923eb8bd886d87a07bf9823cca35000ff54e793f6f5b33f2b1e038b6cec393c6` | 0 | 0 | 37 |

**Post-migration state on restored production clone:**

- **Legacy data untouched:** all 17 baseline hashes (table above) identical after all 7 migrations — including every legacy public table and `auth.users` / `auth.identities` / `storage.buckets` / `storage.objects`.
- **Legacy schema compatible:** all **139** pre-existing public columns retained with identical ordinal position and data type; all **19** legacy public functions retained; legacy table row counts identical.
- **New objects installed:** public tables **13 → 26** (legacy 13 + new 13: `business_customers`, `business_payment_accounts`, `business_products`, `business_settings`, `currency_rate_snapshots`, `invoice_payments`, `payment_receipt_corrections`, `payment_receipts`, `sales_invoice_lines`, `sales_invoices`, `tron_payment_quotes`, `tron_wallet_audit_log`, `tron_wallet_config`); public functions **19 → 56** (+37 new, 0 legacy dropped); public policies **23 → 66** (5 legacy policy names replaced by 0008's anon/auth split, 48 added); public triggers **3 → 24**; **all 26 public tables have RLS enabled**.
- **New-table rows:** 12 of 13 new tables 0 rows; `tron_wallet_config` = 1 row, which is the default TRON wallet seeded by migration `0004` (`insert ... values ('TPAT…', true) on conflict do nothing`) — **no staging test data and no production customer data copied into new tables**.

### 16.6 Tests + 0010 preflight verification

| Check | Result | Evidence |
|---|---|---|
| 0010 local suite (`supabase/tests/0010/run-tests.mjs`) on clone `prod_rehearsal_tests` | **103 pass, 0 fail** (`runAt 2026-12-18T15:56:22.943Z`) | `rehearsal-logs/0010_suite.log`, `supabase/tests/0010/results.json` |
| 0009 local suite (`supabase/tests/0009/run-tests.mjs`) on clone `prod_rehearsal_tests` | **531 pass, 0 fail** (`runAt 2026-12-18T15:56:27.024Z`; groups 51/21/9/27/99/48/72/52/63/84 all 0 fail) | `rehearsal-logs/0009_suite.log`, `supabase/tests/0009/results.json` |
| `0010_verify_installed_readonly.sql` sections 1, 3–6 | **PASS** — columns present; 6 functions with correct security modes/search_path/ACLs; `anon=false` for all; authenticated/service_role execute per matrix; 8 triggers enabled on `invoice_payments`/`payment_receipts` incl. `trg_invoice_payments_0010_verify_rpc`; 16 indexes; RLS enabled + 4 policies each on `business_settings`, `invoice_payments`, `payment_receipts`, `sales_invoices` | `rehearsal-logs/0010_preflight_installed.log` |
| Preflight section 2 CHECK constraints | **Query defect found** — returned 0 rows because `conrelid::regclass::text in ('public.…')` renders unqualified names when `public` is on `search_path`. Independent corrected query found the expected constraints: `business_settings_timezone_valid`, `invoice_payments_payment_method_check` (7 methods: cash, debit_credit_card, bank_transfer, easypaisa, jazzcash, tron, other), `invoice_payments_notes_length_check` (≤2000), plus `invoice_payments_status_check`. | corrected query output captured in session; see §16.9 action item |
| Test DB isolation | Suites run against separate clone `prod_rehearsal_tests` (created from migrated `prod_rehearsal`); restored/migrated `prod_rehearsal` kept intact for compatibility checks. | — |

Note: local function owners are `baseerisrar` (local superuser who applied migrations), equivalent to a trusted non-API owner; on production/Supabase SQL Editor the owner would be `postgres`. `enforce_invoice_payments_guard` and `require_payment_verification_rpc_0010` have no client EXECUTE; `is_payment_timezone_valid_0010`, `payment_workspace_today_0010`, `record_invoice_payment`, `verify_invoice_payment` have authenticated + service_role EXECUTE and no anon EXECUTE.

### 16.7 Old-app / new-app compatibility (behavioral checks on migrated `prod_rehearsal`)

- **Old production app (commit `0ffe7f0317`)** — has no references to any new object, so additive objects are inert; behavioral checks confirm its existing paths still work under 0007/0008:
  - `anon`: `country_prices` active rows = **27**, `payment_accounts` active rows = **3** (checkout public reads preserved; 0008 split policies reproduce active-row anon access).
  - `authenticated`: active `country_prices` = 27, active `payment_accounts` = 3; legacy own-row reads (`profiles`, `subscriptions`, `payments`, `parties`, `products`) execute with no permission errors (0 rows without JWT claims via RLS own-row filters).
  - `service_role`: legacy table counts identical to baseline — profiles 31, parties 2, products 61, payments 1, subscriptions 7, payment_accounts 3, support_requests 8, rate_limits 37, email_events 31, audit_logs 34, workspaces 1, country_prices 27, app_settings 0.
  - 0007's app-verified grant matrix explicitly preserves the old app's client reads (active prices/accounts, authenticated legacy reads) while removing permissive TRUNCATE/REFERENCES/TRIGGER defaults; 5 legacy policy names were replaced by equivalent/stricter 0008 policies.
- **New app (HEAD `fd2a20f`)** — schema, functions, triggers, indexes, RLS and 0010 constraints installed; 0009 + 0010 suites pass on the migrated DB clone; prior staging live audit (232/232, deploy `6b241a00db56aa92e9f1cbcc`) remains the new-app runtime evidence (not repeated).
- **Rollback compatibility:** old app remains deployable/promotable (`6b15b4834ce2698b4e5919c9`); additive new tables do not affect it; new tables start empty except migration-seeded TRON wallet config.

### 16.8 CLI temporary role (`cli_login_postgres`) — expiry/cleanup status

- Attributes: `LOGIN`, NOT superuser, `rolbypassrls=false`, no createdb/createrole, **member of `postgres`**, no password/role config in catalog dump; created/refreshed only by Supabase CLI 3.7.0 for hosted access.
- `VALID UNTIL` is short-lived per CLI invocation: observed `2026-12-18 15:47:15.079393+00` in the roles backup and last observed `2026-12-18 15:53:38.571402+00` (db_now `15:53:11.175073+00`, remaining 27 s) during the final read-only query. No production CLI calls were made after `2026-12-18T15:53:13Z`.
- The role is **not automatically dropped** by CLI — the expired catalog entry persists — but PostgreSQL enforces `VALID UNTIL`, so login is rejected once expired (now past). It is inert; optional cleanup by a production admin during maintenance: `DROP ROLE cli_login_postgres;`. No manual password/key/role changes were made by this task.

### 16.9 Findings & recommended actions before manual production migration

1. **Production remains unchanged/pre-migration.** When you choose to proceed manually, apply the rehearsed set in order via Supabase SQL Editor / CLI: **0004 → 0005 → 0006 → 0007 → 0008 → 0009 → 0010** (each exactly once; do not skip 0004–0006; 0007/0008 were approved for rehearsal and are recommended for core-table grant/RLS parity — production currently has permissive Supabase default grants on legacy tables).
2. **Fix the preflight SQL section 2 predicate before production use** (otherwise it returns 0 rows misleadingly): use `conrelid in ('public.business_settings'::regclass, 'public.invoice_payments'::regclass, 'public.payment_receipts'::regclass)` or join `pg_class`/`pg_namespace` instead of comparing `conrelid::regclass::text` to schema-qualified strings.
3. **Keep the backup directory secure/private**; consider an encrypted offsite copy (including `storage/` binaries) before Phase 2. Checksums are recorded in `SHA256SUMS.txt`.
4. **Optional:** drop the expired `cli_login_postgres` role at a convenient maintenance point; it cannot log in after `VALID UNTIL`.
5. After your manual migrations: run the corrected read-only preflight, re-check legacy row counts/hashes, then deploy the new app per §14 (rollback deploy `6b15b4834ce2698b4e5919c9`). Do not import staging data.

### 16.10 Evidence paths

- Backup artifacts + manifest + checksums: `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` (`roles.sql`, `schema.sql`, `extensions.sql`, `data.sql`, `storage/`, `SHA256SUMS.txt`, `BACKUP-MANIFEST.md`).
- Production read-only preflight/hash/catalog outputs: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/` (`20_hashes_prod.out`, `20_hashes_local.txt`, `21_storage_ext_role.out`, `storage_download_summary.json`, `extensions_local_restore.sql`, `data_local_restore.sql`, earlier `02`–`14` catalog files).
- Isolated rehearsal logs, post-migration hashes, compatibility log and test suite logs: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/rehearsal-logs/` (`0004`–`0010` `.log`, `post_hashes.txt`, `0010_preflight_installed.log`, `0010_suite.log`, `0009_suite.log`, `compat_checks.log`, pre/post column/function/policy snapshots).
- Local disposable PostgreSQL 17.12 cluster: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/rehearsal-pg/` (socket-only port 55433; DBs `prod_rehearsal`, `prod_rehearsal_tests`); scratch local-only — not production.
- Repo test results: `supabase/tests/0010/results.json` (103 pass), `supabase/tests/0009/results.json` (531 pass).

---

## 17. PHASE 2 PREPARATION — PRODUCTION MIGRATION INSTRUCTIONS READY (NOT APPLIED) — 2026-12-18

**Status: PREPARED, NOT EXECUTED.** Production remains pre-migration and untouched. Phase 1 backup + isolated rehearsal (§16) is accepted; this section adds the verified manual installation package and read-only verification SQL. No production migrations were applied, no app was deployed, no passwords/keys were changed, and no roles were dropped.

### 17.1 Backup integrity + production freshness recheck

- **Backup checksum:** `cd /Users/baseerisrar/cargoflow-prod-backups/2026-12-18 && shasum -a 256 -c SHA256SUMS.txt` → **7/7 OK**. Directory is `drwx------` (`700`), all files are `-rw-------` (`600`), and the directory is outside Git. Artifact hashes recorded in §16 remain unchanged.
- **Production unchanged since backup** (checked ~16:02 UTC 2026-12-18 via read-only CLI):
  - All **26 non-empty tables (706 rows)** matched the restored backup DB exactly (`30_hashes_prod_now.out` vs `30_hashes_local_backup.out`).
  - All **27 previously empty tables** still have **0 rows** (53/53 tables accounted: 26 content-matched + 27 empty).
  - Schema/catalog recheck confirmed pre-migration counts: 9 schemas, 13 public tables (all RLS enabled), 19 public functions, 23 public policies, 16 non-system roles; extensions `pg_stat_statements=1.11`, `pgcrypto=1.3`, `plpgsql=1.0`, `supabase_vault=0.3.2`, `uuid-ossp=1.1`; target 0009/0010 tables absent.
- **Decision:** no backup refresh is required before manual migration. Backup security and checksum verification steps are included in the runbook.

### 17.2 Preflight SQL bug fixed

- File: `supabase/preflight/0010_verify_installed_readonly.sql` §2.
- Bug: comparing `conrelid::regclass::text` (unqualified `public`-relative rendering) against schema-qualified strings returned 0 rows on production-structure DBs.
- Fix: section 2 now compares `conrelid in ('public.business_settings'::regclass, 'public.invoice_payments'::regclass, 'public.payment_receipts'::regclass)`.
- Verified on the migrated rehearsal DB (`prod_rehearsal`): exit 0, **0 errors**, section 2 returns the expected **4 CHECK constraints**: `business_settings_timezone_valid`, `invoice_payments_notes_length_check`, `invoice_payments_payment_method_check`, `invoice_payments_status_check` (log: `rehearsal-logs/0010_preflight_installed_fixed.log`).

### 17.3 Exact migration package (verified hashes, unchanged)

Re-checked in repo immediately before packaging; files were not rewritten. Apply **once each, in this exact order: 0004 → 0005 → 0006 → 0007 → 0008 → 0009 → 0010**:

| Step | Exact filename | SHA-256 |
|---|---|---|
| 1 | `0004_business_retail.sql` | `68971875d9428fe3546e9851f8924be305ee772e527ebb958c9bd477108caadc` |
| 2 | `0005_business_retail_grants_and_repairs.sql` | `72d12bce5d1bd412945da9c39b235dc20c72af0d3905389b137f2d67410a763e` |
| 3 | `0006_business_retail_permission_fix.sql` | `b8bd3f11006c9069b66899efedde31f5e3085c481dd1a29db7248783983c86b9` |
| 4 | `0007_core_permission_hardening.sql` | `1af2d5dd39fcbe04160041c9e15ff81fc3d9b3f861d4c7f20569a5f0a1f92cbf` |
| 5 | `0008_public_access_policy_fix.sql` | `6f323f356dd925257ec4d8dae0155f9ed75e5bc6e76570641199d5c67eaf6fc3` |
| 6 | `0009_invoice_edit_atomic_final.sql` | `3cf0793bc77e66174cbb9cf578ee796dbfc9b00a84807109027c8702518df76c` |
| 7 | `0010_payment_methods_and_timezone.sql` | `923eb8bd886d87a07bf9823cca35000ff54e793f6f5b33f2b1e038b6cec393c6` |

### 17.4 New read-only verification SQL suite + isolated execution proof

Created under `supabase/preflight/phase2/` — all files are **SELECT-only** (no DDL/DML/SET), returning `check_name | status (PASS/FAIL) | detail` (final file also has a second row-count comparison result set):

- `00_before_install_readonly.sql` — pre-install baseline state (target tables/RPCs absent, 13 tables / 19 functions / 23 policies, extensions, roles).
- `verify_0004_business_retail_readonly.sql` — 12 tables, RLS on all 12, 39 policies, 10 triggers, 8 helper functions, 15 key columns, 1 seed row in `tron_wallet_config`.
- `verify_0005_grants_and_repairs_readonly.sql` — table/sequence grants, numbering helper execution, service_role-only internals, 5-field `protect_profile_privileges()` repair.
- `verify_0006_permission_fix_readonly.sql` — final client DML matrix for 12 business tables, no anon privileges, default ACL hardening.
- `verify_0007_core_hardening_readonly.sql` — service_role 77/77 core-table privilege pairs, authenticated 9 approved pairs with no extras, anon 2 pairs, client vs trigger-only EXECUTE lockdown, pre-0008 policy state.
- `verify_0008_public_access_policy_fix_readonly.sql` — anon/auth policy split on `country_prices`/`payment_accounts`; exact policy sets on `app_settings`, `audit_logs`, `email_events`, `rate_limits`; anon `is_active` vs auth `is_admin` predicates.
- `verify_0009_invoice_edit_atomic_readonly.sql` — `payment_receipt_corrections` RLS/grants, idempotency/unique indexes, 27 new function names (total 53), 10 guard triggers (total 23), 14 RPCs + 13 locked private functions.
- `verify_0010_payment_methods_timezone_readonly.sql` — 3 columns, timezone/payment-method/notes CHECKs, 6 functions (total 56), security mode/search_path, verification trigger.
- `final_installed_readonly.sql` — final DB state: 13 new tables, 26 public tables all RLS, 56 functions / 66 policies / 24 triggers, 17 new RPC signatures, 0010 objects, extensions, anon privileges, new tables empty except 1 seed row, 139 legacy columns retained, core baseline counts + 17-row baseline comparison.

**End-to-end proof on a fresh isolated restore** (`prod_phase2_check`; applied 0004→0010 with `ON_ERROR_STOP=1`, then ran the matching verification file after each migration; logs in `rehearsal-logs/phase2-verify/`):

| Stage | PASS | FAIL | Apply exit |
|---|---|---|---|
| Pre-install check (`pre2`, fresh restore `prod_phase2_pre`) | 7 | 0 | restore exit 0 |
| Apply 0004 → verify_0004 | 7 | 0 | 0 |
| Apply 0005 → verify_0005 | 6 | 0 | 0 |
| Apply 0006 → verify_0006 | 8 | 0 | 0 |
| Apply 0007 → verify_0007 | 8 | 0 | 0 |
| Apply 0008 → verify_0008 | 7 | 0 | 0 |
| Apply 0009 → verify_0009 | 7 | 0 | 0 |
| Apply 0010 → verify_0010 | 8 | 0 | 0 |
| Final check (`final_installed_readonly.sql`) | 9 | 0 | — |
| Final baseline comparison (result set 2) | 17/17 MATCH | 0 | — |

The extension checks require the 4 standard extensions at exact versions plus `supabase_vault=0.3.2` when present; in the local harness, `supabase_vault` is absent and the check emits an explicit `NOTE: ... NOT production` suffix, while in production it validates the installed `supabase_vault=0.3.2` with no note.

### 17.5 Installation runbook delivered

- File: **`PRODUCTION-PHASE2-INSTALL-INSTRUCTIONS.md`** (repo root alongside this report).
- Contents: exact filenames + SHA-256 in install order, backup checksum/security verification commands, freshness decision, per-migration Supabase SQL Editor steps with read-only verification after every migration, corrected preflight §2 step, final verification expectations, stop-on-fail protocol, documented limitations, post-migration deploy gate, and rollback guidance.
- Guardrails restated in the runbook: production project `jgbjrbozpcnihujgpvlm`; existing old production app commit `0ffe7f0317`; rollback deploy `6b15b4834ce2698b4e5919c9` preserved; do not deploy the new app yet (separate approval); do not import staging data; do not rewrite migrations; do not reset passwords/drop roles/rotate keys.

### 17.6 Limitations re-confirmed in runbook

1. **Password-free role backup:** `roles.sql` carries role attributes/memberships but no password hashes; Supabase-managed passwords are untouched and cannot be restored from this backup — never reset passwords or drop roles as part of migration.
2. **Local Supabase Vault exclusion:** local rehearsal skipped only platform-only `supabase_vault` (and empty `vault.secrets`, 0 production rows); backup `extensions.sql` retains extension DDL and production already has `supabase_vault=0.3.2`; migrations 0004–0010 do not alter/drop it.
3. **Expired temporary CLI role:** `cli_login_postgres` is expired/inert and intentionally not dropped; optional production-admin cleanup `DROP ROLE cli_login_postgres;` documented as non-mandatory.

### 17.7 Evidence paths

- Runbook: `PRODUCTION-PHASE2-INSTALL-INSTRUCTIONS.md`
- New verification SQL: `supabase/preflight/phase2/*.sql`; fixed preflight: `supabase/preflight/0010_verify_installed_readonly.sql`
- Freshness checks: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/` (`30_hashes_prod_now.out`, `30_hashes_local_backup.out`, `31_empty_tables_prod.out`, `nonempty_tables.txt`, `empty_tables.txt`)
- Phase 2 end-to-end verification logs: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/rehearsal-logs/phase2-verify/` (`pre2.out`, `verify_0004.out`–`verify_0010.out`, `final2.out`, `apply_*.log`, `restore_*.log`)
- Fixed preflight log: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/rehearsal-logs/0010_preflight_installed_fixed.log`
- Backup artifacts/checksums: `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` (`SHA256SUMS.txt`, `BACKUP-MANIFEST.md`, etc.)

---

## 18. PRODUCTION MIGRATIONS INSTALLED — FINAL READ-ONLY VERIFICATION PASS; NEW-APP DEPLOYMENT GATED (2026-12-18)

> **Status:** The user manually installed all seven production migrations `0004 → 0010`. This session performed only **read-only** production database queries (`--read-only`) and read-only Netlify API/CLI queries. No database writes, migration reruns, environment changes, credential changes, or website deploys were performed. New-app deployment remains **gated** awaiting explicit approval plus the code-commit and env-config gates below.

### 18.1 Final verification verdict

| Area | Result | Evidence |
|---|---|---|
| Corrected `verify_0010` verification | ✅ **8/8 PASS** | User independently reviewed production CSV; corrected check 6 SQL (`b92b479431d2c924cc6bb15c24a0cf5d76b7501fb213bc73288cfe3c0d3ce753`) |
| Final installation checks (`final_installed_readonly.sql`, checks-only) | ✅ **9/9 PASS** | Fresh production read-only run 2026-12-18; `final-verification/final_checks_prod.out` |
| Baseline row counts vs backup (`final_installed_readonly.sql` result set 2) | ✅ **17/17 MATCH** | User independently reviewed production CSV |
| **Existing customer data content hashes vs pre-migration backup** | ✅ **26/26 tables MATCH; 706/706 rows** | Full-row MD5 per table, production read-only vs restored backup baseline; `final-verification/hash_comparison.out` |
| Backup checksum + permissions | ✅ **7/7 OK**; dir `700`, files `600` | `shasum -a 256 -c SHA256SUMS.txt` in `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` |
| New tables / RLS / objects | ✅ PASS | 13 new tables; 26/26 public tables RLS enabled; 56 functions, 66 policies, 24 triggers; 17/17 new RPC signatures |
| New-table contents | ✅ PASS | 12 new tables empty; `tron_wallet_config` = 1 seed row (0004); no staging data imported |
| Legacy schema/data preservation | ✅ PASS | 139/139 legacy public columns retained; 17/17 baseline counts; 26/26 content hashes unchanged |
| Production app deployment | ⏸ **NOT EXECUTED** | Production still serves old app deploy `6b15b4834ce2698b4e5919c9` (`0ffe7f0317`), verified `state: ready` via Netlify API 2026-12-18 |

### 18.2 Final installation checks (9/9 PASS, production read-only)

| # | Check | Detail | Status |
|---:|---|---|---|
| 1 | All 13 new tables exist and all 26 public tables have RLS enabled | 13/13 new tables; 26/26 RLS enabled | PASS |
| 2 | Public object counts = 56 functions, 66 policies, 24 triggers | 56 functions / 66 policies / 24 triggers | PASS |
| 3 | All 17 new 0009/0010 RPC signatures present | 17/17 signatures | PASS |
| 4 | 0010 columns + 3 CHECK constraints + verification trigger installed | columns 3/3, checks 3/3, trigger 1/1 | PASS |
| 5 | Extension versions match backup manifest | `pg_stat_statements=1.11`, `pgcrypto=1.3`, `plpgsql=1.0`, `supabase_vault=0.3.2`, `uuid-ossp=1.1` | PASS |
| 6 | `anon` has table privileges ONLY on `country_prices` + `payment_accounts` (SELECT) | 2 anon table-privilege pairs across all public tables | PASS |
| 7 | New tables empty except 0004 `tron_wallet_config` seed row | new-table total rows = 1 (expected 1) | PASS |
| 8 | 139 legacy public columns retained (13 legacy tables) | 139/139 legacy columns | PASS |
| 9 | Core legacy row counts match backup baseline | `profiles=31`, `products=61`, `country_prices=27`, `payments=1`, `subscriptions=7`, `auth.users=31`, `storage.objects=2` | PASS |

### 18.3 Content-hash verification vs backup (26/26 MATCH)

**Method:** per-table `md5(coalesce(string_agg(x::text, '' order by x::text), ''))` over all columns and rows; production read-only output boundary `9f95cfcf326d99e788db1f66cd119643` compared line-for-line with the restored pre-migration backup baseline (`30_hashes_local_backup.out`).

| Table | Rows | MD5 (prod = backup) | Status |
|---|---:|---|---|
| `auth.flow_state` | 7 | `1ecf6d7de3d02991744d109bbb0f3b07` | MATCH |
| `auth.identities` | 31 | `c12d91e0e8b5ecae662f52bfcc462ecf` | MATCH |
| `auth.mfa_amr_claims` | 36 | `0704b83752e0959b3fe08a18c5de1a80` | MATCH |
| `auth.mfa_challenges` | 7 | `9b27059828d2733dd0e09c296d54e744` | MATCH |
| `auth.mfa_factors` | 5 | `2e9a46060b6637e2040b11d737dfbe15` | MATCH |
| `auth.one_time_tokens` | 2 | `0ad325b693be1c84347b5cba75a385ad` | MATCH |
| `auth.refresh_tokens` | 38 | `e6d5d20753d4f36a53edf69810f057d6` | MATCH |
| `auth.schema_migrations` | 85 | `6e6a8c2e7dbe792d4c481f75070013d6` | MATCH |
| `auth.sessions` | 33 | `80bf69d9e1c51687b09a5d5b6ee98af2` | MATCH |
| `auth.users` | 31 | `539961397a1dffaa27354345601d2f09` | MATCH |
| `public.audit_logs` | 34 | `33d8fb8bcc1cb3cf9df4265917c8f95d` | MATCH |
| `public.country_prices` | 27 | `fdaf9c789520e0a1e560dee956dc2898` | MATCH |
| `public.email_events` | 31 | `4c10e82df87223ccc0d133b5103660bc` | MATCH |
| `public.parties` | 2 | `d3ff2f7befeb09cc0ffa50f42f5c8a23` | MATCH |
| `public.payment_accounts` | 3 | `5c2f0fa044bdfd5926884388d7e97334` | MATCH |
| `public.payments` | 1 | `f41e3ee593532e0c289c1517d62c9d84` | MATCH |
| `public.products` | 61 | `a5ab96b72f54e469422a954d3c4a1a7c` | MATCH |
| `public.profiles` | 31 | `298963665cbb78cf40fac2a8716429bf` | MATCH |
| `public.rate_limits` | 37 | `17981cf7d7311a8023949d68031cf538` | MATCH |
| `public.subscriptions` | 7 | `5cc0791ff5889789051664c0753a38e2` | MATCH |
| `public.support_requests` | 8 | `6f0e6c3232141eb4fac7eafa8e83bd21` | MATCH |
| `public.workspaces` | 1 | `d0efaacddac6c61e165df9b8ef4416ce` | MATCH |
| `realtime.schema_migrations` | 101 | `2691236e3e1871cca1a746ec2b99f175` | MATCH |
| `storage.buckets` | 1 | `bfdde734f55fbaee1c150f321fa5c780` | MATCH |
| `storage.migrations` | 84 | `04b48f285eabc7bdc568afec7df86349` | MATCH |
| `storage.objects` | 2 | `cac700b4218927eb996ea7a88e100dd4` | MATCH |

**Total: 26/26 MATCH, 706/706 rows.** Backup recheck: 7/7 SHA-256 OK (`roles.sql`, `schema.sql`, `extensions.sql`, `data.sql`, 2 storage object binaries, storage manifest). Full comparison log: `.../final-verification/hash_comparison.out`.

### 18.4 Errata / corrections to earlier sections (important for release decisions)

1. **No exact tested Git commit exists.** Earlier §14.0 and §15.4 described staging deploy `6b241a00db56aa92e9f1cbcc` as a commit/"HEAD `fd2a20f`". In fact:
   - `6b241a00db56aa92e9f1cbcc` is a **Netlify deploy ID** on staging site `4b8e036d-0be9-4f9e-8fa9-284a59c93f23`, built/uploaded locally by `deploy-staging.sh`; read-only Netlify API on 2026-12-18 shows **`commit_ref: null`, `branch: null`, `context: deploy-preview`**.
   - Last Git commit is **`fd2a20f1eb1b5b4629e7d96f615ac435c863ab46`** (2026-12-10), which predates the tested application changes and migrations `0005`–`0010`.
   - Working tree has **51 modified tracked files + 78 untracked paths at audit time** (79 including the new readiness report); source files were last modified 2026-12-17 21:26 PKT (before staging publish `17:25Z`), and no files under `src/`, `public/`, `supabase/migrations/`, or build config changed after staging deploy publish — mtime evidence only, not a Git commit.
   - Therefore the exact tested **runtime artifact** is staging deploy `6b241a00db56aa92e9f1cbcc` (staging live audit 232/232), but there is **no exact tested commit**. Production deploy requires creating/approving a clean commit (and tag), excluding env copies/build/test junk, and rebuilding or verifying the committed source snapshot before deploy. Details in `PRODUCTION-DEPLOYMENT-READINESS-REPORT.md` §3.
2. **Production `NEXT_PUBLIC_SITE_URL` mismatch (corrects §15.7).** `.env.local` has `NEXT_PUBLIC_SITE_URL=http://localhost:3000`; production Netlify env (context `production`, read-only `env:list`) has `NEXT_PUBLIC_SITE_URL=https://cargoflow-saas.netlify.app`; canonical production domain is `https://cargoflowpk.xyz`. This must be confirmed/corrected in Netlify production env before deploy (requires approval; not changed). Public Supabase URL and anon key match `.env.local` and target production project; server-only secrets are present but masked by CLI, so verify in dashboard. Full env matrix in readiness report §4.3.
3. **Rollback command correction (corrects §15.4).** `promoteSiteDeploy` is not a Netlify Open API operation. Use the verified operation `restoreSiteDeploy` with the preserved rollback deploy: `npx netlify api restoreSiteDeploy --data '{"site_id":"3fc00035-aa4f-46fb-ba56-06375a1b4f29","deploy_id":"6b15b4834ce2698b4e5919c9"}'`. Production site `cargoflowpk.xyz` (`3fc00035-…`) was confirmed live on deploy `6b15b4834ce2698b4e5919c9` (commit `0ffe7f0317`, state `ready`) via Netlify API on 2026-12-18; no deploy or env change made.
4. **Earlier production status sections (`§15`, `§16`, `§17`) are historical** ("not applied / not executed"). Current state is: migrations `0004`–`0010` installed and verified; new app **not** deployed.

### 18.5 Production deployment readiness — gated

**Database: READY. New-app deployment: NOT YET READY (awaiting explicit approval plus pre-deploy gates).**

- **Gate 1:** Explicit user approval to deploy the new app to production (not yet given).
- **Gate 2:** Create a clean, exact tested Git commit/tag (currently none exists; do not use `git add -A`); rebuild/retest or verify committed source matches staging-tested snapshot.
- **Gate 3:** Confirm/correct production Netlify `NEXT_PUBLIC_SITE_URL` to `https://cargoflowpk.xyz` (or explicitly choose alternate) and verify masked server-only secrets in the Netlify dashboard; do not build production with `.env.local` localhost URL or staging env.
- **Gate 4:** Deploy through approved production procedure (not `deploy-staging.sh` as-is; it is hardcoded to staging site and overrides site URL to staging); private draft → verify → atomic promotion; record new deploy ID.
- **Gate 5:** Post-deploy read-only verification (final checks 9/9, corrected 0010 8/8, data-integrity checks with live-traffic expectations, domain/email/SSO/auth smoke checks) and preserve rollback deploy `6b15b4834ce2698b4e5919c9`.

**Rollback (ready):** old app deploy `6b15b4834ce2698b4e5919c9` (commit `0ffe7f0317`) remains preserved and is compatible with the additive `0004`–`0010` schema. Atomic rollback via `restoreSiteDeploy` (see §18.4.3); database restore from backup is last resort only, requires explicit instruction, and never includes resetting passwords or dropping roles.

Full readiness report: **`PRODUCTION-DEPLOYMENT-READINESS-REPORT.md`**.

### 18.6 Evidence paths

- Final production read-only checks: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/final-verification/final_checks_prod.out` (+ `.err` CLI target line only)
- Production content hashes: `.../final-verification/hashes_prod_after_migrations.out`; comparison: `.../final-verification/hash_comparison.out`
- Backup baseline hashes: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/30_hashes_local_backup.out`
- Corrected 0010 verification: `.../phase2-diag/fixed_on_prod.out`, `fixed_on_prod_phase2_check.out`, `fixed_on_staging.out`, `orig_on_prodacl.out`; workspace SQL `supabase/preflight/phase2/verify_0010_payment_methods_timezone_readonly.sql` (SHA-256 `b92b4794…ce753`)
- Backup artifacts/checksums: `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` (7/7 SHA-256 OK; dir `700`, files `600`, outside Git)
- Readiness report: `/Users/baseerisrar/Documents/Default Project/cargoflow-saas/PRODUCTION-DEPLOYMENT-READINESS-REPORT.md`

---

## 19. RELEASE COMMIT CREATED — SOURCE EQUIVALENCE, PRODUCTION BUILD & REMAINING GATE (2026-12-19)

> **Status:** The release candidate is committed and tagged locally; production is still unchanged and not deployed. This section supersedes the "no tested Git commit exists" findings in §18.4/§18.5.

### 19.1 Release identity

| Item | Value |
|---|---|
| Release commit | **`a0d42ef793cb0f4c522b57396ca3a4833e17cca5`** (`release: production candidate — business/retail module + migrations 0004–0010`) |
| Release tag | **`prod-2026-12-19`** (annotated) → `a0d42ef793cb0f4c522b57396ca3a4833e17cca5` |
| Parent | `fd2a20f1eb1b5b4629e7d96f615ac435c863ab46` (history/tags preserved; no rewrite) |
| Scope | 109 files changed (58 added, 49 modified, 2 deleted build artifacts); +25,197 / −3,159 |
| Push state | Local only — **not pushed** |

- **Included:** required `src/**` modules/components/tests, `public/fonts/*.ttf`, migrations `0004`–`0010`, preflight/verification SQL, `supabase/tests/0009`+`0010` harness, `tools/scan-before-upload`, `scan-build-artifacts.js`, `deploy-staging.sh`, configs, reports.
- **Excluded (kept on disk, untracked/ignored):** `.env.staging.clean*`, `cookies.txt`, staging E2E artifacts, `test-outputs/`, `test-results/`, `.next*`, temp/apply scripts, and `phase1`–`phase4` tests (contain hardcoded staging test-account passwords). `tsconfig.tsbuildinfo` and `supabase/.temp/cli-latest` were removed from the index but remain on disk.
- **Secret scan:** 0 real secrets staged; only placeholders (`postgresql://test:test@localhost:55432/...` in docs, `${dbPassword}` template variable).

### 19.2 Source equivalence with staging-tested deploy

- Staging-tested runtime artifact: deploy `6b241a00db56aa92e9f1cbcc` (`commit_ref: null`); tested tree snapshot SHA-256 `5e8b4a15d42a95b9079af30ba7048c3c615b62fb8bcf609c87015b8f11a8c888` (200 files incl. one `*.backup-*` file).
- Release commit normalized snapshot (excluding `*.backup-*`): SHA-256 `40511b5ad58488d9dd343a444a736cc5bc52294f762e103d8b2764c4286e15cc` (199 files) — **identical** to the normalized working tree; only the excluded `src/workspace-app/assets/app.js.backup-20261203-014207` differed.
- **Result:** exact deployable-source equivalence established; no staging rebuild was required.

### 19.3 Tests and production build

| Check | Result |
|---|---|
| `npm run typecheck` | ✅ PASS (0 errors) |
| `npm test` (Vitest 5 files) | ✅ **72/72 PASS** |
| Accepted DB/live suites (same source) | ✅ 0009 **531/531**, 0010 **103/103**, live 7-method payment audit **232/232** |
| Production build (`NODE_ENV=production`, `NEXT_PUBLIC_SITE_URL=https://cargoflowpk.xyz`, prod Supabase URL/anon key, `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=false`) | ✅ Compiled in 47s; 30/30 static pages; all expected routes |
| Runtime artifact scan (1,120 runtime files) | ✅ 0 prod secrets, 0 staging values, 0 staging project ref, 0 staging site URL, 0 `localhost` runtime; production ref + `https://cargoflowpk.xyz` present |
| Artifact-scan notes | `http://localhost:3000` appears only in 10 server `.js.map` source maps as a code fallback literal; `GEO_OVERRIDE=PK` ignored as short-value substring |

### 19.4 Remaining production gate (NO-GO pending)

1. **Netlify production `NEXT_PUBLIC_SITE_URL` correction (needs approval):** currently `https://cargoflow-saas.netlify.app`; required `https://cargoflowpk.xyz`:
   `npx netlify env:set NEXT_PUBLIC_SITE_URL "https://cargoflowpk.xyz" --context production --site 3fc00035-aa4f-46fb-ba56-06375a1b4f29`
2. **Verify Supabase Auth URL configuration:** Site URL `https://cargoflowpk.xyz`; redirect allowlist `https://cargoflowpk.xyz/auth/callback` and `https://cargoflowpk.xyz/reset-password` (plus staging/localhost for non-prod).
3. **Verify masked server secrets in Netlify dashboard** (`SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `CRON_SECRET`, `SETUP_SECRET`, `ADMIN_EMAIL`, `EMAIL_FROM`).
4. **Explicit approval to deploy**, followed by the private-draft → verify → `restoreSiteDeploy` promotion plan in `PRODUCTION-DEPLOYMENT-READINESS-REPORT.md` §8.

**Rollback (`6b15b4834ce2698b4e5919c9`, commit `0ffe7f0317`) remains preserved and compatible. No DB, env, credential, or deploy changes were made.**


---

## 20. FINAL DEPLOYMENT PREPARATION — ALL GATES CLOSED EXCEPT PUBLISH APPROVAL (2026-12-19)

> This section supersedes the "remaining gate" items in §19.4. Executed under the user's limited-action authorization. **No publish, no DB write, no migration rerun, no credential change, no Git push, no staging change.**

### 20.1 Actions completed

| # | Action | Result |
|---|---|---|
| 1 | Netlify production `NEXT_PUBLIC_SITE_URL` → `https://cargoflowpk.xyz` (authorized correction) | ✅ Applied via `env:set --context production`; `env:list` re-read confirms the new value; **key-by-key before/after diff shows only this one key changed** |
| 2 | Supabase Auth config verification (read-only `config pull --remote=jgbjrbozpcnihujgpvlm` into a throwaway dir) | ✅ `auth.site_url` is **already** `https://cargoflowpk.xyz`; `additional_redirect_urls` includes `https://cargoflowpk.xyz/**` (covers `/auth/callback` + `/reset-password`); **no changes required**. Optional hardening noted: stale `cargoflow-saas.netlify.app` + `localhost` allowlist entries; staging domain correctly NOT allowlisted on production |
| 3 | Server secrets verification (values never displayed) | ✅ `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `CRON_SECRET`, `SETUP_SECRET`, `ADMIN_EMAIL`, `EMAIL_FROM` all present + masked; CLI-visible 4-char suffixes match `.env.local` (EMAIL_FROM: masked suffix `…xyz>` matches display-name sender format — format-only difference, same domain). `NEXT_PUBLIC_SUPABASE_URL` + anon key exact-match `.env.local` |
| 4 | Production build from the **exact release commit** | ✅ `git archive prod-2026-12-19^{commit}` into an isolated tree (no `.env*` files at all), `npm ci` (exact lockfile), built with production-only **public** env (`NEXT_PUBLIC_SITE_URL=https://cargoflowpk.xyz`, prod Supabase URL/anon key, `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=false`). **No server secrets provided — build needs none, so none can be inlined.** Compiled in 26.2s, 30/30 static pages |
| 5 | Final artifact security scan | ✅ Repo scanner `scan-build-artifacts.js` **PASS (exit 0)** over 1,534 files (secrets sourced from both `.env.local` and `.env.staging`; `EXPECT_STAGING_REF=0`; `.next/diagnostics` — 32 KB turbopack build metadata never published by the Netlify plugin — pruned per documented pre-upload behavior). Runtime scan: staging ref **0**, staging URL **0**, `localhost:3000` **0** in runtime (only in 10 server `.js.map` code-literal fallbacks), all secrets **0** occurrences, prod URL/ref present as expected |
| 6 | Protected draft deploy investigation | ⚠️ **Not possible on this plan** — see 20.2. Per instruction, **stopped before uploading: no draft deploy was created, nothing was uploaded** |
| 7 | Public website + rollback preservation | ✅ `published_deploy` still `6b15b4834ce2698b4e5919c9` (`ready`, commit `0ffe7f031`, published 2026-12-06); `https://cargoflowpk.xyz` returns **HTTP 200** (43 KB) with no staging/localhost markers in served HTML; rollback deploy object still `ready` |
| 8 | Git state | ✅ Unchanged: HEAD `94810454` (docs only), tag `prod-2026-12-19` → `a0d42ef…`, tracked tree clean, **not pushed** |

### 20.2 Protected draft deploy — why it was skipped

- Site `cargoflow-saas`: `has_password = false`, `sso_login = false`; plan `nf_team_dev`; account type **`credit-personal`** (Credit-based **Personal**).
- Per Netlify's documented plan matrix: password protection is **not available** on Credit-based Free/Personal plans, and "protect only non-production deploys" (preview-only protection) requires **Enterprise**.
- Therefore any uploaded draft deploy would be **publicly reachable** at its preview URL while running against the production database, and the only way to protect it (site-wide password/private visibility) would take the **live public website** behind protection — prohibited.
- **Conclusion:** protection cannot be guaranteed → **upload skipped** (per instruction). **Safest alternative:** publish directly on explicit approval with immediate post-deploy verification and atomic rollback (readiness report §8.A); optional zero-upload smoke test via `next start` bound to `127.0.0.1` (readiness report §10).

### 20.3 GO / NO-GO

| Item | Verdict |
|---|---|
| Release candidate (commit `a0d42ef…`, tag `prod-2026-12-19`) | ✅ **GO** — every preparation gate CLOSED |
| Production publication | ⛔ **NO-GO until explicit approval** — single remaining blocker |
| Publish command (on approval) | `npx netlify deploy --build --site 3fc00035-aa4f-46fb-ba56-06375a1b4f29 --context production --skip-functions-cache --prod --message "Production release prod-2026-12-19 (a0d42ef)"` |
| Rollback (instant, if needed) | `npx netlify api restoreSiteDeploy --data '{"site_id":"3fc00035-aa4f-46fb-ba56-06375a1b4f29","deploy_id":"6b15b4834ce2698b4e5919c9"}'` |

**Optional manual items (non-blocking):** (a) confirm the 4 masked server secrets against `.env.local` in the Netlify dashboard for 100% certainty; (b) optionally remove the stale `cargoflow-saas.netlify.app` / `localhost:3000` entries from the Supabase Auth redirect allowlist later.

---

## 21. PRODUCTION DEPLOYMENT EXECUTED — CARGOFLOW LIVE ON https://cargoflowpk.xyz (2026-12-19)

> Executed under the user's explicit FINAL PRODUCTION DEPLOYMENT approval. Deployed from the exact approved release commit in a clean isolated directory. **No migrations rerun, no staging data imported, no credentials rotated/reset, no customer records touched, no Git push, no staging changes.**

### 21.1 Deployment record

| Item | Value |
|---|---|
| **New production deploy ID** | **`6b259cb5685d3976693a9280`** — state `ready`, title "Production release prod-2026-12-19 (a0d42ef)" |
| Source | `git archive prod-2026-12-19^{commit}` = commit `a0d42ef793cb0f4c522b57396ca3a4833e17cca5`, extracted into a fresh isolated directory (0 non-example `.env` files), dependencies = exact-lockfile install |
| Build | `netlify deploy --build --context production --skip-functions-cache --prod` — compiled 28.9s, 30/30 static pages, packaged **51 files, 2 functions, 3 edge functions** (packaged `.netlify/static`, NOT raw `.next`) |
| Env | Production-only: `NEXT_PUBLIC_SITE_URL=https://cargoflowpk.xyz`, prod Supabase URL/anon key, `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=false`; server secrets supplied for function runtime only |
| In-build security scan (`tools/scan-before-upload`, runs pre-upload with failBuild) | ✅ **PASS on both `.next` and packaged `.netlify`** — no secret values (prod + staging), no staging refs/URLs, no dev residue |
| Extended runtime scan (own harness) | ✅ staging ref/URL **0**, `localhost:3000` runtime **0** (10 server `.map` only), all 7 secret values (prod+staging) **0** occurrences, prod URL/ref present as expected |

### 21.2 Pre-deploy verification (all PASS)

| Check | Result |
|---|---|
| Release tag → commit | `prod-2026-12-19` → `a0d42ef…`; tracked tree clean |
| Production env | `NEXT_PUBLIC_SITE_URL=https://cargoflowpk.xyz` exact; `NEXT_PUBLIC_SUPABASE_URL` exact; all secrets present (masked) |
| Backup integrity | ✅ **7/7 SHA-256 checksums OK** (`roles/schema/extensions/data.sql`, 2 storage binaries, manifest) |
| Rollback availability | `6b15b4834ce2698b4e5919c9` state `ready`, still published before deploy |
| Supabase Auth config | `site_url=https://cargoflowpk.xyz`, `https://cargoflowpk.xyz/**` allowlisted (verified read-only earlier, unchanged) |

### 21.3 Post-deployment verification (live, non-destructive)

| Area | Check | Result |
|---|---|---|
| Public website | `/` HTTP 200, 23 public assets across `/`, `/login`, `/legal/about` all **200 with correct content types (27/27)** | ✅ PASS |
| Pricing | Pricing content + PKR figures present on `/`; `/subscribe` gated → `307 /login?next=/subscribe` | ✅ PASS |
| Authentication pages | `/login` `/register` `/forgot-password` `/verify-email` `/reset-password` all 200 | ✅ PASS |
| Auth redirects | `/auth/callback` (no code) → `307 /login?error=Invalid%20or%20expired%20sign-in%20link.`; Supabase live settings: email auth on, **Google off**, signup on | ✅ PASS |
| Subscriptions gating | `/subscribe` → 307 login; `/checkout/payment` → 307 | ✅ PASS |
| Admin access gate | `/admin` → `307 /login?next=/admin`; admin APIs → 307/401 | ✅ PASS |
| Business & Retail dashboard | `/account/business/*` (dashboard, invoices, receipts, payments, invoice-generator, customers, products, reports) all `307 → login` | ✅ PASS |
| Original import/export tools | `/workspace` → 307 (auth-gated); `/api/workspace` → 401 | ✅ PASS (see 21.5 for authenticated checks) |
| Invoice/receipt/payment APIs unauthenticated | dashboard/customers/invoices/products/parties/workspace → **401**; invoice PDF/Excel + receipt PDF → **401**; reports/excel (POST-only) → 405 GET / **401 POST**; mfa-enabled (POST-only) → 405 GET / **401 POST** | ✅ PASS |
| Cron security | `/api/cron/subscriptions` → **401** without `CRON_SECRET` | ✅ PASS |
| PDF/Excel export availability | Export engines verified pre-deploy (531/531 + 103/103 DB suites, 232/232 live audit, PDF/XLSX harness); live endpoints auth-gated; document generation code identical to staging-tested build | ✅ PASS (code) — authenticated UI test manual (21.5) |
| Production URL in served artifacts | Client chunk `1at8695s5l5qe.js` fetched live contains prod Supabase ref; **0 staging refs in all published statics**; sitemap `https://cargoflowpk.xyz` | ✅ PASS |
| Security headers | HSTS, `x-frame-options: DENY`, `x-content-type-options: nosniff`, strict referrer policy; gated 307s carry no public cache | ✅ PASS |
| **Database — backup baseline counts (service-role GETs only)** | profiles 31/31, parties 2/2, products 61/61, payments 1/1, subscriptions 7/7, payment_accounts 3/3, workspaces 1/1, country_prices 27/27, app_settings 0/0 — **9/9 MATCH** | ✅ PASS |
| **Database — customer data integrity** | All 13 new tables present; new business tables empty (feature not yet used, expected); `tron_wallet_config` exactly 1 seed row; 0 orphan invoice payments; all invoice lines/receipts reference existing invoices | ✅ PASS |
| **Database — RLS/security (anon key)** | `profiles`, `business_customers`, `sales_invoices`, `invoice_payments` → **DENIED (42501)**; `country_prices` (27) + `payment_accounts` (3) → anon-SELECT per policy exactly | ✅ PASS |
| Storage | Private bucket `receipts` (5 MB limit, image MIME only) intact | ✅ PASS |
| Rollback preserved | `6b15b4834ce2698b4e5919c9` still `ready` (not needed — 0 failures) | ✅ PASS |

### 21.4 FAIL/BLOCKED results

**None.** Zero critical failures — rollback not required. DB was never written during verification (PostgREST GETs only; password-based SQL path unused — DB password not stored anywhere and was not requested).

### 21.5 Manual tests requiring the user's authenticated session (report separately, per instruction 7)

1. **Login with a real account** → verify dashboard, workspace (import/export tools), calculators render with data.
2. **Create a test invoice/receipt** in the business module → generate PDF + Excel (financial integrity was verified read-only; a real end-to-end write test needs the user's session and their consent to create records).
3. **Password-reset + email links** → confirm emails arrive from the correct `EMAIL_FROM` sender (Netlify `EMAIL_FROM` masked value suggests display-name format — confirm inbox shows intended From header).
4. **MFA enrollment** and admin MFA flows (`/admin/mfa`).
5. **Payment flow** (TRON quote/payment) with a real subscription decision.
6. Optional: confirm the 4 masked server secrets against `.env.local` in the Netlify dashboard (100% certainty), and trim stale `cargoflow-saas.netlify.app` / `localhost` entries from the Supabase Auth redirect allowlist.

### 21.6 Operations

- **Instant rollback (if ever needed):** `npx netlify api restoreSiteDeploy --data '{"site_id":"3fc00035-aa4f-46fb-ba56-06375a1b4f29","deploy_id":"6b15b4834ce2698b4e5919c9"}'`
- **DB restore (last resort, explicit instruction only):** verified backup `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` per `BACKUP-MANIFEST.md`.
- Git: this §21 committed locally only; tag `prod-2026-12-19` still points to `a0d42ef…`; nothing pushed.
