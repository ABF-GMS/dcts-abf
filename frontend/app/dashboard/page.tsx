"use client"

import { useEffect } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { Clock, CheckCircle2, XCircle, LogOut, Shield, RefreshCw, Boxes, Users, ArrowLeftRight } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { useAuthStore } from "@/store/auth"
import { apiGet } from "@/lib/api"
import type { FirmProfile, NodeStatus, RecentTransaction, TxnStatus, TxnType } from "@/types"

const TXN_STATUS_STYLE: Record<TxnStatus, string> = {
  CONFIRMED: "bg-green-100 text-green-700",
  INITIATED: "bg-blue-100 text-blue-700",
  REJECTED: "bg-red-100 text-red-700",
  CANCELLED: "bg-gray-100 text-gray-600",
}

const TXN_TYPE_STYLE: Record<TxnType, string> = {
  SALE: "bg-violet-100 text-violet-700",
  TRANSFER: "bg-sky-100 text-sky-700",
  RETURN: "bg-amber-100 text-amber-800",
  ADJUSTMENT: "bg-slate-100 text-slate-700",
}

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diffMs / 60_000)
  if (m < 1) return "just now"
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return `${d}d ago`
}

function RecentTransactionsCard({ ownNodeId }: { ownNodeId: string }) {
  const { data, isLoading } = useQuery<{ items: RecentTransaction[] }>({
    queryKey: ["firm-recent-txns", ownNodeId],
    queryFn: () => apiGet("/v1/firms/me/recent-transactions?limit=5"),
  })
  const items = data?.items ?? []

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="h-4 w-4 text-slate-600" />
          <CardTitle className="text-base">Recent transactions</CardTitle>
        </div>
        <span className="text-xs text-muted-foreground">last 5</span>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground py-4 text-center">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">No transactions yet</p>
        ) : (
          <div className="space-y-2.5">
            {items.map((t) => (
                <div key={t.txn_id} className="flex items-center gap-3 py-2 border-b border-slate-50 last:border-b-0 text-xs">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${TXN_TYPE_STYLE[t.txn_type] ?? "bg-gray-100 text-gray-600"}`}>
                        {t.txn_type}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${TXN_STATUS_STYLE[t.status] ?? "bg-gray-100 text-gray-600"}`}>
                        {t.status}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground truncate">{t.txn_id.slice(0, 8)}</span>
                    </div>
                    <p className="text-slate-700 mt-1 truncate">
                      <span className="font-medium">{t.from_trade_name ?? "—"}</span>
                      <span className="text-muted-foreground mx-1.5">→</span>
                      <span className="font-medium">{t.to_trade_name ?? "—"}</span>
                    </p>
                    <p className="text-muted-foreground mt-0.5 truncate">
                      {t.drug_generic_name ?? "—"} · {t.qty.toLocaleString("en-IN")} units
                    </p>
                  </div>
                  <span className="text-muted-foreground shrink-0">{timeAgo(t.logged_at)}</span>
                </div>
              ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Status helpers ───────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: NodeStatus }) {
  if (status === "APPROVED") {
    return (
      <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1">
        <CheckCircle2 className="h-3 w-3" />
        Approved
      </Badge>
    )
  }
  if (status === "REJECTED") {
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="h-3 w-3" />
        Rejected
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1">
      <Clock className="h-3 w-3" />
      Pending review
    </Badge>
  )
}

function StatusBanner({ status, rejectionReason }: { status: NodeStatus; rejectionReason?: string | null }) {
  if (status === "PENDING") {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 flex gap-4">
        <Clock className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-medium text-amber-900">Registration under review</p>
          <p className="text-sm text-amber-700 mt-1">
            Your application has been received and is being reviewed by a Drug
            Inspector. This typically takes 1–3 working days. You'll receive an
            email once a decision is made.
          </p>
        </div>
      </div>
    )
  }
  if (status === "APPROVED") {
    return (
      <div className="rounded-xl border border-green-200 bg-green-50 p-5 flex gap-4">
        <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-medium text-green-900">Registration approved</p>
          <p className="text-sm text-green-700 mt-1">
            Your firm is fully registered on DCTS. You can now record and track
            drug transactions.
          </p>
        </div>
      </div>
    )
  }
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-5 flex gap-4">
      <XCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
      <div>
        <p className="font-medium text-red-900">Registration rejected</p>
        {rejectionReason && (
          <p className="text-sm text-red-700 mt-1">
            <span className="font-medium">Reason: </span>{rejectionReason}
          </p>
        )}
        {!rejectionReason && (
          <p className="text-sm text-red-700 mt-1">
            Your application was not approved. Please update your details and reapply.
          </p>
        )}
        <div className="mt-3">
          <Link href="/dashboard/reapply">
            <Button size="sm" variant="destructive">Update &amp; reapply</Button>
          </Link>
        </div>
      </div>
    </div>
  )
}

