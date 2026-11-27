"use client"

import { useTranslations } from "next-intl"

import {
  TransactionPreviewDialog,
  type PreviewFile,
  type PreviewIssue,
  type PreviewRow,
  type PreviewSection,
  type TransactionPreview,
} from "@/components/TransactionPreviewDialog"
import { packsOf } from "@/lib/inventory"
import { isChequePayment, paymentModeLabel } from "@/lib/payments"
import type {
  BatchPreviewSummary,
  DispensePreviewSummary,
  NodeType,
  TransferPreviewSummary,
} from "@/types"

// ─── Shared helpers ────────────────────────────────────────────────────────

function fmtDate(iso?: string | null): string {
  if (!iso) return "—"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
}

/** The three legibility values the reader returns; anything else has no wording. */
function legibilityLabel(
  t: (key: string) => string, value: string | null,
): string {
  return value === "good" || value === "fair" || value === "poor"
    ? t(`legibility.${value}`)
    : "—"
}

/** Keep only the last four digits of a patient identifier visible. */
function mask(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return "—"
  return "•".repeat(Math.max(0, trimmed.length - 4)) + trimmed.slice(-4)
}

/** Close a preview and move focus to the form field an issue points at. */
export function closeAndFocus(preview: TransactionPreview, field: string | null | undefined) {
  preview.close()
  if (!field) return
  window.requestAnimationFrame(() => {
    const target = document.querySelector<HTMLElement>(`[data-field="${field}"]`)
    target?.scrollIntoView({ block: "center", behavior: "smooth" })
    target?.focus()
  })
}

interface PartyLike {
  trade_name: string
  node_type: NodeType
  ufid: string | null
  district?: string | null
}

function Party({ party }: { party: PartyLike | null | undefined }) {
  const t = useTranslations("inventory.preview")
  const tRoles = useTranslations("roles")
  if (!party) return <span className="text-red-700">{t("notFound")}</span>
  return (
    <span>
      {party.trade_name} · {tRoles(party.node_type)}
      <span className="block text-xs font-normal text-muted-foreground">
        {[party.ufid, party.district].filter(Boolean).join(" · ")}
      </span>
    </span>
  )
}

function DrugName({ name, code }: { name?: string | null; code?: string | null }) {
  if (!name && !code) return <>—</>
  return (
    <span>
      {name ?? code}
      {name && code && <span className="block text-xs font-normal text-muted-foreground">{code}</span>}
    </span>
  )
}

// ─── Batch creation ────────────────────────────────────────────────────────

export function BatchPreview({
  preview,
  form,
  skuLabel,
}: {
  preview: TransactionPreview
  form: {
    batch_no: string
    brand_name: string
    mfg_date: string
    expiry_date: string
    pack_size: number
    num_packs: number
  }
  skuLabel?: string
}) {
  const t = useTranslations("inventory.preview")
  const tInv = useTranslations("inventory")
  const summary = preview.result?.summary as BatchPreviewSummary | undefined
  const units = form.pack_size * form.num_packs

  const sections: PreviewSection[] = [
    {
      title: t("product"),
      rows: [
        // Only a C&F agent registering on behalf of an out-of-state
        // manufacturer has one to show; a manufacturer's batch is its own.
        ...(summary?.manufacturer_name
          ? [{
              label: tInv("manufacturer"),
              value: (
                <span>
                  {summary.manufacturer_name}
                  {summary.manufacturer_state && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {summary.manufacturer_state}
                    </span>
                  )}
                </span>
              ),
            }]
          : []),
        { label: t("drug"), value: summary ? <DrugName name={summary.drug_generic_name} code={summary.drug_code} /> : skuLabel },
        { label: t("dosageStrength"), value: summary ? [summary.dosage_form, summary.strength].filter(Boolean).join(" · ") : skuLabel },
        { label: t("schedule"), value: summary?.drug_schedule ? tInv("scheduleValue", { schedule: summary.drug_schedule }) : "—" },
        { label: t("xlnId"), value: summary?.xln_id ?? "—" },
      ],
    },
    {
      title: t("batch"),
      rows: [
        { label: t("batchNumber"), value: <span className="font-mono">{form.batch_no}</span> },
        { label: t("brand"), value: form.brand_name.trim() || "—" },
        { label: t("manufactured"), value: fmtDate(form.mfg_date) },
        { label: t("expires"), value: fmtDate(form.expiry_date) },
        { label: t("shelfLife"), value: summary ? t("shelfLifeValue", { days: summary.shelf_life_days }) : "—" },
      ],
    },
    {
      title: t("quantity"),
      rows: [
        { label: t("packSize"), value: t("packSizeValue", { size: form.pack_size }) },
        { label: t("packsProduced"), value: form.num_packs },
        { label: t("totalUnits"), value: t("unitsValue", { units }) },
      ],
    },
  ]

  return (
    <TransactionPreviewDialog
      preview={preview}
      title={t("titleBatch")}
      subtitle={`${form.batch_no} · ${t("quantityValue", { packs: form.num_packs, units })}`}
      sections={sections}
      notice={t("batchNotice")}
      confirmLabel={t("confirmRegister")}
      onFix={(field) => closeAndFocus(preview, field)}
    />
  )
}

