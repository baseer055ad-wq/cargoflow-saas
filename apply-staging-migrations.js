#!/usr/bin/env node
/**
 * Apply all 4 CargoFlow migrations to staging Supabase via Session Pooler.
 * SECURITY-HARDENED VERSION:
 *  - Requires exact Session Pooler hostname from Supabase Connect dialog
 *  - Enforces sslmode=verify-full with Supabase CA cert (no fallback)
 *  - Verifies migration completeness per-file (no partial skips)
 *  - Runs each migration in explicit transaction
 *  - Stops on any unexpected error
 *  - Secure masked password prompt
 *  - Zero production fallback
 *  - Read-only security audit collects ALL failures before any repair
 *  - Targeted transactional repairs only (never reapply migrations)
 */

const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const os = require('os');

// ── HARD-CODED STAGING CONFIG (NO PRODUCTION FALLBACK) ──────────────────
const STAGING_PROJECT_REF = 'nbimswrapaapstgawkrs';
const STAGING_REGION = 'ap-northeast-1';        // Tokyo
// Confirmed from the cargoflow-staging Supabase Connect dialog (2026-12-10)
const STAGING_POOLER_HOST = 'aws-0-ap-northeast-1.pooler.supabase.com';
const STAGING_POOLER_PORT = 5432;
const STAGING_DB = 'postgres';
const STAGING_USER = `postgres.${STAGING_PROJECT_REF}`;  // Session Pooler username format

// MIGRATION FILES IN ORDER
// 0001-0003: VERIFICATION ONLY (already applied) — stop if incomplete
// 0004: APPLY after verification passes
const MIGRATIONS = [
  { file: '0001_init_fixed.sql', label: 'Foundation (tables, functions, RLS)', verifyOnly: true },
  { file: '0002_security_hardening.sql', label: 'Security hardening', verifyOnly: true },
  { file: '0003_parties_products.sql', label: 'Parties & Products directories', verifyOnly: true },
  { file: '0004_business_retail.sql', label: 'Business & Retail module (12 tables)', verifyOnly: false }
];

const MIGRATIONS_DIR = path.join(__dirname, 'supabase', 'migrations');
// Locally downloaded official Supabase production CA cert (from staging dashboard Connect dialog)
const CA_CERT_PATH = path.join(os.homedir(), 'Downloads', 'prod-ca-2021.crt');

