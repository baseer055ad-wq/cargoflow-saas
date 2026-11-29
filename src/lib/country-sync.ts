import "server-only";

import { detectCountry, isCountryCode } from "./geo";
import { createAdminClient } from "./supabase/admin";

/**
 * Stores the country detected on the current server request against an
 * unverified profile. Verified billing countries are never overwritten.
 *
 * Pricing itself always calls detectCountry() (or the verified override), so a
 * stale or forged profile value cannot change what a customer is charged.
 */
export async function syncDetectedCountry(userId: string, knownCountry?: string): Promise<string | null> {
  const country = isCountryCode(knownCountry) ? knownCountry.toUpperCase() : await detectCountry();
  if (country === "ZZ") return null;

  try {
    const admin = createAdminClient();
    await admin
      .from("profiles")
      .update({ country_code: country, updated_at: new Date().toISOString() })
      .eq("id", userId)
      .eq("billing_country_verified", false);
  } catch (error) {
    console.error("Could not sync detected country", error);
  }

  return country;
}
