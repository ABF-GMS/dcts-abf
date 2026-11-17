"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowDown, ArrowUp, Download, Map as MapIcon, Minus, Store } from "lucide-react"
import { apiGet } from "@/lib/api"
import { analysisApi } from "@/lib/analysis"
import { AdminMonitoringTabs } from "@/components/PortalSectionTabs"
import { DistrictChoropleth, type DistrictValue } from "@/components/DistrictChoropleth"
import { HEAT_SHADES } from "@/lib/districts"
import { NODE_TYPE_LABELS } from "@/types"
import type {
  Formulation,
  FormulationListResponse,
  HeatDistrict,
  HeatMetric,
  HeatPeriod,
  HeatmapResponse,
  ScheduleClass,
} from "@/types"

const PERIOD_LABEL: Record<HeatPeriod, string> = {
  today: "Today",
  yesterday: "Yesterday",
  last_7: "Last 7 days",
  last_30: "Last 30 days",
  this_month: "This Month",
  last_month: "Last Month",
  custom: "Custom",
}

/** The four dates a custom period needs, as yyyy-mm-dd for <input type=date>. */
type CustomRange = {
  current_from: string
  current_to: string
  compare_from: string
  compare_to: string
}

const EMPTY_RANGE: CustomRange = {
  current_from: "",
  current_to: "",
  compare_from: "",
  compare_to: "",
}

const CUSTOM_FIELDS: { key: keyof CustomRange; label: string; group: string }[] = [
  { key: "current_from", label: "From", group: "Current period" },
  { key: "current_to", label: "To", group: "Current period" },
  { key: "compare_from", label: "From", group: "Compared against" },
  { key: "compare_to", label: "To", group: "Compared against" },
]

function rangeComplete(r: CustomRange) {
  return CUSTOM_FIELDS.every((f) => r[f.key] !== "")
}

/** The server rejects an inverted range; catching it here keeps the message
 *  next to the field that caused it. */
function rangeError(r: CustomRange): string | null {
  if (!rangeComplete(r)) return null
  if (r.current_from > r.current_to) return "Current period: From is after To."
  if (r.compare_from > r.compare_to) return "Comparison period: From is after To."
  return null
}

const METRIC_LABEL: Record<HeatMetric, string> = {
  sale: "Sale",
  stock: "Stock",
}

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

function exportCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const lines = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n")
  const blob = new Blob([lines], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function ChangeBadge({ pct }: { pct: number | null }) {
  if (pct === null) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] text-gray-400">
        <Minus className="h-3 w-3" /> new
      </span>
    )
  }
  const up = pct > 0
  const flat = pct === 0
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${
        flat ? "text-gray-400" : up ? "text-red-600" : "text-emerald-600"
      }`}
    >
      {flat ? <Minus className="h-3 w-3" /> : up ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
      {Math.abs(pct)}%
    </span>
  )
}

export default function AdminHeatmapPage() {
  const [metric, setMetric] = useState<HeatMetric>("sale")
  const [period, setPeriod] = useState<HeatPeriod>("last_30")
  const [custom, setCustom] = useState<CustomRange>(EMPTY_RANGE)
  const [drugCode, setDrugCode] = useState("")
  const [sched, setSched] = useState<"all" | ScheduleClass>("all")
  const [selected, setSelected] = useState<string | null>(null)

  const isCustom = period === "custom"
  const customError = isCustom ? rangeError(custom) : null
  // A half-filled custom range would otherwise fetch the wrong window, so the
  // query waits until all four dates are present and the right way round.
  const canQuery = !isCustom || (rangeComplete(custom) && customError === null)

  const { data: formulations } = useQuery<FormulationListResponse>({
    queryKey: ["formulations"],
    queryFn: () => apiGet("/v1/inspector/formulations"),
    staleTime: 5 * 60_000,
  })

  const { data, isLoading } = useQuery<HeatmapResponse>({
    queryKey: ["admin", "heatmap", metric, period, drugCode, sched, custom],
    queryFn: () =>
      analysisApi.heatmap({
        metric,
        period,
        drug_code: drugCode || undefined,
        schedule_class: sched === "all" ? undefined : sched,
        ...(isCustom ? custom : {}),
      }),
    enabled: canQuery,
    refetchInterval: 60_000,
  })

  const districts = useMemo(() => data?.districts ?? [], [data])
  const max = useMemo(
    () => districts.reduce((m, d) => Math.max(m, d.current_value), 0),
    [districts],
  )

  const mapValues: DistrictValue[] = useMemo(
    () =>
      districts.map((d) => ({
        district: d.district,
        value: d.current_value,
        previous: d.previous_value,
        changePct: d.change_pct,
      })),
    [districts],
  )

  const selectedRow: HeatDistrict | undefined = useMemo(
    () => districts.find((d) => d.district === selected),
    [districts, selected],
  )

  const handleCsv = () => {
    exportCsv(
      `heatmap_${metric}_${period}.csv`,
      ["district", "current", "previous", "change_pct", "stock_in_hand"],
      districts.map((d) => [
        d.district, d.current_value, d.previous_value,
        d.change_pct ?? "", d.stock_in_hand,
      ]),
    )
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <AdminMonitoringTabs />
      <header>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
          <MapIcon className="h-5 w-5 text-violet-600" />
          Heat Map
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Drug quantity by district, compared against the previous period of the
          same length. Click a district for its retailer-level stock.
        </p>
      </header>

      {/* ── Filters ────────────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">Metric</label>
          <div className="flex rounded-md border border-gray-200 overflow-hidden">
            {(Object.keys(METRIC_LABEL) as HeatMetric[]).map((m) => (
              <button
                key={m}
                onClick={() => setMetric(m)}
                className={`flex-1 text-sm px-3 py-1.5 transition-colors ${
                  metric === m
                    ? "bg-violet-600 text-white font-medium"
                    : "bg-white text-gray-600 hover:bg-gray-50"
                }`}
              >
                {METRIC_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">
            Comparison period
          </label>
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as HeatPeriod)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            {(Object.keys(PERIOD_LABEL) as HeatPeriod[]).map((p) => (
              <option key={p} value={p}>{PERIOD_LABEL[p]}</option>
            ))}
          </select>
        </div>
        {isCustom && (
          <div className="sm:col-span-2 md:col-span-4 space-y-2 border-t border-gray-100 pt-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {CUSTOM_FIELDS.map((f, i) => (
                <div key={f.key} className="space-y-1">
                  <label
                    htmlFor={`heat-${f.key}`}
                    className="text-[11px] uppercase tracking-wide text-gray-500 block"
                  >
                    {/* The group name only on the first field of each pair,
                        so the two ranges read as two ranges. */}
                    {i % 2 === 0 ? f.group : " "}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-gray-400 w-8">{f.label}</span>
                    <input
                      id={`heat-${f.key}`}
                      type="date"
                      value={custom[f.key]}
                      onChange={(e) =>
                        setCustom((c) => ({ ...c, [f.key]: e.target.value }))
                      }
                      className="flex-1 min-w-0 text-sm border border-gray-200 rounded-md px-2 py-1.5 bg-white"
                    />
                  </div>
                </div>
              ))}
            </div>
            {customError ? (
              <p className="text-xs text-red-600">{customError}</p>
            ) : !rangeComplete(custom) ? (
              <p className="text-xs text-gray-500">
                Pick all four dates to compare the two periods.
              </p>
            ) : null}
          </div>
        )}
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
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">Schedule</label>
          <select
            value={sched}
            onChange={(e) => setSched(e.target.value as "all" | ScheduleClass)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="all">All classes</option>
            <option value="H">H</option>
            <option value="H1">H1</option>
            <option value="X">X (Narcotic)</option>
          </select>
        </div>
      </div>

      {/* ── Map ─────────────────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
          <div>
            <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
              {data?.metric_label ?? "Loading…"}
            </h2>
            {data && (
              <p className="text-xs text-gray-500 mt-0.5">
                {data.current_window.from} → {data.current_window.to}
                <span className="text-gray-400">
                  {"  vs  "}
                  {data.previous_window.from} → {data.previous_window.to}
                </span>
              </p>
            )}
          </div>
          <button
            onClick={handleCsv}
            disabled={!districts.length}
            className="flex items-center gap-1.5 text-xs border border-gray-200 rounded-md px-2.5 py-1.5 hover:bg-gray-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
        </div>

        {isLoading ? (
          <div className="h-[420px] flex items-center justify-center text-sm text-gray-400">
            Loading…
          </div>
        ) : (
          <DistrictChoropleth
            values={mapValues}
            max={max}
            selected={selected}
            onSelect={(d) => setSelected((cur) => (cur === d ? null : d))}
            valueLabel={data?.metric_label}
          />
        )}

        {/* ── Quantum legend ───────────────────────────────────────────── */}
        {!!data?.legend.length && (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3">
            <span className="text-[11px] uppercase tracking-wide text-gray-400">
              Quantum
            </span>
            {data.legend.map((b, i) => (
              <span key={b.label} className="flex items-center gap-1.5 text-[11px] text-gray-600">
                <span
                  className="h-3 w-5 rounded-sm ring-1 ring-black/5"
                  style={{
                    backgroundColor: max > 0 ? HEAT_SHADES[Math.min(5, i + 1)] : HEAT_SHADES[0],
                  }}
                />
                {b.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* ── District table with period comparison ───────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="text-left font-medium px-4 py-2">District</th>
              <th className="text-right font-medium px-4 py-2">This period</th>
              <th className="text-right font-medium px-4 py-2">Previous</th>
              <th className="text-right font-medium px-4 py-2">Change</th>
              <th className="text-right font-medium px-4 py-2">Stock in hand</th>
            </tr>
          </thead>
          <tbody>
            {districts.map((d) => (
              <tr
                key={d.district}
                onClick={() => setSelected((cur) => (cur === d.district ? null : d.district))}
                className={`border-t border-gray-100 cursor-pointer hover:bg-slate-50 ${
                  selected === d.district ? "bg-violet-50" : ""
                }`}
              >
                <td className="px-4 py-2 font-medium text-gray-800">{d.district}</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(d.current_value)}</td>
                <td className="px-4 py-2 text-right tabular-nums text-gray-500">
                  {fmt(d.previous_value)}
                </td>
                <td className="px-4 py-2 text-right">
                  <ChangeBadge pct={d.change_pct} />
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-gray-600">
                  {fmt(d.stock_in_hand)}
                </td>
              </tr>
            ))}
            {!districts.length && !isLoading && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-sm text-gray-400">
                  No district data for these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ── Retailer-wise stock for the selected district ───────────────── */}
      {selectedRow && (
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <div className="flex items-center gap-2 mb-3">
            <Store className="h-4 w-4 text-violet-600" />
            <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
              Retailer-wise stock · {selectedRow.district}
            </h2>
          </div>
          {selectedRow.retailers.length === 0 ? (
            <p className="text-sm text-gray-400 py-6 text-center">
              No retail-tier stock on hand in this district.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-xs uppercase tracking-wide text-gray-400">
                <tr>
                  <th className="text-left font-medium py-1.5">Firm</th>
                  <th className="text-left font-medium py-1.5">Type</th>
                  <th className="text-left font-medium py-1.5">UFID</th>
                  <th className="text-right font-medium py-1.5">Qty in hand</th>
                </tr>
              </thead>
              <tbody>
                {selectedRow.retailers.map((r) => (
                  <tr key={r.node_id} className="border-t border-gray-100">
                    <td className="py-2 font-medium text-gray-800">{r.trade_name}</td>
                    <td className="py-2 text-gray-500">{NODE_TYPE_LABELS[r.node_type]}</td>
                    <td className="py-2 text-gray-400 text-xs">{r.ufid ?? "—"}</td>
                    <td className="py-2 text-right tabular-nums">{fmt(r.qty)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
