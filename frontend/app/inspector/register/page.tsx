"use client"

import { useState, useRef } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { toast } from "sonner"
import axios from "axios"
import { Loader2, Shield, ChevronLeft, Upload, Check, Copy } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { api, apiPost } from "@/lib/api"

// ─── Schema ───────────────────────────────────────────────────────────────────

const schema = z.object({
  node_type: z.enum(["MANUFACTURER", "CF_AGENT"]),
  trade_name: z.string().min(2, "Required"),
  legal_name: z.string().min(2, "Required"),
  license_no: z.string().min(3, "Required"),
  license_authority: z.string().min(2, "Required"),
  license_validity: z.string().min(1, "Required"),
  cin: z
    .string()
    .toUpperCase()
    .regex(
      /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/,
      "Invalid CIN. Expected 21 chars, e.g. U17110MH2020PTC123456",
    ),
  gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, "Invalid GSTIN"),
  address: z.string().min(5, "Required"),
  district: z.string().min(2, "Required"),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, "Invalid pincode"),
  police_station: z.string().optional(),
  contact_name: z.string().min(2, "Required"),
  contact_phone: z.string().regex(/^[6-9][0-9]{9}$/, "Invalid mobile number"),
  contact_email: z.string().email("Invalid email"),
  initial_password: z.string().min(8, "Min 8 characters").regex(/[A-Z]/, "Needs uppercase").regex(/[0-9]/, "Needs digit"),
})

type FormValues = z.infer<typeof schema>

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
  const [docErrors, setDocErrors] = useState({ drug: false, gst: false })
  const [success, setSuccess] = useState<{ ufid: string; email: string; password: string } | null>(null)

  const { register, handleSubmit, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { node_type: "MANUFACTURER" },
  })

  const onSubmit = async (values: FormValues) => {
    const missingDrug = !drugFile
    const missingGst = !gstFile
    setDocErrors({ drug: missingDrug, gst: missingGst })
    if (missingDrug || missingGst) return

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

      const [drugKey, gstKey] = await Promise.all([
        upload(drugFile!, "drug_license"),
        upload(gstFile!, "gst_cert"),
      ])

      const result = await apiPost<{ ufid: string; cognito_username: string; initial_password: string }>(
        "/v1/inspector/firms",
        { ...values, drug_license_doc: drugKey, gst_cert_doc: gstKey }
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
        onDone={() => router.push("/inspector")}
      />
    )
  }

  const fe = errors as Record<string, { message?: string }>

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="w-full max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/inspector" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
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
              {(["MANUFACTURER", "CF_AGENT"] as const).map((t) => (
                <label key={t} className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" value={t} {...register("node_type")} className="accent-slate-900" />
                  <span className="text-sm font-medium">{t === "MANUFACTURER" ? "Manufacturer" : "C&F Agent"}</span>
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
              {[
                { id: "district", label: "District *", placeholder: "Ludhiana" },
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
              <CardDescription>This email will be the firm's login</CardDescription>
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
              <CardDescription>Both required</CardDescription>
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
