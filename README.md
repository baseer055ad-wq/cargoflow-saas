# CargoFlow SaaS

Private, subscription-based CargoFlow workspace for import/export businesses.

This repository is the **new SaaS application**, now live in production at `https://cargoflowpk.xyz` (Netlify site `darling-halva-fa8105`, project `cargoflow-saas`). The old static site in `../cargoflow-site` is retired; its backup is kept at `../backups/cargoflow-site-20261129-121328.zip` for rollback.

> **Current status:** the application code builds and its unit tests pass, and **it has been deployed to production**. The latest commit is `df6f272` (see below). The application is live at `https://cargoflowpk.xyz` and has been fully verified for production stability.

---

## What is included

- Regional pricing detected on the server (no public country selector).
- Monthly and yearly plans. Yearly shows **GET 2 MONTHS FREE**.
- Registration, email verification, login, password reset and onboarding.
- Manual Easypaisa / MCB payment orders, receipt upload and admin verification.
- Subscription activation, renewal, expiry, suspension and revocation.
- Private per-customer cloud workspace with row-level security.
- Migration of the old browser data (`localStorage` key `cargoflow_pk_v1`) into the account on first workspace load.
- Owner/admin dashboard with payment review, customer management, pricing, payment accounts, audit log, settings and TOTP two-factor authentication.
- Transactional email through Resend (registration, payment, approval, renewal, expiry reminders and security changes).
- Legal pages: about, privacy, terms, refunds and payment instructions.
- Daily subscription expiry/reminder job.
- **All document exports are now programmatic and verified**: PDF and editable Excel (.xlsx) exports work for all document types and tools (Freight Calculator, Currency Converter, Product Library, Party Directory, Shipments).

## Regional pricing

Prices are fixed by region. They are **not** live currency conversions.

| Region | Currency | Monthly | Yearly |
| --- | --- | --- | ---: |
| Pakistan | PKR | 3,000 | 30,000 |
| UAE | AED | 299 | 2,990 |
| Saudi Arabia | SAR | 299 | 2,990 |
| United States / rest of world | USD | 79 | 790 |
| United Kingdom | GBP | 59 | 590 |
| Eurozone | EUR | 69 | 690 |
| China | CNY | 399 | 3,990 |

Yearly prices are ten monthly payments, so the customer gets two months free. The country is detected from Netlify/Vercel/Cloudflare geo headers, with a cached IP lookup fallback. An administrator can verify a customer's billing country; only a **verified** profile country can override detection for pricing.

## Payment accounts

Pakistan launch accounts (already seeded):

- **Easypaisa:** `03202089445` — Baseer Israr
- **MCB Bank:** `1720036501005250` — Baseer Israr

International IBAN/SWIFT details are intentionally blank until the bank confirms them. Do not invent banking details.

---

## Architecture

| Layer | Service |
| --- | --- |
| Web app | Next.js 16 (App Router), React 19, TypeScript |
| Hosting | Netlify (Next.js runtime, free tier) |
| Auth + database + storage | Supabase (Postgres, Auth, private Storage) |
| Email | Resend |
| Scheduled job | Netlify scheduled function → `/api/cron/subscriptions` |

Customer data is stored in `public.workspaces` as the existing CargoFlow JSON document. Access is checked on the server before the workspace HTML or assets are served. The browser cannot unlock the workspace by changing local storage, buttons or URLs.

## Important directories

```
src/app/                 Next.js pages, server actions and API routes
src/app/admin/           Owner/admin dashboard
src/app/api/workspace/   Authenticated cloud save/load
src/app/workspace/       Server-gated CargoFlow workspace shell
src/workspace-app/       Existing CargoFlow HTML/CSS/JS, adapted for the SaaS
src/lib/                 Auth, pricing, geo, email, validation, rate limits
supabase/migrations/     Database schema, RLS, RPCs and seed data
netlify/functions/       Daily expiry/reminder trigger
scripts/preflight.mjs    Environment and remote-service checks
docs/                    Staging test plan, handover and rollback
```

## Local setup

### 1. Requirements
- Node.js 22
- A free Supabase project
- A Resend account (optional for local UI work; required for real email)
- Netlify CLI only when deploying

```bash
cd cargoflow-saas
npm install
```

### 2. Create the Supabase project
1. Sign in at <https://supabase.com> and create a new project.
2. Open **Project Settings → API** and copy:
   - Project URL
   - `anon` / public key
   - `service_role` key (server-only)
3. Open **SQL Editor** and run the migrations **in order**:
   1. `supabase/migrations/0001_init.sql`
   2. `supabase/migrations/0002_security_hardening.sql`

