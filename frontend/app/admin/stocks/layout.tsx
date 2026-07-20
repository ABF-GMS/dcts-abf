import { AdminStockTabs } from "@/components/PortalSectionTabs"

export default function AdminStocksLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="max-w-7xl mx-auto px-6 pt-6">
        <AdminStockTabs />
      </div>
      {children}
    </>
  )
}
