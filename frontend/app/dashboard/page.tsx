"use client"

import { useEffect } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { Clock, CheckCircle2, XCircle, LogOut, Shield, RefreshCw, Boxes, Users } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { useAuthStore } from "@/store/auth"
import { apiGet } from "@/lib/api"
import type { FirmProfile, NodeStatus } from "@/types"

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
