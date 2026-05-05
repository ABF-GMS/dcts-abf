"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  Shield, LogOut, Plus, CheckCircle2, XCircle, Clock,
  RefreshCw, ChevronRight, AlertCircle,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuthStore } from "@/store/auth"
import { api, apiGet } from "@/lib/api"
import type { FirmListItem, FirmListResponse, NodeStatus } from "@/types"

// ─── Status helpers ───────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: NodeStatus }) {
  if (status === "APPROVED") return (
    <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1 shrink-0">
      <CheckCircle2 className="h-3 w-3" /> Approved
    </Badge>
  )
  if (status === "REJECTED") return (
    <Badge variant="destructive" className="gap-1 shrink-0">
      <XCircle className="h-3 w-3" /> Rejected
    </Badge>
  )
  return (
    <Badge variant="secondary" className="gap-1 shrink-0">
      <Clock className="h-3 w-3" /> Pending
    </Badge>
  )
}

// ─── Reject modal ─────────────────────────────────────────────────────────────

function RejectModal({
  nodeId,
  tradeName,
  onClose,
}: {
  nodeId: string
  tradeName: string
  onClose: () => void
}) {
  const [reason, setReason] = useState("")
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: async () => {
      await api.patch(`/v1/inspector/firms/${nodeId}/reject`, { reason })
    },
    onSuccess: () => {
      toast.success("Registration rejected")
      queryClient.invalidateQueries({ queryKey: ["inspector-firms"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-destructive" />
            Reject — {tradeName}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="reason">Reason for rejection *</Label>
            <textarea
              id="reason"
              className="w-full min-h-[100px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder="Explain why the registration is being rejected..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!reason.trim() || mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
              Confirm rejection
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Firm row ─────────────────────────────────────────────────────────────────

function FirmRow({ firm }: { firm: FirmListItem }) {
  const queryClient = useQueryClient()
  const [showReject, setShowReject] = useState(false)

  const approveMutation = useMutation({
    mutationFn: async () => {
      await api.patch(`/v1/inspector/firms/${firm.node_id}/approve`, {})
    },
    onSuccess: () => {
      toast.success(`${firm.trade_name} approved`)
      queryClient.invalidateQueries({ queryKey: ["inspector-firms"] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const isPending = firm.status === "PENDING"

  return (
    <>
      {showReject && (
        <RejectModal
          nodeId={firm.node_id}
          tradeName={firm.trade_name}
          onClose={() => setShowReject(false)}
        />
      )}
      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-medium text-sm truncate">{firm.trade_name}</p>
              <StatusBadge status={firm.status} />
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {firm.node_type === "MANUFACTURER" ? "Manufacturer" : "C&F Agent"} ·{" "}
              {firm.license_no} · {firm.district}
            </p>
            {firm.ufid && (
              <p className="text-xs text-muted-foreground font-mono mt-0.5">UFID: {firm.ufid}</p>
            )}
            {firm.rejection_reason && (
              <p className="text-xs text-destructive mt-1 line-clamp-1">
                Reason: {firm.rejection_reason}
              </p>
            )}
          </div>
          <div className="text-xs text-muted-foreground shrink-0 text-right">
            <p>{firm.contact_name}</p>
            <p>{firm.contact_email}</p>
            <p className="mt-1">{new Date(firm.created_at).toLocaleDateString("en-IN")}</p>
          </div>
        </div>

        {isPending && (
          <div className="flex gap-2">
            <Button
              size="sm"
              className="bg-green-700 hover:bg-green-800 text-white"
              disabled={approveMutation.isPending}
              onClick={() => approveMutation.mutate()}
            >
              {approveMutation.isPending
                ? <RefreshCw className="mr-1.5 h-3 w-3 animate-spin" />
                : <CheckCircle2 className="mr-1.5 h-3 w-3" />}
              Approve
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setShowReject(true)}
            >
              <XCircle className="mr-1.5 h-3 w-3" />
              Reject
            </Button>
          </div>
        )}
      </div>
    </>
  )
}

// ─── Tab type ─────────────────────────────────────────────────────────────────

type Tab = "ALL" | NodeStatus

const TABS: { label: string; value: Tab }[] = [
  { label: "All", value: "ALL" },
  { label: "Pending", value: "PENDING" },
  { label: "Approved", value: "APPROVED" },
  { label: "Rejected", value: "REJECTED" },
]

// ─── Main page ────────────────────────────────────────────────────────────────

export default function InspectorPage() {
  const router = useRouter()
  const { signOut } = useAuthStore()
  const [tab, setTab] = useState<Tab>("PENDING")

  const { data, isLoading, refetch } = useQuery<FirmListResponse>({
    queryKey: ["inspector-firms", tab],
    queryFn: () =>
      apiGet(`/v1/inspector/firms${tab !== "ALL" ? `?status=${tab}` : ""}`),
  })

  const handleSignOut = () => {
    signOut()
    router.replace("/sign-in")
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top bar */}
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-slate-900 flex items-center justify-center">
              <Shield className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-semibold text-sm">DCTS</span>
            <Separator orientation="vertical" className="h-4" />
            <span className="text-sm text-muted-foreground">Inspector Dashboard</span>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/inspector/register">
              <Button size="sm">
                <Plus className="h-4 w-4 mr-1.5" />
                Register firm
              </Button>
            </Link>
            <Button variant="ghost" size="sm" onClick={handleSignOut} className="text-muted-foreground">
              <LogOut className="h-4 w-4 mr-1.5" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-xl font-bold">Firm registrations</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Review and act on firm registration applications
          </p>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b">
          {TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setTab(t.value)}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                tab === t.value
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
              {t.value === "PENDING" && data && tab !== "PENDING" && (
                <span className="ml-1.5 text-xs bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">
                  {/* shown on other tabs to draw attention */}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* List */}
        <Card>
          {isLoading ? (
            <div className="flex items-center justify-center py-16">
              <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : !data?.items.length ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
              <CheckCircle2 className="h-8 w-8 opacity-30" />
              <p className="text-sm">No {tab === "ALL" ? "" : tab.toLowerCase()} firms</p>
            </div>
          ) : (
            <div className="divide-y">
              {data.items.map((firm) => (
                <FirmRow key={firm.node_id} firm={firm} />
              ))}
            </div>
          )}
        </Card>

        {data && data.total > data.page_size && (
          <p className="text-center text-sm text-muted-foreground">
            Showing {data.items.length} of {data.total} firms
          </p>
        )}
      </main>
    </div>
  )
}
