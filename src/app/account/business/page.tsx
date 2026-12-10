"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import type { BusinessSettings, BusinessDashboardStats } from "@/lib/types";

export default function BusinessPage() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [stats, setStats] = useState<BusinessDashboardStats | null>(null);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [loading, setLoading] = useState(true);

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

      // Get business settings
      const { data: settingsData } = await supabase
        .from("business_settings")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();

      if (settingsData) {
        setSettings(settingsData as any);
      }

      // Get dashboard stats
      const { data: statsData } = await supabase
        .from("business_dashboard_stats")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();

      if (statsData) {
        setStats(statsData as any);
      } else {
        // Fetch from API
        const response = await fetch("/api/business/dashboard");
        const result = await response.json();
        if (result.data) {
          setStats(result.data);
        }
      }

      setLoading(false);
    }

    loadData();
  }, []);

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Business & Retail"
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
        title="Business & Retail"
        subtitle="Configure your business to get started"
      >
        <div className="empty-state">
          <h2>Welcome to Business & Retail</h2>
          <p>Set up your business profile to start creating professional invoices, managing customers, and tracking payments.</p>
          <Link className="btn btn-primary" href="/account/business/settings">
            Configure Business Settings
          </Link>
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="Business & Retail"
      subtitle={`Welcome back, ${settings.business_name}`}
    >
      <div className="business-dashboard">
        {/* Stats Cards */}
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon">▧</div>
            <div className="stat-content">
              <span className="stat-value">{stats?.total_invoices || 0}</span>
              <span className="stat-label">Total Invoices</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon">☐</div>
            <div className="stat-content">
              <span className="stat-value">{stats?.paid_invoices || 0}</span>
              <span className="stat-label">Paid Invoices</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon">⎘</div>
            <div className="stat-content">
              <span className="stat-value">{stats?.unpaid_invoices || 0}</span>
              <span className="stat-label">Unpaid Invoices</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon">▥</div>
            <div className="stat-content">
              <span className="stat-value">{stats?.overdue_invoices || 0}</span>
              <span className="stat-label">Overdue Invoices</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon">¤</div>
            <div className="stat-content">
              <span className="stat-value">{stats?.monthly_sales || 0}</span>
              <span className="stat-label">Monthly Sales</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon">¤</div>
            <div className="stat-content">
              <span className="stat-value">{stats?.total_outstanding || 0}</span>
              <span className="stat-label">Outstanding Balance</span>
            </div>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="section">
          <h3>Quick Actions</h3>
          <div className="quick-actions">
            <Link className="action-card" href="/account/business/invoice-generator">
              <span className="action-icon">▧</span>
              <span className="action-label">Create Invoice</span>
            </Link>
            <Link className="action-card" href="/account/business/customers">
              <span className="action-icon">☐</span>
              <span className="action-label">Add Customer</span>
            </Link>
            <Link className="action-card" href="/account/business/products">
              <span className="action-icon">⊞</span>
              <span className="action-label">Add Product</span>
            </Link>
            <Link className="action-card" href="/account/business/invoices">
              <span className="action-icon">⇅</span>
              <span className="action-label">View Invoices</span>
            </Link>
            <Link className="action-card" href="/account/business/receipts">
              <span className="action-icon">☐</span>
              <span className="action-label">Record Payment</span>
            </Link>
            <Link className="action-card" href="/account/business/reports">
              <span className="action-icon">☷</span>
              <span className="action-label">Generate Report</span>
            </Link>
          </div>
        </div>

        {/* Recent Activity */}
        <div className="section">
          <div className="section-header">
            <h3>Recent Invoices</h3>
            <Link href="/account/business/invoices">View All</Link>
          </div>
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {stats?.recent_transactions?.slice(0, 5).map((tx) => (
                  tx.type === "invoice" && (
                    <tr key={tx.id}>
                      <td>INV-{tx.id.slice(-5)}</td>
                      <td>{new Date(tx.date).toLocaleDateString()}</td>
                      <td>{tx.customer}</td>
                      <td>{tx.amount.toLocaleString()}</td>
                      <td>
                        <span className={`status-badge ${tx.status}`}>{tx.status}</span>
                      </td>
                      <td>
                        <Link href={`/account/business/invoices/${tx.id}`} className="btn btn-sm">View</Link>
                      </td>
                    </tr>
                  )
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Top Customers */}
        {stats?.customer_sales && stats.customer_sales.length > 0 && (
          <div className="section">
            <h3>Top Customers</h3>
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Invoices</th>
                    <th>Total Sales</th>
                    <th>Outstanding</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.customer_sales.slice(0, 5).map((customer) => (
                    <tr key={customer.customer_name}>
                      <td>{customer.customer_name}</td>
                      <td>{customer.total_invoices}</td>
                      <td>{customer.total_amount.toLocaleString()}</td>
                      <td className={customer.outstanding > 0 ? "text-danger" : ""}>
                        {customer.outstanding.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}