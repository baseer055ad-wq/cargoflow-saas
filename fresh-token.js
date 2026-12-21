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

function generateTotp(secret) {
  return otplib.generate({ secret });
}

async function main() {
  // Create fresh non-MFA user
  const email = `test-callback-${Date.now()}@example.com`;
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
  
  // Now test the callback route directly with token_hash and type
  const callbackUrl = `https://cargoflowpk.xyz/auth/callback?token_hash=${token}&type=${type}&next=/reset-password`;
  console.log('\nCallback URL:', callbackUrl);
  
  const result = await fetch(callbackUrl, {
    redirect: 'manual',
    headers: { 'Accept-Encoding': 'identity' }
  });
  
  console.log('Status:', result.status);
  console.log('Headers:', Object.fromEntries(result.headers.entries()));
  
  // Follow redirect
  const location = result.headers.get('location');
  if (location) {
    console.log('Redirect to:', location);
    const finalResult = await fetch(location, { headers: { 'Accept-Encoding': 'identity' } });
    console.log('Final status:', finalResult.status);
    const text = await finalResult.text();
    if (text.includes('Choose a new password') || text.includes('Six-digit code') || text.includes('Verify your identity')) {
      console.log('SUCCESS: Reset password page loaded!');
    } else if (text.includes('Invalid or expired')) {
      console.log('FAIL: Invalid/expired link');
    } else {
      console.log('Final page:', text.substring(0, 200));
    }
  }
}

main().catch(console.error);
