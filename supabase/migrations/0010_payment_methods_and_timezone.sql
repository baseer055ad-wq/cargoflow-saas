-- ============================================================================
-- Migration 0010 (v2 review candidate): payment methods + timezone + notes.
-- REPLACE THE UNAPPLIED 0010 FILE ONLY. DO NOT RUN UNTIL REVIEWED AND TESTED.
-- Based on the supplied 0010 and available 0009 V4 source, not live function dumps.
-- No historical row UPDATE/DELETE/backfill, no credential or RLS changes.
-- One transaction: failures roll back all schema changes.
-- Application contract: workspace timezone > profile country > invoice currency
-- > UTC; align dates.ts, API, settings and UI to that order. Explicit timezone
-- is essential for multi-zone countries. US fallback = America/New_York.
-- Reference max = 200 characters; notes max = 2000. Align app limits before use.
-- Existing owner/subscription authorization retained; verification RPC becomes
-- a narrowly scoped SECURITY DEFINER entry point so raw pending->verified
-- updates cannot bypass the atomic verification workflow. Rejection remains
-- available through the existing authorized update path.
-- New noncash payments must start pending. Existing historical rows unchanged.
-- Legacy TRON rows without timestamp provenance may conservatively return an
-- idempotency conflict if a retry omits a previously stored timestamp.
-- ============================================================================
begin;

-- 1. Workspace timezone: validate real names using PostgreSQL tzdata.
create or replace function public.is_payment_timezone_valid_0010(p_timezone text)
returns boolean
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(p_timezone = btrim(p_timezone)
    and char_length(p_timezone) between 1 and 64
    and p_timezone not like 'posix/%' and p_timezone not like 'right/%'
    and exists (select 1 from pg_catalog.pg_timezone_names t where t.name = p_timezone), false);
$$;
revoke all on function public.is_payment_timezone_valid_0010(text) from public, anon;
grant execute on function public.is_payment_timezone_valid_0010(text) to authenticated, service_role;

alter table public.business_settings add column if not exists timezone text;
alter table public.business_settings drop constraint if exists business_settings_timezone_valid;
alter table public.business_settings add constraint business_settings_timezone_valid
  check (timezone is null or public.is_payment_timezone_valid_0010(timezone));
comment on column public.business_settings.timezone is
  'Optional IANA workspace timezone. Priority: workspace, profile country, invoice currency, UTC.';

-- Shared database calendar; callers have already checked invoice ownership.
-- SECURITY INVOKER: callers cannot use this helper to bypass RLS.
create or replace function public.payment_workspace_today_0010(
  p_business_id uuid, p_user_id uuid, p_currency text
)
returns date
language plpgsql
stable
security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_zone text;
  v_country text;
begin
  select b.timezone into v_zone from public.business_settings b
    where b.id = p_business_id and b.user_id = p_user_id;
  if not found then
    raise exception 'PAYMENT_INVALID: business settings not found for invoice owner' using errcode = 'P0001';
  end if;
  if v_zone is null then
    select upper(trim(p.country_code::text)) into v_country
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
    v_zone := case upper(trim(coalesce(p_currency, '')))
      when 'PKR' then 'Asia/Karachi'
      when 'AED' then 'Asia/Dubai'
      when 'SAR' then 'Asia/Riyadh'
      when 'GBP' then 'Europe/London'
      when 'USD' then 'America/New_York'
      when 'EUR' then 'Europe/Paris'
      else 'UTC' end;
  end if;
  if not public.is_payment_timezone_valid_0010(v_zone) then
    raise exception 'PAYMENT_INVALID: invalid workspace timezone' using errcode = 'P0001';
  end if;
  return (pg_catalog.statement_timestamp() at time zone v_zone)::date;
end;
$$;
revoke all on function public.payment_workspace_today_0010(uuid, uuid, text) from public, anon;
grant execute on function public.payment_workspace_today_0010(uuid, uuid, text) to authenticated, service_role;

-- 2. Internal payment notes on invoice_payments -----------------------------
alter table public.invoice_payments
  add column if not exists notes text;

alter table public.invoice_payments
  drop constraint if exists invoice_payments_notes_length_check;
alter table public.invoice_payments
  add constraint invoice_payments_notes_length_check
  check (notes is null or char_length(notes) <= 2000);

comment on column public.invoice_payments.notes is
  'Internal notes; receipt creation never copies these. Customer-facing app exports must exclude them.';

-- Nullable for pre-0010 rows: never invent historical timestamp provenance.
alter table public.invoice_payments add column if not exists tron_rate_timestamp_defaulted boolean;
comment on column public.invoice_payments.tron_rate_timestamp_defaulted is
  'True if a new TRON payment omitted the quote timestamp and the server supplied it. Null on legacy rows.';

-- 3. Payment method CHECK constraint -----------------------------------------
-- Only invoice_payments gets a hard CHECK. payment_receipts intentionally keeps
-- free-text payment_method so legacy receipts with historical values remain
-- valid; new receipts are copied from payments which are constrained here.
alter table public.invoice_payments
  drop constraint if exists invoice_payments_payment_method_check;
alter table public.invoice_payments
  add constraint invoice_payments_payment_method_check
  check (payment_method in ('cash','debit_credit_card','bank_transfer','easypaisa','jazzcash','tron','other'));

