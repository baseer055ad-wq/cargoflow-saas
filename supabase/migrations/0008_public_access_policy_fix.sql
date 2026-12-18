-- CargoFlow 0008: Public access RLS policy fix (STAGING ONLY)
-- Applied AFTER 0007_core_permission_hardening.sql.
--
-- PROBLEM: 0007 fixed function permissions but used boolean short-circuit
-- (auth.role() = 'authenticated' AND is_admin()) in policies. PostgreSQL does
-- not guarantee short-circuit evaluation in policy expressions. Anon could still
-- hit the is_admin() call and fail with "permission denied for function".
--
-- SOLUTION: Split each public-read table into TWO policies — one for anon,
-- one for authenticated. This is the standard Supabase pattern and avoids any
-- function-permission conflicts.
--
-- AFFECTED TABLES:
--   public.country_prices    → prices_read_anon / prices_read_auth
--   public.payment_accounts  → accounts_read_anon / accounts_read_auth
--   public.app_settings      → app_settings_read_auth (admin only, no anon)
--   public.audit_logs        → audit_logs_read_auth (admin only, no anon)
--   public.email_events      → email_events_read_auth (admin only, no anon)
--   public.rate_limits       → rate_limits_read_auth (service_role via function, no anon)
--
-- Only country_prices and payment_accounts need anon access.
-- The rest are authenticated-only or service_role-only, matching original design.

-- ============================================================================
-- country_prices: anon sees active prices; authenticated sees active + admin sees all
-- ============================================================================

drop policy if exists "prices_read" on public.country_prices;
drop policy if exists "prices_read_anon" on public.country_prices;
drop policy if exists "prices_read_auth" on public.country_prices;

-- Anonymous: only active prices, no function calls
create policy "prices_read_anon" on public.country_prices
  for select to anon
  using (is_active = true);

-- Authenticated users: active prices, plus admins see all (including inactive)
create policy "prices_read_auth" on public.country_prices
  for select to authenticated
  using (is_active = true or public.is_admin());

-- ============================================================================
-- payment_accounts: anon sees active checkout accounts; authenticated sees active + admin sees all
-- ============================================================================

drop policy if exists "accounts_read" on public.payment_accounts;
drop policy if exists "accounts_read_anon" on public.payment_accounts;
drop policy if exists "accounts_read_auth" on public.payment_accounts;

-- Anonymous: only active payment accounts for checkout
create policy "accounts_read_anon" on public.payment_accounts
  for select to anon
  using (is_active = true);

-- Authenticated users: active accounts, plus admins see all
create policy "accounts_read_auth" on public.payment_accounts
  for select to authenticated
  using (is_active = true or public.is_admin());

-- ============================================================================
-- app_settings: admin only (no anon access) — matches original "settings_admin_read"
-- ============================================================================

drop policy if exists "settings_admin_read" on public.app_settings;
drop policy if exists "app_settings_read" on public.app_settings;
drop policy if exists "app_settings_read_auth" on public.app_settings;

create policy "app_settings_read_auth" on public.app_settings
  for select to authenticated
  using (public.is_admin());

-- ============================================================================
-- audit_logs: admin only (no anon access) — matches original "audit_admin_read"
-- Columns: actor_id (not user_id), action, entity_type, entity_id, details, created_at
-- ============================================================================

drop policy if exists "audit_admin_read" on public.audit_logs;
drop policy if exists "audit_logs_read" on public.audit_logs;
drop policy if exists "audit_logs_read_auth" on public.audit_logs;

create policy "audit_logs_read_auth" on public.audit_logs
  for select to authenticated
  using (public.is_admin());

-- ============================================================================
-- email_events: admin only (no anon access) — matches original "email_events_admin_read"
-- Columns: user_id, payment_id, subscription_id, type, recipient, subject, status, provider_id, error, dedupe_key, created_at
-- ============================================================================

drop policy if exists "email_events_admin_read" on public.email_events;
drop policy if exists "email_events_read" on public.email_events;
drop policy if exists "email_events_read_auth" on public.email_events;

create policy "email_events_read_auth" on public.email_events
  for select to authenticated
  using (public.is_admin());

-- ============================================================================
-- rate_limits: service_role only (via check_rate_limit function)
-- Columns: key, count, reset_at — NO user_id column exists
-- No anon, no authenticated user access. Only service_role via function.
-- ============================================================================

drop policy if exists "rate_limits_read" on public.rate_limits;
drop policy if exists "rate_limits_read_anon" on public.rate_limits;
drop policy if exists "rate_limits_read_auth" on public.rate_limits;

-- No policies created for rate_limits — only service_role (bypasses RLS)
-- can access via check_rate_limit() function which has service_role EXECUTE.

-- ============================================================================
-- VERIFICATION QUERIES (run inside transaction, before commit)
-- ============================================================================
-- These are NOT executed by the migration runner — they are here for reference.
-- The runner will execute equivalent checks programmatically.

-- SELECT policyname, cmd, roles, qual
-- FROM pg_policies
-- WHERE schemaname = 'public'
--   AND tablename IN ('country_prices', 'payment_accounts', 'app_settings', 'rate_limits', 'audit_logs', 'email_events')
-- ORDER BY tablename, policyname;

-- Test anon access (should succeed):
-- SET ROLE anon; SELECT 1 FROM public.country_prices WHERE is_active LIMIT 1; RESET ROLE;
-- SET ROLE anon; SELECT 1 FROM public.payment_accounts WHERE is_active LIMIT 1; RESET ROLE;

-- Test authenticated non-admin access (should succeed for active rows):
-- SET ROLE authenticated; SELECT 1 FROM public.country_prices WHERE is_active LIMIT 1; RESET ROLE;

-- Test authenticated admin access (should succeed for all rows):
-- SET ROLE authenticated; SET LOCAL SESSION AUTHORIZATION service_role; -- not needed, is_admin() checks profile
-- (Admin test requires actual admin profile)