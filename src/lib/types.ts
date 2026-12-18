export type Role = "customer" | "admin" | "owner";
export type Plan = "monthly" | "yearly";
export type PaymentMethod = "easypaisa" | "mcb" | "international";
export type PaymentStatus = "draft" | "pending" | "approved" | "rejected" | "info_requested";
export type SubscriptionStatus = "active" | "expired" | "suspended" | "revoked" | "superseded";

// Business & Retail types
export type BusinessPaymentMethod = "bank_transfer" | "easypaisa" | "tron";
export type InvoicePaymentMethod = "bank_transfer" | "easypaisa" | "tron" | "cash" | "debit_credit_card" | "jazzcash" | "other";
export type InvoicePaymentStatus = "unpaid" | "partial" | "paid" | "overdue";
export type InvoiceTemplate = "standard" | "premium" | "thermal80" | "thermal58";
export type DiscountType = "percentage" | "fixed" | "none";
export type PaymentVerificationStatus = "pending" | "verified" | "rejected";
export type TronQuoteStatus = "pending" | "paid" | "expired" | "cancelled";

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

// ============================================================================
// Business & Retail Types
// ============================================================================

export interface BusinessSettings {
  id: string;
  user_id: string;
  business_name: string;
  company_logo_path: string | null;
  business_address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  tax_registration_number: string | null;
  business_registration_number: string | null;
  authorised_signatory_name: string | null;
  authorised_signatory_title: string | null;
  company_stamp_path: string | null;
  default_currency: string;
  /** Optional IANA workspace timezone (e.g. Asia/Karachi); added by Migration 0010. */
  timezone?: string | null;
  invoice_prefix: string;
  invoice_counter: number;
  invoice_number_format: string;
  tax_enabled: boolean;
  default_tax_percentage: number;
  footer_text: string | null;
  created_at: string;
  updated_at: string;
  payment_accounts?: BusinessPaymentAccount[];
}

