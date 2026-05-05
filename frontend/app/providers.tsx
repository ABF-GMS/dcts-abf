"use client"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { Toaster } from "@/components/ui/sonner"
import { useEffect, useRef } from "react"
import { useAuthStore } from "@/store/auth"

function AuthHydrator() {
  const hydrate = useAuthStore((s) => s.hydrate)
  const called = useRef(false)
  useEffect(() => {
    if (!called.current) {
      called.current = true
      hydrate()
    }
  }, [hydrate])
  return null
}

export function Providers({ children }: { children: React.ReactNode }) {
  // Create QueryClient once per component lifetime (not per render)
  const queryClientRef = useRef<QueryClient | null>(null)
  if (!queryClientRef.current) {
    queryClientRef.current = new QueryClient({
      defaultOptions: {
        queries: { retry: 1, staleTime: 30_000 },
      },
    })
  }

  return (
    <QueryClientProvider client={queryClientRef.current}>
      <AuthHydrator />
      {children}
      <Toaster richColors position="top-right" />
    </QueryClientProvider>
  )
}
