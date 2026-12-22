"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import { day } from "@/lib/audit/tables";
import { formatMoney } from "@/lib/utils";
import { getPaymentMethodLabel as getMethodLabel } from "@/lib/business/payment-methods";

interface ReceiptData {
  id: string;
  receipt_number: string;
  receipt_date: string;
  customer_name: string;
  amount_received: number;
  payment_method: string;
  transaction_reference: string | null;
  notes: string | null;
  authorised_signatory: string | null;
  remaining_balance: number;
  sales_invoices: {
    id: string;
    invoice_number: string;
    idempotency_key?:string;
    subtotal:number;
    total_discount:number;
    total_tax:number;
    sales_invoice_lines: {line_number:number;product_name:string;sku:string|null;quantity:number;unit_price:number;line_total:number}[];
    invoice_date: string;
    grand_total: number;
    amount_paid: number;
    remaining_balance: number;
    previous_balance: number;
    currency: string;
    customer_name: string;
    business_settings: {
      business_name: string;
      business_address: string;
      phone: string;
      email: string;
      tax_registration_number: string;
      footer_text?: string | null;
    } | null;
  } | null;
  invoice_payments: {
    id: string;
    cash_tendered: number|null;
    amount: number;
    payment_method: string;
    payment_date: string;
    transaction_reference: string | null;
    tron_tx_id: string | null;
  } | null;
}

