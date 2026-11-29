import "server-only";

import { redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";

import { createAdminClient } from "./supabase/admin";
import { createClient } from "./supabase/server";
import type { Profile, Subscription } from "./types";

export interface AuthContext {
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: User;
  profile: Profile;
}

export interface OptionalAuthContext {
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: User | null;
  profile: Profile | null;
}

export function isAdminRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

export function isOwnerRole(role: string | null | undefined): boolean {
  return role === "owner";
}

async function ensureProfile(user: User): Promise<Profile | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (data) return data as Profile;

  const admin = createAdminClient();
  const { data: created } = await admin
    .from("profiles")
    .upsert(
      {
        id: user.id,
        email: user.email || "",
        full_name: (user.user_metadata?.full_name as string | undefined) || "",
        company_name: (user.user_metadata?.company_name as string | undefined) || "",
        phone: (user.user_metadata?.phone as string | undefined) || "",
        country_code: "ZZ",
      },
      { onConflict: "id" },
    )
    .select("*")
    .single();

  return (created as Profile) || null;
}

export async function getAuthContext(): Promise<OptionalAuthContext> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { supabase, user: null, profile: null };
  }

  const profile = await ensureProfile(user);
  return { supabase, user, profile };
}

export async function requireUser(nextPath = "/account"): Promise<AuthContext> {
  const context = await getAuthContext();
  if (!context.user || !context.profile) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }
  return { supabase: context.supabase, user: context.user, profile: context.profile };
}

export async function requireAdminRole(): Promise<AuthContext> {
  const context = await requireUser("/admin");
  if (!isAdminRole(context.profile.role) || context.profile.suspended) {
    redirect("/account?error=admin-only");
  }
  return context;
}

export async function requireAdmin(): Promise<AuthContext> {
  const context = await requireAdminRole();
  const { data, error } = await context.supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  if (error) {
    redirect("/admin/security?error=mfa-check");
  }
  if (data?.nextLevel === "aal2" && data.currentLevel !== "aal2") {
    redirect("/admin/mfa");
  }
  if (data?.nextLevel !== "aal2") {
    redirect("/admin/security?enroll=1");
  }

  return context;
}

export async function getActiveSubscription(
  supabase: AuthContext["supabase"],
  userId: string,
): Promise<Subscription | null> {
  const { data, error } = await supabase
    .from("subscriptions")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active")
    .gt("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return null;
  return (data as Subscription) || null;
}

export async function getLatestSubscription(
  supabase: AuthContext["supabase"],
  userId: string,
): Promise<Subscription | null> {
  const { data, error } = await supabase
    .from("subscriptions")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return null;
  return (data as Subscription) || null;
}

export async function requireActiveAccess(nextPath = "/account"): Promise<AuthContext & { subscription: Subscription | null }> {
  const context = await requireUser(nextPath);

  if (isAdminRole(context.profile.role)) {
    return { ...context, subscription: null };
  }
  if (context.profile.suspended) {
    redirect("/account?error=suspended");
  }

  const subscription = await getActiveSubscription(context.supabase, context.user.id);
  if (!subscription) {
    redirect("/subscribe?expired=1");
  }

  return { ...context, subscription };
}
