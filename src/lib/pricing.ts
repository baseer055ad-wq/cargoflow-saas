import "server-only";

import { detectCountry, isCountryCode } from "./geo";
import { createAnonClient, createClient } from "./supabase/server";
import type { CountryPrice, Plan, Profile } from "./types";

const FALLBACK_PRICES: Record<string, CountryPrice> = {
  PK: {
    country_code: "PK",
    country_name: "Pakistan",
    region: "Pakistan",
    currency: "PKR",
    monthly_amount: 3000,
    yearly_amount: 30000,
    is_active: true,
    updated_at: new Date(0).toISOString(),
  },
  AE: {
    country_code: "AE",
    country_name: "United Arab Emirates",
    region: "Middle East",
    currency: "AED",
    monthly_amount: 299,
    yearly_amount: 2990,
    is_active: true,
    updated_at: new Date(0).toISOString(),
  },
  SA: {
    country_code: "SA",
    country_name: "Saudi Arabia",
    region: "Middle East",
    currency: "SAR",
    monthly_amount: 299,
    yearly_amount: 2990,
    is_active: true,
    updated_at: new Date(0).toISOString(),
  },
  US: {
    country_code: "US",
    country_name: "United States",
    region: "North America",
    currency: "USD",
    monthly_amount: 79,
    yearly_amount: 790,
    is_active: true,
    updated_at: new Date(0).toISOString(),
  },
  GB: {
    country_code: "GB",
    country_name: "United Kingdom",
    region: "Europe",
    currency: "GBP",
    monthly_amount: 59,
    yearly_amount: 590,
    is_active: true,
    updated_at: new Date(0).toISOString(),
  },
  CN: {
    country_code: "CN",
    country_name: "China",
    region: "Asia",
    currency: "CNY",
    monthly_amount: 399,
    yearly_amount: 3990,
    is_active: true,
    updated_at: new Date(0).toISOString(),
  },
  ZZ: {
    country_code: "ZZ",
    country_name: "All other countries",
    region: "Global",
    currency: "USD",
    monthly_amount: 79,
    yearly_amount: 790,
    is_active: true,
    updated_at: new Date(0).toISOString(),
  },
};

const EUROZONE_CODES = new Set([
  "AT", "BE", "HR", "CY", "EE", "FI", "FR", "DE", "GR", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PT", "SK", "SI", "ES",
]);

const EUROZONE_FALLBACK: CountryPrice = {
  country_code: "EU",
  country_name: "Eurozone",
  region: "Europe",
  currency: "EUR",
  monthly_amount: 69,
  yearly_amount: 690,
  is_active: true,
  updated_at: new Date(0).toISOString(),
};

export function fallbackPrice(countryCode: string): CountryPrice {
  const code = countryCode.toUpperCase();
  if (FALLBACK_PRICES[code]) return FALLBACK_PRICES[code];
  if (EUROZONE_CODES.has(code)) return EUROZONE_FALLBACK;
  return FALLBACK_PRICES.ZZ;
}

export function amountForPlan(price: CountryPrice, plan: Plan): number {
  return plan === "yearly" ? Number(price.yearly_amount) : Number(price.monthly_amount);
}

/**
 * Prices are based on the country the server sees on this request. The only
 * exception is a country an administrator has explicitly verified on the
 * customer profile. A customer-supplied profile value is never trusted for
 * pricing, so editing sign-up metadata cannot unlock a cheaper region.
 */
export async function resolveBillingCountry(
  profile: Pick<Profile, "country_code" | "billing_country_verified"> | null,
): Promise<string> {
  if (profile?.billing_country_verified && isCountryCode(profile.country_code)) {
    return profile.country_code.toUpperCase();
  }
  return detectCountry();
}

export async function getPriceForCountry(countryCode: string): Promise<CountryPrice> {
  const code = (countryCode || "ZZ").toUpperCase();

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("country_prices")
      .select("*")
      .eq("country_code", code)
      .eq("is_active", true)
      .maybeSingle();

    if (!error && data) {
      return data as CountryPrice;
    }

    if (code !== "ZZ") {
      const fallback = await supabase
        .from("country_prices")
        .select("*")
        .eq("country_code", "ZZ")
        .eq("is_active", true)
        .maybeSingle();
      if (!fallback.error && fallback.data) {
        return fallback.data as CountryPrice;
      }
    }
  } catch {
    // The database may not be configured yet; the public page still renders.
  }

  return fallbackPrice(code);
}

export async function getPaymentAccounts(method?: "easypaisa" | "mcb" | "international") {
  const supabase = createAnonClient();
  let query = supabase
    .from("payment_accounts")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });

  if (method) {
    query = query.eq("method", method);
  }

  const { data, error } = await query;
  if (error) return [];
  return data || [];
}

export function yearlySaving(price: CountryPrice): number {
  return Math.max(0, Number(price.monthly_amount) * 12 - Number(price.yearly_amount));
}
