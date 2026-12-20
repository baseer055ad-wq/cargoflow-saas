-- ============================================================================
-- Migration 0019: Reconcile staging POS records left inconsistent by the
-- pre-0018 split checkout flow (INV-00011 / RCT-00004 incident).
--
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) ONLY.
-- Production (jgbjrbozpcnihujgpvlm) must NOT receive this migration.
--
-- Findings (staging, user 78f62524-d0d3-4b57-bcf5-a7e4b7874cd7):
--   * INV-00011 (18208439-440a-48e4-823e-cea59e404a75) / RCT-00004
--     (6c56b1ce-b48a-4c5b-b6df-71c88bd68165): paid cash invoice + verified
--     payment + receipt, but ZERO inventory_movements for USB Cables (qty 2)
--     and HDMI Cables (qty 1). Stock was 0 so the inventory step returned
--     INSUFFICIENT_STOCK, yet payment/receipt were still persisted.
--   * INV-00002 (3e816d72-bdb4-47e6-b715-2b98cd945d25) / RCT-00001
--     (4a8a6b95-c7b7-4ecb-ad14-7b54bf44e942): same class of defect — paid
--     invoice whose lines never produced inventory movements (External SSD
--     1TB qty 2, Laptop Stand qty 1).
--
-- Reconciliation (with audit trail, idempotent, staging data only):
--   1. Insert the missing sale movements for those invoice lines (movement
--      type 'sale', reference_type 'invoice', same idempotency key scheme
--      'invoice:<invoice_id>:<line_number>' as normal checkout), with notes
--      explaining the retroactive repair.
--   2. Restore the resulting negative balances to exactly zero with
--      adjustment_in repair movements (same pattern as migration 0016).
--   3. Write audit_logs entries describing the repair for each invoice.
--
-- Invoice, payment and receipt records themselves are left intact because
-- they reflect the cash actually received; the ledger now matches them.
-- ============================================================================

begin;

do $$
declare
  v_actor uuid := '78f62524-d0d3-4b57-bcf5-a7e4b7874cd7';
  v_inv record;
  v_line record;
  v_bal numeric(14,4);
  v_neg record;
  v_existing_key text;
  v_moves integer := 0;
  v_repairs integer := 0;
begin
  -- Safety guard: only run against the known staging test workspace.
  if not exists (select 1 from public.profiles where id = v_actor) then
    raise exception 'Reconciliation target user not found — aborting';
  end if;

  -- 1. Repair missing sale movements for the two affected paid invoices.
  for v_inv in
    select i.id, i.invoice_number, i.business_settings_id
    from public.sales_invoices i
    where i.user_id = v_actor
      and not i.is_draft
      and i.payment_status = 'paid'
      and i.id in (
        '3e816d72-bdb4-47e6-b715-2b98cd945d25', -- INV-00002
        '18208439-440a-48e4-823e-cea59e404a75'  -- INV-00011
      )
    order by i.created_at
  loop
    for v_line in
      select l.*
      from public.sales_invoice_lines l
      where l.invoice_id = v_inv.id
        and l.product_id is not null
        and l.quantity <> 0
      order by l.product_id nulls last, l.line_number
    loop
      v_existing_key := 'invoice:' || v_inv.id::text || ':' || v_line.line_number::text;

      if exists (
        select 1 from public.inventory_movements m
        where m.user_id = v_actor and m.idempotency_key = v_existing_key
      ) then
        continue;
      end if;

      select coalesce(sum(quantity_delta), 0) into v_bal
        from public.inventory_movements
        where user_id = v_actor and product_id = v_line.product_id;

      insert into public.inventory_movements (
        user_id, business_settings_id, product_id, movement_type,
        quantity_delta, unit_cost, reference_type, reference_id, line_number,
        idempotency_key, product_name, sku, barcode, notes, balance_after
      ) values (
        v_actor, v_inv.business_settings_id, v_line.product_id, 'sale',
        -v_line.quantity, v_line.unit_price, 'invoice', v_inv.id, v_line.line_number,
        v_existing_key,
        v_line.product_name, v_line.sku, v_line.barcode,
        'Reconciliation: sale recorded without stock deduction before atomic checkout fix ('
          || v_inv.invoice_number || ', line ' || v_line.line_number || ')',
        v_bal - v_line.quantity
      );
      v_moves := v_moves + 1;
    end loop;
  end loop;

  -- 2. Restore any negative balances created above back to exactly zero.
  for v_neg in
    select m.user_id, m.product_id, m.business_settings_id,
           sum(m.quantity_delta) as balance,
           max(m.product_name) as product_name, max(m.sku) as sku, max(m.barcode) as barcode
    from public.inventory_movements m
    where m.user_id = v_actor
    group by m.user_id, m.product_id, m.business_settings_id
    having sum(m.quantity_delta) < 0
  loop
    v_existing_key := 'rc-fix:reconcile-inv-00011:' || v_neg.product_id::text;
    if exists (
      select 1 from public.inventory_movements m
      where m.user_id = v_actor and m.idempotency_key = v_existing_key
    ) then
      continue;
    end if;

    insert into public.inventory_movements (
      user_id, business_settings_id, product_id, movement_type,
      quantity_delta, reference_type, idempotency_key,
      product_name, sku, barcode, notes, balance_after
    ) values (
      v_neg.user_id, v_neg.business_settings_id, v_neg.product_id, 'adjustment_in',
      -v_neg.balance, 'manual', v_existing_key,
      v_neg.product_name, v_neg.sku, v_neg.barcode,
      'RC fix: reconcile negative balance from INV-00011/INV-00002 repair to zero (staging test data)',
      0
    );
    v_repairs := v_repairs + 1;
  end loop;

  -- 3. Audit trail: one audit_logs entry per reconciled invoice.
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  select
    '914eec87-391b-49fb-a33d-62546c829bc1', -- staging test admin
    'inventory_reconciliation',
    'sales_invoice',
    i.id::text,
    jsonb_build_object(
      'reason', 'Paid invoice finalized without inventory deduction before atomic POS checkout fix (migration 0018)',
      'invoice_number', i.invoice_number,
      'payment_status', i.payment_status,
      'grand_total', i.grand_total,
      'reconciliation_migration', '0019_reconcile_pos_inventory',
      'sale_movements_inserted', v_moves,
      'negative_balance_repairs', v_repairs,
      'note', 'Ledger brought in line with the paid invoice; balances restored to zero for staging tests.'
    )
  from public.sales_invoices i
  where i.id in (
      '3e816d72-bdb4-47e6-b715-2b98cd945d25', -- INV-00002
      '18208439-440a-48e4-823e-cea59e404a75'  -- INV-00011
    )
    and not exists (
      select 1 from public.audit_logs a
      where a.action = 'inventory_reconciliation'
        and a.entity_type = 'sales_invoice'
        and a.entity_id = i.id::text
    );

  raise notice 'Reconciliation complete: % sale movements inserted, % negative balances repaired',
    v_moves, v_repairs;
end;
$$;

commit;

-- Verification helper (read-only):
--   select product_name, movement_type, quantity_delta, balance_after,
--          reference_type, reference_id, line_number, notes
--   from public.inventory_movements
--   where user_id = '78f62524-d0d3-4b57-bcf5-a7e4b7874cd7'
--   order by created_at, product_name;
