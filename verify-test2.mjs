import ExcelJS from 'exceljs';

const workbook = new ExcelJS.Workbook();
await workbook.xlsx.readFile('/Users/baseerisrar/Documents/CargoFlow-Excel-Formatting-Test.xlsx');

const sheet = workbook.getWorksheet('Commercial Invoice');

// Find table header row (look for "#" in column A)
let tableHeaderRow = null;
for (let r = 1; r <= sheet.rowCount; r++) {
  if (sheet.getCell(`A${r}`).value === '#') {
    tableHeaderRow = r;
    break;
  }
}
console.log('Table header row:', tableHeaderRow);

// Find total row
let totalRow = null;
for (let r = 1; r <= sheet.rowCount; r++) {
  if (sheet.getCell(`E${r}`).value === 'Total') {
    totalRow = r;
    break;
  }
}
console.log('Total row:', totalRow);

// Check table header style
if (tableHeaderRow) {
  const th = sheet.getCell(`A${tableHeaderRow}`);
  console.log('\n=== TABLE HEADER STYLE ===');
  console.log('Fill:', th.style?.fill?.fgColor?.argb);
  console.log('Font:', th.style?.font?.color?.argb, 'bold:', th.style?.font?.bold);
  console.log('Border bottom:', th.style?.border?.bottom?.style);
  console.log('Border top:', th.style?.border?.top?.style);
  console.log('Alignment:', th.style?.alignment);
}

// Check data row
if (tableHeaderRow) {
  const dc = sheet.getCell(`A${tableHeaderRow + 1}`);
  console.log('\n=== DATA ROW STYLE ===');
  console.log('Fill:', dc.style?.fill?.fgColor?.argb);
  console.log('Border:', dc.style?.border?.top?.style, dc.style?.border?.bottom?.style);
  
  const dc2 = sheet.getCell(`A${tableHeaderRow + 2}`);
  console.log('Alt row fill:', dc2.style?.fill?.fgColor?.argb);
  
  const amt = sheet.getCell(`I${tableHeaderRow + 1}`);
  console.log('Amount numFmt:', amt.style?.numFmt);
  console.log('Amount alignment:', amt.style?.alignment?.horizontal);
}

// Check total row
if (totalRow) {
  const tot = sheet.getCell(`I${totalRow}`);
  console.log('\n=== TOTAL ROW STYLE ===');
  console.log('Fill:', tot.style?.fill?.fgColor?.argb);
  console.log('Border top:', tot.style?.border?.top?.style);
  console.log('Border bottom:', tot.style?.border?.bottom?.style);
  console.log('NumFmt:', tot.style?.numFmt);
  
  const totLabel = sheet.getCell(`E${totalRow}`);
  console.log('Total label fill:', totLabel.style?.fill?.fgColor?.argb);
}

// Check party headers
console.log('\n=== PARTY HEADERS ===');
for (let r = 1; r <= sheet.rowCount; r++) {
  if (sheet.getCell(`A${r}`).value === 'SHIPPER / EXPORTER') {
    const ph = sheet.getCell(`A${r}`);
    console.log('Party header row:', r);
    console.log('Fill:', ph.style?.fill?.fgColor?.argb);
    console.log('Font:', ph.style?.font?.color?.argb);
    console.log('Border:', ph.style?.border?.top?.style, ph.style?.border?.bottom?.style);
    break;
  }
}

// Check company name
console.log('\n=== COMPANY HEADER ===');
const cn = sheet.getCell('A1');
console.log('Fill:', cn.style?.fill?.fgColor?.argb);
console.log('Font:', cn.style?.font?.color?.argb, cn.style?.font?.bold);
console.log('Alignment:', cn.style?.alignment);

// Check title
console.log('\n=== DOCUMENT TITLE ===');
for (let r = 1; r <= sheet.rowCount; r++) {
  if (sheet.getCell(`A${r}`).value === 'COMMERCIAL INVOICE') {
    const dt = sheet.getCell(`A${r}`);
    console.log('Row:', r);
    console.log('Fill:', dt.style?.fill?.fgColor?.argb);
    console.log('Font:', dt.style?.font?.color?.argb, dt.style?.font?.bold);
    break;
  }
}

// Check gridlines
console.log('\n=== GRIDLINES ===');
console.log('showGridLines:', sheet.views[0]?.showGridLines);

// Check print setup
console.log('\n=== PRINT SETUP ===');
console.log('Print area:', sheet.pageSetup.printArea);
console.log('Print titles row:', sheet.pageSetup.printTitlesRow);
console.log('Orientation:', sheet.pageSetup.orientation);
console.log('Paper size:', sheet.pageSetup.paperSize);
console.log('Fit to page:', sheet.pageSetup.fitToPage);
console.log('Fit to width:', sheet.pageSetup.fitToWidth);

