"use client"

import { Fragment, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Boxes, ChevronDown, ChevronRight } from "lucide-react"
import { apiGet } from "@/lib/api"
import type {
  DistrictStockResponse,
  Formulation,
  FormulationListResponse,
  ScheduleClass,
} from "@/types"

type SchedFilter = "all" | ScheduleClass

const SCHED_COLOR: Record<ScheduleClass, string> = {
  H:  "bg-slate-100 text-slate-700",
  H1: "bg-amber-100 text-amber-800",
  X:  "bg-red-100 text-red-700",
}

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

export default function AdminDistrictStocksPage() {
  const [drugCode, setDrugCode] = useState<string>("")
  const [sched, setSched] = useState<SchedFilter>("all")
  const [expanded, setExpanded] = useState<string | null>(null)

  const params = new URLSearchParams()
  if (drugCode) params.set("drug_code", drugCode)
  if (sched !== "all") params.set("schedule_class", sched)

  const { data, isLoading } = useQuery<DistrictStockResponse>({
    queryKey: ["admin", "stocks", "by-district", drugCode, sched],
    queryFn: () => apiGet(`/v1/admin/stock/by-district?${params.toString()}`),
    refetchInterval: 60_000,
  })

  const { data: formulations } = useQuery<FormulationListResponse>({
    queryKey: ["formulations"],
    queryFn: () => apiGet("/v1/inspector/formulations"),
    staleTime: 5 * 60_000,
  })

  const items = data?.items ?? []
  const maxQty = useMemo(
    () => items.reduce((m, r) => Math.max(m, r.total_qty), 0),
    [items],
  )

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <header className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <Boxes className="h-5 w-5 text-violet-600" />
            District-wise stocks
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Total drug stock currently held by approved firms, ranked by district.
          </p>
        </div>
      </header>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">Drug</label>
          <select
            value={drugCode}
            onChange={(e) => setDrugCode(e.target.value)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white min-w-[14rem]"
          >
            <option value="">All molecules</option>
            {(formulations?.items ?? []).map((f: Formulation) => (
              <option key={f.drug_code} value={f.drug_code}>
                {f.generic_name} ({f.drug_code})
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">Schedule</label>
          <select
            value={sched}
            onChange={(e) => setSched(e.target.value as SchedFilter)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="all">All classes</option>
            <option value="H">H</option>
            <option value="H1">H1</option>
            <option value="X">X (Narcotic)</option>
          </select>
        </div>
        {(drugCode || sched !== "all") && (
          <button
            onClick={() => { setDrugCode(""); setSched("all") }}
            className="text-xs text-violet-700 hover:text-violet-900 px-2.5 py-1.5 ml-auto"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* District table */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {isLoading ? (
          <div className="py-16 text-center text-sm text-gray-400">Loading…</div>
        ) : items.length === 0 ? (
          <div className="py-16 text-center text-sm text-gray-400">
            No stock matches these filters.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-[11px] uppercase tracking-wide text-gray-500">
              <tr>
                <th className="w-8" />
                <th className="px-3 py-2.5 text-left">District</th>
                <th className="px-3 py-2.5 text-right">Total qty</th>
                <th className="px-3 py-2.5 text-right">Batches</th>
                <th className="px-3 py-2.5 text-right">Firms</th>
                <th className="px-3 py-2.5 text-left">Schedule split</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((row) => {
                const open = expanded === row.district
                const pct = maxQty > 0 ? (row.total_qty / maxQty) * 100 : 0
                return (
                  <Fragment key={row.district}>
                    <tr
                      className="hover:bg-gray-50 cursor-pointer"
                      onClick={() => setExpanded(open ? null : row.district)}
                    >
                      <td className="pl-3">
                        {open
                          ? <ChevronDown className="h-4 w-4 text-gray-400" />
                          : <ChevronRight className="h-4 w-4 text-gray-400" />}
                      </td>
                      <td className="px-3 py-3 font-medium text-gray-900">{row.district}</td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <div className="flex items-center gap-2 justify-end">
                          <div className="w-24 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                            <div className="h-full bg-violet-500" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="font-semibold">{fmt(row.total_qty)}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{fmt(row.distinct_batches)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{fmt(row.firm_count)}</td>
                      <td className="px-3 py-3">
                        <div className="flex gap-1.5 flex-wrap">
                          {(["H", "H1", "X"] as ScheduleClass[]).map((sc) => {
                            const v = row.schedule_split[sc] ?? 0
                            if (!v) return null
                            return (
                              <span
                                key={sc}
                                className={`text-[11px] px-1.5 py-0.5 rounded font-medium ${SCHED_COLOR[sc]}`}
                              >
                                {sc} · {fmt(v)}
                              </span>
                            )
                          })}
                        </div>
                      </td>
                    </tr>
                    {open && (
                      <tr className="bg-slate-50/50">
                        <td />
                        <td colSpan={5} className="px-3 py-3">
                          <p className="text-[11px] uppercase tracking-wide text-gray-500 mb-2">
                            Top 5 drugs in {row.district}
                          </p>
                          {row.top_drugs.length === 0 ? (
                            <p className="text-xs text-gray-400">—</p>
                          ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                              {row.top_drugs.map((d) => (
                                <div
                                  key={d.drug_code}
                                  className="flex items-center justify-between gap-2 text-xs py-1"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${SCHED_COLOR[d.schedule_class]}`}>
                                      {d.schedule_class}
                                    </span>
                                    <span className="font-medium text-gray-900 truncate">
                                      {d.generic_name}
                                    </span>
                                    <span className="font-mono text-gray-400 text-[10px]">{d.drug_code}</span>
                                  </div>
                                  <span className="tabular-nums font-semibold">{fmt(d.qty)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
