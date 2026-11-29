/* CargoFlow Pakistan — private cloud business workspace with account login and backend authorization. */
(()=>{'use strict';
// Remove legacy cache-first service workers so users always get fresh pages.
if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(rs=>rs.forEach(r=>r.unregister())).catch(()=>{});if(globalThis.caches){caches.keys().then(ks=>ks.forEach(k=>caches.delete(k))).catch(()=>{})}}
const KEY='cargoflow_pk_v1';
const today=()=>new Date().toLocaleDateString('en-CA');
const id=()=> (globalThis.crypto?.randomUUID?.()||('id'+Date.now()+Math.random().toString(36).slice(2)));
const starter={company:{name:'Your Import & Export Company',address:'Karachi, Pakistan',email:'',phone:'',ntn:'',strn:'',currency:'USD'},parties:[],products:[],shipments:[],documents:[],rates:{},settings:{},counter:1};
let db=load(),page='dashboard',editId=null,docType='commercial',lines=[{description:'',hs:'',qty:1,unit:'PCS',unitPrice:0,weight:0,packages:0}],sourceShipment='',partyMode='saved';
const DOCS={commercial:{title:'Commercial Invoice',prefix:'CI',subtitle:'Final goods invoice'},proforma:{title:'Proforma Invoice',prefix:'PI',subtitle:'Quotation / pre-shipment invoice'},packing:{title:'Packing List',prefix:'PL',subtitle:'Package and weight details'},bl:{title:'Bill of Lading',prefix:'BL',subtitle:'Preparation worksheet — not a carrier-issued BL'},gd:{title:'Goods Declaration',prefix:'GD',subtitle:'Pakistan customs preparation worksheet'},do:{title:'Delivery Order',prefix:'DO',subtitle:'Delivery instructions / preparation worksheet'},booking:{title:'Booking / Shipping Instructions',prefix:'SI',subtitle:'Vessel booking details'},origin:{title:'Certificate of Origin Worksheet',prefix:'CO',subtitle:'Reference only — not an issued certificate'}};
const CURRENCIES=['USD','PKR','AED','SAR','EUR','GBP','CNY','JPY','CAD','AUD','SGD','TRY','CHF','INR'];
function load(){try{let x=JSON.parse(localStorage.getItem(KEY));return x&&typeof x==='object'?{...structuredClone(starter),...x}:structuredClone(starter)}catch{return structuredClone(starter)}}
function persist(){try{localStorage.setItem(KEY,JSON.stringify(db));return true}catch{toast('Local storage is full or blocked. Export a backup now.');return false}}
function esc(v){return String(v??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]))}
const money=(n,c='USD')=>`${c} ${Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const N=v=>Number(v)||0; const $=(q,el=document)=>el.querySelector(q);
function toast(s){let t=$('#toast');t.textContent=s;t.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('show'),3400)}
function button(label,act='new',cls='primary',props=''){return `<button class="btn ${cls}" data-act="${act}" ${props}>${label}</button>`}
function field(label,name,value='',type='text',attr='',span=''){return `<div class="field ${span}"><label for="f_${esc(name)}">${label}</label><input id="f_${esc(name)}" name="${esc(name)}" type="${type}" value="${esc(value)}" ${attr}></div>`}
function area(label,name,value='',span=''){return `<div class="field ${span}"><label for="f_${esc(name)}">${label}</label><textarea id="f_${esc(name)}" name="${esc(name)}">${esc(value)}</textarea></div>`}
function sel(label,name,options,value='',span='',attr=''){return `<div class="field ${span}"><label for="f_${esc(name)}">${label}</label><select id="f_${esc(name)}" name="${esc(name)}" ${attr}>${options.map(o=>{let [v,t]=Array.isArray(o)?o:[o,o];return `<option value="${esc(v)}" ${String(v)===String(value)?'selected':''}>${esc(t)}</option>`}).join('')}</select></div>`}
function currencySel(name,value='USD',label='Currency'){return sel(label,name,CURRENCIES,value)}
function title(t,sub,actions=''){return `<div class="page-title"><div><div class="eyebrow">CARGOFLOW / PAKISTAN</div><h1>${t}</h1><div class="muted">${sub}</div></div><div class="toolbar">${actions}</div></div>`}
function empty(label='No records yet',more='Create your first record to start saving information.'){return `<div class="empty"><div class="empty-icon">▧</div><strong>${label}</strong>${more}</div>`}
function card(t,body){return `<section class="card"><h3>${t}</h3>${body}</section>`}
function switchPage(p){page=p;editId=null;render();window.scrollTo(0,0)}
function render(){let names={dashboard:'Overview',shipments:'Shipments',documents:'Documents',parties:'Party directory',products:'Product library',freight:'Freight calculator',currency:'Exchange rates',settings:'Settings & backup',partyForm:'Party editor',productForm:'Product editor',shipmentForm:'Shipment editor',docForm:'Document editor',preview:'Print preview'};$('#bread').textContent=names[page]||page;document.querySelectorAll('.nav-link').forEach(n=>n.classList.toggle('active',n.dataset.page===page));$('#sidebar').classList.remove('open');let fn={dashboard,shipments,documents,parties,products,freight,currency,settings,partyForm,productForm,shipmentForm,docForm,preview};$('#main').innerHTML=(fn[page]||dashboard)();if(page==='currency'){setTimeout(updateFxUI,0);setTimeout(()=>doFx(false),100)}if(page==='freight'){setTimeout(calculateFreight,0);setTimeout(()=>act.getFreightRate(),150)}if(page==='docForm')recalcLines()}
const recent=()=>db.documents.slice().sort((a,b)=>(b.updated||'').localeCompare(a.updated||'')).slice(0,5);
const modules=[['Commercial Invoice','Issue and archive invoices','▤','commercial'],['Proforma Invoice','Quote international buyers','▥','proforma'],['Bill of Lading','Carrier BL preparation','▣','bl'],['Packing List','Packages, dimensions & weight','⬡','packing'],['Freight Calculator','Landed cost and profit analysis','▦','freight'],['Live Exchange Rates','Latest published FX rates','⇄','currency'],['Goods Declaration','Pakistan GD preparation','☷','gd'],['Delivery Order','Delivery and release details','▤','do'],['Shipping Instructions','Vessel and shipment booking','◈','booking'],['Origin Worksheet','Origin information','◇','origin'],['Party Directory','Saved buyer / seller details','♧','parties'],['Product Library','Reusable goods descriptions','⬡','products']];
function dashboard(){return `${title('Welcome to CargoFlow','Your complete Pakistan-focused import and export workspace.',button('＋ New shipment','newShipment'))}<div class="hero"><div class="hero-copy"><span class="pill">✦ YOUR DOCUMENTS. ONE WORKSPACE.</span><h2>Global shipping.<br>Beautifully organized.</h2><p>Create documents, reuse party information, calculate landed costs and keep every shipment connected, all from one elegant dashboard.</p><div class="hero-btns">${button('＋ Create invoice','newDoc','light','data-type="commercial"')}${button('Explore tools →','scrollModules','outline')}</div></div><div class="hero-art" aria-hidden="true"><div class="art-ring"></div><div class="floating-doc one"><span class="doc-symbol">▥</span></div><div class="floating-doc two"><span class="doc-symbol">⇄</span></div><div class="floating-doc three"><span class="doc-symbol">▤</span></div><div class="orb"></div><div class="orb two"></div></div></div>
<div class="stats"><div class="stat"><div><div class="stat-label">Saved parties</div><h3>${db.parties.length}</h3><small>Shippers, buyers & agents</small></div><div class="stat-icon">♧</div></div><div class="stat"><div><div class="stat-label">Shipments</div><h3>${db.shipments.length}</h3><small>Tracked in workspace</small></div><div class="stat-icon">▤</div></div><div class="stat"><div><div class="stat-label">Documents</div><h3>${db.documents.length}</h3><small>Saved drafts and records</small></div><div class="stat-icon">▣</div></div><div class="stat"><div><div class="stat-label">Saved products</div><h3>${db.products.length}</h3><small>Reusable goods details</small></div><div class="stat-icon">⬡</div></div></div>
<div class="section-head" id="moduleAnchor"><h2>Documents & tools</h2><span class="muted">Select a tool to start working</span></div><div class="module-grid">${modules.map(([t,d,icon,p])=>`<button class="module" data-act="module" data-target="${p}"><div class="module-icon">${icon}</div><h3>${t}</h3><p>${d}</p></button>`).join('')}</div><div class="section-head"><h2>Recent documents</h2><button class="link-btn" data-page="documents">View all →</button></div>${card('',recent().length?tableDocs(recent()):empty('Nothing saved yet','Your recently saved invoices, BLs and other documents will appear here.'))}<div class="hint warning">Your business records are saved to your private CargoFlow account and sync across your devices. Export a backup regularly from Settings. Avoid entering sensitive personal or banking information on shared computers.</div>`}
function partySelectOptions(role,current=''){return [['','— Select a saved party —'],...db.parties.map(p=>[p.id,`${p.name} · ${p.country||'No country'}`])];}
function parties(){return `${title('Party directory','Save companies once and reuse them in any document.',button('＋ Add party','newParty'))}${button('Export PDF','exportPartiesPdf','outline')}${button('Export Excel','exportPartiesExcel','outline')}${button('Export CSV','exportParties','outline')}${card('Saved companies',db.parties.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Company</th><th>Country</th><th>Roles</th><th>Email / Phone</th><th>Action</th></tr></thead><tbody>${db.parties.map(p=>`<tr><td><b>${esc(p.name)}</b><br><span class="soft">${esc(p.address)}</span></td><td>${esc(p.country||'—')}</td><td><span class="chip blue">${esc(p.role||'Any')}</span></td><td>${esc(p.email||'—')}<br>${esc(p.phone||'')}</td><td>${button('Edit','editParty','outline sm',`data-id="${p.id}"`)} ${button('Delete','deleteParty','danger sm',`data-id="${p.id}"`)}</td></tr>`).join('')}</tbody></table></div>`:empty('No saved parties','Add a shipper, consignee or notify party to enable document auto-fill.'))}<div class="hint">A company may be selected as shipper, consignee or notify party regardless of its suggested role. All saved contact details will fill automatically.</div>`}
function partyForm(){let p=db.parties.find(x=>x.id===editId)||{};return `${title(p.id?'Edit party':'Add a new party','Save full company information for automatic reuse.',button('← Back','goParties','outline'))}<form class="form-panel card" id="partyForm"><div class="form-grid">${field('Legal company name *','name',p.name,'text','required')}${sel('Default role','role',['Any','Shipper','Consignee','Notify party','Shipping agent','Supplier','Buyer'],p.role||'Any')}${area('Full address','address',p.address,'span2')}${field('Country','country',p.country||'Pakistan')}${field('City / province','city',p.city)}${field('Contact person','contact',p.contact)}${field('Telephone / WhatsApp','phone',p.phone)}${field('Email','email',p.email,'email')}${field('Tax / NTN / registration','tax',p.tax)}${area('Internal notes','notes',p.notes,'span2')}</div><div class="form-actions">${button('Save party','saveParty')}${button('Cancel','goParties','outline')}</div></form>`}
function products(){return `${title('Product library','Build a reusable catalog of descriptions, HS codes and units.',button('＋ Add product','newProduct'))}${button('Export PDF','exportProductsPdf','outline')}${button('Export Excel','exportProductsExcel','outline')}${card('Saved goods',db.products.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Goods description</th><th>HS / PCT code</th><th>Unit</th><th>Default price</th><th>Actions</th></tr></thead><tbody>${db.products.map(p=>`<tr><td><b>${esc(p.description)}</b></td><td>${esc(p.hs||'—')}</td><td>${esc(p.unit||'PCS')}</td><td>${money(p.price,p.currency||'USD')}</td><td>${button('Edit','editProduct','outline sm',`data-id="${p.id}"`)} ${button('Delete','deleteProduct','danger sm',`data-id="${p.id}"`)}</td></tr>`).join('')}</tbody></table></div>`:empty('No products saved yet','Create goods descriptions to reuse with a single selection.'))}`}
function productForm(){let p=db.products.find(x=>x.id===editId)||{};return `${title(p.id?'Edit product':'Add product','Reuse descriptions in invoices, BLs and packing lists.',button('← Back','goProducts','outline'))}<form class="card form-panel" id="productForm"><div class="form-grid">${area('Description of goods *','description',p.description,'span2')}${field('HS / PCT code','hs',p.hs)}${sel('Unit','unit',['PCS','KG','MT','TON','SET','CTN','BOX','CBM','L','M','ROLL','BAG'],p.unit||'PCS')}${field('Default unit price','price',p.price||0,'number','step="0.0001" min="0"')}${currencySel('currency',p.currency||'USD')}${area('Notes / specification','notes',p.notes,'span2')}</div><div class="form-actions">${button('Save product','saveProduct')}${button('Cancel','goProducts','outline')}</div></form>`}
function shipments(){return `${title('Shipments','Link documents and parties to each shipment.',button('＋ New shipment','newShipment'))}${button('Export PDF','exportShipmentsPdf','outline')}${button('Export Excel','exportShipmentsExcel','outline')}${card('Shipment register',db.shipments.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Vessel / voyage</th><th>POL → POD</th><th>ETD / ETA</th><th>Status</th><th>Actions</th></tr></thead><tbody>${db.shipments.slice().reverse().map(s=>`<tr><td><b>${esc(s.ref||'Untitled')}</b><br><span class="soft">${esc(s.container||'')}</span></td><td>${esc(s.vessel||'—')} / ${esc(s.voyage||'—')}</td><td>${esc(s.pol||'—')} → ${esc(s.pod||'—')}</td><td>${esc(s.etd||'—')} / ${esc(s.eta||'—')}</td><td><span class="chip">${esc(s.status||'Planning')}</span></td><td>${button('Edit','editShipment','outline sm',`data-id="${s.id}"`)} ${button('Use for invoice','shipToDoc','ghost sm',`data-id="${s.id}"`)} ${button('Delete','deleteShipment','danger sm',`data-id="${s.id}"`)}</td></tr>`).join('')}</tbody></table></div>`:empty('No shipments yet','Create a shipment record to reuse vessel, container, port, party and date fields.'))}`}
function shipmentsOpts(cur=''){return [['','— Optional: choose shipment —'],...db.shipments.map(s=>[s.id,(s.ref||'Shipment')+' · '+(s.vessel||'No vessel')])]}
function shipmentForm(){let s=db.shipments.find(x=>x.id===editId)||{};return `${title(s.id?'Edit shipment':'Create shipment','Keep vessel, ports, ETD, ETA and container details together.',button('← Back','goShipments','outline'))}<form class="card form-panel" id="shipmentForm"><div class="form-grid three">${field('Shipment reference *','ref',s.ref||'SHIP-'+String(db.shipments.length+1).padStart(4,'0'),'text','required')}${sel('Status','status',['Planning','Booked','In transit','Arrived','Cleared','Delivered'],s.status||'Planning')}${field('BL / booking number','blNo',s.blNo)}${sel('Shipper','shipper',partySelectOptions(),s.shipper)}${sel('Consignee','consignee',partySelectOptions(),s.consignee)}${sel('Notify party','notify',partySelectOptions(),s.notify)}${field('Vessel name','vessel',s.vessel)}${field('Voyage number','voyage',s.voyage)}${field('Shipping line / agent','shippingLine',s.shippingLine)}${field('Port of loading (POL)','pol',s.pol)}${field('Port of discharge (POD)','pod',s.pod)}${field('Place of delivery','delivery',s.delivery)}${field('ETD','etd',s.etd,'date')}${field('ETA','eta',s.eta,'date')}${field('Booking date','bookingDate',s.bookingDate,'date')}${field('Container number(s)','container',s.container)}${field('Seal number(s)','seal',s.seal)}${sel('Container type','containerType',['20GP','40GP','40HC','20RF','40RF','LCL','Breakbulk','Other'],s.containerType||'20GP')}${field('Gross weight (KG)','grossWeight',s.grossWeight,'number','min="0" step="0.001"')}${field('Net weight (KG)','netWeight',s.netWeight,'number','min="0" step="0.001"')}${field('Packages','packages',s.packages,'number','min="0"')}${area('Goods description','goods',s.goods,'span3')}${area('Additional notes','notes',s.notes,'span3')}</div><div class="form-actions">${button('Save shipment','saveShipment')}${button('Cancel','goShipments','outline')}</div></form>`}
function documents(){return `${title('Documents','Create, save, duplicate and print shipment documents.',button('＋ New document','newDoc','primary','data-type="commercial"'))}<div class="module-grid" style="margin-bottom:22px">${Object.entries(DOCS).map(([k,d])=>`<button class="module" data-act="newDoc" data-type="${k}" style="min-height:132px"><div class="module-icon" style="height:42px;width:42px">▤</div><h3 style="margin-top:13px">${d.title}</h3><p>${d.subtitle}</p></button>`).join('')}</div>${card('Saved documents',db.documents.length?tableDocs(db.documents.slice().reverse()):empty('No documents saved','Select a document above to begin.'))}`}
function tableDocs(arr){return `<div class="table-wrap"><table class="table"><thead><tr><th>Document</th><th>Reference</th><th>Date</th><th>Customer</th><th>Amount</th><th>Actions</th></tr></thead><tbody>${arr.map(d=>`<tr><td><span class="chip blue">${esc(DOCS[d.type]?.title||d.type)}</span></td><td><b>${esc(d.number)}</b></td><td>${esc(d.date||'—')}</td><td>${esc(partyName(d.consignee)||d.manualConsignee||'—')}</td><td>${d.type==='commercial'||d.type==='proforma'?money((d.lines||[]).reduce((t,l)=>t+N(l.qty)*N(l.unitPrice),0),d.currency):'—'}</td><td>${button('Open','editDoc','outline sm',`data-id="${d.id}"`)} ${button('Print','printDoc','ghost sm',`data-id="${d.id}"`)} ${button('Copy','duplicateDoc','outline sm',`data-id="${d.id}"`)} ${button('Delete','deleteDoc','danger sm',`data-id="${d.id}"`)}</td></tr>`).join('')}</tbody></table></div>`}
function partyName(pid){return db.parties.find(x=>x.id===pid)?.name||''}
function formData(form){return Object.fromEntries(new FormData(form).entries())}
function docForm(){let d=db.documents.find(x=>x.id===editId)||{};let type=d.type||docType;let ish=['commercial','proforma'].includes(type),hasItems=['commercial','proforma','packing','bl','gd','origin'].includes(type);let sf=db.shipments.find(x=>x.id===sourceShipment)||null;let v=(k,f='')=>d[k]??sf?.[k]??f;let cur=v('currency','USD');let currItems=lines.length?lines:[{description:'',qty:1,unit:'PCS',unitPrice:0}];return `${title(editId?'Edit '+DOCS[type].title:'New '+DOCS[type].title,DOCS[type].subtitle,button('← Documents','goDocs','outline'))}<form class="card form-panel" id="docForm"><input name="type" type="hidden" value="${type}"><div class="hint" style="margin-bottom:21px">Select a saved shipment and parties to reuse details. You can also type any party's information manually. The sample fields are editable; carrier-issued BLs, customs GDs and official certificates must be completed/issued through authorized channels.</div><div class="form-grid three">${sel('Link to shipment','shipment',shipmentsOpts(),v('shipment',sf?.id||''),'', 'data-change="shipment"')}${field('Document / reference number *','number',v('number',DOCS[type].prefix+'-'+String(db.counter).padStart(5,'0')),'text','required')}${field('Date','date',v('date',today()),'date')}${currencySel('currency',cur)}${field('Invoice / shipment reference','reference',v('reference',sf?.ref||''))}${sel('Incoterm','incoterm',['FOB','CFR','CIF','EXW','FCA','CPT','CIP','DAP','DPU','DDP','Other'],v('incoterm','FOB'))}</div>
<h4 class="page-subheading">Companies and contacts</h4><div class="form-grid three">${sel('Shipper / exporter','shipper',partySelectOptions(),v('shipper'))}${sel('Consignee / buyer','consignee',partySelectOptions(),v('consignee'))}${sel('Notify party','notify',partySelectOptions(),v('notify'))}${area('Manual shipper details','manualShipper',v('manualShipper'))}${area('Manual consignee details','manualConsignee',v('manualConsignee'))}${area('Manual notify party details','manualNotify',v('manualNotify'))}</div><div class="split-note">Choose a saved party, or leave the selection blank and enter company name, address, phone and email in the manual box. Saved company details are printed automatically.</div>
<h4 class="page-subheading">Shipping & reference information</h4><div class="form-grid three">${field('Vessel name','vessel',v('vessel'))}${field('Voyage','voyage',v('voyage'))}${field('Shipping line','shippingLine',v('shippingLine'))}${field('Port of loading','pol',v('pol'))}${field('Port of discharge','pod',v('pod'))}${field('Final place of delivery','delivery',v('delivery'))}${field('ETD','etd',v('etd'),'date')}${field('ETA','eta',v('eta'),'date')}${field('BL / booking number','blNo',v('blNo'))}${field('Container number(s)','container',v('container'))}${field('Seal number(s)','seal',v('seal'))}${sel('Container type','containerType',['20GP','40GP','40HC','20RF','40RF','LCL','Other'],v('containerType','20GP'))}${field('Gross weight KG','grossWeight',v('grossWeight'),'number','step="0.001"')}${field('Net weight KG','netWeight',v('netWeight'),'number','step="0.001"')}${field('Total packages','packages',v('packages'),'number')}</div>
${type==='gd'?`<h4 class="page-subheading">Pakistan GD reference fields (editable worksheet)</h4><div class="form-grid three">${field('GD / declaration reference','gdRef',v('gdRef'))}${field('Collectorate / customs station','collectorate',v('collectorate'))}${field('Customs agent / license','agent',v('agent'))}${field('Importer / exporter NTN','ntn',v('ntn'))}${field('STRN / sales tax','strn',v('strn'))}${field('IGM / EGM number','igm',v('igm'))}${field('Country of origin','originCountry',v('originCountry'))}${field('Assessable value PKR','assessable',v('assessable'),'number','step="0.01"')}${field('Duty / taxes PKR','duty',v('duty'),'number','step="0.01"')}</div><div class="hint warning" style="margin-top:15px">This is a preliminary customs worksheet, not a submitted or official WeBOC/PSW Goods Declaration. Actual fields and rules must be checked against the sample GD and customs requirements.</div>`:''}
${type==='do'?`<h4 class="page-subheading">Cargo delivery</h4><div class="form-grid three">${field('DO number','doNumber',v('doNumber'))}${field('Release / valid until','validUntil',v('validUntil'),'date')}${field('Delivery agent / terminal','terminal',v('terminal'))}</div>`:''}
${hasItems?`<h4 class="page-subheading">Goods / line items</h4><div class="hint">Select a saved product from the list, or type a new description. Use “Save product” in the Product library for future drop-down selection.</div><div class="table-wrap"><table class="lines-table"><thead><tr><th style="min-width:180px">Saved product / description</th><th>HS / PCT</th><th>Qty</th><th>Unit</th><th>Unit price</th><th>Gross KG</th><th>Packages</th><th></th></tr></thead><tbody id="lineRows">${currItems.map((l,i)=>lineRow(l,i)).join('')}</tbody></table></div><div class="form-actions" style="margin-top:7px">${button('＋ Add line','addLine','ghost')}</div><div class="totalbox" id="invoiceTotals"></div>`:''}
<h4 class="page-subheading">Terms and remarks</h4><div class="form-grid">${field('Payment terms','payment',v('payment','As agreed'))}${field('Country of origin','country',v('country','Pakistan'))}${area('Terms, instructions or remarks','remarks',v('remarks'),'span2')}</div><div class="form-actions">${button('Save document','saveDoc','primary')}${button('Save & Print','savePrintDoc','dark')}${button('Save PDF','savePdfDoc','outline')}${button('Save Excel','saveExcelDoc','outline')}${button('Cancel','goDocs','outline')}</div></form>`}
function lineRow(l,i){return `<tr data-row="${i}"><td><select class="productPick" aria-label="Pick saved product"><option value="">Choose saved product…</option>${db.products.map(p=>`<option value="${p.id}">${esc(p.description.slice(0,72))}</option>`).join('')}</select><input data-line="description" aria-label="Description" placeholder="Or type goods description" value="${esc(l.description)}" style="margin-top:5px"></td><td><input data-line="hs" value="${esc(l.hs)}" aria-label="HS / PCT code"></td><td><input data-line="qty" type="number" min="0" step="0.001" value="${esc(l.qty)}" aria-label="Quantity"></td><td><input data-line="unit" value="${esc(l.unit||'PCS')}" aria-label="Unit"></td><td><input data-line="unitPrice" type="number" min="0" step="0.0001" value="${esc(l.unitPrice)}" aria-label="Unit price"></td><td><input data-line="weight" type="number" min="0" step="0.001" value="${esc(l.weight||0)}" aria-label="Gross kg"></td><td><input data-line="packages" type="number" min="0" value="${esc(l.packages||0)}" aria-label="Packages"></td><td><button type="button" data-act="removeLine" data-idx="${i}" aria-label="Remove line">×</button></td></tr>`}
function readLines(){return [...document.querySelectorAll('#lineRows tr')].map(tr=>Object.fromEntries([...tr.querySelectorAll('[data-line]')].map(f=>[f.dataset.line,f.value])))}
function recalcLines(){let target=$('#invoiceTotals');if(!target)return;let ls=readLines();let currency=$('#docForm [name=currency]')?.value||'USD';let total=ls.reduce((a,l)=>a+N(l.qty)*N(l.unitPrice),0),qty=ls.reduce((a,l)=>a+N(l.qty),0),weight=ls.reduce((a,l)=>a+N(l.weight),0);target.innerHTML=`<div class="totalrow"><span>Total quantity</span><b>${qty.toLocaleString()}</b></div><div class="totalrow"><span>Gross weight (line totals)</span><b>${weight.toLocaleString()} kg</b></div><div class="totalrow big"><span>Total value</span><span>${money(total,currency)}</span></div>`}
function preview(){let d=db.documents.find(x=>x.id===editId);return `${title('Document preview','Check before printing or exporting.',button('← Documents','goDocs','outline'))}${d?card(DOCS[d.type]?.title||'Document',`${button('Print / Save PDF','printDoc','primary',`data-id="${d.id}"`)} ${button('Save as PDF','pdfDoc','dark',`data-id="${d.id}"`)} ${button('Save as Excel (.xlsx)','excelDoc','outline',`data-id="${d.id}"`)} ${button('Word-compatible .doc','wordDoc','outline',`data-id="${d.id}"`)} ${button('Edit','editDoc','outline',`data-id="${d.id}"`)}<div class="hint" style="margin-top:12px">Save as PDF creates a programmatic PDF. Save as Excel downloads an editable .xlsx spreadsheet. Print → Save as PDF uses your browser's print dialog. The Word-compatible .doc is an editable HTML-based document, not a native .docx.</div><div style="margin-top:20px;border:1px solid #e3e8ec;padding:15px;background:white">${docMarkup(d)}</div>`):empty('Document not found')}`}
function partBlock(label,pid,manual){let p=db.parties.find(x=>x.id===pid);let val=p?`${p.name}\n${p.address||''}\n${p.city||''} ${p.country||''}\n${p.phone||''}\n${p.email||''}\n${p.tax?'Tax / NTN: '+p.tax:''}`:manual||'—';return `<div class="part"><b>${esc(label)}</b><div style="white-space:pre-wrap;line-height:1.55">${esc(val)}</div></div>`}
function docMarkup(d){let lineTotal=(d.lines||[]).reduce((n,l)=>n+N(l.qty)*N(l.unitPrice),0);let co=db.company;let type=DOCS[d.type]?.title||d.type;return `<div class="paper"><div class="paper-head"><div><h1>${esc(co.name)}</h1><p>${esc(co.address||'')}<br>${esc(co.phone||'')} ${esc(co.email||'')}<br>${co.ntn?'NTN: '+esc(co.ntn):''}</p></div><div style="text-align:right"><h2>${esc(type).toUpperCase()}</h2><b>${esc(d.number||'')}</b><p>Date: ${esc(d.date||'')}<br>Currency: ${esc(d.currency||'USD')}</p></div></div><div class="paper-parts">${partBlock('SHIPPER / EXPORTER',d.shipper,d.manualShipper)}${partBlock('CONSIGNEE / BUYER',d.consignee,d.manualConsignee)}${partBlock('NOTIFY PARTY',d.notify,d.manualNotify)}</div><table class="paper-summary"><tbody>${[['Shipment reference',d.reference],['Vessel / voyage',[d.vessel,d.voyage].filter(Boolean).join(' / ')],['Shipping line',d.shippingLine],['Port of loading',d.pol],['Port of discharge',d.pod],['Place of delivery',d.delivery],['ETD / ETA',[d.etd,d.eta].filter(Boolean).join(' / ')],['BL / booking',d.blNo],['Container / type',[d.container,d.containerType].filter(Boolean).join(' / ')],['Seal no.',d.seal],['Packages',d.packages],['Gross / net weight KG',[d.grossWeight,d.netWeight].filter(Boolean).join(' / ')],['Incoterm',d.incoterm],['Payment terms',d.payment],['Country of origin',d.country]].filter(x=>x[1]).map(x=>`<tr><th>${esc(x[0])}</th><td>${esc(x[1])}</td></tr>`).join('')}</tbody></table>${(d.lines||[]).length?`<table class="paper-items"><thead><tr><th>#</th><th>Description of goods</th><th>HS code</th><th>Qty / unit</th><th>Unit price</th><th>Gross KG</th><th>Packages</th><th>Amount</th></tr></thead><tbody>${d.lines.map((l,i)=>`<tr><td>${i+1}</td><td>${esc(l.description)}</td><td>${esc(l.hs)}</td><td>${esc(l.qty)} ${esc(l.unit)}</td><td>${N(l.unitPrice).toFixed(2)}</td><td>${esc(l.weight)}</td><td>${esc(l.packages)}</td><td>${(N(l.qty)*N(l.unitPrice)).toFixed(2)}</td></tr>`).join('')}</tbody></table><div class="paper-total">TOTAL: ${money(lineTotal,d.currency)}</div>`:''}${d.type==='gd'?`<table class="paper-summary"><tbody>${[['GD reference',d.gdRef],['Collectorate',d.collectorate],['Agent',d.agent],['NTN',d.ntn],['STRN',d.strn],['IGM / EGM',d.igm],['Origin',d.originCountry],['Assessable PKR',d.assessable],['Duty/tax PKR',d.duty]].map(x=>`<tr><th>${esc(x[0])}</th><td>${esc(x[1]||'—')}</td></tr>`).join('')}</tbody></table>`:''}${d.type==='do'?`<p>Delivery order: ${esc(d.doNumber||'—')} · Release until: ${esc(d.validUntil||'—')} · Terminal: ${esc(d.terminal||'—')}</p>`:''}<p style="white-space:pre-wrap;font-size:12px"><b>Remarks / instructions:</b> ${esc(d.remarks||'—')}</p><div class="paper-bottom"><div>Prepared by / authorized signature:<br><br>____________________________</div><div>Company stamp:<br><br>____________________________</div></div><div class="paper-footer">Prepared with CargoFlow Pakistan. Draft / preparation record only; not a government-issued, carrier-issued or certified original.</div></div>`}
function paperCSS(){return `body{font-family:Arial,sans-serif;color:#203145;margin:24px} .paper{max-width:980px;margin:auto;font-size:12px} .paper-head{display:flex;justify-content:space-between;border-bottom:3px solid #0b6580;padding-bottom:20px;gap:24px}.paper-head h1{font-size:21px;margin:0 0 8px}.paper-head h2{font-size:20px;color:#0b6580;margin:0 0 8px}.paper-head p{font-size:11px;line-height:1.55}.paper-parts{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid #ccd8df;margin:20px 0}.part{padding:12px;border-right:1px solid #ccd8df;min-height:120px;font-size:11px}.part:last-child{border:0}.part b{display:block;color:#08657e;margin-bottom:8px}.paper-summary{width:100%;border-collapse:collapse;margin:15px 0;font-size:11px}.paper-summary th,.paper-summary td{border:1px solid #ccd8df;text-align:left;padding:7px;width:28%}.paper-summary td{width:72%}.paper-summary th{background:#f3f8fa}.paper-items{width:100%;border-collapse:collapse;margin-top:22px;font-size:10px}.paper-items th,.paper-items td{border:1px solid #cad5dc;padding:8px;text-align:left}.paper-items th{background:#eaf4f6}.paper-total{text-align:right;margin:15px 0;font-weight:bold;font-size:16px;color:#085f77}.paper-bottom{display:flex;justify-content:space-between;margin-top:45px}.paper-footer{font-size:9px;color:#81919b;text-align:center;border-top:1px solid #ddd;margin-top:40px;padding-top:12px}@media print{body{margin:8mm}.paper{max-width:none}.paper-parts,.paper-items,.paper-summary{break-inside:avoid}}`}
function download(filename,content,mime='text/plain'){let b=new Blob([content],{type:mime}),url=URL.createObjectURL(b),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000)}
function printDocument(d){let w=window.open('','_blank');if(!w){toast('Please allow pop-ups, then try printing again.');return}w.document.open();w.document.write(`<!doctype html><html><head><title>${esc(d.number)}</title><style>${paperCSS()}</style></head><body>${docMarkup(d)}<script>window.onload=()=>window.print()<\/script></body></html>`);w.document.close()}
function wordDocument(d){download((d.number||'document').replace(/[^a-zA-Z0-9_-]/g,'_')+'.doc',`<html><head><meta charset="utf-8"><style>${paperCSS()}</style></head><body>${docMarkup(d)}</body></html>`,'application/msword')}

// ===== Custom Styled XLSX Generator (professional formatting, no SheetJS Pro required) =====
function buildStyledXLSX(sheets){
  // sheets = [{ name, rows, styles, colWidths }]
  // rows = array of arrays (cell values)
  // styles = array of arrays matching rows, each cell: { style: index }
  // colWidths = array of column widths
  const escapeXml=s=>String(s??'').replace(/&/g,'&'+'amp;').replace(/</g,'&'+'lt;').replace(/>/g,'&'+'gt;').replace(/"/g,'&'+'quot;').replace(/'/g,'&'+'apos;');
  const cellRef=(r,c)=>{let col='';c+=1;while(c>0){c--;col=String.fromCharCode(65+(c%26))+col;c=Math.floor(c/26);}return col+(r+1);};
  // Shared String Table
  const sst=[];const sstMap=new Map();const sstIndex=v=>{const key=String(v);if(sstMap.has(key))return sstMap.get(key);const idx=sst.length;sstMap.set(key,idx);sst.push(escapeXml(key));return idx;};
  // Style definitions (font, fill, border, number format)
  const fonts=[{sz:11,name:'Calibri',color:'000000'},{sz:16,name:'Calibri',color:'000000',bold:true},{sz:12,name:'Calibri',color:'000000',bold:true},{sz:11,name:'Calibri',color:'000000',bold:true}];
  const fills=[{patternType:'none'},{patternType:'solid',fgColor:'D9E1F2'},{patternType:'solid',fgColor:'F2F2F2'}];
  const borders=[{},{top:'thin',bottom:'thin',left:'thin',right:'thin',color:'000000'}];
  const cellXfs=[{numFmtId:0,fontId:3,fillId:0,borderId:0,applyFont:1,applyFill:1,applyBorder:1,applyNumberFormat:1},{numFmtId:0,fontId:1,fillId:0,borderId:0,applyFont:1,applyFill:1,applyBorder:1,applyNumberFormat:1},{numFmtId:0,fontId:2,fillId:2,borderId:1,applyFont:1,applyFill:1,applyBorder:1,applyNumberFormat:1},{numFmtId:0,fontId:3,fillId:0,borderId:0,applyFont:1,applyFill:1,applyBorder:1,applyNumberFormat:1},{numFmtId:164,fontId:3,fillId:0,borderId:0,applyFont:1,applyFill:1,applyBorder:1,applyNumberFormat:1},{numFmtId:164,fontId:3,fillId:3,borderId:1,applyFont:1,applyFill:1,applyBorder:1,applyNumberFormat:1},{numFmtId:164,fontId:2,fillId:2,borderId:1,applyFont:1,applyFill:1,applyBorder:1,applyNumberFormat:1}];
  // workbook.xml
  let wb='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr codeName="ThisWorkbook"/><sheets>';
  sheets.forEach((s,i)=>{wb+=`<sheet name="${escapeXml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`;});
  wb+='</sheets></workbook>';
  // styles.xml
  let sx='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts>';
  fonts.forEach(f=>{sx+='<font>';if(f.sz)sx+=`<sz val="${f.sz}"/>`;if(f.name)sx+=`<name val="${f.name}"/><charset val="0"/><family val="2"/>`;if(f.color)sx+=`<color rgb="${f.color}"/>`;if(f.bold)sx+='<b/>';sx+='</font>';});sx+='</fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>';
  fills.forEach(f=>{if(f.patternType==='none')return;sx+='<fill><patternFill patternType="solid"><fgColor rgb="'+f.fgColor+'"/></patternFill></fill>';});sx+='</fills><borders>';
  borders.forEach(b=>{sx+='<border>';if(b.top){sx+=`<top style="${b.top}"><color rgb="${b.color}"/></top><bottom style="${b.bottom}"><color rgb="${b.color}"/></bottom><left style="${b.left}"><color rgb="${b.color}"/></left><right style="${b.right}"><color rgb="${b.color}"/></right>`;}sx+='</border>';});sx+='</borders><cellStyleXfs><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs>';
  cellXfs.forEach(x=>{sx+=`<xf xfId="0" numFmtId="${x.numFmtId}" fontId="${x.fontId}" fillId="${x.fillId}" borderId="${x.borderId}" applyFont="${x.applyFont}" applyFill="${x.applyFill}" applyBorder="${x.applyBorder}" applyNumberFormat="${x.applyNumberFormat}"/>`;});sx+='</cellXfs><cellStyles><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/></styleSheet>';
  // Build each worksheet (populates SST)
  const sheetFiles=sheets.map((sheet,si)=>{
    let colsXml='';
    if(sheet.colWidths){colsXml='<cols>';sheet.colWidths.forEach((w,i)=>{colsXml+=`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`;});colsXml+='</cols>';}
    let ws='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+colsXml+'<sheetData>';
    sheet.rows.forEach((row,r)=>{const rowStyles=sheet.styles?sheet.styles[r]:[];const spans=row.length>0?`1:${row.length}`:'1:1';ws+=`<row r="${r+1}" spans="${spans}">`;
      row.forEach((cell,c)=>{const styleIdx=rowStyles[c]?.style??0;const ref=cellRef(r,c);let cellXml=`<c r="${ref}" s="${styleIdx}"`;
        if(typeof cell==='number'&&isFinite(cell)){cellXml+=' t="n">';cellXml+=`<v>${cell}</v>`;}else{cellXml+=' t="s">';cellXml+=`<v>${sstIndex(cell)}</v>`;}cellXml+='</c>';ws+=cellXml;});
      ws+='</row>';});
    ws+='</sheetData></worksheet>';return ws;});
  // sharedStrings.xml
  let ss='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="'+sst.length+'" uniqueCount="'+sst.length+'">';sst.forEach(v=>{ss+=`<si><t>${v}</t></si>`;});ss+='</sst>';
  // [Content_Types].xml
  let ct='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>';
  sheets.forEach((_,i)=>{ct+=`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`;});ct+='</Types>';
  // _rels/.rels
  let rels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>';
  // xl/_rels/workbook.xml.rels
  let wbRels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
  sheets.forEach((_,i)=>{wbRels+=`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`;});
  wbRels+=`<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length+2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  // Core properties
  const now=new Date().toISOString();let core='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>CargoFlow Export</dc:title><dc:creator>CargoFlow</dc:creator><cp:lastModifiedBy>CargoFlow</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">'+now+'</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">'+now+'</dcterms:modified></cp:coreProperties>';
  // App properties
  let app='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>CargoFlow</Application><AppVersion>1.0</AppVersion></Properties>';
  // Build ZIP using JSZip (loaded from lib/jszip.min.js)
  if(!globalThis.JSZip){throw new Error('JSZip library not loaded');}
  const zip=new JSZip();
  zip.file('[Content_Types].xml',ct);zip.file('_rels/.rels',rels);zip.file('xl/workbook.xml',wb);zip.file('xl/styles.xml',sx);zip.file('xl/sharedStrings.xml',ss);zip.file('xl/_rels/workbook.xml.rels',wbRels);zip.file('docProps/core.xml',core);zip.file('docProps/app.xml',app);
  sheetFiles.forEach((content,i)=>{zip.file(`xl/worksheets/sheet${i+1}.xml`,content);});
  return zip.generateAsync({type:'uint8array',compression:'STORE'});
}

// Style index constants for readability
const STYLE={TITLE:1,HEADER:2,SECTION:3,NUMBER:4,TOTAL:5,HEADER_NUM:6,DEFAULT:0};

async function exportExcel(d){
  try{
    if(!globalThis.JSZip){toast('JSZip library not loaded');return}
    const co=db.company
    const type=DOCS[d.type]?.title||d.type
    const rows=[]
    const styles=[]
    let r=0
    rows[r]=[co.name]; styles[r]=[{style:STYLE.TITLE}]; r++
    rows[r]=[co.address||'']; styles[r]=[{style:STYLE.DEFAULT}]; r++
    rows[r]=[`${co.phone||''} ${co.email||''}`.trim()]; styles[r]=[{style:STYLE.DEFAULT}]; r++
    if(co.ntn){rows[r]=[`NTN: ${co.ntn}`]; styles[r]=[{style:STYLE.DEFAULT}]; r++}
    rows[r]=[]; styles[r]=[]; r++
    rows[r]=[type.toUpperCase()]; styles[r]=[{style:STYLE.TITLE}]; r++
    rows[r]=[`Ref: ${d.number||''}`]; styles[r]=[{style:STYLE.SECTION}]; r++
    rows[r]=[`Date: ${d.date||''}`]; styles[r]=[{style:STYLE.SECTION}]; r++
    rows[r]=[`Currency: ${d.currency||'USD'}`]; styles[r]=[{style:STYLE.SECTION}]; r++
    rows[r]=[]; styles[r]=[]; r++
    rows[r]=['SHIPPER / EXPORTER', 'CONSIGNEE / BUYER', 'NOTIFY PARTY']; styles[r]=[{style:STYLE.SECTION},{style:STYLE.SECTION},{style:STYLE.SECTION}]; r++
    const shipper=db.parties.find(x=>x.id===d.shipper)
    const consignee=db.parties.find(x=>x.id===d.consignee)
    const notify=db.parties.find(x=>x.id===d.notify)
    const sp=shipper?`${shipper.name}\n${shipper.address||''}\n${shipper.city||''} ${shipper.country||''}\n${shipper.phone||''}\n${shipper.email||''}\n${shipper.tax?'Tax/NTN: '+shipper.tax:''}`:d.manualShipper||'—'
    const cn=consignee?`${consignee.name}\n${consignee.address||''}\n${consignee.city||''} ${consignee.country||''}\n${consignee.phone||''}\n${consignee.email||''}\n${consignee.tax?'Tax/NTN: '+consignee.tax:''}`:d.manualConsignee||'—'
    const np=notify?`${notify.name}\n${notify.address||''}\n${notify.city||''} ${notify.country||''}\n${notify.phone||''}\n${notify.email||''}\n${notify.tax?'Tax/NTN: '+notify.tax:''}`:d.manualNotify||'—'
    rows[r]=[sp, cn, np]; styles[r]=[{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT}]; r++
    rows[r]=[]; styles[r]=[]; r++
    const refData=[['Shipment reference',d.reference],['Vessel / voyage',`${d.vessel||''} ${d.voyage||''}`.trim()],['Shipping line',d.shippingLine],['Port of loading',d.pol],['Port of discharge',d.pod],['Place of delivery',d.delivery],['ETD / ETA',`${d.etd||''} / ${d.eta||''}`.trim()],['BL / booking',d.blNo],['Container / type',`${d.container||''} ${d.containerType||''}`.trim()],['Seal no.',d.seal],['Packages',d.packages],['Gross / net weight KG',`${d.grossWeight||''} / ${d.netWeight||''}`.trim()],['Incoterm',d.incoterm],['Payment terms',d.payment],['Country of origin',d.country]].filter(x=>x[1])
    refData.forEach(([label,val])=>{rows[r]=[label,val]; styles[r]=[{style:STYLE.SECTION},{style:STYLE.DEFAULT}]; r++;})
    rows[r]=[]; styles[r]=[]; r++
    if((d.lines||[]).length){
      rows[r]=['#','Description of goods','HS code','Qty','Unit','Unit price','Gross KG','Packages','Amount']; styles[r]=[{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER}]; r++
      d.lines.forEach((l,i)=>{
        rows[r]=[i+1,l.description,l.hs,N(l.qty),l.unit,N(l.unitPrice),N(l.weight),N(l.packages),N(l.qty)*N(l.unitPrice)]
        styles[r]=[{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.NUMBER},{style:STYLE.DEFAULT},{style:STYLE.NUMBER},{style:STYLE.NUMBER},{style:STYLE.NUMBER},{style:STYLE.NUMBER}]
        r++
      })
      const total=(d.lines||[]).reduce((n,l)=>n+N(l.qty)*N(l.unitPrice),0)
      rows[r]=['','','','','','Total','','',total]; styles[r]=[{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.HEADER},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.TOTAL}]; r++
    }
    rows[r]=[]; styles[r]=[]; r++
    rows[r]=['Terms & Remarks',d.remarks||'']; styles[r]=[{style:STYLE.SECTION},{style:STYLE.DEFAULT}]; r++
    rows[r]=['Payment terms',d.payment||'']; styles[r]=[{style:STYLE.SECTION},{style:STYLE.DEFAULT}]; r++
    rows[r]=['Country of origin',d.currency||'Pakistan']; styles[r]=[{style:STYLE.SECTION},{style:STYLE.DEFAULT}]; r++
    const buf=await buildStyledXLSX([{name:type.slice(0,31),rows,styles,colWidths:[6,40,15,10,10,12,10,10,15]}])
    const filename=(d.number||'document').replace(/[^a-zA-Z0-9_-]/g,'_')+'.xlsx'
    download(filename,new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    toast('Excel exported')
  }catch(e){
    console.error(e)
    toast('Excel export failed: '+e.message)
  }
}

async function exportPDF(d){
  try{
    if(!globalThis.PDFLib){toast('PDF library not loaded');return}
    const {PDFDocument,StandardFonts,rgb}=globalThis.PDFLib
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica)
    const fontBold=await pdf.embedFont(StandardFonts.HelveticaBold)
    let page=pdf.addPage([595.28,841.89])
    const {width,height}=page.getSize()
    const margin=40
    let y=height-margin
    const co=db.company
    const type=DOCS[d.type]?.title||d.type
    const sane=s=>String(s??'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201C\u201D]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/\u2192/g,'->').replace(/\u00A0/g,' ').replace(/[^\x00-\xFF]/g,'')
    const drawText=(text,x,y,size=10,bold=false,color=rgb(0.12,0.19,0.27))=>{page.drawText(sane(text),{x,y,size,font:bold?fontBold:font,color})}
    const fit=(text,maxW,size=7)=>{text=sane(text);if(font.widthOfTextAtSize(text,size)<=maxW)return text;for(let i=text.length;i>0;i--){const t=text.slice(0,i)+'…';if(font.widthOfTextAtSize(t,size)<=maxW)return t}return '…'}
    const coTitle=co.name
    const coTitleW=fontBold.widthOfTextAtSize(coTitle,14)
    drawText(coTitle,(width-coTitleW)/2,y,14,true);y-=18
    if(co.address) {
        const coAddr=co.address
        const coAddrW=font.widthOfTextAtSize(coAddr,9)
        drawText(coAddr,(width-coAddrW)/2,y,9);y-=12
    }
    if(co.phone||co.email) drawText(`${co.phone||''} ${co.email||''}`.trim(),margin,y,9);y-=12
    if(co.ntn) {drawText(`NTN: ${co.ntn}`,margin,y,9);y-=12}
    y-=8
    const tTitle=type.toUpperCase()
    const tTitleW=fontBold.widthOfTextAtSize(tTitle,14)
    drawText(tTitle,(width-tTitleW)/2,y,14,true,rgb(0.04,0.4,0.5));y-=18
    drawText(`Ref: ${d.number||''}`,(width-tTitleW)/2,y,9);y-=12
    drawText(`Date: ${d.date||''}`,(width-tTitleW)/2,y,9);y-=12
    drawText(`Currency: ${d.currency||'USD'}`,(width-tTitleW)/2,y,9);y-=20
    const drawParty=(label,val,x,y,width)=>{drawText(label,x,y,8,true,rgb(0.03,0.4,0.5));y-=11;val.split('\n').forEach(l=>{drawText(l,x,y,8,true);y-=10});return y}
    let colW=(width-2*margin-20)/3
    let yShip=drawParty('SHIPPER / EXPORTER',
      db.parties.find(x=>x.id===d.shipper)?`${db.parties.find(x=>x.id===d.shipper).name}\n${db.parties.find(x=>x.id===d.shipper).address||''}\n${db.parties.find(x=>x.id===d.shipper).city||''} ${db.parties.find(x=>x.id===d.shipper).country||''}\n${db.parties.find(x=>x.id===d.shipper).phone||''}\n${db.parties.find(x=>x.id===d.shipper).email||''}\n${db.parties.find(x=>x.id===d.shipper).tax?'Tax/NTN: '+db.parties.find(x=>x.id===d.shipper).tax:''}`:d.manualShipper||'—',
      margin,y,colW)
    let yCon=drawParty('CONSIGNEE / BUYER',
      db.parties.find(x=>x.id===d.consignee)?`${db.parties.find(x=>x.id===d.consignee).name}\n${db.parties.find(x=>x.id===d.consignee).address||''}\n${db.parties.find(x=>x.id===d.consignee).city||''} ${db.parties.find(x=>x.id===d.consignee).country||''}\n${db.parties.find(x=>x.id===d.consignee).phone||''}\n${db.parties.find(x=>x.id===d.consignee).email||''}\n${db.parties.find(x=>x.id===d.consignee).tax?'Tax/NTN: '+db.parties.find(x=>x.id===d.consignee).tax:''}`:d.manualConsignee||'—',
      margin+colW+10,y,colW)
    let yNot=drawParty('NOTIFY PARTY',
      db.parties.find(x=>x.id===d.notify)?`${db.parties.find(x=>x.id===d.notify).name}\n${db.parties.find(x=>x.id===d.notify).address||''}\n${db.parties.find(x=>x.id===d.notify).city||''} ${db.parties.find(x=>x.id===d.notify).country||''}\n${db.parties.find(x=>x.id===d.notify).phone||''}\n${db.parties.find(x=>x.id===d.notify).email||''}\n${db.parties.find(x=>x.id===d.notify).tax?'Tax/NTN: '+db.parties.find(x=>x.id===d.notify).tax:''}`:d.manualNotify||'—',
      margin+2*(colW+10),y,colW)
    y=Math.min(yShip,yCon,yNot)-10
    const refData=[['Shipment reference',d.reference],['Vessel / voyage',`${d.vessel||''} ${d.voyage||''}`.trim()],['Shipping line',d.shippingLine],['Port of loading',d.pol],['Port of discharge',d.pod],['Place of delivery',d.delivery],['ETD / ETA',`${d.etd||''} / ${d.eta||''}`.trim()],['BL / booking',d.blNo],['Container / type',`${d.container||''} ${d.containerType||''}`.trim()],['Seal no.',d.seal],['Packages',d.packages],['Gross / net weight KG',`${d.grossWeight||''} / ${d.netWeight||''}`.trim()],['Incoterm',d.incoterm],['Payment terms',d.payment],['Country of origin',d.country]].filter(x=>x[1])
    const cellH=14
    const col1W=120
    const col2W=width-2*margin-col1W
    refData.forEach(([label,val])=>{
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      page.drawRectangle({x:margin,y:y-cellH,width:col1W,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      page.drawRectangle({x:margin+col1W,y:y-cellH,width:col2W,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      drawText(label,margin+3,y-10,8,true)
      drawText(String(val),margin+col1W+3,y-10,8,true)
      y-=cellH
    })
    y-=8
    if((d.lines||[]).length){
      const colWidths=[25,180,60,45,35,60,45,45,60]
      const colStarts=[margin]
      for(let i=1;i<colWidths.length;i++)colStarts.push(colStarts[i-1]+colWidths[i-1])
      const headers=['#','Description','HS code','Qty','Unit','Unit price','Gross KG','Pkgs','Amount']
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      headers.forEach((h,i)=>{page.drawRectangle({x:colStarts[i],y:y-cellH,width:colWidths[i],height:cellH,color:rgb(0.92,0.96,0.96),borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(h,colStarts[i]+2,y-10,7,true)})
      y-=cellH
      d.lines.forEach((l,idx)=>{
        if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
        const vals=[idx+1,fit(l.description,colWidths[1]-4),fit(l.hs,colWidths[2]-4),l.qty,l.unit,N(l.unitPrice).toFixed(2),l.weight,l.packages,(N(l.qty)*N(l.unitPrice)).toFixed(2)]
        vals.forEach((v,i)=>{page.drawRectangle({x:colStarts[i],y:y-cellH,width:colWidths[i],height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(String(v),colStarts[i]+2,y-10,7,true)})
        y-=cellH
      })
      const total=(d.lines||[]).reduce((n,l)=>n+N(l.qty)*N(l.unitPrice),0)
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      page.drawRectangle({x:colStarts[0],y:y-cellH,width:colWidths.slice(0,-1).reduce((a,b)=>a+b,0),height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      page.drawRectangle({x:colStarts[colWidths.length-1],y:y-cellH,width:colWidths[colWidths.length-1],height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      drawText('Total',colStarts[0]+2,y-10,8,true)
      drawText(total.toFixed(2),colStarts[colWidths.length-1]+2,y-10,8,true)
      y-=cellH+12
    }
    if(d.remarks){
      if(y<margin+30){page=pdf.addPage([595.28,841.89]);y=height-margin}
      drawText('Terms & Remarks',margin,y,9,true);y-=12
      const words=sane(d.remarks).split(' ')
      let line=''
      words.forEach(w=>{
        const test=line+w+' '
        if(font.widthOfTextAtSize(test,8)>width-2*margin){drawText(line,margin,y,8);y-=11;line=w+' '}else line=test
      })
      if(line)drawText(line,margin,y,8)
      y-=12
    }
    const pdfBytes=await pdf.save()
    const filename=(d.number||'document').replace(/[^a-zA-Z0-9_-]/g,'_')+'.pdf'
    download(filename,new Blob([pdfBytes],{type:'application/pdf'}),'application/pdf')
    toast('PDF exported')
  }catch(e){
    console.error(e)
    toast('PDF export failed: '+e.message)
  }
}

// ===== Freight Calculator Export =====
async function exportFreightPdf(){
  try{
    if(!globalThis.PDFLib){toast('PDF library not loaded');return}
    const {PDFDocument,StandardFonts,rgb}=globalThis.PDFLib
    const form=$('#freightForm'); if(!form)return
    const f=formData(form)
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica)
    const fontBold=await pdf.embedFont(StandardFonts.HelveticaBold)
    let page=pdf.addPage([595.28,841.89])
    const {width,height}=page.getSize()
    const margin=40
    let y=height-margin
    const sane=s=>String(s??'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201C\u201D]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/[^\x00-\xFF]/g,'')
    const drawText=(text,x,y,size=10,bold=false,color=rgb(0.12,0.19,0.27))=>{page.drawText(sane(text),{x,y,size,font:bold?fontBold:font,color})}
    const co=db.company
    const coTitle=co.name
    const coTitleW=fontBold.widthOfTextAtSize(coTitle,14)
    drawText(coTitle,(width-coTitleW)/2,y,14,true);y-=18
    if(co.address) {
        const coAddr=co.address
        const coAddrW=font.widthOfTextAtSize(coAddr,9)
        drawText(coAddr,(width-coAddrW)/2,y,9);y-=12
    }
    if(co.phone||co.email) drawText(`${co.phone||''} ${co.email||''}`.trim(),margin,y,9);y-=12
    y-=8
    const fTitle='FREIGHT & LANDED COST CALCULATOR'
    const fTitleW=fontBold.widthOfTextAtSize(fTitle,14)
    drawText(fTitle,(width-fTitleW)/2,y,14,true,rgb(0.04,0.4,0.5));y-=24
    const cellH=16
    const col1W=180, col2W=width-2*margin-col1W
    const fields=[
      ['Cost currency',f.costCurrency],
      ['Report currency',f.reportCurrency],
      ['Goods value',money(N(f.goodsValue),f.costCurrency)],
      ['Ocean / air freight',money(N(f.ocean),f.costCurrency)],
      ['Inland transport',money(N(f.inland),f.costCurrency)],
      ['Terminal / local charges',money(N(f.local),f.costCurrency)],
      ['Insurance',money(N(f.insurance),f.costCurrency)],
      ['Other charges',money(N(f.other),f.costCurrency)],
      ['Customs duty %',f.dutyPct+'%'],
      ['Tax % (illustrative)',f.taxPct+'%'],
      ['Total units',N(f.qty).toLocaleString()],
      ['Target margin %',f.margin+'%'],
      ['FX rate (1 cost = report)',N(f.fxRate).toFixed(6)],
      ['Rate source',f.rateSource]
    ]
    fields.forEach(([label,val])=>{
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      page.drawRectangle({x:margin,y:y-cellH,width:col1W,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      page.drawRectangle({x:margin+col1W,y:y-cellH,width:col2W,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      drawText(label,margin+3,y-10,8,true)
      drawText(String(val),margin+col1W+3,y-10,8,true)
      y-=cellH
    })
    y-=10
    const base=N(f.goodsValue),ship=N(f.ocean)+N(f.inland)+N(f.local)+N(f.insurance)+N(f.other),duty=base*N(f.dutyPct)/100,tax=(base+ship+duty)*N(f.taxPct)/100,total=base+ship+duty+tax,rate=f.costCurrency===f.reportCurrency?1:N(f.fxRate),converted=total*rate,unit=N(f.qty)>0?converted/N(f.qty):0,marginPct=N(f.margin),selling=marginPct<100?unit/(1-marginPct/100):0
    const results=[
      ['Goods value',money(base,f.costCurrency)],
      ['Freight & other costs',money(ship,f.costCurrency)],
      ['Estimated duty',money(duty,f.costCurrency)],
      ['Illustrative tax',money(tax,f.costCurrency)],
      ['Total landed cost (cost currency)',money(total,f.costCurrency)],
      ['Converted total',money(converted,f.reportCurrency)],
      ['Landed cost per unit',money(unit,f.reportCurrency)],
      ['Selling price per unit at '+marginPct+'% margin',money(selling,f.reportCurrency)]
    ]
    drawText('RESULTS',margin,y,9,true,rgb(0.04,0.4,0.5));y-=14
    results.forEach(([label,val])=>{
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      page.drawRectangle({x:margin,y:y-cellH,width:col1W,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      page.drawRectangle({x:margin+col1W,y:y-cellH,width:col2W,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      drawText(label,margin+3,y-10,8,true)
      drawText(String(val),margin+col1W+3,y-10,8,true)
      y-=cellH
    })
    y-=16
    drawText('Disclaimer: Pakistan customs duties, sales tax and additional levies depend on HS/PCT classification, valuation, exemptions and current rules. This is an estimator, not a declaration or official tax assessment.',margin,y,7,false,rgb(0.6,0.6,0.6))
    const pdfBytes=await pdf.save()
    download('freight-calculation-'+today()+'.pdf',new Blob([pdfBytes],{type:'application/pdf'}),'application/pdf')
    toast('PDF exported')
  }catch(e){
    console.error(e)
    toast('PDF export failed: '+e.message)
  }
}

async function exportFreightExcel(){
  try{
    if(!globalThis.JSZip){toast('JSZip library not loaded');return}
    const form=$('#freightForm'); if(!form)return
    const f=formData(form)
    const co=db.company
    const rows=[]
    const styles=[]
    let r=0
    rows[r]=[co.name]; styles[r]=[{style:STYLE.TITLE}]; r++
    rows[r]=[co.address||'']; styles[r]=[{style:STYLE.DEFAULT}]; r++
    rows[r]=[`${co.phone||''} ${co.email||''}`.trim()]; styles[r]=[{style:STYLE.DEFAULT}]; r++
    if(co.ntn){rows[r]=[`NTN: ${co.ntn}`]; styles[r]=[{style:STYLE.DEFAULT}]; r++}
    rows[r]=[]; styles[r]=[]; r++
    rows[r]=['FREIGHT & LANDED COST CALCULATOR']; styles[r]=[{style:STYLE.TITLE}]; r++
    rows[r]=[]; styles[r]=[]; r++
    const fields=[
      ['Cost currency',f.costCurrency],['Report currency',f.reportCurrency],
      ['Goods value',N(f.goodsValue)],['Ocean / air freight',N(f.ocean)],
      ['Inland transport',N(f.inland)],['Terminal / local charges',N(f.local)],
      ['Insurance',N(f.insurance)],['Other charges',N(f.other)],
      ['Customs duty %',N(f.dutyPct)],['Tax % (illustrative)',N(f.taxPct)],
      ['Total units',N(f.qty)],['Target margin %',N(f.margin)],
      ['FX rate (1 cost = report)',N(f.fxRate)],['Rate source',f.rateSource]
    ]
    fields.forEach(([label,val])=>{rows[r]=[label,val]; styles[r]=[{style:STYLE.SECTION},{style:typeof val==='number'?STYLE.NUMBER:STYLE.DEFAULT}]; r++;})
    rows[r]=[]; styles[r]=[]; r++
    const base=N(f.goodsValue),ship=N(f.ocean)+N(f.inland)+N(f.local)+N(f.insurance)+N(f.other),duty=base*N(f.dutyPct)/100,tax=(base+ship+duty)*N(f.taxPct)/100,total=base+ship+duty+tax,rate=f.costCurrency===f.reportCurrency?1:N(f.fxRate),converted=total*rate,unit=N(f.qty)>0?converted/N(f.qty):0,marginPct=N(f.margin),selling=marginPct<100?unit/(1-marginPct/100):0
    const results=[
      ['Goods value',base,f.costCurrency],['Freight & other costs',ship,f.costCurrency],
      ['Estimated duty',duty,f.costCurrency],['Illustrative tax',tax,f.costCurrency],
      ['Total landed cost (cost currency)',total,f.costCurrency],['Converted total',converted,f.reportCurrency],
      ['Landed cost per unit',unit,f.reportCurrency],['Selling price per unit at '+marginPct+'% margin',selling,f.reportCurrency]
    ]
    rows[r]=['RESULTS','','']; styles[r]=[{style:STYLE.SECTION},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT}]; r++
    rows[r]=['Item','Value','Currency']; styles[r]=[{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER}]; r++
    results.forEach(([item,val,curr])=>{rows[r]=[item,val,curr]; styles[r]=[{style:STYLE.DEFAULT},{style:STYLE.NUMBER},{style:STYLE.DEFAULT}]; r++;})
    const buf=await buildStyledXLSX([{name:'Freight Calc',rows,styles,colWidths:[40,25,15]}])
    download('freight-calculation-'+today()+'.xlsx',new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    toast('Excel exported')
  }catch(e){
    console.error(e)
    toast('Excel export failed: '+e.message)
  }
}

// ===== Currency Converter Export =====
async function exportFxPdf(){
  try{
    if(!globalThis.PDFLib){toast('PDF library not loaded');return}
    const {PDFDocument,StandardFonts,rgb}=globalThis.PDFLib
    const from=$('#f_fromCur')?.value||'USD',to=$('#f_toCur')?.value||'PKR',amount=N($('#f_fxAmount')?.value)
    const r=fxNow?.base===from&&fxNow?.quote===to?fxNow:db.rates[from+'-'+to]
    if(!r){toast('No rate available for this pair');return}
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica)
    const fontBold=await pdf.embedFont(StandardFonts.HelveticaBold)
    let page=pdf.addPage([595.28,841.89])
    const {width,height}=page.getSize()
    const margin=40
    let y=height-margin
    const sane=s=>String(s??'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201C\u201D]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/[^\x00-\xFF]/g,'')
    const drawText=(text,x,y,size=10,bold=false,color=rgb(0.12,0.19,0.27))=>{page.drawText(sane(text),{x,y,size,font:bold?fontBold:font,color})}
    const co=db.company
    const coTitle=co.name
    const coTitleW=fontBold.widthOfTextAtSize(coTitle,14)
    drawText(coTitle,(width-coTitleW)/2,y,14,true);y-=18
    if(co.address) {
        const coAddr=co.address
        const coAddrW=font.widthOfTextAtSize(coAddr,9)
        drawText(coAddr,(width-coAddrW)/2,y,9);y-=12
    }
    y-=8
    const ccTitle='CURRENCY CONVERSION'
    const ccTitleW=fontBold.widthOfTextAtSize(ccTitle,14)
    drawText(ccTitle,(width-ccTitleW)/2,y,14,true,rgb(0.04,0.4,0.5));y-=24
    const cellH=16
    const col1W=180, col2W=width-2*margin-col1W
    const fields=[
      ['From currency',from],
      ['To currency',to],
      ['Amount',amount.toLocaleString()],
      ['Exchange rate',r.rate.toFixed(6)],
      ['Rate date',r.date],
      ['Rate source',r.source+(r.offline?' · Offline fallback':'')],
      ['Converted amount',money(amount*r.rate,to)]
    ]
    fields.forEach(([label,val])=>{
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      page.drawRectangle({x:margin,y:y-cellH,width:col1W,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      page.drawRectangle({x:margin+col1W,y:y-cellH,width:col2W,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      drawText(label,margin+3,y-10,8,true)
      drawText(String(val),margin+col1W+3,y-10,8,true)
      y-=cellH
    })
    y-=16
    drawText('Disclaimer: Reference rates may not change throughout the trading day. Banks and customs may quote different values. Not a bank executable quote.',margin,y,7,false,rgb(0.6,0.6,0.6))
    const pdfBytes=await pdf.save()
    download('fx-conversion-'+from+'-'+to+'-'+today()+'.pdf',new Blob([pdfBytes],{type:'application/pdf'}),'application/pdf')
    toast('PDF exported')
  }catch(e){
    console.error(e)
    toast('PDF export failed: '+e.message)
  }
}

async function exportFxExcel(){
  try{
    if(!globalThis.JSZip){toast('JSZip library not loaded');return}
    const from=$('#f_fromCur')?.value||'USD',to=$('#f_toCur')?.value||'PKR',amount=N($('#f_fxAmount')?.value)
    const r=fxNow?.base===from&&fxNow?.quote===to?fxNow:db.rates[from+'-'+to]
    if(!r){toast('No rate available for this pair');return}
    const co=db.company
    const rows=[]
    const styles=[]
    let i=0
    rows[i]=[co.name]; styles[i]=[{style:STYLE.TITLE}]; i++
    rows[i]=[co.address||'']; styles[i]=[{style:STYLE.DEFAULT}]; i++
    rows[i]=[]; styles[i]=[]; i++
    rows[i]=['CURRENCY CONVERSION']; styles[i]=[{style:STYLE.TITLE}]; i++
    rows[i]=[]; styles[i]=[]; i++
    const fields=[
      ['From currency',from],['To currency',to],
      ['Amount',amount],['Exchange rate',r.rate],
      ['Rate date',r.date],['Rate source',r.source+(r.offline?' · Offline fallback':'')],
      ['Converted amount',amount*r.rate,to]
    ]
    fields.forEach((rowData)=>{rows[i]=rowData; styles[i]=rowData.map((v,j)=>({style:j===1&&typeof v==='number'?STYLE.NUMBER:STYLE.DEFAULT})); i++;})
    const buf=await buildStyledXLSX([{name:'FX Conversion',rows,styles,colWidths:[40,25,10]}])
    download('fx-conversion-'+from+'-'+to+'-'+today()+'.xlsx',new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    toast('Excel exported')
  }catch(e){
    console.error(e)
    toast('Excel export failed: '+e.message)
  }
}

// ===== Product Library Export =====
async function exportProductsPdf(){
  try{
    if(!globalThis.PDFLib){toast('PDF library not loaded');return}
    const {PDFDocument,StandardFonts,rgb}=globalThis.PDFLib
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica)
    const fontBold=await pdf.embedFont(StandardFonts.HelveticaBold)
    let page=pdf.addPage([595.28,841.89])
    const {width,height}=page.getSize()
    const margin=40
    let y=height-margin
    const sane=s=>String(s??'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201C\u201D]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/[^\x00-\xFF]/g,'')
    const drawText=(text,x,y,size=10,bold=false,color=rgb(0.12,0.19,0.27))=>{page.drawText(sane(text),{x,y,size,font:bold?fontBold:font,color})}
    const co=db.company
    const coTitle=co.name
    const coTitleW=fontBold.widthOfTextAtSize(coTitle,14)
    drawText(coTitle,(width-coTitleW)/2,y,14,true);y-=18
    if(co.address) {
        const coAddr=co.address
        const coAddrW=font.widthOfTextAtSize(coAddr,9)
        drawText(coAddr,(width-coAddrW)/2,y,9);y-=12
    }
    y-=8
    const plTitle='PRODUCT LIBRARY'
    const plTitleW=fontBold.widthOfTextAtSize(plTitle,14)
    drawText(plTitle,(width-plTitleW)/2,y,14,true,rgb(0.04,0.4,0.5));y-=24
    const cellH=14
    const colWidths=[60,180,60,40,60,80]
    const colStarts=[margin]
    for(let i=1;i<colWidths.length;i++)colStarts.push(colStarts[i-1]+colWidths[i-1])
    const headers=['#','Description','HS/PCT','Unit','Price','Currency']
    if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
    headers.forEach((h,i)=>{page.drawRectangle({x:colStarts[i],y:y-cellH,width:colWidths[i],height:cellH,color:rgb(0.92,0.96,0.96),borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(h,colStarts[i]+2,y-10,7,true)})
    y-=cellH
    db.products.forEach((p,idx)=>{
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      const vals=[idx+1,sane(p.description.slice(0,80)),sane(p.hs||''),p.unit||'PCS',N(p.price).toFixed(2),p.currency||'USD']
      vals.forEach((v,i)=>{page.drawRectangle({x:colStarts[i],y:y-cellH,width:colWidths[i],height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(String(v),colStarts[i]+2,y-10,7,true)})
      y-=cellH
    })
    const pdfBytes=await pdf.save()
    download('product-library-'+today()+'.pdf',new Blob([pdfBytes],{type:'application/pdf'}),'application/pdf')
    toast('PDF exported')
  }catch(e){
    console.error(e)
    toast('PDF export failed: '+e.message)
  }
}

async function exportProductsExcel(){
  try{
    if(!globalThis.JSZip){toast('JSZip library not loaded');return}
    const co=db.company
    const rows=[]
    const styles=[]
    let i=0
    rows[i]=[co.name]; styles[i]=[{style:STYLE.TITLE}]; i++
    rows[i]=[co.address||'']; styles[i]=[{style:STYLE.DEFAULT}]; i++
    rows[i]=[]; styles[i]=[]; i++
    rows[i]=['PRODUCT LIBRARY']; styles[i]=[{style:STYLE.TITLE}]; i++
    rows[i]=['#','Description','HS/PCT','Unit','Price','Currency','Notes']; styles[i]=[{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER}]; i++
    db.products.forEach((p,idx)=>{
      rows[i]=[idx+1,p.description,p.hs||'',p.unit||'PCS',N(p.price),p.currency||'USD',p.notes||'']
      styles[i]=[{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.NUMBER},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT}]
      i++
    })
    const buf=await buildStyledXLSX([{name:'Products',rows,styles,colWidths:[6,50,15,10,15,10,30]}])
    download('product-library-'+today()+'.xlsx',new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    toast('Excel exported')
  }catch(e){
    console.error(e)
    toast('Excel export failed: '+e.message)
  }
}

// ===== Party Directory Export =====
async function exportPartiesPdf(){
  try{
    if(!globalThis.PDFLib){toast('PDF library not loaded');return}
    const {PDFDocument,StandardFonts,rgb}=globalThis.PDFLib
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica)
    const fontBold=await pdf.embedFont(StandardFonts.HelveticaBold)
    let page=pdf.addPage([595.28,841.89])
    const {width,height}=page.getSize()
    const margin=40
    let y=height-margin
    const sane=s=>String(s??'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201C\u201D]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/[^\x00-\xFF]/g,'')
    const drawText=(text,x,y,size=10,bold=false,color=rgb(0.12,0.19,0.27))=>{page.drawText(sane(text),{x,y,size,font:bold?fontBold:font,color})}
    const co=db.company
    const coTitle=co.name
    const coTitleW=fontBold.widthOfTextAtSize(coTitle,14)
    drawText(coTitle,(width-coTitleW)/2,y,14,true);y-=18
    if(co.address) {
        const coAddr=co.address
        const coAddrW=font.widthOfTextAtSize(coAddr,9)
        drawText(coAddr,(width-coAddrW)/2,y,9);y-=12
    }
    y-=8
    const ptyTitle='PARTY DIRECTORY'
    const ptyTitleW=fontBold.widthOfTextAtSize(ptyTitle,14)
    drawText(ptyTitle,(width-ptyTitleW)/2,y,14,true,rgb(0.04,0.4,0.5));y-=24
    const cellH=14
    const colWidths=[60,180,60,90,80,80]
    const colStarts=[margin]
    for(let i=1;i<colWidths.length;i++)colStarts.push(colStarts[i-1]+colWidths[i-1])
    const headers=['#','Company','Country','Contact','Email','Phone']
    if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
    headers.forEach((h,i)=>{page.drawRectangle({x:colStarts[i],y:y-cellH,width:colWidths[i],height:cellH,color:rgb(0.92,0.96,0.96),borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(h,colStarts[i]+2,y-10,7,true)})
    y-=cellH
    db.parties.forEach((p,idx)=>{
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      const vals=[idx+1,sane(p.name.slice(0,80)),sane(p.country||''),sane(p.contact||''),sane(p.email||''),sane(p.phone||'')]
      vals.forEach((v,i)=>{page.drawRectangle({x:colStarts[i],y:y-cellH,width:colWidths[i],height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(String(v),colStarts[i]+2,y-10,7,true)})
      y-=cellH
    })
    const pdfBytes=await pdf.save()
    download('party-directory-'+today()+'.pdf',new Blob([pdfBytes],{type:'application/pdf'}),'application/pdf')
    toast('PDF exported')
  }catch(e){
    console.error(e)
    toast('PDF export failed: '+e.message)
  }
}

async function exportPartiesExcel(){
  try{
    if(!globalThis.JSZip){toast('JSZip library not loaded');return}
    const co=db.company
    const rows=[]
    const styles=[]
    let i=0
    rows[i]=[co.name]; styles[i]=[{style:STYLE.TITLE}]; i++
    rows[i]=[co.address||'']; styles[i]=[{style:STYLE.DEFAULT}]; i++
    rows[i]=[]; styles[i]=[]; i++
    rows[i]=['PARTY DIRECTORY']; styles[i]=[{style:STYLE.TITLE}]; i++
    rows[i]=['#','Company','Role','Address','City','Country','Contact','Phone','Email','Tax/NTN','Notes']; styles[i]=[{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER}]; i++
    db.parties.forEach((p,idx)=>{
      rows[i]=[idx+1,p.name,p.role||'Any',p.address||'',p.city||'',p.country||'',p.contact||'',p.phone||'',p.email||'',p.tax||'',p.notes||'']
      styles[i]=[{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT}]
      i++
    })
    const buf=await buildStyledXLSX([{name:'Parties',rows,styles,colWidths:[6,35,15,35,15,15,20,18,25,18,30]}])
    download('party-directory-'+today()+'.xlsx',new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    toast('Excel exported')
  }catch(e){
    console.error(e)
    toast('Excel export failed: '+e.message)
  }
}

// ===== Shipments Export =====
async function exportShipmentsPdf(){
  try{
    if(!globalThis.PDFLib){toast('PDF library not loaded');return}
    const {PDFDocument,StandardFonts,rgb}=globalThis.PDFLib
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica)
    const fontBold=await pdf.embedFont(StandardFonts.HelveticaBold)
    let page=pdf.addPage([595.28,841.89])
    const {width,height}=page.getSize()
    const margin=40
    let y=height-margin
    const sane=s=>String(s??'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201C\u201D]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/[^\x00-\xFF]/g,'')
    const drawText=(text,x,y,size=10,bold=false,color=rgb(0.12,0.19,0.27))=>{page.drawText(sane(text),{x,y,size,font:bold?fontBold:font,color})}
    const co=db.company
    const coTitle=co.name
    const coTitleW=fontBold.widthOfTextAtSize(coTitle,14)
    drawText(coTitle,(width-coTitleW)/2,y,14,true);y-=18
    if(co.address) {
        const coAddr=co.address
        const coAddrW=font.widthOfTextAtSize(coAddr,9)
        drawText(coAddr,(width-coAddrW)/2,y,9);y-=12
    }
    y-=8
    const shTitle='SHIPMENT REGISTER'
    const shTitleW=fontBold.widthOfTextAtSize(shTitle,14)
    drawText(shTitle,(width-shTitleW)/2,y,14,true,rgb(0.04,0.4,0.5));y-=24
    const cellH=14
    const colWidths=[60,100,120,80,70,80]
    const colStarts=[margin]
    for(let i=1;i<colWidths.length;i++)colStarts.push(colStarts[i-1]+colWidths[i-1])
    const headers=['#','Reference','Vessel / Voyage','POL → POD','ETD / ETA','Status']
    if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
    headers.forEach((h,i)=>{page.drawRectangle({x:colStarts[i],y:y-cellH,width:colWidths[i],height:cellH,color:rgb(0.92,0.96,0.96),borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(h,colStarts[i]+2,y-10,7,true)})
    y-=cellH
    db.shipments.slice().reverse().forEach((s,idx)=>{
      if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      const vals=[idx+1,sane(s.ref||''),sane((s.vessel||'')+' / '+(s.voyage||'')),sane((s.pol||'')+' → '+(s.pod||'')),sane((s.etd||'')+' / '+(s.eta||'')),sane(s.status||'Planning')]
      vals.forEach((v,i)=>{page.drawRectangle({x:colStarts[i],y:y-cellH,width:colWidths[i],height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(String(v),colStarts[i]+2,y-10,7,true)})
      y-=cellH
    })
    const pdfBytes=await pdf.save()
    download('shipment-register-'+today()+'.pdf',new Blob([pdfBytes],{type:'application/pdf'}),'application/pdf')
    toast('PDF exported')
  }catch(e){
    console.error(e)
    toast('PDF export failed: '+e.message)
  }
}

async function exportShipmentsExcel(){
  try{
    if(!globalThis.JSZip){toast('JSZip library not loaded');return}
    const co=db.company
    const rows=[]
    const styles=[]
    let i=0
    rows[i]=[co.name]; styles[i]=[{style:STYLE.TITLE}]; i++
    rows[i]=[co.address||'']; styles[i]=[{style:STYLE.DEFAULT}]; i++
    rows[i]=[]; styles[i]=[]; i++
    rows[i]=['SHIPMENT REGISTER']; styles[i]=[{style:STYLE.TITLE}]; i++
    rows[i]=['#','Reference','Vessel','Voyage','POL','POD','ETD','ETA','Status','Container','Shipper','Consignee','Notify','Container Type','Gross KG','Net KG','Packages','Goods','Notes'];
    styles[i]=[{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER},{style:STYLE.HEADER}]; i++
    db.shipments.slice().reverse().forEach((s,idx)=>{
      const shipper=db.parties.find(x=>x.id===s.shipper)?.name||''
      const consignee=db.parties.find(x=>x.id===s.consignee)?.name||''
      const notify=db.parties.find(x=>x.id===s.notify)?.name||''
      rows[i]=[idx+1,s.ref||'',s.vessel||'',s.voyage||'',s.pol||'',s.pod||'',s.etd||'',s.eta||'',s.status||'Planning',s.container||'',shipper,consignee,notify,s.containerType||'',N(s.grossWeight),N(s.netWeight),N(s.packages),s.goods||'',s.notes||'']
      styles[i]=[{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT},{style:STYLE.NUMBER},{style:STYLE.NUMBER},{style:STYLE.NUMBER},{style:STYLE.DEFAULT},{style:STYLE.DEFAULT}]
      i++
    })
    const buf=await buildStyledXLSX([{name:'Shipments',rows,styles,colWidths:[6,18,20,15,15,15,12,12,12,18,25,25,25,15,12,12,10,30,30]}])
    download('shipment-register-'+today()+'.xlsx',new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    toast('Excel exported')
  }catch(e){
    console.error(e)
    toast('Excel export failed: '+e.message)
  }
}

function freight(){return `${title('Freight & landed cost calculator','Calculate the full shipment cost and estimated selling margin.',button('Open exchange rates','goFx','outline'))}<div class="two-col"><div class="card"><h3>Shipment cost inputs</h3><p class="soft">Enter amounts in the chosen cost currency. Convert the final total using the published FX rate or your custom rate.</p><form id="freightForm"><div class="form-grid">${currencySel('costCurrency','USD','Cost currency')}${currencySel('reportCurrency','PKR','Report in')}${field('Goods value','goodsValue',10000,'number','min="0" step="0.01"')}${field('Ocean / air freight','ocean',1200,'number','min="0" step="0.01"')}${field('Inland transport','inland',250,'number','min="0" step="0.01"')}${field('Terminal / local charges','local',300,'number','min="0" step="0.01"')}${field('Insurance','insurance',75,'number','min="0" step="0.01"')}${field('Other charges','other',0,'number','min="0" step="0.01"')}${field('Customs duty %','dutyPct',5,'number','min="0" step="0.01"')}${field('Tax % (illustrative)','taxPct',18,'number','min="0" step="0.01"')}${field('Total number of units','qty',100,'number','min="0" step="1"')}${field('Target gross margin %','margin',20,'number','min="0" max="99.99" step="0.01"')}${field('Exchange rate (1 cost = report)','fxRate',1,'number','min="0.0000001" step="any"')}${sel('Rate source','rateSource',[['auto','Latest available reference rate'],['manual','Manual / bank rate']],'auto')}</div><div class="form-actions">${button('Fetch latest rate','getFreightRate','ghost')}${button('Save calculation','saveCalc','outline')}${button('Export PDF','exportFreightPdf','outline')}${button('Export Excel','exportFreightExcel','outline')}</div><div class="field-help" id="freightRateInfo">Rates are reference data, not bank executable quotes. Tax calculations are illustrative and not customs advice.</div></form></div><div class="stack"><div class="card" id="freightResult"><h3>Cost breakdown</h3><div class="muted">Enter amounts to calculate.</div></div><div class="hint warning">Pakistan customs duties, sales tax and additional levies depend on HS/PCT classification, valuation, exemptions and current rules. This is an estimator, not a declaration or official tax assessment.</div></div></div>`}
function calculateFreight(){let form=$('#freightForm');if(!form)return;let f=formData(form),base=N(f.goodsValue),ship=N(f.ocean)+N(f.inland)+N(f.local)+N(f.insurance)+N(f.other),duty=base*N(f.dutyPct)/100,tax=(base+ship+duty)*N(f.taxPct)/100,total=base+ship+duty+tax,rate=f.costCurrency===f.reportCurrency?1:N(f.fxRate),converted=total*rate,unit=N(f.qty)>0?converted/N(f.qty):0,margin=N(f.margin),selling=margin<100?unit/(1-margin/100):0;$('#freightResult').innerHTML=`<h3>Estimated landed cost</h3><div class="rates-number">${money(converted,f.reportCurrency)}</div><div class="split-note">Estimated conversion at ${rate.toFixed(6)} ${f.reportCurrency} per ${f.costCurrency}</div><hr class="sep"><div class="totalrow"><span>Goods value</span><b>${money(base,f.costCurrency)}</b></div><div class="totalrow"><span>Freight & other costs</span><b>${money(ship,f.costCurrency)}</b></div><div class="totalrow"><span>Estimated duty</span><b>${money(duty,f.costCurrency)}</b></div><div class="totalrow"><span>Illustrative tax</span><b>${money(tax,f.costCurrency)}</b></div><hr class="sep"><div class="totalrow"><span>Landed cost per unit</span><b>${money(unit,f.reportCurrency)}</b></div><div class="totalrow"><span>Selling price per unit at ${margin}% gross margin</span><b>${money(selling,f.reportCurrency)}</b></div><p class="soft">Gross margin = (selling price − cost) ÷ selling price.</p>`}
function currency(){return `${title('Exchange rates','Latest published reference rates from the Frankfurter API.',button('Refresh rate','getRate'))}<div class="two-col"><section class="card"><h3>Currency converter</h3><p class="soft">Select a currency pair. An online lookup is attempted automatically, or you can use a saved/manual rate.</p><div class="form-grid">${currencySel('fromCur','USD','From')}${currencySel('toCur','PKR','To')}${field('Amount','fxAmount',1000,'number','min="0" step="0.01"')}${field('Manual rate override (optional)','manualRate','','number','step="any" min="0"')}</div><div class="form-actions">${button('Refresh online rate','getRate')}${button('Use entered rate','manualFx','outline')}${button('Export PDF','exportFxPdf','outline')}${button('Export Excel','exportFxExcel','outline')}</div></section><div class="stack"><div class="card"><div class="callout-label">Conversion result</div><div class="rates-number" id="fxValue">—</div><div class="muted" id="fxMeta">Choose a currency pair to begin.</div><hr class="sep"><div class="soft" id="fxSource">Reference rates may not change throughout the trading day. Banks and customs may quote different values.</div></div><div class="hint">Offline: the latest successfully saved rate is used when available. The rate date and source are always shown. Refresh may be unavailable during weekends or holidays.</div></div></div>`}
async function getRate(base,quote){if(base===quote)return {base,quote,rate:1,date:today(),source:'Same currency'};let key=base+'-'+quote;try{let ctrl=new AbortController, timer=setTimeout(()=>ctrl.abort(),9000);let res;try{res=await fetch(`https://api.frankfurter.dev/v2/rate/${encodeURIComponent(base)}/${encodeURIComponent(quote)}`,{signal:ctrl.signal,cache:'no-store'})}finally{clearTimeout(timer)}if(!res.ok)throw Error(`No reference rate for ${base}/${quote} (HTTP ${res.status})`);let data=await res.json();if(!(N(data.rate)>0))throw Error('Rate unavailable');let r={base,quote,rate:N(data.rate),date:data.date||today(),source:'Frankfurter reference rate'};db.rates[key]=r;persist();return r}catch(err){let cached=db.rates[key];if(cached)return {...cached,source:'Saved offline rate · '+cached.source,offline:true};throw err}}
let fxNow=null;
async function doFx(useManual=false){let from=$('#f_fromCur')?.value||'USD',to=$('#f_toCur')?.value||'PKR',amount=N($('#f_fxAmount')?.value),manual=N($('#f_manualRate')?.value);$('#fxMeta').textContent='Checking latest available rate…';try{let r;if(useManual){if(!(manual>0))return toast('Enter a positive manual exchange rate.');r={base:from,quote:to,rate:manual,date:today(),source:'Manual user entry'};db.rates[from+'-'+to]=r;persist()}else r=await getRate(from,to);fxNow=r;updateFxUI()}catch(e){$('#fxValue').textContent='Rate unavailable';$('#fxMeta').textContent=e.message+' · Enter a manual rate if needed.'}}
function updateFxUI(){if(!$('#fxValue'))return;let from=$('#f_fromCur').value,to=$('#f_toCur').value,amount=N($('#f_fxAmount').value);let r=fxNow?.base===from&&fxNow?.quote===to?fxNow:db.rates[from+'-'+to];$('#fxValue').textContent=r?money(amount*r.rate,to):'—';$('#fxMeta').textContent=r?`1 ${from} = ${r.rate.toFixed(6)} ${to} · Rate date: ${r.date}`:'No saved rate for this pair';$('#fxSource').textContent=r?`Source: ${r.source}${r.offline?' · Offline fallback':''}. Not a bank quote.`:'Connect to the internet and refresh, or enter your own rate.'}
function settings(){let c=db.company;return `${title('Company settings & backup','Customize document headers and keep a safe copy of your work.')}
<div class="two-col"><div class="card"><h3>Your company</h3><p class="soft">These details appear on printed and exported documents.</p><form id="companyForm"><div class="form-grid">${field('Company name','name',c.name,'text','required')}${field('Default currency','currency',c.currency)}${area('Company address','address',c.address,'span2')}${field('Email','email',c.email,'email')}${field('Phone','phone',c.phone)}${field('NTN','ntn',c.ntn)}${field('STRN','strn',c.strn)}</div><div class="form-actions">${button('Save company details','saveCompany')}</div></form></div><div class="stack"><div class="card"><h3>Backup your data</h3><p class="soft">Download your complete records as one JSON backup file. Import it later on any device signed in to your account to restore your records.</p><div class="form-actions">${button('Download backup JSON','exportBackup')}${button('Export parties CSV','exportParties','outline')}</div><hr class="sep"><div class="upload-field"><label for="importFile"><b>Restore from a backup</b></label><p class="soft">Restoring replaces the current local data. Export a backup first.</p><input id="importFile" type="file" accept=".json,application/json"></div></div><div class="hint warning"><b>Your data is private:</b> your workspace is linked to your CargoFlow account and protected by database access rules. Only you and authorised administrators (for payment verification and support) can access it. Avoid entering confidential documents on shared computers.</div><div class="card"><h3>Clear workspace data</h3><p class="soft">Permanently removes the records saved to your CargoFlow account.</p>${button('Clear all records','resetAll','danger')}</div></div></div>`}
function csvExport(){let cols=['name','role','address','city','country','contact','phone','email','tax','notes'];let rows=[cols.join(','),...db.parties.map(p=>cols.map(c=>'"'+String(p[c]||'').replaceAll('"','""')+'"').join(','))];download('cargoflow-parties.csv','\ufeff'+rows.join('\r\n'),'text/csv;charset=utf-8')}
function saveRecord(kind,form,pid){let val=formData(form);let old=db[kind].find(x=>x.id===pid);let rec={...old,...val,id:pid||id(),updated:new Date().toISOString()};if(old){db[kind][db[kind].findIndex(x=>x.id===pid)]=rec}else db[kind].push(rec);persist();toast('Saved successfully');return rec}
function getDocInput(){let form=$('#docForm');return {...formData(form),lines:$('#lineRows')?readLines():[]}}
function saveDoc(mode){let f=$('#docForm');if(!f?.reportValidity())return;let data=getDocInput();let exists=db.documents.find(x=>x.id===editId),rec={...exists,...data,id:exists?.id||id(),updated:new Date().toISOString()};if(exists)db.documents[db.documents.findIndex(x=>x.id===editId)]=rec;else{db.documents.push(rec);db.counter++}persist();toast('Document saved');editId=rec.id;if(mode==='pdf')exportPDF(rec);else if(mode==='excel')exportExcel(rec);else if(mode)printDocument(rec);else{page='preview';render()}}
function initDoc(type='commercial',shipId=''){docType=type;editId=null;sourceShipment=shipId;lines=[{description:'',hs:'',qty:1,unit:'PCS',unitPrice:0,weight:0,packages:0}];if(shipId){let s=db.shipments.find(x=>x.id===shipId);if(s?.goods)lines[0].description=s.goods}page='docForm';render()}
function editDocument(idv){let d=db.documents.find(x=>x.id===idv);if(!d)return;editId=d.id;docType=d.type;sourceShipment=d.shipment||'';lines=(d.lines||[]).map(l=>({...l}));page='docForm';render()}
function modalConfirm(message){return window.confirm(message)}
const act={newShipment(){editId=null;page='shipmentForm';render()},goShipments(){switchPage('shipments')},editShipment(btn){editId=btn.dataset.id;page='shipmentForm';render()},deleteShipment(btn){if(!modalConfirm('Delete this shipment? Existing documents will remain.'))return;db.shipments=db.shipments.filter(s=>s.id!==btn.dataset.id);persist();render()},shipToDoc(btn){initDoc('commercial',btn.dataset.id)},saveShipment(){if(!$('#shipmentForm').reportValidity())return;saveRecord('shipments',$('#shipmentForm'),editId);switchPage('shipments')},newParty(){editId=null;page='partyForm';render()},editParty(btn){editId=btn.dataset.id;page='partyForm';render()},deleteParty(btn){if(!modalConfirm('Delete this party? Existing documents may no longer show its saved details.'))return;db.parties=db.parties.filter(p=>p.id!==btn.dataset.id);persist();render()},saveParty(){if(!$('#partyForm').reportValidity())return;saveRecord('parties',$('#partyForm'),editId);switchPage('parties')},goParties(){switchPage('parties')},newProduct(){editId=null;page='productForm';render()},editProduct(btn){editId=btn.dataset.id;page='productForm';render()},deleteProduct(btn){if(!modalConfirm('Delete this product?'))return;db.products=db.products.filter(p=>p.id!==btn.dataset.id);persist();render()},saveProduct(){if(!$('#productForm').reportValidity())return;saveRecord('products',$('#productForm'),editId);switchPage('products')},goProducts(){switchPage('products')},newDoc(btn){initDoc(btn?.dataset.type||'commercial')},editDoc(btn){editDocument(btn.dataset.id)},goDocs(){switchPage('documents')},deleteDoc(btn){if(!modalConfirm('Permanently delete this document?'))return;db.documents=db.documents.filter(d=>d.id!==btn.dataset.id);persist();render()},duplicateDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(!d)return;let cp={...structuredClone(d),id:id(),number:d.number+'-COPY',date:today(),updated:new Date().toISOString()};db.documents.push(cp);persist();toast('Document copy created');render()},saveDoc(){saveDoc(false)},savePrintDoc(){saveDoc(true)},savePdfDoc(){saveDoc('pdf')},saveExcelDoc(){saveDoc('excel')},printDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(d)printDocument(d)},pdfDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(d)exportPDF(d)},excelDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(d)exportExcel(d)},wordDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(d)wordDocument(d)},addLine(){lines=readLines();lines.push({description:'',hs:'',qty:1,unit:'PCS',unitPrice:0,weight:0,packages:0});$('#lineRows').innerHTML=lines.map(lineRow).join('');recalcLines()},removeLine(btn){lines=readLines();if(lines.length===1)return toast('At least one line is required.');lines.splice(N(btn.dataset.idx),1);$('#lineRows').innerHTML=lines.map(lineRow).join('');recalcLines()},module(btn){let t=btn.dataset.target;if(DOCS[t])initDoc(t);else switchPage(t)},scrollModules(){document.getElementById('moduleAnchor')?.scrollIntoView({behavior:'smooth'})},getRate(){doFx(false)},manualFx(){doFx(true)},goFx(){switchPage('currency')},async getFreightRate(){let form=$('#freightForm'),f=formData(form);let info=$('#freightRateInfo');info.textContent='Fetching latest published exchange rate…';try{let r=await getRate(f.costCurrency,f.reportCurrency);form.elements.fxRate.value=r.rate;form.elements.rateSource.value='auto';info.textContent=`${r.source}: 1 ${r.base} = ${r.rate.toFixed(6)} ${r.quote} · Date ${r.date}`;calculateFreight()}catch(e){info.textContent='Online rate unavailable: '+e.message+'. Enter a manual rate.';toast('Unable to fetch this currency pair')}},saveCalc(){let f=formData($('#freightForm'));if(N(f.fxRate)<=0)return toast('Enter a positive FX rate.');download('freight-calculation-'+today()+'.json',JSON.stringify({...f,created:today()},null,2),'application/json');toast('Calculation downloaded')},saveCompany(){if(!$('#companyForm').reportValidity())return;db.company=formData($('#companyForm'));persist();toast('Company information saved')},exportBackup(){download('cargoflow-backup-'+today()+'.json',JSON.stringify({...db,backupVersion:1,exportedAt:new Date().toISOString()},null,2),'application/json');toast('Backup downloaded')},exportParties(){csvExport()},exportFreightPdf(){exportFreightPdf()},exportFreightExcel(){exportFreightExcel()},exportFxPdf(){exportFxPdf()},exportFxExcel(){exportFxExcel()},exportProductsPdf(){exportProductsPdf()},exportProductsExcel(){exportProductsExcel()},exportPartiesPdf(){exportPartiesPdf()},exportPartiesExcel(){exportPartiesExcel()},exportShipmentsPdf(){exportShipmentsPdf()},exportShipmentsExcel(){exportShipmentsExcel()},resetAll(){if(!modalConfirm('All saved information in your CargoFlow account will be deleted. Continue?'))return;if(!modalConfirm('Are you sure? This cannot be undone without a backup.'))return;localStorage.removeItem(KEY);db=structuredClone(starter);switchPage('dashboard');toast('Local workspace cleared')}};
function updateNet(){let el=$('#netStatus'),online=navigator.onLine;el.classList.toggle('offline',!online);el.innerHTML=`<span class="dot"></span> ${online?'Online':'Offline'}`}
document.addEventListener('click',e=>{let btn=e.target.closest('[data-act]');if(btn){if(btn.closest('form')&&btn.tagName==='BUTTON')e.preventDefault();let action=act[btn.dataset.act];if(action)action(btn);return}let nav=e.target.closest('[data-page]');if(nav){switchPage(nav.dataset.page);return}});
document.addEventListener('change',async e=>{if(e.target.id==='importFile'){let f=e.target.files[0];if(!f)return;try{let d=JSON.parse(await f.text());if(!d||!Array.isArray(d.parties)||!Array.isArray(d.products)||!Array.isArray(d.documents)||!Array.isArray(d.shipments)||!d.company||typeof d.company!=='object')throw Error('Not a valid CargoFlow backup');if(!modalConfirm('Restore this file? Existing saved data in your CargoFlow account will be replaced.'))return;db={...structuredClone(starter),...d};persist();switchPage('dashboard');toast('Backup restored')}catch(err){toast('Import failed: '+err.message)}return}if(e.target.matches('.productPick')){let p=db.products.find(x=>x.id===e.target.value);if(p){let tr=e.target.closest('tr');for(let [k,v] of Object.entries({description:p.description,hs:p.hs,unit:p.unit,unitPrice:p.price}))if(tr.querySelector(`[data-line="${k}"]`))tr.querySelector(`[data-line="${k}"]`).value=v||'';recalcLines()}return}if(e.target.matches('[data-change="shipment"]')){let idv=e.target.value;if(!idv)return;let s=db.shipments.find(x=>x.id===idv);if(!s)return;let form=$('#docForm');for(let key of ['shipper','consignee','notify','vessel','voyage','shippingLine','pol','pod','delivery','etd','eta','blNo','container','seal','containerType','grossWeight','netWeight','packages','reference']){let el=form.elements[key];if(el)el.value=key==='reference'?s.ref||'':s[key]||''}toast('Shipment details filled into this document');return}if(e.target.matches('#f_fromCur,#f_toCur')){fxNow=null;updateFxUI();doFx(false)}if(e.target.matches('#f_costCurrency,#f_reportCurrency')){let f=$('#freightForm');if(f.elements.costCurrency.value===f.elements.reportCurrency.value)f.elements.fxRate.value=1;calculateFreight();if(f.elements.rateSource.value==='auto')act.getFreightRate()}if(e.target.matches('#f_rateSource')){if(e.target.value==='auto')act.getFreightRate()}});
document.addEventListener('input',e=>{if(e.target.closest('#lineRows')||e.target.matches('#docForm [name=currency]'))recalcLines();if(e.target.closest('#freightForm'))calculateFreight();if(e.target.matches('#f_fxAmount'))updateFxUI()});
$('#mobileMenu').addEventListener('click',()=>$('#sidebar').classList.toggle('open'));
$('#backupTop').addEventListener('click',act.exportBackup);
window.addEventListener('online',updateNet);window.addEventListener('offline',updateNet);
updateNet();render();
})();
