"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { CheckCircle2, XCircle, ExternalLink, RefreshCw, Building2, MapPin, Phone, FileBadge } from "lucide-react"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuthStore } from "@/store/auth"
import { apiGet } from "@/lib/api"
import { LicenseRenewalCard } from "../_license-renewal"

function Field({
  label,
  value,
  hint,
}: {
  label: string
  value?: string | null
  hint?: React.ReactNode
}) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium break-words">{value || "—"}</p>
      {hint}
    </div>
  )
}

function LicenseExpiryBadge({ iso }: { iso: string | null | undefined }) {
  const t = useTranslations("profilePage")
  if (!iso) return null
  const expiry = new Date(iso)
  if (Number.isNaN(expiry.getTime())) return null
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const exp = new Date(expiry)
  exp.setHours(0, 0, 0, 0)
  const days = Math.round((exp.getTime() - today.getTime()) / 86_400_000)

  let tone = "bg-emerald-100 text-emerald-700"
  let text = t("daysRemaining", { count: days })
  if (days < 0) {
    tone = "bg-red-100 text-red-700"
    text = t("expiredDaysAgo", { count: Math.abs(days) })
  } else if (days === 0) {
    tone = "bg-red-100 text-red-700"
    text = t("expiresToday")
  } else if (days <= 30) {
    tone = "bg-red-100 text-red-700"
  } else if (days <= 90) {
    tone = "bg-amber-100 text-amber-800"
  }
  return (
    <span className={`inline-block mt-1 text-[11px] font-semibold px-1.5 py-0.5 rounded ${tone}`}>
      {text}
    </span>
  )
}

function fmtDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  })
}

function DocRow({
  label,
  s3Key,
}: {
  label: string
  s3Key: string | null
}) {
  const t = useTranslations("profilePage")
  const [loading, setLoading] = useState(false)

  const open = async () => {
    if (!s3Key) return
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
    <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-50 last:border-b-0">
      <div className="flex items-center gap-2 min-w-0">
        {s3Key ? (
          <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
        ) : (
          <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
        )}
        <span className="text-sm truncate">{label}</span>
      </div>
      {s3Key && (
        <button
          type="button"
          onClick={open}
          disabled={loading}
          className="inline-flex items-center gap-1 text-xs text-violet-700 hover:underline disabled:opacity-50 shrink-0"
        >
          {loading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <ExternalLink className="h-3 w-3" />}
          {t("view")}
        </button>
      )}
    </div>
  )
}

export default function ProfilePage() {
  const t = useTranslations("profilePage")
  const roles = useTranslations("roles")
  const locale = useLocale()
  const { profile } = useAuthStore()
  if (!profile) return null


  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {roles(profile.node_type)} -{" "}
          {profile.ufid ?? <span className="italic">{t("ufidPending")}</span>}
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-slate-600" />
            <CardTitle className="text-base">{t("firmInformation")}</CardTitle>
          </div>
          <CardDescription>{t("registrationDetails")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
            <Field label="UFID" value={profile.ufid ?? t("pendingApproval")} />
            <Field label={t("tradeName")} value={profile.trade_name} />
            <Field label={t("legalName")} value={profile.legal_name} />
            <Field label={t("drugLicenceNumber")} value={profile.license_no} />
            <Field label={t("issuingAuthority")} value={profile.license_authority} />
            <Field
              label={t("licenceExpiry")}
              value={fmtDate(profile.license_validity, locale)}
              hint={<LicenseExpiryBadge iso={profile.license_validity} />}
            />
            {profile.cin && <Field label="CIN" value={profile.cin} />}
            <Field label="GSTIN" value={profile.gstin} />
            <Field label={t("registeredOn")} value={fmtDate(profile.created_at, locale)} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-slate-600" />
            <CardTitle className="text-base">{t("address")}</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
            <Field label={t("address")} value={profile.address} />
            <Field label={t("district")} value={profile.district} />
            <Field label={t("state")} value={profile.state} />
            <Field label={t("pincode")} value={profile.pincode} />
            {profile.police_station && (
              <Field label={t("policeStation")} value={profile.police_station} />
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Phone className="h-4 w-4 text-slate-600" />
            <CardTitle className="text-base">{t("contact")}</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
            <Field label={t("contactPerson")} value={profile.contact_name} />
            <Field label={t("mobile")} value={profile.contact_phone} />
            <Field label={t("email")} value={profile.contact_email} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FileBadge className="h-4 w-4 text-slate-600" />
            <CardTitle className="text-base">{t("documents")}</CardTitle>
          </div>
          <CardDescription>{t("documentsDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-0">
          <DocRow label={t("drugLicence")} s3Key={profile.drug_license_doc} />
          <DocRow label={t("gstCertificate")} s3Key={profile.gst_cert_doc} />
          <DocRow label={t("cinCertificate")} s3Key={profile.cin_doc_s3_key} />
        </CardContent>
      </Card>

      {profile.status === "APPROVED" && <LicenseRenewalCard profile={profile} />}
    </div>
  )
}
