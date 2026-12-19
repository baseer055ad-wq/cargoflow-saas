"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import { PosTab } from "./tabs/PosTab";
import { AuditTab } from "./tabs/AuditTab";

/**
 * AI Assistant hub — three agents behind per-workspace feature flags:
 *   Document Agent (upload → OCR → draft), POS Agent, Audit Agent.
 * All agent actions run through /api/ai/* which calls existing validated RPCs.
 */

type Flags = {
  aiEnabled: boolean;
  documentAgent: boolean;
  posAgent: boolean;
  auditAgent: boolean;
  maxUploadsPerDay: number;
  maxOcrPagesPerDay: number;
  maxLlmTokensPerDay: number;
};

type Tab = "assistant" | "documents" | "pos" | "audit";

interface Profile {
  full_name: string | null;
  company_name: string | null;
  email: string;
  role: "customer" | "admin" | "owner";
}

function AiAssistantPageInner() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [flags, setFlags] = useState<Flags | null>(null);
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [tab, setTab] = useState<Tab>("assistant");

  useEffect(() => {
    async function load() {
      const supabase = (await import("@/lib/supabase/client")).createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        window.location.href = "/login";
        return;
      }
      const { data: profileData } = await supabase
        .from("profiles")
        .select("full_name, company_name, email, role")
        .eq("id", user.id)
        .maybeSingle();
      setProfile((profileData as Profile) ?? { full_name: null, company_name: null, email: user.email ?? "", role: "customer" });
      const { data: sub } = await supabase
        .from("subscriptions")
        .select("plan, status, expires_at")
        .eq("user_id", user.id)
        .in("status", ["active", "trialing", "past_due"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      setSubscription(sub as never);

      try {
        const res = await fetch("/api/ai/chat", { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          setFlags(json.flags ?? null);
          setProviderConfigured(Boolean(json.providerConfigured));
        }
      } catch {
        // flags stay null → disabled view
      }
      setLoading(false);
    }
    load();
  }, []);

  if (loading) {
    return (
      <DashboardShell profile={{ full_name: "", company_name: "", email: "", role: "customer" }} title="AI Assistant" subtitle="Loading...">
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  if (!flags?.aiEnabled) {
    return (
      <DashboardShell
        profile={profile!}
        subscription={subscription}
        title="AI Assistant"
        subtitle="Document, POS and Audit agents"
      >
        <div className="alert alert-warning" role="status">
          <strong>AI features are not enabled for this workspace.</strong>
          <p>
            All three agents (Document, POS, Audit) are off by default. They are enabled
            per workspace from the server-side feature flags — ask the workspace owner to
            request activation. No AI capability runs unless its flag is on.
          </p>
        </div>
      </DashboardShell>
    );
  }

  const tabBtn = (id: Tab, label: string, enabled: boolean) => (
    <button
      key={id}
      className={tab === id ? "active" : ""}
      onClick={() => setTab(id)}
      disabled={!enabled}
      title={enabled ? undefined : "This agent is not enabled for your workspace"}
    >
      {label}{!enabled ? " (off)" : ""}
    </button>
  );

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="AI Assistant"
      subtitle="Three agents: documents, point of sale, financial audit"
      actions={providerConfigured ? undefined : (
        <span className="badge" title="No LLM provider configured — deterministic mode">Deterministic mode</span>
      )}
    >
      <div className="tabs" role="tablist">
        {tabBtn("assistant", "💬 Assistant", true)}
        {tabBtn("documents", "📄 Document Agent", flags.documentAgent)}
        {tabBtn("pos", "🛒 POS Agent", flags.posAgent)}
        {tabBtn("audit", "📊 Audit Agent", flags.auditAgent)}
      </div>

      {tab === "assistant" && <AssistantTab />}
      {tab === "documents" && flags.documentAgent && <DocumentsTab />}
      {tab === "pos" && flags.posAgent && <PosTab />}
      {tab === "audit" && flags.auditAgent && <AuditTab />}
    </DashboardShell>
  );
}

/* ---------------- Assistant tab ---------------- */

interface ChatMsg { role: "user" | "assistant"; text: string; agent?: string; confidence?: number }

function AssistantTab() {
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: "assistant",
      text:
        "Hello! I'm the CargoFlow assistant. I can:\n" +
        "• Extract documents (invoice PDFs, photos, packing lists, B/L, GD, DO, bookings, origin certificates) — Document Agent\n" +
        "• Run point-of-sale: look up products, build a cart, record payments, print receipts — POS Agent\n" +
        "• Generate daily audit reports and party ledgers with exact DB figures — Audit Agent\n\n" +
        "Ask me something, or open the tabs above.",
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setMessages((m) => [...m, { role: "user", text }]);
    setBusy(true);
    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const json = await res.json();
      setMessages((m) => [
        ...m,
        res.ok
          ? { role: "assistant", text: json.reply ?? "…", agent: json.agent, confidence: json.confidence }
          : { role: "assistant", text: json.message || json.error || "Something went wrong." },
      ]);
    } catch {
      setMessages((m) => [...m, { role: "assistant", text: "Network error — please try again." }]);
    } finally {
      setBusy(false);
      requestAnimationFrame(() => listRef.current?.scrollTo({ top: 999999, behavior: "smooth" }));
    }
  }, [input, busy]);

  return (
    <div className="dash-card">
      <div className="card-header"><strong>Unified assistant</strong></div>
      <div className="card-body">
        <div ref={listRef} style={{ maxHeight: 420, overflowY: "auto", display: "flex", flexDirection: "column", gap: 12, marginBottom: 16 }}>
          {messages.map((m, i) => (
            <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "80%" }}>
              <div className={m.role === "user" ? "badge" : "alert"} style={{ whiteSpace: "pre-wrap", margin: 0, textAlign: "left" }}>
                {m.text}
              </div>
              {m.agent && (
                <small className="text-muted">
                  {m.agent}-agent · routed deterministically (confidence {Math.round((m.confidence ?? 0) * 100)}%)
                </small>
              )}
            </div>
          ))}
          {busy && <div className="text-muted">Thinking…</div>}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            className="filter-input"
            style={{ flex: 1 }}
            placeholder='Try: "new sale to Naveed" or "daily audit report"'
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            disabled={busy}
          />
          <button className="btn btn-primary" onClick={send} disabled={busy || !input.trim()}>Send</button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Documents tab ---------------- */
