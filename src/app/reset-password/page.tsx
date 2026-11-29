import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { resetPasswordAction } from "@/app/actions/auth";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/forgot-password?error=Your%20reset%20link%20has%20expired.%20Request%20a%20new%20one.");
  }

  return (
    <AuthShell title="Choose a new password" subtitle="Use at least 8 characters. You will stay signed in on this device after saving.">
      {params.error ? <div className="alert error">{params.error}</div> : null}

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

      <div className="auth-links">
        <Link href="/login">Back to sign in</Link>
      </div>
    </AuthShell>
  );
}
