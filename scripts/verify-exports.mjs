// CargoFlow export verification harness.
// Loads src/workspace-app/assets/app.js in a vm sandbox with DOM stubs,
// drives every export function via globalThis.__CF_TEST_HOOK__, captures the
// produced Blobs, and validates PDFs (pdf-lib + zlib text extraction),
// spreadsheets (ExcelJS) and text artifacts. Samples land in docs/samples/.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const PDFLib = require('pdf-lib');
const ExcelJS = require('exceljs');
const { PDFDocument, PDFName, PDFArray, PDFRawStream } = PDFLib;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src/workspace-app/assets/app.js');
const SAMPLES = path.join(ROOT, 'docs/samples');
fs.mkdirSync(SAMPLES, { recursive: true });

const tick = (ms = 25) => new Promise(r => setTimeout(r, ms));
const T = s => String(s ?? '').replace(/\s+/g, ' ').toUpperCase();

// ---------- capture infrastructure ----------
const downloads = [];   // { filename, blob, mime }
const printWins = [];   // fake print windows with captured HTML
const toasts = [];
let pending = null;
let capSeq = 0;

function makeEl(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(), children: [], style: {}, dataset: {},
    value: '', textContent: '', innerHTML: '', files: [],
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false } },
    appendChild(c) { el.children.push(c); return c }, remove() {}, focus() {}, click() {},
    addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute() { return null },
    closest() { return null }, querySelector() { return null }, querySelectorAll() { return [] },
    reportValidity() { return true }, scrollIntoView() {},
  };
  Object.defineProperty(el, 'href', {
    set(v) { if (pending && v === pending.url) { downloads.push(pending); pending = null } el._href = v },
    get() { return el._href || '' },
  });
  Object.defineProperty(el, 'download', { set(v) { if (pending) pending.filename = v }, get() { return '' } });
  return el;
}

const els = new Map();
const elOf = key => { if (!els.has(key)) els.set(key, makeEl('div')); return els.get(key) };
const toastEl = elOf('#toast');
{
  let last = '';
  Object.defineProperty(toastEl, 'textContent', { set(v) { last = String(v); toasts.push(last) }, get() { return last } });
}

function fakeForm(values) {
  return {
    __cfForm: true, reportValidity() { return true }, style: {}, dataset: {},
    elements: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: String(v) }])),
  };
}

class FakeFormData {
  constructor(form) { this._m = new Map(); if (form && form.__cfForm && form.elements) for (const [k, v] of Object.entries(form.elements)) this._m.set(k, typeof v === 'object' && v && 'value' in v ? String(v.value) : String(v)); }
  append(k, v) { this._m.set(k, v) } set(k, v) { this._m.set(k, v) }
  get(k) { return this._m.get(k) ?? null } has(k) { return this._m.has(k) }
  delete(k) { this._m.delete(k) }
  *entries() { yield* this._m.entries() } *keys() { yield* this._m.keys() } *values() { yield* this._m.values() }
  forEach(fn, self) { for (const [k, v] of this._m) fn.call(self, v, k, this) }
  [Symbol.iterator]() { return this._m[Symbol.iterator]() }
}

const freightForm = fakeForm({
  calcShipment: '', costCurrency: 'USD', reportCurrency: 'PKR',
  goodsValue: '48200', ocean: '1200', inland: '250', local: '300', insurance: '75', other: '0',
  dutyPct: '5', taxPct: '17', qty: '850', margin: '25', fxRate: '278.5',
  volume: '24.5', chargeWeight: '12500',
});

const documentStub = {
  querySelector(sel) { return sel === '#freightForm' ? freightForm : elOf(sel) },
  querySelectorAll() { return [] },
  getElementById(id) { return elOf('#' + id) },
  createElement(tag) { return makeEl(tag) },
  addEventListener() {}, removeEventListener() {},
  body: elOf('body'), documentElement: elOf('html'), head: elOf('head'),
};

const windowStub = {
  open() { const w = { __html: '', print() {}, focus() {}, close() {}, onload: null, document: { open() {}, write(h) { w.__html += h }, close() {} } }; printWins.push(w); return w },
  addEventListener() {}, removeEventListener() {},
  location: { href: '' }, confirm: () => false, alert() {}, prompt() { return null },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
};

const localStorageStub = (() => { const m = new Map(); return {
  getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
  removeItem: k => m.delete(k), clear: () => m.clear(), key: i => [...m.keys()][i] ?? null,
  get length() { return m.size } } })();

