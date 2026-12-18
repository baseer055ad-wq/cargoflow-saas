# CargoFlow — Consolidated Production Release Readiness Report (GO/NO-GO)

**Date:** 2026-12-19 (PKT)
**Production database project:** `jgbjrbozpcnihujgpvlm` (`https://jgbjrbozpcnihujgpvlm.supabase.co`)
**Production website:** `https://cargoflowpk.xyz` (Netlify site `3fc00035-aa4f-46fb-ba56-06375a1b4f29`)
**Release commit:** **`a0d42ef793cb0f4c522b57396ca3a4833e17cca5`**
**Release tag:** **`prod-2026-12-19`** (annotated, points to the release commit)
**Production rollback deploy (preserved):** **`6b15b4834ce2698b4e5919c9`** (commit `0ffe7f03175a3931584e22d28f7861910db85505`)

## 0. FINAL VERDICT

| Decision | Verdict |
|---|---|
| **Release candidate (code + DB + build)** | ✅ **GO** — committed, tagged, source-identical to the staging-tested build, typecheck/unit/DB/live audit pass, exact-commit production build clean (§4.4) |
| **Production deployment** | ⛔ **NO-GO (gated)** — all preparation gates are CLOSED (§10); the only remaining blocker is **explicit approval to publish** |

> **Status update (2026-12-19, final preparation):** the authorized `NEXT_PUBLIC_SITE_URL` correction **was applied** to the production Netlify environment (§6) and verified. Supabase Auth URL configuration was verified read-only (§5.1). All server secrets verified present/masked (§6.1). A clean production build was made from the **exact release commit** in an isolated tree with production-only env and passed the final artifact security scan (§4.4). A protected draft deploy was **not** possible on the current plan (Credit-based Personal — password protection unavailable; preview-only protection requires Enterprise), so per instruction the draft upload was **skipped** (§10). No production DB write, migration rerun, credential change, or publish occurred. The release commit/tag remain local only (not pushed).

---

## 1. Release Commit & Tag

| Item | Value |
|---|---|
| Release commit | **`a0d42ef793cb0f4c522b57396ca3a4833e17cca5`** (`release: production candidate — business/retail module + migrations 0004–0010`) |
| Release tag | **`prod-2026-12-19`** (annotated) → `a0d42ef793cb0f4c522b57396ca3a4833e17cca5` |
| Parent | `fd2a20f1eb1b5b4629e7d96f615ac435c863ab46` (history preserved; no rewrite, no lost work) |
| Branch | `main` |
| Commit scope | 109 files changed: 58 added, 49 modified, 2 deleted (untracked build artifacts); +25,197 / −3,159 lines |
| Author | Baseer Israr `<baseerisrar@Baseers-MacBook-Air.local>` (repo-local identity set; no global Git config change) |
| Push state | **Not pushed** (`origin` untouched) |

### 1.1 Included in the release commit

- **Application source:** all modified `src/**` plus new required modules — `src/lib/business/{access,currency,dates,fonts,invoice-excel-reports,payment-methods,receipt-pdf}.ts`, `src/components/{PaymentModal,SubscriptionGate}.tsx`, `src/app/account/business/receipts/[id]/page.tsx`, unit tests `src/lib/business/__tests__/*`.
- **Required assets:** `public/fonts/{NotoSans-Regular,NotoSans-Bold,NotoSansArabic-Regular,NotoSansArabic-Bold,NotoNastaliqUrdu-Regular}.ttf` (embedded by PDF generation).
- **Migrations:** `supabase/migrations/0004`–`0010` (0004 updated; 0005–0010 added) with exact installed SHA-256 hashes (§3.1).
- **Verification/test harness:** `supabase/preflight/**`, `supabase/tests/0009/**`, `supabase/tests/0010/**`.
- **Deploy/security tooling:** `tools/scan-before-upload/**`, `scan-build-artifacts.js`, `deploy-staging.sh`, `netlify.toml`, `package.json`, `package-lock.json`, `tsconfig.json`, `next-env.d.ts`, `.gitignore`, `apply-staging-migrations.js`.
- **Reports:** `FINAL-PASS-FAIL-REPORT.md`, `PRODUCTION-PHASE2-INSTALL-INSTRUCTIONS.md`, this report.

### 1.2 Excluded (kept on disk, never committed)

