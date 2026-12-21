import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";
import { resolveWorkspaceTimeZone, todayInTimeZone } from "@/lib/business/dates";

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
  const status = searchParams.get("status");
  const customer_id = searchParams.get("customer_id");
  const date_from = searchParams.get("date_from");
  const date_to = searchParams.get("date_to");
  const limit = searchParams.get("limit");
  const offset = searchParams.get("offset");
  const is_archived = searchParams.get("is_archived") === "true";

  const supabase = await createClient();
  let query = supabase
    .from("sales_invoices")
    .select(`
      *,
      sales_invoice_lines (*)
    `)
    .eq("user_id", context.user.id)
    .eq("is_archived", is_archived)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (status) {
    query = query.eq("payment_status", status);
  }
  if (customer_id) {
    query = query.eq("customer_id", customer_id);
  }
  if (date_from) {
    query = query.gte("invoice_date", date_from);
  }
  if (date_to) {
    query = query.lte("invoice_date", date_to);
  }
  if (limit) {
    query = query.limit(parseInt(limit));
  }
  if (offset) {
    query = query.range(parseInt(offset), parseInt(offset) + (parseInt(limit || "50")) - 1);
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

  // Verify business settings exist and belong to user
  const { data: settings } = await supabase
    .from("business_settings")
    .select("id, default_currency, timezone")
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!settings) {
    return NextResponse.json({ error: "Business settings not configured" }, { status: 400 });
  }

  // Default invoice date is "today" in the workspace timezone
  // (business setting > profile country > currency > UTC), never raw UTC.
  const { data: profile } = await supabase
    .from("profiles")
    .select("country_code")
    .eq("id", context.user.id)
    .maybeSingle();
  const workspaceTz = resolveWorkspaceTimeZone({
    businessTimeZone: (settings as { timezone?: string | null }).timezone ?? null,
    currency: (settings as { default_currency?: string | null }).default_currency ?? null,
    userCountryCode: (profile as { country_code?: string | null } | null)?.country_code ?? null,
  });
  const defaultInvoiceDate = todayInTimeZone(workspaceTz);

  // Validate customer if customer_id provided (early validation for better UX)
  const customer_id = body.customer_id && body.customer_id.trim() ? body.customer_id : null;
  if (customer_id) {
    const { data: customer, error: customerError } = await supabase
      .from("business_customers")
      .select("id")
      .eq("id", customer_id)
      .eq("user_id", context.user.id)
      .maybeSingle();

    if (customerError || !customer) {
      return NextResponse.json({ error: "Customer not found or does not belong to this business" }, { status: 400 });
    }
  } else {
    // Manual customer entry requires customer_name
    if (!body.customer_name || body.customer_name.trim() === "") {
      return NextResponse.json({ error: "customer_name is required when no customer_id is provided" }, { status: 400 });
    }
  }

  // Validate lines array
  const lines = body.lines || [];
  if (!Array.isArray(lines) || lines.length === 0) {
    return NextResponse.json({ error: "At least one line item is required" }, { status: 400 });
  }
  if (lines.length > 500) {
    return NextResponse.json({ error: "A maximum of 500 line items is allowed" }, { status: 400 });
  }

  // Build invoice payload for the atomic creation RPC
  const invoicePayload = {
    business_settings_id: settings.id,
    invoice_date: body.invoice_date || defaultInvoiceDate,
    due_date: body.due_date || null,
    purchase_order_ref: body.purchase_order_ref || null,
    currency: body.currency || settings.default_currency,
    exchange_rate: body.exchange_rate || 1,
    customer_id: customer_id,
    customer_name: body.customer_name,
    customer_company_name: body.customer_company_name || null,
    customer_address: body.customer_address || null,
    customer_phone: body.customer_phone || null,
    customer_email: body.customer_email || null,
    customer_reference: body.customer_reference || null,
    payment_terms: body.payment_terms || null,
    discount_type: body.discount_type === "percentage" || body.discount_type === "fixed"
      ? body.discount_type
      : "none",
    discount_value: Number(body.discount_value ?? 0),
    delivery_charges: Number(body.delivery_charges ?? 0),
    additional_charges: Number(body.additional_charges ?? 0),
    previous_balance: Number(body.previous_balance ?? 0),
    template_id: body.template_id || "standard",
    terms_conditions: body.terms_conditions || null,
    notes: body.notes || null,
    is_draft: body.is_draft ?? false,
    // Database-level idempotency (migration 0017): a retry with the same
    // client-generated key returns the original invoice (already_existed: true)
    // instead of creating a duplicate.
    idempotency_key:
      typeof body.idempotency_key === "string" && body.idempotency_key.trim()
        ? body.idempotency_key.trim().slice(0, 200)
        : null,
  };

  // Build lines payload (client-provided raw values; server recomputes identically)
  const linesPayload = lines.map((line: any) => ({
    product_id: line.product_id || null,
    product_name: line.product_name,
    description: line.description || null,
    sku: line.sku || null,
    barcode: line.barcode || null,
    quantity: line.quantity ?? 1,
    unit: line.unit || "PCS",
    unit_price: line.unit_price ?? 0,
    discount_type: line.discount_type === "percentage" || line.discount_type === "fixed"
      ? line.discount_type
      : "none",
    discount_percentage: line.discount_percentage ?? 0,
    discount_fixed: line.discount_fixed ?? 0,
    tax_percentage: line.tax_percentage ?? 0,
    product_snapshot: line.product_snapshot || null,
  }));

  // Call atomic creation RPC (single DB transaction: header + lines + counter + outstanding)
  const { data: result, error: rpcError } = await supabase
    .rpc("create_invoice_with_lines", {
      p_invoice: invoicePayload,
      p_lines: linesPayload,
    });

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message }, { status: 500 });
  }

  if (!result || result.success === false) {
    const code = result?.code || "server_error";
    const message = result?.error || "Invoice creation failed";
    const status = code === "validation" || code === "not_found" || code === "forbidden" ? 400 : 500;
    return NextResponse.json({ error: message, code }, { status });
  }

  // result.invoice is the created invoice row (already JSON-serializable)
  return NextResponse.json({ data: result.invoice });
}