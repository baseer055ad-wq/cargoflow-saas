# Production Phase 2 — Exact Manual Migration Installation Instructions

> **STATUS UPDATE 2026-12-18 (supersedes header below):** The user manually installed all seven migrations `0004 → 0010`. Final production read-only verification is **PASS** — final installation checks **9/9**, corrected `verify_0010` **8/8**, baseline counts **17/17 MATCH**, and full-row content hashes **26/26 MATCH** (706 legacy rows) against the backup. New app is **NOT deployed**; production still serves rollback deploy `6b15b4834ce2698b4e5919c9`. The new-app deploy remains a separate approval gate and also requires an exact tested Git commit plus resolution of the `NEXT_PUBLIC_SITE_URL` production env mismatch — see `PRODUCTION-DEPLOYMENT-READINESS-REPORT.md` and `FINAL-PASS-FAIL-REPORT.md` §18. Sections below are retained as the historical runbook prepared before installation.

**Status (historical, pre-installation): PREPARED — NOT APPLIED.** Production was pre-migration and untouched.
Prepared: 2026-12-18 (after Phase 1 backup + rehearsal acceptance and a fresh production data check at ~16:02 UTC).
Nothing in this document has been executed against production. Apply only after explicit user approval, manually via the Supabase SQL Editor (or approved CLI equivalent), one migration at a time.

- Production project: `jgbjrbozpcnihujgpvlm` (`https://jgbjrbozpcnihujgpvlm.supabase.co`)
- Production frontend: Netlify site `cargoflowpk.xyz` (`3fc00035-aa4f-46fb-ba56-06375a1b4f29`), currently serving old app commit `0ffe7f0317`
- Rollback deploy (old app): **`6b15b4834ce2698b4e5919c9`** — preserve until the new app is proven in production
- Do **NOT** deploy the new app yet; deploy is a separate later approval after migrations verify
- Do **NOT** import staging data; do **NOT** reset passwords, drop roles, or rotate keys as part of these migrations

---

## 1. Preconditions (all confirmed at preparation time)

| Item | Current status |
|---|---|
| Phase 1 backup + isolated rehearsal | **PASS** (0 FAIL / 0 BLOCKED) — `FINAL-PASS-FAIL-REPORT.md` §16 |
| Backup integrity | **7/7 OK** with `shasum -a 256 -c SHA256SUMS.txt` |
| Backup security | Directory `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18` is `700`; files are `600`; outside Git |
| Production drift since backup | **None** at ~16:02 UTC 2026-12-18: all 26 non-empty tables (706 rows) matched restored backup DB; all 27 empty tables still 0 rows (53/53 tables accounted) |
| Backup refresh before migration | **Not needed** |
| Production pre-migration counts | 13 public tables (all RLS enabled), 19 public functions, 23 public policies, 9 schemas, 16 non-system roles, extensions `pg_stat_statements=1.11`, `pgcrypto=1.3`, `plpgsql=1.0`, `supabase_vault=0.3.2`, `uuid-ossp=1.1` |
| SQL Editor / CLI access | Manual user action required; assistant does not apply production migrations |

### 1.1 Verify the backup and checksums before starting

```bash
cd /Users/baseerisrar/cargoflow-prod-backups/2026-12-18
ls -la
shasum -a 256 -c SHA256SUMS.txt
```

Expected: the directory and files are owner-only (`drwx------` / `-rw-------`) and all 7 lines report `OK`:

| Backup artifact | SHA-256 |
|---|---|
| `roles.sql` | `dbace81efb3df7ceef2f5052595cc380181541d58c9c76e1b119753741d776e7` |
| `schema.sql` | `72d6b37449371fa9faf311cb23915923f7e0b302366b23349e5eecbccfe356d5` |
| `extensions.sql` | `f0c26df98fe5d306281f6c7877d4bc40dc30472177e8b8ef802654947e9dba79` |
| `data.sql` | `b49aef16fc0664cef57f123b36b6ad6412595ce5620afa5c153ae01132008efe` |
| `storage/object-01-f6f729512b12.bin` | `f6f729512b12bd4de5f98afada565e3d0ff0d6b2782af135e1aa7576f1f94c5b` |
| `storage/object-02-17560e020dad.bin` | `17560e020dad61b15e73ec93d3b01a215b902495830e8018cadb9686d70a5882` |
| `storage/storage-manifest.json` | `9229723e7ec679d306673b5a4b1f0af9a0ccaca9cedfd9c8b6e884ce09769dfc` |

