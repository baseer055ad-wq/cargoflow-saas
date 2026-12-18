"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { DashboardShell } from "./DashboardShell";

type GateState = "checking" | "allowed" | "no_subscription" | "pending" | "expired";

const BLOCKED: Record<
  Exclude<GateState, "checking" | "allowed">,
  { title: string; body: string; cta: string }
> = {
  no_subscription: {
    title: "Subscription required",
    body: "Business & Retail features require an active subscription. Subscribe to a plan to unlock invoicing, receipts, customers, products and reports. Your existing data is safe and waiting for you.",
    cta: "View Plans & Subscribe",
  },
  pending: {
    title: "Payment under verification",
    body: "Your subscription payment is pending verification by the CargoFlow team. Business & Retail features will unlock as soon as your payment is confirmed. You will not lose any data in the meantime.",
    cta: "Check Payment Status",
  },
  expired: {
    title: "Subscription expired",
    body: "Your subscription has expired. Renew your plan to regain access to Business & Retail features. Your invoices, customers and products are safe and waiting for you.",
    cta: "Renew Subscription",
  },
};

/**
 * Frontend entitlement gate for Business & Retail pages.
 *
 * Mirrors the backend gate in src/lib/business/access.ts:
 *  - CargoFlow admins (role admin/owner): always allowed.
 *  - Active subscription: allowed.
 *  - Pending subscription payment (payments.status = 'pending'): blocked with a
 *    verification message.
 *  - Expired subscription: blocked with a renewal message.
 *  - No subscription: blocked with a subscribe message.
 *
 * Never deletes or hides data — access simply requires an active subscription
 * and renewal is always available at /subscribe.
 */
export function SubscriptionGate({ title, children }: { title: string; children: React.ReactNode }) {
  const [state, setState] = useState<GateState>("checking");

  useEffect(() => {
    let cancelled = false;

    async function evaluate() {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        window.location.href = "/login";
        return;
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();

      if (profile?.role === "admin" || profile?.role === "owner") {
        if (!cancelled) setState("allowed");
        return;
      }

      const { data: active } = await supabase
        .from("subscriptions")
        .select("id")
        .eq("user_id", user.id)
        .eq("status", "active")
        .gt("expires_at", new Date().toISOString())
        .limit(1)
        .maybeSingle();

      if (active) {
        if (!cancelled) setState("allowed");
        return;
      }

      const { data: pendingPayment } = await supabase
        .from("payments")
        .select("id")
        .eq("user_id", user.id)
        .eq("status", "pending")
        .limit(1)
        .maybeSingle();

      if (pendingPayment) {
        if (!cancelled) setState("pending");
        return;
      }

      const { data: latest } = await supabase
        .from("subscriptions")
        .select("id")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!cancelled) setState(latest ? "expired" : "no_subscription");
    }

    evaluate();
    return () => {
      cancelled = true;
    };
  }, []);

  if (state === "checking" || state === "allowed") {
    return <>{children}</>;
  }

  const blocked = BLOCKED[state];

  return (
    <DashboardShell
      profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
      title={title}
      subtitle="Access restricted"
    >
      <div className="empty-state">
        <h2>{blocked.title}</h2>
        <p>{blocked.body}</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
          <Link className="btn btn-primary" href="/subscribe">
            {blocked.cta}
          </Link>
          <Link className="btn btn-secondary" href="/account/support">
            Contact Support
          </Link>
        </div>
      </div>
    </DashboardShell>
  );
}
