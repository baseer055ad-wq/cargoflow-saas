import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { extractErrorMessage, httpStatusForError } from "@/lib/errors";
import { formatAuditMoneyAscii } from "@/lib/audit/report";
import ExcelJS from "exceljs";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface LedgerExportRow {
  date: string;
  kind: "invoice" | "payment";
  ref: string;
  currency: string;
  debit: number;
  credit: number;
  balance: number;
  method?: string | null;
  description?: string | null;
}

interface LedgerExportSection {
  currency: string;
  opening_balance: number;
  closing_balance: number;
  current_outstanding: number;
  discrepancies: number;
  rows: LedgerExportRow[];
}

interface LedgerExport {
  customer_name: string;
  customer_company_name?: string | null;
  currency: string;
  opening_balance: number;
  closing_balance: number;
  current_outstanding: number;
  discrepancies: number;
  rows: LedgerExportRow[];
  sections: LedgerExportSection[];
}

function getPaymentMethodLabel(method: string): string {
  const labels: Record<string, string> = {
    "cash": "Cash", "card": "Card", "bank_transfer": "Bank Transfer", "mobile": "Mobile Payment",
    "upi": "UPI", "check": "Check", "other": "Other",
  };
  return labels[method] || method;
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function normalizeRow(r: Record<string, unknown>): LedgerExportRow {
  return {
    date: String(r.date ?? ""),
    kind: r.kind === "payment" ? "payment" : "invoice",
    ref: String(r.ref ?? ""),
    currency: String(r.currency ?? ""),
    debit: toNumber(r.debit),
    credit: toNumber(r.credit),
    balance: toNumber(r.balance),
    method: (r.method as string | null | undefined) ?? null,
    description: (r.description as string | null | undefined) ?? null,
  };
}

/**
 * get_party_ledger returns a currency-aware v2 payload:
 *   { customer, ledgers: [{ currency, opening_balance, closing_balance,
 *       current_outstanding, discrepancy, rows }], mixed_currency, ... }
 * Older flat payloads ({ customer_name, currency, rows, ... }) are still accepted.
 */
function buildLedger(data: Record<string, unknown> | null): LedgerExport {
  const raw = (data ?? {}) as Record<string, any>;
  const customer = raw.customer ?? {};
  const customerName = String(customer.customer_name || raw.customer_name || "Customer");
  const companyName = customer.company_name || raw.customer_company_name || null;

  const rawSections: Record<string, any>[] =
    Array.isArray(raw.ledgers) && raw.ledgers.length > 0
      ? raw.ledgers
      : [
          {
            currency: raw.currency || (Array.isArray(raw.rows) && raw.rows[0]?.currency) || "PKR",
            opening_balance: raw.opening_balance,
            closing_balance: raw.closing_balance,
            current_outstanding: raw.current_outstanding,
            discrepancy: raw.discrepancy ?? raw.discrepancies,
            rows: Array.isArray(raw.rows) ? raw.rows : [],
          },
        ];

  const sections: LedgerExportSection[] = rawSections.map((s) => ({
    currency: String(s.currency || raw.currency || "PKR"),
    opening_balance: toNumber(s.opening_balance),
    closing_balance: toNumber(s.closing_balance),
    current_outstanding: toNumber(s.current_outstanding),
    discrepancies: toNumber(s.discrepancy ?? s.discrepancies ?? raw.discrepancy),
    rows: (Array.isArray(s.rows) ? s.rows : []).map(normalizeRow),
  }));

  const rows = sections.flatMap((s) =>
    s.rows.map((r) => ({ ...r, currency: r.currency || s.currency })),
  );
  const primary = sections[0];

  return {
    customer_name: customerName,
    customer_company_name: companyName,
    currency: primary.currency,
    opening_balance: primary.opening_balance,
    closing_balance: primary.closing_balance,
    current_outstanding: primary.current_outstanding,
    discrepancies: sections.reduce((sum, s) => sum + s.discrepancies, 0),
    rows,
    sections,
  };
}

function sanitizeFilename(name: string): string {
  const ascii = name
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/["\\/:*?<>|]+/g, "")
    .trim();
  return (ascii || "customer").replace(/\s+/g, "-");
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const customerId = searchParams.get("customer_id") || "";
  const dateFrom = searchParams.get("date_from") || "";
  const dateTo = searchParams.get("date_to") || "";
  const format = (searchParams.get("format") || "pdf").toLowerCase();

  if (format !== "pdf" && format !== "xlsx") {
    return NextResponse.json({ error: "format must be pdf or xlsx" }, { status: 400 });
  }

  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createClient();

  try {
    // Get party ledger data
    const { data, error } = await supabase.rpc("get_party_ledger", {
      p_customer_id: customerId,
      p_date_from: dateFrom || null,
      p_date_to: dateTo || null,
    });

    if (error) throw error;

    if (data && (data as { success?: boolean }).success === false) {
      const code = (data as { code?: string }).code;
      return NextResponse.json(
        { error: (data as { error?: string }).error || "Party ledger could not be loaded" },
        { status: code === "CUSTOMER_NOT_FOUND" ? 404 : 400 },
      );
    }

    const ledger = buildLedger(data as Record<string, unknown> | null);

    if (format === "pdf") {
      return await exportLedgerPDF(ledger);
    }
    return await exportLedgerExcel(ledger);
  } catch (e: unknown) {
    console.error("[Ledger export] error:", e);
    return NextResponse.json(
      { error: extractErrorMessage(e, "Could not generate ledger export") },
      { status: httpStatusForError(e) },
    );
  }
}

// ---- PDF export ----

const pdfSafe = (txt: string) => {
  const replacements: Record<string, string> = {
    "\u2014": "-", "\u2013": "-", "\u2022": "-",
    "\u00b7": "|", "\u2018": "'", "\u2019": "'",
    "\u201c": '"', "\u201d": '"', "\u2026": "...",
  };
  let out = "";
  for (const ch of txt) {
    if (replacements[ch]) { out += replacements[ch]; continue; }
    const code = ch.codePointAt(0) ?? 63;
    out += code >= 32 && code <= 126 ? ch : "?";
  }
  return out;
};

const truncateText = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, Math.max(0, max - 3))}...` : text;

const formatAmount = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fitText(text: string, font: any, size: number, maxWidth: number): string {
  const safe = pdfSafe(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  let limit = safe.length;
  while (limit > 4 && font.widthOfTextAtSize(`${safe.slice(0, limit)}...`, size) > maxWidth) limit -= 1;
  return `${safe.slice(0, limit)}...`;
}

async function exportLedgerPDF(ledger: LedgerExport) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Party Ledger ${ledger.customer_name}`);
  pdf.setProducer("CargoFlow Ledger Export");
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const NAVY = rgb(0.1, 0.2, 0.35);
  const TEAL = rgb(0, 0.45, 0.45);
  const INK = rgb(0.1, 0.1, 0.1);
  const GREY = rgb(0.45, 0.45, 0.45);
  const WHITE = rgb(1, 1, 1);
  const ROW_ALT = rgb(0.95, 0.96, 0.97);
  const marginX = 42;
  let page = pdf.addPage();
  let { width, height } = page.getSize();
  let y = height - 52;
  const contentWidth = width - marginX * 2;

  const newPage = () => {
    page = pdf.addPage();
    ({ width, height } = page.getSize());
    y = height - 52;
  };
  const ensureSpace = (needed = 18) => {
    if (y < 52 + needed) newPage();
  };
  const heading = (text: string, size = 12, color = TEAL) => {
    ensureSpace(size + 16);
    page.drawText(fitText(text, bold, size, contentWidth), { x: marginX, y, size, font: bold, color });
    y -= size + 6;
  };
  const drawLine = (text: string, opts?: { bold?: boolean; size?: number; color?: any }) => {
    const size = opts?.size ?? 9.5;
    ensureSpace(size + 4);
    const font = opts?.bold ? bold : regular;
    page.drawText(fitText(text, font, size, contentWidth), {
      x: marginX, y, size, font, color: opts?.color ?? INK,
    });
    y -= size + 5;
  };

  // Title + customer header
  heading(`Party Ledger - ${ledger.customer_name}`, 16, TEAL);
  drawLine(
    `Customer: ${ledger.customer_name}${ledger.customer_company_name ? ` (${ledger.customer_company_name})` : ""}`,
    { size: 10 },
  );
  drawLine(
    `Currencies: ${ledger.sections.map((s) => s.currency).join(", ") || ledger.currency} | Transactions: ${ledger.rows.length} | Discrepancies: ${ledger.discrepancies}`,
    { size: 9.5, color: GREY },
  );
  y -= 6;

  const headers = ["Date", "Kind", "Ref", "Currency", "Debit", "Credit", "Balance", "Details"];
  const colWidths = [52, 42, 52, 42, 58, 58, 58, 166];
  const offsets = colWidths.map((_, i) => colWidths.slice(0, i).reduce((sum, w) => sum + w, 0));

  const drawTableHeader = () => {
    ensureSpace(24);
    page.drawRectangle({ x: marginX, y: y - 4, width: contentWidth, height: 16, color: NAVY });
    for (let i = 0; i < headers.length; i++) {
      const maxW = colWidths[i] - 6;
      page.drawText(fitText(headers[i], bold, 8, maxW), {
        x: marginX + offsets[i] + 3,
        y: y,
        size: 8,
        font: bold,
        color: WHITE,
      });
    }
    y -= 20;
  };

  for (const section of ledger.sections) {
    ensureSpace(80);
    page.drawText(pdfSafe(`Currency: ${section.currency}`), {
      x: marginX, y, size: 11, font: bold, color: NAVY,
    });
    y -= 15;
    drawLine(
      `Opening balance: ${formatAuditMoneyAscii(section.opening_balance, section.currency)} | Closing balance: ${formatAuditMoneyAscii(section.closing_balance, section.currency)} | Current outstanding: ${formatAuditMoneyAscii(section.current_outstanding, section.currency)} | Discrepancies: ${section.discrepancies}`,
      { size: 9 },
    );
    y -= 2;
    drawTableHeader();

    if (section.rows.length === 0) {
      drawLine("No ledger transactions for this currency in the selected period.", { size: 9, color: GREY });
    } else {
      let rowIndex = 0;
      for (const row of section.rows) {
        if (y < 58) {
          newPage();
          drawTableHeader();
        }
        const detail = row.method
          ? `${getPaymentMethodLabel(row.method)} ${row.description || ""}`.trim()
          : (row.description || "");
        const cells = [
          row.date,
          row.kind,
          row.ref,
          row.currency || section.currency,
          formatAmount(row.debit),
          formatAmount(row.credit),
          formatAmount(row.balance),
          detail,
        ];
        if (rowIndex % 2 === 0) {
          page.drawRectangle({ x: marginX, y: y - 3, width: contentWidth, height: 12, color: ROW_ALT });
        }
        for (let i = 0; i < cells.length; i++) {
          const maxW = colWidths[i] - 6;
          page.drawText(fitText(cells[i], regular, 7.5, maxW), {
            x: marginX + offsets[i] + 3,
            y,
            size: 7.5,
            font: regular,
            color: INK,
          });
        }
        y -= 12;
        rowIndex++;
      }
    }
    y -= 8;
  }

  // Footers on all pages
  const pages = pdf.getPages();
  pages.forEach((p, idx) => {
    const { width: pw } = p.getSize();
    p.drawText(`Page ${idx + 1} of ${pages.length}`, { x: marginX, y: 30, size: 8, font: regular, color: GREY });
    p.drawText("CargoFlow Party Ledger", { x: pw - marginX - 100, y: 30, size: 8, font: regular, color: GREY });
  });

  const bytes = await pdf.save();
  const filename = `ledger-${sanitizeFilename(ledger.customer_name)}.pdf`;
  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

