import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import ExcelJS from "exceljs";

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
    };

    const labelStyle = {
      font: { bold: true, size: 10 },
    };

    const valueStyle = {
      font: { size: 10 },
    };

    const amountStyle = {
      font: { bold: true, size: 14, color: { argb: "006600" } },
      alignment: { horizontal: "right" as const },
    };

    sheet.columns = [
      { width: 25 },
      { width: 40 },
    ];

    let row = 1;

    // Company info
    if (invoice?.company_name) {
      sheet.getCell(`A${row}`).value = invoice.company_name;
      sheet.getCell(`A${row}`).style = titleStyle;
      row++;
    }

    if (invoice?.company_address) {
      sheet.getCell(`A${row}`).value = invoice.company_address;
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
      { label: "Payment Method:", value: receipt.payment_method },
      { label: "Reference:", value: receipt.reference_number || "—" },
    ];

    if (receipt.tron_tx_id) {
      details.push({ label: "TRX TXID:", value: receipt.tron_tx_id });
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
    sheet.getCell(`A${row}`).value = "Amount Received:";
    sheet.getCell(`A${row}`).style = { font: { bold: true, size: 12 } };
    sheet.getCell(`B${row}`).value = `${receipt.currency} ${receipt.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
      sheet.getCell(`B${row}`).value = `${invoice.currency} ${invoice.total_amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
      sheet.getCell(`B${row}`).style = valueStyle;
      row++;
      
      sheet.getCell(`A${row}`).value = "Outstanding:";
      sheet.getCell(`A${row}`).style = labelStyle;
      sheet.getCell(`B${row}`).value = `${invoice.currency} ${invoice.outstanding_amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
      sheet.getCell(`B${row}`).style = valueStyle;
      row += 2;
    }

    // Payment account
    if (paymentAccount) {
      sheet.getCell(`A${row}`).value = "Payment Received To:";
      sheet.getCell(`A${row}`).style = { font: { bold: true, size: 10 } };
      row++;

      if (receipt.payment_method === "Bank Transfer") {
        sheet.getCell(`A${row}`).value = "Account Title:";
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = paymentAccount.account_title;
        sheet.getCell(`B${row}`).style = valueStyle;
        row++;

        sheet.getCell(`A${row}`).value = "Bank:";
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = paymentAccount.bank_name;
        sheet.getCell(`B${row}`).style = valueStyle;
        row++;

        sheet.getCell(`A${row}`).value = "Account Number:";
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = paymentAccount.account_number;
        sheet.getCell(`B${row}`).style = valueStyle;
        row++;

        if (paymentAccount.iban) {
          sheet.getCell(`A${row}`).value = "IBAN:";
          sheet.getCell(`A${row}`).style = labelStyle;
          sheet.getCell(`B${row}`).value = paymentAccount.iban;
          sheet.getCell(`B${row}`).style = valueStyle;
          row++;
        }
      } else if (receipt.payment_method === "Easypaisa") {
        sheet.getCell(`A${row}`).value = "Account Title:";
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = paymentAccount.account_title;
        sheet.getCell(`B${row}`).style = valueStyle;
        row++;

        sheet.getCell(`A${row}`).value = "Easypaisa Number:";
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = paymentAccount.account_number;
        sheet.getCell(`B${row}`).style = valueStyle;
        row++;

        if (paymentAccount.iban) {
          sheet.getCell(`A${row}`).value = "CNIC:";
          sheet.getCell(`A${row}`).style = labelStyle;
          sheet.getCell(`B${row}`).value = paymentAccount.iban;
          sheet.getCell(`B${row}`).style = valueStyle;
          row++;
        }
      } else if (receipt.payment_method === "TRON (TRX)") {
        sheet.getCell(`A${row}`).value = "TRON Wallet:";
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = paymentAccount.account_number;
        sheet.getCell(`B${row}`).style = valueStyle;
        row++;

        sheet.getCell(`A${row}`).value = "Network:";
        sheet.getCell(`A${row}`).style = labelStyle;
        sheet.getCell(`B${row}`).value = "TRON Mainnet (TRX only)";
        sheet.getCell(`B${row}`).style = valueStyle;
        row++;

        if (receipt.tron_tx_id) {
          sheet.getCell(`A${row}`).value = "Transaction ID:";
          sheet.getCell(`A${row}`).style = labelStyle;
          sheet.getCell(`B${row}`).value = receipt.tron_tx_id;
          sheet.getCell(`B${row}`).style = valueStyle;
          row++;
        }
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

    row++;
    sheet.getCell(`A${row}`).value = "This is a computer-generated receipt. No signature required.";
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