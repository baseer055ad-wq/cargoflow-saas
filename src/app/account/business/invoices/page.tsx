"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { createClient } from "@/lib/supabase/client";
import { SubscriptionGate } from "@/components/SubscriptionGate";
import type { SalesInvoice, BusinessCustomer } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";

function InvoicesPageInner() {
  const [profile, setProfile] = useState<{ full_name: string | null; company_name: string | null; email: string; role: "customer" | "admin" | "owner" } | null>(null);
  const [subscription, setSubscription] = useState<{ plan: "monthly" | "yearly"; status: string; expires_at: string } | null>(null);
  const [invoices, setInvoices] = useState<SalesInvoice[]>([]);
  const [customers, setCustomers] = useState<BusinessCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({
    status: "",
    customer_id: "",
    date_from: "",
    date_to: "",
    search: "",
  });
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0 });
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    async function loadData() {
      const supabase = createClient();
      
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        window.location.href = "/login";
        return;
      }

      // Get profile
      const { data: profileData } = await supabase
        .from("profiles")
        .select("full_name, company_name, email, role")
        .eq("id", user.id)
        .maybeSingle();

      if (profileData) {
        setProfile(profileData as any);
      }

      // Get subscription
      const { data: subData } = await supabase
        .from("subscriptions")
        .select("plan, status, expires_at")
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();

      if (subData) {
        setSubscription(subData as any);
      }

      // Get customers for filter
      const { data: customersData } = await supabase
        .from("business_customers")
        .select("id, customer_name")
        .eq("user_id", user.id)
        .order("customer_name", { ascending: true });

      if (customersData) {
        setCustomers(customersData as any);
      }

      await loadInvoices();
      setLoading(false);
    }

    loadData();
  }, []);

  const loadInvoices = async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const params = new URLSearchParams();
    params.set("is_archived", showArchived.toString());
    if (filters.status) params.set("status", filters.status);
    if (filters.customer_id) params.set("customer_id", filters.customer_id);
    if (filters.date_from) params.set("date_from", filters.date_from);
    if (filters.date_to) params.set("date_to", filters.date_to);
    params.set("limit", pagination.limit.toString());
    params.set("offset", ((pagination.page - 1) * pagination.limit).toString());

    const response = await fetch(`/api/business/invoices?${params.toString()}`);
    const result = await response.json();
    
    if (result.data) {
      setInvoices(result.data);
      setPagination(prev => ({ ...prev, total: result.data.length }));
    }
  };

  useEffect(() => {
    loadInvoices();
  }, [filters, pagination.page, showArchived]);

  const handleFilterChange = (key: string, value: string) => {
    setFilters(prev => ({ ...prev, [key]: value }));
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this invoice? This cannot be undone.")) return;

    try {
      const response = await fetch(`/api/business/invoices/${id}`, {
        method: "DELETE",
      });
      
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to delete");
      
      setInvoices(prev => prev.filter(inv => inv.id !== id));
    } catch (error: any) {
      alert(error.message);
    }
  };

  const handleArchive = async (id: string) => {
    if (!confirm("Archive this invoice?")) return;

    try {
      const response = await fetch(`/api/business/invoices/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_archived: true }),
      });
      
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to archive");
      
      setInvoices(prev => prev.map(inv => inv.id === id ? { ...inv, is_archived: true } : inv));
    } catch (error: any) {
      alert(error.message);
    }
  };

  const handleRestore = async (id: string) => {
    try {
      const response = await fetch(`/api/business/invoices/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_archived: false }),
      });
      
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to restore");
      
      setInvoices(prev => prev.map(inv => inv.id === id ? { ...inv, is_archived: false } : inv));
    } catch (error: any) {
      alert(error.message);
    }
  };

  if (loading) {
    return (
      <DashboardShell
        profile={{ full_name: "", company_name: "", email: "", role: "customer" }}
        title="Invoice History"
        subtitle="Loading..."
      >
        <div className="loading">Loading...</div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      profile={profile!}
      subscription={subscription}
      title="Invoice History"
      subtitle={`Showing ${showArchived ? "archived" : "active"} invoices`}
    >
      {/* Filters */}
      <div className="filters-bar">
        <div className="filter-group">
          <input
            type="text"
            placeholder="Search invoice #, customer..."
            value={filters.search}
            onChange={(e) => handleFilterChange("search", e.target.value)}
            className="filter-input"
          />
        </div>
        <div className="filter-group">
          <select value={filters.status} onChange={(e) => handleFilterChange("status", e.target.value)}>
            <option value="">All Status</option>
            <option value="unpaid">Unpaid</option>
            <option value="partial">Partial</option>
            <option value="paid">Paid</option>
            <option value="overdue">Overdue</option>
          </select>
        </div>
        <div className="filter-group">
          <select value={filters.customer_id} onChange={(e) => handleFilterChange("customer_id", e.target.value)}>
            <option value="">All Customers</option>
            {customers.map(c => (
              <option key={c.id} value={c.id}>{c.customer_name}</option>
            ))}
          </select>
        </div>
        <div className="filter-group">
          <input
            type="date"
            value={filters.date_from}
            onChange={(e) => handleFilterChange("date_from", e.target.value)}
            placeholder="From"
          />
        </div>
        <div className="filter-group">
          <input
            type="date"
            value={filters.date_to}
            onChange={(e) => handleFilterChange("date_to", e.target.value)}
            placeholder="To"
          />
        </div>
        <div className="filter-group">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show Archived
          </label>
        </div>
        <Link href="/account/business/invoice-generator" className="btn btn-primary">
          + Create Invoice
        </Link>
      </div>

      {/* Invoices Table */}
      <div className="table-responsive">
        <table className="data-table">
          <thead>
            <tr>
              <th>Invoice #</th>
              <th>Date</th>
              <th>Due Date</th>
              <th>Customer</th>
              <th>Currency</th>
              <th>Amount</th>
              <th>Paid</th>
              <th>Balance</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {invoices.length === 0 ? (
              <tr>
                <td colSpan={10} style={{ textAlign: "center", padding: 40 }}>
                  No invoices found
                </td>
              </tr>
            ) : (
              invoices.map(invoice => (
                <tr key={invoice.id}>
                  <td>
                    <Link href={`/account/business/invoices/${invoice.id}`} className="link">
                      {invoice.invoice_number}
                    </Link>
                  </td>
                  <td>{new Date(invoice.invoice_date).toLocaleDateString()}</td>
                  <td>{invoice.due_date ? new Date(invoice.due_date).toLocaleDateString() : "-"}</td>
                  <td>
                    {invoice.customer_name}
                    {invoice.customer_company_name && (
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        {invoice.customer_company_name}
                      </div>
                    )}
                  </td>
                  <td>{invoice.currency}</td>
                  <td>{formatMoney(invoice.grand_total, invoice.currency)}</td>
                  <td>{formatMoney(invoice.amount_paid, invoice.currency)}</td>
                  <td className={invoice.remaining_balance > 0 ? "text-danger" : "text-success"}>
                    {formatMoney(invoice.remaining_balance, invoice.currency)}
                  </td>
                  <td>
                    <StatusBadge status={invoice.payment_status} />
                  </td>
                  <td>
                    <div className="action-buttons">
                      <Link href={`/account/business/invoices/${invoice.id}`} className="btn btn-sm">View</Link>
                      <Link href={`/account/business/invoices/${invoice.id}/print`} className="btn btn-sm">Print</Link>
                      <Link href={`/account/business/invoices/${invoice.id}/edit`} className="btn btn-sm btn-secondary">Edit</Link>
                      {invoice.remaining_balance > 0 && (
                        <Link href={`/account/business/invoices/${invoice.id}?payment=1`} className="btn btn-sm btn-secondary">Record Payment</Link>
                      )}
                      {showArchived ? (
                        <button className="btn btn-sm btn-secondary" onClick={() => handleRestore(invoice.id)}>
                          Restore
                        </button>
                      ) : (
                        <>
                          <button className="btn btn-sm btn-secondary" onClick={() => handleArchive(invoice.id)}>
                            Archive
                          </button>
                          <button className="btn btn-sm btn-danger" onClick={() => handleDelete(invoice.id)}>
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {pagination.total > pagination.limit && (
        <div className="pagination">
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setPagination(prev => ({ ...prev, page: prev.page - 1 }))}
            disabled={pagination.page === 1}
          >
            Previous
          </button>
          <span style={{ padding: "0 16px", display: "flex", alignItems: "center" }}>
            Page {pagination.page}
          </span>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setPagination(prev => ({ ...prev, page: prev.page + 1 }))}
            disabled={invoices.length < pagination.limit}
          >
            Next
          </button>
        </div>
      )}
    </DashboardShell>
  );
}

export default function InvoicesPage() {
  return (
    <SubscriptionGate title="Invoice History">
      <InvoicesPageInner />
    </SubscriptionGate>
  );
}
