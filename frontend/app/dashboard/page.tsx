"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Clock,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Boxes,
  ArrowLeftRight,
  FileBadge,
  Package,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  AlertOctagon,
  Inbox,
  BarChart3,
  Trash2,
  RotateCcw,
  CalendarClock,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAuthStore } from "@/store/auth";
import { apiGet } from "@/lib/api";
import { ExpiryStockSection } from "@/components/ExpiryStockSection";
import { useLocale, useTranslations } from "next-intl";
import type {
  FirmDashboard,
  FirmProfile,
  NodeStatus,
  RecentTransaction,
  TxnStatus,
  TxnType,
} from "@/types";

const TXN_STATUS_STYLE: Record<TxnStatus, string> = {
  CONFIRMED: "bg-green-100 text-green-700",
  INITIATED: "bg-blue-100 text-blue-700",
  REJECTED: "bg-red-100 text-red-700",
  CANCELLED: "bg-gray-100 text-gray-600",
};

const TXN_TYPE_STYLE: Record<TxnType, string> = {
  SALE: "bg-violet-100 text-violet-700",
  TRANSFER: "bg-sky-100 text-sky-700",
  RETURN: "bg-amber-100 text-amber-800",
  ADJUSTMENT: "bg-slate-100 text-slate-700",
};

