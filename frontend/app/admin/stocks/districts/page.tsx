"use client"

import { Fragment, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { useQuery } from "@tanstack/react-query"
import { Boxes, ChevronDown, ChevronRight } from "lucide-react"
import { apiGet } from "@/lib/api"
import type {
  DistrictStockResponse,
  EntityHolding,
  Formulation,
  FormulationListResponse,
  NodeType,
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

const TYPE_COLORS: Partial<Record<NodeType, string>> = {
  MANUFACTURER: "bg-violet-500", CF_AGENT: "bg-teal-500", WHOLESALER: "bg-blue-500",
  RETAILER: "bg-amber-500", HOSPITAL: "bg-rose-500", DE_ADDICTION_CENTER: "bg-emerald-500",
}

function EntityStackBar({ entities }: { entities: EntityHolding[] }) {
  const t = useTranslations("adminStocks")
  const tRoles = useTranslations("roles")
  const total = entities.reduce((s, e) => s + e.qty, 0)
  if (!entities.length || total === 0) {
    return <p className="text-xs text-gray-400">{t("noFirmStock")}</p>
  }
  const types = [...new Set(entities.map((entity) => entity.node_type))]
  return (
    <div className="space-y-2">
      <div className="flex w-full h-6 rounded-md overflow-hidden border border-gray-200">
        {entities.map((e) => {
          const pct = (e.qty / total) * 100
          const color = TYPE_COLORS[e.node_type] ?? "bg-slate-500"
          return (
            <div
              key={e.node_id}
              className={`${color} h-full hover:brightness-110 transition`}
              style={{ width: `${pct}%` }}
              title={`${e.trade_name} · ${tRoles(e.node_type)} · ${fmt(e.qty)} (${pct.toFixed(1)}%)`}
            />
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-600">
        {types.map((type) => {
          const qty = entities.filter((entity) => entity.node_type === type).reduce((sum, entity) => sum + entity.qty, 0)
          return <span key={type} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${TYPE_COLORS[type] ?? "bg-slate-500"}`} />{tRoles(type)} - <span className="font-semibold tabular-nums text-gray-900">{fmt(qty)}</span></span>
        })}
        <span className="text-gray-400">·</span>
          <span className="text-gray-500">{t("firmCount", { count: entities.length })}</span>
      </div>
    </div>
  )
}

export default function AdminDistrictStocksPage() {
  const t = useTranslations("adminStocks")
  const tCommon = useTranslations("common")
  const [drugCode, setDrugCode] = useState<string>("")
  const [sched, setSched] = useState<SchedFilter>("all")
  const [dispenseRange, setDispenseRange] = useState<"all" | "30d">("all")
  const [expanded, setExpanded] = useState<string | null>(null)

  const params = new URLSearchParams()
  if (drugCode) params.set("drug_code", drugCode)
  if (sched !== "all") params.set("schedule_class", sched)
  params.set("dispense_range", dispenseRange)

  const { data, isLoading } = useQuery<DistrictStockResponse>({
    queryKey: ["admin", "stocks", "by-district", drugCode, sched, dispenseRange],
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
            {t("districtTitle")}
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {t("districtDescription")}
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
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("dispensingRange")}</label>
          <select value={dispenseRange} onChange={(e) => setDispenseRange(e.target.value as "all" | "30d")} className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white">
            <option value="all">{t("allTime")}</option>
            <option value="30d">{t("last30Days")}</option>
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

      {/* District table */}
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
                <th className="w-8" />
                <th className="px-3 py-2.5 text-left">{t("district")}</th>
                <th className="px-3 py-2.5 text-right">{t("totalQuantity")}</th>
                <th className="px-3 py-2.5 text-right">{t("patientDispensed")}</th>
                <th className="px-3 py-2.5 text-right">{t("batches")}</th>
                <th className="px-3 py-2.5 text-right">{t("firms")}</th>
                <th className="px-3 py-2.5 text-left">{t("scheduleSplit")}</th>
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
                      <td className="px-3 py-3 text-right tabular-nums font-medium text-emerald-700">{row.qty_dispensed ? fmt(row.qty_dispensed) : "—"}</td>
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
                        <td colSpan={6} className="px-3 py-3">
                          <p className="text-[11px] uppercase tracking-wide text-gray-500 mb-2">
                            {t("stockHolders", { district: row.district })}
                          </p>
                          <EntityStackBar entities={row.entities} />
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
