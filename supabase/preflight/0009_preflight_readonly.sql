-- ============================================================================
-- Migration 0009 preflight — READ-ONLY consistency audit
-- ============================================================================
-- Run this against staging BEFORE applying
--   supabase/migrations/0009_invoice_edit_atomic_final.sql.
--
-- This file contains SELECT statements only. It never modifies, repairs or
-- deletes historical records. Review every non-empty result with the business
-- owner before deciding how to correct it (corrections must be recorded through
-- the audited application workflows, not by this audit).
--
-- Recommended execution: a read-only/service-role SQL session on staging.
-- An empty result set for every query below means no historical
-- inconsistencies were detected.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Summary: one row per check, showing how many issues exist
-- ----------------------------------------------------------------------------
with checks as (
  select 'verified payment missing receipt' as check_name, count(*)::bigint as issues
  from public.invoice_payments p
  where p.status = 'verified'
    and not exists (select 1 from public.payment_receipts r where r.payment_id = p.id)

  union all
  select 'receipt linked to missing / non-verified payment', count(*)::bigint
  from public.payment_receipts r
  left join public.invoice_payments p on p.id = r.payment_id
  where p.id is null or p.status <> 'verified'

  union all
  select 'receipt does not match its payment (invoice/amount/method)', count(*)::bigint
  from public.payment_receipts r
  join public.invoice_payments p on p.id = r.payment_id
  where p.invoice_id <> r.invoice_id
     or round(p.amount, 2) <> round(r.amount_received, 2)
     or p.payment_method <> r.payment_method

  union all
  select 'duplicate receipt links per payment', count(*)::bigint
  from (
    select payment_id
    from public.payment_receipts
    where payment_id is not null
    group by payment_id
    having count(*) > 1
  ) d

  union all
  select 'invoice amount_paid differs from verified-payment ledger', count(*)::bigint
  from public.sales_invoices i
  where round(coalesce(i.amount_paid, 0), 2) <> round(coalesce((
      select sum(p.amount) from public.invoice_payments p
      where p.invoice_id = i.id and p.status = 'verified'
    ), 0), 2)

  union all
  select 'invoice remaining_balance inconsistent', count(*)::bigint
  from public.sales_invoices i
  where round(coalesce(i.remaining_balance, 0), 2) <> round(
      coalesce(i.grand_total, 0) + coalesce(i.previous_balance, 0)
      - coalesce(i.amount_paid, 0), 2)

  union all
  select 'invoice payment_status inconsistent', count(*)::bigint
  from public.sales_invoices i
  where (
      round(coalesce(i.remaining_balance, 0), 2) <= 0.005 and i.payment_status <> 'paid'
    ) or (
      round(coalesce(i.remaining_balance, 0), 2) > 0.005
      and coalesce(i.amount_paid, 0) > 0 and i.payment_status <> 'partial'
    ) or (
      round(coalesce(i.remaining_balance, 0), 2) > 0.005
      and coalesce(i.amount_paid, 0) = 0 and i.payment_status not in ('unpaid', 'overdue')
    )

  union all
  select 'line totals differ from canonical line math', count(*)::bigint
  from (
    select l.id
    from public.sales_invoice_lines l
    cross join lateral (
      select round(l.quantity * l.unit_price, 2) as amount
    ) a
    cross join lateral (
      select case
        when l.discount_type = 'percentage'
          then round(a.amount * coalesce(l.discount_percentage, 0) / 100.0, 2)
        when l.discount_type = 'fixed'
          then round(coalesce(l.discount_fixed, 0), 2)
        else 0
      end as discount
    ) d
    cross join lateral (
      select round((a.amount - d.discount) * coalesce(l.tax_percentage, 0) / 100.0, 2) as tax
    ) t
    where round(coalesce(l.line_discount, 0), 2) <> d.discount
       or round(coalesce(l.line_tax, 0), 2) <> t.tax
       or round(coalesce(l.line_total, 0), 2)
          <> round(a.amount - d.discount + t.tax, 2)
  ) bad_lines

  union all
  select 'invoice header differs from line-derived totals', count(*)::bigint
  from (
    select i.id, i.subtotal, i.discount_type, i.discount_value, i.total_discount,
           i.total_tax, i.delivery_charges, i.additional_charges, i.grand_total,
           round(coalesce(sum(round(l.quantity * l.unit_price, 2)), 0), 2) as line_subtotal,
           round(coalesce(sum(case
             when l.discount_type = 'percentage'
               then round(round(l.quantity * l.unit_price, 2) * coalesce(l.discount_percentage, 0) / 100.0, 2)
             when l.discount_type = 'fixed'
               then round(coalesce(l.discount_fixed, 0), 2)
             else 0 end), 0), 2) as line_discounts,
           round(coalesce(sum(case
             when l.discount_type = 'percentage'
               then round((round(l.quantity * l.unit_price, 2)
                     - round(round(l.quantity * l.unit_price, 2) * coalesce(l.discount_percentage, 0) / 100.0, 2))
                     * coalesce(l.tax_percentage, 0) / 100.0, 2)
             when l.discount_type = 'fixed'
               then round((round(l.quantity * l.unit_price, 2) - round(coalesce(l.discount_fixed, 0), 2))
                     * coalesce(l.tax_percentage, 0) / 100.0, 2)
             else round(round(l.quantity * l.unit_price, 2) * coalesce(l.tax_percentage, 0) / 100.0, 2)
           end), 0), 2) as line_taxes
    from public.sales_invoices i
    left join public.sales_invoice_lines l on l.invoice_id = i.id
    group by i.id
  ) h
  cross join lateral (
    select case
      when h.discount_type = 'percentage'
        then round(h.line_subtotal * coalesce(h.discount_value, 0) / 100.0, 2)
      when h.discount_type = 'fixed'
        then round(coalesce(h.discount_value, 0), 2)
      else 0
    end as invoice_discount
  ) d
  where round(coalesce(h.subtotal, 0), 2) <> h.line_subtotal
     or round(coalesce(h.total_discount, 0), 2) <> round(h.line_discounts + d.invoice_discount, 2)
     or round(coalesce(h.total_tax, 0), 2) <> h.line_taxes
     or round(coalesce(h.grand_total, 0), 2) <> round(
          h.line_subtotal - (h.line_discounts + d.invoice_discount) + h.line_taxes
          + coalesce(h.delivery_charges, 0) + coalesce(h.additional_charges, 0), 2)

  union all
  select 'customer outstanding_balance differs from open invoices', count(*)::bigint
  from public.business_customers c
  where round(coalesce(c.outstanding_balance, 0), 2) <> round(coalesce((
      select sum(si.remaining_balance) from public.sales_invoices si
      where si.customer_id = c.id
        and si.user_id = c.user_id
        and si.is_archived = false
    ), 0), 2)

  union all
  select 'payment business_settings differs from invoice', count(*)::bigint
  from public.invoice_payments p
  join public.sales_invoices i on i.id = p.invoice_id
  where p.business_settings_id <> i.business_settings_id

  union all
  select 'receipt business_settings differs from invoice', count(*)::bigint
  from public.payment_receipts r
  join public.sales_invoices i on i.id = r.invoice_id
  where r.business_settings_id <> i.business_settings_id

  union all
  select 'duplicate payment_number per business', count(*)::bigint
  from (
    select business_settings_id, payment_number
    from public.invoice_payments
    group by business_settings_id, payment_number
    having count(*) > 1
  ) d

  union all
  select 'duplicate receipt_number per business', count(*)::bigint
  from (
    select business_settings_id, receipt_number
    from public.payment_receipts
    group by business_settings_id, receipt_number
    having count(*) > 1
  ) d

  union all
  select 'duplicate line_number per invoice', count(*)::bigint
  from (
    select invoice_id, line_number
    from public.sales_invoice_lines
    group by invoice_id, line_number
    having count(*) > 1
  ) d
)
select check_name, issues
from checks
order by issues desc, check_name;

