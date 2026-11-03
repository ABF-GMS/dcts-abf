"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Shield,
  LayoutDashboard,
  Boxes,
  ArrowLeftRight,
  ShieldCheck,
  FlaskConical,
  FileCheck2,
  FileBarChart,
  UserCircle,
  KeyRound,
  Handshake,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  Clock,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { useAuthStore } from "@/store/auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { NotificationBell } from "@/components/NotificationBell";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useTranslations } from "next-intl";
import type { NodeStatus } from "@/types";

const SIDEBAR_KEY = "firm_sidebar_collapsed";

function StatusBadge({ status }: { status: NodeStatus }) {
  const t = useTranslations("status");
  if (status === "APPROVED") {
    return (
      <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1">
        <CheckCircle2 className="h-3 w-3" />
        {t("approved")}
      </Badge>
    );
  }
  if (status === "REJECTED") {
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="h-3 w-3" />
        {t("rejected")}
      </Badge>
    );
  }
  if (status === "SUSPENDED") {
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="h-3 w-3" />
        {t("suspended")}
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="gap-1">
      <Clock className="h-3 w-3" />
      {t("pending")}
    </Badge>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = useTranslations("common");
  const tNav = useTranslations("nav");
  const tRoles = useTranslations("roles");
  const router = useRouter();
  const pathname = usePathname();
  const { profile, accessToken, isHydrated, fetchProfile, signOut } =
    useAuthStore();
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setCollapsed(window.localStorage.getItem(SIDEBAR_KEY) === "1");
  }, []);

  const toggleSidebar = () => {
    setCollapsed((c) => {
      const next = !c;
      if (typeof window !== "undefined") {
        window.localStorage.setItem(SIDEBAR_KEY, next ? "1" : "0");
      }
      return next;
    });
  };

  useEffect(() => {
    if (!isHydrated) return;
    if (profile) {
      if (profile.node_type === "ADMIN") {
        router.replace("/admin");
        return;
      }
      if (profile.node_type === "INSPECTOR") {
        router.replace("/inspector");
        return;
      }
      setLoading(false);
      return;
    }
    if (!accessToken) {
      router.replace("/sign-in");
      return;
    }
    fetchProfile()
      .then((p) => {
        if (p.node_type === "ADMIN") router.replace("/admin");
        else if (p.node_type === "INSPECTOR") router.replace("/inspector");
      })
      .catch(() => router.replace("/sign-in"))
      .finally(() => setLoading(false));
  }, [isHydrated, profile, accessToken, fetchProfile, router]);

  if (
    !isHydrated ||
    loading ||
    !profile ||
    profile.node_type === "ADMIN" ||
    profile.node_type === "INSPECTOR"
  ) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="h-6 w-6 rounded-full border-2 border-violet-600 border-t-transparent animate-spin" />
      </div>
    );
  }

  const handleSignOut = () => {
    signOut();
    router.push("/sign-in");
  };

  const approved = profile.status === "APPROVED";
  const isMfr = profile.node_type === "MANUFACTURER";
  const isCf = profile.node_type === "CF_AGENT";
  const isWholesaler = profile.node_type === "WHOLESALER";
  const isRetailer = profile.node_type === "RETAILER";
  const isHealthcare = profile.node_type === "HOSPITAL" || profile.node_type === "DE_ADDICTION_CENTER";
  const isParty = isCf || isWholesaler; // C&F ↔ Wholesaler partnership eligible
  const isReseller = isCf || isWholesaler || isRetailer || isHealthcare; // carry per-drug authorizations

  const allNavItems = [
    {
      href: "/dashboard",
      label: tNav("dashboard"),
      icon: LayoutDashboard,
      exact: true,
      alwaysShow: true,
      show: true,
    },
    {
      href: "/dashboard/inventory",
      label: tNav("inventory"),
      icon: Boxes,
      alwaysShow: false,
      show: true,
    },
    {
      href: "/dashboard/transactions",
      label: tNav("transactions"),
      icon: ArrowLeftRight,
      alwaysShow: false,
      show: true,
    },
    {
      href: "/dashboard/reports",
      label: tNav("reports"),
      icon: FileBarChart,
      alwaysShow: false,
      show: true,
    },
    {
      href: "/dashboard/molecule-approvals",
      label: tNav("moleculeApprovals"),
      icon: FlaskConical,
      alwaysShow: false,
      // C&F agents manage approvals for the out-of-state manufacturers they
      // record, so Punjab-bound stock has an approved molecule behind it.
      show: isMfr || isCf,
    },
    {
      href: "/dashboard/drug-authorizations",
      label: tNav("drugAuthorizations"),
      icon: FileCheck2,
      alwaysShow: false,
      show: isReseller,
    },
    {
      href: "/dashboard/official-orders",
      label: tNav("officialOrders"),
      icon: FileCheck2,
      alwaysShow: false,
      show: isReseller,
    },
    {
      href: "/dashboard/partners",
      label: isCf ? tNav("wholesalerPartners") : tNav("cfPartners"),
      icon: Handshake,
      alwaysShow: false,
      show: isParty,
    },
    {
      href: "/dashboard/compliance",
      label: tNav("compliance"),
      icon: ShieldCheck,
      alwaysShow: false,
      show: true,
    },
    {
      href: "/dashboard/profile",
      label: tNav("profile"),
      icon: UserCircle,
      alwaysShow: true,
      show: true,
    },
  ];
  const navItems = allNavItems.filter(
    (n) => n.show && (n.alwaysShow || approved),
  );

  const roleLabel = tRoles(profile.node_type);

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {mobileNavOpen && (
        <button
          type="button"
          aria-label={t("closeNavigation")}
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-white border-r border-gray-200 flex flex-col relative transition-transform duration-200 ${mobileNavOpen ? "translate-x-0" : "-translate-x-full"} md:sticky md:top-0 md:h-screen md:z-auto md:translate-x-0 md:shrink-0 md:transition-[width] ${collapsed ? "md:w-16" : "md:w-56"}`}
      >
        <Button variant="ghost" size="icon" className="absolute right-2 top-3 md:hidden" onClick={() => setMobileNavOpen(false)} aria-label={t("closeNavigation")}><X className="h-5 w-5" /></Button>
        <div
          className={`px-3 py-5 border-b border-gray-100 flex items-center ${collapsed ? "justify-center" : "justify-start"}`}
        >
          {!collapsed ? (
            <div className="flex items-center gap-2 px-1 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-slate-900 flex items-center justify-center shrink-0">
                <Shield className="h-4 w-4 text-white" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-gray-900 leading-none">
                  DCTS
                </p>
                <p className="text-[10px] text-gray-400 mt-0.5 truncate">
                  {roleLabel}
                </p>
              </div>
            </div>
          ) : (
            <div className="h-8 w-8 rounded-lg bg-slate-900 flex items-center justify-center">
              <Shield className="h-4 w-4 text-white" />
            </div>
          )}
        </div>

        <nav className="flex-1 px-2 py-4 space-y-0.5">
          {navItems.map(({ href, label, icon: Icon, exact }) => {
            const active = exact
              ? pathname === href
              : pathname === href || pathname.startsWith(href + "/");
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setMobileNavOpen(false)}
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
            );
          })}
        </nav>

        <div className="px-2 py-3 border-t border-gray-100 space-y-1">
          <button
            onClick={toggleSidebar}
            title={collapsed ? t("expandSidebar") : t("collapseSidebar")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-900 ${collapsed ? "justify-center" : ""}`}
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
            {!collapsed && <span>{t("collapse")}</span>}
          </button>
          {!collapsed && (
            <p className="px-3 text-[11px] text-gray-400 truncate">
              {profile.contact_email}
            </p>
          )}
          <Link
            href="/change-password"
            title={collapsed ? t("changePassword") : undefined}
            className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 ${collapsed ? "justify-center" : ""}`}
          >
            <KeyRound className="h-4 w-4 shrink-0" />
            {!collapsed && (
              <span className="truncate">{t("changePassword")}</span>
            )}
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
        <div className="sticky top-0 z-20 bg-white/80 backdrop-blur border-b border-gray-200 h-12 flex items-center justify-between px-4">
          <div className="flex items-center gap-2 min-w-0">
            <Button variant="ghost" size="icon" className="md:hidden h-10 w-10 -ml-2" onClick={() => setMobileNavOpen(true)} aria-label={t("openNavigation")}>
              <Menu className="h-5 w-5" />
            </Button>
            <span className="font-semibold text-sm truncate">
              {profile.trade_name}
            </span>
            <span className="text-xs text-muted-foreground truncate hidden sm:inline">
              {roleLabel} · {profile.ufid ?? t("ufidPending")}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <LanguageSwitcher />
            <span className="hidden sm:inline-flex"><StatusBadge status={profile.status} /></span>
            {approved && <NotificationBell />}
          </div>
        </div>
        <div className="flex-1">{children}</div>
      </main>
    </div>
  );
}
