"use client";

import { Fragment, useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Pencil,
  Trash2,
  ShieldOff,
  ShieldCheck,
  RotateCcw,
  XCircle,
  CheckCircle2,
  Clock,
  AlertCircle,
  Search,
  X,
  Eye,
  FileText,
  Image as ImageIcon,
  MapPin,
  Phone,
  Mail,
  Building2,
  BadgeCheck,
  AlertOctagon,
  Boxes,
  Receipt,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { apiGet, apiDelete, apiPatch, apiPut } from "@/lib/api";
import { AdminRegistryTabs } from "@/components/PortalSectionTabs";
import { INDIAN_STATES, DEFAULT_STATE } from "@/lib/states";
import type {
  FirmListItem,
  AdminNodeListResponse,
  DistrictListResponse,
  GeographyDistrict,
  NodeStatus,
  NodeType,
} from "@/types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

type SortDir = "asc" | "desc";

function StatusBadge({ status }: { status: NodeStatus }) {
  const t = useTranslations("status");
  if (status === "APPROVED")
    return (
      <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1 text-xs">
        <CheckCircle2 className="h-2.5 w-2.5" /> {t("approved")}
      </Badge>
    );
  if (status === "REJECTED")
    return (
      <Badge variant="destructive" className="gap-1 text-xs">
        <XCircle className="h-2.5 w-2.5" /> {t("rejected")}
      </Badge>
    );
  if (status === "SUSPENDED")
    return (
      <Badge
        variant="outline"
        className="border-amber-300 bg-amber-50 text-amber-800 gap-1 text-xs"
      >
        <AlertCircle className="h-2.5 w-2.5" /> {t("suspended")}
      </Badge>
    );
  return (
    <Badge variant="secondary" className="gap-1 text-xs">
      <Clock className="h-2.5 w-2.5" /> {t("pending")}
    </Badge>
  );
}

// ─── Delete confirmation dialog ───────────────────────────────────────────────

function DeleteDialog({
  firm,
  onClose,
  onConfirm,
  isLoading,
}: {
  firm: FirmListItem;
  onClose: () => void;
  onConfirm: () => void;
  isLoading: boolean;
}) {
  const t = useTranslations("nodesPage");
  const tCommon = useTranslations("common");
  const [step, setStep] = useState<1 | 2>(1);
  const [nameInput, setNameInput] = useState("");
  const matches =
    nameInput.trim().toLowerCase() === firm.trade_name.trim().toLowerCase();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
        <div className="px-6 py-5 border-b border-gray-100">
          <h2 className="text-base font-semibold text-gray-900">
            {t("deleteFirm")}
          </h2>
          <p className="text-sm text-gray-500 mt-0.5">{firm.trade_name}</p>
        </div>

        <div className="px-6 py-5">
          {step === 1 ? (
            <>
              <div className="rounded-lg bg-red-50 border border-red-200 p-4 mb-4">
                <p className="text-sm text-red-800 font-medium">
                  {t("cannotUndo")}
                </p>
                <p className="text-sm text-red-700 mt-1">
                  {t("deleteWarning")}
                </p>
              </div>
              <p className="text-sm text-gray-600">
                {t("deleteQuestion", { name: firm.trade_name })}
              </p>
            </>
          ) : (
            <>
              <p className="text-sm text-gray-700 mb-3">
                {t("typeName", { name: firm.trade_name })}
              </p>
              <Input
                autoFocus
                placeholder={t("typeNamePlaceholder")}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                className={
                  matches ? "border-red-400 focus-visible:ring-red-400" : ""
                }
              />
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={isLoading}>
            {tCommon("cancel")}
          </Button>
          {step === 1 ? (
            <Button variant="destructive" onClick={() => setStep(2)}>
              {t("continue")}
            </Button>
          ) : (
            <Button
              variant="destructive"
              disabled={!matches || isLoading}
              onClick={onConfirm}
            >
              {isLoading ? t("deleting") : t("deletePermanently")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Edit drawer ──────────────────────────────────────────────────────────────

function EditDrawer({
  firm,
  onClose,
  onSaved,
}: {
  firm: FirmListItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("nodesPage");
  const tCommon = useTranslations("common");
  const tRoles = useTranslations("roles");
  const [form, setForm] = useState({
    node_type: firm.node_type,
    trade_name: firm.trade_name,
    legal_name: firm.legal_name,
    license_no: firm.license_no,
    license_authority: firm.license_authority,
    license_validity: firm.license_validity.slice(0, 10),
    cin: firm.cin ?? "",
    gstin: firm.gstin,
    address: firm.address,
    district: firm.district,
    district_id: firm.district_id,
    state: firm.state ?? DEFAULT_STATE,
    pincode: firm.pincode,
    police_station: firm.police_station ?? "",
    contact_name: firm.contact_name,
    contact_phone: firm.contact_phone,
    contact_email: firm.contact_email,
    drug_license_doc: firm.drug_license_doc ?? "",
    gst_cert_doc: firm.gst_cert_doc ?? "",
    // Preserve the existing CIN doc key so the backend validator (which
    // requires it for MFR/CFA) doesn't reject the edit. EditDrawer doesn't
    // surface a re-upload UI — admins use the firm's own reapply flow for
    // document changes, or the ReviewDrawer to view the current doc.
    cin_doc_s3_key: firm.cin_doc_s3_key ?? "",
  });
  const districtsQ = useQuery<DistrictListResponse>({
    queryKey: ["geo", "districts", form.state],
    queryFn: () =>
      apiGet<DistrictListResponse>(
        `/v1/geography/districts?state=${encodeURIComponent(form.state)}`,
      ),
  });
  const districts: GeographyDistrict[] = districtsQ.data?.items ?? [];
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const set =
    (k: string) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm((f) => ({ ...f, [k]: e.target.value }));

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiPut(`/v1/admin/nodes/${firm.node_id}`, {
        ...form,
        cin: form.cin || null,
        police_station: form.police_station || null,
        drug_license_doc: form.drug_license_doc || null,
        gst_cert_doc: form.gst_cert_doc || null,
        cin_doc_s3_key: form.cin_doc_s3_key || null,
        additional_licenses: firm.additional_licenses,
        premise_photos: firm.premise_photos,
      });
      toast.success(t("updated"));
      onSaved();
      onClose();
    } catch (err: any) {
      toast.error(err.message ?? t("updateFailed"));
    } finally {
      setSaving(false);
    }
  };

  const Field = ({
    label,
    k,
    type = "text",
    disabled = false,
  }: {
    label: string;
    k: string;
    type?: string;
    disabled?: boolean;
  }) => (
    <div>
      <label className="block text-xs font-medium text-gray-600 mb-1">
        {label}
      </label>
      <Input
        type={type}
        value={(form as any)[k]}
        onChange={set(k)}
        disabled={disabled}
        className={`text-sm ${disabled ? "bg-gray-50 text-gray-500" : ""}`}
      />
    </div>
  );

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <div className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-lg bg-white shadow-2xl flex flex-col">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-gray-900">
              {t("editFirm")}
            </h2>
            <p className="text-xs text-gray-500">{firm.ufid ?? firm.node_id}</p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              {t("nodeType")}
            </label>
            <select
              className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm"
              value={form.node_type}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  node_type: e.target.value as NodeType,
                }))
              }
            >
              <option value="MANUFACTURER">{tRoles("MANUFACTURER")}</option>
              <option value="CF_AGENT">{tRoles("CF_AGENT")}</option>
              <option value="INSPECTOR">{tRoles("INSPECTOR")}</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t("tradeName")} k="trade_name" />
            <Field label={t("legalName")} k="legal_name" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t("licenceNo")} k="license_no" />
            <Field label={t("licenceAuthority")} k="license_authority" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field
              label={t("licenceValidity")}
              k="license_validity"
              type="date"
            />
            <Field label="CIN" k="cin" disabled />
          </div>
          <Field label="GSTIN" k="gstin" disabled />
          <Field label={t("address")} k="address" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                {t("district")}
              </label>
              <select
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm"
                value={form.district_id}
                onChange={(e) => {
                  const district = districts.find(
                    (item) => item.district_id === e.target.value,
                  );
                  setForm((current) => ({
                    ...current,
                    district_id: e.target.value,
                    district: district?.name ?? current.district,
                  }));
                }}
                disabled={districtsQ.isLoading}
              >
                <option value={form.district_id}>{form.district}</option>
                {districts
                  .filter((item) => item.district_id !== form.district_id)
                  .map((item) => (
                    <option key={item.district_id} value={item.district_id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                {t("state")}
              </label>
              <select
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm"
                value={form.state}
                onChange={(e) =>
                  setForm((f) => ({ ...f, state: e.target.value }))
                }
              >
                {INDIAN_STATES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t("pincode")} k="pincode" />
            <Field label={t("policeStation")} k="police_station" />
          </div>
          <Separator />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t("contactName")} k="contact_name" />
            <Field label={t("contactPhone")} k="contact_phone" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              {t("contactEmail")}
            </label>
            <Input
              value={form.contact_email}
              disabled
              className="text-sm bg-gray-50 text-gray-400"
            />
            <p className="text-xs text-gray-400 mt-1">{t("emailFixed")}</p>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {tCommon("cancel")}
          </Button>
          <Button onClick={() => setConfirmOpen(true)} disabled={saving}>
            {saving ? t("saving") : t("saveChanges")}
          </Button>
        </div>
      </div>

      {/* Confirmation before saving */}
      {confirmOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm">
            <div className="px-6 py-5">
              <h3 className="text-base font-semibold text-gray-900 mb-2">
                {t("confirmChanges")}
              </h3>
              <p className="text-sm text-gray-600">
                {t("confirmDescription", { name: firm.trade_name })}
              </p>
            </div>
            <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
                {tCommon("back")}
              </Button>
              <Button
                onClick={() => {
                  setConfirmOpen(false);
                  handleSave();
                }}
                disabled={saving}
              >
                {t("confirmSave")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ─── Review drawer (read-only details + approve/reject) ─────────────────────

const DOC_VERIFY_STYLE: Record<string, string> = {
  VERIFIED: "bg-green-100 text-green-700",
  PENDING: "bg-slate-100 text-slate-600",
  MISMATCH: "bg-red-100 text-red-700",
  UNREADABLE: "bg-amber-100 text-amber-800",
  SKIPPED: "bg-slate-100 text-slate-500",
  INACTIVE: "bg-red-100 text-red-700",
  NOT_FOUND: "bg-red-100 text-red-700",
  UNAVAILABLE: "bg-slate-100 text-slate-500",
};

function DocChip({ status }: { status: string }) {
  return (
    <span
      className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded font-semibold ${DOC_VERIFY_STYLE[status] ?? "bg-slate-100 text-slate-600"}`}
    >
      {status}
    </span>
  );
}

async function openDocInNewTab(key: string) {
  try {
    const res = await apiGet<{ url: string }>(
      `/v1/admin/documents/view?key=${encodeURIComponent(key)}`,
    );
    window.open(res.url, "_blank", "noopener");
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to load document";
    toast.error(msg);
  }
}

function InfoRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-3 py-1 text-sm">
      <span className="text-xs text-gray-500 uppercase tracking-wide">
        {label}
      </span>
      <span className={`text-gray-900 ${mono ? "font-mono text-xs" : ""}`}>
        {value || "—"}
      </span>
    </div>
  );
}

function Section({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ElementType;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-1">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 flex items-center gap-1.5">
        <Icon className="h-3.5 w-3.5" />
        {title}
      </h3>
      <div className="bg-slate-50/60 border border-slate-100 rounded-lg px-3 py-2">
        {children}
      </div>
    </section>
  );
}

function DocCard({
  label,
  s3Key,
  verification,
}: {
  label: string;
  s3Key: string | null;
  verification?: string;
}) {
  const t = useTranslations("nodesPage");
  return (
    <div className="flex items-center justify-between gap-2 bg-white border border-gray-200 rounded-lg px-3 py-2.5">
      <div className="flex items-center gap-2 min-w-0">
        <FileText className="h-4 w-4 text-gray-400 shrink-0" />
        <div className="min-w-0">
          <p className="text-xs font-medium text-gray-900 truncate">{label}</p>
          <p className="text-[10px] text-gray-400 truncate">
            {s3Key ?? t("notUploaded")}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {verification && <DocChip status={verification} />}
        {s3Key ? (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => openDocInNewTab(s3Key)}
          >
            <Eye className="h-3 w-3 mr-1" /> {t("view")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

type FirmActivity = {
  node_id: string;
  holdings: Array<{
    drug_code: string;
    generic_name: string;
    schedule_class: "H" | "H1" | "X";
    qty: number;
    batches: number;
  }>;
  recent_transactions: Array<{
    txn_id: string;
    txn_type: string;
    status: string;
    qty: number;
    drug_generic_name: string | null;
    drug_code: string | null;
    from_trade_name: string | null;
    to_trade_name: string | null;
    from_is_self: boolean;
    invoice_no: string;
    logged_at: string;
  }>;
};

function ReviewDrawer({
  firm,
  onClose,
  onApproved,
  onRejected,
}: {
  firm: FirmListItem;
  onClose: () => void;
  onApproved: () => void;
  onRejected: () => void;
}) {
  const t = useTranslations("nodesPage");
  const tCommon = useTranslations("common");
  const tRoles = useTranslations("roles");
  const tStatus = useTranslations("status");
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  const { data: activity } = useQuery<FirmActivity>({
    queryKey: ["admin", "node-activity", firm.node_id],
    queryFn: () =>
      apiGet(`/v1/admin/nodes/${firm.node_id}/activity?txn_limit=6`),
  });

  const approveMut = useMutation({
    mutationFn: () => apiPatch(`/v1/admin/nodes/${firm.node_id}/approve`),
    onSuccess: () => {
      toast.success(t("approvedMessage"));
      onApproved();
      onClose();
    },
    onError: (err: Error) => toast.error(err.message ?? t("approvalFailed")),
  });

  const rejectMut = useMutation({
    mutationFn: () =>
      apiPatch(`/v1/admin/nodes/${firm.node_id}/reject`, {
        reason: rejectReason.trim(),
      }),
    onSuccess: () => {
      toast.success(t("rejectedMessage"));
      onRejected();
      onClose();
    },
    onError: (err: Error) => toast.error(err.message ?? t("rejectionFailed")),
  });

  const isPending = firm.status === "PENDING";
  const validity = firm.license_validity?.slice(0, 10);
  const validityDate = validity ? new Date(validity) : null;
  const daysToExpiry = validityDate
    ? Math.ceil((validityDate.getTime() - Date.now()) / 86_400_000)
    : null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <div className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-2xl bg-white shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h2 className="text-base font-semibold text-gray-900 truncate">
                {firm.trade_name}
              </h2>
              <StatusBadge status={firm.status} />
            </div>
            <p className="text-xs text-gray-500 truncate">
              {firm.ufid ?? "—"} · {tRoles(firm.node_type)} ·
              <span className="ml-1">{firm.legal_name}</span>
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <Section title={t("identityContact")} icon={Building2}>
            <InfoRow label={t("tradeName")} value={firm.trade_name} />
            <InfoRow label={t("legalName")} value={firm.legal_name} />
            <InfoRow label="UFID" value={firm.ufid ?? "—"} mono />
            <InfoRow
              label={t("contactName")}
              value={
                <>
                  <Phone className="inline h-3 w-3 mr-1 text-gray-400" />
                  {firm.contact_phone} ·{" "}
                  <Mail className="inline h-3 w-3 mx-1 text-gray-400" />
                  {firm.contact_email}
                </>
              }
            />
            <InfoRow label={t("authorised")} value={firm.contact_name} />
          </Section>

          <Section title={t("address")} icon={MapPin}>
            <InfoRow label={t("address")} value={firm.address} />
            <InfoRow label={t("district")} value={firm.district} />
            <InfoRow label={t("state")} value={firm.state} />
            <InfoRow label={t("pincode")} value={firm.pincode} mono />
            <InfoRow
              label={t("policeStationShort")}
              value={firm.police_station ?? "—"}
            />
          </Section>

          <Section title={t("drugLicence")} icon={BadgeCheck}>
            <InfoRow label={t("licenceNo")} value={firm.license_no} mono />
            <InfoRow label={t("authority")} value={firm.license_authority} />
            <InfoRow
              label={t("validity")}
              value={
                <span
                  className={
                    daysToExpiry !== null && daysToExpiry < 0
                      ? "text-red-700 font-medium"
                      : daysToExpiry !== null && daysToExpiry <= 30
                        ? "text-amber-700 font-medium"
                        : ""
                  }
                >
                  {validity}
                  {daysToExpiry !== null && (
                    <span className="ml-2 text-xs text-gray-500">
                      (
                      {daysToExpiry < 0
                        ? t("expiredAgo", { count: -daysToExpiry })
                        : t("daysToExpiry", { count: daysToExpiry })}
                      )
                    </span>
                  )}
                </span>
              }
            />
            <div className="pt-2">
              <DocCard
                label={t("drugLicenceDocument")}
                s3Key={firm.drug_license_doc}
                verification={firm.drug_license_verification_status}
              />
            </div>
          </Section>

          <Section title={t("regulatoryIds")} icon={BadgeCheck}>
            <InfoRow label="GSTIN" value={firm.gstin} mono />
            <div className="pl-[120px] -mt-1 mb-1 flex items-center gap-2">
              <DocChip status={firm.gstin_verification_status} />
              {firm.gstin_verification_notes && (
                <span className="text-[11px] text-gray-500 truncate">
                  {firm.gstin_verification_notes}
                </span>
              )}
            </div>
            <InfoRow label="CIN" value={firm.cin ?? "—"} mono />
            <div className="pt-2 space-y-2">
              <DocCard
                label={t("gstCertificate")}
                s3Key={firm.gst_cert_doc}
                verification={firm.gst_cert_verification_status}
              />
              <DocCard
                label={t("cinCertificate")}
                s3Key={firm.cin_doc_s3_key}
              />
            </div>
          </Section>

          {firm.additional_licenses.length > 0 && (
            <Section
              title={t("additionalLicences", {
                count: firm.additional_licenses.length,
              })}
              icon={FileText}
            >
              <div className="space-y-2">
                {firm.additional_licenses.map((lic) => (
                  <div
                    key={lic.license_id}
                    className="bg-white border border-gray-200 rounded-lg p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-gray-900 truncate">
                        {lic.title}
                      </p>
                      <DocChip status={lic.verification_status} />
                    </div>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      {t("licenceSummary", {
                        number: lic.license_no,
                        authority: lic.license_authority ?? "—",
                        validity: lic.license_validity?.slice(0, 10) ?? "—",
                      })}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 mt-2 text-xs"
                      onClick={() => openDocInNewTab(lic.doc_s3_key)}
                    >
                      <Eye className="h-3 w-3 mr-1" /> {t("viewDocument")}
                    </Button>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {firm.premise_photos.length > 0 && (
            <Section
              title={t("premisePhotos", { count: firm.premise_photos.length })}
              icon={ImageIcon}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {firm.premise_photos.map((ph) => (
                  <button
                    key={ph.photo_id}
                    onClick={() => openDocInNewTab(ph.s3_key)}
                    className="bg-white border border-gray-200 rounded-lg p-2 hover:bg-gray-50 text-left"
                  >
                    <div className="aspect-square bg-gray-100 rounded flex items-center justify-center mb-1.5">
                      <ImageIcon className="h-5 w-5 text-gray-400" />
                    </div>
                    <p className="text-[11px] text-gray-700 truncate">
                      {ph.caption ?? t("premisePhoto")}
                    </p>
                    <p className="text-[10px] text-violet-700 mt-0.5">
                      {t("view")} →
                    </p>
                  </button>
                ))}
              </div>
            </Section>
          )}

          {activity &&
            (activity.holdings.length > 0 ||
              activity.recent_transactions.length > 0) && (
              <Section title={t("currentOperations")} icon={Boxes}>
                {activity.holdings.length > 0 ? (
                  <div className="mb-3">
                    <p className="text-[11px] uppercase tracking-wide text-gray-500 mb-1.5">
                      {t("stockInHand", { count: activity.holdings.length })}
                    </p>
                    <div className="bg-white border border-gray-200 rounded-lg divide-y max-h-44 overflow-y-auto">
                      {activity.holdings.slice(0, 8).map((h) => (
                        <div
                          key={h.drug_code}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                h.schedule_class === "X"
                                  ? "bg-red-100 text-red-700"
                                  : h.schedule_class === "H1"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {h.schedule_class}
                            </span>
                            <span className="font-medium text-gray-900 truncate">
                              {h.generic_name}
                            </span>
                            <span className="font-mono text-gray-400 text-[10px]">
                              {h.drug_code}
                            </span>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-semibold tabular-nums text-gray-900">
                              {h.qty.toLocaleString("en-IN")}
                            </p>
                            <p className="text-[10px] text-gray-400">
                              {t("batchCount", { count: h.batches })}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-gray-400 mb-3">{t("noStock")}</p>
                )}

                <p className="text-[11px] uppercase tracking-wide text-gray-500 mb-1.5 flex items-center gap-1.5">
                  <Receipt className="h-3 w-3" /> {t("recentTransactions")}
                </p>
                {activity.recent_transactions.length === 0 ? (
                  <p className="text-xs text-gray-400">{t("noTransactions")}</p>
                ) : (
                  <div className="bg-white border border-gray-200 rounded-lg divide-y">
                    {activity.recent_transactions.map((txn) => {
                      const dir = txn.from_is_self ? "out" : "in";
                      return (
                        <div
                          key={txn.txn_id}
                          className="px-3 py-2 text-xs flex items-start gap-2"
                        >
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                              dir === "out"
                                ? "bg-blue-100 text-blue-700"
                                : "bg-emerald-100 text-emerald-700"
                            }`}
                          >
                            {dir === "out" ? `→ ${t("out")}` : `← ${t("in")}`}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                              txn.status === "CONFIRMED"
                                ? "bg-green-100 text-green-700"
                                : txn.status === "REJECTED"
                                  ? "bg-red-100 text-red-700"
                                  : txn.status === "CANCELLED"
                                    ? "bg-gray-100 text-gray-600"
                                    : "bg-blue-100 text-blue-700"
                            }`}
                          >
                            {tStatus(txn.status.toLowerCase())}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-gray-700 truncate">
                              {dir === "out"
                                ? txn.to_trade_name
                                : txn.from_trade_name}
                            </p>
                            <p className="text-[10px] text-gray-500 truncate">
                              {t("transactionUnits", {
                                drug: txn.drug_generic_name ?? "—",
                                count: txn.qty,
                              })}
                            </p>
                          </div>
                          <span className="text-[10px] text-gray-400 shrink-0">
                            {new Date(txn.logged_at).toLocaleDateString(
                              "en-IN",
                              { day: "numeric", month: "short" },
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Section>
            )}

          {firm.status === "REJECTED" && firm.rejection_reason && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-red-700 mb-0.5 flex items-center gap-1">
                <AlertOctagon className="h-3.5 w-3.5" /> {t("rejectionReason")}
              </p>
              <p className="text-sm text-red-900">{firm.rejection_reason}</p>
            </div>
          )}
        </div>

        {/* Footer — decision bar */}
        <div className="px-6 py-3 border-t border-gray-100 bg-white">
          {!isPending ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-gray-500">
                {t("statusNoDecision", {
                  status: tStatus(firm.status.toLowerCase()),
                })}
              </p>
              <Button variant="outline" size="sm" onClick={onClose}>
                {tCommon("close")}
              </Button>
            </div>
          ) : rejecting ? (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-gray-700">
                {t("reasonForRejection")}{" "}
                <span className="text-red-600">*</span>
              </label>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder={t("rejectionPlaceholder")}
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/30"
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setRejecting(false);
                    setRejectReason("");
                  }}
                >
                  {tCommon("cancel")}
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={
                    rejectReason.trim().length < 5 || rejectMut.isPending
                  }
                  onClick={() => rejectMut.mutate()}
                >
                  {rejectMut.isPending ? t("rejecting") : t("confirmRejection")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-amber-700 flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" /> {t("reviewBeforeDecision")}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-700 border-red-200 hover:bg-red-50"
                  onClick={() => setRejecting(true)}
                >
                  <XCircle className="h-3.5 w-3.5 mr-1" /> {tCommon("reject")}
                </Button>
                <Button
                  size="sm"
                  className="bg-green-600 hover:bg-green-700 text-white"
                  onClick={() => approveMut.mutate()}
                  disabled={approveMut.isPending}
                >
                  <ShieldCheck className="h-3.5 w-3.5 mr-1" />
                  {approveMut.isPending ? t("approving") : t("approveFirm")}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AdminNodesPage() {
  const t = useTranslations("nodesPage");
  const tCommon = useTranslations("common");
  const tRoles = useTranslations("roles");
  const tStatus = useTranslations("status");
  const searchParams = useSearchParams();
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState("created_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [statusFilter, setStatusFilter] = useState<string>(
    searchParams.get("status") ?? "",
  );
  const [typeFilter, setTypeFilter] = useState<string>(
    searchParams.get("node_type") ?? "",
  );
  const [regionFilter, setRegionFilter] = useState<string>(
    searchParams.get("region") ?? "",
  );
  const [expiringDays, setExpiringDays] = useState<string>(
    searchParams.get("expiring_days") ?? "",
  );
  const [docsFilter, setDocsFilter] = useState<string>(
    searchParams.get("docs") ?? "",
  );
  const [search, setSearch] = useState<string>(
    searchParams.get("search") ?? "",
  );

  const [editFirm, setEditFirm] = useState<FirmListItem | null>(null);
  const [deleteFirm, setDeleteFirm] = useState<FirmListItem | null>(null);
  const [reviewFirm, setReviewFirm] = useState<FirmListItem | null>(null);

  const PAGE_SIZE = 20;

  const params = new URLSearchParams();
  if (statusFilter) params.set("status", statusFilter);
  if (typeFilter) params.set("node_type", typeFilter);
  if (regionFilter) params.set("region", regionFilter);
  if (expiringDays) params.set("expiring_within_days", expiringDays);
  if (docsFilter) params.set("docs", docsFilter);
  params.set("page", String(page));
  params.set("page_size", String(PAGE_SIZE));
  params.set("sort_by", sortBy);
  params.set("sort_dir", sortDir);

  const { data, isLoading } = useQuery<AdminNodeListResponse>({
    queryKey: [
      "admin",
      "nodes",
      statusFilter,
      typeFilter,
      regionFilter,
      expiringDays,
      docsFilter,
      page,
      sortBy,
      sortDir,
    ],
    queryFn: () => apiGet(`/v1/admin/nodes?${params}`),
  });

  // ── Delete ────────────────────────────────────────────────────────────────
  const deleteMut = useMutation({
    mutationFn: (nodeId: string) => apiDelete(`/v1/admin/nodes/${nodeId}`),
    onSuccess: () => {
      toast.success(t("deleted"));
      setDeleteFirm(null);
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err: any) => toast.error(err.message ?? t("deletionFailed")),
  });

  // ── Status actions ────────────────────────────────────────────────────────
  const suspendMut = useMutation({
    mutationFn: (nodeId: string) =>
      apiPatch(`/v1/admin/nodes/${nodeId}/suspend`),
    onSuccess: () => {
      toast.success(t("suspended"));
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err: any) => toast.error(err.message ?? t("suspendFailed")),
  });

  const reinstateMut = useMutation({
    mutationFn: (nodeId: string) =>
      apiPatch(`/v1/admin/nodes/${nodeId}/reinstate`),
    onSuccess: () => {
      toast.success(t("reinstated"));
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err: any) => toast.error(err.message ?? t("reinstateFailed")),
  });

  // ── Sort toggle ───────────────────────────────────────────────────────────
  const toggleSort = (k: string) => {
    if (sortBy === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(k);
      setSortDir("asc");
    }
    setPage(1);
  };

  const SortTh = ({ label, field }: { label: string; field: string }) => {
    const active = sortBy === field;
    return (
      <th
        className="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide cursor-pointer select-none whitespace-nowrap group"
        onClick={() => toggleSort(field)}
      >
        <span className="flex items-center gap-1">
          {label}
          {active ? (
            sortDir === "asc" ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )
          ) : (
            <ChevronsUpDown className="h-3 w-3 opacity-0 group-hover:opacity-40" />
          )}
        </span>
      </th>
    );
  };

  // ── Client-side search filter on loaded page ──────────────────────────────
  const items = (data?.items ?? []).filter((f) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      f.trade_name.toLowerCase().includes(q) ||
      f.legal_name.toLowerCase().includes(q) ||
      f.gstin.toLowerCase().includes(q) ||
      f.license_no.toLowerCase().includes(q) ||
      (f.ufid ?? "").toLowerCase().includes(q)
    );
  });

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 1;

  return (
    <div className="p-4 sm:p-6 space-y-4 max-w-[1400px] mx-auto">
      <AdminRegistryTabs />
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("allFirms")}</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {data ? t("totalNodes", { count: data.total }) : tCommon("loading")}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400 pointer-events-none" />
          <Input
            placeholder={t("searchPlaceholder")}
            className="pl-8 w-64 text-sm h-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <Select
          value={statusFilter || "all"}
          onValueChange={(v) => {
            setStatusFilter(v === "all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-36 h-9 text-sm">
            <SelectValue placeholder={t("allStatuses")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("allStatuses")}</SelectItem>
            <SelectItem value="PENDING">{tStatus("pending")}</SelectItem>
            <SelectItem value="APPROVED">{tStatus("approved")}</SelectItem>
            <SelectItem value="REJECTED">{tStatus("rejected")}</SelectItem>
            <SelectItem value="SUSPENDED">{tStatus("suspended")}</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={typeFilter || "all"}
          onValueChange={(v) => {
            setTypeFilter(v === "all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-36 h-9 text-sm">
            <SelectValue placeholder={t("allTypes")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("allTypes")}</SelectItem>
            <SelectItem value="MANUFACTURER">
              {tRoles("MANUFACTURER")}
            </SelectItem>
            <SelectItem value="CF_AGENT">{tRoles("CF_AGENT")}</SelectItem>
            <SelectItem value="INSPECTOR">{tRoles("INSPECTOR")}</SelectItem>
            <SelectItem value="ADMIN">{tRoles("ADMIN")}</SelectItem>
          </SelectContent>
        </Select>

        {(statusFilter ||
          typeFilter ||
          regionFilter ||
          expiringDays ||
          docsFilter ||
          search) && (
          <Button
            variant="ghost"
            size="sm"
            className="h-9 text-gray-500"
            onClick={() => {
              setStatusFilter("");
              setTypeFilter("");
              setRegionFilter("");
              setExpiringDays("");
              setDocsFilter("");
              setSearch("");
              setPage(1);
            }}
          >
            <X className="h-3.5 w-3.5 mr-1" /> {tCommon("clear")}
          </Button>
        )}
      </div>

      {/* Active deep-link filters from dashboard click-throughs */}
      {(expiringDays || regionFilter || docsFilter) && (
        <div className="flex flex-wrap gap-2">
          {expiringDays && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
              <span>
                {t("expiringFilter", { count: Number(expiringDays) })}
              </span>
              <button
                onClick={() => setExpiringDays("")}
                className="hover:bg-amber-100 rounded p-0.5"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {docsFilter === "bad" && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-900">
              <span>{t("rejectedDocsFilter")}</span>
              <button
                onClick={() => setDocsFilter("")}
                className="hover:bg-red-100 rounded p-0.5"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {regionFilter && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-violet-50 border border-violet-200 rounded-md text-xs text-violet-900">
              <span>
                {t("region", {
                  region:
                    regionFilter === "punjab"
                      ? t("punjab")
                      : t("outsidePunjab"),
                })}
              </span>
              <button
                onClick={() => setRegionFilter("")}
                className="hover:bg-violet-100 rounded p-0.5"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <SortTh label="UFID" field="ufid" />
                <SortTh label={t("tradeName")} field="trade_name" />
                <SortTh label={t("type")} field="node_type" />
                <SortTh label={t("district")} field="district" />
                <SortTh label={t("status")} field="status" />
                <th className="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                  {t("licence")}
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                  GSTIN
                </th>
                <SortTh label={t("registered")} field="created_at" />
                <th className="px-3 py-2.5 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">
                  {t("actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {isLoading ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i}>
                    {Array.from({ length: 9 }).map((_, j) => (
                      <td key={j} className="px-3 py-3">
                        <div className="h-4 bg-gray-100 rounded animate-pulse" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-3 py-12 text-center text-sm text-gray-400"
                  >
                    {t("empty")}
                  </td>
                </tr>
              ) : (
                items.map((firm) => (
                  <tr
                    key={firm.node_id}
                    className="hover:bg-gray-50/50 cursor-pointer"
                    onClick={() => setReviewFirm(firm)}
                  >
                    <td className="px-3 py-2.5 font-mono text-xs text-gray-500">
                      {firm.ufid ?? "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-gray-900 truncate max-w-[160px]">
                        {firm.trade_name}
                      </p>
                      <p className="text-xs text-gray-400 truncate max-w-[160px]">
                        {firm.legal_name}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="text-xs text-gray-600">
                        {tRoles(firm.node_type)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-600">
                      {firm.district}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={firm.status} />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-gray-500 max-w-[120px] truncate">
                      {firm.license_no}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-gray-500">
                      {firm.gstin}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-500">
                      {new Date(firm.created_at).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "2-digit",
                      })}
                    </td>
                    <td
                      className="px-3 py-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-end gap-1">
                        {/* Review */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-gray-400 hover:text-violet-700"
                          title={t("reviewTooltip")}
                          onClick={() => setReviewFirm(firm)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>

                        {/* Edit */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-gray-400 hover:text-blue-600"
                          title={t("editTooltip")}
                          onClick={() => setEditFirm(firm)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>

                        {/* Suspend (if approved) */}
                        {firm.node_type !== "ADMIN" &&
                          firm.status === "APPROVED" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-gray-400 hover:text-amber-600"
                              title={t("suspendTooltip")}
                              onClick={() => suspendMut.mutate(firm.node_id)}
                              disabled={suspendMut.isPending}
                            >
                              <ShieldOff className="h-3.5 w-3.5" />
                            </Button>
                          )}

                        {/* Reinstate (if suspended) */}
                        {firm.node_type !== "ADMIN" &&
                          firm.status === "SUSPENDED" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-gray-400 hover:text-green-600"
                              title={t("reinstateTooltip")}
                              onClick={() => reinstateMut.mutate(firm.node_id)}
                              disabled={reinstateMut.isPending}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </Button>
                          )}

                        {/* Delete */}
                        {firm.node_type !== "ADMIN" && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-gray-400 hover:text-red-600"
                            title={t("deleteTooltip")}
                            onClick={() => setDeleteFirm(firm)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && data.total > PAGE_SIZE && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100">
            <p className="text-xs text-gray-500">
              {t("showing", {
                from: (page - 1) * PAGE_SIZE + 1,
                to: Math.min(page * PAGE_SIZE, data.total),
                total: data.total,
              })}
            </p>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <span className="text-xs text-gray-600 px-2">
                {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                disabled={page === totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Review drawer */}
      {reviewFirm && (
        <ReviewDrawer
          firm={reviewFirm}
          onClose={() => setReviewFirm(null)}
          onApproved={() => qc.invalidateQueries({ queryKey: ["admin"] })}
          onRejected={() => qc.invalidateQueries({ queryKey: ["admin"] })}
        />
      )}

      {/* Edit drawer */}
      {editFirm && (
        <EditDrawer
          firm={editFirm}
          onClose={() => setEditFirm(null)}
          onSaved={() => qc.invalidateQueries({ queryKey: ["admin"] })}
        />
      )}

      {/* Delete dialog */}
      {deleteFirm && (
        <DeleteDialog
          firm={deleteFirm}
          onClose={() => setDeleteFirm(null)}
          onConfirm={() => deleteMut.mutate(deleteFirm.node_id)}
          isLoading={deleteMut.isPending}
        />
      )}
    </div>
  );
}
