const { createClient } = require('@supabase/supabase-js');
require('dotenv').config({ path: '.env.local' });

// QA credentials are generated per run (or supplied via QA_TEST_PASSWORD);
// never hardcode passwords in tracked scripts.
const { randomBytes } = require('crypto');
const generateTestPassword = () =>
  process.env.QA_TEST_PASSWORD || randomBytes(24).toString('base64url');

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

const adminClient = createClient(supabaseUrl, serviceKey);
const anonClient = createClient(supabaseUrl, anonKey);

async function main() {
  // Create fresh non-MFA user with valid email
  const email = `test.pkce.${Date.now()}@example.com`;
  const password = generateTestPassword();
  
  console.log(`Creating user: ${email}`);
  
  const { data: signUpData } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });
  
  console.log('User created:', signUpData.user.id);
  
  // Generate link using the admin API with callback redirect - this SHOULD use PKCE flow
  const { data: resetData } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email: email,
    options: {
      redirectTo: 'https://cargoflowpk.xyz/auth/callback?next=/reset-password'
    }
  });
  
  console.log('Reset link:', resetData.properties.action_link);
  
  // Trace the verify endpoint
  const verifyUrl = resetData.properties.action_link;
  const result = await fetch(verifyUrl, {
    redirect: 'manual',
    headers: { 'Accept-Encoding': 'identity' }
  });
  
  const location = result.headers.get('location');
  console.log('Verify redirect to:', location);
  
  // The PKCE flow should redirect to callback with a CODE in query params, not fragment
  if (location && location.includes('code=')) {
    console.log('SUCCESS: PKCE flow with code parameter!');
  } else if (location && location.includes('#access_token=')) {
    console.log('FAIL: Still using implicit flow with fragment');
  } else {
    console.log('Unknown redirect:', location);
  }
}

main().catch(console.error);
