"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeft,
  Package,
  PlusCircle,
  RefreshCw,
  Truck,
  Inbox,
  Undo2,
  Layers,
  CheckCircle2,
  XCircle,
  Clock,
  Ban,
  AlertTriangle,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useAuthStore } from "@/store/auth"
import { apiGet } from "@/lib/api"
import {
  inventoryApi,
  ACK_REASON_LABELS,
  RETURN_REASON_LABELS,
  TXN_STATUS_LABELS,
} from "@/lib/inventory"
import { uploadTxnDoc } from "@/lib/manufacturer"
import type {
  AckReasonCode,
  BatchSummary,
  FirmProfile,
  InventoryTransaction,
  ReturnReasonCode,
  StockLedgerRow,
  TxnStatus,
} from "@/types"

// ─── Helpers ────────────────────────────────────────────────────────────────

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

function StatusPill({ status }: { status: TxnStatus }) {
  if (status === "CONFIRMED") {
    return (
      <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1">
        <CheckCircle2 className="h-3 w-3" />
        {TXN_STATUS_LABELS[status]}
      </Badge>
    )
  }
  if (status === "REJECTED") {
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="h-3 w-3" />
        {TXN_STATUS_LABELS[status]}
      </Badge>
    )
  }
  if (status === "CANCELLED") {
    return (
      <Badge variant="secondary" className="gap-1">
        <Ban className="h-3 w-3" />
        {TXN_STATUS_LABELS[status]}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="gap-1 border-amber-300 text-amber-800 bg-amber-50">
      <Clock className="h-3 w-3" />
      {TXN_STATUS_LABELS[status]}
    </Badge>
  )
}

function getApiErrorMessage(err: unknown): string {
  const e = err as { message?: string; field?: string }
  return e?.message ?? "Something went wrong"
}

// ─── Page ──────────────────────────────────────────────────────────────────

type ManufacturerTab = "stock" | "batches" | "outward" | "returns_received"
type CfTab = "stock" | "inbound" | "outbound" | "returns"

export default function InventoryPage() {
  const router = useRouter()
  const { accessToken, isHydrated } = useAuthStore()

  const { data: profile, isLoading: profileLoading } = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
    enabled: isHydrated && !!accessToken,
  })

  useEffect(() => {
    if (isHydrated && !accessToken) router.replace("/sign-in")
  }, [isHydrated, accessToken, router])

  const [tab, setTab] = useState<string>("stock")

  if (!isHydrated || profileLoading || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (profile.status !== "APPROVED") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <Card className="max-w-md">
          <CardContent className="p-6 space-y-3">
            <div className="flex items-center gap-2 text-amber-700">
              <AlertTriangle className="h-5 w-5" />
              <span className="font-medium">Inventory unavailable</span>
            </div>
            <p className="text-sm text-muted-foreground">
              Your firm registration is currently <b>{profile.status}</b>. Inventory
              actions become available once your firm is approved by a Drug
              Inspector.
            </p>
            <Link href="/dashboard">
              <Button variant="outline" size="sm" className="gap-1">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to dashboard
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    )
  }

  const isManufacturer = profile.node_type === "MANUFACTURER"
  const isCf = profile.node_type === "CF_AGENT"

  const tabs: { key: string; label: string; icon: React.ReactNode }[] =
    isManufacturer
      ? [
          { key: "stock", label: "Stock", icon: <Layers className="h-3.5 w-3.5" /> },
          { key: "batches", label: "Batches", icon: <Package className="h-3.5 w-3.5" /> },
          { key: "outward", label: "Outward", icon: <Truck className="h-3.5 w-3.5" /> },
          { key: "returns_received", label: "Returns received", icon: <Inbox className="h-3.5 w-3.5" /> },
        ]
      : isCf
        ? [
            { key: "stock", label: "Stock", icon: <Layers className="h-3.5 w-3.5" /> },
            { key: "inbound", label: "Inbound", icon: <Inbox className="h-3.5 w-3.5" /> },
            { key: "outbound", label: "My dispatches", icon: <Truck className="h-3.5 w-3.5" /> },
            { key: "returns", label: "Returns", icon: <Undo2 className="h-3.5 w-3.5" /> },
          ]
        : []

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center gap-4">
          <Link href="/dashboard">
            <Button variant="ghost" size="sm" className="gap-1">
              <ArrowLeft className="h-3.5 w-3.5" /> Dashboard
            </Button>
          </Link>
          <div className="flex-1">
            <p className="text-sm font-semibold leading-tight">Inventory</p>
            <p className="text-xs text-muted-foreground leading-tight">
              {profile.trade_name} · {profile.ufid}
            </p>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-5">
        {/* Tabs */}
        <div className="flex gap-2 overflow-x-auto pb-2">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm border transition-colors ${
                tab === t.key
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {tab === "stock" && <StockSection />}

        {isManufacturer && tab === "batches" && <BatchesSection />}
        {isManufacturer && tab === "outward" && <OutwardSection />}
        {isManufacturer && tab === "returns_received" && (
          <ReturnsReceivedSection />
        )}

        {isCf && tab === "inbound" && <InboundSection />}
        {isCf && tab === "outbound" && <OutboundSection />}
        {isCf && tab === "returns" && <ReturnsSection />}
      </main>
    </div>
  )
}

