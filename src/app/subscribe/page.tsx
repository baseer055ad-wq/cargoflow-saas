import type { Metadata } from "next";
import Link from "next/link";

import { startPaymentAction } from "@/app/actions/payments";
import { DashboardShell } from "@/components/DashboardShell";
import { StatusBadge } from "@/components/StatusBadge";
import { requireUser, getActiveSubscription, getLatestSubscription, isAdminRole } from "@/lib/auth";
import { getPaymentAccounts, getPriceForCountry, resolveBillingCountry, yearlySaving } from "@/lib/pricing";
import { createAdminClient } from "@/lib/supabase/admin";
import { daysRemaining, formatDate, formatMoney, planLabel } from "@/lib/utils";

export const metadata: Metadata = { title: "Plans & renewal" };
export const dynamic = "force-dynamic";

export default async function SubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; error?: string; expired?: string; pending?: string }>;
}) {
  const params = await searchParams;
  const { user, profile, supabase } = await requireUser("/subscribe");
  const active = await getActiveSubscription(supabase, user.id);
  const latest = active || (await getLatestSubscription(supabase, user.id));
  const billingCountry = await resolveBillingCountry(profile);
  const price = await getPriceForCountry(billingCountry);
  const accounts = await getPaymentAccounts();
  const domestic = accounts.filter((account) => account.method === "easypaisa" || account.method === "mcb");
  const international = accounts.find((account) => account.method === "international");
  const internationalConfigured = Boolean(international && (international.iban || international.account_number));
  const canPayLocally = price.currency === "PKR" && domestic.length > 0;
  const canCheckout = canPayLocally || (price.currency !== "PKR" && internationalConfigured);
  const saving = yearlySaving(price);
  const isAdmin = isAdminRole(profile.role);

  const admin = createAdminClient();
  const { data: pendingPayment } = await admin
    .from("payments")
    .select("id, status, plan, amount, currency, created_at")
    .eq("user_id", user.id)
    .in("status", ["draft", "pending", "info_requested"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return (
    <DashboardShell
      profile={profile}
      subscription={latest}
      title="Plan & renewal"
      subtitle={`Regional pricing for ${price.country_name} in ${price.currency}`}
    >
      {params.error ? <div className="alert error">{params.error}</div> : null}
      {params.expired ? (
        <div className="alert warn">
          Your subscription has expired, so premium tools are locked. Your saved documents are safe. Renew below to
          restore access.
        </div>
      ) : null}
      {pendingPayment ? (
        <div className="alert info">
          You have a {pendingPayment.status === "pending" ? "payment awaiting verification" : "payment order in progress"}{" "}
          for {planLabel(pendingPayment.plan as "monthly" | "yearly")} —{" "}
          {formatMoney(pendingPayment.amount, pendingPayment.currency)}.{" "}
          <Link href={`/checkout/payment?id=${pendingPayment.id}`}>
            <b>Continue or check status →</b>
          </Link>
        </div>
      ) : null}

      {active ? (
        <div className="dash-card" style={{ marginBottom: 16 }}>
          <div className="row-between">
            <div>
              <h2>Your access is active</h2>
              <p>
                {planLabel(active.plan)} · expires {formatDate(active.expires_at)} ·{" "}
                {daysRemaining(active.expires_at)} days remaining
              </p>
            </div>
            <StatusBadge status={active.status} />
          </div>
          <p style={{ marginBottom: 0 }}>
            Renewing before expiry adds the new period to your remaining days. There is no automatic charge.
          </p>
        </div>
      ) : null}

      {isAdmin ? (
        <div className="alert success">
          You are signed in as {profile.role}. Owner and admin accounts always have full access and do not need a paid
          subscription.
        </div>
      ) : null}

      <div className="price-grid" style={{ marginBottom: 18 }}>
        <article className="plan-card">
          <span className="plan-badge">MONTHLY</span>
          <h3>Monthly Professional</h3>
          <div className="plan-price">
            {formatMoney(price.monthly_amount, price.currency)} <small>/ month</small>
          </div>
          <p>Full access for 30 days. Renew manually each month — no automatic renewal.</p>
          <ul>
            <li>Every CargoFlow document &amp; tool</li>
            <li>Private cloud workspace</li>
            <li>PDF, print and Excel exports</li>
            <li>Email support</li>
          </ul>
          {canCheckout ? (
            <form action={startPaymentAction}>
              <input type="hidden" name="plan" value="monthly" />
              <button className="btn btn-outline btn-block" type="submit">
                Choose monthly →
              </button>
            </form>
          ) : (
            <Link className="btn btn-outline btn-block" href="/support?topic=international-payment">
              Request payment assistance →
            </Link>
          )}
        </article>

        <article className="plan-card featured">
          <span className="plan-badge">GET 2 MONTHS FREE</span>
          <h3>Yearly Professional</h3>
          <div className="plan-price">
            {formatMoney(price.yearly_amount, price.currency)} <small>/ year</small>
          </div>
          <p>
            {saving > 0
              ? `Save ${formatMoney(saving, price.currency)} compared with 12 monthly payments.`
              : "Best value for a full year."}
          </p>
          <ul>
            <li>Everything in Monthly Professional</li>
            <li>12 months for the price of 10</li>
            <li>Private cloud workspace</li>
            <li>Priority email support</li>
          </ul>
          {canCheckout ? (
            <form action={startPaymentAction}>
              <input type="hidden" name="plan" value="yearly" />
              <button className="btn btn-primary btn-block" type="submit">
                Choose yearly →
              </button>
            </form>
          ) : (
            <Link className="btn btn-primary btn-block" href="/support?topic=international-payment">
              Request payment assistance →
            </Link>
          )}
        </article>
      </div>

      <div className="dash-card">
        <div className="dash-card-head">
          <div>
            <h2>
              {canPayLocally
                ? "How to pay"
                : internationalConfigured
                  ? "International bank transfer"
                  : "International payments"}
            </h2>
            <p>
              {canPayLocally
                ? "Transfer the exact amount, then upload your transaction reference and receipt. Access unlocks after we verify the funds."
                : internationalConfigured
                  ? "Transfer the exact amount to the verified account below, then upload your transaction reference and receipt. Access unlocks after we verify the funds."
                  : "We do not publish unverified international bank details. Contact support and we will confirm the receiving bank, currency and exact amount with you."}
            </p>
          </div>
          <span className="secure-pill">No card details</span>
        </div>

        {canPayLocally ? (
          <>
            <div className="payment-grid">
              {domestic.map((account) => (
                <div className="pay-method" key={account.id}>
                  <div className={`pay-icon ${account.method === "mcb" ? "bank" : ""}`}>
                    {account.method === "mcb" ? "M" : "E"}
                  </div>
                  <div className="pay-info">
                    <small>{account.label}</small>
                    <strong>{account.account_number}</strong>
                    <span>
                      Account name: {account.account_title}
                      {account.bank_name ? ` · ${account.bank_name}` : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <p className="form-field help" style={{ marginTop: 10 }}>
              Only pay to the accounts shown here. CargoFlow never asks for your card number, PIN, OTP or bank password.
            </p>
          </>
        ) : internationalConfigured && international ? (
          <div className="payment-grid">
            <div className="pay-method">
              <div className="pay-icon bank">i</div>
              <div className="pay-info">
                <small>{international.label}</small>
                <strong>{international.iban || international.account_number}</strong>
                <span>
                  Account name: {international.account_title || "—"}
                  {international.bank_name ? ` · ${international.bank_name}` : ""}
                  {international.swift ? ` · SWIFT ${international.swift}` : ""}
                </span>
                {international.bank_address ? <span>{international.bank_address}</span> : null}
                {international.instructions ? <span>{international.instructions}</span> : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="payment-grid">
            <div className="pay-method">
              <div className="pay-icon bank">i</div>
              <div className="pay-info">
                <small>International assistance</small>
                <strong>Contact support before sending money</strong>
                <span>
                  {international?.instructions ||
                    "We will confirm the receiving bank, currency and exact amount with you."}
                </span>
              </div>
              <Link className="btn btn-secondary btn-sm" href="/support?topic=international-payment">
                Contact
              </Link>
            </div>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
