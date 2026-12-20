-- ============================================================================
-- Migration 0018: Atomic POS checkout + all-or-nothing inventory + balances.
--
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) ONLY.
-- Production (jgbjrbozpcnihujgpvlm) is NOT modified by this release.
--
-- Problem fixed (INV-00011 / RCT-00004 incident):
--   The POS UI orchestrated four separate RPC calls (create invoice, apply
--   inventory, record payment, create receipt). When the inventory step
--   returned INSUFFICIENT_STOCK the UI continued anyway, so a paid invoice +
--   verified payment + receipt were persisted while NO stock was deducted.
--   The screen simultaneously showed "Sale complete / Paid / Receipt ready"
--   and "Cannot complete checkout: requested quantity exceeds available
--   stock", and stock movements showed a dash.
--
-- Changes:
--   1. apply_invoice_inventory_movements():
--        Now validates EVERY line (under deterministic per-product advisory
--        locks) BEFORE inserting any movement. If any line is short, NO
--        movement is inserted (all-or-nothing). Previously, lines processed
--        before the short line could still have been inserted.
--   2. pos_checkout(p_invoice, p_lines, p_payment):
--        New single-transaction POS checkout. Inside ONE database transaction:
--          a) validates requested stock for every line BEFORE any DML;
--          b) creates the invoice + lines (reusing create_invoice_with_lines);
--          c) applies sale inventory movements (apply_invoice_inventory_movements);
--          d) records the payment (+ auto-receipt for cash) via
--             record_invoice_payment.
--        Any failure in b/c/d raises and rolls the whole block back, so an
--        insufficient-stock sale never leaves an invoice, payment or receipt.
--        Retries with the same invoice / payment idempotency keys replay the
--        original completed sale (no duplicate invoice/payment/receipt/stock).
--   3. inventory_balances():
--        Read-only jsonb map {product_id: available_qty} for the caller's
--        workspace, used by the POS product lookup / Product Directory stock
--        columns.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. inventory_balances(): available quantity per product for the caller.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_balances()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(t.product_id::text, t.balance), '{}'::jsonb)
  from (
    select m.product_id, round(sum(m.quantity_delta), 4) as balance
    from public.inventory_movements m
    where m.user_id = auth.uid()
    group by m.product_id
  ) t;
$$;

revoke all on function public.inventory_balances() from public, anon;
grant execute on function public.inventory_balances() to authenticated, service_role;

comment on function public.inventory_balances() is
  'Available stock quantity per product (sum of inventory movements) for the authenticated user. Read-only.';

-- ---------------------------------------------------------------------------
-- 2. apply_invoice_inventory_movements(): validate-all-then-insert.
--    Keeps the 0016 signature, grants, advisory lock keys and idempotency.
-- ---------------------------------------------------------------------------
create or replace function public.apply_invoice_inventory_movements(p_invoice_id uuid)
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_invoice public.sales_invoices%rowtype;
  v_line public.sales_invoice_lines%rowtype;
  v_actor uuid;
  v_balance numeric(14,4);
  v_available numeric(14,4);
  v_applied integer := 0;
  v_already integer := 0;
  v_shortfalls jsonb := '[]'::jsonb;
  v_invoice_lock bigint;
  v_product_lock bigint;
  v_current_pid uuid;
