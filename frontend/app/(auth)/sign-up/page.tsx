"use client"

import { useState, useRef } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { toast } from "sonner"
import axios from "axios"
import {
  Loader2,
  Shield,
  Building2,
  Truck,
  Upload,
  Check,
  ChevronLeft,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { api, apiPost } from "@/lib/api"
import type { NodeType } from "@/types"

// ─── Schemas ─────────────────────────────────────────────────────────────────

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
  contact_email: z.string().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .regex(/[A-Z]/, "Must contain an uppercase letter")
    .regex(/[0-9]/, "Must contain a number"),
})

const manufacturerSchema = baseSchema
const cfAgentSchema = baseSchema.extend({
  xln_id: z.string().min(3, "XLN ID is required for C&F Agents"),
})

type ManufacturerValues = z.infer<typeof manufacturerSchema>
type CfAgentValues = z.infer<typeof cfAgentSchema>
type FormValues = ManufacturerValues | CfAgentValues

// ─── Helpers ─────────────────────────────────────────────────────────────────

interface PresignedUrlResponse {
  upload_url: string
  s3_key: string
  expires_in: number
}

async function uploadDoc(
  file: File,
  docType: "drug_license" | "gst_cert"
): Promise<string> {
  const res = await api.post<{ success: boolean; data: PresignedUrlResponse }>(
    "/v1/firms/documents/upload-url",
    { doc_type: docType, filename: file.name, content_type: file.type }
  )
  const { upload_url, s3_key } = res.data.data

  // PUT directly to S3 (presigned URL — no auth header needed)
  await axios.put(upload_url, file, {
    headers: { "Content-Type": file.type },
  })

  return s3_key
}

// ─── File picker component ────────────────────────────────────────────────────

