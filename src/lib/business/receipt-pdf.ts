import { PDFDocument, rgb } from "pdf-lib";
import { fonts, splitLines, localLogo } from "../audit/print";
import { day, stamp, cents } from "../audit/tables";
import { getPaymentMethodLabel } from "@/lib/business/payment-methods";
export type ReceiptTemplate = "standard" | "thermal-80mm" | "thermal-58mm";

interface ReceiptData {
  items?: {
    product_name: string;
    sku?: string | null;
    quantity: number;
    unit_price: number;
    line_total: number;
  }[];
  issued?: string;
  zone?: string;
  tender?: number | null;
  subtotal?: number;
  discount?: number;
  tax?: number;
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
    logo?: string | null;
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

export async function generateReceiptPDF(
  data: ReceiptData,
  template: ReceiptTemplate = "standard",
): Promise<Uint8Array> {
  const doc = await PDFDocument.create(),
    { regular, bold, clean } = await fonts(doc);
  const thermal = template !== "standard",
    w = thermal ? ((template === "thermal-58mm" ? 58 : 80) * 72) / 25.4 : 595.28;
  const margin = thermal ? 8 : 40,
    area = w - margin * 2,
    ink = rgb(0.09, 0.19, 0.31),
    navy = rgb(0.1, 0.21, 0.34),
    black = rgb(0, 0, 0),
    white = rgb(1, 1, 1);
  const r = data.receipt,
    inv = data.invoice,
    s = data.settings;
  const money = (n: number, precision = 2) =>
    r.currency +
    " " +
    Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: precision });
  type Row = { text: string; size: number; heavy: boolean; band: boolean; center: boolean; h: number };
  const rows: Row[] = [];
  function line(text: string, heavy = false, band = false, center = false, size = thermal ? 8 : 10) {
    if (!text) return;
    for (const part of splitLines(clean(text), heavy ? bold : regular, size, area - 10))
      rows.push({ text: part, size, heavy, band, center, h: size * 1.4 + (band ? 7 : 3) });
  }
  line(s.business_name, true, false, true, thermal ? 10 : 17);
  if (s.tax_registration_number) line("Tax ID: " + s.tax_registration_number, false, false, true);
  if (s.address) line(s.address, false, false, true);
  line([s.phone, s.email].filter(Boolean).join("   /   "), false, false, true);
  line("PAYMENT RECEIPT", true, true, true, thermal ? 9 : 14);
  line("Receipt #: " + r.receipt_number, true);
  line("Date: " + day(r.receipt_date));
  if (data.issued) line("Issued: " + stamp(data.issued, data.zone));
  line("Customer: " + (data.customer?.customer_name || inv?.customer_name || "Walk-in customer"));
  line("Payment method: " + getPaymentMethodLabel(r.payment_method));
  if (r.transaction_reference) line("Reference: " + r.transaction_reference);
  if (r.tron_tx_id) line("Transaction: " + r.tron_tx_id);
  if (inv) line("Invoice #: " + inv.invoice_number + "   /   " + day(inv.invoice_date), true);
  if (data.items?.length) {
    line("Items   /   Quantity x Unit price", true, true);
    for (const item of data.items) {
      line(item.product_name + (item.sku ? "  [" + item.sku + "]" : ""), true);
      line(item.quantity + " x " + money(item.unit_price, 4));
      line("Line total: " + money(item.line_total));
    }
    line("Subtotal: " + money(data.subtotal ?? 0), true, true);
    line("Discount: " + money(data.discount ?? 0));
    line("Tax: " + money(data.tax ?? 0));
  }
  if (inv) line("Invoice total: " + money(inv.grand_total ?? inv.total_amount ?? 0), true);
  line("Amount received: " + money(r.amount_received), true, true, false, thermal ? 9 : 12);
  if (r.payment_method === "cash") {
    const tender = data.tender == null ? null : Number(data.tender);
    const delta = tender == null ? null : cents(tender) - cents(Number(r.amount_received));
    line("Tendered: " + (tender == null ? "Unavailable" : money(tender)));
    line("Change returned: " + (delta == null || delta < 0n ? "Unavailable" : money(Number(delta) / 100)));
  }
  if (inv?.amount_paid_at_issuance != null)
    line("Paid to date at issuance: " + money(inv.amount_paid_at_issuance));
  line("Balance at issuance: " + money(r.remaining_balance), true);
  if (r.notes) line("Notes: " + r.notes);
  if (r.authorised_signatory) line("Authorised by: " + r.authorised_signatory);
  line(s.footer_text);
  line("Thank you for your business!", true, false, true);
  if (thermal) line("Visit again", false, false, true);
  line(s.website, false, false, true);
  const height = thermal
    ? Math.min(14000, Math.ceil(rows.reduce((a, b) => a + b.h, 0) + 2 * margin + 3))
    : 841.89;
  let page = doc.addPage([w, height]),
    y = height - margin;
  if (!thermal) {
    const logo = await localLogo(doc, s.logo);
    if (logo) {
      const dim = logo.scaleToFit(120, 45);
      y -= dim.height + 6;
      page.drawImage(logo, { x: (w - dim.width) / 2, y, width: dim.width, height: dim.height });
    }
  }
  for (const row of rows) {
    if (y - row.h < margin) {
      page = doc.addPage([w, height]);
      y = height - margin;
    }
    const font = row.heavy ? bold : regular;
    if (row.band)
      page.drawRectangle({
        x: margin,
        y: y - row.h,
        width: area,
        height: row.h,
        color: thermal ? white : navy,
        borderColor: thermal ? black : navy,
        borderWidth: 0.5,
      });
    const x = row.center ? (w - font.widthOfTextAtSize(row.text, row.size)) / 2 : margin + 5;
    page.drawText(row.text, {
      x,
      y: y - row.size - (row.band ? 3 : 1),
      size: row.size,
      font,
      color: thermal ? black : row.band ? white : ink,
    });
    y -= row.h;
  }
  if (!thermal)
    doc
      .getPages()
      .forEach((p, i) =>
        p.drawText("Page " + (i + 1) + " of " + doc.getPageCount(), {
          x: margin,
          y: 19,
          font: regular,
          size: 9,
          color: ink,
        }),
      );
  return doc.save();
}