export interface BusinessPaymentAccount {
  id: string;
  user_id: string;
  business_settings_id: string;
  method: BusinessPaymentMethod;
  account_type?: BusinessPaymentMethod;
  label: string;
  account_title: string | null;
  account_name?: string | null;
  account_number: string | null;
  bank_name: string | null;
  iban: string | null;
  swift: string | null;
  bank_address: string | null;
  easypaisa_account_holder: string | null;
  easypaisa_mobile_number: string | null;
  tron_wallet_address: string | null;
  currencies: string[];
  instructions: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface BusinessCustomer {
  id: string;
  user_id: string;
  business_settings_id: string;
  customer_name: string;
  company_name: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  customer_reference: string | null;
  tax_registration: string | null;
  notes: string | null;
  outstanding_balance: number;
  total_invoices?: number;
  last_invoice_date?: string | null;
  is_favorite: boolean;
  last_used_at: string | null;
  party_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessProduct {
  id: string;
  user_id: string;
  business_settings_id: string;
  product_name: string;
  description: string | null;
  sku: string | null;
  barcode: string | null;
  unit: string;
  unit_price: number;
  currency: string;
  tax_percentage: number;
  is_active: boolean;
  is_favorite: boolean;
  last_used_at: string | null;
  product_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalesInvoice {
  id: string;
  user_id: string;
  business_settings_id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string | null;
  purchase_order_ref: string | null;
  reference_number?: string | null;
  currency: string;
  exchange_rate: number;
  customer_id: string | null;
  customer_name: string;
  customer_company_name: string | null;
  customer_company?: string | null;
  customer_address: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  customer_reference: string | null;
  payment_terms: string | null;
  payment_status: InvoicePaymentStatus;
  status?: InvoicePaymentStatus;
  subtotal: number;
  discount_type: DiscountType;
  discount_value: number;
  discount_amount?: number;
  total_discount: number;
  total_tax: number;
  tax_amount?: number;
  delivery_charges: number;
  shipping_amount?: number;
  additional_charges: number;
  grand_total: number;
  total_amount?: number;
  amount_paid: number;
  paid_amount?: number;
  remaining_balance: number;
  outstanding_amount?: number;
  previous_balance: number;
  template_id: InvoiceTemplate;
  terms_conditions: string | null;
  notes: string | null;
  revision: number;
  parent_invoice_id: string | null;
  is_draft: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  business_settings?: BusinessSettings;
}

export interface SalesInvoiceLine {
  id: string;
  invoice_id: string;
  line_number: number;
  product_id: string | null;
  product_name: string;
  description: string | null;
  sku: string | null;
  barcode: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  discount_type: DiscountType;
  discount_percentage: number;
  discount_fixed: number;
  line_discount: number;
  tax_percentage: number;
  line_tax: number;
  line_total: number;
  product_snapshot: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface InvoicePayment {
  id: string;
  user_id: string;
  business_settings_id: string;
  invoice_id: string;
  payment_number: string;
  payment_date: string;
  received_date?: string;
  amount: number;
  currency?: string;
  payment_method: InvoicePaymentMethod;
  payment_reference?: string | null;
  transaction_reference: string | null;
  tron_tx_id: string | null;
  tron_amount_trx: number | null;
  tron_exchange_rate: number | null;
  tron_exchange_rate_timestamp: string | null;
  proof_path: string | null;
  proof_uploaded_at: string | null;
  status: PaymentVerificationStatus;
  verified_by: string | null;
  verified_at: string | null;
  admin_note: string | null;
  /** INTERNAL payment notes; never shown on customer receipts/exports. */
  notes?: string | null;
  customer_balance_before: number | null;
  customer_balance_after: number | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentReceipt {
  id: string;
  user_id: string;
  business_settings_id: string;
  invoice_id: string;
  payment_id: string | null;
  receipt_number: string;
  receipt_date: string;
  customer_name: string;
  amount_received: number;
  payment_method: string;
  transaction_reference: string | null;
  remaining_balance: number;
  authorised_signatory: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TronPaymentQuote {
  id: string;
  user_id: string;
  subscription_payment_id: string | null;
  amount_usd: number;
  amount_trx: number;
  exchange_rate: number;
  exchange_rate_source: string;
  exchange_rate_timestamp: string;
  receiving_address: string;
  expires_at: string;
  status: TronQuoteStatus;
  tx_id: string | null;
  verified_at: string | null;
  verified_by: string | null;
  verification_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TronWalletConfig {
  id: string;
  network: string;
  cryptocurrency: string;
  wallet_address: string;
  is_active: boolean;
  updated_by: string | null;
  updated_at: string;
  created_at: string;
}

export interface TronWalletAuditLog {
  id: number;
  wallet_config_id: string;
  actor_id: string;
  action: "created" | "updated" | "deactivated" | "reactivated";
  old_address: string | null;
  new_address: string | null;
  created_at: string;
}

// Business Dashboard Types
export interface BusinessDashboardStats {
  today_sales: number;
  weekly_sales: number;
  monthly_sales: number;
  annual_sales: number;
  total_invoices: number;
  paid_invoices: number;
  unpaid_invoices: number;
  partial_invoices: number;
  overdue_invoices: number;
  total_received: number;
  total_outstanding: number;
  best_selling_products: Array<{
    product_name: string;
    quantity_sold: number;
    revenue: number;
  }>;
  recent_transactions: Array<{
    id: string;
    type: "invoice" | "payment";
    date: string;
    customer: string;
    amount: number;
    status: string;
    invoice_number?: string;
    currency?: string;
  }>;
  payment_method_breakdown: Array<{
    method: string;
    count: number;
    amount: number;
  }>;
  customer_sales: Array<{
    customer_name: string;
    total_invoices: number;
    total_amount: number;
    outstanding: number;
  }>;
  sales_by_currency: Array<{
    currency: string;
    amount: number;
  }>;
}

export interface BusinessReportFilters {
  date_from?: string;
  date_to?: string;
  customer_id?: string;
  product_id?: string;
  payment_status?: InvoicePaymentStatus;
  payment_method?: InvoicePaymentMethod;
  currency?: string;
  invoice_number?: string;
}

export interface SalesReport {
  period: string;
  revenue: number;
  invoices: number;
  avg_invoice: number;
  paid: number;
  outstanding: number;
}

export interface ProductSalesReport {
  product_name: string;
  sku: string;
  unit: string;
  quantity_sold: number;
  revenue: number;
  avg_price: number;
}

export interface CustomerSalesReport {
  customer_name: string;
  company_name: string;
  invoices: number;
  revenue: number;
  paid: number;
  outstanding: number;
  last_invoice: string;
}

export interface PaymentReport {
  payment_method: string;
  count: number;
  total_amount: number;
}