- **Environment/credentials:** `.env.staging.clean`, `.env.staging.clean2` (and `.env.local`, `.env.staging` remain gitignored); `cookies.txt`.
- **Staging test scripts with hardcoded staging test-account passwords:** `phase1-security-tests.js`, `phase2-business-retail-tests.js`, `phase3-payment-subscription-tests.js`, `phase4-cargoflow-regression-tests.js`; also `set-staging-test-passwords.js`, `create-test-accounts.js`.
- **Temporary/one-off scripts:** `apply-0005-grants.js`, `apply-0006-permission-fix.js`, `apply-0007-core-hardening.js`, `apply-0008-policy-fix.js`, `apply-migration-0007.js`, `apply-staging-migrations.js.backup`, `check-*.js`, `tmp-*.mjs`, root `test-*.ts/.js/.mjs`, `validate-0004-dry-run.js`, `verify-0007-matrix.js`, `verify-staging-redacted.js`, `test_write.txt`.
- **Test/build artifacts:** `test-outputs/`, `staging-e2e-artifacts/`, `test-results/`, `STAGING-E2E-RESULTS.json`, `.next*` (all build dirs), `supabase/.temp/**`.
- **Untracked build artifacts removed from index (files kept locally):** `tsconfig.tsbuildinfo`, `supabase/.temp/cli-latest`.

`.gitignore` was hardened to exclude `.next*/`, `.env.staging*`/`.env.production*`, `cookies.txt`, `test-outputs/`, `staging-e2e-artifacts/`, `test-results/`, `*.tsbuildinfo`, `supabase/.temp/`, `supabase/.branches/`.

### 1.3 Secret scan

- Secret-pattern scan over all staged file contents: **0 real secrets**.
- Only 2 placeholder matches, both safe: local disposable test DB string `postgresql://test:test@localhost:55432/...` in report docs, and the template `${dbPassword}` (not a literal) in `apply-staging-migrations.js`.
- No `.env*` (except `.env.example`), cookies, customer data, or keys are staged (`git diff --cached --name-only` verified).

---

## 2. Source Equivalence with the Staging-Tested Build

| Item | Result |
|---|---|
| Staging-tested runtime artifact | Netlify deploy **`6b241a00db56aa92e9f1cbcc`** (site `4b8e036d-0be9-4f9e-8fa9-284a59c93f23`, `commit_ref: null`, `branch: null`); live payment audit **232/232 PASS** |
| Staging-tested source snapshot | SHA-256 **`5e8b4a15d42a95b9079af30ba7048c3c615b62fb8bcf609c87015b8f11a8c888`** (200 files: `src/`, `public/`, `netlify/`, `tools/`, config, `supabase/` incl. migrations; excludes `supabase/.temp`, `.DS_Store`; includes one `*.backup-*` file) |
| Release commit normalized snapshot | SHA-256 **`40511b5ad58488d9dd343a444a736cc5bc52294f762e103d8b2764c4286e15cc`** (199 files, `*.backup-*` excluded from both trees) |
| Delta between tested tree and commit | **Only** `src/workspace-app/assets/app.js.backup-20261203-014207` (a backup file, excluded from commit and never imported by the build) |
| Equivalence check | Working-tree normalized snapshot (199 files) **= commit archive snapshot (199 files)**, identical hash `40511b5a…` → **MATCH** |
| Conclusion | ✅ **Exact equivalence established**; no staging rebuild/redeploy of the commit was required. (Staging deploy `6b241a00db56aa92e9f1cbcc` remains the tested runtime artifact.) |

---

## 3. Database Verification (accepted, read-only)

### 3.1 Production migrations installed (hashes unchanged)

| Migration | SHA-256 |
|---|---|
| `0004_business_retail.sql` | `68971875d9428fe3546e9851f8924be305ee772e527ebb958c9bd477108caadc` |
| `0005_business_retail_grants_and_repairs.sql` | `72d12bce5d1bd412945da9c39b235dc20c72af0d3905389b137f2d67410a763e` |
| `0006_business_retail_permission_fix.sql` | `b8bd3f11006c9069b66899efedde31f5e3085c481dd1a29db7248783983c86b9` |
| `0007_core_permission_hardening.sql` | `1af2d5dd39fcbe04160041c9e15ff81fc3d9b3f861d4c7f20569a5f0a1f92cbf` |
| `0008_public_access_policy_fix.sql` | `6f323f356dd925257ec4d8dae0155f9ed75e5bc6e76570641199d5c67eaf6fc3` |
| `0009_invoice_edit_atomic_final.sql` | `3cf0793bc77e66174cbb9cf578ee796dbfc9b00a84807109027c8702518df76c` |
| `0010_payment_methods_and_timezone.sql` | `923eb8bd886d87a07bf9823cca35000ff54e793f6f5b33f2b1e038b6cec393c6` |

