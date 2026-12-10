"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import type { PaymentReceipt, BusinessPaymentAccount } from "@/lib/types";
import { formatMoney } from "@/lib/utils";

export default function ReceiptsPage() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [receipts, setReceipts] = useState<PaymentReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingReceipt, setEditingReceipt] = useState<PaymentReceipt | null>(null);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [paymentAccounts, setPaymentAccounts] = useState<BusinessPaymentAccount[]>([]);
  const [filterStatus, setFilterStatus] = useState<"all" | "draft" | "issued" | "cancelled">("all");

  const [formData, setFormData] = useState({
    invoice_id: "",
    receipt_number: "",
    customer_name: "",
    customer_company: "",
    amount: 0,
    currency: "PKR",
    payment_method: "bank_transfer",
    payment_account_id: "",
    payment_reference: "",
    received_date: new Date().toISOString().split("T")[0],
    notes: "",
    status: "draft" as "draft" | "issued" | "cancelled",
  });

  useEffect(() => {
    async function loadData() {
      const supabase = createClient();
      
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        window.location.href = "/login";
        return;
      }

      // Get profile
      const { data: profileData } = await supabase
        .from("profiles")
        .select("full_name, company_name, email, role")
        .eq("id", user.id)
        .maybeSingle();

      if (profileData) {
        setProfile(profileData as any);
      }

      // Get subscription
      const { data: subData } = await supabase
        .from("subscriptions")
        .select("plan, status, expires_at")
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();

      if (subData) {
        setSubscription(subData as any);
      }

      // Get payment accounts
      const { data: accountsData } = await supabase
        .from("business_payment_accounts")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .order("display_order", { ascending: true });

      if (accountsData) {
        setPaymentAccounts(accountsData as any);
      }

      // Get receipts
      await loadReceipts();

      setLoading(false);
    }

    loadData();
  }, [filterStatus]);

  const loadReceipts = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    let query = supabase
      .from("payment_receipts")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (filterStatus !== "all") {
      query = query.eq("status", filterStatus);
    }

    const { data: receiptsData } = await query;
    if (receiptsData) {
      setReceipts(receiptsData as any);
    }
  };

  const resetForm = () => {
    setFormData({
      invoice_id: "",
      receipt_number: "",
      customer_name: "",
      customer_company: "",
      amount: 0,
      currency: "PKR",
      payment_method: "bank_transfer",
      payment_account_id: "",
      payment_reference: "",
      received_date: new Date().toISOString().split("T")[0],
      notes: "",
      status: "draft",
    });
    setEditingReceipt(null);
  };

  const openModal = (receipt?: PaymentReceipt) => {
    if (receipt) {
      setEditingReceipt(receipt);
      setFormData({
        invoice_id: receipt.invoice_id || "",
        receipt_number: receipt.receipt_number,
        customer_name: receipt.customer_name,
        customer_company: receipt.customer_company || "",
        amount: receipt.amount || receipt.amount_received || 0,
        currency: receipt.currency || "PKR",
        payment_method: receipt.payment_method,
        payment_account_id: receipt.payment_account_id || "",
        payment_reference: receipt.payment_reference || receipt.transaction_reference || "",
        received_date: (receipt.received_date || receipt.receipt_date || new Date().toISOString()).split("T")[0],
        notes: receipt.notes || "",
        status: (receipt.status as "draft" | "issued" | "cancelled") || "draft",
      });
    } else {
      resetForm();
      // Auto-generate receipt number
      const nextNum = receipts.length + 1;
      setFormData(prev => ({
        ...prev,
        receipt_number: `RCP-${new Date().getFullYear()}-${String(nextNum).padStart(4, "0")}`,
      }));
    }
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    resetForm();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!formData.customer_name.trim()) {
      setMessage({ text: "Customer name is required", type: "error" });
      return;
    }
    if (formData.amount <= 0) {
      setMessage({ text: "Amount must be greater than 0", type: "error" });
      return;
    }

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      // Get business settings
      const { data: settings } = await supabase
        .from("business_settings")
        .select("id")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!settings) throw new Error("Business settings not configured");

      // If issuing, generate receipt number if not set
      let receiptNumber = formData.receipt_number;
      if (formData.status === "issued" && !receiptNumber) {
        const { count } = await supabase
          .from("payment_receipts")
          .select("*", { count: "exact", head: true })
          .eq("user_id", user.id);
        receiptNumber = `RCP-${new Date().getFullYear()}-${String((count || 0) + 1).padStart(4, "0")}`;
      }

      let result;
      if (editingReceipt) {
        const { error } = await supabase
          .from("payment_receipts")
          .update({
            ...formData,
            receipt_number: receiptNumber,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingReceipt.id)
          .eq("user_id", user.id);

        if (error) throw error;
        result = { ...editingReceipt, ...formData, receipt_number: receiptNumber };
      } else {
        const { data, error } = await supabase
          .from("payment_receipts")
          .insert({
            user_id: user.id,
            business_settings_id: settings.id,
            ...formData,
            receipt_number: receiptNumber,
          })
          .select()
          .single();

        if (error) throw error;
        result = data;
      }

      setMessage({ text: editingReceipt ? "Receipt updated" : "Receipt created", type: "success" });
      closeModal();
      await loadReceipts();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to save receipt", type: "error" });
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this receipt? This cannot be undone.")) return;

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("payment_receipts")
        .delete()
        .eq("id", id)
        .eq("user_id", user?.id);

      if (error) throw error;

      setMessage({ text: "Receipt deleted", type: "success" });
      setReceipts(prev => prev.filter(r => r.id !== id));
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to delete", type: "error" });
    }
  };

  const handlePrint = (receipt: PaymentReceipt) => {
    // Open print dialog for the receipt
    window.open(`/account/business/receipts/${receipt.id}/print`, "_blank");
  };

  const handleDownloadPDF = async (receipt: PaymentReceipt) => {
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

  const handleDownloadExcel = async (receipt: PaymentReceipt) => {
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

  const getStatusBadge = (status: string) => {
    const badges: Record<string, string> = {
      draft: "status-badge draft",
      issued: "status-badge issued",
      cancelled: "status-badge cancelled",
    };
    return badges[status] || "status-badge";
  };

  const getMethodLabel = (method: string) => {
    const labels: Record<string, string> = {
      bank_transfer: "Bank Transfer",
      easypaisa: "Easypaisa",
      tron_trx: "TRON/TRX",
    };
    return labels[method] || method;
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
      subtitle="Manage payment receipts for your invoices"
      actions={
        <button className="btn btn-primary" onClick={() => openModal()}>
          + New Receipt
        </button>
      }
    >
      {message && (
        <div className={`alert alert-${message.type}`} style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      <div style={{ marginBottom: 20, display: "flex", gap: 12, flexWrap: "wrap" }}>
        {["all", "draft", "issued", "cancelled"].map(status => (
          <button
            key={status}
            className={`btn ${filterStatus === status ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setFilterStatus(status as any)}
            style={{ textTransform: "capitalize" }}
          >
            {status} ({receipts.filter(r => filterStatus === "all" ? true : r.status === status).length})
          </button>
        ))}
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
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {receipts.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: "center", padding: 40 }}>
                  No receipts yet. Click "New Receipt" to create your first payment receipt.
                </td>
              </tr>
            ) : (
              receipts.map(receipt => (
                <tr key={receipt.id}>
                  <td>
                    <strong>{receipt.receipt_number}</strong>
                    {receipt.invoice_id && (
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        Invoice: {receipt.invoice_id}
                      </div>
                    )}
                  </td>
                  <td>{new Date(receipt.received_date || receipt.receipt_date).toLocaleDateString()}</td>
                  <td>
                    {receipt.customer_name}
                    {receipt.customer_company && (
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        {receipt.customer_company}
                      </div>
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {formatMoney(receipt.amount || receipt.amount_received, receipt.currency || "PKR")}
                  </td>
                  <td>
                    <span className="badge">{getMethodLabel(receipt.payment_method)}</span>
                  </td>
                  <td>{receipt.payment_reference || receipt.transaction_reference || "-"}</td>
                  <td>
                    <span className={getStatusBadge(receipt.status || "draft")}>
                      {(receipt.status || "draft").charAt(0).toUpperCase() + (receipt.status || "draft").slice(1)}
                    </span>
                  </td>
                  <td>
                    <div className="action-buttons">
                      <Link href={`/account/business/receipts/${receipt.id}/print`} className="btn btn-sm btn-secondary">Preview</Link>
                      <button className="btn btn-sm" onClick={() => openModal(receipt)}>Edit</button>
                      <button className="btn btn-sm btn-secondary" onClick={() => handlePrint(receipt)}>Print</button>
                      <button className="btn btn-sm btn-secondary" onClick={() => handleDownloadPDF(receipt)}>PDF</button>
                      <button className="btn btn-sm btn-secondary" onClick={() => handleDownloadExcel(receipt)}>Excel</button>
                      {(receipt.status || "draft") === "draft" && (
                        <button 
                          className="btn btn-sm btn-primary" 
                          onClick={(e) => {
                            e.preventDefault();
                            // Quick issue action
                            if (confirm("Mark as issued?")) {
                              // This would call an API to update status
                              // handleSubmit(new Event("submit"));
                            }
                          }}
                        >
                          Issue
                        </button>
                      )}
                      <button className="btn btn-sm btn-danger" onClick={() => handleDelete(receipt.id)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal" style={{ maxWidth: "700px" }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{editingReceipt ? "Edit Receipt" : "New Payment Receipt"}</h3>
              <button className="modal-close" onClick={closeModal}>✕</button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body">
                <div className="form-row">
                  <div className="form-group">
                    <label>Receipt Number</label>
                    <input
                      type="text"
                      name="receipt_number"
                      value={formData.receipt_number}
                      onChange={(e) => setFormData({ ...formData, receipt_number: e.target.value })}
                      readOnly={editingReceipt?.status === "issued"}
                    />
                  </div>
                  <div className="form-group">
                    <label>Status</label>
                    <select
                      name="status"
                      value={formData.status}
                      onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                    >
                      <option value="draft">Draft</option>
                      <option value="issued">Issued</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Invoice ID (Optional)</label>
                    <input
                      type="text"
                      name="invoice_id"
                      value={formData.invoice_id}
                      onChange={(e) => setFormData({ ...formData, invoice_id: e.target.value })}
                      placeholder="Link to invoice number"
                    />
                  </div>
                  <div className="form-group">
                    <label>Received Date</label>
                    <input
                      type="date"
                      name="received_date"
                      value={formData.received_date}
                      onChange={(e) => setFormData({ ...formData, received_date: e.target.value })}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Customer Name *</label>
                    <input
                      type="text"
                      name="customer_name"
                      value={formData.customer_name}
                      onChange={(e) => setFormData({ ...formData, customer_name: e.target.value })}
                      required
                      autoFocus
                    />
                  </div>
                  <div className="form-group">
                    <label>Customer Company</label>
                    <input
                      type="text"
                      name="customer_company"
                      value={formData.customer_company}
                      onChange={(e) => setFormData({ ...formData, customer_company: e.target.value })}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Amount *</label>
                    <input
                      type="number"
                      name="amount"
                      value={formData.amount}
                      onChange={(e) => setFormData({ ...formData, amount: parseFloat(e.target.value) || 0 })}
                      min="0.01"
                      step="0.01"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Currency</label>
                    <select
                      name="currency"
                      value={formData.currency}
                      onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                    >
                      <option value="PKR">PKR</option>
                      <option value="USD">USD</option>
                      <option value="AED">AED</option>
                      <option value="SAR">SAR</option>
                      <option value="EUR">EUR</option>
                      <option value="GBP">GBP</option>
                    </select>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Payment Method *</label>
                    <select
                      name="payment_method"
                      value={formData.payment_method}
                      onChange={(e) => setFormData({ ...formData, payment_method: e.target.value as any })}
                    >
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="easypaisa">Easypaisa</option>
                      <option value="tron_trx">TRON/TRX</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Payment Account</label>
                    <select
                      name="payment_account_id"
                      value={formData.payment_account_id}
                      onChange={(e) => setFormData({ ...formData, payment_account_id: e.target.value })}
                    >
                      <option value="">Select account...</option>
                      {paymentAccounts.map(account => (
                        <option key={account.id} value={account.id}>
                          {account.account_name} ({account.account_type})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Payment Reference</label>
                    <input
                      type="text"
                      name="payment_reference"
                      value={formData.payment_reference}
                      onChange={(e) => setFormData({ ...formData, payment_reference: e.target.value })}
                      placeholder="Transaction ID, check number, etc."
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Notes</label>
                    <textarea
                      name="notes"
                      value={formData.notes}
                      onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      rows={3}
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={closeModal}>Cancel</button>
                <button type="submit" className="btn btn-primary">
                  {editingReceipt ? "Update" : "Create"} Receipt
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}