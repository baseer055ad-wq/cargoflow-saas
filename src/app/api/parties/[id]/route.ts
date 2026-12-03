import { NextResponse, type NextRequest } from "next/server";
import { getAuthContext, isAdminRole, getActiveSubscription } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 256 * 1024;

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

function validatePartyInput(body: unknown): { ok: boolean; data?: Record<string, unknown>; error?: string } {
  const obj = body as Record<string, unknown> | null;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, error: "Invalid party data." };
  }
  const name = obj.name;
  if (!name || typeof name !== "string" || name.trim().length === 0) {
    return { ok: false, error: "Company name is required." };
  }
  if (name.length > 200) return { ok: false, error: "Company name too long." };

  const data: Record<string, unknown> = {
    name: name.trim(),
    role: typeof obj.role === "string" ? obj.role.trim() : "Any",
    address: typeof obj.address === "string" ? obj.address.trim() : null,
    city: typeof obj.city === "string" ? obj.city.trim() : null,
    country: typeof obj.country === "string" ? obj.country.trim() : null,
    contact_person: typeof obj.contact_person === "string" ? obj.contact_person.trim() : null,
    phone: typeof obj.phone === "string" ? obj.phone.trim() : null,
    email: typeof obj.email === "string" ? obj.email.trim().toLowerCase() : null,
    tax_registration: typeof obj.tax_registration === "string" ? obj.tax_registration.trim() : null,
    notes: typeof obj.notes === "string" ? obj.notes.trim() : null,
    is_favorite: obj.is_favorite === true,
  };
  return { ok: true, data };
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const userId = auth.context.user?.id;
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "Party data is too large." }, { status: 413 });
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) {
      return NextResponse.json({ ok: false, error: "Party data is too large." }, { status: 413 });
    }
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  const validation = validatePartyInput(body);
  if (!validation.ok || !validation.data) return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("parties")
    .select("id")
    .eq("user_id", userId)
    .ilike("name", validation.data.name as string)
    .neq("id", id)
    .maybeSingle();

  if (existing) {
    return NextResponse.json({ ok: false, error: "Another party with this name already exists." }, { status: 409 });
  }

  const { data, error } = await admin
    .from("parties")
    .update(validation.data)
    .eq("id", id)
    .eq("user_id", userId)
    .select("*")
    .single();

  if (error) {
    if (error.code === "PGRST116") {
      return NextResponse.json({ ok: false, error: "Party not found." }, { status: 404 });
    }
    console.error("Party update failed", error.message);
    return NextResponse.json({ ok: false, error: "Could not update party." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, data });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const userId = auth.context.user?.id;
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const admin = createAdminClient();
  const { count, error } = await admin
    .from("parties")
    .delete({ count: "exact" })
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    console.error("Party delete failed", error.message);
    return NextResponse.json({ ok: false, error: "Could not delete party." }, { status: 500 });
  }

  if (!count) {
    return NextResponse.json({ ok: false, error: "Party not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}