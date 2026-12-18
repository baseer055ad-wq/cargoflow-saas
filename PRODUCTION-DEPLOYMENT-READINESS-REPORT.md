# CargoFlow — Production Deployment Readiness Report

**Date:** 2026-12-18  
**Production database project:** `jgbjrbozpcnihujgpvlm` (`https://jgbjrbozpcnihujgpvlm.supabase.co`)  
**Production website:** `https://cargoflowpk.xyz` (Netlify site `3fc00035-aa4f-46fb-ba56-06375a1b4f29`)  
**Status:** **Database READY / deployment NOT YET APPROVED — app deployment is BLOCKED by two pre-deploy gates** (see §1 and §6)

> No database writes, migration reruns, environment changes, credential changes, or website deployments were performed while preparing this report. All production database access was `SELECT`-only via `--read-only`; all Netlify access was read-only API queries.

---

## 1. Executive Readiness Verdict

| Area | Verdict | Evidence |
|---|---|---|
| Production migrations `0004 → 0010` installed | ✅ **PASS** | All seven migrations manually installed by the user; final catalog matches installed state (§2) |
| Corrected `verify_0010` verification | ✅ **PASS — 8/8** | User independently reviewed CSV: 8/8 PASS; fix tested against prod-like clone, staging, and production |
| Final installation checks (`final_installed_readonly.sql`) | ✅ **PASS — 9/9** | Fresh production read-only run 2026-12-18 (§2.2) |
| Baseline row counts vs backup | ✅ **PASS — 17/17 MATCH** | User independently reviewed CSV: 17/17 MATCH |
| **Existing data content hashes vs pre-migration backup** | ✅ **PASS — 26/26 tables, 706/706 rows** | Full-row MD5 per table; all 26 legacy non-empty tables match restored backup exactly (§2.4) |
| Backup integrity | ✅ **PASS — 7/7 checksums OK** | Backup directory `700`, files `600`, outside Git; `shasum -a 256 -c SHA256SUMS.txt` rechecked 2026-12-18 |
| New tables / RLS / functions / policies / triggers / legacy schema | ✅ **PASS** | 13 new tables; 26/26 public tables RLS; 56 functions, 66 policies, 24 triggers; 139/139 legacy columns; 17/17 new RPC signatures; 1 seed row only |
| Production website currently live | ✅ **READY / unchanged** | Old app deploy **`6b15b4834ce2698b4e5919c9`**, commit `0ffe7f03175a3931584e22d28f7861910db85505`, state `ready`, verified via Netlify API 2026-12-18 |
| Rollback deployment target | ✅ **PRESERVED** | Same deploy **`6b15b4834ce2698b4e5919c9`** remains published; atomic rollback command verified against Open API operations (§5) |
| **Exact tested Git commit** | ❌ **NOT AVAILABLE** | No Git commit corresponds to the tested deployment. HEAD `fd2a20f` is from 2026-12-10; 51 tracked files are modified and 78 untracked paths exist at audit time (79 including this new report); staging deploy `6b241a00db56aa92e9f1cbcc` has `commit_ref: null` (§3) |
| **Production Netlify `NEXT_PUBLIC_SITE_URL`** | ⚠️ **ACTION REQUIRED** | Production Netlify env currently sets `https://cargoflow-saas.netlify.app`; `.env.local` sets `http://localhost:3000`; canonical domain is `https://cargoflowpk.xyz` (§4.3) |
| New app production deployment | ⏸ **NOT EXECUTED — awaiting explicit approval** | Deploy gate remains closed; staging deploy remains the tested runtime artifact |

**Bottom line:** The production database is fully migrated, verified, and data-identical to the pre-migration backup at content-hash level. The application is **not yet deployable as a reproducible release** because there is no committed tested commit and production `NEXT_PUBLIC_SITE_URL` needs a decision/correction. Once the code is committed/tagged and the production env value is confirmed/corrected with your approval, the app can be deployed with an atomic rollback to `6b15b4834ce2698b4e5919c9`.

---

