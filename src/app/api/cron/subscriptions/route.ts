import { NextResponse, type NextRequest } from "next/server";

import { sendEmail } from "@/lib/email";
import { expiryReminder, subscriptionExpired } from "@/lib/email-templates";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Profile, Subscription } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const REMINDER_DAYS = new Set([7, 3, 1, 0]);

function authorised(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") || "";
  if (header === `Bearer ${secret}`) return true;
  return request.nextUrl.searchParams.get("secret") === secret;
}

export async function GET(request: NextRequest) {
  if (!authorised(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const now = Date.now();
  const summary = { expired: 0, reminders_sent: 0, reminders_skipped: 0, expiry_notices: 0 };

  const { data: expiredCount, error: expireError } = await admin.rpc("expire_subscriptions");
  if (expireError) {
    return NextResponse.json({ ok: false, error: expireError.message }, { status: 500 });
  }
  summary.expired = Number(expiredCount || 0);

  const { data: activeRows } = await admin
    .from("subscriptions")
    .select("*")
    .eq("status", "active")
    .gt("expires_at", new Date(now).toISOString())
    .lte("expires_at", new Date(now + 8 * 86_400_000).toISOString());

  const active = (activeRows || []) as Subscription[];
  const userIds = [...new Set(active.map((subscription) => subscription.user_id))];
  const { data: profileRows } = userIds.length
    ? await admin.from("profiles").select("*").in("id", userIds)
    : { data: [] as Profile[] };
  const profiles = new Map(((profileRows || []) as Profile[]).map((profile) => [profile.id, profile]));

  for (const subscription of active) {
    const days = Math.max(0, Math.ceil((new Date(subscription.expires_at).getTime() - now) / 86_400_000));
    if (!REMINDER_DAYS.has(days)) continue;

    const profile = profiles.get(subscription.user_id);
    if (!profile?.email || profile.suspended) {
      summary.reminders_skipped += 1;
      continue;
    }

    const email = expiryReminder({
      name: profile.full_name || profile.email,
      days,
      expiresAt: subscription.expires_at,
      plan: subscription.plan,
    });

    const result = await sendEmail({
      to: profile.email,
      subject: email.subject,
      html: email.html,
      type: `expiry_reminder_${days}d`,
      userId: profile.id,
      subscriptionId: subscription.id,
      dedupeKey: `expiry-reminder:${subscription.id}:${days}`,
    });

    if (result.ok) summary.reminders_sent += 1;
    else summary.reminders_skipped += 1;
  }

  const { data: expiredRows } = await admin
    .from("subscriptions")
    .select("*")
    .eq("status", "expired")
    .gte("expires_at", new Date(now - 2 * 86_400_000).toISOString())
    .lte("expires_at", new Date(now).toISOString());

  const recentlyExpired = (expiredRows || []) as Subscription[];
  const expiredUserIds = [...new Set(recentlyExpired.map((subscription) => subscription.user_id))];
  const { data: expiredProfileRows } = expiredUserIds.length
    ? await admin.from("profiles").select("*").in("id", expiredUserIds)
    : { data: [] as Profile[] };
  const expiredProfiles = new Map(((expiredProfileRows || []) as Profile[]).map((profile) => [profile.id, profile]));

  for (const subscription of recentlyExpired) {
    const profile = expiredProfiles.get(subscription.user_id);
    if (!profile?.email) continue;
    const email = subscriptionExpired({
      name: profile.full_name || profile.email,
      plan: subscription.plan,
      expiresAt: subscription.expires_at,
    });
    const result = await sendEmail({
      to: profile.email,
      subject: email.subject,
      html: email.html,
      type: "subscription_expired",
      userId: profile.id,
      subscriptionId: subscription.id,
      dedupeKey: `subscription-expired:${subscription.id}`,
    });
    if (result.ok) summary.expiry_notices += 1;
  }

  return NextResponse.json({ ok: true, ...summary, ran_at: new Date().toISOString() });
}
