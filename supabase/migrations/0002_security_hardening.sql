-- Security hardening applied after the initial foundation.
-- Run this after 0001_init.sql.

-- Customers must not be able to change their detected billing country through
-- the public Supabase API. Only service-role admin actions may change it.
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
    if new.country_code is distinct from old.country_code then
      raise exception 'Changing billing country is not allowed';
    end if;
    if new.email is distinct from old.email then
      raise exception 'Changing account email is not allowed';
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

-- Make the active-subscription rule resilient: if a user somehow has more than
-- one active row, expire all but the newest before an admin activation.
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

  update public.subscriptions
    set status = case when expires_at > now() then 'superseded' else 'expired' end,
        updated_at = now()
    where user_id = p_user_id and status = 'active';

  v_start := now();
  if v_current.id is not null and v_current.expires_at > now() then
    v_start := v_current.expires_at;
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

-- Harden subscription status changes: only one active row may exist.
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

  if p_status = 'active' then
    update public.subscriptions
      set status = 'superseded', updated_at = now()
      where user_id = p_user_id and status = 'active' and id <> v_sub.id;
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

-- Make the workspace RLS policy read-only for admins. Customers can read/write
-- only their own row; the server writes with the service role.
drop policy if exists "workspaces_own" on public.workspaces;
create policy "workspaces_select_own" on public.workspaces
  for select using (auth.uid() = user_id or public.is_admin());
create policy "workspaces_insert_own" on public.workspaces
  for insert with check (auth.uid() = user_id);
create policy "workspaces_update_own" on public.workspaces
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "workspaces_delete_own" on public.workspaces
  for delete using (auth.uid() = user_id);

-- Country detection is performed by the Next.js server after sign-up, not by
-- public auth metadata. A customer must never be able to choose a cheaper
-- pricing region by editing sign-up metadata.
alter table public.profiles alter column country_code set default 'ZZ';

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
    'ZZ'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
