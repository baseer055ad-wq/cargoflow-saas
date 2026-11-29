import { describe, expect, it } from "vitest";

import {
  extendSchema,
  loginSchema,
  paymentSchema,
  registerSchema,
  supportSchema,
} from "@/lib/validation";

describe("registerSchema", () => {
  const valid = {
    fullName: "Baseer Israr",
    companyName: "CargoFlow Traders",
    email: "BASEER@example.com",
    phone: "03202089445",
    password: "longpassword",
    confirmPassword: "longpassword",
  };

  it("normalises email and accepts valid data", () => {
    const parsed = registerSchema.parse(valid);
    expect(parsed.email).toBe("baseer@example.com");
  });

  it("rejects mismatched passwords", () => {
    const result = registerSchema.safeParse({ ...valid, confirmPassword: "different" });
    expect(result.success).toBe(false);
  });

  it("rejects short passwords", () => {
    const result = registerSchema.safeParse({ ...valid, password: "short", confirmPassword: "short" });
    expect(result.success).toBe(false);
  });
});

describe("loginSchema", () => {
  it("rejects invalid emails", () => {
    expect(loginSchema.safeParse({ email: "nope", password: "x" }).success).toBe(false);
  });
});

describe("paymentSchema", () => {
  const base = {
    paymentId: "5b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d",
    senderName: "Baseer Israr",
    paymentMethod: "easypaisa",
    amount: 3000,
    transactionId: "TXN123456",
    paymentDate: "2026-11-29",
  };

  it("accepts a valid Pakistan payment", () => {
    expect(paymentSchema.safeParse(base).success).toBe(true);
  });

  it("accepts a configured international payment", () => {
    expect(paymentSchema.safeParse({ ...base, paymentMethod: "international" }).success).toBe(true);
  });

  it("rejects unsupported methods", () => {
    expect(paymentSchema.safeParse({ ...base, paymentMethod: "bitcoin" }).success).toBe(false);
  });

  it("rejects future payment dates", () => {
    expect(paymentSchema.safeParse({ ...base, paymentDate: "2999-01-01" }).success).toBe(false);
  });
});

describe("supportSchema", () => {
  it("requires a meaningful message", () => {
    expect(
      supportSchema.safeParse({ name: "A", email: "a@b.com", subject: "Hi", message: "short" }).success,
    ).toBe(false);
  });
});

describe("extendSchema", () => {
  it("rejects zero days", () => {
    expect(
      extendSchema.safeParse({ userId: "5b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d", days: 0 }).success,
    ).toBe(false);
  });
});
