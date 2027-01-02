// Checks every saved record and keeps two sets of daily logs. Runs after each fetch.
//
//   removed/<date>.csv      impossible readings, taken out of tmax/ and tmin/ so they aren't counted
//   suspicious/<date>.csv   odd readings that ARE still counted, for someone to check by hand
//
// To take out a suspicious reading, type "remove" in its decision column. The next run moves it
// to removed/. Do this only when NOAA or SERCC has confirmed or withdrawn the reading. Anything typed in the decision and notes columns is kept.
// A day only gets a file if it has something to list. The limits are in checks.mjs.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, FOLDERS, parseCsv, formatCsv, flagDuplicates, makeKey, normalizeId } from "./lib.mjs";
import { addTo, dropFrom, readLogs, saveLogs } from "./logs.mjs";
import { check } from "./checks.mjs";

const REVIEWED = "Removed after review";
const removed = readLogs("removed");
const suspicious = readLogs("suspicious");
const toRemove = new Map(
  [...suspicious.entries.values()]
    .filter((r) => String(r.decision ?? "").trim().toLowerCase() === "remove")
    .map((r) => [makeKey(r), r])
);

// If the limits in checks.mjs were loosened, readings that now pass go back into the totals
const restored = [...removed.entries.values()]
  .filter((r) => !r.reason.startsWith(REVIEWED) && check(r)?.level !== "impossible");

for (const [type, folder] of Object.entries(FOLDERS)) {
  const dir = join(REPO_ROOT, folder);
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir).filter((f) => /^\d{4}\.csv$/.test(f)).sort()) {
    const path = join(dir, name);
    const before = readFileSync(path, "utf8");
    const rows = parseCsv(before);
    const saved = new Set(rows.map(makeKey));
    for (const r of restored) {
      if (r.type !== type || r.date.slice(0, 4) !== name.slice(0, 4)) continue;
      if (!saved.has(makeKey(r))) rows.push({ ...r, duplicate: "" });
      dropFrom(removed, r);
      console.log(`  put back: ${r.date} ${r.type} ${r.value}°F ${r.city}, ${r.state} (${r.id})`);
    }
    rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    const perStation = new Map();
    for (const r of rows) {
      const k = `${r.date}|${normalizeId(r.id)}`;
      perStation.set(k, (perStation.get(k) ?? 0) + 1);
    }

    const kept = rows.filter((r) => {
      const result = check(r);
      if (result?.level === "impossible") { addTo(removed, r, result.reason); return false; }
      const reviewed = toRemove.get(makeKey(r));
      if (reviewed) { addTo(removed, r, `${REVIEWED}${reviewed.notes ? `: ${reviewed.notes}` : ""}`); return false; }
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
  saveLogs(log);
  for (const day of log.changed) {
    for (const r of log.days.get(day)) console.log(`  ${log.folder}: ${r.date} ${r.type} ${r.value}°F ${r.city || "(no name)"}, ${r.state} (${r.id}) – ${r.reason}`);
  }
}
