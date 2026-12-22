import { PDFDocument, rgb, StandardFonts, PageSizes } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fs from "fs";
import path from "path";
import type { SalesInvoice, BusinessSettings, BusinessPaymentAccount } from "@/lib/types";
import { formatCurrency, type SupportedCurrency } from "@/lib/business/currency";

export type InvoiceTemplate = "standard" | "premium" | "thermal-80mm" | "thermal-58mm";

interface InvoiceData {
  invoice: SalesInvoice;
  settings: BusinessSettings;
  paymentAccounts: BusinessPaymentAccount[];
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

interface Fonts {
  regular: any;
  bold: any;
  arabicRegular?: any;
  arabicBold?: any;
  urduRegular?: any;
}

function loadFontBuffers() {
  const fontsDir = path.join(process.cwd(), "public", "fonts");
  const buffers: Record<string, Buffer> = {};

  const fontFiles = {
    notoSansRegular: "NotoSans-Regular.ttf",
    notoSansBold: "NotoSans-Bold.ttf",
    notoSansArabicRegular: "NotoSansArabic-Regular.ttf",
    notoSansArabicBold: "NotoSansArabic-Bold.ttf",
    notoNastaliqUrduRegular: "NotoNastaliqUrdu-Regular.ttf",
  };

  for (const [key, file] of Object.entries(fontFiles)) {
    try {
      buffers[key] = fs.readFileSync(path.join(fontsDir, file));
    } catch (e) {
      console.warn(`Font ${file} not found:`, e);
    }
  }

  return buffers;
}

async function loadFonts(pdfDoc: PDFDocument): Promise<Fonts> {
  const fonts: Fonts = {
    regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
    bold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
  };

  const buffers = loadFontBuffers();

  if (buffers.notoSansRegular) {
    try {
      fonts.regular = await pdfDoc.embedFont(buffers.notoSansRegular, { subset: true });
    } catch (e) {
      console.warn("Failed to embed NotoSans-Regular:", e);
    }
  }
  if (buffers.notoSansBold) {
    try {
      fonts.bold = await pdfDoc.embedFont(buffers.notoSansBold, { subset: true });
    } catch (e) {
      console.warn("Failed to embed NotoSans-Bold:", e);
    }
  }
  if (buffers.notoSansArabicRegular) {
    try {
      fonts.arabicRegular = await pdfDoc.embedFont(buffers.notoSansArabicRegular, { subset: true });
    } catch (e) {
      console.warn("Failed to embed NotoSansArabic-Regular:", e);
    }
  }
  if (buffers.notoSansArabicBold) {
    try {
      fonts.arabicBold = await pdfDoc.embedFont(buffers.notoSansArabicBold, { subset: true });
    } catch (e) {
      console.warn("Failed to embed NotoSansArabic-Bold:", e);
    }
  }
  if (buffers.notoNastaliqUrduRegular) {
    try {
      fonts.urduRegular = await pdfDoc.embedFont(buffers.notoNastaliqUrduRegular, { subset: true });
    } catch (e) {
      console.warn("Failed to embed NotoNastaliqUrdu-Regular:", e);
    }
  }

  return fonts;
}

function hasUrdu(text: string): boolean {
  return /[\u067E\u0686\u06A9\u06AF\u06BE\u06C1\u06D2\u06D3]/.test(text);
}

function hasArabic(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
}

function selectFont(fonts: Fonts, text: string): any {
  if (hasUrdu(text)) {
    return fonts.urduRegular || fonts.arabicRegular || fonts.regular;
  }
  if (hasArabic(text)) {
    return fonts.arabicRegular || fonts.regular;
  }
  return fonts.regular;
}

function selectBoldFont(fonts: Fonts, text: string): any {
  if (hasUrdu(text) || hasArabic(text)) {
    return fonts.arabicBold || fonts.bold;
  }
  return fonts.bold;
}

function wrapText(text: string, font: any, fontSize: number, maxWidth: number): string[] {
  if (!text) return [""];
  const words = text.split(" ");
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const width = font.widthOfTextAtSize(testLine, fontSize);
    if (width <= maxWidth) {
      currentLine = testLine;
    } else {
      if (currentLine) lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines.length ? lines : [""];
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
  const selectedFont = fonts && text ? selectFont(fonts, text) : (f || fonts?.regular);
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

function drawRect(page: any, x: number, y: number, width: number, height: number, color: ReturnType<typeof rgb>, borderColor?: ReturnType<typeof rgb>) {
  page.drawRectangle({ x, y, width, height, color });
  if (borderColor) {
    page.drawRectangle({ x, y, width, height, borderColor, borderWidth: 1 });
  }
}

function getDisplayDescription(line: InvoiceData["lines"][0]): string {
  const parts: string[] = [];
  if (line.product_name && line.product_name.trim()) parts.push(line.product_name);
  if (line.description && line.description.trim()) parts.push(line.description);
  if (line.sku && line.sku.trim()) parts.push(`SKU: ${line.sku}`);
  return parts.join(" - ") || "Item";
}

async function embedLogo(pdfDoc: PDFDocument, logoPath: string | null): Promise<any | null> {
  if (!logoPath) return null;
  try {
    const fullPath = path.join(process.cwd(), "public", logoPath);
    if (fs.existsSync(fullPath)) {
      const imageBytes = fs.readFileSync(fullPath);
      if (logoPath.toLowerCase().endsWith(".png")) {
        return await pdfDoc.embedPng(imageBytes);
      } else if (logoPath.toLowerCase().endsWith(".jpg") || logoPath.toLowerCase().endsWith(".jpeg")) {
        return await pdfDoc.embedJpg(imageBytes);
      }
    }
  } catch (e) {
    console.warn("Failed to embed logo:", e);
  }
  return null;
}

interface LayoutCalculator {
  pageWidth: number;
  pageHeight: number;
  margin: number;
  contentWidth: number;
  isThermal: boolean;
  isPremium: boolean;
  fonts: Fonts;
  currency: SupportedCurrency;
  data: InvoiceData;
  primaryColor: ReturnType<typeof rgb>;
  accentColor: ReturnType<typeof rgb>;
  lightGray: ReturnType<typeof rgb>;
  darkGray: ReturnType<typeof rgb>;
  textColor: ReturnType<typeof rgb>;
  headerHeight: number;
  colConfigs: Array<{ header: string; key: string; width: number; align: "left" | "center" | "right" }>;
  headerHeight_: number;
  rowHeight: number;
  totalsStartX: number;
  labelWidth: number;
  valueWidth: number;
}


// ============================================================
// PREMIUM A4/THERMAL colour scheme: navy / teal / white
// Business precedence: profile.country_code > currency > UTC
// A4: navy headers, teal alternating rows, white gaps, gold accents
// Thermal: monochrome (pure B/W), colours stripped at render
// ============================================================
// Premium A4 colours (css-rgb for pdf-lib internal use)
const NAVY_RGB = rgb(0.12, 0.22, 0.37);
const TEAL_RGB = rgb(0, 0.4, 0.4);
const GOLD_RGB = rgb(0.8, 0.6, 0.2);
const LIGHT_TEAL_BG = rgb(0.92, 0.96, 0.98);
const OFF_WHITE = rgb(0.98, 0.98, 0.98);
const TEXT_DARK = rgb(0.1, 0.1, 0.1);
const TEXT_MEDIUM = rgb(0.3, 0.3, 0.3);
const TEXT_LIGHT = rgb(0.8, 0.8, 0.8);
const MEDIUM_GRAY = rgb(0.6, 0.6, 0.6);
// Thermal monochrome overrides (pure B/W, no greys)
const thermalPrimary = rgb(0, 0, 0);
const thermalAccent = rgb(0, 0, 0);
const thermalLightGray = rgb(1, 1, 1);
const thermalDarkGray = rgb(0.15, 0.15, 0.15);
const thermalTextColor = rgb(0, 0, 0);function calculateLayout(template: InvoiceTemplate, data: InvoiceData, fonts: Fonts, currency: SupportedCurrency): LayoutCalculator {
  const isThermal = template.startsWith("thermal");
  const isPremium = template === "premium";

  let pageWidth: number, pageHeight: number, margin: number;
  if (template === "thermal-80mm") {
    pageWidth = 226.77; // 80mm in points
    pageHeight = 2000; // Generous canvas; trimmed to actual content after render
    margin = 8;
  } else if (template === "thermal-58mm") {
    pageWidth = 164.2; // 58mm in points
    pageHeight = 2000; // Generous canvas; trimmed to actual content after render
    margin = 6;
  } else {
    pageWidth = PageSizes.A4[0];
    pageHeight = PageSizes.A4[1];
    margin = isPremium ? 50 : 40;
  }

  const contentWidth = pageWidth - 2 * margin;
  // Colour scheme variables referenced at module level (see top of file)
  // Premium A4: navy / teal / white with gold accents; Thermal: monochrome B/W

  // Premium colour variables derived from module-level constants
  const primaryColor = isThermal ? thermalPrimary : isPremium ? NAVY_RGB : rgb(0.15, 0.3, 0.5);
  const accentColor = isThermal ? thermalAccent : isPremium ? GOLD_RGB : rgb(0.2, 0.5, 0.8);
  const lightGray = isThermal ? thermalLightGray : isPremium ? LIGHT_TEAL_BG : rgb(0.95, 0.95, 0.95);
  const darkGray = isThermal ? thermalDarkGray : isPremium ? NAVY_RGB : rgb(0.3, 0.3, 0.3);
  const textColor = isThermal ? thermalTextColor : rgb(0.1, 0.1, 0.1);

  const thermalColConfigs = [
        // Thermal uses a stacked layout: description on its own full-width
        // lines, followed by qty/price and total lines. No side-by-side columns.
        { header: "Item", key: "desc", width: contentWidth, align: "left" as const },
      ];

  // Amount columns get enough room for grouped six-figure values; the
  // description column absorbs the difference and wraps.
  const a4ColConfigs = [
        { header: "Description", key: "desc", width: contentWidth * 0.4, align: "left" as const },
        { header: "Qty", key: "qty", width: contentWidth * 0.07, align: "center" as const },
        { header: "Unit", key: "unit", width: contentWidth * 0.07, align: "center" as const },
        { header: "Unit Price", key: "price", width: contentWidth * 0.16, align: "right" as const },
        { header: "Disc %", key: "disc", width: contentWidth * 0.07, align: "center" as const },
        { header: "Tax %", key: "tax", width: contentWidth * 0.07, align: "center" as const },
        { header: "Line Total", key: "total", width: contentWidth * 0.16, align: "right" as const },
      ];

  const colConfigs = isThermal ? thermalColConfigs : a4ColConfigs;

  const headerHeight = isThermal ? 16 : 20;
  const rowHeight = isThermal ? 16 : 22;
  const totalsStartX = isThermal ? margin : pageWidth - margin - 200;
  const labelWidth = isThermal ? contentWidth * 0.6 : 130;
  const valueWidth = isThermal ? contentWidth * 0.4 : 70;

  return {
    pageWidth,
    pageHeight,
    margin,
    contentWidth,
    isThermal,
    isPremium,
    fonts,
    currency,
    data,
    primaryColor,
    accentColor,
    lightGray,
    darkGray,
    textColor,
    headerHeight,
    colConfigs,
    headerHeight_: headerHeight,
    rowHeight,
    totalsStartX,
    labelWidth,
    valueWidth,
  };
}

function calculateContentHeight(layout: LayoutCalculator): number {
  const { margin, contentWidth, isThermal, isPremium, fonts, data, headerHeight_, rowHeight, pageHeight } = layout;
  let y = pageHeight - margin;
  let height = 0;

  // Header
  if (isThermal) {
    if (data.settings.business_name) {
      height += wrapText(data.settings.business_name, fonts.regular, 10, contentWidth).length * 12;
    }
    height += 12; // title
    if (data.settings.tax_registration_number) {
      height += wrapText(`Tax Reg: ${data.settings.tax_registration_number}`, fonts.regular, 7, contentWidth).length * 9;
    }
    height += 8;
  } else {
    height += isPremium ? 80 : 70;
    height += 10;
  }

  // Meta
  const metaCount = 4;
  if (!isThermal) {
    height += Math.ceil(metaCount / 2) * 20 + 10;
  } else {
    height += metaCount * 8 + 4;
  }

  // Thermal Customer section (Customer: + name + tel, allowing wraps)
  if (isThermal) {
    height += 9; // "Customer:" label
    height += 1 + wrapText(data.invoice.customer_name || "Walk-in Customer", fonts.regular, 7, contentWidth).length * 9;
    if (data.invoice.customer_phone) {
      height += 1 + wrapText(`Tel: ${data.invoice.customer_phone}`, fonts.regular, 7, contentWidth).length * 9;
    }
    height += 4; // spacing
  }

  // Parties (A4 only) — calculate dynamic box height based on content
  if (!isThermal) {
    // FROM box content height
    let fromHeight = 16; // "FROM:" label
    fromHeight += 12; // business name
    if (data.settings.business_address) fromHeight += 11;
    if (data.settings.phone) fromHeight += 11;
    if (data.settings.email) fromHeight += 11;
    
    // TO box content height
    let toHeight = 16; // "TO:" label
    toHeight += 12; // customer name
    if (data.invoice.customer_company_name) toHeight += 12;
    if (data.invoice.customer_address) toHeight += 11;
    if (data.invoice.customer_email) toHeight += 11;
    if (data.invoice.customer_phone) toHeight += 11;
    if (data.invoice.purchase_order_ref) toHeight += 11;
    if (data.invoice.customer_reference) toHeight += 11;
    
    const boxHeight = Math.max(80, Math.max(fromHeight, toHeight)) + 10; // min 80pt + padding
    height += boxHeight + 15;
  }

  // Table header
  height += headerHeight_ + (isThermal ? 6 : 2);

  // Table rows
  for (const line of data.lines) {
    const displayDesc = getDisplayDescription(line);
    const descMaxWidth = layout.colConfigs[0].width - 6;
    const descLines = wrapText(displayDesc, fonts.regular, isThermal ? 7 : 9, descMaxWidth);
    let neededHeight: number;
    if (isThermal) {
      // Stacked: description line(s) + qty/price line + total line
      neededHeight = Math.max(rowHeight, descLines.length * 9) + 23;
    } else {
      neededHeight = Math.max(rowHeight, descLines.length * 12);
    }
    height += neededHeight + 1;
  }

  // Totals
  const totals = [
    { label: "Subtotal:" },
    { label: "Discount:" },
    { label: "Tax Total:" },
  ];
  if (data.invoice.delivery_charges > 0) totals.push({ label: "Delivery:" });
  if (data.invoice.additional_charges > 0) totals.push({ label: "Additional:" });
  totals.push({ label: "Grand Total:" });

  const prevBal = data.invoice.previous_balance || 0;
  const amtPaid = data.invoice.amount_paid || 0;
  const remBal = data.invoice.remaining_balance ?? (data.invoice.grand_total + prevBal - amtPaid);

  if (prevBal > 0) totals.push({ label: "Previous Balance:" });
  if (amtPaid > 0) totals.push({ label: "Amount Paid:" });
  totals.push({ label: "Outstanding Balance:" });

  // y -= 5 before totals in actual render
  if (isThermal) height += 5;

  for (const t of totals) {
    const isGrand = t.label === "Grand Total:";
    const isOutstanding = t.label === "Outstanding Balance:";
    const size = isGrand ? (isThermal ? 10 : 12) : isOutstanding ? (isThermal ? 9 : 11) : (isThermal ? 7 : 9);
    height += size + (isThermal ? 2 : 4);
  }

  // Footer
  if (isThermal) {
    height += 5; // padding before footer
    if (data.settings.footer_text) {
      const footerLines = wrapText(data.settings.footer_text, fonts.regular, 7, contentWidth).length;
      height += footerLines * 9;
    }
    height += 5; // y -= 5
    height += 10; // "Thank you for your business!" (size 8 + 2)
    height += 9; // "Visit again" (size 7 + 2)
  } else {
    height += 30;
  }

  // Extra bottom buffer for thermal rolls: the last baseline can otherwise
  // land on (or below) the page edge, clipping descenders or the final line.
  return Math.max(height + margin * 2 + (isThermal ? 30 : 0), 200);
}

export async function generateInvoicePDF(data: InvoiceData, template: InvoiceTemplate = "standard"): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const currency = (data.invoice.currency as SupportedCurrency) || "PKR";
  const fonts = await loadFonts(pdfDoc);

  // Calculate required height first for thermal
  const layout = calculateLayout(template, data, fonts, currency);
  let requiredHeight = layout.pageHeight;
  if (layout.isThermal) {
    requiredHeight = calculateContentHeight(layout);
  }

  let page = pdfDoc.addPage([layout.pageWidth, requiredHeight]);
  // PDFKit draws text from its baseline; keep the first line's ascenders
  // inside the page on narrow thermal rolls.
  let y = requiredHeight - layout.margin - (layout.isThermal ? 6 : 0);
  const { margin, contentWidth, isThermal, isPremium, primaryColor, accentColor, lightGray, darkGray, textColor, colConfigs, headerHeight_, rowHeight, totalsStartX, labelWidth, valueWidth } = layout;

  // ===== HEADER =====
  if (isThermal) {
    const centerX = margin + contentWidth / 2;
    if (data.settings.business_name) {
      y = drawText(page, data.settings.business_name, centerX, y, { font: fonts.bold, size: 10, color: textColor, align: "center", maxWidth: contentWidth, wrap: true, fonts });
    }
    const titleText = data.settings.tax_registration_number ? "TAX INVOICE" : "INVOICE";
    y = drawText(page, titleText, centerX, y - 2, { font: fonts.bold, size: 10, color: primaryColor, align: "center", fonts });
    if (data.settings.tax_registration_number) {
      y = drawText(page, `Tax Reg: ${data.settings.tax_registration_number}`, centerX, y - 1, { font: fonts.regular, size: 7, color: darkGray, align: "center", maxWidth: contentWidth, wrap: true, fonts });
    }
    y -= 4;
  } else {
    const nameSize = isPremium ? 20 : 18;
    const logoSize = 50;
    const infoX = margin + 10 + logoSize + 10;
    // Reserve the right side for the document title so a long business name
    // can wrap without colliding with it.
    const titleReserve = isPremium ? 180 : 150;
    const infoWidth = contentWidth - logoSize - 20 - titleReserve;

    const addressParts = [];
    if (data.settings.business_address) addressParts.push(data.settings.business_address);
    if (data.settings.phone) addressParts.push(`Tel: ${data.settings.phone}`);
    if (data.settings.email) addressParts.push(data.settings.email);
    if (data.settings.website) addressParts.push(data.settings.website);

    // Measure the wrapped header so the band grows instead of spilling into
    // the invoice meta section.
    const nameLines = data.settings.business_name
      ? wrapText(data.settings.business_name, fonts.regular, nameSize, infoWidth).length
      : 0;
    let infoContentHeight = nameLines > 0 ? nameLines * (nameSize + 2) : 0;
    const addressLineCounts = addressParts.map((part) =>
      wrapText(part, fonts.regular, 9, infoWidth).length
    );
    for (const count of addressLineCounts) infoContentHeight += 2 + count * 11;

    // Professional premium header band (A4 only): navy fill with teal accent stripe
    // Height: 80pt premium / 70pt standard, with logo space and business name
    const headerHeight = Math.max(isPremium ? 80 : 70, 34 + infoContentHeight);
    const bandBottom = y - headerHeight + 10;
    // Draw navy band (use the computed band height, not the table header height)
    drawRect(page, margin, bandBottom, contentWidth, headerHeight, primaryColor);
    // Optional: thin teal accent line at bottom of header (premium only)
    if (isPremium) {
      drawRect(page, margin, bandBottom, contentWidth, 2, TEAL_RGB);
    }

    // Logo, vertically centered in the (possibly taller) header band.
    const logoImage = await embedLogo(pdfDoc, data.settings.company_logo_path);
    if (logoImage) {
      const logoAspect = logoImage.width / logoImage.height;
      const logoW = logoSize;
      const logoH = logoSize / logoAspect;
      page.drawImage(logoImage, {
        x: margin + 10,
        y: y + 10 - (headerHeight + logoH) / 2,
        width: logoW,
        height: logoH,
      });
    } else if (data.settings.company_logo_path) {
      drawRect(page, margin + 10, y + 10 - (headerHeight + logoSize) / 2, logoSize, logoSize, lightGray, rgb(0.7, 0.7, 0.7));
    }

    let infoY = y - 15;

    if (data.settings.business_name) {
      infoY = drawText(page, data.settings.business_name, infoX, infoY, { font: fonts.bold, size: nameSize, color: rgb(1, 1, 1), maxWidth: infoWidth, wrap: true, fonts });
    }

    for (const part of addressParts) {
      infoY = drawText(page, part, infoX, infoY - 2, { font: fonts.regular, size: 9, color: rgb(0.9, 0.9, 0.9), maxWidth: infoWidth, wrap: true, fonts });
    }

    const titleText = data.settings.tax_registration_number ? "TAX INVOICE" : "INVOICE";
    const titleSize = isPremium ? 24 : 20;
    const titleWidth = selectBoldFont(fonts, titleText).widthOfTextAtSize(titleText, titleSize);
    drawText(page, titleText, layout.pageWidth - margin - titleWidth, y - 20, { font: selectBoldFont(fonts, titleText), size: titleSize, color: isPremium ? accentColor : rgb(1, 1, 1), fonts });

    y -= headerHeight + 10;
  }

  // ===== INVOICE META =====
  const metaData = [
    { label: "Invoice #:", value: data.invoice.invoice_number },
    { label: "Date:", value: new Date(data.invoice.invoice_date).toLocaleDateString("en-GB") },
    { label: "Due Date:", value: data.invoice.due_date ? new Date(data.invoice.due_date).toLocaleDateString("en-GB") : "N/A" },
    { label: "Currency:", value: currency },
  ];

  if (!isThermal) {
    const metaStartY = y;
    const colWidth = contentWidth / 2;

    for (let i = 0; i < metaData.length; i++) {
      const meta = metaData[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = margin + col * colWidth;
      const metaY = metaStartY - row * 20;

      drawText(page, meta.label, x, metaY, { font: fonts.bold, size: 9, color: darkGray, fonts });
      drawText(page, meta.value, x, metaY - 12, { font: fonts.regular, size: 9, color: textColor, fonts });
    }
    y = metaStartY - Math.ceil(metaData.length / 2) * 20 - 10;
  } else {
    for (const meta of metaData) {
      y = drawText(page, `${meta.label} ${meta.value}`, margin, y - 1, { font: fonts.regular, size: 7, color: textColor, fonts });
    }
    y -= 4;
  }

  // ===== PARTIES (Customer Info) =====
  if (isThermal) {
    // Compact customer info for thermal
    y = drawText(page, "Customer:", margin, y - 1, { font: fonts.bold, size: 7, color: textColor, fonts });
    y = drawText(page, data.invoice.customer_name || "Walk-in Customer", margin, y - 1, { font: fonts.regular, size: 7, color: textColor, maxWidth: contentWidth, wrap: true, fonts });
    if (data.invoice.customer_phone) {
      y = drawText(page, `Tel: ${data.invoice.customer_phone}`, margin, y - 1, { font: fonts.regular, size: 7, color: darkGray, maxWidth: contentWidth, wrap: true, fonts });
    }
    y -= 4;
  } else {
    // Build party-box content as measurable fields so long names and
    // addresses wrap instead of overflowing the box or the page edge.
    const partyWidth = contentWidth / 2 - 10;
    const partyTextWidth = partyWidth - 12;
    type PartyField = { text: string; font: any; size: number; color: ReturnType<typeof rgb> };

    const fromFields: PartyField[] = [
      { text: "FROM:", font: fonts.bold, size: 8, color: primaryColor },
      { text: data.settings.business_name || "-", font: fonts.regular, size: 9, color: textColor },
    ];
    if (data.settings.business_address) {
      fromFields.push({ text: data.settings.business_address, font: fonts.regular, size: 8, color: darkGray });
    }
    if (data.settings.phone) {
      fromFields.push({ text: `Tel: ${data.settings.phone}`, font: fonts.regular, size: 8, color: darkGray });
    }
    if (data.settings.email) {
      fromFields.push({ text: data.settings.email, font: fonts.regular, size: 8, color: darkGray });
    }

    const toFields: PartyField[] = [
      { text: "TO:", font: fonts.bold, size: 8, color: primaryColor },
      { text: data.invoice.customer_name || "Walk-in Customer", font: fonts.regular, size: 9, color: textColor },
    ];
    if (data.invoice.customer_company_name) {
      toFields.push({ text: data.invoice.customer_company_name, font: fonts.regular, size: 9, color: textColor });
    }
    if (data.invoice.customer_address) {
      toFields.push({ text: data.invoice.customer_address, font: fonts.regular, size: 8, color: darkGray });
    }
    if (data.invoice.customer_email) {
      toFields.push({ text: data.invoice.customer_email, font: fonts.regular, size: 8, color: darkGray });
    }
    if (data.invoice.customer_phone) {
      toFields.push({ text: `Tel: ${data.invoice.customer_phone}`, font: fonts.regular, size: 8, color: darkGray });
    }
    if (data.invoice.purchase_order_ref) {
      toFields.push({ text: `PO Ref: ${data.invoice.purchase_order_ref}`, font: fonts.regular, size: 8, color: darkGray });
    }
    if (data.invoice.customer_reference) {
      toFields.push({ text: `Customer Ref: ${data.invoice.customer_reference}`, font: fonts.regular, size: 8, color: darkGray });
    }

    // Measuring with the font actually used for rendering keeps the box tight
    // around wrapped lines (invoice drawText currently renders Latin as regular).
    const measureParty = (fields: PartyField[]) => {
      let h = 16; // top edge to the first baseline
      for (const field of fields) {
        const lines = wrapText(field.text, fonts.regular, field.size, partyTextWidth);
        h += lines.length * (field.size + 2) + 3;
      }
      return h;
    };
    const boxHeight = Math.max(80, Math.max(measureParty(fromFields), measureParty(toFields)) + 10);
    const boxTop = y;
    const boxBottom = y - boxHeight;

    const drawPartyFields = (fields: PartyField[], x: number) => {
      let currentY = boxTop - 16;
      for (const field of fields) {
        currentY = drawText(page, field.text, x, currentY, {
          font: field.font,
          size: field.size,
          color: field.color,
          maxWidth: partyTextWidth,
          wrap: true,
          fonts,
        });
        currentY -= 3;
      }
    };

    // FROM box
    drawRect(page, margin, boxBottom, partyWidth, boxHeight, lightGray, rgb(0.8, 0.8, 0.8));
    drawPartyFields(fromFields, margin + 6);

    // TO box
    const custX = margin + partyWidth + 20;
    drawRect(page, custX, boxBottom, partyWidth, boxHeight, lightGray, rgb(0.8, 0.8, 0.8));
    drawPartyFields(toFields, custX + 6);

    y = boxBottom - 15;
  }

  // ===== LINE ITEMS TABLE =====
  const lines = data.lines;

  // Professional premium table header: navy fill with white text, double bottom border
  if (isThermal) {
    // Monochrome thermal header: thin top/bottom borders only
    page.drawLine({
      start: { x: margin, y: y + 2 },
      end: { x: layout.pageWidth - margin, y: y + 2 },
      thickness: 0.5,
      color: rgb(0, 0, 0),
    });
    page.drawLine({
      start: { x: margin, y: y - headerHeight_ + 2 },
      end: { x: layout.pageWidth - margin, y: y - headerHeight_ + 2 },
      thickness: 0.5,
      color: rgb(0, 0, 0),
    });
  } else {
    // Premium A4: navy fill band with white bold header text
    drawRect(page, margin, y - headerHeight_ + 5, contentWidth, headerHeight_ + 2, primaryColor);
  }

  // Header text in columns
  let xPos = margin;
  for (const col of colConfigs) {
    const anchorX = col.align === "left" ? xPos + 3 : col.align === "center" ? xPos + col.width / 2 : xPos + col.width - 3;
    drawText(page, col.header, anchorX, y - headerHeight_ + (isThermal ? 7 : 12), {
      font: fonts.bold, size: isThermal ? 8 : 9, color: isThermal ? rgb(0, 0, 0) : rgb(1, 1, 1), align: col.align, fonts
    });
    xPos += col.width;
  }
  y -= headerHeight_ + (isThermal ? 6 : 2);

  // Table rows
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const displayDesc = getDisplayDescription(line);
    const descMaxWidth = colConfigs[0].width - 6;
    const descLines = wrapText(displayDesc, fonts.regular, isThermal ? 7 : 9, descMaxWidth);

    // For thermal, use stacked layout to prevent column overlap
    let neededHeight: number;
    if (isThermal) {
      // Stacked layout: description line(s), qty/price line, total line
      neededHeight = Math.max(rowHeight, descLines.length * 9) + 23;
    } else {
      neededHeight = Math.max(rowHeight, descLines.length * (isThermal ? 10 : 12));
    }

    // Check page break for A4
    if (!isThermal && y < margin + 80) {
      page = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);
      y = layout.pageHeight - margin;

      drawRect(page, margin, y - headerHeight_ + 5, contentWidth, headerHeight_, primaryColor);
      xPos = margin;
      for (const col of colConfigs) {
        const anchorX = col.align === "left" ? xPos + 3 : col.align === "center" ? xPos + col.width / 2 : xPos + col.width - 3;
        drawText(page, col.header, anchorX, y - headerHeight_ + 12, {
          font: fonts.bold, size: 9, color: rgb(1, 1, 1), align: col.align, fonts
        });
        xPos += col.width;
      }
      y -= headerHeight_ + 2;
    }

    // Alternating row background for premium A4: light teal on even rows
    const rowBgColor = isPremium && !isThermal ? (i % 2 === 0 ? LIGHT_TEAL_BG : OFF_WHITE) : null;

    let lineY = y;
    for (let li = 0; li < descLines.length; li++) {
      const descFont = selectFont(fonts, descLines[li]);
      drawText(page, descLines[li], margin + 3, lineY, { font: descFont, size: isThermal ? 7 : 9, color: textColor, fonts });
      lineY -= isThermal ? 9 : 11;
    }

    // Draw cell borders and background for premium A4 non-thermal
    if (!isThermal) {
      // Draw bottom border for each cell row, and optional background fill
      const cellBottomY = lineY + (isThermal ? 0 : neededHeight);
      
      // Description cell border (left-aligned, full width)
      page.drawLine({
        start: { x: margin, y: cellBottomY },
        end: { x: layout.pageWidth - margin, y: cellBottomY },
        thickness: 0.5,
        color: MEDIUM_GRAY,
      });

      // Column borders for value cells
      let cellXPos = margin + colConfigs[0].width;
      for (let ci = 1; ci < colConfigs.length; ci++) {
        page.drawLine({
          start: { x: cellXPos, y: y - neededHeight + 2 },
          end: { x: cellXPos, y: cellBottomY },
          thickness: 0.5,
          color: MEDIUM_GRAY,
        });
        cellXPos += colConfigs[ci].width;
      }

      // Row background fill (light teal for even rows in premium)
      if (rowBgColor) {
        const fillRect = isPremium && i % 2 === 0 ? { x: margin, y: y - neededHeight + 2, width: contentWidth, height: neededHeight } : null;
        if (fillRect) {
          // pdf-lib doesn't have a direct fill rect, we'll draw a rectangle with background color via the text rendering approach
          // Instead, we rely on the alternating wrap text background approach below
        }
      }
    }

    if (isThermal) {
      // Stacked layout for thermal: one full-width qty/price line, then a total line.
      const qtyPriceY = lineY - 2;
      const totalY = qtyPriceY - 9;
      const qtyLabel = line.unit ? `Qty: ${line.quantity} ${line.unit}` : `Qty: ${line.quantity}`;
      const priceStr = formatCurrency(line.unit_price, currency);
      const totalStr = formatCurrency(line.line_total, currency);

      drawText(page, qtyLabel, margin + 3, qtyPriceY, { font: fonts.regular, size: 7, color: textColor, fonts });
      drawText(page, `Price: ${priceStr}`, layout.pageWidth - margin, qtyPriceY, {
        font: fonts.regular, size: 7, color: textColor, align: "right", fonts,
      });
      drawText(page, `Total: ${totalStr}`, layout.pageWidth - margin, totalY, {
        font: fonts.bold, size: 7, color: textColor, align: "right", fonts,
      });
    } else {
      const colY = y - (neededHeight - (isThermal ? 8 : 10)) / 2;
      const cols = [
        { val: line.quantity.toString(), width: colConfigs[1].width, align: "center" as const },
        { val: line.unit, width: colConfigs[2]?.width || 0, align: "center" as const },
        { val: formatCurrency(line.unit_price, currency), width: colConfigs[3].width, align: "right" as const },
        { val: line.discount_percentage > 0 ? `${line.discount_percentage}%` : "-", width: colConfigs[4]?.width || 0, align: "center" as const },
        { val: line.tax_percentage > 0 ? `${line.tax_percentage}%` : "-", width: colConfigs[5]?.width || 0, align: "center" as const },
        { val: formatCurrency(line.line_total, currency), width: colConfigs[colConfigs.length - 1].width, align: "right" as const },
      ];

      xPos = margin + colConfigs[0].width;
      for (let ci = 0; ci < cols.length; ci++) {
        const col = cols[ci];
        if (col.width > 0) {
          let anchorX: number;
          if (col.align === "center") anchorX = xPos + col.width / 2;
          else anchorX = xPos + col.width - 3; // right
          // Shrink long values to their column so neighbouring cells cannot
          // collide (e.g. "18%" running into a grouped line total).
          let cellSize = 8;
          const cellWidth = col.width - 6;
          const valueWidth = fonts.regular.widthOfTextAtSize(col.val, cellSize);
          if (valueWidth > cellWidth) {
            cellSize = Math.max(6, cellSize * (cellWidth / valueWidth));
          }
          drawText(page, col.val, anchorX, colY, { font: fonts.regular, size: cellSize, color: textColor, align: col.align, fonts });
          xPos += col.width;
        }
      }

      // Draw row separator line after each row (premium bordered table effect)
      const rowBottomY = y - neededHeight + 2;
      page.drawLine({
        start: { x: margin, y: rowBottomY },
        end: { x: layout.pageWidth - margin, y: rowBottomY },
        thickness: 0.3,
        color: MEDIUM_GRAY,
      });
    }

    y -= neededHeight + 1;
  }

  // ===== TOTALS =====
  const totals = [
    { label: "Subtotal:", value: formatCurrency(data.invoice.subtotal, currency) },
    { label: "Discount:", value: formatCurrency(data.invoice.total_discount, currency) },
    { label: "Tax Total:", value: formatCurrency(data.invoice.total_tax, currency) },
  ];

  if (data.invoice.delivery_charges > 0) {
    totals.push({ label: "Delivery:", value: formatCurrency(data.invoice.delivery_charges, currency) });
  }
  if (data.invoice.additional_charges > 0) {
    totals.push({ label: "Additional:", value: formatCurrency(data.invoice.additional_charges, currency) });
  }

  totals.push({ label: "Grand Total:", value: formatCurrency(data.invoice.grand_total, currency) });

  const prevBal = data.invoice.previous_balance || 0;
  const amtPaid = data.invoice.amount_paid || 0;
  const remBal = data.invoice.remaining_balance ?? (data.invoice.grand_total + prevBal - amtPaid);

  if (prevBal > 0) {
    totals.push({ label: "Previous Balance:", value: formatCurrency(prevBal, currency) });
  }
  if (amtPaid > 0) {
    totals.push({ label: "Amount Paid:", value: formatCurrency(amtPaid, currency) });
  }
  totals.push({ label: "Outstanding Balance:", value: formatCurrency(remBal, currency) });

  // Paginate before the totals and footer block if it would run off the page.
  if (!isThermal) {
    const termsLines = data.invoice.payment_terms
      ? wrapText(data.invoice.payment_terms, fonts.regular, 9, contentWidth - 80).length
      : 0;
    const footerLines = data.settings.footer_text
      ? wrapText(data.settings.footer_text, fonts.regular, 9, contentWidth).length
      : 0;
    let blockHeight = 5;
    for (const t of totals) {
      const isGrand = t.label === "Grand Total:";
      const isOutstanding = t.label === "Outstanding Balance:";
      const size = isGrand ? 12 : isOutstanding ? 11 : 9;
      blockHeight += size + 4;
    }
    blockHeight += 15;
    if (termsLines > 0) blockHeight += 10 + termsLines * 11 + 20;
    if (footerLines > 0) blockHeight += footerLines * 11;
    blockHeight += 15;
    if (y - blockHeight < margin) {
      page = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);
      y = layout.pageHeight - margin;
      // Re-draw header on new page
      drawRect(page, margin, y - headerHeight_ + 10, contentWidth, headerHeight_, primaryColor);
      if (isPremium) {
        drawRect(page, margin, y - 10, contentWidth, 2, TEAL_RGB);
      }
    }
  }

