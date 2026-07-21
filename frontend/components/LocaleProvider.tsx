"use client"

import { createContext, useContext, useEffect, useState } from "react"
import { NextIntlClientProvider } from "next-intl"

import { isAppLocale, LOCALE_COOKIE, type AppLocale } from "@/i18n/config"
import { persistLocale } from "@/i18n/client"
import enMessages from "@/messages/en.json"
import paMessages from "@/messages/pa.json"

const LocaleSetterContext = createContext<(locale: AppLocale) => void>(() => undefined)

function localeFromCookie(): AppLocale | undefined {
  const match = document.cookie
    .split("; ")
    .find((entry) => entry.startsWith(`${LOCALE_COOKIE}=`))
    ?.split("=")[1]
  return isAppLocale(match) ? match : undefined
}

export function LocaleProvider({
  children,
  initialLocale,
}: {
  children: React.ReactNode
  initialLocale: AppLocale
}) {
  const [locale, setLocale] = useState<AppLocale>(initialLocale)

  useEffect(() => {
    const stored = localeFromCookie()
    if (stored && stored !== initialLocale) {
      // Hydrate the browser preference after matching the server render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLocale(stored)
    }
  }, [initialLocale])

  function changeLocale(next: AppLocale) {
    persistLocale(next)
    setLocale(next)
  }

  const messages = locale === "pa" ? paMessages : enMessages
  return (
    <LocaleSetterContext.Provider value={changeLocale}>
      <NextIntlClientProvider
        key={locale}
        locale={locale}
        messages={messages}
        timeZone="Asia/Kolkata"
      >
        {children}
      </NextIntlClientProvider>
    </LocaleSetterContext.Provider>
  )
}

export function useSetLocale() {
  return useContext(LocaleSetterContext)
}
