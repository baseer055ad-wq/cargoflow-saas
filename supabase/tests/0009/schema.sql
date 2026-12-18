-- Isolated local PostgreSQL test schema mirroring the Supabase staging schema
-- needed by Migration 0009. Synthetic data only. No staging/production access.

-- Roles (mirror Supabase PostgREST roles)
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $$;

grant usage on schema public to anon, authenticated, service_role;

-- auth schema shim (Supabase auth.uid semantics)
create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb default '{}'::jsonb
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid;
$$;
grant execute on function auth.uid() to public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 0001: profiles, payments, subscriptions, helpers
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  company_name text,
  phone text,
  country_code text not null default 'US',
  billing_address text,
  billing_country_verified boolean not null default false,
  role text not null default 'customer' check (role in ('customer', 'admin', 'owner')),
  suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('owner', 'admin') and suspended = false
  );
$$;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'owner' and suspended = false
  );
$$;

create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id or public.is_admin());

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null check (plan in ('monthly', 'yearly')),
  country_code text not null,
  currency text not null,
  amount numeric(12,2) not null check (amount > 0),
  payment_method text not null check (payment_method in ('easypaisa', 'mcb', 'international')),
  sender_name text,
  transaction_id text,
  payment_date date,
  receipt_path text,
  status text not null default 'draft'
    check (status in ('draft', 'pending', 'approved', 'rejected', 'info_requested')),
  admin_note text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.payments enable row level security;
create policy "payments_select_own" on public.payments
  for select using (auth.uid() = user_id or public.is_admin());

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null check (plan in ('monthly', 'yearly')),
  status text not null default 'active'
    check (status in ('active', 'expired', 'suspended', 'revoked', 'superseded')),
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  price_amount numeric(12,2) not null default 0,
  currency text not null default 'USD',
  country_code text not null default 'ZZ',
  source text not null default 'payment'
    check (source in ('payment', 'manual', 'complimentary')),
  payment_id uuid references public.payments(id) on delete set null,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at > starts_at)
);
create unique index if not exists subscriptions_one_active_idx
  on public.subscriptions (user_id) where status = 'active';
alter table public.subscriptions enable row level security;
create policy "subscriptions_select_own" on public.subscriptions
  for select using (auth.uid() = user_id or public.is_admin());

create or replace function public.has_active_subscription()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.subscriptions
    where user_id = auth.uid() and status = 'active' and expires_at > now()
  );
$$;

-- ---------------------------------------------------------------------------
-- 0003/0004: minimal parties/products referenced by FKs + business tables
-- ---------------------------------------------------------------------------
create table if not exists public.parties (
  id uuid primary key default gen_random_uuid()
);
create table if not exists public.products (
  id uuid primary key default gen_random_uuid()
);

create table if not exists public.business_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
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
  default_currency text not null default 'PKR',
  invoice_prefix text not null default 'INV',
  invoice_counter integer not null default 1,
  invoice_number_format text not null default '{prefix}-{counter:05d}',
  tax_enabled boolean not null default true,
  default_tax_percentage numeric(5,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id)
);

create table if not exists public.business_payment_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  method text not null check (method in ('bank_transfer', 'easypaisa', 'tron')),
  label text not null,
  account_title text,
  account_number text,
  bank_name text,
  iban text,
  swift text,
  bank_address text,
  easypaisa_account_holder text,
  easypaisa_mobile_number text,
  tron_wallet_address text,
  currencies text[] not null default '{}',
  instructions text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.business_customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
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
  outstanding_balance numeric(14,2) not null default 0,
  is_favorite boolean not null default false,
  last_used_at timestamptz,
  party_id uuid references public.parties(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.business_products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  product_name text not null,
  description text,
  sku text,
  barcode text,
  unit text not null default 'PCS',
  unit_price numeric(14,4) not null default 0,
  currency text not null default 'PKR',
  tax_percentage numeric(5,2) not null default 0,
  is_active boolean not null default true,
  is_favorite boolean not null default false,
  last_used_at timestamptz,
  product_id uuid references public.products(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sales_invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  invoice_number text not null,
  invoice_date date not null default current_date,
  due_date date,
  purchase_order_ref text,
  currency text not null default 'PKR',
  exchange_rate numeric(14,6) not null default 1,
  customer_id uuid references public.business_customers(id) on delete set null,
  customer_name text not null,
  customer_company_name text,
  customer_address text,
  customer_phone text,
  customer_email text,
  customer_reference text,
  payment_terms text,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'partial', 'paid', 'overdue')),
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
  template_id text not null default 'standard',
  terms_conditions text,
  notes text,
  revision integer not null default 1,
  parent_invoice_id uuid references public.sales_invoices(id) on delete set null,
  is_draft boolean not null default false,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_settings_id, invoice_number)
);

