import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";
import { logAudit } from "@/lib/audit";
import { isValidCalendarDate, isFutureDate, resolveWorkspaceTimeZone, todayInTimeZone } from "@/lib/business/dates";
import {
  PAYMENT_AMOUNT_MAX,
  PAYMENT_IDEMPOTENCY_KEY_MAX_LENGTH,
  PAYMENT_NOTES_MAX_LENGTH,
  PAYMENT_REFERENCE_MAX_LENGTH,
  countCharacters,
  getPaymentMethodLabel,
  hasControlCharacters,
  isValidPaymentMethod,
  normalizePaymentMethod,
  requiresPaymentReference,
  roundPaymentAmount,
} from "@/lib/business/payment-methods";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
  }

  const { id } = await params;
  const supabase = await createClient();

  // Verify invoice ownership
  const { data: invoice } = await supabase
    .from("sales_invoices")
    .select("id, business_settings_id")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  const { data, error } = await supabase
    .from("invoice_payments")
    .select("*")
    .eq("invoice_id", id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
  }

  const { id } = await params;
  const body = await request.json();
  const supabase = await createClient();

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Invalid payment payload", code: "validation" },
      { status: 400 }
    );
  }

  // Verify invoice ownership and get business settings for timezone resolution
  const { data: invoice } = await supabase
    .from("sales_invoices")
    .select("id, business_settings_id, currency")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // Get business settings (includes optional workspace timezone) and profile country fallback
  const { data: settings } = await supabase
    .from("business_settings")
    .select("*")
    .eq("id", invoice.business_settings_id)
    .maybeSingle();

  const { data: profile } = await supabase
    .from("profiles")
    .select("country_code")
    .eq("id", context.user.id)
    .maybeSingle();

  // Validate amount before RPC (defence in depth; RPC validates again).
  // Mirrors Migration 0010: numeric > 0, rounds to 2 decimals, numeric(14,2) max.
  const rawAmount = body.amount;
  const numericAmount =
    typeof rawAmount === "number"
      ? rawAmount
      : typeof rawAmount === "string" && rawAmount.trim() !== ""
        ? Number(rawAmount.trim())
        : NaN;
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return NextResponse.json(
      { error: "Payment amount must be a finite number greater than 0", code: "validation" },
      { status: 400 }
    );
  }
  const roundedAmount = roundPaymentAmount(numericAmount);
  if (!Number.isFinite(roundedAmount) || roundedAmount <= 0) {
    return NextResponse.json(
      { error: "Payment amount must round to a value greater than 0", code: "validation" },
      { status: 400 }
    );
  }
  if (roundedAmount > PAYMENT_AMOUNT_MAX) {
    return NextResponse.json(
      { error: "Payment amount exceeds the maximum allowed value (999999999999.99)", code: "validation" },
      { status: 400 }
    );
  }

  // Validate payment method against the canonical seven-method list
  const method = normalizePaymentMethod(body.payment_method);
  if (!method) {
    return NextResponse.json(
      { error: "Payment method is required", code: "validation" },
      { status: 400 }
    );
  }
  if (!isValidPaymentMethod(method)) {
    return NextResponse.json(
      { error: "Unsupported payment method", code: "validation" },
      { status: 400 }
    );
  }

  // SQL requires these optional payload fields to be text (or null) when present.
  for (const key of ["transaction_reference", "notes", "tron_tx_id", "idempotency_key"] as const) {
    if (body[key] !== undefined && body[key] !== null && typeof body[key] !== "string") {
      return NextResponse.json(
        { error: "Reference, notes, TRON ID and idempotency key must be text", code: "validation" },
        { status: 400 }
      );
    }
  }

  // Non-cash methods require a transaction/reference identifier
  const transactionReference =
    typeof body.transaction_reference === "string" ? body.transaction_reference.trim() : "";
  if (requiresPaymentReference(method) && !transactionReference) {
    return NextResponse.json(
      {
        error: `Transaction reference is required for ${getPaymentMethodLabel(method)} payments`,
        code: "validation",
      },
      { status: 400 }
    );
  }
  if (countCharacters(transactionReference) > PAYMENT_REFERENCE_MAX_LENGTH) {
    return NextResponse.json(
      { error: "Transaction reference must be 200 characters or fewer", code: "validation" },
      { status: 400 }
    );
  }
  if (hasControlCharacters(transactionReference)) {
    return NextResponse.json(
      { error: "Transaction reference cannot contain control characters", code: "validation" },
      { status: 400 }
    );
  }

  // Validate payment_date before RPC to prevent future dates (timezone-aware).
  // Priority: workspace timezone > profile country > invoice currency > UTC.
  const timeZone = resolveWorkspaceTimeZone({
    businessTimeZone: settings?.timezone,
    currency: invoice.currency,
    userCountryCode: profile?.country_code,
  });
  const paymentDate = body.payment_date;
  const hasPaymentDate = paymentDate !== undefined && paymentDate !== null;
  if (hasPaymentDate) {
    if (typeof paymentDate !== "string" || !isValidCalendarDate(paymentDate)) {
      return NextResponse.json(
        { error: "Invalid payment date format (use YYYY-MM-DD)", code: "validation" },
        { status: 400 }
      );
    }
    if (isFutureDate(paymentDate, timeZone)) {
      return NextResponse.json(
        { error: "Payment date cannot be in the future", code: "validation" },
        { status: 400 }
      );
    }
  }

  // Internal payment notes: private to the business, never copied to receipts.
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  if (countCharacters(notes) > PAYMENT_NOTES_MAX_LENGTH) {
    return NextResponse.json(
      { error: "Notes must be 2000 characters or fewer", code: "validation" },
      { status: 400 }
    );
  }

  // Idempotency: accept the standard Idempotency-Key header or a body field.
  // Replaying the same key with the same request returns the original payment;
  // reusing it with a different payload returns 409 idempotency_conflict.
  let idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
  if (!idempotencyKey) {
    const headerKey = request.headers.get("Idempotency-Key") || request.headers.get("idempotency-key");
    if (headerKey) idempotencyKey = headerKey.trim();
  }
  if (idempotencyKey && countCharacters(idempotencyKey) > PAYMENT_IDEMPOTENCY_KEY_MAX_LENGTH) {
    return NextResponse.json(
      { error: "Idempotency key must be 200 characters or fewer", code: "validation" },
      { status: 400 }
    );
  }

  const payload: Record<string, unknown> = { ...body };
  payload.payment_method = method;
  payload.transaction_reference = transactionReference;
  payload.amount = roundedAmount;
  payload.notes = notes || null;
  payload.payment_date = hasPaymentDate ? paymentDate : todayInTimeZone(timeZone);
  if (idempotencyKey) payload.idempotency_key = idempotencyKey;
  else delete payload.idempotency_key;
  if (
    method === "tron" &&
    (payload.tron_tx_id === undefined ||
      payload.tron_tx_id === null ||
      (typeof payload.tron_tx_id === "string" && payload.tron_tx_id.trim() === ""))
  ) {
    payload.tron_tx_id = transactionReference;
  }

  // One atomic transaction: invoice lock, ledger update, payment number,
  // payment row, receipt (cash) and customer balance. Validation and
  // authorization all happen inside the RPC before any write.
  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    "record_invoice_payment",
    { p_invoice_id: id, p_payload: payload }
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message }, { status: 500 });
  }

  if (!rpcResult?.success) {
    const code = rpcResult?.code as string | undefined;
    let errorMessage = rpcResult?.error || "Failed to record payment";
    // Pre-migration-0010 databases reject card/JazzCash in the RPC; give a clear
    // actionable message instead of the raw enum list.
    if (
      code === "validation" &&
      /payment_method must be one of/.test(errorMessage) &&
      (method === "debit_credit_card" || method === "jazzcash")
    ) {
      errorMessage = `${getPaymentMethodLabel(method)} is not yet enabled on this workspace. Database migration 0010 (pending approval) must be applied before this payment method can be recorded.`;
    }
    const status =
      code === "not_found" ? 404 :
      code === "forbidden" ? 403 :
      code === "subscription_required" || code === "subscription_pending" ? 403 :
      code === "auth_required" ? 401 :
      code === "idempotency_conflict" || code === "concurrent_modification" || code === "ledger_mismatch" ? 409 :
      code === "validation" ? 400 :
      500;
    return NextResponse.json(
      { error: errorMessage, code },
      { status }
    );
  }

  const payment = rpcResult.payment;

  // Audit logging is best-effort: the payment is already committed atomically.
  try {
    if (!rpcResult.idempotent_replay) {
      await logAudit({
        actorId: context.user.id,
        action: "payment_created",
        entityType: "invoice_payment",
        entityId: payment.id,
        details: {
          invoice_id: id,
          payment_number: payment.payment_number,
          amount: payment.amount,
          payment_method: payment.payment_method,
          status: payment.status,
          auto_confirm: rpcResult.auto_confirmed,
          idempotency_key: payload.idempotency_key ?? null,
        },
      });
      if (rpcResult.auto_confirmed) {
        await logAudit({
          actorId: context.user.id,
          action: "payment_auto_confirmed",
          entityType: "invoice_payment",
          entityId: payment.id,
          details: {
            invoice_id: id,
            payment_number: payment.payment_number,
            amount: payment.amount,
            payment_method: payment.payment_method,
          },
        });
      }
    }
  } catch {
    // Never fail a committed payment because of an audit-log write.
  }

  return NextResponse.json({
    data: payment,
    receipt: rpcResult.receipt,
    auto_confirmed: rpcResult.auto_confirmed,
    idempotent_replay: rpcResult.idempotent_replay === true,
  });
}