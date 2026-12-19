import { NextResponse } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthContext, isAdminRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Admin management of per-workspace AI feature flags (migration 0011).
 * GET  /api/ai/flags              → all flag rows (admin only)
 * POST /api/ai/flags              → upsert flags for one user (admin only)
 *
 * Flags live server-side; users can enable nothing themselves. Defaults are
 * OFF everywhere — an absent row means fully disabled.
 */

const ALLOWED_FLAG_FIELDS = [
  "ai_enabled", "document_agent", "pos_agent", "audit_agent",
  "max_uploads_per_day", "max_ocr_pages_per_day", "max_llm_tokens_per_day",
] as const;

export async function GET() {
  const context = await getAuthContext();
  if (!context.user || !context.profile || !isAdminRole(context.profile.role) || context.profile.suspended) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ai_feature_flags")
    .select("*")
    .order("user_id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ flags: data ?? [] });
}

export async function POST(request: Request) {
  const context = await getAuthContext();
  if (!context.user || !context.profile || !isAdminRole(context.profile.role) || context.profile.suspended) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const targetUserId = typeof body.user_id === "string" ? body.user_id : "";
  if (!targetUserId) {
    return NextResponse.json({ error: "user_id required" }, { status: 400 });
  }

  const patch: Record<string, unknown> = { user_id: targetUserId, updated_at: new Date().toISOString() };
  for (const field of ALLOWED_FLAG_FIELDS) {
    if (field in body) {
      const value = body[field];
      if (typeof value === "boolean") patch[field] = value;
      else if (typeof value === "number" && Number.isFinite(value) && value >= 0) patch[field] = Math.floor(value);
      // non-boolean/non-finite values for a field are ignored
    }
  }
  if (Object.keys(patch).length < 2) {
    return NextResponse.json({ error: "No valid flag fields supplied" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("ai_feature_flags")
    .upsert(patch, { onConflict: "user_id" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit({
    actorId: context.user.id,
    action: "ai_flags_update",
    entityType: "ai_feature_flags",
    entityId: targetUserId,
    details: patch,
  });

  return NextResponse.json({ ok: true });
}
