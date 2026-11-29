"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { getPaymentAccounts, getPriceForCountry, resolveBillingCountry } from "@/lib/pricing";
import { createAdminClient } from "@/lib/supabase/admin";

export async function startPaymentAction(formData: FormData) {
  const { user, profile } = await requireUser("/subscribe");
  const plan = String(formData.get("plan") || "");
  if (plan !== "monthly" && plan !== "yearly") {
    redirect("/subscribe?error=Choose%20a%20valid%20plan.");
  }

  if (profile.suspended) {
    redirect("/account?error=Your%20account%20is%20suspended.%20Contact%20support.");
  }

  const billingCountry = await resolveBillingCountry(profile);
  const price = await getPriceForCountry(billingCountry);
  const amount = plan === "yearly" ? Number(price.yearly_amount) : Number(price.monthly_amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    redirect("/subscribe?error=Pricing%20is%20not%20configured%20for%20your%20region.%20Contact%20support.");
  }

  const paymentMethod = price.currency === "PKR" ? "easypaisa" : "international";
  if (paymentMethod === "international") {
    const accounts = await getPaymentAccounts("international");
    const configured = accounts.some((account) => Boolean(account.iban || account.account_number));
    if (!configured) {
      redirect("/support?topic=international-payment");
    }
  }

  const admin = createAdminClient();

  const { data: pending } = await admin
    .from("payments")
    .select("id")
    .eq("user_id", user.id)
    .in("status", ["draft", "pending", "info_requested"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (pending?.id) {
    redirect(`/checkout/payment?id=${pending.id}`);
  }

  const { data, error } = await admin
    .from("payments")
    .insert({
      user_id: user.id,
      plan,
      country_code: price.country_code,
      currency: price.currency,
      amount,
      payment_method: paymentMethod,
      status: "draft",
    })
    .select("id")
    .single();

  if (error || !data) {
    redirect(`/subscribe?error=${encodeURIComponent(error?.message || "Could not create your order.")}`);
  }

  await logAudit({
    actorId: user.id,
    action: "payment.draft_created",
    entityType: "payment",
    entityId: data.id,
    details: { plan, amount, currency: price.currency, country: price.country_code },
  });

  revalidatePath("/account");
  redirect(`/checkout/payment?id=${data.id}`);
}
