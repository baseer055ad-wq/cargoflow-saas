#!/usr/bin/env node
/**
 * CargoFlow staging preflight.
 *
 * Run this after filling .env.local (or after setting the same variables in
 * Netlify). It checks that required secrets exist, that obvious placeholders
 * were replaced, and — when Supabase/Resend keys are present — that the remote
 * services answer and the database migration has been applied.
 *
 * It never prints secret values.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(process.cwd(), ".env.local");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key]) continue;
    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

const problems = [];
const warnings = [];
const passes = [];

function requireEnv(key, { minLength = 1, pattern, hint } = {}) {
  const value = process.env[key]?.trim() || "";
  if (!value) {
    problems.push(`${key} is missing.${hint ? ` ${hint}` : ""}`);
    return "";
  }
  if (value.includes("YOUR_") || value.includes("you@example.com") || value.includes("example.com")) {
    problems.push(`${key} still contains a placeholder value.`);
    return "";
  }
  if (value.length < minLength) {
    problems.push(`${key} is too short (minimum ${minLength} characters).`);
    return "";
  }
  if (pattern && !pattern.test(value)) {
    problems.push(`${key} does not look valid.`);
    return "";
  }
  passes.push(`${key} is present.`);
  return value;
}

function warnEnv(key, reason) {
  if (!process.env[key]?.trim()) warnings.push(`${key} is empty. ${reason}`);
}

const siteUrl = requireEnv("NEXT_PUBLIC_SITE_URL", {
  pattern: /^https?:\/\/.+/,
  hint: "Use the staging URL (for example https://staging--your-site.netlify.app).",
});
if (siteUrl.startsWith("http://localhost") || siteUrl.startsWith("http://127.0.0.1")) {
  warnings.push("NEXT_PUBLIC_SITE_URL points at localhost. Set the real staging URL before deploying.");
}

const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL", {
  pattern: /^https:\/\/.+/,
  hint: "Copy it from Supabase → Project Settings → API.",
});
const anonKey = requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", {
  minLength: 40,
  hint: "Use the anon/public key, not the service role key.",
});
const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY", {
  minLength: 40,
  hint: "Server-only. Never expose it with NEXT_PUBLIC_.",
});
if (anonKey && serviceKey && anonKey === serviceKey) {
  problems.push("The anon key and service role key are identical. Use different keys.");
}

const cronSecret = requireEnv("CRON_SECRET", {
  minLength: 32,
  hint: "Generate with: openssl rand -hex 32",
});
const setupSecret = requireEnv("SETUP_SECRET", {
  minLength: 16,
  hint: "Generate with: openssl rand -hex 24",
});

requireEnv("ADMIN_EMAIL", {
  pattern: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
  hint: "Payment alerts are sent here.",
});

warnEnv("RESEND_API_KEY", "Registration, payment and expiry emails will be logged as skipped.");
warnEnv("EMAIL_FROM", "Set a verified Resend sender, e.g. CargoFlow <no-reply@cargoflowpk.xyz>.");

if (cronSecret && setupSecret && cronSecret === setupSecret) {
  problems.push("CRON_SECRET and SETUP_SECRET must be different.");
}

async function checkSupabase() {
  if (!supabaseUrl || !anonKey || !serviceKey) return;

  try {
    const health = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/health`, {
      headers: { apikey: anonKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (health.ok) passes.push("Supabase Auth health endpoint answered.");
    else warnings.push(`Supabase Auth health returned HTTP ${health.status}. Check the project URL and keys.`);
  } catch (error) {
    warnings.push(`Could not reach Supabase Auth: ${error.message}`);
  }

  try {
    const response = await fetch(
      `${supabaseUrl.replace(/\/$/, "")}/rest/v1/profiles?select=id&limit=1`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (response.ok) passes.push("Database is reachable and the profiles table exists.");
    else if (response.status === 404 || response.status === 400) {
      problems.push(
        "The profiles table was not found. Run supabase/migrations/0001_init.sql and 0002_security_hardening.sql.",
      );
    } else {
      warnings.push(`Database check returned HTTP ${response.status}. Review the Supabase logs.`);
    }
  } catch (error) {
    warnings.push(`Could not reach the Supabase REST API: ${error.message}`);
  }

  try {
    const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/storage/v1/bucket/receipts`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) passes.push("Private receipts storage bucket exists.");
    else if (response.status === 404) problems.push("Storage bucket 'receipts' is missing. Run 0001_init.sql.");
    else warnings.push(`Storage bucket check returned HTTP ${response.status}.`);
  } catch (error) {
    warnings.push(`Could not check the receipts bucket: ${error.message}`);
  }
}

async function checkResend() {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return;
  try {
    const response = await fetch("https://api.resend.com/domains", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) passes.push("Resend API key is valid.");
    else warnings.push(`Resend returned HTTP ${response.status}. Check the API key and sender domain.`);
  } catch (error) {
    warnings.push(`Could not reach Resend: ${error.message}`);
  }
}

await checkSupabase();
await checkResend();

console.log("\nCargoFlow preflight\n===================");
for (const pass of passes) console.log(`  OK   ${pass}`);
for (const warning of warnings) console.log(`  WARN ${warning}`);
for (const problem of problems) console.log(`  FAIL ${problem}`);

if (problems.length) {
  console.log(`\n${problems.length} blocking problem(s). Fix them before deploying.`);
  process.exitCode = 1;
} else {
  console.log("\nNo blocking problems found. Continue with the staging test plan.");
  if (warnings.length) console.log(`${warnings.length} warning(s) should be reviewed before launch.`);
}
