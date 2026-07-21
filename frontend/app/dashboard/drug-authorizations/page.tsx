"use client"

import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import axios from "axios"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FileCheck2, Plus, RefreshCw, Trash2, Upload, X } from "lucide-react"
import { toast } from "sonner"
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api"
import { inventoryApi } from "@/lib/inventory"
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
  const [showCreate, setShowCreate] = useState(false)
  const [reuploading, setReuploading] = useState<DrugAuthorization | null>(null)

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
    mutationFn: (id: string) => apiDelete(`/v1/firms/me/drug-authorizations/${id}`),
    onSuccess: () => { toast.success(t("withdrawn")); refresh() },
    onError: (e) => toast.error(extractError(e)),
  })

  return (
    <div className="px-6 py-6 max-w-5xl mx-auto">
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
              <th className="px-4 py-3">{t("documentExpiry")}</th>
              <th className="px-4 py-3">{t("status")}</th>
              <th className="px-4 py-3">{t("reviewed")}</th>
              <th className="px-4 py-3 text-right">{t("actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={5}>{tCommon("loading")}</td></tr>
            )}
            {data?.items.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={5}>
                {t("empty")}
              </td></tr>
            )}
            {data?.items.map((row) => (
              <tr key={row.authorization_id} className="hover:bg-gray-50">
                <td className="px-4 py-3">
                  <div className="text-gray-900">{row.generic_name ?? row.drug_code}</div>
                  <div className="text-xs text-gray-500">
                    {row.drug_code}{row.schedule_class && ` - ${t("scheduleShort", { value: row.schedule_class })}`}
                  </div>
                </td>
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
                          withdraw.mutate(row.authorization_id)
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
    </div>
  )
}

type Product = { drug_code: string; generic_name: string; schedule_class: "H" | "H1" | "X" }

function CreateModal({
  products, taken, onClose, onCreated,
}: { products: Product[]; taken: Set<string>; onClose: () => void; onCreated: () => void }) {
  const t = useTranslations("drugAuthorizationPage")
  const tCommon = useTranslations("common")
  const available = products.filter((p) => !taken.has(p.drug_code))
  const [drugCode, setDrugCode] = useState(available[0]?.drug_code ?? "")
  const [docExpires, setDocExpires] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error(t("pickDocument"))
    if (!drugCode) return toast.error(t("selectDrug"))
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadAuthDoc(file)
      const body: DrugAuthorizationCreateRequest = {
        drug_code: drugCode, doc_s3_key: s3Key, doc_expires_at: docExpires,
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
      <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-lg">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t("newAuthorization")}</h2>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>{t("drug")}</Label>
            <select
              className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
              value={drugCode}
              onChange={(e) => setDrugCode(e.target.value)}
              required
            >
              {available.length === 0 && <option value="">{t("allSubmitted")}</option>}
              {available.map((p) => (
                <option key={p.drug_code} value={p.drug_code}>
                  {p.generic_name} ({p.drug_code}) - {t("scheduleShort", { value: p.schedule_class })}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>{t("documentExpiry")}</Label>
            <Input type="date" value={docExpires} required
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
          <Button type="submit" disabled={busy || available.length === 0}>
            {busy ? tCommon("uploading") : t("submitForReview")}
          </Button>
        </div>
      </form>
    </div>
  )
}

function ReuploadModal({
  row, onClose, onDone,
}: { row: DrugAuthorization; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("drugAuthorizationPage")
  const tCommon = useTranslations("common")
  const [docExpires, setDocExpires] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return toast.error(t("pickFreshDocument"))
    if (busy) return
    setBusy(true)
    try {
      const s3Key = await uploadAuthDoc(file)
      const body: DrugAuthorizationReuploadRequest = {
        doc_s3_key: s3Key, doc_expires_at: docExpires,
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
      <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">{t("reuploadAuthorization")}</h2>
          <p className="text-xs text-gray-500 mt-1">{row.generic_name} ({row.drug_code})</p>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>{t("newDocumentExpiry")}</Label>
            <Input type="date" value={docExpires} required
              onChange={(e) => setDocExpires(e.target.value)} />
          </div>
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
          <Button type="submit" disabled={busy}>{busy ? tCommon("uploading") : t("resubmit")}</Button>
        </div>
      </form>
    </div>
  )
}
