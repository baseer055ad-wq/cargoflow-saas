-- CargoFlow SaaS foundation
-- Run this in the Supabase SQL editor for a new project.
-- It creates the schema, row-level security, subscription activation functions,
-- storage bucket and seed pricing/payment accounts.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('owner', 'admin')
      and suspended = false
  );
$$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'owner'
      and suspended = false
  );
$$;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_owner() to authenticated;

-- ---------------------------------------------------------------------------
-- Profiles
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

create unique index if not exists profiles_email_lower_idx on public.profiles (lower(email));

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id or public.is_admin());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Customers may edit their own details but must not grant themselves a role,
-- verify their own billing country, or unsuspend themselves.
create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role then
      raise exception 'Changing roles is not allowed';
    end if;
    if new.suspended is distinct from old.suspended then
      raise exception 'Changing suspension is not allowed';
    end if;
    if new.billing_country_verified is distinct from old.billing_country_verified then
      raise exception 'Changing billing verification is not allowed';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_protect_privileges on public.profiles;
create trigger profiles_protect_privileges
  before update on public.profiles
  for each row execute function public.protect_profile_privileges();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, company_name, phone, country_code)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.raw_user_meta_data->>'company_name', ''),
    coalesce(new.raw_user_meta_data->>'phone', ''),
    coalesce(new.raw_user_meta_data->>'country_code', 'US')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Country pricing (fixed regional prices, not live FX conversion)
-- ---------------------------------------------------------------------------

