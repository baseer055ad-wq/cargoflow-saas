# STAGING DATABASE SETUP GUIDE

## What You Need to Do

Since Docker is unavailable, you need to create a separate Supabase staging project manually.

## Step 1: Create Supabase Staging Project

1. Go to [https://supabase.com](https://supabase.com) and sign in
2. Click **"New Project"**
3. Enter:
   - **Name**: `cargoflow-staging`
   - **Database password**: (create a strong password, save it)
   - **Region**: Choose closest to your production (e.g., `ap-southeast-1` Singapore or `ap-south-1` Mumbai)
4. Click **"Create new project"**
5. Wait ~2 minutes for the project to be ready

## Step 2: Run Database Migrations

1. In your new staging project, go to **SQL Editor** (left sidebar)
2. Click **"New query"**
3. Open these files from your local `supabase/migrations/` folder and paste their contents into the SQL Editor, running each in order:

### Migration 1: `0001_auth_profiles.sql`
- Open: `/Users/baseerisrar/Documents/Default Project/cargoflow-saas/supabase/migrations/0001_auth_profiles.sql`
- Copy entire contents
- Paste into SQL Editor
- Click **"Run"**

### Migration 2: `0002_subscriptions.sql`
- Open: `/Users/baseerisrar/Documents/Default Project/cargoflow-saas/supabase/migrations/0002_subscriptions.sql`
- Copy entire contents
- Paste into SQL Editor
- Click **"Run"**

### Migration 3: `0003_workspace.sql`
- Open: `/Users/baseerisrar/Documents/Default Project/cargoflow-saas/supabase/migrations/0003_workspace.sql`
- Copy entire contents
- Paste into SQL Editor
- Click **"Run"**

### Migration 4: `0004_business_retail.sql` (NEW - Business & Retail module)
- Open: `/Users/baseerisrar/Documents/Default Project/cargoflow-saas/supabase/migrations/0004_business_retail.sql`
- Copy entire contents
- Paste into SQL Editor
- Click **"Run"**

> **Important**: Run migrations in order. If any migration fails, check the error message and fix before proceeding.

## Step 3: Get Staging Credentials

1. Go to **Settings** → **API** (left sidebar)
2. Copy these values:
   - **Project URL** (e.g., `https://abcdefghijk.supabase.co`)
   - **anon public** key
   - **service_role** secret key

## Step 4: Configure Environment Variables

Create a `.env.staging` file in `/Users/baseerisrar/Documents/Default Project/cargoflow-saas/`:

```env
# NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_STAGING_PROJECT.supabase.co

# NEXT_PUBLIC_SUPABASE_ANON_KEY
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_staging_anon_key_here

# SUPABASE_SERVICE_ROLE_KEY
SUPABASE_SERVICE_ROLE_KEY=your_staging_service_role_key_here

# Other required vars (copy from your .env.local)
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

> **CRITICAL**: Never commit `.env.staging` to Git. It's already in `.gitignore`.

## Step 5: Test Locally with Staging DB

1. Stop your current dev server (Ctrl+C)
2. Run with staging env:
   ```bash
   cd "/Users/baseerisrar/Documents/Default Project/cargoflow-saas"
   cp .env.staging .env.local
   npm run dev
   ```
3. Open http://localhost:3000/account/business
4. Create a test account and verify Business & Retail modules work

## Step 6: Deploy to Netlify Preview (Optional)

If you want to test on Netlify preview:

1. Go to Netlify dashboard → your CargoFlow site
2. **Site settings** → **Environment variables**
3. Temporarily override (or use a preview-specific context):
   - `NEXT_PUBLIC_SUPABASE_URL` = staging URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = staging anon key
   - `SUPABASE_SERVICE_ROLE_KEY` = staging service role key
4. Trigger a deploy preview (push to a test branch or use "Deploy preview" button)
5. Test at the preview URL: `https://deploy-preview--your-site.netlify.app/account/business`

## Step 7: Create Test Accounts

In your staging Supabase project:
1. Go to **Authentication** → **Users**
2. Click **"Add user"** → **"Create new user"**
3. Create two test accounts:
   - `test1@staging.test` / `TestPass123!`
   - `test2@staging.test` / `TestPass123!`
4. For each, go to SQL Editor and insert a profile:
   ```sql
   INSERT INTO profiles (id, email, company_name, country_code, subscription_status)
   SELECT id, email, 'Test Company 1', 'PK', 'active'
   FROM auth.users WHERE email = 'test1@staging.test';
   
   INSERT INTO profiles (id, email, company_name, country_code, subscription_status)
   SELECT id, email, 'Test Company 2', 'PK', 'active'
   FROM auth.users WHERE email = 'test2@staging.test';
   ```

## Step 8: Run Full Functional Tests

With staging DB running:

1. **Cross-account isolation test**:
   - Sign in as test1, create an invoice
   - Sign out, sign in as test2
   - Verify test2 CANNOT see test1's invoice

2. **Invoice CRUD test**:
   - Create invoice with multiple lines
   - Edit line items, verify totals recalculate
   - Delete invoice (should fail if finalized)

3. **Payment flow test**:
   - Record bank transfer payment
   - Record Easypaisa payment
   - Record TRON payment (verify QR code generated)

4. **Report test**:
   - Generate daily/weekly/monthly sales report
   - Check outstanding balances
   - Export to Excel

5. **Currency test**:
   - Create invoice in PKR
   - Convert to USD/AED/SAR/EUR/GBP
   - Verify historical rates saved

## Troubleshooting

### "relation does not exist" error
- Migrations didn't run completely
- Re-run the failing migration
- Check SQL Editor error details

### "RLS policy" errors
- Migrations 0001-0003 may have failed
- Business module requires base tables to exist first

### Authentication fails
- Verify `.env.local` has correct staging keys
- Check Supabase Auth settings (email confirmations may need disabling for staging)

### Port already in use
- Kill existing dev server: `lsof -ti:3000 | xargs kill -9`
- Restart: `npm run dev`

## After Testing - Cleanup

1. Restore your production `.env.local`:
   ```bash
   # If you backed it up, or re-add production keys from Netlify/Supabase dashboard
   ```

2. Delete staging Supabase project when done (or keep for future testing):
   - **Settings** → **General** → **Delete project**

## Security Reminders

- **NEVER** use production credentials in staging
- **NEVER** commit `.env.staging` to Git
- **NEVER** deploy staging changes to production without your explicit approval
- Staging DB is completely isolated from production

---

## Questions?

If any step fails, note the exact error message and let me know. I can guide you through troubleshooting.
