"use client"

import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Building2, GitBranch, PackageSearch, Search, X } from "lucide-react"
import { apiGet } from "@/lib/api"
import { analysisApi } from "@/lib/analysis"
import { AdminMonitoringTabs } from "@/components/PortalSectionTabs"
import { SupplyChainFlow } from "@/components/flow/SupplyChainFlow"
import type {
  FlowchartResponse,
  Formulation,
  FormulationListResponse,
  StakeholderListResponse,
} from "@/types"

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toISOString().slice(0, 10)
}

/**
 * Hold a value still until typing stops.
 *
 * The batch box searches as you type rather than making you press Enter, and
 * without this every keystroke would rebuild the whole tree server-side.
 */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return settled
}

export default function AdminFlowchartPage() {
  const [fromDate, setFromDate] = useState(isoDaysAgo(90))
  const [toDate, setToDate] = useState(new Date().toISOString().slice(0, 10))
  const [manufacturerId, setManufacturerId] = useState("")
  const [drugCode, setDrugCode] = useState("")
  const [batchInput, setBatchInput] = useState("")
  const batchNo = useDebounced(batchInput.trim(), 350)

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
    queryKey: ["admin", "flowchart", fromDate, toDate, manufacturerId, drugCode, batchNo],
    queryFn: () =>
      analysisApi.flowchart({
        from_date: fromDate,
        to_date: toDate,
        manufacturer_id: manufacturerId || undefined,
        drug_code: drugCode || undefined,
        batch_no: batchNo || undefined,
      }),
    enabled: ready,
  })

  const roots = useMemo(() => data?.roots ?? [], [data])

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-6">
      <AdminMonitoringTabs />
      <header>
        <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900">
          <GitBranch className="h-5 w-5 text-violet-600" />
          Flowchart
        </h1>
        <p className="mt-0.5 text-sm text-gray-500">
          Batch tracking from manufacturer down to retailers, hospitals and
          de-addiction centres. Search a batch number to follow one consignment,
          or leave it empty to see everything in the window. Click a box to open
          the tier beneath it.
        </p>
      </header>

      {/* ── Batch search ───────────────────────────────────────────────── */}
      {/* Separated from the filters below because it is a different question:
          the filters narrow "what moved", this asks "where did this one
          batch go", which is how an inspector working a specific complaint
          arrives at the screen. */}
      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <label
          htmlFor="batch-search"
          className="text-[11px] uppercase tracking-wide text-gray-500"
        >
          Batch number
        </label>
        <div className="relative mt-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            id="batch-search"
            type="search"
            value={batchInput}
            onChange={(e) => setBatchInput(e.target.value)}
            placeholder="Trace a single batch, e.g. BT-2026-01"
            className="w-full rounded-md border border-gray-200 bg-white py-2 pl-8 pr-8 text-sm"
          />
          {batchInput && (
            <button
              type="button"
              onClick={() => setBatchInput("")}
              aria-label="Clear batch number"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <p className="mt-1.5 text-[11px] text-gray-400">
          Matched exactly, ignoring case. Leave empty to see every batch in the
          window.
        </p>
      </div>

      {/* ── Filters ────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-2 md:grid-cols-4">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">From</label>
          <input
            type="date"
            value={fromDate}
            max={toDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">To</label>
          <input
            type="date"
            value={toDate}
            min={fromDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">
            Manufacturer
          </label>
          <select
            value={manufacturerId}
            onChange={(e) => setManufacturerId(e.target.value)}
            className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm"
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
            className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm"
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

      {/* ── Chart ──────────────────────────────────────────────────────── */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        {data && (
          <div className="mb-4 flex flex-wrap gap-5 border-b border-gray-100 pb-3 text-xs text-gray-500">
            <span>
              <span className="font-semibold tabular-nums text-gray-900">
                {fmt(data.total_dispatched_qty)}
              </span>{" "}
              units delivered
            </span>
            <span>
              <span className="font-semibold tabular-nums text-gray-900">
                {data.entity_count}
              </span>{" "}
              entities in the chain
            </span>
          </div>
        )}

        {/* A batch number is the manufacturer's own reference and is unique
            only per manufacturer, so two firms can legitimately use the same
            one. Say so rather than silently drawing both as if they were one
            consignment. */}
        {!isLoading && batchNo && data && data.matching_batches > 1 && (
          <div className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-[11px] text-amber-800 ring-1 ring-amber-200">
            {data.matching_batches} registered batches carry the number{" "}
            <span className="font-semibold">{batchNo}</span> — batch numbers are
            each manufacturer&apos;s own reference. All of them are drawn below.
            Pick a manufacturer to narrow it to one.
          </div>
        )}

        {isLoading ? (
          <div className="flex h-56 items-center justify-center text-sm text-gray-400">
            Building the chart…
          </div>
        ) : !roots.length ? (
          <div className="flex h-56 flex-col items-center justify-center px-6 text-center">
            {batchNo ? <PackageSearch className="h-10 w-10 text-gray-200" />
                     : <Building2 className="h-10 w-10 text-gray-200" />}
            <p className="mt-3 max-w-md text-sm text-gray-400">
              {!batchNo ? (
                "No movement in this window. Widen the dates or clear a filter."
              ) : data && data.matching_batches === 0 ? (
                <>
                  No batch is registered with the number{" "}
                  <span className="font-semibold text-gray-600">{batchNo}</span>.
                  Check the number — this is the manufacturer&apos;s own
                  reference, not the internal batch ID.
                </>
              ) : (
                <>
                  Batch{" "}
                  <span className="font-semibold text-gray-600">{batchNo}</span>{" "}
                  is registered, but recorded no movement between {fromDate} and{" "}
                  {toDate}. Widen the dates, or clear the manufacturer and drug
                  filters.
                </>
              )}
            </p>
          </div>
        ) : (
          <SupplyChainFlow
            roots={roots}
            resetKey={`${fromDate}|${toDate}|${manufacturerId}|${drugCode}|${batchNo}`}
          />
        )}
      </div>
    </div>
  )
}
