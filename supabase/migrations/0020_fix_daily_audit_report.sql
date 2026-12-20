-- ============================================================================
-- Migration 0020: Fix Daily Audit Report (root cause + versioning + full metrics)
--
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) ONLY.
-- Production (jgbjrbozpcnihujgpvlm) must NOT receive this migration.
--
-- Root causes fixed:
--   1. 0015's generate_daily_audit_report referenced invoice_payments.currency,
--      a column that does not exist. Any new report date therefore raised
--      SQLSTATE 42703 ("column currency does not exist"); the Audit UI treated
--      the error response as an empty report (all zeros).
--   2. Stored reports were returned unchanged forever (`already_existed`), so
--      a snapshot generated before later sales never reflected new
--      transactions. Reports are now recomputed from committed records on
--      every regeneration; a new version is written only when figures/state
--      change, and the previous payload is preserved in
--      daily_audit_report_versions.
--   3. Workspace timezone was never resolved/stored (null) and date defaults
--      elsewhere used UTC. This function resolves the workspace timezone
--      (business setting > profile country > currency > UTC) and reports it.
--   4. Payments were not scoped by business_settings_id; all daily queries are
--      now scoped by both auth.uid() and business_settings_id.
--   5. Currency was read from a non-existent payment column. Payment/receipt
--      currency is derived from the settled invoice, and per-currency figures
--      are emitted for invoices/subtotal/tax/grand total/payments/receipts/
--      payment methods/outstanding. Mixed-currency days never emit a combined
--      money total (NULL instead) and never sum across currencies.
--   6. Cash tendered is not stored as revenue: only invoice_payments.amount
--      (the collected amount, after change) is reported.
--
-- Historical evidence: daily_audit_report_versions keeps every generated
-- payload (backfilled v1 for existing rows) with owner-only RLS SELECT.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Version columns on the current-report table (additive only)
-- ---------------------------------------------------------------------------
alter table public.daily_audit_reports
  add column if not exists version integer not null default 1;
alter table public.daily_audit_reports
  add column if not exists generated_at timestamp with time zone;

update public.daily_audit_reports
  set generated_at = coalesce(generated_at, updated_at, created_at)
  where generated_at is null;

alter table public.daily_audit_reports
  alter column generated_at set default now();
alter table public.daily_audit_reports
  alter column generated_at set not null;

alter table public.daily_audit_reports
  drop constraint if exists daily_audit_reports_version_check;
alter table public.daily_audit_reports
  add constraint daily_audit_reports_version_check check (version >= 1);

