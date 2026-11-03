"use client"

import { useTranslations } from "next-intl"
import { usePathname } from "next/navigation"

import { SectionTabs, type SectionTab } from "@/components/SectionTabs"

function usePortalTabs() {
  const t = useTranslations("tabs")
  return {
    monitoring: [
      { href: "/admin/insights", label: t("insights") },
      { href: "/admin/flowchart", label: t("flowchart") },
      { href: "/admin/heatmap", label: t("heatMap") },
      { href: "/admin/stakeholders", label: t("stakeholders") },
      { href: "/admin/transactions", label: t("transactions") },
      { href: "/admin/audit-trail", label: t("auditTrail") },
    ] satisfies SectionTab[],
    stocks: [
      { href: "/admin/stocks/districts", label: t("districtStocks") },
      { href: "/admin/stocks/manufacturers", label: t("manufacturerStocks") },
      { href: "/admin/stocks/alerts", label: t("excessStock") },
    ] satisfies SectionTab[],
    registry: [
      { href: "/admin/nodes", label: t("allFirms") },
      { href: "/admin/firms/register", label: t("registerFirm") },
      { href: "/admin/inspectors", label: t("inspectors") },
    ] satisfies SectionTab[],
    compliance: [
      { href: "/admin/molecule-approvals", label: t("moleculeApprovals") },
      { href: "/admin/drug-authorizations", label: t("drugAuthorizations") },
      { href: "/admin/official-orders", label: t("officialOrders") },
      { href: "/admin/license-renewals", label: t("licenseRenewals") },
      { href: "/admin/destruction", label: t("destruction") },
    ] satisfies SectionTab[],
    masters: [
      { href: "/admin/formulations", label: t("formulationMaster") },
      { href: "/admin/geography", label: t("geographyMaster") },
    ] satisfies SectionTab[],
    inspectorFirms: [
      { href: "/inspector/firms", label: t("firmsInDistrict"), exact: true },
      { href: "/inspector/firms/register", label: t("registerFirm") },
    ] satisfies SectionTab[],
    inspectorReviews: [
      { href: "/inspector/license-renewals", label: t("licenseRenewals") },
      { href: "/inspector/molecule-approvals", label: t("moleculeApprovals") },
      { href: "/inspector/drug-authorizations", label: t("drugAuthorizations") },
      { href: "/inspector/official-orders", label: t("officialOrders") },
      { href: "/inspector/destruction", label: t("destruction") },
    ] satisfies SectionTab[],
  }
}

export function AdminMonitoringTabs() {
  return <SectionTabs tabs={usePortalTabs().monitoring} />
}

export function AdminStockTabs() {
  return <SectionTabs tabs={usePortalTabs().stocks} />
}

export function AdminRegistryTabs() {
  return <SectionTabs tabs={usePortalTabs().registry} />
}

export function AdminMasterTabs() {
  return <SectionTabs tabs={usePortalTabs().masters} />
}

export function FirmRegistryTabs() {
  const pathname = usePathname()
  const tabs = usePortalTabs()
  const inspector = pathname.startsWith("/inspector")
  return (
    <SectionTabs
      tabs={inspector ? tabs.inspectorFirms : tabs.registry}
      tone={inspector ? "emerald" : "violet"}
    />
  )
}

export function ComplianceReviewTabs() {
  const pathname = usePathname()
  const tabs = usePortalTabs()
  const inspector = pathname.startsWith("/inspector")
  return (
    <SectionTabs
      tabs={inspector ? tabs.inspectorReviews : tabs.compliance}
      tone={inspector ? "emerald" : "violet"}
    />
  )
}
