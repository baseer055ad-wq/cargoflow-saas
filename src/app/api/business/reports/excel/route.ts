import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { checkBusinessAccessForUser, subscriptionGateResponse } from "@/lib/business/access";
import { createReportExcel } from "@/lib/business/invoice-excel";
import type { SalesReport, ProductSalesReport, CustomerSalesReport, PaymentReport } from "@/lib/types";
import { getPaymentMethodLabel } from "@/lib/business/payment-methods";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Subscription entitlement gate (Business & Retail requires an active subscription)
    const subscriptionGate = await checkBusinessAccessForUser(supabase, user);
    if (!subscriptionGate.allowed) {
      return subscriptionGateResponse(subscriptionGate);
    }

    const body = await request.json();
    const { 
      reportType, 
      dateFrom, 
      dateTo, 
      groupBy = "day",
      currency = "PKR"
    } = body;

    // Fetch report data based on type
    let reportData: any;
    let title: string;
    let period: string;

    switch (reportType) {
      case "sales": {
        // Daily/weekly/monthly/annual sales
        let query = supabase
          .from("sales_invoices")
          .select(`
            id,
            invoice_date,
            grand_total,
            amount_paid,
            remaining_balance,
            payment_status,
            currency,
            exchange_rate
          `)
          .eq("user_id", user.id)
          .eq("is_archived", false)
          .gte("invoice_date", dateFrom)
          .lte("invoice_date", dateTo);

        const { data: invoices } = await query;
        
        if (!invoices || invoices.length === 0) {
          reportData = [];
        } else {
          // Group by period
          const grouped: Record<string, any> = {};
          
          for (const inv of invoices) {
            const date = new Date(inv.invoice_date);
            let periodKey: string;
            
            switch (groupBy) {
              case "week":
                const weekStart = new Date(date);
                weekStart.setDate(date.getDate() - date.getDay());
                periodKey = weekStart.toISOString().split("T")[0];
                break;
              case "month":
                periodKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
                break;
              case "year":
                periodKey = String(date.getFullYear());
                break;
              default:
                periodKey = inv.invoice_date;
            }

            const fx = inv.currency === currency ? 1 : (inv.exchange_rate || 1);
            const amount = (inv.grand_total || 0) * fx;
            const paidAmount = (inv.amount_paid || 0) * fx;
            const outstandingAmount = (inv.remaining_balance || 0) * fx;

            if (!grouped[periodKey]) {
              grouped[periodKey] = { period: periodKey, revenue: 0, invoices: 0, paid: 0, outstanding: 0 };
            }

            grouped[periodKey].revenue += amount;
            grouped[periodKey].invoices += 1;
            grouped[periodKey].paid += paidAmount;
            grouped[periodKey].outstanding += outstandingAmount;
          }
          
          reportData = Object.values(grouped).map((g: any) => ({
            ...g,
            avg_invoice: g.invoices > 0 ? g.revenue / g.invoices : 0,
          })).sort((a, b) => a.period.localeCompare(b.period));
        }
        
        title = "Sales Report";
        period = `${dateFrom} to ${dateTo}`;
        break;
      }
      
      case "products": {
        const { data: lines } = await supabase
          .from("sales_invoice_lines")
          .select(`
            *,
            sales_invoices!inner (
              id,
              invoice_date,
              is_archived,
              currency,
              exchange_rate,
              user_id
            )
          `)
          .eq("sales_invoices.user_id", user.id)
          .eq("sales_invoices.is_archived", false)
          .gte("sales_invoices.invoice_date", dateFrom)
          .lte("sales_invoices.invoice_date", dateTo);

        if (!lines || lines.length === 0) {
          reportData = [];
        } else {
          const grouped: Record<string, any> = {};
          
          for (const line of lines) {
            const inv = line.sales_invoices as any;
            const amount = inv.currency === currency 
              ? line.line_total 
              : line.line_total * (inv.exchange_rate || 1);
            
            const key = line.product_name;
            
            if (!grouped[key]) {
              grouped[key] = {
                product_name: line.product_name,
                sku: line.sku,
                unit: line.unit,
                quantity_sold: 0,
                revenue: 0,
                avg_price: 0,
              };
            }
            
            grouped[key].quantity_sold += line.quantity || 0;
            grouped[key].revenue += amount;
          }
          
          reportData = Object.values(grouped).map((g: any) => ({
            ...g,
            avg_price: g.quantity_sold > 0 ? g.revenue / g.quantity_sold : 0,
          })).sort((a, b) => b.revenue - a.revenue);
        }
        
        title = "Product Sales Report";
        period = `${dateFrom} to ${dateTo}`;
        break;
      }
      
      case "customers": {
        const { data: invoices } = await supabase
          .from("sales_invoices")
          .select(`
            id,
            invoice_date,
            customer_name,
            customer_company_name,
            grand_total,
            amount_paid,
            remaining_balance,
            payment_status,
            currency,
            exchange_rate
          `)
          .eq("user_id", user.id)
          .eq("is_archived", false)
          .gte("invoice_date", dateFrom)
          .lte("invoice_date", dateTo);

        if (!invoices || invoices.length === 0) {
          reportData = [];
        } else {
          const grouped: Record<string, any> = {};
          
          for (const inv of invoices) {
            const key = inv.customer_name || "Unknown Customer";
            const fx = inv.currency === currency ? 1 : (inv.exchange_rate || 1);

            if (!grouped[key]) {
              grouped[key] = {
                customer_name: inv.customer_name || "Unknown",
                company_name: inv.customer_company_name || "",
                invoices: 0,
                revenue: 0,
                paid: 0,
                outstanding: 0,
                last_invoice: inv.invoice_date,
              };
            }

            grouped[key].invoices += 1;
            grouped[key].revenue += (inv.grand_total || 0) * fx;
            grouped[key].paid += (inv.amount_paid || 0) * fx;
            grouped[key].outstanding += (inv.remaining_balance || 0) * fx;
            
            if (new Date(inv.invoice_date) > new Date(grouped[key].last_invoice)) {
              grouped[key].last_invoice = inv.invoice_date;
            }
          }
          
          reportData = Object.values(grouped).sort((a, b) => b.revenue - a.revenue);
        }
        
        title = "Customer Sales Report";
        period = `${dateFrom} to ${dateTo}`;
        break;
      }
      
      case "payments": {
        const { data: payments } = await supabase
          .from("invoice_payments")
          .select(`
            *,
            sales_invoices!inner (
              id,
              invoice_date,
              currency,
              exchange_rate,
              user_id
            )
          `)
          .eq("sales_invoices.user_id", user.id)
          .eq("status", "verified")
          .gte("payment_date", dateFrom)
          .lte("payment_date", dateTo);

        if (!payments || payments.length === 0) {
          reportData = [];
        } else {
          const grouped: Record<string, any> = {};
          
          for (const pay of payments) {
            const inv = pay.sales_invoices as any;
            const amount = inv.currency === currency 
              ? pay.amount 
              : pay.amount * (inv.exchange_rate || 1);
            
            const method = getPaymentMethodLabel(pay.payment_method || "Unknown");
            
            if (!grouped[method]) {
              grouped[method] = {
                payment_method: method,
                count: 0,
                total_amount: 0,
              };
            }
            
            grouped[method].count += 1;
            grouped[method].total_amount += amount;
          }
          
          reportData = Object.values(grouped).sort((a, b) => b.total_amount - a.total_amount);
        }
        
        title = "Payment Method Report";
        period = `${dateFrom} to ${dateTo}`;
        break;
      }
      
      default:
        return NextResponse.json({ error: "Invalid report type" }, { status: 400 });
    }

    // Generate Excel
    const buffer = await createReportExcel(
      reportType,
      title,
      period,
      currency,
      reportData
    );

    return new NextResponse(Buffer.from(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${reportType}-report-${dateFrom}-to-${dateTo}.xlsx"`,
      },
    });
  } catch (error: any) {
    console.error("Report Excel export error:", error);
    return NextResponse.json({ error: error.message || "Failed to generate report" }, { status: 500 });
  }
}