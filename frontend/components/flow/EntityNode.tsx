"use client"

/**
 * One firm in the supply-chain flowchart.
 *
 * The whole box is the expand control, not just the chevron: on a diagram
 * this dense a 14-pixel target is a nuisance, and there is nothing else a
 * click on a box could usefully mean. The chevron stays because it is what
 * tells you the box *has* another level under it, and the count beside it
 * says how much is hidden without making you open it to find out.
 */

import { memo } from "react"
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react"
import { ChevronDown, ChevronRight, MapPin, Truck } from "lucide-react"
import { NODE_TYPE_LABELS } from "@/types"

/** Tier colours. Reading down the chart, the hue says which tier you are on. */
export const TYPE_TONE: Record<string, string> = {
  MANUFACTURER: "bg-violet-50 text-violet-700 ring-violet-200",
  CF_AGENT: "bg-sky-50 text-sky-700 ring-sky-200",
  WHOLESALER: "bg-amber-50 text-amber-700 ring-amber-200",
  RETAILER: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  HOSPITAL: "bg-rose-50 text-rose-700 ring-rose-200",
  DE_ADDICTION_CENTER: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200",
}

const TYPE_EDGE: Record<string, string> = {
  MANUFACTURER: "#7c3aed",
  CF_AGENT: "#0284c7",
  WHOLESALER: "#d97706",
  RETAILER: "#059669",
  HOSPITAL: "#e11d48",
  DE_ADDICTION_CENTER: "#c026d3",
}

export interface EntityNodeData extends Record<string, unknown> {
  tradeName: string
  nodeType: string
  ufid: string | null
  district: string
  state: string | null
  dispatchedQty: number
  inTransitQty: number
  childCount: number
  expanded: boolean
  isRoot: boolean
  selected: boolean
}

export type EntityNodeType = Node<EntityNodeData, "entity">

export const ENTITY_NODE_W = 196
export const ENTITY_NODE_H = 84

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

function EntityNodeInner({ data }: NodeProps<EntityNodeType>) {
  const hasKids = data.childCount > 0
  const accent = TYPE_EDGE[data.nodeType] ?? "#64748b"

  return (
    <div
      role={hasKids ? "button" : undefined}
      aria-expanded={hasKids ? data.expanded : undefined}
      tabIndex={hasKids ? 0 : undefined}
      onKeyDown={(e) => {
        // The canvas owns the click handler, so keyboard activation raises a
        // real click rather than reaching for a callback of its own.
        if (hasKids && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault()
          e.currentTarget.click()
        }
      }}
      style={{ width: ENTITY_NODE_W, height: ENTITY_NODE_H, borderTopColor: accent }}
      className={`group relative rounded-lg border border-t-[3px] bg-white px-2.5 py-1.5 text-left shadow-sm transition-shadow ${
        hasKids ? "cursor-pointer hover:shadow-md" : "cursor-default"
      } ${
        data.selected ? "border-slate-900 ring-2 ring-slate-900" : "border-gray-200"
      }`}
    >
      {!data.isRoot && (
        <Handle type="target" position={Position.Top} className="!h-1.5 !w-1.5 !border-0 !bg-gray-300" />
      )}

      <div className="flex items-start gap-1">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight text-gray-900">
          {data.tradeName}
        </span>
        {hasKids && (
          <span className="flex shrink-0 items-center gap-0.5 text-[10px] font-semibold text-gray-400 group-hover:text-gray-700">
            {data.expanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <>
                <ChevronRight className="h-3.5 w-3.5" />
                {data.childCount}
              </>
            )}
          </span>
        )}
      </div>

      <div className="mt-1 flex items-center gap-1">
        <span
          className={`rounded px-1 py-px text-[9px] uppercase tracking-wide ring-1 ${
            TYPE_TONE[data.nodeType] ?? "bg-gray-50 text-gray-600 ring-gray-200"
          }`}
        >
          {NODE_TYPE_LABELS[data.nodeType as keyof typeof NODE_TYPE_LABELS] ?? data.nodeType}
        </span>
        <span className="flex min-w-0 items-center gap-0.5 text-[10px] text-gray-500">
          <MapPin className="h-2.5 w-2.5 shrink-0" />
          <span className="truncate">{data.district}</span>
        </span>
      </div>

      <div className="mt-1 flex items-center gap-2 text-[10px] leading-none">
        {data.dispatchedQty > 0 ? (
          <span className="flex items-center gap-0.5 font-medium tabular-nums text-gray-700">
            <Truck className="h-2.5 w-2.5" />
            {fmt(data.dispatchedQty)}
          </span>
        ) : (
          <span className="text-gray-300">—</span>
        )}
        {data.inTransitQty > 0 && (
          <span className="tabular-nums text-amber-600">
            +{fmt(data.inTransitQty)} in transit
          </span>
        )}
      </div>

      {hasKids && (
        <Handle type="source" position={Position.Bottom} className="!h-1.5 !w-1.5 !border-0 !bg-gray-300" />
      )}
    </div>
  )
}

export const EntityNode = memo(EntityNodeInner)
