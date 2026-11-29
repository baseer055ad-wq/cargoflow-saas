import type { Metadata } from "next";

import { submitSupportAction } from "@/app/actions/support";
import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { getLatestSubscription, requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Support" };
export const dynamic = "force-dynamic";

interface SupportRequest {
  id: string;
  subject: string;
  message: string;
  status: string;
  created_at: string;
}

export default async function AccountSupportPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { user, profile, supabase } = await requireUser("/account/support");
  const latest = await getLatestSubscription(supabase, user.id);

  const { data } = await supabase
    .from("support_requests")
    .select("id, subject, message, status, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(20);

  const requests = (data || []) as SupportRequest[];

  return (
    <DashboardShell
      profile={profile}
      subscription={latest}
      title="Support"
      subtitle="Questions about your account, payment or documents"
    >
      {params.sent ? <div className="alert success">Your message was sent. We will reply by email.</div> : null}
      {params.error ? <div className="alert error">{params.error}</div> : null}

      <div className="two-col">
        <div className="dash-card">
          <div className="dash-card-head">
            <div>
              <h2>Send a message</h2>
              <p>Include your order or transaction reference when relevant.</p>
            </div>
          </div>
          <form className="form-grid" action={submitSupportAction}>
            <input type="hidden" name="returnTo" value="/account/support" />
            <div className="form-field">
              <label htmlFor="name">Your name</label>
              <input id="name" name="name" type="text" required defaultValue={profile.full_name || ""} />
            </div>
            <div className="form-field">
              <label htmlFor="email">Email address</label>
              <input id="email" name="email" type="email" required defaultValue={profile.email} />
            </div>
            <div className="form-field span2">
              <label htmlFor="subject">Subject</label>
              <input id="subject" name="subject" type="text" required placeholder="Payment verification, renewal, document help…" />
            </div>
            <div className="form-field span2">
              <label htmlFor="message">Message</label>
              <textarea id="message" name="message" rows={6} required />
            </div>
            <div className="form-field span2">
              <SubmitButton pendingText="Sending…">Send message</SubmitButton>
            </div>
          </form>
        </div>

        <div className="stack">
          <div className="dash-card">
            <h2>Your requests</h2>
            {requests.length === 0 ? (
              <div className="empty-state">
                <b>No support requests yet</b>
                Messages you send appear here.
              </div>
            ) : (
              <div className="timeline">
                {requests.map((request) => (
                  <div className="timeline-item" key={request.id}>
                    <span className="timeline-dot"></span>
                    <div>
                      <b>{request.subject}</b>
                      <small>
                        {formatDate(request.created_at, true)} · {request.status.replace("_", " ")}
                      </small>
                      <p style={{ margin: "4px 0 0", fontSize: 11 }}>
                        {request.message.length > 140 ? `${request.message.slice(0, 140)}…` : request.message}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="dash-card">
            <h2>WhatsApp</h2>
            <p>Fastest for payment questions and account help.</p>
            <a className="btn btn-secondary btn-block" href="https://wa.me/923202089445" target="_blank" rel="noopener">
              0320 2089445
            </a>
          </div>
          <div className="dash-card">
            <h2>Email</h2>
            <p>Direct email for support and inquiries.</p>
            <a className="btn btn-secondary btn-block" href="mailto:baseer.055.ad@iqra.edu.pk">
              baseer.055.ad@iqra.edu.pk
            </a>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
