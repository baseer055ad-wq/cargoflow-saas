import ExcelJS from "exceljs";
import JSZip from "jszip";
import type { Table } from "./tables";
const navy = "FF173552",
  teal = "FF007878",
  white = "FFFFFFFF";
const num = "#,##0.00;[Red](#,##0.00);0.00";
function fill(argb: string): ExcelJS.Fill {
  return { type: "pattern", pattern: "solid", fgColor: { argb } };
}
export async function workbook(title: string, meta: string, tables: Table[], dashboard = false) {
  const book = new ExcelJS.Workbook();
  book.creator = "CargoFlow";
  const financial = tables.find((t) => t.name === "Financial Summary");
  const charts = dashboard && financial ? financial.rows.filter((r) => r[5] != null) : [];
  const content = dashboard ? [tableDashboard(charts), ...tables] : tables;
  for (const [n, t] of content.entries()) {
    const dash = t.name === "Executive Dashboard";
    const sh = book.addWorksheet(t.name, {
      properties: { tabColor: { argb: n % 2 ? teal : navy } },
      views: [{ state: "frozen", ySplit: 4, showGridLines: false }],
      pageSetup: {
        paperSize: 9,
        orientation: t.columns.length >= 6 ? "landscape" : "portrait",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: "1:4",
        horizontalCentered: true,
        margins: { left: 0.27, right: 0.27, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 },
      },
      headerFooter: { oddFooter: "&LCargoFlow&RPage &P of &N" },
    });
    const widths = t.columns.map((h, j) =>
      Math.min(
        55,
        Math.max(
          h.length + 6,
          t.money.includes(j) ? 21 : 15,
          Math.ceil(92 / t.columns.length),
          ...t.rows.slice(0, 500).map((r) => String(r[j] ?? "").length + 3),
        ),
      ),
    );
    widths.forEach((w, j) => (sh.getColumn(j + 1).width = w));
    for (const [k, v] of [title, t.name, meta].entries()) {
      sh.mergeCells(k + 1, 1, k + 1, t.columns.length);
      const c = sh.getCell(k + 1, 1);
      c.value = v;
      c.fill = fill(k === 0 ? navy : k === 1 ? teal : "FFE8F3F4");
      c.font = {
        name: "Calibri",
        size: k === 0 ? 15 : k === 1 ? 12 : 10,
        bold: k !== 2,
        color: { argb: k === 2 ? navy : white },
      };
      c.alignment = { indent: 1, vertical: "middle", horizontal: "left", wrapText: true };
      sh.getRow(k + 1).height = Math.max(k === 0 ? 34 : 26, Math.ceil(v.length / 65) * 21);
    }
    if (t.rows.length)
      sh.addTable({
        name: "CF_" + t.name.replace(/ /g, "_"),
        ref: "A4",
        headerRow: true,
        totalsRow: false,
        style: { theme: "TableStyleMedium2", showRowStripes: true },
        columns: t.columns.map((name) => ({ name, filterButton: true })),
        rows: t.rows,
      });
    else {
      sh.getRow(4).values = t.columns;
      sh.getCell("A5").value = "No records";
    }
    for (let k = 4; k <= sh.rowCount; k++) {
      const row = sh.getRow(k),
        header = k === 4;
      row.height = header ? 33 : 24;
      t.columns.forEach((_, j) => {
        const c = row.getCell(j + 1),
          money = t.money.includes(j);
        c.fill = fill(header ? navy : k % 2 ? white : "FFF0F8F8");
        c.font = {
          name: "Calibri",
          size: 11,
          bold: header || dash || t.name === "Financial Summary",
          color: { argb: header ? white : navy },
        };
        const line: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FFD1DFE6" } };
        c.border = { top: line, bottom: line, left: line, right: line };
        c.alignment = {
          vertical: "middle",
          horizontal: !header && typeof c.value === "number" ? "right" : "left",
          wrapText: true,
        };
        if (!header && money) c.numFmt = num;
        if (!header)
          row.height = Math.min(
            405,
            Math.max(row.height || 0, 18 * Math.ceil(String(c.value ?? "").length / (widths[j] * 0.78))),
          );
      });
    }
    if (dash && charts.length) {
      sh.pageSetup.printArea = "A1:D" + (6 + charts.length * 18);
      sh.pageSetup.fitToHeight = charts.length > 2 ? 0 : 1;
    }
  }
  const bytes = Buffer.from(await book.xlsx.writeBuffer());
  return charts.length ? addCharts(bytes, charts) : bytes;
}
function tableDashboard(rows: Table["rows"]): Table {
  return {
    name: "Executive Dashboard",
    columns: ["Currency", "Invoiced", "Paid", "Outstanding"],
    money: [1, 2, 3],
    rows: rows.map((r) => [r[0], r[5], r[6], r[7]]),
  };
}
// ExcelJS does not serialize charts. Add standard DrawingML parts linked to
// dashboard cells, with a separate axis and series for every currency.
async function addCharts(bytes: Buffer, rows: Table["rows"]) {
  const n = rows.length;
  function points(values: Table["rows"][number]) {
    return (
      '<c:ptCount val="' +
      values.length +
      '"/>' +
      values
        .map(
          (x, k) =>
            '<c:pt idx="' +
            k +
            '"><c:v>' +
            String(x ?? 0)
              .replaceAll("&", "&amp;")
              .replaceAll("<", "&lt;")
              .replaceAll(">", "&gt;") +
            "</c:v></c:pt>",
        )
        .join("")
    );
  }
  const zip = await JSZip.loadAsync(bytes);
  const ns = "http://schemas.openxmlformats.org/",
    rel = ns + "officeDocument/2006/relationships",
    draw = ns + "drawingml/2006/";
  const links = (xml: string) =>
    '<Relationships xmlns="' + ns + 'package/2006/relationships">' + xml + "</Relationships>";
  const link = (i: number, kind: string, path: string) =>
    '<Relationship Id="rId' + i + '" Type="' + rel + "/" + kind + '" Target="' + path + '"/>';
  const read = (name: string) => zip.file(name)!.async("string");
  const sheet = "xl/worksheets/sheet1.xml",
    rels = "xl/worksheets/_rels/sheet1.xml.rels";
  zip.file(sheet, (await read(sheet)).replace("</worksheet>", '<drawing r:id="rId99"/></worksheet>'));
  zip.file(
    rels,
    (await read(rels)).replace(
      "</Relationships>",
      link(99, "drawing", "../drawings/drawing1.xml") + "</Relationships>",
    ),
  );
  let types =
      '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>',
    anchors = "",
    refs = "";
  for (let i = 1; i <= n; i++) {
    const row = 4 + i,
      top = 5 + n + (i - 1) * 18;
    const point = (tag: string, col: number, y: number) =>
      `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${y}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
    anchors += `<xdr:twoCellAnchor>${point("from", 0, top)}${point("to", 4, top + 16)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i}" name="Sales ${i}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${draw}chart"><c:chart xmlns:c="${draw}chart" xmlns:r="${rel}" r:id="rId${i}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
    refs += link(i, "chart", "../charts/chart" + i + ".xml");
    types +=
      '<Override PartName="/xl/charts/chart' +
      i +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>';
    const ref = "'Executive Dashboard'!";
    zip.file(
      "xl/charts/chart" + i + ".xml",
      `<c:chartSpace xmlns:c="${draw}chart" xmlns:a="${draw}main"><c:chart><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>${ref}$A$${row}</c:f><c:strCache>${points([rows[i - 1][0]])}</c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="008285"/></a:solidFill></c:spPr><c:cat><c:strRef><c:f>${ref}$B$4:$D$4</c:f><c:strCache>${points(["Invoiced", "Paid", "Outstanding"])}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${ref}$B$${row}:$D$${row}</c:f><c:numCache><c:formatCode>#,##0.00</c:formatCode>${points(rows[i - 1].slice(5, 8))}</c:numCache></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="1"/></c:valAx></c:plotArea><c:legend><c:legendPos val="t"/></c:legend></c:chart></c:chartSpace>`,
    );
  }
  zip.file(
    "xl/drawings/drawing1.xml",
    `<xdr:wsDr xmlns:xdr="${draw}spreadsheetDrawing" xmlns:a="${draw}main">${anchors}</xdr:wsDr>`,
  );
  zip.file("xl/drawings/_rels/drawing1.xml.rels", links(refs));
  zip.file(
    "[Content_Types].xml",
    (await read("[Content_Types].xml")).replace("</Types>", types + "</Types>"),
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
