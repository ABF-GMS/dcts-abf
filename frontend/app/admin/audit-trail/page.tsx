"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, History, Search, X } from "lucide-react"

import { AdminMonitoringTabs } from "@/components/PortalSectionTabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, apiGet } from "@/lib/api"
import type { AuditLogItem, AuditLogListResponse } from "@/types"

const PAGE_SIZE = 50

function resultBadge(result: string) {
  return result === "SUCCESS" ? (
    <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Success</Badge>
  ) : (
    <Badge variant="destructive">Failure</Badge>
  )
}

function JsonBlock({ label, value }: { label: string; value: Record<string, unknown> | null }) {
  if (!value) return null
  return (
    <div className="min-w-0">
      <p className="mb-1 text-xs font-semibold text-gray-700">{label}</p>
      <pre className="max-h-64 overflow-auto rounded-md border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700 whitespace-pre-wrap break-words">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  )
}

export default function AdminAuditTrailPage() {
  const [page, setPage] = useState(1)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [actor, setActor] = useState("")
  const [role, setRole] = useState("")
  const [category, setCategory] = useState("")
  const [result, setResult] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [exporting, setExporting] = useState(false)

  const params = new URLSearchParams()
  if (search) params.set("search", search)
  if (actor) params.set("actor", actor)
  if (role) params.set("role", role)
  if (category) params.set("category", category)
  if (result) params.set("result", result)
  if (dateFrom) params.set("from", dateFrom)
  if (dateTo) params.set("to", dateTo)
  const filterQuery = params.toString()
  params.set("page", String(page))
  params.set("page_size", String(PAGE_SIZE))

  const { data, isLoading } = useQuery<AuditLogListResponse>({
    queryKey: ["admin", "audit-trail", search, actor, role, category, result, dateFrom, dateTo, page],
    queryFn: () => apiGet(`/v1/admin/audit-trail?${params}`),
  })

  const items = data?.items ?? []
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  function clearFilters() {
    setSearchInput(""); setSearch(""); setActor(""); setRole("")
    setCategory(""); setResult(""); setDateFrom(""); setDateTo(""); setPage(1)
  }

  async function exportCsv() {
    setExporting(true)
    try {
      const suffix = filterQuery ? `?${filterQuery}` : ""
      const response = await api.get(`/v1/admin/audit-trail/export${suffix}`, { responseType: "blob" })
      const url = URL.createObjectURL(response.data)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = `audit-trail-${new Date().toISOString().slice(0, 10)}.csv`
      anchor.click()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <AdminMonitoringTabs />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
            <History className="h-6 w-6 text-violet-600" /> Audit Trail
          </h1>
          <p className="mt-1 text-sm text-gray-500">Immutable history of business, security, and document-access activity.</p>
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={exporting}>
          <Download className="mr-2 h-4 w-4" /> {exporting ? "Exporting..." : "Export CSV"}
        </Button>
      </div>

      <section className="space-y-4 border-y border-gray-200 bg-white py-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-900">Filters</h2>
          <Button variant="ghost" size="sm" onClick={clearFilters} className="text-xs text-gray-500">
            <X className="mr-1 h-3.5 w-3.5" /> Clear all
          </Button>
        </div>
        <div className="flex flex-wrap gap-3">
          <div className="relative w-64">
            <label className="mb-1 block text-xs font-medium text-gray-600">Search activity</label>
            <Input
              className="h-9 pr-9" value={searchInput} placeholder="Summary, entity or request ID"
              onChange={(event) => setSearchInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { setSearch(searchInput); setPage(1) } }}
            />
            <button className="absolute bottom-2 right-2 text-gray-400" onClick={() => { setSearch(searchInput); setPage(1) }} title="Search">
              <Search className="h-4 w-4" />
            </button>
          </div>
          <div className="w-52">
            <label className="mb-1 block text-xs font-medium text-gray-600">Actor</label>
            <Input className="h-9" value={actor} placeholder="Name, email or node ID" onChange={(event) => { setActor(event.target.value); setPage(1) }} />
          </div>
          <div className="w-44">
            <label className="mb-1 block text-xs font-medium text-gray-600">Role</label>
            <select className="h-9 w-full rounded-md border border-gray-200 bg-white px-2 text-sm" value={role} onChange={(event) => { setRole(event.target.value); setPage(1) }}>
              <option value="">All roles</option><option>ADMIN</option><option>INSPECTOR</option><option>MANUFACTURER</option>
              <option>CF_AGENT</option><option>WHOLESALER</option><option>RETAILER</option><option>HOSPITAL</option>
            </select>
          </div>
          <div className="w-44">
            <label className="mb-1 block text-xs font-medium text-gray-600">Category</label>
            <select className="h-9 w-full rounded-md border border-gray-200 bg-white px-2 text-sm" value={category} onChange={(event) => { setCategory(event.target.value); setPage(1) }}>
              <option value="">All categories</option><option>BUSINESS</option><option>SECURITY</option><option>DOCUMENT_ACCESS</option>
            </select>
          </div>
          <div className="w-36">
            <label className="mb-1 block text-xs font-medium text-gray-600">Result</label>
            <select className="h-9 w-full rounded-md border border-gray-200 bg-white px-2 text-sm" value={result} onChange={(event) => { setResult(event.target.value); setPage(1) }}>
              <option value="">All results</option><option>SUCCESS</option><option>FAILURE</option>
            </select>
          </div>
          <div className="w-40"><label className="mb-1 block text-xs font-medium text-gray-600">From</label><Input className="h-9" type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setPage(1) }} /></div>
          <div className="w-40"><label className="mb-1 block text-xs font-medium text-gray-600">To</label><Input className="h-9" type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setPage(1) }} /></div>
        </div>
      </section>

      <div className="overflow-hidden border border-gray-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase text-gray-500">
              <tr><th className="px-4 py-3">Time</th><th className="px-4 py-3">Actor</th><th className="px-4 py-3">Activity</th><th className="px-4 py-3">Entity</th><th className="px-4 py-3">Result</th><th className="w-12 px-4 py-3"><span className="sr-only">Details</span></th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {isLoading && <tr><td colSpan={6} className="px-4 py-12 text-center text-gray-500">Loading audit trail...</td></tr>}
              {!isLoading && items.length === 0 && <tr><td colSpan={6} className="px-4 py-12 text-center text-gray-500">No audit events match these filters.</td></tr>}
              {items.map((item) => <AuditRow key={item.log_id} item={item} open={expanded === item.log_id} onToggle={() => setExpanded(expanded === item.log_id ? null : item.log_id)} />)}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-gray-200 px-4 py-3 text-sm text-gray-600">
          <span>{data?.total ?? 0} events</span>
          <div className="flex items-center gap-2"><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)} title="Previous page"><ChevronLeft className="h-4 w-4" /></Button><span>Page {page} of {totalPages}</span><Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)} title="Next page"><ChevronRight className="h-4 w-4" /></Button></div>
        </div>
      </div>
    </div>
  )
}

