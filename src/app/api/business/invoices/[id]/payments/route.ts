import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";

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
    .order("payment_date", { ascending: false });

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

  const { id } = await params;
  const body = await request.json();
  const supabase = await createClient();

  // Verify invoice ownership and get details
  const { data: invoice } = await supabase
    .from("sales_invoices")
    .select("*")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // Get next payment number
  const { data: paymentNumberData } = await supabase
    .rpc("get_next_payment_number", { p_business_settings_id: invoice.business_settings_id });

  const payment_number = paymentNumberData || `PAY-${String(Date.now()).slice(-5)}`;

  // Calculate customer balance before
  const customer_balance_before = invoice.remaining_balance + invoice.amount_paid;

  const paymentData: any = {
    user_id: context.user.id,
    business_settings_id: invoice.business_settings_id,
    invoice_id: id,
    payment_number,
    payment_date: body.payment_date || new Date().toISOString().split("T")[0],
    amount: body.amount,
    payment_method: body.payment_method,
    transaction_reference: body.transaction_reference,
    status: "pending",
    customer_balance_before,
  };

  // TRON specific fields
  if (body.payment_method === "tron") {
    paymentData.tron_tx_id = body.tron_tx_id;
    paymentData.tron_amount_trx = body.tron_amount_trx;
    paymentData.tron_exchange_rate = body.tron_exchange_rate;
    paymentData.tron_exchange_rate_timestamp = body.tron_exchange_rate_timestamp || new Date().toISOString();
  }

  const { data: payment, error } = await supabase
    .from("invoice_payments")
    .insert(paymentData)
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data: payment });
}