// ---------- run app.js in this (Node) realm with stubbed browser globals ----------
// Executing via new Function (rather than a vm context) keeps every array/object
// literal app.js creates in the Node realm. That matters: pdf-lib validates
// arguments with `value instanceof Array/Object` and ExcelJS's row.values setter
// drops arrays from foreign realms — a vm sandbox would silently corrupt exports.
const g = globalThis;
const overrides = [
  ['__CF_TEST_HOOK__', null],
  ['document', documentStub],
  ['window', windowStub],
  ['location', { href: 'http://localhost:3000/', origin: 'http://localhost:3000' }],
  ['navigator', { onLine: true, language: 'en-US', userAgent: 'CargoFlow-Harness', platform: 'node' }],
  ['localStorage', localStorageStub],
  ['FormData', FakeFormData],
  ['URL', { createObjectURL(blob) { const url = 'blob:cf-' + (++capSeq); pending = { url, filename: null, blob, mime: blob?.type || '' }; return url }, revokeObjectURL() {} }],
  ['fetch', async () => ({ ok: false, status: 0, statusText: 'offline', json: async () => ({ ok: false }), text: async () => '', headers: { get: () => null } })],
  ['requestAnimationFrame', fn => setTimeout(fn, 16)],
  ['PDFLib', PDFLib], ['ExcelJS', ExcelJS],
  ['confirm', () => false], ['alert', () => {}], ['prompt', () => null],
];
const savedDesc = new Map();
for (const [k, v] of overrides) {
  savedDesc.set(k, Object.getOwnPropertyDescriptor(g, k));
  Object.defineProperty(g, k, { value: v, writable: true, configurable: true });
}
process.on('exit', () => { for (const [k, d] of savedDesc) { try { if (d) Object.defineProperty(g, k, d); else delete g[k]; } catch {} } });

new Function(fs.readFileSync(SRC, 'utf8'))();
await tick(60);
const H = g.__CF_TEST_HOOK__;
if (!H) { console.error('FATAL: test hook not installed'); process.exit(2) }

// ---------- seed data ----------
const LINES = [
  { description: 'Stainless steel kitchen sinks, single bowl, brushed finish', hs: '7324.1000', qty: 450, unit: 'PCS', unitPrice: 52, weight: 6750, packages: 450, measurement: '12.80' },
  { description: 'Stainless steel kitchen sinks, double bowl, brushed finish', hs: '7324.1000', qty: 400, unit: 'PCS', unitPrice: 68.5, weight: 5760, packages: 400, measurement: '11.72' },
];
const baseDoc = {
  currency: 'USD', date: '2026-11-30', shipper: 'p1', consignee: 'p2', notify: 'p3',
  vessel: 'MSC AURORA', voyage: '126W', shippingLine: 'MSC Mediterranean Shipping Company',
  pol: 'Karachi, Pakistan (PKKHI)', pod: 'Hamburg, Germany (DEHAM)', delivery: 'Berlin, Germany (inland)',
  etd: '2026-11-28', eta: '2026-12-18', countryOfExport: 'Pakistan', countryOfDestination: 'Germany',
  purposeOfExport: 'Commercial sale', incoterm: 'CIF Hamburg', payment: 'Irrevocable L/C at sight',
  country: 'Pakistan', signatoryName: 'Baseer Israr', signatoryTitle: 'Export Manager', signatoryDate: '2026-11-30',
  name: 'Nordsee Handels GmbH', address: 'Hafenstrasse 12, 20359 Hamburg', taxId: 'DE 812 345 678',
  regId: 'HRB 12345 B', phone: '+49 40 998 23451',
  lines: LINES.map(l => ({ ...l })),
  remarks: 'Goods packed in export-quality cartons on 20 pallets. Certificate of origin to follow by courier.',
};
const docs = {
  commercial: { ...baseDoc, id: 'd1', type: 'commercial', number: 'CI-2026-0007' },
  proforma: { ...baseDoc, id: 'd2', type: 'proforma', number: 'PI-2026-0008', date: '2026-11-20' },
  packing: { ...baseDoc, id: 'd3', type: 'packing', number: 'PL-2026-0009' },
  bl: { ...baseDoc, id: 'd4', type: 'bl', number: 'BL-2026-0010', freightTerms: 'Prepaid', originals: '3', placeOfIssue: 'Karachi, Pakistan' },
  gd: { ...baseDoc, id: 'd5', type: 'gd', number: 'GD-2026-0011', gdKind: 'export', gdRef: 'GD-KHI-88231', collectorate: 'Collectorate of Customs, Appraiser West, Karachi' },
  do: { ...baseDoc, id: 'd6', type: 'do', number: 'DO-2026-0012', doNumber: 'DO-2026-0512', validUntil: '2026-12-31', terminal: 'QICT Port Qasim, Karachi' },
  booking: { ...baseDoc, id: 'd7', type: 'booking', number: 'SI-2026-0013', container: '1 x 40HC MSCU 456789-0' },
  origin: { ...baseDoc, id: 'd8', type: 'origin', number: 'CO-2026-0014', originCriterion: 'W', certificateNo: 'COO-2026-0342', chamber: 'Karachi Chamber of Commerce & Industry' },
};

