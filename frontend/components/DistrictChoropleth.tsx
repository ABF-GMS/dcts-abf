"use client"

/**
 * District map for the Monitoring heat map — picks a renderer and gets out of
 * the way.
 *
 * Three of them, in descending order of what they need to work:
 *
 *   1. `GoogleDistrictMap`  — Google basemap with the boundaries laid over it.
 *      Needs NEXT_PUBLIC_GOOGLE_MAPS_API_KEY and reaches Google on load.
 *   2. `SvgDistrictMap`     — the same boundaries, drawn directly. No key, no
 *      outbound request, no basemap underneath.
 *   3. `TileGrid`           — one labelled tile per district. What is left
 *      when there is no boundary file at all.
 *
 * The page above owns every bit of data and state; this is handed values and
 * reports back through `onSelect`. That boundary is what lets the renderers
 * swap without the page knowing which one is on screen.
 */

import { useEffect, useState } from "react"
import {
  MISSING_POLYGON,
  canonicalDistrict,
  inkOn,
  matchKey,
  shadeFor,
} from "@/lib/districts"
import { GoogleDistrictMap, type MapDistrict } from "./map/GoogleDistrictMap"
import { SvgDistrictMap, parseGeoJson, type GeoFeature } from "./map/SvgDistrictMap"

export type DistrictValue = MapDistrict

interface Props {
  values: MapDistrict[]
  /** Deepest shade is reserved for this value; usually the observed max. */
  max: number
  selected?: string | null
  onSelect?: (district: string) => void
  /** Rendered into the tile titles on the boundary-free fallback. */
  valueLabel?: string
  height?: number
}

const GEOJSON_URL = "/geo/punjab-districts.geojson"

export function DistrictChoropleth({
  values, max, selected, onSelect, valueLabel, height = 560,
}: Props) {
  const [features, setFeatures] = useState<GeoFeature[] | null>(null)
  const [geoChecked, setGeoChecked] = useState(false)
  const [googleFailed, setGoogleFailed] = useState<string | null>(null)

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY

  // Fetched even when Google is in play: the SVG renderer is the fallback if
  // Google does not come up, and waiting until then to discover the boundary
  // file is also missing would leave the page blank in the meantime.
  useEffect(() => {
    const ctrl = new AbortController()
    fetch(GEOJSON_URL, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((raw) => setFeatures(raw ? parseGeoJson(raw) : null))
      .catch(() => setFeatures(null))
      .finally(() => setGeoChecked(true))
    return () => ctrl.abort()
  }, [])

  // A district the registry reports but no polygon covers is simply not
  // drawn, which on screen is indistinguishable from a district where
  // nothing happened — the worst kind of bug, because the page still looks
  // right. The check lives here rather than in a renderer so it fires
  // whichever one is on screen. One vowel in "Shaheed"/"Shahid" was enough
  // to hide a district until this caught it.
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return
    if (!features?.length || !values.length) return
    const drawn = new Set(features.map((f) => matchKey(f.district)))
    const missing = [
      ...new Set(
        values
          .map((v) => canonicalDistrict(v.district))
          .filter((d) => !drawn.has(matchKey(d)) && !(d in MISSING_POLYGON)),
      ),
    ]
    if (missing.length) {
      console.warn(
        `[heatmap] no boundary polygon for: ${missing.join(", ")}. ` +
          "Add an alias to ALIASES in lib/districts.ts, or refresh " +
          "public/geo/punjab-districts.geojson.",
      )
    }
  }, [features, values])

  if (!geoChecked) {
    return (
      <div
        className="flex items-center justify-center rounded-lg bg-slate-50 text-sm text-gray-400"
        style={{ height }}
      >
        Loading map…
      </div>
    )
  }

  const geo = features && features.length ? features : null

  if (apiKey && !googleFailed) {
    return (
      <GoogleDistrictMap
        values={values}
        max={max}
        selected={selected}
        onSelect={onSelect}
        height={height}
        onUnavailable={setGoogleFailed}
      />
    )
  }

  if (geo) {
    return (
      <div>
        {googleFailed && (
          <p className="mb-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 ring-1 ring-amber-200">
            Showing boundaries without the Google basemap — {googleFailed}
          </p>
        )}
        <SvgDistrictMap
          features={geo}
          values={values}
          max={max}
          selected={selected}
          onSelect={onSelect}
          height={height}
        />
      </div>
    )
  }

  return (
    <TileGrid
      values={values}
      max={max}
      selected={selected}
      onSelect={onSelect}
      valueLabel={valueLabel}
    />
  )
}

/**
 * Boundary-free fallback: one labelled tile per district, shaded on the same
 * scale. Equal-area by construction, so a small district with heavy movement
 * is as visible as a large one.
 */
function TileGrid({ values, max, selected, onSelect, valueLabel }: Props) {
  const sorted = [...values].sort(
    (a, b) => b.value - a.value || a.district.localeCompare(b.district),
  )
  if (!sorted.length) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-gray-400">
        No districts to show.
      </div>
    )
  }
  return (
    <div>
      <p className="mb-2 text-[11px] text-gray-400">
        Showing an equal-area tile grid. Drop a Punjab district boundary file at{" "}
        <code className="text-[10px]">public/geo/punjab-districts.geojson</code> to
        render the shaded state map instead.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {sorted.map((v) => {
          const isActive = selected != null && matchKey(selected) === matchKey(v.district)
          return (
            <button
              key={v.district}
              type="button"
              onClick={() => onSelect?.(v.district)}
              title={valueLabel}
              className={`rounded-lg px-3 py-2.5 text-left transition-shadow ${
                isActive ? "ring-2 ring-slate-900" : "ring-1 ring-black/5 hover:ring-slate-400"
              }`}
              style={{
                backgroundColor: shadeFor(v.value, max),
                color: inkOn(v.value, max),
              }}
            >
              <p className="truncate text-[11px] font-semibold leading-tight">
                {v.district}
              </p>
              <p className="mt-0.5 text-sm font-bold leading-tight tabular-nums">
                {v.value.toLocaleString("en-IN")}
              </p>
              {v.previous !== undefined && (
                <p className="mt-0.5 truncate text-[10px] leading-tight opacity-80">
                  was {v.previous.toLocaleString("en-IN")}
                  {v.changePct != null && ` · ${v.changePct > 0 ? "+" : ""}${v.changePct}%`}
                </p>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
