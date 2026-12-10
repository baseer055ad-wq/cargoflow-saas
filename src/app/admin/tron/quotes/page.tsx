"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import type { TronPaymentQuote } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDate, formatMoney } from "@/lib/utils";

export default function TronQuotesPage() {
  const [quotes, setQuotes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [filterStatus, setFilterStatus] = useState<"all" | "pending" | "paid" | "expired" | "cancelled">("all");
  const [selectedQuote, setSelectedQuote] = useState<any | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    loadQuotes();
  }, [filterStatus]);

  const loadQuotes = async () => {
    const supabase = createClient();
    let query = supabase
      .from("tron_payment_quotes")
      .select("*, payments!inner(*), profiles!payments_user_id_fkey(full_name, company_name, email)")
      .order("created_at", { ascending: false })
      .limit(100);

    if (filterStatus !== "all") {
      query = query.eq("status", filterStatus);
    }

    const { data } = await query;
    if (data) setQuotes(data);
    setLoading(false);
  };

  const handleVerify = async (quote: any) => {
    const txId = prompt(`Enter TRX Transaction ID for quote ${quote.id.slice(0,8)}...:`);
    if (!txId) return;

    const confirmVerify = confirm(
      `Verify payment?\n\nQuote: ${quote.id}\nCustomer: ${quote.payments?.profiles?.company_name || quote.payments?.profiles?.full_name}\nAmount: ${quote.amount_trx.toFixed(8)} TRX\nTXID: ${txId}\n\nConfirm you have verified this on Tronscan/Trongrid:`
    );
    if (!confirmVerify) return;

    setVerifying(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();

      // Verify TXID not already used
      const { data: existing } = await supabase
        .from("tron_payment_quotes")
        .select("id")
        .eq("tx_id", txId)
        .maybeSingle();

      if (existing) {
        setMessage({ text: "This TXID is already used for another quote", type: "error" });
        setVerifying(false);
        return;
      }

      // Also check invoice payments
      const { data: existingInvoice } = await supabase
        .from("invoice_payments")
        .select("id")
        .eq("tron_tx_id", txId)
        .maybeSingle();

      if (existingInvoice) {
        setMessage({ text: "This TXID is already used for an invoice payment", type: "error" });
        setVerifying(false);
        return;
      }

      // Update quote as paid
      const { error } = await supabase
        .from("tron_payment_quotes")
        .update({
          status: "paid",
          tx_id: txId,
          verified_at: new Date().toISOString(),
          verified_by: user?.id,
          verification_notes: "Manually verified by admin on " + new Date().toLocaleString(),
        })
        .eq("id", quote.id);

      if (error) throw error;

      // Also update the linked subscription payment
      await supabase
        .from("payments")
        .update({ status: "verified", verified_at: new Date().toISOString() })
        .eq("id", quote.subscription_payment_id);

      setMessage({ text: "Quote verified and payment approved", type: "success" });
      loadQuotes();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to verify", type: "error" });
    }
    setVerifying(false);
  };

  const handleReject = async (quote: any) => {
    const reason = prompt(`Reject quote ${quote.id.slice(0,8)}...? Enter reason:`);
    if (!reason) return;

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();

      const { error } = await supabase
        .from("tron_payment_quotes")
        .update({
          status: "cancelled",
          verified_at: new Date().toISOString(),
          verified_by: user?.id,
          verification_notes: `Rejected: ${reason}`,
        })
        .eq("id", quote.id);

      if (error) throw error;

      // Also update the linked subscription payment
      await supabase
        .from("payments")
        .update({ status: "rejected" })
        .eq("id", quote.subscription_payment_id);

      setMessage({ text: "Quote rejected", type: "success" });
      loadQuotes();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to reject", type: "error" });
    }
  };

  const handleViewOnTronscan = (txId: string) => {
    window.open(`https://tronscan.org/#/transaction/${txId}`, "_blank");
  };

  const handleViewWallet = (address: string) => {
    window.open(`https://tronscan.org/#/address/${address}`, "_blank");
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "owner" }}
        title="TRX Payment Quotes"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={{ full_name: "Admin", company_name: "", email: "", role: "owner" }}
      title="TRX Payment Quotes"
      subtitle="Manage and verify TRX subscription payments. Manual blockchain verification required."
      actions={
        <div style={{ display: "flex", gap: 8 }}>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as any)}
            className="btn btn-secondary btn-sm"
            style={{ padding: "6px 12px" }}
          >
            <option value="all">All</option>
            <option value="pending">Pending</option>
            <option value="paid">Paid/Verified</option>
            <option value="expired">Expired</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
      }
    >
      {message && <div className={`alert ${message.type}`}>{message.text}</div>}

      <div className="dash-card">
        {quotes.length === 0 ? (
          <div className="empty-state">
            <b>No TRX quotes found</b>
            {filterStatus !== "all" && <p>Try changing the filter.</p>}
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
                  <th>Rate (1 USD = TRX)</th>
                  <th>Status</th>
                  <th>Expires</th>
                  <th>TXID</th>
                  <th>Verified</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((quote) => (
                  <tr key={quote.id}>
                    <td>{formatDate(quote.created_at, true)}</td>
                    <td>
                      <b>{quote.payments?.profiles?.company_name || quote.payments?.profiles?.full_name || "Customer"}</b>
                      <small>{quote.payments?.profiles?.email}</small>
                    </td>
                    <td>{quote.payments?.plan === "monthly" ? "Monthly" : "Yearly"}</td>
                    <td className="num">{formatMoney(quote.amount_usd, "USD")}</td>
                    <td className="num" style={{ fontFamily: "monospace" }}>{quote.amount_trx.toFixed(8)} TRX</td>
                    <td className="num">{quote.exchange_rate.toFixed(6)}</td>
                    <td>
                      <StatusBadge status={quote.status} />
                    </td>
                    <td>
                      <StatusBadge status={new Date(quote.expires_at) < new Date() ? "expired" : "active"} />
                      <small>{formatDate(quote.expires_at, true)}</small>
                    </td>
                    <td style={{ fontFamily: "monospace", fontSize: 12 }}>
                      {quote.tx_id ? (
                        <>
                          {quote.tx_id.slice(0, 20)}...
                          {quote.tx_id && (
                            <button
                              className="btn btn-sm btn-secondary"
                              style={{ marginLeft: 8, padding: "2px 8px", fontSize: 11 }}
                              onClick={() => handleViewOnTronscan(quote.tx_id)}
                            >
                              View
                            </button>
                          )}
                        </>
                      ) : "—"}
                    </td>
                    <td>
                      {quote.verified_at ? (
                        <>
                          <div>{formatDate(quote.verified_at, true)}</div>
                          <small>{quote.verification_notes?.split(" ")[0] || "Admin"}</small>
                        </>
                      ) : (
                        <span className="text-muted">Pending</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 4 }}>
                        {quote.status === "pending" && new Date(quote.expires_at) > new Date() && (
                          <>
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={() => handleVerify(quote)}
                              disabled={verifying}
                              style={{ padding: "4px 10px", fontSize: 12 }}
                            >
                              {verifying ? "..." : "Verify"}
                            </button>
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => handleReject(quote)}
                              style={{ padding: "4px 10px", fontSize: 12 }}
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {quote.receiving_address && (
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleViewWallet(quote.receiving_address)}
                            style={{ padding: "4px 10px", fontSize: 12 }}
                          >
                            Wallet
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Verification Guide */}
        <details style={{ marginTop: 24, padding: 16, background: "#f5f5f5", borderRadius: 8 }}>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>🔍 TRX Verification Guide</summary>
          <div style={{ marginTop: 12, fontSize: 13, lineHeight: 1.6, color: "#555" }}>
            <ol style={{ paddingLeft: 20 }}>
              <li><strong>Copy the TXID</strong> from the quote and open <a href="https://tronscan.org" target="_blank" rel="noopener noreferrer">Tronscan</a> or <a href="https://trongrid.io" target="_blank" rel="noopener noreferrer">Trongrid</a>.</li>
              <li><strong>Search the TXID</strong> — confirm the transaction exists on TRON Mainnet.</li>
              <li><strong>Verify the receiving address</strong> matches the wallet address shown in the quote.</li>
              <li><strong>Confirm the asset is TRX</strong> — not TRC20 USDT, BTT, or any other token.</li>
              <li><strong>Check the amount</strong> — should match the quoted TRX amount (small fee tolerance OK).</li>
              <li><strong>Check confirmations</strong> — wait for at least 19 confirmations (instant on TRON).</li>
              <li><strong>Ensure TXID is unique</strong> — not used for any other payment in our system.</li>
              <li><strong>Click "Verify"</strong> and enter the TXID to approve the subscription.</li>
            </ol>
            <p style={{ marginTop: 12, padding: 12, background: "#fff3e0", borderRadius: 4, borderLeft: "4px solid #ff9800" }}>
              <strong>⚠️ Never approve based on screenshots alone.</strong> Always verify on the blockchain explorer.
              A screenshot can be faked; the blockchain cannot.
            </p>
          </div>
        </details>
      </div>
    </DashboardShell>
  );
}