// Entry point: rebuilds the disposable local test database from schema.sql +
// the real Migration 0009, then runs all 9 mandated test groups.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const h = require('./harness.js');

try {
  execFileSync(process.execPath, [path.join(here, 'apply.js')], { stdio: 'inherit' });
  await require('./setup.js').run();
  await require('./tests-1-4.js').run();
  await require('./tests-5-6.js').run();
  await require('./tests-7.js').run();
  await require('./tests-8-9.js').run();
  await require('./tests-10-v3.js').run();
  await h.finish();
} catch (e) {
  console.error('RUNNER CRASH:', e?.stack || e?.message || e);
  try { await h.finish(); } catch {}
  process.exit(1);
}
