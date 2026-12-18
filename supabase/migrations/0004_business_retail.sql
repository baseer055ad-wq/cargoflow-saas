-- CargoFlow Business & Retail Module
-- Run after 0001_init.sql, 0002_security_hardening.sql, 0003_parties_products.sql
-- Provides schema for sales invoices, customers, products, payments, and business settings.

-- ============================================================================
-- Business Settings (per user/business)
-- ============================================================================

create table if not exists public.business_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Business information
  business_name text not null,
  company_logo_path text,
  business_address text,
  phone text,
  email text,
  website text,
  tax_registration_number text,
  business_registration_number text,
  authorised_signatory_name text,
  authorised_signatory_title text,
  company_stamp_path text,
  -- Default currency
  default_currency text not null default 'PKR',
  -- Invoice numbering
  invoice_prefix text not null default 'INV',
  invoice_counter integer not null default 1,
  invoice_number_format text not null default '{prefix}-{counter:05d}',
  -- Settings
  tax_enabled boolean not null default true,
  default_tax_percentage numeric(5,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id)
);

comment on table public.business_settings is 'Per-business configuration for invoice generation, branding, and numbering';

-- ============================================================================
-- Business Payment Accounts (separate from CargoFlow subscription accounts)
-- ============================================================================

create table if not exists public.business_payment_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  method text not null check (method in ('bank_transfer', 'easypaisa', 'tron')),
  label text not null,
  -- Bank transfer fields
  account_title text,
  account_number text,
  bank_name text,
  iban text,
  swift text,
  bank_address text,
  -- Easypaisa fields
  easypaisa_account_holder text,
  easypaisa_mobile_number text,
  -- TRON fields
  tron_wallet_address text,
  -- Common
  currencies text[] not null default '{}',
  instructions text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.business_payment_accounts is 'Business-owned receiving accounts for customer payments (separate from CargoFlow subscription payments)';

-- ============================================================================
-- Business Customers (extends party directory for retail)
-- ============================================================================

create table if not exists public.business_customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  -- Customer info
  customer_name text not null,
  company_name text,
  address text,
  city text,
  country text,
  phone text,
  email text,
  customer_reference text,
  tax_registration text,
  notes text,
  -- Payment tracking
  outstanding_balance numeric(14,2) not null default 0,
  -- Favorites and recency
  is_favorite boolean not null default false,
  last_used_at timestamptz,
  -- Sync with party directory
  party_id uuid references public.parties(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists business_customers_user_idx on public.business_customers(user_id);
create index if not exists business_customers_business_idx on public.business_customers(business_settings_id);
create index if not exists business_customers_name_idx on public.business_customers(customer_name);

comment on table public.business_customers is 'Customer directory for retail invoices (distinct from import/export parties)';

-- ============================================================================
-- Business Products (extends product library for retail)
-- ============================================================================

create table if not exists public.business_products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  -- Product info
  product_name text not null,
  description text,
  sku text,
  barcode text,
  unit text not null default 'PCS',
  -- Pricing
  unit_price numeric(14,4) not null default 0,
  currency text not null default 'PKR',
  -- Tax
  tax_percentage numeric(5,2) not null default 0,
  -- Inventory-ish
  is_active boolean not null default true,
  is_favorite boolean not null default false,
  last_used_at timestamptz,
  -- Sync with product library
  product_id uuid references public.products(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists business_products_user_idx on public.business_products(user_id);
create index if not exists business_products_business_idx on public.business_products(business_settings_id);
create index if not exists business_products_name_idx on public.business_products(product_name);
create index if not exists business_products_sku_idx on public.business_products(sku);
create index if not exists business_products_barcode_idx on public.business_products(barcode);

comment on table public.business_products is 'Product directory for retail invoices (distinct from import/export products)';

-- ============================================================================
-- Sales Invoices
-- ============================================================================

create table if not exists public.sales_invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  -- Invoice identification
  invoice_number text not null,
  invoice_date date not null default current_date,
  due_date date,
  purchase_order_ref text,
  -- Currency
  currency text not null default 'PKR',
  exchange_rate numeric(14,6) not null default 1, -- rate at time of invoice
  -- Customer
  customer_id uuid references public.business_customers(id) on delete set null,
  customer_name text not null,
  customer_company_name text,
  customer_address text,
  customer_phone text,
  customer_email text,
  customer_reference text,
  -- Payment
  payment_terms text,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'partial', 'paid', 'overdue')),
  -- Totals (stored for reporting)
  subtotal numeric(14,2) not null default 0,
  discount_type text check (discount_type in ('percentage', 'fixed', 'none')) default 'none',
  discount_value numeric(14,2) not null default 0,
  total_discount numeric(14,2) not null default 0,
  total_tax numeric(14,2) not null default 0,
  delivery_charges numeric(14,2) not null default 0,
  additional_charges numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  amount_paid numeric(14,2) not null default 0,
  remaining_balance numeric(14,2) not null default 0,
  previous_balance numeric(14,2) not null default 0,
  -- Template
  template_id text not null default 'standard',
  -- Notes
  terms_conditions text,
  notes text,
  -- Revision tracking
  revision integer not null default 1,
  parent_invoice_id uuid references public.sales_invoices(id) on delete set null,
  -- Status
  is_draft boolean not null default false,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_settings_id, invoice_number)
);