const rates = { rate: (r, d, s) => ({ rate: r, date: d, source: s }) };
const seed = {
  company: { name: 'Meridian Trading Company', address: 'Plot 25, Sector 15, Korangi Industrial Area, Karachi 74900, Pakistan', email: 'exports@meridiantrading.com.pk', phone: '+92 21 3506 1234', ntn: '4210234-7', strn: '3277876000136', currency: 'USD' },
  parties: [
    { id: 'p1', role: 'shipper', name: 'Meridian Trading Company', address: 'Plot 25, Sector 15, Korangi Industrial Area', city: 'Karachi', country: 'Pakistan', phone: '+92 21 3506 1234', email: 'exports@meridiantrading.com.pk', contact: 'Baseer Israr', contact_person: 'Baseer Israr', tax: '4210234-7', tax_registration: '4210234-7', notes: '' },
    { id: 'p2', role: 'consignee', name: 'Nordsee Handels GmbH', address: 'Hafenstrasse 12', city: 'Hamburg', country: 'Germany', phone: '+49 40 998 23451', email: 'import@nordsee-handels.de', contact: 'Klaus Werner', contact_person: 'Klaus Werner', tax: 'DE812345678', tax_registration: 'DE812345678' },
    { id: 'p3', role: 'notify', name: 'Translog Spedition GmbH', address: 'Am Hafen 3', city: 'Bremen', country: 'Germany', phone: '+49 421 555 0100', email: 'ops@translog.de', contact: 'Anna Meyer', contact_person: 'Anna Meyer' },
  ],
  products: [
    { id: 'pr1', description: 'Stainless steel kitchen sink - single bowl, brushed finish', hs_code: '7324.1000', unit: 'PCS', default_price: 52, currency: 'USD', is_favorite: true },
    { id: 'pr2', description: 'Stainless steel kitchen sink - double bowl, brushed finish', hs_code: '7324.1000', unit: 'PCS', default_price: 68.5, currency: 'USD', is_favorite: true },
  ],
  shipments: [{ id: 's1', ref: 'SHP-2026-014', vessel: 'MSC AURORA', voyage: '126W', pol: 'Karachi, Pakistan (PKKHI)', pod: 'Hamburg, Germany (DEHAM)', etd: '2026-11-28', eta: '2026-12-18', status: 'In transit', container: 'MSCU 456789-0', goods: 'Stainless steel kitchen sinks', packages: 850, grossWeight: 12500, volume: 24.5, goodsValue: 48200 }],
  documents: Object.values(docs),
  rates: {
    'USD-PKR': rates.rate(278.5, '2026-12-01', 'open.er-api.com'), 'USD-EUR': rates.rate(0.9214, '2026-12-01', 'open.er-api.com'),
    'USD-GBP': rates.rate(0.7852, '2026-12-01', 'open.er-api.com'), 'USD-CNY': rates.rate(7.2431, '2026-12-01', 'open.er-api.com'),
    'USD-AED': rates.rate(3.6725, '2026-12-01', 'open.er-api.com'), 'EUR-USD': rates.rate(1.0853, '2026-12-01', 'open.er-api.com'),
    'EUR-PKR': rates.rate(256.62, '2026-12-01', 'open.er-api.com'), 'EUR-GBP': rates.rate(0.8521, '2026-12-01', 'open.er-api.com'),
    'EUR-CNY': rates.rate(7.8615, '2026-12-01', 'open.er-api.com'), 'GBP-USD': rates.rate(1.2735, '2026-12-01', 'open.er-api.com'),
    'GBP-PKR': rates.rate(354.65, '2026-12-01', 'open.er-api.com'), 'GBP-EUR': rates.rate(1.1736, '2026-12-01', 'open.er-api.com'),
    'CNY-USD': rates.rate(0.1381, '2026-12-01', 'open.er-api.com'), 'CNY-PKR': rates.rate(38.45, '2026-12-01', 'open.er-api.com'),
    'AED-USD': rates.rate(0.2723, '2026-12-01', 'open.er-api.com'), 'AED-PKR': rates.rate(75.85, '2026-12-01', 'open.er-api.com'),
    'PKR-USD': rates.rate(0.00359, '2026-12-01', 'open.er-api.com'), 'PKR-AED': rates.rate(0.01318, '2026-12-01', 'open.er-api.com'),
    'PKR-CNY': rates.rate(0.02601, '2026-12-01', 'open.er-api.com'), 'PKR-EUR': rates.rate(0.0039, '2026-12-01', 'open.er-api.com'),
  },
  settings: {}, counter: 15,
};
H.db = seed;
await tick(30);

