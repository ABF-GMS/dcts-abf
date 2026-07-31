"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, FileCheck2, FileText, X } from "lucide-react"
import { toast } from "sonner"
import { apiGet, apiPatch } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { ComplianceReviewTabs } from "@/components/PortalSectionTabs"
import type {
  DrugAuthorization,
  DrugAuthorizationListResponse,
  MfrFormulationStatus,
} from "@/types"

type ApiError = { response?: { data?: { detail?: { message?: string } } }; message?: string }
function extractError(e: unknown): string {
  const err = e as ApiError
  return err.response?.data?.detail?.message ?? err.message ?? "Request failed"
}

const STATUS_COLOR: Record<MfrFormulationStatus, string> = {
  PENDING:   "bg-amber-100 text-amber-800",
  ACTIVE:    "bg-emerald-100 text-emerald-800",
  EXPIRED:   "bg-orange-100 text-orange-800",
  SUSPENDED: "bg-slate-200 text-slate-800",
  REJECTED:  "bg-red-100 text-red-700",
}

const FILTERS: MfrFormulationStatus[] = ["PENDING", "ACTIVE", "EXPIRED", "SUSPENDED", "REJECTED"]
type ReviewRow = DrugAuthorization & { coveredDrugs?: DrugAuthorization[] }

