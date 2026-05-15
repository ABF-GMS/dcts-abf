"use client"

import { Fragment, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  Shield, LogOut, Plus, CheckCircle2, XCircle, Clock,
  RefreshCw, AlertCircle, FileText, ChevronDown, ChevronUp,
  ExternalLink, ChevronLeft, ChevronRight, ChevronsUpDown,
  Pencil, Trash2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAuthStore } from "@/store/auth"
import { api, apiGet, apiPost, apiPut } from "@/lib/api"
import { fmtPacks, packsOf } from "@/lib/inventory"
import type {
  DestructionRequest, DestructionStatus,
  FirmListItem, FirmListResponse, GstinVerificationStatus, NodeStatus, NodeType,
  Formulation, FormulationListResponse, ScheduleClass,
} from "@/types"

// ─── Helpers ──────────────────────────────────────────────────────────────────

type SortDir = "asc" | "desc"

function useSortable<T>(data: T[]) {
  const [key, setKey] = useState<keyof T | null>(null)
  const [dir, setDir] = useState<SortDir>("asc")

  const toggle = (k: keyof T) => {
    if (key === k) setDir((d) => (d === "asc" ? "desc" : "asc"))
    else { setKey(k); setDir("asc") }
  }

  const sorted = useMemo(() => {
    if (!key) return data
    return [...data].sort((a, b) => {
      const av = a[key] ?? ""
      const bv = b[key] ?? ""
      if (av < bv) return dir === "asc" ? -1 : 1
      if (av > bv) return dir === "asc" ? 1 : -1
      return 0
    })
  }, [data, key, dir])

  return { sorted, toggle, sortKey: key, sortDir: dir }
}

function SortTh<T>({
  label, field, sortKey, sortDir, onSort, className,
}: {
  label: string
  field: keyof T
  sortKey: keyof T | null
  sortDir: SortDir
  onSort: (k: keyof T) => void
  className?: string
}) {
  const active = sortKey === field
  return (
    <th
      className={`px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide cursor-pointer select-none whitespace-nowrap group ${className ?? ""}`}
      onClick={() => onSort(field)}
    >
      <span className="flex items-center gap-1">
        {label}
        {active
          ? (sortDir === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)
          : <ChevronsUpDown className="h-3 w-3 opacity-0 group-hover:opacity-50" />}
      </span>
    </th>
  )
}

// ─── Status badge ─────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: NodeStatus }) {
  if (status === "APPROVED") return (
    <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1 shrink-0">
      <CheckCircle2 className="h-3 w-3" /> Approved
    </Badge>
  )
  if (status === "REJECTED") return (
    <Badge variant="destructive" className="gap-1 shrink-0">
      <XCircle className="h-3 w-3" /> Rejected
    </Badge>
  )
  if (status === "SUSPENDED") return (
    <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 gap-1 shrink-0">
      <AlertCircle className="h-3 w-3" /> Suspended
    </Badge>
  )
  return (
    <Badge variant="secondary" className="gap-1 shrink-0">
      <Clock className="h-3 w-3" /> Pending
    </Badge>
  )
}

function ScheduleBadge({ cls }: { cls: ScheduleClass }) {
  if (cls === "X") return <Badge className="bg-red-100 text-red-800 hover:bg-red-100">X</Badge>
  if (cls === "H1") return <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100">H1</Badge>
  return <Badge variant="outline">H</Badge>
}

// ─── GSTIN verification badge ─────────────────────────────────────────────────

function GstinVerificationBadge({ verificationStatus, notes }: {
  verificationStatus: GstinVerificationStatus
  notes: string | null
}) {
  const title = notes ?? verificationStatus
  if (verificationStatus === "VERIFIED") return (
    <span title={title} className="inline-flex items-center gap-1 text-xs font-medium text-green-700">
      <CheckCircle2 className="h-3.5 w-3.5" /> Verified
    </span>
  )
  if (verificationStatus === "MISMATCH") return (
    <span title={title} className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
      <AlertCircle className="h-3.5 w-3.5" /> Name mismatch
    </span>
  )
  if (verificationStatus === "INACTIVE") return (
    <span title={title} className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
      <XCircle className="h-3.5 w-3.5" /> Inactive
    </span>
  )
  if (verificationStatus === "NOT_FOUND") return (
    <span title={title} className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
      <XCircle className="h-3.5 w-3.5" /> Not found
    </span>
  )
  if (verificationStatus === "UNAVAILABLE") return (
    <span title={title} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
      <AlertCircle className="h-3.5 w-3.5" /> Unavailable
    </span>
  )
  // PENDING
  return (
    <span title={title} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
      <Clock className="h-3.5 w-3.5" /> Pending
    </span>
  )
}

