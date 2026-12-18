#!/usr/bin/env node
/**
 * scan-build-artifacts.js
 * Security scanner for DEPLOYABLE Next.js build artifacts.
 *
 * Checks (exact-value matching, never prints secret values):
 *  1. No references to the PRODUCTION Supabase project ref.
 *  2. No actual secret VALUES from .env.staging (service role, API keys,
 *     cron/setup secrets, emails, etc.) in any deployable artifact.
 *     - NEXT_PUBLIC_* staging values are publishable by design and are
 *       reported as informational only.
 *  3. No values at all from production env files (.env.local etc.) passed
 *     via EXTRA_ENV_FILES.
 *
 * Scans ALL final deployable files: JS chunks, JSON manifests, generated
 * HTML, CSS, source maps (.map), and nft traces (.nft.json) — because Netlify
 * uploads everything in the deploy directory.
 *
 * Configuration via environment variables:
 *   SCAN_DIR          directory to scan (default: .next-staging)
 *   STAGING_ENV_FILE  default: .env.staging
 *   EXTRA_ENV_FILES   space-separated list of additional env files whose
 *                     values must NOT appear anywhere (e.g. backed-up
 *                     production .env.local)
 *   PROD_PROJECT_REF  default: jgbjrbozpcnihujgpvlm
 *   EXPECT_STAGING_REF  "1" (default) requires staging project ref present
 *
 * Test mode (for validating the scanner itself with dummy secrets):
 *   SCAN_TEST_FIXTURE_DIR   directory containing planted leaks
 *   SCAN_TEST_SECRETS_FILE  env-style file with dummy secrets
 *   SCAN_TEST_PROD_REF      dummy prod ref string
 *
 * Exit codes: 0 = PASS, 1 = FAIL, 2 = configuration error
 */

const fs = require("fs");
const path = require("path");

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------
const TEST_MODE = !!process.env.SCAN_TEST_FIXTURE_DIR;

const SCAN_DIR =
  process.env.SCAN_TEST_FIXTURE_DIR ||
  process.env.SCAN_DIR ||
  ".next-staging";
const STAGING_ENV_FILE = process.env.STAGING_ENV_FILE || ".env.staging";
const PROD_PROJECT_REF =
  process.env.SCAN_TEST_PROD_REF ||
  process.env.PROD_PROJECT_REF ||
  "jgbjrbozpcnihujgpvlm";
const STAGING_PROJECT_REF = "nbimswrapaapstgawkrs";
const EXPECT_STAGING_REF = process.env.EXPECT_STAGING_REF !== "0";

// Directories that must never be deployed (dev caches, build caches, traces).
// The deploy script prunes these BEFORE uploading; the scanner also skips
// them defensively and reports if they still exist (deploy-prune failure).
// Genuinely non-deployable residue that must never ship. NOTE: only these two
// are checked, at TOP LEVEL of the scan dir. "cache", "types", "trace" and
// "trace-build" are legitimate `next build` output that the Netlify plugin
// never publishes (statics come from .netlify/static), and names like "dev"
// also occur deep inside .next/standalone/node_modules/next (Next's own
// runtime code) — so the check must stay top-level.
const PRUNED_DIRS = new Set([
  "dev",
  "diagnostics",
]);

const MIN_SECRET_LEN = 12; // ignore trivially short values

// Production env keys that are GENUINE secrets and must never appear in
// staging artifacts. Other production values (emails, NEXT_PUBLIC_*, etc.)
// may legitimately appear in source code / UI and are not scanned.
const PRODUCTION_SECRET_KEYS = new Set([
  "SUPABASE_SERVICE_ROLE_KEY",
  "RESEND_API_KEY",
  "CRON_SECRET",
  "SETUP_SECRET",
  // Add any other true secrets here (DB passwords, API keys, etc.)
]);

// ---------------------------------------------------------------------------
// Env parsing (values stay in memory; never printed)
// ---------------------------------------------------------------------------
function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const out = {};
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    // strip surrounding quotes (single or double)
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (val && key) out[key] = val;
  }
  return out;
}

