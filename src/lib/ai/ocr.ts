import "server-only";

import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Worker } from "tesseract.js";

function checkTime(end: number) {
  if (Date.now() >= end) throw new Error("Processing limit reached. Split the document into smaller batches.");
}

async function timed<T>(task: Promise<T>, end: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("OCR timed out. Try fewer pages.")), Math.max(1, end - Date.now()));
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// One English worker per file. Never share recognition state between customers.
async function openWorker() {
  const { createWorker, OEM } = await import("tesseract.js");
  return createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: path.resolve(process.cwd(), "node_modules/tesseract.js/src/worker-script/node/index.js"),
    langPath: path.resolve(process.cwd(), "src/lib/ai/tessdata"),
    gzip: false, cacheMethod: "none", errorHandler: () => { /* job rejection handled by caller */ },
  });
}

const meaningful = (s: string) => /[\p{L}\p{N}]/u.test(s);
function cleanPage(text: string) {
  return text.split(/\r?\n/).filter(line =>
    !/^\s*(?:--\s*\d+\s+of\s+\d+\s*--|(?:page\s+)?\d+\s*(?:of|\/)\s*\d+|page\s+\d+)\s*$/i.test(line)
  ).join("\n").trim();
}

async function recognize(buffer: Buffer, worker: Worker, end: number) {
  const sharp = (await import("sharp")).default;
  const input = sharp(buffer, { limitInputPixels: 24000000, failOn: "error" });
  const meta = await input.metadata();
  if (!meta.width || !meta.height || meta.width < 12 || meta.height < 12 || (meta.pages ?? 1) > 1)
    throw new Error("Use a single readable image.");
  const side = Math.min(1500, 2 * Math.max(meta.width, meta.height));
  const base = await input.autoOrient().flatten({background: "#fff"}).greyscale()
    .resize(side, side, {fit:"inside"}).normalise().png().toBuffer();
  if ((await sharp(base).stats()).channels[0].stdev < 0.1) return { text: "", confidence: 0, score: 0 };
  let best = {text: "", confidence: 0, score: -1};
  for (const angle of [0, 90, 270, 180]) {
    checkTime(end);
    const image = angle ? await sharp(base).rotate(angle).png().toBuffer() : base;
    const {data} = await timed(worker.recognize(image), end);
    const text = cleanPage(data.text);
    const score = meaningful(text) ? data.confidence + Math.min(12, text.length / 6) : 0;
    if (score > best.score) best = {text, confidence: data.confidence, score};
    if (best.confidence >= 80 && meaningful(best.text)) break;
  }
  return best;
}

