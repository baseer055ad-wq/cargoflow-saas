import ExcelJS from "exceljs";
import type { SalesInvoice, BusinessSettings } from "@/lib/types";
import { formatCurrency, type SupportedCurrency } from "@/lib/business/currency";

interface InvoiceExcelData {
  invoice: SalesInvoice & { payment_method?: string | null };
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

// Professional color palette: navy, teal, white scheme
const NAVY = { argb: "1E3A5F" };
const TEAL = { argb: "006666" };
const LIGHT_TEAL = { argb: "E8F5F5" };
const WHITE = { argb: "FFFFFF" };
const DARK_GRAY = { argb: "4A4A4A" };
const MEDIUM_GRAY = { argb: "666666" };
const SUBTOTAL_BG = { argb: "F0F4F8" };

const thinBorder = {
  top: { style: "thin" as const, color: { argb: "CCCCCC" } },
  bottom: { style: "thin" as const, color: { argb: "CCCCCC" } },
  left: { style: "thin" as const, color: { argb: "CCCCCC" } },
  right: { style: "thin" as const, color: { argb: "CCCCCC" } },
};

const labelStyle: any = {
  font: { bold: true, size: 10 },
  alignment: { horizontal: "left" as const, vertical: "middle" as const },
};

const valueStyle: any = {
  font: { size: 10 },
  alignment: { horizontal: "left" as const, vertical: "middle" as const },
};

const headerStyle: any = {
  font: { bold: true, size: 11, color: WHITE },
  fill: { type: "pattern" as const, pattern: "solid" as const, fgColor: NAVY },
  alignment: { horizontal: "center" as const, vertical: "middle" as const, wrapText: true },
  border: thinBorder,
};

const centerStyle: any = {
  font: { size: 10 },
  alignment: { horizontal: "center" as const, vertical: "middle" as const },
  border: thinBorder,
};

const rightStyle: any = {
  font: { size: 10 },
  alignment: { horizontal: "right" as const, vertical: "middle" as const },
  border: thinBorder,
  numFmt: '#,##0.00',
};

const rightStyleBold: any = {
  font: { bold: true, size: 10 },
  alignment: { horizontal: "right" as const, vertical: "middle" as const },
  border: thinBorder,
  numFmt: '#,##0.00',
};

const cellStyle: any = {
  font: { size: 10 },
  alignment: { horizontal: "left" as const, vertical: "middle" as const, wrapText: true },
  border: thinBorder,
};

// ============================================================
// WORKSHEET: Invoice Details
// ============================================================
export async function generateInvoiceExcel(data: InvoiceExcelData): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = data.settings.business_name || "CargoFlow";
  workbook.created = new Date();

  const currency = (data.invoice.currency as SupportedCurrency) || "PKR";