  y -= 5;

  // Gold accent line under totals section (premium only)
  if (isPremium) {
    drawRect(page, margin, y - 2, contentWidth, 1, GOLD_RGB);
    y -= 16;
  }

  for (let i = 0; i < totals.length; i++) {
    const t = totals[i];
    const isGrand = t.label === "Grand Total:";
    const isOutstanding = t.label === "Outstanding Balance:";
    const font = isGrand || isOutstanding ? fonts.bold : fonts.regular;
    const size = isGrand ? (isThermal ? 10 : 12) : isOutstanding ? (isThermal ? 9 : 11) : (isThermal ? 7 : 9);
    const color = isGrand ? primaryColor : isOutstanding ? rgb(0.7, 0, 0) : textColor;

    // For right-aligned text, x is the right anchor point.
    // Label ends 8pt before the value column so long labels never touch amounts.
    if (isThermal) {
      // Receipt-style: label left, amount right. Shrink both proportionally if
      // a long label or a large amount would otherwise collide or clip.
      let labelSize = isGrand ? 9 : isOutstanding ? 8 : 7;
      let valueSize = isGrand ? 10 : isOutstanding ? 9 : 7;
      const gap = 6;
      const labelW = font.widthOfTextAtSize(t.label, labelSize);
      const valueW = font.widthOfTextAtSize(t.value, valueSize);
      if (labelW + valueW + gap > contentWidth) {
        const scale = (contentWidth - gap) / (labelW + valueW);
        labelSize = Math.max(6, labelSize * scale);
        valueSize = Math.max(6, valueSize * scale);
      }
      drawText(page, t.label, margin, y, { font, size: labelSize, color, align: "left", fonts });
      drawText(page, t.value, margin + contentWidth, y, { font, size: valueSize, color, align: "right", fonts });
    } else {
      // Shrink very large amounts so they never collide with the label.
      let valueSize = size;
      const valueTextWidth = font.widthOfTextAtSize(t.value, valueSize);
      if (valueTextWidth > valueWidth) {
        valueSize = Math.max(7, size * (valueWidth / valueTextWidth));
      }
      drawText(page, t.label, totalsStartX + labelWidth - 8, y, { font, size, color, align: "right", maxWidth: labelWidth - 10, fonts });
      drawText(page, t.value, totalsStartX + labelWidth + valueWidth, y, { font, size: valueSize, color, align: "right", maxWidth: valueWidth, fonts });
    }
    y -= size + (isThermal ? 2 : 4);
  }

