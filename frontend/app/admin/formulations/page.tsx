"use client"

import { FormulationsTable } from "../_views"
import { AdminMasterTabs } from "@/components/PortalSectionTabs"
import { useTranslations } from "next-intl"

export default function AdminFormulationsPage() {
  const t = useTranslations("adminStocks")
  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
      <AdminMasterTabs />
      <div>
        <h1 className="text-xl font-bold">{t("formulationsTitle")}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {t("formulationsDescription")}
        </p>
      </div>
      <FormulationsTable />
    </div>
  )
}
