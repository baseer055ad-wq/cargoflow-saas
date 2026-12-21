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

async function main() {
  // Create fresh non-MFA user
  const email = `test-callback2-${Date.now()}@example.com`;
  const password = generateTestPassword();
  
  console.log(`Creating user: ${email}`);
  
  const { data: signUpData } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });
  
  console.log('User created:', signUpData.user.id);
  
  // Generate fresh reset link using admin API
  const { data: resetData } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email: email
  });
  
  console.log('Reset link:', resetData.properties.action_link);
  
  // Extract token
  const resetUrl = new URL(resetData.properties.action_link);
  const token = resetUrl.searchParams.get('token');
  const type = resetUrl.searchParams.get('type');
  
  console.log('Token:', token);
  console.log('Type:', type);
  
  // Test callback route with fresh token
  const callbackUrl = `https://cargoflowpk.xyz/auth/callback?token_hash=${token}&type=${type}&next=/reset-password`;
  console.log('\nCallback URL:', callbackUrl);
  
  const result = await fetch(callbackUrl, {
    redirect: 'manual',
    headers: { 'Accept-Encoding': 'identity' }
  });
  
  console.log('Status:', result.status);
  const location = result.headers.get('location');
  console.log('Redirect to:', location);
  
  // Follow redirect
  if (location) {
    const finalResult = await fetch(location, { headers: { 'Accept-Encoding': 'identity' } });
    console.log('Final status:', finalResult.status);
    const text = await finalResult.text();
    if (text.includes('Choose a new password') && !text.includes('404') && !text.includes('expired')) {
      console.log('SUCCESS: Reset password page loaded!');
      // Check for MFA-related content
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

main().catch(console.error);
