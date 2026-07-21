export const locales = ["en", "pa"] as const
export type AppLocale = (typeof locales)[number]

export const DEFAULT_LOCALE: AppLocale = "en"
export const LOCALE_COOKIE = "dcts_locale"

export function isAppLocale(value: string | undefined): value is AppLocale {
  return locales.includes(value as AppLocale)
}
