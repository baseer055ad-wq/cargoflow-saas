import { NextResponse, type NextRequest } from "next/server";

import { logAudit } from "@/lib/audit";
import { adminPaymentSubmitted, customerPaymentSubmitted } from "@/lib/email-templates";
import { getAdminNotificationEmail, sendEmail } from "@/lib/email";
import { rateLimitForCurrentIp } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Payment, PaymentAccount, Profile } from "@/lib/types";
import { formatMoney, planLabel } from "@/lib/utils";
import { paymentSchema } from "@/lib/validation";

export const runtime = "nodejs";

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
};

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  }

  const allowed = await rateLimitForCurrentIp(`payment-submit:${user.id}`, 12, 3_600, { failOpen: true });
  if (!allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many payment submissions. Please wait and try again." },
      { status: 429 },
    );
  }

  const admin = createAdminClient();
  const { data: paymentData, error: paymentError } = await admin
    .from("payments")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (paymentError || !paymentData) {
    return NextResponse.json({ ok: false, error: "Payment order not found." }, { status: 404 });
  }

  const payment = paymentData as Payment;
  if (payment.status !== "draft" && payment.status !== "info_requested") {
    return NextResponse.json(
      { ok: false, error: "This payment is no longer editable. Refresh the page to see its status." },
      { status: 409 },
    );
  }
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid form submission." }, { status: 400 });
  }

  const parsed = paymentSchema.safeParse({
    paymentId: id,
    senderName: formData.get("senderName"),
    paymentMethod: formData.get("paymentMethod"),
    amount: payment.amount,
    transactionId: formData.get("transactionId"),
    paymentDate: formData.get("paymentDate"),
  });

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Check the payment details." },
      { status: 400 },
    );
  }

  const expectedMethods =
    payment.currency === "PKR" ? ["easypaisa", "mcb"] : ["international"];
  if (!expectedMethods.includes(parsed.data.paymentMethod)) {
    return NextResponse.json(
      { ok: false, error: "That payment method does not match this order." },
      { status: 400 },
    );
  }

  const { data: accountData } = await admin
    .from("payment_accounts")
    .select("*")
    .eq("method", parsed.data.paymentMethod)
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .limit(1)
    .maybeSingle();
  const account = accountData as PaymentAccount | null;
  if (
    !account ||
    (parsed.data.paymentMethod === "international" && !account.iban && !account.account_number)
  ) {
    return NextResponse.json(
      { ok: false, error: "This payment method is not available yet. Please contact support." },
      { status: 400 },
    );
  }

  const receipt = formData.get("receipt");
  if (!(receipt instanceof File) || receipt.size === 0) {
    return NextResponse.json({ ok: false, error: "Attach your payment receipt." }, { status: 400 });
  }
  if (receipt.size > MAX_RECEIPT_BYTES) {
    return NextResponse.json({ ok: false, error: "The receipt must be 5 MB or smaller." }, { status: 400 });
  }
  const extension = ALLOWED_TYPES[receipt.type];
  if (!extension) {
    return NextResponse.json({ ok: false, error: "Receipt must be a JPG, PNG or PDF file." }, { status: 400 });
  }

  const { data: profileData } = await admin.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const profile = profileData as Profile | null;
  if (!profile) {
    return NextResponse.json({ ok: false, error: "Your profile could not be loaded." }, { status: 400 });
  }
  if (profile.suspended) {
    return NextResponse.json({ ok: false, error: "Your account is suspended. Contact support." }, { status: 403 });
  }

  const path = `${user.id}/${payment.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
  const bytes = new Uint8Array(await receipt.arrayBuffer());

  const { error: uploadError } = await admin.storage.from("receipts").upload(path, bytes, {
    contentType: receipt.type,
    cacheControl: "3600",
    upsert: false,
  });

  if (uploadError) {
    console.error("Receipt upload failed", uploadError.message);
    return NextResponse.json(
      { ok: false, error: "Could not store the receipt. Please try a smaller file or contact support." },
      { status: 500 },
    );
  }

  const { error: updateError } = await admin
    .from("payments")
    .update({
      sender_name: parsed.data.senderName,
      payment_method: parsed.data.paymentMethod,
      transaction_id: parsed.data.transactionId,
      payment_date: parsed.data.paymentDate,
      receipt_path: path,
      status: "pending",
      admin_note: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id)
    .eq("user_id", user.id)
    .in("status", ["draft", "info_requested"]);

  if (updateError) {
    await admin.storage.from("receipts").remove([path]);
    const duplicate = updateError.message.toLowerCase().includes("duplicate") || updateError.code === "23505";
    return NextResponse.json(
      {
        ok: false,
        error: duplicate
          ? "That transaction ID has already been submitted. Check your receipt or contact support."
          : "Could not save your payment details. Please try again.",
      },
      { status: 409 },
    );
  }

  if (payment.receipt_path && payment.receipt_path !== path) {
    await admin.storage.from("receipts").remove([payment.receipt_path]);
  }

  await logAudit({
    actorId: user.id,
    action: "payment.submitted",
    entityType: "payment",
    entityId: payment.id,
    details: {
      plan: payment.plan,
      amount: payment.amount,
      currency: payment.currency,
      method: parsed.data.paymentMethod,
      transaction_id: parsed.data.transactionId,
    },
  });

  const customerEmail = customerPaymentSubmitted({
    name: profile.full_name || profile.email,
    plan: payment.plan,
    amount: payment.amount,
    currency: payment.currency,
    transactionId: parsed.data.transactionId,
    method: parsed.data.paymentMethod,
  });

  const adminEmailAddress = await getAdminNotificationEmail();
  const adminEmail = adminPaymentSubmitted({
    paymentId: payment.id,
    customerName: profile.full_name || "Customer",
    companyName: profile.company_name || "—",
    email: profile.email,
    phone: profile.phone || "—",
    countryCode: payment.country_code,
    plan: payment.plan,
    amount: payment.amount,
    currency: payment.currency,
    method: parsed.data.paymentMethod,
    transactionId: parsed.data.transactionId,
    paymentDate: parsed.data.paymentDate,
  });

  await Promise.allSettled([
    sendEmail({
      to: profile.email,
      subject: customerEmail.subject,
      html: customerEmail.html,
      type: "payment_submitted_customer",
      userId: user.id,
      paymentId: payment.id,
      dedupeKey: `payment-submitted-customer:${payment.id}:${Date.now()}`,
    }),
    sendEmail({
      to: adminEmailAddress,
      subject: adminEmail.subject,
      html: adminEmail.html,
      type: "payment_submitted_admin",
      userId: user.id,
      paymentId: payment.id,
      dedupeKey: `payment-submitted-admin:${payment.id}:${Date.now()}`,
    }),
  ]);

  return NextResponse.json({
    ok: true,
    redirect: `/account/payments?submitted=1`,
    message: `Payment of ${formatMoney(payment.amount, payment.currency)} for ${planLabel(payment.plan)} submitted for verification.`,
  });
}
