const { createClient } = require('@supabase/supabase-js');
require('dotenv').config({ path: '.env.local' });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Use the REST API to execute SQL
const fs = require('fs');
const migrationSQL = fs.readFileSync('supabase/migrations/0004_business_retail.sql', 'utf8');

async function applyMigration() {
  // Split by semicolon and execute each statement
  const statements = migrationSQL
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0 && !s.startsWith('--') && !s.startsWith('comment'));

  console.log(`Executing ${statements.length} SQL statements...`);
  
  for (let i = 0; i < statements.length; i++) {
    const sql = statements[i];
    if (!sql.trim()) continue;
    
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/exec_sql`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': supabaseKey,
          'Authorization': `Bearer ${supabaseKey}`,
          'Prefer': 'return=minimal'
        },
        body: JSON.stringify({ sql: sql + ';' })
      });
      
      if (!response.ok) {
        const error = await response.text();
        console.log(`❌ Statement ${i+1} failed: ${error.substring(0, 200)}`);
        console.log(`   SQL: ${sql.substring(0, 100)}...`);
      } else {
        console.log(`✅ Statement ${i+1} executed`);
      }
    } catch (e) {
      console.log(`❌ Statement ${i+1} error: ${e.message}`);
    }
  }
  
  console.log('Migration execution complete.');
}

applyMigration();