function RecentTransactionsCard() {
  const t = useTranslations("firmDashboard");
  const tCommon = useTranslations("common");
  const tTxn = useTranslations("transactionPage");
  const tNotifications = useTranslations("notifications");
  const locale = useLocale() === "pa" ? "pa-IN" : "en-IN";
  const { data, isLoading } = useQuery<{ items: RecentTransaction[] }>({
    queryKey: ["firm-recent-txns"],
    queryFn: () => apiGet("/v1/firms/me/recent-transactions?limit=5"),
  });
  const items = data?.items ?? [];
  const timeAgo = (iso: string) => {
    const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
    if (minutes < 1) return tNotifications("justNow");
    if (minutes < 60) return tNotifications("minutesAgo", { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return tNotifications("hoursAgo", { count: hours });
    return tNotifications("daysAgo", { count: Math.floor(hours / 24) });
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="h-4 w-4 text-slate-600" />
          <CardTitle className="text-base">{t("recentTransactions")}</CardTitle>
        </div>
        <Link
          href="/dashboard/transactions"
          className="text-xs text-violet-700 hover:underline"
        >
          {t("viewAll")}
        </Link>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground py-4 text-center">
            {tCommon("loading")}
          </p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">
            {t("noTransactions")}
          </p>
        ) : (
          <div className="space-y-2.5">
            {items.map((txn) => (
              <div
                key={txn.txn_id}
                className="flex items-center gap-3 py-2 border-b border-slate-50 last:border-b-0 text-xs"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${TXN_TYPE_STYLE[txn.txn_type] ?? "bg-gray-100 text-gray-600"}`}
                    >
                      {tTxn(txn.txn_type.toLowerCase())}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${TXN_STATUS_STYLE[txn.status] ?? "bg-gray-100 text-gray-600"}`}
                    >
                      {tTxn(txn.status.toLowerCase())}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground truncate">
                      {txn.txn_id.slice(0, 8)}
                    </span>
                  </div>
                  <p className="text-slate-700 mt-1 truncate">
                    <span className="font-medium">
                      {txn.from_trade_name ?? "—"}
                    </span>
                    <span className="text-muted-foreground mx-1.5">→</span>
                    <span className="font-medium">
                      {txn.to_trade_name ?? "—"}
                    </span>
                  </p>
                  <p className="text-muted-foreground mt-0.5 truncate">
                    {txn.drug_generic_name ?? "-"} /{" "}
                    {txn.qty.toLocaleString(locale)} {tCommon("units")}
                  </p>
                </div>
                <span className="text-muted-foreground shrink-0">
                  {timeAgo(txn.logged_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function StatusBanner({
  status,
  rejectionReason,
}: {
  status: NodeStatus;
  rejectionReason?: string | null;
}) {
  const t = useTranslations("firmDashboard");
  if (status === "PENDING") {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 flex gap-4">
        <Clock className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-medium text-amber-900">
            {t("registrationPending")}
          </p>
          <p className="text-sm text-amber-700 mt-1">
            {t("registrationPendingBody")}
          </p>
        </div>
      </div>
    );
  }
  if (status === "APPROVED") {
    return (
      <div className="rounded-xl border border-green-200 bg-green-50 p-5 flex gap-4">
        <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-medium text-green-900">
            {t("registrationApproved")}
          </p>
          <p className="text-sm text-green-700 mt-1">
            {t("registrationApprovedBody")}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-5 flex gap-4">
      <XCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
      <div>
        <p className="font-medium text-red-900">{t("registrationRejected")}</p>
        {rejectionReason && (
          <p className="text-sm text-red-700 mt-1">
            <span className="font-medium">{t("reason")} </span>
            {rejectionReason}
          </p>
        )}
        {!rejectionReason && (
          <p className="text-sm text-red-700 mt-1">
            {t("registrationRejectedBody")}
          </p>
        )}
        <div className="mt-3">
          <Link href="/dashboard/reapply">
            <Button size="sm" variant="destructive">
              {t("updateReapply")}
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}

function KpiTile({
  label,
  value,
  sub,
  Icon,
  accent,
  href,
}: {
  label: string;
  value: string | number;
  sub?: React.ReactNode;
  Icon: typeof Package;
  accent: string;
  href?: string;
}) {
  const body = (
    <Card
      className={
        href ? "transition-colors hover:bg-slate-50 cursor-pointer" : undefined
      }
    >
      <CardContent className="p-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground truncate">{label}</p>
          <p className="text-2xl font-bold mt-0.5 leading-none">{value}</p>
          {sub && (
            <p className="text-[11px] text-muted-foreground mt-1.5 truncate">
              {sub}
            </p>
          )}
        </div>
        <div
          className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${accent}`}
        >
          <Icon className="w-4 h-4" />
        </div>
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

function pctDelta(curr: number, prev: number): string {
  if (curr === 0 && prev === 0) return "—";
  if (prev === 0) return "new";
  const pct = Math.round(((curr - prev) / prev) * 100);
  return (pct >= 0 ? "+" : "") + pct + "% vs prior 7d";
}

function deltaTone(curr: number, prev: number): string {
  if (curr === 0 && prev === 0) return "text-muted-foreground";
  if (prev === 0) return "text-violet-700";
  return curr >= prev ? "text-green-700" : "text-red-700";
}

function ActionTile({
  label,
  value,
  sub,
  Icon,
  accent,
  href,
  tone,
}: {
  label: string;
  value: string | number;
  sub?: React.ReactNode;
  Icon: typeof Package;
  accent: string;
  href?: string;
  tone?: "red" | "amber" | "neutral";
}) {
  const border =
    tone === "red"
      ? "border-red-200"
      : tone === "amber"
        ? "border-amber-200"
        : "";
  const body = (
    <Card className={border}>
      <CardContent className="p-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground truncate">{label}</p>
          <p className="text-xl font-bold mt-0.5 leading-none">{value}</p>
          {sub && (
            <p className="text-[11px] text-muted-foreground mt-1.5">{sub}</p>
          )}
        </div>
        <div
          className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${accent}`}
        >
          <Icon className="w-4 h-4" />
        </div>
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

function DashboardOverview({ profile }: { profile: FirmProfile }) {
  const t = useTranslations("firmDashboard");
  const tCommon = useTranslations("common");
  const locale = useLocale() === "pa" ? "pa-IN" : "en-IN";
  const { data, isLoading } = useQuery<FirmDashboard>({
    queryKey: ["firm-dashboard"],
    queryFn: () => apiGet<FirmDashboard>("/v1/firms/me/dashboard"),
  });

  if (isLoading || !data) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-10">
          <RefreshCw className="h-4 w-4 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  const expiryAccent = (() => {
    const d = data.license.days_to_expiry;
    if (d === null) return "bg-slate-100 text-slate-600";
    if (d < 0) return "bg-red-100 text-red-700";
    if (d <= 30) return "bg-red-100 text-red-700";
    if (d <= 90) return "bg-amber-100 text-amber-700";
    return "bg-green-100 text-green-700";
  })();
  const expirySub =
    data.license.days_to_expiry === null
      ? "—"
      : data.license.days_to_expiry < 0
        ? `Expired ${-data.license.days_to_expiry}d ago`
        : `${data.license.days_to_expiry}d remaining`;

  const isMfr = profile.node_type === "MANUFACTURER";

  const licenseExpiryValue = data.license.validity
    ? new Date(data.license.validity).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
      })
    : "—";

  // ── Hero KPI tiles (role-aware) ──
  const heroTiles = isMfr
    ? [
        {
          label: t("pendingOutbound"),
          value: data.pending.outbound_acks,
          sub: t("pendingOutboundSub"),
          Icon: Inbox,
          accent:
            data.pending.outbound_acks > 0
              ? "bg-red-100 text-red-700"
              : "bg-slate-100 text-slate-700",
          href: "/dashboard/transactions?status=INITIATED&direction=outbound",
        },
        {
          label: t("dispatchedSeven"),
          value: data.transactions.outbound_qty_7d.toLocaleString("en-IN"),
          sub: (
            <span
              className={deltaTone(
                data.transactions.outbound_qty_7d,
                data.transactions.outbound_qty_prev_7d,
              )}
            >
              {pctDelta(
                data.transactions.outbound_qty_7d,
                data.transactions.outbound_qty_prev_7d,
              )}
            </span>
          ),
          Icon:
            data.transactions.outbound_qty_7d >=
            data.transactions.outbound_qty_prev_7d
              ? TrendingUp
              : TrendingDown,
          accent: "bg-violet-100 text-violet-700",
        },
        {
          label: t("expiringThirty"),
          value: data.stock.expiring_30d_batches,
          sub: `${data.stock.expiring_30d_qty.toLocaleString(locale)} ${tCommon("units")}`,
          Icon: CalendarClock,
          accent:
            data.stock.expiring_30d_batches > 0
              ? "bg-amber-100 text-amber-700"
              : "bg-slate-100 text-slate-700",
        },
        {
          label: t("licenceExpiry"),
          value: licenseExpiryValue,
          sub: expirySub,
          Icon: FileBadge,
          accent: expiryAccent,
        },
      ]
    : [
        {
          label: t("pendingInbound"),
          value: data.pending.inbound_acks,
          sub: t("pendingInboundSub"),
          Icon: Inbox,
          accent:
            data.pending.inbound_acks > 0
              ? "bg-red-100 text-red-700"
              : "bg-slate-100 text-slate-700",
          href: "/dashboard/transactions?status=INITIATED&direction=inbound",
        },
        {
          label: t("stockOnHand"),
          value: data.stock.total_qty_in_hand.toLocaleString("en-IN"),
          sub: t("batchCount", { count: data.stock.distinct_batches }),
          Icon: Package,
          accent: "bg-slate-100 text-slate-700",
        },
        {
          label: t("expiringThirty"),
          value: data.stock.expiring_30d_batches,
          sub: `${data.stock.expiring_30d_qty.toLocaleString(locale)} ${tCommon("units")}`,
          Icon: CalendarClock,
          accent:
            data.stock.expiring_30d_batches > 0
              ? "bg-amber-100 text-amber-700"
              : "bg-slate-100 text-slate-700",
        },
        {
          label: t("licenceExpiry"),
          value: licenseExpiryValue,
          sub: expirySub,
          Icon: FileBadge,
          accent: expiryAccent,
        },
      ];

  // ── Action strip ──
  const lowFirst = data.alerts.low_stock_drugs[0];
  const highFirst = data.alerts.high_stock_drugs[0];
  const destructionsActionable =
    data.destruction.doc_pending + data.destruction.doc_rejected;

  const actionTiles: React.ReactNode[] = isMfr
    ? [
        <ActionTile
          key="rejected"
          label={t("rejectedByReceivers")}
          value={data.pending.rejected_outbound_30d}
          sub={<span>{t("openTransactions")}</span>}
          Icon={XCircle}
          accent={
            data.pending.rejected_outbound_30d > 0
              ? "bg-red-100 text-red-700"
              : "bg-slate-100 text-slate-600"
          }
          href="/dashboard/transactions?status=REJECTED&direction=outbound"
          tone={data.pending.rejected_outbound_30d > 0 ? "red" : "neutral"}
        />,
        <ActionTile
          key="destruction"
          label={t("destructionAction")}
          value={destructionsActionable}
          sub={
            <span>
              {t("destructionSummary", {
                pending: data.destruction.doc_pending,
                rejected: data.destruction.doc_rejected,
              })}
            </span>
          }
          Icon={Trash2}
          accent={
            destructionsActionable > 0
              ? "bg-amber-100 text-amber-700"
              : "bg-slate-100 text-slate-600"
          }
          href="/dashboard/compliance"
          tone={destructionsActionable > 0 ? "amber" : "neutral"}
        />,
        <ActionTile
          key="lowstock"
          label={t("stockOutAlerts")}
          value={data.alerts.low_stock_drugs.length}
          sub={
            lowFirst ? (
              <span className="truncate block">
                {t("thresholdSummary", {
                  name: lowFirst.generic_name,
                  quantity: lowFirst.qty,
                  threshold: lowFirst.low_stock_threshold,
                })}
              </span>
            ) : (
              t("noLowStock")
            )
          }
          Icon={AlertOctagon}
          accent={
            data.alerts.low_stock_drugs.length > 0
              ? "bg-red-100 text-red-700"
              : "bg-slate-100 text-slate-600"
          }
          tone={data.alerts.low_stock_drugs.length > 0 ? "red" : "neutral"}
        />,
      ]
    : [
        <ActionTile
          key="inbound"
          label={t("inboundSeven")}
          value={`${data.transactions.inbound_qty_7d.toLocaleString(locale)} ${tCommon("units")}`}
          sub={
            <span
              className={deltaTone(
                data.transactions.inbound_qty_7d,
                data.transactions.inbound_qty_prev_7d,
              )}
            >
              {pctDelta(
                data.transactions.inbound_qty_7d,
                data.transactions.inbound_qty_prev_7d,
              )}
            </span>
          }
          Icon={
            data.transactions.inbound_qty_7d >=
            data.transactions.inbound_qty_prev_7d
              ? TrendingUp
              : TrendingDown
          }
          accent="bg-violet-100 text-violet-700"
        />,
        <ActionTile
          key="returns"
          label={t("returnsInitiated")}
          value={data.pending.returns_initiated_outbound}
          sub={t("returnsSub")}
          Icon={RotateCcw}
          accent={
            data.pending.returns_initiated_outbound > 0
              ? "bg-amber-100 text-amber-700"
              : "bg-slate-100 text-slate-600"
          }
          href="/dashboard/transactions?txn_type=RETURN"
          tone={
            data.pending.returns_initiated_outbound > 0 ? "amber" : "neutral"
          }
        />,
        <ActionTile
          key="highstock"
          label={t("highStockAlerts")}
          value={data.alerts.high_stock_drugs.length}
          sub={
            highFirst ? (
              <span className="truncate block">
                {t("thresholdSummary", {
                  name: highFirst.generic_name,
                  quantity: highFirst.qty,
                  threshold: highFirst.high_stock_threshold,
                })}
              </span>
            ) : (
              t("noHighStock")
            )
          }
          Icon={AlertTriangle}
          accent={
            data.alerts.high_stock_drugs.length > 0
              ? "bg-amber-100 text-amber-700"
              : "bg-slate-100 text-slate-600"
          }
          tone={data.alerts.high_stock_drugs.length > 0 ? "amber" : "neutral"}
        />,
      ];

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
            href={t.href}
          />
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">{actionTiles}</div>

      {(data.stock.expiring_soon_batches > 0 ||
        data.stock.expired_in_hand_batches > 0) && (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-3 flex items-start gap-3">
            <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
            <div className="text-xs text-amber-900 leading-relaxed">
              {data.stock.expired_in_hand_batches > 0 && (
                <span className="font-medium">
                  {t("expiredInHand", {
                    count: data.stock.expired_in_hand_batches,
                  })}{" "}
                </span>
              )}
              {data.stock.expiring_soon_batches > 0 && (
                <span>
                  {t("nearExpiryInHand", {
                    count: data.stock.expiring_soon_batches,
                  })}
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <ExpiryStockSection scope="firm" />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("stockByDrug")}</CardTitle>
          <CardDescription>{t("stockByDrugDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data.stock.by_drug.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-muted-foreground">
              {t("noStock")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-slate-50">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {t("drug")}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {t("code")}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {t("schedule")}
                    </th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {t("quantity")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.stock.by_drug.map((d) => (
                    <tr key={d.drug_code} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-medium">
                        {d.generic_name}
                      </td>
                      <td className="px-4 py-2 text-xs text-muted-foreground">
                        {d.drug_code}
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant="outline" className="text-[10px]">
                          {d.schedule_class}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right font-mono">
                        {d.qty.toLocaleString(locale)}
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
  );
}

export default function DashboardPage() {
  const t = useTranslations("firmDashboard");
  const tNav = useTranslations("nav");
  const tRoles = useTranslations("roles");
  const tCommon = useTranslations("common");
  const { profile } = useAuthStore();

  // Layout has already gated on profile presence + non-admin; this is defensive
  if (!profile) return null;

  const isMfr = profile.node_type === "MANUFACTURER";

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold">{profile.trade_name}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {tRoles(profile.node_type)} /{" "}
          {profile.ufid ?? <span className="italic">{t("ufidPending")}</span>}
        </p>
      </div>

      <StatusBanner
        status={profile.status}
        rejectionReason={profile.rejection_reason}
      />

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
                  <p className="font-medium text-sm">{tNav("inventory")}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {isMfr
                      ? t("inventoryDescriptionManufacturer")
                      : t("inventoryDescriptionFirm")}
                  </p>
                </div>
              </div>
              <Link href="/dashboard/inventory">
                <Button size="sm">{t("open")}</Button>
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
                  <p className="font-medium text-sm">{t("stockSummary")}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t("stockSummaryDescription")}
                  </p>
                </div>
              </div>
              <Link href="/dashboard/summary">
                <Button size="sm" variant="outline">
                  {tCommon("view")}
                </Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      )}

      {profile.status === "APPROVED" && <RecentTransactionsCard />}
    </div>
  );
}
