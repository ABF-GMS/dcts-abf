"use client";

// Inspector-side firms-in-district view.
//
// This is a slimmer cousin of /admin/nodes — inspectors only need:
//   - list firms in their district (filter by status)
//   - view documents (drug license, GST cert, CIN)
//   - approve / reject pending registrations
//   - re-verify GSTIN
// They do NOT have suspend, reinstate, delete, or edit privileges —
// those stay on the admin nodes page.

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CheckCircle2,
  XCircle,
  Clock,
  Building2,
  ExternalLink,
  RefreshCw,
  Search,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { apiGet, apiPatch } from "@/lib/api";
import type { DocVerificationStatus, GstinVerificationStatus } from "@/types";

type FirmStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";

interface FirmRow {
  node_id: string;
  ufid: string | null;
  node_type: "MANUFACTURER" | "CF_AGENT";
  status: FirmStatus;
  trade_name: string;
  legal_name: string;
  license_no: string;
  license_authority: string;
  license_validity: string;
  gstin: string;
  cin: string | null;
  address: string;
  district: string;
  state: string;
  pincode: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  drug_license_doc: string | null;
  gst_cert_doc: string | null;
  cin_doc_s3_key: string | null;
  gstin_verification_status: GstinVerificationStatus | null;
  gstin_verification_notes: string | null;
  drug_license_verification_status: DocVerificationStatus | null;
}

interface FirmListResponse {
  items: FirmRow[];
  total?: number;
}

// Every value of GstinVerificationStatus. The message key used to be built out
// of the status string, so the three statuses with no matching key threw
// instead of rendering.
const GSTIN_STATUS_KEYS: Record<GstinVerificationStatus, string> = {
  PENDING: "verificationPending",
  VERIFIED: "verificationVerified",
  MISMATCH: "verificationMismatch",
  INACTIVE: "verificationInactive",
  NOT_FOUND: "verificationNotFound",
  UNAVAILABLE: "verificationUnavailable",
};

const STATUS_STYLE: Record<FirmStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  APPROVED: "bg-emerald-100 text-emerald-700",
  REJECTED: "bg-red-100 text-red-700",
  SUSPENDED: "bg-slate-200 text-slate-700",
};

function fmtDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale === "pa" ? "pa-IN" : "en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function DocLink({ s3Key, label }: { s3Key: string | null; label: string }) {
  const t = useTranslations("inspectorFirms");
  const [loading, setLoading] = useState(false);
  if (!s3Key)
    return (
      <span className="text-xs text-gray-400">
        {t("notUploaded", { label })}
      </span>
    );
  const open = async () => {
    setLoading(true);
    try {
      const r = await apiGet<{ url: string }>(
        `/v1/inspector/documents/view?key=${encodeURIComponent(s3Key)}`,
      );
      window.open(r.url, "_blank", "noopener,noreferrer");
    } catch {
      toast.error(t("documentLoadError"));
    } finally {
      setLoading(false);
    }
  };
  return (
    <button
      type="button"
      onClick={open}
      disabled={loading}
      className="inline-flex items-center gap-1 text-xs text-violet-700 hover:underline disabled:opacity-50"
    >
      {loading ? (
        <RefreshCw className="h-3 w-3 animate-spin" />
      ) : (
        <ExternalLink className="h-3 w-3" />
      )}
      {label}
    </button>
  );
}

