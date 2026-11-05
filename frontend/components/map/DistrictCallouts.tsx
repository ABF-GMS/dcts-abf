"use client"

/**
 * Callout cards fanned around the heat map, each tied to its district by a
 * leader line.
 *
 * The point of the design is that a shaded district tells you *where* but not
 * *how much* or *which way*. The cards carry the figure, the previous
 * period's figure beneath it and the direction of travel, so the map answers
 * "is Ludhiana getting worse?" without anyone clicking anything.
 *
 * This component is pure: it is handed pixel positions and lays cards out
 * against them. Whatever owns the map works out where each district sits on
 * screen. That keeps the fiddly projection work in one place and leaves the
 * layout here testable with plain numbers.
 */

import { useMemo } from "react"

export interface CalloutDatum {
  district: string
  /** Pixel position of the district's label point within the map container. */
  x: number
  y: number
  value: number
  /** Omitted on screens that have no preceding period to compare against. */
  previous?: number
  /** null when the previous period was zero — "up from nothing" has no ratio. */
  changePct?: number | null
  /** Shade of the district itself, repeated on the card so the two read as one. */
  shade: string
  /** True for a district drawn as a marker because no polygon exists for it. */
  markerOnly?: boolean
}

interface Props {
  data: CalloutDatum[]
  width: number
  height: number
  selected?: string | null
  onSelect?: (district: string) => void
}

const CARD_W = 136
const CARD_H = 58
const GAP = 8
const EDGE = 6
/** A card must clear the top and bottom of the frame by this much. */
const MARGIN = 4

interface Placed extends CalloutDatum {
  side: "left" | "right"
  cardX: number
  cardY: number
}

/**
 * Drop each district into a vertical slot on whichever side it already leans
 * towards, nearest its own latitude, one card per slot.
 *
 * Cards are assigned in descending order of value so that when a side runs
 * out of slots it is the smallest district that goes unlabelled, never the
 * one the screen exists to draw attention to.
 */
function layout(data: CalloutDatum[], width: number, height: number): Placed[] {
  const slotCount = Math.max(1, Math.floor((height - MARGIN * 2 + GAP) / (CARD_H + GAP)))
  const span = slotCount * (CARD_H + GAP) - GAP
  const top = Math.max(MARGIN, (height - span) / 2)
  const slotY = (i: number) => top + i * (CARD_H + GAP)

  const taken: Record<"left" | "right", (Placed | null)[]> = {
    left: Array(slotCount).fill(null),
    right: Array(slotCount).fill(null),
  }

  const mid = width / 2
  const byValue = [...data].sort((a, b) => b.value - a.value)
  const placed: Placed[] = []

  for (const d of byValue) {
    const preferred: "left" | "right" = d.x < mid ? "left" : "right"
    // The district's own height, expressed as a slot index.
    const ideal = Math.round((d.y - top) / (CARD_H + GAP))

    let chosen: { side: "left" | "right"; slot: number } | null = null
    // Try the near side first, then the far one, walking outwards from the
    // slot level with the district so a card ends up as close to its own
    // latitude as the queue allows.
    for (const side of [preferred, preferred === "left" ? "right" : "left"] as const) {
      for (let r = 0; r < slotCount; r++) {
        for (const slot of r === 0 ? [ideal] : [ideal - r, ideal + r]) {
          if (slot < 0 || slot >= slotCount) continue
          if (taken[side][slot]) continue
          chosen = { side, slot }
          break
        }
        if (chosen) break
      }
      if (chosen) break
    }
    if (!chosen) continue // every slot on both sides is full; this one goes unlabelled

    const p: Placed = {
      ...d,
      side: chosen.side,
      cardX: chosen.side === "left" ? EDGE : width - EDGE - CARD_W,
      cardY: slotY(chosen.slot),
    }
    taken[chosen.side][chosen.slot] = p
    placed.push(p)
  }
  return placed
}

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

/** Up is bad here: more of a controlled drug moving is what we watch for. */
function toneFor(pct: number | null | undefined): string {
  if (pct === null || pct === undefined) return "#94a3b8"
  if (pct > 0) return "#dc2626"
  if (pct < 0) return "#059669"
  return "#94a3b8"
}

