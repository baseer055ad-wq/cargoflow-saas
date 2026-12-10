import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthContext } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();
  const { payment_id, amount_usd } = body;

  if (!payment_id || !amount_usd) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const supabase = await createClient();
  const admin = createAdminClient();

  // Verify payment belongs to user
  const { data: payment } = await supabase
    .from("payments")
    .select("*")
    .eq("id", payment_id)
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  // Get active TRON wallet config
  const { data: walletConfig } = await admin
    .from("tron_wallet_config")
    .select("*")
    .eq("is_active", true)
    .maybeSingle();

  if (!walletConfig) {
    return NextResponse.json({ error: "TRON wallet not configured" }, { status: 500 });
  }

  // Fetch live TRX/USD rate
  let exchange_rate = 0;
  let exchange_rate_source = "coingecko";
  try {
    const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=tron&vs_currencies=usd", {
      headers: { "Accept": "application/json" },
    });
    if (response.ok) {
      const data = await response.json();
      exchange_rate = data.tron?.usd || 0;
    }
  } catch (e) {
    console.error("Failed to fetch TRX rate:", e);
  }

  // Fallback rate if API fails
  if (exchange_rate <= 0) {
    exchange_rate = 0.12; // Approximate fallback
    exchange_rate_source = "fallback";
  }

  const amount_trx = amount_usd / exchange_rate;
  const expires_at = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // 30 minutes

  const { data: quote, error } = await admin
    .from("tron_payment_quotes")
    .insert({
      user_id: context.user.id,
      subscription_payment_id: payment_id,
      amount_usd,
      amount_trx,
      exchange_rate,
      exchange_rate_source,
      exchange_rate_timestamp: new Date().toISOString(),
      receiving_address: walletConfig.wallet_address,
      expires_at,
      status: "pending",
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Update payment with TRON details
  await supabase
    .from("payments")
    .update({
      payment_method: "tron",
      tron_wallet_address: walletConfig.wallet_address,
      tron_amount_trx: amount_trx,
      tron_exchange_rate: exchange_rate,
    })
    .eq("id", payment_id);

  return NextResponse.json({ 
    data: {
      ...quote,
      wallet_address: walletConfig.wallet_address,
      network: walletConfig.network,
      cryptocurrency: walletConfig.cryptocurrency,
    }
  });
}

export async function GET(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const payment_id = searchParams.get("payment_id");

  const supabase = await createClient();

  let query = supabase
    .from("tron_payment_quotes")
    .select("*")
    .eq("user_id", context.user.id)
    .order("created_at", { ascending: false });

  if (payment_id) {
    query = query.eq("subscription_payment_id", payment_id);
  }

  const { data, error } = await query.limit(10);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}