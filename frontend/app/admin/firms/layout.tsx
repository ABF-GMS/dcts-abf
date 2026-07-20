import { AdminRegistryTabs } from "@/components/PortalSectionTabs"

export default function AdminFirmsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="max-w-7xl mx-auto px-6 pt-6">
        <AdminRegistryTabs />
      </div>
      {children}
    </>
  )
}
