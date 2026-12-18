"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import { formatMoney } from "@/lib/utils";
import { getPaymentMethodLabel } from "@/lib/business/payment-methods";

function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface SalesReport {
  period: string;
  revenue: number;
  invoices: number;
  avg_invoice: number;
  paid: number;
  outstanding: number;
}

interface ProductSalesReport {
  product_name: string;
  sku: string;
  unit: string;
  quantity_sold: number;
  revenue: number;
  avg_price: number;
}

interface CustomerSalesReport {
  customer_name: string;
  company_name: string;
  invoices: number;
  revenue: number;
  paid: number;
  outstanding: number;
  last_invoice: string;
}

interface PaymentReport {
  payment_method: string;
  count: number;
  total_amount: number;
}

function ReportsPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [currency, setCurrency] = useState("PKR");
  
  // Report state
  const [salesReports, setSalesReports] = useState<SalesReport[]>([]);
  const [productReports, setProductReports] = useState<ProductSalesReport[]>([]);
  const [customerReports, setCustomerReports] = useState<CustomerSalesReport[]>([]);
  const [paymentReports, setPaymentReports] = useState<PaymentReport[]>([]);
  
  // Filters
  const [dateRange, setDateRange] = useState({ from: "", to: "" });
  const [reportType, setReportType] = useState<"sales" | "products" | "customers" | "payments">("sales");
  const [groupBy, setGroupBy] = useState<"day" | "week" | "month" | "year">("month");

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

      // Get business settings for currency
      const { data: settings } = await supabase
        .from("business_settings")
        .select("default_currency")
        .eq("user_id", user.id)
        .maybeSingle();

      if (settings?.default_currency) {
        setCurrency(settings.default_currency);
      }

      // Set default date range (last 30 days)
      const today = new Date();
      const thirtyDaysAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
      const range = {
        from: localDateStr(thirtyDaysAgo),
        to: localDateStr(today),
      };
      setDateRange(range);

      await loadReports(range);
      setLoading(false);
    }

    loadData();
  }, []);

  const loadReports = async (range?: { from: string; to: string }) => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { from, to } = range ?? dateRange;
    if (!from || !to) return;

    // Load all reports in parallel
    await Promise.all([
      loadSalesReport({ from, to }),
      loadProductReport({ from, to }),
      loadCustomerReport({ from, to }),
      loadPaymentReport({ from, to }),
    ]);
  };

  const loadSalesReport = async ({ from, to }: { from: string; to: string }) => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // Get non-archived invoices in date range (real column names)
    const { data: invoices } = await supabase
      .from("sales_invoices")
      .select("invoice_date, grand_total, amount_paid, remaining_balance, payment_status")
      .eq("user_id", user.id)
      .eq("is_archived", false)
      .gte("invoice_date", from)
      .lte("invoice_date", to)
      .order("invoice_date", { ascending: true });

    if (invoices) {
      // Group by period
      const grouped = new Map<string, SalesReport>();
      invoices.forEach((inv: { invoice_date: string; grand_total: number; amount_paid: number; remaining_balance: number }) => {
        const date = new Date(inv.invoice_date);
        let key = "";
        if (groupBy === "day") key = inv.invoice_date;
        else if (groupBy === "week") {
          const weekStart = new Date(date);
          weekStart.setDate(date.getDate() - date.getDay());
          key = localDateStr(weekStart);
        } else if (groupBy === "month") key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
        else if (groupBy === "year") key = `${date.getUTCFullYear()}`;

        if (!grouped.has(key)) {
          grouped.set(key, { period: key, revenue: 0, invoices: 0, avg_invoice: 0, paid: 0, outstanding: 0 });
        }
        const g = grouped.get(key)!;
        g.revenue += inv.grand_total || 0;
        g.invoices += 1;
        g.paid += inv.amount_paid || 0;
        g.outstanding += inv.remaining_balance || 0;
      });

      const reports = Array.from(grouped.values()).map(r => ({
        ...r,
        avg_invoice: r.invoices > 0 ? r.revenue / r.invoices : 0,
      })).sort((a, b) => a.period.localeCompare(b.period));

      setSalesReports(reports);
    }
  };

  const loadProductReport = async ({ from, to }: { from: string; to: string }) => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data } = await supabase
      .from("sales_invoice_lines")
      .select(`
        product_name,
        sku,
        unit,
        quantity,
        unit_price,
        line_total,
        sales_invoices!inner(user_id, invoice_date, is_archived)
      `)
      .eq("sales_invoices.user_id", user.id)
      .eq("sales_invoices.is_archived", false)
      .gte("sales_invoices.invoice_date", from)
      .lte("sales_invoices.invoice_date", to);

    if (data) {
      const productMap = new Map<string, ProductSalesReport>();
      data.forEach((line: any) => {
        const key = line.product_name;
        if (!productMap.has(key)) {
          productMap.set(key, {
            product_name: key,
            sku: line.sku || "",
            unit: line.unit,
            quantity_sold: 0,
            revenue: 0,
            avg_price: 0
          });
        }
        const p = productMap.get(key)!;
        p.quantity_sold += line.quantity;
        p.revenue += line.line_total;
      });

      const reports = Array.from(productMap.values())
        .map(p => ({ ...p, avg_price: p.quantity_sold > 0 ? p.revenue / p.quantity_sold : 0 }))
        .sort((a, b) => b.revenue - a.revenue);

      setProductReports(reports);
    }
  };

  const loadCustomerReport = async ({ from, to }: { from: string; to: string }) => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: invoices } = await supabase
      .from("sales_invoices")
      .select("customer_name, customer_company_name, invoice_date, grand_total, amount_paid, remaining_balance")
      .eq("user_id", user.id)
      .eq("is_archived", false)
      .gte("invoice_date", from)
      .lte("invoice_date", to)
      .order("invoice_date", { ascending: false });

    if (invoices) {
      const customerMap = new Map<string, CustomerSalesReport>();
      invoices.forEach((inv: {
        customer_name: string;
        customer_company_name: string | null;
        invoice_date: string;
        grand_total: number;
        amount_paid: number;
        remaining_balance: number;
      }) => {
        const key = inv.customer_name;
        if (!customerMap.has(key)) {
          customerMap.set(key, {
            customer_name: key,
            company_name: inv.customer_company_name || "",
            invoices: 0,
            revenue: 0,
            paid: 0,
            outstanding: 0,
            last_invoice: inv.invoice_date
          });
        }
        const c = customerMap.get(key)!;
        c.invoices += 1;
        c.revenue += inv.grand_total || 0;
        c.paid += inv.amount_paid || 0;
        c.outstanding += inv.remaining_balance || 0;
        if (new Date(inv.invoice_date) > new Date(c.last_invoice)) {
          c.last_invoice = inv.invoice_date;
        }
      });

      const reports = Array.from(customerMap.values())
        .sort((a, b) => b.revenue - a.revenue);

      setCustomerReports(reports);
    }
  };

  const loadPaymentReport = async ({ from, to }: { from: string; to: string }) => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // Only verified payments count as collected; date filter uses payment_date.
    const { data } = await supabase
      .from("invoice_payments")
      .select("payment_method, amount, payment_date")
      .eq("user_id", user.id)
      .eq("status", "verified")
      .gte("payment_date", from)
      .lte("payment_date", to);

    if (data) {
      const methodMap = new Map<string, PaymentReport>();
      data.forEach((p: { payment_method: string; amount: number }) => {
        const key = p.payment_method;
        if (!methodMap.has(key)) {
          methodMap.set(key, { payment_method: key, count: 0, total_amount: 0 });
        }
        const m = methodMap.get(key)!;
        m.count += 1;
        m.total_amount += p.amount || 0;
      });

      setPaymentReports(Array.from(methodMap.values()).sort((a, b) => b.total_amount - a.total_amount));
    }
  };

  const handleDateChange = (field: "from" | "to", value: string) => {
    setDateRange(prev => ({ ...prev, [field]: value }));
  };

  const handleGenerate = async () => {
    await loadReports();
  };

  const exportToCSV = (data: any[], filename: string) => {
    if (data.length === 0) return;
    
    const headers = Object.keys(data[0]);
    const csv = [
      headers.join(","),
      ...data.map(row => 
        headers.map(h => {
          const val = row[h];
          if (typeof val === "string" && val.includes(",")) return `"${val}"`;
          return val;
        }).join(",")
      )
    ].join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${filename}.csv`;
    link.click();
  };

  const printReport = () => {
    window.print();
  };

  const handleExportExcel = async () => {
    try {
      const response = await fetch("/api/business/reports/excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType,
          dateFrom: dateRange.from,
          dateTo: dateRange.to,
          groupBy,
          currency,
        }),
      });
      
      if (!response.ok) throw new Error("Failed to generate Excel");
      
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `business-report-${reportType}-${dateRange.from}-to-${dateRange.to}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      alert(error.message || "Failed to export Excel");
    }
  };

  const renderCurrentReport = () => {
    switch (reportType) {
      case "sales":
        return (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th style={{ textAlign: "right" }}>Revenue</th>
                  <th style={{ textAlign: "right" }}>Invoices</th>
                  <th style={{ textAlign: "right" }}>Avg Invoice</th>
                  <th style={{ textAlign: "right" }}>Paid</th>
                  <th style={{ textAlign: "right" }}>Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {salesReports.map(r => (
                  <tr key={r.period}>
                    <td>{r.period}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(r.revenue, currency)}</td>
                    <td style={{ textAlign: "right" }}>{r.invoices}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(r.avg_invoice, currency)}</td>
                    <td style={{ textAlign: "right" }} className="text-success">{formatMoney(r.paid, currency)}</td>
                    <td style={{ textAlign: "right" }} className={r.outstanding > 0 ? "text-danger" : "text-success"}>
                      {formatMoney(r.outstanding, currency)}
                    </td>
                  </tr>
                ))}
                <tr style={{ fontWeight: "bold", background: "var(--surface)" }}>
                  <td>Total</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(salesReports.reduce((s, r) => s + r.revenue, 0), currency)}</td>
                  <td style={{ textAlign: "right" }}>{salesReports.reduce((s, r) => s + r.invoices, 0)}</td>
                  <td></td>
                  <td style={{ textAlign: "right" }} className="text-success">{formatMoney(salesReports.reduce((s, r) => s + r.paid, 0), currency)}</td>
                  <td style={{ textAlign: "right" }} className="text-danger">{formatMoney(salesReports.reduce((s, r) => s + r.outstanding, 0), currency)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        );
      
      case "products":
        return (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU</th>
                  <th style={{ textAlign: "center" }}>Unit</th>
                  <th style={{ textAlign: "right" }}>Qty Sold</th>
                  <th style={{ textAlign: "right" }}>Revenue</th>
                  <th style={{ textAlign: "right" }}>Avg Price</th>
                </tr>
              </thead>
              <tbody>
                {productReports.map(p => (
                  <tr key={p.product_name}>
                    <td>
                      <strong>{p.product_name}</strong>
                    </td>
                    <td>{p.sku || "-"}</td>
                    <td style={{ textAlign: "center" }}>{p.unit}</td>
                    <td style={{ textAlign: "right" }}>{p.quantity_sold}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(p.revenue, currency)}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(p.avg_price, currency)}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: "bold", background: "var(--surface)" }}>
                  <td>Total</td>
                  <td></td>
                  <td></td>
                  <td style={{ textAlign: "right" }}>{productReports.reduce((s, p) => s + p.quantity_sold, 0)}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(productReports.reduce((s, p) => s + p.revenue, 0), currency)}</td>
                  <td></td>
                </tr>
              </tbody>
            </table>
          </div>
        );

      case "customers":
        return (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Company</th>
                  <th style={{ textAlign: "right" }}>Invoices</th>
                  <th style={{ textAlign: "right" }}>Revenue</th>
                  <th style={{ textAlign: "right" }}>Paid</th>
                  <th style={{ textAlign: "right" }}>Outstanding</th>
                  <th>Last Invoice</th>
                </tr>
              </thead>
              <tbody>
                {customerReports.map(c => (
                  <tr key={c.customer_name}>
                    <td><strong>{c.customer_name}</strong></td>
                    <td>{c.company_name || "-"}</td>
                    <td style={{ textAlign: "right" }}>{c.invoices}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(c.revenue, currency)}</td>
                    <td style={{ textAlign: "right" }} className="text-success">{formatMoney(c.paid, currency)}</td>
                    <td style={{ textAlign: "right" }} className={c.outstanding > 0 ? "text-danger" : "text-success"}>
                      {formatMoney(c.outstanding, currency)}
                    </td>
                    <td>{new Date(c.last_invoice).toLocaleDateString()}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: "bold", background: "var(--surface)" }}>
                  <td>Total</td>
                  <td></td>
                  <td style={{ textAlign: "right" }}>{customerReports.reduce((s, c) => s + c.invoices, 0)}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(customerReports.reduce((s, c) => s + c.revenue, 0), currency)}</td>
                  <td style={{ textAlign: "right" }} className="text-success">{formatMoney(customerReports.reduce((s, c) => s + c.paid, 0), currency)}</td>
                  <td style={{ textAlign: "right" }} className="text-danger">{formatMoney(customerReports.reduce((s, c) => s + c.outstanding, 0), currency)}</td>
                  <td></td>
                </tr>
              </tbody>
            </table>
          </div>
        );

      case "payments":
        return (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Payment Method</th>
                  <th style={{ textAlign: "right" }}>Transactions</th>
                  <th style={{ textAlign: "right" }}>Total Amount</th>
                </tr>
              </thead>
              <tbody>
                {paymentReports.map(p => (
                  <tr key={p.payment_method}>
                    <td>
                      <span className="badge">
                        {getPaymentMethodLabel(p.payment_method)}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>{p.count}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(p.total_amount, currency)}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: "bold", background: "var(--surface)" }}>
                  <td>Total</td>
                  <td style={{ textAlign: "right" }}>{paymentReports.reduce((s, p) => s + p.count, 0)}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(paymentReports.reduce((s, p) => s + p.total_amount, 0), currency)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        );

      default:
        return null;
    }
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Business Reports"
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
      title="Business Reports"
      subtitle="Generate and export business reports"
      actions={
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-secondary" onClick={printReport}>Print</button>
          <button className="btn btn-primary" onClick={() => exportToCSV(
            reportType === "sales" ? salesReports : 
            reportType === "products" ? productReports :
            reportType === "customers" ? customerReports : paymentReports,
            `business-report-${reportType}-${dateRange.from}-to-${dateRange.to}`
          )}>Export CSV</button>
          <button className="btn btn-secondary" onClick={handleExportExcel}>Export Excel</button>
        </div>
      }
    >
      {/* Filters */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-body" style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-end" }}>
          <div className="form-group" style={{ flex: 1, minWidth: 200 }}>
            <label>Report Type</label>
            <select value={reportType} onChange={(e) => setReportType(e.target.value as any)} className="form-input">
              <option value="sales">Sales Summary</option>
              <option value="products">Product Sales</option>
              <option value="customers">Customer Sales</option>
              <option value="payments">Payment Methods</option>
            </select>
          </div>
          <div className="form-group" style={{ flex: 1, minWidth: 150 }}>
            <label>Group By</label>
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as any)} className="form-input">
              <option value="day">Daily</option>
              <option value="week">Weekly</option>
              <option value="month">Monthly</option>
              <option value="year">Yearly</option>
            </select>
          </div>
          <div className="form-group" style={{ flex: 1, minWidth: 150 }}>
            <label>From Date</label>
            <input type="date" value={dateRange.from} onChange={(e) => handleDateChange("from", e.target.value)} className="form-input" />
          </div>
          <div className="form-group" style={{ flex: 1, minWidth: 150 }}>
            <label>To Date</label>
            <input type="date" value={dateRange.to} onChange={(e) => handleDateChange("to", e.target.value)} className="form-input" />
          </div>
          <button className="btn btn-primary" onClick={handleGenerate} style={{ height: "fit-content" }}>Generate</button>
        </div>
      </div>

      {/* Report Content */}
      <div className="card">
        <div className="card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3>{reportType.charAt(0).toUpperCase() + reportType.slice(1)} Report</h3>
          <div className="text-muted" style={{ fontSize: 14 }}>
            {dateRange.from} to {dateRange.to} • {groupBy.charAt(0).toUpperCase() + groupBy.slice(1)}
          </div>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          {renderCurrentReport()}
        </div>
      </div>

      {/* Summary Cards for Sales Report */}
      {reportType === "sales" && salesReports.length > 0 && (
        <div className="stats-grid cols-4 mt">
          <div className="stat-card">
            <div className="stat-label">Total Revenue</div>
            <div className="stat-value">{formatMoney(salesReports.reduce((s, r) => s + r.revenue, 0), currency)}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Total Invoices</div>
            <div className="stat-value">{salesReports.reduce((s, r) => s + r.invoices, 0)}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Total Collected</div>
            <div className="stat-value text-success">{formatMoney(salesReports.reduce((s, r) => s + r.paid, 0), currency)}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Outstanding</div>
            <div className="stat-value text-danger">{formatMoney(salesReports.reduce((s, r) => s + r.outstanding, 0), currency)}</div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}

export default function ReportsPage() {
  return (
    <SubscriptionGate title="Business Reports">
      <ReportsPageInner />
    </SubscriptionGate>
  );
}
