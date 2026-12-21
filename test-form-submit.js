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
  const email = `test.form.${Date.now()}@example.com`;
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
  
  console.log('\nAccess token:', accessToken?.substring(0, 50) + '...');
  console.log('Refresh token:', refreshToken?.substring(0, 50) + '...');
  
  // Now try to set the session and get user
  const { data: { session }, error } = await anonClient.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken
  });
  
  if (error) {
    console.error('Set session error:', error);
    return;
  }
  
  console.log('Session set, user:', session?.user?.id);
  
  // Now test if we can call resetPasswordAction with this session
  // Actually, let's test if getUser works after setting session in anon client
  const { data: { user }, error: userError } = await anonClient.auth.getUser();
  
  console.log('\ngetUser after setSession:');
  console.log('User:', user?.id);
  console.log('Error:', userError);
  
  // Now test the actual password update via the API
  // We need to simulate the form submission
  const newPassword = generateTestPassword();
  const formData = new FormData();
  formData.append('password', newPassword);
  formData.append('confirmPassword', newPassword);
  
  const actionResult = await fetch('https://cargoflowpk.xyz/reset-password', {
    method: 'POST',
    headers: {
      'Accept-Encoding': 'identity',
      'Cookie': `sb-${supabaseUrl.split('//')[1].split('.')[0]}-auth-token=${accessToken}; sb-${supabaseUrl.split('//')[1].split('.')[0]}-auth-token.0=${refreshToken}`
    },
    body: formData,
    redirect: 'manual'
  });
  
  console.log('\nForm submit status:', actionResult.status);
  console.log('Form submit redirect:', actionResult.headers.get('location'));
  const actionText = await actionResult.text();
  console.log('Form submit response preview:', actionText.substring(0, 500));
}

main().catch(console.error);
