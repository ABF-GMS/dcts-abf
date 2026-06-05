"use client"

import { useState } from "react"
import { toast } from "sonner"
import { CheckCircle2, XCircle, ExternalLink, RefreshCw, Building2, MapPin, Phone, FileBadge } from "lucide-react"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { useAuthStore } from "@/store/auth"
import { apiGet } from "@/lib/api"
import { LicenseRenewalCard } from "../_license-renewal"
import { NODE_TYPE_LABELS, type NodeType } from "@/types"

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
  if (!iso) return null
  const expiry = new Date(iso)
  if (Number.isNaN(expiry.getTime())) return null
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const exp = new Date(expiry)
  exp.setHours(0, 0, 0, 0)
  const days = Math.round((exp.getTime() - today.getTime()) / 86_400_000)

  let tone = "bg-emerald-100 text-emerald-700"
  let text = `${days} days remaining`
  if (days < 0) {
    tone = "bg-red-100 text-red-700"
    text = `Expired ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ago`
  } else if (days === 0) {
    tone = "bg-red-100 text-red-700"
    text = "Expires today"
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

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString("en-IN", {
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
      toast.error("Could not load document")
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
          View
        </button>
      )}
    </div>
  )
}

export default function ProfilePage() {
  const { profile } = useAuthStore()
  if (!profile) return null


  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold">Profile</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {NODE_TYPE_LABELS[profile.node_type as NodeType] ?? profile.node_type} ·{" "}
          {profile.ufid ?? <span className="italic">UFID pending approval</span>}
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-slate-600" />
            <CardTitle className="text-base">Firm information</CardTitle>
          </div>
          <CardDescription>Details submitted during registration</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
            <Field label="UFID" value={profile.ufid ?? "Pending approval"} />
            <Field label="Trade name" value={profile.trade_name} />
            <Field label="Legal name" value={profile.legal_name} />
            <Field label="Drug license no." value={profile.license_no} />
            <Field label="Issuing authority" value={profile.license_authority} />
            <Field
              label="License expiry"
              value={fmtDate(profile.license_validity)}
              hint={<LicenseExpiryBadge iso={profile.license_validity} />}
            />
            {profile.cin && <Field label="CIN" value={profile.cin} />}
            <Field label="GSTIN" value={profile.gstin} />
            <Field label="Registered on" value={fmtDate(profile.created_at)} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-slate-600" />
            <CardTitle className="text-base">Address</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
            <Field label="Address" value={profile.address} />
            <Field label="District" value={profile.district} />
            <Field label="State" value={profile.state} />
            <Field label="Pincode" value={profile.pincode} />
            {profile.police_station && (
              <Field label="Police station" value={profile.police_station} />
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Phone className="h-4 w-4 text-slate-600" />
            <CardTitle className="text-base">Contact</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
            <Field label="Contact person" value={profile.contact_name} />
            <Field label="Mobile" value={profile.contact_phone} />
            <Field label="Email" value={profile.contact_email} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FileBadge className="h-4 w-4 text-slate-600" />
            <CardTitle className="text-base">Documents</CardTitle>
          </div>
          <CardDescription>Verification documents on file</CardDescription>
        </CardHeader>
        <CardContent className="space-y-0">
          <DocRow label="Drug License" s3Key={profile.drug_license_doc} />
          <DocRow label="GST Certificate" s3Key={profile.gst_cert_doc} />
          <DocRow label="CIN Certificate" s3Key={profile.cin_doc_s3_key} />
        </CardContent>
      </Card>

      {profile.status === "APPROVED" && <LicenseRenewalCard profile={profile} />}
    </div>
  )
}