  const sheet = workbook.addWorksheet("Invoice Details", {
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  // Hide gridlines
  sheet.views = [{ showGridLines: false }];

  let row = 1;

  // ----- Business Header -----
  const titleCell = sheet.getCell(`A${row}`);
  titleCell.value = data.settings.business_name || "CargoFlow";
  titleCell.style = {
    font: { bold: true, size: 20, color: NAVY },
    alignment: { horizontal: "left" as const },
    border: { bottom: { style: "thin" as const, color: { argb: "CCCCCC" } } },
  };
  row++;

  if (data.settings.business_address) {
    const addrCell = sheet.getCell(`A${row}`);
    addrCell.value = data.settings.business_address;
    addrCell.style = { font: { size: 10 }, alignment: { horizontal: "left" as const }, border: { bottom: { style: "thin" as const, color: { argb: "CCCCCC" } } } };
    row++;
  }

  const contactLines: string[] = [];
  if (data.settings.phone) contactLines.push(`Tel: ${data.settings.phone}`);
  if (data.settings.email) contactLines.push(`Email: ${data.settings.email}`);
  if (data.settings.tax_registration_number) contactLines.push(`Tax ID: ${data.settings.tax_registration_number}`);
  if (data.settings.website) contactLines.push(`Web: ${data.settings.website}`);

  for (const line of contactLines) {
    const cell = sheet.getCell(`A${row}`);
    cell.value = line;
    cell.style = { font: { size: 9, color: { argb: "666666" } }, border: { bottom: { style: "thin" as const, color: { argb: "CCCCCC" } } } };
    row++;
  }

  row++; // spacer

  // Invoice title
  const showTaxTitle = !!(data.settings.tax_registration_number && data.settings.tax_registration_number.trim());
  const invoiceTitleCell = sheet.getCell(`A${row}`);
  invoiceTitleCell.value = showTaxTitle ? "TAX INVOICE" : "INVOICE";
  invoiceTitleCell.style = { font: { bold: true, size: 12, color: NAVY }, alignment: { horizontal: "left" as const }, border: { bottom: { style: "thin" as const, color: { argb: "CCCCCC" } } } };
  row += 2;

  // ----- Invoice Meta (label left, value B-F) -----
  const invoiceMeta = [
    { label: "Invoice #:", value: data.invoice.invoice_number },
    { label: "Date:", value: formatDate(data.invoice.invoice_date) },
    { label: "Due Date:", value: formatDate(data.invoice.due_date || "") },
    { label: "Status:", value: data.invoice.is_draft ? "Draft" : (data.invoice.payment_status || "Unpaid").charAt(0).toUpperCase() + (data.invoice.payment_status || "Unpaid").slice(1) },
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
    labelCell.style = { ...labelStyle, border: thinBorder };

    sheet.mergeCells(`B${row}:F${row}`);
    const valueCell = sheet.getCell(`B${row}`);
    valueCell.value = meta.value;
    valueCell.style = { ...valueStyle, border: thinBorder };
    row++;
  }

  row++; // spacer

  // ----- Bill To / Ship To -----
  sheet.mergeCells(`A${row}:F${row}`);
  const billToLabel = sheet.getCell(`A${row}`);
  billToLabel.value = "BILL TO / SHIP TO:";
  billToLabel.style = { ...labelStyle, color: NAVY, border: thinBorder };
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
    sheet.mergeCells(`A${row}:F${row}`);
    const cell = sheet.getCell(`A${row}`);
    cell.value = line;
    cell.style = { font: { size: 10 }, border: thinBorder };
    row++;
  }

  row += 2; // spacer after bill to

  // ----- Line Items Table -----
  const invoiceHeaders = ["Product / Description", "Qty", "Unit", "Unit Price", "Discount %", "Tax %", "Line Total"];
  const headerRow = sheet.getRow(row);
  invoiceHeaders.forEach((header, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = header;
    cell.style = headerStyle;
  });
  headerRow.height = 30;
  row++;

  for (let i = 0; i < data.lines.length; i++) {
    const line = data.lines[i];
    const descParts: string[] = [];
    if (line.product_name && line.product_name.trim()) descParts.push(line.product_name);
    if (line.description && line.description.trim()) descParts.push(line.description);
    if (line.sku && line.sku.trim()) descParts.push(`SKU: ${line.sku}`);
    const displayDesc = descParts.join(" - ") || "Item";

    const dataRow = sheet.getRow(row);

    dataRow.getCell(1).value = displayDesc;
    dataRow.getCell(1).style = cellStyle;

    dataRow.getCell(2).value = line.quantity;
    dataRow.getCell(2).style = centerStyle;

    dataRow.getCell(3).value = line.unit;
    dataRow.getCell(3).style = centerStyle;

    dataRow.getCell(4).value = line.unit_price;
    dataRow.getCell(4).style = rightStyle;

    dataRow.getCell(5).value = line.discount_percentage > 0 ? `${line.discount_percentage}%` : "";
    dataRow.getCell(5).style = centerStyle;

    dataRow.getCell(6).value = line.tax_percentage > 0 ? `${line.tax_percentage}%` : "";
    dataRow.getCell(6).style = centerStyle;

    dataRow.getCell(7).value = line.line_total;
    dataRow.getCell(7).style = rightStyleBold;

    // Alternating row background: even rows get light teal
    if (row % 2 === 0) {
      const fillBg = { type: "pattern" as const, pattern: "solid" as const, fgColor: LIGHT_TEAL };
      [dataRow.getCell(1), dataRow.getCell(2), dataRow.getCell(3), dataRow.getCell(4), dataRow.getCell(5), dataRow.getCell(6), dataRow.getCell(7)].forEach(c => {
        c.style = { ...c.style, fill: fillBg };
      });
    }

    row++;
  }

  row++; // spacer after table

  // ----- Totals Section -----
  const totals = [
    { label: "Subtotal", value: data.invoice.subtotal ?? 0 },
    { label: "Discount", value: -(data.invoice.discount_amount ?? data.invoice.total_discount ?? 0) },
    { label: "Tax Total", value: data.invoice.tax_amount ?? data.invoice.total_tax ?? 0 },
  ];

  if ((data.invoice.delivery_charges ?? 0) > 0) {
    totals.push({ label: "Delivery", value: data.invoice.delivery_charges });
  }

  if ((data.invoice.additional_charges ?? 0) > 0) {
    totals.push({ label: "Additional", value: data.invoice.additional_charges });
  }

  const grandTotalValue = data.invoice.total_amount ?? data.invoice.grand_total ?? 0;

  for (const total of totals) {
    const totalRow = sheet.getRow(row);
    const labelCell = totalRow.getCell(1);
    labelCell.value = total.label + ":";
    labelCell.style = {
      font: { bold: true, size: 11, color: NAVY },
      alignment: { horizontal: "right" as const, vertical: "middle" as const },
      border: thinBorder,
    };

    sheet.mergeCells(`B${row}:G${row}`);
    const valueCell = sheet.getCell(`B${row}`);
    valueCell.value = total.value;
    valueCell.style = {
      font: { bold: true, size: 11, color: NAVY },
      numFmt: '#,##0.00',
      border: thinBorder,
    };
    row++;
  }

  // ----- Grand Total Emphasized Row -----
  const grandTotalRow = sheet.getRow(row);
  grandTotalRow.getCell(1).value = "TOTAL:";
  grandTotalRow.getCell(1).style = {
    font: { bold: true, size: 14, color: NAVY },
    border: {
      top: { style: "double" as const, color: NAVY },
      bottom: { style: "double" as const, color: NAVY },
      left: { style: "thin" as const, color: { argb: "CCCCCC" } },
      right: { style: "thin" as const, color: { argb: "CCCCCC" } },
    },
  };

  sheet.mergeCells(`B${row}:G${row}`);
  const grandValueCell = sheet.getCell(`B${row}`);
  grandValueCell.value = grandTotalValue;
  grandValueCell.style = {
    font: { bold: true, size: 14, color: NAVY },
    numFmt: '#,##0.00',
    border: {
      top: { style: "double" as const, color: NAVY },
      bottom: { style: "double" as const, color: NAVY },
    },
  };
  row += 2;

  // ----- Amount Paid / Outstanding Balance -----
  const amountPaid = data.invoice.paid_amount ?? data.invoice.amount_paid ?? 0;
  const outstandingBalance = data.invoice.outstanding_amount ?? data.invoice.remaining_balance ?? 0;

  sheet.getCell(`A${row}`).value = "Amount Paid:";
  sheet.getCell(`A${row}`).style = { ...labelStyle, alignment: { horizontal: "right" }, border: thinBorder };
  sheet.mergeCells(`B${row}:G${row}`);
  const paidCell = sheet.getCell(`B${row}`);
  paidCell.value = amountPaid;
  paidCell.style = { numFmt: "#,##0.00", alignment: { horizontal: "right" }, border: thinBorder };
  row++;

  const balanceLabel = outstandingBalance > 0 ? "BALANCE DUE:" : "Outstanding Balance:";
  const balanceRow = sheet.getRow(row);
  balanceRow.getCell(1).value = balanceLabel;
  balanceRow.getCell(1).style = {
    font: { bold: true, size: 12, color: outstandingBalance > 0 ? { argb: "CC0000" } : { argb: "006600" } },
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    border: thinBorder,
  };

  sheet.mergeCells(`B${row}:G${row}`);
  const balanceValueCell = sheet.getCell(`B${row}`);
  balanceValueCell.value = outstandingBalance;
  balanceValueCell.style = {
    font: { bold: true, size: 12, color: outstandingBalance > 0 ? { argb: "CC0000" } : { argb: "006600" } },
    numFmt: '#,##0.00',
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    border: thinBorder,
  };
  row += 2;

  // ----- Payment Method Note -----
  const method = data.invoice.payment_method?.trim();
  if (method) {
    sheet.getCell(`A${row}`).value = "Payment Method:";
    sheet.getCell(`A${row}`).style = { ...labelStyle, border: thinBorder };
    sheet.mergeCells(`B${row}:G${row}`);
    sheet.getCell(`B${row}`).value = method.replace(/_/g, " ");
    sheet.getCell(`B${row}`).border = thinBorder;
    row++;
  }

  // ----- Terms & Conditions -----
  if (data.invoice.terms_conditions) {
    const termsRow = sheet.getRow(row);
    termsRow.getCell(1).value = "Terms & Conditions:";
    termsRow.getCell(1).style = {
      ...labelStyle,
      border: thinBorder,
    };
    row++;

    const termsCell = sheet.getCell(`A${row}`);
    termsCell.value = data.invoice.terms_conditions;
    termsCell.style = {
      font: { size: 9, color: { argb: "666666" } },
      alignment: { horizontal: "left" as const, vertical: "top" as const, wrapText: true },
      border: thinBorder,
    };
    row += 2;
  }

  // ----- Footer -----
  if (data.settings.footer_text) {
    const footerRow = sheet.getRow(row);
    const footerCell = sheet.getCell(`A${row}`);
    footerCell.value = data.settings.footer_text;
    footerCell.style = {
      font: { size: 8, color: { argb: "999999" } },
      alignment: { horizontal: "center" as const },
      border: thinBorder,
    };
    row++;
  }

  // ----- Print Setup -----
  sheet.columns = [
    { width: 48 },   // Description
    { width: 8 },    // Qty
    { width: 10 },   // Unit
    { width: 14 },   // Unit Price
    { width: 10 },   // Disc %
    { width: 8 },    // Tax %
    { width: 16 },   // Line Total
  ];

  sheet.pageSetup.margins = { left: 0.6, right: 0.6, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 };
  sheet.pageSetup.fitToPage = true;
  sheet.pageSetup.fitToWidth = 1;
  sheet.pageSetup.fitToHeight = 0;

  // ----- Export -----
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

// Re-export report helpers
export * from "./invoice-excel-reports";