async function readPdf(buffer: Buffer, scan: (data: Buffer) => Promise<string>, end: number): Promise<ExtractedFile> {
  const canvas = await import("@napi-rs/canvas");
  const g = globalThis as Record<string, unknown>;
  g.DOMMatrix ??= canvas.DOMMatrix;
  g.ImageData ??= canvas.ImageData;
  g.Path2D ??= canvas.Path2D;
  const {PDFParse} = await import("pdf-parse");
  PDFParse.setWorker(pathToFileURL(path.resolve(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs")).href);
  const parser = new PDFParse({data: new Uint8Array(buffer), isEvalSupported: false, maxImageSize: 24000000});
  try {
    const {total} = await parser.getInfo();
    if (!total || total > 80) throw new Error("Split PDFs into batches of up to 80 pages.");
    const digital = await parser.getText({pageJoiner: ""});
    const pages = digital.pages.map(p => cleanPage(p.text));
    if (pages.length !== total) throw new Error("Incomplete PDF page list.");
    const missing = pages.flatMap((text,i) => meaningful(text) ? [] : [i+1]);
    if (missing.length > 10) throw new Error("Split scans into batches of at most 10 scanned pages.");
    if (missing.length) {
      const info = await parser.getInfo({parsePageInfo:true, partial:missing});
      for (const pageNumber of missing) {
        checkTime(end);
        const page = info.pages.find(p => p.pageNumber === pageNumber);
        if (!page || !(page.width > 0 && page.height > 0)) throw new Error("Invalid page size.");
        const scale = Math.min(3, 1600 / Math.max(page.width, page.height));
        if (!Number.isFinite(scale) || scale * Math.min(page.width,page.height) < 12)
          throw new Error("Unreadable page dimensions.");
        const shot = await parser.getScreenshot({partial:[pageNumber],scale,imageBuffer:true,imageDataUrl:false});
        pages[pageNumber-1] = await scan(Buffer.from(shot.pages[0].data));
      }
    }
    const unreadable = pages.flatMap((t,i) => meaningful(t) ? [] : [i+1]);
    return {kind:missing.length ? "pdf_scanned" : "pdf_text", text:pages.join("\n\n").trim(),
      pageCount:total, ocrPages:missing.length, warning:unreadable.length ?
        "No digital text layer or readable OCR on pages " + unreadable.join(", ") + ". Check the originals." : undefined};
  } finally {
    await parser.destroy();
  }
}

export interface ExtractedFile {
  kind: "image_ocr" | "pdf_text" | "pdf_scanned" | "xlsx" | "csv" | "unsupported";
  text: string;
  pageCount?: number;
  ocrPages?: number;
  review?: string;
  warning?: string;
}

const MAX_BYTES = 15 * 1024 * 1024; // mirrors the ai-uploads bucket limit

export function assertUploadAllowed(mime: string, sizeBytes: number): void {
  if (sizeBytes > MAX_BYTES) {
    throw new Error(`File too large (${sizeBytes} bytes; limit ${MAX_BYTES}).`);
  }
  const allowed = [
    "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif",
    "application/pdf", "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
  ];
  if (!allowed.includes(mime)) {
    throw new Error(`Unsupported file type: ${mime}`);
  }
}

async function xlsxRows(buffer: Buffer): Promise<ExtractedFile> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const lines: string[] = [];
  workbook.eachSheet((sheet) => {
    lines.push(`# sheet: ${sheet.name}`);
    sheet.eachRow((row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        const v = cell.text ?? "";
        if (v.trim()) cells.push(v.trim());
      });
      if (cells.length) lines.push(cells.join(" | "));
    });
  });
  return { kind: "xlsx", text: lines.join("\n") };
}

function csvText(buffer: Buffer): ExtractedFile {
  const text = buffer.toString("utf8");
  return { kind: "csv", text };
}

export async function extractFromFile(input: {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  deadline?: number;
  beforeOcr?: () => Promise<void>;
}): Promise<ExtractedFile> {
  assertUploadAllowed(input.mimeType, input.buffer.byteLength);
  const mime = input.mimeType.toLowerCase();
  if (mime.startsWith("image/") || mime === "application/pdf") {
    const end = input.deadline ?? Date.now() + 42000;
    const state: {worker?: Worker} = {};
    const low: number[] = [];
    let count = 0;
    async function scan(data: Buffer) {
      checkTime(end);
      await input.beforeOcr?.();
      if (!state.worker) {
        const pending = openWorker();
        try { state.worker = await timed(pending, end); }
        catch (err) { void pending.then(w => w.terminate()).catch(() => {}); throw err; }
      }
      const result = await recognize(data,state.worker,end);
      count++;
      if (result.confidence < 80) low.push(count);
      return result.text;
    }
    try {
      const result: ExtractedFile = mime === "application/pdf" ? await readPdf(input.buffer,scan,end) :
        {kind:"image_ocr", text:await scan(input.buffer), ocrPages:1, pageCount:1};
      if (!meaningful(result.text)) result.warning ??= "OCR produced no readable text.";
      if (count) result.review = (low.length ? "Low-confidence OCR. " : "OCR used. ") +
        "Compare currency, HS codes, quantities and prices with the original before approval.";
      return result;
    } finally { await state.worker?.terminate(); }
  }
  if (mime === "text/csv") return csvText(input.buffer);
  if (
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime === "application/vnd.ms-excel"
  ) {
    return xlsxRows(input.buffer);
  }
  return { kind: "unsupported", text: "", warning: `Unsupported mime type ${input.mimeType}.` };
}
