import "server-only";

import { NextResponse } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Per-workspace daily usage accounting for AI features.
 *
 * Every billable unit (file upload, OCR page, LLM call/token, export, tool
 * call) is recorded in `ai_usage_events` (server-side insert via service role
 * — authenticated users have no insert grant). Daily limits are enforced
 * BEFORE work starts, never after.
 */

export type UsageKind = "file_upload" | "ocr_page" | "llm_call" | "export" | "tool_call";

export interface UsageCheck {
  allowed: boolean;
  used: number;
  limit: number | null;
}

function startOfUtcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

async function usageToday(userId: string, kind: UsageKind, sumColumn: "units" | "tokens"): Promise<number> {
  const admin = createAdminClient();
  const day = startOfUtcDay();
  const { data } = await admin
    .from("ai_usage_events")
    .select(sumColumn === "units" ? "units" : "tokens_in,tokens_out")
    .eq("user_id", userId)
    .eq("kind", kind)
    .gte("created_at", `${day}T00:00:00Z`);
  if (!data) return 0;
  if (sumColumn === "units") {
    return (data as unknown as Array<{ units: number }>).reduce((a, r) => a + Number(r.units || 0), 0);
  }
  return (data as unknown as Array<{ tokens_in: number; tokens_out: number }>).reduce(
    (a, r) => a + Number(r.tokens_in || 0) + Number(r.tokens_out || 0),
    0,
  );
}

/** Enforce a daily unit limit (uploads, exports, tool calls, OCR pages). */
export async function checkDailyLimit(
  userId: string,
  kind: UsageKind,
  limit: number | null,
  units = 1,
): Promise<UsageCheck> {
  if (limit === null) return { allowed: true, used: 0, limit: null };
  if (limit <= 0) return { allowed: false, used: 0, limit: 0 };
  const used = await usageToday(userId, kind, "units");
  return { allowed: used + units <= limit, used, limit };
}

export async function checkDailyTokens(userId: string, limit: number | null): Promise<UsageCheck> {
  if (limit === null || limit <= 0) return { allowed: false, used: 0, limit: limit ?? 0 };
  const used = await usageToday(userId, "llm_call", "tokens");
  return { allowed: used < limit, used, limit };
}

export async function recordUsage(input: {
  userId: string;
  agent: string;
  kind: UsageKind;
  units?: number;
  provider?: string | null;
  model?: string | null;
  tokensIn?: number;
  tokensOut?: number;
}): Promise<void> {
  const admin = createAdminClient();
  await admin.from("ai_usage_events").insert({
    user_id: input.userId,
    agent: input.agent,
    kind: input.kind,
    units: input.units ?? 1,
    provider: input.provider ?? null,
    model: input.model ?? null,
    tokens_in: input.tokensIn ?? 0,
    tokens_out: input.tokensOut ?? 0,
  });
}

/** Standard JSON error for exhausted limits. */
export function usageLimitResponse(kind: UsageKind, check: UsageCheck): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: "AI_USAGE_LIMIT",
      kind,
      used: check.used,
      limit: check.limit,
      message: `Daily ${kind.replace(/_/g, " ")} limit reached (${check.used}/${check.limit ?? 0}). Try again tomorrow.`,
    },
    { status: 429 },
  );
}
