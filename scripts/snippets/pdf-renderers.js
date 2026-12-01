// ===== Dedicated PDF renderers per document type =====
function partyLinesOf(d,role){
  let p=db.parties.find(x=>x.id===d[role]);
  if(p){
    let ls=[p.name,p.address,p.city?[p.city,p.country].filter(Boolean).join(', '):(p.country||'')].filter(Boolean);
    let ct=[p.phone||p.contact_person,p.email].filter(Boolean).join(' · ');
    if(ct)ls.push(ct);
    if(p.tax_registration)ls.push('Tax ID: '+p.tax_registration);
    return ls.filter(Boolean)
  }
  let key='manual'+role.charAt(0).toUpperCase()+role.slice(1);
  return (d[key]||'').split('\n').map(s=>s.trim()).filter(Boolean)
}
function fieldRows(rows){return rows.map(r=>r[0]+':  '+(r[1]||'—'))}
function invFieldRows(d){return [['Invoice number',d.number],['Invoice date',d.date||today()],['Currency',d.currency||'USD'],['Country of export',d.countryOfExport],['Country of destination',d.countryOfDestination],['Purpose of export',d.purposeOfExport]]}
function impFieldRows(d){return [['Name',d.name],['Country',d.country],['Address',d.address],['Tax ID',d.taxId],['Reg #',d.regId],['Phone',d.phone]]}
function shipFieldRows(d){
  return [['Vessel / voyage',d.vessel||d.voyage?[d.vessel,d.voyage].filter(Boolean).join(' / '):'—'],
    ['Shipping line',d.shippingLine],['Port of loading',d.pol],['Port of discharge',d.pod],
    ['Place of delivery',d.delivery],['ETD / ETA',[d.etd,d.eta].filter(Boolean).join(' / ')],
    ['BL / booking',d.blNo],['Container / type',[d.container,d.containerType].filter(Boolean).join(' / ')],
    ['Seal no.',d.seal],['Packages',d.packages],['Gross / net weight KG',[d.grossWeight,d.netWeight].filter(Boolean).join(' / ')]]
}
const COL9=[24,178,60,40,40,50,42,40,49]   // sum=523
const COL8=[24,190,64,42,42,52,45,64]      // sum=523

// ---- Commercial / Proforma Invoice (inv24.com 2×2 grid) ----
function renderInvoice(pdf,k,d,co){
  const A=k.hex('117DD2'), W=k.pw-2*k.margin, gap=14, colW=(W-gap)/2
  k.head({title:(d.type==='proforma'?'PROFORMA INVOICE':'COMMERCIAL INVOICE'),subtitle:d.type==='proforma'?'Quotation / pre-shipment document':'Final goods invoice',d,co,accentRgb:A})
  k.st_code=d.type==='proforma'?'PI':'CI'

  // Row 1: Shipper | Invoice Details
  let y=k.y
  const hShip=k.partyBox(k.margin,y,colW,'SHIPPER / EXPORTER',partyLinesOf(d,'shipper').length?partyLinesOf(d,'shipper'):[co.name+(co.address?' · '+co.address:'')],A)
  const hInv=k.partyBox(k.margin+colW+gap,y,colW,'INVOICE DETAILS',fieldRows(invFieldRows(d)),A)
  k.y=y-Math.max(hShip,hInv)-10

  // Row 2: Consignee | Import Party
  y=k.y
  const hCon=k.partyBox(k.margin,y,colW,'CONSIGNEE / BUYER',partyLinesOf(d,'consignee').length?partyLinesOf(d,'consignee'):['—'],A)
  const hImp=k.partyBox(k.margin+colW+gap,y,colW,'IMPORT IF OTHER THAN CONSIGNEE',fieldRows(impFieldRows(d)),A)
  k.y=y-Math.max(hCon,hImp)-10

  // Shipment reference table
  k.table(k.margin,[120,W-120],['Field','Value'],shipFieldRows(d),{size:7.5,rowH:14})
  k.y-=6

  // Items table
  if((d.lines||[]).length){
    k.table(k.margin,COL9,['#','Description','HS code','Qty','Unit','Unit price','Gross KG','Pkgs','Amount'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,N(l.unitPrice).toFixed(2),l.weight,l.packages,(N(l.qty)*N(l.unitPrice)).toFixed(2)]),
      {size:7,rowH:12,aligns:['center','left','center','center','center','right','center','center','right'],wrapCols:[1]})
  }
  k.y-=6

  // Totals block (right aligned, stacked)
  const lineTotal=(d.lines||[]).reduce((n,l)=>n+N(l.qty)*N(l.unitPrice),0)
  const totW=220
  const totX=k.margin+W-totW
  const drawTot=(lbl,val,last)=>{k.box(totX,k.y-14,totW,14,{fill:last?A:k.LIGHT});k.abs(lbl,totX+6,k.y-9,{size:8,bold:true});k.abs(val,totX+totW-6,k.y-9,{size:8,bold:true,align:'right',color:last?k.WHITE:A});k.y-=14}
  drawTot('Freight costs','0.00 '+d.currency);drawTot('Insurance costs','0.00 '+d.currency);drawTot('Additional costs','0.00 '+d.currency)
  const totalStr=k.S(d.currency||'USD')+' '+N(lineTotal).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
  drawTot('TOTAL TO PAY',totalStr,true)
  k.y-=8

  // Declaration
  k.noteBox('I hereby certify that this invoice shows the actual price of goods described, that no other invoice has been issued, and that all particulars are true and correct.',{title:'DECLARATION'})

  // Signatures (two columns per inv24)
  const sigName=d.signatoryName||partyLinesOf(d,'shipper')[0]||'[First Name & Last Name]'
  const sigTitle=d.signatoryTitle||'[Position in the Company]'
  const sigDate=d.signatoryDate||today()
  k.signatures([{caption:'SHIPPER / EXPORTER',fields:[sigName,sigTitle,sigDate]}, {caption:'SHIPPER / EXPORTER',fields:[sigName,sigTitle,sigDate]}])

  k.finish()
}

