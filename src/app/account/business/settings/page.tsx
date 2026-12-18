"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { BusinessSettings, BusinessPaymentAccount } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";
import { isValidTimeZone, resolveWorkspaceTimeZone } from "@/lib/business/dates";

const WORKSPACE_TIMEZONES = [
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Riyadh",
  "America/New_York",
  "America/Toronto",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Australia/Sydney",
  "UTC",
];

function BusinessSettingsPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner"; country_code?: string | null } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [paymentAccounts, setPaymentAccounts] = useState<BusinessPaymentAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // True only once Migration 0010 has added business_settings.timezone.
  const [timezoneSupported, setTimezoneSupported] = useState(false);
  const [activeTab, setActiveTab] = useState<"business" | "payments">("business");
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);

  const [formData, setFormData] = useState({
    business_name: "",
    business_address: "",
    phone: "",
    email: "",
    website: "",
    tax_registration_number: "",
    business_registration_number: "",
    authorised_signatory_name: "",
    authorised_signatory_title: "",
    default_currency: "PKR",
    timezone: "Asia/Karachi",
    invoice_prefix: "INV",
    tax_enabled: true,
    default_tax_percentage: 0,
  });

  const [paymentFormData, setPaymentFormData] = useState({
    method: "bank_transfer" as "bank_transfer" | "easypaisa" | "tron",
    label: "",
    account_title: "",
    account_number: "",
    bank_name: "",
    iban: "",
    swift: "",
    bank_address: "",
    easypaisa_account_holder: "",
    easypaisa_mobile_number: "",
    tron_wallet_address: "",
    currencies: [] as string[],
    instructions: "",
    is_active: true,
    sort_order: 0,
  });

  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);

  useEffect(() => {
    async function loadData() {
      const supabase = createClient();
      
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        window.location.href = "/login";
        return;
      }

      // Get profile
      const { data: profileData } = await supabase
        .from("profiles")
        .select("full_name, company_name, email, role, country_code")
        .eq("id", user.id)
        .maybeSingle();

      if (profileData) {
        setProfile(profileData as any);
      }

      // Get subscription
      const { data: subData } = await supabase
        .from("subscriptions")
        .select("plan, status, expires_at")
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();

      if (subData) {
        setSubscription(subData as any);
      }

      // Get business settings
      const { data: settingsData } = await supabase
        .from("business_settings")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();

      if (settingsData) {
        setSettings(settingsData as any);
        const hasTimezone = Object.prototype.hasOwnProperty.call(settingsData, "timezone");
        setTimezoneSupported(hasTimezone);
        const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
        setFormData({
          business_name: settingsData.business_name,
          business_address: settingsData.business_address || "",
          phone: settingsData.phone || "",
          email: settingsData.email || "",
          website: settingsData.website || "",
          tax_registration_number: settingsData.tax_registration_number || "",
          business_registration_number: settingsData.business_registration_number || "",
          authorised_signatory_name: settingsData.authorised_signatory_name || "",
          authorised_signatory_title: settingsData.authorised_signatory_title || "",
          default_currency: settingsData.default_currency,
          timezone: (settingsData as { timezone?: string | null }).timezone
            || resolveWorkspaceTimeZone({
              currency: settingsData.default_currency,
              userCountryCode: profileData?.country_code,
            })
            || browserTz || "UTC",
          invoice_prefix: settingsData.invoice_prefix,
          tax_enabled: settingsData.tax_enabled,
          default_tax_percentage: settingsData.default_tax_percentage,
        });
      }

      // Get payment accounts
      const { data: accountsData } = await supabase
        .from("business_payment_accounts")
        .select("*")
        .eq("user_id", user.id)
        .order("sort_order", { ascending: true });

      if (accountsData) {
        setPaymentAccounts(accountsData as any);
      }

      setLoading(false);
    }

    loadData();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) throw new Error("Not authenticated");

      if (settings) {
        // Update existing. Include timezone only when the column exists
        // (Migration 0010); otherwise this save keeps working unchanged.
        const { timezone, ...rest } = formData;
        if (timezoneSupported && !isValidTimeZone(timezone)) {
          throw new Error("Please select a valid workspace timezone");
        }
        const updatePayload: Record<string, unknown> = {
          ...rest,
          updated_at: new Date().toISOString(),
        };
        if (timezoneSupported) updatePayload.timezone = timezone;
        const { error } = await supabase
          .from("business_settings")
          .update(updatePayload)
          .eq("user_id", user.id);

        if (error) throw error;
      } else {
        // Create new. Include timezone only when the 0010 column exists so the
        // form still works on pre-migration staging.
        const { timezone, ...rest } = formData;
        if (timezoneSupported && !isValidTimeZone(timezone)) {
          throw new Error("Please select a valid workspace timezone");
        }
        const { error } = await supabase
          .from("business_settings")
          .insert({
            user_id: user.id,
            ...rest,
            ...(timezoneSupported ? { timezone } : {}),
          });

        if (error) throw error;
      }

      setMessage({ text: "Business settings saved successfully", type: "success" });
      // Reload settings
      const { data: updatedSettings } = await supabase
        .from("business_settings")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();
      if (updatedSettings) setSettings(updatedSettings as any);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to save settings", type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) throw new Error("Not authenticated");

      // Get business settings ID
      const { data: bizSettings } = await supabase
        .from("business_settings")
        .select("id")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!bizSettings) throw new Error("Business settings not configured");

      const payload = {
        ...paymentFormData,
        user_id: user.id,
        business_settings_id: bizSettings.id,
        currencies: paymentFormData.currencies.length > 0 ? paymentFormData.currencies : ["PKR"],
      };

      if (editingPaymentId) {
        const { error } = await supabase
          .from("business_payment_accounts")
          .update({
            ...payload,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingPaymentId)
          .eq("user_id", user.id);

        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("business_payment_accounts")
          .insert(payload);

        if (error) throw error;
      }

      setMessage({ text: editingPaymentId ? "Payment account updated" : "Payment account added", type: "success" });
      resetPaymentForm();
      // Reload accounts
      const { data: accountsData } = await supabase
        .from("business_payment_accounts")
        .select("*")
        .eq("user_id", user.id)
        .order("sort_order", { ascending: true });
      if (accountsData) setPaymentAccounts(accountsData as any);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to save payment account", type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleEditPayment = (account: BusinessPaymentAccount) => {
    setEditingPaymentId(account.id);
    setPaymentFormData({
      method: account.method,
      label: account.label,
      account_title: account.account_title || "",
      account_number: account.account_number || "",
      bank_name: account.bank_name || "",
      iban: account.iban || "",
      swift: account.swift || "",
      bank_address: account.bank_address || "",
      easypaisa_account_holder: account.easypaisa_account_holder || "",
      easypaisa_mobile_number: account.easypaisa_mobile_number || "",
      tron_wallet_address: account.tron_wallet_address || "",
      currencies: account.currencies || [],
      instructions: account.instructions || "",
      is_active: account.is_active,
      sort_order: account.sort_order,
    });
    setActiveTab("payments");
  };

  const handleDeletePayment = async (id: string) => {
    if (!confirm("Are you sure you want to delete this payment account?")) return;

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("business_payment_accounts")
        .delete()
        .eq("id", id)
        .eq("user_id", user?.id);

      if (error) throw error;

      setMessage({ text: "Payment account deleted", type: "success" });
      setPaymentAccounts(paymentAccounts.filter(a => a.id !== id));
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to delete", type: "error" });
    }
  };

  const resetPaymentForm = () => {
    setEditingPaymentId(null);
    setPaymentFormData({
      method: "bank_transfer",
      label: "",
      account_title: "",
      account_number: "",
      bank_name: "",
      iban: "",
      swift: "",
      bank_address: "",
      easypaisa_account_holder: "",
      easypaisa_mobile_number: "",
      tron_wallet_address: "",
      currencies: [],
      instructions: "",
      is_active: true,
      sort_order: 0,
    });
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Business Settings"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="Business Settings"
      subtitle="Configure your business profile and payment accounts"
    >
      {message && (
        <div className={`alert alert-${message.type}`} style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      <div className="tabs" style={{ marginBottom: 20 }}>
        <button 
          className={activeTab === "business" ? "active" : ""} 
          onClick={() => setActiveTab("business")}
        >
          Business Profile
        </button>
        <button 
          className={activeTab === "payments" ? "active" : ""} 
          onClick={() => setActiveTab("payments")}
        >
          Payment Accounts
        </button>
      </div>

      {activeTab === "business" && (
        <form onSubmit={handleSubmit} className="form">
          <div className="form-section">
            <h3>Business Information</h3>
            <div className="form-row">
              <div className="form-group">
                <label>Business Name *</label>
                <input
                  type="text"
                  name="business_name"
                  value={formData.business_name}
                  onChange={(e) => setFormData({ ...formData, business_name: e.target.value })}
                  required
                />
              </div>
              <div className="form-group">
                <label>Default Currency</label>
                <select
                  name="default_currency"
                  value={formData.default_currency}
                  onChange={(e) => setFormData({ ...formData, default_currency: e.target.value })}
                >
                  <option value="PKR">PKR - Pakistani Rupee</option>
                  <option value="USD">USD - US Dollar</option>
                  <option value="AED">AED - UAE Dirham</option>
                  <option value="SAR">SAR - Saudi Riyal</option>
                  <option value="EUR">EUR - Euro</option>
                  <option value="GBP">GBP - British Pound</option>
                </select>
              </div>
              <div className="form-group">
                <label>Workspace Timezone</label>
                <select
                  name="timezone"
                  value={formData.timezone}
                  onChange={(e) => setFormData({ ...formData, timezone: e.target.value })}
                  disabled={!timezoneSupported}
                >
                  {Array.from(new Set([formData.timezone, ...WORKSPACE_TIMEZONES].filter(Boolean))).map((tz) => (
                    <option key={tz} value={tz}>{tz}</option>
                  ))}
                </select>
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  {timezoneSupported
                    ? "Used for payment dates and \"today\" defaults. Takes priority over profile country and invoice currency."
                    : "Workspace timezone becomes editable after database migration 0010 is approved and applied."}
                </span>
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Business Address</label>
                <textarea
                  name="business_address"
                  value={formData.business_address}
                  onChange={(e) => setFormData({ ...formData, business_address: e.target.value })}
                  rows={3}
                />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Phone</label>
                <input
                  type="tel"
                  name="phone"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Email</label>
                <input
                  type="email"
                  name="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Website</label>
                <input
                  type="url"
                  name="website"
                  value={formData.website}
                  onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="form-section">
            <h3>Registration Details</h3>
            <div className="form-row">
              <div className="form-group">
                <label>Tax Registration Number</label>
                <input
                  type="text"
                  name="tax_registration_number"
                  value={formData.tax_registration_number}
                  onChange={(e) => setFormData({ ...formData, tax_registration_number: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Business Registration Number</label>
                <input
                  type="text"
                  name="business_registration_number"
                  value={formData.business_registration_number}
                  onChange={(e) => setFormData({ ...formData, business_registration_number: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="form-section">
            <h3>Authorised Signatory</h3>
            <div className="form-row">
              <div className="form-group">
                <label>Name</label>
                <input
                  type="text"
                  name="authorised_signatory_name"
                  value={formData.authorised_signatory_name}
                  onChange={(e) => setFormData({ ...formData, authorised_signatory_name: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Title</label>
                <input
                  type="text"
                  name="authorised_signatory_title"
                  value={formData.authorised_signatory_title}
                  onChange={(e) => setFormData({ ...formData, authorised_signatory_title: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="form-section">
            <h3>Invoice Settings</h3>
            <div className="form-row">
              <div className="form-group">
                <label>Invoice Prefix</label>
                <input
                  type="text"
                  name="invoice_prefix"
                  value={formData.invoice_prefix}
                  onChange={(e) => setFormData({ ...formData, invoice_prefix: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label>Invoice Counter (Next: {settings ? settings.invoice_counter + 1 : 1})</label>
                <input type="number" disabled />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group checkbox-group">
                <label>
                  <input
                    type="checkbox"
                    name="tax_enabled"
                    checked={formData.tax_enabled}
                    onChange={(e) => setFormData({ ...formData, tax_enabled: e.target.checked })}
                  />
                  Enable Tax by Default
                </label>
              </div>
              <div className="form-group">
                <label>Default Tax %</label>
                <input
                  type="number"
                  name="default_tax_percentage"
                  value={formData.default_tax_percentage}
                  onChange={(e) => setFormData({ ...formData, default_tax_percentage: parseFloat(e.target.value) || 0 })}
                  step="0.01"
                  min="0"
                  max="100"
                />
              </div>
            </div>
          </div>

          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : settings ? "Update Settings" : "Create Settings"}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => window.history.back()}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {activeTab === "payments" && (
        <div>
          <div className="section-header" style={{ marginBottom: 20 }}>
            <h3>Business Payment Accounts</h3>
            <p className="text-muted">
              These are your business receiving accounts for customer payments. 
              They are separate from your CargoFlow subscription payment methods.
            </p>
          </div>

          <form onSubmit={handlePaymentSubmit} className="form" style={{ maxWidth: 800 }}>
            <div className="form-row">
              <div className="form-group">
                <label>Payment Method *</label>
                <select
                  name="method"
                  value={paymentFormData.method}
                  onChange={(e) => setPaymentFormData({ ...paymentFormData, method: e.target.value as any })}
                >
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="easypaisa">Easypaisa</option>
                  <option value="tron">TRON (TRX)</option>
                </select>
              </div>
              <div className="form-group">
                <label>Label *</label>
                <input
                  type="text"
                  name="label"
                  value={paymentFormData.label}
                  onChange={(e) => setPaymentFormData({ ...paymentFormData, label: e.target.value })}
                  placeholder="e.g., Main Bank Account"
                  required
                />
              </div>
            </div>

            {paymentFormData.method === "bank_transfer" && (
              <div className="form-section">
                <h4>Bank Transfer Details</h4>
                <div className="form-row">
                  <div className="form-group">
                    <label>Account Title</label>
                    <input
                      type="text"
                      name="account_title"
                      value={paymentFormData.account_title}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, account_title: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Account Number</label>
                    <input
                      type="text"
                      name="account_number"
                      value={paymentFormData.account_number}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, account_number: e.target.value })}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Bank Name</label>
                    <input
                      type="text"
                      name="bank_name"
                      value={paymentFormData.bank_name}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, bank_name: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>IBAN</label>
                    <input
                      type="text"
                      name="iban"
                      value={paymentFormData.iban}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, iban: e.target.value })}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>SWIFT/BIC</label>
                    <input
                      type="text"
                      name="swift"
                      value={paymentFormData.swift}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, swift: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Bank Address</label>
                    <input
                      type="text"
                      name="bank_address"
                      value={paymentFormData.bank_address}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, bank_address: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

            {paymentFormData.method === "easypaisa" && (
              <div className="form-section">
                <h4>Easypaisa Details</h4>
                <div className="form-row">
                  <div className="form-group">
                    <label>Account Holder Name</label>
                    <input
                      type="text"
                      name="easypaisa_account_holder"
                      value={paymentFormData.easypaisa_account_holder}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, easypaisa_account_holder: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Mobile Number</label>
                    <input
                      type="tel"
                      name="easypaisa_mobile_number"
                      value={paymentFormData.easypaisa_mobile_number}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, easypaisa_mobile_number: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

            {paymentFormData.method === "tron" && (
              <div className="form-section">
                <h4>TRON (TRX) Wallet</h4>
                <div className="form-row">
                  <div className="form-group">
                    <label>Wallet Address</label>
                    <input
                      type="text"
                      name="tron_wallet_address"
                      value={paymentFormData.tron_wallet_address}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, tron_wallet_address: e.target.value })}
                      placeholder="T..."
                    />
                  </div>
                </div>
                <p className="text-muted">
                  Only TRX (TRC10) on TRON Mainnet is supported. 
                  USDT and other TRC20 tokens are not accepted.
                </p>
              </div>
            )}

            <div className="form-section">
              <h4>Common Settings</h4>
              <div className="form-row">
                <div className="form-group">
                  <label>Accepted Currencies</label>
                  <div className="currency-checkboxes">
                    {["PKR", "USD", "AED", "SAR", "EUR", "GBP"].map(currency => (
                      <label key={currency} className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={paymentFormData.currencies.includes(currency)}
                          onChange={(e) => {
                            const newCurrencies = e.target.checked
                              ? [...paymentFormData.currencies, currency]
                              : paymentFormData.currencies.filter(c => c !== currency);
                            setPaymentFormData({ ...paymentFormData, currencies: newCurrencies });
                          }}
                        />
                        {currency}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="form-group">
                  <label>Sort Order</label>
                  <input
                    type="number"
                    name="sort_order"
                    value={paymentFormData.sort_order}
                    onChange={(e) => setPaymentFormData({ ...paymentFormData, sort_order: parseInt(e.target.value) || 0 })}
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Instructions for Customer</label>
                  <textarea
                    name="instructions"
                    value={paymentFormData.instructions}
                    onChange={(e) => setPaymentFormData({ ...paymentFormData, instructions: e.target.value })}
                    rows={3}
                    placeholder="Payment instructions that will appear on invoices..."
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group checkbox-group">
                  <label>
                    <input
                      type="checkbox"
                      checked={paymentFormData.is_active}
                      onChange={(e) => setPaymentFormData({ ...paymentFormData, is_active: e.target.checked })}
                    />
                    Active
                  </label>
                </div>
              </div>
            </div>

            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : editingPaymentId ? "Update Account" : "Add Account"}
              </button>
              {editingPaymentId && (
                <button type="button" className="btn btn-secondary" onClick={resetPaymentForm}>
                  Cancel Edit
                </button>
              )}
            </div>
          </form>

          {paymentAccounts.length > 0 && (
            <div className="section" style={{ marginTop: 40 }}>
              <h3>Existing Payment Accounts</h3>
              <div className="table-responsive">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Method</th>
                      <th>Label</th>
                      <th>Details</th>
                      <th>Currencies</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paymentAccounts.map((account) => (
                      <tr key={account.id}>
                        <td>
                          <span className="method-badge">{account.method}</span>
                        </td>
                        <td>{account.label}</td>
                        <td>
                          {account.method === "bank_transfer" && `${account.bank_name} - ${account.account_number}`}
                          {account.method === "easypaisa" && `${account.easypaisa_account_holder} - ${account.easypaisa_mobile_number}`}
                          {account.method === "tron" && account.tron_wallet_address?.slice(0, 20) + "..."}
                        </td>
                        <td>
                          {(account.currencies || []).join(", ") || "PKR"}
                        </td>
                        <td>
                          <StatusBadge status={account.is_active ? "active" : "inactive"} />
                        </td>
                        <td>
                          <button className="btn btn-sm" onClick={() => handleEditPayment(account)}>Edit</button>
                          <button className="btn btn-sm btn-danger" onClick={() => handleDeletePayment(account.id)}>Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </DashboardShell>
  );
}

export default function BusinessSettingsPage() {
  return (
    <SubscriptionGate title="Business Settings">
      <BusinessSettingsPageInner />
    </SubscriptionGate>
  );
}