## 2. Database Readiness & Final Read-Only Verification

### 2.1 Migration state

All seven production migrations were manually installed by the user in order: `0004 → 0005 → 0006 → 0007 → 0008 → 0009 → 0010`. The installed migration file hashes remain unchanged (verified 2026-12-18):

| Migration | SHA-256 |
|---|---|
| `0004_business_retail.sql` | `68971875d9428fe3546e9851f8924be305ee772e527ebb958c9bd477108caadc` |
| `0005_business_retail_grants_and_repairs.sql` | `72d12bce5d1bd412945da9c39b235dc20c72af0d3905389b137f2d67410a763e` |
| `0006_business_retail_permission_fix.sql` | `b8bd3f11006c9069b66899efedde31f5e3085c481dd1a29db7248783983c86b9` |
| `0007_core_permission_hardening.sql` | `1af2d5dd39fcbe04160041c9e15ff81fc3d9b3f861d4c7f20569a5f0a1f92cbf` |
| `0008_public_access_policy_fix.sql` | `6f323f356dd925257ec4d8dae0155f9ed75e5bc6e76570641199d5c67eaf6fc3` |
| `0009_invoice_edit_atomic_final.sql` | `3cf0793bc77e66174cbb9cf578ee796dbfc9b00a84807109027c8702518df76c` |
| `0010_payment_methods_and_timezone.sql` | `923eb8bd886d87a07bf9823cca35000ff54e793f6f5b33f2b1e038b6cec393c6` |

### 2.2 Final installation checks — 9/9 PASS (production, `--read-only`)

Source: `supabase/preflight/phase2/final_installed_readonly.sql` (checks-only execution; no DDL/DML/SET). Output saved at `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/final-verification/final_checks_prod.out`.

| # | Check | Detail | Result |
|---:|---|---|---|
| 1 | All 13 new tables exist and all 26 public tables have RLS enabled | 13/13 new tables; 26/26 RLS enabled | **PASS** |
| 2 | Public object counts = 56 functions, 66 policies, 24 triggers | 56 functions / 66 policies / 24 triggers | **PASS** |
| 3 | All 17 new 0009/0010 RPC signatures present | 17/17 signatures | **PASS** |
| 4 | 0010 columns + 3 CHECK constraints + verification trigger installed | columns 3/3, checks 3/3, trigger 1/1 | **PASS** |
| 5 | Extension versions match backup manifest | `pg_stat_statements=1.11`, `pgcrypto=1.3`, `plpgsql=1.0`, `supabase_vault=0.3.2`, `uuid-ossp=1.1` | **PASS** |
| 6 | `anon` has table privileges ONLY on `country_prices` + `payment_accounts` (SELECT) | 2 anon table-privilege pairs across all public tables | **PASS** |
| 7 | New tables empty except 0004 `tron_wallet_config` seed row | new-table total rows = 1 (expected 1) | **PASS** |
| 8 | 139 legacy public columns retained (13 legacy tables) | 139/139 legacy columns | **PASS** |
| 9 | Core legacy row counts match backup baseline | `profiles=31`, `products=61`, `country_prices=27`, `payments=1`, `subscriptions=7`, `auth.users=31`, `storage.objects=2` | **PASS** |

### 2.3 Corrected `verify_0010` — 8/8 PASS and baseline comparison — 17/17 MATCH

