"use client"

import { useEffect, useId, useRef, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { AlertTriangle, CheckCircle2, FileText, RefreshCw, XCircle } from "lucide-react"

import { Button } from "@/components/ui/button"
import { localizeApiError, type MessageParams } from "@/i18n/client"
import { toUserError, type UserError } from "@/lib/errors"
import type { PreflightResult } from "@/types"

export interface PreviewRow {
  label: string
  value: React.ReactNode
}

export interface PreviewSection {
  title: string
  rows: PreviewRow[]
}

export interface PreviewFile {
  label: string
  file: File | null
}

/** An issue to show in the preview — from the server preflight or found in the browser. */
export interface PreviewIssue {
  code: string
  message: string
  field?: string | null
  params?: MessageParams
}

/**
 * Preview → confirm flow shared by every transaction form.
 *
 * `validate` runs the server preflight when the preview opens; `submit`
 * performs the real upload + save once the user confirms. Form state and the
 * submit logic stay in the form.
 */
export function useTransactionPreview<TSummary, TSaved>({
  validate,
  submit,
  onSaved,
}: {
  validate: () => Promise<PreflightResult<TSummary>>
  submit: (step: (label: "uploading" | "saving") => void) => Promise<TSaved>
  onSaved: (saved: TSaved) => void
}) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<"uploading" | "saving" | null>(null)
  const check = useMutation({ mutationFn: validate })
  const save = useMutation({
    mutationFn: () => submit(setStep),
    onSuccess: (saved) => {
      setOpen(false)
      onSaved(saved)
    },
    onSettled: () => setStep(null),
  })

  return {
    open,
    result: check.data,
    checking: check.isPending,
    checkError: check.error ? toUserError(check.error) : null,
    saving: save.isPending,
    step,
    saveError: save.error ? toUserError(save.error) : null,
    openPreview: () => {
      save.reset()
      check.reset()
      setOpen(true)
      check.mutate()
    },
    recheck: () => check.mutate(),
    confirm: () => save.mutate(),
    close: () => {
      if (!save.isPending) setOpen(false)
    },
  }
}

export type TransactionPreview = ReturnType<typeof useTransactionPreview>

