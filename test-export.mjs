import ExcelJS from 'exceljs';

// Replicate the EXCEL_THEME and createStyles from app.js
const EXCEL_THEME = {
  colors: {
    teal: '008080',
    tealLight: 'E0F2F1',
    tealDark: '006060',
    white: 'FFFFFF',
    black: '000000',
    gray: 'F5F5F5',
    darkGray: '757575',
    border: 'BDBDBD',
    headerBg: '008080',
    headerFont: 'FFFFFF',
    altRow: 'F9F9F9',
    totalBg: 'E8F5E9',
  },
  fonts: {
    company: { name: 'Calibri', size: 16, bold: true, color: { argb: '008080' } },
    companySmall: { name: 'Calibri', size: 10, color: { argb: '333333' } },
    title: { name: 'Calibri', size: 18, bold: true, color: { argb: '008080' } },
    sectionHeader: { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFF' } },
    label: { name: 'Calibri', size: 10, bold: true, color: { argb: '333333' } },
    value: { name: 'Calibri', size: 10, color: { argb: '333333' } },
    tableHeader: { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } },
    tableCell: { name: 'Calibri', size: 10, color: { argb: '333333' } },
    tableCellCenter: { name: 'Calibri', size: 10, color: { argb: '333333' } },
    tableCellRight: { name: 'Calibri', size: 10, color: { argb: '333333' } },
    totalLabel: { name: 'Calibri', size: 10, bold: true, color: { argb: '1B5E20' } },
    totalValue: { name: 'Calibri', size: 10, bold: true, color: { argb: '1B5E20' } },
    remarks: { name: 'Calibri', size: 10, color: { argb: '333333' } },
  },
  fills: {
    teal: { type: 'pattern', pattern: 'solid', fgColor: { argb: '008080' }, bgColor: { argb: '008080' } },
    tealLight: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E0F2F1' }, bgColor: { argb: 'E0F2F1' } },
    gray: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'F5F5F5' }, bgColor: { argb: 'F5F5F5' } },
    altRow: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'F9F9F9' }, bgColor: { argb: 'F9F9F9' } },
    totalBg: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E8F5E9' }, bgColor: { argb: 'E8F5E9' } },
    white: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF' }, bgColor: { argb: 'FFFFFF' } },
    sectionHeader: { type: 'pattern', pattern: 'solid', fgColor: { argb: '008080' }, bgColor: { argb: '008080' } },
  },
  borders: {
    thin: { style: 'thin', color: { argb: 'BDBDBD' } },
    medium: { style: 'medium', color: { argb: '008080' } },
    bottom: { style: 'medium', color: { argb: '008080' } },
    doubleBottom: { style: 'double', color: { argb: '008080' } },
  },
  alignment: {
    center: { horizontal: 'center', vertical: 'middle', wrapText: true },
    centerWrap: { horizontal: 'center', vertical: 'middle', wrapText: true },
    left: { horizontal: 'left', vertical: 'middle', wrapText: true },
    leftTop: { horizontal: 'left', vertical: 'top', wrapText: true },
    right: { horizontal: 'right', vertical: 'middle', wrapText: true },
  },
  numberFormats: {
    integer: '#,##0',
    decimal: '#,##0.00',
    currency: '#,##0.00',
    percent: '0.00%',
  },
};

