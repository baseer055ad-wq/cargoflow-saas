"use client";

import { useState } from "react";

export function PaymentForm({
  paymentId,
  amountLabel,
  methods,
}: {
  paymentId: string;
  amountLabel: string;
  methods: Array<{ value: string; label: string }>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [receiptName, setReceiptName] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = event.currentTarget;
    const data = new FormData(form);

    const file = data.get("receipt");
    if (!(file instanceof File) || file.size === 0) {
      setError("Attach a receipt image or PDF.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("The receipt must be 5 MB or smaller.");
      return;
    }
    if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type)) {
      setError("Receipt must be a JPG, PNG or PDF file.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(`/api/payments/${paymentId}/receipt`, {
        method: "POST",
        body: data,
      });
      const result = (await response.json()) as { ok?: boolean; error?: string; redirect?: string };
      if (!response.ok || !result.ok) {
        setError(result.error || "Could not submit your payment. Please try again.");
        setBusy(false);
        return;
      }
      window.location.href = result.redirect || "/account/payments?submitted=1";
    } catch {
      setError("Network error. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form-grid">
      <div className="form-field">
        <label htmlFor="senderName">Sender name (as on the receipt)</label>
        <input id="senderName" name="senderName" type="text" required maxLength={120} autoComplete="name" />
      </div>
      <div className="form-field">
        <label htmlFor="paymentMethod">Payment method</label>
        <select id="paymentMethod" name="paymentMethod" required defaultValue={methods[0]?.value}>
          {methods.map((method) => (
            <option key={method.value} value={method.value}>
              {method.label}
            </option>
          ))}
        </select>
      </div>
      <div className="form-field">
        <label htmlFor="transactionId">Transaction ID / reference</label>
        <input id="transactionId" name="transactionId" type="text" required minLength={3} maxLength={100} />
        <span className="help">Copy the TID from your Easypaisa or bank receipt.</span>
      </div>
      <div className="form-field">
        <label htmlFor="paymentDate">Payment date</label>
        <input id="paymentDate" name="paymentDate" type="date" required max={new Date().toISOString().split("T")[0]} />
      </div>
      <div className="form-field span2">
        <label htmlFor="receipt">Receipt (JPG, PNG or PDF, max 5 MB)</label>
        <input
          id="receipt"
          name="receipt"
          type="file"
          accept="image/jpeg,image/png,application/pdf"
          required
          onChange={(event) => setReceiptName(event.target.files?.[0]?.name || "")}
        />
        <span className="help">
          {receiptName ? `Selected: ${receiptName}` : `Amount to verify: ${amountLabel}. A screenshot alone is not treated as proof — we check the receiving account.`}
        </span>
      </div>
      <div className="form-field span2">
        <p style={{ margin: "8px 0 0", fontSize: 13, color: "#334155" }}>
          Need help? <a href="https://wa.me/923202089445" target="_blank" rel="noopener" style={{ color: "#2563eb" }}>WhatsApp: 0320 2089445</a> or email{' '}
          <a href="mailto:baseer.055.ad@iqra.edu.pk" style={{ color: "#2563eb" }}>baseer.055.ad@iqra.edu.pk</a>
        </p>
      </div>
      {error ? (
        <div className="form-field span2">
          <div className="alert error" style={{ margin: 0 }}>
            {error}
          </div>
        </div>
      ) : null}
      <div className="form-field span2">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Uploading and submitting…" : "Submit payment for verification"}
        </button>
      </div>
    </form>
  );
}