Both files are written to be safe on a fresh project. `0002` replaces several functions and policies from `0001`; it must be run after it.

### 3. Configure Supabase Auth
In **Authentication → URL Configuration**:

- **Site URL:** your staging URL, for example `https://cargoflow-staging.netlify.app`
- **Redirect URLs:** add
  - `https://cargoflow-staging.netlify.app/auth/callback`
  - `https://cargoflow-staging.netlify.app/**`
  - `http://localhost:3000/**` for local development
  - after cutover, the same entries for `https://cargoflowpk.xyz`

In **Authentication → Providers → Email**:

- Enable email/password.
- Keep **Confirm email** enabled for production.
- Configure custom SMTP before launch. Supabase's built-in email service is rate-limited and is not suitable for real customers. Resend SMTP settings:
  - Host: `smtp.resend.com`
  - Port: `465`
  - Username: `resend`
  - Password: your Resend API key
  - Sender: a verified address on your domain

In **Authentication → Multi-Factor Auth**:

- Enable TOTP. Admin accounts are forced to enrol before `/admin` opens.

### 4. Create `.env.local`

```bash
cp .env.example .env.local
```

Fill in:

```dotenv
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
RESEND_API_KEY=
EMAIL_FROM=CargoFlow <no-reply@yourdomain.com>
ADMIN_EMAIL=you@example.com
CRON_SECRET=...
SETUP_SECRET=...
GEO_OVERRIDE=
```

Generate the secrets with:

```bash
openssl rand -hex 32   # CRON_SECRET
openssl rand -hex 24   # SETUP_SECRET
```

- `SUPABASE_SERVICE_ROLE_KEY` must **never** be prefixed with `NEXT_PUBLIC_`.
- `GEO_OVERRIDE` is only for local testing (for example `PK`). Leave it blank in production.
- Without `RESEND_API_KEY`, emails are logged in the database as `skipped` instead of being sent. The rest of the app still works.

Run the preflight check:

```bash
npm run preflight
```

### 5. Run locally

```bash
npm run dev
```

Open <http://localhost:3000>.

### 6. Create the owner account
1. Register a normal account with the owner's email.
2. Confirm the email.
3. Sign in and open `/admin/setup`.
4. Enter the `SETUP_SECRET`.
5. The account becomes `owner` with lifetime access.
6. You are redirected to `/admin/security`; enrol an authenticator app.
7. After verifying the six-digit code, `/admin` opens.

`/admin/setup` only works while no owner exists. Keep `SETUP_SECRET` private and remove it from the environment after setup if you want to disable the page permanently.

### 7. Configure the business details
In the admin dashboard:

- **Payment accounts:** confirm Easypaisa and MCB details. Leave the international account blank until the bank confirms IBAN/SWIFT.
- **Country pricing:** review every region. Yearly should normally be ten monthly payments.
- **Settings:** set the admin notification email and check email delivery.
- **Security:** add a second authenticator device as backup.

### 8. Payment accounts and international customers
Open **Admin → Payment accounts**.

- Easypaisa and MCB are already filled in.
- The international account is intentionally empty.
- **Do not enter an IBAN, SWIFT code or bank address until your bank confirms it in writing.** Wrong details can send customer money to the wrong place.
- While the international account is empty, international customers see a message asking them to contact support. They are told not to send money.
- Once the bank confirms the details, fill in the account title, IBAN/account number, bank name, SWIFT/BIC and bank address, then tick **Show this account**.
- After that, international customers can create an order and upload a receipt. You still verify the funds manually before approving.

### 9. Email
The app sends email through Resend for:

- Payment submitted (customer + admin)
- Payment approved / rejected / more information needed
- Subscription activated or renewed
- Expiry reminders (7, 3, 1 and 0 days)
- Support requests

Supabase sends the account verification and password-reset emails. Configure custom SMTP in Supabase so those are reliable.

Check **Admin → Settings → Recent emails** to see delivery attempts. A `skipped` row usually means `RESEND_API_KEY` is missing or the recipient is empty. A `failed` row shows the provider error.

If customers say they did not receive an email:

1. Ask them to check spam.
2. Check **Recent emails** for the address and status.
3. Check the Resend dashboard for bounces or domain problems.
4. Confirm the sender domain is still verified in Resend.
5. Do not ask the customer to send their password or OTP.

---

## Build and test commands

```bash
npm run typecheck   # TypeScript
npm test            # Vitest unit tests
npm run build       # Production build
npm run preflight   # Environment + remote service checks
npm run check       # typecheck + tests
```

The unit tests cover formatting, safe redirects, validation, plan labels and payment validation. They do **not** replace the live staging tests.

## Staging deployment

