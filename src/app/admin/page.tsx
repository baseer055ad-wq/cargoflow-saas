import type { Metadata } from "next";
import Link from "next/link";

import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { DashboardStats, Payment } from "@/lib/types";
import { formatDate, formatMoney, formatNumber, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "Admin dashboard" };
export const dynamic = "force-dynamic";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { profile } = await requireAdmin();
  const admin = createAdminClient();

  const { data: statsData } = await admin.rpc("admin_dashboard_stats");
  const stats = (statsData || {}) as DashboardStats;

  const { data: pendingData } = await admin
    .from("payments")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(6);

  const pending = (pendingData || []) as Payment[];

  return (
    <DashboardShell
      profile={profile}
      title="Owner dashboard"
      subtitle="Payments, subscriptions and revenue at a glance"
      actions={
        <Link className="btn btn-primary btn-sm" href="/admin/payments?status=pending">
          Review payments
        </Link>
      }
    >
      {params.message ? <div className="alert success">{params.message}</div> : null}
      {params.error ? <div className="alert error">{params.error}</div> : null}

      <div className="stat-grid">
        <div className="stat-card">
          <div>
            <small>Pending payments</small>
            <strong>{formatNumber(stats.pending_payments || 0)}</strong>
            <em>Awaiting manual verification</em>
          </div>
          <span className="stat-ico warn">◷</span>
        </div>
        <div className="stat-card">
          <div>
            <small>Active subscriptions</small>
            <strong>{formatNumber(stats.active_subscriptions || 0)}</strong>
            <em>{formatNumber(stats.paying_customers || 0)} paying customers</em>
          </div>
          <span className="stat-ico">◈</span>
        </div>
        <div className="stat-card">
          <div>
            <small>Total customers</small>
            <strong>{formatNumber(stats.customers || 0)}</strong>
            <em>{formatNumber(stats.expired_subscriptions || 0)} expired</em>
          </div>
          <span className="stat-ico blue">♧</span>
        </div>
        <div className="stat-card">
          <div>
            <small>This month</small>
            <strong style={{ fontSize: 18 }}>
              {stats.month_revenue?.length
                ? stats.month_revenue.map((row) => formatMoney(row.total, row.currency)).join(" · ")
                : "—"}
            </strong>
            <em>Approved payments only</em>
          </div>
          <span className="stat-ico">⇄</span>
        </div>
      </div>

      <div className="two-col">
        <div className="stack">
          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Payments to verify</h2>
                <p>Oldest first. Confirm the funds in the receiving account before approving.</p>
              </div>
              <Link className="btn btn-secondary btn-sm" href="/admin/payments">
                All payments
              </Link>
            </div>
            {pending.length === 0 ? (
              <div className="empty-state">
                <b>No pending payments</b>
                New submissions will appear here and by email.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Submitted</th>
                      <th>Customer</th>
                      <th>Plan</th>
                      <th>Amount</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pending.map((payment) => (
                      <tr key={payment.id}>
                        <td>{formatDate(payment.created_at, true)}</td>
                        <td>
                          <b>{payment.sender_name || "Customer"}</b>
                          <small>{payment.transaction_id || "No reference"}</small>
                        </td>
                        <td>{planLabel(payment.plan)}</td>
                        <td className="num">{formatMoney(payment.amount, payment.currency)}</td>
                        <td>
                          <Link className="btn btn-primary btn-sm" href={`/admin/payments/${payment.id}`}>
                            Review
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Recent payments</h2>
                <p>Latest submissions across all customers.</p>
              </div>
            </div>
            {stats.recent_payments?.length ? (
              <div className="table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Plan</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.recent_payments.map((payment) => (
                      <tr key={payment.id}>
                        <td>
                          <b>{payment.company_name || payment.full_name || payment.email}</b>
                          <small>{payment.email}</small>
                        </td>
                        <td>{planLabel(payment.plan)}</td>
                        <td className="num">{formatMoney(payment.amount, payment.currency)}</td>
                        <td>
                          <StatusBadge status={payment.status} />
                        </td>
                        <td>{formatDate(payment.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state">No payments yet.</div>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Upcoming expirations</h2>
                <p>Next subscriptions to end.</p>
              </div>
            </div>
            {stats.upcoming_expirations?.length ? (
              <div className="timeline">
                {stats.upcoming_expirations.map((subscription) => (
                  <div className="timeline-item" key={subscription.id}>
                    <span className="timeline-dot"></span>
                    <div>
                      <b>{subscription.company_name || subscription.full_name || subscription.email}</b>
                      <small>
                        {planLabel(subscription.plan)} · {formatDate(subscription.expires_at)}
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state">No active subscriptions yet.</div>
            )}
          </div>

          <div className="dash-card">
            <h2>Revenue by currency</h2>
            {stats.revenue_by_currency?.length ? (
              <div className="table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Currency</th>
                      <th className="num">Total</th>
                      <th className="num">Payments</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.revenue_by_currency.map((row) => (
                      <tr key={row.currency}>
                        <td>{row.currency}</td>
                        <td className="num">{formatMoney(row.total, row.currency)}</td>
                        <td className="num">{formatNumber(row.payments)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state">No approved payments yet.</div>
            )}
          </div>

          <div className="dash-card">
            <h2>Quick actions</h2>
            <div className="stack">
              <Link className="btn btn-secondary btn-block" href="/admin/customers">
                Manage customers
              </Link>
              <Link className="btn btn-secondary btn-block" href="/admin/pricing">
                Edit country pricing
              </Link>
              <Link className="btn btn-secondary btn-block" href="/admin/accounts">
                Payment receiving accounts
              </Link>
              <Link className="btn btn-secondary btn-block" href="/admin/tron">
                TRON payment management
              </Link>
              <Link className="btn btn-secondary btn-block" href="/admin/audit">
                View audit log
              </Link>
            </div>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
