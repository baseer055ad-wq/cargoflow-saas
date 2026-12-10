const { Client } = require('pg');
const fs = require('fs');
require('dotenv').config({ path: '.env.local' });

// Parse the Supabase URL to get connection details
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
// Format: https://jgbjrbozpcnihujgpvlm.supabase.co
const projectRef = supabaseUrl.match(/https:\/\/([^.]+)\.supabase\.co/)[1];

// Supabase uses pooler for direct connections
const connectionString = `postgresql://postgres.${projectRef}:${process.env.SUPABASE_SERVICE_ROLE_KEY}@aws-0-us-east-1.pooler.supabase.com:6543/postgres`;

console.log('Connecting to:', connectionString.replace(/:[^:@]+@/, ':****@'));

const client = new Client({ connectionString });

async function applyMigration() {
  try {
    await client.connect();
    console.log('Connected to database');
    
    const migrationSQL = fs.readFileSync('supabase/migrations/0004_business_retail.sql', 'utf8');
    
    // Execute the entire migration as one block
    await client.query(migrationSQL);
    console.log('✅ Migration applied successfully!');
    
  } catch (error) {
    console.error('❌ Migration failed:', error.message);
  } finally {
    await client.end();
  }
}

applyMigration();
