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
  const email = `test.full.${Date.now()}@example.com`;
  const password = generateTestPassword();
  
  console.log(`Creating user: ${email}`);
  
  const { data: signUpData } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });
  
  console.log('User created:', signUpData.user.id);
  
  // Generate link using the admin API with DIRECT redirect to reset-password
  const { data: resetData } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email: email,
    options: {
      redirectTo: 'https://cargoflowpk.xyz/reset-password'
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
  
  // Extract access token from fragment
  const fragment = location.split('#')[1];
  const params = new URLSearchParams(fragment);
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  
  // Get the page to extract the Next.js action ID
  const pageResult = await fetch(location, {
    redirect: 'manual',
    headers: { 
      'Accept-Encoding': 'identity',
      'Cookie': `sb-${supabaseUrl.split('//')[1].split('.')[0]}-auth-token=${accessToken}; sb-${supabaseUrl.split('//')[1].split('.')[0]}-auth-token.0=${refreshToken}`
    }
  });
  
  console.log('\nPage status:', pageResult.status);
  console.log('Page redirect:', pageResult.headers.get('location'));
  const pageText = await pageResult.text();
  console.log('Page text preview:', pageText.substring(0, 500));
  
  if (pageText.includes('Choose a new password')) {
    console.log('\nSUCCESS: Reset password page loaded!');
  } else if (pageText.includes('Invalid or expired')) {
    console.log('\nFAIL: Invalid/expired link');
  } else if (pageText.includes('Loading') || pageText.includes('Verifying your reset link')) {
    console.log('\nPage is loading (client-side will handle auth)...');
  }
}

main().catch(console.error);
