import { NextResponse, type NextRequest } from "next/server";

import { getActiveSubscription, getAuthContext, isAdminRole } from "@/lib/auth";
import { rateLimitForCurrentIp } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 2 * 1024 * 1024;

async function authorize() {
  const context = await getAuthContext();
  if (!context.user || !context.profile) {
    return { error: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }) };
  }
  if (context.profile.suspended) {
    return { error: NextResponse.json({ ok: false, error: "Account suspended" }, { status: 403 }) };
  }
  if (!isAdminRole(context.profile.role)) {
    const subscription = await getActiveSubscription(context.supabase, context.user.id);
    if (!subscription) {
      return { error: NextResponse.json({ ok: false, error: "Subscription required" }, { status: 402 }) };
    }
  }
  return { context };
}

export async function GET() {
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const userId = auth.context.user?.id;
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("workspaces")
    .select("data, updated_at")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ ok: false, error: "Could not load workspace." }, { status: 500 });
  }

  return NextResponse.json(
    { ok: true, data: data?.data || null, updated_at: data?.updated_at || null },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function saveWorkspace(request: NextRequest) {
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const userId = auth.context.user?.id;
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const allowed = await rateLimitForCurrentIp(`workspace-save:${userId}`, 240, 3_600, { failOpen: true });
  if (!allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many saves. Please wait a moment." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "Workspace data is too large." }, { status: 413 });
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) {
      return NextResponse.json({ ok: false, error: "Workspace data is too large." }, { status: 413 });
    }
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid workspace data." }, { status: 400 });
  }

  const data = (body as { data?: unknown } | null)?.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return NextResponse.json({ ok: false, error: "Invalid workspace data." }, { status: 400 });
  }

  const keys = Object.keys(data as Record<string, unknown>);
  if (keys.length > 60) {
    return NextResponse.json({ ok: false, error: "Workspace data has too many fields." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin.from("workspaces").upsert(
    {
      user_id: userId,
      data,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );

  if (error) {
    console.error("Workspace save failed", error.message);
    return NextResponse.json({ ok: false, error: "Could not save workspace." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, updated_at: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: NextRequest) {
  return saveWorkspace(request);
}

// navigator.sendBeacon() always uses POST. This alias saves the final changes
// when a customer closes the tab.
export async function POST(request: NextRequest) {
  return saveWorkspace(request);
}