// ---- Excel export ----

async function exportLedgerExcel(ledger: LedgerExport) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CargoFlow Ledger Export";
  workbook.created = new Date();

  const NAVY = { argb: "1E3A5F" };
  const WHITE = { argb: "FFFFFF" };

  // --- Summary Section ---
  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [
    { width: 34 }, { width: 26 }, { width: 26 }, { width: 26 },
  ];
  const titleRow = summarySheet.addRow([`Party Ledger - ${ledger.customer_name}`]);
  titleRow.getCell(1).font = { bold: true, size: 14, color: NAVY };
  summarySheet.addRow([
    ledger.customer_company_name ? `Company: ${ledger.customer_company_name}` : "",
    `Currencies: ${ledger.sections.map((s) => s.currency).join(", ") || ledger.currency}`,
    `Discrepancies: ${ledger.discrepancies}`,
    "",
  ]);
  summarySheet.addRow([]);
  const sumHeader = summarySheet.addRow(["Currency", "Opening balance", "Closing balance", "Current outstanding"]);
  sumHeader.eachCell((cell) => {
    cell.font = { bold: true, color: WHITE, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: NAVY };
    cell.border = {
      top: { style: "thin", color: { argb: "CCCCCC" } },
      bottom: { style: "thin", color: { argb: "CCCCCC" } },
      left: { style: "thin", color: { argb: "CCCCCC" } },
      right: { style: "thin", color: { argb: "CCCCCC" } },
    };
  });
  for (const s of ledger.sections) {
    const row = summarySheet.addRow([
      s.currency, s.opening_balance, s.closing_balance, s.current_outstanding,
    ]);
    row.getCell(1).font = { bold: true };
    for (const col of [2, 3, 4]) row.getCell(col).numFmt = "#,##0.00";
  }

  // --- Transaction Details ---
  const detailSheet = workbook.addWorksheet("Transaction Details");
  detailSheet.columns = [
    { width: 16 }, { width: 12 }, { width: 18 }, { width: 12 },
    { width: 18 }, { width: 18 }, { width: 18 }, { width: 36 },
  ];
  const detailHeaderRow = detailSheet.getRow(1);
  const detailHeaders = ["Date", "Kind", "Ref", "Currency", "Debit", "Credit", "Balance", "Details"];
  detailHeaders.forEach((h, i) => {
    const cell = detailHeaderRow.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true, color: WHITE, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: NAVY };
    cell.border = {
      top: { style: "thin", color: { argb: "CCCCCC" } },
      bottom: { style: "thin", color: { argb: "CCCCCC" } },
      left: { style: "thin", color: { argb: "CCCCCC" } },
      right: { style: "thin", color: { argb: "CCCCCC" } },
    };
  });

  let row = 2;
  for (const section of ledger.sections) {
    for (const r of section.rows) {
      const details = r.method
        ? `${getPaymentMethodLabel(r.method)} ${r.description || ""}`.trim()
        : (r.description || "");
      const target = detailSheet.getRow(row);
      target.getCell(1).value = r.date;
      target.getCell(2).value = r.kind;
      target.getCell(3).value = r.ref;
      target.getCell(4).value = r.currency || section.currency;
      target.getCell(5).value = r.debit;
      target.getCell(6).value = r.credit;
      target.getCell(7).value = r.balance;
      target.getCell(8).value = details;

      target.getCell(5).numFmt = "#,##0.00";
      target.getCell(6).numFmt = "#,##0.00";
      target.getCell(7).numFmt = "#,##0.00";

      // Alternating row colors
      if (row % 2 === 0) {
        for (let c = 1; c <= 8; c++) {
          target.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "F0F4F8" } };
        }
      }
      row++;
    }
  }

  // Totals — computed per currency so different currencies are never summed together.
  const singleCurrency = ledger.sections.length === 1;
  for (const section of ledger.sections) {
    const totalDebit = section.rows.reduce((sum, r) => sum + r.debit, 0);
    const totalCredit = section.rows.reduce((sum, r) => sum + r.credit, 0);
    const totalBalance = section.rows.reduce((sum, r) => sum + r.balance, 0);
    const totalRow = detailSheet.getRow(row);
    totalRow.getCell(1).value = singleCurrency ? "TOTAL" : `TOTAL (${section.currency})`;
    totalRow.getCell(5).value = totalDebit;
    totalRow.getCell(6).value = totalCredit;
    totalRow.getCell(7).value = totalBalance;
    for (const col of [1, 5, 6, 7]) totalRow.getCell(col).font = { bold: true, color: NAVY };
    for (const col of [5, 6, 7]) totalRow.getCell(col).numFmt = "#,##0.00";
    row++;
  }

  // Page setup
  summarySheet.pageSetup = { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  detailSheet.pageSetup = { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  summarySheet.views = [{ showGridLines: false }];
  detailSheet.views = [{ showGridLines: false }];

  const buffer = await workbook.xlsx.writeBuffer();
  const filename = `ledger-${sanitizeFilename(ledger.customer_name)}.xlsx`;
  return new NextResponse(buffer as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
