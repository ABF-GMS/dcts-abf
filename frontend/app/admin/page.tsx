"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import {
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from "recharts"
import {
  Users, ArrowLeftRight, AlertTriangle,
  Clock, AlertCircle, Pill, Building2, ChevronRight,
} from "lucide-react"
import { apiGet } from "@/lib/api"
import type {
  AdminDashboard, FirmListItem, FirmListResponse,
  RecentTransaction, TxnStatus, TxnType,
} from "@/types"

// ─── Data fetching ────────────────────────────────────────────────────────────

function useAdminDashboard() {
  return useQuery<AdminDashboard>({
    queryKey: ["admin", "dashboard"],
    queryFn: () => apiGet("/v1/admin/dashboard"),
    refetchInterval: 60_000,
  })
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmt(n: number | undefined) {
  if (n === undefined) return "—"
  return n.toLocaleString("en-IN")
}

// Only firm roles shown in dashboard widgets — inspector/admin are excluded.
const FIRM_ROLES = ["MANUFACTURER", "CF_AGENT"] as const

const TYPE_COLORS: Record<string, string> = {
  MANUFACTURER: "#7c3aed",
  CF_AGENT: "#2563eb",
}

const TYPE_LABELS: Record<string, string> = {
  MANUFACTURER: "Manufacturers",
  CF_AGENT: "C&F Agents",
}

const STATUS_COLORS: Record<string, string> = {
  APPROVED: "#16a34a",
  PENDING: "#ca8a04",
  REJECTED: "#dc2626",
  SUSPENDED: "#9ca3af",
}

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
type NodeTypeFilter = "all" | "MANUFACTURER" | "CF_AGENT"
type StatusFilter = "all" | TxnStatus
type SinceFilter = "all" | 7 | 30

const NODE_TYPE_LABEL: Record<"MANUFACTURER" | "CF_AGENT", string> = {
  MANUFACTURER: "Manufacturer",
  CF_AGENT: "C&F Agent",
}

// ─── Sub-components ────────────────────────────────────────────────────────────

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  color,
}: {
  icon: React.ElementType
  label: string
  value: string | number
  sub?: string
  color: string
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 flex gap-4 items-start">
      <div className={`h-10 w-10 rounded-lg flex items-center justify-center shrink-0 ${color}`}>
        <Icon className="h-5 w-5 text-white" />
      </div>
      <div>
        <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">{label}</p>
        <p className="text-2xl font-bold text-gray-900 mt-0.5">{value}</p>
        {sub && <p className="text-xs text-gray-400 mt-0.5">{sub}</p>}
      </div>
    </div>
  )
}

