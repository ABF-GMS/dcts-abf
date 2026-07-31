"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

export type SectionTab = {
  href: string
  label: string
  exact?: boolean
}

type SectionTabsProps = {
  tabs: SectionTab[]
  tone?: "violet" | "emerald"
}

export function SectionTabs({ tabs, tone = "violet" }: SectionTabsProps) {
  const pathname = usePathname()
  const activeClass = tone === "emerald"
    ? "border-emerald-500 bg-emerald-50 text-emerald-700"
    : "border-violet-500 bg-violet-50 text-violet-700"

  return (
    <div className="flex gap-2 overflow-x-auto border-b border-gray-200 pb-2 [scrollbar-width:thin]">
      {tabs.map((tab) => {
        const active = tab.exact
          ? pathname === tab.href
          : pathname === tab.href || pathname.startsWith(`${tab.href}/`)
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`shrink-0 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
              active
                ? activeClass
                : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            {tab.label}
          </Link>
        )
      })}
    </div>
  )
}
