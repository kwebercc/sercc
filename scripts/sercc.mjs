// Talks to SERCC's Climate Perspectives tool. Used by the daily fetch and the weekly re-check.
const TZ = process.env.RECORDS_TZ || "America/New_York";   // decides what "yesterday" is

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

export function parseDate(s, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
    throw new Error(`${label} must look like 2026-11-10 (got "${s}")`);
  }
  return new Date(`${s}T00:00:00Z`);
}

export function yesterday() {
  const todayInTz = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return addDays(new Date(`${todayInTz}T00:00:00Z`), -1);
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
      await sleep(attempt * Number(process.env.RETRY_MS ?? 10000));
    }
  }
}

const SETTINGS = {
  Tmax: { variable: "maxt", ranks: ["1st warmest", "T-1st warmest"] },
  Tmin: { variable: "mint", ranks: ["1st coldest", "T-1st coldest"] }
};

export const isRecord = (r) => SETTINGS[r.type].ranks.includes(r.ranktext);

// Every station SERCC lists for a day, whether or not it set a record (see isRecord).
// Ranks only count years up to that day, so a record that is broken in a later year still
// comes back as a record for its own day.
export async function fetchStations(date, type) {
  const day = iso(date);
  const url = `https://sercc.oasis.unc.edu/climpermap_json.php?validdate=${day.replaceAll("-", "")}&var=${SETTINGS[type].variable}` +
    "&thresh=climper&period=1_DAY&map_display=rank&showthrdx=true&showcoop=true&domain=us";
  const json = await fetchJson(url);
  if (!json || typeof json.data !== "object" || json.data === null) {
    throw new Error(`Unexpected response for ${type} on ${day} (no "data")`);
  }
  return Object.values(json.data).flat().filter(Boolean).map((d) => ({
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
}
