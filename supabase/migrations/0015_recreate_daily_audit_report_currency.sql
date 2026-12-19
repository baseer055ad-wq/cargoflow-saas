-- ============================================================================
-- Migration 0015: Recreate generate_daily_audit_report with currency
-- separation. Fixes the missing RPC on staging (function absent after
-- partial 0011 application) and makes the report currency-aware.
--
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) ONLY.
-- Production (jgbjrbozpcnihujgpvlm) must NOT receive this migration.
--
-- Financial-audit rule: different currencies are NEVER summed directly.
--   * sales.total / payments.*_total are NULL when the day spans >1 currency.
--   * Per-currency totals are emitted as currency_breakdown arrays:
--       [{ currency, invoice_count|count, total }]
--   * mixed_currency flag is true when invoices span >1 currency, payments
--     span >1 currency, or any payment's currency differs from its invoice's
--     currency (cross-currency settlement).
--   * Discrepancy 1 (paid_mismatch) compares per currency, never across.
--   * New discrepancy kind cross_currency_payment for FX-settled payments.
--
-- Idempotency preserved: stored report is returned unchanged on re-run.
-- No existing table/column is dropped or rewritten. Additive only.
-- ============================================================================

begin;

create or replace function public.generate_daily_audit_report(p_report_date date)
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_settings public.business_settings%rowtype;
  v_existing public.daily_audit_reports%rowtype;
  v_payload jsonb;
  v_invoice_count integer;
  v_invoice_total numeric(14,2);
  v_paid_count integer;
  v_verified_total numeric(14,2);
  v_pending_count integer;
  v_pending_total numeric(14,2);
  v_receipt_count integer;
  v_top_customers jsonb;
  v_discrepancies jsonb := '[]'::jsonb;
  v_report_id uuid;
  v_sales_currencies integer;
  v_payment_currencies integer;
  v_cross_currency integer;
  v_sales_breakdown jsonb;
  v_payments_breakdown jsonb;
  v_mixed boolean;
