"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Plus,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  FileText,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Pencil,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, apiGet, apiPost, apiPut } from "@/lib/api";
import { fmtPacks, packsOf } from "@/lib/inventory";
import type {
  DestructionRequest,
  DestructionStatus,
  Formulation,
  FormulationListResponse,
  ScheduleClass,
} from "@/types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

type SortDir = "asc" | "desc";

function useSortable<T>(data: T[]) {
  const [key, setKey] = useState<keyof T | null>(null);
  const [dir, setDir] = useState<SortDir>("asc");

  const toggle = (k: keyof T) => {
    if (key === k) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setKey(k);
      setDir("asc");
    }
  };

  const sorted = useMemo(() => {
    if (!key) return data;
    return [...data].sort((a, b) => {
      const av = a[key] ?? "";
      const bv = b[key] ?? "";
      if (av < bv) return dir === "asc" ? -1 : 1;
      if (av > bv) return dir === "asc" ? 1 : -1;
      return 0;
    });
  }, [data, key, dir]);

  return { sorted, toggle, sortKey: key, sortDir: dir };
}

function SortTh<T>({
  label,
  field,
  sortKey,
  sortDir,
  onSort,
  className,
}: {
  label: string;
  field: keyof T;
  sortKey: keyof T | null;
  sortDir: SortDir;
  onSort: (k: keyof T) => void;
  className?: string;
}) {
  const active = sortKey === field;
  return (
    <th
      className={`px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide cursor-pointer select-none whitespace-nowrap group ${className ?? ""}`}
      onClick={() => onSort(field)}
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
          <ChevronsUpDown className="h-3 w-3 opacity-0 group-hover:opacity-50" />
        )}
      </span>
    </th>
  );
}

// ─── Status badge ─────────────────────────────────────────────────────────────

function ScheduleBadge({ cls }: { cls: ScheduleClass }) {
  if (cls === "X")
    return (
      <Badge className="bg-red-100 text-red-800 hover:bg-red-100">X</Badge>
    );
  if (cls === "H1")
    return (
      <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100">
        H1
      </Badge>
    );
  return <Badge variant="outline">H</Badge>;
}

// ─── GSTIN verification badge ─────────────────────────────────────────────────

function DocLink({ label, s3Key }: { label: string; s3Key: string | null }) {
  const t = useTranslations("adminViews");
  const [loading, setLoading] = useState(false);

  const open = async () => {
    if (!s3Key) return;
    setLoading(true);
    try {
      const data = await apiGet<{ url: string }>(
        `/v1/inspector/documents/view?key=${encodeURIComponent(s3Key)}`,
      );
      window.open(data.url, "_blank", "noopener,noreferrer");
    } catch {
      toast.error(t("documentLoadError"));
    } finally {
      setLoading(false);
    }
  };

  if (!s3Key)
    return (
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <XCircle className="h-3.5 w-3.5" /> {t("notUploaded", { label })}
      </div>
    );

  return (
    <button
      onClick={open}
      disabled={loading}
      className="flex items-center gap-1.5 text-xs text-blue-700 hover:underline disabled:opacity-50"
    >
      {loading ? (
        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <FileText className="h-3.5 w-3.5" />
      )}
      {label}
      <ExternalLink className="h-3 w-3 opacity-60" />
    </button>
  );
}

// ─── Confirm dialog ───────────────────────────────────────────────────────────

