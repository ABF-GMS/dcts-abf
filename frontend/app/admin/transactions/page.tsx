"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import {
  ChevronLeft, ChevronRight, Receipt, Search, X, MapPin, Pill, Building2, AlertOctagon, CheckCircle2, Clock, CalendarDays
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { AdminMonitoringTabs } from "@/components/PortalSectionTabs"
import { apiGet } from "@/lib/api"
import { PAYMENT_MODES, paymentModeLabel } from "@/lib/payments"
import type { AdminTransactionsResponse, TxnStatus, TxnType } from "@/types"

function StatusBadge({ status, label }: { status: TxnStatus; label: string }) {
  if (status === "CONFIRMED") return <Badge className="bg-green-100 text-green-800 hover:bg-green-100 text-[10px]"><CheckCircle2 className="h-3 w-3 mr-1"/> {label}</Badge>
  if (status === "REJECTED") return <Badge variant="destructive" className="text-[10px]"><AlertOctagon className="h-3 w-3 mr-1"/> {label}</Badge>
  if (status === "CANCELLED") return <Badge variant="secondary" className="bg-gray-100 text-gray-600 hover:bg-gray-100 text-[10px]"><X className="h-3 w-3 mr-1"/> {label}</Badge>
  return <Badge variant="secondary" className="bg-blue-100 text-blue-800 hover:bg-blue-100 text-[10px]"><Clock className="h-3 w-3 mr-1"/> {label}</Badge>
}

