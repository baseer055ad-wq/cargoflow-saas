-- CargoFlow 0006: Business & Retail table permission fix (staging + reproducible deploys)
-- Applied AFTER 0005_business_retail_grants_and_repairs.sql.
--
-- WHY THIS EXISTS:
-- Supabase projects configure default table privileges granting ALL (including
-- REFERENCES, TRIGGER, TRUNCATE) to anon/authenticated on new tables. 0005's
-- GRANT statements were ADDITIVE and did not revoke these inherited defaults,
-- so the post-audit correctly reported excessive permissions on all 12
-- Business & Retail tables. (0003 handled this correctly by revoking first —
-- see `revoke all on public.parties from public, anon, authenticated`.)
--
-- MODEL (mirrors 0003 and matches verified app requirements):
--   * 8 owner-scoped business tables → authenticated: SELECT/INSERT/UPDATE/DELETE
--     (all protected by ownership RLS: auth.uid() = user_id)
--   * tron_payment_quotes → authenticated: SELECT/INSERT ONLY (owner RLS).
--     Customers may quote and view their own quotes; verification state is
--     updated exclusively by the admin payment process (service_role).
--   * currency_rate_snapshots → authenticated: SELECT ONLY. Customers must not
--     create or alter exchange-rate records; snapshots are written by the
--     authorised server-side process (service_role).
--   * tron_wallet_config, tron_wallet_audit_log → service_role ONLY
--     (admin-only configuration + audit trail).
--   * anon → zero permissions everywhere.
--   * service_role → ALL (bypasses RLS for authorised server-side processes).

-- ============================================================================
-- Step 1: revoke EVERYTHING (incl. Supabase default privileges) on all 12
-- ============================================================================

revoke all on public.business_settings from public, anon, authenticated;
revoke all on public.business_payment_accounts from public, anon, authenticated;
revoke all on public.business_customers from public, anon, authenticated;
revoke all on public.business_products from public, anon, authenticated;
revoke all on public.sales_invoices from public, anon, authenticated;
revoke all on public.sales_invoice_lines from public, anon, authenticated;
revoke all on public.invoice_payments from public, anon, authenticated;
revoke all on public.payment_receipts from public, anon, authenticated;
revoke all on public.tron_payment_quotes from public, anon, authenticated;
revoke all on public.currency_rate_snapshots from public, anon, authenticated;
revoke all on public.tron_wallet_config from public, anon, authenticated;
revoke all on public.tron_wallet_audit_log from public, anon, authenticated;

-- ============================================================================
-- Step 2: minimal grants (service_role keeps full access)
-- ============================================================================

-- Owner-scoped business tables (RLS: auth.uid() = user_id)
grant select, insert, update, delete on public.business_settings to authenticated;
grant select, insert, update, delete on public.business_payment_accounts to authenticated;
grant select, insert, update, delete on public.business_customers to authenticated;
grant select, insert, update, delete on public.business_products to authenticated;
grant select, insert, update, delete on public.sales_invoices to authenticated;
grant select, insert, update, delete on public.sales_invoice_lines to authenticated;
grant select, insert, update, delete on public.invoice_payments to authenticated;
grant select, insert, update, delete on public.payment_receipts to authenticated;

-- TRON payment quotes: customers may create + read own quotes only.
-- Amount/verification fields are admin-updated via service_role.
grant select, insert on public.tron_payment_quotes to authenticated;

-- Currency snapshots: read-only for customers; writes are server-side.
grant select on public.currency_rate_snapshots to authenticated;

-- service_role: full access to all 12 (admin flows bypass RLS by design)
grant all on public.business_settings to service_role;
grant all on public.business_payment_accounts to service_role;
grant all on public.business_customers to service_role;
grant all on public.business_products to service_role;
grant all on public.sales_invoices to service_role;
grant all on public.sales_invoice_lines to service_role;
grant all on public.invoice_payments to service_role;
grant all on public.payment_receipts to service_role;
grant all on public.tron_payment_quotes to service_role;
grant all on public.currency_rate_snapshots to service_role;
grant all on public.tron_wallet_config to service_role;
grant all on public.tron_wallet_audit_log to service_role;

-- ============================================================================
-- Step 3: stop the root cause for tables created by this role going forward.
-- (Does not affect existing tables; safe and repeatable. Core tables created
-- earlier remain as-is — audited separately, repair pending user approval.)
-- ============================================================================

alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  grant select, insert, update, delete on tables to service_role;
