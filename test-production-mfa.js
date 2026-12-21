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

async function createTestUser(email, password, enableMfa = false) {
  console.log(`\n=== Creating user: ${email} (MFA: ${enableMfa}) ===`);
  
  const { data: signUpData, error: signUpError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });
  
  if (signUpError) {
    console.error('Sign up error:', signUpError);
    return null;
  }
  
  console.log('User created:', signUpData.user.id);
  
  // Sign in as the user to get a session
  const { data: signInData, error: signInError } = await anonClient.auth.signInWithPassword({
    email,
    password
  });
  
  if (signInError) {
    console.error('Sign in error:', signInError);
    return null;
  }
  
  console.log('Signed in, session obtained');
  
  let mfaSecret = null;
  let mfaFactorId = null;
  
  if (enableMfa) {
    // Enable MFA for the user
    const { data: factorData, error: factorError } = await anonClient.auth.mfa.enroll({
      factorType: 'totp',
      issuer: 'CargoFlow',
      friendlyName: 'Authenticator App'
    });
    
    if (factorError) {
      console.error('MFA enroll error:', factorError);
      return null;
    }
    
    console.log('MFA factor created:', factorData.id);
    console.log('MFA secret:', factorData.totp.secret);
    mfaSecret = factorData.totp.secret;
    mfaFactorId = factorData.id;
    
    // Challenge the factor first
    const { data: challengeData, error: challengeError } = await anonClient.auth.mfa.challenge({
      factorId: factorData.id
    });
    
    if (challengeError) {
      console.error('MFA challenge error:', challengeError);
      return null;
    }
    
    console.log('MFA challenge created:', challengeData.id);
    
    // Verify the factor with challenge
    const totp = await generateTotp(mfaSecret);
    console.log('Generated TOTP:', totp);
    
    const { data: verifyData, error: verifyError } = await anonClient.auth.mfa.verify({
      factorId: factorData.id,
      challengeId: challengeData.id,
      code: totp
    });
    
    if (verifyError) {
      console.error('MFA verify error:', verifyError);
      return null;
    }
    
    console.log('MFA verified successfully!');
    
    // Check factors after verification
    const { data: factorsData } = await anonClient.auth.mfa.listFactors();
    console.log('Factors after verify:', JSON.stringify(factorsData, null, 2));
  }
  
  // Generate password reset token
  const { data: resetData, error: resetError } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email: email
  });
  
  if (resetError) {
    console.error('Reset token error:', resetError);
    return null;
  }
  
  console.log('Reset link:', resetData.properties.action_link);
  
  return {
    userId: signUpData.user.id,
    email,
    password,
    mfaSecret,
    mfaFactorId,
    resetLink: resetData.properties.action_link
  };
}

