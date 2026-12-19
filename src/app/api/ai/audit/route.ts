import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { gateAiAgent } from "@/lib/ai/flags";
import { checkDailyLimit, recordUsage, usageLimitResponse } from "@/lib/ai/usage";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/ai/audit
 * Audit agent actions — every number comes from the authoritative Postgres
 * RPCs (`generate_daily_audit_report`, `get_party_ledger`). The agent never
 * performs arithmetic itself; it surfaces RPC output and flags discrepancies
 * already computed by the database.
 *
 * Body: { action: "daily_report" | "list_reports" | "get_report" | "party_ledger", ... }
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
        const reportDate = typeof body.date === "string" ? body.date : new Date().toISOString().slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
          return NextResponse.json({ error: "Invalid date (expected YYYY-MM-DD)" }, { status: 400 });
        }

        const { data, error } = await supabase.rpc("generate_daily_audit_report", {
          p_report_date: reportDate,
        });
        if (error) throw error;
        const result = data as { success: boolean; code?: string; report?: unknown };
        // Fresh reports return the payload object; an already-stored report is
        // returned as the full row `{ ..., payload: {...} }`. Normalise both to
        // the payload so the UI always renders the same shape.
        const normalised =
          result?.report && typeof result.report === "object" && "payload" in result.report
            ? { ...result, report: (result.report as { payload?: unknown }).payload ?? result.report }
            : result;

        await recordUsage({ userId, agent: "audit", kind: "tool_call" });
        await logAudit({
          actorId: userId,
          action: "ai_audit_daily_report",
          entityType: "daily_audit_reports",
          details: { date: reportDate, code: result?.code ?? null },
        });

        return NextResponse.json(normalised);
      }

      case "list_reports": {
        const limit = Math.min(Number(body.limit ?? 30) || 30, 100);
        const { data, error } = await supabase
          .from("daily_audit_reports")
          .select("id, report_date, status, pdf_generated, excel_generated, created_at")
          .order("report_date", { ascending: false })
          .limit(limit);
        if (error) throw error;
        return NextResponse.json({ reports: data ?? [] });
      }

      case "get_report": {
        const reportDate = typeof body.date === "string" ? body.date : null;
        if (!reportDate || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
          return NextResponse.json({ error: "Invalid date (expected YYYY-MM-DD)" }, { status: 400 });
        }
        const { data, error } = await supabase
          .from("daily_audit_reports")
          .select("*")
          .eq("report_date", reportDate)
          .maybeSingle();
        if (error) throw error;
        if (!data) {
          return NextResponse.json({ error: "No report for that date — generate it first." }, { status: 404 });
        }
        return NextResponse.json({ report: data });
      }

      case "party_ledger": {
        const customerId = body.customer_id as string | undefined;
        if (!customerId) {
          return NextResponse.json({ error: "customer_id required" }, { status: 400 });
        }
        const dateFrom = typeof body.date_from === "string" && body.date_from ? body.date_from : null;
        const dateTo = typeof body.date_to === "string" && body.date_to ? body.date_to : null;

        const { data, error } = await supabase.rpc("get_party_ledger", {
          p_customer_id: customerId,
          p_date_from: dateFrom,
          p_date_to: dateTo,
        });
        if (error) throw error;

        await recordUsage({ userId, agent: "audit", kind: "tool_call" });
        return NextResponse.json(data);
      }

      default:
        return NextResponse.json({ error: `Unknown audit action: ${action}` }, { status: 400 });
    }
  } catch (e: unknown) {
    console.error(`[Audit action ${action}] error:`, e);
    const msg = e instanceof Error ? e.message : "Internal error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
