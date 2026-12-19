-- CargoFlow: Fix inventory & audit agent write RPC execution model
-- Run after 0012_fix_audit_agent_permissions.sql (staging only).
--
-- Root cause (found during POS + Audit Agent verification):
--   0011 created the inventory / audit write RPCs as SECURITY INVOKER, but
--   granted authenticated only SELECT on public.inventory_movements and
--   public.daily_audit_reports, and intentionally added no INSERT/UPDATE/
--   DELETE RLS policies (rows are meant to be written ONLY through these
--   RPCs). Calling them as an authenticated user therefore failed with:
--     42501 permission denied for table inventory_movements
--     42501 permission denied for table daily_audit_reports
--
-- Fix:
--   Run the four WRITE RPCs as SECURITY DEFINER with a pinned search_path.
--   Every statement inside them is still scoped to auth.uid() and gated by
--   public.require_business_write_access(), so tenant isolation and the
--   subscription/MFA checks are unchanged. Direct table writes remain
--   impossible for authenticated (table grants stay SELECT-only and RLS
--   still has no write policies). Read-only RPCs (get_party_ledger,
--   inventory_balance) stay SECURITY INVOKER.
--
--   EXECUTE remains revoked from PUBLIC/anon and granted only to
--   authenticated and service_role.

alter function public.apply_invoice_inventory_movements(uuid) security definer;
alter function public.apply_invoice_inventory_movements(uuid) set search_path = public, pg_temp;

alter function public.adjust_inventory_stock(uuid, numeric, text, text) security definer;
alter function public.adjust_inventory_stock(uuid, numeric, text, text) set search_path = public, pg_temp;

alter function public.rebuild_inventory_from_invoices(boolean) security definer;
alter function public.rebuild_inventory_from_invoices(boolean) set search_path = public, pg_temp;

alter function public.generate_daily_audit_report(date) security definer;
alter function public.generate_daily_audit_report(date) set search_path = public, pg_temp;

revoke all on function public.apply_invoice_inventory_movements(uuid) from public, anon;
revoke all on function public.adjust_inventory_stock(uuid, numeric, text, text) from public, anon;
revoke all on function public.rebuild_inventory_from_invoices(boolean) from public, anon;
revoke all on function public.generate_daily_audit_report(date) from public, anon;

grant execute on function public.apply_invoice_inventory_movements(uuid) to authenticated, service_role;
grant execute on function public.adjust_inventory_stock(uuid, numeric, text, text) to authenticated, service_role;
grant execute on function public.rebuild_inventory_from_invoices(boolean) to authenticated, service_role;
grant execute on function public.generate_daily_audit_report(date) to authenticated, service_role;
