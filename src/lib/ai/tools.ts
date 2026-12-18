import "server-only";

/**
 * Explicit AI tool allowlist.
 *
 * Every agent action is an entry from this registry. There is NO generic
 * execution path: an action not listed here does not exist for the AI layer.
 * Each tool declares the agent that owns it and the side effects it may have.
 * Tools that create/modify financial records ALWAYS route through the existing
 * validated RPCs (never direct table writes, never AI-computed totals).
 */

export type AgentId = "document" | "pos" | "audit";

export interface AiTool {
  id: string;
  agent: AgentId;
  description: string;
  /** true when the tool only reads committed records */
  readOnly: boolean;
}

export const AI_TOOLS: AiTool[] = [
  // ---- Document Agent -------------------------------------------------------
  { id: "document.parse_upload", agent: "document", readOnly: true, description: "Extract text/fields from an uploaded image, PDF, XLSX or CSV into a structured draft." },
  { id: "document.save_draft", agent: "document", readOnly: false, description: "Persist an extraction draft for review (no side effects outside ai_document_drafts)." },
  { id: "document.find_similar_party", agent: "document", readOnly: true, description: "Find existing parties similar to an extracted name (workspace /api/parties/find-similar)." },
  { id: "document.find_similar_product", agent: "document", readOnly: true, description: "Find existing products similar to an extracted item (workspace /api/products/find-similar)." },
  { id: "document.map_to_tool", agent: "document", readOnly: true, description: "Map an extraction onto an existing CargoFlow workspace tool schema (8 doc types)." },
  { id: "document.save_template", agent: "document", readOnly: false, description: "Save a user-approved field mapping as a custom template." },

  // ---- POS Agent ------------------------------------------------------------
  { id: "pos.lookup_product", agent: "pos", readOnly: true, description: "Look up a product by barcode/SKU/name in business_products." },
  { id: "pos.build_cart", agent: "pos", readOnly: true, description: "Build a cart preview with authoritative line math (no AI arithmetic)." },
  { id: "pos.create_invoice", agent: "pos", readOnly: false, description: "Create an invoice via the existing create_invoice_with_lines RPC (draft or final)." },
  { id: "pos.record_payment", agent: "pos", readOnly: false, description: "Record a payment via the existing record_invoice_payment RPC (idempotency key required)." },
  { id: "pos.create_receipt", agent: "pos", readOnly: false, description: "Create the immutable receipt via the existing create_invoice_receipt RPC." },
  { id: "pos.apply_inventory", agent: "pos", readOnly: false, description: "Apply stock-out movements via apply_invoice_inventory_movements RPC." },
  { id: "pos.adjust_stock", agent: "pos", readOnly: false, description: "Manual stock adjustment via adjust_inventory_stock RPC (idempotency key required)." },
  { id: "pos.inventory_balance", agent: "pos", readOnly: true, description: "Read current stock balance via inventory_balance RPC." },

  // ---- Audit Agent ----------------------------------------------------------
  { id: "audit.party_ledger", agent: "audit", readOnly: true, description: "Party-wise ledger via get_party_ledger RPC (committed records only)." },
  { id: "audit.daily_report", agent: "audit", readOnly: false, description: "Generate the deterministic daily audit report via generate_daily_audit_report RPC." },
  { id: "audit.list_reports", agent: "audit", readOnly: true, description: "List previously generated daily audit reports." },
  { id: "audit.export_pdf", agent: "audit", readOnly: true, description: "Render a report/invoice/receipt to PDF with the existing pdf builders." },
  { id: "audit.export_excel", agent: "audit", readOnly: true, description: "Render a report/ledger to Excel with the existing exceljs builders." },
  { id: "audit.flag_discrepancies", agent: "audit", readOnly: true, description: "Summarize reconciliation discrepancies from committed records." },
];

export function toolsForAgent(agent: AgentId): AiTool[] {
  return AI_TOOLS.filter((t) => t.agent === agent);
}

export function isAllowedTool(agent: AgentId, toolId: string): boolean {
  return AI_TOOLS.some((t) => t.agent === agent && t.id === toolId);
}

/** Capability probe used by the orchestrator before routing. */
export function flagsAvailable(agent: AgentId): boolean {
  return toolsForAgent(agent).length > 0;
}

/**
 * Prohibited operations — documented for the security review. These are not
 * tools and have no implementation anywhere in the AI layer:
 *  - direct SQL / arbitrary queries against any table
 *  - sending email, HTTP requests to third parties, or webhook calls
 *  - customs submission (GD/Form-I/E filing) — human confirmation required, and
 *    even then only through the existing workspace export tools
 *  - card / crypto charge initiation — payments are only RECORDED after they
 *    happened in the real world, via the existing payment RPCs
 *  - deleting invoices, payments, receipts, or audit records
 *  - editing verified payments or finalized invoices outside the existing
 *    guarded RPC paths (which block these independently)
 */
export const PROHIBITED_OPERATIONS: string[] = [
  "direct_sql",
  "external_http",
  "email_sending",
  "customs_submission",
  "card_or_crypto_charge",
  "record_deletion",
  "verified_payment_edit",
];
