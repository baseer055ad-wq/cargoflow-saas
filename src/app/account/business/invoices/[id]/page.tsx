"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import type { SalesInvoice, SalesInvoiceLine, InvoicePayment, PaymentReceipt } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";

interface InvoiceDetailData {
  invoice: SalesInvoice;
  lines: SalesInvoiceLine[];
  payments: InvoicePayment[];
  receipts: PaymentReceipt[];
}

export default function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [data, setData] = useState<InvoiceDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);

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

      // Get invoice detail
      const { id } = await params;
      const response = await fetch(`/api/business/invoices/${id}`);
      const result = await response.json();
      
      if (result.data) {
        setData(result.data);
      }
      setLoading(false);
    }

    loadData();
  }, [params]);

  const handleRecordPayment = async () => {
    if (!data) return;
    
    const amount = prompt(`Enter payment amount (Outstanding: ${formatMoney(data.invoice.remaining_balance, data.invoice.currency)}):`);
    if (!amount) return;
    
    const paymentAmount = parseFloat(amount);
    if (isNaN(paymentAmount) || paymentAmount <= 0) {
      alert("Invalid amount");
      return;
    }

    try {
      const response = await fetch(`/api/business/invoices/${data.invoice.id}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: paymentAmount,
          payment_method: "cash",
          payment_date: new Date().toISOString().split("T")[0],
        }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to record payment");

      setMessage({ text: "Payment recorded (pending verification)", type: "success" });
      // Reload
      const reloadResponse = await fetch(`/api/business/invoices/${data.invoice.id}`);
      const reloadResult = await reloadResponse.json();
      if (reloadResult.data) setData(reloadResult.data);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to record payment", type: "error" });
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

  const handleDownloadPDF = async (template: string = "standard") => {
    if (!data) return;
    
    try {
      const response = await fetch(`/api/business/invoices/${data.invoice.id}/pdf?template=${template}`);
      if (!response.ok) throw new Error("Failed to generate PDF");
      
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${data.invoice.invoice_number}-${template}.pdf`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to download PDF", type: "error" });
    }
  };

  const handleDownloadExcel = async () => {
    if (!data) return;
    
    try {
      const response = await fetch(`/api/business/invoices/${data.invoice.id}/excel`);
      if (!response.ok) throw new Error("Failed to generate Excel");
      
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${data.invoice.invoice_number}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to download Excel", type: "error" });
    }
  };

  const handleThermalPrint = (width: "80mm" | "58mm") => {
    if (!data) return;
    const template = width === "80mm" ? "thermal-80mm" : "thermal-58mm";
    window.open(`/api/business/invoices/${data.invoice.id}/pdf?template=${template}`, "_blank");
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
            <button className="btn btn-secondary btn-sm" onClick={() => handleDownloadPDF("standard")}>
              📄 PDF (Standard)
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => handleDownloadPDF("premium")}>
              ✨ PDF (Premium)
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => handleThermalPrint("80mm")}>
              🧾 Thermal 80mm
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => handleThermalPrint("58mm")}>
              🧾 Thermal 58mm
            </button>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={handleDownloadExcel}>
            📊 Excel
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
        
        {(verifiedPayments.length === 0 && pendingPayments.length === 0) ? (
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
                        <span className="payment-method">{payment.payment_method}</span>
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
                        <span className="payment-method">{payment.payment_method}</span>
                      </div>
                      <div className="payment-amount">{formatMoney(payment.amount, invoice.currency)}</div>
                    </div>
                    <div className="payment-details">
                      {payment.transaction_reference && <div>Ref: {payment.transaction_reference}</div>}
                      {payment.tron_tx_id && <div>TRX TXID: {payment.tron_tx_id}</div>}
                      <span className="status-badge pending">Pending Verification</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </DashboardShell>
  );
}