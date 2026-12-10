// ============================================================
// API INPUT VALIDATION (ZOD) TESTS
// ============================================================

import { z } from 'zod';

function runZodTests() {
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
  
  // ----- SCHEMAS (matching the API routes) -----
  
  // Currency codes
  const CurrencyCode = z.enum(['PKR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']);
  
  // Payment method for invoices (separate from subscription payments)
  const InvoicePaymentMethod = z.enum(['bank_transfer', 'easypaisa', 'tron']);
  
  // Business Settings
  const BusinessSettingsSchema = z.object({
    businessName: z.string().min(1).max(200),
    businessAddress: z.string().max(500).optional(),
    businessPhone: z.string().max(50).optional(),
    businessEmail: z.string().email().max(100).optional().or(z.literal('')),
    businessWebsite: z.string().url().max(100).optional().or(z.literal('')),
    taxNumber: z.string().max(50).optional(),
    defaultCurrency: CurrencyCode.default('PKR'),
    invoicePrefix: z.string().max(10).default('INV'),
    invoiceCounter: z.number().int().min(1).default(1),
    invoiceFormat: z.string().max(20).default('{prefix}-{counter:05d}'),
    defaultPaymentTerms: z.number().int().min(0).max(365).default(30),
    defaultTaxRate: z.number().min(0).max(100).default(17),
    termsAndConditions: z.string().max(2000).optional(),
    bankDetails: z.object({
      accountTitle: z.string().max(100).optional(),
      accountNumber: z.string().max(50).optional(),
      iban: z.string().max(50).optional(),
      bankName: z.string().max(100).optional(),
      branchCode: z.string().max(20).optional(),
      swiftCode: z.string().max(20).optional(),
    }).optional(),
  });
  
  // Payment Account
  const PaymentAccountSchema = z.object({
    method: InvoicePaymentMethod,
    accountName: z.string().min(1).max(100),
    accountDetails: z.record(z.string()),
    isDefault: z.boolean().default(false),
    isActive: z.boolean().default(true),
    displayOrder: z.number().int().min(0).default(0),
  });
  
  // Customer (from Party Directory)
  const CustomerSchema = z.object({
    name: z.string().min(1).max(200),
    email: z.string().email().max(100).optional().or(z.literal('')),
    phone: z.string().max(50).optional(),
    address: z.string().max(500).optional(),
    city: z.string().max(100).optional(),
    country: z.string().max(100).default('Pakistan'),
    taxNumber: z.string().max(50).optional(),
    creditLimit: z.number().min(0).default(0),
    paymentTerms: z.number().int().min(0).max(365).default(30),
    currency: CurrencyCode.default('PKR'),
    notes: z.string().max(1000).optional(),
    tags: z.array(z.string()).default([]),
  });
  
  // Product (from Product Library)
  const ProductSchema = z.object({
    name: z.string().min(1).max(200),
    sku: z.string().max(50).optional(),
    description: z.string().max(2000).optional(),
    category: z.string().max(100).optional(),
    unit: z.string().max(20).default('PCS'),
    unitPrice: z.number().min(0),
    costPrice: z.number().min(0).optional(),
    taxRate: z.number().min(0).max(100).default(17),
    discountRate: z.number().min(0).max(100).default(0),
    trackInventory: z.boolean().default(false),
    stockQuantity: z.number().int().min(0).default(0),
    lowStockThreshold: z.number().int().min(0).default(10),
    currency: CurrencyCode.default('PKR'),
    tags: z.array(z.string()).default([]),
    isActive: z.boolean().default(true),
  });
  
  // Invoice Line Item
  const InvoiceLineSchema = z.object({
    productId: z.string().uuid().optional(),
    productName: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    quantity: z.number().min(0.001),
    unit: z.string().max(20),
    unitPrice: z.number().min(0),
    discountType: z.enum(['none', 'percentage', 'fixed']).default('none'),
    discountValue: z.number().min(0).max(100).default(0),
    taxRate: z.number().min(0).max(100).default(0),
    sortOrder: z.number().int().default(0),
  });
  
  // Invoice
  const InvoiceSchema = z.object({
    customerId: z.string().uuid(),
    invoiceDate: z.string().date(),
    dueDate: z.string().date().optional(),
    currency: CurrencyCode.default('PKR'),
    exchangeRate: z.number().positive().default(1),
    lines: z.array(InvoiceLineSchema).min(1),
    invoiceDiscountType: z.enum(['none', 'percentage', 'fixed']).default('none'),
    invoiceDiscountValue: z.number().min(0).max(100).default(0),
    deliveryCharges: z.number().min(0).default(0),
    additionalCharges: z.number().min(0).default(0),
    previousBalance: z.number().default(0),
    paymentTerms: z.number().int().min(0).max(365).default(30),
    notes: z.string().max(2000).optional(),
    termsAndConditions: z.string().max(2000).optional(),
    status: z.enum(['draft', 'sent', 'paid', 'partial', 'overdue', 'cancelled']).default('draft'),
  });
  
  // Payment
  const PaymentSchema = z.object({
    invoiceId: z.string().uuid(),
    customerId: z.string().uuid(),
    amount: z.number().positive(),
    currency: CurrencyCode.default('PKR'),
    exchangeRate: z.number().positive().default(1),
    paymentMethod: InvoicePaymentMethod,
    paymentDate: z.string().date(),
    reference: z.string().max(100).optional(),
    notes: z.string().max(500).optional(),
    bankAccountId: z.string().uuid().optional(),
    easypaisaNumber: z.string().max(20).optional(),
    tronTxHash: z.string().max(100).optional(),
  });
  
  // Receipt
  const ReceiptSchema = z.object({
    paymentId: z.string().uuid(),
    receiptNumber: z.string().max(50).optional(),
    receiptDate: z.string().date().default(() => new Date().toISOString().split('T')[0]),
    template: z.enum(['standard', 'thermal-58mm', 'thermal-80mm']).default('standard'),
    notes: z.string().max(500).optional(),
  });
  
  // Currency Conversion
  const CurrencyConversionSchema = z.object({
    from: CurrencyCode,
    to: CurrencyCode,
    amount: z.number().positive(),
    date: z.string().date().optional(), // for historical rates
  });
  
  // Report Filters
  const ReportFilterSchema = z.object({
    dateFrom: z.string().date(),
    dateTo: z.string().date(),
    currency: CurrencyCode.optional(),
    customerId: z.string().uuid().optional(),
    productId: z.string().uuid().optional(),
    paymentMethod: InvoicePaymentMethod.optional(),
    groupBy: z.enum(['day', 'week', 'month', 'year']).default('day'),
  });
  
  // Admin TRON Wallet Update
  const AdminTronWalletSchema = z.object({
    walletAddress: z.string().length(34).regex(/^T[1-9A-HJ-NP-Za-km-z]{33}$/),
    network: z.enum(['mainnet', 'testnet']).default('mainnet'),
  });
  
  // Admin TRON Verification
  const AdminTronVerificationSchema = z.object({
    invoiceId: z.string().uuid(),
    action: z.enum(['approve', 'reject']),
    txHash: z.string().max(100).optional(),
    notes: z.string().max(500).optional(),
  });
  
  // ----- TEST HELPER -----
  function testValid(schema, data, testName) {
    try {
      const result = schema.parse(data);
      assert(testName, true);
      return result;
    } catch (e) {
      assert(testName, false, `- ${e.errors?.[0]?.message || e.message}`);
      return null;
    }
  }
  
  function testInvalid(schema, data, testName) {
    try {
      schema.parse(data);
      assert(testName, false, '- should have failed');
      return false;
    } catch (e) {
      assert(testName, true);
      return true;
    }
  }
  
  // ----- TESTS -----
  
  console.log('\n--- Business Settings ---');
  testValid(BusinessSettingsSchema, {
    businessName: 'Test Company',
    businessAddress: '123 Test St',
    businessPhone: '+92-300-1234567',
    businessEmail: 'test@company.com',
    businessWebsite: 'https://company.com',
    taxNumber: 'NTN-1234567',
    defaultCurrency: 'PKR',
    invoicePrefix: 'INV',
    invoiceCounter: 1,
    invoiceFormat: 'INV-{counter:05d}',
    defaultPaymentTerms: 30,
    defaultTaxRate: 17,
    termsAndConditions: 'Terms...',
    bankDetails: {
      accountTitle: 'Test Company',
      accountNumber: '123456789',
      iban: 'PK12BANK0000001234567890',
      bankName: 'Test Bank',
      branchCode: '0001',
      swiftCode: 'BANKPKKA',
    }
  }, 'Valid business settings');
  
  testValid(BusinessSettingsSchema, {
    businessName: 'Minimal Company',
  }, 'Minimal business settings');
  
  testInvalid(BusinessSettingsSchema, {
    businessName: '', // empty
  }, 'Empty business name rejected');
  
  testInvalid(BusinessSettingsSchema, {
    businessName: 'A'.repeat(201), // too long
  }, 'Too long business name rejected');
  
  testInvalid(BusinessSettingsSchema, {
    businessName: 'Test',
    businessEmail: 'invalid-email',
  }, 'Invalid email rejected');
  
  testInvalid(BusinessSettingsSchema, {
    businessName: 'Test',
    businessWebsite: 'not-a-url',
  }, 'Invalid website rejected');
  
  testInvalid(BusinessSettingsSchema, {
    businessName: 'Test',
    defaultCurrency: 'INR', // not supported
  }, 'Unsupported currency rejected');
  
  testInvalid(BusinessSettingsSchema, {
    businessName: 'Test',
    defaultTaxRate: 150, // > 100
  }, 'Tax rate > 100 rejected');
  
  console.log('\n--- Payment Account ---');
  testValid(PaymentAccountSchema, {
    method: 'bank_transfer',
    accountName: 'Main Bank Account',
    accountDetails: { iban: 'PK12...', bank: 'HBL' },
    isDefault: true,
    isActive: true,
    displayOrder: 1,
  }, 'Valid bank transfer account');
  
  testValid(PaymentAccountSchema, {
    method: 'easypaisa',
    accountName: 'Easypaisa',
    accountDetails: { number: '03001234567' },
  }, 'Valid easypaisa account');
  
  testValid(PaymentAccountSchema, {
    method: 'tron',
    accountName: 'TRON Wallet',
    accountDetails: { address: 'TPATBA8QEh6pU7NfspxaQDujv9Z4NRyWMt' },
  }, 'Valid TRON account');
  
  testInvalid(PaymentAccountSchema, {
    method: 'jazzcash', // not supported for invoices
    accountName: 'Test',
    accountDetails: {},
  }, 'JazzCash rejected (not for invoices)');
  
  testInvalid(PaymentAccountSchema, {
    method: 'bank_transfer',
    accountName: '',
    accountDetails: {},
  }, 'Empty account name rejected');
  
  console.log('\n--- Customer ---');
  testValid(CustomerSchema, {
    name: 'ABC Company',
    email: 'abc@company.com',
    phone: '+92-300-1234567',
    address: '123 Business Ave',
    city: 'Karachi',
    country: 'Pakistan',
    taxNumber: 'NTN-7654321',
    creditLimit: 500000,
    paymentTerms: 30,
    currency: 'PKR',
    notes: 'VIP customer',
    tags: ['wholesale', 'vip'],
  }, 'Valid customer');
  
  testValid(CustomerSchema, {
    name: 'Simple Customer',
  }, 'Minimal customer');
  
  testInvalid(CustomerSchema, {
    name: '',
  }, 'Empty customer name rejected');
  
  testInvalid(CustomerSchema, {
    name: 'Test',
    email: 'not-an-email',
  }, 'Invalid customer email rejected');
  
  testInvalid(CustomerSchema, {
    name: 'Test',
    creditLimit: -1000,
  }, 'Negative credit limit rejected');
  
  console.log('\n--- Product ---');
  testValid(ProductSchema, {
    name: 'Widget Pro',
    sku: 'WID-PRO-001',
    description: 'Professional widget',
    category: 'Electronics',
    unit: 'PCS',
    unitPrice: 1500,
    costPrice: 1000,
    taxRate: 17,
    discountRate: 5,
    trackInventory: true,
    stockQuantity: 100,
    lowStockThreshold: 10,
    currency: 'PKR',
    tags: ['featured', 'bestseller'],
    isActive: true,
  }, 'Valid product');
  
  testValid(ProductSchema, {
    name: 'Basic Service',
    unit: 'HRS',
    unitPrice: 5000,
  }, 'Minimal service product');
  
  testInvalid(ProductSchema, {
    name: '',
    unitPrice: 100,
  }, 'Empty product name rejected');
  
  testInvalid(ProductSchema, {
    name: 'Test',
    unitPrice: -50,
  }, 'Negative price rejected');
  
  testInvalid(ProductSchema, {
    name: 'Test',
    unitPrice: 100,
    taxRate: 150,
  }, 'Tax rate > 100 rejected');
  
  console.log('\n--- Invoice Line ---');
  testValid(InvoiceLineSchema, {
    productId: '550e8400-e29b-41d4-a716-446655440000',
    productName: 'Widget A',
    description: 'Standard widget',
    quantity: 5,
    unit: 'PCS',
    unitPrice: 100,
    discountType: 'percentage',
    discountValue: 10,
    taxRate: 17,
    sortOrder: 1,
  }, 'Valid invoice line with all fields');
  
  testValid(InvoiceLineSchema, {
    productName: 'Service',
    quantity: 1,
    unit: 'HRS',
    unitPrice: 5000,
  }, 'Minimal invoice line');
  
  testInvalid(InvoiceLineSchema, {
    productName: '',
    quantity: 1,
    unit: 'PCS',
    unitPrice: 100,
  }, 'Empty product name rejected');
  
  testInvalid(InvoiceLineSchema, {
    productName: 'Test',
    quantity: 0,
    unit: 'PCS',
    unitPrice: 100,
  }, 'Zero quantity rejected');
  
  testInvalid(InvoiceLineSchema, {
    productName: 'Test',
    quantity: 1,
    unit: 'PCS',
    unitPrice: -10,
  }, 'Negative price rejected');
  
  testInvalid(InvoiceLineSchema, {
    productName: 'Test',
    quantity: 1,
    unit: 'PCS',
    unitPrice: 100,
    discountType: 'percentage',
    discountValue: 150, // > 100
  }, 'Discount > 100% rejected');
  
  console.log('\n--- Invoice ---');
  const validInvoice = {
    customerId: '550e8400-e29b-41d4-a716-446655440000',
    invoiceDate: '2024-01-15',
    dueDate: '2024-02-15',
    currency: 'PKR',
    exchangeRate: 1,
    lines: [
      {
        productName: 'Widget A',
        quantity: 5,
        unit: 'PCS',
        unitPrice: 100,
        discountType: 'percentage',
        discountValue: 10,
        taxRate: 17,
      }
    ],
    invoiceDiscountType: 'none',
    invoiceDiscountValue: 0,
    deliveryCharges: 0,
    additionalCharges: 0,
    previousBalance: 0,
    paymentTerms: 30,
    notes: 'Thank you!',
    status: 'draft',
  };
  
  testValid(InvoiceSchema, validInvoice, 'Valid invoice');
  
  testInvalid(InvoiceSchema, {
    ...validInvoice,
    customerId: 'not-a-uuid',
  }, 'Invalid customer UUID rejected');
  
  testInvalid(InvoiceSchema, {
    ...validInvoice,
    invoiceDate: 'not-a-date',
  }, 'Invalid invoice date rejected');
  
  testInvalid(InvoiceSchema, {
    ...validInvoice,
    currency: 'BTC',
  }, 'Unsupported currency rejected');
  
  testInvalid(InvoiceSchema, {
    ...validInvoice,
    lines: [],
  }, 'Empty lines rejected');
  
  testInvalid(InvoiceSchema, {
    ...validInvoice,
    exchangeRate: -1,
  }, 'Negative exchange rate rejected');
  
  console.log('\n--- Payment ---');
  testValid(PaymentSchema, {
    invoiceId: '550e8400-e29b-41d4-a716-446655440000',
    customerId: '550e8400-e29b-41d4-a716-446655440001',
    amount: 50000,
    currency: 'PKR',
    exchangeRate: 1,
    paymentMethod: 'bank_transfer',
    paymentDate: '2024-01-20',
    reference: 'TXN123456',
    notes: 'Payment for INV-00001',
  }, 'Valid bank transfer payment');
  
  testValid(PaymentSchema, {
    invoiceId: '550e8400-e29b-41d4-a716-446655440000',
    customerId: '550e8400-e29b-41d4-a716-446655440001',
    amount: 28000, // 100 TRX * 280 = 28000 PKR
    currency: 'PKR',
    exchangeRate: 280,
    paymentMethod: 'tron',
    paymentDate: '2024-01-20',
    tronTxHash: '0xabc123...',
  }, 'Valid TRON payment (amount in PKR with exchange rate)');
  
  testValid(PaymentSchema, {
    invoiceId: '550e8400-e29b-41d4-a716-446655440000',
    customerId: '550e8400-e29b-41d4-a716-446655440001',
    amount: 25000,
    currency: 'PKR',
    exchangeRate: 1,
    paymentMethod: 'easypaisa',
    paymentDate: '2024-01-20',
    easypaisaNumber: '03001234567',
  }, 'Valid Easypaisa payment');
  
  testInvalid(PaymentSchema, {
    invoiceId: '550e8400-e29b-41d4-a716-446655440000',
    customerId: '550e8400-e29b-41d4-a716-446655440001',
    amount: -100,
    currency: 'PKR',
    paymentMethod: 'bank_transfer',
    paymentDate: '2024-01-20',
  }, 'Negative amount rejected');
  
  testInvalid(PaymentSchema, {
    invoiceId: '550e8400-e29b-41d4-a716-446655440000',
    customerId: '550e8400-e29b-41d4-a716-446655440001',
    amount: 100,
    currency: 'PKR',
    paymentMethod: 'jazzcash',
    paymentDate: '2024-01-20',
  }, 'JazzCash rejected for invoices');
  
  console.log('\n--- Receipt ---');
  testValid(ReceiptSchema, {
    paymentId: '550e8400-e29b-41d4-a716-446655440000',
    receiptNumber: 'RCP-00001',
    template: 'standard',
  }, 'Valid standard receipt');
  
  testValid(ReceiptSchema, {
    paymentId: '550e8400-e29b-41d4-a716-446655440000',
    template: 'thermal-80mm',
  }, 'Valid thermal receipt');
  
  testInvalid(ReceiptSchema, {
    paymentId: 'not-a-uuid',
  }, 'Invalid payment UUID rejected');
  
  console.log('\n--- Currency Conversion ---');
  testValid(CurrencyConversionSchema, {
    from: 'PKR',
    to: 'USD',
    amount: 100000,
  }, 'Valid PKR to USD conversion');
  
  testValid(CurrencyConversionSchema, {
    from: 'USD',
    to: 'PKR',
    amount: 1000,
    date: '2024-01-15',
  }, 'Valid historical conversion');
  
  testInvalid(CurrencyConversionSchema, {
    from: 'PKR',
    to: 'USD',
    amount: -100,
  }, 'Negative amount rejected');
  
  testInvalid(CurrencyConversionSchema, {
    from: 'BTC',
    to: 'USD',
    amount: 100,
  }, 'Unsupported from currency rejected');
  
  console.log('\n--- Report Filters ---');
  testValid(ReportFilterSchema, {
    dateFrom: '2024-01-01',
    dateTo: '2024-01-31',
    currency: 'PKR',
    groupBy: 'day',
  }, 'Valid report filter');
  
  testValid(ReportFilterSchema, {
    dateFrom: '2024-01-01',
    dateTo: '2024-12-31',
    groupBy: 'month',
  }, 'Valid yearly report filter');
  
  // Note: Basic schema doesn't validate dateFrom <= dateTo (would need .refine())
  testValid(ReportFilterSchema, {
    dateFrom: '2024-01-31',
    dateTo: '2024-01-01',
  }, 'Date from > to accepted (cross-field validation not in schema)');
  
  console.log('\n--- Admin TRON Wallet ---');
  testValid(AdminTronWalletSchema, {
    walletAddress: 'TPATBA8QEh6pU7NfspxaQDujv9Z4NRyWMt',
    network: 'mainnet',
  }, 'Valid admin TRON wallet');
  
  testValid(AdminTronWalletSchema, {
    walletAddress: 'T' + 'A'.repeat(33),
    network: 'testnet',
  }, 'Valid testnet wallet');
  
  testInvalid(AdminTronWalletSchema, {
    walletAddress: 'TPATBA8QEh6pU7NfspxaQDujv9Z4NRyWM', // 33 chars
    network: 'mainnet',
  }, '33-char wallet rejected');
  
  testInvalid(AdminTronWalletSchema, {
    walletAddress: 'XPATBA8QEh6pU7NfspxaQDujv9Z4NRyWMt', // wrong prefix
    network: 'mainnet',
  }, 'Wrong prefix rejected');
  
  testInvalid(AdminTronWalletSchema, {
    walletAddress: 'TPATBA8QEh6pU7NfspxaQDujv9Z4NRyWM0', // contains 0
    network: 'mainnet',
  }, 'Wallet with 0 rejected');
  
  console.log('\n--- Admin TRON Verification ---');
  testValid(AdminTronVerificationSchema, {
    invoiceId: '550e8400-e29b-41d4-a716-446655440000',
    action: 'approve',
    txHash: '0xabc123...',
    notes: 'Verified on tronscan',
  }, 'Valid approval');
  
  testValid(AdminTronVerificationSchema, {
    invoiceId: '550e8400-e29b-41d4-a716-446655440000',
    action: 'reject',
    notes: 'Wrong amount',
  }, 'Valid rejection');
  
  testInvalid(AdminTronVerificationSchema, {
    invoiceId: '550e8400-e29b-41d4-a716-446655440000',
    action: 'pending', // not allowed
  }, 'Invalid action rejected');
  
  // ----- SUMMARY -----
  console.log(`\n📊 ZOD VALIDATION TESTS: ${passed} passed, ${failed} failed`);
  return { passed, failed };
}

runZodTests();