async function testResetFlow(userData) {
  console.log(`\n=== Testing reset flow for: ${userData.email} ===`);
  
  // Extract the token from the reset link
  const resetUrl = new URL(userData.resetLink);
  const token = resetUrl.searchParams.get('token');
  const type = resetUrl.searchParams.get('type');
  
  console.log('Token:', token);
  console.log('Type:', type);
  
  // Verify the OTP (simulating what the callback route does)
  const { data: verifyData, error: verifyError } = await adminClient.auth.verifyOtp({
    token_hash: token,
    type: type
  });
  
  if (verifyError) {
    console.error('OTP verify error:', verifyError);
    return;
  }
  
  console.log('OTP verified, session:', verifyData.session ? 'yes' : 'no');
  console.log('User:', verifyData.user?.id);
  
  // Create client with the verified session
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${verifyData.session.access_token}` } },
    auth: { persistSession: false }
  });
  
  // Set the session on the client
  await userClient.auth.setSession({
    access_token: verifyData.session.access_token,
    refresh_token: verifyData.session.refresh_token
  });
  
  const { data: factors } = await userClient.auth.mfa.listFactors();
  console.log('MFA factors:', JSON.stringify(factors, null, 2));
  
  const hasMfa = (factors?.totp || []).some(f => f.status === 'verified');
  console.log('Has verified MFA:', hasMfa);
  
  if (hasMfa && userData.mfaSecret) {
    console.log('\n--- MFA CHALLENGE REQUIRED ---');
    
    // Get the verified factor
    const verifiedFactor = factors.totp.find(f => f.status === 'verified');
    console.log('Verified factor ID:', verifiedFactor.id);
    
    // Challenge the factor
    const { data: challengeData, error: challengeError } = await userClient.auth.mfa.challenge({
      factorId: verifiedFactor.id
    });
    
    if (challengeError) {
      console.error('Challenge error:', challengeError);
      return;
    }
    
    console.log('Challenge created:', challengeData.id);
    
    // Generate valid TOTP
    const validTotp = await generateTotp(userData.mfaSecret);
    console.log('Valid TOTP:', validTotp);
    
    // Verify the challenge
    const { data: verifyMfaData, error: verifyMfaError } = await userClient.auth.mfa.verify({
      factorId: verifiedFactor.id,
      challengeId: challengeData.id,
      code: validTotp
    });
    
    if (verifyMfaError) {
      console.error('MFA verify error:', verifyMfaError);
      return;
    }
    
    console.log('MFA verified successfully! AAL2 established');
    
    // Now update password
    const newPassword = generateTestPassword();
    const { data: updateData, error: updateError } = await userClient.auth.updateUser({
      password: newPassword
    });
    
    if (updateError) {
      console.error('Password update error:', updateError);
      return;
    }
    
    console.log('Password updated successfully!');
    
    // Verify old password no longer works
    const oldClient = createClient(supabaseUrl, anonKey);
    const { error: oldSignInError } = await oldClient.auth.signInWithPassword({
      email: userData.email,
      password: userData.password
    });
    
    if (oldSignInError) {
      console.log('Old password correctly rejected:', oldSignInError.message);
    } else {
      console.log('WARNING: Old password still works!');
    }
    
    // Verify new password works
    const { data: newSignInData, error: newSignInError } = await oldClient.auth.signInWithPassword({
      email: userData.email,
      password: newPassword
    });
    
    if (newSignInError) {
      console.error('New password sign in error:', newSignInError);
    } else {
      console.log('New password works!');
    }
    
    // Test invalid MFA code rejection
    console.log('\n--- Testing invalid MFA code rejection ---');
    const { data: challengeData2 } = await userClient.auth.mfa.challenge({
      factorId: verifiedFactor.id
    });
    
    const { error: invalidMfaError } = await userClient.auth.mfa.verify({
      factorId: verifiedFactor.id,
      challengeId: challengeData2.id,
      code: '000000' // Invalid code
    });
    
    if (invalidMfaError) {
      console.log('Invalid MFA code correctly rejected:', invalidMfaError.message);
    } else {
      console.log('WARNING: Invalid MFA code was accepted!');
    }
  } else {
    console.log('\n--- NO MFA ENABLED - Standard reset flow ---');
    
    // Update password directly
    const newPassword = generateTestPassword();
    const { data: updateData, error: updateError } = await userClient.auth.updateUser({
      password: newPassword
    });
    
    if (updateError) {
      console.error('Password update error:', updateError);
      return;
    }
    
    console.log('Password updated successfully (no MFA required)!');
    
    // Verify new password works
    const oldClient = createClient(supabaseUrl, anonKey);
    const { data: newSignInData, error: newSignInError } = await oldClient.auth.signInWithPassword({
      email: userData.email,
      password: newPassword
    });
    
    if (newSignInError) {
      console.error('New password sign in error:', newSignInError);
    } else {
      console.log('New password works!');
    }
  }
}

async function testExpiredLink() {
  console.log('\n=== Testing expired/used reset link ===');
  
  // Generate a link and then try to use it twice
  const email = `test-expired-${Date.now()}@example.com`;
  const password = generateTestPassword();
  
  const { data: signUpData } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });
  
  const { data: resetData } = await adminClient.auth.admin.generateLink({
    type: 'recovery',
    email
  });
  
  const resetUrl = new URL(resetData.properties.action_link);
  const token = resetUrl.searchParams.get('token');
  const type = resetUrl.searchParams.get('type');
  
  // Use it once
  const { data: verifyData1 } = await adminClient.auth.verifyOtp({
    token_hash: token,
    type: type
  });
  
  console.log('First use: success =', !!verifyData1.session);
  
  // Try to use it again
  const { data: verifyData2, error: verifyError2 } = await adminClient.auth.verifyOtp({
    token_hash: token,
    type: type
  });
  
  if (verifyError2) {
    console.log('Second use correctly rejected:', verifyError2.message);
  } else {
    console.log('WARNING: Second use was accepted!');
  }
}

async function main() {
  console.log('Starting production MFA flow tests...');
  console.log('Supabase URL:', supabaseUrl);
  
  // Test 1: User WITH MFA enabled
  const mfaUser = await createTestUser(
    `test-mfa-${Date.now()}@example.com`,
    generateTestPassword(),
    true
  );
  
  if (mfaUser) {
    await testResetFlow(mfaUser);
  }
  
  // Test 2: User WITHOUT MFA
  const noMfaUser = await createTestUser(
    `test-nomfa-${Date.now()}@example.com`,
    generateTestPassword(),
    false
  );
  
  if (noMfaUser) {
    await testResetFlow(noMfaUser);
  }
  
  // Test 3: Expired/used link rejection
  await testExpiredLink();
  
  console.log('\n=== All tests completed ===');
}

main().catch(console.error);