function FirmCard({ firm, onAction }: { firm: FirmRow; onAction: () => void }) {
  const t = useTranslations("inspectorFirms");
  const tCommon = useTranslations("common");
  const tRoles = useTranslations("roles");
  const tStatus = useTranslations("status");
  const locale = useLocale();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const qc = useQueryClient();

  const approve = useMutation({
    mutationFn: () => apiPatch(`/v1/inspector/firms/${firm.node_id}/approve`),
    onSuccess: () => {
      toast.success(t("approvedMessage", { name: firm.trade_name }));
      qc.invalidateQueries({ queryKey: ["inspector-firms"] });
      onAction();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const reject = useMutation({
    mutationFn: () =>
      apiPatch(`/v1/inspector/firms/${firm.node_id}/reject`, {
        reason: rejectReason.trim(),
      }),
    onSuccess: () => {
      toast.success(t("rejectedMessage", { name: firm.trade_name }));
      qc.invalidateQueries({ queryKey: ["inspector-firms"] });
      setRejectOpen(false);
      onAction();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const reverify = useMutation({
    mutationFn: () =>
      apiPatch(`/v1/inspector/firms/${firm.node_id}/reverify-gstin`),
    onSuccess: () => {
      toast.success(t("reverifyQueued"));
      qc.invalidateQueries({ queryKey: ["inspector-firms"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Building2 className="h-4 w-4 text-gray-400 shrink-0" />
            <h3 className="font-semibold truncate">{firm.trade_name}</h3>
            <Badge className={STATUS_STYLE[firm.status]}>
              {tStatus(firm.status.toLowerCase())}
            </Badge>
            <span className="text-[10px] uppercase tracking-wider text-gray-400">
              {tRoles(firm.node_type)}
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            {firm.legal_name} · {firm.ufid ?? t("ufidPending")}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2 text-xs">
        <div>
          <span className="text-gray-400">{t("licenceNo")}</span>{" "}
          <span className="font-medium">{firm.license_no}</span>
        </div>
        <div>
          <span className="text-gray-400">{t("validTill")}</span>{" "}
          <span className="font-medium">
            {fmtDate(firm.license_validity, locale)}
          </span>
        </div>
        <div>
          <span className="text-gray-400">{t("authority")}</span>{" "}
          {firm.license_authority}
        </div>
        <div>
          <span className="text-gray-400">GSTIN:</span>{" "}
          <span className="font-mono">{firm.gstin}</span>
        </div>
        <div>
          <span className="text-gray-400">{t("gstinStatus")}</span>{" "}
          {firm.gstin_verification_status
            ? t(GSTIN_STATUS_KEYS[firm.gstin_verification_status] ?? "verificationUnknown")
            : "—"}
        </div>
        <div>
          <span className="text-gray-400">{t("district")}</span> {firm.district}
        </div>
        <div className="col-span-full">
          <span className="text-gray-400">{t("address")}</span> {firm.address},{" "}
          {firm.pincode}
        </div>
        <div className="col-span-full">
          <span className="text-gray-400">{t("contact")}</span>{" "}
          {firm.contact_name} · {firm.contact_phone} · {firm.contact_email}
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-center pt-2 border-t border-gray-100">
        <DocLink s3Key={firm.drug_license_doc} label={t("drugLicence")} />
        <DocLink s3Key={firm.gst_cert_doc} label={t("gstCertificate")} />
        {firm.cin && (
          <DocLink s3Key={firm.cin_doc_s3_key} label={t("cinCertificate")} />
        )}
      </div>

      <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
        {firm.status === "PENDING" && (
          <>
            <Button
              size="sm"
              onClick={() => approve.mutate()}
              disabled={approve.isPending}
            >
              {approve.isPending && (
                <RefreshCw className="mr-1 h-3 w-3 animate-spin" />
              )}
              <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> {tCommon("approve")}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setRejectOpen(true)}
            >
              <XCircle className="mr-1 h-3.5 w-3.5" /> {tCommon("reject")}
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => reverify.mutate()}
          disabled={reverify.isPending}
        >
          {reverify.isPending && (
            <RefreshCw className="mr-1 h-3 w-3 animate-spin" />
          )}
          {t("reverify")}
        </Button>
      </div>

      {rejectOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl w-full max-w-md p-6 space-y-4">
            <p className="font-semibold">
              {t("rejectTitle", { name: firm.trade_name })}
            </p>
            <textarea
              className="w-full min-h-[100px] rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder={t("rejectionPlaceholder")}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => setRejectOpen(false)}
                disabled={reject.isPending}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => reject.mutate()}
                disabled={reject.isPending || !rejectReason.trim()}
              >
                {reject.isPending && (
                  <RefreshCw className="mr-1 h-3 w-3 animate-spin" />
                )}
                {tCommon("reject")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const STATUSES: Array<FirmStatus | "ALL"> = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "SUSPENDED",
  "ALL",
];

export default function InspectorFirmsPage() {
  const t = useTranslations("inspectorFirms");
  const tStatus = useTranslations("status");
  const [status, setStatus] = useState<FirmStatus | "ALL">("PENDING");
  const [search, setSearch] = useState("");

  const { data, isLoading } = useQuery<FirmListResponse>({
    queryKey: ["inspector-firms", status],
    queryFn: () => {
      const qs = status === "ALL" ? "" : `?status=${status}`;
      return apiGet(`/v1/inspector/firms${qs}`);
    },
    refetchInterval: 60_000,
  });

  const filtered = useMemo(() => {
    const items = data?.items ?? [];
    if (!search.trim()) return items;
    const q = search.toLowerCase().trim();
    return items.filter(
      (f) =>
        f.trade_name.toLowerCase().includes(q) ||
        f.legal_name.toLowerCase().includes(q) ||
        (f.ufid ?? "").toLowerCase().includes(q) ||
        f.license_no.toLowerCase().includes(q),
    );
  }, [data, search]);

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">{t("title")}</h1>
        <p className="text-sm text-gray-500 mt-0.5">{t("description")}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {STATUSES.map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={`px-3 py-1.5 text-sm rounded-md border ${
              status === s
                ? "bg-emerald-50 border-emerald-300 text-emerald-700"
                : "border-gray-200 text-gray-600 hover:bg-gray-50"
            }`}
          >
            {s === "ALL" ? t("all") : tStatus(s.toLowerCase())}
          </button>
        ))}
        <div className="relative ml-auto">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
          <Input
            placeholder={t("searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 w-72"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="py-16 text-center text-sm text-gray-400">
          <Clock className="h-5 w-5 mx-auto mb-2 opacity-60" />
          {t("loading")}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center text-sm text-gray-400">
          {search
            ? t("noSearchResults")
            : t("noStatusResults", {
                status:
                  status === "ALL" ? t("all") : tStatus(status.toLowerCase()),
              })}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((f) => (
            <FirmCard key={f.node_id} firm={f} onAction={() => {}} />
          ))}
        </div>
      )}

      <p className="text-[11px] text-gray-400 flex items-center gap-1 pt-4 border-t border-gray-100">
        <ChevronRight className="h-3 w-3" />
        {t("permissionNote")}
      </p>
    </div>
  );
}
