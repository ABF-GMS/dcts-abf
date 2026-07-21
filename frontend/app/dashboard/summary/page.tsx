"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  ArrowLeft, RefreshCw, Truck, PackageCheck, Undo2, Trash2, BarChart3,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { apiGet } from "@/lib/api"
import type { FirmDashboard, FirmSummary } from "@/types"
import { useTranslations } from "next-intl"

const DESTRUCTION_TINT: Record<string, string> = {
  PENDING:      "bg-amber-100 text-amber-800",
  APPROVED:     "bg-blue-100 text-blue-700",
  REJECTED:     "bg-red-100 text-red-700",
  CANCELLED:    "bg-gray-100 text-gray-600",
  DOC_PENDING:  "bg-violet-100 text-violet-700",
  COMPLETED:    "bg-green-100 text-green-700",
  DOC_REJECTED: "bg-red-100 text-red-700",
}

function StatTile({
  Icon, label, count, qty, accent,
}: {
  Icon: typeof Truck
  label: string
  count: number
  qty: number
  accent: string
}) {
  const t = useTranslations("firmSummary")
  return (
    <Card>
      <CardContent className="p-4 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-2xl font-bold mt-0.5 leading-none">{qty.toLocaleString("en-IN")}</p>
          <p className="text-[11px] text-muted-foreground mt-1.5">
            {t("transactions", { count })}
          </p>
        </div>
        <div className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${accent}`}>
          <Icon className="w-4 h-4" />
        </div>
      </CardContent>
    </Card>
  )
}

export default function SummaryPage() {
  const t = useTranslations("firmSummary")
  const [drugCode, setDrugCode] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")

  // Drug dropdown values come from the per-drug stock list — same source as dashboard.
  const { data: dashboard } = useQuery<FirmDashboard>({
    queryKey: ["firm-dashboard"],
    queryFn: () => apiGet<FirmDashboard>("/v1/firms/me/dashboard"),
  })

  const queryString = useMemo(() => {
    const p = new URLSearchParams()
    if (drugCode) p.set("drug_code", drugCode)
    if (dateFrom) p.set("from", dateFrom)
    if (dateTo) p.set("to", dateTo)
    return p.toString()
  }, [drugCode, dateFrom, dateTo])

  const { data: summary, isLoading } = useQuery<FirmSummary>({
    queryKey: ["firm-summary", queryString],
    queryFn: () => apiGet<FirmSummary>(`/v1/firms/me/summary${queryString ? `?${queryString}` : ""}`),
  })

  const reset = () => { setDrugCode(""); setDateFrom(""); setDateTo("") }
  const destructionLabels: Record<string, string> = {
    PENDING: t("awaitingPhase1"), APPROVED: t("phase1Approved"), REJECTED: t("phase1Rejected"), CANCELLED: t("cancelled"), DOC_PENDING: t("awaitingPhase2"), COMPLETED: t("completed"), DOC_REJECTED: t("documentRejected"),
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/dashboard" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
            <span>{t("back")}</span>
          </Link>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <BarChart3 className="h-4 w-4 text-violet-600" />
            {t("title")}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        {/* Filters */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{t("filters")}</CardTitle>
            <CardDescription>{t("filterDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">{t("drug")}</Label>
              <select
                value={drugCode}
                onChange={(e) => setDrugCode(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">{t("allDrugs")}</option>
                {dashboard?.stock.by_drug.map((d) => (
                  <option key={d.drug_code} value={d.drug_code}>
                    {d.generic_name} ({d.drug_code})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("from")}</Label>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("to")}</Label>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </div>
            {(drugCode || dateFrom || dateTo) && (
              <div className="sm:col-span-4">
                <Button variant="ghost" size="sm" onClick={reset}>{t("clearFilters")}</Button>
              </div>
            )}
          </CardContent>
        </Card>

        {isLoading || !summary ? (
          <Card>
            <CardContent className="flex items-center justify-center py-16">
              <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
            </CardContent>
          </Card>
        ) : (
          <>
            {/* In-transit */}
            <section className="space-y-2">
              <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("inTransit")}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <StatTile
                  Icon={Truck}
                  label={t("outboundPending")}
                  count={summary.in_transit.outbound.count}
                  qty={summary.in_transit.outbound.qty}
                  accent="bg-blue-100 text-blue-700"
                />
                <StatTile
                  Icon={Truck}
                  label={t("inboundPending")}
                  count={summary.in_transit.inbound.count}
                  qty={summary.in_transit.inbound.qty}
                  accent="bg-amber-100 text-amber-700"
                />
              </div>
            </section>

            {/* Accepted */}
            <section className="space-y-2">
              <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("accepted")}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <StatTile
                  Icon={PackageCheck}
                  label={t("inboundAccepted")}
                  count={summary.accepted.inbound.count}
                  qty={summary.accepted.inbound.qty}
                  accent="bg-green-100 text-green-700"
                />
              </div>
            </section>

            {/* Returns */}
            <section className="space-y-2">
              <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("returns")}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <StatTile
                  Icon={Undo2}
                  label={t("outboundReturns")}
                  count={summary.returns.outbound.count}
                  qty={summary.returns.outbound.qty}
                  accent="bg-amber-100 text-amber-700"
                />
                <StatTile
                  Icon={Undo2}
                  label={t("inboundReturns")}
                  count={summary.returns.inbound.count}
                  qty={summary.returns.inbound.qty}
                  accent="bg-violet-100 text-violet-700"
                />
              </div>
            </section>

            {/* Destructions */}
            <section className="space-y-2">
              <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("destructions")}</h2>
              <Card>
                <CardContent className="p-0">
                  {Object.keys(summary.destructions).length === 0 ? (
                    <div className="px-5 py-8 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                      <Trash2 className="h-6 w-6 opacity-30" />
                      {t("noDestructions")}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="border-b bg-slate-50">
                          <tr>
                            <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("status")}</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("requests")}</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("quantity")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {Object.entries(summary.destructions).map(([status, b]) => (
                            <tr key={status} className="hover:bg-slate-50">
                              <td className="px-4 py-2">
                                <Badge className={`${DESTRUCTION_TINT[status] ?? "bg-slate-100 text-slate-700"} hover:opacity-100`}>
                                  {destructionLabels[status] ?? status}
                                </Badge>
                              </td>
                              <td className="px-4 py-2 text-right font-mono">{b.count}</td>
                              <td className="px-4 py-2 text-right font-mono">{b.qty.toLocaleString("en-IN")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </section>
          </>
        )}
      </main>
    </div>
  )
}
