"use client"

import Link from "next/link"
import { ShieldCheck, Flame, ExternalLink } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuthStore } from "@/store/auth"
import { LicenseRenewalCard } from "../_license-renewal"

export default function CompliancePage() {
  const { profile } = useAuthStore()

  if (!profile) return null

  if (profile.status !== "APPROVED") {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10">
        <Card>
          <CardContent className="p-6 space-y-2">
            <p className="font-medium">Compliance tools unavailable</p>
            <p className="text-sm text-muted-foreground">
              Your firm registration is <b>{profile.status}</b>. Compliance actions become
              available once your firm is approved.
            </p>
            <Link href="/dashboard">
              <Button variant="outline" size="sm" className="mt-2">Back to dashboard</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    )
  }

  const isMfr = profile.node_type === "MANUFACTURER"

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-slate-600" />
          Compliance
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {isMfr
            ? "Renew your drug license and manage destruction of expired or damaged stock."
            : "Renew your drug license."}
        </p>
      </div>

      <LicenseRenewalCard profile={profile} />

      {isMfr ? (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-destructive" />
              <CardTitle className="text-base">Stock destruction</CardTitle>
            </div>
            <CardDescription>
              Request destruction of expired or damaged batches, track inspector approvals,
              and upload the destruction certificate.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm font-medium">Destruction workflow</p>
                <p className="text-xs text-muted-foreground">
                  Two-phase review: inspector approves the request, you destroy the stock and
                  upload the certificate, inspector confirms. The full UI lives under Inventory.
                </p>
              </div>
              <Link href="/dashboard/inventory?tab=destruction">
                <Button size="sm" className="gap-1">
                  Open destruction workflow
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-muted-foreground" />
              <CardTitle className="text-base text-muted-foreground">Stock destruction</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Destruction requests are not applicable to C&amp;F Agents. Expired or damaged
              stock should be returned to the originating manufacturer via the{" "}
              <Link href="/dashboard/inventory" className="text-violet-700 hover:underline">
                Returns
              </Link>{" "}
              workflow.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
