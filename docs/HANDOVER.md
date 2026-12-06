# CargoFlow SaaS — owner handover

This guide is written for the site owner, not for a developer. It explains what
to click, what to check, and what to do when something goes wrong.

> **Live in production** at `https://cargoflowpk.xyz` since 3 Dec 2026 — stable
> release commit **`5e31adf`** (parent: `df6f272`, tag `stable-20261203`). Pushing to `main` deploys
> automatically, so do not push without the owner's approval. The old static
> site is retired; its backup is kept in `../backups/`.
>
> **Previous stable (rollback):** `df6f272` (tag `stable-20261203`).
>
> **Latest fixes (commit 5e31adf):**
> - Authenticated PKR customers now see Easypaisa/MCB payment details on `/subscribe` and `/checkout/payment` (previously hidden due to RLS).
> - DELETE API for parties/products returns 404 for unauthorized/non-existent records instead of false-positive 200 OK.
> - Cross-account isolation verified for parties/products via authenticated JWTs.

---

## 1. The three services you own

| Service | What it does | Login |
| --- | --- | --- |
| **Netlify** | Hosts the website | <https://app.netlify.com> |
| **Supabase** | Stores accounts, payments, subscriptions and customer data | <https://supabase.com/dashboard> |
| **Resend** | Sends transactional email | <https://resend.com> |

Keep the owner email, Supabase project owner account and Netlify account secure.
Use a password manager. Do not share the `SUPABASE_SERVICE_ROLE_KEY` with anyone.

---

## 2. First-time setup checklist

- [ ] Create the Supabase project.
- [ ] Run `supabase/migrations/0001_init.sql`, then
      `supabase/migrations/0002_security_hardening.sql`.
- [ ] Configure Supabase Auth URLs and custom SMTP (see `README.md`).
- [ ] Create the Netlify staging site and add all environment variables.
- [ ] Deploy staging.
- [ ] Register the owner account and confirm the email.
- [ ] Open `/admin/setup` and enter `SETUP_SECRET`.
- [ ] Enrol an authenticator app and save the manual key somewhere safe.
- [ ] Add a second authenticator device as backup.
- [ ] Check **Payment accounts**: Easypaisa and MCB details must be correct.
- [ ] Check **Country pricing** for every region.
- [ ] Set the admin notification email in **Settings**.
- [ ] Send a test registration and a test payment.
- [ ] Complete every item in `docs/STAGING-TEST-PLAN.md`.
- [ ] Only then plan the production cutover.

---

## 3. Signing in to the admin dashboard

1. Go to `/login`.
2. Enter the owner email and password.
3. Open `/admin`.
4. If asked, enter the six-digit code from your authenticator app.
5. If you have not enrolled yet, the site sends you to `/admin/security` first.

**If you lose your phone:** use the backup authenticator device. If you lose
both, you must recover the Supabase account first; there is no “skip 2FA”
button by design. Keep the manual setup key in a safe place.

---

## 4. Reviewing a payment

A customer pays manually, then uploads a receipt. You must verify the money
actually arrived before approving.

1. Open **Admin → Payments**. Pending payments are highlighted.
2. Open the payment.
3. Check:
   - Plan and amount match the customer's region.
   - The receiving account is yours (Easypaisa or MCB).
   - The sender name and transaction ID match the receipt.
   - The payment date is recent.
   - The transaction ID has not been used before.
   - The receipt is readable and not edited.
4. Open your Easypaisa app or MCB statement and confirm the exact amount arrived.
5. Choose one:
   - **Approve** — activates or extends the subscription and emails the customer.
   - **Reject** — records the reason and emails the customer.
   - **Request information** — asks the customer to correct or re-upload.
6. Add a short internal note so the audit log explains the decision.

**Never approve based only on a screenshot.** A screenshot can be edited. The
money in your account is the proof.

### Duplicate or suspicious payments

- The database blocks the same transaction ID from being used twice.
- If a customer sends the wrong amount, request information or reject with a
  clear explanation. Do not partially activate a plan.
- If someone sends money from a stolen account, contact your bank immediately
  and do not activate the subscription.
- Record everything in the admin note. The audit log records who did what.

---

## 5. Activating, extending or stopping access

Open **Admin → Customers**, search for the customer, then open their page.

- **Grant access** — gives complimentary access. Use it for staff, replacements
  or a goodwill period. It creates a real subscription record.
- **Extend subscription** — adds days to the latest active or suspended plan.
- **Change status** — suspend, revoke, expire or reactivate the subscription.
- **Suspend account** — blocks sign-in to the workspace as well. Use it for
  fraud or abuse.
- **Verify billing country** — only use this after seeing a passport, trade
  licence, utility bill or other reliable evidence. A verified country
  overrides automatic detection for future pricing.

Every action is written to **Admin → Audit log**.

---

## 6. Pricing changes

Open **Admin → Country pricing**.

- Each country has a monthly and yearly amount.
- Yearly should normally be **10 × monthly**, which gives the customer
  “2 months free”.
- Changes apply to new orders immediately. Existing subscriptions keep the
  amount they paid.
- Do not change a currency without checking that the payment account can receive
  it.
- The public page detects the visitor's country on the server. There is no
  country selector, so customers cannot choose a cheaper region.
- If a customer's detected country is wrong, verify their billing country on
  their customer page after checking evidence.

---

## 7. Payment accounts and international customers

Open **Admin → Payment accounts**.

- Easypaisa and MCB are already filled in.
- The international account is intentionally empty.
- **Do not enter an IBAN, SWIFT code or bank address until your bank confirms it
  in writing.** Wrong details can send customer money to the wrong place.
