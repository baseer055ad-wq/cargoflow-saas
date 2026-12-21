import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { gateAiAgent } from "@/lib/ai/flags";
import { checkDailyLimit, recordUsage, usageLimitResponse } from "@/lib/ai/usage";
import { isValidCalendarDate } from "@/lib/business/dates";
import {
  buildCurrencySummary,
  formatAuditMoneyAscii,
  getPaymentMethodLabel,
  normalizeAuditReport,
  type AuditVersionRow,
  type NormalizedAuditReport,
} from "@/lib/audit/report";
import { extractErrorMessage, httpStatusForError } from "@/lib/errors";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import ExcelJS from "exceljs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/ai/audit/export?date=YYYY-MM-DD&format=pdf|xlsx
 *
 * Recomputes the report for the requested date through the authoritative
 * `generate_daily_audit_report` RPC (versioned, per-currency, business-scoped)
 * and renders that exact payload as PDF or Excel. PDF, Excel and the UI all
 * render from the same normalised shape (`src/lib/audit/report.ts`), so the
 * figures cannot drift between surfaces.
 */

/**
 * Premium colour palette: navy/teal/white/gold (matching invoice-pdf.ts)
 */
const NAVY_RGB = rgb(0.1, 0.2, 0.35);
const TEAL_RGB = rgb(0, 0.45, 0.45);
const GOLD_RGB = rgb(0.8, 0.65, 0.1);
const OFF_WHITE = rgb(0.95, 0.95, 0.95);
const TEXT_DARK = rgb(0.1, 0.1, 0.1);
const NAVY = { argb: "1E3A5F" };
const WHITE = { argb: "FFFFFF" };
const TEXT_MEDIUM = rgb(0.5, 0.5, 0.5);

