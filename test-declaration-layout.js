const fs = require('fs');
const path = require('path');
const { H, docs, seed, downloads, printWins, toasts, results, capture, run, checkPdf, checkXlsx, extractXlsx, save, path, fs, SAMPLES } = require('./scripts/run-verify');

async function testDeclarationLayout() {
  console.log('Testing declaration layout...');
  
  // Create a test document with declaration text
  const testDoc = {
    type: 'commercial',
    number: 'TEST-0001',
    date: '2026-12-02',
    currency: 'USD',
    lines: [
      {
        description: 'Used Heavy Duty Truck Engine Scrap Parts',
        hs: '720449',
        qty: 100,
        unit: 'PCS',
        unitPrice: 250.00,
        weight: 12500,
        packages: 50,
        measurement: '12500/12000'
      }
    ]
  };

  // Generate PDF
  const pdfPath = path.join(SAMPLES, 'test-declaration.pdf');
  await run('generate PDF test', async () => {
    const pdfBytes = await generateInvoicePDF(testDoc);
    fs.writeFileSync(pdfPath, pdfBytes);
  });

  // Check if PDF was created
  if (fs.existsSync(pdfPath)) {
    console.log('✓ PDF generated successfully');
    
    // Read PDF and check declaration box dimensions
    const pdfDoc = await PDFDocument.load(fs.readFileSync(pdfPath), { ignoreEncryption: true });
    const page = pdfDoc.getPage(0);
    const { width, height } = page.getSize();
    
    // Get declaration text
    const text = await extractPdfText(pdfPath);
    const declarationLines = text.split('\n').filter(line => line.includes('I hereby certify'));
    
    console.log(`Declaration text: ${declarationLines.join(' | ')}`);
    console.log(`PDF dimensions: ${width} x ${height}`);
    console.log(`Declaration lines count: ${declarationLines.length}`);
    
    // Check if declaration box exists
    const boxes = page.getBoxes();
    let declarationBox = null;
    for (const box of boxes) {
      if (box.type === 'rect' && box.vertices) {
        // Check if this is the declaration box (near bottom of page)
        const y1 = box.vertices[0][1];
        const y2 = box.vertices[3][1];
        const x1 = box.vertices[0][0];
        const x2 = box.vertices[2][0];
        
        // Declaration box should be in lower portion of page
        if (y1 > height * 0.6 && y2 < height * 0.85) {
          declarationBox = box;
          break;
        }
      }
    }
    
    if (declarationBox) {
      console.log(`✓ Declaration box found: x=${declarationBox.vertices[0][0].toFixed(2)}, y=${declarationBox.vertices[0][1].toFixed(2)} to x=${declarationBox.vertices[2][0].toFixed(2)}, y=${declarationBox.vertices[2][1].toFixed(2)}`);
      console.log(`Box width: ${(declarationBox.vertices[2][0] - declarationBox.vertices[0][0]).toFixed(2)}`);
      console.log(`Box height: ${(declarationBox.vertices[0][1] - declarationBox.vertices[2][1]).toFixed(2)}`);
    } else {
      console.log('✗ Declaration box not found');
    }
  } else {
    console.log('✗ PDF generation failed');
  }
}

testDeclarationLayout();