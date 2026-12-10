"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { formatMoney } from "@/lib/utils";

interface ReceiptData {
  id: string;
  receipt_number: string;
  receipt_date: string;
  customer_name: string;
  customer_company: string;
  amount: number;
  currency: string;
  payment_method: string;
  payment_reference: string;
  notes: string;
  tron_tx_id: string | null;
  invoice_payments: {
    id: string;
    amount: number;
    sales_invoices: {
      id: string;
      invoice_number: string;
      invoice_date: string;
      total_amount: number;
      outstanding_amount: number;
      currency: string;
      customer_name: string;
      customer_company: string;
      customer_address: string;
      company_name: string;
      company_address: string;
      company_phone: string;
      company_email: string;
      company_tax_number: string;
    };
  };
  business_payment_accounts: {
    account_title: string;
    bank_name: string;
    account_number: string;
    iban: string;
  } | null;
}

export default function ReceiptPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [receiptData, setReceiptData] = useState<ReceiptData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadData() {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();

      if (!user) {
        setError("Please log in to view this receipt.");
        setLoading(false);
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

      const { id } = await params;
      const { data: receipt } = await supabase
        .from("payment_receipts")
        .select(`
          *,
          invoice_payments!inner (
            *,
            sales_invoices!inner (
              *,
              business_customers!left (*)
            )
          ),
          business_payment_accounts!left (*)
        `)
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (!receipt) {
        setError("Receipt not found.");
        setLoading(false);
        return;
      }

      setReceiptData(receipt as any);
      setLoading(false);
    }

    loadData();
  }, [params]);

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Print Receipt"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  if (error || !receiptData) {
    return (
      <DashboardShell
        profile={profile!}
        title="Print Receipt"
        subtitle="Error"
      >
        <div className="alert error">{error || "Receipt not found."}</div>
      </DashboardShell>
    );
  }

  const receipt = receiptData;
  const payment = receipt.invoice_payments as any;
  const invoice = payment?.sales_invoices as any;
  const paymentAccount = receipt.business_payment_accounts as any;

  const getMethodLabel = (method: string) => {
    const labels: Record<string, string> = {
      bank_transfer: "Bank Transfer",
      easypaisa: "Easypaisa",
      tron: "TRON (TRX)",
    };
    return labels[method] || method;
  };

  return (
    <DashboardShell
      profile={profile!}
      title="Print Receipt"
      subtitle={receipt.receipt_number}
      actions={null}
    >
      <div className="receipt-print" style={{ maxWidth: "500px", margin: "0 auto" }}>
        {/* Company Header */}
        {invoice && (
          <div style={{ textAlign: "center", marginBottom: 24, borderBottom: "2px solid #1E3A5F", paddingBottom: 16 }}>
            <h1 style={{ margin: "0 0 8px", color: "#1E3A5F", fontSize: 24 }}>{invoice.company_name || "Your Company"}</h1>
            {invoice.company_address && <p style={{ margin: "2px 0", fontSize: 11, color: "#666" }}>{invoice.company_address}</p>}
            {invoice.company_phone && <p style={{ margin: "2px 0", fontSize: 11, color: "#666" }}>Tel: {invoice.company_phone}</p>}
            {invoice.company_email && <p style={{ margin: "2px 0", fontSize: 11, color: "#666" }}>Email: {invoice.company_email}</p>}
            {invoice.company_tax_number && <p style={{ margin: "2px 0", fontSize: 11, color: "#666" }}>Tax ID: {invoice.company_tax_number}</p>}
          </div>
        )}

        {/* Receipt Title */}
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <h2 style={{ margin: "0 0 4px", color: "#1E3A5F", fontSize: 22, letterSpacing: 1 }}>PAYMENT RECEIPT</h2>
          <p style={{ margin: 0, fontSize: 14, color: "#666" }}>Receipt #: <strong>{receipt.receipt_number}</strong></p>
        </div>

        {/* Receipt Details */}
        <div style={{ marginBottom: 24, fontSize: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
            <span style={{ color: "#666" }}>Date:</span>
            <strong>{new Date(receipt.receipt_date).toLocaleDateString("en-GB")}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
            <span style={{ color: "#666" }}>Customer:</span>
            <strong>{receipt.customer_name} {receipt.customer_company ? `(${receipt.customer_company})` : ""}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
            <span style={{ color: "#666" }}>Payment Method:</span>
            <strong>{getMethodLabel(receipt.payment_method)}</strong>
          </div>
          {receipt.payment_reference && (
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <span style={{ color: "#666" }}>Reference:</span>
              <strong>{receipt.payment_reference}</strong>
            </div>
          )}
          {receipt.tron_tx_id && (
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8, wordBreak: "break-all" }}>
              <span style={{ color: "#666" }}>TRX TXID:</span>
              <strong style={{ fontFamily: "monospace", fontSize: 11 }}>{receipt.tron_tx_id}</strong>
            </div>
          )}
          {invoice && (
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <span style={{ color: "#666" }}>Invoice #:</span>
              <strong>{invoice.invoice_number}</strong>
            </div>
          )}
        </div>

        {/* Amount */}
        <div style={{
          background: "#f0f4f8",
          border: "2px solid #1E3A5F",
          borderRadius: 8,
          padding: 20,
          marginBottom: 24,
          textAlign: "center"
        }}>
          <p style={{ margin: "0 0 8px", fontSize: 14, color: "#666" }}>AMOUNT RECEIVED</p>
          <p style={{ margin: 0, fontSize: 28, fontWeight: "bold", color: "#006600" }}>
            {formatMoney(receipt.amount, receipt.currency)}
          </p>
        </div>

        {/* Invoice Details */}
        {invoice && (
          <div style={{ marginBottom: 24, padding: 16, background: "#fafafa", borderRadius: 8, border: "1px solid #eee" }}>
            <h3 style={{ margin: "0 0 12px", fontSize: 14, color: "#1E3A5F", borderBottom: "1px solid #ddd", paddingBottom: 8 }}>
              Applied to Invoice
            </h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 11 }}>
              <div><span style={{ color: "#666" }}>Invoice #:</span> <strong>{invoice.invoice_number}</strong></div>
              <div><span style={{ color: "#666" }}>Invoice Date:</span> <strong>{new Date(invoice.invoice_date).toLocaleDateString("en-GB")}</strong></div>
              <div><span style={{ color: "#666" }}>Invoice Total:</span> <strong>{formatMoney(invoice.total_amount, invoice.currency)}</strong></div>
              <div><span style={{ color: "#666" }}>Outstanding:</span> <strong style={{ color: "#CC0000" }}>{formatMoney(invoice.outstanding_amount, invoice.currency)}</strong></div>
            </div>
          </div>
        )}

        {/* Payment Account Details */}
        {paymentAccount && (
          <div style={{ marginBottom: 24, padding: 16, background: "#fafafa", borderRadius: 8, border: "1px solid #eee" }}>
            <h3 style={{ margin: "0 0 12px", fontSize: 14, color: "#1E3A5F", borderBottom: "1px solid #ddd", paddingBottom: 8 }}>
              Payment Received To
            </h3>
            <div style={{ fontSize: 11 }}>
              {receipt.payment_method === "bank_transfer" && (
                <>
                  <div><strong>{paymentAccount.account_title}</strong></div>
                  <div>{paymentAccount.bank_name}</div>
                  <div>Account: {paymentAccount.account_number}</div>
                  {paymentAccount.iban && <div>IBAN: {paymentAccount.iban}</div>}
                </>
              )}
              {receipt.payment_method === "easypaisa" && (
                <>
                  <div><strong>{paymentAccount.account_title}</strong></div>
                  <div>Easypaisa: {paymentAccount.account_number}</div>
                  {paymentAccount.iban && <div>CNIC: {paymentAccount.iban}</div>}
                </>
              )}
              {receipt.payment_method === "tron" && (
                <>
                  <div><strong>TRON Wallet:</strong> {paymentAccount.account_number}</div>
                  <div>Network: TRON Mainnet (TRX only)</div>
                  {receipt.tron_tx_id && <div style={{ fontFamily: "monospace", fontSize: 10 }}>TXID: {receipt.tron_tx_id}</div>}
                </>
              )}
            </div>
          </div>
        )}

        {/* Notes */}
        {receipt.notes && (
          <div style={{ marginBottom: 24, padding: 12, background: "#fff3e0", borderRadius: 8, borderLeft: "4px solid #ff9800" }}>
            <strong style={{ fontSize: 11, color: "#e65100" }}>Notes:</strong>
            <p style={{ margin: "4px 0 0", fontSize: 11, color: "#5d4037" }}>{receipt.notes}</p>
          </div>
        )}

        {/* Footer */}
        <div style={{ textAlign: "center", fontSize: 10, color: "#999", borderTop: "1px solid #eee", paddingTop: 16 }}>
          <p style={{ margin: "0 0 8px" }}>This is a computer-generated receipt. No signature required.</p>
          <p style={{ margin: 0, fontWeight: "bold", color: "#1E3A5F" }}>Thank you for your payment!</p>
        </div>

        {/* Print button - hidden when printing */}
        <div className="print-only-hidden" style={{ textAlign: "center", marginTop: 24 }}>
          <button
            className="btn btn-primary"
            onClick={() => window.print()}
            style={{ padding: "12px 32px", fontSize: 14 }}
          >
            Print / Save as PDF
          </button>
        </div>
      </div>

      <style jsx>{`
        @media print {
          .print-only-hidden {
            display: none !important;
          }
          .dash-topbar, .dash-sidebar, .dash-footer {
            display: none !important;
          }
          .dash-main {
            margin-left: 0 !important;
            padding: 0 !important;
          }
          .receipt-print {
            padding: 0 !important;
          }
          @page {
            margin: 15mm;
            size: A5;
          }
        }
      `}</style>
    </DashboardShell>
  );
}