"use client"

import { useRef, useState, Fragment } from "react"
import axios from "axios"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import { toast } from "sonner"
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import type {
  DosageForm,
  Formulation as Molecule,
  FormulationListResponse,
  MfrFormulationStatus,
  MoleculeApproval,
  MoleculeApprovalCreateRequest,
  MoleculeApprovalListResponse,
  MoleculeApprovalReuploadRequest,
  SkuCreateRequest,
  SkuItem,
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

async function uploadApprovalDoc(file: File): Promise<string> {
  const res = await apiPost<{ upload_url: string; s3_key: string }>(
    "/v1/firms/documents/upload-url",
    { doc_type: "mfr_formulation_doc", filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, { headers: { "Content-Type": file.type } })
  return res.s3_key
}

export default function MoleculeApprovalsPage() {
  const qc = useQueryClient()
  const [showCreate, setShowCreate] = useState(false)
  const [reuploading, setReuploading] = useState<MoleculeApproval | null>(null)
  const [skuOpen, setSkuOpen] = useState<Record<string, boolean>>({})
  const [addingSku, setAddingSku] = useState<MoleculeApproval | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ["mol-approvals", "mine"],
    queryFn: () => apiGet<MoleculeApprovalListResponse>("/v1/firms/me/molecule-approvals"),
  })

  const moleculesQ = useQuery({
    queryKey: ["mol-approvals", "molecules"],
    queryFn: () => apiGet<FormulationListResponse>("/v1/firms/me/formulations"),
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ["mol-approvals", "mine"] })

  const withdraw = useMutation({
    mutationFn: (id: string) => apiDelete(`/v1/firms/me/molecule-approvals/${id}`),
    onSuccess: () => { toast.success("Withdrawn"); refresh() },
    onError: (e) => toast.error(extractError(e)),
  })

  const removeSku = useMutation({
    mutationFn: ({ approval_id, sku_id }: { approval_id: string; sku_id: string }) =>
      apiDelete(`/v1/firms/me/molecule-approvals/${approval_id}/skus/${sku_id}`),
    onSuccess: () => { toast.success("SKU removed"); refresh() },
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
            <h1 className="text-xl font-semibold text-gray-900">My Molecule Approvals</h1>
            <p className="text-sm text-gray-500 max-w-2xl">
              One regulatory approval per molecule (XLN ID + document + expiry).
              While ACTIVE, you can add SKU variants (dosage form + strength) freely
              and use them to register batches. EXPIRED or SUSPENDED approvals block
              both batch creation and outward dispatch under that molecule.
            </p>
          </div>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4 mr-1" /> New approval
        </Button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3 w-6"></th>
              <th className="px-4 py-3">Molecule</th>
              <th className="px-4 py-3">XLN ID</th>
              <th className="px-4 py-3">Doc expiry</th>
              <th className="px-4 py-3">SKUs</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Reviewed</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={8}>Loading…</td></tr>
            )}
            {data?.items.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={8}>
                No molecule approvals yet — submit one to get started.
              </td></tr>
            )}
            {data?.items.map((row) => {
              const open = skuOpen[row.approval_id] ?? false
              return (
                <Fragment key={row.approval_id}>
                  <tr className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setSkuOpen({ ...skuOpen, [row.approval_id]: !open })}
                        className="text-gray-400 hover:text-gray-700"
                        aria-label={open ? "Collapse SKUs" : "Expand SKUs"}
                      >
                        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                      <div className="text-xs text-gray-500">
                        {row.drug_code} {row.schedule_class && `· Sched ${row.schedule_class}`}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-700">{row.xln_id}</td>
                    <td className="px-4 py-3 text-gray-600">
                      {new Date(row.doc_expires_at).toLocaleDateString("en-IN")}
                    </td>
                    <td className="px-4 py-3 text-gray-600">{row.skus.length}</td>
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
                      {row.status === "ACTIVE" && (
                        <Button size="sm" variant="ghost" onClick={() => setAddingSku(row)} title="Add SKU">
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {(row.status === "REJECTED" || row.status === "EXPIRED") && (
                        <Button size="sm" variant="ghost" onClick={() => setReuploading(row)} title="Re-upload document">
                          <RefreshCw className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {row.status === "PENDING" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 hover:text-red-700 hover:bg-red-50"
                          onClick={() => {
                            if (confirm("Withdraw this pending approval?")) {
                              withdraw.mutate(row.approval_id)
                            }
                          }}
                          title="Withdraw"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                  {open && (
                    <tr key={`${row.approval_id}-skus`} className="bg-gray-50/50">
                      <td></td>
                      <td colSpan={7} className="px-4 py-3">
                        <SkuList
                          skus={row.skus}
                          onRemove={(sku_id) => removeSku.mutate({
                            approval_id: row.approval_id,
                            sku_id,
                          })}
                          canEdit={row.status === "ACTIVE"}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <CreateModal
          molecules={moleculesQ.data?.items ?? []}
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); refresh() }}
        />
      )}

      {reuploading && (
        <ReuploadModal
          row={reuploading}
          onClose={() => setReuploading(null)}
          onDone={() => { setReuploading(null); refresh() }}
        />
      )}

      {addingSku && (
        <AddSkuModal
          approval={addingSku}
          onClose={() => setAddingSku(null)}
          onAdded={() => { setAddingSku(null); refresh() }}
        />
      )}
    </div>
  )
}

function SkuList({
  skus, onRemove, canEdit,
}: { skus: SkuItem[]; onRemove: (sku_id: string) => void; canEdit: boolean }) {
  if (skus.length === 0) {
    return (
      <p className="text-xs text-gray-500">
        No SKUs yet. {canEdit && "Use the + button to add the first dosage + strength variant."}
      </p>
    )
  }
  return (
    <div className="space-y-1">
      {skus.map((sku) => (
        <div key={sku.sku_id} className="flex items-center justify-between text-sm">
          <span className="text-gray-700">
            {sku.dosage_form} · {sku.strength_value} {sku.strength_unit}
          </span>
          {canEdit && (
            <Button
              size="sm"
              variant="ghost"
              className="text-red-600 hover:text-red-700 hover:bg-red-50 h-6"
              onClick={() => {
                if (confirm(`Remove SKU ${sku.dosage_form} ${sku.strength_value} ${sku.strength_unit}?`)) {
                  onRemove(sku.sku_id)
                }
              }}
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

function CreateModal({
  molecules, onClose, onCreated,
}: { molecules: Molecule[]; onClose: () => void; onCreated: () => void }) {
  const [drugCode, setDrugCode] = useState(molecules[0]?.drug_code ?? "")
  const [xlnId, setXlnId] = useState("")
  const [docExpires, setDocExpires] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error("Pick the XLN approval document to upload.")
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadApprovalDoc(file)
      const body: MoleculeApprovalCreateRequest = {
        drug_code: drugCode,
        xln_id: xlnId.trim().toUpperCase(),
        doc_s3_key: s3Key,
        doc_expires_at: docExpires,
      }
      await apiPost("/v1/firms/me/molecule-approvals", body)
      toast.success("Submitted for inspector review")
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
          <h2 className="text-lg font-semibold">New molecule approval</h2>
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
          <div>
            <Label>XLN ID</Label>
            <Input
              value={xlnId}
              onChange={(e) => setXlnId(e.target.value)}
              placeholder="e.g. PB-XLN-001234 or FZR287-NB/"
              required
            />
            <p className="text-xs text-gray-500 mt-1">
              Reference number printed on your XLN approval certificate.
              Allowed: A–Z, 0–9, -, /, _ (3–100 chars).
            </p>
          </div>
          <div>
            <Label>Document expiry</Label>
            <Input
              type="date" value={docExpires}
              onChange={(e) => setDocExpires(e.target.value)}
              required
            />
          </div>
          <div>
            <Label>Drug document for this formulation (PDF or image)</Label>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file" accept="application/pdf,image/*" className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1" />
                {file ? "Change file" : "Choose file"}
              </Button>
              {file && <span className="text-xs text-gray-600 truncate">{file.name}</span>}
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Upload the schedule-specific approval / endorsement that authorises you for
              this particular molecule. Inspectors review this alongside the formulation.
            </p>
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
}: { row: MoleculeApproval; onClose: () => void; onDone: () => void }) {
  const [xlnId, setXlnId] = useState(row.xln_id)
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
      const s3Key = await uploadApprovalDoc(file)
      const body: MoleculeApprovalReuploadRequest = {
        xln_id: xlnId.trim().toUpperCase(),
        doc_s3_key: s3Key,
        doc_expires_at: docExpires,
      }
      await apiPatch(`/v1/firms/me/molecule-approvals/${row.approval_id}/reupload`, body)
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
          <h2 className="text-lg font-semibold">Re-upload approval</h2>
          <p className="text-xs text-gray-500 mt-1">
            {row.generic_name} ({row.drug_code})
          </p>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>XLN ID</Label>
            <Input value={xlnId} onChange={(e) => setXlnId(e.target.value)} required />
            <p className="text-xs text-gray-500 mt-1">
              Edit if the renewal was issued under a new XLN; leave as-is if the
              same approval was extended.
            </p>
          </div>
          <div>
            <Label>New document expiry</Label>
            <Input type="date" value={docExpires} required
              onChange={(e) => setDocExpires(e.target.value)} />
          </div>
          <div>
            <Label>Fresh drug document for this formulation</Label>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden"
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

function AddSkuModal({
  approval, onClose, onAdded,
}: { approval: MoleculeApproval; onClose: () => void; onAdded: () => void }) {
  const [dosage, setDosage] = useState<DosageForm>("TABLET")
  const [strengthValue, setStrengthValue] = useState("")
  const [strengthUnit, setStrengthUnit] = useState<StrengthUnit>("MG")
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const body: SkuCreateRequest = {
        dosage_form: dosage,
        strength_value: strengthValue,
        strength_unit: strengthUnit,
      }
      await apiPost(`/v1/firms/me/molecule-approvals/${approval.approval_id}/skus`, body)
      toast.success("SKU added")
      onAdded()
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
          <h2 className="text-lg font-semibold">Add SKU</h2>
          <p className="text-xs text-gray-500 mt-1">
            Under {approval.generic_name} (XLN {approval.xln_id})
          </p>
        </div>
        <div className="px-6 py-4 space-y-3">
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
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Adding…" : "Add SKU"}
          </Button>
        </div>
      </form>
    </div>
  )
}
