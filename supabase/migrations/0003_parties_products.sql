-- CargoFlow Parties and Products
-- Run after 0001_init.sql and 0002_security_hardening.sql
-- Provides permanent, queryable storage for party and product directories with RLS.

-- ---------------------------------------------------------------------------
-- Parties
-- ---------------------------------------------------------------------------

create table if not exists public.parties (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  role text not null default 'Any',
  address text,
  city text,
  country text,
  contact_person text,
  phone text,
  email text,
  tax_registration text,
  notes text,
  is_favorite boolean not null default false,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists parties_user_idx on public.parties (user_id, name);
create index if not exists parties_user_favorite_idx on public.parties (user_id, is_favorite desc, last_used_at desc nulls last);

alter table public.parties enable row level security;

drop policy if exists "parties_select_own" on public.parties;
create policy "parties_select_own" on public.parties
  for select using (auth.uid() = user_id);

drop policy if exists "parties_insert_own" on public.parties;
create policy "parties_insert_own" on public.parties
  for insert with check (auth.uid() = user_id);

drop policy if exists "parties_update_own" on public.parties;
create policy "parties_update_own" on public.parties
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "parties_delete_own" on public.parties;
create policy "parties_delete_own" on public.parties
  for delete using (auth.uid() = user_id);

-- Trigger to update updated_at
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists parties_updated_at on public.parties;
create trigger parties_updated_at
  before update on public.parties
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Products
-- ---------------------------------------------------------------------------

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  description text not null,
  hs_code text,
  unit text not null default 'PCS',
  default_price numeric(14,4) not null default 0,
  currency text not null default 'USD',
  notes text,
  model_number text,
  brand text,
  country_of_origin text,
  net_weight_kg numeric(12,3),
  gross_weight_kg numeric(12,3),
  package_type text,
  dimensions_cm text, -- e.g. "30x20x15"
  cbm numeric(10,4),
  is_favorite boolean not null default false,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists products_user_idx on public.products (user_id, description);
create index if not exists products_user_favorite_idx on public.products (user_id, is_favorite desc, last_used_at desc nulls last);

alter table public.products enable row level security;

drop policy if exists "products_select_own" on public.products;
create policy "products_select_own" on public.products
  for select using (auth.uid() = user_id);

drop policy if exists "products_insert_own" on public.products;
create policy "products_insert_own" on public.products
  for insert with check (auth.uid() = user_id);

drop policy if exists "products_update_own" on public.products;
create policy "products_update_own" on public.products
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "products_delete_own" on public.products;
create policy "products_delete_own" on public.products
  for delete using (auth.uid() = user_id);

drop trigger if exists products_updated_at on public.products;
create trigger products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Helper functions for duplicate detection
-- ---------------------------------------------------------------------------

-- Find similar parties by name, email, tax, or phone
create or replace function public.find_similar_parties(
  p_user_id uuid,
  p_name text,
  p_email text default null,
  p_tax text default null,
  p_phone text default null
)
returns setof public.parties
language sql
stable
security definer
set search_path = public
as $$
  select *
  from public.parties
  where user_id = p_user_id
    and (
      lower(name) = lower(trim(p_name))
      or (p_email is not null and lower(email) = lower(trim(p_email)) and length(trim(p_email)) > 0)
      or (p_tax is not null and lower(tax_registration) = lower(trim(p_tax)) and length(trim(p_tax)) > 0)
      or (p_phone is not null and lower(phone) = lower(trim(p_phone)) and length(trim(p_phone)) > 0)
    )
  order by
    case when lower(name) = lower(trim(p_name)) then 1 else 2 end,
    last_used_at desc nulls last;
$$;

grant execute on function public.find_similar_parties(uuid, text, text, text, text) to authenticated;

-- Find similar products by description and HS code
create or replace function public.find_similar_products(
  p_user_id uuid,
  p_description text,
  p_hs_code text default null
)
returns setof public.products
language sql
stable
security definer
set search_path = public
as $$
  select *
  from public.products
  where user_id = p_user_id
    and (
      lower(description) = lower(trim(p_description))
      or (p_hs_code is not null and lower(hs_code) = lower(trim(p_hs_code)) and length(trim(p_hs_code)) > 0)
    )
  order by
    case when lower(description) = lower(trim(p_description)) then 1 else 2 end,
    last_used_at desc nulls last;
$$;

grant execute on function public.find_similar_products(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Function to update party last_used_at
-- ---------------------------------------------------------------------------
create or replace function public.touch_party(p_party_id uuid, p_user_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.parties
  set last_used_at = now()
  where id = p_party_id and user_id = p_user_id;
$$;

grant execute on function public.touch_party(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Function to update product last_used_at
-- ---------------------------------------------------------------------------
create or replace function public.touch_product(p_product_id uuid, p_user_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.products
  set last_used_at = now()
  where id = p_product_id and user_id = p_user_id;
$$;

grant execute on function public.touch_product(uuid, uuid) to authenticated;