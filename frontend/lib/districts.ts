/**
 * District name reconciliation and label points for the Monitoring heat map.
 *
 * Two name spaces meet on that screen. The registry stores whatever district
 * a firm was licensed in, typed by a human; the boundary file carries Census
 * names. They disagree often enough — Ferozepur/Firozpur, Mohali/S.A.S.
 * Nagar — that matching on the raw string would leave districts unshaded
 * with no indication anything had gone wrong.
 *
 * So every name on both sides is folded to a canonical key, and the heat map
 * joins on that. See `public/geo/README.md` for where the boundaries came
 * from and what is missing from them.
 */

/** Strip case, punctuation and spacing: "S.A.S. Nagar" -> "sasnagar". */
export function districtKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, "")
}

/**
 * Alternative spellings folded onto the name the boundary file uses.
 *
 * Keyed by `districtKey`, so only genuinely different *words* need an entry —
 * punctuation and spacing are already gone by the time this is consulted.
 */
const ALIASES: Record<string, string> = {
  // Boundary file says Ferozepur; the registry and most official lists say Firozpur.
  firozpur: "Ferozepur",
  ferozepore: "Ferozepur",
  firozpure: "Ferozepur",
  // Renamed Sri Muktsar Sahib in 2012; both forms are still in daily use.
  muktsar: "Sri Muktsar Sahib",
  srimuktsarsahib: "Sri Muktsar Sahib",
  // Universally called Mohali; the gazette name is the long one.
  mohali: "S.A.S. Nagar",
  sasnagar: "S.A.S. Nagar",
  sahibzadaajitsinghnagar: "S.A.S. Nagar",
  ajitgarh: "S.A.S. Nagar",
  // Renamed Shahid Bhagat Singh Nagar in 2008; still widely Nawanshahr.
  // The registry spells it "Shaheed", the boundary file "Shahid" — the one
  // vowel is the whole difference, and it is enough to leave the district
  // unshaded, so both spellings are listed.
  nawanshahr: "Shahid Bhagat Singh Nagar",
  nawansahar: "Shahid Bhagat Singh Nagar",
  sbsnagar: "Shahid Bhagat Singh Nagar",
  shahidbhagatsinghnagar: "Shahid Bhagat Singh Nagar",
  shaheedbhagatsinghnagar: "Shahid Bhagat Singh Nagar",
  // Ropar is the colloquial form of Rupnagar.
  ropar: "Rupnagar",
  rupnagar: "Rupnagar",
  // Common transliteration drift.
  bhatinda: "Bathinda",
  hoshiarpore: "Hoshiarpur",
  tarantaran: "Tarn Taran",
  fatehgarhsahab: "Fatehgarh Sahib",
}

/** Fold any spelling onto the canonical boundary-file name. */
export function canonicalDistrict(name: string): string {
  const k = districtKey(name)
  return ALIASES[k] ?? name
}

/** Join key for matching a registry district against a boundary polygon. */
export function matchKey(name: string): string {
  return districtKey(canonicalDistrict(name))
}

/**
 * Label points, latitude/longitude, computed as the area-weighted centroid of
 * each district's largest ring by `scripts/prepare-punjab-geojson.py`.
 *
 * Baked in rather than derived in the browser: the map needs them before the
 * Data layer has finished parsing to place callouts without a visible jump,
 * and a centroid of a fixed polygon is not worth recomputing on every render.
 */
export const DISTRICT_CENTROIDS: Record<string, [number, number]> = {
  Amritsar: [31.7059, 74.8994],
  Barnala: [30.3881, 75.4982],
  Bathinda: [30.1847, 75.0386],
  Faridkot: [30.6132, 74.7792],
  "Fatehgarh Sahib": [30.6414, 76.3767],
  Fazilka: [30.277, 74.1646],
  Ferozepur: [30.914, 74.7038],
  Gurdaspur: [31.9166, 75.2911],
  Hoshiarpur: [31.6247, 75.8577],
  Jalandhar: [31.212, 75.5665],
  Kapurthala: [31.3722, 75.3166],
  Ludhiana: [30.8054, 75.8331],
  Mansa: [29.9099, 75.4366],
  Moga: [30.7637, 75.1716],
  Pathankot: [32.2973, 75.6168],
  Patiala: [30.2829, 76.3519],
  Rupnagar: [31.0615, 76.4879],
  "S.A.S. Nagar": [30.6823, 76.7396],
  Sangrur: [30.2115, 75.8689],
  "Shahid Bhagat Singh Nagar": [31.1098, 76.1541],
  "Sri Muktsar Sahib": [30.3004, 74.5391],
  "Tarn Taran": [31.3371, 74.8412],
  // Not a centroid — see MISSING_POLYGON below.
  Malerkotla: [30.5254, 75.8792],
}

/**
 * Districts the registry knows but the boundary file does not.
 *
 * Malerkotla was carved out of Sangrur in May 2021, after the vintage of
 * every freely licensed boundary set we could find. Rather than drop its
 * figures or quietly fold them into Sangrur — which would overstate Sangrur
 * on a screen used to decide where to send inspectors — it is drawn as a
 * marker at the town, inside the Sangrur outline, with its own callout. The
 * shading of Sangrur stays Sangrur's own.
 */
export const MISSING_POLYGON: Record<string, { parent: string; since: string }> = {
  Malerkotla: { parent: "Sangrur", since: "2021" },
}

/** True when this district has no polygon and must be drawn as a marker. */
export function isMarkerOnly(name: string): boolean {
  return canonicalDistrict(name) in MISSING_POLYGON
}

/** Label point for a district, or null if we have no position for it at all. */
export function centroidOf(name: string): [number, number] | null {
  return DISTRICT_CENTROIDS[canonicalDistrict(name)] ?? null
}

/** Punjab's extent, used to frame the map before any data arrives. */
export const PUNJAB_BOUNDS = {
  north: 32.55,
  south: 29.53,
  east: 76.95,
  west: 73.85,
}

/**
 * Shading ramp for the choropleth, six steps from "nothing moved" to the
 * heaviest district. Index 0 is reserved for zero, so a district with no
 * movement never takes the faintest *shaded* tone and get mistaken for a
 * district where a little moved.
 */
export const HEAT_SHADES = [
  "#f1f5f9", "#fde8d7", "#fac89b", "#f59e5f", "#ea7317", "#c2410c",
] as const

export function shadeFor(value: number, max: number): string {
  if (value <= 0 || max <= 0) return HEAT_SHADES[0]
  return HEAT_SHADES[Math.min(5, Math.ceil((value / max) * 5))]
}

/** Readable ink for a swatch of `shadeFor(value, max)`. */
export function inkOn(value: number, max: number): string {
  return max > 0 && value / max > 0.55 ? "#ffffff" : "#1f2937"
}

/**
 * Should this district get a callout card?
 *
 * A card reading "0, was 0, new" costs a slot, a leader line and a piece of
 * the reader's attention to say nothing happened — and with a narrow filter
 * most of Punjab is zero, so the map fills with cards that all say the same
 * thing while the one district that moved is lost among them. Districts with
 * no movement stay shaded and unlabelled; the table below the map is where
 * you go to confirm a zero.
 */
export function worthLabelling(
  d: { district: string; value: number; previous?: number },
  selected?: string | null,
): boolean {
  if (selected && matchKey(selected) === matchKey(d.district)) return true
  return d.value > 0 || (d.previous ?? 0) > 0
}