// ─── Document link ────────────────────────────────────────────────────────────

function DocLink({ label, s3Key }: { label: string; s3Key: string | null }) {
  const [loading, setLoading] = useState(false)

  const open = async () => {
    if (!s3Key) return
    setLoading(true)
    try {
      const data = await apiGet<{ url: string }>(`/v1/inspector/documents/view?key=${encodeURIComponent(s3Key)}`)
      window.open(data.url, "_blank", "noopener,noreferrer")
    } catch {
      toast.error("Could not load document")
    } finally {
      setLoading(false)
    }
  }

  if (!s3Key) return (
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <XCircle className="h-3.5 w-3.5" /> {label} — not uploaded
    </div>
  )

  return (
    <button onClick={open} disabled={loading}
      className="flex items-center gap-1.5 text-xs text-blue-700 hover:underline disabled:opacity-50">
      {loading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
      {label}
      <ExternalLink className="h-3 w-3 opacity-60" />
    </button>
  )
}

// ─── Confirm dialog ───────────────────────────────────────────────────────────

function ConfirmDialog({
  title, description, confirmLabel, confirmVariant = "default", loading, onConfirm, onClose,
}: {
  title: string; description: string; confirmLabel: string
  confirmVariant?: "default" | "destructive"; loading: boolean
  onConfirm: () => void; onClose: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <div>
          <p className="font-semibold">{title}</p>
          <p className="text-sm text-muted-foreground mt-1">{description}</p>
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button variant={confirmVariant} onClick={onConfirm} disabled={loading}>
            {loading && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

// ─── Reject modal ─────────────────────────────────────────────────────────────

function RejectModal({ nodeId, tradeName, onClose }: { nodeId: string; tradeName: string; onClose: () => void }) {
  const [reason, setReason] = useState("")
  const [confirming, setConfirming] = useState(false)
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: async () => api.patch(`/v1/inspector/firms/${nodeId}/reject`, { reason }),
    onSuccess: () => {
      toast.success("Registration rejected")
      queryClient.invalidateQueries({ queryKey: ["inspector-firms"] })
      onClose()
    },
    onError: (err: Error) => { toast.error(err.message); setConfirming(false) },
  })

  if (confirming) return (
    <ConfirmDialog
      title={`Reject ${tradeName}?`}
      description={`Reason: "${reason}". This action cannot be undone.`}
      confirmLabel="Yes, reject" confirmVariant="destructive"
      loading={mutation.isPending}
      onConfirm={() => mutation.mutate()}
      onClose={() => setConfirming(false)}
    />
  )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-destructive" />
          <p className="font-semibold">Reject — {tradeName}</p>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Reason for rejection *</label>
          <textarea
            className="w-full min-h-[100px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder="Explain why the registration is being rejected."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={!reason.trim()} onClick={() => setConfirming(true)}>
            Continue
          </Button>
        </div>
      </div>
    </div>
  )
}

// ─── Firm detail drawer ───────────────────────────────────────────────────────

function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm">{value || "—"}</p>
    </div>
  )
}

