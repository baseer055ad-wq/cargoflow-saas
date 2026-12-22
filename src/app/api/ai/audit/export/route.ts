import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { gateAiAgent } from "@/lib/ai/flags";
import { checkDailyLimit, recordUsage, usageLimitResponse } from "@/lib/ai/usage";
import { isValidCalendarDate } from "@/lib/business/dates";
import { normalizeAuditReport, type AuditVersionRow, type NormalizedAuditReport } from "@/lib/audit/report";
import { extractErrorMessage, httpStatusForError } from "@/lib/errors";
import { download } from "@/lib/audit/download";
import { auditTables, day, stamp } from "@/lib/audit/tables";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = context.user.id;

  const gate = await gateAiAgent(userId, "audit");
  if (!gate.allowed) {
    return NextResponse.json({ ok: false, error: gate.code, message: gate.message }, { status: gate.status });
  }

  const { searchParams } = new URL(request.url);
  const date = (searchParams.get("date") ?? "").trim();
  const format = (searchParams.get("format") ?? "pdf").toLowerCase();
  if (!isValidCalendarDate(date)) {
    return NextResponse.json({ error: "Invalid date (expected YYYY-MM-DD)" }, { status: 400 });
  }
  if (format !== "pdf" && format !== "xlsx") {
    return NextResponse.json({ error: "format must be pdf or xlsx" }, { status: 400 });
  }

  const exportCheck = await checkDailyLimit(userId, "tool_call", 50);
  if (!exportCheck.allowed) return usageLimitResponse("tool_call", exportCheck);

  const supabase = await createClient();

  let report: NormalizedAuditReport;
  let versions: AuditVersionRow[] = [];
  try {
    // Always recompute from committed records; versioning preserves history.
    const { data: rpcData, error: rpcError } = await supabase.rpc("generate_daily_audit_report", {
      p_report_date: date,
    });
    if (rpcError) throw rpcError;
    const result = rpcData as { success?: boolean; code?: string; error?: string; report?: unknown } | null;
    if (!result || result.success === false) {
      return NextResponse.json(
        {
          success: false,
          error: result?.error ?? result?.code ?? "Daily audit report could not be generated",
          code: result?.code ?? "report_failed",
        },
        { status: result?.code === "BUSINESS_SETTINGS_MISSING" ? 404 : 400 },
      );
    }
    let rawReport = result.report;
    if (rawReport && typeof rawReport === "object" && "payload" in (rawReport as Record<string, unknown>)) {
      rawReport = (rawReport as { payload?: unknown }).payload ?? rawReport;
    }
    report = normalizeAuditReport(rawReport, date);

    const { data: versionRows, error: versionError } = await supabase
      .from("daily_audit_report_versions")
      .select("id, version, generated_at, change_reason")
      .eq("user_id", userId)
      .eq("report_date", date)
      .order("version", { ascending: true });
    if (versionError) throw versionError;
    versions = ((versionRows ?? []) as AuditVersionRow[]).map((v) => ({
      id: String(v.id ?? ""),
      version: Number(v.version ?? 0),
      generated_at: v.generated_at ?? null,
      change_reason: v.change_reason ?? null,
    }));
  } catch (e: unknown) {
    console.error("[Audit export] error:", e);
    return NextResponse.json(
      { success: false, error: extractErrorMessage(e), code: "audit_export_error" },
      { status: httpStatusForError(e) },
    );
  }

  await recordUsage({ userId, agent: "audit", kind: "tool_call" });

  try {
    const { data, error } = await supabase.rpc("audit_export_rows", { p_day: date });
    if (error || !data) throw Error("Could not load audit transactions");
    const { data: settings } = await supabase
      .from("business_settings")
      .select("company_logo_path")
      .eq("user_id", userId)
      .maybeSingle();
    const tables = auditTables(report, data, versions);
    const meta =
      day(date) +
      "   /   Version " +
      report.version +
      "   /   Generated " +
      stamp(report.generated_at, report.timezone || "UTC");
    return await download(
      format,
      "daily-audit-" + date,
      (report.business_name || "CargoFlow") + "   /   Daily Audit Report",
      meta,
      tables,
      true,
      false,
      settings?.company_logo_path,
    );
  } catch {
    return NextResponse.json(
      { error: "Unable to reconcile or render this report. Refresh and retry." },
      { status: 409 },
    );
  }
}