Keep the backup directory private and outside Git. An encrypted offsite copy (including `storage/` binaries) is recommended before starting. See `BACKUP-MANIFEST.md` in that directory for contents and restore notes.

**Freshness note:** If you install promptly after approval, the backup is current (checked ~16:02 UTC 2026-12-18). If substantial time passes, the old app may continue writing rows (typically `rate_limits`, `email_events`, `audit_logs`, `support_requests`). That does not invalidate the backup for restore or the rehearsal; optionally re-run a read-only row-count check or refresh the backup first if you want zero data loss on a worst-case full restore.

### 1.2 Verify the migration files and checksums immediately before applying

Files live in `/Users/baseerisrar/Documents/Default Project/cargoflow-saas/supabase/migrations/`.

```bash
cd "/Users/baseerisrar/Documents/Default Project/cargoflow-saas/supabase/migrations"
shasum -a 256 \
  0004_business_retail.sql \
  0005_business_retail_grants_and_repairs.sql \
  0006_business_retail_permission_fix.sql \
  0007_core_permission_hardening.sql \
  0008_public_access_policy_fix.sql \
  0009_invoice_edit_atomic_final.sql \
  0010_payment_methods_and_timezone.sql
```

All seven hashes must match this table exactly (same files used in the accepted Phase 1 rehearsal; do not edit migrations):

| Step | Exact filename | SHA-256 |
|---|---|---|
| 1 | `0004_business_retail.sql` | `68971875d9428fe3546e9851f8924be305ee772e527ebb958c9bd477108caadc` |
| 2 | `0005_business_retail_grants_and_repairs.sql` | `72d12bce5d1bd412945da9c39b235dc20c72af0d3905389b137f2d67410a763e` |
| 3 | `0006_business_retail_permission_fix.sql` | `b8bd3f11006c9069b66899efedde31f5e3085c481dd1a29db7248783983c86b9` |
| 4 | `0007_core_permission_hardening.sql` | `1af2d5dd39fcbe04160041c9e15ff81fc3d9b3f861d4c7f20569a5f0a1f92cbf` |
| 5 | `0008_public_access_policy_fix.sql` | `6f323f356dd925257ec4d8dae0155f9ed75e5bc6e76570641199d5c67eaf6fc3` |
| 6 | `0009_invoice_edit_atomic_final.sql` | `3cf0793bc77e66174cbb9cf578ee796dbfc9b00a84807109027c8702518df76c` |
| 7 | `0010_payment_methods_and_timezone.sql` | `923eb8bd886d87a07bf9823cca35000ff54e793f6f5b33f2b1e038b6cec393c6` |

**Apply in this exact order, once each: 0004 → 0005 → 0006 → 0007 → 0008 → 0009 → 0010.**
Do not skip 0004–0006. 0007/0008 were approved in rehearsal and are recommended for core grant/RLS parity (production currently has permissive Supabase default grants on legacy tables).

---

## 2. Read-only verification SQL files (run after each step)

All verification SQL is SELECT-only (no DDL/DML/SET). Each query returns rows of `check_name | status (PASS/FAIL) | detail`; **every expected row must say `PASS`**. They are in `supabase/preflight/phase2/`:

| When to run | File | Expected PASS rows |
|---|---|---|
| Before 0004 | `00_before_install_readonly.sql` | 7 / 7 |
| After 0004 | `verify_0004_business_retail_readonly.sql` | 7 / 7 |
| After 0005 | `verify_0005_grants_and_repairs_readonly.sql` | 6 / 6 |
| After 0006 | `verify_0006_permission_fix_readonly.sql` | 8 / 8 |
| After 0007 | `verify_0007_core_hardening_readonly.sql` | 8 / 8 |
| After 0008 | `verify_0008_public_access_policy_fix_readonly.sql` | 7 / 7 |
| After 0009 | `verify_0009_invoice_edit_atomic_readonly.sql` | 7 / 7 |
| After 0010 | `verify_0010_payment_methods_timezone_readonly.sql` | 8 / 8 |
| After 0010 (detailed) | `../0010_verify_installed_readonly.sql` (corrected §2) | Inspect all sections as described below |
| Final database state | `final_installed_readonly.sql` | 9 / 9 PASS + result set 2: 17 rows MATCH |

