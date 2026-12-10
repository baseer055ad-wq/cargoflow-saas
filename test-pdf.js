// ============================================================
// PDF GENERATION TESTS (No Database Required)
// Uses pdf-lib which is already in package.json
// ============================================================

const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const fs = require('fs');
const path = require('path');

async function runPDFTests() {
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
  
  const outputDir = path.join(__dirname, 'test-output');
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
  
  // ----- TEST 1: Basic PDF Creation -----
  try {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const { width, height } = page.getSize();
    
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    page.drawText('TEST INVOICE', { x: 50, y: height - 50, size: 24, font, color: rgb(0.1, 0.3, 0.6) });
    page.drawText('Standard A4 Template', { x: 50, y: height - 90, size: 12, font, color: rgb(0.4, 0.4, 0.4) });
    
    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(path.join(outputDir, 'test-standard-a4.pdf'), pdfBytes);
    
    assert("Standard A4 PDF created", pdfBytes.length > 1000);
    assert("PDF has content", pdfBytes.toString().includes('%PDF'));
  } catch (e) {
    assert("Standard A4 PDF creation", false, e.message);
  }
  
  // ----- TEST 2: Thermal 80mm Receipt -----
  try {
    const pdfDoc = await PDFDocument.create();
    const pageWidth = 226.77; // 80mm in points
    const page = pdfDoc.addPage([pageWidth, 800]); // Variable height
    const { width, height } = page.getSize();
    
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    
    let y = height - 20;
    page.drawText('GROCERY STORE', { x: 10, y, size: 12, font: fontBold, color: rgb(0, 0, 0) });
    y -= 16;
    page.drawText('================', { x: 10, y, size: 10, font, color: rgb(0, 0, 0) });
    y -= 14;
    page.drawText('Item 1          2 x 50.00', { x: 10, y, size: 9, font, color: rgb(0, 0, 0) });
    y -= 12;
    page.drawText('Item 2          1 x 100.00', { x: 10, y, size: 9, font, color: rgb(0, 0, 0) });
    y -= 12;
    page.drawText('================', { x: 10, y, size: 10, font, color: rgb(0, 0, 0) });
    y -= 14;
    page.drawText('TOTAL:         200.00', { x: 10, y, size: 10, font: fontBold, color: rgb(0, 0, 0) });
    
    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(path.join(outputDir, 'test-thermal-80mm.pdf'), pdfBytes);
    
    assert("Thermal 80mm PDF created", pdfBytes.length > 500);
    assert("80mm width correct", width === 226.77);
  } catch (e) {
    assert("Thermal 80mm PDF creation", false, e.message);
  }
  
  // ----- TEST 3: Thermal 58mm Receipt -----
  try {
    const pdfDoc = await PDFDocument.create();
    const pageWidth = 164.17; // 58mm in points
    const page = pdfDoc.addPage([pageWidth, 600]);
    const { width, height } = page.getSize();
    
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    
    let y = height - 15;
    page.drawText('SHOP', { x: 5, y, size: 10, font: fontBold, color: rgb(0, 0, 0) });
    y -= 14;
    page.drawText('--------------', { x: 5, y, size: 8, font, color: rgb(0, 0, 0) });
    y -= 12;
    page.drawText('Prod 1  1x50', { x: 5, y, size: 7, font, color: rgb(0, 0, 0) });
    y -= 10;
    page.drawText('Total: 50', { x: 5, y, size: 8, font: fontBold, color: rgb(0, 0, 0) });
    
    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(path.join(outputDir, 'test-thermal-58mm.pdf'), pdfBytes);
    
    assert("Thermal 58mm PDF created", pdfBytes.length > 300);
    assert("58mm width correct", width === 164.17);
  } catch (e) {
    assert("Thermal 58mm PDF creation", false, e.message);
  }
  
  // ----- TEST 4: Premium Template with Tables -----
  try {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const { width, height } = page.getSize();
    
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    
    // Header with accent color
    page.drawRectangle({ x: 0, y: height - 80, width, height: 80, color: rgb(0.1, 0.3, 0.6) });
    page.drawText('PREMIUM INVOICE', { x: 50, y: height - 50, size: 28, font: fontBold, color: rgb(1, 1, 1) });
    
    // Table header
    let y = height - 120;
    const colWidths = [30, 200, 70, 70, 70, 70];
    const colStarts = [50];
    for (let i = 1; i < colWidths.length; i++) {
      colStarts[i] = colStarts[i-1] + colWidths[i-1];
    }
    
    const headers = ['#', 'Description', 'Qty', 'Unit Price', 'Discount', 'Total'];
    page.drawRectangle({ x: 45, y: y - 5, width: 495, height: 25, color: rgb(0.9, 0.9, 0.95) });
    headers.forEach((h, i) => {
      page.drawText(h, { x: colStarts[i] + 5, y: y, size: 9, font: fontBold, color: rgb(0.1, 0.1, 0.3) });
    });
    
    // Table rows
    y -= 30;
    const rows = [
      ['1', 'Laptop Computer', '1', '150,000.00', '0%', '150,000.00'],
      ['2', 'Wireless Mouse', '2', '3,500.00', '5%', '6,650.00'],
      ['3', 'USB Cable', '5', '800.00', '0%', '4,000.00'],
    ];
    
    rows.forEach((row, ri) => {
      if (ri % 2 === 0) {
        page.drawRectangle({ x: 45, y: y - 5, width: 495, height: 22, color: rgb(0.98, 0.98, 1) });
      }
      row.forEach((cell, ci) => {
        page.drawText(cell, { x: colStarts[ci] + 5, y: y, size: 9, font, color: rgb(0.2, 0.2, 0.2) });
      });
      y -= 25;
    });
    
    // Totals
    y -= 10;
    page.drawText('Subtotal:', { x: 350, y, size: 10, font: fontBold, color: rgb(0.1, 0.3, 0.6) });
    page.drawText('160,650.00', { x: 450, y, size: 10, font, color: rgb(0.1, 0.3, 0.6), align: 'right' });
    y -= 20;
    page.drawText('Tax (17%):', { x: 350, y, size: 10, font: fontBold, color: rgb(0.1, 0.3, 0.6) });
    page.drawText('27,310.50', { x: 450, y, size: 10, font, color: rgb(0.1, 0.3, 0.6) });
    y -= 20;
    page.drawRectangle({ x: 345, y: y - 5, width: 195, height: 2, color: rgb(0.1, 0.3, 0.6) });
    y -= 10;
    page.drawText('TOTAL:', { x: 350, y, size: 14, font: fontBold, color: rgb(0.1, 0.3, 0.6) });
    page.drawText('187,960.50', { x: 450, y, size: 14, font: fontBold, color: rgb(0.1, 0.3, 0.6) });
    
    // Footer
    y -= 50;
    page.drawText('Thank you for your business!', { x: 50, y, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
    page.drawText('Authorized Signature: _______________', { x: 50, y: y - 30, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
    
    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(path.join(outputDir, 'test-premium.pdf'), pdfBytes);
    
    assert("Premium PDF created", pdfBytes.length > 2000);
    assert("Premium PDF has table structure", pdfBytes.toString().includes('Laptop'));
  } catch (e) {
    assert("Premium PDF creation", false, e.message);
  }
  
  // ----- TEST 5: Multi-page Invoice -----
  try {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    
    // Page 1
    let page = pdfDoc.addPage([595.28, 841.89]);
    let { width, height } = page.getSize();
    page.drawText('INVOICE - Page 1', { x: 50, y: height - 50, size: 20, font: fontBold, color: rgb(0.1, 0.3, 0.6) });
    
    // Add many lines to force page break simulation
    let y = height - 100;
    for (let i = 1; i <= 35; i++) {
      if (y < 80) {
        // Simulate page break - add new page
        page = pdfDoc.addPage([595.28, 841.89]);
        ({ width, height } = page.getSize());
        y = height - 50;
        page.drawText(`INVOICE - Page ${pdfDoc.getPageCount()}`, { x: 50, y, size: 20, font: fontBold, color: rgb(0.1, 0.3, 0.6) });
        y -= 50;
      }
      page.drawText(`Item ${i}: Description of product ${i}`, { x: 50, y, size: 9, font, color: rgb(0.2, 0.2, 0.2) });
      y -= 20;
    }
    
    const pageCount = pdfDoc.getPageCount();
    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(path.join(outputDir, 'test-multipage.pdf'), pdfBytes);
    
    assert("Multi-page PDF created", pdfBytes.length > 3000);
    assert("Multi-page has 2+ pages", pageCount >= 2);
  } catch (e) {
    assert("Multi-page PDF creation", false, e.message);
  }
  
  // ----- TEST 6: QR Code Placeholder (TRON Wallet) -----
  try {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const { width, height } = page.getSize();
    
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    
    page.drawText('TRON PAYMENT', { x: 50, y: height - 50, size: 20, font: fontBold, color: rgb(0.1, 0.3, 0.6) });
    
    // QR code placeholder (would be actual QR in production)
    const qrSize = 100;
    page.drawRectangle({ x: 50, y: height - 200, width: qrSize, height: qrSize, color: rgb(0.95, 0.95, 0.95), borderColor: rgb(0.5, 0.5, 0.5), borderWidth: 1 });
    page.drawText('[QR CODE]', { x: 75, y: height - 155, size: 14, font, color: rgb(0.5, 0.5, 0.5) });
    
    page.drawText('Wallet: TPATBA8QEh6pU7NfspxaQDujv9Z4NRyWMt', { x: 50, y: height - 220, size: 10, font, color: rgb(0.2, 0.2, 0.2) });
    page.drawText('Network: TRON Mainnet', { x: 50, y: height - 235, size: 10, font, color: rgb(0.2, 0.2, 0.2) });
    page.drawText('Asset: Native TRX Only', { x: 50, y: height - 250, size: 10, font, color: rgb(0.8, 0, 0) });
    
    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(path.join(outputDir, 'test-tron-qr.pdf'), pdfBytes);
    
    assert("TRON QR PDF created", pdfBytes.length > 1000);
    assert("TRON wallet address in PDF", pdfBytes.toString().includes('TPATBA8QEh6pU7NfspxaQDujv9Z4NRyWMt'));
  } catch (e) {
    assert("TRON QR PDF creation", false, e.message);
  }
  
  // ----- TEST 7: Receipt PDF -----
  try {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const { width, height } = page.getSize();
    
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    
    page.drawText('PAYMENT RECEIPT', { x: 50, y: height - 50, size: 24, font: fontBold, color: rgb(0.1, 0.3, 0.6) });
    
    const details = [
      { label: 'Receipt #:', value: 'RCP-00001' },
      { label: 'Date:', value: '10/12/2026' },
      { label: 'Customer:', value: 'Ahmed Traders' },
      { label: 'Invoice:', value: 'INV-00042' },
      { label: 'Method:', value: 'Bank Transfer' },
      { label: 'Reference:', value: 'BT-20261210-001' },
      { label: 'Amount:', value: 'PKR 50,000.00' },
    ];
    
    let y = height - 100;
    details.forEach(d => {
      page.drawText(d.label, { x: 50, y, size: 11, font: fontBold, color: rgb(0.2, 0.2, 0.2) });
      page.drawText(d.value, { x: 200, y, size: 11, font, color: rgb(0.2, 0.2, 0.2) });
      y -= 25;
    });
    
    y -= 20;
    page.drawText('Received by: _______________', { x: 50, y, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
    page.drawText('Date: _______________', { x: 350, y, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
    
    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(path.join(outputDir, 'test-receipt.pdf'), pdfBytes);
    
    assert("Receipt PDF created", pdfBytes.length > 1000);
    assert("Receipt has proper fields", pdfBytes.toString().includes('RCP-00001'));
  } catch (e) {
    assert("Receipt PDF creation", false, e.message);
  }
  
  // ----- SUMMARY -----
  console.log(`\n📊 PDF GENERATION TESTS: ${passed} passed, ${failed} failed`);
  console.log(`📁 Test files saved to: ${outputDir}`);
  return { passed, failed };
}

runPDFTests().catch(console.error);
