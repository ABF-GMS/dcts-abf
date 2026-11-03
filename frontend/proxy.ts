import { NextRequest, NextResponse } from "next/server"
import { DEFAULT_LOCALE, isAppLocale, LOCALE_COOKIE } from "@/i18n/config"

const PUBLIC_PATHS = ["/sign-in", "/sign-up"]

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const token = request.cookies.get("access_token")?.value
  const requestedLocale = request.cookies.get(LOCALE_COOKIE)?.value
  const locale = isAppLocale(requestedLocale) ? requestedLocale : DEFAULT_LOCALE

  const isPublic = PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/")
  )

  if (!token && !isPublic) {
    const url = request.nextUrl.clone()
    url.pathname = "/sign-in"
    return NextResponse.redirect(url)
  }

  // Authenticated user on a public page — redirect to the right home screen.
  if (token && isPublic) {
    const nodeType = request.cookies.get("node_type")?.value
    const url = request.nextUrl.clone()
    url.pathname =
      nodeType === "ADMIN" ? "/admin"
        : nodeType === "INSPECTOR" ? "/inspector"
          : "/dashboard"
    return NextResponse.redirect(url)
  }

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-dcts-locale", locale)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set("Content-Language", locale === "pa" ? "pa-IN" : "en-IN")
  return response
}

export const config = {
  matcher: ["/((?!_next|favicon.ico|api).*)"],
}
