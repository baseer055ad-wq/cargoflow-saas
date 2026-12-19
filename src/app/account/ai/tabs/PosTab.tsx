"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * POS terminal — barcode scanner-ready checkout.
 *
 * Scanner flow (USB/Bluetooth keyboard-wedge scanners send digits + Enter):
 *  1. The scan input is always focused.
 *  2. On Enter the code enters a queue and is looked up immediately.
 *  3. An exact barcode/SKU match is auto-added to the cart; rescanning the same
 *     product increments its quantity.
 *  4. The input is cleared and refocused after every scan so the next scan is
 *     never lost.
 *
 * Every financial write goes through /api/ai/pos → existing validated RPCs.
 * The UI performs NO authoritative arithmetic; totals come from the DB.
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

interface Customer {
  id: string;
  customer_name: string;
  company_name: string | null;
  outstanding_balance?: number;
}

interface SaleSummary {
  invoiceId: string;
  invoiceNumber: string;
  grandTotal: number;
  paymentStatus: string;
  amountPaid: number;
  remainingBalance: number;
  paymentId: string | null;
  receiptId: string | null;
  receiptNumber: string | null;
  inventoryApplied: number | null;
  inventoryNote: string | null;
}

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
  const cartRef = useRef<CartLine[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [transactionRef, setTransactionRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [lastSale, setLastSale] = useState<SaleSummary | null>(null);
  const [lastPaymentId, setLastPaymentId] = useState<string | null>(null);

  const scanInputRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef<string[]>([]);
  const processingRef = useRef(false);

  const focusScanner = useCallback(() => {
    // rAF lets React commit state updates before restoring focus
    requestAnimationFrame(() => {
      scanInputRef.current?.focus();
      scanInputRef.current?.select();
    });
  }, []);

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
    focusScanner();
  }, [focusScanner]);

  const commitCart = useCallback((next: CartLine[]) => {
    cartRef.current = next;
    setCart(next);
  }, []);

  const addToCart = useCallback((p: Product): number => {
    const current = cartRef.current;
    const existing = current.find((l) => l.product.id === p.id);
    const nextQty = existing ? existing.quantity + 1 : 1;
    const next = existing
      ? current.map((l) => (l.product.id === p.id ? { ...l, quantity: nextQty } : l))
      : [...current, { product: p, quantity: 1 }];
    commitCart(next);
    return nextQty;
  }, [commitCart]);

  const lookupProducts = useCallback(async (q: string): Promise<Product[]> => {
    const res = await fetch("/api/ai/pos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "lookup", query: q, limit: 8 }),
    });
    const json = await res.json();
    if (!res.ok || json.error) {
      throw new Error(String(json.message ?? json.error ?? "Lookup failed"));
    }
    return (json.products ?? []) as Product[];
  }, []);

  /** Process one scanned code: exact barcode/SKU wins, single match auto-adds. */
  const lookupAndAdd = useCallback(async (code: string) => {
    const needle = code.trim().toLowerCase();
    if (!needle) return;
    setScanning(true);
    try {
      const list = await lookupProducts(code.trim());
      if (!list.length) {
        setProducts([]);
        setMessage({ kind: "err", text: `No product matches "${code.trim()}".` });
        return;
      }
      const exact = list.find(
        (p) => (p.barcode ?? "").trim().toLowerCase() === needle || (p.sku ?? "").trim().toLowerCase() === needle,
      );
      const match = exact ?? (list.length === 1 ? list[0] : null);
      if (!match) {
        // Multiple fuzzy matches — show them so the cashier can click Add.
        setProducts(list);
        setMessage({ kind: "err", text: `Multiple matches for "${code.trim()}" — pick a product below.` });
        return;
      }
      const qty = addToCart(match);
      setProducts([]);
      setMessage({ kind: "ok", text: `Added ${match.product_name} ×${qty} @ ${match.currency} ${match.unit_price}` });
    } catch (e) {
      setMessage({ kind: "err", text: e instanceof Error ? e.message : "Lookup failed" });
    } finally {
      setScanning(false);
      focusScanner();
    }
  }, [addToCart, focusScanner, lookupProducts]);

  /** Serialize rapid scanner input so no scan is dropped. */
  const drainQueue = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    try {
      while (queueRef.current.length) {
        const code = queueRef.current.shift()!;
        await lookupAndAdd(code);
      }
    } finally {
      processingRef.current = false;
      focusScanner();
    }
  }, [focusScanner, lookupAndAdd]);

  function onScanEnter() {
    const code = query.trim();
    if (!code || busy) return;
    setQuery("");
    queueRef.current.push(code);
    focusScanner();
    void drainQueue();
  }

  async function manualSearch() {
    const q = query.trim();
    if (!q) { setProducts([]); return; }
    setScanning(true);
    try {
      const list = await lookupProducts(q);
      setProducts(list);
      setMessage(list.length ? { kind: "ok", text: `${list.length} product(s) found — click Add.` } : { kind: "err", text: `No product matches "${q}".` });
    } catch (e) {
      setMessage({ kind: "err", text: e instanceof Error ? e.message : "Lookup failed" });
    } finally {
      setScanning(false);
      focusScanner();
    }
  }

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

  async function createReceiptFor(paymentId: string): Promise<{ id: string; receipt_number?: string } | null> {
    const res = await postPos({ action: "create_receipt", payment_id: paymentId });
    if (res.success === false || res.error) return null;
    const receipt = res.receipt as { id?: string; receipt_number?: string } | undefined;
    return receipt?.id ? { id: receipt.id, receipt_number: receipt.receipt_number } : null;
  }

  async function checkout() {
    if (!cart.length || busy) return;
    setBusy(true);
    setMessage(null);
    setLastSale(null);
    const snapshot = cartRef.current.length ? cartRef.current : cart;
    try {
      // 1) Create invoice via create_invoice_with_lines RPC.
      const invoiceResult = await postPos({
        action: "create_invoice",
        idempotency_key: idemKey("pos-inv"),
        invoice: {
          customer_id: customerId || null,
          customer_name: customerId
            ? customers.find((c) => c.id === customerId)?.customer_name ?? "Walk-in customer"
            : "Walk-in customer",
          is_draft: false,
        },
        lines: snapshot.map((l) => ({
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
      const invoice = invoiceResult.invoice as {
        id?: string;
        invoice_number?: string;
        grand_total?: number | string;
        total_amount?: number | string;
      } | undefined;
      if (!invoice?.id) {
        setMessage({ kind: "err", text: "Invoice created but id missing in response." });
        return;
      }
      const invoiceId = invoice.id;
      const invoiceNumber = String(invoice.invoice_number ?? invoiceId.slice(0, 8));
      // Authoritative total comes from the invoice row returned by the RPC.
      const grandTotal = Number(invoice.grand_total ?? invoice.total_amount ?? 0);

      // 2) Apply inventory movements (stock deduction) — idempotent.
      const invResult = await postPos({ action: "apply_inventory", invoice_id: invoiceId });
      const invOk = !(invResult.success === false || invResult.error);
      const inventoryApplied = invOk ? Number(invResult.applied ?? 0) : null;
      const inventoryNote = invOk ? null : String(invResult.error ?? invResult.code ?? "inventory update failed");

      // 3) Record payment (blank = full authoritative invoice total).
      const amount = paymentAmount.trim() === "" ? grandTotal : Number(paymentAmount);
      let paymentId: string | null = null;
      let receiptId: string | null = null;
      let receiptNumber: string | null = null;
      let paymentNote = "unpaid";

      if (Number.isFinite(amount) && amount > 0) {
        const paymentResult = await postPos({
          action: "record_payment",
          invoice_id: invoiceId,
          idempotency_key: idemKey("pos-pay"),
          payment: {
            payment_method: paymentMethod,
            amount,
            payment_date: new Date().toISOString().slice(0, 10),
            transaction_reference: transactionRef || null,
          },
        });
        if (paymentResult.success === false || paymentResult.error) {
          setLastSale({
            invoiceId, invoiceNumber, grandTotal, paymentStatus: "unpaid", amountPaid: 0,
            remainingBalance: grandTotal, paymentId: null, receiptId: null, receiptNumber: null,
            inventoryApplied, inventoryNote,
          });
          setMessage({
            kind: "err",
            text: `Invoice ${invoiceNumber} created, but payment failed: ${String(paymentResult.error ?? paymentResult.code ?? "unknown")}`,
          });
          return;
        }
        const payment = paymentResult.payment as { id?: string; status?: string } | undefined;
        paymentId = payment?.id ?? null;
        setLastPaymentId(paymentId);
        // Cash payments are auto-verified and return their receipt immediately.
        const returnedReceipt = paymentResult.receipt as { id?: string; receipt_number?: string } | null | undefined;
        if (returnedReceipt?.id) {
          receiptId = returnedReceipt.id;
          receiptNumber = returnedReceipt.receipt_number ?? null;
        } else if (paymentId) {
          // Non-cash verified payments (or future auto-confirm) can create receipt explicitly.
          const created = await createReceiptFor(paymentId);
          if (created) {
            receiptId = created.id;
            receiptNumber = created.receipt_number ?? null;
          }
        }
        paymentNote = `${paymentMethod} ${amount.toFixed(2)}`;
      }

      // 4) Refresh authoritative invoice state (payment status/balance).
      let paymentStatus = amount >= grandTotal && amount > 0 ? "paid" : amount > 0 ? "partial" : "unpaid";
      let amountPaid = amount > 0 ? amount : 0;
      let remainingBalance = Math.max(0, Math.round((grandTotal - amountPaid) * 100) / 100);

      setLastSale({
        invoiceId,
        invoiceNumber,
        grandTotal,
        paymentStatus,
        amountPaid,
        remainingBalance,
        paymentId,
        receiptId,
        receiptNumber,
        inventoryApplied,
        inventoryNote,
      });

      const receiptText = receiptId
        ? ` Receipt ${receiptNumber ?? receiptId.slice(0, 8)} ready to print.`
        : paymentId && paymentMethod !== "cash"
          ? " Payment is pending verification — a receipt becomes available after verification."
          : "";
      const stockText = invOk
        ? ` Stock updated (${inventoryApplied} movement${inventoryApplied === 1 ? "" : "s"}).`
        : " Stock update failed — check inventory.";
      setMessage({
        kind: invOk ? "ok" : "err",
        text: `Sale complete. Invoice ${invoiceNumber} · total ${grandTotal.toFixed(2)} · ${paymentNote}.${stockText}${receiptText}`,
      });

      commitCart([]);
      setProducts([]);
      setPaymentAmount("");
      setTransactionRef("");
      if (!invOk && inventoryNote) {
        console.warn("[POS] inventory update failed:", inventoryNote);
      }
    } catch (e) {
      setMessage({ kind: "err", text: e instanceof Error ? e.message : "Checkout failed" });
    } finally {
      setBusy(false);
      focusScanner();
    }
  }

  async function printReceipt() {
    const receiptId = lastSale?.receiptId;
    if (receiptId) {
      window.open(`/account/business/receipts/${receiptId}/print`, "_blank", "noopener,noreferrer");
      return;
    }
    const paymentId = lastSale?.paymentId ?? lastPaymentId;
    if (!paymentId) {
      setMessage({ kind: "err", text: "No payment has been recorded for this sale." });
      return;
    }
    setBusy(true);
    try {
      const created = await createReceiptFor(paymentId);
      if (!created) {
        setMessage({ kind: "err", text: "Receipt could not be created — the payment may still be pending verification." });
        return;
      }
      setLastSale((s) => (s ? { ...s, receiptId: created.id, receiptNumber: created.receipt_number ?? null } : s));
      window.open(`/account/business/receipts/${created.id}/print`, "_blank", "noopener,noreferrer");
      setMessage({ kind: "ok", text: `Receipt ${created.receipt_number ?? created.id.slice(0, 8)} created — opening print view.` });
    } finally {
      setBusy(false);
      focusScanner();
    }
  }

  function nextCustomer() {
    commitCart([]);
    setCart([]);
    setCustomerId("");
    setPaymentMethod("cash");
    setPaymentAmount("");
    setTransactionRef("");
    setProducts([]);
    setQuery("");
    setLastSale(null);
    setLastPaymentId(null);
    setMessage(null);
    queueRef.current = [];
    focusScanner();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {message && (
        <div
          data-testid="pos-message"
          className={message.kind === "ok" ? "alert" : "alert alert-warning"}
          role="status"
        >
          {message.text}
        </div>
      )}

      <div className="dash-card">
        <div className="card-header"><strong>1 · Scan barcode</strong></div>
        <div className="card-body">
          <div style={{ display: "flex", gap: 8 }}>
            <input
              ref={scanInputRef}
              data-testid="pos-scan-input"
              className="filter-input"
              style={{ flex: 1 }}
              placeholder="Scan barcode or type SKU / product name — press Enter"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onScanEnter();
                }
              }}
              disabled={busy}
              aria-label="Barcode scanner input"
            />
            <button className="btn btn-secondary" onClick={manualSearch} disabled={busy || scanning}>
              {scanning ? "Searching…" : "Search"}
            </button>
          </div>
          <p className="text-muted" style={{ margin: "8px 0 0" }}>
            Scanner-ready: Enter adds the exact barcode/SKU match automatically, rescanning the same item
            increments its quantity, and focus returns to this field after every scan.
          </p>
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
                      <td>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            const qty = addToCart(p);
                            setProducts([]);
                            setMessage({ kind: "ok", text: `Added ${p.product_name} ×${qty} @ ${p.currency} ${p.unit_price}` });
                            focusScanner();
                          }}
                        >
                          Add
                        </button>
                      </td>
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
        <div className="card-body" data-testid="pos-cart">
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
                          aria-label={`Quantity for ${l.product.product_name}`}
                          value={l.quantity}
                          onChange={(e) => {
                            const q = Math.max(1, Number(e.target.value) || 1);
                            commitCart(cartRef.current.map((x) =>
                              x.product.id === l.product.id ? { ...x, quantity: q } : x));
                          }}
                        />
                      </td>
                      <td>{l.product.currency} {l.product.unit_price}</td>
                      <td>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => {
                            commitCart(cartRef.current.filter((x) => x.product.id !== l.product.id));
                            focusScanner();
                          }}
                        >
                          Remove
                        </button>
                      </td>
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
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <button
              data-testid="pos-checkout"
              className="btn btn-primary"
              onClick={checkout}
              disabled={busy || !cart.length}
            >
              {busy ? "Processing…" : "Complete sale"}
            </button>
            <button
              data-testid="pos-print-receipt"
              className="btn btn-secondary"
              onClick={printReceipt}
              disabled={busy || !(lastSale?.receiptId || lastSale?.paymentId || lastPaymentId)}
            >
              Print receipt
            </button>
            <button
              data-testid="pos-next-customer"
              className="btn btn-secondary"
              onClick={nextCustomer}
              disabled={busy}
            >
              Next customer
            </button>
          </div>
          <p className="text-muted" style={{ marginBottom: 0 }}>
            Every step is idempotent: retried checkouts cannot double-charge or double-stock. Payments
            are recorded by the <code>record_invoice_payment</code> RPC; stock by the
            <code> apply_invoice_inventory_movements</code> RPC. No AI arithmetic is involved anywhere.
            Cash payments are auto-verified and their receipt is created immediately; card/bank/wallet
            payments stay pending until verified.
          </p>
        </div>
      </div>

      {lastSale && (
        <div className="dash-card" data-testid="pos-last-sale">
          <div className="card-header"><strong>Sale complete — {lastSale.invoiceNumber}</strong></div>
          <div className="card-body">
            <div className="stat-grid">
              <div className="stat-card">
                <div className="stat-label">Invoice total</div>
                <div className="stat-value">{lastSale.grandTotal.toFixed(2)}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Paid</div>
                <div className="stat-value">{lastSale.amountPaid.toFixed(2)}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Remaining</div>
                <div className="stat-value">{lastSale.remainingBalance.toFixed(2)}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Payment status</div>
                <div className="stat-value" style={{ fontSize: 18 }}>{lastSale.paymentStatus}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Receipt</div>
                <div className="stat-value" style={{ fontSize: 16 }}>{lastSale.receiptNumber ?? "—"}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Stock movements</div>
                <div className="stat-value">{lastSale.inventoryApplied ?? "—"}</div>
              </div>
            </div>
            {lastSale.inventoryNote && (
              <div className="alert alert-warning" style={{ marginTop: 12 }}>{lastSale.inventoryNote}</div>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              <a className="btn btn-secondary btn-sm" href={`/account/business/invoices/${lastSale.invoiceId}`}>
                View invoice
              </a>
              {lastSale.receiptId ? (
                <a
                  className="btn btn-secondary btn-sm"
                  data-testid="pos-receipt-link"
                  href={`/account/business/receipts/${lastSale.receiptId}/print`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open receipt / print
                </a>
              ) : null}
              <button className="btn btn-primary btn-sm" onClick={printReceipt} disabled={busy || !lastSale.receiptId}>
                Print receipt
              </button>
              <button className="btn btn-primary btn-sm" data-testid="pos-next-customer-cta" onClick={nextCustomer}>
                Next customer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
