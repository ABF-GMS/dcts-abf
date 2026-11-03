"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Building2, ChevronDown, ChevronRight, GitBranch, MapPin, Truck,
} from "lucide-react"
import { apiGet } from "@/lib/api"
import { analysisApi } from "@/lib/analysis"
import { AdminMonitoringTabs } from "@/components/PortalSectionTabs"
import { NODE_TYPE_LABELS } from "@/types"
import type {
  FlowchartNode,
  FlowchartResponse,
  Formulation,
  FormulationListResponse,
  StakeholderListResponse,
} from "@/types"

const TYPE_TONE: Record<string, string> = {
  MANUFACTURER: "bg-violet-50 text-violet-700 ring-violet-200",
  CF_AGENT: "bg-sky-50 text-sky-700 ring-sky-200",
  WHOLESALER: "bg-amber-50 text-amber-700 ring-amber-200",
  RETAILER: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  HOSPITAL: "bg-rose-50 text-rose-700 ring-rose-200",
  DE_ADDICTION_CENTER: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200",
}

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toISOString().slice(0, 10)
}

function TreeNode({ node, depth }: { node: FlowchartNode; depth: number }) {
  const [open, setOpen] = useState(depth < 2)
  const hasKids = node.children.length > 0
  return (
    <li className="relative">
      <div
        className={`flex items-start gap-2 py-1.5 ${depth > 0 ? "pl-4 border-l border-gray-200 ml-2" : ""}`}
      >
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          disabled={!hasKids}
          className={`mt-0.5 shrink-0 ${hasKids ? "text-gray-400 hover:text-gray-700" : "text-transparent"}`}
          aria-label={open ? "Collapse" : "Expand"}
        >
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-sm text-gray-900 truncate">
              {node.trade_name}
            </span>
            <span
              className={`text-[10px] uppercase tracking-wide rounded px-1.5 py-0.5 ring-1 ${
                TYPE_TONE[node.node_type] ?? "bg-gray-50 text-gray-600 ring-gray-200"
              }`}
            >
              {NODE_TYPE_LABELS[node.node_type]}
            </span>
            {node.ufid && (
              <span className="text-[10px] text-gray-400 font-mono">{node.ufid}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-500 mt-0.5">
            <span className="flex items-center gap-1">
              <MapPin className="h-3 w-3" />
              {node.district}
              {node.state && node.state !== "Punjab" ? `, ${node.state}` : ""}
            </span>
            {node.dispatched_qty > 0 && (
              <span className="flex items-center gap-1 text-gray-700 font-medium tabular-nums">
                <Truck className="h-3 w-3" />
                {fmt(node.dispatched_qty)} units received
              </span>
            )}
            {node.in_transit_qty > 0 && (
              <span className="tabular-nums text-amber-600">
                {fmt(node.in_transit_qty)} in transit
              </span>
            )}
          </div>
        </div>
      </div>
      {hasKids && open && (
        <ul className="ml-4">
          {node.children.map((c) => (
            <TreeNode key={`${c.node_id}-${depth}`} node={c} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  )
}

export default function AdminFlowchartPage() {
  const [fromDate, setFromDate] = useState(isoDaysAgo(90))
  const [toDate, setToDate] = useState(new Date().toISOString().slice(0, 10))
  const [manufacturerId, setManufacturerId] = useState("")
  const [drugCode, setDrugCode] = useState("")

  const { data: formulations } = useQuery<FormulationListResponse>({
    queryKey: ["formulations"],
    queryFn: () => apiGet("/v1/inspector/formulations"),
    staleTime: 5 * 60_000,
  })

  const { data: nodes } = useQuery<StakeholderListResponse>({
    queryKey: ["admin", "stakeholders", "MANUFACTURER"],
    queryFn: () => analysisApi.stakeholders({ node_type: "MANUFACTURER" }),
    staleTime: 5 * 60_000,
  })

  const manufacturers = useMemo(() => nodes?.items ?? [], [nodes])

  const ready = Boolean(fromDate && toDate)
  const { data, isLoading } = useQuery<FlowchartResponse>({
    queryKey: ["admin", "flowchart", fromDate, toDate, manufacturerId, drugCode],
    queryFn: () =>
      analysisApi.flowchart({
        from_date: fromDate,
        to_date: toDate,
        manufacturer_id: manufacturerId || undefined,
        drug_code: drugCode || undefined,
      }),
    enabled: ready,
  })

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <AdminMonitoringTabs />
      <header>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
          <GitBranch className="h-5 w-5 text-violet-600" />
          Flowchart
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Batch tracking from manufacturer down to retailers, hospitals and
          de-addiction centres. Pick a window, then narrow by manufacturer or drug.
        </p>
      </header>

      {/* ── Filters ────────────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">From</label>
          <input
            type="date"
            value={fromDate}
            max={toDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">To</label>
          <input
            type="date"
            value={toDate}
            min={fromDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">
            Manufacturer
          </label>
          <select
            value={manufacturerId}
            onChange={(e) => setManufacturerId(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="">All manufacturers</option>
            {manufacturers.map((m) => (
              <option key={m.node_id} value={m.node_id}>
                {m.trade_name}
                {m.is_external_manufacturer ? ` · ${m.state} (recorded)` : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">Drug</label>
          <select
            value={drugCode}
            onChange={(e) => setDrugCode(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="">All molecules</option>
            {(formulations?.items ?? []).map((f: Formulation) => (
              <option key={f.drug_code} value={f.drug_code}>
                {f.generic_name} ({f.drug_code})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* ── Tree ───────────────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        {data && (
          <div className="flex flex-wrap gap-5 text-xs text-gray-500 mb-4 pb-3 border-b border-gray-100">
            <span>
              <span className="font-semibold text-gray-900 tabular-nums">
                {fmt(data.total_dispatched_qty)}
              </span>{" "}
              units delivered
            </span>
            <span>
              <span className="font-semibold text-gray-900 tabular-nums">
                {data.entity_count}
              </span>{" "}
              entities in the chain
            </span>
          </div>
        )}

        {isLoading ? (
          <div className="h-56 flex items-center justify-center text-sm text-gray-400">
            Building the tree…
          </div>
        ) : !data?.roots.length ? (
          <div className="h-56 flex flex-col items-center justify-center text-center">
            <Building2 className="h-10 w-10 text-gray-200" />
            <p className="text-sm text-gray-400 mt-3">
              No movement in this window. Widen the dates or clear a filter.
            </p>
          </div>
        ) : (
          <ul className="space-y-1">
            {data.roots.map((r) => (
              <TreeNode key={r.node_id} node={r} depth={0} />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
