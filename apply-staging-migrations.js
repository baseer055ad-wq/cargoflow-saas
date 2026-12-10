#!/usr/bin/env node
/**
 * Apply all 4 CargoFlow migrations to staging Supabase via direct Postgres connection.
 * Prompts securely for DB password (no echo, not logged).
 * Verifies project ref before applying.
 */

const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

// ── Config ──────────────────────────────────────────────────────────────
const STAGING_PROJECT_REF = 'nbimswrapaapstgawkrs';
const STAGING_HOST = `db.${STAGING_PROJECT_REF}.supabase.co`;
const STAGING_PORT = 5432;
const STAGING_DB = 'postgres';
const STAGING_USER = 'postgres';

const MIGRATIONS = [
  '0001_init_fixed.sql',
  '0002_security_hardening.sql',
  '0003_parties_products.sql',
  '0004_business_retail.sql'
];

const MIGRATIONS_DIR = path.join(__dirname, 'supabase', 'migrations');

// ── Secure password prompt ──────────────────────────────────────────────
function promptPassword(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true
    });

    // Disable echo
    const stdin = process.stdin;
    const isTTY = stdin.isTTY;
    if (isTTY) {
      stdin.setRawMode(true);
      stdin.resume();
      stdin.setEncoding('utf8');
    }

    process.stdout.write(prompt);

    let password = '';
    const onData = (char) => {
      char = char.toString();
      if (char === '\n' || char === '\r' || char === '\u0004') {
        // Enter or Ctrl-D
        if (isTTY) {
          stdin.setRawMode(false);
          stdin.pause();
        }
        process.stdout.write('\n');
        rl.close();
        resolve(password);
      } else if (char === '\u0003') {
        // Ctrl-C
        if (isTTY) {
          stdin.setRawMode(false);
          stdin.pause();
        }
        process.stdout.write('\n');
        rl.close();
        process.exit(1);
      } else if (char === '\u007f' || char === '\b') {
        // Backspace
        if (password.length > 0) {
          password = password.slice(0, -1);
          process.stdout.write('\b \b');
        }
      } else {
        password += char;
        process.stdout.write('*');
      }
    };

    if (isTTY) {
      stdin.on('data', onData);
    } else {
      // Non-TTY fallback (readline with echo off via shell)
      rl.question('', (answer) => {
        rl.close();
        resolve(answer.trim());
      });
    }
  });
}