create table if not exists public.sales_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.sales_invoices(id) on delete cascade,
  line_number integer not null,
  product_id uuid references public.business_products(id) on delete set null,
  product_name text not null,
  description text,
  sku text,
  barcode text,
  quantity numeric(14,4) not null default 1,
  unit text not null default 'PCS',
  unit_price numeric(14,4) not null default 0,
  discount_type text check (discount_type in ('percentage', 'fixed', 'none')) default 'none',
  discount_percentage numeric(5,2) not null default 0,
  discount_fixed numeric(14,2) not null default 0,
  line_discount numeric(14,2) not null default 0,
  tax_percentage numeric(5,2) not null default 0,
  line_tax numeric(14,2) not null default 0,
  line_total numeric(14,2) not null default 0,
  product_snapshot jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.invoice_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_settings_id uuid not null references public.business_settings(id) on delete cascade,
  invoice_id uuid not null references public.sales_invoices(id) on delete cascade,
  payment_number text not null,
  payment_date date not null default current_date,
  amount numeric(14,2) not null,
  payment_method text not null check (payment_method in ('bank_transfer', 'easypaisa', 'tron', 'cash', 'other')),
  transaction_reference text,
  tron_tx_id text,
  tron_amount_trx numeric(20,8),
  tron_exchange_rate numeric(14,6),
  tron_exchange_rate_timestamp timestamptz,
  proof_path text,
  proof_uploaded_at timestamptz,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  admin_note text,
  customer_balance_before numeric(14,2),
  customer_balance_after numeric(14,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_settings_id, payment_number)
);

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

-- RLS (mirroring 0004)
alter table public.business_settings enable row level security;
create policy business_settings_owner_select on public.business_settings for select using (auth.uid() = user_id);
create policy business_settings_owner_insert on public.business_settings for insert with check (auth.uid() = user_id);
create policy business_settings_owner_update on public.business_settings for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy business_settings_owner_delete on public.business_settings for delete using (auth.uid() = user_id);

alter table public.business_payment_accounts enable row level security;
create policy business_payment_accounts_owner_select on public.business_payment_accounts for select using (auth.uid() = user_id);
create policy business_payment_accounts_owner_insert on public.business_payment_accounts for insert with check (auth.uid() = user_id);
create policy business_payment_accounts_owner_update on public.business_payment_accounts for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy business_payment_accounts_owner_delete on public.business_payment_accounts for delete using (auth.uid() = user_id);

alter table public.business_customers enable row level security;
create policy business_customers_owner_select on public.business_customers for select using (auth.uid() = user_id);
create policy business_customers_owner_insert on public.business_customers for insert with check (auth.uid() = user_id);
create policy business_customers_owner_update on public.business_customers for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy business_customers_owner_delete on public.business_customers for delete using (auth.uid() = user_id);

alter table public.business_products enable row level security;
create policy business_products_owner_select on public.business_products for select using (auth.uid() = user_id);
create policy business_products_owner_insert on public.business_products for insert with check (auth.uid() = user_id);
create policy business_products_owner_update on public.business_products for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy business_products_owner_delete on public.business_products for delete using (auth.uid() = user_id);

alter table public.sales_invoices enable row level security;
create policy sales_invoices_owner_select on public.sales_invoices for select using (auth.uid() = user_id);
create policy sales_invoices_owner_insert on public.sales_invoices for insert with check (auth.uid() = user_id);
create policy sales_invoices_owner_update on public.sales_invoices for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy sales_invoices_owner_delete on public.sales_invoices for delete using (auth.uid() = user_id);

alter table public.sales_invoice_lines enable row level security;
create policy sales_invoice_lines_owner_select on public.sales_invoice_lines for select using (
  exists (select 1 from public.sales_invoices where id = sales_invoice_lines.invoice_id and user_id = auth.uid())
);
create policy sales_invoice_lines_owner_insert on public.sales_invoice_lines for insert with check (
  exists (select 1 from public.sales_invoices where id = sales_invoice_lines.invoice_id and user_id = auth.uid())
);
create policy sales_invoice_lines_owner_update on public.sales_invoice_lines for update using (
  exists (select 1 from public.sales_invoices where id = sales_invoice_lines.invoice_id and user_id = auth.uid())
) with check (
  exists (select 1 from public.sales_invoices where id = sales_invoice_lines.invoice_id and user_id = auth.uid())
);
create policy sales_invoice_lines_owner_delete on public.sales_invoice_lines for delete using (
  exists (select 1 from public.sales_invoices where id = sales_invoice_lines.invoice_id and user_id = auth.uid())
);

