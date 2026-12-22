-- Staging first. No historical tender can be inferred from an invoice balance.
begin;
alter table public.invoice_payments add column cash_tendered numeric(14,2)
  check (cash_tendered is null or (payment_method='cash' and cash_tendered >= amount and cash_tendered <= 999999999999.99));
-- Same signature and invoker privileges as 0010. Capture in the original insert.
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
  v_cash numeric;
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

  -- Omitted tender stays unknown for old clients and non-POS payments.
  if p_payload ->> 'cash_tendered' is not null then
    if v_method <> 'cash' or jsonb_typeof(p_payload->'cash_tendered') <> 'number' then
      return json_build_object('success',false,'code','validation','error','Invalid cash tender');
    end if;
    v_cash := (p_payload->>'cash_tendered')::numeric;
    if v_cash <> round(v_cash,2) or v_cash < v_amount or v_cash > 999999999999.99 then
      return json_build_object('success',false,'code','validation','error','Check cash tender and amount applied');
    end if;
  elsif v_method = 'cash' and p_payload->'exact_cash' = 'true'::jsonb then
    v_cash := v_amount;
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
    cash_tendered, amount, payment_method, transaction_reference, idempotency_key, notes,
    tron_tx_id, tron_amount_trx, tron_exchange_rate, tron_exchange_rate_timestamp, tron_rate_timestamp_defaulted,
    status, verified_by, verified_at,
    customer_balance_before, customer_balance_after
  ) values (
    v_actor, v_business_id, p_invoice_id, v_payment_number, v_date,
    v_cash, v_amount, v_method, v_ref, v_idem, v_notes,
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

-- One consistent detail snapshot. Calendar dates match 0020. Movement timestamps
-- use the half-open local business day, including daylight-saving changes.
create function public.audit_export_rows(p_day date) returns jsonb
language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
with b as (
 select id,user_id,default_currency,public.workspace_timezone(id,user_id,default_currency) zone
 from public.business_settings where user_id=auth.uid()
), invoices as (
 select i.*,coalesce(nullif(trim(i.currency),''),b.default_currency,'PKR') cur,
 coalesce(nullif(trim(i.customer_name),''),nullif(trim(c.customer_name),''),'Walk-in customer') party
 from public.sales_invoices i join b on b.id=i.business_settings_id and b.user_id=i.user_id
 left join public.business_customers c on c.id=i.customer_id and c.user_id=i.user_id
), payments as (
 select p.*,i.invoice_number,i.cur,i.party from public.invoice_payments p join invoices i
 on p.invoice_id=i.id and p.user_id=i.user_id and p.business_settings_id=i.business_settings_id
)
select jsonb_build_object(
 'invoices',coalesce((select jsonb_agg(jsonb_build_array(invoice_number,invoice_date,party,cur,subtotal,total_tax,total_discount,grand_total,amount_paid,remaining_balance,payment_status) order by created_at,id) from invoices where invoice_date=p_day and not is_draft),'[]'),
 'payments',coalesce((select jsonb_agg(jsonb_build_array(payment_number,payment_date,invoice_number,party,cur,payment_method,amount,status,cash_tendered,cash_tendered-amount) order by created_at,id) from payments where payment_date=p_day),'[]'),
 'receipts',coalesce((select jsonb_agg(jsonb_build_array(r.receipt_number,r.receipt_date,p.invoice_number,p.payment_number,p.party,p.cur,r.payment_method,r.amount_received,r.remaining_balance) order by r.created_at,r.id)
 from public.payment_receipts r join payments p on p.id=r.payment_id and p.user_id=r.user_id and p.business_settings_id=r.business_settings_id where r.receipt_date=p_day),'[]'),
 'movements',coalesce((select jsonb_agg(jsonb_build_array(m.id,m.created_at,m.product_name,m.sku,m.movement_type,m.quantity_delta,m.balance_after,coalesce(i.invoice_number,m.reference_id::text),m.notes) order by m.created_at,m.id)
 from public.inventory_movements m join b on b.user_id=m.user_id and b.id=m.business_settings_id
 left join invoices i on i.id=m.reference_id and m.reference_type='invoice'
 where m.created_at >= (p_day::timestamp at time zone b.zone) and m.created_at < ((p_day+1)::timestamp at time zone b.zone)),'[]')
) from b;
$$;
revoke all on function public.audit_export_rows(date) from public,anon;
grant execute on function public.audit_export_rows(date) to authenticated;
commit;
