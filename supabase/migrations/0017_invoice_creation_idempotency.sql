-- ============================================================================
-- Migration 0017: Database-level idempotency for invoice creation.
--
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) FIRST.
-- Production (jgbjrbozpcnihujgpvlm) receives this in the production sequence.
--
-- Gap fixed: create_invoice_with_lines generated a fresh invoice number on
-- every call, so a network retry after a successful create produced a second
-- (duplicate) invoice. Now:
--   1. sales_invoices gains idempotency_key (text) with a partial unique
--      index on (user_id, idempotency_key).
--   2. create_invoice_with_lines accepts p_invoice->>'idempotency_key';
--      a retry with the same key returns the original invoice with
--      already_existed = true. Concurrent same-key requests are serialised
--      by the business_settings FOR UPDATE lock already held at that point.
-- Fully backwards compatible: a null/absent key behaves exactly as before.
-- ============================================================================

-- 1. Table change
alter table public.sales_invoices add column if not exists idempotency_key text;
create unique index if not exists sales_invoices_user_idempotency_key_unique
  on public.sales_invoices (user_id, idempotency_key) where idempotency_key is not null;

-- 2. Recreated RPC (exact current definition + idempotency check)
CREATE OR REPLACE FUNCTION public.create_invoice_with_lines(p_invoice jsonb, p_lines jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $rc17_body$
declare
  v_role           text;
  v_actor          uuid;
  v_settings       public.business_settings%rowtype;
  v_settings_id    uuid;
  v_customer       public.business_customers%rowtype;
  v_customer_id    uuid;
  v_invoice_number text;
  v_invoice        public.sales_invoices%rowtype;
  v_line           jsonb;
  v_i              integer;
  v_lines_count    integer;
  v_max            constant numeric := 999999999999.99;
  v_uuid_re        constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_idem_key       text;

  -- Resolved header values
  v_invoice_date   date;
  v_due_date       date;
  v_po_ref         text;
  v_currency       text;
  v_exchange_rate  numeric;
  v_customer_name  text;
  v_company        text;
  v_address        text;
  v_phone          text;
  v_email          text;
  v_cust_ref       text;
  v_pay_terms      text;
  v_disc_type      text;
  v_disc_value     numeric;
  v_delivery       numeric;
  v_additional     numeric;
  v_prev_balance   numeric;
  v_template_id    text;
  v_terms          text;
  v_notes          text;
  v_is_draft       boolean;

  -- Line computation
  v_q              numeric;
  v_p              numeric;
  v_dtype          text;
  v_pct            numeric;
  v_fixed          numeric;
  v_tax_pct        numeric;
  v_amount         numeric;
  v_disc           numeric;
  v_tax            numeric;
  v_total          numeric;
  v_product_id     uuid;

  -- Totals (2-decimal, identical rounding to persisted lines)
  v_subtotal       numeric := 0;
  v_line_discounts numeric := 0;
  v_line_taxes     numeric := 0;
  v_invoice_disc   numeric := 0;
  v_total_discount numeric;
  v_grand_total    numeric;
  v_amount_paid    numeric := 0;
  v_remaining      numeric;
  v_payment_status text;
  v_payable        numeric;
begin
  -- 1. Authentication
  v_role := public.jwt_role();
  if auth.uid() is null and v_role <> 'service_role' then
    return json_build_object('success', false, 'code', 'auth_required',
      'error', 'Authentication required');
  end if;

  -- 2. Subscription / verified-admin check (service_role exempt)
  if v_role <> 'service_role' then
    if not public.is_verified_admin() then
      if not coalesce(public.has_active_subscription(), false) then
        if exists (
          select 1 from public.payments
          where user_id = auth.uid() and status = 'pending'
        ) then
          return json_build_object('success', false, 'code', 'subscription_pending',
            'error', 'Your subscription payment is pending verification. Business & Retail features unlock as soon as it is confirmed.');
        end if;
        return json_build_object('success', false, 'code', 'subscription_required',
          'error', 'Active subscription required. Subscribe at /subscribe to use Business & Retail features.');
      end if;
    end if;
  end if;

  -- 3. Validate and resolve header payload
  if p_invoice is null or jsonb_typeof(p_invoice) <> 'object' then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Invoice payload must be a JSON object');
  end if;

  v_invoice_date   := coalesce((p_invoice ->> 'invoice_date')::date, current_date);
  v_due_date       := nullif(trim(coalesce(p_invoice ->> 'due_date', '')), '')::date;
  v_po_ref         := p_invoice ->> 'purchase_order_ref';
  v_currency       := upper(trim(coalesce(p_invoice ->> 'currency', 'PKR')));
  v_exchange_rate  := coalesce((p_invoice ->> 'exchange_rate')::numeric, 1);
  v_disc_type      := lower(trim(coalesce(p_invoice ->> 'discount_type', 'none')));
  v_disc_value     := coalesce((p_invoice ->> 'discount_value')::numeric, 0);
  v_delivery       := coalesce((p_invoice ->> 'delivery_charges')::numeric, 0);
  v_additional     := coalesce((p_invoice ->> 'additional_charges')::numeric, 0);
  v_prev_balance   := coalesce((p_invoice ->> 'previous_balance')::numeric, 0);
  v_template_id    := coalesce(p_invoice ->> 'template_id', 'standard');
  v_terms          := p_invoice ->> 'terms_conditions';
  v_notes          := p_invoice ->> 'notes';
  v_pay_terms      := nullif(trim(coalesce(p_invoice ->> 'payment_terms', '')), '');
  v_is_draft       := coalesce((p_invoice ->> 'is_draft')::boolean, false);

  if not public.is_supported_currency(v_currency) then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Unsupported currency. Supported: PKR, USD, AED, SAR, EUR, GBP');
  end if;
  if not public.is_finite_number(v_exchange_rate) or v_exchange_rate <= 0 or v_exchange_rate > 1000000 then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'exchange_rate must be finite, > 0 and <= 1000000');
  end if;
  if v_disc_type not in ('percentage', 'fixed', 'none') then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'discount_type must be percentage, fixed, or none');
  end if;
  if not public.is_finite_number(v_disc_value) or abs(v_disc_value) > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'discount_value must be a finite number within range');
  end if;
  v_disc_value := round(v_disc_value, 2);
  if v_disc_type = 'none' then v_disc_value := 0; end if;
  if v_disc_type = 'percentage' and (v_disc_value < 0 or v_disc_value > 100) then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'percentage discount must be between 0 and 100');
  end if;
  if v_disc_type = 'fixed' and v_disc_value < 0 then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'fixed discount cannot be negative');
  end if;
  if not public.is_finite_number(v_delivery) or v_delivery < 0 or v_delivery > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'delivery_charges must be a finite number >= 0');
  end if;
  if not public.is_finite_number(v_additional) or v_additional < 0 or v_additional > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'additional_charges must be a finite number >= 0');
  end if;
  if not public.is_finite_number(v_prev_balance) or v_prev_balance < 0 or v_prev_balance > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'previous_balance must be a finite number >= 0');
  end if;

  v_delivery := round(v_delivery, 2);
  v_additional := round(v_additional, 2);
  v_prev_balance := round(v_prev_balance, 2);

  -- 4. Resolve business_settings (lock FOR UPDATE for counter generation)
  v_settings_id := nullif(trim(coalesce(p_invoice ->> 'business_settings_id', '')), '')::uuid;
  if v_settings_id is null then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'business_settings_id is required');
  end if;

  select * into v_settings
  from public.business_settings
  where id = v_settings_id
  for update;

  if not found then
    return json_build_object('success', false, 'code', 'not_found',
      'error', 'Business settings not found');
  end if;

  -- Ownership check for non-service_role
  if v_role <> 'service_role' then
    if v_settings.user_id <> auth.uid() then
      return json_build_object('success', false, 'code', 'forbidden',
        'error', 'Business settings do not belong to the authenticated user');
    end if;
  end if;

  -- 4b. Idempotency: a network retry (timeout, double-click) with the same
  -- client-generated idempotency key returns the already-created invoice
  -- instead of creating a duplicate. The business_settings FOR UPDATE lock
  -- acquired in step 4 serialises concurrent same-key requests on this
  -- business, so the second request observes the first request's committed
  -- insert.
  v_idem_key := nullif(trim(coalesce(p_invoice ->> 'idempotency_key', '')), '');
  if v_idem_key is not null then
    if char_length(v_idem_key) > 200 then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'idempotency_key must be at most 200 characters');
    end if;
    select * into v_invoice
      from public.sales_invoices
      where user_id = v_settings.user_id
        and idempotency_key = v_idem_key
      limit 1;
    if found then
      return json_build_object('success', true, 'invoice', to_jsonb(v_invoice),
        'already_existed', true,
        'note', 'Invoice already exists for this idempotency key - returning the original');
    end if;
  end if;

  -- 5. Resolve customer (optional)
  v_customer_id := nullif(trim(coalesce(p_invoice ->> 'customer_id', '')), '')::uuid;
  if v_customer_id is not null then
    select * into v_customer
    from public.business_customers
    where id = v_customer_id
      and business_settings_id = v_settings_id
      and user_id = v_settings.user_id
    for update;

    if not found then
      return json_build_object('success', false, 'code', 'not_found',
        'error', 'Customer not found or does not belong to this business');
    end if;

    v_customer_name       := v_customer.customer_name;
    v_company             := v_customer.company_name;
    v_address             := v_customer.address;
    v_phone               := v_customer.phone;
    v_email               := v_customer.email;
    v_cust_ref            := v_customer.customer_reference;
  else
    -- Manual customer entry: customer_name is required
    v_customer_name := p_invoice ->> 'customer_name';
    if v_customer_name is null or trim(v_customer_name) = '' then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'customer_name is required when no customer_id is provided');
    end if;
    v_company      := p_invoice ->> 'customer_company_name';
    v_address      := p_invoice ->> 'customer_address';
    v_phone        := p_invoice ->> 'customer_phone';
    v_email        := p_invoice ->> 'customer_email';
    v_cust_ref     := p_invoice ->> 'customer_reference';
  end if;

  -- 6. Validate and pre-compute EVERY line BEFORE any DML
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Line items must be an array');
  end if;

  v_lines_count := jsonb_array_length(p_lines);
  if v_lines_count = 0 then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'At least one line item is required');
  end if;
  if v_lines_count > 500 then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'A maximum of 500 line items is allowed');
  end if;

  v_i := 0;
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_i := v_i + 1;

    if jsonb_typeof(v_line) <> 'object' then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: must be an object', v_i));
    end if;

    -- product_name is required
    if (v_line ->> 'product_name') is null or trim(v_line ->> 'product_name') = '' then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: product_name is required', v_i));
    end if;

    v_q       := round((v_line ->> 'quantity')::numeric, 4);
    v_p       := round((v_line ->> 'unit_price')::numeric, 4);
    v_dtype   := lower(trim(coalesce(v_line ->> 'discount_type', 'none')));
    v_pct     := round(coalesce((v_line ->> 'discount_percentage')::numeric, 0), 2);
    v_fixed   := round(coalesce((v_line ->> 'discount_fixed')::numeric, 0), 2);
    v_tax_pct := round(coalesce((v_line ->> 'tax_percentage')::numeric, 0), 2);

    if not public.is_finite_number(v_q) or v_q <= 0 or v_q > 999999999 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: quantity must be a positive finite number', v_i));
    end if;
    if not public.is_finite_number(v_p) or v_p < 0 or v_p > 999999999 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: unit_price must be a finite number >= 0', v_i));
    end if;
    if v_dtype not in ('percentage', 'fixed', 'none') then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: discount_type must be percentage, fixed, or none', v_i));
    end if;
    if not public.is_finite_number(v_pct) or v_pct < 0 or v_pct > 100 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: discount_percentage must be between 0 and 100', v_i));
    end if;
    if not public.is_finite_number(v_fixed) or v_fixed < 0 or v_fixed > v_max then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: discount_fixed cannot be negative', v_i));
    end if;
    if not public.is_finite_number(v_tax_pct) or v_tax_pct < 0 or v_tax_pct > 100 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: tax_percentage must be a finite number between 0 and 100', v_i));
    end if;

    -- Validate the referenced product before the first INSERT, even for a
    -- service-role caller. Older owner-scoped product schemas may lack the
    -- business_settings_id field; if present, it must match this business.
    v_product_id := nullif(trim(coalesce(v_line ->> 'product_id', '')), '')::uuid;
    if v_product_id is not null and not exists (
      select 1 from public.business_products bp
      where bp.id = v_product_id and bp.user_id = v_settings.user_id
        and (not (to_jsonb(bp) ? 'business_settings_id')
             or to_jsonb(bp)->>'business_settings_id' = v_settings_id::text)
    ) then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: product does not belong to this business', v_i));
    end if;

    -- Compute line math (identical to public.invoice_line_math)
    v_amount := round(v_q * v_p, 2);
    if not public.is_finite_number(v_amount) or v_amount > v_max then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: line amount is too large', v_i));
    end if;
    if v_dtype = 'fixed' and v_fixed > v_amount then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: fixed discount cannot exceed line amount', v_i));
    end if;
    if v_dtype = 'percentage' then
      v_disc := round(v_amount * v_pct / 100.0, 2);
    elsif v_dtype = 'fixed' then
      v_disc := v_fixed;
    else
      v_disc := 0;
    end if;
    v_tax  := round((v_amount - v_disc) * v_tax_pct / 100.0, 2);
    v_total := round(v_amount - v_disc + v_tax, 2);

    if not public.is_finite_number(v_total) or v_total < 0 or v_total > v_max then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: computed line_total exceeds allowed range', v_i));
    end if;

    v_subtotal       := round(v_subtotal + v_amount, 2);
    v_line_discounts := round(v_line_discounts + v_disc, 2);
    v_line_taxes     := round(v_line_taxes + v_tax, 2);
    if v_subtotal > v_max or v_line_discounts > v_max or v_line_taxes > v_max then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'Invoice line aggregates exceed the allowed range');
    end if;
  end loop;

  -- Invoice-level discount
  if v_disc_type = 'percentage' then
    v_invoice_disc := round(v_subtotal * v_disc_value / 100.0, 2);
  elsif v_disc_type = 'fixed' then
    v_payable := round(v_subtotal - v_line_discounts + v_line_taxes
                        + v_delivery + v_additional, 2);
    if v_disc_value > v_payable then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Fixed discount (%s) exceeds payable amount (%s)', v_disc_value, v_payable));
    end if;
    v_invoice_disc := round(v_disc_value, 2);
  else
    v_invoice_disc := 0;
  end if;

  v_total_discount := round(v_line_discounts + v_invoice_disc, 2);
  v_grand_total    := round(v_subtotal - v_total_discount + v_line_taxes
                             + v_delivery + v_additional, 2);
  v_remaining      := round(v_grand_total + v_prev_balance - v_amount_paid, 2);

  if not public.is_finite_number(v_total_discount) or v_total_discount < 0 or v_total_discount > v_max
     or not public.is_finite_number(v_grand_total) or v_grand_total < 0 or v_grand_total > v_max
     or not public.is_finite_number(v_remaining) or v_remaining < 0 or v_remaining > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Calculated invoice totals and remaining balance must be finite, non-negative and within range');
  end if;

  -- Determine payment_status
  if v_remaining <= 0.005 then
    v_payment_status := 'paid';
  elsif v_due_date is not null and v_due_date < current_date then
    v_payment_status := 'overdue';
  else
    v_payment_status := 'unpaid';
  end if;

  -- 7. Generate invoice number and increment counter
  v_invoice_number := v_settings.invoice_prefix || '-' ||
    lpad((v_settings.invoice_counter + 1)::text,
         greatest(5, length((v_settings.invoice_counter + 1)::text)), '0');

  -- 8. Insert header + lines in the same transaction
  insert into public.sales_invoices (
    user_id, business_settings_id, invoice_number, invoice_date, due_date,
    purchase_order_ref, currency, exchange_rate,
    customer_id, customer_name, customer_company_name, customer_address,
    customer_phone, customer_email, customer_reference,
    payment_terms, payment_status,
    subtotal, discount_type, discount_value, total_discount, total_tax,
    delivery_charges, additional_charges, grand_total,
    amount_paid, remaining_balance, previous_balance,
    template_id, terms_conditions, notes, is_draft, idempotency_key
  ) values (
    v_settings.user_id, v_settings_id, v_invoice_number, v_invoice_date, v_due_date,
    v_po_ref, v_currency, v_exchange_rate,
    v_customer_id, v_customer_name, v_company, v_address,
    v_phone, v_email, v_cust_ref,
    v_pay_terms, v_payment_status,
    v_subtotal, v_disc_type, v_disc_value, v_total_discount, v_line_taxes,
    v_delivery, v_additional, v_grand_total,
    v_amount_paid, v_remaining, v_prev_balance,
    v_template_id, v_terms, v_notes, v_is_draft, v_idem_key
  )
  returning * into v_invoice;

  -- Update invoice counter
  update public.business_settings
  set invoice_counter = invoice_counter + 1
  where id = v_settings_id;

  -- Insert lines
  v_i := 0;
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_i := v_i + 1;

    v_q       := round((v_line ->> 'quantity')::numeric, 4);
    v_p       := round((v_line ->> 'unit_price')::numeric, 4);
    v_dtype   := lower(trim(coalesce(v_line ->> 'discount_type', 'none')));
    v_pct     := round(coalesce((v_line ->> 'discount_percentage')::numeric, 0), 2);
    v_fixed   := round(coalesce((v_line ->> 'discount_fixed')::numeric, 0), 2);
    v_tax_pct := round(coalesce((v_line ->> 'tax_percentage')::numeric, 0), 2);
    v_product_id := nullif(trim(coalesce(v_line ->> 'product_id', '')), '')::uuid;

    -- Recompute for storage (identical to validation loop)
    v_amount := round(v_q * v_p, 2);
    if v_dtype = 'percentage' then
      v_disc := round(v_amount * v_pct / 100.0, 2);
    elsif v_dtype = 'fixed' then
      v_disc := v_fixed;
    else
      v_disc := 0;
    end if;
    v_tax  := round((v_amount - v_disc) * v_tax_pct / 100.0, 2);
    v_total := round(v_amount - v_disc + v_tax, 2);

    insert into public.sales_invoice_lines (
      invoice_id, line_number, product_id, product_name, description,
      sku, barcode, quantity, unit, unit_price,
      discount_type, discount_percentage, discount_fixed,
      line_discount, tax_percentage, line_tax, line_total,
      product_snapshot
    ) values (
      v_invoice.id, v_i, v_product_id,
      trim(v_line ->> 'product_name'),
      v_line ->> 'description',
      v_line ->> 'sku',
      v_line ->> 'barcode',
      v_q, coalesce(v_line ->> 'unit', 'PCS'), v_p,
      v_dtype, v_pct, v_fixed,
      v_disc, v_tax_pct, v_tax, v_total,
      v_line -> 'product_snapshot'
    );
  end loop;

  -- 9. Update customer outstanding_balance, last_used_at
  if v_customer_id is not null then
    update public.business_customers
    set outstanding_balance = (
      select round(coalesce(sum(remaining_balance), 0), 2)
      from public.sales_invoices
      where customer_id = v_customer_id and user_id = v_settings.user_id and is_archived = false
    ),
    last_used_at = now(),
    updated_at = now()
    where id = v_customer_id;
  end if;

  -- 10. Update product last_used_at
  v_i := 0;
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_i := v_i + 1;
    v_product_id := nullif(trim(coalesce(v_line ->> 'product_id', '')), '')::uuid;
    if v_product_id is not null then
      update public.business_products
      set last_used_at = now(), updated_at = now()
      where id = v_product_id and user_id = v_settings.user_id
        and (not (to_jsonb(business_products) ? 'business_settings_id')
             or to_jsonb(business_products)->>'business_settings_id' = v_settings_id::text);
    end if;
  end loop;

  -- 11. Return structured success
  return json_build_object(
    'success', true,
    'invoice', to_jsonb(v_invoice),
    'lines_count', v_lines_count
  );
exception
  when unique_violation then
    return json_build_object('success', false, 'code', 'duplicate_invoice',
      'error', 'An invoice with this number already exists');
  when others then
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
end;
$rc17_body$;

-- Grants: match existing pattern (unchanged from current definition).
revoke all on function public.create_invoice_with_lines(jsonb, jsonb) from public, anon;
grant execute on function public.create_invoice_with_lines(jsonb, jsonb) to authenticated, service_role;

comment on column public.sales_invoices.idempotency_key is
  'Client-generated idempotency key; unique per user. Retries with the same key return the original invoice instead of creating a duplicate.';
