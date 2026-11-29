import type { Metadata } from "next";
import Link from "next/link";

import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { getLatestSubscription, requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Payment } from "@/lib/types";
import { formatDate, formatMoney, paymentMethodLabel, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "My payments" };
export const dynamic = "force-dynamic";

export default async function AccountPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ submitted?: string; approved?: string }>;
}) {
  const params = await searchParams;
  const { user, profile, supabase } = await requireUser("/account/payments");
  const latest = await getLatestSubscription(supabase, user.id);

  const { data } = await supabase
    .from("payments")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  const payments = (data || []) as Payment[];
  const admin = createAdminClient();

  const receiptUrls: Record<string, string> = {};
  for (const payment of payments) {
    if (payment.receipt_path) {
      const { data: signed } = await admin.storage.from("receipts").createSignedUrl(payment.receipt_path, 600);
      if (signed?.signedUrl) receiptUrls[payment.id] = signed.signedUrl;
    }
  }

  return (
    <DashboardShell
      profile={profile}
      subscription={latest}
      title="Payments"
      subtitle="Every payment submission and its verification status"
      actions={
        <Link className="btn btn-primary btn-sm" href="/subscribe">
          New payment
        </Link>
      }
    >
      {params.submitted ? (
        <div className="alert success">
          Your payment details and receipt were submitted. Access unlocks after we verify the funds in the receiving
          account. You will receive an email when it is approved.
        </div>
      ) : null}
      {params.approved ? <div className="alert success">This payment is approved and your access is active.</div> : null}

      <div className="dash-card">
        <div className="dash-card-head">
          <div>
            <h2>Payment history</h2>
            <p>Receipt links expire after 10 minutes for security.</p>
          </div>
        </div>

        {payments.length === 0 ? (
          <div className="empty-state">
            <b>No payments yet</b>
            <p>Choose a plan to create your first payment order.</p>
            <Link className="btn btn-primary" href="/subscribe">
              View plans
            </Link>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Plan</th>
                  <th>Amount</th>
                  <th>Method</th>
                  <th>Transaction</th>
                  <th>Status</th>
                  <th>Receipt</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => (
                  <tr key={payment.id}>
                    <td>
                      {formatDate(payment.created_at)}
                      <small>#{payment.id.slice(0, 8).toUpperCase()}</small>
                    </td>
                    <td>{planLabel(payment.plan)}</td>
                    <td className="num">{formatMoney(payment.amount, payment.currency)}</td>
                    <td>{paymentMethodLabel(payment.payment_method)}</td>
                    <td>{payment.transaction_id || "—"}</td>
                    <td>
                      <StatusBadge status={payment.status} />
                      {payment.admin_note ? <small>{payment.admin_note}</small> : null}
                    </td>
                    <td>
                      {receiptUrls[payment.id] ? (
                        <a href={receiptUrls[payment.id]} target="_blank" rel="noopener">
                          View
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {payment.status === "draft" || payment.status === "info_requested" ? (
                        <Link className="btn btn-secondary btn-sm" href={`/checkout/payment?id=${payment.id}`}>
                          Complete
                        </Link>
                      ) : payment.status === "pending" ? (
                        <Link className="btn btn-secondary btn-sm" href={`/checkout/payment?id=${payment.id}`}>
                          Details
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
