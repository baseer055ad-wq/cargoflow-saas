import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { gateAiAgent } from "@/lib/ai/flags";
import { checkDailyLimit, recordUsage, usageLimitResponse } from "@/lib/ai/usage";
import { resolveWorkspaceTimeZone, todayInTimeZone } from "@/lib/business/dates";
import { extractErrorMessage } from "@/lib/errors";

async function workspaceToday(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  settings: { timezone?: string | null; default_currency?: string | null } | null,
): Promise<string> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("country_code")
    .eq("id", userId)
    .maybeSingle();
  const tz = resolveWorkspaceTimeZone({
    businessTimeZone: settings?.timezone ?? null,
    currency: settings?.default_currency ?? null,
    userCountryCode: (profile as { country_code?: string | null } | null)?.country_code ?? null,
  });
  return todayInTimeZone(tz);
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/ai/pos
 * POS agent actions — all delegated to existing validated RPCs.
 *
 * Body: { action: "lookup" | "checkout" | "create_invoice" | "record_payment" | "create_receipt" | "apply_inventory" | "adjust_stock" | "inventory_balance" | "inventory_balances", ...args }
 * Returns: RPC result (success + data / error + code)
 */
export async function POST(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = context.user.id;

  const gate = await gateAiAgent(userId, "pos");
  if (!gate.allowed) {
    return NextResponse.json({ ok: false, error: gate.code, message: gate.message }, { status: gate.status });
  }

  const body = await request.json().catch(() => ({}));
  const action = body.action as string;
  if (!action) {
    return NextResponse.json({ error: "Action required" }, { status: 400 });
  }

  const supabase = await createClient();

  // Record usage for this tool call
  await recordUsage({ userId, agent: "pos", kind: "tool_call" });

  try {
    switch (action) {
      case "lookup": {
        // Look up product by barcode, SKU, or name
        const { query, limit = 10 } = body;
        if (!query) return NextResponse.json({ error: "Query required" }, { status: 400 });

        const { data, error } = await supabase
          .from("business_products")
          .select("id, product_name, sku, barcode, unit_price, currency, tax_percentage")
          .eq("user_id", userId)
          .or(`barcode.ilike.%${query}%,sku.ilike.%${query}%,product_name.ilike.%${query}%`)
          .limit(limit);

        if (error) throw error;

        // Attach available stock (sum of inventory movements) per product so the
        // POS can show "available / requested" before checkout.
        const { data: balances } = await supabase.rpc("inventory_balances");
        const balanceMap = (balances ?? {}) as Record<string, number | string>;
        const products = (data ?? []).map((p) => ({
          ...p,
          available_stock: Number(balanceMap[p.id] ?? 0),
        }));
        return NextResponse.json({ products });
      }

      case "inventory_balances": {
        const { data, error } = await supabase.rpc("inventory_balances");
        if (error) throw error;
        return NextResponse.json({ balances: data ?? {} });
      }

      case "checkout": {
        // Single-transaction POS checkout: stock validation + invoice + lines
        // + inventory deduction + payment (+ cash receipt) are all atomic
        // inside the pos_checkout RPC. Any failure rolls everything back.
        const { invoice, lines, payment } = body;
        if (!invoice || !lines || !payment) {
          return NextResponse.json({ error: "invoice, lines and payment required" }, { status: 400 });
        }

        const { data: settings, error: settingsErr } = await supabase
          .from("business_settings")
          .select("id, default_currency, timezone")
          .eq("user_id", userId)
          .maybeSingle();
        if (settingsErr) throw settingsErr;
        if (!settings) {
          return NextResponse.json({ error: "Business settings not configured" }, { status: 400 });
        }

        const invoicePayload = {
          business_settings_id: settings.id,
          invoice_date: await workspaceToday(supabase, userId, settings),
          template_id: "standard",
          ...invoice,
          currency: invoice.currency || settings.default_currency || "PKR",
          idempotency_key:
            typeof invoice?.idempotency_key === "string" && invoice.idempotency_key.trim()
              ? invoice.idempotency_key.trim().slice(0, 200)
              : null,
        };

        const { data, error } = await supabase.rpc("pos_checkout", {
          p_invoice: invoicePayload,
          p_lines: lines,
          p_payment: payment,
        });

        if (error) throw error;
        return NextResponse.json(data);
      }

      case "create_invoice": {
        // Mirrors /api/business/invoices POST: calls create_invoice_with_lines
        // RPC (p_invoice, p_lines). The RPC supports database-level idempotency
        // via p_invoice->>'idempotency_key' (migration 0017): a retry with the
        // same key returns the original invoice (already_existed: true).
        const { invoice, lines } = body;
        if (!invoice || !lines) {
          return NextResponse.json({ error: "invoice and lines required" }, { status: 400 });
        }

        // The POS UI sends a minimal invoice header; resolve the caller's
        // business settings here (same as /api/business/invoices does).
        const { data: settings, error: settingsErr } = await supabase
          .from("business_settings")
          .select("id, default_currency, timezone")
          .eq("user_id", userId)
          .maybeSingle();
        if (settingsErr) throw settingsErr;
        if (!settings) {
          return NextResponse.json({ error: "Business settings not configured" }, { status: 400 });
        }

        const invoicePayload = {
          business_settings_id: settings.id,
          invoice_date: await workspaceToday(supabase, userId, settings),
          template_id: "standard",
          ...invoice,
          currency: invoice.currency || settings.default_currency || "PKR",
          idempotency_key:
            typeof invoice?.idempotency_key === "string" && invoice.idempotency_key.trim()
              ? invoice.idempotency_key.trim().slice(0, 200)
              : null,
        };

        const { data, error } = await supabase.rpc("create_invoice_with_lines", {
          p_invoice: invoicePayload,
          p_lines: lines,
        });

        if (error) throw error;
        return NextResponse.json(data);
      }

      case "record_payment": {
        // Calls record_invoice_payment(p_invoice_id, p_payload) RPC. The
        // idempotency key travels INSIDE p_payload (see migration 0010).
        const { invoice_id, payment, idempotency_key } = body;
        if (!invoice_id || !payment) {
          return NextResponse.json({ error: "invoice_id and payment required" }, { status: 400 });
        }
        if (!idempotency_key) {
          return NextResponse.json(
            { error: "Idempotency-Key required for payment recording" },
            { status: 400 },
          );
        }

        const { data, error } = await supabase.rpc("record_invoice_payment", {
          p_invoice_id: invoice_id,
          p_payload: { ...payment, idempotency_key },
        });

        if (error) throw error;
        return NextResponse.json(data);
      }

      case "create_receipt": {
        // Calls create_invoice_receipt(p_payment_id, p_notes, p_receipt_date).
        const { payment_id, receipt_date, notes } = body;
        if (!payment_id) {
          return NextResponse.json({ error: "payment_id required" }, { status: 400 });
        }

        const { data, error } = await supabase.rpc("create_invoice_receipt", {
          p_payment_id: payment_id,
          p_notes: notes || null,
          // Null lets the RPC default to the payment date (or workspace today),
          // never the server's UTC calendar date.
          p_receipt_date: receipt_date || null,
        });

        if (error) throw error;
        return NextResponse.json(data);
      }

      case "apply_inventory": {
        // Calls apply_invoice_inventory_movements RPC
        const { invoice_id } = body;
        if (!invoice_id) {
          return NextResponse.json({ error: "invoice_id required" }, { status: 400 });
        }

        const { data, error } = await supabase.rpc("apply_invoice_inventory_movements", {
          p_invoice_id: invoice_id,
        });

        if (error) throw error;
        return NextResponse.json(data);
      }

      case "adjust_stock": {
        // Calls adjust_inventory_stock RPC (idempotency key required)
        const { product_id, delta, notes, idempotency_key } = body;
        if (!product_id || !delta) {
          return NextResponse.json({ error: "product_id and delta required" }, { status: 400 });
        }

        const { data, error } = await supabase.rpc("adjust_inventory_stock", {
          p_product_id: product_id,
          p_delta: delta,
          p_notes: notes || null,
          p_idempotency_key: idempotency_key || null,
        });

        if (error) throw error;
        return NextResponse.json(data);
      }

      case "inventory_balance": {
        // Calls inventory_balance RPC (read-only)
        const { product_id } = body;
        if (!product_id) {
          return NextResponse.json({ error: "product_id required" }, { status: 400 });
        }

        const { data, error } = await supabase.rpc("inventory_balance", {
          p_product_id: product_id,
        });

        if (error) throw error;
        return NextResponse.json({ balance: data });
      }

      default:
        return NextResponse.json({ error: `Unknown POS action: ${action}` }, { status: 400 });
    }
  } catch (e: unknown) {
    console.error(`[POS action ${action}] error:`, e);
    return NextResponse.json({ error: extractErrorMessage(e) }, { status: 500 });
  }
}
