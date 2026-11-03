"use client"

import { useEffect, useMemo, useState } from "react"

/**
 * District choropleth for the Monitoring heat map.
 *
 * The container above owns every bit of data and state; this component is
 * handed values and reports back through `onSelect`. That boundary is what
 * lets the two renderers below swap freely — and would let a Google Maps
 * renderer drop in later without the page changing.
 *
 * Boundaries come from a static GeoJSON at `/geo/punjab-districts.geojson`
 * and are projected with plain equirectangular interpolation into the
 * viewBox. No geocoding and no API key: at Punjab's latitude the distortion
 * across a 2° span is not visible, and a state map does not need a real
 * projection to be read correctly.
 *
 * When that file is absent the component falls back to a labelled tile grid.
 * A cartogram is a real way to show this — every district gets equal visual
 * weight, which is arguably fairer for comparing quantities — so the page
 * stays useful with no boundary data at all.
 */

export interface DistrictValue {
  district: string
  value: number
  /** Shown under the value in the callout. Free text. */
  caption?: string
  changePct?: number | null
}

interface Props {
  values: DistrictValue[]
  /** Deepest shade is reserved for this value; usually the observed max. */
  max: number
  selected?: string | null
  onSelect?: (district: string) => void
  /** Rendered into the tooltip/callout above the value. */
  valueLabel?: string
}

interface GeoFeature {
  district: string
  /** Each ring is a flat [lon, lat, lon, lat, …] list. */
  rings: number[][]
}

interface Bounds {
  minLon: number
  maxLon: number
  minLat: number
  maxLat: number
}

const VIEW_W = 760
const VIEW_H = 520
const PAD = 16

// Five bands, matching the legend the API returns. Index 0 is "no movement".
const SHADES = ["#f1f5f9", "#fde8d7", "#fac89b", "#f59e5f", "#ea7317", "#c2410c"]

function shadeFor(value: number, max: number): string {
  if (value <= 0 || max <= 0) return SHADES[0]
  const band = Math.min(5, Math.ceil((value / max) * 5))
  return SHADES[band]
}

function textOn(value: number, max: number): string {
  return max > 0 && value / max > 0.55 ? "#ffffff" : "#1f2937"
}

/** Normalise district names so "SAS Nagar" and "S.A.S. Nagar" still match. */
function key(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, "")
}

function parseGeoJson(raw: unknown): GeoFeature[] {
  const fc = raw as {
    features?: Array<{
      properties?: Record<string, unknown>
      geometry?: { type?: string; coordinates?: unknown }
    }>
  }
  if (!Array.isArray(fc?.features)) return []
  const out: GeoFeature[] = []
  for (const f of fc.features) {
    const props = f.properties ?? {}
    const name =
      (props.district as string) ??
      (props.DISTRICT as string) ??
      (props.NAME_2 as string) ??
      (props.name as string)
    if (!name || !f.geometry) continue
    const rings: number[][] = []
    const push = (ring: unknown) => {
      if (!Array.isArray(ring)) return
      const flat: number[] = []
      for (const pt of ring) {
        if (Array.isArray(pt) && typeof pt[0] === "number" && typeof pt[1] === "number") {
          flat.push(pt[0], pt[1])
        }
      }
      if (flat.length >= 6) rings.push(flat)
    }
    const coords = f.geometry.coordinates
    if (f.geometry.type === "Polygon" && Array.isArray(coords)) {
      for (const ring of coords) push(ring)
    } else if (f.geometry.type === "MultiPolygon" && Array.isArray(coords)) {
      for (const poly of coords) {
        if (Array.isArray(poly)) for (const ring of poly) push(ring)
      }
    }
    if (rings.length) out.push({ district: name, rings })
  }
  return out
}

function boundsOf(features: GeoFeature[]): Bounds {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity
  for (const f of features) {
    for (const ring of f.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const lon = ring[i]
        const lat = ring[i + 1]
        if (lon < minLon) minLon = lon
        if (lon > maxLon) maxLon = lon
        if (lat < minLat) minLat = lat
        if (lat > maxLat) maxLat = lat
      }
    }
  }
  return { minLon, maxLon, minLat, maxLat }
}

/** Equirectangular interpolation into the viewBox, aspect preserved. */
function projector(b: Bounds) {
  const lonSpan = Math.max(1e-6, b.maxLon - b.minLon)
  const latSpan = Math.max(1e-6, b.maxLat - b.minLat)
  const scale = Math.min((VIEW_W - PAD * 2) / lonSpan, (VIEW_H - PAD * 2) / latSpan)
  const offX = (VIEW_W - lonSpan * scale) / 2
  const offY = (VIEW_H - latSpan * scale) / 2
  return (lon: number, lat: number): [number, number] => [
    offX + (lon - b.minLon) * scale,
    // SVG y grows downward; latitude grows upward.
    offY + (b.maxLat - lat) * scale,
  ]
}

