"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  Shield, LogOut, Plus, CheckCircle2, XCircle, Clock,
  RefreshCw, AlertCircle, FileText, ChevronDown, ChevronUp,
  ExternalLink, ChevronLeft, ChevronRight,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { useAuthStore } from "@/store/auth"
import { api, apiGet } from "@/lib/api"
import type { FirmListItem, FirmListResponse, NodeStatus } from "@/types"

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
  return (
    <Badge variant="secondary" className="gap-1 shrink-0">
      <Clock className="h-3 w-3" /> Pending
    </Badge>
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

  if (!s3Key) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <XCircle className="h-3.5 w-3.5" /> {label} — not uploaded
      </div>
    )
  }

  return (
    <button
      onClick={open}
      disabled={loading}
      className="flex items-center gap-1.5 text-xs text-blue-700 hover:underline disabled:opacity-50"
    >
      {loading
        ? <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        : <FileText className="h-3.5 w-3.5" />}
      {label}
      <ExternalLink className="h-3 w-3 opacity-60" />
    </button>
  )
}

// ─── Confirm dialog ───────────────────────────────────────────────────────────

function ConfirmDialog({
  title,
  description,
  confirmLabel,
  confirmVariant = "default",
  loading,
  onConfirm,
  onClose,
}: {
  title: string
  description: string
  confirmLabel: string
  confirmVariant?: "default" | "destructive"
  loading: boolean
  onConfirm: () => void
  onClose: () => void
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

  if (confirming) {
    return (
      <ConfirmDialog
        title={`Reject ${tradeName}?`}
        description={`Reason: "${reason}". This action cannot be undone.`}
        confirmLabel="Yes, reject"
        confirmVariant="destructive"
        loading={mutation.isPending}
        onConfirm={() => mutation.mutate()}
        onClose={() => setConfirming(false)}
      />
    )
  }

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
            placeholder="Explain why the registration is being rejected. This will be shown to the firm."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">This reason will be visible to the firm on their dashboard.</p>
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={!reason.trim()}
            onClick={() => setConfirming(true)}
          >
            Continue
          </Button>
        </div>
      </div>
    </div>
  )
}

// ─── Field ────────────────────────────────────────────────────────────────────

function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm">{value || "—"}</p>
    </div>
  )
}

// ─── Firm row ─────────────────────────────────────────────────────────────────

