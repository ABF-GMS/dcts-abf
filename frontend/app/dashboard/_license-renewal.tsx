"use client"

import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import axios from "axios"
import { toast } from "sonner"
import { RefreshCw, FileBadge, Upload, ExternalLink } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api, apiGet, apiPost } from "@/lib/api"
import type { FirmProfile, LicenseRenewalListResponse, LicenseRenewalStatus } from "@/types"

const RENEWAL_STATUS_STYLE: Record<LicenseRenewalStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  APPROVED: "bg-green-100 text-green-700",
  REJECTED: "bg-red-100 text-red-700",
  CANCELLED: "bg-gray-100 text-gray-600",
}

function daysUntil(iso: string): number {
  const t = new Date(iso).getTime()
  const ms = t - Date.now()
  return Math.ceil(ms / 86_400_000)
}

function fmtDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN", {
    day: "numeric", month: "short", year: "numeric",
  })
}

async function uploadRenewalDoc(file: File): Promise<string> {
  const res = await apiPost<{ upload_url: string; s3_key: string }>(
    "/v1/firms/documents/upload-url",
    { doc_type: "license_renewal", filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, { headers: { "Content-Type": file.type } })
  return res.s3_key
}

function RenewLicenseModal({
  profile,
  onClose,
}: {
  profile: FirmProfile
  onClose: () => void
}) {
  const t = useTranslations("licenceRenewal")
  const queryClient = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [licenseNo, setLicenseNo] = useState(profile.license_no)
  const [authority, setAuthority] = useState(profile.license_authority)
  const [validity, setValidity] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  const submit = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error(t("uploadDocumentRequired"))
      if (!validity) throw new Error(t("expiryRequired"))
      setUploading(true)
      let key: string
      try {
        key = await uploadRenewalDoc(file)
      } finally {
        setUploading(false)
      }
      return apiPost("/v1/firms/me/license-renewals", {
        new_license_no: licenseNo,
        new_license_authority: authority,
        new_license_validity: validity,
        new_doc_s3_key: key,
      })
    },
    onSuccess: () => {
      toast.success(t("submitted"))
      queryClient.invalidateQueries({ queryKey: ["my-renewals"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div>
          <p className="font-semibold">{t("renewTitle")}</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t("renewDescription")}
          </p>
        </div>

        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs font-medium">{t("newNumber")}</Label>
            <Input value={licenseNo} onChange={(e) => setLicenseNo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium">{t("issuingAuthority")}</Label>
            <Input value={authority} onChange={(e) => setAuthority(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium">{t("newExpiry")}</Label>
            <Input type="date" value={validity} onChange={(e) => setValidity(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium">{t("renewedDocument")}</Label>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:bg-background file:text-xs file:font-medium hover:file:bg-accent"
            />
            {file && (
              <p className="text-[11px] text-muted-foreground">{file.name}</p>
            )}
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <Button variant="outline" onClick={onClose} disabled={submit.isPending}>
            {t("cancelled")}
          </Button>
          <Button
            onClick={() => submit.mutate()}
            disabled={submit.isPending || !file || !validity}
          >
            {(submit.isPending || uploading) && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {uploading ? t("uploading") : t("submitReview")}
          </Button>
        </div>
      </div>
    </div>
  )
}

function RenewalDocLink({ s3Key, label }: { s3Key: string | null; label: string }) {
  const t = useTranslations("licenceRenewal")
  const [loading, setLoading] = useState(false)
  if (!s3Key) return null
  const open = async () => {
    setLoading(true)
    try {
      const data = await apiGet<{ url: string }>(
        `/v1/firms/documents/view?key=${encodeURIComponent(s3Key)}`,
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
      className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline disabled:opacity-50"
    >
      {loading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <ExternalLink className="h-3 w-3" />}
      {label}
    </button>
  )
}

export function LicenseRenewalCard({ profile }: { profile: FirmProfile }) {
  const t = useTranslations("licenceRenewal")
  const locale = useLocale()
  const queryClient = useQueryClient()
  const [showModal, setShowModal] = useState(false)

  const { data, isLoading } = useQuery<LicenseRenewalListResponse>({
    queryKey: ["my-renewals"],
    queryFn: () => apiGet("/v1/firms/me/license-renewals"),
  })

  const renewals = data?.items ?? []
  const pending = renewals.find((r) => r.status === "PENDING")
  const recent = renewals.slice(0, 3)
  const daysLeft = profile.license_validity ? daysUntil(profile.license_validity) : null

  const cancelMut = useMutation({
    mutationFn: (id: string) => api.patch(`/v1/firms/me/license-renewals/${id}/cancel`, {}),
    onSuccess: () => {
      toast.success(t("cancelledMessage"))
      queryClient.invalidateQueries({ queryKey: ["my-renewals"] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <Card>
      {showModal && <RenewLicenseModal profile={profile} onClose={() => setShowModal(false)} />}
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <FileBadge className="h-4 w-4 text-slate-600" />
          <CardTitle className="text-base">{t("drugLicence")}</CardTitle>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={!!pending}
          onClick={() => setShowModal(true)}
        >
          <Upload className="h-3.5 w-3.5 mr-1.5" />
          {pending ? t("renewalPending") : t("renewLicence")}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
          <div className="space-y-0.5">
            <p className="text-xs text-muted-foreground">{t("currentExpiry")}</p>
            <p className="text-sm font-medium">
              {profile.license_validity ? fmtDate(profile.license_validity, locale) : "-"}
            </p>
            {daysLeft !== null && (
              <p className={`text-[11px] ${daysLeft < 30 ? "text-red-700" : daysLeft < 90 ? "text-amber-700" : "text-muted-foreground"}`}>
                {daysLeft >= 0 ? t("daysRemaining", { count: daysLeft }) : t("expiredDaysAgo", { count: -daysLeft })}
              </p>
            )}
          </div>
          <div className="space-y-0.5">
            <p className="text-xs text-muted-foreground">{t("licenceNumber")}</p>
            <p className="text-sm font-medium">{profile.license_no}</p>
          </div>
          <div className="space-y-0.5">
            <p className="text-xs text-muted-foreground">{t("authority")}</p>
            <p className="text-sm font-medium">{profile.license_authority}</p>
          </div>
        </div>

        {pending && (
          <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <p className="text-amber-900 font-medium">
                {t("underReview", { date: fmtDate(pending.new_license_validity, locale) })}
              </p>
              <button
                type="button"
                onClick={() => cancelMut.mutate(pending.renewal_id)}
                disabled={cancelMut.isPending}
                className="text-[11px] text-red-700 hover:underline disabled:opacity-50"
              >
                {t("cancelled")}
              </button>
            </div>
            <p className="text-amber-700 mt-1">
              {t("submittedOn", { date: fmtDate(pending.submitted_at, locale) })}{" "}
              <RenewalDocLink s3Key={pending.new_doc_s3_key} label={t("viewSubmitted")} />
            </p>
          </div>
        )}

        {!isLoading && recent.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
              {t("recent")}
            </p>
            <div className="space-y-1">
              {recent.map((r) => (
                <div key={r.renewal_id} className="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-50 last:border-b-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${RENEWAL_STATUS_STYLE[r.status]}`}>
                      {t(r.status.toLowerCase() as "pending" | "approved" | "rejected" | "cancelled")}
                    </span>
                    <span className="text-slate-700 truncate">
                      - {fmtDate(r.new_license_validity, locale)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-muted-foreground">{fmtDate(r.submitted_at, locale)}</span>
                    {r.review_notes && (
                      <span className="text-muted-foreground italic truncate max-w-[160px]" title={r.review_notes}>
                        “{r.review_notes}”
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
