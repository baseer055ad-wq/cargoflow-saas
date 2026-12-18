"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { SalesInvoice, SalesInvoiceLine, InvoicePayment, PaymentReceipt } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";
import { PaymentModal, type PaymentFormData } from "@/components/PaymentModal";
import { getPaymentMethodLabel } from "@/lib/business/payment-methods";

interface InvoiceDetailData {
  invoice: SalesInvoice;
  lines: SalesInvoiceLine[];
  payments: InvoicePayment[];
  receipts: PaymentReceipt[];
  business_settings?: { timezone?: string | null; default_currency?: string | null } | null;
}

function InvoiceDetailPageInner({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string; payment?: string }> }) {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner"; country_code: string | null } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [data, setData] = useState<InvoiceDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentIdempotencyKey, setPaymentIdempotencyKey] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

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
        .select("full_name, company_name, email, role, country_code")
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

      // Get invoice detail
      const { id } = await params;
      const response = await fetch(`/api/business/invoices/${id}`);
      const result = await response.json();
      
      if (result.data) {
        // Defensive: ensure lines exists (handle any stale cache)
        const normalizedData = {
          ...result.data,
          lines: result.data.lines || result.data.sales_invoice_lines || [],
          business_settings: result.data.business_settings || (Array.isArray(result.data.business_settings) ? result.data.business_settings[0] : null),
        };
        setData(normalizedData);
      }
      setLoading(false);
    }

    loadData();

    // Show success toast if redirected from creation
    (async () => {
      const { created, payment } = await searchParams;
      if (created === "1") {
        setMessage({ text: "Invoice created successfully!", type: "success" });
      }
      if (payment === "1" && data) {
        handleRecordPayment();
      }
    })();
  }, [params, searchParams]);

  const reloadInvoice = async () => {
    if (!data) return;
    const reloadResponse = await fetch(`/api/business/invoices/${data.invoice.id}`);
    const reloadResult = await reloadResponse.json();
    if (reloadResult.data) setData(reloadResult.data);
  };

  const newIdempotencyKey = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const handleRecordPayment = () => {
    if (!data) return;
    setPaymentError(null);
    setPaymentIdempotencyKey(newIdempotencyKey());
    setPaymentModalOpen(true);
  };

  const closePaymentModal = () => {
    if (paymentSubmitting) return;
    setPaymentModalOpen(false);
    setPaymentError(null);
    setPaymentIdempotencyKey(null);
  };

  const handlePaymentSubmit = async (formData: PaymentFormData) => {
    if (!data) return;
    setPaymentSubmitting(true);
    setPaymentError(null);
    try {
      // Reuse the same idempotency key across retries of the same modal
      // session so a lost response / network failure cannot double-charge.
      const idempotencyKey = paymentIdempotencyKey || newIdempotencyKey();
      if (!paymentIdempotencyKey) setPaymentIdempotencyKey(idempotencyKey);
      const payload: Record<string, unknown> = {
        amount: formData.amount,
        payment_method: formData.payment_method,
        payment_date: formData.payment_date,
        transaction_reference: formData.transaction_reference,
        notes: formData.notes,
        idempotency_key: idempotencyKey,
      };
      if (formData.payment_method === "tron" && formData.transaction_reference) {
        payload.tron_tx_id = formData.transaction_reference;
      }
      const response = await fetch(`/api/business/invoices/${data.invoice.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(payload),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to record payment");

      const status = result.data?.status;
      setMessage({
        text: status === "verified"
          ? "Payment confirmed. Receipt generated and invoice updated."
          : "Payment recorded and pending verification.",
        type: "success",
      });
      setPaymentError(null);
      setPaymentModalOpen(false);
      setPaymentIdempotencyKey(null);
      // Reload
      await reloadInvoice();
    } catch (error: any) {
      const text = error.message || "Failed to record payment";
      setMessage({ text, type: "error" });
      // Also show inside the modal so the error is visible above the overlay.
      setPaymentError(text);
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const handleVerifyPayment = async (paymentId: string) => {
    if (!data || actionBusy) return;
    setActionBusy(`verify-${paymentId}`);
    setMessage(null);
    try {
      const response = await fetch(`/api/business/invoices/${data.invoice.id}/payments/${paymentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "verified" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to verify payment");
      setMessage({ text: "Payment verified. Receipt generated and invoice balance updated.", type: "success" });
      await reloadInvoice();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to verify payment", type: "error" });
    } finally {
      setActionBusy(null);
    }
  };

  const handleRejectPayment = async (paymentId: string) => {
    if (!data || actionBusy) return;
    if (!window.confirm("Reject this pending payment? Rejected payments cannot be verified later.")) return;
    setActionBusy(`reject-${paymentId}`);
    setMessage(null);
    try {
      const response = await fetch(`/api/business/invoices/${data.invoice.id}/payments/${paymentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "rejected" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to reject payment");
      setMessage({ text: "Payment rejected. No receipt was generated.", type: "success" });
      await reloadInvoice();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to reject payment", type: "error" });
    } finally {
      setActionBusy(null);
    }
  };

  const handleGenerateReceipt = async (paymentId: string) => {
    if (!data) return;

    try {
      const response = await fetch(`/api/business/receipts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoice_id: data.invoice.id,
          payment_id: paymentId,
        }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to generate receipt");

      setMessage({ text: "Receipt generated!", type: "success" });
      // Reload
      const reloadResponse = await fetch(`/api/business/invoices/${data.invoice.id}`);
      const reloadResult = await reloadResponse.json();
      if (reloadResult.data) setData(reloadResult.data);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to generate receipt", type: "error" });
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const [busyAction, setBusyAction] = useState<string | null>(null);

  const downloadFile = async (url: string, filename: string, label: string) => {
    const response = await fetch(url);
    if (!response.ok) {
      let detail = `${label} failed (${response.status})`;
      try {
        const err = await response.json();
        if (err?.error) detail = err.error;
      } catch { /* not JSON */ }
      throw new Error(detail);
    }
    const blob = await response.blob();
    const blobUrl = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(blobUrl);
  };

  const handleDownloadPDF = async (template: string = "standard") => {
    if (!data || busyAction) return;
    setBusyAction(`pdf-${template}`);
    setMessage(null);
    try {
      await downloadFile(
        `/api/business/invoices/${data.invoice.id}/pdf?template=${template}`,
        `${data.invoice.invoice_number}-${template}.pdf`,
        "PDF"
      );
      setMessage({ text: `PDF (${template}) downloaded successfully`, type: "success" });
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to download PDF", type: "error" });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadExcel = async () => {
    if (!data || busyAction) return;
    setBusyAction("excel");
    setMessage(null);
    try {
      await downloadFile(
        `/api/business/invoices/${data.invoice.id}/excel`,
        `${data.invoice.invoice_number}.xlsx`,
        "Excel"
      );
      setMessage({ text: "Excel file downloaded successfully", type: "success" });
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to download Excel", type: "error" });
    } finally {
      setBusyAction(null);
    }
  };

  const handleThermalDownload = async (width: "80mm" | "58mm") => {
    if (!data || busyAction) return;
    const template = width === "80mm" ? "thermal-80mm" : "thermal-58mm";
    setBusyAction(`thermal-${width}`);
    setMessage(null);
    try {
      await downloadFile(
        `/api/business/invoices/${data.invoice.id}/pdf?template=${template}`,
        `${data.invoice.invoice_number}-thermal-${width}.pdf`,
        "Thermal PDF"
      );
      setMessage({ text: `Thermal ${width} PDF downloaded successfully`, type: "success" });
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to download thermal PDF", type: "error" });
    } finally {
      setBusyAction(null);
    }
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Invoice Detail"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  if (!data) {
    return (
      <DashboardShell
        profile={profile!}
        subscription={subscription}
        title="Invoice Detail"
        subtitle="Invoice not found"
      >
        <div className="empty-state">
          <h2>Invoice Not Found</h2>
          <Link href="/account/business/invoices" className="btn btn-primary">
            Back to Invoices
          </Link>
        </div>
      </DashboardShell>
    );
  }

  const { invoice, lines, payments, receipts } = data;
  const verifiedPayments = payments.filter(p => p.status === "verified");
  const pendingPayments = payments.filter(p => p.status === "pending");
  const rejectedPayments = payments.filter(p => p.status === "rejected");

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title={`Invoice ${invoice.invoice_number}`}
      subtitle={invoice.customer_name}
      actions={
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 4 }}>
            <Link href={`/account/business/invoices/${invoice.id}/print`} className="btn btn-secondary btn-sm">
              🖨 Print Preview
            </Link>
            <button className="btn btn-secondary btn-sm" disabled={!!busyAction} onClick={() => handleDownloadPDF("standard")}>
              {busyAction === "pdf-standard" ? "⏳ Generating..." : "📄 PDF (Standard)"}
            </button>
            <button className="btn btn-secondary btn-sm" disabled={!!busyAction} onClick={() => handleDownloadPDF("premium")}>
              {busyAction === "pdf-premium" ? "⏳ Generating..." : "✨ PDF (Premium)"}
            </button>
            <button className="btn btn-secondary btn-sm" disabled={!!busyAction} onClick={() => handleThermalDownload("80mm")}>
              {busyAction === "thermal-80mm" ? "⏳ Generating..." : "🧾 Thermal 80mm"}
            </button>
            <button className="btn btn-secondary btn-sm" disabled={!!busyAction} onClick={() => handleThermalDownload("58mm")}>
              {busyAction === "thermal-58mm" ? "⏳ Generating..." : "🧾 Thermal 58mm"}
            </button>
          </div>
          <button className="btn btn-secondary btn-sm" disabled={!!busyAction} onClick={handleDownloadExcel}>
            {busyAction === "excel" ? "⏳ Generating..." : "📊 Excel"}
          </button>
          <Link href={`/account/business/invoices/${invoice.id}/edit`} className="btn btn-secondary btn-sm">
            ✏ Edit
          </Link>
          {invoice.payment_status !== "paid" && (
            <button className="btn btn-primary btn-sm" onClick={handleRecordPayment}>
              💰 Record Payment
            </button>
          )}
        </div>
      }
    >
      {message && (
        <div className={`alert alert-${message.type}`} style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      {/* Invoice Header */}
      <div className="invoice-header">
        <div className="invoice-meta">
          <div className="meta-group">
            <h3>{invoice.invoice_number}</h3>
            <span className="meta-label">Invoice</span>
          </div>
          <div className="meta-group">
            <h3>{new Date(invoice.invoice_date).toLocaleDateString()}</h3>
            <span className="meta-label">Invoice Date</span>
          </div>
          <div className="meta-group">
            <h3>{invoice.due_date ? new Date(invoice.due_date).toLocaleDateString() : "N/A"}</h3>
            <span className="meta-label">Due Date</span>
          </div>
          <div className="meta-group">
            <h3>
              <StatusBadge status={invoice.payment_status} />
            </h3>
            <span className="meta-label">Status</span>
          </div>
        </div>
      </div>

      {/* Business & Customer Info */}
      <div className="invoice-parties">
        <div className="party-card">
          <h4>From (Business)</h4>
          <p style={{ fontWeight: 600, fontSize: 16 }}>{invoice.business_settings?.business_name || "Your Business"}</p>
          {invoice.business_settings?.business_address && <p>{invoice.business_settings.business_address}</p>}
          {invoice.business_settings?.phone && <p>Phone: {invoice.business_settings.phone}</p>}
          {invoice.business_settings?.email && <p>Email: {invoice.business_settings.email}</p>}
          {invoice.business_settings?.tax_registration_number && <p>Tax Reg: {invoice.business_settings.tax_registration_number}</p>}
        </div>
        <div className="party-card">
          <h4>Bill To</h4>
          <p style={{ fontWeight: 600, fontSize: 16 }}>{invoice.customer_name}</p>
          {invoice.customer_company_name && <p>{invoice.customer_company_name}</p>}
          {invoice.customer_address && <p>{invoice.customer_address}</p>}
          {invoice.customer_phone && <p>Phone: {invoice.customer_phone}</p>}
          {invoice.customer_email && <p>Email: {invoice.customer_email}</p>}
          {invoice.customer_reference && <p>Ref: {invoice.customer_reference}</p>}
        </div>
      </div>

      {/* Line Items */}
      <div className="section">
        <h3>Line Items</h3>
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Description</th>
                <th style={{ textAlign: "center" }}>Qty</th>
                <th style={{ textAlign: "center" }}>Unit</th>
                <th style={{ textAlign: "right" }}>Unit Price</th>
                <th style={{ textAlign: "right" }}>Discount</th>
                <th style={{ textAlign: "center" }}>Tax %</th>
                <th style={{ textAlign: "right" }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={line.id}>
                  <td style={{ textAlign: "center" }}>{index + 1}</td>
                  <td>
                    <strong>{line.product_name}</strong>
                    {line.description && <div className="text-muted" style={{ fontSize: 12 }}>{line.description}</div>}
                    {line.sku && <div className="text-muted" style={{ fontSize: 11 }}>SKU: {line.sku}</div>}
                  </td>
                  <td style={{ textAlign: "center" }}>{line.quantity}</td>
                  <td style={{ textAlign: "center" }}>{line.unit}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(line.unit_price, invoice.currency)}</td>
                  <td style={{ textAlign: "right" }}>
                    {line.discount_type !== "none" && (
                      <>
                        {line.discount_type === "percentage" 
                          ? `${line.discount_percentage}%` 
                          : formatMoney(line.discount_fixed, invoice.currency)}
                        <div className="text-muted" style={{ fontSize: 11 }}>
                          {formatMoney(line.line_discount, invoice.currency)}
                        </div>
                      </>
                    )}
                  </td>
                  <td style={{ textAlign: "center" }}>{line.tax_percentage}%</td>
                  <td style={{ textAlign: "right" }}><strong>{formatMoney(line.line_total, invoice.currency)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Totals */}
      <div className="invoice-totals">
        <div className="totals-left">
          {invoice.payment_terms && (
            <div className="payment-terms">
              <h4>Payment Terms</h4>
              <p>{invoice.payment_terms}</p>
            </div>
          )}
          {invoice.terms_conditions && (
            <div className="terms-conditions">
              <h4>Terms & Conditions</h4>
              <p>{invoice.terms_conditions}</p>
            </div>
          )}
          {invoice.notes && (
            <div className="notes">
              <h4>Notes</h4>
              <p>{invoice.notes}</p>
            </div>
          )}
        </div>
        <div className="totals-right">
          <div className="total-row">
            <span>Subtotal</span>
            <span>{formatMoney(invoice.subtotal, invoice.currency)}</span>
          </div>
          {invoice.total_discount > 0 && (
            <div className="total-row discount">
              <span>Discount</span>
              <span>- {formatMoney(invoice.total_discount, invoice.currency)}</span>
            </div>
          )}
          {invoice.total_tax > 0 && (
            <div className="total-row">
              <span>Tax</span>
              <span>{formatMoney(invoice.total_tax, invoice.currency)}</span>
            </div>
          )}
          {invoice.delivery_charges > 0 && (
            <div className="total-row">
              <span>Delivery</span>
              <span>{formatMoney(invoice.delivery_charges, invoice.currency)}</span>
            </div>
          )}
          {invoice.additional_charges > 0 && (
            <div className="total-row">
              <span>Additional</span>
              <span>{formatMoney(invoice.additional_charges, invoice.currency)}</span>
            </div>
          )}
          <div className="total-row grand-total">
            <span>Grand Total</span>
            <span>{formatMoney(invoice.grand_total, invoice.currency)}</span>
          </div>
          {invoice.previous_balance > 0 && (
            <div className="total-row previous-balance">
              <span>Previous Balance</span>
              <span>{formatMoney(invoice.previous_balance, invoice.currency)}</span>
            </div>
          )}
          <div className="total-row amount-paid">
            <span>Amount Paid</span>
            <span>{formatMoney(invoice.amount_paid, invoice.currency)}</span>
          </div>
          <div className="total-row remaining-balance">
            <span>Balance Due</span>
            <span>{formatMoney(invoice.remaining_balance, invoice.currency)}</span>
          </div>
        </div>
      </div>

      {/* Payments */}
      <div className="section">
        <div className="section-header">
          <h3>Payments</h3>
        </div>
        
        {(verifiedPayments.length === 0 && pendingPayments.length === 0 && rejectedPayments.length === 0) ? (
          <p className="text-muted" style={{ textAlign: "center", padding: 20 }}>
            No payments recorded yet
          </p>
        ) : (
          <>
            {verifiedPayments.length > 0 && (
              <div className="payments-list">
                <h4>Verified Payments</h4>
                {verifiedPayments.map(payment => (
                  <div key={payment.id} className="payment-card verified">
                    <div className="payment-info">
                      <div className="payment-main">
                        <span className="payment-number">{payment.payment_number}</span>
                        <span className="payment-date">{new Date(payment.payment_date).toLocaleDateString()}</span>
                        <span className="payment-method">{getPaymentMethodLabel(payment.payment_method)}</span>
                      </div>
                      <div className="payment-amount">{formatMoney(payment.amount, invoice.currency)}</div>
                    </div>
                    <div className="payment-details">
                      {payment.transaction_reference && (
                        <div>Ref: {payment.transaction_reference}</div>
                      )}
                      {payment.tron_tx_id && (
                        <div>TRX TXID: {payment.tron_tx_id}</div>
                      )}
                      {payment.proof_path && (
                        <div>Proof: <a href={payment.proof_path} target="_blank" rel="noopener">View</a></div>
                      )}
                      {receipts.filter(r => r.payment_id === payment.id).map(receipt => (
                        <Link 
                          key={receipt.id} 
                          href={`/account/business/receipts/${receipt.id}`}
                          className="btn btn-sm btn-secondary"
                          style={{ marginTop: 8 }}
                        >
                          View Receipt {receipt.receipt_number}
                        </Link>
                      ))}
                      {!receipts.some(r => r.payment_id === payment.id) && (
                        <button 
                          className="btn btn-sm btn-secondary" 
                          disabled={!!actionBusy}
                          onClick={() => handleGenerateReceipt(payment.id)}
                          style={{ marginTop: 8 }}
                        >
                          Generate Receipt
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {pendingPayments.length > 0 && (
              <div className="payments-list">
                <h4>Pending Verification</h4>
                {pendingPayments.map(payment => (
                  <div key={payment.id} className="payment-card pending">
                    <div className="payment-info">
                      <div className="payment-main">
                        <span className="payment-number">{payment.payment_number}</span>
                        <span className="payment-date">{new Date(payment.payment_date).toLocaleDateString()}</span>
                        <span className="payment-method">{getPaymentMethodLabel(payment.payment_method)}</span>
                      </div>
                      <div className="payment-amount">{formatMoney(payment.amount, invoice.currency)}</div>
                    </div>
                    <div className="payment-details">
                      {payment.transaction_reference && <div>Ref: {payment.transaction_reference}</div>}
                      {payment.tron_tx_id && <div>TRX TXID: {payment.tron_tx_id}</div>}
                      <span className="status-badge pending">Pending Verification</span>
                      <div>No receipt is generated until this payment is verified.</div>
                      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                        <button
                          className="btn btn-sm btn-primary"
                          disabled={!!actionBusy}
                          onClick={() => handleVerifyPayment(payment.id)}
                        >
                          {actionBusy === `verify-${payment.id}` ? "Verifying..." : "Verify Payment"}
                        </button>
                        <button
                          className="btn btn-sm btn-danger"
                          disabled={!!actionBusy}
                          onClick={() => handleRejectPayment(payment.id)}
                        >
                          {actionBusy === `reject-${payment.id}` ? "Rejecting..." : "Reject Payment"}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {rejectedPayments.length > 0 && (
              <div className="payments-list">
                <h4>Rejected Payments</h4>
                {rejectedPayments.map(payment => (
                  <div key={payment.id} className="payment-card rejected">
                    <div className="payment-info">
                      <div className="payment-main">
                        <span className="payment-number">{payment.payment_number}</span>
                        <span className="payment-date">{new Date(payment.payment_date).toLocaleDateString()}</span>
                        <span className="payment-method">{getPaymentMethodLabel(payment.payment_method)}</span>
                      </div>
                      <div className="payment-amount">{formatMoney(payment.amount, invoice.currency)}</div>
                    </div>
                    <div className="payment-details">
                      {payment.transaction_reference && <div>Ref: {payment.transaction_reference}</div>}
                      <span className="status-badge rejected">Rejected — no receipt</span>
                      {payment.admin_note && <div>Admin note: {payment.admin_note}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Payment Modal */}
      <PaymentModal
        isOpen={paymentModalOpen}
        onClose={closePaymentModal}
        onSubmit={handlePaymentSubmit}
        outstandingAmount={invoice.remaining_balance ?? 0}
        currency={invoice.currency}
        submitting={paymentSubmitting}
        businessTimeZone={data.business_settings?.timezone ?? invoice.business_settings?.timezone ?? null}
        userCountryCode={profile?.country_code ?? undefined}
        submitError={paymentError}
      />
    </DashboardShell>
  );
}

export default function InvoiceDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string; payment?: string }> }) {
  return (
    <SubscriptionGate title="Invoice Details">
      <InvoiceDetailPageInner params={params} searchParams={searchParams} />
    </SubscriptionGate>
  );
}
