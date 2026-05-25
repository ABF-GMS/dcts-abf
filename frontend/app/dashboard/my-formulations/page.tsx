"use client"

import { useRef, useState } from "react"
import axios from "axios"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FlaskConical, Plus, Upload, X, Trash2, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import type {
  DOSAGE_FORMS as DosageList,
  Formulation as Molecule,
  FormulationListResponse,
  MfrFormulation,
  MfrFormulationCreateRequest,
  MfrFormulationListResponse,
  MfrFormulationReuploadRequest,
  MfrFormulationStatus,
  STRENGTH_UNITS as StrengthList,
  DosageForm,
  StrengthUnit,
} from "@/types"
import { DOSAGE_FORMS, STRENGTH_UNITS } from "@/types"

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

async function uploadFormulationDoc(file: File): Promise<string> {
  const res = await apiPost<{ upload_url: string; s3_key: string }>(
    "/v1/firms/documents/upload-url",
    { doc_type: "mfr_formulation_doc", filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, { headers: { "Content-Type": file.type } })
  return res.s3_key
}

export default function MyFormulationsPage() {
  const qc = useQueryClient()
  const [showCreate, setShowCreate] = useState(false)
  const [reuploading, setReuploading] = useState<MfrFormulation | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ["mfr-formulations", "mine"],
    queryFn: () => apiGet<MfrFormulationListResponse>("/v1/firms/me/mfr-formulations"),
  })

  const moleculesQ = useQuery({
    queryKey: ["mfr-formulations", "molecules"],
    queryFn: () => apiGet<FormulationListResponse>("/v1/firms/me/formulations"),
  })

  const withdraw = useMutation({
    mutationFn: (id: string) => apiDelete(`/v1/firms/me/mfr-formulations/${id}`),
    onSuccess: () => {
      toast.success("Withdrawn")
      qc.invalidateQueries({ queryKey: ["mfr-formulations", "mine"] })
    },
    onError: (e) => toast.error(extractError(e)),
  })

  return (
    <div className="px-6 py-6 max-w-6xl mx-auto">
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center">
            <FlaskConical className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-gray-900">My Formulations</h1>
            <p className="text-sm text-gray-500">
              Register dosage form + strength combinations for each molecule, with
              proof of formulation approval. Only ACTIVE formulations can be used
              to register batches.
            </p>
          </div>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4 mr-1" /> New formulation
        </Button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3">Molecule</th>
              <th className="px-4 py-3">Dosage</th>
              <th className="px-4 py-3">Strength</th>
              <th className="px-4 py-3">Doc expiry</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Reviewed</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={7}>Loading…</td></tr>
            )}
            {data?.items.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={7}>
                No formulations yet — submit one to register batches.
              </td></tr>
            )}
            {data?.items.map((row) => (
              <tr key={row.formulation_id} className="hover:bg-gray-50">
                <td className="px-4 py-3">
                  <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                  <div className="text-xs text-gray-500">
                    {row.drug_code} {row.schedule_class && `· Sched ${row.schedule_class}`}
                  </div>
                </td>
                <td className="px-4 py-3 text-gray-600">{row.dosage_form}</td>
                <td className="px-4 py-3 text-gray-600">
                  {row.strength_value} {row.strength_unit}
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {new Date(row.doc_expires_at).toLocaleDateString("en-IN")}
                </td>
                <td className="px-4 py-3">
                  <Badge className={STATUS_COLOR[row.status]}>{row.status}</Badge>
                </td>
                <td className="px-4 py-3 text-xs text-gray-500">
                  {row.reviewed_at
                    ? new Date(row.reviewed_at).toLocaleDateString("en-IN")
                    : "—"}
                  {row.review_notes && (
                    <div className="text-amber-700 mt-0.5">"{row.review_notes}"</div>
                  )}
                </td>
                <td className="px-4 py-3 text-right space-x-1">
                  {(row.status === "REJECTED" || row.status === "EXPIRED") && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setReuploading(row)}
                      title="Re-upload document"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {row.status === "PENDING" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 hover:text-red-700 hover:bg-red-50"
                      onClick={() => {
                        if (confirm("Withdraw this pending submission?")) {
                          withdraw.mutate(row.formulation_id)
                        }
                      }}
                      title="Withdraw"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <CreateModal
          molecules={moleculesQ.data?.items ?? []}
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false)
            qc.invalidateQueries({ queryKey: ["mfr-formulations", "mine"] })
          }}
        />
      )}

      {reuploading && (
        <ReuploadModal
          row={reuploading}
          onClose={() => setReuploading(null)}
          onDone={() => {
            setReuploading(null)
            qc.invalidateQueries({ queryKey: ["mfr-formulations", "mine"] })
          }}
        />
      )}
    </div>
  )
}

