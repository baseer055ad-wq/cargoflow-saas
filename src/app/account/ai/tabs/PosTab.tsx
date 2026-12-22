"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  resolveWorkspaceTimeZone,
  todayInTimeZone,
  formatDatePakistan,
  formatDateTimePakistan,
} from "@/lib/business/dates";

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
 * Checkout is a SINGLE atomic request (`/api/ai/pos` action "checkout" →
 * pos_checkout): stock validation, invoice + lines, stock deduction and
 * payment (+ cash receipt) either all succeed together or nothing is saved.
 * A failed checkout keeps the cart intact and shows only the failure.
 */

interface Product {
  id: string;
  product_name: string;
  sku: string | null;
  barcode: string | null;
  unit_price: number | string;
  currency: string;
  tax_percentage: number | string;
  available_stock?: number | string;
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
  subtotal: number;
  tax: number;
  grandTotal: number;
  paymentStatus: string;
  amountPaid: number;
  remainingBalance: number;
  paymentId: string | null;
  receiptId: string | null;
  receiptNumber: string | null;
  inventoryApplied: number | null;
  cashReceived: number | null;
  changeDue: number | null;
}

interface Shortfall {
  product_id?: string;
  product_name?: string;
  available?: number | string;
  requested?: number | string;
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

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function idemKey(prefix: string): string {
  const rnd = crypto.randomUUID().slice(0, 8);
  return `${prefix}-${Date.now()}-${rnd}`;
}

function availableOf(p: Product): number {
  return Number(p.available_stock ?? 0);
}

/** Keep customer-facing error text free of internal implementation wording. */
function friendlyError(raw: unknown, fallback: string): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return fallback;
  if (/\brpc\b|idempot|database|sql\b|function|constraint|plpgsql|uuid|stock movement/i.test(text)) {
    return fallback;
  }
  return text;
}

