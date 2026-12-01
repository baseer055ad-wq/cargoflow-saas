-- CargoFlow Parties and Products
-- Run after 0001_init.sql and 0002_security_hardening.sql
-- Provides permanent, queryable storage for party and product directories with RLS.
--
-- Security model (hardened against cross-tenant access):
--   * Identity always derives from auth.uid() (the server-verified JWT), never
--     from a caller-supplied user id.
--   * All four RPCs run as SECURITY INVOKER: they execute with the caller's
--     privileges and inherit the same RLS policies as direct table access.
--   * Execute on the RPCs is granted to `authenticated` only (revoked from
--     PUBLIC and anon), so unauthenticated callers cannot invoke them.
--   * RLS on parties/products:
--     - SELECT allows row owners (`auth.uid() = user_id`) to read their own data,
--       ensuring expired customers can still securely retrieve previously saved info.
--     - INSERT, UPDATE, DELETE require row ownership AND an active subscription
--       (or admin/owner role), preventing unpaid/expired users from modifying data.
--   * This project does not automatically expose new tables to the Data API,
--     so table privileges are granted explicitly: the four DML verbs to
--     `authenticated`, full access to `service_role` for the server-side
--     admin client.
--   * Read-only with respect to existing data: nothing outside the two new
--     tables is dropped, altered, or modified.
--   * The entire script is wrapped in a single transaction: any statement
--     failure rolls back all changes, leaving the database exactly as it was.
--     Re-running the script after a successful apply is safe (idempotent).

-- ---------------------------------------------------------------------------
-- Transaction start (atomic: all statements below commit together or not at
-- all)
-- ---------------------------------------------------------------------------

begin;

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

-- ---------------------------------------------------------------------------
-- Subscription helper used by RLS mutation policies.
-- Mirrors the app's getActiveSubscription(): one row per user with
-- status = 'active' and expires_at in the future.
-- SECURITY DEFINER is required because policies may be evaluated for callers
-- that hold no SELECT grant on public.subscriptions themselves. The function
-- reads only the caller's own subscription and returns a boolean.
-- ---------------------------------------------------------------------------

create or replace function public.has_active_subscription()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.subscriptions
    where user_id = auth.uid()
      and status = 'active'
      and expires_at > now()
  );
$$;

revoke all on function public.has_active_subscription() from public, anon;
grant execute on function public.has_active_subscription() to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security:
--   * SELECT: owner can read their own records (permits expired customers to retrieve saved data).
--   * INSERT/UPDATE/DELETE: owner AND (admin OR active subscriber).
-- ---------------------------------------------------------------------------

alter table public.parties enable row level security;

drop policy if exists "parties_select_own" on public.parties;
create policy "parties_select_own" on public.parties
  for select using (auth.uid() = user_id);

drop policy if exists "parties_insert_own" on public.parties;
create policy "parties_insert_own" on public.parties
  for insert with check (
    auth.uid() = user_id
    and (public.is_admin() or public.has_active_subscription())
  );

drop policy if exists "parties_update_own" on public.parties;
create policy "parties_update_own" on public.parties
  for update
  using (
    auth.uid() = user_id
    and (public.is_admin() or public.has_active_subscription())
  )
  with check (
    auth.uid() = user_id
    and (public.is_admin() or public.has_active_subscription())
  );

drop policy if exists "parties_delete_own" on public.parties;
create policy "parties_delete_own" on public.parties
  for delete using (
    auth.uid() = user_id
    and (public.is_admin() or public.has_active_subscription())
  );

alter table public.products enable row level security;

drop policy if exists "products_select_own" on public.products;
create policy "products_select_own" on public.products
  for select using (auth.uid() = user_id);

drop policy if exists "products_insert_own" on public.products;
create policy "products_insert_own" on public.products
  for insert with check (
    auth.uid() = user_id
    and (public.is_admin() or public.has_active_subscription())
  );

drop policy if exists "products_update_own" on public.products;
create policy "products_update_own" on public.products
  for update
  using (
    auth.uid() = user_id
    and (public.is_admin() or public.has_active_subscription())
  )
  with check (
    auth.uid() = user_id
    and (public.is_admin() or public.has_active_subscription())
  );