function FilePicker({
  label,
  hint,
  onChange,
  file,
  hasError,
}: {
  label: string
  hint?: string
  onChange: (f: File | null) => void
  file: File | null
  hasError?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)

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
        ) : (
          <>
            <Upload className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="text-muted-foreground">{hint ?? "Click to select file"}</span>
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

// ─── Main page ────────────────────────────────────────────────────────────────

export default function SignUpPage() {
  const router = useRouter()
  const [step, setStep] = useState<1 | 2>(1)
  const [nodeType, setNodeType] = useState<NodeType | null>(null)
  const [loading, setLoading] = useState(false)
  const [drugLicenseFile, setDrugLicenseFile] = useState<File | null>(null)
  const [gstCertFile, setGstCertFile] = useState<File | null>(null)
  const [docErrors, setDocErrors] = useState({ drugLicense: false, gstCert: false })

  const isCF = nodeType === "CF_AGENT"
  const schema = isCF ? cfAgentSchema : manufacturerSchema

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
  })

  const onSubmit = async (values: FormValues) => {
    if (!nodeType) return

    // Validate documents before hitting the API
    const missingDrug = !drugLicenseFile
    const missingGst = !gstCertFile
    setDocErrors({ drugLicense: missingDrug, gstCert: missingGst })
    if (missingDrug || missingGst) return

    setLoading(true)
    try {
      // Upload docs in parallel
      const [drugLicenseKey, gstCertKey] = await Promise.all([
        uploadDoc(drugLicenseFile, "drug_license"),
        uploadDoc(gstCertFile, "gst_cert"),
      ])

      await apiPost("/v1/firms/register", {
        ...values,
        node_type: nodeType,
        xln_id: isCF ? (values as CfAgentValues).xln_id : null,
        drug_license_doc: drugLicenseKey,
        gst_cert_doc: gstCertKey,
      })

      toast.success("Registration submitted! Sign in to track your application.")
      router.push("/sign-in")
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Registration failed. Please try again."
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  // ── Step 1: Role picker ──────────────────────────────────────────────────

  if (step === 1) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center space-y-2">
            <div className="flex justify-center">
              <div className="w-12 h-12 rounded-xl bg-slate-900 flex items-center justify-center">
                <Shield className="w-6 h-6 text-white" />
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Register your firm</h1>
            <p className="text-sm text-muted-foreground">
              Select your firm type to get started
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => { setNodeType("MANUFACTURER"); setStep(2) }}
              className="flex flex-col items-center gap-3 border rounded-xl p-6 hover:border-slate-900 hover:bg-white transition-all group"
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 group-hover:bg-slate-900 flex items-center justify-center transition-colors">
                <Building2 className="w-5 h-5 text-slate-600 group-hover:text-white transition-colors" />
              </div>
              <div className="text-center">
                <p className="font-medium text-sm">Manufacturer</p>
                <p className="text-xs text-muted-foreground mt-0.5">Drug manufacturer in Punjab</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => { setNodeType("CF_AGENT"); setStep(2) }}
              className="flex flex-col items-center gap-3 border rounded-xl p-6 hover:border-slate-900 hover:bg-white transition-all group"
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 group-hover:bg-slate-900 flex items-center justify-center transition-colors">
                <Truck className="w-5 h-5 text-slate-600 group-hover:text-white transition-colors" />
              </div>
              <div className="text-center">
                <p className="font-medium text-sm">C&amp;F Agent</p>
                <p className="text-xs text-muted-foreground mt-0.5">Carrying &amp; forwarding agent</p>
              </div>
            </button>
          </div>

          <p className="text-center text-sm text-muted-foreground">
            Already registered?{" "}
            <Link href="/sign-in" className="font-medium text-slate-900 hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    )
  }

  // ── Step 2: Registration form ────────────────────────────────────────────

  const formErrors = errors as Record<string, { message?: string }>

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="w-full max-w-2xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setStep(1)}
            className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
            Back
          </button>
          <Separator orientation="vertical" className="h-4" />
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5" />
            <span className="font-semibold">DCTS Registration</span>
          </div>
          <Badge variant="secondary">
            {nodeType === "MANUFACTURER" ? "Manufacturer" : "C&F Agent"}
          </Badge>
        </div>

        <form onSubmit={handleSubmit(onSubmit)}>
          <div className="space-y-6">

            {/* Firm Details */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Firm details</CardTitle>
                <CardDescription>Legal and trade information about your firm</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="trade_name">Trade name *</Label>
                  <Input id="trade_name" placeholder="Sun Pharma Punjab" {...register("trade_name")} />
                  {formErrors.trade_name && <p className="text-xs text-destructive">{formErrors.trade_name.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="legal_name">Legal name *</Label>
                  <Input id="legal_name" placeholder="Sun Pharmaceutical Industries Ltd" {...register("legal_name")} />
                  {formErrors.legal_name && <p className="text-xs text-destructive">{formErrors.legal_name.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="license_no">Drug license number *</Label>
                  <Input id="license_no" placeholder="PB/MFR/2024/001" {...register("license_no")} />
                  {formErrors.license_no && <p className="text-xs text-destructive">{formErrors.license_no.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="license_authority">Issuing authority *</Label>
                  <Input id="license_authority" placeholder="Punjab State Drug Controller" {...register("license_authority")} />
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
                    <Input id="xln_id" placeholder="XLN123456" {...register("xln_id" as keyof FormValues)} />
                    {formErrors.xln_id && <p className="text-xs text-destructive">{formErrors.xln_id.message}</p>}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="gstin">GSTIN *</Label>
                  <Input id="gstin" placeholder="03AABCU9603R1ZV" maxLength={15} {...register("gstin")} />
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
                  <Input id="address" placeholder="Plot 12, Industrial Area, Ludhiana" {...register("address")} />
                  {formErrors.address && <p className="text-xs text-destructive">{formErrors.address.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="district">District *</Label>
                  <Input id="district" placeholder="Ludhiana" {...register("district")} />
                  {formErrors.district && <p className="text-xs text-destructive">{formErrors.district.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pincode">Pincode *</Label>
                  <Input id="pincode" placeholder="141003" maxLength={6} {...register("pincode")} />
                  {formErrors.pincode && <p className="text-xs text-destructive">{formErrors.pincode.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="police_station">Police station</Label>
                  <Input id="police_station" placeholder="Division 3 (optional)" {...register("police_station")} />
                </div>
              </CardContent>
            </Card>

            {/* Contact */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Contact person</CardTitle>
                <CardDescription>This will be your login email</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="contact_name">Full name *</Label>
                  <Input id="contact_name" placeholder="Dilip Kumar" {...register("contact_name")} />
                  {formErrors.contact_name && <p className="text-xs text-destructive">{formErrors.contact_name.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="contact_phone">Mobile number *</Label>
                  <Input id="contact_phone" placeholder="9988776655" maxLength={10} {...register("contact_phone")} />
                  {formErrors.contact_phone && <p className="text-xs text-destructive">{formErrors.contact_phone.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="contact_email">Email address *</Label>
                  <Input id="contact_email" type="email" placeholder="dilip@firm.com" {...register("contact_email")} />
                  {formErrors.contact_email && <p className="text-xs text-destructive">{formErrors.contact_email.message}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="password">Password *</Label>
                  <Input
                    id="password"
                    type="password"
                    placeholder="Min 8 chars, 1 uppercase, 1 number"
                    {...register("password")}
                  />
                  {formErrors.password && <p className="text-xs text-destructive">{formErrors.password.message}</p>}
                </div>
              </CardContent>
            </Card>

            {/* Documents */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Documents</CardTitle>
                <CardDescription>Both documents are required to submit your application</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <FilePicker
                    label="Drug License *"
                    hint="Upload drug license (PDF / image)"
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
                    hint="Upload GST certificate (PDF / image)"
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
                Submit registration
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                Your application will be reviewed by a Drug Inspector. You can sign in
                immediately to track its status.
              </p>
            </div>
          </div>
        </form>

        <p className="text-center text-sm text-muted-foreground pb-6">
          Already registered?{" "}
          <Link href="/sign-in" className="font-medium text-slate-900 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  )
}
