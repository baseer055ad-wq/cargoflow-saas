import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  await requireAdmin();
  const admin = createAdminClient();

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const user_id = searchParams.get("user_id");
  const limit = parseInt(searchParams.get("limit") || "50");
  const offset = parseInt(searchParams.get("offset") || "0");

  let query = admin
    .from("tron_payment_quotes")
    .select(`
      *,
      profiles!inner(full_name, company_name, email)
    `)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (status) {
    query = query.eq("status", status);
  }
  if (user_id) {
    query = query.eq("user_id", user_id);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function PATCH(request: Request) {
  await requireAdmin();
  const admin = createAdminClient();
  const body = await request.json();

  const { id, status, tx_id, verification_notes } = body;

  if (!id || !status) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const { data: quote } = await admin
    .from("tron_payment_quotes")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!quote) {
    return NextResponse.json({ error: "Quote not found" }, { status: 404 });
  }

  const updateData: any = {
    status,
    updated_at: new Date().toISOString(),
  };

  if (status === "paid") {
    updateData.tx_id = tx_id;
    updateData.verified_at = new Date().toISOString();
    updateData.verified_by = (await admin.auth.getUser()).data.user?.id;
    updateData.verification_notes = verification_notes;

    // Update linked subscription payment
    if (quote.subscription_payment_id) {
      await admin
        .from("payments")
        .update({
          status: "approved",
          transaction_id: tx_id,
          approved_at: new Date().toISOString(),
          approved_by: (await admin.auth.getUser()).data.user?.id,
        })
        .eq("id", quote.subscription_payment_id);
    }
  }

  const { data, error } = await admin
    .from("tron_payment_quotes")
    .update(updateData)
    .eq("id", id)
    .select()
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}