alter table public.invoice_payments enable row level security;
create policy invoice_payments_owner_select on public.invoice_payments for select using (auth.uid() = user_id);
create policy invoice_payments_owner_insert on public.invoice_payments for insert with check (auth.uid() = user_id);
create policy invoice_payments_owner_update on public.invoice_payments for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy invoice_payments_owner_delete on public.invoice_payments for delete using (auth.uid() = user_id);

alter table public.payment_receipts enable row level security;
create policy payment_receipts_owner_select on public.payment_receipts for select using (auth.uid() = user_id);
create policy payment_receipts_owner_insert on public.payment_receipts for insert with check (auth.uid() = user_id);
create policy payment_receipts_owner_update on public.payment_receipts for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy payment_receipts_owner_delete on public.payment_receipts for delete using (auth.uid() = user_id);

-- updated_at triggers (mirroring 0004)
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger business_settings_updated before update on public.business_settings
  for each row execute function public.set_updated_at();
create trigger business_payment_accounts_updated before update on public.business_payment_accounts
  for each row execute function public.set_updated_at();
create trigger business_customers_updated before update on public.business_customers
  for each row execute function public.set_updated_at();
create trigger business_products_updated before update on public.business_products
  for each row execute function public.set_updated_at();
create trigger sales_invoices_updated before update on public.sales_invoices
  for each row execute function public.set_updated_at();
create trigger sales_invoice_lines_updated before update on public.sales_invoice_lines
  for each row execute function public.set_updated_at();
create trigger invoice_payments_updated before update on public.invoice_payments
  for each row execute function public.set_updated_at();
create trigger payment_receipts_updated before update on public.payment_receipts
  for each row execute function public.set_updated_at();

-- numbering helpers (mirroring 0004)
create or replace function public.get_next_invoice_number(p_business_settings_id uuid)
returns text language sql stable set search_path = public as $$
  select invoice_prefix || '-' || lpad((invoice_counter + 1)::text, 5, '0')
  from public.business_settings where id = p_business_settings_id;
$$;

create or replace function public.increment_invoice_counter(p_business_settings_id uuid)
returns void language sql set search_path = public as $$
  update public.business_settings set invoice_counter = invoice_counter + 1
  where id = p_business_settings_id;
$$;

create or replace function public.get_next_payment_number(p_business_settings_id uuid)
returns text language sql stable set search_path = public as $$
  SELECT 'PAY-' || lpad(
    (COALESCE(MAX(NULLIF(regexp_replace(payment_number, '^PAY-', '', 'g'), '')::integer), 0) + 1)::text,
    5, '0')
  FROM public.invoice_payments WHERE business_settings_id = p_business_settings_id;
$$;

create or replace function public.get_next_receipt_number(p_business_settings_id uuid)
returns text language sql stable set search_path = public as $$
  SELECT 'RCT-' || lpad(
    (COALESCE(MAX(NULLIF(regexp_replace(receipt_number, '^RCT-', '', 'g'), '')::integer), 0) + 1)::text,
    5, '0')
  FROM public.payment_receipts WHERE business_settings_id = p_business_settings_id;
$$;

-- Grants (mirroring 0006/0007 minimal surface)
revoke all on all tables in schema public from public, anon;
revoke all on all functions in schema public from public, anon;

grant select on public.profiles, public.payments, public.subscriptions to authenticated;
grant select, insert, update, delete on public.business_settings to authenticated;
grant select, insert, update, delete on public.business_payment_accounts to authenticated;
grant select, insert, update, delete on public.business_customers to authenticated;
grant select, insert, update, delete on public.business_products to authenticated;
grant select, insert, update, delete on public.sales_invoices to authenticated;
grant select, insert, update, delete on public.sales_invoice_lines to authenticated;
grant select, insert, update, delete on public.invoice_payments to authenticated;
grant select, insert, update, delete on public.payment_receipts to authenticated;
grant select, insert, update, delete on public.parties to authenticated;
grant select, insert, update, delete on public.products to authenticated;

grant all on all tables in schema public to service_role;

grant execute on function public.is_admin() to authenticated, service_role;
grant execute on function public.is_owner() to authenticated, service_role;
grant execute on function public.has_active_subscription() to authenticated, service_role;
grant execute on function public.get_next_invoice_number(uuid) to service_role;
grant execute on function public.increment_invoice_counter(uuid) to service_role;
grant execute on function public.get_next_payment_number(uuid) to authenticated, service_role;
grant execute on function public.get_next_receipt_number(uuid) to authenticated, service_role;
grant execute on function public.set_updated_at() to service_role;

-- Ensure postgres owns all objects (matches migration owner / EF role)
-- (objects were created by the connecting superuser 'postgres').