function AlertChip({
  icon: Icon,
  label,
  count,
  color,
  href,
}: {
  icon: React.ElementType
  label: string
  count: number
  color: string
  href?: string
}) {
  const inner = (
    <div className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm font-medium transition-colors ${
      count > 0 ? color : "border-gray-100 bg-gray-50 text-gray-400"
    }`}>
      <Icon className="h-4 w-4 shrink-0" />
      <span>{label}</span>
      <span className="ml-auto font-bold">{count}</span>
    </div>
  )
  if (href && count > 0) return <Link href={href}>{inner}</Link>
  return inner
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3">{children}</h2>
}

// ─── Custom tooltip for recharts ──────────────────────────────────────────────

function PieTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null
  const { name, value } = payload[0]
  return (
    <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 shadow text-xs">
      <p className="font-semibold text-gray-800">{TYPE_LABELS[name] ?? name}</p>
      <p className="text-gray-500">{value} firms</p>
    </div>
  )
}

function BarTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 shadow text-xs">
      <p className="font-semibold text-gray-800 truncate max-w-[160px]">{label}</p>
      <p className="text-gray-500">{fmt(payload[0].value)} units in hand</p>
    </div>
  )
}

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diffMs / 60_000)
  if (m < 1) return "just now"
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return `${d}d ago`
}

function RecentTxnRow({ txn }: { txn: RecentTransaction }) {
  const from = txn.from_trade_name ?? "—"
  const to = txn.to_trade_name ?? "—"
  return (
    <div className="flex items-center gap-3 py-2.5 border-b border-gray-50 last:border-b-0 text-xs">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${TXN_TYPE_STYLE[txn.txn_type] ?? "bg-gray-100 text-gray-600"}`}>
            {txn.txn_type}
          </span>
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${TXN_STATUS_STYLE[txn.status] ?? "bg-gray-100 text-gray-600"}`}>
            {txn.status}
          </span>
          <span className="font-mono text-[10px] text-gray-400 truncate">{txn.txn_id.slice(0, 8)}</span>
        </div>
        <p className="text-gray-700 mt-1 truncate">
          <span className="font-medium">{from}</span>
          <span className="text-gray-400 mx-1.5">→</span>
          <span className="font-medium">{to}</span>
        </p>
        <p className="text-gray-500 mt-0.5 truncate">
          {txn.drug_generic_name ?? "—"} · {fmt(txn.qty)} units
        </p>
      </div>
      <span className="text-gray-400 shrink-0">{timeAgo(txn.logged_at)}</span>
    </div>
  )
}

// ─── Recent transactions widget (filterable) ──────────────────────────────────

function RecentTransactionsWidget() {
  const [status, setStatus] = useState<StatusFilter>("all")
  const [since, setSince] = useState<SinceFilter>("all")

  const params = new URLSearchParams()
  params.set("limit", "5")
  if (status !== "all") params.set("status", status)
  if (since !== "all") params.set("since_days", String(since))

  const { data, isLoading } = useQuery<{ items: RecentTransaction[] }>({
    queryKey: ["admin", "recent-txns", status, since],
    queryFn: () => apiGet(`/v1/admin/recent-transactions?${params.toString()}`),
    refetchInterval: 60_000,
  })
  const items = data?.items ?? []

  return (
    <div className="lg:col-span-2 bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <SectionTitle>Recent transactions</SectionTitle>
        <div className="flex items-center gap-2 ml-auto">
          <select
            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white"
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
          >
            <option value="all">All statuses</option>
            <option value="INITIATED">Initiated</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="REJECTED">Rejected</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
          <select
            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white"
            value={String(since)}
            onChange={(e) => {
              const v = e.target.value
              setSince(v === "all" ? "all" : (Number(v) as 7 | 30))
            }}
          >
            <option value="all">All time</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
          </select>
        </div>
      </div>
      {isLoading ? (
        <Skeleton className="h-52" />
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-400 py-10 text-center">No transactions match these filters</p>
      ) : (
        <>
          <p className="text-[11px] text-gray-400 mb-1">Showing {items.length}</p>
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
        <div className="flex items-center gap-2">
          <SectionTitle>Firms</SectionTitle>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <select
            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white"
            value={region}
            onChange={(e) => setRegion(e.target.value as Region)}
          >
            <option value="all">All India</option>
            <option value="punjab">Punjab</option>
            <option value="other">Out of Punjab</option>
          </select>
          <select
            className="text-xs border border-gray-200 rounded-md px-2 py-1 bg-white"
            value={nodeType}
            onChange={(e) => setNodeType(e.target.value as NodeTypeFilter)}
          >
            <option value="all">All types</option>
            <option value="MANUFACTURER">Manufacturer</option>
            <option value="CF_AGENT">C&F Agent</option>
          </select>
        </div>
      </div>
      {isLoading ? (
        <Skeleton className="h-52" />
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-400 py-10 text-center">No firms match these filters</p>
      ) : (
        <>
          <p className="text-[11px] text-gray-400 mb-2">
            Showing {items.length} of {total}
          </p>
          <div className="max-h-[420px] overflow-y-auto -mx-2">
            {items.map((f) => <FirmRow key={f.node_id} firm={f} />)}
          </div>
          {total > items.length && (
            <Link href={viewAllHref} className="block mt-3 text-xs text-violet-700 hover:text-violet-900 font-medium text-center">
              View all {total} →
            </Link>
          )}
        </>
      )}
    </div>
  )
}

function FirmRow({ firm }: { firm: FirmListItem }) {
  const isCfa = firm.node_type === "CF_AGENT"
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
          {firm.ufid ?? "—"} · {NODE_TYPE_LABEL[firm.node_type as "MANUFACTURER" | "CF_AGENT"] ?? firm.node_type}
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

// ─── Skeleton ─────────────────────────────────────────────────────────────────

function Skeleton({ className }: { className?: string }) {
  return <div className={`animate-pulse bg-gray-100 rounded-lg ${className ?? ""}`} />
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AdminDashboardPage() {
  const { data, isLoading } = useAdminDashboard()

  // Pie chart data — only firm roles (manufacturer + C&F)
  const enrollmentPieData = data
    ? FIRM_ROLES
        .map((name) => ({ name, value: data.enrolled.by_type[name] ?? 0 }))
        .filter((d) => d.value > 0)
    : []

  // Horizontal bar — stock by manufacturer
  const stockData = data?.stock.by_manufacturer ?? []

  // Drug-wise stock (by molecule) — top 10
  const stockByMolecule = (data?.stock.by_molecule ?? []).slice(0, 10)

  // Recompute "Total Enrolled" widget to exclude inspector/admin
  const totalFirmsEnrolled = data
    ? FIRM_ROLES.reduce((sum, role) => sum + (data.enrolled.by_type[role] ?? 0), 0)
    : undefined

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Admin Dashboard</h1>
        <p className="text-sm text-gray-500 mt-1">System-wide overview — Punjab Drug Tracking System</p>
      </div>

      {/* ── Stat cards ─────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {isLoading ? (
          Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-24" />)
        ) : (
          <>
            <StatCard
              icon={Users}
              label="Firms Enrolled"
              value={fmt(totalFirmsEnrolled)}
              sub={`${data?.enrolled.by_status["PENDING"] ?? 0} pending approval`}
              color="bg-violet-600"
            />
            <StatCard
              icon={ArrowLeftRight}
              label="Transactions"
              value={fmt(data?.transactions.total)}
              sub={`${data?.transactions.last_30_days ?? 0} in last 30 days`}
              color="bg-emerald-600"
            />
            <StatCard
              icon={AlertTriangle}
              label="Active Alerts"
              value={fmt(
                (data?.alerts.pending_approvals ?? 0) +
                (data?.alerts.expiring_soon_batches ?? 0) +
                (data?.alerts.pending_destructions ?? 0)
              )}
              sub="requires attention"
              color="bg-amber-500"
            />
          </>
        )}
      </div>

      {/* ── Row 2: Enrollment charts ──────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Enrollment by type — pie */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <SectionTitle>People Enrolled by Type</SectionTitle>
          {isLoading ? (
            <Skeleton className="h-52" />
          ) : enrollmentPieData.length === 0 ? (
            <p className="text-sm text-gray-400 py-10 text-center">No firms registered yet</p>
          ) : (
            <div className="flex items-center gap-6">
              <ResponsiveContainer width={180} height={180}>
                <PieChart>
                  <Pie
                    data={enrollmentPieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={80}
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {enrollmentPieData.map((entry) => (
                      <Cell key={entry.name} fill={TYPE_COLORS[entry.name] ?? "#6b7280"} />
                    ))}
                  </Pie>
                  <Tooltip content={<PieTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="space-y-2 flex-1">
                {enrollmentPieData.map(({ name, value }) => (
                  <div key={name} className="flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2">
                      <div
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: TYPE_COLORS[name] ?? "#6b7280" }}
                      />
                      <span className="text-gray-600">{TYPE_LABELS[name] ?? name}</span>
                    </div>
                    <span className="font-semibold text-gray-900">{value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Enrollment by status — mini bars */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <SectionTitle>Firm Status Breakdown</SectionTitle>
          {isLoading ? (
            <Skeleton className="h-52" />
          ) : !data ? null : (
            <div className="space-y-3 pt-2">
              {Object.entries(data.enrolled.by_status).map(([status, count]) => {
                const total = Object.values(data.enrolled.by_status).reduce((a, b) => a + b, 0) || 1
                const pct = Math.round((count / total) * 100)
                return (
                  <div key={status}>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="text-gray-600 capitalize">{status.toLowerCase()}</span>
                      <span className="font-medium text-gray-900">{count} <span className="text-gray-400 font-normal">({pct}%)</span></span>
                    </div>
                    <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: STATUS_COLORS[status] ?? "#6b7280",
                        }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* ── Row 3: Stock + Alerts ─────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Stock by manufacturer */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-gray-200 p-5">
          <SectionTitle>Stock In Hand — Top Manufacturers</SectionTitle>
          {isLoading ? (
            <Skeleton className="h-52" />
          ) : stockData.length === 0 ? (
            <p className="text-sm text-gray-400 py-10 text-center">No stock recorded yet</p>
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={stockData} layout="vertical" margin={{ left: 0, right: 16, top: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f0f0f0" />
                <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => v.toLocaleString("en-IN")} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={120}
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v: string) => v.length > 16 ? v.slice(0, 15) + "…" : v}
                />
                <Tooltip content={<BarTooltip />} />
                <Bar dataKey="qty" fill="#7c3aed" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Alerts */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <SectionTitle>Alerts</SectionTitle>
          {isLoading ? (
            <Skeleton className="h-52" />
          ) : (
            <div className="space-y-2">
              <AlertChip
                icon={Clock}
                label="Pending approvals"
                count={data?.alerts.pending_approvals ?? 0}
                color="border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                href="/admin/nodes?status=PENDING"
              />
              <AlertChip
                icon={AlertTriangle}
                label="Expiring in 90 days"
                count={data?.alerts.expiring_soon_batches ?? 0}
                color="border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100"
              />
              <AlertChip
                icon={AlertCircle}
                label="Pending destructions"
                count={data?.alerts.pending_destructions ?? 0}
                color="border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100"
              />
            </div>
          )}
        </div>
      </div>

      {/* ── Row 4: Drug-wise stock ────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-center justify-between mb-3">
          <SectionTitle>Drug-wise quantity</SectionTitle>
          <span className="text-xs text-gray-400 flex items-center gap-1">
            <Pill className="h-3 w-3" /> by molecule
          </span>
        </div>
        {isLoading ? (
          <Skeleton className="h-52" />
        ) : stockByMolecule.length === 0 ? (
          <p className="text-sm text-gray-400 py-10 text-center">No stock recorded yet</p>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={stockByMolecule} layout="vertical" margin={{ left: 0, right: 16, top: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f0f0f0" />
              <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => v.toLocaleString("en-IN")} />
              <YAxis
                type="category"
                dataKey="name"
                width={130}
                tick={{ fontSize: 11 }}
                tickFormatter={(v: string) => v.length > 18 ? v.slice(0, 17) + "…" : v}
              />
              <Tooltip content={<BarTooltip />} />
              <Bar dataKey="qty" fill="#0ea5e9" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* ── Row 5: Recent transactions + Firm list ───────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <RecentTransactionsWidget />
        <FirmListWidget />
      </div>
    </div>
  )
}
