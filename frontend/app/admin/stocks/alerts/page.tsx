"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  AlertOctagon, AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Building2,
} from "lucide-react"
import { apiGet } from "@/lib/api"
import type { ScheduleClass, StockAlertBucket, StockAlertsResponse } from "@/types"

type BucketFilter = "all" | StockAlertBucket
type SchedFilter = "all" | ScheduleClass

const BUCKET_STYLE: Record<StockAlertBucket, string> = {
  STOCKOUT: "bg-red-100 text-red-700",
  HIGH:     "bg-red-100 text-red-700",
  LOW:      "bg-amber-100 text-amber-800",
}

const BUCKET_ICON: Record<StockAlertBucket, React.ElementType> = {
  STOCKOUT: AlertOctagon,
  HIGH:     ArrowUpFromLine,
  LOW:      ArrowDownToLine,
}

const SCHED_STYLE: Record<ScheduleClass, string> = {
  H:  "bg-slate-100 text-slate-700",
  H1: "bg-amber-100 text-amber-800",
  X:  "bg-red-100 text-red-700",
}

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

const VALID_BUCKETS = new Set<string>(["STOCKOUT", "LOW", "HIGH"])

export default function AdminStockAlertsPage() {
  const searchParams = useSearchParams()
  const urlBucket = searchParams.get("bucket") ?? ""
  const initialBucket: BucketFilter = VALID_BUCKETS.has(urlBucket) ? (urlBucket as StockAlertBucket) : "all"

  const [bucket, setBucket] = useState<BucketFilter>(initialBucket)
  const [district, setDistrict] = useState<string>("")
  const [sched, setSched] = useState<SchedFilter>("all")

  const params = new URLSearchParams()
  if (bucket !== "all") params.set("bucket", bucket)
  if (district) params.set("district", district)
  if (sched !== "all") params.set("schedule_class", sched)

  const { data, isLoading } = useQuery<StockAlertsResponse>({
    queryKey: ["admin", "stocks", "alerts", bucket, district, sched],
    queryFn: () => apiGet(`/v1/admin/stock/alerts?${params.toString()}`),
    refetchInterval: 60_000,
  })

  const items = data?.items ?? []
  const counts = data?.counts ?? { STOCKOUT: 0, LOW: 0, HIGH: 0 }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <header>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
          <AlertOctagon className="h-5 w-5 text-amber-600" />
          Stock alerts
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Firm × drug pairs outside the per-molecule thresholds set on the formulation master.
          HIGH on schedule-H1/X is the diversion-risk signal.
        </p>
      </header>

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-3">
        {(["STOCKOUT", "LOW", "HIGH"] as StockAlertBucket[]).map((b) => {
          const Icon = BUCKET_ICON[b]
          const tone = b === "LOW" ? "amber" : "red"
          return (
            <button
              key={b}
              onClick={() => setBucket(bucket === b ? "all" : b)}
              className={`rounded-xl border p-4 text-left transition-colors ${
                bucket === b
                  ? `border-${tone}-300 ring-2 ring-${tone}-100`
                  : "border-gray-200 hover:bg-gray-50"
              } bg-white`}
            >
              <div className="flex items-center justify-between mb-2">
                <Icon className={`h-5 w-5 text-${tone}-600`} />
                <span className="text-[10px] uppercase tracking-wide text-gray-400">{b}</span>
              </div>
              <p className="text-3xl font-bold tabular-nums">{counts[b]}</p>
              <p className="text-xs text-gray-500 mt-1">
                {b === "STOCKOUT" && "firm/drug pairs at zero"}
                {b === "LOW" && "below low threshold"}
                {b === "HIGH" && "above high threshold"}
              </p>
            </button>
          )
        })}
      </div>

      {/* Sub-filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">District</label>
          <select
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white min-w-[10rem]"
          >
            <option value="">All districts</option>
            <option value="Ludhiana">Ludhiana</option>
            <option value="Gurdaspur">Gurdaspur</option>
            <option value="Bathinda">Bathinda</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">Schedule</label>
          <select
            value={sched}
            onChange={(e) => setSched(e.target.value as SchedFilter)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="all">All</option>
            <option value="H">H</option>
            <option value="H1">H1</option>
            <option value="X">X</option>
          </select>
        </div>
        {(bucket !== "all" || district || sched !== "all") && (
          <button
            onClick={() => { setBucket("all"); setDistrict(""); setSched("all") }}
            className="text-xs text-violet-700 hover:text-violet-900 px-2.5 py-1.5 ml-auto"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Rows */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {isLoading ? (
          <div className="py-16 text-center text-sm text-gray-400">Loading…</div>
        ) : items.length === 0 ? (
          <div className="py-16 text-center text-sm text-emerald-700">
            ✓ No alerts in this slice.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-[11px] uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2.5 text-left">Bucket</th>
                <th className="px-3 py-2.5 text-left">Firm</th>
                <th className="px-3 py-2.5 text-left">Drug</th>
                <th className="px-3 py-2.5 text-right">Holding</th>
                <th className="px-3 py-2.5 text-right">Low</th>
                <th className="px-3 py-2.5 text-right">High</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((r) => {
                const Icon = BUCKET_ICON[r.bucket]
                const link = r.ufid ? `/admin/nodes?search=${encodeURIComponent(r.ufid)}` : "#"
                return (
                  <tr key={`${r.node_id}-${r.drug_code}`} className="hover:bg-gray-50">
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold ${BUCKET_STYLE[r.bucket]}`}>
                        <Icon className="h-3 w-3" />
                        {r.bucket}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <Link href={link} className="flex items-center gap-2 hover:underline">
                        <Building2 className="h-3.5 w-3.5 text-gray-400" />
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900 truncate">{r.trade_name}</p>
                          <p className="text-[11px] text-gray-400">
                            {r.ufid ?? "—"} · {r.district} · {r.node_type === "CF_AGENT" ? "C&F" : "MFR"}
                          </p>
                        </div>
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${SCHED_STYLE[r.schedule_class]}`}>
                          {r.schedule_class}
                        </span>
                        <span className="font-medium text-gray-900 truncate">{r.generic_name}</span>
                        <span className="font-mono text-gray-400 text-[10px]">{r.drug_code}</span>
                      </div>
                    </td>
                    <td className={`px-3 py-2.5 text-right tabular-nums font-semibold ${
                      r.bucket === "HIGH" ? "text-red-700" : r.bucket === "STOCKOUT" ? "text-red-700" : "text-amber-700"
                    }`}>{fmt(r.qty_in_hand)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">
                      {r.low_threshold !== null ? fmt(r.low_threshold) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">
                      {r.high_threshold !== null ? fmt(r.high_threshold) : "—"}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex items-center gap-2 text-xs text-gray-400 mt-3">
        <AlertTriangle className="h-3.5 w-3.5" />
        Thresholds are set per-molecule on the
        <Link href="/admin/formulations" className="underline text-violet-700">Formulation Master</Link>.
        Molecules with no threshold configured never trigger alerts.
      </div>
    </div>
  )
}
