import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { completeOnboardingAction } from "@/app/actions/auth";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { detectCountry } from "@/lib/geo";
import { getPriceForCountry } from "@/lib/pricing";
import { formatMoney } from "@/lib/utils";

export const metadata: Metadata = { title: "Complete your profile" };

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const { profile } = await requireUser("/onboarding");

  if (profile.billing_address) {
    redirect("/subscribe");
  }

  const country = await detectCountry();
  const price = await getPriceForCountry(country);

  return (
    <AuthShell
      title="Complete your business profile"
      subtitle="These details appear on the documents you prepare. Your country is detected securely on the server."
    >
      {params.error ? <div className="alert error">{params.error}</div> : null}
      <div className="alert info">
        Detected region: <b>{price.country_name}</b> · {price.currency}. Your price will be{" "}
        <b>{formatMoney(price.monthly_amount, price.currency)} per month</b> or{" "}
        <b>{formatMoney(price.yearly_amount, price.currency)} per year</b>.
      </div>

      <form className="auth-form" action={completeOnboardingAction}>
        <div className="form-field">
          <label htmlFor="fullName">Full name</label>
          <input id="fullName" name="fullName" type="text" defaultValue={profile.full_name || ""} required />
        </div>
        <div className="form-field">
          <label htmlFor="companyName">Company name</label>
          <input id="companyName" name="companyName" type="text" defaultValue={profile.company_name || ""} required />
        </div>
        <div className="form-field">
          <label htmlFor="phone">Phone / WhatsApp</label>
          <input id="phone" name="phone" type="tel" defaultValue={profile.phone || ""} required />
        </div>
        <div className="form-field">
          <label htmlFor="billingAddress">Business address</label>
          <textarea
            id="billingAddress"
            name="billingAddress"
            rows={3}
            placeholder="Street, city, country"
            defaultValue={profile.billing_address || ""}
          />
          <span className="help">Used on your documents and for payment verification.</span>
        </div>
        <SubmitButton pendingText="Saving…">Continue to plans</SubmitButton>
      </form>
    </AuthShell>
  );
}
