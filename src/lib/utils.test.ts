import { describe, expect, it } from "vitest";

import {
  daysRemaining,
  formatDate,
  formatMoney,
  initials,
  paymentMethodLabel,
  planLabel,
  safeNextPath,
  statusLabel,
} from "@/lib/utils";

describe("formatMoney", () => {
  it("formats whole amounts without decimals", () => {
    expect(formatMoney(3000, "PKR")).toContain("3,000");
    expect(formatMoney("790", "USD")).toContain("790");
  });

  it("handles invalid currency codes", () => {
    expect(formatMoney(10, "INVALID")).toContain("INVALID");
  });
});

describe("safeNextPath", () => {
  it("accepts local paths", () => {
    expect(safeNextPath("/account/payments")).toBe("/account/payments");
  });

  it("rejects external and protocol-relative paths", () => {
    expect(safeNextPath("https://evil.example")).toBe("/account");
    expect(safeNextPath("//evil.example")).toBe("/account");
    expect(safeNextPath(null)).toBe("/account");
  });
});

describe("labels", () => {
  it("formats plans and methods", () => {
    expect(planLabel("yearly")).toBe("Yearly Professional");
    expect(planLabel("monthly")).toBe("Monthly Professional");
    expect(paymentMethodLabel("mcb")).toBe("MCB Bank transfer");
    expect(paymentMethodLabel("easypaisa")).toBe("Easypaisa");
  });

  it("formats statuses", () => {
    expect(statusLabel("info_requested")).toBe("Info Requested");
    expect(statusLabel("active")).toBe("Active");
  });
});

describe("dates", () => {
  it("returns a dash for missing values", () => {
    expect(formatDate(null)).toBe("—");
  });

  it("never returns negative remaining days", () => {
    expect(daysRemaining("2000-01-01T00:00:00Z")).toBe(0);
  });
});

describe("initials", () => {
  it("uses two initials", () => {
    expect(initials("Baseer Israr")).toBe("BI");
    expect(initials(null)).toBe("CF");
  });
});
