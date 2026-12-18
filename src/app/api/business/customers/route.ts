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
    .from("business_customers")
    .select("*")
    .eq("user_id", context.user.id)
    .order("customer_name", { ascending: true });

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
    .from("business_customers")
    .insert({
      user_id: context.user.id,
      business_settings_id: settings.id,
      customer_name: body.customer_name,
      company_name: body.company_name,
      address: body.address,
      city: body.city,
      country: body.country,
      phone: body.phone,
      email: body.email,
      customer_reference: body.customer_reference,
      tax_registration: body.tax_registration,
      notes: body.notes,
      is_favorite: body.is_favorite ?? false,
      party_id: body.party_id,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}