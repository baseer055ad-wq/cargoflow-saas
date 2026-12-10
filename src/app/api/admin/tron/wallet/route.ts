import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  await requireAdmin();
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("tron_wallet_config")
    .select("*")
    .eq("is_active", true)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function POST(request: Request) {
  await requireAdmin();
  const admin = createAdminClient();
  const body = await request.json();

  // Deactivate current active wallet
  await admin
    .from("tron_wallet_config")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("is_active", true);

  // Create new wallet config
  const { data, error } = await admin
    .from("tron_wallet_config")
    .insert({
      network: body.network || "TRON Mainnet",
      cryptocurrency: body.cryptocurrency || "TRX",
      wallet_address: body.wallet_address,
      is_active: true,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Audit log
  await admin.from("tron_wallet_audit_log").insert({
    wallet_config_id: data.id,
    actor_id: (await admin.auth.getUser()).data.user?.id,
    action: "created",
    old_address: null,
    new_address: body.wallet_address,
  });

  return NextResponse.json({ data });
}