-- ----------------------------------------------------------------------------
-- 2. Verified payments without an issued receipt
-- ----------------------------------------------------------------------------
select p.id as payment_id, p.business_settings_id, p.invoice_id, p.payment_number,
       p.payment_date, p.amount, p.payment_method, p.status, p.verified_at
from public.invoice_payments p
where p.status = 'verified'
  and not exists (select 1 from public.payment_receipts r where r.payment_id = p.id)
order by p.business_settings_id, p.payment_date, p.payment_number;

-- ----------------------------------------------------------------------------
-- 3. Receipts linked to a missing or non-verified payment
-- ----------------------------------------------------------------------------
select r.id as receipt_id, r.business_settings_id, r.receipt_number, r.receipt_date,
       r.invoice_id, r.payment_id, r.amount_received,
       p.id is null as payment_missing, p.status as payment_status
from public.payment_receipts r
left join public.invoice_payments p on p.id = r.payment_id
where p.id is null or p.status <> 'verified'
order by r.business_settings_id, r.receipt_number;

-- ----------------------------------------------------------------------------
-- 4. Receipt / payment field mismatches
-- ----------------------------------------------------------------------------
select r.id as receipt_id, r.receipt_number,
       r.invoice_id as receipt_invoice_id, p.invoice_id as payment_invoice_id,
       r.amount_received, p.amount as payment_amount,
       r.payment_method as receipt_method, p.payment_method as payment_method,
       r.business_settings_id as receipt_business_id,
       p.business_settings_id as payment_business_id
