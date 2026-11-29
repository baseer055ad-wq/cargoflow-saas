import type { Metadata } from "next";
import Link from "next/link";

import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Profile, Subscription } from "@/lib/types";
import { daysRemaining, formatDate, formatMoney, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "Customers" };
export const dynamic = "force-dynamic";

export default async function AdminCustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; message?: string; error?: string }>;
}) {
  const params = await searchParams;
  const search = (params.q || "").trim();
  const { profile } = await requireAdmin();
  const admin = createAdminClient();

  let query = admin.from("profiles").select("*").order("created_at", { ascending: false }).limit(200);
  if (search) {
    const escaped = search.replace(/[%,]/g, "");
    query = query.or(`email.ilike.%${escaped}%,full_name.ilike.%${escaped}%,company_name.ilike.%${escaped}%`);
  }

  const { data } = await query;
  const customers = (data || []) as Profile[];

  const ids = customers.map((customer) => customer.id);
  const { data: subscriptionRows } = ids.length
    ? await admin
        .from("subscriptions")
        .select("*")
        .in("user_id", ids)
        .order("created_at", { ascending: false })
    : { data: [] as Subscription[] };

  const latestByUser = new Map<string, Subscription>();
  for (const subscription of (subscriptionRows || []) as Subscription[]) {
    if (!latestByUser.has(subscription.user_id)) latestByUser.set(subscription.user_id, subscription);
  }

  return (
    <DashboardShell
      profile={profile}
      title="Customers"
      subtitle="Accounts, access and manual subscription management"
    >
      {params.message ? <div className="alert success">{params.message}</div> : null}
      {params.error ? <div className="alert error">{params.error}</div> : null}

      <div className="dash-card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <form method="get" className="copy-line" style={{ flex: 1 }}>
            <input
              type="search"
              name="q"
              defaultValue={search}
              placeholder="Search name, company or email"
              style={{
                minHeight: 38,
                border: "1px solid #dbe6ec",
                borderRadius: 8,
                padding: "8px 11px",
                fontSize: 12,
                minWidth: 240,
              }}
            />
            <button className="btn btn-secondary btn-sm" type="submit">
              Search
            </button>
            {search ? (
              <Link className="btn btn-secondary btn-sm" href="/admin/customers">
                Clear
              </Link>
            ) : null}
          </form>
          <span className="badge active">{customers.length} accounts</span>
        </div>

        {customers.length === 0 ? (
          <div className="empty-state">
            <b>No customers found</b>
            Try a different search.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Country</th>
                  <th>Role</th>
                  <th>Plan</th>
                  <th>Access</th>
                  <th>Joined</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {customers.map((customer) => {
                  const latest = latestByUser.get(customer.id);
                  const active = latest?.status === "active" && new Date(latest.expires_at) > new Date();
                  return (
                    <tr key={customer.id}>
                      <td>
                        <b>{customer.company_name || customer.full_name || "—"}</b>
                        <small>{customer.email}</small>
                      </td>
                      <td>{customer.country_code}</td>
                      <td>
                        <StatusBadge status={customer.suspended ? "suspended" : customer.role === "customer" ? "active" : "approved"} />
                        <small>{customer.role}</small>
                      </td>
                      <td>{latest ? planLabel(latest.plan) : "—"}</td>
                      <td>
                        {active && latest ? (
                          <>
                            <span className="badge active">Active</span>
                            <small>{daysRemaining(latest.expires_at)} days · {formatDate(latest.expires_at)}</small>
                          </>
                        ) : latest ? (
                          <>
                            <StatusBadge status={latest.status} />
                            <small>{formatDate(latest.expires_at)}</small>
                          </>
                        ) : (
                          <span className="badge draft">No plan</span>
                        )}
                      </td>
                      <td>{formatDate(customer.created_at)}</td>
                      <td>
                        <Link className="btn btn-secondary btn-sm" href={`/admin/customers/${customer.id}`}>
                          Manage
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
