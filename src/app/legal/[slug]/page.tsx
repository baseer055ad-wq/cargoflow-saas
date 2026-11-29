import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MarketingFooter } from "@/components/MarketingFooter";
import { MarketingHeader } from "@/components/MarketingHeader";
import { getAuthContext } from "@/lib/auth";

interface LegalPage {
  title: string;
  eyebrow: string;
  intro: string;
  sections: Array<{ heading: string; body: string[] }>;
}

const PAGES: Record<string, LegalPage> = {
  about: {
    title: "About CargoFlow",
    eyebrow: "ABOUT",
    intro:
      "CargoFlow is an independent document-preparation workspace for import and export businesses, built with Pakistani traders in mind and usable by international teams.",
    sections: [
      {
        heading: "What CargoFlow does",
        body: [
          "CargoFlow brings commercial invoices, proforma invoices, packing lists, Bill of Lading worksheets, customs goods declaration preparation, freight and landed-cost calculations, exchange-rate tools, party records and product records into one workspace.",
          "It is a preparation and record-keeping tool. It does not submit documents to customs, banks, shipping lines or any government portal.",
        ],
      },
      {
        heading: "Who runs it",
        body: [
          "CargoFlow is operated from Pakistan. Support is available by email at support@cargoflowpk.xyz and by WhatsApp at 0320 2089445.",
          "The service is billed in fixed regional prices. It is not affiliated with Pakistan Customs, the State Bank of Pakistan, Easypaisa, MCB Bank or any shipping line.",
        ],
      },
      {
        heading: "Our approach to security",
        body: [
          "Accounts are protected by Supabase authentication. Customer records are isolated with database row-level security. Payment receipts are stored in a private bucket and shared through short-lived links.",
          "Administrator accounts require a password plus a time-based one-time code from an authenticator app. Every payment approval, subscription change and pricing change is recorded in an audit log.",
        ],
      },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    eyebrow: "PRIVACY",
    intro:
      "This policy explains what CargoFlow collects, why it is needed, and how customer data is protected. It applies to the website and the subscription workspace.",
    sections: [
      {
        heading: "Information we collect",
        body: [
          "Account details: name, company name, business email, phone number, business address and detected billing country.",
          "Workspace content: the shipments, parties, products, documents, rates and settings you choose to save.",
          "Payment verification data: plan, amount, currency, payment method, sender name, transaction reference, payment date and the receipt file you upload.",
          "Security and operational logs: sign-in events, admin actions, email delivery records and rate-limit counters.",
        ],
      },
      {
        heading: "How we use it",
        body: [
          "To provide your private workspace, prepare the documents you create, verify manual payments, activate or renew subscriptions, send service emails and provide support.",
          "To protect the service against abuse, duplicate transaction references, unauthorised access and fraud.",
          "We do not sell personal data. We do not use customer document contents for advertising.",
        ],
      },
      {
        heading: "Who can see your data",
        body: [
          "Other customers cannot see your records. Database row-level security restricts each workspace to its owner.",
          "Authorised administrators can see account records and payment submissions when needed for verification, support or security. Access is logged.",
          "Service providers process data on our behalf: Supabase (authentication, database and private storage), Netlify (hosting), Resend (transactional email) and the exchange-rate provider used inside the workspace.",
        ],
      },
      {
        heading: "Retention and deletion",
        body: [
          "Account and payment records are kept while the account is active and for a reasonable period afterwards for accounting, dispute and legal purposes.",
          "You can export a JSON backup of your workspace at any time from Settings & backup. To request account deletion, contact support from the email address on the account.",
        ],
      },
      {
        heading: "Your choices",
        body: [
          "You can update your name, company, phone and business address in your account. To change the email address on the account, contact support.",
          "You can request a copy of your account data or ask questions about this policy by emailing support@cargoflowpk.xyz.",
        ],
      },
    ],
  },
  terms: {
    title: "Terms of Service",
    eyebrow: "TERMS",
    intro:
      "By creating an account or using CargoFlow, you agree to these terms. Please read them before paying for a subscription.",
    sections: [
      {
        heading: "Accounts",
        body: [
          "You must provide accurate business details and keep your password secure. One subscription is for one business account unless we agree otherwise in writing.",
          "You are responsible for activity under your account. Tell us immediately if you believe your account has been compromised.",
          "We may suspend an account for non-payment, chargeback abuse, fraudulent receipts, sharing access, attempts to bypass security, or use that harms the service or other customers.",
        ],
      },
      {
        heading: "Subscriptions and access",
        body: [
          "CargoFlow is a paid service. There is no free trial and no free operational access. Premium features unlock only after registration and verified payment.",
          "Monthly plans provide 30 days of access. Yearly plans provide 12 months for the price of 10 and are advertised as “Get 2 Months Free”.",
          "Prices are fixed by region and shown in the local currency. They are not live currency conversions. The amount shown at checkout is the amount to pay.",
          "Subscriptions do not renew automatically. You renew manually. If you renew before expiry, the new period is added after your remaining days.",
        ],
      },
      {
        heading: "Payments",
        body: [
          "Launch payments are made by manual Easypaisa or MCB bank transfer, followed by receipt upload and admin verification. A receipt screenshot is not proof by itself; we verify the funds received.",
          "Only use the receiving accounts displayed on the official checkout page. CargoFlow never asks for your card number, PIN, OTP or bank password.",
          "International receiving details are not published until they are verified. International customers must contact support before sending money.",
        ],
      },
      {
        heading: "Documents and professional responsibility",
        body: [
          "CargoFlow helps you prepare and store documents. It is not a customs broker, bank, freight forwarder, legal adviser or tax adviser.",
          "You are responsible for checking every document, HS code, value, weight, declaration and regulatory requirement before submission. Always confirm final documents with your customs agent, bank or shipping line.",
        ],
      },
      {
        heading: "Availability and liability",
        body: [
          "We aim to keep the service available but cannot guarantee uninterrupted access. Maintenance, provider outages or security incidents may cause downtime.",
          "To the maximum extent permitted by law, CargoFlow is not liable for indirect or consequential loss, lost profits, customs penalties or losses caused by inaccurate information entered by the user.",
        ],
      },
      {
        heading: "Changes",
        body: [
          "We may update these terms as the service develops. Material changes will be announced on the website or by email. Continued use after a change means you accept the updated terms.",
        ],
      },
    ],
  },
  "refund-policy": {
    title: "Refund Policy",
    eyebrow: "REFUNDS",
    intro:
      "Because access is delivered digitally and activated manually, please read this policy carefully before paying.",
    sections: [
      {
        heading: "Before you pay",
        body: [
          "Choose the correct plan and region. Check that your business details and email address are correct. If you are unsure, contact support before sending money.",
          "There is no free trial. Do not pay until you have reviewed the features, pricing and these terms.",
        ],
      },
      {
        heading: "When a refund may be considered",
        body: [
          "If you were charged twice for the same order, or paid the correct amount but the subscription was not activated and we cannot resolve it, contact support with your transaction reference.",
          "If the service is materially unavailable for a prolonged period due to our fault, we may offer a pro-rata credit or refund at our discretion.",
        ],
      },
      {
        heading: "When a refund is normally not available",
        body: [
          "Change of mind after access has been activated, failure to use the service, or not understanding the features despite the information published on the website.",
          "Incorrect amounts sent to the wrong account, or payments made to details that were not shown on the official checkout page.",
          "Suspension or termination caused by fraud, chargeback abuse, sharing access or breach of the Terms of Service.",
        ],
      },
      {
        heading: "How to request a review",
        body: [
          "Email support@cargoflowpk.xyz or message 0320 2089445 with your account email, payment date, amount, transaction ID and a copy of the receipt.",
          "We aim to respond within a reasonable period. Approved refunds are returned through the original payment method where possible.",
        ],
      },
    ],
  },
  "payment-instructions": {
    title: "Payment Instructions",
    eyebrow: "PAYMENTS",
    intro:
      "CargoFlow uses manual payment verification. Register first, create an order, transfer the exact amount, then upload your receipt.",
    sections: [
      {
        heading: "Pakistan — Easypaisa",
        body: [
          "Account title: Baseer Israr",
          "Easypaisa number: 03202089445",
          "Send the exact subscription amount shown at checkout. Keep the receipt or screenshot.",
        ],
      },
      {
        heading: "Pakistan — MCB Bank",
        body: [
          "Account title: Baseer Israr",
          "MCB account number: 1720036501005250",
          "Send the exact subscription amount by IBFT or bank transfer. Keep the transaction receipt.",
        ],
      },
      {
        heading: "International customers",
        body: [
          "International bank details (IBAN/SWIFT) are not published until they are verified by the account owner. Do not send money to unverified details.",
          "Contact support with your country and chosen plan. We will confirm the receiving bank, currency and exact amount before you send anything.",
        ],
      },
      {
        heading: "After paying",
        body: [
          "Open your CargoFlow account, go to the payment order, enter the sender name, transaction ID and payment date, and upload the receipt.",
          "Your access unlocks after an administrator verifies the funds in the receiving account. You will receive an email when approved or if more information is needed.",
        ],
      },
    ],
  },
};

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = PAGES[slug];
  if (!page) return { title: "Not found" };
  return { title: page.title, description: page.intro };
}

