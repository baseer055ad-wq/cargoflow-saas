-- CargoFlow Phase 2 — READ-ONLY verification AFTER Migration 0005_business_retail_grants_and_repairs.sql
-- Run immediately after applying 0005, BEFORE applying 0006.
-- SELECT-only: no DDL/DML/SET. Expected result: every row = PASS.

with checks as (
  select 1 as ord, '0005: authenticated has SELECT/INSERT/UPDATE/DELETE on 10 business tables'::text as check_name,
    ((select count(*) from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts','tron_payment_quotes','currency_rate_snapshots']) as t(name)
      where has_table_privilege('authenticated', format('public.%I', t.name), 'SELECT')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'INSERT')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'UPDATE')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'DELETE')) = 10) as passed,
    (select count(*)::text || '/10 full DML' from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts','tron_payment_quotes','currency_rate_snapshots']) as t(name)
      where has_table_privilege('authenticated', format('public.%I', t.name), 'SELECT')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'INSERT')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'UPDATE')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'DELETE')) as detail
  union all
  select 2, '0005: service_role has full DML on all 12 business tables',
    ((select count(*) from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts','tron_payment_quotes','currency_rate_snapshots',
        'tron_wallet_config','tron_wallet_audit_log']) as t(name)
      where has_table_privilege('service_role', format('public.%I', t.name), 'SELECT')
        and has_table_privilege('service_role', format('public.%I', t.name), 'INSERT')
        and has_table_privilege('service_role', format('public.%I', t.name), 'UPDATE')
        and has_table_privilege('service_role', format('public.%I', t.name), 'DELETE')) = 12),
    (select count(*)::text || '/12 full DML' from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts','tron_payment_quotes','currency_rate_snapshots',
        'tron_wallet_config','tron_wallet_audit_log']) as t(name)
      where has_table_privilege('service_role', format('public.%I', t.name), 'SELECT')
        and has_table_privilege('service_role', format('public.%I', t.name), 'INSERT')
        and has_table_privilege('service_role', format('public.%I', t.name), 'UPDATE')
        and has_table_privilege('service_role', format('public.%I', t.name), 'DELETE'))
  union all
  select 3, '0005: numbering helpers executable by authenticated + service_role, not anon',
    (has_function_privilege('authenticated', 'public.get_next_payment_number(uuid)', 'EXECUTE')
     and has_function_privilege('authenticated', 'public.get_next_receipt_number(uuid)', 'EXECUTE')
     and has_function_privilege('service_role', 'public.get_next_payment_number(uuid)', 'EXECUTE')
     and has_function_privilege('service_role', 'public.get_next_receipt_number(uuid)', 'EXECUTE')
     and not has_function_privilege('anon', 'public.get_next_payment_number(uuid)', 'EXECUTE')
     and not has_function_privilege('anon', 'public.get_next_receipt_number(uuid)', 'EXECUTE')),
    'get_next_payment_number / get_next_receipt_number'
  union all
  select 4, '0005: internal helpers executable by service_role only (not anon/authenticated)',
    ((select count(*) from unnest(array[
        'public.get_next_invoice_number(uuid)','public.increment_invoice_counter(uuid)',
        'public.recalculate_invoice_totals(uuid)','public.recalculate_customer_balance(uuid)',
        'public.verify_tron_transaction(text,text,numeric,text)']) as f(sig)
      where has_function_privilege('service_role', f.sig, 'EXECUTE')
        and not has_function_privilege('anon', f.sig, 'EXECUTE')
        and not has_function_privilege('authenticated', f.sig, 'EXECUTE')) = 5),
    (select count(*)::text || '/5 service_role-only' from unnest(array[
        'public.get_next_invoice_number(uuid)','public.increment_invoice_counter(uuid)',
        'public.recalculate_invoice_totals(uuid)','public.recalculate_customer_balance(uuid)',
        'public.verify_tron_transaction(text,text,numeric,text)']) as f(sig)
      where has_function_privilege('service_role', f.sig, 'EXECUTE')
        and not has_function_privilege('anon', f.sig, 'EXECUTE')
        and not has_function_privilege('authenticated', f.sig, 'EXECUTE'))
  union all
  select 5, '0005: protect_profile_privileges() includes all 5 protected fields',
    ((to_regprocedure('public.protect_profile_privileges()') is not null)
     and pg_get_functiondef('public.protect_profile_privileges()'::regprocedure) ilike '%Changing roles is not allowed%'
     and pg_get_functiondef('public.protect_profile_privileges()'::regprocedure) ilike '%Changing suspension is not allowed%'
     and pg_get_functiondef('public.protect_profile_privileges()'::regprocedure) ilike '%Changing billing verification is not allowed%'
     and pg_get_functiondef('public.protect_profile_privileges()'::regprocedure) ilike '%Changing billing country is not allowed%'
     and pg_get_functiondef('public.protect_profile_privileges()'::regprocedure) ilike '%Changing account email is not allowed%'),
    'role, suspended, billing_country_verified, country_code, email guards present'
  union all
  select 6, '0005: service_role has USAGE + SELECT on tron_wallet_audit_log_id_seq',
    (has_sequence_privilege('service_role', 'public.tron_wallet_audit_log_id_seq', 'USAGE')
     and has_sequence_privilege('service_role', 'public.tron_wallet_audit_log_id_seq', 'SELECT')),
    'sequence privileges checked'
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;
