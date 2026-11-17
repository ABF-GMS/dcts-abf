"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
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
  Store,
  CheckCircle2,
  XCircle,
  Clock,
  Ban,
  AlertTriangle,
  Flame,
  Factory,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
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
import { api, apiGet } from "@/lib/api"
import {
  expiryBadgeClass,
  expiryRowClass,
  expiryStatus,
  expiryTextClass,
} from "@/lib/expiry"
import {
  inventoryApi,
  ACK_REASON_LABELS,
  RETURN_REASON_LABELS,
  packsOf,
} from "@/lib/inventory"
import type { BatchRegisterPayload } from "@/lib/inventory"
import { uploadDestructionCert, uploadPrescription, uploadTxnDoc } from "@/lib/manufacturer"
import { userErrorText } from "@/lib/errors"
import { useTransactionPreview } from "@/components/TransactionPreviewDialog"
import { BatchPreview, DispensePreview, TransferPreview } from "./_previews"
import { ManufacturersSection } from "./_manufacturers"
import {
  DEFAULT_PAYMENT_MODE,
  PAYMENT_MODES,
  isChequePayment,
  paymentModeLabel,
} from "@/lib/payments"
import type {
  AckReasonCode,
  BatchSummary,
  CustomerSale,
  DestructionRequest,
  DestructionStatus,
  FirmProfile,
  InventoryTransaction,
  ReturnReasonCode,
  StockLedgerRow,
  TxnStatus,
} from "@/types"

function ExpiryBadge({ date, forceExpired = false }: { date: string; forceExpired?: boolean }) {
  const t = useTranslations("status")
  const status = forceExpired ? "expired" : expiryStatus(date)
  const label = status === "expired" ? t("expired") : status === "soon" ? t("nearExpiry") : null
  if (!label) return null
  return (
    <Badge variant="outline" className={`ml-1.5 text-[10px] px-1 ${expiryBadgeClass(status)}`}>
      {label}
    </Badge>
  )
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

function StatusPill({ status }: { status: TxnStatus }) {
  const t = useTranslations("status")
  const label = status === "CONFIRMED" ? t("confirmed")
    : status === "REJECTED" ? t("rejected")
      : status === "CANCELLED" ? t("cancelled") : t("initiated")
  if (status === "CONFIRMED") {
    return (
      <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1">
        <CheckCircle2 className="h-3 w-3" />
        {label}
      </Badge>
    )
  }
  if (status === "REJECTED") {
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="h-3 w-3" />
        {label}
      </Badge>
    )
  }
  if (status === "CANCELLED") {
    return (
      <Badge variant="secondary" className="gap-1">
        <Ban className="h-3 w-3" />
        {label}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="gap-1 border-amber-300 text-amber-800 bg-amber-50">
      <Clock className="h-3 w-3" />
      {label}
    </Badge>
  )
}

function getApiErrorMessage(err: unknown): string {
  return userErrorText(err)
}

function returnReasonLabel(t: ReturnType<typeof useTranslations>, code: ReturnReasonCode): string {
  return {
    EXPIRED: t("returnExpired"), DAMAGED: t("returnDamaged"), WRONG_SHIPMENT: t("returnWrongShipment"),
    OVERSTOCK: t("returnOverstock"), QUALITY_ISSUE: t("returnQuality"), OTHER: t("other"),
  }[code]
}

// ─── Page ──────────────────────────────────────────────────────────────────

export default function InventoryPage() {
  const t = useTranslations("inventory")
  const tNav = useTranslations("nav")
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
              <span className="font-medium">{t("unavailable")}</span>
            </div>
            <p className="text-sm text-muted-foreground">
              {t("unavailableDescription", { status: profile.status })}
            </p>
            <Link href="/dashboard">
              <Button variant="outline" size="sm" className="gap-1">
                <ArrowLeft className="h-3.5 w-3.5" /> {t("backToDashboard")}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    )
  }

  const isManufacturer = profile.node_type === "MANUFACTURER"
  const isCf = profile.node_type === "CF_AGENT"
  const isWholesaler = profile.node_type === "WHOLESALER"
  const isRetailer = profile.node_type === "RETAILER"
  const isPatientDispenser = ["RETAILER", "HOSPITAL", "DE_ADDICTION_CENTER"].includes(profile.node_type)

  const tabs: { key: string; label: string; icon: React.ReactNode }[] =
    isManufacturer
      ? [
          { key: "stock", label: t("stock"), icon: <Layers className="h-3.5 w-3.5" /> },
          { key: "batches", label: t("batches"), icon: <Package className="h-3.5 w-3.5" /> },
          { key: "outward", label: t("outward"), icon: <Truck className="h-3.5 w-3.5" /> },
          { key: "returns_received", label: t("returnsReceived"), icon: <Inbox className="h-3.5 w-3.5" /> },
          { key: "destruction", label: t("destruction"), icon: <Flame className="h-3.5 w-3.5" /> },
        ]
      : isCf
        ? [
            { key: "stock", label: t("stock"), icon: <Layers className="h-3.5 w-3.5" /> },
            { key: "manufacturers", label: t("manufacturers"), icon: <Factory className="h-3.5 w-3.5" /> },
            { key: "batches", label: t("batches"), icon: <Package className="h-3.5 w-3.5" /> },
            { key: "inbound", label: t("inbound"), icon: <Inbox className="h-3.5 w-3.5" /> },
            { key: "outbound", label: t("dispatch"), icon: <Truck className="h-3.5 w-3.5" /> },
            { key: "returns", label: t("returns"), icon: <Undo2 className="h-3.5 w-3.5" /> },
          ]
        : isWholesaler
          ? [
              { key: "stock", label: t("stock"), icon: <Layers className="h-3.5 w-3.5" /> },
              { key: "inbound", label: t("inbound"), icon: <Inbox className="h-3.5 w-3.5" /> },
              { key: "outbound", label: t("dispatch"), icon: <Truck className="h-3.5 w-3.5" /> },
              { key: "returns", label: t("returns"), icon: <Undo2 className="h-3.5 w-3.5" /> },
            ]
          : isRetailer
            ? [
                { key: "stock", label: t("stock"), icon: <Layers className="h-3.5 w-3.5" /> },
                { key: "inbound", label: t("inbound"), icon: <Inbox className="h-3.5 w-3.5" /> },
                { key: "outbound", label: t("dispatch"), icon: <Truck className="h-3.5 w-3.5" /> },
                { key: "customer_sales", label: t("patientDispensing"), icon: <Store className="h-3.5 w-3.5" /> },
                { key: "returns", label: t("returns"), icon: <Undo2 className="h-3.5 w-3.5" /> },
              ]
            : isPatientDispenser
              ? [
                  { key: "stock", label: t("stock"), icon: <Layers className="h-3.5 w-3.5" /> },
                  { key: "inbound", label: t("inbound"), icon: <Inbox className="h-3.5 w-3.5" /> },
                  { key: "customer_sales", label: t("patientDispensing"), icon: <Store className="h-3.5 w-3.5" /> },
                  { key: "returns", label: t("returns"), icon: <Undo2 className="h-3.5 w-3.5" /> },
                ]
              : []

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-10 border-b bg-white/80 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center gap-4">
          <Link href="/dashboard">
            <Button variant="ghost" size="sm" className="gap-1">
              <ArrowLeft className="h-3.5 w-3.5" /> {tNav("dashboard")}
            </Button>
          </Link>
          <div className="flex-1">
            <p className="text-sm font-semibold leading-tight">{tNav("inventory")}</p>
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

        {tab === "stock" && <StockSection isPatientDispenser={isPatientDispenser} />}

        {isManufacturer && tab === "batches" && <BatchesSection />}
        {isManufacturer && tab === "outward" && <OutwardSection />}
        {isManufacturer && tab === "returns_received" && (
          <ReturnsReceivedSection />
        )}
        {isManufacturer && tab === "destruction" && <DestructionSection />}

        {isCf && tab === "manufacturers" && <ManufacturersSection />}
        {isCf && tab === "batches" && <BatchesSection isCfAgent />}
        {isCf && tab === "inbound" && <InboundSection />}
        {isCf && tab === "outbound" && <OutboundSection />}
        {isCf && tab === "returns" && <ReturnsSection />}

        {isWholesaler && tab === "inbound" && <InboundSection />}
        {isWholesaler && tab === "outbound" && <OutboundSection />}
        {isWholesaler && tab === "returns" && <ReturnsSection />}

        {isPatientDispenser && tab === "inbound" && <InboundSection />}
        {isRetailer && tab === "outbound" && <RetailerDispatchSection />}
        {isPatientDispenser && tab === "customer_sales" && <CustomerSalesSection />}
        {isPatientDispenser && tab === "returns" && <ReturnsSection />}
      </main>
    </div>
  )
}

// ─── Stock section (both roles) ────────────────────────────────────────────