- `verify_0010_payment_methods_timezone_readonly.sql` (corrected check 6, SHA-256 `b92b479431d2c924cc6bb15c24a0cf5d76b7501fb213bc73288cfe3c0d3ce753`): **8/8 PASS**, independently reviewed by the user from the production CSV.
- The earlier single failure was a verification-query defect (it expected `service_role` to lack EXECUTE on two trigger-only helpers despite production's default function ACL). It was not a client permission exposure; `anon`, `authenticated`, and `PUBLIC` remain blocked. No production ACL changes were made.
- Final baseline comparison result set (legacy counts vs 2026-12-18 backup baseline): **17/17 MATCH**, independently reviewed by the user.

### 2.4 Existing customer data content hashes vs pre-migration backup — 26/26 MATCH

- **Method:** per-table `md5(coalesce(string_agg(x::text, '' order by x::text), ''))` over all columns/rows, comparing production after all migrations with the restored pre-migration backup (`prod_rehearsal`/local backup baseline).
- **Baseline source:** `30_hashes_local_backup.out` (computed from the restored backup), re-verified against the backup artifacts in `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/`.
- **Production source:** `hashes_prod_after_migrations.out` (read-only query, boundary `9f95cfcf326d99e788db1f66cd119643`), comparison saved at `.../final-verification/hash_comparison.out`.
- **Result:** **26/26 tables MATCH, 706/706 rows** — every legacy non-empty table, including all customer, financial, auth, realtime, and storage metadata content.

| Table | Rows | Content MD5 | Status |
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

Backup checksum recheck (2026-12-18): `shasum -a 256 -c SHA256SUMS.txt` → **7/7 OK** (`roles.sql`, `schema.sql`, `extensions.sql`, `data.sql`, two storage object binaries, storage manifest); permissions remain directory `700`, files `600`, outside Git. No staging data was imported; the only rows in new tables are the 0004 `tron_wallet_config` seed row.

---

## 3. Exact Tested Code Identity — **CRITICAL GAP: No Tested Git Commit Exists**

The tested application build is **not tied to any Git commit**. This supersedes the earlier wording in `FINAL-PASS-FAIL-REPORT.md` §14/§15 that described staging deploy `6b241a00db56aa92e9f1cbcc` as a "commit".

| Item | Observed value | Evidence |
|---|---|---|
| Last Git commit (`HEAD`) | **`fd2a20f1eb1b5b4629e7d96f615ac435c863ab46`** (`fd2a20f`) — 2026-12-10 10:52:40 +0500 | `git rev-parse HEAD`; last commit message: staging migration prep |
| Working tree state | **51 modified tracked files + 78 untracked paths at audit time** (79 including this new readiness report); untracked paths include migrations `0005`–`0010`, business helper modules, PaymentModal/SubscriptionGate, tests, preflight SQL, reports, plus build/test/env junk | `git status --porcelain` |
| Tested staging deploy | **Netlify deploy `6b241a00db56aa92e9f1cbcc`** (site `4b8e036d-0be9-4f9e-8fa9-284a59c93f23`), state `ready`, created `2026-12-17T17:21:04.149Z`, published `2026-12-17T17:25:17.777Z` | Read-only Netlify API `getSite` / `listSiteDeploys` |
| Staging deploy Git linkage | **`commit_ref: null`, `branch: null`, `context: deploy-preview`** | Netlify API; built/uploaded locally via `deploy-staging.sh`, not from a commit |
| Source changes after staging deploy publish | 0 files in `src/`, `public/`, `supabase/migrations/`, `package*.json`, `netlify.toml`, `tsconfig.json` modified after `2026-12-17T17:25:18Z` | File mtime scan; supports that current source matches the tested snapshot, but is not a cryptographic Git proof |
| Supplementary working-tree snapshot fingerprint | `5e8b4a15d42a95b9079af30ba7048c3c615b62fb8bcf609c87015b8f11a8c888` (200 files; SHA-256 of sorted path+file-hash manifest across `src/`, `public/`, `netlify/`, `tools/`, config files, `supabase/` excluding `.temp`/`.DS_Store`) | Computed 2026-12-18; **not a Git commit** |
| Tested runtime evidence | Staging live audit **232/232 PASS** on deploy `6b241a00...` (run `2026-12-17T18:01:06Z`); local DB suites 0010 **103/103**, 0009 **531/531**; unit tests 72/72; typecheck/build PASS | `FINAL-PASS-FAIL-REPORT.md` §12; `test-outputs/payment-audit-0010-v2/live-results.json` |

### Why this is a release gate

1. A production deploy needs a reproducible, reviewable **exact commit** (and ideally a tag) so the built artifact, tests, and rollback reference are tied to immutable source. HEAD `fd2a20f` predates the tested application and all migrations `0005`–`0010`.
2. Staging deploy `6b241a00db56aa92e9f1cbcc` is the authoritative tested **artifact**, but Netlify records no commit for it. Deploying the current dirty working tree to production would repeat that non-reproducible pattern and risks shipping accidental untracked files.
3. **Required before production deploy (needs your approval):** create a clean release commit containing only the intended application changes, migrations, and release/test assets — explicitly excluding `.env.staging.clean*`, cookies, `.next*`, `test-outputs`, `staging-e2e-artifacts`, `test-results`, temporary scripts, and `*.backup*` — then tag it (e.g. `prod-2026-12-18`). Either rebuild from that commit and re-verify tests/build, or verify the committed source manifest matches the staging-tested snapshot before promoting. Update this report and §18 with the resulting commit hash and tag. Do **not** use `git add -A` (it would sweep secrets/junk).
4. If you explicitly choose to waive the commit gate, record that waiver and pin the working-tree snapshot fingerprint + new production deploy ID; this is **not recommended**.

---

## 4. Production Environment Configuration

### 4.1 Production Supabase

| Item | Value / Status |
|---|---|
| Project ref / URL | `jgbjrbozpcnihujgpvlm` / `https://jgbjrbozpcnihujgpvlm.supabase.co` |
| PostgreSQL | 17.12 |
| Migrations installed | `0004`–`0010` (all verified; see §2) |
| Extensions | `pg_stat_statements=1.11`, `pgcrypto=1.3`, `plpgsql=1.0`, `supabase_vault=0.3.2`, `uuid-ossp=1.1` |
| Schema summary | 26 public tables (all RLS enabled), 56 public functions, 66 policies, 24 triggers; 13 legacy tables / 139 legacy columns retained |
| Client exposure | `anon` table privileges only on `country_prices` and `payment_accounts` (SELECT); `PUBLIC`/`anon`/`authenticated` denied on private trigger helpers; corrected `verify_0010` 8/8 PASS |
| Migrations/credentials in this task | No migration rerun, no DDL/DML, no password reset, no role drop |

### 4.2 Production Netlify site

| Item | Value / Status |
|---|---|
| Site | `cargoflowpk.xyz` — site ID `3fc00035-aa4f-46fb-ba56-06375a1b4f29`, name `cargoflow-saas` |
| Canonical URL | `https://cargoflowpk.xyz` |
| Current live deployment | **`6b15b4834ce2698b4e5919c9`** (state `ready`, created `2026-12-06T19:16:19.972Z`, published `2026-12-06T19:16:52.109Z`) |
| Current live commit | `0ffe7f03175a3931584e22d28f7861910db85505` (`0ffe7f0`, branch `main`, context `production`) |
| Netlify SSO | `sso_login: false`, `sso_login_context: all` (expected for public production app; staging is SSO-protected) |
| Build settings | Repo `https://github.com/baseer055ad-wq/cargoflow-saas`, build cmd `npm run build`, publish dir `.next`, functions dir `netlify/functions`, Node `22` (from `netlify.toml`), build image `noble`, functions region `us-east-1` |
| Non-Git production deploys | `prevent_non_git_prod_deploys: false` |

### 4.3 Environment variable verification (read-only; values not printed for secrets)

Source of truth checked 2026-12-18: `.env.local` (local production env file, gitignored) and Netlify production site environment for context `production` via read-only `netlify env:list`. Netlify CLI masks secret values, so server-only values were checked for **presence**, not equality; verify those in the Netlify dashboard if exact match is required.

| Variable | `.env.local` | Production Netlify env (context `production`) | Status / action |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://jgbjrbozpcnihujgpvlm.supabase.co` | Same | ✅ PASS — production project only; no staging ref |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Present (46-char publishable key) | Present, **identical to `.env.local`**; distinct from staging key | ✅ PASS (value not printed) |
| `SUPABASE_SERVICE_ROLE_KEY` | Present (41-char secret key) | Present (masked by CLI) | ⚠️ Present in both; exact value cannot be compared via CLI — verify in dashboard before deploy |
| `NEXT_PUBLIC_SITE_URL` | **`http://localhost:3000`** | **`https://cargoflow-saas.netlify.app`** | ❌ **MISMATCH / ACTION REQUIRED** — canonical production domain is `https://cargoflowpk.xyz`. Confirm/update Netlify prod env to `https://cargoflowpk.xyz` before deploy (requires your approval; not changed). Do not build with `.env.local` value: email templates and metadata use `siteUrl()` / `NEXT_PUBLIC_SITE_URL` |
| `EMAIL_FROM` | `noreply@cargoflowpk.xyz` | Present (masked; visible suffix `xyz>`) | ⚠️ Present; confirm formatted value in dashboard |
| `RESEND_API_KEY` | Present (36-char key) | Present (masked) | ⚠️ Present; compare in dashboard if desired |
| `ADMIN_EMAIL` | Present | Present (masked) | ⚠️ Present; value not printed |
| `ADMIN_NOTIFICATION_EMAIL` | Present | Absent | ✅ Harmless — no references in `src/`; confirm if future code expects it |
| `CRON_SECRET` | Present (64 chars) | Present (masked) | ⚠️ Present; compare in dashboard if desired |
| `SETUP_SECRET` | Present (64 chars) | Present (masked) | ⚠️ Present; compare in dashboard if desired |
| `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` | `false` | Absent | ✅ PASS — code enables Google auth only when env is exactly `"true"`; defaults disabled |
| `GEO_OVERRIDE` | Absent | Absent | ✅ PASS — staging-only `PK` not present in production |
| Netlify build env | — | `SECRETS_SCAN_OMIT_PATHS`, `SECRETS_SCAN_OMIT_KEYS`, `NODE_VERSION` from `netlify.toml` | ✅ Consistent with build hardening config |

**Pre-deploy environment gate:** (1) decide and, if approved, update production Netlify `NEXT_PUBLIC_SITE_URL` from `https://cargoflow-saas.netlify.app` to `https://cargoflowpk.xyz`; (2) confirm the masked server-only secrets in the Netlify dashboard match `.env.local`; (3) do not reuse `deploy-staging.sh` for production — it is hardcoded to staging site ID and overrides `NEXT_PUBLIC_SITE_URL` to staging; (4) ensure production build loads production env explicitly and never `.env.local` as-is (its site URL is localhost), nor staging env.

---

## 5. Rollback Deployment

| Item | Value |
|---|---|
| Rollback target (old app) | Netlify site `3fc00035-aa4f-46fb-ba56-06375a1b4f29`, deploy **`6b15b4834ce2698b4e5919c9`** |
| Rollback commit | `0ffe7f03175a3931584e22d28f7861910db85505` (branch `main`, context `production`) |
| Verified state (2026-12-18) | `state: ready`, still the published production deploy; created `2026-12-06T19:16:19.972Z`, published `2026-12-06T19:16:52.109Z` |
| Compatibility with installed schema | Old app has zero references to the additive `0004`–`0010` tables/columns/RPCs/triggers; it remains operational against the migrated database. Database objects are forward-compatible and can remain in place. |
| Rollback command (atomic) | `npx netlify api restoreSiteDeploy --data '{"site_id":"3fc00035-aa4f-46fb-ba56-06375a1b4f29","deploy_id":"6b15b4834ce2698b4e5919c9"}'` |
| Post-rollback verification | Confirm `npx netlify api getSite --data '{"site_id":"3fc00035-aa4f-46fb-ba56-06375a1b4f29"}'` returns `published_deploy.id = 6b15b4834ce2698b4e5919c9` (state `ready`) and spot-check `https://cargoflowpk.xyz` old app behavior |
| Database rollback (last resort only) | Restore from verified backup in `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` using `BACKUP-MANIFEST.md`; backup is password-free for roles and excludes platform-only `supabase_vault` objects locally — never reset passwords/drop roles; requires explicit instruction. Prefer app rollback only. |

> **Correction to earlier report:** `FINAL-PASS-FAIL-REPORT.md` §15.4 listed `promoteSiteDeploy`, which is not a Netlify Open API operation. The verified operation list contains `restoreSiteDeploy` (used by the staging draft promotion script) and `rollbackSiteDeploy`; use the explicit `restoreSiteDeploy` call above with the known-good deploy ID.

Before any future production deployment, record the new production deploy ID and verify it is `ready`; the rollback target above remains unchanged until then.

---

## 6. Pre-Deployment Gates & Go/No-Go Checklist

Deployment remains **NO-GO** until every gate below is closed with explicit user approval:

- [ ] **Gate 1 — Explicit deployment approval.** User approval to deploy the new app to the production Netlify site; no deployment has been triggered or approved yet.
- [ ] **Gate 2 — Exact tested commit created.** Commit the reviewed release tree (not `git add -A`; exclude `.env.staging.clean*`, cookies, build dirs, test artifacts, temporary scripts), tag it, verify commit source fingerprint matches the staging-tested snapshot, and update the report with commit/tag. Rebuild/retest from the commit or verify clean-checkout build.
- [ ] **Gate 3 — Production env corrected/confirmed.** Set or confirm `NEXT_PUBLIC_SITE_URL = https://cargoflowpk.xyz` in Netlify production context; confirm masked service-role/Resend/Admin/cron/setup secrets match `.env.local`; confirm no staging env or `.env.local` localhost value is used in production build. Any env change requires explicit approval.
- [ ] **Gate 4 — Approved production deploy procedure.** Use production site ID `3fc00035-aa4f-46fb-ba56-06375a1b4f29` and production env; do not reuse staging script; build and deploy a private draft first, verify deploy `ready` + assets/functions/edge middleware, then promote atomically; record new deploy ID; keep rollback `6b15b4834ce2698b4e5919c9` ready.
- [ ] **Gate 5 — Post-deploy verification.** Re-run read-only checks (`final_installed_readonly.sql` 9/9; corrected `verify_0010` 8/8), verify static customer data hashes against the baseline (live-traffic tables may legitimately change), verify domain/SSO/auth/email links point to `https://cargoflowpk.xyz`, minimal smoke checks with zero permanent test residue; rollback immediately on failure.

**Stop criteria:** any failed check, unexpected production deploy ID, env mismatch, commit/source mismatch, or user request to halt → do not promote; if already promoted, execute rollback to `6b15b4834ce2698b4e5919c9`.

---

## 7. Evidence & Attestation

| Evidence | Location / result |
|---|---|
| Production final checks (9/9 PASS) | `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/final-verification/final_checks_prod.out` (plus `.err` containing only the CLI target line) |
| Production content hashes (26/26 MATCH) | `.../final-verification/hashes_prod_after_migrations.out`; comparison `.../final-verification/hash_comparison.out` |
| Backup baseline hashes | `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/30_hashes_local_backup.out` |
| Corrected 0010 verification | `.../prod-preflight/phase2-diag/fixed_on_prod.out`, `fixed_on_prod_phase2_check.out`, `fixed_on_staging.out`, `orig_on_prodacl.out`; workspace SQL `supabase/preflight/phase2/verify_0010_payment_methods_timezone_readonly.sql` (SHA-256 `b92b4794…ce753`) |
| Backup artifacts / checksums | `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` — 7/7 SHA-256 OK; dir `700`, files `600`, outside Git |
| Netlify deploy/config evidence | Read-only `getSite` / `listSiteDeploys` / `env:list` queries on 2026-12-18 (site IDs and deploy IDs recorded in §3–§5) |
| Consolidated final report update | `FINAL-PASS-FAIL-REPORT.md` §18 |
| Guardrails attestation | This task used only read-only database queries (`--read-only`) and read-only Netlify API calls; no production DDL/DML, no migration rerun, no env change, no credential reset, no website deploy. |
