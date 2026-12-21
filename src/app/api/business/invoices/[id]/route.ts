import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Non-financial metadata fields that may be patched without replacing lines.
// These are also the only fields the DB triggers allow on settled invoices.
const METADATA_ONLY_FIELDS = [
  "is_archived",
  "notes",
  "terms_conditions",
  "template_id",
  "purchase_order_ref",
] as const;

export async function GET(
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
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  // Get receipts for this invoice
  const { data: receipts } = await supabase
    .from("payment_receipts")
    .select("*")
    .eq("invoice_id", id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  // Normalize response: map sales_invoice_lines -> lines, flatten business_settings
  const normalizedInvoice = {
    ...invoice,
    lines: invoice.sales_invoice_lines || [],
    business_settings: Array.isArray(invoice.business_settings) ? invoice.business_settings[0] : invoice.business_settings,
  };

  // Return nested structure matching page expectations
  return NextResponse.json({
    data: {
      invoice: normalizedInvoice,
      lines: normalizedInvoice.lines,
      payments,
      receipts
    }
  });
}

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

  // Get existing invoice to retrieve revision (for optimistic concurrency)
  const { data: existing } = await supabase
    .from("sales_invoices")
    .select("revision")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // Archive/restore and other non-financial metadata PATCHes arrive without a
  // `lines` array (the archive button sends only { is_archived: true/false }).
  // Handle them with a revision-guarded direct update; DB triggers enforce the
  // settled-invoice whitelist and ledger invariants.
  const bodyKeys = Object.keys(body);
  const isMetadataOnlyPatch =
    !("lines" in body) &&
    bodyKeys.length > 0 &&
    bodyKeys.every((key) => (METADATA_ONLY_FIELDS as readonly string[]).includes(key));

  if (isMetadataOnlyPatch) {
    if ("is_archived" in body && typeof body.is_archived !== "boolean") {
      return NextResponse.json({ error: "is_archived must be a boolean" }, { status: 400 });
    }

    const { data: updated, error: updateError } = await supabase
      .from("sales_invoices")
      .update(body)
      .eq("id", id)
      .eq("user_id", context.user.id)
      .eq("revision", existing.revision)
      .select(`
        *,
        sales_invoice_lines (*),
        business_settings (*)
      `)
      .maybeSingle();

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 400 });
    }
    if (!updated) {
      return NextResponse.json(
        { error: "Invoice was modified by another request. Reload and try again.", code: "stale_revision" },
        { status: 409 }
      );
    }

    const normalizedInvoice = {
      ...updated,
      lines: updated.sales_invoice_lines || [],
      business_settings: Array.isArray(updated.business_settings) ? updated.business_settings[0] : updated.business_settings,
    };

    return NextResponse.json({
      data: {
        invoice: normalizedInvoice,
        lines: normalizedInvoice.lines,
        payments: [],
        receipts: [],
      },
      revision: updated.revision,
    });
  }

  // Prepare the invoice update JSON (header fields)
  // The RPC function uses JSONB key-existence checks: omitted = preserve, key present with "" = clear to NULL
  const invoiceUpdate: Record<string, any> = {};
  const invoiceFields = [
    'invoice_date', 'due_date', 'purchase_order_ref', 'currency', 'exchange_rate',
    'customer_id', 'customer_name', 'customer_company_name', 'customer_address',
    'customer_phone', 'customer_email', 'customer_reference', 'payment_terms',
    'discount_type', 'discount_value', 'delivery_charges', 'additional_charges',
    'previous_balance', 'template_id', 'terms_conditions', 'notes', 'is_draft'
  ];

  for (const field of invoiceFields) {
    if (field in body) {
      invoiceUpdate[field] = body[field];
    }
  }

  // Prepare lines JSON array
  const lines = body.lines || [];

  // Call the atomic RPC function
  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    'update_invoice_with_lines',
    {
      p_invoice_id: id,
      p_expected_revision: existing.revision,
      p_invoice_update: invoiceUpdate,
      p_lines: lines
    }
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message }, { status: 500 });
  }

  if (!rpcResult?.success) {
    // Map RPC error codes to HTTP status codes
    const status = rpcResult?.code === 'not_found' ? 404 :
                   rpcResult?.code === 'forbidden' ? 403 :
                   rpcResult?.code === 'subscription_required' || rpcResult?.code === 'subscription_pending' ? 403 :
                   rpcResult?.code === 'invoice_settled' ? 400 :
                   rpcResult?.code === 'revision_required' || rpcResult?.code === 'stale_revision' ? 409 :
                   rpcResult?.code === 'validation' ? 400 :
                   500;
    return NextResponse.json({ error: rpcResult?.error || "Failed to update invoice", code: rpcResult?.code }, { status });
  }

  // Fetch the updated invoice with lines for response
  const { data: updatedInvoice } = await supabase
    .from("sales_invoices")
    .select(`
      *,
      sales_invoice_lines (*),
      business_settings (*)
    `)
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!updatedInvoice) {
    return NextResponse.json({ error: "Invoice not found after update" }, { status: 404 });
  }

  const normalizedInvoice = {
    ...updatedInvoice,
    lines: updatedInvoice.sales_invoice_lines || [],
    business_settings: Array.isArray(updatedInvoice.business_settings) ? updatedInvoice.business_settings[0] : updatedInvoice.business_settings,
  };

  return NextResponse.json({
    data: {
      invoice: normalizedInvoice,
      lines: normalizedInvoice.lines,
      payments: [],
      receipts: []
    },
    revision: rpcResult.revision
  });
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

  // Check if invoice has verified payments or issued receipts
  const { data: verifiedPayments } = await supabase
    .from("invoice_payments")
    .select("id")
    .eq("invoice_id", id)
    .eq("status", "verified");

  const { data: issuedReceipts } = await supabase
    .from("payment_receipts")
    .select("id")
    .eq("invoice_id", id);

  if ((verifiedPayments && verifiedPayments.length > 0) || (issuedReceipts && issuedReceipts.length > 0)) {
    return NextResponse.json({ error: "Cannot delete invoice with verified payments or issued receipts. Archive instead." }, { status: 400 });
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