function CreateModal({
  molecules,
  onClose,
  onCreated,
}: {
  molecules: Molecule[]
  onClose: () => void
  onCreated: () => void
}) {
  const [drugCode, setDrugCode] = useState(molecules[0]?.drug_code ?? "")
  const [dosage, setDosage] = useState<DosageForm>("TABLET")
  const [strengthValue, setStrengthValue] = useState("")
  const [strengthUnit, setStrengthUnit] = useState<StrengthUnit>("MG")
  const [docExpires, setDocExpires] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error("Pick a document to upload first.")
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadFormulationDoc(file)
      const body: MfrFormulationCreateRequest = {
        drug_code: drugCode,
        dosage_form: dosage,
        strength_value: strengthValue,
        strength_unit: strengthUnit,
        doc_s3_key: s3Key,
        doc_expires_at: docExpires,
      }
      await apiPost("/v1/firms/me/mfr-formulations", body)
      toast.success("Formulation submitted for review")
      onCreated()
    } catch (err) {
      toast.error(extractError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white rounded-lg w-full max-w-lg max-h-[90vh] overflow-y-auto"
      >
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-semibold">New formulation</h2>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>Molecule</Label>
            <select
              className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
              value={drugCode}
              onChange={(e) => setDrugCode(e.target.value)}
              required
            >
              {molecules.map((m) => (
                <option key={m.drug_code} value={m.drug_code}>
                  {m.generic_name} ({m.drug_code}) · Sched. {m.schedule_class}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Dosage form</Label>
              <select
                className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
                value={dosage}
                onChange={(e) => setDosage(e.target.value as DosageForm)}
              >
                {DOSAGE_FORMS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <Label>Strength value</Label>
              <Input
                type="number" step="0.0001" min="0.0001"
                value={strengthValue}
                onChange={(e) => setStrengthValue(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Strength unit</Label>
              <select
                className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
                value={strengthUnit}
                onChange={(e) => setStrengthUnit(e.target.value as StrengthUnit)}
              >
                {STRENGTH_UNITS.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>
            <div>
              <Label>Document expiry</Label>
              <Input
                type="date"
                value={docExpires}
                onChange={(e) => setDocExpires(e.target.value)}
                required
              />
            </div>
          </div>
          <div>
            <Label>Proof document (PDF or image)</Label>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf,image/*"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button type="button" variant="outline"
                onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1" />
                {file ? "Change file" : "Choose file"}
              </Button>
              {file && <span className="text-xs text-gray-600 truncate">{file.name}</span>}
            </div>
          </div>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Uploading…" : "Submit for review"}
          </Button>
        </div>
      </form>
    </div>
  )
}

function ReuploadModal({
  row, onClose, onDone,
}: { row: MfrFormulation; onClose: () => void; onDone: () => void }) {
  const [docExpires, setDocExpires] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error("Pick a fresh document.")
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadFormulationDoc(file)
      const body: MfrFormulationReuploadRequest = {
        doc_s3_key: s3Key,
        doc_expires_at: docExpires,
      }
      await apiPatch(`/v1/firms/me/mfr-formulations/${row.formulation_id}/reupload`, body)
      toast.success("Re-submitted for review")
      onDone()
    } catch (err) {
      toast.error(extractError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">Re-upload document</h2>
          <p className="text-xs text-gray-500 mt-1">
            {row.generic_name} · {row.strength_value} {row.strength_unit} {row.dosage_form}
          </p>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>New document expiry</Label>
            <Input
              type="date"
              value={docExpires}
              onChange={(e) => setDocExpires(e.target.value)}
              required
            />
          </div>
          <div>
            <Label>Fresh document</Label>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf,image/*"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1" />
                {file ? "Change file" : "Choose file"}
              </Button>
              {file && <span className="text-xs text-gray-600 truncate">{file.name}</span>}
            </div>
          </div>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Uploading…" : "Resubmit"}
          </Button>
        </div>
      </form>
    </div>
  )
}