// ─── Field row ────────────────────────────────────────────────────────────────

function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium">{value || "—"}</p>
    </div>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const router = useRouter()
  const { signOut, accessToken, isHydrated } = useAuthStore()

  const {
    data: profile,
    isLoading,
    error,
    refetch,
  } = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
    enabled: isHydrated && !!accessToken,
  })

  // If auth store has no token after hydration, kick to sign-in
  useEffect(() => {
    if (isHydrated && !accessToken) {
      router.replace("/sign-in")
    }
  }, [isHydrated, accessToken, router])

  const handleSignOut = () => {
    signOut()
    router.replace("/sign-in")
  }

  if (!isHydrated || isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (error || !profile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">Failed to load profile.</p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top bar */}
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-slate-900 flex items-center justify-center">
              <Shield className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-semibold text-sm">DCTS</span>
          </div>

          <div className="flex items-center gap-3">
            <StatusBadge status={profile.status} />
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSignOut}
              className="text-muted-foreground"
            >
              <LogOut className="h-4 w-4 mr-1.5" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      {/* Content */}
      <main className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        {/* Page title */}
        <div>
          <h1 className="text-xl font-bold">{profile.trade_name}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {profile.node_type === "MANUFACTURER" ? "Manufacturer" : "C&F Agent"} ·{" "}
            {profile.ufid ?? <span className="italic">UFID pending approval</span>}
          </p>
        </div>

        {/* Status banner */}
        <StatusBanner status={profile.status} rejectionReason={profile.rejection_reason} />

        {/* Inventory entry point — only when approved */}
        {profile.status === "APPROVED" && (
          <Card>
            <CardContent className="p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-900 flex items-center justify-center shrink-0">
                  <Boxes className="w-4 h-4 text-white" />
                </div>
                <div>
                  <p className="font-medium text-sm">Inventory</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {profile.node_type === "MANUFACTURER"
                      ? "Register batches, dispatch to C&F agents, and track stock."
                      : "Receive shipments, return stock, and track holdings."}
                  </p>
                </div>
              </div>
              <Link href="/dashboard/inventory">
                <Button size="sm">Open</Button>
              </Link>
            </CardContent>
          </Card>
        )}

        {/* Recent transactions — only when approved */}
        {profile.status === "APPROVED" && (
          <RecentTransactionsCard ownNodeId={profile.node_id} />
        )}

        {/* C&F agents — manufacturer only, only when approved */}
        {profile.status === "APPROVED" && profile.node_type === "MANUFACTURER" && (
          <Card>
            <CardContent className="p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-700 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4 text-white" />
                </div>
                <div>
                  <p className="font-medium text-sm">C&F Agents</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Register and manage C&F agents under your firm.
                  </p>
                </div>
              </div>
              <Link href="/dashboard/cf-agents">
                <Button size="sm" variant="outline">Manage</Button>
              </Link>
            </CardContent>
          </Card>
        )}

        {/* Firm details */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Firm information</CardTitle>
            <CardDescription>Details submitted during registration</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
              <Field label="UFID" value={profile.ufid ?? "Pending approval"} />
              <Field label="Trade name" value={profile.trade_name} />
              <Field label="Legal name" value={profile.legal_name} />
              <Field label="Drug license no." value={profile.license_no} />
              <Field label="Issuing authority" value={profile.license_authority} />
              <Field label="License expiry" value={profile.license_validity ? new Date(profile.license_validity).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—"} />
              {profile.cin && <Field label="CIN" value={profile.cin} />}
              <Field label="GSTIN" value={profile.gstin} />
              <Field
                label="Registered on"
                value={new Date(profile.created_at).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              />
            </div>

            <Separator />

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
              <Field label="Address" value={profile.address} />
              <Field label="District" value={profile.district} />
              <Field label="Pincode" value={profile.pincode} />
              {profile.police_station && (
                <Field label="Police station" value={profile.police_station} />
              )}
            </div>

            <Separator />

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
              <Field label="Contact person" value={profile.contact_name} />
              <Field label="Mobile" value={profile.contact_phone} />
              <Field label="Email" value={profile.contact_email} />
            </div>
          </CardContent>
        </Card>

        {/* Documents */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Documents</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              {profile.drug_license_doc ? (
                <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
              )}
              <span className="text-sm">Drug License</span>
            </div>
            <div className="flex items-center gap-2">
              {profile.gst_cert_doc ? (
                <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
              )}
              <span className="text-sm">GST Certificate</span>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
