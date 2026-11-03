"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ShieldCheck,
  Plus,
  Trash2,
  Pencil,
  UserCog,
  Copy,
  X,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiPut, apiDelete } from "@/lib/api";
import { AdminRegistryTabs } from "@/components/PortalSectionTabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  AdminCreateInspectorRequest,
  AdminCreateInspectorResponse,
  AdminInspectorDistrictsResponse,
  AdminInspectorItem,
  AdminInspectorListResponse,
  DistrictListResponse,
  GeographyDistrict,
} from "@/types";

type ApiError = {
  response?: { data?: { detail?: { message?: string } } };
  message?: string;
};

function extractError(err: unknown): string {
  const e = err as ApiError;
  return e.response?.data?.detail?.message ?? e.message ?? "Request failed";
}

export default function AdminInspectorsPage() {
  const t = useTranslations("inspectorsPage");
  const tCommon = useTranslations("common");
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [credentials, setCredentials] =
    useState<AdminCreateInspectorResponse | null>(null);
  const [reassigning, setReassigning] = useState<AdminInspectorItem | null>(
    null,
  );
  const [managing, setManaging] = useState<AdminInspectorItem | null>(null);
  const [editing, setEditing] = useState<AdminInspectorItem | null>(null);

  const districtsQ = useQuery({
    queryKey: ["geo", "districts", "Punjab"],
    queryFn: () =>
      apiGet<DistrictListResponse>("/v1/geography/districts?state=Punjab"),
  });

  const inspectorsQ = useQuery({
    queryKey: ["admin", "inspectors"],
    queryFn: () => apiGet<AdminInspectorListResponse>("/v1/admin/inspectors"),
  });

  const districts: GeographyDistrict[] = districtsQ.data?.items ?? [];
  // A district is "used" if ANY inspector currently covers it.
  const usedDistrictIds = new Set(
    (inspectorsQ.data?.items ?? []).flatMap((i) =>
      i.districts?.length
        ? i.districts.map((d) => d.district_id)
        : [i.district_id],
    ),
  );
  const availableDistricts = districts.filter(
    (d) => !usedDistrictIds.has(d.district_id),
  );
  const districtOwners = new Map<string, AdminInspectorItem>();
  for (const i of inspectorsQ.data?.items ?? []) {
    for (const d of i.districts?.length
      ? i.districts
      : [{ district_id: i.district_id, name: i.district }]) {
      districtOwners.set(d.district_id, i);
    }
  }

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["admin", "inspectors"] });
  };

  const handleDelete = async (node_id: string, label: string) => {
    if (!confirm(t("confirmDelete", { name: label }))) {
      return;
    }
    try {
      await apiDelete(`/v1/admin/inspectors/${node_id}`);
      toast.success(t("deletedMessage"));
      refresh();
    } catch (err) {
      toast.error(extractError(err));
    }
  };

  return (
    <div className="px-6 py-6 max-w-6xl mx-auto">
      <div className="mb-6">
        <AdminRegistryTabs />
      </div>
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center">
            <ShieldCheck className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-gray-900">
              {t("title")}
            </h1>
            <p className="text-sm text-gray-500">{t("description")}</p>
          </div>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          disabled={districts.length > 0 && availableDistricts.length === 0}
        >
          <Plus className="h-4 w-4 mr-1" />
          {t("addInspector")}
        </Button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3">{t("districts")}</th>
              <th className="px-4 py-3">{t("inspector")}</th>
              <th className="px-4 py-3">{t("email")}</th>
              <th className="px-4 py-3">{t("phone")}</th>
              <th className="px-4 py-3">UFID</th>
              <th className="px-4 py-3 text-right">{t("actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {inspectorsQ.isLoading && (
              <tr>
                <td className="px-4 py-6 text-gray-400" colSpan={6}>
                  {tCommon("loading")}
                </td>
              </tr>
            )}
            {inspectorsQ.data?.items.length === 0 && (
              <tr>
                <td className="px-4 py-6 text-gray-400" colSpan={6}>
                  {t("empty")}
                </td>
              </tr>
            )}
            {inspectorsQ.data?.items.map((i) => {
              const coveredDistricts = i.districts?.length
                ? i.districts
                : [{ district_id: i.district_id, name: i.district }];
              return (
                <tr key={i.node_id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1 max-w-md">
                      {coveredDistricts.map((d) => (
                        <span
                          key={d.district_id}
                          className={
                            d.district_id === i.district_id
                              ? "inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-violet-100 text-violet-800 font-medium"
                              : "inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-gray-100 text-gray-700"
                          }
                          title={
                            d.district_id === i.district_id
                              ? t("primaryDistrict")
                              : undefined
                          }
                        >
                          {d.district_id === i.district_id && (
                            <MapPin className="h-3 w-3" />
                          )}
                          {d.name}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-gray-900">{i.trade_name}</div>
                    <div className="text-xs text-gray-500">
                      {i.contact_name}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-600">{i.contact_email}</td>
                  <td className="px-4 py-3 text-gray-600">{i.contact_phone}</td>
                  <td className="px-4 py-3 font-mono text-xs text-gray-500">
                    {i.ufid}
                  </td>
                  <td className="px-4 py-3 text-right space-x-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditing(i)}
                      title={t("editProfile")}
                    >
                      <UserCog className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setManaging(i)}
                      title={t("manageDistricts")}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setReassigning(i)}
                      title={t("changePrimary")}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 hover:text-red-700 hover:bg-red-50"
                      onClick={() => handleDelete(i.node_id, i.trade_name)}
                      title={t("deleteInspector")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <CreateInspectorModal
          districts={availableDistricts}
          onClose={() => setShowCreate(false)}
          onCreated={(res) => {
            setShowCreate(false);
            setCredentials(res);
            refresh();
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
          districts={districts.filter(
            (d) =>
              !districtOwners.has(d.district_id) ||
              districtOwners.get(d.district_id)?.node_id ===
                reassigning.node_id,
          )}
          onClose={() => setReassigning(null)}
          onSaved={() => {
            setReassigning(null);
            refresh();
          }}
        />
      )}

      {editing && (
        <EditInspectorModal
          inspector={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}

      {managing && (
        <ManageDistrictsModal
          inspector={managing}
          allDistricts={districts}
          districtOwners={districtOwners}
          onClose={() => setManaging(null)}
          onSaved={() => {
            setManaging(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

// ── Edit inspector details modal ───────────────────────────────────────────

function EditInspectorModal({
  inspector,
  onClose,
  onSaved,
}: {
  inspector: AdminInspectorItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("inspectorsPage");
  const tCommon = useTranslations("common");
  const [form, setForm] = useState({
    trade_name: inspector.trade_name,
    legal_name: inspector.legal_name,
    contact_name: inspector.contact_name,
    contact_phone: inspector.contact_phone,
  });
  const [saving, setSaving] = useState(false);

  const valid =
    form.trade_name.trim().length >= 2 &&
    form.legal_name.trim().length >= 2 &&
    form.contact_name.trim().length >= 2 &&
    /^[6-9][0-9]{9}$/.test(form.contact_phone.trim());

  const save = async () => {
    setSaving(true);
    try {
      await apiPatch(`/v1/admin/inspectors/${inspector.node_id}`, {
        trade_name: form.trade_name.trim(),
        legal_name: form.legal_name.trim(),
        contact_name: form.contact_name.trim(),
        contact_phone: form.contact_phone.trim(),
      });
      toast.success(t("savedMessage"));
      onSaved();
    } catch (err) {
      toast.error(extractError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <p className="font-semibold">{t("editProfileTitle")}</p>
            {/* The login email is held in Cognito and is not editable here. */}
            <p className="mt-0.5 text-xs text-muted-foreground">{inspector.contact_email}</p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={tCommon("close")}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-3">
          <div>
            <Label>{t("displayName")}</Label>
            <Input
              value={form.trade_name}
              onChange={(e) => setForm({ ...form, trade_name: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("officerName")}</Label>
            <Input
              value={form.legal_name}
              onChange={(e) => setForm({ ...form, legal_name: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("contactName")}</Label>
            <Input
              value={form.contact_name}
              onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("contactPhone")}</Label>
            <Input
              value={form.contact_phone}
              onChange={(e) => setForm({ ...form, contact_phone: e.target.value })}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {tCommon("cancel")}
          </Button>
          <Button onClick={save} disabled={!valid || saving}>
            {saving ? tCommon("saving") : tCommon("save")}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── Manage districts modal ─────────────────────────────────────────────────

function ManageDistrictsModal({
  inspector,
  allDistricts,
  districtOwners,
  onClose,
  onSaved,
}: {
  inspector: AdminInspectorItem;
  allDistricts: GeographyDistrict[];
  districtOwners: Map<string, AdminInspectorItem>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("inspectorsPage");
  const tCommon = useTranslations("common");
  const initial = new Set(
    (inspector.districts?.length
      ? inspector.districts
      : [{ district_id: inspector.district_id }]
    ).map((d) => d.district_id),
  );
  const [selected, setSelected] = useState<Set<string>>(initial);
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!selected.has(inspector.district_id)) {
      toast.error(t("primaryRequired"));
      return;
    }
    setBusy(true);
    try {
      await apiPut<AdminInspectorDistrictsResponse>(
        `/v1/admin/inspectors/${inspector.node_id}/districts`,
        { district_ids: Array.from(selected) },
      );
      toast.success(t("districtsUpdated"));
      onSaved();
    } catch (err) {
      toast.error(extractError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white rounded-lg w-full max-w-lg max-h-[90vh] overflow-y-auto"
      >
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">{t("manageDistricts")}</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {t("primaryLabel", {
                name: inspector.trade_name,
                district: inspector.district,
              })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4">
          <p className="text-xs text-gray-500 mb-3">{t("manageDescription")}</p>
          <div className="space-y-1 max-h-[50vh] overflow-y-auto pr-1">
            {allDistricts.map((d) => {
              const owner = districtOwners.get(d.district_id);
              const ownedByOther = owner && owner.node_id !== inspector.node_id;
              const isPrimary = d.district_id === inspector.district_id;
              return (
                <label
                  key={d.district_id}
                  className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded text-sm ${
                    ownedByOther
                      ? "opacity-50 cursor-not-allowed"
                      : "cursor-pointer hover:bg-gray-50"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selected.has(d.district_id)}
                      disabled={ownedByOther}
                      onChange={() => toggle(d.district_id)}
                    />
                    <span>{d.name}</span>
                    {isPrimary && (
                      <span className="text-[10px] uppercase font-medium text-violet-700 px-1.5 py-0.5 rounded bg-violet-50">
                        {t("primary")}
                      </span>
                    )}
                  </span>
                  {ownedByOther && (
                    <span className="text-[11px] text-gray-500 truncate max-w-[40%]">
                      {owner!.trade_name}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {tCommon("cancel")}
          </Button>
          <Button type="submit" disabled={busy || selected.size === 0}>
            {busy ? t("saving") : tCommon("save")}
          </Button>
        </div>
      </form>
    </div>
  );
}

// ── Create modal ────────────────────────────────────────────────────────────

function CreateInspectorModal({
  districts,
  onClose,
  onCreated,
}: {
  districts: GeographyDistrict[];
  onClose: () => void;
  onCreated: (res: AdminCreateInspectorResponse) => void;
}) {
  const t = useTranslations("inspectorsPage");
  const tCommon = useTranslations("common");
  const [form, setForm] = useState<AdminCreateInspectorRequest>({
    trade_name: "",
    legal_name: "",
    contact_name: "",
    contact_email: "",
    contact_phone: "",
    district_id: districts[0]?.district_id ?? "",
    state: "Punjab",
    initial_password: "",
  });
  const [busy, setBusy] = useState(false);

  // Auto-populate trade_name from district if empty
  useEffect(() => {
    if (!form.trade_name && form.district_id) {
      const d = districts.find((d) => d.district_id === form.district_id);
      if (d) setForm((f) => ({ ...f, trade_name: `Inspector — ${d.name}` }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.district_id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiPost<AdminCreateInspectorResponse>(
        "/v1/admin/inspectors",
        form,
      );
      toast.success(
        t("createdFor", {
          district:
            districts.find((d) => d.district_id === form.district_id)?.name ??
            t("districtFallback"),
        }),
      );
      onCreated(res);
    } catch (err) {
      toast.error(extractError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white rounded-lg w-full max-w-lg max-h-[90vh] overflow-y-auto"
      >
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t("newInspector")}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4 space-y-3">
          <div>
            <Label htmlFor="district_id">{t("district")}</Label>
            <select
              id="district_id"
              value={form.district_id}
              onChange={(e) =>
                setForm({ ...form, district_id: e.target.value })
              }
              className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
              required
            >
              {districts.length === 0 && (
                <option value="">{t("noFreeDistricts")}</option>
              )}
              {districts.map((d) => (
                <option key={d.district_id} value={d.district_id}>
                  {d.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-1">
              {t("freeDistrictHint")}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field
              label={t("displayName")}
              value={form.trade_name}
              onChange={(v) => setForm({ ...form, trade_name: v })}
              required
            />
            <Field
              label={t("legalName")}
              value={form.legal_name}
              onChange={(v) => setForm({ ...form, legal_name: v })}
              required
            />
          </div>
          <Field
            label={t("contactName")}
            value={form.contact_name}
            onChange={(v) => setForm({ ...form, contact_name: v })}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field
              label={t("email")}
              value={form.contact_email}
              type="email"
              onChange={(v) => setForm({ ...form, contact_email: v })}
              required
            />
            <Field
              label={t("phoneDigits")}
              value={form.contact_phone}
              onChange={(v) => setForm({ ...form, contact_phone: v })}
              required
            />
          </div>
          <Field
            label={t("initialPassword")}
            value={form.initial_password}
            type="text"
            hint={t("passwordHint")}
            onChange={(v) => setForm({ ...form, initial_password: v })}
            required
          />
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {tCommon("cancel")}
          </Button>
          <Button type="submit" disabled={busy || districts.length === 0}>
            {busy ? t("creating") : t("create")}
          </Button>
        </div>
      </form>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div>
      <Label>{label}</Label>
      <Input
        type={type}
        value={value}
        required={required}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && <p className="text-xs text-gray-500 mt-1">{hint}</p>}
    </div>
  );
}

// ── Credentials modal ───────────────────────────────────────────────────────

function CredentialsModal({
  credentials,
  onClose,
}: {
  credentials: AdminCreateInspectorResponse;
  onClose: () => void;
}) {
  const t = useTranslations("inspectorsPage");
  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success(t("copied"));
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">
            {t("created")}
          </h2>
          <p className="text-xs text-gray-500 mt-1">{t("credentialsHint")}</p>
        </div>
        <div className="px-6 py-4 space-y-3 text-sm">
          <CredRow label="UFID" value={credentials.ufid} onCopy={copy} />
          <CredRow
            label={t("signInEmail")}
            value={credentials.cognito_username}
            onCopy={copy}
          />
          <CredRow
            label={t("initialPassword")}
            value={credentials.initial_password}
            onCopy={copy}
          />
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end">
          <Button onClick={onClose}>{t("done")}</Button>
        </div>
      </div>
    </div>
  );
}

function CredRow({
  label,
  value,
  onCopy,
}: {
  label: string;
  value: string;
  onCopy: (v: string) => void;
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
  );
}

// ── Reassign modal ──────────────────────────────────────────────────────────

function ReassignModal({
  inspector,
  districts,
  onClose,
  onSaved,
}: {
  inspector: AdminInspectorItem;
  districts: GeographyDistrict[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("inspectorsPage");
  const tCommon = useTranslations("common");
  const [districtId, setDistrictId] = useState(inspector.district_id);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (districtId === inspector.district_id) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await apiPatch(`/v1/admin/inspectors/${inspector.node_id}/reassign`, {
        district_id: districtId,
      });
      toast.success(t("reassignedMessage"));
      onSaved();
    } catch (err) {
      toast.error(extractError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-md">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold">{t("reassign")}</h2>
          <p className="text-xs text-gray-500 mt-1">
            {t("currently", {
              name: inspector.trade_name,
              district: inspector.district,
            })}
          </p>
        </div>
        <div className="px-6 py-4">
          <Label>{t("newDistrict")}</Label>
          <select
            value={districtId}
            onChange={(e) => setDistrictId(e.target.value)}
            className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
          >
            {districts.map((d) => (
              <option key={d.district_id} value={d.district_id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {tCommon("cancel")}
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? t("saving") : t("reassign")}
          </Button>
        </div>
      </form>
    </div>
  );
}
