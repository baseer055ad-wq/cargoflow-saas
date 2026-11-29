"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { logAudit } from "@/lib/audit";
import { isOwnerRole, requireAdmin } from "@/lib/auth";
import { sendEmail } from "@/lib/email";
import {
  infoRequested,
  manualAccessGranted,
  paymentApproved,
  paymentRejected,
} from "@/lib/email-templates";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Payment, Profile, Subscription } from "@/lib/types";
import {
  adminNoteSchema,
  billingCountrySchema,
  extendSchema,
  grantSchema,
  paymentAccountSchema,
  priceSchema,
  settingsSchema,
  statusSchema,
} from "@/lib/validation";

function back(path: string, message: string, type: "ok" | "error" = "ok"): never {
  redirect(`${path}?${type === "ok" ? "message" : "error"}=${encodeURIComponent(message)}`);
}

async function getPaymentAndProfile(paymentId: string) {
  const admin = createAdminClient();
  const { data: paymentData } = await admin.from("payments").select("*").eq("id", paymentId).maybeSingle();
  if (!paymentData) return null;
  const payment = paymentData as Payment;
  const { data: profileData } = await admin.from("profiles").select("*").eq("id", payment.user_id).maybeSingle();
  return { payment, profile: profileData as Profile | null, admin };
}

export async function approvePaymentAction(formData: FormData) {
  const { user, profile } = await requireAdmin();
  if (formData.get("confirmFunds") !== "on") {
    const reference = String(formData.get("paymentId") || "");
    back(reference ? `/admin/payments/${reference}` : "/admin/payments", "Confirm that you verified the funds before approving.", "error");
  }
  const parsed = adminNoteSchema.safeParse({
    paymentId: formData.get("paymentId"),
    note: formData.get("note") || "",
  });
  if (!parsed.success) back("/admin/payments", "Invalid payment reference.", "error");

  const record = await getPaymentAndProfile(parsed.data.paymentId);
  if (!record) back("/admin/payments", "Payment not found.", "error");

  const { data, error } = await record.admin.rpc("approve_payment", {
    p_payment_id: parsed.data.paymentId,
    p_admin_id: user.id,
    p_note: parsed.data.note || null,
  });

  if (error) {
    back(`/admin/payments/${parsed.data.paymentId}`, error.message, "error");
  }

  const subscription = data as Subscription;
  const name = record.profile?.full_name || record.profile?.email || "Customer";

  if (record.profile?.email) {
    const email = paymentApproved({
      name,
      plan: record.payment.plan,
      expiresAt: subscription.expires_at,
      amount: record.payment.amount,
      currency: record.payment.currency,
    });
    await sendEmail({
      to: record.profile.email,
      subject: email.subject,
      html: email.html,
      type: "payment_approved",
      userId: record.payment.user_id,
      paymentId: record.payment.id,
      subscriptionId: subscription.id,
      dedupeKey: `payment-approved:${record.payment.id}`,
    });
  }

  await logAudit({
    actorId: user.id,
    action: "payment.approved.ui",
    entityType: "payment",
    entityId: record.payment.id,
    details: { subscription_id: subscription.id, admin_role: profile.role },
  });

  revalidatePath("/admin");
  revalidatePath("/admin/payments");
  revalidatePath("/account");
  back(`/admin/payments/${record.payment.id}`, "Payment approved and subscription activated.");
}

