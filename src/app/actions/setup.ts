"use server";

import { timingSafeEqual } from "node:crypto";
import { redirect } from "next/navigation";

import { logAudit } from "@/lib/audit";
import { getAuthContext } from "@/lib/auth";
import { sendEmail } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";
import { escapeHtml, siteUrl } from "@/lib/utils";

function secretsMatch(input: string, expected: string): boolean {
  const a = Buffer.from(input);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function claimOwnerAction(formData: FormData) {
  const context = await getAuthContext();
  if (!context.user || !context.profile) {
    redirect("/login?next=%2Fadmin%2Fsetup");
  }

  const secret = String(formData.get("setupSecret") || "");
  const expected = process.env.SETUP_SECRET || "";

  if (!expected || expected.length < 16) {
    redirect("/admin/setup?error=SETUP_SECRET%20is%20not%20configured%20on%20the%20server.");
  }
  if (!secretsMatch(secret, expected)) {
    redirect("/admin/setup?error=Invalid%20setup%20secret.");
  }

  const admin = createAdminClient();
  const { data: existingOwner } = await admin
    .from("profiles")
    .select("id")
    .eq("role", "owner")
    .limit(1)
    .maybeSingle();

  if (existingOwner?.id && existingOwner.id !== context.user.id) {
    redirect("/admin/setup?error=An%20owner%20account%20already%20exists.%20Sign%20in%20with%20that%20account.");
  }

  const { error } = await admin
    .from("profiles")
    .update({
      role: "owner",
      suspended: false,
      billing_country_verified: true,
      updated_at: new Date().toISOString(),
    })
    .eq("id", context.user.id);

  if (error) {
    redirect(`/admin/setup?error=${encodeURIComponent(error.message)}`);
  }

  await logAudit({
    actorId: context.user.id,
    action: "owner.claimed",
    entityType: "profile",
    entityId: context.user.id,
    details: { email: context.user.email },
  });

  if (context.user.email) {
    await sendEmail({
      to: context.user.email,
      subject: "CargoFlow owner account activated",
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#52697a;">
        <p>Your account has been granted <b>owner</b> access to CargoFlow.</p>
        <p>For security, two-factor authentication is required before the admin dashboard opens. Set it up now.</p>
        <p><a href="${siteUrl()}/admin/security?enroll=1" style="color:#0b8d9a;font-weight:700;">Set up 2FA</a></p>
        <p style="font-size:11px;color:#8a9baa;">Account: ${escapeHtml(context.user.email)}</p>
      </div>`,
      type: "owner_activated",
      userId: context.user.id,
      dedupeKey: `owner-activated:${context.user.id}`,
    });
  }

  redirect("/admin/security?enroll=1");
}
