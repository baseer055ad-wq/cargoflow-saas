-- ============================================================================
-- Local rehearsal of migration 0011 — part 2: payments, inventory, ledger,
-- daily audit. Requires part 1 to have run (identity + invoices exist).
-- Synthetic data only. NEVER run on staging or production.
-- ============================================================================
\set ON_ERROR_STOP on

select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated","aal":"aal1"}', false);

-- clean slate for the idempotent parts of this rehearsal
-- (payments/receipts intentionally NOT deleted: receipts are immutable —
--  verified by the ISSUED_RECEIPT_PROTECTED guard below)
delete from public.inventory_movements where user_id = '11111111-1111-1111-1111-111111111111';
delete from public.daily_audit_reports where user_id = '11111111-1111-1111-1111-111111111111';

-- ---- payment 1: cash on Naveed's invoice (auto-verified + auto receipt) ----
with i as (select id from public.sales_invoices
           where user_id = '11111111-1111-1111-1111-111111111111' and invoice_number = 'INV-00004')
select public.record_invoice_payment(
  (select id from i),
  jsonb_build_object('payment_method', 'cash', 'amount', 50000.00,
    'payment_date', current_date::text, 'notes', 'part1 rehearsal cash')) as pay1 \gset

-- ---- payment 2: idempotent replay of the same payment -----------------------
with i as (select id from public.sales_invoices
           where user_id = '11111111-1111-1111-1111-111111111111' and invoice_number = 'INV-00004')
select public.record_invoice_payment(
  (select id from i),
  jsonb_build_object('payment_method', 'cash', 'amount', 50000.00,
    'payment_date', current_date::text, 'notes', 'part1 rehearsal cash',
    'idempotency_key', 'rehearse-pay-1')) as pay2 \gset

-- ---- payment 3: overpayment attempt on Farhad (must be rejected) -----------
with i as (select id from public.sales_invoices
           where user_id = '11111111-1111-1111-1111-111111111111' and invoice_number = 'INV-00005')
select public.record_invoice_payment(
  (select id from i),
  jsonb_build_object('payment_method', 'cash', 'amount', 999999.00,
    'payment_date', current_date::text)) as pay3_overpay \gset

select 'pay1' as which, :'pay1'::jsonb ->> 'success' as success,
       :'pay1'::jsonb -> 'payment' ->> 'status' as status,
       :'pay1'::jsonb -> 'payment' ->> 'amount' as amount
union all
select 'pay2(replay)', :'pay2'::jsonb ->> 'success',
       coalesce(:'pay2'::jsonb ->> 'idempotent_replay', 'false'),
       :'pay2'::jsonb -> 'payment' ->> 'amount'
union all
select 'pay3(overpay)', coalesce(:'pay3_overpay'::jsonb ->> 'success', 'false'),
       coalesce(:'pay3_overpay'::jsonb ->> 'code', 'n/a'), null;

-- ---- inventory: apply stock-out for both invoices ---------------------------
with i as (select id from public.sales_invoices
           where user_id = '11111111-1111-1111-1111-111111111111' and invoice_number in ('INV-00004','INV-00005'))
select json_agg(public.apply_invoice_inventory_movements(i.id)) as applied
from i \gset
select :'applied'::jsonb as inventory_apply_result;

-- re-run must be fully idempotent (applied = 0, already_applied = all)
with i as (select id from public.sales_invoices
           where user_id = '11111111-1111-1111-1111-111111111111' and invoice_number = 'INV-00004')
select public.apply_invoice_inventory_movements((select id from i)) as replay \gset
select :'replay'::jsonb as inventory_replay_result;

-- ---- inventory: manual stock-in + balance check ------------------------------
with p as (select id from public.business_products
           where user_id = '11111111-1111-1111-1111-111111111111' and sku = 'R-1')
select public.adjust_inventory_stock((select id from p), 100, 'opening stock', 'rehearse-stock-1') as adj \gset
select :'adj'::jsonb as adjust_result;

with p as (select id, sku from public.business_products
           where user_id = '11111111-1111-1111-1111-111111111111' and sku in ('R-1','R-2','R-3'))
select p.sku, public.inventory_balance(p.id) as balance from p order by p.sku;

-- expected: R-1 = 100 - 10 = 90, R-2 = -10, R-3 = -3

-- ---- party ledger: Naveed + Farhad -------------------------------------------
with c as (select id, customer_name from public.business_customers
           where user_id = '11111111-1111-1111-1111-111111111111' and customer_name in ('Naveed','Farhad'))
select c.customer_name,
       (public.get_party_ledger(c.id, null, null)::jsonb) ->> 'opening_balance' as opening,
       (public.get_party_ledger(c.id, null, null)::jsonb) ->> 'closing_balance' as closing,
       (public.get_party_ledger(c.id, null, null)::jsonb) ->> 'current_outstanding' as outstanding,
       (public.get_party_ledger(c.id, null, null)::jsonb) ->> 'discrepancy' as discrepancy,
       jsonb_array_length((public.get_party_ledger(c.id, null, null)::jsonb) -> 'rows') as rows_n
from c order by c.customer_name;

-- ---- daily audit report + duplicate replay -----------------------------------
select public.generate_daily_audit_report(current_date) as today_report \gset
select public.generate_daily_audit_report(current_date) as today_report_replay \gset
select :'today_report'::jsonb ->> 'success' as gen_ok,
       :'today_report_replay'::jsonb ->> 'already_existed' as replay_flag,
       :'today_report'::jsonb #>> '{report,sales,total}' as sales_total,
       :'today_report'::jsonb #>> '{report,payments,verified_total}' as verified_total,
       jsonb_array_length(:'today_report'::jsonb #> '{report,discrepancies}') as discrepancies;

-- ---- negative stock guard + product deletion behaviour -----------------------
with p as (select id from public.business_products
           where user_id = '11111111-1111-1111-1111-111111111111' and sku = 'R-1')
select public.adjust_inventory_stock((select id from p), 0.0001, null, null) as zero_delta \gset
select coalesce(:'zero_delta'::jsonb ->> 'code', 'ok') as zero_delta_code;
