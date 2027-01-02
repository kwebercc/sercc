# U.S. daily temperature records

Daily record high (Tmax) and record low (Tmin) temperatures across the U.S., used in Climate Central's Local Records tool. The data comes from the NOAA Southeast Regional Climate Center's (SERCC) [Climate Perspectives](https://sercc.oasis.unc.edu/Map.php?region=us) tool, and covers COOP and ThreadEx stations from January 1, 2026 on.

## What's in each folder

| Folder | Contents | Counted in the totals? |
|---|---|---|
| `tmax/`, `tmin/` | Record highs and record lows, one file per year, including ties | Yes, except rows marked `TRUE` in `duplicate` |
| `removed/` | Readings we took out, one file per day, with the reason | No |
| `suspicious/` | Unusual readings flagged for a closer look, one file per day | Yes |
| `corrections/` | Changes found by the weekly re-check, one file per check | – |
| `scripts/` | The code that does all of this | – |

Temperatures are in °F. `dfn` is the difference from normal, and `years` is the station's length of record.

## How readings are handled

**We follow NOAA and SERCC.** We don't decide whether a station's sensor is faulty.

- **Removed:** readings beyond the official all-time records. That means above 134°F or below −80°F anywhere ([U.S. records](https://www.ncei.noaa.gov/access/monitoring/ncec/records)), below 40°F in Puerto Rico, or below 51°F in the U.S. Virgin Islands ([PR and USVI records](https://www.weather.gov/sju/climo_extremes)).
- **Flagged as suspicious, but still counted:** readings more than 45°F from normal (June–September: highs more than 30°F above or below normal, lows more than 25°F), stations with two readings for one day, and stations SERCC no longer lists for that day. A flagged reading may be perfectly valid.
- **Duplicates:** when a ThreadEx and a COOP station at the same location report the same record, only the ThreadEx station is counted.

## Updates

- **Twice a day:** adds new records from the day before.
- **Once a week:** compares saved records with what SERCC lists now, back to the start of last year, and applies any changes. SERCC only keeps recent data, so older records stay as they were last checked.

Totals can change as stations report late or NOAA corrects its data.

## For reviewers

In a `suspicious/` file, use `notes` for what you found and who you reported it to. Put `ok` in `decision` once a reading has been checked. Use `remove` only when NOAA or SERCC has confirmed an error or withdrawn the reading. The next run then moves it to `removed/`.
