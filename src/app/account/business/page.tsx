"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import { formatMoney } from "@/lib/utils";
import type { BusinessSettings, BusinessDashboardStats } from "@/lib/types";

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function FileTextIcon() {
  return (
    <svg {...iconProps}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8M8 17h5" />
    </svg>
  );
}

function CheckCircleIcon() {
  return (
    <svg {...iconProps}>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <path d="m9 11 3 3L22 4" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </svg>
  );
}

function AlertTriangleIcon() {
  return (
    <svg {...iconProps}>
      <path d="m10.29 3.86-8.53 14.14A2 2 0 0 0 3.46 21h17.08a2 2 0 0 0 1.7-2.86L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <path d="M12 9v4M12 17h.01" />
    </svg>
  );
}

function TrendingUpIcon() {
  return (
    <svg {...iconProps}>
      <path d="m22 7-8.5 8.5-5-5L2 17" />
      <path d="M16 7h6v6" />
    </svg>
  );
}

function WalletIcon() {
  return (
    <svg {...iconProps}>
      <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5" />
      <path d="M16 13h.01" />
    </svg>
  );
}

function FilePlusIcon() {
  return (
    <svg {...iconProps}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M12 12v6M9 15h6" />
    </svg>
  );
}

function UserPlusIcon() {
  return (
    <svg {...iconProps}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6M22 11h-6" />
    </svg>
  );
}

function PackagePlusIcon() {
  return (
    <svg {...iconProps}>
      <path d="M16.5 9.4 7.55 4.24" />
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <path d="M3.27 6.96 12 12.01l8.73-5.05" />
      <path d="M12 22.08V12" />
      <path d="M20.5 15.5h-6M17.5 12.5v6" />
    </svg>
  );
}

function FilesIcon() {
  return (
    <svg {...iconProps}>
      <path d="M15 2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z" />
      <path d="M17 6h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-2" />
    </svg>
  );
}

function ReceiptIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z" />
      <path d="M8 7h8M8 11h8M8 15h5" />
    </svg>
  );
}

function BarChartIcon() {
  return (
    <svg {...iconProps}>
      <path d="M12 20V10M18 20V4M6 20v-4" />
    </svg>
  );
}

function BusinessPageInner() {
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
            <div className="stat-icon"><FileTextIcon /></div>
            <div className="stat-content">
              <span className="stat-value">{stats?.total_invoices || 0}</span>
              <span className="stat-label">Total Invoices</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon"><CheckCircleIcon /></div>
            <div className="stat-content">
              <span className="stat-value">{stats?.paid_invoices || 0}</span>
              <span className="stat-label">Paid Invoices</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon warn"><ClockIcon /></div>
            <div className="stat-content">
              <span className="stat-value">{stats?.unpaid_invoices || 0}</span>
              <span className="stat-label">Unpaid Invoices</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon red"><AlertTriangleIcon /></div>
            <div className="stat-content">
              <span className="stat-value">{stats?.overdue_invoices || 0}</span>
              <span className="stat-label">Overdue Invoices</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon blue"><TrendingUpIcon /></div>
            <div className="stat-content">
              <span className="stat-value">{formatMoney(stats?.monthly_sales || 0, "PKR")}</span>
              <span className="stat-label">Monthly Sales</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon"><WalletIcon /></div>
            <div className="stat-content">
              <span className="stat-value">{formatMoney(stats?.total_outstanding || 0, "PKR")}</span>
              <span className="stat-label">Outstanding Balance</span>
            </div>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="section">
          <h3>Quick Actions</h3>
          <div className="quick-actions">
            <Link className="action-card" href="/account/business/invoice-generator">
              <span className="action-icon"><FilePlusIcon /></span>
              <span className="action-label">Create Invoice</span>
            </Link>
            <Link className="action-card" href="/account/business/customers">
              <span className="action-icon"><UserPlusIcon /></span>
              <span className="action-label">Add Customer</span>
            </Link>
            <Link className="action-card" href="/account/business/products">
              <span className="action-icon"><PackagePlusIcon /></span>
              <span className="action-label">Add Product</span>
            </Link>
            <Link className="action-card" href="/account/business/invoices">
              <span className="action-icon"><FilesIcon /></span>
              <span className="action-label">View Invoices</span>
            </Link>
            <Link className="action-card" href="/account/business/receipts">
              <span className="action-icon"><ReceiptIcon /></span>
              <span className="action-label">Record Payment</span>
            </Link>
            <Link className="action-card" href="/account/business/reports">
              <span className="action-icon"><BarChartIcon /></span>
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
                      <td>{tx.invoice_number || `INV-${tx.id.slice(-5)}`}</td>
                      <td>{new Date(tx.date).toLocaleDateString()}</td>
                      <td>{tx.customer}</td>
                      <td>{formatMoney(tx.amount, tx.currency || "PKR")}</td>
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
                      <td>{formatMoney(customer.total_amount, "PKR")}</td>
                      <td className={customer.outstanding > 0 ? "text-danger" : ""}>
                        {formatMoney(customer.outstanding, "PKR")}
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

export default function BusinessPage() {
  return (
    <SubscriptionGate title="Business & Retail">
      <BusinessPageInner />
    </SubscriptionGate>
  );
}