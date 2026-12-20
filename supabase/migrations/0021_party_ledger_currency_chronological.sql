-- ============================================================================
-- Migration 0021: Currency-aware, genuinely chronological party ledger
--
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) ONLY.
-- Production (jgbjrbozpcnihujgpvlm) must NOT receive this migration.
--
-- Fixes:
--   1. The previous get_party_ledger appended all invoices and then all
--      payments, so running balances were not chronological even though the
--      function comment claimed an interleaved merge.
--   2. Running balances were computed across every invoice currency mixed
--      together (e.g. Export House has both PKR and USD invoices). Each
--      currency now has its own independent ledger with opening/closing
--      balances and running balance; currencies are never combined.
--   3. Date ranges compute the opening balance from transactions before
--      date_from and the closing balance from the window, and reconcile the
--      closing balance against the customer's stored outstanding balance only
--      for a single-currency customer when the window reaches today.
-- ============================================================================

begin;

create or replace function public.get_party_ledger(
  p_customer_id uuid,
  p_date_from date default null,
  p_date_to date default null
)
returns json
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_customer public.business_customers%rowtype;
  v_currencies text[];
  v_currency text;
  v_today date;
  v_window_end date;
  v_biz_tz text;

  v_running numeric(14,2);
  v_opening numeric(14,2);
  v_closing numeric(14,2);
  v_inv_before numeric(14,2);
  v_pay_before numeric(14,2);
  v_inv_window numeric(14,2);
  v_pay_window numeric(14,2);
  v_inv_after numeric(14,2);
  v_pay_after numeric(14,2);
  v_derived_all numeric(14,2);
  v_expected_closing numeric(14,2);
  v_comparison_target numeric(14,2);
  v_discrepancy numeric(14,2);

  v_ledgers jsonb := '[]'::jsonb;
  v_currency_rows jsonb;
  v_all_rows jsonb := '[]'::jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_ledger jsonb;
  v_row record;
  v_single_currency text;
  v_today_included boolean;
  v_opening_top numeric(14,2);
  v_closing_top numeric(14,2);
  v_discrepancy_top numeric(14,2);
