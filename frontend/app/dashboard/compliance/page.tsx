"use client"

import Link from "next/link"
import { ShieldCheck, Flame, ExternalLink } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuthStore } from "@/store/auth"
import { LicenseRenewalCard } from "../_license-renewal"
import { useTranslations } from "next-intl"

export default function CompliancePage() {
  const t = useTranslations("compliancePage")
  const { profile } = useAuthStore()

  if (!profile) return null

  if (profile.status !== "APPROVED") {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10">
        <Card>
          <CardContent className="p-6 space-y-2">
            <p className="font-medium">{t("unavailable")}</p>
            <p className="text-sm text-muted-foreground">
              {t("unavailableDescription", { status: profile.status })}
            </p>
            <Link href="/dashboard">
              <Button variant="outline" size="sm" className="mt-2">{t("back")}</Button>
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
          {t("title")}
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {isMfr
            ? t("manufacturerDescription")
            : t("firmDescription")}
        </p>
      </div>

      <LicenseRenewalCard profile={profile} />

      {isMfr ? (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-destructive" />
              <CardTitle className="text-base">{t("stockDestruction")}</CardTitle>
            </div>
            <CardDescription>
              {t("destructionDescription")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm font-medium">{t("workflow")}</p>
                <p className="text-xs text-muted-foreground">
                  {t("workflowDescription")}
                </p>
              </div>
              <Link href="/dashboard/inventory?tab=destruction">
                <Button size="sm" className="gap-1">
                  {t("openWorkflow")}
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
              <CardTitle className="text-base text-muted-foreground">{t("stockDestruction")}</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {t("notApplicable")}{" "}
              <Link href="/dashboard/inventory" className="text-violet-700 hover:underline">
                {t("returns")}
              </Link>{" "}{t("workflowSuffix")}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
