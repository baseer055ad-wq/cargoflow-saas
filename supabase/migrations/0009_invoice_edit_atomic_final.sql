-- ============================================================================
-- Migration 0009 (v4 review candidate): Atomic invoice creation/edit + transactional payment workflow
-- + DB-level financial protections.
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) ONLY.
-- Replacement candidate based on the supplied v3 + atomic-create SQL file.
-- Not independently executed on the actual schema. Run local regression suite
-- and corrected read-only staging preflight before approval. No historical
-- records are repaired, deleted, fabricated or backfilled by this migration.
-- New invoices (including drafts) must have at least one line at commit.
-- Service-role authorization bypass does not bypass financial integrity.
-- ============================================================================
-- Review fixes addressed in v3 (on top of v2):
--   V3-1 Unpaid direct line writes can no longer desynchronise the invoice:
--        each line must satisfy the same server-side math, and a DEFERRED
--        constraint trigger verifies at COMMIT that the header subtotal,
--        discount, tax and grand total equal values recomputed from lines.
--        Invoice creation is preserved (the same calculation is used by the
--        API and the test harness).
--   V3-2 While an invoice has a pending payment, financial amounts, currency/
--        exchange rate and customer identity are frozen. Non-financial
--        metadata (notes, terms, template, PO reference, archive flag) remains
--        editable. Ledger fields (amount_paid/remaining/status) may only move
--        through the ledger-consistent payment workflow.
--   V3-3 customer_balance_before/after in payment history are now the true
--        outstanding balances immediately before/after each payment
--        (3,000 then 2,000 on a 10,000 invoice => 10,000/7,000 then
--        7,000/5,000).
--   V3-4 Amount/date/method duplicate detection was REMOVED. Callers may
--        supply an idempotency_key (unique per business) so retries return the
--        original payment; legitimate identical payments are allowed.
--   V3-5 Payment Receipts UI compatibility: no status-column assumptions;
--        receipts remain immutable, and a new audited correction-request
--        workflow records financial correction requests instead of editing or
--        deleting issued receipts. Permitted notes/signatory edits are audited.
--   V3-6 Customer outstanding_balance is kept in sync at the database level
--        after invoice edits, customer reassignment, archival, deletion and
--        payments.
--   V3-7 Read-only preflight queries live in supabase/preflight/ and detect
--        historical ledger/receipt/line inconsistencies before execution.
-- ============================================================================
-- Review fixes addressed in v2:
--   C1  Every possible validation failure happens BEFORE the first DML.
--       Line replacement and header update are the last steps; any failure
--       after DML starts RAISEs (never RETURNs), which rolls the whole
--       function back (single implicit transaction).
--   C2  Payment confirmation / partial payments remain possible: the verified
--       invoice_payments ledger is the source of truth. amount_paid,
--       remaining_balance and payment_status may only change to values that
--       exactly match the ledger. New transactional RPCs:
--         record_invoice_payment(), verify_invoice_payment(),
--         delete_invoice_payment(), create_invoice_receipt().
--   C3  Triggers cover INSERT, UPDATE and DELETE; enforce the active
--       subscription (or AAL2-verified admin) for direct authenticated writes;
--       take real row locks (SELECT ... FOR UPDATE) on the parent invoice;
--       deferred constraint triggers enforce receipt-per-verified-payment and
--       invoice-vs-ledger consistency at COMMIT.
--   Additional: optional due_date can be cleared ("" -> NULL); excessive fixed
--   discounts are REJECTED (never silently capped); NaN/Infinity and
--   unsupported currency codes are rejected; persisted line totals and header
--   totals use identical rounding; receipt status is derived from row
--   existence (payment_receipts has NO status column); admin bypass requires
--   the JWT aal claim = 'aal2' (matching requireAdmin() MFA enforcement).
--
-- Schema facts verified against 0001/0003/0004 and live staging data:
--   subscriptions(status in active|expired|suspended|revoked|superseded,
--                 starts_at, expires_at)
--   payments.status in draft|pending|approved|rejected|info_requested
--   is_admin(): profiles.role in ('owner','admin') and suspended = false
--   sales_invoices: revision integer not null default 1, is_draft boolean
--   invoice_payments.status in pending|verified|rejected
--   payment_receipts: NO status column (any row = issued receipt)
--   supported currencies (src/lib/business/currency.ts):
--     PKR, USD, AED, SAR, EUR, GBP
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Helper functions (all deterministic, no side effects)
-- ----------------------------------------------------------------------------

create or replace function public.is_finite_number(p numeric)
returns boolean
language sql
immutable
parallel safe
as $$
  select coalesce(
    p is not null
    and p <> 'NaN'::numeric
    and p <> 'Infinity'::numeric
    and p <> '-Infinity'::numeric,
    false
  );
$$;

create or replace function public.is_supported_currency(p text)
returns boolean
language sql
immutable
parallel safe
as $$
  select upper(coalesce(p, '')) in ('PKR', 'USD', 'AED', 'SAR', 'EUR', 'GBP');
$$;

-- Role claim from the PostgREST JWT (never client-forgeable: signed by Supabase)
create or replace function public.jwt_role()
returns text
language plpgsql
stable
as $$
declare
  v text;
begin
  v := nullif(current_setting('request.jwt.claim.role', true), '');
  if v is null then
    begin
      v := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
    exception when others then
      v := null;
    end;
  end if;
  return coalesce(v, '');
end;
$$;

-- Authenticator assurance level claim from the JWT ('aal1' | 'aal2')
create or replace function public.jwt_aal()
returns text
language plpgsql
stable
as $$
declare
  v text;
begin
  v := nullif(current_setting('request.jwt.claim.aal', true), '');
  if v is null then
    begin
      v := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal';
    exception when others then
      v := null;
    end;
  end if;
  return coalesce(v, '');
end;
$$;

-- Admin bypass for business writes requires MFA (aal2), mirroring requireAdmin().
-- An admin session at aal1 is treated as an ordinary user (must have an active
-- subscription to mutate business data).
create or replace function public.is_verified_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() and public.jwt_aal() = 'aal2';
$$;

-- Hard database gate for direct authenticated writes (used by triggers).
-- service_role and MFA-verified admins are exempt from this authorization gate only.
create or replace function public.require_business_write_access()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.jwt_role() = 'service_role' then
    return;
  end if;
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication is required for business writes'
      using errcode = 'P0001';
  end if;
  if not coalesce(public.is_verified_admin(), false) and not coalesce(public.has_active_subscription(), false) then
    raise exception 'SUBSCRIPTION_REQUIRED: an active subscription is required for business writes (admins require MFA aal2)'
      using errcode = 'P0001';
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- Idempotency key for payment recording (v3)
-- ----------------------------------------------------------------------------
-- Replaces amount/date/method duplicate detection. A caller that wants retry
-- safety supplies a key; the unique index makes duplicate delivery of the same
-- request return the original payment instead of inserting a second one.
-- Legitimate separate payments with identical amount/date/method are allowed
-- when they use different (or no) keys.
alter table public.invoice_payments
  add column if not exists idempotency_key text;

create unique index if not exists invoice_payments_business_idempotency_key_unique
  on public.invoice_payments(business_settings_id, idempotency_key)
  where idempotency_key is not null;

comment on column public.invoice_payments.idempotency_key is
  'Optional client-supplied retry key. Unique per business; never changes after insert.';

-- ----------------------------------------------------------------------------
-- Canonical line math (single source for triggers, RPC and tests)
-- ----------------------------------------------------------------------------
create or replace function public.invoice_line_math(
  p_quantity            numeric,
  p_unit_price          numeric,
  p_discount_type       text,
  p_discount_percentage numeric,
  p_discount_fixed      numeric,
  p_tax_percentage      numeric
)
returns table (
  line_amount   numeric,
  line_discount numeric,
  line_tax      numeric,
  line_total    numeric
)
language sql
immutable
as $$
  with base as (
    select round(coalesce(p_quantity, 0) * coalesce(p_unit_price, 0), 2) as amount
  ), disc as (
    select amount,
      case
        when p_discount_type = 'percentage'
          then round(amount * coalesce(p_discount_percentage, 0) / 100.0, 2)
        when p_discount_type = 'fixed'
          then round(coalesce(p_discount_fixed, 0), 2)
        else 0
      end as discount
    from base
  )
  select amount,
         discount,
         round((amount - discount) * coalesce(p_tax_percentage, 0) / 100.0, 2) as tax,
         round(amount - discount
               + round((amount - discount) * coalesce(p_tax_percentage, 0) / 100.0, 2), 2) as total
  from disc;
$$;