function FirmRow({ firm }: { firm: FirmListItem }) {
  const queryClient = useQueryClient()
  const [expanded, setExpanded] = useState(false)
  const [showReject, setShowReject] = useState(false)
  const [showApproveConfirm, setShowApproveConfirm] = useState(false)

  const approveMutation = useMutation({
    mutationFn: async () => api.patch(`/v1/inspector/firms/${firm.node_id}/approve`, {}),
    onSuccess: () => {
      toast.success(`${firm.trade_name} approved`)
      queryClient.invalidateQueries({ queryKey: ["inspector-firms"] })
      setShowApproveConfirm(false)
    },
    onError: (err: Error) => { toast.error(err.message); setShowApproveConfirm(false) },
  })

  const isPending = firm.status === "PENDING"

  return (
    <>
      {showReject && (
        <RejectModal nodeId={firm.node_id} tradeName={firm.trade_name} onClose={() => setShowReject(false)} />
      )}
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

      <div className="p-4 space-y-3">
        {/* Header row */}
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-medium text-sm">{firm.trade_name}</p>
              <StatusBadge status={firm.status} />
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {firm.node_type === "MANUFACTURER" ? "Manufacturer" : "C&F Agent"} · {firm.license_no} · {firm.district}
            </p>
            {firm.ufid && <p className="text-xs font-mono text-muted-foreground">UFID: {firm.ufid}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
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
            <button onClick={() => setExpanded((v) => !v)}
              className="text-muted-foreground hover:text-foreground p-1">
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Rejection reason */}
        {firm.rejection_reason && (
          <div className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            <span className="font-medium">Rejection reason: </span>{firm.rejection_reason}
          </div>
        )}

        {/* Expanded details */}
        {expanded && (
          <div className="space-y-4 pt-1">
            <Separator />

            {/* Documents */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Documents</p>
              <div className="flex gap-4">
                <DocLink label="Drug License" s3Key={firm.drug_license_doc} />
                <DocLink label="GST Certificate" s3Key={firm.gst_cert_doc} />
              </div>
            </div>

            <Separator />

            {/* Firm details */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Firm details</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
                <Field label="Trade name" value={firm.trade_name} />
                <Field label="Legal name" value={firm.legal_name} />
                <Field label="License no." value={firm.license_no} />
                <Field label="License authority" value={firm.license_authority} />
                <Field label="License expiry" value={firm.license_validity
                  ? new Date(firm.license_validity).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
                  : null} />
                <Field label="GSTIN" value={firm.gstin} />
                {firm.xln_id && <Field label="XLN ID" value={firm.xln_id} />}
              </div>
            </div>

            <Separator />

            {/* Address */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Address</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
                <Field label="Full address" value={firm.address} />
                <Field label="District" value={firm.district} />
                <Field label="State" value={firm.state} />
                <Field label="Pincode" value={firm.pincode} />
                {firm.police_station && <Field label="Police station" value={firm.police_station} />}
              </div>
            </div>

            <Separator />

            {/* Contact */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Contact</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
                <Field label="Name" value={firm.contact_name} />
                <Field label="Phone" value={firm.contact_phone} />
                <Field label="Email" value={firm.contact_email} />
              </div>
            </div>

            <div className="text-xs text-muted-foreground">
              Applied on {new Date(firm.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}
              {firm.approved_at && ` · Approved on ${new Date(firm.approved_at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

// ─── Tabs ─────────────────────────────────────────────────────────────────────

type Tab = "ALL" | NodeStatus

const TABS: { label: string; value: Tab }[] = [
  { label: "All", value: "ALL" },
  { label: "Pending", value: "PENDING" },
  { label: "Approved", value: "APPROVED" },
  { label: "Rejected", value: "REJECTED" },
]

// ─── Page ─────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 20

export default function InspectorPage() {
  const router = useRouter()
  const { signOut } = useAuthStore()
  const [tab, setTab] = useState<Tab>("PENDING")
  const [page, setPage] = useState(1)

  const changeTab = (t: Tab) => { setTab(t); setPage(1) }

  const { data, isLoading } = useQuery<FirmListResponse>({
    queryKey: ["inspector-firms", tab, page],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) })
      if (tab !== "ALL") params.set("status", tab)
      return apiGet(`/v1/inspector/firms?${params}`)
    },
  })

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 1

  const handleSignOut = () => { signOut(); router.replace("/sign-in") }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between">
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

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-xl font-bold">Firm registrations</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Review applications and act on them</p>
        </div>

        <div className="flex gap-1 border-b">
          {TABS.map((t) => (
            <button key={t.value} onClick={() => changeTab(t.value)}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                tab === t.value
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}>
              {t.label}
            </button>
          ))}
        </div>

        <Card>
          {isLoading ? (
            <div className="flex items-center justify-center py-16">
              <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : !data?.items.length ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
              <CheckCircle2 className="h-8 w-8 opacity-30" />
              <p className="text-sm">No {tab === "ALL" ? "" : tab.toLowerCase()} registrations</p>
            </div>
          ) : (
            <div className="divide-y">
              {data.items.map((firm) => <FirmRow key={firm.node_id} firm={firm} />)}
            </div>
          )}
        </Card>

        {data && totalPages > 1 && (
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              Page {page} of {totalPages} · {data.total} total
            </p>
            <div className="flex items-center gap-1">
              <Button
                variant="outline" size="sm"
                disabled={page <= 1 || isLoading}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </Button>
              <Button
                variant="outline" size="sm"
                disabled={page >= totalPages || isLoading}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
