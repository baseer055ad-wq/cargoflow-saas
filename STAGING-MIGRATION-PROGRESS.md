# CargoFlow Staging Migration — Progress Handoff

**Date:** 2026-12-10  
**Session:** OpenCode browser bridge hung — pivoting to direct Postgres  
**Staging Project:** `nbimswrapaapstgawkrs` (cargoflow-staging, Tokyo region)  
**Production Project:** `jgbjrbozpcnihujgpvlm` — **DO NOT TOUCH**

---

## ✅ Completed So Far

| Item | Status |
|------|--------|
| Staging project created | ✅ (nbimswrapaapstgawkrs) |
| All 4 migration files exist locally | ✅ |
| `0001_init_fixed.sql` created (tables → functions → policies ordering fix) | ✅ |
| Migration files verified for content | ✅ |
| Git rollback tags exist | ✅ (3 tags for business-retail) |
| `.env.local` has production credentials (preserved) | ✅ |

---

## 📁 Migration Files (in order)

```
supabase/migrations/
├── 0001_init_fixed.sql              ← USE THIS (reordered, works)
├── 0001_init.sql                    ← Original (broken: functions before tables)
├── 0002_security_hardening.sql
├── 0003_parties_products.sql
└── 0004_business_retail.sql         ← 13 tables, functions, RLS
```

---

## 🔐 Credentials Required

**Staging DB password** — the one you set when creating `cargoflow-staging` in Supabase dashboard.  
**NOT** the service_role key. **NOT** the anon key.  
This is the *database password* for user `postgres` on `db.nbimswrapaapstgawkrs.supabase.co:5432`.

---

## 🚀 Resume Instructions (after OpenCode restart)

1. **Get staging DB password** from your password manager / notes
2. **Run the apply script** (already created below):
   ```bash
   cd "/Users/baseerisrar/Documents/Default Project/cargoflow-saas"
   node apply-staging-migrations.js
   ```
   It will prompt securely for the password (no echo, not logged).
3. **Verify** all 4 migrations applied (check output for success on each)
4. **Create `.env.staging`** with staging API keys (from Supabase Settings → API)
5. **Test locally**:
   ```bash
   cp .env.staging .env.local
   npm run dev
   # Open http://localhost:3000/account/business
   ```
6. **Run functional tests** (cross-account isolation, invoice CRUD, payments, reports, currency)

---

## 🛑 Hard Constraints

- **Never** apply to production (`jgbjrbozpcnihujgpvlm`)
- **Never** commit credentials (`.env.staging`, passwords)
- **Never** deploy to production without explicit approval
- All rollback tags preserved: `rollback-pre-business-retail-*`

---

## 🧪 Test Suite (239+ tests preserved)

- Business & Retail module integration
- Cross-account RLS isolation
- Invoice CRUD + totals recalculation
- Payment flows (bank, Easypaisa, TRON QR)
- Reports (daily/weekly/monthly, outstanding)
- Currency conversion with historical rates
- Excel/PDF export

---

## 📝 Notes

- Browser bridge is hung (stuck `http://127.0.0.1:8791` nav). Restarting OpenCode desktop app clears it.
- Direct Postgres connection bypasses dashboard entirely — more reliable.
- `0001_init_fixed.sql` must be used, NOT `0001_init.sql` (Postgres validates function bodies at CREATE time).
- `0002`–`0004` have been checked — no similar ordering issues found.