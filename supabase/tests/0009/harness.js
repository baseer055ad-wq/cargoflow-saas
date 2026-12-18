'use strict';
// Shared harness for Migration 0009 execution tests (isolated local PostgreSQL).
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');

// Connection comes from the standard PG* env vars (defaults: local embedded
// PostgreSQL test cluster socket). Override PGHOST/PGPORT/PGUSER/PGDATABASE
// to point at any dedicated throwaway PostgreSQL database.
const SOCK = process.env.PGHOST || '/private/var/folders/0y/466dmxk50vx2053k87ssbvcc0000gn/T/opencode/db-test/sock';
const PORT = Number(process.env.PGPORT || 55432);
const PGUSER = process.env.PGUSER || 'postgres';
const PGDATABASE = process.env.PGDATABASE || 'postgres';
const TESTDIR = __dirname;

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { A: uid(1), B: uid(2), C: uid(3), D: uid(4), E: uid(5), F: uid(6) };
const S = { A: sid(1), B: sid(2), C: sid(3), D: sid(4), E: sid(5), F: sid(6) };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
const num = (v) => Number(v);

const results = [];
let CURRENT_GROUP = 'setup';
let SU = null;

function record(name, ok, detail) {
  results.push({ group: CURRENT_GROUP, name, ok: !!ok, detail: detail || null });
  if (!ok) console.log(`  x FAIL [${CURRENT_GROUP}] ${name}${detail ? ' :: ' + detail : ''}`);
  else if (process.env.VERBOSE) console.log(`  . [${CURRENT_GROUP}] ${name}`);
}
function assert(name, cond, detail) { record(name, !!cond, cond ? null : detail); }
function assertEq(name, actual, expected) {
  const ok = actual === expected;
  record(name, ok, ok ? null : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertNum(name, actual, expected) {
  const ok = Math.abs(num(actual) - num(expected)) < 0.0001;
  record(name, ok, ok ? null : `expected ${expected}, got ${actual}`);
}
async function expectError(name, regex, fn) {
  try {
    await fn();
    record(name, false, 'expected an error, but statement succeeded');
  } catch (e) {
    const ok = regex.test(e.message || '');
    record(name, ok, ok ? null : `regex ${regex} did not match error: ${e.message}`);
  }
}

async function connect() {
  const c = new Client({ host: SOCK, port: PORT, user: PGUSER, database: PGDATABASE });
  await c.connect();
  return c;
}
async function su() {
  if (!SU) SU = await connect();
  return SU;
}
async function userClient(userId, opts = {}) {
  const c = await connect();
  const role = opts.role || 'authenticated';
  const claims = { role, aal: opts.aal || 'aal1' };
  if (userId) claims.sub = userId;
  await c.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
  await c.query("select set_config('request.jwt.claim.sub', $1, false)", [userId || '']);
  await c.query(`set role ${role}`);
  return c;
}
async function closeAll(...clients) {
  for (const c of clients) { try { await c.end(); } catch {} }
}

async function callEdit(c, invoiceId, rev, update, lines) {
  const { rows } = await c.query(
    'select public.update_invoice_with_lines($1,$2,$3::jsonb,$4::jsonb) as r',
    [invoiceId, rev, JSON.stringify(update || {}), JSON.stringify(lines || [])]
  );
  return rows[0].r;
}
async function callRecordPayment(c, invoiceId, payload) {
  const { rows } = await c.query(
    'select public.record_invoice_payment($1,$2::jsonb) as r',
    [invoiceId, JSON.stringify(payload)]
  );
  return rows[0].r;
}
async function callVerifyPayment(c, paymentId, note) {
  const { rows } = await c.query(
    'select public.verify_invoice_payment($1,$2::text) as r',
    [paymentId, note ?? null]
  );
  return rows[0].r;
}
async function callDeletePayment(c, paymentId) {
  const { rows } = await c.query('select public.delete_invoice_payment($1) as r', [paymentId]);
  return rows[0].r;
}
async function callCreateReceipt(c, paymentId, notes, receiptDate) {
  const { rows } = await c.query(
    'select public.create_invoice_receipt($1,$2::text,$3::date) as r',
    [paymentId, notes ?? null, receiptDate ?? null]
  );
  return rows[0].r;
}
async function nextPaymentNumber(c, settingsId) {
  const { rows } = await c.query('select public.get_next_payment_number($1) as n', [settingsId]);
  return rows[0].n;
}
async function nextReceiptNumber(c, settingsId) {
  const { rows } = await c.query('select public.get_next_receipt_number($1) as n', [settingsId]);
  return rows[0].n;
}

async function invoiceRow(id) {
  const { rows } = await (await su()).query('select * from public.sales_invoices where id=$1', [id]);
  return rows[0] || null;
}
async function invoiceLines(id) {
  const { rows } = await (await su()).query(
    'select * from public.sales_invoice_lines where invoice_id=$1 order by line_number, id', [id]
  );
  return rows;
}
async function paymentRow(id) {
  const { rows } = await (await su()).query('select * from public.invoice_payments where id=$1', [id]);
  return rows[0] || null;
}
async function receiptRows(paymentId) {
  const { rows } = await (await su()).query(
    'select * from public.payment_receipts where payment_id=$1 order by created_at', [paymentId]
  );
  return rows;
}
async function count(sql, params = []) {
  const { rows } = await (await su()).query(sql, params);
  return Number(rows[0].c);
}

function computeLine(line) {
  const q = Number(line.quantity ?? 1);
  const p = Number(line.unit_price ?? 0);
  const amount = round2(q * p);
  const dtype = line.discount_type || 'none';
  const pct = Number(line.discount_percentage ?? 0);
  const fixed = Number(line.discount_fixed ?? 0);
  let disc = 0;
  if (dtype === 'percentage') disc = round2((amount * pct) / 100);
  else if (dtype === 'fixed') disc = round2(fixed);
  const taxPct = Number(line.tax_percentage ?? 0);
  const tax = round2(((amount - disc) * taxPct) / 100);
  const total = round2(amount - disc + tax);
  return { ...line, quantity: q, unit_price: p, discount_type: dtype, discount_percentage: pct,
    discount_fixed: fixed, line_discount: disc, line_tax: tax, line_total: total, _amount: amount };
}

// Mirrors the app's INSERT path (direct authenticated writes) so existing
// invoice creation functionality is exercised by the same DB triggers.
async function makeInvoice(c, userId, settingsId, number, opts = {}) {
  const rawLines = opts.lines || [{ product_name: 'Item', quantity: 1, unit_price: 100 }];
  const lines = rawLines.map(computeLine);
  const subtotal = round2(lines.reduce((a, l) => a + l._amount, 0));
  const lineDiscounts = round2(lines.reduce((a, l) => a + l.line_discount, 0));
  const lineTaxes = round2(lines.reduce((a, l) => a + l.line_tax, 0));
  const h = opts.header || {};
  const dtype = h.discount_type || 'none';
  const dvalue = Number(h.discount_value ?? 0);
  let invoiceDiscount = 0;
  if (dtype === 'percentage') invoiceDiscount = round2((subtotal * dvalue) / 100);
  else if (dtype === 'fixed') invoiceDiscount = round2(dvalue);
  const totalDiscount = round2(lineDiscounts + invoiceDiscount);
  const delivery = Number(h.delivery_charges ?? 0);
  const additional = Number(h.additional_charges ?? 0);
  const previous = Number(h.previous_balance ?? 0);
  const amountPaid = Number(h.amount_paid ?? 0);
  const grand = round2(subtotal - totalDiscount + lineTaxes + delivery + additional);
  const remaining = round2(grand + previous - amountPaid);
  const dueDate = h.due_date ?? null;
  let status;
  if (remaining <= 0.005) status = 'paid';
  else if (amountPaid > 0) status = 'partial';
  else if (dueDate && new Date(dueDate) < new Date()) status = 'overdue';
  else status = 'unpaid';

  const payload = {
    user_id: userId,
    business_settings_id: settingsId,
    invoice_number: number,
    invoice_date: h.invoice_date || '2026-12-01',
    due_date: dueDate,
    purchase_order_ref: h.purchase_order_ref ?? null,
    currency: h.currency || 'PKR',
    exchange_rate: h.exchange_rate ?? 1,
    customer_id: h.customer_id ?? null,
    customer_name: h.customer_name || 'Test Customer',
    customer_company_name: h.customer_company_name ?? null,
    customer_address: h.customer_address ?? null,
    customer_phone: h.customer_phone ?? null,
    customer_email: h.customer_email ?? null,
    customer_reference: h.customer_reference ?? null,
    payment_terms: h.payment_terms ?? null,
    payment_status: status,
    subtotal,
    discount_type: dtype,
    discount_value: dvalue,
    total_discount: totalDiscount,
    total_tax: lineTaxes,
    delivery_charges: delivery,
    additional_charges: additional,
    grand_total: grand,
    amount_paid: amountPaid,
    remaining_balance: remaining,
    previous_balance: previous,
    template_id: h.template_id || 'standard',
    terms_conditions: h.terms_conditions ?? null,
    notes: h.notes ?? null,
    is_draft: h.is_draft ?? false,
    is_archived: h.is_archived ?? false,
  };
  const cols = Object.keys(payload);
  const vals = cols.map((k) => payload[k]);
  const ph = cols.map((_, i) => `$${i + 1}`).join(',');
  // v4 requires at least one line per invoice at COMMIT (deferred constraint
  // trigger on sales_invoices INSERT), so header + lines must share one
  // transaction just like the atomic creation RPC / API path.
  await c.query('begin');
  let inv;
  let insertedLines = [];
  try {
    const { rows } = await c.query(
      `insert into public.sales_invoices (${cols.join(',')}) values (${ph}) returning *`, vals
    );
    inv = rows[0];
    if (lines.length) {
      const lineVals = [];
      const linePh = [];
      lines.forEach((l, i) => {
        const base = i * 17;
        linePh.push('(' + Array.from({ length: 17 }, (_, k) => `$${base + k + 1}`).join(',') + ')');
        lineVals.push(
          inv.id, i + 1, l.product_id ?? null, l.product_name, l.description ?? null, l.sku ?? null,
          l.barcode ?? null, l.quantity, l.unit || 'PCS', l.unit_price, l.discount_type,
          l.discount_percentage, l.discount_fixed, l.line_discount, l.tax_percentage ?? 0, l.line_tax, l.line_total
        );
      });
      const lineCols = [
        'invoice_id', 'line_number', 'product_id', 'product_name', 'description', 'sku', 'barcode',
        'quantity', 'unit', 'unit_price', 'discount_type', 'discount_percentage', 'discount_fixed',
        'line_discount', 'tax_percentage', 'line_tax', 'line_total',
      ];
      insertedLines = (await c.query(
        `insert into public.sales_invoice_lines (${lineCols.join(',')}) values ${linePh.join(',')} returning *`,
        lineVals
      )).rows;
    }
    await c.query('commit');
  } catch (e) {
    try { await c.query('rollback'); } catch {}
    throw e;
  }
  return { invoice: inv, lines: insertedLines };
}

// Seed fixtures with triggers disabled (superuser, local isolated test DB only).
async function seedInvoiceReplica(userId, settingsId, number, opts = {}) {
  const c = await su();
  const grand = Number(opts.grand ?? 100);
  const lines = opts.lines || [{ product_name: 'Seed Item', quantity: 1, unit_price: grand }];
  const subtotal = opts.subtotal ?? grand;
  await c.query('begin');
  try {
    await c.query("set local session_replication_role = replica");
    const inv = (await c.query(
      `insert into public.sales_invoices
        (user_id,business_settings_id,invoice_number,invoice_date,due_date,customer_name,payment_status,
         subtotal,grand_total,amount_paid,remaining_balance,previous_balance,notes,revision)
       values ($1,$2,$3,'2026-12-01',null,$4,$5,$6,$7,$8,$9,0,$10,1) returning *`,
      [userId, settingsId, number, opts.customer_name || 'Seed Customer', opts.status || 'unpaid',
       subtotal, grand, opts.amount_paid ?? 0, opts.remaining ?? grand, opts.notes ?? null]
    )).rows[0];
    let n = 1;
    for (const l of lines) {
      await c.query(
        `insert into public.sales_invoice_lines
          (invoice_id,line_number,product_name,quantity,unit_price,line_total)
         values ($1,$2,$3,$4,$5,$6)`,
        [inv.id, n++, l.product_name, l.quantity, l.unit_price, l.line_total ?? round2(l.quantity * l.unit_price)]
      );
    }
    await c.query('commit');
    return inv;
  } catch (e) { await c.query('rollback'); throw e; }
}

async function waitForLock(match, timeoutMs = 4000) {
  const c = await su();
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { rows } = await c.query(
      `select count(*)::int as c from pg_stat_activity
       where state='active' and wait_event_type='Lock' and query ilike $1`,
      [`%${match}%`]
    );
    if (rows[0].c > 0) return true;
    await sleep(50);
  }
  return false;
}

async function runGroup(name, fn) {
  CURRENT_GROUP = name;
  console.log(`\n== ${name} ==`);
  try {
    await fn();
  } catch (e) {
    record(`${name}: group crashed`, false, e.stack || e.message);
  }
}

async function finish() {
  if (SU) { try { await SU.end(); } catch {} SU = null; }
  const byGroup = {};
  for (const r of results) {
    byGroup[r.group] = byGroup[r.group] || { pass: 0, fail: 0 };
    if (r.ok) byGroup[r.group].pass++; else byGroup[r.group].fail++;
  }
  console.log('\n================ SUMMARY ================');
  for (const [g, s] of Object.entries(byGroup)) console.log(`${g}: ${s.pass} pass, ${s.fail} fail`);
  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  console.log(`TOTAL: ${pass} pass, ${fail} fail, ${results.length} checks`);
  const out = {
    runAt: new Date().toISOString(),
    postgres: (await (async () => {
      try { const c = await connect(); const v = (await c.query('select version()')).rows[0].version; await c.end(); return v; }
      catch { return 'unknown'; }
    })()),
    pass, fail, total: results.length, byGroup, results,
  };
  fs.writeFileSync(path.join(TESTDIR, 'results.json'), JSON.stringify(out, null, 2));
  console.log('Results written to results.json');
  if (fail > 0) process.exitCode = 1;
}

module.exports = {
  SOCK, PORT, TESTDIR, U, S, sleep, round2, num,
  record, assert, assertEq, assertNum, expectError,
  connect, su, userClient, closeAll,
  callEdit, callRecordPayment, callVerifyPayment, callDeletePayment, callCreateReceipt,
  nextPaymentNumber, nextReceiptNumber,
  invoiceRow, invoiceLines, paymentRow, receiptRows, count,
  computeLine, makeInvoice, seedInvoiceReplica, waitForLock, runGroup, finish,
  get results() { return results; },
};
