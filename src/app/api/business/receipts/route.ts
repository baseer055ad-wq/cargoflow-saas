import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const invoice_id = searchParams.get("invoice_id");
  const payment_id = searchParams.get("payment_id");

  const supabase = await createClient();
  let query = supabase
    .from("payment_receipts")
    .select("*")
    .eq("user_id", context.user.id)
    .order("receipt_date", { ascending: false });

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

  const body = await request.json();
  const supabase = await createClient();

  // Verify invoice ownership
  const { data: invoice } = await supabase
    .from("sales_invoices")
    .select("id, business_settings_id, customer_name, remaining_balance, authorised_signatory_name")
    .eq("id", body.invoice_id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // Verify payment ownership
  const { data: payment } = await supabase
    .from("invoice_payments")
    .select("id, amount, payment_method, transaction_reference, payment_date")
    .eq("id", body.payment_id)
    .eq("invoice_id", body.invoice_id)
    .maybeSingle();

  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  // Get next receipt number
  const { data: receiptNumberData } = await supabase
    .rpc("get_next_receipt_number", { p_business_settings_id: invoice.business_settings_id });

  const receipt_number = receiptNumberData || `RCT-${String(Date.now()).slice(-5)}`;

  const { data, error } = await supabase
    .from("payment_receipts")
    .insert({
      user_id: context.user.id,
      business_settings_id: invoice.business_settings_id,
      invoice_id: body.invoice_id,
      payment_id: body.payment_id,
      receipt_number,
      receipt_date: body.receipt_date || new Date().toISOString().split("T")[0],
      customer_name: invoice.customer_name,
      amount_received: payment.amount,
      payment_method: payment.payment_method,
      transaction_reference: payment.transaction_reference,
      remaining_balance: invoice.remaining_balance,
      authorised_signatory: invoice.authorised_signatory_name,
      notes: body.notes,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}