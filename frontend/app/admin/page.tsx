"use client"

import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  ResponsiveContainer,
  PieChart, Pie, Cell,
} from "recharts"
import {
  AlertTriangle, Clock, AlertCircle, Pill, Building2, ChevronRight,
  Search, Shield, FileWarning, FileBadge, Trash2,
  ShieldAlert, Receipt, X, Users, RefreshCw,
  UserPlus,
} from "lucide-react"
import { apiGet } from "@/lib/api"
import { ExpiryStockSection } from "@/components/ExpiryStockSection"
import type {
  AdminDashboard, AdminAlerts, AdminEnrolledStats, AdminOnboardingStat,
  FirmListItem, FirmListResponse,
  RecentTransaction, TxnStatus, TxnType,
  AdminSearchResponse,
  NodeType,
} from "@/types"
import { useTranslations } from "next-intl"

// ─── Data fetching ────────────────────────────────────────────────────────────

function useAdminDashboard() {
  return useQuery<AdminDashboard>({
    queryKey: ["admin", "dashboard"],
    queryFn: () => apiGet("/v1/admin/dashboard"),
    refetchInterval: 60_000,
  })
}

// ─── Constants ────────────────────────────────────────────────────────────────

const TXN_STATUS_STYLE: Record<TxnStatus, string> = {
  CONFIRMED: "bg-green-100 text-green-700",
  INITIATED: "bg-blue-100 text-blue-700",
  REJECTED: "bg-red-100 text-red-700",
  CANCELLED: "bg-gray-100 text-gray-600",
}

const TXN_TYPE_STYLE: Record<TxnType, string> = {
  SALE: "bg-violet-100 text-violet-700",
  TRANSFER: "bg-sky-100 text-sky-700",
  RETURN: "bg-amber-100 text-amber-800",
  ADJUSTMENT: "bg-slate-100 text-slate-700",
}

type Region = "all" | "punjab" | "other"
type NodeTypeFilter = "all" | "MANUFACTURER" | "CF_AGENT" | "WHOLESALER" | "RETAILER"
type StatusFilter = "all" | TxnStatus | "ANOMALIES"
type SinceFilter = "all" | 1 | 7 | 30

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmt(n: number | undefined) {
  if (n === undefined) return "—"
  return n.toLocaleString("en-IN")
}

function Skeleton({ className }: { className?: string }) {
  return <div className={`animate-pulse bg-gray-100 rounded-lg ${className ?? ""}`} />
}

// Returns Date.now() updated every `intervalMs`, for "X ago" labels that tick.
function useNow(intervalMs = 10_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">{children}</h2>
}

// ─── Search bar ───────────────────────────────────────────────────────────────

