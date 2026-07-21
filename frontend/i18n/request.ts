import { cookies } from "next/headers"
import { getRequestConfig } from "next-intl/server"

import { DEFAULT_LOCALE, isAppLocale, LOCALE_COOKIE } from "./config"

export default getRequestConfig(async () => {
  const cookieStore = await cookies()
  const storedLocale = cookieStore.get(LOCALE_COOKIE)?.value
  const locale = isAppLocale(storedLocale) ? storedLocale : DEFAULT_LOCALE
  const messages = (await import(`../messages/${locale}.json`)).default

  return {
    locale,
    messages,
    timeZone: "Asia/Kolkata",
  }
})
