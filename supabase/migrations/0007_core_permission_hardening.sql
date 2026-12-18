-- CargoFlow 0007: Core table permission hardening (STAGING ONLY)
-- Applied AFTER 0006_business_retail_permission_fix.sql.
--
-- WHY THIS EXISTS:
-- The 11 core tables from 0001 received NO explicit table grants, so they run
-- on Supabase's permissive default privileges (ALL — incl. TRUNCATE,
-- REFERENCES, TRIGGER — for anon/authenticated). Every access path in the app
-- was inspected before choosing the matrix below (requirement 2).
--
-- APP-VERIFIED GRANT MATRIX (client types checked per call site):
--   profiles           authenticated SELECT/UPDATE (own; protect trigger guards
--                      role/suspended/verified/country_code/email). All admin
--                      access via service-role client (RLS also allows admins).
--   country_prices     anon+authenticated SELECT — public landing/subscribe
--                      pricing reads via server client with no session (anon).
--                      Writes are admin-client only.
--   payments           authenticated SELECT/UPDATE. UPDATE exists ONLY for the
--                      admin TRON verification page, which uses the BROWSER
--                      (authenticated) client — see new payments_update_admin
--                      policy below. Inserts/status changes by customers are
--                      impossible: app inserts via service-role client and the
--                      admin-only update policy blocks non-admins.
--   subscriptions      authenticated SELECT (own/admin). Writes exclusively via
--                      service-role functions (approve_payment, admin_*).
--   payment_accounts   anon+authenticated SELECT (RLS: active rows). The
--                      checkout flow reads via createAnonClient(). Writes are
--                      admin-client only.
--   support_requests   authenticated SELECT/INSERT (RLS: own / insert own).
--                      Submission path uses the admin client, but the
--                      account/support page reads own tickets as the user.
--   audit_logs, email_events, app_settings, workspaces, rate_limits
--                      NO client grants — every app path uses the service-role
--                      client. Zero customer API surface.
--   service_role       ALL everywhere (unchanged; bypasses RLS by design).
--
-- LATENT BUG FOUND AND FIXED HERE (reported, not silently masked):
-- src/app/admin/tron/quotes/page.tsx updates public.payments THROUGH THE
-- BROWSER (authenticated) client, but no UPDATE policy existed on payments —
-- that path was RLS-denied regardless of grants. payments_update_admin
-- restores the admin verification flow while keeping customers fully blocked.
--
-- FUNCTION HYGIENE (requirement 5): trigger-only SECURITY DEFINER functions
-- (protect_profile_privileges, handle_new_user, set_updated_at) get their
-- PostgreSQL-default PUBLIC EXECUTE revoked — clients never call them
-- directly; triggers execute them as definer regardless.

-- ============================================================================
-- Step 1: revoke ALL inherited/default privileges on the 11 core tables
-- ============================================================================

revoke all on public.profiles from public, anon, authenticated;
revoke all on public.country_prices from public, anon, authenticated;
revoke all on public.payments from public, anon, authenticated;
revoke all on public.subscriptions from public, anon, authenticated;
revoke all on public.payment_accounts from public, anon, authenticated;
revoke all on public.audit_logs from public, anon, authenticated;
revoke all on public.email_events from public, anon, authenticated;
revoke all on public.app_settings from public, anon, authenticated;
revoke all on public.workspaces from public, anon, authenticated;
revoke all on public.support_requests from public, anon, authenticated;
revoke all on public.rate_limits from public, anon, authenticated;

-- ============================================================================
-- Step 2: minimal re-grants (RLS stays enabled everywhere; service_role ALL)
-- ============================================================================

grant select, update on public.profiles to authenticated;
grant select on public.country_prices to anon, authenticated;
grant select, update on public.payments to authenticated;
grant select on public.subscriptions to authenticated;
grant select on public.payment_accounts to anon, authenticated;
grant select, insert on public.support_requests to authenticated;

grant all on public.profiles to service_role;
grant all on public.country_prices to service_role;
grant all on public.payments to service_role;
grant all on public.subscriptions to service_role;
grant all on public.payment_accounts to service_role;
grant all on public.audit_logs to service_role;
grant all on public.email_events to service_role;
grant all on public.app_settings to service_role;
grant all on public.workspaces to service_role;
grant all on public.support_requests to service_role;
grant all on public.rate_limits to service_role;

-- ============================================================================
-- Step 3: restore the admin TRON verification path (see header) — admins only
-- ============================================================================

drop policy if exists "payments_update_admin" on public.payments;
create policy "payments_update_admin" on public.payments
  for update
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- Step 4: tighten tron_payment_quotes vs 0006 (requirement 6)
-- ============================================================================
-- App inserts quotes ONLY via the service-role client (src/app/api/payments/
-- tron-quote/route.ts uses createAdminClient), so customers never need INSERT.
-- The admin verification page DOES update quotes via the browser client, which
-- is safe: only tron_quotes_admin_all (is_admin) permits updates.

revoke insert on public.tron_payment_quotes from authenticated;
grant update on public.tron_payment_quotes to authenticated;

-- ============================================================================
-- Step 5: revoke default PUBLIC EXECUTE on trigger-only definer functions
-- ============================================================================

revoke all on function public.protect_profile_privileges() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;

-- ============================================================================
-- Step 6: fix function EXECUTE permissions (is_admin/is_owner excess PUBLIC/anon,
-- has_active_subscription/find_similar_* missing service_role)
-- ============================================================================
-- is_admin/is_owner: used in RLS policies, called by policies as definer.
-- Customers (anon/authenticated) do NOT call them directly — revoke PUBLIC/anon.
-- service_role needs EXECUTE for admin API routes that call these via rpc.
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated, service_role;

-- has_active_subscription: used in RLS policies (parties/products insert/update/delete).
-- Called by policies as definer. Customers don't call directly.
-- service_role needs EXECUTE for admin functions that verify subscription status.
revoke all on function public.has_active_subscription() from public, anon;
grant execute on function public.has_active_subscription() to authenticated, service_role;

-- find_similar_parties/find_similar_products: SECURITY INVOKER, called by authenticated
-- users via API routes (user-scoped client). No anon access. service_role for admin.
revoke all on function public.find_similar_parties(text, text, text, text) from public, anon;
grant execute on function public.find_similar_parties(text, text, text, text) to authenticated, service_role;

revoke all on function public.find_similar_products(text, text) from public, anon;
grant execute on function public.find_similar_products(text, text) to authenticated, service_role;

-- ============================================================================
-- Step 7: fix RLS policies that call is_admin() — short-circuit for anon
-- ============================================================================
-- country_prices and payment_accounts policies call public.is_admin() in USING clause.
-- Anon no longer has EXECUTE on is_admin(). Fix by checking auth.role() first
-- so anon short-circuits (never calls is_admin) while authenticated admins still work.

drop policy if exists "prices_read" on public.country_prices;
create policy "prices_read" on public.country_prices
  for select using (is_active = true or (auth.role() = 'authenticated' and public.is_admin()));

drop policy if exists "accounts_read" on public.payment_accounts;
create policy "accounts_read" on public.payment_accounts
  for select using (is_active = true or (auth.role() = 'authenticated' and public.is_admin()));
