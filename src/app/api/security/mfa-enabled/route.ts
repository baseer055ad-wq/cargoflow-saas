import { NextResponse } from "next/server";

import { logAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email";
import { createClient } from "@/lib/supabase/server";
import { escapeHtml, formatDate, siteUrl } from "@/lib/utils";

export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user?.email) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (level?.currentLevel !== "aal2") {
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  await logAudit({
    actorId: user.id,
    action: "security.mfa_enabled",
    entityType: "user",
    entityId: user.id,
  });

  await sendEmail({
    to: user.email,
    subject: "Two-factor authentication enabled on your CargoFlow account",
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#52697a;">
      <p>Assalam o Alaikum,</p>
      <p>Two-factor authentication was enabled for your CargoFlow account on ${formatDate(new Date(), true)}.</p>
      <p>If you did not make this change, reset your password immediately and contact support.</p>
      <p><a href="${siteUrl()}/support" style="color:#0b8d9a;font-weight:700;">Contact support</a></p>
      <p style="font-size:11px;color:#8a9baa;">Account: ${escapeHtml(user.email)}</p>
    </div>`,
    type: "security_mfa_enabled",
    userId: user.id,
    dedupeKey: `mfa-enabled:${user.id}:${new Date().toISOString().slice(0, 13)}`,
  });

  return NextResponse.json({ ok: true });
}
