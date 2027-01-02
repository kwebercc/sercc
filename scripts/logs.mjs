// Reads and writes the daily log folders, removed/ and suspicious/.
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, COLUMNS, parseCsv, formatCsv, makeKey } from "./lib.mjs";

const RECORD_COLUMNS = COLUMNS.filter((c) => c !== "duplicate");
const LOG_COLUMNS = {
  removed: ["reason", ...RECORD_COLUMNS],
  suspicious: ["reason", "decision", "notes", ...RECORD_COLUMNS]
};

export function readLogs(folder) {
  const dir = join(REPO_ROOT, folder);
  mkdirSync(dir, { recursive: true });
  const days = new Map(), entries = new Map();
  for (const name of readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.csv$/.test(f))) {
    const rows = parseCsv(readFileSync(join(dir, name), "utf8"));
    days.set(name.slice(0, 10), rows);
    for (const r of rows) entries.set(makeKey(r), r);
  }
  return { folder, days, entries, changed: new Set() };
}

// Adds a record to a log, unless it's already there
export function addTo(log, r, reason) {
  const key = makeKey(r);
  if (log.entries.has(key)) return false;
  const entry = { ...r, reason };
  log.entries.set(key, entry);
  if (!log.days.has(r.date)) log.days.set(r.date, []);
  log.days.get(r.date).push(entry);
  log.changed.add(r.date);
  return true;
}

export function dropFrom(log, r) {
  const key = makeKey(r);
  log.entries.delete(key);
  log.days.set(r.date, log.days.get(r.date).filter((e) => makeKey(e) !== key));
  log.changed.add(r.date);
}

export function saveLogs(log) {
  for (const day of log.changed) {
    const path = join(REPO_ROOT, log.folder, `${day}.csv`);
    const rows = log.days.get(day);
    if (rows.length) writeFileSync(path, formatCsv(rows, LOG_COLUMNS[log.folder]));
    else if (existsSync(path)) unlinkSync(path);
  }
}
