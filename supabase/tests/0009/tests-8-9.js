'use strict';
const h = require('./harness');
const { U, S, assert, assertEq, assertNum, expectError, runGroup, closeAll } = h;
const { ctx } = require('./setup');

async function seedCWithPayments() {
  const su = await h.su();
  await su.query('begin');
  try {
    await su.query("set local session_replication_role = replica");
    const inv = (await su.query(
      `insert into public.sales_invoices
        (user_id,business_settings_id,invoice_number,invoice_date,customer_name,payment_status,
         subtotal,grand_total,amount_paid,remaining_balance,previous_balance,notes,revision)
       values ($1,$2,'T8-INV-C','2026-12-01','C Customer','partial',100,100,30,70,0,'C invoice',1)
       returning *`, [U.C, S.C]
    )).rows[0];
    const line = (await su.query(
      `insert into public.sales_invoice_lines (invoice_id,line_number,product_name,quantity,unit_price,line_total)
       values ($1,1,'C item',1,100,100) returning *`, [inv.id]
    )).rows[0];
    const pending = (await su.query(
      `insert into public.invoice_payments
        (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status)
       values ($1,$2,$3,'PAY-70001','2026-12-01',20,'bank_transfer','pending') returning *`,
      [U.C, S.C, inv.id]
    )).rows[0];
    const verified = (await su.query(
      `insert into public.invoice_payments
        (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status,
         verified_by,verified_at,customer_balance_before,customer_balance_after)
       values ($1,$2,$3,'PAY-70002','2026-12-01',30,'cash','verified',$1,now(),100,70) returning *`,
      [U.C, S.C, inv.id]
    )).rows[0];
    await su.query(
      `insert into public.payment_receipts
        (user_id,business_settings_id,invoice_id,payment_id,receipt_number,receipt_date,customer_name,
         amount_received,payment_method,remaining_balance)
       values ($1,$2,$3,$4,'RCT-70001','2026-12-01','C Customer',30,'cash',70)`,
      [U.C, S.C, inv.id, verified.id]
    );
    await su.query('commit');
    return { inv, line, pending, verified };
  } catch (e) { await su.query('rollback'); throw e; }
}

