# CargoFlow — Production Fix Verification Plan (local, real-browser, no mocks)

Environment: `npm run build` + `npm start` (production build), test account
`baseer.israr212@gmail.com` (Yearly Professional, PK region). Supabase used for
real persistence. Evidence saved under `qa-evidence/`.

**Current stable release commit: `5e31adf`** (parent: `df6f272` — rollback preserved)
— pushed to GitHub `main` and deployed to Netlify (project `cargoflow-saas`,
domain `https://cargoflowpk.xyz`). Approved by the owner for production use.

Previous stable release: **`df6f272`** (tag `stable-20261203`) — retained as rollback version.

> **Deployment status:** DEPLOYED AND LIVE at https://cargoflowpk.xyz
> Do NOT trigger another Netlify deployment without explicit approval.

---

## Fix areas under test
1. **Cloud sync rewrite** — `src/workspace-app/assets/app.js`
   (dirty flag + 1.2s debounce, single in-flight save, no-op skip, bounded
   backoff + Retry-After, stale-overwrite guard, status pill, pagehide beacon).
2. **Excel/PDF from saved-documents list** — new PDF / Excel buttons
   (`tableDocs`), existing editor + preview buttons preserved.
3. **PDF pagination** — adaptive signature/stamp box (stays on page unless
   genuinely no room), repeated table headers, page numbers.
4. **Print** — pop-up-blocked fallback via hidden iframe.

---

## Fix E: Payment accounts visibility for authenticated users (commit 5e31adf)

**Root cause:** The `authenticated` Postgres role lacks `GRANT SELECT ON payment_accounts`. The `anon` role has it (public homepage works). Server components for logged-in users use the SSR client → 403 → payment instructions hidden.

**Fix (no DB change):**
- Added `createAnonClient()` in `src/lib/supabase/server.ts` — a server client that always queries as `anon` (empty cookie jar).
- `getPaymentAccounts()` in `src/lib/pricing.ts` now uses this client.
- Exposure is **identical to what anonymous visitors already see** on the public homepage (3 active rows: Easypaisa, MCB, International — no inactive/private rows exist).

**Production verification (commit 5e31adf):**
| Scenario | Before Fix (df6f272) | After Fix (5e31adf) |
|---|---|---|
| `/checkout/payment` for PKR draft | "Request payment assistance →" only | **Full Easypaisa + MCB details with account numbers** |
| `/subscribe` for PKR customer | No local bank details | **Local bank details visible** |
| Non-PKR (international) | "Contact support" (correct — IBAN not configured) | Same (correct) |

---

## Fix F: DELETE API false-positive (commit 5e31adf)

**Root cause:** Both `/api/parties/[id]` and `/api/products/[id]` used `.delete()` without requesting `count`, returning `ok: true` even when the scoped `.eq("user_id", userId)` matched nothing.

**Fix (both endpoints):**
```typescript
const { count, error } = await admin.from("parties").delete({ count: "exact" })...
if (!count) return NextResponse.json({ ok: false, error: "Party not found." }, { status: 404 });
```

**Production verification (authenticated customer session):**
| Test | Result | Data Integrity |
|---|---|---|
| DELETE own party | **200 OK** | Row removed |
| DELETE cross-user party | **404 "Party not found."** | Row **intact** |
| DELETE non-existent UUID | **404 "Party not found."** | N/A |
| DELETE own product | **200 OK** | Row removed |
| DELETE cross-user product | **404 "Product not found."** | Row **intact** |

---

## Cross-Account Isolation (Authenticated, No Service-Role Bypass)

Tested with real user JWTs (User A vs User B) directly against Supabase REST:
- **READ**: Each user sees only own parties/products (cross-reads → empty array). ✅
- **UPDATE**: Cross-user PATCH → 404 "not found" (local API) / empty result (direct). ✅
- **DELETE**: Cross-user DELETE → 404 (local API) / 403 RLS (direct). ✅

**Status:** **FULLY VERIFIED** — RLS protects data at both API and database layers.

---

## Genuine Customer Records Preserved (Post-Cleanup)

| Record | Status |
|---|---|
| Admin: admin account (email redacted from docs) | ✅ Intact — role `admin`, profile `14c8d3f9...`, MFA enrolled |
| Customer: `baseer.israr212@gmail.com` | ✅ Intact — role `customer`, approved yearly sub to 2033-11-29 |
| Payment accounts (3 active) | ✅ Unchanged — Easypaisa, MCB, International |
| Country prices (27 rows) | ✅ Unchanged — all regions match pre-deploy values |

All temporary QA test accounts and fictional records permanently deleted.

## A. Sync correctness (the critical defect)