// ─── Stock section (both roles) ────────────────────────────────────────────

function StockSection() {
  const { data, isLoading, refetch } = useQuery<StockLedgerRow[]>({
    queryKey: ["inventory", "stock"],
    queryFn: () => inventoryApi.getStock(),
  })

  if (isLoading) return <Loading />
  const rows = data ?? []
  if (rows.length === 0) {
    return (
      <Card>
        <CardContent className="p-10 text-center">
          <Layers className="h-10 w-10 mx-auto text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground mt-3">
            No stock on hand yet.
          </p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-base">Current stock</CardTitle>
        <Button variant="ghost" size="sm" onClick={() => refetch()}>
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </CardHeader>
      <CardContent className="p-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="text-left font-medium px-4 py-2">Drug</th>
              <th className="text-left font-medium px-4 py-2">Batch</th>
              <th className="text-left font-medium px-4 py-2">Expiry</th>
              <th className="text-right font-medium px-4 py-2">In hand</th>
              <th className="text-right font-medium px-4 py-2">In transit ↑</th>
              <th className="text-right font-medium px-4 py-2">In transit ↓</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.ledger_id} className="border-t">
                <td className="px-4 py-2">
                  <div className="font-medium">{r.drug_generic_name}</div>
                  <div className="text-xs text-muted-foreground">
                    {r.drug_code} · Schedule {r.drug_schedule}
                  </div>
                </td>
                <td className="px-4 py-2 font-mono text-xs">{r.batch_no}</td>
                <td className="px-4 py-2 text-xs">
                  {fmtDate(r.expiry_date)}
                  {r.is_expired && (
                    <Badge variant="destructive" className="ml-1.5 text-[10px] px-1">
                      Expired
                    </Badge>
                  )}
                </td>
                <td className="px-4 py-2 text-right font-medium">{r.qty_in_hand}</td>
                <td className="px-4 py-2 text-right text-muted-foreground">
                  {r.qty_in_transit_in || "—"}
                </td>
                <td className="px-4 py-2 text-right text-muted-foreground">
                  {r.qty_in_transit_out || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  )
}

// ─── Batches section (manufacturer) ────────────────────────────────────────

function BatchesSection() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery<BatchSummary[]>({
    queryKey: ["inventory", "batches"],
    queryFn: () => inventoryApi.listBatches(),
  })

  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({
    drug_code: "",
    batch_no: "",
    brand_name: "",
    mfg_date: "",
    expiry_date: "",
    qty_produced: "",
  })

  const products = useQuery({
    queryKey: ["inventory", "products"],
    queryFn: () => inventoryApi.listProducts(),
    enabled: showForm,
  })

  const create = useMutation({
    mutationFn: () =>
      inventoryApi.registerBatch({
        drug_code: form.drug_code,
        batch_no: form.batch_no.trim(),
        brand_name: form.brand_name.trim() || null,
        mfg_date: form.mfg_date,
        expiry_date: form.expiry_date,
        qty_produced: Number(form.qty_produced),
      }),
    onSuccess: () => {
      toast.success("Batch registered")
      setShowForm(false)
      setForm({
        drug_code: "",
        batch_no: "",
        brand_name: "",
        mfg_date: "",
        expiry_date: "",
        qty_produced: "",
      })
      qc.invalidateQueries({ queryKey: ["inventory", "batches"] })
      qc.invalidateQueries({ queryKey: ["inventory", "stock"] })
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  })

  const formValid =
    form.drug_code &&
    form.batch_no.trim() &&
    form.mfg_date &&
    form.expiry_date &&
    Number(form.qty_produced) > 0

  if (isLoading) return <Loading />
  const rows = data ?? []

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-muted-foreground">
          Batches you have produced
        </h2>
        <Button
          size="sm"
          onClick={() => setShowForm((s) => !s)}
          className="gap-1"
        >
          <PlusCircle className="h-3.5 w-3.5" />
          {showForm ? "Cancel" : "Register batch"}
        </Button>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New batch</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <Label>Drug</Label>
              <Select
                value={form.drug_code}
                onValueChange={(v) => setForm({ ...form, drug_code: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a notified molecule" />
                </SelectTrigger>
                <SelectContent>
                  {(products.data ?? []).map((p) => (
                    <SelectItem key={p.drug_code} value={p.drug_code}>
                      {p.generic_name} · {p.strength} ({p.formulation}) ·{" "}
                      Sched. {p.schedule_class}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Batch number</Label>
              <Input
                value={form.batch_no}
                onChange={(e) => setForm({ ...form, batch_no: e.target.value })}
                placeholder="Internal batch ref, e.g. BT-2026-001"
              />
            </div>
            <div>
              <Label>Brand name (optional)</Label>
              <Input
                value={form.brand_name}
                onChange={(e) => setForm({ ...form, brand_name: e.target.value })}
              />
            </div>
            <div>
              <Label>Manufacture date</Label>
              <Input
                type="date"
                value={form.mfg_date}
                onChange={(e) => setForm({ ...form, mfg_date: e.target.value })}
              />
            </div>
            <div>
              <Label>Expiry date</Label>
              <Input
                type="date"
                value={form.expiry_date}
                onChange={(e) => setForm({ ...form, expiry_date: e.target.value })}
              />
            </div>
            <div>
              <Label>Quantity produced (units)</Label>
              <Input
                type="number"
                min={1}
                value={form.qty_produced}
                onChange={(e) =>
                  setForm({ ...form, qty_produced: e.target.value })
                }
                placeholder="Number of individual tablets / vials"
              />
            </div>
            <div className="md:col-span-2 flex justify-end">
              <Button
                onClick={() => create.mutate()}
                disabled={!formValid || create.isPending}
              >
                {create.isPending ? "Registering…" : "Register batch"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {rows.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center">
            <Package className="h-10 w-10 mx-auto text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground mt-3">
              No batches yet. Register your first production run to start.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="text-left font-medium px-4 py-2">Drug</th>
                  <th className="text-left font-medium px-4 py-2">Batch</th>
                  <th className="text-left font-medium px-4 py-2">Mfg / Exp</th>
                  <th className="text-right font-medium px-4 py-2">Produced</th>
                  <th className="text-right font-medium px-4 py-2">Released</th>
                  <th className="text-right font-medium px-4 py-2">In hand</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.batch_id} className="border-t">
                    <td className="px-4 py-2">
                      <div className="font-medium">{b.drug_generic_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {b.drug_code}
                        {b.brand_name ? ` · ${b.brand_name}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{b.batch_no}</td>
                    <td className="px-4 py-2 text-xs">
                      {fmtDate(b.mfg_date)} → {fmtDate(b.expiry_date)}
                      {b.is_expired && (
                        <Badge
                          variant="destructive"
                          className="ml-1.5 text-[10px] px-1"
                        >
                          Expired
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">{b.qty_produced}</td>
                    <td className="px-4 py-2 text-right text-muted-foreground">
                      {b.qty_released}
                    </td>
                    <td className="px-4 py-2 text-right font-medium">
                      {b.qty_in_hand}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ─── Outward (manufacturer) ───────────────────────────────────────────────

function OutwardSection() {
  return (
    <DispatchSection
      direction="outbound"
      title="Outward dispatches"
      description="Goods you have shipped to C&F agents"
      formMode="dispatch"
    />
  )
}

function OutboundSection() {
  return (
    <DispatchSection
      direction="outbound"
      title="My dispatches (read-only)"
      description="Returns you've initiated to manufacturers"
      formMode="readonly"
    />
  )
}

// ─── Inbound (C&F: incoming from manufacturer) ────────────────────────────

function InboundSection() {
  return (
    <DispatchSection
      direction="inbound"
      title="Inbound shipments"
      description="Stock manufacturers have dispatched to you"
      formMode="ack"
    />
  )
}

// ─── Returns received (manufacturer: incoming from C&F) ───────────────────

function ReturnsReceivedSection() {
  return (
    <DispatchSection
      direction="inbound"
      title="Returns received"
      description="Stock C&F agents have returned to you"
      formMode="ack"
      onlyType="RETURN"
    />
  )
}

// ─── Returns (C&F: outgoing returns to manufacturer) ──────────────────────

function ReturnsSection() {
  return (
    <DispatchSection
      direction="outbound"
      title="Returns to manufacturer"
      description="Stock you have returned to manufacturers"
      formMode="return"
    />
  )
}

// ─── Generic dispatch / list section ──────────────────────────────────────

interface DispatchSectionProps {
  direction: "inbound" | "outbound"
  title: string
  description: string
  formMode: "dispatch" | "return" | "ack" | "readonly"
  onlyType?: "SALE" | "RETURN"
}

function DispatchSection({
  direction,
  title,
  description,
  formMode,
  onlyType,
}: DispatchSectionProps) {
  const qc = useQueryClient()
  const { data: profile } = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
  })

  const { data: txns, isLoading, refetch } = useQuery<InventoryTransaction[]>({
    queryKey: ["inventory", "transactions", direction, onlyType ?? "ALL"],
    queryFn: () =>
      inventoryApi.listTransactions({
        direction,
        txn_type: onlyType,
      }),
  })

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-medium">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => refetch()}>
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </div>

      {formMode === "dispatch" && <NewDispatchForm refetch={refetch} />}
      {formMode === "return" && <NewReturnForm refetch={refetch} />}

      {isLoading ? (
        <Loading />
      ) : (txns ?? []).length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center">
            <Truck className="h-10 w-10 mx-auto text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground mt-3">
              Nothing to show.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0 divide-y">
            {(txns ?? []).map((t) => (
              <TxnRow
                key={t.txn_id}
                txn={t}
                callerNodeId={profile?.node_id ?? ""}
                onUpdated={() => {
                  qc.invalidateQueries({ queryKey: ["inventory"] })
                }}
              />
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ─── Transaction row + ack actions ────────────────────────────────────────

function TxnRow({
  txn,
  callerNodeId,
  onUpdated,
}: {
  txn: InventoryTransaction
  callerNodeId: string
  onUpdated: () => void
}) {
  const isReceiver = txn.to_node_id === callerNodeId
  const isSender = txn.from_node_id === callerNodeId
  const isInitiated = txn.status === "INITIATED"

  const accept = useMutation({
    mutationFn: () => inventoryApi.accept(txn.txn_id),
    onSuccess: () => {
      toast.success("Accepted — stock credited")
      onUpdated()
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  })

  const [reasonOpen, setReasonOpen] = useState<null | "reject" | "cancel">(null)
  const [reasonCode, setReasonCode] = useState<AckReasonCode>("OTHER")
  const [reasonNote, setReasonNote] = useState("")

  const reject = useMutation({
    mutationFn: () =>
      inventoryApi.reject(txn.txn_id, {
        reason_code: reasonCode,
        note: reasonNote || null,
      }),
    onSuccess: () => {
      toast.success("Rejected — stock reverted to sender")
      setReasonOpen(null)
      setReasonNote("")
      onUpdated()
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  })

  const cancel = useMutation({
    mutationFn: () =>
      inventoryApi.cancel(txn.txn_id, {
        reason_code: reasonCode,
        note: reasonNote || null,
      }),
    onSuccess: () => {
      toast.success("Cancelled — stock returned to your ledger")
      setReasonOpen(null)
      setReasonNote("")
      onUpdated()
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  })

  return (
    <div className="px-4 py-3">
      <div className="flex items-start gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium">
              {txn.txn_type === "RETURN" ? "Return" : "Dispatch"} · {txn.qty}{" "}
              units
            </span>
            <StatusPill status={txn.status} />
            {txn.drug_generic_name && (
              <span className="text-xs text-muted-foreground">
                · {txn.drug_generic_name}
              </span>
            )}
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            <span className="font-mono">{txn.batch_no ?? "—"}</span> · From{" "}
            <b>{txn.from_trade_name ?? txn.from_ufid ?? txn.from_node_id}</b>{" "}
            → To <b>{txn.to_trade_name ?? txn.to_ufid ?? txn.to_node_id}</b>
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">
            Invoice {txn.invoice_no} · {fmtDate(txn.invoice_date)} · Logged{" "}
            {fmtDate(txn.logged_at)}
          </div>
          {txn.latest_acknowledgement?.reason_code && (
            <div className="text-xs text-muted-foreground mt-1">
              <b>Reason:</b>{" "}
              {ACK_REASON_LABELS[txn.latest_acknowledgement.reason_code]}
              {txn.latest_acknowledgement.reason_note
                ? ` — ${txn.latest_acknowledgement.reason_note}`
                : ""}
            </div>
          )}
        </div>

        {isInitiated && (
          <div className="flex items-center gap-2 shrink-0">
            {isReceiver && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => accept.mutate()}
                  disabled={accept.isPending}
                  className="gap-1"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReasonOpen("reject")}
                  className="gap-1"
                >
                  <XCircle className="h-3.5 w-3.5 text-red-600" />
                  Reject
                </Button>
              </>
            )}
            {isSender && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setReasonOpen("cancel")}
                className="gap-1 text-muted-foreground"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancel
              </Button>
            )}
          </div>
        )}
      </div>

      {reasonOpen && (
        <div className="mt-3 rounded-md border bg-slate-50 p-3 space-y-2">
          <Label className="text-xs">Reason</Label>
          <Select
            value={reasonCode}
            onValueChange={(v) => setReasonCode(v as AckReasonCode)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(ACK_REASON_LABELS) as AckReasonCode[]).map((c) => (
                <SelectItem key={c} value={c}>
                  {ACK_REASON_LABELS[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Textarea
            placeholder="Add a note (optional)"
            value={reasonNote}
            onChange={(e) => setReasonNote(e.target.value)}
            className="min-h-[60px]"
          />
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setReasonOpen(null)}
            >
              Close
            </Button>
            <Button
              size="sm"
              variant={reasonOpen === "reject" ? "destructive" : "secondary"}
              onClick={() =>
                reasonOpen === "reject" ? reject.mutate() : cancel.mutate()
              }
              disabled={reject.isPending || cancel.isPending}
            >
              {reasonOpen === "reject" ? "Confirm reject" : "Confirm cancel"}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── New dispatch form (manufacturer) ────────────────────────────────────

function NewDispatchForm({ refetch }: { refetch: () => void }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    to_ufid: "",
    batch_id: "",
    qty: "",
    invoice_no: "",
    invoice_date: new Date().toISOString().slice(0, 10),
    challan_ref: "",
    reason_note: "",
  })
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null)
  const [ewayFile, setEwayFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  const batches = useQuery<BatchSummary[]>({
    queryKey: ["inventory", "batches"],
    queryFn: () => inventoryApi.listBatches(),
    enabled: open,
  })

  const approvedAgents = useQuery({
    queryKey: ["cf-agents", "approved"],
    queryFn: () => inventoryApi.listApprovedCfAgents(),
    enabled: open,
  })

  const lookup = useQuery({
    queryKey: ["inventory", "lookup", form.to_ufid],
    queryFn: () => inventoryApi.lookupFirm(form.to_ufid.trim()),
    enabled: open && form.to_ufid.trim().length > 4,
    retry: false,
  })

  const resetForm = () => {
    setForm({
      to_ufid: "",
      batch_id: "",
      qty: "",
      invoice_no: "",
      invoice_date: new Date().toISOString().slice(0, 10),
      challan_ref: "",
      reason_note: "",
    })
    setInvoiceFile(null)
    setEwayFile(null)
  }

  const submit = useMutation({
    mutationFn: async () => {
      if (!invoiceFile) throw new Error("Invoice document is required")
      setUploading(true)
      const [invoiceKey, ewayKey] = await Promise.all([
        uploadTxnDoc(invoiceFile, "invoice"),
        ewayFile ? uploadTxnDoc(ewayFile, "eway_bill") : Promise.resolve(null),
      ])
      setUploading(false)
      return inventoryApi.dispatchOutward({
        to_ufid: form.to_ufid.trim(),
        batch_id: form.batch_id,
        qty: Number(form.qty),
        invoice_no: form.invoice_no.trim(),
        invoice_date: form.invoice_date,
        challan_ref: form.challan_ref.trim() || null,
        reason_note: form.reason_note.trim() || null,
        invoice_doc_s3_key: invoiceKey,
        eway_bill_s3_key: ewayKey,
      })
    },
    onSuccess: () => {
      toast.success("Dispatch logged — awaiting C&F acknowledgement")
      setOpen(false)
      resetForm()
      qc.invalidateQueries({ queryKey: ["inventory"] })
      refetch()
    },
    onError: (e: Error) => {
      setUploading(false)
      toast.error(e.message)
    },
  })

  const selectedBatch = batches.data?.find((b) => b.batch_id === form.batch_id)
  const formValid =
    form.to_ufid.trim() &&
    form.batch_id &&
    Number(form.qty) > 0 &&
    form.invoice_no.trim() &&
    form.invoice_date &&
    invoiceFile &&
    (selectedBatch ? selectedBatch.qty_in_hand >= Number(form.qty) : true)

  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)} className="gap-1">
        <PlusCircle className="h-3.5 w-3.5" />
        New dispatch
      </Button>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">New outward dispatch</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label>Destination C&F (UFID)</Label>
          {/* Quick-pick from all approved C&F agents in the system */}
          {(approvedAgents.data?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1 mb-1.5 mt-1">
              {approvedAgents.data!.map((a) => (
                <button
                  key={a.node_id}
                  type="button"
                  onClick={() => setForm({ ...form, to_ufid: a.ufid ?? "" })}
                  className={`text-xs px-2 py-0.5 rounded border transition-colors ${
                    form.to_ufid === a.ufid
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white text-slate-700 border-slate-300 hover:border-slate-500"
                  }`}
                >
                  {a.trade_name}
                </button>
              ))}
            </div>
          )}
          <Input
            value={form.to_ufid}
            onChange={(e) => setForm({ ...form, to_ufid: e.target.value })}
            placeholder="CNF-YYYYMMDD-XXXXX"
          />
          {lookup.data && (
            <p className="text-xs text-green-700 mt-1">
              ✓ {lookup.data.trade_name} · {lookup.data.district}
            </p>
          )}
          {lookup.isError && form.to_ufid.length > 4 && (
            <p className="text-xs text-red-700 mt-1">No firm found with this UFID</p>
          )}
        </div>
        <div>
          <Label>Batch</Label>
          <Select
            value={form.batch_id}
            onValueChange={(v) => setForm({ ...form, batch_id: v })}
          >
            <SelectTrigger>
              <SelectValue placeholder="Pick a batch you hold" />
            </SelectTrigger>
            <SelectContent>
              {(batches.data ?? [])
                .filter((b) => b.qty_in_hand > 0)
                .map((b) => (
                  <SelectItem key={b.batch_id} value={b.batch_id}>
                    {b.batch_no} — {b.drug_generic_name} · {b.qty_in_hand} avail.
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Quantity (units)</Label>
          <Input
            type="number"
            min={1}
            value={form.qty}
            onChange={(e) => setForm({ ...form, qty: e.target.value })}
          />
          {selectedBatch && Number(form.qty) > selectedBatch.qty_in_hand && (
            <p className="text-xs text-red-700 mt-1">
              Exceeds available ({selectedBatch.qty_in_hand})
            </p>
          )}
        </div>
        <div>
          <Label>Invoice number</Label>
          <Input
            value={form.invoice_no}
            onChange={(e) => setForm({ ...form, invoice_no: e.target.value })}
          />
        </div>
        <div>
          <Label>Invoice date</Label>
          <Input
            type="date"
            value={form.invoice_date}
            onChange={(e) => setForm({ ...form, invoice_date: e.target.value })}
          />
        </div>
        <div>
          <Label>Challan ref (optional)</Label>
          <Input
            value={form.challan_ref}
            onChange={(e) => setForm({ ...form, challan_ref: e.target.value })}
          />
        </div>
        <div>
          <Label>
            Invoice document <span className="text-red-500">*</span>
          </Label>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/jpg,image/png"
            className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer"
            onChange={(e) => setInvoiceFile(e.target.files?.[0] ?? null)}
          />
          {invoiceFile && (
            <p className="text-xs text-green-700 mt-1">✓ {invoiceFile.name}</p>
          )}
        </div>
        <div>
          <Label>E-way bill (optional)</Label>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/jpg,image/png"
            className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer"
            onChange={(e) => setEwayFile(e.target.files?.[0] ?? null)}
          />
          {ewayFile && (
            <p className="text-xs text-green-700 mt-1">✓ {ewayFile.name}</p>
          )}
          <p className="text-xs text-muted-foreground mt-1">
            Not required for shipments below ₹50,000
          </p>
        </div>
        <div className="md:col-span-2">
          <Label>Note (optional)</Label>
          <Textarea
            value={form.reason_note}
            onChange={(e) => setForm({ ...form, reason_note: e.target.value })}
          />
        </div>
        <div className="md:col-span-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => { setOpen(false); resetForm() }} disabled={submit.isPending || uploading}>
            Cancel
          </Button>
          <Button
            onClick={() => submit.mutate()}
            disabled={!formValid || submit.isPending || uploading}
          >
            {uploading ? "Uploading docs…" : submit.isPending ? "Logging…" : "Log dispatch"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── New return form (C&F) ───────────────────────────────────────────────

function NewReturnForm({ refetch }: { refetch: () => void }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    to_ufid: "",
    batch_id: "",
    qty: "",
    invoice_no: "",
    invoice_date: new Date().toISOString().slice(0, 10),
    return_reason_code: "OTHER" as ReturnReasonCode,
    reason_note: "",
  })

  const stock = useQuery<StockLedgerRow[]>({
    queryKey: ["inventory", "stock"],
    queryFn: () => inventoryApi.getStock(),
    enabled: open,
  })

  const lookup = useQuery({
    queryKey: ["inventory", "lookup", form.to_ufid],
    queryFn: () => inventoryApi.lookupFirm(form.to_ufid.trim()),
    enabled: open && form.to_ufid.trim().length > 4,
    retry: false,
  })

  const submit = useMutation({
    mutationFn: () =>
      inventoryApi.initiateReturn({
        to_ufid: form.to_ufid.trim(),
        batch_id: form.batch_id,
        qty: Number(form.qty),
        invoice_no: form.invoice_no.trim(),
        invoice_date: form.invoice_date,
        return_reason_code: form.return_reason_code,
        reason_note: form.reason_note.trim() || null,
      }),
    onSuccess: () => {
      toast.success("Return logged — awaiting manufacturer acknowledgement")
      setOpen(false)
      setForm({
        to_ufid: "",
        batch_id: "",
        qty: "",
        invoice_no: "",
        invoice_date: new Date().toISOString().slice(0, 10),
        return_reason_code: "OTHER",
        reason_note: "",
      })
      qc.invalidateQueries({ queryKey: ["inventory"] })
      refetch()
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  })

  const selectedRow = stock.data?.find((r) => r.batch_id === form.batch_id)
  const formValid =
    form.to_ufid.trim() &&
    form.batch_id &&
    Number(form.qty) > 0 &&
    form.invoice_no.trim() &&
    form.invoice_date &&
    (selectedRow ? selectedRow.qty_in_hand >= Number(form.qty) : true)

  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)} className="gap-1">
        <PlusCircle className="h-3.5 w-3.5" />
        New return
      </Button>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Return stock to manufacturer</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label>Destination manufacturer (UFID)</Label>
          <Input
            value={form.to_ufid}
            onChange={(e) => setForm({ ...form, to_ufid: e.target.value })}
            placeholder="MFR-YYYYMMDD-XXXXX"
          />
          {lookup.data && (
            <p className="text-xs text-green-700 mt-1">
              ✓ {lookup.data.trade_name} · {lookup.data.district}
            </p>
          )}
          {lookup.isError && form.to_ufid.length > 4 && (
            <p className="text-xs text-red-700 mt-1">No firm found</p>
          )}
        </div>
        <div>
          <Label>Batch (from your stock)</Label>
          <Select
            value={form.batch_id}
            onValueChange={(v) => setForm({ ...form, batch_id: v })}
          >
            <SelectTrigger>
              <SelectValue placeholder="Pick a batch you hold" />
            </SelectTrigger>
            <SelectContent>
              {(stock.data ?? [])
                .filter((r) => r.qty_in_hand > 0)
                .map((r) => (
                  <SelectItem key={r.batch_id} value={r.batch_id}>
                    {r.batch_no} — {r.drug_generic_name} · {r.qty_in_hand} avail.
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Quantity (units)</Label>
          <Input
            type="number"
            min={1}
            value={form.qty}
            onChange={(e) => setForm({ ...form, qty: e.target.value })}
          />
          {selectedRow && Number(form.qty) > selectedRow.qty_in_hand && (
            <p className="text-xs text-red-700 mt-1">
              Exceeds available ({selectedRow.qty_in_hand})
            </p>
          )}
        </div>
        <div>
          <Label>Reason</Label>
          <Select
            value={form.return_reason_code}
            onValueChange={(v) =>
              setForm({ ...form, return_reason_code: v as ReturnReasonCode })
            }
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(RETURN_REASON_LABELS) as ReturnReasonCode[]).map(
                (c) => (
                  <SelectItem key={c} value={c}>
                    {RETURN_REASON_LABELS[c]}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Return-doc / debit-note ref</Label>
          <Input
            value={form.invoice_no}
            onChange={(e) => setForm({ ...form, invoice_no: e.target.value })}
          />
        </div>
        <div>
          <Label>Date</Label>
          <Input
            type="date"
            value={form.invoice_date}
            onChange={(e) =>
              setForm({ ...form, invoice_date: e.target.value })
            }
          />
        </div>
        <div className="md:col-span-2">
          <Label>Note (optional)</Label>
          <Textarea
            value={form.reason_note}
            onChange={(e) => setForm({ ...form, reason_note: e.target.value })}
          />
        </div>
        <div className="md:col-span-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => submit.mutate()}
            disabled={!formValid || submit.isPending}
          >
            {submit.isPending ? "Submitting…" : "Submit return"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Loading shim ──────────────────────────────────────────────────────────

function Loading() {
  return (
    <div className="flex items-center justify-center py-10">
      <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
    </div>
  )
}