function FirmEditModal({ firm, onClose }: { firm: FirmListItem; onClose: () => void }) {
  const queryClient = useQueryClient()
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
    pincode: firm.pincode,
    police_station: firm.police_station ?? "",
    contact_name: firm.contact_name,
    contact_phone: firm.contact_phone,
    contact_email: firm.contact_email,
  })

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }))

  const mutation = useMutation({
    mutationFn: async () => apiPut(`/v1/inspector/firms/${firm.node_id}`, {
      ...form,
      cin: form.cin || null,
      police_station: form.police_station || null,
      drug_license_doc: firm.drug_license_doc,
      gst_cert_doc: firm.gst_cert_doc,
      additional_licenses: firm.additional_licenses.map((license) => ({
        title: license.title,
        license_no: license.license_no,
        license_authority: license.license_authority,
        license_validity: license.license_validity,
        doc_s3_key: license.doc_s3_key,
      })),
      premise_photos: firm.premise_photos.map((photo) => ({
        s3_key: photo.s3_key,
        caption: photo.caption,
      })),
    }),
    onSuccess: () => {
      toast.success("Firm updated")
      queryClient.invalidateQueries({ queryKey: ["inspector-firms"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const inputCls = "w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-semibold">Edit firm</p>
            <p className="text-sm text-muted-foreground">Documents and premise photos are preserved in this direct edit.</p>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">Firm type</label>
            <select className={inputCls} value={form.node_type} onChange={(e) => set("node_type", e.target.value as NodeType)}>
              <option value="MANUFACTURER">Manufacturer</option>
              <option value="CF_AGENT">C&F Agent</option>
            </select>
          </div>
          {[
            ["trade_name", "Trade name"],
            ["legal_name", "Legal name"],
            ["license_no", "Drug license no."],
            ["license_authority", "Issuing authority"],
            ["cin", "CIN"],
            ["gstin", "GSTIN"],
            ["district", "District"],
            ["pincode", "Pincode"],
            ["police_station", "Police station"],
            ["contact_name", "Authorized person"],
            ["contact_phone", "Mobile"],
          ].map(([key, label]) => (
            <div key={key} className="space-y-1">
              <label className="text-xs font-medium">{label}</label>
              <input className={inputCls} value={String(form[key as keyof typeof form] ?? "")} onChange={(e) => set(key, e.target.value)} />
            </div>
          ))}
          <div className="space-y-1">
            <label className="text-xs font-medium">License expiry</label>
            <input className={inputCls} type="date" value={form.license_validity} onChange={(e) => set("license_validity", e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Login email</label>
            <input className={inputCls} value={form.contact_email} disabled />
          </div>
          <div className="sm:col-span-2 space-y-1">
            <label className="text-xs font-medium">Full address</label>
            <input className={inputCls} value={form.address} onChange={(e) => set("address", e.target.value)} />
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
          <Button onClick={() => mutation.mutate()} disabled={mutation.isPending}>
            {mutation.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            Save changes
          </Button>
        </div>
      </div>
    </div>
  )
}

function FirmDetailRow({ firm }: { firm: FirmListItem }) {
  const queryClient = useQueryClient()
  const [showReject, setShowReject] = useState(false)
  const [showApproveConfirm, setShowApproveConfirm] = useState(false)
  const [showEdit, setShowEdit] = useState(false)

  const approveMutation = useMutation({
    mutationFn: async () => api.patch(`/v1/inspector/firms/${firm.node_id}/approve`, {}),
    onSuccess: () => {
      toast.success(`${firm.trade_name} approved`)
      queryClient.invalidateQueries({ queryKey: ["inspector-firms"] })
      setShowApproveConfirm(false)
    },
    onError: (err: Error) => { toast.error(err.message); setShowApproveConfirm(false) },
  })

  const reverifyMutation = useMutation({
    mutationFn: async () => apiPost(`/v1/inspector/firms/${firm.node_id}/reverify-gstin`, {}),
    onSuccess: () => {
      toast.success("GSTIN re-verification complete")
      queryClient.invalidateQueries({ queryKey: ["inspector-firms"] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const isPending = firm.status === "PENDING"

  return (
    <td colSpan={9} className="px-4 pb-4 bg-slate-50">
      {showReject && <RejectModal nodeId={firm.node_id} tradeName={firm.trade_name} onClose={() => setShowReject(false)} />}
      {showEdit && <FirmEditModal firm={firm} onClose={() => setShowEdit(false)} />}
      {showApproveConfirm && (
        <ConfirmDialog
          title={`Approve ${firm.trade_name}?`}
          description="This will approve the registration and assign a UFID. The firm will be able to log transactions."
          confirmLabel="Yes, approve"
          loading={approveMutation.isPending}
          onConfirm={() => approveMutation.mutate()}
          onClose={() => setShowApproveConfirm(false)}
        />
      )}
      <div className="space-y-4 pt-3">
        {firm.rejection_reason && (
          <div className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            <span className="font-medium">Rejection reason: </span>{firm.rejection_reason}
          </div>
        )}

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">GSTIN verification</p>
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs">{firm.gstin}</span>
            <GstinVerificationBadge
              verificationStatus={firm.gstin_verification_status}
              notes={firm.gstin_verification_notes}
            />
          </div>
          {firm.gstin_verification_notes && (
            <p className="text-xs text-muted-foreground">{firm.gstin_verification_notes}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Documents</p>
          <div className="flex flex-wrap gap-4">
            <DocLink label="Drug License" s3Key={firm.drug_license_doc} />
            <DocLink label="GST Certificate" s3Key={firm.gst_cert_doc} />
            {firm.additional_licenses.map((license) => (
              <DocLink key={license.license_id} label={`${license.title}: ${license.license_no}`} s3Key={license.doc_s3_key} />
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Premise photos</p>
          {firm.premise_photos.length ? (
            <div className="flex flex-wrap gap-4">
              {firm.premise_photos.map((photo, idx) => (
                <DocLink key={photo.photo_id} label={photo.caption || `Premise photo ${idx + 1}`} s3Key={photo.s3_key} />
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No premise photos uploaded</p>
          )}
        </div>

        <Separator />

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
          <Field label="Legal name" value={firm.legal_name} />
          <Field label="License authority" value={firm.license_authority} />
          <Field label="License expiry" value={firm.license_validity
            ? new Date(firm.license_validity).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : null} />
          {firm.cin && <Field label="CIN" value={firm.cin} />}
          <Field label="Full address" value={firm.address} />
          <Field label="Pincode" value={firm.pincode} />
          {firm.police_station && <Field label="Police station" value={firm.police_station} />}
          <Field label="Contact" value={`${firm.contact_name} · ${firm.contact_phone}`} />
          <Field label="Email" value={firm.contact_email} />
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowEdit(true)}>
            <Pencil className="h-3 w-3 mr-1" /> Edit
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs"
            disabled={reverifyMutation.isPending}
            onClick={() => reverifyMutation.mutate()}>
            {reverifyMutation.isPending
              ? <RefreshCw className="h-3 w-3 mr-1 animate-spin" />
              : <RefreshCw className="h-3 w-3 mr-1" />}
            Re-verify GSTIN
          </Button>
          {isPending && (
            <>
            <Button size="sm" className="bg-green-700 hover:bg-green-800 text-white h-7 text-xs"
              onClick={() => setShowApproveConfirm(true)}>
              <CheckCircle2 className="h-3 w-3 mr-1" /> Approve
            </Button>
            <Button size="sm" variant="destructive" className="h-7 text-xs"
              onClick={() => setShowReject(true)}>
              <XCircle className="h-3 w-3 mr-1" /> Reject
            </Button>
            </>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          Applied {new Date(firm.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}
          {firm.approved_at && ` · Approved ${new Date(firm.approved_at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`}
        </p>
      </div>
    </td>
  )
}

// ─── Firms table ──────────────────────────────────────────────────────────────

type FirmTab = "ALL" | NodeStatus
const STATUS_FILTERS: { label: string; value: FirmTab }[] = [
  { label: "All", value: "ALL" },
  { label: "Pending", value: "PENDING" },
  { label: "Approved", value: "APPROVED" },
  { label: "Rejected", value: "REJECTED" },
  { label: "Suspended", value: "SUSPENDED" },
]
const PAGE_SIZE = 20

function FirmsTable() {
  const [statusFilter, setStatusFilter] = useState<FirmTab>("ALL")
  const [page, setPage] = useState(1)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [sortKey, setSortKey] = useState<keyof FirmListItem>("created_at")
  const [sortDir, setSortDir] = useState<SortDir>("desc")

  const changeStatusFilter = (status: FirmTab) => { setStatusFilter(status); setPage(1); setExpandedId(null) }
  const changeSort = (key: keyof FirmListItem) => {
    setPage(1)
    setExpandedId(null)
    if (sortKey === key) {
      setSortDir((dir) => (dir === "asc" ? "desc" : "asc"))
    } else {
      setSortKey(key)
      setSortDir("asc")
    }
  }

  const { data, isLoading } = useQuery<FirmListResponse>({
    queryKey: ["inspector-firms", statusFilter, page, sortKey, sortDir],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        page_size: String(PAGE_SIZE),
        sort_by: String(sortKey),
        sort_dir: sortDir,
      })
      if (statusFilter !== "ALL") params.set("status", statusFilter)
      return apiGet(`/v1/inspector/firms?${params}`)
    },
  })

  const firms = data?.items ?? []
  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 1
  const startItem = data && data.total > 0 ? (data.page - 1) * data.page_size + 1 : 0
  const endItem = data ? Math.min(data.page * data.page_size, data.total) : 0

  const thProps = { sortKey, sortDir, onSort: changeSort } as const

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium">Phase 1 firms</p>
          <p className="text-xs text-muted-foreground">Manufacturers and C&F agents</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Status</span>
          <Select value={statusFilter} onValueChange={(value) => changeStatusFilter(value as FirmTab)}>
            <SelectTrigger className="h-9 w-[150px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_FILTERS.map((status) => (
                <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-lg border bg-white overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : !firms.length ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
            <CheckCircle2 className="h-8 w-8 opacity-30" />
            <p className="text-sm">No {statusFilter === "ALL" ? "" : statusFilter.toLowerCase()} registrations</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <SortTh<FirmListItem> label="Trade Name" field="trade_name" {...thProps} />
                  <SortTh<FirmListItem> label="Type" field="node_type" {...thProps} />
                  <SortTh<FirmListItem> label="License No." field="license_no" {...thProps} />
                  <SortTh<FirmListItem> label="GSTIN" field="gstin" {...thProps} />
                  <SortTh<FirmListItem> label="District" field="district" {...thProps} />
                  <SortTh<FirmListItem> label="UFID" field="ufid" {...thProps} />
                  <SortTh<FirmListItem> label="Status" field="status" {...thProps} />
                  <SortTh<FirmListItem> label="Applied On" field="created_at" {...thProps} />
                  <th className="px-3 py-2.5 w-8" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {firms.map((firm) => (
                  <Fragment key={firm.node_id}>
                    <tr
                      className="hover:bg-slate-50 cursor-pointer"
                      onClick={() => setExpandedId(expandedId === firm.node_id ? null : firm.node_id)}
                    >
                      <td className="px-3 py-3 font-medium">{firm.trade_name}</td>
                      <td className="px-3 py-3 text-muted-foreground">
                        {firm.node_type === "MANUFACTURER" ? "Manufacturer" : "C&F Agent"}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs">{firm.license_no}</td>
                      <td className="px-3 py-3 font-mono text-xs">{firm.gstin}</td>
                      <td className="px-3 py-3">{firm.district}</td>
                      <td className="px-3 py-3 font-mono text-xs text-muted-foreground">{firm.ufid ?? "—"}</td>
                      <td className="px-3 py-3"><StatusBadge status={firm.status} /></td>
                      <td className="px-3 py-3 text-muted-foreground text-xs whitespace-nowrap">
                        {new Date(firm.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">
                        {expandedId === firm.node_id
                          ? <ChevronUp className="h-4 w-4" />
                          : <ChevronDown className="h-4 w-4" />}
                      </td>
                    </tr>
                    {expandedId === firm.node_id && (
                      <tr>
                        <FirmDetailRow firm={firm} />
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {data && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            {data.total > 0
              ? `Showing ${startItem}-${endItem} of ${data.total} firms`
              : "No firms"}
          </p>
          <div className="flex gap-1">
            <Button variant="outline" size="sm" disabled={page <= 1 || isLoading} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="h-4 w-4" /> Prev
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages || isLoading} onClick={() => setPage((p) => p + 1)}>
              Next <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Formulation modal ────────────────────────────────────────────────────────

const SCHEDULE_OPTIONS: ScheduleClass[] = ["H", "H1", "X"]

function FormulationModal({
  initial,
  onClose,
}: {
  initial?: Formulation
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const isEdit = !!initial
  const [form, setForm] = useState({
    drug_code: initial?.drug_code ?? "",
    generic_name: initial?.generic_name ?? "",
    brand_name: initial?.brand_name ?? "",
    formulation: initial?.formulation ?? "",
    strength: initial?.strength ?? "",
    pack_size: initial?.pack_size ?? "",
    schedule_class: initial?.schedule_class ?? ("H" as ScheduleClass),
    controlled_flag: initial?.controlled_flag ?? true,
  })

  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }))

  const mutation = useMutation({
    mutationFn: async () => {
      const body = {
        ...form,
        brand_name: form.brand_name || null,
        pack_size: form.pack_size || null,
      }
      if (isEdit) {
        const { drug_code, ...rest } = body
        void drug_code
        return apiPut(`/v1/inspector/formulations/${initial!.drug_code}`, rest)
      }
      return apiPost("/v1/inspector/formulations", body)
    },
    onSuccess: () => {
      toast.success(isEdit ? "Formulation updated" : "Formulation added")
      queryClient.invalidateQueries({ queryKey: ["formulations"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const inputCls = "w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-6 space-y-4">
        <p className="font-semibold">{isEdit ? "Edit formulation" : "Add formulation"}</p>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">Drug code *</label>
            <input className={inputCls} placeholder="MOL-022" value={form.drug_code}
              onChange={(e) => set("drug_code", e.target.value)} disabled={isEdit} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Schedule *</label>
            <select className={inputCls} value={form.schedule_class}
              onChange={(e) => set("schedule_class", e.target.value)}>
              {SCHEDULE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="col-span-2 space-y-1">
            <label className="text-xs font-medium">Generic name *</label>
            <input className={inputCls} placeholder="e.g. Pregabalin" value={form.generic_name}
              onChange={(e) => set("generic_name", e.target.value)} />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="text-xs font-medium">Brand name</label>
            <input className={inputCls} placeholder="Optional" value={form.brand_name}
              onChange={(e) => set("brand_name", e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Formulation *</label>
            <input className={inputCls} placeholder="Tablet / Injection" value={form.formulation}
              onChange={(e) => set("formulation", e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Strength *</label>
            <input className={inputCls} placeholder="300 mg" value={form.strength}
              onChange={(e) => set("strength", e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Pack size</label>
            <input className={inputCls} placeholder="10s" value={form.pack_size}
              onChange={(e) => set("pack_size", e.target.value)} />
          </div>
          <div className="flex items-center gap-2 pt-4">
            <input type="checkbox" id="controlled" checked={form.controlled_flag}
              onChange={(e) => set("controlled_flag", e.target.checked)}
              className="h-4 w-4 rounded border-input" />
            <label htmlFor="controlled" className="text-sm">Controlled substance</label>
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
          <Button onClick={() => mutation.mutate()} disabled={mutation.isPending ||
            !form.drug_code || !form.generic_name || !form.formulation || !form.strength}>
            {mutation.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {isEdit ? "Save changes" : "Add formulation"}
          </Button>
        </div>
      </div>
    </div>
  )
}

// ─── Formulations table ───────────────────────────────────────────────────────

function FormulationsTable() {
  const queryClient = useQueryClient()
  const [editTarget, setEditTarget] = useState<Formulation | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Formulation | null>(null)
  const [showAdd, setShowAdd] = useState(false)

  const { data, isLoading } = useQuery<FormulationListResponse>({
    queryKey: ["formulations"],
    queryFn: () => apiGet("/v1/inspector/formulations"),
  })

  const { sorted, toggle, sortKey, sortDir } = useSortable<Formulation>(data?.items ?? [])

  const deleteMutation = useMutation({
    mutationFn: async (drug_code: string) => {
      await api.delete(`/v1/inspector/formulations/${drug_code}`)
    },
    onSuccess: () => {
      toast.success("Formulation deleted")
      queryClient.invalidateQueries({ queryKey: ["formulations"] })
      setDeleteTarget(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const thProps = { sortKey, sortDir, onSort: toggle } as const

  return (
    <div className="space-y-4">
      {(editTarget || showAdd) && (
        <FormulationModal
          initial={editTarget ?? undefined}
          onClose={() => { setEditTarget(null); setShowAdd(false) }}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={`Delete ${deleteTarget.generic_name}?`}
          description="This will remove the formulation from the product master. Existing batch records are unaffected."
          confirmLabel="Delete" confirmVariant="destructive"
          loading={deleteMutation.isPending}
          onConfirm={() => deleteMutation.mutate(deleteTarget.drug_code)}
          onClose={() => setDeleteTarget(null)}
        />
      )}

      <div className="flex justify-end">
        <Button size="sm" onClick={() => setShowAdd(true)}>
          <Plus className="h-4 w-4 mr-1.5" /> Add formulation
        </Button>
      </div>

      <div className="rounded-lg border bg-white overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <SortTh<Formulation> label="Code" field="drug_code" {...thProps} />
                  <SortTh<Formulation> label="Generic Name" field="generic_name" {...thProps} />
                  <SortTh<Formulation> label="Formulation" field="formulation" {...thProps} />
                  <SortTh<Formulation> label="Strength" field="strength" {...thProps} />
                  <SortTh<Formulation> label="Pack Size" field="pack_size" {...thProps} />
                  <SortTh<Formulation> label="Schedule" field="schedule_class" {...thProps} />
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Controlled</th>
                  <th className="px-3 py-2.5 w-20" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {sorted.map((f) => (
                  <tr key={f.drug_code} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{f.drug_code}</td>
                    <td className="px-3 py-2.5 font-medium">{f.generic_name}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{f.formulation}</td>
                    <td className="px-3 py-2.5">{f.strength}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{f.pack_size ?? "—"}</td>
                    <td className="px-3 py-2.5"><ScheduleBadge cls={f.schedule_class} /></td>
                    <td className="px-3 py-2.5">
                      {f.controlled_flag
                        ? <CheckCircle2 className="h-4 w-4 text-green-600" />
                        : <XCircle className="h-4 w-4 text-muted-foreground" />}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex gap-1 justify-end">
                        <button
                          onClick={() => setEditTarget(f)}
                          className="p-1.5 rounded hover:bg-slate-100 text-muted-foreground hover:text-foreground"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(f)}
                          className="p-1.5 rounded hover:bg-red-50 text-muted-foreground hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground">{data?.total ?? 0} formulations in product master</p>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

// ─── Destruction review table ─────────────────────────────────────────────────

function DestructionStatusBadge({ status }: { status: DestructionStatus }) {
  if (status === "COMPLETED") return (
    <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1 shrink-0">
      <CheckCircle2 className="h-3 w-3" /> Completed
    </Badge>
  )
  if (status === "APPROVED") return (
    <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 gap-1 shrink-0">
      <CheckCircle2 className="h-3 w-3" /> Phase 1 approved
    </Badge>
  )
  if (status === "REJECTED" || status === "CANCELLED") return (
    <Badge variant="destructive" className="gap-1 shrink-0">
      <XCircle className="h-3 w-3" /> {status === "REJECTED" ? "Rejected" : "Cancelled"}
    </Badge>
  )
  if (status === "DOC_PENDING") return (
    <Badge variant="outline" className="border-amber-300 text-amber-800 bg-amber-50 gap-1 shrink-0">
      <Clock className="h-3 w-3" /> Cert under review
    </Badge>
  )
  if (status === "DOC_REJECTED") return (
    <Badge variant="outline" className="border-red-300 text-red-700 bg-red-50 gap-1 shrink-0">
      <XCircle className="h-3 w-3" /> Cert rejected
    </Badge>
  )
  // PENDING
  return (
    <Badge variant="secondary" className="gap-1 shrink-0">
      <Clock className="h-3 w-3" /> Pending
    </Badge>
  )
}

// phase indicates which review phase this modal is for
type ReviewPhase = "phase1" | "phase2"

function ReviewDestructionModal({
  request,
  action,
  phase,
  onClose,
}: {
  request: DestructionRequest
  action: "approve" | "reject"
  phase: ReviewPhase
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [notes, setNotes] = useState("")

  // Phase 1: PATCH /approve or /reject
  // Phase 2: PATCH /approve-phase2 or /reject-phase2
  const endpoint =
    phase === "phase1"
      ? `/v1/inspector/destruction-requests/${request.destruction_id}/${action}`
      : `/v1/inspector/destruction-requests/${request.destruction_id}/${action}-phase2`

  const phaseLabel = phase === "phase1" ? "Phase 1" : "Phase 2"
  const actionLabel = action === "approve"
    ? (phase === "phase1" ? "Approve intent" : "Approve certificate")
    : (phase === "phase1" ? "Reject intent" : "Reject certificate")

  const successMsg =
    action === "approve"
      ? phase === "phase1" ? "Intent approved — manufacturer can now upload certificate" : "Certificate approved — stock written off"
      : phase === "phase1" ? "Destruction request rejected" : "Certificate rejected — manufacturer must re-upload"

  const mutation = useMutation({
    mutationFn: () => api.patch(endpoint, { notes: notes || null }),
    onSuccess: () => {
      toast.success(successMsg)
      queryClient.invalidateQueries({ queryKey: ["inspector-destruction"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div>
          <p className="font-semibold">{phaseLabel} — {actionLabel}</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {request.drug_generic_name} · Batch {request.batch_no} ·{" "}
            {fmtPacks(request.qty_to_destroy, request.pack_size)}
          </p>
          <p className="text-xs text-muted-foreground mt-1 italic">&quot;{request.reason}&quot;</p>
          {/* Show uploaded cert link for phase 2 */}
          {phase === "phase2" && request.doc_s3_key && (
            <DocLink label="Destruction certificate" s3Key={request.doc_s3_key} />
          )}
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Notes (optional)</label>
          <textarea
            className="w-full min-h-[80px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder="Add any review notes..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
          <Button
            variant={action === "reject" ? "destructive" : "default"}
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending}
          >
            {mutation.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {actionLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

function DestructionTable() {
  const [statusFilter, setStatusFilter] = useState<DestructionStatus | "ALL">("PENDING")
  const [modal, setModal] = useState<{
    request: DestructionRequest
    action: "approve" | "reject"
    phase: ReviewPhase
  } | null>(null)

  const { data, isLoading } = useQuery<DestructionRequest[]>({
    queryKey: ["inspector-destruction", statusFilter],
    queryFn: () => {
      const params = statusFilter !== "ALL" ? `?status=${statusFilter}` : ""
      return apiGet(`/v1/inspector/destruction-requests${params}`)
    },
  })

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })

  return (
    <div className="space-y-4">
      {modal && (
        <ReviewDestructionModal
          request={modal.request}
          action={modal.action}
          phase={modal.phase}
          onClose={() => setModal(null)}
        />
      )}

      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium">Destruction requests</p>
          <p className="text-xs text-muted-foreground">
            Phase 1: approve/reject intent · Phase 2: review destruction certificate
          </p>
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as DestructionStatus | "ALL")}>
          <SelectTrigger className="h-9 w-[160px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All</SelectItem>
            <SelectItem value="PENDING">Pending (P1)</SelectItem>
            <SelectItem value="APPROVED">Approved (P1)</SelectItem>
            <SelectItem value="DOC_PENDING">Cert review (P2)</SelectItem>
            <SelectItem value="COMPLETED">Completed</SelectItem>
            <SelectItem value="REJECTED">Rejected</SelectItem>
            <SelectItem value="CANCELLED">Cancelled</SelectItem>
            <SelectItem value="DOC_REJECTED">Cert rejected</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border bg-white overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : !(data ?? []).length ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
            <CheckCircle2 className="h-8 w-8 opacity-30" />
            <p className="text-sm">No {statusFilter !== "ALL" ? statusFilter.toLowerCase().replace("_", " ") : ""} destruction requests</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">Drug / Batch</th>
                  <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground">Qty</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">Reason</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">Status / Notes</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">Requested</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {(data ?? []).map((r) => (
                  <tr key={r.destruction_id} className="hover:bg-slate-50 align-top">
                    <td className="px-3 py-3">
                      <div className="font-medium">{r.drug_generic_name ?? "—"}</div>
                      <div className="text-xs text-muted-foreground font-mono">{r.batch_no ?? r.drug_code}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-medium">
                      {packsOf(r.qty_to_destroy, r.pack_size)} packs
                      <div className="text-xs font-normal text-muted-foreground">
                        {r.qty_to_destroy} units
                      </div>
                    </td>
                    <td className="px-3 py-3 text-xs max-w-[180px] truncate" title={r.reason}>{r.reason}</td>
                    <td className="px-3 py-3 min-w-[180px]">
                      <DestructionStatusBadge status={r.status} />
                      {r.phase1_review_notes && (
                        <p className="text-xs text-muted-foreground mt-0.5">P1: {r.phase1_review_notes}</p>
                      )}
                      {r.phase2_review_notes && (
                        <p className="text-xs text-muted-foreground mt-0.5">P2: {r.phase2_review_notes}</p>
                      )}
                      {/* Link to cert if submitted */}
                      {r.doc_s3_key && r.status !== "DOC_PENDING" && (
                        <div className="mt-1">
                          <DocLink label="View cert" s3Key={r.doc_s3_key} />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {fmtDate(r.requested_at)}
                    </td>
                    <td className="px-3 py-3">
                      {/* Phase 1: PENDING → approve / reject intent */}
                      {r.status === "PENDING" && (
                        <div className="flex gap-1.5">
                          <Button size="sm" className="bg-green-700 hover:bg-green-800 text-white h-7 text-xs"
                            onClick={() => setModal({ request: r, action: "approve", phase: "phase1" })}>
                            <CheckCircle2 className="h-3 w-3 mr-1" /> Approve
                          </Button>
                          <Button size="sm" variant="destructive" className="h-7 text-xs"
                            onClick={() => setModal({ request: r, action: "reject", phase: "phase1" })}>
                            <XCircle className="h-3 w-3 mr-1" /> Reject
                          </Button>
                        </div>
                      )}
                      {/* Phase 2: DOC_PENDING → approve / reject cert */}
                      {r.status === "DOC_PENDING" && (
                        <div className="flex flex-col gap-1.5">
                          {r.doc_s3_key && (
                            <DocLink label="View certificate" s3Key={r.doc_s3_key} />
                          )}
                          <div className="flex gap-1.5">
                            <Button size="sm" className="bg-green-700 hover:bg-green-800 text-white h-7 text-xs"
                              onClick={() => setModal({ request: r, action: "approve", phase: "phase2" })}>
                              <CheckCircle2 className="h-3 w-3 mr-1" /> Approve cert
                            </Button>
                            <Button size="sm" variant="destructive" className="h-7 text-xs"
                              onClick={() => setModal({ request: r, action: "reject", phase: "phase2" })}>
                              <XCircle className="h-3 w-3 mr-1" /> Reject cert
                            </Button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

type PageTab = "firms" | "formulations" | "destruction"

export default function InspectorPage() {
  const router = useRouter()
  const { signOut } = useAuthStore()
  const [pageTab, setPageTab] = useState<PageTab>("firms")

  const handleSignOut = () => { signOut(); router.replace("/sign-in") }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-slate-900 flex items-center justify-center">
              <Shield className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-semibold text-sm">DCTS</span>
            <Separator orientation="vertical" className="h-4" />
            <span className="text-sm text-muted-foreground">Inspector Dashboard</span>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/inspector/register">
              <Button size="sm"><Plus className="h-4 w-4 mr-1.5" />Register firm</Button>
            </Link>
            <Button variant="ghost" size="sm" onClick={handleSignOut} className="text-muted-foreground">
              <LogOut className="h-4 w-4 mr-1.5" />Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-xl font-bold">Inspector Dashboard</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Manage firm registrations and notified molecules</p>
        </div>

        {/* Page-level tabs */}
        <div className="flex gap-1 border-b">
          {([
            { value: "firms", label: "Firm Registrations" },
            { value: "formulations", label: "Formulations" },
            { value: "destruction", label: "Destruction" },
          ] as { value: PageTab; label: string }[]).map((t) => (
            <button key={t.value} onClick={() => setPageTab(t.value)}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                pageTab === t.value
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}>
              {t.label}
            </button>
          ))}
        </div>

        {pageTab === "firms" && <FirmsTable />}
        {pageTab === "formulations" && <FormulationsTable />}
        {pageTab === "destruction" && <DestructionTable />}
      </main>
    </div>
  )
}
