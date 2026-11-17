import type { QueryClient } from "@tanstack/react-query"

/**
 * A handle on the app's QueryClient for code that lives outside React.
 *
 * The auth store is plain zustand, so it cannot call `useQueryClient()`, but it
 * is the one place that knows when the signed-in firm changes. Without this,
 * every cached query from the previous session survives a sign-out: the keys
 * are constants like ["firm-profile"], not scoped to a user, so the next
 * person to sign in on the same browser is served the last firm's identity,
 * stock and transactions until each query happens to refetch.
 *
 * The client is created per-component in providers.tsx rather than as a module
 * singleton, deliberately, so that server rendering never shares one between
 * requests. This registry keeps that property: it only ever records a client in
 * the browser.
 */
let client: QueryClient | null = null

export function registerQueryClient(c: QueryClient): void {
  if (typeof window === "undefined") return
  client = c
}

/** Drop every cached query. Call whenever the signed-in identity changes. */
export function clearQueryCache(): void {
  client?.clear()
}
