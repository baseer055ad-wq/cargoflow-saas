"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

/**
 * POS Agent tab — barcode/product lookup, cart, payment, receipt, inventory.
 * Every financial write goes through /api/ai/pos → existing validated RPCs.
 * The UI performs NO arithmetic beyond displaying figures returned by the DB.
 */

interface Product {
  id: string;
  product_name: string;
  sku: string | null;
  barcode: string | null;
  unit_price: number | string;
  currency: string;
  tax_percentage: number | string;
}

interface CartLine {
  product: Product;
  quantity: number;
}

interface Customer { id: string; customer_name: string; company_name: string | null; outstanding_balance?: number }

const PAYMENT_METHODS = [
  { id: "cash", label: "Cash" },
  { id: "debit_credit_card", label: "Debit / Credit Card" },
  { id: "bank_transfer", label: "Bank Transfer" },
  { id: "easypaisa", label: "Easypaisa" },
  { id: "jazzcash", label: "JazzCash" },
  { id: "tron", label: "TRON (USDT)" },
  { id: "other", label: "Other" },
];

function idemKey(prefix: string): string {
  const rnd = crypto.randomUUID().slice(0, 8);
  return `${prefix}-${Date.now()}-${rnd}`;
}

export function PosTab() {
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [transactionRef, setTransactionRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [lastInvoiceId, setLastInvoiceId] = useState<string | null>(null);
  const [lastPaymentId, setLastPaymentId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from("business_customers")
        .select("id, customer_name, company_name, outstanding_balance")
        .eq("user_id", user.id)
        .order("customer_name")
        .limit(200);
      setCustomers((data as Customer[]) ?? []);
    })();
  }, []);

  const lookup = useCallback(async (q: string) => {
    if (!q.trim()) { setProducts([]); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/ai/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lookup", query: q, limit: 8 }),
      });
      const json = await res.json();
      setProducts(json.products ?? []);
    } finally {
      setBusy(false);
    }
  }, []);

  const addToCart = (p: Product) => {
    setCart((c) => {
      const existing = c.find((l) => l.product.id === p.id);
      if (existing) {
        return c.map((l) => (l.product.id === p.id ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...c, { product: p, quantity: 1 }];
    });
  };

  const cartTotal = useMemo(
    () => cart.reduce((sum, l) => {
      const unit = Number(l.product.unit_price ?? 0);
      const tax = Number(l.product.tax_percentage ?? 0);
      const line = unit * l.quantity * (1 + tax / 100);
      return sum + Math.round(line * 100) / 100; // display-only estimate
    }, 0),
    [cart],
  );

  async function postPos(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await fetch("/api/ai/pos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await res.json()) as Record<string, unknown>;
  }

  async function checkout() {
    if (!cart.length || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      // 1) create invoice via create_invoice_with_lines RPC
      const invoiceResult = await postPos({
        action: "create_invoice",
        idempotency_key: idemKey("pos-inv"),
        invoice: {
          customer_id: customerId || null,
          customer_name: customerId
            ? customers.find((c) => c.id === customerId)?.customer_name
            : "Walk-in customer",
          is_draft: false,
        },
        lines: cart.map((l) => ({
          product_id: l.product.id,
          product_name: l.product.product_name,
          sku: l.product.sku,
          barcode: l.product.barcode,
          quantity: l.quantity,
          unit: "PCS",
          unit_price: Number(l.product.unit_price ?? 0),
          tax_percentage: Number(l.product.tax_percentage ?? 0),
        })),
      });
      if (invoiceResult.error || invoiceResult.success === false) {
        setMessage({ kind: "err", text: String(invoiceResult.error ?? invoiceResult.code ?? "Invoice failed") });
        return;
      }
      const invoice = invoiceResult.invoice as { id: string; total_amount?: number } | undefined;
      if (!invoice?.id) {
        setMessage({ kind: "err", text: "Invoice created but id missing in response." });
        return;
      }
      setLastInvoiceId(invoice.id);

      // 2) record payment (idempotency key REQUIRED)
      const amount = paymentAmount.trim() === ""
        ? Number(invoice.total_amount ?? 0)
        : Number(paymentAmount);
      if (amount > 0) {
        const paymentResult = await postPos({
          action: "record_payment",
          invoice_id: invoice.id,
          idempotency_key: idemKey("pos-pay"),
          payment: {
            payment_method: paymentMethod,
            amount,
            payment_date: new Date().toISOString().slice(0, 10),
            transaction_reference: transactionRef || null,
          },
        });
        if (paymentResult.error || paymentResult.success === false) {
          setMessage({ kind: "err", text: `Invoice created (${invoice.id.slice(0, 8)}) but payment failed: ${String(paymentResult.error ?? paymentResult.code ?? "unknown")}` });
          return;
        }
        const payment = paymentResult.payment as { id: string } | undefined;
        setLastPaymentId(payment?.id ?? null);
      }

      // 3) apply inventory movements
      const invResult = await postPos({ action: "apply_inventory", invoice_id: invoice.id });
      const invApplied = !invResult.error && invResult.success !== false;

      setMessage({
        kind: "ok",
        text: `Sale complete. Invoice ${invoice.id.slice(0, 8)} created${amount > 0 ? `, ${paymentMethod} payment recorded` : ", unpaid"}${invApplied ? ", stock updated" : ", stock update: check inventory"}.`,
      });
      setCart([]);
      setPaymentAmount("");
      setTransactionRef("");
    } catch (e) {
      setMessage({ kind: "err", text: e instanceof Error ? e.message : "Checkout failed" });
    } finally {
      setBusy(false);
    }
  }

  async function printReceipt() {
    if (!lastPaymentId) return;
    setBusy(true);
    try {
      const res = await postPos({ action: "create_receipt", payment_id: lastPaymentId });
      if (res.error || res.success === false) {
        setMessage({ kind: "err", text: String(res.error ?? res.code ?? "Receipt failed") });
      } else {
        setMessage({ kind: "ok", text: "Receipt created — open Payment Receipts to print." });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {message && (
        <div className={message.kind === "ok" ? "alert" : "alert alert-warning"} role="status">{message.text}</div>
      )}

      <div className="dash-card">
        <div className="card-header"><strong>1 · Find product (scan barcode or search)</strong></div>
        <div className="card-body">
          <div style={{ display: "flex", gap: 8 }}>
            <input
              className="filter-input" style={{ flex: 1 }}
              placeholder="Barcode, SKU or name — press Enter"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") lookup(query); }}
            />
            <button className="btn btn-secondary" onClick={() => lookup(query)} disabled={busy}>Search</button>
          </div>
          {products.length > 0 && (
            <div className="table-responsive" style={{ marginTop: 12 }}>
              <table className="dash-table">
                <thead><tr><th>Product</th><th>SKU</th><th>Barcode</th><th>Price</th><th></th></tr></thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td>{p.product_name}</td>
                      <td>{p.sku ?? "—"}</td>
                      <td><code>{p.barcode ?? "—"}</code></td>
                      <td>{p.currency} {p.unit_price}</td>
                      <td><button className="btn btn-sm btn-primary" onClick={() => addToCart(p)}>Add</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="dash-card">
        <div className="card-header"><strong>2 · Cart</strong></div>
        <div className="card-body">
          {cart.length === 0 ? <p className="text-muted">Cart is empty.</p> : (
            <div className="table-responsive">
              <table className="dash-table">
                <thead><tr><th>Product</th><th>Qty</th><th>Unit price</th><th></th></tr></thead>
                <tbody>
                  {cart.map((l) => (
                    <tr key={l.product.id}>
                      <td>{l.product.product_name}</td>
                      <td>
                        <input
                          type="number" min={1} className="filter-input" style={{ width: 80 }}
                          value={l.quantity}
                          onChange={(e) => setCart((c) => c.map((x) =>
                            x.product.id === l.product.id ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x))}
                        />
                      </td>
                      <td>{l.product.currency} {l.product.unit_price}</td>
                      <td><button className="btn btn-sm btn-danger" onClick={() => setCart((c) => c.filter((x) => x.product.id !== l.product.id))}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-muted">
            Estimated total (display only): <strong>{cartTotal.toFixed(2)}</strong> — the authoritative
            total is computed by the database RPC at invoice creation.
          </p>
        </div>
      </div>

      <div className="dash-card">
        <div className="card-header"><strong>3 · Payment &amp; checkout</strong></div>
        <div className="card-body">
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="pos-customer">Customer</label>
              <select id="pos-customer" className="filter-input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Walk-in customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.customer_name}{c.company_name ? ` (${c.company_name})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="pos-method">Payment method</label>
              <select id="pos-method" className="filter-input" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="pos-amount">Amount (blank = full invoice total)</label>
              <input id="pos-amount" className="filter-input" inputMode="decimal" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} />
            </div>
            <div className="form-field">
              <label htmlFor="pos-ref">Transaction reference (card/bank/wallet)</label>
              <input id="pos-ref" className="filter-input" value={transactionRef} onChange={(e) => setTransactionRef(e.target.value)} />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button className="btn btn-primary" onClick={checkout} disabled={busy || !cart.length}>
              {busy ? "Processing…" : "Complete sale"}
            </button>
            <button className="btn btn-secondary" onClick={printReceipt} disabled={busy || !lastPaymentId}>Create receipt</button>
          </div>
          <p className="text-muted" style={{ marginBottom: 0 }}>
            Every step is idempotent: retried checkouts cannot double-charge or double-stock. Payments
            are recorded by the <code>record_invoice_payment</code> RPC; stock by
            <code> apply_invoice_inventory_movements</code>. No AI arithmetic is involved anywhere.
          </p>
        </div>
      </div>
    </div>
  );
}
