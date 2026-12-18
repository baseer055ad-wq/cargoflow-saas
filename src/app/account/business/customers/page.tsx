"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { BusinessCustomer } from "@/lib/types";
import { formatMoney } from "@/lib/utils";

function CustomersPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [customers, setCustomers] = useState<BusinessCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<BusinessCustomer | null>(null);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);

  const [formData, setFormData] = useState({
    customer_name: "",
    company_name: "",
    address: "",
    city: "",
    country: "",
    phone: "",
    email: "",
    customer_reference: "",
    tax_registration: "",
    notes: "",
    is_favorite: false,
    party_id: "",
  });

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
        .select("full_name, company_name, email, role")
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

      // Get customers
      const { data: customersData } = await supabase
        .from("business_customers")
        .select("*")
        .eq("user_id", user.id)
        .order("customer_name", { ascending: true });

      if (customersData) {
        setCustomers(customersData as any);
      }

      setLoading(false);
    }

    loadData();
  }, []);

  const resetForm = () => {
    setFormData({
      customer_name: "",
      company_name: "",
      address: "",
      city: "",
      country: "",
      phone: "",
      email: "",
      customer_reference: "",
      tax_registration: "",
      notes: "",
      is_favorite: false,
      party_id: "",
    });
    setEditingCustomer(null);
  };

  const openModal = (customer?: BusinessCustomer) => {
    if (customer) {
      setEditingCustomer(customer);
      setFormData({
        customer_name: customer.customer_name,
        company_name: customer.company_name || "",
        address: customer.address || "",
        city: customer.city || "",
        country: customer.country || "",
        phone: customer.phone || "",
        email: customer.email || "",
        customer_reference: customer.customer_reference || "",
        tax_registration: customer.tax_registration || "",
        notes: customer.notes || "",
        is_favorite: customer.is_favorite,
        party_id: customer.party_id || "",
      });
    } else {
      resetForm();
    }
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    resetForm();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!formData.customer_name.trim()) {
      setMessage({ text: "Customer name is required", type: "error" });
      return;
    }

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      // Get business settings
      const { data: settings } = await supabase
        .from("business_settings")
        .select("id")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!settings) throw new Error("Business settings not configured");

      let result;
      if (editingCustomer) {
        const { error } = await supabase
          .from("business_customers")
          .update({
            ...formData,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingCustomer.id)
          .eq("user_id", user.id);

        if (error) throw error;
        result = { ...editingCustomer, ...formData };
      } else {
        const { data, error } = await supabase
          .from("business_customers")
          .insert({
            user_id: user.id,
            business_settings_id: settings.id,
            ...formData,
          })
          .select()
          .single();

        if (error) throw error;
        result = data;
      }

      setMessage({ text: editingCustomer ? "Customer updated" : "Customer created", type: "success" });
      closeModal();
      
      // Reload customers
      const { data: customersData } = await supabase
        .from("business_customers")
        .select("*")
        .eq("user_id", user.id)
        .order("customer_name", { ascending: true });
      if (customersData) setCustomers(customersData as any);
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to save customer", type: "error" });
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this customer? This cannot be undone.")) return;

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("business_customers")
        .delete()
        .eq("id", id)
        .eq("user_id", user?.id);

      if (error) throw error;

      setMessage({ text: "Customer deleted", type: "success" });
      setCustomers(prev => prev.filter(c => c.id !== id));
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to delete", type: "error" });
    }
  };

  const handleToggleFavorite = async (customer: BusinessCustomer) => {
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("business_customers")
        .update({ is_favorite: !customer.is_favorite })
        .eq("id", customer.id)
        .eq("user_id", user?.id);

      if (error) throw error;

      setCustomers(prev => prev.map(c => 
        c.id === customer.id ? { ...c, is_favorite: !c.is_favorite } : c
      ));
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to update", type: "error" });
    }
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Customer Directory"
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
      title="Customer Directory"
      subtitle="Manage your retail customers"
      actions={
        <button className="btn btn-primary" onClick={() => openModal()}>
          + Add Customer
        </button>
      }
    >
      {message && (
        <div className={`alert alert-${message.type}`} style={{ marginBottom: 20 }}>
          {message.text}
        </div>
      )}

      <div className="table-responsive">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: "40px" }}>★</th>
              <th>Name</th>
              <th>Company</th>
              <th>Contact</th>
              <th>Phone</th>
              <th>Email</th>
              <th>Outstanding</th>
              <th>Last Used</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {customers.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ textAlign: "center", padding: 40 }}>
                  No customers yet. Click "Add Customer" to create your first customer.
                </td>
              </tr>
            ) : (
              customers.map(customer => (
                <tr key={customer.id}>
                  <td style={{ textAlign: "center" }}>
                    <button 
                      onClick={() => handleToggleFavorite(customer)}
                      className={customer.is_favorite ? "favorite active" : "favorite"}
                      title={customer.is_favorite ? "Remove from favorites" : "Add to favorites"}
                    >
                      ★
                    </button>
                  </td>
                  <td>
                    <strong>{customer.customer_name}</strong>
                    {customer.customer_reference && (
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        Ref: {customer.customer_reference}
                      </div>
                    )}
                  </td>
                  <td>{customer.company_name || "-"}</td>
                  <td>
                    {customer.address && (
                      <div style={{ fontSize: 12 }}>
                        {customer.city ? `${customer.city}, ` : ""}
                        {customer.country || ""}
                      </div>
                    )}
                  </td>
                  <td>{customer.phone || "-"}</td>
                  <td>{customer.email || "-"}</td>
                  <td className={customer.outstanding_balance > 0 ? "text-danger" : "text-success"}>
                    {formatMoney(customer.outstanding_balance, "PKR")}
                  </td>
                  <td>
                    {customer.last_used_at 
                      ? new Date(customer.last_used_at).toLocaleDateString() 
                      : "Never"
                    }
                  </td>
                  <td>
                    <div className="action-buttons">
                      <button className="btn btn-sm" onClick={() => openModal(customer)}>Edit</button>
                      <button className="btn btn-sm btn-danger" onClick={() => handleDelete(customer.id)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{editingCustomer ? "Edit Customer" : "Add Customer"}</h3>
              <button className="modal-close" onClick={closeModal}>✕</button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body">
                <div className="form-row">
                  <div className="form-group">
                    <label>Customer Name *</label>
                    <input
                      type="text"
                      name="customer_name"
                      value={formData.customer_name}
                      onChange={(e) => setFormData({ ...formData, customer_name: e.target.value })}
                      required
                      autoFocus
                    />
                  </div>
                  <div className="form-group">
                    <label>Company Name</label>
                    <input
                      type="text"
                      name="company_name"
                      value={formData.company_name}
                      onChange={(e) => setFormData({ ...formData, company_name: e.target.value })}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Address</label>
                    <textarea
                      name="address"
                      value={formData.address}
                      onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                      rows={2}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>City</label>
                    <input
                      type="text"
                      name="city"
                      value={formData.city}
                      onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Country</label>
                    <input
                      type="text"
                      name="country"
                      value={formData.country}
                      onChange={(e) => setFormData({ ...formData, country: e.target.value })}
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
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Customer Reference</label>
                    <input
                      type="text"
                      name="customer_reference"
                      value={formData.customer_reference}
                      onChange={(e) => setFormData({ ...formData, customer_reference: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Tax Registration</label>
                    <input
                      type="text"
                      name="tax_registration"
                      value={formData.tax_registration}
                      onChange={(e) => setFormData({ ...formData, tax_registration: e.target.value })}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Party ID (Sync)</label>
                    <input
                      type="text"
                      name="party_id"
                      value={formData.party_id}
                      onChange={(e) => setFormData({ ...formData, party_id: e.target.value })}
                      placeholder="Optional: Link to Party Directory"
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group checkbox-group">
                    <label>
                      <input
                        type="checkbox"
                        name="is_favorite"
                        checked={formData.is_favorite}
                        onChange={(e) => setFormData({ ...formData, is_favorite: e.target.checked })}
                      />
                      Favorite Customer
                    </label>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Notes</label>
                    <textarea
                      name="notes"
                      value={formData.notes}
                      onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      rows={3}
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={closeModal}>Cancel</button>
                <button type="submit" className="btn btn-primary">
                  {editingCustomer ? "Update" : "Create"} Customer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
export default function CustomersPage() {
  return (
    <SubscriptionGate title="Customer Directory">
      <CustomersPageInner />
    </SubscriptionGate>
  );
}
