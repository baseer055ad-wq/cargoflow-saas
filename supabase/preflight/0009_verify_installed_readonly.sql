-- ============================================================================
-- Migration 0009 V4 — READ-ONLY installed-object verification (staging)
-- ============================================================================
-- Purpose: confirm the objects installed by the manually-applied V4 migration
--          (functions, triggers, indexes, RLS, grants) WITHOUT changing data.
-- Safety : every statement below is SELECT-only. No INSERT/UPDATE/DELETE/DDL.
--           Safe to run in the Supabase SQL Editor on staging.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. RPC functions: existence, security mode, search_path, argument signature
-- ----------------------------------------------------------------------------
select p.proname                          as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef                         as security_definer,
       p.proconfig                         as function_config,
       p.proacl                            as acl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'update_invoice_with_lines',
    'record_invoice_payment',
    'verify_invoice_payment',
    'delete_invoice_payment',
    'create_invoice_receipt',
    'request_receipt_correction',
    'create_invoice_with_lines'
  )
order by p.proname;

-- Expected: 7 rows. All security_definer = false (SECURITY INVOKER) and
-- function_config contains search_path=public.

-- ----------------------------------------------------------------------------
-- 2. EXECUTE privileges for the RPCs (anon / authenticated / service_role)
-- ----------------------------------------------------------------------------
select p.proname as function_name,
       has_function_privilege('anon',          p.oid, 'execute') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
       has_function_privilege('service_role',  p.oid, 'execute') as service_role_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'update_invoice_with_lines',
    'record_invoice_payment',
    'verify_invoice_payment',
    'delete_invoice_payment',
    'create_invoice_receipt',
    'request_receipt_correction',
    'create_invoice_with_lines'
  )
order by p.proname;

-- Expected: anon_execute = false everywhere; authenticated/service_role = true.

-- ----------------------------------------------------------------------------
-- 3. V4-required columns/tables
-- ----------------------------------------------------------------------------
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and ( (table_name = 'invoice_payments' and column_name = 'idempotency_key')
        or (table_name = 'payment_receipt_corrections') )
order by table_name, ordinal_position;

-- Expected: invoice_payments.idempotency_key (text) and the
-- payment_receipt_corrections table columns.

-- ----------------------------------------------------------------------------
-- 4. Idempotency + receipt uniqueness indexes
-- ----------------------------------------------------------------------------
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and (indexdef ilike '%idempotency_key%'
       or (tablename = 'payment_receipts' and indexdef ilike '%payment_id%'))
order by tablename, indexname;

-- Expected: unique partial index on invoice_payments(business_settings_id,
-- idempotency_key) and a unique index guaranteeing one receipt per payment.

-- ----------------------------------------------------------------------------
-- 5. Triggers on the protected tables (name, timing, deferrability, enabled)
-- ----------------------------------------------------------------------------
select c.relname                        as table_name,
       t.tgname                          as trigger_name,
       case
         when (t.tgtype & 2) <> 0 then 'BEFORE'
         when (t.tgtype & 64) <> 0 then 'INSTEAD OF'
         else 'AFTER'
       end                               as timing,
       case
         when (t.tgtype & 4) <> 0 and (t.tgtype & 8) <> 0 then 'INSERT OR DELETE'
         when (t.tgtype & 4) <> 0 then 'INSERT'
         when (t.tgtype & 16) <> 0 then 'UPDATE'
         when (t.tgtype & 8) <> 0 then 'DELETE'
         else 'OTHER'
       end                               as events,
       t.tgdeferrable                    as deferrable,
       t.tginitdeferred                  as initially_deferred,
       t.tgenabled                       as enabled,
       (t.tgconstraint <> 0)             as constraint_trigger
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and not t.tgisinternal
  and c.relname in ('sales_invoices', 'sales_invoice_lines',
                    'invoice_payments', 'payment_receipts',
                    'business_customers', 'business_products')
order by c.relname, t.tgname;

-- Expected (V4):
--   sales_invoices:      guard trigger + customer-balance sync trigger
--                         + trg_invoice_header_lines_at_commit (deferred constraint)
--   sales_invoice_lines: guard + trg_invoice_lines_consistent_at_commit (deferred)
--   invoice_payments:    guard + trg_payment_requires_receipt (deferred)
--                         + trg_invoice_ledger_at_commit (deferred)
--   payment_receipts:    guard + audit-permitted-edit trigger
--   (business_customers/products may have their own existing triggers.)

-- ----------------------------------------------------------------------------
-- 6. Deferred constraint triggers (commit-time financial reconciliation)
-- ----------------------------------------------------------------------------
select c.relname as table_name, t.tgname as trigger_name,
       t.tgdeferrable, t.tginitdeferred
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and not t.tgisinternal
  and t.tgconstraint <> 0
order by c.relname, t.tgname;

-- Expected: trg_invoice_header_lines_at_commit,
--           trg_invoice_lines_consistent_at_commit,
--           trg_payment_requires_receipt,
--           trg_invoice_ledger_at_commit
--           all deferrable = true, initially_deferred = true.

-- ----------------------------------------------------------------------------
-- 7. RLS enabled on tenant tables + policy counts
-- ----------------------------------------------------------------------------
select c.relname                as table_name,
       c.relrowsecurity         as rls_enabled,
       c.relforcerowsecurity    as rls_forced,
       (select count(*) from pg_policies p
         where p.schemaname = 'public' and p.tablename = c.relname) as policy_count
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('business_settings', 'business_payment_accounts',
                    'business_customers', 'business_products',
                    'sales_invoices', 'sales_invoice_lines',
                    'invoice_payments', 'payment_receipts',
                    'payment_receipt_corrections')
order by c.relname;

-- Expected: rls_enabled = true for all; policy_count > 0 for owner-scoped tables.

-- ----------------------------------------------------------------------------
-- 8. Table grants: anon must NOT read tenant tables; authenticated/service_role
-- ----------------------------------------------------------------------------
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('sales_invoices', 'sales_invoice_lines',
                     'invoice_payments', 'payment_receipts',
                     'business_customers', 'business_products',
                     'payment_receipt_corrections')
  and grantee in ('anon', 'authenticated', 'service_role')
order by table_name, grantee, privilege_type;

-- Expected: no 'anon' rows for these tables; authenticated selects; service_role all.

-- ----------------------------------------------------------------------------
-- 9. Guard-function bodies installed (spot-check definitions are non-empty)
-- ----------------------------------------------------------------------------
select p.proname as function_name,
       length(pg_get_functiondef(p.oid)) as definition_chars
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'enforce_invoice_guard',
    'enforce_invoice_lines_guard',
    'enforce_invoice_payments_guard',
    'enforce_payment_receipts_guard',
    'enforce_invoice_lines_consistent_at_commit',
    'enforce_invoice_ledger_at_commit',
    'require_receipt_for_verified_payment',
    'sync_invoice_customer_balance',
    'audit_receipt_permitted_edit'
  )
order by p.proname;

-- Expected: 9 rows, each with definition_chars > 0.
