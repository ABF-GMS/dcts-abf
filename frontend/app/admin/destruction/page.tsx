"use client"

import { DestructionTable } from "../_views"
import { ComplianceReviewTabs } from "@/components/PortalSectionTabs"
import { useTranslations } from "next-intl"

export default function AdminDestructionPage() {
  const t = useTranslations("adminStocks")
  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
      <ComplianceReviewTabs />
      <div>
        <h1 className="text-xl font-bold">{t("destructionTitle")}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {t("destructionDescription")}
        </p>
      </div>
      <DestructionTable />
    </div>
  )
}
