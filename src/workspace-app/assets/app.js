/* CargoFlow Pakistan — private cloud business workspace with account login and backend authorization. */
(()=>{'use strict';
// Remove legacy cache-first service workers so users always get fresh pages.
if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(rs=>rs.forEach(r=>r.unregister())).catch(()=>{});if(globalThis.caches){caches.keys().then(ks=>ks.forEach(k=>caches.delete(k))).catch(()=>{})}}
const KEY='cargoflow_pk_v1';
const today=()=>new Date().toLocaleDateString('en-CA');
const id=()=> (globalThis.crypto?.randomUUID?.()||('id'+Date.now()+Math.random().toString(36).slice(2)));
const starter={company:{name:'Your Import & Export Company',address:'Karachi, Pakistan',email:'',phone:'',ntn:'',strn:'',currency:'USD'},parties:[],products:[],shipments:[],documents:[],rates:{},settings:{},counter:1};
let db=load(),page='dashboard',editId=null,docType='commercial',lines=[{description:'',hs:'',qty:1,unit:'PCS',unitPrice:0,weight:0,packages:0}],sourceShipment='',partyMode='saved',LINE_MEAS=false;

// ===== API client =====
const API = {
  base: '/api',
  async req(path, options={}) {
    let res;
    try {
      res = await fetch(this.base + path, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers||{}) },
        credentials: 'include',
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw new Error('Request timed out — connection too slow');
      throw new Error('Network unavailable — your changes are kept safely on this device');
    }
    if (res.status === 401) { window.location.href = '/login'; return null; }
    let json;
    try { json = await res.json(); }
    catch { throw new Error(`Server error (HTTP ${res.status})`); }
    if (json && typeof json === 'object') {
      json.__status = res.status;
      const ra = Number(res.headers.get('retry-after'));
      if (ra > 0) json.__retryAfter = ra;
    }
    return json;
  },
  async get(path) { return this.req(path, { method: 'GET' }); },
  async post(path, data, options={}) { return this.req(path, { method: 'POST', body: JSON.stringify(data), ...options }); },
  async patch(path, data) { return this.req(path, { method: 'PATCH', body: JSON.stringify(data) }); },
  async delete(path) { return this.req(path, { method: 'DELETE' }); },
};

// ===== Parties / Products API =====
const PartyAPI = {
  async list() { return API.get('/parties'); },
  async create(p) { return API.post('/parties', p); },
  async update(id, p) { return API.patch(`/parties/${id}`, p); },
  async delete(id) { return API.delete(`/parties/${id}`); },
  async findSimilar(name, email, tax, phone) {
    const params = new URLSearchParams({ name });
    if (email) params.set('email', email);
    if (tax) params.set('tax', tax);
    if (phone) params.set('phone', phone);
    return API.get(`/parties/find-similar?${params}`);
  },
};

const ProductAPI = {
  async list() { return API.get('/products'); },
  async create(p) { return API.post('/products', p); },
  async update(id, p) { return API.patch(`/products/${id}`, p); },
  async delete(id) { return API.delete(`/products/${id}`); },
  async findSimilar(description, hs_code) {
    const params = new URLSearchParams({ description });
    if (hs_code) params.set('hs_code', hs_code);
    return API.get(`/products/find-similar?${params}`);
  },
};

// ===== Auto-save / load =====
async function loadWorkspace() {
  try {
    const res = await API.get('/workspace');
    if (res?.ok && res.data) {
      const data = res.data;
      db = { ...structuredClone(starter), ...data };
      syncState.cloudLoaded = true; // cloud copy confirmed — safe to baseline dirty tracking
      return db;
    }
  } catch {
    // Offline or server error at startup — continue with the local cache below
  }
  syncState.cloudLoaded = false;
  return load(); // fallback to localStorage
}

// ===== Cloud sync state (single-flight, debounced, retry with backoff) =====
const syncState = {
  dirty: false,           // local changes since last successful save
  saving: false,          // save in flight
  queued: false,          // a new change arrived while saving
  lastSavedVersion: null, // JSON string of db at last successful save
  retryCount: 0,          // consecutive failures
  saveTimer: null,        // debounce timer
  statusEl: null,         // #netStatus element for Saving/Saved/Failed/Offline
};

function updateSyncStatus() {
  const el = syncState.statusEl || document.getElementById('netStatus');
  if (!el) return;
  if (!navigator.onLine) {
    el.classList.add('offline');
    el.innerHTML = `<span class="dot"></span> Offline — changes kept on this device`;
    return;
  }
  el.classList.remove('offline');
  if (syncState.saving) {
    el.innerHTML = `<span class="dot"></span> Saving to cloud…`;
  } else if (syncState.dirty) {
    el.innerHTML = `<span class="dot" style="background:${syncState.lastError?'#c0392b':'#e67e22'}"></span> ${syncState.lastError?'Save failed — retrying…':'Pending save…'}`;
  } else {
    el.innerHTML = `<span class="dot" style="background:#27ae60"></span> Saved to cloud`;
  }
}

// Deep equality check for dirty tracking (fast path: JSON string compare)
function hasUnsavedChanges() {
  try {
    const current = JSON.stringify(db);
    return current !== syncState.lastSavedVersion;
  } catch {
    return true; // if serialization fails, assume dirty
  }
}

function markDirty() {
  persist(); // write the local cache immediately so nothing can be lost
  if (syncState.dirty && (syncState.saveTimer || syncState.saving)) return; // save already scheduled or in flight
  syncState.dirty = true;
  updateSyncStatus();
  if (!syncState.saving && !syncState.saveTimer) scheduleSave();
}

function scheduleSave() {
  // Debounce: batch changes, save at most ~1/1.2s under continuous editing
  if (syncState.saveTimer) clearTimeout(syncState.saveTimer);
  syncState.saveTimer = setTimeout(doSaveWorkspace, 1200);
}

async function doSaveWorkspace() {
  syncState.saveTimer = null;

  // One save in flight at a time; the success path re-checks for newer changes
  if (syncState.saving) return;

  // Nothing actually changed since the last confirmed server save? Skip (no request).
  if (!hasUnsavedChanges()) {
    syncState.dirty = false;
    updateSyncStatus();
    return;
  }

  // Offline: keep changes queued locally; the 'online' event reschedules the save
  if (!navigator.onLine) {
    updateSyncStatus();
    return;
  }

  syncState.saving = true;
  updateSyncStatus();

  const versionBeforeSave = JSON.stringify(db); // snapshot: what this request contains

  // Abort a hung request so one slow save can never block later saves forever
  const ctrl = new AbortController();
  const abortTimer = setTimeout(() => ctrl.abort(), 30000);

  let res;
  try {
    res = await API.post('/workspace', { data: db }, { signal: ctrl.signal });
    clearTimeout(abortTimer);

    if (res?.ok) {
      // Server confirmed persistence before we show "Saved to cloud"
      syncState.lastSavedVersion = versionBeforeSave;
      syncState.retryCount = 0;
      syncState.lastError = null;
      syncState.saving = false;
      // Clear the dirty flag: everything up to versionBeforeSave is
      // server-confirmed. Edits that arrived while this save was in flight
      // keep dirty=true and queue a follow-up save.
      syncState.dirty = hasUnsavedChanges();
      updateSyncStatus();
      if (syncState.dirty) scheduleSave();
      return;
    }

    throw new Error(res?.error || (res?.__status ? `HTTP ${res.__status}` : 'Save failed'));
  } catch (err) {
    clearTimeout(abortTimer);
    // Failure: keep every local change; retry transient errors with bounded backoff
    syncState.saving = false;
    syncState.dirty = true;

    const msg = String(err?.message || err);
    const isRateLimited = msg.includes('429') || msg.includes('Too many saves') || res?.__status === 429;
    // Permanent conditions — retrying now cannot succeed (subscription lapsed,
    // account suspended, payload too large). Keep changes queued locally and
    // wait for the next real change or page load instead of hammering the API.
    const isPermanent = res?.__status === 402 || res?.__status === 403 || res?.__status === 413;
    syncState.lastError = msg;
    const retryAfter = Number(res?.__retryAfter); // seconds, from the server's Retry-After header
    const baseDelay = retryAfter > 0 ? retryAfter * 1000 : isRateLimited ? 5000 : 2000;
    const delay = Math.min(baseDelay * Math.pow(2, Math.min(syncState.retryCount, 4)), 30000); // cap 30s
    syncState.retryCount++;

    updateSyncStatus();
    if (syncState.retryCount === 1) toast(`Cloud save failed: ${msg} Retrying — your changes are safe on this device.`);

    if (!isPermanent) {
      setTimeout(() => {
        if (syncState.dirty && !syncState.saving) doSaveWorkspace();
      }, delay);
    }
  }
}

async function saveWorkspace() {
  // Explicit save path — run immediately, bypass the debounce
  if (syncState.saveTimer) {
    clearTimeout(syncState.saveTimer);
    syncState.saveTimer = null;
  }
  await doSaveWorkspace();
}

// Initialize sync status element
function initSyncStatus() {
  syncState.statusEl = document.getElementById('netStatus');
  updateSyncStatus();
  // Expose for debugging
  globalThis.__CF_SYNC__ = syncState;
}

// Keep localStorage as offline cache (called after successful cloud save)
function persist() {
  let ok = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    toast('Local storage is full or blocked. Export a backup now.');
    ok = false;
  }
  return ok;
}

// ===== Sync helpers =====
async function syncParties() {
  const res = await PartyAPI.list();
  if (res?.ok && Array.isArray(res.data)) {
    db.parties = res.data;
    return true;
  }
  return false;
}

async function syncProducts() {
  const res = await ProductAPI.list();
  if (res?.ok && Array.isArray(res.data)) {
    db.products = res.data;
    return true;
  }
  return false;
}

// ===== Duplicate detection =====
async function findSimilarParty(party) {
  return PartyAPI.findSimilar(party.name, party.email, party.tax_registration, party.phone);
}

async function findSimilarProduct(product) {
  return ProductAPI.findSimilar(product.description, product.hs_code);
}

// ===== Smart auto-fill for party dropdowns =====
async function autoFillPartyFromDropdown(selectEl, role) {
  const partyId = selectEl.value;
  if (!partyId) return;
  const party = db.parties.find(p => p.id === partyId);
  if (!party) return;

  // Populate the manual textarea for this role with formatted party details
  const manualEl = document.getElementById(`manual${role.charAt(0).toUpperCase()+role.slice(1)}`);
  if (manualEl) {
    const parts = [
      party.name,
      party.address,
      [party.city, party.country].filter(Boolean).join(' '),
      party.contact_person ? `Contact: ${party.contact_person}` : '',
      party.phone,
      party.email,
      party.tax_registration ? `Tax/NTN: ${party.tax_registration}` : '',
      party.notes,
    ].filter(Boolean);
    manualEl.value = parts.join('\n');
  }

  // Store selected party ID on the form (hidden field)
  const form = document.getElementById('docForm');
  if (form) {
    let hidden = form.querySelector(`[name="${role}Id"]`);
    if (!hidden) {
      hidden = document.createElement('input');
      hidden.type = 'hidden'; hidden.name = `${role}Id`; form.appendChild(hidden);
    }
    hidden.value = partyId;
  }
  toast(`${role.charAt(0).toUpperCase()+role.slice(1)} details auto-filled`);
}

// ===== On document save: auto-save parties & products =====
async function autoSavePartiesFromDocument(doc) {
  // Core roles with manual textareas in the form
  const manualRoles = ['shipper', 'consignee', 'notify'];
  for (const role of manualRoles) {
    const selectEl = document.querySelector(`select[name="${role}"].partySelect`);
    const manualEl = document.getElementById(`manual${role.charAt(0).toUpperCase()+role.slice(1)}`);
    if (!manualEl || !manualEl.value.trim()) continue;
    // Only auto-save if no saved party is selected for this role
    if (selectEl && selectEl.value) continue;

    // Parse manual textarea: first non-empty line = name, rest = address
    const lines = manualEl.value.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const name = lines[0];
    const address = lines.slice(1).join('\n');

    const partyData = {
      name,
      role: role.charAt(0).toUpperCase() + role.slice(1),
      address,
      city: '',
      country: '',
      contact_person: '',
      phone: '',
      email: '',
      tax_registration: '',
      notes: '',
    };

    // Check for duplicates
    const similar = await findSimilarParty(partyData);
    if (similar?.ok && similar.data?.length) {
      const existing = similar.data[0];
      const choice = await promptDuplicateParty(existing, partyData, role);
      if (choice === 'use') {
        setHiddenRoleId(role, existing.id);
        selectEl && (selectEl.value = existing.id);
        continue;
      }
      if (choice === 'update') {
        await PartyAPI.update(existing.id, partyData);
        await syncParties();
        setHiddenRoleId(role, existing.id);
        selectEl && (selectEl.value = existing.id);
        continue;
      }
      // 'new' - fall through to create
    }

    // Create new party
    const res = await PartyAPI.create(partyData);
    if (res?.ok && res.data) {
      db.parties.push(res.data);
      setHiddenRoleId(role, res.data.id);
      selectEl && (selectEl.value = res.data.id);
      toast(`Saved ${role} to directory`);
    }
  }
}

function getVal(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : '';
}

function setHiddenRoleId(role, id) {
  const form = document.getElementById('docForm');
  if (!form) return;
  let hidden = form.querySelector(`[name="${role}Id"]`);
  if (!hidden) {
    hidden = document.createElement('input');
    hidden.type = 'hidden';
    hidden.name = `${role}Id`;
    form.appendChild(hidden);
  }
  hidden.value = id;
}

// ===== Duplicate party modal =====
function promptDuplicateParty(existing, incoming, role) {
  return new Promise(resolve => {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal">
        <h3>Party already exists</h3>
        <p>A party named <b>${esc(existing.name)}</b> already exists in your directory.</p>
        <div class="card" style="margin:12px 0;padding:12px">
          <b>Existing:</b> ${esc(existing.name)} · ${esc(existing.country||'')} · ${esc(existing.email||'')} · ${esc(existing.tax_registration||'')}<br>
          <b>Incoming:</b> ${esc(incoming.name)} · ${esc(incoming.country||'')} · ${esc(incoming.email||'')} · ${esc(incoming.tax_registration||'')}
        </div>
        <div class="form-actions">
          <button class="btn" data-choice="use">Use existing</button>
          <button class="btn outline" data-choice="update">Update existing</button>
          <button class="btn ghost" data-choice="new">Save as new</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelectorAll('[data-choice]').forEach(btn => {
      btn.onclick = () => {
        modal.remove();
        resolve(btn.dataset.choice);
      };
    });
    // ESC to cancel = save as new
    const onKey = e => { if (e.key==='Escape'){ document.removeEventListener('keydown',onKey); modal.remove(); resolve('new'); }};
    document.addEventListener('keydown', onKey);
  });
}

// ===== Auto-save products from line items =====
async function autoSaveProductsFromDocument(doc) {
  const lines = doc.lines || [];
  for (const line of lines) {
    if (!line.description?.trim()) continue;
    const productData = {
      description: line.description.trim(),
      hs_code: line.hs?.trim() || null,
      unit: line.unit?.trim() || 'PCS',
      default_price: Number(line.unitPrice) || 0,
      currency: doc.currency || 'USD',
      notes: line.notes?.trim() || null,
    };
    const similar = await findSimilarProduct(productData);
    if (similar?.ok && similar.data?.length) {
      const existing = similar.data[0];
      const choice = await promptDuplicateProduct(existing, productData);
      if (choice === 'use') {
        line.productId = existing.id;
        continue;
      }
      if (choice === 'update') {
        await ProductAPI.update(existing.id, productData);
        await syncProducts();
        line.productId = existing.id;
        continue;
      }
    }
    const res = await ProductAPI.create(productData);
    if (res?.ok && res.data) {
      db.products.push(res.data);
      line.productId = res.data.id;
      toast('Saved product to library');
    }
  }
}

function promptDuplicateProduct(existing, incoming) {
  return new Promise(resolve => {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal">
        <h3>Product already exists</h3>
        <p>A product named <b>${esc(existing.description)}</b> already exists.</p>
        <div class="card" style="margin:12px 0;padding:12px">
          <b>Existing:</b> ${esc(existing.description)} · HS: ${esc(existing.hs_code||'')}<br>
          <b>Incoming:</b> ${esc(incoming.description)} · HS: ${esc(incoming.hs_code||'')}
        </div>
        <div class="form-actions">
          <button class="btn" data-choice="use">Use existing</button>
          <button class="btn outline" data-choice="update">Update existing</button>
          <button class="btn ghost" data-choice="new">Save as new</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelectorAll('[data-choice]').forEach(btn => {
      btn.onclick = () => { modal.remove(); resolve(btn.dataset.choice); };
    });
    const onKey = e => { if (e.key==='Escape'){ document.removeEventListener('keydown',onKey); modal.remove(); resolve('new'); }};
    document.addEventListener('keydown', onKey);
  });
}

