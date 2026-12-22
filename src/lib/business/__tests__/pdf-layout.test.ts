import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { generateInvoicePDF, type InvoiceTemplate } from "@/lib/business/invoice-pdf";
import { generateReceiptPDF, type ReceiptTemplate } from "@/lib/business/receipt-pdf";

const OUT = path.join(process.cwd(), "test-outputs", "pdf-regression");
const LONG =
  "Heavy-duty industrial stainless steel processing unit with extended five-year warranty, on-site installation, commissioning and operator training — batch A-123456789 / serial 00987654321";

const invoiceData: any = {
  invoice: {
    invoice_number: "INV-EDGE-0001",
    invoice_date: "2026-12-15",
    due_date: "2027-01-14",
    customer_name: "Muhammad Abdul Rehman Khan Siddiqui",
    customer_company_name: "Sindh Industrial & Agricultural Equipment Trading Company (Private) Limited",
    customer_address:
      "Plot 1234-B, Sector 7-A, Korangi Industrial Area, Landhi Town, Karachi East, Sindh 75190, Pakistan",
    customer_phone: "+92 300 1234567",
    customer_email: "accounts.payable@siatec-private-limited.example",
    customer_reference: "PROC-2026-12-001234 / INTERNAL-REF-998877665544332211",
    purchase_order_ref: "PO-SIATEC-2026-000123456789",
    payment_terms: "Net 30 days from invoice date. Late payments accrue 2% monthly markup as per contract clause 14(b).",
    currency: "PKR",
    subtotal: 120_000_000,
    total_discount: 1_000_000,
    total_tax: 4_000_000,
    delivery_charges: 250_000,
    additional_charges: 206_789,
    grand_total: 123_456_789,
    previous_balance: 1_000_000,
    amount_paid: 23_456_789,
    remaining_balance: 101_000_000,
  },
  settings: {
    business_name: "Karachi Industrial Supply & Engineering Works (Pvt.) Ltd.",
    business_address:
      "Head Office: Suite 1801-1803, 18th Floor, Ocean Tower, Clifton Block 9, Karachi 75600, Pakistan",
    phone: "+92 21 3586 1234",
    email: "billing@kisew.example",
    website: "https://www.kisew.example",
    tax_registration_number: "NTN 1234567-8 / STRN 3277876154321",
    company_logo_path: null,
    footer_text:
      "Payment is due within the agreed terms. Please quote the invoice number on all payments and remittances. This is a computer-generated document.",
  },
  paymentAccounts: [],
  lines: Array.from({ length: 26 }, (_, i) => ({
    description: `${LONG} — line ${i + 1}`,
    product_name: `Industrial Processing Unit Model IX-${1000 + i}`,
    sku: `SKU-EDGE-${String(i + 1).padStart(4, "0")}`,
    quantity: i + 1,
    unit: "pcs",
    unit_price: 4_500_000 + i * 1234.56,
    discount_percentage: 2,
    tax_percentage: 18,
    line_total: 4_500_000 + i * 1234.56,
  })),
};

const receiptData: any = {
  receipt: {
    id: "00000000-0000-4000-8000-000000000001",
    receipt_number: "RCT-EDGE-0001",
    receipt_date: "2026-12-15",
    amount_received: 98_765_432.1,
    currency: "PKR",
    payment_method: "bank transfer",
    transaction_reference: "IBFT-2026-12-15-998877665544332211",
    tron_tx_id: null,
    remaining_balance: 12_345_678.9,
    authorised_signatory: "Muhammad Abdul Rehman Khan Siddiqui, Chief Financial Officer",
    notes:
      "Received with thanks the sum of Rupees Ninety-Eight Million Seven Hundred Sixty-Five Thousand Four Hundred Thirty-Two and 10/100 only against the above invoice. Payment was received via same-day interbank funds transfer and includes all applicable withholding adjustments agreed in the reconciliation meeting held on 12 December 2026 between the finance teams of both companies.",
  },
  invoice: {
    id: "00000000-0000-4000-8000-000000000002",
    invoice_number: "INV-EDGE-0001",
    invoice_date: "2026-12-15",
    grand_total: 123_456_789,
    amount_paid: 98_765_432.1,
    amount_paid_at_issuance: 12_345_678,
    remaining_balance: 12_345_678.9,
    currency: "PKR",
  },
  customer: {
    customer_name: "Muhammad Abdul Rehman Khan Siddiqui",
    phone: "+92 300 1234567",
    email: "accounts.payable@siatec-private-limited.example",
  },
  settings: {
    business_name: "Karachi Industrial Supply & Engineering Works (Pvt.) Ltd.",
    tax_registration_number: "NTN 1234567-8 / STRN 3277876154321",
    address:
      "Head Office: Suite 1801-1803, 18th Floor, Ocean Tower, Clifton Block 9, Karachi 75600, Pakistan",
    phone: "+92 21 3586 1234",
    email: "billing@kisew.example",
    footer_text:
      "Payment is due within the agreed terms. Please quote the invoice number on all payments and remittances. This is a computer-generated document.",
    website: "https://www.kisew.example",
  },
  business: { name: "Karachi Industrial Supply & Engineering Works (Pvt.) Ltd." },
};

const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");