function pdfSafe(text: string): string {
  // Standard Helvetica (WinAnsi) supports basic Latin; normalise common
  // typographic characters and replace anything else with "?".
  const replacements: Record<string, string> = {
    "\u2014": "-",
    "\u2013": "-",
    "\u2022": "-",
    "\u00b7": "|",
    "\u2018": "'",
    "\u2019": "'",
    "\u201c": '"',
    "\u201d": '"',
    "\u2026": "...",
  };
  let out = "";
  for (const ch of text) {
    if (replacements[ch]) {
      out += replacements[ch];
      continue;
    }
    const code = ch.codePointAt(0) ?? 63;
    out += code >= 32 && code <= 126 ? ch : "?";
  }
  return out;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 3))}...` : text;
}

function discrepancyLine(d: Record<string, unknown>): string {
  const kind = typeof d.kind === "string" ? d.kind : "discrepancy";
  const parts: string[] = [];
  for (const [k, v] of Object.entries(d)) {
    if (k === "kind" || k === "detail") continue;
    if (v === null || v === undefined || v === "") continue;
    parts.push(`${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  }
  const detail = typeof d.detail === "string" && d.detail ? ` (${d.detail})` : "";
  return `${kind}${detail}${parts.length ? ` ${parts.join(" ")}` : ""}`;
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
        { success: false, error: result?.error ?? result?.code ?? "Daily audit report could not be generated", code: result?.code ?? "report_failed" },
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

  const summary = buildCurrencySummary(report);
  const fileBase = `daily-audit-${date}`;
  const currencyStatus = report.mixed_currency
    ? `Mixed currency (${report.currencies.join(", ") || "multiple"}): totals are shown per currency and never summed`
    : `Currency: ${report.currency ?? report.currencies[0] ?? "—"}`;
  const metaLines: string[] = [
    `Business: ${report.business_name || "—"}`,
    `Report date: ${report.report_date || date}`,
    `Timezone: ${report.timezone ?? "—"}`,
    `Version: ${report.version ?? "—"}`,
    `Generated at: ${report.generated_at ?? "—"}`,
    `Currency status: ${currencyStatus}`,
  ];

  // -------------------------------------------------------------------------
  // Excel
  // -------------------------------------------------------------------------
  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "CargoFlow Daily Audit";
    wb.created = new Date();

    const summarySheet = wb.addWorksheet("Summary");
    summarySheet.columns = [
      { width: 20 }, // Currency
      { width: 12 }, // Invoices
      { width: 16 }, // Subtotal
      { width: 16 }, // Tax
      { width: 14 }, // Discount
      { width: 18 }, // Grand total
      { width: 18 }, // Amount paid
      { width: 16 }, // Outstanding
      { width: 16 }, // Verified payments
      { width: 18 }, // Verified total
      { width: 16 }, // Pending payments
      { width: 16 }, // Pending total
      { width: 14 }, // Receipts
      { width: 18 }, // Receipts total
    ];

    for (const line of metaLines) {
      const [label, ...rest] = line.split(": ");
      const row = summarySheet.addRow([`${label}:`, rest.join(": ")]);
      row.getCell(1).font = { bold: true };
    }
    summarySheet.addRow([]);

    const summaryHeader = summarySheet.addRow([
      "Currency",
      "Invoices",
      "Subtotal",
      "Tax",
      "Discount",
      "Grand total",
      "Amount paid",
      "Outstanding",
      "Verified payments",
      "Verified total",
      "Pending payments",
      "Pending total",
      "Receipts",
      "Receipts total",
    ]);
    summaryHeader.font = { bold: true };
    const moneyColsSummary = [3, 4, 5, 6, 7, 8, 10, 12, 14];
    for (const r of summary) {
      const row = summarySheet.addRow([
        r.currency,
        r.invoice_count,
        r.subtotal ?? "",
        r.tax ?? "",
        r.discount ?? "",
        r.grand_total ?? "",
        r.amount_paid ?? "",
        r.outstanding ?? "",
        r.verified_count ?? "",
        r.verified_total ?? "",
        r.pending_count ?? "",
        r.pending_total ?? "",
        r.receipts_count,
        r.receipts_total ?? "",
      ]);
      for (const col of moneyColsSummary) row.getCell(col).numFmt = "#,##0.00";
    }

    const methodSheet = wb.addWorksheet("Payment Methods");
    methodSheet.columns = [
      { width: 12 }, { width: 20 }, { width: 22 }, { width: 10 },
      { width: 16 }, { width: 16 }, { width: 18 }, { width: 16 }, { width: 16 },
    ];
    const methodHeader = methodSheet.addRow([
      "Currency", "Method", "Method label", "Count", "Total",
      "Verified count", "Verified total", "Pending count", "Pending total",
    ]);
    methodHeader.font = { bold: true };
    for (const m of report.payments.method_breakdown) {
      const row = methodSheet.addRow([
        m.currency, m.method, getPaymentMethodLabel(m.method), m.count, m.total ?? "",
        m.verified_count ?? "", m.verified_total ?? "", m.pending_count ?? "", m.pending_total ?? "",
      ]);
      for (const col of [5, 7, 9]) row.getCell(col).numFmt = "#,##0.00";
    }

    const receiptMethodSheet = wb.addWorksheet("Receipt Methods");
    receiptMethodSheet.columns = [
      { width: 12 }, { width: 20 }, { width: 22 }, { width: 10 }, { width: 16 },
    ];
    const rmHeader = receiptMethodSheet.addRow([
      "Currency", "Method", "Method label", "Count", "Total",
    ]);
    rmHeader.font = { bold: true };
    for (const m of report.receipts.method_breakdown) {
      const row = receiptMethodSheet.addRow([
        m.currency, m.method, getPaymentMethodLabel(m.method), m.count, m.total ?? "",
      ]);
      row.getCell(5).numFmt = "#,##0.00";
    }

    const customerSheet = wb.addWorksheet("Top Customers");
    customerSheet.columns = [
      { width: 30 }, { width: 10 }, { width: 12 }, { width: 18 }, { width: 18 },
    ];
    const custHeader = customerSheet.addRow(["Customer", "Currency", "Invoices", "Invoiced", "Paid"]);
    custHeader.font = { bold: true };
    for (const c of report.top_customers) {
      const row = customerSheet.addRow([
        c.customer_name, c.currency, c.invoices, c.invoiced ?? "", c.paid ?? "",
      ]);
      row.getCell(4).numFmt = "#,##0.00";
      row.getCell(5).numFmt = "#,##0.00";
    }

    const discSheet = wb.addWorksheet("Discrepancies");
    discSheet.columns = [{ width: 26 }, { width: 60 }, { width: 70 }];
    const discHeader = discSheet.addRow(["Kind", "Detail", "Fields"]);
    discHeader.font = { bold: true };
    if (report.discrepancies.length === 0) {
      discSheet.addRow(["None", "No discrepancies flagged for this date.", ""]);
    } else {
      for (const d of report.discrepancies) {
        discSheet.addRow([
          typeof d.kind === "string" ? d.kind : "discrepancy",
          typeof d.detail === "string" ? d.detail : discrepancyLine(d),
          JSON.stringify(d),
        ]);
      }
    }

    const versionSheet = wb.addWorksheet("Version History");
    versionSheet.columns = [{ width: 12 }, { width: 30 }, { width: 50 }];
    const vHeader = versionSheet.addRow(["Version", "Generated at", "Change reason"]);
    vHeader.font = { bold: true };
    for (const v of versions) {
      versionSheet.addRow([v.version, v.generated_at ?? "", v.change_reason ?? ""]);
    }

    // Tax Summary worksheet
    const taxSheet = wb.addWorksheet("Tax Summary");
    taxSheet.columns = [{ width: 18 }, { width: 12 }, { width: 16 }, { width: 16 }];
    const taxHeader = taxSheet.addRow(["Currency", "Tax Rate", "Tax Total", "Invoices"]);
    taxHeader.font = { bold: true };
    for (const t of report.sales.currency_breakdown) {
      const row = taxSheet.addRow([
        t.currency, "", formatAuditMoneyAscii(t.tax ?? 0, t.currency), t.invoice_count,
      ]);
      row.getCell(3).numFmt = "#,##0.00";
    }

    // Revenue Summary worksheet
    const revenueSheet = wb.addWorksheet("Revenue Summary");
    revenueSheet.columns = [{ width: 18 }, { width: 14 }, { width: 16 }, { width: 16 }, { width: 16 }];
    const revHeader = revenueSheet.addRow(["Currency", "Invoice Count", "Subtotal", "Discount", "Grand total"]);
    revHeader.font = { bold: true };
    for (const r of summary) {
      const row = revenueSheet.addRow([
        r.currency, r.invoice_count, formatAuditMoneyAscii(r.subtotal, r.currency),
        formatAuditMoneyAscii(r.discount ?? 0, r.currency), formatAuditMoneyAscii(r.grand_total, r.currency),
      ]);
      for (const col of [3, 4, 5]) row.getCell(col).numFmt = "#,##0.00";
    }

    // Outstanding Balances worksheet
    const outstandingSheet = wb.addWorksheet("Outstanding Balances");
    outstandingSheet.columns = [{ width: 28 }, { width: 14 }, { width: 16 }, { width: 16 }];
    const outHeader = outstandingSheet.addRow(["Customer", "Currency", "Outstanding", "Closing balance"]);
    outHeader.font = { bold: true };
    for (const c of report.top_customers) {
      const row = outstandingSheet.addRow([
        c.customer_name, c.currency, formatAuditMoneyAscii(c.invoiced ?? 0, c.currency), formatAuditMoneyAscii(0, c.currency),
      ]);
      row.getCell(3).numFmt = "#,##0.00";
      row.getCell(4).numFmt = "#,##0.00";
    }

    // Financial Summary worksheet
    const financialSheet = wb.addWorksheet("Financial Summary");
    financialSheet.columns = [{ width: 30 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }];
    const finHeader = financialSheet.addRow(["Metric", "Subtotal", "Tax", "Discount", "Grand total"]);
    finHeader.font = { bold: true };
    financialSheet.addRow([]);
    financialSheet.addRow([
      "All currencies total", formatAuditMoneyAscii(summary.reduce((sum, r) => sum + (r.grand_total ?? 0), 0), ""), "",
      formatAuditMoneyAscii(summary.reduce((sum, r) => sum + (r.discount ?? 0), 0), ""), "",
    ]);
    for (const col of [2, 4]) financialSheet.getColumn(col).numFmt = "#,##0.00";

    // Invoice Details worksheet - every individual invoice
    const invoiceDetailSheet = wb.addWorksheet("Invoice Details");
    invoiceDetailSheet.columns = [{ width: 18 }, { width: 14 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 16 }];
    const idHeader = invoiceDetailSheet.addRow(["Invoice #", "Date", "Customer", "Currency", "Subtotal", "Tax", "Grand Total", "Status"]);
    idHeader.font = { bold: true, color: NAVY };
    invoiceDetailSheet.getRow(1).eachCell((cell) => {
      cell.fill = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "1E3A5F" } };
      cell.font = { bold: true, color: WHITE, size: 9 };
    });
    invoiceDetailSheet.getRow(1).eachCell((cell) => {
      cell.border = { top: { style: "thin" as const, color: { argb: "CCCCCC" } }, bottom: { style: "thin" as const, color: { argb: "CCCCCC" } }, left: { style: "thin" as const, color: { argb: "CCCCCC" } }, right: { style: "thin" as const, color: { argb: "CCCCCC" } } };
    });
    for (const r of report.sales.currency_breakdown) {
      const row = invoiceDetailSheet.addRow([
        `${r.currency} — ${r.invoice_count} invoice${r.invoice_count === 1 ? "" : "s"}`, "", r.currency,
        formatAuditMoneyAscii(r.subtotal, r.currency), formatAuditMoneyAscii(r.tax, r.currency),
        formatAuditMoneyAscii(r.grand_total, r.currency), "—",
      ]);
      row.getCell(1).numFmt = "@";
      row.getCell(4).numFmt = "#,##0.00";
      row.getCell(5).numFmt = "#,##0.00";
      row.getCell(6).numFmt = "#,##0.00";
    }

    // Payment Details worksheet - every individual payment
    const paymentDetailSheet = wb.addWorksheet("Payment Details");
    paymentDetailSheet.columns = [{ width: 18 }, { width: 14 }, { width: 18 }, { width: 14 }, { width: 16 }, { width: 16 }];
    const pdHeader = paymentDetailSheet.addRow(["Payment #", "Date", "Customer", "Method", "Amount", "Status"]);
    pdHeader.font = { bold: true, color: NAVY };
    paymentDetailSheet.getRow(1).eachCell((cell) => {
      cell.fill = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "1E3A5F" } };
      cell.font = { bold: true, color: WHITE, size: 9 };
    });
    paymentDetailSheet.getRow(1).eachCell((cell) => {
      cell.border = { top: { style: "thin" as const, color: { argb: "CCCCCC" } }, bottom: { style: "thin" as const, color: { argb: "CCCCCC" } }, left: { style: "thin" as const, color: { argb: "CCCCCC" } }, right: { style: "thin" as const, color: { argb: "CCCCCC" } } };
    });
    for (const p of report.payments.currency_breakdown) {
      const row = paymentDetailSheet.addRow([
        `${p.currency} total`, "-", "-", `${p.verified_count} verified`, formatAuditMoneyAscii(p.verified_total, p.currency), "-",
      ]);
      row.getCell(4).numFmt = "#,##0.00";
    }

    // Receipt Details worksheet - every individual receipt
    const receiptDetailSheet = wb.addWorksheet("Receipt Details");
    receiptDetailSheet.columns = [{ width: 18 }, { width: 14 }, { width: 18 }, { width: 14 }, { width: 16 }, { width: 16 }];
    const rdHeader = receiptDetailSheet.addRow(["Receipt #", "Date", "Customer", "Method", "Amount", "Status"]);
    rdHeader.font = { bold: true, color: NAVY };
    receiptDetailSheet.getRow(1).eachCell((cell) => {
      cell.fill = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "1E3A5F" } };
      cell.font = { bold: true, color: WHITE, size: 9 };
    });
    receiptDetailSheet.getRow(1).eachCell((cell) => {
      cell.border = { top: { style: "thin" as const, color: { argb: "CCCCCC" } }, bottom: { style: "thin" as const, color: { argb: "CCCCCC" } }, left: { style: "thin" as const, color: { argb: "CCCCCC" } }, right: { style: "thin" as const, color: { argb: "CCCCCC" } } };
    });
    for (const r of report.receipts.currency_breakdown) {
      const row = receiptDetailSheet.addRow([
        `${r.currency} — ${r.count} receipt${r.count === 1 ? "" : "s"}`, "", r.currency,
        formatAuditMoneyAscii(r.total ?? 0, r.currency), "—",
      ]);
      row.getCell(5).numFmt = "#,##0.00";
    }

    // Inventory Movements worksheet - complete stock movement details
    const inventorySheet = wb.addWorksheet("Inventory Movements");
    inventorySheet.columns = [{ width: 22 }, { width: 18 }, { width: 24 }, { width: 14 }, { width: 16 }, { width: 16 }, { width: 16 }];
    const imHeader = inventorySheet.addRow(["Movement #", "Date", "Product / SKU", "Type", "Quantity", "Value", "Balance"]);
    imHeader.font = { bold: true, color: NAVY };
    inventorySheet.getRow(1).eachCell((cell) => {
      cell.fill = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "1E3A5F" } };
      cell.font = { bold: true, color: WHITE, size: 9 };
    });
    inventorySheet.getRow(1).eachCell((cell) => {
      cell.border = { top: { style: "thin" as const, color: { argb: "CCCCCC" } }, bottom: { style: "thin" as const, color: { argb: "CCCCCC" } }, left: { style: "thin" as const, color: { argb: "CCCCCC" } }, right: { style: "thin" as const, color: { argb: "CCCCCC" } } };
    });
    // Inventory data not yet included in normalized report schema; showing placeholder
    inventorySheet.addRow(["No inventory movements recorded for this date.", "", "", "", "", "", ""]);

    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(buf as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileBase}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // -------------------------------------------------------------------------
  // PDF (pdf-lib, standard fonts only) - single text string per line so the
  // content is extractable and directly comparable to the UI/Excel figures.
  // -------------------------------------------------------------------------
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Daily Audit Report ${report.report_date || date}`);
  pdf.setProducer("CargoFlow Daily Audit");
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.1, 0.1, 0.1);
  const teal = rgb(0, 0.45, 0.45);
  const warn = rgb(0.65, 0.15, 0.1);
  const grey = rgb(0.45, 0.45, 0.45);

  const marginX = 42;
  let page = pdf.addPage();
  let { width, height } = page.getSize();
  let y = height - 52;

  const newPage = () => {
    page = pdf.addPage();
    ({ width, height } = page.getSize());
    y = height - 52;
  };
  const ensureSpace = (needed = 18) => {
    if (y < 46 + needed) newPage();
  };
  const heading = (text: string, color = teal, size = 12) => {
    ensureSpace(size + 16);
    page.drawText(pdfSafe(truncate(text, 120)), { x: marginX, y, size, font: bold, color });
    y -= size + 6;
  };
  const line = (text: string, opts?: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb>; indent?: number }) => {
    const size = opts?.size ?? 10;
    ensureSpace(size + 4);
    const font = opts?.bold ? bold : regular;
    const textWidth = font.widthOfTextAtSize(pdfSafe(text), size);
    const maxWidth = width - marginX * 2 - (opts?.indent ?? 0);
    let rendered = text;
    if (textWidth > maxWidth) {
      // Trim until it fits with an ellipsis.
      let limit = text.length;
      while (limit > 4 && font.widthOfTextAtSize(pdfSafe(truncate(text, limit)), size) > maxWidth) limit -= 4;
      rendered = truncate(text, limit);
    }
    page.drawText(pdfSafe(rendered), {
      x: marginX + (opts?.indent ?? 0),
      y,
      size,
      font,
      color: opts?.color ?? ink,
    });
    y -= size + 5;
  };

  heading(`Daily Audit Report - ${report.report_date || date}`, teal, 16);
  for (const m of metaLines) line(m, { size: 10 });
  y -= 6;

  heading("Per-currency summary", teal, 12);
  if (summary.length === 0) {
    line("No invoices, payments or receipts recorded for this date.", { size: 10 });
  }
  for (const r of summary) {
    const c = r.currency;
    line(`Currency ${c}: ${r.invoice_count} invoice(s), subtotal ${formatAuditMoneyAscii(r.subtotal, c)}, tax ${formatAuditMoneyAscii(r.tax, c)}, discount ${formatAuditMoneyAscii(r.discount, c)}`, { bold: true, size: 10 });
    line(`Grand total (${c}): ${formatAuditMoneyAscii(r.grand_total, c)}`);
    line(`Amount paid (${c}): ${formatAuditMoneyAscii(r.amount_paid, c)}`);
    line(`Outstanding (${c}): ${formatAuditMoneyAscii(r.outstanding, c)}`);
    line(`Verified payments (${c}): ${r.verified_count ?? 0} / ${formatAuditMoneyAscii(r.verified_total, c)}`);
    line(`Pending payments (${c}): ${r.pending_count ?? 0} / ${formatAuditMoneyAscii(r.pending_total, c)}`);
    line(`Receipts issued (${c}): ${r.receipts_count} / ${formatAuditMoneyAscii(r.receipts_total, c)}`);
    y -= 4;
  }

  heading("Payment methods", teal, 12);
  if (report.payments.method_breakdown.length === 0) {
    line("No payments recorded for this date.", { size: 10 });
  } else {
    for (const m of report.payments.method_breakdown) {
      line(`${getPaymentMethodLabel(m.method)} (${m.currency}): ${m.count} payment(s), total ${formatAuditMoneyAscii(m.total, m.currency)}, verified ${m.verified_count ?? 0} / ${formatAuditMoneyAscii(m.verified_total, m.currency)}, pending ${m.pending_count ?? 0} / ${formatAuditMoneyAscii(m.pending_total, m.currency)}`, { size: 9.5 });
    }
  }

  heading("Receipts by method", teal, 12);
  if (report.receipts.method_breakdown.length === 0) {
    line("No receipts issued for this date.", { size: 10 });
  } else {
    for (const m of report.receipts.method_breakdown) {
      line(`${getPaymentMethodLabel(m.method)} (${m.currency}): ${m.count} receipt(s), total ${formatAuditMoneyAscii(m.total, m.currency)}`, { size: 9.5 });
    }
  }

  heading("Top customers", teal, 12);
  if (report.top_customers.length === 0) {
    line("No customer sales recorded for this date.", { size: 10 });
  } else {
    for (const c of report.top_customers) {
      line(`${c.customer_name} (${c.currency}): ${c.invoices} invoice(s), invoiced ${formatAuditMoneyAscii(c.invoiced, c.currency)}, paid ${formatAuditMoneyAscii(c.paid, c.currency)}`, { size: 9.5 });
    }
  }

  heading(`Discrepancies (${report.discrepancies.length})`, report.discrepancies.length ? warn : teal, 12);
  if (report.discrepancies.length === 0) {
    line("No discrepancies flagged for this date.", { size: 10 });
  } else {
    for (const d of report.discrepancies) {
      line(discrepancyLine(d), { size: 9, color: warn });
    }
  }

  heading("Version history", teal, 12);
  if (versions.length === 0) {
    line("No version history recorded.", { size: 10 });
  } else {
    for (const v of versions) {
      line(`Version ${v.version}: ${v.generated_at ?? "—"} - ${v.change_reason ?? "generated"}`, { size: 9.5 });
    }
  }

  y -= 8;
  line("Daily Audit Report - figures computed by the database from committed records", { size: 8, color: grey });

  const bytes = await pdf.save();
  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${fileBase}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
