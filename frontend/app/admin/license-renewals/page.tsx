"use client"

import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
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

function fmtDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" })
}

function diffDays(oldIso: string, newIso: string): number {
  return Math.round((new Date(newIso).getTime() - new Date(oldIso).getTime()) / 86_400_000)
}

function DocButton({
  renewalId, which, label,
}: { renewalId: string; which: "new" | "old"; label: string }) {
  const t = useTranslations("adminRenewals")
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
      toast.error(t("loadDocumentError"))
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
  const t = useTranslations("adminRenewals")
  const tCommon = useTranslations("common")
  const locale = useLocale()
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
          ? t("approvedMessage")
          : t("rejectedMessage"),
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
            {action === "approve" ? t("approveTitle") : t("rejectTitle")}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {renewal.trade_name} · {renewal.ufid ?? "—"}
          </p>
        </div>
        <div className="rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-xs space-y-1">
          <p>
            <span className="text-muted-foreground">{t("expiry")}</span>{" "}
            {fmtDate(renewal.old_license_validity, locale)} -{" "}
            <span className="font-medium">{fmtDate(renewal.new_license_validity, locale)}</span>{" "}
            <span className="text-muted-foreground">({diffDays(renewal.old_license_validity, renewal.new_license_validity) === 0 ? t("noChange") : diffDays(renewal.old_license_validity, renewal.new_license_validity) > 0 ? t("daysAdded", { count: diffDays(renewal.old_license_validity, renewal.new_license_validity) }) : t("daysChanged", { count: diffDays(renewal.old_license_validity, renewal.new_license_validity) })})</span>
          </p>
          <p>
            <span className="text-muted-foreground">{t("licenceNumber")}</span>{" "}
            {renewal.old_license_no} →{" "}
            <span className="font-medium">{renewal.new_license_no}</span>
          </p>
          <p>
            <span className="text-muted-foreground">{t("authority")}</span>{" "}
            {renewal.old_license_authority} →{" "}
            <span className="font-medium">{renewal.new_license_authority}</span>
          </p>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">{t("notes")} {action === "reject" && `(${t("recommended")})`}</label>
          <textarea
            className="w-full min-h-[80px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder={action === "approve" ? t("optionalNotes") : t("rejectionReason")}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>{tCommon("cancel")}</Button>
          <Button
            variant={action === "reject" ? "destructive" : "default"}
            onClick={() => mut.mutate()}
            disabled={mut.isPending}
          >
            {mut.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {action === "approve" ? t("approveApply") : t("rejected")}
          </Button>
        </div>
      </div>
    </div>
  )
}

export default function AdminLicenseRenewalsPage() {
  const t = useTranslations("adminRenewals")
  const tStatus = useTranslations("status")
  const locale = useLocale()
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
            {t("title")}
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("description")}
          </p>
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as LicenseRenewalStatus | "ALL")}>
          <SelectTrigger className="h-9 w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">{t("all")}</SelectItem>
            <SelectItem value="PENDING">{t("pendingReview")}</SelectItem>
            <SelectItem value="APPROVED">{t("approved")}</SelectItem>
            <SelectItem value="REJECTED">{t("rejected")}</SelectItem>
            <SelectItem value="CANCELLED">{t("cancelled")}</SelectItem>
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
              {t("empty", { status: statusFilter === "ALL" ? "" : tStatus(statusFilter.toLowerCase()) })}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("firm")}</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("licence")}</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("expiryChange")}</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("documents")}</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("status")}</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("submitted")}</th>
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
                        <span className="text-muted-foreground">{fmtDate(r.old_license_validity, locale)}</span>
                        {" → "}
                        <span className="font-medium">{fmtDate(r.new_license_validity, locale)}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {diffDays(r.old_license_validity, r.new_license_validity) === 0 ? t("noChange") : diffDays(r.old_license_validity, r.new_license_validity) > 0 ? t("daysAdded", { count: diffDays(r.old_license_validity, r.new_license_validity) }) : t("daysChanged", { count: diffDays(r.old_license_validity, r.new_license_validity) })}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col gap-1">
                        <DocButton renewalId={r.renewal_id} which="new" label={t("newDocument")} />
                        {r.old_doc_s3_key && (
                          <DocButton renewalId={r.renewal_id} which="old" label={t("oldDocument")} />
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Badge className={`gap-1 ${STATUS_STYLE[r.status]}`}>
                        {STATUS_ICON[r.status]}
                        {r.status === "CANCELLED" ? t("cancelled") : tStatus(r.status.toLowerCase())}
                      </Badge>
                      {r.review_notes && (
                        <p className="text-[11px] text-muted-foreground mt-1 italic max-w-[180px] truncate" title={r.review_notes}>
                          “{r.review_notes}”
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[11px] text-muted-foreground whitespace-nowrap">
                      {fmtDate(r.submitted_at, locale)}
                    </td>
                    <td className="px-3 py-3">
                      {r.status === "PENDING" && (
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            className="bg-green-700 hover:bg-green-800 text-white h-7 text-xs"
                            onClick={() => setModal({ renewal: r, action: "approve" })}
                          >
                            {t("approved")}
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-7 text-xs"
                            onClick={() => setModal({ renewal: r, action: "reject" })}
                          >
                            {t("rejected")}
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