// ---------- extraction helpers ----------
function decodePdfStr(s) {
  return s.replace(/\\([nrtbf()\\]|x[0-9A-Fa-f]{2}|[0-7]{1,3})/g, (m, g) => {
    if (g[0] === 'x') return String.fromCharCode(parseInt(g.slice(1), 16));
    if (/^[0-7]+$/.test(g)) return String.fromCharCode(parseInt(g, 8));
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' })[g] ?? g;
  });
}
function hexDec(h) {
  const clean = h.replace(/\s+/g, '');
  let out = '';
  for (let i = 0; i + 1 < clean.length; i += 2) out += String.fromCharCode(parseInt(clean.substr(i, 2), 16));
  return out;
}
async function extractPdfText(bytes) {
  let doc;
  try { doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }) } catch { return '' }
  let text = '';
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    let buf;
    try {
      const filter = obj.dict.lookup(PDFName.of('Filter'));
      const names = filter instanceof PDFArray ? filter.asArray().map(x => String(filter.context.lookup(x))) : [String(filter ?? '')];
      buf = names.includes('/FlateDecode') ? zlib.inflateSync(Buffer.from(obj.contents)) : Buffer.from(obj.contents);
    } catch { continue }
    const s = buf.toString('latin1');
    for (const m of s.matchAll(/<([0-9A-Fa-f\s]*)>\s*T[jJ]/g)) text += hexDec(m[1]) + ' ';
    for (const m of s.matchAll(/\(((?:\\.|[^\\()])*)\)\s*T[jJ]/g)) text += decodePdfStr(m[1]) + ' ';
    for (const m of s.matchAll(/\[((?:\\.|[^\]])*)\]\s*TJ/g)) {
      for (const t of m[1].matchAll(/<([0-9A-Fa-f\s]*)>|\(((?:\\.|[^\\()])*)\)/g)) text += t[1] !== undefined ? hexDec(t[1]) : decodePdfStr(t[2]);
      text += ' ';
    }
  }
  return text.replace(/\s+/g, ' ').trim();
}
async function extractXlsx(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const sheets = {};
  for (const ws of wb.worksheets) {
    let t = '';
    ws.eachRow(row => row.eachCell({ includeEmpty: false }, cell => {
      const v = cell.value;
      if (v == null) return;
      if (typeof v === 'object' && v.richText) t += v.richText.map(r => r.text).join('') + ' | ';
      else if (typeof v === 'object' && v.result !== undefined) t += String(v.result) + ' | ';
      else if (typeof v === 'object' && v.text) t += String(v.text) + ' | ';
      else if (typeof v !== 'object') t += String(v) + ' | ';
    }));
    sheets[ws.name] = T(t);
  }
  return { sheetNames: wb.worksheets.map(w => w.name), sheets, text: T(Object.values(sheets).join(' ')) };
}

// ---------- result bookkeeping ----------
const results = [];
async function capture(fn) {
  const before = downloads.length;
  await fn();
  await tick(30);
  const items = downloads.slice(before);
  if (items.length === 0) throw new Error('no download captured. toasts: ' + toasts.slice(-3).join(' | '));
  return items[items.length - 1];
}
async function run(label, fn) {
  try { results.push({ label, ok: true, ...(await fn()) }) }
  catch (e) { results.push({ label, ok: false, error: e.message }) }
}
async function checkPdf(bytes, needles, minPages = 1) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPageCount();
  const { width, height } = doc.getPage(0).getSize();
  const text = T(await extractPdfText(bytes));
  return { pages, width, height, checks: [...needles.map(n => ({ label: 'contains "' + n + '"', pass: text.includes(T(n)) })), { label: `pages>=${minPages}`, pass: pages >= minPages }, { label: 'A4 portrait', pass: Math.abs(width - 595.28) < 2 && Math.abs(height - 841.89) < 2 }] };
}
function checkXlsx(x, needles, sheetName) {
  return { checks: [...needles.map(n => ({ label: 'contains "' + n + '"', pass: x.text.includes(T(n)) })), ...(sheetName ? [{ label: `sheet "${sheetName}"`, pass: x.sheetNames.some(s => T(s).includes(T(sheetName))) }] : [])] };
}
const save = (name, buf) => { fs.writeFileSync(path.join(SAMPLES, name), buf); return name };

export { H, docs, seed, downloads, printWins, toasts, results, capture, run, checkPdf, checkXlsx, extractXlsx, save, path, fs, SAMPLES };
