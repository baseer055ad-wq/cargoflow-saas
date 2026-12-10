import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("business_settings")
    .select("*")
    .eq("user_id", context.user.id)
    .maybeSingle();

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

  // Check if settings already exist
  const { data: existing } = await supabase
    .from("business_settings")
    .select("id")
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (existing) {
    return NextResponse.json({ error: "Business settings already exist. Use PATCH to update." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("business_settings")
    .insert({
      user_id: context.user.id,
      business_name: body.business_name,
      business_address: body.business_address,
      phone: body.phone,
      email: body.email,
      website: body.website,
      tax_registration_number: body.tax_registration_number,
      business_registration_number: body.business_registration_number,
      authorised_signatory_name: body.authorised_signatory_name,
      authorised_signatory_title: body.authorised_signatory_title,
      default_currency: body.default_currency || "PKR",
      invoice_prefix: body.invoice_prefix || "INV",
      tax_enabled: body.tax_enabled ?? true,
      default_tax_percentage: body.default_tax_percentage || 0,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function PATCH(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("business_settings")
    .update({
      business_name: body.business_name,
      company_logo_path: body.company_logo_path,
      business_address: body.business_address,
      phone: body.phone,
      email: body.email,
      website: body.website,
      tax_registration_number: body.tax_registration_number,
      business_registration_number: body.business_registration_number,
      authorised_signatory_name: body.authorised_signatory_name,
      authorised_signatory_title: body.authorised_signatory_title,
      company_stamp_path: body.company_stamp_path,
      default_currency: body.default_currency,
      invoice_prefix: body.invoice_prefix,
      invoice_number_format: body.invoice_number_format,
      tax_enabled: body.tax_enabled,
      default_tax_percentage: body.default_tax_percentage,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", context.user.id)
    .select()
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}