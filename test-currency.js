// ============================================================
// CURRENCY CONVERSION TESTS
// ============================================================

function runCurrencyTests() {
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
  
  // Supported currencies
  const CURRENCIES = ['PKR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'];
  
  // Mock exchange rates (base: PKR)
  const mockRates = {
    PKR: 1,
    USD: 280,
    AED: 76.2,
    SAR: 74.6,
    EUR: 305,
    GBP: 355
  };
  
  // ----- TEST 1: Currency Code Validation -----
  assert("PKR is valid", CURRENCIES.includes('PKR'));
  assert("USD is valid", CURRENCIES.includes('USD'));
  assert("AED is valid", CURRENCIES.includes('AED'));
  assert("SAR is valid", CURRENCIES.includes('SAR'));
  assert("EUR is valid", CURRENCIES.includes('EUR'));
  assert("GBP is valid", CURRENCIES.includes('GBP'));
  assert("INR is invalid", !CURRENCIES.includes('INR'));
  assert("BTC is invalid", !CURRENCIES.includes('BTC'));
  
  // ----- TEST 2: Basic Conversion (PKR to others) -----
  const pkrAmount = 100000; // 100,000 PKR
  
  assert("100000 PKR = 357.14 USD", round2(pkrAmount / mockRates.USD) === 357.14);
  assert("100000 PKR = 1312.34 AED", round2(pkrAmount / mockRates.AED) === 1312.34);
  assert("100000 PKR = 1340.48 SAR", round2(pkrAmount / mockRates.SAR) === 1340.48);
  assert("100000 PKR = 327.87 EUR", round2(pkrAmount / mockRates.EUR) === 327.87);
  assert("100000 PKR = 281.69 GBP", round2(pkrAmount / mockRates.GBP) === 281.69);
  
  // ----- TEST 3: Reverse Conversion (Others to PKR) -----
  const usdAmount = 1000;
  assert("1000 USD = 280000 PKR", round2(usdAmount * mockRates.USD) === 280000);
  
  const aedAmount = 5000;
  assert("5000 AED = 381000 PKR", round2(aedAmount * mockRates.AED) === 381000);
  
  // ----- TEST 4: Cross-Currency Conversion -----
  // USD -> EUR via PKR
  const usdToEur = round4((1000 * mockRates.USD) / mockRates.EUR);
  assert("1000 USD = 918.03 EUR (via PKR)", usdToEur === 918.0328);
  
  // EUR -> GBP
  const eurToGbp = round4((1000 * mockRates.EUR) / mockRates.GBP);
  assert("1000 EUR = 859.15 GBP (via PKR)", eurToGbp === 859.1549);
  
  // ----- TEST 5: Round-trip Precision -----
  const originalPkr = 123456.78;
  const usd = round2(originalPkr / mockRates.USD);
  const backToPkr = round2(usd * mockRates.USD);
  const diff = Math.abs(originalPkr - backToPkr);
  assert("Round-trip PKR->USD->PKR diff < 1", diff < 1);
  
  const originalUsd = 5000.00;
  const pkr = round2(originalUsd * mockRates.USD);
  const backToUsd = round2(pkr / mockRates.USD);
  const diff2 = Math.abs(originalUsd - backToUsd);
  assert("Round-trip USD->PKR->USD diff < 0.01", diff2 < 0.01);
  
  // ----- TEST 6: Historical Snapshot (Rate Locking) -----
  // Simulate saving a rate at invoice creation time
  const invoiceDate = '2024-01-15';
  const snapshotRate = 278.5; // Historical rate on that date
  const invoiceAmountPkr = 50000;
  const invoiceAmountUsd = round2(invoiceAmountPkr / snapshotRate);
  
  // Later, current rate changes
  const currentRate = 280;
  const currentConversion = round2(invoiceAmountPkr / currentRate);
  
  assert("Historical rate locked: 50000 PKR @ 278.5 = 179.53 USD", invoiceAmountUsd === 179.53);
  assert("Current rate differs: 50000 PKR @ 280 = 178.57 USD", currentConversion === 178.57);
  assert("Historical != Current", invoiceAmountUsd !== currentConversion);
  
  // ----- TEST 7: Invoice with Multiple Currency Lines -----
  const lines = [
    { currency: 'PKR', amount: 100000, rate: 1 },
    { currency: 'USD', amount: 500, rate: 280 },
    { currency: 'AED', amount: 2000, rate: 76.2 },
    { currency: 'EUR', amount: 300, rate: 305 },
  ];
  
  let totalPkr = 0;
  for (const line of lines) {
    totalPkr += round2(line.amount * line.rate);
  }
  assert("Multi-currency invoice total in PKR = 483900", totalPkr === 483900);
  
  // ----- TEST 8: Currency Formatting -----
  function formatCurrency(amount, currency) {
    const symbols = {
      PKR: '₨',
      USD: '$',
      AED: 'د.إ',
      SAR: '﷼',
      EUR: '€',
      GBP: '£'
    };
    const symbol = symbols[currency] || currency;
    return `${symbol}${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  
  assert("Format PKR", formatCurrency(123456.78, 'PKR') === '₨123,456.78');
  assert("Format USD", formatCurrency(1234.56, 'USD') === '$1,234.56');
  assert("Format AED", formatCurrency(12345.67, 'AED') === 'د.إ12,345.67');
  assert("Format SAR", formatCurrency(12345.67, 'SAR') === '﷼12,345.67');
  assert("Format EUR", formatCurrency(1234.56, 'EUR') === '€1,234.56');
  assert("Format GBP", formatCurrency(1234.56, 'GBP') === '£1,234.56');
  
  // ----- TEST 9: Zero and Negative Handling -----
  assert("Zero PKR to USD = 0", round2(0 / mockRates.USD) === 0);
  assert("Zero USD to PKR = 0", round2(0 * mockRates.USD) === 0);
  
  // Negative amounts (credits/refunds)
  const refund = -5000;
  const refundUsd = round2(refund / mockRates.USD);
  assert("Negative PKR to USD = -17.86", refundUsd === -17.86);
  
  // ----- TEST 10: Large Numbers -----
  const largePkr = 1000000000; // 1 billion PKR
  const largeUsd = round2(largePkr / mockRates.USD);
  assert("1 billion PKR = 3,571,428.57 USD", largeUsd === 3571428.57);
  
  // ----- TEST 11: Rate Validation -----
  function isValidRate(rate) {
    return typeof rate === 'number' && rate > 0 && isFinite(rate);
  }
  
  assert("Valid rate 280", isValidRate(280));
  assert("Valid rate 0.001", isValidRate(0.001));
  assert("Invalid rate 0", !isValidRate(0));
  assert("Invalid rate -1", !isValidRate(-1));
  assert("Invalid rate NaN", !isValidRate(NaN));
  assert("Invalid rate Infinity", !isValidRate(Infinity));
  assert("Invalid rate '280'", !isValidRate('280'));
  
  // ----- TEST 12: Currency Precision Rules -----
  // PKR: 0 decimal places (rupees)
  // USD/AED/SAR/EUR/GBP: 2 decimal places
  function getDecimalPlaces(currency) {
    return currency === 'PKR' ? 0 : 2;
  }
  
  assert("PKR decimals = 0", getDecimalPlaces('PKR') === 0);
  assert("USD decimals = 2", getDecimalPlaces('USD') === 2);
  assert("AED decimals = 2", getDecimalPlaces('AED') === 2);
  assert("SAR decimals = 2", getDecimalPlaces('SAR') === 2);
  assert("EUR decimals = 2", getDecimalPlaces('EUR') === 2);
  assert("GBP decimals = 2", getDecimalPlaces('GBP') === 2);
  
  function roundForCurrency(amount, currency) {
    const decimals = getDecimalPlaces(currency);
    const factor = Math.pow(10, decimals);
    return Math.round(amount * factor) / factor;
  }
  
  assert("Round PKR 123.456 = 123", roundForCurrency(123.456, 'PKR') === 123);
  assert("Round USD 123.456 = 123.46", roundForCurrency(123.456, 'USD') === 123.46);
  assert("Round PKR 123.5 = 124", roundForCurrency(123.5, 'PKR') === 124);
  assert("Round USD 123.005 = 123.01", roundForCurrency(123.005, 'USD') === 123.01);
  
  // ----- SUMMARY -----
  console.log(`\n📊 CURRENCY TESTS: ${passed} passed, ${failed} failed`);
  return { passed, failed };
}

runCurrencyTests();