"use client"

import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  CheckCircle2, XCircle, Clock, RefreshCw, ExternalLink, FileBadge,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ComplianceReviewTabs } from "@/components/PortalSectionTabs"
import { api, apiGet } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import type {
  LicenseRenewalListResponse, LicenseRenewalRequest, LicenseRenewalStatus,
} from "@/types"

// Role-aware base path. INSPECTOR uses /v1/inspector/* which auto-scopes to
// their district; ADMIN uses /v1/admin/* (state-wide).
function useRenewalsBase(): string {
  const role = useAuthStore((s) => s.profile?.node_type)
  return role === "INSPECTOR" ? "/v1/inspector/license-renewals" : "/v1/admin/license-renewals"
}

const STATUS_STYLE: Record<LicenseRenewalStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800 hover:bg-amber-100",
  APPROVED: "bg-green-100 text-green-700 hover:bg-green-100",
  REJECTED: "bg-red-100 text-red-700 hover:bg-red-100",
  CANCELLED: "bg-gray-100 text-gray-600 hover:bg-gray-100",
}

const STATUS_ICON: Record<LicenseRenewalStatus, React.ReactNode> = {
  PENDING: <Clock className="h-3 w-3" />,
  APPROVED: <CheckCircle2 className="h-3 w-3" />,
  REJECTED: <XCircle className="h-3 w-3" />,
  CANCELLED: <XCircle className="h-3 w-3" />,
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
}

function diffStr(oldIso: string, newIso: string): string {
  const days = Math.round((new Date(newIso).getTime() - new Date(oldIso).getTime()) / 86_400_000)
  if (days === 0) return "no change"
  if (days > 0) return `+${days} days`
  return `${days} days`
}

function DocButton({
  renewalId, which, label,
}: { renewalId: string; which: "new" | "old"; label: string }) {
  const base = useRenewalsBase()
  const [loading, setLoading] = useState(false)
  const open = async () => {
    setLoading(true)
    try {
      const data = await apiGet<{ url: string }>(
        `${base}/${renewalId}/doc-url?which=${which}`,
      )
      window.open(data.url, "_blank", "noopener,noreferrer")
    } catch {
      toast.error("Could not load document")
    } finally {
      setLoading(false)
    }
  }
  return (
    <button
      type="button"
      onClick={open}
      disabled={loading}
      className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline disabled:opacity-50"
    >
      {loading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <ExternalLink className="h-3 w-3" />}
      {label}
    </button>
  )
}

