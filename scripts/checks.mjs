// Decides whether a reading is impossible (taken out of the totals) or just suspicious
// (still counted, but listed for someone to check). Change the limits here. All values are °F.
// "From normal" is the dfn column.
export const IMPOSSIBLE = {
  highAbove: 134,                 // hottest temperature ever recorded in the U.S. (Death Valley)
  lowBelow: -80,                  // coldest ever recorded in the U.S. (Alaska)
  caribbeanLowBelow: 40,          // Puerto Rico and the U.S. Virgin Islands
  fromNormal: 55                  // more than this far above or below normal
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
  if (!isHigh && ["PR", "VI"].includes(r.state) && t < IMPOSSIBLE.caribbeanLowBelow) {
    return impossible(`Below ${IMPOSSIBLE.caribbeanLowBelow}°F in ${r.state}`);
  }
  if (off > IMPOSSIBLE.fromNormal) return impossible(howFar);

  if (Number.isNaN(t)) return suspicious("Temperature is missing");
  const summer = SUSPICIOUS.summerMonths.includes(Number(String(r.date).slice(5, 7)));
  if (summer && off > (isHigh ? SUSPICIOUS.summerHighFromNormal : SUSPICIOUS.summerLowFromNormal)) return suspicious(`${howFar} in summer`);
  if (off > SUSPICIOUS.fromNormal) return suspicious(howFar);
  return null;
}
