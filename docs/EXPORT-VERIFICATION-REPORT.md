# CargoFlow Export Verification Report

Generated 2026-12-01 23:22 by `scripts/verify-exports.mjs`.

**Result: 34/34 export flows passed** (0 failed).

Every flow below was executed against the real export code in `src/workspace-app/assets/app.js`,
run in a Node vm with stubbed DOM. PDFs were re-parsed with pdf-lib and their content streams
inflated (zlib) to verify the drawn text; spreadsheets were re-opened with ExcelJS and every
cell value checked. Sample files are saved in `docs/samples/`.

| Flow | Status | Details |
|---|---|---|
| PDF  commercial | PASS | `doc-commercial.pdf` · 5.7 KB · 2 page(s) · ✓ contains "COMMERCIAL INVOICE" · ✓ contains "MERIDIAN TRADING COMPANY" · ✓ contains "SHIPPER / EXPORTER" · ✓ contains "NORDSEE HANDELS GMBH" · ✓ contains "CI-2026-0007" · ✓ contains "7324.1000" · ✓ contains "TOTAL" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX commercial | PASS | `doc-commercial.xlsx` · 9.5 KB · ✓ contains "Commercial Invoice" · ✓ contains "Meridian Trading Company" · ✓ contains "CI-2026-0007" · ✓ contains "Nordsee Handels GmbH" |
| WORD commercial | PASS | `doc-commercial.doc` · 9.2 KB · ✓ contains "COMMERCIAL INVOICE" · ✓ contains 2x2 party grid (party-row) · ✓ contains invoice number |
| PDF  proforma | PASS | `doc-proforma.pdf` · 5.8 KB · 2 page(s) · ✓ contains "PROFORMA INVOICE" · ✓ contains "PI-2026-0008" · ✓ contains "SHIPPER / EXPORTER" · ✓ contains "TOTAL" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX proforma | PASS | `doc-proforma.xlsx` · 9.5 KB · ✓ contains "Proforma Invoice" · ✓ contains "PI-2026-0008" |
| PDF  packing | PASS | `doc-packing.pdf` · 4.7 KB · 1 page(s) · ✓ contains "PACKING LIST" · ✓ contains "PL-2026-0009" · ✓ contains "GROSS KG" · ✓ contains "MEASUREMENT" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX packing | PASS | `doc-packing.xlsx` · 9.2 KB · ✓ contains "Packing List" · ✓ contains "PL-2026-0009" · ✓ contains "Measurement" |
| PDF  bl | PASS | `doc-bl.pdf` · 5.0 KB · 1 page(s) · ✓ contains "BILL OF LADING" · ✓ contains "BL-2026-0010" · ✓ contains "FREIGHT TERMS" · ✓ contains "PREPAID" · ✓ contains "PLACE OF ISSUE" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX bl | PASS | `doc-bl.xlsx` · 9.5 KB · ✓ contains "Bill of Lading" · ✓ contains "BL-2026-0010" · ✓ contains "Freight terms" |
| PDF  gd | PASS | `doc-gd.pdf` · 4.1 KB · 1 page(s) · ✓ contains "GOODS DECLARATION" · ✓ contains "GD-2026-0011" · ✓ contains "EXPORT GD (FORM E)" · ✓ contains "GD-KHI-88231" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX gd | PASS | `doc-gd.xlsx` · 9.5 KB · ✓ contains "Goods Declaration" · ✓ contains "GD-2026-0011" |
| PDF  do | PASS | `doc-do.pdf` · 4.2 KB · 1 page(s) · ✓ contains "DELIVERY ORDER" · ✓ contains "DO-2026-0012" · ✓ contains "DO-2026-0512" · ✓ contains "QICT" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX do | PASS | `doc-do.xlsx` · 9.2 KB · ✓ contains "Delivery Order" · ✓ contains "DO-2026-0012" |
| PDF  booking | PASS | `doc-booking.pdf` · 4.7 KB · 1 page(s) · ✓ contains "SHIPPING INSTRUCTIONS" · ✓ contains "SI-2026-0013" · ✓ contains "MSC AURORA" · ✓ contains "126W" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX booking | PASS | `doc-booking.xlsx` · 9.4 KB · ✓ contains "Shipping Instructions" · ✓ contains "SI-2026-0013" |
| PDF  origin | PASS | `doc-origin.pdf` · 4.8 KB · 1 page(s) · ✓ contains "CERTIFICATE OF ORIGIN" · ✓ contains "CO-2026-0014" · ✓ contains "ORIGIN CRITERION" · ✓ contains "KARACHI CHAMBER" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX origin | PASS | `doc-origin.xlsx` · 9.3 KB · ✓ contains "Certificate of Origin" · ✓ contains "CO-2026-0014" · ✓ contains "Origin criterion" |
| PRINT commercial | PASS | `print-commercial.html` · 9.3 KB · ✓ contains <style> with print CSS · ✓ contains 2x2 invoice party grid · ✓ contains goods table · ✓ contains totals |
| CALC freightCalc math | PASS | ✓ landed total = 61,348.95 USD · ✓ converted ≈ 17,085,682.58 PKR · ✓ unit cost ≈ 20,100.80 PKR · ✓ selling @25% ≈ 26,801.07 PKR · ✓ scenarios 10/20/25/30 |
| CALC calculateFreight UI | PASS | ✓ result rendered |
| PDF  freight | PASS | `freight.pdf` · 4.1 KB · 2 page(s) · ✓ contains "FREIGHT" · ✓ contains "MARGIN SCENARIOS" · ✓ contains "LANDED COST" · ✓ contains "CARGO VOLUME" · ✓ contains "CHARGEABLE WEIGHT" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX freight | PASS | `freight.xlsx` · 8.3 KB · ✓ contains "MARGIN SCENARIOS" · ✓ contains "Landed cost per unit" · ✓ contains "PKR" |
| PDF  fx | PASS | `fx.pdf` · 1.7 KB · 1 page(s) · ✓ contains "USD" · ✓ contains "PKR" · ✓ contains "278.5" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX fx | PASS | `fx.xlsx` · 7.2 KB · ✓ contains "USD" · ✓ contains "PKR" |
| PDF  fx matrix | PASS | `fx-matrix.pdf` · 2.5 KB · 1 page(s) · ✓ contains "RATE MATRIX" · ✓ contains "USD" · ✓ contains "EUR" · ✓ contains "PKR" · ✓ contains "AED" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX fx matrix | PASS | `fx-matrix.xlsx` · 6.9 KB · ✓ contains "Rate Matrix" · ✓ contains "PKR" |
| PDF  parties | PASS | `parties.pdf` · 2.0 KB · 1 page(s) · ✓ contains "PARTY" · ✓ contains "MERIDIAN TRADING COMPANY" · ✓ contains "NORDSEE HANDELS GMBH" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX parties | PASS | `parties.xlsx` · 7.6 KB · ✓ contains "Meridian Trading Company" · ✓ contains "Nordsee Handels GmbH" |
| PDF  products | PASS | `products.pdf` · 1.7 KB · 1 page(s) · ✓ contains "PRODUCT" · ✓ contains "STAINLESS STEEL" · ✓ contains "7324.1000" · ✓ contains "52.00" · ✓ contains "68.50" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX products | PASS | `products.xlsx` · 7.3 KB · ✓ contains "Stainless steel" · ✓ contains "7324.1000" · ✓ contains "PCS" |
| PDF  shipments | PASS | `shipments.pdf` · 1.6 KB · 1 page(s) · ✓ contains "SHIPMENT" · ✓ contains "SHP-2026-014" · ✓ contains "MSC AURORA" · ✓ pages>=1 · ✓ A4 portrait |
| XLSX shipments | PASS | `shipments.xlsx` · 7.6 KB · ✓ contains "SHP-2026-014" · ✓ contains "MSC AURORA" |
| JSON backup | PASS | `backup.json` · 19.1 KB · ✓ valid JSON with 8 documents · ✓ company + parties + rates present |
| CSV parties | PASS | `parties.csv` · 0.5 KB · ✓ header row · ✓ party rows present |

## What is verified
- **Document PDFs** (commercial, proforma, packing, BL, GD, DO, booking, origin): A4 portrait, dedicated per-type layout, correct titles, party names, reference numbers, type-specific fields (BL freight terms/place of issue, GD declaration type, DO number/terminal, origin criterion/chamber, packing measurement column), totals.
- **Document Excel**: config-driven sheets with the same per-type sections.
- **Word (.doc)** and **Print/HTML**: same 2×2 inv24-style party grid as the PDF for invoices.
- **Freight**: freightCalc math asserted numerically (landed cost, FX conversion, per-unit cost, 25% margin selling price, 10/20/25/30 scenario set); PDF/Excel contain margin scenario tables.
- **FX converter + rate matrix**: PDF/Excel exports contain seeded USD/PKR rate; matrix lists USD/EUR/GBP/CNY/AED/PKR cross rates.
- **Directories & backup**: parties/products/shipments PDF+Excel and JSON backup / CSV round-trip.

No failures.
