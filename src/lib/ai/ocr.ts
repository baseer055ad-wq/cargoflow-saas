import "server-only";

/**
 * Text extraction for uploaded files — fully deterministic and local.
 *
 *  - images (png/jpg/webp/heic): tesseract.js OCR (open source, runs in-process)
 *  - pdf: pdf-parse digital text layer; scanned PDFs (no text) are reported so
 *    the caller can request per-page OCR of rendered pages client-side
 *  - xlsx/csv: exceljs / plain CSV parsing
 *
 * No file content ever leaves the server. No network calls in this module.
 */

export interface ExtractedFile {
  kind: "image_ocr" | "pdf_text" | "pdf_scanned" | "xlsx" | "csv" | "unsupported";
  text: string;
  pageCount?: number;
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

async function ocrImage(buffer: Buffer): Promise<string> {
  // Import createWorker directly from the Node.js entry point to avoid
  // Turbopack applying the "browser" field from tesseract.js package.json
  // which substitutes the node worker with the browser worker.
  // The module exports a default function via module.exports = async ...
  const createWorkerModule = await import("tesseract.js/src/createWorker.js");
  const createWorker = createWorkerModule.default ?? createWorkerModule;
  const { defaultOptions } = await import("tesseract.js/src/worker/node/defaultOptions.js");
  const path = await import("path");

  // Use absolute paths for the worker script and language data shipped with
  // the app. Reading eng.traineddata from disk (instead of letting tesseract.js
  // download it from a CDN) keeps OCR fully offline/deterministic, avoids
  // per-cold-start network downloads in serverless, and keeps the "no file
  // content leaves the server" guarantee.
  //
  // Keep the tessdata file in its own directory and point langPath at that
  // directory (never at process.cwd() itself): Next's output-file tracer walks
  // the whole directory passed to tesseract, and tracing the repo root bundled
  // unrelated root files into the serverless function.
  const workerScriptPath = path.resolve(process.cwd(), "node_modules/tesseract.js/src/worker-script/node/index.js");
  const langPath = path.resolve(process.cwd(), "src/lib/ai/tessdata");

  const worker = await createWorker("eng", 1, {
    ...defaultOptions,
    workerPath: workerScriptPath,
    langPath,
    gzip: false,
    cacheMethod: "none",
  });
  try {
    const { data } = await worker.recognize(buffer);
    return (data.text || "").trim();
  } finally {
    await worker.terminate();
  }
}

async function pdfText(buffer: Buffer): Promise<ExtractedFile> {
  const { PDFParse } = await import("pdf-parse");
  // Next.js bundles server routes into .next/server/chunks, so pdfjs-dist's
  // default `new URL("./pdf.worker.mjs", import.meta.url)` resolves to a
  // worker file that does not exist there ("Setting up fake worker failed").
  // Point pdfjs at the real worker file shipped in node_modules instead.
  try {
    const path = await import("path");
    const { pathToFileURL } = await import("url");
    const workerPath = path.resolve(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs");
    if (typeof PDFParse.setWorker === "function") {
      PDFParse.setWorker(pathToFileURL(workerPath).href);
    }
  } catch {
    // Fall back to pdfjs-dist's default worker resolution.
  }
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const parsed = await parser.getText();
    const text = (parsed.text || "").trim();
    return {
      kind: text.length > 32 ? "pdf_text" : "pdf_scanned",
      text,
      pageCount: parsed.pages?.length ?? parsed.total ?? undefined,
      warning:
        text.length > 32
          ? undefined
          : "No digital text layer found — the PDF appears to be a scan. Render pages to images and upload them for OCR, or re-export the PDF with a text layer.",
    };
  } finally {
    await parser.destroy();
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
}): Promise<ExtractedFile> {
  assertUploadAllowed(input.mimeType, input.buffer.byteLength);
  const mime = input.mimeType.toLowerCase();
  if (mime.startsWith("image/")) {
    const text = await ocrImage(input.buffer);
    return {
      kind: "image_ocr",
      text,
      warning: text ? undefined : "OCR produced no text — the image may be blank, too small, or low quality.",
    };
  }
  if (mime === "application/pdf") return pdfText(input.buffer);
  if (mime === "text/csv") return csvText(input.buffer);
  if (
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime === "application/vnd.ms-excel"
  ) {
    return xlsxRows(input.buffer);
  }
  return { kind: "unsupported", text: "", warning: `Unsupported mime type ${input.mimeType}.` };
}