drop policy if exists "products_delete_own" on public.products;
create policy "products_delete_own" on public.products
  for delete using (
    auth.uid() = user_id
    and (public.is_admin() or public.has_active_subscription())
  );

-- ---------------------------------------------------------------------------
-- Explicit table privileges.
-- This project has automatic Data API grants for new tables disabled, so
-- privileges are set explicitly instead of relying on defaults. Row Level
-- Security remains the enforcement layer; these grants only name the roles
-- allowed to reach the tables at all.
-- ---------------------------------------------------------------------------

revoke all on public.parties from public, anon, authenticated;
grant select, insert, update, delete on public.parties to authenticated;
grant all on public.parties to service_role;

revoke all on public.products from public, anon, authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant all on public.products to service_role;

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- Created only if not already present (shared trigger function; never
-- replaced, so an existing definition is left untouched).
-- ---------------------------------------------------------------------------

do $mig$
begin
  if not exists (
    select 1 from pg_proc
    where proname = 'set_updated_at'
      and pronamespace = 'public'::regnamespace
  ) then
    create function public.set_updated_at()
    returns trigger
    language plpgsql
    security invoker
    set search_path = public
    as $fn$
    begin
      new.updated_at := now();
      return new;
    end;
    $fn$;
  end if;
end;
$mig$;

drop trigger if exists parties_updated_at on public.parties;
create trigger parties_updated_at
  before update on public.parties
  for each row execute function public.set_updated_at();

drop trigger if exists products_updated_at on public.products;
create trigger products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Duplicate-detection RPCs.
-- SECURITY INVOKER: the caller's own privileges and RLS apply, so results are
-- limited to the caller's own rows exactly like a direct table query. The old
-- p_user_id parameter is gone: scoping comes from auth.uid() alone, so one
-- user can never pass another user's id.
-- ---------------------------------------------------------------------------

drop function if exists public.find_similar_parties(uuid, text, text, text, text);
drop function if exists public.find_similar_products(uuid, text, text);
drop function if exists public.touch_party(uuid, uuid);
drop function if exists public.touch_product(uuid, uuid);

create or replace function public.find_similar_parties(
  p_name text,
  p_email text default null,
  p_tax text default null,
  p_phone text default null
)
returns setof public.parties
language sql
stable
security invoker
set search_path = public
as $$
  select *
  from public.parties
  where user_id = auth.uid()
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

revoke all on function public.find_similar_parties(text, text, text, text) from public, anon, authenticated;
grant execute on function public.find_similar_parties(text, text, text, text) to authenticated;

create or replace function public.find_similar_products(
  p_description text,
  p_hs_code text default null
)
returns setof public.products
language sql
stable
security invoker
set search_path = public
as $$
  select *
  from public.products
  where user_id = auth.uid()
    and (
      lower(description) = lower(trim(p_description))
      or (p_hs_code is not null and lower(hs_code) = lower(trim(p_hs_code)) and length(trim(p_hs_code)) > 0)
    )
  order by
    case when lower(description) = lower(trim(p_description)) then 1 else 2 end,
    last_used_at desc nulls last;
$$;

revoke all on function public.find_similar_products(text, text) from public, anon, authenticated;
grant execute on function public.find_similar_products(text, text) to authenticated;

create or replace function public.touch_party(p_party_id uuid)
returns void
language sql
security invoker
set search_path = public
as $$
  update public.parties
  set last_used_at = now()
  where id = p_party_id and user_id = auth.uid();
$$;

revoke all on function public.touch_party(uuid) from public, anon, authenticated;
grant execute on function public.touch_party(uuid) to authenticated;

create or replace function public.touch_product(p_product_id uuid)
returns void
language sql
security invoker
set search_path = public
as $$
  update public.products
  set last_used_at = now()
  where id = p_product_id and user_id = auth.uid();
$$;

revoke all on function public.touch_product(uuid) from public, anon, authenticated;
grant execute on function public.touch_product(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Transaction end
-- ---------------------------------------------------------------------------

commit;
