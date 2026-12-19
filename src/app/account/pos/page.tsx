"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import { PosTab } from "../ai/tabs/PosTab";

/**
 * Dedicated point-of-sale terminal. The sidebar POS button opens this page
 * directly — it does not route through (or require opening) the AI Assistant.
 * All writes go through /api/ai/pos → existing validated RPCs.
 */

interface Profile {
  full_name: string | null;
  company_name: string | null;
  email: string;
  role: "customer" | "admin" | "owner";
}

interface Sub {
  plan: "monthly" | "yearly";
  status: string;
  expires_at: string;
}

function PosPageInner() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [subscription, setSubscription] = useState<Sub | null>(null);
  const [loading, setLoading] = useState(true);
  const [posEnabled, setPosEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    async function load() {
      const supabase = (await import("@/lib/supabase/client")).createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        window.location.href = "/login?next=/account/pos";
        return;
      }
      const { data: profileData } = await supabase
        .from("profiles")
        .select("full_name, company_name, email, role")
        .eq("id", user.id)
        .maybeSingle();
      setProfile(
        (profileData as Profile) ?? {
          full_name: null,
          company_name: null,
          email: user.email ?? "",
          role: "customer",
        },
      );
      const { data: sub } = await supabase
        .from("subscriptions")
        .select("plan, status, expires_at")
        .eq("user_id", user.id)
        .in("status", ["active", "trialing", "past_due"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      setSubscription((sub as Sub) ?? null);

      try {
        const res = await fetch("/api/ai/chat", { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          setPosEnabled(Boolean(json.flags?.aiEnabled && json.flags?.posAgent));
        } else {
          setPosEnabled(false);
        }
      } catch {
        setPosEnabled(false);
      }
      setLoading(false);
    }
    load();
  }, []);

  if (loading || !profile) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="POS Terminal"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  if (!posEnabled) {
    return (
      <DashboardShell
        profile={profile}
        subscription={subscription}
        title="POS Terminal"
        subtitle="Point of sale — barcode checkout, payments, receipts"
      >
        <div className="alert alert-warning" role="status">
          <strong>POS Agent is not enabled for this workspace.</strong>
          <p>
            The POS terminal is switched on per workspace from server-side feature flags. Ask the
            workspace owner to enable the POS agent.
          </p>
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={profile}
      subscription={subscription}
      title="POS Terminal"
      subtitle="Scan barcodes, take payment, print receipt"
    >
      <PosTab />
    </DashboardShell>
  );
}

export default function PosPage() {
  return (
    <SubscriptionGate title="POS Terminal">
      <PosPageInner />
    </SubscriptionGate>
  );
}