function cartSignature(lines: CartLine[], customerId: string): string {
  const parts = lines
    .map((l) => `${l.product.id}:${l.quantity}:${l.product.unit_price}:${l.product.tax_percentage}`)
    .sort();
  return `${customerId}|${parts.join("|")}`;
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
  const [cashReceived, setCashReceived] = useState("");
  const [transactionRef, setTransactionRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [lastSale, setLastSale] = useState<SaleSummary | null>(null);
  const [lastPaymentId, setLastPaymentId] = useState<string | null>(null);
  const [workspaceTimeZone, setWorkspaceTimeZone] = useState("UTC");

  const scanInputRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef<string[]>([]);
  const processingRef = useRef(false);
  const checkoutInFlightRef = useRef(false);
  const attemptRef = useRef<{ signature: string; invoiceKey: string; paymentKey: string } | null>(null);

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
      const [{ data }, { data: settings }, { data: profile }] = await Promise.all([
        supabase
          .from("business_customers")
          .select("id, customer_name, company_name, outstanding_balance")
          .eq("user_id", user.id)
          .order("customer_name")
          .limit(200),
        supabase
          .from("business_settings")
          .select("timezone, default_currency")
          .eq("user_id", user.id)
          .maybeSingle(),
        supabase
          .from("profiles")
          .select("country_code")
          .eq("id", user.id)
          .maybeSingle(),
      ]);
      setCustomers((data as Customer[]) ?? []);
      setWorkspaceTimeZone(
        resolveWorkspaceTimeZone({
          businessTimeZone: (settings as { timezone?: string | null } | null)?.timezone ?? null,
          currency: (settings as { default_currency?: string | null } | null)?.default_currency ?? null,
          userCountryCode: (profile as { country_code?: string | null } | null)?.country_code ?? null,
        }),
      );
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

  // Display totals, computed with the same per-line rounding used by the
  // server when the invoice is created. The invoiced values are authoritative.
  const cartTotals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    for (const l of cart) {
      const qty = Number(l.quantity) || 0;
      const price = Number(l.product.unit_price ?? 0);
      const taxPct = Number(l.product.tax_percentage ?? 0);
      const amount = round2(qty * price);
      const lineTax = round2((amount * taxPct) / 100);
      subtotal = round2(subtotal + amount);
      tax = round2(tax + lineTax);
    }
    return { subtotal, tax, grandTotal: round2(subtotal + tax) };
  }, [cart]);

  const cashNum = cashReceived.trim() === "" ? null : Number(cashReceived);
  const cashShort =
    paymentMethod === "cash" && cashNum !== null && Number.isFinite(cashNum) && cashNum > 0 && cashNum < cartTotals.grandTotal
      ? round2(cartTotals.grandTotal - cashNum)
      : 0;
  const changeDue =
    paymentMethod === "cash" && cashNum !== null && Number.isFinite(cashNum) && cashNum >= cartTotals.grandTotal
      ? round2(cashNum - cartTotals.grandTotal)
      : 0;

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
    // Synchronous guard: a double-click / rapid second tap cannot start a
    // second checkout before React re-renders the busy state.
    if (checkoutInFlightRef.current) return;
    const snapshot = cartRef.current;
    if (!snapshot.length) return;
    checkoutInFlightRef.current = true;
    setBusy(true);
    setMessage(null);
    setLastSale(null);

    try {
      // Reuse the same idempotency keys for retries of the same cart/customer
      // (double-clicks and network retries replay the original sale).
      const signature = cartSignature(snapshot, customerId);
      if (!attemptRef.current || attemptRef.current.signature !== signature) {
        attemptRef.current = { signature, invoiceKey: idemKey("pos-inv"), paymentKey: idemKey("pos-pay") };
      }
      const attempt = attemptRef.current;

      const payment: Record<string, unknown> = {
        payment_method: paymentMethod,
        payment_date: todayInTimeZone(workspaceTimeZone),
        idempotency_key: attempt.paymentKey,
      };

      if (paymentMethod === "cash") {
        const rawCash = cashReceived.trim();
        if (rawCash !== "") {
          const tendered = Number(rawCash);
          if (!Number.isFinite(tendered) || tendered <= 0) {
            setMessage({ kind: "err", text: "Enter a valid cash amount received." });
            return;
          }
          // Less cash than the total is recorded as a partial payment.
          // Equal / more than the total (or blank) settles the full balance;
          // change is calculated against the authoritative invoice total.
          payment.cash_tendered = round2(tendered);
          if (tendered < cartTotals.grandTotal) {
            payment.amount = round2(tendered);
          }
        }
        if (!rawCash) payment.exact_cash = true;
        if (transactionRef.trim()) payment.transaction_reference = transactionRef.trim();
      } else {
        if (paymentAmount.trim() !== "") {
          const amt = Number(paymentAmount);
          if (!Number.isFinite(amt) || amt <= 0) {
            setMessage({ kind: "err", text: "Enter a valid payment amount." });
            return;
          }
          payment.amount = round2(amt);
        }
        if (!transactionRef.trim()) {
          setMessage({ kind: "err", text: "Enter the transaction reference for card, bank or wallet payments." });
          return;
        }
        payment.transaction_reference = transactionRef.trim();
      }

      // Single atomic checkout: stock validation + invoice + stock deduction
      // + payment (+ cash receipt) succeed together or nothing is saved.
      const res = await postPos({
        action: "checkout",
        invoice: {
          customer_id: customerId || null,
          customer_name: customerId
            ? customers.find((c) => c.id === customerId)?.customer_name ?? "Walk-in customer"
            : "Walk-in customer",
          is_draft: false,
          idempotency_key: attempt.invoiceKey,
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
        payment,
      });

      if (res.success === false || res.error) {
        // Failure: never show a success summary; keep the cart untouched.
        const shortfalls = Array.isArray(res.shortfalls) ? (res.shortfalls as Shortfall[]) : [];
        if (shortfalls.length) {
          // Refresh the cart's available-stock display with the authoritative
          // availability returned by the server.
          const byId = new Map<string, number>();

          for (const s of shortfalls) {
            if (s.product_id) byId.set(String(s.product_id), Number(s.available ?? 0));
          }
          commitCart(
            cartRef.current.map((l) =>
              byId.has(l.product.id)
                ? { ...l, product: { ...l.product, available_stock: byId.get(l.product.id) } }
                : l,
            ),
          );
          const details = shortfalls
            .map((s) => `${s.product_name || "Item"}: requested ${Number(s.requested ?? 0)}, available ${Number(s.available ?? 0)}`)
            .join(" · ");
          setMessage({
            kind: "err",
            text: `Cannot complete checkout: requested quantity exceeds available stock. ${details}`,
          });
        } else {
          setMessage({
            kind: "err",
            text: friendlyError(res.error, "Checkout could not be completed. Please check the details and try again."),
          });
        }
        return;
      }

      const invoice = res.invoice as {
        id?: string;
        invoice_number?: string;
        subtotal?: number | string;
        total_tax?: number | string;
        grand_total?: number | string;
        amount_paid?: number | string;
        remaining_balance?: number | string;
        payment_status?: string;
      } | undefined;
      if (!invoice?.id) {
        setMessage({ kind: "err", text: "Checkout could not be completed. Please try again." });
        return;
      }

      const paymentRow = res.payment as { cash_tendered?: number | string | null; id?: string; status?: string; amount?: number | string } | null | undefined;
      const receiptRow = res.receipt as { id?: string; receipt_number?: string } | null | undefined;
      const inventory = res.inventory as { applied?: number | string } | null | undefined;

      const subtotal = Number(invoice.subtotal ?? 0);
      const tax = Number(invoice.total_tax ?? 0);
      const grandTotal = Number(invoice.grand_total ?? 0);
      const amountPaid = Number(invoice.amount_paid ?? paymentRow?.amount ?? 0);
      const remainingBalance = Number(invoice.remaining_balance ?? Math.max(0, round2(grandTotal - amountPaid)));

      let paymentStatus: string;
      if (paymentRow?.status === "pending") {
        paymentStatus = "pending verification";
      } else {
        paymentStatus = String(
          invoice.payment_status ?? (remainingBalance <= 0.005 ? "paid" : amountPaid > 0 ? "partial" : "unpaid"),
        );
      }

      let cashTendered: number | null = null;
      let change: number | null = null;
      if (paymentRow?.cash_tendered != null && paymentRow.amount != null) {
        cashTendered = Number(paymentRow.cash_tendered);
        change = round2(cashTendered - Number(paymentRow.amount));
      }

      setLastSale({
        invoiceId: invoice.id,
        invoiceNumber: String(invoice.invoice_number ?? invoice.id.slice(0, 8)),
        subtotal,
        tax,
        grandTotal,
        paymentStatus,
        amountPaid,
        remainingBalance,
        paymentId: paymentRow?.id ?? null,
        receiptId: receiptRow?.id ?? null,
        receiptNumber: receiptRow?.receipt_number ?? null,
        inventoryApplied: inventory?.applied === undefined ? null : Number(inventory.applied),
        cashReceived: cashTendered,
        changeDue: change,
      });
      setLastPaymentId(paymentRow?.id ?? null);

      const receiptText = receiptRow?.id
        ? ` Receipt ${receiptRow.receipt_number ?? receiptRow.id.slice(0, 8)} ready to print.`
        : paymentRow?.status === "pending"
          ? " Payment is pending verification — a receipt becomes available after verification."
          : "";
      setMessage({
        kind: "ok",
        text: `Sale complete — Invoice ${String(invoice.invoice_number ?? invoice.id.slice(0, 8))} · total ${grandTotal.toFixed(2)}.${receiptText}`,
      });

      // Success: clear the cart and the retry keys.
      attemptRef.current = null;
      commitCart([]);
      setProducts([]);
      setPaymentAmount("");
      setCashReceived("");
      setTransactionRef("");
    } catch (e) {
      // Network / unexpected error: keep the cart and retry keys so a retry
      // replays the same checkout safely.
      console.warn("[POS] checkout request failed:", e);
      setMessage({
        kind: "err",
        text: "Checkout could not be completed — please try again. Your cart has been kept.",
      });
    } finally {
      checkoutInFlightRef.current = false;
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
        setMessage({ kind: "err", text: "Receipt is not available yet for this payment." });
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
    attemptRef.current = null;
    commitCart([]);
    setCart([]);
    setCustomerId("");
    setPaymentMethod("cash");
    setPaymentAmount("");
    setCashReceived("");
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
                <thead><tr><th>Product</th><th>SKU</th><th>Barcode</th><th>Price</th><th>Available</th><th></th></tr></thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td>{p.product_name}</td>
                      <td>{p.sku ?? "—"}</td>
                      <td><code>{p.barcode ?? "—"}</code></td>
                      <td>{p.currency} {p.unit_price}</td>
                      <td>{availableOf(p)}</td>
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
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Requested qty</th>
                    <th>Available stock</th>
                    <th>Unit price</th>
                    <th>Line total</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {cart.map((l) => {
                    const available = availableOf(l.product);
                    const short = l.quantity > available;
                    const amount = round2(l.quantity * Number(l.product.unit_price ?? 0));
                    const lineTax = round2((amount * Number(l.product.tax_percentage ?? 0)) / 100);
                    return (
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
                        <td data-testid={`pos-stock-${l.product.id}`}>
                          <span className={short ? "text-danger" : undefined}>
                            {available}
                          </span>
                          <div className="text-muted" style={{ fontSize: 12 }}>
                            Requested: {l.quantity} · Available: {available}
                          </div>
                          {short && (
                            <div className="text-danger" role="alert" style={{ fontSize: 12 }}>
                              Only {available} in stock.
                            </div>
                          )}
                        </td>
                        <td>{l.product.currency} {l.product.unit_price}</td>
                        <td>{round2(amount + lineTax).toFixed(2)}</td>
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
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div data-testid="pos-totals" style={{ marginTop: 12 }}>
            <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
              <span>Subtotal: <strong>{cartTotals.subtotal.toFixed(2)}</strong></span>
              <span>Tax: <strong>{cartTotals.tax.toFixed(2)}</strong></span>
              <span>Grand total: <strong>{cartTotals.grandTotal.toFixed(2)}</strong></span>
            </div>
          </div>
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
            {paymentMethod === "cash" ? (
              <div className="form-field">
                <label htmlFor="pos-cash">Cash received (blank = exact total)</label>
                <input
                  id="pos-cash"
                  data-testid="pos-cash-received"
                  className="filter-input"
                  inputMode="decimal"
                  placeholder={cartTotals.grandTotal.toFixed(2)}
                  value={cashReceived}
                  onChange={(e) => setCashReceived(e.target.value)}
                />
              </div>
            ) : (
              <div className="form-field">
                <label htmlFor="pos-amount">Amount (blank = full invoice total)</label>
                <input id="pos-amount" className="filter-input" inputMode="decimal" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} />
              </div>
            )}
            <div className="form-field">
              <label htmlFor="pos-ref">Transaction reference {paymentMethod === "cash" ? "(optional)" : ""}</label>
              <input id="pos-ref" className="filter-input" value={transactionRef} onChange={(e) => setTransactionRef(e.target.value)} />
            </div>
          </div>

          <div style={{ marginTop: 12, padding: 12, border: "1px solid var(--dash-border, #e5e7eb)", borderRadius: 8 }}>
            <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
              <span>Subtotal: <strong>{cartTotals.subtotal.toFixed(2)}</strong></span>
              <span>Tax: <strong>{cartTotals.tax.toFixed(2)}</strong></span>
              <span>Grand total: <strong>{cartTotals.grandTotal.toFixed(2)}</strong></span>
            </div>
            {paymentMethod === "cash" && (
              <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginTop: 8 }}>
                <span>
                  Cash received:{" "}
                  <strong>{cashNum !== null && Number.isFinite(cashNum) && cashNum > 0 ? round2(cashNum).toFixed(2) : cartTotals.grandTotal.toFixed(2)}</strong>
                </span>
                <span data-testid="pos-change-due">
                  Change due: <strong className={changeDue > 0 ? "text-danger" : undefined}>{changeDue.toFixed(2)}</strong>
                </span>
                {cashShort > 0 && (
                  <span className="text-danger">
                    Short by {cashShort.toFixed(2)} — recorded as a partial payment.
                  </span>
                )}
              </div>
            )}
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
            Cash payments are receipted immediately. Card, bank and wallet payments stay pending until
            verified. A sale is saved only when every item is in stock.
          </p>
        </div>
      </div>

      {lastSale && (
        <div className="dash-card" data-testid="pos-last-sale">
          <div className="card-header"><strong>Sale complete — {lastSale.invoiceNumber}</strong></div>
          <div className="card-body">
            <div className="stat-grid">
              <div className="stat-card">
                <div className="stat-label">Subtotal</div>
                <div className="stat-value">{lastSale.subtotal.toFixed(2)}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Tax</div>
                <div className="stat-value">{lastSale.tax.toFixed(2)}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Grand total</div>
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
              {lastSale.cashReceived !== null && (
                <div className="stat-card">
                  <div className="stat-label">Cash received</div>
                  <div className="stat-value">{lastSale.cashReceived.toFixed(2)}</div>
                </div>
              )}
              {lastSale.changeDue !== null && (
                <div className="stat-card">
                  <div className="stat-label">Change due</div>
                  <div className="stat-value">{lastSale.changeDue.toFixed(2)}</div>
                </div>
              )}
              <div className="stat-card">
                <div className="stat-label">Receipt</div>
                <div className="stat-value" style={{ fontSize: 16 }}>{lastSale.receiptNumber ?? "—"}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Stock updated</div>
                <div className="stat-value">{lastSale.inventoryApplied ?? "—"}</div>
              </div>
            </div>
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
