"use client"

import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ShieldCheck, Plus, Trash2, Pencil, Copy, X } from "lucide-react"
import { toast } from "sonner"
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type {
  AdminCreateInspectorRequest,
  AdminCreateInspectorResponse,
  AdminInspectorItem,
  AdminInspectorListResponse,
  DistrictListResponse,
  GeographyDistrict,
} from "@/types"

type ApiError = { response?: { data?: { detail?: { message?: string } } }; message?: string }

function extractError(err: unknown): string {
  const e = err as ApiError
  return e.response?.data?.detail?.message ?? e.message ?? "Request failed"
}

export default function AdminInspectorsPage() {
  const qc = useQueryClient()
  const [showCreate, setShowCreate] = useState(false)
  const [credentials, setCredentials] = useState<AdminCreateInspectorResponse | null>(null)
  const [reassigning, setReassigning] = useState<AdminInspectorItem | null>(null)

  const districtsQ = useQuery({
    queryKey: ["geo", "districts", "Punjab"],
    queryFn: () =>
      apiGet<DistrictListResponse>("/v1/geography/districts?state=Punjab"),
  })

  const inspectorsQ = useQuery({
    queryKey: ["admin", "inspectors"],
    queryFn: () =>
      apiGet<AdminInspectorListResponse>("/v1/admin/inspectors"),
  })

  const districts: GeographyDistrict[] = districtsQ.data?.items ?? []
  const usedDistrictIds = new Set(
    (inspectorsQ.data?.items ?? []).map((i) => i.district_id),
  )
  const availableDistricts = districts.filter((d) => !usedDistrictIds.has(d.district_id))

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["admin", "inspectors"] })
  }

  const handleDelete = async (node_id: string, label: string) => {
    if (!confirm(`Delete inspector "${label}"? Their account will be removed from Cognito.`)) {
      return
    }
    try {
      await apiDelete(`/v1/admin/inspectors/${node_id}`)
      toast.success("Inspector deleted")
      refresh()
    } catch (err) {
      toast.error(extractError(err))
    }
  }

  return (
    <div className="px-6 py-6 max-w-6xl mx-auto">
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center">
            <ShieldCheck className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-gray-900">Inspectors</h1>
            <p className="text-sm text-gray-500">
              One inspector per district. Inspectors review firm registrations, license
              renewals and destruction requests within their assigned district.
            </p>
          </div>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          disabled={districts.length > 0 && availableDistricts.length === 0}
        >
          <Plus className="h-4 w-4 mr-1" />
          Add inspector
        </Button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3">District</th>
              <th className="px-4 py-3">Inspector</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">UFID</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {inspectorsQ.isLoading && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={6}>Loading…</td></tr>
            )}
            {inspectorsQ.data?.items.length === 0 && (
              <tr><td className="px-4 py-6 text-gray-400" colSpan={6}>
                No inspectors yet. Add one to start routing district-level reviews.
              </td></tr>
            )}
            {inspectorsQ.data?.items.map((i) => (
              <tr key={i.node_id} className="hover:bg-gray-50">
                <td className="px-4 py-3 font-medium text-gray-900">{i.district}</td>
                <td className="px-4 py-3">
                  <div className="text-gray-900">{i.trade_name}</div>
                  <div className="text-xs text-gray-500">{i.contact_name}</div>
                </td>
                <td className="px-4 py-3 text-gray-600">{i.contact_email}</td>
                <td className="px-4 py-3 text-gray-600">{i.contact_phone}</td>
                <td className="px-4 py-3 font-mono text-xs text-gray-500">{i.ufid}</td>
                <td className="px-4 py-3 text-right space-x-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setReassigning(i)}
                    title="Reassign district"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 hover:text-red-700 hover:bg-red-50"
                    onClick={() => handleDelete(i.node_id, i.trade_name)}
                    title="Delete inspector"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <CreateInspectorModal
          districts={availableDistricts}
          onClose={() => setShowCreate(false)}
          onCreated={(res) => {
            setShowCreate(false)
            setCredentials(res)
            refresh()
          }}
        />
      )}

      {credentials && (
        <CredentialsModal
          credentials={credentials}
          onClose={() => setCredentials(null)}
        />
      )}

      {reassigning && (
        <ReassignModal
          inspector={reassigning}
          districts={districts.filter((d) => !usedDistrictIds.has(d.district_id) || d.district_id === reassigning.district_id)}
          onClose={() => setReassigning(null)}
          onSaved={() => {
            setReassigning(null)
            refresh()
          }}
        />
      )}
    </div>
  )
}

// ── Create modal ────────────────────────────────────────────────────────────

