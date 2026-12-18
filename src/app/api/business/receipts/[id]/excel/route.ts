import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { checkBusinessAccessForUser, subscriptionGateResponse } from "@/lib/business/access";
import ExcelJS from "exceljs";
import { getPaymentMethodLabel } from "@/lib/business/payment-methods";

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

    // Subscription entitlement gate (Business & Retail requires an active subscription)
    const subscriptionGate = await checkBusinessAccessForUser(supabase, user);
    if (!subscriptionGate.allowed) {
      return subscriptionGateResponse(subscriptionGate);
    }

    // payment_receipts has no relationship to business_payment_accounts —
    // only join through invoice_payments → sales_invoices
    const { data: receipt, error: receiptError } = await supabase
      .from("payment_receipts")
      .select(`
        *,
        invoice_payments!left (
          *,
          sales_invoices!inner (
            *,
            business_customers!left (*),
            business_settings!left (*)
          )
        )
      `)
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
    const settings = invoice?.business_settings as any;

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Receipt");

    // Styles
    const headerStyle = {
      font: { bold: true, size: 11, color: { argb: "FFFFFF" } },
      fill: { type: "pattern", pattern: "solid", fgColor: { argb: "1E3A5F" } },
      alignment: { horizontal: "center" as const, vertical: "middle" as const },
      border: { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } },
    };

    const titleStyle = {
      font: { bold: true, size: 18, color: { argb: "1E3A5F" } },
      alignment: { horizontal: "left" as const },
    };

    const labelStyle = {
      font: { bold: true, size: 10 },
      alignment: { horizontal: "left" as const },
    };

    const valueStyle = {
      font: { size: 10 },
      alignment: { horizontal: "left" as const },
    };

    const numericValueStyle = {
      font: { size: 10 },
      alignment: { horizontal: "right" as const },
      numFmt: '#,##0.00',
    };

    const amountStyle = {
      font: { bold: true, size: 14, color: { argb: "006600" } },
      alignment: { horizontal: "right" as const },
      numFmt: '#,##0.00',
    };

    sheet.columns = [
      { width: 25 },
      { width: 40 },
    ];

    let row = 1;

    // Business info
    if (settings?.business_name) {
      sheet.getCell(`A${row}`).value = settings.business_name;
      sheet.getCell(`A${row}`).style = titleStyle;
      row++;
    }

    if (settings?.business_address) {
      sheet.getCell(`A${row}`).value = settings.business_address;
      sheet.getCell(`A${row}`).style = { font: { size: 9, color: { argb: "666666" } } };
      row++;
    }

    row++;

    // Receipt title
    sheet.getCell(`A${row}`).value = "PAYMENT RECEIPT";
    sheet.getCell(`A${row}`).style = titleStyle;
    sheet.getCell(`B${row}`).value = `Receipt #: ${receipt.receipt_number}`;
    sheet.getCell(`B${row}`).style = { font: { bold: true, size: 12, color: { argb: "1E3A5F" } }, alignment: { horizontal: "right" } };
    row += 2;

    // Details
    const details = [
      { label: "Date:", value: new Date(receipt.receipt_date).toLocaleDateString("en-GB") },
      { label: "Invoice #:", value: invoice?.invoice_number || "N/A" },
      { label: "Customer:", value: customer?.customer_name || invoice?.customer_name || "N/A" },
      { label: "Payment Method:", value: getPaymentMethodLabel(receipt.payment_method) },
      { label: "Reference:", value: receipt.transaction_reference || "—" },
    ];

    if (payment?.tron_tx_id) {
      details.push({ label: "TRX TXID:", value: payment.tron_tx_id });
    }

    for (const detail of details) {
      sheet.getCell(`A${row}`).value = detail.label;
      sheet.getCell(`A${row}`).style = labelStyle;
      sheet.getCell(`B${row}`).value = detail.value;
      sheet.getCell(`B${row}`).style = valueStyle;
      row++;
    }

    row++;

    // Amount
    sheet.getCell(`A${row}`).value = `Amount Received (${invoice?.currency || "PKR"}):`;
    sheet.getCell(`A${row}`).style = { font: { bold: true, size: 12 } };
    sheet.getCell(`B${row}`).value = receipt.amount_received;
    sheet.getCell(`B${row}`).style = amountStyle;
    row += 2;

    // Invoice details
    if (invoice) {
      sheet.getCell(`A${row}`).value = "Applied to Invoice:";
      sheet.getCell(`A${row}`).style = { font: { bold: true, size: 10 } };
      row++;
      
      sheet.getCell(`A${row}`).value = "Invoice #:";
      sheet.getCell(`A${row}`).style = labelStyle;
      sheet.getCell(`B${row}`).value = invoice.invoice_number;
      sheet.getCell(`B${row}`).style = valueStyle;
      row++;
      
      sheet.getCell(`A${row}`).value = "Invoice Date:";
      sheet.getCell(`A${row}`).style = labelStyle;
      sheet.getCell(`B${row}`).value = new Date(invoice.invoice_date).toLocaleDateString("en-GB");
      sheet.getCell(`B${row}`).style = valueStyle;
      row++;
      
      sheet.getCell(`A${row}`).value = "Invoice Total:";
      sheet.getCell(`A${row}`).style = labelStyle;
      // Numeric cell with currency formatting
      sheet.getCell(`B${row}`).value = invoice.grand_total;
      sheet.getCell(`B${row}`).style = { ...valueStyle, numFmt: '#,##0.00' };
      row++;
      
      sheet.getCell(`A${row}`).value = "Previous Balance:";
      sheet.getCell(`A${row}`).style = labelStyle;
      sheet.getCell(`B${row}`).value = invoice.previous_balance;
      sheet.getCell(`B${row}`).style = { ...valueStyle, numFmt: '#,##0.00' };
      row++;
      
      sheet.getCell(`A${row}`).value = "Amount Received (This Receipt):";
      sheet.getCell(`A${row}`).style = labelStyle;
      sheet.getCell(`B${row}`).value = receipt.amount_received;
      sheet.getCell(`B${row}`).style = { ...valueStyle, numFmt: '#,##0.00' };
      row++;
      
      // CRITICAL: Use receipt's historical remaining_balance, not current invoice balance
      sheet.getCell(`A${row}`).value = "Outstanding (at issuance):";
      sheet.getCell(`A${row}`).style = labelStyle;
      sheet.getCell(`B${row}`).value = receipt.remaining_balance;
      sheet.getCell(`B${row}`).style = { ...valueStyle, numFmt: '#,##0.00' };
      row += 2;
    }

    // Payment details
    if (payment) {
      sheet.getCell(`A${row}`).value = "Payment Details:";
      sheet.getCell(`A${row}`).style = { font: { bold: true, size: 10 } };
      row++;

      const paymentDetails = [
        { label: "Method:", value: getPaymentMethodLabel(receipt.payment_method), style: valueStyle },
        { label: `Amount (${invoice?.currency || "PKR"}):`, value: payment.amount, style: numericValueStyle },
        { label: "Date:", value: new Date(payment.payment_date).toLocaleDateString("en-GB"), style: valueStyle },
        { label: "Reference:", value: payment.transaction_reference || "—", style: valueStyle },
      ];

      if (payment.tron_tx_id) {
        paymentDetails.push({ label: "TRX TXID:", value: payment.tron_tx_id, style: valueStyle });
      }

      for (const detail of paymentDetails) {
        sheet.getCell(`A${row}`).value = detail.label;
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = detail.value;
        sheet.getCell(`B${row}`).style = detail.style;
        row++;
      }

      // Cumulative Paid at Issuance (mirrors PDF logic)
      if (invoice) {
        const cumulativePaid = Math.round(((invoice.grand_total || 0) + (invoice.previous_balance || 0) - (receipt.remaining_balance || 0)) * 100) / 100;
        sheet.getCell(`A${row}`).value = `Cumulative Paid (at issuance, ${invoice?.currency || "PKR"}):`;
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = cumulativePaid;
        sheet.getCell(`B${row}`).style = numericValueStyle;
        row++;
      }

      row++;
    }

    // Notes
    if (receipt.notes) {
      sheet.getCell(`A${row}`).value = "Notes:";
      sheet.getCell(`A${row}`).style = labelStyle;
      row++;
      sheet.getCell(`A${row}`).value = receipt.notes;
      sheet.getCell(`A${row}`).style = { font: { size: 9, color: { argb: "666666" } }, alignment: { wrapText: true } };
      sheet.mergeCells(`A${row}:B${row}`);
      row++;
    }

    // Authorised signatory
    if (receipt.authorised_signatory) {
      row++;
      sheet.getCell(`A${row}`).value = "Authorised Signatory:";
      sheet.getCell(`A${row}`).style = labelStyle;
      sheet.getCell(`B${row}`).value = receipt.authorised_signatory;
      sheet.getCell(`B${row}`).style = valueStyle;
      row++;
    }

    row++;
    sheet.getCell(`A${row}`).value = receipt.authorised_signatory
      ? "This is a computer-generated receipt issued by the authorised signatory named above."
      : "This is a computer-generated receipt. No signature required.";
    sheet.getCell(`A${row}`).style = { font: { size: 8, color: { argb: "999999" } } };
    sheet.mergeCells(`A${row}:B${row}`);

    const buffer = await workbook.xlsx.writeBuffer();

    return new NextResponse(buffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="receipt-${receipt.receipt_number}.xlsx"`,
      },
    });
  } catch (error: any) {
    console.error("Receipt Excel export error:", error);
    return NextResponse.json({ error: error.message || "Failed to export receipt" }, { status: 500 });
  }
}