-- 4. record_invoice_payment: accept 7 methods + persist internal notes ------
create or replace function public.record_invoice_payment(
  p_invoice_id uuid,
  p_payload    jsonb
)
returns json
language plpgsql
security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_invoice public.sales_invoices%rowtype;
  v_role    text;
  v_actor   uuid;
  v_ts      text;
  v_amount  numeric;
  v_method  text;
  v_date    date;
  v_ref     text;
  v_notes   text;
  v_today date;
  v_tron_id text;
  v_tron_amount public.invoice_payments.tron_amount_trx%type;
  v_tron_rate public.invoice_payments.tron_exchange_rate%type;
  v_tron_timestamp timestamptz;
  v_tron_defaulted boolean;
  v_remaining numeric;
  v_new_paid  numeric;
  v_new_remaining numeric;
  v_status  text;
  v_before  numeric;
  v_after   numeric;
  v_row_count integer := 0;
  v_auto    boolean;
  v_payment_number text;
  v_receipt_number text;
  v_payment jsonb;
  v_payment_id uuid;
  v_receipt jsonb;
  v_signatory text;
  v_payment_methods constant text[] := array['cash','debit_credit_card','bank_transfer','easypaisa','jazzcash','tron','other'];
  v_idem    text;
  v_business_id uuid;
  v_existing public.invoice_payments%rowtype;
  v_existing_receipt jsonb;
  v_idem_found boolean := false;
