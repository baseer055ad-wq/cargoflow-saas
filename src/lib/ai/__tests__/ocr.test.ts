import { describe, it, expect } from "vitest";
import { extractFromFile, assertUploadAllowed } from "../ocr";
import { createCanvas } from "@napi-rs/canvas";

// Minimal valid PDF (text layer) — generated programmatically
const MIN_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length 55 >>\nstream\nBT /F1 12 Tf 100 700 Td (COMMERCIAL INVOICE CI-123) Tj ET\nendstream\nendobj\nxref\n0 5\n0000000000 65555 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000214 00000 n \ntrailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n307\n%%EOF"
);

// Generate a proper PNG with text for OCR test (1x1 triggers tesseract abort)
function makeTestPNG(): Buffer {
  const canvas = createCanvas(300, 100);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white"; ctx.fillRect(0, 0, 300, 100);
  ctx.fillStyle = "black"; ctx.font = "18px sans-serif";
  ctx.fillText("INVOICE CI-999", 10, 50);
  return canvas.toBuffer("image/png");
}

const PNG_WITH_TEXT = makeTestPNG();

describe("extractFromFile — pdf-parse / DOMMatrix fix (regression)", () => {
  it("extracts text from a valid text-based PDF without DOMMatrix error", async () => {
    // This would throw "ReferenceError: DOMMatrix is not defined" before the fix
    const result = await extractFromFile({ buffer: MIN_PDF, mimeType: "application/pdf", fileName: "test.pdf" });
    expect(result.kind).toBe("pdf_text");
    expect(result.text).toContain("COMMERCIAL INVOICE");
    expect(result.text).toContain("CI-123");
    expect(result.warning).toBeUndefined();
  }, 45000);

  it("reports scanned PDF (no text layer) as pdf_scanned", async () => {
    // Minimal PDF with no extractable text
    const scanned = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n158\n%%EOF"
    );
    const result = await extractFromFile({ buffer: scanned, mimeType: "application/pdf", fileName: "scan.pdf" });
    expect(result.kind).toBe("pdf_scanned");
    expect(result.warning).toContain("No digital text layer");
  }, 45000);
});

describe("extractFromFile — tesseract.js worker fix (regression)", () => {
  it("runs OCR on a PNG without 'Cannot find module ..' error", async () => {
    // This would fail with "Cannot find module '..'" before the fix
    // (tesseract.js worker script does require('..') to load parent module)
    // Uses a proper PNG with text — 1x1 images trigger tesseract WASM abort
    const result = await extractFromFile({ buffer: PNG_WITH_TEXT, mimeType: "image/png", fileName: "test.png" });
    expect(result.kind).toBe("image_ocr");
    expect(result.text).toContain("CI-999");
  }, 45000);
});

describe("assertUploadAllowed — validation", () => {
  it("rejects oversized files", () => {
    expect(() => assertUploadAllowed("application/pdf", 20 * 1024 * 1024)).toThrow("File too large");
  }, 45000);

  it("rejects unsupported mime types", () => {
    expect(() => assertUploadAllowed("application/zip", 1000)).toThrow("Unsupported file type");
  }, 45000);

  it("allows valid PDF under limit", () => {
    expect(() => assertUploadAllowed("application/pdf", 1024)).not.toThrow();
  }, 45000);

  it("allows valid image types", () => {
    for (const m of ["image/jpeg", "image/png", "image/webp"]) {
      expect(() => assertUploadAllowed(m, 1024)).not.toThrow();
    }
  }, 45000);

  it("allows CSV and XLSX", () => {
    expect(() => assertUploadAllowed("text/csv", 1024)).not.toThrow();
    expect(() => assertUploadAllowed("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 1024)).not.toThrow();
  }, 45000);
});

import { PDFDocument } from "pdf-lib";
import { extractFromText } from "../extract";

it("reads four image pages in order and never returns generated page numbers", async () => {
  const pdf = await PDFDocument.create();
  for (let i=1;i<=4;i++) {
    const canvas = createCanvas(640,120);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle="white";
    ctx.fillRect(0,0,640,120);
    ctx.fillStyle="black";
    ctx.font="38px sans-serif";
    ctx.fillText("Page code 425"+i,20,70);
    const img = await pdf.embedPng(canvas.toBuffer("image/png"));
    const page = pdf.addPage([320,60]);
    page.drawImage(img,{x:0,y:0,width:320,height:60});
  }
  const parse = async () => extractFromFile({fileName:"example.pdf",mimeType:"application/pdf",buffer:Buffer.from(await pdf.save())});
  const scans = await parse();
  expect(scans.ocrPages).toBe(4);
  expect(scans.text).toMatch(/4251[\s\S]*4252[\s\S]*4253[\s\S]*4254/);
  expect(scans.text).not.toContain("of 4 --");
  pdf.insertPage(2,[320,60]).drawText("PKR 123",{x:20,y:20,size:18});
  const mixed = await parse();
  expect(mixed.text).toMatch(/4252[\s\S]*PKR 123[\s\S]*4253/);
  expect(mixed.ocrPages).toBe(4);
},90000);

it("leaves unrecognized or conflicting currency empty",()=>{
  for (const text of ["usbD 7,500.00","USD 75 PKR 50","unlabelled"]) {
    const result=extractFromText(text,"commercial");
    expect(result.extracted.currency).toBeUndefined();
    expect(result.issues.some(i=>i.field==="currency" && i.severity==="error")).toBe(true);
  }
  expect(extractFromText("usD 75","commercial").extracted.currency).toBe("USD");
});
it("keeps full reference numbers",()=>{
  expect(extractFromText("Document No: GD-2026-328\nGD Ref: GD-2026-328","gd").extracted.gdRef).toBe("GD-2026-328");
  expect(extractFromText("Document No: DO-2026-329\nDO Number: DO-2026-329","do").extracted.doNumber).toBe("DO-2026-329");
});
it("flags a damaged party label while preserving the exact supplied name",()=>{
  const r=extractFromText("Consignhee: Delta Trade","packing");
  expect(r.extracted.consignee).toBe("Delta Trade");
  expect(r.issues.some(i=>i.field==="consignee" && i.kind==="uncertain")).toBe(true);
});
