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

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function HomeIcon() {
  return (
    <svg {...iconProps}>
      <path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M9 22V12h6v10" />
    </svg>
  );
}

function CreditCardIcon() {
  return (
    <svg {...iconProps}>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
    </svg>
  );
}

function CardListIcon() {
  return (
    <svg {...iconProps}>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20M6 15h4" />
    </svg>
  );
}

function BriefcaseIcon() {
  return (
    <svg {...iconProps}>
      <rect x="2" y="7" width="20" height="14" rx="2" />
      <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
    </svg>
  );
}

function HelpCircleIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01" />
    </svg>
  );
}

function FileTextIcon() {
  return (
    <svg {...iconProps}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8M8 17h5" />
    </svg>
  );
}

function ReceiptIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z" />
      <path d="M8 7h8M8 11h8M8 15h5" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg {...iconProps}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function PackageIcon() {
  return (
    <svg {...iconProps}>
      <path d="M16.5 9.4 7.55 4.24" />
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <path d="M3.27 6.96 12 12.01l8.73-5.05" />
      <path d="M12 22.08V12" />
    </svg>
  );
}

function HistoryIcon() {
  return (
    <svg {...iconProps}>
      <path d="M3 3v5h5" />
      <path d="M3.05 13a9 9 0 1 0 .5-4.5L3 8" />
      <path d="M12 7v5l4 2" />
    </svg>
  );
}

function WalletIcon() {
  return (
    <svg {...iconProps}>
      <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5" />
      <path d="M16 13h.01" />
    </svg>
  );
}

function BarChartIcon() {
  return (
    <svg {...iconProps}>
      <path d="M12 20V10M18 20V4M6 20v-4" />
    </svg>
  );
}

function PieChartIcon() {
  return (
    <svg {...iconProps}>
      <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
      <path d="M22 12A10 10 0 0 0 12 2v10z" />
    </svg>
  );
}

function LayoutIcon() {
  return (
    <svg {...iconProps}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M9 21V9" />
    </svg>
  );
}

