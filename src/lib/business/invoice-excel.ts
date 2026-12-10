import ExcelJS from "exceljs";
import type { SalesInvoice, BusinessSettings } from "@/lib/types";

interface InvoiceExcelData {
  invoice: SalesInvoice;
  settings: BusinessSettings;
  lines: Array<{
    description: string;
    quantity: number;
    unit: string;
    unit_price: number;
    discount_percentage: number;
    tax_percentage: number;
    line_total: number;
  }>;
}

function formatCurrency(amount: number, currency: string): string {
  const symbols: Record<string, string> = {
    PKR: "₨",
    USD: "$",
    AED: "د.إ",
    SAR: "﷼",
    EUR: "€",
    GBP: "£",
  };
  const symbol = symbols[currency] || currency;
  return `${symbol} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(dateStr: string): string {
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
    { width: 40 }, // Description
    { width: 8 },  // Qty
    { width: 10 }, // Unit
    { width: 14 }, // Unit Price
    { width: 10 }, // Disc%
    { width: 8 },  // Tax%
    { width: 14 }, // Total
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
  sheet.mergeCells(`A${row}:G${row}`);
  const invoiceTitleCell = sheet.getCell(`A${row}`);
  invoiceTitleCell.value = "TAX INVOICE";
  invoiceTitleCell.style = subtitleStyle;
  row += 2;

  // ===== INVOICE META (2 columns) =====
  const invoiceMeta = [
    { label: "Invoice #:", value: data.invoice.invoice_number },
    { label: "Date:", value: formatDate(data.invoice.invoice_date) },
    { label: "Due Date:", value: formatDate(data.invoice.due_date || "") },
    { label: "Status:", value: (data.invoice.status || "draft").charAt(0).toUpperCase() + (data.invoice.status || "draft").slice(1) },
    { label: "Currency:", value: data.invoice.currency },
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
  // Header row
  const headers = ["Description", "Qty", "Unit", "Unit Price", "Disc %", "Tax %", "Total"];
  const headerRow = sheet.getRow(row);
  headers.forEach((header, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = header;
    cell.style = headerStyle;
  });
  headerRow.height = 25;
  row++;

  // Data rows
  for (const line of data.lines) {
    const dataRow = sheet.getRow(row);
    dataRow.getCell(1).value = line.description;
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
  const totals = [
    { label: "Subtotal", value: data.invoice.subtotal },
    { label: "Discount", value: -(data.invoice.discount_amount ?? data.invoice.total_discount ?? 0) },
    { label: "Tax Total", value: data.invoice.tax_amount ?? data.invoice.total_tax ?? 0 },
    { label: "Shipping", value: data.invoice.shipping_amount ?? data.invoice.delivery_charges ?? 0 },
  ];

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
  if ((data.invoice.paid_amount ?? data.invoice.amount_paid ?? 0) > 0) {
    row++;
    sheet.mergeCells(`A${row}:F${row}`);
    const paidLabel = sheet.getCell(`A${row}`);
    paidLabel.value = "Amount Paid:";
    paidLabel.style = { font: { bold: true, size: 11, color: { argb: "006600" } }, alignment: { horizontal: "right" } };
    
    const paidValue = sheet.getCell(`G${row}`);
    paidValue.value = data.invoice.paid_amount ?? data.invoice.amount_paid ?? 0;
    paidValue.style = { font: { bold: true, size: 11, color: { argb: "006600" } }, numFmt: '#,##0.00', alignment: { horizontal: "right" as const } };
    row++;
  }

  if ((data.invoice.outstanding_amount ?? data.invoice.remaining_balance ?? 0) > 0) {
    sheet.mergeCells(`A${row}:F${row}`);
    const balanceLabel = sheet.getCell(`A${row}`);
    balanceLabel.value = "BALANCE DUE:";
    balanceLabel.style = { font: { bold: true, size: 12, color: { argb: "CC0000" } }, alignment: { horizontal: "right" as const } };
    
    const balanceValue = sheet.getCell(`G${row}`);
    balanceValue.value = data.invoice.outstanding_amount ?? data.invoice.remaining_balance ?? 0;
    balanceValue.style = { font: { bold: true, size: 12, color: { argb: "CC0000" } }, numFmt: '#,##0.00', alignment: { horizontal: "right" as const } };
    row++;
  }

  row += 2;

  // ===== PAYMENT INSTRUCTIONS =====
  // This would be added if payment accounts are passed

  // ===== NOTES & TERMS =====
  if (data.invoice.notes) {
    sheet.mergeCells(`A${row}:G${row}`);
    const notesLabel = sheet.getCell(`A${row}`);
    notesLabel.value = "Notes:";
    notesLabel.style = { font: { bold: true, size: 10 } };
    row++;
    
    sheet.mergeCells(`A${row}:G${row}`);
    const notesCell = sheet.getCell(`A${row}`);
    notesCell.value = data.invoice.notes;
    notesCell.style = { font: { size: 9, color: { argb: "666666" } }, alignment: { wrapText: true } };
    row++;
  }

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
  
  // Generate buffer
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

export async function generateSalesReportExcel(reports: any[], currency: string, title: string): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(title);
  
  const borderStyle = "thin" as const;
  const patternFill = "pattern" as const;
  const fillPatternType = "solid" as const;
  
  const headerStyle = {
    font: { bold: true, size: 11, color: { argb: "FFFFFF" } },
    fill: { type: patternFill, pattern: fillPatternType, fgColor: { argb: "1E3A5F" } },
    alignment: { horizontal: "center" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const cellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "left" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const numberCellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
    numFmt: '#,##0.00',
  };

  // Title
  sheet.mergeCells("A1:F1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = title;
  titleCell.style = { font: { bold: true, size: 16, color: { argb: "1E3A5F" } }, alignment: { horizontal: "center" } };

  // Headers
  const headers = ["Period", "Revenue", "Invoices", "Avg Invoice", "Paid", "Outstanding"];
  const headerRow = sheet.getRow(3);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.style = headerStyle;
  });

  // Data
  reports.forEach((r, i) => {
    const row = sheet.getRow(4 + i);
    row.getCell(1).value = r.period;
    row.getCell(1).style = cellStyle;
    row.getCell(2).value = r.revenue;
    row.getCell(2).style = numberCellStyle;
    row.getCell(3).value = r.invoices;
    row.getCell(3).style = { ...cellStyle, alignment: { horizontal: "center" } };
    row.getCell(4).value = r.avg_invoice;
    row.getCell(4).style = numberCellStyle;
    row.getCell(5).value = r.paid;
    row.getCell(5).style = numberCellStyle;
    row.getCell(6).value = r.outstanding;
    row.getCell(6).style = numberCellStyle;
  });

  // Totals row
  const totalRow = sheet.getRow(4 + reports.length);
  totalRow.getCell(1).value = "TOTAL";
  totalRow.getCell(1).style = { ...headerStyle, fill: { type: patternFill, pattern: fillPatternType, fgColor: { argb: "F0F4F8" } } };
  totalRow.getCell(2).value = reports.reduce((s, r) => s + r.revenue, 0);
  totalRow.getCell(2).style = { ...numberCellStyle, font: { bold: true } };
  totalRow.getCell(3).value = reports.reduce((s, r) => s + r.invoices, 0);
  totalRow.getCell(3).style = { ...cellStyle, font: { bold: true }, alignment: { horizontal: "center" as const } };
  totalRow.getCell(5).value = reports.reduce((s, r) => s + r.paid, 0);
  totalRow.getCell(5).style = { ...numberCellStyle, font: { bold: true } };
  totalRow.getCell(6).value = reports.reduce((s, r) => s + r.outstanding, 0);
  totalRow.getCell(6).style = { ...numberCellStyle, font: { bold: true } };

  sheet.columns = [
    { width: 20 },
    { width: 18 },
    { width: 12 },
    { width: 15 },
    { width: 18 },
    { width: 18 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

export async function generateProductReportExcel(reports: any[], currency: string): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Product Sales");
  
  const borderStyle = "thin" as const;
  const patternFill = "pattern" as const;
  const fillPatternType = "solid" as const;
  
  const headerStyle = {
    font: { bold: true, size: 11, color: { argb: "FFFFFF" } },
    fill: { type: patternFill, pattern: fillPatternType, fgColor: { argb: "1E3A5F" } },
    alignment: { horizontal: "center" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const cellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "left" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const numberCellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
    numFmt: '#,##0.00',
  };

  // Title
  sheet.mergeCells("A1:F1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = "Product Sales Report";
  titleCell.style = { font: { bold: true, size: 16, color: { argb: "1E3A5F" } }, alignment: { horizontal: "center" } };

  // Headers
  const headers = ["Product", "SKU", "Unit", "Qty Sold", "Revenue", "Avg Price"];
  const headerRow = sheet.getRow(3);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.style = headerStyle;
  });

  // Data
  reports.forEach((r, i) => {
    const row = sheet.getRow(4 + i);
    row.getCell(1).value = r.product_name;
    row.getCell(1).style = cellStyle;
    row.getCell(2).value = r.sku;
    row.getCell(2).style = cellStyle;
    row.getCell(3).value = r.unit;
    row.getCell(3).style = { ...cellStyle, alignment: { horizontal: "center" as const } };
    row.getCell(4).value = r.quantity_sold;
    row.getCell(4).style = { ...cellStyle, alignment: { horizontal: "center" as const } };
    row.getCell(5).value = r.revenue;
    row.getCell(5).style = numberCellStyle;
    row.getCell(6).value = r.avg_price;
    row.getCell(6).style = numberCellStyle;
  });

  // Totals
  const totalRow = sheet.getRow(4 + reports.length);
  totalRow.getCell(1).value = "TOTAL";
  totalRow.getCell(1).style = { ...headerStyle, fill: { type: patternFill, pattern: fillPatternType, fgColor: { argb: "F0F4F8" } } };
  totalRow.getCell(4).value = reports.reduce((s, r) => s + r.quantity_sold, 0);
  totalRow.getCell(4).style = { ...cellStyle, font: { bold: true }, alignment: { horizontal: "center" as const } };
  totalRow.getCell(5).value = reports.reduce((s, r) => s + r.revenue, 0);
  totalRow.getCell(5).style = { ...numberCellStyle, font: { bold: true } };

  sheet.columns = [
    { width: 35 },
    { width: 15 },
    { width: 10 },
    { width: 12 },
    { width: 18 },
    { width: 15 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

export async function generateCustomerReportExcel(reports: any[], currency: string): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Customer Sales");
  
  const borderStyle = "thin" as const;
  const patternFill = "pattern" as const;
  const fillPatternType = "solid" as const;
  
  const headerStyle = {
    font: { bold: true, size: 11, color: { argb: "FFFFFF" } },
    fill: { type: patternFill, pattern: fillPatternType, fgColor: { argb: "1E3A5F" } },
    alignment: { horizontal: "center" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const cellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "left" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const numberCellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
    numFmt: '#,##0.00',
  };

  // Title
  sheet.mergeCells("A1:G1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = "Customer Sales Report";
  titleCell.style = { font: { bold: true, size: 16, color: { argb: "1E3A5F" } }, alignment: { horizontal: "center" } };

  // Headers
  const headers = ["Customer", "Company", "Invoices", "Revenue", "Paid", "Outstanding", "Last Invoice"];
  const headerRow = sheet.getRow(3);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.style = headerStyle;
  });

  // Data
  reports.forEach((r, i) => {
    const row = sheet.getRow(4 + i);
    row.getCell(1).value = r.customer_name;
    row.getCell(1).style = cellStyle;
    row.getCell(2).value = r.company_name;
    row.getCell(2).style = cellStyle;
    row.getCell(3).value = r.invoices;
    row.getCell(3).style = { ...cellStyle, alignment: { horizontal: "center" as const } };
    row.getCell(4).value = r.revenue;
    row.getCell(4).style = numberCellStyle;
    row.getCell(5).value = r.paid;
    row.getCell(5).style = numberCellStyle;
    row.getCell(6).value = r.outstanding;
    row.getCell(6).style = numberCellStyle;
    row.getCell(7).value = r.last_invoice;
    row.getCell(7).style = cellStyle;
  });

  // Totals
  const totalRow = sheet.getRow(4 + reports.length);
  totalRow.getCell(1).value = "TOTAL";
  totalRow.getCell(1).style = { ...headerStyle, fill: { type: patternFill, pattern: fillPatternType, fgColor: { argb: "F0F4F8" } } };
  totalRow.getCell(3).value = reports.reduce((s, r) => s + r.invoices, 0);
  totalRow.getCell(3).style = { ...cellStyle, font: { bold: true }, alignment: { horizontal: "center" as const } };
  totalRow.getCell(4).value = reports.reduce((s, r) => s + r.revenue, 0);
  totalRow.getCell(4).style = { ...numberCellStyle, font: { bold: true } };
  totalRow.getCell(5).value = reports.reduce((s, r) => s + r.paid, 0);
  totalRow.getCell(5).style = { ...numberCellStyle, font: { bold: true } };
  totalRow.getCell(6).value = reports.reduce((s, r) => s + r.outstanding, 0);
  totalRow.getCell(6).style = { ...numberCellStyle, font: { bold: true } };

  sheet.columns = [
    { width: 30 },
    { width: 25 },
    { width: 12 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 15 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

export async function generatePaymentReportExcel(reports: any[], currency: string): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Payment Methods");
  
  const borderStyle = "thin" as const;
  const patternFill = "pattern" as const;
  const fillPatternType = "solid" as const;
  
  const headerStyle = {
    font: { bold: true, size: 11, color: { argb: "FFFFFF" } },
    fill: { type: patternFill, pattern: fillPatternType, fgColor: { argb: "1E3A5F" } },
    alignment: { horizontal: "center" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const cellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "left" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
  };

  const numberCellStyle = {
    font: { size: 10 },
    alignment: { horizontal: "right" as const, vertical: "middle" as const },
    border: { top: { style: borderStyle }, bottom: { style: borderStyle }, left: { style: borderStyle }, right: { style: borderStyle } },
    numFmt: '#,##0.00',
  };

  // Title
  sheet.mergeCells("A1:D1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = "Payment Method Report";
  titleCell.style = { font: { bold: true, size: 16, color: { argb: "1E3A5F" } }, alignment: { horizontal: "center" } };

  // Headers
  const headers = ["Payment Method", "Count", "Total Amount", "Percentage"];
  const headerRow = sheet.getRow(3);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.style = headerStyle;
  });

  const totalAmount = reports.reduce((s, r) => s + r.total_amount, 0);

  // Data
  reports.forEach((r, i) => {
    const row = sheet.getRow(4 + i);
    row.getCell(1).value = r.payment_method;
    row.getCell(1).style = cellStyle;
    row.getCell(2).value = r.count;
    row.getCell(2).style = { ...cellStyle, alignment: { horizontal: "center" as const } };
    row.getCell(3).value = r.total_amount;
    row.getCell(3).style = numberCellStyle;
    row.getCell(4).value = totalAmount > 0 ? (r.total_amount / totalAmount) * 100 : 0;
    row.getCell(4).style = { ...numberCellStyle, numFmt: '0.00"%"' };
  });

  // Totals
  const totalRow = sheet.getRow(4 + reports.length);
  totalRow.getCell(1).value = "TOTAL";
  totalRow.getCell(1).style = { ...headerStyle, fill: { type: patternFill, pattern: fillPatternType, fgColor: { argb: "F0F4F8" } } };
  totalRow.getCell(2).value = reports.reduce((s, r) => s + r.count, 0);
  totalRow.getCell(2).style = { ...cellStyle, font: { bold: true }, alignment: { horizontal: "center" as const } };
  totalRow.getCell(3).value = totalAmount;
  totalRow.getCell(3).style = { ...numberCellStyle, font: { bold: true } };
  totalRow.getCell(4).value = 100;
  totalRow.getCell(4).style = { ...numberCellStyle, font: { bold: true }, numFmt: '0.00"%"' };

  sheet.columns = [
    { width: 30 },
    { width: 12 },
    { width: 18 },
    { width: 15 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

export async function createReportExcel(
  reportType: string,
  title: string,
  period: string,
  currency: string,
  data: any[]
): Promise<Uint8Array> {
  switch (reportType) {
    case "sales":
      return generateSalesReportExcel(data, currency, title);
    case "products":
      return generateProductReportExcel(data, currency);
    case "customers":
      return generateCustomerReportExcel(data, currency);
    case "payments":
      return generatePaymentReportExcel(data, currency);
    default:
      return generateSalesReportExcel(data, currency, title);
  }
}