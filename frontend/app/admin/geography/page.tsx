"use client"

import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  MapPin, Plus, Pencil, Trash2, RefreshCw, CheckCircle2, XCircle, Search,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api, apiGet, apiPost } from "@/lib/api"
import { AdminMasterTabs } from "@/components/PortalSectionTabs"
import type { DistrictListResponse, GeographyDistrict } from "@/types"

function fmtDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" })
}

function DistrictModal({
  initial,
  onClose,
}: {
  initial?: GeographyDistrict
  onClose: () => void
}) {
  const t = useTranslations("geography")
  const tCommon = useTranslations("common")
  const queryClient = useQueryClient()
  const isEdit = !!initial
  const [name, setName] = useState(initial?.name ?? "")
  const [state, setState] = useState(initial?.state ?? "Punjab")

  const mut = useMutation({
    mutationFn: async () => {
      if (isEdit) {
        return api.patch(`/v1/admin/geography/districts/${initial!.district_id}`, { name })
      }
      return apiPost("/v1/admin/geography/districts", { name, state })
    },
    onSuccess: () => {
      toast.success(isEdit ? t("renamedMessage") : t("addedMessage"))
      queryClient.invalidateQueries({ queryKey: ["admin-geography"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <p className="font-semibold">{isEdit ? t("rename") : t("add")}</p>

        <div className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t("state")}</label>
            <Input
              value={state}
              onChange={(e) => setState(e.target.value)}
              disabled={isEdit}
              placeholder={t("statePlaceholder")}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t("districtName")}</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("districtPlaceholder")}
              autoFocus
            />
          </div>
        </div>

        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>{tCommon("cancel")}</Button>
          <Button
            onClick={() => mut.mutate()}
            disabled={mut.isPending || !name.trim() || !state.trim()}
          >
            {mut.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {isEdit ? tCommon("save") : t("add")}
          </Button>
        </div>
      </div>
    </div>
  )
}

function ConfirmDelete({
  district,
  onClose,
}: {
  district: GeographyDistrict
  onClose: () => void
}) {
  const t = useTranslations("geography")
  const tCommon = useTranslations("common")
  const queryClient = useQueryClient()
  const mut = useMutation({
    mutationFn: () => api.delete(`/v1/admin/geography/districts/${district.district_id}`),
    onSuccess: () => {
      toast.success(t("removedMessage", { name: district.name }))
      queryClient.invalidateQueries({ queryKey: ["admin-geography"] })
      onClose()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <div>
          <p className="font-semibold">{t("deleteTitle", { name: district.name })}</p>
          <p className="text-sm text-muted-foreground mt-1">
            {t("deleteDescription")}
          </p>
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>{tCommon("cancel")}</Button>
          <Button variant="destructive" onClick={() => mut.mutate()} disabled={mut.isPending}>
            {mut.isPending && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {t("delete")}
          </Button>
        </div>
      </div>
    </div>
  )
}

export default function AdminGeographyPage() {
  const t = useTranslations("geography")
  const locale = useLocale()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [editTarget, setEditTarget] = useState<GeographyDistrict | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<GeographyDistrict | null>(null)
  const [showAdd, setShowAdd] = useState(false)

  const { data, isLoading } = useQuery<DistrictListResponse>({
    queryKey: ["admin-geography"],
    queryFn: () => apiGet("/v1/admin/geography/districts"),
  })

  const toggleMut = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      api.patch(`/v1/admin/geography/districts/${id}`, { is_active: active }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-geography"] }),
    onError: (err: Error) => toast.error(err.message),
  })

  const districts = data?.items ?? []
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return districts
    return districts.filter(
      (d) => d.name.toLowerCase().includes(q) || d.state.toLowerCase().includes(q),
    )
  }, [districts, search])

  const activeCount = districts.filter((d) => d.is_active).length

  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
      <AdminMasterTabs />
      {(showAdd || editTarget) && (
        <DistrictModal
          initial={editTarget ?? undefined}
          onClose={() => { setShowAdd(false); setEditTarget(null) }}
        />
      )}
      {deleteTarget && (
        <ConfirmDelete district={deleteTarget} onClose={() => setDeleteTarget(null)} />
      )}

      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <MapPin className="h-5 w-5 text-slate-600" />
            {t("title")}
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("description")}
          </p>
        </div>
        <Button size="sm" onClick={() => setShowAdd(true)}>
          <Plus className="h-4 w-4 mr-1.5" /> {t("add")}
        </Button>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("searchPlaceholder")}
            className="pl-8"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {t("counts", { active: activeCount, inactive: districts.length - activeCount, total: districts.length })}
        </p>
      </div>

      <div className="rounded-lg border bg-white overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
            <MapPin className="h-8 w-8 opacity-30" />
            <p className="text-sm">
              {search ? t("noMatch", { query: search }) : t("empty")}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide w-10">#</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("district")}</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("state")}</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("status")}</th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("added")}</th>
                  <th className="px-3 py-2.5 w-32" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((d, i) => (
                  <tr key={d.district_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 text-xs text-muted-foreground">{i + 1}</td>
                    <td className="px-3 py-2.5 font-medium">{d.name}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{d.state}</td>
                    <td className="px-3 py-2.5">
                      {d.is_active ? (
                        <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1">
                          <CheckCircle2 className="h-3 w-3" /> {t("active")}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="border-gray-300 text-gray-600 gap-1">
                          <XCircle className="h-3 w-3" /> {t("inactive")}
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted-foreground">{fmtDate(d.created_at, locale)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex gap-1 justify-end">
                        <button
                          onClick={() => toggleMut.mutate({ id: d.district_id, active: !d.is_active })}
                          disabled={toggleMut.isPending}
                          className="text-[11px] text-blue-700 hover:underline disabled:opacity-50 px-2"
                        >
                          {d.is_active ? t("deactivate") : t("activate")}
                        </button>
                        <button
                          onClick={() => setEditTarget(d)}
                          className="p-1.5 rounded hover:bg-slate-100 text-muted-foreground hover:text-foreground"
                          title={t("rename")}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(d)}
                          className="p-1.5 rounded hover:bg-red-50 text-muted-foreground hover:text-red-600"
                          title={t("delete")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
