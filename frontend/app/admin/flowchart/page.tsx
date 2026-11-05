"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Building2, GitBranch } from "lucide-react"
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
          de-addiction centres. Click a box to open the tier beneath it.
        </p>
      </header>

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

        {isLoading ? (
          <div className="flex h-56 items-center justify-center text-sm text-gray-400">
            Building the chart…
          </div>
        ) : !roots.length ? (
          <div className="flex h-56 flex-col items-center justify-center text-center">
            <Building2 className="h-10 w-10 text-gray-200" />
            <p className="mt-3 text-sm text-gray-400">
              No movement in this window. Widen the dates or clear a filter.
            </p>
          </div>
        ) : (
          <SupplyChainFlow
            roots={roots}
            resetKey={`${fromDate}|${toDate}|${manufacturerId}|${drugCode}`}
          />
        )}
      </div>
    </div>
  )
}
