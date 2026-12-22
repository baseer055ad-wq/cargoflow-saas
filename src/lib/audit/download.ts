import { NextResponse } from "next/server";
import { workbook } from "./workbook";
import { printTables } from "./print";
import type { Table } from "./tables";
export async function download(
  format: string,
  file: string,
  title: string,
  meta: string,
  tables: Table[],
  dashboard = false,
  inline = false,
  logo?: string | null,
) {
  const pdf = format === "pdf";
  const data = pdf
    ? await printTables(
        title,
        meta,
        dashboard
          ? [
              tables.find((t) => t.name === "Financial Summary")!,
              ...tables.filter(
                (t) => !["Summary", "Financial Summary", "Tax Summary", "Revenue Summary"].includes(t.name),
              ),
            ]
          : tables,
        logo,
      )
    : await workbook(title, meta, tables, dashboard);
  return new NextResponse(new Uint8Array(data), {
    headers: {
      "Content-Type": pdf
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":
        (pdf && inline ? "inline" : "attachment") + '; filename="' + file + "." + format + '"',
      "Cache-Control": "private, no-store",
    },
  });
}
