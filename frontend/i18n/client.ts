import { LOCALE_COOKIE, type AppLocale } from "./config"
import paMessages from "@/messages/pa.json"

export function persistLocale(locale: AppLocale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; SameSite=Lax`
  window.localStorage.setItem(LOCALE_COOKIE, locale)
  document.documentElement.lang = locale === "pa" ? "pa-IN" : "en-IN"
}

export function localizeApiError(code: string, fallback: string) {
  if (typeof document === "undefined" || localeFromDocument() !== "pa") return fallback
  const messages = paMessages.apiErrors as Record<string, string>
  return messages[code] ?? fallback
}

function localeFromDocument(): AppLocale | undefined {
  const value = document.cookie
    .split("; ")
    .find((entry) => entry.startsWith(`${LOCALE_COOKIE}=`))
    ?.split("=")[1]
  return value === "en" || value === "pa" ? value : undefined
}
