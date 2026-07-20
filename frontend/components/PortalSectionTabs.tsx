"use client"

import { usePathname } from "next/navigation"

import { SectionTabs, type SectionTab } from "@/components/SectionTabs"

const adminMonitoringTabs: SectionTab[] = [
  { href: "/admin/insights", label: "Insights" },
  { href: "/admin/transactions", label: "Transactions" },
  { href: "/admin/audit-trail", label: "Audit Trail" },
]

const adminStockTabs: SectionTab[] = [
  { href: "/admin/stocks/districts", label: "District Stocks" },
  { href: "/admin/stocks/manufacturers", label: "Manufacturer Stocks" },
  { href: "/admin/stocks/alerts", label: "Excess Stock" },
]

const adminRegistryTabs: SectionTab[] = [
  { href: "/admin/nodes", label: "All Firms" },
  { href: "/admin/firms/register", label: "Register Firm" },
  { href: "/admin/inspectors", label: "Inspectors" },
]

const adminComplianceTabs: SectionTab[] = [
  { href: "/admin/molecule-approvals", label: "Molecule Approvals" },
  { href: "/admin/drug-authorizations", label: "Drug Authorizations" },
  { href: "/admin/license-renewals", label: "License Renewals" },
  { href: "/admin/destruction", label: "Destruction" },
]

const adminMasterTabs: SectionTab[] = [
  { href: "/admin/formulations", label: "Formulation Master" },
  { href: "/admin/geography", label: "Geography Master" },
]

const inspectorFirmTabs: SectionTab[] = [
  { href: "/inspector/firms", label: "Firms in District", exact: true },
  { href: "/inspector/firms/register", label: "Register Firm" },
]

const inspectorReviewTabs: SectionTab[] = [
  { href: "/inspector/license-renewals", label: "License Renewals" },
  { href: "/inspector/molecule-approvals", label: "Molecule Approvals" },
  { href: "/inspector/drug-authorizations", label: "Drug Authorizations" },
  { href: "/inspector/destruction", label: "Destruction" },
]

export function AdminMonitoringTabs() {
  return <SectionTabs tabs={adminMonitoringTabs} />
}

export function AdminStockTabs() {
  return <SectionTabs tabs={adminStockTabs} />
}

export function AdminRegistryTabs() {
  return <SectionTabs tabs={adminRegistryTabs} />
}

export function AdminMasterTabs() {
  return <SectionTabs tabs={adminMasterTabs} />
}

export function FirmRegistryTabs() {
  const pathname = usePathname()
  const inspector = pathname.startsWith("/inspector")
  return (
    <SectionTabs
      tabs={inspector ? inspectorFirmTabs : adminRegistryTabs}
      tone={inspector ? "emerald" : "violet"}
    />
  )
}

export function ComplianceReviewTabs() {
  const pathname = usePathname()
  const inspector = pathname.startsWith("/inspector")
  return (
    <SectionTabs
      tabs={inspector ? inspectorReviewTabs : adminComplianceTabs}
      tone={inspector ? "emerald" : "violet"}
    />
  )
}
