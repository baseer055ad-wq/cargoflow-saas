import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { loginAction, signInWithGoogleAction } from "@/app/actions/auth";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";
import { getAuthContext } from "@/lib/auth";
import { safeNextPath } from "@/lib/utils";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string; next?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next, "/account");

  const context = await getAuthContext();
  if (context.user) {
    redirect(next);
  }

  const googleEnabled = process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true";

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your private CargoFlow workspace.">
      {params.error ? <div className="alert error">{params.error}</div> : null}
      {params.message ? <div className="alert success">{params.message}</div> : null}

      <form className="auth-form" action={loginAction}>
        <input type="hidden" name="next" value={next} />
        <div className="form-field">
          <label htmlFor="email">Email address</label>
          <input id="email" name="email" type="email" autoComplete="email" required placeholder="you@company.com" />
        </div>
        <div className="form-field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required placeholder="Your password" />
        </div>
        <SubmitButton pendingText="Signing in…">Sign in</SubmitButton>
      </form>

      <div className="auth-links">
        <Link href="/forgot-password">Forgot password?</Link>
        <Link href="/register">Create an account</Link>
      </div>

      {googleEnabled ? (
        <>
          <div className="auth-divider">OR</div>
          <form action={signInWithGoogleAction}>
            <button className="btn btn-outline btn-block" type="submit">
              Continue with Google
            </button>
          </form>
        </>
      ) : null}
    </AuthShell>
  );
}