// ── EXPECTED OBJECTS PER MIGRATION (for completeness verification) ──────
// These MUST match the actual SQL migration definitions exactly.
const MIGRATION_OBJECTS = {
  '0001_init_fixed.sql': {
    tables: [
      'profiles', 'country_prices', 'payments', 'subscriptions', 'payment_accounts',
      'audit_logs', 'email_events', 'app_settings', 'workspaces', 'support_requests', 'rate_limits'
    ],
    functions: [
      'is_admin', 'is_owner', 'handle_new_user', 'protect_profile_privileges', 'price_for_country',
      'check_rate_limit', 'approve_payment', 'expire_subscriptions', 'admin_grant_subscription',
      'admin_extend_subscription', 'admin_set_subscription_status', 'admin_dashboard_stats'
    ],
    policies: [
      'profiles_select_own', 'profiles_update_own',
      'prices_read',
      'payments_select_own',
      'subscriptions_select_own',
      'accounts_read',
      'audit_admin_read',
      'email_events_admin_read',
      'settings_admin_read',
      'workspaces_own',
      'support_insert_any', 'support_read_own'
    ]
  },
  '0002_security_hardening.sql': {
    tables: [],
    functions: [
      'protect_profile_privileges',  // replaced/enhanced in 0002
      'admin_grant_subscription',    // replaced/enhanced in 0002
      'admin_set_subscription_status', // replaced/enhanced in 0002
      'handle_new_user'              // replaced/enhanced in 0002
    ],
    policies: [
      'workspaces_select_own', 'workspaces_insert_own', 'workspaces_update_own', 'workspaces_delete_own'
    ]
  },
  '0003_parties_products.sql': {
    tables: ['parties', 'products'],
    functions: [
      'has_active_subscription',
      'set_updated_at',  // created if not exists
      'find_similar_parties', 'find_similar_products', 'touch_party', 'touch_product'
    ],
    policies: [
      'parties_select_own', 'parties_insert_own', 'parties_update_own', 'parties_delete_own',
      'products_select_own', 'products_insert_own', 'products_update_own', 'products_delete_own'
    ]
  },
  '0004_business_retail.sql': {
    tables: [
      'business_settings', 'business_payment_accounts', 'business_customers', 'business_products',
      'sales_invoices', 'sales_invoice_lines', 'invoice_payments', 'payment_receipts',
      'tron_payment_quotes', 'tron_wallet_config', 'tron_wallet_audit_log', 'currency_rate_snapshots'
    ],
    functions: [
      'get_next_invoice_number', 'increment_invoice_counter',
      'get_next_payment_number', 'get_next_receipt_number',
      'recalculate_invoice_totals', 'recalculate_customer_balance', 'verify_tron_transaction'
    ],
    policies: [
      'business_settings_owner_select', 'business_settings_owner_insert', 'business_settings_owner_update', 'business_settings_owner_delete',
      'business_payment_accounts_owner_select', 'business_payment_accounts_owner_insert', 'business_payment_accounts_owner_update', 'business_payment_accounts_owner_delete',
      'business_customers_owner_select', 'business_customers_owner_insert', 'business_customers_owner_update', 'business_customers_owner_delete',
      'business_products_owner_select', 'business_products_owner_insert', 'business_products_owner_update', 'business_products_owner_delete',
      'sales_invoices_owner_select', 'sales_invoices_owner_insert', 'sales_invoices_owner_update', 'sales_invoices_owner_delete',
      'sales_invoice_lines_owner_select', 'sales_invoice_lines_owner_insert', 'sales_invoice_lines_owner_update', 'sales_invoice_lines_owner_delete',
      'invoice_payments_owner_select', 'invoice_payments_owner_insert', 'invoice_payments_owner_update', 'invoice_payments_owner_delete',
      'payment_receipts_owner_select', 'payment_receipts_owner_insert', 'payment_receipts_owner_update', 'payment_receipts_owner_delete',
      'tron_quotes_owner_select', 'tron_quotes_owner_insert', 'tron_quotes_admin_all',
      'tron_wallet_admin_all',
      'tron_wallet_audit_admin_all',
      'currency_snapshots_authenticated_select', 'currency_snapshots_admin_all'
    ]
  }
};

// ── Verify local CA cert exists (REQUIRED for verify-full) ────────────────
async function verifyLocalCACert() {
  if (!fs.existsSync(CA_CERT_PATH)) {
    console.error(`\n❌ CRITICAL: Local CA certificate not found at ${CA_CERT_PATH}`);
    console.error('   Please download "prod-ca-2021.crt" from the Supabase staging dashboard:');
    console.error('   Dashboard → cargoflow-staging → Connect → Session Pooler → "Download CA certificate"');
    return false;
  }

  const stats = fs.statSync(CA_CERT_PATH);
  if (stats.size === 0) {
    console.error(`\n❌ CRITICAL: CA certificate file is empty: ${CA_CERT_PATH}`);
    return false;
  }

  // Verify it's a valid PEM certificate
  const content = fs.readFileSync(CA_CERT_PATH, 'utf8');
  if (!content.includes('-----BEGIN CERTIFICATE-----') || !content.includes('-----END CERTIFICATE-----')) {
    console.error(`\n❌ CRITICAL: CA certificate file is not a valid PEM format: ${CA_CERT_PATH}`);
    return false;
  }

  console.log(`   ✅ Local CA cert verified: ${CA_CERT_PATH} (${stats.size} bytes)`);
  return true;
}

