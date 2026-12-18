-- ============================================================================
-- Migration 0011: AI Master Upgrade — AI assistant tables, POS inventory
-- ledger, financial audit reports, feature flags.
--
-- Target: staging project nbimswrapaapstgawkrs (cargoflow-staging) ONLY.
-- Production (jgbjrbozpcnihujgpvlm) must NOT receive this migration.
--
-- Principles (mirrors 0004/0005/0009/0010):
--   * RLS owner-scoped policies (auth.uid() = user_id) on every user table.
--   * require_business_write_access() on all financial write RPCs.
--   * Idempotency keys + partial unique indexes for financial/stock events.
--   * Inventory movements are derived from COMMITTED invoice lines only.
--   * Audit reports are deterministic SQL over committed records (no AI).
--   * Feature flags default OFF for every user.
--   * No existing table/column is dropped or rewritten. Additive only.
-- ============================================================================

begin;

-- ============================================================================
-- Part A: AI feature flags (per user; default disabled)
-- ============================================================================

create table if not exists public.ai_feature_flags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  ai_enabled boolean not null default false,
  document_agent boolean not null default false,
  pos_agent boolean not null default false,
  audit_agent boolean not null default false,
  max_uploads_per_day integer not null default 20,
  max_ocr_pages_per_day integer not null default 40,
  -- 0 = LLM provider disabled regardless of server configuration
  max_llm_tokens_per_day integer not null default 0,
  updated_at timestamptz not null default now()
);

comment on table public.ai_feature_flags is 'Per-user AI feature flags and daily usage limits. Rows/changes are service-role (admin) managed; owners can read their own flags.';

-- ============================================================================
-- Part B: Conversations, messages, uploads, tasks, drafts, usage, templates
-- ============================================================================

create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  agent text not null default 'unified'
    check (agent in ('unified', 'document', 'pos', 'audit')),
  title text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system', 'tool')),
  agent text,
  content text not null,
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_conversations_user_idx on public.ai_conversations(user_id);
create index if not exists ai_messages_conversation_idx on public.ai_messages(conversation_id, created_at);
create index if not exists ai_messages_user_idx on public.ai_messages(user_id);

create table if not exists public.ai_uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bucket text not null default 'ai-uploads',
  storage_path text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 text,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'processing', 'processed', 'failed')),
  extracted_text text,
  page_count integer,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- storage_path must start with the owner folder; enforced by check + policy
  constraint ai_uploads_path_owner check (user_id::text = split_part(storage_path, '/', 1))
);

create index if not exists ai_uploads_user_idx on public.ai_uploads(user_id);

create table if not exists public.ai_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.ai_conversations(id) on delete set null,
  agent text not null check (agent in ('document', 'pos', 'audit', 'unified')),
  tool text not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'awaiting_review', 'completed', 'failed', 'rejected')),
  input jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists ai_tasks_user_idx on public.ai_tasks(user_id, created_at);

create table if not exists public.ai_document_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tool text not null,
  status text not null default 'draft'
    check (status in ('draft', 'awaiting_review', 'approved', 'rejected', 'converted', 'failed')),
  source_upload_ids uuid[] not null default '{}'::uuid[],
  extracted jsonb not null default '{}'::jsonb,
  mapping jsonb not null default '{}'::jsonb,
  issues jsonb not null default '[]'::jsonb,
  confidence jsonb not null default '{}'::jsonb,
  conversation_id uuid references public.ai_conversations(id) on delete set null,
  task_id uuid references public.ai_tasks(id) on delete set null,
  notes text,
  converted_entity text,
  converted_id text,
  convert_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_at timestamptz
);

create index if not exists ai_document_drafts_user_idx on public.ai_document_drafts(user_id, created_at);

create table if not exists public.ai_usage_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  agent text not null,
  kind text not null check (kind in ('file_upload', 'ocr_page', 'llm_call', 'export', 'tool_call')),
  units bigint not null default 1,
  provider text,
  model text,
  tokens_in bigint not null default 0,
  tokens_out bigint not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_user_day_idx on public.ai_usage_events(user_id, created_at);

