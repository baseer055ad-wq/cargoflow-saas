"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { resetPasswordAction } from "@/app/actions/auth";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";
import { createClient } from "@/lib/supabase/client";

interface ResetPasswordClientProps {
  initialSearchParams: { error?: string; mfa_required?: string };
}

export function ResetPasswordClient({ initialSearchParams }: ResetPasswordClientProps) {
  const [params, setParams] = useState<{ error?: string; mfa_required?: string }>(initialSearchParams);
  const [showMfa, setShowMfa] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);

  useEffect(() => {
    async function handleAuthFragment() {
      // Check for auth tokens in URL fragment (from Supabase recovery email)
      const hash = window.location.hash;
      if (hash) {
        const fragment = new URLSearchParams(hash.substring(1));
        const accessToken = fragment.get("access_token");
        const refreshToken = fragment.get("refresh_token");
        const type = fragment.get("type");

        if (accessToken && refreshToken && type === "recovery") {
          const supabase = createClient();
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });

          if (error) {
            console.error("Session error:", error);
            setSessionError("Your reset link has expired. Request a new one.");
          } else {
            // Clean the URL fragment
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        }
      }

      // Now check if user has MFA enabled
      const supabase = createClient();
      const { data: { user: currentUser } } = await supabase.auth.getUser();

      if (!currentUser) {
        setLoading(false);
        return;
      }

      const { data } = await supabase.auth.mfa.listFactors();
      const mfaEnabled = (data?.totp || []).some((factor: { status: string }) => factor.status === "verified");
      setShowMfa(mfaEnabled);
      setLoading(false);
    }

    handleAuthFragment();
  }, []);

  // Handle redirect after session is set
  useEffect(() => {
    if (!loading && !sessionError) {
      const supabase = createClient();
      supabase.auth.getUser().then(({ data }: { data: { user: { id: string } | null } }) => {
        const user = data?.user;
        if (!user) {
          setSessionError("Your reset link has expired. Request a new one.");
        }
      });
    }
  }, [loading, sessionError]);

  if (loading) {
    return (
      <AuthShell
        title="Loading…"
        subtitle="Verifying your reset link…"
        asideTitle="Please wait"
        asideText="We are securely processing your password reset link."
      >
        <div className="spinner" role="status" aria-label="Loading" />
      </AuthShell>
    );
  }

  if (sessionError) {
    return (
      <AuthShell
        title="Reset link expired"
        subtitle="The link you followed is no longer valid."
        asideTitle="Need a new link?"
        asideText="Request a fresh password reset email to continue."
      >
        <div className="alert error">{sessionError}</div>
        <div className="auth-links">
          <Link href="/forgot-password">Request a new reset link</Link>
        </div>
      </AuthShell>
    );
  }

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