create index if not exists sales_invoices_user_idx on public.sales_invoices(user_id);
create index if not exists sales_invoices_business_idx on public.sales_invoices(business_settings_id);
create index if not exists sales_invoices_customer_idx on public.sales_invoices(customer_id);
create index if not exists sales_invoices_date_idx on public.sales_invoices(invoice_date);
create index if not exists sales_invoices_status_idx on public.sales_invoices(payment_status);
create index if not exists sales_invoices_number_idx on public.sales_invoices(invoice_number);

comment on table public.sales_invoices is 'Professional sales invoices for retail businesses';

-- ============================================================================
-- Sales Invoice Line Items
-- ============================================================================

create table if not exists public.sales_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.sales_invoices(id) on delete cascade,
  line_number integer not null,
  -- Product reference
  product_id uuid references public.business_products(id) on delete set null,
  product_name text not null,
  description text,
  sku text,
  barcode text,
  -- Quantities and pricing
  quantity numeric(14,4) not null default 1,
  unit text not null default 'PCS',
  unit_price numeric(14,4) not null default 0,
  -- Discounts
  discount_type text check (discount_type in ('percentage', 'fixed', 'none')) default 'none',
  discount_percentage numeric(5,2) not null default 0,
  discount_fixed numeric(14,2) not null default 0,
  line_discount numeric(14,2) not null default 0,
  -- Tax
  tax_percentage numeric(5,2) not null default 0,
  line_tax numeric(14,2) not null default 0,
  -- Total
  line_total numeric(14,2) not null default 0,
  -- Snapshot of product at time of invoice (for historical accuracy)
  product_snapshot jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists sales_invoice_lines_invoice_idx on public.sales_invoice_lines(invoice_id);

comment on table public.sales_invoice_lines is 'Line items for sales invoices with full calculation snapshot';

-- ============================================================================
-- Invoice Payments (customer payments received against invoices)
-- ============================================================================

create table if not exists public.invoice_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  invoice_id uuid not null references public.sales_invoices(id) on delete cascade,
  -- Payment details
  payment_number text not null,
  payment_date date not null default current_date,
  amount numeric(14,2) not null,
  payment_method text not null check (payment_method in ('bank_transfer', 'easypaisa', 'tron', 'cash', 'other')),
  transaction_reference text,
  -- TRON specific
  tron_tx_id text,
  tron_amount_trx numeric(20,8),
  tron_exchange_rate numeric(14,6),
  tron_exchange_rate_timestamp timestamptz,
  -- Proof
  proof_path text,
  proof_uploaded_at timestamptz,
  -- Status
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  admin_note text,
  -- Customer balance tracking
  customer_balance_before numeric(14,2),
  customer_balance_after numeric(14,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_settings_id, payment_number)
);

create index if not exists invoice_payments_user_idx on public.invoice_payments(user_id);
create index if not exists invoice_payments_invoice_idx on public.invoice_payments(invoice_id);
create index if not exists invoice_payments_date_idx on public.invoice_payments(payment_date);
create index if not exists invoice_payments_tron_txid_idx on public.invoice_payments(tron_tx_id);
create index if not exists invoice_payments_status_idx on public.invoice_payments(status);

comment on table public.invoice_payments is 'Customer payments received against sales invoices (separate from CargoFlow subscription payments)';