// ---- Packing List (per reference image 1) ----
function renderPacking(pdf,k,d,co){
  const A=k.hex('0F766E'), W=k.pw-2*k.margin
  k.head({title:'PACKING LIST',subtitle:'Package and weight details',d,co,accentRgb:A})
  k.st_code='PL'

  const colW=(W-2*10)/3, gap=10, top=k.y
  let h1=k.partyBox(k.margin,top,colW,'SHIPPER / EXPORTER',partyLinesOf(d,'shipper').length?partyLinesOf(d,'shipper'):[co.name+(co.address?' · '+co.address:'')],A)
  let h2=k.partyBox(k.margin+colW+gap,top,colW,'CONSIGNEE / BUYER',partyLinesOf(d,'consignee').length?partyLinesOf(d,'consignee'):['—'],A)
  let h3=k.partyBox(k.margin+2*(colW+gap),top,colW,'NOTIFY PARTY',partyLinesOf(d,'notify').length?partyLinesOf(d,'notify'):['—'],A)
  k.y=top-Math.max(h1,h2,h3)-8

  k.table(k.margin,[120,W-120],['Field','Value'],shipFieldRows(d),{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL8,['#','Description','HS code','Qty','Unit','Gross KG','Pkgs','Measurement'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,l.weight,l.packages,l.measurement||'']),
      {size:7,rowH:12,aligns:['center','left','center','center','center','center','center','center'],wrapCols:[1]})
  }
  k.y-=6

  // Totals row
  const totalQty=(d.lines||[]).reduce((n,l)=>n+N(l.qty),0)
  const totalWt=(d.lines||[]).reduce((n,l)=>n+N(l.weight),0)
  const totalPkg=(d.lines||[]).reduce((n,l)=>n+N(l.packages),0)
  const sumW=k.pw-2*k.margin
  k.box(k.margin,k.y-14,sumW,14,{fill:k.LIGHT})
  k.abs('Totals',k.margin+6,k.y-9,{size:8,bold:true})
  k.abs(totalQty.toLocaleString(),k.margin+COL8[0]+COL8[1]+COL8[2]+6,k.y-9,{size:8,bold:true,align:'center'})
  k.abs(totalWt.toLocaleString(),k.margin+COL8[0]+COL8[1]+COL8[2]+COL8[3]+COL8[4]+COL8[5]+6,k.y-9,{size:8,bold:true,align:'center'})
  k.abs(totalPkg.toLocaleString(),k.margin+COL8[0]+COL8[1]+COL8[2]+COL8[3]+COL8[4]+COL8[5]+COL8[6]+6,k.y-9,{size:8,bold:true,align:'center'})
  k.y-=14

  k.noteBox(d.remarks||'—',{title:'Terms & Remarks'})
  k.signatures([{caption:'SHIPPER / EXPORTER',fields:[d.signatoryName||partyLinesOf(d,'shipper')[0]||'',d.signatoryTitle||'',d.signatoryDate||today()]}, {caption:'CONSIGNEE / BUYER',fields:['','',today()]}])
  k.finish()
}

