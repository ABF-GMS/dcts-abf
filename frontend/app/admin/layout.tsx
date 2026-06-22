"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import {
  Shield,
  LayoutDashboard,
  Users,
  Pill,
  Trash2,
  MapPin,
  KeyRound,
  LogOut,
  ChevronLeft,
  ChevronRight,
  FileBadge,
  Boxes,
  Factory,
  FlaskConical,
  FileCheck2,
  ShieldCheck,
  LineChart,
  ArrowLeftRight,
  ArrowUpFromLine,
} from "lucide-react"
import { useAuthStore } from "@/store/auth"
import { Button } from "@/components/ui/button"
import { NotificationBell } from "@/components/NotificationBell"

const SIDEBAR_KEY = "admin_sidebar_collapsed"

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const { profile, accessToken, fetchProfile, signOut } = useAuthStore()
  const [loading, setLoading] = useState(true)
  const [collapsed, setCollapsed] = useState(false)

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
      if (profile.node_type !== "ADMIN") {
        router.replace(profile.node_type === "INSPECTOR" ? "/inspector" : "/sign-in")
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
        if (p.node_type !== "ADMIN") {
          router.replace(p.node_type === "INSPECTOR" ? "/inspector" : "/sign-in")
        }
      })
      .catch(() => router.replace("/sign-in"))
      .finally(() => setLoading(false))
  }, [profile, accessToken, fetchProfile, router])

  if (loading || !profile || profile.node_type !== "ADMIN") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="h-6 w-6 rounded-full border-2 border-violet-600 border-t-transparent animate-spin" />
      </div>
    )
  }

  const handleSignOut = () => {
    signOut()
    router.push("/sign-in")
  }

  // Admin (state-wide) nav. Inspector-only review queues
  // (firms-in-district, license renewals, molecule approvals,
  // destruction) now live under /inspector/* with their own layout.
  const navItems = [
    { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
    { href: "/admin/insights", label: "Insights", icon: LineChart },
    { href: "/admin/transactions", label: "Transactions", icon: ArrowLeftRight },
    { href: "/admin/stocks/districts", label: "District Stocks", icon: Boxes },
    { href: "/admin/stocks/manufacturers", label: "Manufacturer Stocks", icon: Factory },
    { href: "/admin/stocks/alerts", label: "Excess Stock", icon: ArrowUpFromLine },
    { href: "/admin/nodes", label: "All Firms", icon: Users },
    { href: "/admin/inspectors", label: "Inspectors", icon: ShieldCheck },
    { href: "/admin/formulations", label: "Formulation Master", icon: Pill },
    { href: "/admin/molecule-approvals", label: "Molecule Approvals", icon: FlaskConical },
    { href: "/admin/drug-authorizations", label: "Drug Authorizations", icon: FileCheck2 },
    { href: "/admin/geography", label: "Geography Master", icon: MapPin },
    { href: "/admin/license-renewals", label: "License Renewals", icon: FileBadge },
    { href: "/admin/destruction", label: "Destruction", icon: Trash2 },
  ]

  return (
    <div className="min-h-screen bg-gray-50 flex">
      <aside
        className={`${collapsed ? "w-16" : "w-56"} shrink-0 bg-white border-r border-gray-200 flex flex-col transition-[width] duration-200 sticky top-0 h-screen`}
      >
        <div className={`px-3 py-5 border-b border-gray-100 flex items-center ${collapsed ? "justify-center" : "justify-start"}`}>
          {!collapsed ? (
            <div className="flex items-center gap-2 px-1">
              <div className="h-8 w-8 rounded-lg bg-violet-600 flex items-center justify-center shrink-0">
                <Shield className="h-4 w-4 text-white" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-gray-900 leading-none">DCTS Admin</p>
                <p className="text-[10px] text-gray-400 mt-0.5 truncate">System Administrator</p>
              </div>
            </div>
          ) : (
            <div className="h-8 w-8 rounded-lg bg-violet-600 flex items-center justify-center">
              <Shield className="h-4 w-4 text-white" />
            </div>
          )}
        </div>

        <nav className="flex-1 px-2 py-4 space-y-0.5">
          {navItems.map(({ href, label, icon: Icon, exact }) => {
            const active = exact
              ? pathname === href
              : pathname === href || pathname.startsWith(href + "/")
            return (
              <Link
                key={href}
                href={href}
                title={collapsed ? label : undefined}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                  active
                    ? "bg-violet-50 text-violet-700"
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
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-900 ${collapsed ? "justify-center" : ""}`}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            {!collapsed && <span>Collapse</span>}
          </button>
          {!collapsed && (
            <p className="px-3 text-[11px] text-gray-400 truncate">{profile.contact_email}</p>
          )}
          <Link
            href="/change-password"
            title={collapsed ? "Change password" : undefined}
            className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 ${collapsed ? "justify-center" : ""}`}
          >
            <KeyRound className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="truncate">Change password</span>}
          </Link>
          <Button
            variant="ghost"
            size="sm"
            className={`w-full text-gray-600 hover:text-red-600 hover:bg-red-50 ${collapsed ? "justify-center px-0" : "justify-start"}`}
            onClick={handleSignOut}
            title={collapsed ? "Sign out" : undefined}
          >
            <LogOut className={`h-4 w-4 ${collapsed ? "" : "mr-2"}`} />
            {!collapsed && "Sign out"}
          </Button>
        </div>
      </aside>

      <main className="flex-1 overflow-auto flex flex-col">
        <div className="sticky top-0 z-20 bg-white/80 backdrop-blur border-b border-gray-200 h-12 flex items-center justify-end px-4">
          <NotificationBell />
        </div>
        <div className="flex-1">{children}</div>
      </main>
    </div>
  )
}
