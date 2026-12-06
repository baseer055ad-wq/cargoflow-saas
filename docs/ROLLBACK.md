# CargoFlow — rollback plan

Use this if a production deploy breaks the site, a security problem is found, or
the owner decides to return to the old static site.

**Rule:** preserve data first. Do not delete the Supabase project, database rows
or receipt files during a rollback. The old static site does not use them, but
they may be needed to restore service or export customer records later.

---

## 1. Decide which rollback you need

| Situation | Action |
| --- | --- |
| The latest Netlify deploy is broken | Publish the previous Netlify deploy (section 2). |
| The new SaaS is not ready and the old site must return | Restore the old static site (section 3). |
| A database migration or bad data change broke the app | Restore the database backup (section 4). |
| A secret or admin account is compromised | Rotate secrets and suspend accounts (section 5). |
| DNS or the domain is wrong | Fix DNS (section 6). |

---

## 2. Fastest rollback: previous Netlify deploy

This keeps the same site and domain and usually takes under a minute.

> **Current stable release (3 Dec 2026):** commit **`5e31adf`** (parent: `df6f272`).
> **Previous stable (rollback):** `df6f272` (tag `stable-20261203`).
> **Pre-fix workspace code:** `b6e5ba2`. If `5e31adf` misbehaves, republish the `df6f272` deploy,
> or check out the pre-fix workspace code with
> `git checkout app.js.backup-20261203-014207 -- src/workspace-app/assets/app.js`
> (the pristine pre-fix copy is kept locally and is not in Git).

1. Open <https://app.netlify.com/projects/darling-halva-fa8105/deploys>.
2. Find the last known-good deploy.
3. Open its menu → **Publish deploy**.
4. Confirm.
5. Open the site in a private window and test:
   - Home page loads.
   - Login works.
   - `/workspace` opens for an active customer.
   - `/admin` opens for the owner with 2FA.
6. Record the deploy ID and time in the incident notes.

Netlify keeps previous deploys, so this is the first thing to try.

---

## 3. Restore the old static site

The old site is a static HTML/CSS/JS app. It does not need a build step.

### Source locations

- Working copy: `/Users/baseerisrar/Documents/Default Project/cargoflow-site`
- Backup zip:
  `/Users/baseerisrar/Documents/Default Project/backups/cargoflow-site-20261129-121328.zip`

### Option A — deploy the old folder with Netlify CLI

```bash
cd "/Users/baseerisrar/Documents/Default Project/cargoflow-site"
npx netlify link          # choose the existing darling-halva-fa8105 site
npx netlify deploy --dir=. --prod
```

If the site asks for a publish directory, the old static site's publish directory
is the folder that contains the **root** `index.html` (the `cargoflow-site`
folder). The `app/` subfolder is the workspace page linked from that landing
page. Check the existing deploy settings before changing them.

### Option B — drag and drop

1. Unzip the backup to a temporary folder.
2. Open the Netlify project → **Deploys**.
3. Drag the folder containing `index.html` into the deploy area.
4. Publish it to production.

### Option C — restore from the backup zip

```bash
cd "/Users/baseerisrar/Documents/Default Project"
mkdir -p restore-old-site
unzip backups/cargoflow-site-20261129-121328.zip -d restore-old-site
# inspect the folder, then deploy the directory containing index.html
```

### After restoring the old site

- [ ] `https://cargoflowpk.xyz` loads the old app.
- [ ] `https://www.cargoflowpk.xyz` redirects to the apex.
- [ ] HTTP redirects to HTTPS.
- [ ] The old app's access code/lock screen works as it did before.
- [ ] No new SaaS links are advertised.
- [ ] Customers are told how to export their cloud data if they created any
      (the data remains in Supabase).

> The old site has no accounts, no cloud sync and no subscription checks. It is a
> temporary fallback, not a secure replacement for the SaaS.

---

## 4. Database rollback

Only do this if a migration or data change broke the app. Restoring a database
can lose payments or subscriptions created after the backup. Export first.

### Before restoring

1. Put the site into maintenance mode or publish the old static site so no new
   payments are submitted.
2. Export the current database:

   ```bash
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db dump --data-only -f before-rollback-$(date +%F-%H%M).sql
   ```