// ---- Bill of Lading (preparation worksheet) ----
function renderBL(pdf,k,d,co){
  const A=k.hex('1E3A5F'), W=k.pw-2*k.margin
  k.head({title:'BILL OF LADING',subtitle:'Preparation worksheet — not a carrier-issued BL',d,co,accentRgb:A})
  k.st_code='BL'

  const colW=(W-2*10)/3, gap=10, top=k.y
  let h1=k.partyBox(k.margin,top,colW,'SHIPPER',partyLinesOf(d,'shipper').length?partyLinesOf(d,'shipper'):[co.name+(co.address?' · '+co.address:'')],A)
  let h2=k.partyBox(k.margin+colW+gap,top,colW,'CONSIGNEE',partyLinesOf(d,'consignee').length?partyLinesOf(d,'consignee'):['—'],A)
  let h3=k.partyBox(k.margin+2*(colW+gap),top,colW,'NOTIFY PARTY',partyLinesOf(d,'notify').length?partyLinesOf(d,'notify'):['—'],A)
  k.y=top-Math.max(h1,h2,h3)-8

  k.table(k.margin,[120,W-120],['Field','Value'],shipFieldRows(d),{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL9,['#','Description','HS code','Qty','Unit','Unit price','Gross KG','Pkgs','Amount'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,N(l.unitPrice).toFixed(2),l.weight,l.packages,(N(l.qty)*N(l.unitPrice)).toFixed(2)]),
      {size:7,rowH:12,aligns:['center','left','center','center','center','right','center','center','right'],wrapCols:[1]})
  }
  k.y-=6

  const lineTotal=(d.lines||[]).reduce((n,l)=>n+N(l.qty)*N(l.unitPrice),0)
  const totalStr=k.S(d.currency||'USD')+' '+N(lineTotal).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
  k.tableTotal(sumW-140,'Total value (informational)',totalStr,{accentRgb:A})
  k.y-=10

  k.noteBox(d.remarks||'—',{title:'Terms & Remarks'})
  k.signatures([{caption:'SHIPPER',fields:[d.signatoryName||'',d.signatoryTitle||'',today()]}, {caption:'CARRIER',fields:['','',today()]}])
  k.finish()
}

// ---- Delivery Order ----
function renderDO(pdf,k,d,co){
  const A=k.hex('9A3412'), W=k.pw-2*k.margin
  k.head({title:'DELIVERY ORDER',subtitle:'Delivery instructions / preparation worksheet',d,co,accentRgb:A})
  k.st_code='DO'

  const colW=(W-2*10)/3, gap=10, top=k.y
  let h1=k.partyBox(k.margin,top,colW,'SHIPPER',partyLinesOf(d,'shipper').length?partyLinesOf(d,'shipper'):[co.name+(co.address?' · '+co.address:'')],A)
  let h2=k.partyBox(k.margin+colW+gap,top,colW,'CONSIGNEE',partyLinesOf(d,'consignee').length?partyLinesOf(d,'consignee'):['—'],A)
  let h3=k.partyBox(k.margin+2*(colW+gap),top,colW,'NOTIFY PARTY',partyLinesOf(d,'notify').length?partyLinesOf(d,'notify'):['—'],A)
  k.y=top-Math.max(h1,h2,h3)-8

  k.table(k.margin,[120,W-120],['Field','Value'],[['DO number',d.doNumber],['Release until',d.validUntil],['Terminal / agent',d.terminal],['Vessel / voyage',d.vessel||d.voyage?[d.vessel,d.voyage].filter(Boolean).join(' / '):'—'],['Port of discharge',d.pod],['Place of delivery',d.delivery]].map(r=>[r[0],r[1]]),{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL8,['#','Description','HS code','Qty','Unit','Gross KG','Pkgs','Measurement'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,l.weight,l.packages,l.measurement||'']),
      {size:7,rowH:12,aligns:['center','left','center','center','center','center','center','center'],wrapCols:[1]})
  }
  k.y-=6

  k.noteBox(d.remarks||'—',{title:'Remarks'})
  k.signatures([{caption:'AUTHORIZED SIGNATORY',fields:[d.signatoryName||'',d.signatoryTitle||'',today()]}, {caption:'TERMINAL RECEIPT',fields:['','',today()]}])
  k.finish()
}

