import type { Config } from "@netlify/functions";

/**
 * Netlify scheduled function. It calls the Next.js cron route once a day so
 * expiries and reminder emails are processed even when nobody is browsing.
 */
export default async function handler(): Promise<Response> {
  // DEPLOY_PRIME_URL points at this deploy (staging, preview or production).
  // Prefer it so a staging cron can never call the production site.
  const base = process.env.DEPLOY_PRIME_URL || process.env.URL;
  const secret = process.env.CRON_SECRET;

  if (!base || !secret) {
    return new Response(JSON.stringify({ ok: false, error: "Missing URL or CRON_SECRET" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  const response = await fetch(`${base}/api/cron/subscriptions?secret=${encodeURIComponent(secret)}`, {
    headers: { Accept: "application/json" },
  });

  const body = await response.text();
  return new Response(body, {
    status: response.status,
    headers: { "Content-Type": "application/json" },
  });
}

export const config: Config = {
  schedule: "@daily",
};
