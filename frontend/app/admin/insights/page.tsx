"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts"
import { Activity, Download, LineChart as LineChartIcon, Network } from "lucide-react"
import { apiGet } from "@/lib/api"
import { AdminMonitoringTabs } from "@/components/PortalSectionTabs"
import { useTranslations } from "next-intl"
import type {
  Formulation, FormulationListResponse,
  FlowResponse, ScheduleClass, TrendMetric, TrendResponse,
} from "@/types"

type SinceFilter = 30 | 90 | 180 | 365
type SchedFilter = "all" | ScheduleClass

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

export default function AdminInsightsPage() {
  const t = useTranslations("insights")
  const [metric, setMetric] = useState<TrendMetric>("dispatched_qty")
  const [drugCode, setDrugCode] = useState<string>("")
  const [district, setDistrict] = useState<string>("")
  const [destDistrict, setDestDistrict] = useState<string>("")
  const [sched, setSched] = useState<SchedFilter>("all")
  const [since, setSince] = useState<SinceFilter>(90)

  const { data: formulations } = useQuery<FormulationListResponse>({
    queryKey: ["formulations"],
    queryFn: () => apiGet("/v1/inspector/formulations"),
    staleTime: 5 * 60_000,
  })

  // Build query string shared by both endpoints
  const baseQs = useMemo(() => {
    const p = new URLSearchParams()
    if (drugCode) p.set("drug_code", drugCode)
    if (district) p.set("district", district)
    if (destDistrict) p.set("dest_district", destDistrict)
    if (sched !== "all") p.set("schedule_class", sched)
    p.set("since_days", String(since))
    return p
  }, [drugCode, district, destDistrict, sched, since])

  const trendQs = useMemo(() => {
    const p = new URLSearchParams(baseQs)
    p.set("metric", metric)
    return p.toString()
  }, [baseQs, metric])

  const { data: trend, isLoading: trendLoading } = useQuery<TrendResponse>({
    queryKey: ["admin", "trends", metric, drugCode, district, destDistrict, sched, since],
    queryFn: () => apiGet(`/v1/admin/trends?${trendQs}`),
    refetchInterval: 60_000,
  })

  const { data: flow, isLoading: flowLoading } = useQuery<FlowResponse>({
    queryKey: ["admin", "flow", drugCode, sched, since],
    queryFn: () => {
      // Flow doesn't filter by district (it IS the district view) — drop it
      const p = new URLSearchParams()
      if (drugCode) p.set("drug_code", drugCode)
      if (sched !== "all") p.set("schedule_class", sched)
      p.set("since_days", String(since))
      return apiGet(`/v1/admin/flow?${p.toString()}`)
    },
    refetchInterval: 60_000,
  })

  const trendSeries = trend?.series ?? []
  const trendInterval = trend?.interval ?? "day"
  const trendMax = trendSeries.reduce((m, p) => Math.max(m, p.value), 0)
  const isPercentMetric = metric === "anomaly_rate" || metric === "schedule_x_share"
  const metricLabels: Record<TrendMetric, string> = {
    dispatched_qty: t("dispatchedQty"), accepted_qty: t("acceptedQty"), destroyed_qty: t("destroyedQty"), anomaly_rate: t("anomalyRate"), schedule_x_share: t("scheduleXShare"),
  }
  const metricHints: Record<TrendMetric, string> = {
    dispatched_qty: t("dispatchedHint"), accepted_qty: t("acceptedHint"), destroyed_qty: t("destroyedHint"), anomaly_rate: t("anomalyHint"), schedule_x_share: t("scheduleXHint"),
  }
  const districtLabels: Record<string, string> = {
    Ludhiana: t("ludhiana"), Gurdaspur: t("gurdaspur"), Bathinda: t("bathinda"),
  }
  const intervalLabel = trendInterval === "week" ? t("week") : t("day")

  // ── Flow matrix ──
  const districts = flow?.districts ?? []
  const cellQty = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of flow?.cells ?? []) {
      m.set(`${c.from_district}->${c.to_district}`, c.qty)
    }
    return m
  }, [flow])
  const flowMax = Math.max(0, ...(flow?.cells.map((c) => c.qty) ?? []))

  // ── CSV exports ──
  const handleTrendCsv = () => {
    const fname = `trend_${metric}_${since}d.csv`
    exportCsv(
      fname,
      ["bucket", "value"],
      trendSeries.map((p) => [p.bucket, p.value]),
    )
  }
  const handleFlowCsv = () => {
    const fname = `flow_${drugCode || "all"}_${since}d.csv`
    const rows = (flow?.cells ?? []).map((c) => [c.from_district, c.to_district, c.qty])
    exportCsv(fname, ["from_district", "to_district", "qty"], rows)
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <AdminMonitoringTabs />
      <header>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
          <LineChartIcon className="h-5 w-5 text-violet-600" />
          {t("title")}
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          {t("description")}
        </p>
      </header>

      {/* ── Filters ────────────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("drug")}</label>
          <select
            value={drugCode}
            onChange={(e) => setDrugCode(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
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
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("fromDistrict")}</label>
          <select
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="">{t("all")}</option>
            <option value="Ludhiana">{t("ludhiana")}</option>
            <option value="Gurdaspur">{t("gurdaspur")}</option>
            <option value="Bathinda">{t("bathinda")}</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("toDistrict")}</label>
          <select
            value={destDistrict}
            onChange={(e) => setDestDistrict(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
            title={t("receiverDistrictHint")}
          >
            <option value="">{t("all")}</option>
            <option value="Ludhiana">{t("ludhiana")}</option>
            <option value="Gurdaspur">{t("gurdaspur")}</option>
            <option value="Bathinda">{t("bathinda")}</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("schedule")}</label>
          <select
            value={sched}
            onChange={(e) => setSched(e.target.value as SchedFilter)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="all">{t("allClasses")}</option>
            <option value="H">H</option>
            <option value="H1">H1</option>
            <option value="X">{t("narcoticClass")}</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("window")}</label>
          <select
            value={since}
            onChange={(e) => setSince(Number(e.target.value) as SinceFilter)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value={30}>{t("last30Days")}</option>
            <option value={90}>{t("last90Days")}</option>
            <option value={180}>{t("last6Months")}</option>
            <option value={365}>{t("lastYear")}</option>
          </select>
        </div>
      </div>

      {/* ── Time-series ────────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Activity className="h-4 w-4 text-emerald-600" />
              <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">{t("trend")}</h2>
              <span className="text-[10px] uppercase text-gray-400">{intervalLabel}</span>
            </div>
            <p className="text-xs text-gray-500 max-w-2xl">{metricHints[metric]}</p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value as TrendMetric)}
              className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
            >
              {(Object.keys(metricLabels) as TrendMetric[]).map((m) => (
                <option key={m} value={m}>{metricLabels[m]}</option>
              ))}
            </select>
            <button
              onClick={handleTrendCsv}
              disabled={!trendSeries.length}
              className="flex items-center gap-1.5 text-xs border border-gray-200 rounded-md px-2.5 py-1.5 hover:bg-gray-50 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
          </div>
        </div>

        {trendLoading ? (
          <div className="h-64 flex items-center justify-center text-sm text-gray-400">{t("loading")}</div>
        ) : trendSeries.length === 0 ? (
          <div className="h-64 flex items-center justify-center text-sm text-gray-400">
            {t("noData")}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={280}>
            <AreaChart data={trendSeries} margin={{ left: 0, right: 8, top: 6, bottom: 0 }}>
              <defs>
                <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#7c3aed" stopOpacity={0.45} />
                  <stop offset="100%" stopColor="#7c3aed" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" vertical={false} />
              <XAxis
                dataKey="bucket"
                tick={{ fontSize: 10, fill: "#9ca3af" }}
                tickFormatter={(v: string) => v.slice(5)}
              />
              <YAxis
                tick={{ fontSize: 10, fill: "#9ca3af" }}
                tickFormatter={(n: number) => isPercentMetric ? `${n}%` : n >= 1000 ? `${(n/1000).toFixed(0)}k` : String(n)}
              />
              <Tooltip
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const p = payload[0].payload as { bucket: string; value: number }
                  return (
                    <div className="bg-white border border-gray-200 rounded px-2 py-1 shadow text-[11px]">
                      <p className="text-gray-700 font-medium">{p.bucket}</p>
                      <p className="text-gray-500">
                        {isPercentMetric ? `${p.value}%` : fmt(p.value)}
                      </p>
                    </div>
                  )
                }}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke="#7c3aed"
                strokeWidth={1.6}
                fill="url(#trendGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
        <div className="mt-2 flex items-center justify-between text-[11px] text-gray-400">
          <span>{t("bucketCount", { count: trendSeries.length, interval: intervalLabel })}</span>
          {trendMax > 0 && !isPercentMetric && <span>{t("peak", { value: fmt(trendMax) })}</span>}
        </div>
      </div>

      {/* ── Flow matrix ────────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Network className="h-4 w-4 text-violet-600" />
              <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
                {t("flowMatrix")}
              </h2>
            </div>
            <p className="text-xs text-gray-500">
              {t("flowDescription")}
            </p>
          </div>
          <button
            onClick={handleFlowCsv}
            disabled={!(flow?.cells.length)}
            className="flex items-center gap-1.5 text-xs border border-gray-200 rounded-md px-2.5 py-1.5 hover:bg-gray-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
        </div>

        {flowLoading ? (
          <div className="h-64 flex items-center justify-center text-sm text-gray-400">{t("loading")}</div>
        ) : districts.length === 0 ? (
          <div className="h-32 flex items-center justify-center text-sm text-gray-400">
            {t("noCrossDistrict")}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="text-sm border-collapse">
              <thead>
                <tr>
                  <th className="px-3 py-2 text-[11px] uppercase tracking-wide text-gray-400 text-left">
                    {t("fromTo")}
                  </th>
                  {districts.map((d) => (
                    <th key={d} className="px-3 py-2 text-[11px] uppercase tracking-wide text-gray-500 text-center min-w-[100px]">
                      {districtLabels[d] ?? d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {districts.map((from) => (
                  <tr key={from}>
                    <th className="px-3 py-2 text-[11px] uppercase tracking-wide text-gray-500 text-left whitespace-nowrap">
                      {districtLabels[from] ?? from}
                    </th>
                    {districts.map((to) => {
                      const v = cellQty.get(`${from}->${to}`) ?? 0
                      const intensity = flowMax > 0 ? v / flowMax : 0
                      const isDiag = from === to
                      return (
                        <td
                          key={to}
                          className="px-3 py-3 text-center tabular-nums"
                          style={{
                            backgroundColor: v === 0
                              ? undefined
                              : `rgba(124, 58, 237, ${0.08 + intensity * 0.55})`,
                            color: intensity > 0.55 ? "white" : undefined,
                            fontWeight: intensity > 0.3 ? 600 : 400,
                            borderRadius: 6,
                          }}
                          title={isDiag ? `${districtLabels[from] ?? from} → ${districtLabels[to] ?? to} (${t("intraDistrict")})` : `${districtLabels[from] ?? from} → ${districtLabels[to] ?? to}`}
                        >
                          {v === 0 ? <span className="text-gray-300">—</span> : fmt(v)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[11px] text-gray-400">
          {t("flowTip")}
        </p>
      </div>
    </div>
  )
}
