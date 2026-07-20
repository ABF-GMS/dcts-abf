"use client"

import { DestructionTable } from "../_views"
import { ComplianceReviewTabs } from "@/components/PortalSectionTabs"

export default function AdminDestructionPage() {
  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
      <ComplianceReviewTabs />
      <div>
        <h1 className="text-xl font-bold">Stock Destruction</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Two-phase review: approve destruction intent, then verify the destruction certificate.
        </p>
      </div>
      <DestructionTable />
    </div>
  )
}
