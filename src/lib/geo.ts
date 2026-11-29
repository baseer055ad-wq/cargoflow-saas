import "server-only";

import { headers } from "next/headers";

const PRIVATE_IP =
  /^(10\.|127\.|0\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc|fd|fe80)/i;

const COUNTRY_HEADERS = [
  "x-vercel-ip-country",
  "cf-ipcountry",
  "x-country",
  "x-nf-country",
  "x-geo-country",
];

/**
 * Netlify exposes geolocation as a base64-encoded JSON header. Its shape is
 * { country: "PK", city: "...", ... }; older deployments may use a country
 * object or a country_code field instead.
 */
function countryFromNetlifyGeo(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64").toString("utf8")) as {
      country?: string | { code?: string };
      country_code?: string;
    };
    const raw =
      typeof parsed.country === "string"
        ? parsed.country
        : parsed.country?.code || parsed.country_code;
    const code = raw?.trim().toUpperCase();
    return code && /^[A-Z]{2}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

/**
 * Country detection happens on the server. It prefers platform headers (Vercel,
 * Cloudflare, Netlify) and falls back to a cached IP lookup. The result is used
 * only to choose a fixed regional price; it is never trusted as billing proof.
 */
export async function detectCountry(): Promise<string> {
  const override = process.env.GEO_OVERRIDE?.trim().toUpperCase();
  if (override && /^[A-Z]{2}$/.test(override)) {
    return override;
  }

  const requestHeaders = await headers();

  const netlifyGeo = countryFromNetlifyGeo(requestHeaders.get("x-nf-geo"));
  if (netlifyGeo) return netlifyGeo;

  for (const header of COUNTRY_HEADERS) {
    const value = requestHeaders.get(header)?.trim().toUpperCase();
    if (value && /^[A-Z]{2}$/.test(value)) {
      return value;
    }
  }

  const forwarded = requestHeaders.get("x-forwarded-for");
  const ip =
    forwarded?.split(",")[0]?.trim() ||
    requestHeaders.get("x-nf-client-connection-ip")?.trim() ||
    requestHeaders.get("x-real-ip")?.trim() ||
    "";

  if (!ip || PRIVATE_IP.test(ip)) {
    return "ZZ";
  }

  try {
    const response = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {
      headers: { Accept: "application/json" },
      next: { revalidate: 86_400 },
      signal: AbortSignal.timeout(2_500),
    });
    if (!response.ok) return "ZZ";
    const data = (await response.json()) as { country_code?: string };
    const code = data.country_code?.toUpperCase();
    return code && /^[A-Z]{2}$/.test(code) ? code : "ZZ";
  } catch {
    return "ZZ";
  }
}

export function isCountryCode(value: string | null | undefined): value is string {
  return Boolean(value && /^[A-Z]{2}$/.test(value.toUpperCase()));
}
