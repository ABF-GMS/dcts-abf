"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from "recharts"
import {
  ArrowDownLeft, ArrowUpRight, Boxes, Contact, IdCard, MapPin, Users,
} from "lucide-react"
import { apiGet } from "@/lib/api"
import { analysisApi } from "@/lib/analysis"
import { AdminMonitoringTabs } from "@/components/PortalSectionTabs"
import { DistrictChoropleth, type DistrictValue } from "@/components/DistrictChoropleth"
import { NODE_TYPE_LABELS } from "@/types"
import type {
  Formulation,
  FormulationListResponse,
  StakeholderListResponse,
  StakeholderResponse,
} from "@/types"

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

export default function AdminStakeholdersPage() {
  const [nodeId, setNodeId] = useState("")
  const [drugCode, setDrugCode] = useState("")

  const { data: nodes } = useQuery<StakeholderListResponse>({
    queryKey: ["admin", "stakeholders", "all"],
    queryFn: () => analysisApi.stakeholders(),
    staleTime: 5 * 60_000,
  })

  const { data: formulations } = useQuery<FormulationListResponse>({
    queryKey: ["formulations"],
    queryFn: () => apiGet("/v1/inspector/formulations"),
    staleTime: 5 * 60_000,
  })

  const firms = useMemo(() => nodes?.items ?? [], [nodes])

  const { data, isLoading } = useQuery<StakeholderResponse>({
    queryKey: ["admin", "stakeholder", nodeId, drugCode],
    queryFn: () => analysisApi.stakeholder(nodeId, { drug_code: drugCode || undefined }),
    enabled: Boolean(nodeId),
  })

  const upstream = (data?.partners ?? []).filter((p) => p.direction === "upstream")
  const downstream = (data?.partners ?? []).filter((p) => p.direction === "downstream")

  const footprint: DistrictValue[] = useMemo(
    () => (data?.district_footprint ?? []).map((d) => ({
      district: d.district, value: d.qty,
    })),
    [data],
  )
  const footprintMax = footprint.reduce((m, d) => Math.max(m, d.value), 0)

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <AdminMonitoringTabs />
      <header>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
          <Contact className="h-5 w-5 text-violet-600" />
          Stakeholders
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Pick a firm from the master to see who it trades with, twelve months of
          movement, its district spread and the stock it holds now.
        </p>
      </header>

      {/* ── Picker ─────────────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">
            Stakeholder
          </label>
          <select
            value={nodeId}
            onChange={(e) => setNodeId(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white"
          >
            <option value="">Select a firm…</option>
            {firms.map((f) => (
              <option key={f.node_id} value={f.node_id}>
                {f.trade_name} · {NODE_TYPE_LABELS[f.node_type]} · {f.district}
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

      {!nodeId ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <Users className="h-10 w-10 mx-auto text-gray-200" />
          <p className="text-sm text-gray-400 mt-3">
            Choose a stakeholder above to open their page.
          </p>
        </div>
      ) : isLoading || !data ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center text-sm text-gray-400">
          Loading…
        </div>
      ) : (
        <>
          {/* ── Identity ─────────────────────────────────────────────── */}
          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg font-bold text-gray-900">{data.trade_name}</h2>
                  <span className="text-[10px] uppercase tracking-wide rounded px-1.5 py-0.5 bg-violet-50 text-violet-700 ring-1 ring-violet-200">
                    {NODE_TYPE_LABELS[data.node_type]}
                  </span>
                  {data.is_external_manufacturer && (
                    <span className="text-[10px] uppercase tracking-wide rounded px-1.5 py-0.5 bg-amber-50 text-amber-700 ring-1 ring-amber-200">
                      Recorded by C&amp;F
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-1">{data.legal_name}</p>
                <div className="flex flex-wrap gap-4 text-xs text-gray-500 mt-2">
                  <span className="flex items-center gap-1">
                    <MapPin className="h-3 w-3" /> {data.district}, {data.state}
                  </span>
                  <span className="flex items-center gap-1">
                    <IdCard className="h-3 w-3" /> {data.ufid ?? "—"}
                  </span>
                  <span>Licence {data.license_no} · valid to {data.license_validity}</span>
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  {data.contact_name} · {data.contact_phone} · {data.contact_email}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] uppercase tracking-wide text-gray-400">
                  Current stock
                </p>
                <p className="text-2xl font-bold text-gray-900 tabular-nums">
                  {fmt(data.total_stock_qty)}
                </p>
                <p className="text-[11px] text-gray-400">units on hand</p>
              </div>
            </div>
          </div>

          {/* ── 12-month history ─────────────────────────────────────── */}
          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3">
              Last 12 months
            </h2>
            {data.history.length === 0 ? (
              <p className="h-48 flex items-center justify-center text-sm text-gray-400">
                No movement recorded in this window.
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={data.history} margin={{ left: 0, right: 8, top: 6, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#9ca3af" }} />
                  <YAxis
                    tick={{ fontSize: 10, fill: "#9ca3af" }}
                    tickFormatter={(n: number) => (n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n))}
                  />
                  <Tooltip
                    formatter={(v) => fmt(Number(v) || 0)}
                    contentStyle={{ fontSize: 11, borderRadius: 6 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="inbound_qty" name="Received" fill="#7c3aed" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="outbound_qty" name="Dispatched" fill="#0ea5e9" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="sold_qty" name="Sold to patients" fill="#10b981" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* ── Linkages ─────────────────────────────────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <PartnerCard
              title="Supplied by"
              icon={<ArrowDownLeft className="h-4 w-4 text-sky-600" />}
              rows={upstream}
              empty="No inbound partners in the last 12 months."
            />
            <PartnerCard
              title="Supplies to"
              icon={<ArrowUpRight className="h-4 w-4 text-emerald-600" />}
              rows={downstream}
              empty="No outbound partners in the last 12 months."
            />
          </div>

          {/* ── District footprint ───────────────────────────────────── */}
          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-1">
              District heat map
            </h2>
            <p className="text-xs text-gray-500 mb-3">
              Where this firm&apos;s stock went over the last 12 months, by receiver
              district.
            </p>
            {footprint.length === 0 ? (
              <p className="h-32 flex items-center justify-center text-sm text-gray-400">
                Nothing dispatched in this window.
              </p>
            ) : (
              <DistrictChoropleth
                values={footprint}
                max={footprintMax}
                valueLabel="Units dispatched"
              />
            )}
          </div>

          {/* ── Current stock ────────────────────────────────────────── */}
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="flex items-center gap-2 px-5 pt-5 pb-3">
              <Boxes className="h-4 w-4 text-violet-600" />
              <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
                Current stock
              </h2>
            </div>
            {data.stock.length === 0 ? (
              <p className="px-5 pb-8 text-sm text-gray-400 text-center">
                No stock on hand.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="text-left font-medium px-5 py-2">Molecule</th>
                    <th className="text-left font-medium px-5 py-2">Schedule</th>
                    <th className="text-right font-medium px-5 py-2">Qty in hand</th>
                  </tr>
                </thead>
                <tbody>
                  {data.stock.map((s) => (
                    <tr key={s.drug_code} className="border-t border-gray-100">
                      <td className="px-5 py-2 font-medium text-gray-800">
                        {s.generic_name}
                        <span className="text-gray-400 text-xs ml-1">({s.drug_code})</span>
                      </td>
                      <td className="px-5 py-2 text-gray-500">{s.schedule_class}</td>
                      <td className="px-5 py-2 text-right tabular-nums">{fmt(s.qty)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function PartnerCard({
  title, icon, rows, empty,
}: {
  title: string
  icon: React.ReactNode
  rows: StakeholderResponse["partners"]
  empty: string
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center gap-2 mb-3">
        {icon}
        <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
          {title}
        </h2>
      </div>
      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-400">{empty}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-xs uppercase tracking-wide text-gray-400">
            <tr>
              <th className="text-left font-medium py-1.5">Firm</th>
              <th className="text-left font-medium py-1.5">District</th>
              <th className="text-right font-medium py-1.5">Txns</th>
              <th className="text-right font-medium py-1.5">Qty</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={`${p.direction}-${p.node_id}`} className="border-t border-gray-100">
                <td className="py-2">
                  <span className="font-medium text-gray-800">{p.trade_name}</span>
                  <span className="text-[10px] text-gray-400 ml-1.5">
                    {NODE_TYPE_LABELS[p.node_type]}
                  </span>
                </td>
                <td className="py-2 text-gray-500">{p.district}</td>
                <td className="py-2 text-right tabular-nums text-gray-500">{p.txn_count}</td>
                <td className="py-2 text-right tabular-nums">{fmt(p.qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
