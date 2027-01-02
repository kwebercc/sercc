// Weekly re-check. Compares every saved record with what SERCC lists now, and updates only
// what changed: corrected temperatures, readings that are no longer records, and records that
// were reported late. Every change is logged in corrections/<date of the re-check>.csv.
//
//   node scripts/recheck.mjs                      last year and this year so far (not before 2026)
//   START_DATE=2026-06-01 node scripts/recheck.mjs   from a given day
//
// SERCC only keeps recent data, so nothing is changed on a day it returns nothing for.
// A station that SERCC stops listing is kept, and added to suspicious/ for someone to look at.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, FOLDERS, COLUMNS, parseCsv, formatCsv, flagDuplicates, makeKey, normalizeId } from "./lib.mjs";
import { addDays, fetchStations, iso, isRecord, parseDate, sleep, yesterday } from "./sercc.mjs";
import { addTo, readLogs, saveLogs } from "./logs.mjs";

const FIRST_DAY = "2026-01-01";
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 3000);
const MAX_MINUTES = Number(process.env.MAX_MINUTES ?? 300);   // stop and save before GitHub's time limit
const CHANGE_COLUMNS = ["change", "date", "id", "type", "city", "state", "old_value", "new_value", "old_ranktext", "new_ranktext"];

const last = yesterday();
const lastYear = `${last.getUTCFullYear() - 1}-01-01`;
const asked = (process.env.START_DATE ?? "").trim();
const first = parseDate(asked || (lastYear > FIRST_DAY ? lastYear : FIRST_DAY), "Start date");

const NOT_LISTED = "SERCC no longer lists this station for this day";
const text = (v) => (v === null || v === undefined || Number.isNaN(v) ? "" : String(v));
const today = iso(addDays(last, 1));
const removed = readLogs("removed");
const suspicious = readLogs("suspicious");
const changes = [];
const counts = { corrected: 0, rank: 0, dropped: 0, added: 0, details: 0, missing: 0, noData: 0, incomplete: 0 };

// ---------- saved records, one file per type and year ----------
const files = new Map();
function fileFor(type, year) {
  const key = `${type}|${year}`;
  if (!files.has(key)) {
    const path = join(REPO_ROOT, FOLDERS[type], `${year}.csv`);
    const byDay = new Map();
    if (existsSync(path)) {
      for (const r of parseCsv(readFileSync(path, "utf8"))) {
        if (!byDay.has(r.date)) byDay.set(r.date, []);
        byDay.get(r.date).push(r);
      }
    }
    files.set(key, { path, byDay, changed: false });
  }
  return files.get(key);
}

function saveAll() {
  for (const f of files.values()) {
    if (!f.changed) continue;
    const rows = [...f.byDay.keys()].sort().flatMap((day) => f.byDay.get(day));
    flagDuplicates(rows);
    writeFileSync(f.path, formatCsv(rows));
    f.changed = false;
  }
  saveLogs(suspicious);
  if (changes.length) {
    const dir = join(REPO_ROOT, "corrections");
    const path = join(dir, `${today}.csv`);
    mkdirSync(dir, { recursive: true });
    const earlier = existsSync(path) ? parseCsv(readFileSync(path, "utf8")) : [];
    writeFileSync(path, formatCsv([...earlier, ...changes], CHANGE_COLUMNS));
    changes.length = 0;
  }
}

function logChange(change, old, now) {
  const r = now ?? old;
  changes.push({
    change, date: r.date, id: r.id, type: r.type, city: r.city, state: r.state,
    old_value: old?.value, new_value: now?.value, old_ranktext: old?.ranktext, new_ranktext: now?.ranktext
  });
  if (old) addNote(old, `SERCC now lists ${text(now.value)}°F (${now.ranktext}), seen ${today}`);
}

// Leaves a note beside a reading that's on the suspicious list
function addNote(r, note) {
  const flagged = suspicious.entries.get(makeKey(r));
  if (!flagged) return;
  flagged.notes = [flagged.notes, note].filter(Boolean).join("; ");
  suspicious.changed.add(r.date);
}

