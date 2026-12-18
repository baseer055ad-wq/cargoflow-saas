import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(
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

  const { data, error } = await supabase
    .from("business_payment_accounts")
    .update({
      method: body.method,
      label: body.label,
      account_title: body.account_title,
      account_number: body.account_number,
      bank_name: body.bank_name,
      iban: body.iban,
      swift: body.swift,
      bank_address: body.bank_address,
      easypaisa_account_holder: body.easypaisa_account_holder,
      easypaisa_mobile_number: body.easypaisa_mobile_number,
      tron_wallet_address: body.tron_wallet_address,
      currencies: body.currencies,
      instructions: body.instructions,
      is_active: body.is_active,
      sort_order: body.sort_order,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", context.user.id)
    .select()
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: "Payment account not found" }, { status: 404 });
  }

  return NextResponse.json({ data });
}

export async function DELETE(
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

  const { error } = await supabase
    .from("business_payment_accounts")
    .delete()
    .eq("id", id)
    .eq("user_id", context.user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}