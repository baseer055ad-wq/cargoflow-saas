import type { Metadata } from "next";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TronPaymentQuote, TronWalletConfig, TronWalletAuditLog } from "@/lib/types";
import { formatDate, formatMoney, formatNumber } from "@/lib/utils";

export const metadata: Metadata = { title: "TRON Management" };
export const dynamic = "force-dynamic";

export default async function TronAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { profile } = await requireAdmin();
  const admin = createAdminClient();

  // Get wallet config
  const { data: walletConfig } = await admin
    .from("tron_wallet_config")
    .select("*")
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // Get pending quotes
  const { data: pendingQuotesData } = await admin
    .from("tron_payment_quotes")
    .select("*, payments!inner(*), profiles!payments_user_id_fkey(full_name, company_name, email)")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(10);

  // Get recent quotes
  const { data: recentQuotesData } = await admin
    .from("tron_payment_quotes")
    .select("*, payments!inner(*), profiles!payments_user_id_fkey(full_name, company_name, email)")
    .order("created_at", { ascending: false })
    .limit(20);

  // Get audit log
  const { data: auditData } = await admin
    .from("tron_wallet_audit_log")
    .select("*, profiles!tron_wallet_audit_log_actor_id_fkey(full_name, email)")
    .order("created_at", { ascending: false })
    .limit(20);

  const pendingQuotes = (pendingQuotesData || []) as any[];
  const recentQuotes = (recentQuotesData || []) as any[];
  const auditLog = (auditData || []) as any[];

  return (
    <DashboardShell
      profile={profile}
      title="TRON Payment Management"
      subtitle="Manage TRX payment quotes, wallet configuration and verification for subscription payments"
      actions={
        <Link className="btn btn-primary btn-sm" href="/admin/tron/quotes">
          View All Quotes
        </Link>
      }
    >
      {params.message ? <div className="alert success">{params.message}</div> : null}
      {params.error ? <div className="alert error">{params.error}</div> : null}

      {/* Wallet Configuration */}
      <div className="dash-card" style={{ marginBottom: 24 }}>
        <div className="dash-card-head">
          <div>
            <h2>TRON Wallet Configuration</h2>
            <p>Active receiving wallet for subscription payments. Only TRX on TRON Mainnet is accepted.</p>
          </div>
          <Link className="btn btn-secondary btn-sm" href="/admin/tron/wallet">
            Manage Wallet
          </Link>
        </div>

        {walletConfig ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 16 }}>
            <div className="stat-card">
              <div>
                <small>Receiving Address</small>
                <strong style={{ wordBreak: "break-all", fontFamily: "monospace" }}>
                  {walletConfig.wallet_address}
                </strong>
                <em>{walletConfig.network} · {walletConfig.cryptocurrency}</em>
              </div>
              <span className="stat-ico">⛓</span>
            </div>
            <div className="stat-card">
              <div>
                <small>Status</small>
                <strong>
                  <StatusBadge status={walletConfig.is_active ? "active" : "inactive"} />
                </strong>
                <em>Updated {formatDate(walletConfig.updated_at)}</em>
              </div>
              <span className="stat-ico">{walletConfig.is_active ? "✓" : "✕"}</span>
            </div>
          </div>
        ) : (
          <div className="alert warn">
            <strong>No active wallet configured.</strong> Go to <Link href="/admin/tron/wallet">Manage Wallet</Link> to set up the TRON receiving address.
          </div>
        )}
      </div>

      {/* Pending Quotes */}
      <div className="dash-card" style={{ marginBottom: 24 }}>
        <div className="dash-card-head">
          <div>
            <h2>Pending TRX Payment Verification</h2>
            <p>Quotes awaiting manual blockchain verification. Check transaction on Tronscan/Trongrid before approving.</p>
          </div>
        </div>

        {pendingQuotes.length === 0 ? (
          <div className="empty-state">
            <b>No pending TRX verifications</b>
            New subscription payment quotes will appear here.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Customer</th>
                  <th>Plan</th>
                  <th>USD Amount</th>
                  <th>TRX Amount</th>
                  <th>Rate</th>
                  <th>Expires</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingQuotes.map((quote) => (
                  <tr key={quote.id}>
                    <td>{formatDate(quote.created_at, true)}</td>
                    <td>
                      <b>{quote.payments?.profiles?.company_name || quote.payments?.profiles?.full_name || "Customer"}</b>
                      <small>{quote.payments?.profiles?.email}</small>
                    </td>
                    <td>{quote.payments?.plan === "monthly" ? "Monthly" : "Yearly"}</td>
                    <td className="num">{formatMoney(quote.amount_usd, "USD")}</td>
                    <td className="num" style={{ fontFamily: "monospace" }}>{quote.amount_trx.toFixed(8)} TRX</td>
                    <td className="num">1 USD = {quote.exchange_rate.toFixed(6)} TRX</td>
                    <td>
                      <StatusBadge status={new Date(quote.expires_at) < new Date() ? "expired" : "active"} />
                      <small>{formatDate(quote.expires_at, true)}</small>
                    </td>
                    <td>
                      <Link className="btn btn-primary btn-sm" href={`/admin/tron/quotes/${quote.id}`}>
                        Verify
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Quotes */}
      <div className="dash-card" style={{ marginBottom: 24 }}>
        <div className="dash-card-head">
          <div>
            <h2>Recent TRX Quotes</h2>
            <p>Latest subscription payment quotes across all statuses.</p>
          </div>
        </div>

        {recentQuotes.length === 0 ? (
          <div className="empty-state">No TRX quotes yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Customer</th>
                  <th>Plan</th>
                  <th>USD</th>
                  <th>TRX</th>
                  <th>Status</th>
                  <th>TXID</th>
                  <th>Verified</th>
                </tr>
              </thead>
              <tbody>
                {recentQuotes.map((quote) => (
                  <tr key={quote.id}>
                    <td>{formatDate(quote.created_at, true)}</td>
                    <td>
                      <b>{quote.payments?.profiles?.company_name || quote.payments?.profiles?.full_name || "Customer"}</b>
                      <small>{quote.payments?.profiles?.email}</small>
                    </td>
                    <td>{quote.payments?.plan === "monthly" ? "Monthly" : "Yearly"}</td>
                    <td className="num">{formatMoney(quote.amount_usd, "USD")}</td>
                    <td className="num" style={{ fontFamily: "monospace" }}>{quote.amount_trx.toFixed(8)} TRX</td>
                    <td>
                      <StatusBadge status={quote.status} />
                    </td>
                    <td style={{ fontFamily: "monospace", fontSize: 12 }}>
                      {quote.tx_id ? quote.tx_id.slice(0, 20) + "..." : "—"}
                    </td>
                    <td>
                      {quote.verified_at ? (
                        <>
                          <div>{formatDate(quote.verified_at, true)}</div>
                          <small>{quote.payments?.profiles?.full_name || "Admin"}</small>
                        </>
                      ) : (
                        <span className="text-muted">Pending</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Audit Log */}
      <div className="dash-card">
        <h2>Wallet Configuration Audit Log</h2>
        <p style={{ color: "var(--muted)", marginBottom: 16 }}>All changes to the TRON receiving wallet address.</p>

        {auditLog.length === 0 ? (
          <div className="empty-state">No audit entries yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Old Address</th>
                  <th>New Address</th>
                </tr>
              </thead>
              <tbody>
                {auditLog.map((entry) => (
                  <tr key={entry.id}>
                    <td>{formatDate(entry.created_at, true)}</td>
                    <td>
                      <b>{entry.profiles?.full_name || entry.actor_id}</b>
                      <small>{entry.profiles?.email}</small>
                    </td>
                    <td>
                      <span className="badge" style={{ textTransform: "capitalize" }}>
                        {entry.action}
                      </span>
                    </td>
                    <td style={{ fontFamily: "monospace", fontSize: 12 }}>
                      {entry.old_address ? entry.old_address.slice(0, 20) + "..." : "—"}
                    </td>
                    <td style={{ fontFamily: "monospace", fontSize: 12 }}>
                      {entry.new_address ? entry.new_address.slice(0, 20) + "..." : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}