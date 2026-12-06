"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { syncDetectedCountry } from "@/lib/country-sync";
import { sendEmail } from "@/lib/email";
import { detectCountry } from "@/lib/geo";
import { clientIpHash, checkRateLimit, rateLimitForCurrentIp } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { escapeHtml, formatDate } from "@/lib/utils";
import {
  forgotPasswordSchema,
  loginSchema,
  mfaCodeSchema,
  profileSchema,
  registerSchema,
  resetPasswordSchema,
} from "@/lib/validation";

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

function originFromHeaders(origin: string | null): string {
  return origin || process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
}

async function hasMfaEnabled(supabase: Awaited<ReturnType<typeof createClient>>): Promise<boolean> {
  const { data } = await supabase.auth.mfa.listFactors();
  return (data?.totp || []).some((factor: { status: string }) => factor.status === "verified");
}

async function verifyMfaCode(
  supabase: Awaited<ReturnType<typeof createClient>>,
  code: string
): Promise<{ success: boolean; error?: string }> {
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verifiedTotp = (factors?.totp || []).find((factor: { status: string }) => factor.status === "verified");
  if (!verifiedTotp) {
    return { success: false, error: "No verified authenticator found." };
  }

  const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId: verifiedTotp.id });
  if (challengeError) {
    return { success: false, error: challengeError.message };
  }

  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId: verifiedTotp.id,
    challengeId: challenge.id,
    code: code.replace(/\s/g, ""),
  });
  if (verifyError) {
    return { success: false, error: verifyError.message };
  }

  return { success: true };
}

export async function registerAction(formData: FormData) {
  const parsed = registerSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    fail("/register", parsed.error.issues[0]?.message || "Check your details and try again.");
  }

  const allowed = await rateLimitForCurrentIp("register", 5, 3_600, { failOpen: true });
  if (!allowed) {
    fail("/register", "Too many registration attempts. Please try again later.");
  }

  const country = await detectCountry();
  const supabase = await createClient();
  const origin = originFromHeaders((await headers()).get("origin"));
  const plan = String(formData.get("plan") || "");
  const next = plan === "monthly" || plan === "yearly" ? `/subscribe?plan=${plan}` : "/onboarding";

  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
      data: {
        full_name: parsed.data.fullName,
        company_name: parsed.data.companyName,
        phone: parsed.data.phone,
      },
    },
  });

  if (error) {
    fail("/register", error.message);
  }

  if (data.user && (data.session || (data.user.identities?.length ?? 0) > 0)) {
    await syncDetectedCountry(data.user.id, country);
  }

  if (data.session) {
    redirect(next);
  }

  redirect(`/verify-email?email=${encodeURIComponent(parsed.data.email)}&next=${encodeURIComponent(next)}`);
}

export async function loginAction(formData: FormData) {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    fail("/login", parsed.error.issues[0]?.message || "Check your email and password.");
  }

  const hash = await clientIpHash();
  const allowed = await checkRateLimit(`login:${hash}:${parsed.data.email}`, 10, 900, { failOpen: true });
  if (!allowed) {
    fail("/login", "Too many sign-in attempts. Please wait 15 minutes and try again.");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    fail("/login", "Email or password is incorrect.");
  }

  const next = String(formData.get("next") || "/account");
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/account";
  revalidatePath("/", "layout");
  redirect(safeNext);
}

export async function signInWithGoogleAction() {
  const supabase = await createClient();
  const origin = originFromHeaders((await headers()).get("origin"));
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/callback?next=/account`,
      skipBrowserRedirect: true,
      queryParams: { access_type: "offline", prompt: "consent" },
    },
  });

  if (error || !data.url) {
    fail("/login", error?.message || "Google sign-in is not configured yet.");
  }

  redirect(data.url);
}

export async function signOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

export async function forgotPasswordAction(formData: FormData) {
  const parsed = forgotPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    fail("/forgot-password", parsed.error.issues[0]?.message || "Enter a valid email address.");
  }

  const allowed = await rateLimitForCurrentIp("forgot-password", 5, 3_600, { failOpen: true });
  if (!allowed) {
    fail("/forgot-password", "Too many reset requests. Please try again later.");
  }

  const supabase = await createClient();
  const origin = originFromHeaders((await headers()).get("origin"));
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${origin}/auth/callback?next=/reset-password`,
  });

  redirect("/forgot-password?sent=1");
}

