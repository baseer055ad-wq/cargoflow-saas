import "server-only";

import { Resend } from "resend";

import { createAdminClient } from "./supabase/admin";

interface EmailInput {
  to: string | null | undefined;
  subject: string;
  html: string;
  type: string;
  userId?: string | null;
  paymentId?: string | null;
  subscriptionId?: string | null;
  dedupeKey?: string | null;
}

export async function getAdminNotificationEmail(): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("app_settings")
      .select("value")
      .eq("key", "admin_notification_email")
      .maybeSingle();
    const value = data?.value as { email?: string } | null;
    return value?.email || process.env.ADMIN_EMAIL || null;
  } catch {
    return process.env.ADMIN_EMAIL || null;
  }
}

async function logEmailEvent(
  input: EmailInput,
  status: "sent" | "failed" | "skipped",
  providerId?: string,
  error?: string,
) {
  try {
    const admin = createAdminClient();
    await admin.from("email_events").insert({
      user_id: input.userId || null,
      payment_id: input.paymentId || null,
      subscription_id: input.subscriptionId || null,
      type: input.type,
      recipient: input.to || null,
      subject: input.subject,
      status,
      provider_id: providerId || null,
      error: error || null,
      dedupe_key: input.dedupeKey || null,
    });
  } catch (logError) {
    console.error("Could not log email event", logError);
  }
}

export async function sendEmail(input: EmailInput): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  if (!input.to) {
    await logEmailEvent(input, "skipped", undefined, "No recipient address");
    return { ok: false, skipped: true, error: "No recipient address" };
  }

  if (input.dedupeKey) {
    try {
      const admin = createAdminClient();
      const { data } = await admin
        .from("email_events")
        .select("id")
        .eq("dedupe_key", input.dedupeKey)
        .maybeSingle();
      if (data) return { ok: false, skipped: true, error: "Duplicate email" };
    } catch {
      // Continue if the duplicate check itself fails.
    }
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn(`Email skipped (RESEND_API_KEY missing): ${input.subject}`);
    await logEmailEvent(input, "skipped", undefined, "RESEND_API_KEY is not configured");
    return { ok: false, skipped: true, error: "Email service is not configured" };
  }

  try {
    const resend = new Resend(apiKey);
    const from = process.env.EMAIL_FROM || "CargoFlow <onboarding@resend.dev>";
    const { data, error } = await resend.emails.send({
      from,
      to: input.to,
      subject: input.subject,
      html: input.html,
    });

    if (error) {
      await logEmailEvent(input, "failed", undefined, error.message);
      return { ok: false, error: error.message };
    }

    await logEmailEvent(input, "sent", data?.id);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown email error";
    await logEmailEvent(input, "failed", undefined, message);
    return { ok: false, error: message };
  }
}
