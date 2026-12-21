"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import { formatMoney } from "@/lib/utils";
import { getPaymentMethodLabel } from "@/lib/business/payment-methods";

interface SalesStats {
  today: { revenue: number; invoices: number; payments: number };
  week: { revenue: number; invoices: number; payments: number };
  month: { revenue: number; invoices: number; payments: number };
  year: { revenue: number; invoices: number; payments: number };
}

interface TopProduct {
  product_name: string;
  total_quantity: number;
  total_revenue: number;
  invoice_count: number;
}

interface TopCustomer {
  customer_name: string;
  total_revenue: number;
  invoice_count: number;
  outstanding_balance: number;
}

interface PaymentMethodStats {
  payment_method: string;
  total_amount: number;
  count: number;
}

function BusinessDashboardPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<SalesStats>({
    today: { revenue: 0, invoices: 0, payments: 0 },
    week: { revenue: 0, invoices: 0, payments: 0 },
    month: { revenue: 0, invoices: 0, payments: 0 },
    year: { revenue: 0, invoices: 0, payments: 0 },
  });
  const [topProducts, setTopProducts] = useState<TopProduct[]>([]);
  const [topCustomers, setTopCustomers] = useState<TopCustomer[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodStats[]>([]);
  const [recentInvoices, setRecentInvoices] = useState<any[]>([]);
  const [outstandingCustomers, setOutstandingCustomers] = useState<any[]>([]);
  const [currency, setCurrency] = useState("PKR");
  const [chartData, setChartData] = useState<{ labels: string[]; data: number[] }>({ labels: [], data: [] });
  const [chartPeriod, setChartPeriod] = useState<"7d" | "30d" | "90d" | "1y">("30d");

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

      // Load all dashboard data in parallel
      await Promise.all([
        loadSalesStats(),
        loadTopProducts(),
        loadTopCustomers(),
        loadPaymentMethods(),
        loadRecentInvoices(),
        loadOutstandingCustomers(),
        loadChartData(),
      ]);

      setLoading(false);
    }

    loadData();
  }, [chartPeriod]);

  const loadSalesStats = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const yearStart = new Date(now.getFullYear(), 0, 1);

    const periods = [
      { key: "today", start: todayStart },
      { key: "week", start: weekStart },
      { key: "month", start: monthStart },
      { key: "year", start: yearStart },
    ];

    const results: any = {};

    for (const period of periods) {
      // Invoices revenue
      const { data: invoices } = await supabase
        .from("sales_invoices")
        .select("grand_total, amount_paid, payment_status")
        .eq("user_id", user.id)
        .eq("is_archived", false)
        .gte("invoice_date", period.start.toISOString().split("T")[0]);

      // Verified payments received in this period
      const { data: payments } = await supabase
        .from("invoice_payments")
        .select("amount")
        .eq("user_id", user.id)
        .eq("status", "verified")
        .gte("payment_date", period.start.toISOString().split("T")[0]);

      const revenue = invoices?.reduce((sum: number, inv: { grand_total: number }) => sum + inv.grand_total, 0) || 0;
      const paymentsReceived = payments?.reduce((sum: number, p: { amount: number }) => sum + p.amount, 0) || 0;

      results[period.key] = {
        revenue,
        invoices: invoices?.length || 0,
        payments: paymentsReceived,
      };
    }

    setStats(results);
  };

  const loadTopProducts = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data } = await supabase
      .from("sales_invoice_lines")
      .select(`
        product_name,
        quantity,
        line_total,
        sales_invoices!inner(user_id, is_archived)
      `)
      .eq("sales_invoices.user_id", user.id)
      .eq("sales_invoices.is_archived", false);

    if (data) {
      const productMap = new Map<string, TopProduct>();
      data.forEach((line: any) => {
        const key = line.product_name;
        if (!productMap.has(key)) {
          productMap.set(key, { product_name: key, total_quantity: 0, total_revenue: 0, invoice_count: 0 });
        }
        const product = productMap.get(key)!;
        product.total_quantity += line.quantity;
        product.total_revenue += line.line_total;
        product.invoice_count += 1;
      });

      const sorted = Array.from(productMap.values())
        .sort((a, b) => b.total_revenue - a.total_revenue)
        .slice(0, 10);
      
      setTopProducts(sorted);
    }
  };

  const loadTopCustomers = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // Get customers with outstanding balances
    const { data: customers } = await supabase
      .from("business_customers")
      .select("customer_name, outstanding_balance, total_invoices")
      .eq("user_id", user.id)
      .gt("outstanding_balance", 0)
      .order("outstanding_balance", { ascending: false })
      .limit(10);

    if (customers) {
      // Get revenue for each customer
      const customerNames = customers.map((c: { customer_name: string }) => c.customer_name);
      const { data: invoices } = await supabase
        .from("sales_invoices")
        .select("customer_name, grand_total")
        .eq("user_id", user.id)
        .eq("is_archived", false)
        .in("customer_name", customerNames);

      const revenueMap = new Map<string, number>();
      invoices?.forEach((inv: { customer_name: string; grand_total: number }) => {
        revenueMap.set(inv.customer_name, (revenueMap.get(inv.customer_name) || 0) + inv.grand_total);
      });

      const enriched = customers.map((c: { customer_name: string; total_invoices: number }) => ({
        ...c,
        total_revenue: revenueMap.get(c.customer_name) || 0,
        invoice_count: c.total_invoices,
      }));

      setTopCustomers(enriched);
    }
  };

  const loadPaymentMethods = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data } = await supabase
      .from("invoice_payments")
      .select("payment_method, amount")
      .eq("user_id", user.id)
      .eq("status", "verified");

    if (data) {
      const methodMap = new Map<string, PaymentMethodStats>();
      data.forEach((p: { payment_method: string; amount: number }) => {
        const key = p.payment_method;
        if (!methodMap.has(key)) {
          methodMap.set(key, { payment_method: key, total_amount: 0, count: 0 });
        }
        const method = methodMap.get(key)!;
        method.total_amount += p.amount;
        method.count += 1;
      });

      setPaymentMethods(Array.from(methodMap.values()).sort((a, b) => b.total_amount - a.total_amount));
    }
  };

  const loadRecentInvoices = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data } = await supabase
      .from("sales_invoices")
      .select("id, invoice_number, invoice_date, customer_name, grand_total, amount_paid, remaining_balance, payment_status, currency")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(10);

    if (data) {
      // Map to expected field names for formatMoney compatibility
      setRecentInvoices(data.map((inv: any) => ({
        ...inv,
        total_amount: inv.grand_total,
        paid_amount: inv.amount_paid,
        outstanding_amount: inv.remaining_balance,
        status: inv.payment_status,
      })));
    }
  };

  const loadOutstandingCustomers = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data } = await supabase
      .from("business_customers")
      .select("customer_name, company_name, outstanding_balance, phone, email")
      .eq("user_id", user.id)
      .gt("outstanding_balance", 0)
      .order("outstanding_balance", { ascending: false })
      .limit(10);

    if (data) {
      setOutstandingCustomers(data);
    }
  };

  const loadChartData = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const now = new Date();
    let daysBack = 30;
    if (chartPeriod === "7d") daysBack = 7;
    else if (chartPeriod === "90d") daysBack = 90;
    else if (chartPeriod === "1y") daysBack = 365;

    const startDate = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);

    const { data } = await supabase
      .from("sales_invoices")
      .select("invoice_date, grand_total")
      .eq("user_id", user.id)
      .eq("is_archived", false)
      .gte("invoice_date", startDate.toISOString().split("T")[0])
      .order("invoice_date", { ascending: true });

    if (data) {
      // Group by date
      const dailyMap = new Map<string, number>();
      data.forEach((inv: { invoice_date: string; grand_total: number }) => {
        const date = inv.invoice_date;
        dailyMap.set(date, (dailyMap.get(date) || 0) + inv.grand_total);
      });

      // Fill missing dates with 0
      const labels: string[] = [];
      const values: number[] = [];
      const current = new Date(startDate);
      while (current <= now) {
        const dateStr = current.toISOString().split("T")[0];
        labels.push(current.toLocaleDateString("en-US", { month: "short", day: "numeric" }));
        values.push(dailyMap.get(dateStr) || 0);
        current.setDate(current.getDate() + 1);
      }

      // If too many points, aggregate by week
      if (labels.length > 30) {
        const weeklyMap = new Map<string, number>();
        data.forEach((inv: { invoice_date: string; grand_total: number }) => {
          const date = new Date(inv.invoice_date);
          const weekStart = new Date(date);
          weekStart.setDate(date.getDate() - date.getDay());
          const weekKey = weekStart.toISOString().split("T")[0];
          weeklyMap.set(weekKey, (weeklyMap.get(weekKey) || 0) + inv.grand_total);
        });

        const weeklyLabels: string[] = [];
        const weeklyValues: number[] = [];
        const weekCurrent = new Date(startDate);
        weekCurrent.setDate(weekCurrent.getDate() - weekCurrent.getDay());
        while (weekCurrent <= now) {
          const weekKey = weekCurrent.toISOString().split("T")[0];
          weeklyLabels.push(weekCurrent.toLocaleDateString("en-US", { month: "short", day: "numeric" }));
          weeklyValues.push(weeklyMap.get(weekKey) || 0);
          weekCurrent.setDate(weekCurrent.getDate() + 7);
        }
        setChartData({ labels: weeklyLabels, data: weeklyValues });
      } else {
        setChartData({ labels, data: values });
      }
    }
  };

  const renderChart = () => {
    const { labels, data } = chartData;
    if (labels.length === 0) return <div style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)" }}>No data available</div>;

    const maxValue = Math.max(...data);
    const minValue = Math.min(...data);
    const range = maxValue - minValue || 1;

    // Compute SVG paths outside JSX to avoid template literal issues
    const areaPath = [
      "M 0 280",
      ...data.map((value, i) => {
        const x = (i / (data.length - 1)) * 100;
        const y = 280 - ((value - minValue) / range) * 240;
        return `L ${x}% ${y}`;
      }),
      "L 100% 280 Z",
    ].join(" ");

    const linePath = data.map((value, i) => {
      const x = (i / (data.length - 1)) * 100;
      const y = 280 - ((value - minValue) / range) * 240;
      return `${i === 0 ? "M" : "L"} ${x}% ${y}`;
    }).join(" ");

    return (
      <div className="chart-container" style={{ height: 280, position: "relative" }}>
        <svg viewBox="0 0 100% 100%" style={{ width: "100%", height: "100%" }}>
          {/* Grid lines */}
          <defs>
            <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.3" />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
            </linearGradient>
          </defs>
          
          {/* Area */}
          <path
            d={areaPath}
            fill="url(#chartGradient)"
          />
          {/* Line */}
          <path
            d={linePath}
            stroke="var(--primary)"
            strokeWidth="2"
            fill="none"
          />
          {/* Points */}
          {data.map((value, i) => (
            <circle
              key={i}
              cx={`${(i / (data.length - 1)) * 100}%`}
              cy={`${280 - ((value - minValue) / range) * 240}`}
              r="4"
              fill="var(--primary)"
            />
          ))}
        </svg>
        {/* X-axis labels */}
        <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 8, fontSize: 11, color: "var(--text-muted)" }}>
          {labels.map((label, i) => (
            <span key={i} style={{ width: `${100 / (labels.length - 1)}%`, textAlign: i === 0 ? "left" : i === labels.length - 1 ? "right" : "center" }}>
              {i % Math.ceil(labels.length / 6) === 0 ? label : ""}
            </span>
          ))}
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Sales Dashboard"
        subtitle="Loading..."
      >
        <div className="loading">Loading dashboard...</div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="Sales Dashboard"
      subtitle="Overview of your business performance"
    >
      {/* Key Metrics */}
      <div className="stats-grid cols-4 mb">
        <div className="stat-card">
          <div className="stat-label">Today's Revenue</div>
          <div className="stat-value">{formatMoney(stats.today.revenue, currency)}</div>
          <div className="stat-change text-muted">{stats.today.invoices} invoices</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">This Week</div>
          <div className="stat-value">{formatMoney(stats.week.revenue, currency)}</div>
          <div className="stat-change text-muted">{stats.week.invoices} invoices</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">This Month</div>
          <div className="stat-value">{formatMoney(stats.month.revenue, currency)}</div>
          <div className="stat-change text-muted">{stats.month.invoices} invoices</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">This Year</div>
          <div className="stat-value">{formatMoney(stats.year.revenue, currency)}</div>
          <div className="stat-change text-muted">{stats.year.invoices} invoices</div>
        </div>
      </div>

      {/* Chart */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3>Revenue Trend</h3>
          <div style={{ display: "flex", gap: 8 }}>
            {["7d", "30d", "90d", "1y"].map(period => (
              <button
                key={period}
                className={`btn btn-sm ${chartPeriod === period ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setChartPeriod(period as any)}
              >
                {period}
              </button>
            ))}
          </div>
        </div>
        <div className="card-body">
          {renderChart()}
        </div>
      </div>

      {/* Top Products, Top Customers, Payment Methods */}
      <div className="stats-grid cols-3 mb">
        {/* Top Products */}
        <div className="card">
          <div className="card-header"><h3>Top Products by Revenue</h3></div>
          <div className="card-body" style={{ padding: 0 }}>
            {topProducts.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>No data</div>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {topProducts.map((product, i) => (
                  <li key={product.product_name} style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        #{i + 1} {product.product_name}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {product.total_quantity} units • {product.invoice_count} invoices
                      </div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontWeight: 600 }}>{formatMoney(product.total_revenue, currency)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Top Customers */}
        <div className="card">
          <div className="card-header"><h3>Top Customers</h3></div>
          <div className="card-body" style={{ padding: 0 }}>
            {topCustomers.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>No data</div>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {topCustomers.map((customer, i) => (
                  <li key={customer.customer_name} style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        #{i + 1} {customer.customer_name}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {customer.invoice_count} invoices • Outstanding: {formatMoney(customer.outstanding_balance, currency)}
                      </div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontWeight: 600 }}>{formatMoney(customer.total_revenue, currency)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Payment Methods */}
        <div className="card">
          <div className="card-header"><h3>Payment Methods</h3></div>
          <div className="card-body" style={{ padding: 0 }}>
            {paymentMethods.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>No payments yet</div>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {paymentMethods.map(method => (
                  <li key={method.payment_method} style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>
                        {getPaymentMethodLabel(method.payment_method)}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{method.count} transactions</div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontWeight: 600 }}>{formatMoney(method.total_amount, currency)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Recent Invoices & Outstanding Customers */}
      <div className="grid-2">
        {/* Recent Invoices */}
        <div className="card">
          <div className="card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3>Recent Invoices</h3>
            <a href="/account/business/invoices" className="btn btn-sm btn-secondary">View All</a>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {recentInvoices.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>No invoices yet</div>
            ) : (
              <div className="table-responsive">
                <table className="data-table" style={{ fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Date</th>
                      <th>Customer</th>
                      <th style={{ textAlign: "right" }}>Amount</th>
                      <th style={{ textAlign: "right" }}>Outstanding</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentInvoices.map(invoice => (
                      <tr key={invoice.id} style={{ cursor: "pointer" }} onClick={() => window.location.href = `/account/business/invoices/${invoice.id}`}>
                        <td><strong>{invoice.invoice_number}</strong></td>
                        <td>{new Date(invoice.invoice_date).toLocaleDateString()}</td>
                        <td>{invoice.customer_name}</td>
                        <td style={{ textAlign: "right" }}>{formatMoney(invoice.total_amount, invoice.currency)}</td>
                        <td style={{ textAlign: "right" }} className={invoice.outstanding_amount > 0 ? "text-danger" : "text-success"}>
                          {formatMoney(invoice.outstanding_amount, invoice.currency)}
                        </td>
                        <td>
                          <span className={`status-badge ${invoice.status}`}>
                            {invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Outstanding Customers */}
        <div className="card">
          <div className="card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3>Outstanding Balances</h3>
            <a href="/account/business/payments" className="btn btn-sm btn-secondary">Track Payments</a>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {outstandingCustomers.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>All caught up! 🎉</div>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {outstandingCustomers.map(customer => (
                  <li key={customer.customer_name} style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{customer.customer_name}</div>
                      {customer.company_name && (
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{customer.company_name}</div>
                      )}
                      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {customer.phone || ""} {customer.email || ""}
                      </div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div className="text-danger" style={{ fontWeight: 700, fontSize: 16 }}>
                        {formatMoney(customer.outstanding_balance, currency)}
                      </div>
                      <button className="btn btn-sm btn-primary" style={{ marginTop: 8 }} onClick={() => window.location.href = `/account/business/payments`}>
                        Collect
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}

export default function BusinessDashboardPage() {
  return (
    <SubscriptionGate title="Sales Dashboard">
      <BusinessDashboardPageInner />
    </SubscriptionGate>
  );
}