const DOCS={commercial:{title:'Commercial Invoice',prefix:'CI',subtitle:'Final goods invoice'},proforma:{title:'Proforma Invoice',prefix:'PI',subtitle:'Quotation / pre-shipment invoice'},packing:{title:'Packing List',prefix:'PL',subtitle:'Package and weight details'},bl:{title:'Bill of Lading',prefix:'BL',subtitle:'Preparation worksheet — not a carrier-issued BL'},gd:{title:'Goods Declaration',prefix:'GD',subtitle:'Pakistan customs preparation worksheet'},do:{title:'Delivery Order',prefix:'DO',subtitle:'Delivery instructions / preparation worksheet'},booking:{title:'Booking / Shipping Instructions',prefix:'SI',subtitle:'Vessel booking details'},origin:{title:'Certificate of Origin Worksheet',prefix:'CO',subtitle:'Reference only — not an issued certificate'}};
const CURRENCIES=['USD','PKR','AED','SAR','EUR','GBP','CNY','JPY','CAD','AUD','SGD','TRY','CHF','INR'];
function load(){try{let x=JSON.parse(localStorage.getItem(KEY));return x&&typeof x==='object'?{...structuredClone(starter),...x}:structuredClone(starter)}catch{return structuredClone(starter)}}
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
function parties(){return `${title('Party directory','Save companies once and reuse them in any document.',button('＋ Add party','newParty'))}${button('Export PDF','exportPartiesPdf','outline')}${button('Export Excel','exportPartiesExcel','outline')}${button('Export CSV','exportParties','outline')}<div class="form-actions" style="margin-bottom:12px">${button('Sync from cloud','syncParties','ghost')}${button('Push to cloud','pushParties','ghost')}</div>${card('Saved companies',db.parties.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Company</th><th>Country</th><th>Roles</th><th>Email / Phone</th><th>Fav</th><th>Action</th></tr></thead><tbody>${db.parties.map(p=>`<tr><td><b>${esc(p.name)}</b><br><span class="soft">${esc(p.address||'')}</span></td><td>${esc(p.country||'—')}</td><td><span class="chip blue">${esc(p.role||'Any')}</span></td><td>${esc(p.email||'—')}<br>${esc(p.phone||'')}</td><td>${p.is_favorite ? '★' : '☆'}</td><td>${button('Edit','editParty','outline sm',`data-id="${p.id}"`)} ${button('Delete','deleteParty','danger sm',`data-id="${p.id}"`)} ${button(p.is_favorite?'Unfav':'Fav','toggleFavParty','sm',`data-id="${p.id}"`)}</td></tr>`).join('')}</tbody></table></div>`:empty('No saved parties','Add a shipper, consignee or notify party to enable document auto-fill.'))}<div class="hint">A company may be selected as shipper, consignee, notify, buyer, seller, importer, exporter, supplier, manufacturer or freight forwarder. Changes sync to cloud automatically.</div>`}
function partyForm(){let p=db.parties.find(x=>x.id===editId)||{};let roles=['Shipper','Consignee','Notify','Buyer','Seller','Importer','Exporter','Supplier','Manufacturer','Forwarder','Any'];return `${title(editId?'Edit party':'Add party','Fields marked with * are required.')}<form id="partyForm"><div class="form-grid">${field('Company name *','name',p.name||'','text','required')}${sel('Role *','role',roles.map(r=>[r,r]),p.role||'Any','required')}${area('Address','address',p.address||'')}${field('City','city',p.city||'')}${field('Country','country',p.country||'')}${field('Contact person','contact_person',p.contact_person||'')}${field('Phone','phone',p.phone||'')}${field('Email','email',p.email||'','email')}${field('Tax registration / NTN','tax_registration',p.tax_registration||'')}${area('Notes','notes',p.notes||'')}</div><div class="form-actions">${button(editId?'Update party':'Save party','saveParty')}${button('Cancel','goParties','outline')}${editId?button('Delete','deletePartyConfirm','danger'):''}</div></form>`}
function products(){return `${title('Product library','Save product descriptions, HS codes and default prices for quick line-item entry.',button('＋ Add product','newProduct'))}${button('Export PDF','exportProductsPdf','outline')}${button('Export Excel','exportProductsExcel','outline')}${button('Import Excel','importProducts','outline')}<div class="form-actions" style="margin-bottom:12px">${button('Sync from cloud','syncProducts','ghost')}${button('Push to cloud','pushProducts','ghost')}</div>${card('Saved products',db.products.length?`<div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>Description</th><th>HS/PCT</th><th>Unit</th><th>Default price</th><th>Fav</th><th>Action</th></tr></thead><tbody>${db.products.map((p,idx)=>`<tr><td>${idx+1}</td><td><b>${esc(p.description.slice(0,80))}</b></td><td>${esc(p.hs_code||'')}</td><td>${esc(p.unit||'PCS')}</td><td>${money(p.default_price, p.currency)}</td><td>${p.is_favorite ? '★' : '☆'}</td><td>${button('Edit','editProduct','outline sm',`data-id="${p.id}"`)} ${button('Delete','deleteProduct','danger sm',`data-id="${p.id}"`)} ${button(p.is_favorite?'Unfav':'Fav','toggleFavProduct','sm',`data-id="${p.id}"`)}</td></tr>`).join('')}</tbody></table></div>`:empty('No saved products','Add a product to enable quick line-item entry.'))}<div class="hint">Products sync across all document types. Default prices and HS codes auto-fill when you select a product in a line item.</div>`}
function productForm(){let p=db.products.find(x=>x.id===editId)||{};return `${title(editId?'Edit product':'Add product','Fields marked with * are required.')}<form id="productForm"><div class="form-grid">${field('Description *','description',p.description||'','text','required')}${field('HS / PCT code','hs_code',p.hs_code||'')}${field('Unit','unit',p.unit||'PCS')}${field('Default price','default_price',p.default_price||0,'number','step="0.01" min="0"')}${field('Currency','currency',p.currency||'USD')}${field('Model #','model_number',p.model_number||'')}${field('Brand','brand',p.brand||'')}${field('Country of origin','country_of_origin',p.country_of_origin||'')}${field('Net weight (kg)','net_weight_kg',p.net_weight_kg||'','number','step="0.001"')}${field('Gross weight (kg)','gross_weight_kg',p.gross_weight_kg||'','number','step="0.001"')}${field('Package type','package_type',p.package_type||'')}${field('Dimensions (cm)','dimensions_cm',p.dimensions_cm||'')}${field('CBM','cbm',p.cbm||'','number','step="0.0001"')}${area('Notes','notes',p.notes||'')}</div><div class="form-actions">${button(editId?'Update product':'Save product','saveProduct')}${button('Cancel','goProducts','outline')}${editId?button('Delete','deleteProductConfirm','danger'):''}</div></form>`}
function shipments(){return `${title('Shipments','Link documents and parties to each shipment.',button('＋ New shipment','newShipment'))}${button('Export PDF','exportShipmentsPdf','outline')}${button('Export Excel','exportShipmentsExcel','outline')}${card('Shipment register',db.shipments.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Vessel / voyage</th><th>POL → POD</th><th>ETD / ETA</th><th>Status</th><th>Actions</th></tr></thead><tbody>${db.shipments.slice().reverse().map(s=>`<tr><td><b>${esc(s.ref||'Untitled')}</b><br><span class="soft">${esc(s.container||'')}</span></td><td>${esc(s.vessel||'—')} / ${esc(s.voyage||'—')}</td><td>${esc(s.pol||'—')} → ${esc(s.pod||'—')}</td><td>${esc(s.etd||'—')} / ${esc(s.eta||'—')}</td><td><span class="chip">${esc(s.status||'Planning')}</span></td><td>${button('Edit','editShipment','outline sm',`data-id="${s.id}"`)} ${button('Use for invoice','shipToDoc','ghost sm',`data-id="${s.id}"`)} ${button('Delete','deleteShipment','danger sm',`data-id="${s.id}"`)}</td></tr>`).join('')}</tbody></table></div>`:empty('No shipments yet','Create a shipment record to reuse vessel, container, port, party and date fields.'))}`}
function shipmentsOpts(cur=''){return [['','— Optional: choose shipment —'],...db.shipments.map(s=>[s.id,(s.ref||'Shipment')+' · '+(s.vessel||'No vessel')])]}
function shipmentForm(){let s=db.shipments.find(x=>x.id===editId)||{};return `${title(s.id?'Edit shipment':'Create shipment','Keep vessel, ports, ETD, ETA and container details together.',button('← Back','goShipments','outline'))}<form class="card form-panel" id="shipmentForm"><div class="form-grid three">${field('Shipment reference *','ref',s.ref||'SHIP-'+String(db.shipments.length+1).padStart(4,'0'),'text','required')}${sel('Status','status',['Planning','Booked','In transit','Arrived','Cleared','Delivered'],s.status||'Planning')}${field('BL / booking number','blNo',s.blNo)}${sel('Shipper','shipper',partySelectOptions(),s.shipper)}${sel('Consignee','consignee',partySelectOptions(),s.consignee)}${sel('Notify party','notify',partySelectOptions(),s.notify)}${field('Vessel name','vessel',s.vessel)}${field('Voyage number','voyage',s.voyage)}${field('Shipping line / agent','shippingLine',s.shippingLine)}${field('Port of loading (POL)','pol',s.pol)}${field('Port of discharge (POD)','pod',s.pod)}${field('Place of delivery','delivery',s.delivery)}${field('ETD','etd',s.etd,'date')}${field('ETA','eta',s.eta,'date')}${field('Booking date','bookingDate',s.bookingDate,'date')}${field('Container number(s)','container',s.container)}${field('Seal number(s)','seal',s.seal)}${sel('Container type','containerType',['20GP','40GP','40HC','20RF','40RF','LCL','Breakbulk','Other'],s.containerType||'20GP')}${field('Gross weight (KG)','grossWeight',s.grossWeight,'number','min="0" step="0.001"')}${field('Net weight (KG)','netWeight',s.netWeight,'number','min="0" step="0.001"')}${field('Packages','packages',s.packages,'number','min="0"')}${area('Goods description','goods',s.goods,'span3')}${area('Additional notes','notes',s.notes,'span3')}</div><div class="form-actions">${button('Save shipment','saveShipment')}${button('Cancel','goShipments','outline')}</div></form>`}
function documents(){return `${title('Documents','Create, save, duplicate and print shipment documents.',button('＋ New document','newDoc','primary','data-type="commercial"'))}<div class="module-grid" style="margin-bottom:22px">${Object.entries(DOCS).map(([k,d])=>`<button class="module" data-act="newDoc" data-type="${k}" style="min-height:132px"><div class="module-icon" style="height:42px;width:42px">▤</div><h3 style="margin-top:13px">${d.title}</h3><p>${d.subtitle}</p></button>`).join('')}</div>${card('Saved documents',db.documents.length?tableDocs(db.documents.slice().reverse()):empty('No documents saved','Select a document above to begin.'))}`}
function tableDocs(arr){return `<div class="table-wrap"><table class="table"><thead><tr><th>Document</th><th>Reference</th><th>Date</th><th>Customer</th><th>Amount</th><th>Actions</th></tr></thead><tbody>${arr.map(d=>`<tr><td><span class="chip blue">${esc(DOCS[d.type]?.title||d.type)}</span></td><td><b>${esc(d.number)}</b></td><td>${esc(d.date||'—')}</td><td>${esc(partyName(d.consignee)||d.manualConsignee||'—')}</td><td>${d.type==='commercial'||d.type==='proforma'?money((d.lines||[]).reduce((t,l)=>t+N(l.qty)*N(l.unitPrice),0),d.currency):'—'}</td><td>${button('Open','editDoc','outline sm',`data-id="${d.id}"`)} ${button('Print','printDoc','ghost sm',`data-id="${d.id}"`)} ${button('PDF','pdfDoc','outline sm',`data-id="${d.id}"`)} ${button('Excel','excelDoc','outline sm',`data-id="${d.id}"`)} ${button('Copy','duplicateDoc','outline sm',`data-id="${d.id}"`)} ${button('Delete','deleteDoc','danger sm',`data-id="${d.id}"`)}</td></tr>`).join('')}</tbody></table></div>`}
function partyName(pid){return db.parties.find(x=>x.id===pid)?.name||''}
function formData(form){return Object.fromEntries(new FormData(form).entries())}
function docForm(){let d=db.documents.find(x=>x.id===editId)||{};let type=d.type||docType;let ish=['commercial','proforma'].includes(type),hasItems=['commercial','proforma','packing','bl','gd','origin'].includes(type);let sf=db.shipments.find(x=>x.id===sourceShipment)||null;let v=(k,f='')=>d[k]??sf?.[k]??f;let cur=v('currency','USD');let currItems=lines.length?lines:[{description:'',qty:1,unit:'PCS',unitPrice:0,weight:0,packages:0}];LINE_MEAS=['packing','do','origin'].includes(type);

// Helper for party dropdowns with auto-fill support
function partySel(label, name, role, value) {
  const opts = partySelectOptions(role, value).map(([val, lab]) => `<option value="${esc(val)}" ${String(val)===String(value)?'selected':''}>${esc(lab)}</option>`).join('');
  return `<div class="field"><label for="f_${esc(name)}">${label}</label><select id="f_${esc(name)}" name="${esc(name)}" class="partySelect" data-role="${role}">${opts}</select></div>`;
}

return `${title(editId?'Edit '+DOCS[type].title:'New '+DOCS[type].title,DOCS[type].subtitle,button('← Documents','goDocs','outline'))}<form class="card form-panel" id="docForm"><input name="type" type="hidden" value="${type}"><div class="hint" style="margin-bottom:21px">Select a saved shipment and parties to reuse details. You can also type any party's information manually. The sample fields are editable; carrier-issued BLs, customs GDs and official certificates must be completed/issued through authorized channels.</div><div class="form-grid three">${sel('Link to shipment','shipment',shipmentsOpts(),v('shipment',sf?.id||''),'', 'data-change="shipment"')}${field('Document / reference number *','number',v('number',DOCS[type].prefix+'-'+String(db.counter).padStart(5,'0')),'text','required')}${field('Date','date',v('date',today()),'date')}${currencySel('currency',cur)}${field('Invoice / shipment reference','reference',v('reference',sf?.ref||''))}${sel('Incoterm','incoterm',['FOB','CFR','CIF','EXW','FCA','CPT','CIP','DAP','DPU','DDP','Other'],v('incoterm','FOB'))}</div>
<h4 class="page-subheading">Companies and contacts</h4><div class="form-grid three">${partySel('Shipper / exporter','shipper','shipper',v('shipper'))}${partySel('Consignee / buyer','consignee','consignee',v('consignee'))}${partySel('Notify party','notify','notify',v('notify'))}${area('Manual shipper details','manualShipper',v('manualShipper'))}${area('Manual consignee details','manualConsignee',v('manualConsignee'))}${area('Manual notify party details','manualNotify',v('manualNotify'))}</div><div class="split-note">Choose a saved party, or leave the selection blank and enter company name, address, phone and email in the manual box. Saved company details are printed automatically.</div>
<h4 class="page-subheading">Shipping & reference information</h4><div class="form-grid three">${field('Vessel name','vessel',v('vessel'))}${field('Voyage','voyage',v('voyage'))}${field('Shipping line','shippingLine',v('shippingLine'))}${field('Port of loading','pol',v('pol'))}${field('Port of discharge','pod',v('pod'))}${field('Final place of delivery','delivery',v('delivery'))}${field('ETD','etd',v('etd'),'date')}${field('ETA','eta',v('eta'),'date')}${field('BL / booking number','blNo',v('blNo'))}${field('Container number(s)','container',v('container'))}${field('Seal number(s)','seal',v('seal'))}${sel('Container type','containerType',['20GP','40GP','40HC','20RF','40RF','LCL','Other'],v('containerType','20GP'))}${field('Gross weight KG (manual)','grossWeight',v('grossWeight'),'number','step="0.001"')}${field('Net weight KG (manual)','netWeight',v('netWeight'),'number','step="0.001"')}${field('Total packages (manual)','packages',v('packages'),'number')}</div>
<div id="calculatedTotals" class="calculated-totals" style="display:none;"></div>
${ish?`<h4 class="page-subheading">Invoice details</h4><div class="form-grid three">${field('Country of export','countryOfExport',v('countryOfExport'))}${field('Country of destination','countryOfDestination',v('countryOfDestination'))}${field('Purpose of export','purposeOfExport',v('purposeOfExport'))}${field('Import party name','name',v('name'))}${field('Import party country','country',v('country'))}${field('Import party address','address',v('address'))}${field('Import party tax ID','taxId',v('taxId'))}${field('Import party reg #','regId',v('regId'))}${field('Import party phone','phone',v('phone'))}</div>`:''}
${type==='gd'?`<h4 class="page-subheading">Pakistan GD reference fields (editable worksheet)</h4><div class="form-grid three">${sel('Declaration type','gdKind',[['export','Export GD (Form E)'],['import','Import GD (Form I)']],v('gdKind','export'))}${field('GD / declaration reference','gdRef',v('gdRef'))}${field('Collectorate / customs station','collectorate',v('collectorate'))}${field('Customs agent / license','agent',v('agent'))}${field('Importer / exporter NTN','ntn',v('ntn'))}${field('STRN / sales tax','strn',v('strn'))}${field('IGM / EGM number','igm',v('igm'))}${field('Country of origin','originCountry',v('originCountry'))}${field('Assessable value PKR','assessable',v('assessable'),'number','step="0.01"')}${field('Duty / taxes PKR','duty',v('duty'),'number','step="0.01"')}</div><div class="hint warning" style="margin-top:15px">This is a preliminary customs worksheet, not a submitted or official WeBOC/PSW Goods Declaration. Actual fields and rules must be checked against the sample GD and customs requirements.</div>`:''}
${type==='bl'?`<h4 class="page-subheading">Bill of lading preparation details</h4><div class="form-grid three">${field('Place of issue','placeOfIssue',v('placeOfIssue'))}${sel('Freight terms','freightTerms',['Prepaid','Collect','As arranged'],v('freightTerms','As arranged'))}${sel('Number of originals','originals',['3','1','2','4','E-B/L (no paper originals)'],v('originals','3'))}</div>`:''}
${type==='origin'?`<h4 class="page-subheading">Origin certification details</h4><div class="form-grid three">${sel('Origin criterion','originCriterion',[['W','W - Wholly obtained in exporting country'],['P','P - Processed / produced in exporting country'],['X','X - Mixed origin (see remarks)']],v('originCriterion','P'))}${field('Certificate / application number','certificateNo',v('certificateNo'))}${field('Issuing chamber','chamber',v('chamber'))}</div>`:''}
${type==='do'?`<h4 class="page-subheading">Cargo delivery</h4><div class="form-grid three">${field('DO number','doNumber',v('doNumber'))}${field('Release / valid until','validUntil',v('validUntil'),'date')}${field('Delivery agent / terminal','terminal',v('terminal'))}</div>`:''}
${hasItems?`<h4 class="page-subheading">Goods / line items</h4><div class="hint">Select a saved product from the list, or type a new description. Use “Save product” in the Product library for future drop-down selection.</div><div class="table-wrap"><table class="lines-table"><thead><tr><th style="min-width:180px">Saved product / description</th><th>HS / PCT</th><th>Qty</th><th>Unit</th><th>Unit price</th><th>Gross KG</th><th>Packages</th>${LINE_MEAS?'<th>Measurement (m³)</th>':''}<th></th></tr></thead><tbody id="lineRows">${currItems.map((l,i)=>lineRow(l,i)).join('')}</tbody></table></div><div class="form-actions" style="margin-top:7px">${button('＋ Add line','addLine','ghost')}</div><div class="totalbox" id="invoiceTotals"></div>`:''}
<h4 class="page-subheading">Signatory</h4><div class="form-grid three">${field('Signatory name','signatoryName',v('signatoryName'))}${field('Designation / title','signatoryTitle',v('signatoryTitle'))}${field('Signing place & date','signatoryDate',v('signatoryDate',today()))}</div>
<h4 class="page-subheading">Terms and remarks</h4><div class="form-grid">${field('Payment terms','payment',v('payment','As agreed'))}${field('Country of origin','country',v('country','Pakistan'))}${area('Terms, instructions or remarks','remarks',v('remarks'),'span2')}</div><div class="form-actions">${button('Save document','saveDoc','primary')}${button('Save & Print','savePrintDoc','dark')}${button('Save PDF','savePdfDoc','outline')}${button('Save Excel','saveExcelDoc','outline')}${button('Cancel','goDocs','outline')}</div></form>`}
function lineRow(l,i){return `<tr data-row="${i}"><td><select class="productPick" aria-label="Pick saved product"><option value="">Choose saved product…</option>${db.products.map(p=>`<option value="${p.id}">${esc(p.description.slice(0,72))}</option>`).join('')}</select><input data-line="description" aria-label="Description" placeholder="Or type goods description" value="${esc(l.description)}" style="margin-top:5px"></td><td><input data-line="hs" value="${esc(l.hs)}" aria-label="HS / PCT code"></td><td><input data-line="qty" type="number" min="0" step="0.001" value="${esc(l.qty)}" aria-label="Quantity"></td><td><input data-line="unit" value="${esc(l.unit||'PCS')}" aria-label="Unit"></td><td><input data-line="unitPrice" type="number" min="0" step="0.0001" value="${esc(l.unitPrice)}" aria-label="Unit price"></td><td><input data-line="weight" type="number" min="0" step="0.001" value="${esc(l.weight||0)}" aria-label="Gross kg"></td><td><input data-line="packages" type="number" min="0" value="${esc(l.packages||0)}" aria-label="Packages"></td>${LINE_MEAS?`<td><input data-line="measurement" value="${esc(l.measurement||'')}" placeholder="e.g. 1.20 × 1.05 × 0.80 m" aria-label="Measurement"></td>`:''}<td><button type="button" data-act="removeLine" data-idx="${i}" aria-label="Remove line">×</button></td></tr>`}
function readLines(){return [...document.querySelectorAll('#lineRows tr')].map(tr=>Object.fromEntries([...tr.querySelectorAll('[data-line]')].map(f=>[f.dataset.line,f.value])))}
function recalcLines(){let target=$('#invoiceTotals');if(!target)return;let ls=readLines();let currency=$('#docForm [name=currency]')?.value||'USD';let total=ls.reduce((a,l)=>a+N(l.qty)*N(l.unitPrice),0),qty=ls.reduce((a,l)=>a+N(l.qty),0),weight=ls.reduce((a,l)=>a+N(l.weight),0),packages=ls.reduce((a,l)=>a+N(l.packages),0);target.innerHTML=`<div class="totalrow"><span>Total quantity</span><b>${qty.toLocaleString()}</b></div><div class="totalrow"><span>Gross weight (line totals)</span><b>${weight.toLocaleString()} kg</b></div><div class="totalrow"><span>Total packages (line totals)</span><b>${packages.toLocaleString()}</b></div><div class="totalrow big"><span>Total value</span><span>${money(total,currency)}</span></div>`;updateCalculatedTotalsDisplay(ls,weight,packages)}
function updateCalculatedTotalsDisplay(lines,calcWeight,calcPackages){
  const calcDiv=$('#calculatedTotals');
  if(!calcDiv)return;
  const manualWeight=N($('#docForm [name=grossWeight]')?.value||0);
  const manualPackages=N($('#docForm [name=packages]')?.value||0);
  const hasManualWeight=manualWeight>0,hasManualPackages=manualPackages>0;
  const weightDiff=hasManualWeight?Math.abs(manualWeight-calcWeight):0;
  const pkgDiff=hasManualPackages?Math.abs(manualPackages-calcPackages):0;
  const weightWarn=hasManualWeight&&weightDiff>0.001;
  const pkgWarn=hasManualPackages&&pkgDiff>0.5;
  if(!hasManualWeight&&!hasManualPackages){calcDiv.style.display='none';return}
  calcDiv.style.display='block';
  calcDiv.innerHTML=`<div class="calc-display"><strong>Calculated from line items:</strong><br>Gross weight: ${calcWeight.toLocaleString()} kg | Total packages: ${calcPackages.toLocaleString()}${hasManualWeight?`<br><span class="${weightWarn?'warn':''}">Manual gross weight: ${manualWeight.toLocaleString()} kg ${weightWarn?`⚠ Differs by ${weightDiff.toLocaleString()} kg`:'✓ Matches'}</span>`:''}${hasManualPackages?`<br><span class="${pkgWarn?'warn':''}">Manual packages: ${manualPackages.toLocaleString()} ${pkgWarn?`⚠ Differs by ${pkgDiff.toLocaleString()}`:'✓ Matches'}</span>`:''}</div>`
}
function preview(){let d=db.documents.find(x=>x.id===editId);return `${title('Document preview','Check before printing or exporting.',button('← Documents','goDocs','outline'))}${d?card(DOCS[d.type]?.title||'Document',`${button('Print / Save PDF','printDoc','primary',`data-id="${d.id}"`)} ${button('Save as PDF','pdfDoc','dark',`data-id="${d.id}"`)} ${button('Save as Excel (.xlsx)','excelDoc','outline',`data-id="${d.id}"`)} ${button('Word-compatible .doc','wordDoc','outline',`data-id="${d.id}"`)} ${button('Edit','editDoc','outline',`data-id="${d.id}"`)}<div class="hint" style="margin-top:12px">Save as PDF creates a programmatic PDF. Save as Excel downloads an editable .xlsx spreadsheet. Print → Save as PDF uses your browser's print dialog. The Word-compatible .doc is an editable HTML-based document, not a native .docx.</div><div style="margin-top:20px;border:1px solid #e3e8ec;padding:15px;background:white">${docMarkup(d)}</div>`):empty('Document not found')}`}
function partBlock(label,pid,manual){let p=db.parties.find(x=>x.id===pid);let val=p?`${p.name}\n${p.address||''}\n${p.city||''} ${p.country||''}\n${p.phone||''}\n${p.email||''}\n${p.tax?'Tax / NTN: '+p.tax:''}`:manual||'—';return `<div class="part"><b>${esc(label)}</b><div style="white-space:pre-wrap;line-height:1.55">${esc(val)}</div></div>`}
function docMarkup(d) {
  let lineTotal = (d.lines || []).reduce((n, l) => n + N(l.qty) * N(l.unitPrice), 0);
  let co = db.company;
  let type = DOCS[d.type]?.title || d.type;
  let isInv = d.type === 'commercial' || d.type === 'proforma';

  // Build header
  let headerHtml = '<div class="paper"><div class="paper-head"><div><h1>' + esc(co.name) + '</h1>' +
    '<p>' + esc(co.address || '') + '<br>' + esc(co.phone || '') + ' ' + esc(co.email || '') +
    (co.ntn ? 'NTN: ' + esc(co.ntn) : '') + '</p></div>' +
    '<div style="text-align:right"><h2>' + esc(type).toUpperCase() + '</h2>' +
    '<b>' + esc(d.number || '') + '</b><p>Date: ' + esc(d.date || '') + '<br>Currency: ' + esc(d.currency || 'USD') + '</p></div></div>';

  // Build party section
  let partyHtml;
  if (isInv) {
    partyHtml = '<div class="party-row">' +
      '<div class="party-col"><div class="party-title">SHIPPER / EXPORTER</div>' + partBlock('SHIPPER / EXPORTER', d.shipper, d.manualShipper) + '</div>' +
      '<div class="party-col"><div class="party-title">INVOICE DETAILS</div>' +
        '<div class="party-field"><span class="party-label">Invoice Number</span><span class="party-val">' + (d.number || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Country of Export</span><span class="party-val">' + (d.countryOfExport || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Country of Destination</span><span class="party-val">' + (d.countryOfDestination || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Purpose of Export</span><span class="party-val">' + (d.purposeOfExport || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Date of Exportation</span><span class="party-val">' + (d.date || '') + '</span></div>' +
      '</div></div>' +
      '<div class="party-row">' +
      '<div class="party-col"><div class="party-title">CONSIGNEE / BUYER</div>' + partBlock('CONSIGNEE / BUYER', d.consignee, d.manualConsignee) + '</div>' +
      '<div class="party-col"><div class="party-title">IMPORT IF OTHER THAN CONSIGNEE</div>' +
        '<div class="party-field"><span class="party-label">Name</span><span class="party-val">' + (d.name || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Country</span><span class="party-val">' + (d.country || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Address</span><span class="party-val">' + (d.address || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Tax ID</span><span class="party-val">' + (d.taxId || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Reg #</span><span class="party-val">' + (d.regId || '') + '</span></div>' +
        '<div class="party-field"><span class="party-label">Phone</span><span class="party-val">' + (d.phone || '') + '</span></div>' +
      '</div></div>';
  } else {
    partyHtml = '<div class="paper-parts">' + partBlock('SHIPPER / EXPORTER', d.shipper, d.manualShipper) + partBlock('CONSIGNEE / BUYER', d.consignee, d.manualConsignee) + partBlock('NOTIFY PARTY', d.notify, d.manualNotify) + '</div>';
  }

  // Build shipping summary table
  let shippingRows = [
    ['Shipment reference', d.reference],
    ['Vessel / voyage', [d.vessel, d.voyage].filter(Boolean).join(' / ')],
    ['Shipping line', d.shippingLine],
    ['Port of loading', d.pol],
    ['Port of discharge', d.pod],
    ['Place of delivery', d.delivery],
    ['ETD / ETA', [d.etd, d.eta].filter(Boolean).join(' / ')],
    ['BL / booking', d.blNo],
    ['Container / type', [d.container, d.containerType].filter(Boolean).join(' / ')],
    ['Seal no.', d.seal],
    ['Packages', d.packages],
    ['Gross / net weight KG', [d.grossWeight, d.netWeight].filter(Boolean).join(' / ')],
    ['Incoterm', d.incoterm],
    ['Payment terms', d.payment],
    ['Country of origin', d.country]
  ].filter(x => x[1]).map(x => '<tr><th>' + esc(x[0]) + '</th><td>' + esc(x[1]) + '</td></tr>').join('');
  let shippingHtml = '<table class="paper-summary"><tbody>' + shippingRows + '</tbody></table>';

  // Build items table
  let itemsHtml = '';
  if ((d.lines || []).length) {
    let rows = d.lines.map((l, i) => '<tr><td class="center">' + (i + 1) + '</td><td>' + esc(l.description) + '</td><td>' + esc(l.hs) + '</td><td class="center">' + esc(l.qty) + '</td><td class="center">' + esc(l.unit) + '</td><td class="right">' + N(l.unitPrice).toFixed(2) + '</td><td class="center">' + esc(l.weight) + '</td><td class="center">' + esc(l.packages) + '</td><td class="right">' + (N(l.qty) * N(l.unitPrice)).toFixed(2) + '</td></tr>').join('');
    itemsHtml = '<table class="items"><thead><tr><th>#</th><th>Description of goods</th><th>HS code</th><th class="center">Qty</th><th class="center">Unit</th><th class="right">Unit price</th><th class="center">Gross KG</th><th class="center">Packages</th><th class="right">Amount</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  // Build totals
  let totalsHtml;
  if (isInv) {
    totalsHtml = '<div class="totals-block"><div class="lbl">Freight Costs</div><div class="row"><span>USD</span><span class="num">0.00</span></div></div>' +
      '<div class="totals-block"><div class="lbl">Insurance Costs</div><div class="row"><span>USD</span><span class="num">0.00</span></div></div>' +
      '<div class="totals-block"><div class="lbl">Additional Costs</div><div class="row"><span>USD</span><span class="num">0.00</span></div></div>' +
      '<div class="totals-block grand"><div class="lbl">TOTAL TO PAY</div><div class="row"><span>' + esc(d.currency || 'USD') + '</span><span>' + money(lineTotal, d.currency) + '</span></div></div>';
  } else {
    totalsHtml = '<div class="paper-total">TOTAL: ' + money(lineTotal, d.currency) + '</div>';
  }

  // GD section
  let gdHtml = '';
  if (d.type === 'gd') {
    let gdRows = [
      ['GD reference', d.gdRef],
      ['Collectorate', d.collectorate],
      ['Agent', d.agent],
      ['NTN', d.ntn],
      ['STRN', d.strn],
      ['IGM / EGM', d.igm],
      ['Origin', d.originCountry],
      ['Assessable PKR', d.assessable],
      ['Duty/tax PKR', d.duty]
    ].map(x => '<tr><th>' + esc(x[0]) + '</th><td>' + esc(x[1] || '—') + '</td></tr>').join('');
    gdHtml = '<table class="paper-summary"><tbody>' + gdRows + '</tbody></table>';
  }

  // DO section
  let doHtml = '';
  if (d.type === 'do') {
    doHtml = '<p>Delivery order: ' + esc(d.doNumber || '—') + ' · Release until: ' + esc(d.validUntil || '—') + ' · Terminal: ' + esc(d.terminal || '—') + '</p>';
  }

  // Remarks
  let remarksHtml = '<p style="white-space:pre-wrap;font-size:12px"><b>Remarks / instructions:</b> ' + esc(d.remarks || '—') + '</p>';

  // Bottom section
  let bottomHtml;
  if (isInv) {
    let sigName = d.manualShipper || d.shipper?.name || '[First Name & Last Name]';
    let sigTitle = d.manualShipper || d.shipper?.position || '[Position in the Company]';
    let sigDate = d.manualShipper || d.shipper?.date || '[Date]';
    bottomHtml = '<div class="declaration">I hereby certify that this invoice shows the actual price of goods described, that no other invoice has been issued, and that all particulars are true and correct.</div>' +
      '<div class="signature-stamp-box">' +
        '<div class="inner">' +
          '<div class="col"><div class="label">AUTHORIZED SIGNATURE</div><div class="line"></div></div>' +
          '<div class="col"><div class="label">COMPANY STAMP</div><div class="line"></div></div>' +
        '</div>' +
      '</div>';
  } else if (d.type === 'packing') {
    // Packing List - same signature/stamp box
    bottomHtml = '<div class="signature-stamp-box">' +
      '<div class="inner">' +
        '<div class="col"><div class="label">AUTHORIZED SIGNATURE</div><div class="line"></div></div>' +
        '<div class="col"><div class="label">COMPANY STAMP</div><div class="line"></div></div>' +
      '</div>' +
    '</div>';
  } else if (['bl','gd','do','booking','origin'].includes(d.type)) {
    // Carrier/Authority documents - authorization section
    bottomHtml = '<div class="signature-stamp-box">' +
      '<div class="inner">' +
        '<div class="col"><div class="label">AUTHORIZED SIGNATORY</div><div class="line"></div></div>' +
        '<div class="col"><div class="label">CARRIER / AUTHORITY</div><div class="line"></div></div>' +
      '</div>' +
    '</div>';
  } else {
    bottomHtml = '<div class="paper-bottom"><div>Prepared by / authorized signature:<br><br>____________________________</div><div>Company stamp:<br><br>____________________________</div></div>';
  }

  let footerHtml = '<div class="page-footer">Prepared with CargoFlow Pakistan. Draft / preparation record only; not a government-issued, carrier-issued or certified original.</div></div>';

  return headerHtml + partyHtml + shippingHtml + itemsHtml + totalsHtml + gdHtml + doHtml + remarksHtml + bottomHtml + footerHtml;
}
function paperCSS(){return `body{font-family:Arial,sans-serif;color:#000;margin:20px} .paper{max-width:980px;margin:auto;border:1px solid #000;padding:22px;font-size:11.5px} .paper-head{display:flex;justify-content:space-between;border-bottom:2px solid #000;padding-bottom:14px;margin-bottom:14px} .paper-head h1{font-size:22px;margin:0 0 4px;color:#117dd2;text-align:right} .paper-head h1 span{display:block;font-size:13px;color:#000;font-weight:normal} .paper-head .logo{font-weight:800;font-size:15px;color:#117dd2} .party-row{display:flex;gap:16px;margin-bottom:14px} .party-col{flex:1;border:1px solid #000;padding:8px} .party-title{font-weight:bold;font-size:11px;margin-bottom:6px;text-align:center;border-bottom:1px solid #000;padding-bottom:4px} .party-field{display:flex;justify-content:space-between;margin-bottom:3px} .party-label{font-weight:bold;width:45%} .party-val{border-bottom:1px solid #999;min-width:110px;padding-bottom:1px} table.items{width:100%;border-collapse:collapse;margin-bottom:14px;font-size:10.5px} table.items th,table.items td{border:1px solid #000;padding:4px 6px;text-align:left} table.items th{background:#eef;font-weight:bold;text-align:center} table.items td.center{text-align:center} table.items td.right{text-align:right} .totals-block{float:right;width:220px;border:1px solid #000;margin:0 0 14px 14px} .totals-block .lbl{font-weight:bold;font-size:11px;margin-bottom:4px;text-align:center} .totals-block .row{display:flex;justify-content:space-between;margin-bottom:2px;font-size:10px} .totals-block .grand{background:#117dd2;color:#fff;font-weight:bold;margin-top:5px;padding-top:3px;border-top:2px solid #000} .declaration{border:1px solid #000;padding:8px;font-size:10px;line-height:1.4;margin-bottom:14px} .signatures{display:flex;gap:16px;margin-top:20px} .sig-col{flex:1;border-top:1px solid #000;padding-top:6px} .sig-line{border-top:1px solid #000;margin-top:34px;padding-top:3px;font-size:10px} .calc-display{background:#f8f9fa;border:1px solid #ddd;padding:10px;margin:10px 0;font-size:11px} .calc-display .warn{color:#c62828;font-weight:bold} .signature-stamp-box{border:2px solid #000;margin-top:15px;padding:12px} .signature-stamp-box .inner{display:flex;gap:20px} .signature-stamp-box .col{flex:1} .signature-stamp-box .label{font-weight:bold;font-size:11px;margin-bottom:8px;text-align:center;border-bottom:1px solid #000;padding-bottom:4px} .signature-stamp-box .line{height:50px;border-top:1px solid #000;margin-top:30px;font-size:10px;text-align:center} .page-footer{font-size:9px;color:#555;margin-top:20px;text-align:center;border-top:1px solid #ccc;padding-top:8px} .paper-parts{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid #000;margin:20px 0}.part{padding:12px;border-right:1px solid #000;min-height:120px;font-size:11px}.part:last-child{border:0}.part b{display:block;color:#000;margin-bottom:8px}.paper-summary{width:100%;border-collapse:collapse;margin:15px 0;font-size:11px}.paper-summary th,.paper-summary td{border:1px solid #000;text-align:left;padding:7px;width:28%}.paper-summary td{width:72%}.paper-summary th{background:#f3f8fa}.paper-items{width:100%;border-collapse:collapse;margin-top:22px;font-size:10px}.paper-items th,.paper-items td{border:1px solid #000;padding:8px;text-align:left}.paper-items th{background:#eef}.paper-total{text-align:right;margin:15px 0;font-weight:bold;font-size:16px;color:#000}.paper-bottom{display:flex;justify-content:space-between;margin-top:45px}.paper-footer{font-size:9px;color:#81919b;text-align:center;border-top:1px solid #ccc;margin-top:40px;padding-top:12px} @media print{body{margin:0}.paper{border:none;box-shadow:none}.party-col,.items,.totals-block,.declaration,.signatures,.paper-parts,.paper-items,.paper-summary{break-inside:avoid}}`}
function download(filename,content,mime='text/plain'){let b=new Blob([content],{type:mime}),url=URL.createObjectURL(b),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000)}
function printDocument(d){
  const html=`<!doctype html><html><head><title>${esc(d.number)}</title><style>${paperCSS()}</style></head><body>${docMarkup(d)}</body></html>`
  let w=null
  try{w=window.open('','_blank')}catch{}
  if(w){
    try{
      w.document.open();w.document.write(html+'<scr'+'ipt>window.onload=()=>{setTimeout(()=>window.print(),150)}<\/scr'+'ipt>');w.document.close();w.focus()
      return
    }catch{
      try{w.close()}catch{}
    }
  }
  // Pop-up blocked or failed: print through a hidden iframe in this page —
  // no pop-up permission required.
  toast('Pop-up blocked — opening the print dialog on this page instead.')
  printViaIframe(html)
}
function printViaIframe(html){
  try{
    document.getElementById('cfPrintFrame')?.remove()
    const f=document.createElement('iframe')
    f.id='cfPrintFrame'
    f.setAttribute('aria-hidden','true')
    f.style.cssText='position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0;border:0'
    document.body.appendChild(f)
    const go=()=>{setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch{toast('Print failed — please allow pop-ups and try again.')}setTimeout(()=>f.remove(),60000)},150)}
    const doc=f.contentDocument||f.contentWindow?.document
    if(!doc){toast('Unable to open the print dialog. Please allow pop-ups and try again.');return}
    doc.open();doc.write(html);doc.close()
    if(doc.readyState==='complete')go();else f.onload=go
  }catch{
    toast('Unable to open the print dialog. Please allow pop-ups and try again.')
  }
}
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

// ============================================================================
// PROFESSIONAL EXCELJS-BASED EXPORT ENGINE
// ============================================================================
// Centralized formatting constants matching PDF design
const EXCEL_THEME = {
  // Colors matching PDF design (teal-blue theme)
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
  }
};

// Reusable style builder - returns functions that create fresh style objects each time
// to avoid ExcelJS style mutation issues
// Returns plain style objects (not workbook.createStyle which doesn't exist in ExcelJS)
function createStyles() {
  const s = EXCEL_THEME;
  
  const baseBorder = {
    top: s.borders.thin,
    bottom: s.borders.thin,
    left: s.borders.thin,
    right: s.borders.thin,
  };
  
  const sectionHeaderBorder = {
    top: s.borders.thin,
    bottom: s.borders.thin,
    left: s.borders.thin,
    right: s.borders.thin,
  };
  
  const tableHeaderBorder = {
    top: s.borders.thin,
    bottom: s.borders.medium,
    left: s.borders.thin,
    right: s.borders.thin,
  };
  
  const totalBorder = {
    top: s.borders.doubleBottom,
    bottom: s.borders.doubleBottom,
    left: s.borders.thin,
    right: s.borders.thin,
  };
  
  // Return functions that create fresh style objects on each call
  return {
    company: () => ({
      font: { ...s.fonts.company },
      alignment: { ...s.alignment.center },
      fill: { ...s.fills.white },
    }),
    
    companySmall: () => ({
      font: { ...s.fonts.companySmall },
      alignment: { ...s.alignment.center },
      fill: { ...s.fills.white },
    }),
    
    title: () => ({
      font: { ...s.fonts.title },
      alignment: { ...s.alignment.center },
      fill: { ...s.fills.white },
    }),
    
    sectionHeader: () => ({
      font: { ...s.fonts.sectionHeader },
      fill: { ...s.fills.sectionHeader },
      alignment: { ...s.alignment.center },
      border: { ...sectionHeaderBorder },
    }),
    
    refLabel: (isAlt = false) => ({
      font: { ...s.fonts.label },
      alignment: { ...s.alignment.left },
      border: { ...baseBorder },
      fill: isAlt ? { ...s.fills.altRow } : { ...s.fills.gray },
    }),
    
    refValue: (isAlt = false) => ({
      font: { ...s.fonts.value },
      alignment: { ...s.alignment.left },
      border: { ...baseBorder },
      fill: isAlt ? { ...s.fills.altRow } : { ...s.fills.white },
    }),
    
    tableHeader: () => ({
      font: { ...s.fonts.tableHeader },
      fill: { ...s.fills.teal },
      alignment: { ...s.alignment.centerWrap },
      border: { ...tableHeaderBorder },
    }),
    
    tableCell: (isAlt = false) => ({
      font: { ...s.fonts.tableCell },
      alignment: { ...s.alignment.leftTop },
      border: { ...baseBorder },
      fill: isAlt ? { ...s.fills.altRow } : { ...s.fills.white },
    }),
    
    tableCellCenter: (isAlt = false) => ({
      font: { ...s.fonts.tableCellCenter },
      alignment: { ...s.alignment.centerWrap },
      border: { ...baseBorder },
      fill: isAlt ? { ...s.fills.altRow } : { ...s.fills.white },
      numFmt: s.numberFormats.integer,
    }),
    
    tableCellRight: (isAlt = false) => ({
      font: { ...s.fonts.tableCellRight },
      alignment: { ...s.alignment.right },
      border: { ...baseBorder },
      fill: isAlt ? { ...s.fills.altRow } : { ...s.fills.white },
      numFmt: s.numberFormats.currency,
    }),
    
    totalLabel: () => ({
      font: { ...s.fonts.totalLabel },
      fill: { ...s.fills.totalBg },
      alignment: { ...s.alignment.left },
      border: { ...totalBorder },
    }),
    
    totalValue: () => ({
      font: { ...s.fonts.totalValue },
      fill: { ...s.fills.totalBg },
      alignment: { ...s.alignment.right },
      border: { ...totalBorder },
      numFmt: s.numberFormats.currency,
    }),
    
    label: () => ({
      font: { ...s.fonts.label },
      alignment: { ...s.alignment.left },
      fill: { ...s.fills.gray },
      border: { ...baseBorder },
    }),
    
    value: () => ({
      font: { ...s.fonts.value },
      alignment: { ...s.alignment.left },
      fill: { ...s.fills.white },
      border: { ...baseBorder },
    }),
    
    remarks: () => ({
      font: { ...s.fonts.remarks },
      alignment: { ...s.alignment.leftTop },
      fill: { ...s.fills.white },
      border: { ...baseBorder },
    }),
    
    signatureLine: () => ({
      font: { ...s.fonts.value },
      alignment: { ...s.alignment.left },
      fill: { ...s.fills.white },
      border: {
        bottom: { style: 'medium', color: { argb: s.colors.black } },
        top: { style: 'none' },
        left: { style: 'none' },
        right: { style: 'none' },
      },
    }),
  };
}

// Helper to format party address for Excel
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
    party.tax_registration ? `Tax ID: ${party.tax_registration}` : '',
  ];
  return parts.filter(Boolean).join('\n');
}

// Document-specific configuration for Excel exports
function getDocumentConfig(docType) {
  const configs = {
    commercial: {
      sheetName: 'Commercial Invoice',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 14, 12, 12, 16], // 9 columns
      partyHeaders: ['SHIPPER / EXPORTER', 'CONSIGNEE / BUYER', 'NOTIFY PARTY'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Unit price', 'Gross KG', 'Packages', 'Amount'],
      showAmountColumn: true,
    },
    proforma: {
      sheetName: 'Proforma Invoice',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 14, 12, 12, 16], // 9 columns
      partyHeaders: ['SHIPPER / EXPORTER', 'CONSIGNEE / BUYER', 'NOTIFY PARTY'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Unit price', 'Gross KG', 'Packages', 'Amount'],
      showAmountColumn: true,
    },
    packing: {
      sheetName: 'Packing List',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 12, 12, 14], // 8 columns (no unit price/amount)
      partyHeaders: ['SHIPPER / EXPORTER', 'CONSIGNEE / BUYER', 'NOTIFY PARTY'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Gross KG', 'Packages', 'Measurement'],
      showAmountColumn: false,
    },
    bl: {
      sheetName: 'Bill of Lading',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 14, 12, 12, 16], // 9 columns
      partyHeaders: ['SHIPPER', 'CONSIGNEE', 'NOTIFY PARTY'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Unit price', 'Gross KG', 'Packages', 'Amount'],
      showAmountColumn: true,
    },
    gd: {
      sheetName: 'Goods Declaration',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 14, 12, 12, 16], // 9 columns
      partyHeaders: ['EXPORTER', 'CONSIGNEE', 'DECLARANT'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Unit price', 'Gross KG', 'Packages', 'Amount'],
      showAmountColumn: true,
    },
    do: {
      sheetName: 'Delivery Order',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 12, 12, 14], // 8 columns
      partyHeaders: ['SHIPPER', 'CONSIGNEE', 'NOTIFY PARTY'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Gross KG', 'Packages', 'Measurement'],
      showAmountColumn: false,
    },
    booking: {
      sheetName: 'Shipping Instructions',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 14, 12, 12, 16], // 9 columns
      partyHeaders: ['SHIPPER', 'CONSIGNEE', 'NOTIFY PARTY'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Unit price', 'Gross KG', 'Packages', 'Amount'],
      showAmountColumn: true,
    },
    origin: {
      sheetName: 'Certificate of Origin',
      orientation: 'portrait',
      colWidths: [6, 45, 15, 10, 10, 12, 12, 14], // 8 columns
      partyHeaders: ['EXPORTER', 'CONSIGNEE', 'NOTIFY PARTY'],
      tableHeaders: ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Gross KG', 'Packages', 'Measurement'],
      showAmountColumn: false,
    },
  };
  
  return configs[docType] || configs.commercial;
}

// Professional Excel Export using ExcelJS - handles all document types
async function exportExcelPro(d) {
  try {
    if (!globalThis.ExcelJS) {
      toast('ExcelJS library not loaded');
      return;
    }
    
    const co = db.company;
    const type = DOCS[d.type]?.title || d.type;
    
    // Document-specific configuration
    const config = getDocumentConfig(d.type);
    
    const workbook = new ExcelJS.Workbook();
    const styles = createStyles();
    const sheet = workbook.addWorksheet(config.sheetName || type, {
      pageSetup: {
        paperSize: 9, // A4
        orientation: config.orientation || 'portrait',
        margins: { left: 0.5, right: 0.5, top: 0.7, bottom: 0.7, header: 0.3, footer: 0.3 },
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        verticalCentered: false,
      },
      properties: { defaultRowHeight: 15 },
      views: [{ showGridLines: false, showRowColHeaders: false }],
    });
    
    // Set column widths
    config.colWidths.forEach((w, i) => sheet.getColumn(i + 1).width = w);
    
    let row = 1;
    const maxCol = config.colWidths.length;
    const lastColLetter = String.fromCharCode(64 + maxCol); // A=1, B=2, etc.
    const labelEndCol = Math.max(1, Math.floor(maxCol / 3));
    const valueStartCol = labelEndCol + 1;
    const labelEndLetter = String.fromCharCode(64 + labelEndCol);
    const valueStartLetter = String.fromCharCode(64 + valueStartCol);
    const getFullRange = (r) => `A${r}:${lastColLetter}${r}`;
    
    // ========================================================================
    // HEADER SECTION: Company name, address, contact (merged across all columns)
    // ========================================================================
    sheet.mergeCells(getFullRange(row));
    sheet.getCell(`A${row}`).value = co.name || 'Your Import & Export Company';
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
    
    if (co.ntn) {
      sheet.mergeCells(getFullRange(row));
      sheet.getCell(`A${row}`).value = `NTN: ${co.ntn}`;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 14;
      row++;
    }
    
    if (co.strn) {
      sheet.mergeCells(getFullRange(row));
      sheet.getCell(`A${row}`).value = `STRN: ${co.strn}`;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 14;
      row++;
    }
    
    row++; // Empty row
    
    // ========================================================================
    // DOCUMENT TITLE
    // ========================================================================
    sheet.mergeCells(getFullRange(row));
    sheet.getCell(`A${row}`).value = type.toUpperCase();
    sheet.getCell(`A${row}`).style = styles.title();
    sheet.getRow(row).height = 24;
    row++;
    
    // Reference, Date, Currency - centered
    const refItems = [
      { label: 'Ref:', value: d.number || '' },
      { label: 'Date:', value: d.date || '' },
      { label: 'Currency:', value: d.currency || 'USD' },
    ];
    
    refItems.forEach(item => {
      sheet.mergeCells(getFullRange(row));
      sheet.getCell(`A${row}`).value = `${item.label} ${item.value}`;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 16;
      row++;
    });
    
    row++; // Empty row
    
    // ========================================================================
    // PARTY SECTION: 2x2 grid for invoices, 3-column for other docs
    // ========================================================================
    const isInvoice = d.type === 'commercial' || d.type === 'proforma';
    
    const shipper = db.parties.find(x => x.id === d.shipper);
    const consignee = db.parties.find(x => x.id === d.consignee);
    const notify = db.parties.find(x => x.id === d.notify);
    
    const shipperText = formatPartyForExcel(shipper, d.manualShipper);
    const consigneeText = formatPartyForExcel(consignee, d.manualConsignee);
    const notifyText = formatPartyForExcel(notify, d.manualNotify);
    
    const colCount = maxCol;
    
    if (isInvoice) {
      // 2x2 grid: Row 1 = Shipper (left half) | Invoice Details (right half)
      //           Row 2 = Consignee (left half) | Import Party (right half)
      const halfCol = Math.floor(colCount / 2);
      const leftRange = { start: 1, end: halfCol };
      const rightRange = { start: halfCol + 1, end: colCount };
      const leftStart = String.fromCharCode(64 + leftRange.start);
      const leftEnd = String.fromCharCode(64 + leftRange.end);
      const rightStart = String.fromCharCode(64 + rightRange.start);
      const rightEnd = String.fromCharCode(64 + rightRange.end);
      
      // Row 1 headers
      sheet.getCell(`${leftStart}${row}`).value = 'SHIPPER / EXPORTER';
      sheet.getCell(`${leftStart}${row}`).style = styles.sectionHeader();
      sheet.mergeCells(`${leftStart}${row}:${leftEnd}${row}`);
      
      sheet.getCell(`${rightStart}${row}`).value = 'INVOICE DETAILS';
      sheet.getCell(`${rightStart}${row}`).style = styles.sectionHeader();
      sheet.mergeCells(`${rightStart}${row}:${rightEnd}${row}`);
      sheet.getRow(row).height = 20;
      row++;
      
      // Row 1 content
      const shipperLines = shipperText.split('\n');
      const invoiceLines = [
        d.number || '',
        d.countryOfExport || '',
        d.countryOfDestination || '',
        d.purposeOfExport || '',
        d.date || '',
      ];
      const maxLines1 = Math.max(shipperLines.length, invoiceLines.length, 6);
      
      for (let i = 0; i < maxLines1; i++) {
        const leftVal = shipperLines[i] || '';
        const rightVal = invoiceLines[i] || '';
        
        sheet.mergeCells(`${leftStart}${row}:${leftEnd}${row}`);
        sheet.getCell(`${leftStart}${row}`).value = leftVal;
        sheet.getCell(`${leftStart}${row}`).style = styles.tableCell(false);
        
        sheet.mergeCells(`${rightStart}${row}:${rightEnd}${row}`);
        sheet.getCell(`${rightStart}${row}`).value = rightVal;
        sheet.getCell(`${rightStart}${row}`).style = styles.tableCell(false);
        
        sheet.getRow(row).height = 16;
        row++;
      }
      
      row++; // spacer
      
      // Row 2 headers
      sheet.getCell(`${leftStart}${row}`).value = 'CONSIGNEE / BUYER';
      sheet.getCell(`${leftStart}${row}`).style = styles.sectionHeader();
      sheet.mergeCells(`${leftStart}${row}:${leftEnd}${row}`);
      
      sheet.getCell(`${rightStart}${row}`).value = 'IMPORT IF OTHER THAN CONSIGNEE';
      sheet.getCell(`${rightStart}${row}`).style = styles.sectionHeader();
      sheet.mergeCells(`${rightStart}${row}:${rightEnd}${row}`);
      sheet.getRow(row).height = 20;
      row++;
      
      // Row 2 content
      const consigneeLines = consigneeText.split('\n');
      const importLines = [
        d.name || '',
        d.country || '',
        d.address || '',
        d.taxId || '',
        d.regId || '',
        d.phone || '',
      ];
      const maxLines2 = Math.max(consigneeLines.length, importLines.length, 6);
      
      for (let i = 0; i < maxLines2; i++) {
        const leftVal = consigneeLines[i] || '';
        const rightVal = importLines[i] || '';
        
        sheet.mergeCells(`${leftStart}${row}:${leftEnd}${row}`);
        sheet.getCell(`${leftStart}${row}`).value = leftVal;
        sheet.getCell(`${leftStart}${row}`).style = styles.tableCell(false);
        
        sheet.mergeCells(`${rightStart}${row}:${rightEnd}${row}`);
        sheet.getCell(`${rightStart}${row}`).value = rightVal;
        sheet.getCell(`${rightStart}${row}`).style = styles.tableCell(false);
        
        sheet.getRow(row).height = 16;
        row++;
      }
      
    } else {
      // 3-column layout for other document types (Packing List, BL, GD, etc.)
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
    }
    
    row++; // Empty row
    
    // ========================================================================
    // SHIPPING INFORMATION TABLE (2-column label/value)
    // ========================================================================
    const shippingFields = [
      ['Shipment reference', d.reference],
      ['Vessel / voyage', `${d.vessel || ''} ${d.voyage || ''}`.trim()],
      ['Shipping line', d.shippingLine],
      ['Port of loading', d.pol],
      ['Port of discharge', d.pod],
      ['Place of delivery', d.delivery],
      ['ETD / ETA', `${d.etd || ''} / ${d.eta || ''}`.trim()],
      ['BL / booking', d.blNo],
      ['Container / type', `${d.container || ''} ${d.containerType || ''}`.trim()],
      ['Seal no.', d.seal],
      ['Packages', d.packages],
      ['Gross / net weight KG', `${d.grossWeight || ''} / ${d.netWeight || ''}`.trim()],
      ['Incoterm', d.incoterm],
      ['Payment terms', d.payment],
      ['Country of origin', d.country],
    ].filter(([, val]) => val);
    
    shippingFields.forEach(([label, value], idx) => {
      const isAlt = idx % 2 === 1;
      // Label column (first 1/3)
      sheet.mergeCells(`A${row}:${labelEndLetter}${row}`);
      sheet.getCell(`A${row}`).value = label;
      sheet.getCell(`A${row}`).style = styles.refLabel(isAlt);
      
      // Value column (remaining 2/3)
      sheet.mergeCells(`${valueStartLetter}${row}:${lastColLetter}${row}`);
      sheet.getCell(`${valueStartLetter}${row}`).value = value;
      sheet.getCell(`${valueStartLetter}${row}`).style = styles.refValue(isAlt);
      
      sheet.getRow(row).height = 16;
      row++;
    });
    
    row++; // Empty row
    
    // ========================================================================
    // PRODUCT TABLE
    // ========================================================================
    const lines = d.lines || [];
    if (lines.length > 0) {
      // Table headers from config
      const headers = config.tableHeaders || ['#', 'Description of goods', 'HS code', 'Qty', 'Unit', 'Unit price', 'Gross KG', 'Packages', 'Amount'];
      headers.forEach((h, i) => {
        const cell = sheet.getCell(row, i + 1);
        cell.value = h;
        cell.style = styles.tableHeader();
      });
      sheet.getRow(row).height = 22;
      row++;
      
      // Data rows
      lines.forEach((line, lineIdx) => {
        const isAlt = lineIdx % 2 === 1;
        const qty = N(line.qty);
        const unitPrice = N(line.unitPrice);
        const amount = qty * unitPrice;
        
        const showAmount = config.showAmountColumn !== false;
        const numCols = showAmount ? 9 : 8;
        
        // Build values array based on whether amount column is shown
        const values = [
          lineIdx + 1,                           // 0: #
          line.description || '',                // 1: Description
          line.hs || '',                         // 2: HS code
          qty,                                   // 3: Qty
          line.unit || 'PCS',                    // 4: Unit
        ];
        
        if (showAmount) {
          values.push(unitPrice);                // 5: Unit price
          values.push(N(line.weight));           // 6: Gross KG
          values.push(N(line.packages));         // 7: Packages
          values.push(amount);                   // 8: Amount
        } else {
          values.push(N(line.weight));           // 5: Gross KG
          values.push(N(line.packages));         // 6: Packages
          values.push(line.measurement || '');   // 7: Measurement
        }
        
        values.forEach((val, colIdx) => {
          const cell = sheet.getCell(row, colIdx + 1);
          cell.value = val;
          
          // Apply appropriate style based on column and config
          if (colIdx === 0) { // #
            cell.style = styles.tableCellCenter(isAlt);
          } else if (colIdx === 1) { // Description
            cell.style = styles.tableCell(isAlt);
          } else if (colIdx === 2) { // HS code
            cell.style = styles.tableCellCenter(isAlt);
          } else if (colIdx === 3) { // Qty
            cell.style = styles.tableCellCenter(isAlt);
            cell.numFmt = EXCEL_THEME.numberFormats.integer;
          } else if (colIdx === 4) { // Unit
            cell.style = styles.tableCellCenter(isAlt);
          } else if (showAmount) {
            if (colIdx === 5 || colIdx === numCols - 1) { // Unit price or Amount (last column)
              cell.style = styles.tableCellRight(isAlt);
              cell.numFmt = EXCEL_THEME.numberFormats.currency;
            } else if (colIdx === 6 || colIdx === 7) { // Gross KG, Packages
              cell.style = styles.tableCellCenter(isAlt);
              cell.numFmt = EXCEL_THEME.numberFormats.integer;
            }
          } else {
            if (colIdx === 5 || colIdx === 6) { // Gross KG, Packages
              cell.style = styles.tableCellCenter(isAlt);
              cell.numFmt = EXCEL_THEME.numberFormats.integer;
            } else if (colIdx === 7) { // Measurement
              cell.style = styles.tableCellCenter(isAlt);
            }
          }
        });
        
        sheet.getRow(row).height = 18;
        row++;
      });
      
      // Total row (only for documents with amount column)
      if (config.showAmountColumn !== false) {
        const total = lines.reduce((sum, line) => sum + N(line.qty) * N(line.unitPrice), 0);
        const numCols = headers.length;
        const amountCol = numCols; // Last column
        
        // Empty cells before "Total" - up to unit price column
        for (let i = 1; i <= numCols - 4; i++) {
          const cell = sheet.getCell(row, i);
          cell.style = styles.totalLabel();
          if (i === numCols - 4) cell.value = 'Total';
        }
        
        // Empty Gross KG, Packages
        for (let i = numCols - 3; i <= numCols - 1; i++) {
          sheet.getCell(row, i).style = styles.totalLabel();
        }
        
        // Total amount
        const totalCell = sheet.getCell(row, amountCol);
        totalCell.value = total;
        totalCell.style = styles.totalValue();
        // numFmt is already in the style
        
        sheet.getRow(row).height = 22;
        row++;
      }
    }
    
    row++; // Empty row
    
    // ========================================================================
    // DOCUMENT-TYPE SPECIAL SECTIONS
    // ========================================================================
    
    const typeSection = (title, rows) => {
      if (!rows.length) return;
      sheet.mergeCells(getFullRange(row));
      sheet.getCell(`A${row}`).value = title;
      sheet.getCell(`A${row}`).style = styles.sectionHeader();
      row++;
      rows.forEach(([label, value]) => {
        if (value === undefined || value === null || String(value) === '') return;
        sheet.mergeCells(`A${row}:${labelEndLetter}${row}`);
        sheet.getCell(`A${row}`).value = label;
        sheet.getCell(`A${row}`).style = styles.label();
        sheet.mergeCells(`${valueStartLetter}${row}:${lastColLetter}${row}`);
        sheet.getCell(`${valueStartLetter}${row}`).value = String(value);
        sheet.getCell(`${valueStartLetter}${row}`).style = styles.value();
        row++;
      });
      row++;
    };
    
    if (d.type === 'packing') {
      const tQty = lines.reduce((s, l) => s + N(l.qty), 0);
      const tWt = lines.reduce((s, l) => s + N(l.weight), 0);
      const tPk = lines.reduce((s, l) => s + N(l.packages), 0);
      typeSection('Packing Summary', [
        ['Total packages', tPk.toLocaleString('en-US')],
        ['Total quantity', tQty.toLocaleString('en-US')],
        ['Total gross weight (KG)', tWt.toLocaleString('en-US', { maximumFractionDigits: 3 })],
        ['Container / seal', [d.container, d.seal].filter(Boolean).join(' / ')],
      ]);
    }
    if (d.type === 'bl') {
      typeSection('Bill of Lading Details', [
        ['Freight terms', d.freightTerms],
        ['Number of originals', d.originals],
        ['Place of issue', d.placeOfIssue],
        ['Incoterm', d.incoterm],
        ['Total value (informational)', config.showAmountColumn !== false ? money(lines.reduce((s, l) => s + N(l.qty) * N(l.unitPrice), 0), d.currency) : ''],
      ]);
    }
    if (d.type === 'do') {
      typeSection('Delivery Order Details', [
        ['DO number', d.doNumber],
        ['Release / valid until', d.validUntil],
        ['Delivery agent / terminal', d.terminal],
        ['Received by (name / signature / date)', ''],
      ]);
    }
    if (d.type === 'gd') {
      typeSection('Goods Declaration Worksheet', [
        ['Declaration type', d.gdKind === 'import' ? 'Import GD (Form I)' : 'Export GD (Form E)'],
        ['GD reference', d.gdRef],
        ['Collectorate', d.collectorate],
        ['Customs agent / license', d.agent],
        ['NTN', d.ntn],
        ['STRN', d.strn],
        ['IGM / EGM', d.igm],
        ['Country of origin', d.originCountry],
        ['Assessable value (PKR)', d.assessable],
        ['Duty / taxes (PKR)', d.duty],
        ['Notice', 'Preliminary worksheet only - not a submitted or official WeBOC/PSW Goods Declaration.'],
      ]);
    }
    if (d.type === 'booking') {
      typeSection('Booking Instructions', [
        ['Vessel / voyage', [d.vessel, d.voyage].filter(Boolean).join(' / ')],
        ['Container / type', [d.container, d.containerType].filter(Boolean).join(' / ')],
        ['Seal', d.seal],
        ['Special instructions', d.remarks || ''],
      ]);
    }
    if (d.type === 'origin') {
      typeSection('Certification of Origin', [
        ['Origin criterion', d.originCriterion ? d.originCriterion.charAt(0) + ' - ' + (d.originCriterion === 'W' ? 'Wholly obtained in exporting country' : d.originCriterion === 'P' ? 'Processed / produced in exporting country' : 'Mixed origin') : ''],
        ['Certificate / application number', d.certificateNo],
        ['Issuing chamber', d.chamber],
        ['Declaration', 'We declare that the goods described originate in the country stated and that the details are true and correct.'],
      ]);
    }
    
    // ========================================================================
    // SIGNATURE & STAMP BOX
    // ========================================================================
    
    row += 2; // Empty rows
    const isCarrierAuthority = ['bl','gd','do','booking','origin'].includes(d.type);
    
    // Determine labels based on document type
    let leftLabel = 'AUTHORIZED SIGNATURE';
    let rightLabel = 'COMPANY STAMP';
    if (isCarrierAuthority) {
      leftLabel = 'AUTHORIZED SIGNATORY';
      rightLabel = 'CARRIER / AUTHORITY';
    }
    
    // Merge cells for the box - left half and right half
    const halfCol = Math.floor(maxCol / 2);
    const leftStart = String.fromCharCode(64 + 1);
    const leftEnd = String.fromCharCode(64 + halfCol);
    const rightStart = String.fromCharCode(64 + halfCol + 1);
    const rightEnd = String.fromCharCode(64 + maxCol);
    
    // Box header row
    sheet.getCell(`${leftStart}${row}`).value = leftLabel;
    sheet.getCell(`${leftStart}${row}`).style = styles.sectionHeader();
    sheet.mergeCells(`${leftStart}${row}:${leftEnd}${row}`);
    
    sheet.getCell(`${rightStart}${row}`).value = rightLabel;
    sheet.getCell(`${rightStart}${row}`).style = styles.sectionHeader();
    sheet.mergeCells(`${rightStart}${row}:${rightEnd}${row}`);
    sheet.getRow(row).height = 24;
    row++;
    
    // Empty rows for signature/stamp area
    for (let i = 0; i < 3; i++) {
      sheet.mergeCells(`${leftStart}${row}:${leftEnd}${row}`);
      sheet.getCell(`${leftStart}${row}`).style = styles.signatureLine();
      sheet.mergeCells(`${rightStart}${row}:${rightEnd}${row}`);
      sheet.getCell(`${rightStart}${row}`).style = styles.signatureLine();
      sheet.getRow(row).height = 18;
      row++;
    }
    
    // ========================================================================
    // TERMS & REMARKS
    // ========================================================================
    
    if (d.remarks) {
      sheet.mergeCells(getFullRange(row));
      sheet.getCell(`A${row}`).value = 'Terms & Remarks';
      sheet.getCell(`A${row}`).style = styles.label();
      row++;
      
      sheet.mergeCells(getFullRange(row));
      sheet.getCell(`A${row}`).value = d.remarks;
      sheet.getCell(`A${row}`).style = styles.remarks();
      sheet.getRow(row).height = 40;
      row++;
    }
    
    // Payment terms and country of origin (if not already in shipping info)
    if (d.payment && !shippingFields.some(([l]) => l === 'Payment terms')) {
      sheet.mergeCells(`A${row}:${labelEndLetter}${row}`);
      sheet.getCell(`A${row}`).value = 'Payment terms';
      sheet.getCell(`A${row}`).style = styles.label();
      sheet.mergeCells(`${valueStartLetter}${row}:${lastColLetter}${row}`);
      sheet.getCell(`${valueStartLetter}${row}`).value = d.payment;
      sheet.getCell(`${valueStartLetter}${row}`).style = styles.value();
      row++;
    }
    
    if (d.country && !shippingFields.some(([l]) => l === 'Country of origin')) {
      sheet.mergeCells(`A${row}:${labelEndLetter}${row}`);
      sheet.getCell(`A${row}`).value = 'Country of origin';
      sheet.getCell(`A${row}`).style = styles.label();
      sheet.mergeCells(`${valueStartLetter}${row}:${lastColLetter}${row}`);
      sheet.getCell(`${valueStartLetter}${row}`).value = d.country;
      sheet.getCell(`${valueStartLetter}${row}`).style = styles.value();
      row++;
    }
    
    // Set print area and repeated header rows
    const lastRow = row - 1;
    sheet.pageSetup.printArea = `A1:${lastColLetter}${lastRow}`;
    sheet.pageSetup.printTitlesRow = '1:5';
    
    // Generate buffer
    const buf = await workbook.xlsx.writeBuffer();
    const filename = (d.number || 'document').replace(/[^a-zA-Z0-9_-]/g, '_') + '.xlsx';
    download(filename, new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('Excel exported (Professional)');
  } catch (e) {
    console.error('Excel export failed:', e);
    toast('Excel export failed: ' + e.message);
  }
}

// Legacy exportExcel wrapper - now calls the professional version
async function exportExcel(d) {
  // Dispatch to appropriate Excel export based on document type
  switch (d.type) {
    case 'commercial':
    case 'proforma':
    case 'packing':
    case 'bl':
    case 'gd':
    case 'do':
    case 'booking':
    case 'origin':
      return exportExcelPro(d);
    default:
      return exportExcelPro(d);
  }
}

// ===== Per-document PDF engine (dedicated layouts per document type) =====
function pdfMakeKit(pdf,page,font,fontBold,rgb,pw,ph,margin){
  const INK=rgb(0.05,0.08,0.12),MUTE=rgb(0.40,0.45,0.50),GRID=rgb(0.58,0.63,0.68),LIGHT=rgb(0.94,0.96,0.97),HEADFILL=rgb(0.90,0.93,0.95),WHITE=rgb(1,1,1);
  const S=s=>String(s??'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201C\u201D]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/\u2192/g,'->').replace(/\u00A0/g,' ').replace(/[^\x00-\xFF]/g,'');
  const st={page,pn:1,y:ph-margin};
  const k={
    rgb,S,INK,MUTE,GRID,LIGHT,HEADFILL,WHITE,font,fontBold,st_code:'CF',
    get page(){return st.page},get y(){return st.y},set y(v){st.y=v},get pn(){return st.pn},get margin(){return margin},get pw(){return pw},get ph(){return ph},
    hex(h){const n=parseInt(h,16);return rgb(((n>>16)&255)/255,((n>>8)&255)/255,(n&255)/255)},
    fw(t,sz,b){return (b?fontBold:font).widthOfTextAtSize(S(t),sz)},
    space(n){st.y-=n},
    abs(t,x,y,{size=8.5,bold=false,color=INK,align='left'}={}){let px=x;const w=(bold?fontBold:font).widthOfTextAtSize(S(t),size);if(align==='center')px=x-w/2;else if(align==='right')px=x-w;st.page.drawText(S(t),{x:px,y,size,font:bold?fontBold:font,color});return y-size},
    at(t,x,{size=8.5,bold=false,color=INK,align='left'}={}){st.y=this.abs(t,x,st.y,{size,bold,color,align});return st.y},
    fit(t,maxW,size=8,bold=false){t=S(t);const f=bold?fontBold:font;if(f.widthOfTextAtSize(t,size)<=maxW)return t;for(let i=t.length;i>0;i--){const c=t.slice(0,i)+'..';if(f.widthOfTextAtSize(c,size)<=maxW)return c}return '..'},
    wrap(t,maxW,size=8,bold=false){t=S(t);const f=bold?fontBold:font;const out=[];for(const raw of String(t).split('\n')){let line='';for(const w of raw.split(/\s+/)){const test=line?line+' '+w:w;if(f.widthOfTextAtSize(test,size)<=maxW)line=test;else{if(line)out.push(line);line=w}}if(line)out.push(line)}return out.length?out:['']},
    box(x,y,w,h,{fill,line=GRID,lw=0.75}={}){st.page.drawRectangle({x,y,width:w,height:h,color:fill,borderColor:line,borderWidth:lw})},
    hline(x1,x2,y,{color=INK,lw=1}={}){st.page.drawLine({start:{x:x1,y},end:{x:x2,y},thickness:lw,color})},
    newPage(){this.pageFooter();st.page=pdf.addPage([pw,ph]);st.pn++;st.y=ph-margin},
    ensure(h){if(st.y-h<margin+26)this.newPage()},
    pageFooter(){const fy=margin-4;this.abs((this.st_code||'CF')+' · CargoFlow workspace document',margin,fy,{size:6.5,color:MUTE});this.abs('Preparation record only - not a certified original.',pw/2,fy,{size:6.5,color:MUTE,align:'center'});this.abs('Page '+st.pn,pw-margin,fy,{size:6.5,color:MUTE,align:'right'})},
    finish(){this.pageFooter()},
    head({title,subtitle,d,co,accentRgb}){
      const contentW=pw-2*margin
      let x=margin,y=st.y
      this.abs(this.fit(co.name,contentW*0.58,13,true),x,y,{size:13,bold:true});y-=15
      const coLines=[co.address,co.phone&&co.email?co.phone+' · '+co.email:(co.phone||co.email||''),co.ntn?'NTN: '+co.ntn:'',co.strn?'STRN: '+co.strn:''].filter(Boolean)
      for(const l of coLines.slice(0,4)){this.abs(this.fit(l,contentW*0.58,7.5),x,y,{size:7.5,color:MUTE});y-=9.5}
      let rx=margin+contentW,ry=st.y
      this.abs(title,rx,ry,{size:15,bold:true,color:accentRgb,align:'right'});ry-=13
      if(subtitle){this.abs(this.fit(subtitle,contentW*0.5,7.5),rx,ry,{size:7.5,color:MUTE,align:'right'});ry-=9.5}
      const meta=[['No. ',d.number],['Date ',d.date||today()],['Currency ',d.currency||'USD']].filter(m=>m[1])
      for(const [lbl,val] of meta){this.abs(lbl+val,rx,ry,{size:8,bold:true,align:'right'});ry-=10}
      st.y=Math.min(y,ry)-4
      this.hline(margin,margin+contentW,st.y,{color:accentRgb,lw:2.2});st.y-=16
      return st.y
    },
    partyBox(x,y,w,title,lines,accentRgb,{minH=64,size=8}={}){
      const titleH=13,innerW=w-10
      const wrapped=[];for(const l of (lines&&lines.length?lines:['—']))wrapped.push(...this.wrap(l,innerW,size))
      const h=Math.max(minH,titleH+4+wrapped.length*(size+3)+8)
      this.box(x,y-h,w,h)
      this.box(x,y-13,w,13,{fill:accentRgb,line:accentRgb})
      this.abs(this.fit(title,w-8,7.5,true),x+5,y-9.5,{size:7.5,bold:true,color:WHITE})
      let ty=y-13-11
      for(const l of wrapped){this.abs(l,x+5,ty,{size});ty-=size+3}
      return h
    },
    kvTable(x,y,w,pairs,{labelW=120,size=8,rowH=14,title=null}={}){
      const rows=pairs.filter(p=>p[1]!==undefined&&p[1]!==null&&String(p[1]).length)
      if(!rows.length)return y
      if(title){this.box(x,y-rowH,w,rowH,{fill:LIGHT});this.abs(this.fit(title,w-8,8,true),x+5,y-rowH+4,{size:8,bold:true});y-=rowH}
      for(const [lbl,val] of rows){
        if(y-rowH<margin+26)this.newPage()
        const wrapped=this.wrap(val,w-labelW-10,size)
        const hh=Math.max(rowH,wrapped.length*(size+3)+7)
        this.box(x,y-hh,labelW,hh);this.box(x+labelW,y-hh,w-labelW,hh)
        this.abs(this.fit(lbl,labelW-8,size,true),x+4,y-hh+4,{size,bold:true})
        let vy=y-hh+4
        for(const wl of wrapped){this.abs(wl,x+labelW+5,vy,{size});vy-=size+3}
        y-=hh
      }
      return y
    },
    table(x,widths,header,rows,{size=7.5,rowH=14,aligns=[],wrapCols=[],headerFill=null,title=null}={}){
      const contentW=widths.reduce((a,b)=>a+b,0)
      let firstPage=true
      const drawHead=()=>{
        if(title&&firstPage){this.box(x,st.y-rowH,contentW,rowH,{fill:LIGHT});this.abs(this.fit(title,contentW-8,8,true),x+5,st.y-rowH+4,{size:8,bold:true});st.y-=rowH}
        let cx=x
        header.forEach((h,i)=>{this.box(cx,st.y-rowH,widths[i],rowH,{fill:headerFill||HEADFILL});this.abs(this.fit(h,widths[i]-4,size,true),cx+3,st.y-rowH+4.5,{size,bold:true});cx+=widths[i]})
        st.y-=rowH
      }
      drawHead()
      rows.forEach(r=>{
        const cells=r.map((c,i)=>{
          const txt=String(c??'')
          return wrapCols.includes(i)?this.wrap(txt,widths[i]-6,size):[this.fit(txt,widths[i]-6,size)]
        })
        const maxLines=Math.max(...cells.map(c=>c.length))
        const hh=Math.max(rowH,maxLines*(size+2.6)+6)
        if(st.y-hh<margin+26){this.newPage();firstPage=false;drawHead()}
        let cx=x
        cells.forEach((lines,i)=>{
          this.box(cx,st.y-hh,widths[i],hh)
          const a=aligns[i]||'left'
          let ty=st.y-hh+4.5
          for(const wl of lines){
            let px=cx+3
            if(a==='center')px=cx+(widths[i]-this.fw(wl,size))/2
            else if(a==='right')px=cx+widths[i]-3-this.fw(wl,size)
            this.abs(wl,px,ty,{size});ty+=size+2.6
          }
          cx+=widths[i]
        })
        st.y-=hh
      })
      return st.y
    },
    tableTotal(labelW,label,value,{size=8,accentRgb=null}={}){
      const contentW=pw-2*margin,hh=16
      if(st.y-hh<margin+26)this.newPage()
      this.box(margin,st.y-hh,labelW,hh,{fill:LIGHT})
      this.abs(label,margin+6,st.y-hh+5,{size,bold:true})
      this.box(margin+labelW,st.y-hh,contentW-labelW,hh,{fill:accentRgb||LIGHT})
      this.abs(String(value),margin+contentW-6,st.y-hh+5,{size,bold:true,align:'right',color:accentRgb?WHITE:INK})
      st.y-=hh
      return st.y
    },
    signatures(cols,{lineGap=26,size=8}={}){
      const contentW=pw-2*margin
      const colW=contentW/cols.length
      const rows=Math.max(...cols.map(c=>c.fields.length))
      const hh=rows*lineGap+22
      if(st.y-hh<margin+26)this.newPage()
      const y0=st.y
      cols.forEach((c,ci)=>{
        const x=margin+ci*colW
        this.abs(c.caption,x,y0-10,{size,bold:true})
        let ty=y0-10-lineGap
        for(const f of c.fields){if(String(f??'').length)this.abs(this.fit(f,colW-24,7.5),x,ty,{size:7.5,color:MUTE});ty-=lineGap}
        this.hline(x+4,x+colW-24,ty+10,{color:INK,lw:0.8})
      })
      st.y=y0-hh
      return st.y
    },
    // New professional signature/stamp box
    signatureStampBox({leftLabel='AUTHORIZED SIGNATURE',rightLabel='COMPANY STAMP',height=80}={}){
      const contentW=pw-2*margin
      const colW=contentW/2
      let h=height
      // Keep the signature block on the current page whenever it can fit with a
      // modest height reduction (min 54pt). Only start a new page when there is
      // genuinely no room left.
      if(st.y-h<margin+26){
        const avail=st.y-(margin+26)
        if(avail>=54)h=Math.min(height,Math.max(54,avail))
        else this.newPage()
      }
      const y0=st.y
      const boxY=y0-h
      // Outer border
      this.box(margin,boxY,contentW,h,{line:INK,lw:1.5})
      // Vertical divider
      this.hline(margin+colW,margin+colW,y0,{color:INK,lw:1})
      // Left column
      this.abs(leftLabel,margin+colW/2,y0-14,{size:9,bold:true,align:'center',color:INK})
      this.hline(margin+4,margin+colW-4,boxY+20,{color:INK,lw:0.8})
      // Right column
      this.abs(rightLabel,margin+colW+colW/2,y0-14,{size:9,bold:true,align:'center',color:INK})
      this.hline(margin+colW+4,margin+contentW-4,boxY+20,{color:INK,lw:0.8})
      st.y=boxY-8
      return st.y
    },
    noteBox(text,{title=null,size=8}={}){
      const contentW=pw-2*margin
      const lines=this.wrap(text,contentW-16,size)
      const titleH = title ? 13 : 0
      const bodyH = lines.length * (size + 3)
      const innerPadding = 8
      const hh = titleH + bodyH + innerPadding * 2 + 6
      if(st.y-hh<margin+26)this.newPage()
      this.box(margin,st.y-hh,contentW,hh)
      let ty=st.y-innerPadding
      if(title){this.abs(title,margin+8,ty,{size,bold:true});ty-=titleH}
      for(const l of lines){this.abs(l,margin+8,ty,{size});ty-=size+3}
      st.y-=hh+6
      return st.y
    }
  }
  return k
}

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

  // Professional signature & stamp box
  k.signatureStampBox({leftLabel:'AUTHORIZED SIGNATURE',rightLabel:'COMPANY STAMP',height:80})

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
  k.signatureStampBox({leftLabel:'AUTHORIZED SIGNATURE',rightLabel:'COMPANY STAMP',height:80})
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

  k.table(k.margin,[120,W-120],['Field','Value'],shipFieldRows(d).concat([['Freight terms',d.freightTerms],['Number of originals',d.originals],['Place of issue',d.placeOfIssue]]),{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL9,['#','Description','HS code','Qty','Unit','Unit price','Gross KG','Pkgs','Amount'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,N(l.unitPrice).toFixed(2),l.weight,l.packages,(N(l.qty)*N(l.unitPrice)).toFixed(2)]),
      {size:7,rowH:12,aligns:['center','left','center','center','center','right','center','center','right'],wrapCols:[1]})
  }
  k.y-=6

  const lineTotal=(d.lines||[]).reduce((n,l)=>n+N(l.qty)*N(l.unitPrice),0)
  const totalStr=k.S(d.currency||'USD')+' '+N(lineTotal).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
  k.tableTotal(W-140,'Total value (informational)',totalStr,{accentRgb:A})
  k.y-=10

  k.noteBox(d.remarks||'—',{title:'Terms & Remarks'})
  k.signatureStampBox({leftLabel:'AUTHORIZED SIGNATORY',rightLabel:'CARRIER / AUTHORITY',height:80})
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
  k.signatureStampBox({leftLabel:'AUTHORIZED SIGNATORY',rightLabel:'CARRIER / AUTHORITY',height:80})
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

  const gdRows=[['Declaration type',d.gdKind==='import'?'Import GD (Form I)':'Export GD (Form E)'],['GD reference',d.gdRef],['Collectorate',d.collectorate],['Agent / license',d.agent],['Importer NTN',d.ntn],['STRN',d.strn],['IGM / EGM',d.igm],['Country of origin',d.originCountry],['Assessable value PKR',d.assessable],['Duty / taxes PKR',d.duty]].filter(r=>r[1])
  k.table(k.margin,[120,W-120],['Field','Value'],gdRows,{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL9,['#','Description','HS code','Qty','Unit','Unit price','Gross KG','Pkgs','Amount'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,N(l.unitPrice).toFixed(2),l.weight,l.packages,(N(l.qty)*N(l.unitPrice)).toFixed(2)]),
      {size:7,rowH:12,aligns:['center','left','center','center','center','right','center','center','right'],wrapCols:[1]})
  }
  k.y-=6

  k.noteBox('This is a preliminary customs worksheet, not a submitted or official WeBOC/PSW Goods Declaration. Actual fields and rules must be checked against the sample GD and customs requirements.',{title:'NOTICE'})
  k.signatureStampBox({leftLabel:'AUTHORIZED SIGNATORY',rightLabel:'CARRIER / AUTHORITY',height:80})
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
  k.signatureStampBox({leftLabel:'AUTHORIZED SIGNATORY',rightLabel:'CARRIER / AUTHORITY',height:80})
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

  k.table(k.margin,[120,W-120],['Field','Value'],shipFieldRows(d).concat([['Origin criterion',d.originCriterion],['Certificate / application no.',d.certificateNo],['Issuing chamber',d.chamber]]),{size:7.5,rowH:14})
  k.y-=6

  if((d.lines||[]).length){
    k.table(k.margin,COL8,['#','Description','HS code','Qty','Unit','Gross KG','Pkgs','Measurement'],
      d.lines.map((l,i)=>[i+1,l.description,l.hs,l.qty,l.unit,l.weight,l.packages,l.measurement||'']),
      {size:7,rowH:12,aligns:['center','left','center','center','center','center','center','center'],wrapCols:[1]})
  }
  k.y-=6

  k.noteBox('This worksheet is for reference only. An official Certificate of Origin must be obtained from the authorized chamber of commerce.',{title:'NOTICE'})
  k.signatureStampBox({leftLabel:'AUTHORIZED SIGNATORY',rightLabel:'CARRIER / AUTHORITY',height:80})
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
  k.signatureStampBox({leftLabel:'AUTHORIZED SIGNATORY',rightLabel:'CARRIER / AUTHORITY',height:80})
  k.finish()
}

