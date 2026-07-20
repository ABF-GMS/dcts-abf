"use client"

import { FormulationsTable } from "../_views"
import { AdminMasterTabs } from "@/components/PortalSectionTabs"

export default function AdminFormulationsPage() {
  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
      <AdminMasterTabs />
      <div>
        <h1 className="text-xl font-bold">Formulation Master</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Notified molecules tracked by DCTS. Add, edit, or remove formulations.
        </p>
      </div>
      <FormulationsTable />
    </div>
  )
}
