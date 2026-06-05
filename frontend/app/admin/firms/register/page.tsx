"use client"

import { useState, useRef, useEffect } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useFieldArray, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { toast } from "sonner"
import axios from "axios"
import { Loader2, Shield, ChevronLeft, Upload, Check, Copy, Plus } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { api, apiGet, apiPost } from "@/lib/api"
import type { DistrictListResponse, GeographyDistrict } from "@/types"
import { NODE_TYPE_LABELS } from "@/types"

// ─── Schema ───────────────────────────────────────────────────────────────────

const schema = z.object({
  node_type: z.enum(["MANUFACTURER", "CF_AGENT", "WHOLESALER", "RETAILER"]),
  trade_name: z.string().min(2, "Required"),
  legal_name: z.string().min(2, "Required"),
  license_no: z.string().min(3, "Required"),
  license_authority: z.string().min(2, "Required"),
  license_validity: z.string().min(1, "Required"),
  // Optional at schema level (retailers have no CIN); required-for-company
  // enforced in onSubmit based on the selected node type.
  cin: z
    .string()
    .toUpperCase()
    .refine(
      (v) => v === "" || /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/.test(v),
      "Invalid CIN. Expected 21 chars, e.g. U17110MH2020PTC123456",
    ),
  gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, "Invalid GSTIN"),
  address: z.string().min(5, "Required"),
  district_id: z.string().min(1, "Select a district"),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, "Invalid pincode"),
  police_station: z.string().optional(),
  contact_name: z.string().min(2, "Required"),
  contact_phone: z.string().regex(/^[6-9][0-9]{9}$/, "Invalid mobile number"),
  contact_email: z.string().email("Invalid email"),
  initial_password: z.string().min(8, "Min 8 characters").regex(/[A-Z]/, "Needs uppercase").regex(/[0-9]/, "Needs digit"),
  additional_licenses: z.array(z.object({
    title: z.string().min(2, "Required"),
    license_no: z.string().min(2, "Required"),
    license_authority: z.string().optional(),
    license_validity: z.string().optional(),
  })).default([]),
})

type FormInput = z.input<typeof schema>
type FormValues = z.output<typeof schema>

// ─── File picker ──────────────────────────────────────────────────────────────

function FilePicker({ label, file, hasError, onChange }: {
  label: string
  file: File | null
  hasError?: boolean
  onChange: (f: File | null) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <button
        type="button"
        onClick={() => ref.current?.click()}
        className={`w-full border border-dashed rounded-lg px-4 py-3 flex items-center gap-3 text-sm hover:bg-slate-50 transition-colors ${hasError ? "border-destructive bg-red-50/50" : "border-border"}`}
      >
        {file
          ? <><Check className="h-4 w-4 text-green-600 shrink-0" /><span className="truncate">{file.name}</span></>
          : <><Upload className="h-4 w-4 text-muted-foreground shrink-0" /><span className="text-muted-foreground">Click to select</span></>}
      </button>
      <input ref={ref} type="file" accept="application/pdf,image/*" className="hidden"
        onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
    </div>
  )
}

// ─── Success card ─────────────────────────────────────────────────────────────

