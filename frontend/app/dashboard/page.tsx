"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import axios from "axios"
import { toast } from "sonner"
import { Clock, CheckCircle2, XCircle, RefreshCw, Boxes, ArrowLeftRight, FileBadge, Upload, ExternalLink, Package, TrendingUp, TrendingDown, AlertTriangle, AlertOctagon, Inbox, BarChart3, Trash2, RotateCcw, CalendarClock } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuthStore } from "@/store/auth"
import { api, apiGet, apiPost } from "@/lib/api"
import type {
  FirmDashboard, FirmProfile, LicenseRenewalListResponse, LicenseRenewalStatus,
  NodeStatus, RecentTransaction, TxnStatus, TxnType,
} from "@/types"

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

const RENEWAL_STATUS_STYLE: Record<LicenseRenewalStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  APPROVED: "bg-green-100 text-green-700",
  REJECTED: "bg-red-100 text-red-700",
  CANCELLED: "bg-gray-100 text-gray-600",
}

function daysUntil(iso: string): number {
  const t = new Date(iso).getTime()
  const ms = t - Date.now()
  return Math.ceil(ms / 86_400_000)
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
  })
}

async function uploadRenewalDoc(file: File): Promise<string> {
  const res = await apiPost<{ upload_url: string; s3_key: string }>(
    "/v1/firms/documents/upload-url",
    { doc_type: "license_renewal", filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, { headers: { "Content-Type": file.type } })
  return res.s3_key
}

function RenewLicenseModal({
  profile,
  onClose,
}: {
  profile: FirmProfile
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [licenseNo, setLicenseNo] = useState(profile.license_no)
  const [authority, setAuthority] = useState(profile.license_authority)
  const [validity, setValidity] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  const submit = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Upload the renewed drug-license document.")
      if (!validity) throw new Error("Pick the new expiry date.")
      setUploading(true)
      let key: string
      try {
        key = await uploadRenewalDoc(file)
      } finally {
        setUploading(false)
      }
      return apiPost("/v1/firms/me/license-renewals", {
        new_license_no: licenseNo,
        new_license_authority: authority,
        new_license_validity: validity,
        new_doc_s3_key: key,
      })
    },
    onSuccess: () => {
      toast.success("Renewal submitted — admin will review shortly")
      queryClient.invalidateQueries({ queryKey: ["my-renewals"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div>
          <p className="font-semibold">Renew drug license</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Submit the renewed license details. An admin will verify and apply the
            update to your firm profile.
          </p>
        </div>

        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs font-medium">New license number *</Label>
            <Input value={licenseNo} onChange={(e) => setLicenseNo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium">Issuing authority *</Label>
            <Input value={authority} onChange={(e) => setAuthority(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium">New expiry date *</Label>
            <Input type="date" value={validity} onChange={(e) => setValidity(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium">Renewed license document *</Label>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:bg-background file:text-xs file:font-medium hover:file:bg-accent"
            />
            {file && (
              <p className="text-[11px] text-muted-foreground">{file.name}</p>
            )}
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <Button variant="outline" onClick={onClose} disabled={submit.isPending}>
            Cancel
          </Button>
          <Button
            onClick={() => submit.mutate()}
            disabled={submit.isPending || !file || !validity}
          >
            {(submit.isPending || uploading) && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {uploading ? "Uploading…" : "Submit for review"}
          </Button>
        </div>
      </div>
    </div>
  )
}

function RenewalDocLink({ s3Key, label }: { s3Key: string | null; label: string }) {
  const [loading, setLoading] = useState(false)
  if (!s3Key) return null
  const open = async () => {
    setLoading(true)
    try {
      const data = await apiGet<{ url: string }>(
        `/v1/firms/documents/view?key=${encodeURIComponent(s3Key)}`,
      )
      window.open(data.url, "_blank", "noopener,noreferrer")
    } catch {
      toast.error("Could not load document")
    } finally {
      setLoading(false)
    }
  }
  return (
    <button
      type="button"
      onClick={open}
      disabled={loading}
      className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline disabled:opacity-50"
    >
      {loading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <ExternalLink className="h-3 w-3" />}
      {label}
    </button>
  )
}

export function LicenseRenewalCard({ profile }: { profile: FirmProfile }) {
  const queryClient = useQueryClient()
  const [showModal, setShowModal] = useState(false)

  const { data, isLoading } = useQuery<LicenseRenewalListResponse>({
    queryKey: ["my-renewals"],
    queryFn: () => apiGet("/v1/firms/me/license-renewals"),
  })

  const renewals = data?.items ?? []
  const pending = renewals.find((r) => r.status === "PENDING")
  const recent = renewals.slice(0, 3)
  const daysLeft = profile.license_validity ? daysUntil(profile.license_validity) : null

  const cancelMut = useMutation({
    mutationFn: (id: string) => api.patch(`/v1/firms/me/license-renewals/${id}/cancel`, {}),
    onSuccess: () => {
      toast.success("Renewal cancelled")
      queryClient.invalidateQueries({ queryKey: ["my-renewals"] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <Card>
      {showModal && <RenewLicenseModal profile={profile} onClose={() => setShowModal(false)} />}
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <FileBadge className="h-4 w-4 text-slate-600" />
          <CardTitle className="text-base">Drug license</CardTitle>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={!!pending}
          onClick={() => setShowModal(true)}
        >
          <Upload className="h-3.5 w-3.5 mr-1.5" />
          {pending ? "Renewal pending" : "Renew license"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
          <div className="space-y-0.5">
            <p className="text-xs text-muted-foreground">Current expiry</p>
            <p className="text-sm font-medium">
              {profile.license_validity ? fmtDate(profile.license_validity) : "—"}
            </p>
            {daysLeft !== null && (
              <p className={`text-[11px] ${daysLeft < 30 ? "text-red-700" : daysLeft < 90 ? "text-amber-700" : "text-muted-foreground"}`}>
                {daysLeft >= 0 ? `${daysLeft} days remaining` : `Expired ${-daysLeft} days ago`}
              </p>
            )}
          </div>
          <div className="space-y-0.5">
            <p className="text-xs text-muted-foreground">License number</p>
            <p className="text-sm font-medium">{profile.license_no}</p>
          </div>
          <div className="space-y-0.5">
            <p className="text-xs text-muted-foreground">Authority</p>
            <p className="text-sm font-medium">{profile.license_authority}</p>
          </div>
        </div>

        {pending && (
          <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <p className="text-amber-900 font-medium">
                Renewal under review — new expiry {fmtDate(pending.new_license_validity)}
              </p>
              <button
                type="button"
                onClick={() => cancelMut.mutate(pending.renewal_id)}
                disabled={cancelMut.isPending}
                className="text-[11px] text-red-700 hover:underline disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
            <p className="text-amber-700 mt-1">
              Submitted {fmtDate(pending.submitted_at)} ·{" "}
              <RenewalDocLink s3Key={pending.new_doc_s3_key} label="View submitted doc" />
            </p>
          </div>
        )}

        {!isLoading && recent.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
              Recent renewals
            </p>
            <div className="space-y-1">
              {recent.map((r) => (
                <div key={r.renewal_id} className="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-50 last:border-b-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${RENEWAL_STATUS_STYLE[r.status]}`}>
                      {r.status}
                    </span>
                    <span className="text-slate-700 truncate">
                      → {fmtDate(r.new_license_validity)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-muted-foreground">{fmtDate(r.submitted_at)}</span>
                    {r.review_notes && (
                      <span className="text-muted-foreground italic truncate max-w-[160px]" title={r.review_notes}>
                        “{r.review_notes}”
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function RecentTransactionsCard() {
  const { data, isLoading } = useQuery<{ items: RecentTransaction[] }>({
    queryKey: ["firm-recent-txns"],
    queryFn: () => apiGet("/v1/firms/me/recent-transactions?limit=5"),
  })
  const items = data?.items ?? []

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="h-4 w-4 text-slate-600" />
          <CardTitle className="text-base">Recent transactions</CardTitle>
        </div>
        <Link href="/dashboard/transactions" className="text-xs text-violet-700 hover:underline">
          View all
        </Link>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground py-4 text-center">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">No transactions yet</p>
        ) : (
          <div className="space-y-2.5">
            {items.map((t) => (
                <div key={t.txn_id} className="flex items-center gap-3 py-2 border-b border-slate-50 last:border-b-0 text-xs">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${TXN_TYPE_STYLE[t.txn_type] ?? "bg-gray-100 text-gray-600"}`}>
                        {t.txn_type}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${TXN_STATUS_STYLE[t.status] ?? "bg-gray-100 text-gray-600"}`}>
                        {t.status}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground truncate">{t.txn_id.slice(0, 8)}</span>
                    </div>
                    <p className="text-slate-700 mt-1 truncate">
                      <span className="font-medium">{t.from_trade_name ?? "—"}</span>
                      <span className="text-muted-foreground mx-1.5">→</span>
                      <span className="font-medium">{t.to_trade_name ?? "—"}</span>
                    </p>
                    <p className="text-muted-foreground mt-0.5 truncate">
                      {t.drug_generic_name ?? "—"} · {t.qty.toLocaleString("en-IN")} units
                    </p>
                  </div>
                  <span className="text-muted-foreground shrink-0">{timeAgo(t.logged_at)}</span>
                </div>
              ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function StatusBanner({ status, rejectionReason }: { status: NodeStatus; rejectionReason?: string | null }) {
  if (status === "PENDING") {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 flex gap-4">
        <Clock className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-medium text-amber-900">Registration under review</p>
          <p className="text-sm text-amber-700 mt-1">
            Your application has been received and is being reviewed by a Drug
            Inspector. This typically takes 1–3 working days. You&apos;ll receive an
            email once a decision is made.
          </p>
        </div>
      </div>
    )
  }
  if (status === "APPROVED") {
    return (
      <div className="rounded-xl border border-green-200 bg-green-50 p-5 flex gap-4">
        <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-medium text-green-900">Registration approved</p>
          <p className="text-sm text-green-700 mt-1">
            Your firm is fully registered on DCTS. You can now record and track
            drug transactions.
          </p>
        </div>
      </div>
    )
  }
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-5 flex gap-4">
      <XCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
      <div>
        <p className="font-medium text-red-900">Registration rejected</p>
        {rejectionReason && (
          <p className="text-sm text-red-700 mt-1">
            <span className="font-medium">Reason: </span>{rejectionReason}
          </p>
        )}
        {!rejectionReason && (
          <p className="text-sm text-red-700 mt-1">
            Your application was not approved. Please update your details and reapply.
          </p>
        )}
        <div className="mt-3">
          <Link href="/dashboard/reapply">
            <Button size="sm" variant="destructive">Update &amp; reapply</Button>
          </Link>
        </div>
      </div>
    </div>
  )
}

function KpiTile({
  label, value, sub, Icon, accent,
}: {
  label: string
  value: string | number
  sub?: React.ReactNode
  Icon: typeof Package
  accent: string
}) {
  return (
    <Card>
      <CardContent className="p-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground truncate">{label}</p>
          <p className="text-2xl font-bold mt-0.5 leading-none">{value}</p>
          {sub && <p className="text-[11px] text-muted-foreground mt-1.5 truncate">{sub}</p>}
        </div>
        <div className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${accent}`}>
          <Icon className="w-4 h-4" />
        </div>
      </CardContent>
    </Card>
  )
}

function pctDelta(curr: number, prev: number): string {
  if (curr === 0 && prev === 0) return "—"
  if (prev === 0) return "new"
  const pct = Math.round(((curr - prev) / prev) * 100)
  return (pct >= 0 ? "+" : "") + pct + "% vs prior 7d"
}

function deltaTone(curr: number, prev: number): string {
  if (curr === 0 && prev === 0) return "text-muted-foreground"
  if (prev === 0) return "text-violet-700"
  return curr >= prev ? "text-green-700" : "text-red-700"
}

function ActionTile({
  label, value, sub, Icon, accent, href, tone,
}: {
  label: string
  value: string | number
  sub?: React.ReactNode
  Icon: typeof Package
  accent: string
  href?: string
  tone?: "red" | "amber" | "neutral"
}) {
  const border = tone === "red" ? "border-red-200" : tone === "amber" ? "border-amber-200" : ""
  const body = (
    <Card className={border}>
      <CardContent className="p-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground truncate">{label}</p>
          <p className="text-xl font-bold mt-0.5 leading-none">{value}</p>
          {sub && <p className="text-[11px] text-muted-foreground mt-1.5">{sub}</p>}
        </div>
        <div className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${accent}`}>
          <Icon className="w-4 h-4" />
        </div>
      </CardContent>
    </Card>
  )
  return href ? <Link href={href} className="block">{body}</Link> : body
}

function DashboardOverview({ profile }: { profile: FirmProfile }) {
  const { data, isLoading } = useQuery<FirmDashboard>({
    queryKey: ["firm-dashboard"],
    queryFn: () => apiGet<FirmDashboard>("/v1/firms/me/dashboard"),
  })

  if (isLoading || !data) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-10">
          <RefreshCw className="h-4 w-4 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    )
  }

  const expiryAccent = (() => {
    const d = data.license.days_to_expiry
    if (d === null) return "bg-slate-100 text-slate-600"
    if (d < 0) return "bg-red-100 text-red-700"
    if (d <= 30) return "bg-red-100 text-red-700"
    if (d <= 90) return "bg-amber-100 text-amber-700"
    return "bg-green-100 text-green-700"
  })()
  const expirySub = data.license.days_to_expiry === null
    ? "—"
    : data.license.days_to_expiry < 0
      ? `Expired ${-data.license.days_to_expiry}d ago`
      : `${data.license.days_to_expiry}d remaining`

  const isMfr = profile.node_type === "MANUFACTURER"

  const licenseExpiryValue = data.license.validity
    ? new Date(data.license.validity).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
    : "—"

  // ── Hero KPI tiles (role-aware) ──
  const heroTiles = isMfr
    ? [
        {
          label: "Pending outbound ACKs",
          value: data.pending.outbound_acks,
          sub: "INITIATED dispatches awaiting receiver",
          Icon: Inbox,
          accent: data.pending.outbound_acks > 0
            ? "bg-red-100 text-red-700"
            : "bg-slate-100 text-slate-700",
        },
        {
          label: "Dispatched (7d)",
          value: data.transactions.outbound_qty_7d.toLocaleString("en-IN"),
          sub: (
            <span className={deltaTone(data.transactions.outbound_qty_7d, data.transactions.outbound_qty_prev_7d)}>
              {pctDelta(data.transactions.outbound_qty_7d, data.transactions.outbound_qty_prev_7d)}
            </span>
          ),
          Icon: data.transactions.outbound_qty_7d >= data.transactions.outbound_qty_prev_7d ? TrendingUp : TrendingDown,
          accent: "bg-violet-100 text-violet-700",
        },
        {
          label: "Expiring stock (≤90d)",
          value: data.stock.expiring_90d_batches,
          sub: `${data.stock.expiring_90d_qty.toLocaleString("en-IN")} units`,
          Icon: CalendarClock,
          accent: data.stock.expiring_90d_batches > 0
            ? "bg-amber-100 text-amber-700"
            : "bg-slate-100 text-slate-700",
        },
        {
          label: "License expiry",
          value: licenseExpiryValue,
          sub: expirySub,
          Icon: FileBadge,
          accent: expiryAccent,
        },
      ]
    : [
        {
          label: "Pending inbound ACKs",
          value: data.pending.inbound_acks,
          sub: "INITIATED inbounds awaiting your accept",
          Icon: Inbox,
          accent: data.pending.inbound_acks > 0
            ? "bg-red-100 text-red-700"
            : "bg-slate-100 text-slate-700",
        },
        {
          label: "Stock on hand",
          value: data.stock.total_qty_in_hand.toLocaleString("en-IN"),
          sub: `${data.stock.distinct_batches} batch${data.stock.distinct_batches === 1 ? "" : "es"}`,
          Icon: Package,
          accent: "bg-slate-100 text-slate-700",
        },
        {
          label: "Expiring stock (≤90d)",
          value: data.stock.expiring_90d_batches,
          sub: `${data.stock.expiring_90d_qty.toLocaleString("en-IN")} units`,
          Icon: CalendarClock,
          accent: data.stock.expiring_90d_batches > 0
            ? "bg-amber-100 text-amber-700"
            : "bg-slate-100 text-slate-700",
        },
        {
          label: "License expiry",
          value: licenseExpiryValue,
          sub: expirySub,
          Icon: FileBadge,
          accent: expiryAccent,
        },
      ]

  // ── Action strip ──
  const lowFirst = data.alerts.low_stock_drugs[0]
  const highFirst = data.alerts.high_stock_drugs[0]
  const destructionsActionable = data.destruction.doc_pending + data.destruction.doc_rejected

  const actionTiles: React.ReactNode[] = isMfr
    ? [
        <ActionTile
          key="rejected"
          label="Rejected by receivers (30d)"
          value={data.pending.rejected_outbound_30d}
          sub={<span>Open Transactions →</span>}
          Icon={XCircle}
          accent={data.pending.rejected_outbound_30d > 0 ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600"}
          href="/dashboard/transactions?status=REJECTED&direction=outbound"
          tone={data.pending.rejected_outbound_30d > 0 ? "red" : "neutral"}
        />,
        <ActionTile
          key="destruction"
          label="Destructions needing action"
          value={destructionsActionable}
          sub={
            <span>
              {data.destruction.doc_pending} awaiting review · {data.destruction.doc_rejected} rejected
            </span>
          }
          Icon={Trash2}
          accent={destructionsActionable > 0 ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600"}
          href="/dashboard/compliance"
          tone={destructionsActionable > 0 ? "amber" : "neutral"}
        />,
        <ActionTile
          key="lowstock"
          label="Stock-out alerts"
          value={data.alerts.low_stock_drugs.length}
          sub={
            lowFirst ? (
              <span className="truncate block">
                {lowFirst.generic_name}: {lowFirst.qty.toLocaleString("en-IN")} / {lowFirst.low_stock_threshold.toLocaleString("en-IN")} threshold
              </span>
            ) : "No low-stock drugs"
          }
          Icon={AlertOctagon}
          accent={data.alerts.low_stock_drugs.length > 0 ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600"}
          tone={data.alerts.low_stock_drugs.length > 0 ? "red" : "neutral"}
        />,
      ]
    : [
        <ActionTile
          key="inbound"
          label="Inbound (7d)"
          value={data.transactions.inbound_qty_7d.toLocaleString("en-IN") + " units"}
          sub={
            <span className={deltaTone(data.transactions.inbound_qty_7d, data.transactions.inbound_qty_prev_7d)}>
              {pctDelta(data.transactions.inbound_qty_7d, data.transactions.inbound_qty_prev_7d)}
            </span>
          }
          Icon={data.transactions.inbound_qty_7d >= data.transactions.inbound_qty_prev_7d ? TrendingUp : TrendingDown}
          accent="bg-violet-100 text-violet-700"
        />,
        <ActionTile
          key="returns"
          label="Returns initiated"
          value={data.pending.returns_initiated_outbound}
          sub="RETURN txns still INITIATED to MFR"
          Icon={RotateCcw}
          accent={data.pending.returns_initiated_outbound > 0 ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600"}
          href="/dashboard/transactions?txn_type=RETURN"
          tone={data.pending.returns_initiated_outbound > 0 ? "amber" : "neutral"}
        />,
        <ActionTile
          key="highstock"
          label="High-stock alerts"
          value={data.alerts.high_stock_drugs.length}
          sub={
            highFirst ? (
              <span className="truncate block">
                {highFirst.generic_name}: {highFirst.qty.toLocaleString("en-IN")} / {highFirst.high_stock_threshold.toLocaleString("en-IN")} threshold
              </span>
            ) : "No high-stock drugs"
          }
          Icon={AlertTriangle}
          accent={data.alerts.high_stock_drugs.length > 0 ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600"}
          tone={data.alerts.high_stock_drugs.length > 0 ? "amber" : "neutral"}
        />,
      ]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {heroTiles.map((t) => (
          <KpiTile
            key={t.label}
            label={t.label}
            value={t.value}
            sub={t.sub}
            Icon={t.Icon}
            accent={t.accent}
          />
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {actionTiles}
      </div>

      {(data.stock.expiring_soon_batches > 0 || data.stock.expired_in_hand_batches > 0) && (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-3 flex items-start gap-3">
            <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
            <div className="text-xs text-amber-900 leading-relaxed">
              {data.stock.expired_in_hand_batches > 0 && (
                <span className="font-medium">
                  {data.stock.expired_in_hand_batches} expired batch{data.stock.expired_in_hand_batches === 1 ? "" : "es"} still in hand.{" "}
                </span>
              )}
              {data.stock.expiring_soon_batches > 0 && (
                <span>
                  {data.stock.expiring_soon_batches} batch{data.stock.expiring_soon_batches === 1 ? "" : "es"} expiring within 30 days.
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Stock by drug</CardTitle>
          <CardDescription>Current quantity on hand, grouped by molecule</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data.stock.by_drug.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-muted-foreground">No stock on hand.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-slate-50">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Drug</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Code</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">Sch.</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.stock.by_drug.map((d) => (
                    <tr key={d.drug_code} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-medium">{d.generic_name}</td>
                      <td className="px-4 py-2 text-xs text-muted-foreground">{d.drug_code}</td>
                      <td className="px-4 py-2"><Badge variant="outline" className="text-[10px]">{d.schedule_class}</Badge></td>
                      <td className="px-4 py-2 text-right font-mono">{d.qty.toLocaleString("en-IN")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default function DashboardPage() {
  const { profile } = useAuthStore()

  // Layout has already gated on profile presence + non-admin; this is defensive
  if (!profile) return null

  const isMfr = profile.node_type === "MANUFACTURER"

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold">{profile.trade_name}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {isMfr ? "Manufacturer" : "C&F Agent"} ·{" "}
          {profile.ufid ?? <span className="italic">UFID pending approval</span>}
        </p>
      </div>

      <StatusBanner status={profile.status} rejectionReason={profile.rejection_reason} />

      {profile.status === "APPROVED" && <DashboardOverview profile={profile} />}

      {profile.status === "APPROVED" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Card>
            <CardContent className="p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-900 flex items-center justify-center shrink-0">
                  <Boxes className="w-4 h-4 text-white" />
                </div>
                <div>
                  <p className="font-medium text-sm">Inventory</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {isMfr
                      ? "Register batches, dispatch, and track stock."
                      : "Receive shipments, return stock, track holdings."}
                  </p>
                </div>
              </div>
              <Link href="/dashboard/inventory">
                <Button size="sm">Open</Button>
              </Link>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-violet-600 flex items-center justify-center shrink-0">
                  <BarChart3 className="w-4 h-4 text-white" />
                </div>
                <div>
                  <p className="font-medium text-sm">Stock summary</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    In-transit, accepted, returns and destructions — with drug + date filters.
                  </p>
                </div>
              </div>
              <Link href="/dashboard/summary">
                <Button size="sm" variant="outline">View</Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      )}

      {profile.status === "APPROVED" && <LicenseRenewalCard profile={profile} />}

      {profile.status === "APPROVED" && <RecentTransactionsCard />}
    </div>
  )
}
