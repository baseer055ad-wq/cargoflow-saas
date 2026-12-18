-- CargoFlow Phase 2 — READ-ONLY verification AFTER Migration 0010_payment_methods_and_timezone.sql
-- Run immediately after applying 0010 (also see full detail file
-- supabase/preflight/0010_verify_installed_readonly.sql).
-- SELECT-only: no DDL/DML/SET. Expected result: every row = PASS.

with checks as (
  select 1 as ord, '0010: 3 new columns exist with expected types'::text as check_name,
    ((select count(*) from information_schema.columns
       where table_schema = 'public'
         and ((table_name = 'business_settings' and column_name = 'timezone' and data_type = 'text')
           or (table_name = 'invoice_payments' and column_name = 'notes' and data_type = 'text')
           or (table_name = 'invoice_payments' and column_name = 'tron_rate_timestamp_defaulted' and data_type = 'boolean'))) = 3) as passed,
    (select count(*)::text || '/3 columns' from information_schema.columns
       where table_schema = 'public'
         and ((table_name = 'business_settings' and column_name = 'timezone' and data_type = 'text')
           or (table_name = 'invoice_payments' and column_name = 'notes' and data_type = 'text')
           or (table_name = 'invoice_payments' and column_name = 'tron_rate_timestamp_defaulted' and data_type = 'boolean'))) as detail
  union all
  select 2, '0010: timezone CHECK exists',
    (select count(*) from pg_constraint where connamespace = 'public'::regnamespace and contype = 'c'
       and conrelid = 'public.business_settings'::regclass
       and conname = 'business_settings_timezone_valid'
       and pg_get_constraintdef(oid) ilike '%is_payment_timezone_valid_0010%') = 1,
    'business_settings_timezone_valid'
  union all
  select 3, '0010: payment_method CHECK allows all 7 methods',
    (select count(*) from pg_constraint where connamespace = 'public'::regnamespace and contype = 'c'
       and conrelid = 'public.invoice_payments'::regclass
       and conname = 'invoice_payments_payment_method_check'
       and pg_get_constraintdef(oid) ilike '%cash%'
       and pg_get_constraintdef(oid) ilike '%debit_credit_card%'
       and pg_get_constraintdef(oid) ilike '%bank_transfer%'
       and pg_get_constraintdef(oid) ilike '%easypaisa%'
       and pg_get_constraintdef(oid) ilike '%jazzcash%'
       and pg_get_constraintdef(oid) ilike '%tron%'
       and pg_get_constraintdef(oid) ilike '%other%') = 1,
    'cash, debit_credit_card, bank_transfer, easypaisa, jazzcash, tron, other'
  union all
  select 4, '0010: notes length CHECK <= 2000 exists',
    (select count(*) from pg_constraint where connamespace = 'public'::regnamespace and contype = 'c'
       and conrelid = 'public.invoice_payments'::regclass
       and conname = 'invoice_payments_notes_length_check'
       and pg_get_constraintdef(oid) ilike '%2000%') = 1,
    'invoice_payments_notes_length_check'
  union all
  select 5, '0010: 6 target functions exist; total public functions = 56',
    ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and p.proname in ('is_payment_timezone_valid_0010','payment_workspace_today_0010',
           'record_invoice_payment','verify_invoice_payment','require_payment_verification_rpc_0010',
           'enforce_invoice_payments_guard')) = 6
     and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.prokind = 'f') = 56),
    (select count(*)::text || '/6 present; total ' ||
       (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prokind = 'f') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and p.proname in ('is_payment_timezone_valid_0010','payment_workspace_today_0010',
           'record_invoice_payment','verify_invoice_payment','require_payment_verification_rpc_0010',
           'enforce_invoice_payments_guard'))
  union all
  select 6, '0010: function EXECUTE matrix (anon/PUBLIC none; authenticated/service_role public RPCs; private trigger helpers not anon/authenticated)',
    ((select count(*) from unnest(array[
        'public.is_payment_timezone_valid_0010(text)','public.payment_workspace_today_0010(uuid,uuid,text)',
        'public.record_invoice_payment(uuid,jsonb)','public.verify_invoice_payment(uuid,text)',
        'public.require_payment_verification_rpc_0010()','public.enforce_invoice_payments_guard()']) as f(sig)
      where to_regprocedure(f.sig) is not null
        and not has_function_privilege('anon', f.sig, 'EXECUTE')
        and has_function_privilege('authenticated', f.sig, 'EXECUTE') = case
              when f.sig in ('public.is_payment_timezone_valid_0010(text)',
                             'public.payment_workspace_today_0010(uuid,uuid,text)',
                             'public.record_invoice_payment(uuid,jsonb)',
                             'public.verify_invoice_payment(uuid,text)') then true else false end
        and (f.sig in ('public.require_payment_verification_rpc_0010()',
                       'public.enforce_invoice_payments_guard()')
             or has_function_privilege('service_role', f.sig, 'EXECUTE'))) = 6),
    'is_payment_timezone_valid/workspace_today/record/verify = authenticated+service_role; require_rpc/enforce_guard = no anon/authenticated client (service_role EXECUTE allowed by default ACL)'
  union all
  select 7, '0010: verify_invoice_payment is SECURITY DEFINER with fixed search_path; helper functions have fixed search_path',
    ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'verify_invoice_payment' and p.prosecdef
         and p.proconfig::text ilike '%search_path=pg_catalog, public, pg_temp%') = 1
     and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'record_invoice_payment' and not p.prosecdef
         and p.proconfig::text ilike '%search_path=pg_catalog, public, pg_temp%') = 1
     and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'is_payment_timezone_valid_0010'
         and p.proconfig::text ilike '%search_path=pg_catalog, pg_temp%') = 1
     and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'require_payment_verification_rpc_0010'
         and p.proconfig::text ilike '%search_path=pg_catalog, pg_temp%') = 1
     and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'enforce_invoice_payments_guard'
         and p.prosecdef and p.proconfig::text ilike '%search_path=public%') = 1),
    'security mode + search_path checked for 5 functions'
  union all
  select 8, '0010: trg_invoice_payments_0010_verify_rpc exists (BEFORE UPDATE, enabled) and trg_invoice_payments_guard exists',
    ((select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'invoice_payments' and not t.tgisinternal
         and t.tgname = 'trg_invoice_payments_0010_verify_rpc' and t.tgenabled = 'O'
         and pg_get_triggerdef(t.oid) ilike '%BEFORE UPDATE ON public.invoice_payments%'
         and pg_get_triggerdef(t.oid) ilike '%require_payment_verification_rpc_0010%') = 1
     and (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'invoice_payments' and not t.tgisinternal
         and t.tgname = 'trg_invoice_payments_guard' and t.tgenabled = 'O') = 1),
    'verify RPC gate + payment guard trigger present/enabled'
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;