// ---- Goods Declaration (Pakistan) ----
function renderGD(pdf,k,d,co){
  const A=k.hex('166534'), W=k.pw-2*k.margin
  k.head({title:'GOODS DECLARATION',subtitle:'Pakistan customs preparation worksheet',d,co,accentRgb:A})
  k.st_code='GD'

  const colW=(W-2*10)/3, gap=10, top=k.y
  let h1=k.partyBox(k.margin,top,colW,'EXPORTER',partyLinesOf(d,'shipper').length?partyLinesOf(d,'shipper'):[co.name+(co.address?' · '+co.address:'')],A)
  let h2=k.partyBox(k.margin+colW+gap,top,colW,'CONSIGNEE',partyLinesOf(d,'consignee').length?partyLinesOf(d,'consignee'):['—'],A)
  let h3=k.partyBox(k.margin+2*(colW+gap),top,colW,'DECLARANT',partyLinesOf(d,'notify').length?partyLinesOf(d,'notify'):['—'],A)
  k.y=top-Math.max(h1,h2,h3)-8

  const gdRows=[['GD reference',d.gdRef],['Collectorate',d.collectorate],['Agent / license',d.agent],['Importer NTN',d.ntn],['STRN',d.strn],['IGM / EGM',d.igm],['Country of origin',d.originCountry],['Assessable value PKR',d.assessable],['Duty / taxes PKR',d.duty]].filter(r=>r[1])
  k.table(k.margin,[120,W-120],['Field','Value'],gdRows,{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL9,['#','Description','HS code','Qty','Unit','Unit price','Gross KG','Pkgs','Amount'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,N(l.unitPrice).toFixed(2),l.weight,l.packages,(N(l.qty)*N(l.unitPrice)).toFixed(2)]),
      {size:7,rowH:12,aligns:['center','left','center','center','center','right','center','center','right'],wrapCols:[1]})
  }
  k.y-=6

  k.noteBox('This is a preliminary customs worksheet, not a submitted or official WeBOC/PSW Goods Declaration. Actual fields and rules must be checked against the sample GD and customs requirements.',{title:'NOTICE'})
  k.signatures([{caption:'DECLARANT',fields:[d.signatoryName||'',d.signatoryTitle||'',today()]}, {caption:'CUSTOMS AGENT',fields:['','',today()]}])
  k.finish()
}

// ---- Shipping Instructions ----
function renderBooking(pdf,k,d,co){
  const A=k.hex('3730A3'), W=k.pw-2*k.margin
  k.head({title:'SHIPPING INSTRUCTIONS',subtitle:'Vessel booking details',d,co,accentRgb:A})
  k.st_code='SI'

  const colW=(W-2*10)/3, gap=10, top=k.y
  let h1=k.partyBox(k.margin,top,colW,'SHIPPER',partyLinesOf(d,'shipper').length?partyLinesOf(d,'shipper'):[co.name+(co.address?' · '+co.address:'')],A)
  let h2=k.partyBox(k.margin+colW+gap,top,colW,'CONSIGNEE',partyLinesOf(d,'consignee').length?partyLinesOf(d,'consignee'):['—'],A)
  let h3=k.partyBox(k.margin+2*(colW+gap),top,colW,'NOTIFY PARTY',partyLinesOf(d,'notify').length?partyLinesOf(d,'notify'):['—'],A)
  k.y=top-Math.max(h1,h2,h3)-8

  k.table(k.margin,[120,W-120],['Field','Value'],shipFieldRows(d),{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL9,['#','Description','HS code','Qty','Unit','Unit price','Gross KG','Pkgs','Amount'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,N(l.unitPrice).toFixed(2),l.weight,l.packages,(N(l.qty)*N(l.unitPrice)).toFixed(2)]),
      {size:7,rowH:12,aligns:['center','left','center','center','center','right','center','center','right'],wrapCols:[1]})
  }
  k.y-=6

  k.noteBox(d.remarks||'—',{title:'Special Instructions'})
  k.signatures([{caption:'SHIPPER',fields:[d.signatoryName||'',d.signatoryTitle||'',today()]}, {caption:'FORWARDER / BOOKING AGENT',fields:['','',today()]}])
  k.finish()
}

