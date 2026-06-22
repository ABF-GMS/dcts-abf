"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { ArrowUpFromLine, Building2, Info } from "lucide-react"
import { apiGet } from "@/lib/api"
import type { NodeType, StockAlertsResponse } from "@/types"

// Excess-stock alerts only. The govt-fixed caps (oral solid Tramadol /
// Tapentadol) by licensee category — surfaced here for the per-firm overage.
const CAP_BY_TYPE: Partial<Record<NodeType, number>> = {
  RETAILER: 500,
  WHOLESALER: 5_000,
  CF_AGENT: 50_000,
}

const TYPE_LABEL: Partial<Record<NodeType, string>> = {
  RETAILER: "Retailer",
  WHOLESALER: "Wholesaler",
  CF_AGENT: "C&F agent",
}

type TypeFilter = "all" | "RETAILER" | "WHOLESALER" | "CF_AGENT"

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

export default function AdminStockAlertsPage() {
  const [nodeType, setNodeType] = useState<TypeFilter>("all")
  const [district, setDistrict] = useState<string>("")

  const params = new URLSearchParams()
  if (nodeType !== "all") params.set("node_type", nodeType)
  if (district) params.set("district", district)

  const { data, isLoading } = useQuery<StockAlertsResponse>({
    queryKey: ["admin", "stocks", "alerts", nodeType, district],
    queryFn: () => apiGet(`/v1/admin/stock/alerts?${params.toString()}`),
    refetchInterval: 60_000,
  })

  const items = data?.items ?? []
  const total = data?.counts?.HIGH ?? 0

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <header>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
          <ArrowUpFromLine className="h-5 w-5 text-red-600" />
          Excess stock alerts
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Firms holding controlled molecules — Tramadol / Tapentadol, oral solid form —
          above their licensee-category cap. A diversion-risk signal.
        </p>
      </header>

      {/* Cap reference */}
      <div className="grid grid-cols-3 gap-3">
        {(["RETAILER", "WHOLESALER", "CF_AGENT"] as const).map((t) => (
          <div key={t} className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-[10px] uppercase tracking-wide text-gray-400">{TYPE_LABEL[t]}</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{fmt(CAP_BY_TYPE[t]!)}</p>
            <p className="text-xs text-gray-500 mt-0.5">units cap (tablets / capsules)</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">Licensee type</label>
          <select
            value={nodeType}
            onChange={(e) => setNodeType(e.target.value as TypeFilter)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white min-w-[10rem]"
          >
            <option value="all">All types</option>
            <option value="RETAILER">Retailer</option>
            <option value="WHOLESALER">Wholesaler</option>
            <option value="CF_AGENT">C&F agent</option>
          </select>
        </div>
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
        <div className="ml-auto text-sm text-gray-500">
          <span className="font-semibold text-red-700 tabular-nums">{total}</span> firm/drug pair{total === 1 ? "" : "s"} over cap
        </div>
      </div>

      {/* Rows */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {isLoading ? (
          <div className="py-16 text-center text-sm text-gray-400">Loading…</div>
        ) : items.length === 0 ? (
          <div className="py-16 text-center text-sm text-emerald-700">
            ✓ No firm is over the excess cap in this slice.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-[11px] uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2.5 text-left">Firm</th>
                <th className="px-3 py-2.5 text-left">Drug</th>
                <th className="px-3 py-2.5 text-right">Holding</th>
                <th className="px-3 py-2.5 text-right">Cap</th>
                <th className="px-3 py-2.5 text-right">Over by</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((r) => {
                const over = r.qty_in_hand - r.high_threshold
                const link = r.ufid ? `/admin/nodes?search=${encodeURIComponent(r.ufid)}` : "#"
                return (
                  <tr key={`${r.node_id}-${r.drug_code}`} className="hover:bg-gray-50">
                    <td className="px-3 py-2.5">
                      <Link href={link} className="flex items-center gap-2 hover:underline">
                        <Building2 className="h-3.5 w-3.5 text-gray-400" />
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900 truncate">{r.trade_name}</p>
                          <p className="text-[11px] text-gray-400">
                            {r.ufid ?? "—"} · {r.district} · {TYPE_LABEL[r.node_type] ?? r.node_type}
                          </p>
                        </div>
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold bg-amber-100 text-amber-800">
                          {r.schedule_class}
                        </span>
                        <span className="font-medium text-gray-900 truncate">{r.generic_name}</span>
                        <span className="font-mono text-gray-400 text-[10px]">{r.drug_code}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-red-700">
                      {fmt(r.qty_in_hand)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">
                      {fmt(r.high_threshold)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-red-700">
                      +{fmt(over)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex items-center gap-2 text-xs text-gray-400 mt-3">
        <Info className="h-3.5 w-3.5" />
        Caps are fixed by the Punjab regulator and apply only to oral solid Tramadol / Tapentadol.
        Manufacturers and all other drugs / dosage forms are not capped.
      </div>
    </div>
  )
}
