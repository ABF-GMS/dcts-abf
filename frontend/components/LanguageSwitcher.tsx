"use client"

import { Languages } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"

import type { AppLocale } from "@/i18n/config"
import { useSetLocale } from "@/components/LocaleProvider"

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const locale = useLocale() as AppLocale
  const t = useTranslations("common")
  const changeLocale = useSetLocale()

  function setLocale(next: AppLocale) {
    if (next === locale) return
    changeLocale(next)
  }

  return (
    <div
      className="inline-flex h-8 items-center rounded-md border border-gray-200 bg-white p-0.5 shadow-sm"
      aria-label={t("language")}
    >
      {!compact && <Languages className="mx-1.5 h-3.5 w-3.5 text-gray-500" />}
      {(["en", "pa"] as const).map((value) => (
        <button
          key={value}
          type="button"
          onClick={() => setLocale(value)}
          aria-pressed={locale === value}
          className={`h-6 rounded px-2 text-xs font-medium transition-colors ${
            locale === value
              ? "bg-slate-900 text-white"
              : "text-gray-600 hover:bg-gray-100"
          }`}
        >
          {value === "en" ? "EN" : "ਪੰ"}
        </button>
      ))}
    </div>
  )
}