All of the above were executed in order on a fresh isolated restore of the production backup after each migration; results were **all PASS, 0 FAIL** (evidence at `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/rehearsal-logs/phase2-verify/`).

**Local-harness note:** each extension check tolerates absent `supabase_vault` only for the local restore harness and prints a `NOTE: ... NOT production` suffix if absent. In production, `supabase_vault=0.3.2` exists and the check validates it with no note. If production shows that note or any FAIL, stop and investigate.

---

## 3. Step-by-step installation in Supabase SQL Editor

Open the Supabase Dashboard for project **`jgbjrbozpcnihujgpvlm`** → **SQL Editor** → new query. Perform one numbered step at a time, top to bottom. For each migration, paste the entire file contents (from `supabase/migrations/<filename>`) and click **Run**; wait for success before running that step's verification query. Do not combine migrations into one query. Do not modify migration text.

> Tip: If the SQL Editor reports a statement timeout on the larger files, run the file's statements as the file provides (do not reorder/alter them) and report the error; do not partially apply and continue to the next migration. The accepted rehearsal applied all seven migrations with exit 0 and zero SQL errors on the exact files/hashes listed above.

### Step 0 — Pre-install snapshot check
1. Run `supabase/preflight/phase2/00_before_install_readonly.sql`.
2. Confirm **7 rows, all PASS**:
   - target tables absent (0), public base tables = 13, public functions = 19, public RLS policies = 23,
   - key 0009/0010 RPC signatures absent,
   - extension versions match backup (`pg_stat_statements=1.11, pgcrypto=1.3, plpgsql=1.0, supabase_vault=0.3.2, uuid-ossp=1.1`),
   - required roles `anon`/`authenticated`/`service_role`/`postgres` exist.
3. If any FAIL, **stop** and do not proceed.

### Step 1 — Apply migration 0004
1. Paste and run **`0004_business_retail.sql`** (hash `68971875…caadc`). Expect success/no rows returned.
2. Run `verify_0004_business_retail_readonly.sql`; confirm **7/7 PASS**: 12 business tables exist, RLS enabled on all 12, 39 RLS policies, 10 `updated_at` update triggers, 8 helper functions, 15 key columns, default active TRON wallet seed row = 1.

### Step 2 — Apply migration 0005
1. Paste and run **`0005_business_retail_grants_and_repairs.sql`** (hash `72d12bce…a763e`).
2. Run `verify_0005_grants_and_repairs_readonly.sql`; confirm **6/6 PASS**: authenticated full DML on 10 business tables, service_role full DML on all 12, numbering helpers executable by authenticated + service_role but not anon, 5 internal helpers service_role-only, `protect_profile_privileges()` includes all 5 guarded fields (role, suspended, billing_country_verified, country_code, email), service_role has USAGE+SELECT on `tron_wallet_audit_log_id_seq`.

### Step 3 — Apply migration 0006
1. Paste and run **`0006_business_retail_permission_fix.sql`** (hash `b8bd3f11…3c86b9`).
2. Run `verify_0006_permission_fix_readonly.sql`; confirm **8/8 PASS**: authenticated full DML on 8 owner-scoped tables; `tron_payment_quotes` = SELECT+INSERT only; `currency_rate_snapshots` = SELECT only; authenticated has zero privileges on `tron_wallet_config`/`tron_wallet_audit_log`; no TRUNCATE/REFERENCES/TRIGGER for authenticated on any of the 12; anon zero privileges on all 12; service_role full DML on all 12; postgres/public default table ACL contains no anon/authenticated and grants service_role DML.

### Step 4 — Apply migration 0007
1. Paste and run **`0007_core_permission_hardening.sql`** (hash `1af2d5dd…2cbf`).
2. Run `verify_0007_core_hardening_readonly.sql`; confirm **8/8 PASS**: service_role all 7 privileges on 11 core tables (77 pairs), authenticated exactly the 9 approved core privilege pairs with none beyond, anon only SELECT on `country_prices` + `payment_accounts` (2 pairs), 5 client-callable helpers restricted to authenticated + service_role, 3 trigger-only functions have no client/PUBLIC EXECUTE, pre-0008 policies `payments_update_admin`/`prices_read`/`accounts_read` present, authenticated on `tron_payment_quotes` = SELECT+UPDATE only.