export function generateStaticParams() {
  return Object.keys(PAGES).map((slug) => ({ slug }));
}

export const dynamic = "force-dynamic";

export default async function LegalPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = PAGES[slug];
  if (!page) notFound();

  const context = await getAuthContext();

  return (
    <>
      <MarketingHeader signedIn={Boolean(context.user)} />
      <main className="section" style={{ background: "#f5f7fb" }}>
        <div className="container" style={{ maxWidth: 820 }}>
          <div className="section-head">
            <span className="eyebrow">{page.eyebrow}</span>
            <h2>{page.title}</h2>
            <p>{page.intro}</p>
          </div>
          <div className="dash-card" style={{ padding: "28px 30px" }}>
            {page.sections.map((section) => (
              <section key={section.heading} style={{ marginBottom: 22 }}>
                <h3 style={{ font: "800 15px Manrope, sans-serif", color: "#163247", marginBottom: 8 }}>{section.heading}</h3>
                {section.body.map((paragraph) => (
                  <p key={paragraph} style={{ margin: "0 0 10px", fontSize: 12.5, lineHeight: 1.75, color: "#5b7183" }}>
                    {paragraph}
                  </p>
                ))}
              </section>
            ))}
            <div className="alert info" style={{ marginBottom: 0 }}>
              Questions? <Link href="/support">Contact support</Link> or email{" "}
              <a href="mailto:support@cargoflowpk.xyz">support@cargoflowpk.xyz</a>.
            </div>
          </div>
        </div>
      </main>
      <MarketingFooter />
    </>
  );
}
