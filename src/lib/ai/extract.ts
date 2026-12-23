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
  // Allow dashes, slashes, spaces between digit groups (e.g., CI-2026-001, PI-2026/001)
  // Also handle OCR errors: C0 (zero) instead of CO
  { key: "documentNumber", regex: /\b(CI|PI|PL|BL|GD|DO|SI|BK|BKG|CO|C0)[-\s]?\d{3,}(?:[-\/\s]\d{3,})*\b/i, group: 0 },
  // Label-based document number (e.g. "Booking No: SHP-2026-000567")
  { key: "documentNumber", regex: /\b(?:DOCUMENT|INVOICE|BOOKING|PROFORMA|PACKING\s+LIST|BILL\s+OF\s+LADING|B\/L|DELIVERY\s+ORDER|CERTIFICATE)\s*(?:NO\.?|NUMBER|REF(?:ERENCE)?)\s*[:,\-|]\s*([A-Z0-9][A-Z0-9\-\/]{3,})\b/i, group: 1 },
  { key: "date", regex: /\b(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{4}[\-\/]\d{1,2}[\-\/]\d{1,2})\b/, group: 0 },
  { key: "currency", regex: /\b(USD|PKR|EUR|GBP|AED|SAR|CNY|JPY|CAD|AUD|SGD|TRY|CHF|INR)\b/i, group: 0 },
  { key: "vessel", regex: /\b(m\/v|mv|m\.v\.)[ \t]+([A-Z][A-Za-z0-9\-]*(?:[ \t]+[A-Z][A-Za-z0-9\-]*){0,2})/i, group: 2 },
  // Label-based vessel ("Vessel: MV Ocean Star", "Vessel Name: Ocean Star")
  { key: "vessel", regex: /\bVESSEL(?:\s*NAME)?\s*[:,\-|]\s*(?:(?:m\/v|mv|m\.v\.)\s+)?([A-Za-z][A-Za-z0-9\-]*(?:[ \t]+[A-Za-z][A-Za-z0-9\-]*){0,3})(?=\r?\n|$)/i, group: 1 },
  // Voyage / port fields (needed for BL, booking)
  { key: "voyage", regex: /\bVOYAGE(?:\s*(?:NO\.?|NUMBER))?\s*[:,\-|]\s*([A-Z0-9][A-Z0-9\-\/]{1,20})/i, group: 1 },
  { key: "pol", regex: /\b(?:PORT\s+OF\s+LOADING|PLACE\s+OF\s+(?:LOADING|RECEIPT)|POL)\s*[:,\-|]\s*([^\n\r]{2,60})/i, group: 1 },
  { key: "pod", regex: /\b(?:PORT\s+OF\s+DISCHARGE|PLACE\s+OF\s+DELIVERY|POD)\s*[:,\-|]\s*([^\n\r]{2,60})/i, group: 1 },
  { key: "shippingLine", regex: /\bSHIPPING\s+LINE\s*[:,\-|]\s*([^\n\r]{2,60})/i, group: 1 },
  { key: "etd", regex: /\bETD\s*[:,\-|]\s*(\d{4}[-\/]\d{1,2}[-\/]\d{1,2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i, group: 1 },
  { key: "eta", regex: /\bETA\s*[:,\-|]\s*(\d{4}[-\/]\d{1,2}[-\/]\d{1,2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i, group: 1 },
  // Goods declaration reference (Form E / Form I) and Delivery Order number
  { key: "gdRef", regex: /\b(?:GD|GOODS\s+DECLARATION)\s*(?:REF(?:ERENCE)?|NO\.?|NUMBER)?\s*[:,\-|]\s*([A-Z0-9][A-Z0-9\-\/]{2,})\b/i, group: 1 },
  { key: "doNumber", regex: /\b(?:D\/O|DO|DELIVERY\s+ORDER)\s*(?:NO\.?|NUMBER|REF(?:ERENCE)?)?\s*[:,\-|]\s*([A-Z0-9][A-Z0-9\-\/]{2,})\b/i, group: 1 },
  { key: "blNo", regex: /\b(?:B\/L|BL|BILL\s+OF\s+LADING)\s*(?:NO\.?|NUMBER)?\s*[:,\-|]\s*([A-Z0-9][A-Z0-9\-\/]{3,})\b/i, group: 1 },
  { key: "container", regex: /\b([A-Z]{4}\d{7})\b/, group: 1 },
  { key: "incoterm", regex: /\b(FOB|CFR|CIF|EXW|FCA|CPT|CIP|DAP|DPU|DDP)\b/i, group: 1 },
  { key: "containerType", regex: /\b(20GP|40GP|40HC|20RF|40RF|LCL)\b/i, group: 1 },
  { key: "freightTerms", regex: /\b(prepaid|collect|as\s*arranged)\b/i, group: 1 },
  { key: "originals", regex: /\b([1234]\s*(?:original|orig))\b/i, group: 1 },
  { key: "gdKind", regex: /\b(export|import)\s*(?:gd|goods\s*declaration|declaration)\b/i, group: 1 },
  { key: "originCriterion", regex: /\b([WPX])\s*[-\u2013]\s*(wholly|processed|mixed)/i, group: 1 },
  // Certificate of Origin - certificate number (often same as documentNumber but can be separate)
  // Must match "Certificate No:", "Cert No:", "Certificate Number:", etc. followed by alphanumeric code
  // Not just standalone "CO" to avoid matching "Company"
  { key: "certificateNo", regex: /\b(?:CERTIFICATE|CERT)\s+(?:NO|NUMBER)\s*[:,\-|]?\s*([A-Z0-9\-\/]{4,})\b/i, group: 1 },
  // Additional labelled fields used across workspace documents
  { key: "terminal", regex: /\bTERMINAL\s*[:,\-|]\s*([^\n\r]{2,60})/i, group: 1 },
  { key: "validUntil", regex: /\bVALID\s+(?:UNTIL|TILL|TO)\s*[:,\-|]\s*(\d{4}[-\/]\d{1,2}[-\/]\d{1,2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i, group: 1 },
  { key: "collectorate", regex: /\b(?:COLLECTORATE|CUSTOMS\s+STATION)\s*[:,\-|]\s*([^\n\r]{2,60})/i, group: 1 },
  { key: "countryOfExport", regex: /\bCOUNTRY\s+OF\s+EXPORT(?:ATION)?\s*[:,\-|]\s*([^\n\r]{2,50})/i, group: 1 },
  { key: "countryOfDestination", regex: /\bCOUNTRY\s+OF\s+DESTINATION\s*[:,\-|]\s*([^\n\r]{2,50})/i, group: 1 },
  { key: "placeOfIssue", regex: /\bPLACE\s+OF\s+ISSUE\s*[:,\-|]\s*([^\n\r]{2,60})/i, group: 1 },
  { key: "ntn", regex: /\bNTN\s*[:,\-|]\s*([0-9A-Z\-]{5,20})/i, group: 1 },
  { key: "strn", regex: /\bSTRN\s*[:,\-|]\s*([0-9A-Z\-]{5,20})/i, group: 1 },
  { key: "paymentTerms", regex: /\bPAYMENT\s+TERMS?\s*[:,\-|]\s*([^\n\r]{2,60})/i, group: 1 },
  { key: "assessable", regex: /\bASSESSABLE\s*(?:VALUE|AMOUNT)?\s*[:,\-|]\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\b/i, group: 1 },
];

const MONEY_PATTERN = /\b(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+\.\d{2})\b/;

/**
 * Main deterministic extractor. Runs purely on text (no LLM).
 * The optional LLM path is a separate post-processor in routes that refines
 * low-confidence fields — the core is always this deterministic pass.
 */
export function extractFromText(text: string, docType: WorkspaceDocType): ExtractionResult {
  const extracted: ExtractedFields = {};
  // Keep separators within names and thousands. Normalize simple tabular item rows for matching only.
  text = text.split(/\r?\n/).map(row => {
    if (/^\d{1,3}\s*[,|]/.test(row) && !row.includes('"'))
      return row.split(row.includes("|") ? "|" : ",").map(s => s.trim()).join(" ");
    return row.replace(/^([A-Za-z][A-Za-z .\/]{1,32})\s*[,|]\s*/, "$1: ");
  }).join("\n");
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

  // Prefer the full, explicitly labelled reference over a substring of a document ID.
  for (const [field, label] of [
    ["gdRef", /^(?:GD|GOODS DECLARATION)\s*(?:REF(?:ERENCE)?|NUMBER|NO\.?)?\s*[:|,]\s*([A-Z0-9][A-Z0-9/-]{2,})/im],
    ["doNumber", /^(?:D\/?O|DELIVERY ORDER)\s*(?:REF(?:ERENCE)?|NUMBER|NO\.?)?\s*[:|,]\s*([A-Z0-9][A-Z0-9/-]{2,})/im],
    ["blNo", /^(?:B\/?L|BILL OF LADING)\s*(?:REF(?:ERENCE)?|NUMBER|NO\.?)?\s*[:|,]\s*([A-Z0-9][A-Z0-9/-]{2,})/im],
  ] as const) {
    const explicit = label.exec(text)?.[1];
    if (explicit) {
      extracted[field] = explicit;
      confidence[field] = 0.9;
      if (!mapping.some(m => m.source === field)) mapping.push({source:field,target:field,confidence:0.9});
    } else if (extracted.documentNumber && /^(GD|DO|BL)-/i.test(extracted.documentNumber)
        && extracted[field] === extracted.documentNumber.slice(3)) {
      extracted[field] = extracted.documentNumber;
    }
  }

  // Only tolerate one inserted letter in a standalone party label followed by a colon.
  // Never edit the party name. Surface the correction for human review.
  text = text.replace(/^([a-z]{8,10})(?= *:)/gim, label => {
    const key = label.toLowerCase();
    for (const field of ["shipper","consignee"]) {
      if (key.length !== field.length + 1) continue;
      for (let i=0; i<key.length; i++) {
        if (key.slice(0,i) + key.slice(i+1) === field) {
          issues.push({kind:"uncertain",field,severity:"warning",message:"Check the "+field+" name. The source label may contain an extra letter."});
          return field;
        }
      }
    }
    return label;
  });

  // --- 2) Party extraction (shipper/consignee/notify) ---
  // Find all role keywords and their positions, then extract content between them
  const roleRegex = /\b(SHIPPER|CONSIGNEE|NOTIFY\s*PARTY|EXPORTER|IMPORTER|BUYER|SELLER|DECLARANT)\b/gi;
  const roles: Array<{ role: string; index: number }> = [];
  let roleMatch: RegExpExecArray | null;
  while ((roleMatch = roleRegex.exec(text)) !== null) {
    roles.push({ role: roleMatch[1].toUpperCase().replace(/\s+/g, ""), index: roleMatch.index });
  }
  // For each role, extract content until next role or end of text
  const HEADER_WORDS = /^(?:[\s/|,;:]*(?:exporter|importer|buyer|seller|party|notify|details|address)?[\s/|,;:]*)$/i;
  for (let i = 0; i < roles.length; i++) {
    const { role, index } = roles[i];
    const start = index + role.length;
    const end = i + 1 < roles.length ? roles[i + 1].index : text.length;
    // Find the separator after the role. Supports plain text (newline / colon),
    // CSV (comma) and spreadsheet cell separators (pipe).
    const afterRole = text.slice(start, start + 50);
    const colonMatch = afterRole.match(/^[\s:,|;]+/);
    const contentStart = start + (colonMatch?.[0].length ?? 0);
    const content = text.slice(contentStart, end).trim();
    const contentLines = content.split("\n").map((l) => l.trim()).filter(Boolean);
    const rawNameLine = contentLines.find((l) => l.length >= 3 && !HEADER_WORDS.test(l));
    const nameLine = rawNameLine?.replace(/^[\s"',|;]+|[\s"',|;]+$/g, "");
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

  // Do not assign unrelated eight-digit numbers to products.
  // --- 5) Money fields (gross/net weight, packages, assessable, duty) ---
  for (const key of ["grossWeight", "netWeight", "packages", "assessable", "duty"] as Array<keyof ExtractedFields>) {
    const m = text.match(new RegExp(`${key.replace(/([A-Z])/g, " $1").trim()}[\\s:]+(${MONEY_PATTERN.source})`, "i"));
    if (m) {
      (extracted as Record<string, string>)[key] = m[1].replace(/,/g, "");
      confidence[key] = 0.8;
      mapping.push({ source: key, target: key, transform: "number", confidence: 0.8 });
    }
  }

  // Preserve the source text. Accept only unambiguous recognized currency codes.
  const currencyPattern = PATTERNS.find(p => p.key === "currency")!.regex;
  const codes = new Set([...text.matchAll(new RegExp(currencyPattern.source, "gi"))].map(m => m[0].toUpperCase()));
  if (codes.size === 1 && extracted.currency) {
    extracted.currency = extracted.currency.toUpperCase();
  } else if (codes.size > 1) {
    delete extracted.currency;
    delete confidence.currency;
    const index = mapping.findIndex(m => m.source === "currency");
    if (index >= 0) mapping.splice(index, 1);
    issues.push({ kind:"conflicting", field:"currency", severity:"error",
      message:"Multiple currency codes found. Confirm the correct currency manually." });
  }
  if (extracted.gdKind) extracted.gdKind = extracted.gdKind.toLowerCase() as "export" | "import";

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
  const headings: [WorkspaceDocType, string][] = [
    ["commercial","commercial invoice"], ["proforma","proforma invoice"],
    ["bl","bill of lading"], ["packing","packing list"], ["origin","certificate of origin"],
    ["do","delivery order"], ["gd","goods declaration"], ["booking","booking confirmation"]
  ];
  const first = lower.split(/\r?\n/).find(l => l.trim() && !l.startsWith("# sheet:"))?.trim() ?? "";
  for (const [type, heading] of headings) {
    if (first.replace(/^(export|import) /, "").startsWith(heading)) return type;
  }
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
