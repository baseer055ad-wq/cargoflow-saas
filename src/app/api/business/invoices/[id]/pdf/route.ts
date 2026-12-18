import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { checkBusinessAccessForUser, subscriptionGateResponse } from "@/lib/business/access";
import { generateInvoicePDF } from "@/lib/business/invoice-pdf";
import type { InvoiceTemplate } from "@/lib/business/invoice-pdf";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const template = (searchParams.get("template") as InvoiceTemplate) || "standard";
    
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Subscription entitlement gate (Business & Retail requires an active subscription)
    const subscriptionGate = await checkBusinessAccessForUser(supabase, user);
    if (!subscriptionGate.allowed) {
      return subscriptionGateResponse(subscriptionGate);
    }

    // Get invoice with lines
    const { data: invoice, error: invoiceError } = await supabase
      .from("sales_invoices")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (invoiceError || !invoice) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    // Get invoice lines - order by line_number (not line_order - that column doesn't exist)
    const { data: lines, error: linesError } = await supabase
      .from("sales_invoice_lines")
      .select("*")
      .eq("invoice_id", id)
      .order("line_number", { ascending: true });

    if (linesError) {
      return NextResponse.json({ error: "Failed to load invoice lines" }, { status: 500 });
    }

    // Get business settings
    const { data: settings, error: settingsError } = await supabase
      .from("business_settings")
      .select("*")
      .eq("user_id", user.id)
      .single();

    if (settingsError || !settings) {
      return NextResponse.json({ error: "Business settings not configured" }, { status: 400 });
    }

    // Get payment accounts
    const { data: paymentAccounts } = await supabase
      .from("business_payment_accounts")
      .select("*")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("display_order", { ascending: true });

    // Prepare data for PDF generation - include product_name, sku for proper display
    const pdfData = {
      invoice: invoice as any,
      settings: settings as any,
      paymentAccounts: (paymentAccounts || []) as any,
      lines: (lines || []).map(line => ({
        description: line.description,
        product_name: line.product_name,
        sku: line.sku,
        quantity: line.quantity,
        unit: line.unit,
        unit_price: line.unit_price,
        discount_percentage: line.discount_percentage,
        tax_percentage: line.tax_percentage,
        line_total: line.line_total,
      })),
    };

    // Generate PDF
    const pdfBytes = await generateInvoicePDF(pdfData, template);

    // Return PDF
    const filename = `invoice-${invoice.invoice_number}-${template}.pdf`;
    
    return new NextResponse(Buffer.from(pdfBytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-cache, no-store, must-revalidate",
      },
    });
  } catch (error: any) {
    console.error("PDF generation error:", error);
    return NextResponse.json({ error: error.message || "Failed to generate PDF" }, { status: 500 });
  }
}