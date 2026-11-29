"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { logAudit } from "@/lib/audit";
import { getAuthContext } from "@/lib/auth";
import { sendEmail, getAdminNotificationEmail } from "@/lib/email";
import { supportRequestAdmin } from "@/lib/email-templates";
import { rateLimitForCurrentIp } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { escapeHtml } from "@/lib/utils";
import { supportSchema } from "@/lib/validation";

export async function submitSupportAction(formData: FormData) {
  const context = await getAuthContext();
  const returnPath = String(formData.get("returnTo") || "/support") === "/account/support" ? "/account/support" : "/support";

  const parsed = supportSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    subject: formData.get("subject"),
    message: formData.get("message"),
  });

  if (!parsed.success) {
    redirect(`${returnPath}?error=${encodeURIComponent(parsed.error.issues[0]?.message || "Check the form.")}`);
  }

  const allowed = await rateLimitForCurrentIp("support", 6, 3_600, { failOpen: true });
  if (!allowed) {
    redirect(`${returnPath}?error=${encodeURIComponent("Too many messages. Please try again later.")}`);
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("support_requests")
    .insert({
      user_id: context.user?.id || null,
      name: parsed.data.name,
      email: parsed.data.email,
      subject: parsed.data.subject,
      message: parsed.data.message,
    })
    .select("id")
    .single();

  if (error) {
    redirect(`${returnPath}?error=${encodeURIComponent("Could not send your message. Please try again.")}`);
  }

  const adminEmail = supportRequestAdmin({
    name: parsed.data.name,
    email: parsed.data.email,
    subject: parsed.data.subject,
    message: parsed.data.message,
  });

  await Promise.allSettled([
    sendEmail({
      to: await getAdminNotificationEmail(),
      subject: adminEmail.subject,
      html: adminEmail.html,
      type: "support_request_admin",
      userId: context.user?.id || null,
      dedupeKey: `support-admin:${data.id}`,
    }),
    sendEmail({
      to: parsed.data.email,
      subject: "We received your CargoFlow support request",
      html: `<p style="font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#52697a;">Assalam o Alaikum ${escapeHtml(parsed.data.name)},</p><p style="font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#52697a;">Thank you for contacting CargoFlow. We received your message about <b>${escapeHtml(parsed.data.subject)}</b> and will reply to this email address as soon as possible.</p><p style="font-family:Arial,sans-serif;font-size:12px;color:#8a9baa;">Reference: ${data.id.slice(0, 8).toUpperCase()}</p>`,
      type: "support_request_customer",
      userId: context.user?.id || null,
      dedupeKey: `support-customer:${data.id}`,
    }),
  ]);

  await logAudit({
    actorId: context.user?.id || null,
    action: "support.requested",
    entityType: "support_request",
    entityId: data.id,
    details: { subject: parsed.data.subject },
  });

  revalidatePath(returnPath);
  redirect(`${returnPath}?sent=1`);
}
