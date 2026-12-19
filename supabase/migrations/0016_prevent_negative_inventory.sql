-- ============================================================================
-- Migration 0016: Prevent negative inventory balances.
--
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) ONLY.
-- Production (jgbjrbozpcnihujgpvlm) must NOT receive this migration.
--
-- Changes:
--   1. apply_invoice_inventory_movements(): blocks a sale that would drive
--      any product's ledger balance negative. Returns INSUFFICIENT_STOCK with
--      per-line shortfall details instead of inserting the movements. The
--      whole check runs under a per-user/invoice advisory lock AND a per-product
--      advisory lock acquired inside the line loop, so concurrent checkouts
--      (even of different invoices for the same product) are serialized and
--      only one succeeds in deducting the last available unit.
--   2. Repairs the two existing negative staging balances (test sales made
--      before any stock-in was recorded) with idempotent adjustment_in
--      movements restoring the balance to exactly zero.
--
-- Idempotency of the original RPC is preserved (per-invoice-line existence
-- check + unique (user_id, idempotency_key) index).
-- ============================================================================

begin;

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
  v_applied integer := 0;
  v_already integer := 0;
  v_shortfalls jsonb := '[]'::jsonb;
  v_invoice_lock bigint;
  v_product_lock bigint;
  v_line_number integer;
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

  -- Advisory lock keyed on (user, invoice): serialises retries and concurrent
  -- checkouts of the same invoice so the balance check + insert is atomic.
  v_invoice_lock := hashtext(v_actor::text || ':' || p_invoice_id::text);
  perform pg_advisory_xact_lock(v_invoice_lock);

  v_line_number := 0;

  for v_line in
    select * from public.sales_invoice_lines
    where invoice_id = p_invoice_id
    order by line_number
  loop
    v_line_number := v_line.line_number;

    if v_line.quantity = 0 or v_line.product_id is null then
      continue;
    end if;

    -- Idempotency: a movement for this invoice line already exists — skip.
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

    -- Product-level advisory lock: serialises concurrent checkouts of the
    -- same product across different invoices, preventing race conditions
    -- where two checkouts both read the same balance and both deduct.
    v_product_lock := hashtext(v_actor::text || '|' || v_line.product_id::text);
    perform pg_advisory_xact_lock(v_product_lock);

    -- Read the current balance under both locks (invoice + product).
    select coalesce(sum(quantity_delta), 0) into v_balance
      from public.inventory_movements
      where user_id = v_actor and product_id = v_line.product_id;

    -- NEGATIVE-STOCK GUARD: block the deduction when it would overdraw.
    if v_balance < v_line.quantity then
      v_shortfalls := v_shortfalls || jsonb_build_object(
        'line_number', v_line.line_number,
        'product_id', v_line.product_id,
        'product_name', v_line.product_name,
        'sku', v_line.sku,
        'available', v_balance,
        'requested', v_line.quantity,
        'shortfall', v_line.quantity - v_balance
      );
      -- Release the product lock before continuing to next line
      -- (PostgreSQL auto-releases xact-level locks, but explicit is clearer).
      continue;
    end if;

    insert into public.inventory_movements (
      user_id, business_settings_id, product_id, movement_type,
      quantity_delta, unit_cost, reference_type, reference_id, line_number,
      idempotency_key, product_name, sku, barcode, notes, balance_after
    ) values (
      v_actor, v_invoice.business_settings_id, v_line.product_id, 'sale',
      -v_line.quantity, v_line.unit_price, 'invoice', p_invoice_id, v_line.line_number,
      'invoice:' || p_invoice_id::text || ':' || v_line.line_number::text,
      v_line.product_name, v_line.sku, v_line.barcode, null,
      v_balance - v_line.quantity
    );
    v_applied := v_applied + 1;
  end loop;

  if jsonb_array_length(v_shortfalls) > 0 then
    return json_build_object(
      'success', false,
      'code', 'INSUFFICIENT_STOCK',
      'applied', v_applied,
      'already_applied', v_already,
      'shortfalls', v_shortfalls,
      'error', 'Cannot complete checkout: requested quantity exceeds available stock',
      'note', 'Record a stock-in (adjust_inventory_stock) or reduce the sold quantity.'
    );
  end if;

  return json_build_object(
    'success', true, 'applied', v_applied, 'already_applied', v_already,
    'invoice_id', p_invoice_id,
    'note', case when v_already > 0
      then 'Some movements were already applied (idempotent)' end
  );
end;
$$;

-- Grants: match the 0013 pattern.
revoke all on function public.apply_invoice_inventory_movements(uuid) from public, anon;
grant execute on function public.apply_invoice_inventory_movements(uuid) to authenticated, service_role;

comment on function public.apply_invoice_inventory_movements(uuid) is
  'Applies stock-out movements for a finalized invoice. Blocks negative balances (INSUFFICIENT_STOCK). Advisory-locked per invoice and per product line, idempotent per invoice line.';

-- ---------------------------------------------------------------------------
-- Repair existing negative staging balances (restore to exactly zero via
-- idempotent stock-in adjustments). Staging test data only.
-- ---------------------------------------------------------------------------
insert into public.inventory_movements (
  user_id, business_settings_id, product_id, movement_type,
  quantity_delta, reference_type, idempotency_key,
  product_name, sku, barcode, notes, balance_after
)
select
  neg.user_id,
  (select m.business_settings_id from public.inventory_movements m
    where m.user_id = neg.user_id and m.product_id = neg.product_id
    order by m.created_at desc limit 1),
  neg.product_id,
  'adjustment_in',
  -neg.balance,
  'manual',
  'rc-fix:negative-repair:' || neg.product_id::text,
  max(neg.product_name),
  max(neg.sku),
  max(neg.barcode),
  'RC fix: restore negative balance to zero (staging test data)',
  0
from (
  select m.user_id, m.product_id,
         max(m.product_name) as product_name,
         max(m.sku) as sku,
         max(m.barcode) as barcode,
         sum(m.quantity_delta) as balance
  from public.inventory_movements m
  group by m.user_id, m.product_id
  having sum(m.quantity_delta) < 0
) neg
where not exists (
  select 1 from public.inventory_movements m2
  where m2.user_id = neg.user_id
    and m2.idempotency_key = 'rc-fix:negative-repair:' || neg.product_id::text
)
group by neg.user_id, neg.product_id, neg.balance;

commit;
