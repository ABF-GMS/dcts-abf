import { FirmRegistryTabs } from "@/components/PortalSectionTabs"

export default function InspectorFirmsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="max-w-6xl mx-auto px-6 pt-6">
        <FirmRegistryTabs />
      </div>
      {children}
    </>
  )
}