3. Export the `receipts` storage bucket if possible (Supabase dashboard →
   Storage → download, or use the CLI).
4. Note the latest approved payments and active subscriptions so you can
   re-enter them if the restore is older.

### Restore

Use **Supabase → Database → Backups** and restore the chosen backup, or apply the
SQL dump to a scratch project first and verify it.

After restoring:

- [ ] Run `select count(*)` on `profiles`, `payments`, `subscriptions`,
      `workspaces` and compare with the notes.
- [ ] Confirm the `receipts` bucket exists and is private.
- [ ] Confirm RLS is enabled on every customer table.
- [ ] Confirm the `approve_payment`, `admin_grant_subscription`,
      `admin_extend_subscription`, `admin_set_subscription_status` and
      `expire_subscriptions` functions exist.
- [ ] Sign in as the owner and approve a test payment on staging first.
- [ ] Re-run the post-deploy smoke test before announcing recovery.

If you restore an older backup, manually reconcile payments that arrived after
the backup. Do not silently drop them.

---

## 5. Security incident rollback

If you suspect a leaked key, compromised admin account or fraudulent approvals:

1. **Suspend** the affected customer/admin account in the admin dashboard (or
   SQL, if the dashboard is unavailable).
2. Change the owner password.
3. Revoke the owner's authenticator factors in Supabase Auth and re-enrol.
4. Rotate:
   - `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API → reset)
   - `RESEND_API_KEY` (Resend dashboard)
   - `CRON_SECRET` and `SETUP_SECRET` (generate new values)
5. Update Netlify environment variables and redeploy.
6. Review:
   - `audit_logs`
   - Supabase Auth logs
   - Netlify function logs
   - Resend activity
   - Payment approvals and bank statements
7. If money was sent to a fraudulent account, contact the bank immediately.
8. Preserve logs and evidence. Do not delete rows.

---

## 6. DNS and domain

Current production DNS (Spaceship nameservers
`launch1.spaceship.net`, `launch2.spaceship.net`):

- Apex `A` → `75.2.60.5`
- `www` `CNAME` → `darling-halva-fa8105.netlify.app`

Do not change these during an application rollback. They already point at the
Netlify site. Only change DNS if the domain or Netlify site itself is being
replaced.

If DNS is wrong:

1. Sign in to Spaceship.
2. Open the domain's DNS settings.
3. Restore the records above.
4. Wait for propagation (usually minutes, up to 24 hours).
5. Confirm HTTPS is issued again.

The domain expires **28 November 2027**. Auto-renew is currently **off**. Turn it
on or set a calendar reminder well before expiry.

---

## 7. Communication template

Send this to affected customers if the service is unavailable for more than a
short time:

> Assalam o Alaikum,
>
> CargoFlow is temporarily unavailable while we complete urgent maintenance. Your
> saved records are safe. We will email you as soon as access is restored. Please
> do not send any new payment until we confirm the service is back.
>
> If you need urgent help, reply to this email or message 0320 2089445.
>
> — CargoFlow

Do not promise a recovery time you cannot meet. Do not ask customers for
passwords, OTPs, card numbers or bank passwords.

---

## 8. Post-rollback checklist

- [ ] The public site loads over HTTPS.
- [ ] The owner can sign in and open `/admin` with 2FA (if the SaaS is restored).
- [ ] A test customer can sign in and open `/workspace`.
- [ ] A test payment can be submitted and approved on staging.
- [ ] Email delivery is working or clearly logged as skipped.
- [ ] The daily expiry job is running.
- [ ] No duplicate charges or duplicate subscriptions exist.
- [ ] Affected customers have been told what happened.
- [ ] The incident, cause, actions and time are written down.
- [ ] A follow-up fix is scheduled and tested on staging before the next
      production deploy.

---

## 9. Emergency contacts

- **Netlify:** <https://www.netlify.com/support/>
- **Supabase:** <https://supabase.com/dashboard> → Support
- **Resend:** <https://resend.com/support>
- **Bank:** call the number on the back of the MCB card or the Easypaisa app
- **Domain registrar:** Spaceship account
- **Developer:** keep this folder and the backup zip accessible