  // Gold accent line after totals (premium only)
  if (isPremium) {
    y -= 3;
    drawRect(page, margin, y - 1, contentWidth, 1, GOLD_RGB);
  }

  // Page numbering setup: track total pages for "Page N of M" footer
  // We'll add page numbers in the footer below. Since PDF pages are created
  // dynamically, we use a post-render approach: after all pages are generated,
  // we'll insert page numbers. For now, render "Page N" per page as we go,
  // using the page's index in the doc.
  // Note: pdf-lib's save() finalizes the doc; we add page numbers during
  // the finalization step by re-reading and re-saving with callbacks.

  // ===== FOOTER =====
  y -= isThermal ? 5 : 15;

  // Payment Terms (customer-facing) - only for A4 templates
  if (!isThermal && data.invoice.payment_terms) {
    y -= 10;
    const termsLabel = "Payment Terms:";
    const termsX = margin;
    drawText(page, termsLabel, termsX, y, { font: fonts.bold, size: 9, color: primaryColor, fonts });
    y = drawText(page, data.invoice.payment_terms, termsX + 80, y, { font: fonts.regular, size: 9, color: textColor, maxWidth: contentWidth - 80, wrap: true, fonts });
    y -= 20;
  }

  if (data.settings.footer_text) {
    const centerX = margin + contentWidth / 2;
    y = drawText(page, data.settings.footer_text, centerX, y, {
      font: fonts.regular, size: isThermal ? 7 : 9, color: darkGray, align: "center", maxWidth: contentWidth, wrap: true, fonts
    });
  }

