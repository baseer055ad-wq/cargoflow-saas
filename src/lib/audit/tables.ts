import {
  buildCurrencySummary,
  getPaymentMethodLabel,
  type AuditVersionRow,
  type NormalizedAuditReport,
} from "./report";
export type Cell = string | number | null;
export type Table = { name: string; columns: string[]; rows: Cell[][]; money: number[]; widths?: number[] };
export type Details = { invoices: Cell[][]; payments: Cell[][]; receipts: Cell[][]; movements: Cell[][] };
export function day(s: Cell) {
  return String(s ?? "").replace(/^(\d{4})-(\d\d)-(\d\d)$/, "$3/$2/$1");
}
export function stamp(s?: string | null, zone = "UTC") {
  if (!s) return "Unavailable";
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  return f.format(new Date(s)).toUpperCase() + " " + (zone === "Asia/Karachi" ? "PKT" : zone);
}
export function cents(n: Cell) {
  if (typeof n !== "number" || !Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100)))
    throw Error("Invalid amount");
  return BigInt(Math.round(n * 100));
}
export function sum(rows: Cell[][], i: number) {
  const v = rows.reduce((a, r) => a + cents(r[i]), 0n);
  if (!Number.isSafeInteger(Number(v))) throw Error("Total exceeds spreadsheet precision");
  return Number(v) / 100;
}
export function table(
  name: string,
  headers: string,
  rows: Cell[][],
  money: number[] = [],
  widths?: number[],
): Table {
  const columns = headers.split("|");
  if (rows.some((r) => r.length !== columns.length)) throw Error("Incomplete " + name);
  return { name, columns, rows, money, widths };
}
export function auditTables(r: NormalizedAuditReport, d: Details, versions: AuditVersionRow[]) {
  const s = buildCurrencySummary(r),
    zone = r.timezone || "UTC";
  const { invoices: i, payments: p, receipts: q, movements: m } = d;
  function check(ok: boolean) {
    if (!ok) throw Error("Report totals and transactions differ. Refresh and retry.");
  }
  check(i.length === r.sales.invoice_count && q.length === r.receipts.count);
  for (const [rows, k] of [
    [i, 3],
    [p, 4],
    [q, 5],
  ] as const)
    for (const row of rows) check(s.some((x) => x.currency === row[k]));
  for (const x of s) {
    const a = i.filter((v) => v[3] === x.currency),
      b = p.filter((v) => v[4] === x.currency),
      c = q.filter((v) => v[5] === x.currency);
    check(
      a.length === x.invoice_count && c.length === x.receipts_count && sum(c, 7) === (x.receipts_total ?? 0),
    );
    [x.subtotal, x.tax, x.discount, x.grand_total, x.amount_paid, x.outstanding].forEach((v, j) =>
      check(sum(a, 4 + j) === (v ?? 0)),
    );
    const pay = r.payments.currency_breakdown.find((z) => z.currency === x.currency);
    check(b.length === (pay?.count ?? 0) && sum(b, 6) === (pay?.total ?? 0));
    for (const status of ["verified", "pending"] as const) {
      const part = b.filter((v) => v[7] === status);
      check(
        part.length === (x[status === "verified" ? "verified_count" : "pending_count"] ?? 0) &&
          sum(part, 6) === (x[status === "verified" ? "verified_total" : "pending_total"] ?? 0),
      );
    }
  }
  const dated = (rows: Cell[][]) => rows.map(([ref, date, ...rest]) => [ref, day(date), ...rest]);
  return [
    table(
      "Summary",
      "Currency|Invoices|Subtotal|Tax|Discount|Grand total|Paid|Outstanding|Verified|Verified total|Pending|Pending total|Receipts|Receipt total",
      s.map((x) => [
        x.currency,
        x.invoice_count,
        x.subtotal,
        x.tax,
        x.discount,
        x.grand_total,
        x.amount_paid,
        x.outstanding,
        x.verified_count,
        x.verified_total,
        x.pending_count,
        x.pending_total,
        x.receipts_count,
        x.receipts_total,
      ]),
      [2, 3, 4, 5, 6, 7, 9, 11, 13],
    ),
    table(
      "Payment Methods",
      "Currency|Method|Payments|Total|Verified|Verified total|Pending|Pending total",
      r.payments.method_breakdown.map((x) => [
        x.currency,
        getPaymentMethodLabel(x.method),
        x.count,
        x.total,
        x.verified_count,
        x.verified_total,
        x.pending_count,
        x.pending_total,
      ]),
      [3, 5, 7],
    ),
    table(
      "Receipt Methods",
      "Currency|Method|Receipts|Total",
      r.receipts.method_breakdown.map((x) => [x.currency, getPaymentMethodLabel(x.method), x.count, x.total]),
      [3],
    ),
    table(
      "Top Customers",
      "Customer|Currency|Invoices|Invoiced|Paid",
      r.top_customers.map((x) => [x.customer_name, x.currency, x.invoices, x.invoiced, x.paid]),
      [3, 4],
    ),
    table(
      "Discrepancies",
      "Kind|Details",
      r.discrepancies.map((x) => [String(x.kind ?? "Review"), JSON.stringify(x)]),
    ),
    table(
      "Version History",
      "Version|Generated at|Reason",
      versions.map((x) => [x.version, stamp(x.generated_at, zone), x.change_reason ?? ""]),
    ),
    table(
      "Tax Summary",
      "Currency|Invoices|Subtotal|Tax",
      s.map((x) => [x.currency, x.invoice_count, x.subtotal, x.tax]),
      [2, 3],
    ),
    table(
      "Revenue Summary",
      "Currency|Invoices|Subtotal|Discount|Grand total",
      s.map((x) => [x.currency, x.invoice_count, x.subtotal, x.discount, x.grand_total]),
      [2, 3, 4],
    ),
    table(
      "Outstanding Balances",
      "Invoice|Customer|Currency|Invoiced|Paid|Balance",
      i.filter((v) => v[9] !== 0).map((v) => [v[0], v[2], v[3], v[7], v[8], v[9]]),
      [3, 4, 5],
    ),
    table(
      "Financial Summary",
      "Currency|Invoices|Subtotal|Tax|Discount|Grand total|Paid|Outstanding",
      s.map((x) => [
        x.currency,
        x.invoice_count,
        x.subtotal,
        x.tax,
        x.discount,
        x.grand_total,
        x.amount_paid,
        x.outstanding,
      ]),
      [2, 3, 4, 5, 6, 7],
    ),
    table(
      "Invoice Details",
      "Invoice|Date|Customer|Currency|Subtotal|Tax|Discount|Grand total|Paid|Balance|Status",
      dated(i),
      [4, 5, 6, 7, 8, 9],
    ),
    table(
      "Payment Details",
      "Payment|Date|Invoice|Customer|Currency|Method|Applied|Status|Tendered|Change",
      dated(p),
      [6, 8, 9],
    ),
    table(
      "Receipt Details",
      "Receipt|Date|Invoice|Payment|Customer|Currency|Method|Amount|Balance",
      dated(q),
      [7, 8],
    ),
    table(
      "Inventory Movements",
      "Movement ID|Recorded|Product|SKU|Type|Quantity|Balance after|Reference|Notes",
      m.map(([id, t, ...rest]) => [id, stamp(String(t), zone), ...rest]),
    ),
  ];
}