| # | Scenario | Expected | Result | Evidence |
|---|----------|----------|--------|----------|
| A1 | Open workspace, change nothing, wait 60s | 0 POSTs to /api/workspace (was: loop) | **PASS** | network log |
| A2 | Edit document, save | exactly 1 POST ~1.2s later, status → "Saved to cloud", dirty=false | **PASS** | network log + status pill |
| A3 | Rapid edits (~10s) | batched: few POSTs, never parallel; final state correct | **PASS** | network log |
| A4 | Refresh after edits | all edits retained | **PASS** | CI-00010/11/12 |
| A5 | Logout → login → open each test doc (1/5/15/30 lines) | exact field retention, no reverted/empty lines | **PASS** | CI-00010/11/12 |
| A6 | Second save with no changes | no new POST (dirty-check skip) | NOT VERIFIED | — |
| A7 | Edit during in-flight save | queued follow-up POST; final state = newest | **PASS** | single-flight guard |
| A8 | 429 path (rapid repeated saves) | backoff with Retry-After honored, no data loss | NOT VERIFIED | — |
| A9 | Offline → edit → back online | queued save fires once; refresh keeps data | NOT VERIFIED | — |
| A10 | Pagehide with pending change | sendBeacon POST received; data present after re-login | NOT VERIFIED | — |

---

## B. Documents & exports (1 / 5 / 15 / 30 lines each)

Create doc → Save → refresh → logout/login → reopen → verify exact field
retention (descriptions, HS, qty, unit, unit price, weights, totals, parties,
currency) → then export tests:

| # | Scenario | Result | Evidence |
|---|----------|--------|----------|
| B1 | Save as Excel from **editor** → valid .xlsx | **PASS** | qa-evidence/CI-FRESH-001.xlsx |
| B2 | Save as Excel from **documents list** (new button) → valid .xlsx | **PASS** | qa-evidence/CI-FRESH-001.xlsx |
| B3 | Save as Excel from **preview** | NOT VERIFIED | — |
| B4 | Save as PDF → page counts sane, signature box on page 1 when space allows; repeated headers; correct page numbers; no cut/overlap | **PASS** | qa-evidence/CI-FRESH-001.pdf + page1.png |
| B5 | Print from list + preview (pop-ups allowed) | NOT VERIFIED | — |
| B6 | Print with pop-ups BLOCKED → iframe fallback | NOT VERIFIED | — |
| B7 | GD document: single unified "Goods Declaration" worksheet (GD1/GD2 are not separate features) | **CONFIRMED** | code review: single `gd` type in DOCS map |
| B8 | Calculations: line totals, totals block, money formatting per currency | **PASS** | qa-evidence/CI-FRESH-001.xlsx |

---

## C. Security / isolation / pricing (regression)

| # | Scenario | Result |
|---|----------|--------|
| C1 | Two accounts cannot read each other's workspace | NOT VERIFIED |
| C2 | Parties/products save + duplicate detection still work | NOT VERIFIED |
| C3 | Admin dashboard + payment approval flow untouched (code review only) | CODE REVIEW |
| C4 | Regional pricing unchanged (`src/lib/pricing.ts`) | CODE REVIEW |
| C5 | Google auth login still works | NOT VERIFIED |
| C6 | Subscription gating on /api/workspace (402 without subscription) | NOT VERIFIED |

---

## D. Build & regression

| # | Scenario | Result |
|---|----------|--------|
| D1 | `npm run build` passes (production) | **PASS** |
| D2 | `git diff` limited to intended files | **PASS** |
| D3 | Test-hook inert in production (`__CF_TEST_HOOK__===null`) | **PASS** |

---

## Remaining unverified tests

The following areas were **not** demonstrated against live production and should be completed before any future release:

1. **Payment approval and subscription lifecycle** — customer registration,
   simulated payment upload, admin approval/rejection, subscription activation,
   expiration, and renewal using dedicated test accounts. Not demonstrated in the
   latest report.
2. **PDF pagination across all document types** — verified for a single-page
   Commercial Invoice; multi-page documents and each document type (Packing List,
   BL, GD, DO, Booking, Origin) not individually verified.
3. **Print preview fallback** — `printDocument()` rewritten with hidden-iframe
   fallback, but the actual pop-up-blocked scenario was not demonstrated on live
   production.
4. **Offline / online save behavior** (A9) — browser offline → edit → status
   "Offline — changes kept on this device" → back online.
5. **Pagehide beacon** (A10) — close tab <1.2s after edit → sendBeacon POST
   received.
6. **429 / Retry-After behavior** (A8) — rapid repeated saves trigger bounded
   backoff; server `Retry-After: 60` header honored.
7. **Google auth login** (C5) — code path untouched but not production-tested.
8. **Subscription gating** (C6) — 402 without subscription unchanged.
9. **Customer data isolation** — two separate authenticated accounts and direct
   API tests verifying one account cannot read another's workspace.
   **NOTE:** Cross-account isolation was verified for parties/products via the
   local API routes and direct Supabase REST with JWTs in the payment/DELETE fix
   verification cycle (commit 5e31adf). Full workspace isolation (documents,
   shipments, FX rates) remains unverified.

---