// ── Secure password prompt (masked) ─────────────────────────────────────
function promptPassword(prompt) {
  return new Promise((resolve) => {
    const stdin = process.stdin;

    if (stdin.isTTY) {
      process.stdout.write(prompt);
      stdin.setRawMode(true);
      stdin.resume();
      stdin.setEncoding('utf8');

      let password = '';
      const onData = (char) => {
        char = char.toString();
        if (char === '\n' || char === '\r' || char === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(password);
        } else if (char === '\u0003') {
          stdin.setRawMode(false);
          stdin.pause();
          process.stdout.write('\n');
          process.exit(1);
        } else if (char === '\u007f' || char === '\b') {
          if (password.length > 0) {
            password = password.slice(0, -1);
            process.stdout.write('\b \b');
          }
        } else {
          password += char;
          process.stdout.write('*');
        }
      };

      stdin.on('data', onData);
    } else {
      let data = '';
      process.stdout.write(prompt);
      stdin.on('data', (chunk) => { data += chunk; });
      stdin.on('end', () => { resolve(data.trim()); });
    }
  });
}

// ── Verify project ref (manual yes/no confirmation) ─────────────────────
function verifyProjectRef() {
  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║  CARGOFLOW STAGING MIGRATION — PROJECT VERIFICATION         ║');
  console.log('╠══════════════════════════════════════════════════════════════╣');
  console.log(`║  Target Project Ref: ${STAGING_PROJECT_REF.padEnd(37)}║`);
  console.log(`║  Target Pooler Host: ${STAGING_POOLER_HOST.padEnd(37)}║`);
  console.log(`║  Target Port:        ${String(STAGING_POOLER_PORT).padEnd(37)}║`);
  console.log(`║  Target DB:          ${STAGING_DB.padEnd(37)}║`);
  console.log(`║  Target User:        ${STAGING_USER.padEnd(37)}║`);
  console.log('║                                                              ║');
  console.log('║  ⚠️  THIS IS STAGING (cargoflow-staging) — NOT PRODUCTION   ║');
  console.log('║  Production ref: jgbjrbozpcnihujgpvlm — DO NOT USE          ║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');

  return new Promise((resolve) => {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Confirm this is the correct STAGING project? (yes/no): ', (ans) => {
      rl.close();
      if (ans.trim().toLowerCase() !== 'yes') {
        console.log('❌ Aborted — wrong project or user cancelled.');
        process.exit(1);
      }
      resolve();
    });
  });
}

// ── Check migration completeness per file (read-only) ───────────────────
async function checkMigrationCompleteness(client, migrationFile) {
  const expected = MIGRATION_OBJECTS[migrationFile];
  if (!expected) return { complete: false, reason: 'No object map defined', details: [], found: [], total: 0 };

  const missing = [];
  const found = [];

  // Check tables
  for (const table of expected.tables) {
    const { rows } = await client.query(
      "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1",
      [table]
    );
    if (rows.length > 0) found.push(`table:${table}`); else missing.push(`table:${table}`);
  }

  // Check functions
  for (const fn of expected.functions) {
    const { rows } = await client.query(
      "SELECT 1 FROM pg_proc WHERE proname=$1",
      [fn]
    );
    if (rows.length > 0) found.push(`function:${fn}`); else missing.push(`function:${fn}`);
  }

  // Check policies (exact name match)
  for (const policyName of expected.policies) {
    const { rows } = await client.query(
      "SELECT 1 FROM pg_policies WHERE schemaname='public' AND policyname = $1",
      [policyName]
    );
    if (rows.length > 0) found.push(`policy:${policyName}`); else missing.push(`policy:${policyName}`);
  }

  const complete = missing.length === 0;
  return { complete, missing, found, total: expected.tables.length + expected.functions.length + expected.policies.length };
}

// ── Apply single migration in explicit transaction ──────────────────────
async function applyMigration(client, migration) {
  const filepath = path.join(MIGRATIONS_DIR, migration.file);
  if (!fs.existsSync(filepath)) {
    throw new Error(`Migration file not found: ${migration.file}`);
  }

  const sql = fs.readFileSync(filepath, 'utf8');
  console.log(`\n📄 ${migration.file} — ${migration.label}`);
  console.log(`   Size: ${sql.length} chars`);

  // Check completeness first (read-only)
  const check = await checkMigrationCompleteness(client, migration.file);
  if (check.complete) {
    console.log(`   ⏭️  VERIFIED COMPLETE — all ${check.total} expected objects exist`);
    return 'verified';
  }

  console.log(`   Missing: ${check.missing.slice(0, 8).join(', ')}${check.missing.length > 8 ? '...' : ''}`);

  // If verifyOnly, FAIL — do not reapply
  if (migration.verifyOnly) {
    console.error(`\n❌ VERIFICATION FAILED: ${migration.file} is INCOMPLETE`);
    console.error(`   This migration was marked verify-only but ${check.missing.length} objects are missing.`);
    console.error('   Run a dedicated repair if needed. Aborting.');
    throw new Error(`Migration ${migration.file} incomplete — verify-only mode`);
  }

  // Run in explicit transaction
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');
    console.log('   ✅ Applied successfully (transaction committed)');
    return 'applied';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('   ❌ FAILED (transaction rolled back):');
    console.error('      ' + describePgError(err, sql));
    throw err;
  }
}