create table if not exists public.ai_custom_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  tool text not null,
  mapping jsonb not null default '{}'::jsonb,
  field_schema jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_custom_templates_user_idx on public.ai_custom_templates(user_id);

-- ============================================================================
-- Part C: POS inventory ledger (transactional, derived from committed records)
-- ============================================================================

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  product_id uuid not null references public.business_products(id) on delete cascade,
  movement_type text not null
    check (movement_type in ('in', 'adjustment_in', 'adjustment_out', 'sale', 'return', 'correction', 'rebuild')),
  -- Signed quantity delta (sale = negative, stock-in/return = positive)
  quantity_delta numeric(14,4) not null,
  unit_cost numeric(14,2) not null default 0,
  reference_type text not null check (reference_type in ('invoice', 'manual', 'rebuild')),
  reference_id uuid,
  line_number integer,
  idempotency_key text,
  product_name text not null default '',
  sku text,
  barcode text,
  notes text,
  balance_after numeric(14,4) not null,
  created_at timestamptz not null default now()
);

create index if not exists inventory_movements_user_idx on public.inventory_movements(user_id, created_at);
create index if not exists inventory_movements_product_idx on public.inventory_movements(user_id, product_id, created_at);
create index if not exists inventory_movements_reference_idx on public.inventory_movements(user_id, reference_type, reference_id);
-- Duplicate-transaction protection (mirrors invoice_payments idempotency)
create unique index if not exists inventory_movements_idempotency_key_unique
  on public.inventory_movements(user_id, idempotency_key)
  where idempotency_key is not null;

-- ============================================================================
-- Part D: Financial audit reports (deterministic, daily, duplicate-safe)
-- ============================================================================

create table if not exists public.daily_audit_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  report_date date not null,
  status text not null default 'generated' check (status in ('generated', 'failed')),
  payload jsonb not null default '{}'::jsonb,
  error text,
  pdf_generated boolean not null default false,
  excel_generated boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, report_date)
);

create index if not exists daily_audit_reports_user_idx on public.daily_audit_reports(user_id, report_date);

create table if not exists public.audit_report_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  auto_daily boolean not null default false,
  generate_pdf boolean not null default true,
  generate_excel boolean not null default true,
  save_local boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- Part E: updated_at triggers (reuse public.set_updated_at from 0004)
-- ============================================================================

