'use strict';
const h = require('./harness');
const { U, S, assert, assertEq, assertNum, runGroup, closeAll } = h;
const { ctx } = require('./setup');

async function run() {
  // -------------------------------------------------------------------------
  await runGroup('1. successful edit preserving fields + due_date clearing', async () => {
    const a = await h.userClient(U.A);
    try {
      const { invoice } = await h.makeInvoice(a, U.A, S.A, 'T1-INV-001', {
        lines: [{ product_name: 'Original', quantity: 2, unit_price: 100 }],
        header: {
          invoice_date: '2026-11-20', due_date: '2027-02-15', purchase_order_ref: 'PO-123',
          currency: 'USD', exchange_rate: 285.5, customer_id: ctx.custA.id,
          customer_name: 'Customer One', customer_company_name: 'Cust Co',
          customer_address: '1 Main St', customer_phone: '123-456',
          customer_email: 'cust1@example.com', customer_reference: 'REF-9',
          payment_terms: 'Net 30', delivery_charges: 10, additional_charges: 5,
          previous_balance: 20, template_id: 'modern', terms_conditions: 'Terms X',
          notes: 'Notes Y', is_draft: false,
        },
      });
      ctx.invoices.t1 = invoice.id;
      const editLines = [{
        product_name: 'New Item', quantity: 3, unit_price: 50, unit: 'BOX',
        sku: 'SKU1', barcode: 'BC1', description: 'Desc', product_id: ctx.prodA.id,
        discount_type: 'percentage', discount_percentage: 10, tax_percentage: 5,
        product_snapshot: { foo: 'bar' },
      }];
      const r = await h.callEdit(a, invoice.id, 1, { notes: 'Updated note', customer_phone: '555' }, editLines);
      assert('edit succeeds', r.success === true, JSON.stringify(r));
      if (r.success) {
        const inv = r.invoice;
        assertEq('notes updated', inv.notes, 'Updated note');
        assertEq('customer_phone updated', inv.customer_phone, '555');
        assertEq('customer_name preserved', inv.customer_name, 'Customer One');
        assertEq('customer_company_name preserved', inv.customer_company_name, 'Cust Co');
        assertEq('customer_address preserved', inv.customer_address, '1 Main St');
        assertEq('customer_email preserved', inv.customer_email, 'cust1@example.com');
        assertEq('customer_reference preserved', inv.customer_reference, 'REF-9');
        assertEq('customer_id preserved', inv.customer_id, ctx.custA.id);
        assertEq('purchase_order_ref preserved', inv.purchase_order_ref, 'PO-123');
        assertEq('payment_terms preserved', inv.payment_terms, 'Net 30');
        assertEq('invoice_date preserved', inv.invoice_date, '2026-11-20');
        assertEq('due_date preserved', inv.due_date, '2027-02-15');
        assertEq('currency preserved', inv.currency, 'USD');
        assertNum('exchange_rate preserved', inv.exchange_rate, 285.5);
        assertEq('template_id preserved', inv.template_id, 'modern');
        assertEq('terms_conditions preserved', inv.terms_conditions, 'Terms X');
        assertEq('is_draft preserved', inv.is_draft, false);
        assertNum('delivery_charges preserved', inv.delivery_charges, 10);
        assertNum('additional_charges preserved', inv.additional_charges, 5);
        assertNum('previous_balance preserved', inv.previous_balance, 20);
        assertNum('subtotal computed', inv.subtotal, 150);
        assertNum('total_discount computed', inv.total_discount, 15);
        assertNum('total_tax computed', inv.total_tax, 6.75);
        assertNum('grand_total computed', inv.grand_total, 156.75);
        assertNum('remaining_balance computed', inv.remaining_balance, 176.75);
        assertNum('amount_paid preserved 0', inv.amount_paid, 0);
        assertEq('payment_status unpaid', inv.payment_status, 'unpaid');
        assertEq('revision incremented', inv.revision, 2);
      }
      const lines = await h.invoiceLines(invoice.id);
      assertEq('one line persisted', lines.length, 1);
      if (lines.length === 1) {
        const l = lines[0];
        assertEq('line product_id persisted', l.product_id, ctx.prodA.id);
        assertEq('line product_name', l.product_name, 'New Item');
        assertEq('line description', l.description, 'Desc');
        assertEq('line sku', l.sku, 'SKU1');
        assertEq('line barcode', l.barcode, 'BC1');
        assertNum('line quantity', l.quantity, 3);
        assertEq('line unit', l.unit, 'BOX');
        assertNum('line unit_price', l.unit_price, 50);
        assertEq('line discount_type', l.discount_type, 'percentage');
        assertNum('line discount_percentage', l.discount_percentage, 10);
        assertNum('line discount_fixed', l.discount_fixed, 0);
        assertNum('line line_discount', l.line_discount, 15);
        assertNum('line tax_percentage', l.tax_percentage, 5);
        assertNum('line line_tax', l.line_tax, 6.75);
        assertNum('line line_total', l.line_total, 141.75);
        assertEq('line product_snapshot', l.product_snapshot && l.product_snapshot.foo, 'bar');
      }
      // due_date clearing via ""
      const r2 = await h.callEdit(a, invoice.id, 2, { due_date: '' }, [{
        product_name: 'New Item', quantity: 3, unit_price: 50, unit: 'BOX',
        discount_type: 'percentage', discount_percentage: 10, tax_percentage: 5,
      }]);
      assert('edit with due_date="" succeeds', r2.success === true, JSON.stringify(r2));
      if (r2.success) {
        assertEq('due_date cleared to null', r2.invoice.due_date, null);
        assertEq('notes still preserved', r2.invoice.notes, 'Updated note');
        assertNum('grand_total unchanged', r2.invoice.grand_total, 156.75);
        assertEq('revision 3', r2.invoice.revision, 3);
      }
    } finally { await closeAll(a); }
  });

  // -------------------------------------------------------------------------
  await runGroup('2. failed edit after line replacement -> full rollback', async () => {
    const a = await h.userClient(U.A);
    const su = await h.su();
    try {
      const { invoice } = await h.makeInvoice(a, U.A, S.A, 'T2-INV-001', {
        lines: [
          { product_name: 'Original A', quantity: 2, unit_price: 100 },
          { product_name: 'Original B', quantity: 1, unit_price: 50 },
        ],
        header: { notes: 'Original', purchase_order_ref: 'PO-2' },
      });
      ctx.invoices.t2 = invoice.id;
      const origLines = await h.invoiceLines(invoice.id);
      const origIds = origLines.map((l) => l.id);

      // 2a: 50% line discount + 100% invoice discount => negative total rejected pre-DML
      const rBad = await h.callEdit(a, invoice.id, 1, {
        discount_type: 'percentage', discount_value: 100, notes: 'Should Not Persist',
      }, [{
        product_name: 'Disc Item', quantity: 1, unit_price: 100,
        discount_type: 'percentage', discount_percentage: 50,
      }]);
      assert('50% line + 100% invoice discount rejected', rBad.success === false && rBad.code === 'validation',
        JSON.stringify(rBad));
      let inv = await h.invoiceRow(invoice.id);
      assertEq('header notes unchanged after rejected discount', inv.notes, 'Original');
      assertEq('header discount_type unchanged', inv.discount_type, 'none');
      assertNum('header discount_value unchanged', inv.discount_value, 0);
      assertNum('header subtotal unchanged', inv.subtotal, 250);
      assertNum('header grand_total unchanged', inv.grand_total, 250);
      assertNum('header remaining_balance unchanged', inv.remaining_balance, 250);
      assertEq('header revision unchanged', inv.revision, 1);
      let lines = await h.invoiceLines(invoice.id);
      assertEq('original line count unchanged', lines.length, 2);
      assert('original line IDs unchanged', JSON.stringify(lines.map((l) => l.id)) === JSON.stringify(origIds));
      assert('original line names unchanged', lines[0].product_name === 'Original A' && lines[1].product_name === 'Original B');

      // 2b: force a failure AFTER line delete/insert and header update starts
      await su.query(`
        create or replace function public.test_fail_after_dml_fn() returns trigger
        language plpgsql as $$
        begin
          if new.notes = '__FAIL_AFTER_DML__' then
            raise exception 'BOOM_AFTER_DML: intentional test failure';
          end if;
          return new;
        end $$;
        create trigger zz_test_fail_after_dml
          before update on public.sales_invoices
          for each row execute function public.test_fail_after_dml_fn();
      `);
      let rFail;
      try {
        rFail = await h.callEdit(a, invoice.id, 1, { notes: '__FAIL_AFTER_DML__' }, [
          { product_name: 'Replacement 1', quantity: 1, unit_price: 10 },
          { product_name: 'Replacement 2', quantity: 1, unit_price: 20 },
          { product_name: 'Replacement 3', quantity: 1, unit_price: 30 },
        ]);
      } finally {
        await su.query('drop trigger if exists zz_test_fail_after_dml on public.sales_invoices');
        await su.query('drop function if exists public.test_fail_after_dml_fn()');
      }
      assert('post-DML trigger failure returns failure', rFail.success === false, JSON.stringify(rFail));
      assert('post-DML failure surfaces RAISE', /BOOM_AFTER_DML/.test(rFail.error || ''), JSON.stringify(rFail));
      inv = await h.invoiceRow(invoice.id);
      lines = await h.invoiceLines(invoice.id);
      assertEq('header notes rolled back', inv.notes, 'Original');
      assertEq('header PO ref rolled back/preserved', inv.purchase_order_ref, 'PO-2');
      assertNum('header grand_total rolled back', inv.grand_total, 250);
      assertNum('header remaining rolled back', inv.remaining_balance, 250);
      assertEq('header revision rolled back', inv.revision, 1);
      assertEq('line count rolled back to 2', lines.length, 2);
      assert('line IDs rolled back to originals',
        JSON.stringify(lines.map((l) => l.id)) === JSON.stringify(origIds));
      assert('original line product names restored',
        lines[0].product_name === 'Original A' && lines[1].product_name === 'Original B');
    } finally { await closeAll(a); }
  });

  // -------------------------------------------------------------------------
  await runGroup('3. simultaneous edits: stale revision rejected', async () => {
    const a = await h.userClient(U.A);
    const c1 = await h.userClient(U.A);
    const c2 = await h.userClient(U.A);
    try {
      const { invoice } = await h.makeInvoice(a, U.A, S.A, 'T3-INV-001', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 100 }],
      });
      ctx.invoices.t3 = invoice.id;
      await c1.query('begin');
      const r1 = await h.callEdit(c1, invoice.id, 1, { notes: 'First edit' }, [
        { product_name: 'Item', quantity: 1, unit_price: 110 },
      ]);
      assert('first concurrent edit succeeds (uncommitted)', r1.success === true && r1.revision === 2, JSON.stringify(r1));
      let resolved = false;
      await c2.query('begin');
      const p2 = h.callEdit(c2, invoice.id, 1, { notes: 'Second edit' }, [
        { product_name: 'Item', quantity: 1, unit_price: 120 },
      ]).then((r) => { resolved = true; return r; });
      const locked = await h.waitForLock('update_invoice_with_lines');
      assert('second edit is blocked on the invoice row lock', locked);
      await h.sleep(250);
      assert('second edit still pending before first commits', resolved === false);
      await c1.query('commit');
      const r2 = await p2;
      await c2.query('commit');
      assert('second edit rejected as stale_revision', r2.success === false && r2.code === 'stale_revision',
        JSON.stringify(r2));
      const inv = await h.invoiceRow(invoice.id);
      const lines = await h.invoiceLines(invoice.id);
      assertEq('final notes from first edit', inv.notes, 'First edit');
      assertNum('final grand_total from first edit', inv.grand_total, 110);
      assertEq('final revision 2 (second edit did not apply)', inv.revision, 2);
      assertEq('one line after concurrent edits', lines.length, 1);
      assertNum('final line unit_price from first edit', lines[0].unit_price, 110);
    } finally { await closeAll(a, c1, c2); }
  });

  // -------------------------------------------------------------------------
  await runGroup('4. concurrent editing + payment confirmation', async () => {
    const setupClient = await h.userClient(U.A);
    const c1 = await h.userClient(U.A);
    const c2 = await h.userClient(U.A);
    const c3 = await h.userClient(U.A);
    const c4 = await h.userClient(U.A);
    try {
      // 4a: edit first, payment waits, then records against edited balance
      const invA = (await h.makeInvoice(setupClient, U.A, S.A, 'T4-INV-A', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 1000 }],
      })).invoice;
      await c1.query('begin');
      const rEdit = await h.callEdit(c1, invA.id, 1, { notes: 'edit first' }, [
        { product_name: 'Item', quantity: 2, unit_price: 600 },
      ]);
      assert('concurrent edit holds lock and succeeds uncommitted',
        rEdit.success === true && rEdit.revision === 2, JSON.stringify(rEdit));
      let payResolved = false;
      await c2.query('begin');
      const pPay = h.callRecordPayment(c2, invA.id, {
        amount: '1200', payment_method: 'cash', payment_date: '2026-12-10', transaction_reference: 'C4A',
      }).then((r) => { payResolved = true; return r; });
      const locked = await h.waitForLock('record_invoice_payment');
      assert('payment waits on invoice lock held by edit', locked);
      await h.sleep(250);
      assert('payment still pending before edit commits', payResolved === false);
      await c1.query('commit');
      const rPay = await pPay;
      await c2.query('commit');
      assert('payment succeeds after edit commits', rPay.success === true, JSON.stringify(rPay));
      if (rPay.success) {
        assertEq('cash payment auto-verified', rPay.payment.status, 'verified');
        assertNum('cash payment amount', rPay.payment.amount, 1200);
        assert('cash payment created receipt', rPay.receipt && /^RCT-\d{5}$/.test(rPay.receipt.receipt_number));
        ctx.payments.t4a = rPay.payment.id;
      }
      const invAfter = await h.invoiceRow(invA.id);
      assertEq('edited revision kept', invAfter.revision, 2);
      assertNum('payment applied to edited grand_total', invAfter.grand_total, 1200);
      assertNum('amount_paid 1200', invAfter.amount_paid, 1200);
      assertNum('remaining_balance 0', invAfter.remaining_balance, 0);
      assertEq('payment_status paid', invAfter.payment_status, 'paid');
      assertEq('notes from edit preserved', invAfter.notes, 'edit first');
      const linesAfter = await h.invoiceLines(invA.id);
      assertEq('edited line retained', linesAfter.length, 1);
      assertNum('edited line price', linesAfter[0].unit_price, 600);
      assertNum('edited line qty', linesAfter[0].quantity, 2);

      // 4b: payment first, edit waits, then rejected because invoice settled
      const invB = (await h.makeInvoice(setupClient, U.A, S.A, 'T4-INV-B', {
        lines: [{ product_name: 'Item', quantity: 1, unit_price: 500 }],
      })).invoice;
      await c3.query('begin');
      const rPayB = await h.callRecordPayment(c3, invB.id, {
        amount: '500', payment_method: 'cash', payment_date: '2026-12-11', transaction_reference: 'C4B',
      });
      assert('cash settlement succeeds uncommitted', rPayB.success === true, JSON.stringify(rPayB));
      let editResolved = false;
      await c4.query('begin');
      const pEditB = h.callEdit(c4, invB.id, 1, { notes: 'should fail' }, [
        { product_name: 'Item', quantity: 1, unit_price: 700 },
      ]).then((r) => { editResolved = true; return r; });
      const lockedB = await h.waitForLock('update_invoice_with_lines');
      assert('edit waits on invoice lock held by payment', lockedB);
      await h.sleep(250);
      assert('edit still pending before payment commits', editResolved === false);
      await c3.query('commit');
      const rEditB = await pEditB;
      await c4.query('commit');
      assert('edit rejected after settlement commits',
        rEditB.success === false && rEditB.code === 'invoice_settled', JSON.stringify(rEditB));
      const invBAfter = await h.invoiceRow(invB.id);
      const linesBAfter = await h.invoiceLines(invB.id);
      assertEq('settled invoice revision unchanged', invBAfter.revision, 1);
      assertEq('settled invoice notes not changed', invBAfter.notes, null);
      assertNum('settled invoice grand_total unchanged', invBAfter.grand_total, 500);
      assertNum('settled invoice amount_paid 500', invBAfter.amount_paid, 500);
      assertEq('settled invoice status paid', invBAfter.payment_status, 'paid');
      assertEq('settled invoice kept original line count', linesBAfter.length, 1);
      assertNum('settled invoice kept original line price', linesBAfter[0].unit_price, 500);
    } finally { await closeAll(setupClient, c1, c2, c3, c4); }
  });
}

module.exports = { run };
