import { describe, it, expect } from "vitest";
import { extractFromText, guessDocType } from "../extract";

const COMMERCIAL_INVOICE = `COMMERCIAL INVOICE
Invoice No: CI-000123
Invoice Date: 18/12/2026
Currency: USD
Payment Terms: FOB Karachi

SHIPPER / EXPORTER
ACME EXPORTS LTD
Karachi, Pakistan

CONSIGNEE / BUYER
GLOBAL BUYERS LLC
Dubai, UAE

Vessel: MV OCEAN STAR
Voyage: 025E
Port of Loading: Karachi
Port of Discharge: Jebel Ali
Container: ABCU1234567

# Description of goods HS code Qty Unit Unit price Gross KG Packages Amount
1 Men Cotton Shirts 6109.10.00 500 PCS 4.50 250.00 25 2250.00
2 Women Cotton Tops 6206.30.00 300 PCS 5.20 180.00 18 1560.00

Gross Weight: 430.00
`;

describe("extractFromText — commercial invoice", () => {
  const result = extractFromText(COMMERCIAL_INVOICE, "commercial");

  it("extracts the document number", () => {
    expect(result.extracted.documentNumber).toBe("CI-000123");
  });

  it("extracts the date and currency", () => {
    expect(result.extracted.date).toBe("18/12/2026");
    expect(result.extracted.currency).toBe("USD");
  });

  it("extracts shipper and consignee names, skipping header fragments", () => {
    expect(result.extracted.shipper).toBe("ACME EXPORTS LTD");
    expect(result.extracted.consignee).toBe("GLOBAL BUYERS LLC");
  });

  it("extracts transport fields", () => {
    expect(result.extracted.vessel).toBe("OCEAN STAR");
    expect(result.extracted.container).toBe("ABCU1234567");
    expect(result.extracted.incoterm).toBe("FOB");
  });

  it("extracts line items with HS codes from the text (never fabricated)", () => {
    expect(result.extracted.lines).toHaveLength(2);
    expect(result.extracted.lines?.[0]?.description).toContain("Men Cotton Shirts");
    expect(result.extracted.lines?.[0]?.qty).toBe("500");
    expect(result.extracted.lines?.[0]?.unit).toBe("PCS");
    expect(result.extracted.lines?.[0]?.unitPrice).toBe("4.50");
    // HS codes come only from the document text
    expect(result.extracted.lines?.[0]?.hs).toBe("61091000");
  });

  it("extracts labeled gross weight as a number", () => {
    expect(result.extracted.grossWeight).toBe("430.00");
  });

  it("has no missing-mandatory issues for a complete commercial invoice", () => {
    const missing = result.issues.filter((i) => i.kind === "missing");
    expect(missing).toHaveLength(0);
  });
});

describe("extractFromText — missing mandatory fields are flagged, never invented", () => {
  it("flags missing mandatory fields on a bare document", () => {
    const result = extractFromText("Some random scanned page with no structure", "commercial");
    const missingFields = result.issues.filter((i) => i.kind === "missing").map((i) => i.field);
    for (const f of ["documentNumber", "date", "shipper", "consignee", "lines"]) {
      expect(missingFields).toContain(f);
    }
    // No lines should be invented
    expect(result.extracted.lines).toBeUndefined();
    expect(result.extracted.shipper).toBeUndefined();
  });

  it("flags HS codes that are missing or too short without fabricating them", () => {
    const text = `COMMERCIAL INVOICE
Invoice No: CI-000777
Invoice Date: 01/12/2026
Currency: PKR
SHIPPER
Karachi Traders
CONSIGNEE
Lahore Mart
1 Plastic Household Items 100 PCS 90.00`;
    const result = extractFromText(text, "commercial");
    const hsIssues = result.issues.filter((i) => i.field === "lines[0].hs");
    expect(hsIssues.length).toBeGreaterThanOrEqual(1);
    expect(hsIssues[0]?.severity).toBe("warning");
    // HS must NOT be fabricated
    expect(result.extracted.lines?.[0]?.hs ?? "").not.toMatch(/^\d{4,}$/);
  });

  it("requires gdRef for a goods declaration", () => {
    const result = extractFromText("Form E goods declaration page", "gd");
    const missingFields = result.issues.filter((i) => i.kind === "missing").map((i) => i.field);
    expect(missingFields).toContain("gdKind");
    expect(missingFields).toContain("gdRef");
  });
});

describe("extractFromText — conflicting data is flagged", () => {
  it("flags line-weight total vs labeled gross weight mismatch", () => {
    const text = `COMMERCIAL INVOICE
Invoice No: CI-000555
SHIPPER
Alpha Corp
CONSIGNEE
Beta LLC
1 Steel Pipes 10 KG 20.00 900.00 1 200.00
Gross Weight: 100.00`;
    const result = extractFromText(text, "commercial");
    const conflict = result.issues.find((i) => i.kind === "conflicting" && i.field === "grossWeight");
    expect(conflict).toBeDefined();
  });
});

describe("guessDocType", () => {
  it("detects a packing list", () => {
    expect(guessDocType("PACKING LIST — gross kg, packages and measurement CBM")).toBe("packing");
  });
  it("detects a bill of lading", () => {
    expect(guessDocType("BILL OF LADING originals freight prepaid place of issue")).toBe("bl");
  });
  it("detects a goods declaration (Form E)", () => {
    expect(guessDocType("GOODS DECLARATION Form E collectorate customs station")).toBe("gd");
  });
  it("detects a certificate of origin", () => {
    expect(guessDocType("CERTIFICATE OF ORIGIN origin criterion chamber wholly obtained")).toBe("origin");
  });
  it("defaults to commercial invoice for unstructured text", () => {
    expect(guessDocType("hello world")).toBe("commercial");
  });
});

describe("extraction confidence + mapping structure", () => {
  it("returns per-field confidence and a mapping for each extracted field", () => {
    const result = extractFromText(COMMERCIAL_INVOICE, "commercial");
    expect(result.overallConfidence).toBeGreaterThan(0);
    for (const [field, value] of Object.entries(result.extracted)) {
      expect(result.confidence[field as keyof typeof result.confidence]).toBeDefined();
      if (field !== "lines") {
        expect(typeof value).toBe("string");
        expect((value as string).length).toBeGreaterThan(0);
      }
    }
    expect(result.mapping.length).toBeGreaterThan(0);
  });
});
