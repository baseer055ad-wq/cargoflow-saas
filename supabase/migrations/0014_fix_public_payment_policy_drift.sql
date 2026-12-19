-- CargoFlow: fix public-read RLS policy drift on payment_accounts / country_prices
--
-- Discovered during combined-RC staging E2E of the payment buttons:
-- legacy `{public}` SELECT policies `accounts_read` / `prices_read` (from
-- 0001_init.sql) were still present alongside the split 0008 policies
-- (`*_read_anon`, `*_read_auth`). Those legacy policies call
-- public.is_admin() in their USING clause, and 0007 revoked EXECUTE on
-- is_admin() from anon. PostgreSQL combines permissive policies with OR and
-- must evaluate every policy expression, so anon SELECT failed with:
--     42501 permission denied for function is_admin
-- getPaymentAccounts()/getPriceForCountry() read with the anon server client,
-- so they silently returned no rows and /subscribe, /checkout/payment and the
-- public homepage lost the payment accounts and "Choose plan" buttons.
--
-- Fix: restore the 0008 design exactly — anon-only policies with no function
-- calls, authenticated-only policies that may call is_admin(). No pricing,
-- payment rows, subscriptions or other data are modified. Idempotent.
--
-- Apply after 0012/0013. Staging-only for the combined RC (not deployed to
-- production in this change set).

drop policy if exists "accounts_read" on public.payment_accounts;
drop policy if exists "accounts_read_anon" on public.payment_accounts;
drop policy if exists "accounts_read_auth" on public.payment_accounts;

create policy "accounts_read_anon" on public.payment_accounts
  for select to anon
  using (is_active = true);

create policy "accounts_read_auth" on public.payment_accounts
  for select to authenticated
  using (is_active = true or public.is_admin());

drop policy if exists "prices_read" on public.country_prices;
drop policy if exists "prices_read_anon" on public.country_prices;
drop policy if exists "prices_read_auth" on public.country_prices;

create policy "prices_read_anon" on public.country_prices
  for select to anon
  using (is_active = true);

create policy "prices_read_auth" on public.country_prices
  for select to authenticated
  using (is_active = true or public.is_admin());

grant select on public.payment_accounts to anon, authenticated;
grant select on public.country_prices to anon, authenticated;
