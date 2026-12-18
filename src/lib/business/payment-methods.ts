/**
 * Canonical invoice payment methods shared by the UI, API routes, receipts
 * (PDF/Excel) and reports.
 *
 * The database stores these exact keys:
 *   cash, debit_credit_card, bank_transfer, easypaisa, jazzcash, tron, other
 *
 * Card payments are recorded as external payments only — the app never
 * collects card numbers, CVV, PINs or any card credentials.
 */

export type InvoicePaymentMethodValue =
  | "cash"
  | "debit_credit_card"
  | "bank_transfer"
  | "easypaisa"
  | "jazzcash"
  | "tron"
  | "other";

export interface PaymentMethodOption {
  value: InvoicePaymentMethodValue;
  label: string;
  /** Non-cash methods require a transaction/reference identifier. */
  requiresReference: boolean;
  /** Cash is the only method auto-confirmed on recording (existing workflow). */
  autoConfirm: boolean;
}

export const PAYMENT_METHOD_OPTIONS: readonly PaymentMethodOption[] = [
  { value: "cash", label: "Cash", requiresReference: false, autoConfirm: true },
  { value: "debit_credit_card", label: "Debit/Credit Card", requiresReference: true, autoConfirm: false },
  { value: "bank_transfer", label: "Bank Transfer", requiresReference: true, autoConfirm: false },
  { value: "easypaisa", label: "Easypaisa", requiresReference: true, autoConfirm: false },
  { value: "jazzcash", label: "JazzCash", requiresReference: true, autoConfirm: false },
  { value: "tron", label: "TRON TRC20", requiresReference: true, autoConfirm: false },
  { value: "other", label: "Other", requiresReference: true, autoConfirm: false },
] as const;

export const PAYMENT_METHOD_VALUES: readonly InvoicePaymentMethodValue[] =
  PAYMENT_METHOD_OPTIONS.map((m) => m.value);

// Validation limits mirrored from Migration 0010's SQL checks.
export const PAYMENT_REFERENCE_MAX_LENGTH = 200;
export const PAYMENT_NOTES_MAX_LENGTH = 2000;
export const PAYMENT_IDEMPOTENCY_KEY_MAX_LENGTH = 200;
export const PAYMENT_AMOUNT_MAX = 999999999999.99;

/** Counts Unicode code points the same way PostgreSQL char_length() does. */
export function countCharacters(value: string): number {
  return Array.from(value).length;
}

/** Matches PostgreSQL POSIX [[:cntrl:]] for ASCII control characters. */
export function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001F\u007F]/.test(value);
}

export function roundPaymentAmount(value: number): number {
  // SQL numeric(14,2) rounds to two decimals (half away from zero for > 0).
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const LABEL_MAP: Record<string, string> = {
  cash: "Cash",
  debit_credit_card: "Debit/Credit Card",
  bank_transfer: "Bank Transfer",
  easypaisa: "Easypaisa",
  jazzcash: "JazzCash",
  tron: "TRON TRC20",
  // Legacy/alias values (never written anymore)
  tron_trx: "TRON TRC20",
  credit_card: "Debit/Credit Card",
  debit_card: "Debit/Credit Card",
  other: "Other",
};

/** Normalizes a raw input method value (lowercase, trimmed, legacy alias). */
export function normalizePaymentMethod(value: unknown): string {
  if (typeof value !== "string") return "";
  const v = value.trim().toLowerCase();
  if (v === "tron_trx") return "tron";
  return v;
}

export function isValidPaymentMethod(value: unknown): value is InvoicePaymentMethodValue {
  return typeof value === "string" && (PAYMENT_METHOD_VALUES as readonly string[]).includes(normalizePaymentMethod(value));
}

export function getPaymentMethodLabel(method: string | null | undefined): string {
  if (!method) return "—";
  const key = method.trim().toLowerCase();
  return LABEL_MAP[key] || method;
}

export function requiresPaymentReference(method: string | null | undefined): boolean {
  const option = PAYMENT_METHOD_OPTIONS.find((m) => m.value === normalizePaymentMethod(method));
  // Unknown methods conservatively require a reference.
  return option ? option.requiresReference : true;
}

export function autoConfirmsOnRecord(method: string | null | undefined): boolean {
  return normalizePaymentMethod(method) === "cash";
}