-- Assert that supplied header totals equal the totals derived from the current
-- line rows. Used by the invoice UPDATE guard (direct financial header edits)
-- and by the deferred line constraint trigger (commit-time reconciliation).
create or replace function public.assert_invoice_totals_match(
  p_invoice_id      uuid,
  p_subtotal        numeric,
  p_discount_type   text,
  p_discount_value  numeric,
  p_total_discount  numeric,
  p_total_tax       numeric,
  p_delivery        numeric,
  p_additional      numeric,
  p_grand_total     numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_subtotal numeric := 0;
  v_line_discounts numeric := 0;
  v_line_taxes numeric := 0;
  v_invoice_disc numeric := 0;
  v_total_discount numeric;
  v_grand_total numeric;
  v_payable numeric;
begin
  if not public.is_finite_number(coalesce(p_subtotal, 0)) or coalesce(p_subtotal, 0) < 0
     or not public.is_finite_number(coalesce(p_discount_value, 0)) or coalesce(p_discount_value, 0) < 0
     or not public.is_finite_number(coalesce(p_total_discount, 0)) or coalesce(p_total_discount, 0) < 0
     or not public.is_finite_number(coalesce(p_total_tax, 0)) or coalesce(p_total_tax, 0) < 0
     or not public.is_finite_number(coalesce(p_delivery, 0)) or coalesce(p_delivery, 0) < 0
     or not public.is_finite_number(coalesce(p_additional, 0)) or coalesce(p_additional, 0) < 0
     or not public.is_finite_number(coalesce(p_grand_total, 0)) or coalesce(p_grand_total, 0) < 0 then
    raise exception 'INVOICE_TOTALS_INVALID: totals, discounts, taxes and charges must be finite and non-negative' using errcode = 'P0001';
  end if;

  select round(coalesce(sum(round(quantity * unit_price, 2)), 0), 2),
         round(coalesce(sum(line_discount), 0), 2),
         round(coalesce(sum(line_tax), 0), 2)
  into v_subtotal, v_line_discounts, v_line_taxes
  from public.sales_invoice_lines
  where invoice_id = p_invoice_id;

  if p_discount_type = 'percentage' then
    if coalesce(p_discount_value, 0) < 0 or coalesce(p_discount_value, 0) > 100 then
      raise exception 'INVOICE_DISCOUNT_INVALID: invoice % percentage discount must be between 0 and 100', p_invoice_id using errcode = 'P0001';
    end if;
    v_invoice_disc := round(v_subtotal * coalesce(p_discount_value, 0) / 100.0, 2);
  elsif p_discount_type = 'fixed' then
    if coalesce(p_discount_value, 0) < 0 then
      raise exception 'INVOICE_DISCOUNT_INVALID: invoice % fixed discount cannot be negative', p_invoice_id using errcode = 'P0001';
    end if;
    v_payable := round(v_subtotal - v_line_discounts + v_line_taxes
                        + coalesce(p_delivery, 0) + coalesce(p_additional, 0), 2);
    if round(coalesce(p_discount_value, 0), 2) > v_payable then
      raise exception 'INVOICE_DISCOUNT_INVALID: fixed discount (%) exceeds the payable amount (%) for invoice %',
        round(p_discount_value, 2), v_payable, p_invoice_id using errcode = 'P0001';
    end if;
    v_invoice_disc := round(coalesce(p_discount_value, 0), 2);
  elsif p_discount_type = 'none' or p_discount_type is null then
    v_invoice_disc := 0;
  else
    raise exception 'INVOICE_DISCOUNT_INVALID: unsupported discount_type "%" for invoice %', p_discount_type, p_invoice_id using errcode = 'P0001';
  end if;

  v_total_discount := round(v_line_discounts + v_invoice_disc, 2);
  v_grand_total := round(v_subtotal - v_total_discount + v_line_taxes
                          + coalesce(p_delivery, 0) + coalesce(p_additional, 0), 2);

  if not public.is_finite_number(v_subtotal) or v_subtotal < 0
     or not public.is_finite_number(v_total_discount) or v_total_discount < 0
     or not public.is_finite_number(v_line_taxes) or v_line_taxes < 0
     or not public.is_finite_number(v_grand_total) or v_grand_total < 0 then
    raise exception 'INVOICE_TOTALS_INVALID: calculated totals must be finite and non-negative' using errcode = 'P0001';
  end if;

  if round(coalesce(p_subtotal, 0), 2) <> v_subtotal
     or round(coalesce(p_total_discount, 0), 2) <> v_total_discount
     or round(coalesce(p_total_tax, 0), 2) <> v_line_taxes
     or round(coalesce(p_grand_total, 0), 2) <> v_grand_total then
    raise exception 'INVOICE_LINE_HEADER_MISMATCH: invoice % header totals (subtotal %, discount %, tax %, grand %) must match line-derived totals (subtotal %, discount %, tax %, grand %). Use update_invoice_with_lines().',
      p_invoice_id,
      round(coalesce(p_subtotal, 0), 2), round(coalesce(p_total_discount, 0), 2),
      round(coalesce(p_total_tax, 0), 2), round(coalesce(p_grand_total, 0), 2),
      v_subtotal, v_total_discount, v_line_taxes, v_grand_total
      using errcode = 'P0001';
  end if;
end;
$$;

-- ============================================================================
-- PART A: ATOMIC UPDATE FUNCTION (all validation before DML)
-- ============================================================================

drop function if exists public.update_invoice_with_lines(uuid, integer, jsonb, jsonb);
drop function if exists public.update_invoice_with_lines(uuid, jsonb, jsonb);

create or replace function public.update_invoice_with_lines(
  p_invoice_id        uuid,
  p_expected_revision integer,
  p_invoice_update    jsonb,
  p_lines             jsonb
)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_invoice public.sales_invoices%rowtype;
  v_role    text;
  v_actor   uuid;
  v_row_count integer := 0;

  -- Resolved header values (existing values unless key present)
  v_invoice_date date;
  v_due_date     date;
  v_po_ref       text;
  v_currency     text;
  v_exchange_rate numeric;
  v_customer_id  uuid;
  v_customer_name text;
  v_company      text;
  v_address      text;
  v_phone        text;
  v_email        text;
  v_cust_ref     text;
  v_pay_terms    text;
  v_disc_type    text;
  v_disc_value   numeric;
  v_delivery     numeric;
  v_additional   numeric;
  v_prev_balance numeric;
  v_template_id  text;
  v_terms        text;
  v_notes        text;
  v_is_draft     boolean;

  -- Line validation / computation
  v_lines_count  integer;
  v_i            integer;
  v_line         jsonb;
  v_clean        jsonb := '[]'::jsonb;
  v_ts           text;
  v_q            numeric;
  v_p            numeric;
  v_dtype        text;
  v_pct          numeric;
  v_fixed        numeric;
  v_tax_pct      numeric;
  v_amount       numeric;
  v_disc         numeric;
  v_tax          numeric;
  v_total        numeric;
  v_product_id   uuid;
  v_uuid_re      constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_max          constant numeric := 999999999999.99;  -- numeric(14,2) ceiling

  -- Totals (2-decimal, identical rounding to persisted lines)
  v_subtotal       numeric := 0;
  v_line_discounts numeric := 0;
  v_line_taxes     numeric := 0;
  v_invoice_disc   numeric := 0;
  v_total_discount numeric;
  v_grand_total    numeric;
  v_amount_paid    numeric;
  v_remaining      numeric;
  v_payment_status text;
  v_updated        jsonb;
begin
  -- ── 1. Authentication ────────────────────────────────────────────────────
  v_role := public.jwt_role();
  if auth.uid() is null and v_role <> 'service_role' then
    return json_build_object('success', false, 'code', 'auth_required',
      'error', 'Authentication required');
  end if;

  -- ── 2. Lock invoice row and load current state ───────────────────────────
  select * into v_invoice
  from public.sales_invoices
  where id = p_invoice_id
  for update;

  if not found then
    return json_build_object('success', false, 'code', 'not_found',
      'error', 'Invoice not found');
  end if;

  v_actor := coalesce(auth.uid(), v_invoice.user_id);

  -- ── 3. Ownership ─────────────────────────────────────────────────────────
  if v_invoice.user_id <> v_actor then
    return json_build_object('success', false, 'code', 'forbidden',
      'error', 'Permission denied — only the invoice owner can edit');
  end if;

  -- ── 4. Subscription / verified-admin check ───────────────────────────────
  if v_role <> 'service_role' then
    if not public.is_verified_admin() then
      if not coalesce(public.has_active_subscription(), false) then
        if exists (
          select 1 from public.payments
          where user_id = v_actor and status = 'pending'
        ) then
          return json_build_object('success', false, 'code', 'subscription_pending',
            'error', 'Your subscription payment is pending verification. Business & Retail features unlock as soon as it is confirmed.');
        end if;
        return json_build_object('success', false, 'code', 'subscription_required',
          'error', 'Active subscription required. Subscribe at /subscribe to use Business & Retail features.');
      end if;
    end if;
  end if;

  -- ── 5. Settled-invoice guard ─────────────────────────────────────────────
  if exists (select 1 from public.invoice_payments
             where invoice_id = p_invoice_id and status = 'verified')
     or exists (select 1 from public.payment_receipts
                where invoice_id = p_invoice_id) then
    return json_build_object('success', false, 'code', 'invoice_settled',
      'error', 'Cannot edit invoice with verified payments or issued receipts. Create a credit note or correction invoice instead.');
  end if;

  -- ── 5b. Pending-payment lock (v3) ────────────────────────────────────────
  -- While a payment is pending, line replacement would change the amount the
  -- payer is settling. Freeze the whole financial edit until it is resolved.
  -- Non-financial metadata (notes/terms/template/PO/archive) goes through the
  -- revision-guarded metadata path in the API, not this RPC.
  if exists (select 1 from public.invoice_payments
             where invoice_id = p_invoice_id and status = 'pending') then
    return json_build_object('success', false, 'code', 'pending_payment_lock',
      'error', 'This invoice has a pending payment. Resolve or delete it before changing line items, financial amounts, currency or customer details. Notes, terms, template, PO reference and archive flag remain editable.');
  end if;

  -- ── 6. Optimistic concurrency: expected revision must match locked row ───
  if p_expected_revision is null then
    return json_build_object('success', false, 'code', 'revision_required',
      'error', 'Expected revision is required. Reload the invoice and try again.');
  end if;

  if p_expected_revision <> v_invoice.revision then
    return json_build_object('success', false, 'code', 'stale_revision',
      'error', format('This invoice was modified by another session (current revision %s, you submitted %s). Reload the invoice and re-apply your changes.',
                      v_invoice.revision, p_expected_revision));
  end if;

  if p_invoice_update is null then
    p_invoice_update := '{}'::jsonb;
  end if;
  if jsonb_typeof(p_invoice_update) <> 'object' then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Invoice update payload must be a JSON object');
  end if;

  -- ── 7. Header fields: omitted = preserve, "" = clear, value = apply ──────
  if (p_invoice_update ? 'invoice_date') then
    v_ts := nullif(trim(p_invoice_update->>'invoice_date'), '');
    if v_ts is null then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'invoice_date cannot be cleared');
    end if;
    begin
      v_invoice_date := v_ts::date;
    exception when others then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'invoice_date must be a valid date (YYYY-MM-DD)');
    end;
  else
    v_invoice_date := v_invoice.invoice_date;
  end if;

  -- due_date is optional: empty string clears it to NULL
  if (p_invoice_update ? 'due_date') then
    v_ts := nullif(trim(coalesce(p_invoice_update->>'due_date', '')), '');
    if v_ts is null then
      v_due_date := null;
    else
      begin
        v_due_date := v_ts::date;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'due_date must be a valid date (YYYY-MM-DD) or empty to clear');
      end;
    end if;
  else
    v_due_date := v_invoice.due_date;
  end if;

  if (p_invoice_update ? 'purchase_order_ref') then
    v_po_ref := nullif(trim(coalesce(p_invoice_update->>'purchase_order_ref', '')), '');
  else
    v_po_ref := v_invoice.purchase_order_ref;
  end if;

  if (p_invoice_update ? 'currency') then
    v_currency := upper(nullif(trim(coalesce(p_invoice_update->>'currency', '')), ''));
    if v_currency is null then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'currency cannot be cleared');
    end if;
    if not public.is_supported_currency(v_currency) then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Unsupported currency "%s". Supported: PKR, USD, AED, SAR, EUR, GBP', v_currency));
    end if;
  else
    v_currency := upper(coalesce(v_invoice.currency, 'PKR'));
  end if;

  if (p_invoice_update ? 'exchange_rate') then
    v_ts := nullif(trim(coalesce(p_invoice_update->>'exchange_rate', '')), '');
    if v_ts is null then
      v_exchange_rate := v_invoice.exchange_rate;
    else
      begin
        v_exchange_rate := v_ts::numeric;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'exchange_rate must be a number');
      end;
      if not public.is_finite_number(v_exchange_rate)
         or v_exchange_rate <= 0 or v_exchange_rate > 1000000 then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'exchange_rate must be > 0 and <= 1000000');
      end if;
    end if;
  else
    v_exchange_rate := v_invoice.exchange_rate;
  end if;

  if (p_invoice_update ? 'customer_id') then
    v_ts := nullif(trim(coalesce(p_invoice_update->>'customer_id', '')), '');
    if v_ts is null then
      v_customer_id := null;
    else
      if v_ts !~ v_uuid_re then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'customer_id must be a valid UUID or empty to clear');
      end if;
      v_customer_id := v_ts::uuid;
      if not exists (
        select 1 from public.business_customers
        where id = v_customer_id and user_id = v_actor
      ) then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'customer_id does not exist or does not belong to your business');
      end if;
    end if;
  else
    v_customer_id := v_invoice.customer_id;
  end if;

  if (p_invoice_update ? 'customer_name') then
    v_customer_name := nullif(trim(coalesce(p_invoice_update->>'customer_name', '')), '');
    if v_customer_name is null then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'customer_name cannot be cleared (column is NOT NULL)');
    end if;
  else
    v_customer_name := v_invoice.customer_name;
  end if;

  if (p_invoice_update ? 'customer_company_name') then
    v_company := nullif(trim(coalesce(p_invoice_update->>'customer_company_name', '')), '');
  else
    v_company := v_invoice.customer_company_name;
  end if;

  if (p_invoice_update ? 'customer_address') then
    v_address := nullif(trim(coalesce(p_invoice_update->>'customer_address', '')), '');
  else
    v_address := v_invoice.customer_address;
  end if;

  if (p_invoice_update ? 'customer_phone') then
    v_phone := nullif(trim(coalesce(p_invoice_update->>'customer_phone', '')), '');
  else
    v_phone := v_invoice.customer_phone;
  end if;

  if (p_invoice_update ? 'customer_email') then
    v_email := nullif(trim(coalesce(p_invoice_update->>'customer_email', '')), '');
    if v_email is not null and v_email !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'customer_email is not a valid email address');
    end if;
  else
    v_email := v_invoice.customer_email;
  end if;

  if (p_invoice_update ? 'customer_reference') then
    v_cust_ref := nullif(trim(coalesce(p_invoice_update->>'customer_reference', '')), '');
  else
    v_cust_ref := v_invoice.customer_reference;
  end if;

  if (p_invoice_update ? 'payment_terms') then
    v_pay_terms := nullif(trim(coalesce(p_invoice_update->>'payment_terms', '')), '');
  else
    v_pay_terms := v_invoice.payment_terms;
  end if;

  -- Template: preserve if omitted; empty = reset to default 'standard'
  if (p_invoice_update ? 'template_id') then
    v_template_id := nullif(trim(coalesce(p_invoice_update->>'template_id', '')), '');
    if v_template_id is null then
      v_template_id := 'standard';
    end if;
  else
    v_template_id := v_invoice.template_id;
  end if;

  if (p_invoice_update ? 'terms_conditions') then
    v_terms := nullif(coalesce(p_invoice_update->>'terms_conditions', ''), '');
  else
    v_terms := v_invoice.terms_conditions;
  end if;

  if (p_invoice_update ? 'notes') then
    v_notes := nullif(coalesce(p_invoice_update->>'notes', ''), '');
  else
    v_notes := v_invoice.notes;
  end if;

  if (p_invoice_update ? 'is_draft') then
    v_ts := lower(trim(coalesce(p_invoice_update->>'is_draft', '')));
    if v_ts in ('true', 't', '1', 'yes') then
      v_is_draft := true;
    elsif v_ts in ('false', 'f', '0', 'no') then
      v_is_draft := false;
    else
      return json_build_object('success', false, 'code', 'validation',
        'error', 'is_draft must be true or false');
    end if;
  else
    v_is_draft := v_invoice.is_draft;
  end if;

  -- ── 8. Invoice-level financial fields ────────────────────────────────────
  if (p_invoice_update ? 'discount_type') then
    v_disc_type := lower(coalesce(nullif(trim(coalesce(p_invoice_update->>'discount_type', '')), ''), 'none'));
    if v_disc_type not in ('percentage', 'fixed', 'none') then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'discount_type must be "percentage", "fixed" or "none"');
    end if;
  else
    v_disc_type := coalesce(v_invoice.discount_type, 'none');
  end if;

  if (p_invoice_update ? 'discount_value') then
    v_ts := nullif(trim(coalesce(p_invoice_update->>'discount_value', '')), '');
    if v_ts is null then
      v_disc_value := 0;
    else
      begin
        v_disc_value := v_ts::numeric;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'discount_value must be a number');
      end;
      if not public.is_finite_number(v_disc_value) then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'discount_value must be a finite number');
      end if;
      v_disc_value := round(v_disc_value, 2);
      if abs(v_disc_value) > v_max then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'discount_value is too large');
      end if;
    end if;
  else
    v_disc_value := round(coalesce(v_invoice.discount_value, 0), 2);
  end if;

  if v_disc_type = 'percentage' and (v_disc_value < 0 or v_disc_value > 100) then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Invoice percentage discount must be between 0 and 100');
  end if;
  if v_disc_type = 'fixed' and v_disc_value < 0 then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Invoice fixed discount cannot be negative');
  end if;
  if v_disc_type = 'none' then
    v_disc_value := 0;
  end if;

  if (p_invoice_update ? 'delivery_charges') then
    v_ts := nullif(trim(coalesce(p_invoice_update->>'delivery_charges', '')), '');
    if v_ts is null then
      v_delivery := 0;
    else
      begin
        v_delivery := v_ts::numeric;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'delivery_charges must be a number');
      end;
    end if;
  else
    v_delivery := coalesce(v_invoice.delivery_charges, 0);
  end if;
  if not public.is_finite_number(v_delivery) or v_delivery < 0 or v_delivery > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'delivery_charges must be a finite number >= 0');
  end if;
  v_delivery := round(v_delivery, 2);

  if (p_invoice_update ? 'additional_charges') then
    v_ts := nullif(trim(coalesce(p_invoice_update->>'additional_charges', '')), '');
    if v_ts is null then
      v_additional := 0;
    else
      begin
        v_additional := v_ts::numeric;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'additional_charges must be a number');
      end;
    end if;
  else
    v_additional := coalesce(v_invoice.additional_charges, 0);
  end if;
  if not public.is_finite_number(v_additional) or v_additional < 0 or v_additional > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'additional_charges must be a finite number >= 0');
  end if;
  v_additional := round(v_additional, 2);

  if (p_invoice_update ? 'previous_balance') then
    v_ts := nullif(trim(coalesce(p_invoice_update->>'previous_balance', '')), '');
    if v_ts is null then
      v_prev_balance := 0;
    else
      begin
        v_prev_balance := v_ts::numeric;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', 'previous_balance must be a number');
      end;
    end if;
  else
    v_prev_balance := coalesce(v_invoice.previous_balance, 0);
  end if;
  if not public.is_finite_number(v_prev_balance) or v_prev_balance < 0 or v_prev_balance > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'previous_balance must be a finite number >= 0');
  end if;
  v_prev_balance := round(v_prev_balance, 2);

  -- ── 9. Validate and pre-compute EVERY line BEFORE any DML ────────────────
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

    if coalesce(trim(v_line->>'product_name'), '') = '' then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: product_name is required', v_i));
    end if;

    -- quantity
    v_ts := nullif(trim(coalesce(v_line->>'quantity', '')), '');
    if v_ts is null then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: quantity must be a number > 0', v_i));
    end if;
    begin
      v_q := v_ts::numeric;
    exception when others then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: quantity must be a number > 0', v_i));
    end;
    if not public.is_finite_number(v_q) or v_q <= 0 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: quantity must be a finite number > 0', v_i));
    end if;
    if v_q > 999999999 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: quantity is unreasonably large', v_i));
    end if;
    v_q := round(v_q, 4);
    if v_q <= 0 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: quantity must remain positive after rounding', v_i));
    end if;

    -- unit_price
    v_ts := nullif(trim(coalesce(v_line->>'unit_price', '')), '');
    if v_ts is null then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: unit_price must be a number >= 0', v_i));
    end if;
    begin
      v_p := v_ts::numeric;
    exception when others then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: unit_price must be a number >= 0', v_i));
    end;
    if not public.is_finite_number(v_p) or v_p < 0 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: unit_price must be a finite number >= 0', v_i));
    end if;
    if v_p > 999999999 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: unit_price is unreasonably large', v_i));
    end if;
    v_p := round(v_p, 4);

    -- discount_type
    v_dtype := lower(coalesce(nullif(trim(coalesce(v_line->>'discount_type', '')), ''), 'none'));
    if v_dtype not in ('percentage', 'fixed', 'none') then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: discount_type must be "percentage", "fixed" or "none"', v_i));
    end if;

    -- discount_percentage
    v_ts := nullif(trim(coalesce(v_line->>'discount_percentage', '')), '');
    if v_ts is null then
      v_pct := 0;
    else
      begin
        v_pct := v_ts::numeric;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', format('Line %s: discount_percentage must be a number', v_i));
      end;
    end if;
    if not public.is_finite_number(v_pct) or v_pct < 0 or v_pct > 100 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: percentage discount must be between 0 and 100', v_i));
    end if;
    v_pct := round(v_pct, 2);

    -- discount_fixed
    v_ts := nullif(trim(coalesce(v_line->>'discount_fixed', '')), '');
    if v_ts is null then
      v_fixed := 0;
    else
      begin
        v_fixed := v_ts::numeric;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', format('Line %s: discount_fixed must be a number', v_i));
      end;
    end if;
    if not public.is_finite_number(v_fixed) or v_fixed < 0 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: fixed discount must be a finite number >= 0', v_i));
    end if;
    v_fixed := round(v_fixed, 2);

    -- tax_percentage
    v_ts := nullif(trim(coalesce(v_line->>'tax_percentage', '')), '');
    if v_ts is null then
      v_tax_pct := 0;
    else
      begin
        v_tax_pct := v_ts::numeric;
      exception when others then
        return json_build_object('success', false, 'code', 'validation',
          'error', format('Line %s: tax_percentage must be a number', v_i));
      end;
    end if;
    if not public.is_finite_number(v_tax_pct) or v_tax_pct < 0 or v_tax_pct > 100 then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: tax percentage must be between 0 and 100', v_i));
    end if;
    v_tax_pct := round(v_tax_pct, 2);

    -- server-side math (identical values persisted and summed)
    v_amount := round(v_q * v_p, 2);
    if v_amount > v_max then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: line amount is too large', v_i));
    end if;

    if v_dtype = 'percentage' then
      v_disc := round(v_amount * v_pct / 100.0, 2);
    elsif v_dtype = 'fixed' then
      if v_fixed > v_amount then
        return json_build_object('success', false, 'code', 'validation',
          'error', format('Line %s: fixed discount (%s) cannot exceed the line amount (%s)', v_i, v_fixed, v_amount));
      end if;
      v_disc := v_fixed;
    else
      v_disc := 0;
    end if;

    v_tax := round((v_amount - v_disc) * v_tax_pct / 100.0, 2);
    v_total := v_amount - v_disc + v_tax;
    if v_total > v_max then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Line %s: line total is too large', v_i));
    end if;

    -- product ownership
    v_product_id := null;
    v_ts := nullif(trim(coalesce(v_line->>'product_id', '')), '');
    if v_ts is not null then
      if v_ts !~ v_uuid_re then
        return json_build_object('success', false, 'code', 'validation',
          'error', format('Line %s: product_id must be a valid UUID or omitted', v_i));
      end if;
      v_product_id := v_ts::uuid;
      if not exists (
        select 1 from public.business_products
        where id = v_product_id and user_id = v_actor
      ) then
        return json_build_object('success', false, 'code', 'validation',
          'error', format('Line %s: product_id does not exist or does not belong to your business', v_i));
      end if;
    end if;

    v_subtotal := v_subtotal + v_amount;
    v_line_discounts := v_line_discounts + v_disc;
    v_line_taxes := v_line_taxes + v_tax;
    if v_subtotal > v_max then
      return json_build_object('success', false, 'code', 'validation',
        'error', 'Invoice subtotal is too large');
    end if;

    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id,
      'product_name', trim(v_line->>'product_name'),
      'description', nullif(trim(coalesce(v_line->>'description', '')), ''),
      'sku', nullif(trim(coalesce(v_line->>'sku', '')), ''),
      'barcode', nullif(trim(coalesce(v_line->>'barcode', '')), ''),
      'quantity', v_q,
      'unit', coalesce(nullif(trim(coalesce(v_line->>'unit', '')), ''), 'PCS'),
      'unit_price', v_p,
      'discount_type', v_dtype,
      'discount_percentage', v_pct,
      'discount_fixed', v_fixed,
      'line_discount', v_disc,
      'tax_percentage', v_tax_pct,
      'line_tax', v_tax,
      'line_total', v_total,
      'product_snapshot', v_line->'product_snapshot'
    ));
  end loop;

  -- ── 10. Invoice-level discount + totals (validated BEFORE DML) ────────────
  if v_disc_type = 'percentage' then
    v_invoice_disc := round(v_subtotal * v_disc_value / 100.0, 2);
  elsif v_disc_type = 'fixed' then
    -- REJECT excessive fixed discount — never silently cap it
    if v_disc_value > round(v_subtotal - v_line_discounts + v_line_taxes + v_delivery + v_additional, 2) then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Invoice fixed discount (%s) exceeds the remaining payable amount (%s)',
                        v_disc_value, round(v_subtotal - v_line_discounts + v_line_taxes + v_delivery + v_additional, 2)));
    end if;
    v_invoice_disc := round(v_disc_value, 2);
  else
    v_invoice_disc := 0;
  end if;

  v_total_discount := round(v_line_discounts + v_invoice_disc, 2);
  v_grand_total := round(v_subtotal - v_total_discount + v_line_taxes + v_delivery + v_additional, 2);

  if v_grand_total < 0 then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Calculated invoice total is negative. Reduce discounts.');
  end if;
  if v_grand_total > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Calculated invoice total is too large');
  end if;

  -- amount_paid is preserved during edit (0 for every editable invoice; the
  -- DB ledger trigger enforces amount_paid = SUM(verified payments) at commit)
  v_amount_paid := round(coalesce(v_invoice.amount_paid, 0), 2);
  v_remaining := round(v_grand_total + v_prev_balance - v_amount_paid, 2);
  if v_remaining > v_max then
    return json_build_object('success', false, 'code', 'validation',
      'error', 'Calculated remaining balance is too large');
  end if;

  if v_remaining <= 0.005 then
    v_payment_status := 'paid';
  elsif v_amount_paid > 0 then
    v_payment_status := 'partial';
  elsif v_due_date is not null and v_due_date < current_date then
    v_payment_status := 'overdue';
  else
    v_payment_status := 'unpaid';
  end if;

  -- ════════════════════════════════════════════════════════════════════════
  -- NO VALIDATION FAILURES ARE POSSIBLE BELOW THIS LINE.
  -- Every failure from here on RAISES (rolling back the whole function).
  -- ════════════════════════════════════════════════════════════════════════

  -- ── 11. ATOMIC LINE REPLACEMENT (values pre-validated in section 9) ──────
  delete from public.sales_invoice_lines
  where invoice_id = p_invoice_id;

  insert into public.sales_invoice_lines (
    invoice_id, line_number, product_id, product_name, description, sku, barcode,
    quantity, unit, unit_price,
    discount_type, discount_percentage, discount_fixed, line_discount,
    tax_percentage, line_tax, line_total, product_snapshot
  )
  select
    p_invoice_id,
    t.ord::integer,
    nullif(t.ln->>'product_id', '')::uuid,
    t.ln->>'product_name',
    nullif(t.ln->>'description', ''),
    nullif(t.ln->>'sku', ''),
    nullif(t.ln->>'barcode', ''),
    (t.ln->>'quantity')::numeric,
    t.ln->>'unit',
    (t.ln->>'unit_price')::numeric,
    t.ln->>'discount_type',
    (t.ln->>'discount_percentage')::numeric,
    (t.ln->>'discount_fixed')::numeric,
    (t.ln->>'line_discount')::numeric,
    (t.ln->>'tax_percentage')::numeric,
    (t.ln->>'line_tax')::numeric,
    (t.ln->>'line_total')::numeric,
    t.ln->'product_snapshot'
  from jsonb_array_elements(v_clean) with ordinality as t(ln, ord);

  -- ── 12. Update header; enforce EXACTLY ONE affected row (RAISE on failure) ─
  update public.sales_invoices set
    invoice_date          = v_invoice_date,
    due_date              = v_due_date,
    purchase_order_ref    = v_po_ref,
    currency              = v_currency,
    exchange_rate         = v_exchange_rate,
    customer_id           = v_customer_id,
    customer_name         = v_customer_name,
    customer_company_name = v_company,
    customer_address      = v_address,
    customer_phone        = v_phone,
    customer_email        = v_email,
    customer_reference    = v_cust_ref,
    payment_terms         = v_pay_terms,
    discount_type         = v_disc_type,
    discount_value        = v_disc_value,
    subtotal              = v_subtotal,
    total_discount        = v_total_discount,
    total_tax             = v_line_taxes,
    delivery_charges      = v_delivery,
    additional_charges    = v_additional,
    grand_total           = v_grand_total,
    remaining_balance     = v_remaining,
    previous_balance      = v_prev_balance,
    payment_status        = v_payment_status,
    template_id           = v_template_id,
    terms_conditions      = v_terms,
    notes                 = v_notes,
    is_draft              = v_is_draft,
    revision              = v_invoice.revision + 1,
    updated_at            = now()
  where id = p_invoice_id
    and revision = v_invoice.revision
    and user_id = v_actor;

  get diagnostics v_row_count = row_count;
  if v_row_count <> 1 then
    raise exception 'INVOICE_UPDATE_EXPECTED_ONE_ROW: expected exactly 1 invoice row to be updated, % affected — rolling back', v_row_count
      using errcode = 'P0001';
  end if;

  select to_jsonb(t.*) into v_updated
  from public.sales_invoices t
  where t.id = p_invoice_id;

  return json_build_object(
    'success',     true,
    'invoice',     v_updated,
    'lines_count', v_lines_count,
    'revision',    (v_updated->>'revision')::integer
  );
