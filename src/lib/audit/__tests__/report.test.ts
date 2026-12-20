import { describe, expect, it } from "vitest";
import {
  buildCurrencySummary,
  formatAuditMoney,
  formatAuditMoneyAscii,
  normalizeAuditReport,
} from "@/lib/audit/report";

const v2Mixed = {
  schema_version: 2,
  report_date: "2026-12-19",
  business_name: "Test Business",
  timezone: "Asia/Karachi",
  version: 2,
  generated_at: "2026-12-20T08:59:57Z",
  mixed_currency: true,
  currency: null,
  currencies: ["PKR", "USD"],
  sales: {
    invoice_count: 3,
    subtotal: null,
    tax: null,
    discount: null,
    grand_total: null,
    total: null,
    amount_paid: null,
    outstanding: null,
    currency_breakdown: [
      { currency: "PKR", count: 2, invoice_count: 2, subtotal: 77000, tax: 13090, discount: 0, grand_total: 90090, total: 90090, amount_paid: 90090, outstanding: 0 },
      { currency: "USD", count: 1, invoice_count: 1, subtotal: 38500, tax: 6545, discount: 0, grand_total: 45045, total: 45045, amount_paid: 45045, outstanding: 0 },
    ],
  },
  payments: {
    verified_count: 3,
    verified_total: null,
    pending_count: 0,
    pending_total: null,
    currency_breakdown: [
      { currency: "PKR", count: 2, total: 90090, verified_count: 2, verified_total: 90090, pending_count: 0, pending_total: 0 },
      { currency: "USD", count: 1, total: 45045, verified_count: 1, verified_total: 45045, pending_count: 0, pending_total: 0 },
    ],
    method_breakdown: [
      { currency: "PKR", method: "cash", count: 2, total: 90090, verified_count: 2, verified_total: 90090, pending_count: 0, pending_total: 0 },
      { currency: "USD", method: "cash", count: 1, total: 45045, verified_count: 1, verified_total: 45045, pending_count: 0, pending_total: 0 },
    ],
  },
  receipts: {
    count: 3,
    total: null,
    currency_breakdown: [
      { currency: "PKR", count: 2, total: 90090 },
      { currency: "USD", count: 1, total: 45045 },
    ],
    method_breakdown: [
      { currency: "PKR", method: "cash", count: 2, total: 90090 },
      { currency: "USD", method: "cash", count: 1, total: 45045 },
    ],
  },
  top_customers: [
    { customer_id: null, customer_name: "Export House", currency: "PKR", invoices: 2, invoiced: 90090, paid: 90090 },
    { customer_id: null, customer_name: "Export House", currency: "USD", invoices: 1, invoiced: 45045, paid: 45045 },
  ],
  discrepancies: [],
  discrepancy_count: 0,
};

describe("normalizeAuditReport", () => {
  it("keeps mixed-currency totals null and builds per-currency summary rows", () => {
    const report = normalizeAuditReport(v2Mixed, "2026-12-19");
    expect(report.mixed_currency).toBe(true);
    expect(report.sales.grand_total).toBeNull();
    expect(report.payments.verified_total).toBeNull();
    expect(report.receipts.total).toBeNull();
    expect(report.version).toBe(2);
    expect(report.timezone).toBe("Asia/Karachi");

    const summary = buildCurrencySummary(report);
    expect(summary).toHaveLength(2);
    expect(summary[0]).toMatchObject({
      currency: "PKR",
      invoice_count: 2,
      subtotal: 77000,
      tax: 13090,
      grand_total: 90090,
      verified_count: 2,
      verified_total: 90090,
      pending_count: 0,
      pending_total: 0,
      receipts_count: 2,
      receipts_total: 90090,
    });
    expect(summary[1]).toMatchObject({
      currency: "USD",
      invoice_count: 1,
      grand_total: 45045,
      verified_total: 45045,
      receipts_total: 45045,
    });
  });

  it("backfills legacy single-currency payment/receipt figures from top level", () => {
    const legacy = {
      report_date: "2026-12-18",
      business_name: "Legacy Biz",
      timezone: null,
      mixed_currency: false,
      sales: {
        invoice_count: 1,
        total: 2457,
        currency_breakdown: [{ currency: "PKR", invoice_count: 1, total: 2457 }],
      },
      payments: {
        verified_count: 1,
        verified_total: 2457,
        pending_count: 0,
        pending_total: 0,
        currency_breakdown: [{ currency: "PKR", count: 1, total: 2457 }],
      },
      receipts: { count: 1 },
      top_customers: [],
      discrepancies: [],
    };
    const report = normalizeAuditReport(legacy, "2026-12-18");
    const summary = buildCurrencySummary(report);
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({
      currency: "PKR",
      invoice_count: 1,
      grand_total: 2457,
      verified_count: 1,
      verified_total: 2457,
      receipts_count: 1,
    });
  });

  it("never invents combined totals for legacy mixed-currency reports", () => {
    const legacyMixed = {
      report_date: "2026-12-19",
      mixed_currency: true,
      sales: {
        invoice_count: 3,
        total: 135135,
        currency_breakdown: [
          { currency: "PKR", invoice_count: 2, total: 90090 },
          { currency: "USD", invoice_count: 1, total: 45045 },
        ],
      },
      payments: {
        verified_count: 3,
        verified_total: 135135,
        currency_breakdown: [
          { currency: "PKR", count: 2, total: 90090 },
          { currency: "USD", count: 1, total: 45045 },
        ],
      },
      receipts: { count: 3 },
    };
    const report = normalizeAuditReport(legacyMixed, "2026-12-19");
    expect(report.sales.grand_total).toBeNull();
    expect(report.payments.verified_total).toBeNull();
    const summary = buildCurrencySummary(report);
    expect(summary.map((r) => r.currency)).toEqual(["PKR", "USD"]);
    expect(summary[0].verified_count).toBeNull();
  });

  it("keeps counts but hides unattributed combined money for legacy payloads with no currency metadata", () => {
    const legacyNoCurrency = {
      report_date: "2026-12-19",
      business_name: "Legacy Biz",
      sales: { invoice_count: 3, total: 135135 },
      payments: { pending_count: 0, pending_total: 0, verified_count: 3, verified_total: 135135 },
      receipts: { count: 3 },
      top_customers: [],
      discrepancies: [],
    };
    const report = normalizeAuditReport(legacyNoCurrency, "2026-12-19");
    expect(report.schema_version).toBe(1);
    expect(report.currency).toBeNull();
    expect(report.sales.invoice_count).toBe(3);
    expect(report.sales.grand_total).toBeNull();
    expect(report.payments.verified_total).toBeNull();
    expect(report.receipts.total).toBeNull();
    expect(buildCurrencySummary(report)).toEqual([]);
  });

  it("handles null/legacy missing fields without throwing", () => {
    const report = normalizeAuditReport({}, "2026-12-20");
    expect(report.report_date).toBe("2026-12-20");
    expect(report.sales.invoice_count).toBe(0);
    expect(report.currency).toBeNull();
    expect(buildCurrencySummary(report)).toEqual([]);
  });
});

describe("money formatting", () => {
  it("formats exact currency amounts and never formats null as zero", () => {
    expect(formatAuditMoney(2457, "PKR")).toBe("PKR 2,457.00");
    expect(formatAuditMoney(526.5, "PKR")).toBe("PKR 526.50");
    expect(formatAuditMoneyAscii(null, "PKR")).toBe("—");
    expect(formatAuditMoneyAscii(90090, "PKR")).toBe("PKR 90,090.00");
    expect(formatAuditMoney(null, "USD")).toBe("—");
  });
});