// ---- Certificate of Origin Worksheet ----
function renderOrigin(pdf,k,d,co){
  const A=k.hex('7F1D1D'), W=k.pw-2*k.margin
  k.head({title:'CERTIFICATE OF ORIGIN',subtitle:'Reference only — not an issued certificate',d,co,accentRgb:A})
  k.st_code='CO'

  const colW=(W-2*10)/3, gap=10, top=k.y
  let h1=k.partyBox(k.margin,top,colW,'EXPORTER',partyLinesOf(d,'shipper').length?partyLinesOf(d,'shipper'):[co.name+(co.address?' · '+co.address:'')],A)
  let h2=k.partyBox(k.margin+colW+gap,top,colW,'CONSIGNEE',partyLinesOf(d,'consignee').length?partyLinesOf(d,'consignee'):['—'],A)
  let h3=k.partyBox(k.margin+2*(colW+gap),top,colW,'NOTIFY PARTY',partyLinesOf(d,'notify').length?partyLinesOf(d,'notify'):['—'],A)
  k.y=top-Math.max(h1,h2,h3)-8

  k.table(k.margin,[120,W-120],['Field','Value'],shipFieldRows(d),{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL8,['#','Description','HS code','Qty','Unit','Gross KG','Pkgs','Measurement'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,l.weight,l.packages,l.measurement||'']),
      {size:7,rowH:12,aligns:['center','left','center','center','center','center','center','center'],wrapCols:[1]})
  }
  k.y-=6

  k.noteBox('This worksheet is for reference only. An official Certificate of Origin must be obtained from the authorized chamber of commerce.',{title:'NOTICE'})
  k.signatures([{caption:'EXPORTER',fields:[d.signatoryName||'',d.signatoryTitle||'',today()]}, {caption:'CHAMBER OF COMMERCE',fields:['','',today()]}])
  k.finish()
}

// Generic fallback (should never be hit)
function renderGeneric(pdf,k,d,co){
  const A=k.hex('333333')
  k.head({title:(DOCS[d.type]?.title||d.type).toUpperCase(),subtitle:DOCS[d.type]?.subtitle||'',d,co,accentRgb:A})
  k.st_code=(DOCS[d.type]?.prefix||'DC')
  // 3-party grid fallback
  const W=k.pw-2*k.margin,colW=(W-2*10)/3,gap=10,top=k.y
  let h1=k.partyBox(k.margin,top,colW,'SHIPPER',partyLinesOf(d,'shipper').length?partyLinesOf(d,'shipper'):[co.name+(co.address?' · '+co.address:'')],A)
  let h2=k.partyBox(k.margin+colW+gap,top,colW,'CONSIGNEE',partyLinesOf(d,'consignee').length?partyLinesOf(d,'consignee'):['—'],A)
  let h3=k.partyBox(k.margin+2*(colW+gap),top,colW,'NOTIFY',partyLinesOf(d,'notify').length?partyLinesOf(d,'notify'):['—'],A)
  k.y=top-Math.max(h1,h2,h3)-8
  k.table(k.margin,[120,W-120],['Field','Value'],shipFieldRows(d),{size:7.5,rowH:14})
  k.y-=6
  if((d.lines||[]).length){
    k.table(k.margin,COL9,['#','Description','HS code','Qty','Unit','Unit price','Gross KG','Pkgs','Amount'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,N(l.unitPrice).toFixed(2),l.weight,l.packages,(N(l.qty)*N(l.unitPrice)).toFixed(2)]),
      {size:7,rowH:12,aligns:['center','left','center','center','center','right','center','center','right'],wrapCols:[1]})
  }
  k.noteBox(d.remarks||'—',{title:'Remarks'})
  k.signatures([{caption:'AUTHORIZED',fields:['','',today()]}])
  k.finish()
}

// Dispatcher
const RENDERERS={commercial:renderInvoice,proforma:renderInvoice,packing:renderPacking,bl:renderBL,do:renderDO,gd:renderGD,booking:renderBooking,origin:renderOrigin}
function renderPDF(d,pdf,k,co){return (RENDERERS[d.type]||renderGeneric)(pdf,k,d,co)}