export default function AdminTransactionsPage() {
  const t = useTranslations("transactionPage")
  const locale = useLocale()
  const searchParams = useSearchParams()
  const [page, setPage] = useState(1)
  
  // Filters
  const [statusFilter, setStatusFilter] = useState<string>(searchParams.get("status") ?? "")
  const [typeFilter, setTypeFilter] = useState<string>("")
  const [drugCode, setDrugCode] = useState<string>("")
  const [batchNo, setBatchNo] = useState<string>("")
  const [district, setDistrict] = useState<string>("")
  const [firmNodeId, setFirmNodeId] = useState<string>("")
  const [dateFrom, setDateFrom] = useState<string>("")
  const [dateTo, setDateTo] = useState<string>("")
  
  const [drugCodeInput, setDrugCodeInput] = useState("")
  const [batchNoInput, setBatchNoInput] = useState("")
  const [districtInput, setDistrictInput] = useState("")
  const [firmInput, setFirmInput] = useState("")

  const PAGE_SIZE = 25

  const params = new URLSearchParams()
  if (statusFilter) params.set("status", statusFilter)
  if (typeFilter) params.set("txn_type", typeFilter)
  if (drugCode) params.set("drug_code", drugCode)
  if (batchNo) params.set("batch_no", batchNo)
  if (district) params.set("district", district)
  if (firmNodeId) params.set("firm_node_id", firmNodeId)
  if (dateFrom) params.set("from", dateFrom)
  if (dateTo) params.set("to", dateTo)
  params.set("page", String(page))
  params.set("page_size", String(PAGE_SIZE))

  const { data, isLoading } = useQuery<AdminTransactionsResponse>({
    queryKey: ["admin", "transactions", statusFilter, typeFilter, drugCode, batchNo, district, firmNodeId, dateFrom, dateTo, page],
    queryFn: () => apiGet(`/v1/admin/transactions?${params}`),
  })

  const clearFilters = () => {
    setStatusFilter("")
    setTypeFilter("")
    setDrugCode("")
    setBatchNo("")
    setDistrict("")
    setFirmNodeId("")
    setDateFrom("")
    setDateTo("")
    setDrugCodeInput("")
    setBatchNoInput("")
    setDistrictInput("")
    setFirmInput("")
    setPage(1)
  }

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const pages = Math.ceil(total / PAGE_SIZE)
  const typeLabels: Record<TxnType | "DISPENSING", string> = {
    SALE: t("sale"), TRANSFER: t("transfer"), RETURN: t("return"), ADJUSTMENT: t("adjustment"), DISPENSING: t("dispensing"),
  }
  const statusLabels: Record<TxnStatus, string> = {
    CONFIRMED: t("confirmed"), INITIATED: t("initiated"), REJECTED: t("rejected"), CANCELLED: t("cancelled"),
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <AdminMonitoringTabs />
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Receipt className="h-6 w-6 text-violet-600" /> {t("title")}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {t("adminDescription")}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-900">{t("filters")}</h2>
          <Button variant="ghost" size="sm" onClick={clearFilters} className="text-xs h-7 text-gray-500 hover:text-gray-900">
            {t("clearAll")}
          </Button>
        </div>
        <div className="flex flex-wrap gap-3">
          <div className="w-40">
            <label className="text-[10px] uppercase font-semibold text-gray-500 tracking-wide mb-1 block">{t("status")}</label>
            <select
              className="w-full border border-gray-200 rounded-md px-2 py-1.5 text-xs text-gray-700 bg-white"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
            >
              <option value="">{t("allStatuses")}</option>
              <option value="CONFIRMED">{t("confirmed")}</option>
              <option value="INITIATED">{t("initiated")}</option>
              <option value="REJECTED">{t("rejected")}</option>
              <option value="CANCELLED">{t("cancelled")}</option>
            </select>
          </div>
          <div className="w-40">
            <label className="text-[10px] uppercase font-semibold text-gray-500 tracking-wide mb-1 block">{t("type")}</label>
            <select
              className="w-full border border-gray-200 rounded-md px-2 py-1.5 text-xs text-gray-700 bg-white"
              value={typeFilter}
              onChange={(e) => { setTypeFilter(e.target.value); setPage(1) }}
            >
              <option value="">{t("allTypes")}</option>
              <option value="SALE">{t("sale")}</option>
              <option value="TRANSFER">{t("transfer")}</option>
              <option value="RETURN">{t("return")}</option>
              <option value="ADJUSTMENT">{t("adjustment")}</option>
              <option value="DISPENSING">{t("dispensing")}</option>
            </select>
          </div>
          <div className="w-48 relative">
            <label className="text-[10px] uppercase font-semibold text-gray-500 tracking-wide mb-1 block flex items-center gap-1">
              <Pill className="h-3 w-3"/> {t("drugCode")}
            </label>
            <Input
              className="text-xs h-8 pr-8"
              placeholder={t("drugCodePlaceholder")}
              value={drugCodeInput}
              onChange={(e) => setDrugCodeInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { setDrugCode(drugCodeInput); setPage(1) } }}
              onBlur={() => { setDrugCode(drugCodeInput); setPage(1) }}
            />
            {drugCodeInput && (
              <button onClick={() => { setDrugCodeInput(""); setDrugCode(""); setPage(1) }} className="absolute right-2 top-[22px] text-gray-400 hover:text-gray-700">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="w-48 relative">
            <label className="text-[10px] uppercase font-semibold text-gray-500 tracking-wide mb-1 block flex items-center gap-1">
              <Building2 className="h-3 w-3"/> {t("batchNo")}
            </label>
            <Input
              className="text-xs h-8 pr-8"
              placeholder={t("batchPlaceholder")}
              value={batchNoInput}
              onChange={(e) => setBatchNoInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { setBatchNo(batchNoInput); setPage(1) } }}
              onBlur={() => { setBatchNo(batchNoInput); setPage(1) }}
            />
            {batchNoInput && (
              <button onClick={() => { setBatchNoInput(""); setBatchNo(""); setPage(1) }} className="absolute right-2 top-[22px] text-gray-400 hover:text-gray-700">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="w-48 relative">
            <label className="text-[10px] uppercase font-semibold text-gray-500 tracking-wide mb-1 block flex items-center gap-1">
              <MapPin className="h-3 w-3"/> {t("district")}
            </label>
            <Input
              className="text-xs h-8 pr-8"
              placeholder={t("districtPlaceholder")}
              value={districtInput}
              onChange={(e) => setDistrictInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { setDistrict(districtInput); setPage(1) } }}
              onBlur={() => { setDistrict(districtInput); setPage(1) }}
            />
            {districtInput && (
              <button onClick={() => { setDistrictInput(""); setDistrict(""); setPage(1) }} className="absolute right-2 top-[22px] text-gray-400 hover:text-gray-700">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="w-48 relative">
            <label className="text-[10px] uppercase font-semibold text-gray-500 tracking-wide mb-1 block flex items-center gap-1">
              <Building2 className="h-3 w-3"/> {t("firmNodeId")}
            </label>
            <Input
              className="text-xs h-8 pr-8"
              placeholder={t("firmPlaceholder")}
              value={firmInput}
              onChange={(e) => setFirmInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { setFirmNodeId(firmInput); setPage(1) } }}
              onBlur={() => { setFirmNodeId(firmInput); setPage(1) }}
            />
            {firmInput && (
              <button onClick={() => { setFirmInput(""); setFirmNodeId(""); setPage(1) }} className="absolute right-2 top-[22px] text-gray-400 hover:text-gray-700">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="w-40">
            <label className="text-[10px] uppercase font-semibold text-gray-500 tracking-wide mb-1 block flex items-center gap-1">
              <CalendarDays className="h-3 w-3"/> {t("from")}
            </label>
            <Input
              className="text-xs h-8"
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => { setDateFrom(e.target.value); setPage(1) }}
            />
          </div>
          <div className="w-40">
            <label className="text-[10px] uppercase font-semibold text-gray-500 tracking-wide mb-1 block flex items-center gap-1">
              <CalendarDays className="h-3 w-3"/> {t("to")}
            </label>
            <Input
              className="text-xs h-8"
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => { setDateTo(e.target.value); setPage(1) }}
            />
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden flex flex-col">
        <div className="overflow-x-auto min-h-[400px]">
          <table className="w-full text-left text-sm text-gray-600 whitespace-nowrap">
            <thead className="bg-gray-50 text-xs text-gray-500 uppercase font-semibold sticky top-0 border-b border-gray-200 z-10">
              <tr>
                <th className="px-4 py-3">{t("txnIdDate")}</th>
                <th className="px-4 py-3">{t("typeStatus")}</th>
                <th className="px-4 py-3">{t("drug")}</th>
                <th className="px-4 py-3">{t("batch")}</th>
                <th className="px-4 py-3">{t("quantity")}</th>
                <th className="px-4 py-3">{t("transport")}</th>
                <th className="px-4 py-3">{t("payment")}</th>
                <th className="px-4 py-3">{t("sender")}</th>
                <th className="px-4 py-3">{t("receiver")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {isLoading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-gray-400">{t("loading")}</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-gray-500 bg-gray-50/50">
                    <Search className="h-8 w-8 mx-auto text-gray-300 mb-2" />
                    <p className="font-medium">{t("empty")}</p>
                    <p className="text-xs mt-1">{t("adjustFilters")}</p>
                  </td>
                </tr>
              ) : (
                items.map((txn) => (
                  <tr key={txn.txn_id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-3">
                      {txn.txn_type === "DISPENSING" ? (
                        <p className="font-mono text-xs text-gray-900 truncate max-w-[120px]" title={txn.txn_id}>{txn.txn_id.split("-")[0]}</p>
                      ) : (
                        <Link href={`/admin/transactions/${txn.txn_id}`} className="font-mono text-xs text-violet-700 hover:underline truncate max-w-[120px] block" title={txn.txn_id}>{txn.txn_id.split("-")[0]}</Link>
                      )}
                      <p className="text-[11px] text-gray-500 mt-0.5">{new Date(txn.logged_at).toLocaleString(locale === "pa" ? "pa-IN" : "en-IN")}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1.5 items-start">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          txn.txn_type === "SALE" ? "bg-violet-100 text-violet-700" :
                          txn.txn_type === "TRANSFER" ? "bg-sky-100 text-sky-700" :
                          txn.txn_type === "RETURN" ? "bg-amber-100 text-amber-800" :
                          txn.txn_type === "DISPENSING" ? "bg-emerald-100 text-emerald-800" :
                          "bg-slate-100 text-slate-700"
                        }`}>{typeLabels[txn.txn_type] ?? txn.txn_type}</span>
                        <StatusBadge status={txn.status} label={statusLabels[txn.status]} />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-gray-900 font-medium truncate max-w-[160px]" title={txn.drug_generic_name}>{txn.drug_generic_name}</p>
                      <p className="text-[11px] text-gray-500 font-mono mt-0.5">{txn.drug_code}</p>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        className="font-mono text-xs text-violet-700 hover:underline disabled:text-gray-400 disabled:no-underline"
                        onClick={() => { setBatchNoInput(txn.batch_no ?? ""); setBatchNo(txn.batch_no ?? ""); setPage(1) }}
                        disabled={!txn.batch_no}
                      >
                        {txn.batch_no ?? "—"}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-gray-900 tabular-nums">{txn.qty.toLocaleString("en-IN")}</span>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-gray-900 text-xs truncate max-w-[150px]" title={txn.logistics_partner ?? undefined}>
                        {txn.logistics_partner ?? "—"}
                      </p>
                      {txn.vehicle_no && (
                        <p className="text-[11px] text-gray-500 font-mono mt-0.5">{txn.vehicle_no}</p>
                      )}
                      {txn.logistics_phone && (
                        <p className="text-[11px] text-gray-500 mt-0.5">{txn.logistics_phone}</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-gray-900 text-xs">{paymentModeLabel(txn.payment_mode)}</p>
                      {txn.payment_reference && (
                        <p className="text-[11px] text-gray-500 font-mono mt-0.5 truncate max-w-[140px]" title={txn.payment_reference}>
                          {txn.payment_reference}
                        </p>
                      )}
                      {txn.cheque_no && (
                        <p className="text-[11px] text-gray-500 mt-0.5 truncate max-w-[140px]">#{txn.cheque_no}</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-gray-900 font-medium truncate max-w-[180px]" title={txn.from_trade_name}>{txn.from_trade_name}</p>
                      <p className="text-[11px] text-gray-500 mt-0.5 truncate max-w-[180px]">
                        {txn.from_district} · {txn.from_node_type === "MANUFACTURER" ? "MFR" : "C&F"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-gray-900 font-medium truncate max-w-[180px]" title={txn.to_trade_name}>{txn.to_trade_name}</p>
                      <p className="text-[11px] text-gray-500 mt-0.5 truncate max-w-[180px]">
                        {txn.to_district} · {txn.to_node_type === "MANUFACTURER" ? "MFR" : "C&F"}
                      </p>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Payment-mode legend for the Payment column */}
        <div className="border-t border-gray-200 px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-500">
          <span className="font-semibold uppercase tracking-wide">{t("paymentLegend")}</span>
          {PAYMENT_MODES.map((mode) => (
            <span key={mode} className="rounded bg-gray-100 px-1.5 py-0.5 text-gray-700">
              {paymentModeLabel(mode)}
            </span>
          ))}
        </div>

        {/* Pagination */}
        <div className="bg-gray-50 px-4 py-3 border-t border-gray-200 flex items-center justify-between mt-auto">
          <p className="text-xs text-gray-500">
            {total > 0 ? (
              t("showing", { from: (page - 1) * PAGE_SIZE + 1, to: Math.min(page * PAGE_SIZE, total), total })
            ) : t("noResults")}
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2"
              disabled={page === 1 || isLoading}
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-xs font-medium px-3 text-gray-700">
              {t("page", { page, pages: Math.max(1, pages) })}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2"
              disabled={page >= pages || isLoading}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