exception
  when others then
    -- The exception handler's implicit subtransaction rolls back ALL DML
    -- (line delete + inserts + header update) before returning this error.
    if sqlerrm like 'INVOICE_UPDATE_EXPECTED_ONE_ROW%' then
      return json_build_object('success', false, 'code', 'concurrent_modification',
        'error', 'Invoice changed during save — all changes rolled back. Reload and try again.');
    end if;
    if sqlerrm like 'LEDGER_MISMATCH%' or sqlerrm like 'INVOICE_LEDGER_MISMATCH%' then
      return json_build_object('success', false, 'code', 'ledger_mismatch', 'error', sqlerrm);
    end if;
    if sqlerrm like 'SETTLED_INVOICE_PROTECTED%' then
      return json_build_object('success', false, 'code', 'invoice_settled', 'error', sqlerrm);
    end if;
    if sqlerrm like 'SUBSCRIPTION_REQUIRED%' then
      return json_build_object('success', false, 'code', 'subscription_required', 'error', sqlerrm);
    end if;
    if sqlerrm like 'AUTH_REQUIRED%' then
      return json_build_object('success', false, 'code', 'auth_required', 'error', sqlerrm);
    end if;
    return json_build_object('success', false, 'code', 'server_error',
      'error', sqlerrm, 'sqlstate', sqlstate);