function StockSection({ isPatientDispenser }: { isPatientDispenser: boolean }) {
  const t = useTranslations("inventory")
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
            {t("noStockOnHand")}
          </p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-base">{t("currentStock")}</CardTitle>
        <Button variant="ghost" size="sm" onClick={() => refetch()}>
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </CardHeader>
      <CardContent className="p-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="text-left font-medium px-4 py-2">{t("drug")}</th>
              <th className="text-left font-medium px-4 py-2">{t("batch")}</th>
              <th className="text-left font-medium px-4 py-2">{t("expiry")}</th>
              <th className="text-right font-medium px-4 py-2">{t("packSizeShort")}</th>
              <th className="text-right font-medium px-4 py-2">{t("inHand")}</th>
              <th className="text-right font-medium px-4 py-2">{t("inTransitIn")}</th>
              <th className="text-right font-medium px-4 py-2">{isPatientDispenser ? t("dispensedOut") : t("inTransitOut")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const status = expiryStatus(r.expiry_date)
              return (
              <tr key={r.ledger_id} className={`border-t ${expiryRowClass(status)}`}>
                <td className="px-4 py-2">
                  <div className="font-medium">{r.drug_generic_name}</div>
                  <div className="text-xs text-muted-foreground">
                    {r.drug_code} · {t("scheduleValue", { schedule: r.drug_schedule })}
                  </div>
                </td>
                <td className="px-4 py-2 font-mono text-xs">{r.batch_no}</td>
                <td className={`px-4 py-2 text-xs ${expiryTextClass(status)}`}>
                  {fmtDate(r.expiry_date)}
                  <ExpiryBadge date={r.expiry_date} />
                </td>
                <td className="px-4 py-2 text-right text-xs text-muted-foreground">
                  {r.pack_size} / {t("perPack")}
                </td>
                <td className="px-4 py-2 text-right font-medium">
                  {packsOf(r.qty_in_hand, r.pack_size)} {t("packs")}
                  <div className="text-xs font-normal text-muted-foreground">
                    {r.qty_in_hand} {t("units")}
                  </div>
                </td>
                <td className="px-4 py-2 text-right text-muted-foreground">
                  {r.qty_in_transit_in
                    ? `${packsOf(r.qty_in_transit_in, r.pack_size)} ${t("packs")}`
                    : "—"}
                </td>
                <td className="px-4 py-2 text-right text-muted-foreground">
                  {(isPatientDispenser ? r.qty_dispensed_out : r.qty_in_transit_out)
                    ? `${packsOf(isPatientDispenser ? r.qty_dispensed_out : r.qty_in_transit_out, r.pack_size)} ${t("packs")}`
                    : "—"}
                </td>
              </tr>
              )
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  )
}

// ─── Batches section (manufacturer) ────────────────────────────────────────

