"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  Plus, CheckCircle2, XCircle, Clock,
  RefreshCw, AlertCircle, FileText,
  ExternalLink,
  ChevronDown, ChevronUp, ChevronsUpDown,
  Pencil, Trash2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api, apiGet, apiPost, apiPut } from "@/lib/api"
import { fmtPacks, packsOf } from "@/lib/inventory"
import type {
  DestructionRequest, DestructionStatus,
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

function ScheduleBadge({ cls }: { cls: ScheduleClass }) {
  if (cls === "X") return <Badge className="bg-red-100 text-red-800 hover:bg-red-100">X</Badge>
  if (cls === "H1") return <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100">H1</Badge>
  return <Badge variant="outline">H</Badge>
}

// ─── GSTIN verification badge ─────────────────────────────────────────────────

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
    low_stock_threshold: initial?.low_stock_threshold?.toString() ?? "",
    high_stock_threshold: initial?.high_stock_threshold?.toString() ?? "",
  })

  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }))

  const thresholdError = (() => {
    const lo = form.low_stock_threshold ? Number(form.low_stock_threshold) : null
    const hi = form.high_stock_threshold ? Number(form.high_stock_threshold) : null
    if (lo !== null && (!Number.isFinite(lo) || lo < 0)) return "Low must be ≥ 0"
    if (hi !== null && (!Number.isFinite(hi) || hi < 0)) return "High must be ≥ 0"
    if (lo !== null && hi !== null && lo >= hi) return "Low must be less than High"
    return null
  })()

  const mutation = useMutation({
    mutationFn: async () => {
      const lo = form.low_stock_threshold ? Number(form.low_stock_threshold) : null
      const hi = form.high_stock_threshold ? Number(form.high_stock_threshold) : null
      const body = {
        ...form,
        brand_name: form.brand_name || null,
        pack_size: form.pack_size || null,
        low_stock_threshold: lo,
        high_stock_threshold: hi,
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
          <div className="col-span-2 pt-2 border-t border-slate-100">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">
              Stock alert thresholds (state-wide, units)
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Low</label>
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  placeholder="e.g. 2000"
                  value={form.low_stock_threshold}
                  onChange={(e) => set("low_stock_threshold", e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">High</label>
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  placeholder="e.g. 15000"
                  value={form.high_stock_threshold}
                  onChange={(e) => set("high_stock_threshold", e.target.value)}
                />
              </div>
            </div>
            {thresholdError && (
              <p className="text-xs text-red-600 mt-1">{thresholdError}</p>
            )}
            <p className="text-[11px] text-muted-foreground mt-1">
              Leave blank to disable alerts for this molecule.
            </p>
          </div>
          <div className="flex items-center gap-2 pt-2">
            <input type="checkbox" id="controlled" checked={form.controlled_flag}
              onChange={(e) => set("controlled_flag", e.target.checked)}
              className="h-4 w-4 rounded border-input" />
            <label htmlFor="controlled" className="text-sm">Controlled substance</label>
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
          <Button onClick={() => mutation.mutate()} disabled={mutation.isPending ||
            !form.drug_code || !form.generic_name || !form.formulation || !form.strength ||
            !!thresholdError}>
            {mutation.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {isEdit ? "Save changes" : "Add formulation"}
          </Button>
        </div>
      </div>
    </div>
  )
}

// ─── Formulations table ───────────────────────────────────────────────────────

export function FormulationsTable() {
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
                  <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">Low</th>
                  <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">High</th>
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
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {f.low_stock_threshold?.toLocaleString("en-IN") ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {f.high_stock_threshold?.toLocaleString("en-IN") ?? "—"}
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

export function DestructionTable() {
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