function ConfirmDialog({
  title,
  description,
  confirmLabel,
  confirmVariant = "default",
  loading,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  confirmVariant?: "default" | "destructive";
  loading: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("adminViews");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <div>
          <p className="font-semibold">{title}</p>
          <p className="text-sm text-muted-foreground mt-1">{description}</p>
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={loading}>
            {t("cancel")}
          </Button>
          <Button
            variant={confirmVariant}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading && <RefreshCw className="mr-2 h-3 w-3 animate-spin" />}
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Formulation modal ────────────────────────────────────────────────────────

const SCHEDULE_OPTIONS: ScheduleClass[] = ["H", "H1", "X"];

function FormulationModal({
  initial,
  onClose,
}: {
  initial?: Formulation;
  onClose: () => void;
}) {
  const t = useTranslations("adminViews");
  const queryClient = useQueryClient();
  const isEdit = !!initial;
  const [form, setForm] = useState({
    drug_code: initial?.drug_code ?? "",
    generic_name: initial?.generic_name ?? "",
    brand_name: initial?.brand_name ?? "",
    pack_size: initial?.pack_size ?? "",
    schedule_class: initial?.schedule_class ?? ("H" as ScheduleClass),
    controlled_flag: initial?.controlled_flag ?? true,
    low_stock_threshold: initial?.low_stock_threshold?.toString() ?? "",
    high_stock_threshold: initial?.high_stock_threshold?.toString() ?? "",
  });

  const set = (k: string, v: string | boolean) =>
    setForm((f) => ({ ...f, [k]: v }));

  const thresholdError = (() => {
    const lo = form.low_stock_threshold
      ? Number(form.low_stock_threshold)
      : null;
    const hi = form.high_stock_threshold
      ? Number(form.high_stock_threshold)
      : null;
    if (lo !== null && (!Number.isFinite(lo) || lo < 0)) return t("lowInvalid");
    if (hi !== null && (!Number.isFinite(hi) || hi < 0))
      return t("highInvalid");
    if (lo !== null && hi !== null && lo >= hi) return t("thresholdOrder");
    return null;
  })();

  const mutation = useMutation({
    mutationFn: async () => {
      const lo = form.low_stock_threshold
        ? Number(form.low_stock_threshold)
        : null;
      const hi = form.high_stock_threshold
        ? Number(form.high_stock_threshold)
        : null;
      const body = {
        ...form,
        brand_name: form.brand_name || null,
        pack_size: form.pack_size || null,
        low_stock_threshold: lo,
        high_stock_threshold: hi,
      };
      if (isEdit) {
        const { drug_code, ...rest } = body;
        void drug_code;
        return apiPut(`/v1/inspector/formulations/${initial!.drug_code}`, rest);
      }
      return apiPost("/v1/inspector/formulations", body);
    },
    onSuccess: () => {
      toast.success(isEdit ? t("formulationUpdated") : t("formulationAdded"));
      queryClient.invalidateQueries({ queryKey: ["formulations"] });
      onClose();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const inputCls =
    "w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-6 space-y-4">
        <p className="font-semibold">
          {isEdit ? t("editFormulation") : t("addFormulation")}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t("drugCode")}</label>
            <input
              className={inputCls}
              placeholder={t("drugCodePlaceholder")}
              value={form.drug_code}
              onChange={(e) => set("drug_code", e.target.value)}
              disabled={isEdit}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t("schedule")}</label>
            <select
              className={inputCls}
              value={form.schedule_class}
              onChange={(e) => set("schedule_class", e.target.value)}
            >
              {SCHEDULE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2 space-y-1">
            <label className="text-xs font-medium">{t("genericName")}</label>
            <input
              className={inputCls}
              placeholder={t("genericPlaceholder")}
              value={form.generic_name}
              onChange={(e) => set("generic_name", e.target.value)}
            />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="text-xs font-medium">{t("brandName")}</label>
            <input
              className={inputCls}
              placeholder={t("optional")}
              value={form.brand_name}
              onChange={(e) => set("brand_name", e.target.value)}
            />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="text-xs font-medium">{t("packSize")}</label>
            <input
              className={inputCls}
              placeholder={t("packPlaceholder")}
              value={form.pack_size}
              onChange={(e) => set("pack_size", e.target.value)}
            />
            <p className="text-[11px] text-muted-foreground">{t("skuHint")}</p>
          </div>
          <div className="col-span-2 pt-2 border-t border-slate-100">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">
              {t("thresholds")}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">{t("low")}</label>
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  placeholder={t("lowPlaceholder")}
                  value={form.low_stock_threshold}
                  onChange={(e) => set("low_stock_threshold", e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">{t("high")}</label>
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  placeholder={t("highPlaceholder")}
                  value={form.high_stock_threshold}
                  onChange={(e) => set("high_stock_threshold", e.target.value)}
                />
              </div>
            </div>
            {thresholdError && (
              <p className="text-xs text-red-600 mt-1">{thresholdError}</p>
            )}
            <p className="text-[11px] text-muted-foreground mt-1">
              {t("thresholdDisabled")}
            </p>
          </div>
          <div className="flex items-center gap-2 pt-2">
            <input
              type="checkbox"
              id="controlled"
              checked={form.controlled_flag}
              onChange={(e) => set("controlled_flag", e.target.checked)}
              className="h-4 w-4 rounded border-input"
            />
            <label htmlFor="controlled" className="text-sm">
              {t("controlledSubstance")}
            </label>
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <Button
            variant="outline"
            onClick={onClose}
            disabled={mutation.isPending}
          >
            {t("cancel")}
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={
              mutation.isPending ||
              !form.drug_code ||
              !form.generic_name ||
              !!thresholdError
            }
          >
            {mutation.isPending && (
              <RefreshCw className="mr-2 h-3 w-3 animate-spin" />
            )}
            {isEdit ? t("saveChanges") : t("addFormulation")}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Formulations table ───────────────────────────────────────────────────────

export function FormulationsTable() {
  const t = useTranslations("adminViews");
  const queryClient = useQueryClient();
  const [editTarget, setEditTarget] = useState<Formulation | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Formulation | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  const { data, isLoading } = useQuery<FormulationListResponse>({
    queryKey: ["formulations"],
    queryFn: () => apiGet("/v1/inspector/formulations"),
  });

  const { sorted, toggle, sortKey, sortDir } = useSortable<Formulation>(
    data?.items ?? [],
  );

  const deleteMutation = useMutation({
    mutationFn: async (drug_code: string) => {
      await api.delete(`/v1/inspector/formulations/${drug_code}`);
    },
    onSuccess: () => {
      toast.success(t("formulationDeleted"));
      queryClient.invalidateQueries({ queryKey: ["formulations"] });
      setDeleteTarget(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const thProps = { sortKey, sortDir, onSort: toggle } as const;

  return (
    <div className="space-y-4">
      {(editTarget || showAdd) && (
        <FormulationModal
          initial={editTarget ?? undefined}
          onClose={() => {
            setEditTarget(null);
            setShowAdd(false);
          }}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t("deleteTitle", { name: deleteTarget.generic_name })}
          description={t("deleteDescription")}
          confirmLabel={t("delete")}
          confirmVariant="destructive"
          loading={deleteMutation.isPending}
          onConfirm={() => deleteMutation.mutate(deleteTarget.drug_code)}
          onClose={() => setDeleteTarget(null)}
        />
      )}

      <div className="flex justify-end">
        <Button size="sm" onClick={() => setShowAdd(true)}>
          <Plus className="h-4 w-4 mr-1.5" /> {t("addFormulation")}
        </Button>
      </div>

      <div className="rounded-lg border bg-white overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <SortTh<Formulation>
                    label={t("code")}
                    field="drug_code"
                    {...thProps}
                  />
                  <SortTh<Formulation>
                    label={t("genericNameHeader")}
                    field="generic_name"
                    {...thProps}
                  />
                  <SortTh<Formulation>
                    label={t("packSizeHeader")}
                    field="pack_size"
                    {...thProps}
                  />
                  <SortTh<Formulation>
                    label={t("scheduleHeader")}
                    field="schedule_class"
                    {...thProps}
                  />
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    {t("controlled")}
                  </th>
                  <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    {t("low")}
                  </th>
                  <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    {t("high")}
                  </th>
                  <th className="px-3 py-2.5 w-20" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {sorted.map((f) => (
                  <tr key={f.drug_code} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">
                      {f.drug_code}
                    </td>
                    <td className="px-3 py-2.5 font-medium">
                      {f.generic_name}
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      {f.pack_size ?? "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      <ScheduleBadge cls={f.schedule_class} />
                    </td>
                    <td className="px-3 py-2.5">
                      {f.controlled_flag ? (
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                      ) : (
                        <XCircle className="h-4 w-4 text-muted-foreground" />
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {f.low_stock_threshold?.toLocaleString("en-IN") ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {f.high_stock_threshold?.toLocaleString("en-IN") ?? "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex gap-1 justify-end">
                        <button
                          onClick={() => setEditTarget(f)}
                          className="p-1.5 rounded hover:bg-slate-100 text-muted-foreground hover:text-foreground"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(f)}
                          className="p-1.5 rounded hover:bg-red-50 text-muted-foreground hover:text-red-600"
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

      <p className="text-xs text-muted-foreground">
        {t("formulationCount", { count: data?.total ?? 0 })}
      </p>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

// ─── Destruction review table ─────────────────────────────────────────────────

function DestructionStatusBadge({ status }: { status: DestructionStatus }) {
  const t = useTranslations("adminViews");
  if (status === "COMPLETED")
    return (
      <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1 shrink-0">
        <CheckCircle2 className="h-3 w-3" /> {t("completed")}
      </Badge>
    );
  if (status === "APPROVED")
    return (
      <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 gap-1 shrink-0">
        <CheckCircle2 className="h-3 w-3" /> {t("phase1Approved")}
      </Badge>
    );
  if (status === "REJECTED" || status === "CANCELLED")
    return (
      <Badge variant="destructive" className="gap-1 shrink-0">
        <XCircle className="h-3 w-3" />{" "}
        {status === "REJECTED" ? t("rejected") : t("cancelled")}
      </Badge>
    );
  if (status === "DOC_PENDING")
    return (
      <Badge
        variant="outline"
        className="border-amber-300 text-amber-800 bg-amber-50 gap-1 shrink-0"
      >
        <Clock className="h-3 w-3" /> {t("certificateReview")}
      </Badge>
    );
  if (status === "DOC_REJECTED")
    return (
      <Badge
        variant="outline"
        className="border-red-300 text-red-700 bg-red-50 gap-1 shrink-0"
      >
        <XCircle className="h-3 w-3" /> {t("certificateRejected")}
      </Badge>
    );
  // PENDING
  return (
    <Badge variant="secondary" className="gap-1 shrink-0">
      <Clock className="h-3 w-3" /> {t("pending")}
    </Badge>
  );
}

// phase indicates which review phase this modal is for
type ReviewPhase = "phase1" | "phase2";

function ReviewDestructionModal({
  request,
  action,
  phase,
  onClose,
}: {
  request: DestructionRequest;
  action: "approve" | "reject";
  phase: ReviewPhase;
  onClose: () => void;
}) {
  const t = useTranslations("adminViews");
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState("");

  // Phase 1: PATCH /approve or /reject
  // Phase 2: PATCH /approve-phase2 or /reject-phase2
  const endpoint =
    phase === "phase1"
      ? `/v1/inspector/destruction-requests/${request.destruction_id}/${action}`
      : `/v1/inspector/destruction-requests/${request.destruction_id}/${action}-phase2`;

  const phaseLabel = phase === "phase1" ? t("phase1") : t("phase2");
  const actionLabel =
    action === "approve"
      ? phase === "phase1"
        ? t("approveIntent")
        : t("approveCertificate")
      : phase === "phase1"
        ? t("rejectIntent")
        : t("rejectCertificate");

  const successMsg =
    action === "approve"
      ? phase === "phase1"
        ? t("intentApproved")
        : t("certificateApproved")
      : phase === "phase1"
        ? t("requestRejected")
        : t("certificateRejectedMessage");

  const mutation = useMutation({
    mutationFn: () => api.patch(endpoint, { notes: notes || null }),
    onSuccess: () => {
      toast.success(successMsg);
      queryClient.invalidateQueries({ queryKey: ["inspector-destruction"] });
      onClose();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div>
          <p className="font-semibold">
            {phaseLabel} — {actionLabel}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t("batchSummary", {
              drug: request.drug_generic_name ?? request.drug_code ?? "-",
              batch: request.batch_no ?? request.batch_id ?? "-",
              quantity: fmtPacks(request.qty_to_destroy, request.pack_size),
            })}
          </p>
          <p className="text-xs text-muted-foreground mt-1 italic">
            &quot;{request.reason}&quot;
          </p>
          {/* Show uploaded cert link for phase 2 */}
          {phase === "phase2" && request.doc_s3_key && (
            <DocLink
              label={t("destructionCertificate")}
              s3Key={request.doc_s3_key}
            />
          )}
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">{t("notesOptional")}</label>
          <textarea
            className="w-full min-h-[80px] rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder={t("notesPlaceholder")}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        <div className="flex gap-2 justify-end">
          <Button
            variant="outline"
            onClick={onClose}
            disabled={mutation.isPending}
          >
            {t("cancel")}
          </Button>
          <Button
            variant={action === "reject" ? "destructive" : "default"}
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending}
          >
            {mutation.isPending && (
              <RefreshCw className="mr-2 h-3 w-3 animate-spin" />
            )}
            {actionLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function DestructionTable() {
  const t = useTranslations("adminViews");
  const [statusFilter, setStatusFilter] = useState<DestructionStatus | "ALL">(
    "PENDING",
  );
  const [modal, setModal] = useState<{
    request: DestructionRequest;
    action: "approve" | "reject";
    phase: ReviewPhase;
  } | null>(null);

  const { data, isLoading } = useQuery<DestructionRequest[]>({
    queryKey: ["inspector-destruction", statusFilter],
    queryFn: () => {
      const params = statusFilter !== "ALL" ? `?status=${statusFilter}` : "";
      return apiGet(`/v1/inspector/destruction-requests${params}`);
    },
  });

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

  return (
    <div className="space-y-4">
      {modal && (
        <ReviewDestructionModal
          request={modal.request}
          action={modal.action}
          phase={modal.phase}
          onClose={() => setModal(null)}
        />
      )}

      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium">{t("destructionRequests")}</p>
          <p className="text-xs text-muted-foreground">
            {t("destructionDescription")}
          </p>
        </div>
        <Select
          value={statusFilter}
          onValueChange={(v) => setStatusFilter(v as DestructionStatus | "ALL")}
        >
          <SelectTrigger className="h-9 w-[160px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">{t("all")}</SelectItem>
            <SelectItem value="PENDING">{t("pendingPhase1")}</SelectItem>
            <SelectItem value="APPROVED">{t("approvedPhase1")}</SelectItem>
            <SelectItem value="DOC_PENDING">{t("reviewPhase2")}</SelectItem>
            <SelectItem value="COMPLETED">{t("completed")}</SelectItem>
            <SelectItem value="REJECTED">{t("rejected")}</SelectItem>
            <SelectItem value="CANCELLED">{t("cancelled")}</SelectItem>
            <SelectItem value="DOC_REJECTED">
              {t("certificateRejected")}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border bg-white overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : !(data ?? []).length ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
            <CheckCircle2 className="h-8 w-8 opacity-30" />
            <p className="text-sm">
              {t("noRequests", {
                status:
                  statusFilter !== "ALL"
                    ? statusFilter.toLowerCase().replace("_", " ")
                    : "",
              })}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                    {t("drugBatch")}
                  </th>
                  <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground">
                    {t("quantity")}
                  </th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                    {t("reason")}
                  </th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                    {t("statusNotes")}
                  </th>
                  <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                    {t("requested")}
                  </th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {(data ?? []).map((r) => (
                  <tr
                    key={r.destruction_id}
                    className="hover:bg-slate-50 align-top"
                  >
                    <td className="px-3 py-3">
                      <div className="font-medium">
                        {r.drug_generic_name ?? "—"}
                      </div>
                      <div className="text-xs text-muted-foreground font-mono">
                        {r.batch_no ?? r.drug_code}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-medium">
                      {t("packs", {
                        count: packsOf(r.qty_to_destroy, r.pack_size),
                      })}
                      <div className="text-xs font-normal text-muted-foreground">
                        {t("units", { count: r.qty_to_destroy })}
                      </div>
                    </td>
                    <td
                      className="px-3 py-3 text-xs max-w-[180px] truncate"
                      title={r.reason}
                    >
                      {r.reason}
                    </td>
                    <td className="px-3 py-3 min-w-[180px]">
                      <DestructionStatusBadge status={r.status} />
                      {r.phase1_review_notes && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {t("phase1Notes", { notes: r.phase1_review_notes })}
                        </p>
                      )}
                      {r.phase2_review_notes && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {t("phase2Notes", { notes: r.phase2_review_notes })}
                        </p>
                      )}
                      {/* Link to cert if submitted */}
                      {r.doc_s3_key && r.status !== "DOC_PENDING" && (
                        <div className="mt-1">
                          <DocLink
                            label={t("viewCertificateShort")}
                            s3Key={r.doc_s3_key}
                          />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {fmtDate(r.requested_at)}
                    </td>
                    <td className="px-3 py-3">
                      {/* Phase 1: PENDING → approve / reject intent */}
                      {r.status === "PENDING" && (
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            className="bg-green-700 hover:bg-green-800 text-white h-7 text-xs"
                            onClick={() =>
                              setModal({
                                request: r,
                                action: "approve",
                                phase: "phase1",
                              })
                            }
                          >
                            <CheckCircle2 className="h-3 w-3 mr-1" />{" "}
                            {t("approve")}
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-7 text-xs"
                            onClick={() =>
                              setModal({
                                request: r,
                                action: "reject",
                                phase: "phase1",
                              })
                            }
                          >
                            <XCircle className="h-3 w-3 mr-1" /> {t("reject")}
                          </Button>
                        </div>
                      )}
                      {/* Phase 2: DOC_PENDING → approve / reject cert */}
                      {r.status === "DOC_PENDING" && (
                        <div className="flex flex-col gap-1.5">
                          {r.doc_s3_key && (
                            <DocLink
                              label={t("viewCertificateShort")}
                              s3Key={r.doc_s3_key}
                            />
                          )}
                          <div className="flex gap-1.5">
                            <Button
                              size="sm"
                              className="bg-green-700 hover:bg-green-800 text-white h-7 text-xs"
                              onClick={() =>
                                setModal({
                                  request: r,
                                  action: "approve",
                                  phase: "phase2",
                                })
                              }
                            >
                              <CheckCircle2 className="h-3 w-3 mr-1" />{" "}
                              {t("approveCertificateShort")}
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              className="h-7 text-xs"
                              onClick={() =>
                                setModal({
                                  request: r,
                                  action: "reject",
                                  phase: "phase2",
                                })
                              }
                            >
                              <XCircle className="h-3 w-3 mr-1" />{" "}
                              {t("rejectCertificateShort")}
                            </Button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