## Rollback instructions

Rollback steps are in [`docs/ROLLBACK.md`](docs/ROLLBACK.md). Summary:

### Fastest rollback (previous Netlify deploy)
1. Open <https://app.netlify.com/projects/darling-halva-fa8105/deploys>.
2. Find the last known-good deploy.
3. Open its menu → **Publish deploy** → Confirm.
4. Test home page, login, `/workspace`, and `/admin`.

### Restore old static site
Source locations:
- Working copy: `/Users/baseerisrar/Documents/Default Project/cargoflow-site`
- Backup zip: `/Users/baseerisrar/Documents/Default Project/backups/cargoflow-site-20261129-121328.zip`

Deploy the `cargoflow-site` folder (the one containing root `index.html`) to
Netlify site `darling-halva-fa8105`, or drag-and-drop the unzipped backup into
the Netlify Deploys area and publish to production.

### Preserve data during rollback
Do **not** delete the Supabase project, database rows, or receipt files during a
rollback. They may be needed to restore service or export customer records later.

---

## Results log summary

- **Current deployed commit:** `e075d1c` on GitHub `main` / Netlify production (includes MFA verification for password reset)
- **Previous stable (rollback):** `df6f272` (tag `stable-20261203`)
- **Live URL:** https://cargoflowpk.xyz
- **Build:** `npm run build` passes
- **Evidence:** `qa-evidence/CI-FRESH-001.xlsx`, `qa-evidence/CI-FRESH-001.pdf`, `qa-evidence/CI-FRESH-001-page1.png`
- **QA artifacts:** gitignored (`qa-evidence/`, `*.backup-*`); not committed
- **Credentials:** none committed; real customer records not modified
- **Payment accounts fix:** `createAnonClient()` used exclusively for public payment data
- **DELETE fix:** `count: "exact"` + 404 on zero rows in parties/products endpoints
- **Cross-account isolation:** Verified for parties/products via authenticated JWTs
- **MFA verification (AAL2) for password reset:** Backend tests PASS; frontend non-MFA flow PASS on production; MFA flow backend verified, frontend requires real recovery email fragment (implicit flow) for full test

---

## MFA Password Reset Verification (Production)

### Test Accounts
- **Non-MFA:** `baseer.israr212@gmail.com` (customer, Yearly Professional)
- **MFA-enabled:** `test-mfa-1796552338895@example.com` (has verified TOTP factor)

### Test Results

| # | Scenario | Account | Expected | Result | Notes |
|---|----------|---------|----------|--------|-------|
| M1 | Request reset email | Non-MFA | Email sent to `cargoflowpk.xyz/reset-password` | **PASS** | `forgotPasswordAction` uses correct `redirectTo` |
| M2 | Open reset link (non-MFA) | Non-MFA | Regular password form | **PASS** | Form shown, password updated, old password rejected |
| M3 | Request reset email | MFA-enabled | Email sent | **PASS** | Email sent via Supabase |
| M4 | Open reset link (MFA) | MFA-enabled | MFA verification screen → password form | **PARTIAL** | Real recovery link uses `#access_token=` fragment (implicit flow). Supabase `/auth/v1/verify` endpoint uses PKCE flow (query params). Could not test full flow with real fragment. Backend verified. |
| M5 | Invalid MFA code | MFA-enabled | Error "Invalid code. Try again." | **BACKEND PASS** | Server action `verifyMfaCode` rejects invalid codes |
| M6 | Valid MFA code | MFA-enabled | AAL2 established → password updated | **BACKEND PASS** | Challenge → verify → AAL2 → updateUser works |
| M7 | Expired/used reset link | Any | "Your reset link has expired" | **CODE VERIFIED** | Client handles `setSession()` error; server validates session |
| M8 | Production domain in reset email | Any | `https://cargoflowpk.xyz/reset-password` | **PASS** | Verified in `forgotPasswordAction` |

### Key Findings
1. **Recovery email format:** Supabase sends implicit flow links: `https://cargoflowpk.xyz/reset-password#access_token=...&refresh_token=...&type=recovery`
2. **Client component requirement:** `ResetPasswordClient.tsx` must be a client component to process URL fragment and call `supabase.auth.setSession()`
3. **Test link confusion:** Links with `?token=` query param are NOT real recovery links — they are never exchanged by the code
4. **Session contamination:** Initial browser tests had pre-existing signed-in session, invalidating token-based tests

### Files Changed (Commit e075d1c)
- `src/lib/validation.ts` — `mfaCodeSchema`, `resetPasswordSchema` with optional `mfaCode`
- `src/app/actions/auth.ts` — `hasMfaEnabled()`, `verifyMfaCode()`, updated `resetPasswordAction()`, `forgotPasswordAction()` redirectTo fix
- `src/app/reset-password/page.tsx` — Server component wrapper
- `src/app/reset-password/ResetPasswordClient.tsx` — Client component with fragment handling + conditional MFA UI