from public.payment_receipts r
join public.invoice_payments p on p.id = r.payment_id
where p.invoice_id <> r.invoice_id
   or round(p.amount, 2) <> round(r.amount_received, 2)
   or p.payment_method <> r.payment_method
   or p.business_settings_id <> r.business_settings_id
order by r.business_settings_id, r.receipt_number;

-- ----------------------------------------------------------------------------
-- 5. Duplicate receipt links per payment (the new unique index will reject
--    these; they must be resolved manually before applying 0009)
-- ----------------------------------------------------------------------------
select r.payment_id, count(*) as receipt_count,
       array_agg(r.id order by r.created_at) as receipt_ids,
       array_agg(r.receipt_number order by r.created_at) as receipt_numbers
from public.payment_receipts r
where r.payment_id is not null
group by r.payment_id
having count(*) > 1
order by receipt_count desc;

-- ----------------------------------------------------------------------------
-- 6. Invoice amount_paid vs verified-payment ledger
-- ----------------------------------------------------------------------------
select i.id as invoice_id, i.business_settings_id, i.invoice_number,
       i.payment_status, i.grand_total, i.previous_balance,
       i.amount_paid as invoice_amount_paid,
       round(coalesce(sum(p.amount) filter (where p.status = 'verified'), 0), 2)
         as verified_payments_total,
       i.remaining_balance
from public.sales_invoices i
left join public.invoice_payments p on p.invoice_id = i.id
group by i.id
having round(coalesce(i.amount_paid, 0), 2) <> round(
  coalesce(sum(p.amount) filter (where p.status = 'verified'), 0), 2)
order by i.business_settings_id, i.invoice_date, i.invoice_number;

-- ----------------------------------------------------------------------------
-- 7. Invoice remaining_balance / payment_status inconsistencies
-- ----------------------------------------------------------------------------
select i.id as invoice_id, i.business_settings_id, i.invoice_number,
       i.grand_total, i.previous_balance, i.amount_paid, i.remaining_balance,
       round(coalesce(i.grand_total, 0) + coalesce(i.previous_balance, 0)
             - coalesce(i.amount_paid, 0), 2) as expected_remaining,
       i.payment_status,
       case
         when round(coalesce(i.remaining_balance, 0), 2) <= 0.005 then 'paid'
         when coalesce(i.amount_paid, 0) > 0 then 'partial'
         else 'unpaid/overdue'
       end as expected_status
from public.sales_invoices i
where round(coalesce(i.remaining_balance, 0), 2) <> round(
        coalesce(i.grand_total, 0) + coalesce(i.previous_balance, 0)
        - coalesce(i.amount_paid, 0), 2)
   or (round(coalesce(i.remaining_balance, 0), 2) <= 0.005 and i.payment_status <> 'paid')
   or (round(coalesce(i.remaining_balance, 0), 2) > 0.005
       and coalesce(i.amount_paid, 0) > 0 and i.payment_status <> 'partial')
   or (round(coalesce(i.remaining_balance, 0), 2) > 0.005
       and coalesce(i.amount_paid, 0) = 0 and i.payment_status not in ('unpaid', 'overdue'))
