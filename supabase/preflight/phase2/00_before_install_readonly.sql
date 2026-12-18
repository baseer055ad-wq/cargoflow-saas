-- CargoFlow Phase 2 — READ-ONLY pre-install state check
-- Run in production SQL Editor BEFORE applying 0004.
-- SELECT-only: no DDL/DML/SET. Expected result: every row = PASS.
-- Baseline captured 2026-12-18 (backup + freshness check at 16:02 UTC).

with checks as (
  select 1 as ord, 'PRE: 0009/0010 target tables absent'::text as check_name,
    ((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and c.relname in ('sales_invoices','invoice_payments','payment_receipts','business_settings')) = 0) as passed,
    (select count(*)::text || '/0 present' from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and c.relname in ('sales_invoices','invoice_payments','payment_receipts','business_settings')) as detail
  union all
  select 2, 'PRE: public base tables = 13',
    ((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r') = 13),
    (select count(*)::text || '/13' from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r')
  union all
  select 3, 'PRE: public functions = 19',
    ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f') = 19),
    (select count(*)::text || '/19' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f')
  union all
  select 4, 'PRE: public RLS policies = 23',
    ((select count(*) from pg_policies where schemaname = 'public') = 23),
    (select count(*)::text || '/23' from pg_policies where schemaname = 'public')
  union all
  select 5, 'PRE: 0009/0010 RPC signatures absent',
    (to_regprocedure('public.record_invoice_payment(uuid,jsonb)') is null
     and to_regprocedure('public.verify_invoice_payment(uuid,text)') is null
     and to_regprocedure('public.create_invoice_with_lines(jsonb,jsonb)') is null
     and to_regprocedure('public.payment_workspace_today_0010(uuid,uuid,text)') is null
     and to_regprocedure('public.is_payment_timezone_valid_0010(text)') is null),
    'target RPCs absent'
  union all
  select 6, 'PRE: production extension versions match backup',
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
  select 7, 'PRE: required Supabase roles exist (anon/authenticated/service_role/postgres)',
    (to_regrole('anon') is not null and to_regrole('authenticated') is not null
     and to_regrole('service_role') is not null and to_regrole('postgres') is not null),
    'roles checked'
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;