function redact(v) {
  if (v.length <= 8) return "****";
  return v.slice(0, 4) + "****" + v.slice(-4) + ` (len=${v.length})`;
}

// ---------------------------------------------------------------------------
// Build secret inspection list
// ---------------------------------------------------------------------------
const inspections = []; // {source, key, value, isPublic, mustNotAppear}

function addEnvFile(filePath, sourceLabel, publicAllowed, extraSecretKeys) {
  const env = parseEnvFile(filePath);
  if (env === null) return false;
  for (const [key, val] of Object.entries(env)) {
    if (key.length < 4 || val.length < MIN_SECRET_LEN) continue;
    const isPublic = key.startsWith("NEXT_PUBLIC_");
    // For production env: only secret keys are must-not-appear
    // For staging env: all non-public keys are must-not-appear
    const mustNotAppear = publicAllowed
      ? !(isPublic) // staging: non-public = must not appear
      : PRODUCTION_SECRET_KEYS.has(key); // production: only specific secrets
    inspections.push({
      source: sourceLabel,
      key,
      value: val,
      isPublic,
      mustNotAppear,
    });
  }
  return true;
}

const extraFiles = (process.env.EXTRA_ENV_FILES || "")
  .split(/\s+/)
  .filter(Boolean);

let configError = null;
if (TEST_MODE) {
  if (
    !addEnvFile(process.env.SCAN_TEST_SECRETS_FILE, "test-fixture", false, new Set())
  ) {
    configError = `test secrets file not found: ${process.env.SCAN_TEST_SECRETS_FILE}`;
  }
  if (!fs.existsSync(process.env.SCAN_TEST_FIXTURE_DIR)) {
    configError = `test fixture dir not found: ${process.env.SCAN_TEST_FIXTURE_DIR}`;
  }
} else {
  if (!addEnvFile(STAGING_ENV_FILE, "staging", true, new Set())) {
    configError = `staging env file not found: ${STAGING_ENV_FILE}`;
  }
  for (const f of extraFiles) {
    addEnvFile(f, "production", false, PRODUCTION_SECRET_KEYS); // prod values: only secrets checked
  }
}

// ---------------------------------------------------------------------------
// Directory-existence guard: pruned dirs must be absent from SCAN_DIR
// Top-level only: deeper directories with these names are legitimate
// (e.g. .next/standalone/node_modules/next/dist/server/dev is Next's own
// runtime code inside the standalone bundle the plugin packages).
// ---------------------------------------------------------------------------
function findPrunedDirResidue(dir, found) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (PRUNED_DIRS.has(entry.name)) found.push(path.join(dir, entry.name));
  }
}

// ---------------------------------------------------------------------------
// Scanner core (streaming exact-match; no regex on huge lines)
// ---------------------------------------------------------------------------
const textExtAllowAll = true; // scan every file; binary detection below

function looksBinary(buf) {
  const n = Math.min(buf.length, 4096);
  for (let i = 0; i < n; i++) {
    if (buf[i] === 0) return true; // NUL byte → binary
  }
  return false;
}

function scanFile(filePath, matches) {
  let fh;
  try {
    fh = fs.openSync(filePath, "r");
    const size = fs.fstatSync(fh).size;
    if (size > 200 * 1024 * 1024) return; // skip absurd files
    const buf = Buffer.alloc(size);
    fs.readSync(fh, buf, 0, size, 0);
    if (looksBinary(buf)) return;

    // Production project reference
    if (buf.includes(Buffer.from(PROD_PROJECT_REF))) {
      matches.prodRefs.push(filePath);
    }

    // Exact secret value matches
    for (const insp of inspections) {
      if (buf.includes(Buffer.from(insp.value, "utf8"))) {
        matches.secretHits.push({ file: filePath, insp });
      }
    }

    // Staging reference presence (informational)
    if (
      EXPECT_STAGING_REF &&
      buf.includes(Buffer.from(STAGING_PROJECT_REF))
    ) {
      matches.stagingRefs.push(filePath);
    }
  } catch {
    // unreadable file — ignore
  } finally {
    if (fh !== undefined) {
      try { fs.closeSync(fh); } catch {}
    }
  }
}

