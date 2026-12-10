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

  const { data: invoice, error } = await supabase
    .from("sales_invoices")
    .select(`
      *,
      sales_invoice_lines (*),
      business_settings (*)
    `)
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!invoice) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // Get payments for this invoice
  const { data: payments } = await supabase
    .from("invoice_payments")
    .select("*")
    .eq("invoice_id", id)
    .order("payment_date", { ascending: false });

  // Get receipts for this invoice
  const { data: receipts } = await supabase
    .from("payment_receipts")
    .select("*")
    .eq("invoice_id", id)
    .order("receipt_date", { ascending: false });

  return NextResponse.json({ data: { ...invoice, payments, receipts } });
}

export async function PATCH(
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

  // Get existing invoice
  const { data: existing } = await supabase
    .from("sales_invoices")
    .select("*")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // Don't allow editing non-draft invoices that have payments
  if (!existing.is_draft) {
    const { data: payments } = await supabase
      .from("invoice_payments")
      .select("id")
      .eq("invoice_id", id)
      .eq("status", "verified");

    if (payments && payments.length > 0) {
      return NextResponse.json({ error: "Cannot edit invoice with verified payments" }, { status: 400 });
    }
  }

  // Calculate new totals if lines provided
  let updateData: any = {
    ...body,
    updated_at: new Date().toISOString(),
  };

  if (body.lines) {
    const lines = body.lines;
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
    const amount_paid = existing.amount_paid; // Keep existing amount_paid
    const remaining_balance = grand_total + previous_balance - amount_paid;

    let payment_status: "unpaid" | "partial" | "paid" | "overdue" = "unpaid";
    if (remaining_balance <= 0.005) {
      payment_status = "paid";
    } else if (amount_paid > 0) {
      payment_status = "partial";
    } else if (body.due_date && new Date(body.due_date) < new Date()) {
      payment_status = "overdue";
    }

    updateData = {
      ...updateData,
      subtotal,
      discount_type: body.discount_type || "none",
      discount_value: body.discount_value || 0,
      total_discount,
      total_tax,
      delivery_charges,
      additional_charges,
      grand_total,
      remaining_balance,
      payment_status,
      revision: existing.revision + 1,
    };
  }

  const { data, error } = await supabase
    .from("sales_invoices")
    .update(updateData)
    .eq("id", id)
    .eq("user_id", context.user.id)
    .select()
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // Update line items if provided
  if (body.lines) {
    // Delete existing lines
    await supabase
      .from("sales_invoice_lines")
      .delete()
      .eq("invoice_id", id);

    // Insert new lines
    const line_items = body.lines.map((line: any, index: number) => ({
      invoice_id: id,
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
      line_discount: 0,
      tax_percentage: line.tax_percentage || 0,
      line_tax: 0,
      line_total: 0,
      product_snapshot: line.product_snapshot,
    }));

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

    await supabase
      .from("sales_invoice_lines")
      .insert(line_items);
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

  const { id } = await params;
  const supabase = await createClient();

  // Check if invoice has verified payments
  const { data: payments } = await supabase
    .from("invoice_payments")
    .select("id")
    .eq("invoice_id", id)
    .eq("status", "verified");

  if (payments && payments.length > 0) {
    return NextResponse.json({ error: "Cannot delete invoice with verified payments. Archive instead." }, { status: 400 });
  }

  const { error } = await supabase
    .from("sales_invoices")
    .delete()
    .eq("id", id)
    .eq("user_id", context.user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}