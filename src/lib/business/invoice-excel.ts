import ExcelJS from "exceljs";
import type { SalesInvoice, BusinessSettings } from "@/lib/types";
import { formatCurrency, type SupportedCurrency } from "@/lib/business/currency";

interface InvoiceExcelData {
  invoice: SalesInvoice;
  settings: BusinessSettings;
  lines: Array<{
    description: string;
    product_name?: string | null;
    sku?: string | null;
    quantity: number;
    unit: string;
    unit_price: number;
    discount_percentage: number;
    tax_percentage: number;
    line_total: number;
  }>;
}

function formatDate(dateStr: string): string {
  if (!dateStr) return "";
  return new Date(dateStr).toLocaleDateString("en-GB");
}

export async function generateInvoiceExcel(data: InvoiceExcelData): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = data.settings.business_name || "CargoFlow";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Invoice", {
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    properties: { defaultColWidth: 12 },
  });

  const currency = (data.invoice.currency as SupportedCurrency) || "PKR";

  // Styles
  const borderStyle = "thin" as const;
  const doubleBorderStyle = "double" as const;
  const fillPattern = "pattern" as const;
  const fillPatternType = "solid" as const;

  const headerStyle = {
    font: { bold: true, size: 11, color: { argb: "FFFFFF" } },
    fill: { type: fillPattern, pattern: fillPatternType, fgColor: { argb: "1E3A5F" } },
    alignment: { horizontal: "center" as const, vertical: "middle" as const, wrapText: true },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const titleStyle = {
    font: { bold: true, size: 20, color: { argb: "1E3A5F" } },
    alignment: { horizontal: "left" as const },
  };

  const subtitleStyle = {
    font: { bold: true, size: 12, color: { argb: "1E3A5F" } },
    alignment: { horizontal: "left" as const },
  };

  const labelStyle = {
    font: { bold: true, size: 10 },
    alignment: { horizontal: "left" as const, vertical: "middle" as const },
  };

  const valueStyle = {
    font: { size: 10 },
    alignment: { horizontal: "left" as const, vertical: "middle" as const },
  };

  const amountStyle = {
    font: { bold: true, size: 10 },
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    numFmt: '#,##0.00',
  };

  const totalStyle = {
    font: { bold: true, size: 12, color: { argb: "1E3A5F" } },
    fill: { type: fillPattern, pattern: fillPatternType, fgColor: { argb: "F0F4F8" } },
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    border: { top: { style: doubleBorderStyle }, bottom: { style: doubleBorderStyle } },
  };

  const cellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "left" as const, vertical: "middle" as const, wrapText: true },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const numberCellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
    numFmt: '#,##0.00',
  };

  const centerCellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "center" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  // Set column widths
  sheet.columns = [
    { width: 45 }, // Description (wider for product descriptions)
    { width: 8 },  // Qty
    { width: 10 }, // Unit
    { width: 14 }, // Unit Price
    { width: 10 }, // Disc%
    { width: 8 },  // Tax%
    { width: 16 }, // Total (wider for amounts)
  ];

  let row = 1;

  // ===== COMPANY HEADER =====
  sheet.mergeCells(`A${row}:G${row}`);
  const companyCell = sheet.getCell(`A${row}`);
  companyCell.value = data.settings.business_name || "Your Company";
  companyCell.style = titleStyle;
  row++;

  // Company details
  const companyDetails = [
    data.settings.business_address,
    data.settings.phone ? `Tel: ${data.settings.phone}` : null,
    data.settings.email ? `Email: ${data.settings.email}` : null,
    data.settings.website ? `Web: ${data.settings.website}` : null,
    data.settings.tax_registration_number ? `Tax ID: ${data.settings.tax_registration_number}` : null,
  ].filter(Boolean);

  for (const detail of companyDetails) {
    sheet.mergeCells(`A${row}:G${row}`);
    const cell = sheet.getCell(`A${row}`);
    cell.value = detail;
    cell.style = { font: { size: 9, color: { argb: "666666" } } };
    row++;
  }

  row++;

  // ===== INVOICE TITLE =====
  const showTaxTitle = !!(data.settings.tax_registration_number && data.settings.tax_registration_number.trim());
  sheet.mergeCells(`A${row}:G${row}`);
  const invoiceTitleCell = sheet.getCell(`A${row}`);
  invoiceTitleCell.value = showTaxTitle ? "TAX INVOICE" : "INVOICE";
  invoiceTitleCell.style = subtitleStyle;
  row += 2;

  // ===== INVOICE META (2 columns) =====
  const invoiceMeta = [
    { label: "Invoice #:", value: data.invoice.invoice_number },
    { label: "Date:", value: formatDate(data.invoice.invoice_date) },
    { label: "Due Date:", value: formatDate(data.invoice.due_date || "") },
    { label: "Status:", value: data.invoice.is_draft ? "Draft" : (data.invoice.payment_status || "unpaid").charAt(0).toUpperCase() + (data.invoice.payment_status || "unpaid").slice(1) },
    { label: "Currency:", value: currency },
  ];

  if (data.invoice.reference_number) {
    invoiceMeta.push({ label: "Reference:", value: data.invoice.reference_number });
  }
  if (data.invoice.purchase_order_ref) {
    invoiceMeta.push({ label: "PO Number:", value: data.invoice.purchase_order_ref });
  }

  for (const meta of invoiceMeta) {
    const labelCell = sheet.getCell(`A${row}`);
    labelCell.value = meta.label;
    labelCell.style = labelStyle;

    sheet.mergeCells(`B${row}:C${row}`);
    const valueCell = sheet.getCell(`B${row}`);
    valueCell.value = meta.value;
    valueCell.style = valueStyle;
    row++;
  }

  row++;

  // ===== BILL TO =====
  sheet.mergeCells(`A${row}:C${row}`);
  const billToLabel = sheet.getCell(`A${row}`);
  billToLabel.value = "BILL TO:";
  billToLabel.style = { font: { bold: true, size: 10, color: { argb: "1E3A5F" } } };
  row++;

  const billToLines = [
    data.invoice.customer_name,
    data.invoice.customer_company_name,
    data.invoice.customer_address,
    data.invoice.customer_phone ? `Tel: ${data.invoice.customer_phone}` : null,
    data.invoice.customer_email ? `Email: ${data.invoice.customer_email}` : null,
    data.invoice.customer_reference ? `Ref: ${data.invoice.customer_reference}` : null,
  ].filter(Boolean);

  for (const line of billToLines) {
    sheet.mergeCells(`A${row}:C${row}`);
    const cell = sheet.getCell(`A${row}`);
    cell.value = line;
    cell.style = { font: { size: 10 } };
    row++;
  }

  row += 2;

  // ===== LINE ITEMS TABLE =====
  const headers = ["Product / Description", "Qty", "Unit", "Unit Price", "Disc %", "Tax %", "Total"];
  const headerRow = sheet.getRow(row);
  headers.forEach((header, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = header;
    cell.style = headerStyle;
  });
  headerRow.height = 25;
  row++;

  for (const line of data.lines) {
    // Build full description with product name, description, and SKU
    const descParts: string[] = [];
    if (line.product_name && line.product_name.trim()) descParts.push(line.product_name);
    if (line.description && line.description.trim()) descParts.push(line.description);
    if (line.sku && line.sku.trim()) descParts.push(`SKU: ${line.sku}`);
    const displayDesc = descParts.join(" - ") || "Item";
    
    const dataRow = sheet.getRow(row);
    dataRow.getCell(1).value = displayDesc;
    dataRow.getCell(1).style = cellStyle;

    dataRow.getCell(2).value = line.quantity;
    dataRow.getCell(2).style = centerCellStyle;

    dataRow.getCell(3).value = line.unit;
    dataRow.getCell(3).style = centerCellStyle;

    dataRow.getCell(4).value = line.unit_price;
    dataRow.getCell(4).style = numberCellStyle;

    dataRow.getCell(5).value = line.discount_percentage > 0 ? line.discount_percentage : "";
    dataRow.getCell(5).style = centerCellStyle;

    dataRow.getCell(6).value = line.tax_percentage > 0 ? line.tax_percentage : "";
    dataRow.getCell(6).style = centerCellStyle;

    dataRow.getCell(7).value = line.line_total;
    dataRow.getCell(7).style = numberCellStyle;

    row++;
  }

  row++;

  // ===== TOTALS =====
  const previousBalance = data.invoice.previous_balance ?? 0;
  if (previousBalance !== 0) {
    sheet.mergeCells(`A${row}:F${row}`);
    const prevLabelCell = sheet.getCell(`A${row}`);
    prevLabelCell.value = "Previous Balance:";
    prevLabelCell.style = { ...totalStyle, alignment: { horizontal: "right" as const, vertical: "middle" as const } };

    const prevValueCell = sheet.getCell(`G${row}`);
    prevValueCell.value = previousBalance;
    prevValueCell.style = { ...totalStyle, numFmt: '#,##0.00' };
    row++;
  }

  const totals = [
    { label: "Subtotal", value: data.invoice.subtotal },
    { label: "Discount", value: -(data.invoice.discount_amount ?? data.invoice.total_discount ?? 0) },
    { label: "Tax Total", value: data.invoice.tax_amount ?? data.invoice.total_tax ?? 0 },
  ];

  // Delivery charges
  if ((data.invoice.delivery_charges ?? 0) > 0) {
    totals.push({ label: "Delivery", value: data.invoice.delivery_charges });
  }

  // Additional charges
  if ((data.invoice.additional_charges ?? 0) > 0) {
    totals.push({ label: "Additional", value: data.invoice.additional_charges });
  }

  for (const total of totals) {
    sheet.mergeCells(`A${row}:F${row}`);
    const labelCell = sheet.getCell(`A${row}`);
    labelCell.value = total.label + ":";
    labelCell.style = { ...totalStyle, alignment: { horizontal: "right" as const, vertical: "middle" as const } };

    const valueCell = sheet.getCell(`G${row}`);
    valueCell.value = total.value;
    valueCell.style = { ...totalStyle, numFmt: '#,##0.00' };
    row++;
  }

  // Grand total
  sheet.mergeCells(`A${row}:F${row}`);
  const grandTotalLabel = sheet.getCell(`A${row}`);
  grandTotalLabel.value = "TOTAL:";
  grandTotalLabel.style = { ...totalStyle, font: { bold: true, size: 14, color: { argb: "1E3A5F" } } };

  const grandTotalValue = sheet.getCell(`G${row}`);
  grandTotalValue.value = data.invoice.total_amount ?? data.invoice.grand_total ?? 0;
  grandTotalValue.style = { ...totalStyle, font: { bold: true, size: 14, color: { argb: "1E3A5F" } }, numFmt: '#,##0.00' };
  row++;

  // Amount paid / balance
  const amountPaid = data.invoice.paid_amount ?? data.invoice.amount_paid ?? 0;
  const outstandingBalance = data.invoice.outstanding_amount ?? data.invoice.remaining_balance ?? 0;
  
  if (amountPaid > 0) {
    row++;
    sheet.mergeCells(`A${row}:F${row}`);
    const paidLabel = sheet.getCell(`A${row}`);
    paidLabel.value = "Amount Paid:";
    paidLabel.style = { font: { bold: true, size: 11, color: { argb: "006600" } }, alignment: { horizontal: "right" } };

    const paidValue = sheet.getCell(`G${row}`);
    paidValue.value = amountPaid;
    paidValue.style = { font: { bold: true, size: 11, color: { argb: "006600" } }, numFmt: '#,##0.00', alignment: { horizontal: "right" as const } };
    row++;
  }

  // Always show outstanding balance (even when zero for fully paid invoices)
  row++;
  sheet.mergeCells(`A${row}:F${row}`);
  const balanceLabel = sheet.getCell(`A${row}`);
  balanceLabel.value = outstandingBalance > 0 ? "BALANCE DUE:" : "Outstanding Balance:";
  balanceLabel.style = { 
    font: { bold: true, size: 12, color: { argb: outstandingBalance > 0 ? "CC0000" : "006600" } }, 
    alignment: { horizontal: "right" as const } 
  };

  const balanceValue = sheet.getCell(`G${row}`);
  balanceValue.value = outstandingBalance;
  balanceValue.style = { 
    font: { bold: true, size: 12, color: { argb: outstandingBalance > 0 ? "CC0000" : "006600" } }, 
    numFmt: '#,##0.00', 
    alignment: { horizontal: "right" as const } 
  };
  row++;

  row += 2;

  // ===== NOTES & TERMS =====
  // IMPORTANT: Do NOT expose invoice.notes (internal notes) in customer-facing exports.
  // Only terms_conditions (customer-facing) is included.
  if (data.invoice.terms_conditions) {
    row++;
    sheet.mergeCells(`A${row}:G${row}`);
    const termsLabel = sheet.getCell(`A${row}`);
    termsLabel.value = "Terms & Conditions:";
    termsLabel.style = { font: { bold: true, size: 10 } };
    row++;

    sheet.mergeCells(`A${row}:G${row}`);
    const termsCell = sheet.getCell(`A${row}`);
    termsCell.value = data.invoice.terms_conditions;
    termsCell.style = { font: { size: 9, color: { argb: "666666" } }, alignment: { wrapText: true } };
  }

  // Payment Terms
  if (data.invoice.payment_terms) {
    row++;
    sheet.mergeCells(`A${row}:G${row}`);
    const paymentTermsLabel = sheet.getCell(`A${row}`);
    paymentTermsLabel.value = "Payment Terms:";
    paymentTermsLabel.style = { font: { bold: true, size: 10 } };
    row++;

    sheet.mergeCells(`A${row}:G${row}`);
    const paymentTermsCell = sheet.getCell(`A${row}`);
    paymentTermsCell.value = data.invoice.payment_terms;
    paymentTermsCell.style = { font: { size: 9, color: { argb: "666666" } }, alignment: { wrapText: true } };
  }

  // Footer
  row += 2;
  if (data.settings.footer_text) {
    sheet.mergeCells(`A${row}:G${row}`);
    const footerCell = sheet.getCell(`A${row}`);
    footerCell.value = data.settings.footer_text;
    footerCell.style = { font: { size: 8, color: { argb: "999999" } }, alignment: { horizontal: "center" } };
  }

  // Print settings
  sheet.pageSetup.margins = { left: 0.5, right: 0.5, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 };

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

// Re-export report functions (unchanged)
export * from "./invoice-excel-reports";