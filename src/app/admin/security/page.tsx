import type { Metadata } from "next";
import Link from "next/link";

import { DashboardShell } from "@/components/DashboardShell";
import { MfaEnroll } from "@/components/MfaEnroll";
import { StatusBadge } from "@/components/StatusBadge";
import { requireAdminRole } from "@/lib/auth";

export const metadata: Metadata = { title: "Security & 2FA" };
export const dynamic = "force-dynamic";

export default async function AdminSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ enroll?: string }>;
}) {
  const params = await searchParams;
  const { profile, supabase } = await requireAdminRole();

  const [{ data: factors }, { data: level }] = await Promise.all([
    supabase.auth.mfa.listFactors(),
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
  ]);

  const verified = (factors?.totp || []).filter((factor) => factor.status === "verified");
  const unverified = (factors?.totp || []).filter((factor) => factor.status !== "verified");

  return (
    <DashboardShell profile={profile} title="Security & 2FA" subtitle="Protect the owner dashboard with an authenticator app">
      {params.enroll ? (
        <div className="alert warn">
          Admin access requires two-factor authentication. Complete setup below, then open the dashboard.
        </div>
      ) : null}

      <div className="two-col">
        <div className="stack">
          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Authenticator app</h2>
                <p>Time-based one-time passwords (TOTP), required for every admin sign-in.</p>
              </div>
              <span className={`badge ${verified.length ? "active" : "pending"}`}>
                {verified.length ? "Enabled" : "Not set up"}
              </span>
            </div>

            <div className="table-wrap" style={{ marginBottom: 14 }}>
              <table className="dash-table">
                <tbody>
                  <tr>
                    <td>Current session level</td>
                    <td>
                      <b>{level?.currentLevel?.toUpperCase() || "AAL1"}</b>
                      <small>{level?.currentLevel === "aal2" ? "Two-factor verified" : "Password only"}</small>
                    </td>
                  </tr>
                  <tr>
                    <td>Next required level</td>
                    <td>{level?.nextLevel?.toUpperCase() || "AAL2"}</td>
                  </tr>
                  <tr>
                    <td>Verified factors</td>
                    <td>{verified.length}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {verified.length ? (
              <div className="timeline" style={{ marginBottom: 14 }}>
                {verified.map((factor) => (
                  <div className="timeline-item" key={factor.id}>
                    <span className="timeline-dot"></span>
                    <div>
                      <b>{factor.friendly_name || "Authenticator"}</b>
                      <small>
                        Added {factor.created_at ? new Date(factor.created_at).toLocaleDateString("en-GB") : "—"}
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {unverified.length ? (
              <div className="alert info">
                {unverified.length} unfinished setup {unverified.length === 1 ? "attempt" : "attempts"} will be cleaned
                up automatically when you start again.
              </div>
            ) : null}

            <MfaEnroll hasVerifiedFactor={verified.length > 0} />
          </div>

          <div className="dash-card">
            <h2>Recovery</h2>
            <p>
              Add a second authenticator device as a backup. If you lose every device, you will need to recover access
              through Supabase account recovery with the project owner email.
            </p>
            <p style={{ marginBottom: 0 }}>
              Keep your email account secure too — password reset links are sent there.
            </p>
          </div>
        </div>

        <div className="stack">
          <div className="dash-card">
            <h2>Admin session</h2>
            <p>
              You are signed in as <b>{profile.email}</b> with the <b>{profile.role}</b> role.
            </p>
            <div className="form-actions">
              {level?.currentLevel === "aal2" ? (
                <Link className="btn btn-primary" href="/admin">
                  Open admin dashboard
                </Link>
              ) : (
                <Link className="btn btn-secondary" href="/admin/mfa">
                  Enter 2FA code
                </Link>
              )}
            </div>
          </div>

          <div className="dash-card">
            <h2>Security rules</h2>
            <ul className="check-list">
              <li>Owner and admin accounts bypass subscription checks but still require 2FA.</li>
              <li>Customer data is protected by row-level security.</li>
              <li>Every approval, grant and status change is written to the audit log.</li>
              <li>Receipt files are private and shared only through short-lived links.</li>
            </ul>
          </div>

          <div className="dash-card">
            <h2>Password</h2>
            <p>Reset your password from the secure email flow.</p>
            <Link className="btn btn-secondary btn-block" href="/forgot-password">
              Send password reset link
            </Link>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
