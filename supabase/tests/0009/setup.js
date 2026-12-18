'use strict';
const h = require('./harness');
const { U, S, su, runGroup, assert } = h;

const ctx = {};

async function seed() {
  const c = await su();
  const users = [
    [U.A, 'a@test.local', 'customer'],
    [U.B, 'b@test.local', 'customer'],
    [U.C, 'c@test.local', 'customer'],
    [U.D, 'd@test.local', 'customer'],
    [U.E, 'e@test.local', 'admin'],
    [U.F, 'f@test.local', 'customer'],
  ];
  for (const [id, email, role] of users) {
    await c.query('insert into auth.users (id,email) values ($1,$2)', [id, email]);
    await c.query('insert into public.profiles (id,email,role) values ($1,$2,$3)', [id, email, role]);
  }
  // Active subscriptions for A and B
  for (const id of [U.A, U.B]) {
    await c.query(
      `insert into public.subscriptions (user_id,plan,status,starts_at,expires_at)
       values ($1,'monthly','active', now() - interval '1 day', now() + interval '30 days')`,
      [id]
    );
  }
  // C: expired subscription row (status active but expires_at in the past)
  await c.query(
    `insert into public.subscriptions (user_id,plan,status,starts_at,expires_at)
     values ($1,'monthly','active', now() - interval '60 days', now() - interval '1 day')`,
    [U.C]
  );
  // F: pending subscription payment only (no active subscription)
  await c.query(
    `insert into public.payments (user_id,plan,country_code,currency,amount,payment_method,status)
     values ($1,'monthly','PK','PKR',1000,'easypaisa','pending')`,
    [U.F]
  );

  const settingsNames = {
    A: 'Biz A', B: 'Biz B', C: 'Biz C', D: 'Biz D', E: 'Biz E', F: 'Biz F',
  };
  for (const k of Object.keys(S)) {
    await c.query(
      `insert into public.business_settings (id,user_id,business_name,authorised_signatory_name)
       values ($1,$2,$3,$4)`,
      [S[k], U[k], settingsNames[k], `Signer ${k}`]
    );
  }

  const custA = (await c.query(
    `insert into public.business_customers
      (user_id,business_settings_id,customer_name,company_name,address,phone,email,customer_reference)
     values ($1,$2,'Customer One','Cust Co','1 Main St','123-456','cust1@example.com','REF-9') returning *`,
    [U.A, S.A]
  )).rows[0];
  const custA2 = (await c.query(
    `insert into public.business_customers (user_id,business_settings_id,customer_name)
     values ($1,$2,'Customer Two') returning *`,
    [U.A, S.A]
  )).rows[0];
  const custB = (await c.query(
    `insert into public.business_customers (user_id,business_settings_id,customer_name)
     values ($1,$2,'Customer B') returning *`,
    [U.B, S.B]
  )).rows[0];
  const prodA = (await c.query(
    `insert into public.business_products (user_id,business_settings_id,product_name,sku,unit_price)
     values ($1,$2,'Widget A','SKU-A',10) returning *`,
    [U.A, S.A]
  )).rows[0];
  const prodA2 = (await c.query(
    `insert into public.business_products (user_id,business_settings_id,product_name,sku,unit_price)
     values ($1,$2,'Widget A2','SKU-A2',20) returning *`,
    [U.A, S.A]
  )).rows[0];
  const prodB = (await c.query(
    `insert into public.business_products (user_id,business_settings_id,product_name,sku,unit_price)
     values ($1,$2,'Widget B','SKU-B',15) returning *`,
    [U.B, S.B]
  )).rows[0];

  Object.assign(ctx, {
    custA, custA2, custB, prodA, prodA2, prodB,
    invoices: {},
    payments: {},
    receipts: {},
  });
}

async function run() {
  await runGroup('0. setup + helper verification', async () => {
    await seed();
    const a = await h.userClient(U.A);
    const c = await h.userClient(U.C);
    let r = await a.query('select public.has_active_subscription() as v');
    assert('A has_active_subscription() true', r.rows[0].v === true);
    r = await c.query('select public.has_active_subscription() as v');
    assert('C (expired) has_active_subscription() false', r.rows[0].v === false);
    r = await a.query('select public.is_verified_admin() as v');
    assert('A (non-admin) is_verified_admin() false', r.rows[0].v === false);

    // Anonymous clients must not be able to call the RPCs or write tables.
    const anon = await h.userClient(null, { role: 'anon' });
    await h.expectError('anon cannot execute edit RPC', /permission denied for function/, () => anon.query(
      'select public.update_invoice_with_lines(gen_random_uuid(), 1, $1::jsonb, $2::jsonb)',
      ['{}', '[]']
    ));
    await h.expectError('anon direct invoice INSERT blocked', /row-level security|AUTH_REQUIRED|permission denied/, () => anon.query(
      `insert into public.sales_invoices
        (user_id,business_settings_id,invoice_number,customer_name,subtotal,grand_total,remaining_balance,payment_status)
       values ($1,$2,'ANON-1','Anon',10,10,10,'unpaid')`,
      [U.A, S.A]
    ));
    await h.closeAll(a, c, anon);
  });
}

module.exports = { run, ctx };