/* POS and Audit tabs live in ./tabs/PosTab.tsx and ./tabs/AuditTab.tsx */

const DOC_TYPES = [
  { id: "commercial", label: "Commercial Invoice" },
  { id: "proforma", label: "Proforma Invoice" },
  { id: "packing", label: "Packing List" },
  { id: "bl", label: "Bill of Lading" },
  { id: "gd", label: "Goods Declaration (Form E/I)" },
  { id: "do", label: "Delivery Order" },
  { id: "booking", label: "Booking / Shipping Instructions" },
  { id: "origin", label: "Certificate of Origin" },
];

interface DraftIssue { kind: string; field: string; message: string; severity: string }
interface Draft {
  id: string;
  tool: string;
  extracted: Record<string, unknown>;
  issues: DraftIssue[];
  overallConfidence: number;
  sourceFiles?: Array<{ id: string; fileName: string }>;
}

function DocumentsTab() {
  const [docType, setDocType] = useState("commercial");
  const [files, setFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);

  const loadDrafts = useCallback(async () => {
    const res = await fetch("/api/ai/upload", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setDrafts((json.drafts ?? []).slice(0, 10));
    }
  }, []);
  useEffect(() => { loadDrafts(); }, [loadDrafts]);

  async function upload() {
    if (!files.length || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      for (const f of files) form.append("files", f);
      form.append("docType", docType);
      const res = await fetch("/api/ai/upload", { method: "POST", body: form });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Upload failed");
      } else {
        setDraft(json.draft);
        setFiles([]);
        loadDrafts();
      }
    } catch {
      setError("Network error during upload");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="dash-card">
        <div className="card-header"><strong>Extract a document</strong></div>
        <div className="card-body">
          <div className="form-grid" style={{ marginBottom: 12 }}>
            <div className="form-field">
              <label htmlFor="ai-doc-type">Document type</label>
              <select id="ai-doc-type" className="filter-input" value={docType} onChange={(e) => setDocType(e.target.value)}>
                {DOC_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </div>
          </div>
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              setFiles(Array.from(e.dataTransfer.files));
            }}
            className={dragOver ? "alert" : ""}
            style={{
              border: "2px dashed var(--border, #ccc)", borderRadius: 10, padding: 24,
              textAlign: "center", cursor: "pointer", background: dragOver ? "var(--bg-hover, #f5f5f5)" : "transparent",
            }}
            onClick={() => document.getElementById("ai-file-input")?.click()}
          >
            <p style={{ margin: 0 }}>
              {files.length
                ? `${files.length} file(s) selected: ${files.map((f) => f.name).join(", ")}`
                : "Drag & drop a PDF, photo, XLSX or CSV here — or click to choose"}
            </p>
            <small className="text-muted">Max 15 MB per file. Files stay on your workspace server; nothing is sent to third parties.</small>
          </div>
          <input
            id="ai-file-input" type="file" multiple hidden
            accept="image/*,.pdf,.xlsx,.xls,.csv"
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button className="btn btn-primary" onClick={upload} disabled={busy || !files.length}>
              {busy ? "Extracting…" : "Extract document"}
            </button>
          </div>
          {error && <div className="alert alert-warning" style={{ marginTop: 12 }}>{error}</div>}
        </div>
      </div>

      {draft && <DraftPreview draft={draft} onApproved={loadDrafts} />}

      <div className="dash-card">
        <div className="card-header"><strong>Recent drafts</strong></div>
        <div className="card-body">
          {drafts.length === 0 ? (
            <p className="text-muted">No drafts yet.</p>
          ) : (
            <div className="table-responsive">
              <table className="dash-table">
                <thead><tr><th>Tool</th><th>Status</th><th>Created</th><th></th></tr></thead>
                <tbody>
                  {drafts.map((d) => (
                    <tr key={d.id}>
                      <td>{d.tool}</td>
                      <td><span className="badge">{String((d as unknown as { status?: string }).status ?? "draft")}</span></td>
                      <td>{new Date(String((d as unknown as { created_at?: string }).created_at ?? Date.now())).toLocaleString()}</td>
                      <td><button className="btn btn-sm btn-secondary" onClick={() => setDraft(d)}>Preview</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DraftPreview({ draft, onApproved }: { draft: Draft; onApproved?: () => void }) {
  const fields = Object.entries(draft.extracted ?? {});
  const errors = (draft.issues ?? []).filter((i) => i.severity === "error");
  const warnings = (draft.issues ?? []).filter((i) => i.severity !== "error");
  const [approving, setApproving] = useState(false);
  const [approveMsg, setApproveMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const isInvoiceDraft =
    draft.tool === "commercial" ||
    draft.tool === "proforma" ||
    draft.tool === "commercial_invoice" ||
    draft.tool === "proforma_invoice";

  // Approve-and-create uses the EXISTING validated /api/business/invoices route
  // (same validation, same RPC, same invoice_line_math) — the AI layer adds no
  // new write path. Fields with severity=error block approval.
  async function approveAsInvoice() {
    if (approving || errors.length > 0) return;
    const x = draft.extracted as Record<string, string | Array<Record<string, string>>>;
    const extractedLines = Array.isArray(x.lines) ? x.lines : [];
    const lines: Array<Record<string, string>> = extractedLines.length
      ? extractedLines
      : [{ description: "Extracted item", qty: "1", unit: "PCS", unitPrice: "0" }];
    setApproving(true);
    setApproveMsg(null);
    try {
      const res = await fetch("/api/business/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: String(x.shipper ?? x.manualShipper ?? x.consignee ?? "Walk-in customer").slice(0, 120),
          invoice_date: x.date && /^\d{4}-\d{2}-\d{2}$/.test(String(x.date))
            ? x.date
            : new Date().toISOString().slice(0, 10),
          currency: x.currency || undefined,
          lines: lines.map((l) => ({
            product_name: String(l.description ?? "Extracted item").slice(0, 200),
            quantity: Math.max(0.0001, Number(String(l.qty ?? "1").replace(/,/g, "")) || 1),
            unit: String(l.unit ?? "PCS").slice(0, 20),
            unit_price: Number(String(l.unitPrice ?? "0").replace(/,/g, "")) || 0,
            tax_percentage: 0,
          })),
        }),
      });
      const json = await res.json();
      if (res.ok && json.data?.id) {
        // Persist approval on the draft so the audit trail links draft → invoice.
        const patch = await fetch("/api/ai/upload", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draftId: draft.id, invoiceId: json.data.id }),
        });
        const patchJson = await patch.json().catch(() => ({}));
        if (!patch.ok || patchJson.error) {
          setApproveMsg({
            kind: "err",
            text: `Invoice ${json.data.invoice_number ?? json.data.id} was created, but saving draft approval failed: ${String(patchJson.error ?? "unknown error")}`,
          });
        } else {
          onApproved?.();
          setApproveMsg({
            kind: "ok",
            text: `Draft approved. Invoice ${json.data.invoice_number ?? json.data.id} created and persisted.`,
          });
        }
      } else {
        setApproveMsg({ kind: "err", text: String(json.error ?? "Invoice creation failed") });
      }
    } catch {
      setApproveMsg({ kind: "err", text: "Network error during approval" });
    } finally {
      setApproving(false);
    }
  }

  return (
    <div className="dash-card">
      <div className="card-header">
        <strong>Extraction preview — {draft.tool}</strong>
        <span className="badge">{Math.round((draft.overallConfidence ?? 0) * 100)}% confidence</span>
      </div>
      <div className="card-body">
        {errors.length > 0 && (
          <div className="alert alert-warning">
            <strong>{errors.length} mandatory field(s) missing:</strong>
            <ul>{errors.map((i, k) => <li key={k}>{i.field}</li>)}</ul>
          </div>
        )}
        {warnings.length > 0 && (
          <div className="alert">
            <strong>{warnings.length} item(s) to review:</strong>
            <ul>{warnings.map((i, k) => <li key={k}>{i.message}</li>)}</ul>
          </div>
        )}
        {isInvoiceDraft && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
            <button
              className="btn btn-primary"
              onClick={approveAsInvoice}
              disabled={approving || errors.length > 0}
              title={errors.length > 0 ? "Resolve missing mandatory fields first" : undefined}
            >
              {approving ? "Creating…" : "Approve & create invoice"}
            </button>
            {errors.length > 0 && <small className="text-muted">Blocked: {errors.length} mandatory field(s) missing.</small>}
          </div>
        )}
        {approveMsg && (
          <div className={approveMsg.kind === "ok" ? "alert" : "alert alert-warning"} style={{ marginBottom: 12 }}>
            {approveMsg.text}
          </div>
        )}
        <div className="table-responsive">
          <table className="dash-table">
            <thead><tr><th>Field</th><th>Extracted value</th></tr></thead>
            <tbody>
              {fields.map(([k, v]) => (
                <tr key={k}>
                  <td><code>{k}</code></td>
                  <td style={{ whiteSpace: "pre-wrap" }}>
                    {Array.isArray(v)
                      ? `${v.length} line item(s): ` + v.map((l) => (l as Record<string, unknown>).description).join("; ")
                      : String(v)}
                  </td>
                </tr>
              ))}
              {fields.length === 0 && <tr><td colSpan={2} className="text-muted">Nothing extracted.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="text-muted" style={{ marginBottom: 0 }}>
          Drafts are review-only: approve-and-save into a real workspace document comes through the
          existing workspace tools after you confirm every flagged field. HS codes are never invented —
          they must exist in the source document or product library.
        </p>
      </div>
    </div>
  );
}

export default function AiAssistantPage() {
  return (
    <SubscriptionGate title="AI Assistant">
      <AiAssistantPageInner />
    </SubscriptionGate>
  );
}
