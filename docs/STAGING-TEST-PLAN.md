# CargoFlow SaaS — staging test plan

Run every section on a **separate staging deployment** with a **separate
Supabase project** (or a staging project with no real customer data). Do not use
a real customer's money or personal documents.

Record the result of each item. A section is not complete until every item is
either **PASS** or has a written explanation.

> Production must stay on the old static site until this plan is fully passed and
> the owner approves the cutover.

---

## 0. Preconditions

- [ ] Staging URL loads over HTTPS.
- [ ] `NEXT_PUBLIC_SITE_URL` matches the staging URL.
- [ ] `npm run preflight` reports no blocking problems.
- [ ] Migrations `0001_init.sql` and `0002_security_hardening.sql` have run.
- [ ] Supabase Auth redirect URLs include the staging URL and `/auth/callback`.
- [ ] Resend domain is verified, or the test accepts `skipped` email rows.
- [ ] `GEO_OVERRIDE` is blank in staging unless a test explicitly needs it.
- [ ] A test owner account exists with 2FA enrolled.
- [ ] A test customer account exists.
- [ ] You can access Supabase SQL Editor and Netlify function logs.

Use these test identities:

| Role | Email | Purpose |
| --- | --- | --- |
| Owner | owner+staging@… | Admin, MFA, approvals |
| Customer A | customer-a+staging@… | Main payment/workspace flow |
| Customer B | customer-b+staging@… | RLS isolation tests |
| Suspended | suspended+staging@… | Suspension tests |

---

## 1. Public site and regional pricing

Use a normal private window for each check.

- [ ] Home page loads without errors.
- [ ] The hero shows a monthly price in the detected currency.
- [ ] Only one region's prices are shown; there is **no country selector**.
- [ ] Yearly card displays **GET 2 MONTHS FREE**.
- [ ] Yearly price equals 10 × monthly for the displayed region.
- [ ] For Pakistan: PKR 3,000 / 30,000.
- [ ] For UAE: AED 299 / 2,990.
- [ ] For Saudi Arabia: SAR 299 / 2,990.
- [ ] For US/rest of world: USD 79 / 790.
- [ ] For UK: GBP 59 / 590.
- [ ] For Eurozone: EUR 69 / 690.
- [ ] For China: CNY 399 / 3,990.
- [ ] If geo detection is unavailable, the site falls back to USD 79 / 790
      (not a blank page or a free plan).
- [ ] The payment section shows Easypaisa and MCB only for Pakistan.
- [ ] For non-Pakistan, the payment section says international details are not
      published and offers support/assistance (while the international account
      is blank).
- [ ] Legal links work: About, Privacy, Terms, Refunds, Payment instructions.
- [ ] Header shows Sign in / Create account when signed out.
- [ ] Header shows the account/dashboard link when signed in.
- [ ] Page works on a narrow mobile viewport.

To test another region temporarily, set `GEO_OVERRIDE=AE` (or `US`, `GB`, `DE`,
`CN`) in the staging environment, redeploy, and repeat. Remove the override
afterwards and confirm the blank value.

---

## 2. Registration and email verification

- [ ] `/register` rejects an invalid email, short password and mismatched
      passwords with clear messages.
- [ ] A valid registration creates the account.
- [ ] The verification email arrives (or is visible in Supabase Auth logs).
- [ ] The verification link opens `/auth/callback` and then the correct page.
- [ ] An unverified account cannot sign in to premium pages.
- [ ] The verification email can be resent from `/verify-email`.
- [ ] Registering the same email again does not reveal whether it exists.
- [ ] The new profile has the server-detected country (check Supabase
      `profiles.country_code`), not a value supplied by the browser.
- [ ] The registration rate limit blocks more than 5 attempts per hour from the
      same IP (test with a temporary limit or repeated requests).

---

## 3. Login, logout and password reset

- [ ] Correct email/password signs in.
- [ ] Wrong password shows a generic error (does not reveal whether the email
      exists).
- [ ] `/login?next=/account/payments` returns to that page after sign-in.
- [ ] `next=https://evil.example` is rejected and falls back to `/account`.
- [ ] Sign out clears the session.
- [ ] `/forgot-password` sends a reset email.
- [ ] The reset link opens `/reset-password`.
- [ ] A new password works and the old password no longer works.
- [ ] A password-change email is logged/sent.
- [ ] Other sessions are signed out after the password change.
- [ ] More than 10 failed logins in 15 minutes are rate-limited.

---

## 4. Onboarding and billing country

- [ ] A new customer is sent to `/onboarding`.
- [ ] The page shows the server-detected region and price.
- [ ] Full name, company, phone and address are required/validated.
- [ ] Saving redirects to `/subscribe`.
- [ ] The profile in Supabase now has the detected country.
- [ ] A customer **cannot** change `country_code`, `billing_country_verified`,
      `role` or `suspended` through the public Supabase API. Try a direct REST
      update with the customer's access token; it must fail.
