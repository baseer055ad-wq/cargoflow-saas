"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import type { TronWalletConfig } from "@/lib/types";
import { formatDate } from "@/lib/utils";

export default function TronWalletPage() {
  const [wallet, setWallet] = useState<TronWalletConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [formData, setFormData] = useState({
    wallet_address: "",
    is_active: true,
  });

  useEffect(() => {
    loadWallet();
  }, []);

  const loadWallet = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { window.location.href = "/login"; return; }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (profile?.role !== "admin") {
      window.location.href = "/account";
      return;
    }

    const { data } = await supabase
      .from("tron_wallet_config")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (data) {
      setWallet(data as TronWalletConfig);
      setFormData({ wallet_address: data.wallet_address, is_active: data.is_active });
    }
    setLoading(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.wallet_address.trim()) {
      setMessage({ text: "Wallet address is required", type: "error" });
      return;
    }
    // Basic TRON address validation
    if (!formData.wallet_address.startsWith("T") || formData.wallet_address.length !== 34) {
      setMessage({ text: "Invalid TRON address format (must start with T, 34 chars)", type: "error" });
      return;
    }

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("tron_wallet_config")
        .upsert({
          wallet_address: formData.wallet_address,
          is_active: formData.is_active,
          network: "TRON Mainnet",
          cryptocurrency: "TRX",
          updated_by: user?.id,
        });

      if (error) throw error;

      setMessage({ text: wallet ? "Wallet updated" : "Wallet created", type: "success" });
      setShowModal(false);
      loadWallet();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to save wallet", type: "error" });
    }
  };

  const handleDeactivate = async (id: string) => {
    if (!confirm("Deactivate this wallet? It will no longer be used for new payment quotes.")) return;

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("tron_wallet_config")
        .update({ is_active: false, updated_by: user?.id })
        .eq("id", id);

      if (error) throw error;

      setMessage({ text: "Wallet deactivated", type: "success" });
      loadWallet();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to deactivate", type: "error" });
    }
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "owner" }}
        title="TRON Wallet Management"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={{ full_name: "Admin", company_name: "", email: "", role: "owner" }}
      title="TRON Wallet Management"
      subtitle="Configure the TRX receiving address for subscription payments. Only TRX on TRON Mainnet is accepted."
      actions={
        <button className="btn btn-primary" onClick={() => { setFormData({ wallet_address: "", is_active: true }); setShowModal(true); }}>
          {wallet ? "Update Wallet" : "Create Wallet"}
        </button>
      }
    >
      {message && <div className={`alert ${message.type}`}>{message.text}</div>}

      <div className="dash-card" style={{ marginBottom: 24 }}>
        <h2>Current Configuration</h2>
        {wallet ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
            <div className="stat-card">
              <div>
                <small>Receiving Address</small>
                <strong style={{ wordBreak: "break-all", fontFamily: "monospace", fontSize: 16 }}>
                  {wallet.wallet_address}
                </strong>
                <em>{wallet.network} · {wallet.cryptocurrency}</em>
              </div>
              <span className="stat-ico">⛓</span>
            </div>
            <div className="stat-card">
              <div>
                <small>Status</small>
                <strong>
                  <span className={`status-badge ${wallet.is_active ? "active" : "inactive"}`}>
                    {wallet.is_active ? "Active" : "Inactive"}
                  </span>
                </strong>
                <em>Updated {formatDate(wallet.updated_at)}</em>
              </div>
              <span className="stat-ico">{wallet.is_active ? "✓" : "✕"}</span>
            </div>
            <div className="stat-card">
              <div>
                <small>Created</small>
                <strong>{formatDate(wallet.created_at)}</strong>
                <em>By {wallet.updated_by || "System"}</em>
              </div>
              <span className="stat-ico">📅</span>
            </div>
          </div>
        ) : (
          <div className="alert warn">
            <strong>No wallet configured.</strong> Click "Create Wallet" to set up the TRON receiving address.
          </div>
        )}
      </div>

      {/* Important Notes */}
      <div className="dash-card" style={{ marginBottom: 24, background: "#fff3e0", borderLeft: "4px solid #ff9800" }}>
        <h3 style={{ margin: "0 0 12px", color: "#e65100" }}>⚠️ Important Configuration Notes</h3>
        <ul style={{ margin: 0, paddingLeft: 20, color: "#5d4037" }}>
          <li><strong>Only TRX on TRON Mainnet</strong> — Do not accept TRC20 USDT, BTT, or any other tokens.</li>
          <li><strong>Manual verification required</strong> — Admins must verify each transaction on Tronscan/Trongrid before approving.</li>
          <li><strong>Address format</strong> — TRON addresses start with "T" and are 34 characters long.</li>
          <li><strong>Audit trail</strong> — All wallet changes are logged with actor, timestamp, and old/new addresses.</li>
          <li><strong>Separate from business payments</strong> — This wallet is ONLY for CargoFlow subscription payments, NOT for customer invoice payments.</li>
        </ul>
      </div>

      {/* Audit Log */}
      <div className="dash-card">
        <h2>Audit Log</h2>
        <AuditLog />
      </div>

      {/* Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" style={{ maxWidth: "500px" }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{wallet ? "Update TRON Wallet" : "Create TRON Wallet"}</h3>
              <button className="modal-close" onClick={() => setShowModal(false)}>✕</button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body">
                <div className="form-group">
                  <label>TRON Wallet Address *</label>
                  <input
                    type="text"
                    name="wallet_address"
                    value={formData.wallet_address}
                    onChange={(e) => setFormData({ ...formData, wallet_address: e.target.value })}
                    placeholder="T..."
                    maxLength={34}
                    autoFocus
                  />
                  <small style={{ color: "var(--muted)" }}>
                    Must start with T, 34 characters. TRON Mainnet TRX only.
                  </small>
                </div>
                <div className="form-group">
                  <label>
                    <input
                      type="checkbox"
                      checked={formData.is_active}
                      onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                    />
                    Set as active receiving wallet
                  </label>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">{wallet ? "Update" : "Create"} Wallet</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}

// Separate component for audit log to avoid re-renders
function AuditLog() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadLogs();
  }, []);

  const loadLogs = async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from("tron_wallet_audit_log")
      .select("*, profiles!tron_wallet_audit_log_actor_id_fkey(full_name, email)")
      .order("created_at", { ascending: false })
      .limit(50);
    if (data) setLogs(data);
    setLoading(false);
  };

  if (loading) return <div className="loading">Loading audit log...</div>;

  if (logs.length === 0) return <div className="empty-state">No audit entries yet.</div>;

  return (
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
          {logs.map((entry) => (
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
  );
}