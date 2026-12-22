import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { checkBusinessAccessForUser, subscriptionGateResponse } from "@/lib/business/access";
import { generateReceiptPDF, type ReceiptTemplate } from "@/lib/business/receipt-pdf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const template = (searchParams.get("template") as ReceiptTemplate) || "standard";

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const subscriptionGate = await checkBusinessAccessForUser(supabase, user);
    if (!subscriptionGate.allowed) {
      return subscriptionGateResponse(subscriptionGate);
    }

    // payment_receipts has no relationship to business_payment_accounts —
    // only join through invoice_payments → sales_invoices.
    const { data: receipt, error: receiptError } = await supabase
      .from("payment_receipts")
      .select(
        `
        *,
        invoice_payments!inner (
          *,
          sales_invoices!inner (
            *,
            business_customers!left (*)
          )
        )
      `,
      )
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (receiptError) {
      console.error("Receipt query error:", receiptError.message);
      return NextResponse.json({ error: "Failed to load receipt" }, { status: 500 });
    }

    if (!receipt) {
      return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
    }

    const payment = receipt.invoice_payments as any;
    const invoice = payment?.sales_invoices as any;
    const customer = invoice?.business_customers as any;

    // Business settings — payment_receipts.business_settings_id is the FK
    const { data: settings } = await supabase
      .from("business_settings")
      .select("*")
      .eq("id", receipt.business_settings_id)
      .maybeSingle();

    const { data: zone, error: zoneError } = await supabase.rpc("workspace_timezone", {
      p_business_id: receipt.business_settings_id,
      p_user_id: user.id,
      p_currency: settings?.default_currency || invoice?.currency,
    });
    if (zoneError) throw zoneError;
    const items = [];
    if (
      invoice?.idempotency_key?.startsWith("pos-inv-") ||
      payment?.idempotency_key?.startsWith("pos-pay-")
    ) {
      for (let offset = 0; ; offset += 250) {
        const { data: rows, error } = await supabase
          .from("sales_invoice_lines")
          .select("product_name,sku,quantity,unit_price,line_total")
          .eq("invoice_id", invoice.id)
          .order("line_number")
          .range(offset, offset + 249);
        if (error || !rows) throw Error("Cannot load receipt items");
        items.push(...rows);
        if (rows.length < 250) break;
      }
      if (!items.length) throw Error("No POS items found");
    }
    const pdfBytes = await generateReceiptPDF(
      {
        items,
        issued: receipt.created_at,
        zone: zone || settings?.timezone || (invoice?.currency === "PKR" ? "Asia/Karachi" : "UTC"),
        tender: payment?.cash_tendered,
        subtotal: invoice?.subtotal,
        discount: invoice?.total_discount,
        tax: invoice?.total_tax,
        receipt: {
          id: receipt.id,
          receipt_number: receipt.receipt_number,
          receipt_date: receipt.receipt_date,
          amount_received: receipt.amount_received,
          currency: invoice?.currency || "PKR",
          payment_method: receipt.payment_method,
          transaction_reference: receipt.transaction_reference ?? null,
          tron_tx_id: (payment?.tron_tx_id as string | null) ?? null,
          remaining_balance: receipt.remaining_balance,
          authorised_signatory: receipt.authorised_signatory,
          notes: receipt.notes,
        },
        invoice: invoice
          ? {
              id: invoice.id,
              invoice_number: invoice.invoice_number,
              invoice_date: invoice.invoice_date,
              total_amount: invoice.grand_total,
              grand_total: invoice.grand_total,
              amount_paid: invoice.amount_paid,
              amount_paid_at_issuance:
                Math.round(
                  ((invoice.grand_total || 0) +
                    (invoice.previous_balance || 0) -
                    (receipt.remaining_balance || 0)) *
                    100,
                ) / 100,
              remaining_balance: receipt.remaining_balance, // Use historical receipt balance
              previous_balance: invoice.previous_balance,
              currency: invoice.currency,
              customer_name: invoice.customer_name,
              company_name: settings?.business_name || "",
              company_address: settings?.business_address || "",
              company_phone: settings?.phone || "",
              company_email: settings?.email || "",
              company_tax_number: settings?.tax_registration_number || "",
            }
          : null,
        customer: customer
          ? {
              customer_name: customer.customer_name,
              phone: customer.phone,
              email: customer.email,
            }
          : null,
        settings: {
          logo: settings?.company_logo_path,
          business_name: settings?.business_name || "Business",
          tax_registration_number: settings?.tax_registration_number || "",
          address: settings?.business_address || "",
          phone: settings?.phone || "",
          email: settings?.email || "",
          footer_text: settings?.footer_text || "",
          website: settings?.website || "",
        },
        business: { name: settings?.business_name || "Business" },
      },
      template,
    );

    return new NextResponse(Buffer.from(pdfBytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="receipt-${receipt.receipt_number}-${template}.pdf"`,
        "Cache-Control": "no-cache, no-store, must-revalidate",
      },
    });
  } catch (error) {
    console.error("Receipt PDF generation error:", error);
    return NextResponse.json({ error: "Failed to generate receipt PDF" }, { status: 500 });
  }
}
