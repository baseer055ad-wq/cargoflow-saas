"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import { PaymentModal, type PaymentFormData } from "@/components/PaymentModal";
import type { BusinessCustomer, SalesInvoice, InvoicePayment, PaymentReceipt } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import { getPaymentMethodLabel } from "@/lib/business/payment-methods";

type PaymentRow = InvoicePayment & {
  sales_invoices?: { invoice_number: string | null } | { invoice_number: string | null }[] | null;
};

function invoiceNumberFor(payment: PaymentRow): string {
  const inv = payment.sales_invoices;
  if (!inv) return "—";
  if (Array.isArray(inv)) return inv[0]?.invoice_number || "—";
  return inv.invoice_number || "—";
}

function PaymentsPageInner() {
  const [profile, setProfile] = useState<{
    full_name: string | null;
    company_name: string | null;
    email: string;
    role: "customer" | "admin" | "owner";
    country_code?: string | null;
  } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [businessTimeZone, setBusinessTimeZone] = useState<string | null>(null);
  const [defaultCurrency, setDefaultCurrency] = useState("PKR");
  const [customers, setCustomers] = useState<BusinessCustomer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<BusinessCustomer | null>(null);
  const [customerInvoices, setCustomerInvoices] = useState<SalesInvoice[]>([]);
  const [customerPayments, setCustomerPayments] = useState<PaymentRow[]>([]);
  const [receiptsByPayment, setReceiptsByPayment] = useState<Record<string, PaymentReceipt>>({});
  const [loading, setLoading] = useState(true);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<"all" | "outstanding" | "paid">("all");

  // Payment modal state (same flow as the invoice detail page)
  const [payInvoice, setPayInvoice] = useState<SalesInvoice | null>(null);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentIdempotencyKey, setPaymentIdempotencyKey] = useState<string | null>(null);

  const newIdempotencyKey = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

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
        .select("full_name, company_name, email, role, country_code")
        .eq("id", user.id)
        .maybeSingle();
      if (profileData) setProfile(profileData as any);

      const { data: subData } = await supabase
        .from("subscriptions")
        .select("plan, status, expires_at")
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();
      if (subData) setSubscription(subData as any);

      // select("*") keeps this safe before/after Migration 0010 adds timezone
      const { data: settings } = await supabase
        .from("business_settings")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();
      if (settings) {
        setBusinessTimeZone((settings as { timezone?: string | null }).timezone ?? null);
        setDefaultCurrency(settings.default_currency || "PKR");
      }

      const { data: customersData } = await supabase
        .from("business_customers")
        .select("*")
        .eq("user_id", user.id)
        .order("outstanding_balance", { ascending: false });

      if (customersData) setCustomers(customersData as BusinessCustomer[]);
      setLoading(false);
    }

    loadData();
  }, []);

  const loadCustomerDetails = async (customer: BusinessCustomer) => {
    setSelectedCustomer(customer);
    setCustomerLoading(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Invoices linked by customer_id, plus legacy invoices matched by name.
      const [{ data: byId }, { data: byName }] = await Promise.all([
        supabase
          .from("sales_invoices")
          .select("*")
          .eq("user_id", user.id)
          .eq("customer_id", customer.id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false }),
        supabase
          .from("sales_invoices")
          .select("*")
          .eq("user_id", user.id)
          .eq("customer_name", customer.customer_name)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false }),
      ]);

      const merged = new Map<string, SalesInvoice>();
      [...(byId || []), ...(byName || [])].forEach((inv: any) => merged.set(inv.id, inv as SalesInvoice));
      const invoices = Array.from(merged.values()).sort((a, b) => {
        const ac = String((a as { created_at?: string | null }).created_at ?? "");
        const bc = String((b as { created_at?: string | null }).created_at ?? "");
        if (ac !== bc) return ac < bc ? 1 : -1;
        return String(b.id) < String(a.id) ? -1 : String(b.id) > String(a.id) ? 1 : 0;
      });
      setCustomerInvoices(invoices);

      const invoiceIds = invoices.map((inv) => inv.id);
      if (invoiceIds.length === 0) {
        setCustomerPayments([]);
        setReceiptsByPayment({});
        return;
      }

      const { data: paymentsData, error: paymentsError } = await supabase
        .from("invoice_payments")
        .select("*, sales_invoices!inner(invoice_number)")
        .eq("user_id", user.id)
        .in("invoice_id", invoiceIds)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

      if (paymentsError) throw paymentsError;
      const payments = (paymentsData || []) as PaymentRow[];
      setCustomerPayments(payments);

      const paymentIds = payments.map((p) => p.id);
      if (paymentIds.length > 0) {
        const { data: receiptsData } = await supabase
          .from("payment_receipts")
          .select("id, receipt_number, payment_id, invoice_id, user_id")
          .eq("user_id", user.id)
          .in("payment_id", paymentIds);
        const map: Record<string, PaymentReceipt> = {};
        (receiptsData || []).forEach((r: any) => {
          if (r.payment_id) map[r.payment_id] = r as PaymentReceipt;
        });
        setReceiptsByPayment(map);
      } else {
        setReceiptsByPayment({});
      }
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to load customer details", type: "error" });
    } finally {
      setCustomerLoading(false);
    }
  };

  const refreshAfterChange = async (customer: BusinessCustomer) => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { data: customersData } = await supabase
        .from("business_customers")
        .select("*")
        .eq("user_id", user.id)
        .order("outstanding_balance", { ascending: false });
      if (customersData) setCustomers(customersData as BusinessCustomer[]);
    }
    await loadCustomerDetails(customer);
  };

  const openPaymentModal = (invoice: SalesInvoice) => {
    setPayInvoice(invoice);
    setPaymentError(null);
    setPaymentIdempotencyKey(newIdempotencyKey());
  };

  const closePaymentModal = () => {
    if (paymentSubmitting) return;
    setPayInvoice(null);
    setPaymentError(null);
    setPaymentIdempotencyKey(null);
  };

  const handlePaymentSubmit = async (formData: PaymentFormData) => {
    if (!payInvoice) return;
    setPaymentSubmitting(true);
    setPaymentError(null);
    try {
      // Same idempotency key across retries of this modal session prevents duplicates.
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

      const response = await fetch(`/api/business/invoices/${payInvoice.id}/payments`, {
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
          ? `Cash payment ${result.data?.payment_number || ""} confirmed. Receipt generated and invoice updated.`
          : `Payment ${result.data?.payment_number || ""} recorded as Pending Verification. No receipt is generated until verification.`,
        type: "success",
      });
      setPayInvoice(null);
      setPaymentError(null);
      setPaymentIdempotencyKey(null);
      if (selectedCustomer) await refreshAfterChange(selectedCustomer);
    } catch (error: any) {
      const text = error.message || "Failed to record payment";
      setMessage({ text, type: "error" });
      setPaymentError(text);
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const updatePaymentStatus = async (payment: PaymentRow, status: "verified" | "rejected") => {
    if (actionBusy) return;
    if (status === "rejected" && !window.confirm("Reject this pending payment? Rejected payments cannot be verified later.")) return;
    setActionBusy(`${status}-${payment.id}`);
    setMessage(null);
    try {
      const response = await fetch(`/api/business/invoices/${payment.invoice_id}/payments/${payment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Failed to ${status === "verified" ? "verify" : "reject"} payment`);
      setMessage({
        text: status === "verified"
          ? "Payment verified. Receipt generated and invoice balance updated."
          : "Payment rejected. No receipt was generated.",
        type: "success",
      });
      if (selectedCustomer) await refreshAfterChange(selectedCustomer);
    } catch (error: any) {
      setMessage({ text: error.message || "Payment status update failed", type: "error" });
    } finally {
      setActionBusy(null);
    }
  };

  const visibleCustomers = customers.filter((c) => {
    if (filterStatus === "outstanding") return c.outstanding_balance > 0;
    if (filterStatus === "paid") return c.outstanding_balance <= 0;
    return true;
  });

  const getTotalOutstanding = () => customers.reduce((sum, c) => sum + (c.outstanding_balance || 0), 0);
  const getTotalPaid = () =>
    customerPayments.filter((p) => p.status === "verified").reduce((sum, p) => sum + (p.amount || 0), 0);

  const statusBadgeClass = (status: string) => {
    if (status === "verified") return "status-badge paid";
    if (status === "pending") return "status-badge pending";
    if (status === "rejected") return "status-badge rejected";
    return "status-badge";
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Customer Payment Tracker"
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
      title="Customer Payment Tracker"
      subtitle="Track outstanding payments, record collections and verify non-cash payments"
      actions={
        <div style={{ display: "flex", gap: 8 }}>
          {(["all", "outstanding", "paid"] as const).map((status) => (
            <button
              key={status}
              className={`btn ${filterStatus === status ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setFilterStatus(status)}
              style={{ textTransform: "capitalize" }}
            >
              {status}
            </button>
          ))}
        </div>
      }
    >
      {message && (
        <div className={`alert alert-${message.type}`} role="alert" style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      <div className="stats-grid cols-3 mb">
        <div className="stat-card">
          <div className="stat-label">Total Outstanding</div>
          <div className="stat-value text-danger">{formatMoney(getTotalOutstanding(), defaultCurrency)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Customers with Balance</div>
          <div className="stat-value">{customers.filter((c) => c.outstanding_balance > 0).length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Total Collected (Selected, Verified)</div>
          <div className="stat-value text-success">{formatMoney(getTotalPaid(), defaultCurrency)}</div>
        </div>
      </div>

      <div className="tracker-grid">
        {/* Customer List */}
        <div className="card" style={{ height: "calc(100vh - 300px)", overflow: "auto" }}>
          <div className="card-header">
            <h3>Customers ({visibleCustomers.length})</h3>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {visibleCustomers.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>
                No customers found
              </div>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {visibleCustomers.map((customer) => (
                  <li
                    key={customer.id}
                    onClick={() => loadCustomerDetails(customer)}
                    style={{
                      padding: "12px 16px",
                      borderBottom: "1px solid var(--border)",
                      cursor: "pointer",
                      background: selectedCustomer?.id === customer.id ? "var(--primary-light)" : "transparent",
                      transition: "background 0.2s",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <strong style={{ fontSize: 14 }}>{customer.customer_name}</strong>
                      <span className={customer.outstanding_balance > 0 ? "text-danger" : "text-success"} style={{ fontSize: 12 }}>
                        {formatMoney(customer.outstanding_balance, defaultCurrency)}
                      </span>
                    </div>
                    {customer.company_name && (
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{customer.company_name}</div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Customer Details */}
        <div>
          {selectedCustomer ? (
            <>
              <div className="card" style={{ marginBottom: 16 }}>
                <div className="card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <h3>{selectedCustomer.customer_name}</h3>
                    {selectedCustomer.company_name && (
                      <div className="text-muted" style={{ fontSize: 14 }}>{selectedCustomer.company_name}</div>
                    )}
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="stat-value text-danger" style={{ fontSize: 20 }}>
                      {formatMoney(selectedCustomer.outstanding_balance, defaultCurrency)}
                    </div>
                    <div className="text-muted" style={{ fontSize: 12 }}>Outstanding Balance</div>
                  </div>
                </div>
              </div>

              {/* Invoices */}
              <div className="card" style={{ marginBottom: 16 }}>
                <div className="card-header">
                  <h3>Invoices ({customerInvoices.length})</h3>
                </div>
                <div className="card-body" style={{ padding: 0 }}>
                  {customerLoading ? (
                    <div style={{ padding: 20, textAlign: "center" }}>Loading...</div>
                  ) : customerInvoices.length === 0 ? (
                    <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>
                      No invoices for this customer
                    </div>
                  ) : (
                    <div className="table-responsive">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Invoice #</th>
                            <th>Date</th>
                            <th style={{ textAlign: "right" }}>Total</th>
                            <th style={{ textAlign: "right" }}>Paid</th>
                            <th style={{ textAlign: "right" }}>Outstanding</th>
                            <th>Status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {customerInvoices.map((invoice) => (
                            <tr key={invoice.id}>
                              <td>
                                <Link href={`/account/business/invoices/${invoice.id}`} className="text-primary">
                                  <strong>{invoice.invoice_number}</strong>
                                </Link>
                              </td>
                              <td>{new Date(invoice.invoice_date).toLocaleDateString()}</td>
                              <td style={{ textAlign: "right" }}>{formatMoney(invoice.grand_total, invoice.currency)}</td>
                              <td style={{ textAlign: "right" }}>{formatMoney(invoice.amount_paid, invoice.currency)}</td>
                              <td style={{ textAlign: "right" }} className={(invoice.remaining_balance || 0) > 0 ? "text-danger" : "text-success"}>
                                {formatMoney(invoice.remaining_balance, invoice.currency)}
                              </td>
                              <td>
                                <span className="badge">{(invoice.payment_status || "unpaid").replace(/^./, (c) => c.toUpperCase())}</span>
                              </td>
                              <td>
                                <div className="action-buttons">
                                  {(invoice.remaining_balance || 0) > 0.005 ? (
                                    <button className="btn btn-sm btn-primary" onClick={() => openPaymentModal(invoice)}>
                                      Record Payment
                                    </button>
                                  ) : (
                                    <span className="text-muted">Paid in full</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Payment History */}
              <div className="card">
                <div className="card-header">
                  <h3>Payment History ({customerPayments.length})</h3>
                </div>
                <div className="card-body" style={{ padding: 0 }}>
                  {customerLoading ? (
                    <div style={{ padding: 20, textAlign: "center" }}>Loading...</div>
                  ) : customerPayments.length === 0 ? (
                    <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>
                      No payments recorded yet
                    </div>
                  ) : (
                    <div className="table-responsive">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Payment #</th>
                            <th>Date</th>
                            <th>Invoice</th>
                            <th style={{ textAlign: "right" }}>Amount</th>
                            <th>Method</th>
                            <th>Reference</th>
                            <th>Status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {customerPayments.map((payment) => {
                            const receipt = receiptsByPayment[payment.id];
                            return (
                              <tr key={payment.id}>
                                <td><strong>{payment.payment_number}</strong></td>
                                <td>{new Date(payment.payment_date).toLocaleDateString()}</td>
                                <td>{invoiceNumberFor(payment)}</td>
                                <td style={{ textAlign: "right" }}>{formatMoney(payment.amount, defaultCurrency)}</td>
                                <td><span className="badge">{getPaymentMethodLabel(payment.payment_method)}</span></td>
                                <td>{payment.transaction_reference || "—"}</td>
                                <td>
                                  <span className={statusBadgeClass(payment.status)}>
                                    {payment.status === "verified" ? "Verified" : payment.status === "pending" ? "Pending Verification" : "Rejected"}
                                  </span>
                                </td>
                                <td>
                                  <div className="action-buttons">
                                    {payment.status === "pending" && (
                                      <>
                                        <button
                                          className="btn btn-sm btn-primary"
                                          disabled={!!actionBusy}
                                          onClick={() => updatePaymentStatus(payment, "verified")}
                                        >
                                          {actionBusy === `verified-${payment.id}` ? "Verifying..." : "Verify"}
                                        </button>
                                        <button
                                          className="btn btn-sm btn-danger"
                                          disabled={!!actionBusy}
                                          onClick={() => updatePaymentStatus(payment, "rejected")}
                                        >
                                          {actionBusy === `rejected-${payment.id}` ? "Rejecting..." : "Reject"}
                                        </button>
                                      </>
                                    )}
                                    {payment.status === "verified" && receipt && (
                                      <Link href={`/account/business/receipts/${receipt.id}`} className="btn btn-sm btn-secondary">
                                        Receipt {receipt.receipt_number}
                                      </Link>
                                    )}
                                    {payment.status === "verified" && !receipt && (
                                      <span className="text-muted">No receipt</span>
                                    )}
                                    {payment.status === "rejected" && (
                                      <span className="text-muted">No receipt</span>
                                    )}
                                  </div>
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
            </>
          ) : (
            <div className="card" style={{ textAlign: "center", padding: 60, color: "var(--text-muted)" }}>
              <h3>Select a Customer</h3>
              <p>Click on a customer from the list to view their invoices and payment history</p>
            </div>
          )}
        </div>
      </div>

      {/* Payment Modal (shared with invoice detail page) */}
      <PaymentModal
        isOpen={!!payInvoice}
        onClose={closePaymentModal}
        onSubmit={handlePaymentSubmit}
        outstandingAmount={payInvoice?.remaining_balance ?? 0}
        currency={payInvoice?.currency || defaultCurrency}
        submitting={paymentSubmitting}
        businessTimeZone={businessTimeZone}
        userCountryCode={profile?.country_code ?? undefined}
        submitError={paymentError}
      />
    </DashboardShell>
  );
}

export default function PaymentsPage() {
  return (
    <SubscriptionGate title="Customer Payment Tracker">
      <PaymentsPageInner />
    </SubscriptionGate>
  );
}
