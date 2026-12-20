"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { BusinessProduct } from "@/lib/types";
import { formatMoney } from "@/lib/utils";

const UNITS = ["PCS", "KG", "M", "CM", "L", "ML", "BOX", "PACK", "DOZEN", "SET", "ROLL", "BAG", "BOTTLE", "CAN", "JAR", "TUBE", "SHEET", "M2", "M3", "FT", "IN", "YD", "OZ", "LB", "TON"];

interface StockMovement {
  id: string;
  movement_type: string;
  quantity_delta: number | string;
  balance_after: number | string | null;
  reference_type: string | null;
  notes: string | null;
  created_at: string;
}

const MOVEMENT_LABELS: Record<string, string> = {
  in: "Stock in",
  adjustment_in: "Stock added",
  adjustment_out: "Stock removed",
  sale: "Sale",
  return: "Return",
  correction: "Correction",
  rebuild: "Rebuild",
};

function stockIdemKey(): string {
  return `stock-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function ProductsPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [products, setProducts] = useState<BusinessProduct[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<BusinessProduct | null>(null);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  // Stock-in / movement history state
  const [stockProduct, setStockProduct] = useState<BusinessProduct | null>(null);
  const [stockMode, setStockMode] = useState<"add" | "history" | null>(null);
  const [stockQty, setStockQty] = useState("");
  const [stockNotes, setStockNotes] = useState("");
  const [stockBusy, setStockBusy] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(false);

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
    opening_stock: "" as string,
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

    const { data: balanceData } = await supabase.rpc("inventory_balances");
    const map: Record<string, number> = {};
    if (balanceData && typeof balanceData === "object") {
      for (const [pid, val] of Object.entries(balanceData as Record<string, unknown>)) {
        map[pid] = Number(val) || 0;
      }
    }
    setBalances(map);
  };

  const loadBalances = async () => {
    const supabase = createClient();
    const { data } = await supabase.rpc("inventory_balances");
    const map: Record<string, number> = {};
    if (data && typeof data === "object") {
      for (const [pid, val] of Object.entries(data as Record<string, unknown>)) {
        map[pid] = Number(val) || 0;
      }
    }
    setBalances(map);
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
      opening_stock: "",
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
        opening_stock: "",
      });
    } else {
      resetForm();
    }
    setShowModal(true);
  };

  const closeStockModal = () => {
    setStockMode(null);
    setStockProduct(null);
    setStockQty("");
    setStockNotes("");
    setStockError(null);
    setMovements([]);
  };

  const openAddStock = (product: BusinessProduct) => {
    setStockProduct(product);
    setStockMode("add");
    setStockQty("");
    setStockNotes("");
    setStockError(null);
  };

  const openHistory = async (product: BusinessProduct) => {
    setStockProduct(product);
    setStockMode("history");
    setStockError(null);
    setMovements([]);
    setMovementsLoading(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data, error } = await supabase
        .from("inventory_movements")
        .select("id, movement_type, quantity_delta, balance_after, reference_type, notes, created_at")
        .eq("user_id", user.id)
        .eq("product_id", product.id)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      setMovements((data as StockMovement[]) ?? []);
    } catch (error: any) {
      setStockError(error.message || "Failed to load stock history");
    } finally {
      setMovementsLoading(false);
    }
  };

  const handleAddStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockProduct) return;
    const qty = Number(stockQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setStockError("Enter a quantity greater than 0.");
      return;
    }
    setStockBusy(true);
    setStockError(null);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc("adjust_inventory_stock", {
        p_product_id: stockProduct.id,
        p_delta: qty,
        p_notes: stockNotes.trim() || "Stock added",
        p_idempotency_key: stockIdemKey(),
      });
      if (error) throw error;
      if (data && (data as any).success === false) {
        throw new Error((data as any).error || (data as any).code || "Failed to add stock");
      }
      await loadBalances();
      setMessage({
        text: `Added ${qty} ${stockProduct.unit} of ${stockProduct.product_name}. Available now: ${
          (balances[stockProduct.id] ?? 0) + qty
        }.`,
        type: "success",
      });
      closeStockModal();
    } catch (error: any) {
      setStockError(error.message || "Failed to add stock");
    } finally {
      setStockBusy(false);
    }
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

      const { opening_stock: openingStockRaw, ...productFieldsRaw } = formData;
      const productFields = {
        ...productFieldsRaw,
        product_id: productFieldsRaw.product_id.trim() || null,
      };
      const openingStock = editingProduct ? 0 : Number(openingStockRaw);

      let result;
      if (editingProduct) {
        const { error } = await supabase
          .from("business_products")
          .update({
            ...productFields,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingProduct.id)
          .eq("user_id", user.id);

        if (error) throw error;
        result = { ...editingProduct, ...productFields };
      } else {
        const { data, error } = await supabase
          .from("business_products")
          .insert({
            user_id: user.id,
            business_settings_id: settings.id,
            ...productFields,
          })
          .select()
          .single();

        if (error) throw error;
        result = data;

        // Record opening stock as a stock-in movement so available quantity and
        // movement history start from the real opening balance.
        if (Number.isFinite(openingStock) && openingStock > 0) {
          const { data: stockRes, error: stockErr } = await supabase.rpc("adjust_inventory_stock", {
            p_product_id: result.id,
            p_delta: openingStock,
            p_notes: "Opening stock",
            p_idempotency_key: `opening-${result.id}`,
          });
          if (stockErr) throw stockErr;
          if (stockRes && (stockRes as any).success === false) {
            throw new Error((stockRes as any).error || "Product created, but opening stock could not be recorded");
          }
        }
      }

      setMessage({
        text: editingProduct
          ? "Product updated"
          : Number.isFinite(openingStock) && openingStock > 0
            ? `Product created with opening stock of ${openingStock}`
            : "Product created",
        type: "success",
      });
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
              <th style={{ textAlign: "center" }}>Available</th>
              <th>Status</th>
              <th>Last Used</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {products.length === 0 ? (
              <tr>
                <td colSpan={11} style={{ textAlign: "center", padding: 40 }}>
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
                  <td style={{ textAlign: "center" }} data-testid={`product-stock-${product.id}`}>
                    <span className={(balances[product.id] ?? 0) <= 0 ? "text-danger" : undefined} style={{ fontWeight: 600 }}>
                      {balances[product.id] ?? 0}
                    </span>{" "}
                    <span className="text-muted" style={{ fontSize: 12 }}>{product.unit}</span>
                  </td>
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
                      <button
                        className="btn btn-sm btn-primary"
                        data-testid={`add-stock-${product.id}`}
                        onClick={() => openAddStock(product)}
                      >
                        + Stock
                      </button>
                      <button
                        className="btn btn-sm btn-secondary"
                        data-testid={`stock-history-${product.id}`}
                        onClick={() => openHistory(product)}
                      >
                        History
                      </button>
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
                {!editingProduct && (
                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor="opening_stock">Opening Stock</label>
                      <input
                        id="opening_stock"
                        data-testid="opening-stock-input"
                        type="number"
                        name="opening_stock"
                        value={formData.opening_stock}
                        onChange={(e) => setFormData({ ...formData, opening_stock: e.target.value })}
                        min="0"
                        step="any"
                        placeholder="0"
                      />
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        Quantity available at the start. Recorded as the first stock movement.
                      </div>
                    </div>
                  </div>
                )}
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

      {/* Add Stock / Movement History modal */}
      {stockMode && stockProduct && (
        <div className="modal-overlay" onClick={closeStockModal}>
          <div className="modal" onClick={e => e.stopPropagation()} data-testid="stock-modal">
            <div className="modal-header">
              <h3>
                {stockMode === "add" ? "Add Stock" : "Stock Movement History"} — {stockProduct.product_name}
              </h3>
              <button className="modal-close" onClick={closeStockModal}>✕</button>
            </div>
            {stockMode === "add" ? (
              <form onSubmit={handleAddStock}>
                <div className="modal-body">
                  <p className="text-muted" style={{ marginTop: 0 }}>
                    Currently available: <strong>{balances[stockProduct.id] ?? 0}</strong> {stockProduct.unit}
                  </p>
                  {stockError && (
                    <div className="alert alert-error" style={{ marginBottom: 12 }}>{stockError}</div>
                  )}
                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor="stock_qty">Quantity to add *</label>
                      <input
                        id="stock_qty"
                        data-testid="stock-qty-input"
                        type="number"
                        value={stockQty}
                        onChange={(e) => setStockQty(e.target.value)}
                        min="0"
                        step="any"
                        required
                        autoFocus
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="stock_notes">Notes / reference</label>
                      <input
                        id="stock_notes"
                        data-testid="stock-notes-input"
                        type="text"
                        value={stockNotes}
                        onChange={(e) => setStockNotes(e.target.value)}
                        placeholder="e.g. Purchase order, supplier delivery"
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={closeStockModal}>Cancel</button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    data-testid="stock-submit"
                    disabled={stockBusy}
                  >
                    {stockBusy ? "Saving…" : "Add Stock"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="modal-body">
                {stockError && (
                  <div className="alert alert-error" style={{ marginBottom: 12 }}>{stockError}</div>
                )}
                {movementsLoading ? (
                  <p className="text-muted">Loading stock history…</p>
                ) : movements.length === 0 ? (
                  <p className="text-muted">No stock movements recorded yet for this product.</p>
                ) : (
                  <div className="table-responsive">
                    <table className="data-table" data-testid="stock-history-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Type</th>
                          <th style={{ textAlign: "right" }}>Change</th>
                          <th style={{ textAlign: "right" }}>Balance after</th>
                          <th>Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {movements.map((m) => {
                          const delta = Number(m.quantity_delta);
                          return (
                            <tr key={m.id}>
                              <td>{new Date(m.created_at).toLocaleString()}</td>
                              <td>{MOVEMENT_LABELS[m.movement_type] ?? m.movement_type}</td>
                              <td style={{ textAlign: "right", color: delta < 0 ? "var(--dash-danger, #b91c1c)" : undefined }}>
                                {delta > 0 ? "+" : ""}{delta}
                              </td>
                              <td style={{ textAlign: "right" }}>{m.balance_after !== null ? Number(m.balance_after) : "—"}</td>
                              <td>{m.notes || "—"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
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