### 3.2 Accepted production verification results

| Check | Result |
|---|---|
| Final installation checks (`final_installed_readonly.sql`, checks-only, `--read-only`) | **9/9 PASS** (13 new tables; 26/26 public tables RLS; 56 functions / 66 policies / 24 triggers; 17/17 new RPC signatures; 0010 columns 3/3, CHECK 3/3, trigger 1/1; extensions match backup; anon privileges only on `country_prices` + `payment_accounts`; new tables empty except 0004 `tron_wallet_config` seed row; 139/139 legacy columns; core baseline counts) |
| Corrected `verify_0010` (user-reviewed) | **8/8 PASS** (SHA-256 `b92b479431d2c924cc6bb15c24a0cf5d76b7501fb213bc73288cfe3c0d3ce753`; earlier check-6 failure was a verification-query bug, not a security issue) |
| Baseline row counts vs backup (user-reviewed) | **17/17 MATCH** |
| Full-row content hashes vs pre-migration backup | **26/26 tables MATCH — 706/706 rows** |
| Backup checksum/permissions | **7/7 SHA-256 OK**; dir `700`, files `600`; backup outside Git at `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` |
| Production writes during release prep | **None** (SELECT-only; migrations not rerun) |

No database work remains for release; the production DB is **READY**.

---

## 4. Test & Build Verification

### 4.1 Tests re-run for the release candidate (2026-12-19)

| Suite | Result |
|---|---|
| `npm run typecheck` (`tsc --noEmit`) | ✅ PASS (0 errors) |
| `npm test` (Vitest: `dates`, `payment-methods`, `pdf-layout`, `utils`, `validation`) | ✅ **72/72 PASS** (5 files) |

### 4.2 Accepted prior verification (same source, exact equivalence established)

| Coverage | Evidence | Result |
|---|---|---|
| Seven payment methods, invoice/receipt calculations, PDF/Excel exports, reports, workspace timezone, notes privacy, verification, receipts | `test-outputs/payment-audit-0010-v2/live-results.json` (staging live audit on deploy `6b241a00…`, run `2026-12-17T18:01:06Z`) | ✅ **232/232 PASS** (byMethod: debit/credit card, bank transfer, Easypaisa, JazzCash, Tron, Other, Cash) |
| Migration 0010 SQL suite | `supabase/tests/0010/results.json` | ✅ **103/103 PASS** |
| Migration 0009 suite (atomic edit, RLS, auth, subscriptions, admin, account isolation) | `supabase/tests/0009/results.json` | ✅ **531/531 PASS** |
| Browser E2E (older run, staging SSO blocked 4 checks) | `STAGING-E2E-RESULTS.json` | 120 PASS / 0 FAIL / 4 BLOCKED (SSO-protected) |
| Original import/export tools, authentication, subscriptions, admin access, account isolation | Covered by 531/531 + 103/103 SQL suites and 232/232 live audit listed above | ✅ PASS |

A full local staging rebuild was **not** required because the commit's deployable source is byte-identical to the staging-tested source (§2).

### 4.3 Production build from the release commit

**Command (production-specific public env; `NODE_ENV=production` set by `next build`):**

```bash
# Production Supabase URL/anon key loaded from .env.local; site URL overridden for production:
rm -rf .next
NEXT_PUBLIC_SITE_URL="https://cargoflowpk.xyz" NEXT_PUBLIC_GOOGLE_AUTH_ENABLED="false" npm run build
```