- [ ] An admin can verify/override the billing country on the customer page.
- [ ] After verification, the customer's future prices use the verified
      country.
- [ ] An unverified profile country does **not** change the price shown by the
      server (test by changing it in SQL and reloading; the detected country
      should still win).

---

## 5. Order creation and checkout

For a Pakistan test customer:

- [ ] `/subscribe` shows PKR 3,000 / 30,000.
- [ ] Choosing monthly creates a `draft` payment with PKR 3,000, `easypaisa`
      and country `PK`.
- [ ] Choosing yearly creates a `draft` payment with PKR 30,000.
- [ ] The checkout page shows the order ID, plan, amount, region and date.
- [ ] The Easypaisa and MCB account details are correct:
  - Easypaisa `03202089445`, Baseer Israr
  - MCB `1720036501005250`, Baseer Israr
- [ ] The copy buttons copy the account numbers.
- [ ] Creating a second order while one is draft/pending redirects to the
      existing order instead of creating a duplicate.
- [ ] The amount is never taken from a hidden form field or local storage.
      Change the form value in the browser; the server amount must stay correct.
- [ ] A direct request to create a payment for a different amount/country is
      ignored or rejected.

For a non-Pakistan test customer while international details are blank:

- [ ] `/subscribe` shows the correct local currency.
- [ ] The buttons lead to `/support?topic=international-payment`, not a fake
      bank account.
- [ ] The checkout page (if a draft exists) shows the assistance message and no
      PaymentForm.

If you temporarily configure a test international account:

- [ ] The international account details appear only after they are saved and
      marked active.
- [ ] Choosing a plan creates an `international` payment.
- [ ] The checkout page shows the account title, IBAN/account number, bank,
      SWIFT and bank address exactly as configured.
- [ ] Removing the IBAN/account number hides the details and restores the
      assistance message.

---

## 6. Payment submission

- [ ] Submitting with no receipt is rejected.
- [ ] A file larger than 5 MB is rejected.
- [ ] A `.exe`, `.svg`, `.html` or renamed file is rejected.
- [ ] A JPG, PNG or PDF receipt is accepted.
- [ ] Sender name, transaction ID and payment date are required.
- [ ] A future payment date is rejected.
- [ ] A transaction ID shorter than 3 characters is rejected.
- [ ] A valid submission changes the payment to `pending`.
- [ ] The receipt is stored in the private `receipts` bucket.
- [ ] The receipt is **not** publicly accessible without a signed URL.
- [ ] The customer sees “Payment awaiting verification”.
- [ ] The customer receives a submission email.
- [ ] The admin notification email is sent/logged.
- [ ] Submitting the same transaction ID again is rejected with a duplicate
      message.
- [ ] A rejected/info-requested payment can be edited and re-uploaded.
- [ ] An approved payment can no longer be edited.
- [ ] More than 12 submissions per hour are rate-limited.
- [ ] A customer cannot submit a receipt for another customer's payment ID
      (returns 404/403).

---

## 7. Admin payment review

Sign in as the owner with 2FA.

- [ ] `/admin` shows pending payments and revenue.
- [ ] `/admin/payments` lists the test payment.
- [ ] Opening the payment shows the customer, plan, amount, receipt link,
      transaction ID and date.
- [ ] The receipt opens through a short-lived signed link.
- [ ] **Request information** saves a note, sets `info_requested`, emails the
      customer, and allows re-upload.
- [ ] **Reject** saves a note, sets `rejected`, emails the customer, and does
      **not** create a subscription.
- [ ] **Approve** calls `approve_payment`, sets `approved`, creates an active
      subscription and emails the customer.
- [ ] Approving the same payment twice is impossible.
- [ ] Approving a payment without a receipt/transaction ID is impossible (test
      by clearing those fields in SQL first).
- [ ] Every action appears in `/admin/audit` with the owner as actor.
- [ ] A non-admin customer cannot open `/admin/payments` or call the admin
      actions.

---

## 8. Subscription activation, renewal and expiry

- [ ] After approval, `/account` shows the active plan and expiry.
- [ ] `/workspace` opens for the active customer.
- [ ] Renewing before expiry creates a new payment; approval adds the new period
      **after** the existing expiry (remaining days are not lost).
- [ ] Renewing after expiry starts a new period from the approval date.
- [ ] Monthly adds one month; yearly adds one year.
- [ ] **Grant access** creates a complimentary subscription and emails the
      customer.
- [ ] **Extend** adds the requested days to the latest active/suspended plan.
- [ ] **Suspend** blocks `/workspace` and `/api/workspace`.
- [ ] **Reactivate** restores access.
- [ ] **Revoke** blocks access without deleting the account or data.
- [ ] A suspended customer sees a clear account message, not a blank page.
- [ ] An expired customer is redirected to `/subscribe?expired=1` and cannot
      load the workspace.