// Style factory - returns fresh objects each time to avoid ExcelJS mutation issues
function createStyles() {
  const baseBorder = {
    top: EXCEL_THEME.borders.thin,
    bottom: EXCEL_THEME.borders.thin,
    left: EXCEL_THEME.borders.thin,
    right: EXCEL_THEME.borders.thin,
  };

  const sectionHeaderBorder = {
    top: EXCEL_THEME.borders.thin,
    bottom: EXCEL_THEME.borders.thin,
    left: EXCEL_THEME.borders.thin,
    right: EXCEL_THEME.borders.thin,
  };

  const tableHeaderBorder = {
    top: EXCEL_THEME.borders.thin,
    bottom: EXCEL_THEME.borders.medium,
    left: EXCEL_THEME.borders.thin,
    right: EXCEL_THEME.borders.thin,
  };

  const totalBorder = {
    top: EXCEL_THEME.borders.doubleBottom,
    bottom: EXCEL_THEME.borders.doubleBottom,
    left: EXCEL_THEME.borders.thin,
    right: EXCEL_THEME.borders.thin,
  };

  return {
    company: () => ({
      font: { ...EXCEL_THEME.fonts.company },
      alignment: { ...EXCEL_THEME.alignment.center },
      fill: { ...EXCEL_THEME.fills.white },
    }),
    companySmall: () => ({
      font: { ...EXCEL_THEME.fonts.companySmall },
      alignment: { ...EXCEL_THEME.alignment.center },
      fill: { ...EXCEL_THEME.fills.white },
    }),
    title: () => ({
      font: { ...EXCEL_THEME.fonts.title },
      alignment: { ...EXCEL_THEME.alignment.center },
      fill: { ...EXCEL_THEME.fills.white },
    }),
    sectionHeader: () => ({
      font: { ...EXCEL_THEME.fonts.sectionHeader },
      fill: { ...EXCEL_THEME.fills.sectionHeader },
      alignment: { ...EXCEL_THEME.alignment.center },
      border: { ...sectionHeaderBorder },
    }),
    refLabel: (isAlt = false) => ({
      font: { ...EXCEL_THEME.fonts.label },
      alignment: { ...EXCEL_THEME.alignment.left },
      border: { ...baseBorder },
      fill: isAlt ? { ...EXCEL_THEME.fills.altRow } : { ...EXCEL_THEME.fills.gray },
    }),
    refValue: (isAlt = false) => ({
      font: { ...EXCEL_THEME.fonts.value },
      alignment: { ...EXCEL_THEME.alignment.left },
      border: { ...baseBorder },
      fill: isAlt ? { ...EXCEL_THEME.fills.altRow } : { ...EXCEL_THEME.fills.white },
    }),
    tableHeader: () => ({
      font: { ...EXCEL_THEME.fonts.tableHeader },
      fill: { ...EXCEL_THEME.fills.teal },
      alignment: { ...EXCEL_THEME.alignment.centerWrap },
      border: { ...tableHeaderBorder },
    }),
    tableCell: (isAlt = false) => ({
      font: { ...EXCEL_THEME.fonts.tableCell },
      alignment: { ...EXCEL_THEME.alignment.leftTop },
      border: { ...baseBorder },
      fill: isAlt ? { ...EXCEL_THEME.fills.altRow } : { ...EXCEL_THEME.fills.white },
    }),
    tableCellCenter: (isAlt = false) => ({
      font: { ...EXCEL_THEME.fonts.tableCellCenter },
      alignment: { ...EXCEL_THEME.alignment.centerWrap },
      border: { ...baseBorder },
      fill: isAlt ? { ...EXCEL_THEME.fills.altRow } : { ...EXCEL_THEME.fills.white },
      numFmt: EXCEL_THEME.numberFormats.integer,
    }),
    tableCellRight: (isAlt = false) => ({
      font: { ...EXCEL_THEME.fonts.tableCellRight },
      alignment: { ...EXCEL_THEME.alignment.right },
      border: { ...baseBorder },
      fill: isAlt ? { ...EXCEL_THEME.fills.altRow } : { ...EXCEL_THEME.fills.white },
      numFmt: EXCEL_THEME.numberFormats.currency,
    }),
    totalLabel: () => ({
      font: { ...EXCEL_THEME.fonts.totalLabel },
      fill: { ...EXCEL_THEME.fills.totalBg },
      alignment: { ...EXCEL_THEME.alignment.left },
      border: { ...totalBorder },
    }),
    totalValue: () => ({
      font: { ...EXCEL_THEME.fonts.totalValue },
      fill: { ...EXCEL_THEME.fills.totalBg },
      alignment: { ...EXCEL_THEME.alignment.right },
      border: { ...totalBorder },
      numFmt: EXCEL_THEME.numberFormats.currency,
    }),
    label: () => ({
      font: { ...EXCEL_THEME.fonts.label },
      alignment: { ...EXCEL_THEME.alignment.left },
      fill: { ...EXCEL_THEME.fills.gray },
      border: { ...baseBorder },
    }),
    value: () => ({
      font: { ...EXCEL_THEME.fonts.value },
      alignment: { ...EXCEL_THEME.alignment.left },
      fill: { ...EXCEL_THEME.fills.white },
      border: { ...baseBorder },
    }),
    remarks: () => ({
      font: { ...EXCEL_THEME.fonts.remarks },
      alignment: { ...EXCEL_THEME.alignment.leftTop },
      fill: { ...EXCEL_THEME.fills.white },
      border: { ...baseBorder },
    }),
  };
}