async function inspect(file: string) {
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(fs.readFileSync(file)),
    useSystemFonts: true,
  }).promise;
  const pages: Array<{ view: number[]; items: Array<{ str: string; x: number; y: number; w: number; h: number }> }> = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    pages.push({
      view: page.view,
      items: tc.items
        .filter((it: any) => it.str.trim())
        .map((it: any) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height })),
    });
  }
  return { pages, text: pages.map((p) => p.items.map((i) => i.str).join(" ")).join("\n") };
}

function assertInside(page: { view: number[]; items: any[] }, label: string) {
  const left = page.view[0];
  const bottom = page.view[1];
  const right = page.view[2];
  const top = page.view[3];
  for (const it of page.items) {
    expect(it.y, `${label}: "${it.str}" baseline below page`).toBeGreaterThanOrEqual(bottom - 0.5);
    expect(it.y + it.h, `${label}: "${it.str}" glyph top above page`).toBeLessThanOrEqual(top + 0.5);
    expect(it.x, `${label}: "${it.str}" starts left of page`).toBeGreaterThanOrEqual(left - 0.5);
    expect(it.x + it.w, `${label}: "${it.str}" runs past right edge`).toBeLessThanOrEqual(right + 0.5);
  }
}

describe("PDF edge cases", () => {
  beforeAll(() => fs.mkdirSync(OUT, { recursive: true }));

  for (const template of ["standard", "premium", "thermal-80mm", "thermal-58mm"] as InvoiceTemplate[]) {
    it(`invoice ${template} with long fields and 26 lines stays inside the page`, async () => {
      const bytes = await generateInvoicePDF(invoiceData, template);
      const file = path.join(OUT, `edge-invoice-${template}.pdf`);
      fs.writeFileSync(file, bytes);
      const { pages, text } = await inspect(file);
      pages.forEach((p, i) => assertInside(p, `${template} page ${i + 1}`));
      expect(text).toContain("INV-EDGE-0001");
      expect(text).toContain("123,456,789.00");
      expect(text).toContain("101,000,000.00");
      expect(text).toContain("Outstanding Balance:");
      expect(text).toContain("line 26");
      expect(text).toContain("Karachi Industrial Supply");
      if (template.startsWith("thermal")) {
        expect(pages).toHaveLength(1);
        expect(text).toContain("Visit again");
      } else {
        expect(pages.length).toBeGreaterThan(1);
        expect(text).toContain("Sindh Industrial");
        expect(text).toContain("PO-SIATEC-2026-000123456789");
      }
    });
  }

  for (const template of ["standard", "thermal-80mm", "thermal-58mm"] as ReceiptTemplate[]) {
    it(`receipt ${template} with long fields and large amount stays inside the page`, async () => {
      const bytes = await generateReceiptPDF(receiptData, template);
      const file = path.join(OUT, `edge-receipt-${template}.pdf`);
      fs.writeFileSync(file, bytes);
      const { pages, text } = await inspect(file);
      pages.forEach((p, i) => assertInside(p, `${template} page ${i + 1}`));
      expect(text).toContain("RCT-EDGE-0001");
      expect(text).toContain("98,765,432.10");
      expect(text).toContain("12,345,678.90");
      expect(text).toContain("Chief Financial Officer");
      expect(text).toContain("Karachi Industrial Supply");
      if (template.startsWith("thermal")) {
        expect(pages).toHaveLength(1);
        expect(text).toContain("Visit again");
      }
    });
  }

  for (const template of ["thermal-80mm", "thermal-58mm"] as ReceiptTemplate[]) {
    it(`cash receipt ${template} keeps tendered and change lines inside the page`, async () => {
      const cashReceiptData = {
        ...receiptData,
        receipt: {
          ...receiptData.receipt,
          payment_method: "cash",
          amount_received: 100_000,
          remaining_balance: 1_234.5,
        },
      };
      const bytes = await generateReceiptPDF(cashReceiptData, template);
      const file = path.join(OUT, `edge-receipt-cash-${template}.pdf`);
      fs.writeFileSync(file, bytes);
      const { pages, text } = await inspect(file);
      pages.forEach((p, i) => assertInside(p, `cash ${template} page ${i + 1}`));
      expect(text).toContain("Tendered:");
      expect(text).toContain("Change returned:");
      expect(text).toContain("Visit again");
    });
  }
});

for (const template of ["standard","thermal-80mm","thermal-58mm"] as const) {
 it("preserves the applied amount, tender and returned cash in "+template,async()=>{
 const file=path.join(OUT,"pos-"+template+".pdf")
 const data={...receiptData,items:[{product_name:"USB Cables",quantity:1,unit_price:450,line_total:526.5}],subtotal:450,tax:76.5,discount:0,tender:1000,
 receipt:{...receiptData.receipt,payment_method:"cash",amount_received:526.5,remaining_balance:0},
 invoice:{...receiptData.invoice,grand_total:526.5,amount_paid_at_issuance:526.5}}
 fs.writeFileSync(file,await generateReceiptPDF(data,template))
 const {text,pages}=await inspect(file)
 for(const value of ["USB Cables","526.50","1,000.00","473.50"])expect(text).toContain(value)
 pages.forEach(p=>assertInside(p,template))
 const old=file.replace(".pdf","-old.pdf")
 fs.writeFileSync(old,await generateReceiptPDF({...data,tender:null},template))
 expect((await inspect(old)).text).toContain("Unavailable")
 })
}
