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
    .order("invoice_date", { ascending: false });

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

  const body = await request.json();
  const supabase = await createClient();

  // Verify business settings exist
  const { data: settings } = await supabase
    .from("business_settings")
    .select("id, invoice_prefix, invoice_counter, default_currency")
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!settings) {
    return NextResponse.json({ error: "Business settings not configured" }, { status: 400 });
  }

  // Generate invoice number
  const invoice_number = `${settings.invoice_prefix}-${String(settings.invoice_counter + 1).padStart(5, "0")}`;

  // Get customer details if customer_id provided
  let customer_data: any = {};
  if (body.customer_id) {
    const { data: customer } = await supabase
      .from("business_customers")
      .select("*")
      .eq("id", body.customer_id)
      .eq("user_id", context.user.id)
      .maybeSingle();
    if (customer) {
      customer_data = {
        customer_id: customer.id,
        customer_name: customer.customer_name,
        customer_company_name: customer.company_name,
        customer_address: customer.address,
        customer_phone: customer.phone,
        customer_email: customer.email,
        customer_reference: customer.customer_reference,
      };
    }
  } else {
    // Manual customer entry
    customer_data = {
      customer_name: body.customer_name,
      customer_company_name: body.customer_company_name,
      customer_address: body.customer_address,
      customer_phone: body.customer_phone,
      customer_email: body.customer_email,
      customer_reference: body.customer_reference,
    };
  }

  // Calculate totals from lines
  const lines = body.lines || [];
  let subtotal = 0;
  let total_discount = 0;
  let total_tax = 0;

  for (const line of lines) {
    const line_subtotal = (line.quantity || 0) * (line.unit_price || 0);
    let line_discount = 0;
    if (line.discount_type === "percentage") {
      line_discount = line_subtotal * (line.discount_percentage || 0) / 100;
    } else if (line.discount_type === "fixed") {
      line_discount = line.discount_fixed || 0;
    }
    const line_taxable = line_subtotal - line_discount;
    const line_tax = line_taxable * (line.tax_percentage || 0) / 100;

    subtotal += line_subtotal;
    total_discount += line_discount;
    total_tax += line_tax;
  }

  // Invoice-level discount
  let invoice_discount = 0;
  if (body.discount_type === "percentage") {
    invoice_discount = subtotal * (body.discount_value || 0) / 100;
  } else if (body.discount_type === "fixed") {
    invoice_discount = body.discount_value || 0;
  }
  total_discount += invoice_discount;

  const delivery_charges = body.delivery_charges || 0;
  const additional_charges = body.additional_charges || 0;
  const grand_total = subtotal - total_discount + total_tax + delivery_charges + additional_charges;
  const previous_balance = body.previous_balance || 0;
  const amount_paid = body.amount_paid || 0;
  const remaining_balance = grand_total + previous_balance - amount_paid;

  let payment_status: "unpaid" | "partial" | "paid" | "overdue" = "unpaid";
  if (remaining_balance <= 0.005) {
    payment_status = "paid";
  } else if (amount_paid > 0) {
    payment_status = "partial";
  } else if (body.due_date && new Date(body.due_date) < new Date()) {
    payment_status = "overdue";
  }

  const { data: invoice, error } = await supabase
    .from("sales_invoices")
    .insert({
      user_id: context.user.id,
      business_settings_id: settings.id,
      invoice_number,
      invoice_date: body.invoice_date || new Date().toISOString().split("T")[0],
      due_date: body.due_date,
      purchase_order_ref: body.purchase_order_ref,
      currency: body.currency || settings.default_currency,
      exchange_rate: body.exchange_rate || 1,
      ...customer_data,
      payment_terms: body.payment_terms,
      payment_status,
      subtotal,
      discount_type: body.discount_type || "none",
      discount_value: body.discount_value || 0,
      total_discount,
      total_tax,
      delivery_charges,
      additional_charges,
      grand_total,
      amount_paid,
      remaining_balance,
      previous_balance,
      template_id: body.template_id || "standard",
      terms_conditions: body.terms_conditions,
      notes: body.notes,
      is_draft: body.is_draft ?? false,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Insert line items
  if (lines.length > 0) {
    const line_items = lines.map((line: any, index: number) => ({
      invoice_id: invoice.id,
      line_number: index + 1,
      product_id: line.product_id,
      product_name: line.product_name,
      description: line.description,
      sku: line.sku,
      barcode: line.barcode,
      quantity: line.quantity || 1,
      unit: line.unit || "PCS",
      unit_price: line.unit_price || 0,
      discount_type: line.discount_type || "none",
      discount_percentage: line.discount_percentage || 0,
      discount_fixed: line.discount_fixed || 0,
      line_discount: 0, // will be calculated
      tax_percentage: line.tax_percentage || 0,
      line_tax: 0, // will be calculated
      line_total: 0, // will be calculated
      product_snapshot: line.product_snapshot,
    }));

    // Calculate line totals
    for (const item of line_items) {
      const line_subtotal = item.quantity * item.unit_price;
      let line_discount = 0;
      if (item.discount_type === "percentage") {
        line_discount = line_subtotal * item.discount_percentage / 100;
      } else if (item.discount_type === "fixed") {
        line_discount = item.discount_fixed;
      }
      const line_taxable = line_subtotal - line_discount;
      const line_tax = line_taxable * item.tax_percentage / 100;
      item.line_discount = line_discount;
      item.line_tax = line_tax;
      item.line_total = line_taxable + line_tax;
    }

    const { error: linesError } = await supabase
      .from("sales_invoice_lines")
      .insert(line_items);

    if (linesError) {
      return NextResponse.json({ error: linesError.message }, { status: 500 });
    }
  }

  // Increment invoice counter
  await supabase
    .from("business_settings")
    .update({ invoice_counter: settings.invoice_counter + 1 })
    .eq("id", settings.id);

  // Update customer outstanding balance
  if (body.customer_id) {
    const { data: invoices } = await supabase
      .from("sales_invoices")
      .select("remaining_balance")
      .eq("customer_id", body.customer_id)
      .eq("is_archived", false);

    const total_outstanding = invoices?.reduce((sum, inv) => sum + (inv.remaining_balance || 0), 0) || 0;
    await supabase
      .from("business_customers")
      .update({ outstanding_balance: total_outstanding })
      .eq("id", body.customer_id);
  }

  // Update customer last_used_at
  if (body.customer_id) {
    await supabase
      .from("business_customers")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", body.customer_id);
  }

  // Update products last_used_at
  for (const line of lines) {
    if (line.product_id) {
      await supabase
        .from("business_products")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", line.product_id);
    }
  }

  return NextResponse.json({ data: invoice });
}