function CheckSquareIcon() {
  return (
    <svg {...iconProps}>
      <path d="m9 11 3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}

function ScrollIcon() {
  return (
    <svg {...iconProps}>
      <path d="M19 17V5a2 2 0 0 0-2-2H4" />
      <path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3" />
    </svg>
  );
}

function SparklesIcon() {
  return (
    <svg {...iconProps}>
      <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3z" />
      <path d="M5 3v4M19 17v4M3 5h4M17 19h4" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg {...iconProps}>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function ShoppingCartIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="8" cy="21" r="1" />
      <circle cx="19" cy="21" r="1" />
      <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
    </svg>
  );
}

const NAV_ICONS: Record<string, React.ComponentType> = {
  overview: HomeIcon,
  pos: ShoppingCartIcon,
  plan: CreditCardIcon,
  payments: CardListIcon,
  workspace: BriefcaseIcon,
  support: HelpCircleIcon,
  ai: SparklesIcon,
  invoice: FileTextIcon,
  receipts: ReceiptIcon,
  customers: UsersIcon,
  products: PackageIcon,
  history: HistoryIcon,
  tracker: WalletIcon,
  dashboard: BarChartIcon,
  reports: PieChartIcon,
  adminDashboard: LayoutIcon,
  approvals: CheckSquareIcon,
  pricing: GlobeIcon,
  accounts: CreditCardIcon,
  audit: ScrollIcon,
  settings: SettingsIcon,
  security: ShieldIcon,
};

function NavIcon({ name }: { name: string }) {
  const Icon = NAV_ICONS[name];
  return Icon ? <Icon /> : null;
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
            <span className="nav-ico"><NavIcon name="overview" /></span> Overview
          </Link>
          <Link className={active("/subscribe") ? "active" : ""} href="/subscribe" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="plan" /></span> Plan &amp; renewal
          </Link>
          <Link className={active("/account/payments") ? "active" : ""} href="/account/payments" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="payments" /></span> Payments
          </Link>
          <Link className={active("/workspace") ? "active" : ""} href="/workspace" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="workspace" /></span> CargoFlow workspace
          </Link>
          <Link className={active("/account/pos") ? "active" : ""} href="/account/pos" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="pos" /></span> POS
          </Link>
          <Link className={active("/account/ai") ? "active" : ""} href="/account/ai" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="ai" /></span> AI Assistant
          </Link>
          <Link className={active("/account/support") ? "active" : ""} href="/account/support" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="support" /></span> Support
          </Link>
        </nav>

        <div className="dash-nav-heading">BUSINESS &amp; RETAIL</div>
        <nav className="dash-nav">
          <Link className={active("/account/business") ? "active" : ""} href="/account/business" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="invoice" /></span> Sales Invoice
          </Link>
          <Link className={active("/account/business/receipts") ? "active" : ""} href="/account/business/receipts" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="receipts" /></span> Payment Receipts
          </Link>
          <Link className={active("/account/business/customers") ? "active" : ""} href="/account/business/customers" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="customers" /></span> Customer Directory
          </Link>
          <Link className={active("/account/business/products") ? "active" : ""} href="/account/business/products" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="products" /></span> Product Directory
          </Link>
          <Link className={active("/account/business/invoices") ? "active" : ""} href="/account/business/invoices" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="history" /></span> Invoice History
          </Link>
          <Link className={active("/account/business/payments") ? "active" : ""} href="/account/business/payments" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="tracker" /></span> Customer Payment Tracker
          </Link>
          <Link className={active("/account/business/dashboard") ? "active" : ""} href="/account/business/dashboard" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="dashboard" /></span> Sales Dashboard
          </Link>
          <Link className={active("/account/business/reports") ? "active" : ""} href="/account/business/reports" onClick={() => setOpen(false)}>
            <span className="nav-ico"><NavIcon name="reports" /></span> Business Reports
          </Link>
        </nav>

        {isAdmin ? (
          <div className="admin-nav-section">
            <div className="dash-nav-heading">OWNER ADMIN</div>
            <nav className="dash-nav">
              <Link className={active("/admin") ? "active" : ""} href="/admin" onClick={() => setOpen(false)}>
                <span className="nav-ico"><NavIcon name="adminDashboard" /></span> Dashboard
              </Link>
              <Link className={active("/admin/payments") ? "active" : ""} href="/admin/payments" onClick={() => setOpen(false)}>
                <span className="nav-ico"><NavIcon name="approvals" /></span> Payment approvals
              </Link>
              <Link className={active("/admin/customers") ? "active" : ""} href="/admin/customers" onClick={() => setOpen(false)}>
                <span className="nav-ico"><NavIcon name="customers" /></span> Customers
              </Link>
              <Link className={active("/admin/pricing") ? "active" : ""} href="/admin/pricing" onClick={() => setOpen(false)}>
                <span className="nav-ico"><NavIcon name="pricing" /></span> Country pricing
              </Link>
              <Link className={active("/admin/accounts") ? "active" : ""} href="/admin/accounts" onClick={() => setOpen(false)}>
                <span className="nav-ico"><NavIcon name="accounts" /></span> Payment accounts
              </Link>
              <Link className={active("/admin/audit") ? "active" : ""} href="/admin/audit" onClick={() => setOpen(false)}>
                <span className="nav-ico"><NavIcon name="audit" /></span> Audit log
              </Link>
              <Link className={active("/admin/settings") ? "active" : ""} href="/admin/settings" onClick={() => setOpen(false)}>
                <span className="nav-ico"><NavIcon name="settings" /></span> Settings
              </Link>
              <Link className={active("/admin/security") ? "active" : ""} href="/admin/security" onClick={() => setOpen(false)}>
                <span className="nav-ico"><NavIcon name="security" /></span> Security &amp; 2FA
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
