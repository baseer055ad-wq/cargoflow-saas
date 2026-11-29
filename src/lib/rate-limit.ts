import "server-only";

import { createHash } from "node:crypto";
import { headers } from "next/headers";

import { createAdminClient } from "./supabase/admin";

export async function clientIpHash(): Promise<string> {
  const requestHeaders = await headers();
  const forwarded = requestHeaders.get("x-forwarded-for");
  const ip =
    forwarded?.split(",")[0]?.trim() ||
    requestHeaders.get("x-nf-client-connection-ip")?.trim() ||
    requestHeaders.get("x-real-ip")?.trim() ||
    "unknown";

  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

/**
 * Database-backed fixed-window limiter. It survives serverless cold starts and
 * is shared across all instances. The RPC is callable only by the service role.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  options: { failOpen?: boolean } = {},
): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("check_rate_limit", {
      p_key: key,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) {
      console.error("Rate limit check failed", error.message);
      return options.failOpen ?? true;
    }
    return data !== false;
  } catch (error) {
    console.error("Rate limit check failed", error);
    return options.failOpen ?? true;
  }
}

export async function rateLimitForCurrentIp(
  scope: string,
  limit: number,
  windowSeconds: number,
  options: { failOpen?: boolean } = {},
): Promise<boolean> {
  const hash = await clientIpHash();
  return checkRateLimit(`${scope}:${hash}`, limit, windowSeconds, options);
}
