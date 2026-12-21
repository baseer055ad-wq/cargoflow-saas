"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Audit Agent tab — daily audit report + party ledger.
 * All figures come from generate_daily_audit_report / get_party_ledger RPCs.
 * Currency-separated totals are displayed; different currencies are never summed directly.
 */

interface LedgerRow {
  kind: "invoice" | "payment";
  date: string;
  ref: string;
  debit: number | string;
  credit: number | string;
  balance: number | string;
  method?: string;
  description?: string | null;
}

interface Ledger {
  success: boolean;
  code?: string;
  error?: string;
  customer?: { customer_name: string; outstanding_balance: number };
  opening_balance?: number;
  closing_balance?: number;
  current_outstanding?: number;
  discrepancy?: number;
  rows?: LedgerRow[];
}

interface CurrencyTotal {
  currency: string;
  total: number;
  count: number;
}

interface DailyReport {
  report_date: string;
  business_name?: string;
  timezone?: string;
  sales?: {
    invoice_count: number;
    total: number;
    currency_breakdown?: CurrencyTotal[];
    mixed_currency: boolean;
  };
  payments?: {
    verified_count: number;
    verified_total: number;
    pending_count: number;
    pending_total: number;
    currency_breakdown?: CurrencyTotal[];
    mixed_currency: boolean;
  };
  receipts?: { count: number };
  top_customers?: Array<{
    customer_name?: string;
    invoices?: number;
    invoiced?: number;
    paid?: number;
    total?: number;
    currency?: string;
  }>;
  discrepancies?: Array<Record<string, unknown>>;
  mixed_currency: boolean;
  currency_totals?: Record<string, number>;
}