begin
  perform public.require_business_write_access();

  v_actor := auth.uid();

  select * into v_invoice
    from public.sales_invoices
    where id = p_invoice_id and user_id = v_actor;
  if not found then
    return json_build_object('success', false, 'code', 'INVOICE_NOT_FOUND');
  end if;
  if v_invoice.is_draft then
    return json_build_object('success', false, 'code', 'INVOICE_IS_DRAFT');
  end if;

  -- Lock keyed on (user, invoice): serialises retries of the same invoice.
  v_invoice_lock := hashtext(v_actor::text || ':' || p_invoice_id::text);
  perform pg_advisory_xact_lock(v_invoice_lock);

  -- Pass 0: acquire per-product advisory locks in deterministic product_id
  -- order (deadlock-free when concurrent checkouts reference different
  -- products in different line orders). Same lock key as 0016 so standalone
  -- calls and pos_checkout serialise against each other.
  for v_current_pid in
    select distinct l.product_id
    from public.sales_invoice_lines l
    where l.invoice_id = p_invoice_id
      and l.quantity <> 0
      and l.product_id is not null
      and not exists (
        select 1 from public.inventory_movements m
        where m.user_id = v_actor
          and m.reference_type = 'invoice'
          and m.reference_id = p_invoice_id
          and m.line_number = l.line_number
      )
    order by l.product_id
  loop
    v_product_lock := hashtext(v_actor::text || '|' || v_current_pid::text);
    perform pg_advisory_xact_lock(v_product_lock);
  end loop;

  -- Pass 1: validate ALL lines BEFORE any insert. Lines are processed in
  -- (product_id, line_number) order while carrying a running available balance
  -- per product, so multiple lines of the same product are checked correctly.
  v_current_pid := null;
  v_available := 0;

  for v_line in
    select * from public.sales_invoice_lines l
    where l.invoice_id = p_invoice_id
    order by l.product_id nulls last, l.line_number
  loop
    if v_line.quantity = 0 or v_line.product_id is null then
      continue;
    end if;

    if exists (
      select 1 from public.inventory_movements
      where user_id = v_actor
        and reference_type = 'invoice'
        and reference_id = p_invoice_id
        and line_number = v_line.line_number
    ) then
      v_already := v_already + 1;
      continue;
    end if;

    if v_current_pid is distinct from v_line.product_id then
      v_current_pid := v_line.product_id;
      select coalesce(sum(quantity_delta), 0) into v_available
        from public.inventory_movements
        where user_id = v_actor and product_id = v_line.product_id;
    end if;

    if v_available < v_line.quantity then
      v_shortfalls := v_shortfalls || jsonb_build_object(
        'line_number', v_line.line_number,
        'product_id', v_line.product_id,
        'product_name', v_line.product_name,
        'sku', v_line.sku,
        'available', v_available,
        'requested', v_line.quantity,
        'shortfall', v_line.quantity - v_available
      );
    else
      v_available := v_available - v_line.quantity;
    end if;
  end loop;

  -- Any shortfall blocks the ENTIRE invoice (no partial deductions).
  if jsonb_array_length(v_shortfalls) > 0 then
    return json_build_object(
      'success', false,
      'code', 'INSUFFICIENT_STOCK',
      'applied', 0,
      'already_applied', v_already,
      'shortfalls', v_shortfalls,
      'error', 'Cannot complete checkout: requested quantity exceeds available stock',
      'note', 'Record a stock-in or reduce the sold quantity.'
    );
  end if;

  -- Pass 2: insert movements (all lines validated). Running balance is kept
  -- per product so multiple lines of one product get correct balance_after.
  v_current_pid := null;
  v_balance := 0;

  for v_line in
    select * from public.sales_invoice_lines l
    where l.invoice_id = p_invoice_id
    order by l.product_id nulls last, l.line_number
  loop
    if v_line.quantity = 0 or v_line.product_id is null then
      continue;
    end if;

    if exists (
      select 1 from public.inventory_movements
      where user_id = v_actor
        and reference_type = 'invoice'
        and reference_id = p_invoice_id
        and line_number = v_line.line_number
    ) then
      continue;
    end if;

    if v_current_pid is distinct from v_line.product_id then
      v_current_pid := v_line.product_id;
      select coalesce(sum(quantity_delta), 0) into v_balance
        from public.inventory_movements
        where user_id = v_actor and product_id = v_line.product_id;
    end if;

    v_balance := v_balance - v_line.quantity;

    insert into public.inventory_movements (
      user_id, business_settings_id, product_id, movement_type,
      quantity_delta, unit_cost, reference_type, reference_id, line_number,
      idempotency_key, product_name, sku, barcode, notes, balance_after
    ) values (
      v_actor, v_invoice.business_settings_id, v_line.product_id, 'sale',
      -v_line.quantity, v_line.unit_price, 'invoice', p_invoice_id, v_line.line_number,
      'invoice:' || p_invoice_id::text || ':' || v_line.line_number::text,
      v_line.product_name, v_line.sku, v_line.barcode, null,
      v_balance
    );
    v_applied := v_applied + 1;
  end loop;

  return json_build_object(
    'success', true, 'applied', v_applied, 'already_applied', v_already,
    'invoice_id', p_invoice_id,
    'note', case when v_already > 0
      then 'Some movements were already applied (idempotent)' end
  );
end;
$$;

revoke all on function public.apply_invoice_inventory_movements(uuid) from public, anon;
grant execute on function public.apply_invoice_inventory_movements(uuid) to authenticated, service_role;

comment on function public.apply_invoice_inventory_movements(uuid) is
  'Applies stock-out movements for a finalized invoice. Validates ALL lines under deterministic product advisory locks before inserting any movement (all-or-nothing, blocks negative balances with INSUFFICIENT_STOCK). Idempotent per invoice line.';

