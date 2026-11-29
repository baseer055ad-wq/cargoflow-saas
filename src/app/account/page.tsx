import type { Metadata } from "next";
import Link from "next/link";

import { updateProfileAction } from "@/app/actions/auth";
import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { getActiveSubscription, getLatestSubscription, isAdminRole, requireUser } from "@/lib/auth";
import type { Payment } from "@/lib/types";
import { daysRemaining, formatDate, formatMoney, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "My account" };
export const dynamic = "force-dynamic";

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string }>;
}) {
  const params = await searchParams;
  const { user, profile, supabase } = await requireUser("/account");
  const active = await getActiveSubscription(supabase, user.id);
  const latest = active || (await getLatestSubscription(supabase, user.id));
  const isAdmin = isAdminRole(profile.role);

  const { data: payments } = await supabase
    .from("payments")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(5);

  const recentPayments = (payments || []) as Payment[];

  return (
    <DashboardShell
      profile={profile}
      subscription={latest}
      title={`Assalam o Alaikum${profile.full_name ? `, ${profile.full_name.split(" ")[0]}` : ""}`}
      subtitle={profile.company_name || "Your private CargoFlow workspace"}
      actions={
        <Link className="btn btn-primary btn-sm" href="/workspace">
          Open workspace
        </Link>
      }
    >
      {params.error ? <div className="alert error">{params.error}</div> : null}
      {params.message === "profile-saved" ? <div className="alert success">Your profile details were saved.</div> : null}
      {params.message === "password-updated" ? (
        <div className="alert success">Your password was updated. Use the new password next time you sign in.</div>
      ) : null}
      {profile.suspended ? (
        <div className="alert error">
          Your account is suspended. Contact support to resolve this before using the workspace.
        </div>
      ) : null}

      <div className="stat-grid">
        <div className="stat-card">
          <div>
            <small>Access status</small>
            <strong style={{ fontSize: 19 }}>{isAdmin ? "Owner" : active ? "Active" : latest ? "Locked" : "No plan"}</strong>
            <em>{isAdmin ? "Full access, no expiry" : active ? `${daysRemaining(active.expires_at)} days left` : "Choose a plan to unlock"}</em>
          </div>
          <span className="stat-ico">◈</span>
        </div>
        <div className="stat-card">
          <div>
            <small>Plan</small>
            <strong style={{ fontSize: 17 }}>{latest ? planLabel(latest.plan) : "—"}</strong>
            <em>{latest ? formatDate(latest.expires_at) : "No subscription yet"}</em>
          </div>
          <span className="stat-ico blue">◫</span>
        </div>
        <div className="stat-card">
          <div>
            <small>Payments</small>
            <strong>{recentPayments.length}</strong>
            <em>
              {recentPayments.filter((payment) => payment.status === "pending").length} awaiting verification
            </em>
          </div>
          <span className="stat-ico warn">▣</span>
        </div>
        <div className="stat-card">
          <div>
            <small>Region</small>
            <strong style={{ fontSize: 17 }}>{profile.country_code}</strong>
            <em>Fixed regional pricing</em>
          </div>
          <span className="stat-ico">⇄</span>
        </div>
      </div>

      <div className="two-col">
        <div className="stack">
          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Subscription</h2>
                <p>Manual renewal. No automatic card charges.</p>
              </div>
              {latest ? <StatusBadge status={latest.status} /> : null}
            </div>
            {active ? (
              <>
                <div className="timeline">
                  <div className="timeline-item">
                    <span className="timeline-dot"></span>
                    <div>
                      <b>{planLabel(active.plan)} is active</b>
                      <small>
                        Started {formatDate(active.starts_at)} · expires {formatDate(active.expires_at)}
                      </small>
                    </div>
                  </div>
                  <div className="timeline-item">
                    <span className="timeline-dot"></span>
                    <div>
                      <b>{daysRemaining(active.expires_at)} days remaining</b>
                      <small>Renew before expiry and the new period is added to your remaining days.</small>
                    </div>
                  </div>
                </div>
                <div className="form-actions">
                  <Link className="btn btn-secondary" href="/subscribe">
                    Renew or change plan
                  </Link>
                  <Link className="btn btn-primary" href="/workspace">
                    Open workspace
                  </Link>
                </div>
              </>
            ) : (
              <>
                <p>
                  {latest
                    ? `Your last ${planLabel(latest.plan)} subscription ended on ${formatDate(latest.expires_at)}. Your documents are preserved, but premium tools are locked.`
                    : "You do not have a subscription yet. Choose a monthly or yearly plan to unlock the workspace."}
                </p>
                <div className="form-actions">
                  <Link className="btn btn-primary" href="/subscribe">
                    Choose a plan
                  </Link>
                  {recentPayments.some((payment) => payment.status === "pending") ? (
                    <Link className="btn btn-secondary" href="/account/payments">
                      Check payment status
                    </Link>
                  ) : null}
                </div>
              </>
            )}
          </div>

          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Recent payments</h2>
                <p>Your latest submissions and their verification status.</p>
              </div>
              <Link className="btn btn-secondary btn-sm" href="/account/payments">
                View all
              </Link>
            </div>
            {recentPayments.length === 0 ? (
              <div className="empty-state">
                <b>No payments yet</b>
                Your payment history will appear here after you choose a plan.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Plan</th>
                      <th>Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentPayments.map((payment) => (
                      <tr key={payment.id}>
                        <td>{formatDate(payment.created_at)}</td>
                        <td>{planLabel(payment.plan)}</td>
                        <td className="num">{formatMoney(payment.amount, payment.currency)}</td>
                        <td>
                          <StatusBadge status={payment.status} />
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
            <div className="dash-card-head">
              <div>
                <h2>Business profile</h2>
                <p>Used on your documents and payment records.</p>
              </div>
            </div>
            <form className="form-grid one" action={updateProfileAction}>
              <div className="form-field">
                <label htmlFor="fullName">Full name</label>
                <input id="fullName" name="fullName" type="text" defaultValue={profile.full_name || ""} required />
              </div>
              <div className="form-field">
                <label htmlFor="companyName">Company name</label>
                <input id="companyName" name="companyName" type="text" defaultValue={profile.company_name || ""} required />
              </div>
              <div className="form-field">
                <label htmlFor="phone">Phone / WhatsApp</label>
                <input id="phone" name="phone" type="tel" defaultValue={profile.phone || ""} required />
              </div>
              <div className="form-field">
                <label htmlFor="billingAddress">Business address</label>
                <textarea id="billingAddress" name="billingAddress" rows={3} defaultValue={profile.billing_address || ""} />
              </div>
              <div className="form-field">
                <label>Email</label>
                <input type="email" value={profile.email} readOnly disabled />
                <span className="help">Contact support to change the email on your account.</span>
              </div>
              <SubmitButton pendingText="Saving…" className="btn btn-primary">
                Save profile
              </SubmitButton>
            </form>
          </div>

          <div className="dash-card">
            <h2>Privacy</h2>
            <p>
              Your shipments, parties, products and documents are stored in your private cloud workspace. Other
              customers cannot read them. Only authorised administrators can access account records for payment
              verification and support.
            </p>
            <p style={{ marginBottom: 0 }}>
              Export a JSON backup from the workspace at any time from <b>Settings &amp; backup</b>.
            </p>
          </div>

          {isAdmin ? (
            <div className="dash-card">
              <h2>Owner tools</h2>
              <p>Manage payments, customers, pricing and security.</p>
              <Link className="btn btn-secondary btn-block" href="/admin">
                Open admin dashboard
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </DashboardShell>
  );
}
