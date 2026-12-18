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
    .from("business_products")
    .select("*")
    .eq("user_id", context.user.id)
    .eq("is_active", true)
    .order("product_name", { ascending: true });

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
    .from("business_products")
    .insert({
      user_id: context.user.id,
      business_settings_id: settings.id,
      product_name: body.product_name,
      description: body.description,
      sku: body.sku,
      barcode: body.barcode,
      unit: body.unit || "PCS",
      unit_price: body.unit_price || 0,
      currency: body.currency || "PKR",
      tax_percentage: body.tax_percentage || 0,
      is_active: body.is_active ?? true,
      is_favorite: body.is_favorite ?? false,
      product_id: body.product_id,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}