import ExcelJS from 'exceljs';

const workbook = new ExcelJS.Workbook();
await workbook.xlsx.readFile('/Users/baseerisrar/Documents/CargoFlow-Excel-Formatting-Test.xlsx');

const sheet = workbook.getWorksheet('Commercial Invoice');
console.log('=== WORKSHEET INFO ===');
console.log('Name:', sheet.name);
console.log('Row count:', sheet.rowCount);
console.log('Column count:', sheet.columnCount);
console.log('Gridlines hidden:', sheet.views[0]?.showGridLines === false);
console.log('Print area:', sheet.pageSetup.printArea);
console.log('Print titles row:', sheet.pageSetup.printTitlesRow);
console.log('Orientation:', sheet.pageSetup.orientation);
console.log('Paper size:', sheet.pageSetup.paperSize);
console.log('Fit to page:', sheet.pageSetup.fitToPage);
console.log('Fit to width:', sheet.pageSetup.fitToWidth);

console.log('\n=== COLUMN WIDTHS ===');
for (let i = 1; i <= sheet.columnCount; i++) {
  const col = sheet.getColumn(i);
  console.log(`Col ${i} (${String.fromCharCode(64+i)}): width=${col.width}`);
}

console.log('\n=== MERGED CELLS ===');
console.log('Merges:', JSON.stringify(sheet._merges, null, 2));

console.log('\n=== ROW HEIGHTS ===');
for (let i = 1; i <= Math.min(sheet.rowCount, 45); i++) {
  const row = sheet.getRow(i);
  if (row.height) console.log(`Row ${i}: height=${row.height}`);
}

console.log('\n=== KEY CELL VALUES ===');
// Company name
console.log('Row 1 (company):', sheet.getCell('A1').value, '| style:', sheet.getCell('A1').style?.font?.color?.argb);
// Title
console.log('Row 7 (title):', sheet.getCell('A7').value, '| style:', sheet.getCell('A7').style?.font?.color?.argb, '| bold:', sheet.getCell('A7').style?.font?.bold);
// Party headers
console.log('Row 11 (party headers):', sheet.getCell('A11').value, '|', sheet.getCell('D11').value, '|', sheet.getCell('G11').value);
// Party content (first few rows)
for (let r = 12; r <= 17; r++) {
  console.log(`Row ${r}:`, sheet.getCell(`A${r}`).value, '|', sheet.getCell(`D${r}`).value, '|', sheet.getCell(`G${r}`).value);
}
// Shipping info
console.log('Row 19 (shipping):', sheet.getCell('A19').value, '|', sheet.getCell('D19').value);
// Table headers
console.log('Row 32 (table headers):', sheet.getCell('A32').value, '|', sheet.getCell('B32').value, '|', sheet.getCell('C32').value, '|', sheet.getCell('D32').value, '|', sheet.getCell('E32').value, '|', sheet.getCell('F32').value, '|', sheet.getCell('G32').value, '|', sheet.getCell('H32').value, '|', sheet.getCell('I32').value);
// First data row
console.log('Row 33 (data 1):', sheet.getCell('A33').value, '|', sheet.getCell('B33').value, '|', sheet.getCell('D33').value, '|', sheet.getCell('F33').value, '|', sheet.getCell('I33').value);
// Total row
console.log('Row 36 (total):', sheet.getCell('E36').value, '|', sheet.getCell('I36').value);
// Remarks
console.log('Row 38 (remarks label):', sheet.getCell('A38').value);
console.log('Row 39 (remarks):', sheet.getCell('A39').value);

console.log('\n=== STYLES CHECK ===');
// Check table header style
const th = sheet.getCell('A32');
console.log('Table header fill:', th.style?.fill?.fgColor?.argb);
console.log('Table header font:', th.style?.font?.color?.argb, th.style?.font?.bold);
console.log('Table header border:', th.style?.border?.bottom?.style);
// Check data cell style
const dc = sheet.getCell('A33');
console.log('Data cell border:', dc.style?.border?.top?.style, dc.style?.border?.bottom?.style);
console.log('Data cell fill:', dc.style?.fill?.fgColor?.argb);
// Check alt row
const dc2 = sheet.getCell('A34');
console.log('Alt row fill:', dc2.style?.fill?.fgColor?.argb);
// Check currency format
const amt = sheet.getCell('I33');
console.log('Amount numFmt:', amt.style?.numFmt);
console.log('Amount alignment:', amt.style?.alignment?.horizontal);
// Check total row
const tot = sheet.getCell('I36');
console.log('Total fill:', tot.style?.fill?.fgColor?.argb);
console.log('Total border top:', tot.style?.border?.top?.style);
console.log('Total border bottom:', tot.style?.border?.bottom?.style);
console.log('Total numFmt:', tot.style?.numFmt);

// Party section header style
const ph = sheet.getCell('A11');
console.log('Party header fill:', ph.style?.fill?.fgColor?.argb);
console.log('Party header font:', ph.style?.font?.color?.argb);
console.log('Party header border:', ph.style?.border?.top?.style, ph.style?.border?.bottom?.style);
