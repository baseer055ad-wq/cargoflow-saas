import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { DashboardShell } from "@/components/DashboardShell";
import { PaymentForm } from "@/components/PaymentForm";
import { StatusBadge } from "@/components/StatusBadge";
import { requireUser, getLatestSubscription } from "@/lib/auth";
import { getPaymentAccounts } from "@/lib/pricing";
import type { Payment } from "@/lib/types";
import { formatDate, formatMoney, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "Payment" };
export const dynamic = "force-dynamic";

export default async function CheckoutPaymentPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const params = await searchParams;
  if (!params.id) redirect("/account/payments");

  const { user, profile, supabase } = await requireUser(`/checkout/payment?id=${params.id}`);
  const latest = await getLatestSubscription(supabase, user.id);

  const { data } = await supabase
    .from("payments")
    .select("*")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!data) notFound();
  const payment = data as Payment;

  if (payment.status === "approved") {
    redirect("/account/payments?approved=1");
  }

  const accounts = await getPaymentAccounts();
  const domestic = accounts.filter((account) => account.method === "easypaisa" || account.method === "mcb");
  const international = accounts.find((account) => account.method === "international");
  const internationalConfigured = Boolean(international && (international.iban || international.account_number));
  const isInternational = payment.payment_method === "international";
  const canPay = isInternational ? internationalConfigured : domestic.length > 0;
  const methods =
    isInternational && international
      ? [{ value: "international", label: international.label }]
      : domestic.map((account) => ({
          value: account.method,
          label: account.label,
        }));

  const editable = payment.status === "draft" || payment.status === "info_requested";

  return (
    <DashboardShell
      profile={profile}
      subscription={latest}
      title="Complete your payment"
      subtitle={`Order ${payment.id.slice(0, 8).toUpperCase()} · ${planLabel(payment.plan)}`}
      actions={
        <Link className="btn btn-secondary btn-sm" href="/account/payments">
          All payments
        </Link>
      }
    >
      <div className="two-col">
        <div className="stack">
          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <h2>Order summary</h2>
                <p>This amount is fixed by your detected region. It is not converted at checkout.</p>
              </div>
              <StatusBadge status={payment.status} />
            </div>
            <div className="table-wrap">
              <table className="dash-table">
                <tbody>
                  <tr>
                    <td>Plan</td>
                    <td className="num">
                      <b>{planLabel(payment.plan)}</b>
                    </td>
                  </tr>
                  <tr>
                    <td>Amount</td>
                    <td className="num">
                      <b>{formatMoney(payment.amount, payment.currency)}</b>
                    </td>
                  </tr>
                  <tr>
                    <td>Region</td>
                    <td className="num">{payment.country_code}</td>
                  </tr>
                  <tr>
                    <td>Created</td>
                    <td className="num">{formatDate(payment.created_at, true)}</td>
                  </tr>
                  {payment.transaction_id ? (
                    <tr>
                      <td>Transaction ID</td>
                      <td className="num">{payment.transaction_id}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {payment.status === "pending" ? (
            <div className="dash-card">
              <h2>Payment awaiting verification</h2>
              <p>
                We received your receipt and transaction reference on {formatDate(payment.updated_at, true)}. Our team
                checks the actual funds in the receiving account before unlocking access. This is usually done manually,
                so please allow some time.
              </p>
              <div className="alert info" style={{ marginBottom: 0 }}>
                You will receive an email when your payment is approved or if we need more information. Your documents
                are safe while you wait.
              </div>
            </div>
          ) : null}

          {payment.status === "info_requested" ? (
            <div className="alert warn">
              <b>More information needed.</b> {payment.admin_note || "Please re-check your receipt and transaction ID."}
            </div>
          ) : null}

          {payment.status === "rejected" ? (
            <div className="dash-card">
              <h2>Payment could not be verified</h2>
              <p>{payment.admin_note || "We could not match this payment to our receiving account."}</p>
              <p>
                If you believe this is a mistake, contact support with your receipt. To try again, create a new order
                from the plans page.
              </p>
              <div className="form-actions">
                <Link className="btn btn-primary" href="/subscribe">
                  Choose a plan again
                </Link>
                <Link className="btn btn-secondary" href="/support">
                  Contact support
                </Link>
              </div>
            </div>
          ) : null}

          {editable ? (
            <div className="dash-card">
              <div className="dash-card-head">
                <div>
                  <h2>Submit your payment details</h2>
                  <p>Enter the transaction reference and attach the receipt. All fields are checked before approval.</p>
                </div>
              </div>
              {canPay ? (
                <PaymentForm paymentId={payment.id} amountLabel={formatMoney(payment.amount, payment.currency)} methods={methods} />
              ) : (
                <div className="alert warn" style={{ marginBottom: 0 }}>
                  International receiving details are not configured yet. Please{" "}
                  <Link href="/support?topic=international-payment">
                    <b>contact support</b>
                  </Link>{" "}
                  so we can confirm the bank, currency and exact amount before you send any money. Do not send funds to
                  unverified details.
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="stack">
          <div className="dash-card">
            <h2>Pay to</h2>
            <p>
              {isInternational
                ? "Send the exact amount by international bank transfer. Keep the bank receipt."
                : "Send the exact amount. Keep the receipt or screenshot from your payment app."}
            </p>
            {canPay ? (
              isInternational && international ? (
                <div className="pay-card">
                  <span className="pay-logo bank">i</span>
                  <div className="pay-details">
                    <small>{international.label}</small>
                    <strong>{international.iban || international.account_number}</strong>
                    <span>{international.account_title || "—"}</span>
                    {international.bank_name ? <span>{international.bank_name}</span> : null}
                    {international.swift ? <span>SWIFT: {international.swift}</span> : null}
                    {international.bank_address ? <span>{international.bank_address}</span> : null}
                  </div>
                </div>
              ) : (
                domestic.map((account) => (
                  <div className="pay-card" key={account.id}>
                    <span className={`pay-logo ${account.method === "mcb" ? "bank" : ""}`}>
                      {account.method === "mcb" ? "M" : "E"}
                    </span>
                    <div className="pay-details">
                      <small>{account.label}</small>
                      <strong>{account.account_number}</strong>
                      <span>{account.account_title}</span>
                      {account.bank_name ? <span>{account.bank_name}</span> : null}
                    </div>
                  </div>
                ))
              )
            ) : (
              <div className="alert info" style={{ marginBottom: 0 }}>
                International bank details are being configured. Contact support for verified instructions.
              </div>
            )}
          </div>

          <div className="dash-card">
            <h2>Safety rules</h2>
            <ul className="check-list">
              <li>Only pay the accounts shown on this page.</li>
              <li>CargoFlow never asks for your card number, PIN, OTP or bank password.</li>
              <li>A receipt screenshot is not proof by itself; we verify the funds received.</li>
              <li>Access activates only after admin approval.</li>
            </ul>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
