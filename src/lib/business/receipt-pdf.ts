import { PDFDocument, rgb, StandardFonts, PageSizes } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fs from "fs";
import path from "path";
import { formatCurrency, type SupportedCurrency } from "./currency";
import { getPaymentMethodLabel } from "@/lib/business/payment-methods";
import { formatDatePakistan, formatDateTimePakistan } from "@/lib/business/dates";

export type ReceiptTemplate = "standard" | "thermal-80mm" | "thermal-58mm";

interface ReceiptData {
  receipt: {
    id: string;
    receipt_number: string;
    receipt_date: string;
    amount_received: number;
    currency: string;
    payment_method: string;
    transaction_reference: string | null;
    tron_tx_id: string | null;
    remaining_balance: number;
    authorised_signatory: string | null;
    notes: string | null;
  };
  invoice: {
    id: string;
    invoice_number: string;
    invoice_date: string;
    total_amount?: number;
    grand_total?: number;
    amount_paid?: number;
    /** Amount paid as of this receipt's issuance (historical snapshot). */
    amount_paid_at_issuance?: number;
    remaining_balance?: number;
    previous_balance?: number;
    currency: string;
    customer_name?: string;
    company_name?: string;
    company_address?: string;
    company_phone?: string;
    company_email?: string;
    company_tax_number?: string;
  } | null;
  customer: {
    customer_name: string;
    phone?: string;
    email?: string;
  } | null;
  settings: {
    business_name: string;
    tax_registration_number: string;
    address: string;
    phone: string;
    email: string;
    footer_text: string;
    website: string;
  };
  business: {
    name: string;
  };
}

interface Fonts {
  regular: any;
  bold: any;
}

async function loadFonts(pdfDoc: any): Promise<Fonts> {
  const fontsDir = path.join(process.cwd(), "public", "fonts");
  let fontRegular: any, fontBold: any;
  try {
    const notoRegular = fs.readFileSync(path.join(fontsDir, "NotoSans-Regular.ttf"));
    const notoBold = fs.readFileSync(path.join(fontsDir, "NotoSans-Bold.ttf"));
    fontRegular = await pdfDoc.embedFont(notoRegular, { subset: true });
    fontBold = await pdfDoc.embedFont(notoBold, { subset: true });
  } catch (e) {
    console.warn("Noto fonts not available, falling back to Helvetica:", e);
    fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  }
  return { regular: fontRegular, bold: fontBold };
}

function drawText(
  page: any,
  text: string,
  x: number,
  y: number,
  options: {
    font?: any;
    size?: number;
    color?: ReturnType<typeof rgb>;
    align?: "left" | "center" | "right";
    maxWidth?: number;
    wrap?: boolean;
    fonts?: Fonts;
  } = {}
) {
  const { font: f, size = 10, color = rgb(0, 0, 0), align = "left", maxWidth, wrap = false, fonts } = options;
  const selectedFont = fonts && text ? (text.includes("PKR") || text.includes("AED") || text.includes("SAR") ? fonts.regular : (f || fonts?.regular)) : (f || fonts?.regular);
  if (!selectedFont) return y - size - 2;
  if (!text) return y - size - 2;

  if (wrap && maxWidth) {
    const textLines = wrapText(text, selectedFont, size, maxWidth);
    let currentY = y;
    for (const line of textLines) {
      const textWidth = selectedFont.widthOfTextAtSize(line, size);
      let drawX = x;
      if (align === "center") drawX = x - textWidth / 2;
      else if (align === "right") drawX = x - textWidth;
      page.drawText(line, { x: drawX, y: currentY, size, font: selectedFont, color });
      currentY -= size + 2;
    }
    return currentY;
  }

  const textWidth = selectedFont.widthOfTextAtSize(text, size);
  let drawX = x;
  if (align === "center") drawX = x - textWidth / 2;
  else if (align === "right") drawX = x - textWidth;

  page.drawText(text, { x: drawX, y, size, font: selectedFont, color });
  return y - size - 2;
}