begin
  if v_actor is null then
    return json_build_object('success', false, 'code', 'AUTH_REQUIRED');
  end if;

  if p_date_from is not null and p_date_to is not null and p_date_from > p_date_to then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'date_from cannot be after date_to');
  end if;

  select * into v_customer from public.business_customers
    where id = p_customer_id and user_id = v_actor;
  if not found then
    return json_build_object('success', false, 'code', 'CUSTOMER_NOT_FOUND');
  end if;

  v_biz_tz := public.workspace_timezone(v_customer.business_settings_id, v_actor, null);
  v_today := (now() at time zone v_biz_tz)::date;
  v_today_included := (p_date_to is null or p_date_to >= v_today);

  select coalesce(array_agg(distinct coalesce(nullif(trim(i.currency), ''), 'PKR') order by coalesce(nullif(trim(i.currency), ''), 'PKR')), '{}')
    into v_currencies
    from public.sales_invoices i
    where i.customer_id = p_customer_id
      and i.user_id = v_actor
      and i.business_settings_id = v_customer.business_settings_id
      and i.is_draft = false;

  -- ---- Per-currency independent ledgers -----------------------------------
  foreach v_currency in array v_currencies loop
    -- Balances before the requested window (opening balance).
    select coalesce(sum(i.grand_total), 0) into v_inv_before
      from public.sales_invoices i
      where i.customer_id = p_customer_id
        and i.user_id = v_actor
        and i.business_settings_id = v_customer.business_settings_id
        and i.is_draft = false
        and coalesce(nullif(trim(i.currency), ''), 'PKR') = v_currency
        and p_date_from is not null
        and i.invoice_date < p_date_from;

    select coalesce(sum(p.amount), 0) into v_pay_before
      from public.invoice_payments p
      join public.sales_invoices i on i.id = p.invoice_id
      where i.customer_id = p_customer_id
        and i.user_id = v_actor
        and i.business_settings_id = v_customer.business_settings_id
        and p.user_id = v_actor
        and p.business_settings_id = v_customer.business_settings_id
        and i.is_draft = false
        and p.status = 'verified'
        and coalesce(nullif(trim(i.currency), ''), 'PKR') = v_currency
        and p_date_from is not null
        and p.payment_date < p_date_from;

    v_opening := round(v_inv_before - v_pay_before, 2);
    v_running := v_opening;

    -- Window activity sums (for reconciliation / closing).
    select coalesce(sum(i.grand_total), 0) into v_inv_window
      from public.sales_invoices i
      where i.customer_id = p_customer_id
        and i.user_id = v_actor
        and i.business_settings_id = v_customer.business_settings_id
        and i.is_draft = false
        and coalesce(nullif(trim(i.currency), ''), 'PKR') = v_currency
        and (p_date_from is null or i.invoice_date >= p_date_from)
        and (p_date_to is null or i.invoice_date <= p_date_to);

    select coalesce(sum(p.amount), 0) into v_pay_window
      from public.invoice_payments p
      join public.sales_invoices i on i.id = p.invoice_id
      where i.customer_id = p_customer_id
        and i.user_id = v_actor
        and i.business_settings_id = v_customer.business_settings_id
        and p.user_id = v_actor
        and p.business_settings_id = v_customer.business_settings_id
        and i.is_draft = false
        and p.status = 'verified'
        and coalesce(nullif(trim(i.currency), ''), 'PKR') = v_currency
        and (p_date_from is null or p.payment_date >= p_date_from)
        and (p_date_to is null or p.payment_date <= p_date_to);

    -- Everything after the window (to derive the expected closing balance).
    select coalesce(sum(i.grand_total), 0) into v_inv_after
      from public.sales_invoices i
      where i.customer_id = p_customer_id
        and i.user_id = v_actor
        and i.business_settings_id = v_customer.business_settings_id
        and i.is_draft = false
        and coalesce(nullif(trim(i.currency), ''), 'PKR') = v_currency
        and p_date_to is not null
        and i.invoice_date > p_date_to;

    select coalesce(sum(p.amount), 0) into v_pay_after
      from public.invoice_payments p
      join public.sales_invoices i on i.id = p.invoice_id
      where i.customer_id = p_customer_id
        and i.user_id = v_actor
        and i.business_settings_id = v_customer.business_settings_id
        and p.user_id = v_actor
        and p.business_settings_id = v_customer.business_settings_id
        and i.is_draft = false
        and p.status = 'verified'
        and coalesce(nullif(trim(i.currency), ''), 'PKR') = v_currency
        and p_date_to is not null
        and p.payment_date > p_date_to;

    v_derived_all := round(v_inv_before + v_inv_window + v_inv_after - v_pay_before - v_pay_window - v_pay_after, 2);
    v_expected_closing := round(v_derived_all - (v_inv_after - v_pay_after), 2);

    -- True chronological interleave: invoices (debit) and verified payments
    -- (credit) ordered by transaction date, then creation time, then id.
    v_currency_rows := '[]'::jsonb;
    for v_row in
      select * from (
        select i.invoice_date as txn_date,
               i.created_at as txn_created_at,
               i.id as sort_id,
               'invoice' as kind,
               i.invoice_number as ref,
               i.id as invoice_id,
               null::uuid as payment_id,
               i.grand_total as debit,
               0::numeric as credit,
               i.payment_status as payment_status,
               null::text as method,
               i.customer_name as description
        from public.sales_invoices i
        where i.customer_id = p_customer_id
          and i.user_id = v_actor
          and i.business_settings_id = v_customer.business_settings_id
          and i.is_draft = false
          and coalesce(nullif(trim(i.currency), ''), 'PKR') = v_currency
          and (p_date_from is null or i.invoice_date >= p_date_from)
          and (p_date_to is null or i.invoice_date <= p_date_to)
        union all
        select p.payment_date as txn_date,
               p.created_at as txn_created_at,
               p.id as sort_id,
               'payment' as kind,
               p.payment_number as ref,
               i.id as invoice_id,
               p.id as payment_id,
               0::numeric as debit,
               p.amount as credit,
               p.status as payment_status,
               p.payment_method as method,
               p.transaction_reference as description
        from public.invoice_payments p
        join public.sales_invoices i on i.id = p.invoice_id
        where i.customer_id = p_customer_id
          and i.user_id = v_actor
          and i.business_settings_id = v_customer.business_settings_id
          and p.user_id = v_actor
          and p.business_settings_id = v_customer.business_settings_id
          and i.is_draft = false
          and p.status = 'verified'
          and coalesce(nullif(trim(i.currency), ''), 'PKR') = v_currency
          and (p_date_from is null or p.payment_date >= p_date_from)
          and (p_date_to is null or p.payment_date <= p_date_to)
      ) x
      order by x.txn_date, x.txn_created_at, x.sort_id, x.kind
    loop
      v_running := round(v_running + v_row.debit - v_row.credit, 2);
      v_currency_rows := v_currency_rows || jsonb_build_object(
        'kind', v_row.kind,
        'currency', v_currency,
        'date', v_row.txn_date,
        'created_at', v_row.txn_created_at,
        'id', v_row.sort_id,
        'ref', v_row.ref,
        'invoice_id', v_row.invoice_id,
        'payment_id', v_row.payment_id,
        'debit', round(v_row.debit, 2),
        'credit', round(v_row.credit, 2),
        'balance', v_running,
        'payment_status', v_row.payment_status,
        'method', v_row.method,
        'description', v_row.description
      );
      v_all_rows := v_all_rows || jsonb_build_array(jsonb_build_object(
        'kind', v_row.kind,
        'currency', v_currency,
        'date', v_row.txn_date,
        'created_at', v_row.txn_created_at,
        'id', v_row.sort_id,
        'ref', v_row.ref,
        'invoice_id', v_row.invoice_id,
        'payment_id', v_row.payment_id,
        'debit', round(v_row.debit, 2),
        'credit', round(v_row.credit, 2),
        'balance', v_running,
        'payment_status', v_row.payment_status,
        'method', v_row.method,
        'description', v_row.description
      ));
    end loop;

    v_closing := v_running; -- equals opening + window invoices - window payments

    if array_length(v_currencies, 1) = 1 then
      if v_today_included then
        v_comparison_target := v_customer.outstanding_balance;
      else
        v_comparison_target := v_expected_closing;
      end if;
    else
      v_comparison_target := v_expected_closing;
    end if;
    v_discrepancy := round(v_closing - v_comparison_target, 2);

    v_ledger := jsonb_build_object(
      'currency', v_currency,
      'opening_balance', v_opening,
      'closing_balance', v_closing,
      'current_outstanding', case when array_length(v_currencies, 1) = 1 then v_customer.outstanding_balance else v_derived_all end,
      'derived_outstanding', v_derived_all,
      'expected_closing_balance', v_expected_closing,
      'discrepancy', v_discrepancy,
      'rows', v_currency_rows
    );
    v_ledgers := v_ledgers || jsonb_build_array(v_ledger);

    if array_length(v_currencies, 1) = 1 then
      v_single_currency := v_currency;
      v_opening_top := v_opening;
      v_closing_top := v_closing;
      v_discrepancy_top := v_discrepancy;
    end if;
  end loop;

  -- Top-level rows: all currencies in chronological order (each row's balance
  -- is the running balance of its own currency ledger, never mixed).
  select coalesce(jsonb_agg(r order by r->>'date', r->>'created_at', r->>'id', r->>'kind'), '[]'::jsonb)
    into v_rows
    from jsonb_array_elements(v_all_rows) r;

  if array_length(v_currencies, 1) is null then
    v_discrepancy_top := 0;
  elsif array_length(v_currencies, 1) > 1 then
    v_single_currency := null;
    v_discrepancy_top := 0;
  end if;

  return jsonb_build_object(
    'success', true,
    'customer', to_jsonb(v_customer),
    'date_from', p_date_from,
    'date_to', p_date_to,
    'timezone', v_biz_tz,
    'currency', v_single_currency,
    'currencies', to_jsonb(v_currencies),
    'mixed_currency', coalesce(array_length(v_currencies, 1), 0) > 1,
    'opening_balance', case when array_length(v_currencies, 1) = 1 then v_opening_top else null end,
    'closing_balance', case when array_length(v_currencies, 1) = 1 then v_closing_top else null end,
    'current_outstanding', case when array_length(v_currencies, 1) = 1 then v_customer.outstanding_balance else null end,
    'stored_outstanding_balance', v_customer.outstanding_balance,
    'discrepancy', v_discrepancy_top,
    'ledgers', v_ledgers,
    'rows', v_rows
  );
end;
$$;

revoke all on function public.get_party_ledger(uuid, date, date) from public, anon;
grant execute on function public.get_party_ledger(uuid, date, date) to authenticated, service_role;

comment on function public.get_party_ledger(uuid, date, date) is
  'Currency-separated, chronological party ledger. Each currency has an independent running balance (never summed across currencies). Date windows include an opening balance from prior transactions; closing reconciles to stored outstanding for single-currency current-through windows.';

commit;
