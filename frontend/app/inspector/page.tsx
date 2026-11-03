"use client"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import {
  ShieldCheck,
  Users,
  FileBadge,
  FlaskConical,
  Trash2,
  ArrowRight,
  MapPin,
} from "lucide-react"
import { apiGet } from "@/lib/api"
import { ExpiryStockSection } from "@/components/ExpiryStockSection"
import { useAuthStore } from "@/store/auth"
import type {
  AdminNodeListResponse,
  InspectorDistrictsResponse,
  LicenseRenewalListResponse,
  MoleculeApprovalListResponse,
} from "@/types"
import { useTranslations } from "next-intl"

type DestructionList = Array<{ destruction_id: string; status: string }>

function StatCard({
  href, icon: Icon, label, count, tone,
}: {
  href: string
  icon: React.ElementType
  label: string
  count: number | string
  tone: "emerald" | "amber" | "violet" | "rose"
}) {
  const toneMap = {
    emerald: "bg-emerald-50 text-emerald-700 border-emerald-200",
    amber:   "bg-amber-50 text-amber-700 border-amber-200",
    violet:  "bg-violet-50 text-violet-700 border-violet-200",
    rose:    "bg-rose-50 text-rose-700 border-rose-200",
  }
  return (
    <Link
      href={href}
      className={`group rounded-xl border p-5 transition-colors hover:shadow-sm ${toneMap[tone]}`}
    >
      <div className="flex items-start justify-between">
        <Icon className="h-5 w-5 opacity-80" />
        <ArrowRight className="h-4 w-4 opacity-0 group-hover:opacity-70 transition-opacity" />
      </div>
      <p className="text-3xl font-bold tabular-nums mt-3">{count}</p>
      <p className="text-xs mt-1 opacity-80">{label}</p>
    </Link>
  )
}

export default function InspectorDashboardPage() {
  const t = useTranslations("inspectorDashboard")
  const { profile } = useAuthStore()

  // Pending firm registrations in district
  const { data: pendingFirms } = useQuery<AdminNodeListResponse>({
    queryKey: ["inspector", "dash", "firms-pending"],
    queryFn: () => apiGet("/v1/inspector/firms?status=PENDING"),
    refetchInterval: 60_000,
  })

  // Pending license renewals — inspector router auto-scopes to their district
  const { data: renewals } = useQuery<LicenseRenewalListResponse>({
    queryKey: ["inspector", "dash", "renewals-pending"],
    queryFn: () => apiGet("/v1/inspector/license-renewals?status=PENDING"),
    refetchInterval: 60_000,
  })

  // Pending molecule approvals
  const { data: approvals } = useQuery<MoleculeApprovalListResponse>({
    queryKey: ["inspector", "dash", "molecule-pending"],
    queryFn: () => apiGet("/v1/inspector/molecule-approvals?status=PENDING"),
    refetchInterval: 60_000,
  })

  // Destruction requests waiting on review: phase 1 is PENDING (the intent),
  // phase 2 is DOC_PENDING (the certificate uploaded after destruction).
  const { data: destPhase1 } = useQuery<DestructionList>({
    queryKey: ["inspector", "dash", "destruction-p1"],
    queryFn: () => apiGet("/v1/inspector/destruction-requests?status=PENDING"),
    refetchInterval: 60_000,
  })
  const { data: destPhase2 } = useQuery<DestructionList>({
    queryKey: ["inspector", "dash", "destruction-p2"],
    queryFn: () => apiGet("/v1/inspector/destruction-requests?status=DOC_PENDING"),
    refetchInterval: 60_000,
  })

  // Districts this inspector is assigned to (the join table, not just the
  // primary district kept on their own node row).
  const { data: myDistricts } = useQuery<InspectorDistrictsResponse>({
    queryKey: ["inspector", "me", "districts"],
    queryFn: () => apiGet("/v1/inspector/me/districts"),
    staleTime: 5 * 60_000,
  })
  const districts = myDistricts?.districts ?? []
  const districtNames = districts.map((d) => d.name)

  const firmCount = pendingFirms?.items.length ?? 0
  const renewalCount = renewals?.items.length ?? 0
  const approvalCount = approvals?.items.length ?? 0
  const destCount = (destPhase1?.length ?? 0) + (destPhase2?.length ?? 0)

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <div className="h-10 w-10 rounded-lg bg-emerald-600 flex items-center justify-center">
          <ShieldCheck className="h-5 w-5 text-white" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-gray-900">{t("title")}</h1>
          <p className="text-sm text-gray-500">
            <span className="font-medium text-gray-700">
              {t("district", {
                district: districtNames.length ? districtNames.join(", ") : profile?.district ?? "-",
              })}
            </span>
            {" / "}{t("scope")}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          href="/inspector/firms?status=PENDING"
          icon={Users}
          label={t("firmsPending")}
          count={firmCount}
          tone="emerald"
        />
        <StatCard
          href="/inspector/license-renewals"
          icon={FileBadge}
          label={t("renewalsPending")}
          count={renewalCount}
          tone="amber"
        />
        <StatCard
          href="/inspector/molecule-approvals"
          icon={FlaskConical}
          label={t("approvalsPending")}
          count={approvalCount}
          tone="violet"
        />
        <StatCard
          href="/inspector/destruction"
          icon={Trash2}
          label={t("destructionPending")}
          count={destCount}
          tone="rose"
        />
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3">
          <MapPin className="h-4 w-4" /> {t("myDistricts")}
        </h2>
        {districts.length === 0 ? (
          <p className="text-sm text-gray-500">{t("myDistrictsNone")}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {districts.map((d) => (
              <span
                key={d.district_id}
                className={`rounded-full border px-2.5 py-1 text-xs ${
                  d.is_primary
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 font-medium"
                    : "border-gray-200 bg-gray-50 text-gray-700"
                }`}
              >
                {d.name}
                {d.is_primary && <span className="ml-1 text-[10px] uppercase">· {t("primaryDistrict")}</span>}
              </span>
            ))}
          </div>
        )}
      </section>

      <ExpiryStockSection scope="inspector" />

      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide mb-3">
          {t("responsibilities")}
        </h2>
        <ul className="text-sm text-gray-600 space-y-2 list-disc pl-5">
          <li>{t("responsibilityFirms")}</li>
          <li>{t("responsibilityRenewals")}</li>
          <li>{t("responsibilityMolecules")}</li>
          <li>{t("responsibilityDestruction")}</li>
        </ul>
      </div>
    </div>
  )
}
