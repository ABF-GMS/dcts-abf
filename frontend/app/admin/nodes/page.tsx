"use client"

import { Fragment, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  ChevronLeft, ChevronRight, ChevronDown, ChevronUp, ChevronsUpDown,
  Pencil, Trash2, ShieldOff, ShieldCheck, XCircle,
  CheckCircle2, Clock, AlertCircle, Search, X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { apiGet, apiDelete, apiPatch, apiPut } from "@/lib/api"
import { INDIAN_STATES, DEFAULT_STATE } from "@/lib/states"
import type { FirmListItem, AdminNodeListResponse, NodeStatus, NodeType } from "@/types"

// ─── Helpers ──────────────────────────────────────────────────────────────────

type SortDir = "asc" | "desc"

const STATUS_LABELS: Record<NodeStatus, string> = {
  APPROVED: "Approved",
  PENDING: "Pending",
  REJECTED: "Rejected",
  SUSPENDED: "Suspended",
}

const TYPE_LABELS: Record<string, string> = {
  MANUFACTURER: "Manufacturer",
  CF_AGENT: "C&F Agent",
  INSPECTOR: "Inspector",
  ADMIN: "Admin",
}

function StatusBadge({ status }: { status: NodeStatus }) {
  if (status === "APPROVED") return (
    <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1 text-xs">
      <CheckCircle2 className="h-2.5 w-2.5" /> Approved
    </Badge>
  )
  if (status === "REJECTED") return (
    <Badge variant="destructive" className="gap-1 text-xs">
      <XCircle className="h-2.5 w-2.5" /> Rejected
    </Badge>
  )
  if (status === "SUSPENDED") return (
    <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 gap-1 text-xs">
      <AlertCircle className="h-2.5 w-2.5" /> Suspended
    </Badge>
  )
  return (
    <Badge variant="secondary" className="gap-1 text-xs">
      <Clock className="h-2.5 w-2.5" /> Pending
    </Badge>
  )
}

// ─── Delete confirmation dialog ───────────────────────────────────────────────

function DeleteDialog({
  firm,
  onClose,
  onConfirm,
  isLoading,
}: {
  firm: FirmListItem
  onClose: () => void
  onConfirm: () => void
  isLoading: boolean
}) {
  const [step, setStep] = useState<1 | 2>(1)
  const [nameInput, setNameInput] = useState("")
  const matches = nameInput.trim().toLowerCase() === firm.trade_name.trim().toLowerCase()

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
        <div className="px-6 py-5 border-b border-gray-100">
          <h2 className="text-base font-semibold text-gray-900">Delete Firm</h2>
          <p className="text-sm text-gray-500 mt-0.5">{firm.trade_name}</p>
        </div>

        <div className="px-6 py-5">
          {step === 1 ? (
            <>
              <div className="rounded-lg bg-red-50 border border-red-200 p-4 mb-4">
                <p className="text-sm text-red-800 font-medium">This action cannot be undone.</p>
                <p className="text-sm text-red-700 mt-1">
                  The firm and its Cognito account will be permanently removed.
                  If this firm has batches, transactions, or stock records, deletion will be blocked.
                </p>
              </div>
              <p className="text-sm text-gray-600">Are you sure you want to delete <strong>{firm.trade_name}</strong>?</p>
            </>
          ) : (
            <>
              <p className="text-sm text-gray-700 mb-3">
                Type the firm name to confirm:&nbsp;
                <strong className="text-gray-900">{firm.trade_name}</strong>
              </p>
              <Input
                autoFocus
                placeholder="Type firm name exactly…"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                className={matches ? "border-red-400 focus-visible:ring-red-400" : ""}
              />
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={isLoading}>Cancel</Button>
          {step === 1 ? (
            <Button
              variant="destructive"
              onClick={() => setStep(2)}
            >
              Continue
            </Button>
          ) : (
            <Button
              variant="destructive"
              disabled={!matches || isLoading}
              onClick={onConfirm}
            >
              {isLoading ? "Deleting…" : "Delete permanently"}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Edit drawer ──────────────────────────────────────────────────────────────

function EditDrawer({
  firm,
  onClose,
  onSaved,
}: {
  firm: FirmListItem
  onClose: () => void
  onSaved: () => void
}) {
  const [form, setForm] = useState({
    node_type: firm.node_type,
    trade_name: firm.trade_name,
    legal_name: firm.legal_name,
    license_no: firm.license_no,
    license_authority: firm.license_authority,
    license_validity: firm.license_validity.slice(0, 10),
    cin: firm.cin ?? "",
    gstin: firm.gstin,
    address: firm.address,
    district: firm.district,
    state: firm.state ?? DEFAULT_STATE,
    pincode: firm.pincode,
    police_station: firm.police_station ?? "",
    contact_name: firm.contact_name,
    contact_phone: firm.contact_phone,
    contact_email: firm.contact_email,
    drug_license_doc: firm.drug_license_doc ?? "",
    gst_cert_doc: firm.gst_cert_doc ?? "",
  })
  const [saving, setSaving] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const handleSave = async () => {
    setSaving(true)
    try {
      await apiPut(`/v1/admin/nodes/${firm.node_id}`, {
        ...form,
        cin: form.cin || null,
        police_station: form.police_station || null,
        drug_license_doc: form.drug_license_doc || null,
        gst_cert_doc: form.gst_cert_doc || null,
        additional_licenses: firm.additional_licenses,
        premise_photos: firm.premise_photos,
      })
      toast.success("Firm updated successfully")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message ?? "Failed to update firm")
    } finally {
      setSaving(false)
    }
  }

  const Field = ({ label, k, type = "text" }: { label: string; k: string; type?: string }) => (
    <div>
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      <Input
        type={type}
        value={(form as any)[k]}
        onChange={set(k)}
        className="text-sm"
      />
    </div>
  )

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <div className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-lg bg-white shadow-2xl flex flex-col">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Edit Firm</h2>
            <p className="text-xs text-gray-500">{firm.ufid ?? firm.node_id}</p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Node Type</label>
            <select
              className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm"
              value={form.node_type}
              onChange={(e) => setForm((f) => ({ ...f, node_type: e.target.value as NodeType }))}
            >
              <option value="MANUFACTURER">Manufacturer</option>
              <option value="CF_AGENT">C&F Agent</option>
              <option value="INSPECTOR">Inspector</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Trade Name" k="trade_name" />
            <Field label="Legal Name" k="legal_name" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="License No" k="license_no" />
            <Field label="License Authority" k="license_authority" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="License Validity" k="license_validity" type="date" />
            <Field label="CIN" k="cin" />
          </div>
          <Field label="GSTIN" k="gstin" />
          <Field label="Address" k="address" />
          <div className="grid grid-cols-2 gap-3">
            <Field label="District" k="district" />
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">State</label>
              <select
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm"
                value={form.state}
                onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}
              >
                {INDIAN_STATES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Pincode" k="pincode" />
            <Field label="Police Station" k="police_station" />
          </div>
          <Separator />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Contact Name" k="contact_name" />
            <Field label="Contact Phone" k="contact_phone" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Contact Email</label>
            <Input value={form.contact_email} disabled className="text-sm bg-gray-50 text-gray-400" />
            <p className="text-xs text-gray-400 mt-1">Email cannot be changed here.</p>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => setConfirmOpen(true)} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </div>

      {/* Confirmation before saving */}
      {confirmOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm">
            <div className="px-6 py-5">
              <h3 className="text-base font-semibold text-gray-900 mb-2">Confirm changes</h3>
              <p className="text-sm text-gray-600">
                You're about to update <strong>{firm.trade_name}</strong>. These changes will take effect immediately.
              </p>
            </div>
            <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmOpen(false)}>Back</Button>
              <Button onClick={() => { setConfirmOpen(false); handleSave() }} disabled={saving}>
                Confirm & save
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AdminNodesPage() {
  const searchParams = useSearchParams()
  const qc = useQueryClient()

  const [page, setPage] = useState(1)
  const [sortBy, setSortBy] = useState("created_at")
  const [sortDir, setSortDir] = useState<SortDir>("desc")
  const [statusFilter, setStatusFilter] = useState<string>(searchParams.get("status") ?? "")
  const [typeFilter, setTypeFilter] = useState<string>(searchParams.get("node_type") ?? "")
  const [regionFilter, setRegionFilter] = useState<string>(searchParams.get("region") ?? "")
  const [expiringDays, setExpiringDays] = useState<string>(searchParams.get("expiring_days") ?? "")
  const [docsFilter, setDocsFilter] = useState<string>(searchParams.get("docs") ?? "")
  const [search, setSearch] = useState<string>(searchParams.get("search") ?? "")

  const [editFirm, setEditFirm] = useState<FirmListItem | null>(null)
  const [deleteFirm, setDeleteFirm] = useState<FirmListItem | null>(null)

  const PAGE_SIZE = 20

  const params = new URLSearchParams()
  if (statusFilter) params.set("status", statusFilter)
  if (typeFilter) params.set("node_type", typeFilter)
  if (regionFilter) params.set("region", regionFilter)
  if (expiringDays) params.set("expiring_within_days", expiringDays)
  if (docsFilter) params.set("docs", docsFilter)
  params.set("page", String(page))
  params.set("page_size", String(PAGE_SIZE))
  params.set("sort_by", sortBy)
  params.set("sort_dir", sortDir)

  const { data, isLoading } = useQuery<AdminNodeListResponse>({
    queryKey: ["admin", "nodes", statusFilter, typeFilter, regionFilter, expiringDays, docsFilter, page, sortBy, sortDir],
    queryFn: () => apiGet(`/v1/admin/nodes?${params}`),
  })

  // ── Delete ────────────────────────────────────────────────────────────────
  const deleteMut = useMutation({
    mutationFn: (nodeId: string) => apiDelete(`/v1/admin/nodes/${nodeId}`),
    onSuccess: () => {
      toast.success("Firm deleted")
      setDeleteFirm(null)
      qc.invalidateQueries({ queryKey: ["admin"] })
    },
    onError: (err: any) => toast.error(err.message ?? "Deletion failed"),
  })

  // ── Status actions ────────────────────────────────────────────────────────
  const suspendMut = useMutation({
    mutationFn: (nodeId: string) => apiPatch(`/v1/admin/nodes/${nodeId}/suspend`),
    onSuccess: () => { toast.success("Firm suspended"); qc.invalidateQueries({ queryKey: ["admin"] }) },
    onError: (err: any) => toast.error(err.message ?? "Failed to suspend"),
  })

  const approveMut = useMutation({
    mutationFn: (nodeId: string) => apiPatch(`/v1/admin/nodes/${nodeId}/approve`),
    onSuccess: () => { toast.success("Firm approved"); qc.invalidateQueries({ queryKey: ["admin"] }) },
    onError: (err: any) => toast.error(err.message ?? "Failed to approve"),
  })

  // ── Sort toggle ───────────────────────────────────────────────────────────
  const toggleSort = (k: string) => {
    if (sortBy === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    else { setSortBy(k); setSortDir("asc") }
    setPage(1)
  }

  const SortTh = ({ label, field }: { label: string; field: string }) => {
    const active = sortBy === field
    return (
      <th
        className="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide cursor-pointer select-none whitespace-nowrap group"
        onClick={() => toggleSort(field)}
      >
        <span className="flex items-center gap-1">
          {label}
          {active
            ? (sortDir === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)
            : <ChevronsUpDown className="h-3 w-3 opacity-0 group-hover:opacity-40" />}
        </span>
      </th>
    )
  }

  // ── Client-side search filter on loaded page ──────────────────────────────
  const items = (data?.items ?? []).filter((f) => {
    if (!search) return true
    const q = search.toLowerCase()
    return (
      f.trade_name.toLowerCase().includes(q) ||
      f.legal_name.toLowerCase().includes(q) ||
      f.gstin.toLowerCase().includes(q) ||
      f.license_no.toLowerCase().includes(q) ||
      (f.ufid ?? "").toLowerCase().includes(q)
    )
  })

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 1

  return (
    <div className="p-6 space-y-4 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">All Firms</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {data ? `${data.total} total nodes registered` : "Loading…"}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400 pointer-events-none" />
          <Input
            placeholder="Search name, GSTIN, license…"
            className="pl-8 w-64 text-sm h-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <Select value={statusFilter || "all"} onValueChange={(v) => { setStatusFilter(v === "all" ? "" : v); setPage(1) }}>
          <SelectTrigger className="w-36 h-9 text-sm">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="PENDING">Pending</SelectItem>
            <SelectItem value="APPROVED">Approved</SelectItem>
            <SelectItem value="REJECTED">Rejected</SelectItem>
            <SelectItem value="SUSPENDED">Suspended</SelectItem>
          </SelectContent>
        </Select>

        <Select value={typeFilter || "all"} onValueChange={(v) => { setTypeFilter(v === "all" ? "" : v); setPage(1) }}>
          <SelectTrigger className="w-36 h-9 text-sm">
            <SelectValue placeholder="All types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="MANUFACTURER">Manufacturer</SelectItem>
            <SelectItem value="CF_AGENT">C&F Agent</SelectItem>
            <SelectItem value="INSPECTOR">Inspector</SelectItem>
            <SelectItem value="ADMIN">Admin</SelectItem>
          </SelectContent>
        </Select>

        {(statusFilter || typeFilter || regionFilter || expiringDays || docsFilter || search) && (
          <Button
            variant="ghost"
            size="sm"
            className="h-9 text-gray-500"
            onClick={() => {
              setStatusFilter(""); setTypeFilter(""); setRegionFilter("");
              setExpiringDays(""); setDocsFilter(""); setSearch(""); setPage(1)
            }}
          >
            <X className="h-3.5 w-3.5 mr-1" /> Clear
          </Button>
        )}
      </div>

      {/* Active deep-link filters from dashboard click-throughs */}
      {(expiringDays || regionFilter || docsFilter) && (
        <div className="flex flex-wrap gap-2">
          {expiringDays && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
              <span>Showing firms with licenses expiring in next {expiringDays} day{expiringDays === "1" ? "" : "s"}</span>
              <button onClick={() => setExpiringDays("")} className="hover:bg-amber-100 rounded p-0.5">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {docsFilter === "bad" && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-900">
              <span>Showing firms with rejected documents (drug license or GST mismatch)</span>
              <button onClick={() => setDocsFilter("")} className="hover:bg-red-100 rounded p-0.5">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {regionFilter && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-violet-50 border border-violet-200 rounded-md text-xs text-violet-900">
              <span>Region: {regionFilter === "punjab" ? "Punjab" : "Out of Punjab"}</span>
              <button onClick={() => setRegionFilter("")} className="hover:bg-violet-100 rounded p-0.5">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <SortTh label="UFID" field="ufid" />
                <SortTh label="Trade Name" field="trade_name" />
                <SortTh label="Type" field="node_type" />
                <SortTh label="District" field="district" />
                <SortTh label="Status" field="status" />
                <th className="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">License</th>
                <th className="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">GSTIN</th>
                <SortTh label="Registered" field="created_at" />
                <th className="px-3 py-2.5 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {isLoading ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i}>
                    {Array.from({ length: 9 }).map((_, j) => (
                      <td key={j} className="px-3 py-3">
                        <div className="h-4 bg-gray-100 rounded animate-pulse" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-12 text-center text-sm text-gray-400">
                    No firms match the current filters.
                  </td>
                </tr>
              ) : (
                items.map((firm) => (
                  <tr key={firm.node_id} className="hover:bg-gray-50/50">
                    <td className="px-3 py-2.5 font-mono text-xs text-gray-500">{firm.ufid ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-gray-900 truncate max-w-[160px]">{firm.trade_name}</p>
                      <p className="text-xs text-gray-400 truncate max-w-[160px]">{firm.legal_name}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="text-xs text-gray-600">{TYPE_LABELS[firm.node_type] ?? firm.node_type}</span>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-600">{firm.district}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={firm.status} /></td>
                    <td className="px-3 py-2.5 font-mono text-xs text-gray-500 max-w-[120px] truncate">{firm.license_no}</td>
                    <td className="px-3 py-2.5 font-mono text-xs text-gray-500">{firm.gstin}</td>
                    <td className="px-3 py-2.5 text-xs text-gray-500">
                      {new Date(firm.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" })}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {/* Edit */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-gray-400 hover:text-blue-600"
                          title="Edit"
                          onClick={() => setEditFirm(firm)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>

                        {/* Approve (if not already approved) */}
                        {firm.status !== "APPROVED" && firm.node_type !== "ADMIN" && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-gray-400 hover:text-green-600"
                            title="Approve"
                            onClick={() => approveMut.mutate(firm.node_id)}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                          </Button>
                        )}

                        {/* Suspend (if not already suspended) */}
                        {firm.status !== "SUSPENDED" && firm.node_type !== "ADMIN" && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-gray-400 hover:text-amber-600"
                            title="Suspend"
                            onClick={() => suspendMut.mutate(firm.node_id)}
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                          </Button>
                        )}

                        {/* Delete */}
                        {firm.node_type !== "ADMIN" && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-gray-400 hover:text-red-600"
                            title="Delete"
                            onClick={() => setDeleteFirm(firm)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && data.total > PAGE_SIZE && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100">
            <p className="text-xs text-gray-500">
              Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, data.total)} of {data.total}
            </p>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="h-7 w-7" disabled={page === 1} onClick={() => setPage(p => p - 1)}>
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <span className="text-xs text-gray-600 px-2">{page} / {totalPages}</span>
              <Button variant="outline" size="icon" className="h-7 w-7" disabled={page === totalPages} onClick={() => setPage(p => p + 1)}>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Edit drawer */}
      {editFirm && (
        <EditDrawer
          firm={editFirm}
          onClose={() => setEditFirm(null)}
          onSaved={() => qc.invalidateQueries({ queryKey: ["admin"] })}
        />
      )}

      {/* Delete dialog */}
      {deleteFirm && (
        <DeleteDialog
          firm={deleteFirm}
          onClose={() => setDeleteFirm(null)}
          onConfirm={() => deleteMut.mutate(deleteFirm.node_id)}
          isLoading={deleteMut.isPending}
        />
      )}
    </div>
  )
}
