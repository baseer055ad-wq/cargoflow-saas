import type { Metadata } from "next";
import Link from "next/link";

import { forgotPasswordAction } from "@/app/actions/auth";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata: Metadata = { title: "Reset your password" };

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string }>;
}) {
  const params = await searchParams;

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter the email address on your account. If it exists, we will send a secure reset link."
    >
      {params.error ? <div className="alert error">{params.error}</div> : null}
      {params.sent ? (
        <div className="alert success">
          If that email is registered, a reset link is on its way. Check your inbox and spam folder. The link expires
          shortly for security.
        </div>
      ) : null}

      <form className="auth-form" action={forgotPasswordAction}>
        <div className="form-field">
          <label htmlFor="email">Email address</label>
          <input id="email" name="email" type="email" autoComplete="email" required placeholder="you@company.com" />
        </div>
        <SubmitButton pendingText="Sending…">Send reset link</SubmitButton>
      </form>

      <div className="auth-links">
        <Link href="/login">Back to sign in</Link>
        <Link href="/support">Need help?</Link>
      </div>
    </AuthShell>
  );
}
