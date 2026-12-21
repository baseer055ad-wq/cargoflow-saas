"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { BusinessSettings, BusinessCustomer, BusinessProduct, SalesInvoice, SalesInvoiceLine } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import { resolveWorkspaceTimeZone, todayInTimeZone } from "@/lib/business/dates";

const UNITS = ["PCS", "KG", "M", "CM", "L", "ML", "BOX", "PACK", "DOZEN", "SET", "ROLL", "BAG", "BOTTLE", "CAN", "JAR", "TUBE", "SHEET", "M2", "M3", "FT", "IN", "YD", "OZ", "LB", "TON"];

function InvoiceGeneratorPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [customers, setCustomers] = useState<BusinessCustomer[]>([]);
  const [products, setProducts] = useState<BusinessProduct[]>([]);
  const [paymentAccounts, setPaymentAccounts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [exchangeRates, setExchangeRates] = useState<Record<string, number>>({});
  const [workspaceTimeZone, setWorkspaceTimeZone] = useState("Asia/Karachi");
  const router = useRouter();
  
  // Confirmation screen state
  const [createdInvoice, setCreatedInvoice] = useState<{ id: string; invoice_number: string; grand_total: number; currency: string } | null>(null);

  // Invoice form state
  const [invoice, setInvoice] = useState({
    invoice_date: todayInTimeZone("Asia/Karachi"),
    due_date: "",
    purchase_order_ref: "",
    currency: "PKR",
    exchange_rate: 1,
    customer_id: "",
    customer_name: "",
    customer_company_name: "",
    customer_address: "",
    customer_phone: "",
    customer_email: "",
    customer_reference: "",
    payment_terms: "",
    discount_type: "none" as "percentage" | "fixed" | "none",
    discount_value: 0,
    delivery_charges: 0,
    additional_charges: 0,
    previous_balance: 0,
    template_id: "standard" as "standard" | "premium" | "thermal80" | "thermal58",
    terms_conditions: "",
    notes: "",
    is_draft: false,
    lines: [] as SalesInvoiceLine[],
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

      // Get business settings
      const { data: settingsData } = await supabase
        .from("business_settings")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();

      const workspaceTz = resolveWorkspaceTimeZone({
        businessTimeZone: (settingsData as { timezone?: string | null } | null)?.timezone ?? null,
        currency: (settingsData as { default_currency?: string | null } | null)?.default_currency ?? null,
        userCountryCode: (profileData as { country_code?: string | null } | null)?.country_code ?? null,
      });
      setWorkspaceTimeZone(workspaceTz);
      if (settingsData) {
        setSettings(settingsData as any);
        setInvoice(prev => ({
          ...prev,
          currency: settingsData.default_currency,
          template_id: "standard",
          invoice_date: todayInTimeZone(workspaceTz),
        }));
      } else {
        setInvoice(prev => ({ ...prev, invoice_date: todayInTimeZone(workspaceTz) }));
      }

      // Get customers
      const { data: customersData } = await supabase
        .from("business_customers")
        .select("*")
        .eq("user_id", user.id)
        .order("customer_name", { ascending: true });

      if (customersData) {
        setCustomers(customersData as any);
      }

      // Get products
      const { data: productsData } = await supabase
        .from("business_products")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .order("product_name", { ascending: true });

      if (productsData) {
        setProducts(productsData as any);
      }

      // Get payment accounts
      const { data: accountsData } = await supabase
        .from("business_payment_accounts")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .order("sort_order", { ascending: true });

      if (accountsData) {
        setPaymentAccounts(accountsData as any);
      }

      // Fetch exchange rates
      try {
        const response = await fetch("/api/business/currency?base=USD");
        const result = await response.json();
        if (result.data?.rates) {
          setExchangeRates(result.data.rates);
        }
      } catch (e) {
        console.error("Failed to fetch exchange rates:", e);
      }

      setLoading(false);
    }

    loadData();
  }, []);

  // Calculate line totals
  const calculateLine = useCallback((line: Partial<SalesInvoiceLine>): Partial<SalesInvoiceLine> => {
    const quantity = line.quantity || 0;
    const unit_price = line.unit_price || 0;
    const discount_type = line.discount_type || "none";
    const discount_percentage = line.discount_percentage || 0;
    const discount_fixed = line.discount_fixed || 0;
    const tax_percentage = line.tax_percentage || 0;

    const line_subtotal = quantity * unit_price;
    let line_discount = 0;
    if (discount_type === "percentage") {
      line_discount = line_subtotal * discount_percentage / 100;
    } else if (discount_type === "fixed") {
      line_discount = discount_fixed;
    }
    const line_taxable = line_subtotal - line_discount;
    const line_tax = line_taxable * tax_percentage / 100;
    const line_total = line_taxable + line_tax;

    return {
      ...line,
      line_discount,
      line_tax,
      line_total,
    };
  }, []);

  // Update line and recalculate
  const updateLine = (index: number, field: string, value: any) => {
    setInvoice(prev => {
      const newLines = [...prev.lines];
      newLines[index] = { ...newLines[index], [field]: value };
      newLines[index] = calculateLine(newLines[index]) as SalesInvoiceLine;
      return { ...prev, lines: newLines };
    });
  };

  // Add new line
  const addLine = () => {
    const newLine: SalesInvoiceLine = {
      id: `temp-${Date.now()}`,
      invoice_id: "",
      line_number: invoice.lines.length + 1,
      product_id: null,
      product_name: "",
      description: "",
      sku: "",
      barcode: "",
      quantity: 1,
      unit: "PCS",
      unit_price: 0,
      discount_type: "none",
      discount_percentage: 0,
      discount_fixed: 0,
      line_discount: 0,
      tax_percentage: settings?.default_tax_percentage || 0,
      line_tax: 0,
      line_total: 0,
      product_snapshot: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    setInvoice(prev => ({ ...prev, lines: [...prev.lines, newLine] }));
  };

  // Remove line
  const removeLine = (index: number) => {
    setInvoice(prev => {
      const newLines = prev.lines.filter((_, i) => i !== index);
      // Renumber lines
      newLines.forEach((line, i) => { line.line_number = i + 1; });
      return { ...prev, lines: newLines };
    });
  };

  // Handle customer selection
  const handleCustomerChange = (customerId: string) => {
    const customer = customers.find(c => c.id === customerId);
    if (customer) {
      setInvoice(prev => ({
        ...prev,
        customer_id: customer.id,
        customer_name: customer.customer_name,
        customer_company_name: customer.company_name || "",
        customer_address: customer.address || "",
        customer_phone: customer.phone || "",
        customer_email: customer.email || "",
        customer_reference: customer.customer_reference || "",
        previous_balance: customer.outstanding_balance || 0,
      }));
    } else {
      setInvoice(prev => ({
        ...prev,
        customer_id: "",
        customer_name: "",
        customer_company_name: "",
        customer_address: "",
        customer_phone: "",
        customer_email: "",
        customer_reference: "",
        previous_balance: 0,
      }));
    }
  };

  // Handle product selection
  const handleProductSelect = (lineIndex: number, productId: string) => {
    const product = products.find(p => p.id === productId);
    if (product) {
      updateLine(lineIndex, "product_id", product.id);
      updateLine(lineIndex, "product_name", product.product_name);
      updateLine(lineIndex, "description", product.description || "");
      updateLine(lineIndex, "sku", product.sku || "");
      updateLine(lineIndex, "barcode", product.barcode || "");
      updateLine(lineIndex, "unit", product.unit);
      updateLine(lineIndex, "unit_price", product.unit_price);
      updateLine(lineIndex, "tax_percentage", product.tax_percentage);
    }
  };

  // Currency change
  const handleCurrencyChange = (currency: string) => {
    setInvoice(prev => ({
      ...prev,
      currency,
      exchange_rate: exchangeRates[currency] || 1,
    }));
  };

  // Calculate totals
  const calculateTotals = () => {
    let subtotal = 0;
    let total_discount = 0;
    let total_tax = 0;

    invoice.lines.forEach(line => {
      subtotal += (line.quantity || 0) * (line.unit_price || 0);
      total_discount += line.line_discount || 0;
      total_tax += line.line_tax || 0;
    });

    // Invoice-level discount
    let invoice_discount = 0;
    if (invoice.discount_type === "percentage") {
      invoice_discount = subtotal * (invoice.discount_value || 0) / 100;
    } else if (invoice.discount_type === "fixed") {
      invoice_discount = invoice.discount_value || 0;
    }
    total_discount += invoice_discount;

    const delivery_charges = invoice.delivery_charges || 0;
    const additional_charges = invoice.additional_charges || 0;
    const grand_total = subtotal - total_discount + total_tax + delivery_charges + additional_charges;
    const remaining_balance = grand_total + (invoice.previous_balance || 0);

    return {
      subtotal,
      total_discount,
      total_tax,
      delivery_charges,
      additional_charges,
      grand_total,
      remaining_balance,
    };
  };

  const totals = calculateTotals();

  // Handle creating invoice and optionally redirecting/printing
  const createInvoice = async (action: 'save' | 'print' | 'pdf' | 'excel') => {
    if (!settings) {
      setMessage({ text: "Please configure business settings first", type: "error" });
      return;
    }

    if (invoice.lines.length === 0) {
      setMessage({ text: "Please add at least one line item", type: "error" });
      return;
    }

    if (!invoice.customer_name.trim()) {
      setMessage({ text: "Customer name is required", type: "error" });
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const supabase = createClient();
      
      const response = await fetch("/api/business/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...invoice,
          lines: invoice.lines.map(line => ({
            product_id: line.product_id,
            product_name: line.product_name,
            description: line.description,
            sku: line.sku,
            barcode: line.barcode,
            quantity: line.quantity,
            unit: line.unit,
            unit_price: line.unit_price,
            discount_type: line.discount_type,
            discount_percentage: line.discount_percentage,
            discount_fixed: line.discount_fixed,
            tax_percentage: line.tax_percentage,
            product_snapshot: line.product_snapshot,
          })),
        }),
      });

      const result = await response.json();
      
      if (!response.ok) {
        throw new Error(result.error || "Failed to create invoice");
      }

      const newInvoiceId = result.data?.id;
      const newInvoiceNumber = result.data?.invoice_number;
      const newInvoiceTotal = result.data?.grand_total;
      const newInvoiceCurrency = result.data?.currency;
      
      if (!newInvoiceId) {
        throw new Error("Invoice created but no ID returned");
      }

      // Store created invoice info for confirmation screen
      setCreatedInvoice({
        id: newInvoiceId,
        invoice_number: newInvoiceNumber || "N/A",
        grand_total: newInvoiceTotal || totals.grand_total,
        currency: newInvoiceCurrency || invoice.currency,
      });

      // Handle post-creation actions
      if (action === 'print') {
        // Navigate to print page directly
        router.push(`/account/business/invoices/${newInvoiceId}/print`);
        return;
      } else if (action === 'pdf') {
        // Trigger PDF download
        const pdfResponse = await fetch(`/api/business/invoices/${newInvoiceId}/pdf?template=${invoice.template_id}`);
        if (pdfResponse.ok) {
          const blob = await pdfResponse.blob();
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${newInvoiceNumber}-${invoice.template_id}.pdf`;
          document.body.appendChild(a);
          a.click();
          window.URL.revokeObjectURL(url);
          document.body.removeChild(a);
        } else {
          throw new Error("Failed to generate PDF");
        }
      } else if (action === 'excel') {
        // Trigger Excel download
        const excelResponse = await fetch(`/api/business/invoices/${newInvoiceId}/excel`);
        if (excelResponse.ok) {
          const blob = await excelResponse.blob();
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${newInvoiceNumber}.xlsx`;
          document.body.appendChild(a);
          a.click();
          window.URL.revokeObjectURL(url);
          document.body.removeChild(a);
        } else {
          throw new Error("Failed to generate Excel");
        }
      }
      // For 'save' action, just show confirmation screen (handled by createdInvoice state)

    } catch (error: any) {
      setMessage({ text: error.message || "Failed to create invoice", type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await createInvoice('save');
  };

  const handleSaveAndPrint = async (e: React.FormEvent) => {
    e.preventDefault();
    await createInvoice('print');
  };

  const handleSaveAndDownloadPDF = async (e: React.FormEvent) => {
    e.preventDefault();
    await createInvoice('pdf');
  };

  const handleSaveAndDownloadExcel = async (e: React.FormEvent) => {
    e.preventDefault();
    await createInvoice('excel');
  };

  const handleNewInvoice = () => {
    setCreatedInvoice(null);
    setInvoice({
      invoice_date: todayInTimeZone(workspaceTimeZone),
      due_date: "",
      purchase_order_ref: "",
      currency: settings?.default_currency || "PKR",
      exchange_rate: 1,
      customer_id: "",
      customer_name: "",
      customer_company_name: "",
      customer_address: "",
      customer_phone: "",
      customer_email: "",
      customer_reference: "",
      payment_terms: "",
      discount_type: "none",
      discount_value: 0,
      delivery_charges: 0,
      additional_charges: 0,
      previous_balance: 0,
      template_id: "standard",
      terms_conditions: "",
      notes: "",
      is_draft: false,
      lines: [],
    });
    setMessage(null);
  };

  const handleViewInvoice = () => {
    if (createdInvoice) {
      router.push(`/account/business/invoices/${createdInvoice.id}`);
    }
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Create Invoice"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  if (!settings) {
    return (
      <DashboardShell
        profile={profile!}
        subscription={subscription}
        title="Create Invoice"
        subtitle="Configure business settings first"
      >
        <div className="empty-state">
          <h2>Business Settings Required</h2>
          <p>Please configure your business settings before creating invoices.</p>
          <a className="btn btn-primary" href="/account/business/settings">Configure Business Settings</a>
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="Create Invoice"
      subtitle="Generate professional sales invoices"
    >
      {message && (
        <div className={`alert alert-${message.type}`} style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      <form onSubmit={handleSubmit} className="invoice-form">
        {/* Invoice Header */}
        <div className="form-section">
          <h3>Invoice Information</h3>
          <div className="form-row">
            <div className="form-group">
              <label>Invoice Date *</label>
              <input
                type="date"
                name="invoice_date"
                value={invoice.invoice_date}
                onChange={(e) => setInvoice({ ...invoice, invoice_date: e.target.value })}
                required
              />
            </div>
            <div className="form-group">
              <label>Due Date</label>
              <input
                type="date"
                name="due_date"
                value={invoice.due_date}
                onChange={(e) => setInvoice({ ...invoice, due_date: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>PO Reference</label>
              <input
                type="text"
                name="purchase_order_ref"
                value={invoice.purchase_order_ref}
                onChange={(e) => setInvoice({ ...invoice, purchase_order_ref: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Currency</label>
              <select
                name="currency"
                value={invoice.currency}
                onChange={(e) => handleCurrencyChange(e.target.value)}
              >
                <option value="PKR">PKR - Pakistani Rupee</option>
                <option value="USD">USD - US Dollar</option>
                <option value="AED">AED - UAE Dirham</option>
                <option value="SAR">SAR - Saudi Riyal</option>
                <option value="EUR">EUR - Euro</option>
                <option value="GBP">GBP - British Pound</option>
              </select>
            </div>
            {invoice.currency !== "PKR" && invoice.currency !== "USD" && (
              <div className="form-group">
                <label>Exchange Rate (to USD)</label>
                <input
                  type="number"
                  name="exchange_rate"
                  value={invoice.exchange_rate}
                  onChange={(e) => setInvoice({ ...invoice, exchange_rate: parseFloat(e.target.value) || 1 })}
                  step="0.000001"
                />
              </div>
            )}
            <div className="form-group">
              <label>Template</label>
              <select
                name="template_id"
                value={invoice.template_id}
                onChange={(e) => setInvoice({ ...invoice, template_id: e.target.value as any })}
              >
                <option value="standard">Standard A4</option>
                <option value="premium">Premium A4</option>
                <option value="thermal80">80mm Thermal</option>
                <option value="thermal58">58mm Thermal</option>
              </select>
            </div>
          </div>
        </div>

        {/* Customer Information */}
        <div className="form-section">
          <h3>Customer Information</h3>
          <div className="form-row">
            <div className="form-group" style={{ flex: 1 }}>
              <label>Select Customer</label>
              <select
                name="customer_id"
                value={invoice.customer_id}
                onChange={(e) => handleCustomerChange(e.target.value)}
              >
                <option value="">-- Select existing customer --</option>
                {customers.map(customer => (
                  <option key={customer.id} value={customer.id}>
                    {customer.customer_name} {customer.company_name ? `(${customer.company_name})` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>Customer Name *</label>
              <input
                type="text"
                name="customer_name"
                value={invoice.customer_name}
                onChange={(e) => setInvoice({ ...invoice, customer_name: e.target.value })}
                required
              />
            </div>
            <div className="form-group">
              <label>Company Name</label>
              <input
                type="text"
                name="customer_company_name"
                value={invoice.customer_company_name}
                onChange={(e) => setInvoice({ ...invoice, customer_company_name: e.target.value })}
              />
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>Address</label>
              <textarea
                name="customer_address"
                value={invoice.customer_address}
                onChange={(e) => setInvoice({ ...invoice, customer_address: e.target.value })}
                rows={2}
              />
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>Phone</label>
              <input
                type="tel"
                name="customer_phone"
                value={invoice.customer_phone}
                onChange={(e) => setInvoice({ ...invoice, customer_phone: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Email</label>
              <input
                type="email"
                name="customer_email"
                value={invoice.customer_email}
                onChange={(e) => setInvoice({ ...invoice, customer_email: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Reference</label>
              <input
                type="text"
                name="customer_reference"
                value={invoice.customer_reference}
                onChange={(e) => setInvoice({ ...invoice, customer_reference: e.target.value })}
              />
            </div>
          </div>
        </div>

        {/* Line Items */}
        <div className="form-section">
          <div className="section-header">
            <h3>Line Items</h3>
            <button type="button" className="btn btn-secondary btn-sm" onClick={addLine}>+ Add Line</button>
          </div>

          {invoice.lines.length === 0 && (
            <div className="empty-state" style={{ padding: 40, textAlign: "center" }}>
              <p>No line items added yet. Click "Add Line" to start.</p>
            </div>
          )}

          <div className="table-responsive">
            <table className="data-table invoice-lines-table">
              <thead>
                <tr>
                  <th style={{ width: "40px" }}>#</th>
                  <th>Product / Description</th>
                  <th style={{ width: "80px" }}>Qty</th>
                  <th style={{ width: "80px" }}>Unit</th>
                  <th style={{ width: "120px" }}>Unit Price</th>
                  <th style={{ width: "100px" }}>Discount</th>
                  <th style={{ width: "80px" }}>Tax %</th>
                  <th style={{ width: "120px" }}>Total</th>
                  <th style={{ width: "50px" }}></th>
                </tr>
              </thead>
              <tbody>
                {invoice.lines.map((line, index) => (
                  <tr key={line.id}>
                    <td>{index + 1}</td>
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <select
                          value={line.product_id || ""}
                          onChange={(e) => handleProductSelect(index, e.target.value)}
                          style={{ padding: 4, fontSize: 13 }}
                        >
                          <option value="">-- Select product or type manually --</option>
                          {products.map(product => (
                            <option key={product.id} value={product.id}>
                              {product.product_name} {product.sku ? `(${product.sku})` : ""}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={line.product_name}
                          onChange={(e) => updateLine(index, "product_name", e.target.value)}
                          placeholder="Product name"
                          style={{ padding: 4, fontSize: 13 }}
                        />
                        <input
                          type="text"
                          value={line.description || ""}
                          onChange={(e) => updateLine(index, "description", e.target.value)}
                          placeholder="Description"
                          style={{ padding: 4, fontSize: 12, color: "#666" }}
                        />
                      </div>
                    </td>
                    <td>
                      <input
                        type="number"
                        value={line.quantity || 1}
                        onChange={(e) => updateLine(index, "quantity", parseFloat(e.target.value) || 0)}
                        min="0"
                        step="0.001"
                        style={{ width: "100%", padding: 4 }}
                      />
                    </td>
                    <td>
                      <select
                        value={line.unit}
                        onChange={(e) => updateLine(index, "unit", e.target.value)}
                        style={{ width: "100%", padding: 4 }}
                      >
                        {UNITS.map(unit => (
                          <option key={unit} value={unit}>{unit}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        value={line.unit_price || 0}
                        onChange={(e) => updateLine(index, "unit_price", parseFloat(e.target.value) || 0)}
                        min="0"
                        step="0.01"
                        style={{ width: "100%", padding: 4 }}
                      />
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 4 }}>
                        <select
                          value={line.discount_type}
                          onChange={(e) => updateLine(index, "discount_type", e.target.value as any)}
                          style={{ width: "80px", padding: 4 }}
                        >
                          <option value="none">None</option>
                          <option value="percentage">%</option>
                          <option value="fixed">Fixed</option>
                        </select>
                        {line.discount_type === "percentage" && (
                          <input
                            type="number"
                            value={line.discount_percentage || 0}
                            onChange={(e) => updateLine(index, "discount_percentage", parseFloat(e.target.value) || 0)}
                            min="0"
                            max="100"
                            step="0.01"
                            style={{ width: "60px", padding: 4 }}
                            placeholder="%"
                          />
                        )}
                        {line.discount_type === "fixed" && (
                          <input
                            type="number"
                            value={line.discount_fixed || 0}
                            onChange={(e) => updateLine(index, "discount_fixed", parseFloat(e.target.value) || 0)}
                            min="0"
                            step="0.01"
                            style={{ width: "80px", padding: 4 }}
                          />
                        )}
                      </div>
                    </td>
                    <td>
                      <input
                        type="number"
                        value={line.tax_percentage || 0}
                        onChange={(e) => updateLine(index, "tax_percentage", parseFloat(e.target.value) || 0)}
                        min="0"
                        max="100"
                        step="0.01"
                        style={{ width: "100%", padding: 4 }}
                      />
                    </td>
                    <td style={{ fontWeight: 600 }}>
                      {formatMoney(line.line_total || 0, invoice.currency)}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => removeLine(index)}
                        style={{ padding: "4px 8px" }}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Totals */}
        <div className="form-section totals-section">
          <h3>Totals</h3>
          <div className="totals-grid">
            <div className="totals-left">
              <div className="form-row">
                <div className="form-group">
                  <label>Payment Terms</label>
                  <textarea
                    name="payment_terms"
                    value={invoice.payment_terms}
                    onChange={(e) => setInvoice({ ...invoice, payment_terms: e.target.value })}
                    rows={2}
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Invoice Discount</label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <select
                      value={invoice.discount_type}
                      onChange={(e) => setInvoice({ ...invoice, discount_type: e.target.value as any })}
                      style={{ width: "120px" }}
                    >
                      <option value="none">None</option>
                      <option value="percentage">Percentage %</option>
                      <option value="fixed">Fixed Amount</option>
                    </select>
                    {invoice.discount_type !== "none" && (
                      <input
                        type="number"
                        value={invoice.discount_value || 0}
                        onChange={(e) => setInvoice({ ...invoice, discount_value: parseFloat(e.target.value) || 0 })}
                        min="0"
                        step={invoice.discount_type === "percentage" ? "0.01" : "0.01"}
                        style={{ flex: 1 }}
                      />
                    )}
                  </div>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Delivery Charges</label>
                  <input
                    type="number"
                    name="delivery_charges"
                    value={invoice.delivery_charges || 0}
                    onChange={(e) => setInvoice({ ...invoice, delivery_charges: parseFloat(e.target.value) || 0 })}
                    min="0"
                    step="0.01"
                  />
                </div>
                <div className="form-group">
                  <label>Additional Charges</label>
                  <input
                    type="number"
                    name="additional_charges"
                    value={invoice.additional_charges || 0}
                    onChange={(e) => setInvoice({ ...invoice, additional_charges: parseFloat(e.target.value) || 0 })}
                    min="0"
                    step="0.01"
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Previous Balance</label>
                  <input
                    type="number"
                    name="previous_balance"
                    value={invoice.previous_balance || 0}
                    onChange={(e) => setInvoice({ ...invoice, previous_balance: parseFloat(e.target.value) || 0 })}
                    min="0"
                    step="0.01"
                  />
                </div>
              </div>
            </div>
            <div className="totals-right">
              <div className="totals-summary">
                <div className="total-row">
                  <span>Subtotal</span>
                  <span>{formatMoney(totals.subtotal, invoice.currency)}</span>
                </div>
                <div className="total-row discount">
                  <span>Discount ({invoice.discount_type === "percentage" ? invoice.discount_value + "%" : invoice.discount_type === "fixed" ? formatMoney(invoice.discount_value, invoice.currency) : "None"})</span>
                  <span>- {formatMoney(totals.total_discount, invoice.currency)}</span>
                </div>
                <div className="total-row">
                  <span>Tax</span>
                  <span>{formatMoney(totals.total_tax, invoice.currency)}</span>
                </div>
                <div className="total-row">
                  <span>Delivery</span>
                  <span>{formatMoney(totals.delivery_charges, invoice.currency)}</span>
                </div>
                <div className="total-row">
                  <span>Additional</span>
                  <span>{formatMoney(totals.additional_charges, invoice.currency)}</span>
                </div>
                <div className="total-row grand-total">
                  <span>Grand Total</span>
                  <span>{formatMoney(totals.grand_total, invoice.currency)}</span>
                </div>
                <div className="total-row previous-balance">
                  <span>Previous Balance</span>
                  <span>{formatMoney(invoice.previous_balance || 0, invoice.currency)}</span>
                </div>
                <div className="total-row remaining-balance">
                  <span>Total Due</span>
                  <span>{formatMoney(totals.remaining_balance, invoice.currency)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Payment Accounts Display */}
        {paymentAccounts.length > 0 && (
          <div className="form-section">
            <h3>Payment Methods (will appear on invoice)</h3>
            <div className="payment-methods-grid">
              {paymentAccounts.filter(acc => acc.currencies.includes(invoice.currency) || acc.currencies.length === 0).map(account => (
                <div key={account.id} className="payment-method-card">
                  <strong>{account.label}</strong> ({account.method})
                  <div className="text-muted" style={{ fontSize: 12 }}>
                    {account.method === "bank_transfer" && `${account.bank_name} - ${account.account_number}`}
                    {account.method === "easypaisa" && `${account.easypaisa_account_holder} - ${account.easypaisa_mobile_number}`}
                    {account.method === "tron" && `TRX: ${account.tron_wallet_address?.slice(0, 20)}...`}
                  </div>
                  {account.instructions && (
                    <div style={{ fontSize: 11, marginTop: 4, color: "#666" }}>
                      {account.instructions}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Notes */}
        <div className="form-section">
          <h3>Notes & Terms</h3>
          <div className="form-row">
            <div className="form-group">
              <label>Terms & Conditions</label>
              <textarea
                name="terms_conditions"
                value={invoice.terms_conditions}
                onChange={(e) => setInvoice({ ...invoice, terms_conditions: e.target.value })}
                rows={3}
                placeholder="Payment terms, return policy, etc."
              />
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>Internal Notes</label>
              <textarea
                name="notes"
                value={invoice.notes}
                onChange={(e) => setInvoice({ ...invoice, notes: e.target.value })}
                rows={2}
                placeholder="Internal notes (not shown on invoice)"
              />
            </div>
          </div>
        </div>

        {/* Confirmation Screen */}
        {createdInvoice && (
          <div className="confirmation-screen" style={{ marginTop: 24, padding: 24, background: "#f0fdf4", border: "1px solid #86efac", borderRadius: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
              <div style={{ width: 48, height: 48, borderRadius: "50%", background: "#22c55e", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: 24 }}>✓</div>
              <div>
                <h2 style={{ margin: 0, fontSize: 20, color: "#166534" }}>Invoice Created Successfully!</h2>
                <p style={{ margin: 4, color: "#166534" }}>Invoice <strong>{createdInvoice.invoice_number}</strong> for <strong>{formatMoney(createdInvoice.grand_total, createdInvoice.currency)}</strong> has been saved.</p>
              </div>
            </div>
            <div className="form-actions" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-primary btn-lg" onClick={handleViewInvoice}>
                View Invoice
              </button>
              <button type="button" className="btn btn-secondary btn-lg" onClick={() => router.push(`/account/business/invoices/${createdInvoice.id}/print`)}>
                🖨 Print / Save as PDF
              </button>
              <button type="button" className="btn btn-secondary btn-lg" onClick={async () => {
                const res = await fetch(`/api/business/invoices/${createdInvoice.id}/pdf?template=${invoice.template_id}`);
                if (res.ok) {
                  const blob = await res.blob();
                  const url = window.URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${createdInvoice.invoice_number}-${invoice.template_id}.pdf`;
                  document.body.appendChild(a);
                  a.click();
                  window.URL.revokeObjectURL(url);
                  document.body.removeChild(a);
                }
              }}>
                📄 Download PDF
              </button>
              <button type="button" className="btn btn-secondary btn-lg" onClick={async () => {
                const res = await fetch(`/api/business/invoices/${createdInvoice.id}/excel`);
                if (res.ok) {
                  const blob = await res.blob();
                  const url = window.URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${createdInvoice.invoice_number}.xlsx`;
                  document.body.appendChild(a);
                  a.click();
                  window.URL.revokeObjectURL(url);
                  document.body.removeChild(a);
                }
              }}>
                📊 Download Excel
              </button>
              <button type="button" className="btn btn-outline btn-lg" onClick={handleNewInvoice}>
                + New Invoice
              </button>
            </div>
          </div>
        )}

        {/* Actions */}
        {!createdInvoice && (
          <div className="form-actions">
            <button type="submit" className="btn btn-primary btn-lg" disabled={saving || invoice.lines.length === 0}>
              {saving ? "Creating..." : "Create Invoice"}
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={handleSaveAndPrint} disabled={saving || invoice.lines.length === 0}>
              Save & Print
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={handleSaveAndDownloadPDF} disabled={saving || invoice.lines.length === 0}>
              Save & Download PDF
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={handleSaveAndDownloadExcel} disabled={saving || invoice.lines.length === 0}>
              Save & Download Excel
            </button>
            <button type="button" className="btn btn-outline btn-lg" onClick={() => {
              if (confirm("Discard changes and start new invoice?")) {
                handleNewInvoice();
              }
            }}>
              New Invoice
            </button>
          </div>
        )}
      </form>
    </DashboardShell>
  );
}

export default function InvoiceGeneratorPage() {
  return (
    <SubscriptionGate title="Invoice Generator">
      <InvoiceGeneratorPageInner />
    </SubscriptionGate>
  );
}