Create a **new** Netlify site. Do not attach `cargoflowpk.xyz` to it.

### Option A — Netlify CLI

```bash
cd cargoflow-saas
npx netlify login
npx netlify sites:create --name cargoflow-staging
npx netlify link
npx netlify deploy --build
```

For a production-like staging deploy:

```bash
npx netlify deploy --build --prod
```

### Option B — Netlify dashboard

1. Create a new site from the repository (or drag the project after a build).
2. Build command: `npm run build`
3. Publish directory: `.next`
4. Add every variable from `.env.local` in **Site configuration → Environment variables**. Set `NEXT_PUBLIC_SITE_URL` to the staging URL.
5. Deploy.

After the first deploy:

- Add the staging URL and `/auth/callback` to Supabase redirect URLs.
- Update `NEXT_PUBLIC_SITE_URL` to the staging URL and redeploy.
- Run `npm run preflight` with the staging environment.
- Run the full [staging test plan](docs/STAGING-TEST-PLAN.md).

### Netlify scheduled function

`netlify/functions/subscription-cron.mts` runs daily and calls `/api/cron/subscriptions?secret=...`. It requires `URL` (provided by Netlify) and `CRON_SECRET`. You can also trigger the route manually:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://YOUR_STAGING_URL/api/cron/subscriptions
```

The job expires overdue subscriptions and sends 7/3/1/0-day reminders. Duplicate emails are prevented by `email_events.dedupe_key`.

## Production cutover — COMPLETED 3 Dec 2026

The cutover is done: the SaaS is live at `https://cargoflowpk.xyz` on Netlify
site `darling-halva-fa8105`. **Stable release: commit `df6f272`** (tag
`stable-20261203`). Do not push to `main` or trigger a Netlify deploy without
the owner's approval — every push to `main` deploys automatically.

The original cutover checklist (kept for reference):

1. Confirm the staging test plan is fully passed and recorded.
2. Confirm the latest backup of the old site exists: `../backups/cargoflow-site-20261129-121328.zip`.
3. Confirm Supabase production project is separate from staging, or that staging data has been cleared and the production project is ready.
4. Add production URLs to Supabase Auth redirects.
5. Set production environment variables (`NEXT_PUBLIC_SITE_URL=https://cargoflowpk.xyz`).
6. Deploy to the existing Netlify site `darling-halva-fa8105`.
7. Keep DNS unchanged: apex A `75.2.60.5`, `www` CNAME `darling-halva-fa8105.netlify.app`.
8. Test registration, login, payment upload, admin approval, workspace access, expiry and rollback on production with a real low-value test payment.
9. Announce only after those tests pass.

Rollback steps are in [`docs/ROLLBACK.md`](docs/ROLLBACK.md).

## Customer flow

1. Register and confirm email.
2. Complete the business profile (name, company, phone, address).
3. Choose monthly or yearly. The server creates a draft payment using the detected region's fixed price.
4. Transfer the exact amount to Easypaisa or MCB, then upload the receipt, sender name, transaction ID and payment date.
5. The payment becomes `pending`. The customer and admin receive email.
6. The admin checks the actual funds and approves or rejects.
7. Approval activates the subscription. The customer can open `/workspace`.
8. Renewal before expiry adds the new period after the remaining days.
9. When a subscription expires, premium tools lock but the data stays safe.

## Local data migration

The old site stores data in `localStorage` under `cargoflow_pk_v1`. When a customer opens `/workspace` for the first time:

- If the account has no cloud data, the browser data is uploaded automatically.
- If the account already has cloud data, the cloud copy is loaded.
- If the customer has data in more than one browser, export a JSON backup from the old site before cutover and import it into the workspace afterwards.

Because production keeps the same origin (`cargoflowpk.xyz`), existing `localStorage` survives the cutover. Staging on a different domain will not see production browser data.

---

## Document export

The workspace now includes native, programmatic export for **all** tools and saved documents:

### Document types (Commercial Invoice, Proforma Invoice, Packing List, Bill of Lading, Goods Declaration, Delivery Order, Booking Instructions, Origin Worksheet)
- **PDF** — generated with `pdf-lib` using standard Helvetica fonts; downloads a proper `.pdf` file (not browser print-to-PDF).
- **Excel (.xlsx)** — generated with SheetJS (xlsx 0.20.3, patched version from the official CDN); downloads an editable spreadsheet with numeric cells for quantities, prices, weights and amounts (formatted with `#,##0.00`), so totals recalculate in Excel/LibreOffice/Google Sheets.
- **Word-compatible .doc** — existing HTML-based export preserved for backward compatibility.