export function TransactionPreviewDialog({
  preview,
  title,
  subtitle,
  sections,
  files = [],
  localErrors = [],
  localWarnings = [],
  notice,
  confirmLabel,
  onFix,
}: {
  preview: TransactionPreview
  title: string
  subtitle?: string
  sections: PreviewSection[]
  files?: PreviewFile[]
  localErrors?: PreviewIssue[]
  localWarnings?: PreviewIssue[]
  notice?: string
  confirmLabel: string
  /** Close the preview and move focus to the field that needs fixing (none = plain edit). */
  onFix: (field: string | null | undefined) => void
}) {
  const t = useTranslations("inventory.preview")
  const tCommon = useTranslations("common")
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(preview.close)
  const { open, result, checking, checkError, saving, step, saveError } = preview

  useEffect(() => {
    closeRef.current = preview.close
  })

  useEffect(() => {
    if (!open) return
    panelRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  if (!open) return null

  const errors: PreviewIssue[] = [...localErrors, ...(result?.errors ?? [])]
  const warnings: PreviewIssue[] = [...localWarnings, ...(result?.warnings ?? [])]
  const blocked = checking || !!checkError || !result || errors.length > 0

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 sm:px-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="bg-white w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-xl sm:rounded-xl shadow-xl outline-none"
      >
        <div className="px-5 pt-5 pb-3 border-b">
          <p id={titleId} className="font-semibold">{title}</p>
          {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {checking && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <RefreshCw className="h-4 w-4 animate-spin" /> {t("checking")}
            </div>
          )}

          {checkError && (
            <IssueBox tone="error" title={t("checkFailed")}>
              <p className="text-sm">{checkError.message}</p>
              {checkError.fieldIssues.length > 0 && (
                <ul className="list-disc pl-4 mt-1 text-sm space-y-0.5">
                  {checkError.fieldIssues.map((issue, index) => (
                    <li key={`${issue.field}-${index}`}>{issue.message}</li>
                  ))}
                </ul>
              )}
              <Button size="sm" variant="outline" className="mt-2" onClick={preview.recheck}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" /> {t("checkAgain")}
              </Button>
            </IssueBox>
          )}

          {!checking && errors.length > 0 && (
            <IssueBox tone="error" title={t("blockingTitle")}>
              <ul className="space-y-2">
                {errors.map((issue, index) => (
                  <li key={`${issue.code}-${index}`} className="flex items-start justify-between gap-3 text-sm">
                    <span>{localizeApiError(issue.code, issue.message, issue.params)}</span>
                    {issue.field && (
                      <Button size="sm" variant="outline" className="h-7 shrink-0 bg-white" onClick={() => onFix(issue.field)}>
                        {t("fix")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </IssueBox>
          )}

          {!checking && warnings.length > 0 && (
            <IssueBox tone="warning" title={t("warningsTitle")}>
              <ul className="list-disc pl-4 space-y-1 text-sm">
                {warnings.map((issue, index) => (
                  <li key={`${issue.code}-${index}`}>{localizeApiError(issue.code, issue.message, issue.params)}</li>
                ))}
              </ul>
            </IssueBox>
          )}

          {!checking && result && errors.length === 0 && !checkError && (
            <p className="flex items-center gap-1.5 text-sm text-green-700">
              <CheckCircle2 className="h-4 w-4" /> {t("allClear")}
            </p>
          )}

          {sections.map((section) => (
            <section key={section.title}>
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1.5">
                {section.title}
              </h3>
              <dl className="rounded-lg border divide-y text-sm">
                {section.rows.map((row) => (
                  <div
                    key={row.label}
                    className="grid grid-cols-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-0.5 px-3 py-2"
                  >
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="font-medium break-words">{row.value ?? "—"}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}

          {files.length > 0 && <PreviewFiles files={files} />}

          {notice && <p className="text-xs text-muted-foreground border-l-2 pl-2">{notice}</p>}

          {saveError && <SaveError error={saveError} />}
        </div>

        <div className="px-5 py-3 border-t flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="outline" onClick={() => onFix(undefined)} disabled={saving}>
            {t("edit")}
          </Button>
          <Button onClick={preview.confirm} disabled={blocked || saving}>
            {saving && <RefreshCw className="mr-2 h-3.5 w-3.5 animate-spin" />}
            {step === "uploading" ? tCommon("uploading") : step === "saving" ? tCommon("saving") : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

function IssueBox({
  tone,
  title,
  children,
}: {
  tone: "error" | "warning"
  title: string
  children: React.ReactNode
}) {
  const styles =
    tone === "error"
      ? "border-red-200 bg-red-50 text-red-900"
      : "border-amber-200 bg-amber-50 text-amber-900"
  const Icon = tone === "error" ? XCircle : AlertTriangle
  return (
    <div className={`rounded-lg border px-3 py-2.5 ${styles}`} role={tone === "error" ? "alert" : undefined}>
      <p className="flex items-center gap-1.5 text-sm font-medium mb-1.5">
        <Icon className="h-4 w-4 shrink-0" /> {title}
      </p>
      {children}
    </div>
  )
}

function SaveError({ error }: { error: UserError }) {
  const t = useTranslations("inventory.preview")
  return (
    <IssueBox tone="error" title={t("saveFailed")}>
      <p className="text-sm">{error.message}</p>
      {error.fieldIssues.length > 0 && (
        <ul className="list-disc pl-4 mt-1 text-sm space-y-0.5">
          {error.fieldIssues.map((issue, index) => (
            <li key={`${issue.field}-${index}`}>{issue.message}</li>
          ))}
        </ul>
      )}
      {error.reference && (
        <p className="text-xs mt-1 font-mono">{t("reference", { reference: error.reference })}</p>
      )}
    </IssueBox>
  )
}

/** Opens a picked file locally, before it is uploaded anywhere. */
function viewLocalFile(file: File) {
  const url = URL.createObjectURL(file)
  window.open(url, "_blank", "noopener,noreferrer")
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function PreviewFiles({ files }: { files: PreviewFile[] }) {
  const t = useTranslations("inventory.preview")
  return (
    <section>
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1.5">
        {t("documents")}
      </h3>
      <ul className="rounded-lg border divide-y text-sm">
        {files.map((entry) => (
          <li key={entry.label} className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="block text-muted-foreground">{entry.label}</span>
              <span className="flex items-center gap-1 font-medium">
                <FileText className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{entry.file ? entry.file.name : t("notAttached")}</span>
              </span>
            </span>
            {entry.file && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 shrink-0"
                onClick={() => viewLocalFile(entry.file!)}
              >
                {t("viewFile")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
