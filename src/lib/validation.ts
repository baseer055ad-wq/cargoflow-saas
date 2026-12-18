import { z } from "zod";

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter your full name").max(100),
    companyName: z.string().trim().min(2, "Enter your company name").max(120),
    email: z.string().trim().toLowerCase().email("Enter a valid email address"),
    phone: z.string().trim().min(7, "Enter your phone number").max(24),
    password: z.string().min(8, "Use at least 8 characters").max(72),
    confirmPassword: z.string().min(8, "Confirm your password").max(72),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
});

export const resetPasswordSchema = z
  .object({
    password: z.string().min(8, "Use at least 8 characters").max(72),
    confirmPassword: z.string().min(8, "Confirm your password").max(72),
    mfaCode: z.string().trim().optional().default(""),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const mfaCodeSchema = z.object({
  mfaCode: z.string().trim().min(6, "Enter the 6-digit code from your authenticator app").max(7),
});

export const profileSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name").max(100),
  companyName: z.string().trim().min(2, "Enter your company name").max(120),
  phone: z.string().trim().min(7, "Enter your phone number").max(24),
  billingAddress: z.string().trim().max(400).optional().default(""),
});

export const paymentSchema = z.object({
  paymentId: z.string().uuid("Invalid payment reference"),
  senderName: z.string().trim().min(2, "Enter the sender's full name").max(120),
  paymentMethod: z.enum(["easypaisa", "mcb", "international"]),
  amount: z.coerce.number().positive("Enter the amount you sent"),
  transactionId: z.string().trim().min(3, "Enter the transaction ID").max(100),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid payment date")
    .refine((value) => {
      // Use UTC for subscription payments (simpler, server-side validated)
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const inputDate = new Date(`${value}T00:00:00Z`);
      return inputDate <= today;
    }, "Payment date cannot be in the future"),
});

export const supportSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  subject: z.string().trim().min(3, "Enter a subject").max(150),
  message: z.string().trim().min(10, "Tell us a little more").max(4000),
});

export const adminNoteSchema = z.object({
  paymentId: z.string().uuid(),
  note: z.string().trim().max(2000).optional().default(""),
});

export const priceSchema = z.object({
  countryCode: z.string().trim().length(2).toUpperCase(),
  monthlyAmount: z.coerce.number().min(0).max(10_000_000),
  yearlyAmount: z.coerce.number().min(0).max(100_000_000),
  currency: z.string().trim().length(3).toUpperCase(),
  isActive: z.coerce.boolean().optional().default(true),
});

export const paymentAccountSchema = z.object({
  id: z.string().uuid(),
  label: z.string().trim().min(2).max(100),
  accountTitle: z.string().trim().max(150).optional().default(""),
  accountNumber: z.string().trim().max(100).optional().default(""),
  bankName: z.string().trim().max(150).optional().default(""),
  iban: z.string().trim().max(60).optional().default(""),
  swift: z.string().trim().max(30).optional().default(""),
  bankAddress: z.string().trim().max(300).optional().default(""),
  instructions: z.string().trim().max(2000).optional().default(""),
  isActive: z.coerce.boolean().optional().default(true),
});

export const settingsSchema = z.object({
  adminEmail: z.string().trim().toLowerCase().email("Enter a valid email address"),
});

export const grantSchema = z.object({
  userId: z.string().uuid(),
  plan: z.enum(["monthly", "yearly"]),
  note: z.string().trim().max(1000).optional().default(""),
});

export const extendSchema = z.object({
  userId: z.string().uuid(),
  days: z.coerce.number().int().min(1).max(3650),
  note: z.string().trim().max(1000).optional().default(""),
});

export const statusSchema = z.object({
  userId: z.string().uuid(),
  status: z.enum(["active", "suspended", "revoked", "expired"]),
  note: z.string().trim().max(1000).optional().default(""),
});

export const billingCountrySchema = z.object({
  userId: z.string().uuid(),
  countryCode: z.string().trim().length(2).toUpperCase(),
  verified: z.coerce.boolean().optional().default(true),
});
