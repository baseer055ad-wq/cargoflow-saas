import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("business_payment_accounts")
    .select("*")
    .eq("user_id", context.user.id)
    .order("sort_order", { ascending: true });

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

  // Verify business settings exist
  const { data: settings } = await supabase
    .from("business_settings")
    .select("id")
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!settings) {
    return NextResponse.json({ error: "Business settings not configured" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("business_payment_accounts")
    .insert({
      user_id: context.user.id,
      business_settings_id: settings.id,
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
      currencies: body.currencies || [],
      instructions: body.instructions,
      is_active: body.is_active ?? true,
      sort_order: body.sort_order || 0,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}