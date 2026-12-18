import "server-only";

/**
 * Deterministic field extraction + mapping to CargoFlow workspace tool schemas.
 *
 * NEVER fabricates:
 *  - HS / PCT codes (must match existing products or be explicitly confirmed)
 *  - Bank details, FX rates, carrier prices, freight costs
 *  - Prices, totals, tax — these come from authoritative RPCs on approval
 *
 * Output: a draft (`ai_document_drafts`) with `extracted` (raw fields),
 * `mapping` (how fields map to the target tool schema), `confidence` (0..1),
 * and `issues` (missing / uncertain / conflicting / invalid flags).
 */

import { z } from "zod";

/** Known workspace document types (migration 0011 DOCS map). */
export type WorkspaceDocType =
  | "commercial"
  | "proforma"
  | "packing"
  | "bl"
  | "gd"
  | "do"
  | "booking"
  | "origin";

/** Field extraction schema — common base for all doc types. */
export const BaseFieldsSchema = z.object({
  documentNumber: z.string().optional(),
  date: z.string().optional(),
  currency: z.string().optional(),
  reference: z.string().optional(),
  incoterm: z.string().optional(),
  vessel: z.string().optional(),
  voyage: z.string().optional(),
  shippingLine: z.string().optional(),
  pol: z.string().optional(),
  pod: z.string().optional(),
  delivery: z.string().optional(),
  etd: z.string().optional(),
  eta: z.string().optional(),
  blNo: z.string().optional(),
  container: z.string().optional(),
  seal: z.string().optional(),
  containerType: z.string().optional(),
  grossWeight: z.string().optional(),
  netWeight: z.string().optional(),
  packages: z.string().optional(),
  countryOfExport: z.string().optional(),
  countryOfDestination: z.string().optional(),
  purposeOfExport: z.string().optional(),
  importPartyName: z.string().optional(),
  importPartyCountry: z.string().optional(),
  importPartyAddress: z.string().optional(),
  importPartyTaxId: z.string().optional(),
  importPartyRegId: z.string().optional(),
  importPartyPhone: z.string().optional(),
  gdKind: z.enum(["export", "import"]).optional(),
  gdRef: z.string().optional(),
  collectorate: z.string().optional(),
  agent: z.string().optional(),
  ntn: z.string().optional(),
  strn: z.string().optional(),
  igm: z.string().optional(),
  originCountry: z.string().optional(),
  assessable: z.string().optional(),
  duty: z.string().optional(),
  placeOfIssue: z.string().optional(),
  freightTerms: z.string().optional(),
  originals: z.string().optional(),
  originCriterion: z.enum(["W", "P", "X"]).optional(),
  certificateNo: z.string().optional(),
  chamber: z.string().optional(),
  doNumber: z.string().optional(),
  validUntil: z.string().optional(),
  terminal: z.string().optional(),
  signatoryName: z.string().optional(),
  signatoryTitle: z.string().optional(),
  signatoryDate: z.string().optional(),
  paymentTerms: z.string().optional(),
  country: z.string().optional(),
  remarks: z.string().optional(),
  // parties
  shipper: z.string().optional(),
  consignee: z.string().optional(),
  notify: z.string().optional(),
  manualShipper: z.string().optional(),
  manualConsignee: z.string().optional(),
  manualNotify: z.string().optional(),
  // lines (array of objects)
  lines: z
    .array(
      z.object({
        description: z.string(),
        hs: z.string().optional(),
        qty: z.string().optional(),
        unit: z.string().optional(),
        unitPrice: z.string().optional(),
        weight: z.string().optional(),
        packages: z.string().optional(),
        measurement: z.string().optional(),
      }),
    )
    .optional(),
});

export type ExtractedFields = z.infer<typeof BaseFieldsSchema>;

/** Issue flagging for the review UI. */
export interface ExtractionIssue {
  kind: "missing" | "uncertain" | "conflicting" | "invalid";
  field: string;
  message: string;
  severity: "error" | "warning" | "info";
}

/** Mapping from extracted field → target tool field. */
export interface FieldMapping {
  source: string;          // key in ExtractedFields
  target: string;          // key in the workspace tool schema
  transform?: "upper" | "lower" | "date_iso" | "number" | "currency" | "none";
  confidence: number;      // 0..1
  note?: string;
}

/** Complete extraction result for one document. */
export interface ExtractionResult {
  docType: WorkspaceDocType;
  extracted: ExtractedFields;
  mapping: FieldMapping[];
  confidence: Record<string, number>; // per-field confidence
  issues: ExtractionIssue[];
  overallConfidence: number;
}

