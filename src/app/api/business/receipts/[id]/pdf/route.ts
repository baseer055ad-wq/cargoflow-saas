import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Fetch receipt with related data
    const { data: receipt } = await supabase
      .from("payment_receipts")
      .select(`
        *,
        invoice_payments!inner (
          *,
          sales_invoices!inner (
            *,
            business_customers!left (*)
          )
        ),
        business_payment_accounts!left (*)
      `)
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (!receipt) {
      return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
    }

    const payment = receipt.invoice_payments as any;
    const invoice = payment?.sales_invoices as any;
    const customer = invoice?.business_customers as any;
    const paymentAccount = receipt.business_payment_accounts as any;

    // Create PDF
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 420]); // A5-like size for receipt
    const { width, height } = page.getSize();
    
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    
    const margin = 40;
    let y = height - margin;
    const lineHeight = 14;

    // Helper functions
    const drawText = (text: string, x: number, y: number, fontSize = 10, isBold = false, color = rgb(0, 0, 0)) => {
      page.drawText(text, {
        x, y,
        size: fontSize,
        font: isBold ? fontBold : font,
        color,
      });
    };

    const drawRightText = (text: string, y: number, fontSize = 10, isBold = false) => {
      const textWidth = (isBold ? fontBold : font).widthOfTextAtSize(text, fontSize);
      drawText(text, width - margin - textWidth, y, fontSize, isBold);
    };

    const drawLine = (y: number) => {
      page.drawLine({
        start: { x: margin, y },
        end: { x: width - margin, y },
        thickness: 0.5,
        color: rgb(0.7, 0.7, 0.7),
      });
    };

    // Company header (from invoice or business settings)
    if (invoice) {
      drawText(invoice.company_name || "Your Company", margin, y, 18, true, rgb(0.12, 0.23, 0.37));
      y -= lineHeight + 4;
      
      if (invoice.company_address) {
        drawText(invoice.company_address, margin, y, 9);
        y -= lineHeight;
      }
      if (invoice.company_phone) {
        drawText(`Tel: ${invoice.company_phone}`, margin, y, 9);
        y -= lineHeight;
      }
      if (invoice.company_email) {
        drawText(`Email: ${invoice.company_email}`, margin, y, 9);
        y -= lineHeight;
      }
      if (invoice.company_tax_number) {
        drawText(`Tax ID: ${invoice.company_tax_number}`, margin, y, 9);
        y -= lineHeight;
      }
    }

    y -= 10;
    drawLine(y);
    y -= 10;

    // Receipt title
    drawText("PAYMENT RECEIPT", margin, y, 16, true, rgb(0.12, 0.23, 0.37));
    drawRightText(`Receipt #: ${receipt.receipt_number}`, y, 12, true);
    y -= lineHeight + 8;

    // Receipt details
    const details = [
      { label: "Date:", value: new Date(receipt.receipt_date).toLocaleDateString("en-GB") },
      { label: "Invoice #:", value: invoice?.invoice_number || "N/A" },
      { label: "Customer:", value: customer?.customer_name || invoice?.customer_name || "N/A" },
      { label: "Payment Method:", value: receipt.payment_method },
      { label: "Reference:", value: receipt.reference_number || "—" },
    ];

    if (receipt.tron_tx_id) {
      details.push({ label: "TRX TXID:", value: receipt.tron_tx_id });
    }

    for (const detail of details) {
      drawText(detail.label, margin, y, 10, true);
      drawText(detail.value, margin + 100, y, 10);
      y -= lineHeight;
    }

    y -= 5;
    drawLine(y);
    y -= 10;

    // Amount section
    drawText("Amount Received:", margin, y, 12, true);
    drawRightText(`${receipt.currency} ${receipt.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, y, 14, true);
    y -= lineHeight + 5;

    drawLine(y);
    y -= 10;

    // Invoice details if available
    if (invoice) {
      drawText("Applied to Invoice:", margin, y, 10, true);
      y -= lineHeight;
      
      drawText(`Invoice #: ${invoice.invoice_number}`, margin + 10, y, 9);
      drawRightText(`Invoice Total: ${invoice.currency} ${invoice.total_amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`, y, 9);
      y -= lineHeight;
      
      drawText(`Invoice Date: ${new Date(invoice.invoice_date).toLocaleDateString("en-GB")}`, margin + 10, y, 9);
      drawRightText(`Outstanding: ${invoice.currency} ${invoice.outstanding_amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`, y, 9);
      y -= lineHeight + 10;
    }

    // Payment account details
    if (paymentAccount) {
      drawText("Payment Received To:", margin, y, 10, true);
      y -= lineHeight;
      
      if (receipt.payment_method === "Bank Transfer") {
        drawText(`${paymentAccount.account_title}`, margin + 10, y, 9, true);
        y -= lineHeight;
        drawText(`${paymentAccount.bank_name}`, margin + 10, y, 9);
        y -= lineHeight;
        drawText(`Account: ${paymentAccount.account_number}`, margin + 10, y, 9);
        y -= lineHeight;
        if (paymentAccount.iban) {
          drawText(`IBAN: ${paymentAccount.iban}`, margin + 10, y, 9);
          y -= lineHeight;
        }
      } else if (receipt.payment_method === "Easypaisa") {
        drawText(`${paymentAccount.account_title}`, margin + 10, y, 9, true);
        y -= lineHeight;
        drawText(`Easypaisa: ${paymentAccount.account_number}`, margin + 10, y, 9);
        y -= lineHeight;
        if (paymentAccount.iban) { // Using iban field for CNIC
          drawText(`CNIC: ${paymentAccount.iban}`, margin + 10, y, 9);
          y -= lineHeight;
        }
      } else if (receipt.payment_method === "TRON (TRX)") {
        drawText(`TRON Wallet: ${paymentAccount.account_number}`, margin + 10, y, 9, true);
        y -= lineHeight;
        drawText(`Network: TRON Mainnet (TRX only)`, margin + 10, y, 9);
        y -= lineHeight;
        if (receipt.tron_tx_id) {
          drawText(`TXID: ${receipt.tron_tx_id}`, margin + 10, y, 8);
          y -= lineHeight;
        }
      }
      y -= 5;
    }

    y -= 10;
    drawLine(y);
    y -= 10;

    // Notes
    if (receipt.notes) {
      drawText("Notes:", margin, y, 10, true);
      y -= lineHeight;
      drawText(receipt.notes, margin, y, 9, false, rgb(0.4, 0.4, 0.4));
      y -= lineHeight * 2;
    }

    // Footer
    y = margin + 30;
    drawText("This is a computer-generated receipt. No signature required.", margin, y, 8, false, rgb(0.5, 0.5, 0.5));
    const thankYouText = "Thank you for your payment!";
    drawRightText(thankYouText, y, 8, true);
    drawText(thankYouText, width - margin - fontBold.widthOfTextAtSize(thankYouText, 8), y, 8, true, rgb(0.12, 0.23, 0.37));

    const pdfBytes = await pdfDoc.save();
    
    return new NextResponse(Buffer.from(pdfBytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="receipt-${receipt.receipt_number}.pdf"`,
      },
    });
  } catch (error: any) {
    console.error("Receipt PDF generation error:", error);
    return NextResponse.json({ error: error.message || "Failed to generate receipt PDF" }, { status: 500 });
  }
}