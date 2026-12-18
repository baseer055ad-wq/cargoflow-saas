"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { formatMoney } from "@/lib/utils";
import { 
  isValidCalendarDate, 
  todayInTimeZone,
  isFutureDate,
  resolveWorkspaceTimeZone 
} from "@/lib/business/dates";
import {
  PAYMENT_AMOUNT_MAX,
  PAYMENT_METHOD_OPTIONS,
  PAYMENT_NOTES_MAX_LENGTH,
  PAYMENT_REFERENCE_MAX_LENGTH,
  countCharacters,
  getPaymentMethodLabel,
  hasControlCharacters,
  requiresPaymentReference,
  roundPaymentAmount,
} from "@/lib/business/payment-methods";

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: PaymentFormData) => Promise<void>;
  outstandingAmount: number;
  currency: string;
  submitting?: boolean;
  /** Business workspace timezone (business_settings.timezone), highest priority. */
  businessTimeZone?: string | null;
  /** User country code as fallback for timezone resolution */
  userCountryCode?: string;
  /** Submission error to display inside the modal (visible above the overlay). */
  submitError?: string | null;
}

export interface PaymentFormData {
  amount: number;
  payment_date: string;
  payment_method: string;
  transaction_reference: string;
  notes: string;
}

type PaymentFormDataKeys = keyof PaymentFormData;