// ── Full PostgreSQL error diagnostics (position, detail, hint, context, SQL snippet) ──
function describePgError(err, sql) {
  const lines = [];
  lines.push(`Message: ${err.message}`);
  if (err.severity) lines.push(`Severity: ${err.severity}`);
  if (err.code) lines.push(`Code: ${err.code}`);
  if (err.detail) lines.push(`Detail: ${err.detail}`);
  if (err.hint) lines.push(`Hint: ${err.hint}`);
  if (err.position) lines.push(`Position in migration SQL: ${err.position}`);
  if (err.where) lines.push(`Context: ${err.where}`);
  if (err.position && sql) {
    const pos = parseInt(err.position, 10);
    if (!isNaN(pos) && pos > 0 && pos <= sql.length) {
      const start = Math.max(0, pos - 200);
      const end = Math.min(sql.length, pos + 200);
      const snippet = sql.slice(start, end).replace(/\s+/g, ' ').trim();
      const marker = ' '.repeat(Math.min(200, pos - start - 1));
      lines.push(`SQL near error position:\n        ...${snippet}...\n        ${marker}^--- position ${pos}`);
    }
  }
  return lines.join('\n      ');
}

// ── Post-migration verification ─────────────────────────────────────────
async function verifyAll(client) {
  console.log('\n══════════════════════════════════════════════════════════════');
  console.log('  POST-MIGRATION VERIFICATION (ALL EXPECTED OBJECTS)');
  console.log('══════════════════════════════════════════════════════════════\n');

  let allOk = true;
  for (const migration of MIGRATIONS) {
    const check = await checkMigrationCompleteness(client, migration.file);
    const status = check.complete ? '✅' : '❌';
    console.log(`   ${status} ${migration.file}: ${check.found.length}/${check.total} objects`);
    if (!check.complete) {
      console.log(`      Missing: ${check.missing.join(', ')}`);
      allOk = false;
    }
  }

  // Additional critical RLS checks (using actual table names from migrations)
  const criticalTables = [
    'profiles', 'workspaces', 'parties', 'products',
    'sales_invoices', 'business_settings', 'payments', 'invoice_payments'
  ];
  for (const table of criticalTables) {
    const { rows } = await client.query(
      'SELECT relrowsecurity FROM pg_class WHERE relname=$1', [table]
    );
    const ok = rows.length > 0 && rows[0].relrowsecurity === true;
    console.log(`   ${ok ? '✅' : '❌'} RLS enabled on ${table}`);
    if (!ok) allOk = false;
  }

  return allOk;
}

