// Screens out readings that can't be real (e.g. 392°F in Dallas, 0°F in Puerto Rico).
// Change the limits here; the daily run and check-saved.mjs both use them. All values are °F.
// "Departure" is the dfn column: how far the reading is from normal.
export const LIMITS = {
  highestTmax: 130,
  lowestTmin: -80,
  departure: 55,                  // any time of year, above or below normal
  summerMonths: [6, 7, 8, 9],     // June–September, when real departures are much smaller
  summerTmaxDeparture: 40,
  summerTminDeparture: 30,
  caribbeanLowestTmin: 40         // Puerto Rico and U.S. Virgin Islands (PR's all-time low is 40°F)
};

const num = (v) => parseFloat(String(v ?? "").replace(/^\+/, ""));

// Returns a short reason if a reading looks impossible, or null if it's fine.
// Blank temperatures are not judged here.
export function implausible(r) {
  const t = num(r.value), dep = num(r.dfn), L = LIMITS;
  const summer = L.summerMonths.includes(Number(String(r.date).slice(5, 7)));
  if (r.type === "Tmax") {
    if (t > L.highestTmax) return `high above ${L.highestTmax}°F`;
    if (summer && dep > L.summerTmaxDeparture) return `${dep}° above normal in summer`;
  } else {
    if (t < L.lowestTmin) return `low below ${L.lowestTmin}°F`;
    if (["PR", "VI"].includes(r.state) && t < L.caribbeanLowestTmin) return `low below ${L.caribbeanLowestTmin}°F in ${r.state}`;
    if (summer && dep < -L.summerTminDeparture) return `${-dep}° below normal in summer`;
  }
  if (Math.abs(dep) > L.departure) return `${Math.abs(dep)}° from normal`;
  return null;
}

export const describe = (r, why) => `${r.date}  ${r.type}  ${r.value}°F  ${r.city || "(no name)"}, ${r.state} (${r.id}) – ${why}`;