export async function resetPasswordAction(formData: FormData) {
  const parsed = resetPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    fail("/reset-password", parsed.error.issues[0]?.message || "Check your password.");
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    fail("/login", "Your reset link has expired. Request a new one.");
  }

  // Check if user has MFA enabled (verified TOTP factor)
  const mfaEnabled = await hasMfaEnabled(supabase);
  if (mfaEnabled && !parsed.data.mfaCode) {
    // MFA is enabled but no code provided - show MFA verification screen
    fail("/reset-password?mfa_required=1", "Enter the 6-digit code from your authenticator app.");
  }

  if (mfaEnabled && parsed.data.mfaCode) {
    const mfaResult = await verifyMfaCode(supabase, parsed.data.mfaCode);
    if (!mfaResult.success) {
      fail("/reset-password?mfa_required=1", mfaResult.error || "Invalid code. Try again.");
    }
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    fail("/reset-password", error.message);
  }

  await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);

  await logAudit({
    actorId: user.id,
    action: "security.password_changed",
    entityType: "user",
    entityId: user.id,
  });

  if (user.email) {
    await sendEmail({
      to: user.email,
      subject: "Your CargoFlow password was changed",
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#52697a;">
        <p>Assalam o Alaikum,</p>
        <p>Your CargoFlow password was changed on ${formatDate(new Date(), true)}. Other signed-in sessions were signed out.</p>
        <p>If you did not make this change, reset your password immediately and contact support.</p>
        <p style="font-size:11px;color:#8a9baa;">Account: ${escapeHtml(user.email)}</p>
      </div>`,
      type: "security_password_changed",
      userId: user.id,
      dedupeKey: `password-changed:${user.id}:${Date.now()}`,
    });
  }

  redirect("/account?message=password-updated");
}

export async function resendVerificationAction(formData: FormData) {
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const next = String(formData.get("next") || "/onboarding");
  if (!email) fail("/verify-email", "Enter your email address.");

  const supabase = await createClient();
  const origin = originFromHeaders((await headers()).get("origin"));
  await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` },
  });

  redirect(`/verify-email?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}&sent=1`);
}

export async function updateProfileAction(formData: FormData) {
  const context = await requireUser("/account");
  const parsed = profileSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    fail("/account", parsed.error.issues[0]?.message || "Check your details.");
  }

  const { error } = await context.supabase
    .from("profiles")
    .update({
      full_name: parsed.data.fullName,
      company_name: parsed.data.companyName,
      phone: parsed.data.phone,
      billing_address: parsed.data.billingAddress || null,
    })
    .eq("id", context.user.id);

  if (error) {
    fail("/account", error.message);
  }

  revalidatePath("/account");
  redirect("/account?message=profile-saved");
}

export async function completeOnboardingAction(formData: FormData) {
  const context = await requireUser("/onboarding");
  const parsed = profileSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    fail("/onboarding", parsed.error.issues[0]?.message || "Check your details.");
  }

  const { error } = await context.supabase
    .from("profiles")
    .update({
      full_name: parsed.data.fullName,
      company_name: parsed.data.companyName,
      phone: parsed.data.phone,
      billing_address: parsed.data.billingAddress || null,
    })
    .eq("id", context.user.id);

  if (error) {
    fail("/onboarding", error.message);
  }

  await syncDetectedCountry(context.user.id);
  redirect("/subscribe");
}
