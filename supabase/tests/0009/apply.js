const { Client } = require('pg');
const fs = require('fs');
const path = require('path');

// Rebuilds a COMPLETELY DISPOSABLE local test database: drops the public and
// auth schemas, applies schema.sql, then applies the real Migration 0009 file
// from supabase/migrations/. NEVER point this at staging or production.
const SOCK = process.env.PGHOST || '/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/db-test/sock';
const PORT = Number(process.env.PGPORT || 55432);
const PGUSER = process.env.PGUSER || 'postgres';
const PGDATABASE = process.env.PGDATABASE || 'postgres';
const TESTDIR = __dirname;
const MIGRATION = path.join(__dirname, '..', '..', 'migrations', '0009_invoice_edit_atomic_final.sql');

async function client() {
  const c = new Client({ host: SOCK, port: PORT, user: PGUSER, database: PGDATABASE });
  await c.connect();
  return c;
}

(async () => {
  const c = await client();
  try {
    await c.query('drop schema if exists public cascade');
    await c.query('drop schema if exists auth cascade');
    await c.query('create schema public');
    await c.query(fs.readFileSync(path.join(TESTDIR, 'schema.sql'), 'utf8'));
    console.log('schema applied');
    await c.query(fs.readFileSync(MIGRATION, 'utf8'));
    console.log('migration 0009 applied');
  } finally {
    await c.end();
  }
})().catch((e) => { console.error('APPLY FAILED:', e.message); process.exit(1); });
