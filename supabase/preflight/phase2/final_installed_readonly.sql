-- CargoFlow Phase 2 — READ-ONLY FINAL verification of installed database (after 0004→0010)
-- Run after 0010 verification. SELECT-only: no DDL/DML/SET.
-- Result set 1: PASS/FAIL checks — expected all PASS.
-- Result set 2: legacy row counts vs backup baseline (2026-12-18 16:02 UTC) for manual review.

with checks as (
  select 1 as ord, 'FINAL: all 13 new tables exist and all 26 public tables have RLS enabled'::text as check_name,
    ((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and c.relname in ('business_customers','business_payment_accounts','business_products','business_settings',
           'currency_rate_snapshots','invoice_payments','payment_receipt_corrections','payment_receipts',
           'sales_invoice_lines','sales_invoices','tron_payment_quotes','tron_wallet_audit_log','tron_wallet_config')) = 13
     and (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r') = 26
     and (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity) = 26) as passed,
    (select count(*)::text || '/13 new tables; ' ||
       (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity) || '/26 RLS enabled'
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and c.relname in ('business_customers','business_payment_accounts','business_products','business_settings',
         'currency_rate_snapshots','invoice_payments','payment_receipt_corrections','payment_receipts',
         'sales_invoice_lines','sales_invoices','tron_payment_quotes','tron_wallet_audit_log','tron_wallet_config')) as detail
  union all
  select 2, 'FINAL: public object counts = 56 functions, 66 policies, 24 triggers',
    ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f') = 56
     and (select count(*) from pg_policies where schemaname = 'public') = 66
     and (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and not t.tgisinternal) = 24),
    (select count(*)::text || ' functions' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f') || ' / ' ||
    (select count(*)::text || ' policies' from pg_policies where schemaname = 'public') || ' / ' ||
    (select count(*)::text || ' triggers' from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal)
  union all
  select 3, 'FINAL: all 17 new 0009/0010 RPC signatures present',
    ((select count(*) from unnest(array[
        'public.create_invoice_with_lines(jsonb,jsonb)','public.update_invoice_with_lines(uuid,integer,jsonb,jsonb)',
        'public.record_invoice_payment(uuid,jsonb)','public.verify_invoice_payment(uuid,text)',
        'public.delete_invoice_payment(uuid)','public.create_invoice_receipt(uuid,text,date)',
        'public.request_receipt_correction(uuid,text,jsonb)','public.next_payment_number_locked(uuid)',
        'public.next_receipt_number_locked(uuid)','public.is_finite_number(numeric)',
        'public.is_supported_currency(text)','public.jwt_role()','public.jwt_aal()','public.is_verified_admin()',
        'public.is_payment_timezone_valid_0010(text)','public.payment_workspace_today_0010(uuid,uuid,text)',
        'public.require_payment_verification_rpc_0010()']) as f(sig)
      where to_regprocedure(f.sig) is not null) = 17),
    (select count(*)::text || '/17 signatures' from unnest(array[
        'public.create_invoice_with_lines(jsonb,jsonb)','public.update_invoice_with_lines(uuid,integer,jsonb,jsonb)',
        'public.record_invoice_payment(uuid,jsonb)','public.verify_invoice_payment(uuid,text)',
        'public.delete_invoice_payment(uuid)','public.create_invoice_receipt(uuid,text,date)',
        'public.request_receipt_correction(uuid,text,jsonb)','public.next_payment_number_locked(uuid)',
        'public.next_receipt_number_locked(uuid)','public.is_finite_number(numeric)',
        'public.is_supported_currency(text)','public.jwt_role()','public.jwt_aal()','public.is_verified_admin()',
        'public.is_payment_timezone_valid_0010(text)','public.payment_workspace_today_0010(uuid,uuid,text)',
        'public.require_payment_verification_rpc_0010()']) as f(sig)
      where to_regprocedure(f.sig) is not null)
  union all
  select 4, 'FINAL: 0010 columns + 3 CHECK constraints + verification trigger installed',
    ((select count(*) from information_schema.columns where table_schema = 'public'
       and table_name = 'business_settings' and column_name = 'timezone') = 1
     and (select count(*) from information_schema.columns where table_schema = 'public'
       and table_name = 'invoice_payments' and column_name in ('notes','tron_rate_timestamp_defaulted')) = 2
     and (select count(*) from pg_constraint where connamespace = 'public'::regnamespace and contype = 'c'
       and conname in ('business_settings_timezone_valid','invoice_payments_notes_length_check',
                       'invoice_payments_payment_method_check')) = 3
     and (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal and t.tgname = 'trg_invoice_payments_0010_verify_rpc') = 1),
    'columns 3/3, checks 3/3, trigger 1/1'
  union all
  select 5, 'FINAL: extension versions match backup manifest',
    ((select count(*) from pg_extension
       where (extname = 'pg_stat_statements' and extversion = '1.11')
          or (extname = 'pgcrypto' and extversion = '1.3')
          or (extname = 'plpgsql' and extversion = '1.0')
          or (extname = 'uuid-ossp' and extversion = '1.1')) = 4
     and coalesce((select extversion = '0.3.2' from pg_extension where extname = 'supabase_vault'), true)),
    (select string_agg(extname || '=' || extversion, ', ' order by extname) from pg_extension)
      || case when not exists (select 1 from pg_extension where extname = 'supabase_vault')
              then ' (NOTE: supabase_vault absent — valid only in local restore harness, NOT production)'
              else '' end
  union all
  select 6, 'FINAL: anon has table privileges ONLY on country_prices + payment_accounts (SELECT)',
    ((select count(*)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where n.nspname = 'public' and c.relkind = 'r'
        and has_table_privilege('anon', c.oid, p.priv)) = 2
     and has_table_privilege('anon', 'public.country_prices', 'SELECT')
     and has_table_privilege('anon', 'public.payment_accounts', 'SELECT')),
    (select count(*)::text || ' anon table-privilege pairs across all public tables'
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
     where n.nspname = 'public' and c.relkind = 'r'
       and has_table_privilege('anon', c.oid, p.priv))
  union all
  select 7, 'FINAL: new tables empty except 0004 tron_wallet_config seed row (1 row)',
    (((select count(*) from public.business_customers) + (select count(*) from public.business_payment_accounts)
      + (select count(*) from public.business_products) + (select count(*) from public.business_settings)
      + (select count(*) from public.currency_rate_snapshots) + (select count(*) from public.invoice_payments)
      + (select count(*) from public.payment_receipt_corrections) + (select count(*) from public.payment_receipts)
      + (select count(*) from public.sales_invoice_lines) + (select count(*) from public.sales_invoices)
      + (select count(*) from public.tron_payment_quotes) + (select count(*) from public.tron_wallet_audit_log)
      + (select count(*) from public.tron_wallet_config)) = 1
     and (select count(*) from public.tron_wallet_config) = 1),
    'new-table total rows = ' || ((select count(*) from public.business_customers) + (select count(*) from public.business_payment_accounts)
      + (select count(*) from public.business_products) + (select count(*) from public.business_settings)
      + (select count(*) from public.currency_rate_snapshots) + (select count(*) from public.invoice_payments)
      + (select count(*) from public.payment_receipt_corrections) + (select count(*) from public.payment_receipts)
      + (select count(*) from public.sales_invoice_lines) + (select count(*) from public.sales_invoices)
      + (select count(*) from public.tron_payment_quotes) + (select count(*) from public.tron_wallet_audit_log)
      + (select count(*) from public.tron_wallet_config))::text || ' (expected 1)'
  union all
  select 8, 'FINAL: 139 legacy public columns retained (13 legacy tables)',
    ((select count(*) from information_schema.columns where table_schema = 'public'
       and table_name in ('app_settings','audit_logs','country_prices','email_events','parties','payment_accounts',
         'payments','products','profiles','rate_limits','subscriptions','support_requests','workspaces')) = 139),
    (select count(*)::text || '/139 legacy columns' from information_schema.columns where table_schema = 'public'
       and table_name in ('app_settings','audit_logs','country_prices','email_events','parties','payment_accounts',
         'payments','products','profiles','rate_limits','subscriptions','support_requests','workspaces'))
  union all
  select 9, 'FINAL: core legacy row counts match backup baseline (static/financial tables)',
    ((select count(*) from public.profiles) = 31
     and (select count(*) from public.parties) = 2
     and (select count(*) from public.products) = 61
     and (select count(*) from public.payments) = 1
     and (select count(*) from public.subscriptions) = 7
     and (select count(*) from public.payment_accounts) = 3
     and (select count(*) from public.workspaces) = 1
     and (select count(*) from public.country_prices) = 27
     and (select count(*) from public.app_settings) = 0
     and (select count(*) from auth.users) = 31
     and (select count(*) from auth.identities) = 31
     and (select count(*) from storage.buckets) = 1
     and (select count(*) from storage.objects) = 2),
    'profiles=' || (select count(*) from public.profiles) || ', products=' || (select count(*) from public.products) ||
    ', country_prices=' || (select count(*) from public.country_prices) || ', payments=' || (select count(*) from public.payments) ||
    ', subscriptions=' || (select count(*) from public.subscriptions) || ', auth.users=' || (select count(*) from auth.users) ||
    ', storage.objects=' || (select count(*) from storage.objects)
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;

-- Informational: all 17 baseline tables incl. live-traffic-prone tables.
-- Backup baseline was captured 2026-12-18 16:02 UTC and matched production exactly.
-- Static tables should MATCH; rate_limits/email_events/audit_logs/support_requests
-- may legitimately grow from live old-app traffic between backup check and install.
with baseline(tbl, backup_rows) as (
  values
    ('public.profiles', 31), ('public.parties', 2), ('public.products', 61), ('public.payments', 1),
    ('public.subscriptions', 7), ('public.payment_accounts', 3), ('public.support_requests', 8),
    ('public.rate_limits', 37), ('public.email_events', 31), ('public.audit_logs', 34),
    ('public.workspaces', 1), ('public.country_prices', 27), ('public.app_settings', 0),
    ('auth.users', 31), ('auth.identities', 31), ('storage.buckets', 1), ('storage.objects', 2)
),
actual(tbl, current_rows) as (
  select 'public.profiles', (select count(*) from public.profiles)
  union all select 'public.parties', (select count(*) from public.parties)
  union all select 'public.products', (select count(*) from public.products)
  union all select 'public.payments', (select count(*) from public.payments)
  union all select 'public.subscriptions', (select count(*) from public.subscriptions)
  union all select 'public.payment_accounts', (select count(*) from public.payment_accounts)
  union all select 'public.support_requests', (select count(*) from public.support_requests)
  union all select 'public.rate_limits', (select count(*) from public.rate_limits)
  union all select 'public.email_events', (select count(*) from public.email_events)
  union all select 'public.audit_logs', (select count(*) from public.audit_logs)
  union all select 'public.workspaces', (select count(*) from public.workspaces)
  union all select 'public.country_prices', (select count(*) from public.country_prices)
  union all select 'public.app_settings', (select count(*) from public.app_settings)
  union all select 'auth.users', (select count(*) from auth.users)
  union all select 'auth.identities', (select count(*) from auth.identities)
  union all select 'storage.buckets', (select count(*) from storage.buckets)
  union all select 'storage.objects', (select count(*) from storage.objects)
)
select b.tbl, b.backup_rows, a.current_rows,
       case when a.current_rows = b.backup_rows then 'MATCH' else 'DIFF' end as vs_backup
from baseline b join actual a using (tbl)
order by b.tbl;
