# Migration 0009 execution tests

Real execution tests (not static review and not commented-out SQL) for
`supabase/migrations/0009_invoice_edit_atomic_final.sql`.

The harness rebuilds a **dedicated throwaway PostgreSQL database**, applies
`schema.sql` (a faithful local mirror of the production/staging schema pieces
that Migration 0009 touches), then applies the real migration file and runs
`531` assertions with synthetic users/data.

> **DANGER:** `apply.js` runs `DROP SCHEMA public CASCADE` and
> `DROP SCHEMA auth CASCADE`. Point it only at a disposable local database.
> It has no credentials for, and never connects to, staging or production.

## Requirements

- PostgreSQL (tested on 19.0; 15+ recommended)
- Node.js 18+
- `pg` installed (it is a dependency of this repo; run `npm install` at the
  repository root)

## Run

```bash
# defaults: PGHOST=<embedded local socket>, PGPORT=55432, PGUSER=postgres, PGDATABASE=postgres
node supabase/tests/0009/run-tests.mjs

# or point at any dedicated local test database:
PGHOST=/tmp PGPORT=5432 PGUSER=postgres PGDATABASE=postgres_test \
  node supabase/tests/0009/run-tests.mjs
```

Results are printed as a summary and written to `results.json` next to this
README. The runner exits non-zero when any assertion fails.

## Coverage (mapped to the 9 mandated categories)

| Group | Mandated category |
|-------|-------------------|
| 1 | Successful edit preserves omitted fields; `due_date: ""` clears to NULL |
| 2 | Rejected 50% line + 100% invoice discount leaves header/lines untouched; forced post-DML failure rolls the whole edit back |
| 3 | Two simultaneous edits: second waits on the row lock, then gets `stale_revision` |
| 4 | Concurrent edit + payment (both orders), ledger applies to the committed edit |
| 5 | First partial, second partial, full settlement; pending -> verified workflow; overpayment and double-verify rejected |
| 6 | Receipt creation without duplicate payments; one receipt per payment; concurrent receipt creation yields exactly one row |
| 7 | Direct INSERT/UPDATE/DELETE attacks on invoices, lines, payments and receipts |
| 8 | Unsubscribed/expired/pending users, cross-account access, admin MFA aal1 vs aal2, service_role path |
| 9 | Existing create/delete/numbering functionality, archive/unarchive, rounding, discount/NaN/Infinity/currency validation, schema truth (`payment_receipts` has no `status` column) |
| 10 | v3 regressions: pending-payment lock (RPC + direct header), payment-history balance math, idempotency replay/conflict + concurrent retry, legitimate identical payments, customer outstanding sync after edit/reassignment/archive/delete/payments, receipt correction workflow, decimal invoice creation, atomic `create_invoice_with_lines`, INV-00009 zero-total-paid preflight regression |

**V4 note:** the migration requires at least one line per **new** invoice at
COMMIT (`INVOICE_LINES_REQUIRED`, deferred trigger). Fixtures in this harness
create header + lines in one transaction, matching the atomic API/RPC path.
Existing historical invoices are not touched by the constraint.

## Additional checks

- **Read-only preflight:** `supabase/preflight/0009_preflight_readonly.sql`
  (SELECT-only; validates ledger/receipt/line/customer inconsistencies before
  applying the migration). Verified on a clean schema+migration database:
  15 summary checks, 0 flagged issues, all 12 detail queries returned 0 rows.
- **Concurrency tests** use separate `pg.Client` sessions against the real
  multi-connection PostgreSQL server (not simulated, not single-connection).
- **Simulated/not executed:** authenticated staging browser E2E (blocked by
  changed passwords + Netlify SSO). No staging or production data was touched.

## Last verified run

- Date: 2026-12-15
- Migration file: user-supplied **V4** (3,428 lines), verified as delivered
- PostgreSQL: 19.0 (aarch64-apple-darwin)
- Result: **531 passed, 0 failed** (`results.json`, `2026-12-15T07:24:12Z`)