// Dispatcher
const RENDERERS={commercial:renderInvoice,proforma:renderInvoice,packing:renderPacking,bl:renderBL,do:renderDO,gd:renderGD,booking:renderBooking,origin:renderOrigin}
function renderPDF(d,pdf,k,co){return (RENDERERS[d.type]||renderGeneric)(pdf,k,d,co)}

async function exportPDF(d){
  try{
    if(!globalThis.PDFLib){toast('PDF library not loaded');return}
    const {PDFDocument,StandardFonts,rgb}=globalThis.PDFLib
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica)
    const fontBold=await pdf.embedFont(StandardFonts.HelveticaBold)
    const page=pdf.addPage([595.28,841.89])
    const k=pdfMakeKit(pdf,page,font,fontBold,rgb,595.28,841.89,36)
    const co=db.company
    renderPDF(d,pdf,k,co)
    const pdfBytes=await pdf.save()
    const filename=(d.number||'document').replace(/[^a-zA-Z0-9_-]/g,'_')+'.pdf'
    download(filename,new Blob([pdfBytes],{type:'application/pdf'}),'application/pdf')
    toast('PDF exported (dedicated layout)')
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
      ['Cargo volume (m³)',N(f.volume)>0?N(f.volume).toLocaleString():'—'],
      ['Chargeable weight (kg)',N(f.chargeWeight)>0?N(f.chargeWeight).toLocaleString():'—'],
      ['Linked shipment',f.calcShipment?((db.shipments.find(x=>x.id===f.calcShipment)||{}).ref||'—'):'—'],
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
    // Margin scenario table (10/20/30% + target)
    const unitC=N(f.qty)>0?converted/N(f.qty):0
    const scen=[10,20,30,marginPct].filter((m,i,a)=>m>0&&a.indexOf(m)===i).sort((a,b)=>a-b)
    const priceAt=m=>m>0&&m<100?unitC/(1-m/100):0
    const scenRows=scen.map(m=>[m+' gross margin'+(m===marginPct?' (target)':''),money(priceAt(m),f.reportCurrency)+' / unit',money(priceAt(m)*N(f.qty),f.reportCurrency)+' total'])
    let sW=[200,150,(width-2*margin-350)]
    page=pdf.addPage([595.28,841.89]);y=height-margin
    drawText('MARGIN SCENARIOS',margin,y,9,true,rgb(0.04,0.4,0.5));y-=16
    sW.forEach((w,i)=>{page.drawRectangle({x:margin+sW.slice(0,i).reduce((a,b)=>a+b,0),y:y-cellH,width:w,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(['Scenario','Selling price','Revenue at '+N(f.qty).toLocaleString()+' units'][i],margin+sW.slice(0,i).reduce((a,b)=>a+b,0)+3,y-10,8,true)})
    y-=cellH
    scenRows.forEach(row=>{if(y<margin+cellH){page=pdf.addPage([595.28,841.89]);y=height-margin}
      sW.forEach((w,i)=>{page.drawRectangle({x:margin+sW.slice(0,i).reduce((a,b)=>a+b,0),y:y-cellH,width:w,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5});drawText(String(row[i]),margin+sW.slice(0,i).reduce((a,b)=>a+b,0)+3,y-10,8)})
      y-=cellH})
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

// Professional Freight Calculator Excel Export using ExcelJS
async function exportFreightExcel(){
  try{
    if(!globalThis.ExcelJS){toast('ExcelJS library not loaded');return}
    const form=$('#freightForm'); if(!form)return
    const f=formData(form)
    const co=db.company
    
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Freight Calculator', {
      pageSetup: {
        paperSize: 9, orientation: 'portrait',
        margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      },
      views: [{ showGridLines: false }],
    });
    
    const styles = createStyles();
    
    // Column widths for 3-column layout
    sheet.getColumn(1).width = 40;
    sheet.getColumn(2).width = 25;
    sheet.getColumn(3).width = 15;
    
    let row = 1;
    
    // Company header
    sheet.mergeCells(`A${row}:C${row}`);
    sheet.getCell(`A${row}`).value = co.name || 'Your Import & Export Company';
    sheet.getCell(`A${row}`).style = styles.company();
    sheet.getRow(row).height = 28;
    row++;
    
    if (co.address) {
      sheet.mergeCells(`A${row}:C${row}`);
      sheet.getCell(`A${row}`).value = co.address;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 16;
      row++;
    }
    
    const contactLine = `${co.phone || ''} ${co.email || ''}`.trim();
    if (contactLine) {
      sheet.mergeCells(`A${row}:C${row}`);
      sheet.getCell(`A${row}`).value = contactLine;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 14;
      row++;
    }
    if (co.ntn) {
      sheet.mergeCells(`A${row}:C${row}`);
      sheet.getCell(`A${row}`).value = `NTN: ${co.ntn}`;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 14;
      row++;
    }
    row++;
    
    // Title
    sheet.mergeCells(`A${row}:C${row}`);
    sheet.getCell(`A${row}`).value = 'FREIGHT & LANDED COST CALCULATOR';
    sheet.getCell(`A${row}`).style = styles.title();
    sheet.getRow(row).height = 24;
    row += 2;
    
    // Input fields
    const fields = [
      ['Cost currency', f.costCurrency],
      ['Report currency', f.reportCurrency],
      ['Goods value', N(f.goodsValue)],
      ['Ocean / air freight', N(f.ocean)],
      ['Inland transport', N(f.inland)],
      ['Terminal / local charges', N(f.local)],
      ['Insurance', N(f.insurance)],
      ['Other charges', N(f.other)],
      ['Customs duty %', N(f.dutyPct)],
      ['Tax % (illustrative)', N(f.taxPct)],
      ['Total units', N(f.qty)],
      ['Cargo volume (m³)', N(f.volume) || ''],
      ['Chargeable weight (kg)', N(f.chargeWeight) || ''],
      ['Linked shipment', f.calcShipment ? ((db.shipments.find(x => x.id === f.calcShipment) || {}).ref || '') : ''],
      ['Target margin %', N(f.margin)],
      ['FX rate (1 cost = report)', N(f.fxRate)],
      ['Rate source', f.rateSource],
    ];
    
    fields.forEach(([label, val], idx) => {
      const isAlt = idx % 2 === 1;
      sheet.getCell(`A${row}`).value = label;
      sheet.getCell(`A${row}`).style = styles.refLabel(isAlt);
      
      sheet.mergeCells(`B${row}:C${row}`);
      sheet.getCell(`B${row}`).value = val;
      sheet.getCell(`B${row}`).style = styles.refValue(isAlt);
      
      if (typeof val === 'number') {
        sheet.getCell(`B${row}`).numFmt = EXCEL_THEME.numberFormats.currency;
      }
      sheet.getRow(row).height = 16;
      row++;
    });
    
    row++;
    
    // Calculations
    const base = N(f.goodsValue);
    const ship = N(f.ocean) + N(f.inland) + N(f.local) + N(f.insurance) + N(f.other);
    const duty = base * N(f.dutyPct) / 100;
    const tax = (base + ship + duty) * N(f.taxPct) / 100;
    const total = base + ship + duty + tax;
    const rate = f.costCurrency === f.reportCurrency ? 1 : N(f.fxRate);
    const converted = total * rate;
    const unit = N(f.qty) > 0 ? converted / N(f.qty) : 0;
    const marginPct = N(f.margin);
    const selling = marginPct < 100 ? unit / (1 - marginPct / 100) : 0;
    
    const costCurr = f.costCurrency;
    const reportCurr = f.reportCurrency;
    
    // Results header
    sheet.mergeCells(`A${row}:C${row}`);
    sheet.getCell(`A${row}`).value = 'RESULTS';
    sheet.getCell(`A${row}`).style = styles.sectionHeader();
    sheet.getRow(row).height = 20;
    row++;
    
    // Results table header
    ['Item', 'Value', 'Currency'].forEach((h, i) => {
      const cell = sheet.getCell(row, i + 1);
      cell.value = h;
      cell.style = styles.tableHeader();
    });
    sheet.getRow(row).height = 20;
    row++;
    
    const results = [
      ['Goods value', base, costCurr],
      ['Freight & other costs', ship, costCurr],
      ['Estimated duty', duty, costCurr],
      ['Illustrative tax', tax, costCurr],
      ['Total landed cost (cost currency)', total, costCurr],
      ['Converted total', converted, reportCurr],
      ['Landed cost per unit', unit, reportCurr],
      ['Selling price per unit at ' + marginPct + '% margin', selling, reportCurr],
    ];
    
    results.forEach(([item, val, curr], idx) => {
      const isAlt = idx % 2 === 1;
      sheet.getCell(`A${row}`).value = item;
      sheet.getCell(`A${row}`).style = styles.tableCell(isAlt);
      
      sheet.getCell(`B${row}`).value = val;
      const valStyle = styles.tableCellRight(isAlt);
      sheet.getCell(`B${row}`).style = valStyle;
      sheet.getCell(`B${row}`).numFmt = EXCEL_THEME.numberFormats.currency;
      
      sheet.getCell(`C${row}`).value = curr;
      sheet.getCell(`C${row}`).style = styles.tableCellCenter(isAlt);
      
      sheet.getRow(row).height = 18;
      row++;
    });
    
    // Margin scenarios (10/20/30% + target)
    const priceAt = m => m > 0 && m < 100 ? unit / (1 - m / 100) : 0;
    const scen = [10, 20, 30, marginPct].filter((m, i, a) => m > 0 && a.indexOf(m) === i).sort((a, b) => a - b);
    
    row++;
    sheet.mergeCells(`A${row}:C${row}`);
    sheet.getCell(`A${row}`).value = 'MARGIN SCENARIOS';
    sheet.getCell(`A${row}`).style = styles.sectionHeader();
    sheet.getRow(row).height = 20;
    row++;
    
    ['Scenario', 'Selling price / unit', 'Revenue at ' + N(f.qty).toLocaleString() + ' units'].forEach((h, i) => {
      const cell = sheet.getCell(row, i + 1);
      cell.value = h;
      cell.style = styles.tableHeader();
    });
    sheet.getRow(row).height = 20;
    row++;
    
    scen.forEach((m, idx) => {
      const isAlt = idx % 2 === 1;
      sheet.getCell(`A${row}`).value = m + '% gross margin' + (m === marginPct ? ' (target)' : '');
      sheet.getCell(`A${row}`).style = styles.tableCell(isAlt);
      sheet.getCell(`B${row}`).value = priceAt(m);
      sheet.getCell(`B${row}`).style = styles.tableCellRight(isAlt);
      sheet.getCell(`B${row}`).numFmt = EXCEL_THEME.numberFormats.currency;
      sheet.getCell(`C${row}`).value = priceAt(m) * N(f.qty);
      sheet.getCell(`C${row}`).style = styles.tableCellRight(isAlt);
      sheet.getCell(`C${row}`).numFmt = EXCEL_THEME.numberFormats.currency;
      sheet.getRow(row).height = 18;
      row++;
    });
    
    // Set print area    // Set print area
    sheet.pageSetup.printArea = `A1:C${row - 1}`;
    
    const buf = await workbook.xlsx.writeBuffer();
    download('freight-calculation-' + today() + '.xlsx', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('Excel exported (Professional)');
  }catch(e){
    console.error(e)
    toast('Excel export failed: ' + e.message)
  }
}

// ===== Currency Converter Export =====
const FX_MATRIX_BASES=['USD','EUR','GBP','CNY','AED','PKR'];
const FX_MATRIX_QUOTES=['USD','EUR','GBP','CNY','AED','PKR'];
function fxMatrixData(){return FX_MATRIX_BASES.map(b=>FX_MATRIX_QUOTES.map(q=>{if(b===q)return {rate:1,date:today(),same:true};let r=db.rates[b+'-'+q];return r?{rate:r.rate,date:r.date,source:r.source}:null}))}
function fxMatrixMarkup(){let m=fxMatrixData();return `<div class="card" style="margin-top:22px"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><div><h3>Reference rate matrix</h3><p class="soft">Saved reference rates between major trading currencies. Fetch the matrix online, or enter a manual pair in the converter above.</p></div><div class="form-actions" style="margin:0">${button('Fetch matrix rates','fxMatrixFetch','outline')}${button('Export matrix PDF','exportFxMatrixPdf','outline')}${button('Export matrix Excel','exportFxMatrixExcel','outline')}</div></div><div class="table-wrap"><table class="table"><thead><tr><th>Base ↓ / Quote →</th>${FX_MATRIX_QUOTES.map(q=>`<th>${q}</th>`).join('')}</tr></thead><tbody>${m.map((row,i)=>`<tr><td><b>${FX_MATRIX_BASES[i]}</b></td>${row.map((cell,j)=>{if(FX_MATRIX_BASES[i]===FX_MATRIX_QUOTES[j])return '<td class="center">—</td>';return cell?`<td>${cell.rate.toFixed(4)}<br><span class="soft">${esc(cell.date||'')}</span></td>`:'<td class="center"><span class="soft">Not saved</span></td>'}).join('')}</tr>`).join('')}</tbody></table></div><p class="soft">Matrix cells show 1 base unit = N quote units. Rates are reference data, not bank executable quotes.</p></div>`}
async function exportFxMatrixPdf(){
  try{
    if(!globalThis.PDFLib){toast('PDF library not loaded');return}
    const {PDFDocument,StandardFonts,rgb}=globalThis.PDFLib
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica),fontBold=await pdf.embedFont(StandardFonts.HelveticaBold)
    let page=pdf.addPage([595.28,841.89])
    const {width,height}=page.getSize(),margin=40
    let y=height-margin
    const sane=s=>String(s??'').replace(/[^\x00-\xFF]/g,'')
    const drawText=(t,x,yy,s=10,b=false,col=rgb(0.12,0.19,0.27))=>page.drawText(sane(t),{x,y:yy,size:s,font:b?fontBold:font,color:col})
    const co=db.company
    drawText(co.name,margin,y,13,true);y-=16
    if(co.address){drawText(co.address,margin,y,8.5);y-=12}
    drawText('FX REFERENCE RATE MATRIX',margin,y,14,true,rgb(0.04,0.4,0.5));y-=10
    drawText('Generated '+today()+' · Reference data, not bank executable quotes',margin,y,8,false,rgb(0.45,0.5,0.55));y-=18
    const m=fxMatrixData(),cellH=18,firstCol=90,cellW=(width-2*margin-firstCol)/FX_MATRIX_QUOTES.length
    drawText('Base ↓ / Quote →',margin,y-cellH+6,8,true);FX_MATRIX_QUOTES.forEach((q,j)=>drawText(q,margin+firstCol+j*cellW+cellW/2,y-cellH+6,8,true,'center'===0?rgb(0,0,0):rgb(0.12,0.19,0.27)))
    y-=cellH
    m.forEach((row,i)=>{
      if(y<margin+cellH*2){page=pdf.addPage([595.28,841.89]);y=height-margin}
      page.drawRectangle({x:margin,y:y-cellH,width:firstCol,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
      drawText(FX_MATRIX_BASES[i],margin+5,y-cellH+6,8,true)
      row.forEach((cell,j)=>{
        page.drawRectangle({x:margin+firstCol+j*cellW,y:y-cellH,width:cellW,height:cellH,borderColor:rgb(0.8,0.85,0.87),borderWidth:0.5})
        if(cell)drawText(cell.rate>=1000?cell.rate.toFixed(0):cell.rate.toFixed(4),margin+firstCol+j*cellW+4,y-cellH+6,8)
      })
      y-=cellH
    })
    drawText('Matrix cells show 1 base unit = N quote units. Rate date is the latest saved reference rate per pair.',margin,y-14,7.5,false,rgb(0.45,0.5,0.55))
    download('fx-rate-matrix-'+today()+'.pdf',new Blob([await pdf.save()],{type:'application/pdf'}),'application/pdf')
    toast('Rate matrix PDF exported')
  }catch(e){console.error(e);toast('PDF export failed: '+e.message)}
}
async function exportFxMatrixExcel(){
  try{
    const ExcelJS=globalThis.ExcelJS;if(!ExcelJS){toast('Excel library not loaded');return}
    const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet('Rate Matrix')
    const m=fxMatrixData()
    ws.columns=[{width:22},...FX_MATRIX_QUOTES.map(()=>({width:16}))]
    ws.mergeCells(1,1,1,FX_MATRIX_QUOTES.length+1)
    ws.getCell(1,1).value=(db.company.name||'CargoFlow')+' — FX Reference Rate Matrix ('+today()+')'
    ws.getCell(1,1).font={bold:true,size:13}
    ws.getRow(3).values=['Base \ Quote',...FX_MATRIX_QUOTES]
    ws.getRow(3).font={bold:true}
    m.forEach((row,i)=>{
      let vals=[FX_MATRIX_BASES[i],...row.map(cell=>cell?Number(cell.rate):null)]
      let r=ws.getRow(4+i);r.values=vals
      r.getCell(1).font={bold:true}
      for(let j=2;j<=FX_MATRIX_QUOTES.length+1;j++)r.getCell(j).numFmt='0.0000'
    })
    ws.getRow(4+FX_MATRIX_BASES.length+2).getCell(1).value='Matrix cells show 1 base unit = N quote units. Reference data, not bank executable quotes.'
    const buf=await wb.xlsx.writeBuffer()
    download('fx-rate-matrix-'+today()+'.xlsx',new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    toast('Rate matrix Excel exported')
  }catch(e){console.error(e);toast('Excel export failed: '+e.message)}
}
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

// Professional Currency Converter Excel Export using ExcelJS
async function exportFxExcel(){
  try{
    if(!globalThis.ExcelJS){toast('ExcelJS library not loaded');return}
    const from=$('#f_fromCur')?.value||'USD',to=$('#f_toCur')?.value||'PKR',amount=N($('#f_fxAmount')?.value)
    const r=fxNow?.base===from&&fxNow?.quote===to?fxNow:db.rates[from+'-'+to]
    if(!r){toast('No rate available for this pair');return}
    const co=db.company
    
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Currency Conversion', {
      pageSetup: {
        paperSize: 9, orientation: 'portrait',
        margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      },
      views: [{ showGridLines: false }],
    });
    
    const styles = createStyles();
    
    sheet.getColumn(1).width = 40;
    sheet.getColumn(2).width = 25;
    sheet.getColumn(3).width = 15;
    
    let row = 1;
    
    // Company header
    sheet.mergeCells(`A${row}:C${row}`);
    sheet.getCell(`A${row}`).value = co.name || 'Your Import & Export Company';
    sheet.getCell(`A${row}`).style = styles.company();
    sheet.getRow(row).height = 28;
    row++;
    
    if (co.address) {
      sheet.mergeCells(`A${row}:C${row}`);
      sheet.getCell(`A${row}`).value = co.address;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 16;
      row++;
    }
    const contactLine = `${co.phone || ''} ${co.email || ''}`.trim();
    if (contactLine) {
      sheet.mergeCells(`A${row}:C${row}`);
      sheet.getCell(`A${row}`).value = contactLine;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 14;
      row++;
    }
    row++;
    
    // Title
    sheet.mergeCells(`A${row}:C${row}`);
    sheet.getCell(`A${row}`).value = 'CURRENCY CONVERSION';
    sheet.getCell(`A${row}`).style = styles.title();
    sheet.getRow(row).height = 24;
    row += 2;
    
    const fields = [
      ['From currency', from],
      ['To currency', to],
      ['Amount', amount],
      ['Exchange rate', r.rate],
      ['Rate date', r.date],
      ['Rate source', r.source + (r.offline ? ' · Offline fallback' : '')],
      ['Converted amount', amount * r.rate],
    ];
    
    fields.forEach(([label, val], idx) => {
      const isAlt = idx % 2 === 1;
      sheet.getCell(`A${row}`).value = label;
      sheet.getCell(`A${row}`).style = styles.refLabel(isAlt);
      
      sheet.mergeCells(`B${row}:C${row}`);
      sheet.getCell(`B${row}`).value = val;
      sheet.getCell(`B${row}`).style = styles.refValue(isAlt);
      
      if (typeof val === 'number') {
        sheet.getCell(`B${row}`).numFmt = EXCEL_THEME.numberFormats.currency;
      }
      sheet.getRow(row).height = 16;
      row++;
    });
    
    sheet.pageSetup.printArea = `A1:C${row - 1}`;
    
    const buf = await workbook.xlsx.writeBuffer();
    download('fx-conversion-' + from + '-' + to + '-' + today() + '.xlsx', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('Excel exported (Professional)');
  }catch(e){
    console.error(e)
    toast('Excel export failed: ' + e.message)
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
      const vals=[idx+1,sane(p.description.slice(0,80)),sane(p.hs_code||p.hs||''),p.unit||'PCS',N(p.default_price||p.price).toFixed(2),p.currency||'USD']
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

// Professional Product Library Excel Export using ExcelJS
async function exportProductsExcel(){
  try{
    if(!globalThis.ExcelJS){toast('ExcelJS library not loaded');return}
    const co=db.company
    
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Product Library', {
      pageSetup: {
        paperSize: 9, orientation: 'landscape',
        margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      },
      views: [{ showGridLines: false }],
    });
    
    const styles = createStyles();
    
    // Column widths
    sheet.getColumn(1).width = 6;   // #
    sheet.getColumn(2).width = 60;  // Description
    sheet.getColumn(3).width = 18;  // HS/PCT
    sheet.getColumn(4).width = 12;  // Unit
    sheet.getColumn(5).width = 18;  // Default Price
    sheet.getColumn(6).width = 12;  // Currency
    sheet.getColumn(7).width = 40;  // Notes
    
    let row = 1;
    
    // Company header
    sheet.mergeCells(`A${row}:G${row}`);
    sheet.getCell(`A${row}`).value = co.name || 'Your Import & Export Company';
    sheet.getCell(`A${row}`).style = styles.company();
    sheet.getRow(row).height = 28;
    row++;
    
    if (co.address) {
      sheet.mergeCells(`A${row}:G${row}`);
      sheet.getCell(`A${row}`).value = co.address;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 16;
      row++;
    }
    const contactLine = `${co.phone || ''} ${co.email || ''}`.trim();
    if (contactLine) {
      sheet.mergeCells(`A${row}:G${row}`);
      sheet.getCell(`A${row}`).value = contactLine;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 14;
      row++;
    }
    row++;
    
    // Title
    sheet.mergeCells(`A${row}:G${row}`);
    sheet.getCell(`A${row}`).value = 'PRODUCT LIBRARY';
    sheet.getCell(`A${row}`).style = styles.title();
    sheet.getRow(row).height = 24;
    row += 2;
    
    // Table headers
    const headers = ['#', 'Description', 'HS/PCT', 'Unit', 'Default Price', 'Currency', 'Notes'];
    headers.forEach((h, i) => {
      const cell = sheet.getCell(row, i + 1);
      cell.value = h;
      cell.style = styles.tableHeader();
    });
    sheet.getRow(row).height = 22;
    row++;
    
    // Data rows
    db.products.forEach((p, idx) => {
      const isAlt = idx % 2 === 1;
      
      const values = [
        idx + 1,
        p.description || '',
        p.hs_code || p.hs || '',
        p.unit || 'PCS',
        N(p.default_price || p.price),
        p.currency || 'USD',
        p.notes || '',
      ];
      
      values.forEach((val, colIdx) => {
        const cell = sheet.getCell(row, colIdx + 1);
        cell.value = val;
        
        if (colIdx === 0) { // #
          cell.style = styles.tableCellCenter(isAlt);
        } else if (colIdx === 1 || colIdx === 6) { // Description, Notes
          cell.style = styles.tableCell(isAlt);
        } else if (colIdx === 2 || colIdx === 3 || colIdx === 5) { // HS, Unit, Currency
          cell.style = styles.tableCellCenter(isAlt);
        } else if (colIdx === 4) { // Price
          cell.style = styles.tableCellRight(isAlt);
          cell.numFmt = EXCEL_THEME.numberFormats.currency;
        }
      });
      
      sheet.getRow(row).height = 18;
      row++;
    });
    
    sheet.pageSetup.printArea = `A1:G${row - 1}`;
    
    const buf = await workbook.xlsx.writeBuffer();
    download('product-library-' + today() + '.xlsx', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('Excel exported (Professional)');
  }catch(e){
    console.error(e)
    toast('Excel export failed: ' + e.message)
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

// Professional Party Directory Excel Export using ExcelJS
async function exportPartiesExcel(){
  try{
    if(!globalThis.ExcelJS){toast('ExcelJS library not loaded');return}
    const co=db.company
    
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Party Directory', {
      pageSetup: {
        paperSize: 9, orientation: 'landscape',
        margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      },
      views: [{ showGridLines: false }],
    });
    
    const styles = createStyles();
    
    // Column widths
    sheet.getColumn(1).width = 6;   // #
    sheet.getColumn(2).width = 35;  // Company
    sheet.getColumn(3).width = 18;  // Role
    sheet.getColumn(4).width = 35;  // Address
    sheet.getColumn(5).width = 15;  // City
    sheet.getColumn(6).width = 15;  // Country
    sheet.getColumn(7).width = 20;  // Contact
    sheet.getColumn(8).width = 18;  // Phone
    sheet.getColumn(9).width = 25;  // Email
    sheet.getColumn(10).width = 18; // Tax/NTN
    sheet.getColumn(11).width = 30; // Notes
    
    let row = 1;
    
    // Company header
    sheet.mergeCells(`A${row}:K${row}`);
    sheet.getCell(`A${row}`).value = co.name || 'Your Import & Export Company';
    sheet.getCell(`A${row}`).style = styles.company();
    sheet.getRow(row).height = 28;
    row++;
    
    if (co.address) {
      sheet.mergeCells(`A${row}:K${row}`);
      sheet.getCell(`A${row}`).value = co.address;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 16;
      row++;
    }
    const contactLine = `${co.phone || ''} ${co.email || ''}`.trim();
    if (contactLine) {
      sheet.mergeCells(`A${row}:K${row}`);
      sheet.getCell(`A${row}`).value = contactLine;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 14;
      row++;
    }
    row++;
    
    // Title
    sheet.mergeCells(`A${row}:K${row}`);
    sheet.getCell(`A${row}`).value = 'PARTY DIRECTORY';
    sheet.getCell(`A${row}`).style = styles.title();
    sheet.getRow(row).height = 24;
    row += 2;
    
    // Table headers
    const headers = ['#', 'Company', 'Role', 'Address', 'City', 'Country', 'Contact', 'Phone', 'Email', 'Tax/NTN', 'Notes'];
    headers.forEach((h, i) => {
      const cell = sheet.getCell(row, i + 1);
      cell.value = h;
      cell.style = styles.tableHeader();
    });
    sheet.getRow(row).height = 22;
    row++;
    
    // Data rows
    db.parties.forEach((p, idx) => {
      const isAlt = idx % 2 === 1;
      
      const values = [
        idx + 1,
        p.name || '',
        p.role || 'Any',
        p.address || '',
        p.city || '',
        p.country || '',
        p.contact_person || p.contact || '',
        p.phone || '',
        p.email || '',
        p.tax_registration || p.tax || '',
        p.notes || '',
      ];
      
      values.forEach((val, colIdx) => {
        const cell = sheet.getCell(row, colIdx + 1);
        cell.value = val;
        
        if (colIdx === 0) { // #
          cell.style = styles.tableCellCenter(isAlt);
        } else {
          cell.style = styles.tableCell(isAlt);
        }
      });
      
      sheet.getRow(row).height = 18;
      row++;
    });
    
    sheet.pageSetup.printArea = `A1:K${row - 1}`;
    
    const buf = await workbook.xlsx.writeBuffer();
    download('party-directory-' + today() + '.xlsx', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('Excel exported (Professional)');
  }catch(e){
    console.error(e)
    toast('Excel export failed: ' + e.message)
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

// Professional Shipment Register Excel Export using ExcelJS
async function exportShipmentsExcel(){
  try{
    if(!globalThis.ExcelJS){toast('ExcelJS library not loaded');return}
    const co=db.company
    
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Shipment Register', {
      pageSetup: {
        paperSize: 9, orientation: 'landscape',
        margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      },
      views: [{ showGridLines: false }],
    });
    
    const styles = createStyles();
    
    // Column widths for 19 columns
    const colWidths = [6, 18, 20, 15, 15, 15, 12, 12, 12, 18, 25, 25, 25, 15, 12, 12, 10, 30, 30];
    colWidths.forEach((w, i) => sheet.getColumn(i + 1).width = w);
    
    let row = 1;
    
    // Company header
    sheet.mergeCells(`A${row}:S${row}`);
    sheet.getCell(`A${row}`).value = co.name || 'Your Import & Export Company';
    sheet.getCell(`A${row}`).style = styles.company();
    sheet.getRow(row).height = 28;
    row++;
    
    if (co.address) {
      sheet.mergeCells(`A${row}:S${row}`);
      sheet.getCell(`A${row}`).value = co.address;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 16;
      row++;
    }
    const contactLine = `${co.phone || ''} ${co.email || ''}`.trim();
    if (contactLine) {
      sheet.mergeCells(`A${row}:S${row}`);
      sheet.getCell(`A${row}`).value = contactLine;
      sheet.getCell(`A${row}`).style = styles.companySmall();
      sheet.getRow(row).height = 14;
      row++;
    }
    row++;
    
    // Title
    sheet.mergeCells(`A${row}:S${row}`);
    sheet.getCell(`A${row}`).value = 'SHIPMENT REGISTER';
    sheet.getCell(`A${row}`).style = styles.title();
    sheet.getRow(row).height = 24;
    row += 2;
    
    // Table headers
    const headers = ['#', 'Reference', 'Vessel', 'Voyage', 'POL', 'POD', 'ETD', 'ETA', 'Status', 'Container', 'Shipper', 'Consignee', 'Notify', 'Container Type', 'Gross KG', 'Net KG', 'Packages', 'Goods', 'Notes'];
    headers.forEach((h, i) => {
      const cell = sheet.getCell(row, i + 1);
      cell.value = h;
      cell.style = styles.tableHeader();
    });
    sheet.getRow(row).height = 22;
    row++;
    
    // Data rows (reversed - newest first)
    db.shipments.slice().reverse().forEach((s, idx) => {
      const isAlt = idx % 2 === 1;
      const shipper = db.parties.find(x => x.id === s.shipper)?.name || '';
      const consignee = db.parties.find(x => x.id === s.consignee)?.name || '';
      const notify = db.parties.find(x => x.id === s.notify)?.name || '';
      
      const values = [
        idx + 1,
        s.ref || '',
        s.vessel || '',
        s.voyage || '',
        s.pol || '',
        s.pod || '',
        s.etd || '',
        s.eta || '',
        s.status || 'Planning',
        s.container || '',
        shipper,
        consignee,
        notify,
        s.containerType || '',
        N(s.grossWeight),
        N(s.netWeight),
        N(s.packages),
        s.goods || '',
        s.notes || '',
      ];
      
      values.forEach((val, colIdx) => {
        const cell = sheet.getCell(row, colIdx + 1);
        cell.value = val;
        
        if (colIdx === 0) { // #
          cell.style = styles.tableCellCenter(isAlt);
        } else if (colIdx === 13 || colIdx === 14 || colIdx === 15 || colIdx === 16) { // Gross, Net, Packages
          cell.style = styles.tableCellRight(isAlt);
          cell.numFmt = EXCEL_THEME.numberFormats.integer;
        } else {
          cell.style = styles.tableCell(isAlt);
        }
      });
      
      sheet.getRow(row).height = 18;
      row++;
    });
    
    sheet.pageSetup.printArea = `A1:S${row - 1}`;
    
    const buf = await workbook.xlsx.writeBuffer();
    download('shipment-register-' + today() + '.xlsx', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('Excel exported (Professional)');
  }catch(e){
    console.error(e)
    toast('Excel export failed: ' + e.message)
  }
}

function freight(){return `${title('Freight & landed cost calculator','Calculate the full shipment cost and estimated selling margin.',button('Open exchange rates','goFx','outline'))}<div class="two-col"><div class="card"><h3>Shipment cost inputs</h3><p class="soft">Enter amounts in the chosen cost currency. Convert the final total using the published FX rate or your custom rate.</p><form id="freightForm"><div class="form-grid">${sel('Link to shipment (optional)','calcShipment',[['','— None — linked calculation —'],...db.shipments.slice().reverse().map(s=>[s.id,(s.ref||'Untitled')+' · '+(s.pol||'?')+' → '+(s.pod||'?')])],'','','data-change="calcShipment"')}${currencySel('costCurrency','USD','Cost currency')}${currencySel('reportCurrency','PKR','Report in')}${field('Goods value','goodsValue',10000,'number','min="0" step="0.01"')}${field('Ocean / air freight','ocean',1200,'number','min="0" step="0.01"')}${field('Inland transport','inland',250,'number','min="0" step="0.01"')}${field('Terminal / local charges','local',300,'number','min="0" step="0.01"')}${field('Insurance','insurance',75,'number','min="0" step="0.01"')}${field('Other charges','other',0,'number','min="0" step="0.01"')}${field('Cargo volume (m³)','volume',0,'number','min="0" step="0.01"')}${field('Chargeable weight (kg)','chargeWeight',0,'number','min="0" step="0.01"')}${field('Customs duty %','dutyPct',5,'number','min="0" step="0.01"')}${field('Tax % (illustrative)','taxPct',18,'number','min="0" step="0.01"')}${field('Total number of units','qty',100,'number','min="0" step="1"')}${field('Target gross margin %','margin',20,'number','min="0" max="99.99" step="0.01"')}${field('Exchange rate (1 cost = report)','fxRate',1,'number','min="0.0000001" step="any"')}${sel('Rate source','rateSource',[['auto','Latest available reference rate'],['manual','Manual / bank rate']],'auto')}</div><div class="form-actions">${button('Fetch latest rate','getFreightRate','ghost')}${button('Save calculation','saveCalc','outline')}${button('Export PDF','exportFreightPdf','outline')}${button('Export Excel','exportFreightExcel','outline')}</div><div class="field-help" id="freightRateInfo">Rates are reference data, not bank executable quotes. Tax calculations are illustrative and not customs advice.</div></form></div><div class="stack"><div class="card" id="freightResult"><h3>Cost breakdown</h3><div class="muted">Enter amounts to calculate.</div></div><div class="hint warning">Pakistan customs duties, sales tax and additional levies depend on HS/PCT classification, valuation, exemptions and current rules. This is an estimator, not a declaration or official tax assessment.</div></div></div>`}
function freightCalc(f){let base=N(f.goodsValue),ship=N(f.ocean)+N(f.inland)+N(f.local)+N(f.insurance)+N(f.other),duty=base*N(f.dutyPct)/100,tax=(base+ship+duty)*N(f.taxPct)/100,total=base+ship+duty+tax,rate=f.costCurrency===f.reportCurrency?1:N(f.fxRate),converted=total*rate,unit=N(f.qty)>0?converted/N(f.qty):0,margin=N(f.margin);let at=m=>m>0&&m<100?unit/(1-m/100):0;let scenarios=[10,20,30,margin].filter((m,i,a)=>m>0&&a.indexOf(m)===i).sort((a,b)=>a-b);return {base,ship,duty,tax,total,rate,converted,unit,margin,scenarios,at,selling:at(margin),volume:N(f.volume),chargeWeight:N(f.chargeWeight),shipRef:f.calcShipment?(db.shipments.find(x=>x.id===f.calcShipment)||{}).ref:''}}
function calculateFreight(){let form=$('#freightForm');if(!form)return;let f=formData(form),r=freightCalc(f);$('#freightResult').innerHTML=`<h3>Estimated landed cost</h3><div class="rates-number">${money(r.converted,f.reportCurrency)}</div><div class="split-note">Estimated conversion at ${r.rate.toFixed(6)} ${f.reportCurrency} per ${f.costCurrency}${r.shipRef?' · Linked shipment: <b>'+esc(r.shipRef)+'</b>':''}</div><hr class="sep"><div class="totalrow"><span>Goods value</span><b>${money(r.base,f.costCurrency)}</b></div><div class="totalrow"><span>Freight & other costs</span><b>${money(r.ship,f.costCurrency)}</b></div><div class="totalrow"><span>Estimated duty</span><b>${money(r.duty,f.costCurrency)}</b></div><div class="totalrow"><span>Illustrative tax</span><b>${money(r.tax,f.costCurrency)}</b></div>${r.volume>0?`<div class="totalrow"><span>Cargo volume</span><b>${r.volume.toLocaleString()} m³</b></div>`:''}${r.chargeWeight>0?`<div class="totalrow"><span>Chargeable weight</span><b>${r.chargeWeight.toLocaleString()} kg</b></div>`:''}<hr class="sep"><div class="totalrow"><span>Landed cost per unit</span><b>${money(r.unit,f.reportCurrency)}</b></div><div class="totalrow"><span>Selling price per unit at ${r.margin}% gross margin</span><b>${money(r.selling,f.reportCurrency)}</b></div><h3 style="margin-top:14px">Margin scenarios</h3><div class="table-wrap"><table class="table"><thead><tr><th>Gross margin</th><th>Selling price / unit</th><th>Revenue on ${N(f.qty).toLocaleString()} units</th><th>Profit / unit</th></tr></thead><tbody>${r.scenarios.map(m=>`<tr><td><b>${m}%</b>${m===r.margin?' <span class="chip">target</span>':''}</td><td>${money(r.at(m),f.reportCurrency)}</td><td>${money(r.at(m)*N(f.qty),f.reportCurrency)}</td><td>${money(r.at(m)-r.unit,f.reportCurrency)}</td></tr>`).join('')}</tbody></table></div><p class="soft">Gross margin = (selling price − cost) ÷ selling price.</p>`}
function currency(){return `${title('Exchange rates','Latest published reference rates from the Frankfurter API.',button('Refresh rate','getRate'))}<div class="two-col"><section class="card"><h3>Currency converter</h3><p class="soft">Select a currency pair. An online lookup is attempted automatically, or you can use a saved/manual rate.</p><div class="form-grid">${currencySel('fromCur','USD','From')}${currencySel('toCur','PKR','To')}${field('Amount','fxAmount',1000,'number','min="0" step="0.01"')}${field('Manual rate override (optional)','manualRate','','number','step="any" min="0"')}</div><div class="form-actions">${button('Refresh online rate','getRate')}${button('Use entered rate','manualFx','outline')}${button('Export PDF','exportFxPdf','outline')}${button('Export Excel','exportFxExcel','outline')}</div></section><div class="stack"><div class="card"><div class="callout-label">Conversion result</div><div class="rates-number" id="fxValue">—</div><div class="muted" id="fxMeta">Choose a currency pair to begin.</div><hr class="sep"><div class="soft" id="fxSource">Reference rates may not change throughout the trading day. Banks and customs may quote different values.</div></div><div class="hint">Offline: the latest successfully saved rate is used when available. The rate date and source are always shown. Refresh may be unavailable during weekends or holidays.</div></div></div>${fxMatrixMarkup()}</div>`}
async function getRate(base,quote){if(base===quote)return {base,quote,rate:1,date:today(),source:'Same currency'};let key=base+'-'+quote;try{let ctrl=new AbortController, timer=setTimeout(()=>ctrl.abort(),9000);let res;try{res=await fetch(`https://api.frankfurter.dev/v2/rate/${encodeURIComponent(base)}/${encodeURIComponent(quote)}`,{signal:ctrl.signal,cache:'no-store'})}finally{clearTimeout(timer)}if(!res.ok)throw Error(`No reference rate for ${base}/${quote} (HTTP ${res.status})`);let data=await res.json();if(!(N(data.rate)>0))throw Error('Rate unavailable');let r={base,quote,rate:N(data.rate),date:data.date||today(),source:'Frankfurter reference rate'};db.rates[key]=r;markDirty();return r}catch(err){let cached=db.rates[key];if(cached)return {...cached,source:'Saved offline rate · '+cached.source,offline:true};throw err}}
let fxNow=null;
async function doFx(useManual=false){let from=$('#f_fromCur')?.value||'USD',to=$('#f_toCur')?.value||'PKR',amount=N($('#f_fxAmount')?.value),manual=N($('#f_manualRate')?.value);$('#fxMeta').textContent='Checking latest available rate…';try{let r;if(useManual){if(!(manual>0))return toast('Enter a positive manual exchange rate.');r={base:from,quote:to,rate:manual,date:today(),source:'Manual user entry'};db.rates[from+'-'+to]=r;markDirty()}else r=await getRate(from,to);fxNow=r;updateFxUI()}catch(e){$('#fxValue').textContent='Rate unavailable';$('#fxMeta').textContent=e.message+' · Enter a manual rate if needed.'}}
function updateFxUI(){if(!$('#fxValue'))return;let from=$('#f_fromCur').value,to=$('#f_toCur').value,amount=N($('#f_fxAmount').value);let r=fxNow?.base===from&&fxNow?.quote===to?fxNow:db.rates[from+'-'+to];$('#fxValue').textContent=r?money(amount*r.rate,to):'—';$('#fxMeta').textContent=r?`1 ${from} = ${r.rate.toFixed(6)} ${to} · Rate date: ${r.date}`:'No saved rate for this pair';$('#fxSource').textContent=r?`Source: ${r.source}${r.offline?' · Offline fallback':''}. Not a bank quote.`:'Connect to the internet and refresh, or enter your own rate.'}
function settings(){let c=db.company;return `${title('Company settings & backup','Customize document headers and keep a safe copy of your work.')}
<div class="two-col"><div class="card"><h3>Your company</h3><p class="soft">These details appear on printed and exported documents.</p><form id="companyForm"><div class="form-grid">${field('Company name','name',c.name,'text','required')}${field('Default currency','currency',c.currency)}${area('Company address','address',c.address,'span2')}${field('Email','email',c.email,'email')}${field('Phone','phone',c.phone)}${field('NTN','ntn',c.ntn)}${field('STRN','strn',c.strn)}</div><div class="form-actions">${button('Save company details','saveCompany')}</div></form></div><div class="stack"><div class="card"><h3>Backup your data</h3><p class="soft">Download your complete records as one JSON backup file. Import it later on any device signed in to your account to restore your records.</p><div class="form-actions">${button('Download backup JSON','exportBackup')}${button('Export parties CSV','exportParties','outline')}</div><hr class="sep"><div class="upload-field"><label for="importFile"><b>Restore from a backup</b></label><p class="soft">Restoring replaces the current local data. Export a backup first.</p><input id="importFile" type="file" accept=".json,application/json"></div></div><div class="hint warning"><b>Your data is private:</b> your workspace is linked to your CargoFlow account and protected by database access rules. Only you and authorised administrators (for payment verification and support) can access it. Avoid entering confidential documents on shared computers.</div><div class="card"><h3>Clear workspace data</h3><p class="soft">Permanently removes the records saved to your CargoFlow account.</p>${button('Clear all records','resetAll','danger')}</div></div></div>`}
function csvExport(){let cols=['name','role','address','city','country','contact','phone','email','tax','notes'];let rows=[cols.join(','),...db.parties.map(p=>cols.map(c=>'"'+String(p[c]||'').replaceAll('"','""')+'"').join(','))];download('cargoflow-parties.csv','\ufeff'+rows.join('\r\n'),'text/csv;charset=utf-8')}
function saveRecord(kind,form,pid){let val=formData(form);let old=db[kind].find(x=>x.id===pid);let rec={...old,...val,id:pid||id(),updated:new Date().toISOString()};if(old){db[kind][db[kind].findIndex(x=>x.id===pid)]=rec}else db[kind].push(rec);markDirty();toast('Saved successfully');return rec}
function getDocInput(){let form=$('#docForm');return {...formData(form),lines:$('#lineRows')?readLines():[]}}
async function saveDoc(mode){
  let f=$('#docForm');
  if(!f?.reportValidity())return;
  let data=getDocInput();
  
  // Calculate totals from line items for validation
  const lines = data.lines || [];
  const calcWeight = lines.reduce((sum, l) => sum + N(l.weight), 0);
  const calcPackages = lines.reduce((sum, l) => sum + N(l.packages), 0);
  const manualWeight = N(data.grossWeight || 0);
  const manualPackages = N(data.packages || 0);
  
  // Show warning if manual totals differ from calculated line totals
  const weightDiff = manualWeight > 0 ? Math.abs(manualWeight - calcWeight) : 0;
  const pkgDiff = manualPackages > 0 ? Math.abs(manualPackages - calcPackages) : 0;
  const weightWarn = manualWeight > 0 && weightDiff > 0.001;
  const pkgWarn = manualPackages > 0 && pkgDiff > 0.5;
  
  if (weightWarn || pkgWarn) {
    const confirmMsg = 'Warning: Manual shipment totals differ from calculated line item totals.\n\n' +
      (weightWarn ? `Gross weight: Manual ${manualWeight.toLocaleString()} kg vs Calculated ${calcWeight.toLocaleString()} kg (diff: ${weightDiff.toLocaleString()} kg)\n` : '') +
      (pkgWarn ? `Total packages: Manual ${manualPackages.toLocaleString()} vs Calculated ${calcPackages.toLocaleString()} (diff: ${pkgDiff.toLocaleString()})\n` : '') +
      '\nDo you want to proceed with the manual values (override)?';
    
    if (!modalConfirm(confirmMsg)) {
      return; // User cancelled
    }
  }
  
  await autoSavePartiesFromDocument(data);
  await autoSaveProductsFromDocument(data);
  let exists=db.documents.find(x=>x.id===editId),rec={...exists,...data,id:exists?.id||id(),updated:new Date().toISOString()};
  if(exists)db.documents[db.documents.findIndex(x=>x.id===editId)]=rec;else{db.documents.push(rec);db.counter++}
  markDirty();
  toast('Document saved');
  editId=rec.id;
  if(mode==='pdf')exportPDF(rec);
  else if(mode==='excel')exportExcel(rec);
  else if(mode)printDocument(rec);
  else{page='preview';render()}
}
function initDoc(type='commercial',shipId=''){docType=type;editId=null;sourceShipment=shipId;lines=[{description:'',hs:'',qty:1,unit:'PCS',unitPrice:0,weight:0,packages:0}];if(shipId){let s=db.shipments.find(x=>x.id===shipId);if(s?.goods)lines[0].description=s.goods}page='docForm';render()}
function editDocument(idv){let d=db.documents.find(x=>x.id===idv);if(!d)return;editId=d.id;docType=d.type;sourceShipment=d.shipment||'';lines=(d.lines||[]).map(l=>({...l}));page='docForm';render()}
function modalConfirm(message){return window.confirm(message)}

// ===== Cloud sync actions =====
const cloudAct = {
  async syncParties() { toast('Syncing parties…'); await syncParties(); render(); toast('Parties synced from cloud'); },
  async pushParties() { toast('Pushing parties to cloud…'); for (const p of db.parties) { if (p.id.startsWith('id')) { await PartyAPI.create(p); } } await syncParties(); render(); toast('Parties pushed to cloud'); },
  async syncProducts() { toast('Syncing products…'); await syncProducts(); render(); toast('Products synced from cloud'); },
  async pushProducts() { toast('Pushing products to cloud…'); for (const p of db.products) { if (p.id.startsWith('id')) { await ProductAPI.create(p); } } await syncProducts(); render(); toast('Products pushed to cloud'); },
  async toggleFavParty(btn) { const id=btn.dataset.id; const p=db.parties.find(x=>x.id===id); if(!p)return; p.is_favorite=!p.is_favorite; await PartyAPI.update(id, { is_favorite: p.is_favorite }); render(); },
  async toggleFavProduct(btn) { const id=btn.dataset.id; const p=db.products.find(x=>x.id===id); if(!p)return; p.is_favorite=!p.is_favorite; await ProductAPI.update(id, { is_favorite: p.is_favorite }); render(); },
  async deletePartyConfirm(btn) { if(!modalConfirm('Delete this party? Existing documents may no longer show its saved details.'))return; await PartyAPI.delete(btn.dataset.id); db.parties=db.parties.filter(p=>p.id!==btn.dataset.id); markDirty(); render(); },
  async deleteProductConfirm(btn) { if(!modalConfirm('Delete this product?'))return; await ProductAPI.delete(btn.dataset.id); db.products=db.products.filter(p=>p.id!==btn.dataset.id); markDirty(); render(); },
};

// Define act first, then merge cloud actions
const act={newShipment(){editId=null;page='shipmentForm';render()},goShipments(){switchPage('shipments')},editShipment(btn){editId=btn.dataset.id;page='shipmentForm';render()},deleteShipment(btn){if(!modalConfirm('Delete this shipment? Existing documents will remain.'))return;db.shipments=db.shipments.filter(s=>s.id!==btn.dataset.id);markDirty();render()},shipToDoc(btn){initDoc('commercial',btn.dataset.id)},saveShipment(){if(!$('#shipmentForm').reportValidity())return;saveRecord('shipments',$('#shipmentForm'),editId);switchPage('shipments')},newParty(){editId=null;page='partyForm';render()},editParty(btn){editId=btn.dataset.id;page='partyForm';render()},deleteParty(btn){if(!modalConfirm('Delete this party? Existing documents may no longer show its saved details.'))return;db.parties=db.parties.filter(p=>p.id!==btn.dataset.id);markDirty();render()},async saveParty(){if(!$('#partyForm').reportValidity())return;const form=$('#partyForm');const val=formData(form);if(editId){await PartyAPI.update(editId, val);}else{const res=await PartyAPI.create(val);if(res?.ok&&res.data)editId=res.data.id;}await syncParties();switchPage('parties')},goParties(){switchPage('parties')},newProduct(){editId=null;page='productForm';render()},editProduct(btn){editId=btn.dataset.id;page='productForm';render()},deleteProduct(btn){if(!modalConfirm('Delete this product?'))return;db.products=db.products.filter(p=>p.id!==btn.dataset.id);markDirty();render()},async saveProduct(){if(!$('#productForm').reportValidity())return;const form=$('#productForm');const val=formData(form);if(editId){await ProductAPI.update(editId, val);}else{const res=await ProductAPI.create(val);if(res?.ok&&res.data)editId=res.data.id;}await syncProducts();switchPage('products')},goProducts(){switchPage('products')},newDoc(btn){initDoc(btn?.dataset.type||'commercial')},editDoc(btn){editDocument(btn.dataset.id)},goDocs(){switchPage('documents')},deleteDoc(btn){if(!modalConfirm('Permanently delete this document?'))return;db.documents=db.documents.filter(d=>d.id!==btn.dataset.id);markDirty();render()},duplicateDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(!d)return;let cp={...structuredClone(d),id:id(),number:d.number+'-COPY',date:today(),updated:new Date().toISOString()};db.documents.push(cp);markDirty();toast('Document copy created');render()},saveDoc(){saveDoc(false)},savePrintDoc(){saveDoc(true)},savePdfDoc(){saveDoc('pdf')},saveExcelDoc(){saveDoc('excel')},printDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(d)printDocument(d)},pdfDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(d)exportPDF(d)},excelDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(d)exportExcel(d)},wordDoc(btn){let d=db.documents.find(x=>x.id===btn.dataset.id);if(d)wordDocument(d)},addLine(){lines=readLines();lines.push({description:'',hs:'',qty:1,unit:'PCS',unitPrice:0,weight:0,packages:0});$('#lineRows').innerHTML=lines.map(lineRow).join('');recalcLines()},removeLine(btn){lines=readLines();if(lines.length===1)return toast('At least one line is required.');lines.splice(N(btn.dataset.idx),1);$('#lineRows').innerHTML=lines.map(lineRow).join('');recalcLines()},module(btn){let t=btn.dataset.target;if(DOCS[t])initDoc(t);else switchPage(t)},scrollModules(){document.getElementById('moduleAnchor')?.scrollIntoView({behavior:'smooth'})},getRate(){doFx(false)},manualFx(){doFx(true)},goFx(){switchPage('currency')},async getFreightRate(){let form=$('#freightForm'),f=formData(form);let info=$('#freightRateInfo');info.textContent='Fetching latest published exchange rate…';try{let r=await getRate(f.costCurrency,f.reportCurrency);form.elements.fxRate.value=r.rate;form.elements.rateSource.value='auto';info.textContent=`${r.source}: 1 ${r.base} = ${r.rate.toFixed(6)} ${r.quote} · Date ${r.date}`;calculateFreight()}catch(e){info.textContent='Online rate unavailable: '+e.message+'. Enter a manual rate.';toast('Unable to fetch this currency pair')}},saveCalc(){let f=formData($('#freightForm'));if(N(f.fxRate)<=0)return toast('Enter a positive FX rate.');download('freight-calculation-'+today()+'.json',JSON.stringify({...f,created:today()},null,2),'application/json');toast('Calculation downloaded')},saveCompany(){if(!$('#companyForm').reportValidity())return;db.company=formData($('#companyForm'));markDirty();toast('Company information saved')},exportBackup(){download('cargoflow-backup-'+today()+'.json',JSON.stringify({...db,backupVersion:1,exportedAt:new Date().toISOString()},null,2),'application/json');toast('Backup downloaded')},exportParties(){csvExport()},exportFreightPdf(){exportFreightPdf()},exportFreightExcel(){exportFreightExcel()},exportFxPdf(){exportFxPdf()},exportFxExcel(){exportFxExcel()},exportFxMatrixPdf(){exportFxMatrixPdf()},exportFxMatrixExcel(){exportFxMatrixExcel()},async fxMatrixFetch(){toast('Fetching matrix rates…');let pairs=[];FX_MATRIX_BASES.forEach(b=>FX_MATRIX_QUOTES.forEach(q=>{if(b!==q)pairs.push([b,q])}));let ok=0;for(const [b,q] of pairs){try{await getRate(b,q);ok++}catch(e){}}toast('Matrix updated: '+ok+' of '+pairs.length+' pairs saved');render()},exportProductsPdf(){exportProductsPdf()},exportProductsExcel(){exportProductsExcel()},exportPartiesPdf(){exportPartiesPdf()},exportPartiesExcel(){exportPartiesExcel()},exportShipmentsPdf(){exportShipmentsPdf()},exportShipmentsExcel(){exportShipmentsExcel()},resetAll(){if(!modalConfirm('All saved information in your CargoFlow account will be deleted. Continue?'))return;if(!modalConfirm('Are you sure? This cannot be undone without a backup.'))return;localStorage.removeItem(KEY);db=structuredClone(starter);switchPage('dashboard');toast('Local workspace cleared')}};

// Merge cloud actions into act
Object.assign(act, cloudAct);

function updateNet(){updateSyncStatus()}
document.addEventListener('click',e=>{let btn=e.target.closest('[data-act]');if(btn){if(btn.closest('form')&&btn.tagName==='BUTTON')e.preventDefault();let action=act[btn.dataset.act];if(action)action(btn);return}let nav=e.target.closest('[data-page]');if(nav){switchPage(nav.dataset.page);return}});
document.addEventListener('change',async e=>{if(e.target.id==='importFile'){let f=e.target.files[0];if(!f)return;try{let d=JSON.parse(await f.text());if(!d||!Array.isArray(d.parties)||!Array.isArray(d.products)||!Array.isArray(d.documents)||!Array.isArray(d.shipments)||!d.company||typeof d.company!=='object')throw Error('Not a valid CargoFlow backup');if(!modalConfirm('Restore this file? Existing saved data in your CargoFlow account will be replaced.'))return;db={...structuredClone(starter),...d};markDirty();switchPage('dashboard');toast('Backup restored')}catch(err){toast('Import failed: '+err.message)}return}if(e.target.matches('.productPick')){let p=db.products.find(x=>x.id===e.target.value);if(p){let tr=e.target.closest('tr');for(let [k,v] of Object.entries({description:p.description,hs:p.hs_code||p.hs,unit:p.unit,unitPrice:p.default_price||p.price}))if(tr.querySelector(`[data-line="${k}"]`))tr.querySelector(`[data-line="${k}"]`).value=v||'';recalcLines()}return}if(e.target.matches('.partySelect')){await autoFillPartyFromDropdown(e.target, e.target.dataset.role);return}if(e.target.matches('[data-change="shipment"]')){let idv=e.target.value;if(!idv)return;let s=db.shipments.find(x=>x.id===idv);if(!s)return;let form=$('#docForm');for(let key of ['shipper','consignee','notify','vessel','voyage','shippingLine','pol','pod','delivery','etd','eta','blNo','container','seal','containerType','grossWeight','netWeight','packages','reference']){let el=form.elements[key];if(el)el.value=key==='reference'?s.ref||'':s[key]||''}toast('Shipment details filled into this document');return}if(e.target.matches('#f_fromCur,#f_toCur')){fxNow=null;updateFxUI();doFx(false)}if(e.target.matches('#f_costCurrency,#f_reportCurrency')){let f=$('#freightForm');if(f.elements.costCurrency.value===f.elements.reportCurrency.value)f.elements.fxRate.value=1;calculateFreight();if(f.elements.rateSource.value==='auto')act.getFreightRate()}if(e.target.matches('#f_rateSource')){if(e.target.value==='auto')act.getFreightRate()}
if(e.target.matches('[data-change="calcShipment"]')){let s=db.shipments.find(x=>x.id===e.target.value);if(s){let form=$('#freightForm');if(N(s.goodsValue)>0)form.elements.goodsValue.value=s.goodsValue;if(N(s.packages)>0)form.elements.qty.value=s.packages;if(N(s.volume)>0)form.elements.volume.value=s.volume;if(N(s.grossWeight)>0)form.elements.chargeWeight.value=s.grossWeight;calculateFreight();toast('Linked calculation to shipment '+(s.ref||'Untitled'))}return}});
document.addEventListener('input',e=>{if(e.target.closest('#lineRows')||e.target.matches('#docForm [name=currency]'))recalcLines();if(e.target.closest('#freightForm'))calculateFreight();if(e.target.matches('#f_fxAmount'))updateFxUI()});
$('#mobileMenu').addEventListener('click',()=>$('#sidebar').classList.toggle('open'));
$('#backupTop').addEventListener('click',act.exportBackup);
window.addEventListener('online',()=>{updateNet();if(syncState.dirty&&!syncState.saving&&!syncState.saveTimer)scheduleSave()});window.addEventListener('offline',updateNet);

// Last-chance save: if the tab closes with unsaved changes, hand them to the
// server via sendBeacon (fire-and-forget POST). Local cache is always current.
window.addEventListener('pagehide',()=>{
  if(!syncState.dirty||typeof navigator.sendBeacon!=='function')return;
  try{
    const payload=JSON.stringify({data:db});
    if(payload.length<=2*1024*1024){
      syncState.dirty=false;
      navigator.sendBeacon('/api/workspace',new Blob([payload],{type:'application/json'}));
    }
  }catch{}
});

// ===== Initialize: load from Supabase on startup =====
(async () => {
  await loadWorkspace();
  try { await syncParties(); } catch {}
  try { await syncProducts(); } catch {}
  if (syncState.cloudLoaded) {
    // Baseline: the cloud copy is what we just loaded — mark it as saved so we
    // only upload when something actually changes.
    syncState.lastSavedVersion = JSON.stringify(db);
  } else if (JSON.stringify(db) !== JSON.stringify(structuredClone(starter))) {
    // Workspace loaded from localStorage (offline start or new account) — push
    // local data to the cloud on the first sync cycle.
    markDirty();
  }
  initSyncStatus();
  render();
})();

updateNet();

// ===== Test hook (inert in production; only set globalThis.__CF_TEST_HOOK__=null before load to enable) =====
if(typeof globalThis!=='undefined'&&globalThis.__CF_TEST_HOOK__===null){
  globalThis.__CF_TEST_HOOK__={get db(){return db},set db(v){db=v},printDocument,exportBackup:act.exportBackup,exportPDF,exportExcelPro,exportExcel,exportFreightPdf,exportFreightExcel,exportFxPdf,exportFxExcel,exportFxMatrixPdf,exportFxMatrixExcel,exportPartiesPdf,exportPartiesExcel,exportProductsPdf,exportProductsExcel,exportShipmentsPdf,exportShipmentsExcel,csvExport,wordDocument,docMarkup,paperCSS,freightCalc,calculateFreight,DOCS,persist};
}
})();
