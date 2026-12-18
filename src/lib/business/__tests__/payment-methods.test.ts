import { describe, it, expect } from "vitest";
import {
  PAYMENT_AMOUNT_MAX,
  PAYMENT_IDEMPOTENCY_KEY_MAX_LENGTH,
  PAYMENT_METHOD_OPTIONS,
  PAYMENT_METHOD_VALUES,
  PAYMENT_NOTES_MAX_LENGTH,
  PAYMENT_REFERENCE_MAX_LENGTH,
  countCharacters,
  getPaymentMethodLabel,
  hasControlCharacters,
  isValidPaymentMethod,
  normalizePaymentMethod,
  requiresPaymentReference,
  roundPaymentAmount,
  autoConfirmsOnRecord,
} from "../payment-methods";
import {
  isValidTimeZone,
  resolveWorkspaceTimeZone,
  todayInTimeZone,
  isFutureDate,
} from "../dates";

describe("Payment methods (7 canonical methods)", () => {
  it("exposes exactly the 7 canonical methods with stable values", () => {
    expect(PAYMENT_METHOD_VALUES).toEqual([
      "cash",
      "debit_credit_card",
      "bank_transfer",
      "easypaisa",
      "jazzcash",
      "tron",
      "other",
    ]);
  });

  it("labels every method including card and JazzCash", () => {
    expect(getPaymentMethodLabel("cash")).toBe("Cash");
    expect(getPaymentMethodLabel("debit_credit_card")).toBe("Debit/Credit Card");
    expect(getPaymentMethodLabel("bank_transfer")).toBe("Bank Transfer");
    expect(getPaymentMethodLabel("easypaisa")).toBe("Easypaisa");
    expect(getPaymentMethodLabel("jazzcash")).toBe("JazzCash");
    expect(getPaymentMethodLabel("tron")).toBe("TRON TRC20");
    expect(getPaymentMethodLabel("other")).toBe("Other");
  });

  it("maps legacy tron_trx alias to the tron canonical method", () => {
    expect(normalizePaymentMethod("tron_trx")).toBe("tron");
    expect(getPaymentMethodLabel("tron_trx")).toBe("TRON TRC20");
    expect(isValidPaymentMethod("tron_trx")).toBe(true);
  });

  it("rejects unknown/empty methods and is case/whitespace tolerant", () => {
    expect(isValidPaymentMethod("cash")).toBe(true);
    expect(isValidPaymentMethod(" CASH ")).toBe(true);
    expect(isValidPaymentMethod("debit_credit_card")).toBe(true);
    expect(isValidPaymentMethod("jazzcash")).toBe(true);
    expect(isValidPaymentMethod("crypto")).toBe(false);
    expect(isValidPaymentMethod("")).toBe(false);
    expect(isValidPaymentMethod(null)).toBe(false);
  });

  it("requires transaction reference for every non-cash method only", () => {
    for (const opt of PAYMENT_METHOD_OPTIONS) {
      expect(requiresPaymentReference(opt.value)).toBe(opt.value !== "cash");
    }
    // Unknown methods conservatively require a reference
    expect(requiresPaymentReference("something_else")).toBe(true);
  });

  it("keeps cash as the only auto-confirmed method", () => {
    for (const opt of PAYMENT_METHOD_OPTIONS) {
      expect(autoConfirmsOnRecord(opt.value)).toBe(opt.value === "cash");
      expect(opt.autoConfirm).toBe(opt.value === "cash");
    }
    expect(autoConfirmsOnRecord("tron_trx")).toBe(false);
  });
});

