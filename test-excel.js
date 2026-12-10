// ============================================================
// EXCEL GENERATION TESTS
// ============================================================

import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';

async function runExcelTests() {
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
  
  const outputDir = 'test-output/excel';
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }
  
  // ----- TEST 1: Basic Workbook Creation -----
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Test');
    ws.addRow(['A', 'B', 'C']);
    ws.addRow([1, 2, 3]);
    const buf = await wb.xlsx.writeBuffer();
    assert("Basic workbook creation", buf.length > 0);
    
    fs.writeFileSync(path.join(outputDir, 'test-basic.xlsx'), buf);
  } catch (e) {
    assert("Basic workbook creation", false, e.message);
  }
  
  // ----- TEST 2: Invoice Export -----
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Invoice');
    
    // Header
    ws.mergeCells('A1:G1');
    ws.getCell('A1').value = 'SALES INVOICE';
    ws.getCell('A1').font = { bold: true, size: 16 };
    ws.getCell('A1').alignment = { horizontal: 'center' };
    
    // Invoice details
    ws.getCell('A3').value = 'Invoice #:';
    ws.getCell('B3').value = 'INV-00001';
    ws.getCell('A4').value = 'Date:';
    ws.getCell('B4').value = new Date('2024-01-15');
    ws.getCell('A5').value = 'Due Date:';
    ws.getCell('B5').value = new Date('2024-02-15');
    ws.getCell('A6').value = 'Customer:';
    ws.getCell('B6').value = 'ABC Company';
    
    // Line items header
    const headers = ['#', 'Product', 'Description', 'Qty', 'Unit Price', 'Discount', 'Tax %', 'Line Total'];
    const headerRow = ws.addRow(headers);
    headerRow.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
      cell.font = { ...cell.font, color: { argb: 'FFFFFFFF' } };
      cell.border = {
        top: { style: 'thin' },
        bottom: { style: 'thin' },
        left: { style: 'thin' },
        right: { style: 'thin' }
      };
    });
    
    // Line items
    const items = [
      { num: 1, product: 'Widget A', desc: 'Standard widget', qty: 5, price: 100, discount: 0, tax: 17 },
      { num: 2, product: 'Widget B', desc: 'Premium widget', qty: 3, price: 200, discount: 10, tax: 17 },
    ];
    
    for (const item of items) {
      const lineTotal = item.qty * item.price * (1 - item.discount / 100) * (1 + item.tax / 100);
      const row = ws.addRow([item.num, item.product, item.desc, item.qty, item.price, item.discount, item.tax, Math.round(lineTotal * 100) / 100]);
      row.eachCell((cell) => {
        cell.border = {
          top: { style: 'thin' },
          bottom: { style: 'thin' },
          left: { style: 'thin' },
          right: { style: 'thin' }
        };
      });
    }
    
    // Totals
    ws.addRow([]);
    const totalRow = ws.addRow(['', '', '', '', '', 'Subtotal:', '', 500 + 600]);
    totalRow.getCell(6).font = { bold: true };
    totalRow.getCell(8).font = { bold: true };
    
    const taxRow = ws.addRow(['', '', '', '', '', 'Tax (17%):', '', 187]);
    taxRow.getCell(6).font = { bold: true };
    taxRow.getCell(8).font = { bold: true };
    
    const grandRow = ws.addRow(['', '', '', '', '', 'Grand Total:', '', 1187]);
    grandRow.getCell(6).font = { bold: true };
    grandRow.getCell(8).font = { bold: true };
    
    // Formulas test
    ws.getCell('H10').value = { formula: 'H7+H8', result: 1187 };
    
    const buf = await wb.xlsx.writeBuffer();
    assert("Invoice export with formulas", buf.length > 0);
    assert("Formula present", ws.getCell('H10').value && ws.getCell('H10').value.formula);
    
    fs.writeFileSync(path.join(outputDir, 'test-invoice.xlsx'), buf);
  } catch (e) {
    assert("Invoice export with formulas", false, e.message);
  }
  
  // ----- TEST 3: Sales Report Export -----
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sales Report');
    
    // Title
    ws.mergeCells('A1:F1');
    ws.getCell('A1').value = 'DAILY SALES REPORT';
    ws.getCell('A1').font = { bold: true, size: 14 };
    ws.getCell('A1').alignment = { horizontal: 'center' };
    
    ws.mergeCells('A2:F2');
    ws.getCell('A2').value = 'Period: 2024-01-01 to 2024-01-31';
    ws.getCell('A2').alignment = { horizontal: 'center' };
    
    // Summary
    ws.getCell('A4').value = 'Metric';
    ws.getCell('B4').value = 'Value';
    ws.getCell('A4').font = { bold: true };
    ws.getCell('B4').font = { bold: true };
    
    const summary = [
      ['Total Invoices', 150],
      ['Total Revenue', 2500000],
      ['Total Tax', 425000],
      ['Outstanding', 500000],
      ['Avg Invoice', 16666.67],
    ];
    
    for (const [metric, value] of summary) {
      const row = ws.addRow([metric, value]);
      if (typeof value === 'number' && value > 1000) {
        row.getCell(2).numFmt = '#,##0.00';
      }
    }
    
    // Daily breakdown
    ws.addRow([]);
    ws.addRow([]);
    const dailyHeaders = ['Date', 'Invoices', 'Revenue', 'Tax', 'Payments', 'Outstanding'];
    const dhRow = ws.addRow(dailyHeaders);
    dhRow.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
      cell.font = { ...cell.font, color: { argb: 'FFFFFFFF' } };
    });
    
    const dailyData = [
      ['2024-01-01', 5, 100000, 17000, 80000, 20000],
      ['2024-01-02', 3, 60000, 10200, 40000, 20000],
      ['2024-01-03', 7, 140000, 23800, 120000, 20000],
    ];
    
    for (const d of dailyData) {
      ws.addRow(d);
    }
    
    // Totals row with formulas
    const lastRow = ws.rowCount;
    const totalRow = ws.addRow([
      'TOTAL',
      { formula: `SUM(B${lastRow-2}:B${lastRow})`, result: 15 },
      { formula: `SUM(C${lastRow-2}:C${lastRow})`, result: 300000 },
      { formula: `SUM(D${lastRow-2}:D${lastRow})`, result: 51000 },
      { formula: `SUM(E${lastRow-2}:E${lastRow})`, result: 240000 },
      { formula: `SUM(F${lastRow-2}:F${lastRow})`, result: 60000 },
    ]);
    totalRow.eachCell((cell) => {
      cell.font = { bold: true };
    });
    
    const buf = await wb.xlsx.writeBuffer();
    assert("Sales report export with formulas", buf.length > 0);
    assert("SUM formulas present", totalRow.getCell(2).value && totalRow.getCell(2).value.formula);
    
    fs.writeFileSync(path.join(outputDir, 'test-sales-report.xlsx'), buf);
  } catch (e) {
    assert("Sales report export with formulas", false, e.message);
  }
  
  // ----- TEST 4: Customer Outstanding Report -----
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Customer Outstanding');
    
    ws.mergeCells('A1:E1');
    ws.getCell('A1').value = 'CUSTOMER OUTSTANDING BALANCES';
    ws.getCell('A1').font = { bold: true, size: 14 };
    ws.getCell('A1').alignment = { horizontal: 'center' };
    
    const headers = ['Customer', 'Total Invoiced', 'Total Paid', 'Outstanding', 'Status'];
    const hRow = ws.addRow(headers);
    hRow.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
      cell.font = { ...cell.font, color: { argb: 'FFFFFFFF' } };
    });
    
    const customers = [
      ['ABC Corp', 500000, 300000, 200000, 'Partial'],
      ['XYZ Ltd', 200000, 200000, 0, 'Paid'],
      ['PQR Inc', 100000, 0, 100000, 'Unpaid'],
      ['LMN Co', 750000, 600000, 150000, 'Partial'],
    ];
    
    for (const c of customers) {
      ws.addRow(c);
    }
    
    // Conditional formatting for status
    ws.getColumn(5).eachCell((cell, rowNumber) => {
      if (rowNumber > 2) {
        if (cell.value === 'Paid') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC6EFCE' } };
          cell.font = { color: { argb: 'FF006100' } };
        } else if (cell.value === 'Unpaid') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
          cell.font = { color: { argb: 'FF9C0006' } };
        } else {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEB9C' } };
          cell.font = { color: { argb: 'FF9C6500' } };
        }
      }
    });
    
    const buf = await wb.xlsx.writeBuffer();
    assert("Customer outstanding report with conditional formatting", buf.length > 0);
    
    fs.writeFileSync(path.join(outputDir, 'test-customer-outstanding.xlsx'), buf);
  } catch (e) {
    assert("Customer outstanding report with conditional formatting", false, e.message);
  }
  
  // ----- TEST 5: Product Sales Summary -----
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Product Sales');
    
    const headers = ['Product', 'Category', 'Qty Sold', 'Unit Price', 'Revenue', 'Margin %'];
    const hRow = ws.addRow(headers);
    hRow.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
      cell.font = { ...cell.font, color: { argb: 'FFFFFFFF' } };
    });
    
    const products = [
      ['Widget A', 'Electronics', 150, 100, 15000, 25],
      ['Widget B', 'Electronics', 80, 200, 16000, 30],
      ['Gadget X', 'Accessories', 200, 50, 10000, 20],
      ['Tool Y', 'Tools', 60, 300, 18000, 35],
    ];
    
    for (const p of products) {
      ws.addRow(p);
    }
    
    // Auto-filter
    ws.autoFilter = {
      from: { row: 2, column: 1 },
      to: { row: 5, column: 6 }
    };
    
    // Column widths
    ws.columns = [
      { width: 20 },
      { width: 15 },
      { width: 12 },
      { width: 12 },
      { width: 14 },
      { width: 12 }
    ];
    
    const buf = await wb.xlsx.writeBuffer();
    assert("Product sales summary with auto-filter", buf.length > 0);
    assert("Auto-filter configured", ws.autoFilter !== undefined);
    
    fs.writeFileSync(path.join(outputDir, 'test-product-sales.xlsx'), buf);
  } catch (e) {
    assert("Product sales summary with auto-filter", false, e.message);
  }
  
  // ----- TEST 6: Read back and verify -----
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(outputDir, 'test-invoice.xlsx'));
    const ws = wb.getWorksheet('Invoice');
    assert("Read back invoice workbook", wb.worksheets.length > 0);
    assert("Invoice worksheet exists", ws !== undefined);
    assert("Header value correct", ws.getCell('A1').value === 'SALES INVOICE');
    assert("Formula preserved", ws.getCell('H10').value && ws.getCell('H10').value.formula === 'H7+H8');
  } catch (e) {
    assert("Read back and verify", false, e.message);
  }
  
  // ----- SUMMARY -----
  console.log(`\n📊 EXCEL TESTS: ${passed} passed, ${failed} failed`);
  return { passed, failed };
}

runExcelTests().catch(console.error);