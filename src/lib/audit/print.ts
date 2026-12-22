import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fs from "node:fs";
import path from "node:path";
import type { Table } from "./tables";
export async function fonts(doc: PDFDocument) {
  doc.registerFontkit(fontkit);
  const get = (style: string, fallback: StandardFonts) => {
    const file = path.join(process.cwd(), "public", "fonts", "NotoSans-" + style + ".ttf");
    return fs.existsSync(file)
      ? doc.embedFont(fs.readFileSync(file), { subset: true })
      : doc.embedFont(fallback);
  };
  const regular = await get("Regular", StandardFonts.Helvetica),
    bold = await get("Bold", StandardFonts.HelveticaBold);
  const chars = new Set(regular.getCharacterSet());
  return {
    regular,
    bold,
    clean: (s: string) =>
      Array.from(s.replace(/\s+/g, " "), (c) => (chars.has(c.codePointAt(0)!) ? c : "?")).join(""),
  };
}
export function splitLines(text: string, font: PDFFont, size: number, w: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const test = line ? line + " " + word : word;
    if (font.widthOfTextAtSize(test, size) <= w) {
      line = test;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const ch of word) {
      if (font.widthOfTextAtSize(line + ch, size) > w) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  return [...lines, line];
}
export async function printTables(title: string, meta: string, tables: Table[], logoPath?: string | null) {
  const doc = await PDFDocument.create(),
    { regular, bold, clean } = await fonts(doc);
  const logo = await localLogo(doc, logoPath);
  const navy = rgb(0.09, 0.2, 0.33),
    teal = rgb(0, 0.43, 0.45),
    white = rgb(1, 1, 1),
    pale = rgb(0.94, 0.97, 0.98);
  const W = 841.89,
    H = 595.28,
    L = 30,
    B = W - 2 * L;
  let page: PDFPage,
    y = 0;
  const start = () => {
    page = doc.addPage([W, H]);
    y = H - 28;
    const lines = splitLines(clean(title), bold, 15, B - (logo ? 105 : 24));
    const sub = splitLines(clean(meta), regular, 9, B - (logo ? 105 : 24));
    const h = lines.length * 20 + sub.length * 13 + 22;
    page.drawRectangle({ x: L, y: H - 14 - h, width: B, height: h, color: navy });
    if (logo) {
      const dim = logo.scaleToFit(70, h - 16);
      page.drawImage(logo, { x: W - L - dim.width - 10, y: H - 14 - h + (h - dim.height) / 2, ...dim });
    }
    for (const line of lines) {
      y -= 14;
      page.drawText(line, { x: L + 12, y, font: bold, size: 15, color: white });
      y -= 6;
    }
    for (const line of sub) {
      y -= 10;
      page.drawText(line, { x: L + 12, y, font: regular, size: 9, color: white });
      y -= 3;
    }
    y = H - 14 - h;
    page.drawRectangle({ x: L, y, width: B, height: 3, color: teal });
    y -= 10;
  };
  start();
  const freshY = y;
  for (const t of tables) {
    const weights = t.columns.map((h, j) =>
      t.money.includes(j)
        ? 1.24
        : /customer|detail|reason|recorded|product|note|movement|generated/i.test(h)
          ? 1.8
          : /currency|status|date|method/i.test(h)
            ? 0.94
            : 1.08,
    );
    const widths = weights.map((v) => (v * B) / weights.reduce((a, b) => a + b, 0));
    const size = t.columns.length > 9 ? 8 : 9;
    const wrap = (v: string, j: number, head = false) =>
      splitLines(clean(v), head ? bold : regular, size, widths[j] - 10);
    const headers = t.columns.map((v, j) => wrap(v, j, true));
    const lineHeight = 11.5;
    const padding = 7;
    const height = (cells: string[][]) => padding + Math.max(...cells.map(c => c.length)) * lineHeight;
    const draw = (cells: string[][], head: boolean, stripe: boolean) => {
      const h = height(cells);
      let x = L;
      cells.forEach((lines, j) => {
        page.drawRectangle({
          x,
          y: y - h,
          width: widths[j],
          height: h,
          color: head ? navy : stripe ? pale : white,
          borderWidth: 0.35,
          borderColor: rgb(0.79, 0.85, 0.88),
        });
        const font = head ? bold : regular;
        lines.forEach((line, k) =>
          page.drawText(line, {
            x: !head && t.money.includes(j) ? x + widths[j] - 5 - font.widthOfTextAtSize(line, size) : x + 5,
            y: y - 12 - k * lineHeight,
            size,
            font,
            color: head ? white : navy,
          }),
        );
        x += widths[j];
      });
      y -= h;
    };
    const heading = () => {
      y -= 16;
      page.drawText(clean(t.name), { x: L, y, font: bold, size: 12, color: teal });
      y -= 9;
      draw(headers, true, false);
    };
    const wrapRow = (row: Table["rows"][number]) => row.map((v, j) =>
      wrap(v == null ? "-" : typeof v === "number" && t.money.includes(j)
        ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : String(v), j),
    );
    const headingHeight = 25 + height(headers);
    const footer = 36;
    const capacity = freshY - headingHeight - footer;
    if (capacity < padding + lineHeight) throw new Error("Report header leaves no space for rows");
    if (!t.rows.length) {
      if (y < footer + headingHeight + 18) start();
      heading();
      y -= 18;
      page!.drawText("No records", { x: L + 5, y, size: 9, font: regular, color: navy });
    }
    for (const [idx, row] of t.rows.entries()) {
      const cells = wrapRow(row);
      // Keep the last pair together when a fresh page can accommodate both.
      let required = height(cells);
      if (idx === t.rows.length - 2) {
        const pair = required + height(wrapRow(t.rows[idx + 1]));
        if (pair <= capacity) required = pair;
      }
      const space = y - footer - (idx === 0 ? headingHeight : 0);
      if (space < Math.min(required, capacity)) {
        start();
        heading();
      } else if (idx === 0) {
        heading();
      }
      let left = Math.max(...cells.map(c => c.length));
      while (left > 0) {
        if (y < footer + padding + lineHeight) {
          start();
          heading();
        }
        const count = Math.min(left, Math.floor((y - footer - padding) / lineHeight));
        draw(
          cells.map((c) => c.splice(0, count)),
          false,
          idx % 2 === 1,
        );
        left -= count;
      }
    }
    y -= 10;
  }
  doc.getPages().forEach((p, i) => {
    p.drawText("CargoFlow    /    " + clean(meta).slice(0, 73), {
      x: L,
      y: 16,
      font: regular,
      size: 8,
      color: navy,
    });
    p.drawText("Page " + (i + 1) + " of " + doc.getPageCount(), {
      x: W - 105,
      y: 16,
      size: 8,
      font: bold,
      color: teal,
    });
  });
  return Buffer.from(await doc.save());
}
export async function localLogo(doc: PDFDocument, logo?: string | null) {
  if (!logo || !/^\/?[\w./ -]+\.(png|jpe?g)$/i.test(logo)) return null;
  try {
    const root = fs.realpathSync(path.join(process.cwd(), "public"));
    const file = fs.realpathSync(path.join(root, logo));
    if (!file.startsWith(root + path.sep) || fs.statSync(file).size > 3000000) return null;
    const bytes = fs.readFileSync(file);
    return await (/png$/i.test(file) ? doc.embedPng(bytes) : doc.embedJpg(bytes));
  } catch {
    return null;
  }
}