/** Mandatory fields per doc type (must be present or flagged). */
const MANDATORY: Record<WorkspaceDocType, string[]> = {
  commercial: ["documentNumber", "date", "currency", "shipper", "consignee", "lines"],
  proforma: ["documentNumber", "date", "currency", "shipper", "consignee", "lines"],
  packing: ["documentNumber", "date", "currency", "shipper", "consignee", "lines"],
  bl: ["documentNumber", "date", "currency", "shipper", "consignee", "lines", "vessel", "pol", "pod"],
  gd: ["documentNumber", "date", "currency", "shipper", "consignee", "lines", "gdKind", "gdRef"],
  do: ["documentNumber", "date", "shipper", "consignee", "doNumber"],
  booking: ["documentNumber", "date", "shipper", "consignee", "vessel", "pol", "pod"],
  origin: ["documentNumber", "date", "shipper", "consignee", "certificateNo"],
};

/** Heuristic field patterns (regex + context). */
const PATTERNS: Array<{ key: keyof ExtractedFields; regex: RegExp; group?: number }> = [
  { key: "documentNumber", regex: /\b(CI|PI|PL|BL|GD|DO|SI|CO)[-\s]?\d{3,}\b/i, group: 0 },
  { key: "date", regex: /\b(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{4}[\-\/]\d{1,2}[\-\/]\d{1,2})\b/, group: 0 },
  { key: "currency", regex: /\b(USD|PKR|EUR|GBP|AED|SAR|CNY|JPY|CAD|AUD|SGD|TRY|CHF|INR)\b/i, group: 0 },
  { key: "vessel", regex: /\b(m\/v|mv|m\.v\.)[ \t]+([A-Z][A-Za-z0-9\-]*(?:[ \t]+[A-Z][A-Za-z0-9\-]*){0,2})/i, group: 2 },
  { key: "blNo", regex: /\b(B\/L|BL|BILL\s*OF\s*LADING)[\s:]*(?:NO\.?\s*)?([A-Z0-9\-]{4,})\b/i, group: 2 },
  { key: "container", regex: /\b([A-Z]{4}\d{7})\b/, group: 1 },
  { key: "incoterm", regex: /\b(FOB|CFR|CIF|EXW|FCA|CPT|CIP|DAP|DPU|DDP)\b/i, group: 1 },
  { key: "containerType", regex: /\b(20GP|40GP|40HC|20RF|40RF|LCL)\b/i, group: 1 },
  { key: "freightTerms", regex: /\b(prepaid|collect|as\s*arranged)\b/i, group: 1 },
  { key: "originals", regex: /\b([1234]\s*(?:original|orig))\b/i, group: 1 },
  { key: "gdKind", regex: /\b(export|import)\s*(?:gd|goods\s*declaration|declaration)\b/i, group: 1 },
  { key: "originCriterion", regex: /\b([WPX])\s*[-\u2013]\s*(wholly|processed|mixed)/i, group: 1 },
];

const HS_PATTERN = /\b(\d{2}\.?\d{2}\.?\d{2}\.?\d{2})\b/g; // loose HS code (global for matchAll)
const MONEY_PATTERN = /\b(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+\.\d{2})\b/;

/**
 * Main deterministic extractor. Runs purely on text (no LLM).
 * The optional LLM path is a separate post-processor in routes that refines
 * low-confidence fields — the core is always this deterministic pass.
 */
