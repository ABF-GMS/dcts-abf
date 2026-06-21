"use client"

import { useState, useRef, useEffect } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm, useFieldArray } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { toast } from "sonner"
import axios from "axios"
import {
  Loader2,
  Shield,
  Building2,
  Truck,
  Warehouse,
  Store,
  Hospital,
  HeartPulse,
  Upload,
  Check,
  CheckCircle2,
  XCircle,
  AlertCircle,
  ChevronLeft,
  Plus,
  Trash2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { api, apiGet, apiPost } from "@/lib/api"
import { INDIAN_STATES, DEFAULT_STATE } from "@/lib/states"
import type { DistrictListResponse, GeographyDistrict, GstinVerificationStatus, NodeType } from "@/types"
import { DOSAGE_FORMS, NODE_TYPE_LABELS, STRENGTH_UNITS } from "@/types"

// CIN format: U17110MH2020PTC123456 (21 chars)
const CIN_REGEX = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/

// ─── Schemas ─────────────────────────────────────────────────────────────────

const additionalLicenseSchema = z.object({
  title: z.string().min(2, "Title is required (e.g. FSSAI, Narcotics)"),
  license_no: z.string().min(2, "License number is required"),
  license_authority: z.string().optional(),
  license_validity: z.string().optional(),
})

const formulationSkuSchema = z.object({
  dosage_form: z.string().min(1, "Pick a dosage form"),
  strength_value: z.string().min(1, "Strength is required"),
  strength_unit: z.string().min(1, "Pick a unit"),
})

const formulationSchema = z.object({
  drug_code: z.string().min(1, "Pick a molecule"),
  xln_id: z
    .string()
    .min(3, "XLN ID is required")
    .regex(/^[A-Z0-9\-/_]{3,100}$/i,
      "Allowed: A–Z, 0–9, '-', '/', '_'; 3–100 chars."),
  doc_expires_at: z.string().min(1, "Document expiry is required"),
  skus: z.array(formulationSkuSchema).optional(),
})

const baseSchema = z.object({
  trade_name: z.string().min(2, "Trade name is required"),
  legal_name: z.string().min(2, "Legal name is required"),
  license_no: z.string().min(3, "License number is required"),
  license_authority: z.string().min(2, "Issuing authority is required"),
  license_validity: z.string().min(1, "License expiry date is required"),
  // Optional at the schema level (retailers/hospitals have no CIN). Required-
  // for-company enforcement happens in onSubmit based on the selected role.
  cin: z
    .string()
    .toUpperCase()
    .refine(
      (v) => v === "" || CIN_REGEX.test(v),
      "Invalid CIN. Expected 21 chars, e.g. U17110MH2020PTC123456",
    ),
  // Optional at the schema level — healthcare establishments (hospital /
  // de-addiction centre) are GST-exempt. Required-for-trade-firm enforcement
  // happens in onSubmit based on the selected role. Backend re-validates.
  gstin: z
    .string()
    .refine(
      (v) => v === "" || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(v),
      "Invalid GSTIN format",
    ),
  address: z.string().min(5, "Address is required"),
  district_id: z.string().min(1, "Select a district"),
  state: z.string().min(2, "State is required"),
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
  additional_licenses: z.array(additionalLicenseSchema).optional(),
  formulations: z.array(formulationSchema).optional(),
  drug_authorizations: z.array(z.object({
    drug_code: z.string().min(1, "Select a drug"),
    doc_expires_at: z.string().min(1, "Expiry is required"),
  })).optional(),
})

type FormValues = z.infer<typeof baseSchema>

// ─── Helpers ─────────────────────────────────────────────────────────────────

interface PresignedUrlResponse {
  upload_url: string
  s3_key: string
  expires_in: number
}

async function uploadDoc(
  file: File,
  docType:
    | "drug_license"
    | "gst_cert"
    | "cin_cert"
    | "additional_license"
    | "mfr_formulation_doc"
    | "firm_drug_auth"
): Promise<string> {
  const res = await api.post<{ success: boolean; data: PresignedUrlResponse }>(
    "/v1/firms/documents/upload-url",
    { doc_type: docType, filename: file.name, content_type: file.type }
  )
  const { upload_url, s3_key } = res.data.data

  await axios.put(upload_url, file, {
    headers: { "Content-Type": file.type },
  })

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
  // UNAVAILABLE or PENDING — show nothing, don't alarm the user
  return null
}

// ─── File picker component ────────────────────────────────────────────────────

function FilePicker({
  label,
  hint,
  onChange,
  file,
  hasError,
}: {
  label?: string
  hint?: string
  onChange: (f: File | null) => void
  file: File | null
  hasError?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)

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

// ─── Per-molecule (formulation) row ─────────────────────────────────────────

// Typed with `any` for register/control because the parent's FormValues is
// inferred locally; pulling that type up here would create circular imports.
// The fields are still typed via the inline `register(...)` calls.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RhfRegister = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RhfControl = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RhfErrors = any

function FormulationRow({
  idx, products, file, fileError, onFileChange, onRemove,
  register, control, formErrors,
}: {
  idx: number
  products: { drug_code: string; generic_name: string; schedule_class: string }[]
  file: File | null
  fileError: boolean
  onFileChange: (f: File | null) => void
  onRemove: () => void
  register: RhfRegister
  control: RhfControl
  formErrors: RhfErrors
}) {
  const { fields, append, remove } = useFieldArray({
    control,
    name: `formulations.${idx}.skus`,
  })
  const rowErrors = formErrors?.formulations?.[idx] ?? {}

  return (
    <div className="rounded-lg border p-4 space-y-3 bg-slate-50/40">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Molecule #{idx + 1}</p>
        <button
          type="button"
          onClick={onRemove}
          className="text-destructive hover:text-destructive/80 inline-flex items-center gap-1 text-xs"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Remove
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Molecule *</Label>
          <select
            {...register(`formulations.${idx}.drug_code` as const)}
            className="w-full h-9 px-3 border border-input rounded-md text-sm bg-background"
            defaultValue=""
          >
            <option value="" disabled>Pick a molecule…</option>
            {products.map((p) => (
              <option key={p.drug_code} value={p.drug_code}>
                {p.generic_name} · Sched {p.schedule_class}
              </option>
            ))}
          </select>
          {rowErrors.drug_code && (
            <p className="text-xs text-destructive">{rowErrors.drug_code.message}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label>XLN ID *</Label>
          <Input
            placeholder="e.g. FZR287-NB"
            style={{ textTransform: "uppercase" }}
            {...register(`formulations.${idx}.xln_id` as const)}
          />
          {rowErrors.xln_id && (
            <p className="text-xs text-destructive">{rowErrors.xln_id.message}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label>Document expiry *</Label>
          <Input
            type="date"
            {...register(`formulations.${idx}.doc_expires_at` as const)}
          />
          {rowErrors.doc_expires_at && (
            <p className="text-xs text-destructive">{rowErrors.doc_expires_at.message}</p>
          )}
        </div>

        <div className="space-y-1.5 sm:col-span-1">
          <Label>Drug document *</Label>
          <FilePicker
            hint="Upload the XLN approval certificate (PDF / image)"
            file={file}
            hasError={fileError}
            onChange={onFileChange}
          />
          {fileError && (
            <p className="text-xs text-destructive">
              Drug document is required for this molecule
            </p>
          )}
        </div>

        <div className="sm:col-span-2 space-y-2 pt-2 border-t border-slate-200/70">
          <div className="flex items-center justify-between">
            <Label className="text-xs uppercase tracking-wide text-muted-foreground">
              SKUs (dosage + strength)
            </Label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                append({ dosage_form: "TABLET", strength_value: "", strength_unit: "MG" })
              }
              className="h-7 px-2 text-xs"
            >
              <Plus className="h-3 w-3 mr-1" />
              Add SKU
            </Button>
          </div>
          {fields.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No SKUs yet — you can also add them later.
            </p>
          ) : (
            <div className="space-y-2">
              {fields.map((sku, sIdx) => (
                <div
                  key={sku.id}
                  className="grid grid-cols-12 gap-2 items-end"
                >
                  <div className="col-span-4">
                    <Label className="text-[11px]">Dosage form</Label>
                    <select
                      {...register(
                        `formulations.${idx}.skus.${sIdx}.dosage_form` as const,
                      )}
                      className="w-full h-9 px-2 border border-input rounded-md text-xs bg-background"
                    >
                      {DOSAGE_FORMS.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-4">
                    <Label className="text-[11px]">Strength</Label>
                    <Input
                      type="number"
                      step="0.0001"
                      min={0}
                      className="h-9 text-xs"
                      {...register(
                        `formulations.${idx}.skus.${sIdx}.strength_value` as const,
                      )}
                    />
                  </div>
                  <div className="col-span-3">
                    <Label className="text-[11px]">Unit</Label>
                    <select
                      {...register(
                        `formulations.${idx}.skus.${sIdx}.strength_unit` as const,
                      )}
                      className="w-full h-9 px-2 border border-input rounded-md text-xs bg-background"
                    >
                      {STRENGTH_UNITS.map((u) => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => remove(sIdx)}
                      className="h-9 w-9 p-0 text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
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
  const [cinDocFile, setCinDocFile] = useState<File | null>(null)
  const [docErrors, setDocErrors] = useState({ drugLicense: false, gstCert: false, cinDoc: false })
  const [licenseFiles, setLicenseFiles] = useState<(File | null)[]>([])
  const [licenseFileErrors, setLicenseFileErrors] = useState<boolean[]>([])
  const [gstinCheck, setGstinCheck] = useState<GstinCheckState>({ state: "idle" })
  const [districts, setDistricts] = useState<GeographyDistrict[]>([])
  const [products, setProducts] = useState<
    { drug_code: string; generic_name: string; schedule_class: string }[]
  >([])
  const [formulationFiles, setFormulationFiles] = useState<(File | null)[]>([])
  const [formulationFileErrors, setFormulationFileErrors] = useState<boolean[]>([])
  const [authFiles, setAuthFiles] = useState<(File | null)[]>([])
  const [authFileErrors, setAuthFileErrors] = useState<boolean[]>([])

  useEffect(() => {
    apiGet<DistrictListResponse>("/v1/geography/districts?state=Punjab")
      .then((res) => setDistricts(res.items))
      .catch(() => setDistricts([]))
    apiGet<{ drug_code: string; generic_name: string; schedule_class: string }[]>(
      "/v1/products",
    )
      .then(setProducts)
      .catch(() => setProducts([]))
  }, [])

  const isMfr = nodeType === "MANUFACTURER"
  const isWholesaler = nodeType === "WHOLESALER"
  const isRetailer = nodeType === "RETAILER"
  const isHospital = nodeType === "HOSPITAL"
  const isDeAddiction = nodeType === "DE_ADDICTION_CENTER"
  // Healthcare establishments (retailer-outbound destinations) register through
  // the same flow but with a different document set.
  const isHealthcare = isHospital || isDeAddiction
  const isReseller = isWholesaler || isRetailer
  // CIN (Certificate of Incorporation) only applies to company-type firms.
  // Retailers and healthcare establishments register as individuals /
  // proprietorships / trusts — no CIN.
  const requiresCin = !isRetailer && !isHealthcare
  // GST is mandatory for trade firms; healthcare establishments are GST-exempt.
  const requiresGst = !isHealthcare
  // Establishment licences the healthcare types must attach (min count + hint).
  const minAdditionalLicenses = isHospital ? 1 : isDeAddiction ? 2 : 0
  const roleLabel = nodeType ? (NODE_TYPE_LABELS[nodeType] ?? "Firm") : "Firm"

  const {
    register,
    handleSubmit,
    control,
    getValues,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(baseSchema),
    defaultValues: { additional_licenses: [], formulations: [], drug_authorizations: [], state: DEFAULT_STATE },
  })

  const { fields, append, remove } = useFieldArray({
    control,
    name: "additional_licenses",
  })

  const {
    fields: formulationFields,
    append: appendFormulation,
    remove: removeFormulation,
  } = useFieldArray({ control, name: "formulations" })

  const addFormulation = () => {
    appendFormulation({ drug_code: "", xln_id: "", doc_expires_at: "", skus: [] })
    setFormulationFiles((s) => [...s, null])
    setFormulationFileErrors((s) => [...s, false])
  }

  const dropFormulation = (idx: number) => {
    removeFormulation(idx)
    setFormulationFiles((s) => s.filter((_, i) => i !== idx))
    setFormulationFileErrors((s) => s.filter((_, i) => i !== idx))
  }

  const {
    fields: authFields,
    append: appendAuth,
    remove: removeAuth,
  } = useFieldArray({ control, name: "drug_authorizations" })

  const addAuth = () => {
    appendAuth({ drug_code: "", doc_expires_at: "" })
    setAuthFiles((s) => [...s, null])
    setAuthFileErrors((s) => [...s, false])
  }

  const dropAuth = (idx: number) => {
    removeAuth(idx)
    setAuthFiles((s) => s.filter((_, i) => i !== idx))
    setAuthFileErrors((s) => s.filter((_, i) => i !== idx))
  }

  const addLicense = () => {
    append({ title: "", license_no: "", license_authority: "", license_validity: "" })
    setLicenseFiles((s) => [...s, null])
    setLicenseFileErrors((s) => [...s, false])
  }

  const removeLicense = (idx: number) => {
    remove(idx)
    setLicenseFiles((s) => s.filter((_, i) => i !== idx))
    setLicenseFileErrors((s) => s.filter((_, i) => i !== idx))
  }

  const onSubmit = async (values: FormValues) => {
    if (!nodeType) return

    const missingDrug = !drugLicenseFile
    // GST cert + number required only for trade firms. Healthcare
    // establishments are GST-exempt. Backend re-validates.
    const missingGst = requiresGst && !gstCertFile
    // CIN cert + number required only for company-type firms (MFR / C&F /
    // Wholesaler). Retailers and healthcare firms register without a CIN.
    const missingCin = requiresCin && !cinDocFile
    setDocErrors({ drugLicense: missingDrug, gstCert: missingGst, cinDoc: missingCin })

    if (requiresCin && !values.cin) {
      setError("cin", { message: "CIN is required for company-type firms" })
    }
    if (requiresGst && !values.gstin) {
      setError("gstin", { message: "GSTIN is required for this firm type" })
    }

    // Healthcare establishments must attach their establishment licences.
    const missingHealthcareLicenses =
      (values.additional_licenses ?? []).length < minAdditionalLicenses

    const fileErrors = (values.additional_licenses ?? []).map(
      (_, i) => !licenseFiles[i],
    )
    setLicenseFileErrors(fileErrors)

    const formulationFileErrs = isMfr
      ? (values.formulations ?? []).map((_, i) => !formulationFiles[i])
      : []
    setFormulationFileErrors(formulationFileErrs)

    const authFileErrs = isReseller
      ? (values.drug_authorizations ?? []).map((_, i) => !authFiles[i])
      : []
    setAuthFileErrors(authFileErrs)

    if (
      missingDrug ||
      missingGst ||
      missingCin ||
      missingHealthcareLicenses ||
      (requiresCin && !values.cin) ||
      (requiresGst && !values.gstin) ||
      fileErrors.some(Boolean) ||
      formulationFileErrs.some(Boolean) ||
      authFileErrs.some(Boolean)
    ) {
      if (missingHealthcareLicenses) {
        toast.error(
          isHospital
            ? "Attach your hospital registration certificate under Additional licences."
            : "Attach your establishment registration and NDPS/narcotics authorization under Additional licences.",
        )
      }
      return
    }

    setLoading(true)
    try {
      const formulationsForUpload = isMfr ? (values.formulations ?? []) : []
      const authsForUpload = isReseller ? (values.drug_authorizations ?? []) : []
      const [
        drugLicenseKey,
        gstCertKey,
        cinDocKey,
        ...rest
      ] = await Promise.all([
        uploadDoc(drugLicenseFile, "drug_license"),
        gstCertFile ? uploadDoc(gstCertFile, "gst_cert") : Promise.resolve(null),
        cinDocFile ? uploadDoc(cinDocFile, "cin_cert") : Promise.resolve(null),
        ...licenseFiles.map((f) => uploadDoc(f as File, "additional_license")),
        ...formulationFiles
          .slice(0, formulationsForUpload.length)
          .map((f) => uploadDoc(f as File, "mfr_formulation_doc")),
        ...authFiles
          .slice(0, authsForUpload.length)
          .map((f) => uploadDoc(f as File, "firm_drug_auth")),
      ])
      // rest = [...licenseKeys, ...formulationKeys, ...authKeys] in that order.
      const licenseKeys = rest.slice(0, licenseFiles.length)
      const formulationKeys = rest.slice(
        licenseFiles.length,
        licenseFiles.length + formulationsForUpload.length,
      )
      const authKeys = rest.slice(licenseFiles.length + formulationsForUpload.length)

      const additional_licenses = (values.additional_licenses ?? []).map(
        (lic, i) => ({
          title: lic.title,
          license_no: lic.license_no,
          license_authority: lic.license_authority || null,
          license_validity: lic.license_validity || null,
          doc_s3_key: licenseKeys[i],
        }),
      )

      const formulations = formulationsForUpload.map((f, i) => ({
        drug_code: f.drug_code,
        xln_id: f.xln_id.toUpperCase(),
        doc_s3_key: formulationKeys[i],
        doc_expires_at: f.doc_expires_at,
        skus: (f.skus ?? [])
          .filter((s) => s.dosage_form && s.strength_value && s.strength_unit)
          .map((s) => ({
            dosage_form: s.dosage_form,
            strength_value: s.strength_value,
            strength_unit: s.strength_unit,
          })),
      }))

      const drug_authorizations = authsForUpload.map((a, i) => ({
        drug_code: a.drug_code,
        doc_s3_key: authKeys[i],
        doc_expires_at: a.doc_expires_at,
      }))

      await apiPost("/v1/firms/register", {
        ...values,
        node_type: nodeType,
        drug_license_doc: drugLicenseKey,
        gst_cert_doc: gstCertKey,
        cin_doc_s3_key: cinDocKey,
        additional_licenses,
        formulations,
        drug_authorizations,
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

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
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

            <button
              type="button"
              onClick={() => { setNodeType("WHOLESALER"); setStep(2) }}
              className="flex flex-col items-center gap-3 border rounded-xl p-6 hover:border-slate-900 hover:bg-white transition-all group"
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 group-hover:bg-slate-900 flex items-center justify-center transition-colors">
                <Warehouse className="w-5 h-5 text-slate-600 group-hover:text-white transition-colors" />
              </div>
              <div className="text-center">
                <p className="font-medium text-sm">Wholesaler</p>
                <p className="text-xs text-muted-foreground mt-0.5">Pharma wholesaler / distributor</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => { setNodeType("RETAILER"); setStep(2) }}
              className="flex flex-col items-center gap-3 border rounded-xl p-6 hover:border-slate-900 hover:bg-white transition-all group"
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 group-hover:bg-slate-900 flex items-center justify-center transition-colors">
                <Store className="w-5 h-5 text-slate-600 group-hover:text-white transition-colors" />
              </div>
              <div className="text-center">
                <p className="font-medium text-sm">Retailer</p>
                <p className="text-xs text-muted-foreground mt-0.5">Pharmacy / chemist / retail outlet</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => { setNodeType("HOSPITAL"); setStep(2) }}
              className="flex flex-col items-center gap-3 border rounded-xl p-6 hover:border-slate-900 hover:bg-white transition-all group"
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 group-hover:bg-slate-900 flex items-center justify-center transition-colors">
                <Hospital className="w-5 h-5 text-slate-600 group-hover:text-white transition-colors" />
              </div>
              <div className="text-center">
                <p className="font-medium text-sm">Hospital</p>
                <p className="text-xs text-muted-foreground mt-0.5">Hospital pharmacy / dispensary</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => { setNodeType("DE_ADDICTION_CENTER"); setStep(2) }}
              className="flex flex-col items-center gap-3 border rounded-xl p-6 hover:border-slate-900 hover:bg-white transition-all group"
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 group-hover:bg-slate-900 flex items-center justify-center transition-colors">
                <HeartPulse className="w-5 h-5 text-slate-600 group-hover:text-white transition-colors" />
              </div>
              <div className="text-center">
                <p className="font-medium text-sm">De-addiction Centre</p>
                <p className="text-xs text-muted-foreground mt-0.5">De-addiction / rehab facility</p>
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
  const licenseErrors = (errors.additional_licenses ?? []) as Array<
    Record<string, { message?: string }>
  >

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
            {roleLabel}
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
                      21-char Company Identification Number issued by MCA
                    </p>
                    {formErrors.cin && <p className="text-xs text-destructive">{formErrors.cin.message}</p>}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="gstin">GSTIN {requiresGst ? "*" : "(optional)"}</Label>
                  <Input
                    id="gstin"
                    placeholder="03AABCU9603R1ZV"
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
                    : !requiresGst
                      ? <p className="text-xs text-muted-foreground">Leave blank if your establishment is GST-exempt.</p>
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
                  <Input id="address" placeholder="Plot 12, Industrial Area, Ludhiana" {...register("address")} />
                  {formErrors.address && <p className="text-xs text-destructive">{formErrors.address.message}</p>}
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
                <CardDescription>All three documents are required to submit your application</CardDescription>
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
                    label={requiresGst ? "GST Certificate *" : "GST Certificate (optional)"}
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
                {requiresCin && (
                  <div className="space-y-1 sm:col-span-2">
                    <FilePicker
                      label="CIN Certificate *"
                      hint="Upload Certificate of Incorporation from MCA (PDF / image)"
                      file={cinDocFile}
                      hasError={docErrors.cinDoc}
                      onChange={(f) => {
                        setCinDocFile(f)
                        if (f) setDocErrors((e) => ({ ...e, cinDoc: false }))
                      }}
                    />
                    {docErrors.cinDoc && (
                      <p className="text-xs text-destructive">CIN certificate is required for company-type firms</p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Molecules manufactured (MFR-only) */}
            {isMfr && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Molecules you manufacture</CardTitle>
                  <CardDescription>
                    Optional. For each controlled molecule, upload the drug document
                    (XLN approval certificate) and list its SKUs. You can also add these later
                    from the dashboard.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {formulationFields.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      No molecules added yet.
                    </p>
                  )}

                  {formulationFields.map((field, idx) => (
                    <FormulationRow
                      key={field.id}
                      idx={idx}
                      products={products}
                      file={formulationFiles[idx] ?? null}
                      fileError={formulationFileErrors[idx]}
                      onFileChange={(f) => {
                        setFormulationFiles((s) => {
                          const copy = [...s]; copy[idx] = f; return copy
                        })
                        if (f) {
                          setFormulationFileErrors((s) => {
                            const copy = [...s]; copy[idx] = false; return copy
                          })
                        }
                      }}
                      onRemove={() => dropFormulation(idx)}
                      register={register}
                      control={control}
                      formErrors={errors}
                    />
                  ))}

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addFormulation}
                    className="w-full"
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Add a molecule
                  </Button>
                </CardContent>
              </Card>
            )}

            {isReseller && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Drugs you handle</CardTitle>
                  <CardDescription>
                    Optional. For each drug you trade, upload its authorization
                    document and set the expiry. You can only receive or dispatch
                    a drug once it&apos;s verified. You can also add these later
                    from the dashboard.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {authFields.length === 0 && (
                    <p className="text-sm text-muted-foreground">No drugs added yet.</p>
                  )}

                  {authFields.map((field, idx) => (
                    <div key={field.id} className="rounded-lg border p-3 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-medium">Drug #{idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => dropAuth(idx)}
                          className="text-muted-foreground hover:text-destructive"
                          aria-label="Remove"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label>Drug</Label>
                          <select
                            className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
                            {...register(`drug_authorizations.${idx}.drug_code` as const)}
                          >
                            <option value="">Select a drug…</option>
                            {products.map((p) => (
                              <option key={p.drug_code} value={p.drug_code}>
                                {p.generic_name} ({p.drug_code}) · Sched. {p.schedule_class}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label>Document expiry</Label>
                          <Input
                            type="date"
                            {...register(`drug_authorizations.${idx}.doc_expires_at` as const)}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label>Authorization document (PDF or image)</Label>
                        <input
                          type="file"
                          accept="application/pdf,image/jpeg,image/jpg,image/png"
                          className="block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer"
                          onChange={(e) => {
                            const f = e.target.files?.[0] ?? null
                            setAuthFiles((s) => { const c = [...s]; c[idx] = f; return c })
                            if (f) setAuthFileErrors((s) => { const c = [...s]; c[idx] = false; return c })
                          }}
                        />
                        {authFiles[idx] && (
                          <p className="text-xs text-green-700">✓ {authFiles[idx]!.name}</p>
                        )}
                        {authFileErrors[idx] && (
                          <p className="text-xs text-destructive">Document is required</p>
                        )}
                      </div>
                    </div>
                  ))}

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addAuth}
                    className="w-full"
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Add a drug
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* Additional licenses */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Additional licenses {minAdditionalLicenses > 0 ? "*" : ""}
                </CardTitle>
                <CardDescription>
                  {isHospital
                    ? "Attach your hospital registration certificate (Clinical Establishments Act / state registration). Each licence needs a title and a proof document."
                    : isDeAddiction
                      ? "Attach your establishment registration (state mental-health authority) and your NDPS / narcotics handling authorization. Each licence needs a title and a proof document."
                      : "FSSAI, narcotics, pollution, etc. — each license needs a title and a proof document."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {fields.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {minAdditionalLicenses > 0
                      ? `At least ${minAdditionalLicenses} licence document${minAdditionalLicenses > 1 ? "s are" : " is"} required for this firm type.`
                      : "No additional licenses added."}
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
                          placeholder="License / registration number"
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
                          hint="Upload proof for this license (PDF / image)"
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
