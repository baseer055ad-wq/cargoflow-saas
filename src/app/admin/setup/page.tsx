import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { claimOwnerAction } from "@/app/actions/setup";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";
import { getAuthContext } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Owner setup" };
export const dynamic = "force-dynamic";

export default async function OwnerSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const context = await getAuthContext();

  if (!context.user || !context.profile) {
    redirect("/login?next=%2Fadmin%2Fsetup");
  }

  if (context.profile.role === "owner") {
    redirect("/admin");
  }

  const admin = createAdminClient();
  const { data: existingOwner } = await admin.from("profiles").select("id").eq("role", "owner").limit(1).maybeSingle();

  if (existingOwner?.id) {
    return (
      <AuthShell title="Owner already configured" subtitle="This installation already has an owner account.">
        <div className="alert info">
          Sign in with the owner account to open the admin dashboard. If you have lost access, recover the Supabase
          project owner account first.
        </div>
        <a className="btn btn-primary btn-block" href="/login?next=%2Fadmin">
          Sign in as owner
        </a>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Activate the owner account"
      subtitle="This one-time step grants lifetime owner access to the account you are signed in with. It only works before any owner exists."
      asideTitle={"One owner.\nFull control."}
      asideText="The owner account manages payments, customers, pricing and security. It bypasses subscription checks and never expires."
    >
      {params.error ? <div className="alert error">{params.error}</div> : null}
      <div className="alert warn">
        Signed in as <b>{context.profile.email}</b>. Only continue if this is your own account. You will be required to
        set up two-factor authentication immediately.
      </div>
      <form className="auth-form" action={claimOwnerAction}>
        <div className="form-field">
          <label htmlFor="setupSecret">Setup secret</label>
          <input
            id="setupSecret"
            name="setupSecret"
            type="password"
            autoComplete="off"
            required
            placeholder="The SETUP_SECRET from your server environment"
          />
          <span className="help">Never share this secret. It is not stored in the browser or database.</span>
        </div>
        <SubmitButton pendingText="Activating…">Activate owner access</SubmitButton>
      </form>
    </AuthShell>
  );
}
