import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { resetPasswordAction } from "@/app/actions/auth";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Choose a new password" };

async function hasMfaEnabledServer(supabase: Awaited<ReturnType<typeof createClient>>): Promise<boolean> {
  const { data } = await supabase.auth.mfa.listFactors();
  return (data?.totp || []).some((factor: { status: string }) => factor.status === "verified");
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; mfa_required?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/forgot-password?error=Your%20reset%20link%20has%20expired.%20Request%20a%20new%20one.");
  }

  // Check if user has MFA enabled - if so, show MFA verification first
  const mfaEnabled = await hasMfaEnabledServer(supabase);
  const showMfa = mfaEnabled;

  return (
    <AuthShell
      title={showMfa ? "Verify your identity" : "Choose a new password"}
      subtitle={showMfa
        ? "Enter the 6-digit code from your authenticator app to continue."
        : "Use at least 8 characters. You will stay signed in on this device after saving."}
      asideTitle={showMfa ? "Two-factor verification" : "One workspace.\nEvery shipment."}
      asideText={showMfa
        ? "Your account has two-factor authentication enabled. For security, you must verify with your authenticator app before changing your password."
        : "Invoices, packing lists, BL worksheets, GD preparation, freight calculations and exchange rates — connected in one clean workspace."}
    >
      {params.error ? <div className="alert error">{params.error}</div> : null}

      {showMfa ? (
        <form className="auth-form" action={resetPasswordAction}>
          <input type="hidden" name="mfa_required" value="1" />
          <div className="form-field">
            <label htmlFor="mfaCode">Six-digit code</label>
            <input
              id="mfaCode"
              name="mfaCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,7}"
              maxLength={7}
              required
              autoFocus
            />
            <span className="help">Open your authenticator app and enter the current CargoFlow code.</span>
          </div>
          <div className="form-field">
            <label htmlFor="password">New password</label>
            <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
          </div>
          <div className="form-field">
            <label htmlFor="confirmPassword">Confirm new password</label>
            <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" minLength={8} required />
          </div>
          <SubmitButton pendingText="Verifying…">Verify and save</SubmitButton>
        </form>
      ) : (
        <form className="auth-form" action={resetPasswordAction}>
          <div className="form-field">
            <label htmlFor="password">New password</label>
            <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
          </div>
          <div className="form-field">
            <label htmlFor="confirmPassword">Confirm new password</label>
            <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" minLength={8} required />
          </div>
          <SubmitButton pendingText="Saving…">Save new password</SubmitButton>
        </form>
      )}

      <div className="auth-links">
        <Link href="/login">Back to sign in</Link>
      </div>
    </AuthShell>
  );
}
