export const EXPIRING_SOON_DAYS = 90

export type ExpiryStatus = "expired" | "soon" | "ok"

function parseDateOnly(value: string): Date | null {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number)
  if (year && month && day) return new Date(year, month - 1, day)

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate())
}

function startOfToday(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

export function expiryStatus(expiryDate: string | null | undefined): ExpiryStatus {
  if (!expiryDate) return "ok"

  const expiry = parseDateOnly(expiryDate)
  if (!expiry) return "ok"

  const today = startOfToday()
  if (expiry < today) return "expired"

  const msUntilExpiry = expiry.getTime() - today.getTime()
  const daysUntilExpiry = Math.ceil(msUntilExpiry / 86_400_000)
  return daysUntilExpiry <= EXPIRING_SOON_DAYS ? "soon" : "ok"
}

export function expiryBadgeLabel(status: ExpiryStatus): string | null {
  if (status === "expired") return "Expired"
  if (status === "soon") return "Expiring soon"
  return null
}

export function expiryBadgeClass(status: ExpiryStatus): string {
  if (status === "expired") return "bg-red-100 text-red-700 border-red-200 hover:bg-red-100"
  if (status === "soon") return "bg-amber-100 text-amber-800 border-amber-200 hover:bg-amber-100"
  return ""
}

export function expiryRowClass(status: ExpiryStatus): string {
  if (status === "expired") return "bg-red-50/60 hover:bg-red-50"
  if (status === "soon") return "bg-amber-50/60 hover:bg-amber-50"
  return "hover:bg-slate-50"
}

export function expiryTextClass(status: ExpiryStatus): string {
  if (status === "expired") return "text-red-700"
  if (status === "soon") return "text-amber-800"
  return ""
}
