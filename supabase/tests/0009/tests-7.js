'use strict';
const h = require('./harness');
const { U, S, assert, assertEq, assertNum, expectError, runGroup, closeAll } = h;
const { ctx } = require('./setup');

async function run() {
  await runGroup('7. direct INSERT/UPDATE/DELETE protections', async () => {
    const a = await h.userClient(U.A);
    const b = await h.userClient(U.B);
    const su = await h.su();
    try {
      const inv5 = await h.invoiceRow(ctx.invoices.t5);
      const lines5 = await h.invoiceLines(ctx.invoices.t5);
      const line5 = lines5[0];
      const pay5 = await h.paymentRow(ctx.payments.t5_1);
      const receipts5 = await h.receiptRows(ctx.payments.t5_1);
      const rcpt5 = receipts5[0];

      await expectError('settled: direct line INSERT blocked', /SETTLED_INVOICE_PROTECTED/, () => a.query(
        `insert into public.sales_invoice_lines
          (invoice_id,line_number,product_name,quantity,unit_price,line_total)
         values ($1,99,'Hack line',1,1,1)`, [inv5.id]
      ));
      await expectError('settled: direct line UPDATE blocked', /SETTLED_INVOICE_PROTECTED/, () => a.query(
        `update public.sales_invoice_lines set unit_price=1 where id=$1`, [line5.id]
      ));
      await expectError('settled: direct line DELETE blocked', /SETTLED_INVOICE_PROTECTED/, () => a.query(
        `delete from public.sales_invoice_lines where id=$1`, [line5.id]
      ));
      await expectError('settled: direct invoice DELETE blocked', /SETTLED_INVOICE_PROTECTED/, () => a.query(
        `delete from public.sales_invoices where id=$1`, [inv5.id]
      ));
      await expectError('settled: direct financial UPDATE blocked', /SETTLED_INVOICE_PROTECTED/, () => a.query(
        `update public.sales_invoices set grand_total=grand_total-100 where id=$1`, [inv5.id]
      ));
      await expectError('settled: lowering amount_paid blocked by ledger', /LEDGER_MISMATCH/, () => a.query(
        `update public.sales_invoices set amount_paid=amount_paid-100 where id=$1`, [inv5.id]
      ));
      let u = await a.query(
        `update public.sales_invoices set notes='Settled note', is_archived=true where id=$1 returning notes,revision,is_archived`,
        [inv5.id]
      );
      assertEq('settled: notes + archive UPDATE allowed (1 row)', u.rowCount, 1);
      assertEq('settled: notes updated', u.rows[0].notes, 'Settled note');
      assertEq('settled: archive flag set', u.rows[0].is_archived, true);
      assertEq('settled: revision unchanged for metadata update', u.rows[0].revision, inv5.revision);
      u = await a.query(`update public.sales_invoices set is_archived=false where id=$1 returning is_archived`, [inv5.id]);
      assertEq('settled: unarchive allowed', u.rows[0].is_archived, false);

      // Unsettled direct header tampering
      const inv7 = (await h.makeInvoice(a, U.A, S.A, 'T7-INV-001', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 200 }],
        header: { notes: 'Direct base' },
      })).invoice;
      const inv7b = (await h.makeInvoice(a, U.A, S.A, 'T7-INV-002', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 150 }],
      })).invoice;
      const inv7c = (await h.makeInvoice(a, U.A, S.A, 'T7-INV-003', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 100 }],
      })).invoice;
      // Invoice whose due date has passed while stored status is still 'unpaid'.
      // v4 requires at least one line at COMMIT, so header + line share one transaction.
      await a.query('begin');
      let overdueInv;
      try {
        overdueInv = (await a.query(
          `insert into public.sales_invoices
            (user_id,business_settings_id,invoice_number,invoice_date,due_date,customer_name,payment_status,
             subtotal,grand_total,amount_paid,remaining_balance,previous_balance)
           values ($1,$2,'T7-OVERDUE','2026-01-01','2026-01-02','Overdue Cust','unpaid',100,100,0,100,0)
           returning *`, [U.A, S.A]
        )).rows[0];
        await a.query(
          `insert into public.sales_invoice_lines
            (invoice_id,line_number,product_name,quantity,unit_price,line_total)
           values ($1,1,'Overdue item',1,100,100)`, [overdueInv.id]
        );
        await a.query('commit');
      } catch (e) {
        try { await a.query('rollback'); } catch {}
        throw e;
      }
      u = await a.query(`update public.sales_invoices set is_archived=true where id=$1 returning is_archived,payment_status`, [overdueInv.id]);
      assertEq('overdue-by-date unpaid invoice: archive metadata update allowed', u.rows[0].is_archived, true);
      u = await a.query(`update public.sales_invoices set is_archived=false, notes='still unpaid' where id=$1 returning notes,payment_status`, [overdueInv.id]);
      assertEq('overdue-by-date unpaid invoice: notes update allowed', u.rows[0].notes, 'still unpaid');
      u = await a.query(`update public.sales_invoices set payment_status='overdue' where id=$1 returning payment_status`, [overdueInv.id]);
      assertEq('overdue-by-date invoice: cosmetic status may flip unpaid -> overdue', u.rows[0].payment_status, 'overdue');
      await expectError('overdue-by-date invoice: cannot be marked partial with 0 paid', /LEDGER_MISMATCH/, () => a.query(
        `update public.sales_invoices set payment_status='partial' where id=$1`, [overdueInv.id]
      ));
      await expectError('overdue-by-date invoice: cannot be marked paid while balance remains', /LEDGER_MISMATCH/, () => a.query(
        `update public.sales_invoices set payment_status='paid' where id=$1`, [overdueInv.id]
      ));
      await expectError('unsettled: direct amount_paid without ledger blocked', /LEDGER_MISMATCH/, () => a.query(
        `update public.sales_invoices set amount_paid=50 where id=$1`, [inv7.id]
      ));
      await expectError('unsettled: direct remaining_balance tamper blocked', /LEDGER_MISMATCH/, () => a.query(
        `update public.sales_invoices set remaining_balance=remaining_balance-10 where id=$1`, [inv7.id]
      ));
      await expectError('unsettled: inconsistent payment_status blocked', /LEDGER_MISMATCH/, () => a.query(
        `update public.sales_invoices set payment_status='partial' where id=$1`, [inv7.id]
      ));
      u = await a.query(`update public.sales_invoices set notes='direct edit ok' where id=$1 returning revision`, [inv7.id]);
      assertEq('unsettled: notes-only direct UPDATE allowed', u.rowCount, 1);
      assertEq('unsettled: notes edit keeps revision', u.rows[0].revision, 1);
      await expectError('revision jump blocked', /INVOICE_UPDATE_INVALID/, () => a.query(
        `update public.sales_invoices set revision=revision+2 where id=$1`, [inv7.id]
      ));
      await expectError('INSERT with amount_paid != 0 blocked', /INVOICE_INSERT_INVALID/, () => a.query(
        `insert into public.sales_invoices
          (user_id,business_settings_id,invoice_number,customer_name,subtotal,grand_total,
           amount_paid,remaining_balance,payment_status)
         values ($1,$2,'T7-BAD-1','X',100,100,10,90,'partial')`, [U.A, S.A]
      ));
      await expectError('INSERT with revision != 1 blocked', /INVOICE_INSERT_INVALID/, () => a.query(
        `insert into public.sales_invoices
          (user_id,business_settings_id,invoice_number,customer_name,subtotal,grand_total,
           amount_paid,remaining_balance,payment_status,revision)
         values ($1,$2,'T7-BAD-2','X',100,100,0,100,'unpaid',2)`, [U.A, S.A]
      ));
      await expectError('INSERT with inconsistent remaining blocked', /INVOICE_INSERT_INVALID/, () => a.query(
        `insert into public.sales_invoices
          (user_id,business_settings_id,invoice_number,customer_name,subtotal,grand_total,
           amount_paid,remaining_balance,payment_status)
         values ($1,$2,'T7-BAD-3','X',100,100,0,90,'unpaid')`, [U.A, S.A]
      ));

      // Direct payment table protections
      await expectError('verified payment DELETE blocked', /VERIFIED_PAYMENT_PROTECTED/, () => a.query(
        `delete from public.invoice_payments where id=$1`, [pay5.id]
      ));
      await expectError('verified payment amount UPDATE blocked', /PAYMENT_INVALID/, () => a.query(
        `update public.invoice_payments set amount=amount+1 where id=$1`, [pay5.id]
      ));
      u = await a.query(`update public.invoice_payments set admin_note='adjusted note' where id=$1 returning admin_note`, [pay5.id]);
      assertEq('verified payment admin_note UPDATE allowed', u.rows[0].admin_note, 'adjusted note');

      const nextPay = await h.nextPaymentNumber(a, S.A);
      const pend = (await a.query(
        `insert into public.invoice_payments
          (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status)
         values ($1,$2,$3,$4,'2026-12-13',50,'bank_transfer','pending') returning *`,
        [U.A, S.A, inv7b.id, nextPay]
      )).rows[0];
      assert('direct pending payment INSERT allowed after guards', !!pend.id);
      // v3: an identical pending payment without a shared idempotency key is
      // legitimate (amount/date/method duplicate detection was removed).
      const nextPay2 = await h.nextPaymentNumber(a, S.A);
      const pend2 = (await a.query(
        `insert into public.invoice_payments
          (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status,idempotency_key)
         values ($1,$2,$3,$4,'2026-12-13',50,'bank_transfer','pending','t7-idem-key') returning *`,
        [U.A, S.A, inv7b.id, nextPay2]
      )).rows[0];
      assert('identical parallel pending payment allowed without duplicate detection', !!pend2.id);
      const nextPay2b = await h.nextPaymentNumber(a, S.A);
      await expectError('direct duplicate idempotency_key rejected by unique index', /duplicate key|idempotency/, () => a.query(
        `insert into public.invoice_payments
          (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status,idempotency_key)
         values ($1,$2,$3,$4,'2026-12-13',50,'bank_transfer','pending','t7-idem-key')`,
        [U.A, S.A, inv7b.id, nextPay2b]
      ));

      // v3: pending payment freezes direct line mutations too.
      await expectError('direct line INSERT blocked while payment pending', /PENDING_PAYMENT_LOCK/, () => a.query(
        `insert into public.sales_invoice_lines
          (invoice_id,line_number,product_name,quantity,unit_price,line_total)
         values ($1,99,'Pending lock line',1,10,10)`, [inv7b.id]
      ));
      await expectError('direct line UPDATE blocked while payment pending', /PENDING_PAYMENT_LOCK/, () => a.query(
        `update public.sales_invoice_lines set line_total=150 where invoice_id=$1`, [inv7b.id]
      ));
      await expectError('direct line DELETE blocked while payment pending', /PENDING_PAYMENT_LOCK/, () => a.query(
        `delete from public.sales_invoice_lines where invoice_id=$1`, [inv7b.id]
      ));

      await expectError('direct pending -> verified without receipt/ledger fails at COMMIT',
        /VERIFIED_PAYMENT_REQUIRES_RECEIPT|INVOICE_LEDGER_MISMATCH/, () => a.query(
          `update public.invoice_payments set status='verified' where id=$1`, [pend.id]
        ));
      let pendRow = await h.paymentRow(pend.id);
      let inv7bRow = await h.invoiceRow(inv7b.id);
      assertEq('failed direct verification rolled back to pending', pendRow.status, 'pending');
      assertNum('failed direct verification left invoice amount_paid 0', inv7bRow.amount_paid, 0);
      assertEq('failed direct verification left no receipt', await h.count(
        'select count(*) as c from public.payment_receipts where payment_id=$1', [pend.id]), 0);
      const nextPay3 = await h.nextPaymentNumber(a, S.A);
      await expectError('direct verified payment INSERT without receipt/ledger fails at COMMIT',
        /VERIFIED_PAYMENT_REQUIRES_RECEIPT|INVOICE_LEDGER_MISMATCH/, () => a.query(
          `insert into public.invoice_payments
            (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status)
           values ($1,$2,$3,$4,'2026-12-14',20,'bank_transfer','verified')`,
          [U.A, S.A, inv7b.id, nextPay3]
        ));
      assertEq('failed direct verified INSERT inserted no row', await h.count(
        `select count(*) as c from public.invoice_payments where invoice_id=$1 and amount=20`, [inv7b.id]), 0);
      let del = await a.query(`delete from public.invoice_payments where id=$1 returning id`, [pend2.id]);
      assertEq('direct pending payment DELETE allowed (parallel row)', del.rowCount, 1);
      del = await a.query(`delete from public.invoice_payments where id=$1 returning id`, [pend.id]);
      assertEq('direct pending payment DELETE allowed', del.rowCount, 1);

      // Cross-account direct payment insert
      const invB = (await h.makeInvoice(b, U.B, S.B, 'T7-INV-B', {
        lines: [{ product_name: 'B item', quantity: 1, unit_price: 100 }],
      })).invoice;
      await expectError('direct payment INSERT against another tenant invoice blocked', /FORBIDDEN/, () => a.query(
        `insert into public.invoice_payments
          (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status)
         values ($1,$2,$3,'PAY-88888','2026-12-14',10,'bank_transfer','pending')`,
        [U.A, S.B, invB.id]
      ));

      // Receipt protections
      await expectError('receipt DELETE blocked', /ISSUED_RECEIPT_PROTECTED/, () => a.query(
        `delete from public.payment_receipts where id=$1`, [rcpt5.id]
      ));
      await expectError('receipt financial UPDATE blocked', /ISSUED_RECEIPT_PROTECTED/, () => a.query(
        `update public.payment_receipts set amount_received=amount_received+1 where id=$1`, [rcpt5.id]
      ));
      u = await a.query(`update public.payment_receipts set notes='receipt note' where id=$1 returning notes`, [rcpt5.id]);
      assertEq('receipt notes UPDATE allowed', u.rows[0].notes, 'receipt note');
      const auditEdit = await h.count(
        `select count(*) as c from public.payment_receipt_corrections
         where receipt_id=$1 and kind='permitted_edit' and status='applied'`, [rcpt5.id]);
      assertEq('permitted receipt edit was audited automatically', auditEdit, 1);

      // Audited correction workflow replaces financial edit / delete
      let corr = (await a.query(
        'select public.request_receipt_correction($1,$2,$3::jsonb) as r',
        [rcpt5.id, 'Amount was keyed incorrectly', JSON.stringify({ amount_received: '999.00' })]
      )).rows[0].r;
      assert('owner can request a receipt correction',
        corr.success === true && corr.correction?.status === 'pending'
        && corr.correction?.kind === 'correction', JSON.stringify(corr));
      assertEq('correction request is persisted for audit', await h.count(
        `select count(*) as c from public.payment_receipt_corrections
         where receipt_id=$1 and kind='correction' and status='pending'`, [rcpt5.id]), 1);
      corr = (await a.query(
        'select public.request_receipt_correction($1,$2,$3::jsonb) as r',
        [rcpt5.id, 'bad field', JSON.stringify({ invoice_id: '00000000-0000-0000-0000-000000000000' })]
      )).rows[0].r;
      assert('correction request rejects unsupported financial field',
        corr.success === false && corr.code === 'validation', JSON.stringify(corr));
      corr = (await a.query(
        'select public.request_receipt_correction($1,$2,$3::jsonb) as r',
        [rcpt5.id, '', JSON.stringify({ amount_received: '1' })]
      )).rows[0].r;
      assert('correction request requires a reason',
        corr.success === false && corr.code === 'validation', JSON.stringify(corr));
      corr = (await b.query(
        'select public.request_receipt_correction($1,$2,$3::jsonb) as r',
        [rcpt5.id, 'other tenant', JSON.stringify({ amount_received: '1' })]
      )).rows[0].r;
      assert('non-owner cannot request a correction',
        corr.success === false && corr.code === 'forbidden', JSON.stringify(corr));
      await expectError('receipt financial UPDATE still blocked after correction request',
        /ISSUED_RECEIPT_PROTECTED/, () => a.query(
          `update public.payment_receipts set amount_received=999 where id=$1`, [rcpt5.id]
        ));
      await expectError('receipt DELETE still blocked after correction request',
        /ISSUED_RECEIPT_PROTECTED/, () => a.query(
          `delete from public.payment_receipts where id=$1`, [rcpt5.id]
        ));
      u = await a.query(`update public.payment_receipts set notes=null where id=$1 returning notes`, [rcpt5.id]);
      assertEq('receipt notes can be cleared (permitted edit)', u.rows[0].notes, null);

      // Direct receipt insert for a pending payment
      let p = await h.callRecordPayment(a, inv7b.id, {
        amount: '30', payment_method: 'bank_transfer', payment_date: '2026-12-15', transaction_reference: 'PEND7',
      });
      assert('pending payment for direct receipt test recorded', p.success === true, JSON.stringify(p));
      const nextRcpt = await h.nextReceiptNumber(a, S.A);
      await expectError('direct receipt INSERT for pending payment blocked', /RECEIPT_INVALID/, () => a.query(
        `insert into public.payment_receipts
          (user_id,business_settings_id,invoice_id,payment_id,receipt_number,receipt_date,customer_name,
           amount_received,payment_method,remaining_balance)
         values ($1,$2,$3,$4,$5,'2026-12-15','Test Customer',30,'bank_transfer',120)`,
        [U.A, S.A, inv7b.id, p.payment.id, nextRcpt]
      ));
      await h.callDeletePayment(a, p.payment.id);

      // v3: direct line writes on an unsettled invoice must satisfy server-side
      // line math AND stay consistent with invoice header totals at COMMIT.
      const line7b = (await h.invoiceLines(inv7b.id))[0];
      assertNum('fixture line starts at 150', line7b.unit_price, 150);
      await expectError('direct line INSERT with valid math but header mismatch rejected at COMMIT',
        /INVOICE_LINE_HEADER_MISMATCH/, () => a.query(
          `insert into public.sales_invoice_lines
            (invoice_id,line_number,product_name,quantity,unit_price,line_total)
           values ($1,2,'Extra line',1,10,10)`, [inv7b.id]
        ));
      assertEq('rejected direct line INSERT persisted nothing', (await h.invoiceLines(inv7b.id)).length, 1);
      await expectError('direct line UPDATE with wrong line math rejected',
        /INVOICE_LINE_MATH_INVALID/, () => a.query(
          `update public.sales_invoice_lines set line_total=11 where id=$1`, [line7b.id]
        ));
      assertNum('wrong-math line UPDATE rolled back line_total',
        (await h.invoiceLines(inv7b.id))[0].line_total, 150);
      await expectError('direct line UPDATE with valid math but header mismatch rejected at COMMIT',
        /INVOICE_LINE_HEADER_MISMATCH/, () => a.query(
          `update public.sales_invoice_lines set unit_price=999, line_total=999 where id=$1`, [line7b.id]
        ));
      assertNum('header-mismatch line UPDATE rolled back unit_price',
        (await h.invoiceLines(inv7b.id))[0].unit_price, 150);
      // v4 rejects removing the last line with INVOICE_LINES_REQUIRED at
      // COMMIT (stronger than the header-mismatch check, which would also fire).
      await expectError('direct line DELETE rejected at COMMIT',
        /INVOICE_LINES_REQUIRED|INVOICE_LINE_HEADER_MISMATCH/, () => a.query(
          `delete from public.sales_invoice_lines where id=$1`, [line7b.id]
        ));
      assertEq('rejected direct line DELETE persisted line', (await h.invoiceLines(inv7b.id)).length, 1);

      // A transaction that updates the line and the header consistently is
      // allowed: consistency, not role, is what protects the invoice.
      await a.query('begin');
      try {
        await a.query(`update public.sales_invoice_lines set unit_price=200, line_total=200 where id=$1`, [line7b.id]);
        await a.query(
          `update public.sales_invoices set subtotal=200, total_discount=0, total_tax=0,
             grand_total=200, remaining_balance=200 where id=$1`, [inv7b.id]
        );
        await a.query('commit');
      } catch (err) {
        await a.query('rollback');
        throw err;
      }
      assertNum('transaction-consistent direct line write allowed (line total)', (await h.invoiceLines(inv7b.id))[0].line_total, 200);
      assertNum('transaction-consistent direct line write allowed (header total)', (await h.invoiceRow(inv7b.id)).grand_total, 200);

      await expectError('moving a line to another invoice blocked', /INVOICE_LINE_INVALID/, () => a.query(
        `update public.sales_invoice_lines set invoice_id=$1 where id=$2`, [inv7c.id, line7b.id]
      ));

      // Existing delete behavior: unsettled invoice with lines can be deleted
      del = await a.query(`delete from public.sales_invoices where id=$1 returning id`, [inv7.id]);
      assertEq('unsettled invoice DELETE allowed', del.rowCount, 1);
      assert('unsettled invoice row gone', (await h.invoiceRow(inv7.id)) === null);
      assertEq('unsettled invoice lines cascaded', (await h.invoiceLines(inv7.id)).length, 0);
    } finally { await closeAll(a, b); }
  });
}

module.exports = { run };
