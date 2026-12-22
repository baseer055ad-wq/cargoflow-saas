import { it, expect } from "vitest";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { normalizeAuditReport } from "../report";
import { auditTables, stamp, type Details } from "../tables";
import { workbook } from "../workbook";
import { printTables } from "../print";
import { PDFDocument } from "pdf-lib";
const data: Details = {
  invoices: ["PKR", "PKR", "USD"].map((c, i) => [
    "INV-" + i,
    "2026-12-19",
    "Test",
    c,
    38500,
    6545,
    0,
    45045,
    45045,
    0,
    "paid",
  ]),
  payments: [],
  receipts: [],
  movements: [],
};
const report = normalizeAuditReport(
  {
    sales: {
      invoice_count: 3,
      currency_breakdown: ["PKR", "USD"].map((currency, i) => ({
        currency,
        invoice_count: 2 - i,
        subtotal: 38500 * (2 - i),
        tax: 6545 * (2 - i),
        discount: 0,
        grand_total: 45045 * (2 - i),
        amount_paid: 45045 * (2 - i),
        outstanding: 0,
      })),
    },
  },
  "2026-12-19",
);
it("exports native tables, numeric currency rows and independent charts", async () => {
  const tables = auditTables(report, data, []);
  const bytes = await workbook("Example", "Dec", tables, true);
  const b = new ExcelJS.Workbook();
  await b.xlsx.load(new Uint8Array(bytes).buffer);
  expect(b.worksheets.length).toBe(15);
  const fin = b.getWorksheet("Financial Summary")!;
  expect(fin.getRow(5).values).toEqual([undefined, "PKR", 2, 77000, 13090, 0, 90090, 90090, 0]);
  expect(fin.getCell("F6").value).toBe(45045);
  expect(fin.rowCount).toBe(6);
  const items = b.getWorksheet("Invoice Details")!;
  expect(items.rowCount).toBe(7);
  expect(items.views[0].state).toBe("frozen");
  expect(items.pageSetup.paperSize).toBe(9);
  const zip = await JSZip.loadAsync(bytes);
  expect(zip.file(/^xl\/charts\/chart\d+.xml$/)).toHaveLength(2);
  expect(await zip.file("xl/tables/table1.xml")!.async("string")).toContain("autoFilter");
});
it("fails closed on incomplete transactions", () =>
  expect(() => auditTables(report, { ...data, invoices: [] }, [])).toThrow());
it("shows Karachi local time", () =>
  expect(stamp("2026-12-20T08:59:57Z", "Asia/Karachi")).toBe("20/12/2026, 01:59:57 PM PKT"));
it("paginates long reports", async () => {
  const t = auditTables(report, data, []).find((t) => t.name === "Invoice Details")!;
  const bytes = await printTables("Demo", "Demo", [{ ...t, rows: Array(80).fill(t.rows[0]) }]);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(2);
});
