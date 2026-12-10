import Link from "next/link";

import { MarketingFooter } from "@/components/MarketingFooter";
import { MarketingHeader } from "@/components/MarketingHeader";
import { CopyButton } from "@/components/CopyButton";
import { getAuthContext } from "@/lib/auth";
import { detectCountry } from "@/lib/geo";
import { getPaymentAccounts, getPriceForCountry, yearlySaving } from "@/lib/pricing";
import { formatMoney } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const country = await detectCountry();
  const price = await getPriceForCountry(country);
  const accounts = await getPaymentAccounts();
  const domesticAccounts = accounts.filter((account) => account.method === "easypaisa" || account.method === "mcb");
  const internationalAccount = accounts.find((account) => account.method === "international");
  const isPakistan = price.currency === "PKR";
  const internationalReady = Boolean(internationalAccount && (internationalAccount.iban || internationalAccount.account_number));
  const canCheckout = isPakistan ? domesticAccounts.length > 0 : internationalReady;
  const saving = yearlySaving(price);

  let signedIn = false;
  try {
    const context = await getAuthContext();
    signedIn = Boolean(context.user);
  } catch {
    signedIn = false;
  }

  const monthlyHref = signedIn ? "/subscribe?plan=monthly" : "/register?plan=monthly";
  const yearlyHref = signedIn ? "/subscribe?plan=yearly" : "/register?plan=yearly";

  return (
    <>
      <MarketingHeader signedIn={signedIn} />
      <main>
        <section className="hero">
          <div className="container hero-grid">
            <div className="hero-copy">
              <span className="eyebrow-pill">PAKISTAN-FOCUSED · GLOBAL TRADE</span>
              <h1>Your import &amp; export paperwork, finally in one place.</h1>
              <p className="hero-sub">
                CargoFlow is a secure workspace for commercial invoices, packing lists, BL worksheets, GD preparation,
                freight calculations and exchange rates — without spreadsheets scattered across your desktop.
              </p>
              <div className="hero-actions">
                <a className="btn btn-primary btn-lg" href="#pricing">
                  View plans — {formatMoney(price.monthly_amount, price.currency)}/mo <span>→</span>
                </a>
                <a className="btn btn-outline btn-lg" href="#features">
                  See what’s included
                </a>
              </div>
              <div className="hero-points">
                <span>✓ Full feature access</span>
                <span>✓ Manual payment verification</span>
                <span>✓ Works on phone &amp; laptop</span>
              </div>
            </div>

            <div className="hero-visual" aria-hidden="true">
              <div className="mock-window">
                <div className="mock-top"><span></span><span></span><span></span><b>CargoFlow</b></div>
                <div className="mock-body">
                  <div className="mock-side"><i className="on"></i><i></i><i></i><i></i><i></i></div>
                  <div className="mock-main">
                    <div className="mock-title">Overview</div>
                    <div className="mock-stats">
                      <div><small>Shipments</small><b>12</b></div>
                      <div><small>Documents</small><b>34</b></div>
                      <div><small>Parties</small><b>18</b></div>
                    </div>
                    <div className="mock-doc"><span className="mock-badge">CI</span><div><b>Commercial Invoice</b><small>CF-2026-014 · US$18,450</small></div><em>Saved</em></div>
                    <div className="mock-doc"><span className="mock-badge alt">PL</span><div><b>Packing List</b><small>CF-2026-014 · 24 cartons</small></div><em>Saved</em></div>
                    <div className="mock-doc"><span className="mock-badge mint">BL</span><div><b>Bill of Lading</b><small>Karachi → Jebel Ali</small></div><em>Draft</em></div>
                    <div className="mock-bar"><span></span></div>
                  </div>
                </div>
              </div>
              <div className="float-card float-card-1"><span className="float-ico">✓</span><div><b>Document ready</b><small>Packing list generated</small></div></div>
              <div className="float-card float-card-2"><span className="float-ico alt">⇄</span><div><b>{price.currency} pricing</b><small>{price.country_name}</small></div></div>
            </div>
          </div>
        </section>

        <section className="trust-strip">
          <div className="container trust-inner">
            <span className="trust-label">BUILT FOR PAKISTANI TRADERS</span>
            <div className="trust-chips">
              <span>Commercial Invoice</span><span>Packing List</span><span>BL Worksheet</span><span>GD Prep</span><span>Freight Calculator</span><span>FX Rates</span>
            </div>
          </div>
        </section>

        <section className="section" id="features">
          <div className="container">
            <div className="section-head">
              <span className="eyebrow">EVERYTHING IN ONE WORKSPACE</span>
              <h2>Less copy-paste. More control.</h2>
              <p>Stop rebuilding the same invoice, packing list and shipment details in different files. CargoFlow keeps your parties, products and documents connected.</p>
            </div>
            <div className="feature-grid">
              <article className="feature"><span className="feature-ico">▤</span><h3>Commercial &amp; Proforma Invoices</h3><p>Clean, consistent invoices with company details, buyer, line items, totals and currency.</p></article>
              <article className="feature"><span className="feature-ico">⬡</span><h3>Packing Lists</h3><p>Packages, quantities, weights and dimensions generated from the same shipment data.</p></article>
              <article className="feature"><span className="feature-ico">▣</span><h3>BL &amp; Shipping Worksheets</h3><p>Prepare Bill of Lading, booking and shipping instruction details before your carrier needs them.</p></article>
              <article className="feature"><span className="feature-ico">☷</span><h3>GD Preparation</h3><p>Organise the information you need for Pakistan customs goods declarations in one place.</p></article>
              <article className="feature"><span className="feature-ico">▦</span><h3>Freight &amp; Landed Cost</h3><p>Estimate freight, insurance, duties and profit so you can quote with confidence.</p></article>
              <article className="feature"><span className="feature-ico">⇄</span><h3>Live Exchange Rates</h3><p>Work in USD, PKR and other major currencies with a quick conversion tool.</p></article>
              <article className="feature"><span className="feature-ico">♧</span><h3>Party &amp; Product Library</h3><p>Save buyers, sellers, agents and products once — reuse them across every shipment.</p></article>
              <article className="feature"><span className="feature-ico">⇩</span><h3>Backup &amp; Cloud Workspace</h3><p>Keep your records private to your account and export a backup whenever you want.</p></article>
            </div>
          </div>
        </section>

        <section className="section" id="business-retail">
          <div className="container">
            <div className="section-head center">
              <span className="eyebrow">NEW · BUSINESS &amp; RETAIL</span>
              <h2>Complete invoice &amp; payment management for your shop</h2>
              <p>Built for Pakistani retailers, wholesalers and service businesses. Professional invoices, payment tracking, customer &amp; product directories — all in one secure workspace.</p>
            </div>
            <div className="feature-grid">
              <article className="feature"><span className="feature-ico">📄</span><h3>Professional Invoice Generator</h3><p>13 product fields, 12+ units, dynamic rows, automatic calculations. 4 templates: Standard A4, Premium, 80mm &amp; 58mm thermal receipts.</p></article>
              <article className="feature"><span className="feature-ico">💰</span><h3>Payment Receipts &amp; Tracker</h3><p>Record payments via Bank Transfer, Easypaisa or TRON/TRX. Auto-generated receipts with running balances per customer.</p></article>
              <article className="feature"><span className="feature-ico">👥</span><h3>Customer Directory</h3><p>Save customers with addresses, tax IDs, phone, email. Quick-pick for invoices. Track outstanding balances automatically.</p></article>
              <article className="feature"><span className="feature-ico">📦</span><h3>Product Directory</h3><p>SKU, barcode, unit, default price, tax rate. Favorite items for quick add. Barcode scanner ready for POS workflows.</p></article>
              <article className="feature"><span className="feature-ico">📊</span><h3>Sales Dashboard &amp; Reports</h3><p>Daily/weekly/monthly/annual sales, outstanding balances, top products, top customers, payment method breakdowns.</p></article>
              <article className="feature"><span className="feature-ico">🌍</span><h3>Multi-Currency with Live Rates</h3><p>PKR, USD, AED, SAR, EUR, GBP. Historical rate snapshots lock invoice values. Auto-conversion for reporting.</p></article>
              <article className="feature"><span className="feature-ico">☁️</span><h3>Cloud Saving &amp; Revision History</h3><p>Unique invoice numbers per business. Full revision history. Protection against accidental deletion. PDF &amp; Excel exports.</p></article>
              <article className="feature"><span className="feature-ico">🔒</span><h3>Enterprise-Grade Security</h3><p>Row-level security, input validation, cross-account isolation. Business payments completely separate from CargoFlow subscriptions.</p></article>
            </div>
            <div className="final-cta" style={{ marginTop: 32, background: "linear-gradient(135deg, #1E3A5F 0%, #2D5A87 100%)", borderRadius: 16, padding: 32, textAlign: "center" }}>
              <h3 style={{ color: "#fff", margin: "0 0 12px" }}>Included with CargoFlow Professional — no extra cost</h3>
              <p style={{ color: "rgba(255,255,255,0.9)", margin: "0 0 20px" }}>Activate your subscription to unlock the Business & Retail module alongside all import/export tools.</p>
              <Link className="btn btn-light btn-lg" href={yearlyHref} style={{ background: "#fff", color: "#1E3A5F" }}>
                Get Yearly Professional <span>→</span>
              </Link>
            </div>
          </div>
        </section>

        <section className="section section-alt" id="how">
          <div className="container">
            <div className="section-head center">
              <span className="eyebrow">HOW IT WORKS</span>
              <h2>Register. Pay. Get verified. Start working.</h2>
              <p>Every subscription is activated manually after we confirm the payment in our receiving account. No free trial and no automatic card charge.</p>
            </div>
            <div className="steps">
              <div className="step"><span className="step-num">01</span><h3>Create your account</h3><p>Register with your business email and company details. Your country is detected securely on the server.</p></div>
              <div className="step"><span className="step-num">02</span><h3>Choose monthly or yearly</h3><p>Pay the fixed price for your region {isPakistan ? "by Easypaisa or MCB bank transfer" : internationalReady ? "by international bank transfer" : "after support confirms the verified receiving details"}. Yearly plans include 2 months free.</p></div>
              <div className="step"><span className="step-num">03</span><h3>Upload your receipt</h3><p>Submit the transaction reference and receipt. We verify the funds and unlock every CargoFlow feature.</p></div>
            </div>
          </div>
        </section>

        <section className="section" id="pricing">
          <div className="container">
            <div className="section-head center">
              <span className="eyebrow">REGIONAL PRICING</span>
              <h2>One workspace. Two simple plans.</h2>
              <p>
                Prices shown for <b>{price.country_name}</b> in <b>{price.currency}</b>. Your region is detected automatically.
                These are fixed regional prices, not live exchange-rate conversions.
              </p>
            </div>

            <div className="pricing-grid">
              <article className="price-card">
                <div className="price-top">
                  <span className="price-badge muted">MONTHLY</span>
                  <h3>Monthly Professional</h3>
                  <div className="price">
                    <span className="currency">{price.currency}</span>
                    <strong>{Number(price.monthly_amount).toLocaleString("en-US")}</strong>
                    <span className="per">/ month</span>
                  </div>
                  <p className="price-note">Full access. Renew manually each month.</p>
                </div>
                <ul className="price-list">
                  <li>Every CargoFlow document &amp; tool</li>
                  <li>Unlimited document creation (fair use)</li>
                  <li>Private cloud workspace</li>
                  <li>PDF, print and Excel exports</li>
                  <li>Email support</li>
                </ul>
                <Link className="btn btn-outline btn-lg btn-block" href={canCheckout ? monthlyHref : "/support?topic=international-payment"}>
                  {canCheckout ? "Subscribe monthly" : "Request payment assistance"} <span>→</span>
                </Link>
                <p className="price-foot">No automatic renewal. Access starts after payment verification.</p>
              </article>

              <article className="price-card featured">
                <div className="price-top">
                  <span className="price-badge">GET 2 MONTHS FREE</span>
                  <h3>Yearly Professional</h3>
                  <div className="price">
                    <span className="currency">{price.currency}</span>
                    <strong>{Number(price.yearly_amount).toLocaleString("en-US")}</strong>
                    <span className="per">/ year</span>
                  </div>
                  <p className="price-note">
                    {saving > 0 ? `Save ${formatMoney(saving, price.currency)} compared with 12 monthly payments.` : "Best value for a full year."}
                  </p>
                </div>
                <ul className="price-list">
                  <li>Everything in Monthly Professional</li>
                  <li>12 months of access for the price of 10</li>
                  <li>Private cloud workspace</li>
                  <li>PDF, print and Excel exports</li>
                  <li>Priority email support</li>
                </ul>
                <Link className="btn btn-primary btn-lg btn-block" href={canCheckout ? yearlyHref : "/support?topic=international-payment"}>
                  {canCheckout ? "Subscribe yearly" : "Request payment assistance"} <span>→</span>
                </Link>
                <p className="price-foot">Renew before expiry and your remaining days are added to the new period.</p>
              </article>
            </div>

            <div className="payment-box" id="payment">
              <div className="payment-head">
                <div>
                  <span className="eyebrow">PAYMENT</span>
                  <h3>
                    {isPakistan
                      ? "Pay by Easypaisa or MCB bank transfer"
                      : internationalReady
                        ? "Pay by international bank transfer"
                        : "International payments are arranged manually"}
                  </h3>
                  <p>
                    {isPakistan
                      ? "Choose a plan, transfer the exact amount, then upload your transaction reference and receipt. We verify the funds before unlocking access."
                      : internationalReady
                        ? "Choose a plan, transfer the exact amount to the verified account below, then upload your transaction reference and receipt. We verify the funds before unlocking access."
                        : "Your regional price is shown above. International receiving details are not published until they are confirmed. Contact support and we will send verified payment instructions."}
                  </p>
                </div>
                <span className="secure-pill">No card details needed</span>
              </div>

              {isPakistan ? (
                <>
                  <div className="payment-grid">
                    {domesticAccounts.map((account) => (
                      <div className="pay-method" key={account.id}>
                        <div className={`pay-icon ${account.method === "mcb" ? "bank" : ""}`}>{account.method === "mcb" ? "M" : "E"}</div>
                        <div className="pay-info">
                          <small>{account.label}</small>
                          <strong>{account.account_number}</strong>
                          <span>Account name: {account.account_title}{account.bank_name ? ` · ${account.bank_name}` : ""}</span>
                        </div>
                        <CopyButton value={account.account_number || ""} label="Copy" />
                      </div>
                    ))}
                  </div>
                  <div className="payment-note">
                    <strong>Before you pay:</strong> register and create your subscription order first, so your payment reference is recorded. We never ask for your card, PIN, OTP or bank password. Only pay to the accounts shown on this page.
                  </div>
                </>
              ) : internationalReady && internationalAccount ? (
                <>
                  <div className="payment-grid">
                    <div className="pay-method">
                      <div className="pay-icon bank">i</div>
                      <div className="pay-info">
                        <small>{internationalAccount.label}</small>
                        <strong>{internationalAccount.iban || internationalAccount.account_number}</strong>
                        <span>
                          Account name: {internationalAccount.account_title || "—"}
                          {internationalAccount.bank_name ? ` · ${internationalAccount.bank_name}` : ""}
                          {internationalAccount.swift ? ` · SWIFT ${internationalAccount.swift}` : ""}
                        </span>
                        {internationalAccount.bank_address ? <span>{internationalAccount.bank_address}</span> : null}
                      </div>
                      <CopyButton value={internationalAccount.iban || internationalAccount.account_number || ""} label="Copy" />
                    </div>
                  </div>
                  <div className="payment-note">
                    <strong>Before you pay:</strong> register and create your subscription order first, so your payment reference is recorded. We never ask for your card, PIN, OTP or bank password. Only pay to the account shown on this page.
                  </div>
                </>
              ) : (
                <div className="payment-grid">
                  <div className="pay-method">
                    <div className="pay-icon bank">i</div>
                    <div className="pay-info">
                      <small>International assistance</small>
                      <strong>Contact support before sending money</strong>
                      <span>{internationalAccount?.instructions || "We will confirm the receiving bank, currency and exact amount with you."}</span>
                    </div>
                    <Link className="btn btn-secondary btn-sm" href="/support?topic=international-payment">Contact</Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="section section-alt" id="faq">
          <div className="container faq-wrap">
            <div className="section-head">
              <span className="eyebrow">QUESTIONS</span>
              <h2>Good to know before you subscribe</h2>
            </div>
            <div className="faq-list">
              <details open><summary>What do I get with a subscription?</summary><p>Full access to CargoFlow Professional: commercial and proforma invoices, packing lists, BL and shipping worksheets, GD preparation, freight and landed-cost tools, exchange rates, party and product libraries, cloud workspace and exports.</p></details>
              <details><summary>Is my data private?</summary><p>Yes. Each customer has a private workspace protected by database row-level security. Your documents are not visible to other customers. Only authorised administrators can access account records for support and payment verification.</p></details>
              <details><summary>How is my payment verified?</summary><p>You submit the transaction ID and receipt after paying. An administrator checks the actual funds in the Easypaisa or MCB account. A screenshot alone is never treated as proof. Access is unlocked only after approval.</p></details>
              <details><summary>Can I use CargoFlow on multiple devices?</summary><p>Yes. Sign in with the same account on your phone, Mac or Windows laptop. Your private workspace is stored in the cloud and stays in sync.</p></details>
              <details><summary>What happens when my subscription expires?</summary><p>Premium tools lock automatically, but your documents are preserved. You can sign in, view your account and renew. Renewing before expiry adds the new period to your remaining days.</p></details>
              <details><summary>Is CargoFlow an official customs portal?</summary><p>No. CargoFlow is an independent document-preparation workspace. It does not submit documents to customs, banks or carriers. Always verify final documents with your customs agent, bank or shipping line.</p></details>
              <details><summary>Do you offer refunds?</summary><p>Please read our <Link href="/legal/refund-policy">Refund Policy</Link> before paying. If something is wrong with your access, contact support and we will help.</p></details>
            </div>
          </div>
        </section>

        <section className="final-cta">
          <div className="container final-inner">
            <div>
              <span className="eyebrow light">READY WHEN YOU ARE</span>
              <h2>Spend less time rebuilding documents.</h2>
              <p>Join CargoFlow Professional and keep every shipment connected.</p>
            </div>
            <div className="final-actions">
              <Link className="btn btn-light btn-lg" href={yearlyHref}>
                Get started <span>→</span>
              </Link>
              <Link className="btn btn-outline-light btn-lg" href="/login">
                I already have an account
              </Link>
            </div>
          </div>
        </section>
      </main>
      <MarketingFooter />
    </>
  );
}
