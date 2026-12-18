import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { gateAiAgent, getAiFlags } from "@/lib/ai/flags";
import { checkDailyLimit, checkDailyTokens, recordUsage, usageLimitResponse } from "@/lib/ai/usage";
import { callLlm, isProviderConfigured } from "@/lib/ai/provider";
import { routeMessage, screenForInjection, enabledAgents } from "@/lib/ai/orchestrator";
import type { AiAgent } from "@/lib/ai/flags";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/ai/chat
 * Unified assistant endpoint — routes a user message to the appropriate agent.
 * Body: { message: string }
 * Returns: { agent: string; reply: string; toolCalls?: Array<{tool:string, args:any}>; drafts?: any[] }
 */
export async function POST(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { message } = await request.json().catch(() => ({ message: "" }));
  if (!message || typeof message !== "string") {
    return NextResponse.json({ error: "Message required" }, { status: 400 });
  }

  const userId = context.user.id;

  // 1) Feature flags & usage
  const flags = await getAiFlags(userId);
  if (!flags.aiEnabled) {
    return NextResponse.json(
      { ok: false, error: "AI_DISABLED", message: "AI features are not enabled for this workspace." },
      { status: 403 },
    );
  }

  // 2) Daily tool_call limit (one per message roughly)
  const callCheck = await checkDailyLimit(userId, "tool_call", 50);
  if (!callCheck.allowed) return usageLimitResponse("tool_call", callCheck);

  // 3) Injection screen
  const injections = screenForInjection(message);
  if (injections.length) {
    // Log but don't block — just report to user
    console.warn(`[AI injection screen] user=${userId} patterns=${injections.join(",")}`);
  }

  // 4) Deterministic routing
  const enabled = enabledAgents({
    documentAgent: flags.documentAgent,
    posAgent: flags.posAgent,
    auditAgent: flags.auditAgent,
  });
  const decision = routeMessage(message, enabled);

  if (!decision) {
    // No agent matched — generic help
    return NextResponse.json({
      agent: "unified",
      reply:
        "I can help with three things:\n\n" +
        "📄 **Document Agent** — Upload PDFs, images, or spreadsheets to extract data into CargoFlow documents (commercial invoice, packing list, bill of lading, goods declaration, delivery order, booking, origin certificate, proforma).\n\n" +
        "🛒 **POS Agent** — Create invoices from barcode scans or product lookups, record payments, print receipts, and update stock.\n\n" +
        "📊 **Audit Agent** — Generate daily sales/payment audit reports, view party ledgers, export PDF/Excel, and flag discrepancies.\n\n" +
        "Try: \"extract this invoice PDF\", \"new sale to Naveed\", or \"daily audit report\".",
      confidence: 0,
    });
  }

  const agent = decision.agent as AiAgent;

  // 5) Agent-specific gate + limit
  const gate = await gateAiAgent(userId, agent);
  if (!gate.allowed) {
    return NextResponse.json(
      { ok: false, error: gate.code, message: gate.message },
      { status: gate.status },
    );
  }

  // 6) LLM token limit (if provider configured)
  if (isProviderConfigured() && flags.maxLlmTokensPerDay > 0) {
    const tokenCheck = await checkDailyTokens(userId, flags.maxLlmTokensPerDay);
    if (!tokenCheck.allowed) return usageLimitResponse("llm_call", tokenCheck);
  }

  // 7) Record usage
  await recordUsage({ userId, agent, kind: "tool_call" });

  // 8) Delegate to the agent (returns a structured reply)
  let reply: string;
  let toolCalls: Array<{ tool: string; args: unknown }> = [];

  switch (agent) {
    case "document": {
      // For chat, we can only explain the flow — actual extraction is via upload endpoints
      reply =
        "Upload a file (PDF, image, XLSX, CSV) via the Document Agent panel, and I'll extract its data into a CargoFlow document draft for your review.\n\n" +
        "Supported: commercial/proforma invoice, packing list, bill of lading, goods declaration (Form E/I), delivery order, booking, origin certificate.\n\n" +
        "After extraction you'll see a side-by-side preview with confidence scores and any flagged issues (missing HS codes, conflicting weights, etc.). Approve to create the document via the existing workspace tools.";
      break;
    }
    case "pos": {
      reply =
        "Open the POS panel to scan barcodes or search products, build a cart, choose a payment method, and finalize. The invoice, payment, receipt, and stock movement are all created through the existing validated RPCs — no AI arithmetic involved.";
      break;
    }
    case "audit": {
      reply =
        "The Audit Agent generates deterministic daily reports from committed records. I can:\n" +
        "- Generate today's audit report\n" +
        "- Show a party's ledger (invoices + verified payments, opening/closing balances)\n" +
        "- List past reports and export PDF/Excel\n" +
        "- Flag discrepancies (unmatched payments, aged pending payments)\n\n" +
        "All numbers come from the authoritative Postgres RPCs — never AI math.";
      break;
    }
    default:
      reply = "Agent not implemented yet.";
  }

  // 9) Optional LLM polish (if configured and tokens available)
  if (isProviderConfigured() && flags.maxLlmTokensPerDay > 0) {
    const polish = await callLlm({
      messages: [
        {
          role: "system",
          content:
            "You are a concise CargoFlow assistant. Rephrase the agent reply in a friendly, helpful tone. Do not add facts or instructions not present in the input.",
        },
        { role: "user", content: `Agent: ${agent}\nUser message: ${message}\nDraft reply:\n${reply}` },
      ],
      maxTokens: 256,
      temperature: 0.2,
    });
    if (polish) {
      reply = polish.text;
      await recordUsage({
        userId,
        agent,
        kind: "llm_call",
        provider: polish.provider,
        model: polish.model,
        tokensIn: polish.tokensIn,
        tokensOut: polish.tokensOut,
      });
    }
  }

  return NextResponse.json({
    agent,
    reply,
    toolCalls,
    confidence: decision.confidence,
    reason: decision.reason,
  });
}

/** GET /api/ai/chat — returns current AI flags for the UI */
export async function GET() {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const flags = await getAiFlags(context.user.id);
  return NextResponse.json({
    flags,
    providerConfigured: isProviderConfigured(),
  });
}