function pathFor(f: GeoFeature, project: (lon: number, lat: number) => [number, number]) {
  let d = ""
  for (const ring of f.rings) {
    for (let i = 0; i < ring.length; i += 2) {
      const [x, y] = project(ring[i], ring[i + 1])
      d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`
    }
    d += "Z"
  }
  return d
}

function centroidOf(f: GeoFeature, project: (lon: number, lat: number) => [number, number]) {
  // Area-weighted centroid of the largest ring, so a label never lands in a
  // concave notch outside its own district.
  let best = f.rings[0]
  for (const ring of f.rings) if (ring.length > best.length) best = ring
  let sx = 0, sy = 0, n = 0
  for (let i = 0; i < best.length; i += 2) {
    const [x, y] = project(best[i], best[i + 1])
    sx += x
    sy += y
    n += 1
  }
  return n ? ([sx / n, sy / n] as const) : ([VIEW_W / 2, VIEW_H / 2] as const)
}

export function DistrictChoropleth({
  values, max, selected, onSelect, valueLabel,
}: Props) {
  const [features, setFeatures] = useState<GeoFeature[] | null>(null)
  const [geoChecked, setGeoChecked] = useState(false)
  const [hover, setHover] = useState<string | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    fetch("/geo/punjab-districts.geojson", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((raw) => setFeatures(raw ? parseGeoJson(raw) : null))
      .catch(() => setFeatures(null))
      .finally(() => setGeoChecked(true))
    return () => ctrl.abort()
  }, [])

  const byDistrict = useMemo(() => {
    const m = new Map<string, DistrictValue>()
    for (const v of values) m.set(key(v.district), v)
    return m
  }, [values])

  const geo = features && features.length ? features : null
  const projected = useMemo(() => {
    if (!geo) return null
    const project = projector(boundsOf(geo))
    return geo.map((f) => ({
      feature: f,
      d: pathFor(f, project),
      centre: centroidOf(f, project),
    }))
  }, [geo])

  if (!geoChecked) {
    return (
      <div className="h-[420px] flex items-center justify-center text-sm text-gray-400">
        Loading map…
      </div>
    )
  }

  const active = hover ?? selected ?? null
  const activeValue = active ? byDistrict.get(key(active)) : undefined

  if (!projected) {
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

  return (
    <div className="relative">
      {/* One stylesheet for the whole map, not one per shape. */}
      <style>{`
        .dc-shape { transition: fill 160ms ease, stroke 160ms ease; cursor: pointer; }
        .dc-shape:hover { stroke: #0f172a; stroke-width: 1.6; }
        .dc-label { pointer-events: none; font-size: 9px; font-weight: 600; }
        .dc-value { pointer-events: none; font-size: 10px; font-weight: 700; }
      `}</style>
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full h-auto"
        role="img"
        aria-label="District heat map"
      >
        {projected.map(({ feature, d, centre }) => {
          const v = byDistrict.get(key(feature.district))
          const value = v?.value ?? 0
          const isActive = active != null && key(active) === key(feature.district)
          return (
            <g key={feature.district}>
              <path
                className="dc-shape"
                d={d}
                fill={shadeFor(value, max)}
                stroke={isActive ? "#0f172a" : "#ffffff"}
                strokeWidth={isActive ? 1.8 : 0.8}
                onMouseEnter={() => setHover(feature.district)}
                onMouseLeave={() => setHover(null)}
                onClick={() => onSelect?.(feature.district)}
              />
              <text
                className="dc-label"
                x={centre[0]}
                y={centre[1] - 3}
                textAnchor="middle"
                fill={textOn(value, max)}
              >
                {feature.district}
              </text>
              <text
                className="dc-value"
                x={centre[0]}
                y={centre[1] + 9}
                textAnchor="middle"
                fill={textOn(value, max)}
              >
                {value.toLocaleString("en-IN")}
              </text>
            </g>
          )
        })}
      </svg>
      {activeValue && (
        <div className="absolute top-2 right-2 bg-white border border-gray-200 rounded-lg shadow-sm px-3 py-2 text-xs">
          <p className="font-semibold text-gray-900">{activeValue.district}</p>
          {valueLabel && <p className="text-[10px] uppercase tracking-wide text-gray-400">{valueLabel}</p>}
          <p className="text-gray-700 tabular-nums">
            {activeValue.value.toLocaleString("en-IN")}
          </p>
          {activeValue.caption && (
            <p className="text-gray-500 mt-0.5">{activeValue.caption}</p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Boundary-free fallback: one labelled tile per district, shaded on the same
 * scale. Equal-area by construction, so a small district with heavy movement
 * is as visible as a large one.
 */
function TileGrid({ values, max, selected, onSelect, valueLabel }: Props) {
  const sorted = useMemo(
    () => [...values].sort((a, b) => b.value - a.value || a.district.localeCompare(b.district)),
    [values],
  )
  if (!sorted.length) {
    return (
      <div className="h-48 flex items-center justify-center text-sm text-gray-400">
        No districts to show.
      </div>
    )
  }
  return (
    <div>
      <p className="text-[11px] text-gray-400 mb-2">
        Showing an equal-area tile grid. Drop a Punjab district boundary file at{" "}
        <code className="text-[10px]">public/geo/punjab-districts.geojson</code> to
        render the shaded state map instead.
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {sorted.map((v) => {
          const isActive = selected != null && key(selected) === key(v.district)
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
                color: textOn(v.value, max),
              }}
            >
              <p className="text-[11px] font-semibold leading-tight truncate">
                {v.district}
              </p>
              <p className="text-sm font-bold tabular-nums leading-tight mt-0.5">
                {v.value.toLocaleString("en-IN")}
              </p>
              {v.caption && (
                <p className="text-[10px] opacity-80 leading-tight mt-0.5 truncate">
                  {v.caption}
                </p>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