export function PaymentModal({
  isOpen,
  onClose,
  onSubmit,
  outstandingAmount,
  currency,
  submitting = false,
  businessTimeZone,
  userCountryCode,
  submitError,
}: PaymentModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const [formData, setFormData] = useState<PaymentFormData>({
    amount: outstandingAmount,
    payment_date: "", // Will be set in useEffect with timezone
    payment_method: "cash",
    transaction_reference: "",
    notes: "",
  });
  const [errors, setErrors] = useState<Partial<Record<keyof PaymentFormData, string>>>({});
  const [touched, setTouched] = useState<Record<PaymentFormDataKeys, boolean>>({} as Record<PaymentFormDataKeys, boolean>);

  // Resolve timezone for date operations (workspace timezone first)
  const resolvedTimeZone = resolveWorkspaceTimeZone({
    businessTimeZone,
    currency,
    userCountryCode,
  });

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      const today = todayInTimeZone(resolvedTimeZone);
      setFormData({
        amount: outstandingAmount,
        payment_date: today,
        payment_method: "cash",
        transaction_reference: "",
        notes: "",
      });
      setErrors({});
      setTouched({} as Record<PaymentFormDataKeys, boolean>);
      // Focus first input after render
      setTimeout(() => firstInputRef.current?.focus(), 100);
    }
  }, [isOpen, outstandingAmount, resolvedTimeZone]);

  // Handle keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  // Prevent body scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "unset";
    }
    return () => {
      document.body.style.overflow = "unset";
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const validateField = (
    name: keyof PaymentFormData,
    value: string | number,
    method: string = formData.payment_method
  ) => {
    switch (name) {
      case "amount":
        const numVal = typeof value === "string" ? parseFloat(value) : value;
        if (!Number.isFinite(numVal) || numVal <= 0) return "Amount must be greater than 0";
        {
          const rounded = roundPaymentAmount(numVal);
          if (!Number.isFinite(rounded) || rounded <= 0) {
            return "Amount must round to at least 0.01";
          }
          if (rounded > PAYMENT_AMOUNT_MAX) {
            return "Amount exceeds the maximum allowed value (999999999999.99)";
          }
        }
        if (numVal > outstandingAmount + 0.01) return `Amount cannot exceed outstanding (${formatMoney(outstandingAmount, currency)})`;
        return "";
      case "payment_date":
        if (!value) return "Payment date is required";
        const dateStr = value as string;
        if (!isValidCalendarDate(dateStr)) return "Invalid date format (use YYYY-MM-DD)";
        if (isFutureDate(dateStr, resolvedTimeZone)) return "Payment date cannot be in the future";
        return "";
      case "payment_method":
        if (!value) return "Payment method is required";
        return "";
      case "transaction_reference": {
        const ref = String(value || "").trim();
        if (requiresPaymentReference(method) && !ref) {
          return `Transaction reference is required for ${getPaymentMethodLabel(method)} payments`;
        }
        if (countCharacters(ref) > PAYMENT_REFERENCE_MAX_LENGTH) {
          return "Transaction reference must be 200 characters or fewer";
        }
        if (hasControlCharacters(ref)) {
          return "Transaction reference cannot contain control characters";
        }
        return "";
      }
      case "notes": {
        const noteText = String(value || "").trim();
        if (countCharacters(noteText) > PAYMENT_NOTES_MAX_LENGTH) {
          return "Notes must be 2000 characters or fewer";
        }
        return "";
      }
      default:
        return "";
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    const nextValue = name === "amount" ? parseFloat(value) || 0 : value;
    setFormData((prev) => ({ ...prev, [name]: nextValue }));
    setTouched((prev) => ({ ...prev, [name]: true }));
    const error = validateField(
      name as keyof PaymentFormData,
      value,
      name === "payment_method" ? String(nextValue) : formData.payment_method
    );
    setErrors((prev) => {
      const next = { ...prev, [name]: error };
      // Re-validate reference when switching to a method that requires it.
      if (name === "payment_method") {
        const refErr = validateField("transaction_reference", formData.transaction_reference, String(nextValue));
        next.transaction_reference = refErr || undefined;
      }
      return next;
    });
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setTouched((prev) => ({ ...prev, [name]: true }));
    const error = validateField(name as keyof PaymentFormData, value);
    setErrors((prev) => ({ ...prev, [name]: error }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // Validate all fields
    const newErrors: Partial<Record<keyof PaymentFormData, string>> = {};
    let hasError = false;
    (Object.keys(formData) as Array<keyof PaymentFormData>).forEach((key) => {
      const error = validateField(key, formData[key]);
      if (error) {
        newErrors[key] = error;
        hasError = true;
      }
    });
    
    setErrors(newErrors);
    setTouched({ 
      amount: true, 
      payment_date: true, 
      payment_method: true, 
      transaction_reference: true, 
      notes: true 
    } as Record<PaymentFormDataKeys, boolean>);
    
    if (hasError) return;

    await onSubmit(formData);
  };

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      className="modal-overlay"
      onClick={handleOverlayClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
    >
      <div className="modal-container" ref={modalRef}>
        <div className="modal-header">
          <h2 id="payment-modal-title">Record Payment</h2>
          <button
            className="modal-close"
            onClick={onClose}
            aria-label="Close payment modal"
            disabled={submitting}
          >
            <X size={20} strokeWidth={2.5} />
          </button>
        </div>
        
        <form onSubmit={handleSubmit} className="modal-form">
          <div className="modal-body">
            {/* Outstanding Amount Display */}
            <div className="outstanding-display">
              <span className="outstanding-label">Outstanding Balance</span>
              <span className="outstanding-value">{formatMoney(outstandingAmount, currency)}</span>
            </div>

            {/* Amount Field */}
            <div className="form-group">
              <label htmlFor="amount">Amount Received *</label>
              <div className="input-with-currency">
                <span className="currency-prefix">{currency}</span>
                <input
                  ref={firstInputRef}
                  type="number"
                  id="amount"
                  name="amount"
                  step="0.01"
                  min="0.01"
                  max={Math.min(outstandingAmount, PAYMENT_AMOUNT_MAX)}
                  value={formData.amount}
                  onChange={handleChange}
                  onBlur={handleBlur}
                  className={`form-input ${touched.amount && errors.amount ? "error" : ""}`}
                  placeholder="0.00"
                  required
                  disabled={submitting}
                  autoComplete="off"
                />
              </div>
              {touched.amount && errors.amount && <span className="field-error">{errors.amount}</span>}
            </div>

            {/* Payment Date Field */}
            <div className="form-group">
              <label htmlFor="payment_date">Payment Date *</label>
              <input
                type="date"
                id="payment_date"
                name="payment_date"
                value={formData.payment_date}
                onChange={handleChange}
                onBlur={handleBlur}
                className={`form-input ${touched.payment_date && errors.payment_date ? "error" : ""}`}
                required
                disabled={submitting}
                max={todayInTimeZone(resolvedTimeZone)}
              />
              {touched.payment_date && errors.payment_date && <span className="field-error">{errors.payment_date}</span>}
            </div>

            {/* Payment Method Field */}
            <div className="form-group">
              <label htmlFor="payment_method">Payment Method *</label>
              <select
                id="payment_method"
                name="payment_method"
                value={formData.payment_method}
                onChange={handleChange}
                onBlur={handleBlur}
                className={`form-input ${touched.payment_method && errors.payment_method ? "error" : ""}`}
                required
                disabled={submitting}
              >
                {PAYMENT_METHOD_OPTIONS.map((method) => (
                  <option key={method.value} value={method.value}>
                    {method.label}
                  </option>
                ))}
              </select>
              {touched.payment_method && errors.payment_method && <span className="field-error">{errors.payment_method}</span>}
              <span className="field-hint" style={{ fontSize: 12, color: "var(--text-muted)" }}>
                {formData.payment_method === "cash"
                  ? "Cash payments are confirmed immediately and a receipt is generated."
                  : `${getPaymentMethodLabel(formData.payment_method)} payments are recorded as Pending Verification. A receipt is generated only after you verify the payment.`}
              </span>
            </div>

            {/* Transaction Reference Field */}
            <div className="form-group">
              <label htmlFor="transaction_reference">
                {formData.payment_method === "tron"
                  ? "Transaction Reference / TRON TXID *"
                  : requiresPaymentReference(formData.payment_method)
                    ? "Transaction Reference *"
                    : "Transaction Reference (optional)"}
              </label>
              <input
                type="text"
                id="transaction_reference"
                name="transaction_reference"
                value={formData.transaction_reference}
                onChange={handleChange}
                onBlur={handleBlur}
                className={`form-input ${touched.transaction_reference && errors.transaction_reference ? "error" : ""}`}
                placeholder={
                  formData.payment_method === "tron"
                    ? "TRON TXID (transaction hash)"
                    : formData.payment_method === "debit_credit_card"
                      ? "POS/terminal slip reference"
                      : "e.g., Bank ref, Easypaisa/JazzCash TID, Cheque #"
                }
                maxLength={PAYMENT_REFERENCE_MAX_LENGTH}
                required={requiresPaymentReference(formData.payment_method)}
                aria-required={requiresPaymentReference(formData.payment_method)}
                disabled={submitting}
                autoComplete="off"
              />
              {touched.transaction_reference && errors.transaction_reference && (
                <span className="field-error">{errors.transaction_reference}</span>
              )}
              {formData.payment_method === "debit_credit_card" && (
                <span className="field-hint" style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  External payment record only — never enter card numbers, CVV or PINs.
                </span>
              )}
            </div>

            {/* Notes Field */}
            <div className="form-group">
              <label htmlFor="notes">Notes</label>
              <textarea
                id="notes"
                name="notes"
                value={formData.notes}
                onChange={handleChange}
                onBlur={handleBlur}
                className="form-input form-textarea"
                placeholder="Internal notes (not shown on customer-facing receipts)"
                disabled={submitting}
                rows={3}
                maxLength={PAYMENT_NOTES_MAX_LENGTH}
                autoComplete="off"
              />
              {touched.notes && errors.notes && <span className="field-error">{errors.notes}</span>}
            </div>
          </div>

          {submitError && (
            <div className="alert alert-error" role="alert" style={{ margin: "0 20px 12px" }}>
              {submitError}
            </div>
          )}

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
            >
              {submitting ? "Recording..." : "Record Payment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}