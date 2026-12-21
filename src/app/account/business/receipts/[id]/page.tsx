"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import { formatMoney } from "@/lib/utils";
import { getPaymentMethodLabel as getMethodLabel } from "@/lib/business/payment-methods";
import type { PaymentReceipt } from "@/lib/types";

interface ReceiptCorrection {
  id: string;
  kind: "correction" | "permitted_edit";
  status: "pending" | "applied" | "rejected";
  reason: string;
  requested_changes: Record<string, unknown>;
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface EnrichedReceipt extends PaymentReceipt {
  invoice_number?: string | null;
  invoice_grand_total?: number | null;
  invoice_amount_paid?: number | null;
  invoice_amount_paid_at_issuance?: number | null;
  invoice_previous_balance?: number | null;
  invoice_remaining_balance?: number | null;
  invoice_currency?: string;
  business_name?: string;
  business_address?: string;
  business_phone?: string;
  business_email?: string;
  business_tax_number?: string;
  customer_phone?: string | null;
  customer_email?: string | null;
  payment_amount?: number;
  payment_date?: string;
  payment_reference?: string;
  payment_tron_tx_id?: string | null;
}

const CORRECTION_FIELDS: { value: string; label: string }[] = [
  { value: "amount_received", label: "Amount received" },
  { value: "receipt_date", label: "Receipt date" },
  { value: "customer_name", label: "Customer name" },
  { value: "payment_method", label: "Payment method" },
  { value: "transaction_reference", label: "Transaction reference" },
  { value: "description", label: "Description" },
];

// Human-readable field names for audit display
const FIELD_LABELS: Record<string, string> = {
  amount_received: "Amount Received",
  receipt_date: "Receipt Date",
  customer_name: "Customer Name",
  payment_method: "Payment Method",
  transaction_reference: "Transaction Reference",
  description: "Description",
  notes: "Notes",
  authorised_signatory: "Authorised Signatory",
};

function ReceiptDetailPageInner({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [receipt, setReceipt] = useState<EnrichedReceipt | null>(null);
  const [corrections, setCorrections] = useState<ReceiptCorrection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);

  const [editForm, setEditForm] = useState({ notes: "", authorised_signatory: "" });
  const [savingEdit, setSavingEdit] = useState(false);

  const [correctionForm, setCorrectionForm] = useState({
    field: "amount_received",
    new_value: "",
    reason: "",
  });
  const [submittingCorrection, setSubmittingCorrection] = useState(false);

  const loadCorrections = useCallback(async (receiptId: string) => {
    const supabase = createClient();
    const { data } = await supabase
      .from("payment_receipt_corrections")
      .select("id, kind, status, reason, requested_changes, resolution_note, created_at, resolved_at")
      .eq("receipt_id", receiptId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
    setCorrections((data as ReceiptCorrection[]) || []);
  }, []);

  useEffect(() => {
    async function loadData() {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();

      if (!user) {
        window.location.href = "/login";
        return;
      }

      const { data: profileData } = await supabase
        .from("profiles")
        .select("full_name, company_name, email, role")
        .eq("id", user.id)
        .maybeSingle();

      if (profileData) {
        setProfile(profileData as any);
      }

      const { data: subData } = await supabase
        .from("subscriptions")
        .select("plan, status, expires_at")
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();

      if (subData) {
        setSubscription(subData as any);
      }

      const { id } = await params;

      const { data: receiptData, error: receiptError } = await supabase
        .from("payment_receipts")
        .select(`
          *,
          sales_invoices!left (
            id,
            invoice_number,
            grand_total,
            amount_paid,
            previous_balance,
            remaining_balance,
            currency,
            business_settings!inner (
              business_name,
              business_address,
              phone,
              email,
              tax_registration_number
            ),
            business_customers!left (
              phone,
              email
            )
          ),
          invoice_payments!left (
            id,
            amount,
            payment_method,
            payment_date,
            transaction_reference,
            tron_tx_id
          )
        `)
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (receiptError) {
        setError(receiptError.message);
        setLoading(false);
        return;
      }

      if (!receiptData) {
        setError("Receipt not found.");
        setLoading(false);
        return;
      }

      const enriched: EnrichedReceipt = {
        ...receiptData,
        invoice_number: (receiptData as any).sales_invoices?.invoice_number || null,
        invoice_grand_total: (receiptData as any).sales_invoices?.grand_total || null,
        invoice_amount_paid: (receiptData as any).sales_invoices?.amount_paid || null,
        invoice_amount_paid_at_issuance:
          (receiptData as any).sales_invoices?.grand_total != null && receiptData.remaining_balance != null
            ? Math.round(
                ((receiptData as any).sales_invoices.grand_total +
                  ((receiptData as any).sales_invoices.previous_balance || 0) -
                  receiptData.remaining_balance) *
                  100,
              ) / 100
            : null,
        invoice_previous_balance: (receiptData as any).sales_invoices?.previous_balance || null,
        invoice_remaining_balance: (receiptData as any).sales_invoices?.remaining_balance || null,
        invoice_currency: (receiptData as any).sales_invoices?.currency || null,
        business_name: (receiptData as any).sales_invoices?.business_settings?.business_name || "",
        business_address: (receiptData as any).sales_invoices?.business_settings?.business_address || "",
        business_phone: (receiptData as any).sales_invoices?.business_settings?.phone || "",
        business_email: (receiptData as any).sales_invoices?.business_settings?.email || "",
        business_tax_number: (receiptData as any).sales_invoices?.business_settings?.tax_registration_number || "",
        customer_phone: (receiptData as any).sales_invoices?.business_customers?.phone || null,
        customer_email: (receiptData as any).sales_invoices?.business_customers?.email || null,
        payment_method: (receiptData as any).invoice_payments?.payment_method || receiptData.payment_method || "",
        payment_amount: (receiptData as any).invoice_payments?.amount || 0,
        payment_date: (receiptData as any).invoice_payments?.payment_date || "",
        payment_reference: (receiptData as any).invoice_payments?.transaction_reference || "",
        payment_tron_tx_id: (receiptData as any).invoice_payments?.tron_tx_id || null,
      };

      setReceipt(enriched);
      setEditForm({
        notes: enriched.notes || "",
        authorised_signatory: enriched.authorised_signatory || "",
      });
      await loadCorrections(enriched.id);
      setLoading(false);
    }

    loadData();
  }, [params, loadCorrections]);

  const handlePrint = () => {
    if (receipt) {
      window.open(`/account/business/receipts/${receipt.id}/print`, "_blank");
    }
  };

  const handleDownloadPDF = async () => {
    if (!receipt) return;
    try {
      const response = await fetch(`/api/business/receipts/${receipt.id}/pdf`);
      if (!response.ok) throw new Error("Failed to generate PDF");

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${receipt.receipt_number}.pdf`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to download PDF", type: "error" });
    }
  };

  const handleDownloadExcel = async () => {
    if (!receipt) return;
    try {
      const response = await fetch(`/api/business/receipts/${receipt.id}/excel`);
      if (!response.ok) throw new Error("Failed to generate Excel");

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${receipt.receipt_number}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to download Excel", type: "error" });
    }
  };

  const handleSavePermittedEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receipt) return;
    setSavingEdit(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      const { error: updateError } = await supabase
        .from("payment_receipts")
        .update({
          notes: editForm.notes.trim() ? editForm.notes : null,
          authorised_signatory: editForm.authorised_signatory.trim()
            ? editForm.authorised_signatory
            : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", receipt.id)
        .eq("user_id", user.id);

      if (updateError) throw updateError;

      setReceipt({
        ...receipt,
        notes: editForm.notes.trim() ? editForm.notes : null,
        authorised_signatory: editForm.authorised_signatory.trim()
          ? editForm.authorised_signatory
          : null,
      });
      setMessage({ text: "Receipt notes / signatory updated and audited", type: "success" });
      await loadCorrections(receipt.id);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to update receipt", type: "error" });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRequestCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receipt) return;
    if (!correctionForm.new_value.trim()) {
      setMessage({ text: "Enter the corrected value", type: "error" });
      return;
    }
    if (!correctionForm.reason.trim()) {
      setMessage({ text: "A reason is required", type: "error" });
      return;
    }

    setSubmittingCorrection(true);
    try {
      const supabase = createClient();
      const requestedChanges: Record<string, string> = {};
      requestedChanges[correctionForm.field] =
        correctionForm.field === "amount_received"
          ? String(Number(correctionForm.new_value))
          : correctionForm.new_value.trim();

      const { data: rpcResult, error: rpcError } = await supabase.rpc("request_receipt_correction", {
        p_receipt_id: receipt.id,
        p_reason: correctionForm.reason.trim(),
        p_requested_changes: requestedChanges,
      });

      if (rpcError) throw rpcError;
      if (!rpcResult?.success) {
        throw new Error(rpcResult?.error || "Failed to submit correction request");
      }

      setMessage({
        text: "Correction request submitted for review. The issued receipt remains unchanged.",
        type: "success",
      });
      setCorrectionForm({ field: "amount_received", new_value: "", reason: "" });
      await loadCorrections(receipt.id);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to submit correction request", type: "error" });
    } finally {
      setSubmittingCorrection(false);
    }
  };


  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Receipt Details"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  if (error || !receipt) {
    return (
      <DashboardShell
        profile={profile!}
        subscription={subscription}
        title="Receipt Details"
        subtitle="Error"
      >
        <div className="alert error">{error || "Receipt not found."}</div>
        <Link href="/account/business/receipts" className="btn btn-secondary">
          Back to Receipts
        </Link>
      </DashboardShell>
    );
  }

  const actions = (
    <div style={{ display: "flex", gap: 8 }}>
      <Link href={`/account/business/receipts/${receipt.id}/print`} target="_blank" className="btn btn-secondary">Preview</Link>
      <button className="btn btn-secondary" onClick={handlePrint}>Print</button>
      <button className="btn btn-secondary" onClick={handleDownloadPDF}>PDF</button>
      <button className="btn btn-secondary" onClick={handleDownloadExcel}>Excel</button>
    </div>
  );

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="Receipt Details"
      subtitle={`Receipt ${receipt.receipt_number}`}
      actions={actions}
    >
      {message && (
        <div className={`alert alert-${message.type}`} style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
        <div className="card">
          <h3 style={{ marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #eee" }}>Receipt Information</h3>

          <div style={{ display: "grid", gap: 12 }}>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Receipt #</label>
              <div style={{ fontSize: 18, fontWeight: 600 }}>{receipt.receipt_number}</div>
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Date</label>
              <div>{new Date(receipt.receipt_date).toLocaleDateString("en-GB")}</div>
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Amount Received</label>
              <div style={{ fontSize: 20, fontWeight: 600, color: "#006600" }}>
                {formatMoney(receipt.amount_received, receipt.invoice_currency || "PKR")}
              </div>
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Payment Method</label>
              <div><span className="badge">{getMethodLabel(receipt.payment_method)}</span></div>
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Reference</label>
              <div>{receipt.transaction_reference || "—"}</div>
            </div>
            {receipt.payment_tron_tx_id && (
              <div>
                <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>TRX TXID</label>
                <div style={{ fontFamily: "monospace", fontSize: 12 }}>{receipt.payment_tron_tx_id}</div>
              </div>
            )}
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Authorised Signatory</label>
              <div>{receipt.authorised_signatory || "—"}</div>
            </div>
            {receipt.notes && (
              <div>
                <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Notes</label>
                <div style={{ whiteSpace: "pre-wrap" }}>{receipt.notes}</div>
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #eee" }}>Customer & Invoice</h3>

          <div style={{ display: "grid", gap: 12 }}>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Customer</label>
              <div style={{ fontWeight: 600 }}>{receipt.customer_name}</div>
              {receipt.customer_phone && <div style={{ fontSize: 12, color: "#666" }}>{receipt.customer_phone}</div>}
              {receipt.customer_email && <div style={{ fontSize: 12, color: "#666" }}>{receipt.customer_email}</div>}
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Invoice</label>
              {receipt.invoice_number ? (
                <Link href={`/account/business/invoices/${receipt.invoice_id}`} className="text-primary" style={{ fontWeight: 600 }}>
                  {receipt.invoice_number}
                </Link>
              ) : (
                <span className="text-muted">Not linked to an invoice</span>
              )}
            </div>
            {receipt.invoice_number && (
              <>
                <div>
                  <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Invoice Total</label>
                  <div>{formatMoney(receipt.invoice_grand_total || 0, receipt.invoice_currency || "PKR")}</div>
                </div>
                <div>
                  <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Amount Paid (at issuance)</label>
                  <div>
                    {formatMoney(
                      receipt.invoice_amount_paid_at_issuance ?? receipt.invoice_amount_paid ?? 0,
                      receipt.invoice_currency || "PKR",
                    )}
                  </div>
                  {receipt.invoice_amount_paid_at_issuance != null &&
                    receipt.invoice_amount_paid != null &&
                    Math.abs(receipt.invoice_amount_paid - receipt.invoice_amount_paid_at_issuance) > 0.005 && (
                      <>
                        <label className="text-muted" style={{ fontSize: 11, textTransform: "uppercase", marginTop: 8 }}>Current Invoice Paid</label>
                        <div style={{ fontSize: 13, color: "#666" }}>
                          {formatMoney(receipt.invoice_amount_paid, receipt.invoice_currency || "PKR")}
                        </div>
                      </>
                    )}
                </div>
                <div>
                  <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Outstanding (at receipt issuance)</label>
                  <div style={{ fontWeight: 600, color: receipt.remaining_balance > 0 ? "#cc0000" : "#006600" }}>
                    {formatMoney(receipt.remaining_balance, receipt.invoice_currency || "PKR")}
                  </div>
                  {receipt.invoice_remaining_balance != null && Math.abs((receipt.invoice_remaining_balance || 0) - receipt.remaining_balance) > 0.005 && (
                    <>
                      <label className="text-muted" style={{ fontSize: 11, textTransform: "uppercase", marginTop: 8 }}>Current Invoice Balance</label>
                      <div style={{ fontSize: 13, color: "#666" }}>
                        {formatMoney(receipt.invoice_remaining_balance, receipt.invoice_currency || "PKR")}
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="card" style={{ gridColumn: "1 / -1" }}>
          <h3 style={{ marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #eee" }}>Business Details</h3>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 16 }}>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Business Name</label>
              <div style={{ fontWeight: 600 }}>{receipt.business_name || "—"}</div>
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Address</label>
              <div style={{ whiteSpace: "pre-wrap" }}>{receipt.business_address || "—"}</div>
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Phone</label>
              <div>{receipt.business_phone || "—"}</div>
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Email</label>
              <div>{receipt.business_email || "—"}</div>
            </div>
            <div>
              <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Tax Number</label>
              <div>{receipt.business_tax_number || "—"}</div>
            </div>
          </div>
        </div>

        {receipt.payment_id && (
          <div className="card" style={{ gridColumn: "1 / -1" }}>
            <h3 style={{ marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #eee" }}>Payment Details</h3>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 16 }}>
              <div>
                <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Payment Method</label>
                <div><span className="badge">{getMethodLabel(receipt.payment_method)}</span></div>
              </div>
              <div>
                <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Amount</label>
                <div style={{ fontWeight: 600 }}>{formatMoney(receipt.payment_amount ?? 0, receipt.invoice_currency || "PKR")}</div>
              </div>
              <div>
                <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Date</label>
                <div>{receipt.payment_date ? new Date(receipt.payment_date).toLocaleDateString("en-GB") : "—"}</div>
              </div>
              <div>
                <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>Reference</label>
                <div>{receipt.payment_reference || "—"}</div>
              </div>
              {receipt.payment_tron_tx_id && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <label className="text-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>TRON Transaction ID</label>
                  <div style={{ fontFamily: "monospace", fontSize: 12 }}>{receipt.payment_tron_tx_id}</div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Permitted edits: notes + authorised signatory (audited) */}
        <div className="card">
          <h3 style={{ marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #eee" }}>Permitted Edits</h3>
          <p className="text-muted" style={{ fontSize: 13, marginBottom: 16 }}>
            Only notes and the authorised signatory can be changed. These changes are audited.
          </p>
          <form onSubmit={handleSavePermittedEdit}>
            <div className="form-group">
              <label>Authorised Signatory</label>
              <input
                type="text"
                value={editForm.authorised_signatory}
                onChange={(e) => setEditForm({ ...editForm, authorised_signatory: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Notes</label>
              <textarea
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                rows={3}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={savingEdit}>
              {savingEdit ? "Saving..." : "Save Permitted Changes"}
            </button>
          </form>
        </div>

        {/* Audited financial correction request */}
        <div className="card">
          <h3 style={{ marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #eee" }}>Request a Correction</h3>
          <p className="text-muted" style={{ fontSize: 13, marginBottom: 16 }}>
            Issued receipts are immutable. Submit a correction request for review instead of
            editing or deleting the receipt.
          </p>
          <form onSubmit={handleRequestCorrection}>
            <div className="form-group">
              <label>Field to correct</label>
              <select
                value={correctionForm.field}
                onChange={(e) => setCorrectionForm({ ...correctionForm, field: e.target.value })}
              >
                {CORRECTION_FIELDS.map(f => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Corrected value</label>
              <input
                type="text"
                value={correctionForm.new_value}
                onChange={(e) => setCorrectionForm({ ...correctionForm, new_value: e.target.value })}
                placeholder={
                  correctionForm.field === "amount_received"
                    ? "e.g. 2500.00"
                    : correctionForm.field === "receipt_date"
                      ? "YYYY-MM-DD"
                      : "Corrected value"
                }
              />
            </div>
            <div className="form-group">
              <label>Reason *</label>
              <textarea
                value={correctionForm.reason}
                onChange={(e) => setCorrectionForm({ ...correctionForm, reason: e.target.value })}
                rows={3}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={submittingCorrection}>
              {submittingCorrection ? "Submitting..." : "Submit Correction Request"}
            </button>
          </form>
        </div>

        <div className="card" style={{ gridColumn: "1 / -1" }}>
          <h3 style={{ marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #eee" }}>Correction & Audit History</h3>
          {corrections.length === 0 ? (
            <p className="text-muted">No correction or audit entries for this receipt yet.</p>
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Requested Changes</th>
                    <th>Reason</th>
                    <th>Resolution</th>
                  </tr>
                </thead>
                <tbody>
                  {corrections.map((c) => {
                    // Parse requested changes for readable display
                    const changes = c.requested_changes as Record<string, unknown>;
                    const changesDisplay = Object.entries(changes).map(([field, value]) => {
                      const label = FIELD_LABELS[field] || field;
                      return `${label}: ${String(value)}`;
                    }).join("; ");

                    return (
                      <tr key={c.id}>
                        <td>{new Date(c.created_at).toLocaleString()}</td>
                        <td>{c.kind === "permitted_edit" ? "Permitted edit" : "Correction request"}</td>
                        <td>
                          <span className={`badge badge-${c.status === "pending" ? "warning" : c.status === "applied" ? "success" : "danger"}`}>
                            {c.status.charAt(0).toUpperCase() + c.status.slice(1)}
                          </span>
                        </td>
                        <td style={{ fontSize: 12, whiteSpace: "pre-wrap" }}>{changesDisplay || "—"}</td>
                        <td style={{ fontSize: 12 }}>{c.reason}</td>
                        <td style={{ fontSize: 12 }}>
                          {c.resolution_note ? (
                            <>
                              {c.resolution_note}
                              {c.resolved_at && <br />}
                              <span style={{ color: "#666", fontSize: 11 }}>
                                Resolved: {new Date(c.resolved_at!).toLocaleString()}
                              </span>
                            </>
                          ) : c.resolved_at ? (
                            new Date(c.resolved_at).toLocaleString()
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div style={{ marginTop: 24, display: "flex", gap: 8 }}>
        <Link href="/account/business/receipts" className="btn btn-secondary">Back to Receipts</Link>
        {receipt.invoice_number && (
          <Link href={`/account/business/invoices/${receipt.invoice_id}`} className="btn btn-secondary">View Invoice</Link>
        )}
      </div>
    </DashboardShell>
  );
}

export default function ReceiptDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <SubscriptionGate title="Receipt Details">
      <ReceiptDetailPageInner params={params} />
    </SubscriptionGate>
  );
}
