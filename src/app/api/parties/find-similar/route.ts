import { NextResponse, type NextRequest } from "next/server";
import { getAuthContext, isAdminRole, getActiveSubscription } from "@/lib/auth";
import { friendlyDbError } from "@/lib/db-errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function authorize(request: NextRequest) {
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

export async function GET(request: NextRequest) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;
  const userId = auth.context.user?.id;
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const name = searchParams.get("name") || "";
  const email = searchParams.get("email") || undefined;
  const tax = searchParams.get("tax") || undefined;
  const phone = searchParams.get("phone") || undefined;

  if (!name.trim()) {
    return NextResponse.json({ ok: true, data: [] });
  }

  // User-scoped client: the RPC is SECURITY INVOKER and derives the owner
  // from auth.uid() in the JWT, so results can only come from the caller's rows.
  const { data, error } = await auth.context.supabase.rpc("find_similar_parties", {
    p_name: name.trim(),
    p_email: email?.trim() || null,
    p_tax: tax?.trim() || null,
    p_phone: phone?.trim() || null,
  });

  if (error) {
    console.error("Find similar parties failed", error.message, error.code, error.details);
    const friendly = friendlyDbError(error, "Could not search parties.");
    return NextResponse.json({ ok: false, error: friendly.message }, { status: friendly.status });
  }

  return NextResponse.json({ ok: true, data: data || [] });
}