order by i.business_settings_id, i.invoice_date, i.invoice_number;

-- ----------------------------------------------------------------------------
-- 8. Line rows whose persisted discount/tax/total disagree with line math
-- ----------------------------------------------------------------------------
select l.id as line_id, l.invoice_id, l.line_number, l.product_name,
       l.quantity, l.unit_price, l.discount_type, l.discount_percentage,
       l.discount_fixed, l.tax_percentage,
       l.line_discount, l.line_tax, l.line_total,
       a.amount as expected_amount,
       d.discount as expected_discount,
       t.tax as expected_tax,
       round(a.amount - d.discount + t.tax, 2) as expected_total
from public.sales_invoice_lines l
cross join lateral (
  select round(l.quantity * l.unit_price, 2) as amount
) a
cross join lateral (
  select case
    when l.discount_type = 'percentage'
      then round(a.amount * coalesce(l.discount_percentage, 0) / 100.0, 2)
    when l.discount_type = 'fixed'
      then round(coalesce(l.discount_fixed, 0), 2)
    else 0
  end as discount
) d
cross join lateral (
  select round((a.amount - d.discount) * coalesce(l.tax_percentage, 0) / 100.0, 2) as tax
) t
where round(coalesce(l.line_discount, 0), 2) <> d.discount
   or round(coalesce(l.line_tax, 0), 2) <> t.tax
   or round(coalesce(l.line_total, 0), 2) <> round(a.amount - d.discount + t.tax, 2)
order by l.invoice_id, l.line_number;

-- ----------------------------------------------------------------------------
-- 9. Invoice headers whose totals disagree with the persisted line rows
-- ----------------------------------------------------------------------------
select i.id as invoice_id, i.business_settings_id, i.invoice_number,
       i.subtotal as header_subtotal, h.line_subtotal,
       i.total_discount as header_total_discount,
       round(h.line_discounts + d.invoice_discount, 2) as expected_total_discount,
       i.total_tax as header_total_tax, h.line_taxes,
       i.grand_total as header_grand_total,
       round(h.line_subtotal - (h.line_discounts + d.invoice_discount)
             + h.line_taxes + coalesce(i.delivery_charges, 0)
             + coalesce(i.additional_charges, 0), 2) as expected_grand_total
from public.sales_invoices i
left join (
  select l.invoice_id,
         round(coalesce(sum(round(l.quantity * l.unit_price, 2)), 0), 2) as line_subtotal,
         round(coalesce(sum(case
           when l.discount_type = 'percentage'
             then round(round(l.quantity * l.unit_price, 2)
                  * coalesce(l.discount_percentage, 0) / 100.0, 2)
           when l.discount_type = 'fixed'
             then round(coalesce(l.discount_fixed, 0), 2)
           else 0 end), 0), 2) as line_discounts,
         round(coalesce(sum(case
           when l.discount_type = 'percentage'
             then round((round(l.quantity * l.unit_price, 2)
                   - round(round(l.quantity * l.unit_price, 2)
                     * coalesce(l.discount_percentage, 0) / 100.0, 2))
                   * coalesce(l.tax_percentage, 0) / 100.0, 2)
           when l.discount_type = 'fixed'
             then round((round(l.quantity * l.unit_price, 2)
                   - round(coalesce(l.discount_fixed, 0), 2))
                   * coalesce(l.tax_percentage, 0) / 100.0, 2)
           else round(round(l.quantity * l.unit_price, 2)
                 * coalesce(l.tax_percentage, 0) / 100.0, 2)
         end), 0), 2) as line_taxes
  from public.sales_invoice_lines l
  group by l.invoice_id
) h on h.invoice_id = i.id
cross join lateral (
  select case
    when i.discount_type = 'percentage'
      then round(coalesce(h.line_subtotal, 0) * coalesce(i.discount_value, 0) / 100.0, 2)
    when i.discount_type = 'fixed'
      then round(coalesce(i.discount_value, 0), 2)
    else 0
  end as invoice_discount
) d
where round(coalesce(i.subtotal, 0), 2) <> coalesce(h.line_subtotal, 0)
   or round(coalesce(i.total_discount, 0), 2)
      <> round(coalesce(h.line_discounts, 0) + d.invoice_discount, 2)
   or round(coalesce(i.total_tax, 0), 2) <> coalesce(h.line_taxes, 0)
   or round(coalesce(i.grand_total, 0), 2) <> round(
        coalesce(h.line_subtotal, 0)
        - (coalesce(h.line_discounts, 0) + d.invoice_discount)
        + coalesce(h.line_taxes, 0)
        + coalesce(i.delivery_charges, 0)
        + coalesce(i.additional_charges, 0), 2)