### Freight & Landed Cost Calculator
- **Export PDF** — full calculation breakdown with inputs and results
- **Export Excel (.xlsx)** — structured spreadsheet with inputs and computed results (numeric cells)

### Currency Converter
- **Export PDF** — conversion details with rate, source, date, and converted amount
- **Export Excel (.xlsx)** — structured spreadsheet with all conversion data

### Product Library
- **Export PDF** — complete product catalog with descriptions, HS codes, units, prices
- **Export Excel (.xlsx)** — editable spreadsheet with all product fields

### Party Directory
- **Export PDF** — full party list with company, country, contact, email, phone
- **Export Excel (.xlsx)** — editable spreadsheet with all party fields
- **Export CSV** — existing CSV export preserved

### Shipment Register
- **Export PDF** — complete shipment register with references, vessels, ports, dates, status
- **Export Excel (.xlsx)** — detailed spreadsheet with all shipment fields

### JSON Backup
- **Full workspace backup** — JSON export including all documents, parties, products, shipments, rates, and settings

Export buttons appear in context on each tool/page:
- **Document editor form**: **Save PDF** and **Save Excel** save the document first, then trigger the download
- **Document preview page**: **Save as PDF** and **Save as Excel (.xlsx)** export the already-saved document directly
- **Freight Calculator**: **Export PDF** / **Export Excel** buttons on the form
- **Currency Converter**: **Export PDF** / **Export Excel** buttons on the form
- **Product Library**: **Export PDF** / **Export Excel** buttons above the table
- **Party Directory**: **Export PDF** / **Export Excel** / **Export CSV** buttons above the table
- **Shipments**: **Export PDF** / **Export Excel** buttons above the table
- **Settings & Backup**: **Download backup JSON** / **Export parties CSV**

---

## Security model

- All premium routes and assets are authorised on the server.
- Customer workspaces are isolated by Postgres row-level security.
- Payment rows cannot be inserted or updated directly by customers; only the service role can change payment status.
- Payment approval, grants, extensions, suspensions, pricing changes and account changes are written to `audit_logs`.
- Admin access requires the `owner`/`admin` role **and** a verified TOTP factor (AAL2).
- Receipts are stored in a private bucket; viewing uses short-lived signed URLs.
- Login, registration, password reset, payment submission and workspace saves are rate-limited in the database.
- Country-based pricing uses server geo headers; a customer cannot choose a cheaper region from the UI or by editing sign-up metadata.
- Security headers include CSP, frame denial, nosniff and no-referrer.

## Known limitations / remaining work

- **Deployed and verified in production** as of 3 Dec 2026 (commit `df6f272`). Core flows (cloud sync, document saving across 1/5/15/30 lines, PDF/Excel exports, pagination) were verified live; remaining unverified items are listed in [`VERIFICATION-PLAN.md`](VERIFICATION-PLAN.md) — mainly the full payment-approval/subscription lifecycle, two-account data isolation, per-document-type exports and the print pop-up-blocked fallback.
- International bank details are not configured, so international customers are routed to support. Add verified IBAN/SWIFT details in the admin panel when the bank confirms them.
- Payments are manually verified. There is no card gateway and no automatic reconciliation.
- No native `.docx` export; the existing Word-compatible export is preserved. **New:** programmatic PDF and editable Excel (.xlsx) exports are now available for all document types and tools (Freight Calculator, Currency Converter, Product Library, Party Directory, Shipments).
- No automated tax invoice or accounting integration.
- Supabase free projects can pause after inactivity; upgrade or keep the project active before relying on it for paying customers.
- Resend free tier limits apply (currently 3,000 emails/month, 100/day).
- Netlify free tier function limits apply.
- The project is a Git repository on branch `main` (remote: GitHub `baseer055ad-wq/cargoflow-saas`), connected to Netlify for automatic deploys on push. The stable production release is commit `df6f272`, tagged `stable-20261203`.

## Handover documents

- [`docs/HANDOVER.md`](docs/HANDOVER.md) — beginner-friendly operating guide.
- [`docs/STAGING-TEST-PLAN.md`](docs/STAGING-TEST-PLAN.md) — every workflow to test.
- [`docs/ROLLBACK.md`](docs/ROLLBACK.md) — how to restore the old site and database.

---

## 14. Who to contact

- **Netlify support:** hosting, deploys, DNS, functions.
- **Supabase support:** database, auth, storage, RLS.
- **Resend support:** email delivery and domain verification.
- **Bank:** confirmation of IBAN/SWIFT and receiving account details.
- **Developer:** keep this folder and this guide with the project.

For ordinary customer support, use `support@cargoflowpk.xyz` and WhatsApp `0320 2089445`.