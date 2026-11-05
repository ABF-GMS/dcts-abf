"use client"

/**
 * District choropleth drawn over a Google basemap.
 *
 * Google Maps has no Indian district boundaries, so the shapes come from
 * `public/geo/punjab-districts.geojson` and go into the Data layer, which is
 * the supported way to style arbitrary polygons on a Google map. The basemap
 * underneath is what Google actually adds: towns, roads and the surrounding
 * states, so an inspector reading the screen can place a district without
 * already knowing the shape of Punjab.
 *
 * The map is deliberately immobile — no scroll zoom, no drag, no controls.
 * Callout cards are positioned in the margins and tied to their districts by
 * leader lines, and that only holds together while the projection stays put.
 * A map you can pan is a map whose labels slide off their subjects.
 *
 * Anything that stops this rendering — no API key, Google unreachable, the
 * boundary file missing — is reported through `onUnavailable` so the page can
 * fall back to the tile grid rather than showing an empty rectangle.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Loader } from "@googlemaps/js-api-loader"
import {
  DISTRICT_CENTROIDS,
  PUNJAB_BOUNDS,
  canonicalDistrict,
  isMarkerOnly,
  matchKey,
  shadeFor,
  worthLabelling,
} from "@/lib/districts"
import { DistrictCallouts, type CalloutDatum } from "./DistrictCallouts"

export interface MapDistrict {
  district: string
  value: number
  /**
   * The same measure over the preceding period of equal length. Optional
   * because not every screen using this map has one — a firm's district
   * footprint is a single snapshot, and inventing a previous value of zero
   * there would read as "all of this is new", which is not what it means.
   */
  previous?: number
  /** null when the previous period was zero; undefined when there is none. */
  changePct?: number | null
}

interface Props {
  values: MapDistrict[]
  max: number
  selected?: string | null
  onSelect?: (district: string) => void
  /** Called once if the map cannot be shown, with a reason for the operator. */
  onUnavailable?: (reason: string) => void
  height?: number
}

const GEOJSON_URL = "/geo/punjab-districts.geojson"

/**
 * Leave room down both sides for callout cards, so `fitBounds` seats Punjab
 * in the middle band rather than filling the frame edge to edge.
 */
const FIT_PADDING = { top: 16, bottom: 16, left: 168, right: 168 }

/** Web Mercator's y, the projection Google Maps draws in. */
function mercatorY(lat: number): number {
  return Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
}

