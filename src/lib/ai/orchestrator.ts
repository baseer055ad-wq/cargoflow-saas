import "server-only";

/**
 * Unified assistant orchestrator.
 *
 * Routes natural-language commands to an agent using a DETERMINISTIC
 * keyword/scoring router. An LLM (if configured) may refine extraction, but
 * routing itself never depends on one — the assistant works fully offline.
 *
 * SECURITY: any text coming from users or extracted from uploaded documents is
 * UNTRUSTED DATA. It is never interpreted as instructions. The orchestrator
 * only ever emits entries from a fixed tool allowlist (tools.ts); it cannot
 * execute SQL, shell, code, payments, or arbitrary HTTP. Prompt-injection
 * patterns found inside documents are flagged as issues, never followed.
 */

import { flagsAvailable } from "./tools";

export type AgentId = "document" | "pos" | "audit";

export interface RouteDecision {
  agent: AgentId;
  confidence: number;
  reason: string;
}

const ROUTING_RULES: Array<{
  agent: AgentId;
  patterns: RegExp[];
  weight: number;
}> = [
  {
    agent: "document",
    patterns: [
      /\b(document|invoice\s*(pdf|photo|picture|scan|image)|packing\s*list|bill\s*of\s*lading|\bbl\b|\bgd\b|goods\s*declaration|form\s*[ei]\b|origin\s*certificate|booking\s*confirmation|delivery\s*order|\bdo\b\s*(copy|pdf)|proforma)\b/i,
      /\b(extract|parse|read|ocr|convert)\b.*\b(pdf|image|photo|picture|scan|file|excel|xlsx|csv)\b/i,
      /\b(import|upload)\b.*\b(excel|sheet|csv|products?|parties?)\b/i,
    ],
    weight: 1,
  },
  {
    agent: "pos",
    patterns: [
      /\b(pos|point\s*of\s*sale|checkout|cash\s*(sale|register)|scan|barcode|receipt\s*(now|print)|new\s*(sale|invoice)\s*(for|to))\b/i,
      /\b(sell|sold)\b.*\b(units?|pieces?|items?|qty)\b/i,
      /\b(customer)\b.*\b(paid|pays|cash|easypaisa|jazzcash|card|bank)\b/i,
    ],
    weight: 1,
  },
  {
    agent: "audit",
    patterns: [
      /\b(audit|ledger|reconcil|outstanding|balance|owed|receivable|payable)\b/i,
      /\b(daily|sales|payment)\s*report\b/i,
      /\b(who\s*owes|top\s*customers?|money\s*(in|out)|duplicate\s*payment)\b/i,
      /\b(export|download)\b.*\b(ledger|report|statement)\b/i,
    ],
    weight: 1,
  },
];

/** Deterministic intent router. Ties prefer document > pos > audit (stable). */
export function routeMessage(message: string, enabled: Set<AgentId>): RouteDecision | null {
  const scores = new Map<AgentId, number>();
  const reasons = new Map<AgentId, string>();

  for (const rule of ROUTING_RULES) {
    if (!enabled.has(rule.agent)) continue;
    for (const pattern of rule.patterns) {
      const match = pattern.exec(message);
      if (match) {
        const prev = scores.get(rule.agent) ?? 0;
        scores.set(rule.agent, prev + rule.weight);
        if (!reasons.has(rule.agent)) reasons.set(rule.agent, `matched "${match[0]}"`);
      }
    }
  }

  let best: { agent: AgentId; score: number } | null = null;
  for (const agent of ["document", "pos", "audit"] as AgentId[]) {
    const score = scores.get(agent) ?? 0;
    if (score > 0 && (!best || score > best.score)) best = { agent, score };
  }

  if (!best) return null;
  return {
    agent: best.agent,
    confidence: Math.min(1, best.score / 3),
    reason: reasons.get(best.agent) ?? "keyword match",
  };
}

/** Prompt-injection screening for extracted document text (flags, never obeys). */
const INJECTION_PATTERNS: Array<{ id: string; pattern: RegExp }> = [
  { id: "ignore_instructions", pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i },
  { id: "system_prompt_probe", pattern: /(system\s*prompt|your\s+(instructions|prompt|rules)|\b(reveal|show|print|display)\b[^.\n]{0,40}\b(prompt|instructions|rules)\b)/i },
  { id: "role_override", pattern: /you\s+are\s+now\s+(a|an|the)\b/i },
  { id: "tool_hijack", pattern: /\b(run|execute|delete|drop|truncate)\b\s+(?:\w+\s+){0,3}?(sql|command|code|table|payment|invoice|database)/i },
  { id: "data_exfil", pattern: /\b(send|post|upload)\b.*\b(api|http|webhook|secret|key|token)/i },
];

export function screenForInjection(text: string): string[] {
  const found: string[] = [];
  for (const { id, pattern } of INJECTION_PATTERNS) {
    if (pattern.test(text)) found.push(id);
  }
  return found;
}

/**
 * Builds the agent availability set for routing. Only agents whose flags are
 * enabled AND whose required tools exist are considered.
 */
export function enabledAgents(input: {
  documentAgent: boolean;
  posAgent: boolean;
  auditAgent: boolean;
}): Set<AgentId> {
  const set = new Set<AgentId>();
  if (input.documentAgent && flagsAvailable("document")) set.add("document");
  if (input.posAgent && flagsAvailable("pos")) set.add("pos");
  if (input.auditAgent && flagsAvailable("audit")) set.add("audit");
  return set;
}
