-- CargoFlow Phase 2 — READ-ONLY verification AFTER Migration 0007_core_permission_hardening.sql
-- Run immediately after applying 0007, BEFORE applying 0008.
-- SELECT-only: no DDL/DML/SET. Expected result: every row = PASS.

with checks as (
  select 1 as ord, '0007: service_role has ALL 7 privileges on 11 core tables'::text as check_name,
    ((select count(*)
      from unnest(array['profiles','country_prices','payments','subscriptions','payment_accounts','audit_logs',
                        'email_events','app_settings','workspaces','support_requests','rate_limits']) as t(name)
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where has_table_privilege('service_role', format('public.%I', t.name), p.priv)) = 77) as passed,
    (select count(*)::text || '/77 privilege pairs' from unnest(array['profiles','country_prices','payments','subscriptions','payment_accounts','audit_logs',
                        'email_events','app_settings','workspaces','support_requests','rate_limits']) as t(name)
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where has_table_privilege('service_role', format('public.%I', t.name), p.priv)) as detail
  union all
  select 2, '0007: authenticated has no privileges beyond the approved core-table matrix',
    ((select count(*)
      from unnest(array['profiles','country_prices','payments','subscriptions','payment_accounts','audit_logs',
                        'email_events','app_settings','workspaces','support_requests','rate_limits']) as t(name)
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where has_table_privilege('authenticated', format('public.%I', t.name), p.priv)
        and not (
          (t.name = 'profiles' and p.priv in ('SELECT','UPDATE')) or
          (t.name = 'payments' and p.priv in ('SELECT','UPDATE')) or
          (t.name = 'support_requests' and p.priv in ('SELECT','INSERT')) or
          (t.name in ('country_prices','subscriptions','payment_accounts') and p.priv = 'SELECT')
        )) = 0),
    'unexpected authenticated core-table privileges counted'
  union all
  select 3, '0007: authenticated holds all 9 approved core-table privileges',
    ((select count(*) from (values
        ('profiles','SELECT'), ('profiles','UPDATE'),
        ('payments','SELECT'), ('payments','UPDATE'),
        ('support_requests','SELECT'), ('support_requests','INSERT'),
        ('country_prices','SELECT'), ('subscriptions','SELECT'), ('payment_accounts','SELECT')
      ) as v(tbl, priv)
      where has_table_privilege('authenticated', format('public.%I', v.tbl), v.priv)) = 9),
    (select count(*)::text || '/9 approved pairs' from (values
        ('profiles','SELECT'), ('profiles','UPDATE'),
        ('payments','SELECT'), ('payments','UPDATE'),
        ('support_requests','SELECT'), ('support_requests','INSERT'),
        ('country_prices','SELECT'), ('subscriptions','SELECT'), ('payment_accounts','SELECT')
      ) as v(tbl, priv)
      where has_table_privilege('authenticated', format('public.%I', v.tbl), v.priv))
  union all
  select 4, '0007: anon has only SELECT on country_prices + payment_accounts across core tables',
    ((select count(*)
      from unnest(array['profiles','country_prices','payments','subscriptions','payment_accounts','audit_logs',
                        'email_events','app_settings','workspaces','support_requests','rate_limits']) as t(name)
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where has_table_privilege('anon', format('public.%I', t.name), p.priv)) = 2
     and has_table_privilege('anon', 'public.country_prices', 'SELECT')
     and has_table_privilege('anon', 'public.payment_accounts', 'SELECT')),
    (select count(*)::text || '/2 anon privilege pairs' from unnest(array['profiles','country_prices','payments','subscriptions','payment_accounts','audit_logs',
                        'email_events','app_settings','workspaces','support_requests','rate_limits']) as t(name)
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
      where has_table_privilege('anon', format('public.%I', t.name), p.priv))
  union all
  select 5, '0007: is_admin/is_owner/has_active_subscription/find_similar_* executable by authenticated + service_role, not anon',
    ((select count(*) from unnest(array[
        'public.is_admin()','public.is_owner()','public.has_active_subscription()',
        'public.find_similar_parties(text,text,text,text)','public.find_similar_products(text,text)']) as f(sig)
      where has_function_privilege('authenticated', f.sig, 'EXECUTE')
        and has_function_privilege('service_role', f.sig, 'EXECUTE')
        and not has_function_privilege('anon', f.sig, 'EXECUTE')) = 5),
    (select count(*)::text || '/5 functions' from unnest(array[
        'public.is_admin()','public.is_owner()','public.has_active_subscription()',
        'public.find_similar_parties(text,text,text,text)','public.find_similar_products(text,text)']) as f(sig)
      where has_function_privilege('authenticated', f.sig, 'EXECUTE')
        and has_function_privilege('service_role', f.sig, 'EXECUTE')
        and not has_function_privilege('anon', f.sig, 'EXECUTE'))
  union all
  select 6, '0007: trigger-only functions have no client or PUBLIC EXECUTE',
    ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and p.proname in ('protect_profile_privileges','handle_new_user','set_updated_at')
         and not exists (
           select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           where a.grantee = 0
         )
         and not has_function_privilege('anon', p.oid, 'EXECUTE')
         and not has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 3),
    (select count(*)::text || '/3 locked' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and p.proname in ('protect_profile_privileges','handle_new_user','set_updated_at')
         and not exists (
           select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           where a.grantee = 0
         )
         and not has_function_privilege('anon', p.oid, 'EXECUTE')
         and not has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  union all
  select 7, '0007: payments_update_admin policy exists and prices_read/accounts_read exist (pre-0008 stage)',
    ((select count(*) from pg_policies where schemaname = 'public'
       and ((tablename = 'payments' and policyname = 'payments_update_admin' and cmd = 'UPDATE')
         or (tablename = 'country_prices' and policyname = 'prices_read' and cmd = 'SELECT')
         or (tablename = 'payment_accounts' and policyname = 'accounts_read' and cmd = 'SELECT'))) = 3),
    (select count(*)::text || '/3 policies' from pg_policies where schemaname = 'public'
       and ((tablename = 'payments' and policyname = 'payments_update_admin' and cmd = 'UPDATE')
         or (tablename = 'country_prices' and policyname = 'prices_read' and cmd = 'SELECT')
         or (tablename = 'payment_accounts' and policyname = 'accounts_read' and cmd = 'SELECT')))
  union all
  select 8, '0007: authenticated on tron_payment_quotes = SELECT + UPDATE only',
    (has_table_privilege('authenticated', 'public.tron_payment_quotes', 'SELECT')
     and has_table_privilege('authenticated', 'public.tron_payment_quotes', 'UPDATE')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'INSERT')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'DELETE')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'TRUNCATE')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'REFERENCES')
     and not has_table_privilege('authenticated', 'public.tron_payment_quotes', 'TRIGGER')),
    'SELECT+UPDATE only'
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;
