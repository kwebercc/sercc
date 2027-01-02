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
import { implausible, describe } from "./plausible.mjs";

const TZ = process.env.RECORDS_TZ || "America/New_York";
const LOOKBACK_DAYS = Math.max(1, parseInt(process.env.LOOKBACK_DAYS || "1", 10) || 1);
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 3000);   // wait between days on multi-day runs, to go easy on the SERCC server

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function parseDate(s, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
    throw new Error(`${label} must look like 2026-11-10 (got "${s}")`);
  }
  return new Date(`${s}T00:00:00Z`);
}

function yesterday() {
  const todayInTz = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return addDays(new Date(`${todayInTz}T00:00:00Z`), -1);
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

async function fetchJson(url, tries = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "kwebercc/sercc daily records (GitHub Actions)" },
        signal: AbortSignal.timeout(60000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt >= tries) throw e;
      console.log(`  attempt ${attempt} failed (${e.message}); retrying…`);
      await sleep(attempt * 10000);
    }
  }
}

const sourceUrl = (yyyymmdd, variable) =>
  `https://sercc.oasis.unc.edu/climpermap_json.php?validdate=${yyyymmdd}&var=${variable}&thresh=climper&period=1_DAY&map_display=rank&showthrdx=true&showcoop=true&domain=us`;

// Same logic as getRecs() in the Apps Script: keep 1st / tied-1st warmest highs and coldest lows.
async function getRecs(date) {
  const day = iso(date);
  const yyyymmdd = day.replaceAll("-", "");
  const pull = async (variable, type, ranks) => {
    const json = await fetchJson(sourceUrl(yyyymmdd, variable));
    if (!json || typeof json.data !== "object" || json.data === null) {
      throw new Error(`Unexpected response for ${variable} on ${day} (no "data")`);
    }
    return Object.values(json.data).flat()
      .filter((d) => d && ranks.includes(d.ranktext))
      .map((d) => ({
        date: day,
        id: d.id,
        type,
        city: d.city,
        state: d.state,
        value: d.value,
        ranktext: d.ranktext,
        rank: d.rank,
        dfnlabel: d.dfnlabel,
        dfn: parseFloat(d.dfn),                                    // strips any + sign
        years: parseInt(String(d.dfnlabel ?? "").match(/\d+/)?.[0], 10),
        lat: d.lat,
        lon: d.lon,
        duplicate: ""
      }));
  };
  const lows = await pull("mint", "Tmin", ["1st coldest", "T-1st coldest"]);
  const highs = await pull("maxt", "Tmax", ["1st warmest", "T-1st warmest"]);
  return lows.concat(highs);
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
    const listed = await getRecs(date);
    const records = listed.filter((r) => !implausible(r));   // limits are in plausible.mjs
    for (const r of listed) {
      const why = implausible(r);
      if (why) console.log(`  skipped: ${describe(r, why)}`);
    }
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
