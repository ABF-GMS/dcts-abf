"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm, useFieldArray } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import axios from "axios"
import {
  Loader2, Shield, Upload, Check, CheckCircle2, XCircle, AlertCircle,
  ChevronLeft, RefreshCw, Plus, Trash2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { useAuthStore } from "@/store/auth"
import { api, apiGet, apiPut } from "@/lib/api"
import { INDIAN_STATES, DEFAULT_STATE } from "@/lib/states"
import type { DistrictListResponse, FirmProfile, GeographyDistrict, GstinVerificationStatus } from "@/types"

const CIN_REGEX = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/

// ─── Schema (same as sign-up minus password/email) ────────────────────────────

const additionalLicenseSchema = z.object({
  title: z.string().min(2, "Title is required"),
  license_no: z.string().min(2, "License number is required"),
  license_authority: z.string().optional(),
  license_validity: z.string().optional(),
})

const baseSchema = z.object({
  trade_name: z.string().min(2, "Trade name is required"),
  legal_name: z.string().min(2, "Legal name is required"),
  license_no: z.string().min(3, "License number is required"),
  license_authority: z.string().min(2, "Issuing authority is required"),
  license_validity: z.string().min(1, "License expiry date is required"),
  cin: z
    .string()
    .toUpperCase()
    .regex(CIN_REGEX, "Invalid CIN. Expected 21 chars, e.g. U17110MH2020PTC123456"),
  gstin: z
    .string()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, "Invalid GSTIN format"),
  address: z.string().min(5, "Address is required"),
  district_id: z.string().min(1, "Select a district"),
  state: z.string().min(2, "State is required"),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, "Invalid 6-digit pincode"),
  police_station: z.string().optional(),
  contact_name: z.string().min(2, "Contact person name is required"),
  contact_phone: z
    .string()
    .regex(/^[6-9][0-9]{9}$/, "Enter a valid 10-digit mobile number"),
  additional_licenses: z.array(additionalLicenseSchema).default([]),
})

type FormValues = z.infer<typeof baseSchema>

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface PresignedUrlResponse {
  upload_url: string
  s3_key: string
}

async function uploadDoc(
  file: File,
  docType: "drug_license" | "gst_cert" | "cin_cert" | "additional_license",
): Promise<string> {
  const res = await api.post<{ success: boolean; data: PresignedUrlResponse }>(
    "/v1/firms/documents/upload-url",
    { doc_type: docType, filename: file.name, content_type: file.type },
  )
  const { upload_url, s3_key } = res.data.data
  await axios.put(upload_url, file, { headers: { "Content-Type": file.type } })
  return s3_key
}

// ─── GSTIN inline check ───────────────────────────────────────────────────────

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/

type GstinCheckState =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "done"; status: GstinVerificationStatus; registeredName: string | null; notes: string | null }

async function checkGstin(gstin: string, legalName: string): Promise<GstinCheckState> {
  try {
    const params = new URLSearchParams({ gstin, legal_name: legalName })
    const data = await apiGet<{ status: GstinVerificationStatus; registered_name: string | null; notes: string | null }>(
      `/v1/firms/gstin-check?${params}`
    )
    return { state: "done", status: data.status, registeredName: data.registered_name, notes: data.notes }
  } catch {
    return { state: "done", status: "UNAVAILABLE", registeredName: null, notes: null }
  }
}

function GstinStatusHint({ check }: { check: GstinCheckState }) {
  if (check.state === "idle") return null
  if (check.state === "checking") return (
    <p className="text-xs text-muted-foreground flex items-center gap-1">
      <Loader2 className="h-3 w-3 animate-spin" /> Verifying GSTIN…
    </p>
  )
  const { status, registeredName, notes } = check
  if (status === "VERIFIED") return (
    <p className="text-xs text-green-700 flex items-center gap-1">
      <CheckCircle2 className="h-3.5 w-3.5" />
      {registeredName ? `Verified — ${registeredName}` : "GSTIN verified"}
    </p>
  )
  if (status === "MISMATCH") return (
    <p className="text-xs text-amber-700 flex items-center gap-1">
      <AlertCircle className="h-3.5 w-3.5" />
      Name mismatch — portal shows &quot;{registeredName}&quot;. Check your legal name.
    </p>
  )
  if (status === "INACTIVE") return (
    <p className="text-xs text-destructive flex items-center gap-1">
      <XCircle className="h-3.5 w-3.5" />
      {notes ?? "GSTIN is not active on GST portal"}
    </p>
  )
  if (status === "NOT_FOUND") return (
    <p className="text-xs text-destructive flex items-center gap-1">
      <XCircle className="h-3.5 w-3.5" />
      GSTIN not found on GST portal
    </p>
  )
  return null
}

// ─── File picker ──────────────────────────────────────────────────────────────