| Check | Result |
|---|---|
| `next build` | ✅ **Compiled successfully in 47s**; 30/30 static pages generated; Next Proxy middleware built; all business/API/auth/account/admin routes present |
| Inlined `NEXT_PUBLIC_SITE_URL` | ✅ `https://cargoflowpk.xyz` present in runtime bundles; `http://localhost:3000` **absent from runtime** |
| Production Supabase project ref | ✅ `jgbjrbozpcnihujgpvlm` present in runtime bundles (expected) |
| Staging project ref `nbimswrapaapstgawkrs` | ✅ **0 occurrences** (runtime and all files) |
| Staging site URL `https://cargoflow-staging.netlify.app` | ✅ **0 occurrences** |
| Production secrets (`SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `CRON_SECRET`, `SETUP_SECRET`) | ✅ **0 occurrences** in all build artifacts |
| Staging secrets (all 13 non-public/sensitive values ≥ 8 chars) | ✅ **0 occurrences** in runtime bundles (and 0 in all files except source-map code-literal fallback, see note) |
| Scan coverage | 1,120 runtime files / 1,537 total files (~144 MB) |

**Notes (not defects):**
- `http://localhost:3000` appears in 10 server `.js.map` source maps only as the source-code fallback literal (`src/lib/utils.ts`, `src/app/actions/auth.ts`), not as an inlined env value and not in runtime JS. Browser source maps are not enabled (`productionBrowserSourceMaps` default false).
- `GEO_OVERRIDE=PK` (staging) is a 2-character value; the exact-match scanner ignored values < 8 chars (substring false positives).
- `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` was explicitly `false`; code enables Google auth only when the value is exactly `"true"`.

### 4.4 Final production build from the EXACT release commit (isolated tree, 2026-12-19)

To eliminate any working-tree influence, the release tag `prod-2026-12-19` (`a0d42ef…`) was extracted with `git archive` into an isolated directory containing **no `.env*` files** (only `.env.example`, which Next.js never loads), dependencies installed with `npm ci` (exact lockfile), and built with **production-only public environment variables** (`NEXT_PUBLIC_SITE_URL=https://cargoflowpk.xyz`, production Supabase URL/anon key from the Netlify production env, `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=false`). **No server secrets were provided at all**, proving the build needs none and none can be inlined.

| Check | Result |
|---|---|
| Build | ✅ Compiled successfully in 26.2s; 30/30 static pages; all routes present |
| Repo scanner `scan-build-artifacts.js` (secrets from `.env.local` + `.env.staging`, `EXPECT_STAGING_REF=0`) | ✅ **PASS (exit 0)** — no secret values, no staging values, no dev/cache residue in 1,534 files |
| Staging project ref `nbimswrapaapstgawkrs` (runtime) | ✅ **0 occurrences** |
| Staging site URL `cargoflow-staging.netlify.app` (runtime) | ✅ **0 occurrences** |
| `http://localhost:3000` (runtime, non-`.map`) | ✅ **0 occurrences** (only 10 server `.js.map` source maps contain the code fallback literal; not runtime, not shipped to browsers) |
| Production secrets (`SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `CRON_SECRET`, `SETUP_SECRET`) — prod **and** staging values | ✅ **0 occurrences** (runtime and all files) |
| Production site URL / project ref present | ✅ 12 / 16 runtime files (expected — public values) |
| Pruned before scan | `.next/diagnostics` (32 KB turbopack build metadata: `build-diagnostics.json`, `framework.json`, `route-bundle-stats.json`) — never packaged/published by the Netlify Next.js plugin; mirrors the pre-upload prune in the deploy tooling |
| `ADMIN_EMAIL` / `ADMIN_NOTIFICATION_EMAIL` literals | ✅ Reviewed — hardcoded support-contact email in exactly the 4 paths already listed in `netlify.toml` → `SECRETS_SCAN_OMIT_PATHS` (`src/app/support/page.tsx`, `src/app/account/support/page.tsx`, `src/components/MarketingFooter.tsx` (public `mailto:` support contact), `src/components/PaymentForm.tsx`); deliberate, identical in the staging-tested deploy — not a leak |

---

## 5. Canonical URL & Auth Dependencies (must be `https://cargoflowpk.xyz`)

| Dependency | Code location | Behavior / requirement |
|---|---|---|
| Email links / metadata base | `src/lib/utils.ts` `siteUrl()`, used by `src/lib/email-templates.ts`, `src/app/actions/setup.ts`, `src/app/api/security/mfa-enabled/route.ts` | Reads `NEXT_PUBLIC_SITE_URL` (fallback `http://localhost:3000`); **requires `https://cargoflowpk.xyz`** |
| Page metadata / OG URLs | `src/app/layout.tsx` `metadataBase = process.env.NEXT_PUBLIC_SITE_URL \|\| "https://cargoflowpk.xyz"` | Requires `https://cargoflowpk.xyz` |
| Signup / verification / password-reset callbacks | `src/app/actions/auth.ts` `originFromHeaders()` = `origin` header → `NEXT_PUBLIC_SITE_URL` fallback → localhost; builds `${origin}/auth/callback` and `${origin}/reset-password` | Works from the request origin; fallback needs the env fix |
| Auth callback route | `src/app/auth/callback/route.ts` | Redirects relative to `request.url` (host-agnostic) |
| Sitemap | `src/app/sitemap.ts` | Hardcodes `https://cargoflowpk.xyz` ✅ |
| Hardcoded `cargoflow-staging.netlify.app` / `cargoflow-saas.netlify.app` in `src/` | — | None found ✅ |

### 5.1 Supabase Auth configuration — VERIFIED (read-only, 2026-12-19)

Read from the production project (`jgbjrbozpcnihujgpvlm`) via `supabase config pull --remote=jgbjrbozpcnihujgpvlm` (read-only pull into a throwaway directory; no remote change):

| Setting | Production value | Status |
|---|---|---|
| `auth.site_url` | **`https://cargoflowpk.xyz`** | ✅ Already correct — no change needed |
| `auth.additional_redirect_urls` | `https://cargoflowpk.xyz/**`, plus `https://cargoflow-saas.netlify.app/**`, `https://cargoflow-saas.netlify.app/auth/callback`, `http://localhost:3000/**`, `http://localhost:3000/auth/callback` | ✅ `https://cargoflowpk.xyz/**` covers `/auth/callback` and `/reset-password` — no change needed |
| Email confirmations / MFA (TOTP enroll+verify) | enabled | ✅ |

- **Required changes: none.** The wildcard `https://cargoflowpk.xyz/**` allowlists both the auth callback and the password-reset redirect.
- Optional hardening (NOT applied, non-blocking): the two stale `https://cargoflow-saas.netlify.app/**` entries and the `localhost:3000` entries could be removed from the production allowlist later; the staging domain is **not** allowlisted on production (correct).


---

## 6. Netlify Production Environment — CORRECTION APPLIED & SECRETS VERIFIED (2026-12-19)

### 6.1 `NEXT_PUBLIC_SITE_URL` correction — ✅ APPLIED (authorized) and verified

The authorized correction was applied with `npx netlify env:set NEXT_PUBLIC_SITE_URL "https://cargoflowpk.xyz" --context production --site 3fc00035-aa4f-46fb-ba56-06375a1b4f29`, then re-read with `env:list --context production --json`:

| Variable | Before | After (verified) |
|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | `https://cargoflow-saas.netlify.app` | **`https://cargoflowpk.xyz`** ✅ |

- **Only** `NEXT_PUBLIC_SITE_URL` changed (full before/after key-by-key diff: no other key modified).
- Takes effect on the next build/deploy; the currently published deploy is unaffected (verified unchanged, §7).

### 6.2 Server secrets & config — ✅ VERIFIED (values never displayed)

| Variable | Present | Masked by CLI | Verification (no values exposed) |
|---|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | ✅ | masked suffix matches `.env.local` value (4-char suffix compare) |
| `RESEND_API_KEY` | ✅ | ✅ | suffix match |
| `CRON_SECRET` | ✅ | ✅ | suffix match |
| `SETUP_SECRET` | ✅ | ✅ | suffix match |
| `ADMIN_EMAIL` | ✅ | ✅ | suffix match |
| `EMAIL_FROM` | ✅ | ✅ | masked suffix `…xyz>` consistent with the display-name sender format (`Name <noreply@cargoflowpk.xyz>`); `.env.local` holds the bare address — same domain, format-only difference |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://jgbjrbozpcnihujgpvlm.supabase.co` | — | exact match with `.env.local` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | present (publishable) | — | exact match with `.env.local` |
| `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` / `GEO_OVERRIDE` | absent | — | ✅ correct (Google auth disabled; no staging geo override) |
| Build/scan vars (`NODE_VERSION`, `SECRETS_SCAN_OMIT_PATHS`, `SECRETS_SCAN_OMIT_KEYS`) | present | — | unchanged |

> Note: CLI masking shows only the last 4 characters, so suffix comparison is the strongest value check possible without the dashboard. If 100% certainty is wanted, compare `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `CRON_SECRET`, `SETUP_SECRET` against `.env.local` in the Netlify dashboard (manual, optional).


---

## 7. Rollback Deployment (preserved)

| Item | Value |
|---|---|
| Rollback deploy | **`6b15b4834ce2698b4e5919c9`** (site `3fc00035-aa4f-46fb-ba56-06375a1b4f29`) |
| Rollback commit | `0ffe7f03175a3931584e22d28f7861910db85505` (`main`, context `production`) |
| Verified state | `ready`, still published as of last read-only check (2026-12-18); old app has zero references to the additive `0004`–`0010` schema, so it remains compatible |
| Atomic rollback command | `npx netlify api restoreSiteDeploy --data '{"site_id":"3fc00035-aa4f-46fb-ba56-06375a1b4f29","deploy_id":"6b15b4834ce2698b4e5919c9"}'` |
| Post-rollback verify | `getSite` shows `published_deploy.id = 6b15b4834ce2698b4e5919c9` (`ready`); spot-check `https://cargoflowpk.xyz` |
| DB rollback (last resort) | Restore from verified backup `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` using `BACKUP-MANIFEST.md`; only on explicit instruction; never reset passwords/drop roles |

---

## 8. Production Deployment Plan (after approval)

> **Plan revision (2026-12-19):** the pre-publish private draft (steps 4–5 of the original plan) is **not possible with protection** on the current Credit-based Personal plan — any uploaded draft deploy is publicly reachable at its preview URL (§10). Two approved publish paths:

### 8.A Recommended path — direct publish with immediate verification + atomic rollback

1. ~~Apply env correction~~ **DONE** (§6.1). Supabase Auth config verified (§5.1). Secrets verified (§6.2).
2. **Confirm release identity:** build from tag `prod-2026-12-19` (`a0d42ef…`) — already proven in the isolated exact-commit build (§4.4); reuse the same procedure.
3. **Fresh production build** with production-only env + final artifact scan (procedure proven, §4.4).
4. **Publish on explicit approval:**
   ```bash
   npx netlify deploy --build --site 3fc00035-aa4f-46fb-ba56-06375a1b4f29 \
     --context production --skip-functions-cache --prod \
     --message "Production release prod-2026-12-19 (a0d42ef)"
   ```
5. **Immediately verify** (§8.1). **Abort/rollback criteria:** any failed check → run the rollback command in §7 at once (atomic, seconds).
6. **Record** the new production deploy ID; keep `6b15b4834ce2698b4e5919c9` as rollback.

### 8.B Alternative path — draft first (only if acceptable risk or plan upgraded)

If a Netlify draft (unprotected, unguessable preview URL) is acceptable, or the plan is upgraded to enable protection:
```bash
npx netlify deploy --build --site 3fc00035-aa4f-46fb-ba56-06375a1b4f29 \
  --context production --skip-functions-cache \
  --message "Production release prod-2026-12-19 (draft)"
```
then verify the draft and promote atomically:
```bash
npx netlify api restoreSiteDeploy --data '{"site_id":"3fc00035-aa4f-46fb-ba56-06375a1b4f29","deploy_id":"<NEW_DEPLOY_ID>"}'
```

### 8.1 Post-deployment verification plan

- `getSite` → `published_deploy.id = <NEW_DEPLOY_ID>`, state `ready`.
- Read-only DB re-checks (do not rerun migrations): `final_installed_readonly.sql` (9/9) and `verify_0010` (8/8).
- Static-data content hashes vs `30_hashes_local_backup.out` for non-live tables; expected live-traffic changes acceptable only in active tables, with no unexplained diffs.
- Domain/URL checks: `https://cargoflowpk.xyz` loads; HTML/canonical/OG URLs point to `https://cargoflowpk.xyz`; no `localhost`/`cargoflow-staging`/`cargoflow-saas.netlify.app` in served HTML.
- Auth checks: login/register/forgot-password redirect URLs use `https://cargoflowpk.xyz`; callback route works; no SSO block on production.
- Smoke checks (zero permanent test residue): business dashboard/invoices/receipts/payments/reports rendering, PDF/Excel download headers, admin access control, account isolation, subscription gating.
- Email checks (if triggered): `EMAIL_FROM=noreply@cargoflowpk.xyz`, links use `https://cargoflowpk.xyz`.
- Rollback readiness confirmed (`6b15b4834ce2698b4e5919c9` still available).

---

## 9. GO / NO-GO Gate Matrix

| Gate | Status | Notes |
|---|---|---|
| Database migrations installed + verified | ✅ CLOSED | 9/9, 8/8, 17/17, 26/26; backup 7/7 |
| Release commit + tag created (clean, secret-scanned) | ✅ CLOSED | `a0d42ef…`, tag `prod-2026-12-19` |
| Exact source equivalence with staging-tested build | ✅ CLOSED | normalized snapshot match; only excluded backup file differed |
| Typecheck + unit tests | ✅ CLOSED | 72/72 |
| Regression coverage (DB suites + live audit) | ✅ CLOSED | 531/531, 103/103, 232/232 |
| Netlify `NEXT_PUBLIC_SITE_URL` corrected to `https://cargoflowpk.xyz` | ✅ CLOSED | Applied + verified 2026-12-19 (§6.1); only that key changed |
| Supabase Auth Site URL + redirect allowlist | ✅ CLOSED | `site_url` already `https://cargoflowpk.xyz`; `https://cargoflowpk.xyz/**` covers callback + reset (§5.1) |
| Server secrets present & configured | ✅ CLOSED | All present, masked, suffix-matched vs `.env.local` (§6.2) |
| Exact-commit production build + final artifact scan | ✅ CLOSED | Isolated `git archive` build, no server secrets provided, scanner PASS (§4.4) |
| Rollback deployment preserved | ✅ CLOSED | `6b15b4834ce2698b4e5919c9` (`ready`, still published; public site HTTP 200) |
| Protected pre-publish draft deploy | ⚠️ **NOT POSSIBLE** | Credit-based Personal plan — password protection unavailable; preview-only protection is Enterprise-only; draft upload skipped per instruction (§10) |
| **Explicit approval to publish to production** | ⛔ **OPEN** | The only remaining blocker |

**Blockers to production deployment (only this remains):**
1. **Explicit approval to publish** (§8.A recommended).

**No code, database, environment, secret, or rollback blockers remain.**

---

## 10. Protected Draft Deploy — Investigation Result & Safest Alternative (2026-12-19)

**Requirement:** a *protected, unpublished* draft deployment, with upload skipped if protection cannot be guaranteed.

**Investigation (read-only):**

| Evidence | Value | Source |
|---|---|---|
| Site password protection | `has_password = false` | `getSite` |
| Site SSO / team-login protection | `sso_login = false` | `getSite` |
| Netlify plan | `nf_team_dev`, account type **`credit-personal`** (Credit-based **Personal**) | `getSite`, `getAccount` |
| Plan capability per Netlify docs | Password protection **not available** on Credit-based Free/Personal; "protect only non-production deploys" is **Enterprise-only** | docs.netlify.com password-protection page |

**Conclusion:** On this plan it is **impossible** to protect a draft deploy without also password-protecting (or making private) the **entire site — including the live public production website**, which was prohibited. An unprotected draft would be publicly reachable by anyone with its preview URL (running against the production database). Protection therefore **cannot be guaranteed**, and per instruction **the draft upload was skipped — no draft deploy was created and nothing was uploaded**.

**Safest alternatives (no purchase, no public-access change):**
1. **Recommended (§8.A):** publish directly on explicit approval, with immediate post-deploy verification (§8.1) and atomic rollback to `6b15b4834ce2698b4e5919c9` if anything fails. The pre-publish risk is already strongly mitigated: the exact-commit build passed the full artifact security scan, the source is byte-identical to the staging deploy that passed the 232/232 live audit, and rollback is one command.
2. **Optional zero-upload smoke test:** serve the exact-commit production build locally bound to `127.0.0.1` (`next start`) and check public pages only (no auth actions, no writes) — nothing is uploaded, nothing is publicly reachable.
3. **If a protected Netlify preview is ever wanted:** upgrade the plan (Pro for site-wide password protection, Enterprise for preview-only protection) — explicitly *not* done here.

