-- CargoFlow Phase 2 — READ-ONLY verification AFTER Migration 0006_business_retail_permission_fix.sql
-- Run immediately after applying 0006, BEFORE applying 0007.
-- SELECT-only: no DDL/DML/SET. Expected result: every row = PASS.

with checks as (
  select 1 as ord, '0006: authenticated full DML on 8 owner-scoped business tables'::text as check_name,
    ((select count(*) from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts']) as t(name)
      where has_table_privilege('authenticated', format('public.%I', t.name), 'SELECT')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'INSERT')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'UPDATE')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'DELETE')) = 8) as passed,
    (select count(*)::text || '/8 full DML' from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts']) as t(name)
      where has_table_privilege('authenticated', format('public.%I', t.name), 'SELECT')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'INSERT')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'UPDATE')
        and has_table_privilege('authenticated', format('public.%I', t.name), 'DELETE')) as detail
  union all
  select 2, '0006: authenticated on tron_payment_quotes has SELECT+INSERT only (no UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER)',
    (has_table_privilege('authenticated', 'public.tron_payment_quotes', 'SELECT')
     and has_table_privilege('authenticated', 'public.tron_payment_quotes', 'INSERT')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'UPDATE')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'DELETE')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'TRUNCATE')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'REFERENCES')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'TRIGGER')),
    'SELECT+INSERT only'
  union all
  select 3, '0006: authenticated on currency_rate_snapshots has SELECT only',
    (has_table_privilege('authenticated', 'public.currency_rate_snapshots', 'SELECT')
     and not has_table_privilege('authenticated', 'public.currency_rate_snapshots', 'INSERT')
     and not has_table_privilege('authenticated', 'public.currency_rate_snapshots', 'UPDATE')
     and not has_table_privilege('authenticated', 'public.currency_rate_snapshots', 'DELETE')
     and not has_table_privilege('authenticated', 'public.currency_rate_snapshots', 'TRUNCATE')
     and not has_table_privilege('authenticated', 'public.currency_rate_snapshots', 'REFERENCES')
     and not has_table_privilege('authenticated', 'public.currency_rate_snapshots', 'TRIGGER')),
    'SELECT only'
  union all
  select 4, '0006: authenticated has zero privileges on tron_wallet_config and tron_wallet_audit_log',
    ((select count(*) from unnest(array['tron_wallet_config','tron_wallet_audit_log']) as t(name)
      where has_table_privilege('authenticated', format('public.%I', t.name), 'SELECT')
         or has_table_privilege('authenticated', format('public.%I', t.name), 'INSERT')
         or has_table_privilege('authenticated', format('public.%I', t.name), 'UPDATE')
         or has_table_privilege('authenticated', format('public.%I', t.name), 'DELETE')
         or has_table_privilege('authenticated', format('public.%I', t.name), 'TRUNCATE')
         or has_table_privilege('authenticated', format('public.%I', t.name), 'REFERENCES')
         or has_table_privilege('authenticated', format('public.%I', t.name), 'TRIGGER')) = 0),
    '0/2 have privileges'
  union all
  select 5, '0006: authenticated has no TRUNCATE/REFERENCES/TRIGGER on any of the 12 business tables',
    ((select count(*) from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts','tron_payment_quotes','currency_rate_snapshots',
        'tron_wallet_config','tron_wallet_audit_log']) as t(name)
      where has_table_privilege('authenticated', format('public.%I', t.name), 'TRUNCATE')
         or has_table_privilege('authenticated', format('public.%I', t.name), 'REFERENCES')
         or has_table_privilege('authenticated', format('public.%I', t.name), 'TRIGGER')) = 0),
    '0/12 excessive privileges'
  union all
  select 6, '0006: anon has zero privileges on all 12 business tables',
    ((select count(*) from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts','tron_payment_quotes','currency_rate_snapshots',
        'tron_wallet_config','tron_wallet_audit_log']) as t(name)
      where has_table_privilege('anon', format('public.%I', t.name), 'SELECT')
         or has_table_privilege('anon', format('public.%I', t.name), 'INSERT')
         or has_table_privilege('anon', format('public.%I', t.name), 'UPDATE')
         or has_table_privilege('anon', format('public.%I', t.name), 'DELETE')
         or has_table_privilege('anon', format('public.%I', t.name), 'TRUNCATE')
         or has_table_privilege('anon', format('public.%I', t.name), 'REFERENCES')
         or has_table_privilege('anon', format('public.%I', t.name), 'TRIGGER')) = 0),
    '0/12 anon privileges'
  union all
  select 7, '0006: service_role has full DML on all 12 business tables',
    ((select count(*) from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts','tron_payment_quotes','currency_rate_snapshots',
        'tron_wallet_config','tron_wallet_audit_log']) as t(name)
      where has_table_privilege('service_role', format('public.%I', t.name), 'SELECT')
        and has_table_privilege('service_role', format('public.%I', t.name), 'INSERT')
        and has_table_privilege('service_role', format('public.%I', t.name), 'UPDATE')
        and has_table_privilege('service_role', format('public.%I', t.name), 'DELETE')) = 12),
    (select count(*)::text || '/12 service_role full DML' from unnest(array['business_settings','business_payment_accounts','business_customers','business_products',
        'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts','tron_payment_quotes','currency_rate_snapshots',
        'tron_wallet_config','tron_wallet_audit_log']) as t(name)
      where has_table_privilege('service_role', format('public.%I', t.name), 'SELECT')
        and has_table_privilege('service_role', format('public.%I', t.name), 'INSERT')
        and has_table_privilege('service_role', format('public.%I', t.name), 'UPDATE')
        and has_table_privilege('service_role', format('public.%I', t.name), 'DELETE'))
  union all
  select 8, '0006: default privileges for postgres in public: no anon/authenticated, service_role DML',
    exists (
      select 1
      from pg_default_acl d
      join pg_roles r on r.oid = d.defaclrole
      join pg_namespace n on n.oid = d.defaclnamespace
      where r.rolname = 'postgres' and n.nspname = 'public' and d.defaclobjtype = 'r'
        and not exists (
          select 1 from aclexplode(d.defaclacl) a
          join pg_roles gr on gr.oid = a.grantee
          where gr.rolname in ('anon','authenticated')
        )
        and (
          select count(distinct a.privilege_type)
          from aclexplode(d.defaclacl) a
          join pg_roles gr on gr.oid = a.grantee
          where gr.rolname = 'service_role'
            and a.privilege_type in ('SELECT','INSERT','UPDATE','DELETE')
        ) = 4
    ),
    'postgres/public tables default ACL hardened'
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;