export function DistrictCallouts({ data, width, height, selected, onSelect }: Props) {
  const placed = useMemo(
    () => (width > 0 && height > 0 ? layout(data, width, height) : []),
    [data, width, height],
  )
  /** Comparison rows only appear when the data actually carries one. */
  const comparing = data.some((d) => d.previous !== undefined)

  if (!placed.length) return null

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Leader lines sit under the cards but over the map. */}
      <svg
        className="absolute inset-0"
        width={width}
        height={height}
        aria-hidden="true"
      >
        {placed.map((p) => {
          // Leave the card from the edge facing the map, run a short stub out,
          // then straight to the district. The stub is what stops the line
          // appearing to sprout from the middle of the text.
          const fromX = p.side === "left" ? p.cardX + CARD_W : p.cardX
          const fromY = p.cardY + CARD_H / 2
          const stubX = p.side === "left" ? fromX + 10 : fromX - 10
          const isSel = selected === p.district
          return (
            <g key={p.district}>
              <polyline
                points={`${fromX},${fromY} ${stubX},${fromY} ${p.x},${p.y}`}
                fill="none"
                stroke={isSel ? "#0f172a" : "#64748b"}
                strokeWidth={isSel ? 1.6 : 1}
                strokeOpacity={isSel ? 0.9 : 0.55}
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={isSel ? 5 : 3.5}
                fill={p.shade}
                stroke={isSel ? "#0f172a" : "#ffffff"}
                strokeWidth={1.5}
              />
              {p.markerOnly && (
                // A ring marks a district we are placing by hand because no
                // boundary exists for it, so nobody reads it as a measured shape.
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={8}
                  fill="none"
                  stroke="#0f172a"
                  strokeWidth={1}
                  strokeDasharray="2 2"
                  strokeOpacity={0.5}
                />
              )}
            </g>
          )
        })}
      </svg>

      {placed.map((p) => {
        const isSel = selected === p.district
        const tone = toneFor(p.changePct)
        return (
          <button
            key={p.district}
            type="button"
            onClick={() => onSelect?.(p.district)}
            style={{
              left: p.cardX,
              top: p.cardY,
              width: CARD_W,
              height: comparing ? CARD_H : CARD_H - 14,
            }}
            className={`pointer-events-auto absolute rounded-md bg-white/95 backdrop-blur-[2px] px-2 py-1.5 text-left shadow-sm ring-1 transition-shadow ${
              isSel ? "ring-2 ring-slate-900" : "ring-black/10 hover:ring-slate-400"
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[2px] ring-1 ring-black/10"
                style={{ backgroundColor: p.shade }}
              />
              <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-gray-600">
                {p.district}
              </span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-1">
              <span className="text-[15px] font-bold leading-none tabular-nums text-gray-900">
                {fmt(p.value)}
              </span>
              {p.previous !== undefined && (
                <span
                  className="flex items-center gap-0.5 text-[10px] font-semibold leading-none tabular-nums"
                  style={{ color: tone }}
                >
                  {p.changePct === null || p.changePct === undefined ? (
                    "new"
                  ) : (
                    <>
                      <svg width="7" height="7" viewBox="0 0 8 8" aria-hidden="true">
                        {p.changePct > 0 ? (
                          <path d="M4 0 L8 7 L0 7 Z" fill={tone} />
                        ) : p.changePct < 0 ? (
                          <path d="M4 8 L0 1 L8 1 Z" fill={tone} />
                        ) : (
                          <rect x="0" y="3" width="8" height="2" fill={tone} />
                        )}
                      </svg>
                      {Math.abs(p.changePct)}%
                    </>
                  )}
                </span>
              )}
            </div>
            {p.previous !== undefined && (
              <div className="mt-0.5 text-[9px] leading-none tabular-nums text-gray-400">
                was {fmt(p.previous)}
              </div>
            )}
          </button>
        )
      })}
    </div>
  )
}