begin
  perform public.require_business_write_access();
  if p_report_date is null then
    return json_build_object('success', false, 'code', 'INVALID_DATE');
  end if;

  select * into v_settings from public.business_settings where user_id = auth.uid();
  if not found then
    return json_build_object('success', false, 'code', 'BUSINESS_SETTINGS_MISSING');
  end if;

  select * into v_existing from public.daily_audit_reports
    where user_id = auth.uid() and report_date = p_report_date;
  if found then
    return json_build_object('success', true, 'already_existed', true,
      'report', to_jsonb(v_existing));
  end if;

  -- ---- Sales: per-currency totals (never summed across currencies) --------
  select count(*), coalesce(sum(grand_total), 0),
         count(distinct currency)
    into v_invoice_count, v_invoice_total, v_sales_currencies
    from public.sales_invoices
    where user_id = auth.uid() and business_settings_id = v_settings.id
      and is_draft = false and invoice_date = p_report_date;

  select coalesce(jsonb_agg(jsonb_build_object(
           'currency', t.currency, 'invoice_count', t.cnt, 'total', t.tot
         ) order by t.tot desc), '[]'::jsonb)
    into v_sales_breakdown
    from (
      select currency, count(*) as cnt, sum(grand_total) as tot
      from public.sales_invoices
      where user_id = auth.uid() and business_settings_id = v_settings.id
        and is_draft = false and invoice_date = p_report_date
      group by currency
    ) t;

  -- ---- Payments: per-currency verified/pending totals ---------------------
  select count(*) filter (where status = 'verified'),
         coalesce(sum(amount) filter (where status = 'verified'), 0),
         count(*) filter (where status = 'pending'),
         coalesce(sum(amount) filter (where status = 'pending'), 0),
         count(distinct currency)
    into v_paid_count, v_verified_total, v_pending_count, v_pending_total,
         v_payment_currencies
    from public.invoice_payments
    where user_id = auth.uid() and payment_date = p_report_date;

  select coalesce(jsonb_agg(jsonb_build_object(
           'currency', t.currency, 'count', t.cnt, 'total', t.tot
         ) order by t.tot desc), '[]'::jsonb)
    into v_payments_breakdown
    from (
      select currency, count(*) as cnt, sum(amount) as tot
      from public.invoice_payments
      where user_id = auth.uid() and payment_date = p_report_date
      group by currency
    ) t;

  select count(*) into v_receipt_count
    from public.payment_receipts r
    join public.invoice_payments p on p.id = r.payment_id
    where r.user_id = auth.uid() and r.receipt_date = p_report_date;

  -- ---- Mixed-currency detection -------------------------------------------
  -- Cross-currency settlement: payment currency differs from invoice currency.
  select count(*) into v_cross_currency
    from public.invoice_payments p
    join public.sales_invoices i on i.id = p.invoice_id
    where p.user_id = auth.uid() and p.payment_date = p_report_date
      and p.currency is distinct from i.currency;

  v_mixed := (v_sales_currencies > 1) or (v_payment_currencies > 1)
             or (v_cross_currency > 0);

  -- ---- Top customers: grouped per (customer, currency) --------------------
  select coalesce(jsonb_agg(t), '[]'::jsonb) into v_top_customers
    from (
      select i.customer_id,
             coalesce(i.customer_name, c.customer_name) as customer_name,
             i.currency,
             sum(i.grand_total) as invoiced, sum(i.amount_paid) as paid,
             count(*) as invoices
        from public.sales_invoices i
        left join public.business_customers c on c.id = i.customer_id
        where i.user_id = auth.uid() and i.business_settings_id = v_settings.id
          and i.is_draft = false and i.invoice_date = p_report_date
        group by i.customer_id, coalesce(i.customer_name, c.customer_name), i.currency
        order by sum(i.grand_total) desc nulls last
        limit 20
    ) t;

  -- ---- Discrepancy checks (deterministic, currency-aware) -----------------
  -- 1) paid_mismatch: verified payments per currency must equal the invoice's
  --    amount_paid for the invoice currency. Payments in OTHER currencies are
  --    excluded from the comparison (they are reported as cross_currency).
  for v_report_id in
    select distinct i.id from public.sales_invoices i
    join public.invoice_payments p on p.invoice_id = i.id
    where i.user_id = auth.uid() and i.is_draft = false
      and p.payment_date = p_report_date
  loop
    if exists (
      select 1 from public.sales_invoices i
      where i.id = v_report_id
        and round(i.amount_paid, 2) <> round(coalesce((
              select sum(p.amount) from public.invoice_payments p
              where p.invoice_id = i.id and p.status = 'verified'
                and p.currency = i.currency), 0), 2)
    ) then
      v_discrepancies := v_discrepancies || jsonb_build_object(
        'kind', 'paid_mismatch', 'invoice_id', v_report_id,
        'detail', 'verified payments in the invoice currency differ from invoice amount_paid');
    end if;
  end loop;

  -- 2) cross_currency_payment: payment settled in a different currency than
  --    its invoice — needs an explicit FX rate before reconciliation.
  v_discrepancies := v_discrepancies || coalesce((
    select jsonb_agg(jsonb_build_object(
      'kind', 'cross_currency_payment', 'payment_id', p.id,
      'invoice_id', i.id, 'payment_currency', p.currency,
      'invoice_currency', i.currency, 'amount', p.amount,
      'detail', 'payment currency differs from invoice currency — FX conversion required'))
    from public.invoice_payments p
    join public.sales_invoices i on i.id = p.invoice_id
    where p.user_id = auth.uid() and p.payment_date = p_report_date
      and p.currency is distinct from i.currency
  ), '[]'::jsonb);

  -- 3) pending_payment_aged (unchanged)
  v_discrepancies := v_discrepancies || coalesce((
    select jsonb_agg(jsonb_build_object(
      'kind', 'pending_payment_aged', 'payment_id', p.id,
      'days_pending', (current_date - p.payment_date),
      'amount', p.amount, 'currency', p.currency)
    )
    from public.invoice_payments p
    join public.sales_invoices i on i.id = p.invoice_id
    where p.user_id = auth.uid() and p.status = 'pending'
      and p.payment_date < current_date - 7
  ), '[]'::jsonb);

  v_payload := jsonb_build_object(
    'report_date', p_report_date,
    'business_name', v_settings.business_name,
    'timezone', v_settings.timezone,
    'mixed_currency', v_mixed,
    'sales', jsonb_build_object(
      'invoice_count', v_invoice_count,
      -- NULL when mixed: a direct sum across currencies is never produced.
      'total', case when v_mixed then null else v_invoice_total end,
      'currency_breakdown', v_sales_breakdown),
    'payments', jsonb_build_object(
      'verified_count', v_paid_count,
      'verified_total', case when v_mixed then null else v_verified_total end,
      'pending_count', v_pending_count,
      'pending_total', case when v_mixed then null else v_pending_total end,
      'currency_breakdown', v_payments_breakdown),
    'receipts', jsonb_build_object('count', v_receipt_count),
    'top_customers', v_top_customers,
    'discrepancies', v_discrepancies
  );

  insert into public.daily_audit_reports (
    user_id, business_settings_id, report_date, status, payload
  ) values (
    auth.uid(), v_settings.id, p_report_date, 'generated', v_payload
  )
  on conflict (user_id, report_date) do nothing
  returning id into v_report_id;

  return json_build_object('success', true, 'already_existed', false,
    'report_id', v_report_id, 'report', v_payload);
end;
$$;

-- Grants: match the 0012/0013 pattern.
revoke all on function public.generate_daily_audit_report(date) from public, anon;
grant execute on function public.generate_daily_audit_report(date) to authenticated, service_role;

comment on function public.generate_daily_audit_report(date) is
  'Deterministic daily audit report. Currency-separated: never sums across currencies; emits currency_breakdown, mixed_currency flag, and cross_currency_payment discrepancies.';

commit;
