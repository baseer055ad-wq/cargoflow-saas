import type { Metadata } from "next";

import { updateAdminSettingsAction } from "@/app/actions/admin";
import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AuditLog } from "@/lib/types";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

interface EmailEvent {
  id: string;
  type: string;
  recipient: string | null;
  subject: string;
  status: string;
  error: string | null;
  created_at: string;
}

export default async function AdminSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { profile } = await requireAdmin();
  const admin = createAdminClient();

  const { data: setting } = await admin
    .from("app_settings")
    .select("value")
    .eq("key", "admin_notification_email")
    .maybeSingle();
  const currentEmail = (setting?.value as { email?: string } | null)?.email || process.env.ADMIN_EMAIL || "";

  const { data: emailData } = await admin
    .from("email_events")
    .select("id, type, recipient, subject, status, error, created_at")
    .order("created_at", { ascending: false })
    .limit(12);
  const emails = (emailData || []) as EmailEvent[];

  const emailConfigured = Boolean(process.env.RESEND_API_KEY);
  const fromAddress = process.env.EMAIL_FROM || "not configured";

  return (
    <DashboardShell profile={profile} title="Settings" subtitle="Notifications and email delivery">
      {params.message ? <div className="alert success">{params.message}</div> : null}
      {params.error ? <div className="alert error">{params.error}</div> : null}

      <div className="two-col">
        <div className="stack">
          <div className="dash-card">
            <h2>Admin notification email</h2>
            <p>New payment submissions and support requests are sent to this address.</p>
            <form action={updateAdminSettingsAction} className="form-grid one">
              <div className="form-field">
                <label htmlFor="adminEmail">Notification email</label>
                <input id="adminEmail" name="adminEmail" type="email" defaultValue={currentEmail} required />
              </div>
              <button className="btn btn-primary" type="submit">
                Save notification email
              </button>
            </form>
          </div>

          <div className="dash-card">
            <h2>Email delivery</h2>
            <div className="table-wrap">
              <table className="dash-table">
                <tbody>
                  <tr>
                    <td>Resend API key</td>
                    <td>
                      <span className={`badge ${emailConfigured ? "active" : "rejected"}`}>
                        {emailConfigured ? "Configured" : "Missing"}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td>From address</td>
                    <td>{fromAddress}</td>
                  </tr>
                  <tr>
                    <td>Supabase URL</td>
                    <td>{process.env.NEXT_PUBLIC_SUPABASE_URL ? "Configured" : "Missing"}</td>
                  </tr>
                  <tr>
                    <td>Service role</td>
                    <td>{process.env.SUPABASE_SERVICE_ROLE_KEY ? "Configured" : "Missing"}</td>
                  </tr>
                  <tr>
                    <td>Cron secret</td>
                    <td>{process.env.CRON_SECRET ? "Configured" : "Missing"}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="form-field help" style={{ marginTop: 10 }}>
              Secrets are set in Netlify environment variables, not in the database or browser.
            </p>
          </div>
        </div>

        <div className="dash-card">
          <div className="dash-card-head">
            <div>
              <h2>Recent emails</h2>
              <p>Delivery attempts logged by the platform.</p>
            </div>
          </div>
          {emails.length === 0 ? (
            <div className="empty-state">
              <b>No email events yet</b>
              Emails are logged after the first registration or payment.
            </div>
          ) : (
            <div className="timeline">
              {emails.map((email) => (
                <div className="timeline-item" key={email.id}>
                  <span className="timeline-dot"></span>
                  <div>
                    <b>{email.subject}</b>
                    <small>
                      {formatDate(email.created_at, true)} · {email.recipient || "no recipient"} · {email.type}
                    </small>
                    <StatusBadge status={email.status} />
                    {email.error ? <small style={{ color: "#b34c47" }}>{email.error}</small> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </DashboardShell>
  );
}