/** Format a number as currency money string. */
function money(n: number | string | null | undefined, currency?: string): string {
  const v = Number(n ?? 0);
  if (!currency) {
    return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  // When currency is shown, prefix it
  return `${currency} ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Today's date string YYYY-MM-DD. */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function AuditTab() {
  const [reportDate, setReportDate] = useState(today());
  const [report, setReport] = useState<DailyReport | null>(null);
  const [reports, setReports] = useState<Array<{ id: string; report_date: string; status: string }>>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; customer_name: string; company_name: string | null }>>([]);
  const [customerId, setCustomerId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from("business_customers")
        .select("id, customer_name, company_name")
        .eq("user_id", user.id)
        .order("customer_name")
        .limit(500);
      setCustomers((data as Array<{ id: string; customer_name: string; company_name: string | null }>) ?? []);
    })();
    loadReports();
  }, []);

  const loadReports = useCallback(async () => {
    const res = await fetch("/api/ai/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "list_reports" }),
    });
    if (res.ok) {
      const json = await res.json();
      setReports(json.reports ?? []);
    }
  }, []);

  async function post(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await fetch("/api/ai/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await res.json()) as Record<string, unknown>;
  }

  async function generateReport() {
    setBusy(true);
    setMessage(null);
    try {
      const json = await post({ action: "daily_report", date: reportDate });
      if (json.success === false) {
        setMessage({ kind: "err", text: String(json.code ?? json.error ?? "Report failed") });
      } else {
        // Normalise the report shape to include mixed_currency and currency_breakdown
        const r = json.report as DailyReport | undefined;
        const normalised: DailyReport = {
          report_date: r?.report_date || reportDate,
          business_name: r?.business_name,
          timezone: r?.timezone,
          sales: r?.sales
            ? {
                invoice_count: r.sales.invoice_count,
                total: r.sales.total,
                currency_breakdown: r.sales.currency_breakdown,
                mixed_currency: r?.mixed_currency ?? false,
              }
            : {
                invoice_count: 0,
                total: 0,
                currency_breakdown: [],
                mixed_currency: false,
              },
          payments: r?.payments
            ? {
                verified_count: r.payments.verified_count,
                verified_total: r.payments.verified_total,
                pending_count: r.payments.pending_count,
                pending_total: r.payments.pending_total,
                currency_breakdown: r.payments.currency_breakdown,
                mixed_currency: r?.mixed_currency ?? false,
              }
            : {
                verified_count: 0,
                verified_total: 0,
                pending_count: 0,
                pending_total: 0,
                currency_breakdown: [],
                mixed_currency: false,
              },
          receipts: { count: r?.receipts?.count ?? 0 },
          top_customers: r?.top_customers ?? [],
          discrepancies: r?.discrepancies ?? [],
          mixed_currency: r?.mixed_currency ?? false,
          currency_totals: r?.currency_totals,
        };
        setReport(normalised);
        setMessage({
          kind: "ok",
          text: json.already_existed
            ? "Report for this date already existed — returned the stored (identical) report."
            : "Daily audit report generated from committed records.",
        });
        await loadReports();
      }
    } finally {
      setBusy(false);
    }
  }

  async function viewReport(date: string) {
    setBusy(true);
    try {
      const json = await post({ action: "get_report", date });
      if (json.error) setMessage({ kind: "err", text: String(json.error) });
      else {
        const r = json.report as any;
        const payload = r?.payload as DailyReport | undefined;
        if (payload) {
          // Normalise payload shape too
          const normalised: DailyReport = {
            report_date: payload.report_date,
            business_name: payload.business_name,
            timezone: payload.timezone,
            sales: payload.sales
              ? {
                  invoice_count: payload.sales.invoice_count,
                  total: payload.sales.total,
                  currency_breakdown: payload.sales.currency_breakdown,
                  mixed_currency: payload.mixed_currency ?? false,
                }
              : { invoice_count: 0, total: 0, currency_breakdown: [], mixed_currency: false },
            payments: payload.payments
              ? {
                  verified_count: payload.payments.verified_count,
                  verified_total: payload.payments.verified_total,
                  pending_count: payload.payments.pending_count,
                  pending_total: payload.payments.pending_total,
                  currency_breakdown: payload.payments.currency_breakdown,
                  mixed_currency: payload.mixed_currency ?? false,
                }
              : { verified_count: 0, verified_total: 0, pending_count: 0, pending_total: 0, currency_breakdown: [], mixed_currency: false },
            receipts: { count: payload?.receipts?.count ?? 0 },
            top_customers: payload?.top_customers ?? [],
            discrepancies: payload?.discrepancies ?? [],
            mixed_currency: payload?.mixed_currency ?? false,
            currency_totals: payload?.currency_totals,
          };
          setReport(normalised);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function loadLedger() {
    if (!customerId) return;
    setBusy(true);
    setMessage(null);
    try {
      const json = (await post({
        action: "party_ledger",
        customer_id: customerId,
        date_from: dateFrom || null,
        date_to: dateTo || null,
      })) as unknown as Ledger;
      if (json.success === false) {
        setMessage({ kind: "err", text: String(json.code ?? json.error ?? "Ledger failed") });
        setLedger(null);
      } else {
        setLedger(json);
      }
    } finally {
      setBusy(false);
    }
  }

  /* A discrepancy is only flagged when we have a single currency
     and the reconciliation can be validated. If mixed_currency is true,
     we do NOT flag discrepancies — we simply state the fact. */
  const hasCurrencyDiscrepancy =
    report?.mixed_currency !== true &&
    ledger?.discrepancy !== undefined &&
    Number(ledger.discrepancy) !== 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {message && (
        <div className={message.kind === "ok" ? "alert" : "alert alert-warning"} role="status">
          {message.text}
        </div>
      )}

      <div className="dash-card">
        <div className="card-header"><strong>Daily audit report</strong></div>
        <div className="card-body">
          <div style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
            <div className="form-field">
              <label htmlFor="audit-date">Report date</label>
              <input id="audit-date" type="date" className="filter-input" value={reportDate} onChange={(e) => setReportDate(e.target.value)} />
            </div>
            <button className="btn btn-primary" onClick={generateReport} disabled={busy || !reportDate}>
              {busy ? "Working…" : "Generate report"}
            </button>
          </div>

          {report && (
            <div style={{ marginTop: 16 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
                <strong>Report for {report.report_date}</strong>
                {report.mixed_currency && (
                  <span className="text-muted">
                    • Mixed-currency report: totals per currency shown below, not summed
                  </span>
                )}
                <a
                  data-testid="audit-export-pdf"
                  className="btn btn-secondary btn-sm"
                  href={`/api/ai/audit/export?date=${report.report_date}&format=pdf`}
                  download
                >
                  Download PDF
                </a>
                <a
                  data-testid="audit-export-xlsx"
                  className="btn btn-secondary btn-sm"
                  href={`/api/ai/audit/export?date=${report.report_date}&format=xlsx`}
                  download
                >
                  Download Excel
                </a>
              </div>

              {report.report_date && (
                <div style={{ marginTop: 16 }}>
                  <h4>Sales (Invoices)</h4>
                  {report.mixed_currency ? (
                    <p className="text-muted">
                      Mixed-currency: invoices span multiple currencies. Totals are shown per-currency below, not summed.
                    </p>
                  ) : (
                    <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
                      <strong>Invoices</strong>
                      <div className="stat-value">{report.sales?.invoice_count ?? 0}</div>
                      <small className="text-muted">{money(report.sales?.total, report.sales?.currency_breakdown?.[0]?.currency)}</small>
                    </div>
                  )}

                  {report.sales?.currency_breakdown && report.sales.currency_breakdown.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <strong>Per-currency invoice totals:</strong>
                      {report.sales.currency_breakdown.map((cb, i) => (
                        <span key={i} style={{ marginRight: 16, fontSize: 12 }}>
                          {money(cb.total, cb.currency)} (×{cb.count} invoice{cb.count === 1 ? "" : "s"})
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="stat-grid">
                    <div className="stat-card">
                      <div className="stat-label">Invoices</div>
                      <div className="stat-value">{report.sales?.invoice_count ?? 0}</div>
                      <small className="text-muted">{money(report.sales?.total)}</small>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">Verified payments</div>
                      <div className="stat-value">{report.payments?.verified_count ?? 0}</div>
                      <small className="text-muted">{money(report.payments?.verified_total)}</small>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">Pending payments</div>
                      <div className="stat-value">{report.payments?.pending_count ?? 0}</div>
                      <small className="text-muted">{money(report.payments?.pending_total)}</small>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">Receipts issued</div>
                      <div className="stat-value">{report.receipts?.count ?? 0}</div>
                    </div>
                  </div>

                  {report.mixed_currency && (
                    <p className="text-muted small" style={{ marginTop: 8 }}>
                      Because this report contains multiple currencies, "No discrepancies" does
                      not mean the amounts reconcile — it means the system could not compute FX-converted
                      reconciliation without external exchange rates. per-currency totals are shown above.
                    </p>
                  )}

                  {(report.top_customers ?? []).length > 0 && (
                    <div className="table-responsive" style={{ marginTop: 12 }}>
                      <table className="dash-table">
                        <thead><tr><th>Top customer</th><th>Invoices</th><th>Total</th></tr></thead>
                        <tbody>
                          {(report.top_customers ?? []).map((c, i) => (
                            <tr key={i}><td>{c.customer_name ?? "—"}</td><td>{c.invoices ?? 0}</td><td>{money(c.invoiced ?? 0, c.currency ?? undefined)}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {(report.discrepancies ?? []).length > 0 ? (
                    <div className="alert alert-warning" style={{ marginTop: 12 }}>
                      <strong>{(report.discrepancies ?? []).length} discrepancy flag(s):</strong>
                      <ul>
                        {(report.discrepancies ?? []).map((d, i) => (
                          <li key={i}>{Object.entries(d).map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</li>
                        ))}
                      </ul>
                    </div>
                  ) : report.mixed_currency ? (
                    <div className="alert alert-info" style={{ marginTop: 12 }}>
                      <strong>No currency discrepancies flagged.</strong>
                      <p>
                        This report spans multiple currencies ({(report.sales?.currency_breakdown ?? []).map((c) => c.currency).join(", ")}).
                        Reconciliation without FX conversion is not attempted; per-currency totals are displayed
                        above for transparency.
                      </p>
                    </div>
                  ) : (
                    <div className="alert" style={{ marginTop: 12 }}>No discrepancies flagged for this date.</div>
                  )}

                  {(report.top_customers ?? []).length > 0 && (
                    <div className="table-responsive" style={{ marginTop: 12 }}>
                      <table className="dash-table">
                        <thead><tr><th>Top customer</th><th>Invoices</th><th>Total</th></tr></thead>
                        <tbody>
                          {(report.top_customers ?? []).map((c, i) => (
                            <tr key={i}><td>{c.customer_name ?? "—"}</td><td>{c.invoices ?? 0}</td><td>{money(c.invoiced ?? 0, c.currency ?? undefined)}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <div className="dash-card" style={{ marginTop: 24 }}>
                <div className="card-header"><strong>Party ledger</strong></div>
                <div className="card-body">
                  <div className="form-grid">
                    <div className="form-field">
                      <label htmlFor="audit-customer">Customer</label>
                      <select id="audit-customer" className="filter-input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                        <option value="">Select a customer…</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>{c.customer_name}{c.company_name ? ` (${c.company_name})` : ""}</option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="audit-from">From (optional)</label>
                      <input id="audit-from" type="date" className="filter-input" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
                    </div>
                    <div className="form-field">
                      <label htmlFor="audit-to">To (optional)</label>
                      <input id="audit-to" type="date" className="filter-input" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
                    </div>
                  </div>
                  <button className="btn btn-primary" onClick={loadLedger} disabled={busy || !customerId}>Show ledger</button>

                  {ledger && (
                    <div style={{ marginTop: 16 }}>
                      <div className="stat-grid">
                        <div className="stat-card">
                          <div className="stat-label">Opening balance</div>
                          <div className="stat-value">{money(ledger.opening_balance)}</div>
                        </div>
                        <div className="stat-card">
                          <div className="stat-label">Closing balance</div>
                          <div className="stat-value">{money(ledger.closing_balance)}</div>
                        </div>
                        <div className="stat-card">
                          <div className="stat-label">Current outstanding</div>
                          <div className="stat-value">{money(ledger.current_outstanding)}</div>
                        </div>
                        <div className="stat-card">
                          <div className="stat-label">Discrepancy</div>
                          <div className="stat-value">{money(ledger.discrepancy)}</div>
                        </div>
                      </div>
                      {hasCurrencyDiscrepancy && (
                        <div className="alert alert-warning" style={{ marginTop: 12 }}>
                          Ledger closing does not match the stored outstanding balance — review before relying on either figure.
                        </div>
                      )}
                      {!hasCurrencyDiscrepancy && report.mixed_currency && (
                        <div className="alert alert-info" style={{ marginTop: 12 }}>
                          Discrepancy not flagged: report spans multiple currencies, so reconciliation
                          requires FX rates not available in this system.
                        </div>
                      )}
                      <div className="table-responsive" style={{ marginTop: 12 }}>
                        <table className="dash-table">
                          <thead>
                            <tr><th>Date</th><th>Kind</th><th>Ref</th><th>Debit</th><th>Credit</th><th>Balance</th><th>Detail</th></tr>
                          </thead>
                          <tbody>
                            {(ledger.rows ?? []).map((r, i) => (
                              <tr key={i}>
                                <td>{r.date}</td>
                                <td><span className="badge">{r.kind}</span></td>
                                <td><code>{r.ref}</code></td>
                                <td>{r.kind === "invoice" ? money(r.debit) : "—"}</td>
                                <td>{r.kind === "payment" ? money(r.credit) : "—"}</td>
                                <td>{money(r.balance)}</td>
                                <td>{r.method ? `${r.method} ${r.description ?? ""}` : (r.description ?? "")}</td>
                              </tr>
                            ))}
                            {(ledger.rows ?? []).length === 0 && (
                              <tr><td colSpan={7} className="text-muted">No activity in this window.</td></tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Ledger action buttons - separate from stored reports above */}
              {ledger && (
                <div className="ledger-actions" style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--border)" }}>
                  <div className="form-grid">
                    <div className="form-field">
                      <button className="btn btn-secondary btn-block" onClick={() => window.open('/api/ai/audit/export-ledger?customer_id=' + customerId + '&date_from=' + dateFrom + '&date_to=' + dateTo + '&format=pdf', '_blank')}>
                        <span className="svg-icon me-2">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M18 8h-1V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v2H4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h4v2h6v-2h2v2h4v2h2v-2h6v2h4zM6 16h4v2H6zM6 8h12v4H6zmM6 8h12v4H6"/></svg>
                        </span>
                        Download PDF
                      </button>
                    </div>
                    <div className="form-field">
                      <button className="btn btn-secondary btn-block" onClick={() => window.open('/api/ai/audit/export-ledger?customer_id=' + customerId + '&date_from=' + dateFrom + '&date_to=' + dateTo + '&format=xlsx', '_blank')}>
                        <span className="svg-icon me-2">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-8 10h2v2h-2zM5 11h2v2H5zM5 15h2v2H5z"/></svg>
                        </span>
                        Download Excel
                      </button>
                    </div>
                    <div className="form-field">
                      <button className="btn btn-primary btn-block" onClick={() => window.print()}>
                        <span className="svg-icon me-2">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 14c0 1.1.9 2 2 2h2c1.1 0 2-.9 2-2v-2c0-1.1-.9-2-2-2h-2c-1.1 0-2 .9-2 2v2zm-2 4h2v2h-2zM5 11h2v2H5v-4zm0 4h2v2H5v-4zm4-5.6h2v2h-2v-2zm0 8.6h2v2h-2v-2zm2.8-2.8h1.4v1.4h-1.4zM6.6 10.6h1.4v1.4h-1.4zM18 6h2v2h-2V6zm0 4h2v2h-2v-4zm-6.4 1.2h1.4v1.4h-1.4zM13.4 13.4h1.4v1.4h-1.4zM2 22c.7 0 1.4-.2 2-.6l1.5-1.5c.5-.5.6-1.3.4-2l-1.1-1.1c-.3-.3-1-.3-1.3 0L5.8 15.1c-.3.4-.8.6-1.3.4l-3.6 3.6c-.4.4-.8.7-1.2.5l-1.5-1.5c-.3-.3-.8-.5-1.2-.3l-2 2z"/></svg>
                        </span>
                        Print Ledger
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="dash-card" style={{ marginTop: 24 }}>
                <div className="card-header"><strong>Stored reports</strong></div>
                <div className="card-body">
                  {reports.length === 0 ? <p className="text-muted">No stored reports yet.</p> : (
                    <div className="table-responsive">
                      <table className="dash-table">
                        <thead><tr><th>Date</th><th>Status</th><th></th></tr></thead>
                        <tbody>
                          {reports.map((r) => (
                            <tr key={r.id}>
                              <td>{r.report_date}</td>
                              <td><span className="badge">{r.status}</span></td>
                              <td><button className="btn btn-sm btn-secondary" onClick={() => viewReport(r.report_date)}>View</button></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="text-muted" style={{ marginBottom: 0 }}>
                    Reports are duplicate-safe: regenerating the same date returns the stored report unchanged
                    (<code>already_existed</code>), so figures can never drift between regenerations.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}