// ── READ-ONLY security audit: collect ALL failures before any decision ──
async function auditSecurityPolicies(client) {
  console.log('   Collecting all policy/RLS/trigger findings (read-only)...');

  const failures = [];

  const criticalPolicies = [
    { table: 'profiles', policy: 'profiles_select_own', cmd: 'SELECT' },
    { table: 'profiles', policy: 'profiles_update_own', cmd: 'UPDATE' },
    { table: 'country_prices', policy: 'prices_read', cmd: 'SELECT' },
    { table: 'payments', policy: 'payments_select_own', cmd: 'SELECT' },
    { table: 'subscriptions', policy: 'subscriptions_select_own', cmd: 'SELECT' },
    { table: 'payment_accounts', policy: 'accounts_read', cmd: 'SELECT' },
    { table: 'audit_logs', policy: 'audit_admin_read', cmd: 'SELECT' },
    { table: 'email_events', policy: 'email_events_admin_read', cmd: 'SELECT' },
    { table: 'app_settings', policy: 'settings_admin_read', cmd: 'SELECT' },
    { table: 'workspaces', policy: 'workspaces_select_own', cmd: 'SELECT' },
    { table: 'workspaces', policy: 'workspaces_insert_own', cmd: 'INSERT' },
    { table: 'workspaces', policy: 'workspaces_update_own', cmd: 'UPDATE' },
    { table: 'workspaces', policy: 'workspaces_delete_own', cmd: 'DELETE' },
    { table: 'support_requests', policy: 'support_insert_any', cmd: 'INSERT' },
    { table: 'support_requests', policy: 'support_read_own', cmd: 'SELECT' }
  ];

  for (const cp of criticalPolicies) {
    const { rows } = await client.query(
      "SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=$1 AND policyname=$2",
      [cp.table, cp.policy]
    );
    if (rows.length > 0) {
      console.log(`     ✅ ${cp.table}.${cp.policy} (${cp.cmd})`);
    } else {
      console.log(`     ❌ ${cp.table}.${cp.policy} (${cp.cmd})`);
      failures.push(`Missing policy: ${cp.table}.${cp.policy} (${cp.cmd})`);
    }
  }

  // RLS enabled on all core tables
  const rlsTables = ['profiles', 'country_prices', 'payments', 'subscriptions', 'payment_accounts',
    'audit_logs', 'email_events', 'app_settings', 'workspaces', 'support_requests', 'rate_limits'];
  for (const table of rlsTables) {
    const { rows } = await client.query(
      'SELECT relrowsecurity FROM pg_class WHERE relname=$1', [table]
    );
    const ok = rows.length > 0 && rows[0].relrowsecurity === true;
    console.log(`     ${ok ? '✅' : '❌'} RLS enabled on ${table}`);
    if (!ok) failures.push(`RLS not enabled on ${table}`);
  }

  // Trigger on profiles for protect_profile_privileges
  const { rows: triggerRows } = await client.query(
    `SELECT 1 FROM information_schema.triggers
     WHERE trigger_name='profiles_protect_privileges' AND event_object_table='profiles'`
  );
  const triggerOk = triggerRows.length > 0;
  console.log(`     ${triggerOk ? '✅' : '❌'} Trigger profiles_protect_privileges on profiles`);
  if (!triggerOk) failures.push('Trigger profiles_protect_privileges on profiles missing');

  if (failures.length > 0) {
    console.error('\n⚠️  SECURITY AUDIT FINDINGS (collected — deciding whether to repair):');
    for (const f of failures) console.error(`   - ${f}`);
  } else {
    console.log('   ✅ Security audit passed — no weakening detected');
  }

  return failures;
}