// ── Verify project ref ──────────────────────────────────────────────────
function verifyProjectRef() {
  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║  CARGOFLOW STAGING MIGRATION — PROJECT VERIFICATION         ║');
  console.log('╠══════════════════════════════════════════════════════════════╣');
  console.log(`║  Target Project Ref: ${STAGING_PROJECT_REF.padEnd(37)}║`);
  console.log(`║  Target Host:        ${STAGING_HOST.padEnd(37)}║`);
  console.log(`║  Target DB:          ${STAGING_DB.padEnd(37)}║`);
  console.log(`║  Target User:        ${STAGING_USER.padEnd(37)}║`);
  console.log('║                                                              ║');
  console.log('║  ⚠️  THIS IS STAGING (cargoflow-staging) — NOT PRODUCTION   ║');
  console.log('║  Production ref: jgbjrbozpcnihujgpvlm — DO NOT USE          ║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');

  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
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

// ── Apply single migration ──────────────────────────────────────────────
async function applyMigration(client, filename) {
  const filepath = path.join(MIGRATIONS_DIR, filename);
  if (!fs.existsSync(filepath)) {
    throw new Error(`Migration file not found: ${filename}`);
  }

  const sql = fs.readFileSync(filepath, 'utf8');
  console.log(`\n📄 Applying ${filename} (${sql.length} chars)...`);

  try {
    // Execute as a single transaction block
    await client.query(sql);
    console.log(`   ✅ ${filename} applied successfully`);
    return true;
  } catch (err) {
    console.error(`   ❌ ${filename} FAILED:`);
    console.error(`      ${err.message}`);
    // Show first 200 chars of error context
    if (err.query) {
      console.error(`      Query: ${err.query.slice(0, 200)}...`);
    }
    throw err;
  }
}

// ── Main ────────────────────────────────────────────────────────────────
async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║  CargoFlow Staging Migration Runner                          ║');
  console.log('╚══════════════════════════════════════════════════════════════╝');

  // 1. Verify project
  await verifyProjectRef();

  // 2. Get DB password securely
  const dbPassword = await promptPassword('Enter STAGING database password (postgres user): ');
  if (!dbPassword) {
    console.log('❌ No password provided. Aborted.');
    process.exit(1);
  }

  // 3. Build connection string (password NOT logged)
  const connectionString = `postgresql://${STAGING_USER}:${encodeURIComponent(dbPassword)}@${STAGING_HOST}:${STAGING_PORT}/${STAGING_DB}?sslmode=require`;
  const logSafeConnStr = connectionString.replace(/:([^:@]+)@/, ':****@');
  console.log(`\n🔌 Connecting to: ${logSafeConnStr}`);

  const client = new Client({ connectionString });

  try {
    await client.connect();
    console.log('✅ Connected to staging database');

    // 4. Verify we're on the right project (double-check)
    const { rows } = await client.query(`SELECT current_database(), inet_server_addr() as host, inet_server_port() as port`);
    console.log(`   Database: ${rows[0].current_database}`);
    console.log(`   Host:     ${rows[0].host}:${rows[0].port}`);

    // 5. Apply each migration in order
    console.log('\n══════════════════════════════════════════════════════════════');
    console.log('  APPLYING MIGRATIONS IN ORDER');
    console.log('══════════════════════════════════════════════════════════════\n');

    for (const migration of MIGRATIONS) {
      await applyMigration(client, migration);
    }

    // 6. Verify key objects exist
    console.log('\n══════════════════════════════════════════════════════════════');
    console.log('  POST-MIGRATION VERIFICATION');
    console.log('══════════════════════════════════════════════════════════════\n');

    const checks = [
      { name: 'profiles table', sql: "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='profiles'" },
      { name: 'business_parties table', sql: "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='business_parties'" },
      { name: 'invoices table', sql: "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='invoices'" },
      { name: 'invoice_lines table', sql: "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='invoice_lines'" },
      { name: 'payments table', sql: "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='payments'" },
      { name: 'is_admin() function', sql: "SELECT 1 FROM pg_proc WHERE proname='is_admin'" },
      { name: 'is_owner() function', sql: "SELECT 1 FROM pg_proc WHERE proname='is_owner'" },
      { name: 'RLS enabled on invoices', sql: "SELECT relrowsecurity FROM pg_class WHERE relname='invoices'" },
    ];

    for (const check of checks) {
      const { rows } = await client.query(check.sql);
      const ok = rows.length > 0 && (rows[0]?.relrowsecurity === true || rows[0]?.[Object.keys(rows[0])[0]] === 1);
      console.log(`   ${ok ? '✅' : '❌'} ${check.name}`);
    }

    console.log('\n╔══════════════════════════════════════════════════════════════╗');
    console.log('║  ✅ ALL MIGRATIONS APPLIED SUCCESSFULLY                     ║');
    console.log('╚══════════════════════════════════════════════════════════════╝\n');

    console.log('Next steps:');
    console.log('  1. Get staging API keys from Supabase Dashboard → Settings → API');
    console.log('  2. Create .env.staging with:');
    console.log('     NEXT_PUBLIC_SUPABASE_URL=https://nbimswrapaapstgawkrs.supabase.co');
    console.log('     NEXT_PUBLIC_SUPABASE_ANON_KEY=<staging anon key>');
    console.log('     SUPABASE_SERVICE_ROLE_KEY=<staging service_role key>');
    console.log('  3. cp .env.staging .env.local && npm run dev');
    console.log('  4. Test at http://localhost:3000/account/business');

  } catch (err) {
    console.error('\n❌ MIGRATION FAILED:', err.message);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main();