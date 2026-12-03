# CargoFlow — Production Fix Verification Plan (local, real-browser, no mocks)

Environment: `npm run build` + `npm start` (production build), test account
`baseer.israr212@gmail.com` (Yearly Professional, PK region). Supabase used for
real persistence. Evidence saved under `verification-evidence/`.

> Gate: no push / no Netlify deploy until the user approves the final report.

## Fix areas under test
1. **Cloud sync rewrite** — `src/workspace-app/assets/app.js`
   (dirty flag + 1.2s debounce, single in-flight save, no-op skip, bounded
   backoff + Retry-After, stale-overwrite guard, status pill, pagehide beacon).
2. **Excel/PDF from saved-documents list** — new PDF / Excel buttons
   (`tableDocs`), existing editor + preview buttons preserved.
3. **PDF pagination** — adaptive signature/stamp box (stays on page unless
   genuinely no room), repeated table headers, page numbers.
4. **Print** — pop-up-blocked fallback via hidden iframe.

## A. Sync correctness (the critical defect)
| # | Scenario | Expected | Evidence |
|---|----------|----------|----------|
| A1 | Open workspace, change nothing, wait 60s | 0 POSTs to /api/workspace (was: loop) | network log |
| A2 | Edit shipment/party, stop | exactly 1 POST ~1.2s later, status → "Saved to cloud" | network log + screenshot |
| A3 | Rapid edits (add lines continuously ~10s) | batched: few POSTs, never parallel; final state correct | network log |
| A4 | Refresh after A3 | all edits retained | screenshot |
| A5 | Logout → login → open each test doc (1/5/15/30 lines) | exact field retention, no reverted/empty lines | per-doc screenshot |
| A6 | Second save with no changes | no new POST (dirty-check skip) | network log |
| A7 | Edit during in-flight save | queued follow-up POST; final state = newest | network log |
| A8 | 429 path (throttle: rapid repeated saves) | backoff with Retry-After honored, no data loss, status shows retry | network log + status pill |
| A9 | Offline (browser offline) → edit → status "Offline — changes kept on this device" → back online | queued save fires once; refresh keeps data | screenshots |
| A10 | Pagehide with pending change (close tab <1.2s after edit) | sendBeacon POST received; data present after re-login | server log |

## B. Documents & exports (1 / 5 / 15 / 30 lines each)
Create doc → Save → refresh → logout/login → reopen → verify exact field
retention (descriptions, HS, qty, unit, unit price, weights, totals, parties,
currency) → then export tests:
- B1 Save as Excel from **editor** → valid .xlsx opens (verify zip + sheet XML)
- B2 Save as Excel from **documents list** (new button)
- B3 Save as Excel from **preview**
- B4 Save as PDF from editor / list / preview → page counts sane, signature box
  on page 1 when space allows; repeated headers on later pages; page numbers
  correct; no cut/overlapping text
- B5 Print from list + preview (pop-ups allowed)
- B6 Print with pop-ups BLOCKED → iframe fallback prints
- B7 GD document: single unified "Goods Declaration" worksheet (GD1/GD2 are not
  separate features — confirm report states this)
- B8 Calculations: line totals, totals block, money formatting per currency

## C. Security / isolation / pricing (regression)
- C1 Two accounts cannot read each other's workspace (API GET with foreign
  cookie → only own data)
- C2 Parties/products save + duplicate detection still work
- C3 Admin dashboard + payment approval flow untouched (code review only —
  do not modify real customer records)
- C4 Regional pricing unchanged (`src/lib/pricing.ts` untouched — confirm diff)
- C5 Google auth login still works (code path untouched — confirm diff)
- C6 Subscription gating on /api/workspace (402 without subscription) unchanged

## D. Build & regression
- D1 `npm run build` passes (production)
- D2 `git diff` limited to intended files
- D3 Test-hook is inert in production (`__CF_TEST_HOOK__===null` gate only)

## Results log
(To be filled during execution — every row PASS/FAIL with evidence path.)
