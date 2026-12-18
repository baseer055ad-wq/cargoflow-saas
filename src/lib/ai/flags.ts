import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Per-user AI feature flags and daily usage limits.
 *
 * Defaults come from the database (`ai_feature_flags`, migration 0011): every
 * value is OFF for new users. Nothing AI-related runs unless a flag row exists
 * with the relevant flag enabled. Flag rows are managed server-side only.
 */

export interface AiFlags {
  aiEnabled: boolean;
  documentAgent: boolean;
  posAgent: boolean;
  auditAgent: boolean;
  maxUploadsPerDay: number;
  maxOcrPagesPerDay: number;
  maxLlmTokensPerDay: number;
}

export type AiAgent = "document" | "pos" | "audit" | "unified";

const DEFAULT_FLAGS: AiFlags = {
  aiEnabled: false,
  documentAgent: false,
  posAgent: false,
  auditAgent: false,
  maxUploadsPerDay: 20,
  maxOcrPagesPerDay: 40,
  maxLlmTokensPerDay: 0,
};

function mapFlags(row: Record<string, unknown> | null): AiFlags {
  if (!row) return DEFAULT_FLAGS;
  return {
    aiEnabled: Boolean(row.ai_enabled),
    documentAgent: Boolean(row.document_agent),
    posAgent: Boolean(row.pos_agent),
    auditAgent: Boolean(row.audit_agent),
    maxUploadsPerDay: Number(row.max_uploads_per_day ?? DEFAULT_FLAGS.maxUploadsPerDay),
    maxOcrPagesPerDay: Number(row.max_ocr_pages_per_day ?? DEFAULT_FLAGS.maxOcrPagesPerDay),
    maxLlmTokensPerDay: Number(row.max_llm_tokens_per_day ?? DEFAULT_FLAGS.maxLlmTokensPerDay),
  };
}

export async function getAiFlags(userId: string): Promise<AiFlags> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("ai_feature_flags")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return mapFlags(data as Record<string, unknown> | null);
}

export function agentFlag(flags: AiFlags, agent: AiAgent): boolean {
  switch (agent) {
    case "document":
      return flags.aiEnabled && flags.documentAgent;
    case "pos":
      return flags.aiEnabled && flags.posAgent;
    case "audit":
      return flags.aiEnabled && flags.auditAgent;
    case "unified":
      return flags.aiEnabled;
  }
}

export interface AiGateResult {
  allowed: boolean;
  status: number;
  code: string;
  message: string;
  flags: AiFlags | null;
}

/**
 * Gate used by every /api/ai route:
 *  1. authenticated user (checked by the caller via getAuthContext)
 *  2. global AI flag for the user
 *  3. the specific agent flag
 */
export async function gateAiAgent(userId: string, agent: AiAgent): Promise<AiGateResult> {
  const flags = await getAiFlags(userId);
  if (!flags.aiEnabled) {
    return {
      allowed: false,
      status: 403,
      code: "AI_DISABLED",
      message: "AI features are not enabled for this workspace.",
      flags,
    };
  }
  if (agent !== "unified" && !agentFlag(flags, agent)) {
    return {
      allowed: false,
      status: 403,
      code: "AGENT_DISABLED",
      message: `The ${agent} agent is not enabled for this workspace.`,
      flags,
    };
  }
  return { allowed: true, status: 200, code: "OK", message: "", flags };
}
