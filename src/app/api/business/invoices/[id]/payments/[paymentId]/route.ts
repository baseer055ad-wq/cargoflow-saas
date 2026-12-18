import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function rpcErrorStatus(code: string | undefined): number {
  switch (code) {
    case "not_found": return 404;
    case "forbidden": return 403;
    case "subscription_required":
    case "subscription_pending": return 403;
    case "auth_required": return 401;
    case "already_verified":
    case "rejected_cannot_verify":
    case "not_deletable":
    case "concurrent_modification":
    case "ledger_mismatch": return 409;
    case "validation": return 400;
    default: return 500;
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> }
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

  const { id, paymentId } = await params;
  const body = await request.json();
  const supabase = await createClient();

  if (body.status && !["verified", "rejected", "pending"].includes(body.status)) {
    return NextResponse.json({ error: "Invalid payment status" }, { status: 400 });
  }

  // Scope the payment to this invoice and the signed-in owner. The RPC also
  // verifies ownership and locks both payment and invoice rows.
  const { data: existingPayment } = await supabase
    .from("invoice_payments")
    .select("*")
    .eq("id", paymentId)
    .eq("invoice_id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!existingPayment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  if (body.status === "verified") {
    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      "verify_invoice_payment",
      { p_payment_id: paymentId, p_admin_note: body.admin_note ?? null }
    );

    if (rpcError) {
      return NextResponse.json({ error: rpcError.message }, { status: 500 });
    }
    if (!rpcResult?.success) {
      return NextResponse.json(
        { error: rpcResult?.error || "Failed to verify payment", code: rpcResult?.code },
        { status: rpcErrorStatus(rpcResult?.code) }
      );
    }

    try {
      await logAudit({
        actorId: context.user.id,
        action: "payment_verified",
        entityType: "invoice_payment",
        entityId: paymentId,
        details: {
          invoice_id: id,
          payment_number: rpcResult.payment?.payment_number,
          amount: rpcResult.payment?.amount,
          payment_method: rpcResult.payment?.payment_method,
          new_remaining_balance: rpcResult.remaining_balance,
          invoice_payment_status: rpcResult.invoice_status,
        },
      });
    } catch {
      // Audit logging must not fail a committed verification.
    }

    return NextResponse.json({
      data: rpcResult.payment,
      receipt: rpcResult.receipt,
      invoice_status: rpcResult.invoice_status,
      remaining_balance: rpcResult.remaining_balance,
    });
  }

  if (body.status === "rejected") {
    if (existingPayment.status === "verified") {
      return NextResponse.json(
        { error: "Verified payments are permanent financial records and cannot be rejected. Create a correction instead." },
        { status: 409 }
      );
    }
    if (existingPayment.status === "rejected") {
      return NextResponse.json({ error: "Payment is already rejected" }, { status: 409 });
    }

    // Rejection is a guarded non-financial transition: only pending -> rejected,
    // only admin_note may be supplied. Triggers enforce the same rule.
    const { data: payment, error } = await supabase
      .from("invoice_payments")
      .update({ status: "rejected", admin_note: body.admin_note ?? null })
      .eq("id", paymentId)
      .eq("invoice_id", id)
      .eq("user_id", context.user.id)
      .eq("status", "pending")
      .select()
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!payment) {
      return NextResponse.json({ error: "Payment could not be rejected (status changed)" }, { status: 409 });
    }

    try {
      await logAudit({
        actorId: context.user.id,
        action: "payment_rejected",
        entityType: "invoice_payment",
        entityId: paymentId,
        details: {
          invoice_id: id,
          payment_number: payment.payment_number,
          amount: payment.amount,
          payment_method: payment.payment_method,
          admin_note: body.admin_note,
        },
      });
    } catch {
      // Audit logging must not fail the committed rejection.
    }

    return NextResponse.json({ data: payment });
  }

  // "pending" (or omitted status) is a no-op read: recorded payments never move
  // backwards and financial fields are immutable.
  return NextResponse.json({ data: existingPayment });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> }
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

  const { id, paymentId } = await params;
  const supabase = await createClient();

  const { data: existingPayment } = await supabase
    .from("invoice_payments")
    .select("*")
    .eq("id", paymentId)
    .eq("invoice_id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!existingPayment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    "delete_invoice_payment",
    { p_payment_id: paymentId }
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message }, { status: 500 });
  }
  if (!rpcResult?.success) {
    return NextResponse.json(
      { error: rpcResult?.error || "Failed to delete payment", code: rpcResult?.code },
      { status: rpcErrorStatus(rpcResult?.code) }
    );
  }

  try {
    await logAudit({
      actorId: context.user.id,
      action: "payment_deleted",
      entityType: "invoice_payment",
      entityId: paymentId,
      details: {
        invoice_id: id,
        payment_number: existingPayment.payment_number,
        amount: existingPayment.amount,
        payment_method: existingPayment.payment_method,
        status: existingPayment.status,
      },
    });
  } catch {
    // Audit logging must not fail the committed deletion.
  }

  return NextResponse.json({ success: true });
}
