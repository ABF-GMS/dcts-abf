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
import { useTranslations } from "next-intl"
import { useSearchParams } from "next/navigation"

import { useAuthStore } from "@/store/auth"
import { inventoryApi } from "@/lib/inventory"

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

/** What the badge should say. The stored status lags the document date,
 *  because the ACTIVE -> EXPIRED sweep runs on a schedule rather than at the
 *  stroke of midnight; enforcement already goes by the date, so the row reads
 *  as expired as soon as the document is. */
function displayStatus(row: MoleculeApproval): MfrFormulationStatus {
  return row.status === "ACTIVE" && row.doc_expired ? "EXPIRED" : row.status
}

/** Whether a fresh document may be uploaded against this approval. Mirrors
 *  the server rule in `approval_reupload`. */
function isRenewable(row: MoleculeApproval): boolean {
  return row.status === "REJECTED" || row.status === "EXPIRED" || row.doc_expired
}

const OTHER_OPTION = "__OTHER__"

async function uploadApprovalDoc(file: File): Promise<string> {
  const res = await apiPost<{ upload_url: string; s3_key: string }>(
    "/v1/firms/documents/upload-url",
    { doc_type: "mfr_formulation_doc", filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, { headers: { "Content-Type": file.type } })
  return res.s3_key
}

export default function MoleculeApprovalsPage() {
  const t = useTranslations("molecules")
  const tCommon = useTranslations("common")
  const tStatus = useTranslations("status")
  const tInv = useTranslations("inventory")
  const qc = useQueryClient()
  const [showCreate, setShowCreate] = useState(false)
  const [reuploading, setReuploading] = useState<MoleculeApproval | null>(null)
  const [skuOpen, setSkuOpen] = useState<Record<string, boolean>>({})
  const [addingSku, setAddingSku] = useState<MoleculeApproval | null>(null)

  const { profile } = useAuthStore()
  const isCfAgent = profile?.node_type === "CF_AGENT"
  const searchParams = useSearchParams()
  const [mfrNodeId, setMfrNodeId] = useState(searchParams.get("mfr_node_id") ?? "")
  // `?mfr_node_id=` is appended by the C&F batch form's empty-SKU hint.
  const acting = isCfAgent ? mfrNodeId : ""
  const actingQuery = acting ? `?mfr_node_id=${encodeURIComponent(acting)}` : ""

  const externalMfrs = useQuery({
    queryKey: ["inventory", "external-manufacturers"],
    queryFn: () => inventoryApi.listExternalManufacturers(),
    enabled: isCfAgent,
  })

  const { data, isLoading } = useQuery({
    // Keyed by the signed-in firm as well as the manufacturer being acted
    // for. Without the firm, a manufacturer viewing its own approvals and a
    // C&F agent with no manufacturer chosen both key on "self" — and because
    // the C&F's query is disabled, it would render the manufacturer's cached
    // list without ever issuing a request to correct it.
    queryKey: ["mol-approvals", "mine", profile?.node_id ?? "anon", acting || "self"],
    queryFn: () =>
      apiGet<MoleculeApprovalListResponse>(
        `/v1/firms/me/molecule-approvals${actingQuery}`,
      ),
    enabled: !isCfAgent || !!acting,
  })

  const moleculesQ = useQuery({
    queryKey: ["mol-approvals", "molecules"],
    queryFn: () => apiGet<FormulationListResponse>("/v1/firms/me/formulations"),
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ["mol-approvals", "mine"] })

  const manufacturerPicker = isCfAgent ? (
    <div className="mb-5 rounded-lg border bg-white p-4">
      <Label>{tInv("manufacturer")}</Label>
      <select
        className="mt-1 w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
        value={mfrNodeId}
        onChange={(e) => setMfrNodeId(e.target.value)}
      >
        <option value="">{tInv("selectManufacturer")}</option>
        {(externalMfrs.data?.items ?? []).map((m) => (
          <option key={m.node_id} value={m.node_id}>
            {m.trade_name} · {m.state}
          </option>
        ))}
      </select>
      <p className="mt-1 text-xs text-muted-foreground">
        {externalMfrs.data && externalMfrs.data.total === 0
          ? tInv("noExternalManufacturers")
          : tInv("externalManufacturersDescription")}
      </p>
    </div>
  ) : null

  const withdraw = useMutation({
    mutationFn: (id: string) =>
      apiDelete(`/v1/firms/me/molecule-approvals/${id}${actingQuery}`),
    onSuccess: () => { toast.success(t("withdrawn")); refresh() },
    onError: (e) => toast.error(extractError(e)),
  })

  const removeSku = useMutation({
    mutationFn: ({ approval_id, sku_id }: { approval_id: string; sku_id: string }) =>
      apiDelete(
        `/v1/firms/me/molecule-approvals/${approval_id}/skus/${sku_id}${actingQuery}`,
      ),
    onSuccess: () => { toast.success(t("skuRemoved")); refresh() },
    onError: (e) => toast.error(extractError(e)),
  })

  return (
    <div className="px-4 sm:px-6 py-6 max-w-6xl mx-auto">
      {manufacturerPicker}
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center">
            <FlaskConical className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-gray-900">{t("title")}</h1>
            <p className="text-sm text-gray-500 max-w-2xl">
              {t("description")}
            </p>
          </div>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4 mr-1" /> {t("newApproval")}
        </Button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3 w-6"></th>
              <th className="px-4 py-3">{t("molecule")}</th>
              <th className="px-4 py-3">{t("documentExpiry")}</th>
              <th className="px-4 py-3">{t("skus")}</th>
              <th className="px-4 py-3">{t("status")}</th>
              <th className="px-4 py-3">{t("reviewed")}</th>
              <th className="px-4 py-3 text-right">{t("actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={7}>{tCommon("loading")}</td></tr>
            )}
            {data?.items.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={7}>
                {t("empty")}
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
                        aria-label={open ? t("collapseSkus") : t("expandSkus")}
                      >
                        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                      <div className="text-xs text-gray-500">
                        {row.drug_code} {row.schedule_class && `- ${t("scheduleShort", { value: row.schedule_class })}`}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {row.doc_expires_at
                        ? new Date(row.doc_expires_at).toLocaleDateString("en-IN")
                        : "â€”"}
                    </td>
                    <td className="px-4 py-3 text-gray-600">{row.skus.length}</td>
                    <td className="px-4 py-3">
                      {/* An ACTIVE row whose document has lapsed is shown as
                          expired: that is what enforcement already goes by,
                          and the status only catches up when the sweep runs. */}
                      <Badge className={STATUS_COLOR[displayStatus(row)]}>
                        {tStatus(displayStatus(row).toLowerCase())}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500">
                      {row.reviewed_at
                        ? new Date(row.reviewed_at).toLocaleDateString("en-IN")
                        : t("notReviewed")}
                      {row.review_notes && (
                        <div className="text-amber-700 mt-0.5">&ldquo;{row.review_notes}&rdquo;</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-1">
                      {displayStatus(row) === "ACTIVE" && (
                        <Button size="sm" variant="ghost" onClick={() => setAddingSku(row)} title={t("addSkuTooltip")}>
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {isRenewable(row) && (
                        <Button size="sm" variant="ghost" onClick={() => setReuploading(row)} title={t("reuploadDocument")}>
                          <RefreshCw className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {row.status === "PENDING" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 hover:text-red-700 hover:bg-red-50"
                          onClick={() => {
                            if (confirm(t("confirmWithdraw"))) {
                              withdraw.mutate(row.approval_id)
                            }
                          }}
                          title={t("withdraw")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                  {open && (
                    <tr key={`${row.approval_id}-skus`} className="bg-gray-50/50">
                      <td></td>
                      <td colSpan={6} className="px-4 py-3">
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
          mfrNodeId={acting || null}
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); refresh() }}
        />
      )}

      {reuploading && (
        <ReuploadModal
          row={reuploading}
          mfrNodeId={acting || null}
          onClose={() => setReuploading(null)}
          onDone={() => { setReuploading(null); refresh() }}
        />
      )}

      {addingSku && (
        <AddSkuModal
          approval={addingSku}
          mfrNodeId={acting || null}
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
  const t = useTranslations("molecules")
  if (skus.length === 0) {
    return (
      <p className="text-xs text-gray-500">
        {t("noSkus")} {canEdit && t("addFirstSkuHint")}
      </p>
    )
  }
  return (
    <div className="space-y-1">
      {skus.map((sku) => (
        <div key={sku.sku_id} className="flex items-center justify-between text-sm">
          <span className="text-gray-700">
            {sku.dosage_form} Â· {sku.strength_value} {sku.strength_unit}
          </span>
          {canEdit && (
            <Button
              size="sm"
              variant="ghost"
              className="text-red-600 hover:text-red-700 hover:bg-red-50 h-6"
              onClick={() => {
                if (confirm(t("confirmRemoveSku", { sku: `${sku.dosage_form} ${sku.strength_value} ${sku.strength_unit}` }))) {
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
  molecules, mfrNodeId, onClose, onCreated,
}: {
  molecules: Molecule[]
  /** Set when a C&F agent submits for an out-of-state manufacturer. */
  mfrNodeId: string | null
  onClose: () => void
  onCreated: () => void
}) {
  const t = useTranslations("molecules")
  const tCommon = useTranslations("common")
  const [drugCode, setDrugCode] = useState(molecules[0]?.drug_code ?? "")
  const [docExpires, setDocExpires] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error(t("pickApprovalDocument"))
    if (!docExpires) return toast.error(t("pickDocumentExpiry"))
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadApprovalDoc(file)
      const body: MoleculeApprovalCreateRequest = {
        drug_code: drugCode,
        doc_s3_key: s3Key,
        doc_expires_at: docExpires,
        mfr_node_id: mfrNodeId,
      }
      await apiPost("/v1/firms/me/molecule-approvals", body)
      toast.success(t("submittedForReview"))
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
          <h2 className="text-lg font-semibold">{t("newApprovalTitle")}</h2>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>{t("molecule")}</Label>
            <select
              className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
              value={drugCode}
              onChange={(e) => setDrugCode(e.target.value)}
              required
            >
              {molecules.map((m) => (
                <option key={m.drug_code} value={m.drug_code}>
                  {m.generic_name} ({m.drug_code}) - {t("scheduleShort", { value: m.schedule_class })}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>{t("documentExpiryRequired")}</Label>
            <Input
              type="date" required value={docExpires}
              onChange={(e) => setDocExpires(e.target.value)}
            />
          </div>
          <div>
            <Label>{t("approvalDocument")}</Label>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file" accept="application/pdf,image/*" className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1" />
                {file ? t("changeFile") : t("chooseFile")}
              </Button>
              {file && <span className="text-xs text-gray-600 truncate">{file.name}</span>}
            </div>
            <p className="text-xs text-gray-500 mt-1">
              {t("approvalDocumentHint")}
            </p>
          </div>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tCommon("cancel")}</Button>
          <Button type="submit" disabled={busy}>
            {busy ? tCommon("uploading") : t("submitForReview")}
          </Button>
        </div>
      </form>
    </div>
  )
}

function ReuploadModal({
  row, mfrNodeId, onClose, onDone,
}: {
  row: MoleculeApproval
  /** Set when a C&F agent acts for an out-of-state manufacturer. */
  mfrNodeId: string | null
  onClose: () => void
  onDone: () => void
}) {
  const t = useTranslations("molecules")
  const tCommon = useTranslations("common")
  const [docExpires, setDocExpires] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error(t("pickFreshDocument"))
    if (!docExpires) return toast.error(t("pickDocumentExpiry"))
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadApprovalDoc(file)
      const body: MoleculeApprovalReuploadRequest = {
        doc_s3_key: s3Key,
        doc_expires_at: docExpires,
        mfr_node_id: mfrNodeId,
      }
      await apiPatch(`/v1/firms/me/molecule-approvals/${row.approval_id}/reupload`, body)
      toast.success(t("resubmitted"))
      onDone()
    } catch (err) {
      toast.error(extractError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">{t("reuploadApproval")}</h2>
          <p className="text-xs text-gray-500 mt-1">
            {row.generic_name} ({row.drug_code})
          </p>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>{t("newDocumentExpiryRequired")}</Label>
            <Input type="date" required value={docExpires}
              onChange={(e) => setDocExpires(e.target.value)} />
          </div>
          <div>
            <Label>{t("freshApprovalDocument")}</Label>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1" />
                {file ? t("changeFile") : t("chooseFile")}
              </Button>
              {file && <span className="text-xs text-gray-600 truncate">{file.name}</span>}
            </div>
          </div>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tCommon("cancel")}</Button>
          <Button type="submit" disabled={busy}>
            {busy ? tCommon("uploading") : t("resubmit")}
          </Button>
        </div>
      </form>
    </div>
  )
}

function AddSkuModal({
  approval, mfrNodeId, onClose, onAdded,
}: {
  approval: MoleculeApproval
  /** Set when a C&F agent acts for an out-of-state manufacturer. */
  mfrNodeId: string | null
  onClose: () => void
  onAdded: () => void
}) {
  const t = useTranslations("molecules")
  const tCommon = useTranslations("common")
  const [dosage, setDosage] = useState<DosageForm>("TABLET")
  const [customDosage, setCustomDosage] = useState("")
  const [strengthValue, setStrengthValue] = useState("")
  const [strengthUnit, setStrengthUnit] = useState<StrengthUnit>("MG")
  const [customStrengthUnit, setCustomStrengthUnit] = useState("")
  const [busy, setBusy] = useState(false)
  const resolvedDosage = dosage === OTHER_OPTION ? customDosage.trim() : dosage
  const resolvedStrengthUnit = strengthUnit === OTHER_OPTION ? customStrengthUnit.trim() : strengthUnit
  const canSubmit = Boolean(resolvedDosage && strengthValue && resolvedStrengthUnit)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!canSubmit) {
      toast.error(t("skuRequired"))
      return
    }
    setBusy(true)
    try {
      const body: SkuCreateRequest = {
        dosage_form: resolvedDosage,
        strength_value: strengthValue,
        strength_unit: resolvedStrengthUnit,
      }
      await apiPost(
        `/v1/firms/me/molecule-approvals/${approval.approval_id}/skus`
        + (mfrNodeId ? `?mfr_node_id=${encodeURIComponent(mfrNodeId)}` : ""),
        body,
      )
      toast.success(t("skuAdded"))
      onAdded()
    } catch (err) {
      toast.error(extractError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">{t("addSku")}</h2>
          <p className="text-xs text-gray-500 mt-1">
            {t("underMolecule", { name: approval.generic_name ?? approval.drug_code, code: approval.drug_code })}
          </p>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label>{t("dosageForm")}</Label>
              <select
                className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
                value={dosage}
                onChange={(e) => setDosage(e.target.value)}
              >
                {DOSAGE_FORMS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
                <option value={OTHER_OPTION}>{t("other")}</option>
              </select>
              {dosage === OTHER_OPTION && (
                <Input
                  className="mt-2"
                  value={customDosage}
                  onChange={(e) => setCustomDosage(e.target.value)}
                  placeholder={t("customDosage")}
                  maxLength={50}
                  required
                />
              )}
            </div>
            <div>
              <Label>{t("strengthValue")}</Label>
              <Input
                type="number" step="0.0001" min="0.0001"
                value={strengthValue}
                onChange={(e) => setStrengthValue(e.target.value)}
                required
              />
            </div>
          </div>
          <div>
            <Label>{t("strengthUnit")}</Label>
            <select
              className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
              value={strengthUnit}
              onChange={(e) => setStrengthUnit(e.target.value)}
            >
              {STRENGTH_UNITS.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
              <option value={OTHER_OPTION}>{t("other")}</option>
            </select>
            {strengthUnit === OTHER_OPTION && (
              <Input
                className="mt-2"
                value={customStrengthUnit}
                onChange={(e) => setCustomStrengthUnit(e.target.value)}
                placeholder={t("customUnit")}
                maxLength={30}
                required
              />
            )}
          </div>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tCommon("cancel")}</Button>
          <Button type="submit" disabled={busy || !canSubmit}>
            {busy ? t("adding") : t("addSku")}
          </Button>
        </div>
      </form>
    </div>
  )
}
