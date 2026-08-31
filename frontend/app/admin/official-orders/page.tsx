"use client"

import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, FileText, Pause, RotateCcw, X } from "lucide-react"
import { toast } from "sonner"
import { apiGet, apiPatch } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { ComplianceReviewTabs } from "@/components/PortalSectionTabs"
import type { MfrFormulationStatus, OfficialOrderListResponse } from "@/types"

const FILTERS: MfrFormulationStatus[] = ["PENDING", "ACTIVE", "EXPIRED", "SUSPENDED", "REJECTED"]
const STATUS: Record<MfrFormulationStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800", ACTIVE: "bg-emerald-100 text-emerald-800",
  EXPIRED: "bg-orange-100 text-orange-800", SUSPENDED: "bg-slate-200 text-slate-800",
  REJECTED: "bg-red-100 text-red-700",
}

export default function OfficialOrdersReviewPage() {
  const qc = useQueryClient()
  const [status, setStatus] = useState<MfrFormulationStatus>("PENDING")
  const { data, isLoading } = useQuery({
    queryKey: ["official-orders", "review", status],
    queryFn: () => apiGet<OfficialOrderListResponse>(`/v1/inspector/official-orders?status=${status}`),
  })
  const act = async (orderId: string, action: "approve" | "reject" | "suspend" | "reinstate") => {
    try {
      await apiPatch(`/v1/inspector/official-orders/${orderId}/${action}`, { notes: null })
      toast.success(`Official order ${action}d`)
      qc.invalidateQueries({ queryKey: ["official-orders", "review"] })
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not update official order") }
  }
  const view = async (key: string) => {
    try { window.open((await apiGet<{ url: string }>(`/v1/inspector/documents/view?key=${encodeURIComponent(key)}`)).url, "_blank", "noopener,noreferrer") }
    catch { toast.error("Could not open document") }
  }
  return <div className="px-4 sm:px-6 py-6 max-w-6xl mx-auto">
    <ComplianceReviewTabs />
    <div className="mb-6"><h1 className="text-xl font-semibold">Official orders</h1><p className="text-sm text-muted-foreground">Review temporary authority for firms to handle the listed drugs.</p></div>
    <div className="flex flex-wrap gap-2 mb-4">{FILTERS.map((filter) => <Button key={filter} size="sm" variant={status === filter ? "default" : "outline"} onClick={() => setStatus(filter)}>{filter}</Button>)}</div>
    <div className="rounded-lg border bg-white overflow-hidden"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-muted-foreground"><tr><th className="p-3">Firm</th><th className="p-3">Order</th><th className="p-3">Covered drugs</th><th className="p-3">Expiry</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead><tbody className="divide-y">
      {isLoading && <tr><td colSpan={6} className="p-5 text-muted-foreground">Loading…</td></tr>}
      {!isLoading && (data?.items.length ?? 0) === 0 && <tr><td colSpan={6} className="p-5 text-muted-foreground">No official orders in this status.</td></tr>}
      {data?.items.map((order) => <tr key={order.order_id}><td className="p-3">{order.trade_name ?? order.node_id}</td><td className="p-3"><div>{order.order_no}</div><div className="text-xs text-muted-foreground">{order.issuing_authority}</div></td><td className="p-3">{order.drugs.map((drug) => drug.generic_name ?? drug.drug_code).join(", ")}</td><td className="p-3">{new Date(order.expires_at).toLocaleDateString()}</td><td className="p-3"><Badge className={STATUS[order.status]}>{order.status}</Badge></td><td className="p-3 text-right space-x-1"><Button size="icon" variant="outline" title="View order" onClick={() => view(order.doc_s3_key)}><FileText className="h-4 w-4" /></Button>{order.status === "PENDING" && <><Button size="icon" variant="outline" title="Approve" onClick={() => act(order.order_id, "approve")}><Check className="h-4 w-4 text-emerald-700" /></Button><Button size="icon" variant="outline" title="Reject" onClick={() => act(order.order_id, "reject")}><X className="h-4 w-4 text-red-700" /></Button></>}{order.status === "ACTIVE" && <Button size="icon" variant="outline" title="Suspend" onClick={() => act(order.order_id, "suspend")}><Pause className="h-4 w-4" /></Button>}{order.status === "SUSPENDED" && <Button size="icon" variant="outline" title="Reinstate" onClick={() => act(order.order_id, "reinstate")}><RotateCcw className="h-4 w-4" /></Button>}</td></tr>)}
    </tbody></table></div>
  </div>
}