function SearchBar() {
  const t = useTranslations("adminDashboard")
  const [q, setQ] = useState("")
  const [debounced, setDebounced] = useState("")
  const [open, setOpen] = useState(false)
  const [focused, setFocused] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(id)
  }, [q])

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onClick)
    return () => document.removeEventListener("mousedown", onClick)
  }, [])

  // Global "/" shortcut: focus the search input. Ignore if user is already
  // typing in some other input/textarea/contenteditable, or if a modifier key
  // is held (so we don't hijack browser shortcuts).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/") return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      const tag = t?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || t?.isContentEditable) return
      e.preventDefault()
      inputRef.current?.focus()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const enabled = debounced.length >= 2
  const { data, isLoading } = useQuery<AdminSearchResponse>({
    queryKey: ["admin", "search", debounced],
    queryFn: () => apiGet(`/v1/admin/search?q=${encodeURIComponent(debounced)}`),
    enabled,
  })
  const firms = data?.firms ?? []
  const txns = data?.transactions ?? []
  const hasResults = firms.length + txns.length > 0
  const nodeTypeLabels: Partial<Record<NodeType, string>> = {
    MANUFACTURER: t("manufacturer"),
    CF_AGENT: t("cfAgent"),
    WHOLESALER: t("wholesaler"),
    RETAILER: t("retailer"),
  }
  const txnTypeLabels: Record<TxnType, string> = {
    SALE: t("sale"), TRANSFER: t("transfer"), RETURN: t("return"), ADJUSTMENT: t("adjustment"),
  }
  const txnStatusLabels: Record<TxnStatus, string> = {
    INITIATED: t("initiated"), CONFIRMED: t("confirmed"), REJECTED: t("rejected"), CANCELLED: t("cancelled"),
  }

  return (
    <div ref={ref} className="relative">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true) }}
          onFocus={() => { setOpen(true); setFocused(true) }}
          onBlur={() => setFocused(false)}
          placeholder={t("searchPlaceholder")}
          className="w-full pl-10 pr-14 py-2.5 text-sm bg-white border border-gray-200 rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
        />
        {q ? (
          <button
            type="button"
            onClick={() => { setQ(""); setOpen(false) }}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-gray-100"
            aria-label={t("clearSearch")}
          >
            <X className="h-3.5 w-3.5 text-gray-400" />
          </button>
        ) : !focused && (
          <kbd className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono text-gray-400 bg-gray-100 border border-gray-200 rounded px-1.5 py-0.5 pointer-events-none">
            /
          </kbd>
        )}
      </div>

      {open && enabled && (
        <div className="absolute z-30 mt-2 w-full bg-white rounded-xl shadow-lg border border-gray-200 max-h-[480px] overflow-y-auto">
          {isLoading ? (
            <div className="p-4 text-sm text-gray-400">{t("searching")}</div>
          ) : !hasResults ? (
            <div className="p-4 text-sm text-gray-400">{t("noMatches", { query: debounced })}</div>
          ) : (
            <>
              {firms.length > 0 && (
                <div className="py-2">
                  <p className="px-4 pb-1.5 text-[10px] uppercase tracking-wider text-gray-400 font-semibold">{t("firms")} · {firms.length}</p>
                  {firms.map((f) => (
                    <Link
                      key={f.node_id}
                      href={`/admin/nodes?search=${encodeURIComponent(f.ufid ?? f.trade_name)}`}
                      onClick={() => setOpen(false)}
                      className="flex items-center gap-3 px-4 py-2 hover:bg-gray-50"
                    >
                      <Building2 className="h-4 w-4 text-violet-600 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900 truncate">{f.trade_name}</p>
                        <p className="text-[11px] text-gray-500 truncate">
                          {f.ufid ?? "—"} · {f.license_no} · {f.district}, {f.state}
                        </p>
                      </div>
                      <span className="text-[10px] uppercase tracking-wide text-gray-400 shrink-0">
                        {nodeTypeLabels[f.node_type as NodeType] ?? f.node_type}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
              {txns.length > 0 && (
                <div className="py-2 border-t border-gray-100">
                  <p className="px-4 pb-1.5 text-[10px] uppercase tracking-wider text-gray-400 font-semibold">{t("transactions")} · {txns.length}</p>
                  {txns.map((txn) => (
                    <div key={txn.txn_id} className="flex items-start gap-3 px-4 py-2 hover:bg-gray-50">
                      <Receipt className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${TXN_TYPE_STYLE[txn.txn_type]}`}>{txnTypeLabels[txn.txn_type]}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${TXN_STATUS_STYLE[txn.status]}`}>{txnStatusLabels[txn.status]}</span>
                          <span className="font-mono text-[10px] text-gray-400 truncate">{txn.txn_id}</span>
                        </div>
                        <p className="text-[11px] text-gray-600 truncate mt-0.5">
                          {txn.from_trade_name ?? "—"} → {txn.to_trade_name ?? "—"}
                        </p>
                        <p className="text-[11px] text-gray-400 truncate">
                          {txn.drug_generic_name ?? "—"} · {fmt(txn.qty)} {t("units")} · {t("invoice")} {txn.invoice_no}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Action Center cards ──────────────────────────────────────────────────────

function ActionCenterCard({
  icon: Icon,
  label,
  count,
  href,
  tone,
  sub,
}: {
  icon: React.ElementType
  label: string
  count: number
  href?: string
  tone: "urgent" | "warn" | "neutral"
  sub?: string
}) {
  const empty = count === 0
  const toneStyle = empty
    ? "border-gray-100 bg-gray-50 text-gray-400"
    : tone === "urgent"
      ? "border-red-200 bg-red-50 hover:bg-red-100 text-red-900"
      : tone === "warn"
        ? "border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900"
        : "border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-900"

  const body = (
    <div className={`rounded-xl border p-4 transition-colors h-full ${toneStyle}`}>
      <div className="flex items-center justify-between">
        <Icon className="h-5 w-5" />
        {href && !empty && <ChevronRight className="h-4 w-4 opacity-60" />}
      </div>
      <p className="text-3xl font-bold mt-3 tabular-nums leading-none">{count}</p>
      <p className="text-xs font-semibold mt-2 leading-tight">{label}</p>
      {sub && <p className="text-[11px] mt-0.5 opacity-75 leading-tight">{sub}</p>}
    </div>
  )
  return href && !empty ? <Link href={href}>{body}</Link> : body
}

// ─── Compliance Watch card ────────────────────────────────────────────────────

function ComplianceWatchCard({ alerts }: { alerts: AdminAlerts | undefined }) {
  const t = useTranslations("adminDashboard")
  if (!alerts) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <Skeleton className="h-32" />
      </div>
    )
  }
  const items: {
    icon: React.ElementType
    label: string
    count: number
    tone: "urgent" | "warn"
    href?: string
  }[] = [
    {
      icon: Trash2,
      label: t("expiredStockNotDestroyed"),
      count: alerts.expired_stock_not_destroyed,
      tone: "urgent",
      // No admin batches page yet — no destination to link to.
    },
    {
      icon: FileWarning,
      label: t("firmsRejectedDocuments"),
      count: alerts.firms_with_bad_docs,
      tone: "warn",
      href: "/admin/nodes?docs=bad",
    },
    {
      icon: AlertTriangle,
      label: t("batchesExpiring30Days"),
      count: alerts.expiring_soon_batches,
      tone: "warn",
    },
  ]
  const allClear = items.every((i) => i.count === 0)
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center gap-2 mb-3">
        <ShieldAlert className="h-4 w-4 text-amber-600" />
        <SectionTitle>{t("complianceWatch")}</SectionTitle>
      </div>
      {allClear ? (
        <div className="flex items-center gap-2 text-sm text-emerald-700 py-6">
          <Shield className="h-4 w-4" /> {t("allClear")}
        </div>
      ) : (
        <div className="space-y-1.5">
          {items.map((item) => {
            const empty = item.count === 0
            const interactive = !empty && !!item.href
            const style = empty
              ? "text-gray-400"
              : item.tone === "urgent"
                ? "text-red-800 bg-red-50"
                : "text-amber-800 bg-amber-50"
            const hover = interactive
              ? item.tone === "urgent" ? " hover:bg-red-100" : " hover:bg-amber-100"
              : ""
            const inner = (
              <div className={`flex items-center gap-2 px-2.5 py-2 rounded-md text-xs ${style}${hover}`}>
                <item.icon className="h-3.5 w-3.5 shrink-0" />
                <span className="flex-1">{item.label}</span>
                <span className="font-bold tabular-nums">{item.count}</span>
                {interactive && <ChevronRight className="h-3 w-3 opacity-60" />}
              </div>
            )
            return interactive
              ? <Link key={item.label} href={item.href!}>{inner}</Link>
              : <div key={item.label}>{inner}</div>
          })}
        </div>
      )}
    </div>
  )
}

// ─── Firm Mix donut ───────────────────────────────────────────────────────────

const MFR_COLOR = "#7c3aed"
const CFA_COLOR = "#2563eb"

function FirmMixCard({ enrolled }: { enrolled: AdminEnrolledStats | undefined }) {
  const t = useTranslations("adminDashboard")
  if (!enrolled) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <Skeleton className="h-32" />
      </div>
    )
  }
  const mfr = enrolled.by_type["MANUFACTURER"] ?? 0
  const cfa = enrolled.by_type["CF_AGENT"] ?? 0
  const total = mfr + cfa

  const slices = [
    { name: t("manufacturers"), value: mfr, color: MFR_COLOR },
    { name: t("cfAgents"), value: cfa, color: CFA_COLOR },
  ].filter((s) => s.value > 0)

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center gap-2 mb-3">
        <Users className="h-4 w-4 text-violet-600" />
        <SectionTitle>{t("firmMix")}</SectionTitle>
      </div>

      {total === 0 ? (
        <p className="text-sm text-gray-400 py-6 text-center">{t("noFirmsEnrolled")}</p>
      ) : (
        <div className="flex items-center gap-4">
          <div className="relative shrink-0">
            <ResponsiveContainer width={104} height={104}>
              <PieChart>
                <Pie
                  data={slices}
                  cx="50%"
                  cy="50%"
                  innerRadius={36}
                  outerRadius={50}
                  paddingAngle={slices.length > 1 ? 2 : 0}
                  dataKey="value"
                  stroke="none"
                >
                  {slices.map((s) => (
                    <Cell key={s.name} fill={s.color} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <p className="text-xl font-bold text-gray-900 tabular-nums leading-none">{total}</p>
              <p className="text-[10px] text-gray-500 mt-0.5">{t("firmCount")}</p>
            </div>
          </div>

          <div className="flex-1 space-y-2 min-w-0">
            <FirmMixLegendRow color={MFR_COLOR} label={t("manufacturers")} value={mfr} total={total} />
            <FirmMixLegendRow color={CFA_COLOR} label={t("cfAgents")} value={cfa} total={total} />
          </div>
        </div>
      )}
    </div>
  )
}

function FirmMixLegendRow({ color, label, value, total }: {
  color: string; label: string; value: number; total: number
}) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
        <span className="text-gray-700 truncate">{label}</span>
      </div>
      <div className="text-right shrink-0">
        <span className="font-semibold text-gray-900 tabular-nums">{value}</span>
        <span className="text-gray-400 ml-1.5">{pct}%</span>
      </div>
    </div>
  )
}

// ─── Onboarding Progress ──────────────────────────────────────────────────────

function OnboardingCard({ enrolled }: { enrolled: AdminEnrolledStats | undefined }) {
  const t = useTranslations("adminDashboard")
  if (!enrolled) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <Skeleton className="h-32" />
      </div>
    )
  }
  
  const mfr = enrolled.onboarding["MANUFACTURER"]
  const cfa = enrolled.onboarding["CF_AGENT"]

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center gap-2 mb-3">
        <UserPlus className="h-4 w-4 text-emerald-600" />
        <SectionTitle>{t("onboarding")}</SectionTitle>
      </div>

      <div className="space-y-5 mt-5">
        <OnboardingRow label={t("manufacturers")} stat={mfr} color="bg-violet-600" />
        <OnboardingRow label={t("cfAgents")} stat={cfa} color="bg-blue-600" />
      </div>
    </div>
  )
}

function OnboardingRow({ label, stat, color }: { label: string; stat?: AdminOnboardingStat; color: string }) {
  const t = useTranslations("adminDashboard")
  const approved = stat?.approved ?? 0
  const total = stat?.total ?? 0
  const pct = total > 0 ? Math.round((approved / total) * 100) : 0
  return (
    <div>
      <div className="flex justify-between text-xs mb-1.5">
        <span className="font-medium text-gray-700">{label}</span>
        <span className="text-gray-500">{t("approvedOfTotal", { approved, total })}</span>
      </div>
      <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
        <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

// ─── Recent transactions widget (filterable) ──────────────────────────────────

function RecentTxnRow({ txn }: { txn: RecentTransaction }) {
  const t = useTranslations("adminDashboard")
  const now = useNow(10_000)
  const typeLabels: Record<TxnType, string> = {
    SALE: t("sale"), TRANSFER: t("transfer"), RETURN: t("return"), ADJUSTMENT: t("adjustment"),
  }
  const statusLabels: Record<TxnStatus, string> = {
    INITIATED: t("initiated"), CONFIRMED: t("confirmed"), REJECTED: t("rejected"), CANCELLED: t("cancelled"),
  }
  const diffMs = now - new Date(txn.logged_at).getTime()
  const minutes = Math.floor(diffMs / 60_000)
  const relativeTime = minutes < 1
    ? t("justNow")
    : minutes < 60
      ? t("minutesAgo", { count: minutes })
      : Math.floor(minutes / 60) < 24
        ? t("hoursAgo", { count: Math.floor(minutes / 60) })
        : t("daysAgo", { count: Math.floor(minutes / 1_440) })
  return (
    <div className="flex items-center gap-3 py-2.5 border-b border-gray-50 last:border-b-0 text-xs">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${TXN_TYPE_STYLE[txn.txn_type] ?? "bg-gray-100 text-gray-600"}`}>
            {typeLabels[txn.txn_type]}
          </span>
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${TXN_STATUS_STYLE[txn.status] ?? "bg-gray-100 text-gray-600"}`}>
            {statusLabels[txn.status]}
          </span>
          <span className="font-mono text-[10px] text-gray-400 truncate">{txn.txn_id.slice(0, 8)}</span>
        </div>
        <p className="text-gray-700 mt-1 truncate">
          <span className="font-medium">{txn.from_trade_name ?? "—"}</span>
          <span className="text-gray-400 mx-1.5">→</span>
          <span className="font-medium">{txn.to_trade_name ?? "—"}</span>
        </p>
        <p className="text-gray-500 mt-0.5 truncate">
          {txn.drug_generic_name ?? "—"} · {fmt(txn.qty)} {t("units")}
        </p>
      </div>
      <span className="text-gray-400 shrink-0">{relativeTime}</span>
    </div>
  )
}

function RecentTransactionsWidget({
  initialStatus = "all",
  initialSince = "all",
}: {
  initialStatus?: StatusFilter
  initialSince?: SinceFilter
}) {
  const t = useTranslations("adminDashboard")
  const [status, setStatus] = useState<StatusFilter>(initialStatus)
  const [since, setSince] = useState<SinceFilter>(initialSince)

  const params = new URLSearchParams()
  params.set("limit", "5")
  if (status === "ANOMALIES") {
    // Multi-status query: REJECTED + CANCELLED. Backend accepts repeated `status`.
    params.append("status", "REJECTED")
    params.append("status", "CANCELLED")
  } else if (status !== "all") {
    params.append("status", status)
  }
  if (since !== "all") params.set("since_days", String(since))

  const { data, isLoading } = useQuery<{ items: RecentTransaction[] }>({
    queryKey: ["admin", "recent-txns", status, since],
    queryFn: () => apiGet(`/v1/admin/recent-transactions?${params.toString()}`),
    refetchInterval: 60_000,
  })
  const items = data?.items ?? []
  const statusFilterLabels: Record<StatusFilter, string> = {
    all: t("allStatuses"),
    INITIATED: t("initiated"),
    CONFIRMED: t("confirmed"),
    REJECTED: t("rejected"),
    CANCELLED: t("cancelled"),
    ANOMALIES: t("anomalyFilter"),
  }

  return (
    <div id="recent-txns" className="lg:col-span-2 bg-white rounded-xl border border-gray-200 p-5 scroll-mt-6">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <SectionTitle>{t("recentTransactions")}</SectionTitle>
        <div className="flex items-center gap-2 ml-auto">
          <select
            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white"
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
          >
            {(Object.keys(statusFilterLabels) as StatusFilter[]).map((k) => (
              <option key={k} value={k}>{statusFilterLabels[k]}</option>
            ))}
          </select>
          <select
            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white"
            value={String(since)}
            onChange={(e) => {
              const v = e.target.value
              setSince(v === "all" ? "all" : (Number(v) as 1 | 7 | 30))
            }}
          >
            <option value="all">{t("allTime")}</option>
            <option value="1">{t("last24Hours")}</option>
            <option value="7">{t("last7Days")}</option>
            <option value="30">{t("last30Days")}</option>
          </select>
        </div>
      </div>
      {isLoading ? (
        <Skeleton className="h-52" />
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-400 py-10 text-center">{t("noTransactionsFiltered")}</p>
      ) : (
        <>
          <p className="text-[11px] text-gray-400 mb-1">{t("showingCount", { count: items.length })}</p>
          <div>
            {items.map((t) => <RecentTxnRow key={t.txn_id} txn={t} />)}
          </div>
        </>
      )}
    </div>
  )
}

// ─── Firm list widget (filterable) ────────────────────────────────────────────

function FirmListWidget() {
  const t = useTranslations("adminDashboard")
  const [region, setRegion] = useState<Region>("all")
  const [nodeType, setNodeType] = useState<NodeTypeFilter>("all")

  const params = new URLSearchParams()
  params.set("page", "1")
  params.set("page_size", "20")
  params.set("sort_by", "trade_name")
  params.set("sort_dir", "asc")
  if (region !== "all") params.set("region", region)
  if (nodeType !== "all") params.set("node_type", nodeType)

  const { data, isLoading } = useQuery<FirmListResponse>({
    queryKey: ["admin", "firm-list", region, nodeType],
    queryFn: () => apiGet(`/v1/admin/nodes?${params.toString()}`),
    refetchInterval: 60_000,
  })
  const items = data?.items ?? []
  const total = data?.total ?? 0

  const viewAllHref = (() => {
    const p = new URLSearchParams()
    if (region !== "all") p.set("region", region)
    if (nodeType !== "all") p.set("node_type", nodeType)
    const q = p.toString()
    return q ? `/admin/nodes?${q}` : "/admin/nodes"
  })()

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <SectionTitle>{t("firms")}</SectionTitle>
        <div className="flex items-center gap-2 ml-auto">
          <select
            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white"
            value={region}
            onChange={(e) => setRegion(e.target.value as Region)}
          >
            <option value="all">{t("allIndia")}</option>
            <option value="punjab">{t("punjab")}</option>
            <option value="other">{t("outsidePunjab")}</option>
          </select>
          <select
            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white"
            value={nodeType}
            onChange={(e) => setNodeType(e.target.value as NodeTypeFilter)}
          >
            <option value="all">{t("allTypes")}</option>
            <option value="MANUFACTURER">{t("manufacturer")}</option>
            <option value="CF_AGENT">{t("cfAgent")}</option>
            <option value="WHOLESALER">{t("wholesaler")}</option>
            <option value="RETAILER">{t("retailer")}</option>
          </select>
        </div>
      </div>
      {isLoading ? (
        <Skeleton className="h-52" />
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-400 py-10 text-center">{t("noFirmsFiltered")}</p>
      ) : (
        <>
          <p className="text-[11px] text-gray-400 mb-2">{t("showingOf", { shown: items.length, total })}</p>
          <div className="max-h-[420px] overflow-y-auto -mx-2">
            {items.map((f) => <FirmRow key={f.node_id} firm={f} />)}
          </div>
          {total > items.length && (
            <Link href={viewAllHref} className="block mt-3 text-xs text-violet-700 hover:text-violet-900 font-medium text-center">
              {t("viewAll", { total })} →
            </Link>
          )}
        </>
      )}
    </div>
  )
}

function FirmRow({ firm }: { firm: FirmListItem }) {
  const t = useTranslations("adminDashboard")
  const isCfa = firm.node_type === "CF_AGENT"
  const nodeTypeLabels: Partial<Record<NodeType, string>> = {
    MANUFACTURER: t("manufacturer"), CF_AGENT: t("cfAgent"), WHOLESALER: t("wholesaler"), RETAILER: t("retailer"),
  }
  return (
    <Link
      href={`/admin/nodes?search=${encodeURIComponent(firm.ufid ?? firm.trade_name)}`}
      className="flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-gray-50 transition-colors text-xs"
    >
      <div className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 ${isCfa ? "bg-blue-100 text-blue-700" : "bg-violet-100 text-violet-700"}`}>
        <Building2 className="h-3.5 w-3.5" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-gray-900 font-medium truncate">{firm.trade_name}</p>
        <p className="text-gray-400 text-[11px] truncate">
          {firm.ufid ?? "—"} · {nodeTypeLabels[firm.node_type as NodeType] ?? firm.node_type}
        </p>
      </div>
      <div className="text-right shrink-0">
        <p className="text-gray-700 font-medium truncate max-w-[120px]">{firm.district}</p>
        <p className="text-gray-400 text-[11px] truncate">{firm.state ?? "—"}</p>
      </div>
      <ChevronRight className="h-3.5 w-3.5 text-gray-300 shrink-0" />
    </Link>
  )
}

// ─── Drug-wise leaderboard row ────────────────────────────────────────────────

// Thresholds shown on the drug-wise bar come straight from product_master
// (set per molecule on the Formulation Master). A molecule with both
// thresholds null shows a plain sky bar with no markers.
function DrugRow({
  name,
  qty,
  max,
  low,
  high,
}: {
  name: string
  qty: number
  max: number
  low: number | null
  high: number | null
}) {
  const t = useTranslations("adminDashboard")
  const pct = max > 0 ? (qty / max) * 100 : 0
  const below = low !== null && qty < low
  const above = high !== null && qty > high
  const fill = below ? "bg-red-500" : above ? "bg-orange-500" : "bg-sky-500"
  const lowPct = low !== null && max > 0 ? (low / max) * 100 : null
  const highPct = high !== null && max > 0 ? (high / max) * 100 : null
  return (
    <div className="flex items-center gap-3 py-1.5 text-xs hover:bg-gray-50 -mx-2 px-2 rounded">
      <span className="text-gray-700 font-medium truncate w-36 shrink-0" title={name}>{name}</span>
      <div
        className="relative flex-1 h-1.5 bg-gray-100 rounded-full"
        title={`${name} · ${fmt(qty)} ${t("units")}`}
      >
        <div
          className={`h-full ${fill} rounded-full transition-all`}
          style={{ width: `${pct}%` }}
        />
        {lowPct !== null && lowPct <= 100 && (
          <div
            className="absolute -top-1 h-3.5 w-0.5 bg-red-600 rounded-full"
            style={{ left: `${lowPct}%` }}
            title={`${t("lowThreshold")} · ${fmt(low!)}`}
          />
        )}
        {highPct !== null && highPct <= 100 && (
          <div
            className="absolute -top-1 h-3.5 w-0.5 bg-green-600 rounded-full"
            style={{ left: `${highPct}%` }}
            title={`${t("highThreshold")} · ${fmt(high!)}`}
          />
        )}
      </div>
      <span className="text-gray-900 font-semibold tabular-nums shrink-0 w-16 text-right">
        {fmt(qty)}
      </span>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AdminDashboardPage() {
  const t = useTranslations("adminDashboard")
  const { data, isLoading, dataUpdatedAt, refetch, isFetching } = useAdminDashboard()
  const queryClient = useQueryClient()
  const searchParams = useSearchParams()
  const now = useNow(10_000)

  const stockByMolecule = data?.stock.by_molecule ?? []
  const stockMax = stockByMolecule.reduce((m, d) => Math.max(m, d.qty), 0)
  const freshnessLabel = (() => {
    if (!dataUpdatedAt) return t("loading")
    const seconds = Math.floor(Math.max(0, now - dataUpdatedAt) / 1000)
    if (seconds < 10) return t("justUpdated")
    if (seconds < 60) return t("updatedSecondsAgo", { count: seconds })
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return t("updatedMinutesAgo", { count: minutes })
    return t("updatedHoursAgo", { count: Math.floor(minutes / 60) })
  })()

  // Dashboard-level deep-link state: pre-fill recent-txns widget filters
  // when the user clicks e.g. "Anomalies" on the Action Center.
  const initialRecentStatus = (searchParams.get("recent_status") as StatusFilter | null) ?? "all"
  const sinceParam = searchParams.get("recent_since")
  const initialRecentSince: SinceFilter =
    sinceParam === "1" || sinceParam === "7" || sinceParam === "30"
      ? (Number(sinceParam) as 1 | 7 | 30)
      : "all"

  // Scroll to #recent-txns when navigated to via the Anomalies card.
  useEffect(() => {
    if (typeof window === "undefined") return
    if (window.location.hash === "#recent-txns") {
      // Small delay so layout settles before scrolling.
      const id = window.setTimeout(() => {
        document.getElementById("recent-txns")?.scrollIntoView({ behavior: "smooth", block: "start" })
      }, 150)
      return () => window.clearTimeout(id)
    }
  }, [])

  const handleRefreshAll = () => {
    // Refetch dashboard + every other admin widget on the page in one click.
    queryClient.invalidateQueries({ queryKey: ["admin"] })
    refetch()
  }

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* ── Header ────────────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("title")}</h1>
          <p className="text-sm text-gray-500 mt-1">{t("subtitle")}</p>
        </div>
        <div className="flex items-center gap-3 text-xs text-gray-500">
          <span className="tabular-nums">{freshnessLabel}</span>
          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={isFetching}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-50 transition-colors"
            aria-label={t("refreshDashboard")}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            {t("refresh")}
          </button>
        </div>
      </div>

      {/* ── Search ────────────────────────────────────────────────────────── */}
      <SearchBar />

      {/* ── Empty-state banner (no firms, no data) ──────────────────────── */}
      {!isLoading && data && (data.enrolled?.total ?? 0) === 0 && (
        <div className="rounded-xl border border-violet-200 bg-violet-50 p-5 flex items-start gap-3">
          <Shield className="h-5 w-5 text-violet-700 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-semibold text-violet-900">
              {t("noFirms")}
            </p>
            <p className="text-xs text-violet-800 mt-1 max-w-3xl">
              {t("noFirmsDescription")}
            </p>
            <code className="mt-2 inline-block text-[11px] bg-white border border-violet-200 px-2 py-1 rounded text-violet-900">
              docker compose exec backend uv run python scripts/seed_demo.py --reset --yes
            </code>
          </div>
        </div>
      )}

      {/* ── Drug-wise quantity ───────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-center justify-between mb-3">
          <SectionTitle>{t("drugQuantity")}</SectionTitle>
          <div className="flex items-center gap-3 text-xs text-gray-400">
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-0.5 bg-red-600 rounded-full" /> {t("lowThreshold")}
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-0.5 bg-green-600 rounded-full" /> {t("highThreshold")}
            </span>
            <span className="flex items-center gap-1">
              <Pill className="h-3 w-3" /> {t("moleculeCount", { count: stockByMolecule.length })}
            </span>
          </div>
        </div>
        {isLoading ? (
          <Skeleton className="h-40" />
        ) : stockByMolecule.length === 0 ? (
          <p className="text-sm text-gray-400 py-8 text-center">{t("noStock")}</p>
        ) : (
          <div className="max-h-[280px] overflow-y-auto pr-1">
            {stockByMolecule.map((d) => (
              <DrugRow
                key={d.name}
                name={d.name}
                qty={d.qty}
                max={stockMax}
                low={d.low_threshold}
                high={d.high_threshold}
              />
            ))}
          </div>
        )}
      </div>

      {/* ── Compliance watch ─────────────────────────────────────────────── */}
      {/* Generic LOW/HIGH stock-alert cards removed — superseded by the
          per-firm excess-stock rule for controlled drugs. */}
      <div className="grid grid-cols-1 gap-4">
        <ComplianceWatchCard alerts={data?.alerts} />
      </div>

      <ExpiryStockSection scope="admin" />

      {/* ── Firm Mix + Onboarding ────────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <FirmMixCard enrolled={data?.enrolled} />
        <OnboardingCard enrolled={data?.enrolled} />
      </div>

      {/* ── Action Center ────────────────────────────────────────────────── */}
      <div>
        <div className="mb-3">
          <SectionTitle>{t("actionCenter")}</SectionTitle>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {isLoading ? (
            Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-32" />)
          ) : (
            <>
              <ActionCenterCard
                icon={Clock}
                label={t("pendingFirms")}
                count={data?.alerts.pending_approvals ?? 0}
                href="/admin/nodes?status=PENDING"
                tone="urgent"
                sub={t("firmsWaitingToTrade")}
              />
              <ActionCenterCard
                icon={AlertCircle}
                label={t("pendingDestructions")}
                count={data?.alerts.pending_destructions ?? 0}
                href="/admin/destruction"
                tone="urgent"
                sub={t("awaitingTwoPhaseReview")}
              />
              <ActionCenterCard
                icon={FileBadge}
                label={t("licenceRenewals")}
                count={data?.alerts.pending_license_renewals ?? 0}
                href="/admin/license-renewals"
                tone="urgent"
                sub={t("firmAwaitingReview")}
              />
              <ActionCenterCard
                icon={FileWarning}
                label={t("licencesExpiring")}
                count={data?.alerts.licenses_expiring_30d ?? 0}
                href="/admin/nodes?expiring_days=30"
                tone="warn"
                sub={t("warnBeforeExpiry")}
              />
              <ActionCenterCard
                icon={AlertTriangle}
                label={t("anomalies")}
                count={data?.alerts.anomalies_24h ?? 0}
                href="/admin?recent_status=ANOMALIES&recent_since=1#recent-txns"
                tone="warn"
                sub={t("rejectedCancelledTransactions")}
              />
            </>
          )}
        </div>
      </div>

      {/* ── Recent transactions + Firms ──────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <RecentTransactionsWidget initialStatus={initialRecentStatus} initialSince={initialRecentSince} />
        <FirmListWidget />
      </div>

    </div>
  )
}
