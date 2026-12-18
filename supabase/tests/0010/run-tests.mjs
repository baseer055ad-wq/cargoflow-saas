// Isolated disposable-PostgreSQL tests for Migration 0010.
// Rebuilds a throwaway local database from schema.sql + 0009 + 0010.
// NEVER points at staging/production (uses the local test cluster socket).
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { Client } = require('pg');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..', '..');
const h = require('../0009/harness.js');

const results = [];
let current = 'setup';
function rec(name, ok, detail) {
  results.push({ group: current, name, ok: !!ok });
  if (!ok) console.log(`  x FAIL [${current}] ${name}${detail ? ' :: ' + detail : ''}`);
}
function ok(name, cond, detail) { rec(name, !!cond, detail || ''); }
async function expectErr(name, regex, fn) {
  try { await fn(); rec(name, false, 'expected error'); }
  catch (e) { rec(name, regex.test(e.message || ''), e.message); }
}
async function group(name, fn) {
  current = name;
  console.log(`\n== ${name} ==`);
  try { await fn(); } catch (e) { rec(`${name}: crashed`, false, e.stack || e.message); }
}

const entries = [
  ['schema.sql', path.join(root, 'supabase/tests/0009/schema.sql')],
  ['0009', path.join(root, 'supabase/migrations/0009_invoice_edit_atomic_final.sql')],
  ['0010', path.join(root, 'supabase/migrations/0010_payment_methods_and_timezone.sql')],
];

async function applyAll() {
  const c = new Client({ host: h.SOCK, port: h.PORT, user: process.env.PGUSER || 'postgres', database: process.env.PGDATABASE || 'postgres' });
  await c.connect();
  try {
    await c.query('drop schema if exists public cascade');
    await c.query('drop schema if exists auth cascade');
    await c.query('create schema public');
    for (const [label, file] of entries) {
      await c.query(fs.readFileSync(file, 'utf8'));
      console.log('applied', label);
    }
  } finally { await c.end(); }
}

async function seed() {
  const c = await h.su();
  const { U, S } = h;
  for (const [id, email, role] of [[U.A, 'a@t.local', 'customer'], [U.B, 'b@t.local', 'customer']]) {
    await c.query('insert into auth.users (id,email) values ($1,$2)', [id, email]);
    await c.query('insert into public.profiles (id,email,role) values ($1,$2,$3)', [id, email, role]);
  }
  for (const id of [U.A, U.B]) {
    await c.query(`insert into public.subscriptions (user_id,plan,status,starts_at,expires_at)
      values ($1,'monthly','active', now() - interval '1 day', now() + interval '30 days')`, [id]);
  }
  await c.query(`insert into public.business_settings (id,user_id,business_name,authorised_signatory_name,timezone)
    values ($1,$2,'Biz A','Signer A','Asia/Karachi'), ($3,$4,'Biz B','Signer B',null)`, [S.A, U.A, S.B, U.B]);
  const inv = await h.seedInvoiceReplica(U.A, S.A, 'T-1000', { grand: 1000, customer_name: 'Audit Customer' });
  return inv;
}

const paymentsFor = async (invoiceId) => Number((await (await h.su()).query('select count(*)::int c from public.invoice_payments where invoice_id=$1', [invoiceId])).rows[0].c);
const receiptCount = async (paymentId) => Number((await (await h.su()).query('select count(*)::int c from public.payment_receipts where payment_id=$1', [paymentId])).rows[0].c);