create table if not exists public.country_prices (
  country_code text primary key,
  country_name text not null,
  region text not null default 'Global',
  currency text not null,
  monthly_amount numeric(12,2) not null check (monthly_amount >= 0),
  yearly_amount numeric(12,2) not null check (yearly_amount >= 0),
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.country_prices enable row level security;

drop policy if exists "prices_read" on public.country_prices;
create policy "prices_read" on public.country_prices
  for select using (is_active = true or public.is_admin());

insert into public.country_prices
  (country_code, country_name, region, currency, monthly_amount, yearly_amount)
values
  ('PK', 'Pakistan', 'Pakistan', 'PKR', 3000, 30000),
  ('AE', 'United Arab Emirates', 'Middle East', 'AED', 299, 2990),
  ('SA', 'Saudi Arabia', 'Middle East', 'SAR', 299, 2990),
  ('US', 'United States', 'North America', 'USD', 79, 790),
  ('GB', 'United Kingdom', 'Europe', 'GBP', 59, 590),
  ('CN', 'China', 'Asia', 'CNY', 399, 3990),
  ('AT', 'Austria', 'Eurozone', 'EUR', 69, 690),
  ('BE', 'Belgium', 'Eurozone', 'EUR', 69, 690),
  ('HR', 'Croatia', 'Eurozone', 'EUR', 69, 690),
  ('CY', 'Cyprus', 'Eurozone', 'EUR', 69, 690),
  ('EE', 'Estonia', 'Eurozone', 'EUR', 69, 690),
  ('FI', 'Finland', 'Eurozone', 'EUR', 69, 690),
  ('FR', 'France', 'Eurozone', 'EUR', 69, 690),
  ('DE', 'Germany', 'Eurozone', 'EUR', 69, 690),
  ('GR', 'Greece', 'Eurozone', 'EUR', 69, 690),
  ('IE', 'Ireland', 'Eurozone', 'EUR', 69, 690),
  ('IT', 'Italy', 'Eurozone', 'EUR', 69, 690),
  ('LV', 'Latvia', 'Eurozone', 'EUR', 69, 690),
  ('LT', 'Lithuania', 'Eurozone', 'EUR', 69, 690),
  ('LU', 'Luxembourg', 'Eurozone', 'EUR', 69, 690),
  ('MT', 'Malta', 'Eurozone', 'EUR', 69, 690),
  ('NL', 'Netherlands', 'Eurozone', 'EUR', 69, 690),
  ('PT', 'Portugal', 'Eurozone', 'EUR', 69, 690),
  ('SK', 'Slovakia', 'Eurozone', 'EUR', 69, 690),
  ('SI', 'Slovenia', 'Eurozone', 'EUR', 69, 690),
  ('ES', 'Spain', 'Eurozone', 'EUR', 69, 690),
  ('ZZ', 'All other countries', 'Global', 'USD', 79, 790)
on conflict (country_code) do nothing;

create or replace function public.price_for_country(p_country text)
returns public.country_prices
language sql
stable
security definer
set search_path = public
as $$
  select *
  from public.country_prices
  where country_code = upper(coalesce(p_country, 'ZZ'))
    and is_active = true
  union all
  select *
  from public.country_prices
  where country_code = 'ZZ'
    and is_active = true
    and not exists (
      select 1 from public.country_prices
      where country_code = upper(coalesce(p_country, 'ZZ'))
        and is_active = true
    )
  limit 1;
$$;

grant execute on function public.price_for_country(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------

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

create unique index if not exists payments_transaction_unique_idx
  on public.payments (lower(transaction_id))
  where transaction_id is not null and length(trim(transaction_id)) > 0;

create index if not exists payments_user_idx on public.payments (user_id, created_at desc);
create index if not exists payments_status_idx on public.payments (status, created_at desc);

alter table public.payments enable row level security;

drop policy if exists "payments_select_own" on public.payments;
create policy "payments_select_own" on public.payments
  for select using (auth.uid() = user_id or public.is_admin());

-- Customers do not insert or update payment rows directly. Payment drafts are
-- created and submitted through authenticated server actions using the service role.

-- ---------------------------------------------------------------------------
-- Subscriptions
-- ---------------------------------------------------------------------------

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

create index if not exists subscriptions_user_idx
  on public.subscriptions (user_id, expires_at desc);

create unique index if not exists subscriptions_one_active_idx
  on public.subscriptions (user_id) where status = 'active';

alter table public.subscriptions enable row level security;

drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own" on public.subscriptions
  for select using (auth.uid() = user_id or public.is_admin());

-- ---------------------------------------------------------------------------
-- Payment receiving accounts
-- ---------------------------------------------------------------------------

create table if not exists public.payment_accounts (
  id uuid primary key default gen_random_uuid(),
  method text not null check (method in ('easypaisa', 'mcb', 'international')),
  label text not null,
  account_title text,
  account_number text,
  bank_name text,
  iban text,
  swift text,
  bank_address text,
  currencies text[] not null default array['PKR'],
  instructions text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

create unique index if not exists payment_accounts_method_label_idx
  on public.payment_accounts (method, label);

alter table public.payment_accounts enable row level security;

drop policy if exists "accounts_read" on public.payment_accounts;
create policy "accounts_read" on public.payment_accounts
  for select using (is_active = true or public.is_admin());

insert into public.payment_accounts
  (method, label, account_title, account_number, bank_name, currencies, instructions, sort_order)
values
  ('easypaisa', 'Easypaisa', 'Baseer Israr', '03202089445', null, array['PKR'],
   'Send the exact subscription amount. Keep the Easypaisa receipt or screenshot.', 1),
  ('mcb', 'MCB Bank', 'Baseer Israr', '1720036501005250', 'MCB Bank', array['PKR'],
   'Send the exact subscription amount by IBFT or bank transfer. Keep the transaction receipt.', 2),
  ('international', 'International bank transfer', null, null, null, array['USD', 'AED', 'SAR', 'GBP', 'EUR', 'CNY'],
   'International receiving details are being configured. Please contact support before sending money.', 3)
on conflict (method, label) do nothing;

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_logs enable row level security;

drop policy if exists "audit_admin_read" on public.audit_logs;
create policy "audit_admin_read" on public.audit_logs
  for select using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Email event log (prevents duplicate expiry reminders)
-- ---------------------------------------------------------------------------

create table if not exists public.email_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  payment_id uuid references public.payments(id) on delete set null,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  type text not null,
  recipient text,
  subject text,
  status text not null default 'sent' check (status in ('sent', 'failed', 'skipped')),
  provider_id text,
  error text,
  dedupe_key text unique,
  created_at timestamptz not null default now()
);

alter table public.email_events enable row level security;

drop policy if exists "email_events_admin_read" on public.email_events;
create policy "email_events_admin_read" on public.email_events
  for select using (public.is_admin());

-- ---------------------------------------------------------------------------
-- App settings
-- ---------------------------------------------------------------------------

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.app_settings enable row level security;

drop policy if exists "settings_admin_read" on public.app_settings;
create policy "settings_admin_read" on public.app_settings
  for select using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Private customer workspaces (existing CargoFlow JSON data)
-- ---------------------------------------------------------------------------

create table if not exists public.workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.workspaces enable row level security;

drop policy if exists "workspaces_own" on public.workspaces;
create policy "workspaces_own" on public.workspaces
  for all using (auth.uid() = user_id or public.is_admin())
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Support requests
-- ---------------------------------------------------------------------------

create table if not exists public.support_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  email text not null,
  subject text not null,
  message text not null,
  status text not null default 'open' check (status in ('open', 'in_progress', 'closed')),
  created_at timestamptz not null default now()
);

alter table public.support_requests enable row level security;

drop policy if exists "support_insert_any" on public.support_requests;
create policy "support_insert_any" on public.support_requests
  for insert with check (user_id is null or auth.uid() = user_id);

drop policy if exists "support_read_own" on public.support_requests;
create policy "support_read_own" on public.support_requests
  for select using (auth.uid() = user_id or public.is_admin());

-- ---------------------------------------------------------------------------
-- Rate limiting (server-side only)
-- ---------------------------------------------------------------------------

create table if not exists public.rate_limits (
  key text primary key,
  count integer not null default 0,
  reset_at timestamptz not null
);

alter table public.rate_limits enable row level security;

create or replace function public.check_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.rate_limits (key, count, reset_at)
  values (p_key, 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update set
    count = case when public.rate_limits.reset_at < now() then 1 else public.rate_limits.count + 1 end,
    reset_at = case when public.rate_limits.reset_at < now() then now() + make_interval(secs => p_window_seconds) else public.rate_limits.reset_at end
  returning count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Subscription activation (called by server with the service role)
-- ---------------------------------------------------------------------------

create or replace function public.approve_payment(
  p_payment_id uuid,
  p_admin_id uuid,
  p_note text default null
)
returns public.subscriptions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments;
  v_current public.subscriptions;
  v_sub public.subscriptions;
  v_start timestamptz;
  v_end timestamptz;
begin
  if not exists (
    select 1 from public.profiles
    where id = p_admin_id and role in ('owner', 'admin') and suspended = false
  ) then
    raise exception 'Not authorised';
  end if;

  select * into v_payment
  from public.payments
  where id = p_payment_id
  for update;

  if v_payment.id is null then
    raise exception 'Payment not found';
  end if;
  if v_payment.status = 'approved' then
    raise exception 'Payment already approved';
  end if;
  if v_payment.status <> 'pending' then
    raise exception 'Payment is not pending verification';
  end if;
  if v_payment.receipt_path is null or length(trim(v_payment.receipt_path)) = 0 then
    raise exception 'Payment has no receipt';
  end if;
  if v_payment.transaction_id is null or length(trim(v_payment.transaction_id)) = 0 then
    raise exception 'Payment has no transaction reference';
  end if;

  select * into v_current
  from public.subscriptions
  where user_id = v_payment.user_id and status = 'active'
  order by expires_at desc
  limit 1
  for update;

  v_start := now();
  if v_current.id is not null and v_current.expires_at > now() then
    v_start := v_current.expires_at;
    update public.subscriptions
      set status = 'superseded', updated_at = now()
      where id = v_current.id;
  elsif v_current.id is not null then
    update public.subscriptions
      set status = 'expired', updated_at = now()
      where id = v_current.id;
  end if;

  v_end := v_start + case when v_payment.plan = 'monthly' then interval '30 days' else interval '1 year' end;

  insert into public.subscriptions
    (user_id, plan, status, starts_at, expires_at, price_amount, currency, country_code,
     source, payment_id, notes, created_by)
  values
    (v_payment.user_id, v_payment.plan, 'active', v_start, v_end,
     v_payment.amount, v_payment.currency, v_payment.country_code,
     'payment', v_payment.id, p_note, p_admin_id)
  returning * into v_sub;

  update public.payments
    set status = 'approved', reviewed_by = p_admin_id, reviewed_at = now(),
        admin_note = p_note, updated_at = now()
    where id = p_payment_id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (p_admin_id, 'payment.approved', 'payment', p_payment_id::text,
    jsonb_build_object('subscription_id', v_sub.id, 'user_id', v_payment.user_id,
      'plan', v_payment.plan, 'amount', v_payment.amount, 'currency', v_payment.currency,
      'note', p_note));

  return v_sub;
end;
$$;

revoke all on function public.approve_payment(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.approve_payment(uuid, uuid, text) to service_role;

create or replace function public.expire_subscriptions()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.subscriptions
    set status = 'expired', updated_at = now()
    where status = 'active' and expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.expire_subscriptions() from public, anon, authenticated;
grant execute on function public.expire_subscriptions() to service_role;

-- Admin: grant complimentary/manual access. Extends from an existing active
-- subscription so the customer does not lose remaining days.
create or replace function public.admin_grant_subscription(
  p_user_id uuid,
  p_admin_id uuid,
  p_plan text,
  p_note text default null
)
returns public.subscriptions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current public.subscriptions;
  v_sub public.subscriptions;
  v_start timestamptz;
  v_end timestamptz;
begin
  if not exists (
    select 1 from public.profiles
    where id = p_admin_id and role in ('owner', 'admin') and suspended = false
  ) then
    raise exception 'Not authorised';
  end if;
  if p_plan not in ('monthly', 'yearly') then
    raise exception 'Invalid plan';
  end if;

  select * into v_current
  from public.subscriptions
  where user_id = p_user_id and status = 'active'
  order by expires_at desc limit 1
  for update;

  v_start := now();
  if v_current.id is not null and v_current.expires_at > now() then
    v_start := v_current.expires_at;
    update public.subscriptions set status = 'superseded', updated_at = now()
      where id = v_current.id;
  elsif v_current.id is not null then
    update public.subscriptions set status = 'expired', updated_at = now()
      where id = v_current.id;
  end if;

  v_end := v_start + case when p_plan = 'monthly' then interval '30 days' else interval '1 year' end;

  insert into public.subscriptions
    (user_id, plan, status, starts_at, expires_at, price_amount, currency, country_code,
     source, notes, created_by)
  values
    (p_user_id, p_plan, 'active', v_start, v_end, 0, 'USD', 'ZZ',
     'manual', p_note, p_admin_id)
  returning * into v_sub;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (p_admin_id, 'subscription.granted', 'subscription', v_sub.id::text,
    jsonb_build_object('user_id', p_user_id, 'plan', p_plan, 'note', p_note));

  return v_sub;
end;
$$;

revoke all on function public.admin_grant_subscription(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_grant_subscription(uuid, uuid, text, text) to service_role;

create or replace function public.admin_extend_subscription(
  p_user_id uuid,
  p_admin_id uuid,
  p_days integer,
  p_note text default null
)
returns public.subscriptions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.subscriptions;
begin
  if not exists (
    select 1 from public.profiles
    where id = p_admin_id and role in ('owner', 'admin') and suspended = false
  ) then
    raise exception 'Not authorised';
  end if;
  if p_days is null or p_days <= 0 or p_days > 3650 then
    raise exception 'Invalid extension';
  end if;

  select * into v_sub
  from public.subscriptions
  where user_id = p_user_id and status in ('active', 'suspended')
  order by expires_at desc limit 1
  for update;

  if v_sub.id is null then
    raise exception 'No subscription to extend';
  end if;

  update public.subscriptions
    set expires_at = greatest(v_sub.expires_at, now()) + make_interval(days => p_days),
        status = 'active', updated_at = now()
    where id = v_sub.id
    returning * into v_sub;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (p_admin_id, 'subscription.extended', 'subscription', v_sub.id::text,
    jsonb_build_object('user_id', p_user_id, 'days', p_days, 'note', p_note));

  return v_sub;
end;
$$;

revoke all on function public.admin_extend_subscription(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.admin_extend_subscription(uuid, uuid, integer, text) to service_role;

create or replace function public.admin_set_subscription_status(
  p_user_id uuid,
  p_admin_id uuid,
  p_status text,
  p_note text default null
)
returns public.subscriptions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.subscriptions;
begin
  if not exists (
    select 1 from public.profiles
    where id = p_admin_id and role in ('owner', 'admin') and suspended = false
  ) then
    raise exception 'Not authorised';
  end if;
  if p_status not in ('active', 'suspended', 'revoked', 'expired') then
    raise exception 'Invalid status';
  end if;

  select * into v_sub
  from public.subscriptions
  where user_id = p_user_id
  order by expires_at desc limit 1
  for update;

  if v_sub.id is null then
    raise exception 'No subscription found';
  end if;

  update public.subscriptions
    set status = p_status, updated_at = now()
    where id = v_sub.id
    returning * into v_sub;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (p_admin_id, 'subscription.' || p_status, 'subscription', v_sub.id::text,
    jsonb_build_object('user_id', p_user_id, 'note', p_note));

  return v_sub;
end;
$$;

revoke all on function public.admin_set_subscription_status(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_subscription_status(uuid, uuid, text, text) to service_role;

-- Dashboard aggregates. Only the service role may execute this.
create or replace function public.admin_dashboard_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'customers', (select count(*) from public.profiles where role = 'customer'),
    'paying_customers', (select count(distinct user_id) from public.subscriptions where source = 'payment'),
    'active_subscriptions', (select count(*) from public.subscriptions where status = 'active' and expires_at > now()),
    'expired_subscriptions', (select count(*) from public.subscriptions where status = 'expired' or (status = 'active' and expires_at <= now())),
    'pending_payments', (select count(*) from public.payments where status = 'pending'),
    'approved_payments', (select count(*) from public.payments where status = 'approved'),
    'rejected_payments', (select count(*) from public.payments where status = 'rejected'),
    'monthly_subscribers', (select count(*) from public.subscriptions where status = 'active' and plan = 'monthly' and expires_at > now()),
    'yearly_subscribers', (select count(*) from public.subscriptions where status = 'active' and plan = 'yearly' and expires_at > now()),
    'revenue_by_currency', coalesce((select jsonb_agg(row_to_json(r)) from (
      select currency, sum(amount) as total, count(*) as payments
      from public.payments where status = 'approved'
      group by currency order by currency
    ) r), '[]'::jsonb),
    'revenue_by_method', coalesce((select jsonb_agg(row_to_json(r)) from (
      select payment_method, currency, sum(amount) as total, count(*) as payments
      from public.payments where status = 'approved'
      group by payment_method, currency order by payment_method, currency
    ) r), '[]'::jsonb),
    'revenue_by_country', coalesce((select jsonb_agg(row_to_json(r)) from (
      select country_code, currency, sum(amount) as total, count(*) as payments
      from public.payments where status = 'approved'
      group by country_code, currency order by total desc
    ) r), '[]'::jsonb),
    'today_revenue', coalesce((select jsonb_agg(row_to_json(r)) from (
      select currency, sum(amount) as total from public.payments
      where status = 'approved' and reviewed_at >= date_trunc('day', now())
      group by currency
    ) r), '[]'::jsonb),
    'month_revenue', coalesce((select jsonb_agg(row_to_json(r)) from (
      select currency, sum(amount) as total from public.payments
      where status = 'approved' and reviewed_at >= date_trunc('month', now())
      group by currency
    ) r), '[]'::jsonb),
    'year_revenue', coalesce((select jsonb_agg(row_to_json(r)) from (
      select currency, sum(amount) as total from public.payments
      where status = 'approved' and reviewed_at >= date_trunc('year', now())
      group by currency
    ) r), '[]'::jsonb),
    'recent_payments', coalesce((select jsonb_agg(row_to_json(r)) from (
      select p.id, p.user_id, p.plan, p.currency, p.amount, p.status, p.created_at,
             pr.full_name, pr.company_name, pr.email
      from public.payments p join public.profiles pr on pr.id = p.user_id
      order by p.created_at desc limit 8
    ) r), '[]'::jsonb),
    'upcoming_expirations', coalesce((select jsonb_agg(row_to_json(r)) from (
      select s.id, s.user_id, s.plan, s.expires_at, pr.full_name, pr.company_name, pr.email
      from public.subscriptions s join public.profiles pr on pr.id = s.user_id
      where s.status = 'active' and s.expires_at > now()
      order by s.expires_at asc limit 8
    ) r), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_dashboard_stats() from public, anon, authenticated;
grant execute on function public.admin_dashboard_stats() to service_role;

-- ---------------------------------------------------------------------------
-- Storage bucket for payment receipts (private; server uses signed URLs)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880,
  array['image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'application/pdf'];

-- No storage policies are added intentionally. Uploads use short-lived signed
-- upload URLs generated by the server, and viewing uses signed download URLs.