-- ============================================================================
-- Payment Receipts
-- ============================================================================

create table if not exists public.payment_receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  invoice_id uuid not null references public.sales_invoices(id) on delete cascade,
  payment_id uuid not null references public.invoice_payments(id) on delete cascade,
  receipt_number text not null,
  receipt_date date not null default current_date,
  customer_name text not null,
  amount_received numeric(14,2) not null,
  payment_method text not null,
  transaction_reference text,
  remaining_balance numeric(14,2) not null,
  authorised_signatory text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_settings_id, receipt_number)
);

create index if not exists payment_receipts_user_idx on public.payment_receipts(user_id);
create index if not exists payment_receipts_invoice_idx on public.payment_receipts(invoice_id);
create index if not exists payment_receipts_payment_idx on public.payment_receipts(payment_id);

comment on table public.payment_receipts is 'Professional payment receipts for customer payments';

-- ============================================================================
-- TRON Payment Quotes (for subscription payments)
-- ============================================================================

create table if not exists public.tron_payment_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Subscription payment reference
  subscription_payment_id uuid references public.payments(id) on delete set null,
  -- Quote details
  amount_usd numeric(14,2) not null,
  amount_trx numeric(20,8) not null,
  exchange_rate numeric(14,6) not null,
  exchange_rate_source text not null,
  exchange_rate_timestamp timestamptz not null,
  receiving_address text not null,
  expires_at timestamptz not null,
  -- Status
  status text not null default 'pending' check (status in ('pending', 'paid', 'expired', 'cancelled')),
  -- Verification
  tx_id text,
  verified_at timestamptz,
  verified_by uuid references auth.users(id) on delete set null,
  verification_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tron_quotes_user_idx on public.tron_payment_quotes(user_id);
create index if not exists tron_quotes_payment_idx on public.tron_payment_quotes(subscription_payment_id);
create index if not exists tron_quotes_txid_idx on public.tron_payment_quotes(tx_id);
create index if not exists tron_quotes_status_idx on public.tron_payment_quotes(status);

comment on table public.tron_payment_quotes is 'TRX payment quotes for CargoFlow subscription payments with exchange rate snapshots';

-- ============================================================================
-- TRON Wallet Configuration (admin-controlled)
-- ============================================================================