export async function rejectPaymentAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = adminNoteSchema.safeParse({
    paymentId: formData.get("paymentId"),
    note: formData.get("note") || "",
  });
  if (!parsed.success) back("/admin/payments", "Invalid payment reference.", "error");

  const record = await getPaymentAndProfile(parsed.data.paymentId);
  if (!record) back("/admin/payments", "Payment not found.", "error");
  if (record.payment.status === "approved") {
    back(`/admin/payments/${record.payment.id}`, "Approved payments cannot be rejected. Revoke the subscription instead.", "error");
  }

  const admin = record.admin;
  const { error } = await admin
    .from("payments")
    .update({
      status: "rejected",
      admin_note: parsed.data.note || "Payment could not be verified.",
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", record.payment.id);

  if (error) back(`/admin/payments/${record.payment.id}`, error.message, "error");

  if (record.profile?.email) {
    const email = paymentRejected({
      name: record.profile.full_name || record.profile.email,
      reason: parsed.data.note || "The payment could not be matched to the receiving account.",
      paymentId: record.payment.id,
    });
    await sendEmail({
      to: record.profile.email,
      subject: email.subject,
      html: email.html,
      type: "payment_rejected",
      userId: record.payment.user_id,
      paymentId: record.payment.id,
      dedupeKey: `payment-rejected:${record.payment.id}:${Date.now()}`,
    });
  }

  await logAudit({
    actorId: user.id,
    action: "payment.rejected",
    entityType: "payment",
    entityId: record.payment.id,
    details: { note: parsed.data.note },
  });

  revalidatePath("/admin");
  revalidatePath("/admin/payments");
  back(`/admin/payments/${record.payment.id}`, "Payment rejected and the customer was notified.");
}

export async function requestInfoAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = adminNoteSchema.safeParse({
    paymentId: formData.get("paymentId"),
    note: formData.get("note") || "",
  });
  if (!parsed.success) back("/admin/payments", "Invalid payment reference.", "error");

  const record = await getPaymentAndProfile(parsed.data.paymentId);
  if (!record) back("/admin/payments", "Payment not found.", "error");
  if (record.payment.status === "approved") {
    back(`/admin/payments/${record.payment.id}`, "This payment is already approved.", "error");
  }

  const { error } = await record.admin
    .from("payments")
    .update({
      status: "info_requested",
      admin_note: parsed.data.note || "Please provide a clearer receipt or confirm the transaction reference.",
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", record.payment.id);

  if (error) back(`/admin/payments/${record.payment.id}`, error.message, "error");

  if (record.profile?.email) {
    const email = infoRequested({
      name: record.profile.full_name || record.profile.email,
      note: parsed.data.note || "Please provide a clearer receipt or confirm the transaction reference.",
      paymentId: record.payment.id,
    });
    await sendEmail({
      to: record.profile.email,
      subject: email.subject,
      html: email.html,
      type: "payment_info_requested",
      userId: record.payment.user_id,
      paymentId: record.payment.id,
      dedupeKey: `payment-info:${record.payment.id}:${Date.now()}`,
    });
  }

  await logAudit({
    actorId: user.id,
    action: "payment.info_requested",
    entityType: "payment",
    entityId: record.payment.id,
    details: { note: parsed.data.note },
  });

  revalidatePath("/admin/payments");
  back(`/admin/payments/${record.payment.id}`, "Information request sent to the customer.");
}

export async function grantSubscriptionAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = grantSchema.safeParse({
    userId: formData.get("userId"),
    plan: formData.get("plan"),
    note: formData.get("note") || "",
  });
  if (!parsed.success) back("/admin/customers", "Check the grant details.", "error");

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("admin_grant_subscription", {
    p_user_id: parsed.data.userId,
    p_admin_id: user.id,
    p_plan: parsed.data.plan,
    p_note: parsed.data.note || null,
  });

  if (error) back(`/admin/customers/${parsed.data.userId}`, error.message, "error");

  const subscription = data as Subscription;
  const { data: profileData } = await admin.from("profiles").select("*").eq("id", parsed.data.userId).maybeSingle();
  const customer = profileData as Profile | null;

  if (customer?.email) {
    const email = manualAccessGranted({
      name: customer.full_name || customer.email,
      plan: subscription.plan,
      expiresAt: subscription.expires_at,
    });
    await sendEmail({
      to: customer.email,
      subject: email.subject,
      html: email.html,
      type: "access_granted",
      userId: customer.id,
      subscriptionId: subscription.id,
      dedupeKey: `access-granted:${subscription.id}`,
    });
  }

  await logAudit({
    actorId: user.id,
    action: "subscription.granted.ui",
    entityType: "subscription",
    entityId: subscription.id,
    details: { user_id: parsed.data.userId, plan: parsed.data.plan, note: parsed.data.note },
  });

  revalidatePath("/admin/customers");
  back(`/admin/customers/${parsed.data.userId}`, "Access granted and the customer was notified.");
}

export async function extendSubscriptionAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = extendSchema.safeParse({
    userId: formData.get("userId"),
    days: formData.get("days"),
    note: formData.get("note") || "",
  });
  if (!parsed.success) back("/admin/customers", "Check the extension details.", "error");

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("admin_extend_subscription", {
    p_user_id: parsed.data.userId,
    p_admin_id: user.id,
    p_days: parsed.data.days,
    p_note: parsed.data.note || null,
  });

  if (error) back(`/admin/customers/${parsed.data.userId}`, error.message, "error");

  const subscription = data as Subscription;
  const { data: profileData } = await admin.from("profiles").select("*").eq("id", parsed.data.userId).maybeSingle();
  const customer = profileData as Profile | null;

  if (customer?.email) {
    const email = manualAccessGranted({
      name: customer.full_name || customer.email,
      plan: subscription.plan,
      expiresAt: subscription.expires_at,
    });
    await sendEmail({
      to: customer.email,
      subject: "Your CargoFlow subscription was extended",
      html: email.html.replace("Your CargoFlow access is ready", "Your CargoFlow subscription was extended"),
      type: "subscription_extended",
      userId: customer.id,
      subscriptionId: subscription.id,
      dedupeKey: `subscription-extended:${subscription.id}:${Date.now()}`,
    });
  }

  await logAudit({
    actorId: user.id,
    action: "subscription.extended.ui",
    entityType: "subscription",
    entityId: subscription.id,
    details: { user_id: parsed.data.userId, days: parsed.data.days, note: parsed.data.note },
  });

  revalidatePath("/admin/customers");
  back(`/admin/customers/${parsed.data.userId}`, "Subscription extended.");
}

