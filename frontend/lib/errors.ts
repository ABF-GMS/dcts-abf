import { isAxiosError } from "axios"

import { translateMessage, type MessageParams } from "@/i18n/client"

/** One failed field from a 422 VALIDATION_ERROR response. */
export interface ApiFieldIssue {
  field: string | null
  type?: string
  message: string
  params?: MessageParams
}

/** Error thrown by the API client for every backend error envelope. */
export interface ApiError extends Error {
  code: string
  field?: string
  status: number
  params?: MessageParams
  errors?: ApiFieldIssue[]
  reference?: string
}

/** A browser → S3 upload failed (the presigned PUT, not our API). */
export class UploadError extends Error {
  readonly fileName: string

  constructor(fileName: string, cause?: unknown) {
    super(
      translateMessage("apiErrors.UPLOAD_FAILED", { file: fileName }) ??
        `Couldn't upload ${fileName}. Check the file and try again. Nothing was saved.`,
    )
    this.name = "UploadError"
    this.fileName = fileName
    this.cause = cause
  }
}

export interface UserError {
  code?: string
  message: string
  field?: string
  /** Every failed field, already phrased for the user. */
  fieldIssues: { field: string | null; message: string }[]
  /** Support reference for server-side failures. */
  reference?: string
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof Error && typeof (err as Partial<ApiError>).code === "string"
}

// Pydantic error type → apiErrors.validation.* template.
const VALIDATION_TEMPLATES: Record<string, string> = {
  missing: "required",
  string_too_short: "tooShort",
  string_too_long: "tooLong",
  greater_than: "greaterThan",
  greater_than_equal: "atLeast",
  less_than_equal: "atMost",
  int_parsing: "wholeNumber",
  int_type: "wholeNumber",
  date_parsing: "invalidDate",
  date_from_datetime_parsing: "invalidDate",
  date_type: "invalidDate",
  enum: "invalidChoice",
  literal_error: "invalidChoice",
}

/** "patient_mobile" → "Patient mobile"; "prescription_doc_s3_key" → "Prescription document". */
export function humanizeField(field: string): string {
  const last = field.split(".").pop() ?? field
  const words = last.replace(/_doc_s3_key$|_s3_key$/, "_document").replace(/_/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function describeFieldIssue(issue: ApiFieldIssue, labels: Record<string, string> = {}): string {
  const label = issue.field ? labels[issue.field] ?? humanizeField(issue.field) : undefined
  const template = issue.type ? VALIDATION_TEMPLATES[issue.type] : undefined
  if (label && template) {
    const text = translateMessage(`apiErrors.validation.${template}`, { ...issue.params, field: label })
    if (text) return text
  }
  return label ? `${label}: ${issue.message}` : issue.message
}

const FALLBACK_UNKNOWN = "Something went wrong and nothing was saved. Please try again."

/** Turn anything thrown by an API call, upload or form submit into clear, user-facing text. */
export function toUserError(err: unknown, labels: Record<string, string> = {}): UserError {
  if (err instanceof UploadError) {
    return { code: "UPLOAD_FAILED", message: err.message, fieldIssues: [] }
  }
  if (isApiError(err)) {
    if (err.code === "VALIDATION_ERROR" && err.errors?.length) {
      return {
        code: err.code,
        message: translateMessage("apiErrors.VALIDATION_ERROR") ?? "Check the entered information and try again.",
        field: err.field,
        fieldIssues: err.errors.map((issue) => ({ field: issue.field, message: describeFieldIssue(issue, labels) })),
      }
    }
    return {
      code: err.code,
      message: err.message,
      field: err.field,
      fieldIssues: [],
      reference: err.status >= 500 ? err.reference : undefined,
    }
  }
  if (isAxiosError(err)) {
    return {
      code: "NETWORK_ERROR",
      message:
        translateMessage("apiErrors.NETWORK_ERROR") ??
        "Couldn't reach the server. Check your internet connection and try again.",
      fieldIssues: [],
    }
  }
  if (err instanceof Error && err.message) {
    return { message: err.message, fieldIssues: [] }
  }
  return { message: translateMessage("apiErrors.UNKNOWN") ?? FALLBACK_UNKNOWN, fieldIssues: [] }
}

/** Single-line version for toasts. */
export function userErrorText(err: unknown, labels: Record<string, string> = {}): string {
  const userError = toUserError(err, labels)
  const details = userError.fieldIssues.map((issue) => issue.message)
  return [userError.message, ...details].join(" ")
}
