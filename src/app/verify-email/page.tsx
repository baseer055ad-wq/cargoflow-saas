import type { Metadata } from "next";
import Link from "next/link";

import { resendVerificationAction } from "@/app/actions/auth";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata: Metadata = { title: "Verify your email" };

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; next?: string; sent?: string; error?: string }>;
}) {
  const params = await searchParams;
  const email = params.email || "";
  const next = params.next && params.next.startsWith("/") ? params.next : "/onboarding";

  return (
    <AuthShell
      title="Check your inbox"
      subtitle="We sent a confirmation link to your email address. Open it to verify your account and continue."
    >
      {params.error ? <div className="alert error">{params.error}</div> : null}
      {params.sent ? <div className="alert success">A fresh confirmation email has been sent.</div> : null}
      <div className="alert info">
        <b>{email || "Your email address"}</b>
        <br />
        The link may take a minute to arrive. Check spam or promotions if you do not see it.
      </div>

      <form className="auth-form" action={resendVerificationAction}>
        <input type="hidden" name="email" value={email} />
        <input type="hidden" name="next" value={next} />
        <SubmitButton pendingText="Sending…" className="btn btn-outline">
          Resend confirmation email
        </SubmitButton>
      </form>

      <div className="auth-links">
        <Link href="/login">Back to sign in</Link>
        <Link href="/support">Need help?</Link>
      </div>
    </AuthShell>
  );
}
