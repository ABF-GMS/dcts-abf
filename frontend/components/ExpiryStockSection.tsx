"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  AlertTriangle,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  PackageSearch,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/api";
import type { ExpiryStockResponse, ExpiryStockStatus } from "@/types";

const PAGE_SIZE = 8;

function formatDate(value: string, locale: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function ExpiryStockSection({
  scope,
}: {
  scope: "admin" | "inspector" | "firm";
}) {
  const t = useTranslations("expiry");
  const tCommon = useTranslations("common");
  const locale = useLocale() === "pa" ? "pa-IN" : "en-IN";
  const [status, setStatus] = useState<ExpiryStockStatus>("expired");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({
    status,
    page: String(page),
    page_size: String(PAGE_SIZE),
  });
  const { data, isLoading, isFetching } = useQuery<ExpiryStockResponse>({
    queryKey: ["expiry-stock", scope, status, page],
    queryFn: () => apiGet(`/v1/inventory/expiry-stock?${params}`),
    placeholderData: (previous) => previous,
    refetchInterval: 60_000,
  });

  const showHolder = scope !== "firm";
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const expired = data?.expired ?? { batches: 0, holdings: 0, qty: 0 };
  const near = data?.near_expiry ?? { batches: 0, holdings: 0, qty: 0 };
  const current = status === "expired" ? expired : near;
  const actionHref = scope === "firm" ? "/dashboard/inventory" : null;

  function selectStatus(next: ExpiryStockStatus) {
    setStatus(next);
    setPage(1);
  }

  function statusText(itemStatus: ExpiryStockStatus, days: number) {
    if (itemStatus === "expired")
      return t("expiredDaysAgo", { days: Math.abs(days) });
    if (days === 0) return t("expiresToday");
    return t("daysRemaining", { days });
  }

  return (
    <section className="overflow-hidden border border-gray-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
            <PackageSearch className="h-4 w-4 text-gray-600" /> {t("title")}
          </h2>
          <p className="mt-0.5 text-xs text-gray-500">{t("description")}</p>
        </div>
        {actionHref && (
          <Link
            href={actionHref}
            className="text-xs font-medium text-violet-700 hover:underline"
          >
            {t("openInventory")}
          </Link>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-1 border-b border-gray-200 px-4 py-2">
        <button
          type="button"
          onClick={() => selectStatus("expired")}
          className={`flex h-8 items-center gap-2 rounded-md px-3 text-xs font-medium ${status === "expired" ? "bg-red-100 text-red-800" : "text-gray-600 hover:bg-gray-100"}`}
        >
          <AlertTriangle className="h-3.5 w-3.5" /> {t("expired")}
          <span className="tabular-nums">{expired.batches}</span>
        </button>
        <button
          type="button"
          onClick={() => selectStatus("near_expiry")}
          className={`flex h-8 items-center gap-2 rounded-md px-3 text-xs font-medium ${status === "near_expiry" ? "bg-amber-100 text-amber-900" : "text-gray-600 hover:bg-gray-100"}`}
        >
          <CalendarClock className="h-3.5 w-3.5" /> {t("withinThirty")}
          <span className="tabular-nums">{near.batches}</span>
        </button>
        <span className="ml-auto whitespace-nowrap px-2 text-xs text-gray-500">
          {current.qty.toLocaleString(locale)} {tCommon("units")}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-2.5">{t("drug")}</th>
              <th className="px-4 py-2.5">{t("batch")}</th>
              {showHolder && (
                <th className="px-4 py-2.5">{t("stockHolder")}</th>
              )}
              <th className="px-4 py-2.5 text-right">{t("inHand")}</th>
              <th className="px-4 py-2.5">{t("expiry")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {(isLoading || isFetching) && (
              <tr>
                <td
                  colSpan={showHolder ? 5 : 4}
                  className="px-4 py-10 text-center text-xs text-gray-500"
                >
                  {t("loading")}
                </td>
              </tr>
            )}
            {!isLoading && !isFetching && (data?.items.length ?? 0) === 0 && (
              <tr>
                <td
                  colSpan={showHolder ? 5 : 4}
                  className="px-4 py-10 text-center text-xs text-emerald-700"
                >
                  {t(status === "expired" ? "emptyExpired" : "emptyNear")}
                </td>
              </tr>
            )}
            {!isFetching &&
              data?.items.map((item) => (
                <tr
                  key={item.ledger_id}
                  className={
                    status === "expired" ? "bg-red-50/50" : "bg-amber-50/40"
                  }
                >
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-gray-900">
                      {item.generic_name}
                    </p>
                    <p className="text-xs text-gray-500">
                      {item.drug_code} /{" "}
                      {t("schedule", { schedule: item.schedule_class })}
                    </p>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-gray-700">
                    {item.batch_no}
                  </td>
                  {showHolder && (
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-gray-800">
                        {item.holder_name}
                      </p>
                      <p className="text-xs text-gray-500">
                        {item.holder_type.replaceAll("_", " ")} /{" "}
                        {item.holder_district}
                      </p>
                    </td>
                  )}
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-gray-900">
                    {item.qty_in_hand.toLocaleString(locale)}
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="text-xs text-gray-700">
                      {formatDate(item.expiry_date, locale)}
                    </p>
                    <Badge
                      variant="outline"
                      className={`mt-1 text-[10px] ${status === "expired" ? "border-red-300 bg-red-100 text-red-800" : "border-amber-300 bg-amber-100 text-amber-900"}`}
                    >
                      {statusText(item.status, item.days_to_expiry)}
                    </Badge>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <footer className="flex items-center justify-between border-t border-gray-200 px-4 py-2 text-xs text-gray-500">
          <span>{t("holdings", { count: data?.total ?? 0 })}</span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
              title={tCommon("previous")}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span>{tCommon("pageOf", { page, total: totalPages })}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
              title={tCommon("next")}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </footer>
      )}
    </section>
  );
}