function formatPartyForExcel(party, manualText) {
  if (manualText) return manualText;
  if (!party) return '';
  const parts = [
    party.name || '',
    party.address || '',
    party.city ? `${party.city}${party.state ? ', ' + party.state : ''}${party.postalCode ? ' ' + party.postalCode : ''}` : '',
    party.country || '',
    party.phone ? `Tel: ${party.phone}` : '',
    party.email ? `Email: ${party.email}` : '',
    party.taxId ? `Tax ID: ${party.taxId}` : '',
  ];
  return parts.filter(Boolean).join('\n');
}

function getDocumentConfig(docType) {
  const configs = {
    commercial: {
      sheetName: 'Commercial Invoice',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 14, 12, 12, 16],
      partyHeaders: ['SHIPPER / EXPORTER', 'CONSIGNEE / BUYER', 'NOTIFY PARTY'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Unit price', 'Gross KG', 'Packages', 'Amount'],
      showAmountColumn: true,
    },
  };
  return configs[docType] || configs.commercial;
}

async function exportExcelPro(d) {
  const config = getDocumentConfig(d.type || 'commercial');
  
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CargoFlow';
  workbook.lastModifiedBy = 'CargoFlow';
  workbook.created = new Date();
  workbook.modified = new Date();
  
  const styles = createStyles();
  
  const sheet = workbook.addWorksheet(config.sheetName, {
    pageSetup: {
      paperSize: 9,
      orientation: config.orientation,
      margins: { left: 0.5, right: 0.5, top: 0.7, bottom: 0.7, header: 0.3, footer: 0.3 },
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      verticalCentered: false,
    },
  });
  
  config.colWidths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
  
  sheet.views = [{ showGridLines: false, showRowColHeaders: false }];
  
  let row = 1;
  const maxCol = config.colWidths.length;
  const lastColLetter = String.fromCharCode(64 + maxCol);
  const labelEndCol = Math.max(1, Math.floor(maxCol / 3));
  const valueStartCol = labelEndCol + 1;
  const labelEndLetter = String.fromCharCode(64 + labelEndCol);
  const valueStartLetter = String.fromCharCode(64 + valueStartCol);
  const getFullRange = (r) => `A${r}:${lastColLetter}${r}`;
  
  const co = {
    name: 'CARGOFLOW PAKISTAN (PVT) LTD',
    address: 'Suite 402, 4th Floor, Beaumont Plaza, Beaumont Road, Civil Lines, Karachi 75530, Pakistan',
    phone: '+92 21 3567 8900',
    email: 'info@cargoflowpk.xyz',
    strn: '12-34-5678-901-23',
  };
  
  // HEADER SECTION
  sheet.mergeCells(getFullRange(row));
  sheet.getCell(`A${row}`).value = co.name;
  sheet.getCell(`A${row}`).style = styles.company();
  sheet.getRow(row).height = 28;
  row++;
  
  if (co.address) {
    sheet.mergeCells(getFullRange(row));
    sheet.getCell(`A${row}`).value = co.address;
    sheet.getCell(`A${row}`).style = styles.companySmall();
    sheet.getRow(row).height = 16;
    row++;
  }
  
  const contactLine = `${co.phone || ''}  ${co.email || ''}`.trim();
  if (contactLine) {
    sheet.mergeCells(getFullRange(row));
    sheet.getCell(`A${row}`).value = contactLine;
    sheet.getCell(`A${row}`).style = styles.companySmall();
    sheet.getRow(row).height = 16;
    row++;
  }
  
  if (co.strn) {
    sheet.mergeCells(getFullRange(row));
    sheet.getCell(`A${row}`).value = `STRN: ${co.strn}`;
    sheet.getCell(`A${row}`).style = styles.companySmall();
    sheet.getRow(row).height = 14;
    row++;
  }
  
  row++;
  
  // DOCUMENT TITLE
  sheet.mergeCells(getFullRange(row));
  sheet.getCell(`A${row}`).value = 'COMMERCIAL INVOICE';
  sheet.getCell(`A${row}`).style = styles.title();
  sheet.getRow(row).height = 24;
  row++;
  
  const refItems = [
    { label: 'Ref:', value: d.number || 'CI-2026-001234' },
    { label: 'Date:', value: d.date || '2026-11-30' },
    { label: 'Currency:', value: d.currency || 'USD' },
  ];
  
  refItems.forEach(item => {
    sheet.mergeCells(getFullRange(row));
    sheet.getCell(`A${row}`).value = `${item.label} ${item.value}`;
    sheet.getCell(`A${row}`).style = styles.companySmall();
    sheet.getRow(row).height = 16;
    row++;
  });
  
  row++;
  
  // PARTY SECTION
  const shipper = {
    name: 'ALPHA TEXTILES LIMITED',
    address: 'Plot 15, Sector 12, Korangi Industrial Area',
    city: 'Karachi',
    state: 'Sindh',
    postalCode: '74900',
    country: 'Pakistan',
    phone: '+92 21 3512 3456',
    email: 'exports@alphatextiles.com',
    taxId: 'NTN: 1234567-8',
  };
  
  const consignee = {
    name: 'EURO FASHION GMBH',
    address: 'Hauptstrasse 45',
    city: 'Hamburg',
    state: '',
    postalCode: '20095',
    country: 'Germany',
    phone: '+49 40 1234 5678',
    email: 'purchasing@eurofashion.de',
    taxId: 'VAT: DE123456789',
  };
  
  const notify = {
    name: 'GLOBAL LOGISTICS HAMBURG',
    address: 'Am Hafen 12',
    city: 'Hamburg',
    state: '',
    postalCode: '20457',
    country: 'Germany',
    phone: '+49 40 9876 5432',
    email: 'notify@globallogistics.de',
    taxId: '',
  };
  
  const shipperText = formatPartyForExcel(shipper, null);
  const consigneeText = formatPartyForExcel(consignee, null);
  const notifyText = formatPartyForExcel(notify, null);
  
  const colCount = maxCol;
  const colsPerParty = Math.floor(colCount / 3);
  const partyRanges = [
    { start: 1, end: colsPerParty },
    { start: colsPerParty + 1, end: colsPerParty * 2 },
    { start: colsPerParty * 2 + 1, end: colCount },
  ];
  
  const partyHeaders = config.partyHeaders || ['SHIPPER / EXPORTER', 'CONSIGNEE / BUYER', 'NOTIFY PARTY'];
  partyHeaders.forEach((header, i) => {
    const range = partyRanges[i];
    const startLetter = String.fromCharCode(64 + range.start);
    const endLetter = String.fromCharCode(64 + range.end);
    sheet.getCell(`${startLetter}${row}`).value = header;
    sheet.getCell(`${startLetter}${row}`).style = styles.sectionHeader();
    sheet.mergeCells(`${startLetter}${row}:${endLetter}${row}`);
  });
  
  sheet.getRow(row).height = 20;
  row++;
  
  const partyLines = [
    shipperText.split('\n'),
    consigneeText.split('\n'),
    notifyText.split('\n'),
  ];
  const maxLines = Math.max(...partyLines.map(l => l.length), 6);
  
  for (let i = 0; i < maxLines; i++) {
    partyLines.forEach((lines, partyIdx) => {
      const range = partyRanges[partyIdx];
      const startLetter = String.fromCharCode(64 + range.start);
      const endLetter = String.fromCharCode(64 + range.end);
      const val = lines[i] || '';
      sheet.mergeCells(`${startLetter}${row}:${endLetter}${row}`);
      sheet.getCell(`${startLetter}${row}`).value = val;
      sheet.getCell(`${startLetter}${row}`).style = styles.tableCell(false);
    });
    sheet.getRow(row).height = 16;
    row++;
  }
  
  row++;
  
  // SHIPPING INFORMATION TABLE
  const containerType = "40'HC";
  const shippingFields = [
    ['Shipment reference', d.reference || 'SHIP-2026-0456'],
    ['Vessel / voyage', `${d.vessel || 'MSC ANNA'} ${d.voyage || 'AN2611'}`.trim()],
    ['Shipping line', d.shippingLine || 'MSC Mediterranean Shipping Company'],
    ['Port of loading', d.pol || 'Karachi (PKKHI)'],
    ['Port of discharge', d.pod || 'Hamburg (DEHAM)'],
    ['Place of delivery', d.delivery || 'Hamburg, Germany'],
    ['ETD / ETA', `${d.etd || '2026-12-05'} / ${d.eta || '2026-12-28'}`.trim()],
    ['BL / booking', d.blNo || 'MSCU123456789'],
    ['Container / type', `${d.container || 'MSCU9876543'} ${containerType}`.trim()],
    ['Seal no.', d.seal || 'SL123456'],
    ['Packages', d.packages || '25'],
    ['Gross / net weight KG', `${d.grossWeight || '12500'} / ${d.netWeight || '11800'}`.trim()],
    ['Incoterm', d.incoterm || 'CIF Hamburg'],
    ['Payment terms', d.payment || 'L/C at Sight'],
    ['Country of origin', d.country || 'Pakistan'],
  ].filter(([, val]) => val);
  
  shippingFields.forEach(([label, value], idx) => {
    const isAlt = idx % 2 === 1;
    sheet.mergeCells(`A${row}:${labelEndLetter}${row}`);
    sheet.getCell(`A${row}`).value = label;
    sheet.getCell(`A${row}`).style = styles.refLabel(isAlt);
    
    sheet.mergeCells(`${valueStartLetter}${row}:${lastColLetter}${row}`);
    sheet.getCell(`${valueStartLetter}${row}`).value = value;
    sheet.getCell(`${valueStartLetter}${row}`).style = styles.refValue(isAlt);
    
    sheet.getRow(row).height = 16;
    row++;
  });
  
  row++;
  
  // PRODUCT TABLE
  const lines = [
    { description: 'COTTON WOVEN FABRIC, 100% COTTON, GREY FABRIC, WEIGHT: 180 GSM, WIDTH: 60 INCHES', hs: '5208.1900', qty: 5000, unit: 'MTR', unitPrice: 2.85, weight: 9000, packages: 25 },
    { description: 'COTTON YARN DYED FABRIC, 100% COTTON, STRIPED PATTERN, WEIGHT: 220 GSM, WIDTH: 58 INCHES', hs: '5208.2900', qty: 3000, unit: 'MTR', unitPrice: 3.45, weight: 6600, packages: 15 },
    { description: 'PRINTED COTTON FABRIC, 100% COTTON, FLORAL PRINT, WEIGHT: 160 GSM, WIDTH: 60 INCHES', hs: '5208.3900', qty: 4000, unit: 'MTR', unitPrice: 3.10, weight: 6400, packages: 20 },
  ];
  
  const headers = config.tableHeaders || ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Unit price', 'Gross KG', 'Packages', 'Amount'];
  headers.forEach((h, i) => {
    const cell = sheet.getCell(row, i + 1);
    cell.value = h;
    cell.style = styles.tableHeader();
  });
  sheet.getRow(row).height = 22;
  row++;
  
  lines.forEach((line, lineIdx) => {
    const isAlt = lineIdx % 2 === 1;
    const qty = Number(line.qty) || 0;
    const unitPrice = Number(line.unitPrice) || 0;
    const amount = qty * unitPrice;
    
    const showAmount = config.showAmountColumn !== false;
    const numCols = showAmount ? 9 : 8;
    
    const values = [
      lineIdx + 1,
      line.description || '',
      line.hs || '',
      qty,
      line.unit || 'PCS',
    ];
    
    if (showAmount) {
      values.push(unitPrice);
      values.push(Number(line.weight) || 0);
      values.push(Number(line.packages) || 0);
      values.push(amount);
    } else {
      values.push(Number(line.weight) || 0);
      values.push(Number(line.packages) || 0);
      values.push(line.measurement || '');
    }
    
    values.forEach((val, colIdx) => {
      const cell = sheet.getCell(row, colIdx + 1);
      cell.value = val;
      
      if (colIdx === 0) { // #
        cell.style = styles.tableCellCenter(isAlt);
      } else if (colIdx === 1) { // Description
        cell.style = styles.tableCell(isAlt);
      } else if (colIdx === 2) { // HS code
        cell.style = styles.tableCellCenter(isAlt);
      } else if (colIdx === 3) { // Qty
        cell.style = styles.tableCellCenter(isAlt);
      } else if (colIdx === 4) { // Unit
        cell.style = styles.tableCellCenter(isAlt);
      } else if (showAmount) {
        if (colIdx === 5 || colIdx === numCols - 1) { // Unit price or Amount
          cell.style = styles.tableCellRight(isAlt);
        } else if (colIdx === 6 || colIdx === 7) { // Gross KG, Packages
          cell.style = styles.tableCellCenter(isAlt);
        }
      } else {
        if (colIdx === 5 || colIdx === 6) { // Gross KG, Packages
          cell.style = styles.tableCellCenter(isAlt);
        } else if (colIdx === 7) { // Measurement
          cell.style = styles.tableCellCenter(isAlt);
        }
      }
    });
    
    sheet.getRow(row).height = 18;
    row++;
  });
  
  // Total row
  if (config.showAmountColumn !== false) {
    const total = lines.reduce((sum, line) => sum + Number(line.qty) * Number(line.unitPrice), 0);
    const numCols = headers.length;
    const amountCol = numCols;
    
    for (let i = 1; i <= numCols - 4; i++) {
      const cell = sheet.getCell(row, i);
      cell.style = styles.totalLabel();
      if (i === numCols - 4) cell.value = 'Total';
    }
    
    for (let i = numCols - 3; i <= numCols - 1; i++) {
      sheet.getCell(row, i).style = styles.totalLabel();
    }
    
    const totalCell = sheet.getCell(row, amountCol);
    totalCell.value = total;
    totalCell.style = styles.totalValue();
    // numFmt is already in the style
    
    sheet.getRow(row).height = 22;
    row++;
  }
  
  row++;
  
  // TERMS & REMARKS
  const remarksText = d.remarks || 'All terms and conditions as per Proforma Invoice PI-2026-001234 dated 2026-11-15. Goods sold are subject to final inspection at destination. Payment via irrevocable Letter of Credit at sight.';
  if (remarksText) {
    sheet.mergeCells(getFullRange(row));
    sheet.getCell(`A${row}`).value = 'Terms & Remarks';
    sheet.getCell(`A${row}`).style = styles.label();
    row++;
    
    sheet.mergeCells(getFullRange(row));
    sheet.getCell(`A${row}`).value = remarksText;
    sheet.getCell(`A${row}`).style = styles.remarks();
    sheet.getRow(row).height = 40;
    row++;
  }
  
  // Print area
  const lastRow = row - 1;
  sheet.pageSetup.printArea = `A1:${lastColLetter}${lastRow}`;
  sheet.pageSetup.printTitlesRow = '1:5';
  
  // Save
  const outputPath = '/Users/baseerisrar/Documents/CargoFlow-Excel-Formatting-Test.xlsx';
  await workbook.xlsx.writeFile(outputPath);
  console.log('✅ Test file saved to:', outputPath);
}

const testDoc = {
  type: 'commercial',
  number: 'CI-2026-001234',
  date: '2026-11-30',
  currency: 'USD',
  reference: 'SHIP-2026-0456',
  vessel: 'MSC ANNA',
  voyage: 'AN2611',
  shippingLine: 'MSC Mediterranean Shipping Company',
  pol: 'Karachi (PKKHI)',
  pod: 'Hamburg (DEHAM)',
  delivery: 'Hamburg, Germany',
  etd: '2026-12-05',
  eta: '2026-12-28',
  blNo: 'MSCU123456789',
  container: 'MSCU9876543',
  containerType: '40HC',
  seal: 'SL123456',
  packages: '25',
  grossWeight: '12500',
  netWeight: '11800',
  incoterm: 'CIF Hamburg',
  payment: 'L/C at Sight',
  country: 'Pakistan',
  remarks: 'All terms and conditions as per Proforma Invoice PI-2026-001234 dated 2026-11-15. Goods sold are subject to final inspection at destination. Payment via irrevocable Letter of Credit at sight.',
};

exportExcelPro(testDoc).catch(console.error);