"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { createClient } from "@/lib/supabase/client";
import { daysRemaining, formatDate, initials, planLabel } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";

interface ShellProfile {
  full_name: string | null;
  company_name: string | null;
  email: string;
  role: "customer" | "admin" | "owner";
}

interface ShellSubscription {
  plan: "monthly" | "yearly";
  status: string;
  expires_at: string;
}

export function DashboardShell({
  profile,
  subscription,
  title,
  subtitle,
  actions,
  children,
}: {
  profile: ShellProfile;
  subscription?: ShellSubscription | null;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const isAdmin = profile.role === "admin" || profile.role === "owner";

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/";
  }

  function active(href: string) {
    if (href === "/account" || href === "/admin") return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <div className="dash-shell">
      <aside className={`dash-sidebar ${open ? "open" : ""}`}>
        <Link className="dash-brand" href={isAdmin ? "/admin" : "/account"} onClick={() => setOpen(false)}>
          <span className="dash-brand-mark">
            <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
              <path d="M5 29 24 38 43 29 24 20 5 29Z" stroke="currentColor" strokeWidth="3" />
              <path d="M24 11v27M14 17l10-6 10 6" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
              <path d="M7 39c5 3 9 3 14 0s9-3 14 0 9 3 13 0" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </span>
          <span>
            <b>CargoFlow</b>
            <small>Pakistan workspace</small>
          </span>
        </Link>

        <div className="dash-nav-heading">WORKSPACE</div>
        <nav className="dash-nav">
          <Link className={active("/account") ? "active" : ""} href="/account" onClick={() => setOpen(false)}>
            <span className="nav-ico">◈</span> Overview
          </Link>
          <Link className={active("/subscribe") ? "active" : ""} href="/subscribe" onClick={() => setOpen(false)}>
            <span className="nav-ico">◫</span> Plan &amp; renewal
          </Link>
          <Link className={active("/account/payments") ? "active" : ""} href="/account/payments" onClick={() => setOpen(false)}>
            <span className="nav-ico">▣</span> Payments
          </Link>
          <Link className={active("/workspace") ? "active" : ""} href="/workspace" onClick={() => setOpen(false)}>
            <span className="nav-ico">▤</span> CargoFlow workspace
          </Link>
          <Link className={active("/account/support") ? "active" : ""} href="/account/support" onClick={() => setOpen(false)}>
            <span className="nav-ico">♧</span> Support
          </Link>
        </nav>

        <div className="dash-nav-heading">BUSINESS &amp; RETAIL</div>
        <nav className="dash-nav">
          <Link className={active("/account/business") ? "active" : ""} href="/account/business" onClick={() => setOpen(false)}>
            <span className="nav-ico">▧</span> Sales Invoice
          </Link>
          <Link className={active("/account/business/receipts") ? "active" : ""} href="/account/business/receipts" onClick={() => setOpen(false)}>
            <span className="nav-ico">☐</span> Payment Receipts
          </Link>
          <Link className={active("/account/business/customers") ? "active" : ""} href="/account/business/customers" onClick={() => setOpen(false)}>
            <span className="nav-ico">☐</span> Customer Directory
          </Link>
          <Link className={active("/account/business/products") ? "active" : ""} href="/account/business/products" onClick={() => setOpen(false)}>
            <span className="nav-ico">⊞</span> Product Directory
          </Link>
          <Link className={active("/account/business/invoices") ? "active" : ""} href="/account/business/invoices" onClick={() => setOpen(false)}>
            <span className="nav-ico">⇅</span> Invoice History
          </Link>
          <Link className={active("/account/business/payments") ? "active" : ""} href="/account/business/payments" onClick={() => setOpen(false)}>
            <span className="nav-ico">⎘</span> Customer Payment Tracker
          </Link>
          <Link className={active("/account/business/dashboard") ? "active" : ""} href="/account/business/dashboard" onClick={() => setOpen(false)}>
            <span className="nav-ico">▥</span> Sales Dashboard
          </Link>
          <Link className={active("/account/business/reports") ? "active" : ""} href="/account/business/reports" onClick={() => setOpen(false)}>
            <span className="nav-ico">☷</span> Business Reports
          </Link>
        </nav>

        {isAdmin ? (
          <div className="admin-nav-section">
            <div className="dash-nav-heading">OWNER ADMIN</div>
            <nav className="dash-nav">
              <Link className={active("/admin") ? "active" : ""} href="/admin" onClick={() => setOpen(false)}>
                <span className="nav-ico">▥</span> Dashboard
              </Link>
              <Link className={active("/admin/payments") ? "active" : ""} href="/admin/payments" onClick={() => setOpen(false)}>
                <span className="nav-ico">◷</span> Payment approvals
              </Link>
              <Link className={active("/admin/customers") ? "active" : ""} href="/admin/customers" onClick={() => setOpen(false)}>
                <span className="nav-ico">♧</span> Customers
              </Link>
              <Link className={active("/admin/pricing") ? "active" : ""} href="/admin/pricing" onClick={() => setOpen(false)}>
                <span className="nav-ico">⇄</span> Country pricing
              </Link>
              <Link className={active("/admin/accounts") ? "active" : ""} href="/admin/accounts" onClick={() => setOpen(false)}>
                <span className="nav-ico">▦</span> Payment accounts
              </Link>
              <Link className={active("/admin/audit") ? "active" : ""} href="/admin/audit" onClick={() => setOpen(false)}>
                <span className="nav-ico">☷</span> Audit log
              </Link>
              <Link className={active("/admin/settings") ? "active" : ""} href="/admin/settings" onClick={() => setOpen(false)}>
                <span className="nav-ico">⚙</span> Settings
              </Link>
              <Link className={active("/admin/security") ? "active" : ""} href="/admin/security" onClick={() => setOpen(false)}>
                <span className="nav-ico">◈</span> Security &amp; 2FA
              </Link>
            </nav>
          </div>
        ) : null}

        <div className="dash-sidebar-foot">
          <b>{profile.company_name || profile.full_name || "Your workspace"}</b>
          <span>{profile.email}</span>
          {subscription ? (
            <div style={{ marginTop: 8 }}>
              <StatusBadge status={subscription.status} />
              <div style={{ marginTop: 5 }}>
                {planLabel(subscription.plan)} · {daysRemaining(subscription.expires_at)} days left
              </div>
            </div>
          ) : isAdmin ? (
            <div style={{ marginTop: 8, color: "#7fe6dc" }}>Owner access · no expiry</div>
          ) : null}
        </div>
      </aside>

      <div className="dash-main">
        <header className="dash-topbar">
          <div className="dash-topbar-left">
            <button className="dash-menu-btn" aria-label="Toggle menu" onClick={() => setOpen((value) => !value)}>
              ☰
            </button>
            <div>
              <h1>{title}</h1>
              {subtitle ? <p>{subtitle}</p> : null}
            </div>
          </div>
          <div className="dash-topbar-actions">
            {actions}
            <Link className="btn btn-secondary btn-sm" href="/">
              View site
            </Link>
            <button className="btn btn-secondary btn-sm" onClick={signOut}>
              Sign out
            </button>
            <span className="avatar" title={profile.full_name || profile.email}>
              {initials(profile.full_name, profile.email.slice(0, 2).toUpperCase())}
            </span>
          </div>
        </header>
        <main className="dash-content">{children}</main>
      </div>
    </div>
  );
}