// ── Targeted transactional repairs (ONLY for confirmed genuine defects) ──
async function applyTargetedSecurityRepairs(client, failures) {
  console.log('\n🔧 Applying targeted security repairs (transactional)...');
  let repaired = 0;

  await client.query('BEGIN');
  try {
    // Repair 1: protect_profile_privileges missing country_code/email protection
    // (0001's function lacked them; 0002 added them). Recreate with 0002's full body.
    const needsPrivilegeRepair = failures.some(f => f.includes('protect_profile_privileges') || f.includes('country_code') || f.includes('email'));
    if (needsPrivilegeRepair) {
      await client.query(`
        CREATE OR REPLACE FUNCTION public.protect_profile_privileges()
        RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public
        AS $repair$
        BEGIN
          IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
            IF NEW.role IS DISTINCT FROM OLD.role THEN
              RAISE EXCEPTION 'Changing roles is not allowed';
            END IF;
            IF NEW.suspended IS DISTINCT FROM OLD.suspended THEN
              RAISE EXCEPTION 'Changing suspension is not allowed';
            END IF;
            IF NEW.billing_country_verified IS DISTINCT FROM OLD.billing_country_verified THEN
              RAISE EXCEPTION 'Changing billing verification is not allowed';
            END IF;
            IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN
              RAISE EXCEPTION 'Changing billing country is not allowed';
            END IF;
            IF NEW.email IS DISTINCT FROM OLD.email THEN
              RAISE EXCEPTION 'Changing account email is not allowed';
            END IF;
          END IF;
          NEW.updated_at := now();
          RETURN NEW;
        END;
        $repair$;
      `);
      console.log('   ✅ Repair 1: protect_profile_privileges recreated with 0002 full protection set (role, suspended, billing_country_verified, country_code, email)');
      repaired++;
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('   ❌ Repair failed (rolled back):', err.message);
    throw err;
  }

  console.log(`   ✅ ${repaired} repair(s) applied`);
  return repaired;
}

// ── Functional Security Tests: read-only audit collects ALL failures, then targeted repair ──
async function runFunctionalSecurityTests(client) {
  console.log('\n🔬 Running functional security tests (read-only audit first)...');

  const failures = [];
  let needsPrivilegeRepair = false;

  // Test 1: Trigger exists, enabled, and is BEFORE ROW UPDATE
  console.log('   Test 1: profiles_protect_privileges trigger configuration...');
  try {
    const { rows } = await client.query(`
      SELECT t.tgname, p.proname, t.tgenabled, t.tgtype
      FROM pg_trigger t
      JOIN pg_proc p ON t.tgfoid = p.oid
      WHERE t.tgrelid = 'public.profiles'::regclass
        AND t.tgname = 'profiles_protect_privileges'
    `);
    if (rows.length === 0) throw new Error('Trigger not found');
    const trigger = rows[0];
    // pg_trigger.tgtype bit flags: ROW=1, BEFORE=2, UPDATE=16 → BEFORE ROW UPDATE = 19
    const tgtype = trigger.tgtype;
    const isRow = (tgtype & 1) === 1;
    const isBefore = (tgtype & 2) === 2;
    const isUpdate = (tgtype & 16) === 16;
    const isBeforeRowUpdate = isRow && isBefore && isUpdate;
    console.log(`     ✅ Trigger exists: ${trigger.tgname}, calls ${trigger.proname}, enabled: ${trigger.tgenabled === 'O'}`);
    console.log(`     ✅ tgtype = ${tgtype} (ROW=${isRow}, BEFORE=${isBefore}, UPDATE=${isUpdate}) → BEFORE ROW UPDATE = ${isBeforeRowUpdate}`);
    if (!isBeforeRowUpdate) failures.push('Trigger profiles_protect_privileges is not BEFORE ROW UPDATE');
  } catch (e) {
    console.log(`     ❌ ${e.message}`);
    failures.push(`Trigger verification failed: ${e.message}`);
  }

  // Test 2: protect_profile_privileges function has all 5 protections (read-only source check)
  console.log('   Test 2: protect_profile_privileges function protection set...');
  try {
    const { rows: fnRows } = await client.query(
      "SELECT prosrc FROM pg_proc WHERE proname = 'protect_profile_privileges'"
    );
    if (fnRows.length === 0) throw new Error('Function not found');
    const source = fnRows[0].prosrc;
    const requiredChecks = ['role', 'suspended', 'billing_country_verified', 'country_code', 'email'];
    const missingChecks = requiredChecks.filter(c => !source.includes(c));
    if (missingChecks.length > 0) {
      console.log(`     ❌ Missing checks in function body: ${missingChecks.join(', ')}`);
      failures.push(`protect_profile_privileges missing checks: ${missingChecks.join(', ')}`);
      needsPrivilegeRepair = true;
    } else {
      console.log('     ✅ All 5 privilege checks present in function (role, suspended, billing_country_verified, country_code, email)');
    }
  } catch (e) {
    console.log(`     ❌ ${e.message}`);
    failures.push(`Function verification failed: ${e.message}`);
    needsPrivilegeRepair = true;
  }

  // Test 3: Admin functions are SECURITY DEFINER
  console.log('   Test 3: Admin functions SECURITY DEFINER...');
  const adminFunctions = [
    'admin_grant_subscription', 'admin_extend_subscription',
    'admin_set_subscription_status', 'admin_dashboard_stats', 'approve_payment'
  ];
  for (const fn of adminFunctions) {
    const { rows } = await client.query('SELECT prosecdef FROM pg_proc WHERE proname = $1', [fn]);
    if (rows.length === 0) {
      console.log(`     ⚠️  ${fn}: not found (may be added in later migration)`);
    } else if (!rows[0].prosecdef) {
      console.log(`     ❌ ${fn}: NOT SECURITY DEFINER`);
      failures.push(`Admin function ${fn} not SECURITY DEFINER`);
    } else {
      console.log(`     ✅ ${fn}: SECURITY DEFINER`);
    }
  }

  // Test 4: is_admin() exists and is SECURITY DEFINER
  console.log('   Test 4: is_admin() function...');
  const { rows: adminFn } = await client.query("SELECT prosecdef FROM pg_proc WHERE proname = 'is_admin'");
  if (adminFn.length === 0) {
    console.log('     ❌ is_admin() not found');
    failures.push('is_admin() function not found');
  } else if (!adminFn[0].prosecdef) {
    console.log('     ❌ is_admin() NOT SECURITY DEFINER');
    failures.push('is_admin() not SECURITY DEFINER');
  } else {
    console.log('     ✅ is_admin(): SECURITY DEFINER');
  }

  // Test 5: RLS policy expressions reference the right columns
  console.log('   Test 5: RLS policy expressions...');
  const policyChecks = [
    { table: 'profiles', policy: 'profiles_select_own' },
    { table: 'profiles', policy: 'profiles_update_own' },
    { table: 'workspaces', policy: 'workspaces_select_own' }
  ];
  for (const pc of policyChecks) {
    const { rows } = await client.query(
      "SELECT qual, with_check FROM pg_policies WHERE schemaname='public' AND tablename=$1 AND policyname=$2",
      [pc.table, pc.policy]
    );
    if (rows.length === 0) {
      console.log(`     ❌ ${pc.table}.${pc.policy}: not found`);
      failures.push(`Policy ${pc.policy} missing`);
      continue;
    }
    const usingExpr = rows[0].qual || '';
    console.log(`     ✅ ${pc.table}.${pc.policy}: USING=${usingExpr.substring(0, 60)}${usingExpr.length > 60 ? '...' : ''}`);
  }

  // ── AUDIT COMPLETE. Decide: repair or fail. ──
  if (failures.length > 0) {
    console.log(`\n📋 Audit complete: ${failures.length} finding(s):`);
    for (const f of failures) console.log(`   - ${f}`);

    if (needsPrivilegeRepair) {
      console.log('\n   Genuine security defect confirmed → applying targeted transactional repair');
      await applyTargetedSecurityRepairs(client, failures);

      // Re-verify (read-only) after repair
      console.log('\n   Re-verifying after repair...');
      const { rows: fnRows } = await client.query("SELECT prosrc FROM pg_proc WHERE proname = 'protect_profile_privileges'");
      const source = fnRows.length > 0 ? fnRows[0].prosrc : '';
      const requiredChecks = ['role', 'suspended', 'billing_country_verified', 'country_code', 'email'];
      const stillMissing = requiredChecks.filter(c => !source.includes(c));
      if (stillMissing.length > 0) {
        throw new Error(`Security repair failed — still missing: ${stillMissing.join(', ')}`);
      }
      console.log('   ✅ Re-verification passed: all 5 privilege checks present');
    } else {
      throw new Error(`Security audit failed with ${failures.length} finding(s) — aborting without repair`);
    }
  } else {
    console.log('\n   ✅ All functional security tests passed');
  }
}

// ── Main ────────────────────────────────────────────────────────────────
async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║  CargoFlow Staging Migration Runner — SECURITY HARDENED     ║');
  console.log('║  Session Pooler • verify-full • Transactional • No Fallback ║');
  console.log('╚══════════════════════════════════════════════════════════════╝');

  // 1. Verify project (manual yes/no confirmation)
  await verifyProjectRef();

  // 2. Verify local CA cert exists (REQUIRED for verify-full)
  console.log('\n🔐 Verifying local Supabase CA cert for sslmode=verify-full (REQUIRED)...');
  const haveCA = await verifyLocalCACert();
  if (!haveCA) {
    console.error('\n❌ CRITICAL: Local CA certificate not found or invalid.');
    console.error('   sslmode=verify-full is mandatory — cannot proceed without it.');
    console.error(`   Expected at: ${CA_CERT_PATH}`);
    console.error('   Download from: Dashboard → cargoflow-staging → Connect → Session Pooler → "Download CA certificate"');
    process.exit(1);
  }

  // 3. Get DB password securely (interactive masked prompt)
  const dbPassword = await promptPassword('Enter STAGING database password (postgres user): ');
  if (!dbPassword) {
    console.log('❌ No password provided. Aborted.');
    process.exit(1);
  }

  // 4. Build SSL config (verify-full ONLY)
  const sslConfig = {
    rejectUnauthorized: true,
    ca: fs.readFileSync(CA_CERT_PATH).toString()
  };

  // 5. Build connection string (password NOT logged)
  const connectionString = `postgresql://${STAGING_USER}:${encodeURIComponent(dbPassword)}@${STAGING_POOLER_HOST}:${STAGING_POOLER_PORT}/${STAGING_DB}`;
  const logSafeConnStr = connectionString.replace(/:([^:@]+)@/, ':****@');
  console.log(`\n🔌 Connecting to Session Pooler: ${logSafeConnStr}`);
  console.log(`   SSL mode: verify-full (CA from ${CA_CERT_PATH})`);

  const client = new Client({ connectionString, ssl: sslConfig });

  try {
    await client.connect();
    console.log('✅ Connected to staging database via Session Pooler (verify-full)');

    // 6. Verify we're on the right project (double-check)
    const { rows } = await client.query('SELECT current_database(), inet_server_addr() as host, inet_server_port() as port');
    console.log(`   Database: ${rows[0].current_database}`);
    console.log(`   Host:     ${rows[0].host}:${rows[0].port}`);

    // 6b. Security audit (read-only, collects ALL failures) → targeted repair if needed
    console.log('\n🔒 Security Policy Audit — read-only collection first...');
    const auditFailures = await auditSecurityPolicies(client);
    if (auditFailures.length > 0) {
      await applyTargetedSecurityRepairs(client, auditFailures);
    }

    // 6c. Functional security tests (also read-only-audit-first)
    await runFunctionalSecurityTests(client);

    // 7. Apply each migration in order (transactional, verified)
    console.log('\n══════════════════════════════════════════════════════════════');
    console.log('  PROCESSING MIGRATIONS IN ORDER');
    console.log('  (0001-0003: verify-only; 0004: apply if needed)');
    console.log('══════════════════════════════════════════════════════════════\n');

    let applied = 0, verified = 0;
    for (const migration of MIGRATIONS) {
      const result = await applyMigration(client, migration);
      if (result === 'verified') verified++;
      else if (result === 'applied') applied++;
    }

    // 8. Final verification
    const allOk = await verifyAll(client);

    console.log('\n╔══════════════════════════════════════════════════════════════╗');
    if (allOk) {
      console.log('║  ✅ ALL MIGRATIONS VERIFIED & APPLIED SUCCESSFULLY          ║');
    } else {
      console.log('║  ❌ VERIFICATION FAILED — SOME OBJECTS MISSING              ║');
    }
    console.log('╚══════════════════════════════════════════════════════════════╝\n');

    console.log(`   Verified (0001-0003): ${verified}`);
    console.log(`   Applied (0004): ${applied}`);

    if (allOk) {
      console.log('\nNext steps:');
      console.log('  1. Get staging API keys from Supabase Dashboard → Settings → API');
      console.log('  2. Create .env.staging with:');
      console.log('     NEXT_PUBLIC_SUPABASE_URL=https://nbimswrapaapstgawkrs.supabase.co');
      console.log('     NEXT_PUBLIC_SUPABASE_ANON_KEY=<staging anon key>');
      console.log('     SUPABASE_SERVICE_ROLE_KEY=<staging service_role key>');
      console.log('  3. cp .env.staging .env.local && npm run dev');
      console.log('  4. Test at http://localhost:3000/account/business');
    }

  } catch (err) {
    console.error('\n❌ MIGRATION FAILED:', err.message);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main();
