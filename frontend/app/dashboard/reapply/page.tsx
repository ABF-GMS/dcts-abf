"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import axios from "axios"
import {
  Loader2, Shield, Upload, Check, ChevronLeft, RefreshCw,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { useAuthStore } from "@/store/auth"
import { api, apiGet, apiPut } from "@/lib/api"
import type { FirmProfile } from "@/types"

// ─── Schema (same as sign-up minus password/email) ────────────────────────────

const baseSchema = z.object({
  trade_name: z.string().min(2, "Trade name is required"),
  legal_name: z.string().min(2, "Legal name is required"),
  license_no: z.string().min(3, "License number is required"),
  license_authority: z.string().min(2, "Issuing authority is required"),
  license_validity: z.string().min(1, "License expiry date is required"),
  gstin: z
    .string()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, "Invalid GSTIN format"),
  address: z.string().min(5, "Address is required"),
  district: z.string().min(2, "District is required"),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, "Invalid 6-digit pincode"),
  police_station: z.string().optional(),
  contact_name: z.string().min(2, "Contact person name is required"),
  contact_phone: z
    .string()
    .regex(/^[6-9][0-9]{9}$/, "Enter a valid 10-digit mobile number"),
})

const cfAgentSchema = baseSchema.extend({
  xln_id: z.string().min(3, "XLN ID is required for C&F Agents"),
})

type BaseValues = z.infer<typeof baseSchema>
type CfAgentValues = z.infer<typeof cfAgentSchema>
type FormValues = BaseValues | CfAgentValues

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface PresignedUrlResponse {
  upload_url: string
  s3_key: string
}

async function uploadDoc(file: File, docType: "drug_license" | "gst_cert"): Promise<string> {
  const res = await api.post<{ success: boolean; data: PresignedUrlResponse }>(
    "/v1/firms/documents/upload-url",
    { doc_type: docType, filename: file.name, content_type: file.type },
  )
  const { upload_url, s3_key } = res.data.data
  await axios.put(upload_url, file, { headers: { "Content-Type": file.type } })
  return s3_key
}

// ─── File picker ──────────────────────────────────────────────────────────────

