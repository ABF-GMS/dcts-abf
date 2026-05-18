"use client"

import { MapPin } from "lucide-react"

export default function AdminGeographyPage() {
  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
      <div>
        <h1 className="text-xl font-bold">Geography Master</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          States, districts, and cities used across DCTS firm records.
        </p>
      </div>

      <div className="rounded-lg border border-dashed bg-white px-6 py-16 text-center">
        <MapPin className="h-8 w-8 mx-auto text-muted-foreground/40" />
        <p className="mt-3 text-sm font-medium">Coming soon</p>
        <p className="mt-1 text-xs text-muted-foreground max-w-md mx-auto">
          The geography master will let you maintain the canonical list of states, districts,
          and cities. Pincode → district auto-fill is planned via the India Post Pincode API.
        </p>
      </div>
    </div>
  )
}
