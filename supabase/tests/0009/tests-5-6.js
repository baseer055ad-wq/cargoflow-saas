'use strict';
const h = require('./harness');
const { U, S, assert, assertEq, assertNum, expectError, runGroup, closeAll } = h;
const { ctx } = require('./setup');

async function run() {
  // -------------------------------------------------------------------------
  await runGroup('5. first partial / second partial / full settlement + pending verification', async () => {
    const a = await h.userClient(U.A);
    try {
      const inv5 = (await h.makeInvoice(a, U.A, S.A, 'T5-INV-001', {
        lines: [{ product_name: 'Service', quantity: 1, unit_price: 1000 }],
        header: { customer_id: ctx.custA2.id, customer_name: 'Customer Two', notes: 'Payments test' },
      })).invoice;
      ctx.invoices.t5 = inv5.id;

      // First partial payment (cash, auto-verified)
      let r = await h.callRecordPayment(a, inv5.id, {
        amount: '400', payment_method: 'cash', payment_date: '2026-12-01', transaction_reference: 'CASH-1',
      });
      assert('first partial payment succeeds', r.success === true, JSON.stringify(r));
      let inv = await h.invoiceRow(inv5.id);
      if (r.success) {
        assertEq('first payment auto_confirmed', r.auto_confirmed, true);
        assertEq('first payment status verified', r.payment.status, 'verified');
        assert('first payment number format', /^PAY-\d{5}$/.test(r.payment.payment_number || ''), r.payment.payment_number);
        assert('first receipt number format', /^RCT-\d{5}$/.test(r.receipt?.receipt_number || ''), JSON.stringify(r.receipt));
        assertNum('first receipt amount', r.receipt?.amount_received, 400);
        assertNum('first receipt remaining 600', r.receipt?.remaining_balance, 600);
        assertEq('first receipt links payment', r.receipt?.payment_id, r.payment.id);
        assertEq('first receipt customer name', r.receipt?.customer_name, 'Customer Two');
        assertEq('first receipt authorised signatory', r.receipt?.authorised_signatory, 'Signer A');
        ctx.payments.t5_1 = r.payment.id;
        ctx.receipts.t5_1 = r.receipt?.id;
      }
      assertNum('invoice amount_paid 400', inv.amount_paid, 400);
      assertNum('invoice remaining 600', inv.remaining_balance, 600);
      assertEq('invoice status partial', inv.payment_status, 'partial');
      assertEq('exactly 1 verified payment', await h.count(
        `select count(*) as c from public.invoice_payments where invoice_id=$1 and status='verified'`, [inv5.id]), 1);
      assertEq('exactly 1 receipt', await h.count(
        `select count(*) as c from public.payment_receipts where invoice_id=$1`, [inv5.id]), 1);
      let cust = (await (await h.su()).query('select outstanding_balance from public.business_customers where id=$1', [ctx.custA2.id])).rows[0];
      assertNum('customer outstanding synced to 600', cust.outstanding_balance, 600);
      let del = await h.callDeletePayment(a, ctx.payments.t5_1);
      assert('verified payment cannot be deleted', del.success === false && del.code === 'not_deletable', JSON.stringify(del));

      // Second partial payment
      r = await h.callRecordPayment(a, inv5.id, {
        amount: '250', payment_method: 'cash', payment_date: '2026-12-02', transaction_reference: 'CASH-2',
      });
      assert('second partial payment succeeds', r.success === true, JSON.stringify(r));
      inv = await h.invoiceRow(inv5.id);
      assertNum('amount_paid 650 after second partial', inv.amount_paid, 650);
      assertNum('remaining 350 after second partial', inv.remaining_balance, 350);
      assertEq('status partial after second partial', inv.payment_status, 'partial');
      assertEq('2 verified payments', await h.count(
        `select count(*) as c from public.invoice_payments where invoice_id=$1 and status='verified'`, [inv5.id]), 2);
      assertEq('2 receipts', await h.count(
        `select count(*) as c from public.payment_receipts where invoice_id=$1`, [inv5.id]), 2);
      cust = (await (await h.su()).query('select outstanding_balance from public.business_customers where id=$1', [ctx.custA2.id])).rows[0];
      assertNum('customer outstanding synced to 350', cust.outstanding_balance, 350);

      // Final settlement
      r = await h.callRecordPayment(a, inv5.id, {
        amount: '350', payment_method: 'cash', payment_date: '2026-12-03', transaction_reference: 'CASH-3',
      });
      assert('final settlement payment succeeds', r.success === true, JSON.stringify(r));
      inv = await h.invoiceRow(inv5.id);
      assertNum('amount_paid 1000 after settlement', inv.amount_paid, 1000);
      assertNum('remaining 0 after settlement', inv.remaining_balance, 0);
      assertEq('status paid after settlement', inv.payment_status, 'paid');
      assertEq('3 verified payments after settlement', await h.count(
        `select count(*) as c from public.invoice_payments where invoice_id=$1 and status='verified'`, [inv5.id]), 3);
      assertEq('3 receipts after settlement', await h.count(
        `select count(*) as c from public.payment_receipts where invoice_id=$1`, [inv5.id]), 3);
      cust = (await (await h.su()).query('select outstanding_balance from public.business_customers where id=$1', [ctx.custA2.id])).rows[0];
      assertNum('customer outstanding synced to 0', cust.outstanding_balance, 0);
      assertNum('ledger invariant amount_paid = SUM(verified)', await h.count(
        `select coalesce(sum(amount),0) as c from public.invoice_payments where invoice_id=$1 and status='verified'`, [inv5.id]), 1000);

      // Overpayment on a settled invoice
      r = await h.callRecordPayment(a, inv5.id, {
        amount: '1', payment_method: 'cash', payment_date: '2026-12-04',
      });
      assert('payment on paid invoice rejected', r.success === false && r.code === 'validation', JSON.stringify(r));
      assertEq('no extra payment inserted', await h.count(
        `select count(*) as c from public.invoice_payments where invoice_id=$1`, [inv5.id]), 3);
      assertEq('no extra receipt inserted', await h.count(
        `select count(*) as c from public.payment_receipts where invoice_id=$1`, [inv5.id]), 3);

      // Pending (non-cash) -> verification workflow
      const inv5b = (await h.makeInvoice(a, U.A, S.A, 'T5-INV-002', {
        lines: [{ product_name: 'Service', quantity: 1, unit_price: 500 }],
      })).invoice;
      ctx.invoices.t5b = inv5b.id;
      let p = await h.callRecordPayment(a, inv5b.id, {
        amount: '200', payment_method: 'bank_transfer', payment_date: '2026-12-04', transaction_reference: 'BANK-1',
      });
      assert('pending bank payment recorded', p.success === true && p.auto_confirmed === false, JSON.stringify(p));
      if (p.success) {
        assertEq('pending payment status pending', p.payment.status, 'pending');
        assertEq('pending payment has no receipt', p.receipt, null);
        ctx.payments.t5b_1 = p.payment.id;
      }
      inv = await h.invoiceRow(inv5b.id);
      assertNum('pending payment does not change amount_paid', inv.amount_paid, 0);
      assertNum('pending payment does not change remaining', inv.remaining_balance, 500);
      assertEq('no receipt for pending payment', await h.count(
        `select count(*) as c from public.payment_receipts where invoice_id=$1`, [inv5b.id]), 0);
      let v = await h.callVerifyPayment(a, ctx.payments.t5b_1, 'verified by owner');
      assert('pending payment verification succeeds', v.success === true, JSON.stringify(v));
      inv = await h.invoiceRow(inv5b.id);
      assertNum('verified pending payment amount_paid 200', inv.amount_paid, 200);
      assertNum('verified pending payment remaining 300', inv.remaining_balance, 300);
      assertEq('status partial after verification', inv.payment_status, 'partial');
      assert('verification receipt amount 200', v.success && Number(v.receipt?.amount_received) === 200, JSON.stringify(v.receipt));
      v = await h.callVerifyPayment(a, ctx.payments.t5b_1, 'again');
      assert('double verification rejected', v.success === false && v.code === 'already_verified', JSON.stringify(v));
      p = await h.callRecordPayment(a, inv5b.id, {
        amount: '300', payment_method: 'bank_transfer', payment_date: '2026-12-05', transaction_reference: 'BANK-2',
      });
      assert('second pending payment recorded', p.success === true && p.auto_confirmed === false, JSON.stringify(p));
      v = await h.callVerifyPayment(a, p.payment.id, null);
      assert('final pending payment verified', v.success === true, JSON.stringify(v));
      inv = await h.invoiceRow(inv5b.id);
      assertNum('pending workflow settled amount_paid 500', inv.amount_paid, 500);
      assertNum('pending workflow settled remaining 0', inv.remaining_balance, 0);
      assertEq('pending workflow status paid', inv.payment_status, 'paid');
      assertEq('one receipt per verified payment (2)', await h.count(
        `select count(*) as c from public.payment_receipts where invoice_id=$1`, [inv5b.id]), 2);

      // v3: a pending payment freezes financial edits and line items until the
      // payment is verified or deleted; non-financial metadata stays editable.
      const inv5c = (await h.makeInvoice(a, U.A, S.A, 'T5-INV-003', {
        lines: [{ product_name: 'Service', quantity: 1, unit_price: 100 }],
        header: { notes: 'pending lock base' },
      })).invoice;
      p = await h.callRecordPayment(a, inv5c.id, {
        amount: '100', payment_method: 'bank_transfer', payment_date: '2026-12-06', transaction_reference: 'BANK-3',
      });
      assert('pending 100 recorded on 100 invoice', p.success === true, JSON.stringify(p));
      const pending5c = p.payment.id;

      let e = await h.callEdit(a, inv5c.id, 1, { notes: 'reduced after pending payment' }, [
        { product_name: 'Service', quantity: 1, unit_price: 50 },
      ]);
      assert('line/financial edit blocked while payment is still pending',
        e.success === false && e.code === 'pending_payment_lock', JSON.stringify(e));

      e = await h.callEdit(a, inv5c.id, 1, { currency: 'USD' }, [
        { product_name: 'Service', quantity: 1, unit_price: 100 },
      ]);
      assert('currency edit blocked while payment is still pending',
        e.success === false && e.code === 'pending_payment_lock', JSON.stringify(e));

      e = await h.callEdit(a, inv5c.id, 1, { customer_name: 'Other Customer' }, [
        { product_name: 'Service', quantity: 1, unit_price: 100 },
      ]);
      assert('customer identity edit blocked while payment is still pending',
        e.success === false && e.code === 'pending_payment_lock', JSON.stringify(e));

      await expectError('direct currency UPDATE blocked while pending', /PENDING_PAYMENT_LOCK/, () => a.query(
        `update public.sales_invoices set currency='USD' where id=$1`, [inv5c.id]
      ));
      await expectError('direct customer UPDATE blocked while pending', /PENDING_PAYMENT_LOCK/, () => a.query(
        `update public.sales_invoices set customer_name='Other Customer' where id=$1`, [inv5c.id]
      ));
      await expectError('direct amount UPDATE blocked while pending', /PENDING_PAYMENT_LOCK/, () => a.query(
        `update public.sales_invoices set grand_total=50 where id=$1`, [inv5c.id]
      ));
      await expectError('direct line write blocked while pending', /PENDING_PAYMENT_LOCK/, () => a.query(
        `update public.sales_invoice_lines set unit_price=50 where invoice_id=$1`, [inv5c.id]
      ));

      let meta = await a.query(
        `update public.sales_invoices set notes='metadata ok while pending', is_archived=true where id=$1
         returning notes, is_archived, revision, currency, grand_total`,
        [inv5c.id]
      );
      assertEq('metadata edit allowed while pending', meta.rows[0].notes, 'metadata ok while pending');
      assertEq('archive flag allowed while pending', meta.rows[0].is_archived, true);
      assertEq('metadata edit keeps revision while pending', meta.rows[0].revision, 1);
      assertEq('metadata edit keeps currency while pending', meta.rows[0].currency, 'PKR');
      assertNum('metadata edit keeps amount while pending', meta.rows[0].grand_total, 100);
      await a.query(`update public.sales_invoices set is_archived=false where id=$1`, [inv5c.id]);

      v = await h.callVerifyPayment(a, pending5c, null);
      assert('pending payment verifies at its original amount after blocked edits',
        v.success === true, JSON.stringify(v));
      inv = await h.invoiceRow(inv5c.id);
      assertNum('verified payment after pending lock amount_paid 100', inv.amount_paid, 100);
      assertNum('verified payment after pending lock remaining 0', inv.remaining_balance, 0);
      assertEq('verified payment after pending lock status paid', inv.payment_status, 'paid');
      let d = await h.callDeletePayment(a, pending5c);
      assert('verified pending-payment row cannot be deleted', d.success === false && d.code === 'not_deletable', JSON.stringify(d));

      // Two pending payments whose sum exceeds the balance: verify one, reject the other
      const inv5d = (await h.makeInvoice(a, U.A, S.A, 'T5-INV-004', {
        lines: [{ product_name: 'Service', quantity: 1, unit_price: 100 }],
      })).invoice;
      const pA = await h.callRecordPayment(a, inv5d.id, {
        amount: '80', payment_method: 'bank_transfer', payment_date: '2026-12-07', transaction_reference: 'BANK-4',
      });
      const pB = await h.callRecordPayment(a, inv5d.id, {
        amount: '80', payment_method: 'other', payment_date: '2026-12-08', transaction_reference: 'OTHER-1',
      });
      assert('two pending payments can be recorded', pA.success && pB.success, JSON.stringify({ pA, pB }));
      v = await h.callVerifyPayment(a, pA.payment.id, null);
      assert('first of two pending verifies', v.success === true, JSON.stringify(v));
      v = await h.callVerifyPayment(a, pB.payment.id, null);
      assert('second over-balance pending is rejected',
        v.success === false && v.code === 'validation', JSON.stringify(v));
      inv = await h.invoiceRow(inv5d.id);
      assertNum('inv5d amount_paid 80', inv.amount_paid, 80);
      assertNum('inv5d remaining 20', inv.remaining_balance, 20);
      assertEq('second pending remains pending', (await h.paymentRow(pB.payment.id)).status, 'pending');
      assertEq('second pending has no receipt', await h.count(
        `select count(*) as c from public.payment_receipts where payment_id=$1`, [pB.payment.id]), 0);
      d = await h.callDeletePayment(a, pB.payment.id);
      assert('over-balance pending can be deleted', d.success === true, JSON.stringify(d));

      // Rejected workflow: pending -> rejected only; rejected is final
      const inv5e = (await h.makeInvoice(a, U.A, S.A, 'T5-INV-005', {
        lines: [{ product_name: 'Service', quantity: 1, unit_price: 100 }],
      })).invoice;
      const rej = await h.callRecordPayment(a, inv5e.id, {
        amount: '25', payment_method: 'bank_transfer', payment_date: '2026-12-09', transaction_reference: 'REJ-1',
      });
      assert('pending payment for rejection test recorded', rej.success === true, JSON.stringify(rej));
      const rejId = rej.payment.id;
      const rejUpd = await a.query(
        `update public.invoice_payments set status='rejected', admin_note='funds not received'
         where id=$1 and status='pending' returning status,admin_note,verified_by,verified_at`,
        [rejId]
      );
      assertEq('pending payment can be rejected', rejUpd.rows[0].status, 'rejected');
      assertEq('rejected payment keeps admin_note', rejUpd.rows[0].admin_note, 'funds not received');
      assertEq('rejected payment has no verifier', rejUpd.rows[0].verified_by, null);
      let rejInv = await h.invoiceRow(inv5e.id);
      assertNum('rejection leaves invoice amount_paid 0', rejInv.amount_paid, 0);
      assertNum('rejection leaves invoice remaining 100', rejInv.remaining_balance, 100);
      assertEq('rejection leaves invoice unpaid', rejInv.payment_status, 'unpaid');
      assertEq('rejected payment has no receipt', await h.count(
        'select count(*) as c from public.payment_receipts where payment_id=$1', [rejId]), 0);
      const vRej = await h.callVerifyPayment(a, rejId, null);
      assert('rejected payment cannot be verified via RPC',
        vRej.success === false && vRej.code === 'rejected_cannot_verify', JSON.stringify(vRej));
      await expectError('rejected payment cannot be re-opened directly', /PAYMENT_INVALID/, () => a.query(
        `update public.invoice_payments set status='pending' where id=$1`, [rejId]
      ));
      await expectError('rejected payment cannot be deleted directly', /VERIFIED_PAYMENT_PROTECTED/, () => a.query(
        `delete from public.invoice_payments where id=$1`, [rejId]
      ));
      const dRej = await h.callDeletePayment(a, rejId);
      assert('rejected payment cannot be deleted via RPC',
        dRej.success === false && dRej.code === 'not_deletable', JSON.stringify(dRej));
      assertEq('rejected payment row remains', (await h.paymentRow(rejId)).status, 'rejected');

      // Invalid payment inputs are rejected before any insert
      const beforeCount = await h.count('select count(*) as c from public.invoice_payments where invoice_id=$1', [inv5d.id]);
      for (const [label, payload, code] of [
        ['zero amount', { amount: '0', payment_method: 'cash' }, 'validation'],
        ['negative amount', { amount: '-5', payment_method: 'cash' }, 'validation'],
        ['NaN amount', { amount: 'NaN', payment_method: 'cash' }, 'validation'],
        ['Infinity amount', { amount: 'Infinity', payment_method: 'cash' }, 'validation'],
        ['unsupported method', { amount: '1', payment_method: 'bitcoin' }, 'validation'],
        ['invalid date', { amount: '1', payment_method: 'cash', payment_date: 'not-a-date' }, 'validation'],
      ]) {
        const bad = await h.callRecordPayment(a, inv5d.id, payload);
        assert(`invalid payment rejected: ${label}`, bad.success === false && bad.code === code, JSON.stringify(bad));
      }
      assertEq('invalid payments inserted nothing', await h.count(
        'select count(*) as c from public.invoice_payments where invoice_id=$1', [inv5d.id]), beforeCount);
    } finally { await closeAll(a); }
  });

  // -------------------------------------------------------------------------
  await runGroup('6. receipts: no duplicate payments / one receipt per payment', async () => {
    const a = await h.userClient(U.A);
    const c1 = await h.userClient(U.A);
    const c2 = await h.userClient(U.A);
    const su = await h.su();
    try {
      assertEq('every verified payment has exactly one receipt', await h.count(
        `select count(*) as c from (
           select p.id from public.invoice_payments p
           left join public.payment_receipts r on r.payment_id = p.id
           where p.status='verified'
           group by p.id having count(r.id) <> 1
         ) x`), 0);
      assertEq('no duplicate receipts per payment', await h.count(
        `select count(*) as c from (
           select payment_id from public.payment_receipts group by payment_id having count(*) > 1
         ) x`), 0);

      // Existing receipt for cash payment: idempotent guard
      let r = await h.callCreateReceipt(a, ctx.payments.t5_1, 'duplicate attempt', '2026-12-13');
      assert('create_invoice_receipt duplicate rejected', r.success === false && r.code === 'receipt_exists', JSON.stringify(r));
      assertEq('duplicate attempt created no receipt', await h.count(
        'select count(*) as c from public.payment_receipts where payment_id=$1', [ctx.payments.t5_1]), 1);

      const pay5 = await h.paymentRow(ctx.payments.t5_1);
      const inv5 = await h.invoiceRow(pay5.invoice_id);
      await expectError('direct duplicate receipt INSERT blocked', /RECEIPT_EXISTS|duplicate key/, () => a.query(
        `insert into public.payment_receipts
          (user_id,business_settings_id,invoice_id,payment_id,receipt_number,receipt_date,customer_name,
           amount_received,payment_method,remaining_balance)
         values ($1,$2,$3,$4,'RCT-99999','2026-12-13','Customer Two',400,'cash',600)`,
        [U.A, S.A, inv5.id, ctx.payments.t5_1]
      ));
      assertEq('direct duplicate receipt created nothing', await h.count(
        'select count(*) as c from public.payment_receipts where payment_id=$1', [ctx.payments.t5_1]), 1);

      // Idempotency (v3): a retry with the same key replays the original
      // payment; identical amount/date/method payments without the same key
      // are legitimate and are no longer rejected as duplicates.
      const inv6 = (await h.makeInvoice(a, U.A, S.A, 'T6-INV-001', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 300 }],
      })).invoice;
      ctx.invoices.t6 = inv6.id;
      const idemPayload = {
        amount: '100', payment_method: 'cash', payment_date: '2026-12-07',
        transaction_reference: 'IDEM-1', idempotency_key: 't6-idem-key-1',
      };
      let p = await h.callRecordPayment(a, inv6.id, idemPayload);
      assert('first idempotent payment succeeds', p.success === true, JSON.stringify(p));
      const dupPayId = p.payment.id;
      const firstReceiptId = p.receipt?.id;

      let replay = await h.callRecordPayment(a, inv6.id, idemPayload);
      assert('same idempotency key replays original payment',
        replay.success === true && replay.idempotent_replay === true
        && replay.payment.id === dupPayId, JSON.stringify(replay));
      assert('replay returns original receipt',
        replay.success === true && replay.receipt?.id === firstReceiptId, JSON.stringify(replay.receipt));
      assertEq('replay inserted no extra payment row', await h.count(
        'select count(*) as c from public.invoice_payments where invoice_id=$1', [inv6.id]), 1);
      assertEq('replay created no extra receipt', await h.count(
        'select count(*) as c from public.payment_receipts where invoice_id=$1', [inv6.id]), 1);

      let conflict = await h.callRecordPayment(a, inv6.id, {
        ...idemPayload, amount: '50',
      });
      assert('same key with different payload is an idempotency conflict',
        conflict.success === false && conflict.code === 'idempotency_conflict', JSON.stringify(conflict));
      assertEq('idempotency conflict inserted no row', await h.count(
        'select count(*) as c from public.invoice_payments where invoice_id=$1', [inv6.id]), 1);

      // Legitimate separate payment: identical amount/method/date, no key.
      p = await h.callRecordPayment(a, inv6.id, {
        amount: '100', payment_method: 'cash', payment_date: '2026-12-07', transaction_reference: 'IDEM-2',
      });
      assert('identical separate payment without key is allowed',
        p.success === true && p.payment.id !== dupPayId, JSON.stringify(p));
      assertEq('two legitimate payments recorded', await h.count(
        'select count(*) as c from public.invoice_payments where invoice_id=$1', [inv6.id]), 2);
      assertEq('two legitimate receipts recorded', await h.count(
        'select count(*) as c from public.payment_receipts where invoice_id=$1', [inv6.id]), 2);
      let inv = await h.invoiceRow(inv6.id);
      assertNum('invoice paid 200 after two legitimate payments', inv.amount_paid, 200);
      assertNum('invoice remaining 100 after two legitimate payments', inv.remaining_balance, 100);
      assertEq('invoice partial after two legitimate payments', inv.payment_status, 'partial');

      // Direct duplicate idempotency_key is rejected by the unique index.
      const nextPay = await h.nextPaymentNumber(a, S.A);
      await expectError('direct duplicate idempotency_key rejected', /duplicate key|idempotency/, () => a.query(
        `insert into public.invoice_payments
          (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status,idempotency_key)
         values ($1,$2,$3,$4,'2026-12-07',10,'cash','pending','t6-idem-key-1')`,
        [U.A, S.A, inv6.id, nextPay]
      ));
      assertEq('direct duplicate idempotency key created nothing', await h.count(
        'select count(*) as c from public.invoice_payments where invoice_id=$1', [inv6.id]), 2);

      // Receipts can only be issued for verified payments
      const pend = await h.callRecordPayment(a, inv6.id, {
        amount: '50', payment_method: 'bank_transfer', payment_date: '2026-12-08', transaction_reference: 'PEND-RCPT',
      });
      assert('pending payment for receipt test recorded', pend.success === true, JSON.stringify(pend));
      const pendId = pend.payment.id;
      r = await h.callCreateReceipt(a, pendId, 'pending receipt', '2026-12-13');
      assert('receipt for pending payment rejected', r.success === false && r.code === 'validation', JSON.stringify(r));
      const nextRcpt = await h.nextReceiptNumber(a, S.A);
      await expectError('direct receipt INSERT for pending payment blocked', /RECEIPT_INVALID/, () => a.query(
        `insert into public.payment_receipts
          (user_id,business_settings_id,invoice_id,payment_id,receipt_number,receipt_date,customer_name,
           amount_received,payment_method,remaining_balance)
         values ($1,$2,$3,$4,$5,'2026-12-13','Test Customer',50,'bank_transfer',150)`,
        [U.A, S.A, inv6.id, pendId, nextRcpt]
      ));
      assertEq('pending payment has no receipt', await h.count(
        'select count(*) as c from public.payment_receipts where payment_id=$1', [pendId]), 0);
      const d = await h.callDeletePayment(a, pendId);
      assert('pending payment cleanup delete succeeds', d.success === true, JSON.stringify(d));

      // Legacy verified payment without a receipt (simulated pre-existing data)
      const inv6b = (await h.makeInvoice(a, U.A, S.A, 'T6-INV-002', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 400 }],
      })).invoice;
      await su.query('begin');
      try {
        await su.query("set local session_replication_role = replica");
        const legacy = (await su.query(
          `insert into public.invoice_payments
            (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status,
             verified_by,verified_at,customer_balance_before,customer_balance_after)
           values ($1,$2,$3,'PAY-80001','2026-12-09',150,'bank_transfer','verified',$1,now(),400,250) returning *`,
          [U.A, S.A, inv6b.id]
        )).rows[0];
        await su.query(
          `update public.sales_invoices set amount_paid=150, remaining_balance=250, payment_status='partial' where id=$1`,
          [inv6b.id]
        );
        await su.query('commit');
        ctx.payments.t6_legacy = legacy.id;
      } catch (e) { await su.query('rollback'); throw e; }
      r = await h.callCreateReceipt(a, ctx.payments.t6_legacy, 'Manual receipt', '2026-12-10');
      assert('receipt created for legacy verified payment', r.success === true, JSON.stringify(r));
      if (r.success) {
        assert('legacy receipt number format', /^RCT-\d{5}$/.test(r.receipt.receipt_number || ''), r.receipt.receipt_number);
        assertNum('legacy receipt amount', r.receipt.amount_received, 150);
        assertNum('legacy receipt remaining', r.receipt.remaining_balance, 250);
        assertEq('legacy receipt notes', r.receipt.notes, 'Manual receipt');
        assertEq('legacy receipt date', r.receipt.receipt_date, '2026-12-10');
      }
      assertEq('legacy payment now has exactly one receipt', await h.count(
        'select count(*) as c from public.payment_receipts where payment_id=$1', [ctx.payments.t6_legacy]), 1);
      r = await h.callCreateReceipt(a, ctx.payments.t6_legacy, 'again', null);
      assert('second receipt for legacy payment rejected', r.success === false && r.code === 'receipt_exists', JSON.stringify(r));

      // Concurrent receipt creation for the same payment -> exactly one row
      const inv6c = (await h.makeInvoice(a, U.A, S.A, 'T6-INV-003', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 300 }],
      })).invoice;
      await su.query('begin');
      try {
        await su.query("set local session_replication_role = replica");
        const legacyC = (await su.query(
          `insert into public.invoice_payments
            (user_id,business_settings_id,invoice_id,payment_number,payment_date,amount,payment_method,status,
             verified_by,verified_at,customer_balance_before,customer_balance_after)
           values ($1,$2,$3,'PAY-80002','2026-12-11',100,'cash','verified',$1,now(),300,200) returning *`,
          [U.A, S.A, inv6c.id]
        )).rows[0];
        await su.query(
          `update public.sales_invoices set amount_paid=100, remaining_balance=200, payment_status='partial' where id=$1`,
          [inv6c.id]
        );
        await su.query('commit');
        ctx.payments.t6_legacy_c = legacyC.id;
      } catch (e) { await su.query('rollback'); throw e; }
      await c1.query('begin');
      const r1 = await h.callCreateReceipt(c1, ctx.payments.t6_legacy_c, 'concurrent receipt', '2026-12-12');
      assert('first concurrent receipt succeeds uncommitted', r1.success === true, JSON.stringify(r1));
      let resolved = false;
      await c2.query('begin');
      const p2 = h.callCreateReceipt(c2, ctx.payments.t6_legacy_c, 'concurrent receipt 2', '2026-12-12')
        .then((x) => { resolved = true; return x; });
      const locked = await h.waitForLock('create_invoice_receipt');
      assert('second receipt creation waits on payment row', locked);
      await h.sleep(200);
      assert('second receipt creation still pending', resolved === false);
      await c1.query('commit');
      const r2 = await p2;
      await c2.query('commit');
      assert('second concurrent receipt returns receipt_exists',
        r2.success === false && r2.code === 'receipt_exists', JSON.stringify(r2));
      assertEq('concurrent receipt creation produced exactly one receipt', await h.count(
        'select count(*) as c from public.payment_receipts where payment_id=$1', [ctx.payments.t6_legacy_c]), 1);

      // Concurrent payments under the same business serialize numbering
      const invNum1 = (await h.makeInvoice(a, U.A, S.A, 'T6-INV-NUM1', {
        lines: [{ product_name: 'Num 1', quantity: 1, unit_price: 10 }],
      })).invoice;
      const invNum2 = (await h.makeInvoice(a, U.A, S.A, 'T6-INV-NUM2', {
        lines: [{ product_name: 'Num 2', quantity: 1, unit_price: 10 }],
      })).invoice;
      await c1.query('begin');
      const numPay1 = await h.callRecordPayment(c1, invNum1.id, {
        amount: '10', payment_method: 'cash', payment_date: '2026-12-19', transaction_reference: 'NUM-1',
      });
      assert('first concurrent numbering payment succeeds uncommitted',
        numPay1.success === true, JSON.stringify(numPay1));
      let numResolved = false;
      await c2.query('begin');
      const pNum2 = h.callRecordPayment(c2, invNum2.id, {
        amount: '10', payment_method: 'cash', payment_date: '2026-12-19', transaction_reference: 'NUM-2',
      }).then((x) => { numResolved = true; return x; });
      const numLocked = await h.waitForLock('record_invoice_payment');
      assert('second concurrent payment waits on business numbering lock', numLocked);
      await h.sleep(200);
      assert('second concurrent payment still pending before first commits', numResolved === false);
      await c1.query('commit');
      const numPay2 = await pNum2;
      await c2.query('commit');
      assert('second concurrent payment succeeds after first commits',
        numPay2.success === true, JSON.stringify(numPay2));
      assert('concurrent payment numbers are distinct',
        numPay1.payment.payment_number !== numPay2.payment.payment_number,
        JSON.stringify([numPay1.payment.payment_number, numPay2.payment.payment_number]));
      assert('concurrent receipt numbers are distinct',
        numPay1.receipt?.receipt_number !== numPay2.receipt?.receipt_number,
        JSON.stringify([numPay1.receipt?.receipt_number, numPay2.receipt?.receipt_number]));

      // Numbering uniqueness
      const nums = (await su.query(
        `select count(*)::int as c, count(distinct payment_number)::int as d
         from public.invoice_payments where business_settings_id=$1`, [S.A])).rows[0];
      assert('payment numbers unique', nums.c === nums.d, JSON.stringify(nums));
      const rnums = (await su.query(
        `select count(*)::int as c, count(distinct receipt_number)::int as d
         from public.payment_receipts where business_settings_id=$1`, [S.A])).rows[0];
      assert('receipt numbers unique', rnums.c === rnums.d, JSON.stringify(rnums));
      assert('receipt exists regardless of any status column (existence = issued)',
        (await h.receiptRows(dupPayId)).length === 1);
    } finally { await closeAll(a, c1, c2); }
  });
}

module.exports = { run };
