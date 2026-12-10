const { Client } = require('pg');
const fs = require('fs');
require('dotenv').config({ path: '.env.local' });

// Try direct database connection (not pooler)
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const projectRef = supabaseUrl.match(/https:\/\/([^.]+)\.supabase\.co/)[1];

// Direct connection (port 5432)
const connectionString = `postgresql://postgres:${process.env.SUPABASE_SERVICE_ROLE_KEY}@db.${projectRef}.supabase.co:5432/postgres`;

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
