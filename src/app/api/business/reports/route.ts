import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth";
import { checkBusinessAccess, subscriptionGateResponse } from "@/lib/business/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const context = await getAuthContext();
  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Subscription entitlement gate (Business & Retail requires an active subscription)
  const subscriptionGate = await checkBusinessAccess(context);
  if (!subscriptionGate.allowed) {
    return subscriptionGateResponse(subscriptionGate);
  }

  const { searchParams } = new URL(request.url);
  const report_type = searchParams.get("type") || "sales";
  const date_from = searchParams.get("date_from");
  const date_to = searchParams.get("date_to");
  const customer_id = searchParams.get("customer_id");
  const product_id = searchParams.get("product_id");
  const payment_status = searchParams.get("payment_status");
  const payment_method = searchParams.get("payment_method");
  const currency = searchParams.get("currency");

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

  // Build base query filters
  const buildInvoiceFilter = (query: any) => {
    query = query.eq("business_settings_id", businessId).eq("is_archived", false);
    if (date_from) query = query.gte("invoice_date", date_from);
    if (date_to) query = query.lte("invoice_date", date_to);
    if (customer_id) query = query.eq("customer_id", customer_id);
    if (payment_status) query = query.eq("payment_status", payment_status);
    if (currency) query = query.eq("currency", currency);
    return query;
  };

  const buildPaymentFilter = (query: any) => {
    query = query.eq("business_settings_id", businessId).eq("status", "verified");
    if (date_from) query = query.gte("payment_date", date_from);
    if (date_to) query = query.lte("payment_date", date_to);
    if (payment_method) query = query.eq("payment_method", payment_method);
    return query;
  };

  switch (report_type) {
    case "sales": {
      // Daily/Weekly/Monthly/Annual sales report
      const { data: invoices } = await buildInvoiceFilter(
        supabase.from("sales_invoices").select("*")
      );

      // Group by period
      const periodMap = new Map<string, { count: number; total: number; paid: number; outstanding: number }>();
      
      invoices?.forEach((inv: { invoice_date: string; grand_total: number; amount_paid: number; remaining_balance: number }) => {
        const date = new Date(inv.invoice_date);
        const dayKey = date.toISOString().split("T")[0];
        const weekKey = `${date.getFullYear()}-W${String(Math.ceil((date.getDate() + date.getDay()) / 7)).padStart(2, "0")}`;
        const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
        const yearKey = date.getFullYear().toString();

        [dayKey, weekKey, monthKey, yearKey].forEach(key => {
          const existing = periodMap.get(key) || { count: 0, total: 0, paid: 0, outstanding: 0 };
          existing.count += 1;
          existing.total += inv.grand_total || 0;
          existing.paid += inv.amount_paid || 0;
          existing.outstanding += inv.remaining_balance || 0;
          periodMap.set(key, existing);
        });
      });

      const sales_report = Array.from(periodMap.entries())
        .map(([period, data]) => ({ period, ...data }))
        .sort((a, b) => b.period.localeCompare(a.period));

      return NextResponse.json({ data: { sales_report } });
    }

    case "outstanding": {
      // Outstanding balances report
      const { data: invoices } = await buildInvoiceFilter(
        supabase.from("sales_invoices")
          .select("id, invoice_number, invoice_date, due_date, customer_name, customer_id, grand_total, amount_paid, remaining_balance, payment_status, currency")
          .gt("remaining_balance", 0.005)
          .order("invoice_date", { ascending: true })
      );

      // Group by customer
      const customerMap = new Map<string, { invoices: any[]; total_outstanding: number; oldest_invoice: string }>();
      
      invoices?.forEach((inv: { customer_name: string; remaining_balance: number; invoice_date: string }) => {
        const existing = customerMap.get(inv.customer_name) || { invoices: [], total_outstanding: 0, oldest_invoice: inv.invoice_date };
        existing.invoices.push(inv);
        existing.total_outstanding += inv.remaining_balance || 0;
        if (inv.invoice_date < existing.oldest_invoice) {
          existing.oldest_invoice = inv.invoice_date;
        }
        customerMap.set(inv.customer_name, existing);
      });

      const outstanding_report = Array.from(customerMap.entries())
        .map(([customer_name, data]) => ({ customer_name, ...data }))
        .sort((a, b) => b.total_outstanding - a.total_outstanding);

      return NextResponse.json({ data: { outstanding_report } });
    }

    case "products": {
      // Product sales summary
      const { data: lines } = await supabase
        .from("sales_invoice_lines")
        .select(`
          product_name,
          sku,
          unit,
          quantity,
          unit_price,
          line_discount,
          line_tax,
          line_total,
          sales_invoices!inner(business_settings_id, is_archived, invoice_date, currency)
        `)
        .eq("sales_invoices.business_settings_id", businessId)
        .eq("sales_invoices.is_archived", false);

      // Apply date filters manually since we can't easily filter through join
      let filteredLines = lines || [];
      if (date_from || date_to) {
        filteredLines = filteredLines.filter(line => {
          const invDate = (line.sales_invoices as any)?.invoice_date;
          if (date_from && invDate < date_from) return false;
          if (date_to && invDate > date_to) return false;
          return true;
        });
      }
      if (product_id) {
        filteredLines = filteredLines.filter(line => line.sku === product_id);
      }
      if (currency) {
        filteredLines = filteredLines.filter(line => (line.sales_invoices as any)?.currency === currency);
      }

      const productMap = new Map<string, { 
        product_name: string; 
        sku: string; 
        unit: string;
        total_quantity: number; 
        total_revenue: number; 
        total_discount: number;
        total_tax: number;
        avg_price: number;
        invoice_count: number;
        currencies: Set<string>;
      }>();

      filteredLines.forEach(line => {
        const inv = line.sales_invoices as any;
        const existing = productMap.get(line.product_name) || { 
          product_name: line.product_name, 
          sku: line.sku || "",
          unit: line.unit || "PCS",
          total_quantity: 0, 
          total_revenue: 0, 
          total_discount: 0,
          total_tax: 0,
          avg_price: 0,
          invoice_count: 0,
          currencies: new Set<string>()
        };
        existing.total_quantity += line.quantity || 0;
        existing.total_revenue += line.line_total || 0;
        existing.total_discount += line.line_discount || 0;
        existing.total_tax += line.line_tax || 0;
        existing.avg_price = existing.total_quantity > 0 ? existing.total_revenue / existing.total_quantity : 0;
        existing.invoice_count += 1;
        if (inv?.currency) existing.currencies.add(inv.currency);
        productMap.set(line.product_name, existing);
      });

      const product_report = Array.from(productMap.values())
        .map(p => ({
          ...p,
          currencies: Array.from(p.currencies),
        }))
        .sort((a, b) => b.total_revenue - a.total_revenue);

      return NextResponse.json({ data: { product_report } });
    }

    case "customers": {
      // Customer sales summary
      const { data: invoices } = await buildInvoiceFilter(
        supabase.from("sales_invoices")
          .select("customer_name, customer_id, grand_total, amount_paid, remaining_balance, payment_status, invoice_date, currency")
      );

      const customerMap = new Map<string, { 
        customer_name: string; 
        customer_id: string;
        total_invoices: number; 
        total_sales: number; 
        total_paid: number; 
        total_outstanding: number;
        paid_invoices: number;
        unpaid_invoices: number;
        partial_invoices: number;
        overdue_invoices: number;
        avg_invoice_value: number;
        last_invoice_date: string;
        currencies: Set<string>;
      }>();

      invoices?.forEach((inv: { customer_name: string; customer_id: string | null; grand_total: number; amount_paid: number; remaining_balance: number; payment_status: string; invoice_date: string; currency: string }) => {
        const existing = customerMap.get(inv.customer_name) || { 
          customer_name: inv.customer_name, 
          customer_id: inv.customer_id || "",
          total_invoices: 0, 
          total_sales: 0, 
          total_paid: 0, 
          total_outstanding: 0,
          paid_invoices: 0,
          unpaid_invoices: 0,
          partial_invoices: 0,
          overdue_invoices: 0,
          avg_invoice_value: 0,
          last_invoice_date: inv.invoice_date,
          currencies: new Set<string>()
        };
        existing.total_invoices += 1;
        existing.total_sales += inv.grand_total || 0;
        existing.total_paid += inv.amount_paid || 0;
        existing.total_outstanding += inv.remaining_balance || 0;
        existing.avg_invoice_value = existing.total_sales / existing.total_invoices;
        if (inv.payment_status === "paid") existing.paid_invoices++;
        else if (inv.payment_status === "unpaid") existing.unpaid_invoices++;
        else if (inv.payment_status === "partial") existing.partial_invoices++;
        else if (inv.payment_status === "overdue") existing.overdue_invoices++;
        if (inv.invoice_date > existing.last_invoice_date) {
          existing.last_invoice_date = inv.invoice_date;
        }
        if (inv.currency) existing.currencies.add(inv.currency);
        customerMap.set(inv.customer_name, existing);
      });

      const customer_report = Array.from(customerMap.values())
        .map(c => ({
          ...c,
          currencies: Array.from(c.currencies),
        }))
        .sort((a, b) => b.total_sales - a.total_sales);

      return NextResponse.json({ data: { customer_report } });
    }

    case "payments": {
      // Payment method summary
      const { data: payments } = await buildPaymentFilter(
        supabase.from("invoice_payments")
          .select("payment_method, amount, payment_date, transaction_reference, tron_tx_id, sales_invoices!inner(customer_name, currency)")
      );

      // Apply filters
      let filteredPayments = payments || [];
      if (customer_id) {
        filteredPayments = filteredPayments.filter((p: { sales_invoices: { customer_name: string | null } | null }) => (p.sales_invoices as any)?.customer_name);
      }
      if (currency) {
        filteredPayments = filteredPayments.filter((p: { sales_invoices: { currency: string } | null }) => (p.sales_invoices as any)?.currency === currency);
      }

      const methodMap = new Map<string, { 
        method: string; 
        count: number; 
        total_amount: number; 
        avg_amount: number;
        transactions: any[];
        currencies: Set<string>;
      }>();

      filteredPayments.forEach((pay: { payment_method: string; amount: number; payment_date: string; transaction_reference: string | null; tron_tx_id: string | null; sales_invoices: { customer_name: string | null; currency: string } | null }) => {
        const inv = pay.sales_invoices as any;
        const existing = methodMap.get(pay.payment_method) || { 
          method: pay.payment_method, 
          count: 0, 
          total_amount: 0, 
          avg_amount: 0,
          transactions: [],
          currencies: new Set<string>()
        };
        existing.count += 1;
        existing.total_amount += pay.amount || 0;
        existing.avg_amount = existing.total_amount / existing.count;
        existing.transactions.push({
          date: pay.payment_date,
          amount: pay.amount,
          customer: inv?.customer_name,
          reference: pay.transaction_reference,
          tron_tx_id: pay.tron_tx_id,
        });
        if (inv?.currency) existing.currencies.add(inv.currency);
        methodMap.set(pay.payment_method, existing);
      });

      const payment_report = Array.from(methodMap.values())
        .map(p => ({
          ...p,
          currencies: Array.from(p.currencies),
        }))
        .sort((a, b) => b.total_amount - a.total_amount);

      return NextResponse.json({ data: { payment_report } });
    }

    case "tax": {
      // Tax summary report
      const { data: lines } = await supabase
        .from("sales_invoice_lines")
        .select(`
          tax_percentage,
          line_tax,
          line_total,
          sales_invoices!inner(business_settings_id, is_archived, invoice_date, currency)
        `)
        .eq("sales_invoices.business_settings_id", businessId)
        .eq("sales_invoices.is_archived", false);

      let filteredLines = lines || [];
      if (date_from || date_to) {
        filteredLines = filteredLines.filter(line => {
          const invDate = (line.sales_invoices as any)?.invoice_date;
          if (date_from && invDate < date_from) return false;
          if (date_to && invDate > date_to) return false;
          return true;
        });
      }
      if (currency) {
        filteredLines = filteredLines.filter(line => (line.sales_invoices as any)?.currency === currency);
      }

      const taxMap = new Map<number, { 
        tax_percentage: number; 
        taxable_amount: number; 
        tax_amount: number; 
        line_count: number;
        currencies: Set<string>;
      }>();

      filteredLines.forEach(line => {
        const inv = line.sales_invoices as any;
        const taxPct = line.tax_percentage || 0;
        const existing = taxMap.get(taxPct) || { 
          tax_percentage: taxPct, 
          taxable_amount: 0, 
          tax_amount: 0, 
          line_count: 0,
          currencies: new Set<string>()
        };
        const taxable = (line.line_total || 0) - (line.line_tax || 0);
        existing.taxable_amount += taxable;
        existing.tax_amount += line.line_tax || 0;
        existing.line_count += 1;
        if (inv?.currency) existing.currencies.add(inv.currency);
        taxMap.set(taxPct, existing);
      });

      const tax_report = Array.from(taxMap.values())
        .map(t => ({
          ...t,
          currencies: Array.from(t.currencies),
        }))
        .sort((a, b) => a.tax_percentage - b.tax_percentage);

      return NextResponse.json({ data: { tax_report } });
    }

    default:
      return NextResponse.json({ error: "Invalid report type" }, { status: 400 });
  }
}