function AuditRow({ item, open, onToggle }: { item: AuditLogItem; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="align-top hover:bg-gray-50">
        <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-600">{new Date(item.logged_at).toLocaleString()}</td>
        <td className="px-4 py-3"><p className="font-medium text-gray-900">{item.actor_name ?? item.actor_email ?? item.node_id ?? "Unauthenticated"}</p><p className="text-xs text-gray-500">{item.actor_role ?? "Unknown role"}</p></td>
        <td className="max-w-sm px-4 py-3"><p className="font-medium text-gray-900">{item.action.replaceAll("_", " ")}</p><p className="truncate text-xs text-gray-500">{item.summary ?? item.route ?? "No summary"}</p></td>
        <td className="px-4 py-3"><p className="text-gray-800">{item.entity_type}</p><p className="max-w-56 truncate font-mono text-xs text-gray-500">{item.entity_id}</p></td>
        <td className="px-4 py-3">{resultBadge(item.result)}</td>
        <td className="px-4 py-3"><Button variant="ghost" size="sm" onClick={onToggle} title={open ? "Hide details" : "Show details"}>{open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button></td>
      </tr>
      {open && (
        <tr className="bg-gray-50"><td colSpan={6} className="px-4 py-4"><div className="grid gap-4 md:grid-cols-2"><div className="text-xs text-gray-600"><p><span className="font-semibold">Route:</span> {item.http_method} {item.route ?? "-"}</p><p><span className="font-semibold">Request ID:</span> {item.request_id ?? "-"}</p><p><span className="font-semibold">Actor email:</span> {item.actor_email ?? "-"}</p><p><span className="font-semibold">User agent:</span> {item.user_agent ?? "-"}</p></div><JsonBlock label="Metadata" value={item.event_metadata} /><JsonBlock label="Before" value={item.old_value} /><JsonBlock label="After" value={item.new_value} /></div></td></tr>
      )}
    </>
  )
}
