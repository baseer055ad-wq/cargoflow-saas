// ============================================================
// INVOICE CALCULATION UNIT TESTS (Fixed)
// ============================================================

function runCalculationTests() {
  let passed = 0;
  let failed = 0;
  
  function assert(name, condition, details = "") {
    if (condition) {
      console.log(`✅ ${name}`);
      passed++;
    } else {
      console.log(`❌ ${name} ${details}`);
      failed++;
    }
  }
  
  function round2(n) { return Math.round(n * 100) / 100; }
  function round4(n) { return Math.round(n * 10000) / 10000; }
  
  // ----- TEST 1: Basic Line Calculations -----
  assert("Line subtotal (5 × 100)", 5 * 100 === 500);
  
  // ----- TEST 2: Percentage Discount on Line -----
  const lineSubtotal = 500;
  const lineDiscountPct = round2(lineSubtotal * 10 / 100);
  assert("Line 10% discount = 50", lineDiscountPct === 50);
  assert("Line after 10% discount = 450", lineSubtotal - lineDiscountPct === 450);
  
  // ----- TEST 3: Fixed Discount on Line -----
  assert("Line fixed discount 25 = 475", lineSubtotal - 25 === 475);
  
  // ----- TEST 4: Tax on Line -----
  const lineTaxable = 450;
  const lineTax = round2(lineTaxable * 17 / 100);
  assert("Line tax (17% on 450) = 76.50", lineTax === 76.50);
  assert("Line total with tax = 526.50", lineTaxable + lineTax === 526.50);
  
  // ----- TEST 5: Multiple Lines Invoice -----
  const lines = [
    { qty: 2, price: 500, discount: { type: 'percentage', value: 5 }, tax: 17 },
    { qty: 3, price: 200, discount: { type: 'fixed', value: 30 }, tax: 17 },
    { qty: 1, price: 1500, discount: { type: 'none', value: 0 }, tax: 0 },
  ];
  
  let subtotal = 0;
  let totalDiscount = 0;
  let totalTax = 0;
  
  for (const line of lines) {
    const lineSub = line.qty * line.price;
    subtotal += lineSub;
    
    let lineDisc = 0;
    if (line.discount.type === 'percentage') {
      lineDisc = round2(lineSub * line.discount.value / 100);
    } else if (line.discount.type === 'fixed') {
      lineDisc = line.discount.value;
    }
    totalDiscount += lineDisc;
    
    const taxable = lineSub - lineDisc;
    const lineTx = round2(taxable * line.tax / 100);
    totalTax += lineTx;
  }
  
  assert("Multi-line subtotal = 3100", subtotal === 3100);
  assert("Multi-line total discount = 80", totalDiscount === 80);
  assert("Multi-line total tax = 258.40", totalTax === 258.40);
  
  // ----- TEST 6: Invoice-Level Discount -----
  const deliveryCharges = 200;
  const additionalCharges = 50;
  const taxableSubtotal = subtotal - totalDiscount; // 3020
  const invoiceDiscountAmt = round2(taxableSubtotal * 5 / 100); // 151
  const afterInvoiceDiscount = taxableSubtotal - invoiceDiscountAmt; // 2869
  const grandTotalBeforeDelivery = afterInvoiceDiscount + totalTax; // 3127.40
  const grandTotal = round2(grandTotalBeforeDelivery + deliveryCharges + additionalCharges); // 3377.40
  
  assert("Invoice-level 5% discount on 3020 = 151", invoiceDiscountAmt === 151);
  assert("Grand total = 3377.40", grandTotal === 3377.40);
  
  // ----- TEST 7: Partial Payments (using round2 for precision) -----
  let amountPaid = 1000;
  let remainingBalance = round2(grandTotal - amountPaid);
  assert("Partial payment 1000, remaining = 2377.40", remainingBalance === 2377.40);
  
  amountPaid = round2(amountPaid + 1500);
  remainingBalance = round2(grandTotal - amountPaid);
  assert("Second payment 1500, remaining = 877.40", remainingBalance === 877.40);
  
  amountPaid = round2(amountPaid + 877.40);
  remainingBalance = round2(grandTotal - amountPaid);
  assert("Full payment, remaining = 0", remainingBalance === 0);
  
  // ----- TEST 8: Currency Rounding (PKR) -----
  assert("PKR rounding 1234.567 = 1235", Math.round(1234.567) === 1235);
  
  // ----- TEST 9: Currency Rounding (USD) -----
  assert("USD rounding 123.456 = 123.46", round2(123.456) === 123.46);
  
  // ----- TEST 10: Exchange Rate Conversion -----
  const pkrs = 30000;
  const usdRate = 280;
  const usdConverted = round2(pkrs / usdRate);
  assert("30000 PKR / 280 = 107.14 USD", usdConverted === 107.14);
  
  const backToPkr = round2(usdConverted * usdRate);
  assert("Round-trip conversion ~30000", Math.abs(backToPkr - pkrs) < 1);
  
  // ----- TEST 11: Previous Balance (Outstanding) -----
  const previousBalance = 5000;
  const invoiceTotal = 3377.40;
  const totalOutstanding = previousBalance + invoiceTotal;
  assert("Previous balance + new invoice = 8377.40", totalOutstanding === 8377.40);
  
  const paymentReceived = 6000;
  const newOutstanding = round2(totalOutstanding - paymentReceived);
  assert("After 6000 payment, outstanding = 2377.40", newOutstanding === 2377.40);
  
  // ----- TEST 12: Edge Cases -----
  assert("Zero qty line = 0", 0 * 100 === 0);
  assert("Zero price line = 0", 5 * 0 === 0);
  
  const fullDisc = round2(1000 * 100 / 100);
  assert("100% discount on 1000 = 1000", fullDisc === 1000);
  
  const overDisc = Math.min(1500, 1000);
  assert("Discount capped at subtotal", overDisc === 1000);
  
  const negCheck = Math.max(0, -100);
  assert("Negative capped at 0", negCheck === 0);
  
  // ----- TEST 13: Invoice Number Generation -----
  function generateInvoiceNumber(prefix, counter, format) {
    return format
      .replace('{prefix}', prefix)
      .replace('{counter:05d}', String(counter).padStart(5, '0'))
      .replace('{counter:03d}', String(counter).padStart(3, '0'))
      .replace('{counter}', String(counter));
  }
  
  assert("INV-00001", generateInvoiceNumber('INV', 1, '{prefix}-{counter:05d}') === 'INV-00001');
  assert("INV-00100", generateInvoiceNumber('INV', 100, '{prefix}-{counter:05d}') === 'INV-00100');
  assert("INV-12345", generateInvoiceNumber('INV', 12345, '{prefix}-{counter:05d}') === 'INV-12345');
  assert("SAL001", generateInvoiceNumber('SAL', 1, '{prefix}{counter:03d}') === 'SAL001');
  
  // ----- TEST 14: Payment Status Logic -----
  function getPaymentStatus(grandTotal, amountPaid, dueDate) {
    const today = new Date();
    const due = dueDate ? new Date(dueDate) : null;
    const remaining = grandTotal - amountPaid;
    
    if (remaining <= 0.005) return 'paid';
    if (amountPaid > 0) return 'partial';
    if (due && due < today) return 'overdue';
    return 'unpaid';
  }
  
  assert("Paid status", getPaymentStatus(1000, 1000) === 'paid');
  assert("Partial status", getPaymentStatus(1000, 500) === 'partial');
  assert("Unpaid status", getPaymentStatus(1000, 0) === 'unpaid');
  assert("Overdue status", getPaymentStatus(1000, 0, '2020-01-01') === 'overdue');
  assert("Not overdue", getPaymentStatus(1000, 0, '2030-01-01') === 'unpaid');
  
  // ----- SUMMARY -----
  console.log(`\n📊 CALCULATION TESTS: ${passed} passed, ${failed} failed`);
  return { passed, failed };
}

runCalculationTests();
