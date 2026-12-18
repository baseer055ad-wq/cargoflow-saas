-- ============================================================================
-- Migration 0010 V2 — READ-ONLY installed-object verification (staging)
-- ============================================================================
-- Purpose: confirm columns, constraints, functions, triggers, indexes, RLS and
--          grants installed by 0010 WITHOUT changing data or schema.
-- Safety : SELECT-only statements. Safe to run in staging SQL Editor.
-- ============================================================================

-- 1. Columns added by Migration 0010
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'business_settings' and column_name = 'timezone')
    or (table_name = 'invoice_payments' and column_name in ('notes', 'tron_rate_timestamp_defaulted'))
  )
order by table_name, column_name;
-- Expected: business_settings.timezone text; invoice_payments.notes text;
--           invoice_payments.tron_rate_timestamp_defaulted boolean.

-- 2. CHECK constraints: 7-method allow-list, workspace timezone, notes length
select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace = 'public'::regnamespace
  and contype = 'c'
  and conrelid in (
    'public.business_settings'::regclass,
    'public.invoice_payments'::regclass,
    'public.payment_receipts'::regclass
  )
order by table_name, conname;
-- Expected includes: business_settings_timezone_valid;
--   invoice_payments payment_method allow-list for all 7 methods;
--   notes length <= 2000 check.

-- 3. Functions: security mode, search_path, owner, ACL
select p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       pg_get_userbyid(p.proowner) as owner,
       p.proconfig as function_config,
       p.proacl as acl
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in (
    'is_payment_timezone_valid_0010',
    'payment_workspace_today_0010',
    'record_invoice_payment',
    'verify_invoice_payment',
    'require_payment_verification_rpc_0010',
    'enforce_invoice_payments_guard'
  )
order by p.proname;
-- Expected: verify_invoice_payment SECURITY DEFINER with trusted non-API owner;
--   fixed search_path; helper/trigger functions private (no client EXECUTE).

-- 4. Function privileges
select p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in (
    'is_payment_timezone_valid_0010',
    'payment_workspace_today_0010',
    'record_invoice_payment',
    'verify_invoice_payment',
    'require_payment_verification_rpc_0010',
    'enforce_invoice_payments_guard'
  )
order by p.proname;
-- Expected: anon = false for all; authenticated true for record/verify and
--   false for private trigger/helper functions.

-- 5. Triggers on invoice_payments (verification gate + guard)
select c.relname as table_name, t.tgname, t.tgenabled,
       pg_get_triggerdef(t.oid) as definition
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
where c.relnamespace = 'public'::regnamespace
  and not t.tgisinternal
  and c.relname in ('invoice_payments', 'payment_receipts')
order by c.relname, t.tgname;
-- Expected on invoice_payments: trg_invoice_payments_0010_verify_rpc
--   (BEFORE UPDATE) and payment guard trigger(s), all enabled.

-- 6. Indexes / RLS on protected tables
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in ('invoice_payments', 'payment_receipts', 'business_settings')
order by tablename, indexname;

select c.relname as table_name, c.relrowsecurity as rls_enabled,
       (select count(*) from pg_policies p
         where p.schemaname = 'public' and p.tablename = c.relname) as policy_count
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relname in ('business_settings', 'invoice_payments', 'payment_receipts', 'sales_invoices')
order by c.relname;
-- Expected: RLS enabled on all with owner-scoped policies.
