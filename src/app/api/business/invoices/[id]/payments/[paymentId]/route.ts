import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { isAdminRole } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> }
) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, paymentId } = await params;
  const body = await request.json();
  const supabase = await createClient();

  // Verify invoice ownership
  const { data: invoice } = await supabase
    .from("sales_invoices")
    .select("*")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // Only admin can verify/reject payments
  const isAdmin = await isAdminRole(context.user.id);
  if (!isAdmin && (body.status === "verified" || body.status === "rejected")) {
    return NextResponse.json({ error: "Only admins can verify payments" }, { status: 403 });
  }

  // Get payment before update
  const { data: existingPayment } = await supabase
    .from("invoice_payments")
    .select("*")
    .eq("id", paymentId)
    .eq("invoice_id", id)
    .maybeSingle();

  if (!existingPayment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  const updateData: any = {
    ...body,
    updated_at: new Date().toISOString(),
  };

  if (body.status === "verified") {
    updateData.verified_by = context.user.id;
    updateData.verified_at = new Date().toISOString();
    updateData.admin_note = body.admin_note;
  }

  const { data: payment, error } = await supabase
    .from("invoice_payments")
    .update(updateData)
    .eq("id", paymentId)
    .eq("invoice_id", id)
    .select()
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  // If verified, update invoice and create receipt
  if (body.status === "verified" && existingPayment.status !== "verified") {
    const newAmountPaid = (invoice.amount_paid || 0) + payment.amount;
    const newRemainingBalance = invoice.grand_total + (invoice.previous_balance || 0) - newAmountPaid;

    let payment_status: "unpaid" | "partial" | "paid" | "overdue" = "unpaid";
    if (newRemainingBalance <= 0.005) {
      payment_status = "paid";
    } else if (newAmountPaid > 0) {
      payment_status = "partial";
    } else if (invoice.due_date && new Date(invoice.due_date) < new Date()) {
      payment_status = "overdue";
    }

    // Update invoice
    await supabase
      .from("sales_invoices")
      .update({
        amount_paid: newAmountPaid,
        remaining_balance: newRemainingBalance,
        payment_status,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    // Create receipt
    const { data: receiptNumberData } = await supabase
      .rpc("get_next_receipt_number", { p_business_settings_id: invoice.business_settings_id });

    const receipt_number = receiptNumberData || `RCT-${String(Date.now()).slice(-5)}`;

    await supabase.from("payment_receipts").insert({
      user_id: context.user.id,
      business_settings_id: invoice.business_settings_id,
      invoice_id: id,
      payment_id: payment.id,
      receipt_number,
      receipt_date: payment.payment_date,
      customer_name: invoice.customer_name,
      amount_received: payment.amount,
      payment_method: payment.payment_method,
      transaction_reference: payment.transaction_reference,
      remaining_balance: newRemainingBalance,
      authorised_signatory: invoice.authorised_signatory_name,
      notes: `Payment received for invoice ${invoice.invoice_number}`,
    });

    // Update customer outstanding balance
    if (invoice.customer_id) {
      const { data: invoices } = await supabase
        .from("sales_invoices")
        .select("remaining_balance")
        .eq("customer_id", invoice.customer_id)
        .eq("is_archived", false);

      const total_outstanding = invoices?.reduce((sum, inv) => sum + (inv.remaining_balance || 0), 0) || 0;
      await supabase
        .from("business_customers")
        .update({ outstanding_balance: total_outstanding })
        .eq("id", invoice.customer_id);
    }
  }

  return NextResponse.json({ data: payment });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> }
) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, paymentId } = await params;
  const supabase = await createClient();

  // Only allow deletion of pending payments
  const { data: payment } = await supabase
    .from("invoice_payments")
    .select("*")
    .eq("id", paymentId)
    .eq("invoice_id", id)
    .eq("status", "pending")
    .maybeSingle();

  if (!payment) {
    return NextResponse.json({ error: "Payment not found or cannot be deleted" }, { status: 404 });
  }

  const { error } = await supabase
    .from("invoice_payments")
    .delete()
    .eq("id", paymentId)
    .eq("invoice_id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}