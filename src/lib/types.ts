export type Role = "customer" | "admin" | "owner";
export type Plan = "monthly" | "yearly";
export type PaymentMethod = "easypaisa" | "mcb" | "international";
export type PaymentStatus = "draft" | "pending" | "approved" | "rejected" | "info_requested";
export type SubscriptionStatus = "active" | "expired" | "suspended" | "revoked" | "superseded";

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  company_name: string | null;
  phone: string | null;
  country_code: string;
  billing_address: string | null;
  billing_country_verified: boolean;
  role: Role;
  suspended: boolean;
  created_at: string;
  updated_at: string;
}

export interface CountryPrice {
  country_code: string;
  country_name: string;
  region: string;
  currency: string;
  monthly_amount: number;
  yearly_amount: number;
  is_active: boolean;
  updated_at: string;
}

export interface Subscription {
  id: string;
  user_id: string;
  plan: Plan;
  status: SubscriptionStatus;
  starts_at: string;
  expires_at: string;
  price_amount: number;
  currency: string;
  country_code: string;
  source: "payment" | "manual" | "complimentary";
  payment_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Payment {
  id: string;
  user_id: string;
  plan: Plan;
  country_code: string;
  currency: string;
  amount: number;
  payment_method: PaymentMethod;
  sender_name: string | null;
  transaction_id: string | null;
  payment_date: string | null;
  receipt_path: string | null;
  status: PaymentStatus;
  admin_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentAccount {
  id: string;
  method: PaymentMethod;
  label: string;
  account_title: string | null;
  account_number: string | null;
  bank_name: string | null;
  iban: string | null;
  swift: string | null;
  bank_address: string | null;
  currencies: string[];
  instructions: string | null;
  is_active: boolean;
  sort_order: number;
  updated_at: string;
}

export interface AuditLog {
  id: number;
  actor_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface RevenueRow {
  currency: string;
  total: number;
  payments: number;
}

export interface MethodRevenueRow extends RevenueRow {
  payment_method: PaymentMethod;
}

export interface CountryRevenueRow extends RevenueRow {
  country_code: string;
}

export interface DashboardStats {
  customers: number;
  paying_customers: number;
  active_subscriptions: number;
  expired_subscriptions: number;
  pending_payments: number;
  approved_payments: number;
  rejected_payments: number;
  monthly_subscribers: number;
  yearly_subscribers: number;
  revenue_by_currency: RevenueRow[];
  revenue_by_method: MethodRevenueRow[];
  revenue_by_country: CountryRevenueRow[];
  today_revenue: RevenueRow[];
  month_revenue: RevenueRow[];
  year_revenue: RevenueRow[];
  recent_payments: Array<{
    id: string;
    user_id: string;
    plan: Plan;
    currency: string;
    amount: number;
    status: PaymentStatus;
    created_at: string;
    full_name: string | null;
    company_name: string | null;
    email: string;
  }>;
  upcoming_expirations: Array<{
    id: string;
    user_id: string;
    plan: Plan;
    expires_at: string;
    full_name: string | null;
    company_name: string | null;
    email: string;
  }>;
}