async function run() {
  // -------------------------------------------------------------------------
  await runGroup('8. unsubscribed / expired / cross-account / admin MFA', async () => {
    const a = await h.userClient(U.A);
    const b = await h.userClient(U.B);
    const c = await h.userClient(U.C);
    const d = await h.userClient(U.D);
    const eAal1 = await h.userClient(U.E, { aal: 'aal1' });
    const eAal2 = await h.userClient(U.E, { aal: 'aal2' });
    const f = await h.userClient(U.F);
    const service = await h.userClient(null, { role: 'service_role' });
    const su = await h.su();
    try {
      const cFix = await seedCWithPayments();
      const invD = await h.seedInvoiceReplica(U.D, S.D, 'T8-INV-D', { grand: 100 });
      const invE = await h.seedInvoiceReplica(U.E, S.E, 'T8-INV-E', { grand: 100 });
      const invF = await h.seedInvoiceReplica(U.F, S.F, 'T8-INV-F', { grand: 100 });
      ctx.invoices.c = cFix.inv.id;
      ctx.invoices.e = invE.id;

      // Expired subscription (C)
      let r = await c.query('select public.has_active_subscription() as v');
      assert('expired C: has_active_subscription false', r.rows[0].v === false);
      r = await h.callEdit(c, cFix.inv.id, 1, { notes: 'expired edit' }, [
        { product_name: 'C item', quantity: 1, unit_price: 120 },
      ]);
      assert('expired C: RPC edit blocked', r.success === false && r.code === 'subscription_required', JSON.stringify(r));
      await expectError('expired C: direct invoice INSERT blocked', /SUBSCRIPTION_REQUIRED/, () => c.query(
        `insert into public.sales_invoices
          (user_id,business_settings_id,invoice_number,customer_name,subtotal,grand_total,remaining_balance,payment_status)
         values ($1,$2,'T8-C-NEW','C',50,50,50,'unpaid')`, [U.C, S.C]
      ));
      await expectError('expired C: direct invoice UPDATE blocked', /SUBSCRIPTION_REQUIRED/, () => c.query(
        `update public.sales_invoices set notes='hack' where id=$1`, [cFix.inv.id]
      ));
      await expectError('expired C: direct line INSERT blocked', /SUBSCRIPTION_REQUIRED/, () => c.query(
        `insert into public.sales_invoice_lines
          (invoice_id,line_number,product_name,quantity,unit_price,line_total)
         values ($1,2,'hack',1,1,1)`, [cFix.inv.id]
      ));
      await expectError('expired C: direct line UPDATE blocked', /SUBSCRIPTION_REQUIRED/, () => c.query(
        `update public.sales_invoice_lines set unit_price=1 where id=$1`, [cFix.line.id]
      ));
      await expectError('expired C: direct line DELETE blocked', /SUBSCRIPTION_REQUIRED/, () => c.query(
        `delete from public.sales_invoice_lines where id=$1`, [cFix.line.id]
      ));
      await expectError('expired C: direct invoice DELETE blocked', /SUBSCRIPTION_REQUIRED/, () => c.query(
        `delete from public.sales_invoices where id=$1`, [cFix.inv.id]
      ));
      await expectError('expired C: direct payment INSERT blocked', /SUBSCRIPTION_REQUIRED/, () => c.query(
        `insert into public.invoice_payments
          (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status)
         values ($1,$2,$3,'PAY-70003','2026-12-02',5,'bank_transfer','pending')`, [U.C, S.C, cFix.inv.id]
      ));
      r = await h.callRecordPayment(c, cFix.inv.id, { amount: '5', payment_method: 'cash' });
      assert('expired C: RPC payment blocked', r.success === false && r.code === 'subscription_required', JSON.stringify(r));
      r = await h.callVerifyPayment(c, cFix.pending.id, null);
      assert('expired C: RPC verification blocked', r.success === false && r.code === 'subscription_required', JSON.stringify(r));
      r = await h.callDeletePayment(c, cFix.pending.id);
      assert('expired C: RPC payment delete blocked', r.success === false && r.code === 'subscription_required', JSON.stringify(r));
      r = await h.callCreateReceipt(c, cFix.verified.id, 'x', null);
      assert('expired C: RPC receipt creation blocked', r.success === false && r.code === 'subscription_required', JSON.stringify(r));
      let invC = await h.invoiceRow(cFix.inv.id);
      assertEq('expired C: invoice unchanged after blocked RPC edit', invC.notes, 'C invoice');
      assertEq('expired C: pending payment remains', (await h.paymentRow(cFix.pending.id)).status, 'pending');
      assertEq('expired C: verified payment remains', (await h.paymentRow(cFix.verified.id)).status, 'verified');

      // Unsubscribed (D) + pending subscription payment only (F)
      r = await h.callEdit(d, invD.id, 1, { notes: 'd edit' }, [
        { product_name: 'Seed Item', quantity: 1, unit_price: 100 },
      ]);
      assert('unsubscribed D: RPC edit blocked', r.success === false && r.code === 'subscription_required', JSON.stringify(r));
      await expectError('unsubscribed D: direct invoice INSERT blocked', /SUBSCRIPTION_REQUIRED/, () => d.query(
        `insert into public.sales_invoices
          (user_id,business_settings_id,invoice_number,customer_name,subtotal,grand_total,remaining_balance,payment_status)
         values ($1,$2,'T8-D-NEW','D',50,50,50,'unpaid')`, [U.D, S.D]
      ));
      r = await h.callEdit(f, invF.id, 1, { notes: 'f edit' }, [
        { product_name: 'Seed Item', quantity: 1, unit_price: 100 },
      ]);
      assert('pending-subscription F: RPC edit returns subscription_pending',
        r.success === false && r.code === 'subscription_pending', JSON.stringify(r));

      // Cross-account (B -> A)
      const invA8 = (await h.makeInvoice(a, U.A, S.A, 'T8-INV-A', {
        lines: [{ product_name: 'A item', quantity: 1, unit_price: 100 }],
        header: { notes: 'A invoice' },
      })).invoice;
      const invB8 = (await h.makeInvoice(b, U.B, S.B, 'T8-INV-B', {
        lines: [{ product_name: 'B item', quantity: 1, unit_price: 100 }],
        header: { notes: 'B invoice' },
      })).invoice;
      const pendA8 = await h.callRecordPayment(a, invA8.id, {
        amount: '20', payment_method: 'bank_transfer', payment_date: '2026-12-16', transaction_reference: 'A8-PEND',
      });
      assert('A pending payment for cross-account fixture', pendA8.success === true, JSON.stringify(pendA8));
      let n = await b.query('select count(*)::int as c from public.sales_invoices where id=$1', [invA8.id]);
      assertEq('B cannot SELECT A invoice (RLS)', n.rows[0].c, 0);
      n = await b.query('select count(*)::int as c from public.invoice_payments where id=$1', [ctx.payments.t5_1]);
      assertEq('B cannot SELECT A payment (RLS)', n.rows[0].c, 0);
      r = await h.callEdit(b, invA8.id, 1, { notes: 'hack' }, [
        { product_name: 'B item', quantity: 1, unit_price: 1 },
      ]);
      assert('B RPC edit of A invoice returns not_found', r.success === false && r.code === 'not_found', JSON.stringify(r));
      r = await h.callRecordPayment(b, invA8.id, { amount: '1', payment_method: 'cash' });
      assert('B RPC payment on A invoice returns not_found', r.success === false && r.code === 'not_found', JSON.stringify(r));
      r = await h.callVerifyPayment(b, ctx.payments.t5_1, null);
      assert('B RPC verify of A payment returns not_found', r.success === false && r.code === 'not_found', JSON.stringify(r));
      r = await h.callDeletePayment(b, pendA8.payment.id);
      assert('B RPC delete of A pending payment returns not_found', r.success === false && r.code === 'not_found', JSON.stringify(r));
      r = await h.callCreateReceipt(b, ctx.payments.t5_1, 'x', null);
      assert('B RPC receipt for A payment returns not_found', r.success === false && r.code === 'not_found', JSON.stringify(r));
      let u = await b.query(`update public.sales_invoices set notes='hacked' where id=$1`, [invA8.id]);
      assertEq('B direct UPDATE of A invoice affects 0 rows', u.rowCount, 0);
      u = await b.query(`delete from public.sales_invoices where id=$1`, [invA8.id]);
      assertEq('B direct DELETE of A invoice affects 0 rows', u.rowCount, 0);
      await expectError('B direct line INSERT for A invoice blocked', /FORBIDDEN|row-level security/, () => b.query(
        `insert into public.sales_invoice_lines
          (invoice_id,line_number,product_name,quantity,unit_price,line_total)
         values ($1,2,'hack',1,1,1)`, [invA8.id]
      ));
      await expectError('B direct payment INSERT against A invoice blocked', /FORBIDDEN/, () => b.query(
        `insert into public.invoice_payments
          (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status)
         values ($1,$2,$3,'PAY-88888','2026-12-16',10,'bank_transfer','pending')`,
        [U.B, S.B, invA8.id]
      ));
      let invA8Row = await h.invoiceRow(invA8.id);
      assertEq('A invoice unchanged after B attempts', invA8Row.notes, 'A invoice');
      assertNum('A invoice grand unchanged after B attempts', invA8Row.grand_total, 100);
      assertEq('A pending payment still pending after B attempts', (await h.paymentRow(pendA8.payment.id)).status, 'pending');

      // B may not reference A's customer or product from its own edit
      r = await h.callEdit(b, invB8.id, 1, { customer_id: ctx.custA.id }, [
        { product_name: 'B item', quantity: 1, unit_price: 100 },
      ]);
      assert('B edit rejected A customer_id', r.success === false && r.code === 'validation', JSON.stringify(r));
      r = await h.callEdit(b, invB8.id, 1, {}, [
        { product_name: 'Hack', quantity: 1, unit_price: 10, product_id: ctx.prodA.id },
      ]);
      assert('B edit rejected A product_id', r.success === false && r.code === 'validation', JSON.stringify(r));
      invA8Row = await h.invoiceRow(invB8.id);
      assertEq('B invoice revision unchanged after rejected ownership refs', invA8Row.revision, 1);
      r = await h.callEdit(b, invB8.id, 1, { notes: 'B valid edit' }, [
        { product_name: 'B item', quantity: 1, unit_price: 100 },
      ]);
      assert('B can still edit own invoice', r.success === true && r.revision === 2, JSON.stringify(r));

      // Admin MFA (E, no subscription): aal1 blocked, aal2 allowed
      let ea = await eAal1.query('select public.is_verified_admin() as v, public.has_active_subscription() as s');
      assert('admin E aal1: is_verified_admin false', ea.rows[0].v === false);
      assert('admin E aal1: no active subscription', ea.rows[0].s === false);
      r = await h.callEdit(eAal1, invE.id, 1, { notes: 'aal1 edit' }, [
        { product_name: 'Seed Item', quantity: 1, unit_price: 120 },
      ]);
      assert('admin E aal1: RPC edit blocked', r.success === false && r.code === 'subscription_required', JSON.stringify(r));
      await expectError('admin E aal1: direct invoice INSERT blocked', /SUBSCRIPTION_REQUIRED/, () => eAal1.query(
        `insert into public.sales_invoices
          (user_id,business_settings_id,invoice_number,customer_name,subtotal,grand_total,remaining_balance,payment_status)
         values ($1,$2,'T8-E-AAL1','E',50,50,50,'unpaid')`, [U.E, S.E]
      ));
      ea = await eAal2.query('select public.is_verified_admin() as v');
      assert('admin E aal2: is_verified_admin true', ea.rows[0].v === true);
      r = await h.callEdit(eAal2, invE.id, 1, { notes: 'admin mfa edit' }, [
        { product_name: 'Seed Item', quantity: 1, unit_price: 120 },
      ]);
      assert('admin E aal2: RPC edit allowed without subscription', r.success === true && r.revision === 2, JSON.stringify(r));
      let invERow = await h.invoiceRow(invE.id);
      assertNum('admin E aal2: edit applied grand 120', invERow.grand_total, 120);
      r = await h.callRecordPayment(eAal2, invE.id, {
        amount: '20', payment_method: 'cash', payment_date: '2026-12-18', transaction_reference: 'ADMIN-CASH',
      });
      assert('admin E aal2: cash payment allowed without subscription', r.success === true, JSON.stringify(r));
      invERow = await h.invoiceRow(invE.id);
      assertNum('admin E aal2: payment applied amount_paid 20', invERow.amount_paid, 20);
      // v4 requires at least one line at COMMIT; insert header + line atomically.
      await eAal2.query('begin');
      let ins;
      try {
        ins = await eAal2.query(
          `insert into public.sales_invoices
            (user_id,business_settings_id,invoice_number,customer_name,subtotal,grand_total,remaining_balance,payment_status)
           values ($1,$2,'T8-E-AAL2','E',50,50,50,'unpaid') returning id`, [U.E, S.E]
        );
        await eAal2.query(
          `insert into public.sales_invoice_lines
            (invoice_id,line_number,product_name,quantity,unit_price,line_total)
           values ($1,1,'E item',1,50,50)`, [ins.rows[0].id]
        );
        await eAal2.query('commit');
      } catch (e) {
        try { await eAal2.query('rollback'); } catch {}
        throw e;
      }
      assertEq('admin E aal2: direct invoice INSERT allowed', ins.rowCount, 1);

      // service_role server path: no auth.uid but trusted API context.
      // invA8 has a pending payment (frozen by v3), so exercise the bypass on
      // invB8, which has no pending payments (currently revision 2).
      r = await h.callEdit(service, invB8.id, 2, { notes: 'service edit' }, [
        { product_name: 'B item', quantity: 1, unit_price: 100 },
      ]);
      assert('service_role: RPC edit allowed', r.success === true && r.revision === 3, JSON.stringify(r));
      assertEq('service_role: edit persisted', (await h.invoiceRow(invB8.id)).notes, 'service edit');
      r = await h.callEdit(service, invA8.id, 1, { notes: 'service edit pending' }, [
        { product_name: 'A item', quantity: 1, unit_price: 100 },
      ]);
      assert('service_role: RPC edit still respects pending-payment lock',
        r.success === false && r.code === 'pending_payment_lock', JSON.stringify(r));
      r = await h.callDeletePayment(a, pendA8.payment.id);
      assert('A can delete own pending payment after cross-account tests', r.success === true, JSON.stringify(r));
    } finally { await closeAll(a, b, c, d, eAal1, eAal2, f, service); }
  });

  // -------------------------------------------------------------------------
  await runGroup('9. existing functionality + validation corrections + rounding', async () => {
    const a = await h.userClient(U.A);
    const b = await h.userClient(U.B);
    try {
      // Existing creation flow (mirrors /api/business/invoices POST)
      const settings = (await a.query(
        'select invoice_prefix, invoice_counter from public.business_settings where id=$1', [S.A]
      )).rows[0];
      const invoiceNumber = `${settings.invoice_prefix}-${String(settings.invoice_counter + 1).padStart(5, '0')}`;
      const made = await h.makeInvoice(a, U.A, S.A, invoiceNumber, {
        lines: [
          { product_name: 'Created line 1', quantity: 2, unit_price: 100 },
          { product_name: 'Created line 2', quantity: 1, unit_price: 50 },
        ],
        header: { notes: 'Created like app', due_date: '2027-03-01' },
      });
      assertEq('existing create flow: invoice inserted', made.invoice.revision, 1);
      assertEq('existing create flow: invoice number', made.invoice.invoice_number, invoiceNumber);
      assertEq('existing create flow: payment_status unpaid', made.invoice.payment_status, 'unpaid');
      assertNum('existing create flow: grand 250', made.invoice.grand_total, 250);
      assertNum('existing create flow: remaining 250', made.invoice.remaining_balance, 250);
      assertEq('existing create flow: 2 lines inserted', (await h.invoiceLines(made.invoice.id)).length, 2);
      await a.query('update public.business_settings set invoice_counter=$1 where id=$2',
        [settings.invoice_counter + 1, S.A]);
      const counter = (await a.query('select invoice_counter from public.business_settings where id=$1', [S.A])).rows[0];
      assertEq('existing create flow: invoice counter incremented', counter.invoice_counter, settings.invoice_counter + 1);

      // Existing numbering helpers remain callable by authenticated
      const np = await h.nextPaymentNumber(a, S.A);
      const nr = await h.nextReceiptNumber(a, S.A);
      assert('get_next_payment_number callable + format', /^PAY-\d{5}$/.test(np), np);
      assert('get_next_receipt_number callable + format', /^RCT-\d{5}$/.test(nr), nr);

      // Schema fact: payment_receipts has no status column
      const statusCol = await h.count(
        `select count(*) as c from information_schema.columns
         where table_schema='public' and table_name='payment_receipts' and column_name='status'`);
      assertEq('payment_receipts has NO status column', statusCol, 0);
      const inv5Receipts = await h.receiptRows(ctx.payments.t5_1);
      assertEq('verified payment receipt exists (existence == issued)', inv5Receipts.length, 1);
      assert('receipt rows expose no status field', !Object.prototype.hasOwnProperty.call(inv5Receipts[0], 'status'));
      const ownerReceipts = await a.query('select count(*)::int as c from public.payment_receipts where invoice_id=$1', [ctx.invoices.t5]);
      const otherReceipts = await b.query('select count(*)::int as c from public.payment_receipts where invoice_id=$1', [ctx.invoices.t5]);
      assertEq('owner can retrieve receipts for invoice', ownerReceipts.rows[0].c, 3);
      assertEq('other tenant cannot retrieve receipts (RLS)', otherReceipts.rows[0].c, 0);

      // Archive/unarchive path used by the PATCH route
      let u = await a.query(`update public.sales_invoices set is_archived=true where id=$1 returning is_archived`, [ctx.invoices.t1]);
      assertEq('archive invoice (DB path) allowed', u.rows[0].is_archived, true);
      u = await a.query(`update public.sales_invoices set is_archived=false where id=$1 returning is_archived`, [ctx.invoices.t1]);
      assertEq('unarchive invoice (DB path) allowed', u.rows[0].is_archived, false);

      // Validation corrections on a dedicated invoice
      const inv9 = (await h.makeInvoice(a, U.A, S.A, 'T9-INV-001', {
        lines: [{ product_name: 'Base', quantity: 1, unit_price: 100 }],
        header: { notes: 'Validation base' },
      })).invoice;
      ctx.invoices.t9 = inv9.id;
      const roundLines = [
        { product_name: 'Round A', quantity: 3, unit_price: 33.3333, discount_type: 'percentage', discount_percentage: 12.5, tax_percentage: 8.25 },
        { product_name: 'Round B', quantity: 1.5, unit_price: 19.99, discount_type: 'fixed', discount_fixed: 5, tax_percentage: 17.5 },
      ];
      let r = await h.callEdit(a, inv9.id, 1, {
        discount_type: 'percentage', discount_value: '10',
        delivery_charges: '7.25', additional_charges: '2.10', notes: 'Rounding test',
      }, roundLines);
      assert('rounding edit succeeds', r.success === true, JSON.stringify(r));
      let inv9Row = await h.invoiceRow(inv9.id);
      let lines9 = await h.invoiceLines(inv9.id);
      assertNum('rounding: subtotal 129.99', inv9Row.subtotal, 129.99);
      assertNum('rounding: total_discount 30.50', inv9Row.total_discount, 30.50);
      assertNum('rounding: total_tax 11.59', inv9Row.total_tax, 11.59);
      assertNum('rounding: grand_total 120.43', inv9Row.grand_total, 120.43);
      assertNum('rounding: remaining 120.43', inv9Row.remaining_balance, 120.43);
      assertEq('rounding: revision 2', inv9Row.revision, 2);
      assertEq('rounding: 2 lines persisted', lines9.length, 2);
      if (lines9.length === 2) {
        assertNum('round line 1 amount/discount 12.50', lines9[0].line_discount, 12.50);
        assertNum('round line 1 tax 7.22', lines9[0].line_tax, 7.22);
        assertNum('round line 1 total 94.72', lines9[0].line_total, 94.72);
        assertNum('round line 2 amount derived discount 5.00', lines9[1].line_discount, 5.00);
        assertNum('round line 2 tax 4.37', lines9[1].line_tax, 4.37);
        assertNum('round line 2 total 29.36', lines9[1].line_total, 29.36);
      }
      const sums = (await (await h.su()).query(
        `select coalesce(sum(line_total),0) as total from public.sales_invoice_lines where invoice_id=$1`,
        [inv9.id]
      )).rows[0];
      assertNum('rounding: sum(persisted line_total) = 124.08', sums.total, 124.08);
      assertNum('rounding: grand_total = lines_total - invoice_discount + charges',
        inv9Row.grand_total, 124.08 - 13.00 + 7.25 + 2.10);
      const baselineIds = lines9.map((l) => l.id);

      const failCases = [
        ['excessive fixed invoice discount rejected (not capped)', { discount_type: 'fixed', discount_value: '200' }, roundLines, /Invoice fixed discount/],
        ['NaN invoice discount rejected', { discount_type: 'percentage', discount_value: 'NaN' }, roundLines, /finite/],
        ['Infinity delivery charge rejected', { delivery_charges: 'Infinity' }, roundLines, /finite/],
        ['unsupported currency rejected', { currency: 'JPY' }, roundLines, /Unsupported currency/],
        ['empty currency rejected', { currency: '' }, roundLines, /currency cannot be cleared/],
        ['line fixed discount > amount rejected', {}, [{ product_name: 'X', quantity: 1, unit_price: 10, discount_type: 'fixed', discount_fixed: 11 }], /fixed discount/],
        ['line percentage > 100 rejected', {}, [{ product_name: 'X', quantity: 1, unit_price: 10, discount_type: 'percentage', discount_percentage: 101 }], /percentage discount/],
        ['line tax > 100 rejected', {}, [{ product_name: 'X', quantity: 1, unit_price: 10, tax_percentage: 101 }], /tax percentage/],
        ['zero quantity rejected', {}, [{ product_name: 'X', quantity: 0, unit_price: 10 }], /quantity/],
        ['negative price rejected', {}, [{ product_name: 'X', quantity: 1, unit_price: -1 }], /unit_price/],
        ['NaN quantity rejected', {}, [{ product_name: 'X', quantity: 'NaN', unit_price: 10 }], /finite/],
        ['Infinity unit_price rejected', {}, [{ product_name: 'X', quantity: 1, unit_price: 'Infinity' }], /finite/],
        ['negative fixed line discount rejected', {}, [{ product_name: 'X', quantity: 1, unit_price: 10, discount_type: 'fixed', discount_fixed: -1 }], /fixed discount/],
        ['missing product_name rejected', {}, [{ quantity: 1, unit_price: 10 }], /product_name/],
        ['empty lines rejected', {}, [], /At least one line/],
      ];
      for (const [label, update, lines, regex] of failCases) {
        const bad = await h.callEdit(a, inv9.id, 2, update, lines);
        const ok = bad.success === false && bad.code === 'validation' && regex.test(bad.error || '');
        assert(label, ok, JSON.stringify(bad));
      }
      inv9Row = await h.invoiceRow(inv9.id);
      lines9 = await h.invoiceLines(inv9.id);
      assertEq('validation failures left revision unchanged', inv9Row.revision, 2);
      assertEq('validation failures left notes unchanged', inv9Row.notes, 'Rounding test');
      assertNum('validation failures left grand_total unchanged', inv9Row.grand_total, 120.43);
      assert('validation failures left line IDs unchanged',
        JSON.stringify(lines9.map((l) => l.id)) === JSON.stringify(baselineIds));
      assertNum('no partial line replacement happened', lines9.length, 2);

      // Lowercase supported currency is normalized, not rejected
      r = await h.callEdit(a, inv9.id, 2, { currency: 'usd' }, roundLines);
      assert('lowercase supported currency accepted', r.success === true && r.invoice.currency === 'USD', JSON.stringify(r));

      // 100% fixed invoice discount on a positive subtotal is valid (zero invoice)
      const inv9d = (await h.makeInvoice(a, U.A, S.A, 'T9-INV-002', {
        lines: [{ product_name: 'Zero', quantity: 1, unit_price: 100 }],
      })).invoice;
      r = await h.callEdit(a, inv9d.id, 1, { discount_type: 'fixed', discount_value: '100' }, [
        { product_name: 'Zero', quantity: 1, unit_price: 100 },
      ]);
      assert('100% fixed invoice discount accepted', r.success === true, JSON.stringify(r));
      inv9Row = await h.invoiceRow(inv9d.id);
      assertNum('100% fixed discount: grand_total 0', inv9Row.grand_total, 0);
      assertNum('100% fixed discount: remaining 0', inv9Row.remaining_balance, 0);
      assertEq('100% fixed discount: status paid', inv9Row.payment_status, 'paid');

      // Existing delete behavior: invoice with a pending payment can be deleted
      const inv9b = (await h.makeInvoice(a, U.A, S.A, 'T9-INV-003', {
        lines: [{ product_name: 'Delete me', quantity: 1, unit_price: 80 }],
      })).invoice;
      const pend9b = await h.callRecordPayment(a, inv9b.id, {
        amount: '20', payment_method: 'bank_transfer', payment_date: '2026-12-17', transaction_reference: 'DEL9B',
      });
      assert('pending payment for delete test recorded', pend9b.success === true, JSON.stringify(pend9b));
      const del = await a.query('delete from public.sales_invoices where id=$1 returning id', [inv9b.id]);
      assertEq('invoice delete with only pending payment allowed', del.rowCount, 1);
      assert('deleted invoice gone', (await h.invoiceRow(inv9b.id)) === null);
      assertEq('deleted invoice lines gone', (await h.invoiceLines(inv9b.id)).length, 0);
      assert('deleted invoice pending payment gone', (await h.paymentRow(pend9b.payment.id)) === null);
      assertEq('deleted invoice produced no receipt', await h.count(
        'select count(*) as c from public.payment_receipts where invoice_id=$1', [inv9b.id]), 0);
    } finally { await closeAll(a, b); }
  });
}

module.exports = { run, seedCWithPayments };