// ─── Dispatch and return (two-phase transit transactions) ─────────────────

export interface TransferFormValues {
  num_packs: number
  invoice_no: string
  invoice_date: string
  challan_ref?: string
  vehicle_no: string
  logistics_partner: string
  logistics_phone: string
  payment_mode: string
  payment_reference: string
  cheque_no: string
  reason_note: string
}

export function TransferPreview({
  preview,
  kind,
  sender,
  receiverFallback,
  batchFallback,
  form,
  reasonLabel,
  files,
  localWarnings,
}: {
  preview: TransactionPreview
  kind: "dispatch" | "return"
  sender: PartyLike | undefined
  receiverFallback?: PartyLike
  batchFallback?: {
    batch_no: string
    drug_code?: string
    drug_generic_name: string | null
    expiry_date?: string
    pack_size: number
    qty_in_hand: number
  }
  form: TransferFormValues
  reasonLabel?: string
  files: PreviewFile[]
  localWarnings?: PreviewIssue[]
}) {
  const t = useTranslations("inventory.preview")
  const tInv = useTranslations("inventory")
  const summary = preview.result?.summary as TransferPreviewSummary | undefined
  const batch = summary?.batch
  const packSize = batch?.pack_size ?? batchFallback?.pack_size ?? 0
  const units = summary?.qty_units ?? form.num_packs * packSize
  const before = summary?.qty_in_hand_before ?? batchFallback?.qty_in_hand ?? null
  const after = summary?.qty_in_hand_after ?? (before !== null ? before - units : null)
  const qty = (value: number | null) =>
    value === null ? "—" : t("quantityValue", { packs: packsOf(value, packSize), units: value })

  const sections: PreviewSection[] = [
    {
      title: t("parties"),
      rows: [
        { label: t("from"), value: <Party party={summary?.sender ?? sender} /> },
        { label: t("to"), value: <Party party={summary ? summary.receiver : receiverFallback} /> },
      ],
    },
    {
      title: t("batch"),
      rows: [
        {
          label: t("drug"),
          value: <DrugName name={batch?.drug_generic_name ?? batchFallback?.drug_generic_name} code={batch?.drug_code ?? batchFallback?.drug_code} />,
        },
        { label: t("batchNumber"), value: <span className="font-mono">{batch?.batch_no ?? batchFallback?.batch_no ?? "—"}</span> },
        { label: t("expires"), value: fmtDate(batch?.expiry_date ?? batchFallback?.expiry_date) },
        { label: t("schedule"), value: batch?.drug_schedule ? tInv("scheduleValue", { schedule: batch.drug_schedule }) : "—" },
      ],
    },
    {
      title: t("quantity"),
      rows: [
        { label: t("packsSent"), value: t("quantityValue", { packs: form.num_packs, units }) },
        { label: t("inHandBefore"), value: qty(before) },
        { label: t("inHandAfter"), value: qty(after) },
      ],
    },
  ]

  if (kind === "return") {
    sections.push({
      title: t("returnDetails"),
      rows: [
        { label: t("reason"), value: reasonLabel ?? "—" },
        { label: t("returnReference"), value: form.invoice_no },
        { label: t("date"), value: fmtDate(form.invoice_date) },
      ],
    })
  } else {
    sections.push({
      title: t("invoice"),
      rows: [
        { label: t("invoiceNumber"), value: form.invoice_no },
        { label: t("date"), value: fmtDate(form.invoice_date) },
        { label: t("challan"), value: form.challan_ref?.trim() || "—" },
      ],
    })
  }

  sections.push(
    {
      title: t("transport"),
      rows: [
        { label: t("vehicle"), value: form.vehicle_no },
        { label: t("partner"), value: form.logistics_partner },
        { label: t("phone"), value: form.logistics_phone.trim() || "—" },
      ],
    },
    {
      title: t("payment"),
      rows: [
        { label: t("mode"), value: paymentModeLabel(form.payment_mode) },
        { label: t("paymentReference"), value: form.payment_reference },
        ...(isChequePayment(form.payment_mode)
          ? [{ label: t("chequeNumber"), value: form.cheque_no.trim() || "—" }]
          : []),
      ],
    },
  )
  if (form.reason_note.trim()) {
    sections.push({ title: t("note"), rows: [{ label: t("note"), value: form.reason_note.trim() }] })
  }

  const isReturn = kind === "return"
  return (
    <TransactionPreviewDialog
      preview={preview}
      title={isReturn ? t("titleReturn") : t("titleDispatch")}
      subtitle={t("quantityValue", { packs: form.num_packs, units })}
      sections={sections}
      files={files}
      localWarnings={localWarnings}
      notice={t("transferNotice")}
      confirmLabel={isReturn ? t("confirmReturn") : t("confirmDispatch")}
      onFix={(field) => closeAndFocus(preview, field)}
    />
  )
}

