"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, FileText, FlaskConical, ChevronDown, ChevronRight, X } from "lucide-react"
import { toast } from "sonner"
import { apiGet, apiPatch } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { ComplianceReviewTabs } from "@/components/PortalSectionTabs"
import type {
  MfrFormulationStatus,
  MoleculeApproval,
  MoleculeApprovalListResponse,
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

export default function InspectorMoleculeApprovalsPage() {
  const t = useTranslations("adminReview")
  const tCommon = useTranslations("common")
  const tStatus = useTranslations("status")
  const locale = useLocale()
  const qc = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<MfrFormulationStatus>("PENDING")
  const [reviewing, setReviewing] = useState<MoleculeApproval | null>(null)
  const [skuOpen, setSkuOpen] = useState<Record<string, boolean>>({})

  const { data, isLoading } = useQuery({
    queryKey: ["mol-approvals", "review", statusFilter],
    queryFn: () =>
      apiGet<MoleculeApprovalListResponse>(
        `/v1/inspector/molecule-approvals?status=${statusFilter}`,
      ),
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ["mol-approvals", "review"] })

  const act = async (
    row: MoleculeApproval,
    action: "approve" | "reject" | "suspend" | "reinstate",
    notes: string,
  ) => {
    try {
      await apiPatch(
        `/v1/inspector/molecule-approvals/${row.approval_id}/${action}`,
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

  return (
    <div className="px-6 py-6 max-w-6xl mx-auto">
      <div className="mb-6">
        <ComplianceReviewTabs />
      </div>
      <div className="flex items-center gap-3 mb-6">
        <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center">
          <FlaskConical className="h-5 w-5 text-white" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-gray-900">{t("moleculeTitle")}</h1>
          <p className="text-sm text-gray-500">
            {t("moleculeDescription")}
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
              <th className="px-4 py-3 w-6"></th>
              <th className="px-4 py-3">{t("manufacturer")}</th>
              <th className="px-4 py-3">{t("molecule")}</th>
              <th className="px-4 py-3">{t("documentExpiry")}</th>
              <th className="px-4 py-3">{t("skus")}</th>
              <th className="px-4 py-3">{t("submitted")}</th>
              <th className="px-4 py-3 text-right">{t("actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={7}>{tCommon("loading")}</td></tr>
            )}
            {data?.items.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={7}>
                {t("noApprovals")}
              </td></tr>
            )}
            {data?.items.map((row) => {
              const open = skuOpen[row.approval_id] ?? false
              return (
                <>
                  <tr key={row.approval_id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <button type="button"
                        onClick={() => setSkuOpen({ ...skuOpen, [row.approval_id]: !open })}
                        className="text-gray-400 hover:text-gray-700"
                        aria-label={open ? t("collapse") : t("expand")}>
                        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-gray-900">{row.trade_name ?? row.mfr_node_id}</td>
                    <td className="px-4 py-3">
                      <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                      <div className="text-xs text-gray-500">
                        {row.drug_code}{row.schedule_class && ` - ${t("schedule", { value: row.schedule_class })}`}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {row.doc_expires_at
                        ? new Date(row.doc_expires_at).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN")
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-gray-600">{row.skus.length}</td>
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
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        onClick={() => viewDoc(row.doc_s3_key)}
                        title={t("openDrugDocument")}
                      >
                        <FileText className="h-3.5 w-3.5" />
                        {t("viewDocument")}
                      </Button>
                      <Button size="sm" onClick={() => setReviewing(row)}>{t("review")}</Button>
                    </td>
                  </tr>
                  {open && (
                    <tr key={`${row.approval_id}-skus`} className="bg-gray-50/50">
                      <td></td>
                      <td colSpan={6} className="px-4 py-4">
                        <div className="rounded-md border border-gray-200 bg-white p-3 space-y-2">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-xs uppercase text-gray-500 tracking-wide">
                                {t("drugDocument")}
                              </div>
                              <div className="text-sm font-medium text-gray-900 mt-0.5 truncate">
                                {row.generic_name ?? row.drug_code}
                                {row.schedule_class && (
                                  <span className="ml-2 text-xs font-normal text-gray-500">
                                    {t("schedule", { value: row.schedule_class })}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-gray-500">
                                {row.doc_expires_at
                                  ? t("expires", { date: new Date(row.doc_expires_at).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN") })
                                  : t("noExpiry")}
                              </div>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1 shrink-0"
                              onClick={() => viewDoc(row.doc_s3_key)}
                            >
                              <FileText className="h-3.5 w-3.5" />
                              {t("openDocument")}
                            </Button>
                          </div>
                          <div className="pt-2 border-t border-gray-100">
                            <div className="text-xs uppercase text-gray-500 tracking-wide mb-1">
                              {t("coveredSkus")}
                            </div>
                            {row.skus.length === 0 ? (
                              <p className="text-xs text-gray-500">{t("noSkus")}</p>
                            ) : (
                              <ul className="text-xs text-gray-700 space-y-0.5">
                                {row.skus.map((s) => (
                                  <li key={s.sku_id}>
                                    {s.dosage_form} · {s.strength_value} {s.strength_unit}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              )
            })}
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
  row: MoleculeApproval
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
          <h2 className="text-lg font-semibold">{t("reviewMolecule")}</h2>
          <p className="text-xs text-gray-500 mt-1">
            {row.trade_name} · {row.generic_name} · {row.drug_code}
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
            <Button
              key={key}
              variant={variant ?? "default"}
              onClick={() => onAction(key, notes)}
            >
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
