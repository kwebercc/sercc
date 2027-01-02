// Checks the records already saved in tmax/ and tmin/ for impossible readings.
//
//   node scripts/check-saved.mjs            lists them, changes nothing
//   node scripts/check-saved.mjs --remove   deletes them from the files
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, FOLDERS, parseCsv, formatCsv, flagDuplicates } from "./lib.mjs";
import { implausible, describe } from "./plausible.mjs";

const remove = process.argv.includes("--remove");
let total = 0;
for (const folder of Object.values(FOLDERS)) {
  const dir = join(REPO_ROOT, folder);
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir).filter((f) => /^\d{4}\.csv$/.test(f)).sort()) {
    const rows = parseCsv(readFileSync(join(dir, name), "utf8"));
    const bad = rows.filter((r) => implausible(r));
    if (!bad.length) continue;
    total += bad.length;
    console.log(`\n${folder}/${name}: ${bad.length}`);
    bad.forEach((r) => console.log(`  ${describe(r, implausible(r))}`));
    if (remove) {
      const kept = rows.filter((r) => !implausible(r));
      flagDuplicates(kept);
      writeFileSync(join(dir, name), formatCsv(kept));
    }
  }
}
console.log(`\n${total} impossible reading(s) ${remove ? "removed" : total ? "found. Add --remove to delete them." : "found."}`);