-- ---------------------------------------------------------------------------
-- 2. Version history table (immutable evidence per generation)
-- ---------------------------------------------------------------------------
create table if not exists public.daily_audit_report_versions (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.daily_audit_reports(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  report_date date not null,
  version integer not null check (version >= 1),
  payload jsonb not null,
  generated_at timestamp with time zone not null default now(),
  generated_by uuid,
  change_reason text,
  unique (report_id, version)
);

create index if not exists idx_daily_audit_report_versions_owner_date
  on public.daily_audit_report_versions (user_id, report_date, version desc);

alter table public.daily_audit_report_versions enable row level security;

drop policy if exists daily_audit_report_versions_owner_select on public.daily_audit_report_versions;
create policy daily_audit_report_versions_owner_select
  on public.daily_audit_report_versions
  for select
  using (auth.uid() = user_id);

revoke all on table public.daily_audit_report_versions from public, anon, authenticated;
grant select on table public.daily_audit_report_versions to authenticated;
grant all on table public.daily_audit_report_versions to service_role;

comment on table public.daily_audit_report_versions is
  'Immutable history of generated daily audit report payloads. Written only by generate_daily_audit_report (SECURITY DEFINER); owners may SELECT their own rows.';

-- Backfill existing stored reports as version 1 (preserves pre-fix evidence).
insert into public.daily_audit_report_versions (
  report_id, user_id, business_settings_id, report_date, version, payload,
  generated_at, generated_by, change_reason
)
select
  r.id, r.user_id, r.business_settings_id, r.report_date, r.version, r.payload,
  r.generated_at, r.user_id, 'backfilled existing stored report (pre-versioning)'
from public.daily_audit_reports r
on conflict (report_id, version) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Workspace timezone resolver (mirrors src/lib/business/dates.ts and
--    payment_workspace_today_0010): setting > profile country > currency > UTC
-- ---------------------------------------------------------------------------
create or replace function public.workspace_timezone(
  p_business_id uuid,
  p_user_id uuid,
  p_currency text
)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_zone text;
  v_country text;
  v_currency text;
begin
  select b.timezone into v_zone
    from public.business_settings b
    where b.id = p_business_id and b.user_id = p_user_id;
  if v_zone is null then
    select upper(trim(coalesce(p.country_code::text, ''))) into v_country
      from public.profiles p where p.id = p_user_id;
    v_zone := case v_country
      when 'PK' then 'Asia/Karachi'
      when 'AE' then 'Asia/Dubai'
      when 'SA' then 'Asia/Riyadh'
      when 'GB' then 'Europe/London'
      when 'UK' then 'Europe/London'
      when 'US' then 'America/New_York'
      else null end;
  end if;
  if v_zone is null then
    v_currency := upper(trim(coalesce(p_currency, '')));
    v_zone := case v_currency
      when 'PKR' then 'Asia/Karachi'
      when 'AED' then 'Asia/Dubai'
      when 'SAR' then 'Asia/Riyadh'
      when 'GBP' then 'Europe/London'
      when 'USD' then 'America/New_York'
      when 'EUR' then 'Europe/Paris'
      else 'UTC' end;
  end if;
  if not public.is_payment_timezone_valid_0010(v_zone) then
    v_zone := 'UTC';
  end if;
  return v_zone;
end;
$$;

revoke all on function public.workspace_timezone(uuid, uuid, text) from public, anon;
grant execute on function public.workspace_timezone(uuid, uuid, text) to authenticated, service_role;

comment on function public.workspace_timezone(uuid, uuid, text) is
  'Resolves the workspace IANA timezone: business_settings.timezone > profile country > currency > UTC.';

-- ---------------------------------------------------------------------------
-- 4. generate_daily_audit_report(p_report_date date)
-- ---------------------------------------------------------------------------
create or replace function public.generate_daily_audit_report(p_report_date date)
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_settings public.business_settings%rowtype;
  v_existing public.daily_audit_reports%rowtype;
  v_tz text;
  v_report_id uuid;
  v_new_version integer;
  v_generated_at timestamptz;
  v_generated_at_text text;
  v_payload_core jsonb;
  v_payload jsonb;

  v_sales_breakdown jsonb;
  v_payments_breakdown jsonb;
  v_receipts_breakdown jsonb;
  v_method_breakdown jsonb;
  v_receipt_method_breakdown jsonb;
  v_top_customers jsonb;
  v_discrepancies jsonb := '[]'::jsonb;
  v_currency_count integer;
  v_mixed boolean;

  v_invoice_count integer;
  v_invoice_subtotal numeric(14,2);
  v_invoice_tax numeric(14,2);
  v_invoice_discount numeric(14,2);
  v_invoice_total numeric(14,2);
  v_invoice_paid numeric(14,2);
  v_invoice_outstanding numeric(14,2);
  v_single_currency text;

  v_verified_count integer;
  v_verified_total numeric(14,2);
  v_pending_count integer;
  v_pending_total numeric(14,2);
  v_receipt_count integer;
  v_receipt_total numeric(14,2);

  v_rec record;
  v_inv record;
begin
  perform public.require_business_write_access();
  if p_report_date is null then
    return json_build_object('success', false, 'code', 'INVALID_DATE');
  end if;

  if v_actor is null then
    return json_build_object('success', false, 'code', 'AUTH_REQUIRED');
  end if;

  select * into v_settings from public.business_settings where user_id = v_actor;
  if not found then
    return json_build_object('success', false, 'code', 'BUSINESS_SETTINGS_MISSING');
  end if;

  v_tz := public.workspace_timezone(v_settings.id, v_actor, v_settings.default_currency);

  -- Serialise concurrent regenerations for the same (owner, date).
  perform pg_advisory_xact_lock(hashtext(v_actor::text || '|daily_audit|' || p_report_date::text));

  -- ---- Sales: per-currency totals (never summed across currencies) --------
  select coalesce(jsonb_agg(jsonb_build_object(
           'currency', t.currency,
           'invoice_count', t.cnt,
           'count', t.cnt,
           'subtotal', t.subtotal,
           'tax', t.tax,
           'discount', t.discount,
           'grand_total', t.grand_total,
           'total', t.grand_total,
           'amount_paid', t.amount_paid,
           'outstanding', t.outstanding
         ) order by t.currency), '[]'::jsonb)
    into v_sales_breakdown
    from (
      select coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR') as currency,
             count(*) as cnt,
             round(coalesce(sum(i.subtotal), 0), 2) as subtotal,
             round(coalesce(sum(i.total_tax), 0), 2) as tax,
             round(coalesce(sum(i.total_discount), 0), 2) as discount,
             round(coalesce(sum(i.grand_total), 0), 2) as grand_total,
             round(coalesce(sum(i.amount_paid), 0), 2) as amount_paid,
             round(coalesce(sum(i.remaining_balance), 0), 2) as outstanding
      from public.sales_invoices i
      where i.user_id = v_actor
        and i.business_settings_id = v_settings.id
        and i.is_draft = false
        and i.invoice_date = p_report_date
      group by 1
    ) t;

  select count(*),
         round(coalesce(sum(i.subtotal), 0), 2),
         round(coalesce(sum(i.total_tax), 0), 2),
         round(coalesce(sum(i.total_discount), 0), 2),
         round(coalesce(sum(i.grand_total), 0), 2),
         round(coalesce(sum(i.amount_paid), 0), 2),
         round(coalesce(sum(i.remaining_balance), 0), 2)
    into v_invoice_count, v_invoice_subtotal, v_invoice_tax, v_invoice_discount,
         v_invoice_total, v_invoice_paid, v_invoice_outstanding
    from public.sales_invoices i
    where i.user_id = v_actor
      and i.business_settings_id = v_settings.id
      and i.is_draft = false
      and i.invoice_date = p_report_date;

  -- ---- Payments: currency derived from the settled invoice (there is no
  --      invoice_payments.currency column). Never sums across currencies. ----
  select coalesce(jsonb_agg(jsonb_build_object(
           'currency', t.currency,
           'count', t.cnt,
           'total', t.total,
           'verified_count', t.verified_count,
           'verified_total', t.verified_total,
           'pending_count', t.pending_count,
           'pending_total', t.pending_total
         ) order by t.currency), '[]'::jsonb)
    into v_payments_breakdown
    from (
      select coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR') as currency,
             count(*) as cnt,
             round(coalesce(sum(p.amount), 0), 2) as total,
             count(*) filter (where p.status = 'verified') as verified_count,
             round(coalesce(sum(p.amount) filter (where p.status = 'verified'), 0), 2) as verified_total,
             count(*) filter (where p.status = 'pending') as pending_count,
             round(coalesce(sum(p.amount) filter (where p.status = 'pending'), 0), 2) as pending_total
      from public.invoice_payments p
      join public.sales_invoices i on i.id = p.invoice_id
      where p.user_id = v_actor
        and p.business_settings_id = v_settings.id
        and i.user_id = v_actor
        and i.business_settings_id = v_settings.id
        and p.payment_date = p_report_date
      group by 1
    ) t;

  select
    coalesce(sum((e ->> 'verified_count')::integer), 0)::integer,
    round(coalesce(sum((e ->> 'verified_total')::numeric), 0), 2),
    coalesce(sum((e ->> 'pending_count')::integer), 0)::integer,
    round(coalesce(sum((e ->> 'pending_total')::numeric), 0), 2)
    into v_verified_count, v_verified_total, v_pending_count, v_pending_total
    from jsonb_array_elements(v_payments_breakdown) e;

  -- Payment-method breakdown, per (currency, method).
  select coalesce(jsonb_agg(jsonb_build_object(
           'method', t.payment_method,
           'currency', t.currency,
           'count', t.cnt,
           'total', t.total,
           'verified_count', t.verified_count,
           'verified_total', t.verified_total,
           'pending_count', t.pending_count,
           'pending_total', t.pending_total
         ) order by t.currency, t.payment_method), '[]'::jsonb)
    into v_method_breakdown
    from (
      select p.payment_method,
             coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR') as currency,
             count(*) as cnt,
             round(coalesce(sum(p.amount), 0), 2) as total,
             count(*) filter (where p.status = 'verified') as verified_count,
             round(coalesce(sum(p.amount) filter (where p.status = 'verified'), 0), 2) as verified_total,
             count(*) filter (where p.status = 'pending') as pending_count,
             round(coalesce(sum(p.amount) filter (where p.status = 'pending'), 0), 2) as pending_total
      from public.invoice_payments p
      join public.sales_invoices i on i.id = p.invoice_id
      where p.user_id = v_actor
        and p.business_settings_id = v_settings.id
        and i.user_id = v_actor
        and i.business_settings_id = v_settings.id
        and p.payment_date = p_report_date
      group by p.payment_method, coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR')
    ) t;

  -- ---- Receipts: per currency (derived from invoice) + per method ---------
  select coalesce(jsonb_agg(jsonb_build_object(
           'currency', t.currency,
           'count', t.cnt,
           'total', t.total
         ) order by t.currency), '[]'::jsonb)
    into v_receipts_breakdown
    from (
      select coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR') as currency,
             count(*) as cnt,
             round(coalesce(sum(r.amount_received), 0), 2) as total
      from public.payment_receipts r
      join public.invoice_payments p on p.id = r.payment_id
      join public.sales_invoices i on i.id = p.invoice_id
      where r.user_id = v_actor
        and r.business_settings_id = v_settings.id
        and p.user_id = v_actor
        and p.business_settings_id = v_settings.id
        and i.user_id = v_actor
        and i.business_settings_id = v_settings.id
        and r.receipt_date = p_report_date
      group by 1
    ) t;

  select
    coalesce(sum((e ->> 'count')::integer), 0)::integer,
    round(coalesce(sum((e ->> 'total')::numeric), 0), 2)
    into v_receipt_count, v_receipt_total
    from jsonb_array_elements(v_receipts_breakdown) e;

  select coalesce(jsonb_agg(jsonb_build_object(
           'method', t.payment_method,
           'currency', t.currency,
           'count', t.cnt,
           'total', t.total
         ) order by t.currency, t.payment_method), '[]'::jsonb)
    into v_receipt_method_breakdown
    from (
      select r.payment_method,
             coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR') as currency,
             count(*) as cnt,
             round(coalesce(sum(r.amount_received), 0), 2) as total
      from public.payment_receipts r
      join public.invoice_payments p on p.id = r.payment_id
      join public.sales_invoices i on i.id = p.invoice_id
      where r.user_id = v_actor
        and r.business_settings_id = v_settings.id
        and p.user_id = v_actor
        and p.business_settings_id = v_settings.id
        and i.user_id = v_actor
        and i.business_settings_id = v_settings.id
        and r.receipt_date = p_report_date
      group by r.payment_method, coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR')
    ) t;

  -- ---- Currency span: sales + payments + receipts on this report date -----
  select count(distinct c)::integer into v_currency_count
    from (
      select value ->> 'currency' as c from jsonb_array_elements(v_sales_breakdown)
      union all
      select value ->> 'currency' as c from jsonb_array_elements(v_payments_breakdown)
      union all
      select value ->> 'currency' as c from jsonb_array_elements(v_receipts_breakdown)
    ) u
    where c is not null;

  v_mixed := coalesce(v_currency_count, 0) > 1;
  v_single_currency := case when not v_mixed then
    coalesce(
      (v_sales_breakdown -> 0 ->> 'currency'),
      (v_payments_breakdown -> 0 ->> 'currency'),
      (v_receipts_breakdown -> 0 ->> 'currency'),
      v_settings.default_currency,
      'PKR'
    )
  else null end;

  -- ---- Top customers: grouped per (customer, currency), includes walk-ins --
  select coalesce(jsonb_agg(t), '[]'::jsonb) into v_top_customers
    from (
      select i.customer_id,
             coalesce(nullif(trim(i.customer_name), ''), nullif(trim(c.customer_name), ''), 'Walk-in customer') as customer_name,
             coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR') as currency,
             round(sum(i.grand_total), 2) as invoiced,
             round(sum(i.amount_paid), 2) as paid,
             count(*) as invoices
        from public.sales_invoices i
        left join public.business_customers c on c.id = i.customer_id and c.user_id = v_actor
        where i.user_id = v_actor
          and i.business_settings_id = v_settings.id
          and i.is_draft = false
          and i.invoice_date = p_report_date
        group by i.customer_id,
                 coalesce(nullif(trim(i.customer_name), ''), nullif(trim(c.customer_name), ''), 'Walk-in customer'),
                 coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR')
        order by sum(i.grand_total) desc nulls last
        limit 20
    ) t;

  -- ---- Discrepancy checks (deterministic, currency-aware, scoped) ---------
  -- Invoices in scope: dated on the report date OR having a payment / receipt
  -- dated on the report date. Compare each invoice against its own ledger.
  for v_inv in
    select i.id, i.invoice_number,
           coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR') as currency,
           i.amount_paid, i.grand_total, i.remaining_balance, i.payment_status,
           coalesce((
             select sum(p.amount) from public.invoice_payments p
             where p.invoice_id = i.id and p.user_id = v_actor
               and p.business_settings_id = v_settings.id and p.status = 'verified'
           ), 0) as verified_sum
    from public.sales_invoices i
    where i.user_id = v_actor
      and i.business_settings_id = v_settings.id
      and i.is_draft = false
      and (
        i.invoice_date = p_report_date
        or exists (
          select 1 from public.invoice_payments p
          where p.invoice_id = i.id and p.user_id = v_actor
            and p.business_settings_id = v_settings.id and p.payment_date = p_report_date
        )
        or exists (
          select 1 from public.payment_receipts r
          where r.invoice_id = i.id and r.user_id = v_actor
            and r.business_settings_id = v_settings.id and r.receipt_date = p_report_date
        )
      )
  loop
    -- 1) paid_mismatch: verified payments must equal invoice amount_paid.
    if round(v_inv.amount_paid, 2) <> round(v_inv.verified_sum, 2) then
      v_discrepancies := v_discrepancies || jsonb_build_object(
        'kind', 'paid_mismatch',
        'invoice_id', v_inv.id,
        'invoice_number', v_inv.invoice_number,
        'currency', v_inv.currency,
        'amount_paid', round(v_inv.amount_paid, 2),
        'verified_payments', round(v_inv.verified_sum, 2),
        'detail', 'verified payments differ from invoice amount_paid');
    end if;

    -- 2) balance_mismatch: remaining_balance must equal grand_total - amount_paid.
    if round(v_inv.remaining_balance, 2) <> round(v_inv.grand_total - v_inv.amount_paid, 2) then
      v_discrepancies := v_discrepancies || jsonb_build_object(
        'kind', 'balance_mismatch',
        'invoice_id', v_inv.id,
        'invoice_number', v_inv.invoice_number,
        'currency', v_inv.currency,
        'grand_total', round(v_inv.grand_total, 2),
        'amount_paid', round(v_inv.amount_paid, 2),
        'remaining_balance', round(v_inv.remaining_balance, 2),
        'detail', 'remaining balance differs from grand total minus amount paid');
    end if;

    -- 3) status_mismatch: payment_status must agree with paid/remaining amounts.
    if (v_inv.payment_status = 'paid'
          and (round(v_inv.remaining_balance, 2) <> 0 or round(v_inv.amount_paid, 2) <> round(v_inv.grand_total, 2)))
       or (v_inv.payment_status = 'unpaid' and round(v_inv.amount_paid, 2) <> 0)
       or (v_inv.payment_status = 'partial' and (round(v_inv.amount_paid, 2) <= 0 or round(v_inv.remaining_balance, 2) <= 0))
    then
      v_discrepancies := v_discrepancies || jsonb_build_object(
        'kind', 'status_mismatch',
        'invoice_id', v_inv.id,
        'invoice_number', v_inv.invoice_number,
        'currency', v_inv.currency,
        'payment_status', v_inv.payment_status,
        'grand_total', round(v_inv.grand_total, 2),
        'amount_paid', round(v_inv.amount_paid, 2),
        'remaining_balance', round(v_inv.remaining_balance, 2),
        'detail', 'payment_status does not agree with amount_paid and remaining_balance');
    end if;
  end loop;

  -- 4) receipt_mismatch: a receipt's amount must match its verified payment.
  for v_rec in
    select r.id, r.receipt_number, r.amount_received, p.id as payment_id, p.payment_number,
           p.amount as payment_amount, p.status as payment_status,
           coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR') as currency
    from public.payment_receipts r
    join public.invoice_payments p on p.id = r.payment_id
    join public.sales_invoices i on i.id = p.invoice_id
    where r.user_id = v_actor
      and r.business_settings_id = v_settings.id
      and p.user_id = v_actor
      and p.business_settings_id = v_settings.id
      and r.receipt_date = p_report_date
      and round(r.amount_received, 2) <> round(p.amount, 2)
  loop
    v_discrepancies := v_discrepancies || jsonb_build_object(
      'kind', 'receipt_mismatch',
      'receipt_id', v_rec.id,
      'receipt_number', v_rec.receipt_number,
      'payment_id', v_rec.payment_id,
      'payment_number', v_rec.payment_number,
      'currency', v_rec.currency,
      'receipt_amount', round(v_rec.amount_received, 2),
      'payment_amount', round(v_rec.payment_amount, 2),
      'detail', 'receipt amount differs from payment amount');
  end loop;

  -- 5) pending_payment_aged: pending payments older than 7 days.
  v_discrepancies := v_discrepancies || coalesce((
    select jsonb_agg(jsonb_build_object(
      'kind', 'pending_payment_aged',
      'payment_id', p.id,
      'payment_number', p.payment_number,
      'days_pending', (p_report_date - p.payment_date),
      'amount', round(p.amount, 2),
      'currency', coalesce(nullif(trim(i.currency), ''), v_settings.default_currency, 'PKR'))
      order by p.payment_date, p.id)
    from public.invoice_payments p
    join public.sales_invoices i on i.id = p.invoice_id
    where p.user_id = v_actor
      and p.business_settings_id = v_settings.id
      and i.user_id = v_actor
      and i.business_settings_id = v_settings.id
      and p.status = 'pending'
      and p.payment_date < p_report_date - 7
  ), '[]'::jsonb);

  -- ---- Assemble payload core (without version/generated_at) ---------------
  v_payload_core := jsonb_build_object(
    'schema_version', 2,
    'report_date', p_report_date,
    'business_name', v_settings.business_name,
    'timezone', v_tz,
    'mixed_currency', v_mixed,
    'currency', v_single_currency,
    'currencies', coalesce((
      select jsonb_agg(distinct c order by c)
      from (
        select value ->> 'currency' as c from jsonb_array_elements(v_sales_breakdown)
        union all
        select value ->> 'currency' as c from jsonb_array_elements(v_payments_breakdown)
        union all
        select value ->> 'currency' as c from jsonb_array_elements(v_receipts_breakdown)
      ) u
      where c is not null
    ), '[]'::jsonb),
    'sales', jsonb_build_object(
      'invoice_count', v_invoice_count,
      'currency', v_single_currency,
      'subtotal', case when v_mixed then null else v_invoice_subtotal end,
      'tax', case when v_mixed then null else v_invoice_tax end,
      'discount', case when v_mixed then null else v_invoice_discount end,
      'grand_total', case when v_mixed then null else v_invoice_total end,
      'total', case when v_mixed then null else v_invoice_total end,
      'amount_paid', case when v_mixed then null else v_invoice_paid end,
      'outstanding', case when v_mixed then null else v_invoice_outstanding end,
      'currency_breakdown', v_sales_breakdown
    ),
    'payments', jsonb_build_object(
      'verified_count', v_verified_count,
      'verified_total', case when v_mixed then null else v_verified_total end,
      'pending_count', v_pending_count,
      'pending_total', case when v_mixed then null else v_pending_total end,
      'currency', v_single_currency,
      'currency_breakdown', v_payments_breakdown,
      'method_breakdown', v_method_breakdown
    ),
    'receipts', jsonb_build_object(
      'count', v_receipt_count,
      'total', case when v_mixed then null else v_receipt_total end,
      'currency', v_single_currency,
      'currency_breakdown', v_receipts_breakdown,
      'method_breakdown', v_receipt_method_breakdown
    ),
    'outstanding', jsonb_build_object(
      'total', case when v_mixed then null else v_invoice_outstanding end,
      'currency_breakdown', coalesce((
        select jsonb_agg(jsonb_build_object(
          'currency', value ->> 'currency',
          'count', value -> 'invoice_count',
          'total', value -> 'outstanding'
        ) order by value ->> 'currency')
        from jsonb_array_elements(v_sales_breakdown)
      ), '[]'::jsonb)
    ),
    'top_customers', v_top_customers,
    'discrepancies', v_discrepancies,
    'discrepancy_count', jsonb_array_length(v_discrepancies)
  );

  -- ---- Persist with versioning -------------------------------------------
  select * into v_existing
    from public.daily_audit_reports
    where user_id = v_actor and report_date = p_report_date
    for update;

  if not found then
    v_new_version := 1;
    v_generated_at := now();
    v_generated_at_text := to_char(v_generated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
    v_payload := v_payload_core || jsonb_build_object(
      'version', v_new_version,
      'generated_at', v_generated_at_text
    );

    insert into public.daily_audit_reports (
      user_id, business_settings_id, report_date, status, payload,
      version, generated_at, updated_at
    ) values (
      v_actor, v_settings.id, p_report_date, 'generated', v_payload,
      v_new_version, v_generated_at, now()
    )
    returning id into v_report_id;

    insert into public.daily_audit_report_versions (
      report_id, user_id, business_settings_id, report_date, version, payload,
      generated_at, generated_by, change_reason
    ) values (
      v_report_id, v_actor, v_settings.id, p_report_date, v_new_version, v_payload,
      v_generated_at, v_actor, 'initial generation'
    );

    return json_build_object(
      'success', true,
      'already_existed', false,
      'refreshed', true,
      'report_id', v_report_id,
      'version', v_new_version,
      'report', v_payload
    );
  end if;

  -- Make sure the current stored payload exists in version history (covers
  -- rows created before this migration or any external repair).
  insert into public.daily_audit_report_versions (
    report_id, user_id, business_settings_id, report_date, version, payload,
    generated_at, generated_by, change_reason
  )
  select v_existing.id, v_existing.user_id, v_existing.business_settings_id,
         v_existing.report_date, coalesce(v_existing.version, 1), v_existing.payload,
         coalesce(v_existing.generated_at, v_existing.updated_at, v_existing.created_at),
         v_existing.user_id, 'preserved stored report'
  where not exists (
    select 1 from public.daily_audit_report_versions h
    where h.report_id = v_existing.id and h.version = coalesce(v_existing.version, 1)
  );

  -- Unchanged figures since the current version: no new version is needed.
  if (v_existing.payload - 'version' - 'generated_at') = v_payload_core then
    return json_build_object(
      'success', true,
      'already_existed', true,
      'refreshed', false,
      'report_id', v_existing.id,
      'version', coalesce(v_existing.version, 1),
      'report', (v_existing.payload - 'version' - 'generated_at') || jsonb_build_object(
        'version', coalesce(v_existing.version, 1),
        'generated_at', coalesce(
          v_existing.payload ->> 'generated_at',
          to_char(coalesce(v_existing.generated_at, v_existing.updated_at, v_existing.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        )
      )
    );
  end if;

  -- Figures changed: preserve the prior payload in versions and bump version.
  v_new_version := coalesce(v_existing.version, 1) + 1;
  v_generated_at := now();
  v_generated_at_text := to_char(v_generated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_payload := v_payload_core || jsonb_build_object(
    'version', v_new_version,
    'generated_at', v_generated_at_text
  );

  update public.daily_audit_reports
    set business_settings_id = v_settings.id,
        status = 'generated',
        error = null,
        payload = v_payload,
        version = v_new_version,
        generated_at = v_generated_at,
        updated_at = now()
    where id = v_existing.id;

  insert into public.daily_audit_report_versions (
    report_id, user_id, business_settings_id, report_date, version, payload,
    generated_at, generated_by, change_reason
  ) values (
    v_existing.id, v_actor, v_settings.id, p_report_date, v_new_version, v_payload,
    v_generated_at, v_actor, 'regenerated from committed records'
  );

  return json_build_object(
    'success', true,
    'already_existed', false,
    'refreshed', true,
    'report_id', v_existing.id,
    'version', v_new_version,
    'report', v_payload
  );
end;
$$;

revoke all on function public.generate_daily_audit_report(date) from public, anon;
grant execute on function public.generate_daily_audit_report(date) to authenticated, service_role;

comment on function public.generate_daily_audit_report(date) is
  'Daily audit report recomputed from committed records on every regeneration. Scoped by auth.uid() + business_settings_id; per-currency figures (invoices, subtotal, tax, grand total, verified/pending payments, outstanding, receipts, payment methods); no cross-currency sums; versioned snapshots preserved in daily_audit_report_versions.';

commit;