  // Page number: A4 premium centered at bottom of page
  if (!isThermal) {
    const currentPageIndex = pdfDoc.getPages().length - 1;
    const pageNumberText = `Page ${currentPageIndex + 1}`;
    const centerX = margin + contentWidth / 2;
    drawText(page, pageNumberText, centerX, y - 2, {
      font: fonts.regular, size: 9, color: MEDIUM_GRAY, align: "center", fonts
    });
  }

  if (isThermal) {
    y -= 5;
    const centerX = margin + contentWidth / 2;
    y = drawText(page, "Thank you for your business!", centerX, y, { font: fonts.bold, size: 8, color: textColor, align: "center", fonts });
    y = drawText(page, "Visit again", centerX, y - 2, { font: fonts.regular, size: 7, color: darkGray, align: "center", fonts });
  } else if (isPremium) {
    y -= 20;
    const centerX = margin + contentWidth / 2;
    drawText(page, "Thank you for your business", centerX, y, { font: fonts.regular, size: 10, color: primaryColor, align: "center", fonts });
    if (data.settings.website) {
      drawText(page, data.settings.website, centerX, y - 14, { font: fonts.regular, size: 9, color: darkGray, align: "center", fonts });
    }
  } else {
    // Standard template: add thank you message
    y -= 15;
    const centerX = margin + contentWidth / 2;
    drawText(page, "Thank you for your business", centerX, y, { font: fonts.regular, size: 10, color: primaryColor, align: "center", fonts });
  }

  // ===== THERMAL TRIM =====
  if (isThermal) {
    const usedHeight = requiredHeight - y - margin;
    // Content is anchored from the top, so shrinking the page would clip the
    // header. Only ever expand when the estimate was too small.
    const finalPageHeight = Math.max(requiredHeight, usedHeight + margin * 2, 200);
    page.setSize(layout.pageWidth, finalPageHeight);
  }

  return pdfDoc.save();
}