function FilePicker({
  label,
  currentKey,
  file,
  hasError,
  onChange,
}: {
  label?: string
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
      {label && <Label>{label}</Label>}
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
  const [cinDocFile, setCinDocFile] = useState<File | null>(null)
  const [docErrors, setDocErrors] = useState({ drugLicense: false, gstCert: false, cinDoc: false })
  const [gstinCheck, setGstinCheck] = useState<GstinCheckState>({ state: "idle" })

  // Per-license: replacement file (null = keep existing key on the row)
  const [licenseFiles, setLicenseFiles] = useState<(File | null)[]>([])
  const [existingLicenseKeys, setExistingLicenseKeys] = useState<(string | null)[]>([])
  const [licenseFileErrors, setLicenseFileErrors] = useState<boolean[]>([])

  const { data: profile, isLoading: profileLoading } = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
    enabled: isHydrated && !!accessToken,
  })

  const { data: districtsResp } = useQuery<DistrictListResponse>({
    queryKey: ["geo", "districts", "Punjab"],
    queryFn: () => apiGet<DistrictListResponse>("/v1/geography/districts?state=Punjab"),
    staleTime: 5 * 60_000,
  })
  const districts: GeographyDistrict[] = districtsResp?.items ?? []

  const isCF = profile?.node_type === "CF_AGENT"

  const {
    register,
    handleSubmit,
    reset,
    control,
    getValues,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(baseSchema),
    defaultValues: { additional_licenses: [], state: DEFAULT_STATE },
  })

  const { fields, append, remove } = useFieldArray({
    control,
    name: "additional_licenses",
  })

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
      cin: profile.cin ?? "",
      gstin: profile.gstin,
      address: profile.address,
      district_id: profile.district_id,
      state: profile.state ?? DEFAULT_STATE,
      pincode: profile.pincode,
      police_station: profile.police_station ?? "",
      contact_name: profile.contact_name,
      contact_phone: profile.contact_phone,
      additional_licenses: (profile.additional_licenses ?? []).map((l) => ({
        title: l.title,
        license_no: l.license_no,
        license_authority: l.license_authority ?? "",
        license_validity: l.license_validity?.slice(0, 10) ?? "",
      })),
    })
    setExistingLicenseKeys(
      (profile.additional_licenses ?? []).map((l) => l.doc_s3_key),
    )
    setLicenseFiles((profile.additional_licenses ?? []).map(() => null))
    setLicenseFileErrors((profile.additional_licenses ?? []).map(() => false))
  }, [profile, reset])

  const addLicense = () => {
    append({ title: "", license_no: "", license_authority: "", license_validity: "" })
    setLicenseFiles((s) => [...s, null])
    setExistingLicenseKeys((s) => [...s, null])
    setLicenseFileErrors((s) => [...s, false])
  }

  const removeLicense = (idx: number) => {
    remove(idx)
    setLicenseFiles((s) => s.filter((_, i) => i !== idx))
    setExistingLicenseKeys((s) => s.filter((_, i) => i !== idx))
    setLicenseFileErrors((s) => s.filter((_, i) => i !== idx))
  }

  const onSubmit = async (values: FormValues) => {
    if (!profile) return

    const missingDrug = !drugLicenseFile && !profile.drug_license_doc
    const missingGst = !gstCertFile && !profile.gst_cert_doc
    // CIN cert is required for company-type firms (MFR / CFA — currently the
    // only reapply-eligible roles). Reuse existing if firm already had one.
    const missingCin = !cinDocFile && !profile.cin_doc_s3_key
    setDocErrors({ drugLicense: missingDrug, gstCert: missingGst, cinDoc: missingCin })

    const fileErrors = (values.additional_licenses ?? []).map(
      (_, i) => !licenseFiles[i] && !existingLicenseKeys[i],
    )
    setLicenseFileErrors(fileErrors)

    if (missingDrug || missingGst || missingCin || fileErrors.some(Boolean)) return

    setLoading(true)
    try {
      const [drugKey, gstKey, cinKey] = await Promise.all([
        drugLicenseFile
          ? uploadDoc(drugLicenseFile, "drug_license")
          : Promise.resolve(profile.drug_license_doc!),
        gstCertFile
          ? uploadDoc(gstCertFile, "gst_cert")
          : Promise.resolve(profile.gst_cert_doc!),
        cinDocFile
          ? uploadDoc(cinDocFile, "cin_cert")
          : Promise.resolve(profile.cin_doc_s3_key!),
      ])

      const licenseKeys = await Promise.all(
        licenseFiles.map((f, i) =>
          f
            ? uploadDoc(f, "additional_license")
            : Promise.resolve(existingLicenseKeys[i] as string),
        ),
      )

      const additional_licenses = (values.additional_licenses ?? []).map(
        (lic, i) => ({
          title: lic.title,
          license_no: lic.license_no,
          license_authority: lic.license_authority || null,
          license_validity: lic.license_validity || null,
          doc_s3_key: licenseKeys[i],
        }),
      )

      await apiPut("/v1/firms/reapply", {
        ...values,
        node_type: profile.node_type,
        contact_email: "",
        drug_license_doc: drugKey,
        gst_cert_doc: gstKey,
        cin_doc_s3_key: cinKey,
        additional_licenses,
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
  const licenseErrors = (errors.additional_licenses ?? []) as Array<
    Record<string, { message?: string }>
  >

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

                <div className="space-y-1.5">
                  <Label htmlFor="cin">CIN *</Label>
                  <Input
                    id="cin"
                    placeholder="U17110MH2020PTC123456"
                    maxLength={21}
                    style={{ textTransform: "uppercase" }}
                    {...register("cin")}
                  />
                  {formErrors.cin && <p className="text-xs text-destructive">{formErrors.cin.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="gstin">GSTIN *</Label>
                  <Input
                    id="gstin"
                    maxLength={15}
                    style={{ textTransform: "uppercase" }}
                    {...register("gstin", {
                      onBlur: async (e) => {
                        const gstin = e.target.value.trim().toUpperCase()
                        const legalName = getValues("legal_name").trim()
                        if (!GSTIN_REGEX.test(gstin) || !legalName) return
                        setGstinCheck({ state: "checking" })
                        const result = await checkGstin(gstin, legalName)
                        setGstinCheck(result)
                      },
                    })}
                  />
                  {formErrors.gstin
                    ? <p className="text-xs text-destructive">{formErrors.gstin.message}</p>
                    : <GstinStatusHint check={gstinCheck} />
                  }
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
                  <Label htmlFor="district_id">District *</Label>
                  <select
                    id="district_id"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    {...register("district_id")}
                  >
                    <option value="" disabled>Select district…</option>
                    {districts.map((d) => (
                      <option key={d.district_id} value={d.district_id}>{d.name}</option>
                    ))}
                  </select>
                  {formErrors.district_id && <p className="text-xs text-destructive">{formErrors.district_id.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="state">State *</Label>
                  <select
                    id="state"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    {...register("state")}
                  >
                    {INDIAN_STATES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  {formErrors.state && <p className="text-xs text-destructive">{formErrors.state.message}</p>}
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
                <div className="space-y-1 sm:col-span-2">
                  <FilePicker
                    label="CIN Certificate *"
                    currentKey={profile?.cin_doc_s3_key}
                    file={cinDocFile}
                    hasError={docErrors.cinDoc}
                    onChange={(f) => {
                      setCinDocFile(f)
                      if (f) setDocErrors((e) => ({ ...e, cinDoc: false }))
                    }}
                  />
                  {docErrors.cinDoc && (
                    <p className="text-xs text-destructive">CIN certificate is required</p>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Additional licenses */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Additional licenses</CardTitle>
                <CardDescription>
                  FSSAI, narcotics, pollution, etc. — each license needs a title and a proof document.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {fields.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No additional licenses on file.
                  </p>
                )}

                {fields.map((field, idx) => (
                  <div
                    key={field.id}
                    className="rounded-lg border p-4 space-y-3 bg-slate-50/40"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium">License #{idx + 1}</p>
                      <button
                        type="button"
                        onClick={() => removeLicense(idx)}
                        className="text-destructive hover:text-destructive/80 inline-flex items-center gap-1 text-xs"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label>Title *</Label>
                        <Input
                          placeholder="FSSAI, Narcotics, Pollution NOC..."
                          {...register(`additional_licenses.${idx}.title` as const)}
                        />
                        {licenseErrors[idx]?.title && (
                          <p className="text-xs text-destructive">
                            {licenseErrors[idx].title.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Label>License number *</Label>
                        <Input
                          {...register(`additional_licenses.${idx}.license_no` as const)}
                        />
                        {licenseErrors[idx]?.license_no && (
                          <p className="text-xs text-destructive">
                            {licenseErrors[idx].license_no.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Label>Issuing authority</Label>
                        <Input
                          placeholder="Optional"
                          {...register(`additional_licenses.${idx}.license_authority` as const)}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>Expiry date</Label>
                        <Input
                          type="date"
                          {...register(`additional_licenses.${idx}.license_validity` as const)}
                        />
                      </div>

                      <div className="sm:col-span-2 space-y-1">
                        <Label>Proof document *</Label>
                        <FilePicker
                          currentKey={existingLicenseKeys[idx] ?? null}
                          file={licenseFiles[idx] ?? null}
                          hasError={licenseFileErrors[idx]}
                          onChange={(f) => {
                            setLicenseFiles((s) => {
                              const copy = [...s]
                              copy[idx] = f
                              return copy
                            })
                            if (f) {
                              setLicenseFileErrors((s) => {
                                const copy = [...s]
                                copy[idx] = false
                                return copy
                              })
                            }
                          }}
                        />
                        {licenseFileErrors[idx] && (
                          <p className="text-xs text-destructive">
                            Proof document is required
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addLicense}
                  className="w-full"
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add another license
                </Button>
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