### Step 5 — Apply migration 0008
1. Paste and run **`0008_public_access_policy_fix.sql`** (hash `6f323f35…6fc3`).
2. Run `verify_0008_public_access_policy_fix_readonly.sql`; confirm **7/7 PASS**: `country_prices` has exactly `prices_read_anon` (anon SELECT) + `prices_read_auth` (authenticated SELECT) and old `prices_read` is gone; `payment_accounts` has exactly `accounts_read_anon` + `accounts_read_auth` and old `accounts_read` is gone; `app_settings` has only `app_settings_read_auth`; `audit_logs` only `audit_logs_read_auth`; `email_events` only `email_events_read_auth`; `rate_limits` has 0 policies; anon policies check `is_active` only (no `is_admin`) while authenticated policies include `is_admin` fallback.

### Step 6 — Apply migration 0009
1. Paste and run **`0009_invoice_edit_atomic_final.sql`** (hash `3cf0793b…8df76c`).
2. Run `verify_0009_invoice_edit_atomic_readonly.sql`; confirm **7/7 PASS**: `payment_receipt_corrections` exists with RLS + 1 select-own policy; its grants are authenticated SELECT-only, anon none, service_role ALL; `invoice_payments.idempotency_key` text column + 2 unique indexes; 27 new function names present and total public functions = 53; 10 invoice/payment guard triggers present and total public triggers = 23; 14 public RPC/helper signatures executable by authenticated + service_role and not anon; 13 private/trigger-only functions have no anon or authenticated EXECUTE.

### Step 7 — Apply migration 0010
1. Paste and run **`0010_payment_methods_and_timezone.sql`** (hash `923eb8bd…93c6`).
2. Run `verify_0010_payment_methods_timezone_readonly.sql`; confirm **8/8 PASS**: 3 new columns with expected types (`business_settings.timezone` text, `invoice_payments.notes` text, `invoice_payments.tron_rate_timestamp_defaulted` boolean); timezone CHECK uses `is_payment_timezone_valid_0010`; payment-method CHECK allows all 7 methods; notes length CHECK <= 2000; 6 target functions exist and total public functions = 56; function EXECUTE matrix correct (public RPCs authenticated+service_role, anon none; private helpers no client EXECUTE); `verify_invoice_payment` SECURITY DEFINER with fixed `search_path=pg_catalog, public, pg_temp`, helper search_path settings correct; `trg_invoice_payments_0010_verify_rpc` (BEFORE UPDATE, enabled) and `trg_invoice_payments_guard` exist/enabled.
3. Optional detailed inspect: run the corrected **`supabase/preflight/0010_verify_installed_readonly.sql`**. In section 2 (`conname` list), confirm **4 CHECK constraints** are returned on the three tables (verified on the rehearsal DB after the bug fix):
   - `business_settings.business_settings_timezone_valid`
   - `invoice_payments.invoice_payments_notes_length_check`
   - `invoice_payments.invoice_payments_payment_method_check`
   - `invoice_payments.invoice_payments_status_check`
   Also inspect the function/grant/policy/trigger sections for consistency (fixed search_path, expected owners/grants, RLS policies).

### Step 8 — Final read-only verification
1. Run `supabase/preflight/phase2/final_installed_readonly.sql`.
2. **Result set 1** — confirm **9/9 PASS**:
   - all 13 new tables exist; 26 public tables total; 26/26 RLS enabled,
   - public objects = 56 functions, 66 policies, 24 triggers,
   - all 17 new 0009/0010 RPC signatures present,
   - 0010 columns (3), CHECK constraints (3), verification trigger (1) installed,
   - extensions match backup manifest,
   - anon holds table privileges only on `country_prices` + `payment_accounts` (SELECT, 2 total privilege pairs across all public tables),
   - new tables empty except 1 seed row in `tron_wallet_config` (total new-table rows = 1),
   - 139 legacy public columns retained across the 13 legacy tables,
   - core legacy row counts match backup baseline (profiles 31, parties 2, products 61, payments 1, subscriptions 7, payment_accounts 3, workspaces 1, country_prices 27, app_settings 0, auth.users 31, auth.identities 31, storage.buckets 1, storage.objects 2).
3. **Result set 2** — 17 rows comparing live counts to the 2026-12-18 backup baseline. Static tables must show **MATCH**; live-traffic tables (`rate_limits`, `email_events`, `audit_logs`, `support_requests`, and potentially `profiles` if new signups occur) may show `DIFF` with higher counts due to normal old-app traffic — record and review, do not treat growth as migration failure.
4. Record the date/time, migration completion status, and verification outputs in the release log/report.