function ReceiptPrintPageInner({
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
          sales_invoices!left (
            id,
            invoice_number,idempotency_key,subtotal,total_discount,total_tax,
            sales_invoice_lines(line_number,product_name,sku,quantity,unit_price,line_total),
            invoice_date,
            grand_total,
            amount_paid,
            remaining_balance,
            previous_balance,
            currency,
            customer_name,
            business_settings!left (
              business_name,
              business_address,
              phone,
              email,
              tax_registration_number
            )
          ),
          invoice_payments!left (
            id,
            cash_tendered,amount,
            payment_method,
            payment_date,
            transaction_reference,
            tron_tx_id
          )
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

  const handlePrint = () => {
    window.print();
  };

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
  const invoice = receipt.sales_invoices;
  const payment = receipt.invoice_payments;
  const settings = invoice?.business_settings;


  return (
    <DashboardShell
      profile={profile!}
      title="Print Receipt"
      subtitle={`Receipt ${receipt.receipt_number}`}
      actions={
        <button className="btn btn-primary" onClick={handlePrint}>
          Print / Save as PDF
        </button>
      }
    >
      <div className="print-receipt" style={{ maxWidth: "800px", margin: "0 auto", padding: "20px" }}>
        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: "30px", borderBottom: "2px solid #1E3A5F", paddingBottom: "20px" }}>
          <h1 style={{ margin: 0, fontSize: "28px", color: "#1E3A5F" }}>PAYMENT RECEIPT</h1>
          <p style={{ margin: "8px 0 0", fontSize: "14px", color: "#666" }}>{settings?.business_name || "Business"}</p>
        </div>

        {/* Receipt Info & Business Info side by side */}
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "24px", flexWrap: "wrap", gap: "20px" }}>
          <div style={{ flex: 1, minWidth: "250px" }}>
            <h3 style={{ margin: "0 0 12px", fontSize: "16px", color: "#1E3A5F", borderBottom: "1px solid #eee", paddingBottom: "8px" }}>Receipt Details</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <tbody>
                <tr><td style={{ padding: "4px 0", fontWeight: 600, width: "140px" }}>Receipt #:</td><td>{receipt.receipt_number}</td></tr>
                <tr><td style={{ padding: "4px 0", fontWeight: 600 }}>Date:</td><td>{day(receipt.receipt_date)}</td></tr>
                <tr><td style={{ padding: "4px 0", fontWeight: 600 }}>Payment Method:</td><td>{getMethodLabel(receipt.payment_method)}</td></tr>
                <tr><td style={{ padding: "4px 0", fontWeight: 600 }}>Reference:</td><td>{receipt.transaction_reference || "—"}</td></tr>
                {payment?.tron_tx_id && (
                  <tr><td style={{ padding: "4px 0", fontWeight: 600 }}>TRX TXID:</td><td style={{ fontFamily: "monospace", fontSize: "11px" }}>{payment.tron_tx_id}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div style={{ flex: 1, minWidth: "250px", textAlign: "right" }}>
            <h3 style={{ margin: "0 0 12px", fontSize: "16px", color: "#1E3A5F", borderBottom: "1px solid #eee", paddingBottom: "8px" }}>Business Details</h3>
            <div style={{ fontSize: "13px", lineHeight: "1.6" }}>
              <div style={{ fontWeight: 600, fontSize: "15px" }}>{settings?.business_name || "Business"}</div>
              {settings?.business_address && <div>{settings.business_address}</div>}
              {settings?.phone && <div>Phone: {settings.phone}</div>}
              {settings?.email && <div>Email: {settings.email}</div>}
              {settings?.tax_registration_number && <div>Tax #: {settings.tax_registration_number}</div>}
            </div>
          </div>
        </div>

        {/* Customer & Invoice Info */}
        <div style={{ marginBottom: "24px", padding: "16px", background: "#f8f9fa", borderRadius: "8px" }}>
          <h3 style={{ margin: "0 0 12px", fontSize: "16px", color: "#1E3A5F" }}>Customer & Invoice</h3>
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "16px" }}>
            <div style={{ flex: 1, minWidth: "200px" }}>
              <p style={{ margin: 0, fontWeight: 600, fontSize: "15px" }}>{receipt.customer_name}</p>
            </div>
            {invoice && (
              <div style={{ flex: 1, minWidth: "200px", textAlign: "right" }}>
                <p style={{ margin: 0, fontWeight: 600 }}>Invoice: <a href={`/account/business/invoices/${invoice.id}`} style={{ color: "#1E3A5F" }}>{invoice.invoice_number}</a></p>
                <p style={{ margin: "4px 0 0", color: "#666" }}>Invoice Date: {day(invoice.invoice_date)}</p>
              </div>
            )}
          </div>
        </div>

        {invoice?.idempotency_key?.startsWith("pos-inv-") && <section>
          <table style={{width:"100%",textAlign:"left",marginBottom:14}}><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead>
          <tbody>{[...invoice.sales_invoice_lines].sort((a,b)=>a.line_number-b.line_number).map(l=><tr key={l.line_number}><td>{l.product_name} {l.sku}</td><td>{l.quantity}</td><td>{formatMoney(l.unit_price,invoice.currency)}</td><td>{formatMoney(l.line_total,invoice.currency)}</td></tr>)}</tbody></table>
          <p>Subtotal {formatMoney(invoice.subtotal,invoice.currency)} · Discount {formatMoney(invoice.total_discount,invoice.currency)} · Tax {formatMoney(invoice.total_tax,invoice.currency)}</p>
        </section>}
        {receipt.payment_method==="cash"&&invoice&&<p>{payment?.cash_tendered==null?"Cash tendered and change unavailable":<>Tendered {formatMoney(payment.cash_tendered,invoice.currency)} · Change returned {formatMoney(Math.round(payment.cash_tendered*100-receipt.amount_received*100)/100,invoice.currency)}</>}</p>}
        <div className="actions">{["standard","thermal-80mm","thermal-58mm"].map(t=><a className="btn btn-secondary" key={t} href={`/api/business/receipts/${receipt.id}/pdf?template=${t}`}>{t==="standard"?"A4 PDF":t}</a>)}</div>
        <div style={{ textAlign: "center", marginBottom: "24px", padding: "20px", background: "#e8f5e9", borderRadius: "8px" }}>
          <p style={{ margin: "0 0 8px", fontSize: "14px", color: "#2e7d32", textTransform: "uppercase", letterSpacing: "1px" }}>Amount Received</p>
          <p style={{ margin: 0, fontSize: "36px", fontWeight: 700, color: "#1b5e20" }}>
            {formatMoney(receipt.amount_received, invoice?.currency || "PKR")}
          </p>
        </div>

        {/* Invoice Breakdown */}
        {invoice && (
          <div style={{ marginBottom: "24px" }}>
            <h3 style={{ margin: "0 0 12px", fontSize: "16px", color: "#1E3A5F", borderBottom: "1px solid #eee", paddingBottom: "8px" }}>Applied to Invoice</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr style={{ background: "#1E3A5F", color: "white" }}>
                  <th style={{ padding: "10px 8px", textAlign: "left" }}>Description</th>
                  <th style={{ padding: "10px 8px", textAlign: "right" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr style={{ borderBottom: "1px solid #eee" }}>
                  <td style={{ padding: "8px" }}>Invoice Total ({invoice.invoice_number})</td>
                  <td style={{ padding: "8px", textAlign: "right" }}>{formatMoney(invoice.grand_total, invoice.currency)}</td>
                </tr>
                <tr style={{ borderBottom: "1px solid #eee" }}>
                  <td style={{ padding: "8px" }}>Previous Balance</td>
                  <td style={{ padding: "8px", textAlign: "right" }}>{formatMoney(invoice.previous_balance, invoice.currency)}</td>
                </tr>
                <tr style={{ borderBottom: "1px solid #eee" }}>
                  <td style={{ padding: "8px", fontWeight: 600 }}>Amount Received (This Receipt)</td>
                  <td style={{ padding: "8px", textAlign: "right", fontWeight: 600, color: "#006600" }}>{formatMoney(receipt.amount_received, invoice.currency)}</td>
                </tr>
                <tr>
                  <td style={{ padding: "8px", fontWeight: 600 }}>Remaining Balance (at issuance)</td>
                  <td style={{ padding: "8px", textAlign: "right", fontWeight: 600 }}>{formatMoney(receipt.remaining_balance, invoice.currency)}</td>
                </tr>
                {Math.abs((invoice.remaining_balance || 0) - receipt.remaining_balance) > 0.005 && (
                  <tr>
                    <td style={{ padding: "8px", fontSize: "12px", color: "#666" }}>Current Invoice Balance</td>
                    <td style={{ padding: "8px", textAlign: "right", fontSize: "12px", color: "#666" }}>{formatMoney(invoice.remaining_balance, invoice.currency)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Payment Details */}
        {payment && (
          <div style={{ marginBottom: "24px", padding: "16px", background: "#f8f9fa", borderRadius: "8px" }}>
            <h3 style={{ margin: "0 0 12px", fontSize: "16px", color: "#1E3A5F" }}>Payment Details</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#666", textTransform: "uppercase" }}>Method</label>
                <div style={{ fontWeight: 600 }}>{getMethodLabel(payment.payment_method)}</div>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#666", textTransform: "uppercase" }}>Amount</label>
                <div style={{ fontWeight: 600 }}>{formatMoney(payment.amount, invoice?.currency || "PKR")}</div>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#666", textTransform: "uppercase" }}>Date</label>
                <div>{new Date(payment.payment_date).toLocaleDateString("en-GB")}</div>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#666", textTransform: "uppercase" }}>Reference</label>
                <div>{payment.transaction_reference || "—"}</div>
              </div>
              {payment.tron_tx_id && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <label style={{ display: "block", fontSize: "12px", color: "#666", textTransform: "uppercase" }}>TRON Transaction ID</label>
                  <div style={{ fontFamily: "monospace", fontSize: "12px" }}>{payment.tron_tx_id}</div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Notes & Signatory */}
        <div style={{ marginBottom: "24px", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "20px" }}>
          <div style={{ flex: 1, minWidth: "250px" }}>
            {receipt.notes && (
              <>
                <h4 style={{ margin: "0 0 8px", fontSize: "14px", color: "#1E3A5F" }}>Notes</h4>
                <p style={{ margin: 0, fontSize: "13px", color: "#666", whiteSpace: "pre-wrap" }}>{receipt.notes}</p>
              </>
            )}
          </div>
          <div style={{ flex: 1, minWidth: "250px", textAlign: "right" }}>
            <h4 style={{ margin: "0 0 8px", fontSize: "14px", color: "#1E3A5F" }}>Authorised Signatory</h4>
            <div style={{ borderTop: "1px solid #ccc", width: "200px", marginLeft: "auto", paddingTop: "40px" }}>
              <div style={{ fontWeight: 600 }}>{receipt.authorised_signatory || "______________________"}</div>
              <div style={{ fontSize: "12px", color: "#666" }}>Signature</div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div style={{ textAlign: "center", paddingTop: "20px", borderTop: "1px solid #eee", color: "#999", fontSize: "12px" }}>
          <p style={{ margin: 0 }}>This is a computer-generated receipt.</p>
          {settings?.footer_text && <p style={{ margin: "8px 0 0" }}>{settings.footer_text}</p>}
        </div>
      </div>

      <style jsx>{`
        @media print {
          .print-receipt {
            padding: 0;
            max-width: none;
          }
          .btn, .dashboard-shell header, .dashboard-shell nav, .dashboard-shell .actions {
            display: none !important;
          }
          .dashboard-shell main {
            padding: 0 !important;
          }
        }
      `}</style>
    </DashboardShell>
  );
}

export default function ReceiptPrintPage({ 
  params, 
}: { 
  params: Promise<{ id: string }>; 
}) {
  return (
    <SubscriptionGate title="Print Receipt">
      <ReceiptPrintPageInner params={params} />
    </SubscriptionGate>
  );
}