order by i.business_settings_id, i.invoice_date, i.invoice_number;

-- ----------------------------------------------------------------------------
-- 10. Customer outstanding_balance vs open (non-archived) invoices
-- ----------------------------------------------------------------------------
select c.id as customer_id, c.business_settings_id, c.customer_name,
       c.outstanding_balance,
       round(coalesce(sum(i.remaining_balance) filter (where i.is_archived = false), 0), 2)
         as expected_outstanding
from public.business_customers c
left join public.sales_invoices i
  on i.customer_id = c.id and i.user_id = c.user_id
group by c.id
having round(coalesce(c.outstanding_balance, 0), 2) <> round(
  coalesce(sum(i.remaining_balance) filter (where i.is_archived = false), 0), 2)
order by c.business_settings_id, c.customer_name;

-- ----------------------------------------------------------------------------
-- 11. Tenant / identity inconsistencies between payments, receipts, invoices
-- ----------------------------------------------------------------------------
select 'payment' as entity, p.id, p.business_settings_id, p.invoice_id::text as invoice_id,
       i.business_settings_id as invoice_business_id, p.user_id
from public.invoice_payments p
join public.sales_invoices i on i.id = p.invoice_id
where p.business_settings_id <> i.business_settings_id
   or p.user_id <> i.user_id

union all

select 'receipt', r.id, r.business_settings_id, r.invoice_id::text,
       i.business_settings_id, r.user_id
from public.payment_receipts r
join public.sales_invoices i on i.id = r.invoice_id
where r.business_settings_id <> i.business_settings_id
   or r.user_id <> i.user_id
order by entity, business_settings_id;

-- ----------------------------------------------------------------------------
-- 12. Duplicate numbering (would indicate historical manual inserts)
-- ----------------------------------------------------------------------------
select 'payment_number' as kind, business_settings_id, payment_number as value, count(*) as copies
from public.invoice_payments
group by business_settings_id, payment_number
having count(*) > 1

union all

select 'receipt_number', business_settings_id, receipt_number, count(*)
from public.payment_receipts
group by business_settings_id, receipt_number
having count(*) > 1

union all

select 'invoice_number', business_settings_id, invoice_number, count(*)
from public.sales_invoices
group by business_settings_id, invoice_number
having count(*) > 1
order by kind, business_settings_id, value;

-- ----------------------------------------------------------------------------
-- 13. Non-positive amounts / impossible rows
-- ----------------------------------------------------------------------------
select 'payment amount <= 0' as issue, p.id, p.business_settings_id, p.invoice_id,
       p.amount::text as value
from public.invoice_payments p
where round(p.amount, 2) <= 0

union all

select 'receipt amount <= 0', r.id, r.business_settings_id, r.invoice_id,
       r.amount_received::text
from public.payment_receipts r
where round(r.amount_received, 2) <= 0

union all

select 'invoice total negative', i.id, i.business_settings_id, i.id,
       i.grand_total::text
from public.sales_invoices i
where round(i.grand_total, 2) < 0

union all

select 'line total negative', l.id, i.business_settings_id, l.invoice_id,
       l.line_total::text
from public.sales_invoice_lines l
join public.sales_invoices i on i.id = l.invoice_id
where round(l.line_total, 2) < 0
order by issue, business_settings_id;

-- ============================================================================
-- END PREFLIGHT (read-only). No records are modified by this file.
-- ============================================================================
