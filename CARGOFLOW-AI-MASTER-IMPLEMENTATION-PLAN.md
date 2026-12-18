# CARGOFLOW AI MASTER IMPLEMENTATION PLAN

Branch: `ai-master-upgrade` (from `71303a8`, which contains stable release `prod-2026-12-19` / commit `a0d42ef…` / deploy `6b259cb5685d3976693a9280`).

**Production is untouched.** All development, testing and deployment happens on this branch against staging (`4b8e036d-0be9-4f9e-8fa9-284a59c93f23` / Supabase `nbimswrapaapstgawkrs`) with synthetic data only.

---

## 1. Architecture overview

```
Browser (Next.js pages + workspace app)
   │  authenticated session (Supabase SSR cookies), feature-flag gated
   ▼
/api/ai/* route handlers  ──►  src/lib/ai/*  (server-only AI service layer)
   │                              │
   │                              ├─ orchestrator.ts   agent routing + tool allowlist
   │                              ├─ tools.ts          schema-validated tool registry
   │                              ├─ provider.ts       provider-independent LLM layer (optional)
   │                              ├─ ocr.ts            tesseract.js (images) / pdf-parse (PDFs)
   │                              ├─ extract.ts        deterministic field extraction (no AI math)
   │                              ├─ flags.ts          DB feature flags + entitlements
   │                              └─ usage.ts          per-workspace usage limits/costs
   ▼
Existing authoritative layer (UNCHANGED):
   create_invoice_with_lines · record_invoice_payment · verify_invoice_payment
   · create_invoice_receipt · /api/workspace · /api/parties · /api/products
```

- **Agents never execute unrestricted SQL, shell, code, or payments.** Every agent action is a
  schema-validated entry from `src/lib/ai/tools.ts` (explicit allowlist), executed through existing
  validated business functions.
- **Financial math is never AI-generated.** All totals/payments/balances come from the existing
  Postgres `numeric` RPC pipeline (0009/0010). The AI layer only proposes field values; finalization
  is blocked when any calculated value disagrees with the authoritative calculation.
- **Uploaded documents / extracted text are untrusted data.** They are never interpreted as
  instructions; prompts wrap them as quoted data, and no uploaded content reaches any executor.

## 2. The three agents

### Agent 1 — Document Agent (Picture/PDF → CargoFlow document)
- Upload (multi-file, drag & drop): images (OCR via tesseract.js), PDFs (digital text via pdf-parse;
  scanned pages via per-page OCR), XLSX/CSV (via exceljs — fixes the dead "Import Excel" button).
- Deterministic extraction pipeline (dates, amounts/currencies, HS/PCT codes, parties, tables,
  quantities, addresses) + optional LLM provider (off unless credentials configured).
- Field mapping into the real tool schema of every existing tool (capability matrix in §4 of the
  pass/fail report); matched parties/products via `/api/parties/find-similar`, `/api/products/find-similar`.
- Draft (`ai_document_drafts`) with side-by-side source preview, confidence + issue flags
  (missing / uncertain / conflicting / invalid). Never fabricates HS codes, rates, bank data or prices.
- Approval → conversion through the **existing** creation paths only. PDF/Excel via existing exporters.

### Agent 2 — POS / Store Agent
- `/account/business/pos`: barcode-scanner keyboard wedge + manual search + camera capture (where
  browser-permitted), rapid multi-scan, quantity handling, discounts, tax, all 7 existing payment
  methods, partial payments, outstanding balances.
- Checkout **reuses** `create_invoice_with_lines` (non-draft) → `record_invoice_payment`
  (cash auto-verify / others pending) → `create_invoice_receipt` — one code path, existing
  idempotency keys, duplicate protection, overpayment prevention.
- New transactional inventory ledger (`inventory_movements`, migration 0011): per-line stock
  movements derived **from committed invoice lines** (never client numbers), idempotent per
  (invoice, line), with `apply_invoice_inventory_movements`, `adjust_inventory_stock` and
  `rebuild_inventory_from_invoices` RPCs.
- Every finalized transaction is immediately visible to the Audit Agent (same committed records).

### Agent 3 — Financial Audit Agent
- Deterministic, party-wise ledgers via `get_party_ledger(p_customer_id, from, to)` (SQL RPC over
  committed invoices/payments/receipts — no AI involvement in the numbers).
- Daily sales/payment audit via `generate_daily_audit_report(date)` with duplicate prevention
  (`daily_audit_reports`, unique per user+date) and failure visibility. No dependence on a
  continuously-running AI model.
- Reconciliation: identifies unmatched/pending payments, ledger imbalance vs `outstanding_balance`.
- PDF/Excel exports reusing existing `invoice-pdf` / `invoice-excel` builders; local-device saving
  via File System Access API where the browser actually grants it, normal download fallback
  (never claims success without permission).

## 3. Shared orchestration & security
- Unified assistant at `/account/ai` routes natural-language commands to an agent by intent
  classification (deterministic keyword/scoring router; LLM only if provider configured).
- All conversation/task history in `ai_conversations` / `ai_messages` / `ai_tasks` (RLS owner-scoped).
- Feature flags in `ai_feature_flags` (default **disabled** for every user; enabled per-user on
  staging only). All `/api/ai/*` and `/account/ai` routes refuse when disabled.
- Usage limits per workspace per day (uploads, OCR pages, LLM tokens if enabled) recorded in
  `ai_usage_events`; enforced server-side before work starts.
- Private storage bucket `ai-uploads` with server-side (service-role) uploads only, path
  `{user_id}/...`, download exclusively through an ownership-checking API route.

## 4. Database (migration 0011, after 0010)
New tables: `ai_feature_flags`, `ai_conversations`, `ai_messages`, `ai_uploads`, `ai_tasks`,
`ai_document_drafts`, `ai_usage_events`, `inventory_movements`, `daily_audit_reports`,
`audit_report_preferences`, `ai_custom_templates`.
New RPCs: `apply_invoice_inventory_movements`, `adjust_inventory_stock`,
`rebuild_inventory_from_invoices`, `inventory_balance`, `get_party_ledger`,
`generate_daily_audit_report`, `mark_audit_report_exported`.
All: RLS owner-scoped policies on the 0004/0005 pattern, grants to `authenticated`/`service_role`,
`require_business_write_access()` on financial writes, idempotency + audit. Rehearsed locally on
PostgreSQL 17 (`cargoflow_rehearsal`) before staging.

## 5. Test strategy
- Vitest: extraction, mapping, allowlist, usage limits, router, POS cart math mirrors
  (`invoice_line_math` semantics), ledger reconciliation (synthetic Naveed/Farhad datasets).
- Local DB: migration application + RPC behaviour (idempotency, negative-delta, duplicate reports).
- Regression: existing vitest suites + `next build` + artifact secret scan + workspace export
  harness (`scripts/run-verify.mjs`) still green.
- BLOCKED items reported honestly (no paid AI provider credentials → LLM-backed paths are tested
  deterministically with the provider contract; real-provider tests remain BLOCKED).

## 6. Deployment
Staging only, after: local rehearsal green, typecheck/tests green, build + scan green, rollback
deploy ID captured. Production deploy ID `6b259cb5685d3976693a9280` remains published and untouched.
