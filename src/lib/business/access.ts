import "server-only";

import { NextResponse } from "next/server";

import { isAdminRole, getActiveSubscription, getLatestSubscription } from "@/lib/auth";
import type { OptionalAuthContext } from "@/lib/auth";
import type { User } from "@supabase/supabase-js";
import type { Subscription } from "@/lib/types";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface SubscriptionGate {
  allowed: boolean;
  reason: "admin" | "active" | "no_subscription" | "pending" | "expired";
  message: string;
  subscription: Subscription | null;
}

/**
 * Entitlement gate for Business & Retail APIs.
 *
 * States enforced (frontend AND backend):
 *  - CargoFlow admin (role owner/admin): always allowed (manages the platform).
 *  - Active subscription: full access.
 *  - Pending subscription (awaiting payment verification): blocked with a
 *    "payment under verification" message.
 *  - Expired subscription: blocked with a renewal message.
 *  - No subscription at all: blocked with a subscribe message.
 *
 * Existing customer/business data is NEVER deleted or hidden permanently —
 * access simply requires an active subscription, and renewal is always
 * available at /subscribe.
 */
export async function checkBusinessAccess(context: OptionalAuthContext): Promise<SubscriptionGate> {
  if (!context.user || !context.profile) {
    return {
      allowed: false,
      reason: "no_subscription",
      message: "Unauthorized",
      subscription: null,
    };
  }

  // CargoFlow admins manage the platform without a business subscription
  if (isAdminRole(context.profile.role)) {
    return { allowed: true, reason: "admin", message: "", subscription: null };
  }

  const active = await getActiveSubscription(context.supabase, context.user.id);
  if (active) {
    return { allowed: true, reason: "active", message: "", subscription: active };
  }

  // "Pending" state = a subscription payment awaiting CargoFlow admin
  // verification (payments.status = 'pending'). The subscriptions table itself
  // has no 'pending' status — rows are only created once a payment is approved.
  const { data: pendingPayment } = await context.supabase
    .from("payments")
    .select("id, plan, created_at")
    .eq("user_id", context.user.id)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (pendingPayment) {
    return {
      allowed: false,
      reason: "pending",
      message: "Your subscription payment is pending verification. Business & Retail features will unlock as soon as it is confirmed.",
      subscription: null,
    };
  }

  const latest = await getLatestSubscription(context.supabase, context.user.id);

  if (!latest) {
    return {
      allowed: false,
      reason: "no_subscription",
      message: "No subscription yet. Subscribe to a plan to use Business & Retail features. Your existing data is safe and waiting for you.",
      subscription: null,
    };
  }

  return {
    allowed: false,
    reason: "expired",
    message: "Your subscription has expired. Renew at /subscribe to regain access. Your existing data is safe and waiting for you.",
    subscription: latest,
  };
}

/** Wrapper for routes that authenticate via supabase.auth.getUser() directly. */
export async function checkBusinessAccessForUser(supabase: SupabaseClient, user: User): Promise<SubscriptionGate> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  return checkBusinessAccess({
    supabase,
    user,
    profile: (profile as any) ?? null,
  });
}

/** Standard 403 response for a blocked gate (never leaks other tenants' data). */
export function subscriptionGateResponse(gate: SubscriptionGate): NextResponse {
  return NextResponse.json(
    { error: gate.message, code: `subscription_${gate.reason}` },
    { status: 403 }
  );
}
