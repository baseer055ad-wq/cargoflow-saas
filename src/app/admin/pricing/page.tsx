import type { Metadata } from "next";

import { updatePriceAction } from "@/app/actions/admin";
import { DashboardShell } from "@/components/DashboardShell";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CountryPrice } from "@/lib/types";
import { formatDate, formatMoney } from "@/lib/utils";

export const metadata: Metadata = { title: "Country pricing" };
export const dynamic = "force-dynamic";

export default async function AdminPricingPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { profile } = await requireAdmin();
  const admin = createAdminClient();

  const { data } = await admin
    .from("country_prices")
    .select("*")
    .order("region", { ascending: true })
    .order("country_name", { ascending: true });

  const prices = (data || []) as CountryPrice[];
  const regions = [...new Set(prices.map((price) => price.region))];

  return (
    <DashboardShell
      profile={profile}
      title="Country pricing"
      subtitle="Fixed regional prices shown to customers — not live FX conversion"
    >
      {params.message ? <div className="alert success">{params.message}</div> : null}
      {params.error ? <div className="alert error">{params.error}</div> : null}

      <div className="alert info">
        Yearly pricing should normally equal 10 monthly payments so the customer gets <b>2 months free</b>. Changes
        apply to new orders immediately. Existing subscriptions keep their original amount.
      </div>

      <div className="stack">
        {regions.map((region) => (
          <div className="dash-card" key={region}>
            <div className="dash-card-head">
              <div>
                <h2>{region}</h2>
                <p>{prices.filter((price) => price.region === region).length} country configurations</p>
              </div>
            </div>
            <div className="three-col">
              {prices
                .filter((price) => price.region === region)
                .map((price) => (
                  <div key={price.country_code} style={{ border: "1px solid #e3edf1", borderRadius: 11, padding: 14 }}>
                    <div className="row-between" style={{ marginBottom: 8 }}>
                      <div>
                        <b style={{ fontSize: 12.5, color: "#163247" }}>
                          {price.country_code} · {price.country_name}
                        </b>
                        <div style={{ fontSize: 10, color: "#93a3b0" }}>
                          Updated {formatDate(price.updated_at)}
                        </div>
                      </div>
                      <span className={`badge ${price.is_active ? "active" : "draft"}`}>
                        {price.is_active ? "Active" : "Hidden"}
                      </span>
                    </div>
                    <form action={updatePriceAction} className="form-grid one">
                      <input type="hidden" name="countryCode" value={price.country_code} />
                      <div className="form-field">
                        <label htmlFor={`currency-${price.country_code}`}>Currency</label>
                        <input
                          id={`currency-${price.country_code}`}
                          name="currency"
                          type="text"
                          maxLength={3}
                          defaultValue={price.currency}
                          required
                        />
                      </div>
                      <div className="form-field">
                        <label htmlFor={`monthly-${price.country_code}`}>
                          Monthly ({formatMoney(price.monthly_amount, price.currency)})
                        </label>
                        <input
                          id={`monthly-${price.country_code}`}
                          name="monthlyAmount"
                          type="number"
                          min={0}
                          step="0.01"
                          defaultValue={Number(price.monthly_amount)}
                          required
                        />
                      </div>
                      <div className="form-field">
                        <label htmlFor={`yearly-${price.country_code}`}>
                          Yearly ({formatMoney(price.yearly_amount, price.currency)})
                        </label>
                        <input
                          id={`yearly-${price.country_code}`}
                          name="yearlyAmount"
                          type="number"
                          min={0}
                          step="0.01"
                          defaultValue={Number(price.yearly_amount)}
                          required
                        />
                      </div>
                      <label className="checkbox-row">
                        <input type="checkbox" name="isActive" defaultChecked={price.is_active} />
                        Show this country price
                      </label>
                      <button className="btn btn-secondary btn-sm" type="submit">
                        Save {price.country_code}
                      </button>
                    </form>
                  </div>
                ))}
            </div>
          </div>
        ))}
      </div>
    </DashboardShell>
  );
}
