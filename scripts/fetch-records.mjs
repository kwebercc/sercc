// Pulls daily record highs (Tmax) and record lows (Tmin) from the NOAA Southeast
// Regional Climate Center's Climate Perspectives tool and saves any that aren't
// already in tmax/<year>.csv and tmin/<year>.csv.
//
//   node scripts/fetch-records.mjs                                   yesterday (what the scheduled runs do)
//   node scripts/fetch-records.mjs --start 2026-11-10 --end 2026-11-26   a date range (backfill)
//
// Settings (environment variables, all optional):
//   START_DATE, END_DATE   same as --start / --end
//   LOOKBACK_DAYS          how many days back from yesterday to check on a normal run (default 1 = yesterday only)
//   RECORDS_TZ             time zone that decides what "yesterday" is (default America/New_York)
import { saveRecords } from "./lib.mjs";
import { addDays, fetchStations, iso, isRecord, parseDate, sleep, yesterday } from "./sercc.mjs";

const LOOKBACK_DAYS = Math.max(1, parseInt(process.env.LOOKBACK_DAYS || "1", 10) || 1);
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 3000);   // wait between days on multi-day runs, to go easy on the SERCC server

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function datesToCheck() {
  const start = (arg("start") ?? process.env.START_DATE ?? "").trim();
  const end = (arg("end") ?? process.env.END_DATE ?? "").trim();
  let first, last;
  if (start || end) {
    first = parseDate(start || end, "Start date");
    last = parseDate(end || start, "End date");
    if (last < first) throw new Error("End date is before start date");
    if (last > yesterday()) last = yesterday();
  } else {
    last = yesterday();
    first = addDays(last, -(LOOKBACK_DAYS - 1));
  }
  const dates = [];
  for (let d = first; d <= last; d = addDays(d, 1)) dates.push(d);
  return dates;
}

// Keep 1st / tied-1st warmest highs and coldest lows
async function getRecs(date) {
  const lows = await fetchStations(date, "Tmin");
  const highs = await fetchStations(date, "Tmax");
  return lows.concat(highs).filter(isRecord);
}

const dates = datesToCheck();
if (dates.length === 0) {
  console.log("Nothing to check: those dates haven't happened yet.");
  process.exit(0);
}
console.log(`Checking ${dates.length} day(s): ${iso(dates[0])} to ${iso(dates.at(-1))}`);

const failed = [];
for (const [i, date] of dates.entries()) {
  if (i > 0) await sleep(PAUSE_MS);
  try {
    const records = await getRecs(date);
    const saved = saveRecords(records);   // written day by day, so a long backfill keeps its progress
    const added = saved.reduce((n, s) => n + s.added, 0);
    const tmax = records.filter((r) => r.type === "Tmax").length;
    console.log(`${iso(date)}: ${records.length} records listed (${tmax} Tmax, ${records.length - tmax} Tmin), ${added} new`);
  } catch (e) {
    failed.push(iso(date));
    console.log(`${iso(date)}: FAILED – ${e.message}`);
  }
}

saveRecords([]);   // makes sure the tmax/ and tmin/ folders exist
if (failed.length) {
  console.log(`\n${failed.length} day(s) failed: ${failed.join(", ")}. Re-run with those dates to fill them in.`);
  process.exit(1);
}
