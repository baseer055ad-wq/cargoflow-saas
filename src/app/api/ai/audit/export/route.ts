import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { gateAiAgent } from "@/lib/ai/flags";
import { checkDailyLimit, recordUsage, usageLimitResponse } from "@/lib/ai/usage";
import { logAudit } from "@/lib/audit";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import ExcelJS from "exceljs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/ai/audit/export?date=YYYY-MM-DD&format=pdf|xlsx
 * Renders a STORED daily audit report as PDF or Excel. This is deterministic
 * formatting of DB-computed figures — no AI model involvement, no recomputed
 * math. If the report for the date has not been generated, 404.
 */

interface ReportPayload {
  report_date?: string;
  business_name?: string;
  timezone?: string;
  sales?: { invoice_count?: number; total?: number };
  payments?: { verified_count?: number; verified_total?: number; pending_count?: number; pending_total?: number };
  receipts?: { count?: number };
  top_customers?: Array<{ customer_name?: string; invoices?: number; invoiced?: number; total?: number }>;
  discrepancies?: Array<Record<string, unknown>>;
}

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
  const date = searchParams.get("date") ?? "";
  const format = (searchParams.get("format") ?? "pdf").toLowerCase();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Invalid date (expected YYYY-MM-DD)" }, { status: 400 });
  }
  if (format !== "pdf" && format !== "xlsx") {
    return NextResponse.json({ error: "format must be pdf or xlsx" }, { status: 400 });
  }

  const exportCheck = await checkDailyLimit(userId, "tool_call", 50);
  if (!exportCheck.allowed) return usageLimitResponse("tool_call", exportCheck);

  const supabase = await createClient();
  const { data: reportRow, error } = await supabase
    .from("daily_audit_reports")
    .select("payload, status")
    .eq("report_date", date)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!reportRow || reportRow.status !== "generated") {
    return NextResponse.json({ error: "No generated report for that date — generate it first." }, { status: 404 });
  }

  const payload = reportRow.payload as ReportPayload;
  await recordUsage({ userId, agent: "audit", kind: "tool_call" });
  await logAudit({
    actorId: userId,
    action: "ai_audit_export",
    entityType: "daily_audit_reports",
    details: { date, format },
  });

  const fileBase = `daily-audit-${date}`;

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet(`Audit ${date}`);
    sheet.columns = [
      { header: "Metric", key: "metric", width: 32 },
      { header: "Value", key: "value", width: 28 },
    ];
    sheet.getRow(1).font = { bold: true };
    const rows: Array<[string, string | number]> = [
      ["Business", payload.business_name ?? ""],
      ["Report date", payload.report_date ?? date],
      ["Invoices", payload.sales?.invoice_count ?? 0],
      ["Invoice total", Number(payload.sales?.total ?? 0)],
      ["Verified payments", payload.payments?.verified_count ?? 0],
      ["Verified total", Number(payload.payments?.verified_total ?? 0)],
      ["Pending payments", payload.payments?.pending_count ?? 0],
      ["Pending total", Number(payload.payments?.pending_total ?? 0)],
      ["Receipts issued", payload.receipts?.count ?? 0],
    ];
    for (const r of rows) sheet.addRow(r);
    sheet.getRows(2, rows.length)?.forEach((row) => {
      if (typeof row.getCell(2).value === "number" && Number.isFinite(Number(row.getCell(2).value))) {
        row.getCell(2).numFmt = "#,##0.00";
      }
    });
    if ((payload.top_customers ?? []).length) {
      sheet.addRow([]);
      sheet.addRow(["Top customers"]).font = { bold: true };
      sheet.addRow(["Customer", "Invoices", "Total"]);
      for (const c of payload.top_customers ?? []) {
        sheet.addRow([c.customer_name ?? "", c.invoices ?? 0, Number(c.invoiced ?? c.total ?? 0)]);
      }
    }
    if ((payload.discrepancies ?? []).length) {
      sheet.addRow([]);
      sheet.addRow(["Discrepancies"]).font = { bold: true };
      for (const d of payload.discrepancies ?? []) {
        sheet.addRow([Object.entries(d).map(([k, v]) => `${k}: ${String(v)}`).join(" | ")]);
      }
    }
    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileBase}.xlsx"`,
      },
    });
  }

  // PDF (pdf-lib, standard fonts only)
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  const { width, height } = page.getSize();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.1, 0.1, 0.1);
  const teal = rgb(0, 0.5, 0.5);

  let y = height - 60;
  page.drawText(`Daily Audit Report — ${payload.report_date ?? date}`, { x: 50, y, size: 16, font: bold, color: teal });
  y -= 22;
  page.drawText(payload.business_name ?? "", { x: 50, y, size: 11, font: regular, color: ink });
  y -= 28;

  const line = (label: string, value: string) => {
    page.drawText(label, { x: 50, y, size: 11, font: regular, color: ink });
    page.drawText(value, { x: 280, y, size: 11, font: bold, color: ink });
    y -= 20;
  };
  line("Invoices", String(payload.sales?.invoice_count ?? 0));
  line("Invoice total", (Number(payload.sales?.total ?? 0)).toFixed(2));
  line("Verified payments", String(payload.payments?.verified_count ?? 0));
  line("Verified total", (Number(payload.payments?.verified_total ?? 0)).toFixed(2));
  line("Pending payments", String(payload.payments?.pending_count ?? 0));
  line("Pending total", (Number(payload.payments?.pending_total ?? 0)).toFixed(2));
  line("Receipts issued", String(payload.receipts?.count ?? 0));

  const top = payload.top_customers ?? [];
  if (top.length) {
    y -= 12;
    page.drawText("Top customers", { x: 50, y, size: 12, font: bold, color: teal });
    y -= 18;
    for (const c of top.slice(0, 8)) {
      page.drawText(`${c.customer_name ?? "—"} — ${c.invoices ?? 0} invoice(s), ${(Number(c.invoiced ?? c.total ?? 0)).toFixed(2)}`, {
        x: 58, y, size: 10, font: regular, color: ink,
      });
      y -= 16;
    }
  }

  const disc = payload.discrepancies ?? [];
  if (disc.length) {
    y -= 12;
    page.drawText(`Discrepancies (${disc.length})`, { x: 50, y, size: 12, font: bold, color: rgb(0.7, 0.2, 0.1) });
    y -= 18;
    for (const d of disc.slice(0, 8)) {
      const text = Object.entries(d).map(([k, v]) => `${k}: ${String(v)}`).join(" · ").slice(0, 95);
      page.drawText(text, { x: 58, y, size: 9, font: regular, color: ink });
      y -= 14;
    }
  }

  y -= 20;
  page.drawText("Generated by CargoFlow Audit Agent — figures computed by the database, not AI.", {
    x: 50, y, size: 8, font: regular, color: rgb(0.45, 0.45, 0.45),
  });

  const bytes = await pdf.save();
  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${fileBase}.pdf"`,
    },
  });
}
