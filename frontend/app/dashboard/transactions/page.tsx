"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowLeftRight,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuthStore } from "@/store/auth";
import { apiGet } from "@/lib/api";
import type { InventoryTransaction, TxnStatus, TxnType } from "@/types";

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

type DirectionFilter = "ALL" | "inbound" | "outbound";
type StatusFilter = "ALL" | TxnStatus;
type TypeFilter = "ALL" | TxnType;

const STATUS_OPTIONS: StatusFilter[] = [
  "ALL",
  "INITIATED",
  "CONFIRMED",
  "REJECTED",
  "CANCELLED",
];
const TYPE_OPTIONS: TypeFilter[] = ["ALL", "SALE", "TRANSFER", "RETURN"];

const LIMIT = 50;

function fmtDateTime(iso: string, locale: string): string {
  const d = new Date(iso);
  const intlLocale = locale === "pa" ? "pa-IN" : "en-IN";
  return (
    d.toLocaleDateString(intlLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }) +
    " · " +
    d.toLocaleTimeString(intlLocale, { hour: "2-digit", minute: "2-digit" })
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 px-3 py-1.5 rounded-md text-xs border transition-colors ${
        active
          ? "bg-slate-900 text-white border-slate-900"
          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
      }`}
    >
      {children}
    </button>
  );
}

function isDirectionFilter(v: string | null): v is DirectionFilter {
  return v === "ALL" || v === "inbound" || v === "outbound";
}
function isStatusFilter(v: string | null): v is StatusFilter {
  return v !== null && (STATUS_OPTIONS as readonly string[]).includes(v);
}
function isTypeFilter(v: string | null): v is TypeFilter {
  return v !== null && (TYPE_OPTIONS as readonly string[]).includes(v);
}

export default function FirmTransactionsPage() {
  const tr = useTranslations("transactionPage");
  const locale = useLocale();
  const { profile } = useAuthStore();
  const searchParams = useSearchParams();
  const initialDirection = (() => {
    const d = searchParams.get("direction");
    return isDirectionFilter(d) ? d : "ALL";
  })();
  const initialStatus = (() => {
    const s = searchParams.get("status");
    return isStatusFilter(s) ? (s as StatusFilter) : "ALL";
  })();
  const initialType = (() => {
    const t = searchParams.get("txn_type");
    return isTypeFilter(t) ? (t as TypeFilter) : "ALL";
  })();
  const [direction, setDirection] = useState<DirectionFilter>(initialDirection);
  const [status, setStatus] = useState<StatusFilter>(initialStatus);
  const [txnType, setTxnType] = useState<TypeFilter>(initialType);
  const [offset, setOffset] = useState(0);

  const queryKey = ["firm-transactions", direction, status, txnType, offset];
  const query = useQuery<InventoryTransaction[]>({
    queryKey,
    queryFn: () => {
      const params = new URLSearchParams();
      if (direction !== "ALL") params.set("direction", direction);
      if (status !== "ALL") params.set("status", status);
      if (txnType !== "ALL") params.set("txn_type", txnType);
      params.set("limit", String(LIMIT));
      params.set("offset", String(offset));
      return apiGet<InventoryTransaction[]>(
        `/v1/inventory/transactions?${params.toString()}`,
      );
    },
    enabled: profile?.status === "APPROVED",
  });

  const resetOffset = () => setOffset(0);
  const setDir = (d: DirectionFilter) => {
    setDirection(d);
    resetOffset();
  };
  const setStat = (s: StatusFilter) => {
    setStatus(s);
    resetOffset();
  };
  const setType = (t: TypeFilter) => {
    setTxnType(t);
    resetOffset();
  };

  if (!profile) return null;

  if (profile.status !== "APPROVED") {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10">
        <Card>
          <CardContent className="p-6 space-y-2">
            <p className="font-medium">{tr("unavailable")}</p>
            <p className="text-sm text-muted-foreground">
              {tr("unavailableDescription", { status: profile.status })}
            </p>
            <Link href="/dashboard">
              <Button variant="outline" size="sm" className="mt-2">
                {tr("backToDashboard")}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const isMfr = profile.node_type === "MANUFACTURER";
  const items = query.data ?? [];
  const hasMore = items.length === LIMIT;

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold flex items-center gap-2">
          <ArrowLeftRight className="h-5 w-5 text-slate-600" />
          {tr("title")}
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {tr("firmDescription")}
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wide">
            {tr("filters")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-3 items-center">
            <span className="text-[11px] text-muted-foreground uppercase tracking-wide w-20">
              {tr("direction")}
            </span>
            <div className="flex flex-wrap gap-2">
              <Chip active={direction === "ALL"} onClick={() => setDir("ALL")}>
                {tr("all")}
              </Chip>
              <Chip
                active={direction === "inbound"}
                onClick={() => setDir("inbound")}
              >
                {tr("inbound")}
              </Chip>
              <Chip
                active={direction === "outbound"}
                onClick={() => setDir("outbound")}
              >
                {tr("outbound")}
              </Chip>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 items-center">
            <span className="text-[11px] text-muted-foreground uppercase tracking-wide w-20">
              {tr("status")}
            </span>
            <div className="flex flex-wrap gap-2">
              {STATUS_OPTIONS.map((s) => (
                <Chip key={s} active={status === s} onClick={() => setStat(s)}>
                  {s === "ALL"
                    ? tr("all")
                    : tr(
                        s.toLowerCase() as
                          "confirmed" | "initiated" | "rejected" | "cancelled",
                      )}
                </Chip>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-3 items-center">
            <span className="text-[11px] text-muted-foreground uppercase tracking-wide w-20">
              {tr("type")}
            </span>
            <div className="flex flex-wrap gap-2">
              {TYPE_OPTIONS.map((t) => (
                <Chip key={t} active={txnType === t} onClick={() => setType(t)}>
                  {t === "ALL"
                    ? tr("all")
                    : tr(t.toLowerCase() as "sale" | "transfer" | "return")}
                </Chip>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-base">{tr("title")}</CardTitle>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span>
              {items.length > 0
                ? `${offset + 1}–${offset + items.length}`
                : tr("noResults")}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => query.refetch()}
              disabled={query.isFetching}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${query.isFetching ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {query.isLoading ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {tr("loading")}
            </div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {tr("emptyFiltered")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {tr("date")}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {tr("type")}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {tr("status")}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {tr("counterparty")}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {tr("drug")}
                    </th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {tr("quantity")}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {tr("transactionId")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((t) => {
                    const isOutgoing = t.from_node_id === profile.node_id;
                    const counterparty = isOutgoing
                      ? t.to_trade_name
                      : t.from_trade_name;
                    const counterpartyUfid = isOutgoing
                      ? t.to_ufid
                      : t.from_ufid;
                    const arrow = isOutgoing ? "→" : "←";
                    return (
                      <tr key={t.txn_id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 text-xs whitespace-nowrap">
                          {fmtDateTime(t.logged_at, locale)}
                        </td>
                        <td className="px-4 py-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${TXN_TYPE_STYLE[t.txn_type] ?? "bg-gray-100 text-gray-600"}`}
                          >
                            {tr(t.txn_type.toLowerCase())}
                          </span>
                        </td>
                        <td className="px-4 py-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${TXN_STATUS_STYLE[t.status] ?? "bg-gray-100 text-gray-600"}`}
                          >
                            {tr(t.status.toLowerCase())}
                          </span>
                        </td>
                        <td className="px-4 py-2">
                          <div className="text-xs flex items-center gap-1">
                            <span className="text-muted-foreground">
                              {arrow}
                            </span>
                            <span className="font-medium truncate max-w-[200px]">
                              {counterparty ?? "—"}
                            </span>
                          </div>
                          {counterpartyUfid && (
                            <div className="text-[10px] font-mono text-muted-foreground">
                              {counterpartyUfid}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2 text-xs">
                          <div className="font-medium truncate max-w-[180px]">
                            {t.drug_generic_name ?? "—"}
                          </div>
                          {t.batch_no && (
                            <div className="text-[10px] text-muted-foreground font-mono">
                              {tr("batchValue", { batch: t.batch_no })}
                            </div>
                          )}
                          {(t.vehicle_no || t.logistics_partner) && (
                            <div className="text-[10px] text-muted-foreground">
                              {t.logistics_partner ?? tr("transport")}
                              {t.vehicle_no ? ` · ${t.vehicle_no}` : ""}
                              {t.logistics_phone
                                ? ` · ${t.logistics_phone}`
                                : ""}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs">
                          {t.qty.toLocaleString("en-IN")}
                        </td>
                        <td className="px-4 py-2 font-mono text-[10px] text-muted-foreground">
                          {t.txn_id.slice(0, 8)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
        {(offset > 0 || hasMore) && (
          <div className="border-t px-4 py-2 flex items-center justify-between">
            <Button
              variant="outline"
              size="sm"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - LIMIT))}
            >
              <ChevronLeft className="h-3.5 w-3.5 mr-1" />
              {tr("previous")}
            </Button>
            <span className="text-xs text-muted-foreground">
              {tr("pageShort", { page: Math.floor(offset / LIMIT) + 1 })}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={!hasMore}
              onClick={() => setOffset(offset + LIMIT)}
            >
              {tr("next")}
              <ChevronRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </div>
        )}
      </Card>

      <p className="text-xs text-muted-foreground">
        {tr("inventoryGuidance")}{" "}
        <Link
          href="/dashboard/inventory"
          className="text-violet-700 hover:underline inline-flex items-center gap-0.5"
        >
          {tr("inventory")} <ExternalLink className="h-3 w-3" />
        </Link>
        {isMfr ? ` (${tr("manufacturerTabs")}).` : ` (${tr("firmTabs")}).`}
      </p>
    </div>
  );
}