### If any step fails or returns any FAIL
- **Stop immediately; do not apply subsequent migrations and do not deploy.**
- Do not reset passwords, drop roles, or make manual schema edits to "fix" state. Capture the exact error text/screenshot and the failing step/check; resolve before continuing.
- If rollback/restore is ever required, use the verified backup artifacts in `/Users/baseerisrar/cargoflow-prod-backups/2026-12-18/` per `BACKUP-MANIFEST.md` (note its documented limitations below) and do not overwrite the backup directory.

---

## 4. Documented limitations (do not misread the backup scope)

1. **Password-free role backup.** `roles.sql` captures role attributes/memberships but **no password hashes**; Supabase-managed user passwords are not in the backup and are not modified by these migrations. Restoring roles does not restore login passwords; never reset passwords or drop roles as part of migration. (`BACKUP-MANIFEST.md`; report §16.3/§16.8.)
2. **Local Supabase Vault extension exclusion.** The local restore rehearsal skipped only the platform-only `supabase_vault` extension objects (and the empty `vault.secrets` COPY block; production has 0 rows in `vault.secrets`). This is a **local rehearsal harness limitation only**: the backup's `extensions.sql` includes the extension DDL, and production already has `supabase_vault=0.3.2`. Migrations 0004–0010 do not alter or drop `supabase_vault`; do not drop/recreate it. (`BACKUP-MANIFEST.md`; report §16.1/§16.3/§16.4.)
3. **No staging data import.** Staging contains test/demo data; production migration creates empty new tables plus the single 0004 seed row in `tron_wallet_config`. Do not migrate or copy staging data into production.
4. **Temporary CLI role `cli_login_postgres`.** Expired (`VALID UNTIL` passed; no production CLI calls since 15:53Z), not auto-dropped by the CLI but inert; no manual drop/password change was performed. Optional cleanup by a production admin during maintenance: `DROP ROLE cli_login_postgres;`. Not required for migration.

---

## 5. After migration verification — what happens next (still gated)

- Migrations are **additive**; the currently deployed old production app (`0ffe7f0317`) continues to operate. Rehearsal compatibility checks confirmed old-app paths under 0007/0008: anon active `country_prices` = 27, active `payment_accounts` = 3; authenticated legacy reads work; service_role legacy counts identical to baseline; no old-app references to new objects.
- **Do NOT deploy the new app as part of this runbook.** After migrations are verified, report results and obtain separate explicit approval for the new-app deploy.
- **Rollback plan:** old app deploy **`6b15b4834ce2698b4e5919c9`** remains preserved and is compatible with the additive schema; if the new app (after later deployment) has issues, promote/roll back to `6b15b4834ce2698b4e5919c9`. Database rollback, if ever needed, is via the verified backup + manifest, subject to the limitations in §4.
- Guardrails observed during preparation: do not rewrite tested migrations; do not apply production migrations automatically; never print/customer data or secrets; keep backups outside Git (`700` dirs / `600` files).

---

## 6. Reference — current verified verification results on isolated rehearsal

Re-run on 2026-12-18 after the preflight bug fix, on a fresh restore of the production backup in the disposable local PostgreSQL 17.12 cluster (socket port 55433):

| Stage | PASS | FAIL |
|---|---|---|
| Pre-install (`00_before_install_readonly.sql`) | 7 | 0 |
| After 0004 (`verify_0004...`) | 7 | 0 |
| After 0005 (`verify_0005...`) | 6 | 0 |
| After 0006 (`verify_0006...`) | 8 | 0 |
| After 0007 (`verify_0007...`) | 8 | 0 |
| After 0008 (`verify_0008...`) | 7 | 0 |
| After 0009 (`verify_0009...`) | 7 | 0 |
| After 0010 (`verify_0010...`) | 8 | 0 |
| Final installed (`final_installed_readonly.sql`) | 9 | 0 |
| Final baseline counts (result set 2) | 17/17 MATCH | 0 |

Evidence logs: `/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/prod-preflight/rehearsal-logs/phase2-verify/` and corrected preflight log `.../rehearsal-logs/0010_preflight_installed_fixed.log`.
Consolidated report: `FINAL-PASS-FAIL-REPORT.md` §16 (Phase 1) and §17 (Phase 2 preparation).
