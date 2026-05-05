import { NextRequest, NextResponse } from "next/server"

const PUBLIC_PATHS = ["/sign-in", "/sign-up"]

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const token = request.cookies.get("access_token")?.value

  const isPublic = PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/")
  )

  if (!token && !isPublic) {
    const url = request.nextUrl.clone()
    url.pathname = "/sign-in"
    return NextResponse.redirect(url)
  }

  // Authenticated user on a public page — the sign-in page handles the
  // role-aware redirect to /dashboard or /inspector after login.
  // Here we just send them somewhere sensible if they land on /sign-in directly.
  if (token && isPublic) {
    const url = request.nextUrl.clone()
    url.pathname = "/dashboard"
    return NextResponse.redirect(url)
  }

  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!_next|favicon.ico|api).*)"],
}