function SuccessCard({ ufid, email, password, onDone }: {
  ufid: string
  email: string
  password: string
  onDone: () => void
}) {
  const copy = (text: string) => { navigator.clipboard.writeText(text); toast.success("Copied") }
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Check className="h-4 w-4 text-green-600" />
            Firm registered and approved
          </CardTitle>
          <CardDescription>Share the credentials below with the firm. They will not be shown again.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg bg-green-50 border border-green-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">UFID</p>
                <p className="font-mono font-semibold">{ufid}</p>
              </div>
              <button onClick={() => copy(ufid)} className="text-muted-foreground hover:text-foreground">
                <Copy className="h-4 w-4" />
              </button>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Login email</p>
                <p className="text-sm font-medium">{email}</p>
              </div>
              <button onClick={() => copy(email)} className="text-muted-foreground hover:text-foreground">
                <Copy className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Initial password</p>
                <p className="text-sm font-medium font-mono">{password}</p>
              </div>
              <button onClick={() => copy(password)} className="text-muted-foreground hover:text-foreground">
                <Copy className="h-4 w-4" />
              </button>
            </div>
          </div>
          <Button className="w-full" onClick={onDone}>Back to dashboard</Button>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function InspectorRegisterPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [drugFile, setDrugFile] = useState<File | null>(null)
  const [gstFile, setGstFile] = useState<File | null>(null)
  const [cinFile, setCinFile] = useState<File | null>(null)
  const [licenseFiles, setLicenseFiles] = useState<(File | null)[]>([])
  const [premiseFiles, setPremiseFiles] = useState<File[]>([])
  const [docErrors, setDocErrors] = useState({ drug: false, gst: false, cin: false })
  const [licenseFileErrors, setLicenseFileErrors] = useState<boolean[]>([])
  const [success, setSuccess] = useState<{ ufid: string; email: string; password: string } | null>(null)
  const [districts, setDistricts] = useState<GeographyDistrict[]>([])

  useEffect(() => {
    apiGet<DistrictListResponse>("/v1/geography/districts?state=Punjab")
      .then((res) => setDistricts(res.items))
      .catch(() => setDistricts([]))
  }, [])

  const { register, handleSubmit, control, watch, setError, formState: { errors } } = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { node_type: "MANUFACTURER", additional_licenses: [] },
  })
  // CIN only applies to company-type firms; retailers register without one.
  const requiresCin = watch("node_type") !== "RETAILER"
  const { fields: licenseFields, append, remove } = useFieldArray({
    control,
    name: "additional_licenses",
  })

  const onSubmit = async (values: FormValues) => {
    const missingDrug = !drugFile
    const missingGst = !gstFile
    // CIN required only for company-type firms (MFR / C&F / Wholesaler).
    // Retailers register without a CIN. Backend re-validates.
    const missingCin = requiresCin && !cinFile
    setDocErrors({ drug: missingDrug, gst: missingGst, cin: missingCin })
    if (requiresCin && !values.cin) {
      setError("cin", { message: "CIN is required for company-type firms" })
    }
    const fileErrors = (values.additional_licenses ?? []).map((_, i) => !licenseFiles[i])
    setLicenseFileErrors(fileErrors)
    if (missingDrug || missingGst || missingCin || (requiresCin && !values.cin) || fileErrors.some(Boolean)) return

    setLoading(true)
    try {
      const upload = async (file: File, docType: string) => {
        const res = await api.post<{ success: boolean; data: { upload_url: string; s3_key: string } }>(
          "/v1/firms/documents/upload-url",
          { doc_type: docType, filename: file.name, content_type: file.type }
        )
        await axios.put(res.data.data.upload_url, file, { headers: { "Content-Type": file.type } })
        return res.data.data.s3_key
      }

      const [drugKey, gstKey, cinKey, ...restKeys] = await Promise.all([
        upload(drugFile!, "drug_license"),
        upload(gstFile!, "gst_cert"),
        cinFile ? upload(cinFile, "cin_cert") : Promise.resolve(null),
        ...licenseFiles.map((file) => upload(file as File, "additional_license")),
        ...premiseFiles.map((file) => upload(file, "premise_photo")),
      ])
      const licenseKeys = restKeys.slice(0, licenseFiles.length)
      const premiseKeys = restKeys.slice(licenseFiles.length)
      const additional_licenses = (values.additional_licenses ?? []).map((lic, i) => ({
        title: lic.title,
        license_no: lic.license_no,
        license_authority: lic.license_authority || null,
        license_validity: lic.license_validity || null,
        doc_s3_key: licenseKeys[i],
      }))
      const premise_photos = premiseKeys.map((s3_key, i) => ({
        s3_key,
        caption: `Premise photo ${i + 1}`,
      }))

      const result = await apiPost<{ ufid: string; cognito_username: string; initial_password: string }>(
        "/v1/inspector/firms",
        { ...values, drug_license_doc: drugKey, gst_cert_doc: gstKey, cin_doc_s3_key: cinKey, additional_licenses, premise_photos }
      )
      setSuccess({ ufid: result.ufid, email: result.cognito_username, password: result.initial_password })
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Registration failed")
    } finally {
      setLoading(false)
    }
  }

  if (success) {
    return (
      <SuccessCard
        ufid={success.ufid}
        email={success.email}
        password={success.password}
        onDone={() => router.push("/admin/nodes")}
      />
    )
  }

  const fe = errors as Record<string, { message?: string }>
  const licenseErrors = (errors.additional_licenses ?? []) as Array<{
    title?: { message?: string }
    license_no?: { message?: string }
  }>

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="w-full max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/admin/nodes" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ChevronLeft className="h-4 w-4" /> Back
          </Link>
          <Separator orientation="vertical" className="h-4" />
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5" />
            <span className="font-semibold">Register firm (Option B)</span>
          </div>
        </div>

        <p className="text-sm text-muted-foreground">
          Register a firm that applied in-person. The firm is immediately approved and a UFID is issued.
        </p>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
          {/* Type selector */}
          <Card>
            <CardHeader><CardTitle className="text-base">Firm type</CardTitle></CardHeader>
            <CardContent className="flex gap-3">
              {(["MANUFACTURER", "CF_AGENT", "WHOLESALER", "RETAILER"] as const).map((t) => (
                <label key={t} className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" value={t} {...register("node_type")} className="accent-slate-900" />
                  <span className="text-sm font-medium">{NODE_TYPE_LABELS[t]}</span>
                </label>
              ))}
            </CardContent>
          </Card>

          {/* Firm details */}
          <Card>
            <CardHeader><CardTitle className="text-base">Firm details</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { id: "trade_name", label: "Trade name *", placeholder: "Sun Pharma Punjab" },
                { id: "legal_name", label: "Legal name *", placeholder: "Sun Pharmaceutical Industries Ltd" },
                { id: "license_no", label: "Drug license no. *", placeholder: "PB/MFR/2024/001" },
                { id: "license_authority", label: "Issuing authority *", placeholder: "Punjab State Drug Controller" },
                { id: "gstin", label: "GSTIN *", placeholder: "03AABCU9603R1ZV", maxLength: 15 },
              ].map(({ id, label, placeholder, maxLength }) => (
                <div key={id} className="space-y-1.5">
                  <Label htmlFor={id}>{label}</Label>
                  <Input id={id} placeholder={placeholder} maxLength={maxLength} {...register(id as keyof FormValues)} />
                  {fe[id] && <p className="text-xs text-destructive">{fe[id].message}</p>}
                </div>
              ))}
              <div className="space-y-1.5">
                <Label htmlFor="license_validity">License expiry *</Label>
                <Input id="license_validity" type="date" {...register("license_validity")} />
                {fe.license_validity && <p className="text-xs text-destructive">{fe.license_validity.message}</p>}
              </div>
              {requiresCin && (
                <div className="space-y-1.5">
                  <Label htmlFor="cin">CIN *</Label>
                  <Input
                    id="cin"
                    placeholder="U17110MH2020PTC123456"
                    maxLength={21}
                    style={{ textTransform: "uppercase" }}
                    {...register("cin")}
                  />
                  <p className="text-xs text-muted-foreground">
                    21-char Company Identification Number
                  </p>
                  {fe.cin && <p className="text-xs text-destructive">{fe.cin.message}</p>}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Address */}
          <Card>
            <CardHeader><CardTitle className="text-base">Address</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="address">Full address *</Label>
                <Input id="address" placeholder="Plot 12, Industrial Area, Ludhiana" {...register("address")} />
                {fe.address && <p className="text-xs text-destructive">{fe.address.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="district_id">District *</Label>
                <select
                  id="district_id"
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  {...register("district_id")}
                  defaultValue=""
                >
                  <option value="" disabled>Select district…</option>
                  {districts.map((d) => (
                    <option key={d.district_id} value={d.district_id}>{d.name}</option>
                  ))}
                </select>
                {fe.district_id && <p className="text-xs text-destructive">{fe.district_id.message}</p>}
              </div>
              {[
                { id: "pincode", label: "Pincode *", placeholder: "141003", maxLength: 6 },
                { id: "police_station", label: "Police station", placeholder: "Division 3 (optional)" },
              ].map(({ id, label, placeholder, maxLength }) => (
                <div key={id} className="space-y-1.5">
                  <Label htmlFor={id}>{label}</Label>
                  <Input id={id} placeholder={placeholder} maxLength={maxLength} {...register(id as keyof FormValues)} />
                  {fe[id] && <p className="text-xs text-destructive">{fe[id].message}</p>}
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Contact */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Contact person</CardTitle>
              <CardDescription>This email will be the firm&apos;s login</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { id: "contact_name", label: "Full name *", placeholder: "Dilip Kumar" },
                { id: "contact_phone", label: "Mobile *", placeholder: "9988776655", maxLength: 10 },
                { id: "contact_email", label: "Email *", placeholder: "dilip@firm.com", type: "email" },
              ].map(({ id, label, placeholder, maxLength, type }) => (
                <div key={id} className="space-y-1.5">
                  <Label htmlFor={id}>{label}</Label>
                  <Input id={id} type={type} placeholder={placeholder} maxLength={maxLength} {...register(id as keyof FormValues)} />
                  {fe[id] && <p className="text-xs text-destructive">{fe[id].message}</p>}
                </div>
              ))}
              <div className="space-y-1.5">
                <Label htmlFor="initial_password">Initial password *</Label>
                <Input id="initial_password" type="text" placeholder="Hand this to the firm" {...register("initial_password")} />
                {fe.initial_password && <p className="text-xs text-destructive">{fe.initial_password.message}</p>}
                <p className="text-xs text-muted-foreground">Min 8 chars, 1 uppercase, 1 number</p>
              </div>
            </CardContent>
          </Card>

          {/* Documents */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Documents</CardTitle>
              <CardDescription>{requiresCin ? "All three required" : "Drug license and GST certificate required"}</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <FilePicker label="Drug License *" file={drugFile} hasError={docErrors.drug}
                  onChange={(f) => { setDrugFile(f); if (f) setDocErrors((e) => ({ ...e, drug: false })) }} />
                {docErrors.drug && <p className="text-xs text-destructive">Drug license is required</p>}
              </div>
              <div className="space-y-1">
                <FilePicker label="GST Certificate *" file={gstFile} hasError={docErrors.gst}
                  onChange={(f) => { setGstFile(f); if (f) setDocErrors((e) => ({ ...e, gst: false })) }} />
                {docErrors.gst && <p className="text-xs text-destructive">GST certificate is required</p>}
              </div>
              {requiresCin && (
                <div className="space-y-1 sm:col-span-2">
                  <FilePicker label="CIN Certificate *" file={cinFile} hasError={docErrors.cin}
                    onChange={(f) => { setCinFile(f); if (f) setDocErrors((e) => ({ ...e, cin: false })) }} />
                  {docErrors.cin && (
                    <p className="text-xs text-destructive">CIN certificate (Certificate of Incorporation) is required</p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">Additional licenses</CardTitle>
                  <CardDescription>Each license number maps to one proof document</CardDescription>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    append({ title: "", license_no: "", license_authority: "", license_validity: "" })
                    setLicenseFiles((files) => [...files, null])
                    setLicenseFileErrors((errs) => [...errs, false])
                  }}
                >
                  <Plus className="h-4 w-4 mr-1.5" /> Add
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {!licenseFields.length && (
                <p className="text-sm text-muted-foreground">No additional licenses added.</p>
              )}
              {licenseFields.map((field, idx) => (
                <div key={field.id} className="rounded-lg border p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">License {idx + 1}</p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        remove(idx)
                        setLicenseFiles((files) => files.filter((_, i) => i !== idx))
                        setLicenseFileErrors((errs) => errs.filter((_, i) => i !== idx))
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>Title *</Label>
                      <Input placeholder="FSSAI / Narcotics / Pollution" {...register(`additional_licenses.${idx}.title` as const)} />
                      {licenseErrors[idx]?.title && <p className="text-xs text-destructive">{licenseErrors[idx].title.message}</p>}
                    </div>
                    <div className="space-y-1.5">
                      <Label>License number *</Label>
                      <Input placeholder="License / registration number" {...register(`additional_licenses.${idx}.license_no` as const)} />
                      {licenseErrors[idx]?.license_no && <p className="text-xs text-destructive">{licenseErrors[idx].license_no.message}</p>}
                    </div>
                    <div className="space-y-1.5">
                      <Label>Issuing authority</Label>
                      <Input placeholder="Issuing authority" {...register(`additional_licenses.${idx}.license_authority` as const)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Validity</Label>
                      <Input type="date" {...register(`additional_licenses.${idx}.license_validity` as const)} />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <FilePicker
                        label="Proof document *"
                        file={licenseFiles[idx] ?? null}
                        hasError={licenseFileErrors[idx]}
                        onChange={(file) => {
                          setLicenseFiles((files) => {
                            const next = [...files]
                            next[idx] = file
                            return next
                          })
                          if (file) {
                            setLicenseFileErrors((errs) => {
                              const next = [...errs]
                              next[idx] = false
                              return next
                            })
                          }
                        }}
                      />
                      {licenseFileErrors[idx] && <p className="text-xs text-destructive">Proof document is required</p>}
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Physical premise photos</CardTitle>
              <CardDescription>Inspector-only verification photos</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => setPremiseFiles(Array.from(e.target.files ?? []))}
                className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-2 file:text-sm file:text-white"
              />
              {premiseFiles.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {premiseFiles.map((file) => (
                    <Badge key={`${file.name}-${file.size}`} variant="outline">{file.name}</Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Button type="submit" size="lg" className="w-full" disabled={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Register and approve
          </Button>
        </form>
      </div>
    </div>
  )
}
