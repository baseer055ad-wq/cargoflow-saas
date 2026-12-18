-- CargoFlow 0005: Business & Retail API grants + security repair documentation
-- Applied AFTER 0004_business_retail.sql.
--
-- WHY THIS EXISTS:
-- The staging project was created with "automatic grants" disabled, so tables and
-- functions created by 0004 received no grants for the PostgREST roles
-- (anon / authenticated / service_role). Without these grants the Business &
-- Retail APIs return "permission denied".
--
-- This migration also documents (idempotently, via CREATE OR REPLACE) the
-- targeted security repair applied to staging on 2026-12-10/11:
-- public.protect_profile_privileges() must protect role, suspended,
-- billing_country_verified, country_code AND email (0001's original body was
-- missing the country_code and email checks; 0002 added them).

-- ============================================================================
-- Table grants: 12 Business & Retail tables
-- ============================================================================
-- All business tables are owner-scoped via RLS (auth.uid() = user_id), so
-- authenticated gets full DML and anon gets nothing (RLS would deny anyway,
-- but explicit grants keep the API surface minimal).

grant select, insert, update, delete on public.business_settings to authenticated;
grant select, insert, update, delete on public.business_payment_accounts to authenticated;
grant select, insert, update, delete on public.business_customers to authenticated;
grant select, insert, update, delete on public.business_products to authenticated;
grant select, insert, update, delete on public.sales_invoices to authenticated;
grant select, insert, update, delete on public.sales_invoice_lines to authenticated;
grant select, insert, update, delete on public.invoice_payments to authenticated;
grant select, insert, update, delete on public.payment_receipts to authenticated;
grant select, insert, update, delete on public.tron_payment_quotes to authenticated;
grant select, insert, update, delete on public.currency_rate_snapshots to authenticated;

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

-- Admin-only tables (RLS: is_admin() only) — service_role full access.
-- authenticated users are denied at the API surface; admins act via service
-- role server routes (matching how the admin pages call the API).
grant all on public.tron_wallet_config to service_role;
grant all on public.tron_wallet_audit_log to service_role;

-- Sequence backing tron_wallet_audit_log.id (bigserial)
grant usage, select on sequence public.tron_wallet_audit_log_id_seq to service_role;

-- ============================================================================
-- Function grants: Business & Retail helpers (minimal surface)
-- ============================================================================
-- SECURITY MODEL (verified against app code on 2026-12-11):
-- - All 7 helpers are SECURITY INVOKER (no `security definer` in 0004), so
--   caller RLS applies inside them; route handlers additionally verify
--   ownership (sales_invoices.eq("user_id", auth.uid())) before any RPC.
-- - PostgreSQL grants EXECUTE to PUBLIC on functions by default — every
--   helper is explicitly revoked from PUBLIC, anon and authenticated first,
--   then granted back only where the app actually needs it.
-- - Only get_next_payment_number / get_next_receipt_number are invoked via
--   authenticated RPC (src/app/api/business/.../payments + receipts routes).
-- - get_next_invoice_number, increment_invoice_counter,
--   recalculate_invoice_totals, recalculate_customer_balance: no app callers
--   today → service_role only.
-- - verify_tron_transaction: restricted to the authorised server-side
--   verification process (service_role). It performs duplicate-TXID checks
--   and returns a verdict — it cannot approve payments or activate
--   subscriptions (approval is approve_payment(), service_role-only per 0001;
--   admin routes additionally require requireAdmin + service-role client).

-- Step 1: revoke the PostgreSQL default PUBLIC grant + any prior grants
revoke all on function public.get_next_invoice_number(uuid) from public, anon, authenticated, service_role;
revoke all on function public.increment_invoice_counter(uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_next_payment_number(uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_next_receipt_number(uuid) from public, anon, authenticated, service_role;
revoke all on function public.recalculate_invoice_totals(uuid) from public, anon, authenticated, service_role;
revoke all on function public.recalculate_customer_balance(uuid) from public, anon, authenticated, service_role;
revoke all on function public.verify_tron_transaction(text, text, numeric, text) from public, anon, authenticated, service_role;

-- Step 2: authenticated — only the two numbering helpers actually called via
-- user-scoped RPC (ownership verified in route handlers + invoker RLS)
grant execute on function public.get_next_payment_number(uuid) to authenticated;
grant execute on function public.get_next_receipt_number(uuid) to authenticated;

-- Step 3: service_role — full helper access for server-side processes
grant execute on function public.get_next_invoice_number(uuid) to service_role;
grant execute on function public.increment_invoice_counter(uuid) to service_role;
grant execute on function public.get_next_payment_number(uuid) to service_role;
grant execute on function public.get_next_receipt_number(uuid) to service_role;
grant execute on function public.recalculate_invoice_totals(uuid) to service_role;
grant execute on function public.recalculate_customer_balance(uuid) to service_role;
grant execute on function public.verify_tron_transaction(text, text, numeric, text) to service_role;

-- ============================================================================
-- DOCUMENTED SECURITY REPAIR (idempotent re-statement of the staged repair)
-- ============================================================================
-- Full 0002 protection set: role, suspended, billing_country_verified,
-- country_code, email. Safe to re-run (CREATE OR REPLACE).

create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path = public
as $repair$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role then
      raise exception 'Changing roles is not allowed';
    end if;
    if new.suspended is distinct from old.suspended then
      raise exception 'Changing suspension is not allowed';
    end if;
    if new.billing_country_verified is distinct from old.billing_country_verified then
      raise exception 'Changing billing verification is not allowed';
    end if;
    if new.country_code is distinct from old.country_code then
      raise exception 'Changing billing country is not allowed';
    end if;
    if new.email is distinct from old.email then
      raise exception 'Changing account email is not allowed';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$repair$;
