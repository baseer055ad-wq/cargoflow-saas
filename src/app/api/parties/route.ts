import { NextResponse, type NextRequest } from "next/server";
import { getAuthContext, isAdminRole, getActiveSubscription } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { friendlyDbError } from "@/lib/db-errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 256 * 1024;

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

function validateProductInput(body: unknown): { ok: boolean; data?: Record<string, unknown>; error?: string } {
  const obj = body as Record<string, unknown> | null;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, error: "Invalid product data." };
  }
  const description = obj.description;
  if (!description || typeof description !== "string" || description.trim().length === 0) {
    return { ok: false, error: "Product description is required." };
  }
  if (description.length > 500) return { ok: false, error: "Description too long." };

  const price = Number(obj.default_price);
  if (!Number.isFinite(price) || price < 0) return { ok: false, error: "Invalid default price." };

  const data: Record<string, unknown> = {
    description: description.trim(),
    hs_code: typeof obj.hs_code === "string" ? obj.hs_code.trim() : null,
    unit: typeof obj.unit === "string" ? obj.unit.trim() : "PCS",
    default_price: price,
    currency: typeof obj.currency === "string" ? obj.currency.trim().toUpperCase() : "USD",
    notes: typeof obj.notes === "string" ? obj.notes.trim() : null,
    model_number: typeof obj.model_number === "string" ? obj.model_number.trim() : null,
    brand: typeof obj.brand === "string" ? obj.brand.trim() : null,
    country_of_origin: typeof obj.country_of_origin === "string" ? obj.country_of_origin.trim() : null,
    net_weight_kg: obj.net_weight_kg === "" ? null : (typeof obj.net_weight_kg === "number" ? obj.net_weight_kg : (obj.net_weight_kg ? Number(obj.net_weight_kg) : null)),
    gross_weight_kg: obj.gross_weight_kg === "" ? null : (typeof obj.gross_weight_kg === "number" ? obj.gross_weight_kg : (obj.gross_weight_kg ? Number(obj.gross_weight_kg) : null)),
    package_type: typeof obj.package_type === "string" ? obj.package_type.trim() : null,
    dimensions_cm: typeof obj.dimensions_cm === "string" ? obj.dimensions_cm.trim() : null,
    cbm: obj.cbm === "" ? null : (typeof obj.cbm === "number" ? obj.cbm : (obj.cbm ? Number(obj.cbm) : null)),
    is_favorite: obj.is_favorite === true,
  };
  return { ok: true, data };
}

export async function GET(request: NextRequest) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;
  const userId = auth.context.user?.id;
  if (!userId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("parties")
    .select("*")
    .eq("user_id", userId)
    .order("is_favorite", { ascending: false })
    .order("last_used_at", { ascending: false, nullsFirst: false })
    .order("name", { ascending: true });

  if (error) {
    console.error("Parties list failed", error.message, error.code, error.details);
    const friendly = friendlyDbError(error, "Could not load parties.");
    return NextResponse.json({ ok: false, error: friendly.message }, { status: friendly.status });
  }

  return NextResponse.json({ ok: true, data: data || [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const auth = await authorize(request);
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
  if (!validation.ok) return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("parties")
    .select("id")
    .eq("user_id", userId)
    .ilike("name", validation.data!.name as string)
    .maybeSingle();

  if (existing) {
    return NextResponse.json({ ok: false, error: "A party with this name already exists. Use PATCH to update." }, { status: 409 });
  }

  const { data, error } = await admin
    .from("parties")
    .insert({ ...validation.data, user_id: userId })
    .select("*")
    .single();

  if (error) {
    console.error("Party insert failed", error.message, error.code, error.details);
    const friendly = friendlyDbError(error, "Could not create party.");
    return NextResponse.json({ ok: false, error: friendly.message }, { status: friendly.status });
  }

  return NextResponse.json({ ok: true, data }, { status: 201 });
}