function CreateInspectorModal({
  districts,
  onClose,
  onCreated,
}: {
  districts: GeographyDistrict[]
  onClose: () => void
  onCreated: (res: AdminCreateInspectorResponse) => void
}) {
  const [form, setForm] = useState<AdminCreateInspectorRequest>({
    trade_name: "",
    legal_name: "",
    contact_name: "",
    contact_email: "",
    contact_phone: "",
    district_id: districts[0]?.district_id ?? "",
    state: "Punjab",
    initial_password: "",
  })
  const [busy, setBusy] = useState(false)

  // Auto-populate trade_name from district if empty
  useEffect(() => {
    if (!form.trade_name && form.district_id) {
      const d = districts.find((d) => d.district_id === form.district_id)
      if (d) setForm((f) => ({ ...f, trade_name: `Inspector — ${d.name}` }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.district_id])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const res = await apiPost<AdminCreateInspectorResponse>(
        "/v1/admin/inspectors",
        form,
      )
      toast.success(`Inspector created for ${
        districts.find((d) => d.district_id === form.district_id)?.name ?? "district"
      }`)
      onCreated(res)
    } catch (err) {
      toast.error(extractError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white rounded-lg w-full max-w-lg max-h-[90vh] overflow-y-auto"
      >
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-semibold">New inspector</h2>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label htmlFor="district_id">District</Label>
            <select
              id="district_id"
              value={form.district_id}
              onChange={(e) => setForm({ ...form, district_id: e.target.value })}
              className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
              required
            >
              {districts.length === 0 && <option value="">No free districts</option>}
              {districts.map((d) => (
                <option key={d.district_id} value={d.district_id}>{d.name}</option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-1">
              Only districts without an inspector are listed.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Display name (trade_name)" value={form.trade_name}
              onChange={(v) => setForm({ ...form, trade_name: v })} required />
            <Field label="Officer's legal name" value={form.legal_name}
              onChange={(v) => setForm({ ...form, legal_name: v })} required />
          </div>
          <Field label="Contact name" value={form.contact_name}
            onChange={(v) => setForm({ ...form, contact_name: v })} required />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Email" value={form.contact_email} type="email"
              onChange={(v) => setForm({ ...form, contact_email: v })} required />
            <Field label="Phone (10 digits)" value={form.contact_phone}
              onChange={(v) => setForm({ ...form, contact_phone: v })} required />
          </div>
          <Field label="Initial password" value={form.initial_password} type="text"
            hint="Min 8 chars, 1 uppercase, 1 digit. Shown to admin once."
            onChange={(v) => setForm({ ...form, initial_password: v })} required />
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || districts.length === 0}>
            {busy ? "Creating…" : "Create"}
          </Button>
        </div>
      </form>
    </div>
  )
}

function Field({
  label, value, onChange, type = "text", required, hint,
}: {
  label: string; value: string; onChange: (v: string) => void
  type?: string; required?: boolean; hint?: string
}) {
  return (
    <div>
      <Label>{label}</Label>
      <Input type={type} value={value} required={required}
        onChange={(e) => onChange(e.target.value)} />
      {hint && <p className="text-xs text-gray-500 mt-1">{hint}</p>}
    </div>
  )
}

// ── Credentials modal ───────────────────────────────────────────────────────

function CredentialsModal({
  credentials, onClose,
}: { credentials: AdminCreateInspectorResponse; onClose: () => void }) {
  const copy = (text: string) => {
    navigator.clipboard.writeText(text)
    toast.success("Copied")
  }
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Inspector created</h2>
          <p className="text-xs text-gray-500 mt-1">
            Hand these credentials to the officer now — the password is not stored.
          </p>
        </div>
        <div className="px-6 py-4 space-y-3 text-sm">
          <CredRow label="UFID" value={credentials.ufid} onCopy={copy} />
          <CredRow label="Sign-in email" value={credentials.cognito_username} onCopy={copy} />
          <CredRow label="Initial password" value={credentials.initial_password} onCopy={copy} />
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </div>
  )
}

function CredRow({ label, value, onCopy }: {
  label: string; value: string; onCopy: (v: string) => void
}) {
  return (
    <div>
      <div className="text-xs uppercase text-gray-500 mb-1">{label}</div>
      <div className="flex items-center gap-2">
        <code className="flex-1 px-2 py-1.5 bg-gray-50 border border-gray-200 rounded font-mono text-xs">
          {value}
        </code>
        <Button size="sm" variant="ghost" onClick={() => onCopy(value)}>
          <Copy className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}

// ── Reassign modal ──────────────────────────────────────────────────────────

function ReassignModal({
  inspector, districts, onClose, onSaved,
}: {
  inspector: AdminInspectorItem
  districts: GeographyDistrict[]
  onClose: () => void
  onSaved: () => void
}) {
  const [districtId, setDistrictId] = useState(inspector.district_id)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (districtId === inspector.district_id) {
      onClose()
      return
    }
    setBusy(true)
    try {
      await apiPatch(`/v1/admin/inspectors/${inspector.node_id}/reassign`,
        { district_id: districtId })
      toast.success("Inspector reassigned")
      onSaved()
    } catch (err) {
      toast.error(extractError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">Reassign inspector</h2>
          <p className="text-xs text-gray-500 mt-1">
            {inspector.trade_name} · currently {inspector.district}
          </p>
        </div>
        <div className="px-6 py-4">
          <Label>New district</Label>
          <select
            value={districtId}
            onChange={(e) => setDistrictId(e.target.value)}
            className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
          >
            {districts.map((d) => (
              <option key={d.district_id} value={d.district_id}>{d.name}</option>
            ))}
          </select>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Reassign"}
          </Button>
        </div>
      </form>
    </div>
  )
}
