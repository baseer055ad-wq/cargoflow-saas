-- CargoFlow Phase 2 — READ-ONLY verification AFTER Migration 0008_public_access_policy_fix.sql
-- Run immediately after applying 0008, BEFORE applying 0009.
-- SELECT-only: no DDL/DML/SET. Expected result: every row = PASS.

with checks as (
  select 1 as ord, '0008: country_prices = prices_read_anon (anon) + prices_read_auth (authenticated), old prices_read removed'::text as check_name,
    ((select count(*) from pg_policies where schemaname = 'public' and tablename = 'country_prices') = 2
     and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'country_prices'
       and ((policyname = 'prices_read_anon' and array_to_string(roles, ',') = 'anon' and cmd = 'SELECT')
         or (policyname = 'prices_read_auth' and array_to_string(roles, ',') = 'authenticated' and cmd = 'SELECT'))) = 2) as passed,
    (select count(*)::text || '/2 expected policies' from pg_policies where schemaname = 'public' and tablename = 'country_prices') as detail
  union all
  select 2, '0008: payment_accounts = accounts_read_anon (anon) + accounts_read_auth (authenticated), old accounts_read removed',
    ((select count(*) from pg_policies where schemaname = 'public' and tablename = 'payment_accounts') = 2
     and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'payment_accounts'
       and ((policyname = 'accounts_read_anon' and array_to_string(roles, ',') = 'anon' and cmd = 'SELECT')
         or (policyname = 'accounts_read_auth' and array_to_string(roles, ',') = 'authenticated' and cmd = 'SELECT'))) = 2),
    (select count(*)::text || '/2 expected policies' from pg_policies where schemaname = 'public' and tablename = 'payment_accounts')
  union all
  select 3, '0008: app_settings has only app_settings_read_auth (authenticated SELECT)',
    ((select count(*) from pg_policies where schemaname = 'public' and tablename = 'app_settings') = 1
     and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'app_settings'
       and policyname = 'app_settings_read_auth' and array_to_string(roles, ',') = 'authenticated' and cmd = 'SELECT') = 1),
    (select count(*)::text || '/1 expected policy' from pg_policies where schemaname = 'public' and tablename = 'app_settings')
  union all
  select 4, '0008: audit_logs has only audit_logs_read_auth (authenticated SELECT)',
    ((select count(*) from pg_policies where schemaname = 'public' and tablename = 'audit_logs') = 1
     and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'audit_logs'
       and policyname = 'audit_logs_read_auth' and array_to_string(roles, ',') = 'authenticated' and cmd = 'SELECT') = 1),
    (select count(*)::text || '/1 expected policy' from pg_policies where schemaname = 'public' and tablename = 'audit_logs')
  union all
  select 5, '0008: email_events has only email_events_read_auth (authenticated SELECT)',
    ((select count(*) from pg_policies where schemaname = 'public' and tablename = 'email_events') = 1
     and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'email_events'
       and policyname = 'email_events_read_auth' and array_to_string(roles, ',') = 'authenticated' and cmd = 'SELECT') = 1),
    (select count(*)::text || '/1 expected policy' from pg_policies where schemaname = 'public' and tablename = 'email_events')
  union all
  select 6, '0008: rate_limits has 0 policies (service_role only)',
    ((select count(*) from pg_policies where schemaname = 'public' and tablename = 'rate_limits') = 0),
    (select count(*)::text || ' policies' from pg_policies where schemaname = 'public' and tablename = 'rate_limits')
  union all
  select 7, '0008: anon policies use is_active without calling is_admin; auth policies include is_admin',
    ((select count(*) from pg_policies
       where schemaname = 'public'
         and ((tablename = 'country_prices' and policyname = 'prices_read_anon')
           or (tablename = 'payment_accounts' and policyname = 'accounts_read_anon'))
         and qual ilike '%is_active%' and qual not ilike '%is_admin%') = 2
     and (select count(*) from pg_policies
       where schemaname = 'public'
         and ((tablename = 'country_prices' and policyname = 'prices_read_auth')
           or (tablename = 'payment_accounts' and policyname = 'accounts_read_auth'))
         and qual ilike '%is_admin%') = 2),
    'anon is_active-only / auth is_admin fallback checked'
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;