export function extractFromText(text: string, docType: WorkspaceDocType): ExtractionResult {
  const extracted: ExtractedFields = {};
  const issues: ExtractionIssue[] = [];
  const confidence: Record<string, number> = {};
  const mapping: FieldMapping[] = [];

  // --- 1) Pattern-based field extraction ---
  for (const { key, regex, group } of PATTERNS) {
    const m = text.match(regex);
    if (m) {
      const idx = group ?? 0;
      let val = (m[idx] ?? m[0] ?? "").trim();
      if (val) {
        (extracted as Record<string, string>)[key] = val;
        confidence[key] = 0.9;
        mapping.push({
          source: key,
          target: key,
          transform: "none",
          confidence: 0.9,
          note: "pattern match",
        });
      }
    }
  }

  // --- 2) Party extraction (shipper/consignee/notify) ---
  const partyBlocks = text.match(
    /(SHIPPER|CONSIGNEE|NOTIFY\s*PARTY|EXPORTER|IMPORTER|BUYER|SELLER|DECLARANT)[\s:]+([\s\S]{10,300}?)(?=\n\s*(?:SHIPPER|CONSIGNEE|NOTIFY|EXPORTER|IMPORTER|BUYER|SELLER|DECLARANT|VESSEL|VOYAGE|BL|CONTAINER|HS|QTY|UNIT\s*PRICE|$))/gi,
  );
  if (partyBlocks) {
    // Words that are part of the column header, never a company name.
    const HEADER_WORDS = /^(?:[\s/|]*(?:exporter|importer|buyer|seller|party|notify|details|address)?[\s/|]*)$/i;
    for (const block of partyBlocks) {
      const roleMatch = block.match(/^(SHIPPER|CONSIGNEE|NOTIFY\s*PARTY|EXPORTER|IMPORTER|BUYER|SELLER|DECLARANT)/i);
      if (!roleMatch) continue;
      const role = roleMatch[1].toUpperCase().replace(/\s+/g, "");
      const content = block.slice(roleMatch[0].length).trim();
      const contentLines = content
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      // Skip header-continuation fragments such as "/ EXPORTER" or "DETAILS".
      const nameLine = contentLines.find((l) => l.length >= 3 && !HEADER_WORDS.test(l));
      const key = role.includes("SHIPP") || role.includes("EXPORT") || role.includes("SELL")
        ? "shipper"
        : role.includes("CONSIGN") || role.includes("BUYER") || role.includes("IMPORT")
        ? "consignee"
        : role.includes("NOTIFY") || role.includes("DECLARANT")
        ? "notify"
        : null;
      if (key && nameLine && !extracted[key]) {
        extracted[key] = nameLine;
        confidence[key] = 0.7;
        mapping.push({ source: key, target: key, confidence: 0.7, note: "party block heuristic" });
      }
    }
  }

  // --- 3) Line items (table rows) ---
  // Row shape: seq description [HS code] qty UNIT unitPrice [weight packages [amount]]
  const lines: ExtractedFields["lines"] = [];
  const LINE_RE =
    /^(\d{1,3})[\s.]+(.{3,80}?)\s+([\d,]+\.?\d*)\s+(PCS|CTNS|CARTONS|CTN|BOX|BOXES|SET|SETS|KG|KGS|MT|M3|UNIT|UNITS|PALLET|PALLETS|PKG|PKGS|ROLL|ROLLS|PAIR|PAIRS)\b\s*([\d,]+\.?\d*)((?:\s+[\d,]+\.?\d*)*)[.\s]*$/gim;
  let lineMatch: RegExpExecArray | null;
  while ((lineMatch = LINE_RE.exec(text)) !== null) {
    const [, , rawDescription, qty, unit, unitPrice, remainder] = lineMatch;
    // HS code, if present, sits inside the description column.
    let description = (rawDescription ?? "").trim();
    let hs = "";
    const hsInDesc = description.match(/\b(\d{2}\.?\d{2}\.?\d{2}\.?\d{2})\b/);
    if (hsInDesc) {
      hs = hsInDesc[1]!.replace(/\./g, "");
      description = description.replace(hsInDesc[0], "").replace(/\s{2,}/g, " ").trim();
    }
    // Remaining numeric columns: weight, packages (and possibly amount).
    const restNumbers = ((remainder ?? "").match(/[\d,]+\.?\d*/g) ?? []).map((n) => n.replace(/,/g, ""));
    lines.push({
      description,
      hs,
      qty: (qty ?? "").replace(/,/g, ""),
      unit: (unit ?? "").toUpperCase(),
      unitPrice: (unitPrice ?? "").replace(/,/g, ""),
      weight: restNumbers[0] ?? "",
      packages: restNumbers[1] ?? "",
      measurement: "",
    });
  }
  if (lines.length) {
    extracted.lines = lines;
    confidence.lines = 0.6;
    mapping.push({ source: "lines", target: "lines", confidence: 0.6, note: "table heuristic" });
  }

  // --- 4) HS codes (fallback: global scan when rows had none) ---
  if (lines.length && lines.every((l) => !l.hs)) {
    const hsMatches = [...text.matchAll(HS_PATTERN)];
    for (let i = 0; i < Math.min(hsMatches.length, lines.length); i++) {
      const hs = hsMatches[i]?.[1];
      if (hs) lines[i]!.hs = hs.replace(/\./g, "");
    }
  }

  // --- 5) Money fields (gross/net weight, packages, assessable, duty) ---
  for (const key of ["grossWeight", "netWeight", "packages", "assessable", "duty"] as Array<keyof ExtractedFields>) {
    const m = text.match(new RegExp(`${key.replace(/([A-Z])/g, " $1").trim()}[\\s:]+(${MONEY_PATTERN.source})`, "i"));
    if (m) {
      (extracted as Record<string, string>)[key] = m[1].replace(/,/g, "");
      confidence[key] = 0.8;
      mapping.push({ source: key, target: key, transform: "number", confidence: 0.8 });
    }
  }

  // --- 6) Defaults for known fields ---
  if (!extracted.currency) {
    extracted.currency = "USD";
    confidence.currency = 0.5;
  }
  if (!extracted.incoterm) {
    extracted.incoterm = "FOB";
    confidence.incoterm = 0.5;
  }

  // --- 7) Issue flagging ---
  const mandatory = MANDATORY[docType];
  for (const field of mandatory) {
    if (!extracted[field as keyof ExtractedFields] || (field === "lines" && (!extracted.lines || extracted.lines.length === 0))) {
      issues.push({
        kind: "missing",
        field,
        message: `Mandatory field "${field}" not found for ${docType}.`,
        severity: "error",
      });
    }
  }

  // HS code uncertainty on any line
  if (extracted.lines) {
    for (let i = 0; i < extracted.lines.length; i++) {
      const line = extracted.lines[i];
      if (!line) continue;
      const hs = line.hs ?? "";
      if (hs.length < 4) {
        issues.push({
          kind: "uncertain",
          field: `lines[${i}].hs`,
          message: `HS/PCT code missing or too short on line ${i + 1} — must be confirmed against product library or customs tariff.`,
          severity: "warning",
        });
      }
      const unitPrice = Number(line.unitPrice ?? 0);
      if (!line.unitPrice || unitPrice <= 0) {
        issues.push({
          kind: "uncertain",
          field: `lines[${i}].unitPrice`,
          message: `Unit price missing or zero on line ${i + 1} — will default to 0 in the draft; must be confirmed.`,
          severity: "warning",
        });
      }
    }
  }

  // Conflicting weight (manual vs calculated)
  if (extracted.grossWeight && extracted.lines) {
    const calcWeight = extracted.lines.reduce((sum, l) => sum + Number(l.weight || 0), 0);
    const manual = Number(extracted.grossWeight);
    if (calcWeight > 0 && Math.abs(calcWeight - manual) > 0.5) {
      issues.push({
        kind: "conflicting",
        field: "grossWeight",
        message: `Manual gross weight (${manual} kg) differs from line total (${calcWeight} kg).`,
        severity: "warning",
      });
    }
  }

  // --- 8) Overall confidence ---
  const confVals = Object.values(confidence);
  const overallConfidence = confVals.length ? confVals.reduce((a, b) => a + b, 0) / confVals.length : 0;

  return {
    docType,
    extracted,
    mapping,
    confidence,
    issues,
    overallConfidence,
  };
}

