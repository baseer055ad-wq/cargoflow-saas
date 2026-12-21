import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
  }

  const { searchParams } = new URL(request.url);
  const invoice_id = searchParams.get("invoice_id");
  const payment_id = searchParams.get("payment_id");

  const supabase = await createClient();
  let query = supabase
    .from("payment_receipts")
    .select("*")
    .eq("user_id", context.user.id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (invoice_id) {
    query = query.eq("invoice_id", invoice_id);
  }
  if (payment_id) {
    query = query.eq("payment_id", payment_id);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function POST(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
  }

  const body = await request.json();
  const supabase = await createClient();

  if (!body.payment_id) {
    return NextResponse.json({ error: "payment_id is required" }, { status: 400 });
  }

  // Scope the payment to the signed-in owner and (when supplied) the invoice.
  // The RPC re-checks all of this under row locks and only issues receipts for
  // verified payments, with one receipt per payment guaranteed by a unique index.
  const { data: payment } = await supabase
    .from("invoice_payments")
    .select("id, invoice_id, user_id")
    .eq("id", body.payment_id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }
  if (body.invoice_id && payment.invoice_id !== body.invoice_id) {
    return NextResponse.json({ error: "Payment does not belong to this invoice" }, { status: 400 });
  }

  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    "create_invoice_receipt",
    {
      p_payment_id: body.payment_id,
      p_notes: body.notes ?? null,
      p_receipt_date: body.receipt_date || null,
    }
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message }, { status: 500 });
  }
  if (!rpcResult?.success) {
    const code = rpcResult?.code as string | undefined;
    const status =
      code === "not_found" ? 404 :
      code === "forbidden" ? 403 :
      code === "subscription_required" || code === "subscription_pending" ? 403 :
      code === "auth_required" ? 401 :
      code === "receipt_exists" || code === "concurrent_modification" || code === "ledger_mismatch" ? 409 :
      code === "validation" ? 400 :
      500;
    return NextResponse.json(
      {
        error: rpcResult?.error || "Failed to generate receipt",
        code,
        ...(rpcResult?.existing_receipt_id ? { existing_receipt_id: rpcResult.existing_receipt_id } : {}),
      },
      { status }
    );
  }

  return NextResponse.json({ data: rpcResult.receipt });
}