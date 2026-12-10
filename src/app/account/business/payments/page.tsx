"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import type { BusinessCustomer, SalesInvoice, InvoicePayment } from "@/lib/types";
import { formatMoney } from "@/lib/utils";

export default function PaymentsPage() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [customers, setCustomers] = useState<BusinessCustomer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<BusinessCustomer | null>(null);
  const [customerInvoices, setCustomerInvoices] = useState<SalesInvoice[]>([]);
  const [customerPayments, setCustomerPayments] = useState<InvoicePayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [editingPayment, setEditingPayment] = useState<InvoicePayment | null>(null);
  const [filterStatus, setFilterStatus] = useState<"all" | "outstanding" | "partial" | "paid">("all");

  const [paymentFormData, setPaymentFormData] = useState<{
    invoice_id: string;
    amount: number;
    currency: string;
    payment_method: string;
    payment_reference: string;
    received_date: string;
    notes: string;
  }>({
    invoice_id: "",
    amount: 0,
    currency: "PKR",
    payment_method: "bank_transfer",
    payment_reference: "",
    received_date: new Date().toISOString().split("T")[0],
    notes: "",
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

      // Get customers with outstanding balances
      let query = supabase
        .from("business_customers")
        .select("*")
        .eq("user_id", user.id)
        .order("outstanding_balance", { ascending: false });

      if (filterStatus === "outstanding") {
        query = query.gt("outstanding_balance", 0);
      } else if (filterStatus === "paid") {
        query = query.eq("outstanding_balance", 0);
      }

      const { data: customersData } = await query;
      if (customersData) {
        setCustomers(customersData as any);
      }

      setLoading(false);
    }

    loadData();
  }, [filterStatus]);

  const loadCustomerDetails = async (customer: BusinessCustomer) => {
    setSelectedCustomer(customer);
    setCustomerLoading(true);

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get invoices for this customer
      const { data: invoicesData } = await supabase
        .from("sales_invoices")
        .select("*")
        .eq("user_id", user.id)
        .eq("customer_name", customer.customer_name)
        .order("invoice_date", { ascending: false });

      if (invoicesData) {
        setCustomerInvoices(invoicesData as any);
      }

      // Get payments for this customer
      const { data: paymentsData } = await supabase
        .from("invoice_payments")
        .select("*")
        .eq("user_id", user.id)
        .eq("customer_name", customer.customer_name)
        .order("received_date", { ascending: false });

      if (paymentsData) {
        setCustomerPayments(paymentsData as any);
      }
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to load customer details", type: "error" });
    } finally {
      setCustomerLoading(false);
    }
  };

  const resetPaymentForm = () => {
    setPaymentFormData({
      invoice_id: "",
      amount: 0,
      currency: "PKR",
      payment_method: "bank_transfer",
      payment_reference: "",
      received_date: new Date().toISOString().split("T")[0],
      notes: "",
    });
    setEditingPayment(null);
  };

  const openPaymentModal = (invoice?: SalesInvoice, payment?: InvoicePayment) => {
    if (payment) {
      setEditingPayment(payment);
      setPaymentFormData({
        invoice_id: payment.invoice_id || "",
        amount: payment.amount ?? 0,
        currency: payment.currency || "PKR",
        payment_method: payment.payment_method,
        payment_reference: payment.payment_reference || payment.transaction_reference || "",
        received_date: (payment.received_date || payment.payment_date || new Date().toISOString()).split("T")[0],
        notes: (payment as unknown as { notes?: string }).notes || "",
      });
    } else if (invoice) {
      resetPaymentForm();
      setPaymentFormData(prev => ({
        ...prev,
        invoice_id: invoice.invoice_number,
        amount: invoice.outstanding_amount ?? invoice.remaining_balance ?? 0,
        currency: invoice.currency,
      }));
    } else {
      resetPaymentForm();
    }
    setShowPaymentModal(true);
  };

  const closePaymentModal = () => {
    setShowPaymentModal(false);
    resetPaymentForm();
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!selectedCustomer) return;
    if (paymentFormData.amount <= 0) {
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

      let result;
      if (editingPayment) {
        const { error } = await supabase
          .from("invoice_payments")
          .update({
            ...paymentFormData,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingPayment.id)
          .eq("user_id", user.id);

        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("invoice_payments")
          .insert({
            user_id: user.id,
            business_settings_id: settings.id,
            customer_id: selectedCustomer.id,
            customer_name: selectedCustomer.customer_name,
            ...paymentFormData,
          });

        if (error) throw error;
      }

      setMessage({ text: editingPayment ? "Payment updated" : "Payment recorded", type: "success" });
      closePaymentModal();
      await loadCustomerDetails(selectedCustomer);
      
      // Reload customers to update outstanding balances
      const { data: customersData } = await supabase
        .from("business_customers")
        .select("*")
        .eq("user_id", user.id)
        .order("outstanding_balance", { ascending: false });
      if (customersData) setCustomers(customersData as any);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to record payment", type: "error" });
    }
  };

  const handleDeletePayment = async (id: string) => {
    if (!confirm("Are you sure you want to delete this payment?")) return;

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("invoice_payments")
        .delete()
        .eq("id", id)
        .eq("user_id", user?.id);

      if (error) throw error;

      setMessage({ text: "Payment deleted", type: "success" });
      if (selectedCustomer) {
        await loadCustomerDetails(selectedCustomer);
      }
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to delete", type: "error" });
    }
  };

  const getTotalOutstanding = () => {
    return customers.reduce((sum, c) => sum + c.outstanding_balance, 0);
  };

  const getTotalPaid = () => {
    return customerPayments.reduce((sum, p) => sum + p.amount, 0);
  };

  const getInvoiceStatus = (invoice: SalesInvoice) => {
    const outstanding = invoice.outstanding_amount ?? invoice.remaining_balance;
    const paid = invoice.paid_amount ?? invoice.amount_paid;
    if (outstanding <= 0) return "paid";
    if (paid > 0) return "partial";
    return "outstanding";
  };

  const getStatusBadge = (status: string) => {
    const badges: Record<string, string> = {
      paid: "status-badge paid",
      partial: "status-badge partial",
      outstanding: "status-badge outstanding",
      draft: "status-badge draft",
      cancelled: "status-badge cancelled",
    };
    return badges[status] || "status-badge";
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
      subtitle="Track outstanding payments and record collections"
      actions={
        <div style={{ display: "flex", gap: 8 }}>
          {["all", "outstanding", "partial", "paid"].map(status => (
            <button
              key={status}
              className={`btn ${filterStatus === status ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setFilterStatus(status as any)}
              style={{ textTransform: "capitalize" }}
            >
              {status}
            </button>
          ))}
        </div>
      }
    >
      {message && (
        <div className={`alert alert-${message.type}`} style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 24 }}>
        <div className="stat-card">
          <div className="stat-label">Total Outstanding</div>
          <div className="stat-value text-danger">{formatMoney(getTotalOutstanding(), "PKR")}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Customers with Balance</div>
          <div className="stat-value">{customers.filter(c => c.outstanding_balance > 0).length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Total Collected (Selected)</div>
          <div className="stat-value text-success">{formatMoney(getTotalPaid(), "PKR")}</div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "350px 1fr", gap: 24 }}>
        {/* Customer List */}
        <div className="card" style={{ height: "calc(100vh - 300px)", overflow: "auto" }}>
          <div className="card-header">
            <h3>Customers ({customers.length})</h3>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {customers.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>
                No customers found
              </div>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {customers.map(customer => (
                  <li 
                    key={customer.id}
                    onClick={() => loadCustomerDetails(customer)}
                    style={{ 
                      padding: "12px 16px", 
                      borderBottom: "1px solid var(--border)",
                      cursor: "pointer",
                      background: selectedCustomer?.id === customer.id ? "var(--primary-light)" : "transparent",
                      transition: "background 0.2s"
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <strong style={{ fontSize: 14 }}>{customer.customer_name}</strong>
                      <span className={customer.outstanding_balance > 0 ? "text-danger" : "text-success"} style={{ fontSize: 12 }}>
                        {formatMoney(customer.outstanding_balance, "PKR")}
                      </span>
                    </div>
                    {customer.company_name && (
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{customer.company_name}</div>
                    )}
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {customer.total_invoices} invoices • Last: {customer.last_invoice_date ? new Date(customer.last_invoice_date).toLocaleDateString() : "Never"}
                    </div>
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
                      {formatMoney(selectedCustomer.outstanding_balance, "PKR")}
                    </div>
                    <div className="text-muted" style={{ fontSize: 12 }}>Outstanding Balance</div>
                  </div>
                </div>
              </div>

              {/* Invoices Tab */}
              <div className="card" style={{ marginBottom: 16 }}>
                <div className="card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h3>Invoices ({customerInvoices.length})</h3>
                  <button className="btn btn-primary btn-sm" onClick={() => openPaymentModal()}>Record Payment</button>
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
                          {customerInvoices.map(invoice => (
                            <tr key={invoice.id}>
                              <td><strong>{invoice.invoice_number}</strong></td>
                              <td>{new Date(invoice.invoice_date).toLocaleDateString()}</td>
                              <td style={{ textAlign: "right" }}>{formatMoney(invoice.total_amount ?? invoice.grand_total, invoice.currency)}</td>
                              <td style={{ textAlign: "right" }}>{formatMoney(invoice.paid_amount ?? invoice.amount_paid, invoice.currency)}</td>
                              <td style={{ textAlign: "right" }} className="text-danger">{formatMoney(invoice.outstanding_amount ?? invoice.remaining_balance, invoice.currency)}</td>
                              <td>
                                <span className={getStatusBadge(getInvoiceStatus(invoice))}>
                                  {getInvoiceStatus(invoice).charAt(0).toUpperCase() + getInvoiceStatus(invoice).slice(1)}
                                </span>
                              </td>
                              <td>
                                <div className="action-buttons">
                                  {(invoice.outstanding_amount ?? invoice.remaining_balance) > 0 && (
                                    <button className="btn btn-sm btn-primary" onClick={() => openPaymentModal(invoice)}>
                                      Pay
                                    </button>
                                  )}
                                  <button className="btn btn-sm" onClick={() => window.open(`/account/business/invoices/${invoice.id}`, "_blank")}>View</button>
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

              {/* Payments History */}
              <div className="card">
                <div className="card-header">
                  <h3>Payment History ({customerPayments.length})</h3>
                </div>
                <div className="card-body" style={{ padding: 0 }}>
                  {customerPayments.length === 0 ? (
                    <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>
                      No payments recorded yet
                    </div>
                  ) : (
                    <div className="table-responsive">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Invoice</th>
                            <th style={{ textAlign: "right" }}>Amount</th>
                            <th>Method</th>
                            <th>Reference</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {customerPayments.map(payment => (
                            <tr key={payment.id}>
                              <td>{new Date(payment.received_date || payment.payment_date).toLocaleDateString()}</td>
                              <td>{payment.invoice_id || "-"}</td>
                              <td style={{ textAlign: "right" }}>{formatMoney(payment.amount, payment.currency || "PKR")}</td>
                              <td>
                                <span className="badge">
                                  {payment.payment_method === "bank_transfer" ? "Bank Transfer" : 
                                   payment.payment_method === "easypaisa" ? "Easypaisa" : "TRON/TRX"}
                                </span>
                              </td>
                              <td>{payment.payment_reference || payment.transaction_reference || "-"}</td>
                              <td>
                                <div className="action-buttons">
                                  <button className="btn btn-sm" onClick={() => openPaymentModal(undefined, payment)}>Edit</button>
                                  <button className="btn btn-sm btn-danger" onClick={() => handleDeletePayment(payment.id)}>Delete</button>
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
            </>
          ) : (
            <div className="card" style={{ textAlign: "center", padding: 60, color: "var(--text-muted)" }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}>👤</div>
              <h3>Select a Customer</h3>
              <p>Click on a customer from the list to view their invoices and payment history</p>
            </div>
          )}
        </div>
      </div>

      {/* Payment Modal */}
      {showPaymentModal && (
        <div className="modal-overlay" onClick={closePaymentModal}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{editingPayment ? "Edit Payment" : "Record Payment"}</h3>
              <button className="modal-close" onClick={closePaymentModal}>✕</button>
            </div>
            <form onSubmit={handlePaymentSubmit}>
              <div className="modal-body">
                {selectedCustomer && (
                  <div className="form-group" style={{ background: "var(--surface)", padding: 12, borderRadius: 8 }}>
                    <strong>Customer:</strong> {selectedCustomer.customer_name} 
                    {selectedCustomer.company_name && ` (${selectedCustomer.company_name})`}
                    <br />
                    <strong>Outstanding:</strong> 
                    <span className="text-danger">{formatMoney(selectedCustomer.outstanding_balance, "PKR")}</span>
                  </div>
                )}
                <div className="form-row">
                  <div className="form-group">
                    <label>Invoice Number</label>
                    <input
                      type="text"
                      name="invoice_id"
                      value={paymentFormData.invoice_id}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, invoice_id: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Received Date</label>
                    <input
                      type="date"
                      name="received_date"
                      value={paymentFormData.received_date}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, received_date: e.target.value })}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Amount *</label>
                    <input
                      type="number"
                      name="amount"
                      value={paymentFormData.amount}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, amount: parseFloat(e.target.value) || 0 })}
                      min="0.01"
                      step="0.01"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Currency</label>
                    <select
                      name="currency"
                      value={paymentFormData.currency}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, currency: e.target.value })}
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
                      value={paymentFormData.payment_method}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, payment_method: e.target.value as any })}
                    >
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="easypaisa">Easypaisa</option>
                      <option value="tron_trx">TRON/TRX</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Payment Reference</label>
                    <input
                      type="text"
                      name="payment_reference"
                      value={paymentFormData.payment_reference}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, payment_reference: e.target.value })}
                      placeholder="Transaction ID, check number, etc."
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Notes</label>
                    <textarea
                      name="notes"
                      value={paymentFormData.notes}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, notes: e.target.value })}
                      rows={3}
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={closePaymentModal}>Cancel</button>
                <button type="submit" className="btn btn-primary">
                  {editingPayment ? "Update" : "Record"} Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}