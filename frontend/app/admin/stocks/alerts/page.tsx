"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { ArrowUpFromLine, Building2, Info, Pencil } from "lucide-react"
import { toast } from "sonner"
import { apiGet, apiPut } from "@/lib/api"
import type { NodeType, StockAlertsResponse } from "@/types"

const DEFAULT_CAP_BY_TYPE: Partial<Record<NodeType, number>> = {
  RETAILER: 500,
  WHOLESALER: 5_000,
  CF_AGENT: 50_000,
}

type TypeFilter = "all" | "RETAILER" | "WHOLESALER" | "CF_AGENT"
const CAPPED_TYPES = ["RETAILER", "WHOLESALER", "CF_AGENT", "HOSPITAL", "DE_ADDICTION_CENTER"] as const
type ExcessCapResponse = { items: Array<{ node_type: NodeType; cap: number | null }> }

function fmt(n: number) {
  return n.toLocaleString("en-IN")
}

export default function AdminStockAlertsPage() {
  const t = useTranslations("adminStocks")
  const tCommon = useTranslations("common")
  const tRoles = useTranslations("roles")
  const tInsights = useTranslations("insights")
  const queryClient = useQueryClient()
  const [nodeType, setNodeType] = useState<TypeFilter>("all")
  const [district, setDistrict] = useState<string>("")
  const [editingCaps, setEditingCaps] = useState(false)
  const [draftCaps, setDraftCaps] = useState<Partial<Record<NodeType, number>>>({})

  const params = new URLSearchParams()
  if (nodeType !== "all") params.set("node_type", nodeType)
  if (district) params.set("district", district)

  const { data, isLoading } = useQuery<StockAlertsResponse>({
    queryKey: ["admin", "stocks", "alerts", nodeType, district],
    queryFn: () => apiGet(`/v1/admin/stock/alerts?${params.toString()}`),
    refetchInterval: 60_000,
  })
  const { data: capData } = useQuery<ExcessCapResponse>({
    queryKey: ["admin", "stock", "excess-caps"],
    queryFn: () => apiGet("/v1/admin/stock/excess-caps"),
  })
  const caps = CAPPED_TYPES.reduce<Partial<Record<NodeType, number>>>((result, roleType) => {
    result[roleType] = capData?.items.find((item) => item.node_type === roleType)?.cap
      ?? DEFAULT_CAP_BY_TYPE[roleType]
    return result
  }, {})
  const saveCaps = useMutation({
    mutationFn: async () => Promise.all(CAPPED_TYPES.flatMap((roleType) => {
      const cap = draftCaps[roleType] ?? caps[roleType]
      return Number.isFinite(cap) && (cap ?? 0) > 0
        ? [apiPut(`/v1/admin/stock/excess-caps/${roleType}`, { cap })]
        : []
    })),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "stock", "excess-caps"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "stocks", "alerts"] }),
      ])
      setEditingCaps(false)
      setDraftCaps({})
      toast.success(t("capsSaved"))
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const items = data?.items ?? []
  const total = data?.counts?.HIGH ?? 0

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5">
      <header>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
          <ArrowUpFromLine className="h-5 w-5 text-red-600" />
          {t("alertsTitle")}
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          {t("alertsDescription")}
        </p>
      </header>

      {/* Cap reference */}
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-gray-700">{t("capSettings")}</p>
        {editingCaps ? (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => { setEditingCaps(false); setDraftCaps({}) }} className="text-sm text-gray-600 hover:text-gray-900" disabled={saveCaps.isPending}>
              {tCommon("cancel")}
            </button>
            <button type="button" onClick={() => saveCaps.mutate()} className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-60" disabled={saveCaps.isPending}>
              {saveCaps.isPending ? tCommon("saving") : tCommon("save")}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => { setDraftCaps(caps); setEditingCaps(true) }} className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <Pencil className="h-3.5 w-3.5" /> {tCommon("edit")}
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-3">
        {CAPPED_TYPES.map((roleType) => (
          <div key={roleType} className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-[10px] uppercase tracking-wide text-gray-400">{tRoles(roleType)}</p>
            {editingCaps ? (
              <input type="number" min="1" step="1" value={draftCaps[roleType] ?? caps[roleType] ?? ""} onChange={(event) => setDraftCaps((current) => ({ ...current, [roleType]: event.target.valueAsNumber }))} placeholder={t("notConfigured")} className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1 text-2xl font-bold tabular-nums" aria-label={t("capFor", { role: tRoles(roleType) })} />
            ) : (
              <p className="text-2xl font-bold tabular-nums mt-1">{caps[roleType] ? fmt(caps[roleType]!) : t("notConfigured")}</p>
            )}
            <p className="text-xs text-gray-500 mt-0.5">{t("unitCap")}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-end gap-3">
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("licenseeType")}</label>
          <select
            value={nodeType}
            onChange={(e) => setNodeType(e.target.value as TypeFilter)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white min-w-[10rem]"
          >
            <option value="all">{t("allTypes")}</option>
            <option value="RETAILER">{tRoles("RETAILER")}</option>
            <option value="WHOLESALER">{tRoles("WHOLESALER")}</option>
            <option value="CF_AGENT">{tRoles("CF_AGENT")}</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-gray-500">{t("district")}</label>
          <select
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white min-w-[10rem]"
          >
            <option value="">{t("allDistricts")}</option>
            <option value="Ludhiana">{tInsights("ludhiana")}</option>
            <option value="Gurdaspur">{tInsights("gurdaspur")}</option>
            <option value="Bathinda">{tInsights("bathinda")}</option>
          </select>
        </div>
        <div className="sm:ml-auto text-sm text-gray-500">
          {t("pairCount", { count: total })}
        </div>
      </div>

      {/* Rows */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {isLoading ? (
          <div className="py-16 text-center text-sm text-gray-400">{tCommon("loading")}</div>
        ) : items.length === 0 ? (
          <div className="py-16 text-center text-sm text-emerald-700">
            {t("noneOverCap")}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-[11px] uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2.5 text-left">{t("firm")}</th>
                <th className="px-3 py-2.5 text-left">{t("drug")}</th>
                <th className="px-3 py-2.5 text-right">{t("holding")}</th>
                <th className="px-3 py-2.5 text-right">{t("cap")}</th>
                <th className="px-3 py-2.5 text-right">{t("overBy")}</th>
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
                            {r.ufid ?? "-"} - {r.district} - {tRoles(r.node_type)}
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
        {t("capNote")}
      </div>
    </div>
  )
}
