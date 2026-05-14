"use client"

import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import {
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from "recharts"
import {
  Users, Package, ArrowLeftRight, AlertTriangle,
  Clock, CheckCircle2, XCircle, AlertCircle,
  TrendingUp, Boxes, Building2,
} from "lucide-react"
import { apiGet } from "@/lib/api"
import type { AdminDashboard } from "@/types"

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

const TYPE_COLORS: Record<string, string> = {
  MANUFACTURER: "#7c3aed",
  CF_AGENT: "#2563eb",
  INSPECTOR: "#059669",
  ADMIN: "#d97706",
}

const TYPE_LABELS: Record<string, string> = {
  MANUFACTURER: "Manufacturers",
  CF_AGENT: "C&F Agents",
  INSPECTOR: "Inspectors",
  ADMIN: "Admins",
}

const STATUS_COLORS: Record<string, string> = {
  APPROVED: "#16a34a",
  PENDING: "#ca8a04",
  REJECTED: "#dc2626",
  SUSPENDED: "#9ca3af",
}

const TXN_COLORS: Record<string, string> = {
  CONFIRMED: "#16a34a",
  INITIATED: "#2563eb",
  REJECTED: "#dc2626",
  CANCELLED: "#9ca3af",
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

// ─── Skeleton ─────────────────────────────────────────────────────────────────

function Skeleton({ className }: { className?: string }) {
  return <div className={`animate-pulse bg-gray-100 rounded-lg ${className ?? ""}`} />
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AdminDashboardPage() {
  const { data, isLoading } = useAdminDashboard()

  // Pie chart data — by node type
  const enrollmentPieData = data
    ? Object.entries(data.enrolled.by_type).map(([name, value]) => ({ name, value }))
    : []

  // Bar chart data — transactions by status
  const txnStatusData = data
    ? Object.entries(data.transactions.by_status).map(([status, count]) => ({
        status,
        count,
        fill: TXN_COLORS[status] ?? "#6b7280",
      }))
    : []

  // Horizontal bar — stock by manufacturer
  const stockData = data?.stock.by_manufacturer ?? []

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Admin Dashboard</h1>
        <p className="text-sm text-gray-500 mt-1">System-wide overview — Punjab Drug Tracking System</p>
      </div>

      {/* ── Stat cards ─────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)
        ) : (
          <>
            <StatCard
              icon={Users}
              label="Total Enrolled"
              value={fmt(data?.enrolled.total)}
              sub={`${data?.enrolled.by_status["PENDING"] ?? 0} pending approval`}
              color="bg-violet-600"
            />
            <StatCard
              icon={Boxes}
              label="Stock In Hand"
              value={fmt(data?.stock.total_qty_in_hand)}
              sub="units across all nodes"
              color="bg-blue-600"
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
                (data?.alerts.low_stock_batches ?? 0) +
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
                icon={Package}
                label="Low stock batches"
                count={data?.alerts.low_stock_batches ?? 0}
                color="border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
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

      {/* ── Row 4: Transactions by status ────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-center justify-between mb-3">
          <SectionTitle>Transactions by Status</SectionTitle>
          <span className="text-xs text-gray-400">{fmt(data?.transactions.total)} total</span>
        </div>
        {isLoading ? (
          <Skeleton className="h-32" />
        ) : txnStatusData.length === 0 ? (
          <p className="text-sm text-gray-400 py-8 text-center">No transactions yet</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {txnStatusData.map(({ status, count, fill }) => (
              <div key={status} className="rounded-lg border border-gray-100 p-3 text-center">
                <div className="h-1.5 w-8 rounded-full mx-auto mb-2" style={{ backgroundColor: fill }} />
                <p className="text-xl font-bold text-gray-900">{fmt(count)}</p>
                <p className="text-xs text-gray-500 capitalize mt-0.5">{status.toLowerCase()}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
