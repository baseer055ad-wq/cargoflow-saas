/**
 * Shared Daily Audit Report shapes + normalisation + presentation helpers.
 *
 * One source of truth for:
 *   - /api/ai/audit responses (normalised report payload)
 *   - AuditTab UI rendering
 *   - PDF and Excel exports
 *   - parity tests
 *
 * All monetary totals are per-currency. Different currencies are NEVER summed.
 * Mixed-currency top-level totals are represented as `null`.
 */

export type MoneyValue = number | string | null | undefined;

export interface SalesCurrencyRow {
  currency: string;
  invoice_count: number;
  subtotal: number | null;
  tax: number | null;
  discount: number | null;
  grand_total: number | null;
  total: number | null;
  amount_paid: number | null;
  outstanding: number | null;
}

export interface PaymentsCurrencyRow {
  currency: string;
  count: number;
  total: number | null;
  verified_count: number | null;
  verified_total: number | null;
  pending_count: number | null;
  pending_total: number | null;
}

export interface ReceiptsCurrencyRow {
  currency: string;
  count: number;
  total: number | null;
}

export interface PaymentMethodRow {
  currency: string;
  method: string;
  count: number;
  total: number | null;
  verified_count: number | null;
  verified_total: number | null;
  pending_count: number | null;
  pending_total: number | null;
}

export interface ReceiptMethodRow {
  currency: string;
  method: string;
  count: number;
  total: number | null;
}

export interface TopCustomerRow {
  customer_id: string | null;
  customer_name: string;
  currency: string;
  invoices: number;
  invoiced: number | null;
  paid: number | null;
}

export interface AuditCurrencySummaryRow {
  currency: string;
  invoice_count: number;
  subtotal: number | null;
  tax: number | null;
  discount: number | null;
  grand_total: number | null;
  amount_paid: number | null;
  outstanding: number | null;
  verified_count: number | null;
  verified_total: number | null;
  pending_count: number | null;
  pending_total: number | null;
  receipts_count: number;
  receipts_total: number | null;
}

export interface NormalizedAuditReport {
  schema_version: number;
  report_date: string;
  business_name: string;
  timezone: string | null;
  version: number | null;
  generated_at: string | null;
  mixed_currency: boolean;
  currency: string | null;
  currencies: string[];
  sales: {
    invoice_count: number;
    subtotal: number | null;
    tax: number | null;
    discount: number | null;
    grand_total: number | null;
    amount_paid: number | null;
    outstanding: number | null;
    currency_breakdown: SalesCurrencyRow[];
  };
  payments: {
    verified_count: number;
    verified_total: number | null;
    pending_count: number;
    pending_total: number | null;
    currency_breakdown: PaymentsCurrencyRow[];
    method_breakdown: PaymentMethodRow[];
  };
  receipts: {
    count: number;
    total: number | null;
    currency_breakdown: ReceiptsCurrencyRow[];
    method_breakdown: ReceiptMethodRow[];
  };
  top_customers: TopCustomerRow[];
  discrepancies: Array<Record<string, unknown>>;
  discrepancy_count: number;
}

