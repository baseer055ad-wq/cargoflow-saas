import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";
import { isValidTimeZone } from "@/lib/business/dates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function isMissingTimezoneColumn(message?: string): boolean {
  if (!message || !/timezone/i.test(message)) return false;
  return /(does not exist|could not find|schema cache|unknown column)/i.test(message);
}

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

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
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

  // Workspace timezone (Migration 0010). Accept only valid IANA identifiers;
  // if the column is not present yet (pre-migration staging), save the rest
  // unchanged instead of failing the request.
  let timezone: string | null | undefined = undefined;
  if (Object.prototype.hasOwnProperty.call(body, "timezone")) {
    if (body.timezone === null || body.timezone === "") {
      timezone = null;
    } else if (typeof body.timezone === "string" && isValidTimeZone(body.timezone)) {
      timezone = body.timezone;
    } else {
      return NextResponse.json({ error: "Invalid workspace timezone" }, { status: 400 });
    }
  }

  const baseInsert: Record<string, unknown> = {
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
  };
  const runInsert = async (includeTimezone: boolean) =>
    supabase
      .from("business_settings")
      .insert({
        ...baseInsert,
        ...(includeTimezone && timezone !== undefined ? { timezone } : {}),
      })
      .select()
      .single();

  let { data, error } = await runInsert(timezone !== undefined);

  // Pre-migration (0010) database: timezone column absent → retry without it.
  if (error && timezone !== undefined && isMissingTimezoneColumn(error.message)) {
    ({ data, error } = await runInsert(false));
  }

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

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
  }

  const body = await request.json();
  const supabase = await createClient();

  // Workspace timezone (Migration 0010). Validate when provided; retry
  // without it if the staging database does not yet have the column.
  let timezone: string | null | undefined = undefined;
  if (Object.prototype.hasOwnProperty.call(body, "timezone")) {
    if (body.timezone === null || body.timezone === "") {
      timezone = null;
    } else if (typeof body.timezone === "string" && isValidTimeZone(body.timezone)) {
      timezone = body.timezone;
    } else {
      return NextResponse.json({ error: "Invalid workspace timezone" }, { status: 400 });
    }
  }

  const baseUpdate: Record<string, unknown> = {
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
    invoice_counter: body.invoice_counter,
    invoice_number_format: body.invoice_number_format,
    tax_enabled: body.tax_enabled,
    default_tax_percentage: body.default_tax_percentage,
    updated_at: new Date().toISOString(),
  };

  const userId = context.user.id;
  const runUpdate = async (includeTimezone: boolean) => {
    const updatePayload = includeTimezone && timezone !== undefined
      ? { ...baseUpdate, timezone }
      : baseUpdate;
    return supabase
      .from("business_settings")
      .update(updatePayload)
      .eq("user_id", userId)
      .select()
      .maybeSingle();
  };

  let { data, error } = await runUpdate(timezone !== undefined);

  // Pre-migration (0010) database: timezone column absent → retry without it.
  if (error && timezone !== undefined && isMissingTimezoneColumn(error.message)) {
    ({ data, error } = await runUpdate(false));
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}