create table if not exists public.tron_wallet_config (
  id uuid primary key default gen_random_uuid(),
  network text not null default 'TRON Mainnet',
  cryptocurrency text not null default 'TRX',
  wallet_address text not null,
  is_active boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- Insert default TRON wallet
insert into public.tron_wallet_config (wallet_address, is_active)
values ('TPATBA8QEh6pU7NfspxaQDujv9Z4NRyWMt', true)
on conflict do nothing;

comment on table public.tron_wallet_config is 'Admin-controlled TRON receiving wallet for subscription payments';

-- ============================================================================
-- TRON Wallet Audit Log
-- ============================================================================

create table if not exists public.tron_wallet_audit_log (
  id bigserial primary key,
  wallet_config_id uuid not null references public.tron_wallet_config(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('created', 'updated', 'deactivated', 'reactivated')),
  old_address text,
  new_address text,
  created_at timestamptz not null default now()
);

comment on table public.tron_wallet_audit_log is 'Audit trail for TRON wallet configuration changes';

-- ============================================================================
-- Row Level Security
-- ============================================================================

-- Business Settings
alter table public.business_settings enable row level security;

create policy business_settings_owner_select on public.business_settings
  for select using (auth.uid() = user_id);

create policy business_settings_owner_insert on public.business_settings
  for insert with check (auth.uid() = user_id);

create policy business_settings_owner_update on public.business_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy business_settings_owner_delete on public.business_settings
  for delete using (auth.uid() = user_id);

-- Business Payment Accounts
alter table public.business_payment_accounts enable row level security;

create policy business_payment_accounts_owner_select on public.business_payment_accounts
  for select using (auth.uid() = user_id);

create policy business_payment_accounts_owner_insert on public.business_payment_accounts
  for insert with check (auth.uid() = user_id);

create policy business_payment_accounts_owner_update on public.business_payment_accounts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy business_payment_accounts_owner_delete on public.business_payment_accounts
  for delete using (auth.uid() = user_id);

-- Business Customers
alter table public.business_customers enable row level security;

create policy business_customers_owner_select on public.business_customers
  for select using (auth.uid() = user_id);

create policy business_customers_owner_insert on public.business_customers
  for insert with check (auth.uid() = user_id);

create policy business_customers_owner_update on public.business_customers
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy business_customers_owner_delete on public.business_customers
  for delete using (auth.uid() = user_id);

-- Business Products
alter table public.business_products enable row level security;

create policy business_products_owner_select on public.business_products
  for select using (auth.uid() = user_id);

create policy business_products_owner_insert on public.business_products
  for insert with check (auth.uid() = user_id);

create policy business_products_owner_update on public.business_products
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy business_products_owner_delete on public.business_products
  for delete using (auth.uid() = user_id);

-- Sales Invoices
alter table public.sales_invoices enable row level security;

create policy sales_invoices_owner_select on public.sales_invoices
  for select using (auth.uid() = user_id);

create policy sales_invoices_owner_insert on public.sales_invoices
  for insert with check (auth.uid() = user_id);

create policy sales_invoices_owner_update on public.sales_invoices
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy sales_invoices_owner_delete on public.sales_invoices
  for delete using (auth.uid() = user_id);

-- Sales Invoice Lines
alter table public.sales_invoice_lines enable row level security;

create policy sales_invoice_lines_owner_select on public.sales_invoice_lines
  for select using (
    exists (
      select 1 from public.sales_invoices
      where id = sales_invoice_lines.invoice_id
      and user_id = auth.uid()
    )
  );

create policy sales_invoice_lines_owner_insert on public.sales_invoice_lines
  for insert with check (
    exists (
      select 1 from public.sales_invoices
      where id = sales_invoice_lines.invoice_id
      and user_id = auth.uid()
    )
  );

create policy sales_invoice_lines_owner_update on public.sales_invoice_lines
  for update using (
    exists (
      select 1 from public.sales_invoices
      where id = sales_invoice_lines.invoice_id
      and user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.sales_invoices
      where id = sales_invoice_lines.invoice_id
      and user_id = auth.uid()
    )
  );

create policy sales_invoice_lines_owner_delete on public.sales_invoice_lines
  for delete using (
    exists (
      select 1 from public.sales_invoices
      where id = sales_invoice_lines.invoice_id
      and user_id = auth.uid()
    )
  );

-- Invoice Payments
alter table public.invoice_payments enable row level security;

create policy invoice_payments_owner_select on public.invoice_payments
  for select using (auth.uid() = user_id);

create policy invoice_payments_owner_insert on public.invoice_payments
  for insert with check (auth.uid() = user_id);

create policy invoice_payments_owner_update on public.invoice_payments
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy invoice_payments_owner_delete on public.invoice_payments
  for delete using (auth.uid() = user_id);

-- Payment Receipts
alter table public.payment_receipts enable row level security;

create policy payment_receipts_owner_select on public.payment_receipts
  for select using (auth.uid() = user_id);

create policy payment_receipts_owner_insert on public.payment_receipts
  for insert with check (auth.uid() = user_id);

create policy payment_receipts_owner_update on public.payment_receipts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy payment_receipts_owner_delete on public.payment_receipts
  for delete using (auth.uid() = user_id);

-- TRON Payment Quotes (user sees their own, admin sees all)
alter table public.tron_payment_quotes enable row level security;

create policy tron_quotes_owner_select on public.tron_payment_quotes
  for select using (auth.uid() = user_id);

create policy tron_quotes_owner_insert on public.tron_payment_quotes
  for insert with check (auth.uid() = user_id);

create policy tron_quotes_admin_all on public.tron_payment_quotes
  for all using (public.is_admin()) with check (public.is_admin());

-- TRON Wallet Config (admin only)
alter table public.tron_wallet_config enable row level security;

create policy tron_wallet_admin_all on public.tron_wallet_config
  for all using (public.is_admin()) with check (public.is_admin());

-- TRON Wallet Audit Log (admin only)
alter table public.tron_wallet_audit_log enable row level security;

create policy tron_wallet_audit_admin_all on public.tron_wallet_audit_log
  for all using (public.is_admin()) with check (public.is_admin());

-- ============================================================================
-- Updated At Triggers
-- ============================================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger business_settings_updated
  before update on public.business_settings
  for each row execute function public.set_updated_at();

create trigger business_payment_accounts_updated
  before update on public.business_payment_accounts
  for each row execute function public.set_updated_at();

create trigger business_customers_updated
  before update on public.business_customers
  for each row execute function public.set_updated_at();

create trigger business_products_updated
  before update on public.business_products
  for each row execute function public.set_updated_at();

create trigger sales_invoices_updated
  before update on public.sales_invoices
  for each row execute function public.set_updated_at();

create trigger sales_invoice_lines_updated
  before update on public.sales_invoice_lines
  for each row execute function public.set_updated_at();

create trigger invoice_payments_updated
  before update on public.invoice_payments
  for each row execute function public.set_updated_at();

create trigger payment_receipts_updated
  before update on public.payment_receipts
  for each row execute function public.set_updated_at();

create trigger tron_payment_quotes_updated
  before update on public.tron_payment_quotes
  for each row execute function public.set_updated_at();

create trigger tron_wallet_config_updated
  before update on public.tron_wallet_config
  for each row execute function public.set_updated_at();

-- ============================================================================
-- Helper Functions
-- ============================================================================

-- Get next invoice number for a business
create or replace function public.get_next_invoice_number(p_business_settings_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  select invoice_prefix || '-' || lpad((invoice_counter + 1)::text, 5, '0')
  from public.business_settings
  where id = p_business_settings_id;
$$;

-- Increment invoice counter
create or replace function public.increment_invoice_counter(p_business_settings_id uuid)
returns void
language sql
set search_path = public
as $$
  update public.business_settings
  set invoice_counter = invoice_counter + 1
  where id = p_business_settings_id;
$$;

-- Get next payment number
create or replace function public.get_next_payment_number(p_business_settings_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  SELECT 'PAY-' || lpad(
    (COALESCE(
      MAX(NULLIF(regexp_replace(payment_number, '^PAY-', '', 'g'), '')::integer),
      0
    ) + 1)::text,
    5,
    '0'
  )
  FROM public.invoice_payments
  WHERE business_settings_id = p_business_settings_id;
$$;

-- Get next receipt number
create or replace function public.get_next_receipt_number(p_business_settings_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  SELECT 'RCT-' || lpad(
    (COALESCE(
      MAX(NULLIF(regexp_replace(receipt_number, '^RCT-', '', 'g'), '')::integer),
      0
    ) + 1)::text,
    5,
    '0'
  )
  FROM public.payment_receipts
  WHERE business_settings_id = p_business_settings_id;
$$;

-- Update invoice totals from line items
create or replace function public.recalculate_invoice_totals(p_invoice_id uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_subtotal numeric(14,2);
  v_total_discount numeric(14,2);
  v_total_tax numeric(14,2);
  v_line record;
  v_discount_type text;
  v_discount_value numeric(14,2);
  v_delivery_charges numeric(14,2);
  v_additional_charges numeric(14,2);
  v_grand_total numeric(14,2);
  v_amount_paid numeric(14,2);
  v_remaining_balance numeric(14,2);
  v_previous_balance numeric(14,2);
  v_payment_status text;
begin
  -- Get invoice header values
  select discount_type, discount_value, delivery_charges, additional_charges,
         amount_paid, previous_balance
  into v_discount_type, v_discount_value, v_delivery_charges, v_additional_charges,
       v_amount_paid, v_previous_balance
  from public.sales_invoices
  where id = p_invoice_id;

  -- Calculate line totals
  v_subtotal := 0;
  v_total_discount := 0;
  v_total_tax := 0;

  for v_line in
    select quantity, unit_price, discount_type, discount_percentage, discount_fixed,
           tax_percentage, line_discount, line_tax, line_total
    from public.sales_invoice_lines
    where invoice_id = p_invoice_id
  loop
    v_subtotal := v_subtotal + (v_line.quantity * v_line.unit_price);
    v_total_discount := v_total_discount + v_line.line_discount;
    v_total_tax := v_total_tax + v_line.line_tax;
  end loop;

  -- Apply invoice-level discount
  if v_discount_type = 'percentage' then
    v_total_discount := v_total_discount + (v_subtotal * v_discount_value / 100);
  elsif v_discount_type = 'fixed' then
    v_total_discount := v_total_discount + v_discount_value;
  end if;

  v_grand_total := v_subtotal - v_total_discount + v_total_tax + v_delivery_charges + v_additional_charges;
  v_remaining_balance := v_grand_total + v_previous_balance - v_amount_paid;

  if v_remaining_balance <= 0.005 then
    v_payment_status := 'paid';
  elsif v_amount_paid > 0 then
    v_payment_status := 'partial';
  elsif (select due_date from public.sales_invoices where id = p_invoice_id) < current_date then
    v_payment_status := 'overdue';
  else
    v_payment_status := 'unpaid';
  end if;

  update public.sales_invoices
  set subtotal = v_subtotal,
      total_discount = v_total_discount,
      total_tax = v_total_tax,
      grand_total = v_grand_total,
      remaining_balance = v_remaining_balance,
      payment_status = v_payment_status,
      updated_at = now()
  where id = p_invoice_id;
end;
$$;

-- Recalculate customer outstanding balance
create or replace function public.recalculate_customer_balance(p_customer_id uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_balance numeric(14,2);
begin
  select coalesce(sum(remaining_balance), 0)
  into v_balance
  from public.sales_invoices
  where customer_id = p_customer_id
    and is_archived = false;

  update public.business_customers
  set outstanding_balance = v_balance,
      updated_at = now()
  where id = p_customer_id;
end;
$$;

-- Verify TRON transaction (placeholder - requires external API)
create or replace function public.verify_tron_transaction(
  p_tx_id text,
  p_receiving_address text,
  p_expected_amount_trx numeric,
  p_expected_asset text default 'TRX'
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_result jsonb;
begin
  -- This is a placeholder. In production, integrate with a TRON blockchain API
  -- such as Trongrid, Tronscan, or a dedicated node.
  -- The function should verify:
  -- 1. Transaction exists on TRON mainnet
  -- 2. Receiving address matches
  -- 3. Asset is TRX (not TRC20 USDT or other tokens)
  -- 4. Amount matches (with small tolerance for fees)
  -- 5. Sufficient confirmations
  -- 6. TXID not already used

  -- Check for duplicate TXID in invoice payments
  if exists (
    select 1 from public.invoice_payments
    where tron_tx_id = p_tx_id
  ) then
    return jsonb_build_object(
      'verified', false,
      'error', 'TXID already used for another payment',
      'duplicate', true
    );
  end if;

  -- Check for duplicate TXID in subscription quotes
  if exists (
    select 1 from public.tron_payment_quotes
    where tx_id = p_tx_id
  ) then
    return jsonb_build_object(
      'verified', false,
      'error', 'TXID already used for a subscription payment',
      'duplicate', true
    );
  end if;

  -- TODO: Implement actual blockchain verification
  -- For now, return a structured response indicating manual verification needed
  return jsonb_build_object(
    'verified', false,
    'requires_manual_verification', true,
    'message', 'Automatic TRON verification not yet implemented. Admin must verify manually.',
    'checks', jsonb_build_object(
      'tx_id', p_tx_id,
      'receiving_address', p_receiving_address,
      'expected_amount_trx', p_expected_amount_trx,
      'expected_asset', p_expected_asset
    )
  );
end;
$$;

comment on function public.verify_tron_transaction(text, text, numeric, text) is 'Verify TRON transaction - placeholder requiring blockchain API integration';

-- ============================================================================
-- Currency Rate Snapshots (for historical invoice rate locking)
-- ============================================================================

create table if not exists public.currency_rate_snapshots (
  id uuid primary key default gen_random_uuid(),
  base_currency text not null default 'USD',
  rate_date date not null,
  rates jsonb not null,
  source text not null default 'api',
  created_at timestamptz not null default now(),
  unique (base_currency, rate_date)
);

create index if not exists currency_snapshots_date_idx on public.currency_rate_snapshots(rate_date);
create index if not exists currency_snapshots_base_idx on public.currency_rate_snapshots(base_currency);

alter table public.currency_rate_snapshots enable row level security;

create policy currency_snapshots_authenticated_select on public.currency_rate_snapshots
  for select using (auth.role() = 'authenticated');

create policy currency_snapshots_admin_all on public.currency_rate_snapshots
  for all using (public.is_admin()) with check (public.is_admin());

comment on table public.currency_rate_snapshots is 'Historical exchange rate snapshots for invoice currency locking';