/**
 * Choose the best doc type for a text when the user didn't specify one.
 * Scoring based on keyword presence.
 */
export function guessDocType(text: string): WorkspaceDocType {
  const scores: Record<WorkspaceDocType, number> = {
    commercial: 0,
    proforma: 0,
    packing: 0,
    bl: 0,
    gd: 0,
    do: 0,
    booking: 0,
    origin: 0,
  };
  const lower = text.toLowerCase();
  const add = (type: WorkspaceDocType, keywords: string[], weight = 1) => {
    for (const k of keywords) if (lower.includes(k)) scores[type] += weight;
  };
  add("commercial", ["commercial invoice", "final invoice", "shipper", "consignee", "hs code", "unit price"]);
  add("proforma", ["proforma", "quotation", "pre-shipment"]);
  add("packing", ["packing list", "measurement", "cbm", "gross kg", "packages"]);
  add("bl", ["bill of lading", "b/l", "bl number", "originals", "freight prepaid", "place of issue"]);
  add("gd", ["goods declaration", "form e", "form i", "collectorate", "customs station", "ntn", "strn"]);
  add("do", ["delivery order", "do number", "release", "terminal"]);
  add("booking", ["booking", "shipping instructions", "vessel", "pol", "pod", "etd", "eta"]);
  add("origin", ["certificate of origin", "origin criterion", "chamber", "wholly obtained"]);
  let best: WorkspaceDocType = "commercial";
  let maxScore = -1;
  for (const [t, s] of Object.entries(scores)) {
    if (s > maxScore) { maxScore = s; best = t as WorkspaceDocType; }
  }
  return best;
}
