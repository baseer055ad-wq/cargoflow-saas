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
  const email = `test.client.${Date.now()}@example.com`;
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
  
  // Follow redirect to reset-password (this will have fragment)
  if (location) {
    const finalResult = await fetch(location, { 
      headers: { 'Accept-Encoding': 'identity' },
      redirect: 'manual'
    });
    console.log('Final status:', finalResult.status);
    const finalLocation = finalResult.headers.get('location');
    console.log('Final redirect to:', finalLocation);
    
    const text = await finalResult.text();
    if (text.includes('Choose a new password') && !text.includes('404') && !text.includes('expired') && !text.includes('Loading')) {
      console.log('SUCCESS: Reset password page loaded!');
      if (text.includes('Six-digit code') || text.includes('Verify your identity') || text.includes('mfaCode')) {
        console.log('MFA UI detected!');
      } else {
        console.log('Standard password reset UI (no MFA required)');
      }
    } else if (text.includes('Invalid or expired') || text.includes('expired')) {
      console.log('FAIL: Invalid/expired link');
    } else if (text.includes('Loading') || text.includes('Verifying your reset link')) {
      console.log('Page is loading (client-side will handle auth)...');
      console.log('Page content preview:', text.substring(0, 300));
    } else {
      console.log('Page content preview:', text.substring(0, 300));
    }
  }
}

main().catch(console.error);
