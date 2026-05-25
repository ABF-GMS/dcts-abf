"use client"

import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { FlaskConical, FileText } from "lucide-react"
import { toast } from "sonner"
import { apiGet, apiPatch } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import type {
  MfrFormulation,
  MfrFormulationListResponse,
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

export default function InspectorMfrFormulationsPage() {
  const qc = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<MfrFormulationStatus>("PENDING")
  const [reviewing, setReviewing] = useState<MfrFormulation | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ["mfr-formulations", "review", statusFilter],
    queryFn: () =>
      apiGet<MfrFormulationListResponse>(
        `/v1/inspector/formulations/manufacturer?status=${statusFilter}`,
      ),
  })

  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["mfr-formulations", "review"] })

  const act = async (
    row: MfrFormulation,
    action: "approve" | "reject" | "suspend" | "reinstate",
    notes: string,
  ) => {
    try {
      await apiPatch(
        `/v1/inspector/formulations/manufacturer/${row.formulation_id}/${action}`,
        { notes: notes || null },
      )
      toast.success(`Formulation ${action}d`)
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
      <div className="flex items-center gap-3 mb-6">
        <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center">
          <FlaskConical className="h-5 w-5 text-white" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-gray-900">MFR Formulations</h1>
          <p className="text-sm text-gray-500">
            Per-manufacturer formulation submissions for the molecules in your district.
            Approve to allow batch registration.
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
              <th className="px-4 py-3">Manufacturer</th>
              <th className="px-4 py-3">Molecule</th>
              <th className="px-4 py-3">Dosage</th>
              <th className="px-4 py-3">Strength</th>
              <th className="px-4 py-3">Doc expiry</th>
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
                No formulations in this status.
              </td></tr>
            )}
            {data?.items.map((row) => (
              <tr key={row.formulation_id} className="hover:bg-gray-50">
                <td className="px-4 py-3">
                  <div className="text-gray-900">{row.trade_name ?? row.mfr_node_id}</div>
                </td>
                <td className="px-4 py-3">
                  <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                  <div className="text-xs text-gray-500">
                    {row.drug_code}{row.schedule_class && ` · Sched ${row.schedule_class}`}
                  </div>
                </td>
                <td className="px-4 py-3 text-gray-600">{row.dosage_form}</td>
                <td className="px-4 py-3 text-gray-600">
                  {row.strength_value} {row.strength_unit}
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {new Date(row.doc_expires_at).toLocaleDateString("en-IN")}
                </td>
                <td className="px-4 py-3 text-xs text-gray-500">
                  {new Date(row.created_at).toLocaleString("en-IN")}
                  <div className="mt-1">
                    <Badge className={STATUS_COLOR[row.status]}>{row.status}</Badge>
                  </div>
                </td>
                <td className="px-4 py-3 text-right space-x-1">
                  <Button
                    size="sm" variant="ghost"
                    onClick={() => viewDoc(row.doc_s3_key)}
                    title="View document"
                  >
                    <FileText className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" onClick={() => setReviewing(row)}>
                    Review
                  </Button>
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
  row: MfrFormulation
  onClose: () => void
  onAction: (action: "approve" | "reject" | "suspend" | "reinstate", notes: string) => void
}) {
  const [notes, setNotes] = useState("")

  const actions: Array<{ key: "approve" | "reject" | "suspend" | "reinstate"; label: string; variant?: "default" | "outline" | "destructive" }> = []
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
          <h2 className="text-lg font-semibold">Review formulation</h2>
          <p className="text-xs text-gray-500 mt-1">
            {row.trade_name} · {row.generic_name} {row.strength_value} {row.strength_unit} {row.dosage_form}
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
