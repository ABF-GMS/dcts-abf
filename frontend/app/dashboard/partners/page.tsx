"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Handshake, Loader2, Plus, Inbox, Send, Check, X } from "lucide-react"
import { toast } from "sonner"

import { apiGet, apiPost, apiDelete } from "@/lib/api"
import { inventoryApi } from "@/lib/inventory"
import { useAuthStore } from "@/store/auth"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import type { WholesalerLink, WholesalerLinkListResponse } from "@/types"

type Tab = "active" | "incoming" | "outgoing"

function statusBadge(s: WholesalerLink["status"], label: string) {
  const cls =
    s === "APPROVED"
      ? "bg-green-100 text-green-800"
      : s === "PENDING"
        ? "bg-amber-100 text-amber-800"
        : "bg-red-100 text-red-700"
  return (
    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium uppercase ${cls}`}>{label}</span>
  )
}

function fmtDate(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN", {
    day: "numeric", month: "short", year: "numeric",
  })
}

export default function PartnersPage() {
  const t = useTranslations("partnersPage")
  const tStatus = useTranslations("status")
  const locale = useLocale()
  const profile = useAuthStore((s) => s.profile)
  const qc = useQueryClient()
  const [tab, setTab] = useState<Tab>("active")
  const [showAdd, setShowAdd] = useState(false)

  const role = profile?.node_type
  const isParty = role === "CF_AGENT" || role === "WHOLESALER"
  const counterpartyLabel = role === "CF_AGENT" ? t("wholesaler") : t("cfAgent")

  const links = useQuery<WholesalerLinkListResponse>({
    queryKey: ["wholesaler-links"],
    queryFn: () => apiGet("/v1/firms/me/wholesaler-links"),
    enabled: isParty && profile?.status === "APPROVED",
  })

  const accept = useMutation({
    mutationFn: (link_id: string) =>
      apiPost(`/v1/firms/me/wholesaler-links/${link_id}/accept`, {}),
    onSuccess: () => {
      toast.success(t("acceptedMessage"))
      qc.invalidateQueries({ queryKey: ["wholesaler-links"] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const reject = useMutation({
    mutationFn: ({ link_id, note }: { link_id: string; note: string }) =>
      apiPost(`/v1/firms/me/wholesaler-links/${link_id}/reject`, { note: note || null }),
    onSuccess: () => {
      toast.success(t("rejectedMessage"))
      qc.invalidateQueries({ queryKey: ["wholesaler-links"] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const remove = useMutation({
    mutationFn: (link_id: string) =>
      apiDelete(`/v1/firms/me/wholesaler-links/${link_id}`),
    onSuccess: () => {
      toast.success(t("removedMessage"))
      qc.invalidateQueries({ queryKey: ["wholesaler-links"] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  if (!profile) return null
  if (!isParty) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10">
        <Card>
          <CardContent className="py-8 text-sm text-muted-foreground">
            {t("roleUnavailable")}
          </CardContent>
        </Card>
      </div>
    )
  }
  if (profile.status !== "APPROVED") {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10">
        <Card>
          <CardContent className="py-8 space-y-2">
            <p className="font-medium">{t("unavailable")}</p>
            <p className="text-sm text-muted-foreground">
              {t("unavailableDescription", { status: tStatus(profile.status.toLowerCase()) })}
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  const items = links.data?.items ?? []
  const active = items.filter((i) => i.status === "APPROVED")
  const incoming = items.filter((i) => i.status === "PENDING" && i.direction === "incoming")
  const outgoing = items.filter(
    (i) =>
      (i.status === "PENDING" && i.direction === "outgoing") ||
      i.status === "REJECTED",
  )

  const tabRows: WholesalerLink[] =
    tab === "active" ? active : tab === "incoming" ? incoming : outgoing

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Handshake className="h-5 w-5 text-slate-600" />
            {t("partners", { party: counterpartyLabel })}
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {role === "CF_AGENT"
              ? t("cfDescription")
              : t("wholesalerDescription")}
          </p>
        </div>
        <Button onClick={() => setShowAdd(true)} size="sm" className="gap-1.5">
          <Plus className="h-3.5 w-3.5" />
          {t("sendRequest")}
        </Button>
      </div>

      <div className="flex gap-2 border-b border-slate-200">
        <TabChip active={tab === "active"} onClick={() => setTab("active")}>
          {t("activeCount", { count: active.length })}
        </TabChip>
        <TabChip active={tab === "incoming"} onClick={() => setTab("incoming")}>
          <Inbox className="h-3 w-3 inline mr-1" />
          {t("incomingCount", { count: incoming.length })}
        </TabChip>
        <TabChip active={tab === "outgoing"} onClick={() => setTab("outgoing")}>
          <Send className="h-3 w-3 inline mr-1" />
          {t("sentCount", { count: outgoing.length })}
        </TabChip>
      </div>

      {links.isLoading ? (
        <div className="flex items-center justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : tabRows.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-sm text-muted-foreground text-center">
            {tab === "active"
              ? t("noActive")
              : tab === "incoming"
                ? t("noIncoming")
                : t("noOutgoing")}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-2">
          {tabRows.map((link) => (
            <Card key={link.link_id}>
              <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm truncate">{link.counterparty_trade_name}</span>
                    {statusBadge(link.status, tStatus(link.status.toLowerCase()))}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5 truncate">
                    {link.counterparty_ufid ?? "—"} · {link.counterparty_district}
                    {link.status === "PENDING" && (
                      <> - {t("requestedOn", { date: fmtDate(link.requested_at, locale) })}</>
                    )}
                    {link.status === "REJECTED" && link.responded_at && (
                      <> - {t("rejectedOn", { date: fmtDate(link.responded_at, locale) })}</>
                    )}
                  </div>
                  {link.status === "REJECTED" && link.response_note && (
                    <p className="text-xs text-red-700 mt-1">“{link.response_note}”</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 shrink-0">
                  {tab === "incoming" && link.status === "PENDING" && (
                    <>
                      <Button
                        size="sm"
                        onClick={() => accept.mutate(link.link_id)}
                        disabled={accept.isPending}
                        className="gap-1"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {t("accept")}
                      </Button>
                      <RejectButton
                        onReject={(note) =>
                          reject.mutate({ link_id: link.link_id, note })
                        }
                        disabled={reject.isPending}
                      />
                    </>
                  )}
                  {tab === "outgoing" && link.status === "PENDING" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 hover:text-red-700 hover:bg-red-50"
                      onClick={() => {
                        if (confirm(t("confirmWithdraw"))) remove.mutate(link.link_id)
                      }}
                    >
                      {t("withdraw")}
                    </Button>
                  )}
                  {tab === "outgoing" && link.status === "REJECTED" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => remove.mutate(link.link_id)}
                    >
                      {t("clear")}
                    </Button>
                  )}
                  {tab === "active" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 hover:text-red-700 hover:bg-red-50"
                      onClick={() => {
                        if (confirm(t("confirmUnlink"))) remove.mutate(link.link_id)
                      }}
                    >
                      {t("unlink")}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {showAdd && (
        <AddPartnerModal
          counterpartyRole={role === "CF_AGENT" ? "WHOLESALER" : "CF_AGENT"}
          counterpartyLabel={counterpartyLabel}
          onClose={() => setShowAdd(false)}
          onSent={() => {
            setShowAdd(false)
            setTab("outgoing")
            qc.invalidateQueries({ queryKey: ["wholesaler-links"] })
          }}
        />
      )}
    </div>
  )
}

function TabChip({
  active, onClick, children,
}: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors ${
        active
          ? "border-violet-600 text-violet-700"
          : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  )
}

function RejectButton({
  onReject, disabled,
}: { onReject: (note: string) => void; disabled: boolean }) {
  const t = useTranslations("partnersPage")
  const tCommon = useTranslations("common")
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState("")
  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="text-red-600 hover:text-red-700 hover:bg-red-50 gap-1"
        onClick={() => setOpen(true)}
        disabled={disabled}
      >
        <X className="h-3.5 w-3.5" />
        {t("reject")}
      </Button>
    )
  }
  return (
    <div className="flex items-center gap-1.5">
      <Input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={t("reasonOptional")}
        className="h-8 text-xs w-44"
      />
      <Button
        size="sm"
        variant="destructive"
        onClick={() => onReject(note)}
        disabled={disabled}
      >
        {t("confirm")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        {tCommon("cancel")}
      </Button>
    </div>
  )
}

function AddPartnerModal({
  counterpartyRole, counterpartyLabel, onClose, onSent,
}: {
  counterpartyRole: "WHOLESALER" | "CF_AGENT"
  counterpartyLabel: string
  onClose: () => void
  onSent: () => void
}) {
  const t = useTranslations("partnersPage")
  const tCommon = useTranslations("common")
  const [query, setQuery] = useState("")
  const [picked, setPicked] = useState<{ node_id: string; trade_name: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const search = useQuery({
    queryKey: ["firm-search", counterpartyRole, query.trim()],
    queryFn: () => inventoryApi.searchFirms(query.trim(), counterpartyRole),
    enabled: query.trim().length >= 2,
    staleTime: 30_000,
  })

  const submit = async () => {
    if (!picked) return
    setBusy(true)
    try {
      await apiPost("/v1/firms/me/wholesaler-links", {
        counterparty_node_id: picked.node_id,
      })
      toast.success(t("requestSent"))
      onSent()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t("sendFailed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t("modalTitle")}</h2>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label>{t("searchLabel", { party: counterpartyLabel })}</Label>
            <Input
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPicked(null) }}
              placeholder={t("searchPlaceholder")}
              autoFocus
            />
          </div>
          {query.trim().length >= 2 && (
            <div className="max-h-56 overflow-auto border rounded-md divide-y">
              {search.isFetching && (
                <div className="px-3 py-2 text-xs text-muted-foreground">{t("searching")}</div>
              )}
              {!search.isFetching && (search.data?.length ?? 0) === 0 && (
                <div className="px-3 py-2 text-xs text-muted-foreground">
                  {t("noMatches", { party: counterpartyLabel, query: query.trim() })}
                </div>
              )}
              {(search.data ?? []).map((f) => (
                <button
                  type="button"
                  key={f.node_id}
                  onClick={() => setPicked({ node_id: f.node_id, trade_name: f.trade_name })}
                  className={`w-full text-left px-3 py-2 text-xs hover:bg-slate-50 ${
                    picked?.node_id === f.node_id ? "bg-violet-50" : ""
                  }`}
                >
                  <div className="font-medium">{f.trade_name}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {f.ufid ?? "—"} · {f.district}
                  </div>
                </button>
              ))}
            </div>
          )}
          {picked && (
            <Textarea
              value={t("confirmSend", { name: picked.trade_name })}
              readOnly
              className="text-xs"
              rows={2}
            />
          )}
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{tCommon("cancel")}</Button>
          <Button type="button" onClick={submit} disabled={!picked || busy}>
            {busy ? t("sending") : t("sendRequest")}
          </Button>
        </div>
      </div>
    </div>
  )
}