export async function setSubscriptionStatusAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = statusSchema.safeParse({
    userId: formData.get("userId"),
    status: formData.get("status"),
    note: formData.get("note") || "",
  });
  if (!parsed.success) back("/admin/customers", "Check the status details.", "error");

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("admin_set_subscription_status", {
    p_user_id: parsed.data.userId,
    p_admin_id: user.id,
    p_status: parsed.data.status,
    p_note: parsed.data.note || null,
  });

  if (error) back(`/admin/customers/${parsed.data.userId}`, error.message, "error");

  const subscription = data as Subscription;
  await logAudit({
    actorId: user.id,
    action: `subscription.${parsed.data.status}.ui`,
    entityType: "subscription",
    entityId: subscription.id,
    details: { user_id: parsed.data.userId, note: parsed.data.note },
  });

  revalidatePath("/admin/customers");
  back(`/admin/customers/${parsed.data.userId}`, `Subscription marked ${parsed.data.status}.`);
}

export async function setCustomerSuspendedAction(formData: FormData) {
  const { user, profile } = await requireAdmin();
  const userId = String(formData.get("userId") || "");
  const suspended = String(formData.get("suspended") || "") === "true";
  if (!/^[0-9a-f-]{36}$/i.test(userId)) back("/admin/customers", "Invalid customer.", "error");
  if (userId === user.id) back("/admin/customers", "You cannot suspend your own account.", "error");

  const admin = createAdminClient();
  const { data: target } = await admin.from("profiles").select("role, email").eq("id", userId).maybeSingle();
  if (!target) back("/admin/customers", "Customer not found.", "error");
  if (target.role === "owner") back("/admin/customers", "Owner accounts cannot be suspended.", "error");
  if (target.role === "admin" && !isOwnerRole(profile.role)) {
    back("/admin/customers", "Only the owner can suspend an admin.", "error");
  }

  const { error } = await admin
    .from("profiles")
    .update({ suspended, updated_at: new Date().toISOString() })
    .eq("id", userId);

  if (error) back(`/admin/customers/${userId}`, error.message, "error");

  await logAudit({
    actorId: user.id,
    action: suspended ? "customer.suspended" : "customer.unsuspended",
    entityType: "profile",
    entityId: userId,
    details: { email: target.email },
  });

  revalidatePath("/admin/customers");
  back(`/admin/customers/${userId}`, suspended ? "Customer suspended." : "Customer reactivated.");
}

export async function verifyBillingCountryAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = billingCountrySchema.safeParse({
    userId: formData.get("userId"),
    countryCode: formData.get("countryCode"),
    verified: formData.get("verified") || true,
  });
  if (!parsed.success) back("/admin/customers", "Check the billing country.", "error");

  const admin = createAdminClient();
  const { error } = await admin
    .from("profiles")
    .update({
      country_code: parsed.data.countryCode,
      billing_country_verified: parsed.data.verified,
      updated_at: new Date().toISOString(),
    })
    .eq("id", parsed.data.userId);

  if (error) back(`/admin/customers/${parsed.data.userId}`, error.message, "error");

  await logAudit({
    actorId: user.id,
    action: "customer.billing_country_verified",
    entityType: "profile",
    entityId: parsed.data.userId,
    details: { country_code: parsed.data.countryCode },
  });

  revalidatePath("/admin/customers");
  back(`/admin/customers/${parsed.data.userId}`, "Billing country updated and marked verified.");
}