-- ---------------------------------------------------------------------------
-- 3. pos_checkout(): single-transaction POS sale.
--    invoice + lines + inventory + payment (+ cash auto receipt) all-or-nothing.
-- ---------------------------------------------------------------------------
create or replace function public.pos_checkout(
  p_invoice jsonb,
  p_lines   jsonb,
  p_payment jsonb
)
returns json
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_settings_id uuid;
  v_owner uuid;
  v_idem_key text;
  v_pay_idem text;
  v_existing public.sales_invoices%rowtype;
  v_invoice_row public.business_settings%rowtype;
  v_line_json jsonb;
  v_ln record;
  v_pid_txt text;
  v_product_id uuid;
  v_qty numeric;
  v_current_pid uuid;
  v_available numeric(14,4);
  v_shortfalls jsonb := '[]'::jsonb;
  v_lock bigint;
  v_inv_res jsonb;
  v_inv_id uuid;
  v_invoice jsonb;
  v_applied jsonb;
  v_pay_payload jsonb;
  v_pay_res jsonb;
  v_payment jsonb;
  v_receipt jsonb;
  v_move_cnt integer;
  v_abort jsonb;
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  -- 1. Authentication
  v_actor := auth.uid();
  if v_actor is null then
    return json_build_object('success', false, 'code', 'auth_required', 'error', 'Authentication required');
  end if;

  if p_invoice is null or jsonb_typeof(p_invoice) <> 'object' then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Invoice payload must be a JSON object');
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    return json_build_object('success', false, 'code', 'validation', 'error', 'At least one line item is required');
  end if;
  if p_payment is null or jsonb_typeof(p_payment) <> 'object' then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Payment payload must be a JSON object');
  end if;

  -- Idempotency keys are required for the atomic POS path so network retries
  -- and double-clicks replay instead of duplicating.
  v_idem_key := nullif(trim(coalesce(p_invoice ->> 'idempotency_key', '')), '');
  if v_idem_key is null then
    return json_build_object('success', false, 'code', 'validation', 'error', 'An invoice idempotency key is required for checkout');
  end if;
  v_pay_idem := nullif(trim(coalesce(p_payment ->> 'idempotency_key', '')), '');
  if v_pay_idem is null then
    return json_build_object('success', false, 'code', 'validation', 'error', 'A payment idempotency key is required for checkout');
  end if;

  -- 2. Subscription / write access check (structured error)
  begin
    perform public.require_business_write_access();
  exception when others then
    return json_build_object('success', false,
      'code', case when sqlerrm like 'SUBSCRIPTION_REQUIRED%' then 'subscription_required'
                   when sqlerrm like 'AUTH_REQUIRED%' then 'auth_required'
                   else 'validation' end,
      'error', sqlerrm);
  end;

  -- 3. Resolve business settings + ownership (mirrors create_invoice_with_lines)
  v_pid_txt := nullif(trim(coalesce(p_invoice ->> 'business_settings_id', '')), '');
  if v_pid_txt is null or v_pid_txt !~ v_uuid_re then
    return json_build_object('success', false, 'code', 'validation', 'error', 'business_settings_id is required');
  end if;
  v_settings_id := v_pid_txt::uuid;

  -- Lock the workspace settings row first: serialises concurrent checkouts
  -- (including double-clicks / same-key retries) in the same lock order as
  -- create_invoice_with_lines and record_invoice_payment, so two requests with
  -- the same idempotency key cannot both pass the replay check below before
  -- the first one commits.
  select * into v_invoice_row from public.business_settings where id = v_settings_id for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Business settings not found');
  end if;
  v_owner := v_invoice_row.user_id;
  if v_owner <> v_actor then
    return json_build_object('success', false, 'code', 'forbidden',
      'error', 'Business settings do not belong to the authenticated user');
  end if;

  -- Serialise same-idempotency-key requests as well (belt and suspenders).
  perform pg_advisory_xact_lock(hashtext(v_actor::text || '|pos_idem|' || v_idem_key));

  -- 4. Idempotent replay: same invoice key already completed -> return original.
  select * into v_existing from public.sales_invoices
    where user_id = v_actor and idempotency_key = v_idem_key
    limit 1;
  if found then
    v_payment := null;
    v_receipt := null;
    select to_jsonb(p.*) into v_payment
      from public.invoice_payments p
      where p.invoice_id = v_existing.id and p.idempotency_key = v_pay_idem
      limit 1;
    if v_payment is null then
      select to_jsonb(p.*) into v_payment
        from public.invoice_payments p
        where p.invoice_id = v_existing.id
        order by p.created_at desc
        limit 1;
    end if;
    if v_payment is not null then
      select to_jsonb(r.*) into v_receipt
        from public.payment_receipts r
        where r.payment_id = (v_payment ->> 'id')::uuid
        limit 1;
    end if;
    select count(*) into v_move_cnt
      from public.inventory_movements m
      where m.user_id = v_actor and m.reference_type = 'invoice' and m.reference_id = v_existing.id;
    return json_build_object(
      'success', true,
      'invoice', to_jsonb(v_existing),
      'payment', v_payment,
      'receipt', v_receipt,
      'already_existed', true,
      'idempotent_replay', true,
      'auto_confirmed', (v_payment is not null and v_payment ->> 'status' = 'verified'),
      'inventory', json_build_object('success', true, 'applied', 0, 'already_applied', v_move_cnt, 'invoice_id', v_existing.id)
    );
  end if;

  -- 5. Acquire per-product advisory locks in deterministic product_id order
  --    (same key expression as apply_invoice_inventory_movements).
  for v_current_pid in
    select distinct (t.value ->> 'product_id')::uuid as product_id
    from jsonb_array_elements(p_lines) t(value)
    where nullif(trim(coalesce(t.value ->> 'product_id', '')), '') is not null
    order by 1
  loop
    v_lock := hashtext(v_actor::text || '|' || v_current_pid::text);
    perform pg_advisory_xact_lock(v_lock);
  end loop;

  -- 6. Inventory pre-validation BEFORE any DML.
  --    Lines ordered by (product_id, original position) with a running
  --    available balance per product so multiple lines of one product stack.
  v_current_pid := null;
  v_available := 0;

  for v_ln in
    select t.value, t.ord
    from jsonb_array_elements(p_lines) with ordinality as t(value, ord)
    order by nullif(trim(coalesce(t.value ->> 'product_id', '')), '')::uuid nulls last, t.ord
  loop
    v_pid_txt := nullif(trim(coalesce(v_ln.value ->> 'product_id', '')), '');
    if v_pid_txt is null then
      continue; -- non-inventory line (service / custom item)
    end if;
    if v_pid_txt !~ v_uuid_re then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: product_id is not a valid identifier', v_ln.ord));
    end if;
    v_product_id := v_pid_txt::uuid;

    begin
      v_qty := coalesce((v_ln.value ->> 'quantity')::numeric, 0);
    exception when others then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: quantity must be a number', v_ln.ord));
    end;
    if v_qty <= 0 then
      continue;
    end if;

    if v_current_pid is distinct from v_product_id then
      v_current_pid := v_product_id;
      select coalesce(sum(quantity_delta), 0) into v_available
        from public.inventory_movements
        where user_id = v_actor and product_id = v_product_id;
    end if;

    if v_available < v_qty then
      v_shortfalls := v_shortfalls || jsonb_build_object(
        'line_number', v_ln.ord,
        'product_id', v_product_id,
        'product_name', coalesce(v_ln.value ->> 'product_name', ''),
        'sku', v_ln.value ->> 'sku',
        'available', v_available,
        'requested', v_qty,
        'shortfall', v_qty - v_available
      );
    else
      v_available := v_available - v_qty;
    end if;
  end loop;

  if jsonb_array_length(v_shortfalls) > 0 then
    return json_build_object(
      'success', false,
      'code', 'INSUFFICIENT_STOCK',
      'error', 'Cannot complete checkout: requested quantity exceeds available stock',
      'shortfalls', v_shortfalls,
      'applied', 0,
      'already_applied', 0
    );
  end if;

  -- 7. Atomic DML block: invoice + lines + inventory + payment (+ receipt).
  --    Any failure raises, the exception handler below rolls back EVERYTHING
  --    done inside this block and returns a structured error.
  begin
    -- 7a. Create invoice + lines (validates payload, generates invoice number)
    v_inv_res := public.create_invoice_with_lines(p_invoice, p_lines);
    if v_inv_res is null or not coalesce((v_inv_res ->> 'success')::boolean, false) then
      return json_build_object('success', false,
        'code', coalesce(v_inv_res ->> 'code', 'invoice_failed'),
        'error', coalesce(v_inv_res ->> 'error', 'Invoice could not be created'));
    end if;

    v_invoice := v_inv_res -> 'invoice';
    v_inv_id := (v_invoice ->> 'id')::uuid;

    -- 7b. Concurrent same-key retry: create_invoice_with_lines returned the
    --     original invoice. Return its existing payment/receipt; do not
    --     apply inventory or record payment again.
    if coalesce((v_inv_res ->> 'already_existed')::boolean, false) then
      select * into v_existing from public.sales_invoices where id = v_inv_id;
      v_payment := null;
      v_receipt := null;
      select to_jsonb(p.*) into v_payment
        from public.invoice_payments p
        where p.invoice_id = v_inv_id and p.idempotency_key = v_pay_idem
        limit 1;
      if v_payment is null then
        select to_jsonb(p.*) into v_payment
          from public.invoice_payments p
          where p.invoice_id = v_inv_id
          order by p.created_at desc
          limit 1;
      end if;
      if v_payment is not null then
        select to_jsonb(r.*) into v_receipt
          from public.payment_receipts r
          where r.payment_id = (v_payment ->> 'id')::uuid
          limit 1;
      end if;
      select count(*) into v_move_cnt
        from public.inventory_movements m
        where m.user_id = v_actor and m.reference_type = 'invoice' and m.reference_id = v_inv_id;
      return json_build_object(
        'success', true,
        'invoice', to_jsonb(v_existing),
        'payment', v_payment,
        'receipt', v_receipt,
        'already_existed', true,
        'idempotent_replay', true,
        'auto_confirmed', (v_payment is not null and v_payment ->> 'status' = 'verified'),
        'inventory', json_build_object('success', true, 'applied', 0, 'already_applied', v_move_cnt, 'invoice_id', v_inv_id)
      );
    end if;

    -- 7c. Apply stock-out movements (re-validates under the same locks).
    v_applied := public.apply_invoice_inventory_movements(v_inv_id);
    if v_applied is null or not coalesce((v_applied ->> 'success')::boolean, false) then
      raise exception using errcode = 'P0001',
        message = 'POS_ABORT:' || json_build_object(
          'code', coalesce(v_applied ->> 'code', 'INVENTORY_FAILED'),
          'error', coalesce(v_applied ->> 'error', 'Stock could not be updated'),
          'shortfalls', coalesce(v_applied -> 'shortfalls', '[]'::jsonb)
        )::text;
    end if;

    -- 7d. Record payment. If the caller omitted the amount, settle the full
    --     remaining balance from the authoritative invoice row.
    v_pay_payload := p_payment;
    if nullif(trim(coalesce(v_pay_payload ->> 'amount', '')), '') is null then
      v_pay_payload := jsonb_set(
        v_pay_payload,
        '{amount}',
        to_jsonb(coalesce((v_invoice ->> 'remaining_balance')::numeric, (v_invoice ->> 'grand_total')::numeric))
      );
    end if;
    v_pay_res := public.record_invoice_payment(v_inv_id, v_pay_payload);
    if v_pay_res is null or not coalesce((v_pay_res ->> 'success')::boolean, false) then
      raise exception using errcode = 'P0001',
        message = 'POS_ABORT:' || json_build_object(
          'code', coalesce(v_pay_res ->> 'code', 'payment_failed'),
          'error', coalesce(v_pay_res ->> 'error', 'Payment could not be recorded')
        )::text;
    end if;

    -- Re-read the updated invoice (payment_status, amount_paid, remaining_balance)
    select to_jsonb(si.*) into v_invoice
      from public.sales_invoices si where si.id = v_inv_id;

    return json_build_object(
      'success', true,
      'invoice', v_invoice,
      'lines_count', v_inv_res -> 'lines_count',
      'payment', v_pay_res -> 'payment',
      'receipt', v_pay_res -> 'receipt',
      'auto_confirmed', coalesce((v_pay_res ->> 'auto_confirmed')::boolean, false),
      'inventory', v_applied,
      'already_existed', false
    );
  exception
    when others then
      if sqlerrm like 'POS_ABORT:%' then
        v_abort := substring(sqlerrm from '^POS_ABORT:(.*)$')::jsonb;
        return json_build_object(
          'success', false,
          'code', coalesce(v_abort ->> 'code', 'checkout_failed'),
          'error', coalesce(v_abort ->> 'error', 'Checkout could not be completed'),
          'shortfalls', coalesce(v_abort -> 'shortfalls', '[]'::jsonb)
        );
      end if;
      return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
  end;
end;
$$;

revoke all on function public.pos_checkout(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.pos_checkout(jsonb, jsonb, jsonb) to authenticated, service_role;

comment on function public.pos_checkout(jsonb, jsonb, jsonb) is
  'Atomic POS checkout: validates stock for all lines before any DML, then creates invoice + lines, applies sale inventory, and records payment (+ auto receipt for cash) in one transaction. Rolls everything back on any failure. Idempotent on invoice/payment idempotency keys.';