- [ ] The owner/admin account always has workspace access without a paid plan.

### Expiry job

Use SQL on staging to create a subscription expiring in 7, 3, 1 and 0 days.

- [ ] Call `/api/cron/subscriptions` with the correct `CRON_SECRET`.
- [ ] Without the secret, the route returns 401.
- [ ] With a wrong secret, the route returns 401.
- [ ] Overdue subscriptions become `expired`.
- [ ] 7/3/1/0-day reminders are sent/logged.
- [ ] Running the job again does not send duplicate reminders
      (`email_events.dedupe_key`).
- [ ] The Netlify scheduled function runs daily (check function logs after a
      scheduled run, or trigger it manually from the Netlify UI).
- [ ] The expired customer receives the expiry email and is locked out.

---

## 9. Workspace access and cloud sync

- [ ] Signed out: `/workspace` redirects to `/login?next=/workspace`.
- [ ] Signed in but unpaid: `/workspace` redirects to `/subscribe?expired=1`.
- [ ] Signed in and paid: `/workspace` loads the CargoFlow app.
- [ ] There is **no** access-code gate and **no** Lock button.
- [ ] The sidebar says private cloud workspace, not “data stays in this
      browser”.
- [ ] The account link goes to `/account`.
- [ ] Create a shipment, party, product and document.
- [ ] Wait for “Cloud saved ✓”, reload, and confirm the records remain.
- [ ] Open a private window, sign in as the same customer, and confirm the same
      records load.
- [ ] Open as Customer B and confirm they see their own empty workspace, not
      Customer A's data.
- [ ] Export a JSON backup; import it back; confirm the data is restored.
- [ ] Clear workspace data; confirm the cloud copy is cleared and does not
      return after reload.
- [ ] Disconnect the network, make a change, reconnect, and confirm it syncs.
- [ ] Close the tab immediately after a change; reopen and confirm the beacon
      saved the final state (or that the previous debounce save did).
- [ ] Try `/workspace/assets/app.js` while unpaid: returns 402/403, not the
      JavaScript file.
- [ ] Try `/api/workspace` while unpaid: returns 402.
- [ ] Try to save a 3 MB payload: returns 413.
- [ ] Try to save more than 60 top-level keys: returns 400.
- [ ] Try to save invalid JSON: returns 400.
- [ ] Try to load another user's workspace through the API: impossible; the
      server uses the session user ID, not a client-supplied ID.

### Local data migration

- [ ] In a browser with old CargoFlow data (`localStorage.cargoflow_pk_v1`),
      sign in to a paid account with an empty cloud workspace.
- [ ] The old data uploads automatically and appears in the workspace.
- [ ] The cloud status changes to “Cloud workspace loaded ✓” or “Cloud saved ✓”.
- [ ] If the account already has cloud data, the cloud copy wins and the local
      copy is not merged over it.
- [ ] Export a backup before testing this on any real data.

---

## 10. Admin roles, MFA and owner setup

- [ ] A customer visiting `/admin` is redirected away.
- [ ] An admin without a verified TOTP factor is sent to
      `/admin/security?enroll=1`.
- [ ] An admin with a factor but an AAL1 session is sent to `/admin/mfa`.
- [ ] A wrong six-digit code is rejected.
- [ ] A correct code opens `/admin`.
- [ ] The security page shows the current AAL level and verified factors.
- [ ] Adding a second authenticator works.
- [ ] Enabling 2FA logs an audit event and sends a security email.
- [ ] `/admin/setup` refuses to create a second owner.
- [ ] A wrong `SETUP_SECRET` is rejected.
- [ ] A missing `SETUP_SECRET` fails closed.
- [ ] After the owner exists, `/admin/setup` does not grant owner to another
      account.
- [ ] A suspended admin cannot use the dashboard.
- [ ] The owner role bypasses subscription checks but still requires 2FA.

---

## 11. Database and API security (negative tests)

Use the Supabase REST API with Customer A's access token (from the browser
session) and the anon key. These must all fail or return no rows.

- [ ] `PATCH /rest/v1/profiles?id=eq.<A>` with `{"role":"owner"}` → error.
- [ ] Same with `{"suspended":false}` → error.
- [ ] Same with `{"billing_country_verified":true}` → error.
- [ ] Same with `{"country_code":"PK"}` → error.
- [ ] `PATCH /rest/v1/subscriptions?id=eq.<A>` with `{"status":"active"}` →
      no rows updated.
