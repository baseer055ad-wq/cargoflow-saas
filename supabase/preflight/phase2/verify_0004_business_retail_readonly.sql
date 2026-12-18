-- CargoFlow Phase 2 — READ-ONLY verification AFTER Migration 0004_business_retail.sql
-- Run immediately after applying 0004, BEFORE applying 0005.
-- SELECT-only: no DDL/DML/SET. Expected result: every row = PASS.

with checks as (
  select 1 as ord, '0004: 12 business tables exist'::text as check_name,
    ((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and c.relname in ('business_settings','business_payment_accounts','business_customers','business_products',
                           'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts',
                           'tron_payment_quotes','tron_wallet_config','tron_wallet_audit_log','currency_rate_snapshots')) = 12) as passed,
    (select count(*)::text || '/12 present' from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and c.relname in ('business_settings','business_payment_accounts','business_customers','business_products',
                           'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts',
                           'tron_payment_quotes','tron_wallet_config','tron_wallet_audit_log','currency_rate_snapshots')) as detail
  union all
  select 2, '0004: RLS enabled on all 12 new business tables',
    ((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
         and c.relname in ('business_settings','business_payment_accounts','business_customers','business_products',
                           'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts',
                           'tron_payment_quotes','tron_wallet_config','tron_wallet_audit_log','currency_rate_snapshots')) = 12),
    (select count(*)::text || '/12 RLS enabled' from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
         and c.relname in ('business_settings','business_payment_accounts','business_customers','business_products',
                           'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts',
                           'tron_payment_quotes','tron_wallet_config','tron_wallet_audit_log','currency_rate_snapshots'))
  union all
  select 3, '0004: 39 RLS policies created on the 12 business tables',
    ((select count(*) from pg_policies where schemaname = 'public'
       and tablename in ('business_settings','business_payment_accounts','business_customers','business_products',
                         'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts',
                         'tron_payment_quotes','tron_wallet_config','tron_wallet_audit_log','currency_rate_snapshots')) = 39),
    (select count(*)::text || '/39 policies' from pg_policies where schemaname = 'public'
       and tablename in ('business_settings','business_payment_accounts','business_customers','business_products',
                         'sales_invoices','sales_invoice_lines','invoice_payments','payment_receipts',
                         'tron_payment_quotes','tron_wallet_config','tron_wallet_audit_log','currency_rate_snapshots'))
  union all
  select 4, '0004: 10 updated_at trigger bindings exist',
    ((select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal
         and t.tgname in ('business_settings_updated','business_payment_accounts_updated','business_customers_updated',
                          'business_products_updated','sales_invoices_updated','sales_invoice_lines_updated',
                          'invoice_payments_updated','payment_receipts_updated','tron_payment_quotes_updated',
                          'tron_wallet_config_updated')) = 10),
    (select count(*)::text || '/10 triggers' from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and not t.tgisinternal
         and t.tgname in ('business_settings_updated','business_payment_accounts_updated','business_customers_updated',
                          'business_products_updated','sales_invoices_updated','sales_invoice_lines_updated',
                          'invoice_payments_updated','payment_receipts_updated','tron_payment_quotes_updated',
                          'tron_wallet_config_updated'))
  union all
  select 5, '0004: 8 business helper functions exist',
    ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and p.proname in ('set_updated_at','get_next_invoice_number','increment_invoice_counter',
                           'get_next_payment_number','get_next_receipt_number','recalculate_invoice_totals',
                           'recalculate_customer_balance','verify_tron_transaction')) = 8),
    (select count(*)::text || '/8 functions' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and p.proname in ('set_updated_at','get_next_invoice_number','increment_invoice_counter',
                           'get_next_payment_number','get_next_receipt_number','recalculate_invoice_totals',
                           'recalculate_customer_balance','verify_tron_transaction'))
  union all
  select 6, '0004: key business columns exist',
    ((select count(*) from information_schema.columns
       where table_schema = 'public'
         and (table_name, column_name) in (
           ('business_settings','business_name'), ('business_settings','invoice_prefix'),
           ('business_payment_accounts','bank_name'), ('business_customers','customer_name'),
           ('business_products','product_name'), ('sales_invoices','invoice_number'),
           ('sales_invoices','payment_status'), ('sales_invoice_lines','invoice_id'),
           ('invoice_payments','payment_number'), ('payment_receipts','receipt_number'),
           ('tron_payment_quotes','tx_id'), ('tron_wallet_config','wallet_address'),
           ('tron_wallet_audit_log','action'), ('currency_rate_snapshots','base_currency'),
           ('sales_invoices','grand_total'))) = 15),
    (select count(*)::text || '/15 key columns' from information_schema.columns
       where table_schema = 'public'
         and (table_name, column_name) in (
           ('business_settings','business_name'), ('business_settings','invoice_prefix'),
           ('business_payment_accounts','bank_name'), ('business_customers','customer_name'),
           ('business_products','product_name'), ('sales_invoices','invoice_number'),
           ('sales_invoices','payment_status'), ('sales_invoice_lines','invoice_id'),
           ('invoice_payments','payment_number'), ('payment_receipts','receipt_number'),
           ('tron_payment_quotes','tx_id'), ('tron_wallet_config','wallet_address'),
           ('tron_wallet_audit_log','action'), ('currency_rate_snapshots','base_currency'),
           ('sales_invoices','grand_total')))
  union all
  select 7, '0004: default TRON wallet seed row present (1 active row)',
    ((select count(*) from public.tron_wallet_config where is_active = true) = 1),
    (select count(*)::text || ' active row(s)' from public.tron_wallet_config where is_active = true)
)
select check_name, case when passed then 'PASS' else 'FAIL' end as status, detail
from checks
order by ord;
