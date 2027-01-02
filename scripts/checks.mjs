// Decides whether a reading is impossible (taken out of the totals) or just suspicious
// (still counted, but listed for someone to check). Change the limits here. All values are °F.
// "From normal" is the dfn column.
//
// Impossible means beyond the official all-time records:
//   U.S.: https://www.ncei.noaa.gov/access/monitoring/ncec/records
//   Puerto Rico and U.S. Virgin Islands: https://www.weather.gov/sju/climo_extremes
export const IMPOSSIBLE = {
  highAbove: 134,                 // U.S. record high (Greenland Ranch, CA, 1913)
  lowBelow: -80,                  // U.S. record low (Prospect Creek, AK, 1971)
  lowBelowIn: { PR: 40, VI: 51 }  // Puerto Rico and U.S. Virgin Islands record lows
};

export const SUSPICIOUS = {
  fromNormal: 45,                 // any time of year
  summerMonths: [6, 7, 8, 9],     // June–September, when temperatures vary much less
  summerHighFromNormal: 30,
  summerLowFromNormal: 25
};

const num = (v) => parseFloat(String(v ?? "").replace(/^\+/, ""));

// Returns { level: "impossible" | "suspicious", reason } or null if the reading looks fine.
export function check(r) {
  const t = num(r.value), dep = num(r.dfn), off = Math.abs(dep);
  const isHigh = r.type === "Tmax";
  const howFar = `${off}°F ${dep < 0 ? "below" : "above"} normal`;
  const impossible = (reason) => ({ level: "impossible", reason });
  const suspicious = (reason) => ({ level: "suspicious", reason });

  if (isHigh && t > IMPOSSIBLE.highAbove) return impossible("Hotter than the U.S. all-time record");
  if (!isHigh && t < IMPOSSIBLE.lowBelow) return impossible("Colder than the U.S. all-time record");
  const localLow = IMPOSSIBLE.lowBelowIn[r.state];
  if (!isHigh && t < localLow) return impossible(`Colder than the ${r.state} all-time record (${localLow}°F)`);

  if (Number.isNaN(t)) return suspicious("Temperature is missing");
  const summer = SUSPICIOUS.summerMonths.includes(Number(String(r.date).slice(5, 7)));
  if (summer && off > (isHigh ? SUSPICIOUS.summerHighFromNormal : SUSPICIOUS.summerLowFromNormal)) return suspicious(`${howFar} in summer`);
  if (off > SUSPICIOUS.fromNormal) return suspicious(howFar);
  return null;
}