export interface AuditVersionRow {
  id?: string;
  version: number;
  generated_at?: string | null;
  change_reason?: string | null;
  payload?: unknown;
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function numOrZero(v: unknown): number {
  return numOrNull(v) ?? 0;
}

function strOrNull(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

interface RawSalesRow {
  currency?: unknown;
  count?: unknown;
  invoice_count?: unknown;
  subtotal?: unknown;
  tax?: unknown;
  discount?: unknown;
  grand_total?: unknown;
  total?: unknown;
  amount_paid?: unknown;
  outstanding?: unknown;
}

interface RawPaymentsRow {
  currency?: unknown;
  count?: unknown;
  total?: unknown;
  verified_count?: unknown;
  verified_total?: unknown;
  pending_count?: unknown;
  pending_total?: unknown;
}

interface RawReceiptsRow {
  currency?: unknown;
  count?: unknown;
  total?: unknown;
  verified_count?: unknown;
}

interface RawMethodRow {
  currency?: unknown;
  method?: unknown;
  payment_method?: unknown;
  count?: unknown;
  total?: unknown;
  verified_count?: unknown;
  verified_total?: unknown;
  pending_count?: unknown;
  pending_total?: unknown;
}

interface RawTopCustomer {
  customer_id?: unknown;
  customer_name?: unknown;
  currency?: unknown;
  invoices?: unknown;
  invoiced?: unknown;
  paid?: unknown;
  total?: unknown;
}

/**
 * Normalises both the current v2 payload and legacy v1 stored payloads.
 * Never invents a combined cross-currency total: missing/legacy mixed-currency
 * single totals stay null.
 */
export function normalizeAuditReport(raw: unknown, fallbackDate = ""): NormalizedAuditReport {
  const p = asRecord(raw);
  const salesRaw = asRecord(p.sales);
  const paymentsRaw = asRecord(p.payments);
  const receiptsRaw = asRecord(p.receipts);
  const outstandingRaw = asRecord(p.outstanding);

  const currenciesSet = new Set<string>();

  const salesBreakdown: SalesCurrencyRow[] = asArray(salesRaw.currency_breakdown)
    .map((entry) => {
      const r = entry as RawSalesRow;
      const currency = strOrNull(r.currency) ?? "PKR";
      currenciesSet.add(currency);
      const grand = numOrNull(r.grand_total ?? r.total);
      return {
        currency,
        invoice_count: numOrZero(r.invoice_count ?? r.count),
        subtotal: numOrNull(r.subtotal),
        tax: numOrNull(r.tax),
        discount: numOrNull(r.discount),
        grand_total: grand,
        total: grand,
        amount_paid: numOrNull(r.amount_paid),
        outstanding: numOrNull(r.outstanding),
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));

  const paymentsBreakdown: PaymentsCurrencyRow[] = asArray(paymentsRaw.currency_breakdown)
    .map((entry) => {
      const r = entry as RawPaymentsRow;
      const currency = strOrNull(r.currency) ?? "PKR";
      currenciesSet.add(currency);
      const total = numOrNull(r.total);
      // v2 rows carry verified/pending fields; legacy rows only have count/total.
      const hasVerifiedBreakdown = r.verified_count !== undefined || r.verified_total !== undefined;
      const verifiedCount = hasVerifiedBreakdown ? numOrNull(r.verified_count) : null;
      const verifiedTotal = hasVerifiedBreakdown ? numOrNull(r.verified_total) : null;
      const pendingCount = hasVerifiedBreakdown ? numOrNull(r.pending_count) : null;
      const pendingTotal = hasVerifiedBreakdown ? numOrNull(r.pending_total) : null;
      return {
        currency,
        count: numOrZero(r.count),
        total,
        verified_count: verifiedCount ?? (hasVerifiedBreakdown ? 0 : null),
        verified_total: verifiedTotal ?? (hasVerifiedBreakdown ? 0 : null),
        pending_count: pendingCount ?? (hasVerifiedBreakdown ? 0 : null),
        pending_total: pendingTotal ?? (hasVerifiedBreakdown ? 0 : null),
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));

  const receiptsBreakdown: ReceiptsCurrencyRow[] = asArray(receiptsRaw.currency_breakdown)
    .map((entry) => {
      const r = entry as RawReceiptsRow;
      const currency = strOrNull(r.currency) ?? "PKR";
      currenciesSet.add(currency);
      return {
        currency,
        count: numOrZero(r.count),
        total: numOrNull(r.total),
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));

  const methodBreakdown: PaymentMethodRow[] = asArray(paymentsRaw.method_breakdown)
    .map((entry) => {
      const r = entry as RawMethodRow;
      const currency = strOrNull(r.currency) ?? "PKR";
      currenciesSet.add(currency);
      return {
        currency,
        method: strOrNull(r.method) ?? strOrNull(r.payment_method) ?? "other",
        count: numOrZero(r.count),
        total: numOrNull(r.total),
        verified_count: numOrNull(r.verified_count),
        verified_total: numOrNull(r.verified_total),
        pending_count: numOrNull(r.pending_count),
        pending_total: numOrNull(r.pending_total),
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency) || a.method.localeCompare(b.method));

  const receiptMethodBreakdown: ReceiptMethodRow[] = asArray(receiptsRaw.method_breakdown)
    .map((entry) => {
      const r = entry as RawMethodRow;
      const currency = strOrNull(r.currency) ?? "PKR";
      currenciesSet.add(currency);
      return {
        currency,
        method: strOrNull(r.method) ?? strOrNull(r.payment_method) ?? "other",
        count: numOrZero(r.count),
        total: numOrNull(r.total),
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency) || a.method.localeCompare(b.method));

  const topCustomers: TopCustomerRow[] = asArray(p.top_customers)
    .map((entry) => {
      const r = entry as RawTopCustomer;
      const currency = strOrNull(r.currency) ?? "PKR";
      currenciesSet.add(currency);
      return {
        customer_id: strOrNull(r.customer_id),
        customer_name: strOrNull(r.customer_name) ?? "Walk-in customer",
        currency,
        invoices: numOrZero(r.invoices),
        invoiced: numOrNull(r.invoiced ?? r.total),
        paid: numOrNull(r.paid),
      };
    });

  const explicitCurrencies = asArray(p.currencies)
    .map((c) => strOrNull(c))
    .filter((c): c is string => !!c);
  for (const c of explicitCurrencies) currenciesSet.add(c);

  const mixed = p.mixed_currency === true || currenciesSet.size > 1;
  const singleCurrency = mixed ? null : strOrNull(p.currency) ?? Array.from(currenciesSet)[0] ?? null;

  // Legacy single-currency payloads only carried top-level payment/receipt
  // verification figures. Backfill the single breakdown row from those values.
  if (!mixed) {
    if (salesBreakdown.length === 1) {
      const row = salesBreakdown[0];
      if (row.subtotal === null) row.subtotal = numOrNull(salesRaw.subtotal);
      if (row.tax === null) row.tax = numOrNull(salesRaw.tax);
      if (row.discount === null) row.discount = numOrNull(salesRaw.discount);
      if (row.amount_paid === null) row.amount_paid = numOrNull(salesRaw.amount_paid);
      if (row.outstanding === null) row.outstanding = numOrNull(salesRaw.outstanding ?? outstandingRaw.total);
    }
    if (paymentsBreakdown.length === 1) {
      const row = paymentsBreakdown[0];
      if (row.verified_count === null) row.verified_count = numOrZero(paymentsRaw.verified_count);
      if (row.verified_total === null) row.verified_total = numOrNull(paymentsRaw.verified_total);
      if (row.pending_count === null) row.pending_count = numOrZero(paymentsRaw.pending_count);
      if (row.pending_total === null) row.pending_total = numOrNull(paymentsRaw.pending_total);
    }
    if (receiptsBreakdown.length === 1 && receiptsBreakdown[0].total === null) {
      receiptsBreakdown[0].total = numOrNull(receiptsRaw.total);
    }
  }

  const invoiceCount = numOrZero(salesRaw.invoice_count ?? salesRaw.count);
  // Top-level monetary totals are only trustworthy when we know they belong
  // to a single currency. Legacy payloads with no currency metadata at all
  // keep their counts but never surface an unattributed combined money total.
  const singleTotalsAllowed = !mixed && singleCurrency !== null;
  const outstandingTotal = singleTotalsAllowed ? numOrNull(outstandingRaw.total ?? salesRaw.outstanding) : null;
  const salesGrand = singleTotalsAllowed ? numOrNull(salesRaw.grand_total ?? salesRaw.total) : null;
  const paymentsVerifiedTotalRaw = singleTotalsAllowed ? numOrNull(paymentsRaw.verified_total) : null;
  const paymentsPendingTotalRaw = singleTotalsAllowed ? numOrNull(paymentsRaw.pending_total) : null;
  const receiptsTotalRaw = singleTotalsAllowed ? numOrNull(receiptsRaw.total) : null;

  const discrepancies = asArray(p.discrepancies).map((d) => asRecord(d));

  return {
    schema_version: numOrZero(p.schema_version) || 1,
    report_date: strOrNull(p.report_date) ?? fallbackDate,
    business_name: strOrNull(p.business_name) ?? "",
    timezone: strOrNull(p.timezone),
    version: numOrNull(p.version),
    generated_at: strOrNull(p.generated_at),
    mixed_currency: mixed,
    currency: singleCurrency,
    currencies: Array.from(currenciesSet).sort(),
    sales: {
      invoice_count: invoiceCount,
      subtotal: singleTotalsAllowed ? numOrNull(salesRaw.subtotal) : null,
      tax: singleTotalsAllowed ? numOrNull(salesRaw.tax) : null,
      discount: singleTotalsAllowed ? numOrNull(salesRaw.discount) : null,
      grand_total: salesGrand,
      amount_paid: singleTotalsAllowed ? numOrNull(salesRaw.amount_paid) : null,
      outstanding: singleTotalsAllowed ? outstandingTotal : null,
      currency_breakdown: salesBreakdown,
    },
    payments: {
      verified_count: numOrZero(paymentsRaw.verified_count),
      verified_total: singleTotalsAllowed ? paymentsVerifiedTotalRaw : null,
      pending_count: numOrZero(paymentsRaw.pending_count),
      pending_total: singleTotalsAllowed ? paymentsPendingTotalRaw : null,
      currency_breakdown: paymentsBreakdown,
      method_breakdown: methodBreakdown,
    },
    receipts: {
      count: numOrZero(receiptsRaw.count),
      total: singleTotalsAllowed ? receiptsTotalRaw : null,
      currency_breakdown: receiptsBreakdown,
      method_breakdown: receiptMethodBreakdown,
    },
    top_customers: topCustomers,
    discrepancies,
    discrepancy_count: discrepancies.length,
  };
}

/**
 * Merged per-currency summary used by the UI table and both export formats.
 * Every row is one currency; no row ever sums two currencies.
 */
export function buildCurrencySummary(report: NormalizedAuditReport): AuditCurrencySummaryRow[] {
  const map = new Map<string, AuditCurrencySummaryRow>();
  const ensure = (currency: string): AuditCurrencySummaryRow => {
    let row = map.get(currency);
    if (!row) {
      row = {
        currency,
        invoice_count: 0,
        subtotal: null,
        tax: null,
        discount: null,
        grand_total: null,
        amount_paid: null,
        outstanding: null,
        verified_count: null,
        verified_total: null,
        pending_count: null,
        pending_total: null,
        receipts_count: 0,
        receipts_total: null,
      };
      map.set(currency, row);
    }
    return row;
  };

  for (const s of report.sales.currency_breakdown) {
    const row = ensure(s.currency);
    row.invoice_count = s.invoice_count;
    row.subtotal = s.subtotal;
    row.tax = s.tax;
    row.discount = s.discount;
    row.grand_total = s.grand_total;
    row.amount_paid = s.amount_paid;
    row.outstanding = s.outstanding;
  }

  for (const p of report.payments.currency_breakdown) {
    const row = ensure(p.currency);
    row.verified_count = p.verified_count;
    row.verified_total = p.verified_total;
    row.pending_count = p.pending_count;
    row.pending_total = p.pending_total;
  }

  for (const r of report.receipts.currency_breakdown) {
    const row = ensure(r.currency);
    row.receipts_count = r.count;
    row.receipts_total = r.total;
  }

  if (map.size === 0 && report.currency) {
    const row = ensure(report.currency);
    row.invoice_count = report.sales.invoice_count;
    row.subtotal = report.sales.subtotal;
    row.tax = report.sales.tax;
    row.discount = report.sales.discount;
    row.grand_total = report.sales.grand_total;
    row.amount_paid = report.sales.amount_paid;
    row.outstanding = report.sales.outstanding;
    row.verified_count = report.payments.verified_count;
    row.verified_total = report.payments.verified_total;
    row.pending_count = report.payments.pending_count;
    row.pending_total = report.payments.pending_total;
    row.receipts_count = report.receipts.count;
    row.receipts_total = report.receipts.total;
  }

  if (!report.mixed_currency && map.size === 1) {
    const row = Array.from(map.values())[0];
    if (row.receipts_count === 0 && row.receipts_total === null && report.receipts.count > 0) {
      row.receipts_count = report.receipts.count;
      row.receipts_total = report.receipts.total;
    }
    if (row.verified_count === null && row.pending_count === null) {
      row.verified_count = report.payments.verified_count;
      row.verified_total = report.payments.verified_total;
      row.pending_count = report.payments.pending_count;
      row.pending_total = report.payments.pending_total;
    }
  }

  return Array.from(map.values()).sort((a, b) => a.currency.localeCompare(b.currency));
}

/** Format money without losing precision; null renders as an em dash. */
export function formatAuditMoney(value: MoneyValue, currency?: string | null): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const formatted = n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${currency} ${formatted}` : formatted;
}

/** Plain ASCII money string for PDF/Excel cells (e.g. `PKR 2,457.00`). */
export function formatAuditMoneyAscii(value: MoneyValue, currency?: string | null): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const formatted = n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${currency} ${formatted}` : formatted;
}

export function getPaymentMethodLabel(method: string): string {
  switch (method) {
    case "cash":
      return "Cash";
    case "bank_transfer":
      return "Bank Transfer";
    case "easypaisa":
      return "Easypaisa";
    case "jazzcash":
      return "JazzCash";
    case "tron":
      return "TRON (USDT)";
    case "debit_credit_card":
      return "Debit / Credit Card";
    case "other":
      return "Other";
    default:
      return method;
  }
}
