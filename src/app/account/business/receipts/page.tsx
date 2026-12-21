"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { PaymentReceipt } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import { getPaymentMethodLabel as getMethodLabel } from "@/lib/business/payment-methods";

interface EnrichedReceipt extends PaymentReceipt {
  invoice_number?: string | null;
  invoice_currency?: string | null;
}

const CORRECTION_FIELDS: { value: string; label: string }[] = [
  { value: "amount_received", label: "Amount received" },
  { value: "receipt_date", label: "Receipt date" },
  { value: "customer_name", label: "Customer name" },
  { value: "payment_method", label: "Payment method" },
  { value: "transaction_reference", label: "Transaction reference" },
  { value: "description", label: "Description" },
];

function ReceiptsPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [receipts, setReceipts] = useState<EnrichedReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);

  // Permitted edit (notes / authorised signatory only)
  const [editingReceipt, setEditingReceipt] = useState<EnrichedReceipt | null>(null);
  const [editForm, setEditForm] = useState({ notes: "", authorised_signatory: "" });
  const [savingEdit, setSavingEdit] = useState(false);

  // Audited financial correction request
  const [correctingReceipt, setCorrectingReceipt] = useState<EnrichedReceipt | null>(null);
  const [correctionForm, setCorrectionForm] = useState({
    field: "amount_received",
    new_value: "",
    reason: "",
  });
  const [submittingCorrection, setSubmittingCorrection] = useState(false);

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

      await loadReceipts();
      setLoading(false);
    }

    loadData();
  }, []);

  const loadReceipts = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: receiptsData, error } = await supabase
      .from("payment_receipts")
      .select(`
        *,
        sales_invoices!left (invoice_number, currency)
      `)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    if (error) {
      setMessage({ text: error.message, type: "error" });
      return;
    }

    if (receiptsData) {
      const enriched: EnrichedReceipt[] = receiptsData.map((r: any) => ({
        ...r,
        invoice_number: r.sales_invoices?.invoice_number || null,
        invoice_currency: r.sales_invoices?.currency || null,
      }));
      setReceipts(enriched);
    }
  };

  const openEditModal = (receipt: EnrichedReceipt) => {
    setEditingReceipt(receipt);
    setEditForm({
      notes: receipt.notes || "",
      authorised_signatory: receipt.authorised_signatory || "",
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReceipt) return;
    setSavingEdit(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      // Only notes and authorised_signatory are permitted to change on an
      // issued receipt; the DB guard rejects any other field and records an
      // audit event automatically.
      const { error } = await supabase
        .from("payment_receipts")
        .update({
          notes: editForm.notes.trim() ? editForm.notes : null,
          authorised_signatory: editForm.authorised_signatory.trim()
            ? editForm.authorised_signatory
            : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", editingReceipt.id)
        .eq("user_id", user.id);

      if (error) throw error;

      setMessage({ text: "Receipt notes / signatory updated and audited", type: "success" });
      setEditingReceipt(null);
      await loadReceipts();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to update receipt", type: "error" });
    } finally {
      setSavingEdit(false);
    }
  };

  const openCorrectionModal = (receipt: EnrichedReceipt) => {
    setCorrectingReceipt(receipt);
    setCorrectionForm({ field: "amount_received", new_value: "", reason: "" });
  };

  const handleRequestCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingReceipt) return;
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

      const { data: rpcResult, error } = await supabase.rpc("request_receipt_correction", {
        p_receipt_id: correctingReceipt.id,
        p_reason: correctionForm.reason.trim(),
        p_requested_changes: requestedChanges,
      });

      if (error) throw error;
      if (!rpcResult?.success) {
        throw new Error(rpcResult?.error || "Failed to submit correction request");
      }

      setMessage({
        text: "Correction request submitted for review. Issued receipts are never edited or deleted directly.",
        type: "success",
      });
      setCorrectingReceipt(null);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to submit correction request", type: "error" });
    } finally {
      setSubmittingCorrection(false);
    }
  };

  const handlePrint = (receipt: EnrichedReceipt) => {
    window.open(`/account/business/receipts/${receipt.id}/print`, "_blank");
  };

  const handleDownloadPDF = async (receipt: EnrichedReceipt) => {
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

  const handleDownloadExcel = async (receipt: EnrichedReceipt) => {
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


  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Payment Receipts"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="Payment Receipts"
      subtitle="Issued receipts for your verified payments"
    >
      {message && (
        <div className={`alert alert-${message.type}`} style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      <div className="alert" style={{ marginBottom: 20 }}>
        Receipts are issued automatically when a payment is verified. Issued receipts cannot be
        deleted, and financial fields cannot be edited directly. You may update notes and the
        authorised signatory, or submit an audited correction request for amounts or dates.
      </div>

      <div className="table-responsive">
        <table className="data-table">
          <thead>
            <tr>
              <th>Receipt #</th>
              <th>Date</th>
              <th>Customer</th>
              <th style={{ textAlign: "right" }}>Amount</th>
              <th>Method</th>
              <th>Reference</th>
              <th>Invoice</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {receipts.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: "center", padding: 40 }}>
                  No receipts yet. Receipts are generated automatically when you verify a payment on an invoice.
                </td>
              </tr>
            ) : (
              receipts.map(receipt => (
                <tr key={receipt.id}>
                  <td>
                    <strong>{receipt.receipt_number}</strong>
                  </td>
                  <td>{new Date(receipt.receipt_date).toLocaleDateString()}</td>
                  <td>{receipt.customer_name}</td>
                  <td style={{ textAlign: "right" }}>
                    {formatMoney(receipt.amount_received, receipt.invoice_currency || "PKR")}
                  </td>
                  <td>
                    <span className="badge">{getMethodLabel(receipt.payment_method)}</span>
                  </td>
                  <td>{receipt.transaction_reference || "-"}</td>
                  <td>
                    {receipt.invoice_number ? (
                      <Link href={`/account/business/invoices/${receipt.invoice_id}`} className="text-primary">
                        {receipt.invoice_number}
                      </Link>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td>
                    <div className="action-buttons">
                      <Link href={`/account/business/receipts/${receipt.id}`} className="btn btn-sm btn-secondary">View</Link>
                      <Link href={`/account/business/receipts/${receipt.id}/print`} className="btn btn-sm btn-secondary">Preview</Link>
                      <button className="btn btn-sm btn-secondary" onClick={() => handlePrint(receipt)}>Print</button>
                      <button className="btn btn-sm btn-secondary" onClick={() => handleDownloadPDF(receipt)}>PDF</button>
                      <button className="btn btn-sm btn-secondary" onClick={() => handleDownloadExcel(receipt)}>Excel</button>
                      <button className="btn btn-sm" onClick={() => openEditModal(receipt)}>Edit Notes</button>
                      <button className="btn btn-sm btn-secondary" onClick={() => openCorrectionModal(receipt)}>Request Correction</button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Permitted edit modal: notes + authorised signatory only */}
      {editingReceipt && (
        <div className="modal-overlay" onClick={() => setEditingReceipt(null)}>
          <div className="modal" style={{ maxWidth: "600px" }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Edit Receipt {editingReceipt.receipt_number}</h3>
              <button className="modal-close" onClick={() => setEditingReceipt(null)}>✕</button>
            </div>
            <form onSubmit={handleSaveEdit}>
              <div className="modal-body">
                <p className="text-muted" style={{ marginBottom: 16, fontSize: 13 }}>
                  Only the notes and authorised signatory can be changed on an issued receipt.
                  Financial fields (amount, date, method, customer, invoice) are protected.
                </p>
                <div className="form-group">
                  <label>Authorised Signatory</label>
                  <input
                    type="text"
                    value={editForm.authorised_signatory}
                    onChange={(e) => setEditForm({ ...editForm, authorised_signatory: e.target.value })}
                    placeholder="Name on receipt"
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
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setEditingReceipt(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={savingEdit}>
                  {savingEdit ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Audited correction request modal */}
      {correctingReceipt && (
        <div className="modal-overlay" onClick={() => setCorrectingReceipt(null)}>
          <div className="modal" style={{ maxWidth: "600px" }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Request Correction — {correctingReceipt.receipt_number}</h3>
              <button className="modal-close" onClick={() => setCorrectingReceipt(null)}>✕</button>
            </div>
            <form onSubmit={handleRequestCorrection}>
              <div className="modal-body">
                <p className="text-muted" style={{ marginBottom: 16, fontSize: 13 }}>
                  Issued receipts are immutable financial records. Your request will be recorded
                  with an audit trail for review; the original receipt is not modified or deleted.
                </p>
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
                    placeholder="Explain why this correction is needed"
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setCorrectingReceipt(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submittingCorrection}>
                  {submittingCorrection ? "Submitting..." : "Submit Correction Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}

export default function ReceiptsPage() {
  return (
    <SubscriptionGate title="Payment Receipts">
      <ReceiptsPageInner />
    </SubscriptionGate>
  );
}
