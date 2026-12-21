const { createClient } = require('@supabase/supabase-js');
const otplib = require('otplib');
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
  // Create fresh non-MFA user
  const email = `test-callback3-${Date.now()}@example.com`;
  const password = generateTestPassword();
  
  console.log(`Creating user: ${email}`);
  
  const { data: signUpData } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });
  
  console.log('User created:', signUpData.user.id);
  
  // Use resetPasswordForEmail to generate proper reset link
  const { data, error } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email: email,
    options: {
      redirectTo: 'https://cargoflowpk.xyz/auth/callback?next=/reset-password'
    }
  });
  
  if (error) {
    console.error('Error:', error);
    return;
  }
  
  console.log('Reset link:', data.properties.action_link);
  
  // The link goes to Supabase verify endpoint, let's trace it
  const verifyUrl = data.properties.action_link;
  console.log('\nTracing verify endpoint...');
  
  const result = await fetch(verifyUrl, {
    redirect: 'manual',
    headers: { 'Accept-Encoding': 'identity' }
  });
  
  console.log('Verify status:', result.status);
  const location = result.headers.get('location');
  console.log('Verify redirect to:', location);
  
  // Follow redirect to callback
  if (location) {
    const callbackResult = await fetch(location, {
      redirect: 'manual',
      headers: { 'Accept-Encoding': 'identity' }
    });
    
    console.log('Callback status:', callbackResult.status);
    const callbackLocation = callbackResult.headers.get('location');
    console.log('Callback redirect to:', callbackLocation);
    
    // Follow redirect to reset-password
    if (callbackLocation) {
      const finalResult = await fetch(callbackLocation, { headers: { 'Accept-Encoding': 'identity' } });
      console.log('Final status:', finalResult.status);
      const text = await finalResult.text();
      if (text.includes('Choose a new password') && !text.includes('404') && !text.includes('expired')) {
        console.log('SUCCESS: Reset password page loaded!');
        if (text.includes('Six-digit code') || text.includes('Verify your identity') || text.includes('mfaCode')) {
          console.log('MFA UI detected!');
        } else {
          console.log('Standard password reset UI (no MFA required)');
        }
      } else if (text.includes('Invalid or expired') || text.includes('expired')) {
        console.log('FAIL: Invalid/expired link');
      } else {
        console.log('Page content preview:', text.substring(0, 300));
      }
    }
  }
}

main().catch(console.error);