/** Mute the basemap so the shading on top is what the eye lands on. */
const BASEMAP_STYLE: google.maps.MapTypeStyle[] = [
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "road", stylers: [{ saturation: -70 }, { lightness: 40 }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", stylers: [{ saturation: -40 }, { lightness: 30 }] },
  { featureType: "water", stylers: [{ saturation: -30 }, { lightness: 20 }] },
]

export function GoogleDistrictMap({
  values, max, selected, onSelect, onUnavailable, height = 560,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<google.maps.Map | null>(null)
  const [ready, setReady] = useState(false)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [bounds, setBounds] = useState<google.maps.LatLngBoundsLiteral | null>(null)
  const [hover, setHover] = useState<string | null>(null)

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
  const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID

  // Value lookup the Data layer's style callback can consult per feature.
  const byKey = useMemo(() => {
    const m = new Map<string, MapDistrict>()
    for (const v of values) m.set(matchKey(v.district), v)
    return m
  }, [values])

  // Mirrored into refs because the Data layer's style and click callbacks are
  // registered once, outside React's render, and would otherwise close over
  // whichever values happened to be current when the map was first built.
  // Written in an effect rather than during render: effects run in
  // declaration order, so these are up to date before the restyle below.
  const byKeyRef = useRef(byKey)
  const maxRef = useRef(max)
  const selectedRef = useRef(selected)
  const onSelectRef = useRef(onSelect)

  useEffect(() => {
    byKeyRef.current = byKey
    maxRef.current = max
    selectedRef.current = selected
    onSelectRef.current = onSelect
  })

  const styleFor = useCallback(
    (feature: google.maps.Data.Feature): google.maps.Data.StyleOptions => {
      const name = String(feature.getProperty("district") ?? "")
      const row = byKeyRef.current.get(matchKey(name))
      const isSel =
        selectedRef.current != null &&
        matchKey(selectedRef.current) === matchKey(name)
      const value = row?.value ?? 0
      return {
        fillColor: shadeFor(value, maxRef.current),
        // A district where nothing moved is barely tinted, so the basemap —
        // the whole reason for being on Google rather than a bare SVG — stays
        // readable underneath it. Districts that did move take a solid enough
        // fill to carry their colour.
        fillOpacity: value > 0 ? 0.78 : 0.22,
        // Slate rather than white. Over terrain tiles a white hairline
        // disappears completely, and a choropleth whose districts you cannot
        // make out is just a tinted map.
        strokeColor: isSel ? "#0f172a" : "#334155",
        strokeWeight: isSel ? 2.6 : 1.1,
        strokeOpacity: isSel ? 1 : 0.55,
        cursor: "pointer",
        zIndex: isSel ? 3 : 1,
      }
    },
    [],
  )

  // ── Build the map once ─────────────────────────────────────────────────
  useEffect(() => {
    if (!apiKey) {
      onUnavailable?.("No NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is set.")
      return
    }
    let cancelled = false

    const loader = new Loader({ apiKey, version: "weekly" })
    loader
      .importLibrary("maps")
      .then((lib) => {
        if (cancelled || !hostRef.current) return
        const map = new lib.Map(hostRef.current, {
          // Without this, `fitBounds` may only land on whole zoom levels. When
          // Punjab plus the callout margins doesn't quite fit at zoom N it
          // drops to N-1, which halves the scale and leaves the state a patch
          // in the middle of Himachal and Rajasthan. Fractional zoom lets it
          // settle exactly on the bounds we asked for.
          isFractionalZoomEnabled: true,
          mapId: mapId || undefined,
          // A styled map is configured in the Cloud console when a mapId is
          // in play, and passing `styles` as well is an error there.
          styles: mapId ? undefined : BASEMAP_STYLE,
          disableDefaultUI: true,
          gestureHandling: "none",
          keyboardShortcuts: false,
          clickableIcons: false,
          backgroundColor: "#eef2f7",
        })
        mapRef.current = map
        map.fitBounds(PUNJAB_BOUNDS, FIT_PADDING)

        map.data.setStyle(styleFor)
        map.data.loadGeoJson(GEOJSON_URL, { idPropertyName: "district" }, (feats) => {
          if (cancelled) return
          if (!feats.length) {
            onUnavailable?.(`No features parsed from ${GEOJSON_URL}.`)
            return
          }
          setReady(true)
        })

        map.data.addListener("click", (e: google.maps.Data.MouseEvent) => {
          const name = String(e.feature.getProperty("district") ?? "")
          if (name) onSelectRef.current?.(name)
        })
        map.data.addListener("mouseover", (e: google.maps.Data.MouseEvent) => {
          setHover(String(e.feature.getProperty("district") ?? "") || null)
        })
        map.data.addListener("mouseout", () => setHover(null))

        // Bounds are only trustworthy once the map has settled; everything
        // positioned in the margins is derived from them.
        map.addListener("idle", () => {
          const b = map.getBounds()
          if (b) setBounds(b.toJSON())
        })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        onUnavailable?.(
          `Google Maps failed to load: ${err instanceof Error ? err.message : String(err)}`,
        )
      })

    return () => {
      cancelled = true
    }
    // Built once. Data changes are pushed in through the effects below, which
    // is cheaper and avoids the map flashing on every refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, mapId])

  // ── Re-shade when the figures or the selection change ──────────────────
  useEffect(() => {
    if (ready) mapRef.current?.data.setStyle(styleFor)
  }, [ready, byKey, max, selected, styleFor])

  // ── Re-frame whenever the container changes size ───────────────────────
  // `fitBounds` at construction time is computed against whatever width the
  // div happened to have then. Collapse the sidebar or resize the window and
  // the zoom is left over from the old size, with Punjab off-centre. The map
  // is immobile, so there is no user viewport to fight with here.
  useEffect(() => {
    if (!ready || box.w <= 0 || box.h <= 0) return
    mapRef.current?.fitBounds(PUNJAB_BOUNDS, FIT_PADDING)
  }, [ready, box])

  // ── Track the container so callouts can be laid out in its margins ─────
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect
      setBox({ w: r.width, h: r.height })
    })
    ro.observe(el)
    setBox({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  // ── Project district label points into container pixels ────────────────
  const callouts: CalloutDatum[] = useMemo(() => {
    if (!bounds || box.w <= 0 || box.h <= 0) return []
    const { north, south, east, west } = bounds
    const yN = mercatorY(north)
    const ySpan = yN - mercatorY(south)
    const xSpan = east - west
    if (!Number.isFinite(ySpan) || ySpan <= 0 || xSpan <= 0) return []

    const out: CalloutDatum[] = []
    for (const v of values) {
      if (!worthLabelling(v, selected)) continue
      const name = canonicalDistrict(v.district)
      const c = DISTRICT_CENTROIDS[name]
      if (!c) continue
      const [lat, lng] = c
      const x = ((lng - west) / xSpan) * box.w
      const y = ((yN - mercatorY(lat)) / ySpan) * box.h
      if (x < 0 || y < 0 || x > box.w || y > box.h) continue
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
  }, [values, bounds, box, max, selected])

  const hovered = hover ?? selected ?? null

  return (
    <div className="relative" style={{ height }}>
      <div ref={hostRef} className="absolute inset-0 rounded-lg overflow-hidden" />

      {ready && (
        <DistrictCallouts
          data={callouts}
          width={box.w}
          height={box.h}
          selected={hovered}
          onSelect={onSelect}
        />
      )}

      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-slate-50 text-sm text-gray-400">
          Loading map…
        </div>
      )}

      {/* Google's terms require the attribution Maps draws itself to stay
          visible; this note is only about the boundaries laid over it. */}
      {ready && (
        <p className="absolute bottom-1 left-2 text-[9px] text-gray-500/80">
          District boundaries: Census 2011 (2014 update)
        </p>
      )}
    </div>
  )
}