const run = async () => {
  await applyAll();
  const inv = await seed();
  const a = await h.userClient(h.U.A);
  const b = await h.userClient(h.U.B);

  await group('1. schema + constraints', async () => {
    const su = await h.su();
    let r = await su.query(`select column_name, data_type from information_schema.columns
      where table_schema='public' and ((table_name='invoice_payments' and column_name='notes')
        or (table_name='business_settings' and column_name='timezone'))`);
    ok('invoice_payments.notes and business_settings.timezone exist', r.rows.length === 2, JSON.stringify(r.rows));
    r = await su.query(`select pg_get_constraintdef(oid) def from pg_constraint where conname='invoice_payments_payment_method_check'`);
    const def = r.rows[0]?.def || '';
    for (const m of ['cash', 'debit_credit_card', 'bank_transfer', 'easypaisa', 'jazzcash', 'tron', 'other']) {
      ok(`CHECK allows ${m}`, def.includes(`'${m}'`), def);
    }
    r = await su.query(`select pg_get_constraintdef(oid) def from pg_constraint where conname='invoice_payments_notes_length_check'`);
    ok('notes length CHECK exists (<=2000)', /2000/.test(r.rows[0]?.def || ''), JSON.stringify(r.rows));
  });

  let cardId, jazzId, bankId, cashId;

  await group('2. card + jazzcash RPC recording (pending, notes internal)', async () => {
    let r = await h.callRecordPayment(a, inv.id, { amount: 100, payment_method: 'debit_credit_card', transaction_reference: 'CARD-REF-1', notes: 'INTERNAL: do not share', idempotency_key: 'idem-card-1' });
    ok('card payment recorded', r?.success === true, JSON.stringify(r));
    ok('card status pending (not auto-confirmed)', r?.payment?.status === 'pending');
    ok('card method stored', r?.payment?.payment_method === 'debit_credit_card');
    ok('internal notes stored on payment', r?.payment?.notes === 'INTERNAL: do not share');
    ok('no receipt before verification', r?.receipt === null && (await receiptCount(r.payment.id)) === 0);
    cardId = r.payment.id;
    let row = await h.paymentRow(cardId);
    ok('DB row notes persisted', row.notes === 'INTERNAL: do not share');
    let invRow = await h.invoiceRow(inv.id);
    ok('invoice balance untouched while pending', Number(invRow.remaining_balance) === 1000 && Number(invRow.amount_paid) === 0, JSON.stringify({ rem: invRow.remaining_balance, paid: invRow.amount_paid }));
    ok('invoice payment_status not paid while pending', invRow.payment_status !== 'paid', invRow.payment_status);

    r = await h.callRecordPayment(a, inv.id, { amount: 100, payment_method: 'debit_credit_card', transaction_reference: 'CARD-REF-1', notes: 'INTERNAL: do not share', idempotency_key: 'idem-card-1' });
    ok('idempotent replay returns same payment', r?.success === true && r?.idempotent_replay === true && r?.payment?.id === cardId, JSON.stringify(r));
    ok('idempotent replay creates no duplicate', (await paymentsFor(inv.id)) === 1);
    r = await h.callRecordPayment(a, inv.id, { amount: 101, payment_method: 'debit_credit_card', transaction_reference: 'CARD-REF-1', idempotency_key: 'idem-card-1' });
    ok('idempotency key reuse with different payload conflicts', r?.success === false && r?.code === 'idempotency_conflict', JSON.stringify(r));

    r = await h.callRecordPayment(a, inv.id, { amount: 200, payment_method: 'jazzcash', transaction_reference: 'JC-REF-1', notes: 'Jazz internal' });
    ok('jazzcash recorded pending', r?.success === true && r?.payment?.status === 'pending' && r?.receipt === null, JSON.stringify(r));
    jazzId = r.payment.id;
    ok('jazzcash invoice still unchanged', Number((await h.invoiceRow(inv.id)).remaining_balance) === 1000);
  });

  await group('3. verify workflow creates receipt without internal notes', async () => {
    let r = await h.callVerifyPayment(a, cardId, null);
    ok('card verified', r?.success === true, JSON.stringify(r));
    ok('verified payment status', r?.payment?.status === 'verified');
    ok('receipt uses card method', r?.receipt?.payment_method === 'debit_credit_card', JSON.stringify(r?.receipt));
    ok('receipt notes never contain internal notes', !String(r?.receipt?.notes || '').includes('INTERNAL') && r?.receipt?.notes === 'Payment received for invoice T-1000', r?.receipt?.notes);
    let invRow = await h.invoiceRow(inv.id);
    ok('invoice balance updated after verify (900)', Number(invRow.remaining_balance) === 900 && Number(invRow.amount_paid) === 100, JSON.stringify({ rem: invRow.remaining_balance, paid: invRow.amount_paid }));
    ok('invoice status partial', invRow.payment_status === 'partial', invRow.payment_status);
    r = await h.callVerifyPayment(a, cardId, null);
    ok('double verify rejected already_verified', r?.success === false && r?.code === 'already_verified', JSON.stringify(r));
    ok('no duplicate receipt on double verify', (await receiptCount(cardId)) === 1);

    r = await h.callVerifyPayment(a, jazzId, null);
    ok('jazzcash verified', r?.success === true && r?.payment?.status === 'verified');
    ok('jazzcash receipt method', r?.receipt?.payment_method === 'jazzcash');
    ok('jazzcash receipt omits internal notes', !String(r?.receipt?.notes || '').includes('Jazz internal'));
    invRow = await h.invoiceRow(inv.id);
    ok('invoice balance updated after jazz verify (700)', Number(invRow.remaining_balance) === 700, String(invRow.remaining_balance));
  });

  await group('4. reject workflow + permissions + validation', async () => {
    let r = await h.callRecordPayment(a, inv.id, { amount: 50, payment_method: 'bank_transfer', transaction_reference: 'BANK-REF-1' });
    bankId = r.payment.id;
    ok('bank transfer pending', r?.success === true && r?.payment?.status === 'pending');
    const rejectRes = await a.query(`update public.invoice_payments set status='rejected', admin_note='bogus transfer' where id=$1 returning status`, [bankId]);
    ok('pending payment can be rejected', rejectRes.rows[0]?.status === 'rejected', JSON.stringify(rejectRes.rows));
    r = await h.callVerifyPayment(a, bankId, null);
    ok('rejected cannot be verified', r?.success === false && r?.code === 'rejected_cannot_verify', JSON.stringify(r));
    ok('rejected has no receipt', (await receiptCount(bankId)) === 0);
    const invAfterReject = await h.invoiceRow(inv.id);
    ok('rejected payment leaves invoice balance unchanged', Number(invAfterReject.remaining_balance) === 700);

    r = await h.callRecordPayment(b, inv.id, { amount: 10, payment_method: 'cash' });
    ok('cross-account record denied without revealing invoice', r?.success === false && (r?.code === 'forbidden' || r?.code === 'not_found'), JSON.stringify(r));
    r = await h.callRecordPayment(a, inv.id, { amount: 10, payment_method: 'crypto', transaction_reference: 'X' });
    ok('invalid method rejected', r?.success === false && r?.code === 'validation', JSON.stringify(r));
    r = await h.callRecordPayment(a, inv.id, { amount: 0, payment_method: 'cash' });
    ok('zero amount rejected', r?.success === false && r?.code === 'validation');
    r = await h.callRecordPayment(a, inv.id, { amount: 999999, payment_method: 'cash' });
    ok('overpayment rejected', r?.success === false && r?.code === 'validation', JSON.stringify(r));
    r = await h.callRecordPayment(a, inv.id, { amount: 10, payment_method: 'cash', notes: 'x'.repeat(2001) });
    ok('notes > 2000 rejected', r?.success === false && r?.code === 'validation' && /notes/.test(r?.error || ''), JSON.stringify(r));

    await expectErr('notes immutable on recorded payment', /PAYMENT_INVALID.*notes/, () =>
      a.query(`update public.invoice_payments set notes='changed' where id=$1`, [cardId]));
    await expectErr('method immutable on recorded payment', /PAYMENT_INVALID/, () =>
      a.query(`update public.invoice_payments set payment_method='cash' where id=$1`, [cardId]));
  });

  await group('5. remaining methods + cash auto-confirm preserved', async () => {
    let r = await h.callRecordPayment(a, inv.id, { amount: 10, payment_method: 'cash', transaction_reference: 'CASH-1' });
    cashId = r?.payment?.id;
    ok('cash auto-confirmed and receipt generated', r?.success === true && r?.payment?.status === 'verified' && r?.receipt?.payment_method === 'cash', JSON.stringify(r));
    for (const m of ['easypaisa', 'tron', 'other']) {
      r = await h.callRecordPayment(a, inv.id, { amount: 5, payment_method: m, transaction_reference: `${m.toUpperCase()}-REF` });
      ok(`${m} recorded pending with no receipt`, r?.success === true && r?.payment?.status === 'pending' && r?.receipt === null, JSON.stringify(r));
      const v = await h.callVerifyPayment(a, r.payment.id, null);
      ok(`${m} verified with receipt method`, v?.success === true && v?.receipt?.payment_method === m, JSON.stringify(v));
    }
    const invRow = await h.invoiceRow(inv.id);
    ok('bank rejects/others all ledger-consistent', Number(invRow.remaining_balance) === 675, String(invRow.remaining_balance));
  });

  await group('6. direct DB check constraint + timezone column', async () => {
    const su = await h.su();
    // Bypass triggers only (replica) so the CHECK constraint itself is exercised.
    const probe = await h.connect();
    try {
      await probe.query('begin');
      await probe.query("set local session_replication_role = replica");
      await expectErr('CHECK rejects unsupported method on UPDATE', /invoice_payments_payment_method_check|check constraint/i, () =>
        probe.query(`update public.invoice_payments set payment_method='crypto' where id=$1`, [cashId]));
    } finally { await probe.query('rollback').catch(() => {}); await probe.end(); }
    let badTz = false;
    try {
      await su.query(`update public.business_settings set timezone=$2 where id=$1`, [h.S.A, 'x'.repeat(65)]);
    } catch (e) { badTz = /business_settings_timezone_valid|check constraint/i.test(e.message || ''); }
    ok('over-long workspace timezone rejected by CHECK', badTz === true);
    await su.query(`update public.business_settings set timezone='Asia/Karachi' where id=$1`, [h.S.A]);
    let tz = (await su.query(`select timezone from public.business_settings where id=$1`, [h.S.A])).rows[0].timezone;
    ok('valid workspace timezone persists after invalid attempt', tz === 'Asia/Karachi');
  });

  let restrictedId, pendingGuardId;
  await group('7. restricted verification RPC + direct pending->verified blocked', async () => {
    const su = await h.su();

    // Structural checks: SECURITY DEFINER only on the verification entry point,
    // fixed search_path, trusted owner, anon denied, trigger functions private.
    const meta = (await su.query(`
      select p.prosecdef,
             p.proconfig,
             r.rolname as owner,
             pg_catalog.has_function_privilege('anon','public.verify_invoice_payment(uuid,text)','EXECUTE') as anon_verify,
             pg_catalog.has_function_privilege('authenticated','public.verify_invoice_payment(uuid,text)','EXECUTE') as auth_verify,
             pg_catalog.has_function_privilege('anon','public.record_invoice_payment(uuid,jsonb)','EXECUTE') as anon_record,
             pg_catalog.has_function_privilege('authenticated','public.record_invoice_payment(uuid,jsonb)','EXECUTE') as auth_record,
             pg_catalog.has_function_privilege('authenticated','public.require_payment_verification_rpc_0010()','EXECUTE') as auth_trigger_guard,
             pg_catalog.has_function_privilege('authenticated','public.enforce_invoice_payments_guard()','EXECUTE') as auth_payment_guard
      from pg_catalog.pg_proc p
      join pg_catalog.pg_roles r on r.oid = p.proowner
      where p.oid = 'public.verify_invoice_payment(uuid,text)'::regprocedure
    `)).rows[0];
    ok('verify RPC is SECURITY DEFINER with trusted non-API owner', meta?.prosecdef === true && !['anon','authenticated','authenticator','service_role'].includes(meta?.owner), JSON.stringify(meta));
    ok('verify RPC pins search_path to pg_catalog, public, pg_temp',
      Array.isArray(meta?.proconfig) && meta.proconfig.some((c) => /search_path=.*pg_catalog.*public.*pg_temp/.test(c)), JSON.stringify(meta?.proconfig));
    ok('RPC grants: authenticated allowed; anon denied; trigger guards private',
      meta?.auth_verify === true && meta?.anon_verify === false && meta?.auth_record === true && meta?.anon_record === false && meta?.auth_trigger_guard === false && meta?.auth_payment_guard === false, JSON.stringify(meta));

    let r = await h.callRecordPayment(a, inv.id, { amount: 20, payment_method: 'bank_transfer', transaction_reference: 'RPC-ONLY-REF-1' });
    restrictedId = r?.payment?.id;
    ok('pending fixture recorded with no receipt', r?.success === true && r?.payment?.status === 'pending' && r?.receipt === null && (await receiptCount(restrictedId)) === 0, JSON.stringify(r));
    const beforeRem = Number((await h.invoiceRow(inv.id)).remaining_balance);
    const beforePaid = Number((await h.invoiceRow(inv.id)).amount_paid);

    await expectErr('authenticated owner direct pending->verified UPDATE rejected', /verify pending payments using verify_invoice_payment RPC/, () =>
      a.query(`update public.invoice_payments set status='verified' where id=$1`, [restrictedId]));
    await expectErr('direct pending->verified with forged verifier metadata rejected', /verify pending payments using verify_invoice_payment RPC/, () =>
      a.query(`update public.invoice_payments set status='verified', verified_by=auth.uid(), verified_at=now() where id=$1`, [restrictedId]));

    const svc = await h.userClient(h.U.A, { role: 'service_role' });
    try {
      await expectErr('service_role direct pending->verified UPDATE rejected', /verify pending payments using verify_invoice_payment RPC/, () =>
        svc.query(`update public.invoice_payments set status='verified' where id=$1`, [restrictedId]));
    } finally { await svc.end(); }

    let row = await h.paymentRow(restrictedId);
    const invAfterBlocked = await h.invoiceRow(inv.id);
    ok('blocked direct writes left payment pending, no receipt, ledger unchanged',
      row?.status === 'pending' && row?.verified_by === null && row?.verified_at === null
        && (await receiptCount(restrictedId)) === 0
        && Number(invAfterBlocked.remaining_balance) === beforeRem && Number(invAfterBlocked.amount_paid) === beforePaid,
      JSON.stringify({ status: row?.status, receipts: await receiptCount(restrictedId), rem: invAfterBlocked.remaining_balance }));

    r = await h.callVerifyPayment(b, restrictedId, null);
    ok('cross-account verify RPC denied as not_found', r?.success === false && r?.code === 'not_found', JSON.stringify(r));
    r = await h.callVerifyPayment(a, '00000000-0000-4000-8000-000000000999', null);
    ok('unknown payment verify RPC returns not_found', r?.success === false && r?.code === 'not_found', JSON.stringify(r));

    const noAuth = await h.userClient(null);
    try {
      r = await h.callVerifyPayment(noAuth, restrictedId, null);
      ok('verify RPC without auth.uid returns auth_required', r?.success === false && r?.code === 'auth_required', JSON.stringify(r));
    } finally { await noAuth.end(); }

    const anon = await h.userClient(null, { role: 'anon' });
    try {
      await expectErr('anon cannot execute verify RPC', /permission denied/i, () =>
        anon.query('select public.verify_invoice_payment($1,$2::text) as r', [restrictedId, null]));
      await expectErr('anon cannot execute record RPC', /permission denied/i, () =>
        anon.query("select public.record_invoice_payment($1,'{}'::jsonb) as r", [inv.id]));
      await expectErr('anon cannot execute verify-trigger helper directly', /permission denied/i, () =>
        anon.query('select public.require_payment_verification_rpc_0010()'));
    } finally { await anon.end(); }

    await expectErr('authenticated cannot execute verify-trigger helper directly', /permission denied/i, () =>
      a.query('select public.require_payment_verification_rpc_0010()'));
    await expectErr('authenticated cannot execute payment guard trigger directly', /permission denied/i, () =>
      a.query('select public.enforce_invoice_payments_guard()'));

    r = await h.callVerifyPayment(a, restrictedId, 'verified via restricted RPC');
    ok('owner verify RPC succeeds and returns verified payment + receipt', r?.success === true && r?.payment?.status === 'verified' && r?.receipt?.payment_id === restrictedId, JSON.stringify(r));
    ok('RPC receipt copies method/reference/date and not internal notes',
      r?.receipt?.payment_method === 'bank_transfer' && r?.receipt?.transaction_reference === 'RPC-ONLY-REF-1'
        && r?.receipt?.receipt_date === r?.payment?.payment_date
        && !String(r?.receipt?.notes || '').includes('INTERNAL'),
      JSON.stringify(r?.receipt));
    const invAfter = await h.invoiceRow(inv.id);
    ok('RPC verification updates invoice ledger atomically',
      Number(invAfter.remaining_balance) === beforeRem - 20 && Number(invAfter.amount_paid) === beforePaid + 20,
      JSON.stringify({ rem: invAfter.remaining_balance, paid: invAfter.amount_paid }));
    r = await h.callVerifyPayment(a, restrictedId, null);
    ok('double verify rejected as already_verified with single receipt', r?.success === false && r?.code === 'already_verified' && (await receiptCount(restrictedId)) === 1, JSON.stringify(r));
  });

  await group('8. direct-write protections for verified, pending and rejected payments', async () => {
    // Verified payments remain permanent and immutable except admin_note.
    await expectErr('verified payment status cannot be changed directly', /VERIFIED_PAYMENT_PROTECTED|PAYMENT_INVALID/, () =>
      a.query(`update public.invoice_payments set status='rejected' where id=$1`, [restrictedId]));
    await expectErr('verified payment amount is immutable', /PAYMENT_INVALID/, () =>
      a.query(`update public.invoice_payments set amount=1 where id=$1`, [restrictedId]));
    await expectErr('verified payment method is immutable', /PAYMENT_INVALID/, () =>
      a.query(`update public.invoice_payments set payment_method='cash' where id=$1`, [restrictedId]));
    await expectErr('verified payment reference is immutable', /PAYMENT_INVALID/, () =>
      a.query(`update public.invoice_payments set transaction_reference='HACKED' where id=$1`, [restrictedId]));
    await expectErr('verified payment notes are immutable', /PAYMENT_INVALID/, () =>
      a.query(`update public.invoice_payments set notes='changed' where id=$1`, [restrictedId]));
    await expectErr('verified payment cannot be deleted directly', /VERIFIED_PAYMENT_PROTECTED|only pending payments can be deleted/, () =>
      a.query(`delete from public.invoice_payments where id=$1`, [restrictedId]));
    const noteRes = await a.query(`update public.invoice_payments set admin_note='post-verification audit note' where id=$1 returning admin_note`, [restrictedId]);
    ok('verified payment allows only admin_note metadata edit', noteRes.rows[0]?.admin_note === 'post-verification audit note');

    // Pending payments: immutable financial fields, forged verifier/balance stripped.
    let r = await h.callRecordPayment(a, inv.id, { amount: 15, payment_method: 'bank_transfer', transaction_reference: 'PENDING-GUARD-REF-1' });
    pendingGuardId = r?.payment?.id;
    ok('pending guard fixture recorded', r?.success === true && r?.payment?.status === 'pending', JSON.stringify(r));
    const pendingBefore = await h.paymentRow(pendingGuardId);
    const invBefore = await h.invoiceRow(inv.id);

    for (const [label, sql] of [
      ['amount', `update public.invoice_payments set amount=1 where id=$1`],
      ['notes', `update public.invoice_payments set notes='changed' where id=$1`],
      ['method', `update public.invoice_payments set payment_method='cash' where id=$1`],
      ['date', `update public.invoice_payments set payment_date=payment_date-1 where id=$1`],
      ['reference', `update public.invoice_payments set transaction_reference='HACKED' where id=$1`],
      ['idempotency key', `update public.invoice_payments set idempotency_key='forged-key' where id=$1`],
      ['status + amount', `update public.invoice_payments set status='rejected', amount=1 where id=$1`],
    ]) {
      await expectErr(`pending payment ${label} cannot be altered directly`, /PAYMENT_INVALID/, () =>
        a.query(sql, [pendingGuardId]));
    }

    const forged = await a.query(
      `update public.invoice_payments
         set verified_by=auth.uid(), verified_at=now(),
             customer_balance_before=999, customer_balance_after=1
       where id=$1 returning status, verified_by, verified_at, customer_balance_before, customer_balance_after`,
      [pendingGuardId]
    );
    ok('direct forge of verifier/balance metadata is neutralized on pending row',
      forged.rows[0]?.status === 'pending' && forged.rows[0]?.verified_by === null && forged.rows[0]?.verified_at === null
        && Number(forged.rows[0]?.customer_balance_before) === Number(pendingBefore?.customer_balance_before)
        && Number(forged.rows[0]?.customer_balance_after) === Number(pendingBefore?.customer_balance_after),
      JSON.stringify(forged.rows[0]));

    // Direct receipt insert for a pending payment must be refused.
    await expectErr('direct receipt insert for pending payment rejected', /receipts can only be issued for verified payments/i, () =>
      a.query(
        `insert into public.payment_receipts
          (user_id,business_settings_id,invoice_id,payment_id,receipt_number,customer_name,
           amount_received,payment_method,transaction_reference,remaining_balance)
         values ($1,$2,$3,$4,'BAD-DIRECT-RCPT-1','Audit Customer',15,'bank_transfer','PENDING-GUARD-REF-1',0)`,
        [h.U.A, h.S.A, inv.id, pendingGuardId]
      ));

    // Direct non-cash INSERT cannot start verified (must use record RPC -> pending).
    await expectErr('direct INSERT of verified non-cash payment rejected', /new non-cash payments must start pending/i, () =>
      a.query(
        `insert into public.invoice_payments
          (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,
           payment_method,transaction_reference,status)
         values ($1,$2,$3,'DIRECT-BAD-VERIFIED',current_date,5,'bank_transfer','BAD-DIRECT-REF','verified')`,
        [h.U.A, h.S.A, inv.id]
      ));

    // Rejection path remains available via guarded pending -> rejected transition.
    const rej = await a.query(`update public.invoice_payments set status='rejected', admin_note='guard test reject' where id=$1 returning status, admin_note`, [pendingGuardId]);
    ok('pending -> rejected direct transition remains allowed', rej.rows[0]?.status === 'rejected' && rej.rows[0]?.admin_note === 'guard test reject', JSON.stringify(rej.rows[0]));
    ok('rejected payment has no receipt and leaves invoice unchanged',
      (await receiptCount(pendingGuardId)) === 0 && Number((await h.invoiceRow(inv.id)).remaining_balance) === Number(invBefore.remaining_balance));
    r = await h.callVerifyPayment(a, pendingGuardId, null);
    ok('rejected payment cannot be verified through RPC', r?.success === false && r?.code === 'rejected_cannot_verify', JSON.stringify(r));
    await expectErr('rejected payment cannot be reopened directly', /rejected payments cannot be re-opened/i, () =>
      a.query(`update public.invoice_payments set status='pending' where id=$1`, [pendingGuardId]));
    await expectErr('rejected payment cannot be verified directly', /verify pending payments using verify_invoice_payment RPC|rejected payments cannot be re-opened/i, () =>
      a.query(`update public.invoice_payments set status='verified' where id=$1`, [pendingGuardId]));
    await expectErr('rejected payment cannot be deleted directly', /VERIFIED_PAYMENT_PROTECTED|only pending payments can be deleted/i, () =>
      a.query(`delete from public.invoice_payments where id=$1`, [pendingGuardId]));

    // Pending direct delete is still permitted by the existing guard.
    r = await h.callRecordPayment(a, inv.id, { amount: 1, payment_method: 'bank_transfer', transaction_reference: 'PENDING-DELETE-REF-1' });
    const delId = r?.payment?.id;
    ok('delete fixture recorded pending', r?.success === true && r?.payment?.status === 'pending', JSON.stringify(r));
    const del = await a.query(`delete from public.invoice_payments where id=$1 returning id`, [delId]);
    ok('pending payment direct delete remains allowed', del.rows.length === 1 && (await h.paymentRow(delId)) === null);
  });

  await h.closeAll(a, b);
  if (h.SU) { try { await h.SU.end(); } catch {} }

  const pass = results.filter(r => r.ok).length;
  const fail = results.length - pass;
  console.log(`\nTOTAL 0010: ${pass} pass, ${fail} fail, ${results.length} checks`);
  const out = { runAt: new Date().toISOString(), pass, fail, total: results.length, results };
  fs.writeFileSync(path.join(here, 'results.json'), JSON.stringify(out, null, 2));
  process.exit(fail > 0 ? 1 : 0);
};

run().catch(e => { console.error('RUNNER CRASH:', e.stack || e.message); process.exit(1); });
