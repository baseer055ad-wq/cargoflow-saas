'use strict';
// Regression tests for the v3 review fixes (issues 1-7).
const h = require('./harness');
const { U, S, assert, assertEq, assertNum, expectError, runGroup, closeAll, round2, su } = h;

async function customer(a, name) {
  const { rows } = await a.query(
    `insert into public.business_customers (user_id, business_settings_id, customer_name)
     values ($1,$2,$3) returning *`,
    [U.A, S.A, name]
  );
  return rows[0];
}

async function outstanding(customerId) {
  const { rows } = await (await h.su()).query(
    'select outstanding_balance from public.business_customers where id=$1',
    [customerId]
  );
  return Number(rows[0]?.outstanding_balance ?? 0);
}

async function run() {
  // -------------------------------------------------------------------------
  await runGroup('10. v3 regressions: pending lock, balance history, idempotency, outstanding, creation', async () => {
    const a = await h.userClient(U.A);
    const c1 = await h.userClient(U.A);
    const c2 = await h.userClient(U.A);
    let s;
    try {
      // =====================================================================
      // Issue 3: payment-history balance math (10,000 invoice, 3,000 + 2,000)
      // =====================================================================
      const histCust = await customer(a, 'History Customer');
      const histInv = (await h.makeInvoice(a, U.A, S.A, 'T10-HIST-001', {
        lines: [{ product_name: 'History service', quantity: 1, unit_price: 10000 }],
        header: { customer_id: histCust.id, customer_name: 'History Customer' },
      })).invoice;

      let pay = await h.callRecordPayment(a, histInv.id, {
        amount: '3000', payment_method: 'cash', payment_date: '2026-12-01', transaction_reference: 'HIST-CASH-1',
      });
      assert('history: first 3,000 cash payment succeeds', pay.success === true, JSON.stringify(pay));
      assertNum('history: first payment balance before 10,000', pay.payment.customer_balance_before, 10000);
      assertNum('history: first payment balance after 7,000', pay.payment.customer_balance_after, 7000);

      pay = await h.callRecordPayment(a, histInv.id, {
        amount: '2000', payment_method: 'cash', payment_date: '2026-12-02', transaction_reference: 'HIST-CASH-2',
      });
      assert('history: second 2,000 cash payment succeeds', pay.success === true, JSON.stringify(pay));
      assertNum('history: second payment balance before 7,000', pay.payment.customer_balance_before, 7000);
      assertNum('history: second payment balance after 5,000', pay.payment.customer_balance_after, 5000);
      let hist = await h.invoiceRow(histInv.id);
      assertNum('history: invoice amount_paid 5,000', hist.amount_paid, 5000);
      assertNum('history: invoice remaining 5,000', hist.remaining_balance, 5000);

      // Same scenario through the pending -> verified workflow.
      const histInv2 = (await h.makeInvoice(a, U.A, S.A, 'T10-HIST-002', {
        lines: [{ product_name: 'History bank', quantity: 1, unit_price: 10000 }],
      })).invoice;
      let pend = await h.callRecordPayment(a, histInv2.id, {
        amount: '3000', payment_method: 'bank_transfer', payment_date: '2026-12-03', transaction_reference: 'HIST-BANK-1',
      });
      assert('history: first 3,000 bank payment recorded', pend.success === true, JSON.stringify(pend));
      let ver = await h.callVerifyPayment(a, pend.payment.id, null);
      assert('history: first bank payment verified', ver.success === true, JSON.stringify(ver));
      assertNum('history: verified first payment balance before 10,000', ver.payment.customer_balance_before, 10000);
      assertNum('history: verified first payment balance after 7,000', ver.payment.customer_balance_after, 7000);

      pend = await h.callRecordPayment(a, histInv2.id, {
        amount: '2000', payment_method: 'bank_transfer', payment_date: '2026-12-04', transaction_reference: 'HIST-BANK-2',
      });
      ver = await h.callVerifyPayment(a, pend.payment.id, null);
      assert('history: second bank payment verified', ver.success === true, JSON.stringify(ver));
      assertNum('history: verified second payment balance before 7,000', ver.payment.customer_balance_before, 7000);
      assertNum('history: verified second payment balance after 5,000', ver.payment.customer_balance_after, 5000);
      const histPayments = (await (await h.su()).query(
        `select payment_number, amount, customer_balance_before, customer_balance_after
         from public.invoice_payments where invoice_id=$1 and status='verified'
         order by payment_date, payment_number`, [histInv2.id]
      )).rows;
      assertNum('history: persisted first before 10,000', histPayments[0].customer_balance_before, 10000);
      assertNum('history: persisted first after 7,000', histPayments[0].customer_balance_after, 7000);
      assertNum('history: persisted second before 7,000', histPayments[1].customer_balance_before, 7000);
      assertNum('history: persisted second after 5,000', histPayments[1].customer_balance_after, 5000);

      // =====================================================================
      // Issue 4: idempotency + legitimate identical payments (concurrency)
      // =====================================================================
      const idemInv = (await h.makeInvoice(a, U.A, S.A, 'T10-IDEM-001', {
        lines: [{ product_name: 'Idempotent item', quantity: 1, unit_price: 1000 }],
      })).invoice;
      const idemPayload = {
        amount: '100', payment_method: 'cash', payment_date: '2026-12-05',
        transaction_reference: 'CONCURRENT-IDEM', idempotency_key: 't10-concurrent-idem-key',
      };

      await c1.query('begin');
      const first = await h.callRecordPayment(c1, idemInv.id, idemPayload);
      assert('idempotency concurrency: first session payment succeeds uncommitted',
        first.success === true, JSON.stringify(first));

      let secondResolved = false;
      await c2.query('begin');
      const secondPromise = h.callRecordPayment(c2, idemInv.id, idemPayload)
        .then((x) => { secondResolved = true; return x; });
      const blocked = await h.waitForLock('record_invoice_payment');
      assert('idempotency concurrency: second independent session waits on invoice lock', blocked);
      await h.sleep(200);
      assert('idempotency concurrency: second session still pending before first commits', secondResolved === false);

      await c1.query('commit');
      const second = await secondPromise;
      await c2.query('commit');
      assert('idempotency concurrency: replay returns success',
        second.success === true && second.idempotent_replay === true, JSON.stringify(second));
      assertEq('idempotency concurrency: replay returns original payment id',
        second.payment?.id, first.payment?.id);
      assertEq('idempotency concurrency: exactly one payment row', await h.count(
        'select count(*) as c from public.invoice_payments where invoice_id=$1', [idemInv.id]), 1);
      assertEq('idempotency concurrency: exactly one receipt', await h.count(
        'select count(*) as c from public.payment_receipts where invoice_id=$1', [idemInv.id]), 1);
      let idemRow = await h.invoiceRow(idemInv.id);
      assertNum('idempotency concurrency: invoice paid once', idemRow.amount_paid, 100);
      assertNum('idempotency concurrency: invoice remaining once', idemRow.remaining_balance, 900);

      // Legitimate identical payment with no key is allowed and inserts a new row.
      const legit = await h.callRecordPayment(a, idemInv.id, {
        amount: '100', payment_method: 'cash', payment_date: '2026-12-05', transaction_reference: 'CONCURRENT-IDEM',
      });
      assert('identical payment without a key is accepted', legit.success === true, JSON.stringify(legit));
      assert('identical payment created a distinct row', legit.payment.id !== first.payment.id);
      assertEq('identical payments now total two rows', await h.count(
        'select count(*) as c from public.invoice_payments where invoice_id=$1', [idemInv.id]), 2);
      idemRow = await h.invoiceRow(idemInv.id);
      assertNum('identical payments both applied: paid 200', idemRow.amount_paid, 200);

      // Reusing the key against another invoice is a conflict, not a replay.
      const idemInv2 = (await h.makeInvoice(a, U.A, S.A, 'T10-IDEM-002', {
        lines: [{ product_name: 'Other item', quantity: 1, unit_price: 1000 }],
      })).invoice;
      const conflict = await h.callRecordPayment(a, idemInv2.id, {
        ...idemPayload, transaction_reference: 'OTHER-INVOICE',
      });
      assert('idempotency key is scoped to the original request (conflict on other invoice)',
        conflict.success === false && conflict.code === 'idempotency_conflict', JSON.stringify(conflict));
      assertEq('idempotency conflict inserted nothing', await h.count(
        'select count(*) as c from public.invoice_payments where invoice_id=$1', [idemInv2.id]), 0);

      const tooLong = await h.callRecordPayment(a, idemInv2.id, {
        amount: '10', payment_method: 'cash', idempotency_key: 'x'.repeat(201),
      });
      assert('idempotency key longer than 200 chars rejected',
        tooLong.success === false && tooLong.code === 'validation', JSON.stringify(tooLong));

      // =====================================================================
      // Issue 6: customer outstanding after edit / reassignment / archive /
      // delete / payments
      // =====================================================================
      const custOld = await customer(a, 'Outstanding Old');
      const custNew = await customer(a, 'Outstanding New');
      const outInv = (await h.makeInvoice(a, U.A, S.A, 'T10-OUT-001', {
        lines: [{ product_name: 'Outstanding service', quantity: 1, unit_price: 1000 }],
        header: { customer_id: custOld.id, customer_name: 'Outstanding Old' },
      })).invoice;
      assertNum('outstanding: invoice creation sets old customer 1,000', await outstanding(custOld.id), 1000);

      let e = await h.callEdit(a, outInv.id, 1, {
        customer_id: custOld.id, customer_name: 'Outstanding Old',
      }, [
        { product_name: 'Outstanding service', quantity: 1, unit_price: 600 },
      ]);
      assert('outstanding: amount edit succeeds', e.success === true, JSON.stringify(e));
      assertNum('outstanding: amount edit syncs old customer 600', await outstanding(custOld.id), 600);

      e = await h.callEdit(a, outInv.id, 2, {
        customer_id: custNew.id, customer_name: 'Outstanding New',
      }, [
        { product_name: 'Outstanding service', quantity: 1, unit_price: 600 },
      ]);
      assert('outstanding: customer reassignment succeeds', e.success === true, JSON.stringify(e));
      assertNum('outstanding: reassignment clears old customer', await outstanding(custOld.id), 0);
      assertNum('outstanding: reassignment sets new customer 600', await outstanding(custNew.id), 600);

      await a.query('update public.sales_invoices set is_archived=true where id=$1', [outInv.id]);
      assertNum('outstanding: archive removes invoice from new customer', await outstanding(custNew.id), 0);
      await a.query('update public.sales_invoices set is_archived=false where id=$1', [outInv.id]);
      assertNum('outstanding: unarchive restores new customer 600', await outstanding(custNew.id), 600);

      pay = await h.callRecordPayment(a, outInv.id, {
        amount: '200', payment_method: 'cash', payment_date: '2026-12-06', transaction_reference: 'OUT-CASH-1',
      });
      assert('outstanding: payment succeeds', pay.success === true, JSON.stringify(pay));
      assertNum('outstanding: payment reduces new customer to 400', await outstanding(custNew.id), 400);

      const outInv2 = (await h.makeInvoice(a, U.A, S.A, 'T10-OUT-002', {
        lines: [{ product_name: 'Second outstanding', quantity: 1, unit_price: 300 }],
        header: { customer_id: custOld.id, customer_name: 'Outstanding Old' },
      })).invoice;
      assertNum('outstanding: second invoice sets old customer 300', await outstanding(custOld.id), 300);
      e = await h.callEdit(a, outInv2.id, 1, {
        customer_id: custNew.id, customer_name: 'Outstanding New',
      }, [
        { product_name: 'Second outstanding', quantity: 1, unit_price: 200 },
      ]);
      assert('outstanding: second invoice reassigned', e.success === true, JSON.stringify(e));
      assertNum('outstanding: reassignment clears old customer again', await outstanding(custOld.id), 0);
      assertNum('outstanding: new customer sums 400 + 200 = 600', await outstanding(custNew.id), 600);

      let del = await a.query('delete from public.sales_invoices where id=$1 returning id', [outInv2.id]);
      assertEq('outstanding: unsettled invoice delete allowed', del.rowCount, 1);
      assertNum('outstanding: delete drops second invoice from customer', await outstanding(custNew.id), 400);

      pend = await h.callRecordPayment(a, outInv.id, {
        amount: '100', payment_method: 'bank_transfer', payment_date: '2026-12-07', transaction_reference: 'OUT-BANK-1',
      });
      ver = await h.callVerifyPayment(a, pend.payment.id, null);
      assert('outstanding: pending payment verifies', ver.success === true, JSON.stringify(ver));
      assertNum('outstanding: verification reduces customer to 300', await outstanding(custNew.id), 300);

      // =====================================================================
      // Issue 1: invoice creation still works with decimal/rounding inputs and
      // wrong direct creation writes fail atomically.
      // =====================================================================
      const roundCreate = await h.makeInvoice(a, U.A, S.A, 'T10-ROUND-001', {
        lines: [
          { product_name: 'Round A', quantity: 3, unit_price: 33.3333, discount_type: 'percentage', discount_percentage: 12.5, tax_percentage: 8.25 },
          { product_name: 'Round B', quantity: 1.5, unit_price: 19.99, discount_type: 'fixed', discount_fixed: 5, tax_percentage: 17.5 },
        ],
        header: {
          discount_type: 'percentage', discount_value: 10,
          delivery_charges: 7.25, additional_charges: 2.10,
        },
      });
      assertEq('creation: decimal invoice inserted at revision 1', roundCreate.invoice.revision, 1);
      assertNum('creation: header subtotal 129.99', roundCreate.invoice.subtotal, 129.99);
      assertNum('creation: header total_discount 30.50', roundCreate.invoice.total_discount, 30.50);
      assertNum('creation: header total_tax 11.59', roundCreate.invoice.total_tax, 11.59);
      assertNum('creation: header grand_total 120.43', roundCreate.invoice.grand_total, 120.43);
      assertEq('creation: two lines persisted', roundCreate.lines.length, 2);

      // A direct create with wrong header totals and a math-valid line must be
      // rejected at COMMIT (line/header reconciliation). v4 also requires a
      // line at COMMIT, so header + line are inserted in one transaction and
      // the failed COMMIT rolls back both (no orphan header or line survives).
      await a.query('begin');
      let badCreateId = null;
      try {
        const badCreate = (await a.query(
          `insert into public.sales_invoices
            (user_id,business_settings_id,invoice_number,customer_name,subtotal,total_discount,total_tax,
             grand_total,remaining_balance,payment_status)
           values ($1,$2,'T10-BAD-CREATE','Bad',100,0,0,90,90,'unpaid') returning *`,
          [U.A, S.A]
        )).rows[0];
        badCreateId = badCreate.id;
        await expectError('creation: wrong header totals + valid line rejected at COMMIT',
          /INVOICE_LINE_HEADER_MISMATCH/, async () => {
            await a.query(
              `insert into public.sales_invoice_lines
                (invoice_id,line_number,product_name,quantity,unit_price,line_total)
               values ($1,1,'Bad line',1,100,100)`, [badCreate.id]
            );
            await a.query('commit');
          });
      } finally {
        try { await a.query('rollback'); } catch {}
      }
      assertEq('creation: rejected direct create persisted no line', await h.count(
        'select count(*) as c from public.sales_invoice_lines where invoice_id=$1', [badCreateId]), 0);
      assertEq('creation: rejected direct create rolled back atomically (no header)', await h.count(
        'select count(*) as c from public.sales_invoices where id=$1', [badCreateId]), 0);

      // =====================================================================
      // Issue 5: receipt financial protection + correction workflow (DB-level;
      // the receipts UI uses the same RPC/update path).
      // =====================================================================
      const rcptId = pay.receipt?.id;
      assert('receipt correction fixture has a receipt', !!rcptId);
      if (rcptId) {
        await expectError('receipts: amount UPDATE remains blocked',
          /ISSUED_RECEIPT_PROTECTED/, () => a.query(
            `update public.payment_receipts set amount_received=1 where id=$1`, [rcptId]
          ));
        await expectError('receipts: DELETE remains blocked',
          /ISSUED_RECEIPT_PROTECTED/, () => a.query(
            `delete from public.payment_receipts where id=$1`, [rcptId]
          ));
        let corr = (await a.query(
          'select public.request_receipt_correction($1,$2,$3::jsonb) as r',
          [rcptId, 'v3 regression correction', JSON.stringify({ amount_received: '250.00' })]
        )).rows[0].r;
        assert('receipts: audited correction request succeeds',
          corr.success === true && corr.correction?.status === 'pending', JSON.stringify(corr));
        corr = (await a.query(
          'select public.request_receipt_correction($1,$2,$3::jsonb) as r',
          [rcptId, 'still blocked', JSON.stringify({ amount_received: '250.00' })]
        )).rows[0].r;
        assert('receipts: repeated correction request is still allowed (pending review)',
          corr.success === true, JSON.stringify(corr));
        const countCorr = await h.count(
          `select count(*) as c from public.payment_receipt_corrections
           where receipt_id=$1 and kind='correction' and status='pending'`, [rcptId]);
        assertEq('receipts: correction requests are persisted', countCorr, 2);
      }

      // =====================================================================
      // New regression: atomic invoice creation via create_invoice_with_lines()
      // =====================================================================
      // 1. Successful atomic creation via RPC
      const rpcCreate = await a.query(
        `select public.create_invoice_with_lines($1::jsonb, $2::jsonb) as r`,
        [
          JSON.stringify({
            business_settings_id: S.A,
            invoice_date: '2026-12-01',
            due_date: '2026-12-08',
            currency: 'PKR',
            exchange_rate: 1,
            customer_name: 'Atomic RPC Customer',
            customer_company_name: 'Atomic Corp',
            payment_terms: 'Net 7',
            discount_type: 'fixed',
            discount_value: 50,
            delivery_charges: 20,
            additional_charges: 10,
            previous_balance: 0,
            template_id: 'standard',
            notes: 'Created via atomic RPC',
            is_draft: false,
          }),
          JSON.stringify([
            { product_name: 'RPC Item 1', quantity: 2, unit_price: 150, discount_type: 'none', tax_percentage: 0 },
            { product_name: 'RPC Item 2', quantity: 1, unit_price: 200, discount_type: 'fixed', discount_fixed: 25, tax_percentage: 10 },
          ]),
        ]
      );
      const rpcResult = rpcCreate.rows[0].r;
      assert('atomic RPC: creation succeeded', rpcResult.success === true, JSON.stringify(rpcResult));
      assert('atomic RPC: invoice returned', !!rpcResult.invoice);
      assertEq('atomic RPC: lines_count returned', rpcResult.lines_count, 2);
      const invId = rpcResult.invoice.id;
      const rpcInvQ = await a.query('select * from public.sales_invoices where id=$1', [invId]);
      const rpcInv = rpcInvQ.rows[0];
      const rpcLines = await a.query('select * from public.sales_invoice_lines where invoice_id=$1 order by line_number', [invId]);
      // Line 1: 2*150 = 300, no discount, no tax
      // Line 2: 1*200 = 200, fixed discount 25, tax 10% on (200-25)=17.5
      // subtotal = 500, line_discounts = 25, line_taxes = 17.5
      // invoice discount = 50, total_discount = 75
      // grand_total = 500 - 75 + 17.5 + 20 + 10 = 472.5
      assertNum('atomic RPC: invoice has correct subtotal (2*150 + 1*200 = 500)', rpcInv.subtotal, 500);
      assertNum('atomic RPC: invoice has correct line_discounts (25)', rpcLines.rows[1].line_discount, 25);
      assertNum('atomic RPC: invoice has correct line_taxes (17.5)', rpcLines.rows[1].line_tax, 17.5);
      const expectedGrand = round2(500 - 75 + 17.5 + 20 + 10);
      assertNum('atomic RPC: grand_total matches', rpcInv.grand_total, expectedGrand);
      assertNum('atomic RPC: remaining_balance = grand_total (no previous, no paid)', rpcInv.remaining_balance, expectedGrand);
      // due_date 2026-12-08 is in the past relative to test clock (2026-12-14), so status = overdue
      assert('atomic RPC: payment_status overdue for remaining > 0 and due_date in past', rpcInv.payment_status === 'overdue');

      // 2. Atomic creation failure: if line validation fails, no header should persist
      const failCreate = await a.query(
        `select public.create_invoice_with_lines($1::jsonb, $2::jsonb) as r`,
        [
          JSON.stringify({
            business_settings_id: S.A,
            invoice_date: '2026-12-01',
            customer_name: 'Fail Test Customer',
          }),
          JSON.stringify([
            // Missing product_name - should fail validation and leave no header
            { quantity: 1, unit_price: 100 },
          ]),
        ]
      );
      const failResult = failCreate.rows[0].r;
      assert('atomic RPC: validation failure returns success=false', failResult.success === false);
      assert('atomic RPC: validation failure has code', failResult.code === 'validation');
      // Verify no orphan header was created
      const orphanCount = await h.count(
        `select count(*) as c from public.sales_invoices where customer_name='Fail Test Customer'`
      );
      assertEq('atomic RPC: validation failure leaves no orphan header', orphanCount, 0);

      // 3. service_role atomic creation (simulated by bypassing subscription check)
      // The RPC allows service_role; verify it works without auth.uid()
      // We test this by calling with a client that has service_role context
      s = await h.userClient(U.A, { role: 'service_role' });
      const srCreate = await s.query(
        `select public.create_invoice_with_lines($1::jsonb, $2::jsonb) as r`,
        [
          JSON.stringify({
            business_settings_id: S.A,
            invoice_date: '2026-12-01',
            customer_name: 'Service Role Atomic Customer',
          }),
          JSON.stringify([
            { product_name: 'SR Item', quantity: 1, unit_price: 100 },
          ]),
        ]
      );
      const srResult = srCreate.rows[0].r;
      assert('service_role atomic RPC: creation succeeded', srResult.success === true, JSON.stringify(srResult));
      const srInvId = srResult.invoice.id;
      const srLines = await s.query('select * from public.sales_invoice_lines where invoice_id=$1', [srInvId]);
      assertEq('service_role atomic RPC: line persisted', srLines.rows.length, 1);

      // =====================================================================
      // New regression: INV-00009 preflight false positive (zero-total paid invoice)
      // =====================================================================
      // Verify the preflight payment-status query no longer flags zero-total paid invoices
      const zeroPaid = await a.query(
        `select * from public.sales_invoices
          where payment_status='paid' and grand_total=0 and amount_paid=0 and remaining_balance=0`
      );
      assert('preflight: zero-total paid invoices exist in test DB', zeroPaid.rows.length >= 1);
      // The detail query #7 in preflight must not flag these
      // Query structure matches preflight: (cond1) OR (cond2) OR (cond3)
      // cond3: remaining_balance > 0.005 AND amount_paid = 0 AND status not in ('unpaid','overdue')
      const detail7Flagged = await a.query(
        `select i.invoice_number from public.sales_invoices i
          where (round(coalesce(i.remaining_balance, 0), 2) <= 0.005
            and i.payment_status <> 'paid')
             or (round(coalesce(i.remaining_balance, 0), 2) > 0.005
                 and coalesce(i.amount_paid, 0) > 0 and i.payment_status <> 'partial')
             or (round(coalesce(i.remaining_balance, 0), 2) > 0.005
                 and coalesce(i.amount_paid, 0) = 0 and i.payment_status not in ('unpaid', 'overdue'))`
      );
      // Should NOT flag zero-total paid invoices (remaining=0, amount_paid=0, status=paid)
      // The third condition requires remaining_balance > 0.005, which excludes zero-balance
      const zeroPaidFlagged = detail7Flagged.rows.filter(r =>
        zeroPaid.rows.some(z => z.invoice_number === r.invoice_number)
      );
      assertEq('preflight: zero-total paid invoices NOT flagged by detail query #7', zeroPaidFlagged.length, 0);

    } finally {
      await closeAll(a, c1, c2, s);
    }
  });
}

module.exports = { run };
