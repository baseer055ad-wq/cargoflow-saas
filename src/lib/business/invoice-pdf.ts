import { PDFDocument, rgb, StandardFonts, PageSizes } from "pdf-lib";
import type { SalesInvoice, BusinessSettings, BusinessPaymentAccount } from "@/lib/types";

export type InvoiceTemplate = "standard" | "premium" | "thermal-80mm" | "thermal-58mm";

interface InvoiceData {
  invoice: SalesInvoice;
  settings: BusinessSettings;
  paymentAccounts: BusinessPaymentAccount[];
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
  return `${symbol}${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

async function loadFont(pdfDoc: PDFDocument, fontName: string) {
  try {
    return await pdfDoc.embedFont(StandardFonts[fontName as keyof typeof StandardFonts]);
  } catch {
    return await pdfDoc.embedFont(StandardFonts.Helvetica);
  }
}

export async function generateInvoicePDF(data: InvoiceData, template: InvoiceTemplate = "standard"): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  
  // Set page size based on template
  let pageWidth: number, pageHeight: number;
  if (template === "thermal-80mm") {
    pageWidth = 226.77; // 80mm in points
    pageHeight = 1000; // Variable height, will adjust
  } else if (template === "thermal-58mm") {
    pageWidth = 164.17; // 58mm in points
    pageHeight = 1000;
  } else {
    // A4
    pageWidth = PageSizes.A4[0]; // 595.28
    pageHeight = PageSizes.A4[1]; // 841.89
  }

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  const font = await loadFont(pdfDoc, "Helvetica");
  const fontBold = await loadFont(pdfDoc, "Helvetica-Bold");
  const fontOblique = await loadFont(pdfDoc, "Helvetica-Oblique");

  const { invoice, settings, paymentAccounts, lines } = data;
  const currency = invoice.currency;
  const isThermal = template === "thermal-80mm" || template === "thermal-58mm";
  const margin = isThermal ? 10 : 40;
  const contentWidth = pageWidth - margin * 2;
  let y = pageHeight - margin;

  const drawText = (text: string, x: number, yPos: number, options: {
    font?: typeof font;
    size?: number;
    color?: ReturnType<typeof rgb>;
    align?: "left" | "center" | "right";
    maxWidth?: number;
  } = {}) => {
    const { font: f = font, size = isThermal ? 8 : 10, color = rgb(0, 0, 0), align = "left", maxWidth } = options;
    const textWidth = f.widthOfTextAtSize(text, size);
    let drawX = x;
    if (align === "center") drawX = x - textWidth / 2;
    else if (align === "right") drawX = x - textWidth;
    
    if (maxWidth && textWidth > maxWidth) {
      // Simple truncation for thermal
      const chars = text.length;
      const ratio = maxWidth / textWidth;
      const newLength = Math.floor(chars * ratio) - 3;
      if (newLength > 0) {
        drawText(text.substring(0, newLength) + "...", x, yPos, options);
        return yPos - size - 2;
      }
    }
    
    page.drawText(text, { x: drawX, y: yPos, size, font: f, color });
    return yPos - size - 2;
  };

  const drawLine = (yPos: number, color = rgb(0.8, 0.8, 0.8), thickness = 1) => {
    page.drawLine({
      start: { x: margin, y: yPos },
      end: { x: pageWidth - margin, y: yPos },
      thickness,
      color,
    });
  };

  const drawRect = (x: number, y: number, width: number, height: number, color: ReturnType<typeof rgb>, borderColor?: ReturnType<typeof rgb>) => {
    page.drawRectangle({
      x, y, width, height,
      color,
      borderColor,
      borderWidth: borderColor ? 1 : 0,
    });
  };

  // ===== HEADER SECTION =====
  if (!isThermal) {
    // Company logo/name area
    if (settings.company_logo_path) {
      // Note: Would need to fetch and embed image - skipping for now
    }
    
    y = drawText(settings.business_name || "Your Company", margin, y, { font: fontBold, size: 24, color: rgb(0.1, 0.3, 0.6) });
    
    y -= 5;
    drawLine(y, rgb(0.1, 0.3, 0.6), 2);
    y -= 10;
  } else {
    // Thermal header
    y = drawText(settings.business_name || "Your Company", margin, y, { font: fontBold, size: isThermal ? 12 : 14, align: "center" });
    y -= 3;
    drawLine(y, rgb(0, 0, 0), 1);
    y -= 5;
  }

  // Company details
  const companyDetails = [
    settings.business_address,
    settings.phone ? `Tel: ${settings.phone}` : null,
    settings.email ? `Email: ${settings.email}` : null,
    settings.website ? `Web: ${settings.website}` : null,
    settings.tax_registration_number ? `Tax ID: ${settings.tax_registration_number}` : null,
  ].filter(Boolean);

  for (const detail of companyDetails) {
    if (detail) {
      y = drawText(detail, margin, y, { size: isThermal ? 7 : 9, color: rgb(0.3, 0.3, 0.3) });
    }
  }

  y -= isThermal ? 5 : 10;

  // ===== INVOICE TITLE & META =====
  const invoiceTitle = template === "premium" ? "TAX INVOICE" : "INVOICE";
  y = drawText(invoiceTitle, pageWidth - margin, y, { font: fontBold, size: isThermal ? 14 : 20, align: "right", color: rgb(0.1, 0.3, 0.6) });

  // Invoice details on right
  const invoiceDetails = [
    { label: "Invoice #:", value: invoice.invoice_number },
    { label: "Date:", value: formatDate(invoice.invoice_date) },
    { label: "Due Date:", value: formatDate(invoice.due_date || "") },
    { label: "Status:", value: (invoice.status || invoice.payment_status || "draft").charAt(0).toUpperCase() + (invoice.status || invoice.payment_status || "draft").slice(1) },
  ];

  if (invoice.reference_number) {
    invoiceDetails.push({ label: "Reference:", value: invoice.reference_number });
  }

  if (invoice.purchase_order_ref) {
    invoiceDetails.push({ label: "PO Number:", value: invoice.purchase_order_ref });
  }

  for (const detail of invoiceDetails) {
    y = drawText(`${detail.label} ${detail.value}`, pageWidth - margin, y, { 
      font: detail.label === "Invoice #:" ? fontBold : font, 
      size: isThermal ? 7 : 9, 
      align: "right" 
    });
  }

  y -= isThermal ? 5 : 10;

  // ===== BILL TO / SHIP TO =====
  if (!isThermal) {
    const colWidth = contentWidth / 2 - 10;
    
    // Bill To
    y = drawText("BILL TO:", margin, y, { font: fontBold, size: 10, color: rgb(0.1, 0.3, 0.6) });
    y = drawText(invoice.customer_name, margin, y, { font: fontBold, size: 11 });
    if (invoice.customer_company_name) {
      y = drawText(invoice.customer_company_name, margin, y, { size: 9 });
    }
    if (invoice.customer_address) {
      const addrLines = invoice.customer_address.split("\n");
      for (const line of addrLines) {
        y = drawText(line, margin, y, { size: 9 });
      }
    }
    if (invoice.customer_phone) {
      y = drawText(`Tel: ${invoice.customer_phone}`, margin, y, { size: 9 });
    }
    if (invoice.customer_email) {
      y = drawText(`Email: ${invoice.customer_email}`, margin, y, { size: 9 });
    }
    if (invoice.customer_reference) {
      y = drawText(`Ref: ${invoice.customer_reference}`, margin, y, { size: 9 });
    }

    y -= 10;
  } else {
    // Thermal - compact customer info
    y = drawText(`Customer: ${invoice.customer_name}`, margin, y, { font: fontBold, size: 8 });
    if (invoice.customer_company_name) {
      y = drawText(invoice.customer_company_name, margin, y, { size: 7 });
    }
    if (invoice.customer_phone) {
      y = drawText(`Tel: ${invoice.customer_phone}`, margin, y, { size: 7 });
    }
    y -= 3;
  }

  drawLine(y, rgb(0, 0, 0), isThermal ? 1 : 1.5);
  y -= 5;

  // ===== LINE ITEMS TABLE =====
  const colConfigs = isThermal ? [
    { key: "description", header: "Item", width: contentWidth * 0.5, align: "left" as const },
    { key: "qty", header: "Qty", width: contentWidth * 0.1, align: "right" as const },
    { key: "price", header: "Price", width: contentWidth * 0.2, align: "right" as const },
    { key: "total", header: "Total", width: contentWidth * 0.2, align: "right" as const },
  ] : [
    { key: "description", header: "Description", width: contentWidth * 0.45, align: "left" as const },
    { key: "qty", header: "Qty", width: contentWidth * 0.08, align: "center" as const },
    { key: "unit", header: "Unit", width: contentWidth * 0.08, align: "center" as const },
    { key: "price", header: "Unit Price", width: contentWidth * 0.14, align: "right" as const },
    { key: "discount", header: "Disc%", width: contentWidth * 0.08, align: "center" as const },
    { key: "tax", header: "Tax%", width: contentWidth * 0.07, align: "center" as const },
    { key: "total", header: "Total", width: contentWidth * 0.1, align: "right" as const },
  ];

  // Table header
  const headerHeight = isThermal ? 16 : 20;
  drawRect(margin, y - headerHeight + 5, contentWidth, headerHeight, rgb(0.1, 0.3, 0.6));
  
  let xPos = margin;
  for (const col of colConfigs) {
    drawText(col.header, xPos + 3, y - headerHeight + 12, { 
      font: fontBold, 
      size: isThermal ? 7 : 9, 
      color: rgb(1, 1, 1),
      align: col.align 
    });
    xPos += col.width;
  }
  
  y -= headerHeight + 2;

  // Table rows
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const rowHeight = isThermal ? 18 : 22;
    
    // Check if we need a new page (for non-thermal)
    if (!isThermal && y < margin + 60) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
      
      // Redraw header on new page
      drawRect(margin, y - headerHeight + 5, contentWidth, headerHeight, rgb(0.1, 0.3, 0.6));
      xPos = margin;
      for (const col of colConfigs) {
        drawText(col.header, xPos + 3, y - headerHeight + 12, { 
          font: fontBold, 
          size: 9, 
          color: rgb(1, 1, 1),
          align: col.align 
        });
        xPos += col.width;
      }
      y -= headerHeight + 2;
    }

    // Alternate row colors
    if (i % 2 === 0 && !isThermal) {
      drawRect(margin, y - rowHeight + 5, contentWidth, rowHeight, rgb(0.97, 0.97, 0.97));
    }

    xPos = margin;
    const desc = line.description.length > (isThermal ? 25 : 40) 
      ? line.description.substring(0, isThermal ? 25 : 40) + "..." 
      : line.description;
    
    const rowData = [
      { value: desc, align: "left" as const },
      { value: line.quantity.toString(), align: "center" as const },
      { value: line.unit, align: "center" as const },
      { value: formatCurrency(line.unit_price, currency), align: "right" as const },
      { value: line.discount_percentage > 0 ? `${line.discount_percentage}%` : "-", align: "center" as const },
      { value: line.tax_percentage > 0 ? `${line.tax_percentage}%` : "-", align: "center" as const },
      { value: formatCurrency(line.line_total, currency), align: "right" as const },
    ];

    for (let j = 0; j < colConfigs.length; j++) {
      const col = colConfigs[j];
      const data = rowData[j];
      if (data) {
        drawText(data.value, xPos + 3, y - rowHeight + 12, { 
          size: isThermal ? 7 : 9, 
          align: data.align 
        });
      }
      xPos += col.width;
    }

    y -= rowHeight;
  }

  y -= 5;
  drawLine(y, rgb(0, 0, 0), isThermal ? 1 : 1.5);
  y -= 5;

  // ===== TOTALS SECTION =====
  const totalsX = margin + contentWidth * (isThermal ? 0.5 : 0.6);
  const totalsWidth = contentWidth * (isThermal ? 0.5 : 0.4);

  const totals = [
    { label: "Subtotal:", value: formatCurrency(invoice.subtotal, currency) },
    { label: "Discount:", value: formatCurrency(invoice.total_discount, currency) },
    { label: "Tax Total:", value: formatCurrency(invoice.total_tax, currency) },
    { label: "Shipping:", value: formatCurrency(invoice.delivery_charges, currency) },
  ];

  // For thermal, only show non-zero
  const displayTotals = isThermal ? totals.filter(t => t.value !== "₨0.00" && t.value !== "$0.00") : totals;

  for (const total of displayTotals) {
    y = drawText(total.label, totalsX, y, { font: fontBold, size: isThermal ? 8 : 10, align: "right" });
    drawText(total.value, pageWidth - margin, y + (isThermal ? 8 : 10), { size: isThermal ? 8 : 10, align: "right" });
    y -= isThermal ? 12 : 16;
  }

  // Grand total
  y -= 3;
  drawLine(y, rgb(0.1, 0.3, 0.6), 2);
  y -= 5;
  
  y = drawText("TOTAL:", totalsX, y, { font: fontBold, size: isThermal ? 10 : 14, align: "right", color: rgb(0.1, 0.3, 0.6) });
  drawText(formatCurrency(invoice.grand_total, currency), pageWidth - margin, y + (isThermal ? 10 : 14), { 
    font: fontBold, 
    size: isThermal ? 12 : 16, 
    align: "right", 
    color: rgb(0.1, 0.3, 0.6) 
  });
  y -= isThermal ? 16 : 24;

  // Amount paid / balance due
  if ((invoice.amount_paid ?? 0) > 0) {
    y = drawText(`Amount Paid: ${formatCurrency(invoice.amount_paid!, currency)}`, totalsX, y, { size: isThermal ? 8 : 9, align: "right", color: rgb(0, 0.6, 0) });
    drawText(formatCurrency(invoice.amount_paid!, currency), pageWidth - margin, y + (isThermal ? 8 : 9), { size: isThermal ? 8 : 9, align: "right", color: rgb(0, 0.6, 0) });
    y -= isThermal ? 12 : 14;
  }

  if ((invoice.remaining_balance ?? 0) > 0) {
    y = drawText(`Balance Due: ${formatCurrency(invoice.remaining_balance!, currency)}`, totalsX, y, { font: fontBold, size: isThermal ? 9 : 11, align: "right", color: rgb(0.8, 0, 0) });
    drawText(formatCurrency(invoice.remaining_balance!, currency), pageWidth - margin, y + (isThermal ? 9 : 11), { font: fontBold, size: isThermal ? 10 : 12, align: "right", color: rgb(0.8, 0, 0) });
    y -= isThermal ? 14 : 18;
  }

  y -= 10;

  // ===== PAYMENT INSTRUCTIONS =====
  if (!isThermal && paymentAccounts.length > 0) {
    drawLine(y, rgb(0.1, 0.3, 0.6), 1);
    y -= 8;
    
    y = drawText("PAYMENT INSTRUCTIONS", margin, y, { font: fontBold, size: 11, color: rgb(0.1, 0.3, 0.6) });
    y -= 5;

    const activeAccounts = paymentAccounts.filter(a => a.is_active).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    
    for (const account of activeAccounts) {
      const methodLabel = account.account_type || account.method || account.label;
      const accountName = account.account_title || account.account_name || account.label;
      y = drawText(`${methodLabel.toUpperCase()} - ${accountName}`, margin, y, { font: fontBold, size: 9 });
      
      const details = [];
      if (account.bank_name) details.push(`Bank: ${account.bank_name}`);
      if (account.account_number) details.push(`Account: ${account.account_number}`);
      if (account.iban) details.push(`IBAN: ${account.iban}`);
      if (account.swift) details.push(`SWIFT: ${account.swift}`);
      if (account.easypaisa_mobile_number) details.push(`Mobile: ${account.easypaisa_mobile_number}`);
      if (account.tron_wallet_address) details.push(`Wallet: ${account.tron_wallet_address}`);
      if (account.instructions) details.push(account.instructions);
      
      for (const detail of details) {
        y = drawText(`  ${detail}`, margin, y, { size: 8, color: rgb(0.3, 0.3, 0.3) });
      }
      y -= 5;
    }
  }

  // ===== FOOTER =====
  y -= 5;
  drawLine(y, rgb(0.8, 0.8, 0.8), isThermal ? 0.5 : 1);
  y -= 5;

  if (invoice.notes) {
    y = drawText("Notes:", margin, y, { font: fontBold, size: isThermal ? 7 : 9 });
    const noteLines = invoice.notes.split("\n");
    for (const note of noteLines) {
      y = drawText(note, margin, y, { size: isThermal ? 7 : 9, color: rgb(0.3, 0.3, 0.3) });
    }
    y -= 5;
  }

  if (invoice.terms_conditions) {
    y = drawText("Terms & Conditions:", margin, y, { font: fontBold, size: isThermal ? 7 : 9 });
    const termLines = invoice.terms_conditions.split("\n");
    for (const term of termLines) {
      y = drawText(term, margin, y, { size: isThermal ? 7 : 9, color: rgb(0.3, 0.3, 0.3) });
    }
    y -= 5;
  }

  // Footer text
  if (settings.footer_text) {
    y = drawText(settings.footer_text, pageWidth / 2, y, { size: isThermal ? 7 : 8, align: "center", color: rgb(0.5, 0.5, 0.5) });
  }

  // Page numbers for multi-page (non-thermal)
  if (!isThermal) {
    const pages = pdfDoc.getPages();
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      p.drawText(`Page ${i + 1} of ${pages.length}`, {
        x: pageWidth / 2 - 30,
        y: 20,
        size: 8,
        font,
        color: rgb(0.5, 0.5, 0.5),
      });
    }
  }

  // Adjust thermal page height to content
  if (isThermal) {
    const usedHeight = pageHeight - y + margin;
    const newPage = pdfDoc.addPage([pageWidth, usedHeight + margin]);
    // Copy content would be complex, so we'll just set a reasonable max height
    // In production, you'd measure content first or use a different approach
  }

  return pdfDoc.save();
}

export async function generateReceiptPDF(receipt: any, settings: BusinessSettings): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage(PageSizes.A4);
  const { width: pageWidth, height: pageHeight } = page.getSize();
  
  const font = await loadFont(pdfDoc, "Helvetica");
  const fontBold = await loadFont(pdfDoc, "Helvetica-Bold");
  
  const margin = 40;
  let y = pageHeight - margin;

  const drawText = (text: string, x: number, yPos: number, options: any = {}) => {
    const { font: f = font, size = 10, color = rgb(0, 0, 0), align = "left" } = options;
    const textWidth = f.widthOfTextAtSize(text, size);
    let drawX = x;
    if (align === "center") drawX = x - textWidth / 2;
    else if (align === "right") drawX = x - textWidth;
    page.drawText(text, { x: drawX, y: yPos, size, font: f, color });
    return yPos - size - 4;
  };

  // Header
  y = drawText(settings.business_name || "Your Company", margin, y, { font: fontBold, size: 20, color: rgb(0.1, 0.3, 0.6) });
  y = drawText("PAYMENT RECEIPT", pageWidth - margin, y, { font: fontBold, size: 18, align: "right", color: rgb(0.1, 0.3, 0.6) });
  y -= 10;

  // Receipt details
  const details = [
    { label: "Receipt #:", value: receipt.receipt_number },
    { label: "Date:", value: new Date(receipt.received_date).toLocaleDateString("en-GB") },
    { label: "Customer:", value: receipt.customer_name },
    { label: "Method:", value: receipt.payment_method === "bank_transfer" ? "Bank Transfer" : receipt.payment_method === "easypaisa" ? "Easypaisa" : "TRON/TRX" },
    { label: "Reference:", value: receipt.payment_reference || "-" },
  ];

  for (const d of details) {
    y = drawText(`${d.label} ${d.value}`, margin, y, { font: d.label === "Receipt #:" ? fontBold : font, size: 10 });
  }

  y -= 10;
  
  // Amount
  const drawAmount = (label: string, amount: number, currency: string) => {
    const symbols: Record<string, string> = { PKR: "₨", USD: "$", AED: "د.إ", SAR: "﷼", EUR: "€", GBP: "£" };
    const symbol = symbols[currency] || currency;
    const formatted = `${symbol}${amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
    y = drawText(label, margin, y, { font: fontBold, size: 14 });
    drawText(formatted, pageWidth - margin, y + 14, { font: fontBold, size: 14, align: "right" });
    y -= 20;
  };

  drawAmount("Amount Received:", receipt.amount, receipt.currency);
  
  if (receipt.invoice_id) {
    y = drawText(`Applied to Invoice: ${receipt.invoice_id}`, margin, y, { font: fontBold, size: 10 });
  }

  y -= 20;
  y = drawText("Thank you for your payment!", pageWidth / 2, y, { font: fontBold, size: 12, align: "center", color: rgb(0.1, 0.3, 0.6) });

  return pdfDoc.save();
}