"use client";

import { useCallback, useEffect, useState } from "react";

import {
  buildCurrencySummary,
  type NormalizedAuditReport as DailyReport,
  type AuditVersionRow,
} from "@/lib/audit/report";
import { day, stamp } from "@/lib/audit/tables";
import { resolveWorkspaceTimeZone, todayInTimeZone } from "@/lib/business/dates";
type Ledger = {
  success?: boolean;
  error?: string;
  code?: string;
  ledgers: Array<{
    currency: string;
    opening_balance: number;
    closing_balance: number;
    current_outstanding: number;
    discrepancy: number;
    rows: Array<{
      date: string;
      ref: string;
      debit: number;
      credit: number;
      balance: number;
      method?: string;
    }>;
  }>;
};
function Grid({ headers, rows }: { headers: string; rows: (string | number | null | undefined)[][] }) {
  return (
    <div style={{ overflowX: "auto", margin: "12px 0 22px" }}>
      <table className="dash-table">
        <thead>
          <tr>
            {headers.split("|").map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>{v ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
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
  const [versions, setVersions] = useState<AuditVersionRow[]>([]);
  const [zone, setZone] = useState("UTC");
  const [reportDate, setReportDate] = useState(today());
  const [report, setReport] = useState<DailyReport | null>(null);
  const [reports, setReports] = useState<
    Array<{ id: string; report_date: string; status: string; generated_at: string; version: number }>
  >([]);
  const [customers, setCustomers] = useState<
    Array<{ id: string; customer_name: string; company_name: string | null }>
  >([]);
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
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const [{ data: settings }, { data: profile }] = await Promise.all([
        supabase
          .from("business_settings")
          .select("timezone,default_currency")
          .eq("user_id", user.id)
          .maybeSingle(),
        supabase.from("profiles").select("country_code").eq("id", user.id).maybeSingle(),
      ]);
      const tz = resolveWorkspaceTimeZone({
        businessTimeZone: settings?.timezone,
        currency: settings?.default_currency,
        userCountryCode: profile?.country_code,
      });
      setZone(tz);
      setReportDate(todayInTimeZone(tz));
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

  async function generateReport(date = reportDate, stored = false) {
    setBusy(true);
    setMessage(null);
    setReport(null);
    setVersions([]);
    try {
      if (!stored) {
        const j = await post({ action: "daily_report", date });
        if (!j.success) throw Error(String(j.error || "Generation failed"));
      }
      const j = await post({ action: "get_report", date });
      if (j.error || !j.report) throw Error(String(j.error || "Report unavailable"));
      setReport((j.report as { payload: DailyReport }).payload);
      setVersions((j.versions || []) as AuditVersionRow[]);
      setReportDate(date);
      await loadReports();
    } catch (e) {
      setMessage({ kind: "err", text: String(e) });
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
      if (json.success === false || json.error) {
        setMessage({ kind: "err", text: String(json.code ?? json.error ?? "Ledger failed") });
        setLedger(null);
      } else {
        setLedger(json);
      }
    } catch (e) {
      setMessage({ kind: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  const ledgerUrl =
    "/api/ai/audit/export-ledger?" +
    new URLSearchParams({ customer_id: customerId, date_from: dateFrom, date_to: dateTo });
  return (
    <>
      {message && <p role="alert">{message.text}</p>}
      <section className="dash-card">
        <h3>Daily audit report</h3>
        <input
          aria-label="Report date"
          type="date"
          disabled={busy}
          value={reportDate}
          onChange={(e) => {
            setReportDate(e.target.value);
            setReport(null);
          }}
        />
        <button className="btn btn-primary" disabled={busy || !reportDate} onClick={() => generateReport()}>
          Generate report
        </button>{" "}
        {zone}
        {report && (
          <>
            <h3>
              {report.business_name} · {day(report.report_date)} · v{report.version}
            </h3>
            <p>
              Generated {stamp(report.generated_at, report.timezone || zone)}. Downloads refresh the selected
              day.
            </p>
            {["pdf", "xlsx"].map((f) => (
              <a
                key={f}
                className="btn btn-secondary"
                data-testid={"audit-export-" + f}
                href={"/api/ai/audit/export?date=" + report.report_date + "&format=" + f}
              >
                Download {f === "pdf" ? "PDF" : "Excel"}
              </a>
            ))}
            <h4>Sales and collections by currency</h4>
            <Grid
              headers="Currency|Invoices|Subtotal|Tax|Discount|Grand total|Paid|Outstanding|Verified payments|Verified total|Pending|Pending total|Receipts|Receipts total"
              rows={buildCurrencySummary(report).map((x) => [
                x.currency,
                x.invoice_count,
                money(x.subtotal),
                money(x.tax),
                money(x.discount),
                money(x.grand_total),
                money(x.amount_paid),
                money(x.outstanding),
                x.verified_count ?? 0,
                money(x.verified_total),
                x.pending_count ?? 0,
                money(x.pending_total),
                x.receipts_count,
                money(x.receipts_total),
              ])}
            />
            <h4>Payment methods</h4>
            <Grid
              headers="Currency|Method|Count|Total|Verified|Pending"
              rows={report.payments.method_breakdown.map((x) => [
                x.currency,
                x.method,
                x.count,
                money(x.total),
                money(x.verified_total),
                money(x.pending_total),
              ])}
            />
            <h4>Receipts by method</h4>
            <Grid
              headers="Currency|Method|Count|Total"
              rows={report.receipts.method_breakdown.map((x) => [
                x.currency,
                x.method,
                x.count,
                money(x.total),
              ])}
            />
            <h4>Top customers</h4>
            <Grid
              headers="Customer|Currency|Invoices|Invoiced|Paid"
              rows={report.top_customers.map((x) => [
                x.customer_name,
                x.currency,
                x.invoices,
                money(x.invoiced),
                money(x.paid),
              ])}
            />
            {report.discrepancies.length ? (
              report.discrepancies.map((x, i) => (
                <p role="alert" key={i}>
                  {JSON.stringify(x)}
                </p>
              ))
            ) : (
              <p>No discrepancies flagged.</p>
            )}
            <h4>Version history</h4>
            <Grid
              headers="Version|Generated|Reason"
              rows={versions.map((x) => [
                x.version,
                stamp(x.generated_at, report.timezone || zone),
                x.change_reason,
              ])}
            />
          </>
        )}
      </section>
      <section className="dash-card">
        <h3>Party ledger</h3>
        <fieldset disabled={busy} style={{ border: 0, display: "flex", gap: 12, flexWrap: "wrap" }}>
          <select
            aria-label="Customer"
            value={customerId}
            onChange={(e) => {
              setCustomerId(e.target.value);
              setLedger(null);
            }}
          >
            <option value="">Select a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.customer_name} {c.company_name}
              </option>
            ))}
          </select>
          <label>
            From{" "}
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setLedger(null);
              }}
            />
          </label>
          <label>
            To{" "}
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setLedger(null);
              }}
            />
          </label>
          <button className="btn btn-primary" disabled={!customerId} onClick={loadLedger}>
            Show ledger
          </button>
        </fieldset>
        {ledger && (
          <>
            {!ledger.ledgers?.length && <p>No ledger activity for this customer.</p>}
            {ledger.ledgers?.map((l) => (
              <div key={l.currency}>
                <h4>{l.currency} ledger</h4>
                <p>
                  Opening {money(l.opening_balance)} · Closing {money(l.closing_balance)} · Current
                  outstanding {money(l.current_outstanding)}
                </p>
                {Number(l.discrepancy) !== 0 && (
                  <p role="alert">Discrepancy {money(l.discrepancy, l.currency)}</p>
                )}
                <Grid
                  headers="Date|Reference|Method|Debit|Credit|Balance"
                  rows={l.rows.map((x) => [
                    day(x.date),
                    x.ref,
                    x.method,
                    money(x.debit),
                    money(x.credit),
                    money(x.balance),
                  ])}
                />
              </div>
            ))}
            <a className="btn btn-secondary" href={ledgerUrl + "&format=pdf"}>
              Download ledger PDF
            </a>
            <a className="btn btn-secondary" href={ledgerUrl + "&format=xlsx"}>
              Download ledger Excel
            </a>
            <a
              className="btn btn-primary"
              target="_blank"
              rel="noopener"
              href={ledgerUrl + "&format=pdf&inline=1"}
            >
              Print ledger
            </a>
          </>
        )}
      </section>
      <section className="dash-card">
        <h3>Stored reports</h3>
        {reports.map((r) => (
          <p key={r.id}>
            {day(r.report_date)} · v{r.version} · {stamp(r.generated_at, zone)}{" "}
            <button
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => generateReport(r.report_date, true)}
            >
              View
            </button>
          </p>
        ))}
      </section>
    </>
  );
}
