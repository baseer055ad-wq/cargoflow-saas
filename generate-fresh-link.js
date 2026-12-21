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
  // Create fresh MFA user
  const email = `test-mfa-fresh-${Date.now()}@example.com`;
  const password = generateTestPassword();
  
  console.log(`Creating user: ${email}`);
  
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
  
  // Sign in and enable MFA
  const { data: signInData, error: signInError } = await anonClient.auth.signInWithPassword({
    email,
    password
  });
  
  if (signInError) {
    console.error('Sign in error:', signInError);
    return;
  }
  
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
  console.log('MFA secret:', factorData.totp.secret);
  const mfaSecret = factorData.totp.secret;
  
  const { data: challengeData } = await anonClient.auth.mfa.challenge({
    factorId: factorData.id
  });
  
  const totp = await generateTotp(mfaSecret);
  console.log('TOTP:', totp);
  
  const { error: verifyError } = await anonClient.auth.mfa.verify({
    factorId: factorData.id,
    challengeId: challengeData.id,
    code: totp
  });
  
  if (verifyError) {
    console.error('MFA verify error:', verifyError);
    return;
  }
  
  console.log('MFA verified!');
  
  // Generate fresh reset link
  const { data: resetData, error: resetError } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email: email
  });
  
  if (resetError) {
    console.error('Reset token error:', resetError);
    return;
  }
  
  console.log('\n=== FRESH RESET LINK ===');
  console.log(resetData.properties.action_link);
  
  // Also test non-MFA user
  const email2 = `test-nomfa-fresh-${Date.now()}@example.com`;
  const { data: signUpData2 } = await adminClient.auth.admin.createUser({
    email: email2,
    password: generateTestPassword(),
    email_confirm: true
  });
  
  const { data: resetData2 } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email: email2
  });
  
  console.log('\n=== NON-MFA RESET LINK ===');
  console.log(resetData2.properties.action_link);
}

main().catch(console.error);