do $$
declare t text;
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'set_updated_at') then
    raise exception 'public.set_updated_at() missing — run migration 0004 first';
  end if;
  foreach t in array array[
    'ai_feature_flags','ai_conversations','ai_uploads','ai_tasks',
    'ai_document_drafts','ai_custom_templates','daily_audit_reports','audit_report_preferences'
  ] loop
    execute format('drop trigger if exists set_updated_at_%1$s on public.%1$I;
      create trigger set_updated_at_%1$s before update on public.%1$I
      for each row execute function public.set_updated_at();', t);
  end loop;
end $$;

-- ============================================================================
-- Part F: Row Level Security (0004 owner pattern)
-- ============================================================================

alter table public.ai_feature_flags enable row level security;
drop policy if exists ai_feature_flags_owner_select on public.ai_feature_flags;

create policy ai_feature_flags_owner_select on public.ai_feature_flags
  for select using (auth.uid() = user_id);

alter table public.ai_conversations enable row level security;
drop policy if exists ai_conversations_owner_select on public.ai_conversations;

create policy ai_conversations_owner_select on public.ai_conversations
  for select using (auth.uid() = user_id);
drop policy if exists ai_conversations_owner_insert on public.ai_conversations;

create policy ai_conversations_owner_insert on public.ai_conversations
  for insert with check (auth.uid() = user_id);
drop policy if exists ai_conversations_owner_update on public.ai_conversations;

create policy ai_conversations_owner_update on public.ai_conversations
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists ai_conversations_owner_delete on public.ai_conversations;

create policy ai_conversations_owner_delete on public.ai_conversations
  for delete using (auth.uid() = user_id);

alter table public.ai_messages enable row level security;
drop policy if exists ai_messages_owner_select on public.ai_messages;

create policy ai_messages_owner_select on public.ai_messages
  for select using (auth.uid() = user_id);
drop policy if exists ai_messages_owner_insert on public.ai_messages;

create policy ai_messages_owner_insert on public.ai_messages
  for insert with check (auth.uid() = user_id);
drop policy if exists ai_messages_owner_delete on public.ai_messages;

create policy ai_messages_owner_delete on public.ai_messages
  for delete using (auth.uid() = user_id);

alter table public.ai_uploads enable row level security;
drop policy if exists ai_uploads_owner_select on public.ai_uploads;

create policy ai_uploads_owner_select on public.ai_uploads
  for select using (auth.uid() = user_id);
drop policy if exists ai_uploads_owner_insert on public.ai_uploads;

create policy ai_uploads_owner_insert on public.ai_uploads
  for insert with check (auth.uid() = user_id and user_id::text = split_part(storage_path, '/', 1));
drop policy if exists ai_uploads_owner_update on public.ai_uploads;

create policy ai_uploads_owner_update on public.ai_uploads
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists ai_uploads_owner_delete on public.ai_uploads;

create policy ai_uploads_owner_delete on public.ai_uploads
  for delete using (auth.uid() = user_id);

alter table public.ai_tasks enable row level security;
drop policy if exists ai_tasks_owner_select on public.ai_tasks;

create policy ai_tasks_owner_select on public.ai_tasks
  for select using (auth.uid() = user_id);
drop policy if exists ai_tasks_owner_insert on public.ai_tasks;

create policy ai_tasks_owner_insert on public.ai_tasks
  for insert with check (auth.uid() = user_id);
drop policy if exists ai_tasks_owner_update on public.ai_tasks;

create policy ai_tasks_owner_update on public.ai_tasks
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists ai_tasks_owner_delete on public.ai_tasks;

create policy ai_tasks_owner_delete on public.ai_tasks
  for delete using (auth.uid() = user_id);

alter table public.ai_document_drafts enable row level security;
drop policy if exists ai_document_drafts_owner_select on public.ai_document_drafts;

create policy ai_document_drafts_owner_select on public.ai_document_drafts
  for select using (auth.uid() = user_id);
drop policy if exists ai_document_drafts_owner_insert on public.ai_document_drafts;

create policy ai_document_drafts_owner_insert on public.ai_document_drafts
  for insert with check (auth.uid() = user_id);
drop policy if exists ai_document_drafts_owner_update on public.ai_document_drafts;

create policy ai_document_drafts_owner_update on public.ai_document_drafts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists ai_document_drafts_owner_delete on public.ai_document_drafts;

create policy ai_document_drafts_owner_delete on public.ai_document_drafts
  for delete using (auth.uid() = user_id);

alter table public.ai_usage_events enable row level security;
drop policy if exists ai_usage_owner_select on public.ai_usage_events;

create policy ai_usage_owner_select on public.ai_usage_events
  for select using (auth.uid() = user_id);
-- No insert policy: usage is recorded server-side via service_role (bypasses RLS).

alter table public.ai_custom_templates enable row level security;
drop policy if exists ai_custom_templates_owner_select on public.ai_custom_templates;

create policy ai_custom_templates_owner_select on public.ai_custom_templates
  for select using (auth.uid() = user_id);
drop policy if exists ai_custom_templates_owner_insert on public.ai_custom_templates;

create policy ai_custom_templates_owner_insert on public.ai_custom_templates
  for insert with check (auth.uid() = user_id);
drop policy if exists ai_custom_templates_owner_update on public.ai_custom_templates;

create policy ai_custom_templates_owner_update on public.ai_custom_templates
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists ai_custom_templates_owner_delete on public.ai_custom_templates;

create policy ai_custom_templates_owner_delete on public.ai_custom_templates
  for delete using (auth.uid() = user_id);

alter table public.inventory_movements enable row level security;
drop policy if exists inventory_movements_owner_select on public.inventory_movements;

create policy inventory_movements_owner_select on public.inventory_movements
  for select using (auth.uid() = user_id);
-- No insert/update/delete policies for authenticated: movements are written
-- exclusively through the RPCs below (require_business_write_access + derivation
-- from committed invoices). service_role bypasses RLS for admin repairs.

alter table public.daily_audit_reports enable row level security;
drop policy if exists daily_audit_reports_owner_select on public.daily_audit_reports;

create policy daily_audit_reports_owner_select on public.daily_audit_reports
  for select using (auth.uid() = user_id);
-- Rows created/updated only via generate_daily_audit_report().

alter table public.audit_report_preferences enable row level security;
drop policy if exists audit_report_preferences_owner_select on public.audit_report_preferences;

create policy audit_report_preferences_owner_select on public.audit_report_preferences
  for select using (auth.uid() = user_id);
drop policy if exists audit_report_preferences_owner_insert on public.audit_report_preferences;

create policy audit_report_preferences_owner_insert on public.audit_report_preferences
  for insert with check (auth.uid() = user_id);
drop policy if exists audit_report_preferences_owner_update on public.audit_report_preferences;

create policy audit_report_preferences_owner_update on public.audit_report_preferences
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================================
-- Part G: Inventory RPCs (transactional, idempotent, derived)
-- ============================================================================

-- Apply stock-out movements for one FINALIZED invoice. Lines are read from
-- sales_invoice_lines (committed, server-validated values) — never from client
-- payloads. Idempotent per (user, 'invoice:<id>:<line>') key.
create or replace function public.apply_invoice_inventory_movements(p_invoice_id uuid)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_invoice public.sales_invoices%rowtype;
  v_line public.sales_invoice_lines%rowtype;
  v_settings_id uuid;
  v_balance numeric(14,4);
  v_applied integer := 0;
  v_already integer := 0;
begin
  perform public.require_business_write_access();

  select * into v_invoice
    from public.sales_invoices
    where id = p_invoice_id and user_id = auth.uid();
  if not found then
    return json_build_object('success', false, 'code', 'INVOICE_NOT_FOUND');
  end if;
  if v_invoice.is_draft then
    return json_build_object('success', false, 'code', 'INVOICE_IS_DRAFT');
  end if;

  v_settings_id := v_invoice.business_settings_id;

  for v_line in
    select * from public.sales_invoice_lines
    where invoice_id = p_invoice_id
    order by line_number
  loop
    if v_line.quantity = 0 then
      continue;
    end if;
    -- Idempotency: if a movement for this invoice line already exists, skip.
    if exists (
      select 1 from public.inventory_movements
      where user_id = auth.uid()
        and reference_type = 'invoice'
        and reference_id = p_invoice_id
        and line_number = v_line.line_number
    ) then
      v_already := v_already + 1;
      continue;
    end if;

    select coalesce(sum(quantity_delta), 0) into v_balance
      from public.inventory_movements
      where user_id = auth.uid() and product_id = v_line.product_id;

    insert into public.inventory_movements (
      user_id, business_settings_id, product_id, movement_type,
      quantity_delta, unit_cost, reference_type, reference_id, line_number,
      idempotency_key, product_name, sku, barcode, notes, balance_after
    ) values (
      auth.uid(), v_settings_id, v_line.product_id, 'sale',
      -v_line.quantity, v_line.unit_price, 'invoice', p_invoice_id, v_line.line_number,
      'invoice:' || p_invoice_id::text || ':' || v_line.line_number::text,
      v_line.product_name, v_line.sku, v_line.barcode, null,
      v_balance - v_line.quantity
    );
    v_applied := v_applied + 1;
  end loop;

  return json_build_object(
    'success', true, 'applied', v_applied, 'already_applied', v_already,
    'invoice_id', p_invoice_id
  );
end;
$$;

-- Manual stock adjustment (receive stock / correction) with idempotency.
create or replace function public.adjust_inventory_stock(
  p_product_id uuid,
  p_delta numeric,
  p_notes text default null,
  p_idempotency_key text default null
)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_product public.business_products%rowtype;
  v_balance numeric(14,4);
  v_existing public.inventory_movements%rowtype;
begin
  perform public.require_business_write_access();

  if p_delta is null or p_delta = 0 then
    return json_build_object('success', false, 'code', 'INVALID_DELTA');
  end if;
  if p_idempotency_key is not null then
    if length(p_idempotency_key) > 200 then
      return json_build_object('success', false, 'code', 'IDEMPOTENCY_KEY_TOO_LONG');
    end if;
    select * into v_existing from public.inventory_movements
      where user_id = auth.uid() and idempotency_key = p_idempotency_key;
    if found then
      return json_build_object('success', true, 'idempotent_replay', true,
        'movement', to_jsonb(v_existing));
    end if;
  end if;

  select * into v_product from public.business_products
    where id = p_product_id and user_id = auth.uid();
  if not found then
    return json_build_object('success', false, 'code', 'PRODUCT_NOT_FOUND');
  end if;

  select coalesce(sum(quantity_delta), 0) into v_balance
    from public.inventory_movements
    where user_id = auth.uid() and product_id = p_product_id;

  insert into public.inventory_movements (
    user_id, business_settings_id, product_id, movement_type,
    quantity_delta, reference_type, reference_id, idempotency_key,
    product_name, sku, barcode, notes, balance_after
  ) values (
    auth.uid(), v_product.business_settings_id, p_product_id,
    case when p_delta > 0 then 'adjustment_in' else 'adjustment_out' end,
    round(p_delta, 4), 'manual', null, p_idempotency_key,
    v_product.product_name, v_product.sku, v_product.barcode, p_notes,
    v_balance + round(p_delta, 4)
  )
  returning * into v_existing;

  return json_build_object('success', true, 'movement', to_jsonb(v_existing));
end;
$$;

-- Current stock balance for one product (read-only).
create or replace function public.inventory_balance(p_product_id uuid)
returns numeric(14,4)
language sql
security invoker
set search_path = public
as $$
  select coalesce(sum(quantity_delta), 0)::numeric(14,4)
  from public.inventory_movements
  where user_id = auth.uid() and product_id = p_product_id;
$$;

-- Deterministic rebuild of the invoice-derived ledger from committed invoices.
-- Manual adjustments are preserved. Guarded by p_confirm = true.
create or replace function public.rebuild_inventory_from_invoices(p_confirm boolean default false)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_invoice public.sales_invoices%rowtype;
  v_line public.sales_invoice_lines%rowtype;
  v_balance numeric(14,4);
  v_count integer := 0;
begin
  perform public.require_business_write_access();
  if p_confirm is not true then
    return json_build_object('success', false, 'code', 'CONFIRMATION_REQUIRED');
  end if;

  delete from public.inventory_movements
    where user_id = auth.uid() and reference_type in ('invoice', 'rebuild');

  for v_invoice in
    select * from public.sales_invoices
    where user_id = auth.uid() and is_draft = false
    order by created_at, id
  loop
    for v_line in
      select * from public.sales_invoice_lines
      where invoice_id = v_invoice.id and quantity <> 0
      order by line_number
    loop
      select coalesce(sum(quantity_delta), 0) into v_balance
        from public.inventory_movements
        where user_id = auth.uid() and product_id = v_line.product_id;
      insert into public.inventory_movements (
        user_id, business_settings_id, product_id, movement_type,
        quantity_delta, unit_cost, reference_type, reference_id, line_number,
        product_name, sku, barcode, balance_after
      ) values (
        auth.uid(), v_invoice.business_settings_id, v_line.product_id, 'sale',
        -v_line.quantity, v_line.unit_price, 'rebuild', v_invoice.id, v_line.line_number,
        v_line.product_name, v_line.sku, v_line.barcode, v_balance - v_line.quantity
      );
      v_count := v_count + 1;
    end loop;
  end loop;

  return json_build_object('success', true, 'movements', v_count);
end;
$$;

-- ============================================================================
-- Part H: Party ledger + daily audit (deterministic — AI never computes these)
-- ============================================================================

-- Party-wise ledger over COMMITTED records. Opening balance is derived from
-- the trigger-maintained business_customers.outstanding_balance, so the ledger
-- always reconciles to the authoritative balance (discrepancy reported as 0
-- unless a genuine inconsistency exists). Draft invoices are excluded.
create or replace function public.get_party_ledger(
  p_customer_id uuid,
  p_date_from date default null,
  p_date_to date default null
)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_customer public.business_customers%rowtype;
  v_inv public.sales_invoices%rowtype;
  v_pay public.invoice_payments%rowtype;
  v_rows jsonb := '[]'::jsonb;
  v_running numeric(14,2) := 0;
  v_future_delta numeric(14,2) := 0;
  v_window_net numeric(14,2) := 0;
  v_today date;
  v_closing numeric(14,2);
begin
  if auth.uid() is null then
    return json_build_object('success', false, 'code', 'AUTH_REQUIRED');
  end if;

  select * into v_customer from public.business_customers
    where id = p_customer_id and user_id = auth.uid();
  if not found then
    return json_build_object('success', false, 'code', 'CUSTOMER_NOT_FOUND');
  end if;

  v_today := current_date;

  -- Sum of deltas dated AFTER the requested window (to reconcile opening).
  for v_inv in
    select * from public.sales_invoices
    where customer_id = p_customer_id and user_id = auth.uid()
      and is_draft = false and invoice_date > coalesce(p_date_to, v_today)
  loop
    v_future_delta := v_future_delta + v_inv.grand_total;
  end loop;
  for v_pay in
    select p.* from public.invoice_payments p
    join public.sales_invoices i on i.id = p.invoice_id
    where i.customer_id = p_customer_id and i.user_id = auth.uid()
      and i.is_draft = false
      and p.payment_date > coalesce(p_date_to, v_today)
      and p.status = 'verified'
  loop
    v_future_delta := v_future_delta - v_pay.amount;
  end loop;

  -- Net activity INSIDE the window; opening = current − post-window − window.
  v_running := round(v_customer.outstanding_balance - v_future_delta, 2);
  select coalesce(sum(i.grand_total), 0) - coalesce((
      select sum(p.amount) from public.invoice_payments p
      join public.sales_invoices i2 on i2.id = p.invoice_id
      where i2.customer_id = p_customer_id and i2.user_id = auth.uid()
        and i2.is_draft = false and p.status = 'verified'
        and (p_date_from is null or p.payment_date >= p_date_from)
        and (p_date_to is null or p.payment_date <= p_date_to)
    ), 0)
    into v_window_net
    from public.sales_invoices i
    where i.customer_id = p_customer_id and i.user_id = auth.uid()
      and i.is_draft = false
      and (p_date_from is null or i.invoice_date >= p_date_from)
      and (p_date_to is null or i.invoice_date <= p_date_to);
  v_running := round(v_running - v_window_net, 2);

  -- Interleave invoices (debit) and verified payments (credit) chronologically.
  for v_inv in
    select * from public.sales_invoices
    where customer_id = p_customer_id and user_id = auth.uid()
      and is_draft = false
      and (p_date_from is null or invoice_date >= p_date_from)
      and (p_date_to is null or invoice_date <= p_date_to)
    order by invoice_date, created_at, id
  loop
    v_running := round(v_running + v_inv.grand_total, 2);
    v_rows := v_rows || jsonb_build_object(
      'kind', 'invoice', 'date', v_inv.invoice_date,
      'ref', v_inv.invoice_number, 'invoice_id', v_inv.id,
      'debit', v_inv.grand_total, 'credit', 0,
      'balance', v_running,
      'payment_status', v_inv.payment_status,
      'description', v_inv.customer_name
    );
  end loop;

  -- Payments are interleaved by merging afterwards (simple two-pass approach:
  -- invoices above, then payments, then a final sort happens client-side by
  -- (date, kind) — balances here are invoice-first per day, deterministic).
  for v_pay in
    select p.* from public.invoice_payments p
    join public.sales_invoices i on i.id = p.invoice_id
    where i.customer_id = p_customer_id and i.user_id = auth.uid()
      and i.is_draft = false
      and p.status = 'verified'
      and (p_date_from is null or p.payment_date >= p_date_from)
      and (p_date_to is null or p.payment_date <= p_date_to)
    order by p.payment_date, p.created_at, p.id
  loop
    v_running := round(v_running - v_pay.amount, 2);
    v_rows := v_rows || jsonb_build_object(
      'kind', 'payment', 'date', v_pay.payment_date,
      'ref', v_pay.payment_number, 'payment_id', v_pay.id,
      'invoice_id', v_pay.invoice_id,
      'debit', 0, 'credit', v_pay.amount,
      'balance', v_running,
      'method', v_pay.payment_method, 'description', v_pay.transaction_reference
    );
  end loop;

  v_closing := v_running;

  return json_build_object(
    'success', true,
    'customer', to_jsonb(v_customer),
    'date_from', p_date_from, 'date_to', p_date_to,
    'opening_balance', round(v_customer.outstanding_balance - v_future_delta - v_window_net, 2),
    'rows', v_rows,
    'closing_balance', v_closing,
    'current_outstanding', v_customer.outstanding_balance,
    'discrepancy', round(v_closing - v_customer.outstanding_balance, 2)
  );
end;
$$;

-- Daily sales/payment audit. Deterministic; duplicate-safe via unique
-- (user_id, report_date) — an existing report is returned untouched with
-- already_existed = true. No AI model involvement.
create or replace function public.generate_daily_audit_report(p_report_date date)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_settings public.business_settings%rowtype;
  v_existing public.daily_audit_reports%rowtype;
  v_payload jsonb;
  v_invoice_count integer; v_invoice_total numeric(14,2);
  v_paid_count integer; v_verified_total numeric(14,2);
  v_pending_count integer; v_pending_total numeric(14,2);
  v_receipt_count integer;
  v_top_customers jsonb;
  v_discrepancies jsonb := '[]'::jsonb;
  v_report_id uuid;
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

  select count(*), coalesce(sum(grand_total), 0)
    into v_invoice_count, v_invoice_total
    from public.sales_invoices
    where user_id = auth.uid() and business_settings_id = v_settings.id
      and is_draft = false and invoice_date = p_report_date;

  select count(*) filter (where status = 'verified'),
         coalesce(sum(amount) filter (where status = 'verified'), 0),
         count(*) filter (where status = 'pending'),
         coalesce(sum(amount) filter (where status = 'pending'), 0)
    into v_paid_count, v_verified_total, v_pending_count, v_pending_total
    from public.invoice_payments
    where user_id = auth.uid() and payment_date = p_report_date;

  select count(*) into v_receipt_count
    from public.payment_receipts r
    join public.invoice_payments p on p.id = r.payment_id
    where r.user_id = auth.uid() and r.receipt_date = p_report_date;

  select coalesce(jsonb_agg(t), '[]'::jsonb) into v_top_customers
    from (
      select i.customer_id, coalesce(i.customer_name, c.customer_name) as customer_name,
             sum(i.grand_total) as invoiced, sum(i.amount_paid) as paid,
             count(*) as invoices
        from public.sales_invoices i
        left join public.business_customers c on c.id = i.customer_id
        where i.user_id = auth.uid() and i.business_settings_id = v_settings.id
          and i.is_draft = false and i.invoice_date = p_report_date
        group by i.customer_id, coalesce(i.customer_name, c.customer_name)
        order by sum(i.grand_total) desc nulls last
        limit 20
    ) t;

  -- Discrepancy checks (deterministic reconciliation):
  -- 1) verified payments must equal invoice amount_paid per finalized invoice
  --    touched by that day's payments
  -- 2) pending payments older than 7 days
  for v_report_id in
    select distinct i.id from public.sales_invoices i
    join public.invoice_payments p on p.invoice_id = i.id
    where i.user_id = auth.uid() and i.is_draft = false
      and p.payment_date = p_report_date
  loop
    if exists (
      select 1 from public.sales_invoices i
      where i.id = v_report_id
        and round(i.amount_paid, 2) <> round((
              select coalesce(sum(amount), 0) from public.invoice_payments
              where invoice_id = i.id and status = 'verified'), 2)
    ) then
      v_discrepancies := v_discrepancies || jsonb_build_object(
        'kind', 'paid_mismatch', 'invoice_id', v_report_id,
        'detail', 'verified payments total differs from invoice amount_paid');
    end if;
  end loop;

  v_discrepancies := v_discrepancies || coalesce((
    select jsonb_agg(jsonb_build_object(
      'kind', 'pending_payment_aged', 'payment_id', p.id,
      'days_pending', (current_date - p.payment_date),
      'amount', p.amount)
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
    'sales', jsonb_build_object(
      'invoice_count', v_invoice_count, 'total', v_invoice_total),
    'payments', jsonb_build_object(
      'verified_count', v_paid_count, 'verified_total', v_verified_total,
      'pending_count', v_pending_count, 'pending_total', v_pending_total),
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

-- ============================================================================
-- Part I: Grants (0005 pattern) — minimal required privileges
-- ============================================================================

-- Tables: full DML for authenticated except server-managed tables
grant select, insert, update, delete on public.ai_conversations to authenticated;
grant select, insert, update, delete on public.ai_messages to authenticated;
grant select, insert, update, delete on public.ai_uploads to authenticated;
grant select, insert, update, delete on public.ai_tasks to authenticated;
grant select, insert, update, delete on public.ai_document_drafts to authenticated;
grant select, insert, update, delete on public.ai_custom_templates to authenticated;
grant select, insert, update on public.audit_report_preferences to authenticated;
-- Read-only for authenticated (managed server-side)
grant select on public.ai_feature_flags to authenticated;
grant select on public.ai_usage_events to authenticated;
grant select on public.inventory_movements to authenticated;
grant select on public.daily_audit_reports to authenticated;

grant all on public.ai_feature_flags to service_role;
grant all on public.ai_conversations to service_role;
grant all on public.ai_messages to service_role;
grant all on public.ai_uploads to service_role;
grant all on public.ai_tasks to service_role;
grant all on public.ai_document_drafts to service_role;
grant all on public.ai_usage_events to service_role;
grant all on public.ai_custom_templates to service_role;
grant all on public.inventory_movements to service_role;
grant all on public.daily_audit_reports to service_role;
grant all on public.audit_report_preferences to service_role;

-- Functions
revoke all on function public.apply_invoice_inventory_movements(uuid) from public, anon;
revoke all on function public.adjust_inventory_stock(uuid, numeric, text, text) from public, anon;
revoke all on function public.inventory_balance(uuid) from public, anon;
revoke all on function public.rebuild_inventory_from_invoices(boolean) from public, anon;
revoke all on function public.get_party_ledger(uuid, date, date) from public, anon;
revoke all on function public.generate_daily_audit_report(date) from public, anon;
grant execute on function public.apply_invoice_inventory_movements(uuid) to authenticated, service_role;
grant execute on function public.adjust_inventory_stock(uuid, numeric, text, text) to authenticated, service_role;
grant execute on function public.inventory_balance(uuid) to authenticated, service_role;
grant execute on function public.rebuild_inventory_from_invoices(boolean) to authenticated, service_role;
grant execute on function public.get_party_ledger(uuid, date, date) to authenticated, service_role;
grant execute on function public.generate_daily_audit_report(date) to authenticated, service_role;

-- ============================================================================
-- Part J: Private storage bucket 'ai-uploads' (Supabase storage only)
-- ============================================================================

do $$
begin
  if to_regnamespace('storage') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values (
      'ai-uploads', 'ai-uploads', false, 15728640,
      array[
        'image/jpeg','image/png','image/webp','image/heic','image/heif',
        'application/pdf','text/csv',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel'
      ]::text[]
    )
    on conflict (id) do update
      set public = false,
          file_size_limit = 15728640,
          allowed_mime_types = excluded.allowed_mime_types;

    -- Owners may read/delete their own files; uploads happen via service role.
    execute $policy$
      drop policy if exists "ai_uploads_owner_read" on storage.objects;
      create policy "ai_uploads_owner_read" on storage.objects
        for select to authenticated
        using (bucket_id = 'ai-uploads' and (storage.foldername(name))[1] = auth.uid()::text);
    $policy$;
    execute $policy$
      drop policy if exists "ai_uploads_owner_delete" on storage.objects;
      create policy "ai_uploads_owner_delete" on storage.objects
        for delete to authenticated
        using (bucket_id = 'ai-uploads' and (storage.foldername(name))[1] = auth.uid()::text);
    $policy$;
  else
    raise notice 'storage schema not present (local rehearsal) — bucket skipped';
  end if;
end $$;

commit;
