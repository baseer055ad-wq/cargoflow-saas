import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  approvePaymentAction,
  rejectPaymentAction,
  requestInfoAction,
} from "@/app/actions/admin";
import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Payment, Profile, Subscription } from "@/lib/types";
import { formatDate, formatMoney, paymentMethodLabel, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "Review payment" };
export const dynamic = "force-dynamic";

export default async function AdminPaymentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string; error?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const { profile: adminProfile } = await requireAdmin();
  const admin = createAdminClient();

  const { data: paymentData } = await admin.from("payments").select("*").eq("id", id).maybeSingle();
  if (!paymentData) notFound();
  const payment = paymentData as Payment;

  const { data: customerData } = await admin.from("profiles").select("*").eq("id", payment.user_id).maybeSingle();
  const customer = customerData as Profile | null;

  const { data: subscriptions } = await admin
    .from("subscriptions")
    .select("*")
    .eq("user_id", payment.user_id)
    .order("created_at", { ascending: false })
    .limit(5);
  const subscriptionList = (subscriptions || []) as Subscription[];

  let receiptUrl: string | null = null;
  if (payment.receipt_path) {
    const { data: signed } = await admin.storage.from("receipts").createSignedUrl(payment.receipt_path, 900);
    receiptUrl = signed?.signedUrl || null;
  }

  const isPdf = payment.receipt_path?.toLowerCase().endsWith(".pdf");
  const canReview = payment.status === "pending" || payment.status === "info_requested";

  return (
    <DashboardShell
      profile={adminProfile}
      title={`Review payment #${payment.id.slice(0, 8).toUpperCase()}`}
      subtitle={`${planLabel(payment.plan)} · ${formatMoney(payment.amount, payment.currency)}`}
      actions={
        <Link className="btn btn-secondary btn-sm" href="/admin/payments">
          Back to payments
        </Link>
      }
    >
      {query.message ? <div className="alert success">{query.message}</div> : null}
      {query.error ? <div className="alert error">{query.error}</div> : null}

      <div className="alert warn">
        <b>Verify the money first.</b> A receipt screenshot is not proof of payment. Confirm the exact amount and
        transaction reference in your Easypaisa or MCB account before approving.
      </div>

      <div className="two-col">
        <div className="stack">
          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Payment details</h2>
                <p>Submitted by the customer for manual verification.</p>
              </div>
              <StatusBadge status={payment.status} />
            </div>
            <div className="table-wrap">
              <table className="dash-table">
                <tbody>
                  <tr>
                    <td>Customer</td>
                    <td>
                      <b>{customer?.company_name || customer?.full_name || "—"}</b>
                      <small>{customer?.email || "—"}</small>
                    </td>
                  </tr>
                  <tr>
                    <td>Phone</td>
                    <td>{customer?.phone || "—"}</td>
                  </tr>
                  <tr>
                    <td>Country</td>
                    <td>
                      {payment.country_code}
                      {customer?.billing_country_verified ? " · verified" : " · not verified"}
                    </td>
                  </tr>
                  <tr>
                    <td>Plan</td>
                    <td>{planLabel(payment.plan)}</td>
                  </tr>
                  <tr>
                    <td>Expected amount</td>
                    <td>
                      <b>{formatMoney(payment.amount, payment.currency)}</b>
                    </td>
                  </tr>
                  <tr>
                    <td>Method</td>
                    <td>{paymentMethodLabel(payment.payment_method)}</td>
                  </tr>
                  <tr>
                    <td>Sender name</td>
                    <td>{payment.sender_name || "—"}</td>
                  </tr>
                  <tr>
                    <td>Transaction ID</td>
                    <td>
                      <b>{payment.transaction_id || "—"}</b>
                    </td>
                  </tr>
                  <tr>
                    <td>Payment date</td>
                    <td>{formatDate(payment.payment_date)}</td>
                  </tr>
                  <tr>
                    <td>Submitted</td>
                    <td>{formatDate(payment.created_at, true)}</td>
                  </tr>
                  <tr>
                    <td>Reviewed</td>
                    <td>{payment.reviewed_at ? formatDate(payment.reviewed_at, true) : "—"}</td>
                  </tr>
                  {payment.admin_note ? (
                    <tr>
                      <td>Admin note</td>
                      <td>{payment.admin_note}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Receipt</h2>
                <p>Private file. The signed link expires in 15 minutes.</p>
              </div>
              {receiptUrl ? (
                <a className="btn btn-secondary btn-sm" href={receiptUrl} target="_blank" rel="noopener">
                  Open original
                </a>
              ) : null}
            </div>
            {receiptUrl ? (
              <div className="receipt-frame">
                {isPdf ? (
                  <iframe src={receiptUrl} title="Payment receipt" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={receiptUrl} alt="Payment receipt" />
                )}
              </div>
            ) : (
              <div className="empty-state">
                <b>No receipt uploaded</b>
                The customer has not attached a receipt.
              </div>
            )}
          </div>

          {canReview ? (
            <div className="dash-card">
              <h2>Decision</h2>
              <p>Approving activates or extends the subscription immediately and emails the customer.</p>

              <form action={approvePaymentAction} style={{ marginTop: 12 }}>
                <input type="hidden" name="paymentId" value={payment.id} />
                <div className="form-field">
                  <label htmlFor="approve-note">Approval note (optional)</label>
                  <textarea id="approve-note" name="note" rows={2} placeholder="Verified in MCB account on 29 Nov." />
                </div>
                <label className="checkbox-row" style={{ margin: "10px 0" }}>
                  <input type="checkbox" name="confirmFunds" required />
                  I verified the funds and transaction reference in the receiving account.
                </label>
                <button className="btn btn-success" type="submit">
                  Approve payment &amp; activate access
                </button>
              </form>

              <hr className="sep" />

              <form action={requestInfoAction} style={{ marginTop: 12 }}>
                <input type="hidden" name="paymentId" value={payment.id} />
                <div className="form-field">
                  <label htmlFor="info-note">What do you need from the customer?</label>
                  <textarea
                    id="info-note"
                    name="note"
                    rows={2}
                    required
                    placeholder="Please send a clearer photo of the receipt showing the transaction ID."
                  />
                </div>
                <button className="btn btn-secondary" type="submit" style={{ marginTop: 8 }}>
                  Request more information
                </button>
              </form>

              <hr className="sep" />

              <form action={rejectPaymentAction} style={{ marginTop: 12 }}>
                <input type="hidden" name="paymentId" value={payment.id} />
                <div className="form-field">
                  <label htmlFor="reject-note">Rejection reason (shown to the customer)</label>
                  <textarea
                    id="reject-note"
                    name="note"
                    rows={2}
                    required
                    placeholder="No matching payment was found in the receiving account."
                  />
                </div>
                <button className="btn btn-danger" type="submit" style={{ marginTop: 8 }}>
                  Reject payment
                </button>
              </form>
            </div>
          ) : null}
        </div>

        <div className="stack">
          <div className="dash-card">
            <h2>Customer</h2>
            <p>
              {customer?.company_name || customer?.full_name}
              <br />
              {customer?.email}
            </p>
            {customer ? (
              <Link className="btn btn-secondary btn-block" href={`/admin/customers/${customer.id}`}>
                Open customer record
              </Link>
            ) : null}
          </div>

          <div className="dash-card">
            <h2>Subscription history</h2>
            {subscriptionList.length === 0 ? (
              <div className="empty-state">No subscriptions yet.</div>
            ) : (
              <div className="timeline">
                {subscriptionList.map((subscription) => (
                  <div className="timeline-item" key={subscription.id}>
                    <span className="timeline-dot"></span>
                    <div>
                      <b>{planLabel(subscription.plan)}</b>
                      <small>
                        {formatDate(subscription.starts_at)} → {formatDate(subscription.expires_at)}
                      </small>
                      <StatusBadge status={subscription.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="dash-card">
            <h2>Payment safety</h2>
            <p style={{ marginBottom: 0 }}>
              Never approve based only on a screenshot. Check the sender name, amount, date and transaction ID against
              your actual account statement.
            </p>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