begin
  v_role := public.jwt_role();
  if auth.uid() is null then
    if v_role = 'service_role' then
      return json_build_object('success', false, 'code', 'auth_required',
        'error', 'service_role payments must be recorded with an authenticated user context');
    end if;
    return json_build_object('success', false, 'code', 'auth_required', 'error', 'Authentication required');
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Payment payload must be a JSON object');
  end if;

  -- Lock the invoice row
  select * into v_invoice from public.sales_invoices where id = p_invoice_id for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Invoice not found');
  end if;

  v_actor := auth.uid();

  if v_invoice.user_id is distinct from v_actor then
    return json_build_object('success', false, 'code', 'forbidden', 'error', 'Permission denied — only the invoice owner can record payments');
  end if;

  if not public.is_verified_admin() and not coalesce(public.has_active_subscription(), false) then
    return json_build_object('success', false, 'code', 'subscription_required', 'error', 'Active subscription required to record payments');
  end if;

  -- amount
  v_ts := nullif(trim(coalesce(p_payload->>'amount', '')), '');
  if v_ts is null then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Payment amount is required');
  end if;
  begin
    v_amount := v_ts::numeric;
  exception when others then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Payment amount must be a number');
  end;
  if not public.is_finite_number(v_amount) or v_amount <= 0 then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Payment amount must be a finite number > 0');
  end if;
  v_amount := round(v_amount, 2);
  if v_amount <= 0 or v_amount > 999999999999.99 then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Payment amount must round to a value > 0 and fit numeric(14,2)');
  end if;

  -- method
  v_method := lower(trim(coalesce(p_payload->>'payment_method', '')));
  if not (v_method = any (v_payment_methods)) then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'payment_method must be one of cash, debit_credit_card, bank_transfer, easypaisa, jazzcash, tron, other');
  end if;

  -- Resolve date from business calendar, not server UTC or invoice currency alone.
  v_today := public.payment_workspace_today_0010(v_invoice.business_settings_id, v_actor, v_invoice.currency);
  if not (p_payload ? 'payment_date') or jsonb_typeof(p_payload->'payment_date') = 'null' then
    v_date := v_today; -- preserve optional legacy input
  else
    v_ts := p_payload->>'payment_date';
    if jsonb_typeof(p_payload->'payment_date') <> 'string'
       or char_length(v_ts) <> 10 or v_ts !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return json_build_object('success', false, 'code', 'validation', 'error', 'payment_date must be a valid date (YYYY-MM-DD)');
    end if;
    begin
      v_date := v_ts::date;
    exception when others then
      return json_build_object('success', false, 'code', 'validation', 'error', 'payment_date must be a valid date (YYYY-MM-DD)');
    end;
  end if;

  if exists (select 1 from jsonb_each(p_payload) j
    where j.key in ('transaction_reference','notes','tron_tx_id','idempotency_key')
      and jsonb_typeof(j.value) not in ('string','null')) then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Reference, notes, TRON ID and idempotency key must be text');
  end if;
  v_ref := nullif(regexp_replace(coalesce(p_payload->>'transaction_reference', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  if (v_method <> 'cash' and v_ref is null) or char_length(v_ref) > 200 or v_ref ~ '[[:cntrl:]]' then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'A transaction reference is required for non-cash payments (maximum 200 characters)');
  end if;

  -- Internal notes never copied into a customer-facing receipt.
  v_notes := nullif(regexp_replace(coalesce(p_payload->>'notes', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  if v_notes is not null and char_length(v_notes) > 2000 then
    return json_build_object('success', false, 'code', 'validation', 'error', 'notes must be 2000 characters or fewer');
  end if;

  -- Parse once, using stored column precision for numeric replay comparisons.
  v_tron_id := nullif(regexp_replace(coalesce(p_payload->>'tron_tx_id', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  begin
    v_tron_amount := nullif(trim(coalesce(p_payload->>'tron_amount_trx', '')), '')::numeric;
    v_tron_rate := nullif(trim(coalesce(p_payload->>'tron_exchange_rate', '')), '')::numeric;
    v_tron_timestamp := nullif(trim(coalesce(p_payload->>'tron_exchange_rate_timestamp', '')), '')::timestamptz;
  exception when others then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Invalid TRON amount, exchange rate or timestamp');
  end;
  if (v_tron_amount is not null and (not public.is_finite_number(v_tron_amount) or v_tron_amount <= 0))
     or (v_tron_rate is not null and (not public.is_finite_number(v_tron_rate) or v_tron_rate <= 0))
     or (v_tron_timestamp is not null and not pg_catalog.isfinite(v_tron_timestamp)) then
    return json_build_object('success', false, 'code', 'validation', 'error', 'TRON amounts/rates must be finite and positive; timestamp must be finite');
  end if;
  v_tron_defaulted := v_method = 'tron' and v_tron_timestamp is null;

  -- Idempotency (v3): a caller-supplied key identifies one logical request.
  -- Identical amount/date/method payments WITHOUT the same key are legitimate
  -- and are no longer rejected. A replay of an existing key returns the
  -- original payment/receipt without inserting anything; reusing a key with a
  -- different payload is an idempotency conflict.
  v_idem := nullif(trim(coalesce(p_payload->>'idempotency_key', '')), '');
  if v_idem is not null then
    if char_length(v_idem) > 200 then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'idempotency_key must be 200 characters or fewer');
    end if;
    select * into v_existing
    from public.invoice_payments
    where business_settings_id = v_invoice.business_settings_id
      and idempotency_key = v_idem
    for update;
    if found then
      v_idem_found := true;
      if v_existing.invoice_id = p_invoice_id
         and round(v_existing.amount, 2) = v_amount
         and v_existing.payment_method = v_method
         and v_existing.payment_date = v_date
         and nullif(regexp_replace(v_existing.transaction_reference, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') is not distinct from v_ref
         and nullif(regexp_replace(v_existing.notes, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') is not distinct from v_notes
         and nullif(regexp_replace(v_existing.tron_tx_id, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') is not distinct from v_tron_id
         and v_existing.tron_amount_trx is not distinct from v_tron_amount
         and v_existing.tron_exchange_rate is not distinct from v_tron_rate
         and (case when v_tron_defaulted then v_existing.tron_rate_timestamp_defaulted is true
                   else v_existing.tron_rate_timestamp_defaulted is not true
                        and v_existing.tron_exchange_rate_timestamp is not distinct from v_tron_timestamp end) then
        -- Return the original result rather than creating a duplicate.
        select to_jsonb(r.*) into v_existing_receipt
        from public.payment_receipts r where r.payment_id = v_existing.id limit 1;
        return json_build_object(
          'success', true,
          'payment', to_jsonb(v_existing),
          'receipt', v_existing_receipt,
          'auto_confirmed', (v_existing.status = 'verified'),
          'idempotent_replay', true
        );
      end if;
      return json_build_object('success', false, 'code', 'idempotency_conflict',
        'error', 'This idempotency_key was already used for a different payment request');
    end if;
  end if;

  if v_date > v_today then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Payment date cannot be in the future');
  end if;

  v_remaining := round(coalesce(v_invoice.remaining_balance, 0), 2);
  if v_amount > v_remaining + 0.005 then
    return json_build_object('success', false, 'code', 'validation',
      'error', format('Payment amount (%s) exceeds outstanding balance (%s)', v_amount, v_remaining));
  end if;

  v_auto := (v_method = 'cash');
  v_business_id := v_invoice.business_settings_id;

  -- Serialize numbering for this business
  perform 1 from public.business_settings where id = v_business_id for update;
  v_payment_number := public.next_payment_number_locked(v_business_id);

  -- Payment-history balances (v3): outstanding immediately before/after THIS
  -- payment. For a 10,000 invoice, first 3,000 => 10,000 -> 7,000; second
  -- 2,000 => 7,000 -> 5,000 (not grand_total + amount_paid).
  v_before := round(v_remaining, 2);
  v_after  := round(v_remaining - v_amount, 2);
  if v_after < 0 and v_after > -0.005 then
    v_after := 0;
  end if;

  -- ══════════════════════ DML begins (no RETURN after this point) ═══════════
  insert into public.invoice_payments (
    user_id, business_settings_id, invoice_id, payment_number, payment_date,
    amount, payment_method, transaction_reference, idempotency_key, notes,
    tron_tx_id, tron_amount_trx, tron_exchange_rate, tron_exchange_rate_timestamp, tron_rate_timestamp_defaulted,
    status, verified_by, verified_at,
    customer_balance_before, customer_balance_after
  ) values (
    v_actor, v_business_id, p_invoice_id, v_payment_number, v_date,
    v_amount, v_method, v_ref, v_idem, v_notes,
    v_tron_id, v_tron_amount, v_tron_rate,
    case when v_tron_defaulted then now() else v_tron_timestamp end, v_tron_defaulted,
    case when v_auto then 'verified' else 'pending' end,
    case when v_auto then v_actor else null end,
    case when v_auto then now() else null end,
    v_before, v_after
  )
  returning to_jsonb(invoice_payments.*) into v_payment;

  v_payment_id := (v_payment->>'id')::uuid;

  if v_auto then
    v_new_paid := round(coalesce(v_invoice.amount_paid, 0) + v_amount, 2);
    v_new_remaining := round(v_invoice.grand_total + coalesce(v_invoice.previous_balance, 0) - v_new_paid, 2);

    if v_new_remaining <= 0.005 then
      v_status := 'paid';
    elsif v_new_paid > 0 then
      v_status := 'partial';
    elsif v_invoice.due_date is not null and v_invoice.due_date < v_today then
      v_status := 'overdue';
    else
      v_status := 'unpaid';
    end if;
    if v_new_remaining < 0 and v_new_remaining > -0.005 then
      v_new_remaining := 0;
    end if;

    update public.sales_invoices set
      amount_paid       = v_new_paid,
      remaining_balance = v_new_remaining,
      payment_status    = v_status,
      updated_at        = now()
    where id = p_invoice_id;

    get diagnostics v_row_count = row_count;
    if v_row_count <> 1 then
      raise exception 'INVOICE_UPDATE_EXPECTED_ONE_ROW: payment invoice update affected % rows — rolling back', v_row_count
        using errcode = 'P0001';
    end if;

    -- Receipt (held settings lock serializes receipt numbering)
    v_receipt_number := public.next_receipt_number_locked(v_invoice.business_settings_id);
    select authorised_signatory_name into v_signatory
      from public.business_settings where id = v_invoice.business_settings_id;

    insert into public.payment_receipts (
      user_id, business_settings_id, invoice_id, payment_id, receipt_number,
      receipt_date, customer_name, amount_received, payment_method,
      transaction_reference, remaining_balance, authorised_signatory, notes
    ) values (
      v_actor, v_invoice.business_settings_id, p_invoice_id, v_payment_id, v_receipt_number,
      v_date, v_invoice.customer_name, v_amount, v_method,
      v_ref, v_new_remaining, v_signatory,
      format('Payment received for invoice %s', v_invoice.invoice_number)
    )
    returning to_jsonb(payment_receipts.*) into v_receipt;

    -- Sync customer outstanding balance (locked row, recomputed from ledger)
    if v_invoice.customer_id is not null then
      perform 1 from public.business_customers where id = v_invoice.customer_id for update;
      update public.business_customers c
      set outstanding_balance = coalesce((
            select round(coalesce(sum(si.remaining_balance), 0), 2)
            from public.sales_invoices si
            where si.customer_id = c.id
              and si.user_id = v_actor
              and si.is_archived = false
          ), 0),
          updated_at = now()
      where c.id = v_invoice.customer_id;
    end if;

    -- refresh payment json (trigger stamped verified_by/at)
    select to_jsonb(p.*) into v_payment from public.invoice_payments p where p.id = v_payment_id;
  else
    v_receipt := null;
  end if;

  return json_build_object(
    'success',        true,
    'payment',        v_payment,
    'receipt',        v_receipt,
    'auto_confirmed', v_auto
  );
exception
  when unique_violation then
    -- Lost an idempotency race: another transaction inserted the same key
    -- first. Return that original payment if the request matches, else 409.
    if v_idem is not null and v_business_id is not null then
      begin
        select * into v_existing
        from public.invoice_payments
        where business_settings_id = v_business_id
          and idempotency_key = v_idem;
        if found and v_existing.invoice_id = p_invoice_id
           and round(v_existing.amount, 2) = v_amount
           and v_existing.payment_method = v_method
           and v_existing.payment_date = v_date
         and nullif(regexp_replace(v_existing.transaction_reference, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') is not distinct from v_ref
         and nullif(regexp_replace(v_existing.notes, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') is not distinct from v_notes
         and nullif(regexp_replace(v_existing.tron_tx_id, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') is not distinct from v_tron_id
         and v_existing.tron_amount_trx is not distinct from v_tron_amount
         and v_existing.tron_exchange_rate is not distinct from v_tron_rate
         and (case when v_tron_defaulted then v_existing.tron_rate_timestamp_defaulted is true
                   else v_existing.tron_rate_timestamp_defaulted is not true
                        and v_existing.tron_exchange_rate_timestamp is not distinct from v_tron_timestamp end) then
          select to_jsonb(r.*) into v_existing_receipt
          from public.payment_receipts r where r.payment_id = v_existing.id limit 1;
          return json_build_object(
            'success', true,
            'payment', to_jsonb(v_existing),
            'receipt', v_existing_receipt,
            'auto_confirmed', (v_existing.status = 'verified'),
            'idempotent_replay', true
          );
        end if;
        if found then
          return json_build_object('success', false, 'code', 'idempotency_conflict',
            'error', 'This idempotency_key was already used for a different payment request');
        end if;
      exception when others then
        null;
      end;
    end if;
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
  when others then
    if sqlerrm like 'INVOICE_UPDATE_EXPECTED_ONE_ROW%' then
      return json_build_object('success', false, 'code', 'concurrent_modification', 'error', sqlerrm);
    end if;
    if sqlerrm like 'PAYMENT_INVALID%' or sqlerrm like 'PAYMENT_EXCEEDS_BALANCE%' then
      return json_build_object('success', false, 'code', 'validation', 'error', sqlerrm);
    end if;
    if sqlerrm like 'SUBSCRIPTION_REQUIRED%' then
      return json_build_object('success', false, 'code', 'subscription_required', 'error', sqlerrm);
    end if;
    if sqlerrm like 'LEDGER_MISMATCH%' or sqlerrm like 'INVOICE_LEDGER_MISMATCH%' or sqlerrm like 'VERIFIED_PAYMENT_REQUIRES_RECEIPT%' then
      return json_build_object('success', false, 'code', 'ledger_mismatch', 'error', sqlerrm);
    end if;
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
end;
$$;

-- 5. enforce_invoice_payments_guard: accept 7 methods + notes immutability --
create or replace function public.enforce_invoice_payments_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_service boolean := public.jwt_role() = 'service_role';
  v_invoice public.sales_invoices%rowtype;
  v_invoice_id uuid;
  v_remaining numeric(14,2);
  v_before numeric(14,2);
  v_old jsonb;
  v_new jsonb;
begin
  perform public.require_business_write_access();
  v_uid := case when v_service then
    case when TG_OP = 'INSERT' then new.user_id else old.user_id end
    else auth.uid() end;

  if TG_OP = 'INSERT' then
    if new.user_id <> v_uid then
      raise exception 'FORBIDDEN: payment user_id must match the authenticated user' using errcode = 'P0001';
    end if;
    if new.status not in ('pending', 'verified') then
      raise exception 'PAYMENT_INVALID: new payments must be pending or verified (cash is auto-confirmed as verified)' using errcode = 'P0001';
    end if;
    if not public.is_finite_number(new.amount) or new.amount <= 0 then
      raise exception 'PAYMENT_INVALID: amount must be a finite number > 0' using errcode = 'P0001';
    end if;
    if new.payment_method not in ('cash', 'debit_credit_card', 'bank_transfer', 'easypaisa', 'jazzcash', 'tron', 'other') then
      raise exception 'PAYMENT_INVALID: unsupported payment_method' using errcode = 'P0001';
    end if;

    select * into v_invoice from public.sales_invoices where id = new.invoice_id for update;
    if not found then
      raise exception 'PAYMENT_INVALID: invoice % not found', new.invoice_id using errcode = 'P0001';
    end if;
    if v_invoice.user_id is distinct from v_uid or v_invoice.business_settings_id is distinct from new.business_settings_id then
      raise exception 'FORBIDDEN: payment and invoice must belong to the same business' using errcode = 'P0001';
    end if;

    -- The typed date column cannot enforce raw string syntax, but must enforce
    -- the same real calendar date and future-date limit as the RPC.
    if new.payment_date is null or not pg_catalog.isfinite(new.payment_date)
       or new.payment_date < date '0001-01-01'
       or new.payment_date > public.payment_workspace_today_0010(new.business_settings_id, new.user_id, v_invoice.currency) then
      raise exception 'PAYMENT_INVALID: payment date is missing, invalid or in the future' using errcode = 'P0001';
    end if;
    new.transaction_reference := nullif(regexp_replace(new.transaction_reference, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
    new.notes := nullif(regexp_replace(new.notes, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
    new.tron_tx_id := nullif(regexp_replace(new.tron_tx_id, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
    if (new.payment_method <> 'cash' and new.transaction_reference is null)
       or char_length(new.transaction_reference) > 200 or new.transaction_reference ~ '[[:cntrl:]]' then
      raise exception 'PAYMENT_INVALID: non-cash payment requires transaction reference (max 200 characters)' using errcode = 'P0001';
    end if;
    if char_length(new.notes) > 2000 then
      raise exception 'PAYMENT_INVALID: notes must be 2000 characters or fewer' using errcode = 'P0001';
    end if;
    if (new.tron_amount_trx is not null and (not public.is_finite_number(new.tron_amount_trx) or new.tron_amount_trx <= 0))
       or (new.tron_exchange_rate is not null and (not public.is_finite_number(new.tron_exchange_rate) or new.tron_exchange_rate <= 0))
       or (new.tron_exchange_rate_timestamp is not null and not pg_catalog.isfinite(new.tron_exchange_rate_timestamp)) then
      raise exception 'PAYMENT_INVALID: invalid TRON amount, rate or timestamp' using errcode = 'P0001';
    end if;
    if new.tron_rate_timestamp_defaulted is true then
      if new.payment_method <> 'tron' then
        raise exception 'PAYMENT_INVALID: timestamp provenance is only valid for TRON' using errcode = 'P0001';
      end if;
      new.tron_exchange_rate_timestamp := now();
    elsif new.payment_method = 'tron' and new.tron_exchange_rate_timestamp is null then
      new.tron_exchange_rate_timestamp := now();
      new.tron_rate_timestamp_defaulted := true;
    else
      new.tron_rate_timestamp_defaulted := false;
    end if;
    if new.payment_method <> 'cash' and new.status <> 'pending' then
      raise exception 'PAYMENT_INVALID: new non-cash payments must start pending' using errcode = 'P0001';
    end if;

    v_remaining := round(coalesce(v_invoice.remaining_balance, 0), 2);
    if round(new.amount, 2) > v_remaining + 0.005 then
      raise exception 'PAYMENT_EXCEEDS_BALANCE: payment amount (%) exceeds outstanding balance (%)', round(new.amount, 2), v_remaining using errcode = 'P0001';
    end if;

    -- v3: identical amount/date/method payments are legitimate. Idempotency
    -- is enforced by invoice_payments_business_idempotency_key_unique.
    if new.idempotency_key is not null
       and (char_length(new.idempotency_key) < 1 or char_length(new.idempotency_key) > 200) then
      raise exception 'PAYMENT_INVALID: idempotency_key must be between 1 and 200 characters' using errcode = 'P0001';
    end if;

    if new.status = 'verified' then
      new.verified_by := case when v_service then coalesce(auth.uid(), new.verified_by) else v_uid end;
      if new.verified_by is null then
        raise exception 'PAYMENT_INVALID: service-role verification requires an explicit verifier' using errcode = 'P0001';
      end if;
      new.verified_at := now();
    else
      -- pending (or rejected) rows cannot carry verification metadata
      new.verified_by := null;
      new.verified_at := null;
    end if;

    -- v3: balance history is derived from the invoice, never client-supplied.
    v_before := round(v_remaining, 2);
    new.customer_balance_before := v_before;
    new.customer_balance_after := round(v_before - round(new.amount, 2), 2);
    if new.customer_balance_after < 0 and new.customer_balance_after > -0.005 then
      new.customer_balance_after := 0;
    end if;
    return new;
  end if;

  if TG_OP = 'DELETE' then
    if old.user_id is distinct from v_uid or v_uid is null then
      raise exception 'FORBIDDEN: payment does not belong to the authenticated user' using errcode = 'P0001';
    end if;
    if old.status <> 'pending' then
      raise exception 'VERIFIED_PAYMENT_PROTECTED: only pending payments can be deleted. % payments are permanent financial records.', old.status using errcode = 'P0001';
    end if;
    return old;
  end if;

  -- ── UPDATE ────────────────────────────────────────────────────────────────
  if old.user_id is distinct from v_uid or v_uid is null then
    raise exception 'FORBIDDEN: payment does not belong to the authenticated user' using errcode = 'P0001';
  end if;

  select * into v_invoice from public.sales_invoices where id = old.invoice_id for update;
  if not found then
    raise exception 'PAYMENT_INVALID: invoice % not found', old.invoice_id using errcode = 'P0001';
  end if;
  if v_invoice.user_id is distinct from v_uid or v_invoice.business_settings_id is distinct from old.business_settings_id then
    raise exception 'FORBIDDEN: payment and invoice must belong to the same business' using errcode = 'P0001';
  end if;

  if new.id is distinct from old.id
     or new.invoice_id is distinct from old.invoice_id
     or new.user_id is distinct from old.user_id
     or new.business_settings_id is distinct from old.business_settings_id
     or new.amount is distinct from old.amount
     or new.payment_method is distinct from old.payment_method
     or new.payment_number is distinct from old.payment_number
     or new.idempotency_key is distinct from old.idempotency_key
     or new.notes is distinct from old.notes
     or new.payment_date is distinct from old.payment_date
     or new.transaction_reference is distinct from old.transaction_reference
     or new.tron_tx_id is distinct from old.tron_tx_id
     or new.tron_amount_trx is distinct from old.tron_amount_trx
     or new.tron_exchange_rate is distinct from old.tron_exchange_rate
     or new.tron_exchange_rate_timestamp is distinct from old.tron_exchange_rate_timestamp
     or new.tron_rate_timestamp_defaulted is distinct from old.tron_rate_timestamp_defaulted then
    raise exception 'PAYMENT_INVALID: recorded payment identity, financial values, date, reference, notes, TRON metadata and idempotency key are immutable' using errcode = 'P0001';
  end if;

  if old.status = 'verified' then
    -- Only admin_note (and updated_at) may change on a verified payment.
    v_old := to_jsonb(old) - array['admin_note','updated_at'];
    v_new := to_jsonb(new) - array['admin_note','updated_at'];
    if v_old is distinct from v_new then
      raise exception 'VERIFIED_PAYMENT_PROTECTED: verified payment % is immutable (only admin_note may change). Reverse with a corrective entry.', old.id using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- Protect all non-whitelisted fields even for pending/rejected records.
  if (to_jsonb(new) - array['status','admin_note','updated_at','verified_by','verified_at','customer_balance_before','customer_balance_after'])
     is distinct from
     (to_jsonb(old) - array['status','admin_note','updated_at','verified_by','verified_at','customer_balance_before','customer_balance_after']) then
    raise exception 'PAYMENT_INVALID: only status/admin_note and server-controlled verification fields may change' using errcode = 'P0001';
  end if;
  if new.status is null or new.status not in ('pending','verified','rejected') then
    raise exception 'PAYMENT_INVALID: invalid payment status' using errcode = 'P0001';
  end if;
  if old.status = 'rejected' and new.status <> 'rejected' then
    raise exception 'PAYMENT_INVALID: rejected payments cannot be re-opened or verified' using errcode = 'P0001';
  end if;

  if old.status = 'pending' and new.status = 'verified' then
    if old.payment_date is null or not pg_catalog.isfinite(old.payment_date)
       or old.payment_date < date '0001-01-01'
       or old.payment_date > public.payment_workspace_today_0010(old.business_settings_id, old.user_id, v_invoice.currency) then
      raise exception 'PAYMENT_INVALID: cannot verify a payment with an invalid or future date' using errcode = 'P0001';
    end if;
    if (old.payment_method <> 'cash' and nullif(regexp_replace(old.transaction_reference, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') is null)
       or char_length(old.transaction_reference) > 200 or old.transaction_reference ~ '[[:cntrl:]]' then
      raise exception 'PAYMENT_INVALID: cannot verify payment without a valid reference; reject and recreate if necessary' using errcode = 'P0001';
    end if;
    v_remaining := round(coalesce(v_invoice.remaining_balance, 0), 2);
    if round(old.amount, 2) > v_remaining + 0.005 then
      raise exception 'PAYMENT_EXCEEDS_BALANCE: cannot verify payment of % against outstanding balance %', round(old.amount, 2), v_remaining using errcode = 'P0001';
    end if;
    new.verified_by := case when v_service then coalesce(auth.uid(), new.verified_by) else v_uid end;
    if new.verified_by is null then
      raise exception 'PAYMENT_INVALID: service-role verification requires an explicit verifier' using errcode = 'P0001';
    end if;
    new.verified_at := now();
    -- v3: true outstanding before/after this payment, derived from invoice.
    v_before := round(v_remaining, 2);
    new.customer_balance_before := v_before;
    new.customer_balance_after := round(v_before - round(old.amount, 2), 2);
    if new.customer_balance_after < 0 and new.customer_balance_after > -0.005 then
      new.customer_balance_after := 0;
    end if;
  else
    -- Pending/rejected rows cannot forge verification metadata or balance history.
    new.verified_by := null;
    new.verified_at := null;
    new.customer_balance_before := old.customer_balance_before;
    new.customer_balance_after := old.customer_balance_after;
  end if;

  return new;
end;
$$;

-- Grants are preserved by CREATE OR REPLACE FUNCTION. Explicitly re-affirm
-- the RPC execution privileges (same as Migration 0009).
revoke all on function public.record_invoice_payment(uuid, jsonb) from public, anon;
grant execute on function public.record_invoice_payment(uuid, jsonb) to authenticated, service_role;

-- 6. Keep verification atomic and owner-only; only this trusted RPC's SQL
-- owner may perform pending -> verified. Direct reject/delete remain intact.
-- No trust in caller-supplied JWT role strings or custom session flags for gate.
create or replace function public.verify_invoice_payment(
  p_payment_id uuid,
  p_admin_note text default null
)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_payment public.invoice_payments%rowtype;
  v_invoice public.sales_invoices%rowtype;
  v_actor   uuid;
  v_verified_sum numeric;
  v_new_remaining numeric;
  v_status  text;
  v_receipt_number text;
  v_receipt jsonb;
  v_signatory text;
  v_row_count integer := 0;
  v_payment_json jsonb;
  v_today date;
begin
  if auth.uid() is null then
    if public.jwt_role() = 'service_role' then
      return json_build_object('success', false, 'code', 'auth_required',
        'error', 'service_role payments must be verified with an authenticated user context');
    end if;
    return json_build_object('success', false, 'code', 'auth_required', 'error', 'Authentication required');
  end if;
  v_actor := auth.uid();

  -- SECURITY DEFINER must never rely on RLS for owner scoping.
  select * into v_payment from public.invoice_payments where id = p_payment_id and user_id = v_actor for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Payment not found');
  end if;

  select * into v_invoice from public.sales_invoices
    where id = v_payment.invoice_id and user_id = v_actor
      and business_settings_id = v_payment.business_settings_id for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Invoice not found');
  end if;

  if v_payment.user_id is distinct from v_actor or v_invoice.user_id is distinct from v_actor then
    return json_build_object('success', false, 'code', 'forbidden', 'error', 'Permission denied — only the invoice owner can verify payments');
  end if;

  if not public.is_verified_admin() and not coalesce(public.has_active_subscription(), false) then
    return json_build_object('success', false, 'code', 'subscription_required', 'error', 'Active subscription required to verify payments');
  end if;

  if v_payment.status = 'verified' then
    return json_build_object('success', false, 'code', 'already_verified', 'error', 'Payment is already verified');
  end if;
  if v_payment.status = 'rejected' then
    return json_build_object('success', false, 'code', 'rejected_cannot_verify', 'error', 'Rejected payments cannot be verified');
  end if;

  if round(v_payment.amount, 2) > round(coalesce(v_invoice.remaining_balance, 0), 2) + 0.005 then
    return json_build_object('success', false, 'code', 'validation',
      'error', format('Cannot verify: payment amount (%s) exceeds current outstanding balance (%s)',
                      round(v_payment.amount, 2), round(coalesce(v_invoice.remaining_balance, 0), 2)));
  end if;

  v_today := public.payment_workspace_today_0010(v_invoice.business_settings_id, v_actor, v_invoice.currency);

  -- Preserve the cash workflow's settings lock before updating invoice/customer.
  perform 1 from public.business_settings where id = v_invoice.business_settings_id and user_id = v_actor for update;
  if not found then
    return json_build_object('success', false, 'code', 'forbidden', 'error', 'Business settings do not belong to the invoice owner');
  end if;

  -- ══════════════════════ DML begins (no RETURN after this point) ═══════════
  update public.invoice_payments set
    status = 'verified',
    verified_by = v_actor,
    verified_at = now(),
    admin_note = coalesce(p_admin_note, admin_note),
    customer_balance_before = round(coalesce(v_invoice.remaining_balance, 0), 2),
    customer_balance_after = round(coalesce(v_invoice.remaining_balance, 0) - v_payment.amount, 2),
    updated_at = now()
  where id = p_payment_id
    and status = 'pending';

  get diagnostics v_row_count = row_count;
  if v_row_count <> 1 then
    raise exception 'INVOICE_UPDATE_EXPECTED_ONE_ROW: payment verification affected % rows — rolling back', v_row_count
      using errcode = 'P0001';
  end if;

  -- Ledger truth: amount_paid = SUM(verified payments)
  select round(coalesce(sum(amount), 0), 2) into v_verified_sum
  from public.invoice_payments
  where invoice_id = v_invoice.id and status = 'verified';

  v_new_remaining := round(v_invoice.grand_total + coalesce(v_invoice.previous_balance, 0) - v_verified_sum, 2);
  if v_new_remaining < 0 and v_new_remaining > -0.005 then
    v_new_remaining := 0;
  end if;

  if v_new_remaining <= 0.005 then
    v_status := 'paid';
  elsif v_verified_sum > 0 then
    v_status := 'partial';
  elsif v_invoice.due_date is not null and v_invoice.due_date < v_today then
    v_status := 'overdue';
  else
    v_status := 'unpaid';
  end if;

  update public.sales_invoices set
    amount_paid       = v_verified_sum,
    remaining_balance = v_new_remaining,
    payment_status    = v_status,
    updated_at        = now()
  where id = v_invoice.id;

  get diagnostics v_row_count = row_count;
  if v_row_count <> 1 then
    raise exception 'INVOICE_UPDATE_EXPECTED_ONE_ROW: invoice ledger update affected % rows — rolling back', v_row_count
      using errcode = 'P0001';
  end if;

  -- Receipt: create if missing (unique per payment enforced by index + trigger)
  select to_jsonb(r.*) into v_receipt
  from public.payment_receipts r where r.payment_id = p_payment_id limit 1;

  if v_receipt is null then
    perform 1 from public.business_settings where id = v_invoice.business_settings_id for update;
    v_receipt_number := public.next_receipt_number_locked(v_invoice.business_settings_id);
    select authorised_signatory_name into v_signatory
      from public.business_settings where id = v_invoice.business_settings_id;

    insert into public.payment_receipts (
      user_id, business_settings_id, invoice_id, payment_id, receipt_number,
      receipt_date, customer_name, amount_received, payment_method,
      transaction_reference, remaining_balance, authorised_signatory, notes
    ) values (
      v_actor, v_invoice.business_settings_id, v_invoice.id, p_payment_id, v_receipt_number,
      v_payment.payment_date, v_invoice.customer_name, round(v_payment.amount, 2), v_payment.payment_method,
      v_payment.transaction_reference, v_new_remaining, v_signatory,
      format('Payment received for invoice %s', v_invoice.invoice_number)
    )
    returning to_jsonb(payment_receipts.*) into v_receipt;
  end if;

  if v_invoice.customer_id is not null then
    perform 1 from public.business_customers where id = v_invoice.customer_id and user_id = v_actor for update;
    if not found then
      raise exception 'FORBIDDEN: invoice customer does not belong to the invoice owner' using errcode = 'P0001';
    end if;
    update public.business_customers c
    set outstanding_balance = coalesce((
          select round(coalesce(sum(si.remaining_balance), 0), 2)
          from public.sales_invoices si
          where si.customer_id = c.id
            and si.user_id = v_actor
            and si.is_archived = false
        ), 0),
        updated_at = now()
    where c.id = v_invoice.customer_id and c.user_id = v_actor;
  end if;

  select to_jsonb(p.*) into v_payment_json from public.invoice_payments p where p.id = p_payment_id;

  return json_build_object(
    'success',        true,
    'payment',        v_payment_json,
    'receipt',        v_receipt,
    'invoice_status', v_status,
    'remaining_balance', v_new_remaining
  );
exception
  when others then
    if sqlerrm like 'INVOICE_UPDATE_EXPECTED_ONE_ROW%' then
      return json_build_object('success', false, 'code', 'concurrent_modification', 'error', sqlerrm);
    end if;
    if sqlerrm like 'PAYMENT_INVALID%' or sqlerrm like 'PAYMENT_EXCEEDS_BALANCE%' then
      return json_build_object('success', false, 'code', 'validation', 'error', sqlerrm);
    end if;
    if sqlerrm like 'SUBSCRIPTION_REQUIRED%' then
      return json_build_object('success', false, 'code', 'subscription_required', 'error', sqlerrm);
    end if;
    if sqlerrm like 'LEDGER_MISMATCH%' or sqlerrm like 'INVOICE_LEDGER_MISMATCH%' or sqlerrm like 'VERIFIED_PAYMENT_REQUIRES_RECEIPT%' then
      return json_build_object('success', false, 'code', 'ledger_mismatch', 'error', sqlerrm);
    end if;
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
end;
$$;

revoke all on function public.verify_invoice_payment(uuid, text) from public, anon;
grant execute on function public.verify_invoice_payment(uuid, text) to authenticated, service_role;

-- Fail closed if the installation has an unsafe RPC owner. All checks run in
-- the migration transaction; do not change database roles to satisfy this check.
do $$
declare
  v_owner oid;
begin
  select p.proowner into v_owner from pg_catalog.pg_proc p
  where p.oid = 'public.verify_invoice_payment(uuid,text)'::regprocedure;
  if v_owner is null or exists (
    select 1 from pg_catalog.pg_roles r
    where r.rolname in ('anon','authenticated','authenticator','service_role')
      and (r.rolsuper or pg_catalog.pg_has_role(r.oid, v_owner, 'MEMBER'))
  ) then
    raise exception 'MIGRATION_0010_UNSAFE_OWNER: verification RPC owner must be a trusted database role';
  end if;
end;
$$;

create or replace function public.require_payment_verification_rpc_0010()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_owner name;
begin
  if old.status = 'pending' and new.status = 'verified' then
    select pg_catalog.pg_get_userbyid(p.proowner) into v_owner
    from pg_catalog.pg_proc p where p.oid = 'public.verify_invoice_payment(uuid,text)'::regprocedure;
    if v_owner is null or current_user is distinct from v_owner then
      raise exception 'PAYMENT_INVALID: verify pending payments using verify_invoice_payment RPC' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.require_payment_verification_rpc_0010() from public, anon, authenticated;
drop trigger if exists trg_invoice_payments_0010_verify_rpc on public.invoice_payments;
create trigger trg_invoice_payments_0010_verify_rpc
  before update on public.invoice_payments for each row
  execute function public.require_payment_verification_rpc_0010();

-- Keep the V4 guard non-callable through the public API. Existing guard and
-- deferred receipt/ledger triggers remain installed and enabled.
revoke all on function public.enforce_invoice_payments_guard() from public, anon, authenticated;

-- 7. Installation assertions (read-only catalog checks; no test financial rows).
do $$
begin
  if not exists (select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.invoice_payments'::regclass and tgname = 'trg_invoice_payments_guard' and tgenabled in ('O','A') and not tgisinternal)
    or not exists (select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.invoice_payments'::regclass and tgname = 'trg_payment_requires_receipt' and tgdeferrable and tginitdeferred and tgenabled in ('O','A'))
    or not exists (select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.invoice_payments'::regclass and tgname = 'trg_invoice_ledger_at_commit' and tgdeferrable and tginitdeferred and tgenabled in ('O','A'))
    or not exists (select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.payment_receipts'::regclass and tgname = 'trg_payment_receipts_guard' and tgenabled in ('O','A')) then
    raise exception 'MIGRATION_0010_PREREQUISITES: required V4 payment/receipt/ledger triggers missing or disabled';
  end if;
  if not exists (select 1 from pg_catalog.pg_index where indexrelid = to_regclass('public.invoice_payments_business_idempotency_key_unique') and indisunique and indisvalid and indisready)
    or not exists (select 1 from pg_catalog.pg_index where indexrelid = to_regclass('public.payment_receipts_payment_id_unique') and indisunique and indisvalid and indisready) then
    raise exception 'MIGRATION_0010_PREREQUISITES: required uniqueness indexes missing or invalid';
  end if;
  if exists (select 1 from pg_catalog.pg_class where oid in ('public.invoice_payments'::regclass, 'public.payment_receipts'::regclass, 'public.sales_invoices'::regclass, 'public.business_settings'::regclass) and not relrowsecurity) then
    raise exception 'MIGRATION_0010_PREREQUISITES: RLS must remain enabled';
  end if;
  if pg_catalog.has_function_privilege('anon','public.record_invoice_payment(uuid,jsonb)','EXECUTE')
     or pg_catalog.has_function_privilege('anon','public.verify_invoice_payment(uuid,text)','EXECUTE') then
    raise exception 'MIGRATION_0010_PREREQUISITES: anonymous payment RPC execution must be denied';
  end if;
end;
$$;

commit;
