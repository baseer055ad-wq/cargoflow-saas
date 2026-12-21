import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
  }

  const supabase = await createClient();

  // Get business settings
  const { data: settings } = await supabase
    .from("business_settings")
    .select("id")
    .eq("user_id", context.user.id)
    .maybeSingle();

  if (!settings) {
    return NextResponse.json({ error: "Business not configured" }, { status: 404 });
  }

  const businessId = settings.id;

  // Get current date boundaries
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const yearStart = new Date(now.getFullYear(), 0, 1).toISOString();

  // Today sales
  const { data: todayInvoices } = await supabase
    .from("sales_invoices")
    .select("grand_total")
    .eq("business_settings_id", businessId)
    .gte("invoice_date", todayStart.split("T")[0])
    .eq("is_archived", false);

  const today_sales = todayInvoices?.reduce((sum, inv) => sum + (inv.grand_total || 0), 0) || 0;

  // Weekly sales
  const { data: weekInvoices } = await supabase
    .from("sales_invoices")
    .select("grand_total")
    .eq("business_settings_id", businessId)
    .gte("invoice_date", weekStart.split("T")[0])
    .eq("is_archived", false);

  const weekly_sales = weekInvoices?.reduce((sum, inv) => sum + (inv.grand_total || 0), 0) || 0;

  // Monthly sales
  const { data: monthInvoices } = await supabase
    .from("sales_invoices")
    .select("grand_total")
    .eq("business_settings_id", businessId)
    .gte("invoice_date", monthStart.split("T")[0])
    .eq("is_archived", false);

  const monthly_sales = monthInvoices?.reduce((sum, inv) => sum + (inv.grand_total || 0), 0) || 0;

  // Annual sales
  const { data: yearInvoices } = await supabase
    .from("sales_invoices")
    .select("grand_total")
    .eq("business_settings_id", businessId)
    .gte("invoice_date", yearStart.split("T")[0])
    .eq("is_archived", false);

  const annual_sales = yearInvoices?.reduce((sum, inv) => sum + (inv.grand_total || 0), 0) || 0;

  // Invoice counts by status
  const { data: invoices } = await supabase
    .from("sales_invoices")
    .select("payment_status, grand_total, amount_paid, remaining_balance, customer_id, customer_name, invoice_date, currency")
    .eq("business_settings_id", businessId)
    .eq("is_archived", false);

  const total_invoices = invoices?.length || 0;
  const paid_invoices = invoices?.filter(i => i.payment_status === "paid").length || 0;
  const unpaid_invoices = invoices?.filter(i => i.payment_status === "unpaid").length || 0;
  const partial_invoices = invoices?.filter(i => i.payment_status === "partial").length || 0;
  const overdue_invoices = invoices?.filter(i => i.payment_status === "overdue").length || 0;

  const total_received = invoices?.reduce((sum, inv) => sum + (inv.amount_paid || 0), 0) || 0;
  const total_outstanding = invoices?.reduce((sum, inv) => sum + (inv.remaining_balance || 0), 0) || 0;

  // Best selling products
  const { data: lines } = await supabase
    .from("sales_invoice_lines")
    .select(`
      product_name,
      quantity,
      line_total,
      sales_invoices!inner(business_settings_id, is_archived)
    `)
    .eq("sales_invoices.business_settings_id", businessId)
    .eq("sales_invoices.is_archived", false);

  const productMap = new Map<string, { quantity_sold: number; revenue: number }>();
  lines?.forEach(line => {
    const existing = productMap.get(line.product_name) || { quantity_sold: 0, revenue: 0 };
    existing.quantity_sold += line.quantity || 0;
    existing.revenue += line.line_total || 0;
    productMap.set(line.product_name, existing);
  });

  const best_selling_products = Array.from(productMap.entries())
    .map(([product_name, data]) => ({ product_name, ...data }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10);

  // Recent transactions (invoices + payments)
  const { data: recentInvoices } = await supabase
    .from("sales_invoices")
    .select("id, invoice_number, invoice_date, customer_name, grand_total, payment_status, currency")
    .eq("business_settings_id", businessId)
    .eq("is_archived", false)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(5);

  const { data: recentPayments } = await supabase
    .from("invoice_payments")
    .select("id, payment_number, payment_date, amount, payment_method, status, sales_invoices!inner(customer_name)")
    .eq("business_settings_id", businessId)
    .eq("status", "verified")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(5);

  const recent_transactions = [
    ...(recentInvoices?.map(inv => ({
      id: inv.id,
      type: "invoice" as const,
      invoice_number: inv.invoice_number,
      date: inv.invoice_date,
      customer: inv.customer_name,
      amount: inv.grand_total,
      currency: inv.currency,
      status: inv.payment_status,
    })) || []),
    ...(recentPayments?.map(pay => ({
      id: pay.id,
      type: "payment" as const,
      date: pay.payment_date,
      customer: (pay.sales_invoices as any)?.customer_name,
      amount: pay.amount,
      status: pay.status,
    })) || []),
  ]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 10);

  // Payment method breakdown
  const { data: verifiedPayments } = await supabase
    .from("invoice_payments")
    .select("payment_method, amount")
    .eq("business_settings_id", businessId)
    .eq("status", "verified");

  const methodMap = new Map<string, { count: number; amount: number }>();
  verifiedPayments?.forEach(pay => {
    const existing = methodMap.get(pay.payment_method) || { count: 0, amount: 0 };
    existing.count += 1;
    existing.amount += pay.amount || 0;
    methodMap.set(pay.payment_method, existing);
  });

  const payment_method_breakdown = Array.from(methodMap.entries())
    .map(([method, data]) => ({ method, ...data }));

  // Customer sales summary
  const customerMap = new Map<string, { total_invoices: number; total_amount: number; outstanding: number }>();
  invoices?.forEach(inv => {
    const existing = customerMap.get(inv.customer_name) || { total_invoices: 0, total_amount: 0, outstanding: 0 };
    existing.total_invoices += 1;
    existing.total_amount += inv.grand_total || 0;
    existing.outstanding += inv.remaining_balance || 0;
    customerMap.set(inv.customer_name, existing);
  });

  const customer_sales = Array.from(customerMap.entries())
    .map(([customer_name, data]) => ({ customer_name, ...data }))
    .sort((a, b) => b.total_amount - a.total_amount)
    .slice(0, 10);

  // Sales by currency
  const currencyMap = new Map<string, number>();
  invoices?.forEach(inv => {
    currencyMap.set(inv.currency, (currencyMap.get(inv.currency) || 0) + (inv.grand_total || 0));
  });

  const sales_by_currency = Array.from(currencyMap.entries())
    .map(([currency, amount]) => ({ currency, amount }));

  return NextResponse.json({
    data: {
      today_sales,
      weekly_sales,
      monthly_sales,
      annual_sales,
      total_invoices,
      paid_invoices,
      unpaid_invoices,
      partial_invoices,
      overdue_invoices,
      total_received,
      total_outstanding,
      best_selling_products,
      recent_transactions,
      payment_method_breakdown,
      customer_sales,
      sales_by_currency,
    },
  });
}