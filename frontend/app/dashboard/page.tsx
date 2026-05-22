"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import axios from "axios"
import { toast } from "sonner"
import { Clock, CheckCircle2, XCircle, LogOut, Shield, RefreshCw, Boxes, ArrowLeftRight, FileBadge, Upload, ExternalLink, Package, TrendingUp, AlertTriangle, Inbox, BarChart3 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { useAuthStore } from "@/store/auth"
import { NotificationBell } from "@/components/NotificationBell"
import { api, apiGet, apiPost } from "@/lib/api"
import type {
  FirmDashboard, FirmProfile, LicenseRenewalListResponse, LicenseRenewalRequest, LicenseRenewalStatus,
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

// ─── License renewal ──────────────────────────────────────────────────────────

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

function LicenseRenewalCard({ profile }: { profile: FirmProfile }) {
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

function RecentTransactionsCard({ ownNodeId }: { ownNodeId: string }) {
  const { data, isLoading } = useQuery<{ items: RecentTransaction[] }>({
    queryKey: ["firm-recent-txns", ownNodeId],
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
        <span className="text-xs text-muted-foreground">last 5</span>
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

// ─── Status helpers ───────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: NodeStatus }) {
  if (status === "APPROVED") {
    return (
      <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1">
        <CheckCircle2 className="h-3 w-3" />
        Approved
      </Badge>
    )
  }
  if (status === "REJECTED") {
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="h-3 w-3" />
        Rejected
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1">
      <Clock className="h-3 w-3" />
      Pending review
    </Badge>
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
            Inspector. This typically takes 1–3 working days. You'll receive an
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

// ─── Dashboard overview (manu + C&F) ─────────────────────────────────────────

function KpiTile({
  label, value, sub, Icon, accent,
}: {
  label: string
  value: string | number
  sub?: string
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

function DashboardOverview() {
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

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiTile
          label="Stock on hand"
          value={data.stock.total_qty_in_hand.toLocaleString("en-IN")}
          sub={`${data.stock.distinct_batches} batch${data.stock.distinct_batches === 1 ? "" : "es"}`}
          Icon={Package}
          accent="bg-slate-100 text-slate-700"
        />
        <KpiTile
          label="Pending ACKs"
          value={data.pending.inbound_acks + data.pending.outbound_acks}
          sub={`${data.pending.inbound_acks} inbound · ${data.pending.outbound_acks} outbound`}
          Icon={Inbox}
          accent={data.pending.inbound_acks > 0 ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-700"}
        />
        <KpiTile
          label="Txns (30d)"
          value={data.transactions.outbound_30d + data.transactions.inbound_30d}
          sub={`${data.transactions.outbound_30d} out · ${data.transactions.inbound_30d} in`}
          Icon={TrendingUp}
          accent="bg-violet-100 text-violet-700"
        />
        <KpiTile
          label="License expiry"
          value={data.license.validity ? new Date(data.license.validity).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—"}
          sub={expirySub}
          Icon={FileBadge}
          accent={expiryAccent}
        />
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

// ─── Field row ────────────────────────────────────────────────────────────────

function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium">{value || "—"}</p>
    </div>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const router = useRouter()
  const { signOut, accessToken, isHydrated } = useAuthStore()

  const {
    data: profile,
    isLoading,
    error,
    refetch,
  } = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
    enabled: isHydrated && !!accessToken,
  })

  // If auth store has no token after hydration, kick to sign-in
  useEffect(() => {
    if (isHydrated && !accessToken) {
      router.replace("/sign-in")
    }
  }, [isHydrated, accessToken, router])

  const handleSignOut = () => {
    signOut()
    router.replace("/sign-in")
  }

  if (!isHydrated || isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (error || !profile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">Failed to load profile.</p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top bar */}
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-slate-900 flex items-center justify-center">
              <Shield className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-semibold text-sm">DCTS</span>
          </div>

          <div className="flex items-center gap-2">
            <StatusBadge status={profile.status} />
            {profile.status === "APPROVED" && <NotificationBell />}
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSignOut}
              className="text-muted-foreground"
            >
              <LogOut className="h-4 w-4 mr-1.5" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      {/* Content */}
      <main className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        {/* Page title */}
        <div>
          <h1 className="text-xl font-bold">{profile.trade_name}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {profile.node_type === "MANUFACTURER" ? "Manufacturer" : "C&F Agent"} ·{" "}
            {profile.ufid ?? <span className="italic">UFID pending approval</span>}
          </p>
        </div>

        {/* Status banner */}
        <StatusBanner status={profile.status} rejectionReason={profile.rejection_reason} />

        {/* Dashboard overview — only when approved */}
        {profile.status === "APPROVED" && <DashboardOverview />}

        {/* Inventory + summary entry points — only when approved */}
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
                      {profile.node_type === "MANUFACTURER"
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

        {/* License renewal — only when approved */}
        {profile.status === "APPROVED" && (
          <LicenseRenewalCard profile={profile} />
        )}

        {/* Recent transactions — only when approved */}
        {profile.status === "APPROVED" && (
          <RecentTransactionsCard ownNodeId={profile.node_id} />
        )}

        {/* Firm details */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Firm information</CardTitle>
            <CardDescription>Details submitted during registration</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
              <Field label="UFID" value={profile.ufid ?? "Pending approval"} />
              <Field label="Trade name" value={profile.trade_name} />
              <Field label="Legal name" value={profile.legal_name} />
              <Field label="Drug license no." value={profile.license_no} />
              <Field label="Issuing authority" value={profile.license_authority} />
              <Field label="License expiry" value={profile.license_validity ? new Date(profile.license_validity).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—"} />
              {profile.cin && <Field label="CIN" value={profile.cin} />}
              <Field label="GSTIN" value={profile.gstin} />
              <Field
                label="Registered on"
                value={new Date(profile.created_at).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              />
            </div>

            <Separator />

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
              <Field label="Address" value={profile.address} />
              <Field label="District" value={profile.district} />
              <Field label="Pincode" value={profile.pincode} />
              {profile.police_station && (
                <Field label="Police station" value={profile.police_station} />
              )}
            </div>

            <Separator />

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
              <Field label="Contact person" value={profile.contact_name} />
              <Field label="Mobile" value={profile.contact_phone} />
              <Field label="Email" value={profile.contact_email} />
            </div>
          </CardContent>
        </Card>

        {/* Documents */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Documents</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              {profile.drug_license_doc ? (
                <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
              )}
              <span className="text-sm">Drug License</span>
            </div>
            <div className="flex items-center gap-2">
              {profile.gst_cert_doc ? (
                <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
              )}
              <span className="text-sm">GST Certificate</span>
            </div>
            <div className="flex items-center gap-2">
              {profile.cin_doc_s3_key ? (
                <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
              )}
              <span className="text-sm">CIN Certificate</span>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
