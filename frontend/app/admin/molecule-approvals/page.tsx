"use client"

import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { FileText, FlaskConical, ChevronDown, ChevronRight } from "lucide-react"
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
      toast.success(`Approval ${action}d`)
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
          <h1 className="text-xl font-semibold text-gray-900">Molecule Approvals</h1>
          <p className="text-sm text-gray-500">
            Per-MFR molecule approvals in your district. Approve to allow batch
            creation + dispatch of all SKU variants under the molecule.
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
            {f}
          </button>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3 w-6"></th>
              <th className="px-4 py-3">Manufacturer</th>
              <th className="px-4 py-3">Molecule</th>
              <th className="px-4 py-3">Doc expiry</th>
              <th className="px-4 py-3">SKUs</th>
              <th className="px-4 py-3">Submitted</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={7}>Loading…</td></tr>
            )}
            {data?.items.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={7}>
                No approvals in this status.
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
                        className="text-gray-400 hover:text-gray-700">
                        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-gray-900">{row.trade_name ?? row.mfr_node_id}</td>
                    <td className="px-4 py-3">
                      <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                      <div className="text-xs text-gray-500">
                        {row.drug_code}{row.schedule_class && ` · Sched ${row.schedule_class}`}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {row.doc_expires_at
                        ? new Date(row.doc_expires_at).toLocaleDateString("en-IN")
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-gray-600">{row.skus.length}</td>
                    <td className="px-4 py-3 text-xs text-gray-500">
                      {new Date(row.created_at).toLocaleString("en-IN")}
                      <div className="mt-1">
                        <Badge className={STATUS_COLOR[row.status]}>{row.status}</Badge>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        onClick={() => viewDoc(row.doc_s3_key)}
                        title="Open the drug document filed for this formulation"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        View document
                      </Button>
                      <Button size="sm" onClick={() => setReviewing(row)}>Review</Button>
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
                                Drug document for this formulation
                              </div>
                              <div className="text-sm font-medium text-gray-900 mt-0.5 truncate">
                                {row.generic_name ?? row.drug_code}
                                {row.schedule_class && (
                                  <span className="ml-2 text-xs font-normal text-gray-500">
                                    Schedule {row.schedule_class}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-gray-500">
                                {row.doc_expires_at
                                  ? `Expires ${new Date(row.doc_expires_at).toLocaleDateString("en-IN")}`
                                  : "No expiry set"}
                              </div>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1 shrink-0"
                              onClick={() => viewDoc(row.doc_s3_key)}
                            >
                              <FileText className="h-3.5 w-3.5" />
                              Open document
                            </Button>
                          </div>
                          <div className="pt-2 border-t border-gray-100">
                            <div className="text-xs uppercase text-gray-500 tracking-wide mb-1">
                              SKUs covered by this document
                            </div>
                            {row.skus.length === 0 ? (
                              <p className="text-xs text-gray-500">No SKUs declared yet.</p>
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
  const [notes, setNotes] = useState("")

  const actions: Array<{
    key: "approve" | "reject" | "suspend" | "reinstate"
    label: string
    variant?: "default" | "outline" | "destructive"
  }> = []
  if (row.status === "PENDING") {
    actions.push({ key: "approve", label: "Approve" })
    actions.push({ key: "reject", label: "Reject", variant: "destructive" })
  }
  if (row.status === "ACTIVE") {
    actions.push({ key: "suspend", label: "Suspend", variant: "destructive" })
  }
  if (row.status === "SUSPENDED") {
    actions.push({ key: "reinstate", label: "Reinstate" })
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">Review molecule approval</h2>
          <p className="text-xs text-gray-500 mt-1">
            {row.trade_name} · {row.generic_name} · {row.drug_code}
          </p>
        </div>
        <div className="px-6 py-4">
          <label className="text-sm font-medium">Notes (optional)</label>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Reason / observations…"
            rows={3}
          />
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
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
              No actions available for {row.status}.
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
