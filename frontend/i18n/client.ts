import { LOCALE_COOKIE, type AppLocale } from "./config"
import enMessages from "@/messages/en.json"
import paMessages from "@/messages/pa.json"

export type MessageParams = Record<string, string | number>

export function persistLocale(locale: AppLocale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; SameSite=Lax`
  window.localStorage.setItem(LOCALE_COOKIE, locale)
  document.documentElement.lang = locale === "pa" ? "pa-IN" : "en-IN"
}

/** Active UI locale outside React (API interceptor, error helpers). */
export function currentLocale(): AppLocale {
  if (typeof document === "undefined") return "en"
  return localeFromDocument() ?? "en"
}

/**
 * Format a dotted message key in the active locale, e.g. "apiErrors.UPLOAD_FAILED".
 * Returns undefined when the key is missing or any {placeholder} has no value,
 * so callers can fall back to a message they already have.
 */
export function translateMessage(path: string, params: MessageParams = {}): string | undefined {
  const template = lookup(currentLocale() === "pa" ? paMessages : enMessages, path)
  if (template === undefined) return undefined
  let missing = false
  const text = template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name]
    if (value === undefined || value === null || value === "") {
      missing = true
      return ""
    }
    return String(value)
  })
  return missing ? undefined : text
}

/**
 * Backend error messages are written in clear English. In Punjabi, use the
 * translated message for the code (filled with the error's params) when one
 * exists; otherwise keep the backend message.
 */
export function localizeApiError(code: string, fallback: string, params: MessageParams = {}) {
  if (currentLocale() !== "pa") return fallback
  return translateMessage(`apiErrors.${code}`, params) ?? fallback
}

function lookup(messages: unknown, path: string): string | undefined {
  const value = path.split(".").reduce<unknown>(
    (node, key) => (node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined),
    messages,
  )
  return typeof value === "string" ? value : undefined
}

function localeFromDocument(): AppLocale | undefined {
  const value = document.cookie
    .split("; ")
    .find((entry) => entry.startsWith(`${LOCALE_COOKIE}=`))
    ?.split("=")[1]
  return value === "en" || value === "pa" ? value : undefined
}
