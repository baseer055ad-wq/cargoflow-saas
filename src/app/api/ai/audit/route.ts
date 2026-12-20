import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { gateAiAgent } from "@/lib/ai/flags";
import { checkDailyLimit, recordUsage, usageLimitResponse } from "@/lib/ai/usage";
import { logAudit } from "@/lib/audit";
import { isValidCalendarDate, resolveWorkspaceTimeZone, todayInTimeZone } from "@/lib/business/dates";
import { normalizeAuditReport } from "@/lib/audit/report";
import { extractErrorMessage, httpStatusForError } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/ai/audit
 * Audit agent actions — every number comes from the authoritative Postgres
 * RPCs (`generate_daily_audit_report`, `get_party_ledger`). The agent never
 * performs arithmetic itself; it surfaces RPC output and flags discrepancies
 * already computed by the database.
 *
 * Body: { action: "daily_report" | "list_reports" | "get_report" | "report_versions" | "party_ledger", ... }
 */
export async function POST(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = context.user.id;

  const gate = await gateAiAgent(userId, "audit");
  if (!gate.allowed) {
    return NextResponse.json({ ok: false, error: gate.code, message: gate.message }, { status: gate.status });
  }

  const body = await request.json().catch(() => ({}));
  const action = body.action as string;
  if (!action) return NextResponse.json({ error: "Action required" }, { status: 400 });

  const supabase = await createClient();

  // Daily tool-call limit for audit actions
  const limitCheck = await checkDailyLimit(userId, "tool_call", 50);
  if (!limitCheck.allowed) return usageLimitResponse("tool_call", limitCheck);

  try {
    switch (action) {
      case "daily_report": {
        let reportDate: string;
        if (typeof body.date === "string" && body.date.trim() !== "") {
          reportDate = body.date.trim();
        } else {
          // Default to "today" in the workspace timezone (setting > country > currency > UTC)
          const [{ data: settings }, { data: profile }] = await Promise.all([
            supabase
              .from("business_settings")
              .select("timezone, default_currency")
              .eq("user_id", userId)
              .maybeSingle(),
            supabase
              .from("profiles")
              .select("country_code")
              .eq("id", userId)
              .maybeSingle(),
          ]);
          const tz = resolveWorkspaceTimeZone({
            businessTimeZone: (settings as { timezone?: string | null } | null)?.timezone ?? null,
            currency: (settings as { default_currency?: string | null } | null)?.default_currency ?? null,
            userCountryCode: (profile as { country_code?: string | null } | null)?.country_code ?? null,
          });
          reportDate = todayInTimeZone(tz);
        }
        if (!isValidCalendarDate(reportDate)) {
          return NextResponse.json({ error: "Invalid date (expected YYYY-MM-DD)" }, { status: 400 });
        }

        const { data, error } = await supabase.rpc("generate_daily_audit_report", {
          p_report_date: reportDate,
        });
        if (error) throw error;
        const result = data as {
          success?: boolean;
          code?: string;
          error?: string;
          already_existed?: boolean;
          refreshed?: boolean;
          version?: number;
          report_id?: string;
          report?: unknown;
        } | null;
        if (!result || result.success === false) {
          const status = result?.code === "INVALID_DATE" ? 400 : result?.code === "BUSINESS_SETTINGS_MISSING" ? 404 : 400;
          return NextResponse.json(
            {
              success: false,
              error: result?.error ?? result?.code ?? "Daily audit report could not be generated",
              code: result?.code ?? "report_failed",
            },
            { status },
          );
        }

        // RPC returns the report payload object. Defensive unwrap for any
        // legacy row shape `{ ..., payload: {...} }`.
        let rawReport = result.report;
        if (rawReport && typeof rawReport === "object" && "payload" in (rawReport as Record<string, unknown>)) {
          rawReport = (rawReport as { payload?: unknown }).payload ?? rawReport;
        }
        const normalized = normalizeAuditReport(rawReport, reportDate);

        await recordUsage({ userId, agent: "audit", kind: "tool_call" });
        await logAudit({
          actorId: userId,
          action: "ai_audit_daily_report",
          entityType: "daily_audit_reports",
          details: {
            date: reportDate,
            code: result.code ?? null,
            version: result.version ?? normalized.version ?? null,
            refreshed: result.refreshed ?? null,
          },
        });

        return NextResponse.json({
          success: true,
          already_existed: result.already_existed === true,
          refreshed: result.refreshed === true,
          version: result.version ?? normalized.version ?? null,
          report_id: result.report_id ?? null,
          report: normalized,
        });
      }

      case "list_reports": {
        const limit = Math.min(Number(body.limit ?? 30) || 30, 100);
        const { data, error } = await supabase
          .from("daily_audit_reports")
          .select("id, report_date, status, version, generated_at, pdf_generated, excel_generated, created_at, updated_at")
          .eq("user_id", userId)
          .order("report_date", { ascending: false })
          .order("id", { ascending: false })
          .limit(limit);
        if (error) throw error;
        return NextResponse.json({ reports: data ?? [] });
      }

      case "get_report": {
        const reportDate = typeof body.date === "string" ? body.date.trim() : "";
        if (!isValidCalendarDate(reportDate)) {
          return NextResponse.json({ error: "Invalid date (expected YYYY-MM-DD)" }, { status: 400 });
        }
        const { data, error } = await supabase
          .from("daily_audit_reports")
          .select("*")
          .eq("user_id", userId)
          .eq("report_date", reportDate)
          .maybeSingle();
        if (error) throw error;
        if (!data) {
          return NextResponse.json({ error: "No report for that date — generate it first." }, { status: 404 });
        }
        const { data: versions, error: versionsError } = await supabase
          .from("daily_audit_report_versions")
          .select("id, version, generated_at, change_reason")
          .eq("user_id", userId)
          .eq("report_date", reportDate)
          .order("version", { ascending: false });
        if (versionsError) throw versionsError;
        return NextResponse.json({
          report: {
            ...(data as Record<string, unknown>),
            payload: normalizeAuditReport((data as { payload?: unknown }).payload, reportDate),
          },
          versions: versions ?? [],
        });
      }

      case "report_versions": {
        const reportDate = typeof body.date === "string" ? body.date.trim() : "";
        if (!isValidCalendarDate(reportDate)) {
          return NextResponse.json({ error: "Invalid date (expected YYYY-MM-DD)" }, { status: 400 });
        }
        const { data, error } = await supabase
          .from("daily_audit_report_versions")
          .select("id, version, report_date, generated_at, change_reason, payload")
          .eq("user_id", userId)
          .eq("report_date", reportDate)
          .order("version", { ascending: false });
        if (error) throw error;
        return NextResponse.json({
          versions: (data ?? []).map((v) => ({
            ...(v as Record<string, unknown>),
            payload: normalizeAuditReport((v as { payload?: unknown }).payload, reportDate),
          })),
        });
      }

      case "party_ledger": {
        const customerId = typeof body.customer_id === "string" ? body.customer_id.trim() : "";
        if (!customerId) {
          return NextResponse.json({ error: "customer_id required" }, { status: 400 });
        }
        const dateFrom = typeof body.date_from === "string" && body.date_from.trim() ? body.date_from.trim() : null;
        const dateTo = typeof body.date_to === "string" && body.date_to.trim() ? body.date_to.trim() : null;
        if (dateFrom && !isValidCalendarDate(dateFrom)) {
          return NextResponse.json({ error: "Invalid date_from (expected YYYY-MM-DD)" }, { status: 400 });
        }
        if (dateTo && !isValidCalendarDate(dateTo)) {
          return NextResponse.json({ error: "Invalid date_to (expected YYYY-MM-DD)" }, { status: 400 });
        }
        if (dateFrom && dateTo && dateFrom > dateTo) {
          return NextResponse.json({ error: "date_from cannot be after date_to" }, { status: 400 });
        }

        const { data, error } = await supabase.rpc("get_party_ledger", {
          p_customer_id: customerId,
          p_date_from: dateFrom,
          p_date_to: dateTo,
        });
        if (error) throw error;
        const result = data as { success?: boolean; code?: string; error?: string } | null;
        if (!result || result.success === false) {
          const status = result?.code === "CUSTOMER_NOT_FOUND" ? 404 : result?.code === "validation" ? 400 : 400;
          await recordUsage({ userId, agent: "audit", kind: "tool_call" });
          return NextResponse.json(
            {
              success: false,
              code: result?.code ?? "ledger_failed",
              error: result?.error ?? "Party ledger could not be loaded",
            },
            { status },
          );
        }

        await recordUsage({ userId, agent: "audit", kind: "tool_call" });
        return NextResponse.json(result);
      }

      default:
        return NextResponse.json({ error: `Unknown audit action: ${action}` }, { status: 400 });
    }
  } catch (e: unknown) {
    console.error(`[Audit action ${action}] error:`, e);
    return NextResponse.json(
      { success: false, error: extractErrorMessage(e), code: "audit_error" },
      { status: httpStatusForError(e) },
    );
  }
}
