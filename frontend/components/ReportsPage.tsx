"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { RotateCcw } from "lucide-react"
import { useTranslations } from "next-intl"
import { apiGet } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

type Tab = "sales" | "stock" | "register" | "expiry"
type ReportRow = Record<string, string | number | null | undefined>
type Formulation = { dosage_form: string; strength_value: string; strength_unit: string; label: string }
type Organisation = { node_id: string; trade_name: string; node_type: string }
type FilterOptions = {
  drugs: Array<{ drug_code: string; name: string }>
  formulations: Formulation[]
  manufacturers: Organisation[]
  firms: Organisation[]
}
type Filters = {
  from: string
  to: string
  drug_code: string
  formulation: string
  batch_no: string
  manufacturer_id: string
  firm_id: string
}

const emptyFilters: Filters = {
  from: "", to: "", drug_code: "", formulation: "", batch_no: "", manufacturer_id: "", firm_id: "",
}

function buildQuery(filters: Filters, formulations: Formulation[]) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value && key !== "formulation") params.set(key, value)
  }
  if (filters.formulation) {
    const formulation = formulations[Number(filters.formulation)]
    if (formulation) {
      params.set("dosage_form", formulation.dosage_form)
      params.set("strength_value", formulation.strength_value)
      params.set("strength_unit", formulation.strength_unit)
    }
  }
  const query = params.toString()
  return query ? `?${query}` : ""
}

export function ReportsPage() {
  const t = useTranslations("reports")
  const profile = useAuthStore((state) => state.profile)
  const [tab, setTab] = useState<Tab>("sales")
  const [search, setSearch] = useState("")
  const [draftFilters, setDraftFilters] = useState<Filters>(emptyFilters)
  const [appliedFilters, setAppliedFilters] = useState<Filters>(emptyFilters)
  const options = useQuery({ queryKey: ["reports", "filter-options"], queryFn: () => apiGet<FilterOptions>("/v1/reports/filter-options") })
  const query = buildQuery(appliedFilters, options.data?.formulations ?? [])
  const endpoint = tab === "sales" ? "/v1/reports/sales" : tab === "stock" ? "/v1/reports/stock" : tab === "register" ? "/v1/reports/stock-register" : "/v1/reports/expiry"
  const report = useQuery({
    queryKey: ["reports", tab, query],
    queryFn: () => apiGet<ReportRow[]>(`${endpoint}${query}`),
  })
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return report.data ?? []
    return (report.data ?? []).filter((row) => Object.values(row).join(" ").toLowerCase().includes(needle))
  }, [report.data, search])
  const showOrganisationFilters = profile?.node_type === "ADMIN" || profile?.node_type === "INSPECTOR"

  const setFilter = (key: keyof Filters, value: string) => setDraftFilters((current) => ({ ...current, [key]: value }))
  const resetFilters = () => {
    setDraftFilters(emptyFilters)
    setAppliedFilters(emptyFilters)
  }
  const exportCsv = () => {
    const headers = rows.length ? Object.keys(rows[0]) : []
    const escape = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`
    const content = [headers.map(escape).join(","), ...rows.map((row) => headers.map((key) => escape(row[key])).join(","))].join("\n")
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob([content], { type: "text/csv" }))
    link.download = `${tab}-report.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return <main className="max-w-6xl mx-auto px-4 py-6 space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-xl font-semibold">{t("title")}</h1><p className="text-sm text-muted-foreground">{t("description")}</p></div>
      <Button size="sm" variant="outline" onClick={exportCsv} disabled={!rows.length}>{t("exportCsv")}</Button>
    </div>
    <div className="flex gap-2 overflow-x-auto pb-1">{(["sales", "stock", "register", "expiry"] as Tab[]).map((item) => <Button key={item} size="sm" variant={tab === item ? "default" : "outline"} onClick={() => setTab(item)}>{t(item)}</Button>)}</div>
    <Card>
      <CardContent className="pt-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-sm"><span>{t("dateFrom")}</span><Input type="date" value={draftFilters.from} onChange={(event) => setFilter("from", event.target.value)} /></label>
          <label className="space-y-1 text-sm"><span>{t("dateTo")}</span><Input type="date" value={draftFilters.to} onChange={(event) => setFilter("to", event.target.value)} /></label>
          <label className="space-y-1 text-sm"><span>{t("drug")}</span><select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={draftFilters.drug_code} onChange={(event) => setFilter("drug_code", event.target.value)}><option value="">{t("allDrugs")}</option>{(options.data?.drugs ?? []).map((drug) => <option key={drug.drug_code} value={drug.drug_code}>{drug.name}</option>)}</select></label>
          <label className="space-y-1 text-sm"><span>{t("formulation")}</span><select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={draftFilters.formulation} onChange={(event) => setFilter("formulation", event.target.value)}><option value="">{t("allFormulations")}</option>{(options.data?.formulations ?? []).map((formulation, index) => <option key={`${formulation.label}-${index}`} value={String(index)}>{formulation.label}</option>)}</select></label>
          <label className="space-y-1 text-sm"><span>{t("batchNumber")}</span><Input value={draftFilters.batch_no} onChange={(event) => setFilter("batch_no", event.target.value)} placeholder={t("batchNumber")} /></label>
          {showOrganisationFilters && <label className="space-y-1 text-sm"><span>{t("manufacturer")}</span><select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={draftFilters.manufacturer_id} onChange={(event) => setFilter("manufacturer_id", event.target.value)}><option value="">{t("allManufacturers")}</option>{(options.data?.manufacturers ?? []).map((firm) => <option key={firm.node_id} value={firm.node_id}>{firm.trade_name}</option>)}</select></label>}
          {showOrganisationFilters && <label className="space-y-1 text-sm"><span>{t("firm")}</span><select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={draftFilters.firm_id} onChange={(event) => setFilter("firm_id", event.target.value)}><option value="">{t("allFirms")}</option>{(options.data?.firms ?? []).map((firm) => <option key={firm.node_id} value={firm.node_id}>{firm.trade_name}</option>)}</select></label>}
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="icon" onClick={resetFilters} title={t("resetFilters")} aria-label={t("resetFilters")}><RotateCcw className="h-4 w-4" /></Button>
          <Button size="sm" onClick={() => setAppliedFilters(draftFilters)} disabled={report.isFetching || options.isLoading}>{t("applyFilters")}</Button>
        </div>
      </CardContent>
    </Card>
    <Card><CardHeader className="flex-row items-center justify-between gap-3"><CardTitle className="text-base">{t(tab)}</CardTitle><Input className="max-w-xs" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("search")} /></CardHeader><CardContent className="p-0 overflow-x-auto">
      {report.isLoading ? <p className="p-6 text-sm text-muted-foreground">{t("loading")}</p> : !rows.length ? <p className="p-6 text-sm text-muted-foreground">{t("empty")}</p> : <table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs text-muted-foreground"><tr>{Object.keys(rows[0]).map((key) => <th className="px-4 py-2 font-medium whitespace-nowrap" key={key}>{key.replaceAll("_", " ")}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr className="border-t" key={`${String(row.batch_no ?? row.invoice_no ?? index)}-${index}`}>{Object.values(row).map((value, cell) => <td className="px-4 py-2 whitespace-nowrap" key={cell}>{String(value ?? "-")}</td>)}</tr>)}</tbody></table>}
    </CardContent></Card>
  </main>
}
