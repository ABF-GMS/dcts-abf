"use client"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { Toaster } from "@/components/ui/sonner"
import { useEffect, useRef } from "react"
import { useTranslations } from "next-intl"
import { useAuthStore } from "@/store/auth"
import { registerQueryClient } from "@/lib/queryCache"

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
  const tNotifications = useTranslations("notifications")
  // Create QueryClient once per component lifetime (not per render)
  const queryClientRef = useRef<QueryClient | null>(null)
  if (!queryClientRef.current) {
    queryClientRef.current = new QueryClient({
      defaultOptions: {
        queries: { retry: 1, staleTime: 30_000 },
      },
    })
    // So the auth store can empty the cache when the signed-in firm changes.
    registerQueryClient(queryClientRef.current)
  }

  return (
    <QueryClientProvider client={queryClientRef.current}>
      <AuthHydrator />
      {children}
      <Toaster
        richColors
        position="top-right"
        containerAriaLabel={tNotifications("title")}
      />
    </QueryClientProvider>
  )
}
