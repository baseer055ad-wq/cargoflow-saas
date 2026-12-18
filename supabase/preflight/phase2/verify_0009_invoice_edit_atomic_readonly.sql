-- CargoFlow Phase 2 — READ-ONLY verification AFTER Migration 0009_invoice_edit_atomic_final.sql
-- Run immediately after applying 0009, BEFORE applying 0010.
-- SELECT-only: no DDL/DML/SET. Expected result: every row = PASS.

with checks as (
  select 1 as ord, '0009: payment_receipt_corrections table exists with RLS + one select-own policy'::text as check_name,
    (to_regclass('public.payment_receipt_corrections') is not null
     and (select relrowsecurity from pg_class where oid = 'public.payment_receipt_corrections'::regclass)
     and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'payment_receipt_corrections'
       and policyname = 'payment_receipt_corrections_select_own') = 1) as passed,
    (select count(*)::text || '/1 policy' from pg_policies where schemaname = 'public' and tablename = 'payment_receipt_corrections') as detail
  union all
  select 2, '0009: payment_receipt_corrections grants = authenticated SELECT; anon none; service_role ALL',
    (has_table_privilege('authenticated', 'public.payment_receipt_corrections', 'SELECT')
     and not has_table_privilege('authenticated', 'public.payment_receipt_corrections', 'INSERT')
     and not has_table_privilege('authenticated', 'public.payment_receipt_corrections', 'UPDATE')
     and not has_table_privilege('authenticated', 'public.payment_receipt_corrections', 'DELETE')
     and not has_table_privilege('authenticated', 'public.payment_receipt_corrections', 'TRUNCATE')
     and not has_table_privilege('authenticated', 'public.payment_receipt_corrections', 'REFERENCES')
     and not has_table_privilege('authenticated', 'public.payment_receipt_corrections', 'TRIGGER')
     and (select count(*) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
          where has_table_privilege('anon', 'public.payment_receipt_corrections', p.priv)) = 0
     and (select count(*) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
          where has_table_privilege('service_role', 'public.payment_receipt_corrections', p.priv)) = 7),
    'SELECT own / no client writes / service_role ALL'
  union all
  select 3, '0009: idempotency_key column and 2 unique indexes exist',
    (exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'invoice_payments'
               and column_name = 'idempotency_key' and data_type = 'text')
     and (select count(*) from pg_index i join pg_class c on c.oid = i.indexrelid
          where c.relname in ('invoice_payments_business_idempotency_key_unique','payment_receipts_payment_id_unique')
            and i.indisunique) = 2),
    (select count(*)::text || '/2 unique indexes' from pg_index i join pg_class c on c.oid = i.indexrelid
       where c.relname in ('invoice_payments_business_idempotency_key_unique','payment_receipts_payment_id_unique')
         and i.indisunique)
  union all
  select 4, '0009: 27 new function names present; total public functions = 53',
    ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and p.proname in ('assert_invoice_line_math','assert_invoice_totals_match','audit_receipt_permitted_edit',
           'create_invoice_receipt','create_invoice_with_lines','delete_invoice_payment','enforce_invoice_guard',
           'enforce_invoice_ledger_at_commit','enforce_invoice_lines_consistent_at_commit','enforce_invoice_lines_guard',
           'enforce_invoice_payments_guard','enforce_payment_receipts_guard','invoice_line_math','is_finite_number',
           'is_supported_currency','is_verified_admin','jwt_aal','jwt_role','next_payment_number_locked',
           'next_receipt_number_locked','record_invoice_payment','request_receipt_correction','require_business_write_access',
           'require_receipt_for_verified_payment','sync_invoice_customer_balance','update_invoice_with_lines',
           'verify_invoice_payment')) = 27
     and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.prokind = 'f') = 53),
    (select count(*)::text || '/27 names; total ' ||
       (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prokind = 'f') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and p.proname in ('assert_invoice_line_math','assert_invoice_totals_match','audit_receipt_permitted_edit',
           'create_invoice_receipt','create_invoice_with_lines','delete_invoice_payment','enforce_invoice_guard',
           'enforce_invoice_ledger_at_commit','enforce_invoice_lines_consistent_at_commit','enforce_invoice_lines_guard',
           'enforce_invoice_payments_guard','enforce_payment_receipts_guard','invoice_line_math','is_finite_number',
           'is_supported_currency','is_verified_admin','jwt_aal','jwt_role','next_payment_number_locked',
           'next_receipt_number_locked','record_invoice_payment','request_receipt_correction','require_business_write_access',
           'require_receipt_for_verified_payment','sync_invoice_customer_balance','update_invoice_with_lines',
           'verify_invoice_payment'))
  union all
  select 5, '0009: 10 invoice/payment guard triggers exist; total public triggers = 23',
    ((select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal
         and t.tgname in ('trg_sales_invoices_guard','trg_sales_invoices_customer_balance','trg_sales_invoice_lines_guard',
           'trg_invoice_lines_consistent_at_commit','trg_invoice_header_lines_at_commit','trg_invoice_payments_guard',
           'trg_payment_receipts_guard','trg_payment_requires_receipt','trg_invoice_ledger_at_commit',
           'trg_payment_receipts_audit_edit')) = 10
     and (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and not t.tgisinternal) = 23),
    (select count(*)::text || '/10 expected triggers; total ' ||
       (select count(*)::text from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and not t.tgisinternal) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal
         and t.tgname in ('trg_sales_invoices_guard','trg_sales_invoices_customer_balance','trg_sales_invoice_lines_guard',
           'trg_invoice_lines_consistent_at_commit','trg_invoice_header_lines_at_commit','trg_invoice_payments_guard',
           'trg_payment_receipts_guard','trg_payment_requires_receipt','trg_invoice_ledger_at_commit',
           'trg_payment_receipts_audit_edit'))
  union all
  select 6, '0009: 14 public RPC/helper signatures executable by authenticated + service_role, not anon',
    ((select count(*) from unnest(array[
        'public.create_invoice_with_lines(jsonb,jsonb)','public.update_invoice_with_lines(uuid,integer,jsonb,jsonb)',
        'public.record_invoice_payment(uuid,jsonb)','public.verify_invoice_payment(uuid,text)',
        'public.delete_invoice_payment(uuid)','public.create_invoice_receipt(uuid,text,date)',
        'public.request_receipt_correction(uuid,text,jsonb)','public.next_payment_number_locked(uuid)',
        'public.next_receipt_number_locked(uuid)','public.is_finite_number(numeric)',
        'public.is_supported_currency(text)','public.jwt_role()','public.jwt_aal()',
        'public.is_verified_admin()']) as f(sig)
      where to_regprocedure(f.sig) is not null
        and has_function_privilege('authenticated', f.sig, 'EXECUTE')
        and has_function_privilege('service_role', f.sig, 'EXECUTE')
        and not has_function_privilege('anon', f.sig, 'EXECUTE')) = 14),
    (select count(*)::text || '/14 RPC signatures' from unnest(array[
        'public.create_invoice_with_lines(jsonb,jsonb)','public.update_invoice_with_lines(uuid,integer,jsonb,jsonb)',
        'public.record_invoice_payment(uuid,jsonb)','public.verify_invoice_payment(uuid,text)',
        'public.delete_invoice_payment(uuid)','public.create_invoice_receipt(uuid,text,date)',
        'public.request_receipt_correction(uuid,text,jsonb)','public.next_payment_number_locked(uuid)',
        'public.next_receipt_number_locked(uuid)','public.is_finite_number(numeric)',
        'public.is_supported_currency(text)','public.jwt_role()','public.jwt_aal()',
        'public.is_verified_admin()']) as f(sig)
      where to_regprocedure(f.sig) is not null
        and has_function_privilege('authenticated', f.sig, 'EXECUTE')
        and has_function_privilege('service_role', f.sig, 'EXECUTE')
        and not has_function_privilege('anon', f.sig, 'EXECUTE'))
  union all
  select 7, '0009: 13 private/trigger-only functions have NO anon or authenticated EXECUTE',
    ((select count(*) from unnest(array[
        'public.require_business_write_access()','public.enforce_invoice_guard()','public.enforce_invoice_lines_guard()',
        'public.enforce_invoice_payments_guard()','public.enforce_payment_receipts_guard()',
        'public.require_receipt_for_verified_payment()','public.enforce_invoice_ledger_at_commit()',
        'public.invoice_line_math(numeric,numeric,text,numeric,numeric,numeric)',
        'public.assert_invoice_line_math(public.sales_invoice_lines)',
        'public.assert_invoice_totals_match(uuid,numeric,text,numeric,numeric,numeric,numeric,numeric,numeric)',
        'public.enforce_invoice_lines_consistent_at_commit()','public.sync_invoice_customer_balance()',
        'public.audit_receipt_permitted_edit()']) as f(sig)
      where to_regprocedure(f.sig) is not null
        and not has_function_privilege('anon', f.sig, 'EXECUTE')
        and not has_function_privilege('authenticated', f.sig, 'EXECUTE')) = 13),
    (select count(*)::text || '/13 private functions locked' from unnest(array[
        'public.require_business_write_access()','public.enforce_invoice_guard()','public.enforce_invoice_lines_guard()',
        'public.enforce_invoice_payments_guard()','public.enforce_payment_receipts_guard()',
        'public.require_receipt_for_verified_payment()','public.enforce_invoice_ledger_at_commit()',
        'public.invoice_line_math(numeric,numeric,text,numeric,numeric,numeric)',
        'public.assert_invoice_line_math(public.sales_invoice_lines)',
        'public.assert_invoice_totals_match(uuid,numeric,text,numeric,numeric,numeric,numeric,numeric,numeric)',
        'public.enforce_invoice_lines_consistent_at_commit()','public.sync_invoice_customer_balance()',
        'public.audit_receipt_permitted_edit()']) as f(sig)
      where to_regprocedure(f.sig) is not null
        and not has_function_privilege('anon', f.sig, 'EXECUTE')
        and not has_function_privilege('authenticated', f.sig, 'EXECUTE'))
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;
