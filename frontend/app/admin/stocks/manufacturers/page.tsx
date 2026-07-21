"use client"

import { useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { useQuery } from "@tanstack/react-query"
import { Factory } from "lucide-react"
import { apiGet } from "@/lib/api"
import type {
  Formulation,
  FormulationListResponse,
  ManufacturerStockResponse,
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

export default function AdminManufacturerStocksPage() {
  const t = useTranslations("adminStocks")
  const tCommon = useTranslations("common")
  const [drugCode, setDrugCode] = useState<string>("")
  const [sched, setSched] = useState<SchedFilter>("all")

  const params = new URLSearchParams()
  if (drugCode) params.set("drug_code", drugCode)
  if (sched !== "all") params.set("schedule_class", sched)

  const { data, isLoading } = useQuery<ManufacturerStockResponse>({
    queryKey: ["admin", "stocks", "by-manufacturer", drugCode, sched],
    queryFn: () => apiGet(`/v1/admin/stock/by-manufacturer?${params.toString()}`),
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
            <Factory className="h-5 w-5 text-violet-600" />
            {t("manufacturerTitle")}
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {t("manufacturerDescription")}
          </p>
        </div>
      </header>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("drug")}</label>
          <select
            value={drugCode}
            onChange={(e) => setDrugCode(e.target.value)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white min-w-[14rem]"
          >
            <option value="">{t("allMolecules")}</option>
            {(formulations?.items ?? []).map((f: Formulation) => (
              <option key={f.drug_code} value={f.drug_code}>
                {f.generic_name} ({f.drug_code})
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("schedule")}</label>
          <select
            value={sched}
            onChange={(e) => setSched(e.target.value as SchedFilter)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="all">{t("allClasses")}</option>
            <option value="H">H</option>
            <option value="H1">H1</option>
            <option value="X">{t("narcotic")}</option>
          </select>
        </div>
        {(drugCode || sched !== "all") && (
          <button
            onClick={() => { setDrugCode(""); setSched("all") }}
            className="text-xs text-violet-700 hover:text-violet-900 px-2.5 py-1.5 ml-auto"
          >
            {t("clearFilters")}
          </button>
        )}
      </div>

      {/* Manufacturer table */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {isLoading ? (
          <div className="py-16 text-center text-sm text-gray-400">{tCommon("loading")}</div>
        ) : items.length === 0 ? (
          <div className="py-16 text-center text-sm text-gray-400">
            {t("noStock")}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-[11px] uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2.5 text-left">{t("manufacturer")}</th>
                <th className="px-3 py-2.5 text-left">{t("district")}</th>
                <th className="px-3 py-2.5 text-right">{t("totalQuantity")}</th>
                <th className="px-3 py-2.5 text-right">{t("batches")}</th>
                <th className="px-3 py-2.5 text-right">{t("drugs")}</th>
                <th className="px-3 py-2.5 text-left">{t("scheduleSplit")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((row) => {
                const pct = maxQty > 0 ? (row.total_qty / maxQty) * 100 : 0
                return (
                  <tr key={row.node_id} className="hover:bg-gray-50">
                    <td className="px-3 py-3 font-medium text-gray-900">{row.trade_name}</td>
                    <td className="px-3 py-3 text-gray-600">{row.district}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <div className="flex items-center gap-2 justify-end">
                        <div className="w-24 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                          <div className="h-full bg-violet-500" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="font-semibold">{fmt(row.total_qty)}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{fmt(row.distinct_batches)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{fmt(row.distinct_drugs)}</td>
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
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
