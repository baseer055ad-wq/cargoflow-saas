import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  extendSubscriptionAction,
  grantSubscriptionAction,
  setCustomerSuspendedAction,
  setSubscriptionStatusAction,
  verifyBillingCountryAction,
} from "@/app/actions/admin";
import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Payment, Profile, Subscription } from "@/lib/types";
import { daysRemaining, formatDate, formatMoney, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "Customer" };
export const dynamic = "force-dynamic";

export default async function AdminCustomerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string; error?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const { profile: adminProfile } = await requireAdmin();
  const admin = createAdminClient();

  const { data: customerData } = await admin.from("profiles").select("*").eq("id", id).maybeSingle();
  if (!customerData) notFound();
  const customer = customerData as Profile;

  const { data: subscriptionRows } = await admin
    .from("subscriptions")
    .select("*")
    .eq("user_id", id)
    .order("created_at", { ascending: false });
  const subscriptions = (subscriptionRows || []) as Subscription[];
  const latest = subscriptions[0] || null;
  const active = latest?.status === "active" && new Date(latest.expires_at) > new Date();

  const { data: paymentRows } = await admin
    .from("payments")
    .select("*")
    .eq("user_id", id)
    .order("created_at", { ascending: false })
    .limit(10);
  const payments = (paymentRows || []) as Payment[];

  const { data: workspace } = await admin.from("workspaces").select("updated_at, data").eq("user_id", id).maybeSingle();

  return (
    <DashboardShell
      profile={adminProfile}
      title={customer.company_name || customer.full_name || "Customer"}
      subtitle={customer.email}
      actions={
        <Link className="btn btn-secondary btn-sm" href="/admin/customers">
          Back to customers
        </Link>
      }
    >
      {query.message ? <div className="alert success">{query.message}</div> : null}
      {query.error ? <div className="alert error">{query.error}</div> : null}

      <div className="stat-grid">
        <div className="stat-card">
          <div>
            <small>Access</small>
            <strong style={{ fontSize: 18 }}>{active ? "Active" : latest ? latest.status : "No plan"}</strong>
            <em>{active && latest ? `${daysRemaining(latest.expires_at)} days left` : "Premium locked"}</em>
          </div>
          <span className="stat-ico">◈</span>
        </div>
        <div className="stat-card">
          <div>
            <small>Role</small>
            <strong style={{ fontSize: 18 }}>{customer.role}</strong>
            <em>{customer.suspended ? "Account suspended" : "Account active"}</em>
          </div>
          <span className="stat-ico blue">♧</span>
        </div>
        <div className="stat-card">
          <div>
            <small>Payments</small>
            <strong>{payments.length}</strong>
            <em>{payments.filter((payment) => payment.status === "approved").length} approved</em>
          </div>
          <span className="stat-ico warn">▣</span>
        </div>
        <div className="stat-card">
          <div>
            <small>Workspace</small>
            <strong style={{ fontSize: 17 }}>{workspace ? "Cloud data" : "Empty"}</strong>
            <em>{workspace ? `Updated ${formatDate(workspace.updated_at, true)}` : "No saved data yet"}</em>
          </div>
          <span className="stat-ico">▤</span>
        </div>
      </div>

      <div className="two-col">
        <div className="stack">
          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Account details</h2>
                <p>Customer profile and billing region.</p>
              </div>
              <StatusBadge status={customer.suspended ? "suspended" : "active"} />
            </div>
            <div className="table-wrap">
              <table className="dash-table">
                <tbody>
                  <tr>
                    <td>Email</td>
                    <td>{customer.email}</td>
                  </tr>
                  <tr>
                    <td>Phone</td>
                    <td>{customer.phone || "—"}</td>
                  </tr>
                  <tr>
                    <td>Billing address</td>
                    <td>{customer.billing_address || "—"}</td>
                  </tr>
                  <tr>
                    <td>Country</td>
                    <td>
                      {customer.country_code} {customer.billing_country_verified ? "· verified" : "· not verified"}
                    </td>
                  </tr>
                  <tr>
                    <td>Joined</td>
                    <td>{formatDate(customer.created_at, true)}</td>
                  </tr>
                  <tr>
                    <td>User ID</td>
                    <td>
                      <code style={{ fontSize: 10 }}>{customer.id}</code>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="form-actions">
              <form action={setCustomerSuspendedAction}>
                <input type="hidden" name="userId" value={customer.id} />
                <input type="hidden" name="suspended" value={customer.suspended ? "false" : "true"} />
                <button className={`btn ${customer.suspended ? "btn-success" : "btn-danger"}`} type="submit">
                  {customer.suspended ? "Reactivate account" : "Suspend account"}
                </button>
              </form>
            </div>
          </div>

          <div className="dash-card">
            <h2>Billing country</h2>
            <p>Override the detected country only after checking the customer&apos;s documents or payment evidence.</p>
            <form action={verifyBillingCountryAction} className="form-grid">
              <input type="hidden" name="userId" value={customer.id} />
              <div className="form-field">
                <label htmlFor="countryCode">ISO country code</label>
                <input id="countryCode" name="countryCode" type="text" maxLength={2} defaultValue={customer.country_code} required />
              </div>
              <div className="form-field">
                <label>Mark verified</label>
                <label className="checkbox-row">
                  <input type="checkbox" name="verified" value="true" defaultChecked={customer.billing_country_verified} />
                  Billing country confirmed
                </label>
              </div>
              <div className="form-field span2">
                <button className="btn btn-secondary" type="submit">
                  Save billing country
                </button>
              </div>
            </form>
          </div>

          <div className="dash-card">
            <h2>Subscription history</h2>
            {subscriptions.length === 0 ? (
              <div className="empty-state">No subscriptions yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Plan</th>
                      <th>Status</th>
                      <th>Period</th>
                      <th>Amount</th>
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subscriptions.map((subscription) => (
                      <tr key={subscription.id}>
                        <td>{planLabel(subscription.plan)}</td>
                        <td>
                          <StatusBadge status={subscription.status} />
                        </td>
                        <td>
                          {formatDate(subscription.starts_at)} → {formatDate(subscription.expires_at)}
                        </td>
                        <td className="num">{formatMoney(subscription.price_amount, subscription.currency)}</td>
                        <td>{subscription.source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="dash-card">
            <h2>Recent payments</h2>
            {payments.length === 0 ? (
              <div className="empty-state">No payments yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Plan</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((payment) => (
                      <tr key={payment.id}>
                        <td>{formatDate(payment.created_at)}</td>
                        <td>{planLabel(payment.plan)}</td>
                        <td className="num">{formatMoney(payment.amount, payment.currency)}</td>
                        <td>
                          <StatusBadge status={payment.status} />
                        </td>
                        <td>
                          <Link className="btn btn-secondary btn-sm" href={`/admin/payments/${payment.id}`}>
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="dash-card">
            <h2>Grant access</h2>
            <p>Creates a complimentary subscription. If an active plan exists, the new period is added after it.</p>
            <form action={grantSubscriptionAction} className="form-grid one">
              <input type="hidden" name="userId" value={customer.id} />
              <div className="form-field">
                <label htmlFor="grant-plan">Plan</label>
                <select id="grant-plan" name="plan" defaultValue="yearly">
                  <option value="monthly">Monthly (30 days)</option>
                  <option value="yearly">Yearly (1 year)</option>
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="grant-note">Note</label>
                <input id="grant-note" name="note" type="text" placeholder="Complimentary access reason" />
              </div>
              <button className="btn btn-primary" type="submit">
                Grant access
              </button>
            </form>
          </div>

          <div className="dash-card">
            <h2>Extend subscription</h2>
            <p>Adds days to the latest active or suspended subscription.</p>
            <form action={extendSubscriptionAction} className="form-grid one">
              <input type="hidden" name="userId" value={customer.id} />
              <div className="form-field">
                <label htmlFor="extend-days">Days to add</label>
                <input id="extend-days" name="days" type="number" min={1} max={3650} defaultValue={7} required />
              </div>
              <div className="form-field">
                <label htmlFor="extend-note">Note</label>
                <input id="extend-note" name="note" type="text" placeholder="Reason for extension" />
              </div>
              <button className="btn btn-secondary" type="submit">
                Extend
              </button>
            </form>
          </div>

          <div className="dash-card">
            <h2>Change status</h2>
            <p>Suspend or revoke access without deleting the account.</p>
            <form action={setSubscriptionStatusAction} className="form-grid one">
              <input type="hidden" name="userId" value={customer.id} />
              <div className="form-field">
                <label htmlFor="status">Status</label>
                <select id="status" name="status" defaultValue="suspended">
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                  <option value="revoked">Revoked</option>
                  <option value="expired">Expired</option>
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="status-note">Note</label>
                <input id="status-note" name="note" type="text" placeholder="Reason" />
              </div>
              <button className="btn btn-danger" type="submit">
                Update subscription
              </button>
            </form>
          </div>

          <div className="dash-card">
            <h2>Latest access</h2>
            {latest ? (
              <>
                <p>
                  {planLabel(latest.plan)} · {latest.status}
                  <br />
                  Expires {formatDate(latest.expires_at)}
                </p>
                <StatusBadge status={latest.status} />
              </>
            ) : (
              <p style={{ marginBottom: 0 }}>No subscription on record.</p>
            )}
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
