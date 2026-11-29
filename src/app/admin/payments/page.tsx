import type { Metadata } from "next";
import Link from "next/link";

import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Payment, Profile } from "@/lib/types";
import { formatDate, formatMoney, paymentMethodLabel, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "Payment approvals" };
export const dynamic = "force-dynamic";

const FILTERS = [
  { value: "pending", label: "Pending" },
  { value: "info_requested", label: "Info requested" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
];

export default async function AdminPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; message?: string; error?: string }>;
}) {
  const params = await searchParams;
  const status = FILTERS.some((filter) => filter.value === params.status) ? params.status! : "pending";
  const { profile } = await requireAdmin();
  const admin = createAdminClient();

  let query = admin.from("payments").select("*").order("created_at", { ascending: false }).limit(100);
  if (status !== "all") query = query.eq("status", status);

  const { data } = await query;
  const payments = (data || []) as Payment[];

  const userIds = [...new Set(payments.map((payment) => payment.user_id))];
  const { data: profileRows } = userIds.length
    ? await admin.from("profiles").select("id, full_name, company_name, email, phone").in("id", userIds)
    : { data: [] as Array<Pick<Profile, "id" | "full_name" | "company_name" | "email" | "phone">> };
  const profiles = new Map((profileRows || []).map((row) => [row.id, row]));

  return (
    <DashboardShell
      profile={profile}
      title="Payment approvals"
      subtitle="Verify money received, then approve or request more information"
    >
      {params.message ? <div className="alert success">{params.message}</div> : null}
      {params.error ? <div className="alert error">{params.error}</div> : null}

      <div className="dash-card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div className="dash-nav" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {FILTERS.map((filter) => (
              <Link
                key={filter.value}
                href={`/admin/payments?status=${filter.value}`}
                className={`btn btn-sm ${status === filter.value ? "btn-primary" : "btn-secondary"}`}
              >
                {filter.label}
              </Link>
            ))}
          </div>
          <span className="badge pending">{payments.length} shown</span>
        </div>

        {payments.length === 0 ? (
          <div className="empty-state">
            <b>No payments in this view</b>
            Try another status filter.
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
                  <th>Method</th>
                  <th>Transaction</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => {
                  const customer = profiles.get(payment.user_id);
                  return (
                  <tr key={payment.id}>
                    <td>
                      {formatDate(payment.created_at, true)}
                      <small>#{payment.id.slice(0, 8).toUpperCase()}</small>
                    </td>
                    <td>
                      <b>{customer?.company_name || customer?.full_name || payment.sender_name || "Customer"}</b>
                      <small>{customer?.email || "—"}</small>
                    </td>
                    <td>{planLabel(payment.plan)}</td>
                    <td className="num">{formatMoney(payment.amount, payment.currency)}</td>
                    <td>{paymentMethodLabel(payment.payment_method)}</td>
                    <td>{payment.transaction_id || "—"}</td>
                    <td>
                      <StatusBadge status={payment.status} />
                    </td>
                    <td>
                      <Link className="btn btn-secondary btn-sm" href={`/admin/payments/${payment.id}`}>
                        Open
                      </Link>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
