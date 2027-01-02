// Shared helpers: CSV reading/writing, the "is this record already saved?" key,
// and the ThreadEx/COOP duplicate check. Ported from the original Google Apps Script.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// One folder per record type; one file per year inside it (tmax/2027.csv, tmin/2027.csv)
export const FOLDERS = { Tmax: "tmax", Tmin: "tmin" };

export const COLUMNS = [
  "date", "id", "type", "city", "state", "value", "ranktext", "rank",
  "dfnlabel", "dfn", "years", "lat", "lon", "duplicate"
];

// ---------- CSV ----------
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((v) => v !== ""));
  if (nonEmpty.length === 0) return [];
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""])));
}

const csvCell = (v) => {
  const s = v === null || v === undefined || (typeof v === "number" && Number.isNaN(v)) ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function formatCsv(rows, columns = COLUMNS) {
  return [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
}

// Compare numbers as numbers, so "35.890" matches "35.89" (Google Sheets did this automatically)
const asNumber = (v) => {
  const n = parseFloat(String(v).replace(/^\+/, ""));
  return Number.isFinite(n) ? String(n) : String(v).trim();
};

// ---------- "already saved?" key (same four fields as the Apps Script) ----------
// Numeric IDs get leading zeros stripped so "042149" and "42149" match; IDs like "RDUthr" are left alone.
export function normalizeId(id) {
  const str = String(id).trim();
  return /^\d+$/.test(str) ? String(Number(str)) : str;
}

export function makeKey(r) {
  return `${String(r.date).trim()}|${normalizeId(r.id)}|${String(r.type).trim()}|${asNumber(r.value)}`;
}

// ---------- ThreadEx/COOP duplicates ----------
// Two rows are "the same record" when these all match (the Apps Script's DUP_KEY_FIELDS).
// The temperature is compared as a number, which is what the sheet's value_F column did.
const dupKey = (r) =>
  [r.date, r.type, r.state, asNumber(r.value), asNumber(r.lat), asNumber(r.lon)].map((v) => String(v).trim()).join("|");

const isCoop = (r) => /^\d+$/.test(String(r.id).trim());

// A COOP row is also a duplicate when a ThreadEx station within this distance has the same
// temperature AND the same departure from normal: it's the same thermometer listed twice,
// with slightly different coordinates. Two ThreadEx stations are never merged.
const SAME_SITE_KM = 3;
const SAME_SPOT_KM = 0.1;   // practically identical coordinates: matching temperature is enough

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

function sameSite(threadex, coop) {
  if (asNumber(threadex.value) !== asNumber(coop.value)) return false;
  const km = distanceKm(threadex, coop);
  return km <= SAME_SPOT_KM || (km <= SAME_SITE_KM && asNumber(threadex.dfn) === asNumber(coop.dfn));
}

// Marks the redundant rows with duplicate = TRUE. Nothing is deleted.
// Keeper: ThreadEx (non-numeric id) beats COOP (numeric id); ties go to the earliest row.
export function flagDuplicates(rows) {
  const groups = new Map();
  rows.forEach((r, i) => {
    const k = dupKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  });
  let redundant = 0;
  for (const idx of groups.values()) {
    const keeper = idx.slice().sort((a, b) => (isCoop(rows[a]) - isCoop(rows[b])) || (a - b))[0];
    for (const i of idx) {
      rows[i].duplicate = i === keeper ? "" : "TRUE";
      if (i !== keeper) redundant++;
    }
  }

  const days = new Map();   // same day and type
  for (const r of rows) {
    const k = `${r.date}|${r.type}`;
    if (!days.has(k)) days.set(k, { threadex: [], coop: [] });
    days.get(k)[isCoop(r) ? "coop" : "threadex"].push(r);
  }
  for (const { threadex, coop } of days.values()) {
    for (const c of coop) {
      if (c.duplicate !== "TRUE" && threadex.some((t) => sameSite(t, c))) {
        c.duplicate = "TRUE";
        redundant++;
      }
    }
  }
  return redundant;
}

// ---------- merge new records into the yearly files ----------
// Appends only records that aren't in the file yet, then re-flags duplicates.
// Returns a list of { file, added, total, duplicates } for the log.
export function saveRecords(records, root = REPO_ROOT) {
  for (const folder of Object.values(FOLDERS)) mkdirSync(join(root, folder), { recursive: true });

  const byFile = new Map();
  for (const r of records) {
    const folder = FOLDERS[r.type];
    if (!folder) throw new Error(`Unknown record type "${r.type}"`);
    const file = join(folder, `${String(r.date).slice(0, 4)}.csv`);
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file).push(r);
  }

  const summary = [];
  for (const [file, incoming] of byFile) {
    const path = join(root, file);
    const rows = existsSync(path) ? parseCsv(readFileSync(path, "utf8")) : [];
    const keys = new Set(rows.map(makeKey));
    let added = 0;
    for (const r of incoming) {
      const k = makeKey(r);
      if (keys.has(k)) continue;
      keys.add(k);
      rows.push(r);
      added++;
    }
    if (added === 0) { summary.push({ file, added, total: rows.length }); continue; }

    // keep the file in date order; rows within a day stay in the order they arrived
    const ordered = rows.map((r, i) => [r, i]).sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1])).map((d) => d[0]);
    const duplicates = flagDuplicates(ordered);
    writeFileSync(path, formatCsv(ordered));
    summary.push({ file, added, total: ordered.length, duplicates });
  }
  return summary;
}