function wrapText(text: string, font: any, size: number, maxWidth: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let currentLine = "";
  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const width = font.widthOfTextAtSize(testLine, size);
    if (width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines.length ? lines : [""];
}

interface LayoutCalculator {
  pageWidth: number;
  pageHeight: number;
  margin: number;
  contentWidth: number;
  isThermal: boolean;
  fonts: Fonts;
  currency: SupportedCurrency;
  data: ReceiptData;
  primaryColor: ReturnType<typeof rgb>;
  lightGray: ReturnType<typeof rgb>;
  darkGray: ReturnType<typeof rgb>;
  textColor: ReturnType<typeof rgb>;
  headerHeight: number;
}

function calculateLayout(template: ReceiptTemplate, data: ReceiptData, fonts: Fonts, currency: SupportedCurrency): LayoutCalculator {
  const isThermal = template.startsWith("thermal");
  let pageWidth: number, pageHeight: number, margin: number;
  if (template === "thermal-80mm") {
    pageWidth = 226.77; // 80mm in points
    pageHeight = 2000; // Generous canvas; trimmed to actual content after render
    margin = 8;
  } else if (template === "thermal-58mm") {
    pageWidth = 164.2; // 58mm in points
    pageHeight = 2000;
    margin = 6;
  } else {
    pageWidth = PageSizes.A4[0];
    pageHeight = PageSizes.A4[1];
    margin = 40;
  }

  const contentWidth = pageWidth - 2 * margin;
  const primaryColor = rgb(0.12, 0.23, 0.37);
  const lightGray = rgb(0.95, 0.95, 0.95);
  const darkGray = rgb(0.3, 0.3, 0.3);
  const textColor = rgb(0.1, 0.1, 0.1);

  const headerHeight = isThermal ? 16 : 20;

  return {
    pageWidth,
    pageHeight,
    margin,
    contentWidth,
    isThermal,
    fonts,
    currency,
    data,
    primaryColor,
    lightGray,
    darkGray,
    textColor,
    headerHeight,
  };
}

function calculateContentHeight(layout: LayoutCalculator): number {
  const { margin, isThermal, data, fonts, contentWidth } = layout;
  let height = 0;

  if (isThermal) {
    // HEADER (wrapped lines consume size + 2 each)
    if (data.settings.business_name) {
      height += wrapText(data.settings.business_name, fonts.bold, 10, contentWidth).length * 12;
    }
    // "PAYMENT RECEIPT" at y-2, size 10 → height 14 (2+10+2)
    height += 14;
    if (data.settings.tax_registration_number) {
      height += 1 + wrapText(`Tax Reg: ${data.settings.tax_registration_number}`, fonts.regular, 7, contentWidth).length * 9;
    }
    // y -= 4
    height += 4;

    // DETAILS (each starts at y-1 and may wrap)
    const receiptDate = formatDatePakistan(new Date(data.receipt.receipt_date), "Asia/Karachi");
    const detailLines = [
      `Date: ${receiptDate}`,
      `Receipt #: ${data.receipt.receipt_number}`,
      `Customer: ${data.customer?.customer_name || data.invoice?.customer_name || "Walk-in Customer"}`,
      `Payment Method: ${getPaymentMethodLabel(data.receipt.payment_method)}`,
      `Reference: ${data.receipt.transaction_reference || "—"}`,
    ];
    if (data.receipt.tron_tx_id) detailLines.push(`TRX TXID: ${data.receipt.tron_tx_id}`);
    for (const line of detailLines) {
      height += 1 + wrapText(line, fonts.regular, 7, contentWidth).length * 9;
    }
    // y -= 4
    height += 4;
    // Line + y -= 8
    height += 8;

    // AMOUNT SECTION
    // "Amount Received:": drawText size 8 → height 10 (8+2)
    height += 10;
    // Amount: drawText at y-2, size 10 → height 14 (2+10+2)
    height += 14;
    // y -= 4
    height += 4;
    // Line + y -= 8
    height += 8;

    // INVOICE DETAILS (if available)
    if (data.invoice) {
      // "Applied to Invoice:": drawText size 7 → height 9 (7+2)
      height += 9;
      // 5 lines (invoice #, total, date, paid, balance): each drawText at y-1, size 7 → height 10
      height += 5 * 10;
      // y -= 4
      height += 4;
      // Line + y -= 8
      height += 8;
    }

    // FOOTER
    // y -= 5
    height += 5;
    // Footer text (if present) — measured from actual wrapping
    if (data.settings.footer_text) {
      const footerLines = wrapText(data.settings.footer_text, fonts.regular, 7, contentWidth).length;
      height += footerLines * 9;
    }
    // Receipt notes ("Notes:" label + wrapped lines)
    if (data.receipt.notes) {
      height += 4; // y -= 4
      height += 9; // "Notes:" label at size 7
      const noteLines = wrapText(data.receipt.notes, fonts.regular, 7, contentWidth).length;
      height += 1 + noteLines * 9; // first line drawn at y - 1
    }
    // Authorised signatory (label + wrapped name)
    if (data.receipt.authorised_signatory) {
      height += 4; // y -= 4
      height += 9; // "Authorised by:" label at size 7
      const sigLines = wrapText(data.receipt.authorised_signatory, fonts.regular, 7, contentWidth).length;
      height += 1 + sigLines * 9; // first line drawn at y - 1
    }
    // y -= 5
    height += 5;
    // "Thank you for your business!": drawText size 8 → height 10 (8+2)
    height += 10;
    // "Visit again": drawText at y-2, size 7 → height 11 (2+7+2)
    height += 11;
    // Payment breakdown drawn after the footer (must be included or the lines
    // fall below the page and get clipped).
    if (data.receipt.payment_method === "cash" && data.receipt.remaining_balance !== undefined && data.receipt.remaining_balance !== null) {
      // y -= 6 + "Tendered" (size 7 → 9) + y -= 6 + "Change returned" (size 7 → 9)
      height += 6 + 9 + 6 + 9;
    } else if (data.receipt.payment_method !== "cash") {
      // y -= 6 + "Payment" (size 7 → 9)
      height += 6 + 9;
    }
  } else {
    // A4 layout - keep existing estimates
    height += 60; // company header
    height += 30; // receipt title + line
    height += 70; // details
    height += 30; // amount section
    if (data.invoice) height += 40; // invoice details
    height += 30; // footer
  }

  return Math.max(height + margin * 2 + (isThermal ? 12 : 0), 200);
}

export async function generateReceiptPDF(data: ReceiptData, template: ReceiptTemplate = "standard"): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const currency = (data.receipt.currency as SupportedCurrency) || "PKR";
  const fonts = await loadFonts(pdfDoc);

  // Calculate required height first for thermal
  const layout = calculateLayout(template, data, fonts, currency);
  let requiredHeight = layout.pageHeight;
  if (layout.isThermal) {
    requiredHeight = calculateContentHeight(layout);
  }

  let page = pdfDoc.addPage([layout.pageWidth, requiredHeight]);
  // PDFKit's drawText y is the text baseline. Leave room above the first
  // baseline so the header ascenders never touch the top edge on narrow rolls.
  let y = requiredHeight - layout.margin - (layout.isThermal ? 6 : 0);
  const { margin, contentWidth, isThermal, primaryColor, lightGray, darkGray, textColor, headerHeight } = layout;

  const centerX = margin + contentWidth / 2;

  // ===== HEADER =====
  if (isThermal) {
    if (data.settings.business_name) {
      y = drawText(page, data.settings.business_name, centerX, y, { font: fonts.bold, size: 10, color: textColor, align: "center", maxWidth: contentWidth, wrap: true, fonts });
    }
    y = drawText(page, "PAYMENT RECEIPT", centerX, y - 2, { font: fonts.bold, size: 10, color: primaryColor, align: "center", fonts });
    if (data.settings.tax_registration_number) {
      y = drawText(page, `Tax Reg: ${data.settings.tax_registration_number}`, centerX, y - 1, { font: fonts.regular, size: 7, color: darkGray, align: "center", maxWidth: contentWidth, wrap: true, fonts });
    }
    y -= 4;
  } else {
    // A4 company header
    if (data.invoice?.company_name) {
      y = drawText(page, data.invoice.company_name, margin, y, { font: fonts.bold, size: 18, color: primaryColor, maxWidth: contentWidth, wrap: true, fonts });
      y -= 4;
    } else if (data.settings.business_name) {
      y = drawText(page, data.settings.business_name, margin, y, { font: fonts.bold, size: 18, color: primaryColor, maxWidth: contentWidth, wrap: true, fonts });
      y -= 4;
    }
    if (data.invoice?.company_address) {
      y = drawText(page, data.invoice.company_address, margin, y, { font: fonts.regular, size: 9, color: darkGray, maxWidth: contentWidth, wrap: true, fonts });
    }
    if (data.invoice?.company_phone) {
      y = drawText(page, `Tel: ${data.invoice.company_phone}`, margin, y, { font: fonts.regular, size: 9, color: darkGray, maxWidth: contentWidth, wrap: true, fonts });
    }
    if (data.invoice?.company_email) {
      y = drawText(page, `Email: ${data.invoice.company_email}`, margin, y, { font: fonts.regular, size: 9, color: darkGray, maxWidth: contentWidth, wrap: true, fonts });
    }
    if (data.invoice?.company_tax_number) {
      y = drawText(page, `Tax ID: ${data.invoice.company_tax_number}`, margin, y, { font: fonts.regular, size: 9, color: darkGray, maxWidth: contentWidth, wrap: true, fonts });
    }
    y -= 10;

    // Line
    page.drawLine({
      start: { x: margin, y },
      end: { x: layout.pageWidth - margin, y },
      thickness: 0.5,
      color: rgb(0.7, 0.7, 0.7),
    });
    y -= 10;

    // Receipt title
    y = drawText(page, "PAYMENT RECEIPT", margin, y, { font: fonts.bold, size: 16, color: primaryColor, fonts });
    const receiptNum = `Receipt #: ${data.receipt.receipt_number}`;
    const receiptNumWidth = fonts.bold.widthOfTextAtSize(receiptNum, 12);
    drawText(page, receiptNum, layout.pageWidth - margin - receiptNumWidth, y + 4, { font: fonts.bold, size: 12, color: primaryColor, fonts });
    y -= 20;
  }

  // ===== RECEIPT DETAILS =====
  // For A4 (standard), receipt number is already shown in header, so exclude from details
  const receiptDate = formatDatePakistan(new Date(data.receipt.receipt_date), "Asia/Karachi");
  const details = [
    { label: "Date:", value: receiptDate },
    ...(!isThermal ? [] : [{ label: "Receipt #:", value: data.receipt.receipt_number }]),
    { label: "Customer:", value: data.customer?.customer_name || data.invoice?.customer_name || "Walk-in Customer" },
    { label: "Payment Method:", value: getPaymentMethodLabel(data.receipt.payment_method) },
    { label: "Reference:", value: data.receipt.transaction_reference || "—" },
  ];

  if (data.receipt.tron_tx_id) {
    details.push({ label: "TRX TXID:", value: data.receipt.tron_tx_id });
  }

  if (isThermal) {
    for (const detail of details) {
      y = drawText(page, `${detail.label} ${detail.value}`, margin, y - 1, { font: fonts.regular, size: 7, color: textColor, maxWidth: contentWidth, wrap: true, fonts });
    }
    y -= 4;

    // Line
    page.drawLine({
      start: { x: margin, y },
      end: { x: layout.pageWidth - margin, y },
      thickness: 0.5,
      color: rgb(0.7, 0.7, 0.7),
    });
    y -= 8;
  } else {
    for (const detail of details) {
      y = drawText(page, detail.label, margin, y, { font: fonts.bold, size: 10, color: textColor, fonts });
      y = drawText(page, detail.value, margin + 100, y, { font: fonts.regular, size: 10, color: textColor, maxWidth: contentWidth - 100, wrap: true, fonts });
      y -= 14;
    }
    y -= 5;

    // Line
    page.drawLine({
      start: { x: margin, y },
      end: { x: layout.pageWidth - margin, y },
      thickness: 0.5,
      color: rgb(0.7, 0.7, 0.7),
    });
    y -= 10;
  }

  // ===== AMOUNT SECTION =====
  if (isThermal) {
    y = drawText(page, "Amount Received:", margin, y, { font: fonts.bold, size: 8, color: textColor, fonts });
    const amountStr = formatCurrency(data.receipt.amount_received, currency);
    y = drawText(page, amountStr, centerX, y - 2, { font: fonts.bold, size: 10, color: primaryColor, align: "center", fonts });
    y -= 4;

    page.drawLine({
      start: { x: margin, y },
      end: { x: layout.pageWidth - margin, y },
      thickness: 0.5,
      color: rgb(0.7, 0.7, 0.7),
    });
    y -= 8;
  } else {
    y = drawText(page, "Amount Received:", margin, y, { font: fonts.bold, size: 12, color: textColor, fonts });
    const amountStr = formatCurrency(data.receipt.amount_received, currency);
    const amountWidth = fonts.bold.widthOfTextAtSize(amountStr, 14);
    drawText(page, amountStr, layout.pageWidth - margin - amountWidth, y, { font: fonts.bold, size: 14, color: primaryColor, fonts });
    y -= 19;

    page.drawLine({
      start: { x: margin, y },
      end: { x: layout.pageWidth - margin, y },
      thickness: 0.5,
      color: rgb(0.7, 0.7, 0.7),
    });
    y -= 10;
  }

  // ===== INVOICE DETAILS (if available) =====
  if (data.invoice) {
    if (isThermal) {
      y = drawText(page, "Applied to Invoice:", margin, y, { font: fonts.bold, size: 7, color: textColor, fonts });
      y = drawText(page, `Invoice #: ${data.invoice.invoice_number}`, margin, y - 1, { font: fonts.regular, size: 7, color: darkGray, fonts });
      const invoiceTotalStr = formatCurrency(data.invoice.total_amount ?? data.invoice.grand_total ?? 0, currency);
      y = drawText(page, `Invoice Total: ${invoiceTotalStr}`, margin, y - 1, { font: fonts.regular, size: 7, color: darkGray, fonts });
      y = drawText(page, `Invoice Date: ${new Date(data.invoice.invoice_date).toLocaleDateString("en-GB")}`, margin, y - 1, { font: fonts.regular, size: 7, color: darkGray, fonts });
      const paidStr = formatCurrency(data.invoice.amount_paid_at_issuance ?? data.invoice.amount_paid ?? 0, currency);
      y = drawText(page, `Paid: ${paidStr}`, margin, y - 1, { font: fonts.regular, size: 7, color: darkGray, fonts });
      // CRITICAL: Use receipt's historical remaining_balance
      const remStr = formatCurrency(data.receipt.remaining_balance ?? 0, currency);
      y = drawText(page, `Balance: ${remStr}`, margin, y - 1, { font: fonts.regular, size: 7, color: darkGray, fonts });
      y -= 4;

      page.drawLine({
        start: { x: margin, y },
        end: { x: layout.pageWidth - margin, y },
        thickness: 0.5,
        color: rgb(0.7, 0.7, 0.7),
      });
      y -= 8;
    } else {
      y = drawText(page, "Applied to Invoice:", margin, y, { font: fonts.bold, size: 10, color: textColor, fonts });
      y -= 14;

      y = drawText(page, `Invoice #: ${data.invoice.invoice_number}`, margin + 10, y, { font: fonts.regular, size: 9, color: darkGray, fonts });
      const invoiceTotalStr = formatCurrency(data.invoice.total_amount ?? data.invoice.grand_total ?? 0, currency);
      drawText(page, `Invoice Total: ${invoiceTotalStr}`, layout.pageWidth - margin - fonts.regular.widthOfTextAtSize(`Invoice Total: ${invoiceTotalStr}`, 9), y, { font: fonts.regular, size: 9, color: darkGray, fonts });
      y -= 14;

      y = drawText(page, `Invoice Date: ${new Date(data.invoice.invoice_date).toLocaleDateString("en-GB")}`, margin + 10, y, { font: fonts.regular, size: 9, color: darkGray, fonts });
      const paidStr = formatCurrency(data.invoice.amount_paid_at_issuance ?? data.invoice.amount_paid ?? 0, currency);
      drawText(page, `Paid: ${paidStr}`, layout.pageWidth - margin - fonts.regular.widthOfTextAtSize(`Paid: ${paidStr}`, 9), y, { font: fonts.regular, size: 9, color: darkGray, fonts });
      y -= 14;

      // CRITICAL: Use receipt's historical remaining_balance
      const remStr = formatCurrency(data.receipt.remaining_balance ?? 0, currency);
      y = drawText(page, `Balance (at issuance): ${remStr}`, margin + 10, y, { font: fonts.regular, size: 9, color: darkGray, fonts });
      y -= 10;

      page.drawLine({
        start: { x: margin, y },
        end: { x: layout.pageWidth - margin, y },
        thickness: 0.5,
        color: rgb(0.7, 0.7, 0.7),
      });
      y -= 10;
    }
  }

  // ===== FOOTER =====
  if (isThermal) {
    y -= 5;
    if (data.settings.footer_text) {
      y = drawText(page, data.settings.footer_text, centerX, y, {
        font: fonts.regular, size: 7, color: darkGray, align: "center", maxWidth: contentWidth, wrap: true, fonts
      });
    }
    
    // Receipt notes
    if (data.receipt.notes) {
      y -= 4;
      y = drawText(page, "Notes:", margin, y, { font: fonts.bold, size: 7, color: textColor, fonts });
      y = drawText(page, data.receipt.notes, margin, y - 1, { font: fonts.regular, size: 7, color: darkGray, maxWidth: contentWidth, wrap: true, fonts });
    }
    
    // Authorised signatory
    if (data.receipt.authorised_signatory) {
      y -= 4;
      y = drawText(page, "Authorised by:", margin, y, { font: fonts.bold, size: 7, color: textColor, fonts });
      y = drawText(page, data.receipt.authorised_signatory, margin, y - 1, {
        font: fonts.regular, size: 7, color: darkGray, maxWidth: contentWidth, wrap: true, fonts,
      });
    }
    
    y -= 5;
    y = drawText(page, "Thank you for your business!", centerX, y, { font: fonts.bold, size: 8, color: textColor, align: "center", fonts });
    y = drawText(page, "Visit again", centerX, y - 2, { font: fonts.regular, size: 7, color: darkGray, align: "center", fonts });
    
    // Payment breakdown for thermal receipts
    const paymentMethod = data.receipt.payment_method;
    const amountReceived = data.receipt.amount_received;
    const changeDue = data.receipt.remaining_balance; // remaining_balance is change for cash

    if (paymentMethod === "cash" && changeDue !== undefined && changeDue !== null) {
      y -= 6;
      y = drawText(page, `Tendered: ${formatCurrency(amountReceived, currency)}`, margin, y, {
        font: fonts.regular, size: 7, color: textColor, maxWidth: contentWidth, wrap: true, fonts
      });
      y -= 6;
      y = drawText(page, `Change returned: ${formatCurrency(changeDue, currency)}`, margin, y, {
        font: fonts.bold, size: 7, color: primaryColor, maxWidth: contentWidth, wrap: true, fonts
      });
    } else if (paymentMethod !== "cash") {
      y -= 6;
      y = drawText(page, `Payment: ${formatCurrency(amountReceived, currency)}`, margin, y, {
        font: fonts.regular, size: 7, color: textColor, maxWidth: contentWidth, wrap: true, fonts
      });
    }
  } else {
    y -= 20;
    
    // Receipt notes
    if (data.receipt.notes) {
      y = drawText(page, "Notes:", margin, y, { font: fonts.bold, size: 10, color: textColor, fonts });
      y = drawText(page, data.receipt.notes, margin, y - 14, { font: fonts.regular, size: 9, color: darkGray, maxWidth: contentWidth, wrap: true, fonts });
      y -= 10;
    }
    
    // Authorised signatory
    if (data.receipt.authorised_signatory) {
      y = drawText(page, "Authorised Signatory:", margin, y, { font: fonts.bold, size: 10, color: textColor, fonts });
      y = drawText(page, data.receipt.authorised_signatory, margin, y - 14, { font: fonts.regular, size: 9, color: darkGray, fonts });
      y -= 10;
    }
    
    drawText(page, "Thank you for your business", centerX, y, { font: fonts.regular, size: 10, color: primaryColor, align: "center", fonts });
    if (data.settings.website) {
      drawText(page, data.settings.website, centerX, y - 14, { font: fonts.regular, size: 9, color: darkGray, align: "center", fonts });
    }
  }

  // ===== THERMAL TRIM =====
  if (isThermal) {
    const usedHeight = requiredHeight - y - margin;
    const finalPageHeight = Math.max(usedHeight + margin * 2, 200);
    // The content is positioned from the top of the initial page. Translate it
    // by the height delta so the header stays anchored when the page grows or
    // shrinks — otherwise an estimate shortfall pushes the last lines below
    // the bottom edge instead of extending the page.
    page.translateContent(0, finalPageHeight - requiredHeight);
    page.setSize(layout.pageWidth, finalPageHeight);
  }

  return pdfDoc.save();
}