// ─── Patient dispensing ────────────────────────────────────────────────────

export function DispensePreview({
  preview,
  batchFallback,
  form,
  prescriptionFile,
}: {
  preview: TransactionPreview
  batchFallback?: {
    batch_no: string
    drug_code: string
    drug_generic_name: string | null
    expiry_date: string
    pack_size: number
    qty_in_hand: number
  }
  form: {
    units_dispensed: number
    customer_name: string
    patient_mobile: string
    patient_aadhaar: string
    prescriber_name: string
    prescriber_registration_no: string
    invoice_no: string
    invoice_date: string
  }
  prescriptionFile: File | null
}) {
  const t = useTranslations("inventory.preview")
  const tInv = useTranslations("inventory")
  const summary = preview.result?.summary as DispensePreviewSummary | undefined
  const batch = summary?.batch
  const packSize = batch?.pack_size ?? batchFallback?.pack_size ?? 0
  const before = summary?.qty_in_hand_before ?? batchFallback?.qty_in_hand ?? null
  const after = summary?.qty_in_hand_after ?? (before !== null ? before - form.units_dispensed : null)

  const localWarnings: PreviewIssue[] = []
  if (packSize > 1 && form.units_dispensed % packSize !== 0) {
    localWarnings.push({
      code: "PARTIAL_PACK",
      message: t("partialPack", { units: form.units_dispensed, size: packSize }),
    })
  }

  const sections: PreviewSection[] = [
    {
      title: t("batch"),
      rows: [
        {
          label: t("drug"),
          value: <DrugName name={batch?.drug_generic_name ?? batchFallback?.drug_generic_name} code={batch?.drug_code ?? batchFallback?.drug_code} />,
        },
        { label: t("batchNumber"), value: <span className="font-mono">{batch?.batch_no ?? batchFallback?.batch_no ?? "—"}</span> },
        { label: t("expires"), value: fmtDate(batch?.expiry_date ?? batchFallback?.expiry_date) },
        { label: t("schedule"), value: batch?.drug_schedule ? tInv("scheduleValue", { schedule: batch.drug_schedule }) : "—" },
      ],
    },
    {
      title: t("quantity"),
      rows: [
        { label: t("unitsDispensed"), value: t("unitsValue", { units: form.units_dispensed }) },
        { label: t("inHandBefore"), value: before === null ? "—" : t("unitsValue", { units: before }) },
        { label: t("inHandAfter"), value: after === null ? "—" : t("unitsValue", { units: after }) },
      ],
    },
    {
      title: t("patient"),
      rows: [
        { label: t("name"), value: form.customer_name },
        { label: t("mobile"), value: mask(form.patient_mobile) },
        { label: t("aadhaar"), value: mask(form.patient_aadhaar) },
      ],
    },
    {
      title: t("prescriber"),
      rows: [
        { label: t("name"), value: form.prescriber_name },
        { label: t("registrationNo"), value: form.prescriber_registration_no },
      ],
    },
    {
      title: t("bill"),
      rows: [
        { label: t("billNumber"), value: form.invoice_no },
        { label: t("date"), value: fmtDate(form.invoice_date) },
      ],
    },
  ]

  // What the server read off the prescription. Shown so the pharmacist can
  // check it against the paper in their hand before confirming, and so a
  // blocking reason above has something to point at.
  const rx = summary?.prescription
  if (rx) {
    // A prescription already on record is not read again, and the names were
    // never stored — so there is nothing to show, which is a different thing
    // from their having been unreadable.
    const identityRows: PreviewRow[] = rx.reading_available
      ? [
          { label: t("patient"), value: rx.patient_name ?? t("notRead") },
          { label: t("prescriber"), value: rx.prescriber_name ?? t("notRead") },
          { label: t("clinic"), value: rx.clinic ?? t("notRead") },
        ]
      : [{ label: t("onRecord"), value: t("detailsNotKept") }]

    sections.push({
      title: t("prescriptionReading"),
      rows: [
        ...identityRows,
        {
          label: t("prescriptionDate"),
          value: rx.prescription_date
            ? `${fmtDate(rx.prescription_date)}${rx.date_source && rx.date_source !== "OCR" ? ` · ${t(`dateSource.${rx.date_source}`)}` : ""}`
            // A date found in the page text comes first: it is the only one
            // of these the pharmacist can act on, by checking it against the
            // paper and confirming it.
            : rx.date_candidate
              ? t("dateFoundOnPage", { date: fmtDate(rx.date_candidate) })
              // Showing what was read beats a bare "not read": a page with no
              // date and one whose date defeated us call for different things
              // from the pharmacist.
              : rx.prescription_date_text
                ? t("dateNotUnderstood", { text: rx.prescription_date_text })
                : t("notRead"),
        },
        { label: t("validUntil"), value: rx.valid_until ? fmtDate(rx.valid_until) : "—" },
        ...(rx.reading_available
          ? [{
              label: t("drugsOnPrescription"),
              value: rx.drugs.length ? rx.drugs.join(", ") : t("notRead"),
            }]
          : []),
        {
          label: t("alreadyDispensedStamp"),
          value: rx.dispensed_stamp_detected ? t("stampFound") : t("stampNotFound"),
        },
        {
          label: t("timesDispensed"),
          value: rx.use_count
            ? t("timesDispensedValue", { count: rx.use_count, date: fmtDate(rx.last_used_at) })
            : t("firstUse"),
        },
        {
          label: t("matchingPrescriptions"),
          value: rx.matching_prescriptions
            ? t("matchingPrescriptionsValue", { count: rx.matching_prescriptions })
            : t("noMatchingPrescriptions"),
        },
        {
          label: t("readingQuality"),
          value: rx.analysis_status === "OK"
            ? t("readingQualityValue", {
                legibility: legibilityLabel(t, rx.legibility),
                confidence: Math.round((rx.confidence ?? 0) * 100),
              })
            : t(`analysisStatus.${rx.analysis_status}`),
        },
      ],
    })
  }

  return (
    <TransactionPreviewDialog
      preview={preview}
      title={t("titleDispense")}
      subtitle={`${form.customer_name} · ${t("unitsValue", { units: form.units_dispensed })}`}
      sections={sections}
      files={[{ label: t("prescription"), file: prescriptionFile }]}
      localWarnings={localWarnings}
      notice={t("dispenseNotice")}
      confirmLabel={t("confirmDispense")}
      onFix={(field) => closeAndFocus(preview, field)}
    />
  )
}
