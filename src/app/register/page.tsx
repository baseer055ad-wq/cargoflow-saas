import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { registerAction } from "@/app/actions/auth";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";
import { getAuthContext } from "@/lib/auth";

export const metadata: Metadata = { title: "Create your account" };

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; plan?: string }>;
}) {
  const params = await searchParams;
  const plan = params.plan === "monthly" || params.plan === "yearly" ? params.plan : "";

  const context = await getAuthContext();
  if (context.user) {
    redirect(plan ? `/subscribe?plan=${plan}` : "/account");
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Register first. You will choose a plan and submit payment on the next step — no card details are collected here."
    >
      {params.error ? <div className="alert error">{params.error}</div> : null}

      <form className="auth-form" action={registerAction}>
        <input type="hidden" name="plan" value={plan} />
        <div className="form-field">
          <label htmlFor="fullName">Full name</label>
          <input id="fullName" name="fullName" type="text" autoComplete="name" required placeholder="Baseer Israr" />
        </div>
        <div className="form-field">
          <label htmlFor="companyName">Company name</label>
          <input id="companyName" name="companyName" type="text" autoComplete="organization" required placeholder="Your trading company" />
        </div>
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="email">Business email</label>
            <input id="email" name="email" type="email" autoComplete="email" required placeholder="you@company.com" />
          </div>
          <div className="form-field">
            <label htmlFor="phone">Phone / WhatsApp</label>
            <input id="phone" name="phone" type="tel" autoComplete="tel" required placeholder="03xx xxxxxxx" />
          </div>
        </div>
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required placeholder="At least 8 characters" />
          </div>
          <div className="form-field">
            <label htmlFor="confirmPassword">Confirm password</label>
            <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" minLength={8} required placeholder="Repeat password" />
          </div>
        </div>
        <p className="form-field help">
          By creating an account you agree to the{" "}
          <Link href="/legal/terms">Terms</Link> and <Link href="/legal/privacy">Privacy Policy</Link>. There is no free
          trial; premium features unlock after payment verification.
        </p>
        <SubmitButton pendingText="Creating account…">Create account</SubmitButton>
      </form>

      <div className="auth-links">
        <span>Already registered?</span>
        <Link href="/login">Sign in</Link>
      </div>
    </AuthShell>
  );
}