// ---------- compare one day ----------
function compareDay(day, type, stations) {
  const file = fileFor(type, day.slice(0, 4));
  const saved = file.byDay.get(day) ?? [];
  const listed = new Map(stations.map((s) => [normalizeId(s.id), s]));

  // If most of the saved records have vanished at once, the listing is probably incomplete.
  const gone = saved.filter((r) => !listed.has(normalizeId(r.id)) || !isRecord(listed.get(normalizeId(r.id)))).length;
  if (gone >= 10 && gone > saved.length / 2) {
    counts.incomplete++;
    console.log(`  ${day} ${type}: ${gone} of ${saved.length} saved records are missing from SERCC's list, so nothing was changed`);
    return;
  }

  const kept = [], seen = new Set();
  for (const old of saved) {
    const id = normalizeId(old.id);
    const now = listed.get(id);
    if (!now) {
      const flagged = suspicious.entries.get(makeKey(old));
      if (!flagged) addTo(suspicious, old, NOT_LISTED);
      else if (!`${flagged.reason} ${flagged.notes ?? ""}`.includes(NOT_LISTED)) addNote(old, `${NOT_LISTED}, seen ${today}`);
      counts.missing++;
      kept.push(old);
      continue;
    }
    if (!isRecord(now)) {
      logChange("No longer a record", old, now);
      counts.dropped++;
      file.changed = true;
      continue;
    }
    if (seen.has(id)) {   // a second, out-of-date reading for the same station and day
      logChange("Older reading replaced", old, now);
      counts.corrected++;
      file.changed = true;
      continue;
    }
    const others = saved.filter((r) => r !== old && normalizeId(r.id) === id);
    if (text(old.value) !== text(now.value) && others.some((r) => text(r.value) === text(now.value))) {
      logChange("Older reading replaced", old, now);
      counts.corrected++;
      file.changed = true;
      continue;
    }
    seen.add(id);
    if (text(old.value) !== text(now.value)) { logChange("Temperature corrected", old, now); counts.corrected++; }
    else if (old.ranktext !== now.ranktext) { logChange("Rank changed", old, now); counts.rank++; }
    const different = COLUMNS.filter((c) => !["id", "duplicate"].includes(c) && text(now[c]) !== "" && text(now[c]) !== text(old[c]));
    if (different.length) {
      if (!different.includes("value") && !different.includes("ranktext")) counts.details++;
      const updated = { ...old };
      for (const c of different) updated[c] = now[c];
      kept.push(updated);
      file.changed = true;
    } else kept.push(old);
  }

  const savedIds = new Set(saved.map((r) => normalizeId(r.id)));
  for (const now of stations) {
    if (!isRecord(now) || savedIds.has(normalizeId(now.id)) || removed.entries.has(makeKey(now))) continue;
    logChange("Added (reported late)", null, now);
    counts.added++;
    kept.push(now);
    file.changed = true;
  }
  if (kept.length || file.byDay.has(day)) file.byDay.set(day, kept);
}

// ---------- run ----------
const started = Date.now();
const failed = [];
let inARow = 0, checked = 0, stoppedAt = null;
console.log(`Re-checking ${iso(first)} to ${iso(last)}`);
for (let d = first; d <= last; d = addDays(d, 1)) {
  const day = iso(d);
  if (Date.now() - started > MAX_MINUTES * 60000) { stoppedAt = `${day} (out of time)`; break; }
  if (d > first) await sleep(PAUSE_MS);
  try {
    for (const type of Object.keys(FOLDERS)) {
      const stations = await fetchStations(d, type);
      if (stations.length === 0) { counts.noData++; continue; }
      compareDay(day, type, stations);
    }
    inARow = 0;
  } catch (e) {
    failed.push(day);
    console.log(`  ${day}: FAILED – ${e.message}`);
    if (++inARow >= 5) { stoppedAt = `${day} (SERCC isn't responding)`; break; }
  }
  if (++checked % 30 === 0) { saveAll(); console.log(`  …checked through ${day}`); }
}
saveAll();

console.log(`\nTemperatures corrected: ${counts.corrected}
No longer records:      ${counts.dropped}
Rank changed:           ${counts.rank}
Added (reported late):  ${counts.added}
Other details updated:  ${counts.details}
Stations not listed:    ${counts.missing} (kept, noted in suspicious/)
Left alone:             ${counts.noData} with no SERCC data, ${counts.incomplete} that looked incomplete`);
if (failed.length) console.log(`Failed days: ${failed.join(", ")}`);
if (stoppedAt) console.log(`Stopped at ${stoppedAt}. Run again with that start date to finish.`);
if (stoppedAt || failed.length > 10) process.exit(1);
