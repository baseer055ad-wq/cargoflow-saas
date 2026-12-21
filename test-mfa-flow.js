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

async function testMfaFlow() {
  // Create test user
  const email = `test-mfa-${Date.now()}@example.com`;
  const password = generateTestPassword();
  
  const { data: signUpData, error: signUpError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });
  
  if (signUpError) {
    console.error('Sign up error:', signUpError);
    return;
  }
  
  console.log('User created:', signUpData.user.id);
  
  // Sign in as the user to get a session
  const { data: signInData, error: signInError } = await anonClient.auth.signInWithPassword({
    email,
    password
  });
  
  if (signInError) {
    console.error('Sign in error:', signInError);
    return;
  }
  
  console.log('Signed in, session obtained');
  
  // Enable MFA for the user (using user's session)
  const { data: factorData, error: factorError } = await anonClient.auth.mfa.enroll({
    factorType: 'totp',
    issuer: 'CargoFlow',
    friendlyName: 'Authenticator App'
  });
  
  if (factorError) {
    console.error('MFA enroll error:', factorError);
    return;
  }
  
  console.log('MFA factor created:', factorData.id);
  console.log('Secret:', factorData.totp.secret);
  
  // Verify the factor
  const totp = otplib.authenticator.generate(factorData.totp.secret);
  console.log('Generated TOTP:', totp);
  
  const { data: verifyData, error: verifyError } = await anonClient.auth.mfa.verify({
    factorId: factorData.id,
    code: totp
  });
  
  if (verifyError) {
    console.error('MFA verify error:', verifyError);
    return;
  }
  
  console.log('MFA verified successfully!');
  
  // Check factors after verification
  const { data: factorsData } = await anonClient.auth.mfa.listFactors();
  console.log('Factors after verify:', JSON.stringify(factorsData, null, 2));
  
  // Generate password reset token
  const { data: resetData, error: resetError } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email: email
  });
  
  if (resetError) {
    console.error('Reset token error:', resetError);
    return;
  }
  
  console.log('Reset link:', resetData.properties.action_link);
}

testMfaFlow().catch(console.error);
