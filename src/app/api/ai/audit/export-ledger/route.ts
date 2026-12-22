import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { gateAiAgent } from "@/lib/ai/flags";
import { getAuthContext } from "@/lib/auth";
import { extractErrorMessage, httpStatusForError } from "@/lib/errors";
import { download } from "@/lib/audit/download";
import { day, sum, cents, table } from "@/lib/audit/tables";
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

  const rows = sections.flatMap((s) => s.rows.map((r) => ({ ...r, currency: r.currency || s.currency })));
  const primary = sections[0] ?? {
    currency: "",
    opening_balance: 0,
    closing_balance: 0,
    current_outstanding: 0,
  };

  return {
    customer_name: customerName,
    customer_company_name: companyName,
    currency: primary.currency,
    opening_balance: primary.opening_balance,
    closing_balance: primary.closing_balance,
    current_outstanding: primary.current_outstanding,
    discrepancies: sections.filter((s) => s.discrepancies !== 0).length,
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

  const gate = await gateAiAgent(context.user.id, "audit");
  if (!gate.allowed) return NextResponse.json({ error: gate.message }, { status: gate.status });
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

    const transactions = ledger.sections.flatMap((s) =>
      s.rows.map((r) => [
        day(r.date),
        r.kind,
        r.ref,
        s.currency,
        r.debit,
        r.credit,
        r.balance,
        r.method || r.description || "",
      ]),
    );
    const totals = ledger.sections.map((s) => {
      const rows = s.rows.map((r) => [r.debit, r.credit]);
      const debit = sum(rows, 0),
        credit = sum(rows, 1);
      const closing = cents(s.opening_balance) + cents(debit) - cents(credit);
      if (closing !== cents(s.closing_balance)) throw Error("Ledger balance does not reconcile");
      return [
        s.currency,
        s.opening_balance,
        debit,
        credit,
        s.closing_balance,
        s.current_outstanding,
        s.discrepancies,
      ];
    });
    return await download(
      format,
      "customer-ledger-" + sanitizeFilename(ledger.customer_name),
      "Party Ledger   /   " + ledger.customer_name,
      (ledger.customer_company_name || "CargoFlow") +
        "   /   " +
        (day(dateFrom) || "Beginning") +
        " to " +
        (day(dateTo) || "Latest"),
      [
        table(
          "Summary",
          "Currency|Opening balance|Debit|Credit|Closing balance|Current outstanding|Discrepancy",
          totals,
          [1, 2, 3, 4, 5, 6],
        ),
        table(
          "Transaction Details",
          "Date|Kind|Reference|Currency|Debit|Credit|Balance|Details",
          transactions,
          [4, 5, 6],
        ),
      ],
      false,
      searchParams.get("inline") === "1",
    );
  } catch (e: unknown) {
    console.error("[Ledger export] error:", e);
    return NextResponse.json(
      { error: extractErrorMessage(e, "Could not generate ledger export") },
      { status: httpStatusForError(e) },
    );
  }
}
