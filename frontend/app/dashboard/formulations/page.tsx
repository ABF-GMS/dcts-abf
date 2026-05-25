"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { RefreshCw, CheckCircle2, XCircle, Pill } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { useAuthStore } from "@/store/auth"
import { apiGet } from "@/lib/api"
import type { Formulation, FormulationListResponse } from "@/types"

export default function FormulationMasterPage() {
  const router = useRouter()
  const { profile } = useAuthStore()

  const isMfr = profile?.node_type === "MANUFACTURER"

  useEffect(() => {
    if (profile && !isMfr) router.replace("/dashboard")
  }, [profile, isMfr, router])

  const { data, isLoading } = useQuery<FormulationListResponse>({
    queryKey: ["firm-formulations"],
    queryFn: () => apiGet("/v1/firms/me/formulations"),
    enabled: isMfr,
  })

  if (!profile || !isMfr) return null

  const items: Formulation[] = data?.items ?? []

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold flex items-center gap-2">
          <Pill className="h-5 w-5 text-slate-600" />
          Formulation Master
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Notified molecules tracked by DCTS. Read-only reference — formulations
          are maintained by Drug Inspectors.
        </p>
      </div>

      <div className="rounded-lg border bg-white overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : items.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-muted-foreground">
            No formulations in the product master.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Code</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Generic Name</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Formulation</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Strength</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Pack Size</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Schedule</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Controlled</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((f) => (
                  <tr key={f.drug_code} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{f.drug_code}</td>
                    <td className="px-3 py-2.5 font-medium">{f.generic_name}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{f.formulation}</td>
                    <td className="px-3 py-2.5">{f.strength}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{f.pack_size ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      <Badge variant="outline" className="text-[10px]">{f.schedule_class}</Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      {f.controlled_flag ? (
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                      ) : (
                        <XCircle className="h-4 w-4 text-muted-foreground" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {data?.total ?? 0} formulations in product master
      </p>
    </div>
  )
}
