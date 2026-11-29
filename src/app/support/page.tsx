import type { Metadata } from "next";
import Link from "next/link";

import { submitSupportAction } from "@/app/actions/support";
import { MarketingFooter } from "@/components/MarketingFooter";
import { MarketingHeader } from "@/components/MarketingHeader";
import { SubmitButton } from "@/components/SubmitButton";
import { getAuthContext } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Support",
  description: "Contact CargoFlow for account, payment or document support.",
};

export const dynamic = "force-dynamic";

export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ topic?: string; sent?: string; error?: string }>;
}) {
  const params = await searchParams;
  const context = await getAuthContext();
  const topic = params.topic || "";
  const subject =
    topic === "international-payment"
      ? "International payment assistance"
      : topic === "account"
        ? "Account help"
        : topic === "payment"
          ? "Payment verification"
          : "";

  return (
    <>
      <MarketingHeader signedIn={Boolean(context.user)} />
      <main className="section" style={{ background: "#f5f7fb", minHeight: "60vh" }}>
        <div className="container" style={{ maxWidth: 980 }}>
          <div className="section-head">
            <span className="eyebrow">SUPPORT</span>
            <h2>How can we help?</h2>
            <p>
              For international payment assistance, tell us your country and plan. We will confirm verified receiving
              details before you send any money.
            </p>
          </div>

          {params.sent ? (
            <div className="alert success">
              Your message was sent. We will reply by email. If you are a customer, you can also see your request in your
              account.
            </div>
          ) : null}
          {params.error ? <div className="alert error">{params.error}</div> : null}

          <div className="two-col">
            <div className="dash-card">
              <h2>Send a message</h2>
              <form className="form-grid" action={submitSupportAction} style={{ marginTop: 14 }}>
                <input type="hidden" name="returnTo" value="/support" />
                <div className="form-field">
                  <label htmlFor="name">Your name</label>
                  <input id="name" name="name" type="text" required defaultValue={context.profile?.full_name || ""} />
                </div>
                <div className="form-field">
                  <label htmlFor="email">Email address</label>
                  <input id="email" name="email" type="email" required defaultValue={context.profile?.email || ""} />
                </div>
                <div className="form-field span2">
                  <label htmlFor="subject">Subject</label>
                  <input id="subject" name="subject" type="text" required defaultValue={subject} placeholder="What do you need help with?" />
                </div>
                <div className="form-field span2">
                  <label htmlFor="message">Message</label>
                  <textarea id="message" name="message" rows={6} required placeholder="Include your order reference, transaction ID or any details that help us understand the issue." />
                </div>
                <div className="form-field span2">
                  <SubmitButton pendingText="Sending…">Send message</SubmitButton>
                </div>
              </form>
            </div>

            <div className="stack">
              <div className="dash-card">
                <h2>WhatsApp</h2>
                <p>Fastest for payment questions and account help.</p>
                <a className="btn btn-secondary btn-block" href="https://wa.me/923202089445" target="_blank" rel="noopener">
                  0320 2089445
                </a>
              </div>
              <div className="dash-card">
                <h2>Email</h2>
                <p>Support replies are sent from our official address.</p>
                <a className="btn btn-secondary btn-block" href="mailto:support@cargoflowpk.xyz">
                  support@cargoflowpk.xyz
                </a>
              </div>
              <div className="dash-card">
                <h2>Already a customer?</h2>
                <p>Sign in to see your payments, subscription and private workspace.</p>
                <Link className="btn btn-primary btn-block" href={context.user ? "/account" : "/login"}>
                  {context.user ? "Open my account" : "Sign in"}
                </Link>
              </div>
            </div>
          </div>
        </div>
      </main>
      <MarketingFooter />
    </>
  );
}
