"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import {
  ShieldCheck,
  LayoutDashboard,
  Users,
  FileCheck2,
  FileBarChart,
  ArrowLeftRight,
  KeyRound,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  type LucideIcon,
} from "lucide-react"
import { useAuthStore } from "@/store/auth"
import { Button } from "@/components/ui/button"
import { NotificationBell } from "@/components/NotificationBell"
import { LanguageSwitcher } from "@/components/LanguageSwitcher"
import { useTranslations } from "next-intl"
import { useQuery } from "@tanstack/react-query"

import { apiGet } from "@/lib/api"
import type { InspectorDistrictsResponse } from "@/types"

const SIDEBAR_KEY = "inspector_sidebar_collapsed"

export default function InspectorLayout({ children }: { children: React.ReactNode }) {
  const t = useTranslations("common")
  const tNav = useTranslations("nav")
  const router = useRouter()
  const pathname = usePathname()
  const { profile, accessToken, fetchProfile, signOut } = useAuthStore()
  const [loading, setLoading] = useState(true)
  const [collapsed, setCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  // Declared with the other hooks so it runs before the loading guard below.
  const { data: myDistricts } = useQuery<InspectorDistrictsResponse>({
    queryKey: ["inspector", "me", "districts"],
    queryFn: () => apiGet("/v1/inspector/me/districts"),
    enabled: profile?.node_type === "INSPECTOR",
    staleTime: 5 * 60_000,
  })
  const districts = myDistricts?.districts ?? []

  useEffect(() => {
    if (typeof window === "undefined") return
    setCollapsed(window.localStorage.getItem(SIDEBAR_KEY) === "1")
  }, [])

  const toggleSidebar = () => {
    setCollapsed((c) => {
      const next = !c
      if (typeof window !== "undefined") {
        window.localStorage.setItem(SIDEBAR_KEY, next ? "1" : "0")
      }
      return next
    })
  }

  useEffect(() => {
    if (profile) {
      if (profile.node_type !== "INSPECTOR") {
        router.replace(profile.node_type === "ADMIN" ? "/admin" : "/sign-in")
      }
      setLoading(false)
      return
    }
    if (!accessToken) {
      router.replace("/sign-in")
      return
    }
    fetchProfile()
      .then((p) => {
        if (p.node_type !== "INSPECTOR") {
          router.replace(p.node_type === "ADMIN" ? "/admin" : "/sign-in")
        }
      })
      .catch(() => router.replace("/sign-in"))
      .finally(() => setLoading(false))
  }, [profile, accessToken, fetchProfile, router])

  if (loading || !profile || profile.node_type !== "INSPECTOR") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="h-6 w-6 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
      </div>
    )
  }

  const handleSignOut = () => {
    signOut()
    router.push("/sign-in")
  }

  // Every district this inspector covers, not just the primary one kept on
  // their own node row.
  const districtLabel = districts.length
    ? districts.map((d) => d.name).join(", ")
    : profile.district ?? "-"

  const navItems: Array<{
    href: string
    label: string
    icon: LucideIcon
    exact?: boolean
    activeHrefs?: string[]
  }> = [
    { href: "/inspector", label: tNav("dashboard"), icon: LayoutDashboard, exact: true },
    { href: "/inspector/firms", label: tNav("firms"), icon: Users, activeHrefs: ["/inspector/firms"] },
    {
      href: "/inspector/license-renewals",
      label: tNav("reviewQueues"),
      icon: FileCheck2,
      activeHrefs: [
        "/inspector/license-renewals",
        "/inspector/molecule-approvals",
        "/inspector/drug-authorizations",
        "/inspector/official-orders",
        "/inspector/destruction",
      ],
    },
    { href: "/inspector/transactions", label: tNav("transactions"), icon: ArrowLeftRight },
    { href: "/inspector/reports", label: tNav("reports"), icon: FileBarChart },
  ]

  return (
    <div className="min-h-screen bg-gray-50 flex">
      {mobileNavOpen && (
        <button type="button" aria-label={t("closeNavigation")} className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={() => setMobileNavOpen(false)} />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-white border-r border-gray-200 flex flex-col relative transition-transform duration-200 ${mobileNavOpen ? "translate-x-0" : "-translate-x-full"} md:sticky md:top-0 md:h-screen md:z-auto md:translate-x-0 md:shrink-0 md:transition-[width] ${collapsed ? "md:w-16" : "md:w-56"}`}
      >
        <Button variant="ghost" size="icon" className="absolute right-2 top-3 md:hidden" onClick={() => setMobileNavOpen(false)} aria-label={t("closeNavigation")}><X className="h-5 w-5" /></Button>
        <div className={`px-3 py-5 border-b border-gray-100 flex items-center ${collapsed ? "justify-center" : "justify-start"}`}>
          {!collapsed ? (
            <div className="flex items-center gap-2 px-1 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-emerald-600 flex items-center justify-center shrink-0">
                <ShieldCheck className="h-4 w-4 text-white" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-gray-900 leading-none">{tNav("inspectorTitle")}</p>
                <p
                  className="text-[10px] text-gray-400 mt-0.5 truncate"
                  title={districtLabel}
                >
                  {tNav("districtSubtitle", { district: districtLabel })}
                </p>
              </div>
            </div>
          ) : (
            <div className="h-8 w-8 rounded-lg bg-emerald-600 flex items-center justify-center">
              <ShieldCheck className="h-4 w-4 text-white" />
            </div>
          )}
        </div>

        <nav className="flex-1 px-2 py-4 space-y-0.5">
          {navItems.map(({ href, label, icon: Icon, exact, activeHrefs }) => {
            const active = exact
              ? pathname === href
              : activeHrefs
                ? activeHrefs.some((item) => pathname === item || pathname.startsWith(item + "/"))
                : pathname === href || pathname.startsWith(href + "/")
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setMobileNavOpen(false)}
                title={collapsed ? label : undefined}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                  active
                    ? "bg-emerald-50 text-emerald-700"
                    : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                } ${collapsed ? "justify-center" : ""}`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{label}</span>}
              </Link>
            )
          })}
        </nav>

        <div className="px-2 py-3 border-t border-gray-100 space-y-1">
          <button
            onClick={toggleSidebar}
            title={collapsed ? t("expandSidebar") : t("collapseSidebar")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-900 ${collapsed ? "justify-center" : ""}`}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            {!collapsed && <span>{t("collapse")}</span>}
          </button>
          {!collapsed && (
            <p className="px-3 text-[11px] text-gray-400 truncate">{profile.contact_email}</p>
          )}
          <Link
            href="/change-password"
            title={collapsed ? t("changePassword") : undefined}
            className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 ${collapsed ? "justify-center" : ""}`}
          >
            <KeyRound className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="truncate">{t("changePassword")}</span>}
          </Link>
          <Button
            variant="ghost"
            size="sm"
            className={`w-full text-gray-600 hover:text-red-600 hover:bg-red-50 ${collapsed ? "justify-center px-0" : "justify-start"}`}
            onClick={handleSignOut}
            title={collapsed ? t("signOut") : undefined}
          >
            <LogOut className={`h-4 w-4 ${collapsed ? "" : "mr-2"}`} />
            {!collapsed && t("signOut")}
          </Button>
        </div>
      </aside>

      <main className="flex-1 overflow-auto flex flex-col">
        <div className="sticky top-0 z-20 bg-white/80 backdrop-blur border-b border-gray-200 h-12 flex items-center justify-between gap-3 px-4">
          <Button variant="ghost" size="icon" className="md:hidden h-10 w-10 -ml-2" onClick={() => setMobileNavOpen(true)} aria-label={t("openNavigation")}><Menu className="h-5 w-5" /></Button>
          <LanguageSwitcher />
          <NotificationBell />
        </div>
        <div className="flex-1">{children}</div>
      </main>
    </div>
  )
}