function ReviewModal({
  renewal, action, onClose,
}: {
  renewal: LicenseRenewalRequest
  action: "approve" | "reject"
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [notes, setNotes] = useState("")
  const base = useRenewalsBase()

  const mut = useMutation({
    mutationFn: () =>
      api.patch(`${base}/${renewal.renewal_id}/${action}`, {
        notes: notes || null,
      }),
    onSuccess: () => {
      toast.success(
        action === "approve"
          ? "Renewal approved — firm profile updated, doc re-verification queued."
          : "Renewal rejected.",
      )
      queryClient.invalidateQueries({ queryKey: ["admin-renewals"] })
      queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div>
          <p className="font-semibold">
            {action === "approve" ? "Approve renewal" : "Reject renewal"}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {renewal.trade_name} · {renewal.ufid ?? "—"}
          </p>
        </div>
        <div className="rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-xs space-y-1">
          <p>
            <span className="text-muted-foreground">Expiry:</span>{" "}
            {fmtDate(renewal.old_license_validity)} →{" "}
            <span className="font-medium">{fmtDate(renewal.new_license_validity)}</span>{" "}
            <span className="text-muted-foreground">({diffStr(renewal.old_license_validity, renewal.new_license_validity)})</span>
          </p>
          <p>
            <span className="text-muted-foreground">License no:</span>{" "}
            {renewal.old_license_no} →{" "}
            <span className="font-medium">{renewal.new_license_no}</span>
          </p>
          <p>
            <span className="text-muted-foreground">Authority:</span>{" "}
            {renewal.old_license_authority} →{" "}
            <span className="font-medium">{renewal.new_license_authority}</span>
          </p>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Notes {action === "reject" && "(recommended)"}</label>
          <textarea
            className="w-full min-h-[80px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder={action === "approve" ? "Optional review notes" : "Reason for rejection so the firm can correct and resubmit"}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>Cancel</Button>
          <Button
            variant={action === "reject" ? "destructive" : "default"}
            onClick={() => mut.mutate()}
            disabled={mut.isPending}
          >
            {mut.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {action === "approve" ? "Approve & apply" : "Reject"}
          </Button>
        </div>
      </div>
    </div>
  )
}

export default function AdminLicenseRenewalsPage() {
  const [statusFilter, setStatusFilter] = useState<LicenseRenewalStatus | "ALL">("PENDING")
  const [modal, setModal] = useState<{ renewal: LicenseRenewalRequest; action: "approve" | "reject" } | null>(null)
  const base = useRenewalsBase()

  const { data, isLoading } = useQuery<LicenseRenewalListResponse>({
    queryKey: ["admin-renewals", base, statusFilter],
    queryFn: () => {
      const qs = statusFilter !== "ALL" ? `?status=${statusFilter}` : ""
      return apiGet(`${base}${qs}`)
    },
  })

  const rows = useMemo(() => data?.items ?? [], [data])

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
      <ComplianceReviewTabs />
      {modal && (
        <ReviewModal
          renewal={modal.renewal}
          action={modal.action}
          onClose={() => setModal(null)}
        />
      )}

      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <FileBadge className="h-5 w-5 text-slate-600" />
            License Renewals
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Approve to apply the renewal to the firm and re-verify the document.
          </p>
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as LicenseRenewalStatus | "ALL")}>
          <SelectTrigger className="h-9 w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All</SelectItem>
            <SelectItem value="PENDING">Pending review</SelectItem>
            <SelectItem value="APPROVED">Approved</SelectItem>
            <SelectItem value="REJECTED">Rejected</SelectItem>
            <SelectItem value="CANCELLED">Cancelled</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border bg-white overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
            <CheckCircle2 className="h-8 w-8 opacity-30" />
            <p className="text-sm">
              No {statusFilter === "ALL" ? "" : statusFilter.toLowerCase()} renewals
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Firm</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">License</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Expiry change</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Docs</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Status</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Submitted</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.renewal_id} className="hover:bg-slate-50 align-top">
                    <td className="px-3 py-3">
                      <div className="font-medium">{r.trade_name ?? "—"}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">{r.ufid ?? "—"}</div>
                    </td>
                    <td className="px-3 py-3 text-xs">
                      <div>
                        <span className="text-muted-foreground">{r.old_license_no}</span>
                        {" → "}
                        <span className="font-medium">{r.new_license_no}</span>
                      </div>
                      <div className="text-muted-foreground truncate max-w-[260px]" title={r.new_license_authority}>
                        {r.new_license_authority}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-xs">
                      <div>
                        <span className="text-muted-foreground">{fmtDate(r.old_license_validity)}</span>
                        {" → "}
                        <span className="font-medium">{fmtDate(r.new_license_validity)}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {diffStr(r.old_license_validity, r.new_license_validity)}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col gap-1">
                        <DocButton renewalId={r.renewal_id} which="new" label="New doc" />
                        {r.old_doc_s3_key && (
                          <DocButton renewalId={r.renewal_id} which="old" label="Old doc" />
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Badge className={`gap-1 ${STATUS_STYLE[r.status]}`}>
                        {STATUS_ICON[r.status]}
                        {r.status}
                      </Badge>
                      {r.review_notes && (
                        <p className="text-[11px] text-muted-foreground mt-1 italic max-w-[180px] truncate" title={r.review_notes}>
                          “{r.review_notes}”
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[11px] text-muted-foreground whitespace-nowrap">
                      {fmtDate(r.submitted_at)}
                    </td>
                    <td className="px-3 py-3">
                      {r.status === "PENDING" && (
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            className="bg-green-700 hover:bg-green-800 text-white h-7 text-xs"
                            onClick={() => setModal({ renewal: r, action: "approve" })}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-7 text-xs"
                            onClick={() => setModal({ renewal: r, action: "reject" })}
                          >
                            Reject
                          </Button>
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