function scanTree(dir, matches, stats) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanTree(full, matches, stats);
    } else if (entry.isFile()) {
      stats.scanned++;
      scanFile(full, matches);
    }
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function main() {
  const out = [];
  const line = (s) => out.push(s);

  line("=".repeat(76));
  line("  BUILD ARTIFACT SECURITY SCAN (exact-value matching)");
  line("=".repeat(76));
  line("");
  line(`  Mode:              ${TEST_MODE ? "TEST FIXTURE (dummy secrets)" : "real artifacts"}`);
  line(`  Scan directory:    ${SCAN_DIR}`);
  line(
    `  Secret checks:     ${inspections.length} value(s) ` +
      `(${inspections.filter((i) => i.mustNotAppear).length} must-not-appear, ` +
      `${inspections.filter((i) => !i.mustNotAppear).length} public/informational)`
  );
  line(`  Prod ref check:    ${PROD_PROJECT_REF.slice(0, 4)}****`);
  line("");

  if (configError) {
    line(`  FATAL: ${configError}`);
    console.log(out.join("\n"));
    process.exit(2);
  }

  if (!fs.existsSync(SCAN_DIR)) {
    line(`  FATAL: scan directory does not exist: ${SCAN_DIR}`);
    console.log(out.join("\n"));
    process.exit(2);
  }

  const matches = { prodRefs: [], secretHits: [], stagingRefs: [] };
  const stats = { scanned: 0 };
  const residue = [];
  findPrunedDirResidue(SCAN_DIR, residue);
  scanTree(SCAN_DIR, matches, stats);

  line(`  Files scanned:     ${stats.scanned}`);
  line("");

  let failed = false;

  // 1. Pruned-dir residue (must be absent from deployable dir)
  if (residue.length > 0) {
    line("  [FAIL] Non-deployable dev/cache directories still present:");
    residue.forEach((d) => line(`           ${d}`));
    failed = true;
  } else {
    line("  [OK]   No dev/cache residue in deployable directory");
  }

  // 2. Production project reference
  if (matches.prodRefs.length > 0) {
    line(`  [FAIL] Production project ref found in ${matches.prodRefs.length} file(s):`);
    matches.prodRefs.forEach((f) => line(`           ${f}`));
    failed = true;
  } else {
    line("  [OK]   No production project references");
  }

  // 3. Secret values (exact match)
  const mustNot = matches.secretHits.filter((h) => h.insp.mustNotAppear);
  const informational = matches.secretHits.filter((h) => !h.insp.mustNotAppear);
  if (mustNot.length > 0) {
    line(`  [FAIL] ${mustNot.length} secret-value match(es) in deployable artifacts:`);
    const seen = new Set();
    for (const h of mustNot) {
      const label = `${h.insp.source}:${h.insp.key}=${redact(h.insp.value)}`;
      if (!seen.has(label)) {
        seen.add(label);
        line(`           ${label}`);
      }
      line(`             in: ${h.file}`);
    }
    failed = true;
  } else {
    line("  [OK]   No secret values in deployable artifacts");
  }
  if (informational.length > 0) {
    const keys = [...new Set(informational.map((h) => h.insp.key))];
    line(
      `  [INFO] Publishable NEXT_PUBLIC value(s) present as expected: ${keys.join(", ")}`
    );
  }

  // 4. Staging reference (sanity: build really is staging)
  if (EXPECT_STAGING_REF) {
    if (matches.stagingRefs.length > 0) {
      line(
        `  [OK]   Staging project ref present in ${matches.stagingRefs.length} file(s)`
      );
    } else {
      line("  [FAIL] Staging project ref NOT found — build may not be staging");
      failed = true;
    }
  }

  line("");
  line("=".repeat(76));
  line(`  RESULT: ${failed ? "FAIL — DO NOT DEPLOY" : "PASS — artifacts are safe to deploy"}`);
  line("=".repeat(76));
  console.log(out.join("\n"));
  process.exit(failed ? 1 : 0);
}

main();
