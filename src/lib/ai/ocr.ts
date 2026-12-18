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
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");
  try {
    const { data } = await worker.recognize(buffer);
    return (data.text || "").trim();
  } finally {
    await worker.terminate();
  }
}

async function pdfText(buffer: Buffer): Promise<ExtractedFile> {
  const { PDFParse } = await import("pdf-parse");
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