function BatchesSection({ isCfAgent = false }: { isCfAgent?: boolean }) {
  // Part of the cache key below: a manufacturer's own SKUs and a C&F agent's
  // "no manufacturer chosen yet" would otherwise share the key "self".
  const ownNodeId = useAuthStore((s) => s.profile?.node_id) ?? "anon"
  const t = useTranslations("inventory")
  const tCommon = useTranslations("common")
  const qc = useQueryClient()
  const { data, isLoading } = useQuery<BatchSummary[]>({
    queryKey: ["inventory", "batches"],
    queryFn: () => inventoryApi.listBatches(),
  })
  const [showForm, setShowForm] = useState(false)
  const [mfrNodeId, setMfrNodeId] = useState("")
  const [form, setForm] = useState({
    mfr_sku_id: "",
    batch_no: "",
    brand_name: "",
    mfg_date: "",
    expiry_date: "",
    pack_size: "",
    num_packs: "",
  })

  // A C&F agent registers against an out-of-state manufacturer it recorded;
  // a manufacturer always registers its own production.
  const externalMfrs = useQuery({
    queryKey: ["inventory", "external-manufacturers"],
    queryFn: () => inventoryApi.listExternalManufacturers(),
    enabled: isCfAgent,
  })
  const activeSkus = useQuery({
    queryKey: ["inventory", "active-skus", ownNodeId, mfrNodeId || "self"],
    queryFn: () => inventoryApi.listActiveSkus(isCfAgent ? mfrNodeId : null),
    enabled: showForm && (!isCfAgent || !!mfrNodeId),
  })

  const tPreview = useTranslations("inventory.preview")
  const batchPayload = (): BatchRegisterPayload => ({
    mfr_sku_id: form.mfr_sku_id,
    mfr_node_id: isCfAgent ? mfrNodeId : null,
    batch_no: form.batch_no.trim(),
    brand_name: form.brand_name.trim() || null,
    mfg_date: form.mfg_date,
    expiry_date: form.expiry_date,
    pack_size: Number(form.pack_size),
    num_packs: Number(form.num_packs),
  })
  const preview = useTransactionPreview({
    validate: () => inventoryApi.validateBatch(batchPayload()),
    submit: (step) => {
      step("saving")
      return inventoryApi.registerBatch(batchPayload())
    },
    onSaved: () => {
      toast.success(t("batchRegistered"))
      setShowForm(false)
      setMfrNodeId("")
      setForm({
        mfr_sku_id: "",
        batch_no: "",
        brand_name: "",
        mfg_date: "",
        expiry_date: "",
        pack_size: "",
        num_packs: "",
      })
      qc.invalidateQueries({ queryKey: ["inventory", "batches"] })
      qc.invalidateQueries({ queryKey: ["inventory", "stock"] })
    },
  })

  const totalUnits = Number(form.pack_size) * Number(form.num_packs)
  const formValid =
    (!isCfAgent || mfrNodeId) &&
    form.mfr_sku_id &&
    form.batch_no.trim() &&
    form.mfg_date &&
    form.expiry_date &&
    Number(form.pack_size) > 0 &&
    Number(form.num_packs) > 0

  if (isLoading) return <Loading />
  const rows = data ?? []

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-muted-foreground">
          {/* A C&F records a manufacturer's batch; it does not produce it. */}
          {isCfAgent ? t("recordedBatches") : t("producedBatches")}
        </h2>
        <Button
          size="sm"
          onClick={() => setShowForm((s) => !s)}
          className="gap-1"
        >
          <PlusCircle className="h-3.5 w-3.5" />
          {showForm ? tCommon("cancel") : t("registerBatch")}
        </Button>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("newBatch")}</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {isCfAgent && (
              <div className="md:col-span-2">
                <Label>{t("manufacturer")}</Label>
                <select
                  data-field="mfr_node_id"
                  className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
                  value={mfrNodeId}
                  onChange={(e) => {
                    setMfrNodeId(e.target.value)
                    // The SKU list belongs to the manufacturer, so clear it.
                    setForm({ ...form, mfr_sku_id: "" })
                  }}
                >
                  <option value="">{t("selectManufacturer")}</option>
                  {(externalMfrs.data?.items ?? []).map((m) => (
                    <option key={m.node_id} value={m.node_id}>
                      {m.trade_name} · {m.state}
                    </option>
                  ))}
                </select>
                {externalMfrs.data && externalMfrs.data.total === 0 && (
                  <p className="text-xs text-amber-700 mt-1">
                    {t("noExternalManufacturers")}
                  </p>
                )}
              </div>
            )}
            <div className="md:col-span-2">
              <Label>{t("sku")}</Label>
              <Select
                value={form.mfr_sku_id}
                onValueChange={(v) => setForm({ ...form, mfr_sku_id: v })}
              >
                <SelectTrigger data-field="mfr_sku_id">
                  <SelectValue placeholder={t("selectSku")} />
                </SelectTrigger>
                <SelectContent>
                  {(activeSkus.data?.items ?? []).map((opt) => (
                    <SelectItem key={opt.sku_id} value={opt.sku_id}>
                      {opt.label} · {t("scheduleShort", { schedule: opt.schedule_class })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {activeSkus.data && activeSkus.data.total === 0 && (
                <p className="text-xs text-amber-700 mt-1">
                  {isCfAgent ? t("noMoleculeApprovalForMfr") : t("noActiveSkus")}{" "}
                  <a
                    className="underline"
                    href={
                      isCfAgent && mfrNodeId
                        ? `/dashboard/molecule-approvals?mfr_node_id=${encodeURIComponent(mfrNodeId)}`
                        : "/dashboard/molecule-approvals"
                    }
                  >
                    {t("moleculeApprovals")}
                  </a>
                </p>
              )}
            </div>
            <div>
              <Label>{t("batchNumber")}</Label>
              <Input
                data-field="batch_no"
                value={form.batch_no}
                onChange={(e) => setForm({ ...form, batch_no: e.target.value })}
                placeholder={t("batchPlaceholder")}
              />
            </div>
            <div>
              <Label>{t("brandOptional")}</Label>
              <Input
                data-field="brand_name"
                value={form.brand_name}
                onChange={(e) => setForm({ ...form, brand_name: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("manufactureDate")}</Label>
              <Input
                data-field="mfg_date"
                type="date"
                value={form.mfg_date}
                onChange={(e) => setForm({ ...form, mfg_date: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("expiryDate")}</Label>
              <Input
                data-field="expiry_date"
                type="date"
                value={form.expiry_date}
                onChange={(e) => setForm({ ...form, expiry_date: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("packSize")}</Label>
              <Input
                data-field="pack_size"
                type="number"
                min={1}
                value={form.pack_size}
                onChange={(e) =>
                  setForm({ ...form, pack_size: e.target.value })
                }
                placeholder={t("packSizePlaceholder")}
              />
            </div>
            <div>
              <Label>{t("packsProduced")}</Label>
              <Input
                data-field="num_packs"
                type="number"
                min={1}
                value={form.num_packs}
                onChange={(e) =>
                  setForm({ ...form, num_packs: e.target.value })
                }
                placeholder={t("numberExample")}
              />
            </div>
            {totalUnits > 0 && (
              <div className="md:col-span-2 text-sm text-muted-foreground">
                {t("totalProduced")}{" "}
                <span className="font-medium text-foreground">
                  {t("productionCalculation", { packs: form.num_packs, size: form.pack_size, units: totalUnits })}
                </span>
              </div>
            )}
            <div className="md:col-span-2 flex justify-end">
              <Button
                onClick={preview.openPreview}
                disabled={!formValid || preview.open}
              >
                {tPreview("preview")}
              </Button>
            </div>
            {preview.open && (
              <BatchPreview
                preview={preview}
                form={{
                  batch_no: form.batch_no.trim(),
                  brand_name: form.brand_name,
                  mfg_date: form.mfg_date,
                  expiry_date: form.expiry_date,
                  pack_size: Number(form.pack_size),
                  num_packs: Number(form.num_packs),
                }}
                skuLabel={activeSkus.data?.items.find((opt) => opt.sku_id === form.mfr_sku_id)?.label}
              />
            )}
          </CardContent>
        </Card>
      )}

      {rows.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center">
            <Package className="h-10 w-10 mx-auto text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground mt-3">
              {t("noBatches")}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="text-left font-medium px-4 py-2">{t("drug")}</th>
                  <th className="text-left font-medium px-4 py-2">{t("batch")}</th>
                  <th className="text-left font-medium px-4 py-2">{t("mfgExpiry")}</th>
                  <th className="text-right font-medium px-4 py-2">{t("packSizeShort")}</th>
                  <th className="text-right font-medium px-4 py-2">{t("produced")}</th>
                  <th className="text-right font-medium px-4 py-2">{t("released")}</th>
                  <th className="text-right font-medium px-4 py-2">{t("inHand")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => {
                  const status = expiryStatus(b.expiry_date)
                  return (
                  <tr key={b.batch_id} className={`border-t ${expiryRowClass(status)}`}>
                    <td className="px-4 py-2">
                      <div className="font-medium">{b.drug_generic_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {b.drug_code}
                        {b.brand_name ? ` · ${b.brand_name}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{b.batch_no}</td>
                    <td className={`px-4 py-2 text-xs ${expiryTextClass(status)}`}>
                      {fmtDate(b.mfg_date)} → {fmtDate(b.expiry_date)}
                      <ExpiryBadge date={b.expiry_date} />
                    </td>
                    <td className="px-4 py-2 text-right text-xs text-muted-foreground">
                      {b.pack_size} / {t("perPack")}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {packsOf(b.qty_produced, b.pack_size)} {t("packs")}
                      <div className="text-xs text-muted-foreground">
                        {b.qty_produced} {t("units")}
                      </div>
                    </td>
                    <td className="px-4 py-2 text-right text-muted-foreground">
                      {packsOf(b.qty_released, b.pack_size)} {t("packs")}
                    </td>
                    <td className="px-4 py-2 text-right font-medium">
                      {packsOf(b.qty_in_hand, b.pack_size)} {t("packs")}
                      <div className="text-xs font-normal text-muted-foreground">
                        {b.qty_in_hand} {t("units")}
                      </div>
                    </td>
                  </tr>
                  )
                })}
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
  const t = useTranslations("inventory")
  return (
    <DispatchSection
      direction="outbound"
      title={t("outwardDispatches")}
      description={t("outwardToAgents")}
      formMode="dispatch"
    />
  )
}

function OutboundSection() {
  const t = useTranslations("inventory")
  return (
    <DispatchSection
      direction="outbound"
      title={t("outwardDispatches")}
      description={t("outwardDownstream")}
      formMode="dispatch"
      onlyType="SALE"
    />
  )
}

// ─── Inbound (incoming shipments & returns awaiting acknowledgement) ───────

function InboundSection() {
  const t = useTranslations("inventory")
  return (
    <DispatchSection
      direction="inbound"
      title={t("inboundTitle")}
      description={t("inboundDescription")}
      formMode="ack"
    />
  )
}

// ─── Returns received (manufacturer: incoming from C&F) ───────────────────

function ReturnsReceivedSection() {
  const t = useTranslations("inventory")
  return (
    <DispatchSection
      direction="inbound"
      title={t("returnsReceivedTitle")}
      description={t("returnsReceivedDescription")}
      formMode="ack"
      onlyType="RETURN"
    />
  )
}

// ─── Returns (C&F: outgoing returns to manufacturer) ──────────────────────

function ReturnsSection() {
  const t = useTranslations("inventory")
  return (
    <DispatchSection
      direction="outbound"
      title={t("returnsToSupplier")}
      description={t("returnsToSupplierDescription")}
      formMode="return"
      onlyType="RETURN"
    />
  )
}

// ─── Retailer dispatch (retailer → hospital / de-addiction centre) ─────────

function RetailerDispatchSection() {
  const t = useTranslations("inventory")
  return (
    <DispatchSection
      direction="outbound"
      title={t("outwardDispatches")}
      description={t("outwardToFacilities")}
      formMode="dispatch"
      onlyType="SALE"
    />
  )
}

// ─── Customer sales (retailer → walk-in consumer, terminal) ────────────────

function CustomerSalesSection() {
  const t = useTranslations("inventory")
  const sales = useQuery<CustomerSale[]>({
    queryKey: ["inventory", "customer-sales"],
    queryFn: () => inventoryApi.listCustomerSales({ limit: 100 }),
  })

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">{t("patientDispensingTitle")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("patientDispensingDescription")}
          </p>
        </div>
        <NewCustomerSaleForm refetch={() => sales.refetch()} />
      </div>

      {sales.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : (sales.data?.length ?? 0) === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {t("noPatientDispensing")}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50/60">
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">{t("date")}</th>
                  <th className="px-4 py-2 font-medium">{t("patient")}</th>
                  <th className="px-4 py-2 font-medium">{t("prescriber")}</th>
                  <th className="px-4 py-2 font-medium">{t("drug")}</th>
                  <th className="px-4 py-2 font-medium">{t("batch")}</th>
                  <th className="px-4 py-2 font-medium">{t("quantityShort")}</th>
                  <th className="px-4 py-2 font-medium">{t("invoice")}</th>
                </tr>
              </thead>
              <tbody>
                {sales.data!.map((s) => (
                  <tr key={s.sale_id} className="border-b last:border-0">
                    <td className="px-4 py-2">{s.invoice_date}</td>
                    <td className="px-4 py-2 font-medium">{s.customer_name}</td>
                    <td className="px-4 py-2">{s.prescriber_name}</td>
                    <td className="px-4 py-2">{s.drug_generic_name ?? s.drug_code}</td>
                    <td className="px-4 py-2">{s.batch_no ?? "—"}</td>
                    <td className="px-4 py-2">{s.qty} {t("units")}</td>
                    <td className="px-4 py-2">{s.invoice_no}</td>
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

function NewCustomerSaleForm({ refetch }: { refetch: () => void }) {
  const t = useTranslations("inventory")
  const tCommon = useTranslations("common")
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    batch_id: "",
    units_dispensed: "",
    customer_name: "",
    patient_mobile: "",
    patient_aadhaar: "",
    prescriber_name: "",
    prescriber_registration_no: "",
    prescription_date: "",
    invoice_no: "",
    invoice_date: new Date().toISOString().slice(0, 10),
  })
  const [prescriptionFile, setPrescriptionFile] = useState<File | null>(null)
  // The prescription is uploaded before the check, not on confirm, because the
  // check reads it. Remembering the key keeps confirming from uploading twice.
  const uploadedPrescription = useRef<{ file: File; key: string } | null>(null)

  const stock = useQuery<StockLedgerRow[]>({
    queryKey: ["inventory", "stock"],
    queryFn: () => inventoryApi.getStock(),
    enabled: open,
  })

  const resetForm = () => {
    setForm({
      batch_id: "",
      units_dispensed: "",
      customer_name: "",
      patient_mobile: "",
      patient_aadhaar: "",
      prescriber_name: "",
      prescriber_registration_no: "",
      prescription_date: "",
      invoice_no: "",
      invoice_date: new Date().toISOString().slice(0, 10),
    })
    setPrescriptionFile(null)
    uploadedPrescription.current = null
  }

  const tPreview = useTranslations("inventory.preview")
  const saleBody = () => ({
    batch_id: form.batch_id,
    units_dispensed: Number(form.units_dispensed),
    customer_name: form.customer_name.trim(),
    patient_mobile: form.patient_mobile.trim() || null,
    patient_aadhaar: form.patient_aadhaar.trim() || null,
    prescriber_name: form.prescriber_name.trim(),
    prescriber_registration_no: form.prescriber_registration_no.trim(),
    prescription_date: form.prescription_date || null,
    invoice_no: form.invoice_no.trim(),
    invoice_date: form.invoice_date,
  })
  const prescriptionKey = async () => {
    if (!prescriptionFile) return null
    if (uploadedPrescription.current?.file === prescriptionFile) {
      return uploadedPrescription.current.key
    }
    const key = await uploadPrescription(prescriptionFile)
    uploadedPrescription.current = { file: prescriptionFile, key }
    return key
  }
  const preview = useTransactionPreview({
    validate: async () =>
      inventoryApi.validateCustomerSale({
        ...saleBody(),
        prescription_doc_s3_key: await prescriptionKey(),
      }),
    submit: async (step) => {
      step("uploading")
      const prescription_doc_s3_key = await prescriptionKey()
      if (!prescription_doc_s3_key) throw new Error(t("prescriptionRequired"))
      step("saving")
      return inventoryApi.sellToCustomer({ ...saleBody(), prescription_doc_s3_key })
    },
    onSaved: () => {
      toast.success(t("saleRecorded"))
      setOpen(false)
      resetForm()
      qc.invalidateQueries({ queryKey: ["inventory"] })
      refetch()
    },
  })

  const selectedBatch = (stock.data ?? []).find((b) => b.batch_id === form.batch_id)
  const availableUnits = selectedBatch?.qty_in_hand ?? 0
  const formValid =
    form.batch_id &&
    Number(form.units_dispensed) > 0 &&
    form.customer_name.trim().length >= 2 &&
    form.prescriber_name.trim().length >= 2 &&
    form.prescriber_registration_no.trim().length >= 2 &&
    form.invoice_no.trim() &&
    form.invoice_date &&
    prescriptionFile &&
    (selectedBatch ? availableUnits >= Number(form.units_dispensed) : true)

  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)} className="gap-1">
        <PlusCircle className="h-3.5 w-3.5" />
        {t("newPatientDispense")}
      </Button>
    )
  }

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="text-base">{t("newPatientDispense")}</CardTitle>
        <CardDescription>
          {t("newPatientDispenseDescription")}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <Label>{t("batch")}</Label>
          <Select
            value={form.batch_id}
            onValueChange={(v) => setForm({ ...form, batch_id: v })}
          >
            <SelectTrigger data-field="batch_id">
              <SelectValue placeholder={t("pickHeldBatch")} />
            </SelectTrigger>
            <SelectContent>
              {(stock.data ?? [])
                .filter((b) => b.qty_in_hand > 0)
                .map((b) => (
                  <SelectItem key={b.batch_id} value={b.batch_id}>
                    {b.batch_no} — {b.drug_generic_name} ·{" "}
                    {b.qty_in_hand} {t("unitsAvailable")}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>{t("unitsDispensed")}</Label>
          <Input
            data-field="units_dispensed"
            type="number"
            min={1}
            value={form.units_dispensed}
            onChange={(e) => setForm({ ...form, units_dispensed: e.target.value })}
            placeholder="0"
          />
          {selectedBatch && (
            <p className="text-xs text-muted-foreground mt-1">
              {availableUnits} {t("unitsAvailable")}
            </p>
          )}
        </div>
        <div>
          <Label>{t("patientName")}</Label>
          <Input
            data-field="customer_name"
            value={form.customer_name}
            onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
            placeholder={t("patientName")}
          />
        </div>
        <div>
          <Label>{t("patientMobileOptional")}</Label>
          <Input data-field="patient_mobile" value={form.patient_mobile} onChange={(e) => setForm({ ...form, patient_mobile: e.target.value })} />
        </div>
        <div>
          <Label>{t("patientAadhaarOptional")}</Label>
          <Input data-field="patient_aadhaar" value={form.patient_aadhaar} onChange={(e) => setForm({ ...form, patient_aadhaar: e.target.value })} />
        </div>
        <div>
          <Label>{t("prescriberName")}</Label>
          <Input data-field="prescriber_name" value={form.prescriber_name} onChange={(e) => setForm({ ...form, prescriber_name: e.target.value })} />
        </div>
        <div>
          <Label>{t("doctorRegistrationNumber")}</Label>
          <Input data-field="prescriber_registration_no" value={form.prescriber_registration_no} onChange={(e) => setForm({ ...form, prescriber_registration_no: e.target.value })} />
        </div>
        <div>
          <Label>{t("invoiceBillNumber")}</Label>
          <Input
            data-field="invoice_no"
            value={form.invoice_no}
            onChange={(e) => setForm({ ...form, invoice_no: e.target.value })}
            placeholder={t("saleInvoiceExample")}
          />
        </div>
        <div>
          <Label>{t("invoiceDate")}</Label>
          <Input
            data-field="invoice_date"
            type="date"
            value={form.invoice_date}
            onChange={(e) => setForm({ ...form, invoice_date: e.target.value })}
          />
        </div>
        <div className="md:col-span-2">
          <Label>{t("prescriptionDocument")}</Label>
          <Input data-field="prescription_doc_s3_key" type="file" accept="application/pdf,image/jpeg,image/jpg,image/png" onChange={(e) => setPrescriptionFile(e.target.files?.[0] ?? null)} />
        </div>
        <div className="md:col-span-2">
          <Label>{t("prescriptionDate")}</Label>
          <Input
            data-field="prescription_date"
            type="date"
            max={new Date().toISOString().slice(0, 10)}
            value={form.prescription_date}
            onChange={(e) => setForm({ ...form, prescription_date: e.target.value })}
          />
          <p className="text-xs text-muted-foreground mt-1">{t("prescriptionDateHint")}</p>
        </div>
        <div className="md:col-span-2 flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => { setOpen(false); resetForm() }}
            disabled={preview.saving}
          >
            {tCommon("cancel")}
          </Button>
          <Button
            size="sm"
            onClick={preview.openPreview}
            disabled={!formValid || preview.open}
          >
            {tPreview("preview")}
          </Button>
        </div>
        {preview.open && (
          <DispensePreview
            preview={preview}
            batchFallback={selectedBatch}
            form={{
              units_dispensed: Number(form.units_dispensed),
              customer_name: form.customer_name.trim(),
              patient_mobile: form.patient_mobile,
              patient_aadhaar: form.patient_aadhaar,
              prescriber_name: form.prescriber_name.trim(),
              prescriber_registration_no: form.prescriber_registration_no.trim(),
              invoice_no: form.invoice_no.trim(),
              invoice_date: form.invoice_date,
            }}
            prescriptionFile={prescriptionFile}
          />
        )}
      </CardContent>
    </Card>
  )
}

// ─── Destruction section (manufacturer) ───────────────────────────────────

function DestructionStatusBadge({ status }: { status: DestructionStatus }) {
  const t = useTranslations("inventory")
  if (status === "COMPLETED") return (
    <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1 shrink-0">
      <CheckCircle2 className="h-3 w-3" /> {t("completed")}
    </Badge>
  )
  if (status === "APPROVED") return (
    <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 gap-1 shrink-0">
      <CheckCircle2 className="h-3 w-3" /> {t("phase1Approved")}
    </Badge>
  )
  if (status === "REJECTED" || status === "CANCELLED") return (
    <Badge variant="destructive" className="gap-1 shrink-0">
      <XCircle className="h-3 w-3" /> {status === "REJECTED" ? t("rejected") : t("cancelled")}
    </Badge>
  )
  if (status === "DOC_PENDING") return (
    <Badge variant="outline" className="border-amber-300 text-amber-800 bg-amber-50 gap-1 shrink-0">
      <Clock className="h-3 w-3" /> {t("certUnderReview")}
    </Badge>
  )
  if (status === "DOC_REJECTED") return (
    <Badge variant="outline" className="border-red-300 text-red-700 bg-red-50 gap-1 shrink-0">
      <XCircle className="h-3 w-3" /> {t("certRejected")}
    </Badge>
  )
  // PENDING
  return (
    <Badge variant="secondary" className="gap-1 shrink-0">
      <Clock className="h-3 w-3" /> {t("pendingReview")}
    </Badge>
  )
}

function RequestDestructionModal({
  batch,
  onClose,
}: {
  batch: StockLedgerRow
  onClose: () => void
}) {
  const t = useTranslations("inventory")
  const tCommon = useTranslations("common")
  const queryClient = useQueryClient()
  const packsInHand = packsOf(batch.qty_in_hand, batch.pack_size)
  const [reason, setReason] = useState("")
  const [numPacks, setNumPacks] = useState(String(packsInHand))

  const mutation = useMutation({
    mutationFn: () =>
      api.post("/v1/inventory/destruction-requests", {
        batch_id: batch.batch_id,
        num_packs_to_destroy: Number(numPacks),
        reason,
      }),
    onSuccess: () => {
      toast.success(t("destructionSubmitted"))
      queryClient.invalidateQueries({ queryKey: ["destruction-requests"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const numPacksNum = Number(numPacks)
  const valid =
    reason.trim().length >= 5 && numPacksNum > 0 && numPacksNum <= packsInHand

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-start gap-2">
          <Flame className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">{t("requestDestruction")}</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {batch.drug_generic_name} · {t("batchValue", { batch: batch.batch_no })}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>{t("packsToDestroy")}</Label>
          <Input
            type="number"
            min={1}
            max={packsInHand}
            value={numPacks}
            onChange={(e) => setNumPacks(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("destructionAvailability", { packs: packsInHand, size: batch.pack_size })}
            {numPacksNum > 0 && ` · ${t("destroyingUnits", { count: numPacksNum * batch.pack_size })}`}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label>{t("reasonRequired")}</Label>
          <Textarea
            placeholder={t("destructionReasonPlaceholder")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-[80px]"
          />
        </div>

        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>{tCommon("cancel")}</Button>
          <Button
            variant="destructive"
            disabled={!valid || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {t("submitRequest")}
          </Button>
        </div>
      </div>
    </div>
  )
}

// ── Upload destruction cert modal ──────────────────────────────────────────

function UploadCertModal({
  request,
  onClose,
}: {
  request: DestructionRequest
  onClose: () => void
}) {
  const t = useTranslations("inventory")
  const tCommon = useTranslations("common")
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  const mutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error(t("selectFile"))
      setUploading(true)
      const s3Key = await uploadDestructionCert(file)
      setUploading(false)
      return api.post(`/v1/inventory/destruction-requests/${request.destruction_id}/doc`, {
        doc_s3_key: s3Key,
      })
    },
    onSuccess: () => {
      toast.success(t("certificateSubmitted"))
      queryClient.invalidateQueries({ queryKey: ["destruction-requests"] })
      onClose()
    },
    onError: (err: Error) => {
      setUploading(false)
      toast.error(err.message)
    },
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div>
          <p className="font-semibold">{t("uploadCertificate")}</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {request.drug_generic_name} · {t("batchValue", { batch: request.batch_no ?? "—" })} ·{" "}
            {t("packQuantity", { packs: packsOf(request.qty_to_destroy, request.pack_size), units: request.qty_to_destroy })}
          </p>
          {request.status === "DOC_REJECTED" && request.phase2_review_notes && (
            <p className="mt-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">
              <b>{t("inspectorNotes")} </b>{request.phase2_review_notes}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label>{t("certificateDocument")}</Label>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/jpg,image/png"
            className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          {file && <p className="text-xs text-green-700">✓ {file.name}</p>}
          <p className="text-xs text-muted-foreground">
            {t("certificateHelp")}
          </p>
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending || uploading}>
            {tCommon("cancel")}
          </Button>
          <Button
            disabled={!file || mutation.isPending || uploading}
            onClick={() => mutation.mutate()}
          >
            {uploading ? (
              <><RefreshCw className="mr-2 h-3 w-3 animate-spin" /> {t("uploading")}</>
            ) : mutation.isPending ? (
              <><RefreshCw className="mr-2 h-3 w-3 animate-spin" /> {t("submitting")}</>
            ) : (
              t("submitCertificate")
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}

function DestructionSection() {
  const t = useTranslations("inventory")
  const { accessToken, isHydrated } = useAuthStore()
  const queryClient = useQueryClient()
  const [selectedBatch, setSelectedBatch] = useState<StockLedgerRow | null>(null)
  const [uploadTarget, setUploadTarget] = useState<DestructionRequest | null>(null)
  const [statusFilter, setStatusFilter] = useState<DestructionStatus | "ALL">("ALL")

  const stock = useQuery<StockLedgerRow[]>({
    queryKey: ["stock-ledger"],
    queryFn: () => apiGet("/v1/inventory/stock"),
    enabled: isHydrated && !!accessToken,
  })

  const requests = useQuery<DestructionRequest[]>({
    queryKey: ["destruction-requests", statusFilter],
    queryFn: () => {
      const params = statusFilter !== "ALL" ? `?status=${statusFilter}` : ""
      return apiGet(`/v1/inventory/destruction-requests${params}`)
    },
    enabled: isHydrated && !!accessToken,
  })

  const cancelMutation = useMutation({
    mutationFn: (id: string) =>
      api.patch(`/v1/inventory/destruction-requests/${id}/cancel`, {}),
    onSuccess: () => {
      toast.success(t("destructionCancelled"))
      queryClient.invalidateQueries({ queryKey: ["destruction-requests"] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const expiredStock = (stock.data ?? []).filter(
    (r) => r.is_expired && r.qty_in_hand > 0
  )

  return (
    <div className="space-y-5">
      {selectedBatch && (
        <RequestDestructionModal
          batch={selectedBatch}
          onClose={() => setSelectedBatch(null)}
        />
      )}
      {uploadTarget && (
        <UploadCertModal
          request={uploadTarget}
          onClose={() => setUploadTarget(null)}
        />
      )}

      {/* Expired stock that can be marked for destruction */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Flame className="h-4 w-4 text-destructive" />
            {t("expiredStockTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {stock.isLoading ? (
            <div className="flex justify-center py-8">
              <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : expiredStock.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">
              {t("noExpiredStock")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-slate-50">
                  <tr>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">{t("drug")}</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">{t("batch")}</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">{t("expiredOn")}</th>
                    <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">{t("inHand")}</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {expiredStock.map((r) => {
                    const status = expiryStatus(r.expiry_date)
                    return (
                    <tr key={r.ledger_id} className={expiryRowClass(status)}>
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{r.drug_generic_name}</div>
                        <div className="text-xs text-muted-foreground">{r.drug_code} · {t("scheduleShort", { schedule: r.drug_schedule })}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs">{r.batch_no}</td>
                      <td className={`px-4 py-2.5 text-xs ${expiryTextClass(status)}`}>
                        {fmtDate(r.expiry_date)}
                        <ExpiryBadge date={r.expiry_date} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium">
                        {packsOf(r.qty_in_hand, r.pack_size)} {t("packs")}
                        <div className="text-xs font-normal text-muted-foreground">
                          {r.qty_in_hand} {t("units")}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs border-destructive text-destructive hover:bg-red-50"
                          onClick={() => setSelectedBatch(r)}
                        >
                          <Flame className="h-3 w-3 mr-1" /> {t("requestDestruction")}
                        </Button>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Destruction request history */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm">{t("destructionRequests")}</CardTitle>
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as DestructionStatus | "ALL")}
            >
              <SelectTrigger className="h-8 w-[160px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{t("all")}</SelectItem>
                <SelectItem value="PENDING">{t("pendingReview")}</SelectItem>
                <SelectItem value="APPROVED">{t("phase1Approved")}</SelectItem>
                <SelectItem value="DOC_PENDING">{t("certUnderReview")}</SelectItem>
                <SelectItem value="COMPLETED">{t("completed")}</SelectItem>
                <SelectItem value="REJECTED">{t("rejected")}</SelectItem>
                <SelectItem value="CANCELLED">{t("cancelled")}</SelectItem>
                <SelectItem value="DOC_REJECTED">{t("certRejected")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {requests.isLoading ? (
            <div className="flex justify-center py-8">
              <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : (requests.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">{t("noDestructionRequests")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-slate-50">
                  <tr>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">{t("drugBatch")}</th>
                    <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">{t("quantityShort")}</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">{t("reason")}</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">{t("status")}</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">{t("requested")}</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(requests.data ?? []).map((r) => (
                    <tr key={r.destruction_id} className="hover:bg-slate-50 align-top">
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{r.drug_generic_name ?? "—"}</div>
                        <div className="text-xs text-muted-foreground font-mono">{r.batch_no ?? r.drug_code}</div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium">
                        {packsOf(r.qty_to_destroy, r.pack_size)} {t("packs")}
                        <div className="text-xs font-normal text-muted-foreground">
                          {r.qty_to_destroy} {t("units")}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-xs max-w-[160px] truncate" title={r.reason}>{r.reason}</td>
                      <td className="px-4 py-2.5 min-w-[160px]">
                        <DestructionStatusBadge status={r.status} />
                        {r.phase1_review_notes && (
                          <p className="text-xs text-muted-foreground mt-0.5 max-w-[200px]">
                            {t("phase1Notes", { notes: r.phase1_review_notes })}
                          </p>
                        )}
                        {r.phase2_review_notes && (
                          <p className="text-xs text-red-700 mt-0.5 max-w-[200px]">
                            {t("phase2Notes", { notes: r.phase2_review_notes })}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-muted-foreground whitespace-nowrap">
                        {fmtDate(r.requested_at)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex gap-1.5 justify-end">
                          {/* Phase 1 approved or cert rejected → upload cert */}
                          {(r.status === "APPROVED" || r.status === "DOC_REJECTED") && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => setUploadTarget(r)}
                            >
                              {t("uploadCert")}
                            </Button>
                          )}
                          {/* PENDING → can cancel */}
                          {r.status === "PENDING" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs text-muted-foreground"
                              disabled={cancelMutation.isPending}
                              onClick={() => cancelMutation.mutate(r.destruction_id)}
                            >
                              <Ban className="h-3 w-3 mr-1" /> {t("cancel")}
                            </Button>
                          )}
                        </div>
                      </td>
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
  const t = useTranslations("inventory")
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
              {t("nothingToShow")}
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
  const t = useTranslations("inventory")
  const isReceiver = txn.to_node_id === callerNodeId
  const isSender = txn.from_node_id === callerNodeId
  const isInitiated = txn.status === "INITIATED"

  const accept = useMutation({
    mutationFn: () => inventoryApi.accept(txn.txn_id),
    onSuccess: () => {
      toast.success(t("acceptedStockCredited"))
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
      toast.success(t("rejectedStockReverted"))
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
      toast.success(t("cancelledStockReturned"))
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
              {txn.txn_type === "RETURN" ? t("return") : t("dispatchLabel")} ·{" "}
              {t("packQuantity", { packs: packsOf(txn.qty, txn.pack_size), units: txn.qty })}
            </span>
            <StatusPill status={txn.status} />
            {txn.drug_generic_name && (
              <span className="text-xs text-muted-foreground">
                · {txn.drug_generic_name}
              </span>
            )}
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            <span className="font-mono">{txn.batch_no ?? "—"}</span> · {t("from")}{" "}
            <b>{txn.from_trade_name ?? txn.from_ufid ?? txn.from_node_id}</b>{" "}
            → {t("to")} <b>{txn.to_trade_name ?? txn.to_ufid ?? txn.to_node_id}</b>
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">
            {t("invoice")} {txn.invoice_no} · {fmtDate(txn.invoice_date)} · {t("logged")}{" "}
            {fmtDate(txn.logged_at)}
          </div>
          {(txn.vehicle_no || txn.logistics_partner) && (
            <div className="text-xs text-muted-foreground mt-0.5">
              {t("transport")} {txn.logistics_partner ?? "—"}
              {txn.vehicle_no ? ` · ${t("vehicleValue", { number: txn.vehicle_no })}` : ""}
              {txn.logistics_phone ? ` · ${txn.logistics_phone}` : ""}
            </div>
          )}
          {txn.payment_mode && (
            <div className="text-xs text-muted-foreground mt-0.5">
              {t("payment")}: {paymentModeLabel(txn.payment_mode)} · {txn.payment_reference ?? "—"}
            </div>
          )}
          {txn.latest_acknowledgement?.reason_code && (
            <div className="text-xs text-muted-foreground mt-1">
              <b>{t("reasonLabel")}</b>{" "}
              {{
                NEVER_RECEIVED: t("ackNeverReceived"), DAMAGED: t("ackDamaged"), WRONG_BATCH: t("ackWrongBatch"),
                WRONG_QTY: t("ackWrongQuantity"), EXPIRED: t("ackExpired"), DUPLICATE: t("ackDuplicate"),
                DATA_ENTRY_ERROR: t("ackDataError"), OTHER: t("other"),
              }[txn.latest_acknowledgement.reason_code]}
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
                  {t("accept")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReasonOpen("reject")}
                  className="gap-1"
                >
                  <XCircle className="h-3.5 w-3.5 text-red-600" />
                  {t("reject")}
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
                {t("cancel")}
              </Button>
            )}
          </div>
        )}
      </div>

      {reasonOpen && (
        <div className="mt-3 rounded-md border bg-slate-50 p-3 space-y-2">
          <Label className="text-xs">{t("reason")}</Label>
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
                  {{
                    NEVER_RECEIVED: t("ackNeverReceived"), DAMAGED: t("ackDamaged"), WRONG_BATCH: t("ackWrongBatch"),
                    WRONG_QTY: t("ackWrongQuantity"), EXPIRED: t("ackExpired"), DUPLICATE: t("ackDuplicate"),
                    DATA_ENTRY_ERROR: t("ackDataError"), OTHER: t("other"),
                  }[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Textarea
            placeholder={t("addNote")}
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
              {t("close")}
            </Button>
            <Button
              size="sm"
              variant={reasonOpen === "reject" ? "destructive" : "secondary"}
              onClick={() =>
                reasonOpen === "reject" ? reject.mutate() : cancel.mutate()
              }
              disabled={reject.isPending || cancel.isPending}
            >
              {reasonOpen === "reject" ? t("confirmReject") : t("confirmCancel")}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── New dispatch form (manufacturer) ────────────────────────────────────

function NewDispatchForm({ refetch }: { refetch: () => void }) {
  const t = useTranslations("inventory")
  const tCommon = useTranslations("common")
  const tRoles = useTranslations("roles")
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    to_ufid: "",
    batch_id: "",
    num_packs: "",
    invoice_no: "",
    invoice_date: new Date().toISOString().slice(0, 10),
    challan_ref: "",
    vehicle_no: "",
    logistics_partner: "",
    logistics_phone: "",
    reason_note: "",
    payment_mode: DEFAULT_PAYMENT_MODE as string,
    payment_reference: "",
    cheque_no: "",
  })
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null)
  const [ewayFile, setEwayFile] = useState<File | null>(null)
  const [paymentProofFile, setPaymentProofFile] = useState<File | null>(null)
  const [chequeImageFile, setChequeImageFile] = useState<File | null>(null)

  const { data: profile } = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
  })
  const isManufacturer = profile?.node_type === "MANUFACTURER"
  // What this node may dispatch to (mirrors backend SUPPLY_EDGES) — for labels.
  const destHint =
    profile?.node_type === "MANUFACTURER"
      ? t("destCfWholesaler")
      : profile?.node_type === "CF_AGENT"
        ? t("destWholesalerRetailer")
        : profile?.node_type === "WHOLESALER"
          ? t("destRetailer")
          : profile?.node_type === "RETAILER"
            ? t("destFacilities")
            : t("destDownstream")

  // Manufacturers dispatch their own production batches; resellers (C&F,
  // wholesaler) dispatch whatever they hold in their ledger.
  const batches = useQuery<BatchSummary[]>({
    queryKey: ["inventory", "batches"],
    queryFn: () => inventoryApi.listBatches(),
    enabled: open && isManufacturer,
  })
  const stock = useQuery<StockLedgerRow[]>({
    queryKey: ["inventory", "stock"],
    queryFn: () => inventoryApi.getStock(),
    enabled: open && !isManufacturer,
  })
  // Normalise both sources to the few fields the form needs.
  const batchOptions: {
    batch_id: string
    batch_no: string
    drug_generic_name: string | null
    qty_in_hand: number
    pack_size: number
  }[] = isManufacturer
    ? (batches.data ?? [])
    : (stock.data ?? [])

  // Destination quick-pick: manufacturers send to C&F agents; everyone can
  // search approved firms by name for the rest (server validates the edge).
  const approvedAgents = useQuery({
    queryKey: ["cf-agents", "approved"],
    queryFn: () => inventoryApi.listApprovedCfAgents(),
    enabled: open && isManufacturer,
  })
  const [nameQuery, setNameQuery] = useState("")
  // Search all approved firms; the server validates the supply edge on submit.
  const nameSearch = useQuery({
    queryKey: ["inventory", "firm-search", "dispatch-dest", nameQuery.trim()],
    queryFn: () => inventoryApi.searchFirms(nameQuery.trim()),
    enabled: open && nameQuery.trim().length >= 2,
    staleTime: 30_000,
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
      num_packs: "",
      invoice_no: "",
      invoice_date: new Date().toISOString().slice(0, 10),
      challan_ref: "",
      vehicle_no: "",
      logistics_partner: "",
      logistics_phone: "",
      reason_note: "",
      payment_mode: DEFAULT_PAYMENT_MODE as string,
      payment_reference: "",
      cheque_no: "",
    })
    setInvoiceFile(null)
    setEwayFile(null)
    setPaymentProofFile(null)
    setChequeImageFile(null)
  }

  const tPreview = useTranslations("inventory.preview")
  const dispatchBody = () => ({
    to_ufid: form.to_ufid.trim(),
    batch_id: form.batch_id,
    num_packs: Number(form.num_packs),
    invoice_no: form.invoice_no.trim(),
    invoice_date: form.invoice_date,
    challan_ref: form.challan_ref.trim() || null,
    vehicle_no: form.vehicle_no.trim(),
    logistics_partner: form.logistics_partner.trim(),
    logistics_phone: form.logistics_phone.trim() || null,
    reason_note: form.reason_note.trim() || null,
    payment_mode: form.payment_mode,
    payment_reference: form.payment_reference.trim(),
    cheque_no: isChequePayment(form.payment_mode) ? form.cheque_no.trim() : null,
  })
  const preview = useTransactionPreview({
    validate: () => inventoryApi.validateDispatch(dispatchBody()),
    submit: async (step) => {
      if (!invoiceFile || !paymentProofFile) throw new Error(t("paymentProofRequired"))
      const needsCheque = isChequePayment(form.payment_mode)
      if (needsCheque && !chequeImageFile) throw new Error(t("chequeRequired"))
      step("uploading")
      const [invoiceKey, ewayKey, paymentProofKey, chequeKey] = await Promise.all([
        uploadTxnDoc(invoiceFile, "invoice"),
        ewayFile ? uploadTxnDoc(ewayFile, "eway_bill") : Promise.resolve(null),
        uploadTxnDoc(paymentProofFile, "payment_proof"),
        needsCheque && chequeImageFile
          ? uploadTxnDoc(chequeImageFile, "cheque_image")
          : Promise.resolve(null),
      ])
      step("saving")
      return inventoryApi.dispatchOutward({
        ...dispatchBody(),
        invoice_doc_s3_key: invoiceKey,
        eway_bill_s3_key: ewayKey,
        payment_proof_s3_key: paymentProofKey,
        cheque_image_s3_key: chequeKey,
      })
    },
    onSaved: () => {
      toast.success(t("dispatchLogged"))
      setOpen(false)
      resetForm()
      qc.invalidateQueries({ queryKey: ["inventory"] })
      refetch()
    },
  })

  const selectedBatch = batchOptions.find((b) => b.batch_id === form.batch_id)
  const availablePacks = selectedBatch
    ? packsOf(selectedBatch.qty_in_hand, selectedBatch.pack_size)
    : 0
  const formValid =
    form.to_ufid.trim() &&
    form.batch_id &&
    Number(form.num_packs) > 0 &&
    form.invoice_no.trim() &&
    form.invoice_date &&
    form.vehicle_no.trim() &&
    form.logistics_partner.trim() &&
    invoiceFile &&
    form.payment_reference.trim() &&
    paymentProofFile &&
    (!isChequePayment(form.payment_mode) || (form.cheque_no.trim() && chequeImageFile)) &&
    (selectedBatch ? availablePacks >= Number(form.num_packs) : true)

  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)} className="gap-1">
        <PlusCircle className="h-3.5 w-3.5" />
        {t("newDispatch")}
      </Button>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("newDispatch")}</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label>{t("destination", { hint: destHint })}</Label>
          {/* Manufacturer: quick-pick from approved C&F agents */}
          {isManufacturer && (approvedAgents.data?.length ?? 0) > 0 && (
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
          {/* Search any approved destination by name */}
          <Input
            value={nameQuery}
            onChange={(e) => setNameQuery(e.target.value)}
            placeholder={t("searchFirm")}
            className="mb-1.5"
          />
          {(nameSearch.data?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1 mb-1.5">
              {nameSearch.data!.map((a) => (
                <button
                  key={a.node_id}
                  type="button"
                  onClick={() => { setForm({ ...form, to_ufid: a.ufid ?? "" }); setNameQuery("") }}
                  className="text-xs px-2 py-0.5 rounded border bg-white text-slate-700 border-slate-300 hover:border-slate-500 transition-colors"
                >
                  {a.trade_name} · {tRoles(a.node_type)}
                </button>
              ))}
            </div>
          )}
          <Input
            data-field="to_ufid"
            value={form.to_ufid}
            onChange={(e) => setForm({ ...form, to_ufid: e.target.value })}
            placeholder="UFID"
          />
          {lookup.data && (
            <p className="text-xs text-green-700 mt-1">
              ✓ {lookup.data.trade_name} · {lookup.data.district}
            </p>
          )}
          {lookup.isError && form.to_ufid.length > 4 && (
            <p className="text-xs text-red-700 mt-1">{t("noFirmUfid")}</p>
          )}
        </div>
        <div>
          <Label>{t("batch")}</Label>
          <Select
            value={form.batch_id}
            onValueChange={(v) => setForm({ ...form, batch_id: v })}
          >
            <SelectTrigger data-field="batch_id">
              <SelectValue placeholder={t("selectBatch")} />
            </SelectTrigger>
            <SelectContent>
              {batchOptions
                .filter((b) => b.qty_in_hand > 0)
                .map((b) => (
                  <SelectItem key={b.batch_id} value={b.batch_id}>
                    {b.batch_no} — {b.drug_generic_name} ·{" "}
                    {t("packsAvailable", { count: packsOf(b.qty_in_hand, b.pack_size) })}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>{t("numberOfPacks")}</Label>
          <Input
            data-field="num_packs"
            type="number"
            min={1}
            value={form.num_packs}
            onChange={(e) => setForm({ ...form, num_packs: e.target.value })}
          />
          {selectedBatch && (
            <p className="text-xs text-muted-foreground mt-1">
              {t("availablePackDetails", { packs: availablePacks, size: selectedBatch.pack_size })}
              {Number(form.num_packs) > 0 &&
                ` · ${t("dispatchingUnits", { count: Number(form.num_packs) * selectedBatch.pack_size })}`}
            </p>
          )}
          {selectedBatch && Number(form.num_packs) > availablePacks && (
            <p className="text-xs text-red-700 mt-1">
              {t("exceedsAvailable", { count: availablePacks })}
            </p>
          )}
        </div>
        <div>
          <Label>{t("invoiceNumber")}</Label>
          <Input
            data-field="invoice_no"
            value={form.invoice_no}
            onChange={(e) => setForm({ ...form, invoice_no: e.target.value })}
          />
        </div>
        <div>
          <Label>{t("invoiceDate")}</Label>
          <Input
            data-field="invoice_date"
            type="date"
            value={form.invoice_date}
            onChange={(e) => setForm({ ...form, invoice_date: e.target.value })}
          />
        </div>
        <div>
          <Label>{t("challanOptional")}</Label>
          <Input
            data-field="challan_ref"
            value={form.challan_ref}
            onChange={(e) => setForm({ ...form, challan_ref: e.target.value })}
          />
        </div>
        <div>
          <Label>{t("vehicleNumber")}</Label>
          <Input
            data-field="vehicle_no"
            value={form.vehicle_no}
            onChange={(e) => setForm({ ...form, vehicle_no: e.target.value })}
            placeholder={t("vehiclePlaceholder")}
          />
        </div>
        <div>
          <Label>{t("logisticsPartner")}</Label>
          <Input
            data-field="logistics_partner"
            value={form.logistics_partner}
            onChange={(e) => setForm({ ...form, logistics_partner: e.target.value })}
            placeholder={t("logisticsPlaceholder")}
          />
        </div>
        <div>
          <Label>{t("logisticsPhone")}</Label>
          <Input
            data-field="logistics_phone"
            value={form.logistics_phone}
            onChange={(e) => setForm({ ...form, logistics_phone: e.target.value })}
            placeholder={t("phonePlaceholder")}
          />
        </div>
        <div>
          <Label>{t("paymentMode")}</Label>
          <select
            data-field="payment_mode"
            className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
            value={form.payment_mode}
            onChange={(e) => {
              const payment_mode = e.target.value
              // Cheque details belong to a cheque payment only.
              setForm({ ...form, payment_mode, cheque_no: isChequePayment(payment_mode) ? form.cheque_no : "" })
              if (!isChequePayment(payment_mode)) setChequeImageFile(null)
            }}
          >
            {PAYMENT_MODES.map((value) => <option key={value} value={value}>{paymentModeLabel(value)}</option>)}
          </select>
        </div>
        <div>
          <Label>{t("paymentReference")}</Label>
          <Input data-field="payment_reference" value={form.payment_reference} onChange={(e) => setForm({ ...form, payment_reference: e.target.value })} placeholder={t("paymentReferencePlaceholder")} />
        </div>
        {isChequePayment(form.payment_mode) && (
          <>
            <div>
              <Label>{t("chequeNumber")}</Label>
              <Input
                data-field="cheque_no"
                value={form.cheque_no}
                onChange={(e) => setForm({ ...form, cheque_no: e.target.value })}
                placeholder={t("chequeNumberPlaceholder")}
              />
            </div>
            <div>
              <Label>{t("chequePhoto")}</Label>
              <input
                data-field="cheque_image_s3_key"
                type="file"
                accept="application/pdf,image/jpeg,image/jpg,image/png"
                className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer"
                onChange={(e) => setChequeImageFile(e.target.files?.[0] ?? null)}
              />
              {chequeImageFile && <p className="text-xs text-green-700 mt-1">✓ {chequeImageFile.name}</p>}
            </div>
          </>
        )}
        <div>
          <Label>
            {t("invoiceDocument")} <span className="text-red-500">*</span>
          </Label>
          <input
            data-field="invoice_doc_s3_key"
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
          <Label>{t("ewayOptional")}</Label>
          <input
            data-field="eway_bill_s3_key"
            type="file"
            accept="application/pdf,image/jpeg,image/jpg,image/png"
            className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer"
            onChange={(e) => setEwayFile(e.target.files?.[0] ?? null)}
          />
          {ewayFile && (
            <p className="text-xs text-green-700 mt-1">✓ {ewayFile.name}</p>
          )}
          <p className="text-xs text-muted-foreground mt-1">
            {t("ewayNotRequired")}
          </p>
        </div>
        <div>
          <Label>{t("paymentProof")} <span className="text-red-500">*</span></Label>
          <input data-field="payment_proof_s3_key" type="file" accept="application/pdf,image/jpeg,image/jpg,image/png" className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer" onChange={(e) => setPaymentProofFile(e.target.files?.[0] ?? null)} />
          {paymentProofFile && <p className="text-xs text-green-700 mt-1">✓ {paymentProofFile.name}</p>}
        </div>
        <div className="md:col-span-2">
          <Label>{t("noteOptional")}</Label>
          <Textarea
            data-field="reason_note"
            value={form.reason_note}
            onChange={(e) => setForm({ ...form, reason_note: e.target.value })}
          />
        </div>
        <div className="md:col-span-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => { setOpen(false); resetForm() }} disabled={preview.saving}>
            {tCommon("cancel")}
          </Button>
          <Button
            onClick={preview.openPreview}
            disabled={!formValid || preview.open}
          >
            {tPreview("preview")}
          </Button>
        </div>
        {preview.open && (
          <TransferPreview
            preview={preview}
            kind="dispatch"
            sender={profile}
            receiverFallback={lookup.data}
            batchFallback={selectedBatch}
            form={{ ...form, num_packs: Number(form.num_packs) }}
            files={[
              { label: tPreview("invoiceDoc"), file: invoiceFile },
              { label: tPreview("ewayDoc"), file: ewayFile },
              { label: tPreview("paymentProof"), file: paymentProofFile },
              ...(isChequePayment(form.payment_mode)
                ? [{ label: tPreview("chequeImage"), file: chequeImageFile }]
                : []),
            ]}
            localWarnings={ewayFile ? [] : [{ code: "NO_EWAY_BILL", message: tPreview("noEwayBill") }]}
          />
        )}
      </CardContent>
    </Card>
  )
}

// ─── New return form (C&F) ───────────────────────────────────────────────

function NewReturnForm({ refetch }: { refetch: () => void }) {
  const t = useTranslations("inventory")
  const tCommon = useTranslations("common")
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    to_ufid: "",
    batch_id: "",
    num_packs: "",
    invoice_no: "",
    invoice_date: new Date().toISOString().slice(0, 10),
    vehicle_no: "",
    logistics_partner: "",
    logistics_phone: "",
    return_reason_code: "OTHER" as ReturnReasonCode,
    reason_note: "",
    payment_mode: DEFAULT_PAYMENT_MODE as string,
    payment_reference: "",
    cheque_no: "",
  })
  const [nameQuery, setNameQuery] = useState("")
  const [paymentProofFile, setPaymentProofFile] = useState<File | null>(null)
  const [chequeImageFile, setChequeImageFile] = useState<File | null>(null)

  const { data: profile } = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
  })
  // Who a node may return to (reverse of the supply edges):
  //   C&F → manufacturer; wholesaler → C&F or manufacturer.
  // A single-type search covers C&F; wholesalers search all approved firms
  // and the server validates the edge on submit.
  const returnDestType =
    profile?.node_type === "CF_AGENT" ? "MANUFACTURER" : undefined
  const destinationLabel = returnDestType === "MANUFACTURER" ? t("manufacturer") : t("supplier")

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

  const nameSearch = useQuery({
    queryKey: ["inventory", "firm-search", "return-dest", returnDestType ?? "ANY", nameQuery.trim()],
    queryFn: () => inventoryApi.searchFirms(nameQuery.trim(), returnDestType),
    enabled: open && nameQuery.trim().length >= 2,
    staleTime: 30_000,
  })

  const tPreview = useTranslations("inventory.preview")
  const resetForm = () => {
    setForm({
      to_ufid: "",
      batch_id: "",
      num_packs: "",
      invoice_no: "",
      invoice_date: new Date().toISOString().slice(0, 10),
      vehicle_no: "",
      logistics_partner: "",
      logistics_phone: "",
      return_reason_code: "OTHER",
      reason_note: "",
      payment_mode: DEFAULT_PAYMENT_MODE as string,
      payment_reference: "",
      cheque_no: "",
    })
    setPaymentProofFile(null)
    setChequeImageFile(null)
    setNameQuery("")
  }
  const returnBody = () => ({
    to_ufid: form.to_ufid.trim(),
    batch_id: form.batch_id,
    num_packs: Number(form.num_packs),
    invoice_no: form.invoice_no.trim(),
    invoice_date: form.invoice_date,
    vehicle_no: form.vehicle_no.trim(),
    logistics_partner: form.logistics_partner.trim(),
    logistics_phone: form.logistics_phone.trim() || null,
    return_reason_code: form.return_reason_code,
    reason_note: form.reason_note.trim() || null,
    payment_mode: form.payment_mode,
    payment_reference: form.payment_reference.trim(),
    cheque_no: isChequePayment(form.payment_mode) ? form.cheque_no.trim() : null,
  })
  const preview = useTransactionPreview({
    validate: () => inventoryApi.validateReturn(returnBody()),
    submit: async (step) => {
      if (!paymentProofFile) throw new Error(t("paymentProofRequired"))
      const needsCheque = isChequePayment(form.payment_mode)
      if (needsCheque && !chequeImageFile) throw new Error(t("chequeRequired"))
      step("uploading")
      const [paymentProofKey, chequeKey] = await Promise.all([
        uploadTxnDoc(paymentProofFile, "payment_proof"),
        needsCheque && chequeImageFile
          ? uploadTxnDoc(chequeImageFile, "cheque_image")
          : Promise.resolve(null),
      ])
      step("saving")
      return inventoryApi.initiateReturn({
        ...returnBody(),
        payment_proof_s3_key: paymentProofKey,
        cheque_image_s3_key: chequeKey,
      })
    },
    onSaved: () => {
      toast.success(t("returnLogged"))
      setOpen(false)
      resetForm()
      qc.invalidateQueries({ queryKey: ["inventory"] })
      refetch()
    },
  })

  const selectedRow = stock.data?.find((r) => r.batch_id === form.batch_id)
  const availablePacks = selectedRow
    ? packsOf(selectedRow.qty_in_hand, selectedRow.pack_size)
    : 0
  const formValid =
    form.to_ufid.trim() &&
    form.batch_id &&
    Number(form.num_packs) > 0 &&
    form.invoice_no.trim() &&
    form.invoice_date &&
    form.vehicle_no.trim() &&
    form.logistics_partner.trim() &&
    form.payment_reference.trim() &&
    paymentProofFile &&
    (!isChequePayment(form.payment_mode) || (form.cheque_no.trim() && chequeImageFile)) &&
    (selectedRow ? availablePacks >= Number(form.num_packs) : true)

  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)} className="gap-1">
        <PlusCircle className="h-3.5 w-3.5" />
        {t("newReturn")}
      </Button>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("returnStock", { destination: destinationLabel })}</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label>{t("destinationUfid", { destination: destinationLabel })}</Label>
          <Input
            data-field="to_ufid"
            value={form.to_ufid}
            onChange={(e) => setForm({ ...form, to_ufid: e.target.value })}
            placeholder="UFID"
          />
          {lookup.data && (
            <p className="text-xs text-green-700 mt-1">
              ✓ {lookup.data.trade_name} · {lookup.data.district}
            </p>
          )}
          {lookup.isError && form.to_ufid.length > 4 && (
            <p className="text-xs text-red-700 mt-1">{t("noFirmFound")}</p>
          )}
        </div>
        <div>
          <Label>{t("searchByName")}</Label>
          <div className="relative">
            <Input
              value={nameQuery}
              onChange={(e) => setNameQuery(e.target.value)}
              placeholder={t("startTypingDestination", { destination: destinationLabel })}
            />
            {nameQuery.trim().length >= 2 && (nameSearch.data?.length ?? 0) > 0 && (
              <div className="absolute z-10 mt-1 w-full max-h-56 overflow-auto rounded-md border bg-white shadow-sm">
                {nameSearch.data!.map((f) => (
                  <button
                    type="button"
                    key={f.node_id}
                    onClick={() => {
                      setForm({ ...form, to_ufid: f.ufid ?? "" })
                      setNameQuery(f.trade_name)
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 flex flex-col"
                  >
                    <span className="font-medium truncate">{f.trade_name}</span>
                    <span className="text-[11px] text-muted-foreground truncate">
                      {f.ufid ?? "—"} · {f.district}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {nameQuery.trim().length >= 2 &&
              !nameSearch.isFetching &&
              (nameSearch.data?.length ?? 0) === 0 && (
                <p className="text-xs text-muted-foreground mt-1">
                  {t("noDestinationMatches", { destination: destinationLabel, query: nameQuery.trim() })}
                </p>
              )}
          </div>
        </div>
      </div>
        <div>
          <Label>{t("batchFromStock")}</Label>
          <Select
            value={form.batch_id}
            onValueChange={(v) => setForm({ ...form, batch_id: v })}
          >
            <SelectTrigger data-field="batch_id">
              <SelectValue placeholder={t("selectBatch")} />
            </SelectTrigger>
            <SelectContent>
              {(stock.data ?? [])
                .filter((r) => r.qty_in_hand > 0)
                .map((r) => (
                  <SelectItem key={r.batch_id} value={r.batch_id}>
                    {r.batch_no} — {r.drug_generic_name} ·{" "}
                    {t("packsAvailable", { count: packsOf(r.qty_in_hand, r.pack_size) })}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>{t("numberOfPacks")}</Label>
          <Input
            data-field="num_packs"
            type="number"
            min={1}
            value={form.num_packs}
            onChange={(e) => setForm({ ...form, num_packs: e.target.value })}
          />
          {selectedRow && (
            <p className="text-xs text-muted-foreground mt-1">
              {t("availablePackDetails", { packs: availablePacks, size: selectedRow.pack_size })}
              {Number(form.num_packs) > 0 &&
                ` · ${t("returningUnits", { count: Number(form.num_packs) * selectedRow.pack_size })}`}
            </p>
          )}
          {selectedRow && Number(form.num_packs) > availablePacks && (
            <p className="text-xs text-red-700 mt-1">
              {t("exceedsAvailable", { count: availablePacks })}
            </p>
          )}
        </div>
        <div>
          <Label>{t("reason")}</Label>
          <Select
            value={form.return_reason_code}
            onValueChange={(v) =>
              setForm({ ...form, return_reason_code: v as ReturnReasonCode })
            }
          >
            <SelectTrigger data-field="return_reason_code">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(RETURN_REASON_LABELS) as ReturnReasonCode[]).map(
                (c) => (
                  <SelectItem key={c} value={c}>
                    {returnReasonLabel(t, c)}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>{t("returnReference")}</Label>
          <Input
            data-field="invoice_no"
            value={form.invoice_no}
            onChange={(e) => setForm({ ...form, invoice_no: e.target.value })}
          />
        </div>
        <div>
          <Label>{t("date")}</Label>
          <Input
            data-field="invoice_date"
            type="date"
            value={form.invoice_date}
            onChange={(e) =>
              setForm({ ...form, invoice_date: e.target.value })
            }
          />
        </div>
        <div>
          <Label>{t("vehicleNumber")}</Label>
          <Input
            data-field="vehicle_no"
            value={form.vehicle_no}
            onChange={(e) => setForm({ ...form, vehicle_no: e.target.value })}
            placeholder={t("vehiclePlaceholder")}
          />
        </div>
        <div>
          <Label>{t("logisticsPartner")}</Label>
          <Input
            data-field="logistics_partner"
            value={form.logistics_partner}
            onChange={(e) => setForm({ ...form, logistics_partner: e.target.value })}
            placeholder={t("logisticsPlaceholder")}
          />
        </div>
        <div>
          <Label>{t("logisticsPhone")}</Label>
          <Input
            data-field="logistics_phone"
            value={form.logistics_phone}
            onChange={(e) => setForm({ ...form, logistics_phone: e.target.value })}
            placeholder={t("phonePlaceholder")}
          />
        </div>
        <div>
          <Label>{t("paymentMode")}</Label>
          <select
            data-field="payment_mode"
            className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
            value={form.payment_mode}
            onChange={(e) => {
              const payment_mode = e.target.value
              // Cheque details belong to a cheque payment only.
              setForm({ ...form, payment_mode, cheque_no: isChequePayment(payment_mode) ? form.cheque_no : "" })
              if (!isChequePayment(payment_mode)) setChequeImageFile(null)
            }}
          >
            {PAYMENT_MODES.map((value) => <option key={value} value={value}>{paymentModeLabel(value)}</option>)}
          </select>
        </div>
        <div>
          <Label>{t("paymentReference")}</Label>
          <Input data-field="payment_reference" value={form.payment_reference} onChange={(e) => setForm({ ...form, payment_reference: e.target.value })} placeholder={t("paymentReferencePlaceholder")} />
        </div>
        {isChequePayment(form.payment_mode) && (
          <>
            <div>
              <Label>{t("chequeNumber")}</Label>
              <Input
                data-field="cheque_no"
                value={form.cheque_no}
                onChange={(e) => setForm({ ...form, cheque_no: e.target.value })}
                placeholder={t("chequeNumberPlaceholder")}
              />
            </div>
            <div>
              <Label>{t("chequePhoto")}</Label>
              <input
                data-field="cheque_image_s3_key"
                type="file"
                accept="application/pdf,image/jpeg,image/jpg,image/png"
                className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer"
                onChange={(e) => setChequeImageFile(e.target.files?.[0] ?? null)}
              />
              {chequeImageFile && <p className="text-xs text-green-700 mt-1">✓ {chequeImageFile.name}</p>}
            </div>
          </>
        )}
        <div>
          <Label>{t("paymentProof")} <span className="text-red-500">*</span></Label>
          <input data-field="payment_proof_s3_key" type="file" accept="application/pdf,image/jpeg,image/jpg,image/png" className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer" onChange={(e) => setPaymentProofFile(e.target.files?.[0] ?? null)} />
          {paymentProofFile && <p className="text-xs text-green-700 mt-1">✓ {paymentProofFile.name}</p>}
        </div>
        <div className="md:col-span-2">
          <Label>{t("noteOptional")}</Label>
          <Textarea
            data-field="reason_note"
            value={form.reason_note}
            onChange={(e) => setForm({ ...form, reason_note: e.target.value })}
          />
        </div>
        <div className="md:col-span-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => { setOpen(false); resetForm() }} disabled={preview.saving}>
            {tCommon("cancel")}
          </Button>
          <Button
            onClick={preview.openPreview}
            disabled={!formValid || preview.open}
          >
            {tPreview("preview")}
          </Button>
        </div>
        {preview.open && (
          <TransferPreview
            preview={preview}
            kind="return"
            sender={profile}
            receiverFallback={lookup.data}
            batchFallback={selectedRow}
            form={{ ...form, num_packs: Number(form.num_packs) }}
            reasonLabel={returnReasonLabel(t, form.return_reason_code)}
            files={[
              { label: tPreview("paymentProof"), file: paymentProofFile },
              ...(isChequePayment(form.payment_mode)
                ? [{ label: tPreview("chequeImage"), file: chequeImageFile }]
                : []),
            ]}
          />
        )}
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
