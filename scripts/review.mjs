// Checks every saved record and keeps two sets of daily logs. Runs after each fetch.
//
//   removed/<date>.csv      impossible readings, taken out of tmax/ and tmin/ so they aren't counted
//   suspicious/<date>.csv   odd readings that ARE still counted, for someone to check by hand
//
// To take out a suspicious reading, type "remove" in its decision column. The next run moves it
// to removed/. Anything typed in the decision and notes columns is kept.
// A day only gets a file if it has something to list. The limits are in checks.mjs.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, FOLDERS, COLUMNS, parseCsv, formatCsv, flagDuplicates, makeKey, normalizeId } from "./lib.mjs";
import { check } from "./checks.mjs";

const RECORD_COLUMNS = COLUMNS.filter((c) => c !== "duplicate");
const LOGS = {
  removed: ["reason", ...RECORD_COLUMNS],
  suspicious: ["reason", "decision", "notes", ...RECORD_COLUMNS]
};

function readLogs(folder) {
  const dir = join(REPO_ROOT, folder);
  mkdirSync(dir, { recursive: true });
  const days = new Map();
  for (const name of readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.csv$/.test(f))) {
    days.set(name.slice(0, 10), parseCsv(readFileSync(join(dir, name), "utf8")));
  }
  return { folder, days, keys: new Set([...days.values()].flat().map(makeKey)), changed: new Set() };
}

function addTo(log, r, reason) {
  const key = makeKey(r);
  if (log.keys.has(key)) return;
  log.keys.add(key);
  if (!log.days.has(r.date)) log.days.set(r.date, []);
  log.days.get(r.date).push({ ...r, reason });
  log.changed.add(r.date);
}

const removed = readLogs("removed");
const suspicious = readLogs("suspicious");
const toRemove = new Map(
  [...suspicious.days.values()].flat()
    .filter((r) => String(r.decision ?? "").trim().toLowerCase() === "remove")
    .map((r) => [makeKey(r), r])
);

for (const folder of Object.values(FOLDERS)) {
  const dir = join(REPO_ROOT, folder);
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir).filter((f) => /^\d{4}\.csv$/.test(f)).sort()) {
    const path = join(dir, name);
    const before = readFileSync(path, "utf8");
    const rows = parseCsv(before);

    const perStation = new Map();
    for (const r of rows) {
      const k = `${r.date}|${normalizeId(r.id)}`;
      perStation.set(k, (perStation.get(k) ?? 0) + 1);
    }

    const kept = rows.filter((r) => {
      const result = check(r);
      if (result?.level === "impossible") { addTo(removed, r, result.reason); return false; }
      const reviewed = toRemove.get(makeKey(r));
      if (reviewed) { addTo(removed, r, `Removed after review${reviewed.notes ? `: ${reviewed.notes}` : ""}`); return false; }
      if (result) addTo(suspicious, r, result.reason);
      else if (perStation.get(`${r.date}|${normalizeId(r.id)}`) > 1) addTo(suspicious, r, "Station has two different readings for this day");
      return true;
    });

    flagDuplicates(kept);
    const after = formatCsv(kept);
    if (after !== before) writeFileSync(path, after);
    const dup = kept.filter((r) => r.duplicate === "TRUE").length;
    console.log(`${folder}/${name}: ${kept.length - dup} counted, ${dup} duplicates not counted, ${rows.length - kept.length} taken out`);
  }
}

for (const log of [removed, suspicious]) {
  for (const day of log.changed) {
    writeFileSync(join(REPO_ROOT, log.folder, `${day}.csv`), formatCsv(log.days.get(day), LOGS[log.folder]));
    for (const r of log.days.get(day)) console.log(`  ${log.folder}: ${r.date} ${r.type} ${r.value}°F ${r.city || "(no name)"}, ${r.state} (${r.id}) – ${r.reason}`);
  }
}
