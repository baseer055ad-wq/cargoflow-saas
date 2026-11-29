import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AuthShell } from "@/components/AuthShell";
import { MfaChallenge } from "@/components/MfaChallenge";
import { requireAdminRole } from "@/lib/auth";

export const metadata: Metadata = { title: "Two-factor verification" };
export const dynamic = "force-dynamic";

export default async function AdminMfaPage() {
  const { supabase } = await requireAdminRole();
  const { data: level, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  if (!error && level?.currentLevel === "aal2") {
    redirect("/admin");
  }
  if (!error && level?.nextLevel !== "aal2") {
    redirect("/admin/security?enroll=1");
  }

  return (
    <AuthShell
      title="Two-factor verification"
      subtitle="Enter the current six-digit code from your authenticator app to open the owner dashboard."
      asideTitle={"Owner access.\nExtra protection."}
      asideText="The admin dashboard can approve payments, grant subscriptions and change pricing. It is protected by your password plus a time-based one-time code."
    >
      <MfaChallenge />
    </AuthShell>
  );
}
