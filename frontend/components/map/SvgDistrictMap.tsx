"use client"

/**
 * Key-free district choropleth, drawn straight from the boundary file.
 *
 * This is what the heat map falls back to when Google Maps cannot be used —
 * no key configured, Google unreachable, or an operator who would rather the
 * screen made no outbound request at all. It reads the same
 * `public/geo/punjab-districts.geojson` and uses the same callout cards, so
 * the page loses the basemap underneath and nothing else.
 *
 * Projection is plain equirectangular interpolation into the viewBox. Across
 * Punjab's three degrees of latitude the difference from a true Mercator is
 * under a pixel at this size, and a state map does not need a real
 * projection to be read correctly.
 */

import { useEffect, useMemo, useRef, useState } from "react"
import {
  DISTRICT_CENTROIDS,
  canonicalDistrict,
  isMarkerOnly,
  matchKey,
  shadeFor,
} from "@/lib/districts"
import { DistrictCallouts, type CalloutDatum } from "./DistrictCallouts"
import type { MapDistrict } from "./GoogleDistrictMap"

const VIEW_W = 760
const VIEW_H = 520
/** Matches the Google renderer's margins, so cards sit in the same places. */
const PAD_X = 168
const PAD_Y = 16

export interface GeoFeature {
  district: string
  /** Each ring is a flat [lon, lat, lon, lat, …] list. */
  rings: number[][]
}

interface Props {
  features: GeoFeature[]
  values: MapDistrict[]
  max: number
  selected?: string | null
  onSelect?: (district: string) => void
  height?: number
}

function boundsOf(features: GeoFeature[]) {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity
  for (const f of features) {
    for (const ring of f.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        if (ring[i] < minLon) minLon = ring[i]
        if (ring[i] > maxLon) maxLon = ring[i]
        if (ring[i + 1] < minLat) minLat = ring[i + 1]
        if (ring[i + 1] > maxLat) maxLat = ring[i + 1]
      }
    }
  }
  return { minLon, maxLon, minLat, maxLat }
}

function projector(b: ReturnType<typeof boundsOf>) {
  const lonSpan = Math.max(1e-6, b.maxLon - b.minLon)
  const latSpan = Math.max(1e-6, b.maxLat - b.minLat)
  const scale = Math.min(
    (VIEW_W - PAD_X * 2) / lonSpan,
    (VIEW_H - PAD_Y * 2) / latSpan,
  )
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

export function SvgDistrictMap({
  features, values, max, selected, onSelect, height = 560,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState<string | null>(null)

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) =>
      setBox({ w: e.contentRect.width, h: e.contentRect.height }),
    )
    ro.observe(el)
    setBox({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  const byKey = useMemo(() => {
    const m = new Map<string, MapDistrict>()
    for (const v of values) m.set(matchKey(v.district), v)
    return m
  }, [values])

  const project = useMemo(() => projector(boundsOf(features)), [features])

  const shapes = useMemo(
    () => features.map((f) => ({ feature: f, d: pathFor(f, project) })),
    [features, project],
  )

  /**
   * The SVG is letterboxed inside the container by `xMidYMid meet`, so a
   * viewBox coordinate is not a container pixel. Callouts are plain HTML
   * positioned over the top, so they need the real transform.
   */
  const toPixels = useMemo(() => {
    const scale = Math.min(box.w / VIEW_W, box.h / VIEW_H)
    const dx = (box.w - VIEW_W * scale) / 2
    const dy = (box.h - VIEW_H * scale) / 2
    return (x: number, y: number): [number, number] => [dx + x * scale, dy + y * scale]
  }, [box])

  const callouts: CalloutDatum[] = useMemo(() => {
    if (box.w <= 0 || box.h <= 0) return []
    const out: CalloutDatum[] = []
    for (const v of values) {
      const name = canonicalDistrict(v.district)
      const c = DISTRICT_CENTROIDS[name]
      if (!c) continue
      const [vx, vy] = project(c[1], c[0])
      const [x, y] = toPixels(vx, vy)
      out.push({
        district: name,
        x,
        y,
        value: v.value,
        previous: v.previous,
        changePct: v.changePct,
        shade: shadeFor(v.value, max),
        markerOnly: isMarkerOnly(name),
      })
    }
    return out
  }, [values, project, toPixels, box, max])

  const active = hover ?? selected ?? null

  return (
    <div ref={hostRef} className="relative rounded-lg bg-slate-50" style={{ height }}>
      <style>{`
        .dc-shape { transition: fill 160ms ease, stroke 160ms ease; cursor: pointer; }
        .dc-shape:hover { stroke: #0f172a; stroke-width: 1.8; }
      `}</style>
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="xMidYMid meet"
        className="absolute inset-0 h-full w-full"
        role="img"
        aria-label="District heat map"
      >
        {shapes.map(({ feature, d }) => {
          const row = byKey.get(matchKey(feature.district))
          const isActive = active != null && matchKey(active) === matchKey(feature.district)
          return (
            <path
              key={feature.district}
              className="dc-shape"
              d={d}
              fill={shadeFor(row?.value ?? 0, max)}
              fillOpacity={0.9}
              stroke={isActive ? "#0f172a" : "#ffffff"}
              strokeWidth={isActive ? 2.2 : 0.9}
              onMouseEnter={() => setHover(feature.district)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(feature.district)}
            />
          )
        })}
      </svg>

      <DistrictCallouts
        data={callouts}
        width={box.w}
        height={box.h}
        selected={active}
        onSelect={onSelect}
      />
    </div>
  )
}

/** Parse a GeoJSON FeatureCollection into the flat rings this renderer draws. */
export function parseGeoJson(raw: unknown): GeoFeature[] {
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