describe("Payment validation limits mirror Migration 0010", () => {
  it("exposes the SQL limits", () => {
    expect(PAYMENT_REFERENCE_MAX_LENGTH).toBe(200);
    expect(PAYMENT_NOTES_MAX_LENGTH).toBe(2000);
    expect(PAYMENT_IDEMPOTENCY_KEY_MAX_LENGTH).toBe(200);
    expect(PAYMENT_AMOUNT_MAX).toBe(999999999999.99);
  });

  it("counts Unicode code points like PostgreSQL char_length", () => {
    expect(countCharacters("abc")).toBe(3);
    expect(countCharacters("😀")).toBe(1);
    expect(countCharacters("😀".repeat(2000))).toBe(2000);
    expect(countCharacters("😀".repeat(2001))).toBe(2001);
  });

  it("detects ASCII control characters rejected in references", () => {
    expect(hasControlCharacters("normal-ref")).toBe(false);
    expect(hasControlCharacters("ref\nnewline")).toBe(true);
    expect(hasControlCharacters("ref\u0000")).toBe(true);
    expect(hasControlCharacters("ref\u007F")).toBe(true);
  });

  it("rounds payment amounts to 2 decimals like SQL numeric(14,2)", () => {
    expect(roundPaymentAmount(0.001)).toBe(0);
    expect(roundPaymentAmount(0.005)).toBe(0.01);
    expect(roundPaymentAmount(10.005)).toBe(10.01);
    expect(roundPaymentAmount(999999999999.99)).toBe(999999999999.99);
  });
});

describe("Workspace timezone resolution priority", () => {
  it("validates IANA timezones and rejects invalid ones", () => {
    expect(isValidTimeZone("Asia/Karachi")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Mars/Phobos")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);
  });

  it("enforces the Migration 0010 timezone validation limits", () => {
    expect(isValidTimeZone("Asia/Karachi")).toBe(true);
    expect(isValidTimeZone(" Asia/Karachi")).toBe(false);
    expect(isValidTimeZone("Asia/Karachi ")).toBe(false);
    expect(isValidTimeZone("asia/karachi")).toBe(false);
    expect(isValidTimeZone("posix/UTC")).toBe(false);
    expect(isValidTimeZone("right/UTC")).toBe(false);
    expect(isValidTimeZone("A".repeat(65))).toBe(false);
    expect(isValidTimeZone("A".repeat(64))).toBe(false); // not a real zone
    expect(isValidTimeZone("x".repeat(64))).toBe(false);
  });

  it("explicit workspace timezone wins over invoice currency and profile country", () => {
    // PKR business billing in USD must retain its local Karachi calendar date
    expect(
      resolveWorkspaceTimeZone({
        businessTimeZone: "Asia/Karachi",
        currency: "USD",
        userCountryCode: "US",
      })
    ).toBe("Asia/Karachi");
  });

  it("falls back to profile country before currency when no workspace timezone is set", () => {
    expect(resolveWorkspaceTimeZone({ currency: "PKR", userCountryCode: "US" })).toBe("America/New_York");
    expect(resolveWorkspaceTimeZone({ currency: "USD", userCountryCode: "PK" })).toBe("Asia/Karachi");
    expect(resolveWorkspaceTimeZone({ currency: "PKR" })).toBe("Asia/Karachi");
    expect(resolveWorkspaceTimeZone({ currency: "USD" })).toBe("America/New_York");
  });

  it("uses currency when profile country is unknown/absent, then UTC", () => {
    expect(resolveWorkspaceTimeZone({ currency: "XYZ", userCountryCode: "PK" })).toBe("Asia/Karachi");
    expect(resolveWorkspaceTimeZone({ currency: "XYZ", userCountryCode: "ZZ" })).toBe("UTC");
    expect(resolveWorkspaceTimeZone({ currency: "XYZ" })).toBe("UTC");
    expect(resolveWorkspaceTimeZone({ currency: "EUR" })).toBe("Europe/Paris");
    expect(resolveWorkspaceTimeZone({})).toBe("UTC");
  });

  it("ignores an invalid workspace timezone and falls through", () => {
    expect(
      resolveWorkspaceTimeZone({ businessTimeZone: "Not/AZone", currency: "PKR" })
    ).toBe("Asia/Karachi");
  });

  it("calendar-date future validation uses the resolved workspace day", () => {
    // 2026-12-17 01:00 PKT == 2026-12-16 20:00Z. A USD invoice for a Karachi
    // workspace must still accept 2026-12-17 as today (not future).
    const now = new Date("2026-12-16T20:00:00Z");
    const tz = resolveWorkspaceTimeZone({ businessTimeZone: "Asia/Karachi", currency: "USD" });
    expect(todayInTimeZone(tz, now)).toBe("2026-12-17");
    expect(isFutureDate("2026-12-17", tz, now)).toBe(false);
    expect(isFutureDate("2026-12-18", tz, now)).toBe(true);
  });
});
