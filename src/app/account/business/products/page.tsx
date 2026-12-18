"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { BusinessProduct } from "@/lib/types";
import { formatMoney } from "@/lib/utils";

const UNITS = ["PCS", "KG", "M", "CM", "L", "ML", "BOX", "PACK", "DOZEN", "SET", "ROLL", "BAG", "BOTTLE", "CAN", "JAR", "TUBE", "SHEET", "M2", "M3", "FT", "IN", "YD", "OZ", "LB", "TON"];

function ProductsPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [products, setProducts] = useState<BusinessProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<BusinessProduct | null>(null);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const [formData, setFormData] = useState({
    product_name: "",
    description: "",
    sku: "",
    barcode: "",
    unit: "PCS",
    unit_price: 0,
    currency: "PKR",
    tax_percentage: 0,
    is_active: true,
    is_favorite: false,
    product_id: "",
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

      // Get products
      await loadProducts();

      setLoading(false);
    }

    loadData();
  }, [showInactive]);

  const loadProducts = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    let query = supabase
      .from("business_products")
      .select("*")
      .eq("user_id", user.id)
      .order("product_name", { ascending: true });

    if (!showInactive) {
      query = query.eq("is_active", true);
    }

    const { data: productsData } = await query;
    if (productsData) {
      setProducts(productsData as any);
    }
  };

  const resetForm = () => {
    setFormData({
      product_name: "",
      description: "",
      sku: "",
      barcode: "",
      unit: "PCS",
      unit_price: 0,
      currency: "PKR",
      tax_percentage: 0,
      is_active: true,
      is_favorite: false,
      product_id: "",
    });
    setEditingProduct(null);
  };

  const openModal = (product?: BusinessProduct) => {
    if (product) {
      setEditingProduct(product);
      setFormData({
        product_name: product.product_name,
        description: product.description || "",
        sku: product.sku || "",
        barcode: product.barcode || "",
        unit: product.unit,
        unit_price: product.unit_price,
        currency: product.currency,
        tax_percentage: product.tax_percentage,
        is_active: product.is_active,
        is_favorite: product.is_favorite,
        product_id: product.product_id || "",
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
    
    if (!formData.product_name.trim()) {
      setMessage({ text: "Product name is required", type: "error" });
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
      if (editingProduct) {
        const { error } = await supabase
          .from("business_products")
          .update({
            ...formData,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingProduct.id)
          .eq("user_id", user.id);

        if (error) throw error;
        result = { ...editingProduct, ...formData };
      } else {
        const { data, error } = await supabase
          .from("business_products")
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

      setMessage({ text: editingProduct ? "Product updated" : "Product created", type: "success" });
      closeModal();
      await loadProducts();
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to save product", type: "error" });
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this product?")) return;

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("business_products")
        .delete()
        .eq("id", id)
        .eq("user_id", user?.id);

      if (error) throw error;

      setMessage({ text: "Product deleted", type: "success" });
      setProducts(prev => prev.filter(p => p.id !== id));
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to delete", type: "error" });
    }
  };

  const handleToggleActive = async (product: BusinessProduct) => {
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("business_products")
        .update({ is_active: !product.is_active })
        .eq("id", product.id)
        .eq("user_id", user?.id);

      if (error) throw error;

      setProducts(prev => prev.map(p => 
        p.id === product.id ? { ...p, is_active: !p.is_active } : p
      ));
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to update", type: "error" });
    }
  };

  const handleToggleFavorite = async (product: BusinessProduct) => {
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      const { error } = await supabase
        .from("business_products")
        .update({ is_favorite: !product.is_favorite })
        .eq("id", product.id)
        .eq("user_id", user?.id);

      if (error) throw error;

      setProducts(prev => prev.map(p => 
        p.id === product.id ? { ...p, is_favorite: !p.is_favorite } : p
      ));
    } catch (error: any) {
      setMessage({ text: error.message || "Failed to update", type: "error" });
    }
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Product Directory"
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
      title="Product Directory"
      subtitle="Manage your retail products and services"
      actions={
        <div style={{ display: "flex", gap: 8 }}>
          <label className="checkbox-label" style={{ display: "flex", alignItems: "center" }}>
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />
            Show Inactive
          </label>
          <button className="btn btn-primary" onClick={() => openModal()}>
            + Add Product
          </button>
        </div>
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
              <th>Product Name</th>
              <th>SKU</th>
              <th>Barcode</th>
              <th style={{ textAlign: "center" }}>Unit</th>
              <th style={{ textAlign: "right" }}>Price</th>
              <th style={{ textAlign: "center" }}>Tax %</th>
              <th>Status</th>
              <th>Last Used</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {products.length === 0 ? (
              <tr>
                <td colSpan={10} style={{ textAlign: "center", padding: 40 }}>
                  No products yet. Click "Add Product" to create your first product.
                </td>
              </tr>
            ) : (
              products.map(product => (
                <tr key={product.id} style={{ opacity: product.is_active ? 1 : 0.6 }}>
                  <td style={{ textAlign: "center" }}>
                    <button 
                      onClick={() => handleToggleFavorite(product)}
                      className={product.is_favorite ? "favorite active" : "favorite"}
                      title={product.is_favorite ? "Remove from favorites" : "Add to favorites"}
                    >
                      ★
                    </button>
                  </td>
                  <td>
                    <strong>{product.product_name}</strong>
                    {product.description && (
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        {product.description}
                      </div>
                    )}
                  </td>
                  <td>{product.sku || "-"}</td>
                  <td>{product.barcode || "-"}</td>
                  <td style={{ textAlign: "center" }}>{product.unit}</td>
                  <td style={{ textAlign: "right" }}>
                    {formatMoney(product.unit_price, product.currency)}
                  </td>
                  <td style={{ textAlign: "center" }}>{product.tax_percentage}%</td>
                  <td>
                    <span className={`status-badge ${product.is_active ? "active" : "inactive"}`}>
                      {product.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td>
                    {product.last_used_at 
                      ? new Date(product.last_used_at).toLocaleDateString() 
                      : "Never"
                    }
                  </td>
                  <td>
                    <div className="action-buttons">
                      <button className="btn btn-sm" onClick={() => openModal(product)}>Edit</button>
                      <button 
                        className="btn btn-sm btn-secondary" 
                        onClick={() => handleToggleActive(product)}
                      >
                        {product.is_active ? "Deactivate" : "Activate"}
                      </button>
                      <button className="btn btn-sm btn-danger" onClick={() => handleDelete(product.id)}>Delete</button>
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
              <h3>{editingProduct ? "Edit Product" : "Add Product"}</h3>
              <button className="modal-close" onClick={closeModal}>✕</button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body">
                <div className="form-row">
                  <div className="form-group">
                    <label>Product Name *</label>
                    <input
                      type="text"
                      name="product_name"
                      value={formData.product_name}
                      onChange={(e) => setFormData({ ...formData, product_name: e.target.value })}
                      required
                      autoFocus
                    />
                  </div>
                  <div className="form-group">
                    <label>Unit</label>
                    <select
                      name="unit"
                      value={formData.unit}
                      onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                    >
                      {UNITS.map(unit => (
                        <option key={unit} value={unit}>{unit}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>SKU</label>
                    <input
                      type="text"
                      name="sku"
                      value={formData.sku}
                      onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Barcode</label>
                    <input
                      type="text"
                      name="barcode"
                      value={formData.barcode}
                      onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Unit Price</label>
                    <input
                      type="number"
                      name="unit_price"
                      value={formData.unit_price}
                      onChange={(e) => setFormData({ ...formData, unit_price: parseFloat(e.target.value) || 0 })}
                      min="0"
                      step="0.01"
                    />
                  </div>
                  <div className="form-group">
                    <label>Currency</label>
                    <select
                      name="currency"
                      value={formData.currency}
                      onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                    >
                      <option value="PKR">PKR</option>
                      <option value="USD">USD</option>
                      <option value="AED">AED</option>
                      <option value="SAR">SAR</option>
                      <option value="EUR">EUR</option>
                      <option value="GBP">GBP</option>
                    </select>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Tax %</label>
                    <input
                      type="number"
                      name="tax_percentage"
                      value={formData.tax_percentage}
                      onChange={(e) => setFormData({ ...formData, tax_percentage: parseFloat(e.target.value) || 0 })}
                      min="0"
                      max="100"
                      step="0.01"
                    />
                  </div>
                  <div className="form-group">
                    <label>Product ID (Sync)</label>
                    <input
                      type="text"
                      name="product_id"
                      value={formData.product_id}
                      onChange={(e) => setFormData({ ...formData, product_id: e.target.value })}
                      placeholder="Optional: Link to Product Library"
                    />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group checkbox-group">
                    <label>
                      <input
                        type="checkbox"
                        name="is_active"
                        checked={formData.is_active}
                        onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                      />
                      Active
                    </label>
                  </div>
                  <div className="form-group checkbox-group">
                    <label>
                      <input
                        type="checkbox"
                        name="is_favorite"
                        checked={formData.is_favorite}
                        onChange={(e) => setFormData({ ...formData, is_favorite: e.target.checked })}
                      />
                      Favorite
                    </label>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Description</label>
                    <textarea
                      name="description"
                      value={formData.description}
                      onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                      rows={3}
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={closeModal}>Cancel</button>
                <button type="submit" className="btn btn-primary">
                  {editingProduct ? "Update" : "Create"} Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}

export default function ProductsPage() {
  return (
    <SubscriptionGate title="Product Directory">
      <ProductsPageInner />
    </SubscriptionGate>
  );
}
