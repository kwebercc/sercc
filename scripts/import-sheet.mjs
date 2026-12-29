// One-time import of the rows already collected in the Google Sheet.
//
//   1. In the sheet, open the ALL_RECORDS tab → File → Download → Comma-separated values (.csv)
//   2. node scripts/import-sheet.mjs path/to/ALL_RECORDS.csv
//   3. Commit the tmax/ and tmin/ files it writes
//
// Safe to run more than once: rows already in the files are skipped.
import { readFileSync } from "node:fs";
import { parseCsv, saveRecords, FOLDERS } from "./lib.mjs";

const path = process.argv[2];
if (!path) {
  console.error("Usage: node scripts/import-sheet.mjs path/to/ALL_RECORDS.csv");
  process.exit(1);
}

const toIsoDate = (v) => {
  const s = String(v).trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;   // sheet format: 20260131
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
};

const rows = parseCsv(readFileSync(path, "utf8"));
const records = [];
let skipped = 0;
for (const r of rows) {
  const date = toIsoDate(r.date);
  if (!date || !FOLDERS[r.type]) { skipped++; continue; }
  records.push({ ...r, date, duplicate: "" });
}

for (const s of saveRecords(records)) {
  console.log(`${s.file}: ${s.added} added, ${s.total} rows total${s.duplicates !== undefined ? `, ${s.duplicates} flagged as duplicates` : ""}`);
}
if (skipped) console.log(`${skipped} row(s) skipped (no usable date or type).`);