- [ ] `POST /rest/v1/payments` with a fake approved payment → error/no insert.
- [ ] `PATCH /rest/v1/payments?id=eq.<A>` with `{"status":"approved"}` → no rows.
- [ ] `GET /rest/v1/workspaces?user_id=eq.<B>` → no rows.
- [ ] `GET /rest/v1/payments?user_id=eq.<B>` → no rows.
- [ ] `GET /rest/v1/subscriptions?user_id=eq.<B>` → no rows.
- [ ] `GET /rest/v1/audit_logs` → no rows.
- [ ] `GET /rest/v1/email_events` → no rows.
- [ ] `GET /rest/v1/app_settings` → no rows.
- [ ] `POST /rest/v1/rpc/approve_payment` with A's token → permission denied.
- [ ] `POST /rest/v1/rpc/admin_grant_subscription` with A's token → permission
      denied.
- [ ] `POST /rest/v1/rpc/expire_subscriptions` with A's token → permission
      denied.
- [ ] A customer cannot read another customer's receipt object from Storage.
- [ ] A signed receipt URL expires and stops working.
- [ ] An admin API action called by a customer returns a redirect/error, not a
      success.
- [ ] A forged `x-nf-geo`/country header does not change the price unless the
      platform sets it (do not trust client-supplied headers in production).
- [ ] A forged `next` parameter cannot redirect off-site.
- [ ] A forged payment amount in the browser does not change the server amount.
- [ ] A forged `userId` in an admin form is rejected unless the caller is an
      admin (test with a customer session).

---

## 12. Email notifications

For each row, confirm the email is sent or logged, the recipient is correct and
the link works.

- [ ] Registration verification (Supabase SMTP).
- [ ] Password reset (Supabase SMTP).
- [ ] Password changed (Resend).
- [ ] 2FA enabled (Resend).
- [ ] Payment submitted — customer.
- [ ] Payment submitted — admin notification.
- [ ] Payment approved — customer.
- [ ] Payment rejected — customer.
- [ ] More information requested — customer.
- [ ] Subscription activated — customer.
- [ ] Subscription renewed — customer.
- [ ] Expiry reminder 7 days.
- [ ] Expiry reminder 3 days.
- [ ] Expiry reminder 1 day.
- [ ] Expiry reminder 0 days.
- [ ] Subscription expired.
- [ ] Support request — customer acknowledgement.
- [ ] Support request — admin notification.
- [ ] Emails are not sent twice for the same event.
- [ ] A missing `RESEND_API_KEY` is logged as `skipped`, not a crash.

---

## 13. Support and legal

- [ ] `/support` submits a request.
- [ ] The customer receives an acknowledgement.
- [ ] The admin receives a notification.
- [ ] The request appears in the database with the correct email.
- [ ] A signed-in customer sees their own support history at
      `/account/support`.
- [ ] A customer cannot read another customer's support requests.
- [ ] `/legal/about`, `/legal/privacy`, `/legal/terms`,
      `/legal/refund-policy` and `/legal/payment-instructions` load.
- [ ] Payment instructions show the correct Easypaisa/MCB details and the
      international assistance warning.
- [ ] The footer links to all legal pages.

---

## 14. Mobile and accessibility

Test on a real phone or a narrow viewport.

- [ ] Register, verify, login and reset password on mobile.
- [ ] Pricing cards stack and remain readable.
- [ ] Checkout is usable; the receipt can be selected from the photo library or
      camera.
- [ ] The workspace sidebar opens/closes.
- [ ] Documents and tables are usable.
- [ ] Admin payment review is usable on mobile.
- [ ] Keyboard navigation reaches the main forms.
- [ ] Error messages are visible and announced (`role="alert"` or equivalent).
- [ ] Colour contrast is acceptable for body text and buttons.
- [ ] No horizontal scrolling on the main pages.

---

## 15. Rollback rehearsal

Before production cutover, practise the rollback on staging:

- [ ] Publish the previous Netlify deploy and confirm the site returns to it.
- [ ] Restore a database backup into a scratch Supabase project and confirm the
      tables and rows are present.
- [ ] Confirm the old static backup zip opens and contains the old site.
- [ ] Record the time taken for each step in `docs/ROLLBACK.md`.

---

## 16. Sign-off

| Section | Tester | Date | Result | Notes |
| --- | --- | --- | --- | --- |
| 1. Public pricing | | | | |
| 2. Registration | | | | |
| 3. Login/reset | | | | |
| 4. Onboarding | | | | |
| 5. Orders | | | | |
| 6. Payment submission | | | | |
| 7. Admin review | | | | |
| 8. Subscription lifecycle | | | | |
| 9. Workspace/cloud | | | | |
| 10. MFA/owner | | | | |
| 11. Security | | | | |
| 12. Email | | | | |
| 13. Support/legal | | | | |
| 14. Mobile | | | | |
| 15. Rollback | | | | |

**Owner approval to cut over:** ____________________  Date: ____________

**Production deploy performed by:** ____________________  Date: ____________

**Post-deploy smoke test passed:** ____________________  Date: ____________
