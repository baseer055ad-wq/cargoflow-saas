import ExcelJS from "exceljs";
import { formatCurrency, type SupportedCurrency } from "@/lib/business/currency";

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

  sheet.mergeCells("A1:F1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = title;
  titleCell.style = { font: { bold: true, size: 16, color: { argb: "1E3A5F" } }, alignment: { horizontal: "center" } };

  const headers = ["Period", "Revenue", "Invoices", "Avg Invoice", "Paid", "Outstanding"];
  const headerRow = sheet.getRow(3);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.style = headerStyle;
  });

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

  sheet.mergeCells("A1:F1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = "Product Sales Report";
  titleCell.style = { font: { bold: true, size: 16, color: { argb: "1E3A5F" } }, alignment: { horizontal: "center" } };

  const headers = ["Product", "SKU", "Unit", "Qty Sold", "Revenue", "Avg Price"];
  const headerRow = sheet.getRow(3);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.style = headerStyle;
  });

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

  sheet.mergeCells("A1:G1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = "Customer Sales Report";
  titleCell.style = { font: { bold: true, size: 16, color: { argb: "1E3A5F" } }, alignment: { horizontal: "center" } };

  const headers = ["Customer", "Company", "Invoices", "Revenue", "Paid", "Outstanding", "Last Invoice"];
  const headerRow = sheet.getRow(3);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.style = headerStyle;
  });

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

  sheet.mergeCells("A1:D1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = "Payment Method Report";
  titleCell.style = { font: { bold: true, size: 16, color: { argb: "1E3A5F" } }, alignment: { horizontal: "center" } };

  const headers = ["Payment Method", "Count", "Total Amount", "Percentage"];
  const headerRow = sheet.getRow(3);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.style = headerStyle;
  });

  const totalAmount = reports.reduce((s, r) => s + r.total_amount, 0);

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