end;
$$;

-- ============================================================================
-- PART B: TRANSACTIONAL PAYMENT WORKFLOW RPCS
-- ============================================================================
-- Each RPC runs in the caller's single implicit transaction (SECURITY INVOKER,
-- RLS applies). Every validation returns BEFORE any DML; every DML failure
-- RAISEs, rolling the entire operation back.
--
-- Payment numbering and receipt numbering are computed while holding a
-- FOR UPDATE lock on the business_settings row, so concurrent transactions
-- cannot allocate the same number.
-- ============================================================================

-- Shared internal helper: next payment number (caller must hold settings lock)
create or replace function public.next_payment_number_locked(p_business_settings_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  select 'PAY-' || lpad(
    (coalesce(max(nullif(regexp_replace(payment_number, '^PAY-', '', 'g'), '')::integer), 0) + 1)::text,
    5, '0')
  from public.invoice_payments
  where business_settings_id = p_business_settings_id;
$$;

-- Shared internal helper: next receipt number (caller must hold settings lock)
create or replace function public.next_receipt_number_locked(p_business_settings_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  select 'RCT-' || lpad(
    (coalesce(max(nullif(regexp_replace(receipt_number, '^RCT-', '', 'g'), '')::integer), 0) + 1)::text,
    5, '0')
  from public.payment_receipts
  where business_settings_id = p_business_settings_id;
$$;

-- ----------------------------------------------------------------------------
-- record_invoice_payment: atomically records a payment.
--   cash  -> status verified + invoice updated + receipt created + customer synced
--   other -> status pending (verification via verify_invoice_payment)
-- ----------------------------------------------------------------------------
drop function if exists public.record_invoice_payment(uuid, jsonb);
create or replace function public.record_invoice_payment(
  p_invoice_id uuid,
  p_payload    jsonb
)
returns json
language plpgsql
security invoker
set search_path = public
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
  v_payment_methods constant text[] := array['bank_transfer','easypaisa','tron','cash','other'];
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

  if v_invoice.user_id <> v_actor then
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
      'error', 'payment_method must be one of bank_transfer, easypaisa, tron, cash, other');
  end if;

  -- date
  v_ts := nullif(trim(coalesce(p_payload->>'payment_date', '')), '');
  if v_ts is null then
    v_date := current_date;
  else
    begin
      v_date := v_ts::date;
    exception when others then
      return json_build_object('success', false, 'code', 'validation', 'error', 'payment_date must be a valid date (YYYY-MM-DD)');
    end;
  end if;

  v_ref := nullif(trim(coalesce(p_payload->>'transaction_reference', '')), '');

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
         and v_existing.payment_date = v_date then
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
    amount, payment_method, transaction_reference, idempotency_key,
    tron_tx_id, tron_amount_trx, tron_exchange_rate, tron_exchange_rate_timestamp,
    status, verified_by, verified_at,
    customer_balance_before, customer_balance_after
  ) values (
    v_actor, v_business_id, p_invoice_id, v_payment_number, v_date,
    v_amount, v_method, v_ref, v_idem,
    nullif(trim(coalesce(p_payload->>'tron_tx_id', '')), ''),
    nullif(trim(coalesce(p_payload->>'tron_amount_trx', '')), '')::numeric,
    nullif(trim(coalesce(p_payload->>'tron_exchange_rate', '')), '')::numeric,
    case when nullif(trim(coalesce(p_payload->>'tron_exchange_rate_timestamp', '')), '') is not null
         then (p_payload->>'tron_exchange_rate_timestamp')::timestamptz
         when lower(coalesce(p_payload->>'payment_method', '')) = 'tron' then now()
         else null end,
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
    elsif v_invoice.due_date is not null and v_invoice.due_date < current_date then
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
           and v_existing.payment_date = v_date then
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
    if sqlerrm like 'SUBSCRIPTION_REQUIRED%' then
      return json_build_object('success', false, 'code', 'subscription_required', 'error', sqlerrm);
    end if;
    if sqlerrm like 'LEDGER_MISMATCH%' or sqlerrm like 'INVOICE_LEDGER_MISMATCH%' or sqlerrm like 'VERIFIED_PAYMENT_REQUIRES_RECEIPT%' then
      return json_build_object('success', false, 'code', 'ledger_mismatch', 'error', sqlerrm);
    end if;
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
end;
$$;

-- ----------------------------------------------------------------------------
-- verify_invoice_payment: confirms a pending payment atomically
-- (status -> verified, invoice ledger update, receipt creation, customer sync)
-- ----------------------------------------------------------------------------
drop function if exists public.verify_invoice_payment(uuid, text);
create or replace function public.verify_invoice_payment(
  p_payment_id uuid,
  p_admin_note text default null
)
returns json
language plpgsql
security invoker
set search_path = public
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
begin
  if auth.uid() is null then
    if public.jwt_role() = 'service_role' then
      return json_build_object('success', false, 'code', 'auth_required',
        'error', 'service_role payments must be verified with an authenticated user context');
    end if;
    return json_build_object('success', false, 'code', 'auth_required', 'error', 'Authentication required');
  end if;
  v_actor := auth.uid();

  select * into v_payment from public.invoice_payments where id = p_payment_id for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Payment not found');
  end if;

  select * into v_invoice from public.sales_invoices where id = v_payment.invoice_id for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Invoice not found');
  end if;

  if v_payment.user_id <> v_actor or v_invoice.user_id <> v_actor then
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

  -- Match the cash recording lock order before updating the invoice/customer.
  perform 1 from public.business_settings where id = v_invoice.business_settings_id for update;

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
  elsif v_invoice.due_date is not null and v_invoice.due_date < current_date then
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
    if sqlerrm like 'SUBSCRIPTION_REQUIRED%' then
      return json_build_object('success', false, 'code', 'subscription_required', 'error', sqlerrm);
    end if;
    if sqlerrm like 'LEDGER_MISMATCH%' or sqlerrm like 'INVOICE_LEDGER_MISMATCH%' or sqlerrm like 'VERIFIED_PAYMENT_REQUIRES_RECEIPT%' then
      return json_build_object('success', false, 'code', 'ledger_mismatch', 'error', sqlerrm);
    end if;
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
end;
$$;

-- ----------------------------------------------------------------------------
-- delete_invoice_payment: only pending payments may be deleted
-- ----------------------------------------------------------------------------
drop function if exists public.delete_invoice_payment(uuid);
create or replace function public.delete_invoice_payment(p_payment_id uuid)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_payment public.invoice_payments%rowtype;
  v_actor uuid;
  v_rows integer := 0;
begin
  if auth.uid() is null then
    return json_build_object('success', false, 'code', 'auth_required', 'error', 'Authentication required');
  end if;
  v_actor := auth.uid();

  select * into v_payment from public.invoice_payments where id = p_payment_id for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Payment not found');
  end if;
  if v_payment.user_id <> v_actor then
    return json_build_object('success', false, 'code', 'forbidden', 'error', 'Permission denied — only the invoice owner can delete payments');
  end if;
  if not public.is_verified_admin() and not coalesce(public.has_active_subscription(), false) then
    return json_build_object('success', false, 'code', 'subscription_required', 'error', 'Active subscription required');
  end if;
  if v_payment.status <> 'pending' then
    return json_build_object('success', false, 'code', 'not_deletable', 'error', 'Only pending payments can be deleted. Verified payments are permanent financial records.');
  end if;

  delete from public.invoice_payments where id = p_payment_id and status = 'pending';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'INVOICE_UPDATE_EXPECTED_ONE_ROW: payment delete affected % rows — rolling back', v_rows
      using errcode = 'P0001';
  end if;

  return json_build_object('success', true, 'deleted_id', p_payment_id);
exception
  when others then
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
end;
$$;

-- ----------------------------------------------------------------------------
-- create_invoice_receipt: creates the receipt for a verified payment
-- (idempotency guard: one receipt per payment; unique index backs this up)
-- ----------------------------------------------------------------------------
drop function if exists public.create_invoice_receipt(uuid, text, date);
create or replace function public.create_invoice_receipt(
  p_payment_id   uuid,
  p_notes        text default null,
  p_receipt_date date default null
)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_payment public.invoice_payments%rowtype;
  v_invoice public.sales_invoices%rowtype;
  v_actor uuid;
  v_existing public.payment_receipts%rowtype;
  v_number text;
  v_signatory text;
  v_receipt_date date;
  v_receipt jsonb;
begin
  if auth.uid() is null then
    return json_build_object('success', false, 'code', 'auth_required', 'error', 'Authentication required');
  end if;
  v_actor := auth.uid();

  select * into v_payment from public.invoice_payments where id = p_payment_id for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Payment not found');
  end if;
  if v_payment.user_id <> v_actor then
    return json_build_object('success', false, 'code', 'forbidden', 'error', 'Permission denied — only the invoice owner can create receipts');
  end if;
  if not public.is_verified_admin() and not coalesce(public.has_active_subscription(), false) then
    return json_build_object('success', false, 'code', 'subscription_required', 'error', 'Active subscription required');
  end if;
  if v_payment.status <> 'verified' then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Receipts can only be issued for verified payments');
  end if;

  select * into v_existing from public.payment_receipts where payment_id = p_payment_id limit 1;
  if found then
    return json_build_object('success', false, 'code', 'receipt_exists',
      'error', format('A receipt (%s) already exists for this payment', v_existing.receipt_number),
      'existing_receipt_id', v_existing.id);
  end if;

  select * into v_invoice from public.sales_invoices where id = v_payment.invoice_id;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Invoice not found');
  end if;

  v_receipt_date := coalesce(p_receipt_date, v_payment.payment_date, current_date);

  -- ══════════════════════ DML begins ════════════════════════════════════════
  perform 1 from public.business_settings where id = v_invoice.business_settings_id for update;
  v_number := public.next_receipt_number_locked(v_invoice.business_settings_id);
  select authorised_signatory_name into v_signatory
    from public.business_settings where id = v_invoice.business_settings_id;

  insert into public.payment_receipts (
    user_id, business_settings_id, invoice_id, payment_id, receipt_number,
    receipt_date, customer_name, amount_received, payment_method,
    transaction_reference, remaining_balance, authorised_signatory, notes
  ) values (
    v_actor, v_invoice.business_settings_id, v_invoice.id, p_payment_id, v_number,
    v_receipt_date, v_invoice.customer_name, round(v_payment.amount, 2), v_payment.payment_method,
    v_payment.transaction_reference, coalesce(v_invoice.remaining_balance, 0), v_signatory,
    p_notes
  )
  returning to_jsonb(payment_receipts.*) into v_receipt;

  return json_build_object('success', true, 'receipt', v_receipt);
exception
  when unique_violation then
    return json_build_object('success', false, 'code', 'receipt_exists', 'error', 'A receipt already exists for this payment');
  when others then
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
end;
$$;

-- ----------------------------------------------------------------------------
-- create_invoice_with_lines: atomic creation of header + lines in one tx
--   - validates before any DML
--   - locks business_settings FOR UPDATE to generate/increment invoice number
--   - computes totals server-side using invoice_line_math (identical to API)
--   - updates customer outstanding_balance, last_used_at, product last_used_at
--   - returns structured {success, invoice, lines} or {success:false, code, error}
-- ----------------------------------------------------------------------------
drop function if exists public.create_invoice_with_lines(jsonb, jsonb);
create or replace function public.create_invoice_with_lines(
  p_invoice  jsonb,
  p_lines    jsonb
)
returns json
language plpgsql
security invoker
set search_path = public
as $$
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
    template_id, terms_conditions, notes, is_draft
  ) values (
    v_settings.user_id, v_settings_id, v_invoice_number, v_invoice_date, v_due_date,
    v_po_ref, v_currency, v_exchange_rate,
    v_customer_id, v_customer_name, v_company, v_address,
    v_phone, v_email, v_cust_ref,
    v_pay_terms, v_payment_status,
    v_subtotal, v_disc_type, v_disc_value, v_total_discount, v_line_taxes,
    v_delivery, v_additional, v_grand_total,
    v_amount_paid, v_remaining, v_prev_balance,
    v_template_id, v_terms, v_notes, v_is_draft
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
$$;

-- ============================================================================
-- PART C: DB-LEVEL PROTECTIONS (triggers)
-- ============================================================================
-- Goals:
--   C1. Direct authenticated writes require an active subscription (or MFA
--       aal2 admin); service_role is exempt from the authorization gate only.
--   C2. Parent invoice row is locked (SELECT ... FOR UPDATE) before checks,
--       serializing line/payment operations against edit and verification.
--   C3. Settled invoices (verified payments OR receipts) cannot be mutated,
--       EXCEPT ledger-consistent accounting updates to
--       amount_paid/remaining_balance/payment_status (which is how partial
--       payments and confirmation work).
--   C4. INSERT, UPDATE and DELETE are all covered on every table.
--   C5. amount_paid must always equal SUM(verified invoice_payments);
--       remaining_balance and payment_status must be derivable from it.
--   C6. Verified payments are immutable; deleting them is blocked; every
--       verified payment must have exactly one receipt at COMMIT (deferred).
--   C7. Receipts are immutable financial records; one per payment (unique
--       index + trigger).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- C.1 sales_invoices guard
-- ----------------------------------------------------------------------------
create or replace function public.enforce_invoice_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_invoice_id uuid;
  v_settled boolean;
  v_verified_sum numeric(14,2);
  v_paid numeric(14,2);
  v_grand numeric(14,2);
  v_prev numeric(14,2);
  v_remaining_expected numeric(14,2);
  v_status_expected text;
  v_old jsonb;
  v_new jsonb;
  v_pending boolean;
  v_financial_changed boolean;
begin
  -- Service role bypasses subscription/auth checks only, not data integrity.
  perform public.require_business_write_access();
  v_uid := auth.uid();

  if TG_OP <> 'DELETE' then
    if not exists (select 1 from public.business_settings b
                   where b.id = new.business_settings_id and b.user_id = new.user_id) then
      raise exception 'FORBIDDEN: invoice business settings must belong to its owner' using errcode = 'P0001';
    end if;
    if new.customer_id is not null and not exists (
      select 1 from public.business_customers c where c.id = new.customer_id
        and c.user_id = new.user_id and c.business_settings_id = new.business_settings_id
    ) then
      raise exception 'FORBIDDEN: invoice customer must belong to its business' using errcode = 'P0001';
    end if;
    if not public.is_supported_currency(new.currency)
       or not public.is_finite_number(new.exchange_rate) or new.exchange_rate <= 0 or new.exchange_rate > 1000000
       or not public.is_finite_number(coalesce(new.subtotal, 0)) or coalesce(new.subtotal, 0) < 0
       or not public.is_finite_number(coalesce(new.discount_value, 0)) or coalesce(new.discount_value, 0) < 0
       or not public.is_finite_number(coalesce(new.total_discount, 0)) or coalesce(new.total_discount, 0) < 0
       or not public.is_finite_number(coalesce(new.total_tax, 0)) or coalesce(new.total_tax, 0) < 0
       or not public.is_finite_number(coalesce(new.delivery_charges, 0)) or coalesce(new.delivery_charges, 0) < 0
       or not public.is_finite_number(coalesce(new.additional_charges, 0)) or coalesce(new.additional_charges, 0) < 0
       or not public.is_finite_number(coalesce(new.grand_total, 0)) or coalesce(new.grand_total, 0) < 0
       or not public.is_finite_number(coalesce(new.previous_balance, 0)) or coalesce(new.previous_balance, 0) < 0
       or not public.is_finite_number(coalesce(new.amount_paid, 0)) or coalesce(new.amount_paid, 0) < 0
       or not public.is_finite_number(coalesce(new.remaining_balance, 0)) or coalesce(new.remaining_balance, 0) < 0 then
      raise exception 'INVOICE_TOTALS_INVALID: unsupported currency or invalid financial values' using errcode = 'P0001';
    end if;
  end if;

  if TG_OP = 'INSERT' then
    if public.jwt_role() <> 'service_role' and new.user_id is distinct from v_uid then
      raise exception 'FORBIDDEN: invoice user_id must match the authenticated user' using errcode = 'P0001';
    end if;
    if new.revision <> 1 then
      raise exception 'INVOICE_INSERT_INVALID: revision must start at 1' using errcode = 'P0001';
    end if;
    if round(coalesce(new.amount_paid, 0), 2) <> 0 then
      raise exception 'INVOICE_INSERT_INVALID: amount_paid must be 0 on creation. Record payments through record_invoice_payment().' using errcode = 'P0001';
    end if;
    v_grand := round(coalesce(new.grand_total, 0), 2);
    v_prev := round(coalesce(new.previous_balance, 0), 2);
    v_remaining_expected := round(v_grand + v_prev, 2);
    if round(coalesce(new.remaining_balance, 0), 2) <> v_remaining_expected then
      raise exception 'INVOICE_INSERT_INVALID: remaining_balance (%) must equal grand_total + previous_balance (%)', new.remaining_balance, v_remaining_expected using errcode = 'P0001';
    end if;
    if v_remaining_expected <= 0.005 then
      v_status_expected := 'paid';
    else
      v_status_expected := null; -- unpaid or overdue (both truthful; date-based status is cosmetic)
    end if;
    if v_status_expected is not null and new.payment_status <> v_status_expected then
      raise exception 'INVOICE_INSERT_INVALID: payment_status must be % for this invoice', v_status_expected using errcode = 'P0001';
    end if;
    if v_status_expected is null and new.payment_status not in ('unpaid', 'overdue') then
      raise exception 'INVOICE_INSERT_INVALID: unpaid invoices must start as unpaid or overdue (got %)', new.payment_status using errcode = 'P0001';
    end if;
    return new;
  end if;

  v_invoice_id := case when TG_OP = 'DELETE' then old.id else new.id end;
  if public.jwt_role() <> 'service_role' and old.user_id is distinct from v_uid then
    raise exception 'FORBIDDEN: invoice does not belong to the authenticated user' using errcode = 'P0001';
  end if;

  select (
    exists (select 1 from public.invoice_payments where invoice_id = v_invoice_id and status = 'verified')
    or exists (select 1 from public.payment_receipts where invoice_id = v_invoice_id)
  ) into v_settled;

  if TG_OP = 'DELETE' then
    if v_settled then
      raise exception 'SETTLED_INVOICE_PROTECTED: invoice % has verified payments or issued receipts and cannot be deleted directly. Archive it instead.', v_invoice_id
        using errcode = 'P0001';
    end if;
    return old;
  end if;

  -- ── UPDATE ────────────────────────────────────────────────────────────────
  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.business_settings_id is distinct from old.business_settings_id
     or new.invoice_number is distinct from old.invoice_number then
    raise exception 'INVOICE_UPDATE_INVALID: identity fields (user_id, business_settings_id, invoice_number) are immutable' using errcode = 'P0001';
  end if;

  -- revision can stay the same (metadata/payment updates) or advance by 1
  -- (atomic edit). It can never go backwards or jump.
  if new.revision < old.revision or new.revision > old.revision + 1 then
    raise exception 'INVOICE_UPDATE_INVALID: revision must stay the same or increment by exactly 1 (old %, new %)', old.revision, new.revision using errcode = 'P0001';
  end if;

  -- v3: while a payment is pending, freeze the financial shape of the invoice:
  -- amounts, currency/exchange rate and customer identity. Metadata remains
  -- editable. Ledger fields (amount_paid/remaining/status) are excluded because
  -- they are separately forced to match the verified-payment ledger below.
  v_pending := exists (
    select 1 from public.invoice_payments
    where invoice_id = v_invoice_id and status = 'pending'
  );

  if v_pending then
    v_old := to_jsonb(old) - array[
      'notes','terms_conditions','template_id','purchase_order_ref','is_archived',
      'invoice_date','due_date','payment_terms','is_draft',
      'amount_paid','remaining_balance','payment_status',
      'updated_at','revision'
    ];
    v_new := to_jsonb(new) - array[
      'notes','terms_conditions','template_id','purchase_order_ref','is_archived',
      'invoice_date','due_date','payment_terms','is_draft',
      'amount_paid','remaining_balance','payment_status',
      'updated_at','revision'
    ];
    if v_old is distinct from v_new then
      raise exception 'PENDING_PAYMENT_LOCK: invoice % has a pending payment; amount, currency, exchange rate and customer identity are frozen until it is resolved', v_invoice_id
        using errcode = 'P0001';
    end if;
  end if;

  -- Settled invoices: whitelist of mutable keys. Everything else (totals,
  -- prices, customer details, dates, currency, lines are guarded separately)
  -- is immutable. amount_paid/remaining_balance/payment_status are only
  -- permitted to the extent they satisfy the ledger checks below.
  if v_settled then
    v_old := to_jsonb(old) - array['notes','terms_conditions','template_id','purchase_order_ref','is_archived','updated_at','revision','amount_paid','remaining_balance','payment_status'];
    v_new := to_jsonb(new) - array['notes','terms_conditions','template_id','purchase_order_ref','is_archived','updated_at','revision','amount_paid','remaining_balance','payment_status'];
    if v_old is distinct from v_new then
      raise exception 'SETTLED_INVOICE_PROTECTED: invoice % has verified payments or issued receipts. Only notes, terms, template, PO reference, archive flag and ledger-consistent payment fields may change. Create a credit note or correction invoice instead.', v_invoice_id
        using errcode = 'P0001';
    end if;
  end if;

  -- v3: direct financial header edits must stay consistent with line items.
  -- Payment-ledger updates change only amount_paid/remaining/status and skip
  -- this branch, so historical invoices remain payable.
  if new.subtotal is distinct from old.subtotal
     or new.discount_type is distinct from old.discount_type
     or new.discount_value is distinct from old.discount_value
     or new.total_discount is distinct from old.total_discount
     or new.total_tax is distinct from old.total_tax
     or new.delivery_charges is distinct from old.delivery_charges
     or new.additional_charges is distinct from old.additional_charges
     or new.grand_total is distinct from old.grand_total then
    perform public.assert_invoice_totals_match(
      v_invoice_id, new.subtotal, new.discount_type, new.discount_value,
      new.total_discount, new.total_tax, new.delivery_charges,
      new.additional_charges, new.grand_total
    );
  end if;

  -- Ledger truth: amount_paid = SUM(verified payments); remaining and status
  -- must be exactly derivable. Applies to every update.
  select round(coalesce(sum(amount), 0), 2) into v_verified_sum
  from public.invoice_payments
  where invoice_id = v_invoice_id and status = 'verified';

  v_paid := round(coalesce(new.amount_paid, 0), 2);
  if v_paid <> v_verified_sum then
    raise exception 'LEDGER_MISMATCH: invoice % amount_paid (%) must equal verified payments total (%)', v_invoice_id, v_paid, v_verified_sum
      using errcode = 'P0001';
  end if;

  v_grand := round(coalesce(new.grand_total, 0), 2);
  v_prev := round(coalesce(new.previous_balance, 0), 2);
  v_remaining_expected := round(v_grand + v_prev - v_paid, 2);
  if v_remaining_expected < 0 or round(coalesce(new.remaining_balance, 0), 2) <> v_remaining_expected then
    raise exception 'LEDGER_MISMATCH: invoice % remaining_balance (%) must equal grand_total + previous_balance - amount_paid (%)', v_invoice_id, new.remaining_balance, v_remaining_expected
      using errcode = 'P0001';
  end if;

  -- Date-based unpaid/overdue is cosmetic and is never auto-flipped by a cron,
  -- so both are valid while nothing has been paid. This keeps metadata/archive
  -- updates working on invoices whose due date has passed since creation.
  if v_remaining_expected <= 0.005 then
    v_status_expected := 'paid';
  elsif v_paid > 0 then
    v_status_expected := 'partial';
  else
    v_status_expected := null; -- unpaid or overdue
  end if;

  if v_status_expected is not null and new.payment_status <> v_status_expected then
    raise exception 'LEDGER_MISMATCH: invoice % payment_status (%) must be % for ledger state (remaining %, paid %)', v_invoice_id, new.payment_status, v_status_expected, v_remaining_expected, v_paid
      using errcode = 'P0001';
  end if;
  if v_status_expected is null and new.payment_status not in ('unpaid', 'overdue') then
    raise exception 'LEDGER_MISMATCH: invoice % payment_status (%) must be unpaid or overdue for ledger state (remaining %, paid %)', v_invoice_id, new.payment_status, v_remaining_expected, v_paid
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sales_invoices_guard on public.sales_invoices;
create trigger trg_sales_invoices_guard
  before insert or update or delete on public.sales_invoices
  for each row execute function public.enforce_invoice_guard();

-- ----------------------------------------------------------------------------
-- C.1b customer outstanding balance sync (v3)
-- ----------------------------------------------------------------------------
-- Recomputes business_customers.outstanding_balance from non-archived invoice
-- remaining balances whenever an invoice is created, edited/reassigned,
-- archived/restored, paid or deleted. Both the previous and the new customer
-- are refreshed on reassignment, in UUID order to avoid cross-session
-- deadlocks.
create or replace function public.sync_invoice_customer_balance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_customer uuid;
  v_new_customer uuid;
  v_customer_id uuid;
begin
  if TG_OP in ('UPDATE', 'DELETE') then
    v_old_customer := old.customer_id;
  end if;
  if TG_OP in ('INSERT', 'UPDATE') then
    v_new_customer := new.customer_id;
  end if;

  if TG_OP = 'UPDATE'
     and new.customer_id is not distinct from old.customer_id
     and new.remaining_balance is not distinct from old.remaining_balance
     and new.is_archived is not distinct from old.is_archived then
    return null; -- no balance-relevant change
  end if;

  for v_customer_id in
    select distinct id
    from (values (v_old_customer), (v_new_customer)) as v(id)
    where id is not null
    order by id
  loop
    -- Acquire the customer lock before the separate aggregate statement, so
    -- concurrent writes cannot overwrite a balance using a pre-lock snapshot.
    perform 1 from public.business_customers where id = v_customer_id for update;
    update public.business_customers c
    set outstanding_balance = coalesce((
          select round(coalesce(sum(si.remaining_balance), 0), 2)
          from public.sales_invoices si
          where si.customer_id = c.id
            and si.user_id = c.user_id
            and si.is_archived = false
        ), 0),
        updated_at = now()
    where c.id = v_customer_id;
  end loop;

  return null;
end;
$$;

drop trigger if exists trg_sales_invoices_customer_balance on public.sales_invoices;
create trigger trg_sales_invoices_customer_balance
  after insert or update or delete on public.sales_invoices
  for each row execute function public.sync_invoice_customer_balance();

-- ----------------------------------------------------------------------------
-- C.2 sales_invoice_lines guard (INSERT, UPDATE, DELETE)
-- ----------------------------------------------------------------------------
-- v3: server-side line math, callable by the guard for every writer.
create or replace function public.assert_invoice_line_math(p_line public.sales_invoice_lines)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dtype text;
  v_amount numeric;
  v_disc numeric;
  v_tax numeric;
  v_total numeric;
begin
  if not public.is_finite_number(p_line.quantity) or p_line.quantity <= 0 then
    raise exception 'INVOICE_LINE_MATH_INVALID: quantity must be a finite number > 0' using errcode = 'P0001';
  end if;
  if not public.is_finite_number(p_line.unit_price) or p_line.unit_price < 0 then
    raise exception 'INVOICE_LINE_MATH_INVALID: unit_price must be a finite number >= 0' using errcode = 'P0001';
  end if;
  v_dtype := coalesce(p_line.discount_type, 'none');
  if v_dtype not in ('percentage', 'fixed', 'none') then
    raise exception 'INVOICE_LINE_MATH_INVALID: unsupported discount_type "%"', v_dtype using errcode = 'P0001';
  end if;
  if not public.is_finite_number(p_line.discount_percentage)
     or p_line.discount_percentage < 0 or p_line.discount_percentage > 100 then
    raise exception 'INVOICE_LINE_MATH_INVALID: discount_percentage must be between 0 and 100' using errcode = 'P0001';
  end if;
  if not public.is_finite_number(p_line.discount_fixed) or p_line.discount_fixed < 0 then
    raise exception 'INVOICE_LINE_MATH_INVALID: discount_fixed must be a finite number >= 0' using errcode = 'P0001';
  end if;
  if not public.is_finite_number(p_line.tax_percentage)
     or p_line.tax_percentage < 0 or p_line.tax_percentage > 100 then
    raise exception 'INVOICE_LINE_MATH_INVALID: tax_percentage must be between 0 and 100' using errcode = 'P0001';
  end if;

  select line_amount, line_discount, line_tax, line_total
  into v_amount, v_disc, v_tax, v_total
  from public.invoice_line_math(
    p_line.quantity, p_line.unit_price, v_dtype,
    p_line.discount_percentage, p_line.discount_fixed, p_line.tax_percentage
  );

  if v_dtype = 'fixed' and round(p_line.discount_fixed, 2) > v_amount then
    raise exception 'INVOICE_LINE_MATH_INVALID: fixed discount (%) cannot exceed line amount (%)',
      round(p_line.discount_fixed, 2), v_amount using errcode = 'P0001';
  end if;

  if round(coalesce(p_line.line_discount, 0), 2) <> v_disc
     or round(coalesce(p_line.line_tax, 0), 2) <> v_tax
     or round(coalesce(p_line.line_total, 0), 2) <> v_total then
    raise exception 'INVOICE_LINE_MATH_INVALID: line totals (discount %, tax %, total %) must equal server calculation (discount %, tax %, total %)',
      round(coalesce(p_line.line_discount, 0), 2), round(coalesce(p_line.line_tax, 0), 2),
      round(coalesce(p_line.line_total, 0), 2), v_disc, v_tax, v_total
      using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.enforce_invoice_lines_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_invoice public.sales_invoices%rowtype;
  v_invoice_id uuid;
  v_settled boolean;
begin
  perform public.require_business_write_access();
  v_uid := auth.uid();

  if TG_OP = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then
    raise exception 'INVOICE_LINE_INVALID: lines cannot be moved between invoices' using errcode = 'P0001';
  end if;

  v_invoice_id := case when TG_OP = 'DELETE' then old.invoice_id else new.invoice_id end;

  -- Lock the parent invoice row: serializes line writes against payment
  -- verification and invoice edits.
  select * into v_invoice from public.sales_invoices where id = v_invoice_id for update;
  if not found then
    -- Parent was deleted in the same statement (ON DELETE CASCADE): allow.
    if TG_OP = 'DELETE' then return old; end if;
    raise exception 'INVOICE_LINE_INVALID: parent invoice % not found', v_invoice_id using errcode = 'P0001';
  end if;

  if public.jwt_role() <> 'service_role' and v_invoice.user_id is distinct from v_uid then
    raise exception 'FORBIDDEN: invoice % does not belong to the authenticated user', v_invoice_id using errcode = 'P0001';
  end if;

  select (
    exists (select 1 from public.invoice_payments where invoice_id = v_invoice_id and status = 'verified')
    or exists (select 1 from public.payment_receipts where invoice_id = v_invoice_id)
  ) into v_settled;

  if v_settled then
    raise exception 'SETTLED_INVOICE_PROTECTED: line items of invoice % cannot be inserted, updated or deleted directly because it has verified payments or issued receipts. Create a credit note or correction invoice instead.', v_invoice_id
      using errcode = 'P0001';
  end if;

  -- v3: pending payment freezes line items (they determine the amount due).
  if exists (select 1 from public.invoice_payments
             where invoice_id = v_invoice_id and status = 'pending') then
    raise exception 'PENDING_PAYMENT_LOCK: line items of invoice % are frozen while a payment is pending verification or deletion', v_invoice_id
      using errcode = 'P0001';
  end if;

  -- v3: enforce line-level server math after authorization checks so the
  -- more specific authorization/settled errors keep their precedence.
  if TG_OP in ('INSERT', 'UPDATE') then
    perform public.assert_invoice_line_math(new);
    if new.product_id is not null and not exists (
      select 1 from public.business_products bp
      where bp.id = new.product_id and bp.user_id = v_invoice.user_id
        and (not (to_jsonb(bp) ? 'business_settings_id')
             or to_jsonb(bp)->>'business_settings_id' = v_invoice.business_settings_id::text)
    ) then
      raise exception 'FORBIDDEN: invoice product must belong to its business' using errcode = 'P0001';
    end if;
  end if;

  if TG_OP = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists trg_sales_invoice_lines_guard on public.sales_invoice_lines;
create trigger trg_sales_invoice_lines_guard
  before insert or update or delete on public.sales_invoice_lines
  for each row execute function public.enforce_invoice_lines_guard();

-- v3: commit-time reconciliation between invoice lines and header totals.
-- Fires after line INSERT/UPDATE/DELETE (and therefore after the RPC's atomic
-- line replacement + header update) and raises if the header no longer equals
-- the totals recomputed from the final line set, rolling the whole transaction
-- back. Invoice creation (header inserted, then lines) passes because the
-- header totals match the lines at COMMIT.
create or replace function public.enforce_invoice_lines_consistent_at_commit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invoice_id uuid;
  v_invoice public.sales_invoices%rowtype;
begin
  if TG_TABLE_NAME = 'sales_invoices' then
    v_invoice_id := new.id;
  elsif TG_OP = 'DELETE' then
    v_invoice_id := old.invoice_id;
  else
    v_invoice_id := new.invoice_id;
  end if;

  select * into v_invoice from public.sales_invoices where id = v_invoice_id for update;
  if not found then
    return null; -- invoice deleted in the same transaction (cascade)
  end if;

  if not exists (select 1 from public.sales_invoice_lines where invoice_id = v_invoice_id) then
    raise exception 'INVOICE_LINES_REQUIRED: invoice % must have at least one product line at commit', v_invoice_id using errcode = 'P0001';
  end if;

  perform public.assert_invoice_totals_match(
    v_invoice_id,
    v_invoice.subtotal,
    v_invoice.discount_type,
    v_invoice.discount_value,
    v_invoice.total_discount,
    v_invoice.total_tax,
    v_invoice.delivery_charges,
    v_invoice.additional_charges,
    v_invoice.grand_total
  );
  return null;
end;
$$;

drop trigger if exists trg_invoice_lines_consistent_at_commit on public.sales_invoice_lines;
create constraint trigger trg_invoice_lines_consistent_at_commit
  after insert or update or delete on public.sales_invoice_lines
  deferrable initially deferred
  for each row execute function public.enforce_invoice_lines_consistent_at_commit();

-- An INSERT of a header without any lines would not fire a line trigger.
-- This additional deferred constraint closes that gap without scanning or
-- modifying existing historical invoices (including INV-00003).
drop trigger if exists trg_invoice_header_lines_at_commit on public.sales_invoices;
create constraint trigger trg_invoice_header_lines_at_commit
  after insert on public.sales_invoices
  deferrable initially deferred
  for each row execute function public.enforce_invoice_lines_consistent_at_commit();

-- ----------------------------------------------------------------------------
-- C.3 invoice_payments guard (INSERT, UPDATE, DELETE)
-- ----------------------------------------------------------------------------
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
    if new.payment_method not in ('bank_transfer', 'easypaisa', 'tron', 'cash', 'other') then
      raise exception 'PAYMENT_INVALID: unsupported payment_method' using errcode = 'P0001';
    end if;

    select * into v_invoice from public.sales_invoices where id = new.invoice_id for update;
    if not found then
      raise exception 'PAYMENT_INVALID: invoice % not found', new.invoice_id using errcode = 'P0001';
    end if;
    if v_invoice.user_id is distinct from v_uid or v_invoice.business_settings_id is distinct from new.business_settings_id then
      raise exception 'FORBIDDEN: payment and invoice must belong to the same business' using errcode = 'P0001';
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
    if old.user_id <> v_uid then
      raise exception 'FORBIDDEN: payment does not belong to the authenticated user' using errcode = 'P0001';
    end if;
    if old.status <> 'pending' then
      raise exception 'VERIFIED_PAYMENT_PROTECTED: only pending payments can be deleted. % payments are permanent financial records.', old.status using errcode = 'P0001';
    end if;
    return old;
  end if;

  -- ── UPDATE ────────────────────────────────────────────────────────────────
  if old.user_id <> v_uid then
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
     or new.idempotency_key is distinct from old.idempotency_key then
    raise exception 'PAYMENT_INVALID: invoice, amount, method, payment_number and idempotency_key of a recorded payment are immutable' using errcode = 'P0001';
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

  if old.status = 'rejected' and new.status <> 'rejected' then
    raise exception 'PAYMENT_INVALID: rejected payments cannot be re-opened or verified' using errcode = 'P0001';
  end if;

  if old.status = 'pending' and new.status = 'verified' then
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
  end if;

  return new;
end;
$$;

drop trigger if exists trg_invoice_payments_guard on public.invoice_payments;
create trigger trg_invoice_payments_guard
  before insert or update or delete on public.invoice_payments
  for each row execute function public.enforce_invoice_payments_guard();

-- ----------------------------------------------------------------------------
-- C.4 payment_receipts guard (INSERT, UPDATE, DELETE)
-- ----------------------------------------------------------------------------
create or replace function public.enforce_payment_receipts_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_payment public.invoice_payments%rowtype;
  v_invoice public.sales_invoices%rowtype;
  v_old jsonb;
  v_new jsonb;
begin
  perform public.require_business_write_access();
  v_uid := case when public.jwt_role() = 'service_role' then
    case when TG_OP = 'INSERT' then new.user_id else old.user_id end
    else auth.uid() end;

  if TG_OP = 'INSERT' then
    if new.user_id <> v_uid then
      raise exception 'FORBIDDEN: receipt user_id must match the authenticated user' using errcode = 'P0001';
    end if;

    select * into v_payment from public.invoice_payments where id = new.payment_id for update;
    if not found then
      raise exception 'RECEIPT_INVALID: payment % not found', new.payment_id using errcode = 'P0001';
    end if;
    if v_payment.user_id <> v_uid then
      raise exception 'FORBIDDEN: payment does not belong to the authenticated user' using errcode = 'P0001';
    end if;
    if v_payment.status <> 'verified' then
      raise exception 'RECEIPT_INVALID: receipts can only be issued for verified payments (payment status is %)', v_payment.status using errcode = 'P0001';
    end if;
    if v_payment.invoice_id <> new.invoice_id then
      raise exception 'RECEIPT_INVALID: receipt invoice_id must match the payment invoice' using errcode = 'P0001';
    end if;
    if v_payment.business_settings_id <> new.business_settings_id then
      raise exception 'RECEIPT_INVALID: receipt business_settings_id must match the payment' using errcode = 'P0001';
    end if;
    if not public.is_finite_number(new.amount_received) or new.amount_received <= 0
       or round(new.amount_received, 2) <> round(v_payment.amount, 2) then
      raise exception 'RECEIPT_INVALID: receipt amount (%) must equal the verified payment amount (%)', round(new.amount_received, 2), round(v_payment.amount, 2) using errcode = 'P0001';
    end if;
    if new.payment_method is distinct from v_payment.payment_method then
      raise exception 'RECEIPT_INVALID: receipt payment_method must match the payment' using errcode = 'P0001';
    end if;

    select * into v_invoice from public.sales_invoices where id = new.invoice_id;
    if not found or v_invoice.user_id is distinct from v_uid
       or v_invoice.business_settings_id is distinct from new.business_settings_id then
      raise exception 'FORBIDDEN: invoice does not belong to the authenticated user' using errcode = 'P0001';
    end if;

    if exists (select 1 from public.payment_receipts where payment_id = new.payment_id) then
      raise exception 'RECEIPT_EXISTS: a receipt already exists for payment %', new.payment_id using errcode = 'P0001';
    end if;

    return new;
  end if;

  if TG_OP = 'DELETE' then
    raise exception 'ISSUED_RECEIPT_PROTECTED: receipt % is a permanent financial record and cannot be deleted directly', old.id using errcode = 'P0001';
  end if;

  -- ── UPDATE: only notes and authorised_signatory may change ────────────────
  if old.user_id <> v_uid then
    raise exception 'FORBIDDEN: receipt does not belong to the authenticated user' using errcode = 'P0001';
  end if;
  v_old := to_jsonb(old) - array['notes','authorised_signatory','updated_at'];
  v_new := to_jsonb(new) - array['notes','authorised_signatory','updated_at'];
  if v_old is distinct from v_new then
    raise exception 'ISSUED_RECEIPT_PROTECTED: receipt % financial fields are immutable (only notes and authorised_signatory may change)', old.id using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_payment_receipts_guard on public.payment_receipts;
create trigger trg_payment_receipts_guard
  before insert or update or delete on public.payment_receipts
  for each row execute function public.enforce_payment_receipts_guard();

-- One receipt per payment (guards concurrency; trigger gives friendly errors)
create unique index if not exists payment_receipts_payment_id_unique
  on public.payment_receipts(payment_id);

-- ----------------------------------------------------------------------------
-- C.5 DEFERRED constraint triggers (fired at COMMIT)
-- ----------------------------------------------------------------------------

-- Every verified payment must have a receipt by COMMIT time.
create or replace function public.require_receipt_for_verified_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'verified' then
    if not exists (select 1 from public.payment_receipts where payment_id = new.id) then
      raise exception 'VERIFIED_PAYMENT_REQUIRES_RECEIPT: verified payment % has no receipt', new.id using errcode = 'P0001';
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_payment_requires_receipt on public.invoice_payments;
create constraint trigger trg_payment_requires_receipt
  after insert or update on public.invoice_payments
  deferrable initially deferred
  for each row execute function public.require_receipt_for_verified_payment();

-- At COMMIT, the invoice header must match the verified-payments ledger.
create or replace function public.enforce_invoice_ledger_at_commit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invoice_id uuid;
  v_header_paid numeric(14,2);
  v_sum numeric(14,2);
begin
  -- service_role writes are still checked: ledger consistency is data integrity
  v_invoice_id := coalesce(new.invoice_id, old.invoice_id);

  select round(coalesce(amount_paid, 0), 2) into v_header_paid
  from public.sales_invoices
  where id = v_invoice_id
  for update;

  if not found then
    return null; -- invoice deleted in same transaction (cascade)
  end if;

  select round(coalesce(sum(amount), 0), 2) into v_sum
  from public.invoice_payments
  where invoice_id = v_invoice_id and status = 'verified';

  if v_header_paid <> v_sum then
    raise exception 'INVOICE_LEDGER_MISMATCH: invoice % amount_paid (%) does not equal verified payments total (%) at commit', v_invoice_id, v_header_paid, v_sum
      using errcode = 'P0001';
  end if;

  return null;
end;
$$;

drop trigger if exists trg_invoice_ledger_at_commit on public.invoice_payments;
create constraint trigger trg_invoice_ledger_at_commit
  after insert or update or delete on public.invoice_payments
  deferrable initially deferred
  for each row execute function public.enforce_invoice_ledger_at_commit();

-- ----------------------------------------------------------------------------
-- C.6 Audited receipt correction workflow (v3)
-- ----------------------------------------------------------------------------
-- Issued receipts remain immutable financial records (no financial UPDATE, no
-- DELETE). Corrections are requested instead: a pending, audited request row
-- is stored for review, and permitted non-financial edits (notes/signatory)
-- are automatically recorded as applied audit events.
create table if not exists public.payment_receipt_corrections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  receipt_id uuid not null references public.payment_receipts(id) on delete cascade,
  payment_id uuid references public.invoice_payments(id) on delete set null,
  requested_by uuid not null references auth.users(id) on delete cascade,
  kind text not null default 'correction' check (kind in ('correction', 'permitted_edit')),
  status text not null default 'pending' check (status in ('pending', 'applied', 'rejected')),
  reason text not null,
  requested_changes jsonb not null default '{}'::jsonb,
  resolution_note text,
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists payment_receipt_corrections_receipt_idx
  on public.payment_receipt_corrections(receipt_id, created_at desc);
create index if not exists payment_receipt_corrections_user_idx
  on public.payment_receipt_corrections(user_id, created_at desc);

alter table public.payment_receipt_corrections enable row level security;

drop policy if exists payment_receipt_corrections_select_own on public.payment_receipt_corrections;
create policy payment_receipt_corrections_select_own
  on public.payment_receipt_corrections for select
  using (auth.uid() = user_id or public.is_verified_admin());

-- Deliberately no INSERT/UPDATE/DELETE policies: authenticated clients can only
-- read their requests; writes go through the audited security-definer RPC or
-- the receipt edit audit trigger.
revoke all on table public.payment_receipt_corrections from public, anon;
grant select on table public.payment_receipt_corrections to authenticated;
grant all on table public.payment_receipt_corrections to service_role;

create or replace function public.request_receipt_correction(
  p_receipt_id        uuid,
  p_reason            text,
  p_requested_changes jsonb default '{}'::jsonb
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_receipt public.payment_receipts%rowtype;
  v_actor uuid;
  v_reason text;
  v_changes jsonb;
  v_key text;
  v_allowed constant text[] := array[
    'description','amount_received','receipt_date','customer_name',
    'payment_method','transaction_reference','notes','authorised_signatory'
  ];
  v_row public.payment_receipt_corrections%rowtype;
begin
  if auth.uid() is null then
    return json_build_object('success', false, 'code', 'auth_required', 'error', 'Authentication required');
  end if;
  v_actor := auth.uid();

  select * into v_receipt from public.payment_receipts where id = p_receipt_id for update;
  if not found then
    return json_build_object('success', false, 'code', 'not_found', 'error', 'Receipt not found');
  end if;
  if v_receipt.user_id <> v_actor then
    return json_build_object('success', false, 'code', 'forbidden', 'error', 'Permission denied — only the receipt owner can request a correction');
  end if;
  if not public.is_verified_admin() and not coalesce(public.has_active_subscription(), false) then
    return json_build_object('success', false, 'code', 'subscription_required', 'error', 'Active subscription required to request a receipt correction');
  end if;

  v_reason := nullif(trim(coalesce(p_reason, '')), '');
  if v_reason is null then
    return json_build_object('success', false, 'code', 'validation', 'error', 'A correction reason is required');
  end if;
  if char_length(v_reason) > 2000 then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Correction reason must be 2000 characters or fewer');
  end if;

  v_changes := coalesce(p_requested_changes, '{}'::jsonb);
  if jsonb_typeof(v_changes) <> 'object' then
    return json_build_object('success', false, 'code', 'validation', 'error', 'requested_changes must be a JSON object');
  end if;
  if v_changes = '{}'::jsonb then
    return json_build_object('success', false, 'code', 'validation', 'error', 'Describe the requested correction in requested_changes');
  end if;
  for v_key in select jsonb_object_keys(v_changes) loop
    if not (v_key = any (v_allowed)) then
      return json_build_object('success', false, 'code', 'validation',
        'error', format('Unsupported correction field "%s". Allowed: %s', v_key, array_to_string(v_allowed, ', ')));
    end if;
  end loop;
  if v_changes ? 'description'
     and (jsonb_typeof(v_changes->'description') <> 'string'
          or char_length(v_changes->>'description') > 2000) then
    return json_build_object('success', false, 'code', 'validation', 'error', 'requested_changes.description must be a string of at most 2000 characters');
  end if;

  insert into public.payment_receipt_corrections (
    user_id, business_settings_id, receipt_id, payment_id, requested_by,
    kind, status, reason, requested_changes
  ) values (
    v_receipt.user_id, v_receipt.business_settings_id, v_receipt.id,
    v_receipt.payment_id, v_actor, 'correction', 'pending', v_reason, v_changes
  )
  returning * into v_row;

  return json_build_object('success', true, 'correction', to_jsonb(v_row));
exception
  when others then
    return json_build_object('success', false, 'code', 'server_error', 'error', sqlerrm, 'sqlstate', sqlstate);
end;
$$;

-- Audit permitted receipt edits (notes / authorised_signatory) automatically.
create or replace function public.audit_receipt_permitted_edit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.notes is distinct from new.notes
     or old.authorised_signatory is distinct from new.authorised_signatory then
    insert into public.payment_receipt_corrections (
      user_id, business_settings_id, receipt_id, payment_id, requested_by,
      kind, status, reason, requested_changes, resolved_by, resolved_at
    ) values (
      new.user_id, new.business_settings_id, new.id, new.payment_id,
      coalesce(auth.uid(), new.user_id),
      'permitted_edit', 'applied',
      'Permitted edit to receipt notes / authorised signatory',
      jsonb_build_object(
        'previous', jsonb_build_object('notes', old.notes, 'authorised_signatory', old.authorised_signatory),
        'new', jsonb_build_object('notes', new.notes, 'authorised_signatory', new.authorised_signatory)
      ),
      coalesce(auth.uid(), new.user_id),
      now()
    );
  end if;
  return null;
end;
$$;

drop trigger if exists trg_payment_receipts_audit_edit on public.payment_receipts;
create trigger trg_payment_receipts_audit_edit
  after update on public.payment_receipts
  for each row execute function public.audit_receipt_permitted_edit();

-- ============================================================================
-- PART D: PERMISSIONS + COMMENTS
-- ============================================================================

-- RPCs: authenticated + service_role only
revoke all on function public.create_invoice_with_lines(jsonb, jsonb) from public, anon;
grant execute on function public.create_invoice_with_lines(jsonb, jsonb) to authenticated, service_role;
revoke all on function public.update_invoice_with_lines(uuid, integer, jsonb, jsonb) from public, anon;
grant execute on function public.update_invoice_with_lines(uuid, integer, jsonb, jsonb) to authenticated, service_role;

revoke all on function public.record_invoice_payment(uuid, jsonb) from public, anon;
grant execute on function public.record_invoice_payment(uuid, jsonb) to authenticated, service_role;

revoke all on function public.verify_invoice_payment(uuid, text) from public, anon;
grant execute on function public.verify_invoice_payment(uuid, text) to authenticated, service_role;

revoke all on function public.delete_invoice_payment(uuid) from public, anon;
grant execute on function public.delete_invoice_payment(uuid) to authenticated, service_role;

revoke all on function public.create_invoice_receipt(uuid, text, date) from public, anon;
grant execute on function public.create_invoice_receipt(uuid, text, date) to authenticated, service_role;

revoke all on function public.request_receipt_correction(uuid, text, jsonb) from public, anon;
grant execute on function public.request_receipt_correction(uuid, text, jsonb) to authenticated, service_role;

-- Numbering helpers: read-only, executed by the INVOKER RPCs as the signed-in
-- user; grants mirror get_next_payment_number/get_next_receipt_number (0005).
revoke all on function public.next_payment_number_locked(uuid) from public, anon;
grant execute on function public.next_payment_number_locked(uuid) to authenticated, service_role;
revoke all on function public.next_receipt_number_locked(uuid) from public, anon;
grant execute on function public.next_receipt_number_locked(uuid) to authenticated, service_role;

-- Helper functions: authenticated needs EXECUTE for the INVOKER RPC checks;
-- anonymous/public must not call them.
revoke all on function public.is_finite_number(numeric) from public, anon;
grant execute on function public.is_finite_number(numeric) to authenticated, service_role;
revoke all on function public.is_supported_currency(text) from public, anon;
grant execute on function public.is_supported_currency(text) to authenticated, service_role;
revoke all on function public.jwt_role() from public, anon;
grant execute on function public.jwt_role() to authenticated, service_role;
revoke all on function public.jwt_aal() from public, anon;
grant execute on function public.jwt_aal() to authenticated, service_role;
revoke all on function public.is_verified_admin() from public, anon;
grant execute on function public.is_verified_admin() to authenticated, service_role;

-- Trigger helpers: only fired by triggers (executed as function owner); no
-- client EXECUTE needed.
revoke all on function public.require_business_write_access() from public, anon, authenticated;
revoke all on function public.enforce_invoice_guard() from public, anon, authenticated;
revoke all on function public.enforce_invoice_lines_guard() from public, anon, authenticated;
revoke all on function public.enforce_invoice_payments_guard() from public, anon, authenticated;
revoke all on function public.enforce_payment_receipts_guard() from public, anon, authenticated;
revoke all on function public.require_receipt_for_verified_payment() from public, anon, authenticated;
revoke all on function public.enforce_invoice_ledger_at_commit() from public, anon, authenticated;
revoke all on function public.invoice_line_math(numeric, numeric, text, numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function public.assert_invoice_line_math(public.sales_invoice_lines) from public, anon, authenticated;
revoke all on function public.assert_invoice_totals_match(uuid, numeric, text, numeric, numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function public.enforce_invoice_lines_consistent_at_commit() from public, anon, authenticated;
revoke all on function public.sync_invoice_customer_balance() from public, anon, authenticated;
revoke all on function public.audit_receipt_permitted_edit() from public, anon, authenticated;

comment on function public.create_invoice_with_lines(jsonb, jsonb) is
  'Atomic invoice creation: validates header and lines, tenant links and totals, locks business settings, saves all records together, and requires at least one line at commit.';
comment on function public.update_invoice_with_lines(uuid, integer, jsonb, jsonb) is
  'Atomically replaces a sales invoice''s line items and header (all validation before DML; post-DML failures raise and roll back). Optimistic concurrency via p_expected_revision; owner-only; active subscription or MFA-verified admin; refuses settled invoices; identical rounding for lines and totals.';
comment on function public.record_invoice_payment(uuid, jsonb) is
  'Transactional payment recording. Cash is auto-verified and atomically updates the invoice ledger and creates the receipt; other methods are recorded as pending. Serialized per invoice + business numbering lock.';
comment on function public.verify_invoice_payment(uuid, text) is
  'Transactional payment confirmation: pending -> verified, invoice amount_paid/remaining/status recomputed from the verified-payments ledger, receipt created, customer balance synced.';
comment on function public.delete_invoice_payment(uuid) is
  'Deletes a pending payment only. Verified payments are permanent financial records.';
comment on function public.create_invoice_receipt(uuid, text, date) is
  'Creates the single receipt for a verified payment (idempotent duplicate guard; numbering serialized).';
comment on function public.enforce_invoice_guard() is
  'Trigger (INSERT/UPDATE/DELETE): subscription gate, immutable identity, settled-invoice whitelist, ledger consistency (amount_paid = SUM(verified payments)), derived remaining_balance and payment_status, revision monotonicity.';
comment on function public.assert_invoice_line_math(public.sales_invoice_lines) is
  'Validates line totals against the canonical server-side line math (quantity * unit_price, discounts, tax, rounding).';
comment on function public.assert_invoice_totals_match(uuid, numeric, text, numeric, numeric, numeric, numeric, numeric, numeric) is
  'Validates invoice header totals against values recomputed from the current persisted line rows.';
comment on function public.enforce_invoice_lines_guard() is
  'Trigger (INSERT/UPDATE/DELETE): subscription gate, parent invoice FOR UPDATE lock, ownership, blocks any line mutation on settled or pending-payment invoices, and enforces line-level math for every writer.';
comment on function public.enforce_invoice_lines_consistent_at_commit() is
  'Deferred constraint trigger: invoice header totals must equal line-derived totals at COMMIT.';
comment on function public.sync_invoice_customer_balance() is
  'Trigger: keeps business_customers.outstanding_balance equal to the sum of remaining_balance of non-archived invoices for both old and new customer on insert/edit/reassign/archive/delete/payment.';
comment on function public.request_receipt_correction(uuid, text, jsonb) is
  'Audited receipt correction request (issued receipts are immutable; financial corrections are reviewed instead of edited/deleted).';
comment on function public.enforce_invoice_payments_guard() is
  'Trigger (INSERT/UPDATE/DELETE): subscription gate, parent invoice FOR UPDATE lock, overpayment/duplicate/immutability guards, forced verifier identity, delete restricted to pending.';
comment on function public.enforce_payment_receipts_guard() is
  'Trigger (INSERT/UPDATE/DELETE): subscription gate, receipt requires verified payment with matching amount/invoice/method, one receipt per payment, receipts immutable and non-deletable.';
comment on function public.require_receipt_for_verified_payment() is
  'Deferred constraint trigger: every verified invoice_payments row must have a payment_receipts row at COMMIT.';
comment on function public.enforce_invoice_ledger_at_commit() is
  'Deferred constraint trigger: invoice.amount_paid must equal SUM(verified invoice_payments) at COMMIT.';
comment on function public.is_verified_admin() is
  'True only for admin/owner profiles (is_admin()) whose JWT aal claim is aal2 (MFA completed). Mirrors requireAdmin() MFA enforcement.';

-- Ask PostgREST to refresh its schema cache with the new/updated functions
notify pgrst, 'reload schema';

-- ============================================================================
-- END MIGRATION 0009 (v4 review candidate)
-- ============================================================================
-- Execution tests for this migration live in an isolated local PostgreSQL
-- harness (not in production/staging): supabase/tests/0009/ — run with
--   node supabase/tests/0009/run-tests.mjs
-- Prior source version: 531/531 checks reported by OpenCode; not independently
-- reproduced here. The review candidate above requires a fresh regression run
-- against the actual 0001-0008 schema. No new test-pass claim is made.
-- Read-only staging preflight (run BEFORE applying this migration):
--   supabase/preflight/0009_preflight_readonly.sql
-- See supabase/tests/0009/README.md and results.json.
-- ============================================================================
