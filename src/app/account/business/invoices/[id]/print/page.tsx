"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { SalesInvoice, SalesInvoiceLine, InvoicePayment, PaymentReceipt, BusinessSettings } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";

interface InvoiceDetailData {
  invoice: SalesInvoice;
  lines: SalesInvoiceLine[];
  payments: InvoicePayment[];
  receipts: PaymentReceipt[];
  settings: BusinessSettings | null;
}

function InvoicePrintPageInner({ params }: { params: Promise<{ id: string }> }) {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [data, setData] = useState<InvoiceDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTemplate, setSelectedTemplate] = useState<"standard" | "premium" | "thermal-80mm" | "thermal-58mm">("standard");
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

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

  const handleDownload = async (template: string) => {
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

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Print Invoice"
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
        title="Print Invoice"
        subtitle="Not found"
      >
        <div className="alert error">Invoice not found.</div>
      </DashboardShell>
    );
  }

  const { invoice, lines, settings } = data;

  // Get due date safely
  const dueDate = invoice.due_date ? new Date(invoice.due_date).toLocaleDateString("en-GB") : "N/A";

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="Print Invoice"
      subtitle={invoice.invoice_number}
      actions={null}
    >
      <div style={{ maxWidth: "900px", margin: "0 auto" }}>
        {/* Template Selector */}
        <div className="dash-card" style={{ marginBottom: 24, padding: 16 }}>
          <h3 style={{ margin: "0 0 16px" }}>Select Template & Download</h3>
          
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
            <button
              className={`btn ${selectedTemplate === "standard" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setSelectedTemplate("standard")}
            >
              Standard A4
            </button>
            <button
              className={`btn ${selectedTemplate === "premium" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setSelectedTemplate("premium")}
            >
              Premium A4
            </button>
            <button
              className={`btn ${selectedTemplate === "thermal-80mm" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setSelectedTemplate("thermal-80mm")}
            >
              80mm Thermal
            </button>
            <button
              className={`btn ${selectedTemplate === "thermal-58mm" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setSelectedTemplate("thermal-58mm")}
            >
              58mm Thermal
            </button>
          </div>
          
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary" onClick={() => handleDownload(selectedTemplate)} disabled={!!busyAction}>
              {busyAction === `pdf-${selectedTemplate}` ? "Generating PDF…" : `Download PDF (${selectedTemplate})`}
            </button>
            <button className="btn btn-secondary" onClick={handleDownloadExcel} disabled={!!busyAction}>
              {busyAction === "excel" ? "Generating Excel…" : "Download Excel"}
            </button>
            <button className="btn btn-secondary" onClick={() => window.print()}>
              Print / Save as PDF
            </button>
          </div>
          
          {message && (
            <div className={`alert alert-${message.type}`} style={{ marginTop: 16 }}>
              {message.text}
            </div>
          )}
        </div>

        {/* Preview based on selected template */}
        <div className="invoice-preview" style={{ 
          background: "white", 
          padding: selectedTemplate.includes("thermal") ? "20px" : "40px",
          maxWidth: selectedTemplate === "thermal-80mm" ? "320px" : selectedTemplate === "thermal-58mm" ? "240px" : "100%",
          margin: "0 auto",
          boxShadow: "0 2px 10px rgba(0,0,0,0.1)",
          border: selectedTemplate.includes("thermal") ? "1px solid #ddd" : "none",
          fontSize: selectedTemplate.includes("thermal") ? "11px" : "12px",
          fontFamily: selectedTemplate.includes("thermal") ? "'Courier New', monospace" : "inherit",
        }}>
          
          {/* Company Header */}
          {settings && (
            <div style={{ 
              textAlign: "center", 
              marginBottom: selectedTemplate.includes("thermal") ? 16 : 24,
              borderBottom: "2px solid #1E3A5F",
              paddingBottom: selectedTemplate.includes("thermal") ? 12 : 16,
            }}>
              <h1 style={{ margin: "0 0 4px", color: "#1E3A5F", fontSize: selectedTemplate.includes("thermal") ? 16 : 24 }}>
                {settings.business_name || "Your Company"}
              </h1>
              <div style={{ fontSize: selectedTemplate.includes("thermal") ? 9 : 10, color: "#666", marginTop: 8 }}>
                {settings.business_address && <div>{settings.business_address}</div>}
                {settings.phone && <div>Tel: {settings.phone}</div>}
                {settings.email && <div>Email: {settings.email}</div>}
                {settings.website && <div>Web: {settings.website}</div>}
                {settings.tax_registration_number && <div>Tax ID: {settings.tax_registration_number}</div>}
              </div>
            </div>
          )}

          {/* Invoice Title */}
          <div style={{ textAlign: "center", marginBottom: selectedTemplate.includes("thermal") ? 16 : 24 }}>
            <h2 style={{ margin: "0 0 4px", color: "#1E3A5F", fontSize: selectedTemplate.includes("thermal") ? 16 : 22, letterSpacing: 1 }}>
              {settings?.tax_registration_number ? "TAX INVOICE" : "INVOICE"}
            </h2>
            <p style={{ margin: 0, fontSize: selectedTemplate.includes("thermal") ? 11 : 14, color: "#666" }}>
              #{invoice.invoice_number}
            </p>
          </div>

          {/* Invoice Meta */}
          <div style={{ 
            display: "grid", 
            gridTemplateColumns: selectedTemplate.includes("thermal") ? "1fr" : "1fr 1fr",
            gap: 8, 
            marginBottom: 16,
            fontSize: selectedTemplate.includes("thermal") ? 10 : 11,
          }}>
            <div><strong>Date:</strong> {new Date(invoice.invoice_date).toLocaleDateString("en-GB")}</div>
            <div><strong>Due:</strong> {dueDate}</div>
            <div><strong>Status:</strong> <StatusBadge status={invoice.payment_status} /></div>
            <div><strong>Currency:</strong> {invoice.currency}</div>
            {invoice.purchase_order_ref && <div><strong>PO Ref:</strong> {invoice.purchase_order_ref}</div>}
            <div><strong>Customer:</strong> {invoice.customer_name}{invoice.customer_company_name ? ` (${invoice.customer_company_name})` : ""}</div>
            {invoice.customer_address && <div style={{ gridColumn: "1 / -1" }}><strong>Address:</strong> {invoice.customer_address}</div>}
          </div>

          {/* Line Items */}
          <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 16, fontSize: selectedTemplate.includes("thermal") ? 9 : 11 }}>
            <thead>
              <tr style={{ background: "#1E3A5F", color: "white" }}>
                <th style={{ padding: "8px 4px", textAlign: "left", width: selectedTemplate.includes("thermal") ? "50%" : "40%" }}>Description</th>
                <th style={{ padding: "8px 4px", textAlign: "center", width: "10%" }}>Qty</th>
                <th style={{ padding: "8px 4px", textAlign: "center", width: "10%" }}>Unit</th>
                <th style={{ padding: "8px 4px", textAlign: "right", width: "15%" }}>Price</th>
                {!selectedTemplate.includes("thermal") && <th style={{ padding: "8px 4px", textAlign: "center", width: "10%" }}>Disc%</th>}
                {!selectedTemplate.includes("thermal") && <th style={{ padding: "8px 4px", textAlign: "center", width: "8%" }}>Tax%</th>}
                <th style={{ padding: "8px 4px", textAlign: "right", width: "17%" }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={line.id} style={{ borderBottom: "1px solid #eee" }}>
                  <td style={{ padding: "6px 4px", verticalAlign: "top" }}>
                    <strong>{line.description}</strong>
                    {line.sku && <div style={{ fontSize: selectedTemplate.includes("thermal") ? 8 : 9, color: "#666" }}>SKU: {line.sku}</div>}
                    {line.barcode && <div style={{ fontSize: selectedTemplate.includes("thermal") ? 8 : 9, color: "#666" }}>Barcode: {line.barcode}</div>}
                  </td>
                  <td style={{ padding: "6px 4px", textAlign: "center" }}>{line.quantity}</td>
                  <td style={{ padding: "6px 4px", textAlign: "center" }}>{line.unit}</td>
                  <td style={{ padding: "6px 4px", textAlign: "right" }}>{formatMoney(line.unit_price, invoice.currency)}</td>
                  {!selectedTemplate.includes("thermal") && (
                    <td style={{ padding: "6px 4px", textAlign: "center" }}>
                      {line.discount_percentage > 0 ? `${line.discount_percentage}%` : "-"}
                    </td>
                  )}
                  {!selectedTemplate.includes("thermal") && (
                    <td style={{ padding: "6px 4px", textAlign: "center" }}>
                      {line.tax_percentage > 0 ? `${line.tax_percentage}%` : "-"}
                    </td>
                  )}
                  <td style={{ padding: "6px 4px", textAlign: "right", fontWeight: 600 }}>
                    {formatMoney(line.line_total, invoice.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Totals */}
          <div style={{ 
            display: "flex", 
            justifyContent: "flex-end", 
            width: "100%",
            fontSize: selectedTemplate.includes("thermal") ? 10 : 12,
          }}>
            <div style={{ minWidth: "200px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                <span>Subtotal:</span>
                <strong>{formatMoney(invoice.subtotal, invoice.currency)}</strong>
              </div>
              {invoice.total_discount > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", color: "#006600" }}>
                  <span>Discount:</span>
                  <strong>-{formatMoney(invoice.total_discount, invoice.currency)}</strong>
                </div>
              )}
              {invoice.total_tax > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                  <span>Tax Total:</span>
                  <strong>{formatMoney(invoice.total_tax, invoice.currency)}</strong>
                </div>
              )}
              {invoice.delivery_charges > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                  <span>Delivery:</span>
                  <strong>{formatMoney(invoice.delivery_charges, invoice.currency)}</strong>
                </div>
              )}
              {invoice.additional_charges > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                  <span>Add. Charges:</span>
                  <strong>{formatMoney(invoice.additional_charges, invoice.currency)}</strong>
                </div>
              )}
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between", 
                padding: "8px 0",
                borderTop: "2px solid #1E3A5F",
                borderBottom: "2px solid #1E3A5F",
                marginTop: 8,
                fontSize: selectedTemplate.includes("thermal") ? 12 : 16,
                fontWeight: "bold",
                color: "#1E3A5F",
              }}>
                <span>TOTAL:</span>
                <strong>{formatMoney(invoice.grand_total, invoice.currency)}</strong>
              </div>
              {invoice.amount_paid > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", color: "#006600" }}>
                  <span>Paid:</span>
                  <strong>{formatMoney(invoice.amount_paid, invoice.currency)}</strong>
                </div>
              )}
              {invoice.remaining_balance > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", color: "#CC0000", fontWeight: "bold" }}>
                  <span>Balance Due:</span>
                  <strong>{formatMoney(invoice.remaining_balance, invoice.currency)}</strong>
                </div>
              )}
            </div>
          </div>

          {/* Payment Accounts for Standard/Premium */}
          {!selectedTemplate.includes("thermal") && settings?.payment_accounts && settings.payment_accounts.length > 0 && (
            <div style={{ marginTop: 24, padding: 16, background: "#f5f5f5", borderRadius: 8 }}>
              <h3 style={{ margin: "0 0 12px", fontSize: 14, color: "#1E3A5F" }}>Payment Details</h3>
              {settings.payment_accounts.map((acc: any, idx: number) => (
                <div key={idx} style={{ marginBottom: 12, padding: 12, background: "white", borderRadius: 4, fontSize: 11 }}>
                  <strong>{acc.account_title}</strong> ({acc.method === "bank_transfer" ? "Bank Transfer" : acc.method === "easypaisa" ? "Easypaisa" : "TRON/TRX"})
                  {acc.method === "bank_transfer" && (
                    <>
                      <div>Bank: {acc.bank_name}</div>
                      <div>Account: {acc.account_number}</div>
                      {acc.iban && <div>IBAN: {acc.iban}</div>}
                      {acc.swift && <div>SWIFT: {acc.swift}</div>}
                    </>
                  )}
                  {acc.method === "easypaisa" && (
                    <>
                      <div>Number: {acc.account_number}</div>
                      {acc.iban && <div>CNIC: {acc.iban}</div>}
                    </>
                  )}
                  {acc.method === "tron" && (
                    <>
                      <div>TRX Wallet: {acc.tron_wallet_address || acc.account_number}</div>
                      <div>Network: TRON Mainnet (TRX only)</div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Notes & Terms */}
          {(invoice.notes || invoice.terms_conditions) && (
            <div style={{ marginTop: 24, fontSize: selectedTemplate.includes("thermal") ? 9 : 11 }}>
              {invoice.notes && (
                <div style={{ marginBottom: 12 }}>
                  <strong>Notes:</strong>
                  <p style={{ margin: "4px 0 0", color: "#555" }}>{invoice.notes}</p>
                </div>
              )}
              {invoice.terms_conditions && (
                <div>
                  <strong>Terms & Conditions:</strong>
                  <p style={{ margin: "4px 0 0", color: "#555" }}>{invoice.terms_conditions}</p>
                </div>
              )}
            </div>
          )}

          {/* Footer */}
          {settings?.footer_text && (
            <div style={{ marginTop: 24, textAlign: "center", fontSize: selectedTemplate.includes("thermal") ? 8 : 9, color: "#999" }}>
              {settings.footer_text}
            </div>
          )}
        </div>

        <style jsx>{`
          @media print {
            .dash-topbar, .dash-sidebar, .dash-footer, .dash-card:first-child {
              display: none !important;
            }
            .dash-main {
              margin-left: 0 !important;
              padding: 0 !important;
            }
            .invoice-preview {
              padding: 0 !important;
              box-shadow: none !important;
              border: none !important;
              max-width: 100% !important;
            }
            @page {
              margin: 15mm;
              size: ${selectedTemplate.includes("thermal") ? "80mm auto" : "A4"};
            }
          }
        `}</style>
      </div>
    </DashboardShell>
  );
}

export default function InvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <SubscriptionGate title="Print Invoice">
      <InvoicePrintPageInner params={params} />
    </SubscriptionGate>
  );
}