function FilePicker({
  label,
  currentKey,
  file,
  hasError,
  onChange,
}: {
  label: string
  currentKey?: string | null
  file: File | null
  hasError?: boolean
  onChange: (f: File | null) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  const hint = currentKey
    ? "Already uploaded — click to replace"
    : "Click to select file (PDF / image)"

  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <button
        type="button"
        onClick={() => ref.current?.click()}
        className={`w-full border border-dashed rounded-lg px-4 py-3 flex items-center gap-3 text-sm hover:bg-slate-50 transition-colors ${
          hasError ? "border-destructive bg-red-50/50" : "border-border"
        }`}
      >
        {file ? (
          <>
            <Check className="h-4 w-4 text-green-600 shrink-0" />
            <span className="truncate text-foreground">{file.name}</span>
          </>
        ) : currentKey ? (
          <>
            <Check className="h-4 w-4 text-green-600 shrink-0" />
            <span className="text-muted-foreground">{hint}</span>
          </>
        ) : (
          <>
            <Upload className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="text-muted-foreground">{hint}</span>
          </>
        )}
      </button>
      <input
        ref={ref}
        type="file"
        accept="application/pdf,image/*"
        className="hidden"
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ReapplyPage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { accessToken, isHydrated } = useAuthStore()

  const [loading, setLoading] = useState(false)
  const [drugLicenseFile, setDrugLicenseFile] = useState<File | null>(null)
  const [gstCertFile, setGstCertFile] = useState<File | null>(null)
  const [docErrors, setDocErrors] = useState({ drugLicense: false, gstCert: false })

  const { data: profile, isLoading: profileLoading } = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
    enabled: isHydrated && !!accessToken,
  })

  const isCF = profile?.node_type === "CF_AGENT"
  const schema = isCF ? cfAgentSchema : baseSchema

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema) })

  // Redirect away if not rejected
  useEffect(() => {
    if (profile && profile.status !== "REJECTED") {
      router.replace("/dashboard")
    }
  }, [profile, router])

  // Pre-fill form once profile loads
  useEffect(() => {
    if (!profile) return
    reset({
      trade_name: profile.trade_name,
      legal_name: profile.legal_name,
      license_no: profile.license_no,
      license_authority: profile.license_authority,
      license_validity: profile.license_validity?.slice(0, 10) ?? "",
      gstin: profile.gstin,
      address: profile.address,
      district: profile.district,
      pincode: profile.pincode,
      police_station: profile.police_station ?? "",
      contact_name: profile.contact_name,
      contact_phone: profile.contact_phone,
      ...(isCF && profile.xln_id ? { xln_id: profile.xln_id } : {}),
    } as FormValues)
  }, [profile, isCF, reset])

  const onSubmit = async (values: FormValues) => {
    if (!profile) return

    // Documents: use existing key if no new file was chosen
    const missingDrug = !drugLicenseFile && !profile.drug_license_doc
    const missingGst = !gstCertFile && !profile.gst_cert_doc
    setDocErrors({ drugLicense: missingDrug, gstCert: missingGst })
    if (missingDrug || missingGst) return

    setLoading(true)
    try {
      const [drugKey, gstKey] = await Promise.all([
        drugLicenseFile
          ? uploadDoc(drugLicenseFile, "drug_license")
          : Promise.resolve(profile.drug_license_doc!),
        gstCertFile
          ? uploadDoc(gstCertFile, "gst_cert")
          : Promise.resolve(profile.gst_cert_doc!),
      ])

      await apiPut("/v1/firms/reapply", {
        ...values,
        node_type: profile.node_type,
        xln_id: isCF ? (values as CfAgentValues).xln_id : null,
        contact_email: "",        // ignored by backend — email is fixed
        drug_license_doc: drugKey,
        gst_cert_doc: gstKey,
      })

      queryClient.invalidateQueries({ queryKey: ["firm-profile"] })
      toast.success("Reapplication submitted! Your updated application is under review.")
      router.push("/dashboard")
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Reapplication failed. Please try again."
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  if (!isHydrated || profileLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const formErrors = errors as Record<string, { message?: string }>

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="w-full max-w-2xl mx-auto space-y-6">

        {/* Header */}
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard"
            className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
            Back to dashboard
          </Link>
          <Separator orientation="vertical" className="h-4" />
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5" />
            <span className="font-semibold">Reapply — DCTS</span>
          </div>
          <Badge variant="secondary">
            {isCF ? "C&F Agent" : "Manufacturer"}
          </Badge>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Update your details below and resubmit. Your email address cannot be changed.
          Documents already on file are kept unless you upload a replacement.
        </div>

        <form onSubmit={handleSubmit(onSubmit)}>
          <div className="space-y-6">

            {/* Firm details */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Firm details</CardTitle>
                <CardDescription>Legal and trade information about your firm</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="trade_name">Trade name *</Label>
                  <Input id="trade_name" {...register("trade_name")} />
                  {formErrors.trade_name && <p className="text-xs text-destructive">{formErrors.trade_name.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="legal_name">Legal name *</Label>
                  <Input id="legal_name" {...register("legal_name")} />
                  {formErrors.legal_name && <p className="text-xs text-destructive">{formErrors.legal_name.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="license_no">Drug license number *</Label>
                  <Input id="license_no" {...register("license_no")} />
                  {formErrors.license_no && <p className="text-xs text-destructive">{formErrors.license_no.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="license_authority">Issuing authority *</Label>
                  <Input id="license_authority" {...register("license_authority")} />
                  {formErrors.license_authority && <p className="text-xs text-destructive">{formErrors.license_authority.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="license_validity">License expiry date *</Label>
                  <Input id="license_validity" type="date" {...register("license_validity")} />
                  {formErrors.license_validity && <p className="text-xs text-destructive">{formErrors.license_validity.message}</p>}
                </div>

                {isCF && (
                  <div className="space-y-1.5">
                    <Label htmlFor="xln_id">XLN ID *</Label>
                    <Input id="xln_id" {...register("xln_id" as keyof FormValues)} />
                    {formErrors.xln_id && <p className="text-xs text-destructive">{formErrors.xln_id.message}</p>}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="gstin">GSTIN *</Label>
                  <Input id="gstin" maxLength={15} {...register("gstin")} />
                  {formErrors.gstin && <p className="text-xs text-destructive">{formErrors.gstin.message}</p>}
                </div>
              </CardContent>
            </Card>

            {/* Address */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Address</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2 space-y-1.5">
                  <Label htmlFor="address">Full address *</Label>
                  <Input id="address" {...register("address")} />
                  {formErrors.address && <p className="text-xs text-destructive">{formErrors.address.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="district">District *</Label>
                  <Input id="district" {...register("district")} />
                  {formErrors.district && <p className="text-xs text-destructive">{formErrors.district.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pincode">Pincode *</Label>
                  <Input id="pincode" maxLength={6} {...register("pincode")} />
                  {formErrors.pincode && <p className="text-xs text-destructive">{formErrors.pincode.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="police_station">Police station</Label>
                  <Input id="police_station" {...register("police_station")} />
                </div>
              </CardContent>
            </Card>

            {/* Contact */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Contact person</CardTitle>
                <CardDescription>Email address is fixed and cannot be changed</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="contact_name">Full name *</Label>
                  <Input id="contact_name" {...register("contact_name")} />
                  {formErrors.contact_name && <p className="text-xs text-destructive">{formErrors.contact_name.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="contact_phone">Mobile number *</Label>
                  <Input id="contact_phone" maxLength={10} {...register("contact_phone")} />
                  {formErrors.contact_phone && <p className="text-xs text-destructive">{formErrors.contact_phone.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label>Email address</Label>
                  <Input value={profile?.contact_email ?? ""} disabled className="bg-slate-50 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>

            {/* Documents */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Documents</CardTitle>
                <CardDescription>Leave unchanged to keep existing documents on file</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <FilePicker
                    label="Drug License *"
                    currentKey={profile?.drug_license_doc}
                    file={drugLicenseFile}
                    hasError={docErrors.drugLicense}
                    onChange={(f) => {
                      setDrugLicenseFile(f)
                      if (f) setDocErrors((e) => ({ ...e, drugLicense: false }))
                    }}
                  />
                  {docErrors.drugLicense && (
                    <p className="text-xs text-destructive">Drug license is required</p>
                  )}
                </div>
                <div className="space-y-1">
                  <FilePicker
                    label="GST Certificate *"
                    currentKey={profile?.gst_cert_doc}
                    file={gstCertFile}
                    hasError={docErrors.gstCert}
                    onChange={(f) => {
                      setGstCertFile(f)
                      if (f) setDocErrors((e) => ({ ...e, gstCert: false }))
                    }}
                  />
                  {docErrors.gstCert && (
                    <p className="text-xs text-destructive">GST certificate is required</p>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Submit */}
            <div className="flex flex-col gap-3">
              <Button type="submit" size="lg" disabled={loading} className="w-full">
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Submit reapplication
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
