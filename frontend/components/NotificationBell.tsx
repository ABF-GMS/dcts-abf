"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Bell,
  Truck,
  PackageCheck,
  PackageX,
  Ban,
  Trash2,
  FileBadge,
  Building2,
  AlertCircle,
  Layers,
} from "lucide-react"

import { apiGet, apiPatch } from "@/lib/api"
import type { NotificationItem, NotificationKind, NotificationListResponse } from "@/types"
import { useTranslations } from "next-intl"

const POLL_MS = 30_000

const KIND_META: Record<NotificationKind, { Icon: typeof Bell; tint: string }> = {
  TXN_RECEIVED:              { Icon: Truck,         tint: "text-blue-600 bg-blue-50" },
  TXN_CONFIRMED:             { Icon: PackageCheck,  tint: "text-green-600 bg-green-50" },
  TXN_REJECTED:              { Icon: PackageX,      tint: "text-red-600 bg-red-50" },
  TXN_CANCELLED:             { Icon: Ban,           tint: "text-gray-500 bg-gray-100" },
  DESTRUCTION_APPROVED:      { Icon: Trash2,        tint: "text-amber-600 bg-amber-50" },
  DESTRUCTION_REJECTED:      { Icon: Trash2,        tint: "text-red-600 bg-red-50" },
  DESTRUCTION_COMPLETED:     { Icon: Trash2,        tint: "text-green-600 bg-green-50" },
  DESTRUCTION_DOC_REJECTED:  { Icon: AlertCircle,   tint: "text-red-600 bg-red-50" },
  RENEWAL_APPROVED:          { Icon: FileBadge,     tint: "text-green-600 bg-green-50" },
  RENEWAL_REJECTED:          { Icon: FileBadge,     tint: "text-red-600 bg-red-50" },
  FIRM_APPROVED:             { Icon: Building2,     tint: "text-green-600 bg-green-50" },
  FIRM_REJECTED:             { Icon: Building2,     tint: "text-red-600 bg-red-50" },
  FIRM_REGISTERED:           { Icon: Building2,     tint: "text-violet-600 bg-violet-50" },
  EXCESS_STOCK:              { Icon: Layers,        tint: "text-amber-600 bg-amber-50" },
}

function timeAgo(iso: string, t: ReturnType<typeof useTranslations<"notifications">>): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diffMs / 60_000)
  if (m < 1) return t("justNow")
  if (m < 60) return t("minutesAgo", { count: m })
  const h = Math.floor(m / 60)
  if (h < 24) return t("hoursAgo", { count: h })
  const d = Math.floor(h / 24)
  return t("daysAgo", { count: d })
}

export function NotificationBell() {
  const t = useTranslations("notifications")
  const tCommon = useTranslations("common")
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const popoverRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  // Lightweight unread badge poller — runs even when dropdown is closed.
  const { data: unreadData } = useQuery<{ unread: number }>({
    queryKey: ["notifications-unread"],
    queryFn: () => apiGet("/v1/notifications/unread-count"),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
  })

  // Full list — only fetched while the dropdown is open.
  const { data: listData, isLoading } = useQuery<NotificationListResponse>({
    queryKey: ["notifications-list"],
    queryFn: () => apiGet("/v1/notifications?limit=20"),
    enabled: open,
  })

  const markAllRead = useMutation({
    mutationFn: () => apiPatch("/v1/notifications/mark-read", { ids: null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications-unread"] })
      queryClient.invalidateQueries({ queryKey: ["notifications-list"] })
    },
  })

  const markOneRead = useMutation({
    mutationFn: (id: string) => apiPatch(`/v1/notifications/${id}/read`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications-unread"] })
      queryClient.invalidateQueries({ queryKey: ["notifications-list"] })
    },
  })

  // Click outside / Esc to close
  useEffect(() => {
    if (!open) return
    const handleClick = (e: MouseEvent) => {
      if (
        popoverRef.current && !popoverRef.current.contains(e.target as Node) &&
        buttonRef.current && !buttonRef.current.contains(e.target as Node)
      ) setOpen(false)
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("mousedown", handleClick)
    document.addEventListener("keydown", handleEsc)
    return () => {
      document.removeEventListener("mousedown", handleClick)
      document.removeEventListener("keydown", handleEsc)
    }
  }, [open])

  const unread = unreadData?.unread ?? 0
  const items = listData?.items ?? []

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        onClick={() => setOpen((v) => !v)}
        className="relative p-2 rounded-md text-muted-foreground hover:text-foreground hover:bg-slate-100 transition-colors"
        aria-label={t("aria", { unread })}
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute top-0.5 right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold leading-[16px] text-center">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={popoverRef}
          className="absolute right-0 mt-2 w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white shadow-xl z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b">
            <p className="text-sm font-semibold">{t("title")}</p>
            {unread > 0 && (
              <button
                onClick={() => markAllRead.mutate()}
                disabled={markAllRead.isPending}
                className="text-xs text-blue-700 hover:underline disabled:opacity-50"
              >
                {t("markAllRead")}
              </button>
            )}
          </div>

          <div className="max-h-[28rem] overflow-y-auto divide-y divide-slate-100">
            {isLoading ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">{tCommon("loading")}</div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                {t("empty")}
              </div>
            ) : (
              items.map((n) => <NotificationRow key={n.notification_id} n={n} onRead={markOneRead.mutate} onNavigate={() => setOpen(false)} />)
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function NotificationRow({
  n,
  onRead,
  onNavigate,
}: {
  n: NotificationItem
  onRead: (id: string) => void
  onNavigate: () => void
}) {
  const t = useTranslations("notifications")
  const meta = KIND_META[n.kind] ?? { Icon: Bell, tint: "text-slate-600 bg-slate-100" }
  const { Icon } = meta

  const body = (
    <div className={`flex items-start gap-3 px-4 py-3 ${n.is_read ? "" : "bg-blue-50/40"}`}>
      <div className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${meta.tint}`}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-medium leading-snug">{n.title}</p>
          {!n.is_read && <span className="mt-1.5 w-2 h-2 rounded-full bg-blue-500 shrink-0" />}
        </div>
        <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{n.body}</p>
        <p className="text-[10px] text-muted-foreground mt-1.5">{timeAgo(n.created_at, t)}</p>
      </div>
    </div>
  )

  const onClick = () => {
    if (!n.is_read) onRead(n.notification_id)
    onNavigate()
  }

  if (n.link) {
    return (
      <Link href={n.link} onClick={onClick} className="block hover:bg-slate-50">
        {body}
      </Link>
    )
  }
  return (
    <button onClick={onClick} className="block w-full text-left hover:bg-slate-50">
      {body}
    </button>
  )
}