- While the international account is empty, international customers see a
  message asking them to contact support. They are told not to send money.
- Once the bank confirms the details, fill in the account title, IBAN/account
  number, bank name, SWIFT/BIC and bank address, then tick **Show this account**.
- After that, international customers can create an order and upload a receipt.
  You still verify the funds manually before approving.

---

## 8. Email

The app sends email through Resend for:

- Payment submitted (customer + admin)
- Payment approved / rejected / more information needed
- Subscription activated or renewed
- Expiry reminders (7, 3, 1 and 0 days)
- Password changed and 2FA enabled
- Support requests

Supabase sends the account verification and password-reset emails. Configure
custom SMTP in Supabase so those are reliable.

Check **Admin → Settings → Recent emails** to see delivery attempts. A `skipped`
row usually means `RESEND_API_KEY` is missing or the recipient is empty. A
`failed` row shows the provider error.

If customers say they did not receive an email:

1. Ask them to check spam.
2. Check **Recent emails** for the address and status.
3. Check the Resend dashboard for bounces or domain problems.
4. Confirm the sender domain is still verified in Resend.
5. Do not ask the customer to send their password or OTP.

---

## 9. Daily and weekly routine

**Daily**

- Check **Admin → Payments** for new pending payments.
- Verify the money in Easypaisa/MCB before approving.
- Check **Admin → Settings → Recent emails** if a customer reports a missing
  email.
- Check **Admin → Customers** for expiring subscriptions.

**Weekly**

- Review **Admin → Audit log** for unexpected admin actions.
- Confirm the daily expiry job is running (Netlify → Functions → logs).
- Export a database backup (see below).
- Check Resend and Netlify usage against free-tier limits.

**Monthly**

- Review pricing and payment account details.
- Review suspended/revoked accounts.
- Check that the domain and TLS certificate are still active.
- Test one real renewal end-to-end.

---

## 10. Backups

### Customer workspace data

Customers can download a JSON backup from the workspace settings. Encourage them
to do this before major changes.

### Database

Supabase free projects do not include long-term point-in-time recovery. Take a
manual backup regularly:

```bash
# Install the Supabase CLI first, then link the project:
supabase link --project-ref YOUR_PROJECT_REF

# Dump the database (requires the database password):
supabase db dump --data-only -f backup-$(date +%F).sql
```

Alternatively use **Supabase → Database → Backups** if your plan provides them.

### Old static site

The original site is backed up at:

```
/Users/baseerisrar/Documents/Default Project/backups/cargoflow-site-20261129-121328.zip
```

Keep a second copy outside this computer (encrypted drive or cloud storage).

---

## 11. Deploying an update

1. Make and test changes locally.
2. Run `npm run check` and `npm run build`.
3. Deploy to staging first.
4. Run the relevant parts of `docs/STAGING-TEST-PLAN.md`.
5. Only then deploy to production.
6. Netlify keeps previous deploys. If something breaks, use **Deploys → the
   previous deploy → Publish deploy** to roll back immediately.

Do not edit production files directly in the Netlify UI. Keep the source in this
folder and redeploy.

---

## 12. If something goes wrong

### The site is down

1. Check Netlify status and the latest deploy log.
2. If the latest deploy is broken, publish the previous deploy.
3. Check Supabase status.
4. If the old static site must be restored, follow `docs/ROLLBACK.md`.

### Customers cannot sign in

1. Confirm Supabase Auth is running.
2. Check the Supabase Auth logs for the email.
3. Confirm the email is verified.
4. Use **Forgot password** to send a reset link.
5. If the account is suspended, reactivate it on the customer page.

### Payments are not appearing

1. Check the customer's order status.
2. Check the receipt upload error in the browser.
3. Check Supabase Storage → `receipts` for the file.
4. Check the app logs in Netlify for `/api/payments/.../receipt`.
5. Ask the customer for the transaction ID and payment date.

### Emails are not sending

1. Check `RESEND_API_KEY` and `EMAIL_FROM` in Netlify environment variables.
2. Check the Resend domain verification.
3. Check **Admin → Settings → Recent emails**.
4. Remember that missing email does not block a payment approval; the dashboard
   still works.

### A subscription expired too early

1. Open the customer page and check the subscription dates.
2. Check the server clock/timezone; all database times are UTC.
3. Extend the subscription if the customer is entitled.
4. Record the reason in the note.

### You suspect a security problem

1. Suspend the affected customer account.
2. Change the owner password and rotate the authenticator if needed.
3. Rotate `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `CRON_SECRET` and
   `SETUP_SECRET` in Netlify/Supabase, then redeploy.
4. Review **Admin → Audit log**.
5. Check Supabase Auth logs and Netlify function logs.
6. Do not delete evidence.

---

## 13. What not to do

- Do not publish unverified international bank details.
- Do not approve a payment from a screenshot alone.
- Do not share the service role key, `SETUP_SECRET` or `CRON_SECRET`.
- Do not disable 2FA on the owner account.
- Do not give customers the `owner` or `admin` role.
- Do not use the old client-side access code as security. The new workspace is
  protected by the server, accounts and subscriptions.
- Do not claim the SaaS is live before the staging tests pass.

---

## 14. Who to contact

- **Netlify support:** hosting, deploys, DNS, functions.
- **Supabase support:** database, auth, storage, RLS.
- **Resend support:** email delivery and domain verification.
- **Bank:** confirmation of IBAN/SWIFT and receiving account details.
- **Developer:** keep the source folder and this guide with the project.

For ordinary customer support, use `support@cargoflowpk.xyz` and WhatsApp
`0320 2089445`.
