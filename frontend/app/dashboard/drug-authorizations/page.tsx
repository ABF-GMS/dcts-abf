"use client"

import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import axios from "axios"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FileCheck2, Plus, RefreshCw, Trash2, Upload, X } from "lucide-react"
import { toast } from "sonner"
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api"
import { inventoryApi } from "@/lib/inventory"
import { useAuthStore } from "@/store/auth"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import type {
  DrugAuthorization,
  DrugAuthorizationCreateRequest,
  DrugAuthorizationListResponse,
  DrugAuthorizationReuploadRequest,
  MfrFormulationStatus,
} from "@/types"

type ApiError = { response?: { data?: { detail?: { message?: string } } }; message?: string }
const TOMORROW = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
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
type AuthorizationListRow = DrugAuthorization & { coveredDrugs?: DrugAuthorization[] }

async function uploadAuthDoc(file: File): Promise<string> {
  const res = await apiPost<{ upload_url: string; s3_key: string }>(
    "/v1/firms/documents/upload-url",
    { doc_type: "firm_drug_auth", filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, { headers: { "Content-Type": file.type } })
  return res.s3_key
}

export default function DrugAuthorizationsPage() {
  const t = useTranslations("drugAuthorizationPage")
  const tCommon = useTranslations("common")
  const tStatus = useTranslations("status")
  const locale = useLocale()
  const qc = useQueryClient()
  const profile = useAuthStore((state) => state.profile)
  const isCf = profile?.node_type === "CF_AGENT"
  const [showCreate, setShowCreate] = useState(false)
  const [reuploading, setReuploading] = useState<AuthorizationListRow | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ["drug-auth", "mine"],
    queryFn: () => apiGet<DrugAuthorizationListResponse>("/v1/firms/me/drug-authorizations"),
  })
  const productsQ = useQuery({
    queryKey: ["drug-auth", "products"],
    queryFn: () => inventoryApi.listProducts(),
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ["drug-auth", "mine"] })

  const withdraw = useMutation({
    mutationFn: ({ authorizationId, licenseGroupId }: { authorizationId: string; licenseGroupId?: string | null }) =>
      apiDelete(licenseGroupId
        ? `/v1/firms/me/drug-authorizations/groups/${licenseGroupId}`
        : `/v1/firms/me/drug-authorizations/${authorizationId}`),
    onSuccess: () => { toast.success(t("withdrawn")); refresh() },
    onError: (e) => toast.error(extractError(e)),
  })
  const listRows: AuthorizationListRow[] = []
  const cfGroups = new Map<string, AuthorizationListRow>()
  for (const row of data?.items ?? []) {
    if (isCf && row.license_group_id) {
      const existing = cfGroups.get(row.license_group_id)
      if (existing) existing.coveredDrugs?.push(row)
      else {
        const grouped = { ...row, coveredDrugs: [row] }
        cfGroups.set(row.license_group_id, grouped)
        listRows.push(grouped)
      }
    } else listRows.push(row)
  }

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center">
            <FileCheck2 className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-gray-900">{t("title")}</h1>
            <p className="text-sm text-gray-500 max-w-2xl">
              {t("description")}
            </p>
          </div>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4 mr-1" /> {t("newAuthorization")}
        </Button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3">{t("drug")}</th>
              {isCf && <th className="px-4 py-3">{t("licenceNumber")}</th>}
              <th className="px-4 py-3">{t("documentExpiry")}</th>
              <th className="px-4 py-3">{t("status")}</th>
              <th className="px-4 py-3">{t("reviewed")}</th>
              <th className="px-4 py-3 text-right">{t("actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={isCf ? 6 : 5}>{tCommon("loading")}</td></tr>
            )}
            {listRows.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={isCf ? 6 : 5}>
                {t("empty")}
              </td></tr>
            )}
            {listRows.map((row) => (
              <tr key={row.authorization_id} className="hover:bg-gray-50">
                <td className="px-4 py-3">
                  {row.coveredDrugs ? (
                    <div className="space-y-1">
                      {row.coveredDrugs.map((drug) => (
                        <div key={drug.authorization_id} className="text-gray-900">
                          {drug.generic_name ?? drug.drug_code}
                          <span className="ml-1 text-xs text-gray-500">({drug.drug_code})</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                      <div className="text-xs text-gray-500">
                        {row.drug_code}{row.schedule_class && ` - ${t("scheduleShort", { value: row.schedule_class })}`}
                      </div>
                    </>
                  )}
                </td>
                {isCf && <td className="px-4 py-3 text-gray-600">{row.license_no ?? "-"}</td>}
                <td className="px-4 py-3 text-gray-600">
                  {new Date(row.doc_expires_at).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN")}
                </td>
                <td className="px-4 py-3">
                  <Badge className={STATUS_COLOR[row.status]}>{tStatus(row.status.toLowerCase())}</Badge>
                </td>
                <td className="px-4 py-3 text-xs text-gray-500">
                  {row.reviewed_at ? new Date(row.reviewed_at).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN") : "-"}
                  {row.review_notes && (
                    <div className="text-amber-700 mt-0.5">&quot;{row.review_notes}&quot;</div>
                  )}
                </td>
                <td className="px-4 py-3 text-right space-x-1">
                  {(row.status === "REJECTED" || row.status === "EXPIRED") && (
                    <Button size="sm" variant="ghost" onClick={() => setReuploading(row)} title={t("reuploadDocument")}>
                      <RefreshCw className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {row.status === "PENDING" && (
                    <Button
                      size="sm" variant="ghost"
                      className="text-red-600 hover:text-red-700 hover:bg-red-50"
                      onClick={() => {
                        if (confirm(t("confirmWithdraw"))) {
                          withdraw.mutate({ authorizationId: row.authorization_id, licenseGroupId: row.coveredDrugs ? row.license_group_id : null })
                        }
                      }}
                      title={t("withdraw")}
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
          products={productsQ.data ?? []}
          taken={new Set((data?.items ?? []).map((i) => i.drug_code))}
          isCf={isCf}
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); refresh() }}
        />
      )}
      {reuploading && (
        <ReuploadModal
          row={reuploading}
          isCf={isCf}
          onClose={() => setReuploading(null)}
          onDone={() => { setReuploading(null); refresh() }}
        />
      )}
    </div>
  )
}

type Product = { drug_code: string; generic_name: string; schedule_class: "H" | "H1" | "X" }

function CreateModal({
  products, taken, isCf, onClose, onCreated,
}: { products: Product[]; taken: Set<string>; isCf: boolean; onClose: () => void; onCreated: () => void }) {
  const t = useTranslations("drugAuthorizationPage")
  const tCommon = useTranslations("common")
  const available = products.filter((p) => !taken.has(p.drug_code))
  const [drugCodes, setDrugCodes] = useState<string[]>(isCf ? [] : [available[0]?.drug_code ?? ""])
  const [drugSearch, setDrugSearch] = useState("")
  const [docExpires, setDocExpires] = useState("")
  const [licenseNo, setLicenseNo] = useState("")
  const [licenseAuthority, setLicenseAuthority] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const visibleDrugs = available.filter((drug) => {
    const needle = drugSearch.trim().toLowerCase()
    return !needle || `${drug.generic_name} ${drug.drug_code} ${drug.schedule_class}`.toLowerCase().includes(needle)
  })
  const toggleDrug = (drugCode: string) => {
    setDrugCodes((selected) => selected.includes(drugCode)
      ? selected.filter((code) => code !== drugCode)
      : [...selected, drugCode])
  }
  const selectAll = () => setDrugCodes((selected) => [
    ...selected,
    ...available.map((drug) => drug.drug_code).filter((code) => !selected.includes(code)),
  ])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error(t("pickDocument"))
    if (drugCodes.length === 0) return toast.error(t("selectDrug"))
    if (!docExpires || docExpires < TOMORROW) return toast.error(t("futureExpiryRequired"))
    if (isCf && (!licenseNo.trim() || !licenseAuthority.trim())) return toast.error(t("licenceDetailsRequired"))
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadAuthDoc(file)
      const body: DrugAuthorizationCreateRequest = {
        drug_codes: drugCodes, doc_s3_key: s3Key, doc_expires_at: docExpires,
        license_no: isCf ? licenseNo.trim() : undefined,
        license_authority: isCf ? licenseAuthority.trim() : undefined,
      }
      await apiPost("/v1/firms/me/drug-authorizations", body)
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
      <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t("newAuthorization")}</h2>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>{isCf ? t("drugs") : t("drug")}</Label>
            {isCf ? (
              <div className="mt-1 border border-input rounded-md overflow-hidden">
                <div className="p-2 border-b bg-slate-50 space-y-2">
                  <Input
                    value={drugSearch}
                    onChange={(event) => setDrugSearch(event.target.value)}
                    placeholder={t("searchDrugs")}
                    aria-label={t("searchDrugs")}
                  />
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{t("selectedCount", { count: drugCodes.length })}</span>
                    <div className="flex gap-3">
                      <button type="button" className="text-violet-700 hover:underline" onClick={selectAll}>
                        {t("selectAll")}
                      </button>
                      <button type="button" className="text-violet-700 hover:underline" onClick={() => setDrugCodes([])}>
                        {t("clearSelection")}
                      </button>
                    </div>
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {visibleDrugs.map((drug) => {
                    const checked = drugCodes.includes(drug.drug_code)
                    return (
                      <label key={drug.drug_code} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50">
                        <input type="checkbox" checked={checked} onChange={() => toggleDrug(drug.drug_code)} className="h-4 w-4 accent-violet-700" />
                        <span className="text-sm text-slate-900">{drug.generic_name}</span>
                        <span className="text-xs text-muted-foreground">{drug.drug_code} · {t("scheduleShort", { value: drug.schedule_class })}</span>
                      </label>
                    )
                  })}
                  {visibleDrugs.length === 0 && <p className="px-3 py-4 text-sm text-muted-foreground">{t("noMatchingDrugs")}</p>}
                </div>
              </div>
            ) : (
              <select
                className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
                value={drugCodes[0] ?? ""}
                onChange={(e) => setDrugCodes([e.target.value])}
                required
              >
                {available.length === 0 && <option value="">{t("allSubmitted")}</option>}
                {available.map((p) => (
                  <option key={p.drug_code} value={p.drug_code}>
                    {p.generic_name} ({p.drug_code}) - {t("scheduleShort", { value: p.schedule_class })}
                  </option>
                ))}
              </select>
            )}
          </div>
          {isCf && (
            <>
              <div>
                <Label>{t("licenceNumber")}</Label>
                <Input value={licenseNo} required onChange={(e) => setLicenseNo(e.target.value)} />
              </div>
              <div>
                <Label>{t("licenceAuthority")}</Label>
                <Input value={licenseAuthority} required onChange={(e) => setLicenseAuthority(e.target.value)} />
              </div>
            </>
          )}
          <div>
            <Label>{t("documentExpiry")}</Label>
            <Input type="date" value={docExpires} min={TOMORROW} required
              onChange={(e) => setDocExpires(e.target.value)} />
          </div>
          <div>
            <Label>{t("authorizationDocument")}</Label>
            <div className="flex items-center gap-2">
              <input ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1" />
                {file ? t("changeFile") : t("chooseFile")}
              </Button>
              {file && <span className="text-xs text-gray-600 truncate">{file.name}</span>}
            </div>
            <p className="text-xs text-gray-500 mt-1">
              {t("documentHint")}
            </p>
          </div>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tCommon("cancel")}</Button>
          <Button type="submit" disabled={busy || available.length === 0 || !file}>
            {busy ? tCommon("uploading") : t("submitForReview")}
          </Button>
        </div>
      </form>
    </div>
  )
}

function ReuploadModal({
  row, isCf, onClose, onDone,
}: { row: DrugAuthorization; isCf: boolean; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("drugAuthorizationPage")
  const tCommon = useTranslations("common")
  const [docExpires, setDocExpires] = useState("")
  const [licenseNo, setLicenseNo] = useState(row.license_no ?? "")
  const [licenseAuthority, setLicenseAuthority] = useState(row.license_authority ?? "")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error(t("pickFreshDocument"))
    if (!docExpires || docExpires < TOMORROW) return toast.error(t("futureExpiryRequired"))
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadAuthDoc(file)
      const body: DrugAuthorizationReuploadRequest = {
        doc_s3_key: s3Key, doc_expires_at: docExpires,
        license_no: isCf ? licenseNo.trim() : undefined,
        license_authority: isCf ? licenseAuthority.trim() : undefined,
      }
      await apiPatch(`/v1/firms/me/drug-authorizations/${row.authorization_id}/reupload`, body)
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
          <h2 className="text-lg font-semibold">{t("reuploadAuthorization")}</h2>
          <p className="text-xs text-gray-500 mt-1">{row.generic_name} ({row.drug_code})</p>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>{t("newDocumentExpiry")}</Label>
            <Input type="date" value={docExpires} min={TOMORROW} required
              onChange={(e) => setDocExpires(e.target.value)} />
          </div>
          {isCf && (
            <>
              <div>
                <Label>{t("licenceNumber")}</Label>
                <Input value={licenseNo} required onChange={(e) => setLicenseNo(e.target.value)} />
              </div>
              <div>
                <Label>{t("licenceAuthority")}</Label>
                <Input value={licenseAuthority} required onChange={(e) => setLicenseAuthority(e.target.value)} />
              </div>
            </>
          )}
          <div>
            <Label>{t("freshDocument")}</Label>
            <div className="flex items-center gap-2">
              <input ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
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
          <Button type="submit" disabled={busy || !file}>{busy ? tCommon("uploading") : t("resubmit")}</Button>
        </div>
      </form>
    </div>
  )
}