export async function updatePriceAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = priceSchema.safeParse({
    countryCode: formData.get("countryCode"),
    monthlyAmount: formData.get("monthlyAmount"),
    yearlyAmount: formData.get("yearlyAmount"),
    currency: formData.get("currency"),
    isActive: formData.get("isActive") === "on" || formData.get("isActive") === "true",
  });
  if (!parsed.success) back("/admin/pricing", "Check the price values.", "error");

  const admin = createAdminClient();
  const { error } = await admin
    .from("country_prices")
    .update({
      monthly_amount: parsed.data.monthlyAmount,
      yearly_amount: parsed.data.yearlyAmount,
      currency: parsed.data.currency,
      is_active: parsed.data.isActive,
      updated_at: new Date().toISOString(),
    })
    .eq("country_code", parsed.data.countryCode);

  if (error) back("/admin/pricing", error.message, "error");

  await logAudit({
    actorId: user.id,
    action: "pricing.updated",
    entityType: "country_price",
    entityId: parsed.data.countryCode,
    details: {
      monthly: parsed.data.monthlyAmount,
      yearly: parsed.data.yearlyAmount,
      currency: parsed.data.currency,
      active: parsed.data.isActive,
    },
  });

  revalidatePath("/admin/pricing");
  revalidatePath("/");
  back("/admin/pricing", `${parsed.data.countryCode} pricing updated.`);
}

export async function updatePaymentAccountAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = paymentAccountSchema.safeParse({
    id: formData.get("id"),
    label: formData.get("label"),
    accountTitle: formData.get("accountTitle") || "",
    accountNumber: formData.get("accountNumber") || "",
    bankName: formData.get("bankName") || "",
    iban: formData.get("iban") || "",
    swift: formData.get("swift") || "",
    bankAddress: formData.get("bankAddress") || "",
    instructions: formData.get("instructions") || "",
    isActive: formData.get("isActive") === "on" || formData.get("isActive") === "true",
  });
  if (!parsed.success) back("/admin/accounts", "Check the account details.", "error");

  const admin = createAdminClient();
  const { error } = await admin
    .from("payment_accounts")
    .update({
      label: parsed.data.label,
      account_title: parsed.data.accountTitle || null,
      account_number: parsed.data.accountNumber || null,
      bank_name: parsed.data.bankName || null,
      iban: parsed.data.iban || null,
      swift: parsed.data.swift || null,
      bank_address: parsed.data.bankAddress || null,
      instructions: parsed.data.instructions || null,
      is_active: parsed.data.isActive,
      updated_at: new Date().toISOString(),
    })
    .eq("id", parsed.data.id);

  if (error) back("/admin/accounts", error.message, "error");

  await logAudit({
    actorId: user.id,
    action: "payment_account.updated",
    entityType: "payment_account",
    entityId: parsed.data.id,
    details: { label: parsed.data.label, active: parsed.data.isActive },
  });

  revalidatePath("/admin/accounts");
  revalidatePath("/");
  back("/admin/accounts", "Payment account updated.");
}

export async function updateAdminSettingsAction(formData: FormData) {
  const { user } = await requireAdmin();
  const parsed = settingsSchema.safeParse({ adminEmail: formData.get("adminEmail") });
  if (!parsed.success) back("/admin/settings", "Enter a valid admin notification email.", "error");

  const admin = createAdminClient();
  const { error } = await admin.from("app_settings").upsert({
    key: "admin_notification_email",
    value: { email: parsed.data.adminEmail },
    updated_at: new Date().toISOString(),
    updated_by: user.id,
  });

  if (error) back("/admin/settings", error.message, "error");

  await logAudit({
    actorId: user.id,
    action: "settings.admin_email_updated",
    entityType: "app_settings",
    entityId: "admin_notification_email",
    details: { email: parsed.data.adminEmail },
  });

  revalidatePath("/admin/settings");
  back("/admin/settings", "Admin notification email saved.");
}
