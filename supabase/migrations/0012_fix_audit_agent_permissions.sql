-- CargoFlow: Fix Audit Agent RPC Permissions
-- Run after 0011_ai_agents_inventory_audit.sql
-- Fixes 42501 permission denied on generate_daily_audit_report and related functions.
--
-- Root cause: Migration 0009 (invoice_edit_atomic_final.sql) revokes EXECUTE on
-- require_business_write_access() from authenticated (line 3362) because it is
-- SECURITY DEFINER and intended only for trigger execution. However, the AI agent
-- functions in 0011 (generate_daily_audit_report, get_party_ledger, etc.) are
-- SECURITY INVOKER and call require_business_write_access() directly. Since the
-- invoker is the authenticated user, they need EXECUTE on the helper.
--
-- Fix: Grant EXECUTE on the helper functions to authenticated (and service_role)
-- so SECURITY INVOKER callers can invoke them. This is the least-privilege fix:
-- we do NOT change the SECURITY DEFINER/INVOKER model, we do NOT bypass RLS,
-- subscription checks, or tenant isolation. The helpers still enforce
-- require_business_write_access() logic (active subscription or MFA admin).

-- Helper functions called by AI agent RPCs
grant execute on function public.require_business_write_access() to authenticated, service_role;
grant execute on function public.is_verified_admin() to authenticated, service_role;
grant execute on function public.has_active_subscription() to authenticated, service_role;
grant execute on function public.is_admin() to authenticated, service_role;

-- AI agent RPCs (already granted in 0011, but re-stated here for clarity and idempotency)
grant execute on function public.generate_daily_audit_report(date) to authenticated, service_role;
grant execute on function public.get_party_ledger(uuid, date, date) to authenticated, service_role;
grant execute on function public.apply_invoice_inventory_movements(uuid) to authenticated, service_role;
grant execute on function public.adjust_inventory_stock(uuid, numeric, text, text) to authenticated, service_role;
grant execute on function public.inventory_balance(uuid) to authenticated, service_role;
grant execute on function public.rebuild_inventory_from_invoices(boolean) to authenticated, service_role;