export default function DrugAuthorizationsReviewPage() {
  const t = useTranslations("adminReview")
  const tCommon = useTranslations("common")
  const tStatus = useTranslations("status")
  const tRoles = useTranslations("roles")
  const locale = useLocale()
  const qc = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<MfrFormulationStatus>("PENDING")
  const [reviewing, setReviewing] = useState<ReviewRow | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ["drug-auth", "review", statusFilter],
    queryFn: () =>
      apiGet<DrugAuthorizationListResponse>(
        `/v1/inspector/drug-authorizations?status=${statusFilter}`,
      ),
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ["drug-auth", "review"] })

  const act = async (
    row: ReviewRow,
    action: "approve" | "reject" | "suspend" | "reinstate",
    notes: string,
  ) => {
    try {
      const target = row.license_group_id && row.node_type === "CF_AGENT"
        ? `/v1/inspector/drug-authorizations/groups/${row.license_group_id}/${action}`
        : `/v1/inspector/drug-authorizations/${row.authorization_id}/${action}`
      await apiPatch(
        target,
        { notes: notes || null },
      )
      toast.success(t("actionSuccess"))
      refresh()
      setReviewing(null)
    } catch (err) {
      toast.error(extractError(err))
    }
  }

  const viewDoc = async (key: string) => {
    try {
      const res = await apiGet<{ url: string }>(
        `/v1/inspector/documents/view?key=${encodeURIComponent(key)}`,
      )
      window.open(res.url, "_blank", "noopener")
    } catch (err) {
      toast.error(extractError(err))
    }
  }
  const reviewRows: ReviewRow[] = []
  const cfGroups = new Map<string, ReviewRow>()
  for (const row of data?.items ?? []) {
    if (row.node_type === "CF_AGENT" && row.license_group_id) {
      const existing = cfGroups.get(row.license_group_id)
      if (existing) existing.coveredDrugs?.push(row)
      else {
        const grouped = { ...row, coveredDrugs: [row] }
        cfGroups.set(row.license_group_id, grouped)
        reviewRows.push(grouped)
      }
    } else reviewRows.push(row)
  }

  return (
    <div className="px-4 sm:px-6 py-6 max-w-6xl mx-auto">
      <div className="mb-6">
        <ComplianceReviewTabs />
      </div>
      <div className="flex items-center gap-3 mb-6">
        <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center">
          <FileCheck2 className="h-5 w-5 text-white" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-gray-900">{t("drugTitle")}</h1>
          <p className="text-sm text-gray-500">
            {t("drugDescription")}
          </p>
        </div>
      </div>

      <div className="flex gap-1 mb-4">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setStatusFilter(f)}
            className={`px-3 py-1.5 text-sm rounded-md border ${
              statusFilter === f
                ? "bg-violet-50 border-violet-300 text-violet-700"
                : "border-gray-200 text-gray-600 hover:bg-gray-50"
            }`}
          >
            {tStatus(f.toLowerCase())}
          </button>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3">{t("firm")}</th>
              <th className="px-4 py-3">{t("drug")}</th>
              <th className="px-4 py-3">{t("documentExpiry")}</th>
              <th className="px-4 py-3">{t("submitted")}</th>
              <th className="px-4 py-3 text-right">{t("actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={5}>{tCommon("loading")}</td></tr>
            )}
            {reviewRows.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={5}>
                {t("noAuthorizations")}
              </td></tr>
            )}
            {reviewRows.map((row) => (
              <tr key={row.authorization_id} className="hover:bg-gray-50">
                <td className="px-4 py-3">
                  <div className="text-gray-900">{row.trade_name ?? row.node_id}</div>
                  <div className="text-xs text-gray-500">{row.node_type ? tRoles(row.node_type) : "-"}</div>
                </td>
                <td className="px-4 py-3">
                  {row.coveredDrugs ? (
                    <div className="space-y-1">
                      {row.coveredDrugs.map((drug) => (
                        <div key={drug.authorization_id} className="text-gray-900">
                          {drug.generic_name ?? drug.drug_code}
                          <span className="ml-1 text-xs text-gray-500">({drug.drug_code})</span>
                        </div>
                      ))}
                      <div className="text-xs text-gray-500">{row.license_no}</div>
                    </div>
                  ) : (
                    <>
                      <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                      <div className="text-xs text-gray-500">
                        {row.drug_code}{row.schedule_class && ` - ${t("schedule", { value: row.schedule_class })}`}
                      </div>
                    </>
                  )}
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {new Date(row.doc_expires_at).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN")}
                </td>
                <td className="px-4 py-3 text-xs text-gray-500">
                  {new Date(row.created_at).toLocaleString(locale === "pa" ? "pa-IN" : "en-IN")}
                  <div className="mt-1">
                    <Badge className={STATUS_COLOR[row.status]}>{tStatus(row.status.toLowerCase())}</Badge>
                  </div>
                </td>
                <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                  {row.status === "PENDING" && (
                    <>
                      <Button
                        size="icon"
                        variant="outline"
                        className="h-8 w-8 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                        onClick={() => act(row, "approve", "")}
                        title={t("approve")}
                        aria-label={t("approve")}
                      >
                        <Check className="h-4 w-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="outline"
                        className="h-8 w-8 border-red-200 text-red-700 hover:bg-red-50"
                        onClick={() => act(row, "reject", "")}
                        title={t("reject")}
                        aria-label={t("reject")}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" className="gap-1"
                    onClick={() => viewDoc(row.doc_s3_key)} title={t("openAuthorizationDocument")}>
                    <FileText className="h-3.5 w-3.5" /> {t("viewDocument")}
                  </Button>
                  <Button size="sm" onClick={() => setReviewing(row)}>{t("review")}</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {reviewing && (
        <ReviewModal
          row={reviewing}
          onClose={() => setReviewing(null)}
          onAction={(action, notes) => act(reviewing, action, notes)}
        />
      )}
    </div>
  )
}

function ReviewModal({
  row, onClose, onAction,
}: {
  row: DrugAuthorization
  onClose: () => void
  onAction: (action: "approve" | "reject" | "suspend" | "reinstate", notes: string) => void
}) {
  const t = useTranslations("adminReview")
  const tCommon = useTranslations("common")
  const tStatus = useTranslations("status")
  const [notes, setNotes] = useState("")

  const actions: Array<{
    key: "approve" | "reject" | "suspend" | "reinstate"
    label: string
    variant?: "default" | "outline" | "destructive"
  }> = []
  if (row.status === "PENDING") {
    actions.push({ key: "approve", label: t("approve") })
    actions.push({ key: "reject", label: t("reject"), variant: "destructive" })
  }
  if (row.status === "ACTIVE") {
    actions.push({ key: "suspend", label: t("suspend"), variant: "destructive" })
  }
  if (row.status === "SUSPENDED") {
    actions.push({ key: "reinstate", label: t("reinstate") })
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">{t("reviewDrug")}</h2>
          <p className="text-xs text-gray-500 mt-1">
            {row.trade_name} · {row.generic_name ?? row.drug_code}
          </p>
        </div>
        <div className="px-6 py-4">
          <label className="text-sm font-medium">{t("notesOptional")}</label>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t("notesPlaceholder")}
            rows={3}
          />
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tCommon("cancel")}</Button>
          {actions.map(({ key, label, variant }) => (
            <Button key={key} variant={variant ?? "default"} onClick={() => onAction(key, notes)}>
              {label}
            </Button>
          ))}
          {actions.length === 0 && (
            <span className="text-xs text-gray-500 self-center">
              {t("noActions", { status: tStatus(row.status.toLowerCase()) })}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
